// crafting-hab-chain.mjs - the crafting hab tables as the CHAIN holds them -> Data/crafting-hab-chain-data.js
//
// WHY (2026-12-02): the Crafting Hab Explorer showed the export's figures. Owner rule: the on-chain data is the
// authority. Against the chain the export (JSON/craftingHabBuildings.json) is wrong or silent in four places:
//   - a hab's SLOTS: the export's 3 / 8 / 15 / 25 / 40 are what the hab's own core building TAKES. What a hab HOLDS
//     is in the chain's hab table: 65 / 487 / 2,049 / 8,193 / 32,769. (A crafting station takes 8 / 64 / 216 / 512,
//     which never fitted the export's numbers.)
//   - cargo storage gives NO job slot on chain; the export says +0 / +1 / +1 / +2 / +3
//   - a station's speed is a fixed-point time multiplier on chain (XS 51/64, S 43/64, M 32/64)
//   - research and refunds: the export lists neither
// Everything else (storage, jobs of habs and stations, install time, XP, module cost) is the same on both sides; the
// run prints every difference it finds, so a later export or chain change shows up here.
//
// SOURCES (local, not published; written by Tools/c4-live/config-snapshot.mjs):
//   Data/c4-live/config/crafting_habs.json     the 5 hab tiers: slots a hab holds, the cargo that places it
//   Data/c4-live/config/hab_buildings.json     the 14 buildings: slots each takes, storage, jobs, modifiers, cost
//   Data/c4-live/config/research_catalog.json  which node grants a research tag a building asks for; job bonuses
//   Data/c4-live/habs-placed.json              OPTIONAL, from Tools/c4-live/probe-habs.mjs: the habs players have
//                                              placed. Its summary is the evidence that the core building counts
//                                              against the hab's slots and that storage adds no job.
//
//   node RefreshData/crafting-hab-chain.mjs            write the data file
//   node RefreshData/crafting-hab-chain.mjs --check    everything but the write; exit 1 when the file on disk differs
// Exit 1 and nothing written on: a missing table, a building the export has and the chain lacks (or the reverse), a
// hab tier without a core building, or a research tag no node grants.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'Data', 'crafting-hab-chain-data.js');
const CFG = path.join(ROOT, 'Data', 'c4-live', 'config');
const CHECK = process.argv.includes('--check');
const fail = m => { console.error('REFUSED: ' + m); process.exit(1); };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const table = name => { const p = path.join(CFG, name + '.json'); if (!fs.existsSync(p)) fail('no chain snapshot at ' + p + ' (run Tools/c4-live/config-snapshot.mjs)'); const buf = fs.readFileSync(p); const t = JSON.parse(buf); if (!Array.isArray(t.rows) || !t.rows.length) fail(name + ' has no rows'); return { buf, t }; };
const val = v => (v && typeof v === 'object' ? Number(v.value) : Number(v));
const TIER = { one: 1, two: 2, three: 3, four: 4, five: 5 };

const H = table('crafting_habs'), B = table('hab_buildings'), R = table('research_catalog');
// the snapshot's index says when the tables were last compared with the chain (a table file keeps the date it last CHANGED)
const indexPath = path.join(CFG, 'index.json'), INDEX = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, 'utf8')) : null;
const checkedAt = INDEX && INDEX.tables && ['crafting_habs', 'hab_buildings'].every(t => INDEX.tables[t] && INDEX.tables[t].ok) ? INDEX.takenAt : Math.max(H.t.readAt, B.t.readAt);
const exportBuf = fs.readFileSync(path.join(ROOT, 'JSON', 'craftingHabBuildings.json')), EX = JSON.parse(exportBuf);

// ---- research: which node grants a tag (the Starting Node's tags cost nothing and are left out)
const START = 0, grantor = new Map(), nodeById = new Map(R.t.rows.map(r => [r.id, r]));
for (const r of R.t.rows) for (const t of (r.modifier && r.modifier.researchTags) || []) { if (grantor.has(t) && grantor.get(t) !== r.id) fail('research tag ' + t + ' is granted by node ' + grantor.get(t) + ' and node ' + r.id); grantor.set(t, r.id); }
const nodesFor = tags => (tags || []).map(t => { if (!grantor.has(t)) fail('research tag ' + t + ' is granted by no node'); return grantor.get(t); }).filter(id => id !== START).sort((a, b) => a - b)
    .map(id => { const n = nodeById.get(id); return { id, name: n.name, atlas: n.atlasCost, needs: (n.xpCosts || []).filter(x => x.minimumLevel > 0 || Number(x.costRaw) > 0).map(x => [x.category, x.minimumLevel, Number(x.costRaw)]) }; });
// nodes that add crafting jobs (stated by the research table; how the game applies them inside a hab is not)
const jobNodes = R.t.rows.filter(r => r.id !== 9999 && r.modifier && r.modifier.craftingJobConcurrencyBonus > 0).map(r => ({ id: r.id, name: r.name, jobs: r.modifier.craftingJobConcurrencyBonus })).sort((a, b) => a.id - b.id);

// ---- the hab tiers (what a hab holds)
const habs = H.t.rows.map(r => ({ tier: TIER[r.tier], name: r.name, capacity: r.slots, hubValue: r.hubValue, placedWith: r.cargo, rentMultiplier: val(r.rentMultiplier), placementFeeMultiplier: val(r.placementFeeMultiplier), evictionGraceSeconds: Number(r.evictionGracePeriodSeconds), respawnSeconds: Number(r.respawnDurationSeconds) })).sort((a, b) => a.tier - b.tier);
if (habs.some(h => !(h.tier >= 1) || !(h.capacity > 0))) fail('a hab tier has no tier number or no slots');

// ---- the buildings (what each takes and gives)
const coreTags = new Set();
B.t.rows.filter(r => r.hubValue > 0).forEach(r => (r.providedTagIds || []).forEach(t => coreTags.add(t)));
const kindOf = n => (/^Crafting Hab Tier \d$/.test(n) ? 'hab' : /^Hab Crafting Station /.test(n) ? 'station' : /^Hab Cargo Storage /.test(n) ? 'storage' : null);
const buildings = B.t.rows.map(r => {
    const kind = kindOf(r.name); if (!kind) fail('a hab building of a kind this tool does not know: ' + r.name);
    const speed = val(r.modifiers.speed);
    if (!(speed > 0)) fail(r.name + ' has no speed modifier');
    return {
        name: r.name, kind, tier: kind === 'station' ? null : Number(r.name.match(/(\d)$/)[1]), size: kind === 'station' ? r.name.split(' ').pop() : null,
        slots: r.slots, storage: Number(r.resourceCapacityRaw), jobs: r.jobCapacity,
        timeMultiplier: speed, feeMultiplier: val(r.modifiers.fee), efficiencyMultiplier: val(r.modifiers.efficiency),
        install: Number(r.constructionDurationSeconds), xp: val(r.xpValue), hubValue: r.hubValue,
        cost: r.constructionCost.map(c => [c.cargo, Number(c.quantityRaw)]), refunds: r.refunds.map(c => [c.cargo, Number(c.quantityRaw)]),
        research: nodesFor(r.researchRequirementIds), needsCore: (r.requiredTagIds || []).some(t => coreTags.has(t))
    };
});
for (const h of habs) if (!buildings.some(b => b.kind === 'hab' && b.tier === h.tier && b.hubValue === h.hubValue)) fail('hab tier ' + h.tier + ' has no core building');
for (const b of buildings) if (b.kind === 'hab' && !habs.some(h => h.tier === b.tier)) fail('the core building "' + b.name + '" has no hab tier row');

// ---- export against chain: every building on both sides, and every difference printed
const exRows = [...(EX.habs || []).map(e => [e, 'hab']), ...(EX.craftingStations || []).map(e => [e, 'station']), ...(EX.cargoStorage || []).map(e => [e, 'storage'])];
const byName = new Map(buildings.map(b => [b.name, b]));
const diffs = [];
for (const [e, kind] of exRows) {
    const c = byName.get(e.name); if (!c) fail('the export has "' + e.name + '" and the chain does not');
    const ex = {
        slots: e.slots, storage: kind === 'hab' ? e.resource_storage : (e.storageBonus || 0), jobs: kind === 'hab' ? e.crafting_job_concurrency : kind === 'station' ? e.jobSlots : (e.jobSlotBonus || 0),
        install: e.constructionTime, xp: e.xp_value, speed: kind === 'station' ? e.speedBonus : 1,
        cost: Object.entries(e.constructionCost || {}).map(([k, v]) => k + ':' + v).sort().join(',')
    };
    const ch = { slots: c.slots, storage: c.storage, jobs: c.jobs, install: c.install, xp: c.xp, speed: Number((1 / c.timeMultiplier).toFixed(2)), cost: c.cost.map(([n, q]) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-') + ':' + q).sort().join(',') };
    for (const k of Object.keys(ex)) if (ex[k] !== ch[k] && !(k === 'speed' && Math.abs(ex[k] - ch[k]) <= 0.011)) diffs.push({ name: e.name, field: k, export: ex[k], chain: ch[k] });
}
if (byName.size !== exRows.length) fail('the chain has ' + byName.size + ' hab buildings, the export ' + exRows.length);

// ---- the habs players have placed (optional evidence)
let placed = null;
const placedArg = process.argv.indexOf('--placed');
const placedPath = placedArg > 0 && process.argv[placedArg + 1] ? path.resolve(process.argv[placedArg + 1]) : path.join(ROOT, 'Data', 'c4-live', 'habs-placed.json');
if (fs.existsSync(placedPath)) {
    const P = JSON.parse(fs.readFileSync(placedPath, 'utf8'));
    const built = (P.habs || []).filter(h => h.all > 0);
    if (built.length) {
        const tiers = {};
        for (const h of built) { const t = TIER[h.tier]; const s = tiers[t] || (tiers[t] = { habs: 0, capacity: h.cap, mostUsed: 0, mostUsedWithoutCore: 0 }); s.habs++; s.mostUsed = Math.max(s.mostUsed, h.all); s.mostUsedWithoutCore = Math.max(s.mostUsedWithoutCore, h.rest); }
        const idle = built.filter(h => h.jobsSum === h.availableJobSlots);
        const qtyOf = (h, re) => h.b.filter(x => re.test(x.name)).reduce((t, x) => t + x.qty, 0);
        // the Tier 1 test of 'does the core use the hab's slots': how many XXS stations fit with and without it
        const t1 = habs.find(h => h.tier === 1), core1 = buildings.find(b => b.kind === 'hab' && b.tier === 1), xxs = buildings.find(b => b.kind === 'station' && b.size === 'XXS');
        const t1Habs = built.filter(h => TIER[h.tier] === 1), t1Most = Math.max(0, ...t1Habs.map(h => qtyOf(h, /Station XXS$/)));
        placed = {
            readAt: new Date(P.readAt * 1000).toISOString(), habsRead: P.habs.length, habsWithBuildings: built.length, tiers,
            overCapacityCountingCore: built.filter(h => h.all > h.cap).length, exactlyFullCountingCore: built.filter(h => h.all === h.cap).length,
            withStorage: built.filter(h => h.b.some(x => /Cargo Storage/.test(x.name))).length,
            // only storage above Tier 1 can tell: the export gave Tier 1 storage no job either
            withStorageAboveTier1: built.filter(h => h.b.some(x => /Cargo Storage T[2-5]$/.test(x.name))).length,
            tier1: { habs: t1Habs.length, mostXxsStations: t1Most, habsWithThatMany: t1Habs.filter(h => qtyOf(h, /Station XXS$/) === t1Most).length, xxsThatFitCountingCore: Math.floor((t1.capacity - core1.slots) / xxs.slots), xxsThatFitWithoutCore: Math.floor(t1.capacity / xxs.slots) },
            habsWithMoreThanOneCore: built.filter(h => qtyOf(h, /^Crafting Hab Tier \d$/) > 1).length,
            mostStationsInOneHab: Math.max(...built.map(h => h.b.filter(x => /Crafting Station/.test(x.name)).reduce((t, x) => t + x.qty, 0))),
            // jobs free can only be at or under what the buildings give; a storage job would show as MORE free jobs than stations + core give
            moreFreeJobsThanCoreAndStationsGive: built.filter(h => h.availableJobSlots > h.b.filter(x => !/Cargo Storage/.test(x.name)).reduce((t, x) => t + x.jobs * x.qty, 0)).length,
            idleHabsWhereJobsEqualTheBuildings: idle.length,
            storageEqualsTheBuildings: built.filter(h => h.storeSum === h.capacity).length
        };
        // the page prints these two rules as what the placed habs show: a read that says otherwise must not be published
        if (placed.overCapacityCountingCore > 0) fail(placed.overCapacityCountingCore + ' placed habs hold more than their slots with the core counted: the rule "the core uses the hab\'s slots" does not hold on this read');
        if (placed.moreFreeJobsThanCoreAndStationsGive > 0) fail(placed.moreFreeJobsThanCoreAndStationsGive + ' placed habs have more free jobs than their core and stations give: the rule "storage gives no job" does not hold on this read');
    }
}

const meta = {
    what: 'Crafting hab tiers and hab buildings as the chain holds them. habs[].capacity = slots a hab holds; buildings[].slots = slots a building takes (the hab core included); timeMultiplier = crafting time multiplier of a station (speed = 1 / timeMultiplier).',
    chainReadAt: new Date(checkedAt * 1000).toISOString(), tablesUnchangedSince: new Date(Math.max(H.t.readAt, B.t.readAt) * 1000).toISOString(), chainEpoch: (INDEX && INDEX.epoch) || B.t.epoch || null,
    sha256: { crafting_habs: sha(H.buf), hab_buildings: sha(B.buf), research_catalog: sha(R.buf), export: sha(exportBuf) },
    habTiers: habs.length, buildings: buildings.length, exportDiffers: diffs
};
const body = '// Generated by RefreshData/crafting-hab-chain.mjs - do not edit. Sources and proof are in meta.\n'
    + 'const craftingHabChain = ' + JSON.stringify({ meta, habs, buildings, jobNodes, placed }) + ';\n\n'
    + "if (typeof window !== 'undefined') {\n    window.craftingHabChain = craftingHabChain;\n}\n\n"
    + "if (typeof module !== 'undefined' && module.exports) {\n    module.exports = craftingHabChain;\n}\n";

console.log('hab tiers ' + habs.map(h => 'T' + h.tier + ' holds ' + h.capacity).join(', '));
console.log('buildings ' + buildings.length + ': ' + buildings.map(b => b.name.replace(/^(Crafting )?Hab /, '') + ' takes ' + b.slots).join(', '));
console.log('export differs from the chain in ' + diffs.length + ' places:'); diffs.forEach(d => console.log('  ' + d.name + ' ' + d.field + ': export ' + d.export + ', chain ' + d.chain));
console.log('job research: ' + jobNodes.map(n => n.name + ' +' + n.jobs).join(', '));
console.log('placed habs: ' + (placed ? JSON.stringify(placed) : 'no Data/c4-live/habs-placed.json (run Tools/c4-live/probe-habs.mjs)'));
if (CHECK) { const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : ''; if (cur.replace(/\r\n/g, '\n') !== body) fail('--check: ' + OUT + ' differs from a fresh build'); console.log('--check: the file on disk is current'); process.exit(0); }
const tmp = OUT + '.tmp'; fs.writeFileSync(tmp, body); fs.renameSync(tmp, OUT);
console.log('wrote ' + OUT + ' (' + body.length + ' bytes)');
