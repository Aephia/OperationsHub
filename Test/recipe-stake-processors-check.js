#!/usr/bin/env node
// recipe-stake-processors-check.js - the "On a claim stake" block of the Recipe Explorer sheet and the claim-stake
// marks of the Resources Explorer (2026-12-06). The families come from Data/stake-processors-data.js (the chain's
// tables, built by RefreshData/stake-processors.mjs); the hub's items are the export's resources and recipe rows.
//   node Test/recipe-stake-processors-check.js          exit 0 = every check PASS
//   node Test/recipe-stake-processors-check.js --neg    negative controls: each sabotage breaks the join or a figure
//                                                       and the checks it names must FAIL; exit 0 = every control bit
// Groups
//   J  the join of 158 families to the hub's items by name (case-insensitive, trimmed): count, every one that did not
//      join, the Gold / Resonium fallback (the chain's names; this export calls them Conductive Alloy / Lunar Resonator)
//   S  the sheet of Connection Assembly (kind "same"), Cargo Container (same inputs, other amounts), one "other inputs"
//      family and one made-only-on-a-stake item: the words, the inputs on each side, units per hour and crew per tier
//   A  a sweep: every family appears on its item's sheet with every tier's units per hour and crew
//   X  no bundle: the sheet is byte-identical to the pre-feature (b187db9) recipe-plan.js sheet, and so is a sheet of an item
//      no family makes WITH the bundle; the Resources Explorer marks are empty
//   R  Resources Explorer: card mark, sheet badge and panel, and the "claim-stake processors that need it" list of a raw
// Every named subject is a fact from the chain tables as the lead read them on 2026-12-06 (see the cases); the sweep
// and the join are computed from the bundle itself, so a re-generated bundle needs no edit unless a named fact moved.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto'), cp = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const NEG = process.argv.includes('--neg');
global.window = global;
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const load = f => require(path.join(ROOT, f));
const D = { recipes: load('Data/recipes-data.js'), resources: load('Data/resources-data.js'), planets: load('Data/planet-data.js'), buildings: load('Data/buildings-data.js') };
const BUNDLE_FILE = 'Data/stake-processors-data.js';
const BUNDLE = load(BUNDLE_FILE);
const bundleHash = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, BUNDLE_FILE))).digest('hex');
global.localStorage = (() => { let s = {}; return { getItem: k => (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, clear: () => { s = {}; } }; })();
global.document = { getElementById: () => null };
global.ChainGraph = class { draw() {} fit() {} };
const SRC = { model: read('ResourcesExplorer/resource-model.js'), view: read('ResourcesExplorer/stake-processors-view.js'),
    explorer: read('ResourcesExplorer/explorer.js'), visual: read('ResourcesExplorer/resource-visual.js') };
load('RecipeExplorer/recipe-model.js');
load('RecipeExplorer/recipe-plan.js');
const RecipeModel = window.RecipeModel, PlannerNow = window.RecipePlanner;

// the committed (HEAD) planner: the sheet "as today"; null when git cannot give it (then group X says so and skips)
let PlannerHead = null;
try {
    // the baseline is the last commit BEFORE the claim-stake block (b187db9), not HEAD: once the block was committed
    // (4760b8d) a HEAD baseline made the positive control X5 fail and X3 / X4 pass for the wrong reason (2026-12-07)
    const BASELINE = 'b187db9';
    const src = cp.execFileSync('git', ['show', BASELINE + ':RecipeExplorer/recipe-plan.js'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const keep = window.RecipePlanner; vm.runInThisContext('(function(){' + src + '\n})()'); PlannerHead = window.RecipePlanner; window.RecipePlanner = keep;
} catch (e) { PlannerHead = null; }

// a class set from source text (the sabotages edit the text); each gets its own vm window
const classes = mut => {
    const s = Object.assign({}, SRC); if (mut) mut(s);
    const box = { window: {}, console }; box.window.window = box.window; vm.createContext(box);
    ['model', 'view', 'explorer', 'visual'].forEach(k => vm.runInContext(s[k], box, { filename: k }));
    return box.window;
};

function suite(mut, label) {
    const fails = []; let n = 0;
    const ck = (name, ok, detail) => { n++; if (!ok) { fails.push(name); if (!NEG) console.log('FAIL  ' + name + (detail !== undefined ? '  <- ' + detail : '')); } else if (!NEG) console.log('PASS  ' + name); };
    const W = classes(mut);
    const copy = x => JSON.parse(JSON.stringify(x));
    const mkRm = bundle => { const rm = new W.ResourceModel(copy(D.resources.resources), copy(D.recipes.recipes), copy(D.planets), copy(D.buildings.buildings)); rm.stakeProcessors(bundle); return rm; };
    const rm = mkRm(BUNDLE), rmNone = mkRm(null);
    global.StakeProcessorsView = W.StakeProcessorsView;
    const planner = (r, planner) => { const m = new RecipeModel(r); const o = Object.create((planner || PlannerNow).prototype); o.m = m; o.rm = r; o.items = []; o.faction = null; o.renderList = () => {}; o.renderPlan = () => {}; o.snd = () => {}; o.history = []; o.research = null; return o; };
    const sheet = (r, id, P) => { const o = planner(r, P); o.overlay = { innerHTML: '', querySelector: () => ({ scrollTop: 0 }) }; o.renderSheet(o.m.byId.get(id)); return o.overlay.innerHTML; };
    const m0 = new RecipeModel(rm);
    const rowOf = name => m0.recipes.find(r => r.baseName === name && !r.isAlternative) || m0.recipes.find(r => r.baseName === name);
    const famOf = key => BUNDLE.families.find(f => f.key === key);
    const num = x => Number(x).toLocaleString('en-US', { maximumFractionDigits: 2 });

    // ---------------------------------------------------------------- J: the join
    const j = rm.stakeProcessors();
    ck('J1 the bundle holds 158 families and the model read it (positive control: loaded)', j.loaded && j.total === BUNDLE.families.length && j.total === 158, JSON.stringify([j.loaded, j.total]));
    ck('J2 every family joins to a hub item', j.joined === j.total && j.unjoined.length === 0, j.joined + ' of ' + j.total + ', unjoined: ' + j.unjoined.join('; '));
    const lc = s => String(s).trim().toLowerCase(), names = new Set(rm.list.map(r => lc(r.name)));
    const byName = BUNDLE.families.filter(f => names.has(lc(f.output.name))), viaId = BUNDLE.families.filter(f => !names.has(lc(f.output.name)));
    ck('J3 by name alone 155 join; the other 3 are the stake-only Gold and Resonium families', byName.length === 155 && viaId.map(f => f.key).sort().join() === 'conductivealloyprocessor,lunarresonatorprocessor,resoniumprocessor', byName.length + ' by name; ' + viaId.map(f => f.key).join());
    ck('J4 Gold joins to Conductive Alloy, Resonium to Lunar Resonator (two families)', rm.processorsMaking('Conductive Alloy').map(f => f.key).join() === 'conductivealloyprocessor' && rm.processorsMaking('Lunar Resonator').map(f => f.key).sort().join() === 'lunarresonatorprocessor,resoniumprocessor');
    ck('J5 the join ignores case and spaces around the name', rm.processorsMaking('  connection ASSEMBLY ').length === 1 && rm.processorsMaking('Not An Item').length === 0);
    ck('J6 the chain-renamed outputs (Gold, Resonium) are NOT "made only on a stake" for the hub items Conductive Alloy / Lunar Resonator, and Connection Assembly is not either', !rm.madeOnlyOnStake('Conductive Alloy') && !rm.madeOnlyOnStake('Lunar Resonator') && !rm.madeOnlyOnStake('Connection Assembly') && rm.processorsRenamed('Conductive Alloy').length === 1 && rm.processorsRenamed('Lunar Resonator').length === 2 && rm.processorsRenamed('Connection Assembly').length === 0);
    // a stake-only family whose chain name IS the hub item's name (none exists today; a planted copy) keeps the old words
    const only = copy(BUNDLE); only.families.find(f => f.key === 'conductivealloyprocessor').output.name = 'Conductive Alloy';
    const rmOnly = mkRm(only), onlySheet = sheet(rmOnly, rowOf('Conductive Alloy').outputId);
    ck('J9 planted: a stake-only family joined by exact name IS made only on a stake, and its sheet says so', rmOnly.madeOnlyOnStake('Conductive Alloy') && rmOnly.processorsRenamed('Conductive Alloy').length === 0 && onlySheet.includes('>Made only on a claim stake<') && onlySheet.includes('no starbase recipe makes Conductive Alloy'));
    ck('J7 every family\'s "needs" resource is a hub resource and the model lists the family under it', BUNDLE.families.filter(f => f.needs).every(f => rm.processorsNeeding(f.needs.name).includes(f)));

    // the join itself ignores case and spaces: a bundle copy whose output name is written "  CONNECTION assembly " still joins
    const odd = copy(BUNDLE); odd.families.find(f => f.key === 'connectionassemblyprocessor').output.name = '  CONNECTION assembly ';
    const rmOdd = mkRm(odd);
    ck('J8 a family whose output name differs from the hub\'s only in case and spaces still joins to it', rmOdd.stakeProcessors().unjoined.length === 0 && rmOdd.processorsMaking('Connection Assembly').length === 1 && rmOdd.processorsMaking('Connection Assembly')[0].key === 'connectionassemblyprocessor');

    // ---------------------------------------------------------------- S: named sheets
    const fh = (f, t) => { const x = f.tiers.find(q => q.tier === t); return num(x.perSecond * 3600); };
    const ca = sheet(rm, rowOf('Connection Assembly').outputId), caF = famOf('connectionassemblyprocessor');
    ck('S1 Connection Assembly: the block is there, named, "Same recipe", any planet', ca.includes('data-stake-box') && ca.includes('<b>Connection Assembly Processor</b>') && ca.includes('>Same recipe<') && /any planet/.test(ca));
    ck('S2 Connection Assembly: the stake and the starbase list the same inputs, starbase 120 seconds a unit', ca.includes('On the stake, per unit</span><span>Copper &times;1 &middot; Gas Stabilizer &times;1 &middot; Utility Conduit &times;1</span>') && ca.includes('Copper &times;1 &middot; Gas Stabilizer &times;1 &middot; Utility Conduit &times;1 &middot; 120 seconds a unit'));
    ck('S3 Connection Assembly: Tier 1 processor 3,600 units per hour crew 1, Tier 5 57,600 units per hour crew 16', ca.includes('Tier 1 processor</span><span>3,600 units per hour &middot; crew 1<') && ca.includes('Tier 5 processor</span><span>57,600 units per hour &middot; crew 16<'), fh(caF, 1) + ' / ' + fh(caF, 5));
    ck('S4 the block carries no multiplier and no release status', !/times (as )?(fast|more)|faster|\bv1\b|\bv2\b/i.test(ca.slice(ca.indexOf('data-stake-box'))));
    const cc = sheet(rm, rowOf('Cargo Container').outputId);
    ck('S5 Cargo Container: "Same inputs, other amounts", 1 Nitrogen + 1 Insulation Material + 1 Tin on the stake against 4 + 2 + 2 at the starbase', cc.includes('>Same inputs, other amounts<') && cc.includes('On the stake, per unit</span><span>Nitrogen &times;1 &middot; Insulation Material &times;1 &middot; Tin &times;1<') && cc.includes('Nitrogen &times;4 &middot; Insulation Material &times;2 &middot; Tin &times;2 &middot; 60 seconds a unit'));
    const ecm = sheet(rm, rowOf('Energy Crystal Matrix').outputId);
    ck('S6 Energy Crystal Matrix (other inputs): "Other inputs", "a planet with Sapphire Crystals", stake inputs differ from the starbase\'s', ecm.includes('>Other inputs<') && ecm.includes('a planet with Sapphire Crystals') && ecm.includes('Raw Chisenic &times;1 &middot; Sapphire Crystals &times;1 &middot; Platinum &times;1') && ecm.includes('Quartz Crystals &times;2 &middot; Sapphire Crystals &times;1 &middot; Platinum &times;2'));
    const ca2 = rowOf('Conductive Alloy'), gold = ca2 ? sheet(rm, ca2.outputId) : '';
    ck('S7 Conductive Alloy (the chain\'s Gold is another cargo): the head note says once "Gold is a separate cargo on chain from Conductive Alloy", Copper Ore, no starbase recipe makes Gold, and never "Made only on a claim stake"', !!ca2 && (gold.match(/Gold is a separate cargo on chain from Conductive Alloy/g) || []).length === 1 && (gold.match(/separate cargo/g) || []).length === 1 && gold.includes('a planet with Copper Ore') && gold.includes('no starbase recipe makes Gold') && gold.includes('Copper Ore &times;1') && !/made only on a claim stake/i.test(gold));
    const res = sheet(rm, rowOf('Lunar Resonator').outputId);
    ck('S8 Lunar Resonator: both Resonium families on one sheet, the sentence "Resonium is a separate cargo on chain from Lunar Resonator" said ONCE (not once a family), never "Made only on a claim stake"', (res.match(/data-stake-family=/g) || []).length === 2 && res.includes('Lunar Resonator Processor') && res.includes('Resonium Processor') && (res.match(/Resonium is a separate cargo on chain from Lunar Resonator/g) || []).length === 1 && (res.match(/separate cargo/g) || []).length === 1 && !/made only on a claim stake/i.test(res));
    ck('S9 the section tags of the sheet balance with the block in it', (ca.match(/<section/g) || []).length === (ca.match(/<\/section>/g) || []).length && (gold.match(/<section/g) || []).length === (gold.match(/<\/section>/g) || []).length);

    // ---------------------------------------------------------------- A: sweep, every family on its item's sheet
    const miss = []; let sheets = 0;
    BUNDLE.families.forEach(f => {
        // the item row: by the hub's name for the output (name, else the id fallback the model uses)
        const res0 = rm.list.find(x => lc(x.name) === lc(f.output.name)) || rm.byId.get(f.output.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
        const row = res0 && rowOf(res0.name);
        if (!row) { miss.push(f.key + ' (no recipe row)'); return; }
        const h = sheet(rm, row.outputId); sheets++;
        if (!h.includes('data-stake-family="' + f.key + '"')) miss.push(f.key + ' (not on the sheet)');
        else f.tiers.forEach(t => { if (!h.includes('Tier ' + t.tier + ' processor</span><span>' + num(t.perSecond * 3600) + ' units per hour &middot; crew ' + num(t.crew) + '<')) miss.push(f.key + ' T' + t.tier + ' figure'); });
    });
    ck('A1 every family is on its item\'s sheet with every tier\'s units per hour and crew (' + sheets + ' sheets)', miss.length === 0 && sheets > 150, miss.slice(0, 5).join('; '));

    // ---------------------------------------------------------------- X: no bundle
    const caId = rowOf('Connection Assembly').outputId;
    ck('X1 no bundle: the model reports none loaded and no family joins', !rmNone.stakeProcessors().loaded && rmNone.processorsMaking('Connection Assembly').length === 0 && !rmNone.madeOnlyOnStake('Conductive Alloy'));
    const noBox = sheet(rmNone, caId);
    ck('X2 no bundle: the Connection Assembly sheet has no claim-stake block', !noBox.includes('data-stake-box') && !noBox.includes('On a claim stake'));
    if (PlannerHead) {
        ck('X3 no bundle: the sheet is byte-identical to the pre-feature (b187db9) recipe-plan.js sheet, for 40 items', (() => { const ids = m0.recipes.filter((r, i) => i % Math.floor(m0.recipes.length / 40) === 0).map(r => r.outputId).concat([caId]); return ids.every(id => sheet(rmNone, id) === sheet(rmNone, id, PlannerHead)); })());
        const plain = m0.recipes.find(r => !rm.processorsMaking(r.baseName).length && r.ingredients && r.ingredients.length);
        ck('X4 with the bundle, an item no family makes has a sheet byte-identical to the pre-feature sheet', !!plain && sheet(rm, plain.outputId) === sheet(rm, plain.outputId, PlannerHead), plain && plain.baseName);
        ck('X5 positive control: with the bundle the Connection Assembly sheet DIFFERS from the pre-feature sheet', sheet(rm, caId) !== sheet(rm, caId, PlannerHead));
    } else console.log('SKIP  X3-X5 the committed recipe-plan.js could not be read from git');
    ck('X6 no view script: the sheet renders with no block and does not throw', (() => { const keep = global.StakeProcessorsView; global.StakeProcessorsView = undefined; try { return !sheet(rm, caId).includes('data-stake-box'); } finally { global.StakeProcessorsView = keep; } })());

    // ---------------------------------------------------------------- R: Resources Explorer
    const rx = Object.create(W.ResourcesExplorer.prototype); rx.m = rm;
    const rxNone = Object.create(W.ResourcesExplorer.prototype); rxNone.m = rmNone;
    const rv = Object.create(W.ResourceVisual.prototype); rv.m = rm;
    const rvNone = Object.create(W.ResourceVisual.prototype); rvNone.m = rmNone;
    const rxOnly = Object.create(W.ResourcesExplorer.prototype); rxOnly.m = rmOnly; const rvOnly = Object.create(W.ResourceVisual.prototype); rvOnly.m = rmOnly;
    const R = n => rm.byName.get(n);
    ck('R1 card mark: Connection Assembly "made on a claim stake", Conductive Alloy "a claim stake makes Gold" (never "made only"), Lunar Resonator "a claim stake makes Resonium", Copper Ore none; a planted exact-name stake-only item says "made only on a claim stake"', rx.stakeMark(R('Connection Assembly')).includes('made on a claim stake') && !rx.stakeMark(R('Connection Assembly')).includes('only') && rx.stakeMark(R('Conductive Alloy')).includes('a claim stake makes Gold') && !/made only/i.test(rx.stakeMark(R('Conductive Alloy'))) && rx.stakeMark(R('Lunar Resonator')).includes('a claim stake makes Resonium') && !/made only/i.test(rx.stakeMark(R('Lunar Resonator'))) && rx.stakeMark(R('Copper Ore')) === '' && rxOnly.stakeMark(rmOnly.byName.get('Conductive Alloy')).includes('made only on a claim stake'));
    ck('R2 sheet badge: the same words on the sheet, and the panel row of Conductive Alloy says "separate cargo"', rv.stakeBadge(R('Conductive Alloy')).includes('a claim stake makes Gold') && !/made only/i.test(rv.stakeBadge(R('Conductive Alloy'))) && rv.stakeBadge(R('Cargo Container')).includes('made on a claim stake') && rv.stakeBadge(R('Copper Ore')) === '' && rv.stakePanel(R('Conductive Alloy')).includes('separate cargo on chain from Conductive Alloy') && !/made only/i.test(rv.stakePanel(R('Conductive Alloy'))) && rvOnly.stakeBadge(rmOnly.byName.get('Conductive Alloy')).includes('made only on a claim stake'));
    const pc = rv.stakePanel(R('Connection Assembly'));
    ck('R3 sheet panel of Connection Assembly: its family, 3,600 units per hour and crew 1 at Tier 1', pc.includes('Connection Assembly Processor') && pc.includes('3,600 units per hour and crew 1 at Tier 1'));
    const pr = rv.stakePanel(R('Copper Ore'));
    ck('R4 a raw: Copper Ore lists the processor that needs it (Conductive Alloy Processor makes Gold) and is no "made on" block', pr.includes('Claim-stake processors that need it') && pr.includes('Conductive Alloy Processor') && pr.includes('makes Gold') && !pr.includes('Made on a claim stake'));
    ck('R5 no bundle: marks, badge and panel are empty strings', rxNone.stakeMark(R('Connection Assembly')) === '' && rvNone.stakeBadge(R('Connection Assembly')) === '' && rvNone.stakePanel(R('Copper Ore')) === '');

    // ---------------------------------------------------------------- E: fix round 1 (2026-12-06)
    const txt = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const h3 = h => (h.match(/<h3>([^<]*)<\/h3>/g) || []).map(x => x.replace(/<[^>]+>/g, ''));
    // E2: the "separate cargo" sentence only where a family was JOINED to an item of another name; never on a raw's "need it" panel;
    // and no "makes X" doubled with "Makes X" on one line
    const rawsWithNeed = rm.list.filter(r => rm.processorsNeeding(r.name).length), leak = [], dbl = [];
    rm.list.forEach(r => {
        const p = rv.stakePanel(r);
        if (!rm.processorsMaking(r.name).some(f => lc(f.output.name) !== lc(r.name)) && /separate cargo/.test(p)) leak.push(r.name);
        if (/makes (\w[\w ]*?)\s+Makes \1/i.test(txt(p))) dbl.push(r.name);
    });
    ck('E2a no item without a renamed family says "separate cargo" in its panel (' + rawsWithNeed.length + ' items with a need list)', rawsWithNeed.length > 60 && leak.length === 0, leak.slice(0, 5).join(', '));
    ck('E2b Copper Ore (positive control: Conductive Alloy Processor needs it and makes Gold) lists it as "makes Gold" with no "separate cargo"', rv.stakePanel(R('Copper Ore')).includes('makes Gold') && !/separate cargo/.test(rv.stakePanel(R('Copper Ore'))));
    ck('E2c "makes Gold Makes Gold" is not doubled in any panel; the Gold and Resonium panels and sheets carry no "Makes" label', dbl.length === 0 && !/Makes (Gold|Resonium)/.test(rv.stakePanel(R('Conductive Alloy')) + rv.stakePanel(R('Lunar Resonator')) + gold + res), dbl.slice(0, 5).join(', '));
    // E3: the title of the Resources panel and of the sheet block does not say the hub item is made on a stake
    const pg = rv.stakePanel(R('Conductive Alloy')), pl = rv.stakePanel(R('Lunar Resonator'));
    ck('E3a Conductive Alloy / Lunar Resonator: Resources panel title is "Claim-stake processors", not "Made on a claim stake"; the sheet block the same, not "On a claim stake"', h3(pg).join() === 'Claim-stake processors' && h3(pl).join() === 'Claim-stake processors' && h3(gold).includes('Claim-stake processors') && !h3(gold).includes('On a claim stake'), h3(pg).join() + ' | ' + h3(gold).join());
    ck('E3b positive control: Connection Assembly keeps "Made on a claim stake" (panel) and "On a claim stake" (sheet)', h3(rv.stakePanel(R('Connection Assembly'))).join() === 'Made on a claim stake' && h3(ca).includes('On a claim stake'));
    ck('E3c the two Resonium families do not repeat one sentence: in the panel and the sheet "separate cargo" occurs once, and both families are listed', (txt(pl).match(/separate cargo/g) || []).length === 1 && (txt(res).match(/separate cargo/g) || []).length === 1 && txt(pl).includes('Lunar Resonator Processor makes Resonium') && txt(pl).includes('Resonium Processor makes Resonium'));

    // E4: the starbase row is the FASTEST chain recipe, then the lowest level, then the lowest id (read from the rows, not from their order)
    const esc0 = x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const best = f => f.starbase.slice().sort((a, b) => a.seconds - b.seconds || a.level - b.level || a.id - b.id)[0];
    const insTxt = ins => ins.map(i => esc0(i.name) + ' &times;' + num(i.perUnit)).join(' &middot; ');
    const rowTxt = o => 'Starbase, fastest recipe</span><span>' + insTxt(o.inputs) + ' &middot; ' + num(o.seconds) + ' seconds a unit &middot; starbase L' + num(o.level) + '<';
    const multi = BUNDLE.families.filter(f => f.starbase.length > 1), e4 = [];
    multi.forEach(f => {
        const want = best(f), h = sheet(rm, rowOf(rm.list.find(x => lc(x.name) === lc(f.output.name)).name).outputId);
        if (!h.includes(rowTxt(want))) e4.push(f.key + ' does not show recipe ' + want.id);
        f.starbase.filter(x => x !== want).forEach(o => { if (rowTxt(o) !== rowTxt(want) && h.includes(rowTxt(o))) e4.push(f.key + ' shows recipe ' + o.id); });
    });
    const sj = BUNDLE.families.find(f => f.key === 'structuraljointprocessor'), um = BUNDLE.families.find(f => f.key === 'utilitymatrixprocessor');
    ck('E4a Structural Joint (ties on seconds and level: lowest id 266) and Utility Matrix (same seconds, L1 beats L4: recipe 301): the row shows that recipe and never another', multi.length === 2 && best(sj).id === 266 && best(um).id === 301 && e4.length === 0, e4.join('; '));
    ck('E4b positive control: the fastest recipe is NOT the last row of the list for both families and the rows differ in text, so a view that reads the last row shows other text', sj.starbase[sj.starbase.length - 1].id !== 266 && um.starbase[um.starbase.length - 1].id !== 301 && rowTxt(sj.starbase[0]) !== rowTxt(sj.starbase[sj.starbase.length - 1]) && rowTxt(um.starbase[0]) !== rowTxt(um.starbase[um.starbase.length - 1]));

    // E1: a hostile suffix on EVERY string of the bundle (and on the hub item names so the join still matches) must reach no page
    // as a raw tag: card mark, sheet badge, sheet panel (both lists), and the sheet block
    const EVIL = '"><img class=pwn src=x onerror=1>';
    const evil = (function walk(o) { if (Array.isArray(o)) return o.map(walk); if (o && typeof o === 'object') { const r = {}; Object.keys(o).forEach(k => { r[k] = typeof o[k] === 'string' ? o[k] + EVIL : walk(o[k]); }); return r; } return o; })(BUNDLE);
    const eList = copy(D.resources.resources).map(r => Object.assign({}, r, { name: r.name + EVIL }));
    const slug = n => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const em = Object.create(W.ResourceModel.prototype); em.list = eList; em.byId = new Map(eList.map(r => [r.id, r]));
    evil.families.forEach(f => { const base = slug(f.output.name.slice(0, -EVIL.length)); if (em.byId.has(base) && !eList.some(r => lc(r.name) === lc(f.output.name))) em.byId.set(slug(f.output.name), em.byId.get(base)); });
    em.stakeProcessors(evil);
    const rxE = Object.create(W.ResourcesExplorer.prototype); rxE.m = em; const rvE = Object.create(W.ResourceVisual.prototype); rvE.m = em;
    let raw = 0, esc1 = 0; const rawIn = {};
    const cnt = (h, where) => { const a = (h.match(/<img class=pwn/g) || []).length; if (a) rawIn[where] = (rawIn[where] || 0) + a; raw += a; esc1 += (h.match(/&lt;img class=pwn/g) || []).length; };
    eList.forEach(r => { cnt(rxE.stakeMark(r), 'mark'); cnt(rvE.stakeBadge(r), 'badge'); cnt(rvE.stakePanel(r), 'panel'); cnt(W.StakeProcessorsView.html(em.processorsMaking(r.name), { hubName: r.name }), 'block'); cnt(W.StakeProcessorsView.html(em.processorsNeeding(r.name), { hubName: r.name, joined: false }), 'block-needs'); });
    ck('E1 hostile suffix on every bundle string: no raw tag in any mark, badge, panel or block (' + em.stakeProcessors().joined + ' of ' + evil.families.length + ' families joined); positive control: the escaped text IS there', em.stakeProcessors().joined === evil.families.length && raw === 0 && esc1 > 500, 'raw ' + raw + ' ' + JSON.stringify(rawIn) + ', escaped ' + esc1);
    return { n, fails };
}

// ===================================================================== run
if (!NEG) {
    const all = suite(null);
    console.log('bundle ' + BUNDLE_FILE + ' sha256 ' + bundleHash + ' (' + BUNDLE.families.length + ' families, chain read ' + BUNDLE.meta.chainReadAt + ')');
    console.log('\n' + (all.n - all.fails.length) + ' of ' + all.n + ' checks pass');
    process.exit(all.fails.length ? 1 : 0);
}
// sabotages: [label, edit to the source text, the checks that must fail]
const rep = (key, from, to) => s => { if (!s[key].includes(from)) throw new Error('sabotage text not found: ' + from); s[key] = s[key].replace(from, to); };
const SAB = [
    ['join: the lower-casing of the name is gone', rep('model', "const byLower = new Map(this.list.map(r => [key(r.name), r]));", "const byLower = new Map(this.list.map(r => [r.name, r]));"), ['J8']],
    ['join: no id fallback for the chain names Gold and Resonium', rep('model', " || this.byId.get(slug(o))", ""), ['J2', 'J4', 'J6', 'S7', 'S8']],
    ['join: a family is filed under its NEEDED resource instead of its output', rep('model', "sp.joined++; push(sp.makes, key(res.name), f);", "sp.joined++; push(sp.makes, key(f.needs ? f.needs.name : res.name), f);"), ['J4', 'S7', 'A1']],
    ['figure: units per hour read as perSecond x 60', rep('view', "const perHour = t => t.perSecond * 3600;", "const perHour = t => t.perSecond * 60;"), ['S3', 'A1', 'R3']],
    ['figure: crew shown is the tier\'s power', rep('view', "crew ${num(t.crew)}</span>", "crew ${num(t.power)}</span>"), ['S3', 'A1']],
    ['figure: the starbase row shows the stake\'s inputs', rep('view', "${inputs(sb.inputs)} &middot;", "${inputs(t1.inputs)} &middot;"), ['S5', 'S6']],
    ['words: the kind label of "quantities" says Same recipe', rep('view', "quantities: 'Same inputs, other amounts'", "quantities: 'Same recipe'"), ['S5']],
    ['renamed cargo: the block ignores the hub name (no renamed wording at all)', rep('view', "const renamed = (f, o) => !!(o && o.hubName && o.joined !== false && !same(f.output.name, o.hubName));", "const renamed = (f, o) => false;"), ['S7', 'S8', 'R2', 'E3a']],
    ['renamed cargo: a raw\'s "need it" panel says it too (joined flag ignored)', rep('view', "o.joined !== false && ", ""), ['E2a']],
    ['renamed cargo: each family says the sentence again and the line says "Makes X" after "makes X"', s => { rep('view', "const kindLabel = (f, o) => renamed(f, o) ? ''", "const kindLabel = (f, o) => renamed(f, o) ? 'Makes ' + f.output.name")(s); rep('view', "const kindTag = (f, o) => renamed(f, o) ? ''", "const kindTag = (f, o) => false ? ''")(s); }, ['E2c']],
    ['escape: the badge writes the chain name unescaped', rep('visual', "map(f => esc(f.output.name))", "map(f => f.output.name)"), ['E1']],
    ['escape: the block prints the family name unescaped', rep('view', "<b>${esc(f.family)}</b> <small>makes", "<b>${f.family}</b> <small>makes"), ['E1']],
    ['starbase row: the LAST recipe instead of the fastest', rep('view', "sb = f.starbase[0]", "sb = f.starbase[f.starbase.length - 1]"), ['E4a']],
    ['renamed cargo: the model still marks Gold / Resonium items made-only-on-a-stake', rep('model', "else if (f.kind === 'stake-only') sp.onlyOnStake.add", "if (f.kind === 'stake-only') sp.onlyOnStake.add"), ['J6', 'R2']],
    ['marks: the card mark never says "only"', rep('explorer', "this.m.madeOnlyOnStake(r.name) ? ' &middot; <em class=\"rc-stake only\">made only on a claim stake</em>'", "false ? ''"), ['R1']],
    ['panel: a raw does not list the processors that need it', rep('visual', "V.html(this.m.processorsNeeding(r.name)", "V.html([]"), ['R4']],
];
let bit = 0, bad = 0;
const base = suite(null);
console.log('baseline (no sabotage): ' + (base.n - base.fails.length) + ' of ' + base.n + ' pass');
if (base.fails.length) { console.log('NEG ABORTED: the baseline fails: ' + base.fails.join(', ')); process.exit(1); }
const everFailed = new Set();
SAB.forEach(([label, edit, want]) => {
    let r; try { r = suite(edit, label); } catch (e) { r = { n: 0, fails: ['THROW ' + e.message.split('\n')[0]] }; }
    r.fails.forEach(f => everFailed.add(f.split(' ')[0]));
    const names = r.fails.map(f => f.split(' ')[0]);
    const missing = want.filter(w => !names.includes(w));
    const ok = r.fails.length > 0 && !missing.length;
    if (ok) bit++; else bad++;
    console.log((ok ? 'caught      ' : 'NOT CAUGHT  ') + label + '  (' + r.fails.length + ' failed: ' + names.slice(0, 8).join(' ') + (missing.length ? '; expected also ' + missing.join(' ') : '') + ')');
});
console.log('\n' + bit + ' of ' + SAB.length + ' sabotages caught');
process.exit(bad ? 1 : 0);
