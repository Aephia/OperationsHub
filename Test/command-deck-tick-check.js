#!/usr/bin/env node
// command-deck-tick-check.js - the claim-stake tick is a fixed one second in the Command Deck (owner, 2026-12-07:
// "1 second is set ... remove any other configs to change it by the user"). Three things are proved on the real tab
// code (deck-store, deck-calc, deck-map, deck-empire, deck-model), driven headless with a localStorage stub:
//   (a) no tab renders a tick control: no data-tick, data-tick-pick, data-use-tick or data-tick-chart in the rendered
//       Ships vs Stakes tab, the settings strip or the ledger, nor anywhere in the CommandDeck sources
//       (positive controls: data-faction / data-calc-tier are found by the same scans)
//   (b) a saved state that still carries a tick (60 s "measured", 7 s "set", junk) loads without error and gives
//       exactly the figures of a fresh state: the Ships vs Stakes HTML, the strip, the ledger, and the stake output
//       the Empire tab asks the model for; no tick key is kept or written back
//   (c) one stake's units per hour = its per-second rate x 3,600, the expected number computed here from the
//       buildings data (extractor and central-hub rates), not read from the page
//
//   node Test/command-deck-tick-check.js < /dev/null      exit 0 = all PASS
//   node Test/command-deck-tick-check.js --src=<dir>       load the CommandDeck scripts from <dir> instead (a copy
//                                                          of an older commit: the NEGATIVE run, which must FAIL)
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
global.window = global;
global.fetch = undefined;                                   // the Ships vs Stakes tab fetches hull art when fetch exists
const srcArg = process.argv.find(a => a.startsWith('--src='));
const SRC = srcArg ? path.resolve(srcArg.slice(6)) : path.join(ROOT, 'CommandDeck');
const load = f => require(path.join(ROOT, f));
const D = {
    buildings: load('Data/buildings-data.js'), ships: load('Data/ships-data.js'), recipes: load('Data/recipes-data.js'),
    resources: load('Data/resources-data.js'), planets: load('Data/planet-data.js')
};
load('ResourcesExplorer/resource-model.js'); load('RecipeExplorer/recipe-model.js'); load('HubExplorer/hub-model.js');
require(path.join(SRC, 'deck-model.js'));
// the engine on the chain (2026-12-07): the page loads these three, StakeEngine reads them off window
const SCH = load('Data/stake-chain-data.js'), SBO = load('Data/stake-bodies-data.js'); load('Utils/StakeOutput.js');
const { StakeEngine, Empire, Galaxy } = window.CommandDeck;
const rm = new window.ResourceModel(D.resources.resources, D.recipes.recipes, D.planets, D.buildings.buildings);
const rc = new window.RecipeModel(rm);
const se = new StakeEngine(D.buildings, rm, D.planets);
const empire = new Empire(se, rc, D.ships.ships);
const GX = new Galaxy(D.planets);
console.log(`(scripts from ${path.relative(ROOT, SRC) || SRC})`);

let pass = 0, fail = 0;
const js = v => { try { return JSON.stringify(v); } catch (e) { return '[unserialisable]'; } };
function check(label, got, want) {
    if (typeof got === 'function') { try { got = got(); } catch (e) { got = 'THREW: ' + e.message; } }   // a throw is a FAIL, not a crash
    const ok = js(got) === js(want);
    if (ok) pass++; else fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: ${js(got)}${ok ? '' : '  (expected ' + js(want) + ')'}`);
}

// ---- the browser side: a localStorage stub, the tab scripts re-required after each saved state
const KEY = 'commandDeck.settings.v1';
let BYTES = {}, WRITES = [];
global.localStorage = { getItem: k => (Object.prototype.hasOwnProperty.call(BYTES, k) ? BYTES[k] : null), setItem: (k, v) => { WRITES.push([k, String(v)]); BYTES[k] = String(v); }, removeItem: k => { delete BYTES[k]; } };
const fresh = f => { const p = path.join(SRC, f); delete require.cache[require.resolve(p)]; require(p); };
const STOP = new Error('stop: coverage options captured');
const cu = se.planets.filter(p => p.stakeable && p.deposits.has('copper-ore') && p.deposits.get('copper-ore').richness === 1 && se.extractorFor(p, 'copper-ore', 5)).sort((a, b) => a.key.localeCompare(b.key))[0];
const STAKES = [{ id: 's1', key: cu.key, tier: 5, alloc: { 'copper-ore': 7 }, procs: [] }];
const prm = rc.recipes.find(r => r.outputName === 'Power Regulation Module'), ITEMS = [{ id: prm.outputId, qty: 100 }];
const root = () => ({ innerHTML: '', addEventListener() { }, querySelector() { return null; }, closest() { return { classList: { contains: () => true } }; } });
const text = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// everything a visitor sees that a tick could reach, for one saved state (null = a fresh browser)
function pageWith(saved) {
    BYTES = saved === undefined ? {} : { [KEY]: typeof saved === 'string' ? saved : JSON.stringify(saved) }; WRITES = [];
    ['deck-store.js', 'deck-map.js', 'deck-empire.js', 'deck-calc.js'].forEach(fresh);
    const Store = window.DeckStore, out = { keys: Object.keys(Store.s).sort() };
    // the Ships vs Stakes tab, rendered whole
    const r = root(); new window.DeckCalcTab(r, { se, empire, rm, loadout: null }).render(); out.calc = r.innerHTML;
    // the Empire tab's settings strip
    out.strip = window.DeckUI.settingsStrip({ faction: true });
    // the options the Empire tab's render() hands the model (captured), then the model run on a fixed stake with them
    const seen = {};
    const tab = Object.assign(Object.create(window.DeckEmpireTab.prototype), {
        stakes: STAKES, fleets: [], ctx: { galaxy: GX }, items: () => ITEMS, statsOf: () => null,
        empire: { ops: (s, f, o) => { seen.ops = o; return empire.ops(s, f, o); }, coverage: (i, s, f, o) => { seen.cov = o; throw STOP; } }
    });
    try { tab.render(); } catch (e) { if (e !== STOP) throw e; }
    const ops = empire.ops(STAKES, [], seen.ops), cov = empire.coverage(ITEMS, STAKES, [], Object.assign({}, seen.cov, { fleetPerSec: undefined }));
    const row = cov.rows.find(x => x.name === 'Copper Ore');
    out.figures = { made: ops.ledger.get('Copper Ore').made, out: ops.stakes[0].out, fuel: ops.stakes[0].fuel, fullIn: ops.stakes[0].fullIn, supply: row.perHour, hours: row.hours };
    // a caller that still passes a tick (review finding 3, 2026-12-07): the model must not take it
    const ops60 = empire.ops(STAKES, [], Object.assign({}, seen.ops, { tick: 60 })), cov60 = empire.coverage(ITEMS, STAKES, [], Object.assign({}, seen.cov, { fleetPerSec: undefined, tick: 60 }));
    out.passedTick = { made: ops60.ledger.get('Copper Ore').made, supply: cov60.rows.find(x => x.name === 'Copper Ore').perHour };
    // the Empire map's ledger
    out.ledger = text(window.DeckEmpireMap.prototype.ledgerHTML.call({}, ops, cov));
    // a save after loading: what is written back
    Store.save(); out.written = WRITES.length ? Object.keys(JSON.parse(WRITES[WRITES.length - 1][1])).sort() : null;
    return out;
}
const safePage = s => { try { return pageWith(s); } catch (e) { return { error: e.message }; } };
const F = safePage(), S60 = safePage({ tick: 60, tickSource: 'measured', richness: true, faction: 'ustur' }), S7 = safePage({ tick: 7, tickSource: 'set' });
const JUNK = safePage({ tick: 'abc', tickSource: '<img src=x onerror=alert(1)>' }), BROKEN = safePage('{"tick": 60, "tickSo');

// ---- (a) no tick control anywhere
const TICK_ATTR = /data-(?:use-)?tick(?:-pick|-chart)?(?![\w-])/g;
const hits = h => (String(h).match(TICK_ATTR) || []).length;
console.log('-- (a) no element with data-tick, data-tick-pick, data-use-tick or data-tick-chart');
check('(a) rendered: Ships vs Stakes tab, settings strip, ledger - tick attributes found', () => [hits(F.calc), hits(F.strip), hits(F.ledger)], [0, 0, 0]);
check('  positive control: the same pages hold data-calc-tier and data-faction (the strip\'s richness switch went 2026-12-07)', () => [/data-calc-tier=/.test(F.calc), /data-faction=/.test(F.strip)], [true, true]);
const SOURCES = fs.readdirSync(SRC).filter(f => /\.(js|html)$/.test(f)).sort();
check('(a) sources: no CommandDeck script or page writes a tick attribute', () => SOURCES.filter(f => hits(fs.readFileSync(path.join(SRC, f), 'utf8'))), []);
check('  positive control: the same scan finds data-faction in deck-store.js and data-calc-tier in deck-calc.js', () => [/data-faction/.test(fs.readFileSync(path.join(SRC, 'deck-store.js'), 'utf8')), /data-calc-tier/.test(fs.readFileSync(path.join(SRC, 'deck-calc.js'), 'utf8'))], [true, true]);
check('  no wording on the rendered pages calls the tick assumed, measured or yours', () => [F.calc, F.strip, F.ledger].map(h => /\btick\b[^.]{0,40}\b(assumed|measured|yours|your tick)|your tick|measure your tick/i.test(text(String(h)))), [false, false, false]);

// ---- (b) a saved tick changes nothing
console.log('-- (b) a saved state carrying a tick gives exactly the figures of a fresh state');
const same = (a, b) => ['calc', 'strip', 'ledger', 'figures'].map(k => js(a[k]) === js(b[k]));
check('(b) saved tick 60, tickSource "measured": Ships vs Stakes HTML, strip, ledger, Empire figures equal a fresh state', () => (S60.error ? S60.error : same(S60, F)), [true, true, true, true]);
check('(b) saved tick 7, tickSource "set": equal a fresh state', () => (S7.error ? S7.error : same(S7, F)), [true, true, true, true]);
check('(b) junk tick / tickSource and a truncated JSON load without error and equal a fresh state', () => [JUNK.error || same(JUNK, F).every(Boolean), BROKEN.error || same(BROKEN, F).every(Boolean)], [true, true]);
check('  the settings object keeps no tick or tickSource key, and a save writes none back', () => [F, S60, S7].map(p => [p.keys, p.written].map(k => (k || []).filter(x => /^tick/.test(x)).length)), [[0, 0], [0, 0], [0, 0]]);
check('  positive control: the settings object and the written bytes do hold gather and faction', () => [F.keys.includes('gather'), (S60.written || []).includes('faction')], [true, true]);

// ---- (c) per hour = per second x 3,600, expected from the data
// 2026-12-07, the engine on the chain: the rates are the chain rows' (Data/stake-chain-data.js) and the stake's copper is
// this planet's richness and Tier 5 ceiling applied to them (Data/stake-bodies-data.js), worked out here with BigInt
console.log('-- (c) one stake: units per hour = per-second rate x 3,600 (expected from the chain rows and the bodies bundle)');
const bRow = id => D.buildings.buildings.find(b => b.id === id);
const CK = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, ''), cRow = b => SCH.buildings[CK(b.name + ' Tier ' + b.tier)];
const extRow = cRow(bRow('copper-ore-extractor-t5')), extRate = Number(extRow.extract[0].ps);
const layout = se.layout(cu, 5, { 'copper-ore': 7 }, []);
const Q48 = 2n ** 48n, body = SBO.bodies[cu.system + '|' + cu.name], cIx = String(SBO.meta.cargo.indexOf('Copper Ore'));
const richBig = v => { if (typeof v === 'string') return BigInt(v); const [a, b = ''] = String(v).split('.'), d = 10n ** BigInt(b.length); return (2n * BigInt(a + b) * Q48 + d) / (2n * d); };
const nomOf = (c, q) => { const m = new Map(); (c.extract || []).forEach(x => { const i = String(SBO.meta.cargo.indexOf(x.r)); if (body.r[i] != null) m.set(x.r, BigInt(q) * BigInt(Math.round(x.ps * 1024)) * richBig(body.r[i]) / Q48); }); return m; };
const nE = nomOf(extRow, 7), nH = nomOf(cRow(bRow(layout.central.id)), 1), nAll = new Map(nE); nH.forEach((v, k) => nAll.set(k, (nAll.get(k) || 0n) + v));
let N = 0n; nAll.forEach(v => { N += v; });
const C = BigInt(body.std[4]) * 1024n / 86400n, cuCap = N > C ? C * (nAll.get('Copper Ore') || 0n) / N : (nAll.get('Copper Ore') || 0n);
const wantH = Number(cuCap) / 1024 * 3600;
console.log(`      (${cu.name}: 7 x ${extRate} + hub at richness ${body.r[cIx]}, N ${N} vs ceiling ${C} per 1,024 s -> copper ${cuCap} -> ${wantH} an hour)`);
check('(c) Empire tab: the T5 stake\'s copper made / h and the plan\'s copper supply / h = (7 x extractor + hub, richness, ceiling) x 3,600', () => [F.figures.made, F.figures.supply].map(v => Math.abs(v - wantH) < 1e-6), [true, true]);
const card = (F.calc || '').split('cd-duel-card stake')[1] || '';
const minesShown = +((card.match(/Mines<\/dt><dd><b>([\d,.]+)<\/b> \/ h/) || [])[1] || 'NaN').replace(/,/g, '');
const kShown = +((card.match(/T5 · (\d+) of \d+ extractors/) || [])[1] || NaN);
// the Ships vs Stakes card (2026-12-07, on the chain): the stake AT ITS CEILING on the tab's reference planet - the
// smallest extractor count whose nominal raw per 1,024 s reaches the planet's Tier 5 ceiling, and that count's Copper
// Ore share after the ceiling. Worked out here from the chain rows and the bundle, on the planet the rule picks
const refP = (se.refPlanet('copper-ore', 5, 'ustur') || {}).planet || null;
const refBody = refP && SBO.bodies[refP.system + '|' + refP.name];
const nomOn = (bd, c, q) => { const m = new Map(); (c.extract || []).forEach(x => { const i = String(SBO.meta.cargo.indexOf(x.r)); if (bd.r[i] != null) m.set(x.r, BigInt(q) * BigInt(Math.round(x.ps * 1024)) * richBig(bd.r[i]) / Q48); }); return m; };
let kWant = null, minesWant = NaN, refC = null;
if (refBody) {
    refC = BigInt(refBody.std[4]) * 1024n / 86400n;
    const hubRow = cRow(bRow(se.layout(refP, 5, { 'copper-ore': 1 }, []).central.id));
    for (let n = 1; n <= 60 && kWant == null; n++) {
        const all = nomOn(refBody, extRow, n); nomOn(refBody, hubRow, 1).forEach((v, k) => all.set(k, (all.get(k) || 0n) + v));
        let tot = 0n; all.forEach(v => { tot += v; });
        if (tot >= refC) { kWant = n; minesWant = Number(tot > refC ? refC * (all.get('Copper Ore') || 0n) / tot : (all.get('Copper Ore') || 0n)) / 1024 * 3600; }
    }
}
console.log(`      (reference planet ${refP ? refP.name : 'none'}: ceiling ${refC} per 1,024 s reached with ${kWant} extractors -> copper ${minesWant} an hour)`);
check('(c) Ships vs Stakes: the T5 copper stake card is the stake at its ceiling on the reference planet - extractor count and "Mines" = its Copper Ore share after the ceiling x 3,600', () => [kShown, Math.abs(minesShown - minesWant) <= 0.5], [kWant, true]);
check('  positive control: the reference planet has a ceiling, it is reached below 60 extractors, and fewer than fit', () => [!!refBody, kWant > 0, minesWant > 0], [true, true, true]);
check('(c) a tick option handed to ops() / coverage() changes nothing (no caller can bring the setting back)', () => [F.passedTick.made === F.figures.made, F.passedTick.supply === F.figures.supply], [true, true]);
check('  positive control: the stake card was found and the expected figure is not zero', () => [card.length > 0, wantH > 0, extRate > 0], [true, true, true]);

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exitCode = fail ? 1 : 0;
