#!/usr/bin/env node
// command-deck-chain-check.js (2026-12-07) - the Command Deck's StakeEngine (CommandDeck/deck-model.js) on the chain:
// building rows from Data/stake-chain-data.js, output through Utils/StakeOutput.js with Data/stake-bodies-data.js.
//   (i)   every live stake of Data/c4-live/latest.json the Deck's plan shape can express is rebuilt as a Deck plan
//         (extractor stacks by raw and building tier; processors one of each, as the stake card holds them) and
//         production() x 1,024 must equal the stake's stored out[] / use[] rows exactly. Stakes the Deck cannot express are
//         counted out by reason. SKIP (exit 0, said so) without the read.
//   (ii)  negative controls that must FAIL (i): the ceiling removed; the export's rates instead of the chain's. Each is
//         deck-model.js with ONE exact line replaced (asserted to hit once), run in a vm context.
//   (iii) unit plans whose expectations are computed HERE from the chain rows and the bodies bundle with BigInt (not
//         through StakeOutput).
//   (iv)  the fallback: no bundles -> engine.chain false and the export figures of the pre-change engine.
//   (v)   auto-fill stops at the planet's ceiling; a control planet where it does not reach it fills every slot.
//   node Test/command-deck-chain-check.js     exit 0 = all PASS
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
global.window = global;
const load = f => require(path.join(ROOT, f));
const D = { buildings: load('Data/buildings-data.js'), recipes: load('Data/recipes-data.js'), resources: load('Data/resources-data.js'), planets: load('Data/planet-data.js') };
const SC = load('Data/stake-chain-data.js'), SB = load('Data/stake-bodies-data.js'), SO = load('Utils/StakeOutput.js');
load('ResourcesExplorer/resource-model.js'); load('RecipeExplorer/recipe-model.js'); load('CommandDeck/deck-model.js');
const rm = new window.ResourceModel(D.resources.resources, D.recipes.recipes, D.planets, D.buildings.buildings);
const SRC = fs.readFileSync(path.join(ROOT, 'CommandDeck', 'deck-model.js'), 'utf8');
const INPUTS = { stakeChain: SC, stakeBodies: SB, StakeOutput: SO };
const se = new window.CommandDeck.StakeEngine(D.buildings, rm, D.planets, INPUTS);

let pass = 0, fail = 0;
// a Map from another vm realm is not instanceof this realm's Map: test the shape
const isMap = x => !!x && typeof x === 'object' && typeof x.get === 'function' && typeof x.entries === 'function' && typeof x.has === 'function';
const js = v => JSON.stringify(v, (k, x) => (isMap(x) ? Object.fromEntries(x.entries()) : typeof x === 'bigint' ? String(x) : x));
function ok(cond, label, detail) {
    let c; try { c = typeof cond === 'function' ? cond() : cond; } catch (e) { c = false; detail = 'THREW ' + e.message; }
    if (c) pass++; else fail++;
    console.log((c ? 'PASS  ' : 'FAIL  ') + label + (c || detail === undefined ? '' : '  ' + (typeof detail === 'string' ? detail : js(detail))));
}
// an engine from deck-model.js with one exact replacement (null = unchanged source); the replacement must hit once
function engineFrom(from, to, inputs) {
    let src = SRC;
    if (from !== null) { const n = src.split(from).length - 1; if (n !== 1) throw new Error('mutant hits ' + n + ' times: ' + from.slice(0, 60)); src = src.replace(from, () => to); }
    const box = { console, Math, JSON, Object, Array, Map, Set, Number, String, Boolean, RegExp, Error, TypeError, BigInt, Infinity, NaN, isFinite, parseInt, parseFloat };
    box.window = box;
    vm.runInNewContext(src, box, { filename: 'deck-model.mutant.js' });
    return new box.CommandDeck.StakeEngine(D.buildings, rm, D.planets, inputs === undefined ? INPUTS : inputs);
}

// ---------- independent rules (BigInt, from the chain rows and the bundle; not StakeOutput) ----------
const Q48 = 2n ** 48n;
function richBig(v) {                                     // round(decimal x 2^48) half up, from the decimal's digits
    if (typeof v === 'string') return BigInt(v);
    const s = String(v); if (/e/i.test(s)) throw new Error('exponent richness ' + s);
    const [a, b = ''] = s.split('.'), d = 10n ** BigInt(b.length), p = BigInt(a + b);
    return (2n * p * Q48 + d) / (2n * d);
}
const cargoIdx = new Map(SB.meta.cargo.map((n, i) => [n, String(i)]));
const bodyRow = (p) => SB.bodies[p.system + '|' + p.name];
const richOf = (p, cargo) => { const b = bodyRow(p), i = cargoIdx.get(cargo); return b && i != null && b.r[i] != null ? richBig(b.r[i]) : null; };
const ceilOf = (p, fam, tier) => { const b = bodyRow(p); const v = b && (fam === 'cultivation' ? b.cult : b.std)[tier - 1]; return v == null ? null : BigInt(v) * 1024n / 86400n; };
const rawOf = ps => BigInt(Math.round(Number(ps) * 1024));
const chainRow = b => Object.values(SC.buildings).find(c => c.id === b.chainId);
// per cargo nominal of a list of [chain row, q] on planet p
function nominalOf(p, list) {
    const m = new Map();
    list.forEach(([c, q]) => (c.extract || []).forEach(x => { const R = richOf(p, x.r); if (R === null) return; m.set(x.r, (m.get(x.r) || 0n) + BigInt(q) * rawOf(x.ps) * R / Q48); }));
    return m;
}
const sumBig = m => { let a = 0n; m.forEach(v => { a += v; }); return a; };
// production() -> chain-named per 1,024 s: v = net - hauled, minus the burn on Fuel; must be integers
const deckToChain = new Map(); se.bl.forEach(b => (b.chainIds || new Map()).forEach((id, r) => { if (!deckToChain.has(id)) deckToChain.set(id, r); }));
deckToChain.set('chain-gold', 'Gold'); deckToChain.set('chain-resonium', 'Resonium');
function chainRows(P) {
    const v = new Map(), add = (k, x) => v.set(k, (v.get(k) || 0) + x);
    P.net.forEach((x, k) => add(k, x)); P.hauled.forEach((x, k) => add(k, -x)); if (P.fuel) add('fuel', -P.fuel);
    const out = new Map(), use = new Map(); let frac = null;
    v.forEach((x, k) => { const w = x * 1024, n = Math.round(w); if (Math.abs(w - n) > 1e-6) frac = k + ' ' + w; const name = deckToChain.get(k) || k; if (n > 0) out.set(name, n); else if (n < 0) use.set(name, -n); });
    return { out, use, frac };
}
const same = (a, b) => a.size === b.size && [...a].every(([k, x]) => b.get(k) === x);

// ---------- (i) every live stake ----------
const LIVE = path.join(ROOT, 'Data', 'c4-live'), latestF = path.join(LIVE, 'latest.json'), bodiesF = path.join(LIVE, 'bodies.json');
let liveScore = null;
function scoreLive(E, label, quiet) {
    const L = JSON.parse(fs.readFileSync(latestF, 'utf8')), BOD = JSON.parse(fs.readFileSync(bodiesF, 'utf8'));
    const bodyName = new Map(BOD.bodies.map(b => [b.a, b.n]));
    const byChain = new Map(); E.bl.forEach(b => { if (!byChain.has(b.chainId)) byChain.set(b.chainId, []); byChain.get(b.chainId).push(b); });
    const why = {}, wrong = []; let expressible = 0, exact = 0;
    const out = (s, w) => { why[w] = (why[w] || 0) + 1; };
    (L.stakes || []).forEach(s => {
        const pn = bodyName.get(s.body), planet = E.planets.find(p => p.system === s.sysName && p.name === pn);
        if (!planet) return out(s, 'planet not in the Deck');
        const alloc = {}, procs = []; let bad = '';
        s.bl.forEach(r => {
            if (bad) return;
            const bs = byChain.get(r.id); if (!bs) { bad = 'building not on the Deck'; return; }
            const b = bs[0], tags = b.addedTags || [];
            if (tags.includes('extractor')) {
                const raw = Object.keys(b.resourceExtractionRate || {})[0], got = E.extractorFor(planet, raw, s.tier, b.tier);
                if (!got || got.chainId !== r.id) { bad = 'extractor not offered here'; return; }
                alloc[raw] = alloc[raw] || {}; alloc[raw][b.tier] = (alloc[raw][b.tier] || 0) + r.q;
            } else if (tags.includes('processor')) {
                if (r.q !== 1) { bad = 'processor x' + r.q + ' (the Deck holds one of each)'; return; }
                if (!E.processable(planet, s.tier).some(x => x.chainId === r.id)) { bad = 'processor not offered here'; return; }
                procs.push(b.id);
            } else if (r.k === 'central_hub' || r.k === 'cultivation_hub') {
                if (b.tier !== s.tier) bad = 'hub tier differs from the stake';
            } else if ((b.chainExtract || []).length || (b.chainNet || []).length) {
                bad = 'a ' + (tags.includes('farm') ? 'farm' : r.k) + ' (the Deck offers extractors and processors only)';
            }
        });
        if (bad) return out(s, bad);
        const plan = E.packAlloc(E.stacks(alloc, s.tier), s.tier);
        // the Deck's stake kind follows what stands on it: an empty (or all-neutral) cultivation stake reads standard
        const fam = String(s.defName || '').startsWith('Cultivation') ? 'cultivation' : 'standard';
        if (E.layout(planet, s.tier, plan, procs).kind !== fam) return out(s, 'a ' + fam + ' stake whose buildings make the Deck lay out the other kind');
        expressible++;
        const P = E.production(planet, s.tier, plan, procs);
        const R = chainRows(P), per = ps => Math.round(ps * 1024);
        const wo = new Map((s.out || []).map(o => [o.r, per(o.ps)])), wu = new Map((s.use || []).map(o => [o.r, per(o.ps)]));
        if (!R.frac && same(R.out, wo) && same(R.use, wu)) exact++;
        else wrong.push(s.a.slice(0, 8) + ' T' + s.tier + ' ' + planet.name + (R.frac ? ' non-integer ' + R.frac : '') + ' got out ' + js(R.out) + ' use ' + js(R.use) + ' want out ' + js(wo) + ' use ' + js(wu));
    });
    const n = (L.stakes || []).length;
    if (!quiet) {
        console.log(`(i) ${label}: ${n} live stakes (generatedAt ${L.generatedAt}); expressible ${expressible} (${(100 * expressible / n).toFixed(1)}% of the read); exact ${exact}; wrong ${wrong.length}`);
        console.log('    not expressible, by reason: ' + js(why));
        wrong.slice(0, 40).forEach(w => console.log('    WRONG ' + w));
    }
    return { n, expressible, exact, wrong: wrong.length };
}
if (!fs.existsSync(latestF) || !fs.existsSync(bodiesF)) {
    console.log('(i)(ii) SKIPPED - Data/c4-live/latest.json or bodies.json is absent here');
} else {
    liveScore = scoreLive(se, 'engine on chain');
    ok(liveScore.n > 0 && liveScore.expressible > 0 && liveScore.exact === liveScore.expressible, `(i) every expressible live stake exact (${liveScore.exact} of ${liveScore.expressible})`, liveScore);
    ok(liveScore.expressible >= liveScore.n / 2, '(i) at least half of the read is expressible (a shape regression would shrink it)', liveScore);
    // (ii) negative controls
    const M1 = engineFrom('const res = SO.compute({ tier, family, stacks: Array.from(stacks.values()).map(toStack), body });',
        'const res = SO.compute({ tier, family, stacks: Array.from(stacks.values()).map(toStack), body: body && { rich: body.rich, ceilDay: null } });');
    const m1 = scoreLive(M1, 'MUTANT ceiling removed', true);
    ok(m1.wrong > 0, `(ii) mutant "ceiling removed" makes (i) fail (${m1.wrong} wrong)`, m1);
    const M2 = engineFrom("chainExtract: (c.extract || []).map(x => ({ r: String(x.r), raw: raw(x.ps) })), chainNet: (c.net || []).map(x => ({ r: String(x.r), raw: raw(x.ps) }))",
        "chainExtract: (c.extract || []).map(x => ({ r: String(x.r), raw: raw((b.resourceExtractionRate || {})[ids.get(String(x.r))] || 0) })), chainNet: (c.net || []).map(x => ({ r: String(x.r), raw: raw((b.resourceRate || {})[ids.get(String(x.r))] || 0) }))");
    const m2 = scoreLive(M2, 'MUTANT export rates', true);
    ok(m2.wrong > 0, `(ii) mutant "the export's rates instead of the chain's" makes (i) fail (${m2.wrong} wrong)`, m2);
    const m0 = scoreLive(engineFrom(null, null), 'unchanged source in vm', true);
    ok(m0.exact === liveScore.exact && m0.wrong === 0, '(ii) positive control: the unchanged source in the same vm harness scores exact', m0);
}

// ---------- (iii) unit plans ----------
console.log('(iii) unit plans (expectations from the chain rows and the bundle, BigInt)');
ok(se.chain === true, 'engine.chain is true with the three inputs');
ok(se.chainInfo.missed.length === 0 && se.chainInfo.matched === D.buildings.buildings.length, `every export building has a chain row (${se.chainInfo.matched} matched, missed ${js(se.chainInfo.missed.slice(0, 10))})`);
// a standard planet + raw + tier with an extractor; pick by a predicate on richness
const stakeable = se.planets.filter(p => p.stakeable && bodyRow(p));
function pick(tier, pred) {
    for (const p of stakeable) {
        for (const row of se.extractable(p, tier)) {
            if (row.kind !== 'standard') continue;
            const cargo = row.b.chainExtract[0].r, R = richOf(p, cargo);
            if (R !== null && pred(R, p, row)) return { p, row, cargo, R };
        }
    }
    return null;
}
function expectPlain(P, x, n, tier) {   // n extractors of x.row at the stake's tier, plus the central hub's passive rows
    const L = P.layout, hub = L.items.find(i => i.role === 'central').b;
    const nom = nominalOf(x.p, [[chainRow(x.row.b), n], [chainRow(hub), 1]]), N = sumBig(nom), C = ceilOf(x.p, 'standard', tier);
    const capped = new Map(); nom.forEach((v, k) => capped.set(k, C !== null && N > C ? C * v / N : v));
    const T = sumBig(capped);
    return { nom, N, C, capped, T, fuel: (T + 499n) / 500n };
}
const avail = P => { const m = new Map(); P.extracted.forEach((v, k) => m.set(k, (m.get(k) || 0) + v)); P.passive.forEach((v, k) => m.set(k, (m.get(k) || 0) + v)); return m; };
function unit(label, x, n, tier) {
    if (!x) { ok(false, label + ': no subject found'); return null; }
    const P = se.production(x.p, tier, { [x.row.raw]: n }, []), E = expectPlain(P, x, n, tier);
    const got = avail(P), deck = new Map(); E.capped.forEach((v, k) => { if (v > 0n) deck.set(se.bl.find(b => b.chainIds && b.chainIds.has(k)).chainIds.get(k), Number(v)); });
    const g1024 = new Map(); got.forEach((v, k) => g1024.set(k, Math.round(v * 1024)));
    ok(same(g1024, deck) && P.fuel * 1024 === Number(E.fuel) && P.isCapped === (E.C !== null && E.N > E.C) && P.ceiling * 1024 === Number(E.C) && P.nominal * 1024 === Number(E.N),
        `${label}: ${x.p.system}|${x.p.name} T${tier} ${n} x ${x.row.b.name} (richness int ${x.R}) -> per 1,024 s ${js(deck)}, fuel ${E.fuel}, ceiling ${E.C}, N ${E.N}`,
        { got: g1024, fuel: P.fuel * 1024, isCapped: P.isCapped, ceiling: P.ceiling * 1024, nominal: P.nominal * 1024 });
    return { P, E };
}
const u1 = unit('U1 one extractor, richness 1', pick(1, R => R === Q48), 1, 1);
const x2 = pick(1, (R, p, row) => R >= 2n * Q48 && !se.production(p, 1, { [row.raw]: 1 }, []).isCapped);
const u2 = unit('U2 one extractor, a rich planet (richness >= 2), under the ceiling', x2, 1, 1);
ok(() => u1 && u2 && u2.E.N > u1.E.N, 'U2 rich planet yields more than U1 (richness applies)');
// U3 over the ceiling: n extractors with N > C; one more changes nothing in the capped total
// (a planet where the central hub yields nothing passive: one cargo, so the capped total is the ceiling itself. With
// several cargos the per-cargo floors can move the capped total by a unit either way - U3c)
const x3 = pick(1, (R, p, row) => { const C = ceilOf(p, 'standard', 1); return C !== null && C > 0n && rawOf(chainRow(row.b).extract[0].ps) * R / Q48 * 2n > C && se.layout(p, 1, { [row.raw]: 3 }, []).ok && [...se.production(p, 1, { [row.raw]: 1 }, []).passive.keys()].every(k => k === row.raw); });
const u3 = unit('U3 over the ceiling (2 extractors)', x3, 2, 1);
const u3b = unit('U3 over the ceiling (3 extractors)', x3, 3, 1);
ok(() => u3.P.isCapped && u3b.P.isCapped && u3.P.capped === u3b.P.capped && u3.P.capped === u3.P.ceiling && u3b.P.lost > u3.P.lost, 'U3 one more extractor over the ceiling: capped total unchanged (= the ceiling), more lost', u3 && { a: u3.P.capped, b: u3b.P.capped });
// U3c several cargos over the ceiling (hub passive rows too): every cargo floor(C x v / N), as computed in unit()
const x3c = pick(1, (R, p, row) => { const C = ceilOf(p, 'standard', 1); return C !== null && C > 0n && rawOf(chainRow(row.b).extract[0].ps) * R / Q48 * 2n > C && se.layout(p, 1, { [row.raw]: 3 }, []).ok && se.production(p, 1, { [row.raw]: 1 }, []).passive.size >= 2; });
unit('U3c over the ceiling with hub passive cargos (3 extractors)', x3c, 3, 1);
ok(() => { const g = se.extractorGain(x3.p, 1, { [x3.row.raw]: 2 }, [], x3.row.raw); return g.gain === 0 && g.isCapped; }, 'U3 extractorGain says the next extractor adds 0 on the capped stake');
ok(() => { const g = se.extractorGain(u1 && pick(1, R => R === Q48).p, 1, {}, [], pick(1, R => R === Q48).row.raw); return g.gain > 0 && !g.isCapped; }, 'U3 control: extractorGain on an empty stake is > 0');
// U4 cultivation: Eden Garden Tier 1, the two ceilings differ (913 standard vs 908 cultivation per 1,024 s on 2026-12-07)
(function () {
    // Eden Garden's cultivation crop is a farm (the Deck offers no farms), so its two ceilings are checked through a
    // standard stake (U4a) and the cultivation family on the first planet with a cultivation extractor and two ceilings (U4b)
    const eg = se.planets.find(q => q.name === 'Eden Garden' && bodyRow(q));
    if (!eg) return ok(false, 'U4 Eden Garden not found');
    const egs = ceilOf(eg, 'standard', 1), egc = ceilOf(eg, 'cultivation', 1), egRow = se.extractable(eg, 1).find(r => r.kind === 'standard');
    ok(() => egs !== egc && se.production(eg, 1, { [egRow.raw]: 1 }, []).ceiling * 1024 === Number(egs), `U4a Eden Garden T1 standard stake: ceiling ${egs} per 1,024 s (the cultivation family's is ${egc})`);
    let p = null, row = null;
    for (const q of stakeable) { const r = se.extractable(q, 1).find(x => x.kind === 'cultivation'); if (r && ceilOf(q, 'standard', 1) !== ceilOf(q, 'cultivation', 1)) { p = q; row = r; break; } }
    if (!p) return ok(false, 'U4b no planet with a cultivation extractor and two different Tier 1 ceilings');
    const cs = ceilOf(p, 'standard', 1), cc = ceilOf(p, 'cultivation', 1);
    const P = se.production(p, 1, { [row.raw]: 1 }, []);
    const hub = P.layout.items.find(i => i.role === 'central').b, nom = nominalOf(p, [[chainRow(row.b), 1], [chainRow(hub), 1]]), N = sumBig(nom);
    ok(cs !== cc && P.layout.kind === 'cultivation' && P.ceiling * 1024 === Number(cc) && P.nominal * 1024 === Number(N) && P.body && P.body.family === 'cultivation',
        `U4b cultivation stake on ${p.system}|${p.name} uses the cultivation ceiling (${cc}; standard ${cs}), N ${N}, hub ${hub.name}`, { ceiling: P.ceiling * 1024, kind: P.layout.kind, body: P.body });
})();
// U5 a processor with a hauled input on a capped stake: output at its full chain rate, the input hauled, nothing capped
(function () {
    for (const x of [x3]) {
        if (!x) break;
        const pr = se.processable(x.p, 1).find(b => se.inputs(b).length && se.inputs(b).every(([k]) => k !== x.row.raw && !x.p.deposits.has(k)));
        if (!pr) return ok(false, 'U5 no processor with only hauled inputs on ' + x.p.name);
        const P = se.production(x.p, 1, { [x.row.raw]: 3 }, [pr.id]);
        if (!P.layout.ok) return ok(false, 'U5 layout does not fit', P.layout.reason);
        const c = chainRow(pr), exp = new Map(), hauledExp = new Map();
        (c.net || []).forEach(r => { const id = pr.chainIds.get(r.r), k = (id === 'gold' || id === 'resonium') ? 'chain-' + id : id, v = Number(rawOf(r.ps)); if (v > 0) exp.set(k, v); else hauledExp.set(k, -v); });
        const made = new Map(), hau = new Map(); P.made.forEach((v, k) => made.set(k, v * 1024)); P.hauled.forEach((v, k) => hau.set(k, v * 1024));
        ok(P.isCapped && same(made, exp) && same(hau, hauledExp) && P.capped === u3b.P.capped,
            `U5 ${pr.name} on the capped stake: makes ${js(exp)} per 1,024 s (full chain rate), hauls ${js(hauledExp)}, capped raw unchanged`, { made, hau, isCapped: P.isCapped });
    }
})();

// ---------- (iv) fallback ----------
console.log('(iv) fallback without the bundles');
(function () {
    const PRE = process.env.DECK_PRE_SRC;   // optional: the pre-change deck-model.js to compare against byte-for-byte figures
    const fb = new window.CommandDeck.StakeEngine(D.buildings, rm, D.planets, null);
    ok(fb.chain === false && fb.SO === null, 'engine built with null inputs: chain false');
    ok(new window.CommandDeck.StakeEngine(D.buildings, rm, D.planets, { stakeChain: SC, stakeBodies: SB }).chain === false, 'engine missing StakeOutput: chain false');
    ok(new window.CommandDeck.StakeEngine(D.buildings, rm, D.planets).chain === true, 'engine with no 4th argument reads window.stakeChain / stakeBodies / StakeOutput: chain true');
    const b = fb.by.get('copper-ore-extractor-t1'), raw = D.buildings.buildings.find(x => x.id === 'copper-ore-extractor-t1');
    ok(b === raw, 'fallback rows are the export rows themselves (copper-ore-extractor-t1 rate ' + raw.resourceExtractionRate['copper-ore'] + ')');
    ok(se.by.get('copper-ore-extractor-t1').resourceExtractionRate['copper-ore'] === 0.2998046875, 'chain row: Tier 1 copper extractor 0.2998046875 a second (307 / 1,024)', se.by.get('copper-ore-extractor-t1').resourceExtractionRate);
    // the fallback's figures equal the pre-change engine's (when its source is given) or, always, the export arithmetic
    const p = fb.planets.find(q => q.stakeable && q.deposits.has('copper-ore') && fb.extractorFor(q, 'copper-ore', 1));
    const P = fb.production(p, 1, { 'copper-ore': 2 }, []), PR = fb.production(p, 1, { 'copper-ore': 2 }, [], { richness: true });
    const r = p.deposits.get('copper-ore').richness;
    ok(Math.abs(P.extracted.get('copper-ore') - 2 * raw.resourceExtractionRate['copper-ore']) < 1e-12 && Math.abs(PR.extracted.get('copper-ore') - 2 * raw.resourceExtractionRate['copper-ore'] * r) < 1e-12 && P.chain === false && P.ceiling === null,
        'fallback production: export rate x count, richness option still honoured, chain false', { a: P.extracted.get('copper-ore'), b: PR.extracted.get('copper-ore'), r });
    ok(P.fuel > 0 && Math.abs(P.fuel - P.layout.items.reduce((a, it) => a + Math.max(0, -((it.b.resourceRate || {}).fuel || 0)) * it.n, 0)) < 1e-12, 'fallback fuel = the export per-building fuel rates', P.fuel);
    if (PRE && fs.existsSync(PRE)) {
        const box = { console }; box.window = box; vm.runInNewContext(fs.readFileSync(PRE, 'utf8'), box);
        const old = new box.CommandDeck.StakeEngine(D.buildings, rm, D.planets);
        const strip = x => js({ net: x.net, extracted: x.extracted, passive: x.passive, made: x.made, hauled: x.hauled, fuel: x.fuel, used: x.layout.used, power: x.layout.power, storage: x.layout.storage });
        let diff = 0, n = 0;
        fb.planets.filter(q => q.stakeable).slice(0, 300).forEach(q => [1, 3].forEach(t => {
            const ex = fb.extractable(q, t).slice(0, 2), pr = fb.processable(q, t).slice(0, 2).map(x => x.id), al = {}; ex.forEach(e => { al[e.raw] = 2; });
            [false, true].forEach(rich => { n++; if (strip(fb.production(q, t, al, pr, { richness: rich })) !== strip(old.production(old.planetByKey.get(q.key), t, al, pr, { richness: rich }))) diff++; });
        }));
        ok(diff === 0 && n > 100, `fallback figures identical to the pre-change engine on ${n} plans (${PRE})`, { diff, n });
    } else console.log('      (pre-change comparison skipped: set DECK_PRE_SRC to the pre-change deck-model.js)');
    // richness: false on chain = no option
    const x = x2;
    ok(() => js(se.production(x.p, 1, { [x.row.raw]: 1 }, [], { richness: false }).perWindow) === js(se.production(x.p, 1, { [x.row.raw]: 1 }, []).perWindow), 'on chain richness: false gives the same figures as no option');
})();

// ---------- (v) auto-fill stops at the ceiling ----------
console.log('(v) auto-fill');
(function () {
    const slotFill = (p, tier, raw) => { let n = 0; while (n < 5000 && se.layout(p, tier, { [raw]: n + 1 }, []).ok) n++; return n; };
    // a planet whose ceiling is reached before the slots run out
    if (x3) {
        const a = se.autoAlloc(x3.p, 1, [x3.row.raw], []), n = a[x3.row.raw] || 0, full = slotFill(x3.p, 1, x3.row.raw);
        const c = se.cappedRaw(x3.p, 1, a, []), cLess = se.cappedRaw(x3.p, 1, { [x3.row.raw]: n - 1 }, []);
        ok(n < full && c.isCapped && !cLess.isCapped && c.total > cLess.total, `(v) auto-fill on ${x3.p.name} T1 stops at the ceiling: ${n} extractors (slots fit ${full}); n-1 is under it`, { n, full, c, cLess });
    } else ok(false, '(v) no capped subject');
    // control: a planet with a ceiling the slots cannot reach - auto-fill fills every slot
    let ctl = null;
    for (const p of stakeable) {
        const row = se.extractable(p, 1).find(r => r.kind === 'standard'); if (!row) continue;
        const full = slotFill(p, 1, row.raw); if (!full) continue;
        if (!se.cappedRaw(p, 1, { [row.raw]: full }, []).isCapped) { ctl = { p, row, full }; break; }
    }
    if (ctl) { const a = se.autoAlloc(ctl.p, 1, [ctl.row.raw], []); ok(a[ctl.row.raw] === ctl.full, `(v) control ${ctl.p.name} T1 ${ctl.row.raw}: under the ceiling, auto-fill fills every slot (${ctl.full})`, a); }
    else ok(false, '(v) no uncapped control planet found');
    // the fallback fills every slot on the capped subject (the stop is the chain's)
    if (x3) { const fb = new window.CommandDeck.StakeEngine(D.buildings, rm, D.planets, null); const q = fb.planetByKey.get(x3.p.key); let full = 0; while (full < 5000 && fb.layout(q, 1, { [x3.row.raw]: full + 1 }, []).ok) full++; ok(fb.autoAlloc(q, 1, [x3.row.raw], [])[x3.row.raw] === full, `(v) fallback auto-fill on ${x3.p.name} fills the slots (${full})`);
        // negative control: the ceiling stop compiled out -> the (v) subject fills every slot, so the first (v) check would fail
        const M = engineFrom('                if (cap) {\n', '                if (false) {\n'), mq = M.planetByKey.get(x3.p.key);
        ok(M.chain && M.autoAlloc(mq, 1, [x3.row.raw], [])[x3.row.raw] === full, `(v) mutant "no ceiling stop": auto-fill places ${full} on ${x3.p.name} (the stop is what holds it below)`); }
})();

// ---------- (vi) the Ships vs Stakes tab and the Empire card cannot disagree (2026-12-07) ----------
// The tab's Copper Ore Tier 1 stake (CommandDeck/deck-calc.js through StakeEngine.stakeOn on the reference planet) must
// read exactly what production() - the engine the Empire card shows - gives for the same plan on the same planet.
(() => {
    const W = global;
    const fmt = v => String(v);
    W.DeckUI = { esc: s => String(s == null ? '' : s), num: fmt, dur: fmt, usd: fmt, snd() { }, PRICE_DATE: '' };
    W.DeckStore = { s: { faction: 'ustur', calc: { raw: 'copper-ore', ref: 'Armstrong IMP Tap', tier: 1, ext: {} } }, on() { }, save() { }, shipPrice() { return 0; }, stakePrice() { return 0; }, setPrice() { } };
    try {
        require(path.join(ROOT, 'CommandDeck', 'deck-calc.js'));
        const ships = load('Data/ships-data.js').ships, rc = new window.RecipeModel(rm), empire = new window.CommandDeck.Empire(se, rc, ships);
        const tab = new W.DeckCalcTab({ addEventListener() { }, closest() { return { classList: { contains: () => false } }; } }, { se, empire, rm });
        const c = tab.compute(), t = c.stake, p = c.where.planet;
        const pr = se.production(p, 1, { 'copper-ore': t.k }, []), cu = (pr.extracted.get('copper-ore') || 0) + (pr.passive.get('copper-ore') || 0);
        ok(t.tier === 1 && t.k > 0 && t.perTick === cu && t.fuel === pr.fuel && t.ceiling === pr.ceiling && t.capped === pr.capped, `(vi) the tab's Copper Ore T1 stake on ${p.name} (${t.k} extractors) = production() for the same plan: ${cu} / s, fuel ${pr.fuel} / s`, { tab: [t.k, t.perTick, t.fuel, t.ceiling, t.capped], prod: [cu, pr.fuel, pr.ceiling, pr.capped] });
        // control: one extractor more is a different plan and production() says so (the equality is not trivially true)
        const pr2 = se.production(p, 1, { 'copper-ore': t.k - 1 }, []);
        ok(t.k > 1 && (pr2.extracted.get('copper-ore') || 0) + (pr2.passive.get('copper-ore') || 0) !== t.perTick, '(vi) control: production() for one extractor fewer differs from the tab\'s figure');
    } catch (e) { ok(false, '(vi) the Ships vs Stakes tab against production()', 'THREW ' + e.message); }
})();

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
