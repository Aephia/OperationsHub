#!/usr/bin/env node
// crafting-hab-check.js - the Crafting Hab Explorer's model against the CHAIN (2026-12-02).
// Owner rule: the on chain is always right. The page used to show the export's figures; this check holds the model
// to the chain's hab tables and to the habs players have actually placed.
//
//   1. the generated table (Data/crafting-hab-chain-data.js) against the chain snapshot it was made from, read here
//      independently (Data/c4-live/config/*.json), and the generator's own --check
//   2. the model with the table: what a hab holds, what each building takes, no job from storage, station speed
//   3. builds by hand: slots counted with the core, over capacity, jobs, storage
//   4. every placed hab on chain (Data/c4-live/habs-placed.json): the model's slots, storage and jobs for its
//      buildings are the chain's, and the model does not call a real hab over capacity
//   5. the model WITHOUT the table is the export alone (the Command Deck suites run that path)
//   6. the Command Deck's job lanes from a hab build
//   7. the pages: name, script order, no old name left where a player reads it
//
//   node Test/crafting-hab-check.js < /dev/null   exit 0 = all PASS; exit 3 = model PASS but no chain files on this machine
//   node Test/crafting-hab-check.js --mutants     each sabotage of the model must make a check fail
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');   // this machine checks out CRLF
const MODEL_SRC = read('HubExplorer/hub-model.js');
const CFG = path.join(ROOT, 'Data/c4-live/config'), PLACED = path.join(ROOT, 'Data/c4-live/habs-placed.json');

function loadModel(src) { const w = {}; new Function('window', src)(w); return w.HubModel; }
function loadDeck() { const w = { CommandDeck: {} }; try { new Function('window', 'document', 'localStorage', read('CommandDeck/deck-model.js'))(w, undefined, undefined); } catch (e) { return null; } return w.CommandDeck && (w.CommandDeck.Empire || null); }

function run(modelSrc, quiet) {
    let pass = 0, fail = 0; const failed = [];
    const check = (label, ok, got) => { if (ok) pass++; else { fail++; failed.push(label); } if (!quiet) console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (got === undefined ? '' : ': ' + (typeof got === 'string' ? got : JSON.stringify(got)))); };
    const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    let HubModel;
    try { HubModel = loadModel(modelSrc); } catch (e) { check('hub-model.js loads', false, String(e)); return { pass, fail, failed, chain: false }; }
    const hab = require(path.join(ROOT, 'Data/crafting-hab-data.js')), recipes = require(path.join(ROOT, 'Data/recipes-data.js')), resources = require(path.join(ROOT, 'Data/resources-data.js'));
    const habData = hab.habs ? hab : (hab.craftingHabData || global.craftingHabData), rec = (recipes.recipes || (recipes.rawRecipeData && recipes.rawRecipeData.recipes)), res = (resources.resources || (resources.resourcesData && resources.resourcesData.resources));
    const T = require(path.join(ROOT, 'Data/crafting-hab-chain-data.js'));
    const M = new HubModel(habData, rec, res, T), X = new HubModel(habData, rec, res);
    const it = id => M.byId.get(id);
    check('positive control: the model loads the 14 hab buildings and the hab recipes', M.items.filter(i => !i.fromRecipeOnly).length === 14 && M.recipes.length >= 14, [M.items.length, M.recipes.length]);
    check('the table was taken up: every hab, station and storage is marked as chain figures', M.chain === T && M.items.filter(i => !i.fromRecipeOnly).every(i => i.fromChain === true));

    // ---- 1. the generated table against the snapshot, read independently
    const haveCfg = fs.existsSync(path.join(CFG, 'crafting_habs.json')) && fs.existsSync(path.join(CFG, 'hab_buildings.json'));
    if (haveCfg) {
        const CH = JSON.parse(fs.readFileSync(path.join(CFG, 'crafting_habs.json'), 'utf8')).rows, CB = JSON.parse(fs.readFileSync(path.join(CFG, 'hab_buildings.json'), 'utf8')).rows;
        const tierNo = { one: 1, two: 2, three: 3, four: 4, five: 5 };
        check('a hab holds what the chain\'s hab table says, tier by tier (65 / 487 / 2,049 / 8,193 / 32,769 on 2026-12-02)', CH.length === 5 && CH.every(r => { const i = M.items.find(x => x.kind === 'hab' && x.tier === tierNo[r.tier]); return i && i.capacity === r.slots; }), M.ladders.hab.map(h => h.capacity));
        const bad = [];
        CB.forEach(r => { const i = M.items.find(x => x.name === r.name); if (!i) { bad.push('missing ' + r.name); return; } const want = [r.slots, Number(r.resourceCapacityRaw), r.jobCapacity, Number(r.constructionDurationSeconds)], got = [i.slots, i.storage, i.jobs, i.installTime]; if (!eq(want, got)) bad.push(r.name + ' ' + JSON.stringify(got) + ' != ' + JSON.stringify(want)); if (i.kind === 'station' && Math.abs(i.speed * Number(r.modifiers.speed.value) - 1) > 1e-9) bad.push(r.name + ' speed ' + i.speed); if (!eq(Object.entries(i.cost).sort(), r.constructionCost.map(c => [c.cargo.toLowerCase().replace(/[^a-z0-9]+/g, '-'), Number(c.quantityRaw)]).sort())) bad.push(r.name + ' cost'); });
        check('all ' + CB.length + ' buildings: slots, storage, jobs, install time, cost and station speed are the chain\'s', CB.length === 14 && !bad.length, bad.slice(0, 4));
        const g = cp.spawnSync(process.execPath, [path.join(ROOT, 'RefreshData/crafting-hab-chain.mjs'), '--check'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        check('the data file on disk is what the generator makes from the snapshot today (--check)', g.status === 0, (g.stderr || '').trim().split('\n').pop());
    }

    // ---- 2. the model with the table
    check('a Tier 1 hab holds 65 slots and its own core building takes 3 of them', it('hab-t1').capacity === 65 && it('hab-t1').slots === 3, [it('hab-t1').capacity, it('hab-t1').slots]);
    check('stations take 8 / 64 / 216 / 512 slots', eq(M.ladders.station.map(s => s.slots), [8, 64, 216, 512]), M.ladders.station.map(s => s.slots));
    check('cargo storage gives no job at any tier (the export said +0 / +1 / +1 / +2 / +3)', eq(M.ladders.storage.map(s => s.jobs), [0, 0, 0, 0, 0]) && eq(X.ladders.storage.map(s => s.jobs), [0, 1, 1, 2, 3]), [M.ladders.storage.map(s => s.jobs), X.ladders.storage.map(s => s.jobs)]);
    check('station speed is 1 / the chain\'s time multiplier: XXS 1, XS 64/51, S 64/43, M 2', eq(M.ladders.station.map(s => Number(s.speed.toFixed(4))), [1, 1.2549, 1.4884, 2]), M.ladders.station.map(s => s.speed));
    check('stations and storage ask for the Hab Assets research node; the M station also for Medium Crafting; a hab for none', it('hab-crafting-station-xxs').research.map(n => n.name).join() === 'Hab Assets' && it('hab-crafting-station-m').research.map(n => n.name).join() === 'Medium Crafting,Hab Assets' && it('hab-cargo-storage-t1').research.map(n => n.name).join() === 'Hab Assets' && it('hab-t3').research.length === 0, it('hab-crafting-station-m').research.map(n => n.name));

    // ---- 3. builds by hand
    const plan = list => M.plan(list.map(([id, qty]) => ({ id, qty })));
    const a = plan([['hab-t1', 1], ['hab-crafting-station-xxs', 7]]);
    check('Tier 1 + 7 XXS stations: 3 + 56 = 59 of 65 slots, 8 jobs, 1,000 storage', a.slotsUsed === 59 && a.capacity === 65 && a.jobs === 8 && a.storage === 1000, [a.slotsUsed, a.capacity, a.jobs, a.storage]);
    const b = plan([['hab-t1', 1], ['hab-crafting-station-xxs', 8]]);
    check('Tier 1 + 8 XXS stations: 67 slots is over 65 (the core counts; without it 64 would fit)', b.slotsUsed === 67 && b.slotsUsed > b.capacity, [b.slotsUsed, b.capacity]);
    const c = plan([['hab-t2', 1], ['hab-crafting-station-xs', 7], ['hab-cargo-storage-t2', 6]]);
    check('Tier 2 + 7 XS stations + 6 T2 storage: 8 + 448 + 12 = 468 of 487, 15 jobs (storage adds none), 11,000 storage', c.slotsUsed === 468 && c.capacity === 487 && c.jobs === 15 && c.storage === 11000, [c.slotsUsed, c.capacity, c.jobs, c.storage]);
    const d = plan([['hab-t1', 2]]);
    check('two core buildings in a Tier 1 hab (two placed habs are built so): 6 of 65 slots, 2 jobs, 2,000 storage, throughput 2, and ONE hab to craft', d.slotsUsed === 6 && d.capacity === 65 && d.jobs === 2 && d.storage === 2000 && d.throughput === 2 && d.habQty === 2 && JSON.stringify(d.recipesForPlanner) === JSON.stringify([{ id: 'hab-t1', qty: 1 }]), [d.slotsUsed, d.capacity, d.jobs, d.storage, d.throughput, d.recipesForPlanner]);
    check('no hab chosen: no capacity, stations still counted', (() => { const p = plan([['hab-crafting-station-xs', 2]]); return p.capacity === null && p.slotsUsed === 128; })());
    const f1 = M.fits(it('hab-t1')), f3 = M.fits(it('hab-t3'));
    check('what fits beside the core: Tier 1 takes 7 XXS (8 jobs, 6 slots left) and no XS; Tier 3 takes 3 M (16 jobs)', f1[0].n === 7 && f1[0].jobs === 8 && f1[0].left === 6 && f1[1].n === 0 && f3[3].n === 3 && f3[3].jobs === 16, [f1.map(f => f.n), f3.map(f => f.n)]);

    // ---- 4. every placed hab
    let chain = haveCfg;
    if (fs.existsSync(PLACED)) {
        const P = JSON.parse(fs.readFileSync(PLACED, 'utf8')), built = P.habs.filter(h => h.all > 0);
        const byName = new Map(M.items.map(i => [i.name, i]));
        const bad = []; let over = 0, full = 0;
        built.forEach((h, n) => {
            if (h.b.some(x => !byName.has(x.name))) { bad.push('hab ' + n + ': unknown building'); return; }
            const p = M.plan(h.b.map(x => ({ id: byName.get(x.name).id, qty: x.qty })));
            if (p.slotsUsed !== h.all || p.capacity !== h.cap || p.storage !== h.capacity || p.jobs !== h.jobsSum || p.jobs < h.availableJobSlots) bad.push('hab ' + n + ' model ' + JSON.stringify([p.slotsUsed, p.capacity, p.storage, p.jobs]) + ' chain ' + JSON.stringify([h.all, h.cap, h.capacity, h.jobsSum, h.availableJobSlots]));
            if (p.slotsUsed > p.capacity) over++; if (p.slotsUsed === p.capacity) full++;
        });
        check('positive control: the placed-hab read has habs with buildings, some with cargo storage', built.length >= 10 && built.some(h => h.b.some(x => /Cargo Storage/.test(x.name))), built.length);
        check('all ' + built.length + ' placed habs: the model\'s slots, capacity, storage and jobs are the chain\'s; free jobs never exceed the model\'s jobs', !bad.length, bad.slice(0, 3));
        check('the model calls no placed hab over capacity (core counted)', over === 0, { over, exactlyFull: full });
        // the rule the page dropped: were the core NOT counted, would real habs tell? (a hab that is full only with the core)
        check('the core counting is visible on chain: at least one placed hab is exactly full with its core counted', full >= 1, full);
        // the stronger sign, re-counted here from the read itself: Tier 1 habs stop at the XXS count that fits WITH the core
        const t1 = built.filter(h => h.tier === 'one'), xq = h => h.b.filter(x => /Station XXS$/.test(x.name)).reduce((t, x) => t + x.qty, 0), most = Math.max(...t1.map(xq));
        check('Tier 1 habs on chain stop at 7 XXS stations (what fits with the core), never the 8 that would fit without it; the data file says the same', most === 7 && T.placed && T.placed.tier1.mostXxsStations === 7 && T.placed.tier1.habsWithThatMany === t1.filter(h => xq(h) === 7).length && T.placed.tier1.xxsThatFitCountingCore === 7 && T.placed.tier1.xxsThatFitWithoutCore === 8, [most, T.placed && T.placed.tier1]);
        check('the data file counts the placed habs with more than one core as the read has them', T.placed.habsWithMoreThanOneCore === built.filter(h => h.b.some(x => /^Crafting Hab Tier/.test(x.name) && x.qty > 1)).length && T.placed.habsWithMoreThanOneCore >= 1, T.placed.habsWithMoreThanOneCore);
        // a read that contradicts the page's rules must not be published
        const os = require('os'), tmp = path.join(os.tmpdir(), 'habs-placed-tampered-' + process.pid + '.json');
        const bad1 = JSON.parse(JSON.stringify(P)); const v = bad1.habs.find(h => h.all > 0); v.all = v.cap + 1;
        fs.writeFileSync(tmp, JSON.stringify(bad1));
        const g1 = cp.spawnSync(process.execPath, [path.join(ROOT, 'RefreshData/crafting-hab-chain.mjs'), '--check', '--placed', tmp], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        const bad2 = JSON.parse(JSON.stringify(P)); const w = bad2.habs.find(h => h.b.some(x => /Cargo Storage/.test(x.name))); w.availableJobSlots = w.jobsSum + 1;
        fs.writeFileSync(tmp, JSON.stringify(bad2));
        const g2 = cp.spawnSync(process.execPath, [path.join(ROOT, 'RefreshData/crafting-hab-chain.mjs'), '--check', '--placed', tmp], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        fs.unlinkSync(tmp);
        check('the generator refuses a placed-hab read with a hab over its slots, and one with a job storage would explain', g1.status === 1 && /REFUSED: 1 placed habs hold more than their slots/.test(g1.stderr) && g2.status === 1 && /REFUSED: 1 placed habs have more free jobs/.test(g2.stderr), [g1.status, g2.status, (g1.stderr || '').slice(0, 60)]);
    } else chain = false;

    // ---- 5. without the table: the export alone
    const xa = X.plan([{ id: 'hab-t1', qty: 1 }, { id: 'hab-crafting-station-xxs', qty: 1 }]);
    check('without the chain table the model is the export as before: no capacity field, hab slots 3 as the limit, core not counted', X.chain === null && X.byId.get('hab-t1').capacity === undefined && xa.capacity === 3 && xa.slotsUsed === 8, [xa.capacity, xa.slotsUsed]);
    check('a table missing a hab tier row, or a building\'s cost list, is not used at all (no half-applied page, no crash)', (() => { const noTier = Object.assign({}, T, { habs: T.habs.filter(h => h.tier !== 3) }); const noCost = Object.assign({}, T, { buildings: T.buildings.map((b, i) => (i === 2 ? Object.assign({}, b, { cost: undefined }) : b)) }); return [noTier, noCost].every(t => { const m = new HubModel(habData, rec, res, t); return m.chain === null && m.items.every(i => !i.fromChain); }); })());
    check('a table that does not name every building is not used at all', (() => { const part = Object.assign({}, T, { buildings: T.buildings.slice(1) }); const m = new HubModel(habData, rec, res, part); return m.chain === null && m.items.every(i => !i.fromChain); })());

    // ---- 6. the Command Deck's lanes
    const Empire = loadDeck();
    if (Empire && Empire.lanesFromHab) {
        const lanes = Empire.lanesFromHab(plan([['hab-t3', 1], ['hab-crafting-station-s', 1], ['hab-cargo-storage-t3', 1]]).rows);
        check('Command Deck lanes: a second core building is a second hab lane', Empire.lanesFromHab(plan([['hab-t1', 2], ['hab-crafting-station-xxs', 1]]).rows).length === 3);
        check('Command Deck lanes for Tier 3 + S station + T3 storage: 4 lanes (hab 1x, three at 64/43), none from storage', lanes.length === 4 && lanes.filter(l => l.kind === 'storage').length === 0 && eq(lanes.map(l => Number(l.speed.toFixed(3))).sort(), [1, 1.488, 1.488, 1.488]), lanes.map(l => [l.kind, l.speed]));
    } else check('Command Deck lanes: deck-model.js could be loaded here', false, 'CommandDeck.Empire not found');

    // ---- 7. the pages
    const page = read('HubExplorer/index.html'), deck = read('CommandDeck/index.html'), land = read('index.html');
    const order = (s, a, b) => s.indexOf(a) !== -1 && s.indexOf(b) !== -1 && s.indexOf(a) < s.indexOf(b);
    check('the hab page loads the chain table before the model, and the app hands it to the model', order(page, 'crafting-hab-chain-data.js', 'hub-model.js') && /window\.craftingHabChain/.test(read('HubExplorer/app.js')));
    check('the Command Deck loads the chain table before the model and hands it over', order(deck, 'crafting-hab-chain-data.js', 'hub-model.js') && /window\.craftingHabChain/.test(read('CommandDeck/deck-empire.js')));
    check('the page is named Crafting Hab Explorer (title, heading, landing card) and "Hub Explorer" is left nowhere a player reads', /<title>[^<]*Crafting Hab Explorer<\/title>/.test(page) && /<h1>Crafting Hab Explorer<\/h1>/.test(page) && /<h2>Crafting Hab Explorer<\/h2>/.test(land) && ![page, land, read('HubExplorer/hub.js'), read('CommandDeck/deck-empire.js'), read('Documentation/module-help-content.js')].some(s => /Hub Explorer/.test(s.replace(/\/\/[^\n]*/g, ''))));
    return { pass, fail, failed, chain };
}

const MUTANTS = [
    ['the core is not counted against the hab', "if ((item.kind !== 'hab' || item.capacity != null) && item.slots != null)", "if (item.kind !== 'hab' && item.slots != null)"],
    ['capacity is the core\'s own slots', "(hab.item.capacity != null ? hab.item.capacity : hab.item.slots)", "hab.item.slots"],
    ['storage keeps the export\'s job bonus', "i.slots = b.slots; i.storage = b.storage; i.jobs = b.jobs;", "i.slots = b.slots; i.storage = b.storage;"],
    ['station speed is the time multiplier itself', "i.speed = 1 / b.timeMultiplier;", "i.speed = b.timeMultiplier;"],
    ['what fits ignores the core', "const room = hab.capacity - (hab.slots || 0);", "const room = hab.capacity;"],
    ['a partial table is used', "if (!own.length || own.some(i => !byName.has(i.name))) return;", "if (!own.length) return; own.splice(0, own.length, ...own.filter(i => byName.has(i.name)));"],
    // (not a mutant: taking a building's slots from the export instead - the two sides agree on them today)
    ['a hab holds what its core takes', "i.capacity = h ? h.capacity : null;", "i.capacity = i.slots;"],
    ['quantity is dropped from the slots', "slotsUsed += item.slots * it.qty;", "slotsUsed += item.slots;"],
    ['a second core adds no throughput', "(hab.item.jobs || 0) * hab.it.qty : 0)", "(hab.item.jobs || 0) : 0)"],
    ['a second core is crafted as a second hab', "qty: item.kind === 'hab' ? 1 : it.qty });", "qty: it.qty });"],
    ['a table missing a hab tier row is half applied', "if (own.some(i => i.kind === 'hab' && !chain.habs.some(h => h.tier === i.tier && h.capacity > 0))) return;", ""]
];

if (process.argv.includes('--mutants')) {
    let killed = 0;
    MUTANTS.forEach(([name, a, b]) => {
        if (MODEL_SRC.split(a).length !== 2) { console.log('TARGET MISSING  ' + name); return; }
        const r = run(MODEL_SRC.replace(a, b), true);
        if (r.fail) { killed++; console.log('killed   ' + name + '  (' + r.failed.length + ' checks fail, first: ' + r.failed[0].slice(0, 70) + ')'); } else console.log('SURVIVED ' + name);
    });
    console.log(killed + ' of ' + MUTANTS.length + ' mutants killed');
    process.exit(killed === MUTANTS.length ? 0 : 1);
}
const r = run(MODEL_SRC, false);
console.log(r.pass + ' passed, ' + r.fail + ' failed' + (r.chain ? '' : ' (no chain files on this machine: sections 1 and 4 did not run)'));
process.exit(r.fail ? 1 : r.chain ? 0 : 3);
