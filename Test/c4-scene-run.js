'use strict';
// Parallel runner for Test/c4-scene-check.js (the serial browser suite, ~15 min).
//
// It runs the suite's own block switches (NO_BROWSER, MAIN_PARTS, ONLY_*, T38_PARTS, T44_PARTS, T50_PARTS, V10_PARTS)
// as separate node processes and merges the result into ONE honest verdict:
//   phase 1: the shards with no timing check, in parallel (--jobs N)
//   phase 2: the shards that measure fps / ms per frame, one at a time, with nothing else running
// Every shard prints the node-only checks (and every MAIN_PARTS shard the galaxy page) again, so a check name that comes
// from more than one shard is counted once, from the least-loaded copy (node shard, then phase 2, then phase 1); a
// duplicate that FAILED only in a loaded copy is listed as a NOTE, not counted.
// Exit 0 only if every shard finished with its summary line, no FAIL is counted, and no shard timed out or printed nothing.
//
//   node Test/c4-scene-run.js [--jobs N] [--timeout SECONDS] [--out DIR] [--only a,b] [--list]
// The caller's environment goes through to every shard (OLD_BUNDLE, C4_LATEST, SHOT_DIR ...).

const {spawn, spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SUITE = path.join(__dirname, 'c4-scene-check.js');
const range = (a, b) => Array.from({length: b - a + 1}, (_, i) => a + i);
const nums = (list) => list.join(',');

// timing:true = the shard holds a check on fps / JS ms per frame. A new part number added to the suite later is picked up
// by the "everything but the timing part" lists (1..30 / a..z), so it is not silently left out.
const SHARDS = [
  {name: 'node', env: {NO_BROWSER: '1'}},
  {name: 'main-sys', timing: true, env: {MAIN_PARTS: 'sys'}}, // galaxy page fps (>= 30) and the Serene system view fps (>= 55)
  {name: 'main-rest', env: {MAIN_PARTS: 'p404,tilt,wheel,zoom,deeplink,titan'}},
  {name: 't32', timing: true, env: {ONLY_T32: '1'}}, // no *_PARTS switch: the whole block runs alone (frame budget at its end)
  {name: 't38-timing', timing: true, env: {ONLY_T38: '1', T38_PARTS: '7'}},
  {name: 't38-rest', env: {ONLY_T38: '1', T38_PARTS: nums(range(1, 30).filter((n) => n !== 7))}},
  {name: 't44', env: {ONLY_T44: '1'}},
  {name: 't50-timing', timing: true, env: {ONLY_T50: '1', T50_PARTS: '7'}},
  {name: 't50-rest', env: {ONLY_T50: '1', T50_PARTS: nums(range(1, 30).filter((n) => n !== 7))}},
  {name: 't51', env: {ONLY_T51: '1'}},
  {name: 't53', env: {ONLY_T53: '1'}},
  {name: 't55', env: {ONLY_T55: '1'}},
  {name: 't56s', env: {ONLY_T56S: '1'}},
  {name: 't58', env: {ONLY_T58: '1'}},
  {name: 'v10-timing', timing: true, env: {ONLY_V10: '1', V10_PARTS: 'f'}},
  {name: 'v10-rest', env: {ONLY_V10: '1', V10_PARTS: 'a,b,c,d,e,g,h,i,j,k,l,m,n,o,p,q,r,s,t,u,v,w,x,y,z'}},
  {name: 'tres', env: {ONLY_TRES: '1'}},
  {name: 'gates', env: {ONLY_GATES: '1'}},
];

// rough seconds per shard measured 2026-12-13 (start order only; a wrong number costs time, never correctness)
const EST = {t58: 450, t55: 320, tres: 220, 't56s': 190, t53: 185, 'main-rest': 160, 'v10-rest': 115, t51: 85, 't38-rest': 70, t44: 65, 't50-rest': 48, gates: 12, node: 1};

function parseArgs(argv) {
  const o = {jobs: 4, timeout: 900, out: path.join(os.tmpdir(), 'c4-scene-run-' + process.pid), only: null, list: false};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { if (i + 1 >= argv.length) throw new Error(`${a} needs a value`); return argv[++i]; };
    if (a === '--jobs') o.jobs = Number(val());
    else if (a === '--timeout') o.timeout = Number(val());
    else if (a === '--out') o.out = path.resolve(val());
    else if (a === '--only') o.only = val().split(',').filter(Boolean);
    else if (a === '--list') o.list = true;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!(o.jobs >= 1) || !Number.isInteger(o.jobs)) throw new Error('--jobs must be a whole number >= 1');
  if (!(o.timeout > 0)) throw new Error('--timeout must be > 0 (seconds)');
  if (o.only) for (const n of o.only) if (!SHARDS.some((s) => s.name === n)) throw new Error(`--only: unknown shard '${n}' (known: ${SHARDS.map((s) => s.name).join(', ')})`);
  return o;
}

// one shard = one child node process; stdout+stderr go to its own log file; stdin is ignored (an inherited stdin hangs on Windows)
function runShard(shard, out, timeoutS) {
  return new Promise((resolve) => {
    const logPath = path.join(out, shard.name + '.log');
    const fd = fs.openSync(logPath, 'w');
    const t0 = Date.now();
    let done = false, timedOut = false, timer = null;
    const finish = (code, err) => {
      if (done) return; done = true; clearTimeout(timer);
      try { fs.closeSync(fd); } catch {}
      resolve({shard, logPath, code, timedOut, err, ms: Date.now() - t0});
    };
    const child = spawn(process.execPath, [SUITE], {env: {...process.env, ...shard.env}, stdio: ['ignore', fd, fd], windowsHide: true});
    child.on('error', (e) => finish(null, String(e)));
    child.on('close', (code) => finish(code));
    timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {stdio: 'ignore'}); // our child's tree only, never by image name
      else { try { child.kill('SIGKILL'); } catch {} }
      setTimeout(() => finish(null), 3000); // 'close' normally lands first
    }, timeoutS * 1000);
  });
}

async function pool(items, jobs, fn) {
  const results = [];
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; results[i] = await fn(items[i]); } };
  await Promise.all(Array.from({length: Math.min(jobs, items.length)}, worker));
  return results;
}

// check name = the line without its leading PASS/FAIL and without the JSON detail suffix (": {", ": [", `: "`, ": 12", ...)
const DETAIL = /: (?:\{|\[|"|-?\d|true$|false$|null$|undefined$).*$/;
function readLog(logPath) {
  let text = '';
  try { text = fs.readFileSync(logPath, 'utf8'); } catch {}
  const checks = [];
  let summary = null;
  for (const line of text.split(/\r?\n/)) {
    const m = /^(PASS|FAIL)  (.*)$/.exec(line);
    if (m) { checks.push({ok: m[1] === 'PASS', name: m[2].replace(DETAIL, ''), line}); continue; }
    const s = /^(\d+) passed, (\d+) failed$/.exec(line);
    if (s) summary = {pass: Number(s[1]), fail: Number(s[2])};
  }
  return {checks, summary, text};
}

(async () => {
  const opt = parseArgs(process.argv.slice(2));
  if (opt.list) { for (const s of SHARDS) console.log(`${s.timing ? 'phase2' : 'phase1'}  ${s.name.padEnd(11)} ${Object.entries(s.env).map(([k, v]) => `${k}=${v.length > 40 ? v.slice(0, 37) + '...' : v}`).join(' ')}`); return; }
  fs.mkdirSync(opt.out, {recursive: true});
  const chosen = SHARDS.filter((s) => !opt.only || opt.only.includes(s.name));
  // longest first, so the slowest shard (t58, ~7 min) starts at once instead of last
  const phase1 = chosen.filter((s) => !s.timing).sort((a, b) => (EST[b.name] || 0) - (EST[a.name] || 0)), phase2 = chosen.filter((s) => s.timing);
  const T0 = Date.now();
  console.log(`c4-scene-run: ${chosen.length} shards (${phase1.length} parallel at --jobs ${opt.jobs}, then ${phase2.length} timing one at a time), per-shard timeout ${opt.timeout}s, logs in ${opt.out}`);
  if (process.env.OLD_BUNDLE) console.log('c4-scene-run: OLD_BUNDLE=' + process.env.OLD_BUNDLE);
  const note = (r) => console.log(`  ${r.shard.name.padEnd(11)} ${(r.ms / 1000).toFixed(0).padStart(4)} s  exit ${r.timedOut ? 'TIMEOUT' : r.code}`);
  const r1 = await pool(phase1, opt.jobs, async (s) => { const r = await runShard(s, opt.out, opt.timeout); note(r); return r; });
  const r2 = [];
  for (const s of phase2) { const r = await runShard(s, opt.out, opt.timeout); note(r); r2.push(r); }
  const wall = Date.now() - T0;

  // ---- merge
  const results = [...r1, ...r2];
  const prio = (r) => (r.shard.name === 'node' ? 0 : r.shard.timing ? 1 : 2); // least-loaded copy wins a duplicate
  const ordered = [...results].sort((a, b) => prio(a) - prio(b));
  const problems = [], notes = [];
  const owner = new Map(); // key -> {ok, line, shard}
  const perShard = new Map();
  for (const r of ordered) {
    const {checks, summary} = readLog(r.logPath);
    const own = {pass: 0, fail: 0};
    const seen = new Map();
    for (const c of checks) {
      const k = (seen.set(c.name, (seen.get(c.name) || 0) + 1), c.name + '#' + (seen.get(c.name) - 1));
      const prev = owner.get(k);
      if (!prev) { owner.set(k, {ok: c.ok, line: c.line, shard: r.shard.name}); own[c.ok ? 'pass' : 'fail']++; }
      else if (prev.ok && !c.ok) notes.push(`NOTE  '${c.name}' passed in ${prev.shard} but FAILED in the loaded copy from ${r.shard} (not counted)`);
    }
    perShard.set(r.shard.name, own);
    const nCheck = checks.length, nFail = checks.filter((c) => !c.ok).length;
    if (r.timedOut) problems.push(`${r.shard.name}: TIMED OUT after ${opt.timeout}s`);
    else if (r.err) problems.push(`${r.shard.name}: could not start (${r.err})`);
    else if (!summary) problems.push(`${r.shard.name}: CRASHED - exit ${r.code}, no summary line`);
    else if (nCheck === 0) problems.push(`${r.shard.name}: printed no checks`);
    else if (summary.pass + summary.fail !== nCheck || summary.fail !== nFail) problems.push(`${r.shard.name}: summary '${summary.pass} passed, ${summary.fail} failed' does not match the ${nCheck} check lines (${nFail} FAIL)`);
    else if (r.code !== (summary.fail ? 1 : 0)) problems.push(`${r.shard.name}: exit ${r.code} does not match its summary (${summary.fail} failed)`);
  }
  const all = [...owner.values()];
  const failed = all.filter((c) => !c.ok);
  const passed = all.length - failed.length;
  console.log('\n---- per shard (own checks counted once; duplicates belong to the least-loaded shard)');
  for (const r of results) { const o = perShard.get(r.shard.name); console.log(`  ${r.shard.name.padEnd(11)} ${(r.ms / 1000).toFixed(0).padStart(4)} s  ${o.pass} passed, ${o.fail} failed${r.shard.timing ? '  [timing, ran alone]' : ''}`); }
  if (failed.length) { console.log('\n---- FAIL lines'); for (const c of failed) console.log(`[${c.shard}] ${c.line}`); }
  for (const n of notes) console.log(n);
  if (problems.length) { console.log('\n---- SHARD PROBLEMS'); for (const p of problems) console.log('  ' + p); }
  const bad = [...new Set([...failed.map((c) => c.shard), ...problems.map((p) => p.split(':')[0])])];
  if (bad.length) console.log(`\nre-run one shard alone: node Test/c4-scene-run.js --only ${bad.join(',')}   (log: ${path.join(opt.out, '<shard>.log')})`);
  const verdict = `${problems.length ? 'INCOMPLETE - ' : ''}${passed} passed, ${failed.length} failed${problems.length ? `, ${problems.length} shard problem(s) (counts cover only what the shards printed)` : ''} - wall-clock ${(wall / 1000).toFixed(0)} s (--jobs ${opt.jobs})`;
  console.log('\n' + verdict);
  fs.writeFileSync(path.join(opt.out, 'summary.txt'), verdict + '\n');
  process.exit(failed.length || problems.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
