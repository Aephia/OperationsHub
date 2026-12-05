// stake-chain-data-check.js - Data/stake-chain-data.js against the chain tables it was generated from.
//   node Test/stake-chain-data-check.js
// Needs the local tables Data/c4-live/config/claim_stake_*.json (git-ignored); without them it exits 2 (not a pass).
// Groups: A every chain row is in the bundle, values equal an independent re-read; B no key collisions; C a corrupted
// bundle FAILS the comparison (the comparison is proven able to fail); D an empty table is refused and the old bundle
// stays byte-identical; E the file on disk is what a fresh run builds; F positive controls.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), cp = require('child_process');
const ROOT = path.resolve(__dirname, '..'), CFG = path.join(ROOT, 'Data', 'c4-live', 'config');
const BUNDLE = path.join(ROOT, 'Data', 'stake-chain-data.js'), GEN = path.join(ROOT, 'RefreshData', 'stake-chain.mjs');
let fails = 0, passes = 0;
const ok = (c, label) => { if (c) passes++; else { fails++; console.log('FAIL ' + label); } };
const tbl = n => { const p = path.join(CFG, n + '.json'); if (!fs.existsSync(p)) { console.log('SKIP: no chain table ' + p); process.exit(2); } return JSON.parse(fs.readFileSync(p, 'utf8')).rows; };
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

const rowsB = tbl('claim_stake_buildings'), rowsD = tbl('claim_stake_definitions');
const load = f => { delete require.cache[require.resolve(f)]; return require(f); };

// independent re-read: written from the table with its own code (no use of the generator's helpers)
const TIERS = ['one', 'two', 'three', 'four', 'five'];
const slug = s => s.toLowerCase().split('').filter(c => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')).join('');
function compare(S, label) {
    const bad = [];
    const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) bad.push(what + ': bundle ' + JSON.stringify(a) + ' table ' + JSON.stringify(b)); };
    const seen = new Set();
    for (const r of rowsB) {
        const k = slug(r.name), b = S.buildings[k];
        if (!b) { bad.push('missing building ' + r.name); continue; }
        seen.add(k);
        const first = !(b.variants) || b.variants[0].id === r.id;
        if (b.variants) { const v = b.variants.find(x => x.id === r.id); if (!v) { bad.push('variant missing ' + r.id); continue; } eq(v.cost, r.constructionCost.map(c => ({ r: c.cargo, q: Number(c.quantityRaw) })), r.name + ' variant ' + r.id + ' cost'); }
        else eq(b.id, r.id, r.name + ' id');
        if (!first) continue;
        eq(b.id, r.id, r.name + ' id'); eq(b.name, r.name, r.name + ' name'); eq(b.tier, TIERS.indexOf(r.minimumTier) + 1, r.name + ' tier');
        eq(b.slots, r.slots, r.name + ' slots'); eq(b.power, r.power, r.name + ' power'); eq(b.neededCrew, r.neededCrew, r.name + ' neededCrew'); eq(b.crewSlots, r.crewSlots, r.name + ' crewSlots');
        eq(b.storage, Number(r.resourceStorageRaw), r.name + ' storage'); eq(b.buildSeconds, Number(r.constructionDurationSeconds), r.name + ' buildSeconds');
        eq(b.req, r.requiredTagIds, r.name + ' req'); eq(b.prov, r.providedTagIds, r.name + ' prov');
        eq(b.extract, r.resourceExtraction.map(e => ({ r: e.cargo, ps: Number(e.rate.raw) / 1024 })), r.name + ' extract');
        eq(b.net, r.netResourceProduction.map(e => ({ r: e.cargo, ps: Number(e.rate.raw) / 1024 })), r.name + ' net');
        eq(b.cost, r.constructionCost.map(c => ({ r: c.cargo, q: Number(c.quantityRaw) })), r.name + ' cost');
    }
    for (const k of Object.keys(S.buildings)) if (!seen.has(k)) bad.push('bundle has a building the table does not: ' + k);
    const sd = new Set();
    for (const r of rowsD) {
        const k = slug(r.name), s = S.stakes[k]; sd.add(k);
        if (!s) { bad.push('missing stake ' + r.name); continue; }
        eq(s, { id: r.id, name: r.name, tier: TIERS.indexOf(r.tier) + 1, slots: r.slots, req: r.requiredTagIds, prov: r.providedTagIds }, r.name + ' stake');
    }
    for (const k of Object.keys(S.stakes)) if (!sd.has(k)) bad.push('bundle has a stake the table does not: ' + k);
    return bad;
}

// ---- A: the real bundle equals the table
const S = load(BUNDLE);
const bad = compare(S, 'real');
bad.slice(0, 10).forEach(b => console.log('  ' + b));
ok(bad.length === 0, 'A bundle equals an independent re-read of the table (' + bad.length + ' differences)');
ok(Object.keys(S.buildings).length > 0 && Object.keys(S.stakes).length === rowsD.length, 'A counts: ' + Object.keys(S.buildings).length + ' buildings, ' + Object.keys(S.stakes).length + ' stakes of ' + rowsD.length);
const bytes = fs.readFileSync(path.join(CFG, 'claim_stake_buildings.json'));
ok(S.meta.sha256.claim_stake_buildings === crypto.createHash('sha256').update(bytes).digest('hex'), 'A meta sha256 of the buildings table matches the table on disk');
ok(S.meta.sha256.claim_stake_definitions === sha(path.join(CFG, 'claim_stake_definitions.json')), 'A meta sha256 of the definitions table matches');
ok(!isNaN(Date.parse(S.meta.chainReadAt)), 'A meta.chainReadAt is an ISO date: ' + S.meta.chainReadAt);

// ---- B: key collisions. Two DIFFERENT names on one key = collision. Same name repeated is allowed only as variants that list every row id.
const byKey = new Map();
for (const r of rowsB) { const k = slug(r.name); (byKey.get(k) || byKey.set(k, new Set()).get(k)).add(r.name); }
const collisions = [...byKey.entries()].filter(([, n]) => n.size > 1);
ok(collisions.length === 0, 'B key collisions between different names = ' + collisions.length);
const idsByName = new Map(); for (const r of rowsB) (idsByName.get(r.name) || idsByName.set(r.name, []).get(r.name)).push(r.id);
let badVar = 0;
for (const [n, ids] of idsByName) { const b = S.buildings[slug(n)]; const have = b && b.variants ? b.variants.map(v => v.id) : [b && b.id]; if (JSON.stringify(have) !== JSON.stringify(ids)) badVar++; }
ok(badVar === 0, 'B every chain row id of a repeated name is in variants (' + badVar + ' names off)');
const rep = [...idsByName.values()].filter(a => a.length > 1).length;
console.log('  repeated names with variants: ' + rep);
ok(rep > 0, 'B positive control: the table does hold repeated names (Storage Module), so the variants check ran');

// ---- C: a corrupted bundle must FAIL the comparison
const corrupt = (mut, label) => { const c = JSON.parse(JSON.stringify(S)); mut(c); ok(compare(c, label).length > 0, 'C corrupted bundle FAILS: ' + label); };
corrupt(c => { c.buildings.terrestrialcentralhubtier1.storage += 1; }, 'storage +1');
corrupt(c => { delete c.buildings.orebreakercopperoretier2; }, 'a building removed');
corrupt(c => { c.buildings.orebreakercopperoretier2.extract[0].ps *= 2; }, 'extract rate doubled');
corrupt(c => { c.buildings.chromiteprocessortier1.net[0].ps = 1; }, 'net sign flipped');
corrupt(c => { c.buildings.storagemoduletier1.variants[3].cost[0].q += 1; }, 'a Storage Module variant cost');
corrupt(c => { c.buildings.orebreakercopperoretier2.req = [8]; }, 'tag list');
corrupt(c => { c.stakes.claimstaketier1.slots = 66; }, 'stake slots');
corrupt(c => { c.buildings.zzextra = { id: 1 }; }, 'an extra building');

// ---- D: an empty table is refused and the old bundle stays byte-identical (generator run on COPIES, never the real files)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stake-chain-'));
try {
    const cfg = path.join(tmp, 'cfg'); fs.mkdirSync(cfg);
    for (const f of fs.readdirSync(CFG)) if (/^claim_stake_.*\.json$|^index\.json$/.test(f)) fs.copyFileSync(path.join(CFG, f), path.join(cfg, f));
    const out = path.join(tmp, 'out.js');
    const run = () => cp.spawnSync(process.execPath, [GEN], { env: { ...process.env, CLAUDE_STAKE_CHAIN_CFG: cfg, CLAUDE_STAKE_CHAIN_OUT: out }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
    const r0 = run(); ok(r0.status === 0 && fs.existsSync(out), 'D positive control: the generator runs on the copied tables (exit ' + r0.status + ')');
    ok(sha(out) === sha(BUNDLE), 'D the copy build is byte-identical to Data/stake-chain-data.js');
    const before = sha(out);
    const tpath = path.join(cfg, 'claim_stake_buildings.json'), T = JSON.parse(fs.readFileSync(tpath, 'utf8'));
    const refuse = (mut, label) => {
        const orig = fs.readFileSync(tpath); const t = JSON.parse(orig); mut(t); fs.writeFileSync(tpath, JSON.stringify(t));
        const r = run(); fs.writeFileSync(tpath, orig);
        ok(r.status === 1 && /REFUSED/.test(r.stderr) && sha(out) === before, 'D refused (' + label + '): exit ' + r.status + ', old bundle ' + (sha(out) === before ? 'intact' : 'CHANGED'));
    };
    refuse(t => { t.rows = []; }, 'empty buildings table');
    refuse(t => { t.rows.push({ ...t.rows[0], id: 99999, slots: 7 }); }, 'two different buildings on one key');
    refuse(t => { t.rows[0].minimumTier = 'six'; }, 'unknown tier');
    refuse(t => { t.rows[0].power = 'x'; }, 'a power that is not a number');
    fs.writeFileSync(path.join(cfg, 'claim_stake_definitions.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(CFG, 'claim_stake_definitions.json'), 'utf8')), rows: [] }));
    const rd = run(); ok(rd.status === 1 && sha(out) === before, 'D refused: empty definitions table, old bundle intact (exit ' + rd.status + ')');
    // negative control for the refusal: the same run with the table restored succeeds again (the refusals above were about the tables, not the setup)
    fs.copyFileSync(path.join(CFG, 'claim_stake_definitions.json'), path.join(cfg, 'claim_stake_definitions.json'));
    const rr = run(); ok(rr.status === 0 && sha(out) === before, 'D restored tables build again, same bytes');
    // E: --check
    const rc = cp.spawnSync(process.execPath, [GEN, '--check'], { env: { ...process.env, CLAUDE_STAKE_CHAIN_CFG: cfg, CLAUDE_STAKE_CHAIN_OUT: out }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    ok(rc.status === 0, 'E --check passes on a current file');
    fs.writeFileSync(out, fs.readFileSync(out, 'utf8').replace('"storage":12853', '"storage":12854'));
    const rc2 = cp.spawnSync(process.execPath, [GEN, '--check'], { env: { ...process.env, CLAUDE_STAKE_CHAIN_CFG: cfg, CLAUDE_STAKE_CHAIN_OUT: out }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    ok(rc2.status === 1, 'E --check FAILS on a file with one changed value (exit ' + rc2.status + ')');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

// ---- F: positive controls from the lead's report (chain values the old export lacked)
ok(S.buildings.terrestrialcentralhubtier1.storage === 12853, 'F Terrestrial Central Hub Tier 1 storage 12853');
ok(S.buildings.terrestrialstoragehubtier1.storage === 19280, 'F Terrestrial Storage Hub Tier 1 storage 19280');
ok(S.buildings.storagemoduletier1.storage === 169, 'F Storage Module Tier 1 storage 169');
ok(S.buildings.orebreakercopperoretier2.tier === 2 && S.buildings.orebreakercopperoretier2.extract[0].ps === 2458 / 1024, 'F Ore Breaker Copper Ore Tier 2 tier 2, rate 2458/1024');

console.log((fails ? 'FAIL' : 'PASS') + ' - ' + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
