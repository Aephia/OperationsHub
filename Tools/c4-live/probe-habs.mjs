// probe-habs.mjs - read-only: what do the crafting habs players have PLACED look like? (2026-12-02)
// Question it answers: a hab definition states `slots` (65 / 487 / 2,049 / 8,193 / 32,769) and every hab building a
// slot count of its own. Does the hab's own core building (3 / 8 / 15 / 25 / 40 slots) count against the hab's
// slots, or only what is placed around it? For every placed hab: slots of all buildings, slots without the core,
// and the hab's capacity - a hab that is over capacity WITH the core but within it WITHOUT settles it.
// Owners come from the last collector pass (Data/c4-live/latest.json, owners with habs > 0); one discovery read each.
//   node Tools/c4-live/probe-habs.mjs [maxOwners=40] [--json <file>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openRpc } from './collector.mjs';
import { createSageContext } from '@aephia/atlas-kit/client';
import * as crafting from '@aephia/atlas-kit/crafting';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const max = Number(process.argv[2]) > 0 ? Number(process.argv[2]) : 40;
const jsonAt = process.argv.indexOf('--json');
const latest = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'Data', 'c4-live', 'latest.json'), 'utf8'));
const owners = latest.owners.filter(o => o.habs > 0).sort((a, b) => b.habs - a.habs);
console.log('owners in the last pass', latest.owners.length, '| with a hab', owners.length, '| habs counted', owners.reduce((t, o) => t + o.habs, 0), '| reading', Math.min(max, owners.length));

const ctx = createSageContext({ cluster: 'zink-ptr', rpc: openRpc() });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = []; let failed = 0;
for (const o of owners.slice(0, max)) {
    try {
        const habs = await crafting.getCraftingHabsByProfile(ctx, o.p);
        for (const h of habs) {
            const b = h.buildings.map(x => ({ name: x.definition.name, qty: x.quantity, slots: x.definition.slots, hub: x.definition.hubValue, jobs: x.definition.jobCapacity, store: Number(x.definition.resourceCapacityRaw) }));
            const all = b.reduce((t, x) => t + x.slots * x.qty, 0), core = b.filter(x => x.hub > 0).reduce((t, x) => t + x.slots * x.qty, 0);
            out.push({ tier: h.definition.tier, cap: h.definition.slots, all, core, rest: all - core, jobsSum: b.reduce((t, x) => t + x.jobs * x.qty, 0), availableJobSlots: h.availableJobSlots, storeSum: b.reduce((t, x) => t + x.store * x.qty, 0), capacity: Number(h.production.resourceCapacityRaw), b });
        }
    } catch (e) { failed++; console.log('read failed for one owner:', String(e && e.message || e).replace(/https?:\/\/\S+/g, '<url>').slice(0, 160)); }
    await sleep(250);
}
console.log('habs read', out.length, '| owner reads failed', failed);
const by = {};
for (const h of out) (by[h.tier] = by[h.tier] || []).push(h);
for (const [tier, list] of Object.entries(by)) {
    console.log(`tier ${tier}: ${list.length} habs, capacity ${list[0].cap} | most slots used, core counted: ${Math.max(...list.map(h => h.all))} | core left out: ${Math.max(...list.map(h => h.rest))} | over capacity with the core: ${list.filter(h => h.all > h.cap).length} | over without: ${list.filter(h => h.rest > h.cap).length}`);
}
console.log('job slots: sum of building jobs equals availableJobSlots on', out.filter(h => h.jobsSum === h.availableJobSlots).length, 'of', out.length, '| storage: sum of building capacity equals the hab capacity on', out.filter(h => h.storeSum === h.capacity).length, 'of', out.length);
const shapes = new Map();
for (const h of out) { const k = `T-${h.tier} ${h.all}/${h.cap} (core ${h.core}) jobs ${h.jobsSum}/${h.availableJobSlots} store ${h.storeSum}/${h.capacity}: ` + h.b.map(x => `${x.qty} x ${x.name}`).join(', '); shapes.set(k, (shapes.get(k) || 0) + 1); }
for (const [k, n] of [...shapes].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(String(n).padStart(4), k);
// { readAt, habs }: RefreshData/crafting-hab-chain.mjs reads Data/c4-live/habs-placed.json. Not written after a failed read.
if (jsonAt > 0 && process.argv[jsonAt + 1] && out.length && !failed) { const tmp = process.argv[jsonAt + 1] + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ readAt: Math.floor(Date.now() / 1000), ownersRead: Math.min(max, owners.length), habs: out })); fs.renameSync(tmp, process.argv[jsonAt + 1]); console.log('wrote', process.argv[jsonAt + 1]); }
