// stake-bodies-data-check.js - Data/stake-bodies-data.js against its chain source and an outside expectation.
//
//   node Test/stake-bodies-data-check.js       exit 0 = pass (or SKIP when the local chain read is absent), 1 = a failure
//
// 1. shape: every planet row decodes back to its row in Data/c4-live/body-ceilings.json (subtype and cargo names through
//    the meta tables, ceilings untouched, richness -> the chain integer); counts; asteroids left out and counted; the
//    source sha256 in meta; the bundle under MAX_BYTES so it cannot quietly grow back.
//    The richness round trip is checked here by a DIFFERENT formulation than the generator's: raw is the chain integer
//    of the decimal d when |raw - d x 2^48| <= 1/2, tested in BigInt as 2 x |raw x 10^k - digits(d) x 2^48| <= 10^k.
// 2. the bundle equals a fresh build (RefreshData/stake-bodies.mjs --check); --check FAILS on a changed bundle; the
//    generator REFUSES a duplicate key, an empty source, a bad ceiling row, a non-integer richness, an asteroid that
//    stores ceilings and an oversize bundle, each without touching the output; a decimal that does not reproduce its
//    integer is carried as the integer string.
// 3. cross-read: every richness matches the collector's own read (Data/c4-live/bodies.json) where present.
// 4. outside expectation: the ceilings fitted from stored stake outputs (researcher, 2026-12-07; integer intervals in
//    units per 1,024 s) against the chain value C = v x 1024 / 86400: agree when lo <= C < hi + 1. Every difference is
//    printed. KNOWN_DIFFS lists the explained ones; any OTHER difference fails, and so does a known one that has
//    disappeared (stale entry). A planted wrong ceiling must be reported. STAKE_CEIL_OBSERVED overrides the fitted
//    file's path; that section SKIPS (and says so) when it is absent.
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const LIVE = path.join(ROOT, 'Data', 'c4-live'), SRC = path.join(LIVE, 'body-ceilings.json');
const BUNDLE = path.join(ROOT, 'Data', 'stake-bodies-data.js'), GEN = path.join(ROOT, 'RefreshData', 'stake-bodies.mjs');
const MAX_BYTES = 450000;
const OBSERVED = process.env.STAKE_CEIL_OBSERVED || '';
// family|tier|system|body -> why. EXPLAINED 2026-12-07: the fit took richness as floor(decimal x 2^48), one below the
// chain's integer on FNR-A5 (4.3 -> ...820 vs ...821); with the chain integer the chain ceiling floor(569257 x 1024 /
// 86400) = 6746 reproduces that stake (TzuK7J) exactly. The fitted interval itself stays off by design.
const KNOWN_DIFFS = { 'standard|2|Frenir|FNR-A5': 'fit used floor(rich x 2^48); with the chain richness integer the chain ceiling scores stake TzuK7J exact' };

if (!fs.existsSync(LIVE) || !fs.existsSync(SRC)) { console.log('SKIP: no local chain read (' + (fs.existsSync(LIVE) ? SRC : LIVE) + ' absent) - run node probe-ceilings.mjs in Tools/c4-live'); process.exit(0); }

let pass = 0, fail = 0;
const ok = (c, label, extra) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? ' ' + extra : '')); };
const srcBuf = fs.readFileSync(SRC), src = JSON.parse(srcBuf.toString('utf8'));
const S = require(BUNDLE), M = S.meta;
const keys = Object.keys(S.bodies);
const Q = 2n ** 48n;
const reproduces = (d, raw) => { // 2 x |raw x 10^k - digits x 2^48| <= 10^k
    const [i, f = ''] = String(d).split('.'); const den = 10n ** BigInt(f.length); let diff = BigInt(raw) * den - BigInt(i + f) * Q; if (diff < 0n) diff = -diff; return 2n * diff <= den;
};

// ---- 1. shape ----
const bytes = fs.statSync(BUNDLE).size;
ok(bytes <= MAX_BYTES, 'bundle size under ' + MAX_BYTES + ' bytes', bytes);
ok(M.sha256 && M.sha256['body-ceilings.json'] === crypto.createHash('sha256').update(srcBuf).digest('hex'), 'meta.sha256 is the sha256 of the source');
const srcPlanets = src.bodies.filter(b => b.k === 'planet');
ok(M.planetCount === keys.length && keys.length === srcPlanets.length, 'planet count = keys = source planets', keys.length);
ok(M.leftOut && M.leftOut.count === src.bodies.length - srcPlanets.length && src.bodies.filter(b => b.k !== 'planet').every(b => b.ceil === null), 'left out = the source non-planets, none of which stores ceilings', M.leftOut && M.leftOut.count);
ok(typeof M.what === 'string' && /\{ s, r, std, cult \}/.test(M.what) && /round\(richness x 2\^48\)/.test(M.what) && /per day/.test(M.what), 'meta.what states the shape, the richness rule and the ceiling unit');
const u32 = v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
ok(keys.every(k => { const b = S.bodies[k]; return Number.isInteger(b.s) && M.sub[b.s] !== undefined && b.std.length === 5 && b.cult.length === 5 && [...b.std, ...b.cult].every(u32) && Object.keys(b.r).every(i => M.cargo[+i] !== undefined); }), 'every row: subtype index, cargo indexes, 5 + 5 u32 ceilings');
let rowDiff = 0, rich = 0, richStr = 0, richBad = 0;
for (const b of srcPlanets) {
    const r = S.bodies[b.sysName + '|' + b.n];
    if (!r) { if (rowDiff++ < 3) console.log('   missing:', b.sysName + '|' + b.n); continue; }
    const names = Object.keys(r.r).map(i => M.cargo[+i]).sort(), want = b.res.map(x => x.r).sort();
    let same = M.sub[r.s] === b.sub && JSON.stringify(r.std) === JSON.stringify(b.ceil.standard) && JSON.stringify(r.cult) === JSON.stringify(b.ceil.cultivation) && JSON.stringify(names) === JSON.stringify(want);
    for (const x of b.res) {
        const v = r.r[String(M.cargo.indexOf(x.r))]; rich++;
        if (typeof v === 'string') { richStr++; if (v !== x.richRaw) { richBad++; same = false; } }
        else if (!reproduces(v, x.richRaw)) { richBad++; same = false; }
    }
    if (!same && rowDiff++ < 3) console.log('   row differs:', b.sysName + '|' + b.n);
}
ok(rowDiff === 0, 'every bundle row decodes to its source row', rowDiff + ' differ');
ok(richBad === 0 && rich === M.richRows && richStr === M.richIntegerRows, 'richness round trip: every decimal gives the chain integer (independent check)', rich + ' rows, ' + richStr + ' carried as integer, ' + richBad + ' wrong');
ok(richStr === 0, 'every richness is carried as a short decimal (as read 2026-12-07; a string row is legal but new - look at it)', richStr + ' integer rows');
const imos = S.bodies['Eternity|Imos'];
ok(imos && M.sub[imos.s] === 'terrestrial' && imos.std[1] > 0 && imos.cult[1] > 0, 'positive control: Eternity|Imos carries ceiling rows', imos && JSON.stringify([imos.std, imos.cult]));

// ---- 2. generator: --check, refusals, fallback, a changed bundle ----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stake-bodies-'));
const run = (args, env) => cp.spawnSync(process.execPath, [GEN, ...args], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
try {
    const rc = run(['--check'], {});
    ok(rc.status === 0 && /file on disk is current/.test(rc.stdout), 'the bundle equals a fresh build (--check)', 'exit ' + rc.status);
    const outCopy = path.join(tmp, 'out.js'), orig = fs.readFileSync(BUNDLE, 'utf8');
    fs.writeFileSync(outCopy, orig.replace('"std":[', '"std":[9'));
    const rcBad = run(['--check'], { CLAUDE_STAKE_BODIES_OUT: outCopy });
    ok(rcBad.status === 1 && /differs from a fresh build/.test(rcBad.stderr), 'NEGATIVE: --check fails on a bundle with one ceiling changed', 'exit ' + rcBad.status);
    const sp = path.join(tmp, 'src.json'), op = path.join(tmp, 'keep.js');
    const build = mutate => { const s = JSON.parse(srcBuf.toString('utf8')); mutate(s); fs.writeFileSync(sp, JSON.stringify(s)); fs.writeFileSync(op, 'OLD'); return run([], { CLAUDE_STAKE_BODIES_SRC: sp, CLAUDE_STAKE_BODIES_OUT: op }); };
    const refuse = (label, mutate, re) => { const r = build(mutate); ok(r.status === 1 && re.test(r.stderr) && fs.readFileSync(op, 'utf8') === 'OLD', 'NEGATIVE: REFUSED ' + label + ', the old output kept', 'exit ' + r.status + ' ' + r.stderr.trim().slice(0, 90)); };
    const firstPlanet = s => s.bodies.find(b => b.k === 'planet');
    refuse('a duplicate key', s => { const p = s.bodies.filter(b => b.k === 'planet'); p[1].sysName = p[0].sysName; p[1].n = p[0].n; }, /share the key/);
    refuse('an empty source', s => { s.bodies = []; s.count = 0; }, /holds 0 planets/);
    refuse('a 4-value ceiling row', s => { firstPlanet(s).ceil.standard.pop(); }, /not 5 \+ 5/);
    refuse('a planet without ceilings', s => { firstPlanet(s).ceil = null; }, /not 5 \+ 5/);
    refuse('a non-integer richness', s => { firstPlanet(s).res[0].richRaw = '1.5'; }, /not an integer string/);
    refuse('an asteroid that stores ceilings', s => { s.bodies.find(b => b.k !== 'planet').ceil = firstPlanet(s).ceil; }, /non-planet .* stores ceilings/);
    refuse('an oversize bundle', s => { for (const b of s.bodies) if (b.k === 'planet') for (let i = 0; i < 12; i++) b.res.push({ r: 'Pad ' + i, cargoId: 9000 + i, richRaw: '281474976710656', rich: 1 }); }, /over MAX_BYTES/);
    // fallback: a decimal that does not reproduce its integer is carried as the integer string
    const fb = build(s => { const p = firstPlanet(s); p.res[0].rich = p.res[0].rich + 0.1; });
    const got = fb.status === 0 ? (() => { const m = { exports: {} }; new Function('module', 'window', fs.readFileSync(op, 'utf8'))(m, undefined); return m.exports; })() : null;
    const p0 = firstPlanet(JSON.parse(srcBuf.toString('utf8')));
    ok(got && got.meta.richIntegerRows === 1 && got.bodies[p0.sysName + '|' + p0.n].r[String(got.meta.cargo.indexOf(p0.res[0].r))] === p0.res[0].richRaw, 'NEGATIVE: a decimal that does not give its integer is carried as the integer string', 'exit ' + fb.status);
    // positive control for the harness: the unmutated source in the temp dir builds the same bundle
    const good = build(() => {});
    ok(good.status === 0 && fs.readFileSync(op, 'utf8') === orig.replace(/\r\n/g, '\n'), 'positive control: the same source in the temp dir builds the same bundle', 'exit ' + good.status);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

// ---- 3. cross-read against the collector's bodies.json ----
const BJ = path.join(LIVE, 'bodies.json');
if (fs.existsSync(BJ)) {
    const byA = new Map(srcPlanets.map(b => [b.a, S.bodies[b.sysName + '|' + b.n]]));
    let seen = 0, bad = 0;
    for (const b of JSON.parse(fs.readFileSync(BJ, 'utf8')).bodies || []) {
        const r = byA.get(b.a); if (!r) continue;
        for (const x of b.res) { seen++; const v = r.r[String(M.cargo.indexOf(x.r))]; const num = typeof v === 'string' ? Number(BigInt(v)) / 2 ** 48 : v; if (v === undefined || Math.abs(num - x.rich) > 0.0005) bad++; }
    }
    ok(seen > 1000 && bad === 0, 'richness equals the collector read (bodies.json)', seen + ' compared, ' + bad + ' differ');
} else console.log('SKIP cross-read: no ' + BJ);

// ---- 4. outside expectation: fitted ceilings vs chain ----
function compare(bodiesObj, obs) {
    const diffs = [], agree = [];
    for (const o of obs) {
        const key = o.fam + '|' + o.tier + '|' + o.sys + '|' + o.body, b = bodiesObj[o.sys + '|' + o.body];
        const row = b ? (o.fam === 'standard' ? b.std : o.fam === 'cultivation' ? b.cult : undefined) : undefined;
        const v = row ? row[o.tier - 1] : undefined, C = v === undefined ? NaN : v * 1024 / 86400;
        if (C >= o.lo && C < o.hi + 1) agree.push(key); else diffs.push({ key, fit: o.lo + '..' + o.hi, nCap: o.nCap, chain: v, per1024: Number.isNaN(C) ? null : +C.toFixed(3) });
    }
    return { diffs, agree };
}
if (OBSERVED && fs.existsSync(OBSERVED)) {
    const obs = JSON.parse(fs.readFileSync(OBSERVED, 'utf8')), list = Array.isArray(obs) ? obs : Object.values(obs);
    ok(list.length > 0 && list.every(o => o.fam && Number.isInteger(o.tier) && o.sys && o.body && Number.isInteger(o.lo) && Number.isInteger(o.hi)), 'fitted file shape: {fam, tier, sys, body, lo, hi}', list.length + ' entries');
    const r = compare(S.bodies, list);
    for (const d of r.diffs) console.log('   DIFF ' + JSON.stringify(d) + (KNOWN_DIFFS[d.key] ? '  [known: ' + KNOWN_DIFFS[d.key] + ']' : '  [NEW]'));
    ok(r.agree.length >= 60, 'positive control: most fitted ceilings agree with the chain', r.agree.length + ' of ' + list.length);
    const fresh = r.diffs.filter(d => !KNOWN_DIFFS[d.key]);
    ok(fresh.length === 0, 'no difference beyond KNOWN_DIFFS', fresh.length + ' new');
    const stale = Object.keys(KNOWN_DIFFS).filter(k => !r.diffs.some(d => d.key === k));
    ok(stale.length === 0, 'every KNOWN_DIFFS entry still differs (none stale)', stale.join(', '));
    const tgt = r.agree.find(k => k.startsWith('standard|2|')), [, , sys, body] = tgt.split('|');
    const planted = JSON.parse(JSON.stringify(S.bodies)); planted[sys + '|' + body].std[1] += 1000; // +11.9 per 1,024 s
    const rp = compare(planted, list);
    ok(rp.diffs.some(d => d.key === tgt) && rp.diffs.length === r.diffs.length + 1, 'NEGATIVE: a planted wrong ceiling (' + sys + '|' + body + ' standard T2 +1000/day) is reported', rp.diffs.length + ' diffs');
} else console.log('SKIP outside expectation: no fitted file' + (OBSERVED ? ' at ' + OBSERVED : '') + ' (set STAKE_CEIL_OBSERVED)');

console.log((fail ? 'FAILED' : 'ALL PASS') + ': ' + pass + ' pass, ' + fail + ' fail');
process.exit(fail ? 1 : 0);
