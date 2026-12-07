// stake-processors-data-check.js - Data/stake-processors-data.js against the chain tables it was generated from.
//   node Test/stake-processors-data-check.js
// Needs the local tables Data/c4-live/config/{claim_stake_buildings,recipes,cargo}.json (git-ignored); without them it
// exits 2 (not a pass). STAKE_PROC_CHECK_CFG / STAKE_PROC_CHECK_BUNDLE point it at another table folder or bundle (used to
// prove that a corrupted table copy or bundle copy makes it FAIL).
// Groups: A every processor row of the table is in the bundle and every value equals an independent re-read (kind judged
// with exact integer cross-multiplication, not the generator's float compare); B a corrupted bundle FAILS the comparison;
// C a corrupted table FAILS the comparison; D a bad table is refused by the generator and the old bundle stays
// byte-identical, --check passes on a current file and fails on a changed one; E positive controls from the lead's facts;
// F no address, wallet or mint field in the bundle.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), cp = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const CFG = process.env.STAKE_PROC_CHECK_CFG || path.join(ROOT, 'Data', 'c4-live', 'config');
const BUNDLE = process.env.STAKE_PROC_CHECK_BUNDLE || path.join(ROOT, 'Data', 'stake-processors-data.js');
const GEN = path.join(ROOT, 'RefreshData', 'stake-processors.mjs');
let fails = 0, passes = 0;
const ok = (c, label) => { if (c) passes++; else { fails++; console.log('FAIL ' + label); } };
const tbl = n => { const p = path.join(CFG, n + '.json'); if (!fs.existsSync(p)) { console.log('SKIP: no chain table ' + p); process.exit(2); } return JSON.parse(fs.readFileSync(p, 'utf8')).rows; };
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const load = f => { delete require.cache[require.resolve(f)]; return require(f); };
const clone = o => JSON.parse(JSON.stringify(o));

const T0 = { buildings: tbl('claim_stake_buildings'), recipes: tbl('recipes'), cargo: tbl('cargo') };

// ---- independent re-read: written from the tables with its own code (none of the generator's helpers)
const TIERS = ['one', 'two', 'three', 'four', 'five'];
const slug = s => s.toLowerCase().split('').filter(c => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')).join('');
function expected(T) {
    const cargo = {}; for (const c of T.cargo) cargo[c.id] = c;
    const byFam = {};
    for (const r of T.buildings) {
        const outs = r.netResourceProduction.filter(e => Number(e.rate.raw) > 0); if (outs.length === 0) continue;
        const cut = r.name.lastIndexOf(' Tier '), fam = r.name.slice(0, cut);
        (byFam[fam] = byFam[fam] || []).push(r);
    }
    const fams = {};
    for (const fam of Object.keys(byFam)) {
        const rows = byFam[fam].slice().sort((a, b) => TIERS.indexOf(a.minimumTier) - TIERS.indexOf(b.minimumTier));
        const outE = rows[0].netResourceProduction.find(e => Number(e.rate.raw) > 0), outId = outE.cargoId;
        const tag = rows[0].requiredTagIds.find(x => x >= 300);
        const tiers = rows.map(r => {
            const o = r.netResourceProduction.find(e => Number(e.rate.raw) > 0), oRaw = Number(o.rate.raw);
            return {
                tier: TIERS.indexOf(r.minimumTier) + 1, building: r.name, perSecond: oRaw / 1024, crew: r.neededCrew, power: -r.power, slots: r.slots,
                inputs: r.netResourceProduction.filter(e => Number(e.rate.raw) < 0).map(e => ({ name: cargo[e.cargoId].name, cargoId: e.cargoId, perUnit: -Number(e.rate.raw) / oRaw, size: cargo[e.cargoId].storageCost / 256, _raw: -Number(e.rate.raw), _out: oRaw })),
                research: r.researchRequirementIds
            };
        });
        const sb = T.recipes.filter(x => x.outputs[0].id === outId).map(x => {
            const q = Number(x.outputs[0].quantityRaw);
            return { id: x.id, name: x.name, seconds: Number(x.craftingDurationSeconds), level: Number(x.minimumStarbaseLevel.split('-')[1]), inputs: x.ingredients.map(i => ({ name: cargo[i.id].name, cargoId: i.id, perUnit: Number(i.quantityRaw) / q, _q: Number(i.quantityRaw), _out: q })) };
        }).sort((a, b) => (a.seconds - b.seconds) || (a.level - b.level) || (a.id - b.id));
        // kind by exact integer cross-multiplication: stake in/out == recipe q/out  <=>  in * recipeOut == q * out
        const t1 = tiers[0], idset = a => JSON.stringify(a.map(i => i.cargoId).sort((x, y) => x - y));
        let kind;
        if (!sb.length) kind = 'stake-only';
        else {
            const sameIds = sb.filter(s => idset(s.inputs) === idset(t1.inputs));
            if (!sameIds.length) kind = 'alternate';
            else kind = sameIds.some(s => s.inputs.every(i => { const k = t1.inputs.find(x => x.cargoId === i.cargoId); return k._raw * i._out === i._q * k._out; })) ? 'same' : 'quantities';
        }
        const strip = o => JSON.parse(JSON.stringify(o, (k, v) => k[0] === '_' ? undefined : v));
        fams[slug(fam)] = strip({
            key: slug(fam), family: fam, output: { name: cargo[outId].name, cargoId: outId, size: cargo[outId].storageCost / 256 },
            needs: tag === undefined ? null : { name: cargo[tag].name, cargoId: tag }, kind, tiers, starbase: sb
        });
    }
    return fams;
}
function compare(S, T) {
    const E = expected(T), bad = [];
    const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) bad.push(what + ': bundle ' + String(JSON.stringify(a)).slice(0, 160) + ' table ' + String(JSON.stringify(b)).slice(0, 160)); };
    const got = {}; for (const f of S.families) { if (got[f.key]) bad.push('bundle key twice: ' + f.key); got[f.key] = f; }
    for (const k of Object.keys(E)) {
        const b = got[k], e = E[k]; if (!b) { bad.push('missing family ' + e.family); continue; }
        for (const field of ['key', 'family', 'output', 'needs', 'kind']) eq(b[field], e[field], e.family + ' ' + field);
        eq(b.tiers.length, e.tiers.length, e.family + ' tier count');
        e.tiers.forEach((t, i) => eq(b.tiers[i], t, e.family + ' tier ' + t.tier));
        eq(b.starbase, e.starbase, e.family + ' starbase');
        eq(Object.keys(b).sort(), ['family', 'key', 'kind', 'needs', 'output', 'starbase', 'tiers'], e.family + ' field names');
    }
    for (const k of Object.keys(got)) if (!E[k]) bad.push('bundle has a family the table does not: ' + k);
    const names = S.families.map(f => f.family); eq(names, names.slice().sort((a, b) => a < b ? -1 : a > b ? 1 : 0), 'families sorted by name');
    const fl = Object.values(E), cnt = k => fl.filter(f => f.kind === k).length;
    eq(S.meta.familyCount, fl.length, 'meta.familyCount');
    eq(S.meta.kinds, { same: cnt('same'), quantities: cnt('quantities'), alternate: cnt('alternate'), stakeOnly: cnt('stake-only') }, 'meta.kinds');
    eq([S.meta.needsDeposit, S.meta.anyPlanet], [fl.filter(f => f.needs).length, fl.filter(f => !f.needs).length], 'meta.needsDeposit/anyPlanet');
    return bad;
}

// ---- A: the real bundle equals the tables
const S = load(BUNDLE);
const bad = compare(S, T0);
bad.slice(0, 10).forEach(b => console.log('  ' + b));
ok(bad.length === 0, 'A bundle equals an independent re-read of the tables (' + bad.length + ' differences)');
const procRows = T0.buildings.filter(r => r.netResourceProduction.some(e => Number(e.rate.raw) > 0)).length;
const inBundle = S.families.reduce((n, f) => n + f.tiers.length, 0);
ok(procRows > 0 && inBundle === procRows, 'A every processor row is a bundle tier: ' + inBundle + ' of ' + procRows);
for (const n of ['claim_stake_buildings', 'recipes', 'cargo']) ok(S.meta.sha256[n] === sha(path.join(CFG, n + '.json')), 'A meta sha256 of ' + n + ' matches the table on disk');
ok(!isNaN(Date.parse(S.meta.chainReadAt)), 'A meta.chainReadAt is an ISO date: ' + S.meta.chainReadAt);
ok(JSON.stringify(Object.keys(S.meta)) === JSON.stringify(['what', 'chainReadAt', 'sha256', 'familyCount', 'kinds', 'needsDeposit', 'anyPlanet']), 'A meta field names are the spec\'s');

// ---- B: a corrupted bundle must FAIL the comparison
const fam = k => S.families.find(f => f.key === k);
const corruptB = (mut, label) => { const c = clone(S); mut(c, k => c.families.find(f => f.key === k)); ok(compare(c, T0).length > 0, 'B corrupted bundle FAILS: ' + label); };
corruptB((c, f) => { f('connectionassemblyprocessor').tiers[0].perSecond = 2; }, 'perSecond');
corruptB((c, f) => { f('connectionassemblyprocessor').tiers[0].power = -30; }, 'power sign');
corruptB((c, f) => { f('conductivealloyprocessor').needs = null; }, 'needs dropped');
corruptB((c, f) => { f('connectionassemblyprocessor').kind = 'quantities'; }, 'kind');
corruptB((c, f) => { f('connectionassemblyprocessor').tiers[0].inputs[0].perUnit = 2; }, 'input perUnit');
corruptB((c, f) => { const s = f('structuraljointprocessor').starbase; if (s.length > 1) s.reverse(); else s.pop(); }, 'starbase order (Structural Joint: 3 recipes, same seconds and level, so id decides)');
corruptB((c, f) => { f('connectionassemblyprocessor').tiers.pop(); }, 'a tier removed');
corruptB((c, f) => { c.families.splice(c.families.findIndex(x => x.key === 'lunarresonatorprocessor'), 1); c.meta.familyCount--; }, 'a family removed');
corruptB((c, f) => { f('connectionassemblyprocessor').tiers[0].research = []; }, 'research ids');
corruptB(c => { c.meta.kinds.same++; }, 'meta.kinds');
corruptB((c, f) => { f('connectionassemblyprocessor').output.size += 1; }, 'output size');

// ---- C: a corrupted table must FAIL the comparison (the comparison reads the table, not only the bundle)
const corruptT = (mut, label) => { const t = clone(T0); mut(t); ok(compare(S, t).length > 0, 'C corrupted table FAILS: ' + label); };
corruptT(t => { t.buildings.find(r => r.name === 'Connection Assembly Processor Tier 1').neededCrew = 2; }, 'crew');
corruptT(t => { t.buildings.find(r => r.name === 'Conductive Alloy Processor Tier 3').netResourceProduction.find(e => Number(e.rate.raw) > 0).rate.raw = '9999'; }, 'Tier 3 rate');
corruptT(t => { t.cargo.find(c => c.id === 1101).storageCost = 512; }, 'input cargo size');
corruptT(t => { t.recipes.find(r => r.outputs[0].id === 2220).craftingDurationSeconds = '99999'; }, 'starbase seconds');
corruptT(t => { t.buildings.find(r => r.name === 'Connection Assembly Processor Tier 1').requiredTagIds.push(311); }, 'a resource tag added');

// ---- D: the generator refuses bad tables (on COPIES), keeps the old bundle, and --check tells current from changed
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stake-proc-'));
try {
    const cfg = path.join(tmp, 'cfg'); fs.mkdirSync(cfg);
    for (const f of ['claim_stake_buildings.json', 'recipes.json', 'cargo.json', 'index.json']) if (fs.existsSync(path.join(CFG, f))) fs.copyFileSync(path.join(CFG, f), path.join(cfg, f));
    const out = path.join(tmp, 'out.js'), env = { ...process.env, CLAUDE_STAKE_PROC_CFG: cfg, CLAUDE_STAKE_PROC_OUT: out };
    const run = (...a) => cp.spawnSync(process.execPath, [GEN, ...a], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
    const r0 = run(); ok(r0.status === 0 && fs.existsSync(out), 'D positive control: the generator runs on the copied tables (exit ' + r0.status + ')');
    ok(sha(out) === sha(BUNDLE), 'D the copy build is byte-identical to the bundle');
    const before = sha(out);
    const refuse = (file, mut, label) => {
        const p = path.join(cfg, file + '.json'), orig = fs.readFileSync(p); const t = JSON.parse(orig); mut(t); fs.writeFileSync(p, JSON.stringify(t));
        const r = run(); fs.writeFileSync(p, orig);
        ok(r.status === 1 && /REFUSED/.test(r.stderr) && sha(out) === before, 'D refused (' + label + '): exit ' + r.status + ', old bundle ' + (sha(out) === before ? 'intact' : 'CHANGED'));
    };
    refuse('claim_stake_buildings', t => { t.rows = []; }, 'empty buildings table');
    refuse('recipes', t => { t.rows = []; }, 'empty recipes table');
    refuse('cargo', t => { t.rows = t.rows.filter(c => c.id !== 2220); }, 'an output cargo missing');
    refuse('claim_stake_buildings', t => { t.rows.find(r => r.name === 'Connection Assembly Processor Tier 2').minimumTier = 'one'; }, 'name tier differs from minimumTier');
    refuse('claim_stake_buildings', t => { t.rows.find(r => r.name === 'Connection Assembly Processor Tier 1').netResourceProduction[0].rate.raw = 'x'; }, 'a rate that is not a number');
    refuse('claim_stake_buildings', t => { t.rows.find(r => r.name === 'Conductive Alloy Processor Tier 2').requiredTagIds = [8, 31, 309]; }, 'resource tag differs between tiers');
    // E5 (2026-12-06): a family is never written without one of its tiers - a gap in the tiers, or a tier whose output rate is 0
    refuse('claim_stake_buildings', t => { t.rows = t.rows.filter(r => r.name !== 'Conductive Alloy Processor Tier 2'); }, 'a tier gap (Tier 1 and 3, no 2)');
    refuse('claim_stake_buildings', t => { t.rows.find(r => r.name === 'Connection Assembly Processor Tier 2').netResourceProduction.forEach(e => { if (Number(e.rate.raw) > 0) e.rate.raw = 0; }); }, 'a processor tier whose output rate is 0');
    refuse('claim_stake_buildings', t => { t.rows.find(r => r.name === 'Connection Assembly Processor Tier 1').netResourceProduction.forEach(e => { if (Number(e.rate.raw) > 0) e.rate.raw = 0; }); }, 'Tier 1 of a family with output rate 0');
    const rr = run(); ok(rr.status === 0 && sha(out) === before, 'D restored tables build again, same bytes');
    ok(run('--check').status === 0, 'D --check passes on a current file');
    fs.writeFileSync(out, fs.readFileSync(out, 'utf8').replace('"perSecond":1,', '"perSecond":2,'));
    ok(sha(out) !== before && run('--check').status === 1, 'D --check FAILS on a file with one changed value');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

// ---- E: positive controls from the lead's facts (2026-12-06)
const ca = fam('connectionassemblyprocessor'), co = fam('conductivealloyprocessor');
ok(S.meta.familyCount === 158 && S.families.filter(f => f.tiers[0].tier === 1).length === 158, 'E 158 families, each with a Tier 1 row');
ok(S.meta.needsDeposit === 86 && S.meta.anyPlanet === 72, 'E 86 need one resource tag, 72 any planet (' + S.meta.needsDeposit + '/' + S.meta.anyPlanet + ')');
ok(ca && ca.needs === null && ca.tiers[0].perSecond === 1 && ca.tiers[0].crew === 1 && ca.tiers[0].power === 30 && ca.tiers[0].slots === 8, 'E Connection Assembly Processor T1: any planet, 1/s, crew 1, power 30 used, slots 8');
ok(co && co.needs && co.needs.cargoId === 311 && co.needs.name === 'Copper Ore' && co.output.name === 'Gold', 'E Conductive Alloy Processor: needs Copper Ore (311), makes Gold');
const res = S.families.filter(f => f.output.name === 'Resonium').map(f => f.family).sort();
ok(res.length === 2, 'E two families make Resonium, both kept: ' + res.join(', '));
ok(T0.recipes.length === 3501, 'E recipes table holds the 3,501 chain recipes (' + T0.recipes.length + ')');

// ---- F: no address, wallet or mint field anywhere in the bundle
const txt = fs.readFileSync(BUNDLE, 'utf8');
ok(!/"(address|mint|wallet|owner|authority|genesis)"/i.test(txt), 'F no address / mint / wallet field names in the bundle');
ok(!/[1-9A-HJ-NP-Za-km-z]{32,44}/.test(txt.replace(/"sha256":\{[^}]*\}/, '')), 'F no base58 key-shaped string in the bundle (sha256 hex block excepted)');
ok(/"mint"/.test(fs.readFileSync(path.join(CFG, 'recipes.json'), 'utf8').slice(0, 5000)), 'F positive control: the source recipes table does carry "mint", so the absence above is a filter, not a blind check');

console.log((fails ? 'FAIL' : 'PASS') + ' - ' + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
