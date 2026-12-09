// deck-logistics-model.js - Command Deck, Logistics tab: the planner (2026-12-08). No DOM.
// Asked for by a guild faction director: "a logistics plan to mine all raw minerals to craft <recipe>", three ways,
// each a list of bases with the minerals mined at it and no mineral listed twice.
//   Plan A  closest   every raw at the base nearest to where you measure from (a tie: the richer deposit)
//   Plan B  richest   every raw at the base with its richest deposit (a tie: the nearer base)
//   Plan C  fewest    the smallest set of bases that carries every raw; among the smallest sets, the one whose bases
//                     add up to the least distance. Each raw then sits at the nearest chosen base that carries it
//                     (richness decides only between two chosen bases at the same distance)
// Words:
//   base     a system. One with a starbase where the raw has one; a raw found in no starbase system keeps its
//            other systems and the row says so (noBase)
//   origin   a system distance is measured from (the faction's CSS, any of the player's assets, any system). With
//            several, a base's distance is to the NEAREST of them, and the row names which
//   tagged   a base the player wants used: every raw it carries is mined there, in all three plans, and only the
//            rest is planned. A tagged base skips the zone filter and the starbase rule (the player chose it)
//   method   'ships' (any body, belts included) or 'stakes' (a planet a Tier 1 extractor kit for the raw stands on;
//            with o.faction, a kit locked to another faction does not count - the Deck's own rule, deck-store.js)
//   byShip   o.byShip (the page passes true): under 'stakes', a raw NO stake can mine under the options (no extractor
//            kit exists for it - Zinc, Tritium... - or the kit is another faction's) is planned by SHIP under the same
//            options, and the raw is marked byShip: true. Without it such a raw fell to the fallback below and was
//            sent to a rival's space while the faction's own space had it (owner report 2026-12-08: Ground Plate's
//            Zinc Ore at Prisma for Ustur)
//   fallback o.fallback(planet): where a raw has NO location under the options, the bodies this accepts are used
//            instead (any body, no zone filter) and the raw is marked outside: true. The page passes "outside the
//            faction's space" (owner rule 2026-12-08: such a raw is bought on the Galactic Marketplace, and its
//            location is still shown)
//   held     o.held(sysKey) -> true / false / null (not known). HELD BASES COME FIRST (owner rule 2026-12-08: "always
//            prioritize conquered starbases first, then if not available recommend other faction"): a raw that any
//            base not known to be unheld carries is planned among those bases only, in all three plans; only a raw
//            none of them carries goes to an unheld base, and only a raw the space lacks goes outside (fallback).
//            A base with a raw marked outside has buy: 'outside';
//            else a base held() says false for has buy: 'unheld'; else buy: null. plan.buy counts the raws at such bases
// Distance is the map's (system to system, the same unit as Galaxy.dist). Nothing here is a yield or a travel time.
(function () {
    'use strict';

    // plan C's search keeps the best set found (proven: false) past this many nodes, or past o.budgetMs of wall time
    // (the page passes 250 ms: a 50-raw bill otherwise held the main thread for up to 2 s per click, review 2026-12-08)
    const NODE_BUDGET = 250000;
    const EPS = 1e-9;
    const FACTIONS = ['oni', 'mud', 'ustur'];

    class Logistics {
        constructor(se, galaxy) { this.se = se; this.G = galaxy; }

        // the distance from a system to the nearest origin: { d, origin } (d = 0 and origin = null with no origin)
        near(sysKey, origins) {
            let d = Infinity, origin = null;
            (origins || []).forEach(o => { const x = this.G.dist(sysKey, o); if (x != null && (x < d - EPS || (Math.abs(x - d) <= EPS && origin && o < origin))) { d = x; origin = o; } });
            return origin == null ? { d: 0, origin: null } : { d, origin };
        }

        // every system the raw can be mined in under the options, one row per system with its best body:
        // [{ sysKey, sys, richness, body, bodies (count), d, origin, tagged }]
        //   o.method, o.allow(planet) -> false to leave a body out (the zone filter), o.origins, o.tagged
        // The starbase rule is applied by plan(), not here.
        candidates(rawId, o) {
            o = o || {};
            const stakes = o.method === 'stakes', tagged = new Set(o.tagged || []), by = new Map();
            this.se.bodiesOf(rawId).forEach(p => {
                const isTag = tagged.has(p.sysKey);
                if (stakes && !(p.stakeable && this.kitFor(p, rawId, o.faction))) return;
                if (!isTag && o.allow && !o.allow(p)) return;
                const rich = p.deposits.get(rawId).richness, c = by.get(p.sysKey);
                if (!c) by.set(p.sysKey, { sysKey: p.sysKey, richness: rich, body: p, bodies: 1, tagged: isTag });
                else { c.bodies++; if (rich > c.richness || (rich === c.richness && p.name.localeCompare(c.body.name) < 0)) { c.richness = rich; c.body = p; } }
            });
            const out = [];
            by.forEach(c => { const sys = this.G.byKey.get(c.sysKey); if (!sys) return; const n = this.near(c.sysKey, o.origins); out.push(Object.assign(c, { sys, d: n.d, origin: n.origin })); });
            return out;
        }

        // a Tier 1 extractor kit for the raw that stands on this planet and that the faction may run (no faction
        // given: any kit). A kit with several faction tags is open to each of them.
        kitFor(planet, rawId, faction) {
            return (this.se.extractors.get(rawId + '|1') || []).find(b => { if (!this.se.usable(b, planet, 1)) return false; if (!faction) return true; const f = (b.requiredTags || []).filter(t => FACTIONS.includes(t)); return !f.length || f.includes(faction); }) || null;
        }

        // raws: [{ name, id, need }]  ->  { plans: { A, B, C }, missing: [raw], raws, origins, tagged }
        // a plan: { key, bases: [{ sysKey, name, sb, d, origin, tagged, raws: [{ name, id, need, richness, body, belt, noBase }] }],
        //           count, dist (sum of the bases' distances), far (the farthest), rich (mean richness over the raws), proven }
        // bases are listed nearest first; a tagged base that carries nothing of the bill is listed with no raws.
        plan(raws, o) {
            o = o || {};
            const tagged = (o.tagged || []).filter(k => this.G.byKey.has(k));
            const origins = (o.origins || []).filter(k => this.G.byKey.has(k));
            const opt = Object.assign({}, o, { tagged, origins });
            const rows = [], missing = [];
            (raws || []).forEach(r => {
                let c = this.candidates(r.id, opt), byShip = false;
                // no stake can mine it under the options (no kit: Zinc; a kit locked to a rival): the same space, by ship
                if (!c.length && o.byShip && o.method === 'stakes') { c = this.candidates(r.id, Object.assign({}, opt, { method: 'ships' })); byShip = c.length > 0; }
                const atTag = c.filter(x => x.tagged);
                let noBase = false, outside = false;
                if (!c.length && typeof o.fallback === 'function') { c = this.candidates(r.id, Object.assign({}, opt, { method: 'ships', allow: o.fallback, tagged: [] })); outside = c.length > 0; }
                if (atTag.length) c = atTag;                                        // a tagged base carries it: mined there
                else {
                    const withBase = c.filter(x => x.sys.sb > 0); if (withBase.length) c = withBase; else noBase = c.length > 0;
                    // held bases first: among them only, when any carries the raw
                    if (!outside && typeof o.held === 'function') { const mine = c.filter(x => o.held(x.sysKey) !== false); if (mine.length) c = mine; }
                }
                if (!c.length) { missing.push(r); return; }
                rows.push({ raw: r, cands: c, pinned: atTag.length > 0, noBase, outside, byShip });
            });
            const closer = (a, b) => (Math.abs(a.d - b.d) > EPS ? a.d - b.d : b.richness - a.richness || a.sys.name.localeCompare(b.sys.name) || (a.sysKey < b.sysKey ? -1 : 1));
            const richer = (a, b) => (b.richness - a.richness || (Math.abs(a.d - b.d) > EPS ? a.d - b.d : 0) || a.sys.name.localeCompare(b.sys.name) || (a.sysKey < b.sysKey ? -1 : 1));
            const pick = cmp => rows.map(row => ({ row, c: row.cands.slice().sort(cmp)[0] }));
            const build = (key, picks, extra) => {
                const by = new Map();
                tagged.forEach(k => { const sys = this.G.byKey.get(k), n = this.near(k, origins); by.set(k, { sysKey: k, name: sys.name, sb: sys.sb, d: n.d, origin: n.origin, tagged: true, raws: [] }); });
                picks.forEach(({ row, c }) => {
                    const b = by.get(c.sysKey) || by.set(c.sysKey, { sysKey: c.sysKey, name: c.sys.name, sb: c.sys.sb, d: c.d, origin: c.origin, tagged: false, raws: [] }).get(c.sysKey);
                    b.raws.push({ name: row.raw.name, id: row.raw.id, need: row.raw.need, richness: c.richness, body: c.body, belt: c.body.cat === 3, bodies: c.bodies, noBase: row.noBase, outside: row.outside, byShip: row.byShip });
                });
                const bases = Array.from(by.values()).sort((a, b) => (Math.abs(a.d - b.d) > EPS ? a.d - b.d : a.name.localeCompare(b.name)));
                bases.forEach(b => b.raws.sort((x, y) => x.name.localeCompare(y.name)));
                bases.forEach(b => { b.buy = b.raws.some(x => x.outside) ? 'outside' : (b.raws.length && typeof o.held === 'function' && o.held(b.sysKey) === false ? 'unheld' : null); });
                const used = bases.filter(b => b.raws.length), n = picks.length;
                return Object.assign({ key, bases, buy: used.reduce((a, b) => a + (b.buy ? b.raws.length : 0), 0), count: used.length, dist: used.reduce((a, b) => a + b.d, 0), far: used.reduce((a, b) => Math.max(a, b.d), 0),
                    rich: n ? picks.reduce((a, p) => a + p.c.richness, 0) / n : 0, proven: true }, extra || {});
            };
            const A = build('A', pick(closer)), B = build('B', pick(richer));
            const cover = this.cover(rows, closer, o.budgetMs);
            const C = build('C', cover.picks, { proven: cover.proven });
            return { plans: { A, B, C }, missing, raws: rows.map(r => r.raw), origins, tagged };
        }

        // Plan C. Pinned rows (a tagged base carries the raw) are settled first and their bases count as chosen for
        // free. For the rest: the fewest further bases that carry every raw, then the least summed distance.
        // Greedy gives the first answer (most new raws per base, the nearer on a tie); a depth-first search with that
        // answer as its bound then looks for a smaller or nearer set. Every raw ends at the nearest chosen base that
        // carries it. -> { picks: [{ row, c }], proven }
        cover(rows, closer, budgetMs) {
            const stopAt = budgetMs > 0 && isFinite(budgetMs) ? Date.now() + budgetMs : Infinity;
            const picks = [], free = [];
            rows.forEach(row => { if (row.pinned) picks.push({ row, c: row.cands.slice().sort(closer)[0] }); else free.push(row); });
            const chosen0 = new Set(picks.map(p => p.c.sysKey));
            // a raw one of the already chosen bases carries needs no new base
            const open = free.filter(row => !row.cands.some(c => chosen0.has(c.sysKey)));
            let proven = true, chosen = new Set(chosen0);
            if (open.length) {
                // systems -> the set of open raws each carries, as indexes
                const sysMap = new Map();
                open.forEach((row, i) => row.cands.forEach(c => { const s = sysMap.get(c.sysKey) || sysMap.set(c.sysKey, { key: c.sysKey, d: c.d, name: c.sys.name, set: new Set() }).get(c.sysKey); s.set.add(i); }));
                let systems = Array.from(sysMap.values());
                const before = (a, b) => (Math.abs(a.d - b.d) > EPS ? a.d < b.d : a.name !== b.name ? a.name < b.name : a.key < b.key);
                // a system whose raws are all carried by another one at least as near can never be needed
                systems = systems.filter(a => !systems.some(b => b !== a && a.set.size <= b.set.size && [...a.set].every(i => b.set.has(i)) && (a.set.size < b.set.size ? b.d <= a.d + EPS : before(b, a))));
                const byRaw = open.map((_, i) => systems.filter(s => s.set.has(i)));
                const N = open.length, maxCover = systems.reduce((a, s) => Math.max(a, s.set.size), 1);
                // greedy bound
                let best = [], covered = new Set();
                while (covered.size < N) {
                    let top = null, gain = 0;
                    systems.forEach(s => { let g = 0; s.set.forEach(i => { if (!covered.has(i)) g++; }); if (g > gain || (g === gain && g > 0 && before(s, top))) { top = s; gain = g; } });
                    if (!top) break;
                    best.push(top); top.set.forEach(i => covered.add(i));
                }
                let bestDist = best.reduce((a, s) => a + s.d, 0), nodes = 0;
                const cov = new Array(N).fill(0), stack = [];
                const dfs = (left, dist) => {
                    if (!left) { if (stack.length < best.length || (stack.length === best.length && dist < bestDist - EPS)) { best = stack.slice(); bestDist = dist; } return; }
                    const floor = stack.length + Math.ceil(left / maxCover);
                    if (floor > best.length || (floor === best.length && dist >= bestDist - EPS)) return;
                    if (++nodes > NODE_BUDGET || ((nodes & 255) === 0 && Date.now() > stopAt)) { proven = false; return; }
                    // branch on the open raw the fewest systems carry
                    let pivot = -1, few = Infinity;
                    for (let i = 0; i < N; i++) if (!cov[i] && byRaw[i].length < few) { few = byRaw[i].length; pivot = i; }
                    const opts = byRaw[pivot].map(s => { let g = 0; s.set.forEach(i => { if (!cov[i]) g++; }); return { s, g }; }).sort((a, b) => b.g - a.g || (before(a.s, b.s) ? -1 : 1));
                    for (const { s, g } of opts) {
                        s.set.forEach(i => { cov[i]++; }); stack.push(s);
                        dfs(left - g, dist + s.d);
                        stack.pop(); s.set.forEach(i => { cov[i]--; });
                        if (!proven) return;
                    }
                };
                dfs(N, 0);
                best.forEach(s => chosen.add(s.key));
            }
            free.forEach(row => { const c = row.cands.filter(x => chosen.has(x.sysKey)).sort(closer)[0]; if (c) picks.push({ row, c }); });
            return { picks, proven };
        }

        // Which of several systems is the best single place to measure from: for each, plan A's mean distance per
        // raw (every raw at its nearest base from that system alone). Lower is better placed.
        //   -> Map sysKey -> { mean, reach (raws with a base), far }
        score(raws, keys, o) {
            const out = new Map(), opt = Object.assign({}, o, { tagged: [], origins: [] });
            const cands = (raws || []).map(r => { const c = this.candidates(r.id, opt), sb = c.filter(x => x.sys.sb > 0); return sb.length ? sb : c; }).filter(c => c.length);
            (keys || []).forEach(k => {
                if (!this.G.byKey.has(k)) return;
                let sum = 0, far = 0;
                cands.forEach(c => { let d = Infinity; c.forEach(x => { const v = this.G.dist(x.sysKey, k); if (v < d) d = v; }); sum += d; if (d > far) far = d; });
                out.set(k, { mean: cands.length ? sum / cands.length : 0, reach: cands.length, far });
            });
            return out;
        }
    }
    Logistics.NODE_BUDGET = NODE_BUDGET;

    window.CommandDeck = Object.assign(window.CommandDeck || {}, { Logistics });
})();
