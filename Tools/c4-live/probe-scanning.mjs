// probe-scanning.mjs - read-only: what does the chain say about scanning since the 2026-12-01 update? (2026-12-02)
// Runs the collector's readScanning (the same read C4Collect.scanning makes in the browser):
//   scan pattern policy  one per scan pattern (5): contact chance, top rarity, XP, exhaustion, research needed
//   scan loot profile    one per region: the loot rows a scan there can contact (cargo, rarity, category, value, weight)
//   scan signal          one per fleet that has scanned: its last attempt and what it contacted / recovered
//   odds                 the kit's deriveScanLootOdds per active pattern x region (all research unlocked, no exhaustion)
// Fleets come from the last collector pass (Data/c4-live/latest.json): fleets of the players with the most data runner
// XP first. Regions: every region of the star systems in that file.
//   node Tools/c4-live/probe-scanning.mjs [maxFleets=120] [--concurrency N] [--json <file>] [--raw <file>]
//   --json writes the scanning document; --raw writes the kit snapshots (bigint as decimal strings), the form of
//   Test/fixtures/local/scanning-probe-*.json. Both stay local: Data/ and Test/fixtures/local/ are git-ignored.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDefaultRpcTransport, createSolanaRpcFromTransport } from '@solana/kit';
import { readScanning } from './collector.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const max = Number(process.argv[2]) > 0 ? Number(process.argv[2]) : 120;
const latest = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'Data', 'c4-live', 'latest.json'), 'utf8'));
const dr = new Map(latest.owners.map((o) => [o.p, (o.xp && o.xp.dataRunner && o.xp.dataRunner.xp) || 0]));
const fleets = latest.fleets.filter((f) => !f.npc).sort((a, b) => (dr.get(b.o) || 0) - (dr.get(a.o) || 0)).map((f) => f.a);
const regions = [...new Set(latest.systems.map((s) => s.r).filter((r) => Number.isSafeInteger(r)))].sort((a, b) => a - b);
// Counts every JSON-RPC request (a batch counts each call) so the cost of a read is measured, not guessed.
let requests = 0, rpcErrors = 0;
const inner = createDefaultRpcTransport({ url: process.env.C4_RPC_URL || 'https://testnet-rpc.z.ink' });
const counting = async (cfg) => {
  requests += Array.isArray(cfg.payload) ? cfg.payload.length : 1;
  try { return await inner(cfg); } catch (e) { rpcErrors++; throw e; }
};
const plain = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? String(x) : x)));
let raw = null;
const t0 = Date.now();
const doc = await readScanning({ fleets, maxFleets: max, regions, concurrency: Number(arg('--concurrency')) || undefined },
  { rpc: createSolanaRpcFromTransport(counting), onRaw: (r) => { raw = r; } });
const secs = ((Date.now() - t0) / 1000).toFixed(1);
console.log('quality', JSON.stringify(doc.quality));
console.log(`requests ${requests} | rpc errors ${rpcErrors} | ${secs} s`);
console.log('patterns', doc.patterns.map((p) => `${p.id} ${p.name} (${p.status})`).join(' | '));
console.log('policies', doc.policies.map((p) => `${p.patternId} ${p.strategy} ${p.contactChanceBasisPoints} bp max ${p.maximumRarity}`).join(' | '));
const rows = doc.profiles.map((p) => p.loot.length);
console.log('profiles', doc.profiles.length, '| loot rows', rows.reduce((t, n) => t + n, 0), `(min ${Math.min(...rows)} max ${Math.max(...rows)})`);
const os = {}; doc.odds.forEach((o) => { os[o.status] = (os[o.status] || 0) + 1; }); console.log('odds rows', doc.odds.length, JSON.stringify(os));
const st = {}; doc.signals.forEach((s) => { st[s.status] = (st[s.status] || 0) + 1; });
const rar = {}; doc.signals.forEach((s) => { if (s.contact) rar[s.contact.rarity] = (rar[s.contact.rarity] || 0) + 1; });
const seq = doc.signals.reduce((t, s) => t + (typeof s.sequence === 'number' ? s.sequence : 0), 0);
console.log('signals', doc.signals.length, JSON.stringify(st), '| sum of sequence', seq, '| contacts by rarity', JSON.stringify(rar));
const write = (file, obj) => { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj)); fs.renameSync(tmp, file); console.log('wrote', file); };
if (arg('--json')) write(arg('--json'), doc);
if (arg('--raw') && raw) write(arg('--raw'), { readAt: doc.readAt, patterns: plain(raw.patterns), policies: plain(raw.policies), profiles: plain(raw.profiles), signals: plain(raw.signals) });
