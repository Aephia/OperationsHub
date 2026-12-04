'use strict';
// Checks for Tools/c4-live/combat-observed.mjs (the chain-observed DPS data).
//   node Test/c4-combat-observed-check.js            run the checks
//   node Test/c4-combat-observed-check.js --mutants  also sabotage the module N ways; each must make a named check FAIL
// Env: COMBAT_OBSERVED_MODULE = module under test (the mutant runner sets it);
//      C4_SAMPLE_DPS = path to a sample-dps.json (raw attack transactions) for the real-data positive control.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const SRC = path.join(__dirname, '..', 'Tools', 'c4-live', 'combat-observed.mjs');
const MOD = process.env.COMBAT_OBSERVED_MODULE || SRC;
const FIX = path.join(__dirname, 'fixtures', 'c4-combat-observed-attacks.json');

let fails = 0, passes = 0;
function check(label, cond, detail) {
  if (cond) { passes++; console.log('PASS ' + label); }
  else { fails++; console.log('FAIL ' + label + (detail !== undefined ? ' :: ' + detail : '')); }
}
const J = (v) => JSON.stringify(v);

// A fake RPC over a chain of signatures s1..sN (sN newest). getSignaturesForAddress honours limit/before/until like
// the real one; getTransaction answers asynchronously (so the 4 workers interleave) and can be told to throw or
// return null once for a signature. ok = successful reads per signature; startedAfterFail = getTransaction calls
// that STARTED after the first thrown one.
function makeSim() {
  const line = 'Program log: COMBAT_V2_FLEET_OUTCOME: attacker=F defender=D attacker_hit=true attacker_crit=false attacker_effective_damage=10 ' +
    'defender_effective_damage=1 attacker_destroyed=false defender_destroyed=false';
  const s = { line, chain: [], ok: new Map(), failOn: new Set(), nullOn: new Set(), failedAt: null, startedAfterFail: 0 };
  s.num = (sig) => Number(String(sig).slice(1));
  s.grow = (n) => { s.chain = []; for (let k = n; k >= 1; k--) s.chain.push({ signature: 's' + k, err: null }); };
  s.reset = (n) => { s.grow(n); s.ok = new Map(); s.failOn.clear(); s.nullOn.clear(); s.failedAt = null; s.startedAfterFail = 0; };
  s.rpc = async (method, params) => {
    if (method === 'getSignaturesForAddress') {
      const cfg = params[1];
      let i = 0;
      if (cfg.before) { i = s.chain.findIndex((x) => x.signature === cfg.before) + 1; if (i === 0) throw new Error('unknown before'); }
      const out = [];
      for (; i < s.chain.length && out.length < cfg.limit; i++) { if (cfg.until && s.chain[i].signature === cfg.until) break; out.push({ ...s.chain[i] }); }
      await new Promise((r) => setImmediate(r));
      return out;
    }
    const sig = params[0];
    if (s.failedAt !== null) s.startedAfterFail++;
    await new Promise((r) => setImmediate(r));
    if (s.failOn.has(sig)) { s.failOn.delete(sig); s.failedAt = sig; throw new Error('fake 429 after 5 tries'); }
    if (s.nullOn.has(sig)) { s.nullOn.delete(sig); return null; }
    s.ok.set(sig, (s.ok.get(sig) || 0) + 1);
    return { blockTime: s.num(sig), meta: { err: null, logMessages: ['Program log: Instruction: AttackFleet', line] } };
  };
  return s;
}

async function main() {
  const M = await import(pathToFileURL(MOD).href);
  const fix = JSON.parse(fs.readFileSync(FIX, 'utf8'));

  // ---- parseOutcome
  const good = fix.attacks[0].line; // a1: hit, crit, eff 100, taken 10
  const p = M.parseOutcome(good);
  check('parse: valid line is typed (booleans, numbers)',
    p && p.attacker.startsWith('AlphaFleet') && p.attackerHit === true && p.attackerCrit === true &&
    p.attackerEffective === 100 && p.defenderEffective === 10 && p.defenderDestroyed === false && typeof p.attackerRaw === 'number', J(p));
  const frac = M.parseOutcome(good.replace('attacker_effective_damage=100', 'attacker_effective_damage=323.5'));
  check('parse: fractional effective damage kept', frac && frac.attackerEffective === 323.5, J(frac));
  check('parse: unknown extra key=value ignored', M.parseOutcome(fix.attacks[6].line) !== null);
  check('parse: a line that is not an outcome line -> null', M.parseOutcome('Program log: COMBAT_V2_FLEET_DESTROYED: destroyed=a destroyer=b') === null &&
    M.parseOutcome('Program log: Instruction: AttackFleet') === null && M.parseOutcome('') === null && M.parseOutcome(null) === null);
  check('parse: required field missing -> null', M.parseOutcome(good.replace(/ defender=\S+/, '')) === null &&
    M.parseOutcome(good.replace(/ attacker_effective_damage=\S+/, '')) === null &&
    M.parseOutcome(good.replace(/ defender_destroyed=\S+/, '')) === null);
  const bad = ['12abc', 'NaN', 'Infinity', '', '-5', '1e3', '1.2.3'];
  const badAll = bad.every((b) => M.parseOutcome(good.replace('attacker_effective_damage=100', 'attacker_effective_damage=' + b)) === null) &&
    M.parseOutcome(good.replace('attacker_raw_damage=105', 'attacker_raw_damage=x')) === null &&
    M.parseOutcome(good.replace('attacker_hit=true', 'attacker_hit=yes')) === null;
  check('parse: malformed number or boolean makes the whole line null (never NaN)', badAll);

  // ---- aggregate on the hand-worked fixture
  // Alpha (a1..a7; a2 listed twice = found from the attacker's and the defender's signature list):
  //   t:    1000  1030  1060  1360  1661  1661  1700
  //   hit:  yes   yes   MISS  yes   yes   yes   MISS      -> hits 5, crits 1 (a1), kills 1 (a4)
  //   eff:  100   200   0     300   50    70    0         -> damage 720, dmgPerHit = median(50,70,100,200,300) = 100
  //   taken 10    20    30    0     5     5     0         -> 70
  //   gaps: -     30    30    300   301   0     39        -> 301 is not a burst gap (> 300), 0 is not a gap at all
  //   counted gaps 30,30,300,39 -> burstSeconds 399, gapMedian (30+39)/2 = 34.5
  //   burstDamage = effective damage of the attacks that END a counted gap = 200+0+300+0 = 500 (kept in the file, not used for dps)
  //   spec v2: dmgPerAttack = 720/7 = 102.857 -> 102.86 (misses count as 0); dps = 102.857/34.5 = 2.9814 -> 2.98
  //   (v1 said 500/399 = 1.25: that rule dropped the first attack of every burst)
  // Beta (npc): eff 40 @2000, 60 @2100 -> hits 2, damage 100, dmgPerHit 50, gap 100, burstDamage 60, dmgPerAttack 50, dps 50/100 = 0.5, taken 10
  // Gamma: one miss @3000 -> dmgPerAttack 0, dps null, gapMedian null, dmgPerHit null, taken 1
  // Delta: one hit 12.5 @3050 -> dmgPerAttack 12.5, dps null (no gap), dmgPerHit 12.5
  // Unknown fleet attack @500 -> attackersUnknown 1, window.from 500. Victim never attacks -> no row.
  const attacks = fix.attacks.map((a) => ({ sig: a.sig, t: a.t, outcome: M.parseOutcome(a.line) }));
  check('fixture: every line parses', attacks.every((a) => a.outcome));
  const ALL = fix.fleets.map((f) => f.a);
  const D = M.aggregate(attacks, fix.fleets, { scanned: ALL, burstGapSec: 300, generatedAt: 111, snapshotAt: 99, rpcHost: 'rpc.example', fleetsScanned: 5, transactionsRead: 13 });
  const row = (n) => D.rows.find((r) => r.n === n);
  const al = row('Alpha'), be = row('Beta'), ga = row('Gamma'), de = row('Delta');
  check('meta: counts, window, host, passthrough', D.meta.attacks === 12 && D.meta.attackersUnknown === 1 && D.meta.window.from === 500 &&
    D.meta.window.to === 3050 && D.meta.burstGapSec === 300 && D.meta.generatedAt === 111 && D.meta.snapshotAt === 99 &&
    D.meta.fleetsScanned === 5 && D.meta.transactionsRead === 13 && D.meta.source === 'attack transactions on rpc.example, program log COMBAT_V2_FLEET_OUTCOME', J(D.meta));
  check('dedupe: the same signature found twice counts once', al && al.attacks === 7 && D.meta.attacks === 12, al && al.attacks + '/' + D.meta.attacks);
  check('Alpha: hits, crits, kills, damage, taken', al && al.hits === 5 && al.crits === 1 && al.kills === 1 && al.damage === 720 && al.taken === 70, J(al));
  check('Alpha: dmgPerHit is the median over hits', al && al.dmgPerHit === 100, al && al.dmgPerHit);
  check('Alpha: gapMedian 34.5, burstSeconds 399, burstDamage 500',
    al && al.gapMedian === 34.5 && al.burstSeconds === 399 && al.burstDamage === 500, J(al));
  check('Alpha: v2 dmgPerAttack 102.86 and dps = dmgPerAttack / gapMedian = 2.98', al && al.dmgPerAttack === 102.86 && al.dps === 2.98, J(al));
  check('Alpha: first and last, identity fields copied', al && al.first === 1000 && al.last === 1700 && al.fa === 'mud' && al.npc === 0 &&
    al.flag === 'Hull X Config' && al.ships === 2 && J(al.types) === '{"Hull X Config":2}');
  check('Beta (npc): even-count median, dmgPerAttack 50, dps 0.5', be && be.npc === 1 && be.dmgPerHit === 50 && be.gapMedian === 100 && be.dmgPerAttack === 50 && be.dps === 0.5 && be.damage === 100 && be.taken === 10, J(be));
  check('Gamma: a lone miss has null dmgPerHit, gapMedian, dps', ga && ga.attacks === 1 && ga.hits === 0 && ga.dmgPerHit === null && ga.gapMedian === null && ga.dps === null && ga.dmgPerAttack === 0 && ga.burstSeconds === 0, J(ga));
  check('Delta: a lone hit has dmgPerHit 12.5 and null dps', de && de.dmgPerHit === 12.5 && de.dmgPerAttack === 12.5 && de.dps === null, J(de));
  check('a fleet that never attacked has no row; unknown attackers have no row', D.rows.length === 4 && !row('Victim'), D.rows.map((r) => r.n).join());
  check('row order: dps desc, nulls last, then name', D.rows.map((r) => r.n).join() === 'Alpha,Beta,Delta,Gamma', D.rows.map((r) => r.n).join());
  const allFinite = (v) => (typeof v === 'number' ? Number.isFinite(v) : v && typeof v === 'object' ? Object.values(v).every(allFinite) : true);
  check('no NaN or Infinity anywhere in the output', allFinite(D));

  // ---- spec v3 F4: rows only for scanned fleets
  const byAddr = (n) => fix.fleets.find((f) => f.n === n).a;
  const D4 = M.aggregate(attacks, fix.fleets, { scanned: [byAddr('Alpha'), byAddr('Gamma'), byAddr('Delta')] });
  check('F4: a fleet in the read that was not scanned (Beta) gets no row; its 2 attacks are counted in attackersNotScanned',
    D4.rows.map((r) => r.n).join() === 'Alpha,Delta,Gamma' && D4.meta.attackersNotScanned === 2 && D4.meta.attackersUnknown === 1 && D4.meta.attacks === 12, J(D4.meta) + ' ' + D4.rows.map((r) => r.n).join());
  check('F4: positive control - with every fleet scanned, attackersNotScanned is 0 and Beta has its row', D.meta.attackersNotScanned === 0 && !!be);
  let noScanThrew = false;
  try { M.aggregate(attacks, fix.fleets, {}); } catch { noScanThrew = true; }
  check('F4: aggregate without the scanned list refuses (no silent "everyone scanned")', noScanThrew);

  // ---- boundary, gap 0, misses (small cases, one condition each)
  const mk = (specs) => specs.map(([sig, t, hit, eff]) => ({ sig, t, outcome: M.parseOutcome(
    `Program log: COMBAT_V2_FLEET_OUTCOME: attacker=${fix.fleets[0].a} defender=${fix.fleets[4].a} attacker_hit=${hit} attacker_crit=false attacker_effective_damage=${eff} ` +
    `defender_effective_damage=0 attacker_destroyed=false defender_destroyed=false`) }));
  const one = (specs) => M.aggregate(mk(specs), fix.fleets, { scanned: ALL }).rows[0];
  const r300 = one([['x1', 0, true, 100], ['x2', 300, true, 100]]);
  const r301 = one([['x1', 0, true, 100], ['x2', 301, true, 100]]);
  check('burst boundary: a gap of exactly 300 s counts', r300.burstSeconds === 300 && r300.dmgPerAttack === 100 && r300.dps === 0.33 && r300.gapMedian === 300, J(r300));
  check('burst boundary: a gap of 301 s does not count', r301.burstSeconds === 0 && r301.dps === null && r301.gapMedian === null && r301.attacks === 2, J(r301));
  const r0 = one([['x1', 50, true, 100], ['x2', 50, true, 100]]);
  check('gap 0: two attacks in one second both count, no gap, no burst time, no division by it',
    r0.attacks === 2 && r0.damage === 200 && r0.dmgPerAttack === 100 && r0.gapMedian === null && r0.burstSeconds === 0 && r0.dps === null, J(r0));
  const rm = one([['x1', 0, true, 100], ['x2', 30, false, 0]]);
  check('misses count: a miss ending a 30 s gap is in the average (100+0)/2 = 50 and in the gaps, dps 50/30 = 1.67', rm.burstSeconds === 30 && rm.dmgPerAttack === 50 && rm.dps === 1.67 && rm.gapMedian === 30, J(rm));
  const rb = one([['y2', 30, true, 100], ['y1', 0, true, 100]]);
  check('input order does not matter (attacks are sorted by time)', rb.burstSeconds === 30 && rb.dps === 3.33, J(rb));

  // ---- publishing: file shape, atomic, zero-attack refusal
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'combat-obs-'));
  try {
    const cache = M.emptyCache();
    for (const a of attacks) cache.attacks[a.sig] = { t: a.t, o: a.outcome };
    const fin = { newest: 'n', oldest: 'o', done: true, gap: null };
    cache.fleets[byAddr('Alpha')] = { ...fin };
    cache.fleets[byAddr('Beta')] = { ...fin };
    cache.fleets[byAddr('Gamma')] = { ...fin, done: false };                         // capped: backfill not finished
    cache.fleets[byAddr('Delta')] = { ...fin, gap: { newest: 'g2', before: 'g1' } };  // capped: gap open
    cache.fleets[byAddr('Victim')] = { newest: null, oldest: null, done: false, gap: null }; // first read failed: not scanned
    const out = path.join(tmp, 'pub.js');
    const data = M.publish(cache, fix.fleets, { rpcHost: 'h', snapshotAt: 7 }, out);
    const text = fs.readFileSync(out, 'utf8');
    const mod = { exports: {} };
    new Function('module', 'window', text)(mod, undefined);
    check('publish: fleetsScanned counts entries with something read (4), fleetsCapped those not done or with a gap (2)',
      data.meta.fleetsScanned === 4 && data.meta.fleetsCapped === 2 && data.meta.attackersNotScanned === 0, J(data.meta));
    check('publish: file loads as a module and equals the aggregate', J(mod.exports) === J(data) && data.meta.attacks === 12 &&
      /^\/\/ Generated by /.test(text) && /const c4CombatObserved = /.test(text) && /window\.c4CombatObserved = c4CombatObserved/.test(text));
    const win = {};
    new Function('module', 'window', text)(undefined, win);
    check('publish: the browser tail sets window.c4CombatObserved', win.c4CombatObserved && win.c4CombatObserved.rows.length === 4);
    const keep = path.join(tmp, 'keep.js');
    fs.writeFileSync(keep, 'LAST GOOD');
    let threw = false;
    try { M.publish(M.emptyCache(), fix.fleets, {}, keep); } catch { threw = true; }
    check('zero-attack publish refuses and leaves the last good file untouched', threw && fs.readFileSync(keep, 'utf8') === 'LAST GOOD');
    const npcOnly = M.emptyCache();
    for (const a of attacks) npcOnly.attacks[a.sig] = { t: a.t, o: a.outcome };
    npcOnly.fleets[byAddr('Beta')] = { ...fin };
    let threw3 = false;
    try { M.publish(npcOnly, fix.fleets, {}, keep); } catch { threw3 = true; }
    check('F3: publish with 12 attacks but no player row (only the NPC fleet scanned) refuses, last good file untouched', threw3 && fs.readFileSync(keep, 'utf8') === 'LAST GOOD');

    // F3 through the real entry point: exit 1 and the published file byte-identical (sha256), and a positive control
    const sha = (p) => require('crypto').createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    const latestP = path.join(tmp, 'latest.json'), cacheP = path.join(tmp, 'cache.json'), pubP = path.join(tmp, 'cli-pub.js');
    fs.writeFileSync(latestP, JSON.stringify({ generatedAt: 5, fleets: fix.fleets }));
    fs.writeFileSync(pubP, '// last good published file\n');
    const h0 = sha(pubP);
    fs.writeFileSync(cacheP, JSON.stringify(npcOnly));
    const cli = () => spawnSync(process.execPath, [MOD, '--publish-only', '--latest', latestP, '--cache', cacheP, '--out', pubP], { encoding: 'utf8', input: '' });
    const c1 = cli();
    check('F3 (CLI): --publish-only with no player row exits 1 and leaves the published file byte-identical',
      c1.status === 1 && sha(pubP) === h0 && /NOT PUBLISHED/.test(c1.stdout), 'exit ' + c1.status + ' ' + (c1.stdout + c1.stderr).slice(-300));
    // positive control: a v1 cache (old format) whose Alpha entry is scanned -> exit 0, file replaced, cache migrated to v2
    const v1 = { v: 1, fleets: { [byAddr('Alpha')]: { newest: 'a7', at: 1 } }, attacks: npcOnly.attacks, transactionsRead: 3 };
    fs.writeFileSync(cacheP, JSON.stringify(v1));
    const c2 = cli();
    const mig = JSON.parse(fs.readFileSync(cacheP, 'utf8'));
    const me = mig.fleets[byAddr('Alpha')];
    check('F3 (CLI) positive control: with a player row it publishes (exit 0, file replaced); the v1 cache is saved as v2 with the entry backfilling from its newest',
      c2.status === 0 && sha(pubP) !== h0 && mig.v === 2 && me.newest === 'a7' && me.oldest === 'a7' && me.done === false && me.gap === null &&
      Object.keys(mig.attacks).length === Object.keys(npcOnly.attacks).length, 'exit ' + c2.status + ' ' + J(me) + ' ' + (c2.stdout + c2.stderr).slice(-300));
    let emptyThrew = false;
    try { M.writeAtomic(keep, ''); } catch { emptyThrew = true; }
    check('writeAtomic refuses empty text', emptyThrew && fs.readFileSync(keep, 'utf8') === 'LAST GOOD' && fs.readdirSync(tmp).every((f) => !f.endsWith('.tmp')));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }

  // ---- scanFleet with a fake chain: incremental reads
  const logsOf = (a) => ['Program log: Instruction: AttackFleet', a.line];
  const chain = []; // newest first
  fix.attacks.slice(0, 3).reverse().forEach((a) => chain.push({ signature: 'S-' + a.sig, err: null, blockTime: a.t, logs: logsOf(a) }));
  chain.splice(1, 0, { signature: 'S-fail', err: { x: 1 }, blockTime: 1, logs: [] });
  chain.push({ signature: 'S-plain', err: null, blockTime: 2, logs: ['Program log: Instruction: Other'] });
  const calls = { sigs: 0, tx: 0 };
  const fake = async (method, params) => {
    if (method === 'getSignaturesForAddress') {
      calls.sigs++;
      const cfg = params[1];
      let list = chain;
      if (cfg.before) list = list.slice(list.findIndex((s) => s.signature === cfg.before) + 1);
      if (cfg.until) { const i = list.findIndex((s) => s.signature === cfg.until); if (i >= 0) list = list.slice(0, i); }
      return list.slice(0, cfg.limit).map((s) => ({ signature: s.signature, err: s.err, blockTime: s.blockTime }));
    }
    calls.tx++;
    const s = chain.find((c) => c.signature === params[0]);
    return { blockTime: s.blockTime, meta: { err: null, logMessages: s.logs } };
  };
  const out1 = {};
  const r1 = await M.scanFleet(fake, 'Alpha', undefined, { maxSigs: 200, attacksOut: out1 });
  check('scan: first read lists every signature, reads the non-failed ones, keeps the 3 attacks, reaches the end of history',
    r1.listed === 5 && r1.read === 4 && r1.added === 3 && Object.keys(out1).length === 3 && r1.entry.newest === chain[0].signature &&
    r1.entry.oldest === 'S-plain' && r1.entry.done === true && r1.capped === false, J(r1));
  chain.unshift({ signature: 'S-new', err: null, blockTime: 9, logs: logsOf(fix.attacks[3]) });
  const out2 = {};
  calls.tx = 0;
  const r2 = await M.scanFleet(fake, 'Alpha', r1.entry, { maxSigs: 200, attacksOut: out2 });
  check('incremental: the second read lists and reads only what is newer than the recorded signature', r2.listed === 1 && r2.read === 1 && r2.added === 1 && calls.tx === 1 && r2.entry.newest === 'S-new', J(r2));
  calls.tx = 0;
  const r3 = await M.scanFleet(fake, 'Alpha', r2.entry, { maxSigs: 200, attacksOut: out2 });
  check('incremental: nothing new -> nothing listed, no transaction read, newest kept', r3.listed === 0 && r3.read === 0 && calls.tx === 0 && r3.entry.newest === 'S-new', J(r3));
  const r4 = await M.scanFleet(fake, 'Alpha', undefined, { maxSigs: 2, attacksOut: {} });
  check('scan: max-sigs caps the listing (and the fleet stays capped)', r4.listed === 2 && r4.capped === true && r4.entry.done === false, J(r4));

  // ---- spec v3 F1 / F8 with a fake chain of numbered signatures s1..sN (sN newest; every one an attack, blockTime N)
  const sim = makeSim();
  const runAll = async (entry, attacksOut, maxSigs, maxRuns, onRun) => {
    let e = entry, last;
    for (let k = 0; k < maxRuns; k++) {
      last = await M.scanFleet(sim.rpc, 'F', e, { maxSigs, attacksOut });
      e = last.entry;
      if (onRun) onRun(last, k);
      if (!last.capped && last.listed === 0 && !last.error && !last.missing) break;
    }
    return { e, last };
  };
  // the cursors may only cover signatures that are in the cache
  const covered = (e) => {
    const r = [];
    if (e.newest) for (let n = sim.num(e.oldest); n <= sim.num(e.newest); n++) r.push(n);
    if (e.gap) for (let n = sim.num(e.gap.before); n <= sim.num(e.gap.newest); n++) r.push(n);
    return r;
  };
  const holes = (e, cacheA) => covered(e).filter((n) => !cacheA['s' + n]);

  // F1: 500 signatures, a run with cap 200, then 300 more land (more than the cap: a middle gap), run until quiet
  {
    sim.reset(500);
    const A = {};
    const capSeq = [], holeRuns = [];
    let sawGap = false, first;
    const onRun = (r, k) => { capSeq.push(r.capped); if (r.entry.gap) sawGap = true; const h = holes(r.entry, A); if (h.length) holeRuns.push(k + ':' + h.slice(0, 3)); };
    first = await M.scanFleet(sim.rpc, 'F', undefined, { maxSigs: 200, attacksOut: A });
    onRun(first, -1);
    sim.grow(800); // 300 new signatures: more than the cap
    const { e } = await runAll(first.entry, A, 200, 12, onRun);
    const notOnce = [];
    for (let n = 1; n <= 800; n++) if (sim.ok.get('s' + n) !== 1) notOnce.push(n + 'x' + (sim.ok.get('s' + n) || 0));
    check('F1 cap: after a 500-then-800 history at cap 200, EVERY signature was read exactly once',
      notOnce.length === 0 && Object.keys(A).length === 800, 'not once: ' + notOnce.length + ' e.g. ' + notOnce.slice(0, 5));
    check('F1 cap: after every run, newest/oldest and the gap cover only signatures already read', holeRuns.length === 0, holeRuns.slice(0, 3).join(' | '));
    check('F1 cap: first run reads the newest 200 and stays capped with oldest = s301', first.entry.newest === 's500' && first.entry.oldest === 's301' && first.capped === true, J(first.entry));
    check('F1 cap: more than the cap landing between runs opens a gap, and a later run closes it', sawGap && e.gap === null && e.newest === 's800', J(e));
    const firstFalse = capSeq.indexOf(false);
    check('F1 cap: capped is true until the end of history is reached, then false (and the end is reached)',
      firstFalse > 0 && capSeq.slice(0, firstFalse).every((c) => c === true) && capSeq.slice(firstFalse).every((c) => c === false) && e.done === true && e.oldest === 's1',
      capSeq.join() + ' ' + J(e));
  }

  // F8: a worker throws mid-page -> no worker starts new work; the next runs lose nothing
  {
    sim.reset(600);
    const A = {};
    sim.failOn.add('s450');
    const r = await M.scanFleet(sim.rpc, 'F', undefined, { maxSigs: 200, attacksOut: A });
    const after = sim.startedAfterFail;
    check('F8: after a getTransaction failure no worker starts another call (the read stops, error reported)',
      !!r.error && sim.failedAt !== null && after === 0, 'started after failure ' + after + ' ' + J({ error: r.error, entry: r.entry }));
    check('F8: the cursors stop above the failed signature', !!r.entry.oldest && sim.num(r.entry.oldest) > 450 && holes(r.entry, A).length === 0, J(r.entry));
    const { e } = await runAll(r.entry, A, 200, 12);
    const miss = [];
    for (let n = 1; n <= 600; n++) if (!A['s' + n]) miss.push(n);
    check('F8: runs after the failure read every signature (s450 included), nothing lost', miss.length === 0 && e.done === true && !e.gap, 'missing ' + miss.slice(0, 5));
  }

  // F8: getTransaction returns null -> that signature stays unread (cursor does not pass it) and is read on a later run
  {
    sim.reset(300);
    const A = {};
    sim.nullOn.add('s250');
    const r = await M.scanFleet(sim.rpc, 'F', undefined, { maxSigs: 200, attacksOut: A });
    check('F8: a null transaction is not cached and not covered by the cursors after the run',
      !A.s250 && !covered(r.entry).includes(250) && r.missing === 1 && r.capped === true, J({ entry: r.entry, missing: r.missing }));
    const { e } = await runAll(r.entry, A, 200, 12);
    check('F8: the null transaction is read on a later run and the history completes', !!A.s250 && Object.keys(A).length === 300 && e.done === true, J(e));
  }

  // migration: a v1 entry written by the old logic (newest s800, cached s800..s601 and s500..s301 - the old gap)
  {
    sim.reset(800);
    const A = {};
    const put = (lo, hi) => { for (let n = lo; n <= hi; n++) A['s' + n] = { t: n, o: M.parseOutcome(sim.line) }; };
    put(601, 800); put(301, 500);
    const old = M.migrateEntry({ newest: 's800', at: 1 });
    check('migration: a v1 entry becomes the range [newest .. newest], not done', old.newest === 's800' && old.oldest === 's800' && old.done === false && old.gap === null && M.isCapped(old), J(old));
    const { e } = await runAll(old, A, 200, 12);
    let reread = 0;
    for (let n = 301; n <= 800; n++) if (n <= 500 || n >= 601) reread += sim.ok.get('s' + n) || 0;
    check('migration: the next runs fill the old gap and the older history without re-reading a cached attack',
      Object.keys(A).length === 800 && reread === 0 && e.done === true && e.oldest === 's1', 'cached ' + Object.keys(A).length + ' reread ' + reread + ' ' + J(e));
  }

  // ---- seed import
  const c = M.emptyCache();
  const imp = M.importSample(c, { fleets: [{ sigs: 10 }], attacks: { s1: { t: 5, outcome: [{ attacker: 'a', defender: 'b', attacker_hit: 'true', attacker_crit: 'false', attacker_effective_damage: '4', defender_effective_damage: '1', attacker_destroyed: 'false', defender_destroyed: 'false' }] }, s2: { t: 6, outcome: [{ attacker: 'a' }] } } });
  check('import: good attack merged, malformed skipped, transactions counted', imp.added === 1 && imp.skipped === 1 && c.transactionsRead === 10 && c.attacks.s1.o.attackerEffective === 4, J(imp));

  // ---- positive control on real data: re-derived straight from the raw file by other code
  const samplePath = process.env.C4_SAMPLE_DPS;
  if (samplePath && fs.existsSync(samplePath)) {
    const raw = JSON.parse(fs.readFileSync(samplePath, 'utf8'));
    const fleets = raw.fleets.map((f) => ({ a: f.a, n: f.n, fa: 'x', npc: 0, flag: f.flag, ships: f.ships, types: f.types }));
    const list = Object.entries(raw.attacks).map(([sig, a]) => ({ sig, t: a.t, outcome: M.typeOutcome(a.outcome[0]) }));
    check('real sample: every attack parses', list.every((a) => a.outcome), 'unparsed ' + list.filter((a) => !a.outcome).length);
    const R = M.aggregate(list, fleets, { scanned: fleets.map((f) => f.a) });
    for (const f of raw.fleets.slice(0, 3)) {
      let n = 0, hits = 0, dmg = 0;
      const ts = [];
      for (const a of Object.values(raw.attacks)) for (const o of a.outcome) if (o.attacker === f.a) { n++; if (o.attacker_hit === 'true') hits++; dmg += parseFloat(o.attacker_effective_damage); ts.push(a.t); }
      const r = R.rows.find((x) => x.a === f.a);
      check('real sample: fleet "' + f.n + '" attacks/hits/damage/first/last match a direct count of the raw file (' + n + ' attacks)',
        n > 0 && r && r.attacks === n && r.hits === hits && Math.abs(r.damage - dmg) < 0.01 + n * 0.005 && r.first === Math.min(...ts) && r.last === Math.max(...ts), J(r) + ' vs ' + n + '/' + hits + '/' + dmg);
    }
    check('real sample: total attacks equals the raw attack count', R.meta.attacks === Object.keys(raw.attacks).length, R.meta.attacks + ' vs ' + Object.keys(raw.attacks).length);
  } else console.log('SKIP real sample control (set C4_SAMPLE_DPS to a sample-dps.json)');
}

// ------------------------------------------------------------------------------------------------ mutants
const MUTANTS = [
  { name: 'burst boundary 300 -> 299', find: 'gap > 0 && gap <= burstGapSec', repl: 'gap > 0 && gap < burstGapSec', expect: /FAIL burst boundary/ },
  { name: 'dedupe off', find: 'if (seen.has(sig)) continue;', repl: '', expect: /FAIL dedupe/ },
  { name: 'misses dropped from the gaps', find: 'if (i === 0) return;', repl: 'if (i === 0 || !o.attackerHit) return;', expect: /FAIL misses count/ },
  { name: 'gap 0 counted as a gap', find: 'gap > 0 && gap <= burstGapSec', repl: 'gap >= 0 && gap <= burstGapSec', expect: /FAIL gap 0/ },
  { name: 'publish refusal removed', find: 'if (!data.rows.some((r) => r.npc === 0)) throw', repl: 'if (false) throw', expect: /FAIL zero-attack publish/ },
  { name: 'F3: v2 refusal (only zero attacks)', find: 'if (!data.rows.some((r) => r.npc === 0)) throw', repl: 'if (data.meta.attacks === 0) throw', expect: /FAIL F3/ },
  { name: 'F4: unscanned attackers get a row', find: 'if (!scanned.has(o.attacker)) { notScanned++; continue; }', repl: '', expect: /FAIL F4: a fleet in the read that was not scanned/ },
  { name: 'F1: old cursor (newest jumps over the unread middle)', find: 'else if (w.low) e.gap = { newest: w.top, before: w.low };', repl: 'else if (w.top) e.newest = w.top;', expect: /FAIL F1 cap: after a 500-then-800/ },
  { name: 'F1: no backfill (older history never read)', find: 'if (!e.done && !halted()) {', repl: 'if (false) {', expect: /FAIL F1 cap: capped is true/ },
  { name: 'F1: gap never closed', find: 'if (w.bottom) { e.newest = e.gap.newest; e.gap = null; }', repl: 'if (false) { /* gap never closed */ }', expect: /FAIL F1 cap: more than the cap/ },
  { name: 'F8: workers keep draining after a failure', find: 'while (!stop && i < todo.length) {', repl: 'while (i < todo.length) {', expect: /FAIL F8: after a getTransaction failure/ },
  { name: 'F8: null transaction treated as read', find: 'if (!tx) { stop = true; res.missing++; return; }', repl: 'if (!tx) { res.read++; handled[k] = true; continue; }', expect: /FAIL F8: a null transaction/ },
  { name: 'migration marks v1 entries done', find: 'return { newest: e.newest || null, oldest: e.newest || null, done: false,', repl: 'return { newest: e.newest || null, oldest: e.newest || null, done: true,', expect: /FAIL migration/ },
  { name: 'fleetsCapped ignores open gaps', find: 'export const isCapped = (e) => !!e && (!e.done || !!e.gap);', repl: 'export const isCapped = (e) => !!e && !e.done;', expect: /FAIL publish: fleetsScanned counts/ },
  { name: 'row order flipped', find: 'return y.dps - x.dps;', repl: 'return x.dps - y.dps;', expect: /FAIL row order/ },
  { name: 'malformed numbers let through (NaN)', find: ['if (!NUM_RE.test(v)) return null;', 'if (!Number.isFinite(n)) return null;'], repl: ['', ''], expect: /FAIL parse: malformed/ },
  { name: 'incremental read ignores `until`', find: 'if (until) cfg.until = until;', repl: '', expect: /FAIL incremental/ },
  { name: 'even-count median takes the upper middle', find: 'return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;', repl: 'return s[m];', expect: /FAIL (Alpha: gapMedian|Beta)/ },
  { name: 'v1 dps (burstDamage / burstSeconds)', find: 'dps: gaps.length ? round2(damage / list.length / median(gaps)) : null,', repl: 'dps: burstSeconds > 0 ? round2(burstDamage / burstSeconds) : null,', expect: /FAIL Alpha: v2/ },
  { name: 'dmgPerAttack over hits only', find: 'dmgPerAttack: round2(damage / list.length),', repl: 'dmgPerAttack: hits ? round2(damage / hits) : 0,', expect: /FAIL (Alpha: v2|Beta)/ },
];

function runMutants() {
  const src = fs.readFileSync(SRC, 'utf8');
  const base = spawnSync(process.execPath, [__filename], { encoding: 'utf8', env: process.env });
  const baseOk = base.status === 0;
  console.log((baseOk ? 'PASS' : 'FAIL') + ' mutants: unmutated module passes the check (positive control), exit ' + base.status);
  let bad = baseOk ? 0 : 1;
  for (const m of MUTANTS) {
    const finds = [].concat(m.find), repls = [].concat(m.repl);
    let text = src, applied = true;
    finds.forEach((f, i) => {
      if (text.split(f).length !== 2) applied = false; // must occur exactly once
      text = text.replace(f, () => repls[i]);
    });
    if (!applied) { console.log('FAIL mutant "' + m.name + '": the text to sabotage is not in the source exactly once'); bad++; continue; }
    const file = path.join(path.dirname(SRC), '.mutant-combat-' + process.pid + '.mjs');
    fs.writeFileSync(file, text);
    let r;
    try { r = spawnSync(process.execPath, [__filename], { encoding: 'utf8', env: { ...process.env, COMBAT_OBSERVED_MODULE: file } }); }
    finally { fs.unlinkSync(file); }
    const out = (r.stdout || '') + (r.stderr || '');
    const ok = r.status === 1 && m.expect.test(out);
    console.log((ok ? 'PASS' : 'FAIL') + ' mutant "' + m.name + '" is caught by ' + m.expect + ' (exit ' + r.status + ')');
    if (!ok) { bad++; console.log(out.split('\n').filter((l) => /^FAIL/.test(l)).slice(0, 5).join('\n')); }
  }
  console.log(bad ? 'MUTANTS: ' + bad + ' PROBLEM(S)' : 'MUTANTS: all ' + MUTANTS.length + ' sabotages caught');
  process.exit(bad ? 1 : 0);
}

if (process.argv.includes('--mutants')) runMutants();
else main().then(() => { console.log(`\n${passes} passed, ${fails} failed`); process.exit(fails ? 1 : 0); }, (e) => { console.log('FAIL check crashed :: ' + (e && e.stack || e)); process.exit(1); });
