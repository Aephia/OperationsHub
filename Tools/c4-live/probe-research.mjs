// Probe (2026-11-28): which research nodes has each player unlocked, and does the Game's research catalog name
// them and say which tree (council rank / a career) each belongs to? Read-only; writes nothing.
//   node probe-research.mjs [maxOwners]
import { createSolanaRpcFromTransport, createDefaultRpcTransport } from '@solana/kit';
import { createSageContext } from '@aephia/atlas-kit/client';
import { readFileSync } from 'node:fs';
import { getCharacterForProfile, getResearchCatalog } from '@aephia/atlas-kit/identity';

const URL_ = process.env.C4_RPC_URL || 'https://testnet-rpc.z.ink';
const rpc = createSolanaRpcFromTransport(createDefaultRpcTransport({ url: URL_ }));
const ctx = createSageContext({ cluster: 'zink-ptr', rpc });
const big = (k, v) => (typeof v === 'bigint' ? String(v) : v);
const max = Number(process.argv[2] || 40);

let t = Date.now();
const cat = await getResearchCatalog(ctx);
console.log('catalog nodes', cat.nodes.length, 'sequence', cat.sequenceId, 'ms', Date.now() - t);
console.log('node keys', Object.keys(cat.nodes[0] || {}).join(','));
for (const n of cat.nodes.slice(0, 3)) console.log('node', JSON.stringify(n.toJSON?.() ?? n, big).slice(0, 1400));
const fieldVals = {};
for (const n of cat.nodes) for (const [k, v] of Object.entries(n)) {
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') { const s = (fieldVals[k] ??= new Set()); if (s.size < 40) s.add(v); }
}
for (const [k, s] of Object.entries(fieldVals)) console.log('field', k, s.size >= 40 ? '(40+ values)' : [...s].join(' | ').slice(0, 400));

t = Date.now();
// owners come from the hub's saved read (the collector's last pass), so this probe needs no fleet discovery of its own
const latest = JSON.parse(readFileSync(new URL('../../Data/c4-live/latest.json', import.meta.url), 'utf8'));
const owners = (Array.isArray(latest.owners) ? latest.owners : Object.values(latest.owners)).map((o) => o.p).slice(0, max);
console.log('owners', owners.length, 'ms', Date.now() - t);
const count = {}, lvls = {};
let withNodes = 0, failed = 0, shown = 0;
for (const p of owners) {
  try {
    const c = await getCharacterForProfile(ctx, p);
    const m = c.modifiers;
    if (shown < 2) { shown++; console.log('modifiers', JSON.stringify({ seqId: m.seqId, unupdatedCount: m.unupdatedCount, unlockedNodes: m.unlockedNodes, nodeLevels: m.nodeLevels, rank: c.xp.councilRank }, big).slice(0, 900)); }
    if (m.unlockedNodes.length) withNodes++;
    for (const id of m.unlockedNodes) count[id] = (count[id] || 0) + 1;
    for (const nl of m.nodeLevels) (lvls[nl.nodeId] ??= []).push(nl.level);
  } catch (e) { failed++; if (failed < 3) console.log('char fail', String(e.message).slice(0, 160)); }
}
console.log('characters read', owners.length - failed, 'failed', failed, 'with nodes', withNodes, 'ms', Date.now() - t);
const byId = new Map(cat.nodes.map((n) => [n.id ?? n.nodeId, n]));
const rows = Object.entries(count).sort((a, b) => b[1] - a[1]);
console.log('distinct nodes held', rows.length, 'ids not in catalog', rows.filter(([id]) => !byId.has(Number(id))).length);
// per tree (the XP category a node is paid in): how many nodes, how many held, and each node with its holders
const trees = {};
let multi = 0, none = 0;
for (const n of cat.nodes) {
  if (n.xpCosts.length > 1) multi++;
  if (!n.xpCosts.length) none++;
  const tr = n.xpCosts.map((x) => x.category).join('+') || '(no xp cost)';
  (trees[tr] ??= []).push(n);
}
console.log('nodes with more than one xp cost', multi, 'with none', none, 'levels other than 1 among holders', Object.values(lvls).flat().filter((l) => l !== 1).length);
for (const [tr, list] of Object.entries(trees)) {
  console.log('TREE', tr, 'nodes', list.length, 'held by someone', list.filter((n) => count[n.id]).length);
  console.log('   ', list.map((n) => `${n.id}:${n.name}[L${n.xpCosts[0]?.minimumLevel ?? '-'}]=${count[n.id] || 0}`).join(' ; ').slice(0, 2600));
}
if (process.argv[3] === 'top') for (const [id, n] of rows.slice(0, 25)) { const d = byId.get(Number(id)); console.log(String(n).padStart(4), 'players  node', id, JSON.stringify(d ? (d.toJSON?.() ?? d) : null, big).slice(0, 260), 'levels', (lvls[id] || []).slice(0, 12).join(',')); }
