#!/usr/bin/env node
// fleet-sim-check.js - the Ship Explorer's fleet simulator against the fleets ON CHAIN (2026-11-29).
// Owner rule: the on chain is always right. The simulator's rules for how a fleet combines its ships were fitted on
// the chain's fleets, and its ship values are the hub's; this check holds both against Data/c4-live/latest.json.
//
//   1. the model by hand (add / slowest / lowest / longest, quantities, which ship sets a value, missing values);
//      1b. the combat rules (2026-12-02): values only from Data/ship-config-combat-data.js, a ship it lacks makes the
//      fleet value unknown, positive controls Armstrong IMP Tip / Default and The Last Stand mk. VIII ammo (exact);
//      crit chance: the table holds only 0 and 1/64 (so "lowest ship" = "rounded-down average" for every fleet)
//   2. chain only: each rule, applied to the chain's own ship rows, gives the chain's fleet value for every fleet that
//      holds more than one ship (mixed fleets, and fleets of one kind holding several - the only fleets that prove
//      energy, heat and superchill damage and four counters) - and the obvious WRONG rule, computed by this file and
//      not by the model, does not; crit: both candidate rules agree on every fleet; the one-kind mark matches the read
//   3. the page's values against chain: each ship and configuration's values through FleetSim.valuesFor (the page's
//      own path: hub values, then every rule from the chain table), combined by the model, give the chain's fleet value
//      for every fleet, every stat, within max(1e-4, 2e-4 relative) (combat integers EXACTLY); per configuration in
//      use on chain, valuesFor equals the chain's ship row for all 40 rules; NEGATIVE control: with the table's older
//      stats switched off (hub decimals) the food rate misses on > 100 fleets. The table is current and equals the
//      snapshot exactly. 3b: the generator refuses bad snapshots (temp copies)
//   4. the page: fleet-sim.js is on the Ship Explorer page, after app.js and the combat table; 4b runs the page part
//      against a stand-in Ship Explorer whose export says other combat numbers, and reads the fleet table it renders:
//      every combat label against the table, zero rows hidden, crit as a percentage with no ship highlighted, the
//      one-kind mark, "vs nothing fitted" per row ("new: N" from zero), "-" for a ship the table lacks
//   5. C4 fleet rules (points per hull size, the fleet-size cap, the research a fleet needs): by hand, then the
//      block's numbers against the chain's research table and combat configuration, then every player fleet on chain
//      against its OWNER's researched nodes - the model may not ask for a node the owner of a real fleet lacks
//
// NOT covered here: the page's own calls on the REAL Ship Explorer (getModifiedStatsForConfig on its nested ship
// objects, the saved fleet); 4b runs the page part on a stand-in, and section 3 feeds valuesFor the hub values of
// CommandDeck's Loadout (the calculator the page uses), not of app.js itself.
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
    check('every rule is add, slowest, lowest or longest and names a chain stat', FS.RULES.length >= 15 && FS.RULES.every(r => ['add', 'slowest', 'lowest', 'longest'].includes(r.rule) && /^[a-z]+\.[A-Za-z]+$/.test(r.chain)), FS.RULES.length);

    // ---- 1b. combat rules by hand: the chain's table only, a whole-fleet value or none
    const CR = FS.RULES.filter(r => r.src === 'chain');
    const rule = k => FS.RULES.find(r => r.key === k) || {};
    check('combat rules: 20 stats from the chain table, keyed by the chain stat, each with a plain label and no chain key on it', CR.length === 20 && CR.every(r => r.key === r.chain && r.whole === true && r.label && !/[._]/.test(r.label)), CR.map(r => r.key + '|' + r.label).slice(0, 3));
    check('  hull points, shields, damage, repair and ammo capacity add; crit chance takes the lowest ship; shield break delay the longest', ['combat.hp', 'combat.sp', 'combat.shieldRechargeRate', 'combat.ap', 'combat.apRegenRate', 'combat.damageKinetic', 'combat.damageEnergy', 'combat.repairRate', 'combat.lootRate', 'cargo.ammoCapacity'].every(k => rule(k).rule === 'add') && rule('combat.critChance').rule === 'lowest' && rule('combat.shieldBreakDelaySeconds').rule === 'longest');
    // the labels are pinned HERE, not read from the model: a label on the wrong stat must fail (4b reads every row by these)
    const LABEL = { 'combat.hp': 'Hull Points', 'combat.sp': 'Shield Points', 'combat.shieldRechargeRate': 'Shield Recharge Rate', 'combat.shieldBreakDelaySeconds': 'Shield Break Delay (s)', 'combat.ap': 'Ability Power', 'combat.apRegenRate': 'Ability Power Regen', 'combat.damageKinetic': 'Kinetic Damage', 'combat.damageEnergy': 'Energy Damage', 'combat.damageHeat': 'Heat Damage', 'combat.damageSuperchill': 'Superchill Damage', 'combat.critChance': 'Crit Chance', 'combat.counterFlare': 'Flare Counter', 'combat.counterEnergyCapacitor': 'Energy Capacitor Counter', 'combat.counterFireSuppressor': 'Fire Suppressor Counter', 'combat.counterWarmingPlates': 'Warming Plates Counter', 'combat.repairRate': 'Repair Rate', 'combat.repairAbility': 'Repair Ability', 'combat.lootRate': 'Loot Rate', 'cargo.ammoCapacity': 'Ammo Capacity', 'combat.ammoConsumptionRate': 'Ammo Use in Combat' };
    const ONE_KIND = ['combat.damageEnergy', 'combat.damageHeat', 'combat.damageSuperchill', 'combat.counterFlare', 'combat.counterEnergyCapacitor', 'combat.counterFireSuppressor', 'combat.counterWarmingPlates'];
    check('  labels in Title Case as the site\'s ("Hull Points", not "Hit points"); the seven stats proven only on one-kind fleets are marked oneKind; only crit chance is allShips', CR.every(r => LABEL[r.key] === r.label) && CR.filter(r => r.oneKind).map(r => r.key).join() === ONE_KIND.join() && CR.filter(r => r.allShips).map(r => r.key).join() === 'combat.critChance', CR.filter(r => LABEL[r.key] !== r.label).map(r => r.key + '=' + r.label));
    check('  left out: crit multiplier, repair cost, repair efficiency, hit chance, EMP / gray goo / shockwave damage', ['combat.critMultiplier', 'combat.repairCost', 'combat.repairEfficiency', 'combat.hitChance', 'combat.damageEmp', 'combat.damageGraygoo', 'combat.damageShockwave'].every(k => !FS.RULES.some(r => r.chain === k)));
    const X = { label: 'X', qty: 3, values: { 'combat.hp': 785, 'combat.critChance': 0.015625, 'combat.shieldBreakDelaySeconds': 34 } };
    const Y = { label: 'Y', qty: 1, values: { 'combat.hp': 100, 'combat.critChance': 0, 'combat.shieldBreakDelaySeconds': 44 } };
    const cc = FS.combine([X, Y]);
    check('hull points add with quantity: 3 x 785 + 100 = 2,455', cc['combat.hp'] && cc['combat.hp'].value === 2455, cc['combat.hp']);
    check('crit chance is the LOWEST ship (0), set by ship Y; shield break delay the longest (44)', cc['combat.critChance'] && cc['combat.critChance'].value === 0 && JSON.stringify(cc['combat.critChance'].setBy) === '[1]' && cc['combat.shieldBreakDelaySeconds'].value === 44, [cc['combat.critChance'], cc['combat.shieldBreakDelaySeconds'] && cc['combat.shieldBreakDelaySeconds'].value]);
    const unk = FS.combine([X, { label: 'Z', qty: 2, values: { cargo_capacity: 5 } }]);
    check('a ship the combat table does not know makes the fleet value unknown (null, partial), never the sum of the others; a hub stat still sums', unk['combat.hp'] && unk['combat.hp'].value === null && unk['combat.hp'].partial === true && unk['combat.hp'].parts.length === 1 && unk.cargo_capacity.value === 10, unk['combat.hp']);
    check('  a fleet no ship of which is in the table still shows the combat rows as unknown; a row of quantity 0 is not counted', (() => { const z = FS.combine([{ label: 'Z', qty: 1, values: {} }]); const q0 = FS.combine([X, { label: 'Z', qty: 0, values: {} }]); return z['combat.hp'] && z['combat.hp'].value === null && q0['combat.hp'].value === 2355; })());
    const TT = { keys: ['combat.hp', 'cargo.ammoCapacity'], ships: { H: { Default: [785, 11610], Bad: [1, 'x'] } } };
    check('chainValues: the table row by chain key; {} for an unknown hull, configuration or missing table; a non-number is left out', !!FS.chainValues && JSON.stringify(FS.chainValues(TT, 'H', 'Default')) === '{"combat.hp":785,"cargo.ammoCapacity":11610}' && JSON.stringify(FS.chainValues(TT, 'H', 'Nope')) === '{}' && JSON.stringify(FS.chainValues(TT, 'Q', 'Default')) === '{}' && JSON.stringify(FS.chainValues(undefined, 'H', 'Default')) === '{}' && JSON.stringify(FS.chainValues(TT, 'H', 'Bad')) === '{"combat.hp":1}');
    const CT = load('Data/ship-config-combat-data.js');
    const tipC = FS.chainValues ? FS.chainValues(CT, 'Armstrong IMP Tip', 'Default') : {};
    check('positive control, the chain table: Armstrong IMP Tip / Default has hp 785, sp 321, AP 22, shield recharge 2.65625, shield break delay 34, ammo capacity 11,610', tipC['combat.hp'] === 785 && tipC['combat.sp'] === 321 && tipC['combat.ap'] === 22 && tipC['combat.shieldRechargeRate'] === 2.65625 && tipC['combat.shieldBreakDelaySeconds'] === 34 && tipC['cargo.ammoCapacity'] === 11610, tipC);
    check('  the table holds every combat rule\'s stat and every configuration on chain (' + (CT.meta && CT.meta.configurations) + ')', CR.every(r => CT.keys.indexOf(r.key) !== -1) && CT.meta.configurations === 2928 && CT.meta.hullsNotOnChain.length === 0, CR.filter(r => CT.keys.indexOf(r.key) === -1).map(r => r.key));
    check('  every rule\'s chain stat is a table key, and the table\'s keys are exactly the rules\' (one list: the generator reads them from fleet-sim.js)', FS.RULES.length === 40 && FS.RULES.every(r => CT.keys.indexOf(r.chain) !== -1) && CT.keys.join() === FS.RULES.map(r => r.chain).join(), FS.RULES.filter(r => CT.keys.indexOf(r.chain) === -1).map(r => r.chain));
    const airC = FS.chainValues ? FS.chainValues(CT, 'Fimbul Airbike', 'Default') : {};
    check('  positive control, an older stat: Fimbul Airbike / Default food rate is 11/16384 = 0.00067138671875 (the hub says 0.0007), warp range 1.75, subwarp speed 182/65536', airC['cargo.foodConsumptionRate'] === 0.00067138671875 && airC['movement.maxWarpDistance'] === 1.75 && airC['movement.subwarpSpeed'] === 182 / 65536, [airC['cargo.foodConsumptionRate'], airC['movement.maxWarpDistance'], airC['movement.subwarpSpeed']]);
    // valuesFor by hand: the page's own value path
    const VT = { keys: ['cargo.foodConsumptionRate', 'misc.passengerCapacity', 'combat.hp'], ships: { H: { Default: [0.5, 7, 100] } } };
    const vf = FS.valuesFor ? FS.valuesFor({ asteroid_mining_food_rate: 0.7, cargo_capacity: 3, passengers: 1, 'combat.hp': 999 }, VT, 'H', 'Default', { finals: null, base: 0 }) : { values: {}, hubKeys: [] };
    check('valuesFor: the table\'s number replaces the hub\'s under the page key (food rate 0.5 not 0.7, passengers 7 from misc.passengerCapacity), combat from the table only; a stat the table lacks keeps the hub value and is listed', vf.values.asteroid_mining_food_rate === 0.5 && vf.values.passengers === 7 && vf.values['combat.hp'] === 100 && vf.values.cargo_capacity === 3 && vf.hubKeys.join() === 'cargo_capacity', [vf.values, vf.hubKeys]);
    const vn = FS.valuesFor ? FS.valuesFor({ asteroid_mining_food_rate: 0.7, 'combat.hp': 999 }, VT, 'H', 'Other', null) : { values: {}, hubKeys: [] };
    check('  no table row: the hub values stay and are all listed (so the page marks the ship); combat is unknown, never the export\'s', vn.values.asteroid_mining_food_rate === 0.7 && vn.values['combat.hp'] === undefined && vn.hubKeys.join() === 'asteroid_mining_food_rate', [vn.values, vn.hubKeys]);
    const vp = FS.valuesFor ? FS.valuesFor({ passengers: 4 }, null, 'H', 'Fit', { finals: T, base: 3 }) : { values: {} };
    check('  the passengers bridge still applies when the chain table has no row (game table 12 over formula 4)', vp.values.passengers === 12, vp.values.passengers);
    const standC = FS.chainValues ? FS.chainValues(CT, 'Busan The Last Stand mk. VIII', 'Default') : {};
    check('  positive control, exact integers: Busan The Last Stand mk. VIII / Default ammo capacity is 132,666,440 exactly (7-digit rounding wrote 132,666,400)', standC['cargo.ammoCapacity'] === 132666440, standC['cargo.ammoCapacity']);
    // crit chance: "lowest ship" and "count-weighted mean rounded down to 1/64" agree on every fleet that can be built
    // only while the table holds no crit value but 0 and 1/64. The day it does, the rule must be decided again.
    const critVals = new Set(); Object.values(CT.ships).forEach(cs => Object.values(cs).forEach(row => critVals.add(row[CT.keys.indexOf('combat.critChance')])));
    check('  crit chance: the table holds only 0 and 1/64, so the lowest ship and the rounded-down average agree on every fleet you can build (' + Array.from(critVals).join(', ') + ')', critVals.size === 2 && critVals.has(0) && critVals.has(1 / 64), Array.from(critVals));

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
    check('the combat table is on the Ship Explorer page, before fleet-sim.js', html.indexOf('ship-config-combat-data.js') > 0 && html.indexOf('ship-config-combat-data.js') < html.indexOf('fleet-sim.js'));

    // ---- 4b. the page part, run against a stand-in for the Ship Explorer: the export says hit points 999 and ammo
    //          1161 for every ship; the page must show the chain table's values, and "-" for a hull the table lacks
    const page = (() => {
        try {
            const win = { document: { addEventListener() {} }, shipConfigCombat: CT, shipConfigFinals: null, shipConfigResearch: RES, localStorage: { getItem: () => null, setItem() {} } };
            function ShipExplorer() {}
            ShipExplorer.prototype.getModifiedStatsForConfig = () => ({ values: { hit_points: 999, shield_points: 999, ammo_capacity: 1161, 'combat.hp': 999, cargo_capacity: 50, asteroid_mining_food_rate: 0.0007 } });
            ShipExplorer.prototype.getBaseStatValue = () => 0;
            ShipExplorer.prototype.getStatLabel = k => 'LBL:' + k;
            new Function('module', 'exports', 'window', 'globalThis', 'ShipExplorer', simSource)({ exports: {} }, {}, win, win, ShipExplorer);
            const app = new ShipExplorer();
            app.componentDataLoaded = true;
            const cfgs = n => n.map(name => ({ name }));
            app.ships = [{ name: 'Armstrong IMP Tip', sizeTier: 'XS', configurations: cfgs(['Default']) }, { name: 'Armstrong IMP Tap', sizeTier: 'Medium', configurations: cfgs(['Default', 'Mining Min']) }, { name: 'Not On Chain', sizeTier: 'Small', configurations: cfgs(['Default']) }];
            const v = app.fleetSimValues(app.ships[0], 'Default');
            app._fleetSim = { rows: [{ ship: 'Armstrong IMP Tip', config: 'Default', qty: 2 }, { ship: 'Armstrong IMP Tap', config: 'Mining Min', qty: 1 }] };
            const known = app.renderFleetSimResult();
            app._fleetSim = { rows: [{ ship: 'Armstrong IMP Tip', config: 'Default', qty: 2 }, { ship: 'Not On Chain', config: 'Default', qty: 1 }] };
            const part = app.renderFleetSimResult();
            // every combat stat non-zero somewhere: for each stat the first configuration in the table that has it,
            // quantity = row number, so the fleet values differ from each other and a label on the wrong stat shows
            const kc = k => CT.keys.indexOf(k), allRows = [];
            Object.keys(LABEL).forEach(k => {
                if (allRows.some(r => CT.ships[r.ship][r.config][kc(k)])) return;
                for (const [h, cs] of Object.entries(CT.ships)) { const c = Object.keys(cs).find(n => cs[n][kc(k)] > 0); if (c) { allRows.push({ ship: h, config: c, qty: allRows.length + 1 }); break; } }
            });
            const shipsOf = rows => { const m = new Map(); rows.forEach(r => { if (!m.has(r.ship)) m.set(r.ship, new Set(['Default'])); m.get(r.ship).add(r.config); }); return Array.from(m, ([name, cs]) => ({ name, sizeTier: 'Small', configurations: cfgs(Array.from(cs)) })); };
            const render = rows => { app.ships = shipsOf(rows); app._fleetSim = { rows }; return app.renderFleetSimResult(); };
            const all = render(allRows);
            // "vs nothing fitted": a superchill-fitted hull x 6 and a mining hull, against the same hulls' Default
            const supK = kc('combat.damageSuperchill'), sup = Object.entries(CT.ships).map(([h, cs]) => [h, Object.keys(cs).find(n => cs[n][supK] > 0 && cs.Default && cs.Default[supK] === 0)]).find(x => x[1]);
            const deltaRows = [{ ship: sup[0], config: sup[1], qty: 6 }, { ship: 'Armstrong IMP Tap', config: 'Mining Min', qty: 1 }];
            const delta = render(deltaRows);
            // crit: two crit hulls (the fleet has it), and a crit hull with one that has none (the fleet has none)
            const critK = kc('combat.critChance'), critHull = Object.keys(CT.ships).find(h => CT.ships[h].Default && CT.ships[h].Default[critK] > 0);
            const crit = render([{ ship: critHull, config: 'Default', qty: 2 }]);
            const critMix = render([{ ship: critHull, config: 'Default', qty: 1 }, { ship: 'Armstrong IMP Tip', config: 'Default', qty: 1 }]);
            // the older rows: the export says food rate 0.0007 and hold 50 for every ship; the page must show the table's
            const airRows = [{ ship: 'Fimbul Airbike', config: 'Default', qty: 2 }, { ship: 'Armstrong IMP Tap', config: 'Mining Min', qty: 1 }];
            const air = render(airRows);
            return { v, known, part, all, allRows, delta, deltaRows, crit, critMix, critHull, air, airRows, fmt: x => app.fleetSimFormat(x) };
        } catch (e) { return { err: String(e && e.stack || e) }; }
    })();
    const rowHtml = (h, label) => { const s = (h || '').indexOf('<td class="fs-stat">' + label + '</td>'); return s === -1 ? null : h.slice(s, h.indexOf('</tr>', s)); };
    const rowText = (h, label) => { const m = (rowHtml(h, label) || '').match(/<td class="fs-fleet"[^>]*>([^<]*)<\/td>/); return m ? m[1] : null; };
    const deltaText = (h, label) => { const m = (rowHtml(h, label) || '').match(/<td class="fs-delta[^"]*"[^>]*>([^<]*)<\/td>/); return m ? m[1] : null; };
    const cellsOf = (h, label) => Array.from((rowHtml(h, label) || '').matchAll(/<td class="fs-cell([^"]*)"[^>]*>(.*?)<\/td>/g)).map(m => ({ cls: m[1], text: m[2] }));
    // the test's OWN combination and format, from the table and the pinned label map (not the model's combine)
    const ruleOf = k => (k === 'combat.shieldBreakDelaySeconds' ? 'longest' : k === 'combat.critChance' ? 'lowest' : 'add');
    const fleetVal = (rows, k) => { const vs = rows.map(r => ({ v: CT.ships[r.ship][r.config][CT.keys.indexOf(k)], q: r.qty })); const rl = ruleOf(k); return rl === 'add' ? vs.reduce((s, x) => s + x.v * x.q, 0) : rl === 'longest' ? Math.max(...vs.map(x => x.v)) : Math.min(...vs.map(x => x.v)); };
    const txt = (k, v) => (k === 'combat.critChance' ? page.fmt(v * 100) + '%' : page.fmt(v));
    check('the page reads combat values from the chain table, not the export: IMP Tip / Default hull points 785, ammo capacity 11,610; and the hold from the table too (9,323), not the export\'s 50', !page.err && page.v['combat.hp'] === 785 && page.v['cargo.ammoCapacity'] === 11610 && page.v.cargo_capacity === 9323, page.err || [page.v['combat.hp'], page.v['cargo.ammoCapacity'], page.v.cargo_capacity]);
    // the older rows on the page: 2 x Fimbul Airbike / Default + IMP Tap / Mining Min, against a hand sum of the table
    const airSum = k => (page.airRows || []).reduce((s, r) => s + CT.ships[r.ship][r.config][CT.keys.indexOf(k)] * r.qty, 0);
    const airCells = page.err ? [] : cellsOf(page.air, 'LBL:asteroid_mining_food_rate');
    check('  the older rows on the page are the table\'s: the Airbike\'s food rate cell reads 0.0006714 each (not the export\'s 0.0007), the fleet\'s is the hand sum of the table', !page.err && airCells.length === 2 && /<small>0\.0006714 each<\/small>/.test(airCells[0].text) && rowText(page.air, 'LBL:asteroid_mining_food_rate') === page.fmt(airSum('cargo.foodConsumptionRate')) && rowText(page.air, 'LBL:cargo_capacity') === page.fmt(airSum('cargo.cargoCapacity')), page.err || [airCells.map(c => c.text), rowText(page.air, 'LBL:asteroid_mining_food_rate'), page.fmt(airSum('cargo.foodConsumptionRate'))]);
    const hubMarks = h => (h || '').match(/<th class="fs-member"[^>]*>.*?<\/th>/g) || [];
    check('  a hull the table has no row for is marked "hub" on its column, with a title; the table\'s ships are not (positive control: 2 x IMP Tip + Not On Chain)', !page.err && (() => { const p = hubMarks(page.part); return p.length === 2 && !/fs-hubrow/.test(p[0]) && /class="fs-hubrow" title="The chain[^"]*no row/.test(p[1]) && /marked "hub"/.test(page.part) && !/fs-hubrow|marked "hub"/.test(page.known) && rowText(page.part, 'LBL:cargo_capacity') === page.fmt(2 * 9323 + 50); })(), page.err || hubMarks(page.part));
    const tapC = FS.chainValues ? FS.chainValues(CT, 'Armstrong IMP Tap', 'Mining Min') : {};
    const wantHp = (2 * 785 + tapC['combat.hp']).toLocaleString('en-US');
    check('  the fleet table, 2 x IMP Tip + 1 x IMP Tap / Mining Min: "Hull Points" = 2 x 785 + ' + tapC['combat.hp'] + ' = ' + wantHp + ', "Shield Break Delay (s)" the longest, no chain key or export label shown', !page.err && rowText(page.known, 'Hull Points') === wantHp && rowText(page.known, 'Shield Break Delay (s)') === String(Math.max(34, tapC['combat.shieldBreakDelaySeconds'])) && !/LBL:combat|LBL:cargo\.ammo|>combat\./.test(page.known), page.err || [rowText(page.known, 'Hull Points'), rowText(page.known, 'Shield Break Delay (s)')]);
    check('  a hull the chain table lacks: the fleet\'s "Hull Points" is "-", not 1,570 or an export number; hub stats still show', !page.err && rowText(page.part, 'Hull Points') === '-' && /not in that table/.test(page.part) && /LBL:cargo_capacity/.test(page.part), page.err || rowText(page.part, 'Hull Points'));
    check('  and that ship\'s own cell reads "-", not 0; the known ship\'s cell is its number (positive control)', !page.err && (() => { const c = cellsOf(page.part, 'Hull Points'); return c.length === 2 && c[1].text === '-' && /fs-none/.test(c[1].cls) && c[0].text.startsWith('1,570'); })(), !page.err && cellsOf(page.part, 'Hull Points'));
    check('  the footnote no longer says combat is not shown, and names what is left out', !page.err && !/Combat stats and ammo capacity are not shown/.test(page.known) && /crit multiplier, repair cost and repair efficiency/.test(page.known) && /chain's ship table of 20\d\d-\d\d-\d\d/.test(page.known));
    check('  the footnote says every row is the chain\'s value and that the hub\'s ship pages show design values the chain rounds; no chain key names', !page.err && /Every row is the chain's value for the ship and its configuration/.test(page.known) && /hub's ship pages show the game's design values, which the chain rounds/.test(page.known) && !/game's own value/.test(page.known) && !/[a-z]+\.[a-z]+[A-Z]\w*/.test((page.known.match(/<p class="fs-foot">[\s\S]*?<\/p>/g) || []).join('')));
    // every combat row, label -> stat, against the table (a fleet of ' + allRows.length + ' rows where each stat is non-zero)
    const allWrong = page.err ? ['page'] : Object.keys(LABEL).filter(k => rowText(page.all, LABEL[k]) !== txt(k, fleetVal(page.allRows, k))).map(k => LABEL[k] + ': page ' + rowText(page.all, LABEL[k]) + ', table ' + txt(k, fleetVal(page.allRows, k)));
    const allTexts = page.err ? [] : Object.keys(LABEL).map(k => txt(k, fleetVal(page.allRows, k)));
    check('  every combat row shows its own stat: all 20 labels read against the table on a fleet where each is non-zero (' + (page.allRows || []).length + ' rows)', !page.err && allWrong.length === 0, allWrong.slice(0, 4));
    check('    and the 20 fleet values differ from each other, so two swapped labels cannot read the same', !page.err && new Set(allTexts).size === allTexts.length, allTexts);
    const shownWrong = page.err ? ['page'] : Object.keys(LABEL).filter(k => {
        const rows = [{ ship: 'Armstrong IMP Tip', config: 'Default', qty: 2 }, { ship: 'Armstrong IMP Tap', config: 'Mining Min', qty: 1 }];
        return (rowHtml(page.known, LABEL[k]) !== null) !== rows.some(r => CT.ships[r.ship][r.config][CT.keys.indexOf(k)] !== 0);
    });
    const hidden = page.err ? 0 : Object.values(LABEL).filter(l => rowHtml(page.known, l) === null).length;
    check('  a combat row zero on every ship is hidden, and a row any ship has is shown (' + hidden + ' of 20 hidden for 2 x IMP Tip + IMP Tap / Mining Min)', !page.err && shownWrong.length === 0 && hidden >= 3 && hidden <= 17, shownWrong.map(k => LABEL[k]));
    check('  crit chance is a percentage: 2 x ' + page.critHull + ' / Default reads 1.563%, and the Combines column says "every ship must have it"', !page.err && rowText(page.crit, 'Crit Chance') === '1.563%' && />every ship must have it</.test(rowHtml(page.crit, 'Crit Chance') || ''), !page.err && [rowText(page.crit, 'Crit Chance'), rowText(page.critMix, 'Crit Chance')]);
    check('  a crit hull with a hull that has none: crit chance 0%, and no ship is highlighted as setting it (shield break delay still highlights: control)', !page.err && rowText(page.critMix, 'Crit Chance') === '0%' && !/fs-sets/.test(rowHtml(page.critMix, 'Crit Chance') || '') && cellsOf(page.critMix, 'Crit Chance').length === 2 && /fs-sets/.test(page.critMix.replace(rowHtml(page.critMix, 'Crit Chance') || '', '')) && /cannot yet tell/.test(rowHtml(page.critMix, 'Crit Chance') || ''), !page.err && rowHtml(page.critMix, 'Crit Chance'));
    const marked = page.err ? [] : Object.keys(LABEL).filter(k => /class="fs-onekind"/.test(rowHtml(page.all, LABEL[k]) || ''));
    check('  the seven stats seen adding up only on one-kind fleets carry the mark and its title, no other row does; the footnote says it once', !page.err && marked.join() === ONE_KIND.join() && ONE_KIND.every(k => /only on fleets of one kind of ship/.test(rowHtml(page.all, LABEL[k]))) && (page.all.match(/\* Adding up is seen on chain only on fleets of one kind of ship/g) || []).length === 1 && /never been seen in any fleet/.test(page.all), marked.map(k => LABEL[k]));
    // "vs nothing fitted": the test's own fitted and Default fleet values, per combat row shown
    const bareRows = (page.deltaRows || []).map(r => Object.assign({}, r, { config: 'Default' }));
    const wantDelta = k => { const v = fleetVal(page.deltaRows, k), b = fleetVal(bareRows, k); if (v === b) return 'same'; if (b === 0) return 'new: ' + txt(k, v); const p = (v - b) / Math.abs(b) * 100; return (p > 0 ? '+' : '') + p.toFixed(1) + '%'; };
    const deltaShown = page.err ? [] : Object.keys(LABEL).filter(k => rowHtml(page.delta, LABEL[k]) !== null);
    const deltaWrong = deltaShown.filter(k => deltaText(page.delta, LABEL[k]) !== wantDelta(k)).map(k => LABEL[k] + ': page ' + deltaText(page.delta, LABEL[k]) + ', want ' + wantDelta(k));
    const kinds = deltaShown.map(wantDelta);
    check('  "vs nothing fitted" against the same hulls\' Default, every combat row (6 x ' + (page.deltaRows ? page.deltaRows[0].ship + ' / ' + page.deltaRows[0].config : '?') + ' + IMP Tap / Mining Min); a stat from zero reads "new: N", not a percentage', !page.err && deltaWrong.length === 0 && kinds.some(t => t.startsWith('new: ')) && kinds.some(t => /%$/.test(t)) && /title="With nothing fitted this stat is 0"/.test(page.delta), deltaWrong.slice(0, 4).concat(kinds.slice(0, 0)));

    if (!fs.existsSync(LATEST)) return { pass, fail, failed, chain: false };

    // ---- 2. chain only
    const L = JSON.parse(fs.readFileSync(LATEST, 'utf8'));
    const K = L.statKeys, D = L.shipDefs;
    const fleets = L.fleets.filter(f => Array.isArray(f.st) && f.types && Object.keys(f.types).length && Object.keys(f.types).every(t => D[t]));
    const mixed = fleets.filter(f => Object.keys(f.types).length > 1);
    check('the chain read has fleets with their stats and ship rows (' + fleets.length + ' fleets, ' + mixed.length + ' of more than one kind)', fleets.length >= 100 && mixed.length >= 50, [fleets.length, mixed.length]);
    check('  no fleet was dropped for a ship row the read does not carry', fleets.length === L.fleets.filter(f => Array.isArray(f.st)).length, L.fleets.length - fleets.length);
    // fleets of ONE kind of ship holding several tell add from lowest / longest too: the combat stats energy, heat and
    // superchill damage and four counters are zero on every mixed fleet and are proven only there
    const several = fleets.filter(f => Object.keys(f.types).length === 1 && Object.values(f.types)[0] > 1);
    const multi = mixed.concat(several);
    check('  and ' + several.length + ' fleets of one kind of ship holding several', several.length >= 100, several.length);
    const tol = v => Math.max(1e-4, Math.abs(v) * 2e-4);
    const WRONG = { add: 'longest', slowest: 'longest', lowest: 'longest', longest: 'slowest' };
    const missingKey = FS.RULES.filter(r => K.indexOf(r.chain) === -1).map(r => r.chain);
    check('every rule names a stat the chain read carries', missingKey.length === 0, missingKey);
    const ruleBad = [], wrongAlsoFits = [];
    // the wrong rule is computed HERE, not by the model's combine: a sabotage of combine must not move its own twin
    const byRule = (rl, ms) => (rl === 'add' ? ms.reduce((s, m) => s + m.v * m.q, 0) : rl === 'longest' ? Math.max(...ms.map(m => m.v)) : Math.min(...ms.map(m => m.v)));
    FS.RULES.forEach(r => {
        const i = K.indexOf(r.chain); if (i === -1) return;
        let bad = 0, wrongOk = 0, telling = 0;
        multi.forEach(f => {
            const members = Object.keys(f.types).map(t => ({ label: t, qty: f.types[t], values: { [r.key]: D[t].st[i] } }));
            const ms = Object.keys(f.types).map(t => ({ v: D[t].st[i], q: f.types[t] }));
            const got = FS.combine(members, [r])[r.key], alt = byRule(WRONG[r.rule], ms), right = byRule(r.rule, ms);
            if (!got || !near(got.value, f.st[i], tol(f.st[i]))) bad++;
            // a fleet can tell the two rules apart only where they give different values for it
            if (!near(right, alt, 2 * tol(f.st[i]))) { telling++; if (near(alt, f.st[i], tol(f.st[i]))) wrongOk++; }
        });
        if (bad) ruleBad.push(r.key + ' ' + bad + '/' + multi.length);
        // the wrong rule must miss on every fleet that can tell the rules apart, and there must be such fleets.
        // Warp speed is the thin one: nearly every hull warps at the same speed, so only a handful of fleets tell.
        if (telling < 3 || wrongOk > 0) wrongAlsoFits.push(r.key + ' ' + wrongOk + '/' + telling);
        // lowest against highest: crit chance must be told apart from the other pick-one rule on real fleets too
        if (r.rule === 'lowest') {
            let t2 = 0, hiOk = 0;
            multi.forEach(f => { const ms = Object.keys(f.types).map(t => ({ v: D[t].st[i], q: f.types[t] })); const a = byRule('lowest', ms), b = byRule('longest', ms); if (!near(a, b, 2 * tol(f.st[i]))) { t2++; if (near(b, f.st[i], tol(f.st[i]))) hiOk++; } });
            if (t2 < 3 || hiOk > 0) wrongAlsoFits.push(r.key + ' highest ' + hiOk + '/' + t2);
        }
        if (SHOW && !quiet) console.log('      ' + r.key.padEnd(34) + r.rule.padEnd(8) + ' fits ' + (multi.length - bad) + '/' + multi.length + ', the wrong rule fits ' + wrongOk + '/' + telling);
    });
    check('each rule gives the chain\'s fleet value on every fleet of more than one ship (' + FS.RULES.length + ' stats x ' + multi.length + ' fleets)', ruleBad.length === 0, ruleBad);
    check('  and the wrong rule for the same stat does not (so the fit can fail)', wrongAlsoFits.length === 0, wrongAlsoFits);
    const iW = K.indexOf('movement.maxWarpDistance');
    const shortest = mixed.filter(f => { const v = Object.keys(f.types).map(t => D[t].st[iW]); return Math.min(...v) !== Math.max(...v) && near(f.st[iW], Math.min(...v), tol(f.st[iW])); }).length;
    check('  warp range: no mixed fleet on chain has the range of its SHORTEST-range ship', shortest === 0, shortest);
    // crit chance: the documented equivalent rule (count-weighted mean, rounded down to the chain's step 1/64) gives
    // the same value as the lowest ship on every fleet of the read. The day they differ, this fails: decide the rule.
    const iC = K.indexOf('combat.critChance');
    let critTell = 0; const critDiffer = [];
    fleets.forEach(f => {
        const ms = Object.keys(f.types).map(t => ({ v: D[t].st[iC], q: f.types[t] })), n = ms.reduce((s, m) => s + m.q, 0);
        const low = Math.min(...ms.map(m => m.v)), mean = Math.floor(ms.reduce((s, m) => s + m.v * m.q, 0) / n * 64 + 1e-9) / 64;
        if (ms.some(m => m.v)) critTell++;
        if (low !== mean) critDiffer.push(f.n + ' lowest ' + low + ' mean ' + mean);
    });
    check('  crit chance: the lowest ship and the rounded-down average agree on all ' + fleets.length + ' fleets of the read (' + critTell + ' hold a crit ship), so the data cannot tell them apart yet', critTell >= 20 && critDiffer.length === 0, critDiffer.slice(0, 3));
    // the one-kind mark: a stat marked oneKind has NO mixed fleet with a ship that has it (else drop the mark), and is
    // non-zero on 3+ fleets of one kind holding several; every other adding combat stat is proven on 3+ mixed fleets
    const markWrong = [];
    FS.RULES.filter(r => r.src === 'chain' && r.rule === 'add').forEach(r => {
        const i = K.indexOf(r.chain); if (i === -1) return;
        const mixedNz = mixed.filter(f => Object.keys(f.types).some(t => D[t].st[i])).length, severalNz = several.filter(f => f.st[i]).length;
        if (r.oneKind ? mixedNz !== 0 || severalNz < 3 : mixedNz < 3) markWrong.push(r.key + (r.oneKind ? ' marked, mixed ' : ' unmarked, mixed ') + mixedNz + ', one-kind ' + severalNz);
    });
    check('  the one-kind mark matches the read: the ' + FS.RULES.filter(r => r.oneKind).length + ' marked stats appear on no mixed fleet and on 3+ one-kind fleets; every unmarked adding stat on 3+ mixed fleets', markWrong.length === 0, markWrong);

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
    // as the page does it: FleetSim.valuesFor (the page's fleetSimValues calls it) on the hub's values with the
    // passengers bridge. `table` lets the negative control switch the older stats' overlay off.
    const OVERLAY_OFF = { meta: CT.meta, keys: CT.keys.map(k => (FS.RULES.some(r => r.chain === k && r.src !== 'chain') ? 'off:' + k : k)), ships: CT.ships };
    const valuesOf = new Map();
    const values = (t, table) => {
        const key = (table ? 'off|' : '') + t;
        if (valuesOf.has(key)) return valuesOf.get(key);
        const p = parse(t); let v = null;
        if (p) { try { const s = LO.stats(p[0], p[1]); if (s && s.mod) v = FS.valuesFor(s.mod, table || CT, p[0], p[1], { finals: global.shipConfigFinals, base: s.base.passenger_capacity }).values; } catch (e) { v = null; } }
        valuesOf.set(key, v); return v;
    };
    // every stat within max(1e-4, 2e-4 relative) of the chain's fleet value (no per-ship allowance); the combat stats'
    // integer sums EXACT (a relative tolerance hid 196 ammo capacities rounded to 7 digits)
    const fits = (r, g, want) => (r.src === 'chain' && Number.isInteger(want) ? g === want : near(g, want, tol(want)));
    const compare = table => {
        let compared = 0, unknown = 0; const worst = {}, miss = {}, configs = new Set();
        fleets.forEach(f => {
            const names = Object.keys(f.types), vs = names.map(t => values(t, table));
            if (vs.some(v => !v)) { unknown++; return; }
            compared++; names.forEach(t => configs.add(parse(t)[1]));
            const got = FS.combine(names.map((t, j) => ({ label: t, qty: f.types[t], values: vs[j] })));
            FS.RULES.forEach(r => {
                const want = f.st[K.indexOf(r.chain)], g = got[r.key] ? got[r.key].value : NaN;
                const rel = want ? Math.abs(g - want) / Math.abs(want) : Math.abs(g - want);
                if (!(rel <= (worst[r.key] || 0))) worst[r.key] = rel;
                if (!fits(r, g, want)) (miss[r.key] = miss[r.key] || []).push(names.join(' + ') + ': page ' + g + ', chain ' + want);
            });
        });
        return { compared, unknown, worst, miss, configs };
    };
    const { compared, unknown, worst, miss, configs } = compare(null);
    check('the hub knows the ships of the chain\'s fleets (' + compared + ' fleets compared, ' + unknown + ' not known; ' + configs.size + ' configurations in use)', compared >= 100 && unknown <= fleets.length * 0.05, [compared, unknown]);
    check('  and the fleets in use include fitted ships, not only bare hulls', Array.from(configs).some(x => x !== 'Default'), Array.from(configs).slice(0, 6));
    const missed = Object.keys(miss);
    check('the page\'s ship values combined by the model give the chain\'s fleet value: every stat, every fleet, within max(1e-4, 2e-4 relative)', missed.length === 0, missed.map(k => k + ' ' + miss[k].length + ' (' + miss[k][0] + ')'));
    // per configuration in use on chain: the page function's value of every rule equals the chain's ship row
    const pairBad = [], inUse = new Set(); fleets.forEach(f => Object.keys(f.types).forEach(t => inUse.add(t)));
    let pairs = 0;
    inUse.forEach(t => {
        const v = values(t); if (!v) return; pairs++;
        FS.RULES.forEach(r => { const want = D[t].st[K.indexOf(r.chain)], g = v[r.key]; if (!(typeof g === 'number' && Math.abs(g - want) <= 1e-6 * Math.max(1, Math.abs(want)))) pairBad.push(t.replace(/ Config$/, '') + ' ' + r.key + ': page ' + g + ', chain ' + want); });
    });
    check('per configuration in use on chain, the page\'s value of all ' + FS.RULES.length + ' rules equals the chain\'s ship row (' + pairs + ' of ' + inUse.size + ' configurations, within 1e-6 relative)', pairs >= 50 && pairs === inUse.size && pairBad.length === 0, pairBad.slice(0, 4).concat(pairBad.length > 4 ? [pairBad.length + ' in all'] : []));
    // NEGATIVE control: the same comparison with the table's older stats switched off (the hub's design decimals) must
    // miss the mining food rate on many fleets (545 on the read of 2026-12-02), or the comparison above cannot tell
    const off = compare(OVERLAY_OFF), offFood = (off.miss.asteroid_mining_food_rate || []).length;
    check('  negative control: with the table\'s older stats switched off (hub decimals) the food rate misses on > 100 fleets (' + offFood + '), and the combat rows still fit', offFood > 100 && CR.every(r => !off.miss[r.key]), [offFood, Object.keys(off.miss)]);
    if (SHOW && !quiet) FS.RULES.forEach(r => console.log('      ' + r.key.padEnd(34) + 'worst difference ' + ((worst[r.key] || 0) * 100).toFixed(3) + ' %' + (miss[r.key] ? '   MISSES ' + miss[r.key].length : '')));
    // the combat rows: how many fleets each was compared on with a non-zero value (a stat zero on every fleet proves little)
    const nz = {}; let ctlFleet = null;
    fleets.forEach(f => { const names = Object.keys(f.types); if (names.some(t => !values(t))) return; FS.RULES.filter(r => r.src === 'chain').forEach(r => { if (f.st[K.indexOf(r.chain)]) nz[r.key] = (nz[r.key] || 0) + 1; }); if (!ctlFleet && names.length === 1 && names[0] === 'Armstrong IMP Tip Default Config' && f.types[names[0]] > 1) ctlFleet = f; });
    const thin = FS.RULES.filter(r => r.src === 'chain' && !(nz[r.key] >= 3)).map(r => r.key + ' ' + (nz[r.key] || 0));
    check('  combat: every shown stat is non-zero on at least 3 fleets compared (hull points on ' + (nz['combat.hp'] || 0) + ', kinetic damage on ' + (nz['combat.damageKinetic'] || 0) + ', crit chance on ' + (nz['combat.critChance'] || 0) + ')', thin.length === 0, thin);
    check('  positive control: a fleet of ' + (ctlFleet ? ctlFleet.types['Armstrong IMP Tip Default Config'] : '?') + ' x IMP Tip / Default has ' + (ctlFleet ? ctlFleet.types['Armstrong IMP Tip Default Config'] : '?') + ' x 785 hit points on chain, and the model says so', !!ctlFleet && ctlFleet.st[K.indexOf('combat.hp')] === 785 * ctlFleet.types['Armstrong IMP Tip Default Config'] && (FS.combine([{ qty: ctlFleet.types['Armstrong IMP Tip Default Config'], values: values('Armstrong IMP Tip Default Config') }])['combat.hp'] || {}).value === ctlFleet.st[K.indexOf('combat.hp')], ctlFleet && ctlFleet.st[K.indexOf('combat.hp')]);
    const SNAP = path.join(ROOT, 'Data/c4-live/config/ship_configurations.json');
    if (fs.existsSync(SNAP)) {
        const gen = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'RefreshData/ship-config-combat.mjs'), '--check'], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
        check('Data/ship-config-combat-data.js is exactly what the chain\'s ship table gives', gen.status === 0, (gen.stdout || '').trim().split('\n').pop() + (gen.stderr || '').trim());
        // the table against the snapshot, read here and not by the generator: every value EXACT
        const snapRows = new Map(JSON.parse(fs.readFileSync(SNAP, 'utf8')).rows.map(x => [x.name, x.stats]));
        const sv = (st, k) => { const v = k.split('.').reduce((o, p) => (o == null ? o : o[p]), st); return v && typeof v === 'object' ? v.value : Number(v); };
        let nVals = 0, round7 = 0; const notExact = [];
        Object.entries(CT.ships).forEach(([h, cs]) => Object.entries(cs).forEach(([c, row]) => {
            const st = snapRows.get(h + ' ' + c + ' Config');
            CT.keys.forEach((k, i) => { nVals++; const w = st ? sv(st, k) : NaN; if (row[i] !== w) notExact.push(h + ' / ' + c + ' ' + k + ' table ' + row[i] + ' chain ' + w); if (Number(Number(w).toPrecision(7)) !== w) round7++; });
        }));
        const standW = sv(snapRows.get('Busan The Last Stand mk. VIII Default Config'), 'cargo.ammoCapacity');
        check('  every value of the table equals the chain snapshot\'s EXACTLY (' + nVals + ' values; ' + round7 + ' of them change under 7-digit rounding, e.g. The Last Stand mk. VIII ammo ' + standW + ')', notExact.length === 0 && nVals === 2928 * 40 && CT.keys.length === 40 && round7 >= 196 && standW === 132666440, notExact.slice(0, 3));
    }
    // ---- 3b. the generator refuses a bad snapshot: run on copies in a temp root (the repo files are only read)
    if (fs.existsSync(SNAP) && !quiet) {
        const os = require('os'), cp = require('child_process');
        const T = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-sim-gen-'));
        try {
            ['RefreshData', 'Data/c4-live/config', 'ShipExplorer'].forEach(d => fs.mkdirSync(path.join(T, d), { recursive: true }));
            ['RefreshData/ship-config-combat.mjs', 'ShipExplorer/fleet-sim.js', 'Data/ships-data.js', 'Data/ship-config-combat-data.js', 'Data/c4-live/config/ship_configurations.json'].forEach(f => fs.copyFileSync(path.join(ROOT, f), path.join(T, f)));
            const TS = path.join(T, 'Data/c4-live/config/ship_configurations.json'), TO = path.join(T, 'Data/ship-config-combat-data.js');
            const good = fs.readFileSync(TS), goodOut = fs.readFileSync(TO);
            const TSIM = path.join(T, 'ShipExplorer/fleet-sim.js'), goodSim = fs.readFileSync(TSIM);
            const gen = () => cp.spawnSync(process.execPath, [path.join(T, 'RefreshData/ship-config-combat.mjs')], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
            const base = gen();
            check('generator, control: on an unchanged snapshot copy it exits 0 and writes the same bytes', base.status === 0 && fs.readFileSync(TO).equals(goodOut), base.status + ' ' + (base.stderr || '').slice(0, 120));
            const edit = fn => { const j = JSON.parse(good); fn(j); return JSON.stringify(j); };
            const row = (j, name) => j.rows.find(x => x.name === name);
            const cases = [
                ['a partial snapshot: only the Armstrong rows', () => edit(j => { j.rows = j.rows.filter(x => x.name.startsWith('Armstrong ')); }), /hub hulls have no chain row/],
                ['every row of one hull gone (Calico Guardian)', () => edit(j => { j.rows = j.rows.filter(x => !x.name.startsWith('Calico Guardian ')); }), /hub hulls have no chain row.*: Calico Guardian$/],
                ['truncated JSON', () => good.subarray(0, Math.floor(good.length / 2)), /not valid JSON/],
                ['readAt missing', () => edit(j => { delete j.readAt; }), /no readAt/],
                ['a negative stat', () => edit(j => { row(j, 'Armstrong IMP Tip Default Config').stats.combat.hp = -5; }), /negative/],
                ['a stat missing', () => edit(j => { delete row(j, 'Armstrong IMP Tip Default Config').stats.combat.damageHeat; }), /damageHeat/],
                ['a combat fixed-point value that is not raw / 2^k (2.6563)', () => edit(j => { row(j, 'Armstrong IMP Tip Default Config').stats.combat.shieldRechargeRate.value = 2.6563; }), /is not raw/],
                ['an integer string past 2^53', () => edit(j => { row(j, 'Armstrong IMP Tip Default Config').stats.cargo.ammoCapacity = '90071992547409931'; }), /not exact as a number/],
                // the older stats (2026-12-02 evening): the grid is read per stat from the rows, never assumed
                ['an older stat whose value is not raw / 2^k', () => edit(j => { row(j, 'Fimbul Airbike Default Config').stats.cargo.foodConsumptionRate.value = 0.0007; }), /foodConsumptionRate.*is not raw 11 \/ 2\^k/],
                ['one row of a stat on another grid (food rate 11/64, the rest 1/16384)', () => edit(j => { row(j, 'Fimbul Airbike Default Config').stats.cargo.foodConsumptionRate.value = 11 / 64; }), /more than one fixed-point grid for cargo\.foodConsumptionRate/],
                ['the older-stat positive control changed (Airbike food rate 12/16384)', () => edit(j => { const s = row(j, 'Fimbul Airbike Default Config').stats.cargo.foodConsumptionRate; s.raw = '12'; s.value = 12 / 16384; }), /positive control: Fimbul Airbike/],
                // the key list is read from the page's model: a model with no rules must stop the write, not empty the table
                ['fleet-sim.js lists no rules', () => { fs.writeFileSync(TSIM, 'module.exports = { RULES: [] };\n'); return good; }, /does not give 40\+ distinct chain stat paths/]
            ];
            cases.forEach(([name, make, why]) => {
                fs.writeFileSync(TO, goodOut); fs.writeFileSync(TSIM, goodSim); fs.writeFileSync(TS, make());
                const r = gen(), err = (r.stderr || '').trim();
                const ok = r.status === 1 && /^REFUSED: /.test(err) && why.test(err) && !/\n\s+at /.test(err) && fs.readFileSync(TO).equals(goodOut) && !fs.existsSync(TO + '.tmp');
                check('generator refuses ' + name + ': exit 1, "REFUSED", no stack, nothing written', ok, r.status + ' ' + err.slice(0, 160));
            });
        } finally { fs.rmSync(T, { recursive: true, force: true }); }
    }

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
        ['slowest takes the fastest ship', "value = r.rule === 'slowest' || r.rule === 'lowest' ? Math.min(...parts.map(p => p.each)) : Math.max(...parts.map(p => p.each));", "value = Math.max(...parts.map(p => p.each));"],
        ['longest takes the smallest value', "value = r.rule === 'slowest' || r.rule === 'lowest' ? Math.min(...parts.map(p => p.each)) : Math.max(...parts.map(p => p.each));", "value = Math.min(...parts.map(p => p.each));"],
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
        ['mining rate reads the food rate from the chain', "['Mining', 'asteroid_mining_rate', 'cargo.miningRate', 'add']", "['Mining', 'asteroid_mining_rate', 'cargo.foodConsumptionRate', 'add']"],
        // combat (2026-12-02). A 4th element names the check that must fail (a regex on its label): a rule swap must be
        // caught by the fit itself, not only because the same edit moved a twin the suite derives from the model.
        ['hull points take the longest ship, not the sum', "['Hull and shields', 'combat.hp', 'add', 'Hull Points']", "['Hull and shields', 'combat.hp', 'longest', 'Hull Points']", /^each rule gives the chain/],
        ['kinetic damage takes the longest ship, not the sum', "['Damage', 'combat.damageKinetic', 'add', 'Kinetic Damage']", "['Damage', 'combat.damageKinetic', 'longest', 'Kinetic Damage']", /^each rule gives the chain/],
        ['energy damage takes the longest ship (fleets of one kind only can tell)', "['Damage', 'combat.damageEnergy', 'add', 'Energy Damage'", "['Damage', 'combat.damageEnergy', 'longest', 'Energy Damage'", /^each rule gives the chain/],
        ['superchill damage takes the longest ship', "'combat.damageSuperchill', 'add',", "'combat.damageSuperchill', 'longest',", /^each rule gives the chain/],
        ['warming plates take the lowest ship', "'combat.counterWarmingPlates', 'add',", "'combat.counterWarmingPlates', 'lowest',", /^each rule gives the chain/],
        ['crit chance takes the highest ship', "['Crits', 'combat.critChance', 'lowest',", "['Crits', 'combat.critChance', 'longest',", /^each rule gives the chain/],
        ['shield break delay takes the lowest ship', "['Hull and shields', 'combat.shieldBreakDelaySeconds', 'longest',", "['Hull and shields', 'combat.shieldBreakDelaySeconds', 'lowest',", /^each rule gives the chain/],
        ['the lowest rule takes the highest value', "r.rule === 'slowest' || r.rule === 'lowest' ? Math.min", "r.rule === 'slowest' ? Math.min", /^each rule gives the chain/],
        ['hull points read the export\'s hit_points', "['Hull and shields', 'combat.hp', 'add', 'Hull Points']", "['Hull and shields', 'hit_points', 'add', 'Hull Points']"],
        // the page half (reviewer R1, R2, R4, R7, R9 survived round 1)
        ['crit chance is not shown as a percentage', "const f = v => (r.unit === 'pct' && isNum(v) ? fmt(v * 100) + '%' : fmt(v));", 'const f = v => fmt(v);', /crit chance is a percentage/],
        ['the Energy and Heat damage labels are swapped', "'combat.damageEnergy', 'add', 'Energy Damage', { oneKind: true }],\n        ['Damage', 'combat.damageHeat', 'add', 'Heat Damage',", "'combat.damageEnergy', 'add', 'Heat Damage', { oneKind: true }],\n        ['Damage', 'combat.damageHeat', 'add', 'Energy Damage',", /every combat row shows its own stat/],
        ['rows zero on every ship are not hidden', 'if (c.value === 0 && c.parts.every(p => p.each === 0)) return;', '', /row zero on every ship is hidden/],
        ['"vs nothing fitted" compares the fleet with itself', "values: def ? this.fleetSimValues(ship, 'Default') : this.fleetSimValues(ship, r.config) });", 'values: this.fleetSimValues(ship, r.config) });', /vs nothing fitted/],
        ['a missing ship\'s cell shows 0, not "-"', 'does not list this configuration"\' : \'\'}>-</td>`;', 'does not list this configuration"\' : \'\'}>0</td>`;', /cell reads "-"/],
        // this round's page changes
        ['a stat from zero reads as "+N" again', "b.value !== c.value && b.value === 0) {", "b.value !== c.value && b.value === 0 && false) {", /vs nothing fitted/],
        ['the crit row highlights the ship that sets it', 'const sets = !r.allShips && c.setBy.indexOf(i) !== -1;', 'const sets = c.setBy.indexOf(i) !== -1;', /no ship is highlighted/],
        ['the crit row says "lowest"', '${r.allShips ? `<td class="fs-rule"', '${false ? `<td class="fs-rule"', /every ship must have it/],
        ['the one-kind mark is not drawn', "${r.oneKind ? '<sup class=\"fs-onekind\">*</sup>' : ''}", '', /carry the mark/],
        ['heat damage loses its one-kind mark', "'combat.damageHeat', 'add', 'Heat Damage', { oneKind: true }]", "'combat.damageHeat', 'add', 'Heat Damage']", /one-kind mark matches the read|seven stats/],
        ['the page takes the export\'s hit points and ammo over the table', 'return { values, hubKeys };', "return { values: Object.assign(values, { 'combat.hp': values.hit_points, 'cargo.ammoCapacity': values.ammo_capacity }), hubKeys };"],
        ['the page does not read the chain table', 'const row = chainValues(table, shipName, configName), hubKeys = [];', 'const row = {}, hubKeys = [];'],
        // the older rows from the chain table (2026-12-02 evening)
        ['the overlay is skipped for the non-combat rules', 'if (isNum(row[r.chain])) values[r.key] = row[r.chain];', "if (r.src === 'chain' && isNum(row[r.chain])) values[r.key] = row[r.chain];", /^per configuration in use on chain/],
        ['the overlay reads the wrong column (the next rule\'s stat)', 'if (isNum(row[r.chain])) values[r.key] = row[r.chain];', 'const nx = RULES[(RULES.indexOf(r) + 1) % RULES.length].chain; if (isNum(row[nx])) values[r.key] = row[nx];', /^per configuration in use on chain/],
        ['the hub value is preferred over the table', 'if (isNum(row[r.chain])) values[r.key] = row[r.chain];', 'if (isNum(row[r.chain]) && !isNum(values[r.key])) values[r.key] = row[r.chain];', /^per configuration in use on chain/],
        ['the no-row mark is missing', "${(m.hubKeys || []).length ? `<sup class=\"fs-hubrow\" title=\"${esc(NO_ROW)}\">hub</sup>` : ''}", '', /marked "hub" on its column/],
        ['hubKeys never records a hub value', "else if (r.src !== 'chain' && isNum(values[r.key])) hubKeys.push(r.key);", '', /marked "hub" on its column|no table row: the hub values stay/],
        ['the generator\'s key list is not the rules\' (table loses an older stat)', "['Crew', 'passengers', 'misc.passengerCapacity', 'add']", "['Crew', 'passengers', 'misc.passengerCapacityX', 'add']", /every rule's chain stat is a table key/],
        ['the page keeps a combat key the export happens to carry', "RULES.forEach(r => { if (r.src === 'chain') delete values[r.key]; });", ''],
        ['a ship the table lacks is left out of the sum', 'if (r.whole && parts.length < counted) {', 'if (false) {'],
        ['chainValues reads the next column', 'if (isNum(row[i])) out[k] = row[i];', 'if (isNum(row[i + 1])) out[k] = row[i + 1];'],
        // NO chain fleet tells this one (no mixed fleet carries energy damage): it is caught only because 4b pins the
        // DOCUMENTED assumption (mixed ships add as hull points do) on a mixed fleet. The page marks the row with *.
        ['energy damage of a mixed fleet is ships x the highest ship (caught by the stated assumption, not by chain data)', "if (r.rule === 'add') {\n                value = parts.reduce((s, p) => s + p.total, 0);", "if (r.key === 'combat.damageEnergy') { value = Math.max(...parts.map(p => p.each)) * parts.reduce((s, p) => s + Math.floor(Number(members[p.i].qty)), 0); } else if (r.rule === 'add') {\n                value = parts.reduce((s, p) => s + p.total, 0);", /every combat row shows its own stat/]
    ];
    // DOCUMENTED EQUIVALENTS: sabotages no data on chain can tell from the shipped rule. They are run, must survive,
    // and are NOT counted as caught. One that starts failing a check means the data now tells: decide the rule again.
    const EQ = [
        ['crit chance is the count-weighted mean rounded down to 1/64', "value = r.rule === 'slowest' || r.rule === 'lowest' ? Math.min(...parts.map(p => p.each)) : Math.max(...parts.map(p => p.each));", "value = r.rule === 'lowest' ? Math.floor(parts.reduce((s, p) => s + p.each * Math.floor(Number(members[p.i].qty)), 0) / parts.reduce((s, p) => s + Math.floor(Number(members[p.i].qty)), 0) * 64 + 1e-9) / 64 : r.rule === 'slowest' ? Math.min(...parts.map(p => p.each)) : Math.max(...parts.map(p => p.each));",
            'the chain holds only crit 0 and 1/64, so both rules give the same value for every fleet (checked: "crit chance: the table holds only 0 and 1/64" and "the lowest ship and the rounded-down average agree")']
    ];
    let bad = 0;
    M.forEach(([name, a, b, want]) => {
        if (SIM_SRC.split(a).length !== 2) { console.log('NOT APPLIED  ' + name); bad++; return; }
        const r = run(SIM_SRC.replace(a, b), true);
        const hit = want ? r.failed.filter(l => want.test(l.trim())) : r.failed;
        if (r.fail === 0) { console.log('SURVIVED     ' + name); bad++; } else if (!hit.length) { console.log('WRONG CHECK  ' + name + '  (fails only: ' + r.failed.map(l => l.trim().slice(0, 50)).join(' | ') + ')'); bad++; } else console.log('caught       ' + name + '  (' + r.fail + ' failing: ' + hit[0].trim().slice(0, 70) + ')');
    });
    let eqBad = 0;
    EQ.forEach(([name, a, b, why]) => {
        if (SIM_SRC.split(a).length !== 2) { console.log('NOT APPLIED  (equivalent) ' + name); eqBad++; return; }
        const r = run(SIM_SRC.replace(a, b), true);
        if (r.fail) { console.log('TOLD APART   (equivalent) ' + name + '  (' + r.failed[0].trim().slice(0, 70) + ') - the data can now tell: decide the rule'); eqBad++; } else console.log('equivalent   ' + name + ' - ' + why);
    });
    console.log((bad ? '\n' + bad + ' mutant(s) not caught' : '\nall ' + M.length + ' mutants caught') + '; ' + EQ.length + ' documented equivalents' + (eqBad ? ', ' + eqBad + ' of them no longer equivalent or not applied' : ' survived as documented (not counted as caught)'));
    process.exit(bad || eqBad ? 1 : 0);
}

const r = run(SIM_SRC, false);
console.log('\n' + r.pass + ' PASS, ' + r.fail + ' FAIL' + (r.chain ? '   (chain read of ' + new Date(r.generatedAt * 1000).toISOString() + ')' : ''));
if (r.fail) process.exit(1);
if (!r.chain) { console.log('NOT CHECKED AGAINST THE CHAIN: Data/c4-live/latest.json is not on this machine (node Tools/c4-live/collector.mjs --once).'); process.exit(3); }
