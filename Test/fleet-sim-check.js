#!/usr/bin/env node
// fleet-sim-check.js - the Ship Explorer's fleet simulator against the fleets ON CHAIN (2026-11-29).
// Owner rule: the on chain is always right. The simulator's rules for how a fleet combines its ships were fitted on
// the chain's fleets, and its ship values are the hub's; this check holds both against Data/c4-live/latest.json.
//
//   1. the model by hand (add / slowest / longest, quantities, which ship sets a value, missing values)
//   2. chain only: each rule, applied to the chain's own ship rows, gives the chain's fleet value for every fleet that
//      holds more than one kind of ship - and the obvious WRONG rule for the same stat does not
//   3. hub against chain: the hub's value of each ship and configuration, combined by the model, gives the chain's
//      fleet value for every fleet whose ships the hub knows
//   4. the page: fleet-sim.js is on the Ship Explorer page, after app.js
//   5. C4 fleet rules (points per hull size, the fleet-size cap, the research a fleet needs): by hand, then the
//      block's numbers against the chain's research table and combat configuration, then every player fleet on chain
//      against its OWNER's researched nodes - the model may not ask for a node the owner of a real fleet lacks
//
// NOT covered here: the page's own calls (fleetSimValues on the Ship Explorer's nested ship objects, rendering, the
// saved fleet). A reviewer compared fleetSimValues in the running page with the chain's ship rows for all 97 ship +
// configuration pairs in use on 2026-11-29 (20 stats, all within one step); that comparison is not automated.
//
//   node Test/fleet-sim-check.js < /dev/null    exit 0 = all PASS; exit 3 = model PASS but no chain read on this machine
//   node Test/fleet-sim-check.js --mutants        each sabotage of the model must make a check fail
//   node Test/fleet-sim-check.js --show           per stat: fleets compared and the worst difference
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
global.window = global;
const load = f => require(path.join(ROOT, f));
const SIM_PATH = path.join(ROOT, 'ShipExplorer/fleet-sim.js');
const SIM_SRC = fs.readFileSync(SIM_PATH, 'utf8');
const LATEST = path.join(ROOT, 'Data/c4-live/latest.json');
const SHOW = process.argv.includes('--show');

function loadSim(src) { const m = { exports: {} }; new Function('module', 'exports', 'window', 'globalThis', src)(m, m.exports, {}, {}); return m.exports; }

function run(simSource, quiet) {
    let pass = 0, fail = 0; const failed = [];
    const check = (label, ok, got) => { if (ok) pass++; else { fail++; failed.push(label); } if (!quiet) console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (got === undefined ? '' : ': ' + (typeof got === 'string' ? got : JSON.stringify(got)))); };
    let FS;
    try { FS = loadSim(simSource); } catch (e) { check('fleet-sim.js loads', false, String(e)); return { pass, fail, failed, chain: false }; }
    const near = (a, b, t) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= t;

    // ---- 1. the model by hand
    const A = { label: 'A', qty: 2, values: { cargo_capacity: 100, warp_speed: 0.03, max_warp_distance: 5, warp_cool_down: 180, required_crew: 3 } };
    const B = { label: 'B', qty: 1, values: { cargo_capacity: 40, warp_speed: 0.05, max_warp_distance: 7.5, warp_cool_down: 240, required_crew: 5 } };
    const c = FS.combine([A, B]);
    check('hold adds up, quantity counted: 2 x 100 + 40 = 240', c.cargo_capacity && c.cargo_capacity.value === 240, c.cargo_capacity && c.cargo_capacity.value);
    check('crew adds up: 2 x 3 + 5 = 11', c.required_crew && c.required_crew.value === 11, c.required_crew && c.required_crew.value);
    check('warp speed is the slowest ship (0.03), set by ship A', c.warp_speed && c.warp_speed.value === 0.03 && JSON.stringify(c.warp_speed.setBy) === '[0]', c.warp_speed);
    check('warp range is the LONGEST-range ship (7.5), set by ship B', c.max_warp_distance && c.max_warp_distance.value === 7.5 && JSON.stringify(c.max_warp_distance.setBy) === '[1]', c.max_warp_distance);
    check('warp cool-down is the longest (240), not multiplied by quantity', c.warp_cool_down && c.warp_cool_down.value === 240 && FS.combine([Object.assign({}, B, { qty: 5 })]).warp_cool_down.value === 240);
    check('when every ship has the same value no ship is named as setting it', JSON.stringify(FS.combine([A, Object.assign({}, A, { label: 'A2' })]).warp_speed.setBy) === '[]');
    check('the per-ship parts are kept: A gives 200 of the hold, 100 each', (() => { const p = c.cargo_capacity && c.cargo_capacity.parts[0]; return p && p.total === 200 && p.each === 100; })());
    const gaps = FS.combine([A, { label: 'C', qty: 1, values: { cargo_capacity: 7 } }, { label: 'zero', qty: 0, values: { cargo_capacity: 999, warp_speed: 0.001 } }]);
    check('a ship with no number for a stat is left out of it; a row of quantity 0 counts for nothing', gaps.cargo_capacity.value === 207 && gaps.warp_speed.value === 0.03, [gaps.cargo_capacity.value, gaps.warp_speed.value]);
    check('a stat no ship states is not returned; an empty fleet returns nothing', FS.combine([A]).scan_power === undefined && Object.keys(FS.combine([])).length === 0);
    const T = { keys: ['x', 'passenger_capacity'], ships: { H: { Fit: [1, 12], Bare: [1, null], Unstated: [1, 'f'] } } };
    check('passengers: the game\'s value when the table states one, the hull base when the table says the base stays, the formula result otherwise', !!FS.passengers && FS.passengers(T, 'H', 'Fit', 3, 4) === 12 && FS.passengers(T, 'H', 'Bare', 3, 4) === 3 && FS.passengers(T, 'H', 'Unstated', 3, 4) === 4 && FS.passengers(T, 'H', 'Own fit', 3, 4) === 4 && FS.passengers(null, 'H', 'Fit', 3, 4) === 4);
    check('every rule is add, slowest or longest and names a chain stat', FS.RULES.length >= 15 && FS.RULES.every(r => ['add', 'slowest', 'longest'].includes(r.rule) && /^[a-z]+\.[A-Za-z]+$/.test(r.chain)), FS.RULES.length);

    // ---- 5a. C4 fleet rules by hand
    const rq = m => FS.requirements ? FS.requirements(m) : {};
    const one = rq([{ size: 'Small', qty: 1 }]);
    check('one Small hull is 9 points: fits a new player, no research, nothing to spare', one.points === 9 && one.fleetTier === 0 && one.cap === 9 && one.room === 0 && one.sizeNodes.length === 0 && one.fleetNodes.length === 0 && one.councilRank === 0 && one.pilot === 0 && one.atlas === 0, one);
    const two = rq([{ size: 'Small', qty: 2 }]);
    check('two Small hulls are 18 points: Fleet Size Tier 2 (cap 26, 8 to spare), Council Rank level 1, 2 Council Rank points, 700 ATLAS', two.points === 18 && two.fleetTier === 2 && two.cap === 26 && two.room === 8 && two.councilRank === 1 && two.councilRankPoints === 2 && two.pilot === 0 && two.atlas === 700, two);
    check('ten XXS are 10 points: Tier 1 (cap 13) at Council Rank level 0', (() => { const r = rq([{ size: 'XXS', qty: 10 }]); return r.points === 10 && r.fleetTier === 1 && r.cap === 13 && r.councilRank === 0 && r.councilRankPoints === 1; })());
    const mix = rq([{ size: 'Small', qty: 2 }, { size: 'Medium', qty: 1 }]);
    check('2 Small + 1 Medium: 34 points, Tier 3 (49), Medium Ships: Council Rank 2, Pilot 3, 1 Pilot point, 4 nodes = 1,400 ATLAS', mix.points === 34 && mix.fleetTier === 3 && mix.cap === 49 && mix.largest === 'Medium' && mix.councilRank === 2 && mix.pilot === 3 && mix.pilotPoints === 1 && mix.councilRankPoints === 3 && mix.atlas === 1400, mix);
    const cap1 = rq([{ size: 'Capital', qty: 1 }]);
    check('one Capital hull: 36 points, Tier 3; Medium, Large and Capital nodes: Council Rank 4, Pilot 10, 1 + 2 + 3 Pilot points', cap1.points === 36 && cap1.fleetTier === 3 && cap1.sizeNodes.map(n => n.size).join() === 'Medium,Large,Capital' && cap1.councilRank === 4 && cap1.pilot === 10 && cap1.pilotPoints === 6, cap1);
    const ttn = rq([{ size: 'Titan', qty: 1 }]);
    check('one Titan: 128 points, Tier 6 (177), Council Rank 6, Pilot 22, 15 Pilot points, 11 nodes', ttn.points === 128 && ttn.fleetTier === 6 && ttn.cap === 177 && ttn.councilRank === 6 && ttn.pilot === 22 && ttn.pilotPoints === 15 && ttn.sizeNodes.length + ttn.fleetNodes.length === 11, ttn);
    const edge = [rq([{ size: 'XXS', qty: 312 }]), rq([{ size: 'XXS', qty: 313 }]), rq([{ size: 'Capital', qty: 9 }])];
    check('312 points is allowed (Tier 8, nothing over); 313 is one over; nine Capitals (324) are 12 over', edge[0].over === 0 && edge[0].fleetTier === 8 && edge[0].room === 0 && edge[1].over === 1 && edge[2].points === 324 && edge[2].over === 12, edge.map(e => [e.points, e.over, e.fleetTier]));
    check('at a cap exactly the lower tier is enough: 13 points is Tier 1, 14 is Tier 2; 9 needs nothing, 10 needs Tier 1', rq([{ size: 'XXS', qty: 13 }]).fleetTier === 1 && rq([{ size: 'XXS', qty: 14 }]).fleetTier === 2 && rq([{ size: 'XXS', qty: 9 }]).fleetTier === 0 && rq([{ size: 'XXS', qty: 10 }]).fleetTier === 1);
    const odd = rq([{ size: 'Class 8', qty: 2 }, { size: 'XS', qty: 0 }, { size: 'XS', qty: 1 }]);
    check('a hull size with no point value is reported, not counted as zero silently; a row of quantity 0 counts for nothing', odd.points === 4 && JSON.stringify(odd.unknown) === '[0]' && odd.rows.length === 1, odd);

    // ---- 5a2. what a CONFIGURATION asks for (Data/ship-config-research-data.js, generated from the chain)
    const RES = load('Data/ship-config-research-data.js');
    const cn = (h, c) => (FS.configNodes ? FS.configNodes(RES, h, c) : []);
    const rr = m => (FS.requirements ? FS.requirements(m, FS.C4, RES) : {});
    const names = q => (q.nodes || []).map(n => n.name);
    const thrill = rr([{ size: 'Small', qty: 1, nodes: cn('Busan Thrill of Life', 'Tier One') }]);
    check('Busan Thrill of Life / Tier One is NOT "no research": Energy Weapons I, Council Rank 2, Combat 1, one Combat point, 350 ATLAS', thrill.complete === true && names(thrill).join() === 'Energy Weapons I' && thrill.levels['council-rank'] === 2 && thrill.levels.combat === 1 && thrill.spend.combat === 1 && thrill.atlas === 350 && thrill.nodes[0].kind === 'config' && thrill.nodes[0].rows.join() === '0', [names(thrill), thrill.levels, thrill.spend, thrill.atlas]);
    const bare = rr([{ size: 'Small', qty: 1, nodes: cn('Busan Thrill of Life', 'Default') }]);
    check('  the same hull with nothing fitted needs nothing, and the answer is marked complete', bare.complete === true && bare.nodes.length === 0 && bare.atlas === 0 && Object.keys(bare.levels).length === 0, [names(bare), bare.levels]);
    const tap = rr([{ size: 'Medium', qty: 1, nodes: cn('Armstrong IMP Tap', 'Mining Min') }]);
    check('IMP Tap / Mining Min: Tiers 1 and 2 for 16 points, Medium Ships, Mining Rig I and Tractor Beam I: Mining level 3, Pilot 3, Council Rank 2', names(tap).join() === 'Fleet Size - Tier 1,Fleet Size - Tier 2,Medium Ships,Mining Rig I,Tractor Beam I' && tap.levels.mining === 3 && tap.levels.pilot === 3 && tap.levels['council-rank'] === 2 && tap.spend.mining === 2 && tap.spend.pilot === 1 && tap.spend['council-rank'] === 2 && tap.atlas === 1750, [names(tap), tap.levels, tap.spend]);
    check('  a node two rows ask for is listed once, under both rows', (() => { const r = rr([{ size: 'Medium', qty: 1, nodes: cn('Armstrong IMP Tap', 'Mining Min') }, { size: 'Medium', qty: 2, nodes: cn('Armstrong IMP Tap', 'Mining Min') }]); const m = (r.nodes || []).filter(n => n.name === 'Mining Rig I'); return m.length === 1 && m[0].rows.join() === '0,1' && r.spend.mining === 2; })());
    const titanR = rr([{ size: 'Titan', qty: 1, nodes: [37] }]);
    check('with the table a Titan still comes to 11 nodes, Council Rank 6, Pilot 22, 15 Pilot points, 3,850 ATLAS (same as the built-in block)', titanR.nodes.length === 11 && titanR.levels['council-rank'] === 6 && titanR.levels.pilot === 22 && titanR.spend.pilot === 15 && titanR.spend['council-rank'] === 6 && titanR.atlas === 3850 && ttn.atlas === 3850, [titanR.nodes.length, titanR.levels, titanR.spend, titanR.atlas]);
    check('  a node needed first by another is pulled in: Titan Ships alone brings the four size nodes and six fleet tiers before it', (() => { const r = FS.requirements([{ size: 'XXS', qty: 1, nodes: [37] }], FS.C4, RES); return r.nodes.length === 11 && r.nodes.filter(n => n.kind === 'before').length === 10; })());
    const noTable = rq([{ size: 'Small', qty: 1, nodes: cn('Busan Thrill of Life', 'Tier One') }]);
    check('without the table the answer says it is not complete instead of "no research"', noTable.complete === false && rr([{ size: 'Small', qty: 1, nodes: [424242] }]).complete === false, noTable.complete);
    check('the table covers the hub: every hull is known and a configuration it does not list is one that asks for nothing', Object.keys(RES.ships).length >= 40 && RES.meta.configurations === 2928 && cn('Armstrong IMP Tip', 'Default').length === 0 && cn('No such hull', 'x').length === 0, [Object.keys(RES.ships).length, RES.meta.configurations]);

    // ---- 4. the page
    check('the research table is on the Ship Explorer page, before fleet-sim.js', (() => { const h = fs.readFileSync(path.join(ROOT, 'ShipExplorer/index.html'), 'utf8'); return h.indexOf('ship-config-research-data.js') > 0 && h.indexOf('ship-config-research-data.js') < h.indexOf('fleet-sim.js'); })());
    const html = fs.readFileSync(path.join(ROOT, 'ShipExplorer/index.html'), 'utf8');
    check('fleet-sim.js is on the Ship Explorer page, after app.js', html.indexOf('fleet-sim.js') > html.indexOf('src="app.js') && html.indexOf('src="app.js') > 0);
    check('fleet-sim.css is on the page', html.includes('fleet-sim.css'));
    check('the Analytics tab calls the simulator', fs.readFileSync(path.join(ROOT, 'ShipExplorer/app.js'), 'utf8').includes('this.renderFleetSimulator()'));

    if (!fs.existsSync(LATEST)) return { pass, fail, failed, chain: false };

    // ---- 2. chain only
    const L = JSON.parse(fs.readFileSync(LATEST, 'utf8'));
    const K = L.statKeys, D = L.shipDefs;
    const fleets = L.fleets.filter(f => Array.isArray(f.st) && f.types && Object.keys(f.types).length && Object.keys(f.types).every(t => D[t]));
    const mixed = fleets.filter(f => Object.keys(f.types).length > 1);
    check('the chain read has fleets with their stats and ship rows (' + fleets.length + ' fleets, ' + mixed.length + ' of more than one kind)', fleets.length >= 100 && mixed.length >= 50, [fleets.length, mixed.length]);
    check('  no fleet was dropped for a ship row the read does not carry', fleets.length === L.fleets.filter(f => Array.isArray(f.st)).length, L.fleets.length - fleets.length);
    const tol = v => Math.max(1e-4, Math.abs(v) * 2e-4);
    const WRONG = { add: 'longest', slowest: 'longest', longest: 'slowest' };
    const missingKey = FS.RULES.filter(r => K.indexOf(r.chain) === -1).map(r => r.chain);
    check('every rule names a stat the chain read carries', missingKey.length === 0, missingKey);
    const ruleBad = [], wrongAlsoFits = [];
    FS.RULES.forEach(r => {
        const i = K.indexOf(r.chain); if (i === -1) return;
        let bad = 0, wrongOk = 0, telling = 0;
        const wrongRule = [Object.assign({}, r, { rule: WRONG[r.rule] })];
        mixed.forEach(f => {
            const members = Object.keys(f.types).map(t => ({ label: t, qty: f.types[t], values: { [r.key]: D[t].st[i] } }));
            const got = FS.combine(members, [r])[r.key], alt = FS.combine(members, wrongRule)[r.key];
            if (!got || !near(got.value, f.st[i], tol(f.st[i]))) bad++;
            // a fleet can tell the two rules apart only where they give different values for it
            if (got && alt && !near(got.value, alt.value, 2 * tol(f.st[i]))) { telling++; if (near(alt.value, f.st[i], tol(f.st[i]))) wrongOk++; }
        });
        if (bad) ruleBad.push(r.key + ' ' + bad + '/' + mixed.length);
        // the wrong rule must miss on every fleet that can tell the rules apart, and there must be such fleets.
        // Warp speed is the thin one: nearly every hull warps at the same speed, so only a handful of fleets tell.
        if (telling < 3 || wrongOk > 0) wrongAlsoFits.push(r.key + ' ' + wrongOk + '/' + telling);
        if (SHOW && !quiet) console.log('      ' + r.key.padEnd(28) + r.rule.padEnd(8) + ' fits ' + (mixed.length - bad) + '/' + mixed.length + ', the wrong rule fits ' + wrongOk + '/' + telling);
    });
    check('each rule gives the chain\'s fleet value on every mixed fleet (' + FS.RULES.length + ' stats x ' + mixed.length + ' fleets)', ruleBad.length === 0, ruleBad);
    check('  and the wrong rule for the same stat does not (so the fit can fail)', wrongAlsoFits.length === 0, wrongAlsoFits);
    const iW = K.indexOf('movement.maxWarpDistance');
    const shortest = mixed.filter(f => { const v = Object.keys(f.types).map(t => D[t].st[iW]); return Math.min(...v) !== Math.max(...v) && near(f.st[iW], Math.min(...v), tol(f.st[iW])); }).length;
    check('  warp range: no mixed fleet on chain has the range of its SHORTEST-range ship', shortest === 0, shortest);

    // ---- 3. hub against chain
    delete global.shipConfigFinals; global.shipConfigFinals = load('Data/ship-config-finals-data.js');
    const Calc = new Function(fs.readFileSync(path.join(ROOT, 'ShipExplorer/config-calculator.js'), 'utf8') + '\nreturn ShipConfigCalculator;')();
    const copy = o => JSON.parse(JSON.stringify(o));
    const ships = copy(load('Data/ships-data.js').ships), comps = load('Data/ship-components-data.js'), F = load('Data/ship-formulas-data.js'), combat = copy(load('Data/combat-data.js'));
    Calc.applyBareHull(ships, combat.allShips);
    delete require.cache[require.resolve(path.join(ROOT, 'CommandDeck/deck-loadout.js'))]; load('CommandDeck/deck-loadout.js');
    const LO = new window.CommandDeck.Loadout(ships, comps, F, Calc, combat, null);
    const hulls = ships.map(s => s.name).sort((a, b) => b.length - a.length);
    const parse = t => { const b = t.replace(/ Config$/, ''); const h = hulls.find(x => b.startsWith(x + ' ')); return h ? [h, b.slice(h.length + 1)] : null; };
    const valuesOf = new Map();
    const values = t => {
        if (valuesOf.has(t)) return valuesOf.get(t);
        const p = parse(t); let v = null;
        if (p) { try { const s = LO.stats(p[0], p[1]); if (s && s.mod) { v = Object.assign({}, s.mod); v.passengers = FS.passengers(global.shipConfigFinals, p[0], p[1], s.base.passenger_capacity, undefined); } } catch (e) { v = null; } }
        valuesOf.set(t, v); return v;
    };
    let compared = 0, unknown = 0; const worst = {}, miss = {}, configs = new Set();
    fleets.forEach(f => {
        const names = Object.keys(f.types), vs = names.map(values);
        if (vs.some(v => !v)) { unknown++; return; }
        compared++; names.forEach(t => configs.add(parse(t)[1]));
        const got = FS.combine(names.map((t, j) => ({ label: t, qty: f.types[t], values: vs[j] })));
        FS.RULES.forEach(r => {
            const want = f.st[K.indexOf(r.chain)], g = got[r.key] ? got[r.key].value : NaN;
            // the chain stores stats in steps of 1/16384 per ship: allow one step per ship, or half a percent
            const ok = near(g, want, Math.max(Math.abs(want) * 5e-3, (f.ships || names.length) / 16384));
            const rel = want ? Math.abs(g - want) / Math.abs(want) : Math.abs(g - want);
            if (!(rel <= (worst[r.key] || 0))) worst[r.key] = rel;
            if (!ok) (miss[r.key] = miss[r.key] || []).push(names.join(' + ') + ': hub ' + g + ', chain ' + want);
        });
    });
    check('the hub knows the ships of the chain\'s fleets (' + compared + ' fleets compared, ' + unknown + ' not known; ' + configs.size + ' configurations in use)', compared >= 100 && unknown <= fleets.length * 0.05, [compared, unknown]);
    check('  and the fleets in use include fitted ships, not only bare hulls', Array.from(configs).some(x => x !== 'Default'), Array.from(configs).slice(0, 6));
    const missed = Object.keys(miss);
    check('hub ship values combined by the model give the chain\'s fleet value: every stat, every fleet', missed.length === 0, missed.map(k => k + ' ' + miss[k].length + ' (' + miss[k][0] + ')'));
    if (SHOW && !quiet) FS.RULES.forEach(r => console.log('      ' + r.key.padEnd(28) + 'worst difference ' + ((worst[r.key] || 0) * 100).toFixed(3) + ' %' + (miss[r.key] ? '   MISSES ' + miss[r.key].length : '')));

    // ---- 5b. the C4 block against the chain's tables
    const C4 = FS.C4 || { fleetSize: [], shipSize: [], points: {}, chainSize: {}, sizes: [] };
    const cfgDir = path.join(ROOT, 'Data/c4-live/config');
    if (fs.existsSync(path.join(cfgDir, 'research_catalog.json'))) {
        const RC = JSON.parse(fs.readFileSync(path.join(cfgDir, 'research_catalog.json'), 'utf8')).rows, byId = new Map(RC.map(r => [r.id, r]));
        const xp = (r, cat) => (r.xpCosts || []).find(x => x.category === cat) || { costRaw: '0', minimumLevel: 0 };
        const startNode = byId.get(0);
        check('a new player on chain: 9 fleet points, hulls up to Small', startNode && startNode.modifier.fleetSize === C4.startCap && startNode.modifier.maxShipSize === C4.chainSize[C4.startMaxSize], startNode && [startNode.modifier.fleetSize, startNode.modifier.maxShipSize]);
        let run = C4.startCap; const tierBad = [];
        C4.fleetSize.forEach((t, k) => {
            const r = byId.get(t.id); run += t.grant;
            const ok = r && r.name === 'Fleet Size - Tier ' + t.tier && r.modifier.fleetSize === t.grant && run === t.cap && xp(r, 'council-rank').minimumLevel === t.councilRank && xp(r, 'council-rank').costRaw === '1' && r.atlasCost === C4.atlasPerNode && JSON.stringify(r.requiredTagIds) === JSON.stringify([k === 0 ? 0 : C4.fleetSize[k - 1].id]) && (r.xpCosts || []).length === 1;
            if (!ok) tierBad.push(t.tier);
        });
        check('the eight Fleet Size tiers are the chain\'s: grant, running cap, Council Rank level, one point, 350 ATLAS, each needs the one before', C4.fleetSize.length === 8 && tierBad.length === 0, tierBad);
        check('  no other node on chain grants fleet points (God Mode aside)', RC.filter(r => r.modifier && r.modifier.fleetSize && r.id !== 0 && r.id !== 9999 && !C4.fleetSize.some(t => t.id === r.id)).length === 0);
        const sizeBad = [];
        C4.shipSize.forEach((s, k) => {
            const r = byId.get(s.id), need = [k === 0 ? 0 : C4.shipSize[k - 1].id].concat(s.fleetSizeTier ? [s.fleetSizeTier] : []).sort((a, b) => a - b);
            const ok = r && r.name === s.name && r.modifier.maxShipSize === C4.chainSize[s.size] && xp(r, 'council-rank').minimumLevel === s.councilRank && xp(r, 'council-rank').costRaw === '0' && xp(r, 'pilot').minimumLevel === s.pilot && xp(r, 'pilot').costRaw === String(s.pilotPoints) && r.atlasCost === C4.atlasPerNode && JSON.stringify((r.requiredTagIds || []).slice().sort((a, b) => a - b)) === JSON.stringify(need);
            if (!ok) sizeBad.push(s.size);
        });
        check('the five ship-size nodes are the chain\'s: size allowed, Council Rank level, Pilot level and points, 350 ATLAS, what each needs (Titan also Fleet Size Tier 6)', C4.shipSize.length === 5 && sizeBad.length === 0, sizeBad);
        check('  no other node on chain raises the hull size (God Mode aside)', RC.filter(r => r.modifier && C4.sizes.map(z => C4.chainSize[z]).indexOf(r.modifier.maxShipSize) > 2 && r.id !== 9999 && !C4.shipSize.some(s => s.id === r.id)).length === 0);
        const combatCfg = JSON.parse(fs.readFileSync(path.join(cfgDir, 'combat_configuration.json'), 'utf8')).rows[0];
        check('the chain\'s maxFleetSize is 312, the cap of Tier 8', combatCfg.maxFleetSize === C4.maxFleetPoints && C4.fleetSize[7].cap === C4.maxFleetPoints, combatCfg.maxFleetSize);
        // hull sizes: the hub's size word against the chain's ship table
        const chainSizeOf = new Map(); JSON.parse(fs.readFileSync(path.join(cfgDir, 'ship_configurations.json'), 'utf8')).rows.forEach(r => { const p = parse(r.name); if (p) chainSizeOf.set(p[0], r.sizeClass); });
        const hullBad = ships.filter(s => s.manufacturer !== 'Custom').filter(s => C4.chainSize[s.sizeTier] !== chainSizeOf.get(s.name)).map(s => s.name + ' ' + s.sizeTier + '/' + chainSizeOf.get(s.name));
        check('every hull\'s size on this site is its size class on chain (' + chainSizeOf.size + ' hulls)', chainSizeOf.size >= 60 && hullBad.length === 0, hullBad.slice(0, 4));
    } else check('the chain\'s research table is on this machine (Data/c4-live/config)', false, 'missing: node Tools/c4-live/config-snapshot.mjs');

    // ---- 5c. every player fleet on chain against its owner's research
    const SZ = { xxSmall: 'XXS', xSmall: 'XS', small: 'Small', medium: 'Medium', large: 'Large', capital: 'Capital', commander: 'Commander', titan: 'Titan' };
    const ownerOf = new Map((Array.isArray(L.owners) ? L.owners : Object.values(L.owners || {})).map(o => [o.p, o]));
    const playerFleets = L.fleets.filter(f => !f.npc && f.size && ownerOf.get(f.o) && Array.isArray(ownerOf.get(f.o).nodes) && !ownerOf.get(f.o).nodes.includes(9999));
    const membersOf = (f, bump) => Object.entries(f.size).map(([k, q]) => ({ size: SZ[k], qty: q, bump: bump === SZ[k] }));
    let atCap = 0, sizeTold = 0; const lacks = [], rankLow = [];
    playerFleets.forEach(f => {
        const o = ownerOf.get(f.o), q = rq(membersOf(f)), has = new Set(o.nodes);
        const missing = (q.fleetNodes || []).filter(n => n.tier <= q.fleetTier).concat(q.sizeNodes || []).filter(n => !has.has(n.id)).map(n => n.id);
        if (q.over || (q.unknown || []).length || missing.length) lacks.push(f.n + ' ' + q.points + ' pts, missing ' + missing.join());
        const ownCap = C4.startCap + C4.fleetSize.filter(t => has.has(t.id)).reduce((s, t) => s + t.grant, 0);
        if (q.points === ownCap) atCap++;
        if ((q.sizeNodes || []).length) { sizeTold++; if (o.xp && o.xp.pilot && (o.xp.pilot.lvl < q.pilot)) rankLow.push(f.n + ' pilot ' + o.xp.pilot.lvl + ' < ' + q.pilot); }
    });
    check('player fleets on chain with their owner\'s research (' + playerFleets.length + ')', playerFleets.length >= 200, playerFleets.length);
    check('no fleet on chain needs a node its owner lacks: points within the owner\'s cap, hulls within the owner\'s size', playerFleets.length > 0 && lacks.length === 0, lacks.slice(0, 4));
    check('  and the check can bite: fleets sit exactly on their owner\'s cap (' + atCap + '), fleets hold Medium or larger hulls (' + sizeTold + ')', atCap >= 20 && sizeTold >= 20, [atCap, sizeTold]);
    check('  owners of fleets with Medium or larger hulls have the Pilot level the model asks for', sizeTold > 0 && rankLow.length === 0, rankLow.slice(0, 4));

    // ---- 5d. the same fleets with their CONFIGURATIONS: every node the full answer lists, the owner has, and the
    //          owner is at every level it names (Council Rank = owners[].rank, the tracks = owners[].xp)
    const XP = { pilot: 'pilot', combat: 'combat', mining: 'mining', 'data-runner': 'dataRunner', crafting: 'crafting', building: 'building' };
    let fittedFleets = 0, configNodesAsked = 0; const lacks2 = [], low2 = [], stale = [];
    playerFleets.forEach(f => {
        const o = ownerOf.get(f.o), has = new Set(o.nodes);
        const members = Object.keys(f.types).map(t => { const p = parse(t), s = p && ships.find(x => x.name === p[0]); return p && s ? { size: s.sizeTier, qty: f.types[t], nodes: FS.configNodes(RES, p[0], p[1]), cfg: p[1] } : null; });
        if (members.some(m => !m)) { stale.push(f.n); return; }
        const q = FS.requirements(members, FS.C4, RES);
        if (members.some(m => m.cfg !== 'Default')) fittedFleets++;
        configNodesAsked += q.nodes.filter(n => n.kind === 'config' && !FS.C4.shipSize.some(s => s.id === n.id)).length;
        // a tier listed only because the fleet is over nothing: every listed node must be owned
        const miss = q.nodes.filter(n => !has.has(n.id)).map(n => n.name);
        if (!q.complete || miss.length) lacks2.push(f.n + ': ' + miss.join(', '));
        Object.entries(q.levels).forEach(([t, lv]) => { const got = t === 'council-rank' ? o.rank : o.xp && o.xp[XP[t]] ? o.xp[XP[t]].lvl : undefined; if (!(got >= lv)) low2.push(f.n + ' ' + t + ' ' + got + ' < ' + lv); });
    });
    check('with configurations: no fleet on chain needs a node its owner lacks (' + fittedFleets + ' fleets carry a fitted ship)', stale.length === 0 && fittedFleets >= 20 && lacks2.length === 0, lacks2.slice(0, 3).concat(stale.slice(0, 2)));
    check('  and every owner is at the Council Rank and track levels the answer names', low2.length === 0, low2.slice(0, 4));
    check('  the check can bite: fleets on chain do use configurations that ask for research beyond hull size (' + configNodesAsked + ' node asks)', configNodesAsked >= 5, configNodesAsked);
    // the data file is what the chain tables give today
    if (fs.existsSync(path.join(cfgDir, 'ship_configurations.json'))) {
        const gen = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'RefreshData/ship-config-research.mjs'), '--check'], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
        check('Data/ship-config-research-data.js is exactly what the chain\'s ship and research tables give', gen.status === 0, (gen.stdout || '').trim().split('\n').pop() + (gen.stderr || '').trim());
    }
    // one point more on a hull size must push real fleets over their owner's cap (so the five values are exact)
    const loose = (C4.pointsConfirmedOnChain || []).filter(size => {
        const R2 = Object.assign({}, C4, { points: Object.assign({}, C4.points, { [size]: C4.points[size] + 1 }) });
        return !playerFleets.some(f => { const has = new Set(ownerOf.get(f.o).nodes), q = FS.requirements(membersOf(f), R2); return q.over || q.fleetNodes.filter(n => n.tier <= q.fleetTier).some(n => !has.has(n.id)); });
    });
    check('  the points of XXS, XS, Small, Medium and Large are exact: one more on any of them puts a real fleet over its owner\'s cap', (C4.pointsConfirmedOnChain || []).length === 5 && loose.length === 0, loose);
    return { pass, fail, failed, chain: true, generatedAt: L.generatedAt };
}

if (process.argv.includes('--mutants')) {
    const M = [
        ['add ignores the quantity', "parts.push({ i, each, total: r.rule === 'add' ? each * qty : each });", 'parts.push({ i, each, total: each });'],
        ['slowest takes the fastest ship', "value = r.rule === 'slowest' ? Math.min(...parts.map(p => p.each)) : Math.max(...parts.map(p => p.each));", "value = Math.max(...parts.map(p => p.each));"],
        ['longest takes the smallest value', "value = r.rule === 'slowest' ? Math.min(...parts.map(p => p.each)) : Math.max(...parts.map(p => p.each));", "value = Math.min(...parts.map(p => p.each));"],
        ['warp range is the shortest-range ship', "['Travel', 'max_warp_distance', 'movement.maxWarpDistance', 'longest']", "['Travel', 'max_warp_distance', 'movement.maxWarpDistance', 'slowest']"],
        ['warp fuel use is the thirstiest ship, not the sum', "['Travel', 'warp_fuel_consumption', 'movement.warpFuelConsumptionRate', 'add']", "['Travel', 'warp_fuel_consumption', 'movement.warpFuelConsumptionRate', 'longest']"],
        ['scan cool-down adds up', "['Scanning', 'scan_cool_down', 'misc.scanCoolDownSeconds', 'longest']", "['Scanning', 'scan_cool_down', 'misc.scanCoolDownSeconds', 'add']"],
        ['a row of quantity 0 still counts', 'if (!(qty >= 1) || !isNum(each)) return;', 'if (!isNum(each)) return;'],
        ['the ship that sets a value is not named', "if (parts.some(p => p.each !== value)) setBy = parts.filter(p => p.each === value).map(p => p.i);", ''],
        ['passengers ignore the game\'s table', 'if (isNum(row[i])) return row[i];', ''],
        ['a Medium hull costs 15 points', 'Small: 9, Medium: 16, Large: 25', 'Small: 9, Medium: 15, Large: 25'],
        ['a Capital hull costs 35 points', 'Capital: 36, Commander: 49', 'Capital: 35, Commander: 49'],
        ['the fleet cap counts 313 as allowed', 'maxFleetPoints: 312,', 'maxFleetPoints: 313,'],
        ['a tier is needed only above its cap plus one', 'R.fleetSize.find(t => t.cap >= points)', 'R.fleetSize.find(t => t.cap + 1 >= points)'],
        ['a fleet at the starting cap needs Tier 1', 'points <= R.startCap ? null', 'points < R.startCap ? null'],
        ['Medium Ships asks for Pilot 2', "name: 'Medium Ships', councilRank: 2, pilot: 3,", "name: 'Medium Ships', councilRank: 2, pilot: 2,"],
        ['Large Ships asks for Council Rank 2', "name: 'Large Ships', councilRank: 3,", "name: 'Large Ships', councilRank: 2,"],
        ['Titan Ships does not ask for Fleet Size Tier 6', 'pilotPoints: 5, fleetSizeTier: 6 }', 'pilotPoints: 5 }'],
        ['Fleet Size Tier 4 grants 34 points', '{ id: 4, tier: 4, grant: 33, cap: 82,', '{ id: 4, tier: 4, grant: 34, cap: 82,'],
        ['a hull needs only its own size node, not the ones before', 'R.shipSize.filter(n => R.sizes.indexOf(n.size) <= largest)', 'R.shipSize.filter(n => R.sizes.indexOf(n.size) === largest)'],
        ['quantity is ignored in the points', 'points += each * qty;', 'points += each;'],
        ['what a configuration asks for is dropped', "(m.nodes || []).forEach(id => add(id, 'config', i));", ''],
        ['a configuration is read as asking for nothing', 'return i === undefined || !research.sets || !Array.isArray(research.sets[i]) ? [] : research.sets[i];', 'return [];'],
        ['nodes needed first are not pulled in', "if (!list.has(p)) { add(p, 'before'); queue.push(p); }", ''],
        ['a level is the lowest asked, not the highest', 'levels[x[0]] = Math.max(levels[x[0]] || 0, x[1]);', 'levels[x[0]] = Math.min(levels[x[0]] === undefined ? 99 : levels[x[0]], x[1]);'],
        ['points to spend are not added up', 'if (x[2]) spend[x[0]] = (spend[x[0]] || 0) + x[2];', 'if (x[2]) spend[x[0]] = x[2];'],
        ['an unknown node still reads as a complete answer', 'out.complete = false;\n            out.levels = {', 'out.levels = {'],
        ['mining rate reads the food rate from the chain', "['Mining', 'asteroid_mining_rate', 'cargo.miningRate', 'add']", "['Mining', 'asteroid_mining_rate', 'cargo.foodConsumptionRate', 'add']"]
    ];
    let bad = 0;
    M.forEach(([name, a, b]) => {
        if (SIM_SRC.split(a).length !== 2) { console.log('NOT APPLIED  ' + name); bad++; return; }
        const r = run(SIM_SRC.replace(a, b), true);
        if (r.fail === 0) { console.log('SURVIVED     ' + name); bad++; } else console.log('caught       ' + name + '  (' + r.fail + ' failing: ' + r.failed[0].slice(0, 70) + ')');
    });
    console.log(bad ? '\n' + bad + ' mutant(s) not caught' : '\nall ' + M.length + ' mutants caught');
    process.exit(bad ? 1 : 0);
}

const r = run(SIM_SRC, false);
console.log('\n' + r.pass + ' PASS, ' + r.fail + ' FAIL' + (r.chain ? '   (chain read of ' + new Date(r.generatedAt * 1000).toISOString() + ')' : ''));
if (r.fail) process.exit(1);
if (!r.chain) { console.log('NOT CHECKED AGAINST THE CHAIN: Data/c4-live/latest.json is not on this machine (node Tools/c4-live/collector.mjs --once).'); process.exit(3); }
