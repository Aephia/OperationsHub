#!/usr/bin/env node
// stake-builder-chain-rules-check.js - the REAL Stake Builder (ClaimStakeExplorer/construction.js: status, ctx,
// addBuilding, restore) follows the chain's hub rules. Stand-ins for window / document / localStorage, no browser.
// Test/stake-chain-parity-check.js compares the two hub-rule lines with the chain; this one runs the page code that
// uses them (reviewer-chainhubs-29, 2026-11-29: a mutant that drops ctx().kinds passed every other suite).
//
//   - on a standard and a cultivation plan, the hubs status() says a building needs are the hubs the chain's tags name,
//     for every building both the builder and the chain allow there
//   - the builder never allows what the chain refuses
//   - adding a Food Processor brings ONE processing hub and no farm hub; a second one brings no second hub
//   - a plan saved under the old rules (farm hub + food processor on a standard stake) restores as central + processing
//     hub + food processor, and says so
// Needs Data/c4-live/config/claim_stake_buildings.json (local). Without it: says so, exit 3 (not a pass).
//   node Test/stake-builder-chain-rules-check.js < /dev/null
//   node Test/stake-builder-chain-rules-check.js --mutants     each sabotage of construction.js must fail a check
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const chainPath = path.join(ROOT, 'Data/c4-live/config/claim_stake_buildings.json');
if (!fs.existsSync(chainPath)) { console.log('CANNOT RUN: no on-chain table at ' + chainPath + '. Not a pass.'); process.exit(3); }
const SRC = fs.readFileSync(path.join(ROOT, 'ClaimStakeExplorer/construction.js'), 'utf8');

// ---- stand-ins (the same shape Test/stake-builder-onchain-check.js uses)
global.window = global;
let registry = {};
const mkEl = () => { const t = { classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } }, style: { setProperty() {} }, dataset: {}, hidden: false, innerHTML: '', textContent: '', clientWidth: 700, className: '', children: [], parent: null, value: '',
    appendChild(n) { n.parent = t; t.children.push(n); return n; }, remove() {}, querySelectorAll() { return []; }, querySelector(sel) { return registry[sel] || (registry[sel] = mkEl()); }, closest() { return null; }, addEventListener() {}, setAttribute() {}, getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; } }; return t; };
global.document = { getElementById: id => registry['#' + id] || (registry['#' + id] = mkEl()), createElement: () => mkEl(), addEventListener() {}, hidden: false, body: mkEl(), querySelector: () => mkEl(), querySelectorAll: () => [] };
let store = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
global.matchMedia = () => ({ matches: false }); global.addEventListener = () => {}; global.location = { protocol: 'file:', hostname: '', search: '' };
global.fetch = async () => ({ ok: false, json: async () => null });
const realTimeout = global.setTimeout; global.setTimeout = () => 0; global.clearTimeout = () => {};          // toasts must not keep node alive
const load = f => require(path.join(ROOT, f));
['Data/buildings-data.js', 'Data/planet-data.js', 'Data/resources-data.js'].forEach(load);
load('ClaimStakeExplorer/stake-visual.js');
const CH = JSON.parse(fs.readFileSync(chainPath, 'utf8'));
const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, ''), chainBy = new Map(CH.rows.map(r => [norm(r.name), r]));
const HUBK = id => (id >= 20 && id <= 24 ? 'extraction_hub' : id >= 30 && id <= 34 ? 'processing_hub' : id >= 40 && id <= 44 ? 'farm_hub' : id >= 50 && id <= 54 ? 'storage_hub' : null);

function run(source, quiet) {
    let pass = 0, fail = 0; const failed = [];
    const check = (label, ok, got) => { if (ok) pass++; else { fail++; failed.push(label); } if (!quiet) console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (got === undefined ? '' : ': ' + (typeof got === 'string' ? got : JSON.stringify(got)))); };
    registry = {}; store = {}; delete window.constructionManager;
    try { new Function(source)(); window.initializeConstructionTab(); } catch (e) { check('the Stake Builder loads', false, String(e.message).slice(0, 160)); return { pass, fail, failed }; }
    const sb = window.constructionManager, SD = window.StakeData, B = SD.buildings;
    const chainRow = b => chainBy.get(norm(b.name + ' Tier ' + b.tier)) || chainBy.get(norm(b.name));
    // resource id -> slug, read off the extractors (a 300+ tag is "this resource is present on the body")
    const rmap = new Map(); B.forEach(b => { const e = Object.keys(b.resourceExtractionRate || {}), r = (chainRow(b).requiredTagIds || []).filter(t => t >= 300); if (!b.comesWithStake && e.length === 1 && r.length === 1) rmap.set(r[0], e[0]); });
    const chainRefuses = (b, cat, deps, kind, tier) => (chainRow(b).requiredTagIds || []).some(t => (t <= 7 ? t !== cat : t === 8 ? kind !== 'standard' : t === 9 ? kind !== 'cultivation' : t >= 10 && t <= 14 ? t - 9 > tier : t >= 60 && t <= 64 ? kind !== 'cultivation' || t - 59 > tier : t >= 300 ? (rmap.has(t) ? !deps.has(rmap.get(t)) : false) : false));
    const setPlan = (p, tier, kind) => { sb.plan = { key: p.key, system: p.system, planet: p.planet, index: p.index, tier, kind, items: [] }; sb._cat = null; sb._catKey = null; sb._pg = null; sb.addStakeBuildings(); };
    // planets by rule: per planet type the one with the most deposits (ties: lowest key), belts left out
    const byCat = {}; SD.planets.forEach(p => { if (p.cat !== 3 && (!byCat[p.cat] || p.deposits > byCat[p.cat].deposits || (p.deposits === byCat[p.cat].deposits && p.key < byCat[p.cat].key))) byCat[p.cat] = p; });
    let n = 0, hubBad = [], allowBad = [];
    for (const p of Object.values(byCat)) for (const kind of ['standard', 'cultivation']) for (const tier of [1, 3]) {
        setPlan(p, tier, kind); const deps = sb.deposits(), ctx = sb.ctx();
        for (const b of B.filter(x => x.tier === tier && !x.comesWithStake)) {
            const offered = sb.planetOK(b), st = sb.status(b, ctx), refuses = chainRefuses(b, p.cat, deps, kind, tier); n++;
            if (offered && !st.hard && refuses) allowBad.push(b.id + ' ' + kind + ' T' + tier);
            if (offered && !refuses) { const want = [...new Set((chainRow(b).requiredTagIds || []).map(HUBK).filter(Boolean))].sort().join('+'), got = st.hubs.slice().sort().join('+'); if (want !== got) hubBad.push(b.id + ' builder[' + got + '] chain[' + want + '] ' + kind + ' T' + tier); }
        }
    }
    check('status(): the hubs a building still needs are the hubs the chain names, on ' + Object.keys(byCat).length + ' planets x 2 stake kinds x 2 tiers (' + n + ' verdicts)', n > 5000 && !hubBad.length, hubBad.length + ' wrong ' + hubBad.slice(0, 3).join('; '));
    check('  and the builder never allows a building the chain refuses there', !allowBad.length, allowBad.slice(0, 3));

    // ---- adding: one hub, once
    const home = SD.planets.find(p => p.cat === 0 && (p.planet.resources || []).some(r => /^biomass$/i.test(r.name)));
    setPlan(home, 1, 'standard');
    const kinds = () => sb.plan.items.map(i => i.b.id.replace(/^[a-z-]+?-(central-hub|processing-hub|extraction-hub|storage-hub|farm-hub|cultivation-hub)-/, '$1-'));
    const a1 = sb.addBuilding('food-processor-t1', false), after1 = kinds();
    check('a Food Processor on a tier-1 standard stake brings a processing hub and no farm hub', a1 === true && JSON.stringify(after1) === JSON.stringify(['central-hub-t1', 'processing-hub-t1', 'food-processor-t1']), after1);
    sb.addBuilding('food-processor-t1', false); sb.addBuilding('biomass-extractor-t1', false); sb.addBuilding('biomass-extractor-t1', false);
    const after2 = kinds(), cnt = k => after2.filter(x => x === k).length;
    check('  a second one adds no second hub; two Biomass Extractors bring one extraction hub', cnt('processing-hub-t1') === 1 && cnt('extraction-hub-t1') === 1 && cnt('food-processor-t1') === 2 && cnt('biomass-extractor-t1') === 2 && cnt('farm-hub-t1') === 0, after2);
    const farm = B.find(b => /farm-hub-t1$/.test(b.id) && sb.planetOK(Object.assign({}, b, { requiredTags: (b.requiredTags || []).filter(t => !t.endsWith('-stake-only')) })));
    check('  a farm hub is not offered on a standard stake', !!farm && sb.planetOK(farm) === false && !sb.catalogue().some(b => /farm-hub/.test(b.id)), farm && farm.id);
    const fuel = B.find(b => b.id === 'fuel-processor-t1'), stFuel = sb.status(fuel, sb.ctx());
    check('  Fuel Processor T1 here is refused for Hydrogen alone (no "tier 3+" reason: not a chain rule)', stFuel.hard && stFuel.missing.filter(m => !m.hub).length === 1 && /Hydrogen/.test(stFuel.missing.filter(m => !m.hub)[0].text), stFuel.missing.map(m => m.text));

    // ---- a plan saved under the old rules
    const oldFarm = B.find(b => b.id === home.planet && false) || B.find(b => /farm-hub-t1$/.test(b.id) && (b.requiredTags || []).includes(['terrestrial-planet', 'volcanic-planet', 'barren-planet', 'asteroid-belt', 'gas-giant-planet', 'ice-giant-planet', 'dark-planet', 'oceanic-planet'][home.cat]));
    store = {}; const KEY = (/const STORE_KEY = '([^']+)'/.exec(source) || [])[1];
    localStorage.setItem(KEY, JSON.stringify({ key: home.key, tier: 1, kind: 'standard', ids: [oldFarm.id, 'food-processor-t1'] }));
    sb.plan = null; sb.restoreNote = ''; sb.restore();
    const restored = sb.plan ? kinds() : null;
    check('an old saved plan (farm hub + Food Processor, standard) comes back as central + processing hub + Food Processor', JSON.stringify(restored) === JSON.stringify(['central-hub-t1', 'processing-hub-t1', 'food-processor-t1']), restored);
    check('  and the page says what it changed (added the processing hub, removed the farm hub)', /added .*Processing Hub/.test(sb.restoreNote || '') && /removed .*Farm Hub/.test(sb.restoreNote || ''), sb.restoreNote);
    store = {}; localStorage.setItem(KEY, JSON.stringify({ key: home.key, tier: 1, kind: 'standard', ids: [oldFarm.id.replace('farm-hub', 'processing-hub'), 'food-processor-t1'] }));
    sb.plan = null; sb.restoreNote = 'stale'; sb.restore();
    check('  a plan that is already right restores unchanged and says nothing', sb.restoreNote === '' && JSON.stringify(kinds()) === JSON.stringify(['central-hub-t1', 'processing-hub-t1', 'food-processor-t1']), sb.restoreNote);
    return { pass, fail, failed };
}

if (process.argv.includes('--mutants')) {
    const base = run(SRC, true); if (base.fail) { console.log('the clean run fails; fix that first: ' + base.failed.join(' | ')); process.exit(1); }
    const M = [
        ['ctx() has no kinds: every hub always reads as missing', ', kinds: new Set(this.plan.items.map(i => kindOf(i.b))) };', ' };'],
        ['hubs still read from the descriptive tags', 'const rtHubs = hubsNeeded(b);', 'const rtHubs = null;'],
        ['the processing hub band starts one tag late (tier-1 processors lose their hub)', "id >= 30 && id <= 34 ? 'processing_hub'", "id >= 31 && id <= 34 ? 'processing_hub'"],
        ['tier-3-plus still refuses', "if (rtHubs && (HUB_FOR[t] || t === 'tier-3-plus')) continue;", 'if (rtHubs && HUB_FOR[t]) continue;'],
        ['the restore note is never set', "this.restoreNote = added.length || removed.length ? ", "this.restoreNote = false ? "],
        ['the restore note fires on an unchanged plan', 'if (n > (b.get(id) || 0)) out.push', 'if (n >= (b.get(id) || 0)) out.push']
    ];
    let caught = 0;
    for (const [name, a, b] of M) {
        if (SRC.split(a).length !== 2) { console.log('MUTANT NOT APPLIED  ' + name); continue; }
        let r; try { r = run(SRC.replace(a, b), true); } catch (e) { r = { fail: 1, failed: ['THREW ' + String(e.message).slice(0, 70)] }; }   // a crash under sabotage is a catch too
        if (r.fail) caught++;
        console.log((r.fail ? 'caught  ' : 'SURVIVED  ') + name + (r.fail ? '  <- ' + r.failed[0].slice(0, 90) : ''));
    }
    console.log(caught + ' of ' + M.length + ' mutants caught'); process.exit(caught === M.length ? 0 : 1);
}
const r = run(SRC, false);
console.log(r.pass + ' passed, ' + r.fail + ' failed');
process.exit(r.fail ? 1 : 0);
