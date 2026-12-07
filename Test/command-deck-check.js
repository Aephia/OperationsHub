#!/usr/bin/env node
// SCOPE (2026-11-29): this suite does NOT load Data/ship-config-finals-data.js, so every fitted figure below (sections
// 9-10) is the RAW formula path of the calculator. The pages show the game's approved values instead, and with the
// table loaded five of these pins move (Cargo Boost Max warp x1.2 -> x1.753, Mining Max 27.54 -> 33.71 ...). Those
// values are checked against the on-chain table in Test/ship-config-finals-check.js. The drone question below is
// settled the same way: the game's figure is in the table.
// command-deck-check.js - Node check of the Command Deck model (CommandDeck/deck-model.js) against figures that
// were derived independently, by other code, in the SAGE research reports:
//   MINING-VS-STAKES-2026-10-04 (231-check second pass)  - full-stake layouts, ship rates, fair prices
//   TOP10-STAKES-START-2026-09-28 rev 3a (830 checks)     - research path of Power Regulation Module
// plus internal identities (the bill expansion equals the Recipe Explorer planner's; every gate tag has a node).
// The expected values below belong to the 2026-09-11 export: after a data refresh, re-derive them, do not edit
// them until the check passes. 2026-11-19: sections 4, 8, 10, 11, 13 and R re-pinned to the export of that day; each
// re-pinned value carries [derive KEY] = the key printed by an independent JSON-only script (Tools/command-deck-derive/derive.js,
// see the README there). Every check is lazy (a throw is a FAIL, not a crash). The drone-dependent loadout constants
// (sections 9-10: hold x1.754, 222,197, Mining Max 27.54, Scanning 1,606 ...) are NOT re-pinned: the export now lists
// 12 physical drone units per port and the per-unit stacking rule is unconfirmed (scan cost goes negative). Those checks
// are RULE-FREE (labelled so): the deck equals a fresh calculator run plus relations true under any stacking rule, and
// the negative scan cost is a PENDING item (printed and counted, never a FAIL; totals "N PASS, F FAIL, M PENDING").
//
//   node Test/command-deck-check.js            exit 0 = all PASS
//   node Test/command-deck-check.js --sabotage corrupts four model inputs and expects the checks that read them to FAIL
'use strict';
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
global.window = global;
const load = f => require(path.join(ROOT, f));
const D = {
    buildings: load('Data/buildings-data.js'), ships: load('Data/ships-data.js'), recipes: load('Data/recipes-data.js'),
    resources: load('Data/resources-data.js'), planets: load('Data/planet-data.js'), research: load('Data/research-data.js')
};
load('ResourcesExplorer/resource-model.js'); load('RecipeExplorer/recipe-model.js'); load('HubExplorer/hub-model.js'); load('CommandDeck/deck-model.js'); load('CommandDeck/deck-loadout.js');
// THE ENGINE ON THE CHAIN (2026-12-07): the page loads these three, so the suite does too; StakeEngine reads them off
// window. Stake figures below are the chain's (building rows, rates, the planet's ceiling, the fuel burn), derived in
// the checks from these bundles - the export's stake figures are the fallback, checked in Test/command-deck-chain-check.js (iv)
const CHAIN_IN = { stakeChain: load('Data/stake-chain-data.js'), stakeBodies: load('Data/stake-bodies-data.js'), StakeOutput: load('Utils/StakeOutput.js') };
const SABOTAGE = process.argv.includes('--sabotage');
if (SABOTAGE) {
    // 1: one T5 extractor rate; 2: one level threshold. Exactly the checks that read them must fail.
    // (2026-12-07: the engine reads the CHAIN row, so sabotage 1 corrupts the engine's copy of the chain bundle - the T5
    //  copper extractor x 1.1 - while the checks derive their expectations from the pristine CHAIN_IN; the export rate the
    //  old sabotage nudged is read by no stake check any more)
    window.stakeChain = JSON.parse(JSON.stringify(CHAIN_IN.stakeChain));
    window.stakeChain.buildings[Object.keys(window.stakeChain.buildings).find(k => window.stakeChain.buildings[k].name === 'Ore Breaker - Copper Ore Tier 5')].extract[0].ps *= 1.1;
    // (2026-11-19: level 40, the section-4 subject's Crafting level; level 15 is read by no check on this export)
    D.research.thresholds.crafting[39] += 1;
    // 3: USTUR's five low-risk regions become medium risk (the zone checks must notice). One region alone is not
    //    enough: flipping only Eternity changed no result, every raw it holds is in another safe region too.
    D.planets.regionDefinitions.forEach(g => { if (g.risk_zone && g.risk_zone.LowRiskZone === 'Ustur') g.risk_zone = 'MediumRiskZone'; });
    // 4: the Cargo Module's cargo multiplier is nudged (the loadout constants - hold x1.754, 222,197 an hour - must notice)
    const cm = load('Data/ship-formulas-data.js').componentAttributes['Ship Module']['Cargo Module'].cargo_capacity; Object.keys(cm.values || {}).forEach(k => { if (cm.values[k]) cm.values[k] *= 1.1; }); if (cm.multiplicativeValue) cm.multiplicativeValue *= 1.1;
    // 5: one cargo name the rare-mineral grant sentence lists is blanked (section 11 must notice)
    D.research.tokenNames['300'] = null;
    // 6-8 (2026-11-19, one per re-pinned family): the subject recipe loses its gate (research paths and the goal panel
    //    must notice); Fleet Size - Tier 1 grants one point more (ladder, caps, sentences); Medium Risk Traversal stops
    //    granting the medium zone (zone grants and gathering)
    D.research.gates.recipes['ship-component-mining-rig-ttn-t5'] = [];
    D.research.nodes.find(n => n.name === 'Fleet Size - Tier 1').character_value_changes.fleet_size += 1;
    delete D.research.nodes.find(n => n.name === 'Medium Risk Traversal').character_value_changes.security_zone_access;
}
const { ResearchModel, StakeEngine, Empire, Calc } = window.CommandDeck;
const rm = new window.ResourceModel(D.resources.resources, D.recipes.recipes, D.planets, D.buildings.buildings);
const rc = new window.RecipeModel(rm);
const research = new ResearchModel(D.research, rc, D.ships.ships);
const se = new StakeEngine(D.buildings, rm, D.planets);
const empire = new Empire(se, rc, D.ships.ships);

let pass = 0, fail = 0;
const near = (a, b, tol) => a != null && Math.abs(a - b) <= (tol == null ? 1e-9 : tol) * Math.max(1, Math.abs(b));
function check(label, got, want, tol) {
    if (typeof got === 'function') { try { got = got(); } catch (e) { got = 'THREW: ' + e.message; } }   // a lazy value: a throw is a FAIL, not a crash
    // an array of numbers with a tolerance is compared element by element (2026-11-19: an exact JSON compare of two
    // floats failed on the last digit, 1527.2309602796445 vs ...443)
    const ok = typeof want === 'number' ? near(got, want, tol)
        : (tol != null && Array.isArray(want) && Array.isArray(got)) ? got.length === want.length && want.every((w, i) => (typeof w === 'number' ? near(got[i], w, tol) : JSON.stringify(got[i]) === JSON.stringify(w)))
        : js(got) === js(want);
    if (ok) pass++; else fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: ${typeof got === 'number' ? got : js(got)}${ok ? '' : '  (expected ' + js(want) + ')'}`);
}
// PENDING (2026-11-19): a known open question the data cannot settle yet (the per-unit drone stacking rule). It prints
// `PENDING <label>: <value>` and is counted on its own; it NEVER touches pass or fail, so it cannot set exit 1 - and it
// cannot hide a FAIL either: a pending item is not a check, every ordinary check still counts.
let pend = 0;
function pending(label, got) {
    // a throw inside a pending item is a FAIL (2026-11-19 review S4): only a returned value is PENDING
    if (typeof got === 'function') { try { got = got(); } catch (e) { fail++; console.log(`FAIL  ${label}: THREW ${e.message}`); return; } }
    pend++;
    console.log(`PENDING  ${label}: ${typeof got === 'string' ? got : js(got)}`);
}
// a value that cannot be serialised (a node object with back links) is a FAIL with a note, never a crash (2026-11-19:
// the sabotage run crashed here on a Fleet Size rung object)
function js(v) { try { return JSON.stringify(v); } catch (e) { return '[unserialisable: ' + e.message.split('\n')[0] + ']'; } }

// ---- CHAIN EXPECTATIONS (2026-12-07). The engine reads the chain, so the stake pins of sections 1, 3, 6, 7, M5, M6 and
// L1 are derived HERE from the chain rows (Data/stake-chain-data.js) and the bodies bundle with BigInt - not through
// Utils/StakeOutput.js and not through the engine's production(). Before this date they were the export's figures
// (MINING-VS-STAKES numbers.json: T1..T5 per second 0.12 / 0.6 / 2.56 / 9.75 / 34.02, storage 3,500 .. 207,500, T5 11
// crew quarters + 1 power plant in 14,000 slots, fuel 114.44 / s); the chain gives other buildings and rates.
const CKEY = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const crow = (name, tier) => { const c = CHAIN_IN.stakeChain.buildings[CKEY(name + ' Tier ' + tier)] || CHAIN_IN.stakeChain.buildings[CKEY(name)]; if (!c) throw new Error('no chain row ' + name + ' T' + tier); return c; };
const Q48 = 2n ** 48n, ps1024 = ps => BigInt(Math.round(Number(ps) * 1024));
const richBig = v => { if (typeof v === 'string') return BigInt(v); const [a, b = ''] = String(v).split('.'), d = 10n ** BigInt(b.length); return (2n * BigInt(a + b) * Q48 + d) / (2n * d); };
const cargoIx = new Map(CHAIN_IN.stakeBodies.meta.cargo.map((n, i) => [n, String(i)]));
// rows: [[chain row, q]] on planet -> { capped: Map cargo -> BigInt per 1,024 s, N, C, T (capped total), fuel }
function chainExp(planet, tier, family, rows) {
    const body = CHAIN_IN.stakeBodies.bodies[planet.system + '|' + planet.name], nom = new Map();
    rows.forEach(([c, q]) => (c.extract || []).forEach(x => { const i = cargoIx.get(x.r); if (!body || i == null || body.r[i] == null) return; nom.set(x.r, (nom.get(x.r) || 0n) + BigInt(q) * ps1024(x.ps) * richBig(body.r[i]) / Q48); }));
    let N = 0n; nom.forEach(v => { N += v; });
    const v = body && (family === 'cultivation' ? body.cult : body.std)[tier - 1], C = v == null ? null : BigInt(v) * 1024n / 86400n;
    const capped = new Map(); let T = 0n; nom.forEach((x, k) => { const c = C !== null && N > C ? C * x / N : x; capped.set(k, c); T += c; });
    return { capped, N, C, T, fuel: (T + 499n) / 500n };
}
// a stake's buildings from the chain rows, balanced by the rule written out here (crew quarters until crew is housed,
// then power plants until power is not negative): central + storage hub + extraction hub + k extractors, all at `tier`
function compose(planet, tier, k, extName) {
    const pt = se.infra(planet, 'central-hub', tier).name.replace(/ Central Hub$/, '');
    const fixed = ['Central Hub', 'Storage Hub', 'Extraction Hub'].map(n => crow(pt + ' ' + n, tier)), ex = crow(extName, tier);
    const cq = crow(pt + ' Crew Quarters', tier), pp = crow(pt + ' Power Plant', tier);
    const S = f => fixed.reduce((a, c) => a + c[f], 0) + k * ex[f];
    let ncq = 0, npp = 0;
    for (let g = 0; g < 20000; g++) {
        const cap = S('crewSlots') + ncq * cq.crewSlots + npp * pp.crewSlots, need = S('neededCrew') + ncq * cq.neededCrew + npp * pp.neededCrew, pw = S('power') + ncq * cq.power + npp * pp.power;
        if (cap < need) ncq++; else if (pw < 0) npp++; else break;
    }
    return { ncq, npp, used: S('slots') + ncq * cq.slots + npp * pp.slots, storage: S('storage') + ncq * cq.storage + npp * pp.storage, rows: fixed.concat([ex]), ex };
}
// ---- 1. full stake per tier, Copper Ore: extractors that fit (unchanged since MINING-VS-STAKES), the rest from the chain
const TIERS = { 1: { k: 6 }, 2: { k: 4 }, 3: { k: 4 }, 4: { k: 5 }, 5: { k: 7 } };
const full = {};
Object.entries(TIERS).forEach(([t, w]) => {
    const f = full[t] = se.fullStake(+t, 'copper-ore');
    const fake = se.stakeBase(+t, 'copper-ore').fake, cmp = compose(fake, +t, w.k, 'Ore Breaker - Copper Ore');
    w.perTick = w.k * Number(cmp.ex.extract[0].ps);   // nominal: fullStake's reference planet has richness 1 and no ceiling
    check(`T${t} full stake: extractors`, () => f.k, w.k);
    check(`T${t} full stake: per second = k x the chain's extractor rate (${cmp.ex.extract[0].ps})`, () => f.perTick, w.perTick, 1e-9);
    check(`T${t} full stake: storage (chain rows)`, () => f.storage, cmp.storage);
    check(`T${t} full stake: crew quarters / power plants / slots used (chain rows, balanced here)`, () => [f.ncq, f.npp, f.used], [cmp.ncq, cmp.npp, cmp.used]);
});
check('stake slots per tier', () => [1, 2, 3, 4, 5].map(t => se.slots[t]), [65, 487, 2049, 6251, 15553]);
// the layout does not depend on the planet type
const anyPlanet = cat => se.planets.find(p => p.cat === cat && p.deposits.has('copper-ore'));
[0, 1, 2, 4, 5, 6, 7].forEach(cat => {
    const p = anyPlanet(cat); if (!p) return;
    let k = 0; for (let n = 1; n < 50; n++) { if (!se.layout(p, 5, { 'copper-ore': n }, []).ok) break; k = n; }
    check(`T5 extractors that fit on a ${p.catName} planet`, () => k, 7);
});

// ---- 2. ships (numbers.json "ships"); the stake tick is a fixed 1 s (owner 2026-12-07), so the break-even-tick
//         helpers are gone
const SHIPS = { 'Armstrong IMP': 183.477, 'Armstrong IMP Tap': 19.192, 'Armstrong IMP Tip': 6.207 };
Object.entries(SHIPS).forEach(([n, r]) => check(`${n} mining rate per second`, () => empire.shipByName.get(n).rate, r));
check('hulls with a mining rate', () => empire.miners.length, 61);
check('the stake tick is one constant of 1 s; no break-even or measured-tick helper is left', () => [window.CommandDeck.TICK_S, ['breakEvenTick', 'breakEvenTickPerDollar', 'measuredTick'].filter(k => k in Calc)], [1, []]);

// ---- 3. prices (numbers.json "usd"): asks quoted 2026-10-04 - an input, used here only to check the arithmetic
const ASK = { ship: { 'Armstrong IMP Tap': 160, 'Armstrong IMP': 2500 }, stake: { 5: 1925, 4: 415, 3: 176 } };
// (2026-12-07: the fair price = the stake's per-second rate x ship price / ship rate, with the chain-derived per-second
// rate of section 1; the export-era figures were 34.88 .. 463.55)
[3, 4, 5].forEach(t => Object.keys(ASK.ship).forEach(s => {
    check(`fair price (1 s tick), T${t} vs ${s} ($)`, () => Calc.fairPrice(full[t].perTick, SHIPS[s], ASK.ship[s]), TIERS[t].perTick * ASK.ship[s] / SHIPS[s], 1e-9);
}));

// ---- 4. research. Re-pinned 2026-11-19 (export of that day): every value marked [derive KEY] was re-derived from the raw
//         JSON/*.json by an independent script with no hub code - Tools/command-deck-derive/derive.js (see the README
//         there; run `node Tools/command-deck-derive/derive.js`).
//         On this export the crafting-tier gates (Complex / Advanced Crafting) gate no recipe, so Power Regulation Module
//         and the other old subjects need no crafting research at all [derive CHAIN_power-regulation-module = []].
//         The gated subject is picked by a rule (derive.js, S_ID): among recipes with a unique output name and a chain of
//         unique names, the deepest Crafting level on the chain's closure, then the most nodes, then file order.
const prm = rc.recipes.find(r => r.outputName === 'Power Regulation Module');
check('Power Regulation Module: no crafting research on this export [derive CHAIN_power-regulation-module]', () => Array.from(research.closure(research.chainGate(prm))).map(n => n.name), []);
const SUBJ = rc.byId.get('ship-component-mining-rig-ttn-t5');               // [derive S_ID]
const prmSet = research.closure(research.chainGate(SUBJ));
check('Mining Rig TTN T5 (the rule\'s subject): nodes on the path [derive S_NODES]', () => Array.from(prmSet).map(n => n.name).sort(), ['Mining Gear - T2', 'Mining Gear - T3', 'Mining Gear - T4', 'Mining Gear - T5', 'Starting Node', 'Titan Crafting', 'Utility Ship Components']);
const prmBill = research.bill(prmSet, new Set([research.start.id]));
check('  to research / ATLAS, Starting Node held [derive S_BILL]', () => [prmBill.todo, prmBill.atlas], [6, 2100]);
check('  Crafting level [derive S_BILL]', () => prmBill.levels.Crafting, 40);
check('  Crafting XP [derive S_BILL]', () => prmBill.xp.Crafting, 21506);
check('Crafting XP for level 22 / 30', () => [research.xpFor('Crafting', 22), research.xpFor('Crafting', 30)], [4539, 9358]);
check('ATLAS per crafting node', () => research.byName.get('Complex Crafting').atlas / window.CommandDeck.ATLAS_DECIMALS, 350);
check('recipes in the gate map / gated [derive RECIPES_GATED]', () => [research.recipeCount, research.gatedRecipes], [5280, 3125]);
check('gated buildings [derive GATED_BUILDINGS]', () => research.gatedBuildings, 1506);
check('stake tier 5 gate: the node is "Claim Stakes & Cultivation Claims - Tier 5" [derive STAKE_T5_NODE]', () => research.closure(research.stakeGate(5)).has(research.byName.get('Claim Stakes & Cultivation Claims - Tier 5')), true);
check('  the cultivation stake tier 5 reads the same node', () => research.closure(research.stakeGate(5, 'cultivation')).has(research.byName.get('Claim Stakes & Cultivation Claims - Tier 5')), true);
check('Capital ship size node', () => research.shipSizeNode('Capital').name, 'Capital Ships');
check('Capital ships need Council Rank level', () => research.shipSizeNode('Capital').level.CouncilRank, 4);
// every tag a gate names is granted by a node that is drawn - EXCEPT, on the 2026-11-19 export, six retired tags no node
// grants: 153 (61 ship recipes) and the hardness tags 156-160 (520 extractor buildings) [derive ORPHAN_TAGS, ORPHAN_USE]
const gateTags = new Set(); ['recipes', 'buildings', 'claimStakes', 'craftingHabs'].forEach(k => Object.values(research.gate[k]).forEach(tags => tags.forEach(t => gateTags.add(t))));
check('gate tags with no node [derive ORPHAN_TAGS]', () => Array.from(gateTags).filter(t => !research.nodeOfTag.has(t)).sort((a, b) => a - b), [153, 156, 157, 158, 159, 160]);
check('nodes drawn / left out (no track, no numbers) [derive NODES_DRAWN_DROPPED]', () => [research.nodes.length, research.dropped.length], [425, 12]);
check('nodes with no row in the layout', () => research.nodes.filter(n => n.y == null).length, 0);
const cells = new Set(research.nodes.map(n => n.depth + '|' + n.y.toFixed(3)));
check('layout: two nodes on one cell', () => research.nodes.length - cells.size, 0);
// holding nothing but the Starting Node (all its tags): the ungated recipes; every node: all but the 61 ship recipes
// gated by tag 153, which no node grants [derive CRAFTABLE_START_EVERY]
check('craftable with only the Starting Node [derive CRAFTABLE_START_EVERY]', () => research.craftable(research.ownedTags(new Set([research.start.id]))), 2155);
check('craftable with every node [derive CRAFTABLE_START_EVERY]', () => research.craftable(new Set(research.nodeOfTag.keys())), 5219);

// ---- 5. the bill expansion equals the Recipe Explorer planner's raw bill
['Power Regulation Module', 'Thermal Management System', 'Utility Controller'].forEach(name => {
    const r = rc.recipes.find(x => x.outputName === name); const items = [{ id: r.outputId, qty: 7 }];
    const a = empire.expand(items, new Set()), b = rc.plan(items);
    const A = Array.from(a.leaves.entries()).sort(), B = b.raws.map(x => [x.name, x.qty]).sort();
    check(`${name} x7: raw bill = Recipe Explorer's (${B.length} raws)`, () => JSON.stringify(A) === JSON.stringify(B), true);
    check(`${name} x7: crafts = Recipe Explorer's`, () => a.craftCount, b.totals.crafts);
});

// ---- 6. one stake, by hand: T5 on a planet with Copper Ore - 7 extractors, then with the Copper processor
const cu = se.planets.find(p => p.stakeable && p.deposits.has('copper-ore') && p.deposits.get('copper-ore').richness === 1 && se.extractorFor(p, 'copper-ore', 5));
const plain = se.production(cu, 5, { 'copper-ore': 7 }, [], { richness: false });
const hubCu = (plain.passive.get('copper-ore') || 0);
// (2026-12-07, chain) the T5 stake's copper is the planet's richness and ceiling applied to 7 extractors + the hub's row:
// CU7 / CU6 per 1,024 s from chainExp; the export-era pins were 34.02 / s (7 x 4.86) and a 16 / s processor
const CU7 = chainExp(cu, 5, 'standard', [[crow('Ore Breaker - Copper Ore', 5), 7], [crow(plain.layout.central.name, 5), 1]]);
const CU6 = chainExp(cu, 5, 'standard', [[crow('Ore Breaker - Copper Ore', 5), 6], [crow(plain.layout.central.name, 5), 1]]);
const cuPs = e => Number(e.capped.get('Copper Ore')) / 1024, CUPROC = crow('Copper Processor', 5);
const cuIn = -Number(CUPROC.net.find(x => x.r === 'Copper Ore').ps), cuOut = Number(CUPROC.net.find(x => x.r === 'Copper').ps);
console.log(`      (section 6: ${cu.system}|${cu.name} T5 copper per 1,024 s: 7 extractors + hub N ${CU7.N}, ceiling ${CU7.C}, capped ${CU7.capped.get('Copper Ore')}; processor ${cuIn} -> ${cuOut} / s)`);
check('T5 x7 Copper Ore: extracted + hub passive per second = the chain\'s capped copper', () => plain.extracted.get('copper-ore') + hubCu, cuPs(CU7), 1e-12);
check('T5 x7 Copper Ore: net = extractors + hub passive', () => plain.net.get('copper-ore'), cuPs(CU7), 1e-12);
check('T5 x7 Copper Ore: fuel per second = ceil(capped raw / 500) / 1,024, the export fuel rates play no part', () => plain.fuel, Number(CU7.fuel) / 1024, 1e-12);
const withProc = se.production(cu, 5, { 'copper-ore': 6 }, ['copper-processor-t5'], { richness: false });
check('T5 x6 + Copper processor: layout fits', () => withProc.layout.ok, true);
check('T5 x6 + Copper processor: processor fed at its full chain rate from the stake', () => withProc.procs[0].fed, 1);
check('T5 x6 + Copper processor: Copper per second = the chain row\'s', () => withProc.net.get('copper'), cuOut, 1e-12);
check('T5 x6 + Copper processor: ore left per second = capped copper - the processor\'s input', () => withProc.net.get('copper-ore'), cuPs(CU6) - cuIn, 1e-12);
check('a belt holds no stake', () => se.layout(se.planets.find(p => p.cat === 3), 1, {}, []).ok, false);
// hub passive extraction: only raws the planet has a deposit of (owner rule 2026-10-03)
const hub = plain.layout.central;
check('hub passive raws are all deposits of the planet', () => Array.from(plain.passive.keys()).every(k => cu.deposits.has(k)), true);
check('hub lists more raws than this planet holds', () => Object.keys(hub.resourceExtractionRate).length > plain.passive.size, true);

// ---- 7. coverage: 1 stake + 1 Tap against a plan, by hand
const prmItems = [{ id: prm.outputId, qty: 100 }];
const cov = empire.coverage(prmItems, [{ id: 's1', key: cu.key, tier: 5, alloc: { 'copper-ore': 7 }, procs: [] }], [{ id: 'f1', ship: 'Armstrong IMP Tap', count: 2, raw: 'Copper Ore', richness: 1 }], { richness: false });
const cuRow = cov.rows.find(r => r.name === 'Copper Ore');
check('coverage: Copper Ore supply per hour = stake per second x 3600 + 2 Taps x 3600', () => cuRow.perHour, cuPs(CU7) * 3600 + 2 * 19.192 * 3600, 1e-9);
check('coverage: Copper Ore hours = need / supply', () => cuRow.hours, cuRow.need / cuRow.perHour, 1e-12);

// ---- 8. gathering a recipe's raws: zones, extractor gates, faction locks - re-derived here from the raw bundles
// (regions, planets, the gate map, the nodes) with no call into the model's zone or route code
const RD = D.research, regionOf = new Map(D.planets.regionDefinitions.map(g => [g.id, g]));
const slugOf = n => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const zoneOfSystem = (s, fac) => { const z = regionOf.get(s.regionId).risk_zone; return typeof z === 'string' ? 'medium' : (z.LowRiskZone.toLowerCase() === fac ? 'own' : 'enemy'); };
const nodeByTag = new Map(); RD.nodes.forEach(n => ((n.character_value_changes || {}).research_tags || []).forEach(t => nodeByTag.set(t, n)));
const zoneRaw = pred => RD.nodes.filter(n => pred(n.character_value_changes || {}));
const ZONE_RAW = { medium: zoneRaw(c => c.security_zone_access === 'MediumRiskZone'), enemy: zoneRaw(c => c.enemy_faction_zone_access) };
const ZONE_NODE = { medium: ((ZONE_RAW.medium[0] || {}).character_value_changes || {}).research_tags || [], enemy: ((ZONE_RAW.enemy[0] || {}).character_value_changes || {}).research_tags || [] };
check('one node grants each zone class in the raw export: medium / enemy [derive MEDIUM_GRANTS, ENEMY_GRANTS]', () => [ZONE_RAW.medium.map(n => n.name), ZONE_RAW.enemy.map(n => n.name)], [['Medium Risk Traversal'], ['Enemy Faction Traversal']]);
const closeNames = tags => { const seen = new Set(), q = Array.from(tags); while (q.length) { const n = nodeByTag.get(q.pop()); if (!n || seen.has(n.name)) continue; seen.add(n.name); ((n.requirements || {}).required_tags || []).forEach(t => q.push(t)); } return Array.from(seen).sort(); };
const byHand = (recipeName, fac) => {                       // stakes where a T1 kit of ours can stand, else a fleet; own zone, then medium, then enemy
    const raws = rc.plan([{ id: rc.recipes.find(r => r.outputName === recipeName).outputId, qty: 1 }]).raws.map(r => r.name);
    const tags = new Set(RD.gates.recipes[rc.recipes.find(r => r.outputName === recipeName).outputId] || []);
    rm.dag(recipeName).nodes.forEach(nd => { const r = rm.recipeByName.get(nd.name); if (r && r.ingredients && r.ingredients.length) (RD.gates.recipes[r.outputId] || []).forEach(t => tags.add(t)); });
    const routes = {};
    raws.forEach(raw => {
        const id = slugOf(raw), kit = D.buildings.buildings.find(b => b.id === id + '-extractor-t1');
        const lock = kit && (kit.requiredTags || []).find(t => ['mud', 'oni', 'ustur'].includes(t));
        const kitOk = kit && (!lock || lock === fac);
        const best = { stake: null, any: null }, rank = { own: 0, medium: 1, enemy: 2 };
        D.planets.mapData.forEach(s => s.planets.forEach(p => {
            if (!(p.resources || []).some(q => q.name === raw)) return;
            const z = zoneOfSystem(s, fac), belt = p.type % 8 === 3, planetFac = ['oni', 'mud', 'ustur'][Math.floor(p.type / 8)];
            if (best.any == null || rank[z] < rank[best.any]) best.any = z;
            if (kitOk && !belt && (!lock || lock === planetFac) && (best.stake == null || rank[z] < rank[best.stake])) best.stake = z;
        }));
        const route = best.stake != null ? 'stake' : 'fleet', z = best.stake != null ? best.stake : best.any;
        routes[raw] = route + '/' + z;
        if (route === 'stake') { (RD.gates.buildings[kit.id] || []).forEach(t => tags.add(t)); (RD.gates.claimStakes['claim-stake-tier-1'] || []).forEach(t => tags.add(t)); }
        // zone access: the node that grants it, read from the raw nodes (2026-11-19: ONE node per zone class - checked
        // below; the old tags 135 / 125 were Medium Risk Building / Enemy Faction Extraction, which grant no zone now)
        if (z === 'medium') ZONE_NODE.medium.forEach(t => tags.add(t));
        if (z === 'enemy') ZONE_NODE.enemy.forEach(t => tags.add(t));
    });
    return { nodes: closeNames(tags), routes };
};
const viaModel = (recipeName, fac, mode) => {
    const r = rc.recipes.find(x => x.outputName === recipeName), g = research.gather(r, fac, mode, se), all = new Set(research.chainGate(r)); g.tags.forEach(t => all.add(t));
    const routes = {}; g.rows.forEach(x => { routes[x.res.name] = x.route + '/' + x.cls; });
    return { nodes: Array.from(research.closure(all)).map(n => n.name).sort(), routes, bill: research.bill(research.closure(all), new Set([research.start.id])) };
};
[['Power Regulation Module', 'ustur'], ['Thermal Management System', 'ustur'], ['Thermal Management System', 'oni'], ['Utility Controller', 'mud'], ['Mining Rig TTN T5', 'ustur'], ['Mining Rig TTN T5', 'oni']].forEach(([name, fac]) => {
    const a = viaModel(name, fac, 'stake'), b = byHand(name, fac);
    check(`${name}, ${fac}, stakes: nodes = the by-hand derivation (${b.nodes.length})`, () => JSON.stringify(a.nodes) === JSON.stringify(b.nodes), true);
    check(`${name}, ${fac}, stakes: route per raw = the by-hand derivation`, () => JSON.stringify(Object.entries(a.routes).sort()) === JSON.stringify(Object.entries(b.routes).sort()), true);
});
const prmStake = viaModel('Power Regulation Module', 'ustur', 'stake');
check('PRM, ustur, stakes: nodes to research / ATLAS (gathering only: no crafting gate) [derive PRM_USTUR_STAKES_BILL]', () => [prmStake.bill.todo, prmStake.bill.atlas], [2, 700]);
check('PRM, ustur, stakes: Garnet Crystals and Tritium Ore have no kit, so a fleet', () => [prmStake.routes['Garnet Crystals'], prmStake.routes['Tritium Ore']], ['fleet/own', 'fleet/own']);
check('PRM, raws in hand: no research at all on this export [derive CHAIN_power-regulation-module]', () => viaModel('Power Regulation Module', 'ustur', 'hand').nodes, []);
check('Mining Rig TTN T5, raws in hand: the crafting path only [derive S_HAND_NODES]', () => viaModel('Mining Rig TTN T5', 'ustur', 'hand').nodes, ['Mining Gear - T2', 'Mining Gear - T3', 'Mining Gear - T4', 'Mining Gear - T5', 'Starting Node', 'Titan Crafting', 'Utility Ship Components']);
check('Mining Rig TTN T5, ustur, stakes: crafting 6 nodes, gathering adds 7 (2,450 ATLAS), 4,550 in all [derive S_USTUR_GATHER]', () => (b => [b.todo, b.atlas])(viaModel('Mining Rig TTN T5', 'ustur', 'stake').bill), [13, 4550]);
const tmsStake = viaModel('Thermal Management System', 'ustur', 'stake');
check('TMS, ustur, stakes: three raws only in medium risk', () => Object.entries(tmsStake.routes).filter(([, v]) => v.endsWith('/medium')).map(([k]) => k).sort(), ['Cryo Formation Crystals', 'Drywater', 'Plasma Containment Minerals']);
check('TMS, ustur, stakes: the path includes zone access [derive TMS_USTUR_HAS_MEDIUM_NODE]', () => tmsStake.nodes.includes('Medium Risk Traversal'), true);
check('TMS, ustur, stakes: levels Crafting / Mining / Building / Pilot [derive TMS_USTUR_STAKES_LEVELS]', () => [tmsStake.bill.levels.Crafting, tmsStake.bill.levels.Mining, tmsStake.bill.levels.Building, tmsStake.bill.levels.Pilot], [null, 1, null, 5]);
check('nodes that grant medium-risk access, cheapest first [derive MEDIUM_GRANTS]', () => research.zoneGrants.medium.map(n => n.name), ['Medium Risk Traversal']);
check('enemy-zone grant: no Mining-track grant on this export, so the only one (Pilot) [derive ENEMY_GRANTS]', () => [research.zoneGrant('enemy', 'Mining').name, research.zoneGrant('enemy', 'Mining').track.key], ['Enemy Faction Traversal', 'Pilot']);
// the 93 raws by the nearest zone a USTUR player finds them in - direct scan of the planet data
const scan = { own: 0, medium: 0, enemy: 0 }, viaRoute = { own: 0, medium: 0, enemy: 0 };
rm.list.filter(r => r.category === 'raw').forEach(r => {
    let best = null; const rank = { own: 0, medium: 1, enemy: 2 };
    D.planets.mapData.forEach(s => { if (s.planets.some(p => (p.resources || []).some(q => q.name === r.name))) { const z = zoneOfSystem(s, 'ustur'); if (best == null || rank[z] < rank[best]) best = z; } });
    scan[best]++; viaRoute[research.rawRoute(r, 'ustur', 'fleet', se).cls]++;
});
check('93 raws by nearest zone for USTUR (own / medium / enemy), direct scan [derive RAWS_BY_ZONE_USTUR]', () => [scan.own, scan.medium, scan.enemy], [54, 37, 2]);
check('the same through the route model', () => [viaRoute.own, viaRoute.medium, viaRoute.enemy], [scan.own, scan.medium, scan.enemy]);
const gold = n => research.rawRoute(rm.byName.get('Gold Ore'), n, 'stake', se);
check('Gold Ore: an ONI kit - ONI stakes it (nearest: medium risk), USTUR cannot run the kit and sends a fleet [derive GOLD_ROUTES]', () => [gold('oni').route + '/' + gold('oni').cls, gold('ustur').route + '/' + gold('ustur').cls], ['stake/medium', 'fleet/medium']);
// a gate tag no node grants (the kit's hardness tag 159 on this export) is skipped, never a crash
check('Gold Ore for ONI: the faction-building node is on the path; the kit\'s tag 159 has no node [derive GOLD_ONI_TAG_NODES]', () => [gold('oni').tags.map(t => research.nodeOfTag.get(t)).filter(Boolean).map(n => n.name).includes('ONI Faction Buildings'), gold('oni').tags.filter(t => !research.nodeOfTag.has(t))], [true, [159]]);

// ---- 9. haul vs haul (2026-10-05): loadout stats through the Ship Explorer's own calculator (ShipExplorer/
//         config-calculator.js, loaded here as a bare class file), travel maths re-derived by hand, crossovers checked
//         against a direct scan of the two throughput curves. Constants from the first run, corroborated here.
const { Loadout } = window.CommandDeck;
const CalcClass = new Function(require('fs').readFileSync(path.join(ROOT, 'ShipExplorer/config-calculator.js'), 'utf8') + '\nreturn ShipConfigCalculator;')();
const LO = new Loadout(D.ships.ships, load('Data/ship-components-data.js'), load('Data/ship-formulas-data.js'), CalcClass, load('Data/combat-data.js'), rc);
check('61 hulls carry cargo and a drive; the Tap has 48 configurations', () => [LO.ships.length, LO.configsOf('Armstrong IMP Tap').length], [61, 48]);
check('components resolved', () => Object.keys(LO.componentsById).length, 3756);
const CB = LO.stats('Armstrong IMP Tap', 'Cargo Boost Max'), FF = LO.stats('Armstrong IMP Tap', 'Fast Freight Max'), BASE = LO.stats('Armstrong IMP Tap', 'Default');
// 2026-11-19 RULE-FREE checks. The export now lists 12 physical drone units per drone port and the per-unit stacking
// rule is unconfirmed (the owner asks the game team), so the drone-dependent constants (hold x1.754, 222,197 an hour,
// Mining Max 27.54/s, Scanning 1,606 SDU an hour ...) are no longer pinned. Instead: the deck's value equals a FRESH
// calculator run made here on the flat combat row and the raw configuration (not through Loadout.stats), and it sits on
// a "drone ladder": drone-free fit -> one unit per drone port (the old reading, which gave the old pins) -> every listed
// unit (what the calculator does now) is monotone, which holds under any rule where each extra unit moves a stat the
// same way. fresh(hull, cfg, drones): drones = 'all' | 'port' (one unit per Drone Port item) | 'none'; .__base = the row.
// WHAT THIS GROUP DOES NOT PIN (2026-11-19 review S3): the "= a fresh calculator run" check uses the same ShipConfigCalculator
// and statKeys as the deck, so it cannot catch a wrong every-unit stacking. Values with every listed drone unit applied
// are UNPINNED until the game's per-unit drone rule is confirmed; only the one-unit-per-port rung (hold x1.754, x1.385,
// Mining Max 27.54/s) is pinned, and the rest is "above the bare Tap" / monotone ladder.
const RF = ' [rule-free: every-unit drone values unpinned until the rule is confirmed]';
const FORM = load('Data/ship-formulas-data.js'), FLAT = load('Data/combat-data.js').allShips;
const fresh = (hull, cfgName, drones) => {
    const c = new CalcClass({ multiplierStackingMode: 'linear' }); const spm = {}; LO.statKeys.forEach(k => { spm[k] = [k]; });
    c.setData({ componentsById: LO.componentsById, componentAttributes: FORM.componentAttributes, classScalingFormulas: FORM.classScalingFormulas, tierScalingFormulas: FORM.tierScalingFormulas, statPathMap: spm, statKeys: LO.statKeys });
    const row = FLAT.find(s => s['Ship Name'] === hull), cfg = JSON.parse(JSON.stringify(D.ships.ships.find(s => s.name === hull).configurations.find(x => x.name === cfgName)));
    const ports = ((((cfg.components || {})['Ship Component'] || {})['Drone Port'] || {}).items || []).length;
    Object.values((cfg.components || {}).Drones || {}).forEach(v => { if (v && v.items) v.items = drones === 'none' ? [] : drones === 'port' ? v.items.slice(0, ports) : v.items; });
    const v = c.calculateModifiedStats(row, cfg).values, out = Object.assign({}, row);
    LO.statKeys.forEach(k => { if (v[k] != null) out[k] = v[k]; });
    out.__base = row;
    return out;
};
// monotone ladder: [none, port, all] never reverses direction (ties allowed)
const ladderOk = (a, b, c) => (b - a) * (c - b) >= -1e-9 * Math.max(1, Math.abs(c));
const ladder = (hull, cfgName, k) => ['none', 'port', 'all'].map(d => fresh(hull, cfgName, d)[k]);
const near9 = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
check('Default = the bare hull: every multiplier 1', () => Object.values(BASE.mult).every(m => m === 1), true);
// warp speed, range and fuel carry no drone term (the same value under the old one-unit reading and now): still pinned
check('Cargo Boost Max: warp speed x1.2, warp range x1.621 (constants, no drone term)', () => [CB.mult.warp_speed, CB.mult.max_warp_distance].map(v => +v.toFixed(3)), [1.2, 1.621]);
check('  its hold multiplier = a fresh calculator run, above 1, on a monotone drone ladder' + RF, () => { const f = fresh('Armstrong IMP Tap', 'Cargo Boost Max', 'all'), L = ladder('Armstrong IMP Tap', 'Cargo Boost Max', 'cargo_capacity'); return [CB.mult.cargo_capacity, near9(CB.mult.cargo_capacity, f.cargo_capacity / f.__base.cargo_capacity), CB.mult.cargo_capacity > 1, ladderOk(...L), near9(CB.mod.cargo_capacity, L[2]), +(L[1] / f.__base.cargo_capacity).toFixed(3)]; }, [CB.mult.cargo_capacity, true, true, true, true, 1.754]);
check('Fast Freight Max: warp speed x1.6, warp range x1.755, warp fuel x0.712 (constants, no drone term)', () => [FF.mult.warp_speed, FF.mult.max_warp_distance, FF.mult.warp_fuel_consumption].map(v => +v.toFixed(3)), [1.6, 1.755, 0.712]);
check('  its hold multiplier = a fresh calculator run, above 1, on a monotone drone ladder' + RF, () => { const f = fresh('Armstrong IMP Tap', 'Fast Freight Max', 'all'), L = ladder('Armstrong IMP Tap', 'Fast Freight Max', 'cargo_capacity'); return [FF.mult.cargo_capacity, near9(FF.mult.cargo_capacity, f.cargo_capacity / f.__base.cargo_capacity), FF.mult.cargo_capacity > 1, ladderOk(...L), near9(FF.mod.cargo_capacity, L[2]), +(L[1] / f.__base.cargo_capacity).toFixed(3)]; }, [FF.mult.cargo_capacity, true, true, true, true, 1.385]);
check('Cargo Boost Max fits 4 Cargo Modules M-T5 and a Freight drone', () => [CB.fit.find(f => f.type === 'Cargo Module').n, CB.fit.find(f => f.type === 'Cargo Module').cls + '-' + CB.fit.find(f => f.type === 'Cargo Module').tier, !!CB.fit.find(f => f.type === 'Freight')], [4, 'M-T5', true]);
// the calculator's answer equals the Ship Explorer's own: the same class, same inputs, same stacking mode
// the same class on the flat row (Data/combat-data.js allShips), every stat key, paths [key] - the Ship Explorer's
// own reading of the same configuration
const direct = (() => { const c = new CalcClass({ multiplierStackingMode: 'linear' }); const spm = {}; LO.statKeys.forEach(k => { spm[k] = [k]; }); c.setData({ componentsById: LO.componentsById, componentAttributes: load('Data/ship-formulas-data.js').componentAttributes, classScalingFormulas: load('Data/ship-formulas-data.js').classScalingFormulas, tierScalingFormulas: load('Data/ship-formulas-data.js').tierScalingFormulas, statPathMap: spm, statKeys: LO.statKeys }); const row = load('Data/combat-data.js').allShips.find(s => s['Ship Name'] === 'Armstrong IMP Tap'); return c.calculateModifiedStats(row, D.ships.ships.find(s => s.name === 'Armstrong IMP Tap').configurations.find(x => x.name === 'Cargo Boost Max')).values; })();
check('loadout stats = a fresh ShipConfigCalculator run, every one of the flat stat keys', () => LO.statKeys.every(k => Math.abs((CB.mod[k] || 0) - (direct[k] || 0)) <= 1e-9 * Math.max(1, Math.abs(direct[k] || 0))), true);
check('the flat row and the hub\'s nested stats agree on the Tap\'s hold, tank, warp speed and mining rate', () => [CB.base.cargo_capacity, CB.base.fuel_capacity, CB.base.warp_speed, CB.base.asteroid_mining_rate], (s => [s.stats.capacities.cargoCapacity, s.stats.capacities.fuelCapacity, s.stats.travel.warpSpeed, s.stats.mining.asteroidMiningRate])(D.ships.ships.find(s => s.name === 'Armstrong IMP Tap')));
// travel maths by hand at 10 units for Cargo Boost Max
const tCB = Loadout.trip(CB.mod, 10, 'warp'), m = CB.mod;
const jH = Math.ceil(10 / m.max_warp_distance), flyH = jH * m.warp_spool_time + 10 / m.warp_speed + (jH - 1) * m.warp_cool_down, loadH2 = m.cargo_capacity / m.loading_rate;
check('Cargo Boost Max at 10 units: 1 jump (range 12.16)', () => [tCB.jumps, jH], [1, 1]);
check('  round trip = 2 x fly + 2 x load + cooldown', () => tCB.time, 2 * flyH + 2 * loadH2 + m.warp_cool_down, 1e-12);
// the round trip by hand on the FRESH calculator values (fCB), not on the deck's row: the deck's figure must equal it
const fCB = fresh('Armstrong IMP Tap', 'Cargo Boost Max', 'all'), fBASE = Object.assign({}, FLAT.find(s => s['Ship Name'] === 'Armstrong IMP Tap'));
const handTrip = (s, d) => { const j = Math.ceil(d / s.max_warp_distance - 1e-9), fly = j * s.warp_spool_time + d / s.warp_speed + (j - 1) * s.warp_cool_down, ld = s.cargo_capacity / s.loading_rate, time = 2 * fly + 2 * ld + s.warp_cool_down; return { time, perHour: s.cargo_capacity * 3600 / time, fuelPerUnit: (2 * s.warp_fuel_consumption * d + s.planet_exit_fuel) / s.cargo_capacity }; };
check('  cargo an hour = hold x 3600 / round trip, = the same sum on a fresh calculator run, above the bare Tap\'s' + RF, () => [near9(tCB.perHour, m.cargo_capacity * 3600 / tCB.time), near9(tCB.perHour, handTrip(fCB, 10).perHour), tCB.perHour > handTrip(fBASE, 10).perHour], [true, true, true]);
check('  fuel per unit = (2 x warp fuel x d + exit) / hold, = the same on a fresh calculator run, above 0' + RF, () => [near9(tCB.fuelPerUnit, (2 * m.warp_fuel_consumption * 10 + m.planet_exit_fuel) / m.cargo_capacity), near9(tCB.fuelPerUnit, handTrip(fCB, 10).fuelPerUnit), tCB.fuelPerUnit > 0], [true, true, true]);
check('  the fitted Tap hauls more than the bare Tap at 10 units; the ratio = the fresh run\'s' + RF, () => { const r = tCB.perHour / Loadout.trip(BASE.mod, 10, 'warp').perHour; return [r > 1, near9(r, handTrip(fCB, 10).perHour / handTrip(fBASE, 10).perHour)]; }, [true, true]);
// crossovers: direct scan of A - B on 3,000 points must find sign changes at the same places (within one step).
// 2026-11-19: the count (was 8) and the places (were warp-range multiples) move with the drone rule; what holds under
// any rule: the deck finds exactly the scan's sign changes, each winner matches the curves just past it, and the
// leaders alternate from the one at 0.5 units to the one at 60 units.
const xs = Loadout.crossovers(CB.mod, FF.mod, 'warp', 0.5, 60);
const flips = []; let pv = null; for (let i = 0; i <= 3000; i++) { const d = 0.5 * Math.pow(120, i / 3000); const v = Loadout.trip(CB.mod, d, "warp").perHour - Loadout.trip(FF.mod, d, "warp").perHour; if (pv != null && Math.sign(v) !== Math.sign(pv)) flips.push(d); pv = v; }
const leadAt = d => (handTrip(CB.mod, d).perHour - handTrip(FF.mod, d).perHour > 0 ? 'A' : 'B');
check('crossovers between 0.5 and 60 units: as many as the direct scan\'s sign changes (at least 1), each within 0.3 % of one' + RF, () => [xs.length === flips.length, xs.length >= 1, xs.every(x => flips.some(d => Math.abs(d - x.d) / x.d < 0.003))], [true, true, true]);
check('each crossover\'s winner leads on the hand-computed curves just past it (+0.5 %)' + RF, () => xs.map(x => x.winnerAfter === leadAt(x.d * 1.005)), xs.map(() => true));
check('the leaders alternate from the one at 0.5 units to the one at 60 units' + RF, () => [xs.every((x, i) => x.winnerAfter !== (i ? xs[i - 1].winnerAfter : leadAt(0.5))), (xs.length ? xs[xs.length - 1].winnerAfter : leadAt(0.5)) === leadAt(60)], [true, true]);
check('subwarp: no jumps, no crossover (Cargo Boost leads at every length)', () => [Loadout.trip(CB.mod, 10, 'subwarp').jumps, Loadout.crossovers(CB.mod, FF.mod, 'subwarp', 0.5, 60).length], [0, 0]);

// ---- 10. the other Loadouts sub-tabs (2026-10-05): mining cycle by hand, the combat formula run directly, the
//          configuration cost against the Recipe planner, fleet points against the export table
const MM = LO.stats('Armstrong IMP Tap', 'Mining Max');
const mm = Loadout.mine(MM.mod, 10, 'warp', 1), tMM = Loadout.trip(MM.mod, 10, 'warp');
// 2026-11-19: was "rate x1.2 + 3.758 additive (constant 27.54/s)" - 27.54 is the one-unit-per-port rung of the ladder
check('Mining Max: rate = a fresh calculator run, above the bare Tap\'s 19.192/s, on a monotone drone ladder' + RF, () => { const L = ladder('Armstrong IMP Tap', 'Mining Max', 'asteroid_mining_rate'); return [MM.mod.asteroid_mining_rate, near9(MM.mod.asteroid_mining_rate, L[2]), MM.mod.asteroid_mining_rate > BASE.mod.asteroid_mining_rate, ladderOk(...L), +L[1].toFixed(2)]; }, [MM.mod.asteroid_mining_rate, true, true, true, 27.54]);
check('  cycle = hold / rate + round trip; ore an hour = hold x 3600 / cycle', () => [mm.fill, mm.cycle, mm.perHour], [MM.mod.cargo_capacity / MM.mod.asteroid_mining_rate, MM.mod.cargo_capacity / MM.mod.asteroid_mining_rate + tMM.time, MM.mod.cargo_capacity * 3600 / (MM.mod.cargo_capacity / MM.mod.asteroid_mining_rate + tMM.time)]);
check('  richness 2 halves the fill and leaves the trip alone', () => [Loadout.mine(MM.mod, 10, 'warp', 2).fill * 2, Loadout.mine(MM.mod, 10, 'warp', 2).trip.time], [mm.fill, tMM.time]);
check('  food per unit = food rate x fill / hold', () => mm.foodPerUnit, MM.mod.asteroid_mining_food_rate * mm.fill / MM.mod.cargo_capacity, 1e-12);
// 2026-11-19: was "69.8 k vs 52.7 k an hour" (one unit per port); both readings put Mining Max ahead, and its rate is
// above Cargo Boost Max's (which fits no mining gear) under any rule
const handMine = (s, d) => { const t = handTrip(s, d), fill = s.cargo_capacity / s.asteroid_mining_rate; return s.cargo_capacity * 3600 / (fill + t.time); };
check('  Mining Max out-mines Cargo Boost Max at 10 units; both = the hand cycle on fresh calculator runs' + RF, () => { const cb = Loadout.mine(CB.mod, 10, 'warp', 1).perHour; return [mm.perHour > cb, MM.mod.asteroid_mining_rate > CB.mod.asteroid_mining_rate, near9(mm.perHour, handMine(fresh('Armstrong IMP Tap', 'Mining Max', 'all'), 10)), near9(cb, handMine(fCB, 10))]; }, [true, true, true, true]);
check('  a hull with no mining rate returns null', () => Loadout.mine(Object.assign({}, MM.mod, { asteroid_mining_rate: 0 }), 10, 'warp', 1), null);
// the combat formula run directly on the same rows, N=200, first strike alternating, must agree with the engine's share within 10 points
const KD = LO.stats('Armstrong IMP Tap', 'Kinetic Damage Max'), DEF = LO.stats('Armstrong IMP Tap', 'Default');
const fightSrc = load('Data/combat-data.js').combatFormula, fightFn = new Function('left', 'right', 'window', 'document', 'console', fightSrc.trim().replace(/^\(function\s*\(\)\s*\{/, '').replace(/\}\)\(\)\s*;?$/, ''));
const directFight = (a, b, n) => { let L = 0, R = 0; for (let i = 0; i < n; i++) { const t = fightFn(a, b, { combatResultsStyleAdded: true, combatFirstStriker: i % 2 ? 'right' : 'left' }, null, { log() { }, warn() { }, error() { } }).replace(/<[^>]+>/g, ' '); if (/LEFT WINS/.test(t)) L++; else if (/RIGHT WINS/.test(t)) R++; } return [L / n, R / n]; };
const fKD = LO.fight(KD.mod, DEF.mod, 200), dKD = directFight(KD.mod, DEF.mod, 200);
// 2026-11-19: the export's combat formula calls Math.random; one run of the suite read 0.995 (one bout of 200 lost), so
// "every bout" was a flake. A loadout that is not clearly stronger sits near 0.5 (the mirror match below)
check('Kinetic Damage Max beats the bare Tap in at least 98 % of bouts, engine and direct run alike', () => [fKD.pA >= 0.98, dKD[0] >= 0.98], [true, true]);
check('  rounds are parsed (mean > 0) and shares sum to 1', () => [fKD.meanRounds > 0, Math.abs(fKD.pA + fKD.pB + fKD.pDraw - 1) < 1e-9], [true, true]);
const fM = LO.fight(DEF.mod, DEF.mod, 400);
check('  mirror match: neither side above 65 % over 400 bouts (first strike alternates)', () => fM.pA < 0.65 && fM.pB < 0.65, true);
const fX = LO.fight(LO.stats('Pearce X4', 'Default').mod, LO.stats('Armstrong IMP', 'Default').mod, 100);
check('  an X4 does not beat a bare IMP', () => fX.pA < 0.1, true);
// cost: the configuration's recipes equal the Recipe planner's bill for the same items
const cCB = LO.cost(CB);
check('Cargo Boost Max costs 9 recipes, none unpriced (4 x Cargo M T5, 7 x M T5 components, 1 drone at T1)', () => [cCB.found, cCB.unpriced.length, cCB.recipes.find(r => r.name === 'Cargo M T5').qty, cCB.recipes.filter(r => r.assumed).length], [9, 0, 4, 1]);
const planBill = rc.plan(cCB.recipes.map(r => ({ id: r.id, qty: r.qty })));
check('  its raw bill = the Recipe planner\'s for the same recipes (units and kinds)', () => [Math.round(cCB.rawUnits), cCB.rawList.length], [Math.round(planBill.totals.rawUnits), planBill.totals.rawKinds]);
// 2026-11-19: was "Copper Ore (constant 137,672 units)"; the bill now prices 12 drone units, so the top raw is the
// Recipe planner's own top raw for the same recipes (name and units), and the list is sorted largest first
check('  top raw = the Recipe planner\'s top raw for the same recipes; the list runs largest first' + RF, () => [cCB.rawList[0].name, Math.round(cCB.rawList[0].qty), cCB.rawList.every((r, i) => !i || cCB.rawList[i - 1].qty >= r.qty)], [planBill.raws[0].name, Math.round(planBill.raws[0].qty), true]);
check('  the bare hull costs nothing', () => LO.cost(DEF).found, 0);
check('  Kinetic Damage Max: every component priced (weapons by name)', () => LO.cost(KD).unpriced.length, 0);
// scanning: one scan per cooldown
const SM = LO.stats('Armstrong IMP Tap', 'Scanning Max'), sc = Loadout.scan(SM.mod), sc0 = Loadout.scan(DEF.mod);
// 2026-11-19: on a fresh calculator run; SDU per token is SDU / cost only for a positive cost (the deck's own rule,
// Infinity otherwise) - the fitted Scanning Max cost is negative under every-unit stacking, see the PENDING item below
const fSM = fresh('Armstrong IMP Tap', 'Scanning Max', 'all');
check('Scanning Max: SDU an hour = SDU per scan x 3600 / cooldown; tokens an hour likewise; SDU per token = SDU / cost (cost > 0) - on a fresh calculator run' + RF, () => [sc.sduPerHour, sc.tokensPerHour, sc.sduPerToken].map(v => +v.toFixed(6)), [fSM.sduPerScan * 3600 / fSM.scan_cool_down, fSM.scan_cost * 3600 / fSM.scan_cool_down, fSM.scan_cost > 0 ? fSM.sduPerScan / fSM.scan_cost : Infinity].map(v => +v.toFixed(6)));
check('  the bare Tap: 193 SDU every 732 s = 949 an hour (constant)', () => [DEF.mod.sduPerScan, DEF.mod.scan_cool_down, Math.round(sc0.sduPerHour)], [193, 732, 949]);
// 2026-11-19: was "SDU an hour 1,606 (constant)" (one unit per port); now 1,193 with every unit (its cooldown grows too)
check('  Scanning Max raises SDU an hour and scan power above the bare Tap; SDU per scan on a monotone drone ladder' + RF, () => [sc.sduPerHour > sc0.sduPerHour, sc.power > sc0.power, ladderOk(...ladder('Armstrong IMP Tap', 'Scanning Max', 'sduPerScan')), near9(SM.mod.sduPerScan, fSM.sduPerScan)], [true, true, true, true]);
check('  no scanner -> null', () => Loadout.scan(Object.assign({}, DEF.mod, { scan_cool_down: 0 })), null);
// PENDING: with every listed drone unit stacked linearly, some fitted scan costs go NEGATIVE (impossible). Not a FAIL:
// the per-unit rule is unconfirmed and the calculator stays as is (lead's decision 2026-11-19). Every hull/config with a
// negative fitted cost is listed just above the PENDING line (pending-detail); the line itself carries the count and the worst three.
pending('scan cost stays >= 0 (per-unit drone stacking unconfirmed)', () => {
    const neg = []; let n = 0;
    LO.ships.forEach(s => LO.configsOf(s.name).forEach(c => { n++; const st = LO.stats(s.name, c); if (st.mod.scan_cost < 0) neg.push({ hull: s.name, cfg: c, def: st.base.scan_cost, fit: st.mod.scan_cost }); }));
    neg.sort((a, b) => a.fit - b.fit);
    neg.forEach(x => console.log(`   pending-detail  ${x.hull} / ${x.cfg}: default scan_cost ${x.def}, fitted ${+x.fit.toFixed(3)}`));
    return `NOT PINNED: values with every listed drone unit applied stay unpinned until the per-unit rule is confirmed (only the one-unit-per-port rung is pinned). ${neg.length} of ${n} hull configurations have a negative fitted scan_cost; worst three: ` + neg.slice(0, 3).map(x => `${x.hull} / ${x.cfg} (default ${x.def}, fitted ${+x.fit.toFixed(3)})`).join('; ');
});
// fleet points
const fp = load('Data/combat-data.js').fleetPoints.classes;
check('fleet points per class = the export table (1, 4, 9 ... 81)', () => [1, 2, 3, 4, 5, 6, 7, 9].map(c => LO.points.get(c).combat_points), [1, 4, 9, 16, 25, 36, 49, 81]);
check('  combat and capacity points agree in every class but Titan (81 combat / 128 capacity)', () => [fp.filter(c => c.combat_points !== c.capacity_points).map(c => c.token), fp.find(c => c.token === 'TTN').capacity_points], [['TTN'], 128]);
check('  a Tap is Medium = 16 points, an IMP Capital = 36', () => [CB.points, LO.stats('Armstrong IMP', 'Default').points], [16, 36]);
check('  Fleet Size ladder in the research nodes: start 9, tiers 4 .. 73 [derive FLEET_LADDER]', () => [(research.nodes.find(n => n.name === 'Starting Node') || {}).grants.fleet_size].concat([1, 2, 3, 4, 5, 6, 7, 8].map(t => research.nodes.find(n => n.name === `Fleet Size - Tier ${t}`).grants.fleet_size)), [9, 4, 13, 23, 33, 43, 52, 62, 73]);
// the grants are ADDITIVE: every tier's description names the running total ("raising cumulative capacity to 11"), so
// the cap the Fleet sub-tab shows is the cumulative sum, and each sum must match the number the description itself quotes
check('  the Fleet Size CAP is cumulative: 9, 13, 26 .. 312, and every tier\'s description quotes that running total [derive FLEET_CAPS, FLEET_QUOTED]',() => (() => {
    let run = research.nodes.find(n => n.name === 'Starting Node').grants.fleet_size; const caps = [run], quoted = [];
    for (const t of [1, 2, 3, 4, 5, 6, 7, 8]) { const n = research.nodes.find(x => x.name === `Fleet Size - Tier ${t}`); run += n.grants.fleet_size; caps.push(run); const m = /cumulative capacity to (?:the maximum of )?(\d+)/.exec(n.description || ''); quoted.push(m ? +m[1] : null); }
    return [caps, quoted];
})(), [[9, 13, 26, 49, 82, 125, 177, 239, 312], [13, 26, 49, 82, 125, 177, 239, 312]]);

// ---- 11. a node's benefit in words (2026-10-06): the export's sentence (code page repaired), each grant as a
//          sentence, the nodes it leads to - read against the raw export fields in JSON/research.json
const RAW = require(path.join(ROOT, 'JSON/research.json')).nodes, rawOf = name => RAW.find(n => n.name === name);
const B = name => research.benefit(research.byName.get(name));
// 2026-10-25 (FIX-SPEC A11): the grant sentence also names the running total
check('Fleet Size - Tier 1: fleet_size 4 reads as one sentence, with the cumulative cap [derive FLEET_LADDER, FLEET_CAPS]', () => [B('Fleet Size - Tier 1').grants.map(g => g.text), rawOf('Fleet Size - Tier 1').character_value_changes.fleet_size], [['Fleet cap +4 points (13 in total)'], 4]);
check('  its description is the export\'s own sentence', () => B('Fleet Size - Tier 1').text, rawOf('Fleet Size - Tier 1').description.trim());
check('  Medium Ships: max_ship_size Medium -> fly hulls up to Medium', () => B('Medium Ships').grants.map(g => g.text), ['Fly hulls up to Medium']);
check('  Medium Risk Traversal (the one MediumRiskZone grant on this export): the zone in words [derive MEDIUM_GRANTS]', () => B('Medium Risk Traversal').grants.map(g => g.text), ['Travel into medium-risk zones (faction-owned or neutral)']);
check('  Enemy Faction Traversal: enemy zones in words [derive ENEMY_GRANTS]', () => B('Enemy Faction Traversal').grants.map(g => g.text), ['Travel into enemy faction zones']);
// 2026-11-19: the export added warp_cooldown_modifier (Warp Cooldown 1-4) and hit_chance_modifier (the Targeting ladder);
// before the fix in deck-model.js grantText they printed as raw keys ("warp cooldown modifier: -0.05")
check('  Warp Cooldown 1 and Novice Targeting: the new grant keys read as sentences', () => [B('Warp Cooldown 1').grants.map(g => g.text), B('Novice Targeting').grants.map(g => g.text), rawOf('Warp Cooldown 1').character_value_changes.warp_cooldown_modifier, rawOf('Novice Targeting').character_value_changes.hit_chance_modifier], [['Warp cooldown -5 %'], ['Hit chance +1 %'], -0.05, 0.01]);
check('  Warp Lane Fee Reduction: a -0.25 modifier reads as -25 %', () => B('Warp Lane Fee Reduction').grants.map(g => g.text), ['Warp lane fees -25 %']);
const rmd = B('Rare Mineral Discoveries').grants[0], rmdRaw = rawOf('Rare Mineral Discoveries').character_value_changes.rare_mineral_discovery;
check('  Rare Mineral Discoveries: +5 % per level on the 31 resources the export lists, every one named from its cargo table', () => [rmd.text, rmd.list.length, rmd.list.includes('Abyssal Energy Crystals')], [`+5 % yield per level on ${Object.keys(rmdRaw).length} asteroid-mined resources`, Object.keys(rmdRaw).length, true]);
check('  Residential Expansion (Unlimited): +1 plot per level, not "up to 1"', () => B('Residential Expansion').grants.map(g => g.text), ['+1 residential (crafting-hab) plot per level']);
// 2026-10-25 (FIX-SPEC A11): the editor's "Phase 1.5a add - was C4-only" sentence is now dropped on display - the repair
// is checked on fixText, the drop on the shown text
// 2026-11-19: the subject moved from Fleet Concurrency - Tier 1 (clean on this export) to the first DRAWN node whose
// export text carries the damage, by rule [derive DESC_CP1252_DAMAGE: Claim Stakes - Tier 1; the other one is not drawn]
const dmg = research.nodes.find(n => /â€/.test((rawOf(n.baseName) || {}).description || ''));
check('  the first drawn node with code-page damage is Claim Stakes - Tier 1: the em dash is repaired on display and left in the data; the release note is not shown', () => [dmg && dmg.baseName, /â€/.test(ResearchModel.fixText(rawOf(dmg.baseName).description)), ResearchModel.fixText(rawOf(dmg.baseName).description).includes('Phase 1.5a add - was missing in editor'), B(dmg.name).text.includes('Phase'), B(dmg.name).text, /â€/.test(rawOf(dmg.baseName).description)], ['Claim Stakes - Tier 1', false, true, false, 'Tier-1 productive plot unlock.', true]);
check('  no description survives with code-page damage', () => research.nodes.filter(n => /â€|Â /.test(research.benefit(n).text)).length, 0);
check('  every grant key the export uses has a sentence (no raw-key fallback)', () => research.nodes.flatMap(n => research.benefit(n).grants).filter(g => g.raw).length, 0);
// 2026-11-19: 'Freelance Pilot' is gone; the node that opens the most is picked by rule [derive MOST_CHILDREN]
check('  Hull Integrity leads to Novice Hull Integrity; the Starting Node opens the most (156: 147 by prerequisite + 9 no-number nodes hung off it); a leaf opens none [derive HULL_INTEGRITY_CHILDREN, MOST_CHILDREN, ELITE_HULL_CHILDREN]', () => [B('Hull Integrity').leadsTo.map(c => c.name), research.nodes.slice().sort((a, b) => b.children.length - a.children.length || a.order - b.order)[0].baseName, B('Starting Node').leadsTo.length, B('Elite Hull Integrity').leadsTo.length], [['Novice Hull Integrity'], 'Starting Node', 156, 0]);
check('  leads-to is the inverse of prerequisites, over the whole tree', () => research.nodes.every(n => n.children.every(c => c.prereqs.includes(n) || c.primary === n)) && research.nodes.filter(n => n.prereqs.length).every(n => n.prereqs.every(p => p.children.includes(n))), true);
check('  Mining Gear - T1: no sentence and no grant in the export (the page says so)', () => [B('Mining Gear - T1').text, B('Mining Gear - T1').grants.length, rawOf('Mining Gear - T1').description], ['', 0, '']);

// ---- 12. hab schedule (2026-10-08): synthetic plans worked by hand, then the real plan - on 1 job it must equal
//          every craft in sequence, on unlimited jobs the Recipe planner's critical path - and every placed craft
//          re-checked against the pool rule and the lanes directly
const mk = defs => { const crafts = new Map(), steps = new Map(); defs.forEach(([name, n, each, outQ, ings]) => { crafts.set(name, n); steps.set(name, { name, each, outQ, ings: (ings || []).map(([nm, q]) => ({ name: nm, qty: q })) }); }); return { crafts, steps }; };
const chainPlan = mk([['A', 2, 100, 1], ['B', 2, 200, 1, [['A', 1]]], ['C', 1, 300, 1, [['B', 2]]]]);
const s1 = empire.schedule(chainPlan, { jobs: 1 }), s2 = empire.schedule(chainPlan, { jobs: 2 });
check('chain A x2 -> B x2 -> C x1 on 1 job: 900 s, the one lane busy throughout', () => [s1.makespan, s1.lanes.length, s1.lanes[0].util, s1.crafts], [900, 1, 1, 5]);
check('  the order on the lane: A A B B C', () => s1.jobs.map(j => j.name), ['A', 'A', 'B', 'B', 'C']);
check('  on 2 jobs: 600 s (A | A, then B | B, then C), lane 2 idle during the C', () => [s2.makespan, s2.lanes[0].busy, s2.lanes[1].busy], [600, 600, 300]);
check('  each B starts when an A is done (100 s), C when both B are (300 s)', () => s2.jobs.filter(j => j.name === 'B').map(j => j.start).concat(s2.jobs.find(j => j.name === 'C').start), [100, 100, 300]);
check('  critical path on 2 jobs: A -> B -> C, every wait an input', () => s2.path.map(p => p.name + ':' + p.kind), ['A:start', 'B:input', 'C:input']);
check('  on 1 job: A2, B1, B2 (500 s) each followed a lane wait, C (300 s) waited for the second B, A1 (100 s) opened', () => [s1.pathBy.lane, s1.pathBy.input, s1.pathBy.start], [500, 300, 100]);
check('  lower bounds: work / jobs = 450 s on 2 jobs, 900 on 1; the chain alone = 600 s', () => [s2.parallel, s1.parallel, s2.chain], [450, 900, 600]);
const flat = mk([['X', 3, 50, 1]]);
const s3 = empire.schedule(flat, { jobs: 2 });
check('3 X (50 s, no inputs) on 2 jobs: 100 s, lanes busy 100 + 50', () => [s3.makespan, s3.lanes[0].busy, s3.lanes[1].busy, s3.crafts], [100, 100, 50, 3]);
check('  on a 1x hab job and a 2x station: the station takes the first craft, 50 s in all (station 25 + 25, hab 50)', () => (s => [s.makespan, s.jobs[0].lane, s.lanes.map(l => l.jobs.length)])(empire.schedule(flat, { lanes: [{ label: 'Hab', speed: 1 }, { label: 'S', speed: 2 }] })), [50, 1, [1, 2]]);
const pool = mk([['M', 1, 10, 4], ['T', 4, 5, 1, [['M', 1]]]]);
const s4 = empire.schedule(pool, { jobs: 3 });
check('M x1 makes 4, T x4 take 1 each, 3 jobs: M alone first (2 lanes idle), 3 T at 10 s, the last at 15 s; 20 s in all', () => [s4.makespan, s4.jobs.map(j => j.start), s4.lanes.map(l => l.busy)], [20, [0, 10, 10, 10, 15], [20, 5, 5]]);
const s0 = empire.schedule({ crafts: new Map(), steps: new Map() }, { jobs: 3 });
check('an empty plan: 0 s, 0 crafts, 3 empty lanes, no path', () => [s0.makespan, s0.crafts, s0.lanes.length, s0.path.length, s0.parallel, s0.chain], [0, 0, 3, 0, 0, 0]);
check('an empty plan through expand(): the same', () => (s => [s.makespan, s.crafts])(empire.schedule(empire.expand([], new Set()), { jobs: 2 })), [0, 0]);
// batches (2026-10-24): over 20,000 crafts a job carries a batch of one kind - 400k crafts once overflowed the stack and
// one Ammo TTN T5 (236 million crafts) hung the page
const bigFlat = empire.schedule(mk([['X', 100000, 1, 1]]), { jobs: 1 });
check('100,000 X (1 s) on 1 job: batched, every craft placed, 100,000 s, at most 20,000 jobs', () => [bigFlat.batched, bigFlat.crafts, bigFlat.makespan, bigFlat.jobs.length <= 20000, bigFlat.complete], [true, 100000, 100000, true, true]);
const bigChain = empire.schedule(mk([['A', 600000, 10, 1], ['B', 300000, 20, 1, [['A', 2]]]]), { jobs: 4 });
check('  A x600k -> B x300k (2 A each) on 4 jobs: complete, 900k crafts, within 1 % of work / 4 = 3,000,000 s', () => [bigChain.complete, bigChain.crafts, Math.abs(bigChain.makespan / 3e6 - 1) < 0.01], [true, 900000, true]);
const ammo = rc.byId.get('ammo-ttn-t5'), AX = empire.expand([{ id: ammo.outputId, qty: 1 }], new Set());
const ammoT0 = Date.now(), A1 = empire.schedule(AX, { jobs: 1 }), ammoMs = Date.now() - ammoT0;
check('  the real Ammo TTN T5 x1 on 1 job: every craft placed, = every craft in sequence, under 5 s', () => [A1.complete, A1.crafts === AX.craftCount, Math.abs(A1.makespan / AX.sequential - 1) < 1e-9, ammoMs < 5000], [true, true, true, true]);
// the real plan (Power Regulation Module x100, nothing stopped at a processor)
const X = empire.expand(prmItems, new Set()), P1 = empire.schedule(X, { jobs: 1 }), P3 = empire.schedule(X, { lanes: [{ label: 'Hab T3', speed: 1 }, { label: 'S station', speed: 1.5 }, { label: 'S station', speed: 1.5 }] }), PN = empire.schedule(X, { jobs: X.craftCount });
check('PRM x100: expand keeps a step per craft kind, with its time, output and inputs', () => [X.steps.size === X.crafts.size, X.steps.get('Power Regulation Module').each, X.steps.get('Power Regulation Module').ings.length > 0], [true, prm.constructionTime, true]);
check('  on 1 job = every craft in sequence (1,200 crafts, 34,000 s)', () => [P1.makespan, P1.crafts, P1.lanes[0].util], [X.sequential, X.craftCount, 1]);
check('  on unlimited jobs = the Recipe planner\'s critical path (210 s)', () => [PN.makespan, rc.plan(prmItems).time.critical], [210, 210]);
check('  on a hab job + two S-station jobs (1 + 2 x 1.5 = 4 x): work / speed is 8,500 s, the schedule is not below it and places every craft', () => [Math.round(P3.parallel), P3.makespan >= P3.parallel - 1e-9, P3.crafts], [Math.round(X.sequential / 4), true, X.craftCount]);
// every placed craft re-checked directly: no overlap on a lane, the right duration, inputs in the pool at the start
const verify = S => {
    const bad = [];
    S.lanes.forEach(l => l.jobs.forEach((j, i) => { if (i && j.start < l.jobs[i - 1].end - 1e-9) bad.push('overlap ' + j.id); if (Math.abs(j.end - j.start - X.steps.get(j.name).each / l.speed) > 1e-9) bad.push('duration ' + j.id); }));
    S.jobs.forEach(j => X.steps.get(j.name).ings.forEach(i => { if (!X.steps.has(i.name)) return; const made = S.jobs.filter(q => q.name === i.name && q.end <= j.start + 1e-9).length * X.steps.get(i.name).outQ; const taken = S.jobs.filter(q => q.id <= j.id && X.steps.get(q.name).ings.some(z => z.name === i.name)).reduce((a, q) => a + X.steps.get(q.name).ings.find(z => z.name === i.name).qty, 0); if (made < taken - 1e-9) bad.push('input ' + j.id); }));
    const kinds = new Map(); S.jobs.forEach(j => kinds.set(j.name, (kinds.get(j.name) || 0) + 1)); X.crafts.forEach((n, name) => { if (kinds.get(name) !== n) bad.push('count ' + name); });
    return bad;
};
check('  every craft on the 3-lane schedule: no lane overlap, duration = each / speed, inputs in the pool, counts = the plan', () => verify(P3), []);
check('  the same on 1 job', () => verify(P1), []);
check('  the critical path ends at the last craft and starts at 0', () => [P3.path[P3.path.length - 1].end, P3.path[0].start, P3.path[0].kind], [P3.makespan, 0, 'start']);
check('  lane waits + input waits + the first craft = the whole path', () => Math.abs(P3.pathBy.lane + P3.pathBy.input + P3.pathBy.start - P3.path.reduce((a, p) => a + p.end - p.start, 0)) < 1e-6, true);
// the Hub Explorer's build as lanes
const HM = new window.HubModel(load('Data/crafting-hab-data.js'), D.recipes.recipes, D.resources.resources);
const HP = HM.plan([{ id: 'hab-t3', qty: 1 }, { id: 'hab-crafting-station-s', qty: 1 }, { id: 'hab-cargo-storage-t3', qty: 1 }]);
const LN = Empire.lanesFromHab(HP.rows);
check('EXPORT path (no chain table; the page loads one, see Test/crafting-hab-check.js section 6): T3 hab + S station + T3 storage: 5 lanes = the model\'s 5 jobs; speeds 1, 1.5 x3, 1', () => [LN.length, HP.jobs, LN.map(l => l.speed)], [5, 5, [1, 1.5, 1.5, 1.5, 1]]);
check('  no build: no lanes', () => Empire.lanesFromHab([]), []);

// ---- 13. audit fixes (2026-10-25, FIX-SPEC section A). Each check here FAILS on the code before the fix (values are
//          lazy so a missing method reads as a FAIL, not a crash); A1 on the old code takes minutes - see the hand-in.
// A2: a recipe's chain is ITS OWN ingredients, not the default recipe of its output name (318 names repeat)
const oph3 = rc.byId.get('oceanic-processing-hub-t3'), cl2 = rc.byId.get('component-crystal-lattice-2');
// 2026-11-19: no recipe variant's own chain needs other research than its name's default on this export [derive
// A2_SUBJECT = none], so the research half of A2 has no subject; the raw half (Crystal Lattice, next check) still has one
check('A2 Oceanic Processing Hub T3: needs no research on this export [derive CHAIN_oceanic-processing-hub-t3]; no variant\'s research differs from its name default\'s [derive A2_SUBJECT]', () => [Array.from(research.closure(research.chainGate(oph3))).map(n => n.name), rc.recipes.filter(r => r.ingredients && r.ingredients.length && rm.recipeByName.get(r.outputName) !== r && Array.from(research.closure(research.chainGate(r))).map(n => n.name).sort().join('|') !== Array.from(research.closure(research.chainGate(rm.recipeByName.get(r.outputName)))).map(n => n.name).sort().join('|') && r.outputType !== 'BUILDING').length], [[], 0]);
check('  all-faction Crystal Lattice T3 (Hydrogen + Rochinol): its raws, not the MUD-only Diamond variant\'s', () => research.gather(cl2, 'ustur', 'stake', se).rows.map(r => r.res.name).sort(), ['Hydrogen', 'Rochinol']);
check('  over all 5,280 recipes the chain walk = Empire.expand (crafted kinds and raw leaves)', () => rc.recipes.filter(r => { const x = empire.expand([{ id: r.outputId, qty: 1 }], new Set()), c = research.chainOf(r); return [...x.crafts.keys()].filter(n => n !== r.outputName).sort().join('|') !== c.crafted.map(q => q.outputName).sort().join('|') || [...x.leaves.keys()].filter(n => (rm.byName.get(n) || {}).category === 'raw').sort().join('|') !== [...c.raws.keys()].sort().join('|'); }).length, 0);
// A3: a raw as the goal is gathered, not crafted
const cuOre = rc.byId.get('copper-ore');
check('A3 Copper Ore as a goal: no crafting gate, and the raw itself is routed (a stake for USTUR)', () => [Array.from(research.chainGate(cuOre)), research.gather(cuOre, 'ustur', 'stake', se).rows.map(r => r.res.name + '/' + r.route)], [[], ['Copper Ore/stake']]);
// A4 / A9: capacity points against the cumulative Fleet Size cap; composition limits per fleet
const EP = new Empire(se, rc, D.ships.ships, load('Data/combat-data.js').fleetPoints);
const titan = EP.ships.find(s => s.size === 'Titan'), cap = EP.ships.find(s => s.size === 'Capital');
check('A4 a Titan counts 128 capacity points (combat 81), a Capital 36', () => [EP.capacityPoints(titan.name), EP.capacityPoints(cap.name)], [128, 36]);
check('  3 Capitals (108) need Fleet Size - Tier 5 (cap 125); 1 Titan (128) Tier 6 (177); 313 points: above the top cap [derive CAPITAL3_108_TIER, TITAN_128_TIER]', () => [research.fleetSizeFor(EP.fleetPoints([{ ship: cap.name, count: 3 }]).max).node.name, research.fleetSizeFor(EP.fleetPoints([{ ship: cap.name, count: 3 }]).max).cap, research.fleetSizeFor(EP.fleetPoints([{ ship: titan.name, count: 1 }]).max).node.name, research.fleetSizeFor(EP.fleetPoints([{ ship: titan.name, count: 1 }]).max).cap, (research.fleetSizeFor(313) || { node: { name: null } }).node.name], ['Fleet Size - Tier 5', 125, 'Fleet Size - Tier 6', 177, null]);
check('  the largest fleet sets the tier, the sum is reported; 2 Titans in one fleet break max_titans', () => (f => [f.max, f.sum, f.rows[0].warn.length > 0, f.rows[1].warn.length])(EP.fleetPoints([{ ship: titan.name, count: 2 }, { ship: cap.name, count: 1 }])), [256, 292, true, 0]);
// the tabs, loaded with no DOM (their prototypes only) - deck-store reads no localStorage in node
load('CommandDeck/deck-store.js'); load('CommandDeck/deck-research.js'); load('CommandDeck/deck-empire.js');
const RTab = Object.create(window.DeckResearchTab.prototype); RTab.m = research; RTab.ctx = { rc, se, ships: D.ships.ships };
// A5: an extractor goal includes the hubs a stake lays out for it
// 2026-11-19: 7 nodes / 2,450 ATLAS with the T3 central, storage, extraction hub and crew quarters' gates [derive
// A5_EXTRACTOR_T3]; the kit's hardness tag 156 has no node and is skipped [derive A5_ORPHANS]
check('A5 copper-ore-extractor-t3 goal: 7 nodes / 2,450 ATLAS with the hubs\' gates [derive A5_EXTRACTOR_T3]', () => (b => [b.todo, b.atlas])(research.bill(research.closure(RTab.makeGoal('building', 'copper-ore-extractor-t3').tags), new Set([research.start.id]))), [7, 2450]);
// round 1: a building no planet can feed still counts the hubs its tags name (a cultivation farm: its own gate lacks
// the hubs'; a processor's own gate already holds its tier's Structural Complexity: 11 -> 16 nodes)
// 2026-12-06 (chain placement rule, section P below): steel-processor-t3 was the subject of the "no planet feeds it"
// branch under the old every-input-a-deposit rule (Iron is no deposit). On chain it asks only for Carbon on the body
// (tags 8, 32, 308), so a planet now lays it out: its site moves from 'tags' to 'layout' and the processing hub's gate
// is still on its path. The farm keeps the 'tags' branch covered.
check('  steel-processor-t3 (chain: Carbon on the body) is laid out; magmaroot-farm-t3 (no planet feeds it): hubs from its tags; both paths hold the hub gates, the farm path is 7 nodes [derive STEEL_T3_HUB_NODE, FARM_T3_CLOSURE_SIZE]',() => { const g = RTab.makeGoal('building', 'steel-processor-t3'), f = RTab.makeGoal('building', 'magmaroot-farm-t3'); return [g.site, research.closure(g.tags).has(research.nodeOfTag.get(research.buildingGate('terrestrial-processing-hub-t3')[0])), f.site, research.closure(f.tags).size]; }, ['layout', true, 'tags', 7]);
// round 1: the Empire fleet note reads as sentences (a missing space once ran "128).That takes")
check('A4 Empire fleet note: "... 128). That takes Fleet Size - Tier 6 (a cap of 177)." [derive TITAN_128_TIER]', () => { const t = Object.assign(Object.create(window.DeckEmpireTab.prototype), { ctx: { research }, empire: EP, se, rc, stakes: [], fleets: [{ id: 'f1', ship: titan.name, count: 1 }] }); const h = t.researchHTML([], { sources: [] }).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); return [/\)\.\S/.test(h), /128\)\. That takes Fleet Size - Tier 6 \(a cap of 177\)\./.test(h)]; }, [false, true]);
// A10: search caps and says so, "t3" finds "tier 3", no starbase hulls, no doubled tier
check('A10 search "ammo": 14 shown of 46; "claim t3" finds the tier-3 stake; no Starbase pseudo-ship; no "T5 T5" label', () => { const s = RTab.search('ammo'); return [s.length, s.total, RTab.search('claim t3').map(x => x.label).includes('Claim Stake Tier 3'), RTab.search('starbase').length, RTab.index.filter(x => /T(\d+) T\1$/.test(x.label)).length]; }, [14, 46, true, 0, 0]);
check('  recipe labels: "Ammo L T5" stays, "Power Regulation Module" gets its tier', () => [window.DeckUI.recipeLabel(rc.recipes.find(r => r.outputName === 'Ammo L T5')), window.DeckUI.recipeLabel(prm)], ['Ammo L T5', 'Power Regulation Module T' + prm.outputTier]);
// round 1: only a suffix equal to the recipe's own tier is dropped - "Pearce T1" is a tier-5 hull recipe
check('  "Pearce T1" at tier 5: the chip name keeps "Pearce T1", the label is "Pearce T1 T5"', () => { const r = rc.recipes.find(x => x.outputName === 'Pearce T1' && x.outputTier === 5); return [window.DeckUI.recipeName(r), window.DeckUI.recipeLabel(r)]; }, ['Pearce T1', 'Pearce T1 T5']);
// A11 / A12: no editor notes or upgrade wording on display; the two doubled node names told apart
check('A11 no shown description carries an editor note or "Upgrades to Tier 5"', () => research.nodes.filter(n => /Phase \d|C4-only|universe\.json|TODO|Combat v2:|Upgrades to Tier 5/.test(research.benefit(n).text)).map(n => n.name), []);
// round 1: the combat notes keep their stat; the plot sentence fits the node kind
check('  the five Combat v2 nodes keep a stat sentence with no editor note', () => ['Fire Control', 'Targeting Optics', 'Minor Critical Multiplier', 'Major Critical Multiplier', 'Elite Critical Multiplier'].map(n => B(n).text), ['Raises hit chance; the export gives no magnitude yet.', 'Raises aim; the export gives no magnitude yet.'].concat(Array(3).fill('Raises the critical-hit multiplier; the export gives no magnitude yet.')));
check('  plot nodes: Claim Stakes (renamed "Claim Stakes & Cultivation Claims - Tier 2" [derive STAKE_T2_NODE]), Crafting Habs and Commercial Plot each read in their own words', () => ['Claim Stakes & Cultivation Claims - Tier 2', 'Crafting Habs - Tier 1', 'Commercial Plot - T1'].map(n => B(n).text), ['Unlocks tier size of plots a player is able to own. Lets you own claim stakes of this tier; a stake is bought at its tier and never upgraded.', 'Unlocks tier size of plots a player is able to own. Lets you own crafting habs of this tier.', 'Unlocks tier size of plots a player is able to own. Base tier is free for all but not productive.']);
check('A12 every drawn node has its own name; the bare name still resolves', () => [new Set(research.nodes.map(n => n.name)).size, research.byName.get('Enemy Faction Scanning') === research.byName.get('Enemy Faction Scanning (after Contested Space Scanning)')], [research.nodes.length, true]);
// A1: the schedule axis has a few ticks however long the plan runs (a 30-day cap drew 3,181 labels, 447 MB, 116 s)
check('A1 Ammo TTN T5 x1000: schedule + HTML under 2 s; axis lines (grid + end) at most 14', () => {
    const items = [{ id: 'ammo-ttn-t5', qty: 1000 }], x = empire.expand(items, new Set()), t0 = Date.now();
    const html = window.DeckEmpireTab.prototype.scheduleHTML.call({}, items, { expansion: x }, empire.schedule(x, { jobs: 1 }), { lanes: [], label: '' }), ms = Date.now() - t0, lines = (html.match(/class="grid( end)?"/g) || []).length;
    console.log(`      (A1: ${ms} ms, ${lines} axis lines, ${html.length} bytes)`);
    return [ms < 2000, lines <= 14];
}, [true, true]);
// A7: a belt's failed layout still has the fields a stake card reads
check('A7 a belt layout: not ok, and hubs / crew fields present', () => (L => [L.ok, Array.isArray(L.hubs), L.ncq, L.crewNeed])(se.layout(se.planets.find(p => p.cat === 3), 2, {}, [])), [false, true, 0, 0]);

// ---- 14. the Empire map (2026-10-26): galaxy distances and the operations ledger, re-derived here from the raw
//          mapData and the export's flat stat row, without Galaxy or Loadout
const { Galaxy } = window.CommandDeck;
const GX = new Galaxy(D.planets), MAP = D.planets.mapData;
const rawSb = MAP.filter(s => s.starbase && +s.starbase.tier > 0);
check('M1 galaxy: every system, every starbase (tier > 0), and the three CSS by faction', () => [GX.systems.length, GX.starbases.length, ['ustur', 'mud', 'oni'].map(f => GX.css(f) && GX.css(f).name)], [MAP.length, rawSb.length, ['Eternity', 'Serene', 'Neuno']]);
const hyp = (a, b) => Math.hypot(a.coordinates[0] - b.coordinates[0], a.coordinates[1] - b.coordinates[1]);
const lone = MAP.find(s => !(s.starbase && +s.starbase.tier > 0) && (s.planets || []).length);
const lonely = rawSb.map(s => ({ s, d: hyp(lone, s) })).sort((a, b) => a.d - b.d || a.s.name.localeCompare(b.s.name))[0];
check('M2 nearest starbase to a system without one = a brute-force scan of mapData; a starbase system is its own (0 AU)', () => { const n = GX.nearestStarbase(lone.key), m = GX.nearestStarbase(rawSb[0].key); return [n.sys.key, Math.abs(n.d - lonely.d) < 1e-12, m.sys.key, m.d]; }, [lonely.s.key, true, rawSb[0].key, 0]);
// a Tap pair mining Copper Ore on a copper body in a system with no starbase, dropping off at the nearest one
const TAPROW = load('Data/combat-data.js').allShips.find(r => r['Ship Name'] === 'Armstrong IMP Tap');
const cyc = (st, d, rich) => {                       // closed form: fill, then warp there and back (spool per jump, cooldown between jumps and once at the end), load twice
    const jumps = d > 0 ? Math.ceil(d / st.max_warp_distance - 1e-9) : 0, fly = jumps * st.warp_spool_time + d / st.warp_speed + Math.max(0, jumps - 1) * st.warp_cool_down;
    const trip = 2 * fly + 2 * st.cargo_capacity / st.loading_rate + (jumps ? st.warp_cool_down : 0), fill = rich ? st.cargo_capacity / (st.asteroid_mining_rate * rich) : 0;
    return { jumps, trip, fill, cycle: fill + trip, fuel: 2 * st.warp_fuel_consumption * d + st.planet_exit_fuel };
};
const cuBody = se.planets.filter(p => p.deposits.has('copper-ore') && !(GX.byKey.get(p.sysKey).sb > 0)).sort((a, b) => a.key.localeCompare(b.key))[0];
const cuDrop = GX.nearestStarbase(cuBody.sysKey), cuRich = cuBody.deposits.get('copper-ore').richness;
const dDrop = hyp(MAP.find(s => s.key === cuBody.sysKey), MAP.find(s => s.key === cuDrop.sys.key));
const statsFn = n => (LO.stats(n, null) || {}).mod;
const OPS = empire.ops([{ id: 's1', key: cu.key, tier: 5, alloc: { 'copper-ore': 7 }, procs: [] }],
    [{ id: 'm1', task: 'mine', ship: 'Armstrong IMP Tap', count: 2, raw: 'Copper Ore', body: cuBody.key, richness: cuRich, dest: cuDrop.sys.key },
     { id: 'h1', task: 'haul', ship: 'Armstrong IMP Tap', count: 1, from: 's1', dest: GX.css('ustur').key },
     { id: 'q1', task: 'supply', ship: 'Armstrong IMP Tap', count: 1, from: 's1', dest: GX.nearestStarbase(cu.sysKey).sys.key }],
    { richness: false, galaxy: GX, stats: statsFn });
const m1 = OPS.fleets.find(f => f.id === 'm1'), C1 = cyc(TAPROW, dDrop, cuRich);
console.log(`      (M3: ${cuBody.name} x${cuRich} -> ${cuDrop.sys.name}, ${dDrop.toFixed(3)} AU, ${C1.jumps} jumps, cycle ${C1.cycle.toFixed(1)} s)`);
check('M3 2 Taps mining with a drop-off: delivered / h = 2 x hold x 3600 / cycle (closed form from the flat stat row)', () => m1.perHour, 2 * TAPROW.cargo_capacity * 3600 / C1.cycle, 1e-9);
check('  fuel / h = 2 x (2 x warp fuel x d + planet exit) x 3600 / cycle; food / h = 2 x food rate x fill x 3600 / cycle', () => [m1.fuel, m1.food], [2 * C1.fuel * 3600 / C1.cycle, 2 * TAPROW.asteroid_mining_food_rate * C1.fill * 3600 / C1.cycle], 1e-9);
check('  the distance is the straight line between the two systems', () => m1.d, dDrop, 1e-12);
const covM = empire.coverage(prmItems, [], [{ id: 'm1', task: 'mine', ship: 'Armstrong IMP Tap', count: 2, raw: 'Copper Ore', body: cuBody.key, richness: cuRich, dest: cuDrop.sys.key }, { id: 'h1', task: 'haul', ship: 'Armstrong IMP Tap', raw: 'Copper Ore', count: 9 }], { richness: false, fleetPerSec: f => { const r = OPS.fleets.find(x => x.id === f.id); return r && r.dest ? r.perHour / 3600 : null; } });
check('M4 coverage takes the delivered rate for a fleet with a drop-off, and a hauler supplies nothing', () => covM.rows.find(r => r.name === 'Copper Ore').perHour, m1.perHour, 1e-12);
check('  without the hook a mining fleet keeps its rate at the body (2 x 19.192 x richness x 3600)', () => empire.coverage(prmItems, [], [{ id: 'x', ship: 'Armstrong IMP Tap', count: 2, raw: 'Copper Ore', richness: cuRich }], {}).rows.find(r => r.name === 'Copper Ore').perHour, 2 * 19.192 * cuRich * 3600, 1e-9);
// the T5 copper stake (7 extractors + the hub's copper; on the chain since 2026-12-07: capped copper CU7, storage and fuel
// from the chain rows - the export-era audit said 34.02 / s, storage 207,500, fuel 114.44 / s)
const S1 = OPS.stakes[0], h1 = OPS.fleets.find(f => f.id === 'h1'), q1 = OPS.fleets.find(f => f.id === 'q1');
const CH = cyc(TAPROW, hyp(MAP.find(s => s.key === cu.sysKey), MAP.find(s => s.key === GX.css('ustur').key)), 0);
check('M5 the stake makes at least its capped copper x 3600 / h, stores the chain rows\' storage and burns ceil(capped raw / 500) / 1,024 fuel / s', () => [S1.out >= cuPs(CU7) * 3600 - 1e-9, S1.storage, S1.fuel], [true, compose(cu, 5, 7, 'Ore Breaker - Copper Ore').storage, Number(CU7.fuel) / 1024 * 3600]);
check('  a Tap hauling it to Eternity can move hold x 3600 / round trip', () => h1.cap, TAPROW.cargo_capacity * 3600 / CH.trip, 1e-9);
check('  it flies only for what is there: moves min(capacity, made)', () => h1.perHour, Math.min(h1.cap, S1.out), 1e-12);
check('  and burns (2 x warp fuel x d + exit) / hold for every unit it moves', () => h1.fuel, Math.min(h1.cap, S1.out) * CH.fuel / TAPROW.cargo_capacity, 1e-9);
check('  backlog = made - capacity (0 here), never full', () => [S1.backlog, S1.fullIn === Infinity], [Math.max(0, S1.out - h1.cap), S1.out <= h1.cap]);
// R4 supply (2026-10-26): the stake's base needs its own fuel + its haulers' fuel (+ miners dropping off in its system)
const baseMiners = OPS.fleets.filter(f => f.task === 'mine' && f.dest && f.dest.key === cu.sysKey);
check('  R4 supply: the base needs stake fuel + hauler fuel (+ miners that drop off in its system), no Repair Kit', () => [S1.r4.need.Fuel, S1.r4.need.Food, S1.r4.need.Ammunition, S1.r4.need['Repair Kit']].map(v => Math.round(v * 1e6) / 1e6), [S1.fuel + h1.fuel + baseMiners.reduce((a, f) => a + f.fuel, 0), baseMiners.reduce((a, f) => a + f.food, 0), baseMiners.reduce((a, f) => a + f.ammo, 0), 0].map(v => Math.round(v * 1e6) / 1e6));
check('  and the run brings all of it when its capacity is larger; the gaps are 0', () => [q1.cap >= S1.r4.total, Math.abs(q1.perHour - S1.r4.total) < 1e-9, S1.r4.gap, S1.fuelGap < 1e-9], [true, true, 0, true]);   // fuelGap: 3.6e-12 of float residue at the chain's small burn (2026-12-07)
// a mining pair dropping off IN the stake's system makes the stake its base: food (and fuel) join the need, and a run
// too small for it brings every basic in the same share
check('  a miner based at the stake adds its fuel and food; a short run brings each basic in the same share', () => {
    const o = empire.ops([{ id: 's1', key: cu.key, tier: 5, alloc: { 'copper-ore': 7 }, procs: [] }],
        [{ id: 'm', task: 'mine', ship: 'Armstrong IMP', count: 3, raw: 'Copper Ore', body: cu.key, richness: 1, dest: cu.sysKey },
         { id: 'q', task: 'supply', ship: 'Armstrong IMP Tip', count: 1, from: 's1', dest: GX.css('ustur').key }], { richness: false, galaxy: GX, stats: statsFn });
    const s = o.stakes[0], m = o.fleets[0], q = o.fleets[1], need = s.r4.need, b = s.r4.brought;
    const ratios = ['Fuel', 'Food'].map(k => b[k] / need[k]);
    return [Math.abs(need.Fuel - (s.fuel + m.fuel)) < 1e-6, Math.abs(need.Food - m.food) < 1e-6, m.base === s, q.cap < s.r4.total, Math.abs(ratios[0] - ratios[1]) < 1e-12, Math.abs(ratios[0] - q.cap / s.r4.total) < 1e-12, Math.abs(s.r4.gap - (s.r4.total - q.cap)) < 1e-6];
}, [true, true, true, true, true, true, true]);
// (a T1 stake with one extractor: at the 1 s tick the T5 stake out-makes both haulers, and nothing would be shared)
check('  two haulers on one stake share its output by capacity (Tap + Tip: each busy the same share)', () => { const o = empire.ops([{ id: 's1', key: cu.key, tier: 1, alloc: { 'copper-ore': 1 }, procs: [] }], [{ id: 'a', task: 'haul', ship: 'Armstrong IMP Tap', count: 1, from: 's1', dest: GX.css('ustur').key }, { id: 'b', task: 'haul', ship: 'Armstrong IMP Tip', count: 1, from: 's1', dest: GX.css('ustur').key }], { richness: false, galaxy: GX, stats: statsFn }); const [a, b] = o.fleets; return [Math.abs(a.busy - b.busy) < 1e-12, Math.abs(a.perHour + b.perHour - o.stakes[0].out) < 1e-6, Math.abs(a.perHour / b.perHour - a.cap / b.cap) < 1e-9, o.stakes[0].out > 0 && o.stakes[0].out < a.cap + b.cap]; }, [true, true, true, true]);
const FUEL = OPS.ledger.get('Fuel');
check('M6 the ledger burns the stake\'s fuel plus every fleet\'s road fuel', () => FUEL.burned, S1.fuel + m1.fuel + h1.fuel + q1.fuel, 1e-12);
check('  and makes the copper the stake (extractors + hub, capped, per second x 3600) and the miners make', () => OPS.ledger.get('Copper Ore').made, cuPs(CU7) * 3600 + m1.perHour, 1e-9);
check('  a haul or supply run with no stake, or a drop-off off the map, moves nothing and burns nothing', () => (o => [o.fleets[0].perHour, o.fleets[0].fuel, o.fleets[1].perHour, o.fleets[1].dest])(empire.ops([], [{ id: 'a', task: 'haul', ship: 'Armstrong IMP Tap', from: 'nope', dest: GX.css('ustur').key }, { id: 'b', task: 'mine', ship: 'Armstrong IMP Tap', raw: 'Copper Ore', body: cuBody.key, richness: 1, dest: 'not-a-system' }], { galaxy: GX, stats: statsFn })), [0, 0, 19.192 * 3600, null]);
load('CommandDeck/deck-map.js');
// at the 1 s tick one Tap cannot keep up with the T5 stake: the backlog is the stake minus the Tap, and storage fills
check('M7 one Tap does not keep up (backlog = made - capacity > 0, storage fills, the Tap is busy all the time)', () => [S1.backlog > 0, Math.abs(S1.backlog - (S1.out - h1.cap)) < 1e-6, isFinite(S1.fullIn), h1.busy], [true, true, true, 1]);
check('  the ledger page: copper is no shortfall, fuel is, and the stake says how many more Taps keep up', () => {
    const o1 = empire.ops([{ id: 's1', key: cu.key, tier: 5, alloc: { 'copper-ore': 7 }, procs: [] }], [{ id: 'h1', task: 'haul', ship: 'Armstrong IMP Tap', count: 1, from: 's1', dest: GX.css('ustur').key }], { richness: false, galaxy: GX, stats: statsFn });
    const h = window.DeckEmpireMap.prototype.ledgerHTML.call({}, o1, empire.coverage([], [], [], {})).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const more = Math.ceil(o1.stakes[0].backlog / o1.fleets[0].cap - 1e-9);
    console.log(`      (M7: backlog ${Math.round(o1.stakes[0].backlog)} / h, ${more} more Taps)`);
    return [/Copper Ore\s*:/.test(h), /Fuel\s*: [\d,.]+ \/ h burned, none made/.test(h), new RegExp(`${more} more IMP Tap on that run would keep up`).test(h)];
}, [false, true, true]);

// ---- R. the Research side panel answers in words (2026-10-27): each sentence re-derived from the model here, every
//    ranking sentence probed with a tie, the clicked node renders above the goal
const rtxt = h => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').replace(/ ([.,:;)])/g, '$1').trim();
const rtab = (goal, owned, sel, m) => {
    const t = Object.assign(Object.create(window.DeckResearchTab.prototype), { m: m || research, ctx: RTab.ctx, folds: {}, sel: sel || null, side: { innerHTML: '' }, goal: null });
    t.owned = new Set([research.start.id].concat(owned || []));
    if (goal) t.goal = t.makeGoal(goal[0], goal[1]);
    t.tags = research.ownedTags(t.owned); t.path = t.pathSet(); return t;
};
// 2026-11-19: Framework T1 needs no crafting research on this export; the goal subject is the section-4 rule's recipe,
// Mining Rig TTN T5, gathered by USTUR with stakes (the store's defaults) [derive S_USTUR_GATHER, S_USTUR_ALL_LEVELS/XP]
const fw = SUBJ;
check('R1 Mining Rig TTN T5 goal: the headline is the bill (13 nodes, 4,550 ATLAS); the longest grind is the XP argmax, Crafting 40 (21,506 XP); also Mining 1 and Pilot 5', () => {
    const t = rtab(['recipe', fw.outputId]), b = research.bill(t.path, t.owned), h = rtxt(t.goalHTML());
    let arg = null; for (const k in b.xp) if (b.levels[k] > 0 && b.xp[k] != null && (arg === null || b.xp[k] > b.xp[arg])) arg = k;
    const also = (/The longest grind is Crafting to level 40: 21,506 XP; the path also needs (.*?)\./.exec(h) || [])[1] || '';
    return [b.todo, b.atlas, arg, b.levels[arg], b.xp[arg], new RegExp(`${window.DeckUI.recipeLabel(fw)}: ${b.todo} nodes to research, ${b.atlas.toLocaleString('en-US')} ATLAS, ${Object.values(b.points).reduce((a, v) => a + v, 0)} track points\\.`).test(h), also.split(/, | and /).sort()];
}, [13, 4550, 'Crafting', 40, 21506, true, ['Mining 1', 'Pilot 5']]);
check('  "Research now" names exactly the path nodes whose prerequisites are held, and how many of the todo', () => {
    const t = rtab(['recipe', fw.outputId]), h = rtxt(t.goalHTML());
    const open = Array.from(t.path).filter(n => n.hasData && !t.owned.has(n.id) && n.reqTags.every(x => t.tags.has(x)));
    const said = (/Research now: (.*?) \((\d+) of (\d+) open; levels not checked\)/.exec(h) || []);
    // the sentence lists at most 4 names, then "and N more" (2026-11-19: this goal has more than 4 open nodes)
    return [!!said[1] && open.filter(n => said[1].includes(n.name)).length === Math.min(4, open.length) && (open.length <= 4 || said[1].endsWith(`and ${open.length - 4} more`)), +said[2] === open.length, +said[3]];
}, [true, true, 13]);
// 2026-11-19 fix: a goal whose path holds a node whose prerequisite tag no drawn node carries (Mining Gear - T1) says so
// instead of "a prerequisite has no numbers in the export". FAILS on deck-research.js before the fix. Owner rule (same
// day): the words claim only what the page knows - no "no node grants", no "cannot", no tag number, no export/release.
const OVERCLAIM = /no node|grants|cannot|#\d|export|release/i;
check('  goal Mining Gear - T1: "Nothing on the path is open yet: Mining Gear - T1 has a prerequisite that is not in the current data."; no over-claim words', () => {
    const h = rtxt(rtab(['node', research.byName.get('Mining Gear - T1').id]).goalHTML()), line = (h.match(/Nothing on the path is open yet:[^.]*\./) || [''])[0];
    return [/Nothing on the path is open yet: Mining Gear - T1 has a prerequisite that is not in the current data\./.test(h), /has no numbers in the export/.test(h), OVERCLAIM.test(line)];
}, [true, false, false]);
// and a path with open nodes AND such a node says part of the path has a prerequisite not in the current data. No single
// node goal on this data has both (that node's own prerequisites are cut), so the probe is a goal whose path is the union
// of Mining Gear - T1 and Ore Breaker (open); the section-4 subject's path has no such node and never says it
check('  a path with open nodes and such a node: "Part of this path has a prerequisite that is not in the current data: Mining Gear - T1."; the subject\'s path: no such line', () => {
    const t = rtab(['node', research.byName.get('Mining Gear - T1').id]);
    t.path = new Set([...research.closureOfNode(research.byName.get('Mining Gear - T1')), ...research.closureOfNode(research.byName.get('Ore Breaker'))]);
    const h = rtxt(t.goalHTML()), line = (h.match(/Part of this path[^.]*\./) || [''])[0];
    return [/Research now: [^.]*Ore Breaker/.test(h), /Part of this path has a prerequisite that is not in the current data: Mining Gear - T1\./.test(h), OVERCLAIM.test(line), /Part of this path|cannot be finished/.test(rtxt(rtab(['recipe', fw.outputId]).goalHTML()))];
}, [true, true, false, false]);
check('  stakes: "Gathering the raws adds 7 nodes (2,450 ATLAS); crafting alone is 6 nodes" [derive S_USTUR_GATHER]; in hand: no gathering line, no raws fold', () => {
    const S = window.DeckStore.s, was = S.gather, a = rtxt(rtab(['recipe', fw.outputId]).goalHTML());
    S.gather = 'hand'; let b; try { b = rtab(['recipe', fw.outputId]).goalHTML(); } finally { S.gather = was; }
    return [/Gathering the raws adds 7 nodes \(2,450 ATLAS\); crafting alone is 6 nodes\./.test(a), /Gathering/.test(rtxt(b)), /data-fold="rraws"/.test(b), /crafting research only/.test(b)];
}, [true, false, false, true]);
const fakeBill = xp => Object.assign(Object.create(research), { bill: () => ({ rows: [], todo: 2, levels: { Mining: 3, Crafting: 3 }, xp, points: {}, tokens: {}, atlas: 5 }) });
check('  tie: two tracks at equal XP "tie as the longest grind", never a winner; unequal XP names the larger', () => {
    const tie = rtxt(rtab(['stake', 3], null, null, fakeBill({ Mining: 100, Crafting: 100 })).goalHTML()), one = rtxt(rtab(['stake', 3], null, null, fakeBill({ Mining: 90, Crafting: 100 })).goalHTML());
    return [/Mining to level 3 and Crafting to level 3 tie as the longest grind: 100 XP each\./.test(tie), /The longest grind is/.test(tie), /The longest grind is Crafting to level 3: 100 XP; the path also needs Mining 3\./.test(one)];
}, [true, false, true]);
// review 2026-10-27: level 1 is 1 XP on every track and Council Rank 1 XP a level - never "the longest grind"
// 2026-11-19: copper-ore-extractor-t3 now needs Building 8 (839 XP) - a real grind [derive A5_LEVELS, A5_XP]; the
// "none is a grind" sentence is probed with a bill of level-1 and Council Rank levels only
check('  copper-ore-extractor-t3: the longest grind is Building 8 (839 XP); a bill of Mining 1 + Council Rank 1: no "longest grind", says none is a grind; Capital hull: no Council grind', () => {
    const a = rtxt(rtab(['building', 'copper-ore-extractor-t3']).goalHTML()), cap = D.ships.ships.find(s => s.sizeTier === 'Capital' || /Capital/.test(s.sizeTier));
    const ones = rtxt(rtab(['stake', 3], null, null, Object.assign(Object.create(research), { bill: () => ({ rows: [], todo: 2, levels: { Mining: 1, CouncilRank: 1 }, xp: { Mining: 1, CouncilRank: 1 }, points: {}, tokens: {}, atlas: 5 }) })).goalHTML());
    const c = cap ? rtxt(rtab(['ship', cap.name]).goalHTML()) : 'no capital hull';
    return [/The longest grind is Building to level 8: 839 XP/.test(a), /longest grind/.test(ones), /none of them is a grind/.test(ones), /Council Rank to level \d+: \d+ XP/.test(c), /longest grind/.test(rtxt(rtab(['recipe', fw.outputId]).goalHTML()))];
}, [true, false, true, false, true]);
check('  a goal node with no numbers says so, offers no "Mark the whole path", blames no prerequisite', () => {
    const blank = research.nodes.find(n => !n.hasData), h = rtab(['node', blank.id]).goalHTML(), t = rtxt(h);
    return [/the export names this node but gives it no numbers yet/.test(t), /data-act="own-path"/.test(h), /a prerequisite has no numbers/.test(t)];
}, [true, false, false]);
const openNow = owned => research.nodes.filter(n => n.hasData && !owned.has(n.id) && n.reqTags.every(x => research.ownedTags(owned).has(x)));
// 2026-11-19: with only the Starting Node, 162 nodes are open and Utility Ship Components completes the most recipes
// (263) [derive OPEN_AT_START, OPEN_TOP3] - the lead is now "starts the most", not "None of the N open nodes"
check('R2 nothing marked: N open nodes counted here; the lead names Utility Ship Components, 263 recipes [derive OPEN_AT_START, OPEN_TOP3]', () => {
    const t = rtab(), n = openNow(t.owned).length, h = rtxt(t.nextHTML(false));
    return [n, /Utility Ship Components starts the most recipes the moment you research it: 263\./.test(h), /0 nodes marked researched · \d+ of [\d,]+ recipes startable/.test(h)];
}, [162, true, true]);
check('  the Mining Rig TTN T5 path held but Titan Crafting: the lead names the node that completes the most recipes, with its count', () => {
    const cc = research.byName.get('Titan Crafting'), t0 = rtab(['recipe', fw.outputId]), held = Array.from(t0.path).filter(n => n !== cc).map(n => n.id);
    const t = rtab(null, held), h = rtxt(t.nextHTML(false)), tags = research.ownedTags(t.owned);
    const best = openNow(t.owned).map(n => [n, research.completes(n, tags)]).sort((a, b) => b[1] - a[1]), top = best[0][1], tied = best.filter(x => x[1] === top);
    return [top > 0, tied.length === 1 ? h.includes(`${tied[0][0].name} starts the most recipes the moment you research it: ${top.toLocaleString('en-US')}.`) : / tie: each starts /.test(h)];
}, [true, true]);
check('  tie: two open nodes completing the same count "tie", one alone "starts the most"', () => {
    const fake = (names, k) => Object.assign(Object.create(research), { completes: n => (names.includes(n.name) ? k : 0) });
    // 2026-11-19: Freelance Miner / Crafter are gone; the probes are the first two open nodes [derive OPEN_FIRST_TWO]
    const tie = rtxt(rtab(null, null, null, fake(['Daily Check-In', 'Respawn Timer Reduction'], 5)).nextHTML(false)), one = rtxt(rtab(null, null, null, fake(['Daily Check-In'], 5)).nextHTML(false));
    return [/(Daily Check-In and Respawn Timer Reduction|Respawn Timer Reduction and Daily Check-In) tie: each starts 5 recipes the moment you research it\./.test(tie), /starts the most/.test(tie), /Daily Check-In starts the most recipes the moment you research it: 5\./.test(one)];
}, [true, false, true]);
check('  none completes a recipe: equal gate counts "are each a gate of", one alone "is a gate of the most"', () => {
    const fake = names => Object.assign(Object.create(research), { completes: () => 0, unlocks: n => Object.assign(research.unlocks(n), { recipes: names.includes(n.name) ? 7 : 0 }) });
    const tie = rtxt(rtab(null, null, null, fake(['Daily Check-In', 'Respawn Timer Reduction'])).nextHTML(false)), one = rtxt(rtab(null, null, null, fake(['Daily Check-In'])).nextHTML(false));
    return [/(Daily Check-In and Respawn Timer Reduction|Respawn Timer Reduction and Daily Check-In) are each a gate of 7 recipes\./.test(tie), /gate of the most/.test(tie), /No open node starts a recipe on its own yet\. Daily Check-In is a gate of the most: 7 recipes\./.test(one)];
}, [true, false, true]);
check('R3 node cards: open says what it costs, locked names each missing prerequisite, the Starting Node is researched', () => {
    // 2026-11-19: Mining Gear - T1 needs tag 80, which no node grants; the locked probe is now the first locked node
    // whose missing prerequisites all have a node (the unresolvable case has its own check below)
    const t = rtab(), mg = research.nodes.find(n => n.hasData && !t.owned.has(n.id) && !research.available(n, t.tags) && n.reqTags.every(x => research.nodeOfTag.has(x))), miss = mg.reqTags.filter(x => !t.tags.has(x)).map(x => research.nodeOfTag.get(x).name);
    const lk = rtxt(t.nodeHTML(mg));
    // 2026-11-19: the open card probe is the first open Mining node with a price [derive OPEN_FIRST_MINING]
    return [rtxt(t.nodeHTML(research.byName.get('Mining Drill & Laser Types'))).includes('Open now: it costs 350 ATLAS and 1 Mining track point; needs Mining level 1.'), miss.length > 0 && miss.every(n => new RegExp(`Locked: research [^.]*${n.replace(/[-&]/g, '\\$&')}[^.]* first\\.`).test(lk)), rtxt(t.nodeHTML(research.start)).includes('Researched.')];
}, [true, true, true]);
// 2026-11-19: 27 drawn nodes need a prerequisite tag that no node grants [derive ORPHAN_REQ_NODES] - Mining Gear - T1
// needs tag 80. Its card must not tell the player to "research a prerequisite first" (there is none to research): it
// says the prerequisite is not in the current data - and, owner rule, shows no tag number, never "no node grants",
// "cannot" or "export". FAILS on the card before the 2026-11-19 fix and on the predecessor's wording.
check('  a node whose prerequisite tag no drawn node carries (Mining Gear - T1): "Locked: its prerequisite is not in the current data", never "research a prerequisite first", no over-claim words', () => {
    const t = rtab(), mg = research.byName.get('Mining Gear - T1'), h = rtxt(t.nodeHTML(mg)), line = (h.match(/Locked:[^.]*\./) || [''])[0];
    return [research.nodes.filter(n => n.reqTags.some(x => !research.nodeOfTag.has(x))).length, /research a prerequisite first/.test(h), /Locked: its prerequisite is not in the current data\./.test(h), OVERCLAIM.test(line)];
}, [27, false, true, false]);
check('  side order: the clicked node above the goal, "research next" folded; nothing chosen: the intro and an open panel', () => {
    const a = rtab(['recipe', fw.outputId], null, research.byName.get('Mining Drill & Laser Types').id); a.renderSide();
    const b = rtab(); b.renderSide(); const s = a.side.innerHTML;
    return [s.indexOf('cd-node') > -1 && s.indexOf('cd-node') < s.indexOf('cd-goal'), /data-fold="rnext"/.test(s), /cd-intro/.test(b.side.innerHTML), /data-fold="rnext"/.test(b.side.innerHTML)];
}, [true, true, true, false]);

// 2026-11-20: Empire goal rows - removing ONE row must not drop every plan entry with that id (a pinned and an unpinned
// entry can share an id). The real click handler (bind) runs against a fake root and a stubbed store; the remove button
// carries its row index (data-goal-i). FAILS on the old line, which filtered by id and so removed both rows.
check('E1 Empire: removing one of two goal rows with the same id removes only that row (the button carries data-goal-i)', () => {
    const PF = rc.recipes.find(r => r.outputId !== fw.outputId).outputId, St = window.DeckStore, was = { read: St.read, write: St.write }; let plan = [{ id: fw.outputId, qty: 1 }, { id: fw.outputId, qty: 3, pin: true }, { id: PF, qty: 2 }]; // pf: a different recipe
    St.read = (k, d) => (k === 'recipeExplorer.plan.v1' ? JSON.parse(JSON.stringify(plan)) : d); St.write = (k, v) => { if (k === 'recipeExplorer.plan.v1') plan = v; };
    try {
        let click = null; const root = { addEventListener: (t, fn) => { if (t === 'click') click = fn; } };
        const t = Object.assign(Object.create(window.DeckEmpireTab.prototype), { root, rc, render() {} }); t.bind();
        const btn = (id, i) => ({ dataset: { goalRemove: id, goalI: String(i) } }), ev = b => ({ target: { closest: sel => (sel === '[data-goal-remove]' ? b : null) } });
        click(ev(btn(fw.outputId, 1)));          // the pinned duplicate (row 1)
        const after1 = plan.map(x => x.id + ':' + x.qty + (x.pin ? 'p' : ''));
        click(ev(btn(fw.outputId, 0)));          // then the other one (row 0 of what is left)
        const after2 = plan.map(x => x.id);
        const html = require('fs').readFileSync(path.join(ROOT, 'CommandDeck/deck-empire.js'), 'utf8').includes('data-goal-remove="$' + '{esc(it.id)}" data-goal-i="$' + '{gi}"');
        return [after1.join('|') === fw.outputId + ':1|' + PF + ':2', after2.join('|') === PF, html];
    } finally { St.read = was.read; St.write = was.write; }
}, [true, true, true]);

// ---- P. processors stand where the chain puts them (2026-12-06). A processor's runtime tags (c4_runtime.required_tags,
//          equal to the on-chain table: Test/stake-chain-parity-check.js) name at most one cargo the body must hold (an id
//          of 300 or more), or none: then it stands on any planet and its inputs are hauled in. The old rule asked for
//          EVERY input as a deposit of the planet, so Connection Assembly stood nowhere. P1, P5, P7, P8 and P9 FAIL on
//          the old deck-model.js (see the hand-in); P8 also proves itself against the old bill walk in-line.
{
    const isProc = b => (b.addedTags || []).includes('processor') && b.resourceRate;
    const PROCS = se.bl.filter(isProc), T1 = PROCS.filter(b => b.tier === 1), STK = se.planets.filter(p => p.stakeable);
    const cargoOf = b => (b.c4_runtime.required_tags || []).filter(t => t >= 300);
    const ca = se.by.get('connection-assembly-processor-t1'), gold = se.by.get('component-gold-processor-t1');
    const ratio = b => { const out = se.outputs(b)[0][1]; return se.inputs(b).map(([k, v]) => [k, -v / out]); };
    const tryV = f => { try { return f(); } catch (e) { return null; } };   // shared values: a throw (old code) leaves null, so each check FAILS instead of the suite crashing
    check('P0 the export\'s chain tags: 158 Tier 1 processors, 86 name one cargo, 72 none, none names two (lead\'s chain-table count, 2026-12-06)',
        () => [T1.length, T1.filter(b => cargoOf(b).length === 1).length, T1.filter(b => !cargoOf(b).length).length, PROCS.filter(b => cargoOf(b).length > 1).length], [158, 86, 72, 0]);
    check('  positive control: Connection Assembly T1 tags [8, 30] name no cargo; Conductive Alloy T1 [8, 30, 311] names Copper Ore (311) and makes Gold',
        () => [ca.c4_runtime.required_tags.slice().sort((a, b) => a - b), se.placeNeeds(ca), gold.c4_runtime.required_tags.slice().sort((a, b) => a - b), se.cargoRes.get(311), se.placeNeeds(gold), se.outputs(gold).map(([k]) => k)],
        // CHANGED fix round 1 (2026-12-06, R2/B2): the output key was the export's merged id 'gold' (named Conductive
        // Alloy); the model now keys the chain's Gold (cargo 1104) apart as 'chain-gold' - see the B2 checks below
        [[8, 30], [], [8, 30, 311], 'copper-ore', ['copper-ore'], ['chain-gold']]);
    check('  every cargo tag on all 790 processors maps to a resource, and that resource is one of the processor\'s own inputs',
        () => [PROCS.length, PROCS.filter(b => cargoOf(b).some(t => !se.cargoRes.has(t))).length, PROCS.filter(b => cargoOf(b).some(t => !se.inputs(b).some(([k]) => k === se.cargoRes.get(t)))).length], [790, 0, 0]);
    check('P1 Connection Assembly T1 (no cargo named) stands on every stakeable planet [old rule: on none]',
        () => [STK.filter(p => se.usable(ca, p, 1)).length === STK.length, STK.length > 0], [true, true]);
    check('P2 Conductive Alloy T1 stands exactly on the stakeable planets holding Copper Ore (and on no other)',
        () => { const on = STK.filter(p => se.usable(gold, p, 1)).map(p => p.key).sort(), cu = STK.filter(p => p.deposits.has('copper-ore')).map(p => p.key).sort(); return [on.length > 0, js(on) === js(cu), STK.some(p => !p.deposits.has('copper-ore') && se.usable(gold, p, 1))]; }, [true, true, false]);
    // CHANGED in fix round 1 (2026-12-06, FIXLIST R1/B1): task 8 exempted processors with chain tags from the faction
    // tags; that was a mistake - the owner decided on 2026-12-04 that faction tags still gate (a row's research may carry
    // a faction lock). One reading changes: SEVERAL faction tags = a planet of ANY of them (Signal Modulator, "oni" +
    // "ustur", stood nowhere when all were required). The two task-8 checks pinned the exemption ("0 placeable nowhere"
    // kept, it still holds; "a mud-tagged Connection Assembly copy stands everywhere" is now the opposite) and are rewritten.
    const facs = b => Array.from(new Set(STK.filter(p => se.usable(b, p, 1)).map(p => p.faction))).sort();
    check('  every Tier 1 processor stands on some stakeable planet (0 placeable nowhere: Signal Modulator stands on its cargo\'s USTUR bodies under the any-of reading)',
        () => T1.filter(b => !STK.some(p => se.usable(b, p, 1))).map(b => b.id), []);
    // Signal Modulator's cargo (Viscovite Crystals) is on USTUR bodies only on this export, so a copy with no cargo tag
    // shows the any-of reading on ONI bodies too, and none on MUD
    check('B1 Signal Modulator T1 ("oni" + "ustur"): on every stakeable body holding its cargo (all USTUR here); a copy naming no cargo stands on ONI and USTUR bodies and on no MUD body',
        () => { const sm = se.by.get('signal-modulator-processor-t1'), need = se.placeNeeds(sm), on = STK.filter(p => se.usable(sm, p, 1)), allow = STK.filter(p => need.every(k => p.deposits.has(k)) && ['oni', 'ustur'].includes(p.faction)); const free = Object.assign({}, sm, { id: 'synthetic-sm', c4_runtime: Object.assign({}, sm.c4_runtime, { required_tags: sm.c4_runtime.required_tags.filter(t => t < 300) }) }); return [(sm.requiredTags || []).filter(t => ['oni', 'mud', 'ustur'].includes(t)).sort(), need, on.length > 0, js(on.map(p => p.key)) === js(allow.map(p => p.key)), facs(free), STK.filter(p => p.faction === 'oni').every(p => se.usable(free, p, 1))]; },
        [['oni', 'ustur'], ['viscovite-crystals'], true, true, ['oni', 'ustur'], true]);
    check('B1 one-faction processors stand only on their faction\'s bodies: Palladium Conductor T1 ("ustur", no cargo) on every USTUR body and nothing else; Resonium Processor T1 ("mud"); a "mud"-tagged Connection Assembly copy on MUD bodies only',
        () => { const pc = se.by.get('palladium-conductor-processor-t1'), rs = se.by.get('resonium-processor-t1'), mud = Object.assign({}, ca, { id: 'synthetic-mud', requiredTags: ca.requiredTags.concat('mud') }); return [facs(pc), STK.filter(p => p.faction === 'ustur').every(p => se.usable(pc, p, 1)), facs(rs), facs(mud), STK.filter(p => p.faction === 'mud').every(p => se.usable(mud, p, 1))]; },
        [['ustur'], true, ['mud'], ['mud'], true]);
    // (frostcore bryophyte grows on MUD bodies only, so its real "mud" tag cannot show the rule: a copy of the Copper Ore
    // extractor tagged "oni" must leave the non-ONI Copper Ore bodies the untagged one stands on)
    check('  positive control: an extractor with a faction tag still obeys it (frostcore-bryophyte-extractor-t1 "mud": MUD bodies; Copper Ore extractor T1 + "oni": ONI bodies only, the untagged one also stands elsewhere)',
        () => { const x = se.by.get('frostcore-bryophyte-extractor-t1'), on = se.planets.filter(p => se.usable(x, p, 1)), cu = se.by.get('copper-ore-extractor-t1'), oni = Object.assign({}, cu, { id: 'synthetic-oni', requiredTags: (cu.requiredTags || []).concat('oni') }), facs = b => Array.from(new Set(STK.filter(p => se.usable(b, p, 1)).map(p => p.faction))).sort(); return [on.length > 0, Array.from(new Set(on.map(p => p.faction))), (cu.requiredTags || []).some(t => ['oni', 'mud', 'ustur'].includes(t)), facs(cu).length > 1, facs(oni)]; },
        [true, ['mud'], false, true, ['oni']]);
    // no processor on this export names a cargo tag the model cannot map, so a synthetic one: it must stand NOWHERE
    // (fail closed), while the same row with Copper Ore's tag stands where Conductive Alloy does
    check('  a processor naming a cargo tag no extractor maps (999, synthetic) stands on no planet; with tag 311 it stands where Copper Ore is',
        () => { const mk = t => Object.assign({}, ca, { id: 'synthetic-' + t, c4_runtime: Object.assign({}, ca.c4_runtime, { required_tags: [8, 30, t] }) }); const a = mk(999), b = mk(311); return [se.placeNeeds(a), STK.filter(p => se.usable(a, p, 1)).length, STK.filter(p => se.usable(b, p, 1)).length === STK.filter(p => p.deposits.has('copper-ore')).length]; },
        [null, 0, true]);
    // P5: placed on a planet without Copper Ore, so nothing it takes is made on the stake: fed in full, every input hauled
    const noCu = STK.find(p => !p.deposits.has('copper-ore') && se.usable(ca, p, 1));
    const pCA = tryV(() => se.production(noCu, 1, {}, [ca.id], { richness: false }));
    // fix round 1 (2026-12-06): `fed` now means the share of the processor's input units the stake itself makes (it no
    // longer limits the output), so with nothing made on the stake it is 0 - this check pinned 1 under the old meaning
    check('P5 Connection Assembly T1 alone on a planet without Copper Ore: laid out, fed 0 (no input made on the stake), makes its full rate, hauls each input at its rate (modelled at full supply)',
        () => [pCA.layout.ok, pCA.layout.processors, pCA.procs[0].fed, pCA.made.get('connection-assembly') === se.outputs(ca)[0][1], js(Array.from(pCA.hauled.entries()).sort()) === js(se.inputs(ca).map(([k, v]) => [k, -v]).sort()), pCA.net.get('connection-assembly') === se.outputs(ca)[0][1]],
        [true, 1, 0, true, true, true]);
    // P6: partly made on the stake - Steel T1 (Carbon on the body, Iron hauled), one Carbon extractor. CHANGED in fix
    // round 1 (2026-12-06, FIXLIST A1): the old rule ran the processor at the fraction its own Carbon allowed and hauled
    // Iron at that fraction, so an extractor could CUT output (reviewer p2.js: 43 of 155 one-input processors). Now it
    // runs at full supply: the Carbon the stake makes is taken first, the Carbon shortfall and all the Iron are hauled.
    // Expected values re-derived here from the building rows
    const steel = se.by.get('steel-processor-t1'), cIn = -steel.resourceRate.carbon, fIn = -steel.resourceRate.iron;
    const cPl = STK.find(p => p.deposits.has('carbon') && se.usable(steel, p, 1) && se.extractorFor(p, 'carbon', 1));
    const pSt = tryV(() => se.production(cPl, 1, { carbon: 1 }, [steel.id], { richness: false }));
    check('P6 Steel T1 with one Carbon extractor: runs at its full rate, takes the Carbon the stake makes (extractor + hub), hauls the Carbon shortfall and all the Iron; fed = own share of input units',
        () => { const c = (pSt.extracted.get('carbon') || 0) + (pSt.passive.get('carbon') || 0), row = pSt.procs[0], cf = row.from.find(x => x.id === 'carbon'); return [se.placeNeeds(steel), c < cIn, near(pSt.made.get(se.outputs(steel)[0][0]), se.outputs(steel)[0][1]), near(pSt.hauled.get('iron'), fIn), near(pSt.hauled.get('carbon'), cIn - c), near(cf.own, c), cf.hauled, near(row.fed, c / (cIn + fIn))]; },
        [['carbon'], true, true, true, true, true, true, true]);
    // P7: two processors on one stake, the first feeding the second (no planet holds both Carbon and Iron Ore, so the
    // pair is searched: consumer C, feeder F whose output C takes, both standing on one planet with F's raws extracted
    // there and the layout fitting). C is placed FIRST: F must still run first, and F's output is not hauled
    const pair = tryV(() => {
        const ids = T1.slice().sort((a, b) => a.id.localeCompare(b.id));
        for (const C of ids) for (const F of ids) {
            const fo = se.outputs(F)[0][0];
            if (F === C || !se.inputs(C).some(([k]) => k === fo)) continue;
            for (const p of STK) {
                if (!se.usable(C, p, 1) || !se.usable(F, p, 1) || !se.inputs(F).every(([k]) => se.extractorFor(p, k, 1))) continue;
                const alloc = Object.fromEntries(se.inputs(F).map(([k]) => [k, 2])), pr = se.production(p, 1, alloc, [C.id, F.id], { richness: false });
                if (pr.layout.ok && pr.layout.processors === 2) return { C, F, fo, p, pr };
            }
        }
        return null;
    });
    check('P7 a consumer placed before its feeder on one stake: the feeder runs first, its output feeds the consumer and is not hauled; the consumer\'s other inputs are',
        () => { const { C, F, fo, pr } = pair, rc2 = pr.procs[1]; return [pr.procs.map(r => r.b.id).join('>') === F.id + '>' + C.id, pr.hauled.has(fo), rc2.from.find(x => x.id === fo).hauled, rc2.fed > 0, near(rc2.from.find(x => x.id === fo).used, pr.made.get(fo) - (pr.net.get(fo) || 0)), se.inputs(C).filter(([k]) => k !== fo && !(se.placeNeeds(C) || []).includes(k)).every(([k]) => pr.hauled.has(k))]; },
        [true, false, false, true, true, true]);
    // P8: the bill. A plan whose recipe takes Connection Assembly, with that stake: the bill stops at Connection Assembly
    // (the stake makes it) and bills what the stake hauls in for it, expanded like any other good
    const user = rc.recipes.find(r => (r.ingredients || []).some(i => i.name === 'Connection Assembly'));
    const items = [{ id: user.outputId, qty: 10 }], stakeCA = [{ id: 'sCA', key: noCu ? noCu.key : 'none', tier: 1, alloc: {}, procs: [ca.id] }];
    const covCA = tryV(() => empire.coverage(items, stakeCA, [], { richness: false })), cov0 = tryV(() => empire.coverage(items, [], [], { richness: false }));
    const caRec = rm.recipeByName.get('Connection Assembly'), recRatio = caRec.ingredients.map(i => [slugOf(i.name), i.quantity / (caRec.outputQuantity || 1)]).sort();
    const leavesBut = x => Array.from(x.expansion.leaves.entries()).filter(([n]) => n !== 'Connection Assembly').sort();
    check('P8 the bill stops at Connection Assembly and bills its hauled inputs per unit made (Utility Conduit, Gas Stabilizer, Copper at the processor\'s own ratio)',
        () => [covCA.stop.has('Connection Assembly'), covCA.rows.find(r => r.name === 'Connection Assembly').perHour > 0, js((covCA.haul.get('Connection Assembly') || []).map(h => [slugOf(h.name), h.perUnit]).sort()) === js(ratio(ca).sort())], [true, true, true]);
    check('  ... and as the processor takes what the recipe takes per unit here, every other bill line equals the bill with no stake; the old walk (no haul) drops lines - this check sees it',
        () => [js(ratio(ca).sort()) === js(recRatio), js(leavesBut(covCA)) === js(leavesBut(cov0)), leavesBut({ expansion: empire.expand(items, covCA.stop) }).length < leavesBut(cov0).length], [true, true, true]);
    // P9: the Empire map's ledger books the hauled inputs as burned by that stake
    const opsCA = tryV(() => empire.ops(stakeCA, [], { richness: false })), perHour = 3600;
    check('P9 the ledger books each hauled input of the stake as burned an hour (rate per second x 3600)',
        () => se.inputs(ca).map(([k, v]) => { const r = opsCA.rows.find(x => x.name === se.resName(k)); return r ? near(r.burned, -v * perHour) && r.by.some(b => /hauled in for its processors/.test(b.who)) : false; }), [true, true, true]);
    // P10: the stake card offers the processor and says what it hauls in (the real stakeCard on a prototype)
    check('P10 the Empire stake card offers Connection Assembly on that planet and, placed, says "hauled in, modelled at full supply"',
        () => { const t = Object.assign(Object.create(window.DeckEmpireTab.prototype), { se, empire, rc, cov: covCA, intermediates: new Set(['Connection Assembly']), zoneBadge: () => '' }); const off = t.stakeCard({ id: 's0', key: noCu.key, tier: 1, alloc: {}, procs: [] }, null), on = t.stakeCard(stakeCA[0], covCA.sources[0]); return [off.includes(`data-proc="s0|${ca.id}"`), /hauled in, modelled at full supply/.test(on), /Utility Conduit/.test(on)]; }, [true, true, true]);

    // ---- fix round 1 (2026-12-06, FIXLIST-r1 DECK-A). Each of P11-P15 FAILS on the deck-model.js before this round.
    // P11 (A1): a placed processor runs at full supply, so making more of an input never lowers its output. Sweep: every
    // one-input processor of every tier, on the first stakeable planet (by key) where it stands and its input can be
    // extracted; add ONE extractor of the input. `short` counts the cases where that extractor makes less than the
    // processor takes - the condition under which the old rule cut the output (reviewer p2.js found 43).
    const sweep = tryV(() => {
        const r = { n: 0, short: 0, cut: [], haulOff: [] }, byKey = STK.slice().sort((a, b) => a.key.localeCompare(b.key));
        PROCS.filter(b => se.inputs(b).length === 1).sort((a, b) => a.id.localeCompare(b.id)).forEach(b => {
            const raw = se.inputs(b)[0][0], need = -se.inputs(b)[0][1], o = se.outputs(b)[0][0];
            const p = byKey.find(q => se.usable(b, q, b.tier) && se.extractorFor(q, raw, b.tier)); if (!p) return;
            const a0 = se.production(p, b.tier, {}, [b.id], { richness: false }), a1 = se.production(p, b.tier, { [raw]: 1 }, [b.id], { richness: false });
            if (!a0.layout.ok || !a1.layout.ok || a1.extracted.get(raw) == null) return;
            r.n++;
            const own = (a1.extracted.get(raw) || 0) + (a1.passive.get(raw) || 0);
            if (own < need) r.short++;
            if ((a1.made.get(o) || 0) < (a0.made.get(o) || 0) - 1e-12) r.cut.push(b.id);
            if (!near(a1.hauled.get(raw) || 0, Math.max(0, need - own))) r.haulOff.push(b.id);
        });
        return r;
    });
    check('P11 every one-input processor (all tiers) with one extractor of its input added: output never lower; hauled = need - min(need, made); the sweep holds cases where the extractor makes less than the need',
        () => [sweep.n > 150, sweep.short > 20, sweep.cut, sweep.haulOff], [true, true, [], []]);
    // P12 (A1): the page's own refill() (Auto-fill extractors) on the hafnium-alloy plan with the Aluminum processor on
    // Clearwater: it places Aluminum Ore extractors (the condition) and Aluminum must not drop (old rule: 1 -> 0.1 / tick)
    const al = se.by.get('aluminum-processor-t1'), clw = STK.find(p => p.name === 'Clearwater');
    const r12 = tryV(() => {
        const s = { id: 's', key: clw.key, tier: 1, alloc: {}, procs: [al.id] }, cov = empire.coverage([{ id: 'hafnium-alloy', qty: 100 }], [s], [], { richness: false });
        const before = se.production(clw, 1, s.alloc, s.procs, { richness: false }).made.get('aluminum');
        window.DeckEmpireTab.prototype.refill.call(Object.assign(Object.create(window.DeckEmpireTab.prototype), { se, cov }), s);
        return { before, after: se.production(clw, 1, s.alloc, s.procs, { richness: false }).made.get('aluminum'), alloc: s.alloc };
    });
    check('P12 refill() on the hafnium-alloy plan with the Aluminum processor T1 on Clearwater places Aluminum Ore extractors and Aluminum per tick does not go down',
        () => [r12.before, (r12.alloc['aluminum-ore'] || 0) > 0, r12.after >= r12.before], [se.outputs(al)[0][1], true, true]);
    // P13 (A2): chained processors on one stake - Silver T1 (Silver Ore hauled) feeds Advanced Sensor Grid T1. Plan
    // diagnostic-suite x10. Silver Ore must be on the bill, and per hauled good the bill's rate (hauled per unit x what the
    // stake puts out an hour) must equal the ledger's "hauled in" burn for the stake
    const silv = se.by.get('silver-processor-t1'), asg = se.by.get('advanced-sensor-grid-processor-t1');
    const chP = STK.slice().sort((a, b) => a.key.localeCompare(b.key)).find(p => se.usable(silv, p, 1) && se.usable(asg, p, 1) && se.production(p, 1, {}, [asg.id, silv.id], { richness: false }).layout.processors === 2);
    const chS = [{ id: 'sCh', key: chP ? chP.key : 'none', tier: 1, alloc: {}, procs: [asg.id, silv.id] }];
    const covCh = tryV(() => empire.coverage([{ id: 'diagnostic-suite', qty: 10 }], chS, [], { richness: false })), opsCh = tryV(() => empire.ops(chS, [], { richness: false }));
    check('P13 Silver T1 feeding Advanced Sensor Grid T1 on one stake, plan Diagnostic Suite x10: Silver Ore is a bill line (as many as the Advanced Sensor Grid units billed), and bill and ledger agree on every hauled good',
        () => {
            const leaves = covCh.expansion.leaves, perHourOut = new Map(), billRate = new Map();
            covCh.sources[0].supply.forEach((v, n) => perHourOut.set(n, v));
            covCh.haul.forEach((list, g) => list.forEach(h => billRate.set(h.name, (billRate.get(h.name) || 0) + h.perUnit * (perHourOut.get(g) || 0))));
            const ledger = new Map(); opsCh.rows.forEach(r => r.by.forEach(b => { if (/hauled in for its processors/.test(b.who)) ledger.set(r.name, (ledger.get(r.name) || 0) + b.v); }));
            const names = Array.from(new Set([...billRate.keys(), ...ledger.keys()])).sort();
            return [!!chP, leaves.get('Silver Ore') === leaves.get('Advanced Sensor Grid'), leaves.get('Silver Ore') > 0, names.includes('Silver Ore'), names.filter(n => !near(billRate.get(n) || 0, ledger.get(n) || 0))];
        }, [true, true, true, true, []]);
    // P14 (A3): the plan's GOAL is the processor's output - Cargo Container x1 with the Cargo Container processor T1 placed.
    // The bill stops at it, credits the stake's output to it, and bills the stake's inputs (1 Tin + 1 Insulation Material
    // + 1 Nitrogen per unit) expanded like any good. Expected = Cargo Container 1 + the plain bill of those three
    const ccB = se.by.get('cargo-container-processor-t1'), ccRec = rc.recipes.find(r => r.outputName === 'Cargo Container');
    // (a planet holding none of its inputs: the hub's passive trickle would otherwise supply part of the Nitrogen)
    const ccP = STK.slice().sort((a, b) => a.key.localeCompare(b.key)).find(p => se.usable(ccB, p, 1) && se.inputs(ccB).every(([k]) => !p.deposits.has(k)) && se.production(p, 1, {}, [ccB.id], { richness: false }).layout.ok);
    const ccS = [{ id: 'sCC', key: ccP.key, tier: 1, alloc: {}, procs: [ccB.id] }];
    const covCC = tryV(() => empire.coverage([{ id: ccRec.outputId, qty: 1 }], ccS, [], { richness: false }));
    const ccWant = (() => { const m = new Map([['Cargo Container', 1]]); se.inputs(ccB).forEach(([k, v]) => { const n = se.resName(k), r = rc.recipes.find(x => x.outputName === n); const l = r ? empire.expand([{ id: r.outputId, qty: -v }], new Set()).leaves : new Map([[n, -v]]); l.forEach((q, x) => m.set(x, (m.get(x) || 0) + q)); }); return js(Array.from(m.entries()).sort()); })();
    check('P14 goal Cargo Container x1 with its processor placed: the bill is Cargo Container 1 + the bill of 1 Tin, 1 Insulation Material, 1 Nitrogen; Cargo Container is not crafted and its row is supplied (1 a second = 3,600 / h)',
        () => [js(Array.from(covCC.expansion.leaves.entries()).sort()) === ccWant, covCC.expansion.crafts.has('Cargo Container'), covCC.rows.find(r => r.name === 'Cargo Container').perHour], [true, false, 3600]);
    const ccUser = rc.recipes.find(r => (r.ingredients || []).some(i => i.name === 'Cargo Container'));
    const covCCi = tryV(() => empire.coverage([{ id: ccUser.outputId, qty: 1 }], ccS, [], { richness: false }));
    check('  ... and as an ingredient (the first recipe that takes Cargo Container): it is a supplied bill line, not crafted, and the stake\'s inputs are billed (Nitrogen on the bill)',
        () => [covCCi.expansion.leaves.get('Cargo Container') > 0, covCCi.expansion.crafts.has('Cargo Container'), covCCi.rows.find(r => r.name === 'Cargo Container').perHour > 0, covCCi.expansion.leaves.has('Nitrogen')], [true, false, true, true]);
    // P15 (A4): the chain stake of P13 turns ALL its Silver into Advanced Sensor Grid. A plan that also takes Silver
    // directly: Silver must not read "made by a stake processor" with 0 supply. Decision: a good the stake puts none of
    // out is not a stop - the plan crafts it from its recipe like any good (coverage().used names it)
    const agUser = rc.recipes.find(r => (r.ingredients || []).some(i => i.name === 'Silver') && r.outputName !== 'Advanced Sensor Grid');
    const covA4 = tryV(() => empire.coverage([{ id: 'diagnostic-suite', qty: 10 }, { id: agUser.outputId, qty: 1 }], chS, [], { richness: false }));
    check('P15 a stake that turns all its Silver into Advanced Sensor Grid, plan also takes Silver: Silver is not a stop and is crafted, no bill line is a stop with 0 supply; Advanced Sensor Grid still stops and is supplied',
        () => [covA4.stop.has('Silver'), covA4.used.has('Silver'), covA4.expansion.crafts.has('Silver'), covA4.rows.filter(r => covA4.stop.has(r.name) && !(r.perHour > 0)).map(r => r.name), covA4.stop.has('Advanced Sensor Grid') && covA4.rows.find(r => r.name === 'Advanced Sensor Grid').perHour > 0],
        [false, true, true, [], true]);

    // ---- fix round 1 DECK-B (2026-12-06, FIXLIST-r1 R2/B2-B4). Each FAILS on the deck-model.js / deck-empire.js /
    //      deck-map.js / deck-research.js before this round (hand-in: mutants.js runs the pre copies).
    // B2: on chain Gold (1104) and Conductive Alloy (12824) are two cargos, so are Resonium (1222) and Lunar Resonator
    // (12825); the export merges each pair under 'gold' / 'resonium'. The model keys a processor's gold / resonium as the
    // chain cargo. Its table (deck-model.js CHAIN_OUT) is held here against the chain's own rate rows
    // (Data/stake-chain-data.js, matched by name + " Tier " + tier as the Stake Builder does)
    const chainKey = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
    const SC = tryV(() => { require(path.join(ROOT, 'Data/stake-chain-data.js')); return window.stakeChain.buildings; });
    const merged = PROCS.filter(b => ['gold', 'resonium'].some(k => b.resourceRate[k] != null));
    check('B2 every processor whose export rates hold gold / resonium (15 make it, 5 take it): the chain row names Gold / Resonium there, and the Deck names it the same; no chain processor row makes or takes Conductive Alloy or Lunar Resonator',
        () => { let n = 0; const bad = []; merged.forEach(b => { const row = SC[chainKey(b.name + ' Tier ' + b.tier)]; const E = Object.entries(b.resourceRate), ex = E.filter(([, v]) => v < 0).concat(E.filter(([, v]) => v > 0)); se.inputs(b).concat(se.outputs(b)).forEach(([k, v], i) => { if (!['gold', 'resonium'].includes(ex[i][0])) return; n++; const c = row && row.net.find(x => Math.sign(Number(x.ps)) === Math.sign(v) && ['Gold', 'Resonium', 'Conductive Alloy', 'Lunar Resonator'].includes(x.r)); if (!c || c.r !== se.resName(k)) bad.push(b.id); }); });
            const hub = Object.keys(SC).filter(k => (SC[k].net || []).some(x => /^(Conductive Alloy|Lunar Resonator)$/.test(x.r))); return [merged.length, n, bad, hub]; },
        [20, 20, [], []]);
    const fam = { ca: se.by.get('component-gold-processor-t1'), rs: se.by.get('resonium-processor-t1'), lr: se.by.get('component-resonium-processor-t1'), rum: se.by.get('resonium-utility-matrix-processor-t1') };
    check('  the three families make the chain cargo by name (Conductive Alloy Processor: Gold; Resonium Processor and Lunar Resonator Processor: Resonium); Resonium Utility Matrix takes that Resonium; Connection Assembly and Steel are unchanged',
        () => [[fam.ca, fam.rs, fam.lr].map(b => b.name + ':' + se.outputs(b).map(([k]) => se.resName(k)).join()), se.inputs(fam.rum).some(([k]) => k === se.outputs(fam.rs)[0][0]), se.inputs(fam.rum).map(([k]) => se.resName(k)).sort(), [ca, steel].map(b => js(se.rates(b)) === js(Object.entries(b.resourceRate))), se.resName('gold'), se.chainHub(se.outputs(fam.ca)[0][0])],
        [['Conductive Alloy Processor:Gold', 'Resonium Processor:Resonium', 'Lunar Resonator Processor:Resonium'], true, ['Resonium', 'Utility Matrix'], [true, true], 'Conductive Alloy', 'Conductive Alloy']);
    // a plan whose goals are the hub items, with a stake running each processor family that the export files under them
    const B2site = b => STK.find(p => se.usable(b, p, 1) && se.layout(p, 1, {}, [b.id]).ok);
    const b2goals = ['Conductive Alloy', 'Lunar Resonator'].map(n => ({ id: rm.recipeByName.get(n).outputId, qty: 10 }));
    const b2stakes = tryV(() => [fam.ca, fam.lr, fam.rs].map((b, i) => ({ id: 'b2s' + i, key: B2site(b).key, tier: 1, alloc: {}, procs: [b.id] })));
    const covB2 = tryV(() => empire.coverage(b2goals, b2stakes, [], { richness: false })), covB20 = tryV(() => empire.coverage(b2goals, [], [], { richness: false }));
    const opsB2 = tryV(() => empire.ops(b2stakes, [], { richness: false }));
    check('  plan goals Conductive Alloy + Lunar Resonator with stakes running all three families: neither hub item is a stop, a supplied line or made in the ledger; both are crafted; the bill equals the bill with no stake; the ledger makes Gold and Resonium',
        () => [['Conductive Alloy', 'Lunar Resonator'].map(n => covB2.stop.has(n) || covB2.rows.some(r => r.name === n && r.perHour > 0) || opsB2.rows.some(r => r.name === n && r.made > 0)), ['Conductive Alloy', 'Lunar Resonator'].map(n => covB2.expansion.crafts.has(n)), js(Array.from(covB2.expansion.leaves.entries()).sort()) === js(Array.from(covB20.expansion.leaves.entries()).sort()), ['Gold', 'Resonium'].map(n => opsB2.rows.some(r => r.name === n && r.made > 0))],
        [[false, false], [true, true], true, [true, true]]);
    check('  the stake card: a plan wanting Conductive Alloy is NOT offered the Conductive Alloy Processor; placed, its chip reads Gold and its title names the building and the hub item it is not',
        () => { const st = b2stakes[0], t = Object.assign(Object.create(window.DeckEmpireTab.prototype), { se, empire, rc, cov: covB2, intermediates: new Set(['Conductive Alloy']), zoneBadge: () => '' }); const off = t.stakeCard(Object.assign({}, st, { procs: [] }), null), on = t.stakeCard(st, null); return [off.includes(`data-proc="${st.id}|${fam.ca.id}"`), /data-proc="[^"]*component-gold-processor-t1"[^>]*>Gold<small>/.test(on), /title="Conductive Alloy Processor: 1 Copper Ore → 1 Gold per second \(the chain's Gold, a cargo apart from the hub item Conductive Alloy/.test(on)]; },
        [false, true, true]);
    // B3: "modelled at full supply" on the ledger's hauled rows, the map note and the no-source alert (Connection Assembly
    // stake of P8-P9: Copper, Gas Stabilizer and Utility Conduit are burned only because it hauls them in)
    check('B3 the ledger page for the Connection Assembly stake: hauled rows, the bill note and the alert say "modelled at full supply"; no "burned, none made - buy it" alert for a hauled-only good',
        () => { const h = window.DeckEmpireMap.prototype.ledgerHTML.call({}, opsCA, covCA).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); return [opsCA.rows.filter(r => r.haulIn > 0).every(r => r.by.some(b => b.haul && /modelled at full supply/.test(b.who))), /is billed instead \([^)]*Utility Conduit[^)]*: hauled in, modelled at full supply\)/.test(h), /Utility Conduit\s*: [\d,.]+ \/ h hauled in for stake processors \(modelled at full supply\)/.test(h), /Utility Conduit\s*: [\d,.]+ \/ h burned, none made/.test(h)]; },
        [true, true, true, false]);
    check('  the bill note names only stops the plan\'s bill reaches: the B2 plan (stakes make Gold and Resonium, which no plan good takes) has no "bill stops at" note; the Connection Assembly plan still has one',
        () => { const t = (o, c) => window.DeckEmpireMap.prototype.ledgerHTML.call({}, o, c).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); return [/bill stops at/.test(t(opsB2, covB2)), covB2.stop.has('Gold'), /bill stops at Connection Assembly:/.test(t(opsCA, covCA))]; },
        [false, true, true]);
    // B4: the research side panel's 'tags' branch no longer says a processor's inputs decide where it stands
    check('B4 Research goal magmaroot-farm-t3 (the \'tags\' branch): no "no planet feeds its inputs"; says why there is no full stake layout',
        () => { const h = rtxt(rtab(['building', 'magmaroot-farm-t3']).goalHTML()); return [/no planet feeds its inputs/.test(h), /no full stake layout here: a farm is not laid out, or no stakeable planet holds what it needs/.test(h)]; },
        [false, true]);

    // ---- final round (2026-12-06, task 18)
    // F1: the partial-take shape - a feeder makes MORE of a good than its same-stake consumer takes, the rest is net
    // output. Adrenoline Processor (2 Magmaroot -> 2 Adrenoline at T2, 4 -> 4 at T3) feeding Killer Instinct Stim (1
    // Adrenoline + 1 Psyconine -> 1). Planet by rule: first stakeable by key where both stand, the layout fits and the
    // hub's passive trickle supplies none of either's inputs (every input is then hauled, so the expectation is exact;
    // the bodies where they stand all hold Magmaroot, the stand tag, so "holds none" picks nothing). The hauled
    // Magmaroot left in the pool is carried by the net Adrenoline: 1 per unit; summed over the net goods, embedded equals
    // hauled. FAILS when the pool's content is not shrunk on a take (reviewer-proc-r2 mut1.js): net Adrenoline then
    // carries the Magmaroot of the units the consumer took too
    const f1 = tryV(() => ['t2', 't3'].map(t => {
        const a = se.by.get('adrenoline-processor-' + t), k = se.by.get('killer-instinct-stim-processor-' + t), ins = se.inputs(a).concat(se.inputs(k)).map(([q]) => q);
        const run = q => se.production(q, a.tier, {}, [k.id, a.id], { richness: false });
        const p = STK.slice().sort((x, y) => x.key.localeCompare(y.key)).find(q => se.usable(a, q, a.tier) && se.usable(k, q, k.tier) && se.layout(q, a.tier, {}, [k.id, a.id]).ok && ins.every(i => !run(q).passive.has(i)));
        const r = run(p), netA = r.net.get('adrenoline') || 0;
        const sum = new Map(); r.embedded.forEach(m => m.forEach((v, h) => sum.set(h, (sum.get(h) || 0) + v)));
        const keys = Array.from(new Set([...sum.keys(), ...r.hauled.keys()])).sort();
        return [netA > 0 && netA < r.made.get('adrenoline'), near((r.embedded.get('adrenoline') || new Map()).get('magmaroot') / netA, 1), keys.filter(h => !near(sum.get(h) || 0, r.hauled.get(h) || 0)), r.hauled.size > 1];
    }));
    check('F1 Adrenoline T2 / T3 feeding Killer Instinct Stim on one stake (it takes part of the Adrenoline, the rest is net): 1 hauled Magmaroot per unit of net Adrenoline; summed over the net goods, embedded = hauled for every hauled good',
        () => f1, [[true, true, [], true], [true, true, [], true]]);
    // F2: a bill line that is a chain cargo the export holds no resource for - Resonium hauled in for a Resonium Utility
    // Matrix Processor with no Resonium maker placed (reviewer-proc-r2 q5.js scenario 1). Its "no source" tooltip names
    // what makes it, read off the buildings: every processor whose export rate makes resonium (the chain's Resonium)
    const f2Makers = Array.from(new Set(PROCS.filter(b => (b.resourceRate.resonium || 0) > 0).map(b => b.name))).sort();
    const f2 = tryV(() => {
        const p = STK.slice().sort((x, y) => x.key.localeCompare(y.key)).find(q => se.usable(fam.rum, q, 1) && se.layout(q, 1, {}, [fam.rum.id]).ok);
        const st = [{ id: 'f2', key: p.key, tier: 1, alloc: {}, procs: [fam.rum.id] }], cov = empire.coverage([{ id: 'resonium-utility-matrix', qty: 5 }], st, [], { richness: false }), ops = empire.ops(st, [], { richness: false });
        const h = window.DeckEmpireMap.prototype.ledgerHTML.call({ se }, ops, cov).replace(/&#39;/g, "'");
        const m = h.match(/<th>Resonium<\/th>.*?<span class="nosrc" title="([^"]*)">([^<]*)<\/span>/);
        return { res: cov.rows.some(r => r.name === 'Resonium' && !r.res && !(r.perHour > 0)), title: m ? m[1] : '', shown: m ? m[2] : '' };
    });
    check('F2 Resonium Utility Matrix alone, plan its output x5: the Resonium line (no export resource, no source) has a tooltip naming the chain\'s Resonium and every building that makes it (from the export rates), not "not a resource in the export"',
        () => [f2Makers, f2.res, f2.shown, f2Makers.every(n => f2.title.includes(n)), (f2.title.match(/Processor/g) || []).length, /^the chain's Resonium \(a cargo apart from the hub item Lunar Resonator\), made by .* on a claim stake/.test(f2.title), /not a resource in the export/.test(f2.title)],
        [['Lunar Resonator Processor', 'Resonium Processor'], true, 'no source', true, 2, true, false]);
}

// ---- L: a stake holds buildings of its tier and LOWER (2026-12-07, task 3; owner: "we should be able to allow low tier
// buildings"; the chain's rule, already live in the Stake Builder). Subjects are picked from the data by rule (first by
// planet key), expected numbers come from the building rows. L1 FAILS on the deck-model.js before this change (one tier
// per stake); L5 re-runs L1's subject on a copy of today's deck-model.js with `b.tier !== tier` restored and expects it
// to come out different (the negative control lives in the suite, so it runs every time).
{
    const tryV = f => { try { return f(); } catch (e) { return null; } };
    const CU = 'copper-ore', byKey = (a, b) => a.key.localeCompare(b.key);
    const EXT = t => D.buildings.buildings.filter(b => (b.addedTags || []).includes('extractor') && b.tier === t && b.resourceExtractionRate && b.resourceExtractionRate[CU] != null);
    // the positive control (a live stake): a Tier 3 stake on a terrestrial planet, 6 Tier 1 + 2 Tier 2 Copper Ore extractors
    const l1Planet = tryV(() => se.planets.filter(p => p.stakeable && p.slug === 'terrestrial' && p.deposits.has(CU) && se.extractorFor(p, CU, 3, 1) && se.extractorFor(p, CU, 3, 2)).sort(byKey)[0]);
    const L1_ALLOC = { [CU]: { 1: 6, 2: 2 } };
    const l1Figures = (eng, p) => {
        const L = eng.layout(p, 3, L1_ALLOC, []), pr = eng.production(p, 3, L1_ALLOC, [], { richness: false });
        const ex = L.items.filter(i => i.role === 'extractor').map(i => [i.b.tier, i.n]), hub = L.items.find(i => i.role === 'hub' && /-extraction-hub-t\d$/.test(i.b.id));
        return [L.ok, L.central && L.central.id, hub ? hub.b.id : null, ex, (pr.extracted.get(CU) || 0) + (pr.passive.get(CU) || 0)];
    };
    // (2026-12-07, chain) the copper is the chain rows of the T1 / T2 extractors standing here (6 + 2) plus the Tier 3
    // hub's row, with this planet's richness and Tier 3 ceiling (chainExp, BigInt); before: 6 x T1 rate + 2 x T2 rate of the export
    const l1Want = tryV(() => {
        const r = t => { const b = EXT(t).find(x => se.usable(x, l1Planet, 3)); return crow(b.name, b.tier); };   // the chain row of the extractor of tier t standing on this planet
        const e = chainExp(l1Planet, 3, 'standard', [[r(1), 6], [r(2), 2], [crow(se.infra(l1Planet, 'central-hub', 3).name, 3), 1]]);
        return [true, `${l1Planet.slug}-central-hub-t3`, `${l1Planet.slug}-extraction-hub-t2`, [[1, 6], [2, 2]], Number(e.capped.get('Copper Ore')) / 1024];
    });
    check('L1 a Tier 3 stake on a terrestrial planet (first by key with Copper Ore) holds 6 Tier 1 + 2 Tier 2 Copper Ore extractors: ok, Tier 3 central hub, ONE Tier 2 extraction hub, copper = the chain rows of 6 T1 + 2 T2 + the hub at this planet\'s richness and ceiling',
        () => l1Figures(se, l1Planet), l1Want);
    check('  ... the extraction hub is the highest tier placed: T1 only -> a Tier 1 hub; T1 + T3 -> a Tier 3 hub; the storage hub stays at the stake\'s tier',
        () => { const hubOf = (a, k) => { const L = se.layout(l1Planet, 3, a, []); return L.hubTier[k]; }; return [hubOf({ [CU]: { 1: 4 } }, 'extraction-hub'), hubOf({ [CU]: { 1: 2, 3: 1 } }, 'extraction-hub'), hubOf({ [CU]: { 1: 4 } }, 'storage-hub')]; },
        [1, 3, 3]);
    // L2 (negative): a Tier 1 stake refuses a Tier 2 extractor and a Tier 2 processor; positive control: a Tier 2 stake on
    // the same planet takes each
    const l2 = tryV(() => {
        const p = se.planets.filter(q => q.stakeable && se.extractorFor(q, CU, 1) && se.extractorFor(q, CU, 2)).sort(byKey)[0];
        const P2 = Array.from(se.processors.get(2) || []).find(b => se.inputs(b).length && se.planets.some(q => q.stakeable && se.usable(b, q, 2)));
        const q = se.planets.filter(x => x.stakeable && se.usable(P2, x, 2)).sort(byKey)[0];
        return [
            [se.usable(se.extractorFor(p, CU, 2), p, 1), se.layout(p, 1, { [CU]: { 2: 1 } }, []).extractors, se.layout(p, 2, { [CU]: { 2: 1 } }, []).extractors],
            [se.usable(P2, q, 1), se.layout(q, 1, {}, [P2.id]).processors, se.layout(q, 2, {}, [P2.id]).processors, se.processable(q, 1).includes(P2), se.processable(q, 2).includes(P2)]
        ];
    });
    check('L2 a Tier 1 stake refuses a Tier 2 Copper Ore extractor and a Tier 2 processor (first usable on a Tier 2 stake); a Tier 2 stake on the same planet takes each',
        () => l2, [[false, 0, 1], [false, 0, 1, false, true]]);
    check('  ... processable() of a Tier 3 stake offers Tier 1, 2 and 3 processors; of a Tier 1 stake Tier 1 only. extractable(): one row per raw at the stake\'s tier by default (suggestions, auto-fill), every tier up to it with { lower: true }',
        () => { const p = l1Planet, tiers = list => Array.from(new Set(list.map(b => b.tier))).sort(); const cu = o => se.extractable(p, 3, o).find(x => x.raw === CU); return [tiers(se.processable(p, 3)), tiers(se.processable(p, 1)), cu().tiers.map(y => y.t), cu().b.tier, cu({ lower: true }).tiers.map(y => y.t), cu({ lower: true }).b.tier]; },
        [[1, 2, 3], [1], [3], 3, [1, 2, 3], 3]);
    // L3: a plan saved before this change ({raw: n} = n at the stake's tier) gives byte-identical production to the same
    // plan in the new shape, and reads back to the old shape (an unchanged save is byte-identical)
    const ser = v => JSON.stringify(v, (k, x) => (x instanceof Map ? Array.from(x) : (k === 'b' || k === 'central') && x && x.id ? x.id : x));
    const l3 = tryV(() => {
        const p = l1Planet, raws = Array.from(p.deposits.keys()).filter(r => se.extractorFor(p, r, 3)).slice(0, 3);
        const P = se.processable(p, 3).filter(b => b.tier === 3).slice(0, 1).map(b => b.id);
        const old = Object.fromEntries(raws.map((r, i) => [r, i + 2])), nu = Object.fromEntries(raws.map((r, i) => [r, { 3: i + 2 }]));
        const a = ser(se.production(p, 3, old, P, { richness: true })), b = ser(se.production(p, 3, nu, P, { richness: true }));
        return [raws.length > 1 && P.length === 1, a.length > 200, a === b, se.packAlloc(se.stacks(old, 3), 3), se.cleanStake(p, 3, nu, P).alloc, old];
    });
    check('L3 an old-shape plan {raw: n} on a Tier 3 stake gives byte-identical production (richness on, a Tier 3 processor) to the same plan as {raw: {3: n}}; both read back to the old shape',
        () => [l3[0], l3[1], l3[2], ser(l3[3]) === ser(l3[5]), ser(l3[4]) === ser(l3[5])], [true, true, true, true, true]);
    // L4: the faction gate (owner decision 2026-12-04) still refuses a faction-locked LOWER-tier building on a planet of
    // another faction - the same planet with only its faction changed, so nothing else can explain the refusal
    const l4 = tryV(() => {
        const b = se.bl.filter(x => x.tier === 1 && se.factionTag(x) && ((x.addedTags || []).includes('extractor') || (x.addedTags || []).includes('processor'))).find(x => se.planets.some(p => p.stakeable && se.usable(x, p, 3)));
        const p = se.planets.filter(q => q.stakeable && se.usable(b, q, 3)).sort(byKey)[0];
        const other = ['oni', 'mud', 'ustur'].find(f => !(b.requiredTags || []).includes(f)), q = Object.assign({}, p, { faction: other });
        return [b.tier, se.usable(b, p, 3), se.usable(b, q, 3), se.usable(b, q, 1)];
    });
    check('L4 a faction-locked Tier 1 building (first usable on a Tier 3 stake) stands on a Tier 3 stake of its faction and is refused on the same planet under another faction',
        () => l4, [1, true, false, false]);
    // L5 (the negative control of L1): today's deck-model.js with the one-tier rule restored in a copy, run in a sandbox
    const l5 = tryV(() => {
        const src = require('fs').readFileSync(path.join(ROOT, 'CommandDeck/deck-model.js'), 'utf8'), re = /if \(!\(b\.tier >= 1 && b\.tier <= tier\)\) return false;/g;
        const hits = (src.match(re) || []).length, box = {}; box.window = box;
        require('vm').runInNewContext(src.replace(re, 'if (b.tier !== tier) return false;'), box);
        const old = new box.CommandDeck.StakeEngine(D.buildings, rm, D.planets, CHAIN_IN);
        return { hits, got: l1Figures(old, old.planetByKey.get(l1Planet.key)), same: l1Figures(new box.CommandDeck.StakeEngine(D.buildings, rm, D.planets, CHAIN_IN), old.planetByKey.get(l1Planet.key)) };
    });
    check('L5 negative control: L1 on a copy of deck-model.js with `b.tier !== tier` restored (exactly one line replaced) does NOT give L1\'s figures (no lower-tier extractor stands)',
        () => [l5.hits, ser(l5.got) === ser(l1Want), l5.got[3]], [1, false, []]);
    // L6: the stake card (the real stakeCard on a prototype) and its +: tier chips with counts, the lower hub named with
    // its tier, + / - on the picked tier, and an old-shape stake bumped at the stake's tier stays in the old shape
    const l6 = tryV(() => {
        const t = Object.assign(Object.create(window.DeckEmpireTab.prototype), { se, empire, rc, cov: { rows: [] }, intermediates: new Set(), zoneBadge: () => '', pickTier: new Map(), procTier: new Map(), save() { }, render() { } });
        const s = { id: 'l6', key: l1Planet.key, tier: 3, alloc: { [CU]: { 1: 6, 2: 2 } }, procs: [] };
        const h = t.stakeCard(s, null);
        t.stakes = [s]; t.bump('l6', CU, 1, 1); const a1 = JSON.stringify(s.alloc);
        t.bump('l6', CU, -1, 2); t.bump('l6', CU, -1, 2); const a2 = JSON.stringify(s.alloc);
        const o = { id: 'l6o', key: l1Planet.key, tier: 3, alloc: { [CU]: 2 }, procs: [] }; t.stakes = [o]; t.bump('l6o', CU, 1, NaN); const a3 = JSON.stringify(o.alloc);
        return [/data-ext-tier="l6\|copper-ore\|1"[^>]*>T1<small>×6<\/small>/.test(h), /data-ext-tier="l6\|copper-ore\|2"[^>]*>T2<small>×2<\/small>/.test(h), /data-ext-tier="l6\|copper-ore\|3"[^>]*>T3<\/button>/.test(h), /Extraction Hub T2/.test(h), a1, a2, a3];
    });
    // L7: the Empire tab's load of saved bytes (untrusted): a tier map keeps keys 1-5 with a count above 0, an old-shape
    // stake loads as it was saved; and the + button's click carries its tier (data-t) to bump
    const l7 = tryV(() => {
        const St = window.DeckStore, was = { read: St.read, write: St.write };
        const saved = { stakes: [{ id: 'l7', key: l1Planet.key, tier: 3, alloc: { [CU]: { 1: 6, 2: 2, 9: 1, x: 3, 3: 0 } }, procs: [] }, { id: 'l7o', key: l1Planet.key, tier: 3, alloc: { [CU]: 4 }, procs: [] }], fleets: [] };
        St.read = (k, d) => (k === 'commandDeck.empire.v1' ? JSON.parse(JSON.stringify(saved)) : d); St.write = () => { };
        try {
            let click = null; const root = { innerHTML: '', addEventListener: (ty, fn) => { if (ty === 'click') click = fn; }, querySelector: () => null };
            const t = new window.DeckEmpireTab(root, { se, empire, rc, rm });
            const loaded = t.stakes.map(s => JSON.stringify(s.alloc));
            if (!click) { t.root = root; t.bind(); }
            t.render = () => { };
            const btn = ds => ({ target: { closest: sel => (sel === Object.keys(ds).map(k => `[data-${k.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}]`)[0] ? { dataset: ds } : null) } });
            click(btn({ alloc: `l7|${CU}|1`, t: '2' }));
            click(btn({ extTier: `l7|${CU}|1` }));
            return [loaded, JSON.stringify(t.stakes[0].alloc), t.pickTier.get('l7|' + CU)];
        } finally { St.read = was.read; St.write = was.write; }
    });
    check('L7 Empire load: a saved tier map keeps tiers 1-5 with a count (9, x and a 0 dropped); an old-shape stake loads unchanged; a + click with data-t="2" adds a Tier 2 extractor; a T1 chip click picks Tier 1',
        () => l7, [['{"copper-ore":{"1":6,"2":2}}', '{"copper-ore":4}'], '{"copper-ore":{"1":6,"2":3}}', 1]);
    check('L6 the stake card: Copper Ore shows chips T1 x6, T2 x2, T3 and "Extraction Hub T2"; + at T1 and - - at T2 move only those stacks; an old-shape stake bumped with no tier stays {raw: n}',
        () => l6, [true, true, true, true, '{"copper-ore":{"1":7,"2":2}}', '{"copper-ore":{"1":7}}', '{"copper-ore":3}']);

    // ---- L8-L12: the review fix round (2026-12-07, tasks 11 and 14). Each was added because a mutant survived the
    // suite at 275/0; the mutant each one catches is named in its comment.
    const cardTab = () => Object.assign(Object.create(window.DeckEmpireTab.prototype), { se, empire, rc, cov: { rows: [] }, intermediates: new Set(), zoneBadge: () => '', pickTier: new Map(), procTier: new Map(), save() { }, render() { } });
    // L8 (item 1; mutant: cleanStake checks every stack at the stake's tier, `extractorFor(planet, x.raw, tier)`): a
    // stack above the stake's tier is dropped at cleanStake's own entrance (fed directly: the load filter keeps 1-5, so
    // a Tier 4 stack on a Tier 3 stake reaches it), listed in `above` by raw AND tier, and the raw's lower stacks stay.
    // Through the Empire load, the card note names "1 Tier 4 Copper Ore extractor" with the tier reason and does not
    // call Copper Ore removed; a raw with no deposit here (positive control) still gets the data note
    const l8 = tryV(() => {
        const p = l1Planet, lost = se.planets.flatMap(q => Array.from(q.deposits.keys())).find(r => !p.deposits.has(r));
        const c = se.cleanStake(p, 3, { [CU]: { 2: 3, 4: 1 } }, []);
        const St = window.DeckStore, was = { read: St.read, write: St.write };
        const saved = { stakes: [{ id: 'l8', key: p.key, tier: 3, alloc: { [CU]: { 2: 3, 4: 1 } }, procs: [] }, { id: 'l8g', key: p.key, tier: 3, alloc: { [CU]: 2, [lost]: 3 }, procs: [] }], fleets: [] };
        St.read = (k, d) => (k === 'commandDeck.empire.v1' ? JSON.parse(JSON.stringify(saved)) : d); St.write = () => { };
        try {
            const root = { innerHTML: '', addEventListener: () => { }, querySelector: () => null };
            const t = new window.DeckEmpireTab(root, { se, empire, rc, rm }), a = t.stakes[0], g = t.stakes[1], cu = se.resName(CU);
            return [JSON.stringify(c.alloc), JSON.stringify(c.above), c.gone, JSON.stringify(a.alloc),
                (a.note || '').includes(`1 Tier 4 ${cu} extractor`), (a.note || '').includes('above this Tier 3 stake'), (a.note || '').includes(`${cu} (no deposit`), /game data changed/.test(a.note || ''),
                JSON.stringify(g.alloc), (g.note || '').includes(`${se.resName(lost)} (no deposit or no extractor kit here in the current data)`), (g.note || '').includes(cu)];
        } finally { St.read = was.read; St.write = was.write; }
    });
    check('L8 a saved Tier 3 stake {Copper Ore: {2: 3, 4: 1}}: cleanStake keeps {2: 3} and lists Copper Ore Tier 4 x1 in `above` (not `gone`); loaded, the note names "1 Tier 4 Copper Ore extractor" above this Tier 3 stake and never says Copper Ore went; a raw with no deposit here still gets the data note',
        () => l8, ['{"copper-ore":{"2":3}}', '[{"raw":"copper-ore","t":4,"n":1}]', [], '{"copper-ore":{"2":3}}', true, true, false, false, '{"copper-ore":2}', true, false]);
    // L9 (item 2a; mutant: hubs from processors at the stake's tier, `it.role === "extractor" ? it.b.tier : tier`): a
    // lower-tier processor brings a processing hub of ITS tier; a stake-tier processor beside it lifts the hub to that tier
    const l9 = tryV(() => {
        const p = l1Planet, P = t => se.processable(p, 3).find(b => b.tier === t && se.layout(p, 3, {}, [b.id]).hubTier['processing-hub']);
        const p1 = P(1), p3 = P(3), ht = procs => { const L = se.layout(p, 3, {}, procs); return [L.ok, L.processors, L.hubTier['processing-hub']]; };
        return [ht([p1.id]), ht([p1.id, p3.id]), se.layout(p, 3, {}, [p1.id]).hubTier['storage-hub']];
    });
    check('L9 a Tier 3 stake with one Tier 1 processor (first that needs a processing hub) gets a Tier 1 processing hub; with a Tier 3 processor beside it, a Tier 3 hub; the storage hub stays Tier 3',
        () => l9, [[true, 1, 1], [true, 2, 3], 3]);
    // L10 (item 2c; mutant: bump keeps any tier >= 1, `t >= 1 ? t : s.tier`): bump with a tier above the stake's LANDS
    // AT THE STAKE'S TIER (it is not refused); a tier below 1 does the same
    const l10 = tryV(() => {
        const t = cardTab(), s = { id: 'l10', key: l1Planet.key, tier: 3, alloc: { [CU]: { 1: 2 } }, procs: [] };
        t.stakes = [s]; t.bump('l10', CU, 1, 4); const a1 = JSON.stringify(s.alloc); t.bump('l10', CU, 1, 0); return [a1, JSON.stringify(s.alloc)];
    });
    check('L10 bump with tier 4 on a Tier 3 stake {Copper Ore: {1: 2}} adds a Tier 3 extractor (the stake\'s tier), never a Tier 4 stack; tier 0 likewise',
        () => l10, ['{"copper-ore":{"1":2,"3":1}}', '{"copper-ore":{"1":2,"3":2}}']);
    // L11 (item 3; the pre-fix packAlloc keyed a plain object by raw): packAlloc on "__proto__" run on today's
    // deck-model.js in a sandbox (so a failure cannot poison this process): the sandbox's ({})[3] stays undefined, the
    // raw comes back as an own key, and the next ordinary call counts 2, not 2 + 5
    const l11 = tryV(() => {
        const vm = require('vm'), box = {}; box.window = box; vm.createContext(box);
        vm.runInContext(require('fs').readFileSync(path.join(ROOT, 'CommandDeck/deck-model.js'), 'utf8'), box);
        const pa = (st, tier) => box.CommandDeck.StakeEngine.prototype.packAlloc.call({}, st, tier);
        const r1 = pa([{ raw: '__proto__', t: 3, n: 5 }], 3), leaked = vm.runInContext('({})[3]', box), r2 = pa([{ raw: CU, t: 3, n: 2 }], 3);
        return [leaked === undefined, JSON.stringify(r1), JSON.stringify(r2), JSON.stringify(pa([{ raw: CU, t: 1, n: 2 }, { raw: CU, t: 3, n: 1 }], 3))];
    });
    check('L11 packAlloc([{raw: "__proto__", t: 3, n: 5}]) on deck-model.js (sandboxed) leaves ({})[3] undefined and returns {"__proto__": 5} as an own key; the next call {copper-ore T3 x2} returns 2; a tier map stays a map',
        () => l11, [true, '{"__proto__":5}', '{"copper-ore":2}', '{"copper-ore":{"1":2,"3":1}}']);
    // L12 (task 14 items 5 and 7): with no pick, a row whose stake tier holds no stack shows the highest tier that does
    // (T1 x6 + T2 x2 on a Tier 3 stake: the stepper reads 2 on T2, the T2 chip selected); controls: a row with only
    // stake-tier extractors and an empty row act on the stake's tier, and a pick still wins. The gauge counts 1
    // extractor in the singular
    const l12 = tryV(() => {
        const t = cardTab(), card = (id, alloc) => t.stakeCard({ id, key: l1Planet.key, tier: 3, alloc, procs: [] }, null);
        const step = (h, id) => { const m = h.match(new RegExp(`data-alloc="${id}\\|copper-ore\\|-1" data-t="(\\d)"[^>]*>−</button><b>(\\d+)</b>`)); return m ? [+m[1], +m[2]] : null; };
        const on = (h, id) => { const m = h.match(new RegExp(`class="cd-xt-c on" data-ext-tier="${id}\\|copper-ore\\|(\\d)"`)); return m ? +m[1] : null; };
        const mixed = card('m', { [CU]: { 1: 6, 2: 2 } }), top = card('s', { [CU]: { 3: 4 } }), none = card('e', {}), one = card('o', { [CU]: { 3: 1 } });
        t.pickTier.set('k|' + CU, 1); const picked = card('k', { [CU]: { 1: 6, 2: 2 } });
        return [step(mixed, 'm'), on(mixed, 'm'), step(top, 's'), step(none, 'e'), step(picked, 'k'), on(picked, 'k'), /<small>1 extractor · /.test(one), /<small>8 extractors · /.test(mixed), /\b1 extractors\b/.test(one)];
    });
    check('L12 the stake card with no pick: T1 x6 + T2 x2 on a Tier 3 stake -> stepper [T2, 2] and the T2 chip on; T3 x4 -> [T3, 4]; empty -> [T3, 0]; a T1 pick -> [T1, 6] and T1 on; gauge "1 extractor" / "8 extractors"',
        () => l12, [[2, 2], 2, [3, 4], [3, 0], [1, 6], 1, true, true, false]);
}

// ---- N. the Empire tab on the chain engine (2026-12-07, task 18): the stake card's ceiling line, the + title and the
// auto-fill note at the ceiling, no richness switch (a saved `richness` changes nothing), and the fallback line when the
// chain's files did not load. The tab's three scripts (deck-store, deck-map, deck-empire) run in a vm box with a
// localStorage stub, so a saved state is really loaded; --deck-src=<dir> loads them from <dir> instead (the NEGATIVE run
// on the pre-change copies: (b) and (c) must FAIL there). Expectations: chainExp / compose above (chain rows + bodies
// bundle, BigInt), never the engine's production()
{
    console.log('\n-- N. Empire tab on the chain: ceiling line, + title, auto-fill note, no richness switch, fallback line');
    const vm = require('vm'), fs = require('fs');
    const tryV = f => { try { return f(); } catch (e) { return null; } };
    const arg = process.argv.find(a => a.startsWith('--deck-src=')), SRCDIR = arg ? path.resolve(arg.slice(11)) : path.join(ROOT, 'CommandDeck');
    const CU = 'copper-ore', EXT = 'Ore Breaker - Copper Ore', W = 1024n, byKey = (a, b) => a.key.localeCompare(b.key);
    const perH = v => Number(v) * 3600 / 1024;
    function tabBox(saved) {
        const bytes = saved === undefined ? {} : { 'commandDeck.settings.v1': JSON.stringify(saved) }, writes = [];
        const box = { console, CommandDeck: window.CommandDeck, localStorage: { getItem: k => (Object.prototype.hasOwnProperty.call(bytes, k) ? bytes[k] : null), setItem: (k, v) => { writes.push([k, v]); } } };
        box.window = box; vm.createContext(box);
        ['deck-store.js', 'deck-map.js', 'deck-empire.js'].forEach(f => vm.runInContext(fs.readFileSync(path.join(SRCDIR, f), 'utf8'), box, { filename: f }));
        box.writes = writes;
        return box;
    }
    // the planets: Tier 5 copper stakes, first by key in the bodies bundle where 1 extractor is under the ceiling (U) and
    // where the fewest extractors over it (kO, chainExp) still leave a slot for one more (O, so its + is enabled)
    // (copper richness other than 1 on the chain, so a rate without the richness cannot pass N3)
    const cuRichOf = p => { const b = CHAIN_IN.stakeBodies.bodies[p.system + '|' + p.name], i = cargoIx.get(crow(EXT, 5).extract[0].r); return b && b.r[i] != null ? Number(b.r[i]) : null; };
    const cands = se.planets.filter(p => p.stakeable && p.deposits.has(CU) && se.extractorFor(p, CU, 5) && cuRichOf(p) !== null && cuRichOf(p) !== 1).sort(byKey);
    const exp = (p, k) => { const c = compose(p, 5, k, EXT); return chainExp(p, 5, 'standard', [[c.rows[0], 1], [c.ex, k]]); };
    const over = (p, k) => { const e = exp(p, k); return e.C !== null && e.N > e.C; };
    const U = tryV(() => cands.find(p => { const e = exp(p, 1); return e.C !== null && e.N < e.C; }));
    let kO = 0;
    const O = tryV(() => cands.find(p => { for (let k = 1; k <= 7; k++) if (over(p, k)) { kO = k; return se.layout(p, 5, { [CU]: k + 1 }, []).ok; } return false; }));
    const eU = tryV(() => exp(U, 1)), eO = tryV(() => exp(O, kO)), eO8 = tryV(() => exp(O, kO + 1));
    const ST = () => [{ id: 'nU', key: U.key, tier: 5, alloc: { [CU]: 1 }, procs: [] }, { id: 'nO', key: O.key, tier: 5, alloc: { [CU]: kO }, procs: [] }];
    const seFB = new StakeEngine(D.buildings, rm, D.planets, null), ENG = { chain: { se, empire }, fb: { se: seFB, empire: new Empire(seFB, rc, D.ships.ships) } };
    // one visitor: saved state -> the strip, both stake cards, the ledger, the bill coverage and what a save writes back
    function page(saved, eng) {
        const box = tabBox(saved), STOP = {}, seen = {}, stakes = ST();
        const base = { rc, stakes, fleets: [], ctx: { galaxy: GX }, items: () => prmItems, statsOf: () => null, intermediates: new Set(), zoneBadge: () => '', pickTier: new Map(), procTier: new Map() };
        const tab = Object.assign(Object.create(box.DeckEmpireTab.prototype), base, { se: eng.se, empire: { ops: (s, f, o) => { seen.ops = o; return eng.empire.ops(s, f, o); }, coverage: (i, s, f, o) => { seen.cov = o; throw STOP; } } });
        try { tab.render(); } catch (e) { if (e !== STOP) throw e; }
        const ops = eng.empire.ops(stakes, [], seen.ops), cov = eng.empire.coverage(prmItems, stakes, [], Object.assign({}, seen.cov, { fleetPerSec: undefined }));
        const t2 = Object.assign(Object.create(box.DeckEmpireTab.prototype), base, { se: eng.se, empire: eng.empire, cov }), src = new Map(cov.sources.map(x => [x.id, x]));
        const out = { strip: box.DeckUI.settingsStrip({ faction: true }), cards: stakes.map(s => t2.stakeCard(s, src.get(s.id))), ledger: box.DeckEmpireMap.prototype.ledgerHTML.call({}, ops, cov), cov: JSON.stringify(cov.rows.map(r => [r.name, r.perHour, r.hours])), keys: Object.keys(box.DeckStore.s).sort() };
        box.DeckStore.save(); out.written = box.writes.length ? Object.keys(JSON.parse(box.writes[box.writes.length - 1][1])).sort() : null;
        // the whole render (the fallback line sits right under the strip)
        const root = { innerHTML: '', querySelector: () => null, addEventListener() { } };
        out.render = (f => { try { return f(); } catch (e) { return 'RENDER THREW ' + e.message; } })(() => { Object.assign(Object.create(box.DeckEmpireTab.prototype), base, { se: eng.se, empire: eng.empire, rm, root, map: null, open: {}, add: { q: '' }, ctx: { galaxy: GX, research }, renderGoalResults() { }, renderPlanetResults() { } }).render(); return root.innerHTML; });
        out.box = box; out.opts = [seen.ops, seen.cov].map(o => Object.keys(o || {}).sort().join(','));
        return out;
    }
    const safe = (s, e) => { try { return page(s, e); } catch (x) { return { error: String(x && x.message || x) }; } };
    const F = safe(undefined, ENG.chain), RF = safe({ richness: false, faction: 'ustur' }, ENG.chain), RT = safe({ richness: true }, ENG.chain);
    const FB = safe(undefined, ENG.fb), FBR = safe({ richness: false }, ENG.fb);
    [F, FB].forEach(x => { if (/^RENDER THREW/.test(x.render || '')) console.log('      ' + x.render); });
    const num = F.box ? F.box.DeckUI.num : String, txt = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const ceil = h => { const m = /<p class="cd-ceil[^"]*" data-ceil="(\w+)" data-ceil-c="(\d+)" data-ceil-n="(\d+)" data-ceil-x="(\d+)">(.*?)<\/p>/.exec(h || ''); return m ? { k: m[1], c: m[2], n: m[3], x: m[4], t: txt(m[5]) } : null; };
    console.log(`      (U ${U && U.name}: N ${eU && eU.N} < C ${eU && eU.C}; O ${O && O.name} with ${kO}: N ${eO && eO.N} > C ${eO && eO.C}, capped ${eO && eO.T})`);
    // (a) the ceiling line, both sides
    const cU = ceil(F.cards && F.cards[0]), cO = ceil(F.cards && F.cards[1]);
    check('N1 (a) under the ceiling: data-ceil under with the module integers C / N / capped = chainExp\'s, and "Raw extraction X of Y per hour - room for Z more" from them',
        () => [cU && cU.k, cU && [cU.c, cU.n, cU.x].join('/'), cU && cU.t],
        ['under', eU && [eU.C, eU.N, eU.T].join('/'), eU && `Raw extraction ${num(perH(eU.T))} of ${num(perH(eU.C))} per hour - room for ${num(perH(eU.C - eU.T))} more.`]);
    check('N2 (a) over the ceiling: "At this planet\'s Tier 5 ceiling: C per hour. The extractors would make N; every raw is scaled to its share (P %). Another extractor adds nothing but rounding."',
        () => [cO && cO.k, cO && [cO.c, cO.n, cO.x].join('/'), cO && cO.t],
        ['at', eO && [eO.C, eO.N, eO.T].join('/'), eO && `At this planet's Tier 5 ceiling: ${num(perH(eO.C))} per hour. The extractors would make ${num(perH(eO.N))}; every raw is scaled to its share (${num(100 * Number(eO.T) / Number(eO.N), 1)} %). Another extractor adds nothing but rounding.`]);
    // the copper row: richness = the bundle's value, rate = one T5 extractor on THIS planet (floor(rate.raw x richInt / 2^48) / 1,024 s)
    const rowOf = h => { const m = /<span class="rk">×([^<·]+?)(?: · cult\.)?<\/span><span class="rt"[^>]*>([^<]+) \/ s<\/span>/.exec(String(h || '').split('cd-alloc-row').find(x => />Copper Ore</.test(x)) || ''); return m ? [m[1].trim(), m[2].trim()] : null; };
    const rowWant = p => { const b = CHAIN_IN.stakeBodies.bodies[p.system + '|' + p.name], v = b.r[cargoIx.get(crow(EXT, 5).extract[0].r)]; return [num(typeof v === 'string' ? Number(BigInt(v)) / 2 ** 48 : Number(v)), num(Number(ps1024(crow(EXT, 5).extract[0].ps) * richBig(v) / Q48) / 1024)]; };
    check('N3 (a) the Copper Ore row of both cards: richness = the bodies bundle\'s value, rate = one Tier 5 extractor here (chain rate.raw x richness, BigInt) per second',
        () => [rowOf(F.cards && F.cards[0]), rowOf(F.cards && F.cards[1])], [tryV(() => rowWant(U)), tryV(() => rowWant(O))]);
    // the bundle and the export agree on every planet's richness today (0 of the stakeable planet-raw pairs differ), so a
    // card showing the export's figure would pass N3: an engine on a bundle copy with U's copper at 3.1 must show 3.1
    const n3b = tryV(() => {
        const SBx = JSON.parse(JSON.stringify(CHAIN_IN.stakeBodies)), i = cargoIx.get(crow(EXT, 5).extract[0].r);
        SBx.bodies[U.system + '|' + U.name].r[i] = 3.1;
        const seX = new StakeEngine(D.buildings, rm, D.planets, { stakeChain: CHAIN_IN.stakeChain, stakeBodies: SBx, StakeOutput: CHAIN_IN.StakeOutput });
        const t = Object.assign(Object.create(F.box.DeckEmpireTab.prototype), { se: seX, empire: new Empire(seX, rc, D.ships.ships), rc, cov: { rows: [] }, intermediates: new Set(), zoneBadge: () => '', pickTier: new Map(), procTier: new Map() });
        return [rowOf(t.stakeCard({ id: 'x', key: U.key, tier: 5, alloc: { [CU]: 1 }, procs: [] }, null)), U.deposits.get(CU).richness];
    });
    check('  N3b on a bundle copy with this planet\'s copper at 3.1 (the export says otherwise): the row shows x3.1 and 3.1 x the chain rate',
        () => n3b, [[num(3.1), num(Number(ps1024(crow(EXT, 5).extract[0].ps) * richBig(3.1) / Q48) / 1024)], tryV(() => U.deposits.get(CU).richness)]);
    // (b) a saved richness changes nothing
    const same = (a, b) => ['strip', 'cards', 'ledger', 'cov'].map(k => JSON.stringify(a[k]) === JSON.stringify(b[k]));
    check('N4 (b) saved richness false / true: strip, both cards, ledger and coverage equal a fresh state, on the chain engine and on the fallback engine',
        () => [RF.error || same(RF, F), RT.error || same(RT, F), FBR.error || same(FBR, FB)], [[true, true, true, true], [true, true, true, true], [true, true, true, true]]);
    check('  the settings object keeps no richness key and a save writes none back (faction is kept: positive control)',
        () => [RF.keys && RF.keys.includes('richness'), RF.written && RF.written.includes('richness'), RF.written && RF.written.includes('faction')], [false, false, true]);
    check('  the options render() hands ops() and coverage() carry no richness (galaxy / fleetPerSec are there: positive control)',
        () => RF.opts, ['galaxy,stats', 'fleetPerSec']);
    // (c) no switch on the strip
    check('N5 (c) the rendered strip (fresh and saved richness false) has no data-richness, no checkbox and no word "richness"; positive control: it holds data-faction',
        () => [F.strip, RF.strip].map(h => [/data-richness/.test(h || ''), /type="checkbox"/.test(h || ''), /richness/i.test(txt(h)), /data-faction=/.test(h || '')]), [[false, false, false, true], [false, false, false, true]]);
    check('  no Empire-tab source says the richness is assumed or renders the switch (deck-store, deck-empire, deck-map)',
        () => ['deck-store.js', 'deck-empire.js', 'deck-map.js'].map(f => { const s = fs.readFileSync(path.join(SRCDIR, f), 'utf8'); return /data-richness|setRichness|Multiply stake output|richness \(assumed/i.test(s); }), [false, false, false]);
    // (d) the fallback: one visible line, no ceiling line; on chain neither
    check('N6 (d) engine without the chain files: the render holds the fallback line once and the cards no ceiling line; on chain: no fallback line, a ceiling line on both cards; positive control: both whole renders hold the strip and the stake cards',
        () => [FB.render && (FB.render.match(/data-fallback/g) || []).length, FB.render && /export's base figures/.test(txt(FB.render)), (FB.cards || []).map(h => /data-ceil/.test(h)), F.render && /data-fallback/.test(F.render), (F.cards || []).map(h => /data-ceil=/.test(h)), [F, FB].map(x => /data-strip/.test(x.render || '') && /class="cd-stake/.test(x.render || ''))],
        [1, true, [false, false], false, [true, true], [true, true]]);
    // the fallback's figures really are base: U's one T5 copper extractor makes the export's rate x 1 (U's richness is
    // 2.3, so a richness-multiplied figure fails), shown in the row's total
    const otOf = h => { const m = /<span class="ot">([^<]*)<\/span>/.exec(String(h || '').split('cd-alloc-row').find(x => />Copper Ore</.test(x)) || ''); return m ? m[1] : null; };
    check('  N6b fallback card: the Copper Ore row total of the 1-extractor stake = the export\'s T5 rate per second, no richness (U\'s export richness is not 1: control)',
        () => [otOf(FB.cards && FB.cards[0]), tryV(() => U.deposits.get(CU).richness !== 1)], [tryV(() => num(seFB.extractorFor(U, CU, 5).resourceExtractionRate[CU]) + ' / s'), true]);
    // (e) the + at the ceiling: enabled, its title says what one more adds (chainExp with 8 vs 7)
    const plus = h => { const m = /<button type="button" data-alloc="nO\|copper-ore\|1" data-t="5" ([^>]*)>/.exec(h || ''); return m ? [/\bdisabled\b/.test(m[1]), (/title="([^"]*)"/.exec(m[1]) || [])[1] || null] : null; };
    const gainO = eO8 && eO ? eO8.T - eO.T : null;
    check('N7 (e) + on the over-ceiling copper row is enabled and titled "...one more Tier 5 Copper Ore extractor adds <nothing | only X per hour (rounding)>..." (X from chainExp 8 vs 7); the under-ceiling + has no such title',
        () => [plus(F.cards && F.cards[1]), /adds (nothing|only)/.test((plus(F.cards && F.cards[0]) || [])[1] || '')],
        [[false, gainO == null ? null : `At this planet's ceiling: one more Tier 5 Copper Ore extractor adds ${gainO > 0n ? `only ${num(perH(gainO))} per hour (rounding)` : 'nothing'} to the stake's raw output.`], false]);
    // auto-fill on the over-ceiling planet stops at the ceiling and says how many slots it left
    const fill = tryV(() => {
        const box = F.box, t = Object.assign(Object.create(box.DeckEmpireTab.prototype), { se, empire, rc, cov: { rows: [{ name: 'Copper Ore', perHour: 0 }] }, intermediates: new Set(), zoneBadge: () => '', pickTier: new Map(), procTier: new Map() });
        const s = { id: 'nF', key: O.key, tier: 5, alloc: {}, procs: [] }; t.refill(s);
        const k = s.alloc[CU] || 0, c = compose(O, 5, k, EXT), h = t.stakeCard(s, null);
        s.alloc = { [CU]: Math.max(0, k - 1) }; const gone = /data-fill-note/.test(t.stakeCard(s, null));
        return { k, capped: exp(O, k).N > exp(O, k).C, prevUnder: !(exp(O, k - 1).N > exp(O, k - 1).C), note: txt((/<p class="rx-note" data-fill-note>(.*?)<\/p>/.exec(h) || [])[1]), free: se.slots[5] - c.used, gone };
    });
    check('N8 auto-fill on the over-ceiling planet: stops at the first extractor count over the ceiling and says "Auto-fill stopped at the ceiling: N slots free." (N = the chain\'s stake slots - the composed layout); the note goes once the stake changes',
        () => fill && [fill.capped, fill.prevUnder, fill.note, fill.gone], [true, true, fill && `Auto-fill stopped at the ceiling: ${fill.free} slot${fill.free === 1 ? '' : 's'} free.`, false]);
}

console.log(`\n${pass} PASS, ${fail} FAIL, ${pend} PENDING${SABOTAGE ? ' (sabotage run: failures are expected)' : ''}`);
process.exit(fail ? 1 : 0);
