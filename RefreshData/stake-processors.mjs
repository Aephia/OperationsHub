// stake-processors.mjs - claim-stake PROCESSORS as the chain holds them, beside every starbase recipe that makes the same
// cargo -> Data/stake-processors-data.js (window.stakeProcessors / module.exports)
//
// WHY (2026-12-06): the hub was behind the chain on processors. On chain a processor needs ONE resource tag on the body
// (tag id >= 300, equal to the cargo id of that resource) or none at all, and many of them make goods a starbase also
// crafts. The Command Deck, the Stake Builder and the Recipe and Resources explorers all read this one bundle.
//
// SOURCES (local, not published; written by Tools/c4-live/config-snapshot.mjs):
//   Data/c4-live/config/claim_stake_buildings.json   a processor = a building whose netResourceProduction has a positive rate
//   Data/c4-live/config/recipes.json                 every chain crafting recipe (starbase side)
//   Data/c4-live/config/cargo.json                   cargo id, name, storageCost (256 = one cargo unit)
//
// FIELDS: family = building name without " Tier N"; key = family lowercased, every non [a-z0-9] removed. tier = 1..5 from
//   minimumTier. perSecond = output rate raw / 1024. power = units USED (chain power negated). inputs[].perUnit = input
//   rate / output rate. size = storageCost / 256. needs = the one requiredTagId >= 300 as a cargo (null = any planet).
//   research = researchRequirementIds as on chain. starbase = every chain recipe whose output cargo id equals the family's
//   output cargo id; perUnit = ingredient quantity / output quantity; level = N of "level-N"; fastest first, then lowest
//   level, then id. kind is judged on the Tier 1 row (the lowest tier when a family has no Tier 1) against starbase[]:
//   "stake-only" no starbase recipe; "same" a recipe with the same input cargo ids at the same perUnit; "quantities" the
//   same ids at other amounts; "alternate" every recipe uses another set of inputs.
//   No address, wallet or mint field is copied: names, ids and numbers only.
//
//   node RefreshData/stake-processors.mjs            write the data file
//   node RefreshData/stake-processors.mjs --check    everything but the write; exit 1 when the file on disk differs
// Exit 1 and nothing written (the old file stays) on: a missing or empty table, a processor with no or two outputs, a name
// that is not "<family> Tier N" or whose N differs from minimumTier, two rows of one family at one tier, a family whose
// output or resource tag differs between tiers, more than one resource tag, a cargo id missing from cargo.json, a number
// that is not finite, a processor that produces power, no processor at all.
//   CLAUDE_STAKE_PROC_CFG / CLAUDE_STAKE_PROC_OUT override the table folder and the output file (used by the check).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const OUT = process.env.CLAUDE_STAKE_PROC_OUT || path.join(ROOT, 'Data', 'stake-processors-data.js');
const CFG = process.env.CLAUDE_STAKE_PROC_CFG || path.join(ROOT, 'Data', 'c4-live', 'config');
const CHECK = process.argv.includes('--check');
const fail = m => { console.error('REFUSED: ' + m); process.exit(1); };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const table = name => {
    const p = path.join(CFG, name + '.json'); if (!fs.existsSync(p)) fail('no chain snapshot at ' + p + ' (run Tools/c4-live/config-snapshot.mjs)');
    const buf = fs.readFileSync(p); let t; try { t = JSON.parse(buf); } catch (e) { fail(name + ' is not JSON: ' + e.message); }
    if (!t || !Array.isArray(t.rows) || !t.rows.length) fail(name + ' has no rows'); return { buf, t };
};
const TIER = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const RESOURCE_TAG = 300;
const keyOf = n => String(n).toLowerCase().replace(/[^a-z0-9]/g, '');
const num = (v, what) => { const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v); if (v === null || typeof v === 'boolean' || !Number.isFinite(n)) fail(what + ' is not a number: ' + JSON.stringify(v)); return n; };
const int = (v, what) => { const n = num(v, what); if (!Number.isInteger(n)) fail(what + ' is not a whole number: ' + JSON.stringify(v)); return n; };

const B = table('claim_stake_buildings'), R = table('recipes'), C = table('cargo');
const indexPath = path.join(CFG, 'index.json'), INDEX = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, 'utf8')) : null;
const NAMES = ['claim_stake_buildings', 'recipes', 'cargo'];
const checkedAt = INDEX && INDEX.tables && NAMES.every(t => INDEX.tables[t] && INDEX.tables[t].ok) ? INDEX.takenAt : Math.max(B.t.readAt, R.t.readAt, C.t.readAt);
if (!Number.isFinite(checkedAt)) fail('no read time in the tables or index.json');

const cargo = new Map();
for (const c of C.t.rows) { const id = int(c.id, 'cargo id'); if (cargo.has(id)) fail('cargo id ' + id + ' twice'); cargo.set(id, { name: String(c.name), size: num(c.storageCost, 'cargo ' + id + ' storageCost') / 256 }); }
const cargoOf = (id, what) => { const c = cargo.get(id); if (!c) fail(what + ': cargo id ' + id + ' is not in cargo.json'); return c; };

// every chain recipe by output cargo id
const recipesByOutput = new Map();
for (const r of R.t.rows) {
    const id = int(r.id, 'recipe id');
    if (!Array.isArray(r.outputs) || r.outputs.length !== 1) fail('recipe ' + id + ' has ' + (r.outputs ? r.outputs.length : 'no') + ' outputs');
    const o = r.outputs[0], outId = int(o.id, 'recipe ' + id + ' output id'), outQ = num(o.quantityRaw, 'recipe ' + id + ' output quantity');
    if (!(outQ > 0)) fail('recipe ' + id + ' makes ' + outQ + ' units');
    const lv = /^level-(\d+)$/.exec(String(r.minimumStarbaseLevel)); if (!lv) fail('recipe ' + id + ' minimumStarbaseLevel ' + JSON.stringify(r.minimumStarbaseLevel));
    if (!Array.isArray(r.ingredients)) fail('recipe ' + id + ' has no ingredient list');
    const row = {
        id, name: String(r.name), seconds: num(r.craftingDurationSeconds, 'recipe ' + id + ' seconds'), level: Number(lv[1]),
        inputs: r.ingredients.map(i => { const cid = int(i.id, 'recipe ' + id + ' ingredient id'); return { name: cargoOf(cid, 'recipe ' + id).name, cargoId: cid, perUnit: num(i.quantityRaw, 'recipe ' + id + ' ingredient ' + cid) / outQ }; })
    };
    cargoOf(outId, 'recipe ' + id + ' output');
    if (!recipesByOutput.has(outId)) recipesByOutput.set(outId, []);
    recipesByOutput.get(outId).push(row);
}

// processors grouped by family
const fams = new Map(), quiet = [];
for (const r of B.t.rows) {
    if (!Array.isArray(r.netResourceProduction)) fail(r.name + ' netResourceProduction is not a list');
    const net = r.netResourceProduction.map(e => ({ cargoId: int(e.cargoId, r.name + ' net cargo id'), ps: num(e.rate && e.rate.raw, r.name + ' net rate ' + e.cargoId) / 1024 }));
    const outs = net.filter(e => e.ps > 0);
    // a row that only consumes may be a tier of a processor family whose output rate fell to 0: remember it, the family check below refuses
    if (!outs.length) { const sk = /^(.+) Tier [1-5]$/.exec(String(r.name)); if (sk && net.some(e => e.ps < 0)) quiet.push({ key: keyOf(sk[1]), name: String(r.name) }); continue; }
    if (outs.length > 1) fail(r.name + ' produces ' + outs.length + ' cargos');
    const m = /^(.+) Tier ([1-5])$/.exec(String(r.name)); if (!m) fail('processor name "' + r.name + '" is not "<family> Tier N"');
    const tier = TIER[r.minimumTier]; if (!tier) fail(r.name + ' has minimumTier ' + JSON.stringify(r.minimumTier));
    if (tier !== Number(m[2])) fail(r.name + ' has minimumTier ' + r.minimumTier);
    if (!Array.isArray(r.requiredTagIds) || r.requiredTagIds.some(x => !Number.isInteger(x))) fail(r.name + ' requiredTagIds is not a list of tag ids');
    const res = r.requiredTagIds.filter(x => x >= RESOURCE_TAG); if (res.length > 1) fail(r.name + ' needs ' + res.length + ' resource tags');
    if (!Array.isArray(r.researchRequirementIds) || r.researchRequirementIds.some(x => !Number.isInteger(x))) fail(r.name + ' researchRequirementIds is not a list of ids');
    const power = num(r.power, r.name + ' power'); if (power > 0) fail(r.name + ' produces power');
    const out = outs[0];
    const fam = m[1], key = keyOf(fam); if (!key) fail('processor family with no name: ' + r.name);
    if (!fams.has(key)) fams.set(key, { family: fam, outId: out.cargoId, tag: res.length ? res[0] : null, tiers: [] });
    const F = fams.get(key);
    if (F.family !== fam) fail('families "' + F.family + '" and "' + fam + '" share the key ' + key);
    if (F.outId !== out.cargoId) fail(fam + ' makes cargo ' + F.outId + ' and ' + out.cargoId);
    if (F.tag !== (res.length ? res[0] : null)) fail(fam + ' needs resource tag ' + F.tag + ' and ' + res[0]);
    if (F.tiers.some(t => t.tier === tier)) fail(fam + ' has two Tier ' + tier + ' rows');
    cargoOf(out.cargoId, r.name + ' output');
    F.tiers.push({
        tier, building: String(r.name), perSecond: out.ps, crew: num(r.neededCrew, r.name + ' neededCrew'), power: -power, slots: num(r.slots, r.name + ' slots'),
        inputs: net.filter(e => e.ps < 0).map(e => { const c = cargoOf(e.cargoId, r.name + ' input'); return { name: c.name, cargoId: e.cargoId, perUnit: -e.ps / out.ps, size: c.size }; }),
        research: r.researchRequirementIds.slice()
    });
}
if (!fams.size) fail('no processor in claim_stake_buildings (no building with a positive net rate)');
// a family must not lose a tier silently: a row of a processor family with no positive output rate, or a gap in its tiers
for (const q of quiet) if (fams.has(q.key)) fail(q.name + ' has no positive output rate but its family has processor tiers (a family is never written without a tier)');
for (const F of fams.values()) { const ts = F.tiers.map(t => t.tier).sort((a, b) => a - b); for (let i = 1; i < ts.length; i++) if (ts[i] !== ts[i - 1] + 1) fail(F.family + ' has tiers ' + ts.join(', ') + ': a tier is missing'); }

const EPS = 1e-9, close = (a, b) => Math.abs(a - b) <= EPS * Math.max(1, Math.abs(a), Math.abs(b));
const idsOf = ins => ins.map(i => i.cargoId).sort((a, b) => a - b).join(',');
function kindOf(t1, starbase) {
    if (!starbase.length) return 'stake-only';
    const ids = idsOf(t1.inputs), sameIds = starbase.filter(s => idsOf(s.inputs) === ids);
    if (!sameIds.length) return 'alternate';
    const per = new Map(t1.inputs.map(i => [i.cargoId, i.perUnit]));
    return sameIds.some(s => s.inputs.every(i => close(i.perUnit, per.get(i.cargoId)))) ? 'same' : 'quantities';
}

const families = [];
for (const [key, F] of fams) {
    const o = cargo.get(F.outId);
    const starbase = (recipesByOutput.get(F.outId) || []).slice().sort((a, b) => a.seconds - b.seconds || a.level - b.level || a.id - b.id);
    const tiers = F.tiers.sort((a, b) => a.tier - b.tier);
    families.push({
        key, family: F.family, output: { name: o.name, cargoId: F.outId, size: o.size },
        needs: F.tag === null ? null : { name: cargoOf(F.tag, F.family + ' resource tag').name, cargoId: F.tag },
        kind: kindOf(tiers[0], starbase), tiers, starbase
    });
}
families.sort((a, b) => a.family < b.family ? -1 : a.family > b.family ? 1 : 0);
const count = k => families.filter(f => f.kind === k).length;

const meta = {
    what: 'Claim-stake processors as the chain holds them, one row per family (name without " Tier N"), with every chain starbase recipe that makes the same cargo. perSecond = units per second (raw/1024), modelled at full supply; power = units used; inputs[].perUnit = input per output unit; size = cargo units of storage per unit; needs = the one resource the body must hold (null = any planet); kind judged on the lowest tier against starbase[].',
    chainReadAt: new Date(checkedAt * 1000).toISOString(),
    sha256: { claim_stake_buildings: sha(B.buf), recipes: sha(R.buf), cargo: sha(C.buf) },
    familyCount: families.length,
    kinds: { same: count('same'), quantities: count('quantities'), alternate: count('alternate'), stakeOnly: count('stake-only') },
    needsDeposit: families.filter(f => f.needs).length, anyPlanet: families.filter(f => !f.needs).length
};
const body = '// Generated by RefreshData/stake-processors.mjs - do not edit. Sources and proof are in meta.\n'
    + 'const stakeProcessors = ' + JSON.stringify({ meta, families }) + ';\n\n'
    + "if (typeof window !== 'undefined') {\n    window.stakeProcessors = stakeProcessors;\n}\n\n"
    + "if (typeof module !== 'undefined' && module.exports) {\n    module.exports = stakeProcessors;\n}\n";

console.log('families ' + meta.familyCount + ' (same ' + meta.kinds.same + ', quantities ' + meta.kinds.quantities + ', alternate ' + meta.kinds.alternate + ', stake-only ' + meta.kinds.stakeOnly + '; needs a deposit ' + meta.needsDeposit + ', any planet ' + meta.anyPlanet + '), chainReadAt ' + meta.chainReadAt);
if (CHECK) { const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : ''; if (cur.replace(/\r\n/g, '\n') !== body) fail('--check: ' + OUT + ' differs from a fresh build'); console.log('--check: the file on disk is current'); process.exit(0); }
const tmp = OUT + '.tmp'; fs.writeFileSync(tmp, body); fs.renameSync(tmp, OUT);
console.log('wrote ' + OUT + ' (' + body.length + ' bytes)');
