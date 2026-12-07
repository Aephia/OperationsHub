#!/usr/bin/env node
// stake-builder-onchain-check.js - Node check of the Stake Builder's on-chain loading (ClaimStakeExplorer/construction.js),
// run against the real C4 Live read (Data/c4-live/latest.json + bodies.json) with stand-ins for window / document /
// localStorage / fetch (no browser, no server).
//   SK  every stake of the read that can be matched to a planet loads with overflow 0, placed + missing = total, and no
//       two buildings on one cell; the pad grows by whole rings (37 -> 61 -> 91 ...) and the drawn grid and tiles follow
//   WH  whose stake it is: a stake that is not the visitor's loads through the ?stake= path and is labelled with its
//       owner (escaped); the visitor's own keeps "Your claim stake"; "My claim stakes" still lists only the visitor's
//   BD  a bad ?stake= value (not base58, unknown address, markup, empty) loads nothing, says why in words, throws nothing
//   PL  a normal plan keeps the 37-cell pad; a saved plan with a bigger pad restores its rings
//   NG  negative control: with the ring growth compiled out, the biggest stake overflows
//   OUT (2026-12-07) every stake that loads completely: the builder's ledger (compute().out, the page's one accessor) equals
//       the stake's stored out[] and use[] rows per 1,024 s, row by row - richness, the planet's ceiling, processors and
//       fuel as the chain computes them. Negative controls: with the ceiling compiled out of a scratch copy of
//       Utils/StakeOutput.js, and with the builder stacking nothing (q = 1 per building), the section fails.
//   UN  a plan built in the test (one extractor on a richness-1 capital planet, on a rich planet, a plan over the ceiling):
//       expected rows computed HERE from the chain building rows and the bodies bundle (not from StakeOutput); an extractor
//       for a cargo the body lacks shows 0 with the reason; without the module or the bodies bundle the page keeps base
//       rates and says so in one line
// Subjects are picked from the read BY RULE (see pick()). If the read is not there (Data/c4-live/ is git-ignored on the
// other machine) the check says SKIPPED and exits 0.
//   node Test/stake-builder-onchain-check.js      exit 0 = all PASS (or SKIPPED)
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const LATEST = path.join(ROOT, 'Data', 'c4-live', 'latest.json'), BODIES = path.join(ROOT, 'Data', 'c4-live', 'bodies.json');
if (!fs.existsSync(LATEST)) {
    console.log('SKIPPED: Data/c4-live/latest.json is not here (the C4 Live read is git-ignored and only the machine running the collector has it), so no on-chain stake can be checked. Nothing was tested.');
    process.exit(0);
}
let pass = 0, fail = 0;
const ok = (cond, msg, detail) => { if (cond) { pass++; console.log('  PASS ' + msg); } else { fail++; console.log('  FAIL ' + msg + (detail !== undefined ? '  -> ' + detail : '')); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ------------------------------------------------------------------------------------------ stand-ins
global.window = global;
const registry = {};                       // selector -> the one stand-in element the page gets for it
const mkEl = () => {
    const t = {
        classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } }, style: { setProperty() {} }, dataset: {},
        hidden: false, innerHTML: '', textContent: '', clientWidth: 700, className: '', children: [], parent: null, value: '',
        appendChild(n) { n.parent = t; t.children.push(n); return n; },
        remove() { if (t.parent) t.parent.children = t.parent.children.filter(x => x !== t); },
        querySelectorAll(sel) { return /data-uid/.test(sel) ? t.children.slice() : []; },
        querySelector(sel) {
            const m = /data-uid="(\d+)"/.exec(sel);
            if (m) return t.children.find(x => x.dataset.uid === m[1]) || null;
            return registry[sel] || (registry[sel] = mkEl());
        },
        closest() { return null; }, addEventListener() {}, setAttribute() {}, getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; }
    };
    return t;
};
global.document = {
    getElementById: id => registry['#' + id] || (registry['#' + id] = mkEl()), createElement: () => mkEl(), addEventListener() {}, hidden: false,
    body: mkEl(), querySelector: () => mkEl(), querySelectorAll: () => []
};
global.localStorage = (() => { let s = {}; return { getItem: k => (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, removeItem: k => { delete s[k]; }, clear: () => { s = {}; } }; })();
global.matchMedia = () => ({ matches: false });
global.addEventListener = () => {};
global.location = { protocol: 'file:', hostname: '', search: '' };
const rd = f => fs.readFileSync(f, 'utf8');
global.fetch = async url => {
    const u = String(url);
    if (/Data\/c4-live\/latest\.json$/.test(u)) return { ok: true, json: async () => JSON.parse(rd(LATEST)) };
    if (/Data\/c4-live\/bodies\.json$/.test(u) && fs.existsSync(BODIES)) return { ok: true, json: async () => JSON.parse(rd(BODIES)) };
    return { ok: false, json: async () => null };
};
const load = f => require(path.join(ROOT, f));
['Data/stake-chain-data.js', 'Data/stake-bodies-data.js', 'Utils/StakeOutput.js', 'Data/buildings-data.js', 'Data/planet-data.js', 'Data/resources-data.js'].forEach(load);   // as the page loads them
const STAKE_OUTPUT = window.StakeOutput, STAKE_BODIES = window.stakeBodies;
load('ClaimStakeExplorer/stake-visual.js');
window.HubProfile = load('Utils/HubProfile.js');
const H = window.HubProfile;
const CONSTRUCTION = rd(path.join(ROOT, 'ClaimStakeExplorer', 'construction.js'));

// ------------------------------------------------------------------------------------------ the read, subjects by rule
const latest = JSON.parse(rd(LATEST));
const total = st => (st.bl || []).reduce((a, x) => a + (x && x.q > 0 ? Math.floor(x.q) : 0), 0);
const stakes = latest.stakes;
const ownerName = p => { const o = latest.owners.find(x => x.p === p); return o && o.name; };
// rule: BIG = the stake with the most buildings; SMALL = the stake with the most buildings among those with <= 37 that has an
// owner name; THEIRS = the biggest stake not owned by the test profile (the owner of SMALL)
const byTotal = stakes.slice().sort((a, b) => total(b) - total(a) || String(a.a).localeCompare(String(b.a)));
const BIG = byTotal[0];
const SMALL = byTotal.find(s => total(s) <= 37 && total(s) > 1 && ownerName(s.o));
const THEIRS = byTotal.find(s => s.o !== SMALL.o);
const PROFILE = SMALL.o;

const cellsOfRings = n => 3 * n * (n + 1) + 1;
const dist = c => Math.max(Math.abs(c[0]), Math.abs(c[1]), Math.abs(c[0] + c[1]));
// (the grid is drawn once with the shell, in root.innerHTML, and redrawn into .sb-grid when a plan needs another ring count)
const gridCells = () => { const g = registry['.sb-grid'] && registry['.sb-grid'].innerHTML; const h = g || (registry['#constructionContent'] && registry['#constructionContent'].innerHTML) || ''; return h.split('class="cell"').length - 1; };

// a fresh builder over the current source (src = construction.js text, possibly sabotaged), profile = the test visitor
async function newBuilder(src) {
    for (const k of Object.keys(registry)) delete registry[k];
    delete window.constructionManager; delete window.initializeConstructionTab;
    localStorage.removeItem('csx.stakePlan');
    H.set({ profile: PROFILE });
    new Function(src)();
    window.initializeConstructionTab();
    const b = window.constructionManager;
    for (let i = 0; i < 200 && !b.mine.ready; i++) await sleep(10);
    return b;
}
const toastEl = () => registry['#sbToast'] || (registry['#sbToast'] = mkEl());
const toast = () => toastEl().textContent;
const tileCentres = () => {                // where the drawn tiles' cells are on the stage: left/top + the tile anchor at its drawn scale
    const T = window.StakeTiles, [ax, ay] = T.anchor(), out = [];
    for (const n of registry['#sbTiles'].children) {
        const kind = [...n.className.matchAll(/k-(\w+)/g)].map(m => m[1])[0], [w] = T.size(kind), s = parseFloat(n.style.width) / w;
        out.push([parseFloat(n.style.left) + ax * s, parseFloat(n.style.top) + ay * s]);
    }
    return out;
};

(async () => {
    console.log('read: ' + stakes.length + ' stakes, ' + latest.owners.length + ' owners; BIG ' + total(BIG) + ' buildings, SMALL ' + total(SMALL) + ', THEIRS ' + total(THEIRS) + ' (owner differs from the test profile)');
    ok(total(BIG) > 37 && total(SMALL) > 1 && total(SMALL) <= 37 && THEIRS && THEIRS.o !== PROFILE, 'positive control: the three subjects are what their rules say (BIG > 37, 1 < SMALL <= 37, THEIRS not the visitor\'s)');
    const b = await newBuilder(CONSTRUCTION);
    ok(b.mine.ready && !!b.mine.latest && b.mine.stakes.length > 0 && b.mine.stakes.every(s => s.o === PROFILE), 'the builder read the C4 data and lists only the visitor\'s stakes (' + b.mine.stakes.length + ')');
    ok(!b.mine.stakes.some(s => s.a === THEIRS.a), 'THEIRS is not in "My claim stakes"');

    // ---------------------------------------------------------------- SK every stake of the read
    console.log('\n[SK] every stake of the read');
    let matched = 0, unmatched = 0, bad = [], grown = 0, maxRings = 3, worstTile = 0;
    for (const st of stakes) {
        const r = b.openStake(st.a);
        if (!r) { unmatched++; continue; }
        matched++;
        const items = b.plan.items.filter(i => i.cell), seen = new Set(), n = total(st);
        let dup = false; for (const i of items) { const k = i.cell.join(','); if (seen.has(k)) dup = true; seen.add(k); }
        const rings = b.plan.rings || 3;
        if (r.overflow !== 0 || r.placed + r.missing !== r.total || r.total !== n || dup || items.some(i => dist(i.cell) > rings) || cellsOfRings(rings) < r.placed) bad.push(st.a + ' ovf=' + r.overflow + ' placed=' + r.placed + ' missing=' + r.missing + ' total=' + r.total + '/' + n + ' dup=' + dup);
        if (rings > 3) { grown++; maxRings = Math.max(maxRings, rings); }
        if (gridCells() !== cellsOfRings(rings)) bad.push(st.a + ' drawn grid has ' + gridCells() + ' cells, pad has ' + cellsOfRings(rings));
        for (const [x, y] of tileCentres()) if (x < 0 || x > 700 || y < 0 || y > 420) worstTile++;
    }
    ok(matched > 0 && bad.length === 0, 'all ' + matched + ' stakes with a matched planet load: overflow 0, placed + missing = total, no shared cell, grid drawn with the pad\'s cells', bad.slice(0, 3).join(' | '));
    console.log('       (' + unmatched + ' of ' + stakes.length + ' stakes have a planet that cannot be matched: they toast and load nothing; ' + grown + ' stakes needed a bigger pad, up to ' + maxRings + ' rings = ' + cellsOfRings(maxRings) + ' cells)');
    ok(grown >= 6 || grown >= stakes.filter(s => total(s) > 37).length - unmatched, 'positive control: the stakes of the read that hold more than 37 buildings did grow the pad (' + grown + ')');
    ok(worstTile === 0, 'every drawn tile of every stake has its cell centre on the 700 x 420 stage (' + worstTile + ' outside)');
    const rb = b.openStake(BIG.a);
    ok(rb && rb.overflow === 0 && rb.rings > 3 && rb.placed + rb.missing === rb.total, 'BIG (' + total(BIG) + ' buildings) loads on a pad of ' + (rb && rb.rings) + ' rings = ' + cellsOfRings(rb ? rb.rings : 0) + ' cells, overflow 0');
    ok(cellsOfRings(rb.rings - 1) < rb.placed && cellsOfRings(rb.rings) >= rb.placed, 'the pad is the SMALLEST whole-ring pad that holds them (' + rb.placed + ' placed; ' + cellsOfRings(rb.rings - 1) + ' would not do)');
    ok(!/do not fit/.test(b.onChainNote()) && /rings wide/.test(b.onChainNote()), 'the note names the grown pad instead of "do not fit"');

    // ---------------------------------------------------------------- TR lower-tier buildings on a higher-tier stake (2026-12-04)
    console.log('\n[TR] a live stake keeps its lower-tier buildings');
    const tierOfName = n => { const m = / Tier (\d)$/.exec(n || ''); return m ? +m[1] : null; };
    let lowerStakes = 0, lowerN = 0;
    const trRun = bb => { const bad = []; lowerStakes = 0; lowerN = 0;
        for (const st of stakes) {
            const low = (st.bl || []).filter(x => x && x.q > 0 && tierOfName(x.n) && tierOfName(x.n) < st.tier).reduce((a, x) => a + Math.floor(x.q), 0);
            const high = (st.bl || []).filter(x => x && x.q > 0 && tierOfName(x.n) && tierOfName(x.n) > st.tier).reduce((a, x) => a + Math.floor(x.q), 0);
            const r = bb.openStake(st.a); if (!r) continue;
            if (low) { lowerStakes++; lowerN += low; }
            const onPad = bb.plan.items.filter(i => i.b.tier < bb.plan.tier).length;
            if (r.offTier !== high || (low && r.missing === 0 && r.overflow === 0 && onPad !== low)) bad.push(st.a + ' low ' + low + ' high ' + high + ' offTier ' + r.offTier + ' lower on pad ' + onPad);
        }
        return bad; };
    const trBad = trRun(b);
    ok(lowerStakes > 0, 'positive control: the read holds stakes with buildings below the stake\'s tier (' + lowerStakes + ' stakes, ' + lowerN + ' buildings)');
    ok(!trBad.length, 'each loads with its lower-tier buildings on the pad, and only a building ABOVE the stake\'s tier counts as off-tier', trBad.slice(0, 3).join(' | '));
    ok(!/another tier/.test(b.onChainNote()), 'the note no longer calls a lower-tier building "of another tier"');

    // ---------------------------------------------------------------- WH whose stake it is
    console.log('\n[WH] whose stake it is');
    const q = window.stakeFromQuery('?x=1&stake=' + THEIRS.a);
    ok(q === THEIRS.a && window.stakeFromQuery('') === null && window.stakeFromQuery('?stake=') === '', 'the query value is read from ?stake= (and absent -> null)');
    const t = b.openStake(q);
    const note = t ? b.onChainNote() : '';
    ok(!!t && t.mine === false && b.plan.onChain.a === THEIRS.a, 'a stake that is not the visitor\'s loads through the query path');
    const nm = ownerName(THEIRS.o);
    ok(!/Your claim stake/.test(note) && note.includes('Claim stake of ') && (nm ? note.includes(nm.replace(/&/g, '&amp;').replace(/</g, '&lt;')) : /\.\.\./.test(note)), 'it is labelled with its owner (' + (nm ? 'name' : 'shortened profile') + '), not "Your claim stake"');
    const mineSt = b.mine.stakes[0], rm = b.openStake(mineSt.a);
    ok(rm && rm.mine === true && /Your claim stake/.test(b.onChainNote()) && !/Claim stake of /.test(b.onChainNote()), 'the visitor\'s own stake keeps "Your claim stake"');
    // an owner name with markup is escaped
    const L = b.mine.latest, o = L.owners.find(x => x.p === THEIRS.o), keep = o.name;
    o.name = '<img src=x onerror=alert(1)>';
    b.openStake(THEIRS.a);
    const evil = b.onChainNote();
    o.name = keep;
    ok(!/<img/.test(evil) && /&lt;img/.test(evil), 'an owner name with markup is escaped in the note');
    const orphan = JSON.parse(JSON.stringify(THEIRS)); orphan.a = 'Q'.repeat(40); orphan.o = 'Z'.repeat(40);
    L.stakes.push(orphan); b.openStake(orphan.a); L.stakes.pop();
    ok(/Claim stake of ZZZZ\.\.\.ZZZZ/.test(b.onChainNote()), 'an owner the read does not name is shown by the shortened profile address');
    ok(registry['#sbMine'].innerHTML.includes('data-stake="' + mineSt.a + '"') && !registry['#sbMine'].innerHTML.includes(THEIRS.a), '"My claim stakes" lists the visitor\'s stake and not THEIRS');
    ok(b.plan.onChain && b.plan.rings === undefined || b.plan.rings > 3, 'positive control: this plan is an on-chain plan (loaded last)');

    // ---------------------------------------------------------------- BD bad values
    console.log('\n[BD] bad ?stake= values');
    const before = b.plan;
    const badValues = ['not base58 !!', '0OIl' + 'A'.repeat(36), '<img src=x onerror=alert(1)>', '', '   ', 'A'.repeat(40), 'A'.repeat(31), 'A'.repeat(45), THEIRS.a + '<b>', '"><script>alert(1)</script>', null, undefined, 42, {}];
    let threw = null;
    for (const v of badValues) {
        toastEl().textContent = '';
        let r; try { r = b.openStake(v); } catch (e) { threw = e; }
        if (r !== null || b.plan !== before || !toast() || /[<>]/.test(toast())) { threw = threw || new Error('value ' + JSON.stringify(v) + ' -> ' + JSON.stringify(r && r.a) + ' toast=' + toast()); }
    }
    ok(!threw, 'every bad value (' + badValues.length + '): returns null, plan untouched, a toast in words without markup, no throw', threw && threw.message);
    ok(toast().includes('claim stake') || toast().includes('stake'), 'positive control: the toast is a sentence about the stake: "' + toast() + '"');
    const keepRead = b.mine.latest; b.mine.latest = null; b.mine.why = 'The collector has not written Data/c4-live/latest.json yet.';
    const noRead = b.openStake(BIG.a);
    ok(noRead === null && /cannot be shown/.test(toast()) && b.plan === before, 'no C4 read: says so in words, loads nothing');
    b.mine.latest = keepRead; b.mine.why = '';

    // the ?stake= before the read is in: it waits, then loads (a fresh builder)
    const b2 = await (async () => {
        for (const k of Object.keys(registry)) delete registry[k];
        delete window.constructionManager; delete window.initializeConstructionTab; localStorage.removeItem('csx.stakePlan'); H.set({ profile: PROFILE });
        new Function(CONSTRUCTION)(); window.initializeConstructionTab();
        const nb = window.constructionManager, early = nb.openStake(THEIRS.a);
        const waited = nb.pendingStake === THEIRS.a && early === null && !nb.plan;
        for (let i = 0; i < 200 && !(nb.plan && nb.plan.onChain); i++) await sleep(10);
        return { nb, waited };
    })();
    ok(b2.waited && b2.nb.plan && b2.nb.plan.onChain && b2.nb.plan.onChain.a === THEIRS.a && b2.nb.pendingStake === null, 'a ?stake= that arrives before the C4 read waits for it and then loads the stake');

    // a link must not cost the visitor their own plan (review 2026-11-26): the saved plan survives a link load, and a
    // planet picked while the link waits for the read is kept
    {
        const mk = () => { for (const k of Object.keys(registry)) delete registry[k]; delete window.constructionManager; delete window.initializeConstructionTab; new Function(CONSTRUCTION)(); window.initializeConstructionTab(); return window.constructionManager; };
        localStorage.removeItem('csx.stakePlan');
        const u = mk(); for (let i = 0; i < 200 && !u.mine.ready; i++) await sleep(10);
        const own = u.loadStake(SMALL.a), mineSaved = localStorage.getItem('csx.stakePlan');
        ok(!!own && !!mineSaved && u.plan.onChain.a === SMALL.a, 'positive control: a stake loaded from the list IS saved as the visitor\'s plan');
        const viaLink = u.openStake(THEIRS.a);
        ok(!!viaLink && u.plan.onChain.a === THEIRS.a && localStorage.getItem('csx.stakePlan') === mineSaved, 'a stake opened from a link is shown but the saved plan is byte for byte the visitor\'s own');
        const w = mk(), key0 = w.plan && w.plan.key;                      // restored: the visitor's saved plan
        w.openStake(THEIRS.a); const waiting = w.pendingStake === THEIRS.a;
        const other = window.StakeData.planets.find(p => p.cat !== 3 && p.key !== key0).key; w.selectPlanet(other);
        for (let i = 0; i < 200 && !w.mine.ready; i++) await sleep(10); await sleep(30);
        ok(waiting && w.pendingStake === null && w.plan && w.plan.key === other && !w.plan.onChain, 'a planet picked while the link waits for the C4 read is kept: the link gives way', w.plan && w.plan.key);
    }

    // ---------------------------------------------------------------- PL a normal plan, save and restore
    console.log('\n[PL] normal plan and save/restore');
    const b3 = await newBuilder(CONSTRUCTION);
    const pk = window.StakeData.planets.find(p => p.cat !== 3 && p.planet.resources && p.planet.resources.length > 2);
    b3.selectPlanet(pk.key);
    const ids = b3.catalogue().filter(x => !x.comesWithStake).map(x => x.id);
    let added = 0; for (const id of ids) if (added < 60 && b3.addBuilding(id, false)) added++;
    const placed = b3.plan.items.filter(i => i.cell);
    ok(placed.length > 5 && b3.plan.rings === undefined && placed.every(i => dist(i.cell) <= 3) && gridCells() === 37, 'a normal plan (' + placed.length + ' buildings) keeps the 37-cell pad: no rings on the plan, every cell within 3, grid has ' + gridCells() + ' cells');
    b3.loadStake(BIG.a);   // as a click in the list: saved (a ?stake= link is shown but not saved, see above)
    const bigRings = b3.plan.rings;
    const saved = JSON.parse(localStorage.getItem('csx.stakePlan'));
    ok(bigRings > 3 && saved.rings === bigRings, 'a loaded big stake is saved with its ring count (' + bigRings + ')');
    b3.selectPlanet(pk.key);
    ok(b3.plan.rings === undefined && gridCells() === 37, 'selecting a normal planet after a big stake returns to the 37-cell pad and redraws the grid');
    localStorage.setItem('csx.stakePlan', JSON.stringify(saved));
    delete window.constructionManager; new Function(CONSTRUCTION)(); window.initializeConstructionTab();
    const b4 = window.constructionManager;
    ok(b4.plan && b4.plan.rings === bigRings && b4.plan.key === saved.key, 'a saved plan with a bigger pad restores with its ' + bigRings + ' rings');
    ok(b4.plan.items.every(i => dist(i.cell) <= bigRings), 'restored buildings sit on cells of that pad');
    localStorage.setItem('csx.stakePlan', JSON.stringify({ key: saved.key, tier: saved.tier, kind: saved.kind, ids: [] }));
    delete window.constructionManager; new Function(CONSTRUCTION)(); window.initializeConstructionTab();
    ok(window.constructionManager.plan && window.constructionManager.plan.rings === undefined, 'an old save without rings restores on the 37-cell pad');
    localStorage.setItem('csx.stakePlan', JSON.stringify({ key: saved.key, tier: saved.tier, kind: saved.kind, rings: 9999, ids: [] }));
    delete window.constructionManager; new Function(CONSTRUCTION)(); window.initializeConstructionTab();
    ok(window.constructionManager.plan && window.constructionManager.plan.rings === undefined, 'a save with an absurd ring count is ignored');

    // ---------------------------------------------------------------- OUT the ledger against the stake's stored rows
    console.log('\n[OUT] every stake that loads completely: the builder\'s ledger = the stake\'s stored out[] / use[] per 1,024 s');
    const R1024 = ps => Math.round(Number(ps) * 1024);
    // cards = also render each stake's production card (the O1 run only): the rows the visitor reads
    const outRun = (bb, cards) => {
        let loaded = 0, exact = 0, rows = 0, carded = 0; const wrong = [], notLoaded = {}, netBad = [], nyBad = [], cardBad = [];
        const skip = k => { notLoaded[k] = (notLoaded[k] || 0) + 1; };
        for (const st of stakes) {
            if (!(st.bl || []).some(x => x && (x.k === 'central_hub' || x.k === 'cultivation_hub'))) { skip('the read names no hub'); continue; }
            const r = bb.openStake(st.a);
            if (!r) { skip('planet not matched'); continue; }
            if (r.overflow) { skip('overflow'); continue; }
            if (r.missing) { skip('a building not in the building data'); continue; }
            const o = bb.compute().out;
            if (o.outside.length) { skip('a building not on the chain bundle'); continue; }
            if (o.mode !== 'chain') { skip('mode ' + o.mode + ' (' + o.why + ')'); continue; }
            loaded++;
            const want = new Map();
            (st.out || []).forEach(x => want.set(x.r, (want.get(x.r) || 0) + R1024(x.ps)));
            (st.use || []).forEach(x => want.set(x.r, (want.get(x.r) || 0) - R1024(x.ps)));
            const got = new Map(); o.ledger.forEach(x => { if (x.rawNet) got.set(x.cargo, x.rawNet); });
            const diff = [...new Set([...want.keys(), ...got.keys()])].filter(k => (want.get(k) || 0) !== (got.get(k) || 0)).map(k => k + ' ' + (got.get(k) || 0) + ' vs stored ' + (want.get(k) || 0));
            if (diff.length) wrong.push(st.a.slice(0, 8) + ' T' + st.tier + ': ' + diff.slice(0, 3).join(', ')); else exact++;
            // (review 2026-12-07, item 1) the per-second net the visitor reads (row.net: card rows, PNG) is the chain's integer
            // net / 1,024 on every row - not the capped extraction, which drops processors and fuel
            o.ledger.forEach(x => { rows++; if (Math.round(x.net * 1024) !== x.rawNet) netBad.push(st.a.slice(0, 8) + ' ' + x.cargo + ' net ' + x.net + ' x 1,024 vs ' + x.rawNet); });
            // (item 2) a "yields nothing" row only for a cargo a PLACED non-hub extractor takes (never the hub's per-type list)
            const placedEx = new Set(); bb.plan.items.forEach(i => { if (!i.b.comesWithStake) (i.b.chainExtract || []).forEach(x => placedEx.add(String(x.r))); });
            const ny = o.ledger.filter(x => x.noYield).map(x => x.cargo);
            if (ny.some(r => !placedEx.has(r)) || o.noYield.some(r => !placedEx.has(r))) nyBad.push(st.a.slice(0, 8) + ' noYield ' + ny.join('/') + ' not all placed');
            if (cards) {
                bb.renderCharts(); carded++;
                const n = (bb.$('sbCharts').innerHTML.match(/not on this planet on chain: yields nothing/g) || []).length;
                if (n !== ny.length) cardBad.push(st.a.slice(0, 8) + ' card ' + n + ' "yields nothing" rows vs ' + ny.length);
            }
        }
        return { loaded, exact, wrong, notLoaded, rows, carded, netBad, nyBad, cardBad };
    };
    const O1 = outRun(b, true);
    const nNot = stakes.length - O1.loaded;
    console.log('       loaded ' + O1.loaded + ' / exact ' + O1.exact + ' / wrong ' + O1.wrong.length + ' of ' + stakes.length + ' stakes; not loaded ' + nNot + ': ' + JSON.stringify(O1.notLoaded));
    O1.wrong.forEach(w => console.log('       WRONG ' + w));
    ok(O1.loaded > 0 && O1.exact === O1.loaded && !O1.wrong.length, 'every stake that loads completely: the ledger equals its stored rows, row by row (' + O1.exact + ' of ' + O1.loaded + ')', O1.wrong.slice(0, 3).join(' | '));
    ok(O1.loaded > stakes.length / 2, 'and that is most of the read (' + O1.loaded + ' of ' + stakes.length + ')');
    ok(O1.rows > 0 && !O1.netBad.length, 'every ledger row\'s per-second net (what the card and the PNG print) x 1,024 is the chain\'s integer net (' + O1.rows + ' rows)', O1.netBad.slice(0, 3).join(' | '));
    ok(!O1.nyBad.length, '"yields nothing" rows are only cargos a placed non-hub extractor takes (' + O1.loaded + ' stakes; ' + O1.loaded + ' - ' + O1.nyBad.length + ' clean)', O1.nyBad.slice(0, 3).join(' | '));
    ok(O1.carded === O1.loaded && !O1.cardBad.length, 'and each stake\'s production card shows exactly that many "yields nothing" rows (' + O1.carded + ' cards rendered)', O1.cardBad.slice(0, 3).join(' | '));
    // positive control of the comparison itself: the read holds stakes over their ceiling, with a processor, and burning Fuel
    {
        let capped = 0, withProc = 0;
        for (const st of stakes) { if (b.openStake(st.a) && b.compute().out.isCapped) capped++; if ((st.bl || []).some(x => x.k === 'processor')) withProc++; }
        ok(capped > 0 && withProc > 0, 'positive control: the loaded stakes include ' + capped + ' over their planet\'s ceiling and the read ' + withProc + ' with a processor, so the rows compared exercise R2 and R3');
    }
    // negative control 1: the ceiling compiled out of a scratch copy of Utils/StakeOutput.js
    {
        const modSrc = rd(path.join(ROOT, 'Utils', 'StakeOutput.js')), needle = 'const isCapped = C !== null && N > C;';
        ok(modSrc.split(needle).length === 2, 'positive control: the ceiling line is in Utils/StakeOutput.js');
        const m = { exports: {} }; new Function('module', 'window', modSrc.replace(needle, 'const isCapped = false;'))(m, {});
        window.StakeOutput = m.exports;
        const O2 = outRun(b);
        window.StakeOutput = STAKE_OUTPUT;
        ok(O2.wrong.length > 0, 'WITHOUT the ceiling (scratch copy of the module) the section fails: ' + O2.wrong.length + ' of ' + O2.loaded + ' stakes wrong - so its PASS is the ceiling applied');
    }
    // negative control 2: the builder does not stack (q = 1 per building: one floor per building, not per stack)
    {
        const needle = 'if (s) s.q++; else stacks.set(k, { q: 1, b });';
        ok(CONSTRUCTION.split(needle).length === 2, 'positive control: the stacking line is in construction.js');
        const O3 = outRun(await newBuilder(CONSTRUCTION.replace(needle, 'stacks.set(k + \'#\' + stacks.size, { q: 1, b });')));
        ok(O3.wrong.length > 0, 'WITHOUT stacking by building the section fails: ' + O3.wrong.length + ' of ' + O3.loaded + ' stakes wrong');
    }

    // ---------------------------------------------------------------- UN plans built here, expected numbers computed here
    console.log('\n[UN] plans built in the test; expected rows from the chain building rows and the bodies bundle (not StakeOutput)');
    {
        const u = await newBuilder(CONSTRUCTION), SD = window.StakeData, SC = window.stakeChain, SB = STAKE_BODIES;
        u.toast = () => {};
        const keyN = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, ''), Q48 = 2n ** 48n;
        const richIntT = v => {   // the chain's U16F48 integer of a decimal: round half up, from the decimal digits
            if (typeof v === 'string') return BigInt(v);
            const m = /^(\d+)(?:\.(\d+))?$/.exec(String(v)); if (!m) throw new Error('richness form ' + v);
            const f = m[2] || '', p = BigInt(m[1] + f), d = 10n ** BigInt(f.length);
            return (2n * p * Q48 + d) / (2n * d);
        };
        const bodyT = (p, kind) => { const x = SB.bodies[p.system.name + '|' + p.planet.name]; if (!x) return null; const rich = {}; Object.keys(x.r).forEach(i => { rich[SB.meta.cargo[+i]] = x.r[i]; }); return { rich, ceil: kind === 'cultivation' ? x.cult : x.std }; };
        const rowOf = bb => SC.buildings[keyN(bb.name + ' Tier ' + bb.tier)] || SC.buildings[keyN(bb.name)];
        const expectOf = () => {
            const p = u.plan, body = bodyT(p, p.kind), st = new Map();
            p.items.forEach(i => { const c = rowOf(i.b); const s = st.get(c.id) || { c, q: 0 }; s.q++; st.set(c.id, s); });
            const nom = new Map(), proc = new Map();
            for (const { c, q } of st.values()) {
                for (const x of c.extract || []) if (Object.prototype.hasOwnProperty.call(body.rich, x.r)) nom.set(x.r, (nom.get(x.r) || 0n) + BigInt(q) * BigInt(R1024(x.ps)) * richIntT(body.rich[x.r]) / Q48);
                for (const x of c.net || []) proc.set(x.r, (proc.get(x.r) || 0n) + BigInt(q) * BigInt(R1024(x.ps)));
            }
            let N = 0n; for (const v of nom.values()) N += v;
            const C = BigInt(body.ceil[p.tier - 1]) * 1024n / 86400n;
            let tot = 0n; const net = new Map();
            for (const [r, v] of nom) { const c = N > C ? C * v / N : v; net.set(r, c); tot += c; }
            for (const [r, v] of proc) net.set(r, (net.get(r) || 0n) + v);
            const fuel = (tot + 499n) / 500n; if (fuel) net.set('Fuel', (net.get('Fuel') || 0n) - fuel);
            const m = new Map(); for (const [r, v] of net) if (v) m.set(r, Number(v));
            return { m, N: Number(N), C: Number(C), over: N > C, fuel: Number(fuel) };
        };
        const gotOf = () => { const o = u.compute().out, m = new Map(); o.ledger.forEach(x => { if (x.rawNet) m.set(x.cargo, x.rawNet); }); return { o, m }; };
        const same = (a, c) => a.size === c.size && [...a].every(([k, v]) => c.get(k) === v);
        const show = m => JSON.stringify([...m]);
        const numT = (v, d) => (typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: d == null ? (v && Math.abs(v) < 0.01 ? 4 : 3) : d }) : '0');   // the page's num()
        const setPlan = (p, tier, kind) => { u.plan = { key: p.key, system: p.system, planet: p.planet, index: p.index, tier, kind: kind || 'standard', items: [] }; u._pg = null; u._cat = null; u._catKey = null; u.addStakeBuildings(); };
        const EXT = SD.buildings.find(x => x.name === 'Ore Breaker - Copper Ore' && x.tier === 1 && x.chain), CARGO = 'Copper Ore';
        ok(!!EXT && (EXT.chainExtract || []).some(x => x.r === CARGO), 'positive control: Ore Breaker - Copper Ore T1 is on the chain bundle and extracts ' + CARGO);
        const tryOn = (p, tier) => { setPlan(p, tier); return u.addBuilding(EXT.id, false); };
        const ph = x => (x * 3600 / 1024).toLocaleString(undefined, { maximumFractionDigits: 0 });
        const cards = () => { u.renderCharts(); return u.$('sbCharts').innerHTML; };
        // (1) a richness-1 planet of a faction capital system (mainPlanet MUD-1-1 / ONI-1-1 / USTUR-1-1), Copper Ore at exactly 1
        const withRich = SD.planets.filter(p => p.cat !== 3).map(p => ({ p, body: bodyT(p, 'standard') })).filter(x => x.body && Object.prototype.hasOwnProperty.call(x.body.rich, CARGO));
        const capCands = withRich.filter(x => Number(x.body.rich[CARGO]) === 1 && /^(MUD|ONI|USTUR)-1-1$/i.test(String(x.p.system.mainPlanet || ''))).sort((a, c) => (a.p.key < c.p.key ? -1 : 1));
        const cap = capCands.find(x => tryOn(x.p, 1));
        ok(!!cap, 'a planet of a faction capital system with ' + CARGO + ' at richness 1 takes the extractor (' + capCands.length + ' candidates; ' + (cap ? cap.p.system.name + ' ' + cap.p.planet.name : 'none') + ')');
        if (cap) {
            const e = expectOf(), g = gotOf();
            ok(g.o.mode === 'chain' && same(e.m, g.m), '(1) richness 1: every ledger row equals the expectation (extractor raw x 1 + the hub\'s passive rows, fuel ' + e.fuel + ')', show(g.m) + ' vs ' + show(e.m));
            const exRaw = R1024(EXT.chainExtract.find(x => x.r === CARGO).ps), hubRaw = u.plan.items.filter(i => i.b.comesWithStake).reduce((a, i) => a + R1024(((rowOf(i.b).extract || []).find(x => x.r === CARGO) || { ps: 0 }).ps), 0);
            ok(!e.over && e.m.get(CARGO) === exRaw + hubRaw, '    at richness 1 the copper row is the building\'s own rate.raw ' + exRaw + ' + the hub\'s ' + hubRaw + ' (no scaling, under the ceiling)', e.m.get(CARGO));
            const h = cards();
            ok(h.includes('data-ceil="under"') && h.includes('Raw extraction ' + ph(e.N) + ' of ' + ph(e.C) + ' per hour') && h.includes('room for ' + ph(e.C - e.N) + ' more per hour'), '    the card\'s ceiling line: "Raw extraction ' + ph(e.N) + ' of ' + ph(e.C) + ' per hour", under, room left', (/<p class="sb-ceil[^]*?<\/p>/.exec(h) || [''])[0]);
            // (review item 1) the value the visitor reads on the Fuel row: the chain's integer net / 1,024 (processors and fuel
            // included) - a card built from the capped extraction would print 0 here
            const fuelTxt = (/<span class="ch-lbl"[^>]*>Fuel<\/span>[^]*?<span class="ch-val (\w+)">([^<]*)<\/span>/.exec(h) || []);
            ok(e.m.get('Fuel') < 0 && fuelTxt[1] === 'neg' && fuelTxt[2] === numT(e.m.get('Fuel') / 1024), '    the card\'s Fuel row reads ' + numT(e.m.get('Fuel') / 1024) + ' per second (the expectation ' + e.m.get('Fuel') + ' / 1,024)', fuelTxt.slice(1).join(' '));
            ok(/Fuel burn <small>1 Fuel per 500 raw extracted, rounded up per 1,024 s<\/small>/.test(h) && !/estimate|before richness and the tier cap|431 of 431/.test(h) && /Net production per second/.test(h) && !/per tick/.test(h), '    the fuel line states the rule (no "estimate", no "before richness and the tier cap", no fit count) and the card says per second');
            // (6) an extractor for a cargo the chain body lacks: 0 with its reason, never the base rate
            const lack = SD.buildings.find(x => x.chain && x.tier === 1 && window.StakeTiles.kindOf(x) === 'extractor' && (x.chainExtract || []).length === 1 && !Object.prototype.hasOwnProperty.call(cap.body.rich, x.chainExtract[0].r));
            ok(!!lack, 'positive control: an extractor for a cargo ' + cap.p.planet.name + ' does not hold on chain (' + (lack && lack.name) + ')');
            if (lack) {
                const before = expectOf().m;
                u.plan.items.push({ uid: 990001, b: lack, cell: null });   // as a loaded on-chain stake could hold it
                const g2 = gotOf(), row = g2.o.ledger.find(x => x.cargo === lack.chainExtract[0].r), h2 = cards();
                ok(!!row && row.noYield === true && row.net === 0 && same(before, g2.m) && g2.o.noYield.includes(row.cargo) && /yields nothing/.test(h2), '    it shows as a 0 row with "yields nothing", and every other row is unchanged', row);
                window.StakeOutput = undefined;
                const rb = u.compute().out.ledger.find(x => x.id === row.id);
                window.StakeOutput = STAKE_OUTPUT;
                ok(!!rb && rb.net > 0, '    control: on base rates the same row would read +' + (rb && rb.net) + ' - so the 0 is the chain body, not a missing building');
                u.plan.items.pop();
            }
            // (5) without the module / the bodies bundle: base rates as before, and one visible line that says so
            window.StakeOutput = undefined;
            const b5 = u.compute().out, h5 = cards();
            const baseCu = u.plan.items.reduce((a, i) => a + ((u.extOf(i.b).find(([k]) => k === 'copper-ore') || [0, 0])[1]), 0);
            ok(b5.mode === 'base' && b5.why === 'module' && Math.abs(b5.ledger.find(x => x.id === 'copper-ore').net - baseCu) < 1e-12 && (h5.match(/Base rates: without the planet's richness and its ceiling \(Utils\/StakeOutput\.js did not load\)/g) || []).length === 1 && /on base rates/.test(h5) && !/data-ceil/.test(h5), '(5) without Utils/StakeOutput.js: base rates (copper ' + baseCu + ' per second), one line saying so, no ceiling line');
            window.StakeOutput = STAKE_OUTPUT; window.stakeBodies = undefined;
            const b6 = u.compute().out, h6 = cards();
            ok(b6.mode === 'base' && b6.why === 'bodies' && /Base rates: without the planet's richness and its ceiling \(Data\/stake-bodies-data\.js did not load\)/.test(h6), '(5) without Data/stake-bodies-data.js: the same, naming the bodies bundle');
            window.stakeBodies = STAKE_BODIES;
            ok(u.compute().out.mode === 'chain', '    and with both back the plan is on the chain\'s rules again');
            // (browser drive item 9) the catalogue card of the extractor on THIS planet: one building's rate after richness,
            // before the ceiling, from the chain row and the bundle; the base rate in the hover; base mode keeps the base rate
            const exPs = EXT.chainExtract.find(x => x.r === CARGO).ps, baseV = (EXT.resourceExtractionRate || {})['copper-ore'];
            const hereT = ri => Number(BigInt(R1024(exPs)) * ri / Q48) / 1024;
            const catLine = () => { u.renderCatalogue(); const c = u.$('sbCatList').innerHTML.split('class="sb-bcard').find(x => x.includes('data-id="' + EXT.id + '"')) || ''; return (/<div class="sb-bline">([^]*?)<\/div>/.exec(c) || ['', ''])[1]; };
            const c1 = catLine(), want1 = '+' + numT(hereT(richIntT(cap.body.rich[CARGO]))) + ' ' + CARGO;
            ok(c1.includes('class="sb-here"') && c1.includes('>' + want1 + '</span>') && c1.includes('title="base +' + numT(baseV) + ' per second; at richness 1 on this planet'), '(9) catalogue card at richness 1: "' + want1 + '", base +' + numT(baseV) + ' in the hover', c1);
            window.StakeOutput = undefined;
            const c1b = catLine();
            window.StakeOutput = STAKE_OUTPUT;
            ok(c1b === '+' + numT(baseV) + ' ' + CARGO, '    on base rates (no module) the card keeps the base rate, no hover: "' + c1b + '"');
            // (review item 7) a saved tier is validated as openStake validates a read's
            const restoreWith = s => { localStorage.setItem('csx.stakePlan', JSON.stringify(s)); u.plan = null; let err = ''; try { u.restore(); u.renderAll(); } catch (e2) { err = e2.message; } localStorage.removeItem('csx.stakePlan'); return err; };
            let err7 = restoreWith({ key: cap.p.key, tier: '3', kind: 'standard', ids: [] });
            ok(!err7 && u.plan && u.plan.tier === 3 && u.compute().out.mode === 'chain', '(7) a saved tier "3" (a string) restores as tier 3 on the chain\'s rules', err7 || (u.plan && u.plan.tier + ' ' + u.compute().out.mode + ' ' + u.compute().out.why));
            const bad7 = [9, '<img src=x onerror=alert(1)>', -1, 2.5, null].map(t => { const e7 = restoreWith({ key: cap.p.key, tier: t, kind: '<b>', ids: [] }); return { t, e7, tier: u.plan && u.plan.tier, kind: u.plan && u.plan.kind }; });
            ok(bad7.every(x => !x.e7 && x.tier === 1 && x.kind === 'standard'), '    a saved tier 9, markup, -1, 2.5 or null (and a kind "<b>") restores as a tier 1 standard stake, no throw in the render', JSON.stringify(bad7));
            setPlan(cap.p, 1);
        }
        // (2) the same extractor on the richest planet for copper
        const rich = withRich.slice().sort((a, c) => Number(c.body.rich[CARGO]) - Number(a.body.rich[CARGO]) || (a.p.key < c.p.key ? -1 : 1)).find(x => tryOn(x.p, 5));
        ok(!!rich && Number(rich.body.rich[CARGO]) > 1, 'a rich planet takes it on a tier 5 stake, whose ceiling it stays under (' + (rich ? rich.p.system.name + ' ' + rich.p.planet.name + ', ' + CARGO + ' richness ' + rich.body.rich[CARGO] : 'none') + ')');
        if (rich) {
            const e = expectOf(), g = gotOf();
            const exRaw = BigInt(R1024(EXT.chainExtract.find(x => x.r === CARGO).ps)), ri = richIntT(rich.body.rich[CARGO]);
            const hubCu = u.plan.items.filter(i => i.b.comesWithStake).reduce((a, i) => a + BigInt(R1024(((rowOf(i.b).extract || []).find(x => x.r === CARGO) || { ps: 0 }).ps)) * ri / Q48, 0n);
            ok(g.o.mode === 'chain' && !e.over && same(e.m, g.m) && e.m.get(CARGO) === Number(exRaw * ri / Q48 + hubCu) && e.m.get(CARGO) > Number(exRaw), '(2) richness ' + rich.body.rich[CARGO] + ', under the tier 5 ceiling: every ledger row equals the expectation; copper = floor(' + exRaw + ' x richness) + the hub\'s = ' + e.m.get(CARGO) + ' per 1,024 s', show(g.m) + ' vs ' + show(e.m));
            // (3) over the ceiling: a tier 1 stake on the same planet, the same extractor until the expectation says capped
            tryOn(rich.p, 1);
            let n = 1; while (!expectOf().over && n < 40 && u.addBuilding(EXT.id, false)) n++;
            const e3 = expectOf(), g3 = gotOf(), h3 = cards();
            ok(e3.over && g3.o.isCapped && same(e3.m, g3.m), '(3) ' + n + ' extractors over the ceiling (' + e3.N + ' > ' + e3.C + ' per 1,024 s): every row equals the expectation, scaled to its share', show(g3.m) + ' vs ' + show(e3.m));
            // (browser drive item 8) over: the ceiling figure first, then what the extractors would make; no "N of C" with N > C,
            // and "nothing but rounding" (each raw is floored on its own, so one more extractor can move the total by a unit)
            const cl3 = (/<p class="sb-ceil[^]*?<\/p>/.exec(h3) || [''])[0], at3 = 'At this planet\'s tier 1 claim ceiling: ' + ph(e3.C) + ' per hour.', mk3 = 'The extractors would make ' + ph(e3.N) + ';';
            ok(cl3.includes('data-ceil="over"') && cl3.includes(at3) && cl3.includes(mk3) && cl3.indexOf(at3) < cl3.indexOf(mk3) && /every raw is scaled to its share \(\d+(\.\d)?%\)/.test(cl3) && /Another extractor adds nothing but rounding\./.test(cl3) && !/Raw extraction|add nothing here| of [\d,]+ per hour/.test(cl3) && (cl3.match(/<br>/g) || []).length === 2, '    the card says so in three short lines, the ceiling first: "' + at3 + '" / "' + mk3 + ' ..." / "... nothing but rounding"', cl3);
            // one more extractor adds nothing to the stake: the capped total stays at the ceiling (copper takes a larger SHARE
            // of it, the hub's other raws a smaller one - each cargo is floored on its own, so the total is C minus < 1 per cargo)
            const o3 = g3.o; u.addBuilding(EXT.id, false); const e4 = expectOf(), o4 = gotOf().o;
            ok(e4.over && same(e4.m, gotOf().m) && o3.cappedTotal <= e3.C && o4.cappedTotal <= e3.C && o4.cappedTotal > e3.C - o4.ledger.length && o4.fuelRaw === o3.fuelRaw, '    one more extractor adds nothing: raw extraction stays at the ceiling (' + o3.cappedTotal + ' -> ' + o4.cappedTotal + ' of ' + e3.C + '), fuel ' + o4.fuelRaw + ' unchanged; copper\'s share ' + e3.m.get(CARGO) + ' -> ' + e4.m.get(CARGO));
        }
        // the deposit chips carry the chain's richness
        if (rich) { setPlan(rich.p, 1); u.renderPlanetCard(); const pc = u.$('sbPlanetCard').innerHTML; ok(pc.includes('data-rich="chain"') && pc.includes(CARGO + ' richness ' + rich.body.rich[CARGO] + ' on chain'), 'the deposit chips show the chain\'s richness (' + CARGO + ' ' + rich.body.rich[CARGO] + ' on chain)'); }
        if (rich) {
            const bKey = rich.p.system.name + '|' + rich.p.planet.name, bRow = SB.bodies[bKey], ci = Object.keys(bRow.r).find(i => SB.meta.cargo[+i] === CARGO), v0 = bRow.r[ci];
            const exPs = EXT.chainExtract.find(x => x.r === CARGO).ps, baseV = (EXT.resourceExtractionRate || {})['copper-ore'];
            // (browser drive item 9) the catalogue card on the rich planet: one building's rate there, from the chain row and the bundle
            setPlan(rich.p, 1); u.renderCatalogue();
            const card = u.$('sbCatList').innerHTML.split('class="sb-bcard').find(x => x.includes('data-id="' + EXT.id + '"')) || '';
            const want9 = '+' + numT(Number(BigInt(R1024(exPs)) * richIntT(v0) / Q48) / 1024) + ' ' + CARGO;
            ok(Number(v0) > 1 && card.includes('>' + want9 + '</span>') && card.includes('title="base +' + numT(baseV) + ' per second; at richness ' + v0 + ' on this planet') && !card.includes('>+' + numT(baseV) + ' ' + CARGO + '<'), '(9) catalogue card at richness ' + v0 + ': "' + want9 + '" (base +' + numT(baseV) + ' only in the hover)', (/<div class="sb-bline">[^]*?<\/div>/.exec(card) || [''])[0]);
            // (review item 4) a richness that arrives as the chain's integer STRING shows as its decimal, on the chips and in the tip
            const asInt = richIntT(v0).toString(), dec = String(+(Number(BigInt(asInt)) / 2 ** 48).toFixed(6));
            bRow.r[ci] = asInt;
            let pc4 = '', tip4 = '';
            try { u._pg = null; u.renderPlanetCard(); pc4 = u.$('sbPlanetCard').innerHTML; tip4 = u.richHere(EXT, 'copper-ore', baseV); } finally { bRow.r[ci] = v0; }
            ok(dec === String(v0) && pc4.includes(CARGO + ' richness ' + dec + ' on chain') && pc4.includes('<span class="rval">' + dec + '</span>') && tip4.includes('at richness ' + dec + ',') && !(pc4 + tip4).includes(asInt), '(4) richness as the integer string ' + asInt + ': the chip and the tip read ' + dec, (/title="Copper Ore[^"]*"/.exec(pc4) || [''])[0] + ' | ' + tip4);
            // (review item 6) a cargo at richness 0 on the planet: a 0 row with its reason, as a missing cargo's
            bRow.r[ci] = 0;
            let row6 = null, h6 = '';
            try { setPlan(rich.p, 5); u.addBuilding(EXT.id, false); row6 = u.compute().out.ledger.find(x => x.cargo === CARGO); h6 = cards(); } finally { bRow.r[ci] = v0; }
            const r6 = h6.slice(h6.indexOf('Net production'), h6.indexOf('Build timeline')).split('<div class="ch-row').find(x => x.includes('>' + CARGO + '</span>')) || '';
            ok(!!row6 && row6.net === 0 && row6.zeroRich === true && !row6.noYield && r6.includes('richness 0 on this planet: yields nothing') && r6.includes(' noyield'), '(6) Copper Ore at richness 0 (made-up body): a 0 row that says "richness 0 on this planet: yields nothing"', JSON.stringify(row6) + ' | ' + r6);
            setPlan(rich.p, 5); u.addBuilding(EXT.id, false);
            ok(!u.compute().out.ledger.some(x => x.zeroRich) && !/richness 0 on this planet/.test(cards()), '    control: with the real richness ' + v0 + ' no row says so');
        }
        // (review item 3) a CULTIVATION plan reads the planet's cultivation ceiling: a planet whose tier 1 standard and
        // cultivation ceilings differ, enough extractors to pass the cultivation one; the expected ceiling from the bundle's cult row
        {
            const cands = withRich.filter(x => { const r = SB.bodies[x.p.system.name + '|' + x.p.planet.name]; return r && Array.isArray(r.cult) && Array.isArray(r.std) && r.cult[0] != null && r.std[0] != null && String(r.cult[0]) !== String(r.std[0]); }).sort((a, c) => (a.p.key < c.p.key ? -1 : 1));
            const cu = cands[0];
            ok(!!cu, 'positive control: a planet with ' + CARGO + ' whose tier 1 standard and cultivation ceilings differ (' + cands.length + ' candidates; ' + (cu ? cu.p.system.name + ' ' + cu.p.planet.name : 'none') + ')');
            if (cu) {
                setPlan(cu.p, 1, 'cultivation');
                let n = 0; while (!expectOf().over && n < 200) { u.plan.items.push({ uid: 991000 + n, b: EXT, cell: null }); n++; }   // as a loaded on-chain stake could hold them
                const e = expectOf(), g = gotOf(), r = SB.bodies[cu.p.system.name + '|' + cu.p.planet.name];
                const Cc = Number(BigInt(r.cult[0]) * 1024n / 86400n), Cs = Number(BigInt(r.std[0]) * 1024n / 86400n), h = cards();
                ok(e.over && e.C === Cc && Cc !== Cs && g.o.mode === 'chain' && g.o.ceiling === Cc && same(e.m, g.m), '(3c) tier 1 cultivation plan, ' + n + ' extractors: the ceiling is the cultivation one ' + Cc + ' per 1,024 s (standard ' + Cs + '), every row equals the expectation', 'ceiling ' + g.o.ceiling + ' | ' + show(g.m) + ' vs ' + show(e.m));
                ok(h.includes('At this planet\'s tier 1 cultivation ceiling: ' + ph(Cc) + ' per hour.'), '    and the card names the cultivation ceiling, ' + ph(Cc) + ' per hour');
            }
        }
        // (browser drive item 10) a cultivation stake starts with its cultivation hub as a standard stake starts with its central
        // hub: on every planet and tier, on a kind switch, on restore of a saved plan (whose ids never hold the hub); and it
        // cannot be removed. (Not reproduced in this harness on 2026-12-07 - this check holds the behaviour.)
        {
            const SKs = window.StakeTiles.kindOf, hubOf = want => u.plan.items.filter(i => i.b.comesWithStake && SKs(i.b) === want);
            let n10 = 0; const bad10 = [];
            for (const p of SD.planets.filter(x => x.cat !== 3)) for (const t of [1, 2, 3, 4, 5]) {
                setPlan(p, t, 'cultivation'); n10++;
                if (u.plan.items.length !== 1 || hubOf('cultivation_hub').length !== 1 || hubOf('cultivation_hub')[0].b.tier !== t) bad10.push(p.key + ' T' + t + ': ' + u.plan.items.map(i => i.b.id).join(','));
            }
            ok(n10 > 0 && !bad10.length, '(10) a cultivation stake starts with exactly one cultivation hub of its tier on every planet and tier (' + n10 + ' plans)', bad10.slice(0, 3).join(' | '));
            const pk = (cap || rich || {}).p || SD.planets.find(x => x.cat !== 3);
            setPlan(pk, 1); u.setKind('cultivation');
            const sw = hubOf('cultivation_hub'), swC = hubOf('central_hub');
            const uid = sw[0] && sw[0].uid; if (uid != null) u.removeItem(uid);
            ok(sw.length === 1 && !swC.length && u.plan.items.some(i => i.uid === uid), '    a switch standard -> cultivation swaps the central hub for the cultivation hub, and removing it is refused', u.plan.items.map(i => i.b.id).join(','));
            localStorage.setItem('csx.stakePlan', JSON.stringify({ key: pk.key, tier: 2, kind: 'cultivation', ids: [] })); u.plan = null; u.restore(); localStorage.removeItem('csx.stakePlan');
            ok(!!u.plan && u.plan.kind === 'cultivation' && hubOf('cultivation_hub').length === 1 && hubOf('cultivation_hub')[0].b.tier === 2, '    a saved tier 2 cultivation plan (no hub in its ids) restores with its tier 2 cultivation hub', u.plan && u.plan.items.map(i => i.b.id).join(','));
        }
        // (review item 5) the PNG says which production figures it shows: the strings handed to the canvas, chain and base mode
        if (cap) {
            const png = async () => {
                const said = [], ce = document.createElement, img = global.Image;
                const ctx = new Proxy({ fillText: t => said.push(String(t)) }, { get: (o, k) => (k in o ? o[k] : () => {}), set: () => true });
                document.createElement = tag => (tag === 'canvas' ? { width: 0, height: 0, getContext: () => ctx, toDataURL: () => 'data:' } : tag === 'a' ? { click() {} } : ce(tag));
                global.Image = function () { const im = this; Object.defineProperty(im, 'src', { set() { setTimeout(() => im.onerror && im.onerror(), 0); } }); };
                try { await u.exportPNG(); } finally { document.createElement = ce; global.Image = img; }
                return said;
            };
            setPlan(cap.p, 1); u.addBuilding(EXT.id, false);
            const s1 = await png(), foot1 = s1.find(t => /^Generated by/.test(t)) || '';
            ok(foot1.includes('figures from the on-chain building table') && foot1.includes('production after this planet\'s richness and its tier 1 ceiling, as the chain computes it') && s1.includes('PRODUCTION PER SECOND'), '(5) PNG on the chain\'s rules: the footer says "production after this planet\'s richness and its tier 1 ceiling"', foot1);
            window.StakeOutput = undefined;
            let s2; try { s2 = await png(); } finally { window.StakeOutput = STAKE_OUTPUT; }
            const foot2 = s2.find(t => /^Generated by/.test(t)) || '';
            ok(foot2.includes('production at base rates: without the planet\'s richness and its ceiling (Utils/StakeOutput.js did not load)') && !foot2.includes('as the chain computes it') && s2.includes('PRODUCTION PER SECOND, BASE RATES'), '    on base rates: "production at base rates: without the planet\'s richness and its ceiling (...)" and the column says base rates', foot2);
        }
    }

    // ---------------------------------------------------------------- NG negative control
    console.log('\n[NG] negative control: ring growth compiled out');
    const needle = 'this.plan.rings = res.rings = ringsFor(count);';
    ok(CONSTRUCTION.includes(needle), 'positive control: the line that grows the pad is in the source');
    const SAB = CONSTRUCTION.replace(needle, 'this.plan.rings = res.rings = 3;');
    ok(SAB !== CONSTRUCTION, 'the sabotaged source differs');
    const bn = await newBuilder(SAB);
    const rn = bn.openStake(BIG.a);
    ok(rn && rn.overflow > 0 && rn.placed < rn.total - rn.missing, 'WITHOUT ring growth the biggest stake overflows (overflow ' + (rn && rn.overflow) + ') - so the PASS lines above are the growth, not luck');
    const small = bn.openStake(SMALL.a);
    ok(small && small.overflow === 0, 'and the small stake still fits with it off (control: the sabotage only bites stakes over 37)');
    const tNeedle = 'if (b.tier > tier) res.offTier += q;';
    ok(CONSTRUCTION.includes(tNeedle), 'positive control: the off-tier line is in the source');
    const trSab = trRun(await newBuilder(CONSTRUCTION.replace(tNeedle, 'if (b.tier !== tier) res.offTier += q;')));
    ok(trSab.length > 0, 'WITH the old rule (any other tier is off-tier) the [TR] check fails on ' + trSab.length + ' stakes - so its PASS is the new rule');

    console.log('\n' + pass + ' passed, ' + fail + ' failed');
    process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAIL  the check crashed: ' + (e && e.stack || e)); process.exit(1); });
