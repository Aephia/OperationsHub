// probe-ceilings.mjs - read every celestial body's claim extraction ceilings from the chain -> Data/c4-live/body-ceilings.json
//
// WHY (2026-12-07): the tier output ceiling of a claim stake is a PER-BODY chain value. The program's types carry
// ClaimExtractionCeilings = standard u32[5] + cultivation u32[5] ("the five physical raw-output ceilings for each of the
// two claim families"), but the kit the collector uses decodes only Planet / Asteroid, so bodies.json has none.
//
// WHERE THEY ARE (probed 2026-12-07 on all 3901 bodies): the CelestialBody account ends in a tail the generated decoder
// calls claimProductionPolicy ("optional versioned production policy at the account tail; legacy accounts end directly
// after the planet or asteroid data"). Every Planet's tail is 48 bytes = "SAGECLM" (7) + version byte 1 + standard u32[5]
// + cultivation u32[5] (little-endian); every Asteroid's is empty. Any other tail shape is REFUSED, never guessed.
// UNITS: the stored u32 is units per DAY (86400 s) - derived, not stated by the program: value / 84.375 (= x 1024 / 86400)
// reproduced the ceilings fitted from stored stake outputs (units per 1,024 s) on five bodies and four tiers.
//
// Read-only: one getProgramAccounts (CelestialBody discriminator) + the kit's body / star system / cargo reads. Nothing
// is signed or sent. Only the RPC HOST is ever printed (a paid endpoint carries its key in the URL).
//
//   node probe-ceilings.mjs          (from Tools/c4-live; env C4_RPC_URL as for collector.mjs)
// Writes ../../Data/c4-live/body-ceilings.json atomically (temp + rename). Exit 1 and nothing written on: an empty or
// short read (fewer than MIN_BODIES), a body the kit lists but the raw read lacks, a name mismatch between the two
// reads, an unknown tail shape. CLAUDE_BODY_CEILINGS_OUT overrides the output path.
import { createSageContext } from '@aephia/atlas-kit/client';
import { getAllCelestialBodies, getStarSystems } from '@aephia/atlas-kit/world';
import { listCargoDefinitions } from '@aephia/atlas-kit/cargo';
import { getBase58Decoder } from '@solana/kit';
import { getCelestialBodyDecoder, getClaimExtractionCeilingsDecoder, CELESTIAL_BODY_DISCRIMINATOR } from '@staratlas/dev-sage';
import { openRpc, readChainEpoch, SAGE_PROGRAM } from './collector.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.CLAUDE_BODY_CEILINGS_OUT || path.resolve(HERE, '..', '..', 'Data', 'c4-live', 'body-ceilings.json');
const RPC_URL = process.env.C4_RPC_URL || 'https://testnet-rpc.z.ink';
const HOST = (() => { try { return new URL(RPC_URL).host; } catch { return 'custom'; } })();
const MIN_BODIES = 1000; // 3901 on 2026-12-07; a read below this is a failed read, not a smaller galaxy
const MAGIC = Buffer.from('SAGECLM', 'latin1'), TAIL_LEN = 48, TAIL_VERSION = 1;
const fail = (m) => { console.error('REFUSED: ' + String(m).split(RPC_URL).join(HOST)); process.exit(1); };

// tail -> { standard[5], cultivation[5] } | null (empty tail). Exported for the check.
export function parseTail(tail) {
  const t = Buffer.from(tail);
  if (t.length === 0) return null;
  if (t.length !== TAIL_LEN || !t.subarray(0, 7).equals(MAGIC) || t[7] !== TAIL_VERSION)
    throw new Error(`unknown tail: ${t.length} bytes, head ${t.subarray(0, 8).toString('hex')}`);
  const c = getClaimExtractionCeilingsDecoder().decode(t.subarray(8));
  return { standard: [...c.standard], cultivation: [...c.cultivation] };
}

async function main() {
  console.log('rpc host', HOST);
  const rpc = openRpc();
  const ctx = createSageContext({ cluster: 'zink-ptr', rpc });
  const epoch = await readChainEpoch(rpc);
  const [kitBodies, systems, cargoDefs] = [await getAllCelestialBodies(ctx), await getStarSystems(ctx), await listCargoDefinitions(ctx)];
  const disc = getBase58Decoder().decode(CELESTIAL_BODY_DISCRIMINATOR);
  const accs = await rpc.getProgramAccounts(SAGE_PROGRAM, { encoding: 'base64', filters: [{ memcmp: { offset: 0n, bytes: disc, encoding: 'base58' } }] }).send();
  await ctx.dispose?.();
  if (kitBodies.length < MIN_BODIES) fail(`only ${kitBodies.length} bodies read by the kit (expected >= ${MIN_BODIES})`);
  const dec = getCelestialBodyDecoder();
  const raw = new Map(accs.map((a) => [a.pubkey, Buffer.from(a.account.data[0], 'base64')]));
  const sysName = Object.fromEntries(systems.map((s) => [s.address, s.name]));
  const cargo = Object.fromEntries(cargoDefs.map((c) => [c.id, c.name]));
  const bodies = [];
  for (const b of kitBodies) {
    const buf = raw.get(b.address);
    if (!buf) fail(`body ${b.address} (${b.name}) listed by the kit but absent from the raw read`);
    const d = dec.decode(buf);
    if (d.name !== b.name) fail(`name mismatch at ${b.address}: raw "${d.name}" vs kit "${b.name}"`);
    let ceil;
    try { ceil = parseTail(d.claimProductionPolicy); } catch (e) { fail(`${b.name} ${b.address}: ${e.message}`); }
    const det = b.details || {};
    const sys = b.system?.address ?? null;
    const row = {
      a: b.address, id: b.id, n: b.name, k: b.kind, sub: b.kind === 'planet' ? det.subtype ?? null : null, sys, sysName: sysName[sys] ?? null,
      res: (det.resources || []).map((r) => ({ r: cargo[r.cargoId] || `cargo#${r.cargoId}`, cargoId: r.cargoId, richRaw: String(r.richness.raw), rich: Math.round(Number(r.richness.value) * 1000) / 1000 })),
      ceil,
    };
    bodies.push(row);
  }
  const withCeil = bodies.filter((b) => b.ceil).length;
  const out = { generatedAt: Math.floor(Date.now() / 1000), epoch, rpc: HOST, units: 'ceil = stored u32 per claim family and stake tier 1..5, units per day (86400 s; / 84.375 = per 1,024 s)', count: bodies.length, withCeilings: withCeil, rawAccounts: accs.length, bodies };
  const text = JSON.stringify(out);
  if (bodies.length < MIN_BODIES || text.length < 1000) fail('output too small - not written');
  const tmp = OUT + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, OUT);
  const kinds = {}; for (const b of bodies) { const key = b.k + (b.ceil ? '+ceil' : ''); kinds[key] = (kinds[key] || 0) + 1; }
  console.log(`bodies ${bodies.length} (raw accounts ${accs.length}), with ceilings ${withCeil}, by kind ${JSON.stringify(kinds)}`);
  console.log(`wrote ${OUT} (${text.length} bytes)`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (isMain) main().catch((e) => fail(e?.message ?? e));
