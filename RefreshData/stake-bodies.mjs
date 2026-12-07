// stake-bodies.mjs - every PLANET's resource richness and claim extraction ceilings as the CHAIN holds them
//   -> Data/stake-bodies-data.js (window.stakeBodies)
//
// WHY (2026-12-07): owner, "stake builder apply the cap and other rules we observe on chain". A claim stake's raw output
// is capped by a PER-BODY ceiling per claim family (standard / cultivation) and stake tier, stored at the tail of the
// CelestialBody account. The Stake Builder reads it from here. Owner rule 2026-11-29: the chain is always right.
//
// SOURCE (local, not published; written by Tools/c4-live/probe-ceilings.mjs):
//   Data/c4-live/body-ceilings.json
//
// SHAPE (also written into meta.what - the Stake Builder codes against that text):
//   stakeBodies = { meta, bodies: { "<star system name>|<planet name>": { s, r, std, cult } } }
//   s    = index into meta.sub (planet subtype names)
//   r    = { "<index into meta.cargo>": richness } - a decimal number; the chain's U16F48 integer is
//          round(richness x 2^48) (half up, exact - verified on every row at build time). A row where that does not
//          hold carries the integer itself as a STRING instead (meta.richIntegerRows counts them; 0 on 2026-12-07).
//   std  = standard-family ceilings for stake tier 1..5, cult = cultivation-family; the chain's stored u32, untouched,
//          units per DAY (86400 s).
// Asteroids are left out (no claim stake stands on one, and none stores ceilings); meta.leftOut says how many.
// Conversion to the unit of a building's rate.raw (per 1,024 s): see meta.perTick - only as far as it was scored.
//
//   node RefreshData/stake-bodies.mjs            write the data file
//   node RefreshData/stake-bodies.mjs --check    everything but the write; exit 1 when the file on disk differs
// Exit 1 and nothing written (the old file stays) on: a missing or empty source, a count that disagrees with the rows,
// a key shared by two planets, a planet without a 5 + 5 u32 ceiling row, an asteroid WITH one, a richness that is not
// an integer, an output over MAX_BYTES.
//   CLAUDE_STAKE_BODIES_SRC / CLAUDE_STAKE_BODIES_OUT override the source and the output file (used by the check).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const OUT = process.env.CLAUDE_STAKE_BODIES_OUT || path.join(ROOT, 'Data', 'stake-bodies-data.js');
const SRC = process.env.CLAUDE_STAKE_BODIES_SRC || path.join(ROOT, 'Data', 'c4-live', 'body-ceilings.json');
const CHECK = process.argv.includes('--check');
const MIN_PLANETS = 1000, MAX_BYTES = 450000;
const fail = m => { console.error('REFUSED: ' + m); process.exit(1); };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const Q = 2n ** 48n;
// round(decimal x 2^48), half up, exact: the decimal's digits as a BigInt fraction
const richToRaw =d => { const [i, f = ''] = String(d).split('.'); const n = BigInt(i + f) * Q, den = 10n ** BigInt(f.length); return (2n * n + den) / (2n * den); };

if (!fs.existsSync(SRC)) fail('no chain read at ' + SRC + ' (run node probe-ceilings.mjs in Tools/c4-live)');
const buf = fs.readFileSync(SRC);
let src; try { src = JSON.parse(buf.toString('utf8')); } catch (e) { fail(SRC + ' is not JSON: ' + e.message); }
if (!Array.isArray(src.bodies) || src.count !== src.bodies.length) fail('the source says count ' + src.count + ' but holds ' + (Array.isArray(src.bodies) ? src.bodies.length : 'no') + ' rows');
const planets = src.bodies.filter(b => b.k === 'planet'), others = src.bodies.filter(b => b.k !== 'planet');
if (planets.length < MIN_PLANETS) fail('the source holds ' + planets.length + ' planets (expected >= ' + MIN_PLANETS + ')');
for (const b of others) if (b.ceil !== null) fail('a non-planet (' + b.k + ' ' + b.n + ') stores ceilings - the bundle would drop them');

const u32 = v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const cargo = [...new Set(planets.flatMap(b => (b.res || []).map(r => String(r.r))))].sort();
const sub = [...new Set(planets.map(b => String(b.sub)))].sort();
const ci = new Map(cargo.map((c, i) => [c, i])), si = new Map(sub.map((s, i) => [s, i]));
const bodies = {};
let richRows = 0, richInt = 0;
for (const b of planets) {
    if (typeof b.sysName !== 'string' || !b.sysName || typeof b.n !== 'string' || !b.n) fail('a planet has no system or name: ' + JSON.stringify(b.a));
    const key = b.sysName + '|' + b.n;
    if (own(bodies, key)) fail('two planets share the key "' + key + '"');
    const c = b.ceil;
    if (!c || !Array.isArray(c.standard) || !Array.isArray(c.cultivation) || c.standard.length !== 5 || c.cultivation.length !== 5 || ![...c.standard, ...c.cultivation].every(u32))
        fail(key + ': ceiling row is not 5 + 5 u32 values: ' + JSON.stringify(c));
    const r = {};
    for (const x of b.res || []) {
        if (typeof x.richRaw !== 'string' || !/^[0-9]+$/.test(x.richRaw)) fail(key + ' ' + x.r + ': richRaw is not an integer string: ' + JSON.stringify(x.richRaw));
        const k = String(ci.get(String(x.r)));
        if (own(r, k)) fail(key + ' lists ' + x.r + ' twice');
        richRows++;
        if (typeof x.rich === 'number' && Number.isFinite(x.rich) && richToRaw(x.rich) === BigInt(x.richRaw)) r[k] = x.rich;
        else { r[k] = x.richRaw; richInt++; }
    }
    bodies[key] = { s: si.get(String(b.sub)), r, std: c.standard.slice(), cult: c.cultivation.slice() };
}

const meta = {
    what: 'Planets as the chain holds them. bodies["<system>|<planet>"] = { s, r, std, cult }: s = index into meta.sub (planet subtype); r = { "<index into meta.cargo>": richness }, a decimal number whose chain U16F48 integer is round(richness x 2^48) (half up, exact), or that integer as a string where the decimal does not reproduce it (meta.richIntegerRows); std / cult = claim extraction ceilings of the standard / cultivation family for stake tier 1..5 (index 0 = tier 1), the chain\'s stored u32, units per day (86400 s). Asteroids are left out (meta.leftOut).',
    perTick: 'Ceiling in units per 1,024 s (the unit of a building rate.raw) = floor(v x 1024 / 86400), v = std/cult value. Scored 2026-12-07 on the 461 stakes of the 2026-12-03 C4 Live read with the researcher\'s model (raw extraction per stack floor(q x rate.raw x richInt / 2^48), richInt = the chain integer; capped when the summed extraction N exceeds the ceiling; each cargo floor(ceiling x ext / N)): 461 of 461 exact. The same with the exact quotient v x 1024 / 86400: 407; rounded: 350; daily share first: 407; floor with richness taken as floor(decimal x 2^48): 460.',
    chainReadAt: new Date(src.generatedAt * 1000).toISOString(), chainEpoch: src.epoch || null,
    sha256: { 'body-ceilings.json': sha(buf) },
    cargo, sub,
    planetCount: Object.keys(bodies).length, leftOut: { count: others.length, why: 'asteroids: no claim stake stands on one and none stores ceilings (full rows in Data/c4-live/body-ceilings.json)' },
    richRows, richIntegerRows: richInt
};
const body = '// Generated by RefreshData/stake-bodies.mjs - do not edit. Sources and proof are in meta.\n'
    + 'const stakeBodies = ' + JSON.stringify({ meta, bodies }) + ';\n\n'
    + "if (typeof window !== 'undefined') {\n    window.stakeBodies = stakeBodies;\n}\n\n"
    + "if (typeof module !== 'undefined' && module.exports) {\n    module.exports = stakeBodies;\n}\n";
const bytes = Buffer.byteLength(body);
console.log('planets ' + meta.planetCount + ' (left out ' + others.length + '), richness rows ' + richRows + ' (as integer ' + richInt + '), ' + bytes + ' bytes, chainReadAt ' + meta.chainReadAt);
if (bytes > MAX_BYTES) fail('the bundle is ' + bytes + ' bytes, over MAX_BYTES ' + MAX_BYTES);
if (CHECK) { const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : ''; if (cur.replace(/\r\n/g, '\n') !== body) fail('--check: ' + OUT + ' differs from a fresh build'); console.log('--check: the file on disk is current'); process.exit(0); }
const tmp = OUT + '.tmp'; fs.writeFileSync(tmp, body); fs.renameSync(tmp, OUT);
console.log('wrote ' + OUT + ' (' + bytes + ' bytes)');
