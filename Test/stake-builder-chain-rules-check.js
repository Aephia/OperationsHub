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
//   2026-12-04 (the chain's tier rule and figures; the page loads Data/stake-chain-data.js, so this check does too):
//   (a) for every stake tier 1-5 x kind x planet type, the builder allows a building exactly when the chain's tags do -
//       the chain side is a fixpoint over the TABLE's required/provided tags (planet type id, deposit cargo ids, the stake
//       definition's tag), not the builder's code
//   (b) three live stakes read 2026-12-04 are buildable (lower-tier extractors under a lower-tier hub; two extraction hubs)
//   (c) a Tier 2 extractor: not on a Tier 1 stake; under an Extraction Hub T1 it brings the cheapest hub that provides it
//   (d) storage of a T1 terrestrial plan = the table's sum; every matched building shows the bundle's figures; without the
//       bundle the page runs on the export's figures and says so
//   fix round 1 (2026-12-04, F1-F7): no rate key blanked by the overlay (the export's fuel stays); the chain's fuel rule
//       re-measured on Data/c4-live/latest.json and five live stakes rebuilt burn their own Fuel (SKIP without the read:
//       not a pass); setTier round trip and mixed tiers; a hub with dependents is not removed; an auto-added hub is rolled
//       back; an unmatched building's rates stay out of the totals; a chain cargo shows under the chain's name
//   fix round 2 (2026-12-04, G1-G4): the building tip and every input/output reader leave out the export-kept fuel (the tip
//       says "Fuel: a stake rule"); the Fuel burn and net production cards say the plan's figures are base rates; a tier
//       change merges a duplicate hub and always prints the lost count
//   2026-12-07 (the plan's output on the chain's rules: Utils/StakeOutput.js + Data/stake-bodies-data.js, loaded here as
//       the page loads them): the old fuel fit "ceil(0.002 x output)" with its "431 of 431 / 4 of 26" counts is replaced
//       by the rule as now known (1 Fuel per 500 capped raw extracted, rounded up per 1,024 s), re-measured on every run
//       on ALL live stakes without a processor, and five live stakes WITH a processor (the old rule's misses) rebuilt in
//       the builder burn their own Fuel; G2 now asserts the cards' new wording (chain rules / base rates in one line)
// Needs Data/c4-live/config/claim_stake_buildings.json (local) and Data/stake-chain-data.js. Without: exit 3 (not a pass).
// SB_DUMP=<file> writes every (a) difference there.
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
const bundlePath = path.join(ROOT, 'Data/stake-chain-data.js');
if (!fs.existsSync(bundlePath)) { console.log('CANNOT RUN: no Data/stake-chain-data.js (node RefreshData/stake-chain.mjs). Not a pass.'); process.exit(3); }
['Data/stake-chain-data.js', 'Data/stake-bodies-data.js', 'Utils/StakeOutput.js', 'Data/buildings-data.js', 'Data/planet-data.js', 'Data/resources-data.js'].forEach(load);   // as the page loads them
const BUNDLE = window.stakeChain, SO_MOD = window.StakeOutput, BODIES = window.stakeBodies;
load('ClaimStakeExplorer/stake-visual.js');
const CH = JSON.parse(fs.readFileSync(chainPath, 'utf8'));
const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, ''), chainBy = new Map(CH.rows.map(r => [norm(r.name), r]));
const HUBK = id => (id >= 20 && id <= 24 ? 'extraction_hub' : id >= 30 && id <= 34 ? 'processing_hub' : id >= 40 && id <= 44 ? 'farm_hub' : id >= 50 && id <= 54 ? 'storage_hub' : null);

function run(source, quiet) {
    let pass = 0, fail = 0; const failed = [];
    const check = (label, ok, got) => { if (ok) pass++; else { fail++; failed.push(label); } if (!quiet) console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (got === undefined ? '' : ': ' + (typeof got === 'string' ? got : JSON.stringify(got)))); };
    registry = {}; store = {}; delete window.constructionManager; window.stakeChain = BUNDLE; window.StakeOutput = SO_MOD; window.stakeBodies = BODIES;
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

    // ==== 2026-12-04: the chain's TIER rule and the chain's FIGURES ====
    const W = { one: 1, two: 2, three: 3, four: 4, five: 5 };
    const slugR = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const DEFS = JSON.parse(fs.readFileSync(path.join(ROOT, 'Data/c4-live/config/claim_stake_definitions.json'), 'utf8')).rows;
    const kindTag = kind => { const d = DEFS.find(x => (kind === 'cultivation' ? /^Cultivation/ : /^Claim Stake/).test(x.name)); return d.providedTagIds; };
    const cargoId = new Map(); CH.rows.forEach(r => [].concat(r.resourceExtraction || [], r.netResourceProduction || [], r.constructionCost || []).forEach(x => cargoId.set(slugR(x.cargo), x.cargoId)));
    // (a) the chain side, from the TABLE's tags alone: start from what the planet (its type id, its deposits' cargo ids) and
    // the stake definition provide, then add what every row of tier <= N whose requirements are met provides, to a fixpoint
    const chainAllowed = (cat, deps, kind, N) => {
        const have = new Set([cat, ...kindTag(kind)]); deps.forEach(d => { if (cargoId.has(d)) have.add(cargoId.get(d)); });
        const rows = CH.rows.filter(r => W[r.minimumTier] <= N), meets = r => (r.requiredTagIds || []).every(t => have.has(t));
        for (let grew = true; grew;) { grew = false; for (const r of rows) if (meets(r)) for (const t of r.providedTagIds || []) if (!have.has(t)) { have.add(t); grew = true; } }
        return new Set(rows.filter(meets));
    };
    let pairs = 0, tierPairs = 0; const aBad = [], FACTIONS = ['oni', 'mud', 'ustur'], factionSet = new Set();
    for (const p of Object.values(byCat)) for (const kind of ['standard', 'cultivation']) for (const N of [1, 2, 3, 4, 5]) {
        setPlan(p, N, kind); const ctx = sb.ctx(), ok = chainAllowed(p.cat, sb.deposits(), kind, N), hubMemo = new Map(), cat = new Set(sb.catalogue());
        const hubOk = m => { const k = m.hub + '|' + m.tag; if (!hubMemo.has(k)) hubMemo.set(k, !!sb.hubFor(m.hub, typeof m.tag === 'number' ? m.tag : null, ctx)); return hubMemo.get(k); };
        // per chain NAME: the 35 Storage Modules are 7 same-named, same-tag rows per tier, and the builder offers the one of
        // this planet's type - the name is allowed when any building of that name is
        const byName = new Map();
        for (const b of B) {
            if (b.comesWithStake) continue;
            if ((b.requiredTags || []).some(t => FACTIONS.includes(t))) { factionSet.add(b.id); continue; }   // owner's call, set aside
            const r = chainRow(b); if (!r) continue;
            const st = cat.has(b) ? sb.status(b, ctx) : null, builder = !!st && !st.hard && st.missing.filter(m => m.hub).every(hubOk);
            const k = norm(r.name), e = byName.get(k);
            if (!e) byName.set(k, { b, r, st, builder }); else if (builder && !e.builder) byName.set(k, { b, r, st, builder });
        }
        for (const { b, r, st, builder } of byName.values()) {
            pairs++; if (b.tier < N) tierPairs++;
            if (builder !== ok.has(r)) aBad.push(b.id + ' ' + kind + ' T' + N + ' ' + p.planet.name + ' builder ' + builder + ' chain ' + ok.has(r) + ' [' + (st ? st.missing.map(m => m.text).join('/') : 'not in catalogue') + '] req ' + (r.requiredTagIds || []).join(','));
        }
    }
    if (process.env.SB_DUMP && !quiet) fs.writeFileSync(process.env.SB_DUMP, aBad.join('\n'));   // every difference, for diagnosis
    check('(a) every (stake tier, kind, planet type, building), faction-tagged buildings set aside (' + factionSet.size + ', the owner\'s call): the builder allows it exactly when the chain\'s tags do (' + pairs + ' verdicts, ' + tierPairs + ' of a building below the stake\'s tier)', pairs > 50000 && tierPairs > 10000 && factionSet.size > 0 && !aBad.length, aBad.length + ' differ ' + aBad.slice(0, 3).join('; '));
    // the faction gate stays ON: an ustur-tagged processor is not offered on a planet of another faction
    const pal = B.find(b => b.id === 'palladium-conductor-processor-t1'), nonU = SD.planets.find(p => p.cat === 0 && p.faction !== 'ustur'), isU = SD.planets.find(p => p.cat === 0 && p.faction === 'ustur');
    setPlan(nonU, 1, 'standard'); const offNon = sb.planetOK(pal); setPlan(isU, 1, 'standard'); const offU = sb.planetOK(pal);
    check('the faction gate stays on: Palladium Conductor Processor (ustur) is offered on an ustur planet and not on ' + nonU.planet.name + ' (' + nonU.faction + ')', offU === true && offNon === false, [offU, offNon]);
    // fix round 1 S1 (owner rule R1, 2026-12-06): a building with SEVERAL faction tags stands on a planet of ANY of them.
    // Signal Modulator T1 is tagged oni + ustur; its chain row names Viscovite Crystals (on USTUR bodies only in this data)
    const smB = B.find(b => b.id === 'signal-modulator-processor-t1'), smOut = 'signal-modulator', byFac = { oni: [], mud: [], ustur: [] };
    SD.planets.forEach(p => { if (byFac[p.faction]) byFac[p.faction].push(p); });
    const smOn = f => byFac[f].map(p => { setPlan(p, 1, 'standard'); const st = sb.status(smB, sb.ctx()); return { p, ok: sb.planetOK(smB), fac: st.missing.some(m => /ONI|USTUR|needs (oni|ustur)$/.test(m.text)), cargo: st.missing.some(m => /Viscovite/.test(m.text)) }; });
    const smO = smOn('oni'), smU = smOn('ustur'), smM = smOn('mud');
    check('S1 Signal Modulator (oni + ustur) passes the faction gate on every ONI (' + smO.length + ') and USTUR (' + smU.length + ') body, the faction never a reason', smO.length > 100 && smU.length > 100 && smO.concat(smU).every(x => x.ok && !x.fac), smO.concat(smU).filter(x => !x.ok || x.fac).length + ' refused');
    check('S1   and on no MUD body (' + smM.length + '): planetOK refuses and status names the factions', smM.length > 100 && smM.every(x => !x.ok && x.fac), smM.filter(x => x.ok || !x.fac).length + ' let through');
    const smHome = smU.filter(x => !x.cargo).map(x => x.p), smOniCargo = smO.filter(x => !x.cargo).length;
    let smLine = false, smAdd = false;
    for (const p of smHome) { for (const N of [1, 2]) { setPlan(p, N, 'standard'); if (!smLine && sb.lineSetup().outputs.some(o => o.id === smOut)) smLine = true; if (!smAdd && sb.addBuilding(smB.id, false)) smAdd = true; } }
    check('S1   on a USTUR body holding Viscovite Crystals it is placed and offered as a line output (' + smHome.length + ' such bodies; ONI bodies holding it: ' + smOniCargo + ')', smHome.length > 0 && smAdd && smLine, { add: smAdd, line: smLine });
    // a one-faction processor is unchanged: Palladium Conductor and Platinum Grid (ustur) on no ONI or MUD body
    const oneFac = ['palladium-conductor-processor-t1', 'platinum-grid-processor-t1'].map(id => B.find(b => b.id === id));
    const oneBad = []; ['oni', 'mud', 'ustur'].forEach(f => byFac[f].slice(0, 60).forEach(p => { setPlan(p, 1, 'standard'); oneFac.forEach(b => { if (sb.planetOK(b) !== (f === 'ustur')) oneBad.push(b.id + ' ' + f); }); }));
    check('S1   one faction tag as before: Palladium Conductor and Platinum Grid only on USTUR bodies (180 bodies)', oneFac.every(Boolean) && !oneBad.length, oneBad.slice(0, 3));
    // a processor whose chain row names no cargo stands without its inputs on the planet, in the amber "hauled in" state
    const fb = B.find(b => b.id === 'focus-booster-processor-t1'); setPlan(nonU, 1, 'standard'); const stFb = sb.status(fb, sb.ctx());
    check('a processor whose chain row names no cargo (Focus Booster T1) is allowed with its inputs hauled in, shown amber', !stFb.hard && stFb.chain === true, stFb.missing.map(m => m.text));

    const find = (pred) => B.find(pred);
    const named = (n, t) => find(b => b.name === n && b.tier === t);
    const ofKind = (k, t, p) => sb.catalogue().find(b => kindOf2(b) === k && b.tier === t);
    const kindOf2 = b => window.StakeTiles.kindOf(b);
    const planetFor = (N, ids) => SD.planets.filter(p => p.cat !== 3).sort((x, y) => (x.key < y.key ? -1 : 1)).find(p => { setPlan(p, N, 'standard'); const c = sb.ctx(); return ids.every(id => { const b = sb.byId(id); return b && sb.catalogue().includes(b) && !sb.status(b, c).hard; }); });
    const live = (label, N, ext, rest) => {   // ext: [tier, ...] extraction hubs placed first; rest: [[id, count], ...]
        const p = planetFor(N, rest.map(x => x[0])); if (!p) { check(label, false, 'no planet holds them'); return; }
        setPlan(p, N, 'standard'); const res = [];
        ext.forEach(t => { const h = ofKind('extraction_hub', t); res.push(!!h && sb.addBuilding(h.id, false)); });
        rest.forEach(([id, n]) => { for (let i = 0; i < n; i++) res.push(sb.addBuilding(id, false)); });
        const hubs = sb.plan.items.filter(i => kindOf2(i.b) === 'extraction_hub').map(i => i.b.tier).sort().join(',');
        const want = rest.reduce((a, [id, n]) => a + n, 0) + ext.length + 1;
        check(label + ' (' + p.planet.name + ')', res.every(Boolean) && sb.plan.items.length === want && hubs === ext.slice().sort().join(','), { added: res, items: sb.plan.items.length, want, extractionHubs: hubs });
    };
    const ob1 = named('Ore Breaker - Copper Ore', 1), ob2 = named('Ore Breaker - Copper Ore', 2), gc2 = named('Gas Condenser - Hydrogen', 2), gc3 = named('Gas Condenser - Hydrogen', 3);
    const pp1 = find(b => window.StakeTiles.kindOf(b) === 'power_plant' && b.tier === 1 && /^Terrestrial/.test(b.name));
    check('positive control: the live examples\' buildings are in the hub data', !!(ob1 && ob2 && gc2 && gc3 && pp1), [ob1, ob2, gc2, gc3, pp1].map(b => b && b.id));
    if (ob1 && ob2 && gc2 && gc3) {
        live('(b) live: a Tier 3 stake holds 6x Ore Breaker Copper T1 + 2x T2 under ONE Extraction Hub T2', 3, [2], [[ob1.id, 6], [ob2.id, 2]]);
        live('(b) live: a Tier 4 stake holds Gas Condenser Hydrogen T2 + 2x T3 under ONE Extraction Hub T3', 4, [3], [[gc2.id, 1], [gc3.id, 2]]);
        live('(b) live: a Tier 5 stake holds an Extraction Hub T1 AND an Extraction Hub T3', 5, [1, 3], []);
        // the T3 example's Power Plant Tier 1 (a hub-tier building below the stake's tier)
        const pT = SD.planets.find(p => p.cat === 0); setPlan(pT, 3, 'standard');
        check('(b) live: a Tier 3 stake takes a Power Plant Tier 1', sb.addBuilding(pp1.id, false) === true && sb.plan.items.some(i => i.b.id === pp1.id), sb.plan.items.map(i => i.b.id));
        // (c) a Tier 2 extractor: not on a Tier 1 stake; under an Extraction Hub T1 it still needs a T2+ hub, and gets the cheapest
        const pc = planetFor(1, [ob1.id]); setPlan(pc, 1, 'standard');
        check('(c) a Tier 2 extractor is refused on a Tier 1 stake (not offered, not added)', !sb.catalogue().includes(sb.byId(ob2.id)) && sb.addBuilding(ob2.id, false) === false && sb.plan.items.length === 1);
        setPlan(pc, 2, 'standard'); const h1 = ofKind('extraction_hub', 1); if (h1) sb.addBuilding(h1.id, false);
        const st2 = sb.status(sb.byId(ob2.id), sb.ctx());
        check('(c) under an Extraction Hub T1 it still needs an Extraction Hub of tier 2+', st2.hubs.join() === 'extraction_hub' && /tier 2\+/.test(st2.missing.map(m => m.text).join()), st2.missing.map(m => m.text));
        const okAdd = sb.addBuilding(ob2.id, false), eh = sb.plan.items.filter(i => kindOf2(i.b) === 'extraction_hub').map(i => i.b.tier).join(',');
        check('  adding it brings an Extraction Hub T2 (the cheapest that provides it), the T1 hub stays', okAdd && eh === '1,2', eh);
        sb.addBuilding(ob1.id, false);
        check('  a Tier 1 extractor added next brings no hub (the placed ones provide its tag)', sb.plan.items.filter(i => kindOf2(i.b) === 'extraction_hub').length === 2, sb.plan.items.map(i => i.b.id));
        // a Tier 3 plan saved under the old rule (all tier 3) restores unchanged, without a note
        const ob3 = named('Ore Breaker - Copper Ore', 3); setPlan(pc, 3, 'standard'); const h3 = ofKind('extraction_hub', 3);
        const ids3 = [h3 && h3.id, ob3.id, ob3.id]; store = {}; localStorage.setItem(KEY, JSON.stringify({ key: pc.key, tier: 3, kind: 'standard', ids: ids3 }));
        sb.plan = null; sb.restoreNote = 'stale'; sb.restore();
        check('a Tier 3 plan saved under the old rule restores unchanged and says nothing', !!sb.plan && sb.restoreNote === '' && JSON.stringify(sb.plan.items.filter(i => !i.b.comesWithStake).map(i => i.b.id)) === JSON.stringify(ids3), sb.plan && sb.plan.items.map(i => i.b.id));
        setPlan(pc, 3, 'standard'); sb.addBuilding(ob1.id, false);
        check('  on a Tier 3 stake a Tier 1 extractor alone brings an Extraction Hub T1, not T3', sb.plan.items.filter(i => kindOf2(i.b) === 'extraction_hub').map(i => i.b.tier).join() === '1', sb.plan.items.map(i => i.b.id));
    }
    // (d) storage of a T1 terrestrial plan = the chain's sum (read from the TABLE here, by name)
    const terr = SD.planets.filter(p => p.cat === 0).sort((x, y) => (x.key < y.key ? -1 : 1))[0]; setPlan(terr, 1, 'standard');
    const sh = ofKind('storage_hub', 1), sm = sb.catalogue().find(b => /storage-module-t1$/.test(b.id));
    [sh, sm, sm].forEach(b => b && sb.addBuilding(b.id, false));
    const tab = n => Number(CH.rows.find(r => r.name === n).resourceStorageRaw);
    const want = tab('Terrestrial Central Hub Tier 1') + tab('Terrestrial Storage Hub Tier 1') + 2 * tab('Storage Module Tier 1');
    const exportSum = sb.plan.items.reduce((a, i) => a + (window.rawBuildingData.buildings.find(x => x.id === i.b.id).storage || 0), 0);
    check('(d) a T1 terrestrial plan with central hub + storage hub + 2 Storage Modules stores the chain\'s sum ' + want + ' (the export would say ' + exportSum + ')', sb.plan.items.length === 4 && sb.compute().storage === want && want !== exportSum, sb.compute().storage);
    // every figure of every matched building is the bundle's; the bundle is checked against the table by Test/stake-chain-data-check.js
    const keyN = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
    const figBad = B.filter(b => b.chain).filter(b => { const c = BUNDLE.buildings[keyN(b.name + ' Tier ' + b.tier)] || BUNDLE.buildings[keyN(b.name)];
        const ext = JSON.stringify(Object.entries(b.resourceExtractionRate).sort()), cext = JSON.stringify(c.extract.map(x => [slugR(x.r), x.ps]).sort());
        return b.slots !== c.slots || b.power !== c.power || b.neededCrew !== c.neededCrew || b.crewSlots !== c.crewSlots || b.storage !== c.storage || b.constructionTime !== c.buildSeconds || ext !== cext || (!b.costFromExport && JSON.stringify(Object.entries(b.constructionCost).sort()) !== JSON.stringify((c.variants && c.variants.length > 1 ? c.variants.find(v => v.id === b.chainId).cost : c.cost).map(x => [slugR(x.r), x.q]).sort())); });
    const nMatched = B.filter(b => b.chain).length, nExp = B.filter(b => b.costFromExport).length;
    check('every building the chain holds shows the chain\'s slots, power, crew, storage, build time, extraction and cost (' + nMatched + ' of ' + B.length + ' matched, ' + nExp + ' keep the export\'s cost)', nMatched === B.length && !figBad.length && nExp === 0, figBad.slice(0, 3).map(b => b.id));
    check('  and the page says where the figures come from, with the unmatched count', /on-chain table read 2026-\d\d-\d\d, 0 buildings unmatched/.test(sb.sourceNote()), sb.sourceNote());

    // ---- fix round 1 (2026-12-04, FIXLIST-stake-builder-1)
    // F1 the overlay never blanks a key the chain does not carry: per building, its rate keys = the chain's net keys, plus
    // the export's fuel when the chain row has none (the chain carries no Fuel: it is a stake rule)
    const EXP = new Map(window.rawBuildingData.buildings.map(b => [b.id, b]));
    const keyBad = B.filter(b => b.chain).filter(b => { const c = BUNDLE.buildings[keyN(b.name + ' Tier ' + b.tier)] || BUNDLE.buildings[keyN(b.name)], e = EXP.get(b.id).resourceRate || {};
        const want = new Set((c.net || []).map(x => slugR(x.r))); if (e.fuel != null) want.add('fuel');
        return Object.keys(b.resourceRate || {}).sort().join() !== [...want].sort().join(); });
    const fuelExp = [...EXP.values()].filter(b => (b.resourceRate || {}).fuel < 0).length, fuelNow = B.filter(b => (b.resourceRate || {}).fuel < 0).length;
    check('F1 per building, the rate keys are the chain\'s plus the export\'s fuel: no key blanked (' + fuelNow + ' of ' + fuelExp + ' export fuel burners keep it)', !keyBad.length && fuelExp > 0 && fuelNow === fuelExp, keyBad.slice(0, 3).map(b => b.id));
    // F1 the chain's fuel rule re-measured on the local C4 Live read: stakes with a Fuel line and no processor
    const livePath = path.join(ROOT, 'Data/c4-live/latest.json');
    const LIVE = fs.existsSync(livePath) ? JSON.parse(fs.readFileSync(livePath, 'utf8')) : null;
    if (!LIVE) console.log('SKIP  F1 live checks: no Data/c4-live/latest.json (not a pass)');
    else {
        const fuelOf = st => (st.use || []).filter(x => x.r === 'Fuel').reduce((a, x) => a + x.ps, 0);
        const noProc = LIVE.stakes.filter(st => fuelOf(st) > 0 && !(st.bl || []).some(x => x.k === 'processor'));
        // 2026-12-07: the rule as it is now known (Utils/StakeOutput.js R4): 1 Fuel per 500 units of CAPPED raw extraction,
        // rounded up per 1,024 s; processor output does not count. A stake with no processor outputs exactly its capped
        // extraction, so on those the rule reads off the stored rows alone - re-measured on every run, ALL must fit.
        const fits = noProc.filter(st => Math.ceil((st.out || []).reduce((a, x) => a + Math.round(x.ps * 1024), 0) / 500) === Math.round(fuelOf(st) * 1024)).length;
        check('F1 the fuel rule (1 Fuel per 500 raw extracted, rounded up per 1,024 s) fits every live stake with no processor: ' + fits + ' of ' + noProc.length, noProc.length > 100 && fits === noProc.length);
        // the old rule's blind spot was a stake WITH a processor (4 of 26 on 2026-12-04): five of them rebuilt in the builder
        // burn the stake's own Fuel (stakes whose Fuel row is a pure burn, no Fuel made on the stake)
        const withProc = LIVE.stakes.filter(st => fuelOf(st) > 0 && (st.bl || []).some(x => x.k === 'processor') && !(st.out || []).some(x => x.r === 'Fuel'));
        sb.mine.latest = LIVE; const sTo = sb.toast; sb.toast = () => {}; const five = [];
        for (const st of withProc.slice().sort((x, y) => (x.a < y.a ? -1 : 1))) {
            if (five.length >= 5) break;
            const r = sb.loadStake(st.a, { link: true }); if (!r || r.placed !== r.total || r.missing) continue;
            const o = sb.compute().out; if (o.mode !== 'chain' || o.outside.length) continue;
            five.push({ a: st.a.slice(0, 6), plan: o.fuelRaw, live: Math.round(fuelOf(st) * 1024) });
        }
        sb.toast = sTo; sb.mine.latest = null;
        check('F1 five live stakes WITH a processor (' + withProc.length + ' in the read) rebuilt in the builder burn the stake\'s own Fuel per 1,024 s', five.length === 5 && five.every(x => x.plan === x.live && x.plan > 0), five);
    }
    // F1 a plan that produces burns fuel, and the page labels the figure as the measured rule
    const ob1b = named('Ore Breaker - Copper Ore', 1), pF = planetFor(1, [ob1b.id]); setPlan(pF, 1, 'standard'); sb.addBuilding(ob1b.id, false);
    const vF = sb.compute().out; sb.renderCharts(); const chartsHTML = sb.$('sbCharts').innerHTML;
    // the plan's raw extraction read off its own ledger: every row's capped figure (no processor on this plan)
    const capRaw = vF.ledger.reduce((a, x) => a + Math.round((x.capped || 0) * 1024), 0), wantF = Math.ceil(capRaw / 500) / 1024;
    check('F1 a T1 plan with an extractor burns the rule\'s fuel (not "none"), states the rule, and prints no fit count', vF.mode === 'chain' && vF.fuel > 0 && Math.abs(vF.fuel - wantF) < 1e-12 && /Fuel burn <small>1 Fuel per 500 raw extracted, rounded up per 1,024 s<\/small>/.test(chartsHTML) && !/431 of 431|of 26|measured on live stakes/.test(chartsHTML), [vF.fuel, wantF]);
    // the same rule on base rates (no Utils/StakeOutput.js): ceil(base output per 1,024 s / 500), and only the stake rule
    window.StakeOutput = undefined;
    const vB = sb.compute().out, outB = vB.ledger.filter(x => x.id !== 'fuel').reduce((a, x) => a + Math.max(0, x.net), 0), wantB = Math.ceil(Math.round(outB * 1024) / 500) / 1024;
    window.StakeOutput = SO_MOD;
    check('F1 on base rates (module not loaded) the plan burns ceil(base output / 500) per 1,024 s, and the export\'s per-building fuel is not added', vB.mode === 'base' && vB.fuel > 0 && Math.abs(vB.fuel - wantB) < 1e-12 && Math.abs(vB.ledger.find(x => x.id === 'fuel').cons - wantB) < 1e-12, [vB.fuel, wantB]);
    // F2 setTier: a building AT the stake's tier follows it; one below keeps its tier when the new stake holds it
    const obT = t => named('Ore Breaker - Copper Ore', t), nonHub = () => sb.plan.items.filter(i => !i.b.comesWithStake).map(i => i.b.id).sort();
    const toasts = []; const sToast = sb.toast; sb.toast = m => toasts.push(m);
    setPlan(pF, 3, 'standard'); [3, 3].forEach(t => sb.addBuilding(obT(t).id, false));
    const at3 = nonHub(); sb.setTier(1); const at1 = nonHub(), t1Toast = toasts[toasts.length - 1]; sb.setTier(3);
    check('F2 a T3 plan whose buildings are all at the stake\'s tier: T3 -> T1 -> T3 returns the same plan', JSON.stringify(nonHub()) === JSON.stringify(at3) && at1.every(id => /-t1$/.test(id)) && /3 buildings carried over, 3 changed tier/.test(t1Toast), { at3, at1, back: nonHub(), toast: t1Toast });
    setPlan(pF, 3, 'standard'); [3, 2, 1].forEach(t => sb.addBuilding(obT(t).id, false));
    const tierOf = id => +id.slice(-1), mixed = sb.plan.items.filter(i => !i.b.comesWithStake && kindOf2(i.b) !== 'extraction_hub').map(i => i.b.tier).sort().join();
    sb.setTier(5); const up = sb.plan.items.filter(i => !i.b.comesWithStake && kindOf2(i.b) !== 'extraction_hub').map(i => i.b.tier).sort().join();
    setPlan(pF, 3, 'standard'); [3, 2, 1].forEach(t => sb.addBuilding(obT(t).id, false)); sb.setTier(2);
    const down = sb.plan.items.filter(i => !i.b.comesWithStake && kindOf2(i.b) !== 'extraction_hub').map(i => i.b.tier).sort().join();
    check('F2 a mixed T3 plan (extractors T1, T2, T3): to T5 the lower ones keep their tier (1,2,5); to T2 they keep it (1,2,2)', mixed === '1,2,3' && up === '1,2,5' && down === '1,2,2', { mixed, up, down });
    // F4 (a) a hub whose dependents no other placed hub serves is not removed; one whose dependents are served is
    setPlan(pF, 3, 'standard'); [1, 2, 2].forEach(t => sb.addBuilding(obT(t).id, false));
    const hubOf = t => sb.plan.items.find(i => kindOf2(i.b) === 'extraction_hub' && i.b.tier === t), n0 = sb.plan.items.length;
    const h2 = hubOf(2), h1x = hubOf(1); if (h2) sb.removeItem(h2.uid); const refused = !!h2 && sb.plan.items.length === n0 && !!hubOf(2), why = toasts[toasts.length - 1];
    if (h1x) sb.removeItem(h1x.uid); const served = !!h1x && sb.plan.items.length === n0 - 1 && !hubOf(1);
    check('F4a removing Extraction Hub T2 under two T2 extractors is refused with one toast naming 2 dependents; Extraction Hub T1 (its T1 extractor served by the T2 hub) goes', refused && /cannot be removed: 2 buildings depend on it/.test(why) && served, { refused, why, served });
    // F4 (b) the auto-added hub is rolled back when the building itself then does not fit
    setPlan(pF, 2, 'standard'); const eh2 = sb.catalogue().find(b => kindOf2(b) === 'extraction_hub' && b.tier === 2), ob2b = obT(2);
    const room = () => sb.compute().slotsMax - sb.compute().slotsUsed;
    // fill with buildings that need no hub, largest first, until the room left holds the hub but not hub + extractor
    const fill = sb.catalogue().filter(b => b.slots > 0 && sb.status(b, sb.ctx()).ok && kindOf2(b) !== 'extraction_hub').sort((a, b) => b.slots - a.slots);
    for (const f of fill) { while (room() - f.slots >= eh2.slots) { if (!sb.addBuilding(f.id, false)) break; } }
    const inWindow = room() >= eh2.slots && room() < eh2.slots + ob2b.slots, nB = sb.plan.items.length, savedB = store[KEY];
    const okB = sb.addBuilding(ob2b.id, false);
    check('F4b an extractor that does not fit after its hub was auto-added leaves no hub behind (free ' + room() + ' slots, hub ' + eh2.slots + ' + extractor ' + ob2b.slots + ')', inWindow && okB === false && sb.plan.items.length === nB && !sb.plan.items.some(i => kindOf2(i.b) === 'extraction_hub') && store[KEY] === savedB, { inWindow, okB, items: sb.plan.items.length, nB });
    // ---- fix round 2 (2026-12-04, FIXLIST-stake-builder-2)
    // G3 T3 plan with extractors T1 + T3 holds Extraction Hub T1 + T3; down to T1 both hubs would be Extraction Hub T1: one is merged
    setPlan(pF, 3, 'standard'); [1, 3].forEach(t => sb.addBuilding(obT(t).id, false));
    const ehTiers = () => sb.plan.items.filter(i => kindOf2(i.b) === 'extraction_hub').map(i => i.b.tier).sort().join(), g3Before = ehTiers();
    sb.setTier(1); const g3After = ehTiers(), g3Toast = toasts[toasts.length - 1], g3Ids = nonHub();
    check('G3 T3 -> T1 with Extraction Hub T1 + T3: ONE Extraction Hub T1 stays, the duplicate is merged and the toast counts it', g3Before === '1,3' && g3After === '1' && g3Ids.filter(id => /-t1$/.test(id)).length === 3 && /3 buildings carried over, 1 changed tier; 1 duplicate hub merged\./.test(g3Toast), { g3Before, g3After, g3Ids, g3Toast });
    // G4 a tier change that carries nothing over and loses something says how many it lost. No single real building is lost
    // T2 -> T1 on its own (probed over 7 planet types x 2 kinds), so the plan holds two buildings whose tier-1 id the data
    // lacks (as a plan saved before a data refresh would)
    setPlan(pF, 2, 'standard'); const gone = id => Object.assign({}, obT(2), { id });
    sb.plan.items.push({ uid: 9001, b: gone('gone-building-a-t2'), cell: null }, { uid: 9002, b: gone('gone-building-b-t2'), cell: null });
    sb.setTier(1); const g4Toast = toasts[toasts.length - 1];
    check('G4 a T2 -> T1 change that keeps nothing of 2 prints "2 did not fit"', /^Tier 1 stake: 65 slots\. 2 did not fit\.$/.test(g4Toast) && sb.plan.items.every(i => i.b.comesWithStake), g4Toast);
    sb.toast = sToast;
    // G1 the building tip leaves out every rate kept from the export (the fuel: a stake rule on chain) and says so once
    const fromExp = B.filter(b => b.chain && (b.rateFromExport || []).length), tipOf = b => { sb.showTip(b.id, 0, 0, null); return sb.$('sbTip').innerHTML; };
    setPlan(pF, 1, 'standard');
    const ratesSec = h => (/<h5>Rates per second<\/h5>([\s\S]*?)<\/div>/.exec(h) || [, ''])[1];   // a chain building's rates: per second (the tick is 1 s)
    const tipBad = fromExp.filter(b => { const h = tipOf(b); return /Fuel<\/span>/.test(ratesSec(h)) || !/Fuel: a stake rule, see Fuel burn/.test(h); });
    const ochub = B.find(b => b.id === 'oceanic-central-hub-t1'), ocTip = ochub ? tipOf(ochub) : '';
    const procWithRates = B.find(b => b.chain && kindOf2(b) === 'processor' && SD.rates(b).some(([, v]) => v > 0)), posTip = procWithRates ? tipOf(procWithRates) : '';
    check('G1 the tip of every building with an export-kept rate (' + fromExp.length + ') shows no Fuel under "Rates / tick" and one line "Fuel: a stake rule, see Fuel burn" (oceanic-central-hub-t1 among them)', fromExp.length > 100 && !tipBad.length && (ochub.rateFromExport || []).includes('fuel') && !/Fuel<\/span>/.test(ratesSec(ocTip)) && (ocTip.match(/Fuel: a stake rule/g) || []).length === 1, tipBad.slice(0, 3).map(b => b.id));
    check('  positive control: a chain processor\'s own rates still show under "Rates / tick" (' + (procWithRates && procWithRates.id) + ')', !!procWithRates && /class="pos">\+/.test(ratesSec(posTip)), ratesSec(posTip).slice(0, 160));
    // G1 sweep: the other readers of resourceRate (inputs/outputs: catalogue rows, search, flow lines, deposit highlight, cargo map)
    const inBad = B.filter(b => (b.rateFromExport || []).some(k => SD.inputs(b).includes(k) || SD.outputs(b).includes(k) || sb.outputsOf(b).includes(k)));
    check('G1 sweep: no export-kept rate is a building\'s input or output (catalogue rows, search, flow lines, deposit highlight); ' + B.filter(b => SD.inputs(b).length).length + ' buildings keep chain inputs', !inBad.length && B.filter(b => SD.inputs(b).length).length > 50, inBad.slice(0, 3).map(b => b.id));
    // G2 (2026-12-07: the plan's figures are now the chain's rules) the cards say which figures they are: after richness and
    // the ceiling with everything loaded; base rates, in one line, without the module
    setPlan(pF, 1, 'standard'); sb.addBuilding(ob1b.id, false); sb.renderCharts(); const g2HTML = sb.$('sbCharts').innerHTML;
    check('G2 the Fuel burn card states the rule and drops "estimate" and "before richness and the tier cap"', /Fuel burn <small>1 Fuel per 500 raw extracted, rounded up per 1,024 s<\/small>/.test(g2HTML) && !/estimate|before richness and the tier cap/.test(g2HTML));
    check('G2 the net production card says once that its figures are after this planet\'s richness and its ceiling, and no "Base rates"', (g2HTML.match(/After this planet's richness and its ceiling, as the chain computes them/g) || []).length === 1 && !/Base rates/.test(g2HTML) && /data-ceil="(under|over)"/.test(g2HTML));
    window.StakeOutput = undefined; sb.renderCharts(); const g2Base = sb.$('sbCharts').innerHTML; window.StakeOutput = SO_MOD;
    check('G2 without Utils/StakeOutput.js the card says "Base rates: without the planet\'s richness and its ceiling" once, and the fuel "on base rates"', (g2Base.match(/Base rates: without the planet's richness and its ceiling/g) || []).length === 1 && /rounded up per 1,024 s, on base rates<\/small>/.test(g2Base) && !/data-ceil/.test(g2Base));
    // F7 a chain cargo resources-data does not hold shows under the chain's own name
    const chainCargo = new Map(); Object.values(BUNDLE.buildings).forEach(c => ['net', 'extract', 'cost'].forEach(k => (c[k] || []).forEach(x => { if (!chainCargo.has(slugR(x.r))) chainCargo.set(slugR(x.r), x.r); })));
    const resIds = new Set(window.resourcesData.resources.map(r => r.id)), absent = [...chainCargo.keys()].filter(k => !resIds.has(k));
    check('F7 the ' + absent.length + ' chain cargos resources-data lacks show under the chain\'s name as written', absent.length > 0 && absent.every(k => SD.resName(k) === chainCargo.get(k)), absent.map(k => [k, SD.resName(k), chainCargo.get(k)]));
    // without the bundle (file:// with no Data/stake-chain-data.js): the export's figures and one note
    delete window.stakeChain; registry = {}; delete window.constructionManager;
    try { new Function(source)(); window.initializeConstructionTab(); const s2 = window.constructionManager; s2.plan = { key: terr.key, system: terr.system, planet: terr.planet, index: terr.index, tier: 1, kind: 'standard', items: [] }; s2.addStakeBuildings();
        const hub = s2.plan.items[0] && s2.plan.items[0].b, ex = window.rawBuildingData.buildings.find(x => x.id === (hub && hub.id));
        check('without the bundle the page still works on the export\'s figures and says so once', !!hub && s2.compute().storage === ex.storage && /not loaded/.test(s2.sourceNote()), [hub && hub.id, s2.compute().storage, s2.sourceNote()]);
        const v2 = s2.compute().out; s2.renderCharts(); const h2 = s2.$('sbCharts').innerHTML;
        check('F1 without the bundle the fuel burn is the export\'s, labelled "export" (and the export\'s figures keep "per tick")', v2.mode === 'export' && v2.fuel === -((ex.resourceRate || {}).fuel || 0) && v2.fuel > 0 && v2.fuelRule === null && /<small>export<\/small>/.test(h2) && /Net production per tick/.test(h2), [v2.fuel, ex.resourceRate]);
    } catch (e) { check('without the bundle the page still works', false, String(e.message).slice(0, 120)); }
    // F5 a building the bundle does not hold (marked *) keeps export rates in other units: they stay out of the totals
    try {
        const cut = JSON.parse(JSON.stringify(BUNDLE)); delete cut.buildings[keyN('Ore Breaker - Copper Ore Tier 2')];
        window.stakeChain = cut; registry = {}; delete window.constructionManager; new Function(source)(); window.initializeConstructionTab();
        const s3 = window.constructionManager, S3 = window.StakeData; s3.toast = () => {};
        s3.plan = { key: pF.key, system: pF.system, planet: pF.planet, index: pF.index, tier: 3, kind: 'standard', items: [] }; s3._cat = null; s3._catKey = null; s3._pg = null; s3.addStakeBuildings();
        const b1 = S3.buildings.find(b => b.id === ob1b.id), b2 = S3.buildings.find(b => b.id === obT(2).id);
        s3.addBuilding(b1.id, false); s3.addBuilding(b2.id, false);
        // on base rates (module off) the copper total is the matched extractor + the hub, as before
        window.StakeOutput = undefined;
        const v3 = s3.compute().out, cu = v3.ledger.find(r => r.id === 'copper-ore'), hubX = s3.plan.items.filter(i => i.b.comesWithStake).reduce((a, i) => a + (s3.extOf(i.b).find(([k]) => k === 'copper-ore') || [0, 0])[1], 0);
        window.StakeOutput = SO_MOD;
        check('F5 with Ore Breaker Copper T2 cut from the bundle: it is marked unmatched, its export rate stays out of the copper total, and the note says so', v3.mode === 'base' && b2.chain === false && b1.chain === true && v3.outside.length === 1 && !!cu && Math.abs(cu.prod - (b1.resourceExtractionRate['copper-ore'] + hubX)) < 1e-12 && /left out of the production totals/.test(s3.sourceNote()), { cu, b1: b1.resourceExtractionRate, outside: v3.outside.map(b => b.id) });
        // on the chain's rules too: the ledger is the same with and without the unmatched building on the pad
        const withIt = JSON.stringify(s3.compute().out.ledger), it = s3.plan.items.find(i => i.b === b2);
        s3.plan.items = s3.plan.items.filter(i => i !== it); const withoutIt = JSON.stringify(s3.compute().out.ledger); s3.plan.items.push(it);
        check('F5 on the chain\'s rules the unmatched building adds nothing either (ledger identical without it)', s3.compute().out.mode === 'chain' && s3.compute().out.outside.length === 1 && withIt === withoutIt && /copper/i.test(withIt));
    } catch (e) { check('F5 a bundle missing one building still runs', false, String(e.message).slice(0, 120)); }
    window.stakeChain = BUNDLE;
    return { pass, fail, failed };
}

if (process.argv.includes('--mutants')) {
    const base = run(SRC, true); if (base.fail) { console.log('the clean run fails; fix that first: ' + base.failed.join(' | ')); process.exit(1); }
    const M = [
        ['ctx() has no tags: every hub always reads as missing', 'provTags(i.b).forEach(t => tags.add(t)); ', ''],
        ['hubs still read from the descriptive tags', 'const rtHubs = reqTags(b), have', 'const rtHubs = null, have'],
        ['the old tier rule: the catalogue holds the stake\'s own tier only', 'b.tier <= this.plan.tier && !b.comesWithStake', 'b.tier === this.plan.tier && !b.comesWithStake'],
        ['no chain overlay: the export\'s figures', 'this.buildings = sc ? exp.map(b => this.overlay(b, sc.buildings)) : exp;', 'this.buildings = exp;'],
        ['hub tags not cumulative: any hub of the kind satisfies', 'if (have.has(t) || !StakeData.provTier.has(t)) return;', 'if (have.has(t) || (RT_HUB(t) && (ctx.kinds || new Set()).has(RT_HUB(t))) || !StakeData.provTier.has(t)) return;'],
        ['the hub added is any of its kind, not one that provides the tag', '(tag == null || provTags(x).includes(tag))', 'true'],
        ['the hub added is the most expensive one', '.sort((a, b) => a.tier - b.tier ||', '.sort((a, b) => b.tier - a.tier ||'],
        ['the faction gate switched OFF', 'if (!factionOK(b, pg)) return false;', ''],
        ['a hauled-in input is not shown amber', 'if (cargo && StakeData.inputs(b).some(x => !ctx.deposits.has(x))) chain = true;', ''],
        ['a processor needs every input on the planet (not only the cargo its chain row names)', 'const cargo = rtHubs ? rtHubs.filter(x => StakeData.cargoTag(x)) : null;', 'const cargo = null;'],
        ['the lower-tier rule inverted: tier >= the stake\'s', 'b.tier <= this.plan.tier && !b.comesWithStake', 'b.tier >= this.plan.tier && !b.comesWithStake'],
        ['a Storage Module takes the first chain variant\'s cost', 'cost = fit.length === 1 ? fit[0].cost : null;', 'cost = c.variants[0].cost;'],
        ['the processing hub band starts one tag late (tier-1 processors lose their hub)', "id >= 30 && id <= 34 ? 'processing_hub'", "id >= 31 && id <= 34 ? 'processing_hub'"],
        ['tier-3-plus still refuses', "if (rtHubs && (HUB_FOR[t] || t === 'tier-3-plus')) continue;", 'if (rtHubs && HUB_FOR[t]) continue;'],
        ['the restore note is never set', "this.restoreNote = added.length || removed.length ? ", "this.restoreNote = false ? "],
        ['the restore note fires on an unchanged plan', 'if (n > (b.get(id) || 0)) out.push', 'if (n >= (b.get(id) || 0)) out.push'],
        // fix round 1 (2026-12-04)
        ['F1 the overlay blanks the export\'s fuel (the chain carries none)', "if (b.resourceRate && b.resourceRate.fuel != null && rate.fuel == null) { rate.fuel = b.resourceRate.fuel; rateFromExport.push('fuel'); }", ''],
        ['F1 the fuel rule is off on base rates (fuel burn "none")', 'if (burn) cons.fuel = (cons.fuel || 0) + burn;', ''],
        ['F1 the fuel rule rounds down on base rates', 'Math.ceil(Math.round(out * FUEL_WINDOW_S) / FUEL_DIVISOR)', 'Math.floor(Math.round(out * FUEL_WINDOW_S) / FUEL_DIVISOR)'],
        // 2026-12-07 the chain's rules (production())
        ['F1 the chain fuel is dropped (fuel burn "none")', 'fuel: res.fuel / W, fuelRaw: res.fuel,', 'fuel: 0, fuelRaw: 0,'],
        ['F1 the builder ignores the module: base rates always', "else if (!SO || typeof SO.compute !== 'function' || typeof SO.fromBundle !== 'function') why = 'module';", "else why = 'module';"],
        ['F5 an unmatched building goes into the chain stacks', 'bs.forEach(b => (onChain && b.chain === false ? outside : inside).push(b));', 'bs.forEach(b => { if (onChain && b.chain === false) outside.push(b); inside.push(b); });'],
        ['F1 the export\'s per-building fuel is summed on top of the rule', 'if (onChain && v < 0 && (b.rateFromExport || []).includes(k)) return;', ''],
        ['F2 the old setTier: a building at the stake\'s tier stays when the stake goes up', 'const to = i.b.tier === from || i.b.tier > tier ? tier : i.b.tier;', 'const to = i.b.tier > tier ? tier : i.b.tier;'],
        ['F2 every building follows the stake (lower tiers rise)', 'const to = i.b.tier === from || i.b.tier > tier ? tier : i.b.tier;', 'const to = tier;'],
        ['F4a a hub with dependents is removed anyway', 'if (dependents) {', 'if (false) {'],
        ['F4b the auto-added hub stays when the building does not fit', 'if (!this.place(b)) return rollback();', 'if (!this.place(b)) return false;'],
        ['F5 an unmatched building\'s export rates count in the base totals', 'const r = this.baseProduction(inside, onChain);', 'const r = this.baseProduction(bs, onChain);'],
        ['F7 the chain\'s cargo name is not used', 'if (this.chainName && this.chainName.has(id)) return this.chainName.get(id); ', ''],
        // fix round 2 (2026-12-04)
        ['G1 the tip lists the export-kept fuel under "Rates / tick"', 'rate = StakeData.rates(b), leftOut', 'rate = Object.entries(b.resourceRate || {}), leftOut'],
        ['G1 the tip leaves the fuel out without saying so', "${leftOut.includes('fuel') ? '<div class=\"sb-tip-note\">Fuel: a stake rule, see Fuel burn</div>' : ''}", ''],
        ['G1 sweep: rates() keeps the export-kept keys (inputs/outputs carry the fuel)', '.filter(([k]) => !x.includes(k)); },', '; },'],
        ['G1 sweep: inputs() reads every rate again (the fuel is an input of 140 buildings)', 'inputs(b) { return this.rates(b)', 'inputs(b) { return Object.entries(b.resourceRate || {})'],
        ['G2 the Fuel burn label keeps the old "estimate" wording', "'1 Fuel per ' + FUEL_DIVISOR + ' raw extracted, rounded up per '", "'estimate, fuel rule measured on live stakes, before richness and the tier cap; 1 Fuel per ' + FUEL_DIVISOR + ' raw extracted, rounded up per '"],
        ['G2 the net production card calls chain figures base rates', "const foot = O.mode === 'chain'", "const foot = false"],
        ['G2 the base-rate line is never shown', "if (!o || o.mode !== 'base') return '';", "return '';"],
        ['G3 a duplicate hub is carried (two Extraction Hub T1)', 'if (pt.every(t => have.has(t))) { merged++; return; }', ''],
        ['G4 the lost count is dropped when nothing was kept', "if (lost) said.push(lost + ' did not fit');", ''],
        // fix round 1 of the processing line (2026-12-06)
        ['S1 several faction tags need ALL of them (the old reading)', 'return !f.length || f.some(t => pg.has(t));', 'return !f.length || f.every(t => pg.has(t));'],
        ['S1 status() still asks for every faction tag', 'if (FACTION.includes(t)) {   // several', 'if (false) {   // several'],
        ['S1 status() drops the faction reason', "if (fs[0] === t && !factionOK(b, ctx.pg)) missing.push", 'if (false) missing.push']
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
