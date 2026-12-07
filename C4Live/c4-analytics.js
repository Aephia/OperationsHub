/* C4 Live analytics charts: window.C4Analytics = { version, build(latest, bodies), render(el, model, opts), sections }.
   build() is pure (no DOM, no clock, no fetch) and safe on missing or old fields: every figure is derived from the chain
   rows in latest.json / bodies.json and nothing else. render() fills el with inline SVG built as an HTML string whose
   styling comes only from classes in c4-analytics.css and SVG presentation attributes (no style attribute, no <script>);
   every string that came from the chain is escaped. Quartiles are linear interpolation between order statistics.
   Plain script, no dependencies. In Node it also module.exports the same object. */
(function (root) {
    'use strict';

    // combat and scanning come last: both are drawn from reads the page makes only when the section is opened (like crafting)
    var SECTIONS = ['mining', 'council', 'governance', 'stakes', 'compare', 'economy', 'crafting', 'combat', 'scanning'];
    var SIZE_ORDER = ['xx-small', 'x-small', 'small', 'medium', 'large', 'capital', 'commander', 'titan'];
    var FACS = ['mud', 'oni', 'ustur', 'unaligned'];
    var FAC_NAME = { mud: 'MUD', oni: 'ONI', ustur: 'Ustur', unaligned: 'Unaligned' };
    var KIND_ORDER = ['central_hub', 'cultivation_hub', 'extraction_hub', 'processing_hub', 'storage_hub', 'farm_hub',
        'power_plant', 'crew_quarters', 'storage_module', 'farm', 'extractor', 'processor'];
    var HOUR = 3600;
    var FRESH = 'needs a fresh read';

    // ---------------------------------------------------------------- numbers
    function fin(v) { return typeof v === 'number' && isFinite(v); }
    function arr(v) { return Array.isArray(v) ? v : []; }
    function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }
    function str(v) { return typeof v === 'string' ? v : ''; }
    function fac(f) { return FACS.indexOf(f) >= 0 ? f : 'unaligned'; }
    function quantile(sorted, q) {
        if (!sorted.length) return null;
        var p = (sorted.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p);
        return sorted[lo] + (sorted[hi] - sorted[lo]) * (p - lo);
    }
    function stats(vals) {
        var s = vals.filter(fin).sort(function (a, b) { return a - b; });
        if (!s.length) return null;
        return { n: s.length, min: s[0], q1: quantile(s, 0.25), med: quantile(s, 0.5), q3: quantile(s, 0.75), max: s[s.length - 1] };
    }
    function median(vals) { var s = stats(vals); return s ? s.med : null; }
    function sum(vals) { var t = 0; for (var i = 0; i < vals.length; i++) t += vals[i]; return t; }
    function sumN(rows) { var t = 0; rows.forEach(function (e) { t += e.n; }); return t; }
    function sumArr(a) { var t = 0; a.forEach(function (v) { t += v; }); return t; }
    function dict() { return Object.create(null); }   // a map keyed by chain strings: a name like __proto__ or constructor is a plain key
    function bump(map, key, by) { map[key] = (map[key] || 0) + by; }
    function sizeRank(s) { var i = SIZE_ORDER.indexOf(s); return i < 0 ? 100 : i; }
    // a ship config name as shown: without the trailing " Default Config" (the full name stays in the hover text and the card)
    function shortModel(n) { return String(n).replace(/\s+Default Config$/, ''); }
    // the ships of a fleet as [{name, n}], largest first (ties by name); types = {shipConfigName: count}
    function compOf(types) {
        var t = obj(types), out = [];
        if (!t) return out;
        Object.keys(t).forEach(function (k) { if (fin(t[k]) && t[k] > 0) out.push({ name: k, n: t[k] }); });
        return out.sort(function (a, b) { return b.n - a.n || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });
    }
    // buildings of one kind on a stake, by the same floor rule as the building counts; null when the stake lists no buildings
    function kindCount(s, kind) {
        if (!Array.isArray(s.bl)) return null;
        var t = 0;
        s.bl.forEach(function (b) { if (obj(b) && b.k === kind && fin(b.q) && b.q > 0) t += Math.floor(b.q); });
        return t;
    }

    // ---------------------------------------------------------------- build
    // balance (optional): { combat, scanning }, each null | { pending: true, progress } | { failed: true, why } |
    // { model: the C4Balance block set, ...page extras }. The models are built by the page with c4-balance-model.js.
    function balState(w) {
        var o = obj(w);
        if (!o) return { state: 'none' };
        if (o.failed === true) return { state: 'failed', why: str(o.why), page: o };
        if (o.pending === true) return { state: 'pending', progress: obj(o.progress), page: o };
        var m = obj(o.model);
        if (!m || m.v !== 1) return { state: 'failed', why: 'the balance model gave no answer' };
        return { state: 'ok', m: m, page: o };
    }
    function build(latest, bodies, crafting, balance) {
        var L = obj(latest) || {};
        var fleets = arr(L.fleets).filter(obj), owners = arr(L.owners).filter(obj), stakes = arr(L.stakes).filter(obj);
        var bodyList = bodies && Array.isArray(bodies.bodies) ? bodies.bodies.filter(obj) : null;
        var ownerFac = dict();
        var ownerName = dict();
        owners.forEach(function (o) { if (str(o.p)) { ownerFac[o.p] = fac(o.fa); if (str(o.name)) ownerName[o.p] = o.name; } });
        var model = {
            version: '1',
            counts: { fleets: fleets.length, owners: owners.length, stakes: stakes.length },
            mining: buildMining(fleets, ownerName),
            council: buildCouncil(owners, L.research),
            stakes: buildStakes(stakes, bodyList, ownerName),
            compare: null,
            economy: null,
            crafting: buildCrafting(crafting),
            combat: balState(balance && balance.combat),
            scanning: balState(balance && balance.scanning),
            gov: buildGov(L.gov, arr(L.systems).filter(obj), ownerName)
        };
        model.compare = buildCompare(fleets, owners, stakes, ownerFac, model.mining.rows, model.stakes, ownerName);
        model.compare.profit = buildProfit(model.mining.rows, stakes, obj(L.ref), fleets, L.statKeys);
        priceRate(model.compare.rate, obj(L.ref));
        model.economy = buildEconomy(arr(L.systems).filter(obj), model.mining.rows, stakes, ownerName);
        return model;
    }

    function buildMining(fleets, ownerName) {
        var rows = [], miningFleets = 0;
        fleets.forEach(function (f) {
            if (!(obj(f.s) && f.s.kind === 'mining')) return;
            miningFleets++;
            var m = obj(f.mine);
            if (!m || !fin(m.ups) || !(m.ups > 0) || !fin(f.ships) || !(f.ships > 0)) return;
            var crew = fin(f.crew) && f.crew > 0 ? f.crew : 0;
            var comp = compOf(f.types), outs = arr(m.out).filter(function (x) { return obj(x) && str(x.r) && fin(x.ups) && x.ups >= 0; });
            rows.push({
                // detail the dot cards show, kept on the row so no card looks a fleet up again from a rounded label
                a: str(f.a), o: str(f.o), owner: str(f.o) && ownerName[f.o] ? ownerName[f.o] : '', comp: comp, pure: comp.length === 1 ? comp[0].name : null,
                mines: outs.slice().sort(function (a, b) { return b.ups - a.ups || (a.r < b.r ? -1 : 1); }).map(function (x) { return x.r; }),
                n: str(f.n), fa: fac(f.fa), ships: f.ships, crew: crew, size: str(f.flagSize) || 'unknown',
                ups: m.ups, base: fin(m.baseUps) && m.baseUps > 0 ? m.baseUps : 0,
                yps: m.ups / f.ships, ypc: crew > 0 ? m.ups / crew : null,
                out: arr(m.out).filter(function (x) { return obj(x) && str(x.r) && fin(x.ups) && x.ups >= 0; })
            });
        });
        // by flagship size
        var sizes = dict();
        rows.forEach(function (r) { (sizes[r.size] = sizes[r.size] || []).push(r); });
        var bySize = Object.keys(sizes).sort(function (a, b) { return sizeRank(a) - sizeRank(b) || (a < b ? -1 : 1); }).map(function (k) {
            var list = sizes[k], st = stats(list.map(function (r) { return r.yps; }));
            var cs = stats(list.filter(function (r) { return r.ypc != null; }).map(function (r) { return r.ypc; }));
            return { size: k, n: st.n, min: st.min, q1: st.q1, med: st.med, q3: st.q3, max: st.max, crew: cs, day: sum(list.map(function (r) { return r.ups; })) * DAY };
        });
        var scatter = rows.map(function (r, i) { return { n: r.n, fa: r.fa, ships: r.ships, yps: r.yps, k: 'f' + i }; });
        rows.forEach(function (r, i) { r.k = 'f' + i; });
        var rich = rows.filter(function (r) { return r.base > 0; });
        var ratios = rich.map(function (r) { return r.ups / r.base; });
        var richness = {
            points: rich.map(function (r) { return { n: r.n, fa: r.fa, base: r.base, ups: r.ups, k: r.k }; }),
            excluded: rows.length - rich.length, medianRatio: median(ratios)
        };
        var res = dict();
        rows.forEach(function (r) {
            var seen = dict();
            r.out.forEach(function (o) {
                var e = res[o.r] = res[o.r] || { r: o.r, ups: 0, ships: 0, fleets: 0 };
                e.ups += o.ups;
                if (!seen[o.r]) { seen[o.r] = 1; e.ships += r.ships; e.fleets++; }
            });
        });
        var topRes = Object.keys(res).map(function (k) { var e = res[k]; return { r: e.r, ups: e.ups, ships: e.ships, fleets: e.fleets, yps: e.ships > 0 ? e.ups / e.ships : 0 }; })
            .filter(function (e) { return e.ships > 0; })
            .sort(function (a, b) { return b.yps - a.yps || (a.r < b.r ? -1 : 1); });
        return {
            fleetsRead: fleets.length, miningFleets: miningFleets, n: rows.length, rows: rows,
            bySize: bySize, scatter: scatter, richness: richness, topRes: topRes.slice(0, 10), resTotal: topRes.length
        };
    }

    // the six skills a player record carries, each with xp and a level
    var SKILLS = [['pilot', 'Pilot'], ['dataRunner', 'Data runner'], ['mining', 'Mining'], ['building', 'Building'], ['crafting', 'Crafting'], ['combat', 'Combat']];
    function skillsOf(list) {
        var out = {};
        SKILLS.forEach(function (sk) {
            out[sk[0]] = list.map(function (o) { var x = obj(o.xp), m = x && obj(x[sk[0]]); return m ? m.lvl : NaN; }).filter(function (v) { return fin(v) && v >= 0; }).sort(function (a, b) { return a - b; });
        });
        return out;
    }
    // Research nodes (2026-11-28): who picked which node of the research tree. owners[].nodes = the node ids a player holds (null =
    // not read); rs = latest.research, the catalogue [{ id, n: name, t: [tree keys], lv: [minimum level per tree] }]. A node is
    // listed in each CAREER tree it names; a node whose only tree is council rank sits in the council rank window; a node that names
    // council rank and a career sits in the career's window, with the rank level kept as a tag. A node every counted player holds
    // (the starting node) is left out of the windows and named. Only players whose nodes were read count towards N.
    var TREES = [['councilRank', 'Council rank'], ['pilot', 'Pilot'], ['dataRunner', 'Data runner'], ['mining', 'Mining'], ['building', 'Building'], ['crafting', 'Crafting'], ['combat', 'Combat']];
    var TREE_NAME = dict();
    TREES.forEach(function (t) { TREE_NAME[t[0]] = t[1]; });
    var RES_TOP = 15;
    function isId(v) { return fin(v) && Math.floor(v) === v; }
    function buildResearch(owners, rs) {
        var byId = dict(), ids = [];
        arr(obj(rs) && rs.nodes).forEach(function (e) { if (obj(e) && isId(e.id) && !byId[e.id]) { byId[e.id] = e; ids.push(e.id); } });
        ids.sort(function (a, b) { return a - b; });
        var held = dict(), N = 0, sizes = [], H;
        owners.forEach(function (o) {
            if (!Array.isArray(o.nodes)) return;
            N++;
            var seen = dict(), k = 0;
            o.nodes.forEach(function (id) { if (isId(id) && !seen[id]) { seen[id] = true; k++; bump(held, id, 1); } });
            sizes.push(k);
        });
        if (!ids.length || !N) return { state: 'none', players: N };
        var nodes = ids.map(function (id) {
            var e = byId[id], t = arr(e.t), lv = arr(e.lv), trees = [], rank = null;
            t.forEach(function (k, i) { if (TREE_NAME[k] && trees.indexOf(k) < 0) { trees.push(k); if (k === 'councilRank' && fin(lv[i])) rank = lv[i]; } });
            var careers = trees.filter(function (k) { return k !== 'councilRank'; });
            return { id: id, name: str(e.n) || ('node ' + id), n: held[id] || 0, trees: trees, rank: rank, wins: careers.length ? careers : trees };
        });
        // "held by every player" is decided over the players who hold at least one node (H): a player with an empty list must not switch the rule off.
        // N (every player whose nodes were read) stays the base of the bars and the percents.
        H = sizes.filter(function (k) { return k > 0; }).length;
        var left = nodes.filter(function (e) { return H >= 2 && e.n === H; });
        var placed = nodes.filter(function (e) { return !(H >= 2 && e.n === H); });
        var wins = TREES.map(function (t) {
            var rows = placed.filter(function (e) { return e.wins.indexOf(t[0]) >= 0; });
            return { key: t[0], label: t[1], rows: rows, zero: rows.filter(function (e) { return e.n === 0; }).length,
                left: left.filter(function (e) { return e.wins.indexOf(t[0]) >= 0; }).map(function (e) { return e.name; }) };
        });
        var top = placed.filter(function (e) { return e.n > 0 && e.trees.length; })
            .sort(function (a, b) { return b.n - a.n || a.id - b.id; }).slice(0, RES_TOP);
        var unknown = Object.keys(held).filter(function (k) { return !byId[k]; }).length;
        return { state: 'ok', players: N, known: nodes.length, picked: nodes.filter(function (e) { return e.n > 0; }).length, unknown: unknown,
            left: left.map(function (e) { return e.name; }), noTree: placed.filter(function (e) { return !e.trees.length; }).length,
            median: median(sizes), top: top, wins: wins };
    }
    function buildCouncil(owners, rs) {
        var groups = dict(), unranked = 0;
        owners.forEach(function (o) {
            if (!fin(o.rank)) { unranked++; return; }
            (groups[o.rank] = groups[o.rank] || []).push(o);
        });
        function vals(list, fn) { return list.map(fn).filter(fin); }
        var ranks = Object.keys(groups).map(Number).sort(function (a, b) { return a - b; }).map(function (k) {
            var g = groups[k];
            var lv = vals(g, function (o) { var x = obj(o.xp), m = x && obj(x.mining); return m ? m.lvl : NaN; });
            return {
                rank: k, n: g.length,
                fleets: median(vals(g, function (o) { return o.fleets; })),
                ships: median(vals(g, function (o) { return o.ships; })),
                stakes: median(vals(g, function (o) { return o.stakes; })),
                ups: median(vals(g, function (o) { return o.ups; })),
                atlas: median(vals(g, function (o) { return o.atlas; })),
                // the same five figures added up over the rank's players; mining as units a day (rate x 86,400)
                tot: { fleets: sum(vals(g, function (o) { return o.fleets; })), ships: sum(vals(g, function (o) { return o.ships; })), stakes: sum(vals(g, function (o) { return o.stakes; })),
                    ups: sum(vals(g, function (o) { return o.ups; })) * DAY, atlas: sum(vals(g, function (o) { return o.atlas; })) },
                lvl: median(lv), lvls: lv.slice().sort(function (a, b) { return a - b; }), skills: skillsOf(g)
            };
        });
        // over every ranked player: the median and the highest level of each skill
        var all = [], skill = {}, withSkill = 0;
        Object.keys(groups).forEach(function (k) { all = all.concat(groups[k]); });
        var sa = skillsOf(all);
        SKILLS.forEach(function (sk) { var l = sa[sk[0]]; skill[sk[0]] = { n: l.length, med: median(l), max: l.length ? l[l.length - 1] : null }; });
        all.forEach(function (o) { var x = obj(o.xp); if (x && SKILLS.some(function (sk) { var m = obj(x[sk[0]]); return m && fin(m.lvl); })) withSkill++; });
        return { owners: owners.length, ranked: owners.length - unranked, unranked: unranked, ranks: ranks, skill: skill, withSkill: withSkill, research: buildResearch(owners, rs) };
    }

    // Emission and starbases (2026-11-23): what enters the economy at the rate of this read, who produces it, and the level
    // every starbase stands at. A rate is units per SECOND in the read; a "day" here is that rate times 86,400, not a measured day.
    var DAY = 86400, ECO_TOP = 12, ECO_HEAD = 5;
    function buildEconomy(systems, mrows, stakes, ownerName) {
        var res = dict(), who = dict(), ships = 0, st = 0;
        function add(r, o, ups, side) {
            var e = res[r] = res[r] || { r: r, ships: 0, stakes: 0 };
            e[side] += ups;
            if (o) bump(who, o, ups);
        }
        mrows.forEach(function (m) { m.out.forEach(function (x) { add(x.r, m.o, x.ups, 'ships'); ships += x.ups; }); });
        var stakesOut = 0;
        stakes.forEach(function (s) {
            var any = false;
            arr(s.out).forEach(function (x) { if (obj(x) && str(x.r) && fin(x.ps) && x.ps > 0) { add(x.r, str(s.o), x.ps, 'stakes'); st += x.ps; any = true; } });
            if (any) stakesOut++;
        });
        var list = Object.keys(res).map(function (k) { var e = res[k]; return { r: e.r, ships: e.ships * DAY, stakes: e.stakes * DAY, day: (e.ships + e.stakes) * DAY }; })
            .filter(function (e) { return e.day > 0; })
            .sort(function (a, b) { return b.day - a.day || (a.r < b.r ? -1 : 1); });
        var prod = Object.keys(who).map(function (p) { return { o: p, owner: ownerName[p] || '', day: who[p] * DAY }; })
            .filter(function (e) { return e.day > 0; })
            .sort(function (a, b) { return b.day - a.day || (a.o < b.o ? -1 : 1); });
        var total = (ships + st) * DAY, head = sum(prod.slice(0, ECO_HEAD).map(function (e) { return e.day; }));
        var named = sum(prod.map(function (e) { return e.day; }));
        // sinks the read can see: what claim stakes consume each second, and the ATLAS sitting in their rent balances
        var use = dict(), stakesUse = 0, rentBal = 0, rentN = 0, emitDay = dict();
        list.forEach(function (e) { emitDay[e.r] = e.day; });
        stakes.forEach(function (s) {
            var any = false, r = obj(s.rent);
            arr(s.use).forEach(function (x) { if (obj(x) && str(x.r) && fin(x.ps) && x.ps > 0) { bump(use, x.r, x.ps); any = true; } });
            if (any) stakesUse++;
            if (r && fin(r.bal) && r.bal >= 0) { rentBal += r.bal; rentN++; }
        });
        var sinks = Object.keys(use).map(function (k) { return { r: k, day: use[k] * DAY, emit: emitDay[k] || 0 }; })
            .sort(function (a, b) { return b.day - a.day || (a.r < b.r ? -1 : 1); });
        // starbases: one row per level, split by the faction that holds the system
        var lv = dict(), sbN = 0;
        systems.forEach(function (s) {
            if (!fin(s.lvl) || s.lvl < 0 || Math.floor(s.lvl) !== s.lvl) return;
            var e = lv[s.lvl] = lv[s.lvl] || { lvl: s.lvl, n: 0, by: { mud: 0, oni: 0, ustur: 0, unaligned: 0 } };
            e.n++; e.by[fac(s.f)]++; sbN++;
        });
        return {
            res: list.slice(0, ECO_TOP), resTotal: list.length, day: total, shipsDay: ships * DAY, stakesDay: st * DAY,
            fleets: mrows.length, stakesOut: stakesOut,
            sinks: sinks, sinkDay: sum(sinks.map(function (e) { return e.day; })), stakesUse: stakesUse, rentBal: rentBal, rentN: rentN, stakesRead: stakes.length,
            producers: prod.length, median: median(prod.map(function (e) { return e.day; })), mean: prod.length ? named / prod.length : null,
            head: prod.slice(0, ECO_HEAD), headDay: head, restDay: named - head, namedDay: named,
            levels: Object.keys(lv).map(Number).sort(function (a, b) { return a - b; }).map(function (k) { return lv[k]; }), systems: sbN, systemsRead: systems.length
        };
    }

    // Crafting (2026-11-23): jobs started per recipe, from the lifetime counter each recipe stores on chain. A job can
    // craft any quantity, so jobs x ingredient quantity is only a FLOOR for what was consumed (kept for the hover text).
    // doc: the collector's craftingDoc, or { pending: true } while it is being read, or { failed: true }.
    var CRAFT_TOP = 15;
    function buildCrafting(doc) {
        var d = obj(doc);
        if (!d) return { state: 'none', src: null };
        if (d.pending === true) return { state: 'pending', src: doc };
        if (d.failed === true || !Array.isArray(d.recipes)) return { state: 'failed', src: doc };
        function items(a) { return arr(a).filter(function (x) { return Array.isArray(x) && str(x[0]) && fin(x[1]) && x[1] >= 0; }).map(function (x) { return { r: x[0], q: x[1] }; }); }
        var rec = d.recipes.filter(function (r) { return obj(r) && str(r.n) && fin(r.u) && r.u > 0; }).map(function (r) { return { n: r.n, u: r.u, i: items(r.i), o: items(r.o) }; })
            .sort(function (a, b) { return b.u - a.u || (a.n < b.n ? -1 : 1); });
        var jobs = sumArr(rec.map(function (r) { return r.u; }));
        var ing = dict();
        rec.forEach(function (r) {
            var seen = dict();
            r.i.forEach(function (x) {
                var e = ing[x.r] = ing[x.r] || { r: x.r, jobs: 0, floor: 0, recipes: 0 };
                e.floor += r.u * x.q;
                if (!seen[x.r]) { seen[x.r] = 1; e.jobs += r.u; e.recipes++; }
            });
        });
        var byIng = Object.keys(ing).map(function (k) { return ing[k]; }).sort(function (a, b) { return b.jobs - a.jobs || (a.r < b.r ? -1 : 1); });
        return {
            state: 'ok', src: doc, at: fin(d.generatedAt) ? d.generatedAt : null, read: fin(d.read) ? d.read : null,
            used: rec.length, jobs: jobs, recipes: rec.slice(0, CRAFT_TOP), byIng: byIng.slice(0, CRAFT_TOP), ingN: byIng.length
        };
    }

    function buildStakes(stakes, bodyList, ownerName) {
        var m = { n: stakes.length, state: 'none', has: { bl: false, pw: false, out: false, cap: false, use: false }, bodies: !!bodyList };
        if (!stakes.length) return m;
        var subOf = dict();
        if (bodyList) bodyList.forEach(function (b) { if (str(b.a)) subOf[b.a] = str(b.sub); });
        var type = dict(), tier = dict(), state = dict(), bpsDist = dict(), kinds = dict(), prod = dict(), perOwner = dict(), power = [], fills = [];
        var bpsN = 0, bpsFromBl = 0, prodStakes = 0, prodTotal = 0;
        // the stakes behind each bar of the two Buildings charts: per building count and per kind, each entry one stake with its count
        var distList = dict(), kindList = dict();
        var entry = function (s, v) { return { id: str(s.a), name: str(s.sysName), tier: fin(s.tier) ? s.tier : null, o: str(s.o), owner: ownerName && str(s.o) && ownerName[s.o] ? ownerName[s.o] : '', v: v }; };
        var byCount = function (a, b) { return b.v - a.v || (a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); };
        var fuelB = [0, 0, 0, 0, 0, 0], fuelN = 0, burnTotal = 0, burnStakes = 0;
        stakes.forEach(function (s) {
            bump(type, (bodyList && subOf[s.body]) || 'unknown', 1);
            bump(tier, fin(s.tier) ? String(s.tier) : 'unknown', 1);
            bump(state, str(s.st) || 'unknown', 1);
            if (str(s.o)) bump(perOwner, s.o, 1);
            var cnt = null;
            if (Array.isArray(s.bl)) {
                m.has.bl = true; bpsFromBl++;
                cnt = 0;
                var kq = dict();
                s.bl.forEach(function (b) {
                    if (!obj(b)) return;
                    var q = fin(b.q) && b.q > 0 ? Math.floor(b.q) : 0;   // one rule with the stake view: floor of a positive number, else not counted
                    if (!(q > 0)) return;
                    cnt += q; bump(kinds, str(b.k) || 'unknown', q); bump(kq, str(b.k) || 'unknown', q);
                });
                Object.keys(kq).forEach(function (k) { (kindList[k] = kindList[k] || []).push(entry(s, kq[k])); });
            } else if (fin(s.b) && s.b >= 0) cnt = s.b;
            if (cnt != null) { bump(bpsDist, cnt, 1); bpsN++; (distList[cnt] = distList[cnt] || []).push(entry(s, cnt)); }
            var pw = obj(s.pw);
            if (pw && fin(pw.gen) && fin(pw.use)) {
                m.has.pw = true;
                power.push({ sysName: str(s.sysName), a: str(s.a), o: str(s.o), gen: pw.gen, use: pw.use, net: pw.gen - pw.use });
            }
            var cap = obj(s.cap);
            if (cap && fin(cap.used) && fin(cap.total)) {
                m.has.cap = true;
                if (cap.total > 0) fills.push(cap.used / cap.total);
            }
            if (Array.isArray(s.out)) {
                m.has.out = true; prodStakes++;
                s.out.forEach(function (o) { if (obj(o) && str(o.r) && fin(o.ps) && o.ps >= 0) { bump(prod, o.r, o.ps * HOUR); prodTotal += o.ps * HOUR; } });
            }
            if (Array.isArray(s.use)) {
                m.has.use = true;
                var burn = 0;
                s.use.forEach(function (u) { if (obj(u) && u.r === 'Fuel' && fin(u.ps) && u.ps > 0) burn += u.ps * HOUR; });
                if (burn > 0) { burnTotal += burn; burnStakes++; }
                if (fin(s.fuel) && s.fuel >= 0) {
                    fuelN++;
                    if (!(burn > 0)) fuelB[5]++;                  // fuel held but nothing burns it: never "empty"
                    else { var h = s.fuel / burn; fuelB[h === 0 ? 0 : h < 6 ? 1 : h < 24 ? 2 : h < 72 ? 3 : 4]++; }
                }
            }
        });
        m.fuel = { n: fuelN, buckets: fuelB, burnPh: burnTotal, burnStakes: burnStakes };
        var anyNew = m.has.bl || m.has.pw || m.has.out || m.has.cap || m.has.use;
        m.state = anyNew ? 'full' : 'old';
        function rowsOf(map, numeric) {
            return Object.keys(map).map(function (k) { return { k: k, n: map[k] }; }).sort(function (a, b) {
                if (numeric) return Number(a.k) - Number(b.k);
                return b.n - a.n || (a.k < b.k ? -1 : 1);
            });
        }
        m.byType = rowsOf(type); m.byTier = rowsOf(tier, true); m.byState = rowsOf(state);
        m.bldSource = bpsFromBl ? 'bl' : 'b';
        m.bldDist = rowsOf(bpsDist, true); m.bldN = bpsN;
        m.kinds = KIND_ORDER.filter(function (k) { return kinds[k]; }).map(function (k) { return { k: k, n: kinds[k] }; })
            .concat(Object.keys(kinds).filter(function (k) { return KIND_ORDER.indexOf(k) < 0; }).sort().map(function (k) { return { k: k, n: kinds[k] }; }));
        m.bldDist.forEach(function (e) { e.list = (distList[e.k] || []).sort(byCount); });
        m.kinds.forEach(function (e) { e.list = (kindList[e.k] || []).sort(byCount); });
        m.power = power.sort(function (a, b) { return Math.abs(b.net) - Math.abs(a.net) || (a.a < b.a ? -1 : 1); });
        m.powerSurplus = power.filter(function (p) { return p.net > 0; }).length;
        m.powerDeficit = power.filter(function (p) { return p.net < 0; }).length;
        var edges = [0, 0, 0, 0, 0];
        fills.forEach(function (f) { edges[Math.max(0, Math.min(4, Math.floor(f * 5)))]++; });
        m.fill = { n: fills.length, buckets: edges, med: median(fills) };
        m.prod = rowsOf(prod).map(function (e) { return { r: e.k, uph: e.n }; }).sort(function (a, b) { return b.uph - a.uph || (a.r < b.r ? -1 : 1); });
        m.prodStakes = prodStakes; m.prodTotal = prodTotal;
        var ownerDist = dict(); Object.keys(perOwner).forEach(function (o) { bump(ownerDist, perOwner[o], 1); });
        m.ownerDist = rowsOf(ownerDist, true);
        m.ownerDist.forEach(function (e) { e.os = Object.keys(perOwner).filter(function (o) { return String(perOwner[o]) === String(e.k); }); });   // the owners in each bar, so the page can mark the visitor's
        m.stakeOwners = Object.keys(perOwner).length;
        // the total each count chart takes its shares of (the sum of that chart's own rows, so a full row set adds to 100)
        m.tot = { type: sumN(m.byType), tier: sumN(m.byTier), state: sumN(m.byState), bld: sumN(m.bldDist), kinds: sumN(m.kinds), fill: sumArr(m.fill.buckets), fuel: sumArr(m.fuel.buckets), prod: prodTotal, owners: sumN(m.ownerDist) };
        return m;
    }

    function buildCompare(fleets, owners, stakes, ownerFac, mrows, sm, ownerName) {
        var c = { stakesPresent: stakes.length > 0, hasOut: !!(sm.has && sm.has.out) };
        // per resource: units per hour, ships vs stakes
        var ships = dict(), st = dict();
        mrows.forEach(function (r) { r.out.forEach(function (o) { bump(ships, o.r, o.ups * HOUR); }); });
        // like with like: a stake output counts only if some mining fleet in this same read also lists it (a data-derived "mined raw");
        // crafted goods such as Fuel or Ammunition that stakes also output would otherwise be set against ships that cannot mine them
        var mined = dict(), otherOut = dict();
        mrows.forEach(function (r) { r.out.forEach(function (o) { mined[o.r] = 1; }); });
        function minedOut(s) { return arr(s.out).filter(function (o) { return obj(o) && str(o.r) && fin(o.ps) && o.ps >= 0 && (mined[o.r] === 1 || (otherOut[o.r] = 1, false)); }); }
        stakes.forEach(function (s) { minedOut(s).forEach(function (o) { bump(st, o.r, o.ps * HOUR); }); });
        c.minedN = Object.keys(mined).length;
        var names = dict(); Object.keys(ships).forEach(function (k) { names[k] = 1; }); Object.keys(st).forEach(function (k) { names[k] = 1; });
        var res = Object.keys(names).map(function (k) { return { r: k, ships: ships[k] || 0, stakes: st[k] || 0 }; })
            .sort(function (a, b) { return (b.ships + b.stakes) - (a.ships + a.stakes) || (a.r < b.r ? -1 : 1); });
        c.resTotal = res.length; c.res = res.slice(0, 8); c.otherOut = Object.keys(otherOut).sort();
        // output per crew
        var fu = 0, fc = 0, fn = 0;
        mrows.forEach(function (r) { if (r.crew > 0) { fu += r.ups * HOUR; fc += r.crew; fn++; } });
        var su = 0, sc = 0, sn = 0;
        stakes.forEach(function (s) {
            if (!Array.isArray(s.out) || !(fin(s.crew) && s.crew > 0)) return;
            var t = 0; minedOut(s).forEach(function (o) { t += o.ps; });
            su += t * HOUR; sc += s.crew; sn++;
        });
        c.crew = { fleets: { n: fn, crew: fc, uph: fu, perCrew: fc > 0 ? fu / fc : null }, stakes: { n: sn, crew: sc, uph: su, perCrew: sc > 0 ? su / sc : null } };
        // per faction share of raw output
        var fa = {}; FACS.forEach(function (f) { fa[f] = { fa: f, ships: 0, stakes: 0 }; });
        mrows.forEach(function (r) { fa[r.fa].ships += r.ups * HOUR; });
        stakes.forEach(function (s) {
            var f = fac(ownerFac[s.o]);
            minedOut(s).forEach(function (o) { fa[f].stakes += o.ps * HOUR; });
        });
        c.factions = FACS.map(function (f) { var e = fa[f], t = e.ships + e.stakes; return { fa: f, ships: e.ships, stakes: e.stakes, total: t, shipShare: t > 0 ? e.ships / t : null }; })
            .filter(function (e) { return e.total > 0; });
        // owners: ships only / stakes only / both / neither
        var uni = dict(), hasShips = dict(), hasStakes = dict();
        owners.forEach(function (o) { if (str(o.p)) uni[o.p] = 1; });
        fleets.forEach(function (f) {
            if (f.npc || !str(f.o)) return;
            uni[f.o] = 1;
            if (obj(f.s) && f.s.kind === 'mining' && obj(f.mine) && fin(f.mine.ups) && f.mine.ups > 0) hasShips[f.o] = 1;
        });
        stakes.forEach(function (s) { if (str(s.o)) { uni[s.o] = 1; hasStakes[s.o] = 1; } });
        var mix = { shipsOnly: 0, stakesOnly: 0, both: 0, neither: 0, total: 0 };
        Object.keys(uni).forEach(function (p) {
            mix.total++;
            if (hasShips[p] && hasStakes[p]) mix.both++; else if (hasShips[p]) mix.shipsOnly++; else if (hasStakes[p]) mix.stakesOnly++; else mix.neither++;
        });
        c.mix = mix;
        c.miningRows = mrows.length;
        c.rate = buildRate(mrows, stakes, minedOut, ownerName, sm);
        return c;
    }

    // ship models and claim stake tiers on one axis, units per second. A ship row = the median yield PER SHIP over the mining fleets made
    // only of that model; a tier row = the median stored production per stake (resources ships also mine) over stakes with any of it;
    // under a tier, rows by the number of extractors installed (needs the building list)
    function buildRate(mrows, stakes, minedOut, ownerName, sm) {
        var R = { rows: [], mixed: 0, pureFleets: 0, noOut: !(sm.has && sm.has.out), noStakes: !stakes.length, noBl: !(sm.has && sm.has.bl), stakesCounted: 0, noExtractor: 0 };
        var byModel = dict();
        mrows.forEach(function (r) { if (r.pure) { (byModel[r.pure] = byModel[r.pure] || []).push(r); R.pureFleets++; } else R.mixed++; });
        var items = Object.keys(byModel).map(function (k) {
            var l = byModel[k];
            return { kind: 'model', model: k, label: shortModel(k), v: median(l.map(function (r) { return r.yps; })), n: l.length, day: sum(l.map(function (r) { return r.ups; })) * DAY,
                list: l.map(function (r) { return { id: r.a, kind: 'fleet', name: r.n, owner: r.owner, o: r.o, v: r.yps }; }) };
        });
        var tiers = dict();
        stakes.forEach(function (s) {
            if (!Array.isArray(s.out) || !fin(s.tier)) return;
            var t = 0; minedOut(s).forEach(function (o) { t += o.ps; });
            if (!(t > 0)) return;
            R.stakesCounted++;
            var e = { id: str(s.a), kind: 'stake', name: str(s.sysName), tier: s.tier, owner: str(s.o) && ownerName[s.o] ? ownerName[s.o] : '', o: str(s.o), v: t, ext: kindCount(s, 'extractor') };
            (tiers[s.tier] = tiers[s.tier] || []).push(e);
        });
        Object.keys(tiers).forEach(function (k) {
            var l = tiers[k], it = { kind: 'tier', tier: Number(k), label: 'tier ' + k, v: median(l.map(function (e) { return e.v; })), n: l.length, list: l, ext: [] };
            it.day = sum(l.map(function (e) { return e.v; })) * DAY;   // every stake of the tier together, units a day
            // one row per exact number of extractors found on this tier's stakes (0, 1, 2, 3, 4, ...), fewest first
            var byN = dict();
            l.forEach(function (e) { if (e.ext == null) return; var key = e.ext; (byN[key] = byN[key] || []).push(e); });
            Object.keys(byN).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) {
                var sub = byN[n];
                var el = n === 0 ? 'no extractor' : n === 1 ? '1 extractor' : n + ' extractors';
                it.ext.push({ kind: 'ext', tier: it.tier, ext: n, label: el, full: 'tier ' + k + ', ' + el, v: median(sub.map(function (e) { return e.v; })), n: sub.length, day: sum(sub.map(function (e) { return e.v; })) * DAY, list: sub });
            });
            items.push(it);
        });
        items.sort(function (a, b) { return b.v - a.v || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0); });
        items.forEach(function (it) { R.rows.push(it); (it.ext || []).forEach(function (x) { R.rows.push(x); }); });
        R.rows.forEach(function (r, i) { r.k = 'r' + i; });
        Object.keys(tiers).forEach(function (k) { tiers[k].forEach(function (e) { if (e.ext === 0) R.noExtractor++; }); });
        // stakes with no extractor count in a tier that has extractor rows: on no line of the chart when it runs by median
        R.uncounted = 0;
        items.forEach(function (it) { if (it.kind === 'tier' && it.ext.length) it.list.forEach(function (e) { if (e.ext == null) R.uncounted++; }); });
        return R;
    }

    // ---------------------------------------------------------------- profitability against origination price (latest.ref)
    // What one ship of a model, or one stake of a tier, produces in a day, valued at the marketplace's best bid and best ask,
    // set against the price it was first sold at. ref.px = resource name -> [bid, ask] in ATLAS; ref.msrp = item name -> USDC
    // at first sale; ref.atlasUsd = dollars per ATLAS. A ship in any configuration is priced as its hull: the longest
    // listed name its config name starts with, on a whole word.
    function normName(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
    function msrpIndex(m) {
        var o = obj(m), out = [];
        if (!o) return out;
        Object.keys(o).forEach(function (k) { var n = normName(k); if (n && fin(o[k]) && o[k] > 0) out.push({ n: n, usd: o[k] }); });
        out.sort(function (a, b) { return b.n.length - a.n.length || (a.n < b.n ? -1 : a.n > b.n ? 1 : 0); });
        return out;
    }
    function msrpOf(idx, name) {
        var n = normName(name);
        if (!n) return null;
        for (var i = 0; i < idx.length; i++) if (n === idx[i].n || n.indexOf(idx[i].n + ' ') === 0) return idx[i].usd;
        return null;
    }
    // state: 'unread' (this copy of the data has no prices), 'ok'. rows: one per ship model with a mining fleet made only of
    // it, one per stake tier with production. Per row: usd (origination price, null when not listed); bid / ask = ATLAS a
    // day per ship or per stake at best bids / best asks (the MEDIAN over the fleets or stakes); cover = share of the units
    // produced that had a price; usdBid / usdAsk = the same in dollars (null without an ATLAS price); payBid / payAsk = days
    // of that output to equal the origination price.
    // the per-dollar view of the ship-models-against-stake-tiers chart: each row's origination price (latest.ref.msrp, a
    // ship in any configuration priced as its hull, a tier and its extractor rows as "Claim Stake Tier N"); usd = null when
    // not listed. R.priced = false when this copy of the data has no origination prices (the toggle is then absent)
    function priceRate(R, ref) {
        var idx = msrpIndex(ref && ref.msrp);
        R.priced = idx.length > 0;
        R.rows.forEach(function (r) { r.usd = R.priced ? msrpOf(idx, r.kind === 'model' ? r.model : 'Claim Stake Tier ' + r.tier) : null; });
    }
    // a tier's "at its extraction cap" row: the no-processor stakes within CAP_BAND of the tier's highest one, drawn only when
    // at least CAP_MIN of them are that close (a cluster is the evidence of a cap; one tall stake is not)
    var CAP_BAND = 0.03, CAP_MIN = 3;
    function buildProfit(mrows, stakes, ref, fleets, statKeys) {
        var P = { state: 'unread', rows: [], rate: null, rateAt: null, pricesAt: null, pricedRes: 0, shipCosts: false, unpricedCost: [] };
        var pxo = obj(ref && ref.px), idx = msrpIndex(ref && ref.msrp);
        if (!pxo || !idx.length) return P;
        var px = dict();
        Object.keys(pxo).forEach(function (k) {
            var v = pxo[k], n = normName(k);
            if (!n || !Array.isArray(v)) return;
            var b = fin(v[0]) && v[0] > 0 ? v[0] : null, a = fin(v[1]) && v[1] > 0 ? v[1] : null;
            if (b !== null || a !== null) { px[n] = [b, a]; P.pricedRes++; }
        });
        if (!P.pricedRes) return P;
        P.state = 'ok';
        P.rate = fin(ref.atlasUsd) && ref.atlasUsd > 0 ? ref.atlasUsd : null;
        P.rateAt = fin(ref.atlasUsdAt) ? ref.atlasUsdAt : null;
        P.pricesAt = fin(ref.pricesAt) ? ref.pricesAt : null;
        // list = [{r, u}] units a second; -> ATLAS a second at bids and at asks, and the units with and without a price
        function value(list) {
            var o = { bid: 0, ask: 0, priced: 0, total: 0 };
            list.forEach(function (x) {
                if (!(x.u > 0)) return;
                o.total += x.u;
                var p = px[normName(x.r)];
                if (!p) return;
                o.priced += x.u;
                if (p[0] !== null) o.bid += x.u * p[0];
                if (p[1] !== null) o.ask += x.u * p[1];
            });
            return o;
        }
        // what it burns, in ATLAS a second: bought at the best ask (the best bid when nothing is offered). A burned
        // resource with no price costs nothing here and is named in P.unpricedCost.
        var noCost = dict();
        function cost(list) {
            var c = 0;
            list.forEach(function (x) {
                if (!(x.u > 0)) return;
                var p = px[normName(x.r)], at = p ? (p[1] !== null ? p[1] : p[0]) : null;
                if (at === null) { noCost[x.r] = 1; return; }
                c += x.u * at;
            });
            return c;
        }
        // a mining fleet's food and ammunition a second: the fleet's own stat row (latest.statKeys / fleets[].st). Without
        // those (a copy of the data read before the stats were collected) ship costs are unknown: P.shipCosts stays false.
        var iFood = Array.isArray(statKeys) ? statKeys.indexOf('cargo.foodConsumptionRate') : -1, iAmmo = Array.isArray(statKeys) ? statKeys.indexOf('cargo.ammoConsumptionRate') : -1;
        var burn = dict();
        if (iFood >= 0 && iAmmo >= 0) arr(fleets).forEach(function (f) {
            if (!obj(f) || !str(f.a) || !Array.isArray(f.st) || f.st.length !== statKeys.length) return;
            var fo = f.st[iFood], am = f.st[iAmmo];
            if (fin(fo) && fo >= 0 && fin(am) && am >= 0) burn[f.a] = [{ r: 'Food', u: fo }, { r: 'Ammunition', u: am }];
        });
        // vals: per ship or per stake, ATLAS a second { bid, ask, cost (null = unknown), priced, total }
        function row(kind, label, name, vals, usd) {
            var priced = 0, total = 0, known = vals.every(function (v) { return v.cost !== null; });
            vals.forEach(function (v) { priced += v.priced; total += v.total; });
            var med = function (f) { return median(vals.map(f)) * DAY; };
            var r = { kind: kind, label: label, name: name, n: vals.length, usd: usd, cover: total > 0 ? priced / total : null,
                bid: med(function (v) { return v.bid; }), ask: med(function (v) { return v.ask; }),
                cost: known ? med(function (v) { return v.cost; }) : null,
                netBid: null, netAsk: null };
            // net = the earns column minus the costs column (each a median), so the three figures of a row add up
            if (r.cost !== null) { r.netBid = r.bid - r.cost; r.netAsk = r.ask - r.cost; }
            var usdOf = function (v) { return v !== null && P.rate !== null ? v * P.rate : null; };
            r.usdBid = usdOf(r.bid); r.usdAsk = usdOf(r.ask); r.usdCost = usdOf(r.cost); r.usdNetBid = usdOf(r.netBid); r.usdNetAsk = usdOf(r.netAsk);
            // days of NET output to equal the origination price; Infinity = the net is zero or negative (it never pays back)
            var pay = function (net) { return !usd || net === null ? null : net > 0 ? usd / net : Infinity; };
            r.payBid = pay(r.usdNetBid); r.payAsk = pay(r.usdNetAsk);
            // net dollars a day as a share of the origination price (0.004 = 0.4 % a day), at best bids; below zero
            // when it burns more than it earns; null without a listed price or a net
            r.roiBid = usd && r.usdNetBid !== null ? r.usdNetBid / usd : null;
            return r;
        }
        var byModel = dict();
        mrows.forEach(function (m) {
            if (!m.pure) return;
            var v = value(arr(m.out).map(function (x) { return { r: x.r, u: x.ups }; }));
            if (!(v.total > 0)) return;
            v.cost = burn[m.a] ? cost(burn[m.a]) : null;
            if (v.cost !== null) P.shipCosts = true;
            ['bid', 'ask', 'priced', 'total', 'cost'].forEach(function (k) { if (v[k] !== null) v[k] = v[k] / m.ships; });   // per ship
            (byModel[m.pure] = byModel[m.pure] || []).push(v);
        });
        Object.keys(byModel).forEach(function (k) { P.rows.push(row('model', shortModel(k), k, byModel[k], msrpOf(idx, k))); });
        // a tier row counts BUILT stakes only (owner-approved 2026-12-04): at least one extractor, processor or farm. A stake
        // whose building list was not read (an older copy of the data) is counted as before, and the caption says so
        var byTier = dict(), capPool = dict();
        P.unbuilt = 0; P.noBl = 0; P.blRead = 0; P.capTiers = []; P.noCapTiers = [];
        stakes.forEach(function (s) {
            if (!Array.isArray(s.out) || !fin(s.tier)) return;
            var outL = s.out.filter(function (o) { return obj(o) && str(o.r) && fin(o.ps); });
            var v = value(outL.map(function (o) { return { r: o.r, u: o.ps }; }));
            if (!(v.total > 0)) return;
            var ex = kindCount(s, 'extractor'), pr = kindCount(s, 'processor'), fm = kindCount(s, 'farm');
            if (ex === null) P.noBl++;
            else { P.blRead++; if (!(ex + pr + fm > 0)) { P.unbuilt++; return; } }
            // what the stake consumes; a stake whose consumption was not read (an older copy) has an unknown cost
            v.cost = Array.isArray(s.use) ? cost(s.use.filter(function (o) { return obj(o) && str(o.r) && fin(o.ps); }).map(function (o) { return { r: o.r, u: o.ps }; })) : null;
            (byTier[s.tier] = byTier[s.tier] || []).push(v);
            // the extraction-cap pool: built stakes known to have NO processor, by their stored output (sum of out[].ps)
            if (pr === 0) (capPool[s.tier] = capPool[s.tier] || []).push({ v: v, ps: sum(outL.map(function (o) { return o.ps; })) });
        });
        Object.keys(byTier).forEach(function (k) {
            var tr = row('tier', 'Claim stake tier ' + k, 'Claim Stake Tier ' + k, byTier[k], msrpOf(idx, 'Claim Stake Tier ' + k));
            tr.tier = Number(k); P.rows.push(tr);
            // one more row when the tier has a CLUSTER: the anchor is the highest no-processor stake with CAP_MIN - 1 others at or
            // below it and within CAP_BAND of it (stakes above the anchor are not in the row), so one tall stake cannot hide a cluster
            var srt = (capPool[k] || []).slice().sort(function (a, b) { return b.ps - a.ps; }), band = [], top = 0;
            for (var ci = 0; ci < srt.length && !band.length; ci++) {
                var lo = srt[ci].ps * (1 - CAP_BAND), bi = srt.slice(ci).filter(function (e) { return e.ps >= lo; });
                if (srt[ci].ps > 0 && bi.length >= CAP_MIN) { band = bi; top = srt[ci].ps; }
            }
            if (band.length >= CAP_MIN) {
                var cr = row('cap', 'Tier ' + k + ' at its extraction cap', 'Claim Stake Tier ' + k, band.map(function (e) { return e.v; }), msrpOf(idx, 'Claim Stake Tier ' + k));
                cr.tier = Number(k); cr.top = top;
                P.rows.push(cr); P.capTiers.push(Number(k));
            } else P.noCapTiers.push(Number(k));
        });
        P.capTiers.sort(function (a, b) { return a - b; }); P.noCapTiers.sort(function (a, b) { return a - b; });
        P.unpricedCost = Object.keys(noCost).sort();
        return P;
    }
    // the table's order: any column, either way; a row with nothing in that column always stands last
    var PROFIT_COLS = ['name', 'usd', 'usdBid', 'usdCost', 'usdNetBid', 'roiBid', 'payBid', 'payAsk'];
    var PROFIT_DEFAULT = { k: 'payBid', d: 1 };
    var profitSort = { k: PROFIT_DEFAULT.k, d: PROFIT_DEFAULT.d };   // d: 1 = smallest first, -1 = largest first
    function setProfitSort(k, d) { if (PROFIT_COLS.indexOf(k) >= 0 && (d === 1 || d === -1)) profitSort = { k: k, d: d }; }
    function getProfitSort() { return { k: profitSort.k, d: profitSort.d }; }
    function profitFirstDir(k) { return k === 'name' || k === 'payBid' || k === 'payAsk' ? 1 : -1; }   // fastest payback, largest value, A to Z
    function profitRows(P) {
        var k = profitSort.k, d = profitSort.d, val = function (r) { return k === 'name' ? r.label.toLowerCase() : r[k]; };
        var out = P.rows.slice().sort(function (a, b) {
            var x = val(a), y = val(b), xn = x == null, yn = y == null;
            if (xn !== yn) return xn ? 1 : -1;
            if (!xn && x !== y) return (x < y ? -1 : 1) * d;
            return a.label < b.label ? -1 : a.label > b.label ? 1 : 0;
        });
        // in the opening order a tier's cap row stands directly under its tier row; any other order sorts it as an ordinary row
        if (k !== PROFIT_DEFAULT.k || d !== PROFIT_DEFAULT.d) return out;
        var caps = dict(), res = [];
        out.forEach(function (r) { if (r.kind === 'cap') caps[r.tier] = r; });
        out.forEach(function (r) {
            if (r.kind === 'cap' && out.some(function (t) { return t.kind === 'tier' && t.tier === r.tier; })) return;
            res.push(r);
            if (r.kind === 'tier' && caps[r.tier]) res.push(caps[r.tier]);
        });
        return res;
    }

    // the Combat section's measured damage-per-second table (2026-12-03): any column, either way; a row with nothing in
    // that column always stands last (the profitability table's rule, with its own state)
    var OBS_COLS = ['name', 'flag', 'ships', 'attacks', 'hitRate', 'dmgPerHit', 'dmgPerAttack', 'gapMedian', 'dps', 'dpsPerShip'];
    var obsSort = { k: 'dps', d: -1 };   // d: 1 = smallest first, -1 = largest first
    function setObsSort(k, d) { if (OBS_COLS.indexOf(k) >= 0 && (d === 1 || d === -1)) obsSort = { k: k, d: d }; }
    function getObsSort() { return { k: obsSort.k, d: obsSort.d }; }
    function obsFirstDir(k) { return k === 'name' || k === 'flag' || k === 'gapMedian' ? 1 : -1; }   // A to Z, shortest wait, largest figure
    function obsRows(rows) {
        var k = obsSort.k, d = obsSort.d;
        // the Flag ship column shows "size Role", so it sorts by size order, then role, then configuration name;
        // a flag ship that resolved to no role stands after the resolved ones, by name
        var val = function (r) { return k === 'name' ? String(r.n || '').toLowerCase() : k === 'flag' ? (r.role ? (100 + Math.min(sizeRank(r.size), 99)).toString().slice(1) + '|' + String(r.role).toLowerCase() + '|' + String(r.flag || '').toLowerCase() : null) : fin(r[k]) ? r[k] : null; };
        return rows.slice().sort(function (a, b) {
            var x = val(a), y = val(b), xn = x == null, yn = y == null;
            if (xn !== yn) return xn ? 1 : -1;
            if (!xn && x !== y) return (x < y ? -1 : 1) * d;
            if (k === 'flag' && xn) { var af = String(a.flag || '').toLowerCase(), bf = String(b.flag || '').toLowerCase(); if (af !== bf) return af < bf ? -1 : 1; }
            var an = String(a.n || ''), bn = String(b.n || '');
            return an < bn ? -1 : an > bn ? 1 : 0;
        });
    }

    // ---------------------------------------------------------------- governance (latest.gov; null when the read did not carry it)
    var GOV_FAC = { 1: 'mud', 2: 'oni', 3: 'ustur' };
    var FEE_KEYS = ['craft', 'mkt', 'local', 'dist'];
    var FEE_NAME = { craft: 'crafting fee', mkt: 'local market fee', local: 'local treasury share', dist: 'paid out to voters' };
    // a fee set with all four figures finite, else null
    function feesOf(f) {
        var o = obj(f), r = {};
        if (!o) return null;
        for (var i = 0; i < FEE_KEYS.length; i++) { var v = o[FEE_KEYS[i]]; if (!fin(v)) return null; r[FEE_KEYS[i]] = v; }
        return r;
    }
    // compared as printed: a weighted mean of 10000.4 prints "x1.00", the same as 10000, so it is not a difference
    function feeDiff(a, b) { return FEE_KEYS.filter(function (k) { return feeTxt(k, a[k]) !== feeTxt(k, b[k]); }); }
    function craftTxt(b) { return 'x' + (b / 10000).toFixed(2); }
    function bpsTxt(b) { return Number((b / 100).toFixed(2)) + ' %'; }
    function feeTxt(k, b) { return k === 'craft' ? craftTxt(b) : bpsTxt(b); }
    function isoDay(s) { return fin(s) && s > 0 && s < 4e9 ? new Date(s * 1000).toISOString().slice(0, 10) : ''; }
    // a share of 0-100 for a tiny allocation: pctTxt would print 0.0%
    function smallPct(p) { return p <= 0 ? '0%' : p < 0.1 ? 'under 0.1%' : pctTxt(p); }

    function buildGov(g, systems, ownerName) {
        var G = obj(g);
        if (!G) return null;
        var names = dict();
        systems.forEach(function (s) { if (str(s.a) && str(s.n)) names[s.a] = s.n; });
        var sysName = function (a) { return names[a] || shortAddr(a) || 'unknown system'; };
        var plName = function (p) { return str(p) ? (ownerName[p] || shortAddr(p)) : 'unknown player'; };
        // a system without voting charges the kit's constant, not policy.defaults
        var pol = obj(G.policy) || {}, def = feesOf(pol.constant) || { craft: 10000, mkt: 0, local: 0, dist: 0 }, bounds = obj(pol.bounds) || {};
        var S = obj(G.systems) || {}, rows = [];
        Object.keys(S).forEach(function (a) {
            var s = obj(S[a]);
            if (!s) return;
            var fa = Object.prototype.hasOwnProperty.call(GOV_FAC, s.ctl) ? GOV_FAC[s.ctl] : 'unaligned', fees = feesOf(s.fees), want = feesOf(s.want), mod = obj(s.mod);
            var fund = 0, need = 0;
            if (mod) { arr(mod.funded).forEach(function (v) { if (fin(v) && v > 0) fund += v; }); arr(mod.need).forEach(function (v) { if (fin(v) && v > 0) need += v; }); }
            var inst = !!(mod && mod.inst === 1);
            rows.push({
                a: a, name: sysName(a), fa: fa, on: s.on === 1, votes: s.src === 'generation', power: fin(s.power) && s.power > 0 ? s.power : 0,
                fees: fees, want: want, fdiff: fees && def ? feeDiff(fees, def) : [], ask: want ? (fees ? feeDiff(want, fees) : FEE_KEYS.slice()) : [],
                mod: mod ? { inst: inst, at: inst ? isoDay(mod.at) : '', pct: inst ? 100 : need > 0 ? Math.min(100, fund / need * 100) : 0, who: fin(mod.contributors) && mod.contributors > 0 ? Math.floor(mod.contributors) : 0 } : null
            });
        });
        var byName = function (x, y) { return x.name < y.name ? -1 : x.name > y.name ? 1 : x.a < y.a ? -1 : x.a > y.a ? 1 : 0; };
        rows.sort(byName);
        var facs = FACS.map(function (f) {
            var l = rows.filter(function (r) { return r.fa === f; });
            return { fa: f, n: l.length, mods: l.filter(function (r) { return r.mod && r.mod.inst; }).length, on: l.filter(function (r) { return r.on; }).length, power: sum(l.map(function (r) { return r.power; })) };
        }).filter(function (e) { return e.fa !== 'unaligned' || e.n > 0; });
        var V = obj(G.voters) || {};
        var issued = fin(V.pvpIssued) && V.pvpIssued > 0 ? V.pvpIssued : 0;
        // ONE definition of allocated voting power: what counts in systems now (sum of system power), for tile, bars and sentence
        var allocated = sum(rows.map(function (r) { return r.power; }));
        var top = arr(V.top).filter(obj).filter(function (t) { return fin(t.power) && t.power > 0; }).map(function (t) {
            return { player: plName(t.p), p: str(t.p), system: sysName(str(t.sys)), power: t.power, crew: fin(t.crew) && t.crew > 0 ? t.crew : 0 };
        }).sort(function (x, y) { return y.power - x.power || (x.player < y.player ? -1 : x.player > y.player ? 1 : 0); });
        var con = arr(G.contributors).filter(obj).filter(function (c) { return fin(c.units) && c.units > 0; }).map(function (c) {
            // res: the same units by resource (absent in a copy read before 2026-11-25: the row then shows the total only)
            var res = arr(c.res).filter(function (r) { return obj(r) && fin(r.q) && r.q > 0; }).map(function (r) { return { n: str(r.n) || (fin(r.id) && r.id ? 'resource ' + r.id : 'unknown resource'), q: r.q }; });
            // refunded: a delivery the program gave back (not counted in units or res; absent before 2026-12-07)
            var refRes = arr(c.refundedRes).filter(function (r) { return obj(r) && fin(r.q) && r.q > 0; }).map(function (r) { return { n: str(r.n) || (fin(r.id) && r.id ? 'resource ' + r.id : 'unknown resource'), q: r.q }; });
            var refunded = fin(c.refunded) && c.refunded > 0 ? { q: c.refunded, res: refRes } : null;
            return { player: plName(c.p), p: str(c.p), system: sysName(str(c.sys)), units: c.units, res: res, refunded: refunded };
        }).sort(function (x, y) { return y.units - x.units || (x.player < y.player ? -1 : x.player > y.player ? 1 : 0); });
        var mod = obj(G.module) || {};
        var bill = arr(mod.bill).filter(function (b) { return obj(b) && fin(b.q) && b.q > 0; }).map(function (b) { return { n: str(b.n) || ('resource ' + b.id), q: b.q }; });
        return {
            n: rows.length, mods: rows.filter(function (r) { return r.mod && r.mod.inst; }).length, votesSet: rows.filter(function (r) { return r.on && r.power > 0; }).length,
            on: rows.filter(function (r) { return r.on; }).length, facs: facs,
            fees: { def: def, bounds: bounds, rows: rows.filter(function (r) { return r.fdiff.length || r.ask.length; }) },
            modRows: rows.filter(function (r) { return r.mod; }).sort(function (x, y) { return y.mod.pct - x.mod.pct || byName(x, y); }),
            bill: bill, minTier: fin(mod.minTier) ? mod.minTier : null, contrib: con,
            voters: { profiles: fin(V.profiles) && V.profiles > 0 ? V.profiles : 0, issued: issued, allocated: allocated, share: issued > 0 ? allocated / issued * 100 : null, top: top }
        };
    }

    // ---------------------------------------------------------------- formatting
    function esc(s) {
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function fnum(v) {
        if (!fin(v)) return '-';
        var a = Math.abs(v);
        if (a === 0) return '0';
        if (a < 1000 && Math.floor(v) === v) return String(v);
        if (a >= 1000) return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        if (a >= 100) return v.toFixed(0);
        if (a >= 10) return v.toFixed(1);
        if (a >= 1) return v.toFixed(2);
        return Number(v.toPrecision(2)).toString();
    }
    // a median of whole counts is a whole or a half: "3.5", never "3.50" (fnum pads to two decimals)
    function medTxt(v) { return !fin(v) ? '-' : Math.abs(v) >= 1000 ? fnum(v) : String(Math.round(v * 10) / 10); }
    // a headline number: three significant figures with K / M / B from ten thousand up, the plain number below
    function kfmt(v) {
        if (!fin(v)) return '-';
        var a = Math.abs(v), u = a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e4 ? [1e3, 'K'] : null;
        if (!u) return fnum(v);
        var x = v / u[0], ax = Math.abs(x);
        return (ax >= 100 ? x.toFixed(0) : ax >= 10 ? x.toFixed(1) : x.toFixed(2)) + u[1];
    }
    function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
    function pretty(k) { return String(k).replace(/_/g, ' ').replace(/-/g, ' '); }

    // ---------------------------------------------------------------- axes
    function linAxis(max, integer) {
        if (!(max > 0)) max = 1;
        var raw = max / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
        var step = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
        if (integer) step = Math.max(1, Math.ceil(step));
        var top = Math.ceil(max / step - 1e-9) * step, ticks = [];
        for (var v = 0; v <= top + step * 1e-6; v += step) ticks.push(Number(v.toPrecision(12)));
        return { lo: 0, hi: top, ticks: ticks, log: false };
    }
    function logAxis(min, max) {
        var lo = Math.floor(Math.log10(min) + 1e-9), hi = Math.ceil(Math.log10(max) - 1e-9);
        if (hi <= lo) hi = lo + 1;
        var ticks = []; for (var k = lo; k <= hi; k++) ticks.push(Math.pow(10, k));
        return { lo: Math.pow(10, lo), hi: Math.pow(10, hi), ticks: ticks, log: true };
    }
    function axisPos(ax, v, len) {
        var t = ax.log ? (Math.log10(v) - Math.log10(ax.lo)) / (Math.log10(ax.hi) - Math.log10(ax.lo)) : (v - ax.lo) / (ax.hi - ax.lo);
        return Math.max(0, Math.min(1, t)) * len;
    }
    function r1(v) { return Math.round(v * 10) / 10; }
    // a share (0-100) as text: one decimal under 10 %, none from 10 % up
    function pctTxt(p) { return (p < 10 ? (Math.round(p * 10) / 10).toFixed(1) : String(Math.round(p))) + '%'; }
    // per-card display mode, kept for the page's lifetime (module level, so a re-render on reload or resize keeps it)
    var SHARE_CARDS = ['council-rank', 'stakes-where', 'stakes-bld', 'stakes-storage', 'stakes-out', 'stakes-fuel', 'compare-res', 'compare-mix'];
    // the research node cards also take the # / % pair, but their bars are NOT shares that add to 100 (a player holds many nodes), so they are a list of their own
    var RESEARCH_CARDS = ['research-top'].concat(['councilRank', 'pilot', 'dataRunner', 'mining', 'building', 'crafting', 'combat'].map(function (k) { return 'research-' + k; }));
    var modes = {};
    // which sections are collapsed, kept for the page's lifetime like the display modes (a redraw keeps them)
    var folded = {};
    // every section starts collapsed: an id that was never toggled reads as folded (only a section opened by the visitor is false)
    function isFolded(id) { return SECTIONS.indexOf(id) >= 0 && folded[id] !== false; }
    // collapse / expand one section in place: no redraw, so charts keep their state and nothing animates again
    function setFolded(el, id, on) {
        if (SECTIONS.indexOf(id) < 0) return;
        folded[id] = !!on;
        var sec = el && typeof el.querySelector === 'function' ? el.querySelector('#c4an-' + id) : null;
        if (sec) {
            sec.classList.toggle('c4an-fold', !!on);
            var grid = sec.querySelector('.c4an-grid'), btn = sec.querySelector('.c4an-fb');
            if (grid) grid.hidden = !!on;
            if (btn) { btn.setAttribute('aria-expanded', on ? 'false' : 'true'); btn.setAttribute('title', (on ? 'Expand ' : 'Collapse ') + 'this section'); }
        }
        var all = el && typeof el.querySelector === 'function' ? el.querySelector('[data-an-foldall]') : null;
        if (all) { var any = SECTIONS.some(function (s) { return !isFolded(s); }); all.textContent = any ? 'Collapse all' : 'Expand all'; all.setAttribute('aria-pressed', any ? 'false' : 'true'); }
        // opening a section tells the page (opts.onOpen): Combat and Scanning start their reads on their first opening, not the tab's
        var cb = !on && el && el._c4an && el._c4an.opts ? el._c4an.opts.onOpen : null;
        if (typeof cb === 'function') { try { cb(id); } catch (e) { /* the page's own failure is its to report */ } }
    }
    // what the median charts draw: 'med' = the median of the group, 'day' = the group's total a day at the rate of the read.
    // Kept for the page's lifetime like the display modes; nothing is stored on the visitor's PC.
    var stat = 'med';
    function isDay() { return stat === 'day'; }
    function setStat(v) { if (v === 'med' || v === 'day') stat = v; }
    function getStat() { return stat; }
    // row order of the daily ship-models-against-stake-tiers chart: 'day' = largest daily total first, 'med' = largest median first
    var rateSort = 'day';
    function setRateSort(v) { if (v === 'med' || v === 'day') rateSort = v; }
    function getRateSort() { return rateSort; }
    // the ship-models-against-stake-tiers chart's unit (owner-approved 2026-12-04): 'unit' = units a second, 'usd' = units a
    // day per dollar of origination price. Daily total stays per unit (a tier total per dollar has no meaning)
    var ratePer = 'unit';
    function setRatePer(v) { if (v === 'unit' || v === 'usd') ratePer = v; }
    function getRatePer() { return ratePer; }
    function isPct(id) { return modes[id] === 'pct'; }
    function setMode(m) { if (m !== 'pct' && m !== 'num') return; SHARE_CARDS.concat(RESEARCH_CARDS).forEach(function (id) { modes[id] = m; }); }
    function getMode() {
        var all = SHARE_CARDS.concat(RESEARCH_CARDS), p = all.filter(isPct).length;
        return p === all.length ? 'pct' : p === 0 ? 'num' : 'mixed';
    }

    // ---------------------------------------------------------------- SVG pieces (all return strings)
    function ctxEsc(ctx) { return ctx.esc; }
    function svg(ctx, W, H, label, body) {
        return '<svg class="c4an-svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + ctx.esc(label) + '">' + body + '</svg>';
    }
    function tx(x, y, s, cls, anchor, ctx) {
        return '<text class="c4an-tx ' + cls + '" x="' + r1(x) + '" y="' + r1(y) + '"' + (anchor ? ' text-anchor="' + anchor + '"' : '') + '>' + ctx.esc(s) + '</text>';
    }
    function clip(s, maxPx) {
        var n = Math.max(3, Math.floor(maxPx / 7.2));
        return s.length > n ? s.slice(0, n - 1) + '…' : s;
    }
    // bar with a rounded far end and a square base; dir +1 grows right, -1 grows left
    function hbar(x0, y, len, h, dir, cls, title, ctx) {
        len = Math.max(0, len);
        var d, r = Math.min(4, h / 2, len);
        if (len < 0.5) return '';
        if (dir > 0) d = 'M' + r1(x0) + ' ' + r1(y) + 'h' + r1(len - r) + 'a' + r + ' ' + r + ' 0 0 1 ' + r + ' ' + r + 'v' + r1(h - 2 * r) + 'a' + r + ' ' + r + ' 0 0 1 -' + r + ' ' + r + 'h-' + r1(len - r) + 'z';
        else d = 'M' + r1(x0) + ' ' + r1(y) + 'h-' + r1(len - r) + 'a' + r + ' ' + r + ' 0 0 0 -' + r + ' ' + r + 'v' + r1(h - 2 * r) + 'a' + r + ' ' + r + ' 0 0 0 ' + r + ' ' + r + 'h' + r1(len - r) + 'z';
        return '<path class="' + cls + '" d="' + d + '">' + (title ? '<title>' + ctx.esc(title) + '</title>' : '') + '</path>';
    }
    function maxLabelPx(rows, W, frac) {
        var m = 0; rows.forEach(function (r) { m = Math.max(m, String(r.label).length); });
        return Math.min(Math.max(m * 7.6 + 16, 56), W * frac);
    }

    // ranked / ordered horizontal bars, one series. rows: [{label, v, cls?, tip?, tag?}]
    function barList(ctx, rows, o) {
        o = o || {};
        var W = ctx.W, fmt = o.fmt || fnum, cls = o.cls || 'f-s1';
        // o.pct = the total the bars are a share of (percent mode); the bar then measures the share and the label prints it
        var pt = o.pct > 0 ? o.pct : 0;
        var shr = function (r) { return pt ? r.v / pt * 100 : r.v; };
        var vtx = function (r) { return pt ? pctTxt(shr(r)) : fmt(r.v); };
        var labW = maxLabelPx(rows.map(function (r) { return { label: String(r.label) + (r.mine ? ' (You)' : '') }; }), W, o.labFrac || 0.45), valW = 6, cw = o.cw > 0 ? o.cw : 6.2;   // o.cw: px kept per character of the value text
        rows.forEach(function (r) { valW = Math.max(valW, (vtx(r) + (r.tag ? ' ' + r.tag : '')).length * cw + 8); });
        var plotW = Math.max(40, W - labW - valW), max = 0;
        rows.forEach(function (r) { max = Math.max(max, shr(r)); });
        var rowH = 22, H = rows.length * rowH + 4, b = '';
        rows.forEach(function (r, i) {
            var y = 2 + i * rowH, len = max > 0 ? shr(r) / max * plotW : 0;
            var tip = r.tip || (r.label + ': ' + fmt(r.v));
            b += tx(labW - 8, y + 14, r.mine ? clip(r.label, labW - 8 - 6 * 7.2) + ' (You)' : clip(r.label, labW - 8), r.mine ? 'an-lab an-me' : 'an-lab', 'end', ctx);   // the name is cut first, so " (You)" is never what gets cut
            b += '<rect class="an-track" x="' + r1(labW) + '" y="' + (y + 3) + '" width="' + r1(plotW) + '" height="14" rx="4"/>';
            b += hbar(labW, y + 3, Math.max(len, r.v > 0 ? 2 : 0), 14, 1, r.cls || cls, pt ? tip + ' (' + pctTxt(shr(r)) + ' of the total ' + fnum(pt) + ')' : tip, ctx);
            b += tx(labW + Math.max(len, 0) + 6, y + 14, vtx(r) + (r.tag ? ' ' + r.tag : ''), 'an-val', 'start', ctx);
            // a row with a key is one hit area that opens its detail card (the stakes behind the bar)
            if (r.k) b += '<rect class="an-hit" data-an-k="' + r.k + '" tabindex="0" role="button" aria-label="' + ctx.esc(tip + '. Open the list of stakes') + '" x="0" y="' + y + '" width="' + W + '" height="' + rowH + '"><title>' + ctx.esc(tip + '. Click for the stakes') + '</title></rect>';
        });
        return svg(ctx, W, H, o.label || 'Bar chart', '<line class="an-axis" x1="' + labW + '" y1="0" x2="' + labW + '" y2="' + H + '"/>' + b);
    }

    // diverging bars around zero. rows: [{label, v, tip}]
    function divBars(ctx, rows, o) {
        var W = ctx.W, labW = maxLabelPx(rows.map(function (r) { return { label: String(r.label) + (r.mine ? ' (You)' : '') }; }), W, 0.32), side = 44;
        var plotW = Math.max(60, W - labW - side * 2), max = 0;
        rows.forEach(function (r) { max = Math.max(max, Math.abs(r.v)); });
        var cx = labW + side + plotW / 2, half = plotW / 2, rowH = 22, H = rows.length * rowH + 4, b = '';
        rows.forEach(function (r, i) {
            var y = 2 + i * rowH, len = max > 0 ? Math.abs(r.v) / max * half : 0, pos = r.v >= 0;
            b += tx(labW - 6, y + 14, r.mine ? clip(r.label, labW - 8 - 6 * 7.2) + ' (You)' : clip(r.label, labW - 8), r.mine ? 'an-lab an-me' : 'an-lab', 'end', ctx);
            b += hbar(cx, y + 3, Math.max(len, r.v !== 0 ? 2 : 0), 14, pos ? 1 : -1, pos ? 'f-pos' : 'f-neg', r.tip, ctx);
            var sign = r.v > 0 ? '+' : '';
            b += pos ? tx(cx + len + 5, y + 14, sign + fnum(r.v), 'an-val', 'start', ctx) : tx(cx - len - 5, y + 14, fnum(r.v), 'an-val', 'end', ctx);
        });
        return svg(ctx, W, H, o.label || 'Surplus and deficit', '<line class="an-axis" x1="' + r1(cx) + '" y1="0" x2="' + r1(cx) + '" y2="' + H + '"/>' + b);
    }

    // median + middle half + whisker per row. rows: [{label, n, min, q1, med, q3, max}], log axis
    function rangeRows(ctx, rows, o) {
        var W = ctx.W, labW = Math.min(Math.max(maxLabelPx(rows, W, 0.3), 56), 90), nW = 46;
        var plotW = Math.max(80, W - labW - nW - 8), lo = Infinity, hi = 0;
        rows.forEach(function (r) { lo = Math.min(lo, r.min); hi = Math.max(hi, r.max); });
        var ax = logAxis(lo, hi), rowH = 26, top = 4, H = top + rows.length * rowH + 22, b = '';
        ax.ticks.forEach(function (t) {
            var x = labW + axisPos(ax, t, plotW);
            b += '<line class="an-grid" x1="' + r1(x) + '" y1="' + top + '" x2="' + r1(x) + '" y2="' + (H - 18) + '"/>' + tx(x, H - 4, fnum(t), 'an-tick', 'middle', ctx);
        });
        rows.forEach(function (r, i) {
            var y = top + i * rowH, my = y + rowH / 2;
            var x1 = labW + axisPos(ax, r.min, plotW), x2 = labW + axisPos(ax, r.max, plotW);
            var q1 = labW + axisPos(ax, r.q1, plotW), q3 = labW + axisPos(ax, r.q3, plotW), md = labW + axisPos(ax, r.med, plotW);
            b += tx(labW - 8, my + 4, clip(r.label, labW - 8), 'an-lab', 'end', ctx);
            b += '<line class="an-whisk ' + (o.cls || 'f-s1') + '" x1="' + r1(x1) + '" y1="' + r1(my) + '" x2="' + r1(x2) + '" y2="' + r1(my) + '"/>';
            b += '<rect class="an-iqr ' + (o.cls || 'f-s1') + '" x="' + r1(q1) + '" y="' + r1(my - 6) + '" width="' + r1(Math.max(2, q3 - q1)) + '" height="12" rx="3"><title>' +
                ctx.esc(r.label + ': median ' + fnum(r.med) + ', middle half ' + fnum(r.q1) + ' to ' + fnum(r.q3) + ', range ' + fnum(r.min) + ' to ' + fnum(r.max) + ', n=' + r.n) + '</title></rect>';
            b += '<circle class="an-med" cx="' + r1(md) + '" cy="' + r1(my) + '" r="4"/>';
            b += tx(W - 2, my + 4, 'n=' + r.n, 'an-sub', 'end', ctx);
        });
        return svg(ctx, W, H, o.label || 'Range chart', b);
    }

    // scatter. pts: [{x, y, fa?, tip}]. o: {xAxis, yAxis, diag, xTitle, yTitle}
    function scatter(ctx, pts, o) {
        var W = ctx.W, H = Math.round(Math.max(190, Math.min(280, W * 0.68)));
        var L = 46, R = 10, T = 8, B = 34, pw = W - L - R, ph = H - T - B, b = '';
        var xa = o.xAxis, ya = o.yAxis;
        xa.ticks.forEach(function (t) {
            var x = L + axisPos(xa, t, pw);
            b += '<line class="an-grid" x1="' + r1(x) + '" y1="' + T + '" x2="' + r1(x) + '" y2="' + (T + ph) + '"/>' + tx(x, T + ph + 13, fnum(t), 'an-tick', 'middle', ctx);
        });
        ya.ticks.forEach(function (t) {
            var y = T + ph - axisPos(ya, t, ph);
            b += '<line class="an-grid" x1="' + L + '" y1="' + r1(y) + '" x2="' + (L + pw) + '" y2="' + r1(y) + '"/>' + tx(L - 5, y + 4, fnum(t), 'an-tick', 'end', ctx);
        });
        b += '<line class="an-axis" x1="' + L + '" y1="' + (T + ph) + '" x2="' + (L + pw) + '" y2="' + (T + ph) + '"/>';
        if (o.diag) {
            var d0 = Math.max(xa.lo, ya.lo), d1 = Math.min(xa.hi, ya.hi);
            b += '<line class="an-diag" x1="' + r1(L + axisPos(xa, d0, pw)) + '" y1="' + r1(T + ph - axisPos(ya, d0, ph)) + '" x2="' + r1(L + axisPos(xa, d1, pw)) + '" y2="' + r1(T + ph - axisPos(ya, d1, ph)) + '"/>';
        }
        // the visitor's own dots are drawn last (on top), larger, with the --me ring
        pts.filter(function (p) { return !p.me; }).concat(pts.filter(function (p) { return p.me; })).forEach(function (p) {
            b += '<circle class="an-dot f-' + p.fa + (p.me ? ' an-dot-me' : '') + '"' + (p.k ? ' data-an-k="' + p.k + '" tabindex="0" role="button" aria-label="' + ctx.esc(p.tip) + '"' : '') + ' cx="' + r1(L + axisPos(xa, p.x, pw) + (p.dx || 0)) + '" cy="' + r1(T + ph - axisPos(ya, p.y, ph)) + '" r="' + (p.me ? 6 : 4) + '"><title>' + ctx.esc(p.tip) + '</title></circle>';
        });
        b += tx(L + pw / 2, H - 3, o.xTitle, 'an-axt', 'middle', ctx);
        return svg(ctx, W, H, o.label || 'Scatter chart', b + '<text class="c4an-tx an-axt" text-anchor="middle" transform="rotate(-90 11 ' + r1(T + ph / 2) + ')" x="11" y="' + r1(T + ph / 2) + '">' + ctx.esc(o.yTitle) + '</text>');
    }

    // count heatmap: rows = groups, columns = integer values. groups: [{label, vals[]}]
    function heat(ctx, groups, o) {
        var W = ctx.W, labW = Math.min(Math.max(maxLabelPx(groups, W, 0.3), 56), 96), max = 0, top = 0;
        groups.forEach(function (g) { g.vals.forEach(function (v) { top = Math.max(top, v); }); });
        var cols = top + 1, plotW = W - labW - 6, cw = plotW / cols, rowH = 26, cellMax = 0, b = '';
        groups.forEach(function (g) {
            g.cnt = []; for (var i = 0; i < cols; i++) g.cnt.push(0);
            g.vals.forEach(function (v) { g.cnt[Math.max(0, Math.min(cols - 1, Math.round(v)))]++; });
            g.cnt.forEach(function (n) { cellMax = Math.max(cellMax, n); });
        });
        var H = 4 + groups.length * rowH + 20;
        groups.forEach(function (g, i) {
            var y = 4 + i * rowH;
            b += tx(labW - 8, y + 16, clip(g.label, labW - 8), 'an-lab', 'end', ctx);
            g.cnt.forEach(function (n, c) {
                var x = labW + c * cw, op = n > 0 ? 0.25 + 0.75 * (n / cellMax) : 0.07;
                b += '<rect class="' + (o.cls || 'f-s7') + '" fill-opacity="' + r1(op * 100) / 100 + '" x="' + r1(x + 1) + '" y="' + (y + 1) + '" width="' + r1(Math.max(1, cw - 2)) + '" height="' + (rowH - 4) + '" rx="3"><title>' +
                    ctx.esc(g.label + ', level ' + c + ': ' + plural(n, 'player')) + '</title></rect>';
                if (n > 0 && cw >= 15) b += tx(x + cw / 2, y + 16, String(n), 'an-cell', 'middle', ctx);
            });
        });
        var step = cols > 16 ? 5 : 1;
        for (var c = 0; c < cols; c += step) b += tx(labW + c * cw + cw / 2, H - 5, String(c), 'an-tick', 'middle', ctx);
        return svg(ctx, W, H, o.label || 'Heat map', b);
    }

    // 100% stacked bars with a 2px gap. rows: [{label, a, b, tip}]
    function stack100(ctx, rows, o) {
        var W = ctx.W, labW = Math.min(Math.max(maxLabelPx(rows, W, 0.3), 56), 90), plotW = W - labW - 8, rowH = 28, H = rows.length * rowH + 4, b = '';
        rows.forEach(function (r, i) {
            var y = 4 + i * rowH, t = r.a + r.b, wa = t > 0 ? r.a / t * plotW : 0, wb = plotW - wa;
            b += tx(labW - 8, y + 15, clip(r.label, labW - 8), 'an-lab', 'end', ctx);
            if (wa > 0) b += '<rect class="f-s1" x="' + labW + '" y="' + y + '" width="' + r1(Math.max(0, wa - (wb > 0 ? 1 : 0))) + '" height="20" rx="3"><title>' + ctx.esc(r.tip) + '</title></rect>';
            if (wb > 0) b += '<rect class="f-s2" x="' + r1(labW + wa + (wa > 0 ? 1 : 0)) + '" y="' + y + '" width="' + r1(Math.max(0, wb - (wa > 0 ? 1 : 0))) + '" height="20" rx="3"><title>' + ctx.esc(r.tip) + '</title></rect>';
            if (wa >= 34) b += tx(labW + wa / 2, y + 15, Math.round(r.a / t * 100) + '%', 'an-cell an-onbar', 'middle', ctx);
            if (wb >= 34) b += tx(labW + wa + wb / 2, y + 15, Math.round(r.b / t * 100) + '%', 'an-cell an-onbar', 'middle', ctx);
        });
        return svg(ctx, W, H, o.label || 'Share chart', b);
    }

    // two bars per row. rows: [{label, a, b}], a = ships (f-s1), b = stakes (f-s2)
    function pairBars(ctx, rows, o) {
        // o.pct: each bar is its share of that row's own combined total (a + b), so the two bars of a row add to 100
        var W = ctx.W, labW = maxLabelPx(rows, W, 0.36), valW = o.valW || 52, per = o.per || 'per hour', plotW = Math.max(50, W - labW - valW), max = 0;
        var sa = function (r) { return o.pct ? (r.a + r.b > 0 ? r.a / (r.a + r.b) * 100 : 0) : r.a; };
        var sb = function (r) { return o.pct ? (r.a + r.b > 0 ? r.b / (r.a + r.b) * 100 : 0) : r.b; };
        rows.forEach(function (r) { max = Math.max(max, sa(r), sb(r)); });
        if (o.pct) max = 100;
        var rowH = 32, H = rows.length * rowH + 4, b = '';
        rows.forEach(function (r, i) {
            var y = 3 + i * rowH, la = max > 0 ? sa(r) / max * plotW : 0, lb = max > 0 ? sb(r) / max * plotW : 0;
            var ta = o.pct ? pctTxt(sa(r)) : fnum(r.a), tb = o.pct ? pctTxt(sb(r)) : fnum(r.b);
            var sfx = o.pct ? ' (' + pctTxt(sa(r)) + ' of the combined ' + fnum(r.a + r.b) + ')' : '', sfy = o.pct ? ' (' + pctTxt(sb(r)) + ' of the combined ' + fnum(r.a + r.b) + ')' : '';
            b += tx(labW - 8, y + 18, clip(r.label, labW - 8), 'an-lab', 'end', ctx);
            b += hbar(labW, y + 2, la, 11, 1, 'f-s1', r.label + ' ships: ' + fnum(r.a) + ' ' + per + sfx, ctx) + tx(labW + la + 5, y + 11, ta, 'an-val', 'start', ctx);
            b += hbar(labW, y + 15, lb, 11, 1, 'f-s2', r.label + ' stakes: ' + fnum(r.b) + ' ' + per + sfy, ctx) + tx(labW + lb + 5, y + 24, tb, 'an-val', 'start', ctx);
        });
        return svg(ctx, W, H, o.label || 'Paired bars', '<line class="an-axis" x1="' + labW + '" y1="0" x2="' + labW + '" y2="' + H + '"/>' + b);
    }

    // ship models and stake tiers on one linear axis from zero. rows: model.compare.rate.rows. Every row is one hit area keyed to its card.
    // per dollar: units a day per USDC of origination price (rows: the chart's rows with usd set by priceRate)
    function perUsd(r) { return r.usd > 0 ? r.v * DAY / r.usd : null; }
    function perFmt(v) { return !fin(v) ? '-' : Math.abs(v) >= 100 ? v.toFixed(1).replace(/\B(?=(\d{3})+(?!\d))/g, ',') : String(Number(v.toPrecision(3))); }
    function rateBars(ctx, rows, day, per) {
        per = !!per && !day;   // the daily totals stay per unit
        // by median (owner rule 2026-12-01): one line per ship model and one per tier and extractor count, each placed by its
        // OWN median; the tier's median over all its stakes is not drawn (a tier with no extractor rows keeps its line)
        var flat = !day || rateSort === 'med';
        // a configuration's label drops its trailing "Config" so two configs of one hull do not clip to the same text (the hover keeps the full name)
        var lab = function (r) { return flat && r.kind === 'ext' ? r.full : r.kind === 'model' ? String(r.label).replace(/\s+Config$/, '') : r.label; };
        var val = function (r) { return day ? r.day : per ? perUsd(r) : r.v; };
        if (per) rows = rows.filter(function (r) { return perUsd(r) !== null; });   // no origination price: left out (the caption counts them)
        if (flat) {
            var split = {};
            rows.forEach(function (r) { if (r.kind === 'ext') split[r.tier] = 1; });
            rows = rows.filter(function (r) { return !(r.kind === 'tier' && split[r.tier]); }).sort(function (a, b) { var sv = function (r) { return per ? perUsd(r) : r.v; }; return sv(b) - sv(a) || (lab(a) < lab(b) ? -1 : lab(a) > lab(b) ? 1 : 0); });
        }
        var W = ctx.W, IND = 14, rowH = 22, H = rows.length * rowH + 4, b = '';
        var labW = maxLabelPx(rows.map(function (r) { return { label: lab(r) + (r.kind === 'ext' && !flat ? '    ' : '') + (anyMine(ctx, r.list) ? ' (You)' : '') }; }), W, day ? (flat ? 0.42 : 0.36) : 0.5), valW = 6, max = 0;   // daily rows carry longer text: the names give way (less so on the one-line-per-tier layout, whose stake labels are longer)
        if (!flat) {   // largest daily total first; a tier keeps its extractor rows under it (the rows arrive largest median first)
            var groups = [];
            rows.forEach(function (r) { if (r.kind === 'ext' && groups.length) groups[groups.length - 1].push(r); else groups.push([r]); });
            groups.sort(function (a, b) { return b[0].day - a[0].day || (a[0].label < b[0].label ? -1 : a[0].label > b[0].label ? 1 : 0); });
            rows = []; groups.forEach(function (g) { g.forEach(function (r) { rows.push(r); }); });
        }
        var vt = function (r) { return day ? kfmt(val(r)) + ' med ' + kfmt(r.v * DAY) + ', n=' + r.n : per ? perFmt(val(r)) + ' n=' + r.n : fnum(r.v) + ' n=' + r.n; };
        rows.forEach(function (r) { valW = Math.max(valW, vt(r).length * (day ? DAYCW : 6.2) + 8); max = Math.max(max, val(r)); });
        var plotW = Math.max(40, W - labW - valW);
        rows.forEach(function (r, i) {
            var y = 2 + i * rowH, len = max > 0 ? val(r) / max * plotW : 0, ind = r.kind === 'ext' && !flat ? IND : 0;
            var tip = (r.kind === 'model' ? r.model : r.kind === 'ext' ? r.full : r.label) + ': ' + (day ? fnum(r.day) + ' a day in total, median ' + fnum(r.v * DAY) + ' a day per ' : per ? perFmt(val(r)) + ' units a day per dollar of origination price ($' + fnum(r.usd) + '), median ' + fnum(r.v) + ' per second per ' : 'median ' + fnum(r.v) + ' per second per ') + (r.kind === 'model' ? 'ship' : 'stake') + ', ' + plural(r.n, r.kind === 'model' ? 'fleet' : 'stake');
            var mineRow = anyMine(ctx, r.list);   // a fleet or stake of the visitor's is counted in this row
            b += tx(2 + ind, y + 14, mineRow ? clip(lab(r), labW - 8 - ind - 6 * 7.2) + ' (You)' : clip(lab(r), labW - 8 - ind), mineRow ? 'an-lab an-me' : 'an-lab', 'start', ctx);
            b += hbar(labW, y + 3, Math.max(len, val(r) > 0 ? 2 : 0), 14, 1, r.kind === 'model' ? 'f-s1' : 'f-s2', '', ctx);
            b += tx(labW + Math.max(len, 0) + 6, y + 14, vt(r), 'an-val', 'start', ctx);
            b += '<rect class="an-hit" data-an-k="' + r.k + '" tabindex="0" role="button" aria-label="' + ctx.esc(tip) + '" x="0" y="' + y + '" width="' + W + '" height="' + rowH + '"><title>' + ctx.esc(tip) + '</title></rect>';
        });
        return svg(ctx, W, H, day ? 'Total units per day: ship models and claim stake tiers' : per ? 'Median units a day per dollar of origination price: ship models and claim stake tiers' : 'Median units per second: ship models and claim stake tiers', '<line class="an-axis" x1="' + labW + '" y1="0" x2="' + labW + '" y2="' + H + '"/>' + b);
    }

    // ---------------------------------------------------------------- detail cards (pure: model + key -> html or null)
    function shortAddr(a) { a = String(a); return a.length > 12 ? a.slice(0, 4) + '...' + a.slice(-4) : a; }
    // what is the visitor's own: o.isMine(profile) is a plain callback from the page (no hub profile code in this file)
    function mineOf(o, p) { return !!(p && o && typeof o.isMine === 'function' && o.isMine(p)); }
    function anyMine(o, list) { return arr(list).some(function (e) { return obj(e) && mineOf(o, e.o); }); }
    function youTag(o, p) { return mineOf(o, p) ? '<i class="c4-me-tag">You</i>' : ''; }
    function pickBtn(o, kind, id, text) {
        if (!o.canPick || !id) return o.esc(text);
        return '<button type="button" class="c4an-pk" data-an-pick="' + kind + '" data-an-id="' + o.esc(id) + '">' + o.esc(text) + '</button>';
    }
    function chip(f) { return '<span class="c4an-chip"><i class="c4an-sw f-' + f + '"></i>' + FAC_NAME[f] + '</span>'; }
    var LIST_MAX = 8, MINES_MAX = 6, BLD_MAX = 5;
    // the stakes behind one bar of the Buildings card: 'b' = a building count ("7 buildings"), 'k' = a building kind. Top five by count;
    // each line is the owner (a button that opens that claim stake's view), where the stake is, and its count
    function bldCardHtml(model, which, idx, o) {
        var E = o.esc, S = obj(model.stakes), row = S ? arr(which === 'b' ? S.bldDist : S.kinds)[idx] : null;
        if (!row || !Array.isArray(row.list) || !row.list.length) return null;
        var list = row.list, isKind = which === 'k', label = isKind ? pretty(row.k) : plural(Number(row.k), 'building');
        // two stakes of one owner in one system read the same: those lines also carry the stake's short address
        var seen = dict(), sameKey = function (e) { return e.o + '|' + e.name + '|' + e.tier; };
        list.slice(0, BLD_MAX).forEach(function (e) { bump(seen, sameKey(e), 1); });
        var li = list.slice(0, BLD_MAX).map(function (e) {
            var who = e.owner || (e.o ? shortAddr(e.o) : 'owner not read'), where = (e.name || 'stake ' + shortAddr(e.id)) + (e.tier != null ? ' tier ' + e.tier : '') + (e.name && seen[sameKey(e)] > 1 ? ' ' + shortAddr(e.id) : '');
            return '<li' + (mineOf(o, e.o) ? ' class="c4-me"' : '') + '>' + pickBtn(o, 'stake', e.id, who) + youTag(o, e.o) + ' <span class="c4an-cdw">' + E(where) + '</span> <span class="c4an-cdv">x ' + fnum(e.v) + '</span></li>';
        }).join('');
        var head = isKind ? plural(row.n, 'building') + ' of this kind on ' + plural(list.length, 'stake') + '.' : plural(list.length, 'stake') + ' with ' + label + ' each.';
        var shown = list.length > BLD_MAX ? ' Showing ' + BLD_MAX + ' of ' + list.length + (isKind ? ', most of this kind first.' : '.') : (isKind && list.length > 1 ? ' Most of this kind first.' : '');
        return '<div class="c4an-cdh"><b>' + E(label) + '</b></div><p class="c4an-cdn">' + head + shown + (o.canPick ? ' Pick an owner to open that claim stake.' : '') + '</p><ul class="c4an-cdu">' + li + '</ul>' +
            (list.length > BLD_MAX ? '<p class="c4an-cdn">+' + (list.length - BLD_MAX) + ' more</p>' : '');
    }
    function cardHtml(model, key, o) {
        o = o || {}; if (typeof o.esc !== 'function') o.esc = esc;
        var E = o.esc, m = /^([frbk])(\d+)$/.exec(String(key));
        if (!m || !model || !obj(model.mining)) return null;
        var idx = Number(m[2]);
        if (m[1] === 'b' || m[1] === 'k') return bldCardHtml(model, m[1], idx, o);
        if (m[1] === 'f') {
            var r = arr(model.mining.rows)[idx];
            if (!r) return null;
            var mines = r.mines.slice(0, MINES_MAX).map(E).join(', ') + (r.mines.length > MINES_MAX ? ' and ' + (r.mines.length - MINES_MAX) + ' more' : '');
            return '<div class="c4an-cdh' + (mineOf(o, r.o) ? ' c4-me' : '') + '">' + pickBtn(o, 'fleet', r.a, r.n || 'fleet') + youTag(o, r.o) + ' ' + chip(r.fa) + '</div><dl class="c4an-cdl">' +
                '<dt>Owner</dt><dd>' + (r.o ? pickBtn(o, 'owner', r.o, r.owner || shortAddr(r.o)) + youTag(o, r.o) : 'not read') + '</dd>' +
                '<dt>Ships</dt><dd>' + r.ships + '</dd><dt>Crew</dt><dd>' + (r.crew > 0 ? r.crew : 'not read') + '</dd>' +
                '<dt>Mines</dt><dd>' + (mines || 'nothing listed') + '</dd>' +
                '<dt>Yield</dt><dd>' + fnum(r.ups) + ' per second (' + fnum(r.yps) + ' per ship); base ' + (r.base > 0 ? fnum(r.base) : 'not read') + '</dd></dl>' +
                '<div class="c4an-cdc">Ships in the fleet</div>' +
                (r.comp.length ? '<ul class="c4an-cdu">' + r.comp.map(function (c) { return '<li title="' + E(c.name) + '">' + E(shortModel(c.name)) + ' x ' + c.n + '</li>'; }).join('') + '</ul>' : '<p class="c4an-cdn">Composition not read in this fleet row.</p>');
        }
        var row = model.compare && model.compare.rate ? arr(model.compare.rate.rows)[idx] : null;
        if (!row) return null;
        var isShip = row.kind === 'model', list = row.list.slice().sort(function (a, b) { return b.v - a.v || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
        var li = list.slice(0, LIST_MAX).map(function (e) {
            var who = e.owner || (e.o ? shortAddr(e.o) : '');
            return '<li' + (mineOf(o, e.o) ? ' class="c4-me"' : '') + '>' + pickBtn(o, e.kind, e.id, e.name || shortAddr(e.id)) + youTag(o, e.o) + (e.kind === 'stake' ? ' tier ' + e.tier : '') + (who ? ' <span class="c4an-cdw">' + E(who) + '</span>' : '') + ' <span class="c4an-cdv">' + fnum(e.v) + '</span></li>';
        }).join('');
        return '<div class="c4an-cdh"><b' + (isShip ? ' title="' + E(row.model) + '"' : '') + '>' + E(row.full || row.label) + '</b></div>' +
            '<p class="c4an-cdn">Median ' + fnum(row.v) + ' units per second per ' + (isShip ? 'ship over ' + plural(row.n, 'fleet') + ' of this model only' : 'stake over ' + plural(row.n, 'stake') + ' with production') + '. ' +
            (list.length > LIST_MAX ? 'Showing ' + LIST_MAX + ' of ' + list.length + ', highest first.' : (isShip ? 'Fleets' : 'Stakes') + ' counted, highest first.') + '</p><ul class="c4an-cdu">' + li + '</ul>' +
            (list.length > LIST_MAX ? '<p class="c4an-cdn">+' + (list.length - LIST_MAX) + ' more</p>' : '');
    }

    // ---------------------------------------------------------------- HTML pieces
    function legend(items) {
        return '<ul class="c4an-leg">' + items.map(function (i) { return '<li><i class="c4an-sw ' + i[0] + '"></i>' + i[1] + '</li>'; }).join('') + '</ul>';
    }
    function facLegend(list) {
        return legend(FACS.filter(function (f) { return !list || list.indexOf(f) >= 0; }).map(function (f) { return ['f-' + f, FAC_NAME[f]]; }));
    }
    function chart(title, inner, cap) {
        return '<div class="c4an-chart">' + (title ? '<h5 class="c4an-ch">' + title + '</h5>' : '') + inner + '<p class="c4an-cap">' + cap + '</p></div>';
    }
    function note(text) { return '<p class="c4an-empty">' + text + '</p>'; }
    // card(title, inner, id): with an id the header carries the "#" / "%" pair for that card (id must be in SHARE_CARDS)
    function card(title, inner, id, ctrl) {
        if (ctrl) return '<figure class="c4an-card"><figcaption class="c4an-ct c4an-cth"><span class="c4an-ctt">' + title + '</span>' + ctrl + '</figcaption>' + inner + '</figure>';
        if (!id) return '<figure class="c4an-card"><figcaption class="c4an-ct">' + title + '</figcaption>' + inner + '</figure>';
        return '<figure class="c4an-card"><figcaption class="c4an-ct c4an-cth"><span class="c4an-ctt">' + title + '</span>' +
            toggle(isPct(id) ? 'pct' : 'num', 'data-an-card="' + id + '"', title) + '</figcaption>' + inner + '</figure>';
    }
    // a real two-button group; aria-pressed says which one is on. attrs = the data attribute naming what a press changes
    function toggle(cur, attrs, what) {
        var one = function (m, sym, name) {
            return '<button type="button" class="c4an-tgb" ' + attrs + ' data-an-mode="' + m + '" aria-pressed="' + (cur === m ? 'true' : 'false') + '" aria-label="' + name + ' (' + what + ')" title="' + name + '">' + sym + '</button>';
        };
        return '<span class="c4an-tg" role="group" aria-label="Show ' + what + ' as">' + one('num', '#', 'Show counts') + one('pct', '%', 'Show percent of the total') + '</span>';
    }
    // the Median / Daily total pair: in the bar above the sections, and again on the banner of each section that has a
    // chart with a total (at = that section's id). One press anywhere redraws the three charts that have a total (yield by
    // flagship size, what each rank holds, ship models against stake tiers); the other medians stay medians
    var STAT_SECTIONS = ['mining', 'council', 'compare'];
    function statToggle(at) {
        var one = function (v, text, name) {
            return '<button type="button" class="c4an-tgb" data-an-stat="' + v + '" aria-pressed="' + (stat === v ? 'true' : 'false') + '" title="' + name + '"' + (at ? ' data-an-at="' + at + '"' : '') + '>' + text + '</button>';
        };
        return '<span class="c4an-tg" role="group" aria-label="Median or daily total">' + one('med', 'Median', 'Every chart shows the median of each group') + one('day', 'Daily total', 'Three charts show totals instead: yield by flagship size, what each rank holds, ship models against stake tiers') + '</span>';
    }
    // the order pair on the daily ship-models-against-stake-tiers card
    function sortToggle() {
        var one = function (v, text, name) {
            return '<button type="button" class="c4an-tgb" data-an-rsort="' + v + '" aria-pressed="' + (rateSort === v ? 'true' : 'false') + '" title="' + name + '">' + text + '</button>';
        };
        return '<span class="c4an-tg" role="group" aria-label="Sort rows by">' + one('day', 'Sort: total', 'Largest daily total first') + one('med', 'Sort: median', 'Largest median per ship or per stake first') + '</span>';
    }
    // the Per unit / Per dollar pair on the same card; off (disabled, saying why) while the charts show daily totals
    function perToggle(off) {
        var one = function (v, text, name) {
            return '<button type="button" class="c4an-tgb" data-an-rper="' + v + '" aria-pressed="' + ((off ? 'unit' : ratePer) === v ? 'true' : 'false') + '"' + (off ? ' disabled' : '') + ' title="' + (off ? 'Per dollar works on the Median view only: a tier\'s daily total per dollar of one stake\'s price has no meaning' : name) + '">' + text + '</button>';
        };
        return '<span class="c4an-tg" role="group" aria-label="Units or units per dollar">' + one('unit', 'Per unit', 'Units a second per ship or per stake') + one('usd', 'Per dollar', 'Units a day per dollar of origination price') + '</span>';
    }
    function utcText(sec) { return fin(sec) && sec > 0 ? new Date(sec * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'an unknown time'; }
    function money(v) { return v == null || !fin(v) ? '-' : '$' + (Math.abs(v) >= 100 ? kfmt(Math.round(v)) : Math.abs(v) >= 1 ? v.toFixed(2) : String(Number(v.toPrecision(2)))); }
    function daysText(v) { return v == null || !fin(v) ? '-' : v >= 100 ? kfmt(Math.round(v)) : v >= 10 ? v.toFixed(0) : v.toFixed(1); }
    // the profitability table. Every header is a button that orders the rows by its column (press again: the other way).
    function paybackText(v) { return v === Infinity ? 'never' : daysText(v); }
    // a share as a percentage a day: no decimals from 10 %, one from 1 %, below that two significant digits (real
    // rows return about 0.008 % a day: two fixed decimals printed most of them as 0.01% or 0.00%)
    function roiText(v) { if (v == null || !fin(v)) return '-'; var p = v * 100, a = Math.abs(p); return (a >= 10 ? p.toFixed(0) : a >= 1 ? p.toFixed(1) : String(Number(p.toPrecision(2)))) + '%'; }
    function profitCard(ctx, P, base) {
        var E = ctx.esc;
        if (P.state !== 'ok') return card('Profitability against origination price', chart('', note('Marketplace and origination prices have not been read in this copy of the data. Refresh to read them.'), base + ' read.'));
        if (!P.rows.length) return card('Profitability against origination price', chart('', note('No mining fleet made of one ship model and no claim stake with production in this read.'), base + ' read.'));
        // [column, short heading, what it is (the button's hover text)]
        var heads = [['name', 'Model or tier', 'Ship model or claim stake tier'], ['usd', 'Price', 'Origination price in USDC'], ['usdBid', 'Earns $/day', 'Output of a day at best bids, in dollars'], ['usdCost', 'Costs $/day', 'What it burns in a day, bought at best asks, in dollars'],
            ['usdNetBid', 'Net $/day', 'Earns minus costs, at best bids'], ['roiBid', 'Net/day &divide; price', 'Net dollars a day as a share of the origination price, at best bids: the return in a day'], ['payBid', 'Payback days, bids', 'Days of net output to equal the origination price, output sold at best bids'], ['payAsk', 'Payback days, asks', 'Days of net output to equal the origination price, output valued at best asks']];
        var th = heads.map(function (h) {
            var on = profitSort.k === h[0];
            return '<th scope="col"' + (on ? ' aria-sort="' + (profitSort.d === 1 ? 'ascending' : 'descending') + '"' : '') + '><button type="button" class="c4an-sortb" data-an-psort="' + h[0] + '" title="' + h[2] + '. Press to order the rows by it">' + h[1] + (on ? '<i aria-hidden="true">' + (profitSort.d === 1 ? ' &#9650;' : ' &#9660;') + '</i>' : '') + '</button></th>';
        }).join('');
        var body = profitRows(P).map(function (r) {
            var what = r.kind === 'model' ? 'ship' : 'stake';
            var tip = (r.kind === 'model' ? r.name : r.label) + ': earns ' + fnum(r.bid) + ' ATLAS a day at best bids, ' + fnum(r.ask) + ' at best asks' + (r.cost !== null ? '; burns ' + fnum(r.cost) + ' ATLAS a day' : '; costs not read') + ', per ' + what + ' (median of ' + plural(r.n, r.kind === 'model' ? 'fleet' : 'stake') + ')' +
                (r.cover == null ? '' : '; ' + pctTxt(r.cover * 100) + ' of its output has a market price');
            return '<tr title="' + E(tip) + '"><th scope="row"><i class="c4an-sw ' + (r.kind === 'model' ? 'f-s1' : 'f-s2') + '"></i>' + E(r.label) + ' <em class="c4an-n">n=' + r.n + '</em></th><td>' + (r.usd ? money(r.usd) : '-') + '</td><td>' + money(r.usdBid) + '</td><td>' + money(r.usdCost) + '</td><td>' + money(r.usdNetBid) + '</td><td>' + roiText(r.roiBid) + '</td><td>' + paybackText(r.payBid) + '</td><td>' + paybackText(r.payAsk) + '</td></tr>';
        }).join('');
        var noUsd = P.rows.filter(function (r) { return !r.usd; }).length, noCostRows = P.rows.filter(function (r) { return r.cost === null; }).length;
        var tiersTxt = function (l) { return l.length === 1 ? 'tier ' + l[0] : 'tiers ' + l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]; };
        var anyTier = P.capTiers.length + P.noCapTiers.length > 0;
        var built = !anyTier && !P.unbuilt ? '' : !P.blRead ? 'The building list was not read in this copy of the data, so a tier row counts every stake of the tier with production, built or not. ' :
            'A tier row counts built stakes only: those with at least one extractor, processor or farm (n = built stakes); ' + plural(P.unbuilt, 'stake') + ' with production but no extractor, processor or farm ' + (P.unbuilt === 1 ? 'was' : 'were') + ' left out as unbuilt' +
            (P.noBl ? '; ' + plural(P.noBl, 'stake') + ' with no building list ' + (P.noBl === 1 ? 'is' : 'are') + ' counted as before' : '') + '. ';
        var capTxt = !anyTier ? '' : '"Tier N at its extraction cap" = the built stakes of the tier with no processor whose stored output is within ' + (CAP_BAND * 100) + ' % of the highest group of at least ' + CAP_MIN + ' (a cluster marks a cap; one tall stake does not)' +
            (P.capTiers.length ? '; in the opening order a cap row stands under its tier' : '') +
            (P.noCapTiers.length ? '; ' + tiersTxt(P.noCapTiers) + ' ' + (P.noCapTiers.length === 1 ? 'has' : 'have') + ' no such row' : '') + '. ';
        var cap = 'One ship of the model, or one stake of the tier. Earns = what it produces in a day at the best bid on the Galactic Marketplace (sell now): units a second x price in ATLAS x 86,400, the median over the mining fleets made only of that model (per ship) or over the ' + (P.blRead ? 'built stakes of the tier' : 'stakes of the tier with production') + '. ' + built + capTxt +
            'Costs = what the chain says it burns, bought at the best ask: for a stake everything it consumes (fuel and the rest); for a ship the food and ammunition its fleet uses while mining. ' +
            'A ship\'s fuel for travelling and hauling is NOT in the costs (a snapshot does not show trips), nor are crew, rent, repairs or a stake\'s buildings. ' +
            (noCostRows ? plural(noCostRows, 'row') + ' ' + (noCostRows === 1 ? 'has' : 'have') + ' no cost figure in this copy of the data (refresh to read it), so no net and no payback. ' : '') +
            (P.unpricedCost.length ? 'Burned with no market price, counted as free: ' + P.unpricedCost.map(E).join(', ') + '. ' : '') +
            'Net/day \u00f7 price = net dollars a day at best bids / origination price, as a percentage: what a day returns on the price paid (negative when it burns more than it earns). ' +
            'Payback = origination price / net dollars a day, with the output sold at best bids or valued at best asks; "never" = the net is zero or less. ' +
            plural(P.pricedRes, 'resource') + ' had a price, from ' + utcText(P.pricesAt) + '; output with no market price earns nothing here (hover a row for its priced share). ' +
            (P.rate !== null ? 'ATLAS at $' + String(Number(P.rate.toPrecision(3))) + ' (CoinGecko, ' + utcText(P.rateAt) + '). ' : 'The ATLAS price in dollars was not read, so the dollar and payback columns are empty. ') +
            'Origination price = the price in USDC the marketplace lists for the first sale of the hull or the stake tier, not what it trades for now; a ship in any configuration is priced as its hull' + (noUsd ? '; ' + plural(noUsd, 'row') + ' ' + (noUsd === 1 ? 'has' : 'have') + ' none listed' : '') + '. ' +
            'These are mainnet prices set against output on the z.ink test chain: a reference, not a forecast. A day is the rate in this read times 86,400 seconds, uninterrupted. ' + base + ' read.';
        return card('Profitability against origination price', chart('', '<div class="c4an-tw"><table class="c4an-tbl c4an-fit c4an-profit"><thead><tr>' + th + '</tr></thead><tbody>' + body + '</tbody></table></div>', cap));
    }
    var DAYCW = 7.1;   // px kept per character of a daily row's text ("92.2M med 536K, n=164"), the width the font draws at
    var DAYNOTE = 'a day is the rate in this read times 86,400 seconds, not a measured day';
    // a count chart that can be a share chart. rows as for barList; o = barList options; pctOn = this card is in percent mode;
    // total = what 100 % is; unit = words for the caption ("94 claim stakes"); top = a top-N list (caption then gives the coverage)
    // o.scroll: a list longer than SCROLL_ROWS rows sits in a scroll area of that height (the list keeps every row; none is dropped)
    var SCROLL_ROWS = 16;
    function listBox(ctx, rows, o) {
        var b = barList(ctx, rows, o);
        return o.scroll && rows.length > SCROLL_ROWS ? '<div class="c4an-sc" tabindex="0" role="region" aria-label="' + ctx.esc((o.label || 'Bar chart') + ', scrolls') + '">' + b + '</div>' : b;
    }
    function shareChart(ctx, pctOn, title, rows, o, cap, total, unit, top) {
        if (!pctOn) return chart(title, listBox(ctx, rows, o), cap);
        if (!(total > 0)) return chart(title, note('Nothing to take a share of in this read: the total is zero.'), cap);
        var o2 = {}; Object.keys(o).forEach(function (k) { o2[k] = o[k]; }); o2.pct = total;
        var shown = 0; rows.forEach(function (r) { shown += r.v; });
        return chart(title, listBox(ctx, rows, o2), cap + ' Shown as % of ' + unit + (top ? '; the ' + rows.length + ' rows shown cover ' + pctTxt(shown / total * 100) + ' of it' : '') + '.');
    }
    // kpis: [[value text, label], ...] - the section's headline numbers, drawn as tiles beside the title. The emblem is a
    // decorative background image chosen by the section id in the stylesheet (Images/c4an/<id>.webp, rendered in Blender).
    function section(id, title, intro, cards, kpis) {
        var ctrl = STAT_SECTIONS.indexOf(id) >= 0 ? '<span class="c4an-hc">' + statToggle(id) + '</span>' : '';
        var k = arr(kpis).filter(function (x) { return Array.isArray(x) && x[0] != null && x[0] !== '-'; });
        var f = isFolded(id);
        return '<section class="c4an-sec' + (f ? ' c4an-fold' : '') + '" id="c4an-' + id + '"><div class="c4an-hero" data-an-fold="' + id + '"><i class="c4an-emb emb-' + id + '" aria-hidden="true"></i>' +
            '<div class="c4an-hb"><h3 class="c4an-h">' + title + '</h3>' + (intro ? '<p class="c4an-intro">' + intro + '</p>' : '') + '</div>' +
            (k.length ? '<dl class="c4an-kpis">' + k.map(function (x) { return '<div class="c4an-kpi"><dd>' + esc(x[0]) + '</dd><dt>' + esc(x[1]) + '</dt></div>'; }).join('') + '</dl>' : '') +
            ctrl + '<button type="button" class="c4an-fb" data-an-fold="' + id + '" aria-expanded="' + (f ? 'false' : 'true') + '" aria-controls="c4an-grid-' + id + '" aria-label="' + esc(title) + ': show or hide the charts" title="' + (f ? 'Expand' : 'Collapse') + ' this section"><i aria-hidden="true"></i></button>' +
            '</div><div class="c4an-grid" id="c4an-grid-' + id + '"' + (f ? ' hidden' : '') + '>' + cards.join('') + '</div></section>';
    }

    // ---------------------------------------------------------------- sections
    function secMining(ctx, M) {
        var m = M.mining, E = ctx.esc;
        var base = plural(m.n, 'mining fleet') + ' with a yield, ' + plural(m.fleetsRead, 'fleet') + ' read';
        if (!m.n) return section('mining', 'Mining rate per ship', 'Units per second a fleet mines, divided by its ships.',
            [card('Mining yield', note('No mining fleet has a measured yield in this read (' + plural(m.fleetsRead, 'fleet') + ' read).'))]);
        var c1 = isDay() ? chart('Units per day, all fleets of the size',
            barList(ctx, m.bySize.map(function (s) { return { label: s.size, v: s.day, tag: 'med ' + kfmt(s.med * DAY) + ', n=' + s.n, tip: s.size + ': ' + fnum(s.day) + ' a day in total from ' + plural(s.n, 'fleet') + '; median ' + fnum(s.med * DAY) + ' a day per ship' }; }), { fmt: kfmt, cw: DAYCW, label: 'Total units per day by flagship size' }),
            'Total units per day mined by every fleet of that flagship size (n = fleets); med = the median per ship a day; ' + DAYNOTE + '; ' + base + '.')
            : chart('Units per second per ship',
            rangeRows(ctx, m.bySize.map(function (s) { return { label: s.size, n: s.n, min: s.min, q1: s.q1, med: s.med, q3: s.q3, max: s.max }; }), { label: 'Yield per ship by flagship size' }),
            'Dot = median, bar = middle half, line = full range, log scale. One row per flagship size; ' + base + '.');
        var crewRows = m.bySize.filter(function (s) { return s.crew; }).map(function (s) { return { label: s.size, n: s.crew.n, min: s.crew.min, q1: s.crew.q1, med: s.crew.med, q3: s.crew.q3, max: s.crew.max }; });
        var c1b = crewRows.length ? chart('Units per second per crew member',
            rangeRows(ctx, crewRows, { cls: 'f-s3', label: 'Yield per crew by flagship size' }),
            'Same reading per crew member; ' + plural(sum(crewRows.map(function (r) { return r.n; })), 'mining fleet') + ' with crew counted, ' + plural(m.fleetsRead, 'fleet') + ' read.')
            : chart('Units per second per crew member', note('No mining fleet reports crew.'), plural(m.fleetsRead, 'fleet') + ' read.');
        // scatter: ships vs yield per ship
        var maxShips = 0; m.scatter.forEach(function (p) { maxShips = Math.max(maxShips, p.ships); });
        var lo = Infinity, hi = 0; m.scatter.forEach(function (p) { lo = Math.min(lo, p.yps); hi = Math.max(hi, p.yps); });
        var rowO = dict(); m.rows.forEach(function (r) { rowO[r.k] = r.o; });
        var dotMe = function (p) { return mineOf(ctx, rowO[p.k]); }, yours = function (p) { return dotMe(p) ? 'Your fleet ' : ''; };
        var pts = m.scatter.map(function (p, i) {
            return { x: p.ships, y: p.yps, fa: p.fa, k: p.k, me: dotMe(p), dx: ((i * 7) % 5 - 2) * 1.6, tip: yours(p) + (p.n || 'fleet') + ': ' + plural(p.ships, 'ship') + ', ' + fnum(p.yps) + ' per ship per second' };
        });
        var present = FACS.filter(function (f) { return m.scatter.some(function (p) { return p.fa === f; }); });
        var c2 = chart('', facLegend(present) + scatter(ctx, pts, { xAxis: linAxis(maxShips + 0.5, true), yAxis: logAxis(lo, hi), xTitle: 'ships in the fleet', yTitle: 'units per second per ship', label: 'Fleet size against yield per ship' }),
            'One dot per mining fleet, coloured by faction, nudged sideways where they overlap; ' + base + '.');
        // richness
        var rc = m.richness, c3;
        if (rc.points.length) {
            var bl = Infinity, bh = 0;
            rc.points.forEach(function (p) { bl = Math.min(bl, p.base, p.ups); bh = Math.max(bh, p.base, p.ups); });
            var ax = logAxis(bl, bh);
            c3 = chart('', facLegend(FACS.filter(function (f) { return rc.points.some(function (p) { return p.fa === f; }); })) + scatter(ctx, rc.points.map(function (p) { return { x: p.base, y: p.ups, fa: p.fa, k: p.k, me: dotMe(p), tip: yours(p) + (p.n || 'fleet') + ': base ' + fnum(p.base) + ', actual ' + fnum(p.ups) + ' per second' }; }),
                { xAxis: ax, yAxis: ax, diag: true, xTitle: 'base stat (units per second)', yTitle: 'actual yield (units per second)', label: 'Base mining stat against actual yield' }),
                'Dot = one mining fleet, both log scales; the diagonal is actual equal to base; median actual over base ' + fnum(rc.medianRatio) + '; ' + plural(rc.points.length, 'fleet') + ' with a base stat (' + rc.excluded + ' without), ' + plural(m.fleetsRead, 'fleet') + ' read.');
        } else c3 = chart('', note('No mining fleet reports a base stat.'), plural(m.fleetsRead, 'fleet') + ' read.');
        var c4 = chart('', barList(ctx, m.topRes.map(function (e) { return { label: e.r, v: e.yps, tip: e.r + ': ' + fnum(e.yps) + ' per ship per second, ' + plural(e.fleets, 'fleet') + ', ' + plural(e.ships, 'ship'), tag: 'n=' + e.fleets }; }), { label: 'Top resources by yield per ship' }),
            'Units per second per ship in the fleets mining each resource (n = fleets); top ' + m.topRes.length + ' of ' + plural(m.resTotal, 'resource') + ' by that figure; ' + base + '.');
        return section('mining', 'Mining rate per ship', 'Units per second a fleet mines, divided by its ships.', [
            card('Yield by flagship size', c1 + c1b), card('Fleet size against yield', c2), card('Base stat against actual yield', c3), card('Top resources', c4)],
            [[kfmt(m.n), 'mining fleets'], [kfmt(sum(m.rows.map(function (r) { return r.ups; }))), 'units a second'], [kfmt(m.resTotal), 'resources mined']]);
    }

    function secCouncil(ctx, M) {
        var c = M.council;
        var intro = 'Players grouped by council rank (the rank value the chain stores for each player).';
        if (!c.ranks.length) return section('council', 'Council rank', intro, [card('Council rank', note('No player reports a council rank in this read (' + plural(M.counts.owners, 'player') + ' read).'))]);
        var base = plural(c.ranked, 'ranked player') + ' of ' + plural(c.owners, 'player') + ' read';
        var c1 = shareChart(ctx, isPct('council-rank'), '', c.ranks.map(function (r) { return { label: 'rank ' + r.rank, v: r.n, tip: 'rank ' + r.rank + ': ' + plural(r.n, 'player') }; }), { cls: 'f-s7', fmt: function (v) { return String(v); }, label: 'Players per council rank' },
            'Players at each council rank; ' + base + '.', c.ranked, plural(c.ranked, 'ranked player'));
        var metrics = [['fleets', 'Fleets'], ['ships', 'Ships'], ['stakes', 'Claim stakes'], ['ups', 'Mining units per second'], ['atlas', 'ATLAS held']];
        var D = isDay();
        var small = metrics.map(function (mm) {
            var name = D && mm[0] === 'ups' ? 'Mining units per day' : mm[1];
            var rows = c.ranks.filter(function (r) { return r[mm[0]] != null; }).map(function (r) {
                var md = r[mm[0]] * (mm[0] === 'ups' ? DAY : 1);   // the median per player; mining as units a day
                return D ? { label: 'rank ' + r.rank, v: r.tot[mm[0]], tag: 'med ' + kfmt(md) + ', n=' + r.n, tip: 'rank ' + r.rank + ' total ' + name + ': ' + fnum(r.tot[mm[0]]) + ' (median per player ' + fnum(md) + (mm[0] === 'ups' ? ' a day' : '') + ')' }
                    : { label: 'rank ' + r.rank, v: r[mm[0]], tag: 'n=' + r.n, tip: 'rank ' + r.rank + ' median ' + mm[1] + ': ' + fnum(r[mm[0]]) };
            });
            return '<h5 class="c4an-ch">' + name + '</h5>' + (rows.length ? barList(ctx, rows, { cls: 'f-s7', fmt: D ? kfmt : fnum, cw: D ? DAYCW : 0, label: (D ? 'Total ' : 'Median ') + name + ' per rank' }) : note('No value in this read.'));
        }).join('');
        var c2 = D ? chart('Total per rank', small, 'Each bar is the total across the players at that rank (n = players); med = the median per player; for mining, ' + DAYNOTE + '; ' + base + '.') : chart('Median per player', small, 'Each bar is the median across the players at that rank; a player with none counts as 0 (n = players); ' + base + '.');
        // every skill the chain stores a level for: one grid per skill, players per level (columns) at each rank (rows)
        var grids = SKILLS.map(function (sk) {
            var rw = c.ranks.filter(function (r) { return r.skills[sk[0]].length; });
            return '<h5 class="c4an-ch">' + sk[1] + '</h5>' + (rw.length ? heat(ctx, rw.map(function (r) { return { label: 'rank ' + r.rank, vals: r.skills[sk[0]] }; }), { cls: 'f-s7', label: sk[1] + ' level by council rank' }) : note('No player reports a ' + sk[1].toLowerCase() + ' level.'));
        }).join('');
        var c3 = chart('', grids, 'Players per level (columns) at each rank (rows), one grid per skill; darker = more players; ' + plural(c.withSkill, 'player') + ' with skill levels, ' + plural(c.owners, 'player') + ' read.');
        var sm = SKILLS.map(function (sk) { var e = c.skill[sk[0]]; return e.n ? { label: sk[1], v: e.med, tag: '(top ' + e.max + ')', cls: 'f-s7', tip: sk[1] + ': median level ' + fnum(e.med) + ', highest ' + e.max + ', ' + plural(e.n, 'player') } : null; }).filter(Boolean);
        var c4 = sm.length ? chart('Median level', barList(ctx, sm, { label: 'Median level per skill over all ranked players' }),
            'The median level of each skill over the ' + plural(c.withSkill, 'ranked player') + ' with skill levels, with the highest level anyone has reached.')
            : chart('', note('No player reports a skill level.'), plural(c.owners, 'player') + ' read.');
        var cards = [card('Players per rank', c1, 'council-rank'), card('What each rank holds', c2), card('Skills across all ranks', c4), card('Skill levels by rank', c3)];
        var rs = c.research, kp = [[kfmt(c.ranked), 'ranked players'], [kfmt(c.ranks[c.ranks.length - 1].rank), 'highest rank']];
        if (rs.state === 'ok') { cards = cards.concat(researchCards(ctx, rs)); kp.push([medTxt(rs.median), 'median nodes per player']); }
        else cards.push(card('Research nodes picked', note('This read has no research nodes yet - refresh the read.')));
        return section('council', 'Council rank', intro, cards, kp);
    }
    // who picked which research node: the most picked nodes over every tree, then one window per tree (every node of the tree, 0 included)
    function researchCards(ctx, R) {
        var N = R.players, un = plural(N, 'player') + ' read';
        function row(e, tagTrees) {
            var pct = pctTxt(e.n / N * 100);
            // the tree (top list) and the rank level (a window) ride in the tip, NOT in the value text: a long value text squeezes the bars to their floor
            var more = tagTrees ? ' - ' + e.trees.map(function (k) { return TREE_NAME[k]; }).join(' + ') : e.rank != null && e.trees.length > 1 ? ' - also needs rank L' + e.rank : '';
            return { label: e.name, v: e.n, cls: 'f-s7', tip: e.name + ': ' + e.n + ' of ' + N + ' players (' + pct + ')' + more };
        }
        var o = { cls: 'f-s7', fmt: function (v) { return String(v); }, scroll: true };
        var left = R.left.length ? ' Held by every player, so left out: ' + R.left.map(function (x) { return ctx.esc(x); }).join(', ') + '.' : '';
        var unk = R.unknown ? ' Not drawn: ' + plural(R.unknown, 'node id') + ' that players hold and the catalogue does not list.' : '';
        var nt = R.noTree ? ' Not drawn: ' + plural(R.noTree, 'node') + ' in no tree.' : '';
        var out = [];
        var topRows = R.top.map(function (e) { return row(e, true); });
        out.push(card('Most picked research nodes', topRows.length
            ? shareChart(ctx, isPct('research-top'), '', topRows, { cls: 'f-s7', fmt: o.fmt, labFrac: 0.62, label: 'Most picked research nodes' },
                'The ' + topRows.length + ' nodes picked by the most players (hover a bar for its tree); ' + R.picked + ' of the ' + plural(R.known, 'catalogue node') + (R.picked === 1 ? ' is' : ' are') + ' held by someone; ' + un + '.' + left + unk + nt, N, un, false)
            : chart('', note('No player holds a node that is not held by every player.'), un + '.' + left + unk + nt), 'research-top'));
        R.wins.forEach(function (w) {
            var id = 'research-' + w.key, title = w.label + ' nodes';
            if (!w.rows.length) { out.push(card(title, chart('', note('No node of this tree is in the research catalogue' + (w.left.length ? ' besides ' + w.left.map(function (x) { return ctx.esc(x); }).join(', ') + ', which every player holds' : '') + '.'), un + '.'), id)); return; }
            var cap = plural(w.rows.length, 'node') + ', ' + (w.zero ? w.zero + ' held by nobody' : 'all held by someone') + '; ' + un + '.' +
                (w.key === 'councilRank' ? ' Nodes whose only tree is council rank; a node that also needs a career tree is in that tree\'s window.' : (w.rows.some(function (e) { return e.rank != null; }) ? ' A node that also needs council rank says so in its tip.' : '')) +
                (w.left.length ? ' Held by every player, so left out: ' + w.left.map(function (x) { return ctx.esc(x); }).join(', ') + '.' : '');
            out.push(card(title, shareChart(ctx, isPct(id), '', w.rows.map(function (e) { return row(e, false); }), { cls: 'f-s7', fmt: o.fmt, scroll: true, labFrac: 0.62, label: w.label + ' nodes picked' }, cap, N, un, false), id));
        });
        return out;
    }

    // one row per system module: name, a bar for the share of the bill funded, the share, and a small line under it
    function fundBars(ctx, rows, label) {
        var W = ctx.W, labW = Math.min(Math.max(maxLabelPx(rows, W, 0.4), 56), 130), valW = 50, plotW = Math.max(40, W - labW - valW), rowH = 38, b = '';
        rows.forEach(function (r, i) {
            var y = 2 + i * rowH, len = r.pct / 100 * plotW;
            b += tx(labW - 8, y + 14, r.mine ? clip(r.label, labW - 8 - 6 * 7.2) + ' (You)' : clip(r.label, labW - 8), r.mine ? 'an-lab an-me' : 'an-lab', 'end', ctx);   // the name is cut first, so " (You)" is never what gets cut
            b += '<rect class="an-track" x="' + r1(labW) + '" y="' + (y + 3) + '" width="' + r1(plotW) + '" height="14" rx="4"/>';
            b += hbar(labW, y + 3, Math.max(len, r.pct > 0 ? 2 : 0), 14, 1, r.cls, r.tip, ctx);
            b += tx(labW + plotW + 6, y + 14, pctTxt(r.pct), 'an-val', 'start', ctx);
            b += tx(labW, y + 31, clip(r.sub, (W - labW) * 1.2), 'an-sub', 'start', ctx);
        });
        return svg(ctx, W, rows.length * rowH + 4, label, '<line class="an-axis" x1="' + labW + '" y1="0" x2="' + labW + '" y2="' + (rows.length * rowH + 4) + '"/>' + b);
    }

    function secGovernance(ctx, M) {
        var g = M.gov, E = ctx.esc;
        var intro = 'Who governs each system: the governance module, the fees in force, and the voting power players have put behind systems.';
        if (!g) return section('governance', 'Governance', intro, [card('Governance', note('Governance has not been read in this copy of the data. Refresh to read it.'))]);
        var base = plural(g.n, 'governed system') + ' read';
        var cards = [];
        // 1. per faction: four small comparisons, one bar per faction
        if (!g.n) cards.push(card('Governance by faction', note('No system has governance in this read.')));
        else {
            var metric = function (title, key, unit) {
                return '<h5 class="c4an-ch">' + title + '</h5>' + barList(ctx, g.facs.map(function (f) {
                    return { label: FAC_NAME[f.fa], v: f[key], cls: 'f-' + f.fa, fmt: function (v) { return key === 'power' ? fnum(v) : String(v); }, tip: FAC_NAME[f.fa] + ': ' + fnum(f[key]) + ' ' + unit };
                }), { label: title + ' by faction' });
            };
            cards.push(card('Governance by faction', chart('',
                metric('Systems with governance', 'n', 'systems') + metric('Governance modules installed', 'mods', 'modules') + metric('Systems with voting enabled', 'on', 'systems') + metric('Voting power allocated', 'power', 'voting power'),
                'One bar per faction; a system takes the faction that holds it; ' + base + '.')));
        }
        // 2. fees: only systems that differ from the defaults or whose voters ask for something else
        var F = g.fees, fc;
        var allowed = [];
        var bd = F.bounds;
        if (fin(bd.minCraftingFeeBps) && fin(bd.maxCraftingFeeBps)) allowed.push('crafting ' + craftTxt(bd.minCraftingFeeBps) + ' to ' + craftTxt(bd.maxCraftingFeeBps));
        if (fin(bd.maxLocalMarketFeeBps)) allowed.push('local market fee up to ' + bpsTxt(bd.maxLocalMarketFeeBps));
        if (fin(bd.maxTreasuryDistributionBps)) allowed.push('treasury paid out to voters up to ' + bpsTxt(bd.maxTreasuryDistributionBps));
        if (!g.n) fc = note('No system has governance in this read.');
        else if (!F.rows.length) {
            var dv = F.def ? ' (crafting ' + craftTxt(F.def.craft) + ', local market fee ' + bpsTxt(F.def.mkt) + ', local treasury share ' + bpsTxt(F.def.local) + ', treasury paid out to voters ' + bpsTxt(F.def.dist) + ')' : '';
            fc = note('Every governed system charges the default fees' + dv + ', and no voter asks for anything else.' + (allowed.length ? ' Allowed range: ' + allowed.join('; ') + '.' : ''));
        } else {
            var SHOW = 20, shown = F.rows.slice(0, SHOW);
            var ask = function (r) {
                if (!r.want) return '-';
                return r.ask.length ? r.ask.map(function (k) { return FEE_NAME[k] + ' ' + feeTxt(k, r.want[k]); }).join(', ') : 'no change';
            };
            var cell = function (r, k) { return r.fees ? E(feeTxt(k, r.fees[k])) : '-'; };
            fc = '<div class="c4an-chart"><div class="c4an-tw"><table class="c4an-tbl c4an-fit"><thead><tr><th scope="col">System</th><th scope="col">Crafting fee</th><th scope="col">Local market fee</th><th scope="col">Local treasury share</th><th scope="col">Paid out to voters</th><th scope="col">Voters ask for</th></tr></thead><tbody>' +
                shown.map(function (r) {
                    return '<tr><th scope="row"><i class="c4an-sw f-' + r.fa + '" title="' + E(FAC_NAME[r.fa]) + '"></i> ' + E(r.name) + '</th><td>' + cell(r, 'craft') + '</td><td>' + cell(r, 'mkt') + '</td><td>' + cell(r, 'local') + '</td><td>' + cell(r, 'dist') + '</td><td class="c4an-l">' + E(ask(r)) + '</td></tr>';
                }).join('') + '</tbody></table></div><p class="c4an-cap">Systems whose fees differ from the defaults' + (F.def ? ' (crafting ' + craftTxt(F.def.craft) + ', market ' + bpsTxt(F.def.mkt) + ', local share ' + bpsTxt(F.def.local) + ', paid out ' + bpsTxt(F.def.dist) + ')' : '') +
                ', or whose voters ask for something different; ' + plural(F.rows.length, 'system') + ' of ' + plural(g.n, 'governed system') + (F.rows.length > SHOW ? ', first ' + SHOW + ' shown' : '') + '.' + (allowed.length ? ' Allowed range: ' + allowed.join('; ') + '.' : '') + '</p></div>';
        }
        cards.push(card('Fees by system', fc));
        // 3. modules: progress per system, the bill, the top contributors
        var mc;
        if (!g.modRows.length) mc = chart('', note('No system has started a governance module in this read.'), base + '.');
        else mc = chart('', facLegend(FACS.filter(function (f) { return g.modRows.some(function (r) { return r.fa === f; }); })) + fundBars(ctx, g.modRows.map(function (r) {
            var who = plural(r.mod.who, 'contributor');
            return { label: r.name, pct: r.mod.pct, cls: 'f-' + r.fa, sub: (r.mod.inst ? 'installed' + (r.mod.at ? ' ' + r.mod.at : '') : 'being built') + ', ' + who,
                tip: r.name + ' (' + FAC_NAME[r.fa] + '): ' + (r.mod.inst ? 'installed' + (r.mod.at ? ' ' + r.mod.at : '') : pctTxt(r.mod.pct) + ' funded') + ', ' + who };
        }), 'Governance module progress per system'), 'Share of the module bill funded, per system that has started one; ' + plural(g.mods, 'module') + ' installed.');
        var bl = g.bill.length ? '<ul class="c4an-ul">' + g.bill.map(function (b) { return '<li><b>' + E(b.n) + '</b> x ' + E(fnum(b.q)) + '</li>'; }).join('') + '</ul>' : note('The module bill is not in this read.');
        var tier = g.minTier != null ? 'Needs a starbase of at least tier ' + g.minTier + '.' : '';
        var cons;
        if (!g.contrib.length) cons = note('No one has put resources into a module in this read.');
        else {
            // who put which resource into which system's module: one row per player and system, most units first
            var CSHOW = 20, noRes = g.contrib.some(function (c) { return !c.res.length; });
            cons = '<div class="c4an-tw"><table class="c4an-tbl c4an-fit c4an-who"><thead><tr><th scope="col">Player</th><th scope="col">System</th><th scope="col">Resources put in</th><th scope="col">Units</th></tr></thead><tbody>' +
                g.contrib.slice(0, CSHOW).map(function (c) {
                    return '<tr><th scope="row"' + (mineOf(ctx, c.p) ? ' class="c4-me"' : '') + '>' + E(c.player) + youTag(ctx, c.p) + '</th><td class="c4an-l">' + E(c.system) + '</td><td class="c4an-l">' + (c.res.length ? c.res.map(function (r) { return E(r.n) + ' ' + E(fnum(r.q)); }).join(', ') : '-') +
                        (c.refunded ? '<br><small class="c4an-refund">' + (c.refunded.res.length ? c.refunded.res.map(function (r) { return E(fnum(r.q)) + ' ' + E(r.n); }).join(', ') : E(fnum(c.refunded.q)) + ' units') + ' refunded</small>' : '') + '</td><td>' + E(fnum(c.units)) + '</td></tr>';
                }).join('') + '</tbody></table></div>';
        }
        cards.push(card('Governance modules', mc + chart('What a module costs', bl, tier || 'The full bill, once per system.') +
            chart('Who put what where', cons, !g.contrib.length ? 'Resources players put into governance modules.' : 'Resources each player put into the governance module of a system, most units first' + (g.contrib.length > 20 ? ', first 20 of ' + g.contrib.length + ' rows' : '') + '.' + (noRes ? ' A dash: this copy of the data was read before the split by resource existed; refresh to read it.' : '') +
            (g.contrib.slice(0, 20).some(function (c) { return c.refunded; }) ? ' A delivery the module gave back is shown small as refunded and is not counted in the units.' : ''))));
        // 4. voting power
        var v = g.voters, vc;
        if (!v.issued && !v.allocated && !v.top.length) vc = note('No voting power is recorded in this read.');
        else {
            var head = '<p class="c4an-empty">' + (v.issued ? E(plural(v.profiles, 'player')) + ' hold ' + E(fnum(v.issued)) + ' voting power in total. ' : '') + E(fnum(v.allocated)) + ' of it is allocated to systems' + (v.share != null ? ' (' + E(smallPct(v.share)) + ')' : '') + '.</p>';
            var al;
            if (!v.top.length) al = note('No one has allocated voting power to a system yet.');
            // who committed voting power to which system: one row per allocation, most voting power first
            else al = '<h5 class="c4an-ch">Who committed voting power where</h5><div class="c4an-tw"><table class="c4an-tbl c4an-fit c4an-who"><thead><tr><th scope="col">Player</th><th scope="col">System</th><th scope="col">Voting power</th><th scope="col">Crew</th></tr></thead><tbody>' +
                v.top.slice(0, 20).map(function (t) {
                    return '<tr><th scope="row"' + (mineOf(ctx, t.p) ? ' class="c4-me"' : '') + '>' + E(t.player) + youTag(ctx, t.p) + '</th><td class="c4an-l">' + E(t.system) + '</td><td>' + E(fnum(t.power)) + '</td><td>' + (t.crew ? E(fnum(t.crew)) : '-') + '</td></tr>';
                }).join('') + '</tbody></table></div>';
            vc = chart('', head + al, 'Voting power a player commits to a system counts for the votes there, with the crew backing it; ' + (v.top.length > 20 ? 'first 20 of ' : '') + plural(v.top.length, 'allocation') + ', most voting power first.');
        }
        cards.push(card('Voting power', vc));
        return section('governance', 'Governance', intro, cards, [[kfmt(g.n), 'systems with governance'], [kfmt(g.mods), 'modules installed'], [kfmt(g.votesSet), 'systems where votes set the fees'], [kfmt(v.allocated), 'voting power allocated']]);
    }

    function secStakes(ctx, M) {
        var s = M.stakes, E = ctx.esc;
        var intro = 'Claim stakes read from the chain.';
        if (s.state === 'none') return section('stakes', 'Claim stakes', intro, [card('Claim stakes', note('No claim stakes in this read.'))]);
        var base = plural(s.n, 'claim stake') + ' read';
        var cnt = function (v) { return String(v); };
        var cards = [];
        // placement
        var T = s.tot, stk = function (n) { return plural(n, 'claim stake'); };
        var P1 = isPct('stakes-where');
        var place = shareChart(ctx, P1, 'Planet type', s.byType.map(function (e) { return { label: pretty(e.k), v: e.n }; }), { cls: 'f-s2', fmt: cnt, label: 'Stakes by planet type' },
            s.bodies ? 'Stakes on each planet type (the planet the stake sits on); ' + base + '.' : 'Planet types need the bodies file; ' + base + '.', T.type, stk(T.type)) +
            shareChart(ctx, P1, 'Tier', s.byTier.map(function (e) { return { label: 'tier ' + e.k, v: e.n }; }), { cls: 'f-s2', fmt: cnt, label: 'Stakes by tier' }, 'Stakes per tier; ' + base + '.', T.tier, stk(T.tier)) +
            shareChart(ctx, P1, 'State', s.byState.map(function (e) { return { label: pretty(e.k), v: e.n }; }), { cls: 'f-s2', fmt: cnt, label: 'Stakes by state' }, 'Stakes per state; ' + base + '.', T.state, stk(T.state));
        cards.push(card('Where stakes are', place, 'stakes-where'));
        // buildings
        var bs = s.bldSource === 'bl' ? 'buildings counted from the building list (quantity included)' : 'the building count each stake reports (' + FRESH + ' for kinds)';
        var P2 = isPct('stakes-bld');
        var bld = s.bldN ? shareChart(ctx, P2, 'Buildings per stake', s.bldDist.map(function (e, i) { return { label: plural(Number(e.k), 'building'), v: e.n, k: 'b' + i, mine: anyMine(ctx, e.list) }; }), { cls: 'f-s2', fmt: cnt, label: 'Stakes by number of buildings' },
            'Stakes with each building count (pick a row for the stakes behind it); ' + plural(s.bldN, 'stake') + ' with a count, ' + base + '; ' + bs + '.', T.bld, plural(T.bld, 'claim stake') + ' with a building count') : chart('Buildings per stake', note('No stake reports its buildings.'), base + '.');
        var kinds = s.has.bl ? shareChart(ctx, P2, 'Building kinds installed', s.kinds.map(function (e, i) { return { label: pretty(e.k), v: e.n, k: 'k' + i, mine: anyMine(ctx, e.list) }; }), { cls: 'f-s2', fmt: cnt, label: 'Buildings by kind' },
            'Buildings of each kind across all stakes (quantity counted; pick a row for the five stakes with the most); ' + plural(s.kinds.reduce(function (t, e) { return t + e.n; }, 0), 'building') + ' on ' + base + '.', T.kinds, plural(T.kinds, 'building'))
            : chart('Building kinds installed', note('Kinds ' + FRESH + '.'), base + '.');
        cards.push(card('Buildings', bld + kinds, s.bldN || s.has.bl ? 'stakes-bld' : null));
        // power and storage
        var pw;
        if (s.has.pw) {
            var shown = s.power.slice(0, 10);
            pw = chart('Power generated minus used', divBars(ctx, shown.map(function (p) { return { label: (p.sysName || 'stake') + ' ' + p.a.slice(0, 4), v: p.net, mine: mineOf(ctx, p.o), tip: (p.sysName || 'stake') + ': generates ' + fnum(p.gen) + ', uses ' + fnum(p.use) }; }), { label: 'Power surplus and deficit per stake' }),
                'Surplus (right) or deficit (left) in power units, the ' + shown.length + ' stakes furthest from zero; ' + plural(s.powerSurplus, 'stake') + ' in surplus, ' + plural(s.powerDeficit, 'stake') + ' in deficit, ' + plural(s.power.length, 'stake') + ' with power read.');
            pw = legend([['f-pos', 'Surplus'], ['f-neg', 'Deficit']]) + pw;
        } else pw = chart('Power generated minus used', note('Power ' + FRESH + '.'), base + '.');
        var okFill = s.has.cap && s.fill.n;
        var fl = okFill ? shareChart(ctx, isPct('stakes-storage'), 'Storage fill', ['0-20%', '20-40%', '40-60%', '60-80%', '80-100%'].map(function (l, i) { return { label: l, v: s.fill.buckets[i] }; }), { cls: 'f-s2', fmt: cnt, label: 'Stakes by storage fill' },
            'Stakes by share of storage used; median fill ' + Math.round(s.fill.med * 100) + '%; ' + plural(s.fill.n, 'stake') + ' with storage, ' + base + '.', T.fill, plural(T.fill, 'claim stake') + ' with storage')
            : chart('Storage fill', note('Storage ' + FRESH + '.'), base + '.');
        cards.push(card('Power and storage', pw + fl, okFill ? 'stakes-storage' : null));
        // output and owners
        var pr = s.has.out ? (s.prod.length ? shareChart(ctx, isPct('stakes-out'), 'Production per hour', s.prod.slice(0, 10).map(function (e) { return { label: e.r, v: e.uph }; }), { cls: 'f-s2', label: 'Stake production by resource' },
            'Units per hour all stakes produce, the production rate the chain stores for each stake, top ' + Math.min(10, s.prod.length) + ' of ' + plural(s.prod.length, 'resource') + '; ' + plural(s.prodStakes, 'stake') + ' with production read, ' + base + '.',
            T.prod, fnum(T.prod) + ' units per hour from all ' + plural(s.prod.length, 'resource'), true)
            : chart('Production per hour', note('No stake produces anything in this read.'), plural(s.prodStakes, 'stake') + ' with production read.'))
            : chart('Production per hour', note('Production ' + FRESH + '.'), base + '.');
        var od = shareChart(ctx, isPct('stakes-out'), 'Stakes per owner', s.ownerDist.map(function (e) { return { label: plural(Number(e.k), 'stake'), v: e.n, mine: arr(e.os).some(function (o) { return mineOf(ctx, o); }) }; }), { cls: 'f-s2', fmt: cnt, label: 'Owners by number of stakes' },
            'Owners holding each number of stakes; ' + plural(s.stakeOwners, 'owner') + ' hold ' + base + '.', T.owners, plural(T.owners, 'owner'));
        var fu;
        if (!s.has.use) fu = chart('Fuel left', note('Fuel burn ' + FRESH + '.'), base + '.');
        else if (!s.fuel.n) fu = chart('Fuel left', note('No stake reports its fuel in this read.'), base + '.');
        else fu = shareChart(ctx, isPct('stakes-fuel'), 'Fuel left', ['empty', 'under 6 h', '6-24 h', '1-3 days', 'over 3 days', 'no fuel burn'].map(function (l, i) { return { label: l, v: s.fuel.buckets[i] }; }), { cls: 'f-s2', fmt: cnt, label: 'Stakes by hours of fuel left' },
            'Stakes by hours of fuel left (fuel held divided by the fuel the stake burns per hour); ' + plural(s.fuel.n, 'stake') + ' with fuel read, ' + base + '. All stakes together burn ' + fnum(s.fuel.burnPh) + ' fuel per hour (' + plural(s.fuel.burnStakes, 'stake') + ' burning fuel).',
            T.fuel, plural(T.fuel, 'claim stake') + ' with fuel read');
        cards.push(card('Fuel', fu, s.has.use && s.fuel.n ? 'stakes-fuel' : null));
        cards.push(card('Output and owners', pr + od, 'stakes-out'));
        return section('stakes', 'Claim stakes', intro, cards, [[kfmt(s.n), 'claim stakes']]);
    }

    function secCompare(ctx, M) {
        var c = M.compare, s = M.stakes, m = M.mining;
        var intro = 'Mining fleets and claim stakes side by side, from the same read.';
        var legShip = legend([['f-s1', 'Mining ships'], ['f-s2', 'Claim stakes']]);
        var noOut = !s.has || !s.has.out;
        var why = s.state === 'none' ? 'No claim stakes in this read.' : 'Stake output ' + FRESH + '.';
        var base = plural(m.n, 'mining fleet') + ' and ' + plural(s.n, 'claim stake');
        var cards = [];
        // what the stake side leaves out (see buildCompare): said under every chart that compares ships with stakes
        var oth = c.otherOut || [], exName = oth.indexOf('Fuel') >= 0 ? 'Fuel' : oth[0];
        var like = ' Stake output is counted only for resources that ships also mine' + (oth.length ? '; ' + plural(oth.length, 'other stake output') + ', such as ' + esc(exName) + ', ' + (oth.length === 1 ? 'is' : 'are') + ' left out.' : '.');
        // ship models against stake tiers, units per second
        var R = c.rate, rc;
        if (!R.rows.length) rc = chart('', note('No mining fleet made of one ship model and no claim stake with production in this read.'), base + ' read.');
        else {
            var tail = R.noStakes ? ' No claim stakes in this read, so only ship rows are drawn.' : R.noOut ? ' Stake output ' + FRESH + ', so no stake rows are drawn.' : '';
            var unc = R.uncounted ? ' ' + plural(R.uncounted, 'stake') + ' with no building list ' + (R.uncounted === 1 ? 'is' : 'are') + ' not drawn.' : '';
            var extNote = !R.noStakes && !R.noOut && R.noBl ? ' The extractor rows need the building list (' + FRESH + ').' : '';
            if (isDay()) rc = chart('', legend([['f-s1', 'Ship models, fleets made only of the model'], ['f-s2', 'Claim stake tiers, all stakes of the tier']]) + rateBars(ctx, R.rows, true),
                'Ship row: total units per day from the mining fleets made only of that model (n = fleets); ' + plural(R.mixed, 'mining fleet') + ' with more than one model or no composition read ' + (R.mixed === 1 ? 'is' : 'are') + ' counted, not drawn. ' +
                'Stake row: total units per day from the stakes of that tier with any production (n = stakes); ' + (rateSort === 'med' ? 'one row per tier and number of extractors installed, each placed by its own median.' + unc : 'indented rows split a tier by the extractors installed.') + ' med = the median per ship or per stake a day. Rows run largest ' + (rateSort === 'med' ? 'median' : 'total') + ' first. One linear axis from zero; ' + DAYNOTE + '.' +
                like + tail + extNote + ' ' + base + ' read.');
            else if (R.priced && ratePer === 'usd') {
                var unp = R.rows.filter(function (r) { return !(r.usd > 0) && !(r.kind === 'tier' && R.rows.some(function (x) { return x.kind === 'ext' && x.tier === r.tier; })); }).length;
                rc = chart('', legend([['f-s1', 'Ship models, units a day per dollar of the hull\'s origination price'], ['f-s2', 'Claim stake tiers, units a day per dollar of the tier\'s origination price']]) + rateBars(ctx, R.rows, false, true),
                    'Units a day per dollar of origination price: the row\'s median units a second x 86,400 / the price in USDC the marketplace lists for the first sale (latest origination price). A ship in any configuration is priced as its hull; a stake tier, and each of its extractor rows, as "Claim Stake Tier N". ' +
                    'Ship row: median per ship over the mining fleets made only of that model (n = fleets); stake row: median per stake over the stakes with any production (n = stakes), one row per tier and number of extractors installed. Largest first.' +
                    (unp ? ' ' + plural(unp, 'row') + ' with no origination price listed ' + (unp === 1 ? 'is' : 'are') + ' left out.' : '') + unc + ' One linear axis from zero. Daily total stays per unit.' +
                    like + tail + extNote + ' ' + base + ' read.');
            }
            else rc = chart('', legend([['f-s1', 'Ship models, per ship'], ['f-s2', 'Claim stake tiers, per stake']]) + rateBars(ctx, R.rows),
                'Ship row: median units per second per ship over the mining fleets made only of that model (n = fleets); ' + plural(R.mixed, 'mining fleet') + ' with more than one model or no composition read ' + (R.mixed === 1 ? 'is' : 'are') + ' counted, not drawn. ' +
                'Stake row: median units per second per stake over the stakes with any production (n = stakes), the production rate the chain stores for each stake; one row per tier and number of extractors installed, each placed by its own median, largest first.' + unc + ' One linear axis from zero.' +
                like + tail + extNote + ' ' + base + ' read.');
        }
        var rctl = !R.rows.length ? '' : (isDay() ? sortToggle() : '') + (R.priced ? perToggle(isDay()) : '');
        if (isDay() && R.priced && R.rows.length) rctl = '<span class="c4an-tgs">' + rctl + '</span>';   // two pairs side by side
        cards.push(card('Ship models against stake tiers', rc, null, rctl));
        // the table takes the whole row: eight columns do not fit one cell of the grid
        cards.push(profitCard(ctx, c.profit || { state: 'unread', rows: [] }, base).replace('<figure class="c4an-card"', '<figure class="c4an-card c4an-full"'));
        // per resource
        var PR = isPct('compare-res');
        cards.push(card('Units per hour by resource', noOut ? chart('', note(why), base + ' read.') :
            chart('', legShip + pairBars(ctx, c.res.map(function (r) { return { label: r.r, a: r.ships, b: r.stakes }; }), { label: 'Units per hour by resource, ships and stakes', pct: PR }),
                'Units per hour produced by mining fleets and by stakes (stake output is the production rate the chain stores for each stake), top ' + c.res.length + ' of ' + plural(c.resTotal, 'resource') + '; ' + base + ' read.' + like +
                (PR ? ' Shown as % of each resource\'s own combined total: the two bars of a row add to 100%.' : '')), noOut ? null : 'compare-res'));
        // per crew
        var pc = [];
        if (!noOut && (c.crew.fleets.perCrew != null || c.crew.stakes.perCrew != null)) {
            if (c.crew.fleets.perCrew != null) pc.push({ label: 'mining fleets', v: c.crew.fleets.perCrew, cls: 'f-s1', tip: plural(c.crew.fleets.n, 'fleet') + ', ' + plural(c.crew.fleets.crew, 'crew member') });
            if (c.crew.stakes.perCrew != null) pc.push({ label: 'claim stakes', v: c.crew.stakes.perCrew, cls: 'f-s2', tip: plural(c.crew.stakes.n, 'stake') + ', ' + plural(c.crew.stakes.crew, 'crew member') });
        }
        // pushed last, below the other cards of the section
        var crewCard = card('Output per crew member', noOut ? chart('', note(why), base + ' read.') : (pc.length ?
            chart('', barList(ctx, pc, { label: 'Units per hour per crew member' }),
                'Units per hour divided by crew, over every fleet (' + plural(c.crew.fleets.n, 'fleet') + ') and stake (' + plural(c.crew.stakes.n, 'stake') + ') that reports crew; ' + base + ' read.' + like) :
            chart('', note('No fleet or stake reports crew.'), base + ' read.')));
        // faction share
        cards.push(card('Share of raw output by faction', noOut ? chart('', note(why), base + ' read.') : (c.factions.length ?
            chart('', legShip + stack100(ctx, c.factions.map(function (f) { return { label: FAC_NAME[f.fa], a: f.ships, b: f.stakes, tip: FAC_NAME[f.fa] + ': ships ' + fnum(f.ships) + ', stakes ' + fnum(f.stakes) + ' units per hour' }; }), { label: 'Share of raw output from ships and stakes by faction' }),
                'Share of each faction\'s units per hour that comes from mining fleets and from stakes (a stake takes its owner\'s faction); ' + base + ' read.' + like) :
            chart('', note('No output in this read.'), base + ' read.'))));
        // owner mix
        var mx = c.mix;
        cards.push(card('Owners by what they run', mx.total ? shareChart(ctx, isPct('compare-mix'), '', [
            { label: 'ships only', v: mx.shipsOnly, cls: 'f-s1' }, { label: 'stakes only', v: mx.stakesOnly, cls: 'f-s2' },
            { label: 'both', v: mx.both, cls: 'f-s3' }, { label: 'neither', v: mx.neither, cls: 'f-npc' }], { fmt: function (v) { return String(v); }, label: 'Owners by ships and stakes' },
            'Players that run mining ships, claim stakes, both or neither; ' + plural(mx.total, 'player') + ' read.', mx.total, plural(mx.total, 'player')) : chart('', note('No players in this read.'), '0 players read.'), mx.total ? 'compare-mix' : null));
        cards.push(crewCard);
        return section('compare', 'Ships against claim stakes', intro, cards, [[kfmt(m.n), 'mining fleets'], [kfmt(s.n), 'claim stakes']]);
    }

    function secCrafting(ctx, M) {
        var c = M.crafting, title = 'Crafting';
        var intro = 'Which recipes players craft: the crafting jobs started from each recipe since the chain began counting.';
        if (!c || c.state === 'none') return section('crafting', title, intro, [card('Crafting jobs', note('The recipe counters have not been read.'))]);
        if (c.state === 'pending') return section('crafting', title, intro, [card('Crafting jobs', note('Reading the recipe counters from the chain...'))]);
        if (c.state === 'failed') return section('crafting', title, intro, [card('Crafting jobs', note('The recipe counters could not be read from the chain this time. Reload the page to try again.'))]);
        if (!c.jobs) return section('crafting', title, intro, [card('Crafting jobs', note('No recipe has a crafting job on record' + (c.read != null ? ' (' + plural(c.read, 'recipe') + ' read)' : '') + '.'))]);
        var when = c.at ? new Date(c.at * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'an unknown time';
        var what = ' A job is one crafting run started from the recipe, whatever quantity it made, so this counts runs, not units.';
        var list = function (a) { return a.map(function (x) { return x.q + ' ' + x.r; }).join(', '); };
        var c1 = chart('', barList(ctx, c.recipes.map(function (r) {
            return { label: r.n, v: r.u, tag: pctTxt(r.u / c.jobs * 100), cls: 'f-s3', tip: r.n + ': ' + plural(r.u, 'job') + (r.i.length ? '; one unit takes ' + list(r.i) : '') + (r.o.length ? ' and makes ' + list(r.o) : '') };
        }), { fmt: function (v) { return fnum(v); }, label: 'Crafting jobs started per recipe' }),
            'Jobs started per recipe with its share of all ' + fnum(c.jobs) + ' jobs; top ' + c.recipes.length + ' of the ' + fnum(c.used) + ' recipes ever used' + (c.read != null ? ' (' + fnum(c.read) + ' recipes exist)' : '') + '. Read ' + when + '.' + what);
        var c2 = c.byIng.length ? chart('', barList(ctx, c.byIng.map(function (x) {
            return { label: x.r, v: x.jobs, cls: 'f-s2', tag: '(' + plural(x.recipes, 'recipe') + ')', tip: x.r + ': an ingredient in ' + plural(x.jobs, 'job') + ' across ' + plural(x.recipes, 'recipe') + '; at least ' + fnum(x.floor) + ' consumed if every job made one unit' };
        }), { fmt: function (v) { return fnum(v); }, label: 'Crafting jobs that used each ingredient' }),
            'Jobs whose recipe lists the ingredient, with the number of recipes; top ' + c.byIng.length + ' of ' + plural(c.ingN, 'ingredient') + '. The chain does not store how much a job crafted, so the amount consumed is not known: hover a bar for the least it can be (jobs times the recipe quantity).')
            : chart('', note('No ingredients on the recipes used.'), '');
        return section('crafting', title, intro, [card('Jobs by recipe', c1), card('Ingredients crafting draws on', c2)],
            [[kfmt(c.jobs), 'crafting jobs'], [kfmt(c.used), 'recipes used'], [c.read != null ? pctTxt(c.used / c.read * 100) : null, 'of all recipes']]);
    }

    // ---------------------------------------------------------------- combat and scanning (2026-12-02)
    // Drawn only from the C4Balance model (c4-balance-model.js, its header is the contract): every number in a sentence
    // below is one of its fields, formatted; nothing is computed or typed here. A block with missing:true says why.
    var ROLE_CLS = { Bomber: 'f-s2', Fighter: 'f-s1', Miner: 'f-s3' };
    var RARITY = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'anomalous'];
    function roleCls(r) { return Object.prototype.hasOwnProperty.call(ROLE_CLS, r) ? ROLE_CLS[r] : 'f-s7'; }
    function rarCls(r) { return RARITY.indexOf(r) >= 0 ? 'r-' + r : 'r-none'; }
    function rarTag(r, E) { return '<span class="c4an-rar ' + rarCls(r) + '">' + E(r || 'unknown') + '</span>'; }
    function plN(n, one, many) { return fnum(n) + ' ' + (n === 1 ? one : (many || one + 's')); }
    // a rate the chain stores exactly (0.15625): up to six significant digits, not rounded to two
    function exactTxt(v) { return fin(v) ? String(Number(v.toPrecision(6))) : '-'; }
    function okB(b) { return !!(obj(b) && !b.missing); }
    function missNote(b, what) { return note(what + ' cannot be shown: ' + (b && b.why ? b.why : 'its input was not read') + '.'); }
    function hullTxt(x) { return x && x.hull ? x.hull + (x.config ? ' (' + x.config + ')' : '') : 'an unnamed hull'; }
    function hoursTxt(h) { return !fin(h) ? '-' : (h >= 100 ? fnum(Math.round(h)) : h >= 10 ? h.toFixed(1) : h.toFixed(2)) + ' h'; }
    function secsTxt(s) { return !fin(s) ? '-' : s >= 7200 ? fnum(s / 3600) + ' h' : s >= 120 ? fnum(s / 60) + ' min' : fnum(s) + ' s'; }
    function bpsPct(b) { return fin(b) ? Number((b / 100).toFixed(2)) + '%' : '-'; }
    function ratioTxt(v) { return fin(v) ? 'x' + (v >= 10 ? v.toFixed(0) : v.toFixed(2)) : '-'; }
    function shareTxt(v) { return fin(v) ? pctTxt(v * 100) : '-'; }
    function atlasTxt(v) { return fin(v) ? fnum(v) + ' ATLAS' : 'no price'; }
    // the damage range of each hull size on one log axis, with the ammunition use of that size beside it
    function ammoRows(ctx, rows) {
        var W = ctx.W, E = ctx.esc, labW = 74, valW = 104, plotW = Math.max(80, W - labW - valW), lo = Infinity, hi = 0;
        rows.forEach(function (r) { if (fin(r.damage.minNonZero) && r.damage.minNonZero > 0) lo = Math.min(lo, r.damage.minNonZero); if (fin(r.damage.max)) hi = Math.max(hi, r.damage.max); });
        if (!(hi > 0) || !isFinite(lo)) return note('No configuration in the table deals damage.');
        var ax = logAxis(lo, hi), rowH = 24, top = 4, H = top + rows.length * rowH + 22, b = '';
        ax.ticks.forEach(function (t) { var x = labW + axisPos(ax, t, plotW); b += '<line class="an-grid" x1="' + r1(x) + '" y1="' + top + '" x2="' + r1(x) + '" y2="' + (H - 18) + '"/>' + tx(x, H - 4, kfmt(t), 'an-tick', 'middle', ctx); });
        rows.forEach(function (r, i) {
            var y = top + i * rowH, my = y + rowH / 2, d = r.damage;
            var ammo = r.values.length === 1 ? exactTxt(r.values[0]) + ' a second' : r.values.length ? r.values.length + ' rates' : '-';
            b += tx(labW - 8, my + 4, r.size, 'an-lab', 'end', ctx);
            if (fin(d.minNonZero) && d.minNonZero > 0) {
                var x1 = labW + axisPos(ax, d.minNonZero, plotW), x2 = labW + axisPos(ax, d.max, plotW);
                b += '<rect class="f-s2" x="' + r1(x1) + '" y="' + r1(my - 6) + '" width="' + r1(Math.max(3, x2 - x1)) + '" height="12" rx="3"><title>' + E(r.size + ': damage ' + fnum(d.minNonZero) + ' to ' + fnum(d.max) + ' over ' + plN(r.configurations, 'configuration') + ' of ' + plN(r.hulls, 'hull') + (r.zeroDamage ? ' (' + r.zeroDamage + ' deal none)' : '') + '; ammunition ' + ammo) + '</title></rect>';
            }
            b += tx(W - 4, my + 4, ammo, 'an-val', 'end', ctx);
        });
        return svg(ctx, W, H, 'Damage range and ammunition use by hull size', '<line class="an-axis" x1="' + labW + '" y1="0" x2="' + labW + '" y2="' + (H - 18) + '"/>' + b);
    }
    // "Damage per second, measured on chain": one row per player fleet from the attack transactions (model.buildObserved).
    // Nothing here comes from ship stats. Its own guard: a bad row costs this card, never the section.
    var OBS_TITLE = 'Damage per second, measured on chain';
    function observedCard(ctx, O) {
        var E = ctx.esc;
        if (!obj(O) || O.missing || !Array.isArray(O.rows)) return card(OBS_TITLE, note('No attack transactions have been read yet.'));
        try {
            // [column, heading, what it is (hover text)]
            var heads = [['name', 'Fleet', 'Fleet name'], ['flag', 'Flag ship', 'Role and size of the fleet\'s flag ship'], ['ships', 'Ships', 'Ships in the fleet when the game was last read'], ['attacks', 'Attacks', 'Attacks the fleet made in the window'],
                ['hitRate', 'Hit rate', 'Share of its attacks that hit'], ['dmgPerHit', 'Damage per hit', 'Median damage of its attacks that hit'], ['dmgPerAttack', 'Damage per attack', 'Average damage of an attack, misses counted as zero'],['gapMedian', 'Seconds between attacks', 'Median seconds between its attacks, counting only attacks close together'],
                ['dps', 'Damage per second', 'Average damage of an attack, misses counted as zero, divided by the median seconds between its attacks'], ['dpsPerShip', 'Per ship', 'Damage per second divided by the ships in the fleet']];
            var th = heads.map(function (h) {
                var on = obsSort.k === h[0];
                return '<th scope="col"' + (on ? ' aria-sort="' + (obsSort.d === 1 ? 'ascending' : 'descending') + '"' : '') + '><button type="button" class="c4an-sortb" data-an-osort="' + h[0] + '" title="' + E(h[2]) + '. Press to order the rows by it">' + h[1] + (on ? '<i aria-hidden="true">' + (obsSort.d === 1 ? ' &#9650;' : ' &#9660;') + '</i>' : '') + '</button></th>';
            }).join('');
            var dash = function (v, f) { return fin(v) ? f(v) : '-'; };
            var body = obsRows(O.rows.filter(obj)).map(function (r) {
                var flagTxt = r.role ? E((r.size ? r.size + ' ' : '') + r.role) : (r.flag ? E(String(r.flag)) : 'unknown');   // no role known (table or roles absent): the configuration name alone
                var tip = String(r.n || 'Fleet') + ': ' + plN(fin(r.attacks) ? r.attacks : 0, 'attack') + ', ' + fnum(r.hits) + ' hit' + (fin(r.kills) && r.kills ? ', ' + plN(r.kills, 'kill') : '') + '; flag ship ' + String(r.flag || 'unknown');
                var op = typeof ctx.fleetOwner === 'function' ? ctx.fleetOwner(r.a) : '';   // the fleet's owner profile in this read: the row itself carries none
                return '<tr title="' + E(tip) + '"><th scope="row"' + (mineOf(ctx, op) ? ' class="c4-me"' : '') + '><i class="c4an-sw f-' + fac(r.fa) + '" title="' + E(FAC_NAME[fac(r.fa)]) + '"></i>' + E(r.n || 'Unnamed fleet') + youTag(ctx, op) + '</th>' +
                    '<td class="c4an-l" title="' + E(r.flag || '') + '"><i class="c4an-sw ' + roleCls(r.role) + '"></i> ' + flagTxt + '</td>' +
                    '<td>' + dash(r.ships, fnum) + '</td><td>' + dash(r.attacks, fnum) + '</td><td>' + dash(r.hitRate, function (v) { return pctTxt(v * 100); }) + '</td><td>' + dash(r.dmgPerHit, fnum) + '</td><td>' + dash(r.dmgPerAttack, fnum) + '</td><td>' + dash(r.gapMedian, fnum) + '</td><td>' + dash(r.dps, fnum) + '</td><td>' + dash(r.dpsPerShip, fnum) + '</td></tr>';
            }).join('');
            if (!body) return card(OBS_TITLE, note(fin(O.attacks) && O.attacks > 0 ? plN(O.attacks, 'attack') + (O.attacks === 1 ? ' was' : ' were') + ' read, none by a fleet in this read.' : 'No attack transactions have been read yet.'));
            // the lead sentence: one clause per hull size where a Fighter and a Bomber flag ship are both measured (the model's
            // sameSize); never a comparison across sizes. No such size: no sentence.
            var cap1 = function (t) { return t.charAt(0).toUpperCase() + t.slice(1); };
            var one = function (g, role) { return role + ' fleets ' + fnum(g.medianDpsPerShip) + ' damage per second per ship (' + plN(g.fleets, 'fleet') + (fin(g.hitRate) ? ', ' + pctTxt(g.hitRate * 100) + ' of attacks hit' : '') + ')'; };
            var clauses = arr(O.sameSize).filter(function (x) { return obj(x) && obj(x.bomber) && obj(x.fighter) && fin(x.bomber.medianDpsPerShip) && fin(x.fighter.medianDpsPerShip); }).map(function (x) {
                return cap1(String(x.size)) + ' flag ships: ' + one(x.bomber, 'bomber') + ', ' + one(x.fighter, 'fighter') + '.';
            });
            var leadHtml = clauses.length ? '<p class="c4an-lead">' + E(clauses.join(' ') + ' The role is the flag ship\'s; a fleet can mix ships.') + '</p>' : '';
            var w = obj(O.window) ? O.window : {};
            var gap = fin(O.burstGapSec) && O.burstGapSec > 0 ? ', using only gaps of ' + (O.burstGapSec % 60 === 0 ? plN(O.burstGapSec / 60, 'minute') : plN(O.burstGapSec, 'second')) + ' or less (a longer gap is time spent not fighting)' : '';
            var cap = (fin(O.attacks) ? plN(O.attacks, 'attack') + ' read in all' : 'Attacks read') + ', ' + utcText(w.from) + ' to ' + utcText(w.to) + '. ' +
                (fin(O.tableAttacks) ? plN(O.tableAttacks, 'attack') + ' by the ' + plN(O.rows.length, 'player fleet') + ' in the table. ' : plN(O.rows.length, 'player fleet') + ' in the table. ') +
                (fin(O.leftOut) && O.leftOut > 0 ? plN(O.leftOut, 'attack') + ' left out because the fleet is an NPC, was not scanned or is not known to this page. ' : '') +
                (obj(O.offChain) && O.offChain.fleets > 0 ? plN(O.offChain.attacks, 'attack') + ' by ' + plN(O.offChain.fleets, 'fleet') + ' no longer on chain ' + (O.offChain.attacks === 1 ? 'is' : 'are') + ' not shown. ' : '') +
                (fin(O.fleetsCapped) && O.fleetsCapped > 0 ? plN(O.fleetsCapped, 'fleet') + ' ' + (O.fleetsCapped === 1 ? 'has' : 'have') + ' older attacks that have not been read yet. ' : '') +
                'Damage per second is the average damage of an attack, misses counted as zero damage, divided by the median seconds between the fleet\'s attacks' + gap + '. ' +
                'Ships and flag ship are those of the fleet when the game was last read, not necessarily when it attacked. Read ' + utcText(O.asOf) + '.';
            return card(OBS_TITLE, leadHtml + chart('', '<div class="c4an-tw c4an-tall"><table class="c4an-tbl c4an-profit"><thead><tr>' + th + '</tr></thead><tbody>' + body + '</tbody></table></div>', E(cap)));
        } catch (e) {
            return card(OBS_TITLE, note('The measured damage per second could not be drawn from this read.'));
        }
    }
    function secCombat(ctx, M) {
        var c = M.combat, E = ctx.esc, title = 'Combat';
        var intro = 'What a ship spends on ammunition against the damage it deals, how the roles compare at the same size, what players fly and what was destroyed. From the chain\'s ship table and the collector\'s read.';
        // the measured table needs neither the ship table nor the model: it draws whenever the observed data loaded
        var obsHtml = function () { return observedCard(ctx, obj(c.page) ? c.page.observed : null).replace('<figure class="c4an-card"', '<figure class="c4an-card c4an-full"'); };   // nine columns: the full row
        var obsLoaded = function () { var O = obj(c.page) ? c.page.observed : null; return obj(O) && !O.missing && Array.isArray(O.rows); };
        if (!c || c.state === 'none') return section('combat', title, intro, [card('Combat balance', note('Opening this section loads the chain\'s ship table (about 100 KB) and draws it here.'))]);
        if (c.state === 'pending') return section('combat', title, intro, (obsLoaded() ? [obsHtml()] : []).concat([card('Combat balance', note('Loading the chain\'s ship table...'))]));
        if (c.state === 'failed') return section('combat', title, intro, (obsLoaded() ? [obsHtml()] : []).concat([card('Combat balance', note('The chain\'s ship table could not be loaded this time' + (c.why ? ' (' + E(c.why) + ')' : '') + '. Reload the page to try again.'))]));
        var m = c.m, A = m.ammunition, R = m.roles, U = m.inUse, L = m.losses, cards = [];
        cards.push(obsHtml());
        // a. ammunition against damage
        if (!okB(A)) cards.push(card('Ammunition against damage', missNote(A, 'Ammunition against damage')));
        else {
            var v = A.verdict;
            var verdict = v.flat
                ? 'Every one of the ' + fnum(v.configurations) + ' ship configurations in the chain\'s ship table uses ammunition at the same rate, ' + exactTxt(v.ammoUse) + ' a second, whatever damage it deals: from ' + fnum(v.damageMinNonZero) + ' for the weakest that deals any to ' + fnum(v.damageMax) + ' for the strongest, ' + (fin(v.damageSpread) ? fnum(v.damageSpread) + ' times as much' : 'no spread') + '. ' + plN(v.zeroDamage, 'configuration') + ' ' + (v.zeroDamage === 1 ? 'deals' : 'deal') + ' no damage and ' + (v.zeroDamage === 1 ? 'uses' : 'use') + ' the same.'
                : 'Ammunition use differs between configurations: ' + plN(A.values.length, 'distinct rate') + ', from ' + exactTxt(A.values[0]) + ' to ' + exactTxt(A.values[A.values.length - 1]) + ' a second, over ' + plN(v.configurations, 'configuration') + '; damage runs from ' + fnum(v.damageMinNonZero) + ' to ' + fnum(v.damageMax) + '.';
            cards.push(card('Ammunition against damage', '<p class="c4an-lead">' + E(verdict) + '</p>' + chart('', ammoRows(ctx, A.bySize),
                'Each bar spans the damage of every configuration of that hull size that deals any (log scale); the figure at the right is its ammunition use. Damage is the sum of the chain\'s damage stats of a configuration. Strongest: ' + E(hullTxt(A.damage.maxAt)) + '; weakest that deals any: ' + E(hullTxt(A.damage.minNonZeroAt)) + '. From the chain\'s ship table, read ' + utcText(A.asOf) + '.')));
        }
        // b. roles at the same size
        if (!okB(R)) cards.push(card('Roles at the same size', missNote(R, 'The role table')));
        else {
            var aps = []; R.rows.forEach(function (r) { if (fin(r.medianAtlasPerSecond) && aps.indexOf(r.medianAtlasPerSecond) < 0) aps.push(r.medianAtlasPerSecond); });
            var priced = R.ammoAsk != null && aps.length > 1;
            var trs = R.rows.map(function (r) {
                var tip = r.size + ' ' + r.role + ' (' + plN(r.hulls, 'hull') + '): highest ' + hullTxt(r.top) + ' at ' + fnum(r.top && r.top.damage) + ' damage; lowest ' + hullTxt(r.bottom) + ' at ' + fnum(r.bottom && r.bottom.damage);
                return '<tr title="' + E(tip) + '"><th scope="row"><i class="c4an-sw ' + roleCls(r.role) + '"></i> ' + E(r.size) + ' ' + E(r.role) + ' <em class="c4an-n">n=' + r.hulls + '</em></th><td>' + fnum(r.medianDamage) + '</td><td>' + fnum(r.medianHp) + '</td><td>' + fnum(r.medianSp) + '</td><td>' + fnum(r.medianDamagePerAmmo) + '</td>' + (priced ? '<td>' + fnum(r.medianAtlasPerSecond) + '</td>' : '') + '</tr>';
            }).join('');
            var tbl = '<div class="c4an-tw c4an-sc" tabindex="0" role="region" aria-label="Roles at the same size, scrolls"><table class="c4an-tbl"><thead><tr><th scope="col">Size and role</th><th scope="col">Median damage</th><th scope="col">Hull points</th><th scope="col">Shield points</th><th scope="col">Damage per unit of ammunition a second</th>' + (priced ? '<th scope="col">ATLAS of ammunition a second</th>' : '') + '</tr></thead><tbody>' + trs + '</tbody></table></div>';
            var bvf = R.bomberVsFighter.length ? '<h5 class="c4an-ch">Bomber against fighter, same size</h5><div class="c4an-tw"><table class="c4an-tbl"><thead><tr><th scope="col">Size</th><th scope="col">Damage</th><th scope="col">Hull points</th><th scope="col">Shield points</th></tr></thead><tbody>' +
                R.bomberVsFighter.map(function (x) {
                    var tip = x.size + ': bomber median ' + fnum(x.bomber.medianDamage) + ' damage over ' + plN(x.bomber.hulls, 'hull') + ' (top ' + hullTxt(x.bomber.top) + '), fighter median ' + fnum(x.fighter.medianDamage) + ' over ' + plN(x.fighter.hulls, 'hull') + ' (top ' + hullTxt(x.fighter.top) + ')';
                    return '<tr title="' + E(tip) + '"><th scope="row">' + E(x.size) + '</th><td>' + ratioTxt(x.damageRatio) + '</td><td>' + ratioTxt(x.hpRatio) + '</td><td>' + ratioTxt(x.spRatio) + '</td></tr>';
                }).join('') + '</tbody></table></div>' : note('No hull size has both a bomber and a fighter.');
            cards.push(card('Roles at the same size', chart('', tbl, 'One row per hull size and role: the median over its hulls, taking ' + E(R.rule) + '. Hover a row for the hulls at the top and bottom.' + (priced ? ' ATLAS at the marketplace ask for ammunition, ' + exactTxt(R.ammoAsk) + ' ATLAS a unit.' : R.ammoAsk != null && aps.length === 1 ? ' At the marketplace ask for ammunition (' + exactTxt(R.ammoAsk) + ' ATLAS a unit) every hull burns the same ' + exactTxt(aps[0]) + ' ATLAS a second while firing.' : ' No marketplace price for ammunition in this read, so no ATLAS figure.') + (R.unresolvedHulls.length ? ' ' + plN(R.unresolvedHulls.length, 'hull') + ' with no role left out: ' + E(R.unresolvedHulls.join(', ')) + '.' : '')) +
                chart('', bvf, 'Bomber median divided by fighter median at each size that has both: above x1.00 the bomber has more. From the chain\'s ship table, read ' + utcText(R.asOf) + '.')));
            // every hull at its highest-damage configuration, ranked inside its hull size (model: roles.ships)
            if (Array.isArray(R.ships) && R.ships.length) {
                var strs = R.ships.map(function (x) {
                    var w = fin(x.shareOfTop) ? Math.max(0, Math.min(100, x.shareOfTop * 100)) : 0;
                    return '<tr' + (x.rank === 1 ? ' class="c4an-top"' : '') + '><td>' + (x.rank === 1 ? E(x.size) : '') + '</td><td>' + fnum(x.rank) + '</td><th scope="row"><i class="c4an-sw ' + roleCls(x.role) + '"></i> ' + E(x.hull) + ' <em class="c4an-n">' + E(x.role) + '</em></th><td>' + E(x.config) + (x.tiedConfigs > 1 ? ' <em class="c4an-n">+' + fnum(x.tiedConfigs - 1) + ' equal</em>' : '') + '</td><td><span class="c4an-mb"><b style="width:' + w.toFixed(1) + '%"></b></span> ' + fnum(x.damage) + '</td><td>' + fnum(x.hp) + '</td><td>' + fnum(x.sp) + '</td></tr>';
                }).join('');
                var stbl = '<div class="c4an-tw c4an-sc" tabindex="0" role="region" aria-label="Most powerful ship at each size, scrolls"><table class="c4an-tbl c4an-ships"><thead><tr><th scope="col">Size</th><th scope="col">Rank</th><th scope="col">Ship</th><th scope="col">Configuration</th><th scope="col">Damage</th><th scope="col">Hull points</th><th scope="col">Shield points</th></tr></thead><tbody>' + strs + '</tbody></table></div>';
                var tops = R.ships.filter(function (x) { return x.rank === 1; });
                var bombTop = tops.filter(function (x) { return x.role === 'Bomber'; }).length;
                cards.push(card('Most powerful ship at each size', chart('', stbl, 'Every ship at ' + E(R.rule) + ', ranked by damage inside its hull size; the bar is its damage against the top ship of that size. "+N equal" means that many other configurations of the ship deal the same damage. ' + plN(bombTop, 'size') + ' of ' + fnum(tops.length) + ' ' + (bombTop === 1 ? 'has' : 'have') + ' a bomber on top. From the chain\'s ship table, read ' + utcText(R.asOf) + '.')));
            }
        }
        // c. what players fly
        if (!okB(U)) cards.push(card('What players fly', missNote(U, 'What players fly')));
        else {
            var shipRows = U.damageByRole.slice().sort(function (a, b) { return b.ships - a.ships || (a.role < b.role ? -1 : 1); }).map(function (g) { return { label: g.role, v: g.ships, cls: roleCls(g.role), tip: g.role + ': ' + plN(g.ships, 'ship') }; });
            var dmgRows = U.damageByRole.map(function (g) { return { label: g.role, v: g.damage, cls: roleCls(g.role), tag: shareTxt(g.share), tip: g.role + ': ' + fnum(g.damage) + ' damage, ' + shareTxt(g.share) + ' of all player ship damage' }; });
            // what is really flown, one row per ship and configuration (model: inUse.damageByConfig, inUse.unfitted)
            var cfgChart = '';
            if (Array.isArray(U.damageByConfig) && U.damageByConfig.length) {
                var ctrs = U.damageByConfig.map(function (x) {
                    return '<tr><th scope="row"><i class="c4an-sw ' + roleCls(x.role) + '"></i> ' + E(x.hull) + ' <em class="c4an-n">' + E(x.size) + ' ' + E(x.role) + '</em></th><td>' + E(x.config) + '</td><td>' + fnum(x.ships) + '</td><td>' + fnum(x.fleets) + '</td><td>' + fnum(x.damageEach) + '</td><td>' + fnum(x.damage) + '</td><td>' + shareTxt(x.share) + '</td></tr>';
                }).join('');
                var uf = U.unfitted;
                cfgChart = chart('Damage by ship and configuration', '<div class="c4an-tw c4an-sc c4an-tall" tabindex="0" role="region" aria-label="Damage by ship and configuration, scrolls"><table class="c4an-tbl"><thead><tr><th scope="col">Ship</th><th scope="col">Configuration</th><th scope="col">Ships</th><th scope="col">Fleets</th><th scope="col">Damage each</th><th scope="col">Damage</th><th scope="col">Share</th></tr></thead><tbody>' + ctrs + '</tbody></table></div>',
                    'One row per ship and configuration in those fleets, most damage first.' + (uf && fin(uf.shipShare) ? ' ' + fnum(uf.ships) + ' of the ' + fnum(U.ships) + ' ships (' + (uf.shipShare * 100).toFixed(1) + '%) fly with nothing fitted (the Default configuration); they carry ' + (fin(uf.damageShare) ? (uf.damageShare * 100).toFixed(1) + '%' : 'an unknown share') + ' of the damage.' : ''));
            }
            var am = U.ammo, hh = U.holdHours, hd = U.heldHours;
            var ammoTxt = am.fleetsWithDamage ? plN(am.fleetsWithDamage, 'player fleet') + ' deal damage. They hold ' + fnum(am.held) + ' ammunition of a capacity of ' + fnum(am.capacity) + ' (' + shareTxt(am.heldShare) + '); ' + plN(am.emptyFleets, 'fleet') + ' hold none. ' +
                (hh.fleets ? 'A full hold lasts a median ' + hoursTxt(hh.median) + ' of combat (' + hoursTxt(hh.min) + ' to ' + hoursTxt(hh.max) + ', ' + plN(hh.fleets, 'fleet') + ')' : 'No fleet has an ammunition use to time a hold by') +
                (hd.fleets ? '; what they hold now lasts a median ' + hoursTxt(hd.median) + ' (' + plN(hd.fleets, 'fleet') + ').' : '.') : 'No player fleet in this read deals damage.';
            cards.push(card('What players fly', chart('Ships by role', barList(ctx, shipRows, { label: 'Player ships by role' }), plN(U.ships, 'ship') + ' in ' + plN(U.fleets, 'player fleet') + ' that are not destroyed or respawning' + (U.skipped.unresolvedShips ? '; ' + plN(U.skipped.unresolvedShips, 'ship') + ' with no known role are counted in the total only' : '') + '.') +
                chart('Damage by role', barList(ctx, dmgRows, { label: 'Player ship damage by role', fmt: kfmt }), 'The damage of every ship in those fleets added up by role, with its share of the total ' + kfmt(U.totalDamage) + '.') +
                cfgChart +
                chart('Ammunition', '<p class="c4an-lead">' + E(ammoTxt) + '</p>', 'A hold lasts its capacity divided by the fleet\'s ammunition use a second, while the fleet keeps firing. From the collector\'s read of ' + utcText(U.asOf) + '.')));
        }
        // d. losses
        if (!okB(L)) cards.push(card('Losses', missNote(L, 'Losses')));
        else {
            var when = L.destroyed && L.seenAtFirstRead === L.destroyed ? 'All ' + plN(L.destroyed, 'fleet') + ' were already destroyed when the collector first looked, so when they were destroyed is not known and no trend is drawn.'
                : plN(L.inWindow, 'fleet') + ' destroyed while the collector was watching; ' + plN(L.seenAtFirstRead, 'fleet') + ' already destroyed at its first look (time unknown).';
            var lr = L.byRoleSize.map(function (r) { return '<tr><th scope="row"><i class="c4an-sw ' + roleCls(r.role) + '"></i> ' + E(r.size) + ' ' + E(r.role) + '</th><td>' + fnum(r.player) + '</td><td>' + fnum(r.npc) + '</td></tr>'; }).join('');
            var lt = L.byRoleSize.length ? '<div class="c4an-tw"><table class="c4an-tbl"><thead><tr><th scope="col">Flag ship</th><th scope="col">Player fleets</th><th scope="col">NPC fleets</th></tr></thead><tbody>' + lr + '</tbody></table></div>' : note('No destroyed fleet has a flag ship with a known role.');
            var at = L.attackers;
            var atRows = at.byRole.map(function (r) { return { label: r.size + ' ' + r.role, v: r.links, cls: roleCls(r.role), tip: r.size + ' ' + r.role + ': in ' + plN(r.links, 'pairing') }; });
            var atTxt = at.kills ? plN(at.kills, 'destroyed fleet') + ' had other fleets stamped in the same combat second: ' + plN(at.links, 'pairing') + ', ' + fnum(at.player) + ' with a player fleet and ' + fnum(at.npc) + ' with an NPC fleet; ' + fnum(at.resolved) + ' with a known flag ship role, ' + fnum(at.unresolved) + ' unresolved.' : 'No destroyed fleet has another fleet stamped in the same combat second.';
            cards.push(card('Losses', '<p class="c4an-lead">' + E(plN(L.destroyed, 'fleet') + ' destroyed on record: ' + fnum(L.victims.player) + ' player, ' + fnum(L.victims.npc) + ' NPC. ' + when + (L.probableKills ? ' ' + plN(L.probableKills, 'more fleet') + ' vanished right after combat and ' + (L.probableKills === 1 ? 'is' : 'are') + ' not counted.' : '')) + '</p>' +
                chart('Destroyed by role and size', lt, 'Role and size of each destroyed fleet\'s flag ship, players and NPCs apart' + (L.unresolvedVictims ? '; ' + plN(L.unresolvedVictims, 'fleet') + ' with no known flag ship role not shown' : '') + '.') +
                chart('Who was there', (atRows.length ? barList(ctx, atRows, { label: 'Fleets stamped with a destroyed fleet, by role' }) : '') + '<p class="c4an-lead">' + E(atTxt) + '</p>', 'The chain keeps no attacker record: these are fleets stamped in the same combat second, and allies can share a stamp. From the collector\'s events, read ' + utcText(L.asOf) + '.')));
        }
        return section('combat', title, intro, cards, [
            [okB(A) && A.verdict.flat ? exactTxt(A.verdict.ammoUse) : null, 'ammunition a second, every ship'],
            [okB(U) && fin(U.bomberDamageShare) ? shareTxt(U.bomberDamageShare) : null, 'of player damage from bombers'],
            [okB(L) ? kfmt(L.destroyed) : null, 'fleets destroyed']]);
    }

    // the pattern and the region picked in the Scanning section, kept for the page's lifetime like the display modes
    var scanPat = null, scanReg = 'all';
    function setScanPick(p, r) { if (p != null && isId(p)) scanPat = p; if (r === 'all' || isId(r)) scanReg = r; }
    function getScanPick() { return { pattern: scanPat, region: scanReg }; }
    function regShort(page, id) { var n = page && obj(page.regionNames) && str(page.regionNames[id]); return '<span' + (n ? ' title="' + esc(n) + '"' : '') + '>Region ' + id + '</span>'; }
    function regName(page, id) { var n = page && obj(page.regionNames) && str(page.regionNames[id]); return 'Region ' + id + (n ? ' (' + n + ')' : ''); }
    function secScanning(ctx, M) {
        var s = M.scanning, E = ctx.esc, title = 'Scanning';
        var intro = 'What scanning can find, where it pays, and what the fleets this page asks about are scanning and recovering. Read from the chain when this section is opened.';
        var plan = 'Opening this section reads the scan patterns, the loot table of every region, the odds per pattern and region, and the latest scan of the player fleets whose owners have the most data runner experience (about 80 requests plus one per fleet).';
        if (!s || s.state === 'none') return section('scanning', title, intro, [card('Scanning', note(plan))]);
        if (s.state === 'pending') {
            var p = s.progress, pt = p && fin(p.done) && fin(p.total) ? fnum(p.done) + ' of ' + fnum(p.total) + (str(p.what) ? ': ' + E(p.what) : '') : 'starting';
            return section('scanning', title, intro, [card('Scanning', note(plan) + '<p class="c4an-empty" data-an-prog="1" aria-live="polite">Reading scanning from the chain... ' + pt + '</p>')]);
        }
        if (s.state === 'failed') return section('scanning', title, intro, [card('Scanning', note('Scanning could not be read from the chain this time' + (s.why ? ' (' + E(s.why) + ')' : '') + '.') + '<p><button type="button" class="c4an-fa" data-an-retry="scanning">Try again</button></p>')]);
        var m = s.m, page = s.page || {}, P = m.patterns, T = m.lootTable, A = m.activity, cards = [];
        var readAt = 'Read from the chain ' + utcText(m.readAt) + '.';
        var pats = okB(P) ? P.rows : [];
        if (scanPat == null || !pats.some(function (r) { return r.patternId === scanPat; })) scanPat = pats.length ? pats[0].patternId : null;
        var patName = function (id) { var r = pats.filter(function (x) { return x.patternId === id; })[0]; return r ? r.name || ('pattern ' + id) : 'pattern ' + id; };
        // e. scan patterns
        if (!okB(P)) cards.push(card('Scan patterns', missNote(P, 'The scan patterns')));
        else {
            var unnamed = [];
            var pr = P.rows.map(function (r) {
                var res = r.research.map(function (x) { if (!x.name) unnamed.push(x.id); return x.name ? E(x.name) : 'tag ' + E(x.id); }).join(', ') || 'none';
                var cost = r.costs.map(function (x) { return E(x.cargo && x.cargo.name ? x.cargo.name : 'unknown cargo') + ' x' + fnum(x.multiplier); }).join(', ') || '-';
                return '<tr><th scope="row">' + E(r.name || ('pattern ' + r.patternId)) + '</th><td>' + shareTxt(r.contactChance) + '</td><td>' + rarTag(r.maximumRarity, E) + '</td><td>' + fnum(r.xpOnRecovery) + ' / ' + fnum(r.xpOnMiss) + '</td><td>' + secsTxt(r.signalLifetimeSeconds) + '</td><td>' + bpsPct(r.exhaustion.perRecovery) + ' / ' + bpsPct(r.exhaustion.maximum) + ' / ' + secsTxt(r.exhaustion.decaySeconds) + '</td><td>' + cost + (r.cooldownMultiplier != null ? '; cooldown x' + fnum(r.cooldownMultiplier) : '') + '</td><td>' + res + '</td></tr>';
            }).join('');
            cards.push(card('Scan patterns', chart('', '<div class="c4an-tw"><table class="c4an-tbl"><thead><tr><th scope="col">Pattern</th><th scope="col">Contact chance</th><th scope="col">Rarest find</th><th scope="col">XP on a find / a miss</th><th scope="col">Signal lasts</th><th scope="col">Exhaustion per find / most / wears off over</th><th scope="col">Costs</th><th scope="col">Research needed</th></tr></thead><tbody>' + pr + '</tbody></table></div>',
                'One row per pattern as the chain\'s policy states it. Each find raises the region\'s exhaustion for that fleet, lowering the contact chance, up to the most; it wears off over the time shown.' + (unnamed.length ? ' Research is shown by the chain\'s tag number (' + unnamed.map(function (x) { return 'tag ' + x; }).join(', ') + '): the research table this page reads names nodes, not these tags.' : '') + ' ' + readAt)));
        }
        // f. loot table
        var pick = '';
        if (pats.length) pick = '<span class="c4an-tg c4an-pk2" role="group" aria-label="Scan pattern">' + pats.map(function (r) { return '<button type="button" class="c4an-tgb" data-an-spat="' + E(r.patternId) + '" aria-pressed="' + (r.patternId === scanPat ? 'true' : 'false') + '">' + E(r.name || ('pattern ' + r.patternId)) + '</button>'; }).join('') + '</span>';
        if (!okB(T)) cards.push(card('Loot table', missNote(T, 'The loot table')));
        else {
            var regs = T.regions.filter(function (r) { return r.patternId === scanPat; });
            if (scanReg !== 'all' && !regs.some(function (r) { return r.regionId === scanReg; })) scanReg = 'all';
            var sel = '<label class="c4an-sel">Region <select data-an-sreg="1"><option value="all"' + (scanReg === 'all' ? ' selected' : '') + '>Galaxy (every region)</option>' + regs.slice().sort(function (a, b) { return a.regionId - b.regionId; }).map(function (r) { return '<option value="' + E(r.regionId) + '"' + (r.regionId === scanReg ? ' selected' : '') + '>Region ' + r.regionId + '</option>'; }).join('') + '</select></label>';
            var g = T.galaxy.filter(function (x) { return x.patternId === scanPat; })[0];
            var basisTxt = 'Odds: ' + fnum(T.oddsBasis.odds) + ' pattern and region pairs from the chain\'s own odds' + (str(page.oddsBasisText) ? ' (' + E(page.oddsBasisText) + ')' : '') + (T.oddsBasis.weights ? ', ' + fnum(T.oddsBasis.weights) + ' from the loot weights alone (' + E(T.weightsOnlyBasis) + ')' : '') + '; the chain gave no odds for ' + plN(T.oddsUnavailable, 'pair') + ' (the loot weights stand in where the region has rows for the pattern). Quantity is the ' + E(T.quantityBasis.replace(/\s*\(.*\)$/, '')) + '.';
            var inner;
            if (scanReg === 'all') {
                inner = g && g.cargo.length ? '<div class="c4an-tw c4an-sc" tabindex="0" role="region" aria-label="Loot table, scrolls"><table class="c4an-tbl"><thead><tr><th scope="col">Cargo</th><th scope="col">Rarity</th><th scope="col">Category</th><th scope="col">Regions</th><th scope="col">Typical quantity</th><th scope="col">Chance per scan</th><th scope="col">ATLAS per find</th></tr></thead><tbody>' +
                    g.cargo.map(function (x) { return '<tr><th scope="row">' + E(x.name || 'unknown') + '</th><td>' + rarTag(x.rarity, E) + '</td><td>' + E(x.category || '-') + '</td><td>' + fnum(x.regions) + '</td><td>' + fnum(x.medianQuantity) + '</td><td>' + shareTxt(x.meanChancePerScan) + '</td><td>' + atlasTxt(x.atlasPerFind) + '</td></tr>'; }).join('') + '</tbody></table></div>'
                    : note('No region has a loot row for ' + E(patName(scanPat)) + '.');
                inner = chart('', inner, 'Every cargo ' + E(patName(scanPat)) + ' can find, over the ' + plN(g ? g.regions : 0, 'region') + ' that have a loot row for it: chance per scan is the mean over those regions (a region without the cargo counts as 0); typical quantity is the median; ATLAS per find is that quantity at the marketplace bid. ' + basisTxt + ' ' + readAt);
            } else {
                var rr = regs.filter(function (r) { return r.regionId === scanReg; })[0];
                inner = chart('', '<div class="c4an-tw"><table class="c4an-tbl"><tbody><tr><th scope="row">Contact chance</th><td>' + shareTxt(rr.contactChance) + '</td></tr><tr><th scope="row">Expected ATLAS per scan</th><td>' + atlasTxt(rr.expectedAtlas) + '</td></tr><tr><th scope="row">Contact chance on cargo with no price</th><td>' + shareTxt(rr.unpricedChanceShare) + '</td></tr><tr><th scope="row">Expected value units per scan</th><td>' + fnum(rr.expectedValueUnits) + '</td></tr><tr><th scope="row">Risk multiplier</th><td>x' + fnum(rr.riskMultiplier) + '</td></tr><tr><th scope="row">Loot rows</th><td>' + fnum(rr.rows) + '</td></tr><tr><th scope="row">Rank for this pattern</th><td>' + fnum(rr.rank) + ' of ' + fnum(regs.length) + '</td></tr></tbody></table></div>',
                    E(regName(page, rr.regionId)) + ' with ' + E(patName(scanPat)) + ', odds ' + (rr.basis === 'odds' ? 'from the chain' : 'from the loot weights alone') + '. The cargo by cargo list of one region is not in this model yet: pick Galaxy for the cargo list. ' + basisTxt + ' ' + readAt);
            }
            cards.push(card('Loot table', '<div class="c4an-pickrow">' + pick + sel + '</div>' + inner));
            // g. where scanning pays
            var shown = regs.slice().sort(function (a, b) { return a.rank - b.rank; });
            var best = shown[0];
            var wr = shown.map(function (r) {
                var hi = fin(r.unpricedChanceShare) && r.unpricedChanceShare >= 0.5;
                return '<tr' + (r.regionId === scanReg ? ' class="c4an-on"' : '') + '><td>' + fnum(r.rank) + '</td><th scope="row">' + regShort(page, r.regionId) + '</th><td>' + atlasTxt(r.expectedAtlas) + '</td><td' + (hi ? ' class="c4an-warn"' : '') + '>' + shareTxt(r.unpricedChanceShare) + '</td><td>x' + fnum(r.riskMultiplier) + '</td><td>' + fnum(r.expectedValueUnits) + '</td><td>' + shareTxt(r.contactChance) + '</td></tr>';
            }).join('');
            cards.push(card('Where scanning pays', '<div class="c4an-pickrow">' + pick + '</div>' + (best ? '<p class="c4an-lead">' + E('With ' + patName(scanPat) + ', ' + regName(page, best.regionId) + ' pays most per scan at the marketplace bid: ' + atlasTxt(best.expectedAtlas) + ', but ' + shareTxt(best.unpricedChanceShare) + ' of its contact chance is on cargo with no price, which counts as nothing here.') + '</p>' : '') +
                chart('', shown.length ? '<div class="c4an-tw c4an-sc" tabindex="0" role="region" aria-label="Regions ranked, scrolls"><table class="c4an-tbl"><thead><tr><th scope="col">#</th><th scope="col">Region</th><th scope="col">Expected ATLAS per scan</th><th scope="col">Chance on unpriced cargo</th><th scope="col">Risk multiplier</th><th scope="col">Expected value units</th><th scope="col">Contact chance</th></tr></thead><tbody>' + wr + '</tbody></table></div>' : note('No region has odds for this pattern.'),
                    'Ranked by ' + E(T.rankRule) + '. Cargo with no marketplace bid adds nothing to the ATLAS figure, so a region whose finds are mostly unpriced ranks low however rich it is: read the share beside each figure (highlighted from half). Value units are the chain\'s own loot value, priced or not; the risk multiplier raises the value budget of a region. ' + readAt)));
        }
        // h. what is being scanned and recovered
        if (!okB(A)) cards.push(card('What is being scanned and recovered', missNote(A, 'Scan activity')));
        else {
            var q = obj(page.quality) || {};
            var asked = fin(page.asked) ? 'Asked about ' + fnum(page.asked) + (fin(page.players) ? ' of ' + plN(page.players, 'player fleet') : ' fleets') + ' (those whose owners have the most data runner experience' + (q.capped === true ? '; the read stopped at that cap' : '') + '). ' : '';
            var stRows = Object.keys(A.status).sort(function (a, b) { return A.status[b] - A.status[a] || (a < b ? -1 : 1); }).map(function (k) { return { label: pretty(k), v: A.status[k], cls: 'f-s1', tip: pretty(k) + ': ' + plN(A.status[k], 'fleet') }; });
            var puRows = Object.keys(A.patternsInUse).sort(function (a, b) { return A.patternsInUse[b] - A.patternsInUse[a] || a - b; }).map(function (k) { return { label: patName(Number(k)), v: A.patternsInUse[k], cls: 'f-s3', tip: patName(Number(k)) + ': the last scan of ' + plN(A.patternsInUse[k], 'fleet') }; });
            var crRows = Object.keys(A.consecutiveRecoveries).map(Number).sort(function (a, b) { return a - b; }).map(function (k) { return { label: plN(k, 'find'), v: A.consecutiveRecoveries[k], cls: 'f-s7', tip: plN(A.consecutiveRecoveries[k], 'fleet') + ' with ' + plN(k, 'find') + ' in a row' }; });
            var ex = A.exhaustion;
            var head = asked + plN(A.fleetsWithSignal, 'fleet') + ' have scanned, ' + fnum(A.scans) + ' scans between them. Of their last scans, ' + fnum(ex.reduced) + ' of ' + fnum(ex.attempts) + ' ran at a reduced chance because the region was exhausted, ' + fnum(ex.atMaximum) + ' at the most exhaustion' + (ex.unknownPolicy ? ' (' + fnum(ex.unknownPolicy) + ' on a pattern with no policy)' : '') + '. ' + plN(A.misses.signals, 'last scan') + ' found nothing (' + fnum(A.misses.xpAwarded) + ' XP awarded).';
            var cn = A.contactsNow.length ? '<div class="c4an-tw"><table class="c4an-tbl"><thead><tr><th scope="col">Cargo</th><th scope="col">Rarity</th><th scope="col">Quantity</th><th scope="col">ATLAS at bid</th><th scope="col">Region</th><th scope="col">Pattern</th><th scope="col">Signal</th></tr></thead><tbody>' +
                A.contactsNow.map(function (c) { return '<tr><th scope="row">' + E(c.cargo && c.cargo.name ? c.cargo.name : 'unknown') + '</th><td>' + rarTag(c.rarity, E) + '</td><td>' + fnum(c.nominalQuantity) + '</td><td>' + atlasTxt(c.atlasAtBid) + '</td><td>' + (c.regionId != null ? regShort(page, c.regionId) : '-') + '</td><td>' + (c.patternId != null ? E(patName(c.patternId)) : '-') + '</td><td>' + (c.expired === true ? 'expired' : c.expired === false ? 'open until ' + utcText(c.expiresAt) : 'unknown') + '</td></tr>'; }).join('') + '</tbody></table></div>' : note('No fleet read has a contact waiting to be recovered.');
            var rc = A.recovered.signals ? '<div class="c4an-tw"><table class="c4an-tbl"><thead><tr><th scope="col">Cargo</th><th scope="col">Rarity</th><th scope="col">Finds</th><th scope="col">Taken</th><th scope="col">Left behind (hold full)</th><th scope="col">ATLAS at bid</th></tr></thead><tbody>' +
                A.recovered.byCargo.map(function (r) { return '<tr><th scope="row">' + E(r.cargo && r.cargo.name ? r.cargo.name : 'unknown') + '</th><td>' + rarTag(r.rarity, E) + '</td><td>' + fnum(r.finds) + '</td><td>' + fnum(r.accepted) + '</td><td>' + fnum(r.clipped) + '</td><td>' + atlasTxt(r.atlasAtBid) + '</td></tr>'; }).join('') + '</tbody></table></div>' : note('No fleet read shows a recovered find as its last scan.');
            cards.push(card('What is being scanned and recovered', '<p class="c4an-lead">' + E(head) + '</p>' +
                (stRows.length ? chart('Last scan of each fleet', barList(ctx, stRows, { label: 'Fleets by the state of their last scan' }), '') : '') +
                (puRows.length ? chart('Patterns in use', barList(ctx, puRows, { label: 'Fleets by the pattern of their last scan' }), '') : '') +
                (crRows.length ? chart('Finds in a row', barList(ctx, crRows, { label: 'Fleets by finds in a row' }), 'How many scans in a row found something, per fleet, as the chain counts it.') : '') +
                chart('Contacts waiting now', cn, 'A contact is a find not yet recovered; its signal fades at the time shown.') +
                chart('Recovered', rc, 'What a recovered find delivered into the hold, and what did not fit.') +
                '<p class="c4an-cap">The chain keeps only the latest scan of each fleet, so these are last scans, not a history. ' + readAt + '</p>'));
        }
        return section('scanning', title, intro, cards, [
            [okB(A) ? kfmt(A.scans) : null, 'scans by the fleets read'],
            [okB(A) ? fnum(A.fleetsWithSignal) : null, 'fleets that scan'],
            [okB(A) ? fnum(A.contactsNow.length) : null, 'contacts waiting']]);
    }

    var UNSEEN = [
        ['Fuel, food and ammunition burned by fleets.', 'A fleet account stores what is in the hold, not a burn rate.'],
        ['Crafting inputs and recipe fees.', 'The Crafting section counts jobs per recipe; the quantity each job consumed is not stored.'],
        ['Starbase upgrade contributions.', 'The level is read (below); what was paid in to reach it is not.'],
        ['Research costs.', 'Paid when a node is bought.'],
        ['Warp lane tolls.', 'Paid per jump.'],
        ['Rent and placement fees as a rate.', 'Only the balance left is stored.'],
        ['Ships, cargo and crew lost in combat.', 'Destroyed fleets are counted on the Combat tab, not valued.']
    ];
    function secEconomy(ctx, M) {
        var e = M.economy;
        var intro = 'What enters the economy at the rate of this read, who produces it, what the read shows leaving it, and the level every starbase stands at.';
        var rate = ' A day is the rate in this read times 86,400 seconds, not a measured day.';
        var base = plural(e.fleets, 'mining fleet') + ' with a yield and ' + plural(e.stakesOut, 'claim stake') + ' with output';
        var cards = [];
        if (!(e.day > 0)) cards.push(card('Emission by resource', note('Nothing is being produced in this read (' + base + ').')));
        else {
            var c1 = chart('', legend([['f-s1', 'Mining ships'], ['f-s2', 'Claim stakes']]) +
                pairBars(ctx, e.res.map(function (r) { return { label: r.r, a: r.ships, b: r.stakes }; }), { label: 'Units per day by resource, ships and stakes', per: 'a day', valW: 78 }),
                'Units per day at the current rate, top ' + e.res.length + ' of ' + plural(e.resTotal, 'resource') + '. All of them together: ' + fnum(e.day) + ' a day (' + fnum(e.shipsDay) + ' from ships, ' + fnum(e.stakesDay) + ' from stakes), ' +
                fnum(e.day * 30) + ' over 30 days at this rate. Stake output is every resource a stake produces, crafted goods such as Fuel included; ' + base + '.' + rate);
            cards.push(card('Emission by resource', c1));
            var rows = [];
            if (e.median != null) rows.push({ label: 'median producer', v: e.median, cls: 'f-s3', tip: 'Half of the ' + plural(e.producers, 'producer') + ' make more than ' + fnum(e.median) + ' a day' });
            if (e.mean != null) rows.push({ label: 'average producer', v: e.mean, cls: 'f-s3', tip: 'Total divided by ' + plural(e.producers, 'producer') + ': ' + fnum(e.mean) + ' a day' });
            var c2 = rows.length ? chart('Units per day per producer', barList(ctx, rows, { label: 'Units per day per producing player' }),
                'A producer is a player with a mining fleet that has a yield or a claim stake with output; ' + plural(e.producers, 'producer') + '.' + rate) : chart('', note('No producing player in this read.'), base + '.');
            var hd = e.head.map(function (p, i) { return { label: p.owner || shortAddr(p.o), mine: mineOf(ctx, p.o), v: p.day, cls: 'f-s7', tip: (p.owner || shortAddr(p.o)) + ': ' + fnum(p.day) + ' a day' }; });
            if (e.restDay > 0) hd.push({ label: 'everyone else', v: e.restDay, cls: 'f-npc', tip: plural(e.producers - e.head.length, 'other producer') + ': ' + fnum(e.restDay) + ' a day' });
            var c2b = hd.length ? chart('Who produces it', barList(ctx, hd, { label: 'Share of emission by producer', pct: e.namedDay }),
                'Share of the daily emission from the ' + e.head.length + ' largest producers and from all the others together; the largest ' + e.head.length + ' make ' + pctTxt(e.headDay / e.namedDay * 100) + '.') : '';
            cards.push(card('Emission per player', c2 + c2b));
        }
        var sk = e.sinks.length ? chart('Consumed by claim stakes', barList(ctx, e.sinks.map(function (x) {
            var sh = x.emit > 0 ? pctTxt(x.day / x.emit * 100) + ' of emission' : 'not emitted';
            return { label: x.r, v: x.day, cls: 'f-s2', tag: '(' + sh + ')', tip: x.r + ': ' + fnum(x.day) + ' consumed a day, ' + (x.emit > 0 ? fnum(x.emit) + ' emitted a day' : 'none emitted in this read') };
        }), { label: 'Units per day consumed by claim stakes' }),
            'Units per day the buildings on claim stakes consume, the rate the chain stores for each stake, with that as a share of the same resource\'s emission above; ' + plural(e.stakesUse, 'claim stake') + ' consuming, ' + plural(e.stakesRead, 'claim stake') + ' read.' + rate)
            : chart('Consumed by claim stakes', note('No claim stake reports consumption in this read.'), plural(e.stakesRead, 'claim stake') + ' read.');
        var rn = chart('ATLAS in rent balances', e.rentN ? barList(ctx, [{ label: 'prepaid rent', v: e.rentBal, cls: 'f-s7', tip: fnum(e.rentBal) + ' ATLAS across ' + plural(e.rentN, 'claim stake') }], { label: 'ATLAS held in claim stake rent balances' }) : note('No claim stake reports a rent balance in this read.'),
            'ATLAS already paid into rent balances and not yet spent; a balance, not a rate. ' + plural(e.rentN, 'claim stake') + ' with a balance.');
        cards.push(card('Sinks in this read', sk + rn));
        cards.push(card('Sinks this read cannot see', chart('', '<ul class="c4an-ul">' + UNSEEN.map(function (u) { return '<li><b>' + u[0] + '</b> ' + u[1] + '</li>'; }).join('') + '</ul>',
            'These remove resources or ATLAS from the economy, but the page reads current state, not the transactions that spend. They are listed so that nobody reads the card beside this one as the whole of the sinks.')));
        if (!e.levels.length) cards.push(card('Starbase levels', note('No system reports a starbase level in this read (' + plural(e.systemsRead, 'system') + ' read).')));
        else {
            var c3 = chart('', barList(ctx, e.levels.map(function (l) {
                return { label: 'level ' + l.lvl, v: l.n, tag: pctTxt(l.n / e.systems * 100), tip: 'level ' + l.lvl + ': ' + plural(l.n, 'system') + ' (' + FACS.map(function (f) { return FAC_NAME[f] + ' ' + l.by[f]; }).join(', ') + ')' };
            }), { cls: 'f-s1', fmt: function (v) { return String(v); }, label: 'Systems per starbase level' }),
                'Systems at each starbase level, with the share of all ' + plural(e.systems, 'system') + ' with a level; ' + plural(e.systemsRead, 'system') + ' read.');
            var per = FACS.filter(function (f) { return e.levels.some(function (l) { return l.by[f] > 0; }); }).map(function (f) {
                return '<h5 class="c4an-ch">' + FAC_NAME[f] + '</h5>' + barList(ctx, e.levels.map(function (l) { return { label: 'level ' + l.lvl, v: l.by[f], tip: FAC_NAME[f] + ' level ' + l.lvl + ': ' + plural(l.by[f], 'system') }; }),
                    { cls: 'f-' + f, fmt: function (v) { return String(v); }, label: FAC_NAME[f] + ' systems per starbase level' });
            }).join('');
            cards.push(card('Starbase levels', c3));
            cards.push(card('Starbase levels by faction', chart('', per, 'The same count split by the faction that holds each system.')));
        }
        return section('economy', 'Emission, sinks and starbases', intro, cards, e.day > 0 ? [[kfmt(e.day), 'units a day'], [kfmt(e.producers), 'producers'], [pctTxt(e.headDay / e.namedDay * 100), 'from the top ' + e.head.length]] : []);
    }

    // ---------------------------------------------------------------- render
    function render(el, model, opts) {
        opts = opts || {};
        var width = fin(opts.width) && opts.width > 0 ? opts.width : 360;
        var wide = width >= 640, cols = width >= 2700 ? 5 : width >= 1900 ? 4 : width >= 1100 ? 3 : wide ? 2 : 1;
        var colW = (width - 12 * (cols - 1)) / cols;
        var ctx = { W: Math.max(240, Math.floor(colW - 28)), esc: typeof opts.esc === 'function' ? opts.esc : esc, isMine: opts.isMine, fleetOwner: opts.fleetOwner };
        var html;
        if (!model || typeof model !== 'object' || !model.mining) {
            html = '<p class="c4an-empty">No data to chart yet.</p>';
        } else {
            var anyOpen = SECTIONS.some(function (s) { return !isFolded(s); });
            html = '<div class="c4an-bar"><button type="button" class="c4an-fa" data-an-foldall="1" aria-pressed="' + (anyOpen ? 'false' : 'true') + '">' + (anyOpen ? 'Collapse all' : 'Expand all') + '</button>' +
                statToggle() + '<span class="c4an-bg"><span class="c4an-bl">All charts</span>' + toggle(getMode(), 'data-an-all="1"', 'all charts') + '</span></div>' +
                secMining(ctx, model) + secCouncil(ctx, model) + secGovernance(ctx, model) + secStakes(ctx, model) + secCompare(ctx, model) + secEconomy(ctx, model) + secCrafting(ctx, model) + secCombat(ctx, model) + secScanning(ctx, model);
        }
        if (openEl === el) openEl = null;   // the redraw replaces the card host: nothing is open any more
        if (html.indexOf('c4an-bar') >= 0) html += '<div class="c4an-pop" role="dialog" aria-label="Details" hidden></div>';
        el.className = 'c4an ' + (wide ? 'c4an-wide' : 'c4an-narrow') + (cols >= 3 ? ' c4an-x3' : '') + (cols >= 4 ? ' c4an-x' + cols : '') + (opts.reducedMotion ? '' : ' c4an-anim');
        el.innerHTML = html;
        el._c4an = { model: model, opts: opts, pinned: false, opener: null, key: null };
        // ONE delegated click listener per element, attached the first time it is drawn into (the flag on the element is the guard)
        if (!el._c4anBound && typeof el.addEventListener === 'function') {
            el._c4anBound = true;
            el.addEventListener('click', function (ev) { onClick(el, ev); });
            el.addEventListener('change', function (ev) { onChange(el, ev); });
            el.addEventListener('mouseover', function (ev) { var mk = markOf(ev); if (mk && !pinnedOn(el)) showPop(el, mk, false); });
            el.addEventListener('mouseout', function (ev) {
                var mk = markOf(ev), to = ev && ev.relatedTarget;
                if (mk && !pinnedOn(el) && !(to && typeof mk.contains === 'function' && mk.contains(to))) closePop(false);
            });
            el.addEventListener('focusin', function (ev) { var mk = markOf(ev); if (mk && !muted && !pinnedOn(el)) showPop(el, mk, false); });
            el.addEventListener('focusout', function (ev) {
                var mk = markOf(ev), pop = ev && ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('.c4an-pop') : null, to = ev && ev.relatedTarget;
                if (mk && !pinnedOn(el)) closePop(false);
                else if (pop && to && !(typeof pop.contains === 'function' && pop.contains(to)) && !(to.closest && to.closest('[data-an-k]'))) closePop(false);   // Tab left the card
            });
            el.addEventListener('keydown', function (ev) {
                var mk = markOf(ev);
                if (!mk || !ev || (ev.key !== 'Enter' && ev.key !== ' ')) return;
                if (typeof ev.preventDefault === 'function') ev.preventDefault();
                togglePin(el, mk, true);
            });
        }
        var doc = root.document;
        if (!docBound && doc && typeof doc.addEventListener === 'function') {
            docBound = true;
            doc.addEventListener('keydown', function (ev) {
                if (openEl && ev && ev.key === 'Escape') { closePop(true); if (typeof ev.stopPropagation === 'function') ev.stopPropagation(); }   // the page's own Escape (drawer, stake view) stays shut this time
            }, true);
            doc.addEventListener('click', function (ev) { outsideClick(ev); });
        }
    }

    // ---------------------------------------------------------------- the detail card: one per page at a time
    var openEl = null, docBound = false, muted = false;
    function markOf(ev) { var t = ev && ev.target; return t && typeof t.closest === 'function' ? t.closest('[data-an-k]') : null; }
    function pinnedOn(el) { return openEl === el && !!(el._c4an && el._c4an.pinned); }
    function closePop(restoreFocus) {
        var el = openEl; if (!el) return;
        openEl = null;
        var st = el._c4an, pop = typeof el.querySelector === 'function' ? el.querySelector('.c4an-pop') : null;
        if (pop) { pop.hidden = true; pop.innerHTML = ''; pop.className = 'c4an-pop'; }
        var op = st && st.opener;
        if (st) { st.opener = null; st.pinned = false; st.key = null; }
        if (restoreFocus && op && typeof op.focus === 'function') { muted = true; try { op.focus(); } finally { muted = false; } }   // the dot takes focus back without its card opening again
    }
    // the card sits under the mark (above it when there is no room), inside the scrolling pane; the placement is written through the
    // CSSOM, never as a style attribute in the markup
    function paneOf(el) {
        for (var p = el.parentElement; p; p = p.parentElement) {
            var cs = typeof getComputedStyle === 'function' ? getComputedStyle(p) : null;
            if (cs && /(auto|scroll)/.test(cs.overflowY)) return p;
        }
        return el;
    }
    function place(el, pop, mark) {
        if (typeof mark.getBoundingClientRect !== 'function' || !pop.style) return;
        var er = el.getBoundingClientRect(), mr = mark.getBoundingClientRect(), pr = paneOf(el).getBoundingClientRect();
        pop.style.left = '0px'; pop.style.top = '0px';
        var pw = pop.offsetWidth, ph = pop.offsetHeight;
        var left = Math.min(pr.right, er.right) - pw, right = Math.max(pr.left, er.left);
        var x = Math.max(right, Math.min(mr.left + mr.width / 2 - pw / 2, left));
        var y = mr.bottom + 6;
        if (y + ph > pr.bottom) { var up = mr.top - 6 - ph; y = up >= pr.top ? up : Math.max(pr.top, pr.bottom - ph); }
        pop.style.left = Math.round(x - er.left) + 'px'; pop.style.top = Math.round(y - er.top) + 'px';
    }
    function showPop(el, mark, pinned) {
        var st = el._c4an, pop = typeof el.querySelector === 'function' ? el.querySelector('.c4an-pop') : null;
        if (!st || !pop || !st.model) return false;
        var key = mark.getAttribute('data-an-k');
        var html = cardHtml(st.model, key, { esc: typeof st.opts.esc === 'function' ? st.opts.esc : esc, canPick: typeof st.opts.onPick === 'function', isMine: st.opts.isMine });
        if (!html) return false;
        if (openEl && openEl !== el) closePop(false);
        pop.innerHTML = html; pop.hidden = false; pop.className = 'c4an-pop' + (pinned ? ' c4an-pop-pin' : '');
        openEl = el; st.pinned = !!pinned; st.opener = mark; st.key = key;
        place(el, pop, mark);
        return true;
    }
    function togglePin(el, mark, kbd) {
        var st = el._c4an;
        if (st && pinnedOn(el) && st.opener === mark) { closePop(false); return; }   // a second press on the same mark closes it
        if (!showPop(el, mark, true)) return;
        if (kbd) {
            var pop = el.querySelector('.c4an-pop'), first = pop && pop.querySelector('.c4an-pk');
            if (first && typeof first.focus === 'function') first.focus();
        }
    }
    function doPick(el, btn) {
        var st = el._c4an, kind = btn.getAttribute('data-an-pick'), id = btn.getAttribute('data-an-id');
        if (!st || !id || (kind !== 'owner' && kind !== 'fleet' && kind !== 'stake')) return;
        var cb = st.opts && st.opts.onPick;
        closePop(false);
        if (typeof cb === 'function') cb({ kind: kind, id: id });
    }
    function outsideClick(ev) {
        var t = ev && ev.target;
        if (!openEl || !t) return;
        if (typeof openEl.contains === 'function' && openEl.contains(t)) return;   // clicks inside the mount are the mount's own listener
        closePop(false);
    }

    // the region picker of the Scanning section: the galaxy view or one region
    function onChange(el, ev) {
        var t = ev && ev.target;
        if (!t || typeof t.getAttribute !== 'function' || t.getAttribute('data-an-sreg') == null) return;
        var v = t.value === 'all' ? 'all' : Number(t.value), st = el._c4an;
        if (v !== 'all' && !isId(v)) return;
        scanReg = v;
        if (st) { var o7 = {}; Object.keys(st.opts || {}).forEach(function (k) { o7[k] = st.opts[k]; }); o7.reducedMotion = true; render(el, st.model, o7); }
        var ns = typeof el.querySelector === 'function' ? el.querySelector('[data-an-sreg]') : null;
        if (ns && typeof ns.focus === 'function') ns.focus();
    }
    function onClick(el, ev) {
        var t = ev && ev.target;
        if (!t || typeof t.closest !== 'function') return;
        var b = t.closest('[data-an-mode]');
        if (!b) {
            var sb = t.closest('[data-an-stat]');
            if (sb) {
                closePop(false);
                var sv = sb.getAttribute('data-an-stat'), s0 = el._c4an, at = sb.getAttribute('data-an-at');
                if ((sv !== 'med' && sv !== 'day') || sv === stat) return;
                stat = sv;
                if (s0) { var o3 = {}; Object.keys(s0.opts || {}).forEach(function (k) { o3[k] = s0.opts[k]; }); o3.reducedMotion = true; render(el, s0.model, o3); }
                // focus goes back to the pair that was pressed (the top bar's, or that section's)
                var nsb = typeof el.querySelector === 'function' ? el.querySelector('[data-an-stat="' + sv + '"]' + (STAT_SECTIONS.indexOf(at) >= 0 ? '[data-an-at="' + at + '"]' : ':not([data-an-at])')) : null;
                if (nsb && typeof nsb.focus === 'function') nsb.focus();
                return;
            }
            var ps = t.closest('[data-an-psort]');
            if (ps) {
                closePop(false);
                var pk = ps.getAttribute('data-an-psort'), p0 = el._c4an;
                if (PROFIT_COLS.indexOf(pk) < 0) return;
                profitSort = { k: pk, d: profitSort.k === pk ? -profitSort.d : profitFirstDir(pk) };   // the same column again: the other way
                if (p0) { var o5 = {}; Object.keys(p0.opts || {}).forEach(function (k) { o5[k] = p0.opts[k]; }); o5.reducedMotion = true; render(el, p0.model, o5); }
                var nps = typeof el.querySelector === 'function' ? el.querySelector('[data-an-psort="' + pk + '"]') : null;
                if (nps && typeof nps.focus === 'function') nps.focus();
                return;
            }
            var os = t.closest('[data-an-osort]');
            if (os) {
                closePop(false);
                var ok0 = os.getAttribute('data-an-osort'), ob0 = el._c4an;
                if (OBS_COLS.indexOf(ok0) < 0) return;
                obsSort = { k: ok0, d: obsSort.k === ok0 ? -obsSort.d : obsFirstDir(ok0) };   // the same column again: the other way
                if (ob0) { var ob1 = {}; Object.keys(ob0.opts || {}).forEach(function (k) { ob1[k] = ob0.opts[k]; }); ob1.reducedMotion = true; render(el, ob0.model, ob1); }
                var nos = typeof el.querySelector === 'function' ? el.querySelector('[data-an-osort="' + ok0 + '"]') : null;
                if (nos && typeof nos.focus === 'function') nos.focus();
                return;
            }
            var rp = t.closest('[data-an-rper]');
            if (rp) {
                closePop(false);
                var pv0 = rp.getAttribute('data-an-rper'), rp0 = el._c4an;
                if ((pv0 !== 'unit' && pv0 !== 'usd') || pv0 === ratePer || isDay()) return;   // off while the charts show daily totals
                ratePer = pv0;
                if (rp0) { var o8 = {}; Object.keys(rp0.opts || {}).forEach(function (k) { o8[k] = rp0.opts[k]; }); o8.reducedMotion = true; render(el, rp0.model, o8); }
                var nrp = typeof el.querySelector === 'function' ? el.querySelector('[data-an-rper="' + pv0 + '"]') : null;
                if (nrp && typeof nrp.focus === 'function') nrp.focus();
                return;
            }
            var rs = t.closest('[data-an-rsort]');
            if (rs) {
                closePop(false);
                var rv = rs.getAttribute('data-an-rsort'), r0 = el._c4an;
                if ((rv !== 'med' && rv !== 'day') || rv === rateSort) return;
                rateSort = rv;
                if (r0) { var o4 = {}; Object.keys(r0.opts || {}).forEach(function (k) { o4[k] = r0.opts[k]; }); o4.reducedMotion = true; render(el, r0.model, o4); }
                var nrs = typeof el.querySelector === 'function' ? el.querySelector('[data-an-rsort="' + rv + '"]') : null;
                if (nrs && typeof nrs.focus === 'function') nrs.focus();
                return;
            }
            var sp = t.closest('[data-an-spat]');
            if (sp) {
                closePop(false);
                var pv = Number(sp.getAttribute('data-an-spat')), q0 = el._c4an;
                if (!isId(pv) || pv === scanPat) return;
                scanPat = pv;
                if (q0) { var o6 = {}; Object.keys(q0.opts || {}).forEach(function (k) { o6[k] = q0.opts[k]; }); o6.reducedMotion = true; render(el, q0.model, o6); }
                var nsp = typeof el.querySelector === 'function' ? el.querySelector('[data-an-spat="' + pv + '"]') : null;
                if (nsp && typeof nsp.focus === 'function') nsp.focus();
                return;
            }
            var rt = t.closest('[data-an-retry]');
            if (rt) { closePop(false); var rcb = el._c4an && el._c4an.opts ? el._c4an.opts.onRetry : null; if (typeof rcb === 'function') rcb(rt.getAttribute('data-an-retry')); return; }
            var fa = t.closest('[data-an-foldall]');
            if (fa) { closePop(false); var shut = SECTIONS.some(function (s) { return !isFolded(s); }); SECTIONS.forEach(function (s) { setFolded(el, s, shut); }); return; }
            // the header band (and its chevron button) folds its section
            var fb = t.closest('[data-an-fold]');
            if (fb) { closePop(false); var fid = fb.getAttribute('data-an-fold'); setFolded(el, fid, !isFolded(fid)); return; }
            var pk = t.closest('[data-an-pick]');
            if (pk) { doPick(el, pk); return; }
            var mk = t.closest('[data-an-k]');
            if (mk) { togglePin(el, mk, false); return; }
            if (!t.closest('.c4an-pop')) closePop(false);
            return;
        }
        closePop(false);
        var m = b.getAttribute('data-an-mode'), id = b.getAttribute('data-an-card');
        if (m !== 'pct' && m !== 'num') return;
        if (id) { if (SHARE_CARDS.indexOf(id) < 0 && RESEARCH_CARDS.indexOf(id) < 0) return; modes[id] = m; }
        else if (b.getAttribute('data-an-all') != null) setMode(m);
        else return;
        var st = el._c4an;
        if (st) { var o2 = {}; Object.keys(st.opts || {}).forEach(function (k) { o2[k] = st.opts[k]; }); o2.reducedMotion = true; render(el, st.model, o2); }   // no entry fade on a click redraw
        // the buttons were redrawn: give focus back to the same one
        if (typeof el.querySelector === 'function') {
            var sel = '[data-an-mode="' + m + '"]' + (id ? '[data-an-card="' + id + '"]' : '[data-an-all]');
            var nb = el.querySelector(sel);
            if (nb && typeof nb.focus === 'function') nb.focus();
        }
    }

    var api = { version: '1', kfmt: kfmt, setFolded: setFolded, isFolded: isFolded, build: build, render: render, sections: SECTIONS.slice(), setMode: setMode, getMode: getMode, setStat: setStat, getStat: getStat, setRateSort: setRateSort, getRateSort: getRateSort, setRatePer: setRatePer, getRatePer: getRatePer,setProfitSort: setProfitSort, getProfitSort: getProfitSort, setObsSort: setObsSort, getObsSort: getObsSort, msrpIndex: msrpIndex, msrpOf: msrpOf, setScanPick: setScanPick, getScanPick: getScanPick, shareCards: SHARE_CARDS.slice(), card: cardHtml, shortModel: shortModel, close: function () { closePop(false); } };
    if (typeof window === 'undefined' && typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.C4Analytics = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
