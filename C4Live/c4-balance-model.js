// c4-balance-model.js - C4 Live Analytics: balance figures for combat and scanning, computed from the data passed in.
// Pure: no DOM, no fetch, no clock (the caller passes `now`, unix seconds). window.C4Balance in the page,
// module.exports in node. Every number a page sentence uses comes out of here; nothing below is a typed finding.
//
// WHY (2026-12-02): a player told the game team that combat ammunition use is "fully based on ship count, rather than
// actual damage" and that bombers deal "much more dmg, with no drawback". The owner wants Combat and Scanning sections
// that let anyone check such claims against the chain's own figures, and see how scanning pays.
//
// ============================================================== CONTRACT (the page codes against this; v 1)
// Common rules
//   - Every block is either { missing: true, why } (its input is absent or unusable - never zeros), or an object
//     with `source` (string: what was read) and `asOf` (unix seconds of the data: latest.generatedAt, doc.readAt,
//     the table's chain read, or `now` when nothing better is known).
//   - Medians: the middle value; for an even count the mean of the two middle values. null for no values.
//   - ATLAS figures are null when the price is missing; never 0 for "no price".
//   - Names that need the page (region names, research names when not passed) are returned as ids.
//
// buildCombat({ latest, events, table, roles, px, now }) -> { v: 1, model, now, ammunition, roles, inUse, losses }
//   table  = window.shipConfigCombat { keys:[chain paths], ships:{ hull:{ config:[values] } }, meta.chainReadAt }
//   roles  = C4Live/ship-roles.json { hulls:{ hull:{ role, size, class } } }
//   px     = { cargo name: [bid, ask] } ATLAS (latest.ref.px); latest/events = collector files
//   damage of a ship or fleet = the sum of the `combat.damage*` stats the TABLE has (not the *Variance ones):
//     returned as damageKeys; the same names are read from latest.statKeys.
//   ammunition: { source, asOf, statKey, configurations, hulls, values:[distinct ammo use, ascending],
//       flat (one distinct value over EVERY configuration of every size), damageKeys,
//       damage:{ min, minNonZero, max, minAt:{hull,config}, minNonZeroAt, maxAt }, zeroDamage (configurations with no damage),
//       bySize:[{ size, configurations, hulls, values:[distinct ammo use], damage:{min,minNonZero,max}, zeroDamage }]
//               (size order xx-small..titan),
//       verdict:{ flat, ammoUse (the one value when flat, else null), configurations, zeroDamage, damageMinNonZero,
//                 damageMax, damageSpread (max / smallest non-zero damage; null when none deals damage) } }
//   roles: { source, asOf, rule:'each hull's highest-damage configuration (ties: higher hull points, then name)',
//       ammoAsk (ATLAS per unit, or null), unresolvedHulls:[hull names with no role],
//       rows:[{ size, role, hulls, hullNames:[], medianDamage, medianHp, medianSp, medianDamagePerAmmo,
//               medianAtlasPerSecond (ammo use x Ammunition ask; null without a price),
//               top:{hull,config,damage,hp} (highest best damage), bottom:{...} (lowest best damage) }],
//       ships:[{ size, rank (1 = most damage in its hull size), ofSize, hull, role, config (its highest-damage one),
//                tiedConfigs (configurations of the hull with that same damage, the named one included),
//                damage, hp, sp, damagePerAmmo, shareOfTop (damage / the size's top damage) }] (size order, then rank),
//       bomberVsFighter:[{ size, damageRatio, hpRatio, spRatio, bomber:{hulls,medianDamage,medianHp,top},
//                          fighter:{hulls,medianDamage,medianHp,top} }] (sizes with both roles) }
//   inUse: { source, asOf, rule, fleets, ships, skipped:{ npc, notActive, unresolvedShips },
//       byRoleSize:[{ role, size, ships }] (most ships first),
//       damageByRole:[{ role, ships, damage, share }] (damage of the ships in player fleets, from latest.shipDefs),
//       damageByConfig:[{ hull, config, role, size, ships, fleets (fleets holding it), damageEach, damage, share,
//                         shipShare }] (one row per ship and configuration in player fleets, most damage first),
//       unfitted:{ ships, shipShare, damage, damageShare } (ships on the configuration named Default: nothing fitted),
//       totalDamage, bomberDamageShare (null when total is 0),
//       ammo:{ fleetsWithDamage, held, capacity, heldShare, emptyFleets },
//       holdHours:{ fleets, median, min, max } (cargo.ammoCapacity / combat.ammoConsumptionRate / 3600 per fleet
//                   with damage), heldHours:{ fleets, median } (ammo held / use / 3600) }
//   losses: { source, asOf, rule, destroyed (distinct fleets), seenAtFirstRead (all of their events are seed
//       events: destroyed before the collector's first look, time unknown), inWindow, stateDestroyedNow
//       (latest.kpis.byState.destroyed), probableKills ('gone' after combat, not counted as destroyed),
//       victims:{ player, npc }, byRoleSize:[{ role, size, player, npc, total }], unresolvedVictims,
//       attackers:{ kills (destroyed fleets whose events list vs), links (distinct victim-attacker pairs),
//                   resolved, unresolved, player, npc, byRole:[{ role, size, links }] },
//       basis: 'vs = fleets stamped in the same combat second; allies can share a stamp' }
//
// buildScanning({ doc, latest, px, research, now }) -> { v: 1, model, now, readAt, patterns, lootTable, activity }
//   doc = the scanning document (v 1 contract of the chain read: patterns, policies, profiles, odds, signals, quality)
//   research = optional names for research tag ids: { id: name } or [{ id, name }]
//   numbers may arrive as numbers, decimal strings or { raw, value }; all are read as Numbers.
//   patterns: { source, asOf, rows:[{ patternId, name (pattern name, else the strategy), strategy, status, revision,
//       contactChance (0..1), maximumRarity, valueBudget, research:[{ id, name|null }], signalLifetimeSeconds,
//       xpOnRecovery, xpOnMiss, exhaustion:{ perRecovery, maximum, decaySeconds } (basis points / seconds),
//       allowedFocus:[], cooldownMultiplier|null, costs:[{ cargo, multiplier }] }] }
//   lootTable: { source, asOf, oddsBasis (counts of cells taken from doc.odds and computed from weights),
//       weightsOnlyBasis: 'weights only: research and rarity limits not applied',
//       oddsUnavailable (odds rows with status 'unavailable', fell back to weights), limitsNotApplied:{ rarityRows,
//       budgetRows, researchRows } (rows the kit's rarity / value-budget / research rules would drop, weights cells),
//       quantityBasis: 'base quantity of the loot row (baseQuantityRaw)',
//       galaxy:[{ patternId, regions (regions with a row for the pattern), cargo:[{ id, name, regions, rarity,
//                 category, medianQuantity, valueUnits, meanChancePerScan (mean over the pattern's regions; 0 where
//                 absent), atlasPerFind (median quantity x bid, null unpriced) }] (highest mean chance first) }],
//       regions:[{ regionId, patternId, riskMultiplier (basis points / 10000), contactChance, basis ('odds' |
//                  'weights'), rows, expectedValueUnits, expectedAtlas, unpricedChanceShare (share of the contact
//                  mass on cargo with no bid), rank }],
//       rankRule: 'expected ATLAS per scan at bid, highest first, per pattern; ties by region id',
//       rarityMix:[{ patternId, shares:{ rarity: mean share of the chance given contact } }] }
//   activity: { source, asOf, fleetsWithSignal, scans (sum of signal sequence), status:{ status: n },
//       patternsInUse:{ patternId: n } (last attempts), regions:{ byAttempt:{ id: n }, byLastRecovery:{ id: n } },
//       exhaustion:{ attempts, reduced (exhaustion > 0), atMaximum (= the pattern's maximum), unknownPolicy },
//       consecutiveRecoveries:{ value: fleets }, contactsNow:[{ fleet, cargo, rarity, category, baseQuantity,
//       nominalQuantity, regionId, patternId, expiresAt, expired, atlasAtBid }] (status 'contact' only),
//       misses:{ signals, xpAwarded }, recovered:{ signals, byCargo:[{ cargo, rarity, finds, accepted, clipped,
//       atlasAtBid }] } (signals[].receipt; never counted as contacts) }
//
// buildObserved({ observed, table, roles }) -> { source, asOf, window, burstGapSec, attacks, fleetsScanned,
//     attackersUnknown, attackersNotScanned, fleetsCapped, tableAttacks, npcAttacks, leftOut, npcRows, rows,
//     byRoleSize, sameSize }   |   { missing: true, why }   (added 2026-12-03; byRole replaced by byRoleSize/sameSize in v3)
//   observed = window.c4CombatObserved (Data/c4-combat-observed-data.js: attack transactions read from the chain;
//     { meta:{ source, generatedAt, window:{from,to}, burstGapSec, fleetsScanned, attacks, attackersUnknown,
//       attackersNotScanned?, fleetsCapped? }, rows:[...] }; the two optional fields are null when a v2 file lacks them).
//     Absent, or with no rows array: { missing: true, why } - never zeros. table / roles as in buildCombat; either may be null.
//   rows: the PLAYER fleets of observed.rows (npc 0), in the file's order; npc rows are left out and counted in npcRows.
//     Each row is the file's row plus: role, size (from the flag ship's hull, null when it resolves to no hull),
//     hitRate (hits / attacks, null with no attacks), dpsPerShip (dps / ships; null when dps is null or ships is 0).
//   byRoleSize: [{ size, role, fleets (rows with a non-null dps), medianDps, medianDpsPerShip, hitRate (sum of hits /
//     sum of attacks over ALL rows of that role at that size) }], one per size and role with at least one row, in size
//     order (xx-small..titan) then role name. A median is NEVER taken across sizes. Rows whose flag ship has no known
//     role are in rows and in no entry.
//   sameSize: [{ size, fighter:{ fleets, medianDpsPerShip, hitRate }, bomber:{...} }] only for sizes where a Fighter AND
//     a Bomber flag ship each have at least one row with a dps, in size order. The one fair role comparison.
//   tableAttacks: attacks of the player rows; npcAttacks: attacks of the NPC rows left out; leftOut: npcAttacks +
//     attackersUnknown + attackersNotScanned (the last two 0 when the file lacks them): attacks that are in no table row.
// ==============================================================
(function (root) {
    'use strict';
    const VERSION = 'c4-balance 1 (2026-12-02)';
    const SIZES = ['xx-small', 'x-small', 'small', 'medium', 'large', 'capital', 'commander', 'titan'];
    const RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'anomalous'];
    const AMMO_KEY = 'combat.ammoConsumptionRate', HP = 'combat.hp', SP = 'combat.sp', CAP = 'cargo.ammoCapacity';
    const DAMAGE_RE = /^combat\.damage[A-Z][A-Za-z]*$/, VARIANCE_RE = /Variance$/;
    const WEIGHTS_ONLY = 'weights only: research and rarity limits not applied';

    const missing = why => ({ missing: true, why });
    const num = x => {
        if (x == null) return null;
        if (typeof x === 'number') return Number.isFinite(x) ? x : null;
        if (typeof x === 'bigint') return Number(x);
        if (typeof x === 'string') { const v = Number(x); return x.trim() !== '' && Number.isFinite(v) ? v : null; }
        if (typeof x === 'object' && 'value' in x) return num(x.value);
        return null;
    };
    const median = list => {
        const a = list.filter(v => typeof v === 'number' && Number.isFinite(v)).sort((x, y) => x - y);
        if (!a.length) return null;
        const m = a.length >> 1;
        return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
    };
    const sizeOrder = s => { const i = SIZES.indexOf(s); return i < 0 ? 99 : i; };
    const inc = (o, k, by) => { o[k] = (o[k] || 0) + (by == null ? 1 : by); };
    const priceOf = (px, name, side) => { const p = px && name != null ? px[name] : null; const v = Array.isArray(p) ? num(p[side]) : null; return v != null && v > 0 ? v : null; };
    const bid = (px, name) => priceOf(px, name, 0), ask = (px, name) => priceOf(px, name, 1);

    // ------------------------------------------------------------------ combat helpers
    function tableRows(table) {
        if (!table || !Array.isArray(table.keys) || !table.ships || typeof table.ships !== 'object') return null;
        const ix = k => table.keys.indexOf(k);
        const iA = ix(AMMO_KEY), iH = ix(HP), iS = ix(SP);
        const dmgIx = table.keys.map((k, i) => (DAMAGE_RE.test(k) && !VARIANCE_RE.test(k) ? i : -1)).filter(i => i >= 0);
        if (iA < 0 || iH < 0 || !dmgIx.length) return null;
        const rows = [];
        for (const hull of Object.keys(table.ships)) {
            const cfgs = table.ships[hull] || {};
            for (const config of Object.keys(cfgs)) {
                const v = cfgs[config];
                if (!Array.isArray(v)) continue;
                rows.push({ hull, config, ammo: num(v[iA]), hp: num(v[iH]), sp: iS >= 0 ? num(v[iS]) : null, damage: dmgIx.reduce((t, i) => t + (num(v[i]) || 0), 0) });
            }
        }
        return { rows, damageKeys: dmgIx.map(i => table.keys[i]) };
    }
    const hullRole = (roles, hull) => (roles && roles.hulls && roles.hulls[hull]) || null;
    // the hull's highest-damage configuration (ties: higher hull points, then configuration name)
    function bestOf(list) {
        return list.slice().sort((a, b) => b.damage - a.damage || (b.hp || 0) - (a.hp || 0) || (a.config < b.config ? -1 : a.config > b.config ? 1 : 0))[0];
    }
    const pick = r => r ? { hull: r.hull, config: r.config, damage: r.damage, hp: r.hp } : null;

    function ammunitionBlock(T, asOf, source) {
        const rows = T.rows;
        if (!rows.length) return missing('the ship table has no configurations');
        const distinct = list => [...new Set(list.filter(v => v != null))].sort((a, b) => a - b);
        const values = distinct(rows.map(r => r.ammo));
        let lo = rows[0], hi = rows[0], loNz = null, zero = 0;
        for (const r of rows) {
            if (r.damage < lo.damage) lo = r; if (r.damage > hi.damage) hi = r;
            if (r.damage > 0) { if (!loNz || r.damage < loNz.damage) loNz = r; } else zero++;
        }
        const nz = l => { const v = l.map(r => r.damage).filter(d => d > 0); return v.length ? Math.min(...v) : null; };
        const bySizeMap = {};
        for (const r of rows) { const s = r.size || 'unknown'; (bySizeMap[s] = bySizeMap[s] || []).push(r); }
        const bySize = Object.keys(bySizeMap).sort((a, b) => sizeOrder(a) - sizeOrder(b)).map(size => {
            const l = bySizeMap[size];
            return { size, configurations: l.length, hulls: new Set(l.map(r => r.hull)).size, values: distinct(l.map(r => r.ammo)), damage: { min: Math.min(...l.map(r => r.damage)), minNonZero: nz(l), max: Math.max(...l.map(r => r.damage)) }, zeroDamage: l.filter(r => !(r.damage > 0)).length };
        });
        const flat = values.length === 1;
        const at = r => (r ? { hull: r.hull, config: r.config } : null);
        return {
            source, asOf, statKey: AMMO_KEY, configurations: rows.length, hulls: new Set(rows.map(r => r.hull)).size,
            values, flat, damageKeys: T.damageKeys,
            damage: { min: lo.damage, minNonZero: loNz ? loNz.damage : null, max: hi.damage, minAt: at(lo), minNonZeroAt: at(loNz), maxAt: at(hi) },
            zeroDamage: zero,
            bySize,
            verdict: { flat, ammoUse: flat ? values[0] : null, configurations: rows.length, zeroDamage: zero, damageMinNonZero: loNz ? loNz.damage : null, damageMax: hi.damage, damageSpread: loNz ? hi.damage / loNz.damage : null }
        };
    }

    function rolesBlock(T, roles, px, asOf, source) {
        const byHull = {};
        for (const r of T.rows) (byHull[r.hull] = byHull[r.hull] || []).push(r);
        const unresolvedHulls = [], groups = {}, allBest = [];
        const ammoAsk = ask(px, 'Ammunition');
        for (const hull of Object.keys(byHull).sort()) {
            const role = hullRole(roles, hull);
            if (!role) { unresolvedHulls.push(hull); continue; }
            const best = bestOf(byHull[hull]);
            const key = role.size + '|' + role.role;
            (groups[key] = groups[key] || { size: role.size, role: role.role, best: [] }).best.push(best);
            allBest.push({ size: role.size, role: role.role, hull, config: best.config, tiedConfigs: byHull[hull].filter(r => r.damage === best.damage).length, damage: best.damage, hp: best.hp, sp: best.sp, damagePerAmmo: best.ammo > 0 ? best.damage / best.ammo : null });
        }
        // every hull at its best configuration, ranked inside its hull size (1 = most damage; ties: more hull points, then name)
        const ships = [];
        for (const size of SIZES) {
            const l = allBest.filter(s => s.size === size).sort((a, b) => b.damage - a.damage || (b.hp || 0) - (a.hp || 0) || (a.hull < b.hull ? -1 : 1));
            l.forEach((s, i) => ships.push(Object.assign(s, { rank: i + 1, ofSize: l.length, shareOfTop: l[0].damage > 0 ? s.damage / l[0].damage : null })));
        }
        const rows = Object.values(groups).sort((a, b) => sizeOrder(a.size) - sizeOrder(b.size) || (a.role < b.role ? -1 : 1)).map(g => {
            const b = g.best, sorted = b.slice().sort((x, y) => y.damage - x.damage || (x.hull < y.hull ? -1 : 1));
            return {
                size: g.size, role: g.role, hulls: b.length, hullNames: b.map(r => r.hull).sort(),
                medianDamage: median(b.map(r => r.damage)), medianHp: median(b.map(r => r.hp)), medianSp: median(b.map(r => r.sp)),
                medianDamagePerAmmo: median(b.map(r => (r.ammo > 0 ? r.damage / r.ammo : null))),
                medianAtlasPerSecond: ammoAsk == null ? null : median(b.map(r => (r.ammo == null ? null : r.ammo * ammoAsk))),
                top: pick(sorted[0]), bottom: pick(sorted[sorted.length - 1])
            };
        });
        const bomberVsFighter = [];
        for (const size of SIZES) {
            const bo = rows.find(r => r.size === size && r.role === 'Bomber'), fi = rows.find(r => r.size === size && r.role === 'Fighter');
            if (!bo || !fi) continue;
            const ratio = (a, c) => (a != null && c ? a / c : null);
            const side = r => ({ hulls: r.hulls, medianDamage: r.medianDamage, medianHp: r.medianHp, medianSp: r.medianSp, top: r.top });
            bomberVsFighter.push({ size, damageRatio: ratio(bo.medianDamage, fi.medianDamage), hpRatio: ratio(bo.medianHp, fi.medianHp), spRatio: ratio(bo.medianSp, fi.medianSp), bomber: side(bo), fighter: side(fi) });
        }
        return {
            source, asOf, rule: "each hull's highest-damage configuration (ties: higher hull points, then name)",
            ammoAsk, ammoPriceSource: ammoAsk == null ? null : 'px Ammunition ask', unresolvedHulls, rows, bomberVsFighter, ships
        };
    }

    // config name -> hull, exact names from the table first, then the longest hull name that prefixes it
    function hullResolver(table, roles) {
        const exact = new Map();
        if (table && table.ships) for (const h of Object.keys(table.ships)) for (const c of Object.keys(table.ships[h] || {})) exact.set(h + ' ' + c + ' Config', h);
        const names = Object.keys((roles && roles.hulls) || {}).sort((a, b) => b.length - a.length);
        return cfg => exact.get(cfg) || names.find(h => cfg.startsWith(h + ' ')) || null;
    }
    const isPlayer = f => Number(f.npc) === 0;
    const ACTIVE_OUT = { destroyed: 1, respawn: 1 };

    function inUseBlock(latest, roles, table, damageKeys, asOf) {
        const K = latest.statKeys, defs = latest.shipDefs;
        const ix = k => K.indexOf(k);
        const dIx = damageKeys.map(ix).filter(i => i >= 0);
        const iA = ix(AMMO_KEY), iC = ix(CAP);
        if (!dIx.length || iA < 0) return missing('latest.statKeys lacks the damage or ammunition stats');
        const dmgOf = st => dIx.reduce((t, i) => t + (num(st[i]) || 0), 0);
        const hullOf = hullResolver(table, roles);
        const skipped = { npc: 0, notActive: 0, unresolvedShips: 0 };
        const byRS = {}, byRole = {}, byCfg = {};
        let fleets = 0, ships = 0, total = 0;
        const ammo = { fleetsWithDamage: 0, held: 0, capacity: 0, heldShare: null, emptyFleets: 0 };
        const hold = [], held = [];
        for (const f of latest.fleets) {
            if (!isPlayer(f)) { skipped.npc++; continue; }
            if (f.s && ACTIVE_OUT[f.s.kind]) { skipped.notActive++; continue; }
            fleets++;
            for (const cfg of Object.keys(f.types || {})) {
                const q = num(f.types[cfg]) || 0, d = defs[cfg], hull = hullOf(cfg), r = hull && hullRole(roles, hull);
                ships += q;
                if (!d || !r) { skipped.unresolvedShips += q; continue; }
                const dm = dmgOf(d.st) * q;
                inc(byRS, r.role + '|' + r.size, q);
                const g = byRole[r.role] = byRole[r.role] || { role: r.role, ships: 0, damage: 0 };
                g.ships += q; g.damage += dm; total += dm;
                const c = byCfg[cfg] = byCfg[cfg] || { hull, config: cfg.slice(hull.length + 1).replace(/ Config$/, ''), role: r.role, size: r.size, ships: 0, fleets: 0, damageEach: dmgOf(d.st), damage: 0 };
                c.ships += q; c.fleets++; c.damage += dm;
            }
            const st = Array.isArray(f.st) ? f.st : null;
            if (!st) continue;
            const fd = dmgOf(st), use = num(st[iA]), cap = iC >= 0 ? num(st[iC]) : null, have = num(f.ammo);
            if (fd > 0) {
                ammo.fleetsWithDamage++;
                ammo.held += have || 0; ammo.capacity += cap || 0;
                if (!have) ammo.emptyFleets++;
                if (use > 0 && cap != null) hold.push(cap / use / 3600);
                if (use > 0 && have != null) held.push(have / use / 3600);
            }
        }
        ammo.heldShare = ammo.capacity > 0 ? ammo.held / ammo.capacity : null;
        const damageByRole = Object.values(byRole).map(g => ({ role: g.role, ships: g.ships, damage: g.damage, share: total > 0 ? g.damage / total : null })).sort((a, b) => b.damage - a.damage || (a.role < b.role ? -1 : 1));
        const bo = byRole.Bomber;
        return {
            source: 'latest.json fleets (player fleets: npc 0) with latest.shipDefs and ship-roles.json', asOf,
            rule: 'player fleets (npc 0) not destroyed or respawning; damage = ' + damageKeys.join(' + '),
            fleets, ships, skipped,
            byRoleSize: Object.keys(byRS).map(k => { const [role, size] = k.split('|'); return { role, size, ships: byRS[k] }; }).sort((a, b) => b.ships - a.ships || sizeOrder(a.size) - sizeOrder(b.size) || (a.role < b.role ? -1 : 1)),
            // what is really flown: one row per ship and configuration in player fleets, most total damage first
            // (ties: more ships, then name); shipShare is its share of the player ships counted here
            damageByConfig: Object.values(byCfg).map(c => Object.assign(c, { share: total > 0 ? c.damage / total : null, shipShare: ships > 0 ? c.ships / ships : null }))
                .sort((a, b) => b.damage - a.damage || b.ships - a.ships || ((a.hull + ' ' + a.config) < (b.hull + ' ' + b.config) ? -1 : 1)),
            // ships flown with nothing fitted (the configuration named Default)
            unfitted: (() => { const d = Object.values(byCfg).filter(c => c.config === 'Default'); const s = d.reduce((t, c) => t + c.ships, 0), dm = d.reduce((t, c) => t + c.damage, 0); return { ships: s, shipShare: ships > 0 ? s / ships : null, damage: dm, damageShare: total > 0 ? dm / total : null }; })(),
            damageByRole, totalDamage: total, bomberDamageShare: total > 0 ? (bo ? bo.damage : 0) / total : null,
            ammo,
            holdHours: { fleets: hold.length, median: median(hold), min: hold.length ? Math.min(...hold) : null, max: hold.length ? Math.max(...hold) : null },
            heldHours: { fleets: held.length, median: median(held) }
        };
    }

    // same rules as c4-ui-model.js destroyedFleets / probableKills (README 2026-11-06)
    function lossesBlock(latest, events, roles, table, asOf) {
        const byA = new Map(latest.fleets.map(f => [f.a, f]));
        const hullOf = hullResolver(table, roles);
        const flagRole = f => { if (!f || !f.flag) return null; const h = hullOf(f.flag); return h ? hullRole(roles, h) : null; };
        const dead = new Map();   // fleet -> { events:[], npc }
        for (const e of events) {
            if (!(e.k === 'destroyed' || (e.k === 'combat' && e.dead))) continue;
            const d = dead.get(e.f) || { events: [], npc: e.npc };
            d.events.push(e); dead.set(e.f, d);
        }
        const probable = new Set();
        for (const e of events) if (e.k === 'gone' && e.afterCombat && !dead.has(e.f)) probable.add(e.f);
        const victims = { player: 0, npc: 0 }, byRS = {};
        let seenAtFirstRead = 0, unresolvedVictims = 0;
        const att = { kills: 0, links: 0, resolved: 0, unresolved: 0, player: 0, npc: 0 }, attRole = {};
        for (const [fa, d] of dead) {
            const side = Number(d.npc) === 0 ? 'player' : 'npc';
            victims[side]++;
            if (d.events.every(e => e.seed)) seenAtFirstRead++;
            const r = flagRole(byA.get(fa));
            if (!r) unresolvedVictims++;
            else { const k = r.role + '|' + r.size; const g = byRS[k] = byRS[k] || { role: r.role, size: r.size, player: 0, npc: 0, total: 0 }; g[side]++; g.total++; }
            const vs = new Map();
            for (const e of d.events) if (e.k === 'combat' && Array.isArray(e.vs)) for (const v of e.vs) if (v && v.f && v.f !== fa) vs.set(v.f, v);
            if (!vs.size) continue;
            att.kills++;
            for (const v of vs.values()) {
                att.links++;
                if (Number(v.npc) === 0) att.player++; else att.npc++;
                const ar = flagRole(byA.get(v.f));
                if (!ar) { att.unresolved++; continue; }
                att.resolved++;
                inc(attRole, ar.role + '|' + ar.size);
            }
        }
        const kp = latest.kpis && latest.kpis.byState;
        return {
            source: 'events.json (destroyed, combat dead, gone) with latest.json fleets for the flag ship', asOf,
            rule: "destroyed = distinct fleets with a 'destroyed' event or a combat event with dead (c4-ui-model destroyedFleets); role and size of the fleet's flag ship",
            destroyed: dead.size, seenAtFirstRead, inWindow: dead.size - seenAtFirstRead,
            stateDestroyedNow: kp && kp.destroyed != null ? num(kp.destroyed) : null,
            probableKills: probable.size, victims,
            byRoleSize: Object.values(byRS).sort((a, b) => b.total - a.total || sizeOrder(a.size) - sizeOrder(b.size) || (a.role < b.role ? -1 : 1)),
            unresolvedVictims,
            attackers: Object.assign(att, { byRole: Object.keys(attRole).map(k => { const [role, size] = k.split('|'); return { role, size, links: attRole[k] }; }).sort((a, b) => b.links - a.links || (a.role < b.role ? -1 : 1)) }),
            basis: 'vs = fleets stamped in the same combat second; allies can share a stamp'
        };
    }

    function buildCombat(input) {
        const { latest, events, table, roles, px, now } = input || {};
        const T = tableRows(table);
        const haveRoles = roles && roles.hulls && Object.keys(roles.hulls).length;
        const tableAsOf = table && table.meta && table.meta.chainReadAt ? Math.floor(Date.parse(table.meta.chainReadAt) / 1000) : (now == null ? null : now);
        const latestOk = latest && Array.isArray(latest.fleets) && Array.isArray(latest.statKeys) && latest.shipDefs && typeof latest.shipDefs === 'object';
        const latestAsOf = latestOk ? (num(latest.generatedAt) != null ? num(latest.generatedAt) : (latest.kpis && num(latest.kpis.t)) || now) : null;
        if (T && haveRoles) for (const r of T.rows) { const ro = hullRole(roles, r.hull); r.size = ro ? ro.size : null; }
        const tableSource = 'Data/ship-config-combat-data.js (the chain ship table)';
        return {
            v: 1, model: VERSION, now: now == null ? null : now,
            ammunition: !T ? missing('no chain ship table with ammunition, hull and damage stats') : !haveRoles ? missing('no ship roles file (sizes come from it)') : ammunitionBlock(T, tableAsOf, tableSource),
            roles: !T ? missing('no chain ship table') : !haveRoles ? missing('no ship roles file') : rolesBlock(T, roles, px, tableAsOf, tableSource + ' with C4Live/ship-roles.json'),
            inUse: !latestOk ? missing('no collector read (latest.json) with fleets, statKeys and shipDefs') : !haveRoles ? missing('no ship roles file') : !T ? missing('no chain ship table (damage keys come from it)') : inUseBlock(latest, roles, table, T.damageKeys, latestAsOf),
            losses: !Array.isArray(events) ? missing('no event list (events.json)') : !latestOk ? missing('no collector read (latest.json) to find flag ships') : !haveRoles ? missing('no ship roles file') : lossesBlock(latest, events, roles, table, latestAsOf)
        };
    }

    // ------------------------------------------------------------------ scanning
    function researchNames(research) {
        const m = new Map();
        if (Array.isArray(research)) { for (const r of research) if (r && r.id != null) m.set(Number(r.id), r.name || r.n || null); }
        else if (research && typeof research === 'object') for (const k of Object.keys(research)) { const v = research[k]; m.set(Number(k), typeof v === 'string' ? v : (v && (v.name || v.n)) || null); }
        return m;
    }

    function patternsBlock(doc, research, asOf) {
        const names = researchNames(research);
        const pat = new Map((Array.isArray(doc.patterns) ? doc.patterns : []).map(p => [Number(p.id), p]));
        const rows = doc.policies.map(po => {
            const id = Number(po.patternId), p = pat.get(id) || null;
            return {
                patternId: id, name: (p && p.name) || po.strategy || null, strategy: po.strategy || null, status: po.status || null, revision: num(po.revision),
                contactChance: num(po.contactChanceBasisPoints) == null ? null : num(po.contactChanceBasisPoints) / 10000,
                maximumRarity: po.maximumRarity || null, valueBudget: num(po.valueBudgetRaw),
                research: (po.requiredResearchTagIds || []).map(t => ({ id: Number(t), name: names.has(Number(t)) ? names.get(Number(t)) : null })),
                signalLifetimeSeconds: num(po.signalLifetimeSeconds), xpOnRecovery: num(po.recoveryXpRaw), xpOnMiss: num(po.noContactXpRaw),
                exhaustion: { perRecovery: num(po.exhaustionPerRecoveryBasisPoints), maximum: num(po.maximumExhaustionBasisPoints), decaySeconds: num(po.exhaustionDecaySeconds) },
                allowedFocus: (po.allowedFocusCategories || []).slice(),
                cooldownMultiplier: p ? num(p.cooldownMultiplier) : null,
                costs: p && Array.isArray(p.costs) ? p.costs.map(c => ({ cargo: c.cargo || null, multiplier: num(c.multiplier) })) : []
            };
        }).sort((a, b) => a.patternId - b.patternId);
        return { source: 'scanning document policies' + (pat.size ? ' and patterns' : ' (no pattern accounts in the document: names are the strategy, no costs)'), asOf, rows };
    }

    // one pattern x region cell: per cargo { id, name, rarity, category, weight, quantity, valueUnits, cond, perScan }
    function weightsCell(policy, profile) {
        const pid = Number(policy.patternId);
        const rows = profile.loot.filter(r => Array.isArray(r.supportedPatternIds) && r.supportedPatternIds.map(Number).includes(pid));
        const total = rows.reduce((t, r) => t + (num(r.rollWeight) || 0), 0);
        if (!rows.length || !(total > 0)) return null;
        const chance = (num(policy.contactChanceBasisPoints) || 0) / 10000;
        const budget = (num(policy.valueBudgetRaw) || 0) * (num(profile.riskValueMultiplierBasisPoints) || 0) / 10000;
        const maxR = RARITIES.indexOf(policy.maximumRarity);
        const limits = { rarityRows: 0, budgetRows: 0, researchRows: 0 };
        for (const r of rows) {
            if (maxR >= 0 && RARITIES.indexOf(r.rarity) > maxR) limits.rarityRows++;
            if (num(r.valueUnits) > Math.floor(budget)) limits.budgetRows++;
            if ((r.requiredResearchTagIds || []).length) limits.researchRows++;
        }
        return { contactChance: chance, basis: 'weights', limits, rows: rows.length, cargo: aggregate(rows.map(r => ({ row: r, cond: (num(r.rollWeight) || 0) / total })), chance) };
    }
    function oddsCell(odds, profile, policy) {
        const pid = Number(policy.patternId);
        const rows = profile.loot.filter(r => Array.isArray(r.supportedPatternIds) && r.supportedPatternIds.map(Number).includes(pid));
        const byId = new Map();
        for (const r of rows) { const k = r.cargo && r.cargo.id; (byId.get(k) || byId.set(k, []).get(k)).push(r); }
        const chance = num(odds.contactProbability);
        const parts = [];
        for (const s of odds.resources || []) {
            const id = s.cargo && s.cargo.id, rs = byId.get(id) || [];
            const cond = num(s.conditionalProbability) || 0;
            if (!rs.length) { parts.push({ row: { cargo: s.cargo, rarity: null, category: null, baseQuantityRaw: null, valueUnits: null, rollWeight: num(s.weight) }, cond }); continue; }
            const w = rs.reduce((t, r) => t + (num(r.rollWeight) || 0), 0) || rs.length;
            for (const r of rs) parts.push({ row: r, cond: cond * ((num(r.rollWeight) || 0) / w || 1 / rs.length) });
        }
        return { contactChance: chance, basis: 'odds', limits: null, rows: rows.length, cargo: aggregate(parts, chance) };
    }
    function aggregate(parts, chance) {
        const m = new Map();
        for (const { row, cond } of parts) {
            const c = row.cargo || {}, k = c.id != null ? c.id : c.name;
            const g = m.get(k) || { id: c.id != null ? c.id : null, name: c.name || null, rarity: row.rarity || null, category: row.category || null, cond: 0, qtyW: 0, valW: 0, quantities: [], valueUnits: [] };
            g.cond += cond;
            const q = num(row.baseQuantityRaw), v = num(row.valueUnits);
            if (q != null) { g.qtyW += cond * q; g.quantities.push(q); }
            if (v != null) { g.valW += cond * v; g.valueUnits.push(v); }
            if (row.rarity && RARITIES.indexOf(row.rarity) > RARITIES.indexOf(g.rarity)) g.rarity = row.rarity;
            m.set(k, g);
        }
        return [...m.values()].map(g => ({ id: g.id, name: g.name, rarity: g.rarity, category: g.category, cond: g.cond, perScan: chance == null ? null : chance * g.cond, quantity: g.cond > 0 && g.quantities.length ? g.qtyW / g.cond : median(g.quantities), valueUnits: g.cond > 0 && g.valueUnits.length ? g.valW / g.cond : median(g.valueUnits) }));
    }

    function lootBlock(doc, px, asOf) {
        const profiles = doc.profiles.filter(p => p && Array.isArray(p.loot));
        const oddsBy = new Map();
        for (const o of Array.isArray(doc.odds) ? doc.odds : []) oddsBy.set(Number(o.patternId) + '|' + Number(o.regionId), o);
        const basis = { odds: 0, weights: 0 }, limits = { rarityRows: 0, budgetRows: 0, researchRows: 0 };
        let oddsUnavailable = 0;
        const cells = [];
        for (const po of doc.policies) {
            for (const pr of profiles) {
                const o = oddsBy.get(Number(po.patternId) + '|' + Number(pr.regionId));
                let cell = null;
                if (o && o.status !== 'unavailable' && Array.isArray(o.resources)) cell = oddsCell(o, pr, po);
                else { if (o && o.status === 'unavailable') oddsUnavailable++; cell = weightsCell(po, pr); }
                if (!cell || !cell.cargo.length) continue;
                basis[cell.basis]++;
                if (cell.limits) for (const k of Object.keys(limits)) limits[k] += cell.limits[k];
                cells.push(Object.assign(cell, { patternId: Number(po.patternId), regionId: Number(pr.regionId), risk: (num(pr.riskValueMultiplierBasisPoints) || 0) / 10000 }));
            }
        }
        const regions = cells.map(c => {
            let ev = 0, ea = 0, unpriced = 0, mass = 0;
            for (const g of c.cargo) {
                mass += g.cond;
                if (g.perScan != null && g.valueUnits != null) ev += g.perScan * g.valueUnits;
                const b = bid(px, g.name);
                if (b == null) unpriced += g.cond; else if (g.perScan != null && g.quantity != null) ea += g.perScan * g.quantity * b;
            }
            return { regionId: c.regionId, patternId: c.patternId, riskMultiplier: c.risk, contactChance: c.contactChance, basis: c.basis, rows: c.rows, expectedValueUnits: c.contactChance == null ? null : ev, expectedAtlas: px && c.contactChance != null ? ea : null, unpricedChanceShare: mass > 0 ? unpriced / mass : null, rank: null };
        });
        const byPat = {};
        for (const r of regions) (byPat[r.patternId] = byPat[r.patternId] || []).push(r);
        for (const list of Object.values(byPat)) list.slice().sort((a, b) => (b.expectedAtlas || 0) - (a.expectedAtlas || 0) || a.regionId - b.regionId).forEach((r, i) => { r.rank = i + 1; });
        regions.sort((a, b) => a.patternId - b.patternId || a.rank - b.rank);
        const galaxy = Object.keys(byPat).map(Number).sort((a, b) => a - b).map(pid => {
            const pc = cells.filter(c => c.patternId === pid), n = pc.length, m = new Map();
            for (const c of pc) for (const g of c.cargo) {
                const k = g.id != null ? g.id : g.name;
                const e = m.get(k) || { id: g.id, name: g.name, regions: 0, rarity: g.rarity, category: g.category, q: [], v: [], chance: 0 };
                e.regions++; if (g.quantity != null) e.q.push(g.quantity); if (g.valueUnits != null) e.v.push(g.valueUnits); e.chance += g.perScan || 0;
                if (RARITIES.indexOf(g.rarity) > RARITIES.indexOf(e.rarity)) e.rarity = g.rarity;
                m.set(k, e);
            }
            const cargo = [...m.values()].map(e => { const mq = median(e.q), b = bid(px, e.name); return { id: e.id, name: e.name, regions: e.regions, rarity: e.rarity, category: e.category, medianQuantity: mq, valueUnits: median(e.v), meanChancePerScan: n ? e.chance / n : null, atlasPerFind: b == null || mq == null ? null : mq * b }; })
                .sort((a, b) => b.meanChancePerScan - a.meanChancePerScan || String(a.name).localeCompare(String(b.name)));
            return { patternId: pid, regions: n, cargo };
        });
        const rarityMix = galaxy.map(g => {
            const pc = cells.filter(c => c.patternId === g.patternId), shares = {};
            for (const c of pc) for (const x of c.cargo) inc(shares, x.rarity || 'unknown', x.cond / pc.length);
            return { patternId: g.patternId, shares };
        });
        return {
            source: 'scanning document profiles x policies' + (oddsBy.size ? ' with odds' : '') + (px ? ' and latest.ref.px bids' : ' (no prices)'), asOf,
            oddsBasis: basis, weightsOnlyBasis: WEIGHTS_ONLY, oddsUnavailable, limitsNotApplied: limits,
            quantityBasis: 'base quantity of the loot row (baseQuantityRaw)',
            galaxy, regions, rankRule: 'expected ATLAS per scan at bid, highest first, per pattern; ties by region id', rarityMix
        };
    }

    function activityBlock(doc, px, now, asOf) {
        const sig = doc.signals;
        const policyBy = new Map((doc.policies || []).map(p => [Number(p.patternId), p]));
        const status = {}, patternsInUse = {}, byAttempt = {}, byLastRecovery = {}, consecutive = {};
        const exhaustion = { attempts: 0, reduced: 0, atMaximum: 0, unknownPolicy: 0 };
        const contactsNow = [], misses = { signals: 0, xpAwarded: 0 };
        const recovered = { signals: 0, byCargo: [] }, recBy = new Map();
        let scans = 0;
        const fleets = new Set();
        for (const s of sig) {
            fleets.add(s.fleet);
            scans += num(s.sequence) || 0;
            inc(status, s.status || 'unknown');
            const rh = s.recoveryHistory;
            if (rh) { if (rh.lastRegionId != null && (num(rh.consecutiveRecoveries) || 0) > 0) inc(byLastRecovery, Number(rh.lastRegionId)); inc(consecutive, num(rh.consecutiveRecoveries) || 0); }
            const a = s.attempt;
            if (a) {
                inc(patternsInUse, Number(a.patternId)); inc(byAttempt, Number(a.regionId));
                exhaustion.attempts++;
                const ex = num(a.exhaustionBasisPoints) || 0, po = policyBy.get(Number(a.patternId));
                if (ex > 0) exhaustion.reduced++;
                if (!po) exhaustion.unknownPolicy++; else if (ex > 0 && ex >= num(po.maximumExhaustionBasisPoints)) exhaustion.atMaximum++;
            }
            if (s.contact && s.status === 'contact') {
                const c = s.contact, q = num(c.nominalQuantity), b = bid(px, c.cargo && c.cargo.name), exp = num(c.expiresAt);
                contactsNow.push({ fleet: s.fleet, cargo: c.cargo || null, rarity: c.rarity || null, category: c.category || null, baseQuantity: num(c.baseQuantity), nominalQuantity: q, regionId: a ? Number(a.regionId) : null, patternId: a ? Number(a.patternId) : null, expiresAt: exp, expired: exp != null && now != null ? exp <= now : null, atlasAtBid: b == null || q == null ? null : q * b });
            }
            if (s.noContact) { misses.signals++; misses.xpAwarded += num(s.noContact.xpAwarded) || 0; }
            if (s.receipt) {
                const r = s.receipt, c = r.cargo || {}, k = c.id != null ? c.id : c.name;
                recovered.signals++;
                const g = recBy.get(k) || { cargo: r.cargo || null, rarity: r.rarity || null, finds: 0, accepted: 0, clipped: 0, atlasAtBid: null };
                g.finds++; g.accepted += num(r.acceptedQuantity) || 0; g.clipped += num(r.clippedQuantity) || 0;
                recBy.set(k, g);
            }
        }
        for (const g of recBy.values()) { const b = bid(px, g.cargo && g.cargo.name); g.atlasAtBid = b == null ? null : g.accepted * b; recovered.byCargo.push(g); }
        recovered.byCargo.sort((a, b) => b.finds - a.finds || String(a.cargo && a.cargo.name).localeCompare(String(b.cargo && b.cargo.name)));
        contactsNow.sort((a, b) => (a.expiresAt || 0) - (b.expiresAt || 0));
        return {
            source: 'scanning document signals (one per fleet that has scanned)', asOf,
            fleetsWithSignal: fleets.size, scans, status, patternsInUse,
            regions: { byAttempt, byLastRecovery }, exhaustion, consecutiveRecoveries: consecutive,
            contactsNow, misses, recovered
        };
    }

    function buildScanning(input) {
        const { doc, px, research, now } = input || {};
        if (!doc || typeof doc !== 'object') {
            const m = missing('no scanning document');
            return { v: 1, model: VERSION, now: now == null ? null : now, readAt: null, patterns: m, lootTable: m, activity: m };
        }
        const asOf = num(doc.readAt) != null ? num(doc.readAt) : (now == null ? null : now);
        const havePol = Array.isArray(doc.policies) && doc.policies.length > 0;
        const haveProf = Array.isArray(doc.profiles) && doc.profiles.length > 0;
        return {
            v: 1, model: VERSION, now: now == null ? null : now, readAt: num(doc.readAt),
            patterns: havePol ? patternsBlock(doc, research, asOf) : missing('the document has no pattern policies'),
            lootTable: !havePol ? missing('the document has no pattern policies') : !haveProf ? missing('the document has no regional loot profiles') : lootBlock(doc, px, asOf),
            activity: Array.isArray(doc.signals) ? activityBlock(doc, px, now, asOf) : missing('the document has no signal list')
        };
    }

    // attack transactions read from the chain, per player fleet; see the CONTRACT block at the top
    function buildObserved({ observed, table, roles } = {}) {
        if (!observed || typeof observed !== 'object' || !Array.isArray(observed.rows)) return missing('no attack transactions have been read');
        const meta = observed.meta && typeof observed.meta === 'object' ? observed.meta : {};
        const hullOf = hullResolver(table, roles);
        const rows = [];
        let npcRows = 0;
        for (const r of observed.rows) {
            if (!r || typeof r !== 'object') continue;
            if (Number(r.npc) !== 0) { npcRows++; continue; }
            const hull = typeof r.flag === 'string' ? hullOf(r.flag) : null, hr = hull && hullRole(roles, hull);
            const dps = num(r.dps), ships = num(r.ships), attacks = num(r.attacks), hits = num(r.hits);
            rows.push(Object.assign({}, r, {
                role: hr ? hr.role : null, size: hr ? hr.size : null,
                hitRate: attacks > 0 && hits != null ? hits / attacks : null,
                dpsPerShip: dps != null && ships > 0 ? dps / ships : null
            }));
        }
        const by = new Map();
        for (const r of rows) if (r.role) { const k = (r.size || '') + '|' + r.role; const g = by.get(k) || by.set(k, { size: r.size, role: r.role, list: [] }).get(k); g.list.push(r); }
        const sum = (list, k) => list.reduce((t, r) => t + (num(r[k]) || 0), 0);
        const byRoleSize = [...by.values()].map(({ size, role, list }) => {
            const att = sum(list, 'attacks');
            return {
                size, role, fleets: list.filter(r => num(r.dps) != null).length,
                medianDps: median(list.map(r => num(r.dps))), medianDpsPerShip: median(list.map(r => r.dpsPerShip)),
                hitRate: att > 0 ? sum(list, 'hits') / att : null
            };
        }).sort((a, b) => sizeOrder(a.size) - sizeOrder(b.size) || (a.role < b.role ? -1 : a.role > b.role ? 1 : 0));
        // the only fair comparison: a size where a Fighter flag ship and a Bomber flag ship each have a row with a dps
        const sameSize = [];
        for (const s of SIZES) {
            const f = byRoleSize.find(g => g.size === s && g.role === 'Fighter' && g.fleets > 0), b = byRoleSize.find(g => g.size === s && g.role === 'Bomber' && g.fleets > 0);
            const pick = g => ({ fleets: g.fleets, medianDpsPerShip: g.medianDpsPerShip, hitRate: g.hitRate });
            if (f && b) sameSize.push({ size: s, fighter: pick(f), bomber: pick(b) });
        }
        // what the caption says: attacks of the table's fleets, and attacks left out (NPC rows, fleets not scanned, unknown fleets)
        const npcAttacks = observed.rows.reduce((t, r) => t + (r && typeof r === 'object' && Number(r.npc) !== 0 ? (num(r.attacks) || 0) : 0), 0);
        const tableAttacks = sum(rows, 'attacks');
        const attackersUnknown = num(meta.attackersUnknown), attackersNotScanned = num(meta.attackersNotScanned);
        return {
            source: typeof meta.source === 'string' ? meta.source : 'attack transactions', asOf: num(meta.generatedAt),
            window: meta.window && typeof meta.window === 'object' ? { from: num(meta.window.from), to: num(meta.window.to) } : null,
            burstGapSec: num(meta.burstGapSec), attacks: num(meta.attacks), fleetsScanned: num(meta.fleetsScanned), attackersUnknown, attackersNotScanned,
            fleetsCapped: num(meta.fleetsCapped), tableAttacks, npcAttacks, leftOut: npcAttacks + (attackersUnknown || 0) + (attackersNotScanned || 0),
            npcRows, rows, byRoleSize, sameSize
        };
    }

    const api = { version: VERSION, buildCombat, buildScanning, buildObserved, _median: median };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.C4Balance = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
