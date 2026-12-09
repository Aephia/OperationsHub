// deck-logistics-check.js - Command Deck, Logistics tab: an independent check of the planner (2026-12-08).
//   node Test/deck-logistics-check.js
// Node check (no browser) of window.CommandDeck.Logistics (CommandDeck/deck-logistics-model.js) on the hub's own game
// data. Written by a different author from the planner's: every expected value is re-derived here from se.planets and
// G.systems (own deposit index, own distance, own starbase / tagged rule, own brute-force set cover) and never by
// calling the planner's helpers (candidates, near, cover, score). The first output line is the sha256 of the model
// file; the code under test is run from those same bytes. Each mutant must make at least one check fail.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
global.window = global;
const load = f => require(path.join(ROOT, f));
const D = { buildings: load('Data/buildings-data.js'), ships: load('Data/ships-data.js'), recipes: load('Data/recipes-data.js'), resources: load('Data/resources-data.js'), planets: load('Data/planet-data.js') };
load('ResourcesExplorer/resource-model.js'); load('RecipeExplorer/recipe-model.js'); load('CommandDeck/deck-model.js');
load('Data/stake-chain-data.js'); load('Data/stake-bodies-data.js'); load('Utils/StakeOutput.js');
const MODEL_FILE = path.join(ROOT, 'CommandDeck/deck-logistics-model.js');
const MODEL_BYTES = fs.readFileSync(MODEL_FILE), MODEL_SHA = crypto.createHash('sha256').update(MODEL_BYTES).digest('hex');
const MODEL_SRC = MODEL_BYTES.toString('utf8').replace(/\r\n/g, '\n');   // a CRLF checkout would silence a multi-line mutant target
const CD = window.CommandDeck, slug = CD.slug;

// the game models, built once; only the planner differs between the original and a mutant
const rm = new window.ResourceModel(D.resources.resources, D.recipes.recipes, D.planets, D.buildings.buildings);
const rc = new window.RecipeModel(rm);
const se = new CD.StakeEngine(D.buildings, rm, D.planets);
const em = new CD.Empire(se, rc, D.ships.ships);
const G = new CD.Galaxy(D.planets);
// the planner, from the hashed bytes (or a mutated copy), in its own context
function planner(src) { const box = { window: {} }; vm.runInNewContext(src, box); return new box.window.CommandDeck.Logistics(se, G); }

// ---- this file's own reading of the data (nothing of the planner) ----
const XY = new Map(G.systems.map(s => [s.key, s.xy])), SB = new Map(G.systems.map(s => [s.key, s.sb])), NAME = new Map(G.systems.map(s => [s.key, s.name]));
const DEP = new Map();                                                    // raw id -> bodies with a deposit of it, from se.planets
se.planets.forEach(p => p.deposits.forEach((d, id) => { (DEP.get(id) || DEP.set(id, []).get(id)).push(p); }));
const dist = (a, b) => { const p = XY.get(a), q = XY.get(b); return Math.hypot(p[0] - q[0], p[1] - q[1]); };
const TOL = 1e-9, close = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
const sameSet = (a, b) => { const x = new Set(a), y = new Set(b); return x.size === y.size && a.length === x.size && [...x].every(k => y.has(k)); };
const known = keys => (keys || []).filter(k => XY.has(k));
function myNear(key, origins) {
    if (!origins.length) return { d: 0, ties: [null] };
    let d = Infinity; origins.forEach(o => { d = Math.min(d, dist(key, o)); });
    return { d, ties: origins.filter(o => dist(key, o) <= d + TOL) };
}
// the systems a raw may be mined in under the options, after the tagged rule and the starbase rule
// the stakes rule, read off the engine's kit list here (not the planner's kitFor): a Tier 1 extractor kit for the raw
// that is usable on the body and, with a faction given, carries no faction tag or that faction's
const FAC_TAGS = ['mud', 'oni', 'ustur'], kitTags = b => (b.requiredTags || []).filter(x => FAC_TAGS.includes(x));
const kitsOn = (p, id) => (se.extractors.get(id + '|1') || []).filter(b => se.usable(b, p, 1));
const stakeOk = (p, id, faction) => p.cat !== 3 && p.stakeable === true && kitsOn(p, id).some(b => !faction || !kitTags(b).length || kitTags(b).includes(faction));
function myCands(id, o) {
    const tag = new Set(known(o.tagged)), origins = known(o.origins), by = new Map();
    (DEP.get(id) || []).forEach(p => {
        if (!XY.has(p.sysKey)) return;
        if (o.method === 'stakes' && !stakeOk(p, id, o.faction)) return;
        const isTag = tag.has(p.sysKey);
        if (!isTag && o.allow && !o.allow(p)) return;
        const r = p.deposits.get(id).richness, e = by.get(p.sysKey) || by.set(p.sysKey, { key: p.sysKey, rich: -Infinity, tagged: isTag, sb: SB.get(p.sysKey) }).get(p.sysKey);
        if (r > e.rich) e.rich = r;
    });
    let list = Array.from(by.values()), noBase = false, pinned = false;
    const t = list.filter(c => c.tagged);
    if (t.length) { list = t; pinned = true; }
    else { const b = list.filter(c => c.sb > 0); if (b.length) list = b; else noBase = list.length > 0; }
    list.forEach(c => { c.d = myNear(c.key, origins).d; });
    return { list, noBase, pinned };
}
// the least number of systems (1..3) whose raws together make `full`, and the least distance sum among sets of that
// size. Every subset is tried. dedupe: systems with the same raw set are first reduced to the nearest one (two systems
// with the same set are never both in a smallest cover, so the answer is the same; the base run proves it on real bills)
function bruteCover(list, full, dedupe) {
    let items = list;
    if (dedupe) { const m = new Map(); list.forEach(s => { if (!m.has(s.mask) || s.d < m.get(s.mask)) m.set(s.mask, s.d); }); items = Array.from(m, ([mask, d]) => ({ mask, d })); }
    const n = items.length, M = new Int32Array(n), Dd = new Float64Array(n); items.forEach((s, i) => { M[i] = s.mask; Dd[i] = s.d; });
    let best = Infinity;
    for (let i = 0; i < n; i++) if (M[i] === full && Dd[i] < best) best = Dd[i];
    if (best < Infinity) return { size: 1, dist: best };
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if ((M[i] | M[j]) === full && Dd[i] + Dd[j] < best) best = Dd[i] + Dd[j];
    if (best < Infinity) return { size: 2, dist: best };
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const mij = M[i] | M[j], dij = Dd[i] + Dd[j]; for (let k = j + 1; k < n; k++) if ((mij | M[k]) === full && dij + Dd[k] < best) best = dij + Dd[k]; }
    if (best < Infinity) return { size: 3, dist: best };
    return null;
}
// the same minimum by another road, for bills too large for the subsets: a table over every set of raws, each entry the
// least (count, distance sum) that covers that set; the lowest raw still open is always the one covered next
function tableCover(list, full) {
    const m = new Map(); list.forEach(s => { if (!m.has(s.mask) || s.d < m.get(s.mask)) m.set(s.mask, s.d); });
    const items = Array.from(m, ([mask, d]) => ({ mask, d })), size = full + 1, cnt = new Uint8Array(size).fill(255), dd = new Float64Array(size).fill(Infinity);
    const byBit = []; for (let b = 0; b < 30 && (1 << b) <= full; b++) byBit.push(items.filter(s => s.mask & (1 << b)));
    cnt[0] = 0; dd[0] = 0;
    for (let s = 0; s < full; s++) {
        if (cnt[s] === 255) continue;
        let b = 0; while (s & (1 << b)) b++;
        const c = cnt[s] + 1, d0 = dd[s], opts = byBit[b];
        for (let i = 0; i < opts.length; i++) { const n = s | opts[i].mask, d = d0 + opts[i].d; if (c < cnt[n] || (c === cnt[n] && d < dd[n])) { cnt[n] = c; dd[n] = d; } }
    }
    return cnt[full] === 255 ? null : { size: cnt[full], dist: dd[full] };
}
function coverInput(rows) {                                               // rows: [{ c: myCands }] -> the systems with a bit per raw
    const by = new Map();
    rows.forEach((x, i) => x.c.list.forEach(c => { const e = by.get(c.key) || by.set(c.key, { key: c.key, mask: 0, d: c.d }).get(c.key); e.mask |= 1 << i; }));
    return { list: Array.from(by.values()), full: (1 << rows.length) - 1 };
}
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---- the bills: real recipes, expanded to their raw leaves ----
function billOf(name) {
    const rec = rc.recipes.find(r => r.outputName === name); if (!rec) return null;
    const x = em.expand([{ id: rec.outputId, qty: 1 }], new Set()), raws = [];
    x.leaves.forEach((need, nm) => { const r = rm.byName.get(nm); if (r && r.category === 'raw') raws.push({ name: nm, id: slug(nm), need }); });
    return raws;
}
const BILL_NAMES = ['Power Regulation Module', 'Abyssal Matrix', 'Aerogel', 'Actuator Lubricant T2', 'Abyssal Energy Core', 'Adrenoline Processor', 'Absorption Matrix', 'Advanced Defense Core', 'Advanced Control Matrix', 'Advanced Defense Matrix', 'Calico Medrone'];
const ALL_RAWS = rm.list.filter(r => r.category === 'raw').map(r => ({ name: r.name, id: slug(r.name), need: 1 })).sort((a, b) => (a.id < b.id ? -1 : 1));
const FACTIONS = ['mud', 'oni', 'ustur'];
const zoneAllow = f => p => !(p.zone.risk === 'low' && p.zone.faction !== f);   // a rival's low-risk zone is refused

const NAMES = {
    byShip: '[8] byShip: under stakes a raw no stake can mine sits at one of my ship locations (plan A: the nearest), marked byShip',
    byShipSame: '[8] byShip: a raw a stake can mine is not marked, and plans A and B place it exactly as without the option',
    byShipOff: '[8] byShip: without the option such a raw is missing; with it, a raw with no ship location either is still missing',
    byShipCtl: '[8] control: Zinc Ore has no stake location and has ship locations, for every faction',
    bills: '[0] the bills are real: every named recipe found, Power Regulation Module, a bill of 20+ raws, a single-raw bill, 8 or more in all',
    depo: '[0] every raw of every bill has a deposit somewhere in se.planets (the slug join works)',
    missing: '[1] missing = exactly the raws with no candidate, and none of them is in a plan',
    missCtl: '[1] control: a raw that exists nowhere is reported missing, and so is a ships-only raw under stakes',
    nodup: '[1] no raw is listed twice in a plan',
    all: '[1] every raw with a candidate is in each plan exactly once',
    carries: '[1] every placed raw names a body of that base that really carries it, at the listed richness',
    cand: '[1] every placed raw sits in a system my own rules allow, at that system\'s richest allowed body',
    A: '[1] plan A: every raw at its minimum-distance candidate (a tie: the richer)',
    B: '[1] plan B: every raw at its maximum-richness candidate (a tie: the nearer)',
    totals: '[1] plan.count / dist / far / rich are the totals of the bases with raws',
    sorted: '[1] bases are listed nearest first; a base without raws is always a tagged one',
    Ccount: '[2] plan C uses no more bases than plan A or plan B',
    Cnear: '[2] plan C: every raw sits at the nearest chosen base that carries it',
    Cbrute: '[2] plan C on small bills (6 raws or fewer): count and distance sum equal my brute-force minimum over all subsets of 1..3 systems',
    Cinst: '[2] instrument: the brute force with same-set systems reduced equals the brute force over every system',
    Crand: '[2] plan C on seeded random small bills from any origin: count and distance sum equal my brute-force minimum',
    Ctable: '[2] plan C on larger bills (7 to 20 raws): count and distance sum equal my own exact minimum (a table over every set of raws)',
    CtableInst: '[2] instrument: on small bills that table gives the same minimum as the brute force over subsets',
    Cproven: '[2] plan C reports proven: true on every named real bill (up to 34 raws)',
    dist: '[3] a base\'s distance is the least over the origins, and the row names that origin',
    multi: '[3] with three origins the plans name more than one of them; an unknown origin key is dropped',
    noOrigin: '[3] with no origin every distance is 0 and no origin is named',
    tagCtl: '[4] control: the tagged system is in a rival low-risk zone, allow() refuses its bodies, and no plan uses it untagged',
    tagAll: '[4] a raw a tagged system carries is mined at a tagged system in all three plans',
    tagPinned: '[4] every raw my rules pin to a tagged system sits at a tagged base',
    tagEmpty: '[4] a tagged base with nothing of the bill is listed with raws: [] and is not counted',
    tagFlags: '[4] every tagged system is listed and flagged, and nothing else is flagged',
    tagSb: '[4] a tagged system without a starbase still takes its raws (tagging skips the starbase rule)',
    tagStake: '[4] under stakes a tagged system takes only what a stake can extract there (a belt-only raw goes elsewhere)',
    tagC: '[4] plan C with tagged bases: the untagged bases are my brute-force minimum for the raws left',
    allowBody: '[5] every chosen body of an untagged base passes allow()',
    zone: '[5] with the systems the free plan chose refused by allow(), no plan places a raw in them',
    stakeBody: '[5] stakes: every chosen body is stakeable, takes a Tier 1 extractor for the raw and is never a belt',
    beltCtl: '[5] control: ships plans do choose belts, and the belt flag equals body.cat === 3',
    sbRule: '[6] starbase rule: with a starbase candidate the base has a starbase and noBase is false; with none noBase is true',
    noBase: '[6] allow() that leaves only tier-0 systems: every raw is placed at a tier-0 system with noBase: true',
    mixed: '[6] a bill with both kinds of raw carries both flags, each on the right raw',
    score: '[7] score(): mean, reach and far equal my brute force for 5 systems',
    scoreTag: '[7] score() ignores tagged and origins in the options',
    facCtl: '[8] control: the data has Tier 1 kits locked to a faction, and o.faction narrows some raw\'s stake candidates (and empties some)',
    facKit: '[8] stakes with o.faction: every chosen body takes a Tier 1 kit that is usable there and open to that faction',
    facC: '[8] stakes with o.faction: plan C on bills of 6 raws or fewer equals my brute-force minimum',
    facMiss: '[8] stakes with o.faction: a raw whose only kits belong to another faction is missing, and placed for the faction that owns the kit',
    facShips: '[8] ships ignore o.faction: the same three plans with and without it',
    facScore: '[8] score() with stakes and o.faction equals my brute force',
    scoreSb: '[7] score() applies the starbase rule (control: the mean differs from the mean over every system for some bill)'
};

function run(L, quiet) {
    const T = new Map(), notes = [];
    const t = (name, ok, detail) => { let e = T.get(name); if (!e) T.set(name, e = { n: 0, bad: [] }); e.n++; if (!ok && e.bad.length < 50) e.bad.push(typeof detail === 'function' ? detail() : (detail || '')); else if (!ok) e.bad.push(''); };
    const safe = (name, fn) => { try { fn(); } catch (e) { t(name + ' (threw)', false, String(e && e.stack || e).slice(0, 400)); } };
    const css = {}; FACTIONS.forEach(f => { css[f] = G.css(f).key; });
    let beltSeen = 0, unproven = 0, plansRun = 0;

    // everything that must hold for ANY plan() call
    function verify(label, raws, o, res, opts) {
        plansRun++;
        const origins = known(o.origins), tagSet = new Set(known(o.tagged));
        const mine = raws.map(r => ({ r, c: myCands(r.id, o) })), byId = new Map(mine.map(x => [x.r.id, x]));
        const expPlaced = mine.filter(x => x.c.list.length).map(x => x.r.id), expMiss = mine.filter(x => !x.c.list.length).map(x => x.r.id);
        const inPlans = new Set(); 'ABC'.split('').forEach(k => res.plans[k].bases.forEach(b => b.raws.forEach(r => inPlans.add(r.id))));
        t(NAMES.missing, sameSet(res.missing.map(r => r.id), expMiss) && expMiss.every(id => !inPlans.has(id)), () => label + ': got [' + res.missing.map(r => r.id) + '] expected [' + expMiss + ']');
        'ABC'.split('').forEach(k => {
            const p = res.plans[k], placed = []; p.bases.forEach(b => b.raws.forEach(r => placed.push({ b, r })));
            const ids = placed.map(x => x.r.id), used = p.bases.filter(b => b.raws.length), usedKeys = new Set(used.map(b => b.sysKey)), lab = label + ' plan ' + k;
            t(NAMES.nodup, new Set(ids).size === ids.length, () => lab + ': ' + ids.filter((x, i) => ids.indexOf(x) !== i).join(','));
            t(NAMES.all, new Set(ids).size === expPlaced.length && expPlaced.every(id => ids.includes(id)), () => lab + ': placed ' + ids.length + ' expected ' + expPlaced.length);
            const sum = used.reduce((a, b) => a + b.d, 0), far = used.reduce((a, b) => Math.max(a, b.d), 0), rich = placed.length ? placed.reduce((a, x) => a + x.r.richness, 0) / placed.length : 0;
            t(NAMES.totals, p.count === used.length && close(p.dist, sum) && close(p.far, far) && close(p.rich, rich), () => lab + ': count ' + p.count + '/' + used.length + ' dist ' + p.dist + '/' + sum + ' far ' + p.far + '/' + far + ' rich ' + p.rich + '/' + rich);
            t(NAMES.sorted, p.bases.every((b, i) => !i || b.d >= p.bases[i - 1].d - TOL) && p.bases.every(b => b.raws.length || tagSet.has(b.sysKey)), lab);
            if (tagSet.size) t(NAMES.tagFlags, [...tagSet].every(x => p.bases.some(b => b.sysKey === x && b.tagged === true)) && p.bases.every(b => b.tagged === tagSet.has(b.sysKey)) && new Set(p.bases.map(b => b.sysKey)).size === p.bases.length, lab);
            p.bases.forEach(b => {
                const nn = XY.has(b.sysKey) ? myNear(b.sysKey, origins) : null;
                t(NAMES.dist, !!nn && close(b.d, nn.d) && nn.ties.includes(b.origin) && b.sb === SB.get(b.sysKey) && b.name === NAME.get(b.sysKey), () => lab + ' ' + b.name + ': d ' + b.d + ' origin ' + b.origin + ' expected ' + (nn && nn.d) + ' ' + (nn && nn.ties));
            });
            placed.forEach(({ b, r }) => {
                const m = byId.get(r.id), who = () => lab + ' ' + r.name + ' at ' + b.name;
                const bodyOk = !!r.body && r.body.sysKey === b.sysKey && r.body.deposits.has(r.id) && r.body.deposits.get(r.id).richness === r.richness;
                t(NAMES.carries, bodyOk, who); if (!bodyOk || !m) return;
                const c = m.c.list.find(x => x.key === b.sysKey);
                t(NAMES.cand, !!c && c.rich === r.richness, () => who() + ': ' + (c ? 'richness ' + r.richness + ' but the richest allowed body there has ' + c.rich : 'not a system my rules allow (sb ' + b.sb + ', tagged ' + b.tagged + ')'));
                t(NAMES.allowBody, tagSet.has(b.sysKey) || !o.allow || !!o.allow(r.body), who);
                if (o.method === 'stakes') t(NAMES.stakeBody, r.body.cat !== 3 && r.body.stakeable === true && !!se.extractorFor(r.body, r.id, 1) && stakeOk(r.body, r.id, o.faction) && r.belt === false, who);
                else { if (r.body.cat === 3) beltSeen++; t(NAMES.beltCtl, r.belt === (r.body.cat === 3), who); }
                t(NAMES.sbRule, r.noBase === m.c.noBase && (tagSet.has(b.sysKey) || (m.c.noBase ? b.sb === 0 : b.sb > 0)), () => who() + ': noBase ' + r.noBase + ' expected ' + m.c.noBase + ', sb ' + b.sb);
                if (m.c.pinned) t(NAMES.tagPinned, tagSet.has(b.sysKey) && b.tagged === true, who);
                if (!c) return;
                if (k === 'A') { const min = Math.min(...m.c.list.map(x => x.d)), top = Math.max(...m.c.list.filter(x => x.d <= min + TOL).map(x => x.rich)); t(NAMES.A, c.d <= min + TOL && c.rich === top, () => who() + ': d ' + c.d + ' rich ' + c.rich + ', the nearest is ' + min + ' rich ' + top); }
                if (k === 'B') { const top = Math.max(...m.c.list.map(x => x.rich)), min = Math.min(...m.c.list.filter(x => x.rich === top).map(x => x.d)); t(NAMES.B, c.rich === top && c.d <= min + TOL, () => who() + ': rich ' + c.rich + ' d ' + c.d + ', the richest is ' + top + ' at ' + min); }
                if (k === 'C') t(NAMES.Cnear, m.c.list.filter(x => usedKeys.has(x.key)).every(x => c.d <= x.d + TOL), who);
            });
        });
        const P = res.plans;
        t(NAMES.Ccount, P.C.count <= P.A.count && P.C.count <= P.B.count, () => label + ': C ' + P.C.count + ' A ' + P.A.count + ' B ' + P.B.count);
        if (P.C.proven !== true) { if (opts !== 'note') unproven++; notes.push('plan C NOT proven (the search hit its node budget): ' + label); }
        return mine;
    }
    // plan C against the brute force: the untagged bases against the raws no tagged system takes
    function checkC(name, label, mine, res, full) {
        const free = mine.filter(x => x.c.list.length && !x.c.pinned); if (!free.length) return false;
        const own = res.plans.C.bases.filter(b => b.raws.length && !b.tagged), n = own.length, d = own.reduce((a, b) => a + b.d, 0);
        if (free.length > 6) {
            if (free.length > (quiet ? 13 : 20)) return false;                 // the 20-raw table (a million entries) only on the original
            const big = coverInput(free), tb = tableCover(big.list, big.full);
            t(NAMES.Ctable, !!tb && n === tb.size && close(d, tb.dist), () => label + ': plan C ' + n + ' bases, distance ' + d + '; exact minimum ' + (tb && tb.size) + ' bases, distance ' + (tb && tb.dist));
            return false;
        }
        const inp = coverInput(free), bf = bruteCover(inp.list, inp.full, true);
        { const tb = tableCover(inp.list, inp.full); t(NAMES.CtableInst, !!tb && (bf ? tb.size === bf.size && close(tb.dist, bf.dist) : tb.size >= 4), label); }
        if (!bf) { t(name, n >= 4, () => label + ': no cover of 3 systems or fewer exists, plan C says ' + n); return true; }
        t(name, n === bf.size && close(d, bf.dist), () => label + ': plan C ' + n + ' bases, distance ' + d + '; brute force ' + bf.size + ' bases, distance ' + bf.dist);
        if (full) { const all = bruteCover(inp.list, inp.full, false); t(NAMES.Cinst, !!all && all.size === bf.size && all.dist === bf.dist, label); }
        return true;
    }

    const bills = [];
    safe('[0] bills', () => {
        BILL_NAMES.forEach(n => { const raws = billOf(n); t(NAMES.bills, !!raws && raws.length > 0, n + ' not found or without raws'); if (raws && raws.length) bills.push({ name: n, raws }); });
        t(NAMES.bills, bills.length >= 8 && bills.some(b => b.name === 'Power Regulation Module') && bills.some(b => b.raws.length >= 20) && bills.some(b => b.raws.length === 1) && bills.filter(b => b.raws.length <= 6).length >= 3, bills.map(b => b.name + ' ' + b.raws.length).join(', '));
        bills.forEach(b => b.raws.forEach(r => t(NAMES.depo, (DEP.get(r.id) || []).length > 0, b.name + ': ' + r.name)));
        if (!quiet) console.log('  bills: ' + bills.map(b => b.name + ' (' + b.raws.length + ')').join(', '));
    });

    safe('[1][2] bills x factions x methods', () => {
        let small = 0, slow = { ms: -1, label: '' };
        bills.forEach(b => FACTIONS.forEach(f => ['ships', 'stakes'].forEach(method => {
            const o = { method, origins: [css[f]], tagged: [], allow: zoneAllow(f) }, label = b.name + ' / ' + f + ' / ' + method;
            const t0 = Date.now(), res = L.plan(b.raws, o), ms = Date.now() - t0, mine = verify(label, b.raws, o, res);
            if (ms > slow.ms) slow = { ms, label };
            if (checkC(NAMES.Cbrute, label, mine, res, !quiet)) small++;
        })));
        notes.push('slowest plan() among the named bills: ' + slow.ms + ' ms (' + slow.label + ')');
        // no zone filter at all, and the whole raw list as one bill
        bills.forEach(b => { const o = { method: 'ships', origins: [css.ustur] }, res = L.plan(b.raws, o), mine = verify(b.name + ' / ustur / ships / no filter', b.raws, o, res); checkC(NAMES.Cbrute, b.name + ' / no filter', mine, res, false); });
        // beyond any named bill, on the original only (seconds each): every raw at once, and the largest real bill
        if (!quiet) {
            let top = null; const seen = new Set();
            rc.recipes.forEach(r => { if (seen.has(r.outputId) || /CLASS8/.test(r.outputName)) return; seen.add(r.outputId); let n = 0; try { em.expand([{ id: r.outputId, qty: 1 }], new Set()).leaves.forEach((need, nm) => { const q = rm.byName.get(nm); if (q && q.category === 'raw') n++; }); } catch (e) { return; } if (!top || n > top.n) top = { n, name: r.outputName }; });
            const raws = billOf(top.name);
            FACTIONS.forEach(f => ['ships', 'stakes'].forEach(method => { const o = { method, origins: [css[f]], allow: zoneAllow(f) }, t0 = Date.now(), res = L.plan(raws, o), ms = Date.now() - t0; verify('largest real bill ' + top.name + ' (' + raws.length + ' raws) / ' + f + ' / ' + method, raws, o, res, 'note'); notes.push('largest real bill (class 8 left out) ' + top.name + ' (' + raws.length + ' raws) / ' + f + ' / ' + method + ': A ' + res.plans.A.count + ' B ' + res.plans.B.count + ' C ' + res.plans.C.count + ' bases, proven ' + res.plans.C.proven + ', ' + ms + ' ms'); }));
        }
        if (!quiet) ['ships', 'stakes'].forEach(method => { const o = { method, origins: [css.mud], allow: zoneAllow('mud') }; const t0 = Date.now(), res = L.plan(ALL_RAWS, o); verify('all ' + ALL_RAWS.length + ' raws / mud / ' + method, ALL_RAWS, o, res, 'note'); notes.push('all ' + ALL_RAWS.length + ' raws / mud / ' + method + ': A ' + res.plans.A.count + ' B ' + res.plans.B.count + ' C ' + res.plans.C.count + ' bases, proven ' + res.plans.C.proven + ', missing ' + res.missing.length + ', ' + (Date.now() - t0) + ' ms'); });
        // missing: a raw that is nowhere, and a raw only ships can mine under stakes
        const ghost = { name: 'No Such Raw', id: 'no-such-raw', need: 1 }, three = ALL_RAWS.slice(0, 3);
        const o1 = { method: 'ships', origins: [css.oni] }, r1 = L.plan(three.concat([ghost]), o1); verify('ghost raw', three.concat([ghost]), o1, r1);
        t(NAMES.missCtl, r1.missing.length === 1 && r1.missing[0].id === 'no-such-raw', 'missing: ' + r1.missing.map(r => r.id));
        const shipsOnly = ALL_RAWS.filter(r => !DEP.get(r.id).some(p => p.cat !== 3 && p.stakeable && se.extractorFor(p, r.id, 1)));
        if (shipsOnly.length) { const o2 = { method: 'stakes', origins: [css.oni] }, bill = three.concat(shipsOnly.slice(0, 2)), r2 = L.plan(bill, o2); verify('ships-only raws under stakes', bill, o2, r2); t(NAMES.missCtl, shipsOnly.slice(0, 2).every(r => r2.missing.some(m => m.id === r.id)), 'missing: ' + r2.missing.map(r => r.id)); notes.push(shipsOnly.length + ' of ' + ALL_RAWS.length + ' raws have no stake candidate anywhere (ships only)'); }
        else notes.push('no ships-only raw in the data: the stakes half of the missing control did not run');
        if (!small) t(NAMES.Cbrute, false, 'no small bill reached the brute force');
    });

    safe('[2] random small bills', () => {
        const R = rng(20261208); let done = 0;
        for (let i = 0; i < 240; i++) {
            const n = 2 + Math.floor(R() * 5), pool = ALL_RAWS.slice(), raws = [];
            for (let j = 0; j < n; j++) raws.push(pool.splice(Math.floor(R() * pool.length), 1)[0]);
            const origin = G.systems[Math.floor(R() * G.systems.length)].key, method = i % 3 === 2 ? 'stakes' : 'ships';
            const o = { method, origins: [origin] }; if (i % 4 === 1) o.allow = zoneAllow(FACTIONS[i % 3]);
            const label = 'random #' + i + ' [' + raws.map(r => r.id).join(', ') + '] from ' + NAME.get(origin) + ' / ' + method + (o.allow ? ' / ' + FACTIONS[i % 3] + ' zones' : '');
            const res = L.plan(raws, o), mine = verify(label, raws, o, res);
            if (checkC(NAMES.Crand, label, mine, res, false)) done++;
        }
        notes.push('random small bills checked against the brute force: ' + done);
    });

    safe('[3] origins', () => {
        const all3 = FACTIONS.map(f => css[f]); let named = new Set();
        bills.forEach(b => ['ships', 'stakes'].forEach(method => {
            const o = { method, origins: all3.concat(['no-such-system']) }, res = L.plan(b.raws, o); verify(b.name + ' / three origins / ' + method, b.raws, o, res);
            'ABC'.split('').forEach(k => res.plans[k].bases.forEach(b2 => named.add(b2.origin)));
            t(NAMES.multi, sameSet(res.origins, all3), 'result.origins: ' + res.origins);
        }));
        t(NAMES.multi, named.size >= 2 && [...named].every(k => all3.includes(k)), 'origins named: ' + [...named].join(', '));
        const far = G.systems[0].key, o = { method: 'ships', origins: [far, G.systems[G.systems.length - 1].key, css.oni, G.systems[Math.floor(G.systems.length / 2)].key] };
        bills.slice(0, 4).forEach(b => verify(b.name + ' / four mixed origins', b.raws, o, L.plan(b.raws, o)));
        const o0 = { method: 'ships', origins: [] }, r0 = L.plan(bills[0].raws, o0); verify(bills[0].name + ' / no origin', bills[0].raws, o0, r0);
        t(NAMES.noOrigin, 'ABC'.split('').every(k => r0.plans[k].bases.length > 0 && r0.plans[k].bases.every(b => b.d === 0 && b.origin == null) && r0.plans[k].dist === 0), 'plan A dist ' + r0.plans.A.dist);
    });

    safe('[4] tagged', () => {
        let ran = 0, sb0 = 0, stakeCase = 0, cCase = 0;
        bills.forEach(b => FACTIONS.forEach(f => ['ships', 'stakes'].forEach(method => {
            const allow = zoneAllow(f), ids = b.raws.map(r => r.id), label = b.name + ' / ' + f + ' / ' + method + ' / tagged';
            const carriesAt = (key, id) => (DEP.get(id) || []).some(p => p.sysKey === key && (method !== 'stakes' || (p.cat !== 3 && p.stakeable && se.extractorFor(p, id, 1))));
            // rival low-risk systems, by their own bodies' zone
            const rival = new Map(); se.planets.forEach(p => { if (p.zone.risk === 'low' && p.zone.faction !== f) rival.set(p.sysKey, (rival.get(p.sysKey) || []).concat([p])); });
            const withRaw = [...rival.keys()].filter(key => ids.some(id => carriesAt(key, id))).sort((x, y) => (SB.get(x) - SB.get(y)) || (x < y ? -1 : 1));
            const T1 = withRaw[0], T2 = [...rival.keys()].sort().find(key => !ids.some(id => (DEP.get(id) || []).some(p => p.sysKey === key)));
            if (!T1 || !T2) return;
            const t1raws = ids.filter(id => carriesAt(T1, id));
            const T3 = G.systems.map(s => s.key).find(key => key !== T1 && key !== T2 && carriesAt(key, t1raws[0]));
            // control: untagged, allow() keeps every plan out of T1
            const oFree = { method, origins: [css[f]], tagged: [], allow }, free = L.plan(b.raws, oFree);
            t(NAMES.tagCtl, rival.get(T1).every(p => allow(p) === false) && 'ABC'.split('').every(k => !free.plans[k].bases.some(x => x.sysKey === T1 || x.sysKey === T2)), label);
            const tagged = [T1, T2].concat(T3 ? [T3] : []), o = { method, origins: [css[f]], tagged, allow }, res = L.plan(b.raws, o), mine = verify(label, b.raws, o, res);
            ran++;
            const tagRaws = ids.filter(id => tagged.some(key => carriesAt(key, id)));
            'ABC'.split('').forEach(k => {
                const p = res.plans[k], at = id => p.bases.find(x => x.raws.some(r => r.id === id));
                t(NAMES.tagAll, tagRaws.length > 0 && tagRaws.every(id => { const x = at(id); return !!x && x.tagged === true && tagged.includes(x.sysKey) && carriesAt(x.sysKey, id); }), () => label + ' plan ' + k + ': ' + tagRaws.filter(id => { const x = at(id); return !x || !x.tagged; }).join(', ') + ' not at a tagged base');
                const e = p.bases.find(x => x.sysKey === T2);
                t(NAMES.tagEmpty, !!e && e.tagged === true && Array.isArray(e.raws) && e.raws.length === 0 && p.count === p.bases.filter(x => x.raws.length).length && p.count < p.bases.length, label + ' plan ' + k);
                // T1 has the raws no other tagged system carries
                const only = t1raws.filter(id => !(T3 && carriesAt(T3, id)));
                if (only.length && SB.get(T1) === 0) { sb0++; t(NAMES.tagSb, only.every(id => { const x = at(id); return !!x && x.sysKey === T1; }), label + ' plan ' + k + ' (' + NAME.get(T1) + ' has no starbase)'); }
            });
            if (method === 'stakes') {
                // a raw the tagged systems hold on a belt only: not pinned, so it must sit at a base that is not tagged
                const beltOnly = ids.filter(id => tagged.some(key => (DEP.get(id) || []).some(p => p.sysKey === key)) && !tagged.some(key => carriesAt(key, id)));
                beltOnly.forEach(id => { stakeCase++; 'ABC'.split('').forEach(k => { const x = res.plans[k].bases.find(y => y.raws.some(r => r.id === id)); t(NAMES.tagStake, !x || x.tagged === false, label + ' plan ' + k + ': ' + id); }); });
            }
            if (checkC(NAMES.tagC, label, mine, res, false)) cCase++;
        })));
        // a second engineered stakes case: tag a system that holds a bill raw on a belt only
        bills.forEach(b => { const ids = b.raws.map(r => r.id);
            const hit = G.systems.map(s => s.key).find(key => ids.some(id => { const here = (DEP.get(id) || []).filter(p => p.sysKey === key); return here.length && here.every(p => p.cat === 3); }));
            if (!hit) return;
            const o = { method: 'stakes', origins: [css.mud], tagged: [hit] }, res = L.plan(b.raws, o); verify(b.name + ' / stakes / belt-only tagged ' + NAME.get(hit), b.raws, o, res);
            ids.filter(id => { const here = (DEP.get(id) || []).filter(p => p.sysKey === hit); return here.length && here.every(p => p.cat === 3); }).forEach(id => { stakeCase++; 'ABC'.split('').forEach(k => { const x = res.plans[k].bases.find(y => y.raws.some(r => r.id === id)); t(NAMES.tagStake, !x || x.sysKey !== hit, b.name + ' plan ' + k + ': ' + id + ' at the belt of ' + NAME.get(hit)); }); });
        });
        notes.push('tagged scenarios: ' + ran + ', of them with a tier-0 tagged system taking raws (plan rows): ' + sb0 + ', belt-only raws at a tagged system under stakes: ' + stakeCase + ', plan C brute-force cases: ' + cCase);
    });

    safe('[5] zone filter', () => {
        bills.forEach(b => ['ships', 'stakes'].forEach(method => {
            const o = { method, origins: [css.oni] }, free = L.plan(b.raws, o), used = new Set();
            'ABC'.split('').forEach(k => free.plans[k].bases.forEach(x => { if (x.raws.length) used.add(x.sysKey); }));
            if (!used.size) return;
            const o2 = { method, origins: [css.oni], allow: p => !used.has(p.sysKey) }, res = L.plan(b.raws, o2), label = b.name + ' / ' + method + ' / ' + used.size + ' systems refused';
            verify(label, b.raws, o2, res);
            'ABC'.split('').forEach(k => t(NAMES.zone, res.plans[k].bases.every(x => !used.has(x.sysKey)), () => label + ' plan ' + k + ': ' + res.plans[k].bases.filter(x => used.has(x.sysKey)).map(x => x.name).join(', ')));
        }));
    });

    safe('[6] starbase rule', () => {
        const tier0 = p => SB.get(p.sysKey) === 0;
        bills.forEach(b => ['ships', 'stakes'].forEach(method => {
            const o = { method, origins: [css.ustur], allow: tier0 }, res = L.plan(b.raws, o), label = b.name + ' / ' + method + ' / tier-0 systems only'; verify(label, b.raws, o, res);
            'ABC'.split('').forEach(k => res.plans[k].bases.forEach(x => x.raws.forEach(r => t(NAMES.noBase, r.noBase === true && x.sb === 0, label + ' plan ' + k + ': ' + r.name + ' at ' + x.name))));
            // mixed: the first raw keeps its starbase systems, the others keep tier-0 systems (and any body that also holds the first raw)
            const first = b.raws[0].id, o2 = { method, origins: [css.ustur], allow: p => tier0(p) || p.deposits.has(first) }, res2 = L.plan(b.raws, o2), mine = verify(b.name + ' / ' + method + ' / mixed starbase', b.raws, o2, res2);
            const exp = new Map(mine.filter(x => x.c.list.length).map(x => [x.r.id, x.c.noBase])), flags = new Set(exp.values());
            if (flags.size === 2) 'ABC'.split('').forEach(k => t(NAMES.mixed, res2.plans[k].bases.every(x => x.raws.every(r => r.noBase === exp.get(r.id) && (x.sb > 0) === !r.noBase)), b.name + ' / ' + method + ' plan ' + k));
        }));
        const never = ALL_RAWS.filter(r => !(DEP.get(r.id) || []).some(p => SB.get(p.sysKey) > 0));
        notes.push('raws with no starbase system anywhere in the data (noBase with no filter): ' + (never.length ? never.map(r => r.name).join(', ') : 'none - noBase is only reachable through allow()'));
    });

    safe('[7] score', () => {
        const others = G.systems.filter(s => s.sb !== 6), keys = FACTIONS.map(f => css[f]).concat([others[0].key, others[others.length - 1].key]); let differs = 0;
        t(NAMES.score, new Set(keys).size === 5, 'the five systems are not distinct');
        bills.concat([{ name: 'all raws', raws: ALL_RAWS }]).forEach(b => ['ships', 'stakes'].forEach(method => [null, zoneAllow('oni'), p => SB.get(p.sysKey) === 0].forEach((allow, ai) => {
            const o = { method }; if (allow) o.allow = allow;
            const got = L.score(b.raws, keys.concat(['no-such-system']), o), label = b.name + ' / ' + method + ' / allow ' + ai;
            const lists = b.raws.map(r => myCands(r.id, { method, allow }).list).filter(l => l.length);
            const every = b.raws.map(r => (DEP.get(r.id) || []).filter(p => (method !== 'stakes' || (p.cat !== 3 && p.stakeable && se.extractorFor(p, r.id, 1))) && (!allow || allow(p)))).filter(l => l.length);
            keys.forEach(k => {
                const ds = lists.map(l => Math.min(...l.map(c => dist(c.key, k)))), mean = ds.length ? ds.reduce((a, x) => a + x, 0) / ds.length : 0, far = ds.reduce((a, x) => Math.max(a, x), 0), g = got.get(k);
                t(NAMES.score, !!g && close(g.mean, mean) && g.reach === ds.length && close(g.far, far) && got.size === keys.length && !got.has('no-such-system'), () => label + ' ' + NAME.get(k) + ': mean ' + (g && g.mean) + ' expected ' + mean + ', reach ' + (g && g.reach) + '/' + ds.length + ', far ' + (g && g.far) + '/' + far);
                const dsAll = every.map(l => Math.min(...l.map(p => dist(p.sysKey, k)))), meanAll = dsAll.length ? dsAll.reduce((a, x) => a + x, 0) / dsAll.length : 0;
                if (Math.abs(meanAll - mean) > 1e-6) differs++;
            });
            const g2 = L.score(b.raws, keys, Object.assign({}, o, { tagged: [keys[3]], origins: [keys[4]] }));
            t(NAMES.scoreTag, keys.every(k => g2.get(k) && got.get(k) && g2.get(k).mean === got.get(k).mean), label);
        })));
        t(NAMES.scoreSb, differs > 0, 'the starbase rule never changed a mean: the score check cannot see it');
    });

    safe('[8] faction kits', () => {
        // raws with a Tier 1 kit that carries a faction tag, straight from the engine's kit list
        const locked = ALL_RAWS.filter(r => (se.extractors.get(r.id + '|1') || []).some(b => kitTags(b).length));
        const lockBill = { name: 'raws with a faction-locked kit (' + Math.min(12, locked.length) + ' of ' + locked.length + ')', raws: locked.slice(0, 12) };
        const shape = res => 'ABC'.split('').map(k => res.plans[k].bases.map(b => b.sysKey + ':' + b.raws.map(r => r.id + '@' + r.body.key).join(',')).join('|')).join(' / ') + ' / missing ' + res.missing.map(r => r.id).join(',');
        const keys = FACTIONS.map(f => css[f]);
        let narrowed = 0, emptied = 0, ownerPlaced = 0;
        (locked.length ? [lockBill] : []).concat(bills).forEach(b => FACTIONS.forEach(f => {
            const o = { method: 'stakes', origins: [css[f]], allow: zoneAllow(f), faction: f }, open = Object.assign({}, o, { faction: undefined }), label = b.name + ' / ' + f + ' / stakes / faction ' + f;
            const res = L.plan(b.raws, o), mine = verify(label, b.raws, o, res);
            checkC(NAMES.facC, label, mine, res, false);
            'ABC'.split('').forEach(k => res.plans[k].bases.forEach(x => x.raws.forEach(r => t(NAMES.facKit, kitsOn(r.body, r.id).some(kit => !kitTags(kit).length || kitTags(kit).includes(f)), () => label + ' plan ' + k + ': ' + r.name + ' on ' + r.body.name + ' (kits there: ' + kitsOn(r.body, r.id).map(kit => kitTags(kit).join('+') || 'open').join(', ') + ')'))));
            b.raws.forEach(r => {
                const a = myCands(r.id, o).list.length, n = myCands(r.id, open).list.length; if (a < n) narrowed++;
                if (!a && n) { emptied++; t(NAMES.facMiss, res.missing.some(m => m.id === r.id), label + ': ' + r.name + ' should be missing'); }
                // the owner of a kit that is locked for everyone else gets the raw placed
                const owners = FACTIONS.filter(g => myCands(r.id, Object.assign({}, o, { faction: g, allow: null, origins: [css[g]] })).list.length);
                if (owners.length && owners.length < 3 && owners.includes(f)) { const r2 = L.plan([r], { method: 'stakes', origins: [css[f]], faction: f }); ownerPlaced++; t(NAMES.facMiss, r2.missing.length === 0 && r2.plans.A.count === 1, label + ': ' + r.name + ' should be placed for ' + f); }
            });
            const s1 = L.plan(b.raws, { method: 'ships', origins: [css[f]], allow: zoneAllow(f), faction: f }), s2 = L.plan(b.raws, { method: 'ships', origins: [css[f]], allow: zoneAllow(f) });
            t(NAMES.facShips, shape(s1) === shape(s2), label);
            const got = L.score(b.raws, keys, { method: 'stakes', faction: f }), lists = b.raws.map(r => myCands(r.id, { method: 'stakes', faction: f }).list).filter(l => l.length);
            keys.forEach(k => { const ds = lists.map(l => Math.min(...l.map(c => dist(c.key, k)))), mean = ds.length ? ds.reduce((a, x) => a + x, 0) / ds.length : 0, g = got.get(k); t(NAMES.facScore, !!g && close(g.mean, mean) && g.reach === ds.length, () => label + ' ' + NAME.get(k) + ': mean ' + (g && g.mean) + ' expected ' + mean + ', reach ' + (g && g.reach) + '/' + ds.length); });
        }));
        t(NAMES.facCtl, locked.length > 0 && narrowed > 0 && emptied > 0, 'locked raws ' + locked.length + ', narrowed ' + narrowed + ', emptied ' + emptied);
        notes.push('faction kits: ' + locked.length + ' raws have a faction-tagged Tier 1 kit; (raw, faction, bill) cases narrowed by o.faction: ' + narrowed + ', emptied: ' + emptied + ', owner-placed controls: ' + ownerPlaced);
    });

    // [8] o.byShip (2026-12-08): under stakes a raw no stake can mine is planned by ship under the same options
    FACTIONS.forEach(f => {
        // budgetMs: plan C's minimum is not what is checked here (93 raws would search to the node limit on every run)
        const o = { method: 'stakes', origins: [css[f]], allow: zoneAllow(f), faction: f, budgetMs: 40 }, ships = Object.assign({}, o, { method: 'ships' });
        const off = L.plan(ALL_RAWS, o), on = L.plan(ALL_RAWS, Object.assign({ byShip: true }, o));
        const at = (res, k, id) => { let hit = null; res.plans[k].bases.forEach(b => b.raws.forEach(r => { if (r.id === id) hit = { b, r }; })); return hit; };
        let moved = 0;
        ALL_RAWS.forEach(r => {
            const st = myCands(r.id, o).list, sh = myCands(r.id, ships).list, label = f + ' / ' + r.name;
            if (st.length) { 'ABC'.split('').forEach(k => { const a = at(on, k, r.id), b = at(off, k, r.id); t(NAMES.byShipSame, !!a && !!b && a.r.byShip === false && (k === 'C' || (a.b.sysKey === b.b.sysKey && a.r.body === b.r.body)), label + ' plan ' + k); }); return; }
            t(NAMES.byShipOff, off.missing.some(m => m.id === r.id), label + ': without the option it should be missing');
            if (!sh.length) { t(NAMES.byShipOff, on.missing.some(m => m.id === r.id), label + ': no ship location either, should be missing'); return; }
            moved++;
            const dMin = Math.min(...sh.map(c => c.d)), a = at(on, 'A', r.id);
            t(NAMES.byShip, !!a && a.r.byShip === true && close(a.b.d, dMin) && sh.some(c => c.key === a.b.sysKey), () => label + ': plan A at ' + (a && a.b.name) + ' d ' + (a && a.b.d) + ', expected my nearest ship location at ' + dMin);
            'BC'.split('').forEach(k => { const x = at(on, k, r.id); t(NAMES.byShip, !!x && x.r.byShip === true && sh.some(c => c.key === x.b.sysKey), label + ' plan ' + k); });
        });
        t(NAMES.byShipCtl, moved > 0 && ALL_RAWS.some(r => r.id === 'zinc-ore' && !myCands(r.id, o).list.length && myCands(r.id, ships).list.length), f + ': raws planned by ship ' + moved);
    });

    t(NAMES.beltCtl, beltSeen > 0, 'no ships plan ever chose a belt: the no-belt check under stakes would be blind');
    t(NAMES.Cproven, unproven === 0, unproven + ' plan(s) C came back unproven');
    notes.push('plan() calls verified: ' + plansRun + ', belt placements seen under ships: ' + beltSeen);

    const fails = []; let n = 0;
    // a check that never ran is a FAIL; Cinst runs on the original only (it would otherwise "catch" every mutant by absence)
    Object.keys(NAMES).forEach(k => { if (quiet && k === 'Cinst') return; if (!T.has(NAMES[k])) T.set(NAMES[k], { n: 0, bad: ['never exercised: the check is vacuous'] }); });
    T.forEach((e, name) => { n++; const ok = e.n > 0 && !e.bad.length; if (!ok) fails.push(name);
        if (!quiet) console.log((ok ? '  PASS ' : '  FAIL ') + name + '  (' + e.n + ' cases' + (ok ? ')' : ', ' + e.bad.length + ' bad)  <- ' + e.bad.filter(Boolean).slice(0, 3).join('  ||  '))); });
    return { fails, n, notes };
}

console.log('sha256 ' + MODEL_SHA + '  CommandDeck/deck-logistics-model.js');
console.log('deck-logistics-check');
let base; try { base = run(planner(MODEL_SRC), false); } catch (e) { console.log('  FAIL the check itself threw: ' + (e && e.stack)); base = { fails: ['threw'], n: 1, notes: [] }; }
base.notes.forEach(x => console.log('  note  ' + x));
let failed = base.fails.length;
console.log('mutants');
const MUTANTS = [
    ['byShip ignored (a kit-less raw under stakes not planned by ship)', "if (!c.length && o.byShip && o.method === 'stakes') {", "if (false) {"],
    ['byShip never marked', "byShip = c.length > 0; }", "byShip = false; }"],
    ['byShip applied without the option', "if (!c.length && o.byShip && o.method === 'stakes') {", "if (!c.length && o.method === 'stakes') {"],
    ['plan A picks the farthest base', "const closer = (a, b) => (Math.abs(a.d - b.d) > EPS ? a.d - b.d :", "const closer = (a, b) => (Math.abs(a.d - b.d) > EPS ? b.d - a.d :"],
    ['plan A ignores richness on a distance tie', "const closer = (a, b) => (Math.abs(a.d - b.d) > EPS ? a.d - b.d : b.richness - a.richness ||", "const closer = (a, b) => (Math.abs(a.d - b.d) > EPS ? a.d - b.d : a.richness - b.richness ||"],
    ['plan B picks the poorest base', "const richer = (a, b) => (b.richness - a.richness ||", "const richer = (a, b) => (a.richness - b.richness ||"],
    ['plan B ignores distance on a richness tie', "const richer = (a, b) => (b.richness - a.richness || (Math.abs(a.d - b.d) > EPS ? a.d - b.d : 0) ||", "const richer = (a, b) => (b.richness - a.richness ||"],
    ['tagged bases ignored', "if (atTag.length) c = atTag;", "if (false) c = atTag;"],
    ['a tagged base obeys the zone filter', "if (!isTag && o.allow && !o.allow(p)) return;", "if (o.allow && !o.allow(p)) return;"],
    ['the zone filter ignored', "if (!isTag && o.allow && !o.allow(p)) return;", "if (false) return;"],
    ['the starbase rule dropped', "if (withBase.length) c = withBase; else noBase = c.length > 0;", "noBase = false;"],
    ['noBase never set', "else noBase = c.length > 0;", "else noBase = false;"],
    ['the stakes rule dropped (belts and kit-less bodies under stakes)', "if (stakes && !(p.stakeable && this.kitFor(p, rawId, o.faction))) return;", "if (false) return;"],
    ['the faction test on the kit dropped (another faction\'s kit counts)', "if (!faction) return true; const f = (b.requiredTags || [])", "return true; const f = (b.requiredTags || [])"],
    ['a kit with a faction tag refused to its own faction', "return !f.length || f.includes(faction);", "return !f.length;"],
    ['the richest body of a system not kept', "if (rich > c.richness || (rich === c.richness && p.name.localeCompare(c.body.name) < 0)) { c.richness = rich; c.body = p; }", "if (false) { c.richness = rich; c.body = p; }"],
    ['only the first origin measured', "(origins || []).forEach(o => { const x = this.G.dist(sysKey, o);", "(origins || []).slice(0, 1).forEach(o => { const x = this.G.dist(sysKey, o);"],
    ['a raw listed twice', "picks.forEach(({ row, c }) => {", "picks.concat(picks.slice(0, 1)).forEach(({ row, c }) => {"],
    ['an empty tagged base counted', "const used = bases.filter(b => b.raws.length), n = picks.length;", "const used = bases, n = picks.length;"],
    ['plan C: the search disabled (greedy returned)', "dfs(N, 0);", ""],
    ['plan C: a set of the same size and less distance not taken', "(stack.length === best.length && dist < bestDist - EPS)) { best = stack.slice(); bestDist = dist; }", "false) { best = stack.slice(); bestDist = dist; }"],
    ['plan C: a raw left at any chosen base, not the nearest', "free.forEach(row => { const c = row.cands.filter(x => chosen.has(x.sysKey)).sort(closer)[0];", "free.forEach(row => { const c = row.cands.filter(x => chosen.has(x.sysKey)).sort(closer).reverse()[0];"],
    ['score() without the starbase rule', "return sb.length ? sb : c; }).filter(c => c.length);", "return c; }).filter(c => c.length);"],
    ['score() measures to the farthest candidate', "if (v < d) d = v; }); sum += d;", "if (d === Infinity || v > d) d = v; }); sum += d;"]
];
// control of the mutant harness: the unmutated source, run the way a mutant is, must NOT be caught
{ let r; try { r = run(planner(MODEL_SRC), true); } catch (e) { r = { fails: ['threw: ' + e.message] }; }
  const fresh = r.fails.filter(x => !base.fails.includes(x));
  if (fresh.length) { console.log('  FAIL control: the unmutated planner is "caught" (' + fresh[0] + '): the mutant runs prove nothing'); failed++; } else console.log('  ok      control: the unmutated planner, run as a mutant, fails nothing new'); }
for (const [name, from, to] of MUTANTS) {
    if (MODEL_SRC.split(from).length !== 2) { console.log('  FAIL MUTANT NOT APPLIED  ' + name); failed++; continue; }
    let r; try { r = run(planner(MODEL_SRC.replace(from, to)), true); } catch (e) { r = { fails: ['threw: ' + e.message] }; }
    const fresh = r.fails.filter(x => !base.fails.includes(x));                // a check the original already fails says nothing about the mutant
    if (fresh.length) console.log('  caught  ' + name + '  (' + fresh.length + ' checks failed that pass on the original, first: ' + fresh[0] + ')');
    else { console.log('  FAIL MISSED  ' + name); failed++; }
}
const after = crypto.createHash('sha256').update(fs.readFileSync(MODEL_FILE)).digest('hex');
if (after !== MODEL_SHA) { console.log('  FAIL the model file changed while the check ran: now sha256 ' + after + ' (the results above belong to ' + MODEL_SHA + ')'); failed++; }
console.log((base.n - base.fails.length) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
