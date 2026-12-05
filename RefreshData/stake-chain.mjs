// stake-chain.mjs - the claim stake building and stake tables as the CHAIN holds them -> Data/stake-chain-data.js
//
// WHY (2026-12-04): the Claim Stake Builder took every number from the export bundle (Data/buildings-data.js), which
// differs from the chain (storage, rates, power, cost, slots), and offered only buildings of the stake's own tier. Owner
// rule 2026-11-29: the chain is always right. This bundle is what the builder reads (window.stakeChain).
//
// SOURCES (local, not published; written by Tools/c4-live/config-snapshot.mjs):
//   Data/c4-live/config/claim_stake_buildings.json    every building: tier, slots, power, crew, storage, rates, cost, tags
//   Data/c4-live/config/claim_stake_definitions.json  the 5+ stake tiers (and what each holds)
//
// FIELDS (buildings): key = name lowercased, every non [a-z0-9] removed. tier = 1..5 from minimumTier. storage =
//   resourceStorageRaw. ps = units per second (raw / 1024). q = construction cost quantity. req / prov = requiredTagIds /
//   providedTagIds: a building may stand on a stake of tier >= its tier when every req tag is provided by the stake or
//   by a building already placed. power: positive = produced, negative = used (chain sign kept).
//
//   node RefreshData/stake-chain.mjs            write the data file
//   node RefreshData/stake-chain.mjs --check    everything but the write; exit 1 when the file on disk differs
// Exit 1 and nothing written (the old file stays) on: a missing or empty table, a name key shared by two rows, a
// tier that is not one..five, a number that is not finite.
//   CLAUDE_STAKE_CHAIN_CFG / CLAUDE_STAKE_CHAIN_OUT override the table folder and the output file (used by the check).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const OUT = process.env.CLAUDE_STAKE_CHAIN_OUT || path.join(ROOT, 'Data', 'stake-chain-data.js');
const CFG = process.env.CLAUDE_STAKE_CHAIN_CFG || path.join(ROOT, 'Data', 'c4-live', 'config');
const CHECK = process.argv.includes('--check');
const fail = m => { console.error('REFUSED: ' + m); process.exit(1); };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const table = name => { const p = path.join(CFG, name + '.json'); if (!fs.existsSync(p)) fail('no chain snapshot at ' + p + ' (run Tools/c4-live/config-snapshot.mjs)'); const buf = fs.readFileSync(p); const t = JSON.parse(buf); if (!Array.isArray(t.rows) || !t.rows.length) fail(name + ' has no rows'); return { buf, t }; };
const TIER = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const keyOf = n => String(n).toLowerCase().replace(/[^a-z0-9]/g, '');
const num = (v, what) => { const n = Number(v); if (!Number.isFinite(n)) fail(what + ' is not a number: ' + JSON.stringify(v)); return n; };
const tags = (a, what) => { if (!Array.isArray(a) || a.some(x => !Number.isInteger(x))) fail(what + ' is not a list of tag ids'); return a.slice(); };
const rates = (a, what) => { if (!Array.isArray(a)) fail(what + ' is not a list'); return a.map(e => ({ r: String(e.cargo), ps: num(e.rate && e.rate.value, what + ' ' + e.cargo + ' rate') })); };

const costOf = r => (r.constructionCost || []).map(c => ({ r: String(c.cargo), q: num(c.quantityRaw, r.name + ' cost ' + c.cargo) }));
const B = table('claim_stake_buildings'), D = table('claim_stake_definitions');
const indexPath = path.join(CFG, 'index.json'), INDEX = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, 'utf8')) : null;
const checkedAt = INDEX && INDEX.tables && ['claim_stake_buildings', 'claim_stake_definitions'].every(t => INDEX.tables[t] && INDEX.tables[t].ok) ? INDEX.takenAt : Math.max(B.t.readAt, D.t.readAt);

const buildings = {};
for (const r of B.t.rows) {
    const k = keyOf(r.name); if (!k) fail('a building has no name: id ' + r.id);
    if (buildings[k]) {
        // the chain holds one Storage Module row per planet type: same name and numbers, a different construction cost. Any other
        // difference between two rows with one key is a collision this tool refuses.
        const o = buildings[k].src, same = JSON.stringify({ ...o, id: 0, constructionCost: 0, refunds: 0 }) === JSON.stringify({ ...r, id: 0, constructionCost: 0, refunds: 0 });
        if (!same) fail('two buildings share the key "' + k + '" (' + o.id + ' and ' + r.id + ') and differ in more than their cost');
        buildings[k].variants.push({ id: r.id, cost: costOf(r) }); continue;
    }
    const tier = TIER[r.minimumTier]; if (!tier) fail(r.name + ' has minimumTier ' + JSON.stringify(r.minimumTier));
    buildings[k] = {
        id: r.id, name: r.name, tier, slots: num(r.slots, r.name + ' slots'), power: num(r.power, r.name + ' power'),
        neededCrew: num(r.neededCrew, r.name + ' neededCrew'), crewSlots: num(r.crewSlots, r.name + ' crewSlots'),
        storage: num(r.resourceStorageRaw, r.name + ' storage'), buildSeconds: num(r.constructionDurationSeconds, r.name + ' duration'),
        req: tags(r.requiredTagIds, r.name + ' requiredTagIds'), prov: tags(r.providedTagIds, r.name + ' providedTagIds'),
        extract: rates(r.resourceExtraction, r.name + ' extraction'), net: rates(r.netResourceProduction, r.name + ' net'),
        cost: costOf(r)
    };
    buildings[k].src = r; buildings[k].variants = [{ id: r.id, cost: buildings[k].cost }];
}
// one row per name: variants lists every chain row of that name (id + cost) - more than one only where the chain has one per planet type; cost = the lowest id's
for (const b of Object.values(buildings)) { delete b.src; if (b.variants.length === 1) delete b.variants; }
const stakes = {};
for (const r of D.t.rows) {
    const k = keyOf(r.name); if (!k) fail('a stake has no name: id ' + r.id);
    if (stakes[k]) fail('two stakes share the key "' + k + '"');
    const tier = TIER[r.tier]; if (!tier) fail(r.name + ' has tier ' + JSON.stringify(r.tier));
    stakes[k] = { id: r.id, name: r.name, tier, slots: num(r.slots, r.name + ' slots'), req: tags(r.requiredTagIds, r.name + ' requiredTagIds'), prov: tags(r.providedTagIds, r.name + ' providedTagIds') };
}

const meta = {
    what: 'Claim stake buildings and stake tiers as the chain holds them. Per building: tier = minimumTier (a building stands on a stake of tier >= tier when every req tag is present); storage in raw units; extract/net/cost.ps = units per second (raw/1024), net.ps < 0 = consumed, > 0 = produced; power > 0 produced, < 0 used; cost.q = units.',
    chainReadAt: new Date(checkedAt * 1000).toISOString(), tablesUnchangedSince: new Date(Math.max(B.t.readAt, D.t.readAt) * 1000).toISOString(), chainEpoch: (INDEX && INDEX.epoch) || B.t.epoch || null,
    sha256: { claim_stake_buildings: sha(B.buf), claim_stake_definitions: sha(D.buf) },
    buildingCount: Object.keys(buildings).length, stakeCount: Object.keys(stakes).length
};
const body = '// Generated by RefreshData/stake-chain.mjs - do not edit. Sources and proof are in meta.\n'
    + 'const stakeChain = ' + JSON.stringify({ meta, buildings, stakes }) + ';\n\n'
    + "if (typeof window !== 'undefined') {\n    window.stakeChain = stakeChain;\n}\n\n"
    + "if (typeof module !== 'undefined' && module.exports) {\n    module.exports = stakeChain;\n}\n";

console.log('buildings ' + meta.buildingCount + ', stakes ' + meta.stakeCount + ', chainReadAt ' + meta.chainReadAt);
if (CHECK) { const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : ''; if (cur.replace(/\r\n/g, '\n') !== body) fail('--check: ' + OUT + ' differs from a fresh build'); console.log('--check: the file on disk is current'); process.exit(0); }
const tmp = OUT + '.tmp'; fs.writeFileSync(tmp, body); fs.renameSync(tmp, OUT);
console.log('wrote ' + OUT + ' (' + body.length + ' bytes)');
