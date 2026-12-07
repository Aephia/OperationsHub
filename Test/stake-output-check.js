// Test/stake-output-check.js - Utils/StakeOutput.js against the chain.
//   node Test/stake-output-check.js
// (1) scores compute() on EVERY stake of Data/c4-live/latest.json against its stored out[] / use[] rows
//     (per 1,024 s = round(ps x 1024)); rates from Data/c4-live/config/claim_stake_buildings.json, bodies through
//     StakeOutput.fromBundle(Data/stake-bodies-data.js). Pass = every stake exact (the count is printed, not pinned).
// (2) negative controls - deliberately wrong rules that must score WORSE than the module.
// (3) unit cases worked out by hand in this file (not copied from compute).
// (4) the same file in a vm context with only `window` defined (the browser path) gives the same answers.
// When Data/c4-live is absent (1) and (2) are SKIPPED (said so, exit 0); (3) and (4) always run.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const MOD = path.join(ROOT, 'Utils', 'StakeOutput.js');
const SO = require(MOD);

let fails = 0;
function ok(cond, label, detail) {
    if (cond) console.log('  ok   ' + label);
    else { fails++; console.log('  FAIL ' + label + (detail !== undefined ? '  -> ' + JSON.stringify(detail) : '')); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- (3) unit cases from first principles ----------
console.log('(3) unit cases (hand-worked)');
const E = (r, raw) => ({ r, raw });
// 2^48 = 281474976710656. 1.3 x 2^48 = 3659174697238528 / 10 = 365917469723852.8 -> 365917469723853 (floor: ...852)
ok(SO.richInt(1.3) === 365917469723853n, 'richInt(1.3) rounds up to 365917469723853', String(SO.richInt(1.3)));
// 5.4 x 2^48 = 15199648742375424 / 10 = 1519964874237542.4 -> 1519964874237542 (Math.round on the double gives ...543)
ok(SO.richInt(5.4) === 1519964874237542n, 'richInt(5.4) = 1519964874237542 (double-rounding trap)', String(SO.richInt(5.4)));
ok(SO.richInt('281474976710656') === 281474976710656n, 'richInt of an integer string is the integer');
ok(SO.richInt(1) === 281474976710656n, 'richInt(1) = 2^48');
// 864000 per day x 1024 / 86400 = 10240 exactly; 84300 x 1024 / 86400 = 999.11 -> 999
ok(SO.ceilingOf([864000, 0, 0, 0, 0], 1) === 10240, 'ceilingOf exact quotient 10240');
ok(SO.ceilingOf([1, 84300, 1, 1, 1], 2) === 999, 'ceilingOf floors 999.11 to 999');
// 84350 x 1024 / 86400 = 999.70 -> floor 999 (round would give 1000)
ok(SO.ceilingOf([1, 1, 84350, 1, 1], 3) === 999, 'ceilingOf floors 999.70 to 999 (not rounded)');
ok(SO.ceilingOf(null, 1) === null && SO.ceilingOf([1, 2], 4) === null, 'ceilingOf unknown -> null');
ok(SO.perSecond(1024) === 1 && SO.WINDOW_S === 1024, 'perSecond / WINDOW_S');

// U1 one extractor below the ceiling: q 2 x raw 1024 x rich 1.5 = 3072; ceiling 10240; fuel ceil(3072/500) = 7
const U1 = { tier: 1, family: 'standard', stacks: [{ q: 2, extract: [E('Ore', 1024)] }], body: { rich: { Ore: 1.5 }, ceilDay: [864000, 0, 0, 0, 0] } };
const u1 = SO.compute(U1);
ok(eq(u1.out, [{ r: 'Ore', v: 3072 }]) && eq(u1.use, [{ r: 'Fuel', v: 7 }]) && u1.ceiling === 10240 && !u1.isCapped
    && u1.nominalTotal === 3072 && u1.cappedTotal === 3072 && u1.fuel === 7 && u1.complete, 'U1 one extractor below the ceiling', u1);

// U2 capped two cargos: A 1000, B 3000, N 4000 > C 999 -> A floor(999x1000/4000)=249, B floor(999x3000/4000)=749;
//    cappedTotal 998, fuel ceil(998/500) = 2
const U2 = { tier: 2, family: 'standard', stacks: [{ q: 1, extract: [E('A', 1000)] }, { q: 3, extract: [E('B', 1000)] }], body: { rich: { A: 1, B: 1 }, ceilDay: [1, 84300, 1, 1, 1] } };
const u2 = SO.compute(U2);
ok(eq(u2.out, [{ r: 'B', v: 749 }, { r: 'A', v: 249 }]) && eq(u2.use, [{ r: 'Fuel', v: 2 }]) && u2.isCapped && u2.ceiling === 999
    && u2.nominalTotal === 4000 && u2.cappedTotal === 998, 'U2 capped two-cargo stake', u2);
// the same body, cultivation family uses ceilDay of that family: fromBundle picks it (checked in U7)

// U3 processor with a short input: extract Ore 512; processor eats 1024 Ore, makes 1024 Metal (not throttled)
//    Ore 512-1024 = -512 -> use 512; Metal 1024 out; fuel ceil(512/500) = 2
const U3 = { tier: 1, family: 'standard', stacks: [{ q: 1, extract: [E('Ore', 512)] }, { q: 1, net: [E('Ore', -1024), E('Metal', 1024)] }], body: { rich: { Ore: 1 }, ceilDay: [864000, 0, 0, 0, 0] } };
const u3 = SO.compute(U3);
ok(eq(u3.out, [{ r: 'Metal', v: 1024 }]) && eq(u3.use, [{ r: 'Ore', v: 512 }, { r: 'Fuel', v: 2 }]), 'U3 processor with a short input', u3);

// U4 Fuel processor: extract X 6500 (fuel ceil(6500/500) = 13); processor eats 2048 X, makes 1024 Fuel
//    Fuel 1024 - 13 = 1011 out; X 6500 - 2048 = 4452 out; processor Fuel does not raise the burn
const U4 = { tier: 1, family: 'standard', stacks: [{ q: 1, extract: [E('X', 6500)] }, { q: 1, net: [E('X', -2048), E('Fuel', 1024)] }], body: { rich: { X: 1 }, ceilDay: [864000, 0, 0, 0, 0] } };
const u4 = SO.compute(U4);
ok(eq(u4.out, [{ r: 'X', v: 4452 }, { r: 'Fuel', v: 1011 }]) && eq(u4.use, []) && u4.fuel === 13, 'U4 Fuel processor nets the burn', u4);

// U5 body without the cargo: extractor of Y on a body holding only Z -> nothing, no fuel, Y named in noYield
const U5 = { tier: 1, family: 'standard', stacks: [{ q: 4, extract: [E('Y', 2048)] }], body: { rich: { Z: 3 }, ceilDay: [864000, 0, 0, 0, 0] } };
const u5 = SO.compute(U5);
ok(eq(u5.out, []) && eq(u5.use, []) && u5.fuel === 0 && eq(u5.noYield, ['Y']) && u5.rows.length === 0 && u5.complete, 'U5 body without the cargo yields nothing', u5);

// U6 body null: no richness invented - extraction left out, flagged; processor rows still exact
const U6 = { tier: 1, family: 'standard', stacks: [{ q: 2, extract: [E('Ore', 1024)] }, { q: 1, net: [E('Ore', -100), E('Metal', 100)] }], body: null };
const u6 = SO.compute(U6);
ok(u6.ceiling === null && !u6.isCapped && u6.complete === false && u6.bodyKnown === false && eq(u6.unknownRich, ['Ore'])
    && u6.nominalTotal === 0 && u6.fuel === 0 && eq(u6.out, [{ r: 'Metal', v: 100 }]) && eq(u6.use, [{ r: 'Ore', v: 100 }]), 'U6 body null: flagged, nothing invented', u6);
// body known, ceiling unknown: extraction exact, ceiling null, never capped
const u6b = SO.compute(Object.assign({}, U2, { body: { rich: { A: 1, B: 1 }, ceilDay: null } }));
ok(u6b.ceiling === null && !u6b.isCapped && u6b.cappedTotal === 4000 && u6b.complete, 'U6b ceiling unknown: uncapped, ceiling null', u6b);

// U7 fromBundle: a tiny hand-made bundle; index decoding and family choice
const BUN = { meta: { cargo: ['Arco', 'Carbon', 'Iron Ore'], sub: ['barren', 'dark'] }, bodies: { 'Sys|P1': { s: 1, r: { 2: 4.5, 0: '1266637395197952' }, std: [1, 2, 3, 4, 5], cult: [6, 7, 8, 9, 10] } } };
const fb = SO.fromBundle(BUN, 'Sys', 'P1', 'cultivation');
ok(fb && eq(fb.rich, { 'Arco': '1266637395197952', 'Iron Ore': 4.5 }) && eq(fb.ceilDay, [6, 7, 8, 9, 10]) && fb.sub === 'dark', 'U7 fromBundle decodes cargo/sub indices, picks the family', fb);
ok(eq(SO.fromBundle(BUN, 'Sys', 'P1', 'standard').ceilDay, [1, 2, 3, 4, 5]), 'U7 fromBundle standard family');
ok(SO.fromBundle(BUN, 'Sys', 'P9', 'standard') === null && SO.fromBundle(BUN, 'Sys|P1', '', 'standard') === null, 'U7 fromBundle: planet not in bundle -> null');
// 1266637395197952 = 4.5 x 2^48 exactly; the string path and the decimal path agree
ok(SO.richInt(fb.rich['Arco']) === SO.richInt(4.5), 'U7 integer-string richness equals the decimal it encodes');

// U9 the floor is per STACK: two stacks of q 1 x raw 1 x rich 1.5 each floor 1.5 -> 1, so 2 (a floor of the
//    cargo's sum would give floor(3.0) = 3); a third stack q 2 floors 3.0 -> 3; total 5; fuel ceil(5/500) = 1
const U9 = { tier: 1, family: 'standard', stacks: [{ q: 1, extract: [E('Ore', 1)] }, { q: 1, extract: [E('Ore', 1)] }, { q: 2, extract: [E('Ore', 1)] }], body: { rich: { Ore: 1.5 }, ceilDay: [864000, 0, 0, 0, 0] } };
const u9 = SO.compute(U9);
ok(u9.nominalTotal === 5 && eq(u9.out, [{ r: 'Ore', v: 5 }]) && eq(u9.use, [{ r: 'Fuel', v: 1 }]), 'U9 extraction floors per stack', u9);

// U8 bad input is refused
const throws = (f) => { try { f(); return false; } catch (e) { return e instanceof TypeError; } };
ok(throws(() => SO.compute(Object.assign({}, U1, { tier: 6 }))), 'U8 tier 6 refused');
ok(throws(() => SO.compute(Object.assign({}, U1, { family: 'x' }))), 'U8 unknown family refused');
ok(throws(() => SO.compute(Object.assign({}, U1, { stacks: [{ q: 1.5, extract: [E('Ore', 1)] }] }))), 'U8 fractional q refused');
ok(throws(() => SO.compute(Object.assign({}, U1, { stacks: [{ q: 1, extract: [E('Ore', '12e3')] }] }))), 'U8 non-integer raw refused');
ok(throws(() => SO.richInt('1.5')) && throws(() => SO.richInt(-1)) && throws(() => SO.richInt(NaN)), 'U8 bad richness refused');
ok(!throws(() => SO.compute(U1)), 'U8 positive control: a good input is accepted');

// ---------- (4) browser path: vm context with only window ----------
console.log('(4) browser path (vm, only window defined)');
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(MOD, 'utf8'), ctx, { filename: 'StakeOutput.js' });
const W = ctx.window.StakeOutput;
ok(!!W && typeof W.compute === 'function', 'window.StakeOutput is defined');
if (W) {
    const same = [U1, U2, U3, U4, U5, U6].every((u) => eq(JSON.parse(JSON.stringify(W.compute(u))), JSON.parse(JSON.stringify(SO.compute(u)))));
    ok(same, 'window.StakeOutput.compute == node compute on U1..U6');
    ok(eq(W.fromBundle(BUN, 'Sys', 'P1', 'standard'), SO.fromBundle(BUN, 'Sys', 'P1', 'standard')), 'window fromBundle == node fromBundle');
}

// ---------- (1) + (2) every live stake ----------
const LIVE = path.join(ROOT, 'Data', 'c4-live');
const files = { latest: path.join(LIVE, 'latest.json'), bodies: path.join(LIVE, 'bodies.json'), bld: path.join(LIVE, 'config', 'claim_stake_buildings.json') };
const missing = Object.values(files).filter((f) => !fs.existsSync(f));
if (missing.length) {
    console.log('(1)(2) SKIPPED - Data/c4-live is absent here (' + missing.map((f) => path.relative(ROOT, f)).join(', ') + ')');
} else {
    const L = JSON.parse(fs.readFileSync(files.latest, 'utf8'));
    const BOD = JSON.parse(fs.readFileSync(files.bodies, 'utf8'));
    const BLD = JSON.parse(fs.readFileSync(files.bld, 'utf8'));
    const bundle = require(path.join(ROOT, 'Data', 'stake-bodies-data.js'));
    const defs = new Map(BLD.rows.map((r) => [r.id, r]));
    const bodyName = new Map(BOD.bodies.map((b) => [b.a, b.n]));
    const famOf = (s) => (s.defName || '').startsWith('Cultivation') ? 'cultivation' : 'standard';
    const per = (ps) => Math.round(ps * 1024);
    const rowsMap = (a, key) => new Map(a.map((o) => [o.r, o[key]]));
    const sameMap = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
    const stakes = L.stakes || [];
    console.log('(1) every stake of latest.json (generatedAt ' + L.generatedAt + '): ' + stakes.length + ' stakes');
    if (!stakes.length) { fails++; console.log('  FAIL no stakes in latest.json - refusing to score an empty read'); }

    // a stake -> compute() arguments, or a reason it cannot be built
    function argsOf(s) {
        const stacks = [];
        for (const b of s.bl || []) {
            const d = defs.get(b.id);
            if (!d) return { why: 'unknown building ' + b.id };
            stacks.push({ q: b.q, extract: d.resourceExtraction.map((e) => E(e.cargo, e.rate.raw)), net: d.netResourceProduction.map((e) => E(e.cargo, e.rate.raw)) });
        }
        const fam = famOf(s);
        const body = SO.fromBundle(bundle, s.sysName, bodyName.get(s.body), fam);
        if (!body) return { why: 'body not in bundle' };
        return { a: { tier: s.tier, family: fam, stacks, body } };
    }
    const exactOf = (s, res) => sameMap(rowsMap(res.out, 'v'), new Map((s.out || []).map((o) => [o.r, per(o.ps)])))
        && sameMap(rowsMap(res.use, 'v'), new Map((s.use || []).map((o) => [o.r, per(o.ps)])));

    // re-derive R2..R4 from a result under a wrong rule (for the negative controls)
    function reflow(res, ceilQ, fuelFrom) {
        // processor net per cargo = net - capped (+ fuel on the Fuel row)
        const procN = new Map(res.rows.map((x) => [x.r, x.net - x.capped + (x.r === 'Fuel' ? res.fuel : 0)]));
        const N = res.rows.reduce((t, x) => t + x.nominal, 0);
        const capped = new Map(res.rows.map((x) => [x.r, ceilQ ? ceilQ(x.nominal, N) : x.capped]));
        const capT = [...capped.values()].reduce((t, v) => t + v, 0);
        const pre = new Map(res.rows.map((x) => [x.r, capped.get(x.r) + procN.get(x.r)]));
        const base = fuelFrom === 'out' ? [...pre.values()].filter((v) => v > 0).reduce((t, v) => t + v, 0) : capT;
        const fuel = Math.ceil(base / 500);
        if (fuel > 0 && !pre.has('Fuel')) pre.set('Fuel', 0);
        if (pre.has('Fuel')) pre.set('Fuel', pre.get('Fuel') - fuel);
        const out = [], use = [];
        for (const [r, v] of pre) { if (v > 0) out.push({ r, v }); else if (v < 0) use.push({ r, v: -v }); }
        return { out, use };
    }
    const floorRich = (body) => Object.assign({}, body, { rich: Object.fromEntries(Object.entries(body.rich).map(([k, v]) => [k, typeof v === 'number' ? String(BigInt(Math.floor(v * 2 ** 48))) : v])) });
    const dblRich = (body) => Object.assign({}, body, { rich: Object.fromEntries(Object.entries(body.rich).map(([k, v]) => [k, typeof v === 'number' ? String(BigInt(Math.round(v * 2 ** 48))) : v])) });
    const NEG = {
        'no ceiling': (s, A) => SO.compute(Object.assign({}, A, { body: Object.assign({}, A.body, { ceilDay: null }) })),
        'richness floor(decimal x 2^48)': (s, A) => SO.compute(Object.assign({}, A, { body: floorRich(A.body) })),
        // INFO, not a gate: the off-by-one this makes in richInt (1,048 of 21,793 chain rows) did not change any live
        // stake's floored output on the 2026-12-03 read, so the read cannot tell it apart; the unit case
        // richInt(5.4) in (3) is what guards it.
        'INFO richness Math.round(double x 2^48)': (s, A) => SO.compute(Object.assign({}, A, { body: dblRich(A.body) })),
        'fuel from stored output (processor output included)': (s, A) => reflow(SO.compute(A), null, 'out'),
        'ceiling by exact quotient v x 1024 / 86400': (s, A) => {
            const v = BigInt(A.body.ceilDay[s.tier - 1]);
            const r = SO.compute(Object.assign({}, A, { body: Object.assign({}, A.body, { ceilDay: null }) }));
            return reflow(r, (e, N) => (BigInt(N) * 86400n > v * 1024n ? Number(v * 1024n * BigInt(e) / (86400n * BigInt(N))) : e), 'capped');
        },
        // positive control for reflow itself: the true rule run through the same re-derivation must stay exact
        'CONTROL reflow with the true rule (must equal the module)': (s, A) => reflow(SO.compute(A), null, 'capped'),
    };

    const byTier = {}, wrong = [];
    const negScore = Object.fromEntries(Object.keys(NEG).map((k) => [k, 0]));
    let exact = 0, capped = 0;
    for (const s of stakes) {
        const t = byTier[s.tier] = byTier[s.tier] || { n: 0, exact: 0, wrong: 0 };
        t.n++;
        const g = argsOf(s);
        if (!g.a) { t.wrong++; wrong.push(s.a + ' T' + s.tier + ' ' + g.why); continue; }
        let res;
        try { res = SO.compute(g.a); } catch (e) { t.wrong++; wrong.push(s.a + ' T' + s.tier + ' threw ' + e.message); continue; }
        if (res.isCapped) capped++;
        if (exactOf(s, res)) { exact++; t.exact++; } else {
            t.wrong++;
            wrong.push(s.a + ' T' + s.tier + ' ' + s.sysName + '|' + bodyName.get(s.body) + ' want out ' + JSON.stringify((s.out || []).map((o) => [o.r, per(o.ps)]))
                + ' use ' + JSON.stringify((s.use || []).map((o) => [o.r, per(o.ps)])) + ' got out ' + JSON.stringify(res.out.map((o) => [o.r, o.v])) + ' use ' + JSON.stringify(res.use.map((o) => [o.r, o.v])));
        }
        for (const [k, f] of Object.entries(NEG)) { try { if (exactOf(s, f(s, g.a))) negScore[k]++; } catch (e) { /* a throw is a miss */ } }
    }
    for (const tier of Object.keys(byTier).sort()) { const t = byTier[tier]; console.log('  T' + tier + '  n ' + t.n + '  exact ' + t.exact + '  wrong ' + t.wrong); }
    console.log('  capped by the ceiling: ' + capped + ' of ' + stakes.length);
    for (const w of wrong) console.log('  WRONG ' + w);
    ok(stakes.length > 0 && exact === stakes.length, 'every stake exact: ' + exact + ' of ' + stakes.length);
    ok(capped > 0, 'positive control: the read holds capped stakes (' + capped + '), so R2 was exercised');

    console.log('(2) negative controls (must score WORSE than ' + exact + ')');
    for (const [k, n] of Object.entries(negScore)) {
        if (k.startsWith('CONTROL')) ok(n === exact, k + ': ' + n + ' of ' + stakes.length);
        else if (k.startsWith('INFO')) console.log('  info ' + k + ': ' + n + ' of ' + stakes.length + ' exact');
        else ok(n < exact, k + ': ' + n + ' of ' + stakes.length + ' exact');
    }
}

console.log(fails ? 'stake-output-check: ' + fails + ' FAILED' : 'stake-output-check: all passed');
process.exit(fails ? 1 : 0);
