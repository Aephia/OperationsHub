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

    // ---- 4. the page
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
