// c4-war-check.js - the War Room model (C4Live/c4-war.js): the two scores and what stands where.
//   node Test/c4-war-check.js
// Small hand-made reads with answers worked out by hand, then the real data file (when present) against plain loops.
const fs = require('fs'), path = require('path');
const W = require('../C4Live/c4-war.js');
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (ok || d === undefined ? '' : ': ' + JSON.stringify(d))); };
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

const KEYS = ['combat.ap', 'combat.apRegenRate', 'combat.damageHeat', 'combat.damageHeatVariance', 'combat.damageKinetic', 'combat.missileDamage', 'cargo.miningRate'];
const st = (ap, regen, heat, kin) => [ap, regen, heat, 999, kin, 777, 5];   // the variance and missile columns must never be added
const fleet = (a, o, kind, x, y, stats, extra) => Object.assign({ a, o, npc: 0, n: a, flag: 'Hull Default Config', s: { kind }, x, y, hpMax: 100, spMax: 50, ships: 2, size: { small: 2 }, st: stats }, extra || {});
const latest = {
    generatedAt: 1000, statKeys: KEYS,
    systems: [{ id: 1, a: 'S1', n: 'Alpha', r: 1, x: 0, y: 0, f: 'mud', to: [2] }, { id: 2, a: 'S2', n: 'Beta', r: 1, x: 10, y: 0, f: 'mud', to: [1] }, { id: 3, a: 'S3', n: 'Gamma', r: 1, x: 5, y: 8, f: 'oni', to: [] }],
    owners: [{ p: 'ME', atlas: 10, xp: { combat: { lvl: 4 } } }, { p: 'FOE', atlas: 250, lastCombat: 900, xp: { combat: { lvl: 9 } } }],
    fleets: [
        fleet('f1', 'FOE', 'idle', 0.2, 0.1, st(300, 10, 600, 300)),                 // 900 a volley, 30 s -> 30 a second, at Alpha
        fleet('f2', 'FOE', 'idle', 10.5, 0, st(100, 10, 50, 0)),                      // 50 / 10 s -> 5 a second, at Beta
        fleet('f3', 'FOE', 'destroyed', 0, 0, st(300, 10, 9000, 0)),                  // destroyed: counted as destroyed, adds nothing
        fleet('f4', 'FOE', 'subwarp', 30, 30, st(200, 0, 400, 0)),                    // no refill rate: no fire power; far from any system: in flight
        fleet('f5', 'FOE', 'mining', 10, 0.1, st(0, 0, 0, 0), { mine: { ups: 2.5 } }), // mining at Beta
        fleet('f6', 'FOE', 'docked', 99, 99, st(60, 2, 30, 30), { s: { kind: 'docked', system: 'S3' } }),   // docked: stands on its starbase's system whatever x,y says; 60/30 = 2
        fleet('n1', 'FOE', 'idle', 0, 0, st(300, 10, 5000, 0), { npc: 1 }),           // an NPC fleet is nobody's
        fleet('m1', 'ME', 'idle', 0, 0, st(300, 30, 100, 0))                          // 100 / 10 s -> 10 a second, at Alpha too
    ],
    stakes: [
        { a: 'k1', o: 'FOE', st: 'active', tier: 2, sys: 'S2', out: [{ r: 'Iron Ore', ps: 0.5 }, { r: 'Carbon', ps: 0.25 }] },
        { a: 'k2', o: 'FOE', st: 'design', tier: 3, sys: 'S2', out: [{ r: 'Iron Ore', ps: 40 }] },   // not active: counted, produces nothing
        { a: 'k3', o: 'ME', st: 'active', tier: 1, sys: 'S1', out: [{ r: 'Biomass', ps: 1 }] }
    ]
};
const ix = W.statIndex(latest);
check('the damage columns are the damage stats only (no variance, no missile)', ix.dmg.length === 2 && ix.dmg.join() === '2,4', ix);
const d = W.dossier(latest, new Set(['FOE']));
check('fire power = volley / refill seconds, added over living fleets (30 + 5 + 0 + 0 + 2 = 37)', near(d.fire, 37), d.fire);
check('one full volley adds every living fleet, armed or not (900 + 50 + 400 + 0 + 60)', near(d.volley, 1410), d.volley);
check('a destroyed fleet is counted as destroyed and adds no fleet, ship, fire or hull', d.destroyed === 1 && d.fleets === 5 && d.ships === 10 && near(d.staying, 5 * 150), { destroyed: d.destroyed, fleets: d.fleets, ships: d.ships, staying: d.staying });
check('an NPC fleet with the same owner field is left out', !d.top.some(f => f.a === 'n1'));
check('economy = active stakes (0.75) + mining ships (2.5); a stake that is not active counts but produces nothing', near(d.stakeUps, 0.75) && near(d.shipUps, 2.5) && near(d.econ, 3.25) && d.stakes === 2 && d.stakesIdle === 1, { stakeUps: d.stakeUps, shipUps: d.shipUps, stakes: d.stakes, idle: d.stakesIdle });
check('tiers are counted per stake', d.tiers[2] === 1 && d.tiers[3] === 1, d.tiers);
check('strongest fleets are in fire power order', d.top.map(f => f.a).slice(0, 3).join() === 'f1,f2,f6', d.top.map(f => f.a));
const by = Object.fromEntries(d.systems.map(s => [s.a, s]));
check('fleets stand on the nearest system inside 0.6; a docked fleet on its starbase system', by.S1.fleets === 1 && by.S2.fleets === 2 && by.S3.fleets === 1, d.systems.map(s => [s.a, s.fleets]));
check('a fleet far from every system is in flight, at its own position', d.flying.length === 1 && d.flying[0].a === 'f4' && d.flying[0].x === 30);
check('the heaviest system is the one with most fire power', d.heaviest && d.heaviest.a === 'S1', d.heaviest);
check('where the economy sits: Beta, with stakes and the mining ship (0.75 + 2.5)', d.rich.length === 1 && d.rich[0].a === 'S2' && near(d.rich[0].ups, 3.25) && d.rich[0].stakes === 2 && d.rich[0].tier === 3, d.rich);
check('combat level, last combat and ATLAS come from the owner row', d.combatLvl === 9 && d.lastCombat === 900 && d.atlas === 250 && d.atlasKnown);
const pcs = W.pieces(latest, new Set(['ME']), ['FOE']);
check('pieces: one per side and system plus one per fleet in flight', pcs.filter(p => p.side === 'foe').length === 4 && pcs.filter(p => p.side === 'me').length === 1 && pcs.filter(p => p.kind === 'fly').length === 1, pcs.map(p => [p.side, p.kind, p.a]));
check('the pieces of a side carry all of its living fleets', pcs.filter(p => p.side === 'foe').reduce((s, p) => s + p.fleets, 0) === d.fleets);
check('NEGATIVE: a player that is the visitor\'s own is never set down as an enemy', W.pieces(latest, new Set(['ME', 'FOE']), ['FOE']).every(p => p.side === 'me'));
check('NEGATIVE: nobody chosen gives no dossier and no pieces', W.dossier(latest, new Set()) === null && W.pieces(latest, new Set(), []).length === 0);
// the rows behind the beacons of the 3D table: each living fleet and each stake once, at the place the dossier counts it
const hd = W.holdings(latest, new Set(['FOE']));
const at = a => hd.systems.get(a) || { fleets: [], stakes: [] };
check('holdings: fleets and stakes by system as the read\'s own rows (Alpha f1; Beta f2, f5, k1, k2; Gamma f6), f4 in flight', at('S1').fleets.map(f => f.a).join() === 'f1' && at('S2').fleets.map(f => f.a).sort().join() === 'f2,f5' && at('S2').stakes.map(k => k.a).sort().join() === 'k1,k2' && at('S3').fleets.map(f => f.a).join() === 'f6' && hd.flying.map(f => f.a).join() === 'f4', { sys: [...hd.systems.keys()], flying: hd.flying.map(f => f.a) });
check('NEGATIVE: holdings leaves out the destroyed fleet, the NPC fleet and other players\' rows', ![...hd.systems.values()].some(r => r.fleets.some(f => f.a === 'f3' || f.a === 'n1' || f.o !== 'FOE') || r.stakes.some(k => k.o !== 'FOE')) && W.holdings(latest, new Set()).systems.size === 0);
const rk = W.ranking(latest, new Set(['ME']));
check('ranking: strongest first, excluded players left out', rk.length === 1 && rk[0].p === 'FOE' && near(rk[0].fire, 37), rk);
// a read with holes must not throw or produce NaN
const broken = { statKeys: KEYS, systems: [{ a: 'S1', x: 0, y: 0 }, null, { a: 'bad', x: 'no' }], fleets: [null, { o: 'FOE' }, { o: 'FOE', s: { kind: 'idle' }, st: ['x', null], x: 0, y: 0 }, { o: 'FOE', s: { kind: 'idle' }, x: NaN, y: 1, st: st(1, 1, 1, 1) }], stakes: [null, { o: 'FOE', st: 'active', out: [null, { ps: 'x' }], tier: 99 }], owners: [null, {}] };
let bd = null, threw = null; try { bd = W.dossier(broken, new Set(['FOE'])); } catch (e) { threw = String(e); }
check('NEGATIVE: a read with missing and wrong-typed fields gives finite numbers, no throw', !threw && bd && [bd.fire, bd.volley, bd.staying, bd.econ].every(Number.isFinite) && Object.keys(bd.tiers).length === 0, threw || bd);
check('the hull of a square with a point inside is its four corners', W.hull([[0, 0], [2, 0], [2, 2], [0, 2], [1, 1]]).length === 4);
check('regions: one tile per region, coloured by the faction holding most systems', (() => { const r = W.regions(latest); return r.length === 1 && r[0].f === 'mud' && r[0].hull.length === 3; })());
check('compact numbers keep small rates readable', W.compact(0.307) === '0.31' && W.compact(37) === '37.0' && W.compact(1410) === '1.4k' && W.compact(2500000) === '2.5M' && W.compact(0) === '0' && W.compact(NaN) === '-');

// how far a system reaches, and a damage stat below zero (review 2026-12-07: neither was pinned by a fixture)
const edge = { statKeys: KEYS, systems: [{ id: 1, a: 'S1', n: 'Alpha', r: 1, x: 0, y: 0, f: 'mud', to: [] }], owners: [], stakes: [],
    fleets: [fleet('in', 'FOE', 'idle', 0.59, 0, st(30, 1, -500, 300)), fleet('out', 'FOE', 'idle', 0.61, 0, st(30, 1, 0, 0))] };
const ed = W.dossier(edge, new Set(['FOE']));
check('a fleet 0.59 from a system stands on it, one 0.61 away is in flight (the 0.6 radius)', ed.systems.length === 1 && ed.systems[0].fleets === 1 && ed.flying.length === 1 && ed.flying[0].a === 'out', { systems: ed.systems.map(s => s.fleets), flying: ed.flying.map(f => f.a) });
check('NEGATIVE: a damage stat below zero adds nothing (300, not -200), 10 a second over a 30 s refill', near(ed.volley, 300) && near(ed.fire, 10), { volley: ed.volley, fire: ed.fire });

// the real read, when this machine has one: every player's dossier against plain loops
const real = path.join(__dirname, '../Data/c4-live/latest.json');
if (fs.existsSync(real)) {
    const L = JSON.parse(fs.readFileSync(real, 'utf8'));
    const K = L.statKeys, dm = []; K.forEach((k, i) => { if (k.startsWith('combat.damage') && !k.endsWith('Variance')) dm.push(i); });
    const iap = K.indexOf('combat.ap'), irg = K.indexOf('combat.apRegenRate');
    const fire = new Map(), n = new Map();
    for (const f of L.fleets) { if (f.npc || f.s.kind === 'destroyed') continue; let v = 0; for (const i of dm) v += f.st[i]; n.set(f.o, (n.get(f.o) || 0) + 1); fire.set(f.o, (fire.get(f.o) || 0) + (f.st[iap] > 0 && f.st[irg] > 0 ? v / (f.st[iap] / f.st[irg]) : 0)); }
    let bad = 0, onTable = 0, living = 0;
    for (const [p, v] of fire) { const x = W.dossier(L, new Set([p])); if (!near(x.fire, v) || x.fleets !== n.get(p)) bad++; living += x.fleets; onTable += x.systems.reduce((s, r) => s + r.fleets, 0) + x.flying.length; }
    check(`real read: fire power and fleet count of all ${fire.size} players equal plain loops`, fire.size > 0 && bad === 0, { bad });
    check('real read: every living fleet is on the table exactly once (a system or in flight)', onTable === living && living > 0, { onTable, living });
    check('real read: the ranking has every armed or unarmed player once, strongest first', (() => { const r = W.ranking(L); return r.length === fire.size && r.every((x, i) => !i || r[i - 1].fire >= x.fire); })());
} else console.log('SKIP  real read: Data/c4-live/latest.json is not on this machine (3 checks)');
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
