#!/usr/bin/env node
// c4-balance-check.js - the C4 Live balance model (C4Live/c4-balance-model.js) for the Analytics Combat and Scanning
// sections (2026-12-02).
//
//   1. by hand on the synthetic fixture Test/fixtures/c4-balance-fixture.json (every expected figure is worked on paper
//      in the comments next to it)
//   2. on the real local files when present (Data/ship-config-combat-data.js, C4Live/ship-roles.json,
//      Data/c4-live/latest.json, events.json, Test/fixtures/local/scanning-probe-2026-12-02.json): positive controls
//      re-derived HERE by other code than the model's
//   3. the roles generator's --check
//
//   node Test/c4-balance-check.js < /dev/null   exit 0 = all PASS; 1 = a FAIL; 3 = section 1 PASS but local files absent
//   node Test/c4-balance-check.js --mutants     each sabotage must make a check whose label matches its regex fail
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');   // this machine checks out CRLF
const MODEL_SRC = read('C4Live/c4-balance-model.js');
const FX = JSON.parse(read('Test/fixtures/c4-balance-fixture.json'));
const LOCAL = {
    latest: path.join(ROOT, 'Data/c4-live/latest.json'),
    events: path.join(ROOT, 'Data/c4-live/events.json'),
    table: path.join(ROOT, 'Data/ship-config-combat-data.js'),
    probe: path.join(ROOT, 'Test/fixtures/local/scanning-probe-2026-12-02.json')
};

function loadModel(src) { const w = {}; new Function('window', 'module', src)(w, undefined); return w.C4Balance; }
const clone = o => JSON.parse(JSON.stringify(o));
const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= (tol == null ? 1e-9 : tol) * Math.max(1, Math.abs(b));

// the probe file (the kit's raw plain shape) -> the scanning document contract (v 1). Test-only adapter.
function adaptProbe(P) {
    const sig = s => ({
        fleet: s.fleet && s.fleet.address, owner: s.ownerProfile && s.ownerProfile.address, sequence: s.sequence, status: s.status,
        cooldownEndsAt: s.cooldownEndsAtUnixSeconds,
        recoveryHistory: s.recoveryHistory ? { lastRegionId: s.recoveryHistory.lastRegionId, consecutiveRecoveries: s.recoveryHistory.consecutiveRecoveries, lastRecoveryAt: s.recoveryHistory.lastRecoveryAtUnixSeconds } : null,
        attempt: s.attempt ? { patternId: s.attempt.patternId, regionId: s.attempt.regionId, focus: s.attempt.focus, effectiveScanPower: s.attempt.effectiveScanPower, contactChanceBasisPoints: s.attempt.contactChanceBasisPoints, exhaustionBasisPoints: s.attempt.exhaustionBasisPoints, eligibleRows: s.attempt.eligibleLootRowIndexes, detectedAt: s.attempt.detectedAtUnixSeconds } : null,
        contact: s.contact ? { cargo: { id: s.contact.cargo.id, name: s.contact.cargo.name }, rarity: s.contact.rarity, category: s.contact.category, baseQuantity: s.contact.baseQuantityRaw, nominalQuantity: s.contact.nominalQuantityRaw, expiresAt: s.contact.expiresAtUnixSeconds } : null,
        noContact: s.noContact ? { xpAwarded: s.noContact.xpAwardedRaw, resolvedAt: s.noContact.resolvedAtUnixSeconds } : null
    });
    return { v: 1, readAt: P.readAt, patterns: [], policies: P.policies, profiles: P.profiles, signals: P.signals.map(sig), quality: null };
}

function run(modelSrc, quiet) {
    let pass = 0, fail = 0; const failed = [];
    const check = (label, ok, got) => { if (ok) pass++; else { fail++; failed.push(label); } if (!quiet) console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (got === undefined ? '' : ': ' + (typeof got === 'string' ? got : JSON.stringify(got)))); };
    let M;
    try { M = loadModel(modelSrc); } catch (e) { check('c4-balance-model.js loads', false, String(e)); return { pass, fail, failed, local: false }; }
    const guard = (label, fn) => { try { fn(); } catch (e) { check(label + ' (threw)', false, String(e && e.stack || e).split('\n').slice(0, 2).join(' | ')); } };

    // ===================================================================== 1. synthetic fixture, by hand
    let C, S;
    guard('fixture combat', () => {
        C = M.buildCombat({ latest: FX.latest, events: FX.events, table: FX.table, roles: FX.roles, px: FX.px, now: FX.now });
        const A = C.ammunition;
        // 8 configurations (2+1+2+1+1+1), every one at 0.25
        check('ammunition: 8 configurations, one distinct ammo use 0.25, flat', A.configurations === 8 && A.flat === true && JSON.stringify(A.values) === '[0.25]' && A.verdict.ammoUse === 0.25, [A.configurations, A.values, A.flat]);
        // damage = kinetic + energy, NOT the Variance column (999 on Alpha): Alpha Heavy 50+10 = 60 max, Zeta 0 min
        check('ammunition: damage sums the damage stats without the Variance column: 0 (Zeta Mine) .. 60 (Alpha Bomb Heavy)', A.damage.min === 0 && A.damage.max === 60 && A.damage.maxAt.hull === 'Alpha Bomb' && A.damage.maxAt.config === 'Heavy' && JSON.stringify(A.damageKeys) === '["combat.damageKinetic","combat.damageEnergy"]', A.damage);
        check('ammunition: by size small 7 configurations 10..60, large 1 configuration 0..0 (no non-zero damage)', A.bySize.length === 2 && A.bySize[0].size === 'small' && A.bySize[0].configurations === 7 && A.bySize[0].damage.min === 10 && A.bySize[0].damage.max === 60 && A.bySize[1].size === 'large' && A.bySize[1].damage.minNonZero === null && A.bySize[1].zeroDamage === 1, A.bySize);
        // smallest non-zero damage: Delta Fight Default 10; spread 60 / 10 = 6; 1 configuration with no damage
        check('ammunition verdict: 1 configuration deals no damage; smallest non-zero 10 (Delta Fight Default); spread 60 / 10 = 6', A.zeroDamage === 1 && A.verdict.zeroDamage === 1 && A.damage.minNonZero === 10 && A.damage.minNonZeroAt.hull === 'Delta Fight' && A.verdict.damageMinNonZero === 10 && A.verdict.damageSpread === 6, A.verdict);
        // a table where the large hull burns 0.5: flat is false over EVERY size
        const t2 = clone(FX.table); t2.ships['Zeta Mine'].Default[6] = 0.5;
        const A2 = M.buildCombat({ table: t2, roles: FX.roles, px: FX.px, now: FX.now }).ammunition;
        check('ammunition flat: a second value on another size (large 0.5) makes flat false and lists both values', A2.flat === false && JSON.stringify(A2.values) === '[0.25,0.5]' && A2.verdict.ammoUse === null, [A2.flat, A2.values]);

        const R = C.roles, bo = R.rows.find(r => r.size === 'small' && r.role === 'Bomber'), fi = R.rows.find(r => r.size === 'small' && r.role === 'Fighter');
        // bests: Alpha -> Heavy 60/hp 80/sp 40, Beta -> 20/120/60; Gamma -> Max 20/280/90, Delta 10/200/80, Epsilon 30/250/70
        check('role medians over each hull\'s best: small Bomber median damage 40, hp 100, sp 50', bo && bo.hulls === 2 && bo.medianDamage === 40 && bo.medianHp === 100 && bo.medianSp === 50, bo);
        check('role medians over each hull\'s best: small Fighter median damage 20 (not 17.5 over all configs), hp 250 (not 265)', fi && fi.hulls === 3 && fi.medianDamage === 20 && fi.medianHp === 250 && fi.medianSp === 80, fi);
        check('ships ranked inside their hull size: every hull once, ranks 1..n with no gap, damage never rising down the ranks, rank 1 is the largest role top of its size, shareOfTop 1 at rank 1', (() => { const S = R.ships; if (!Array.isArray(S) || !S.length) return false; const bySize = {}; S.forEach(s => (bySize[s.size] = bySize[s.size] || []).push(s)); return new Set(S.map(s => s.hull)).size === S.length && Object.keys(bySize).every(sz => { const l = bySize[sz]; const top = Math.max(...R.rows.filter(r => r.size === sz).map(r => r.top.damage)); return l.every((s, i) => s.rank === i + 1 && s.ofSize === l.length && (i === 0 || s.damage <= l[i - 1].damage) && s.tiedConfigs >= 1) && l[0].damage === top && (l[0].damage === 0 || l[0].shareOfTop === 1); }); })(), R.ships && R.ships.slice(0, 3));
        check('role median damage per ammo: Bomber (240 + 80) / 2 = 160; ATLAS per second 0.25 x ask 0.002 = 0.0005', bo.medianDamagePerAmmo === 160 && near(bo.medianAtlasPerSecond, 0.0005) && R.ammoAsk === 0.002, [bo.medianDamagePerAmmo, bo.medianAtlasPerSecond]);
        check('role extremes named by rule: Bomber top Alpha Bomb Heavy 60, bottom Beta Bomb Default 20; Fighter top Epsilon Fight', bo.top.hull === 'Alpha Bomb' && bo.top.config === 'Heavy' && bo.top.damage === 60 && bo.bottom.hull === 'Beta Bomb' && fi.top.hull === 'Epsilon Fight', [bo.top, bo.bottom, fi.top]);
        const bvf = R.bomberVsFighter;
        check('bomber vs fighter (small): damage ratio 40 / 20 = 2, hull ratio 100 / 250 = 0.4; no row for large (no bomber)', bvf.length === 1 && bvf[0].size === 'small' && bvf[0].damageRatio === 2 && near(bvf[0].hpRatio, 0.4), bvf);
        const noPx = M.buildCombat({ table: FX.table, roles: FX.roles, now: FX.now }).roles;
        check('no price: ATLAS per second is null, not 0', noPx.ammoAsk === null && noPx.rows.every(r => r.medianAtlasPerSecond === null));

        const U = C.inUse;
        // player fleets: FLEET1, FLEET2, FLEET5 (FLEET4 destroyed; FLEET3, FLEET6 npc)
        check('inUse: 3 player fleets, 5 ships; 2 NPC fleets and 1 destroyed fleet left out', U.fleets === 3 && U.ships === 5 && U.skipped.npc === 2 && U.skipped.notActive === 1 && U.skipped.unresolvedShips === 0, [U.fleets, U.ships, U.skipped]);
        check('inUse: ships by role and size Bomber small 2, Fighter small 2, Miner large 1', JSON.stringify(U.byRoleSize) === JSON.stringify([{ role: 'Bomber', size: 'small', ships: 2 }, { role: 'Fighter', size: 'small', ships: 2 }, { role: 'Miner', size: 'large', ships: 1 }]), U.byRoleSize);
        // Bomber 2 x 60 = 120, Fighter 20 + 20 = 40, Miner 0: total 160, bomber share 0.75
        check('inUse: player damage Bomber 120 / Fighter 40 / Miner 0, total 160, bomber share 0.75', U.totalDamage === 160 && U.bomberDamageShare === 0.75 && U.damageByRole[0].role === 'Bomber' && U.damageByRole[0].damage === 120, U.damageByRole);
        // FLEET1 holds 1400 of 2800, FLEET5 400 of 800 -> 1800 / 3600 = 0.5
        check('inUse by ship and configuration: the rows add up to the player ships (5) and the total damage (160), every row is one hull + configuration with ships x damage each, most damage first, shares add to 1', (() => { const D = U.damageByConfig; if (!Array.isArray(D) || !D.length) return false; const key = new Set(D.map(x => x.hull + '|' + x.config)); return key.size === D.length && D.reduce((t, x) => t + x.ships, 0) === 5 && D.reduce((t, x) => t + x.damage, 0) === 160 && D.every((x, i) => x.damage === x.ships * x.damageEach && x.fleets >= 1 && (i === 0 || x.damage <= D[i - 1].damage)) && near(D.reduce((t, x) => t + x.share, 0), 1) && near(D.reduce((t, x) => t + x.shipShare, 0), 1); })(), U.damageByConfig);
        check('inUse ammo: 2 fleets with damage hold 1,800 of 3,600 (0.5)', U.ammo.fleetsWithDamage === 2 && U.ammo.held === 1800 && U.ammo.capacity === 3600 && U.ammo.heldShare === 0.5 && U.ammo.emptyFleets === 0, U.ammo);
        // full hold: FLEET1 2800 / 0.75 / 3600 = 1.037037; FLEET5 800 / 0.25 / 3600 = 0.888889; median 0.962963
        check('inUse hours: a full hold lasts median 0.962963 h (1.037037 and 0.888889); held ammo median 0.481481 h', near(U.holdHours.median, (2800 / 0.75 + 800 / 0.25) / 2 / 3600) && U.holdHours.fleets === 2 && near(U.heldHours.median, (1400 / 0.75 + 400 / 0.25) / 2 / 3600), [U.holdHours, U.heldHours]);

        const Lo = C.losses;
        // destroyed: FLEET4 (seed, dead) and FLEET6 (destroyed + combat dead); FLEET5's seed event without dead is no kill
        check('losses destroyed: 2 distinct fleets (a seed combat event without dead is no kill), 1 seen at first read, 1 in window', Lo.destroyed === 2 && Lo.seenAtFirstRead === 1 && Lo.inWindow === 1 && Lo.stateDestroyedNow === 2, [Lo.destroyed, Lo.seenAtFirstRead, Lo.inWindow]);
        check('losses: victims 1 player and 1 NPC, both small Fighters; probable kills 1 (gone after combat, not already destroyed)', Lo.victims.player === 1 && Lo.victims.npc === 1 && Lo.byRoleSize.length === 1 && Lo.byRoleSize[0].role === 'Fighter' && Lo.byRoleSize[0].total === 2 && Lo.probableKills === 1 && Lo.unresolvedVictims === 0, [Lo.victims, Lo.byRoleSize, Lo.probableKills]);
        // attackers: FLEET4 <- FLEET3 (npc, Bomber small), GONEFLEET (player, not in latest); FLEET6 <- FLEET1 (player, Bomber small)
        check('losses attackers: 2 kills with vs, 3 links, 2 resolved (Bomber small), 1 unresolved kept, 2 player 1 NPC', Lo.attackers.kills === 2 && Lo.attackers.links === 3 && Lo.attackers.resolved === 2 && Lo.attackers.unresolved === 1 && Lo.attackers.player === 2 && Lo.attackers.npc === 1 && Lo.attackers.byRole.length === 1 && Lo.attackers.byRole[0].links === 2, Lo.attackers);
        check('every combat block carries source and asOf', ['ammunition', 'roles', 'inUse', 'losses'].every(k => typeof C[k].source === 'string' && typeof C[k].asOf === 'number'), ['ammunition', 'roles', 'inUse', 'losses'].map(k => C[k].asOf));
    });

    guard('fixture missing', () => {
        const E = M.buildCombat({ now: FX.now });
        check('missing inputs: every combat block is { missing, why }, never zeros', ['ammunition', 'roles', 'inUse', 'losses'].every(k => E[k] && E[k].missing === true && typeof E[k].why === 'string' && !('configurations' in E[k]) && !('fleets' in E[k])), E);
        const E2 = M.buildCombat({ table: FX.table, roles: FX.roles, now: FX.now });
        check('missing latest/events only: table blocks present, live blocks missing', !E2.ammunition.missing && !E2.roles.missing && E2.inUse.missing === true && E2.losses.missing === true);
        const E3 = M.buildScanning({ now: FX.now });
        check('missing scanning document: patterns, lootTable and activity are { missing, why }', ['patterns', 'lootTable', 'activity'].every(k => E3[k] && E3[k].missing === true && typeof E3[k].why === 'string' && !('scans' in E3[k]) && !('rows' in E3[k])), E3);
        const E4 = M.buildScanning({ doc: { v: 1, readAt: 5, policies: FX.scanning.policies, profiles: [] }, now: FX.now });
        check('scanning document without profiles or signals: lootTable and activity missing, patterns present', !E4.patterns.missing && E4.lootTable.missing === true && E4.activity.missing === true);
    });

    guard('fixture scanning', () => {
        S = M.buildScanning({ doc: FX.scanning, px: FX.px, research: { 104: 'Deep Scanning' }, now: FX.now });
        const P = S.patterns.rows;
        check('patterns: 2 rows, contact chance 0.8 / 0.6, research tag 104 named from the research map, XP 10 / 1', P.length === 2 && P[0].contactChance === 0.8 && P[1].contactChance === 0.6 && P[1].research[0].id === 104 && P[1].research[0].name === 'Deep Scanning' && P[0].xpOnRecovery === 10 && P[0].xpOnMiss === 1 && P[0].name === 'broad' && P[0].exhaustion.maximum === 5000, P);
        const L = S.lootTable, cell = (p, r) => L.regions.find(x => x.patternId === p && x.regionId === r);
        // pattern 0, region 1: rows Ammo w3, Sodium w1 -> 0.75 / 0.25; per scan 0.8 x -> 0.6 / 0.2
        //   EV = 0.6 x 2 + 0.2 x 4 = 2.0; ATLAS = 0.6 x 75 x 0.001 + 0.2 x 40 x 0.01 = 0.125
        const c01 = cell(0, 1), c02 = cell(0, 2), c11 = cell(1, 1), c12 = cell(1, 2);
        check('loot per scan (pattern 0, region 1): EV 2.0 value units, 0.125 ATLAS, nothing unpriced, weights basis', near(c01.expectedValueUnits, 2) && near(c01.expectedAtlas, 0.125) && c01.unpricedChanceShare === 0 && c01.basis === 'weights' && c01.contactChance === 0.8, c01);
        // pattern 0, region 2: 0.5 / 0.5 -> 0.4 each; EV 0.4x2 + 0.4x4 = 2.4; ATLAS 0.4x75x0.001 + 0.4x60x0.01 = 0.27
        check('loot per scan (pattern 0, region 2): EV 2.4, 0.27 ATLAS, risk multiplier 1.25, rank 1 (region 1 rank 2)', near(c02.expectedValueUnits, 2.4) && near(c02.expectedAtlas, 0.27) && c02.riskMultiplier === 1.25 && c02.rank === 1 && c01.rank === 2, [c02, c01.rank]);
        // pattern 1, region 1: Ammo w3 + Unpriced w4 (Sodium does not support pattern 1) -> 3/7, 4/7; per scan 0.6 x
        //   EV = 0.6 x (3/7 x 2 + 4/7 x 8) = 3.257143; ATLAS = 0.6 x 3/7 x 75 x 0.001 = 0.0192857; unpriced share 4/7
        check('loot share uses only the rows that support the pattern (pattern 1, region 1: 3/7 and 4/7; EV 3.257143; unpriced 4/7)', near(c11.expectedValueUnits, 0.6 * (3 / 7 * 2 + 4 / 7 * 8)) && near(c11.expectedAtlas, 0.6 * 3 / 7 * 75 * 0.001) && near(c11.unpricedChanceShare, 4 / 7) && c11.rows === 2, c11);
        check('loot per scan (pattern 1, region 2): Sodium alone, chance 0.6, EV 2.4, ATLAS 0.36', near(c12.expectedValueUnits, 2.4) && near(c12.expectedAtlas, 0.36) && c12.rows === 1, c12);
        const g0 = L.galaxy.find(g => g.patternId === 0), g1 = L.galaxy.find(g => g.patternId === 1);
        const am0 = g0.cargo.find(c => c.name === 'Ammunition'), so0 = g0.cargo.find(c => c.name === 'Sodium Crystals');
        // Ammo mean chance (0.6 + 0.4) / 2 = 0.5, qty 75, a find 0.075; Sodium (0.2 + 0.4) / 2 = 0.3, median qty 50, a find 0.5
        check('galaxy (pattern 0): Ammunition in 2 regions, mean chance per scan 0.5, a find 0.075 ATLAS; Sodium 0.3, median qty 50, 0.5 ATLAS', g0.regions === 2 && am0.regions === 2 && near(am0.meanChancePerScan, 0.5) && near(am0.atlasPerFind, 0.075) && near(so0.meanChancePerScan, 0.3) && so0.medianQuantity === 50 && near(so0.atlasPerFind, 0.5) && g0.cargo[0].name === 'Ammunition', g0);
        const un1 = g1.cargo.find(c => c.name === 'Unpriced Thing');
        check('galaxy (pattern 1): Unpriced Thing has no ATLAS value (null), mean chance 4/7 x 0.6 / 2', un1.atlasPerFind === null && near(un1.meanChancePerScan, 0.6 * 4 / 7 / 2), un1);
        const mix1 = L.rarityMix.find(m => m.patternId === 1).shares;
        check('rarity mix (pattern 1): common (3/7 + 1) / 2 = 0.714286, rare (4/7) / 2 = 0.285714', near(mix1.common, (3 / 7 + 1) / 2) && near(mix1.rare, 2 / 7), mix1);
        check('weights-only cells are marked, and the limits not applied are counted (1 row needs research)', L.oddsBasis.weights === 4 && L.oddsBasis.odds === 0 && L.weightsOnlyBasis === 'weights only: research and rarity limits not applied' && L.limitsNotApplied.researchRows === 1 && L.limitsNotApplied.rarityRows === 0, [L.oddsBasis, L.limitsNotApplied]);
        // with doc.odds: (0,1) from odds: chance 0.5, 0.75 / 0.25 -> EV 0.5 x (0.75 x 2 + 0.25 x 4) = 1.25; (1,2) unavailable -> weights
        const d2 = clone(FX.scanning); d2.odds = FX.odds;
        const L2 = M.buildScanning({ doc: d2, px: FX.px, now: FX.now }).lootTable, o01 = L2.regions.find(x => x.patternId === 0 && x.regionId === 1), o12 = L2.regions.find(x => x.patternId === 1 && x.regionId === 2);
        check('doc.odds is used where present: (0,1) basis odds, contact 0.5, EV 1.25', o01.basis === 'odds' && o01.contactChance === 0.5 && near(o01.expectedValueUnits, 1.25), o01);
        check('odds with status unavailable fall back to the weights share, counted (1)', L2.oddsUnavailable === 1 && o12.basis === 'weights' && near(o12.expectedValueUnits, 2.4) && L2.oddsBasis.odds === 1 && L2.oddsBasis.weights === 3, [L2.oddsUnavailable, L2.oddsBasis, o12]);

        const A = S.activity;
        check('activity: 5 fleets, 161 scans (100 + 50 + 7 + 3 + 1), status contact 2 / no-contact 1 / empty 2', A.fleetsWithSignal === 5 && A.scans === 161 && A.status.contact === 2 && A.status['no-contact'] === 1 && A.status.empty === 2, [A.scans, A.status]);
        check('activity: patterns in use 0:2 1:2; attempt regions 1:3 2:1; last recovery regions 2:2 1:2 (kept apart)', JSON.stringify(A.patternsInUse) === '{"0":2,"1":2}' && JSON.stringify(A.regions.byAttempt) === '{"1":3,"2":1}' && A.regions.byLastRecovery[2] === 2 && A.regions.byLastRecovery[1] === 2 && !(0 in A.regions.byLastRecovery), A.regions);
        check('activity exhaustion: 4 attempts, 2 at reduced chance, 1 at the maximum (5000)', A.exhaustion.attempts === 4 && A.exhaustion.reduced === 2 && A.exhaustion.atMaximum === 1 && A.exhaustion.unknownPolicy === 0, A.exhaustion);
        check('activity consecutive recoveries: 0:1 1:2 2:1 3:1', JSON.stringify(A.consecutiveRecoveries) === '{"0":1,"1":2,"2":1,"3":1}', A.consecutiveRecoveries);
        const cn = A.contactsNow;
        check('contacts now: 2 (status contact), Sodium 90 x bid 0.01 = 0.9 ATLAS in region 1; the expired unpriced one marked expired with null ATLAS', cn.length === 2 && cn.some(c => c.cargo.name === 'Sodium Crystals' && near(c.atlasAtBid, 0.9) && c.regionId === 1 && c.expired === false && c.nominalQuantity === 90) && cn.some(c => c.cargo.name === 'Unpriced Thing' && c.expired === true && c.atlasAtBid === null), cn);
        check('misses: 1 signal, 15 XP', A.misses.signals === 1 && A.misses.xpAwarded === 15, A.misses);
        const rs = A.recovered, rSod = rs.byCargo.find(r => r.cargo.name === 'Sodium Crystals'), rAm = rs.byCargo.find(r => r.cargo.name === 'Ammunition');
        check('recovered (receipts, apart from contacts): 2 signals; Sodium accepted 60 clipped 30 = 0.6 ATLAS; Ammunition 75 / 0 = 0.075', rs.signals === 2 && rSod.accepted === 60 && rSod.clipped === 30 && near(rSod.atlasAtBid, 0.6) && rAm.accepted === 75 && rAm.clipped === 0 && near(rAm.atlasAtBid, 0.075) && rSod.finds === 1, rs);
        check('every scanning block carries source and asOf (the read time 1799999500)', ['patterns', 'lootTable', 'activity'].every(k => typeof S[k].source === 'string' && S[k].asOf === 1799999500));
    });

    // ---- measured damage per second (buildObserved), Test/fixtures/c4-combat-observed-fixture.json, worked by hand:
    // player rows (npc 0) in file order: Ccc Bombers (Alpha Bomb: Bomber small; 20 attacks, 5 hits, 5 ships, dps 100),
    //   Ddd Bombers (Beta Bomb: Bomber; 20, 10, 10 ships, dps 60), Raid <b>Two</b> (Delta Fight: Fighter; 10, 5, 2 ships, dps 30),
    //   Aaa Fighters (Gamma Fight: Fighter; 10, 4, 4 ships, dps 20), Unk Hull (Mystery Hull: in no roles file; 5, 1, 2 ships, dps 8),
    //   Eee Single (Gamma Fight: Fighter; 1, 1, 3 ships, dps null). One NPC row (Npc Raiders, dps 500) is left out: npcRows 1.
    // Fighter: dps 30, 20 (Eee's null is not a fleet) -> fleets 2, median 25; per ship 15, 5 -> median 10;
    //   hit rate = (5 + 4 + 1 hits) / (10 + 10 + 1 attacks) = 10/21 (Eee's row counts: ALL rows of the role)
    // Bomber: dps 100, 60 -> fleets 2, median 80; per ship 20, 6 -> median 13; hit rate (5 + 10) / (20 + 20) = 0.375
    // every hull of the fixture is "small", so byRoleSize holds two entries, small Bomber then small Fighter (role name order),
    // and sameSize holds one: small. Unk Hull is in rows but in no byRoleSize entry.
    // Variants (the roles document cloned, hull sizes moved; nothing else changes), worked by hand:
    //   A: Beta Bomb -> large, Delta Fight -> medium. Entries in size order: small Bomber (Ccc only: 1 fleet, per ship 20, hit 5/20),
    //      small Fighter (Aaa 5 per ship; Eee's null dps is not a fleet: 1 fleet, hit (4+1)/(10+1) = 5/11), medium Fighter (Bbb: 1, 15, 5/10),
    //      large Bomber (Ddd: 1, 6, 10/20). sameSize: small ONLY (medium has no Bomber, large no Fighter). A median across sizes would
    //      give Bomber (20 + 6) / 2 = 13 - the number the base case also has, so the check also reads per-size values 20 and 6.
    //   B: Beta Bomb and Delta Fight -> medium. small: Bomber 20 / Fighter 5; medium: Bomber 6 / Fighter 15; sameSize = small, medium.
    //   C: Aaa and Bbb given no dps: no Fighter has a dps (Eee neither), so no size is shared: sameSize empty although Fighter rows exist.
    //   D: meta gains attackersNotScanned 4 and fleetsCapped 2: tableAttacks 20+20+10+10+5+1 = 66, npcAttacks 8,
    //      leftOut = 8 + 3 (unknown) + 4 = 15; the plain fixture (a v2 file) has leftOut 8 + 3 = 11 and null for the two new fields.
    guard('observed', () => {
        const OB = JSON.parse(read('Test/fixtures/c4-combat-observed-fixture.json'));
        const O = M.buildObserved({ observed: OB, table: FX.table, roles: FX.roles });
        const row = n => O.rows.find(r => r.n === n) || {};
        const fighter = O.byRoleSize.find(g => g.role === 'Fighter') || {}, bomber = O.byRoleSize.find(g => g.role === 'Bomber') || {};
        const withSizes = (sizes, obs) => { const R2 = clone(FX.roles); Object.keys(sizes).forEach(h => { R2.hulls[h].size = sizes[h]; }); return M.buildObserved({ observed: obs || OB, table: FX.table, roles: R2 }); };
        const entry = (X, size, role) => X.byRoleSize.find(g => g.size === size && g.role === role) || {};
        // spec v2 (task 6): the file's rows are self-consistent: dmgPerAttack = damage / attacks, dps = dmgPerAttack / gapMedian
        // (null when gapMedian is null). The model passes both through unchanged (it does not recompute dps).
        const v2ok = rs => rs.every(r => near(r.dmgPerAttack, r.damage / r.attacks) && (r.gapMedian == null ? r.dps === null : near(r.dps, r.dmgPerAttack / r.gapMedian)));
        const OBbad = clone(OB); OBbad.rows[0].dps = 99;
        check('observed v2: the fixture is self-consistent (control: a row with dps 99 is not) and the model passes dmgPerAttack and dps through unchanged', v2ok(OB.rows) && !v2ok(OBbad.rows) && O.rows.every(r => { const f = OB.rows.find(x => x.a === r.a); return r.dmgPerAttack === f.dmgPerAttack && r.dps === f.dps; }) && row('Ccc Bombers').dmgPerAttack === 3400 && row('Ccc Bombers').dps === 100);
        check('observed: player rows only, in file order, the NPC row left out and counted', !O.missing && O.rows.map(r => r.a).join() === 'FleetCcc,FleetDdd,FleetBbb,FleetAaa,FleetUnk,FleetEee' && O.npcRows === 1, O.rows && O.rows.map(r => r.a).join());
        check('observed: the meta passes through (asOf, window, gap, attacks, fleetsScanned, attackersUnknown)', O.asOf === 1799999500 && O.window.from === 1799990000 && O.window.to === 1799999000 && O.burstGapSec === 300 && O.attacks === 74 && O.fleetsScanned === 9 && O.attackersUnknown === 3 && /^attack transactions/.test(O.source), JSON.stringify([O.asOf, O.window, O.burstGapSec]));
        check('observed: a row carries its flag ship role and size, hit rate and dps per ship (Ccc: Bomber small, 5/20, 100/5)', row('Ccc Bombers').role === 'Bomber' && row('Ccc Bombers').size === 'small' && near(row('Ccc Bombers').hitRate, 0.25) && near(row('Ccc Bombers').dpsPerShip, 20), JSON.stringify(row('Ccc Bombers')).slice(0, 200));
        check('observed: a flag ship in no roles file has role and size null and is in no role entry; a null dps has no dps per ship', row('Unk Hull').role === null && row('Unk Hull').size === null && O.byRoleSize.length === 2 && row('Eee Single').dps === null && row('Eee Single').dpsPerShip === null && near(row('Eee Single').hitRate, 1));
        check('observed: Fighter = 2 fleets with a dps, median 25, per ship 10, hit rate 10/21 over all its rows', fighter.fleets === 2 && near(fighter.medianDps, 25) && near(fighter.medianDpsPerShip, 10) && near(fighter.hitRate, 10 / 21), JSON.stringify(fighter));
        check('observed: Bomber = 2 fleets, median 80, per ship 13, hit rate 0.375', bomber.fleets === 2 && near(bomber.medianDps, 80) && near(bomber.medianDpsPerShip, 13) && near(bomber.hitRate, 0.375), JSON.stringify(bomber));
        check('observed: entries of one size are ordered by role name (small Bomber, small Fighter); no byRole any more', O.byRoleSize.map(g => g.size + ' ' + g.role).join() === 'small Bomber,small Fighter' && !('byRole' in O));
        check('observed sameSize: the all-small fixture shares one size, small, with Bomber (2 fleets, 13, 0.375) and Fighter (2 fleets, 10, 10/21)', O.sameSize.length === 1 && O.sameSize[0].size === 'small' && O.sameSize[0].bomber.fleets === 2 && near(O.sameSize[0].bomber.medianDpsPerShip, 13) && near(O.sameSize[0].bomber.hitRate, 0.375) && O.sameSize[0].fighter.fleets === 2 && near(O.sameSize[0].fighter.medianDpsPerShip, 10) && near(O.sameSize[0].fighter.hitRate, 10 / 21), JSON.stringify(O.sameSize));
        const VA = withSizes({ 'Beta Bomb': 'large', 'Delta Fight': 'medium' });
        check('observed sameSize A: entries in size order with their own medians (small Bomber 20, small Fighter 5 with the null-dps row not a fleet, medium Fighter 15, large Bomber 6)', VA.byRoleSize.map(g => g.size + ' ' + g.role).join() === 'small Bomber,small Fighter,medium Fighter,large Bomber' && entry(VA, 'small', 'Bomber').fleets === 1 && near(entry(VA, 'small', 'Bomber').medianDpsPerShip, 20) && entry(VA, 'small', 'Fighter').fleets === 1 && near(entry(VA, 'small', 'Fighter').medianDpsPerShip, 5) && near(entry(VA, 'small', 'Fighter').hitRate, 5 / 11) && near(entry(VA, 'medium', 'Fighter').medianDpsPerShip, 15) && near(entry(VA, 'large', 'Bomber').medianDpsPerShip, 6), JSON.stringify(VA.byRoleSize.map(g => [g.size, g.role, g.fleets, g.medianDpsPerShip])));
        check('observed sameSize A: only small is shared (medium has no Bomber, large no Fighter) and its numbers are the small ones, not a median across sizes (13)', VA.sameSize.length === 1 && VA.sameSize[0].size === 'small' && VA.sameSize[0].bomber.fleets === 1 && near(VA.sameSize[0].bomber.medianDpsPerShip, 20) && near(VA.sameSize[0].fighter.medianDpsPerShip, 5), JSON.stringify(VA.sameSize));
        const VB = withSizes({ 'Beta Bomb': 'medium', 'Delta Fight': 'medium' });
        check('observed sameSize B: two shared sizes in size order, small then medium, each with its own medians (20 / 5 and 6 / 15)', VB.sameSize.map(x => x.size).join() === 'small,medium' && near(VB.sameSize[0].bomber.medianDpsPerShip, 20) && near(VB.sameSize[0].fighter.medianDpsPerShip, 5) && near(VB.sameSize[1].bomber.medianDpsPerShip, 6) && near(VB.sameSize[1].fighter.medianDpsPerShip, 15), JSON.stringify(VB.sameSize));
        const OBc = clone(OB); OBc.rows.find(r => r.n === 'Aaa Fighters').dps = null; OBc.rows.find(r => r.n === 'Raid <b>Two</b>').dps = null;
        const VC = withSizes({}, OBc);
        check('observed sameSize C: Fighter rows without any dps do not make a shared size (control: the Fighter entry exists with 0 fleets)', VC.sameSize.length === 0 && entry(VC, 'small', 'Fighter').fleets === 0 && entry(VC, 'small', 'Fighter').medianDpsPerShip === null && entry(VC, 'small', 'Bomber').fleets === 2);
        const OBd = clone(OB); OBd.meta.attackersNotScanned = 4; OBd.meta.fleetsCapped = 2;
        const VD = withSizes({}, OBd);
        check('observed caption counts: a v3 file gives tableAttacks 66, npcAttacks 8, leftOut 15, fleetsCapped 2, attackersNotScanned 4; a v2 file leftOut 11 with both fields null', VD.tableAttacks === 66 && VD.npcAttacks === 8 && VD.leftOut === 15 && VD.fleetsCapped === 2 && VD.attackersNotScanned === 4 && O.tableAttacks === 66 && O.leftOut === 11 && O.fleetsCapped === null && O.attackersNotScanned === null, JSON.stringify([VD.tableAttacks, VD.npcAttacks, VD.leftOut, O.leftOut]));
        const O0 = clone(OB); O0.rows.find(r => r.n === 'Ccc Bombers').ships = 0;
        check('observed: a fleet with no ships has no dps per ship (never a division by zero)', M.buildObserved({ observed: O0, table: FX.table, roles: FX.roles }).rows.find(r => r.n === 'Ccc Bombers').dpsPerShip === null);
        check('observed: absent, empty or malformed input is { missing: true }, never zeros', [undefined, null, {}, { rows: 'x' }, { meta: {} }].every(x => { const m = M.buildObserved({ observed: x, table: FX.table, roles: FX.roles }); return m.missing === true && typeof m.why === 'string' && !('rows' in m); }) && M.buildObserved().missing === true);
        check('observed: a table and roles that are absent still give rows, with role null', (() => { const m = M.buildObserved({ observed: OB, table: null, roles: null }); return !m.missing && m.rows.length === 6 && m.rows.every(r => r.role === null) && m.byRoleSize.length === 0 && m.sameSize.length === 0; })());
    });

    guard('purity', () => {
        const src = modelSrc.replace(/\/\/[^\n]*/g, '');
        check('the model is pure: no document, fetch, Date.now or new Date', !/\bdocument\s*\.|\bfetch\s*\(|Date\.now|new Date\b|localStorage/.test(src));
    });

    // ===================================================================== 2. real local files
    const local = Object.values(LOCAL).every(f => fs.existsSync(f)) && fs.existsSync(path.join(ROOT, 'C4Live/ship-roles.json'));
    if (local) guard('local', () => {
        const g = {}; new Function('window', 'module', read('Data/ship-config-combat-data.js') + '\nwindow.shipConfigCombat = shipConfigCombat;')(g, undefined);
        const T = g.shipConfigCombat, roles = JSON.parse(read('C4Live/ship-roles.json'));
        const latest = JSON.parse(fs.readFileSync(LOCAL.latest, 'utf8')), events = JSON.parse(fs.readFileSync(LOCAL.events, 'utf8'));
        const R = M.buildCombat({ latest, events, table: T, roles, px: latest.ref && latest.ref.px, now: latest.generatedAt });
        // independent: walk the table by key names
        const keyIx = {}; T.keys.forEach((k, i) => { keyIx[k] = i; });
        const dmgCols = T.keys.filter(k => k.indexOf('combat.damage') === 0 && !/Variance$/.test(k)).map(k => keyIx[k]);
        const ammoSet = new Set(); let n = 0, dmin = Infinity, dmax = -Infinity, nzmin = Infinity, zeros = 0; const bestBy = {};
        for (const hull in T.ships) for (const cfg in T.ships[hull]) {
            const v = T.ships[hull][cfg]; n++; ammoSet.add(v[keyIx['combat.ammoConsumptionRate']]);
            let d = 0; for (const i of dmgCols) d += v[i]; if (d < dmin) dmin = d; if (d > dmax) dmax = d; if (d > 0 && d < nzmin) nzmin = d; if (d === 0) zeros++;
            if (!bestBy[hull] || d > bestBy[hull].d) bestBy[hull] = { d, hp: v[keyIx['combat.hp']] };
        }
        check('positive control: the chain table has 2,900+ configurations of 61 hulls', n > 2900 && Object.keys(T.ships).length === 61, n);
        check('real: one distinct combat ammunition use over every configuration (re-derived), and the model says flat with that value', ammoSet.size === 1 && R.ammunition.flat === true && R.ammunition.values[0] === [...ammoSet][0] && R.ammunition.configurations === n, [[...ammoSet], R.ammunition.values, R.ammunition.configurations]);
        check('real: the damage range and zero-damage count (re-derived) are the model\'s; non-zero damage spans more than 1,000x', R.ammunition.damage.min === dmin && R.ammunition.damage.max === dmax && R.ammunition.damage.minNonZero === nzmin && R.ammunition.zeroDamage === zeros && R.ammunition.verdict.damageSpread === dmax / nzmin && dmax / nzmin > 1000, [dmin, nzmin, dmax, zeros]);
        const med = a => { a = a.slice().sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
        const bestOfRole = (size, role) => Object.keys(bestBy).filter(h => roles.hulls[h] && roles.hulls[h].size === size && roles.hulls[h].role === role).map(h => bestBy[h]);
        const tb = bestOfRole('titan', 'Bomber'), tf = bestOfRole('titan', 'Fighter');
        const ratioT = Math.max(...tb.map(x => x.d)) / med(tf.map(x => x.d));
        check('real: titan bomber best damage over titan fighter median best damage is between 3 and 5 (re-derived)', tb.length >= 1 && tf.length >= 1 && ratioT > 3 && ratioT < 5, ratioT);
        const bvf = R.roles.bomberVsFighter, by = s => bvf.find(x => x.size === s);
        check('real: the model\'s titan damage ratio equals the re-derived median ratio', by('titan') && Math.abs(by('titan').damageRatio - med(tb.map(x => x.d)) / med(tf.map(x => x.d))) < 1e-9, by('titan') && by('titan').damageRatio);
        check('real: bombers out-damage fighters at every size with both, and carry fewer hull points at large, commander and titan', bvf.length >= 3 && bvf.every(x => x.damageRatio > 1) && ['large', 'commander', 'titan'].every(s => by(s) && by(s).hpRatio < 1), bvf.map(x => [x.size, +x.damageRatio.toFixed(2), +x.hpRatio.toFixed(2)]));
        check('real: every table hull has a role', R.roles.unresolvedHulls.length === 0, R.roles.unresolvedHulls);

        // live fleets, re-derived from fleet st (the chain's fleet totals), not from shipDefs
        const sk = {}; latest.statKeys.forEach((k, i) => { sk[k] = i; });
        const live = latest.fleets.filter(f => Number(f.npc) === 0 && !(f.s && (f.s.kind === 'destroyed' || f.s.kind === 'respawn')));
        const npcN = latest.fleets.filter(f => Number(f.npc) !== 0).length;
        const dCols = R.ammunition.damageKeys.map(k => sk[k]);
        const fleetDmg = live.reduce((t, f) => t + dCols.reduce((u, i) => u + f.st[i], 0), 0);
        const U = R.inUse;
        check('positive control: latest has NPC fleets and player fleets', npcN > 100 && live.length > 100, [npcN, live.length]);
        check('real inUse: player fleets and NPC count re-derived; total damage = the sum of the player fleets\' own st damage', U.fleets === live.length && U.skipped.npc === npcN && U.skipped.unresolvedShips === 0 && Math.abs(U.totalDamage - fleetDmg) < 1e-6 * fleetDmg, [U.fleets, U.skipped, U.totalDamage, fleetDmg]);
        check('real inUse: bomber damage share is a fraction and hold hours are positive', U.bomberDamageShare > 0 && U.bomberDamageShare < 1 && U.holdHours.median > 0, [U.bomberDamageShare, U.holdHours]);
        const deadSet = new Set(events.filter(e => e.k === 'destroyed' || (e.k === 'combat' && e.dead === true)).map(e => e.f));
        const seedOnly = [...deadSet].filter(f => events.filter(e => e.f === f && (e.k === 'destroyed' || e.k === 'combat')).every(e => e.seed)).length;
        check('real losses: destroyed = distinct dead fleets (re-derived), seed-only ones counted apart; combat seed events without dead are not kills', R.losses.destroyed === deadSet.size && R.losses.seenAtFirstRead === seedOnly && events.some(e => e.k === 'combat' && e.seed && !e.dead), [R.losses.destroyed, deadSet.size, R.losses.seenAtFirstRead]);
        check('real losses: every attacker link is resolved or counted unresolved', R.losses.attackers.links === R.losses.attackers.resolved + R.losses.attackers.unresolved && R.losses.attackers.links === R.losses.attackers.player + R.losses.attackers.npc, R.losses.attackers);

        // scanning probe
        const P = JSON.parse(fs.readFileSync(LOCAL.probe, 'utf8')), doc = adaptProbe(P);
        const SC = M.buildScanning({ doc, latest, px: latest.ref && latest.ref.px, now: P.readAt });
        let seq = 0; for (const s of P.signals) seq += parseInt(s.sequence, 10);
        check('real scanning: 99,396 scans over the 29 signals (re-derived sum and the model)', seq === 99396 && SC.activity.scans === 99396 && SC.activity.fleetsWithSignal === 29, [seq, SC.activity.scans, SC.activity.fleetsWithSignal]);
        check('real scanning: contacts now = signals with status contact', SC.activity.contactsNow.length === P.signals.filter(s => s.status === 'contact').length, SC.activity.contactsNow.length);
        check('real scanning: no odds in the probe, so every cell is weights only', SC.lootTable.oddsBasis.odds === 0 && SC.lootTable.oddsBasis.weights > 0 && SC.lootTable.oddsBasis.weights === SC.lootTable.regions.length, SC.lootTable.oddsBasis);
        // one cell by other code: broad pattern in the region of the first contact, its cargo's share
        const sigC = P.signals.find(s => s.contact && s.attempt), pid = sigC.attempt.patternId, rid = sigC.attempt.regionId;
        const prof = P.profiles.find(p => p.regionId === rid), pol = P.policies.find(p => p.patternId === pid);
        let tot = 0, mine = 0; for (const r of prof.loot) if (r.supportedPatternIds.indexOf(pid) >= 0) { tot += r.rollWeight; if (r.cargo.id === sigC.contact.cargo.id) mine += r.rollWeight; }
        const want = pol.contactChanceBasisPoints / 10000 * mine / tot;
        const gal = SC.lootTable.galaxy.find(x => x.patternId === pid).cargo.find(c => c.id === sigC.contact.cargo.id);
        const cellR = SC.lootTable.regions.find(x => x.patternId === pid && x.regionId === rid);
        // the galaxy mean for that cargo and pattern, re-derived over every region with a row for the pattern
        let sumP = 0, nReg = 0;
        for (const pr of P.profiles) { let t = 0, m = 0; for (const r of pr.loot) if (r.supportedPatternIds.indexOf(pid) >= 0) { t += r.rollWeight; if (r.cargo.id === sigC.contact.cargo.id) m += r.rollWeight; } if (t > 0) { nReg++; sumP += pol.contactChanceBasisPoints / 10000 * m / t; } }
        check('real scanning: a contacted cargo\'s galaxy mean chance per scan (re-derived over ' + 'every region with the pattern) is the model\'s; its own region\'s chance is positive', mine > 0 && want > 0 && cellR && gal && Math.abs(gal.meanChancePerScan - sumP / nReg) < 1e-12 && cellR.contactChance === pol.contactChanceBasisPoints / 10000, [want, sumP / nReg, gal && gal.meanChancePerScan]);
        check('real scanning: patterns 5, exhaustion counts within attempts', SC.patterns.rows.length === P.policies.length && SC.activity.exhaustion.atMaximum <= SC.activity.exhaustion.reduced && SC.activity.exhaustion.reduced <= SC.activity.exhaustion.attempts, SC.activity.exhaustion);
        run.headline = { R, SC };
    });

    // ===================================================================== 3. generator
    if (!quiet) {
        const gr = cp.spawnSync(process.execPath, [path.join(ROOT, 'RefreshData/ship-roles.mjs'), '--check'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        check('RefreshData/ship-roles.mjs --check: the roles file is what the generator makes today', gr.status === 0, ((gr.stdout || '') + (gr.stderr || '')).trim().split('\n').pop());
    }
    return { pass, fail, failed, local };
}

// [name, target, replacement, label regex of a check that must fail]
const MUTANTS = [
    ['ammunition flat computed on one size only', 'const values = distinct(rows.map(r => r.ammo));', 'const values = distinct(rows.filter(r => r.size === rows[0].size).map(r => r.ammo));', /ammunition flat|one distinct/],
    ['role medians over all configurations, not each hull\'s best', '.best.push(best);', '.best.push(...byHull[hull]);', /role medians/],
    ['NPC fleets counted as players', 'const isPlayer = f => Number(f.npc) === 0;', 'const isPlayer = f => true;', /inUse/],
    ['destroyed fleets counted as in use', 'if (f.s && ACTIVE_OUT[f.s.kind]) { skipped.notActive++; continue; }', '', /inUse/],
    ['seed combat events counted as kills', "if (!(e.k === 'destroyed' || (e.k === 'combat' && e.dead))) continue;", "if (!(e.k === 'destroyed' || (e.k === 'combat' && (e.dead || e.seed)))) continue;", /losses destroyed|real losses: destroyed/],
    ['unresolved attackers dropped silently', 'if (!ar) { att.unresolved++; continue; }', 'if (!ar) { continue; }', /attackers|attacker link/],
    ['share computed without the pattern filter', 'includes(pid));\n        const total', 'includes(pid) || true);\n        const total', /pattern|share/],
    ['chance per scan without the contact chance', 'const chance = (num(policy.contactChanceBasisPoints) || 0) / 10000;', 'const chance = 1;', /per scan/],
    ['doc.odds ignored', "if (o && o.status !== 'unavailable' && Array.isArray(o.resources)) cell = oddsCell(o, pr, po);", 'if (false) cell = null;', /odds is used/],
    ['unavailable odds not falling back to weights', "if (o && o.status !== 'unavailable' && Array.isArray(o.resources)) cell = oddsCell(o, pr, po);", 'if (o && Array.isArray(o.resources)) cell = oddsCell(o, pr, po);', /unavailable/],
    ['at maximum exhaustion = any reduction', 'else if (ex > 0 && ex >= num(po.maximumExhaustionBasisPoints)) exhaustion.atMaximum++;', 'else if (ex > 0) exhaustion.atMaximum++;', /exhaustion/],
    ['receipt counted as a contact', "if (s.contact && s.status === 'contact') {\n                const c = s.contact,", "if ((s.contact && s.status === 'contact') || s.receipt) {\n                const c = s.contact || s.receipt,", /contacts now/],
    ['a missing scanning document returned as zeros', "const m = missing('no scanning document');", 'const m = { scans: 0, rows: [] };', /missing/],
    ['a missing ship table returned as zeros', "!T ? missing('no chain ship table with ammunition, hull and damage stats')", '!T ? { configurations: 0, flat: false }', /missing/],
    ['damage includes the Variance columns', 'DAMAGE_RE.test(k) && !VARIANCE_RE.test(k) ? i : -1', 'DAMAGE_RE.test(k) ? i : -1', /Variance/],
    ['damage spread over the zero-damage minimum', 'damageSpread: loNz ? hi.damage / loNz.damage : null', 'damageSpread: lo.damage > 0 ? hi.damage / lo.damage : null', /spread/],
    ['no price read as 0 ATLAS', 'return v != null && v > 0 ? v : null;', 'return v != null && v > 0 ? v : 0;', /null/],
    ['NPC rows counted as player fleets in the observed table', 'if (Number(r.npc) !== 0) { npcRows++; continue; }', '', /observed: player rows only/],
    ['observed hit rate by role taken as the median of the rows\' rates', "hitRate: att > 0 ? sum(list, 'hits') / att : null", 'hitRate: median(list.map(r => r.hitRate))', /observed: Fighter/],
    ['observed null dps counted as zero in the role median', 'medianDps: median(list.map(r => num(r.dps))),', 'medianDps: median(list.map(r => num(r.dps) || 0)),', /observed: Fighter/],
    ['observed input without rows returned as an empty table', "return missing('no attack transactions have been read');", 'return { rows: [], byRoleSize: [], sameSize: [], npcRows: 0 };', /observed: absent/],
    ['observed sameSize including a size with one role only', 'if (f && b) sameSize.push({ size: s, fighter: pick(f), bomber: pick(b) });', 'if (f || b) sameSize.push({ size: s, fighter: pick(f || b), bomber: pick(b || f) });', /observed sameSize A/],
    ['observed role medians taken across sizes', "const k = (r.size || '') + '|' + r.role;", 'const k = r.role;', /observed sameSize A/],
    ['observed a size with Fighter rows but no dps counted as shared', "g.role === 'Fighter' && g.fleets > 0", "g.role === 'Fighter'", /observed sameSize C/],
    ['observed NPC attacks not counted as left out', 'leftOut: npcAttacks + (attackersUnknown', 'leftOut: (attackersUnknown', /observed caption counts/]
];

if (process.argv.includes('--mutants')) {
    let killed = 0;
    for (const [name, a, b, re] of MUTANTS) {
        if (MODEL_SRC.split(a).length !== 2) { console.log('TARGET MISSING  ' + name); continue; }
        const r = run(MODEL_SRC.replace(a, b), true);
        const hit = r.failed.filter(l => re.test(l));
        if (hit.length) { killed++; console.log('killed   ' + name + '  (' + r.failed.length + ' fail, e.g. ' + hit[0].slice(0, 80) + ')'); }
        else console.log((r.fail ? 'WRONG CHECK ' : 'SURVIVED ') + name + (r.fail ? '  (failed instead: ' + r.failed[0].slice(0, 80) + ')' : ''));
    }
    console.log(killed + ' of ' + MUTANTS.length + ' mutants killed');
    process.exit(killed === MUTANTS.length ? 0 : 1);
}
const r = run(MODEL_SRC, false);
if (process.argv.includes('--headline') && run.headline) {
    const { R, SC } = run.headline;
    console.log(JSON.stringify({ ammunition: R.ammunition.verdict, bomberVsFighter: R.roles.bomberVsFighter.map(x => ({ size: x.size, damageRatio: x.damageRatio, hpRatio: x.hpRatio, bomber: x.bomber.medianDamage, fighter: x.fighter.medianDamage, bomberHp: x.bomber.medianHp, fighterHp: x.fighter.medianHp })), inUse: { fleets: R.inUse.fleets, ships: R.inUse.ships, bomberDamageShare: R.inUse.bomberDamageShare, damageByRole: R.inUse.damageByRole.slice(0, 4), ammo: R.inUse.ammo, holdHours: R.inUse.holdHours, heldHours: R.inUse.heldHours }, losses: { destroyed: R.losses.destroyed, seenAtFirstRead: R.losses.seenAtFirstRead, victims: R.losses.victims, byRoleSize: R.losses.byRoleSize.slice(0, 4), attackers: R.losses.attackers }, scanning: { scans: SC.activity.scans, status: SC.activity.status, exhaustion: SC.activity.exhaustion, contactsNow: SC.activity.contactsNow.length, misses: SC.activity.misses, top3: SC.lootTable.regions.filter(x => x.rank <= 1), basis: SC.lootTable.oddsBasis, limits: SC.lootTable.limitsNotApplied } }, null, 1));
}
console.log(r.pass + ' passed, ' + r.fail + ' failed' + (r.local ? '' : ' (local files absent: section 2 did not run)'));
process.exit(r.fail ? 1 : r.local ? 0 : 3);
