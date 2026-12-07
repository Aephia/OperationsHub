#!/usr/bin/env node
// stake-builder-line-check.js - the Stake Builder's "Fill processing line" (ClaimStakeExplorer/construction.js, 2026-12-06)
// on the REAL page code with stand-ins for window / document / localStorage, no browser.
//
//   (1) Connection Assembly on a Terrestrial standard stake of tier 1-5: the plan the button places is one of the layouts
//       the TEST finds best by its own brute force over the on-chain TABLE (Data/c4-live/config/claim_stake_buildings.json):
//       every processor tier, processing hub tier, power plant tier (or none) and crew quarters tier (or none), every
//       processor count, the smallest quarters count that houses the crew with plants re-counted at each step. Rule: most
//       units per hour per crew, tie -> fewest crew, tie -> fewest slots. Placement from the table's own tags.
//       The placed plan is valid by the page's own gauges (slots, power, crew) and every building has a cell on the pad.
//   (2) Conductive Alloy (Gold) needs Copper Ore on the body: offered on a Terrestrial planet with a Copper Ore deposit
//       (positive control), NOT offered on one without, and fillLineFor refuses it there.
//   (3) the readouts from the placed plan: units per hour, each input per hour, and how long one full store of inputs lasts
//       (storage / sum of input per second x cargo size, sizes from Data/c4-live/config/cargo.json here, from
//       Data/stake-processors-data.js on the page); without window.stakeProcessors the storage line is left out.
//   (4) the fill returns in well under a second on a tier 5 stake.
//   (5) prints the comparison with the guild member's five Connection Assembly rows (not a pass/fail: report, do not tune).
// Needs the local chain tables and Data/stake-chain-data.js. Without: exit 3 (not a pass).
//   node Test/stake-builder-line-check.js < /dev/null
//   node Test/stake-builder-line-check.js --mutants          each sabotage of construction.js must fail a check
//   node Test/stake-builder-line-check.js --src <file>       run the checks on another copy of construction.js
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const need = ['Data/c4-live/config/claim_stake_buildings.json', 'Data/c4-live/config/cargo.json', 'Data/stake-chain-data.js', 'Data/stake-processors-data.js'];
for (const f of need) if (!fs.existsSync(path.join(ROOT, f))) { console.log('CANNOT RUN: no ' + f + '. Not a pass.'); process.exit(3); }
const srcArg = process.argv.indexOf('--src');
const SRC = fs.readFileSync(srcArg > 0 ? path.resolve(process.argv[srcArg + 1]) : path.join(ROOT, 'ClaimStakeExplorer/construction.js'), 'utf8');

// ---- stand-ins (the shape Test/stake-builder-chain-rules-check.js uses)
global.window = global;
let registry = {};
const mkEl = () => { const t = { classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } }, style: { setProperty() {} }, dataset: {}, hidden: false, innerHTML: '', textContent: '', clientWidth: 700, className: '', children: [], parent: null, value: '',
    appendChild(n) { n.parent = t; t.children.push(n); return n; }, remove() {}, querySelectorAll() { return []; }, querySelector(sel) { return registry[sel] || (registry[sel] = mkEl()); }, closest() { return null; }, addEventListener() {}, setAttribute() {}, getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; } }; return t; };
global.document = { getElementById: id => registry['#' + id] || (registry['#' + id] = mkEl()), createElement: () => mkEl(), addEventListener() {}, hidden: false, body: mkEl(), querySelector: () => mkEl(), querySelectorAll: () => [] };
let store = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
global.matchMedia = () => ({ matches: false }); global.addEventListener = () => {}; global.location = { protocol: 'file:', hostname: '', search: '' };
global.fetch = async () => ({ ok: false, json: async () => null });
global.setTimeout = () => 0; global.clearTimeout = () => {};
const load = f => require(path.join(ROOT, f));
['Data/stake-chain-data.js', 'Data/stake-processors-data.js', 'Data/buildings-data.js', 'Data/planet-data.js', 'Data/resources-data.js'].forEach(load);   // as the page loads them
const BUNDLE = window.stakeChain, PROCS = window.stakeProcessors;
load('ClaimStakeExplorer/stake-visual.js');

// ---- the chain side, from the TABLE alone
const CH = JSON.parse(fs.readFileSync(path.join(ROOT, need[0]), 'utf8')).rows;
const CARGO = JSON.parse(fs.readFileSync(path.join(ROOT, need[1]), 'utf8')).rows;
const W = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const row = name => CH.find(r => r.name === name);
const sizeOf = new Map(CARGO.map(c => [c.id, c.storageCost / 256]));
const fig = r => ({ name: r.name, tier: W[r.minimumTier], slots: r.slots, power: r.power, crew: r.neededCrew, crewSlots: r.crewSlots, req: r.requiredTagIds || [], prov: r.providedTagIds || [] });
// the best Connection Assembly layouts on a Terrestrial standard stake of tier S (planet type tag 0, standard stake tag 8)
function expected(S, family, outName) {
    const central = fig(row('Terrestrial Central Hub Tier ' + S));
    const base = new Set([0, 8, ...central.prov]);
    const tiers = k => [1, 2, 3, 4, 5].map(t => row(k + ' Tier ' + t)).filter(Boolean).map(fig).filter(b => b.tier <= S);
    const support = tiers('Terrestrial Power Plant').filter(b => b.req.every(t => base.has(t)));
    const quarters = tiers('Terrestrial Crew Quarters').filter(b => b.req.every(t => base.has(t)));
    const hubs = tiers('Terrestrial Processing Hub').filter(b => b.req.every(t => base.has(t)));
    const procs = [1, 2, 3, 4, 5].map(t => row(family + ' Tier ' + t)).filter(Boolean).filter(r => W[r.minimumTier] <= S)
        .map(r => Object.assign(fig(r), { rate: r.netResourceProduction.find(x => x.cargo === outName).rate.value }));
    const slotsMax = [65, 487, 2049, 6251, 15553][S - 1];
    let best = [], key = null;
    const NONE = { name: 'none', tier: 0, slots: 0, power: 0, crew: 0, crewSlots: 0 };
    for (const P of procs) for (const H of hubs) {
        if (!P.req.every(t => base.has(t) || H.prov.includes(t))) continue;
        for (let n = 1; central.slots + H.slots + n * P.slots <= slotsMax; n++) {
            for (const PL of [NONE].concat(support)) for (const Q of [NONE].concat(quarters)) {
                for (let m = 0; m === 0 || Q !== NONE; m++) {
                    const draw = central.power + H.power + n * P.power + m * Q.power;   // signed
                    let k = 0;
                    if (draw < 0) { if (PL === NONE) break; k = Math.ceil(-draw / PL.power); }
                    const slots = central.slots + H.slots + n * P.slots + k * PL.slots + m * Q.slots;
                    if (slots > slotsMax) break;
                    const crew = central.crew + H.crew + n * P.crew + k * PL.crew, cap = central.crewSlots + H.crewSlots + m * Q.crewSlots;
                    if (cap < crew) continue;
                    if (PL !== NONE && k === 0) break;                     // counted under "no plant"
                    if (Q !== NONE && m === 0) break;                      // counted under "no quarters"
                    const perHour = n * P.rate * 3600;
                    const c = { perHour, crew, slots, ratio: perHour / crew, layout: [n + ' x ' + P.name, H.name].concat(k ? [k + ' x ' + PL.name] : [], m ? [m + ' x ' + Q.name] : []).sort().join(' | '), n, P, H, PL: k ? PL : null, k, Q: m ? Q : null, m };
                    const kc = [-Math.round(c.ratio * 1e6), crew, slots].join(',');
                    if (!key || cmp(c, best[0]) < 0) { best = [c]; key = kc; } else if (cmp(c, best[0]) === 0) best.push(c);
                    break;                                                  // more quarters only add slots
                }
            }
        }
    }
    return { best, slotsMax, central };
}
function cmp(a, b) {
    const x = a.perHour * b.crew, y = b.perHour * a.crew;
    if (Math.abs(x - y) > 1e-9 * Math.max(x, y)) return x > y ? -1 : 1;
    return a.crew - b.crew || a.slots - b.slots;
}

const GUILD_TABLE = {   // the guild member's table (their processor study, 2026-12-05): data to compare against
    1: { line: '6 x T1, hub T1, 1 x T1 plant, 1 x T1 quarters', crew: '9 / 11', slots: '60 / 65', perHour: 21600 },
    2: { line: '7 x T2, hub T2, 1 x T1 plant, no quarters', crew: '12 / 12', slots: '484 / 487', perHour: 50400 },
    3: { line: '29 x T2, hub T2, 1 x T3 plant, 5 x T1 quarters', crew: '37 / 41', slots: '2,016 / 2,049', perHour: 208800 },
    4: { line: '77 x T2, hub T2, 1 x T4 plant, 14 x T1 quarters', crew: '87 / 90', slots: '5,272 / 6,251', perHour: 554400 },
    5: { line: '192 x T2, hub T2, 1 x T5 plant, 36 x T1 quarters', crew: '204 / 204', slots: '12,964 / 15,553', perHour: 1382400 }
};

let WORST = null;   // S3: the worst tier-5 output, swept once per process (the clean source runs first under --mutants)
function run(source, quiet) {
    let pass = 0, fail = 0; const failed = [], report = [];
    const check = (label, ok, got) => { if (ok) pass++; else { fail++; failed.push(label); } if (!quiet) console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (got === undefined ? '' : ': ' + (typeof got === 'string' ? got : JSON.stringify(got)))); };
    registry = {}; store = {}; delete window.constructionManager; delete window.StakeLine; window.stakeChain = BUNDLE; window.stakeProcessors = PROCS;
    try { new Function(source)(); window.initializeConstructionTab(); } catch (e) { check('the Stake Builder loads', false, String(e.message).slice(0, 160)); return { pass, fail, failed, report }; }
    const sb = window.constructionManager, SD = window.StakeData;
    if (typeof sb.fillLineFor !== 'function') { check('the Stake Builder has a "Fill processing line" action', false, typeof sb.fillLineFor); return { pass, fail, failed, report }; }
    const setPlan = (p, tier, kind) => { sb.plan = { key: p.key, system: p.system, planet: p.planet, index: p.index, tier, kind, items: [] }; sb._cat = null; sb._catKey = null; sb._pg = null; sb._line = null; sb._lineKey = null; sb.addStakeBuildings(); };
    const has = (p, re) => (p.planet.resources || []).some(r => re.test(r.name));
    const pick = list => list.sort((a, b) => b.deposits - a.deposits || (a.key < b.key ? -1 : 1))[0];
    const terr = SD.planets.filter(p => p.cat === 0);
    const withCu = pick(terr.filter(p => has(p, /^copper ore$/i))), noCu = pick(terr.filter(p => !has(p, /^copper ore$/i)));
    if (!withCu || !noCu) { check('two Terrestrial planets, one with and one without Copper Ore', false, [!!withCu, !!noCu]); return { pass, fail, failed, report }; }
    const kindOf = window.StakeTiles.kindOf;
    const layoutOf = () => {
        const m = new Map(); sb.plan.items.filter(i => !i.b.comesWithStake).forEach(i => { const k = i.b.name + ' Tier ' + i.b.tier; m.set(k, (m.get(k) || 0) + 1); });
        return [...m].map(([k, n]) => (/Processing Hub/.test(k) && n === 1 ? k : n + ' x ' + k)).sort().join(' | ');
    };

    // (1) Connection Assembly, tiers 1-5
    for (const S of [1, 2, 3, 4, 5]) {
        setPlan(withCu, S, 'standard');
        const offered = sb.lineSetup().outputs.some(x => x.id === 'connection-assembly');
        const t0 = Date.now(), r = sb.fillLineFor('connection-assembly'), ms = Date.now() - t0;
        const E = expected(S, 'Connection Assembly Processor', 'Connection Assembly');
        const got = layoutOf(), v = sb.compute();
        const L = sb.lineReadout ? sb.lineReadout(v) : null;
        const want = E.best.map(c => c.layout);
        check('CS' + S + ' Connection Assembly is offered on ' + (withCu.planet.name || withCu.key), offered);
        check('CS' + S + ' the placed line is a best layout by the table (' + E.best.length + ' tie' + (E.best.length === 1 ? '' : 's') + ')', !!r && want.includes(got), { got, want: want.slice(0, 3) });
        const b0 = E.best[0];
        check('CS' + S + '   its crew, slots and units per hour are the table\'s', !!b0 && v.crewNeeded === b0.crew && v.slotsUsed === b0.slots && !!L && Math.abs(L.perHour - b0.perHour) < 1e-6, { crew: [v.crewNeeded, b0 && b0.crew], slots: [v.slotsUsed, b0 && b0.slots], perHour: [L && L.perHour, b0 && b0.perHour] });
        check('CS' + S + '   the page\'s gauges call it valid and every building has a cell', v.valid && sb.plan.items.every(i => i.cell) && new Set(sb.plan.items.map(i => i.cell.join(','))).size === sb.plan.items.length, { valid: v.valid, items: sb.plan.items.length });
        check('CS' + S + '   it returned in under 1 s', ms < 1000, ms + ' ms');
        // (3) readouts: inputs per hour = the table's input rates x n x 3600; storage lasts = storage / sum(rate x size)
        if (b0) {
            const ins = b0.P && row(b0.P.name).netResourceProduction.filter(x => x.rate.value < 0);
            const wantIns = ins.map(x => [x.cargo, -x.rate.value * b0.n * 3600]).sort().join(';');
            const gotIns = L ? L.inputs.map(x => [SD.resName(x.id), x.perHour]).sort().join(';') : '';
            check('CS' + S + '   each input per hour is the table\'s', wantIns === gotIns, { got: gotIns, want: wantIns });
            const load = ins.reduce((a, x) => a + -x.rate.value * b0.n * sizeOf.get(x.cargoId), 0);
            const stor = Number(E.central && BUNDLE.buildings['terrestrialcentralhubtier' + S].storage);
            const html = registry['#sbCharts'] ? registry['#sbCharts'].innerHTML : '';
            const wantT = sb.fmtTime(Math.floor(stor / load));
            // S5 (fix round 1): the "nothing else stored" caveat is visible text, not only the hover title
            check('CS' + S + '   one full store of inputs lasts storage / sum(input per second x size) = ' + wantT + ', "with nothing else stored" on screen', !!(L && L.lasts) && Math.abs(L.lasts.sec - stor / load) < 1e-6 && html.includes('One full store of inputs lasts <small>with nothing else stored</small></span><b>' + wantT + '</b>'), L && L.lasts);
            check('CS' + S + '   the bill card shows units per hour, modelled at full supply', html.includes('Connection Assembly per hour <small>processing line, modelled at full supply</small></span><b>' + b0.perHour.toLocaleString() + '</b>'));
            const V = GUILD_TABLE[S];
            report.push('CS' + S + '  hub: ' + got + ' | crew ' + v.crewNeeded + ' / ' + v.crewSlots + ' | slots ' + v.slotsUsed.toLocaleString() + ' / ' + v.slotsMax.toLocaleString() + ' | power ' + v.powerOut + ' / ' + v.powerIn + ' | ' + b0.perHour.toLocaleString() + '/h | ' + (b0.perHour / v.crewNeeded).toFixed(1) + '/h/crew | lasts ' + wantT + (E.best.length > 1 ? ' | ' + E.best.length + ' layouts tie' : ''));
            report.push('CS' + S + '  guild: ' + V.line + ' | crew ' + V.crew + ' | slots ' + V.slots + ' | ' + V.perHour.toLocaleString() + '/h | ' + (V.perHour / Number(V.crew.split(' / ')[0])).toFixed(1) + '/h/crew');
        }
    }
    // the control is on the stake card once a planet is chosen
    setPlan(withCu, 2, 'standard'); sb.renderStake();
    const stakeHTML = registry['#sbStake'] ? registry['#sbStake'].innerHTML : '';
    check('the stake card has the output select and the "Fill processing line" button', /<select[^>]*id="sbLineOut"/.test(stakeHTML) && /data-line[^>]*>Fill processing line<\/button>/.test(stakeHTML) && stakeHTML.includes('value="connection-assembly"'));

    // (2) Conductive Alloy -> Gold needs Copper Ore on the body
    setPlan(withCu, 2, 'standard');
    const goldYes = sb.lineSetup().outputs.some(x => x.id === 'gold'), cuProc = sb.lineSetup().procs.some(p => p.b.name === 'Conductive Alloy Processor');
    check('Gold (Conductive Alloy Processor) is offered on a planet with Copper Ore (positive control)', goldYes && cuProc, (withCu.planet.name || withCu.key));
    setPlan(noCu, 2, 'standard');
    const goldNo = sb.lineSetup().outputs.some(x => x.id === 'gold'), cuNo = sb.lineSetup().procs.some(p => p.b.name === 'Conductive Alloy Processor');
    const before = sb.plan.items.length, refused = sb.fillLineFor('gold');
    check('Gold is NOT offered on a planet without Copper Ore, and the fill refuses it', !goldNo && !cuNo && refused === null && sb.plan.items.length === before, { planet: noCu.planet.name || noCu.key, offered: goldNo, proc: cuNo });
    check('  while Connection Assembly (no resource tag) is still offered there', sb.lineSetup().outputs.some(x => x.id === 'connection-assembly'));
    // a T2 processor needs a hub that provides its tag: under every candidate, every listed hub provides the processor's hub tags
    const bad = []; sb.lineSetup().procs.forEach(p => p.hubs.forEach(i => { const h = sb.lineSetup().hubs[i]; const t = (p.b.chainReq || []).filter(x => x >= 30 && x <= 34); if (!t.every(x => (h.chainProv || []).includes(x))) bad.push(p.b.id + ' under ' + h.id); }));
    check('  no processor is listed under a processing hub that lacks its tag', !bad.length && sb.lineSetup().procs.length > 50, bad.slice(0, 3));

    // (3b) without the processors bundle the storage line is left out; the units-per-hour line stays (positive control)
    setPlan(withCu, 2, 'standard'); sb.fillLineFor('connection-assembly');
    delete window.stakeProcessors; sb.renderCharts();
    const noBundle = registry['#sbCharts'].innerHTML;
    window.stakeProcessors = PROCS;
    check('without Data/stake-processors-data.js the storage line is left out and the per-hour line stays', !noBundle.includes('One full store of inputs lasts') && noBundle.includes('Connection Assembly per hour'));
    // (3c) cargo size counts: Field Stabilizer takes Aerogel, three cargo units a unit (cargo.json storageCost 768)
    setPlan(withCu, 2, 'standard');
    const fs1 = sb.fillLineFor('field-stabilizer'), fsProcs = sb.plan.items.filter(i => kindOf(i.b) === 'processor');
    const fsLoad = fsProcs.reduce((a, i) => a + row(i.b.name + ' Tier ' + i.b.tier).netResourceProduction.filter(x => x.rate.value < 0).reduce((s, x) => s + -x.rate.value * sizeOf.get(x.cargoId), 0), 0);
    const fsL = sb.lineReadout(sb.compute()), fsStor = BUNDLE.buildings.terrestrialcentralhubtier2.storage;
    check('a line whose input is 3 cargo units a unit (Aerogel): the store lasts storage / sum(rate x size)', !!fs1 && fsProcs.length > 0 && sizeOf.get(CARGO.find(c => c.name === 'Aerogel').id) === 3 && !!(fsL && fsL.lasts) && Math.abs(fsL.lasts.sec - fsStor / fsLoad) < 1e-6, { n: fsProcs.length, got: fsL && fsL.lasts, want: fsStor / fsLoad });
    // (3d) a size the bundle does not give is not guessed: the line is left out
    window.stakeProcessors = { meta: PROCS.meta, families: PROCS.families.map(f => f.family !== 'Field Stabilizer Processor' ? f : Object.assign({}, f, { tiers: f.tiers.map(t => Object.assign({}, t, { inputs: t.inputs.map(x => x.name === 'Aerogel' ? Object.assign({}, x, { size: null }) : x) })) })) };
    const fsNo = sb.lineReadout(sb.compute()); window.stakeProcessors = PROCS;
    check('  with Aerogel\'s size missing from the bundle the storage line is left out, not guessed', !!fsNo && fsNo.lasts === null, fsNo && fsNo.lasts);
    // (6) the rule itself on made-up numbers, where the tie-breaks decide: P1 3600/h for 1 crew in 10 slots, P2 7200/h for
    // 2 crew in 1 slot, P3 3600/h for 1 crew in 5 slots - every one 3,600 units per hour per crew
    const SL = window.StakeLine && window.StakeLine.fill;
    const zero = { slots: 0, power: 0, crew: 0, crewSlots: 0 }, hubBig = { slots: 0, power: 0, crew: 0, crewSlots: 1000 };
    const P = (perSecond, crew, slots) => ({ perSecond, crew, slots, power: 0, crewSlots: 0, hubs: [0] });
    const t1 = SL && SL({ slotsMax: 10, base: zero, procs: [P(1, 1, 10), P(2, 2, 1)], hubs: [hubBig], plants: [], quarters: [] });
    check('rule on made-up numbers: an equal ratio goes to the fewest crew (1 crew in 10 slots over 2 crew in 1 slot)', !!t1 && t1.proc === 0 && t1.n === 1 && t1.crew === 1, t1);
    const t2 = SL && SL({ slotsMax: 10, base: zero, procs: [P(1, 1, 10), P(2, 2, 1), P(1, 1, 5)], hubs: [hubBig], plants: [], quarters: [] });
    check('  and at equal crew to the fewest slots (5 over 10)', !!t2 && t2.proc === 2 && t2.n === 1 && t2.slots === 5, t2);
    const t3 = SL && SL({ slotsMax: 100, base: { slots: 0, power: 0, crew: 0, crewSlots: 0 }, procs: [P(1, 1, 10)], hubs: [zero], plants: [], quarters: [] });
    check('  nothing fits when no crew can be housed (null)', t3 === null, t3);

    // (7) a processor's output is printed under the chain's name (task 7, 2026-12-06): the export calls cargo 'gold'
    // "Conductive Alloy"; on chain the Conductive Alloy Processor makes Gold. Catalogue card, tip, ledger, line readout, select.
    setPlan(withCu, 2, 'standard');
    const cardOf = name => { sb.cat.q = name.toLowerCase(); sb.cat.group = 'all'; sb.cat.tier = 'all'; sb.renderCatalogue(); return registry['#sbCatList'].innerHTML; };
    const caCard = cardOf('Conductive Alloy Processor'), cuCard = cardOf('Copper Processor');
    check('catalogue: Conductive Alloy Processor reads "Copper Ore -> Gold"', caCard.includes('Copper Ore &rarr; Gold') && !caCard.includes('&rarr; Conductive Alloy'), (caCard.match(/[^>]*&rarr;[^<]*/) || [''])[0]);
    check('  and an ordinary processor is unchanged: "Copper Ore -> Copper" (positive control)', /Copper Ore &rarr; Copper(?![A-Za-z ])/.test(cuCard), (cuCard.match(/[^>]*&rarr;[^<]*/) || [''])[0]);
    sb.cat.q = ''; sb.cat.tier = null; sb.renderCatalogue();
    const caB = SD.buildings.find(b => b.name === 'Conductive Alloy Processor' && b.tier === 2);
    sb.showTip(caB.id, 0, 0, null); const tipHTML = registry['#sbTip'] ? registry['#sbTip'].innerHTML : '';
    check('  the building tip lists Gold among its rates, not Conductive Alloy', /\+[0-9.]+ Gold</.test(tipHTML) && !/Conductive Alloy</.test(tipHTML.replace(/Conductive Alloy Processor/g, '')), (tipHTML.match(/\+[0-9.]+ [A-Z][a-z ]+</g) || []).slice(0, 3));
    sb.fillLineFor('gold'); const goldCharts = registry['#sbCharts'].innerHTML, goldStake = (sb.renderStake(), registry['#sbStake'].innerHTML);
    const g = { ledger: /<span class="ch-lbl">(<i[^>]*>[^<]*<\/i>)?Gold<\/span>/.test(goldCharts), line: goldCharts.includes('Gold per hour <small>'), select: /<option value="gold"[^>]*>Gold<\/option>/.test(goldStake), old: /Conductive Alloy(?! Processor)/.test(goldCharts + goldStake) };
    check('  the ledger row, the line readout and the output select say Gold, and "Conductive Alloy" appears nowhere', g.ledger && g.line && g.select && !g.old, g);

    // ---- fix round 1 (2026-12-06)
    // S2: the fill replaces the pad without a question; the toast says how many buildings it replaced
    const toasts = [], toast0 = sb.toast; sb.toast = m => { toasts.push(String(m)); };
    setPlan(withCu, 2, 'standard');
    const hand = []; for (const b of sb.catalogue().filter(b => /extractor/.test(kindOf(b)))) { if (hand.length < 3 && sb.addBuilding(b.id, false)) hand.push(b.id); }
    const nHand = sb.plan.items.filter(i => !i.b.comesWithStake).length;
    toasts.length = 0; sb.fillLineFor('connection-assembly');
    const tHand = toasts.find(m => /Processing line placed/.test(m)) || '';
    check('S2 a fill over ' + nHand + ' hand-placed buildings (3 extractors and their hub) says "Replaced ' + nHand + ' buildings."', hand.length === 3 && nHand > 3 && tHand.startsWith('Replaced ' + nHand + ' buildings. Processing line placed'), tHand.slice(0, 90));
    const nLine = sb.plan.items.filter(i => !i.b.comesWithStake).length;
    toasts.length = 0; sb.fillLineFor('connection-assembly');
    const tRe = toasts.find(m => /Processing line placed/.test(m)) || '';
    check('  a second fill counts the line it replaces (' + nLine + ')', nLine > 1 && tRe.startsWith('Replaced ' + nLine + ' buildings. '), tRe.slice(0, 60));
    setPlan(withCu, 2, 'standard'); toasts.length = 0; sb.fillLineFor('connection-assembly');
    check('  on an empty pad it says nothing about replacing (positive control: the placed toast is there)', toasts.some(m => /^Processing line placed/.test(m)) && !toasts.some(m => /Replaced/.test(m)), toasts.slice(0, 1));
    sb.toast = toast0;

    // S4: a processor added by hand after a fill does not change the line's readouts (the line counts only processors
    // that make its output); the hand-added one does count in the plan (positive control: its output is on the ledger)
    const brief = L => L && JSON.stringify({ h: L.perHour, i: L.inputs.map(x => x.id + ':' + x.perHour).sort(), l: L.lasts && L.lasts.sec });
    let s4 = null;
    for (const S of [5, 4, 3]) {
        setPlan(withCu, S, 'standard'); sb.fillLineFor('connection-assembly');
        const before = brief(sb.lineReadout(sb.compute()));
        const other = sb.catalogue().filter(b => kindOf(b) === 'processor' && !(sb.lineRate(b, 'connection-assembly') > 0) && SD.inputs(b).length && sb.status(b, sb.ctx()).ok);
        const ok = other.find(b => sb.addBuilding(b.id, false));
        if (ok) { const v = sb.compute(); s4 = { S, id: ok.id, before, after: brief(sb.lineReadout(v)), onLedger: SD.outputs(ok).some(o => v.ledger.some(r => r.id === o && r.prod > 0)) }; break; }
    }
    check('S4 a processor added by hand after the fill (' + (s4 ? s4.id + ', T' + s4.S + ' stake' : 'none could be added') + ') leaves the line\'s units, inputs and store time unchanged', !!s4 && !!s4.before && s4.before === s4.after && s4.onLedger, s4);

    // S3: placing a big line is cheap. The worst output at tier 5 (most buildings placed), found by a sweep over one body
    // of every planet type, every output it allows (the pure rule only); then its fill is timed, best of 3, < 300 ms
    if (!WORST) {
        const seen = new Set(), bodies = SD.planets.slice().sort((a, b) => (a.key < b.key ? -1 : 1)).filter(p => !seen.has(p.cat) && seen.add(p.cat));
        for (const p of bodies) {
            setPlan(p, 5, 'standard');
            for (const { id } of sb.lineSetup().outputs) { const r = window.StakeLine.fill(sb.lineProblem(id).o); const n = r ? 1 + r.n + r.plants + r.quarters : 0; if (!WORST || n > WORST.n) WORST = { n, id, p }; }
        }
    }
    let best = Infinity;
    for (let k = 0; k < 3; k++) { setPlan(WORST.p, 5, 'standard'); sb.lineSetup(); const t0 = Date.now(); sb.fillLineFor(WORST.id); best = Math.min(best, Date.now() - t0); }
    const placed = sb.plan.items.filter(i => !i.b.comesWithStake);
    check('S3 the worst tier-5 line by the sweep (' + SD.resName(WORST.id) + ', ' + WORST.n + ' buildings) is placed in under 300 ms (best of 3: ' + best + ' ms)', best < 300 && WORST.n > 1000, best + ' ms');
    check('S3   all ' + WORST.n + ' buildings are on the pad, each on its own cell', placed.length === WORST.n && placed.every(i => i.cell) && new Set(sb.plan.items.map(i => i.cell.join(','))).size === sb.plan.items.length, placed.length);
    // the batch gives every building the cell findCell() gives it one at a time (the placement the page always had)
    setPlan(withCu, 5, 'standard'); sb.fillLineFor('connection-assembly');
    const fast = sb.plan.items.map(i => i.b.id + '@' + i.cell.join(','));
    const all = sb.plan.items; sb.plan.items = all.filter(i => i.b.comesWithStake);
    all.filter(i => !i.b.comesWithStake).forEach(i => { const it = { uid: i.uid, b: i.b, cell: null }; it.cell = sb.findCell(it); sb.plan.items.push(it); });
    const slow = sb.plan.items.map(i => i.b.id + '@' + (i.cell ? i.cell.join(',') : '-'));
    const diff = fast.findIndex((x, k) => x !== slow[k]);
    check('S3   the batch places each of the ' + fast.length + ' buildings of the T5 Connection Assembly line on the cell findCell() picks one at a time', fast.length > 150 && fast.length === slow.length && diff < 0, diff < 0 ? fast.length : [diff, fast[diff], slow[diff]]);

    // the line survives a save and restore (readouts only)
    setPlan(withCu, 2, 'standard'); sb.fillLineFor('connection-assembly');
    sb.save(); const saved = JSON.parse(store['csx.stakePlan'] || 'null'); sb.plan = null; sb.restore();
    check('the plan saves and restores with its line', !!saved && saved.line === 'connection-assembly' && sb.plan && sb.plan.line && sb.plan.line.out === 'connection-assembly' && !!sb.lineReadout(sb.compute()) && sb.compute().valid, saved && saved.line);
    // the Clear button drops the line with the buildings
    sb.clear();
    check('Clear drops the line and its readouts', !sb.plan.line && sb.lineReadout(sb.compute()) === null);
    return { pass, fail, failed, report };
}

if (process.argv.includes('--mutants')) {
    const M = [
        ['the rule ignores crew (most units per hour)', 'const x = c.perHour * b.crew, y = b.perHour * c.crew;', 'const x = c.perHour, y = b.perHour;'],
        ['the rule prefers the fewest crew outright', 'const x = c.perHour * b.crew, y = b.perHour * c.crew;', 'const x = -c.crew, y = -b.crew;'],
        ['tie-break: fewest slots before fewest crew', 'return c.crew !== b.crew ? c.crew < b.crew : c.slots < b.slots;', 'return c.slots !== b.slots ? c.slots < b.slots : c.crew < b.crew;'],
        ['tie-break: most slots', 'return c.crew !== b.crew ? c.crew < b.crew : c.slots < b.slots;', 'return c.crew !== b.crew ? c.crew < b.crew : c.slots > b.slots;'],
        ['no crew quarters are searched', 'quarters = [none].concat(o.quarters || [])', 'quarters = [none]'],
        ['only the first power plant tier is searched', 'plants = [none].concat(o.plants || [])', 'plants = [none].concat((o.plants || []).slice(0, 1))'],
        ['power is not checked', 'return pw >= 0 ? 0 : PL.none', 'return true ? 0 : PL.none'],
        ['the placement rule is bypassed (every processor under every hub)', 'hubs.map((h, i) => (ok(b, hubCtx[i]) ? i : -1))', 'hubs.map((h, i) => i)'],
        ['the storage line ignores cargo size', 'load += x.perUnit * t.perSecond * x.size', 'load += x.perUnit * t.perSecond'],
        ['the storage line guesses a size the bundle lacks (size 1)', 'if (x.perUnit > 0 && x.size > 0) load += x.perUnit * t.perSecond * x.size; else known = false;', 'load += x.perUnit * t.perSecond * (x.size || 1);'],
        ['the storage line is shown without the bundle (sizes taken as 1 from the building rates)', 'if (SP && v.storage > 0) {', 'if (!SP && v.storage > 0) { let ld = 0; procs.forEach(b => StakeData.rates(b).forEach(([, x]) => { if (x < 0) ld -= x; })); lasts = { sec: v.storage / ld, load: ld }; } if (SP && v.storage > 0) {'],
        ['task 7: the export\'s name wins over the chain\'s (Gold shown as Conductive Alloy)', 'if (this.chainName && this.chainName.has(id)) return this.chainName.get(id); const r = this.res.get(id); return r ? r.name : id', 'const r = this.res.get(id); return r ? r.name : this.chainName && this.chainName.has(id) ? this.chainName.get(id) : id'],
        ['the line is not saved','line: this.plan.line ? this.plan.line.out : undefined, ', ''],
        // fix round 1 (2026-12-06)
        ['S2 the fill does not say what it replaced', "${replaced ? 'Replaced ' + replaced + ' building' + (replaced === 1 ? '' : 's') + '. ' : ''}", ''],
        ['S2 the replaced count leaves out the hubs placed with the extractors', 'const replaced = this.plan.items.filter(i => !i.b.comesWithStake).length;', "const replaced = this.plan.items.filter(i => !i.b.comesWithStake && !/hub/.test(kindOf(i.b))).length;"],
        ['S3 placement scans the pad once per building (the old loop)', "if (!this.placeAll(list)) this.toast('The pad is full.', 'bad');", "for (const b of list) { const item = { uid: ++this.uid, b, cell: null }; item.cell = this.findCell(item); if (!item.cell) { this.toast('The pad is full.', 'bad'); break; } this.plan.items.push(item); }"],
        ['S3 the pad\'s flow lines test every building for every processor input (the old draw)', '(makers.get(res) || []).forEach(src => {\n                        if (src === i) return;', 'p.items.forEach(src => {\n                        if (src === i || !StakeData.outputs(src.b).includes(res) || src.b.comesWithStake) return;'],
        ['S3 the batch breaks a distance tie the other way', 'a.d - b.d || a.i - b.i', 'a.d - b.d || b.i - a.i'],
        ['S4 the line counts every processor on the pad (reviewer m1)', ".filter(b => kindOf(b) === 'processor' && this.lineRate(b, out) > 0);\n            if (!procs.length) return null;", ".filter(b => kindOf(b) === 'processor');\n            if (!procs.length) return null;"],
        ['S5 the storage caveat only in the hover title', 'One full store of inputs lasts <small>with nothing else stored</small></span>', 'One full store of inputs lasts</span>']
    ];
    const base = run(SRC, true); if (base.fail) { console.log('the clean run fails; fix that first: ' + base.failed.join(' | ')); process.exit(1); }
    let caught = 0;
    for (const [name, a, b] of M) {
        if (SRC.split(a).length !== 2) { console.log('MUTANT NOT APPLIED  ' + name); continue; }
        let r; try { r = run(SRC.replace(a, b), true); } catch (e) { r = { fail: 1, failed: ['THREW ' + String(e.message).slice(0, 70)] }; }
        if (r.fail) caught++;
        console.log((r.fail ? 'caught  ' : 'SURVIVED  ') + name + (r.fail ? '  <- ' + r.failed[0].slice(0, 90) : ''));
    }
    console.log(caught + ' of ' + M.length + ' mutants caught'); process.exit(caught === M.length ? 0 : 1);
}
const r = run(SRC, false);
if (r.report.length) { console.log('\nCompared with the guild member\'s table (report only, not tuned):'); r.report.forEach(l => console.log('  ' + l)); }
console.log(r.pass + ' passed, ' + r.fail + ' failed');
process.exit(r.fail ? 1 : 0);
