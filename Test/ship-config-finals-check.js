#!/usr/bin/env node
// ship-config-finals-check.js - a saved configuration shows the GAME's stats, not the formula's (2026-11-29).
// Complaint that started it: Armstrong IMP Tip / Mining Min showed 6.388/s where the game mines at 8.905/s.
//
// What is checked, and against what:
//   - the Command Deck's Loadout engine and a Ship Explorer shaped call both return the game's value
//   - the seven SES stats are compared with the ON-CHAIN ship table, an independent source (skipped, and said so,
//     when Data/c4-live/config is not on this machine). The other stats come FROM the chain table, so for them this
//     only proves the plumbing, not the number.
//   - the formula result is still there (details.formulaValue, opts.raw) and still applies to a configuration the table
//     does not know
//   node Test/ship-config-finals-check.js < /dev/null            exit 0 = all PASS
//   node Test/ship-config-finals-check.js --no-finals            NEGATIVE: the table is not loaded; must FAIL
//   node Test/ship-config-finals-check.js --mutants              each sabotage of the calculator must make a check fail
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
global.window = global;
const load = f => require(path.join(ROOT, f));
const NO_FINALS = process.argv.includes('--no-finals');
const FIN = load('Data/ship-config-finals-data.js');

function run(calcSource, quiet) {
    let pass = 0, fail = 0; const failed = [];
    const check = (label, ok, got) => { if (ok) pass++; else { fail++; failed.push(label); } if (!quiet) console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (got === undefined ? '' : ': ' + (typeof got === 'string' ? got : JSON.stringify(got)))); };
    const near = (a, b, t) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= t;
    const Calc = new Function(calcSource + '\nreturn ShipConfigCalculator;')();
    delete global.shipConfigFinals; if (!NO_FINALS) global.shipConfigFinals = FIN;
    const ships = load('Data/ships-data.js').ships, comps = load('Data/ship-components-data.js'), F = load('Data/ship-formulas-data.js'), combat = load('Data/combat-data.js');
    delete require.cache[require.resolve(path.join(ROOT, 'CommandDeck/deck-loadout.js'))]; load('CommandDeck/deck-loadout.js');
    const LO = new window.CommandDeck.Loadout(ships, comps, F, Calc, combat, null);
    const K = 'asteroid_mining_rate';

    // ---- the complaint
    const tip = LO.stats('Armstrong IMP Tip', 'Mining Min');
    check('IMP Tip / Mining Min mines at 8.905/s in the Loadout engine (was 6.388)', near(tip.mod[K], 8.9055, 0.001), tip.mod[K]);
    check('  and the hull base is untouched at 6.207', tip.base[K] === 6.207, tip.base[K]);
    check('  hold 13,276 and tank 6,954 as the game has them', tip.mod.cargo_capacity === 13276 && tip.mod.fuel_capacity === 6954, [tip.mod.cargo_capacity, tip.mod.fuel_capacity]);
    check('IMP Tap / Mining Min mines at 27.50/s', near(LO.stats('Armstrong IMP Tap', 'Mining Min').mod[K], 27.5046, 0.005), LO.stats('Armstrong IMP Tap', 'Mining Min').mod[K]);
    check('IMP Tip / Mining Max mines at 10.91/s', near(LO.stats('Armstrong IMP Tip', 'Mining Max').mod[K], 10.9117, 0.005), LO.stats('Armstrong IMP Tip', 'Mining Max').mod[K]);

    // ---- the calculator itself, on the flat row
    const row = combat.allShips.find(r => r['Ship Name'] === 'Armstrong IMP Tip'), hub = ships.find(s => s.name === 'Armstrong IMP Tip'), cfg = hub.configurations.find(c => c.name === 'Mining Min');
    const c = new Calc({ multiplierStackingMode: 'linear' }), spm = {}; LO.statKeys.forEach(k => { spm[k] = [k]; });
    c.setData({ componentsById: LO.componentsById, componentAttributes: F.componentAttributes, classScalingFormulas: F.classScalingFormulas, tierScalingFormulas: F.tierScalingFormulas, statPathMap: spm, statKeys: LO.statKeys });
    const r = c.calculateModifiedStats(row, cfg);
    check('the formula result is kept beside the game value (6.388038)', r.details[K] && r.details[K].final === true && near(r.details[K].formulaValue, 6.388038, 1e-6), r.details[K] && r.details[K].formulaValue);
    check('opts.raw gives the formula result alone', near(c.calculateModifiedStats(row, cfg, { raw: true }).values[K], 6.388038, 1e-6));
    check('a configuration the table does not know keeps the formula result', near(c.calculateModifiedStats(row, Object.assign({}, cfg, { name: 'My own fit' })).values[K], 6.388038, 1e-6));
    check('no configuration: the bare row comes back', c.calculateModifiedStats(row, null).values[K] === 6.207);
    // a stat the formula moves but the game leaves at the hull base must read the base (the table's null)
    let nulls = 0, nullBad = [];
    for (const s of LO.ships) for (const cf of s.configurations || []) { const fr = FIN.ships[s.name] && FIN.ships[s.name][cf.name]; if (!fr) continue; const raw = c.calculateModifiedStats(s.row, cf, { raw: true }).values, fin = c.calculateModifiedStats(s.row, cf).values; FIN.keys.forEach((k, i) => { if (fr[i] === null && raw[k] !== s.row[k]) { nulls++; if (fin[k] !== s.row[k]) nullBad.push(s.name + '/' + cf.name + '/' + k); } }); }
    check('where the formula moves a stat the game leaves alone, the hull base is shown (' + nulls + ' cases)', nulls > 0 && !nullBad.length, nullBad.slice(0, 3));

    // ---- the Ship Explorer's shape: nested ship, stat paths
    const c2 = new Calc({ multiplierStackingMode: 'linear' });
    c2.setData({ componentsById: LO.componentsById, componentAttributes: F.componentAttributes, classScalingFormulas: F.classScalingFormulas, tierScalingFormulas: F.tierScalingFormulas, statPathMap: { asteroid_mining_rate: ['stats', 'mining', 'asteroidMiningRate'], cargo_capacity: ['stats', 'capacities', 'cargoCapacity'] }, statKeys: ['asteroid_mining_rate', 'cargo_capacity'] });
    const r2 = c2.calculateModifiedStats(hub, cfg);
    check('Ship Explorer shape (nested ship): 8.905/s and 13,276', near(r2.values[K], 8.9055, 0.001) && r2.values.cargo_capacity === 13276, r2.values);
    const thrill = ships.find(s => s.name === 'Busan Thrill of Life');
    check('a bare hull the game rates differently from the export: Busan Thrill of Life / Default 0.1531 (export base 0.0776)', near(c2.calculateModifiedStats(thrill, thrill.configurations.find(x => x.name === 'Default')).values[K], 0.1531, 0.0005));

    // ---- bare hulls: the game's own mining figures replace the export's base at load (copies, so the run stays clean)
    const copy = o => JSON.parse(JSON.stringify(o));
    const bs = [copy(thrill), copy(hub)], br = [copy(combat.allShips.find(x => x['Ship Name'] === 'Busan Thrill of Life')), copy(row)];
    const table = NO_FINALS ? null : FIN;
    const changedHulls = Calc.applyBareHull ? Calc.applyBareHull(bs, br, table) : -1;
    check('bare hull: Busan Thrill of Life mines at 0.1531/s on the card and in the flat row; the export figure 0.0776 is kept', near(bs[0].stats.mining.asteroidMiningRate, 0.1531, 0.0005) && near(br[0].asteroid_mining_rate, 0.1531, 0.0005) && near((bs[0].stats.mining.exportValues || {}).asteroidMiningRate, 0.077587, 1e-6) && near((br[0].export_values || {}).asteroid_mining_rate, 0.077587, 1e-6), [bs[0].stats.mining.asteroidMiningRate, br[0].asteroid_mining_rate]);
    check('  the IMP Tip, whose export base is the game value, is left alone (6.207) and one hull is reported changed', bs[1].stats.mining.asteroidMiningRate === 6.207 && br[1].asteroid_mining_rate === 6.207 && !br[1].export_values && changedHulls === 1, changedHulls);
    const again = Calc.applyBareHull ? Calc.applyBareHull(bs, br, table) : -1;
    check('  applying it twice changes nothing more and keeps the export figure', again === 0 && near(bs[0].stats.mining.asteroidMiningRate, 0.1531, 0.0005) && near(bs[0].stats.mining.exportValues.asteroidMiningRate, 0.077587, 1e-6), again);
    // the whole fleet, as the Command Deck loads it: every bare figure equals the table's Default row
    const allS = copy(ships), allR = copy(combat.allShips); if (Calc.applyBareHull) Calc.applyBareHull(allS, allR, table);
    const iK = FIN.keys.indexOf(K); let bareN = 0; const bareBad = [];
    allS.forEach(s => { const d = FIN.ships[s.name] && FIN.ships[s.name].Default; if (!d) return; bareN++; const r0 = allR.find(x => x['Ship Name'] === s.name); if (!near(s.stats.mining.asteroidMiningRate, d[iK], 1e-9) || !near(r0[K], d[iK], 1e-9)) bareBad.push(s.name); });
    check('  every hull: the bare mining rate equals the game\'s Default figure (' + bareN + ' hulls)', bareN >= 61 && !bareBad.length, bareBad.slice(0, 4));
    // all three mining stats, card and flat row, against the Default row (a swapped or dropped stat shows here)
    const N3 = { asteroid_mining_rate: 'asteroidMiningRate', asteroid_mining_food_rate: 'asteroidMiningFoodRate', asteroid_mining_ammo_rate: 'asteroidMiningAmmoRate' }; let b3 = 0, moved = 0; const b3Bad = [];
    allS.forEach((s, si) => { const d = FIN.ships[s.name] && FIN.ships[s.name].Default; if (!d) return; const r0 = allR.find(x => x['Ship Name'] === s.name); Object.entries(N3).forEach(([k, n]) => { const want = d[FIN.keys.indexOf(k)]; b3++; if (ships[si].stats.mining[n] !== want) moved++; if (s.stats.mining[n] !== want || r0[k] !== want) b3Bad.push(s.name + ' ' + k + ' card ' + s.stats.mining[n] + ' row ' + r0[k] + ' want ' + want); }); });
    check('  every hull, all three mining stats, card and flat row = the Default figure (' + b3 + ' values, ' + moved + ' differ from the export)', b3 >= 183 && moved > 100 && !b3Bad.length, b3Bad.slice(0, 3));

    // ---- the pages are wired: the table is loaded before the calculator, and both apps replace the bare figures at load
    const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const order = f => { const h = read(f), a = h.indexOf('Data/ship-config-finals-data.js'), b = h.indexOf('config-calculator.js'); return a > 0 && b > a; };
    check('Ship Explorer and Command Deck pages load the table before the calculator', order('ShipExplorer/index.html') && order('CommandDeck/index.html'));
    const se = read('ShipExplorer/app.js'), cd = read('CommandDeck/app.js');
    check('both apps call applyBareHull where the ships are loaded, the Command Deck before its models are built', /this\.ships = data\?\.ships \|\| \[\];[\s\S]{0,300}applyBareHull\(this\.ships, null\)/.test(se) && cd.indexOf('applyBareHull(this.ships, window.combatData') > 0 && cd.indexOf('applyBareHull(this.ships, window.combatData') < cd.indexOf('new D.Empire(') && cd.indexOf('applyBareHull(this.ships, window.combatData') < cd.indexOf('new D.Loadout('));

    // ---- every hull and configuration against the on-chain table (independent of SES for the seven SES stats)
    const chainPath = path.join(ROOT, 'Data/c4-live/config/ship_configurations.json');
    if (!fs.existsSync(chainPath)) { if (!quiet) console.log('SKIPPED  the on-chain comparison: no ' + chainPath + ' on this machine'); }
    else {
        const CH = JSON.parse(fs.readFileSync(chainPath, 'utf8')), by = new Map(CH.rows.map(x => [x.name, x]));
        const P = { asteroid_mining_rate: 'cargo.miningRate', asteroid_mining_food_rate: 'cargo.foodConsumptionRate', asteroid_mining_ammo_rate: 'cargo.ammoConsumptionRate', cargo_capacity: 'cargo.cargoCapacity', fuel_capacity: 'cargo.fuelCapacity', loading_rate: 'cargo.loadRate', required_crew: 'misc.requiredCrew' };
        const num = v => (v && typeof v === 'object' ? Number(v.value) : Number(v)), at = (o, p) => p.split('.').reduce((v, k) => (v == null ? v : v[k]), o);
        const agree = (a, b) => Math.abs(a - b) <= Math.max(0.01 * Math.max(Math.abs(a), Math.abs(b)), 1 / 16384) || (Math.abs(a) >= 20 && Math.abs(a - b) <= 0.51);
        let n = 0, rawOff = 0; const bad = [];
        for (const s of LO.ships) for (const cf of s.configurations || []) {
            const cr = by.get(s.name + ' ' + cf.name + ' Config'); if (!cr) continue;
            const st = LO.stats(s.name, cf.name), raw = c.calculateModifiedStats(s.row, cf, { raw: true }).values;
            for (const [k, p] of Object.entries(P)) { const cv = num(at(cr.stats, p)); n++; if (!agree(st.mod[k], cv)) bad.push(s.name + ' / ' + cf.name + ' ' + k + ' hub ' + st.mod[k] + ' chain ' + cv); if (!agree(raw[k], cv)) rawOff++; }
        }
        check('the seven SES stats equal the on-chain table for every hull and configuration (' + n + ' values)', n > 20000 && !bad.length, bad.slice(0, 4));
        check('  positive control: the formula alone misses the chain on thousands of them', rawOff > 5000, rawOff);
        // the thirteen stats taken FROM the chain: this proves the plumbing (table -> calculator -> Loadout), not the number
        const PC = { warp_speed: 'movement.warpSpeed', max_warp_distance: 'movement.maxWarpDistance', warp_fuel_consumption: 'movement.warpFuelConsumptionRate', warp_cool_down: 'movement.warpCoolDownSeconds', warp_spool_time: 'combat.warpSpoolTimeSeconds', warp_lane_speed: 'movement.warpLaneSpeed', subwarp_speed: 'movement.subwarpSpeed', subwarp_fuel_consumption: 'movement.subwarpFuelConsumptionRate', planet_exit_fuel: 'movement.planetExitFuelAmount', scan_power: 'misc.scanPower', scan_cool_down: 'misc.scanCoolDownSeconds', scan_cost: 'misc.scanCost', passenger_capacity: 'misc.passengerCapacity' };
        let nc = 0, rawOffC = 0; const badC = [], seen = new Set();
        for (const s of LO.ships) for (const cf of s.configurations || []) {
            const cr = by.get(s.name + ' ' + cf.name + ' Config'); if (!cr) continue;
            const st = LO.stats(s.name, cf.name), raw = c.calculateModifiedStats(s.row, cf, { raw: true }).values;
            for (const [k, p] of Object.entries(PC)) { if (!FIN.keys.includes(k)) continue; seen.add(k); const cv = num(at(cr.stats, p)); nc++; if (!agree(st.mod[k], cv)) badC.push(s.name + ' / ' + cf.name + ' ' + k + ' hub ' + st.mod[k] + ' chain ' + cv); if (!agree(raw[k], cv)) rawOffC++; }
        }
        check('the ' + seen.size + ' travel and scan stats equal the on-chain table for every hull and configuration (' + nc + ' values)', seen.size === FIN.keys.length - 7 && nc > 30000 && !badC.length, badC.slice(0, 4));
        check('  positive control: the formula alone misses the chain on thousands of those too', rawOffC > 3000, rawOffC);
    }
    return { pass, fail, failed };
}

const SRC = fs.readFileSync(path.join(ROOT, 'ShipExplorer/config-calculator.js'), 'utf8');
if (process.argv.includes('--mutants')) {
    const base = run(SRC, true); if (base.fail) { console.log('the clean run fails; fix that first: ' + base.failed.join(' | ')); process.exit(1); }
    const M = [
        ['the table is never applied', 'const row = opts && opts.raw ? null : this.finalsFor(shipEntry, config);', 'const row = null;'],
        ['opts.raw is ignored', 'const row = opts && opts.raw ? null : this.finalsFor(shipEntry, config);', 'const row = this.finalsFor(shipEntry, config);'],
        ['matched by hull only (any configuration name)', 'const row = hull && hull[config.name];', 'const row = hull && (hull[config.name] || hull[\'Mining Min\']);'],
        ['null leaves the formula value instead of the base', 'const finalValue = v === null ? baseValue : v;', 'const finalValue = v === null ? (result.values[statKey]) : v;'],
        ['the formula value is not kept', 'formulaValue: d.modifiedValue, modifiedValue: finalValue', 'formulaValue: finalValue, modifiedValue: finalValue'],
        ['values not written, only details', 'result.values[statKey] = finalValue;', ''],
        ['hull looked up by the flat name only', "shipEntry['Ship Name'] || shipEntry.name", "shipEntry['Ship Name']"],
        ['bare hull: the card value is not replaced', 'm.exportValues[n] = m[n]; m[n] = v; done.add(s.name);', 'm.exportValues[n] = m[n]; done.add(s.name);'],
        ['bare hull: the flat row is not replaced', 'r.export_values[k] = r[k]; r[k] = v;', 'r.export_values[k] = r[k];'],
        ['bare hull: a second run overwrites the kept export figure', 'if (!b || !m || m.exportValues) return;', 'if (!b || !m) return;'],
        ['bare hull: the export figure is not kept', 'm.exportValues[n] = m[n]; m[n] = v;', 'm[n] = v;'],
        // found by the reviewer (2026-11-29): these four survived the first version of this check
        ['only the seven SES columns are applied, chain values ignored', 'const finalValue = v === null ? baseValue : v;', 'const finalValue = (v === null || i >= 7) ? baseValue : v;'],
        ['bare hull: food and ammo swapped on the cards', "asteroid_mining_food_rate: 'asteroidMiningFoodRate', asteroid_mining_ammo_rate: 'asteroidMiningAmmoRate' };", "asteroid_mining_food_rate: 'asteroidMiningAmmoRate', asteroid_mining_ammo_rate: 'asteroidMiningFoodRate' };"],
        ['bare hull: only the mining rate is applied on the cards', 'const n = NESTED[k]; if (!n ||', "const n = k === 'asteroid_mining_rate' ? NESTED[k] : null; if (!n ||"],
        ['bare hull: only the mining rate is applied in the flat rows', "if (typeof r[k] !== 'number') return; r.export_values[k]", "if (typeof r[k] !== 'number' || k !== 'asteroid_mining_rate') return; r.export_values[k]"]
    ];
    let caught = 0;
    for (const [name, a, b] of M) {
        if (SRC.split(a).length !== 2) { console.log('MUTANT NOT APPLIED  ' + name); continue; }
        const r = run(SRC.replace(a, b), true);
        if (r.fail) caught++;
        console.log((r.fail ? 'caught  ' : 'SURVIVED  ') + name + (r.fail ? '  <- ' + r.failed[0].slice(0, 90) : ''));
    }
    console.log(caught + ' of ' + M.length + ' mutants caught'); process.exit(caught === M.length ? 0 : 1);
}
const r = run(SRC, false);
console.log(r.pass + ' passed, ' + r.fail + ' failed' + (NO_FINALS ? '  (negative run: the table was not loaded)' : ''));
process.exit(r.fail ? 1 : 0);
