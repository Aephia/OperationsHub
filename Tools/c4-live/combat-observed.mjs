// C4 Live: what really happened in combat, read from the attack transactions on chain.
//
// Every successful attackFleet transaction of the SAGE program carries one log line
//   Program log: COMBAT_V2_FLEET_OUTCOME: attacker=<fleet> defender=<fleet> attacker_hit=true|false ...
// This tool reads the signatures of the player fleets that have fought, keeps those lines in a local cache
// (Data/c4-live/combat-attacks.json, git-ignored) and publishes Data/c4-combat-observed-data.js, the file the
// Analytics tab renders ("Damage per second, measured on chain").
//
//   node Tools/c4-live/combat-observed.mjs [--max-sigs 200] [--fleets N] [--import sample-dps.json] [--publish-only]
//                                          [--latest p] [--cache p] [--out p]
//
// Env: C4_RPC_URL overrides the endpoint (like collector.mjs). Only the HOST is ever printed or written.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_RPC = 'https://testnet-rpc.z.ink';
const MARK = 'COMBAT_V2_FLEET_OUTCOME:';
const MAX_IN_FLIGHT = 4;

// ---------------------------------------------------------------------------------------------- parsing
const NUM_RE = /^\d+(\.\d+)?$/;
// [log key, typed field, kind, required]
const FIELDS = [
  ['attacker', 'attacker', 's', true], ['defender', 'defender', 's', true],
  ['attacker_hit', 'attackerHit', 'b', true], ['attacker_dodged', 'attackerDodged', 'b', false],
  ['attacker_crit', 'attackerCrit', 'b', true],
  ['attacker_raw_damage', 'attackerRaw', 'n', false], ['attacker_blocked_damage', 'attackerBlocked', 'n', false],
  ['attacker_effective_damage', 'attackerEffective', 'n', true],
  ['defender_hit', 'defenderHit', 'b', false], ['defender_dodged', 'defenderDodged', 'b', false],
  ['defender_crit', 'defenderCrit', 'b', false],
  ['defender_raw_damage', 'defenderRaw', 'n', false], ['defender_blocked_damage', 'defenderBlocked', 'n', false],
  ['defender_effective_damage', 'defenderEffective', 'n', true],
  ['attacker_hp_damage', 'attackerHpDamage', 'n', false], ['defender_hp_damage', 'defenderHpDamage', 'n', false],
  ['attacker_destroyed', 'attackerDestroyed', 'b', true], ['defender_destroyed', 'defenderDestroyed', 'b', true],
];

// A map of key -> string (as in the log line, or as in sample-dps.json) to the typed outcome, or null.
export function typeOutcome(map) {
  if (!map || typeof map !== 'object') return null;
  const out = {};
  for (const [key, field, kind, required] of FIELDS) {
    const v = map[key];
    if (v === undefined) { if (required) return null; out[field] = kind === 'n' ? 0 : kind === 'b' ? false : ''; continue; }
    if (typeof v !== 'string') return null;
    if (kind === 's') { if (!v) return null; out[field] = v; }
    else if (kind === 'b') { if (v !== 'true' && v !== 'false') return null; out[field] = v === 'true'; }
    else {
      if (!NUM_RE.test(v)) return null;
      const n = Number(v);
      if (!Number.isFinite(n)) return null;
      out[field] = n;
    }
  }
  return out;
}

// One log line -> typed outcome, or null (not an outcome line, a required field missing, or a malformed value).
export function parseOutcome(logLine) {
  if (typeof logLine !== 'string') return null;
  const at = logLine.indexOf(MARK);
  if (at < 0) return null;
  const map = {};
  for (const tok of logLine.slice(at + MARK.length).split(/\s+/)) {
    const i = tok.indexOf('=');
    if (i > 0) map[tok.slice(0, i)] = tok.slice(i + 1);
  }
  return typeOutcome(map);
}

// ---------------------------------------------------------------------------------------------- aggregation
const round2 = (v) => Math.round(v * 100) / 100;
function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// attacks: [{sig, t, outcome}] (outcome as parseOutcome returns it); fleets: latest.json fleets;
// opts.scanned (required): the addresses whose own signature list was read. Spec v3 F4: only those get a row - an
// attacker that is in the read but was not scanned (an NPC, a fleet whose read failed) has only part of its attacks
// in the cache (the ones its victims' lists held), so a row for it would be a wrong figure.
export function aggregate(attacks, fleets, opts = {}) {
  const burstGapSec = opts.burstGapSec ?? 300;
  if (!opts.scanned || typeof opts.scanned[Symbol.iterator] !== 'function') throw new Error('aggregate needs opts.scanned (the fleets whose signatures were read)');
  const scanned = new Set(opts.scanned);
  const byAddr = new Map();
  for (const f of fleets || []) byAddr.set(f.a, f);
  const seen = new Set();
  const per = new Map();
  let total = 0, unknown = 0, notScanned = 0, from = Infinity, to = -Infinity;
  for (const at of attacks) {
    const { sig, t, outcome: o } = at;
    if (seen.has(sig)) continue;
    seen.add(sig);
    if (!o || !Number.isFinite(t)) continue;
    total++;
    if (t < from) from = t;
    if (t > to) to = t;
    if (!byAddr.has(o.attacker)) { unknown++; continue; }
    if (!scanned.has(o.attacker)) { notScanned++; continue; }
    if (!per.has(o.attacker)) per.set(o.attacker, []);
    per.get(o.attacker).push({ sig, t, o });
  }
  const rows = [];
  for (const [addr, list] of per) {
    const f = byAddr.get(addr);
    list.sort((x, y) => x.t - y.t || (x.sig < y.sig ? -1 : x.sig > y.sig ? 1 : 0));
    let hits = 0, crits = 0, kills = 0, damage = 0, taken = 0, burstSeconds = 0, burstDamage = 0;
    const hitDamage = [], gaps = [];
    list.forEach(({ t, o }, i) => {
      if (o.attackerHit) { hits++; hitDamage.push(o.attackerEffective); }
      if (o.attackerCrit) crits++;
      if (o.defenderDestroyed) kills++;
      damage += o.attackerEffective;
      taken += o.defenderEffective;
      if (i === 0) return;
      const gap = t - list[i - 1].t;
      if (gap > 0 && gap <= burstGapSec) { gaps.push(gap); burstSeconds += gap; burstDamage += o.attackerEffective; }
    });
    rows.push({
      a: addr, n: f.n, fa: f.fa, npc: f.npc ? 1 : 0,
      flag: f.flag, ships: f.ships, types: f.types || {},
      attacks: list.length, hits, crits, kills,
      damage: round2(damage),
      dmgPerHit: hitDamage.length ? round2(median(hitDamage)) : null,
      gapMedian: gaps.length ? round2(median(gaps)) : null,
      burstSeconds,
      burstDamage: round2(burstDamage),
      // spec v2: the average damage of an attack (misses count as 0) over the median gap between attacks.
      // Computed from the unrounded figures, rounded once.
      dmgPerAttack: round2(damage / list.length),
      dps: gaps.length ? round2(damage / list.length / median(gaps)) : null,
      taken: round2(taken),
      first: list[0].t, last: list[list.length - 1].t,
    });
  }
  rows.sort((x, y) => {
    if ((x.dps === null) !== (y.dps === null)) return x.dps === null ? 1 : -1;
    if (x.dps !== y.dps) return y.dps - x.dps;
    const nx = String(x.n), ny = String(y.n);
    return nx < ny ? -1 : nx > ny ? 1 : x.a < y.a ? -1 : x.a > y.a ? 1 : 0;
  });
  return {
    meta: {
      what: 'Damage per second of every fleet that attacked, measured from the attack transactions on chain, not from ship stats.',
      source: `attack transactions on ${opts.rpcHost || 'custom'}, program log COMBAT_V2_FLEET_OUTCOME`,
      generatedAt: opts.generatedAt ?? Math.floor(Date.now() / 1000),
      snapshotAt: opts.snapshotAt ?? 0,
      window: total ? { from, to } : { from: 0, to: 0 },
      burstGapSec,
      fleetsScanned: opts.fleetsScanned ?? 0,
      transactionsRead: opts.transactionsRead ?? 0,
      attacks: total,
      attackersUnknown: unknown,
      attackersNotScanned: notScanned,
      fleetsCapped: opts.fleetsCapped ?? 0,
    },
    rows,
  };
}

// ---------------------------------------------------------------------------------------------- files
export function writeAtomic(path, text) {
  if (typeof text !== 'string' || text.length === 0) throw new Error(`refusing to write an empty file: ${path}`);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text, 'utf8');
    renameSync(tmp, path);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* nothing to clean */ }
    throw e;
  }
}

export function publishedText(data) {
  return [
    '// Generated by Tools/c4-live/combat-observed.mjs - do not edit. Source is in meta.',
    `const c4CombatObserved = ${JSON.stringify(data)};`,
    '',
    "if (typeof window !== 'undefined') {",
    '    window.c4CombatObserved = c4CombatObserved;',
    '}',
    '',
    "if (typeof module !== 'undefined' && module.exports) {",
    '    module.exports = c4CombatObserved;',
    '}',
    '',
  ].join('\n');
}

// Cache v2. Per fleet (spec v3 F1):
//   newest  newest signature of the contiguous, fully read range [oldest .. newest] (null = nothing read yet)
//   oldest  oldest signature of that range: the backfill cursor, passed as `before`
//   done    the backfill reached the end of the fleet's history (a listing came back short with everything read)
//   gap     null, or { newest, before }: a newer block [before .. newest] that is fully read but NOT joined to the
//           range yet (a run hit the cap before reaching `newest`); the next run closes it before anything else
//   at      unix s of the last read
// v1 entries ({ newest, at }, written before the cursor fix) cannot prove what was read below `newest` - an old
// run listed the newest maxSigs and moved `newest` over whatever it skipped - so they migrate to the range
// [newest .. newest], not done: the next run backfills from `newest` down, skipping attacks already cached.
export function emptyCache() { return { v: 2, fleets: {}, attacks: {}, transactionsRead: 0 }; }

export function migrateEntry(e) {
  if (!e || typeof e !== 'object') return null;
  if ('oldest' in e && 'done' in e) return e;
  return { newest: e.newest || null, oldest: e.newest || null, done: false, gap: null, at: e.at || 0, migratedFromV1: true };
}

// Returns the cache; cache.migrated = number of v1 entries rewritten (the caller saves the cache when > 0).
export function loadCache(path) {
  if (!existsSync(path)) return emptyCache();
  const c = JSON.parse(readFileSync(path, 'utf8'));
  if (!c || (c.v !== 1 && c.v !== 2) || typeof c.attacks !== 'object' || typeof c.fleets !== 'object') throw new Error(`cache ${path} has an unknown shape`);
  let migrated = 0;
  if (c.v === 1) {
    for (const [a, e] of Object.entries(c.fleets)) { c.fleets[a] = migrateEntry(e); migrated++; }
    c.v = 2;
  }
  Object.defineProperty(c, 'migrated', { value: migrated, enumerable: false });
  return c;
}

// A fleet counts as scanned once its own signature list has been read (something read, or an empty history).
export const isScanned = (e) => !!e && (!!e.newest || e.done === true);
// Spec v3: capped while the backfill has not reached the end of the history or a gap is open.
export const isCapped = (e) => !!e && (!e.done || !!e.gap);

export function cacheAttacks(cache) {
  return Object.entries(cache.attacks).map(([sig, a]) => ({ sig, t: a.t, outcome: a.o }));
}

// Build the published file from the cache. Refuses (throws, file untouched) when no row is a player fleet
// (spec v3 F3) - zero attacks is one case of that.
export function publish(cache, fleets, opts, outPath) {
  const entries = Object.entries(cache.fleets).filter(([, e]) => isScanned(e));
  const data = aggregate(cacheAttacks(cache), fleets, {
    ...opts, scanned: entries.map(([a]) => a), fleetsScanned: entries.length,
    fleetsCapped: entries.filter(([, e]) => isCapped(e)).length, transactionsRead: cache.transactionsRead || 0,
  });
  if (!data.rows.some((r) => r.npc === 0)) throw new Error(`no player fleet row (${data.meta.attacks} attacks): refusing to overwrite the published file`);
  writeAtomic(outPath, publishedText(data));
  return data;
}

// Merge a sample-dps.json (attacks{sig:{t,outcome:[{string map}]}}) into the cache. Returns {added, skipped}.
export function importSample(cache, sample) {
  let added = 0, skipped = 0;
  for (const [sig, a] of Object.entries(sample.attacks || {})) {
    const o = typeOutcome((a.outcome || [])[0]);
    if (!o || !Number.isFinite(a.t)) { skipped++; continue; }
    if (!cache.attacks[sig]) { cache.attacks[sig] = { t: a.t, o }; added++; }
  }
  for (const f of sample.fleets || []) cache.transactionsRead = (cache.transactionsRead || 0) + (f.sigs || 0);
  return { added, skipped };
}

// ---------------------------------------------------------------------------------------------- reading
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A JSON-RPC caller: at most MAX_IN_FLIGHT requests at once, 5 tries with backoff on 429 / 5xx / network errors.
export function makeRpc(url, stats = { retries: 0, calls: 0 }, backoffMs = 1500) {
  let inFlight = 0;
  const waiting = [];
  const acquire = () => (inFlight < MAX_IN_FLIGHT ? (inFlight++, Promise.resolve()) : new Promise((r) => waiting.push(r)));
  const release = () => { const next = waiting.shift(); if (next) next(); else inFlight--; };
  const clean = (m) => String(m).split(url).join('<rpc>');
  const rpc = async (method, params) => {
    await acquire();
    try {
      for (let attempt = 0; ; attempt++) {
        stats.calls++;
        try {
          const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
          if (r.status === 429 || r.status >= 500) throw new Error(`http ${r.status}`);
          const b = await r.json();
          if (b.error) throw new Error(`rpc error ${JSON.stringify(b.error).slice(0, 200)}`);
          return b.result;
        } catch (e) {
          if (attempt >= 4) throw new Error(clean(e.message));
          stats.retries++;
          await sleep(backoffMs * (attempt + 1));
        }
      }
    } finally { release(); }
  };
  rpc.stats = stats;
  return rpc;
}

// Read the transactions of one page of signatures (newest first). Returns the number of signatures at the head of
// the page that are fully handled - the cursor may move over exactly those. A signature is handled when it is a
// failed transaction (`err`), already cached, or its transaction was read; a getTransaction that returns null is
// NOT handled (retried next run). Spec v3 F8: after the first failure no worker takes new work.
async function readPage(rpc, page, attacksOut, res) {
  const handled = page.map((s) => !!s.err || !!attacksOut[s.signature]);
  const todo = [];
  page.forEach((s, k) => { if (!handled[k]) todo.push(k); });
  let i = 0, stop = false;
  const worker = async () => {
    while (!stop && i < todo.length) {
      const k = todo[i++];
      const s = page[k];
      let tx;
      try {
        tx = await rpc('getTransaction', [s.signature, { encoding: 'json', maxSupportedTransactionVersion: 0 }]);
      } catch (e) {
        stop = true;
        if (!res.error) res.error = e.message;
        return;
      }
      if (!tx) { stop = true; res.missing++; return; }
      res.read++;
      handled[k] = true;
      if (!tx.meta || tx.meta.err) continue;
      const line = (tx.meta.logMessages || []).find((l) => l.includes(MARK));
      if (!line) continue;
      const o = parseOutcome(line);
      if (!o) { res.unparsed++; continue; }
      attacksOut[s.signature] = { t: tx.blockTime, o };
      res.added++;
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_IN_FLIGHT, todo.length) }, worker));
  const head = handled.indexOf(false);
  return head < 0 ? page.length : head;
}

// List and read downwards from `before` (exclusive; null = the newest) to `until` (exclusive; null = the start of
// the history), at most `res.budget` signatures. Returns { top, low, bottom }: top = the first signature listed,
// low = the oldest signature such that everything from top down to it is handled (null = nothing), bottom = the
// walk reached `until` / the start of the history with everything handled.
async function walkDown(rpc, addr, before, until, attacksOut, res) {
  let top = null, low = null;
  for (;;) {
    if (res.budget <= 0) return { top, low, bottom: false };
    const lim = Math.min(200, res.budget);
    const cfg = { limit: lim };
    if (before) cfg.before = before;
    if (until) cfg.until = until;
    let page;
    try { page = await rpc('getSignaturesForAddress', [addr, cfg]); } catch (e) { res.error = res.error || e.message; return { top, low, bottom: false }; }
    if (!Array.isArray(page)) { res.error = res.error || 'getSignaturesForAddress returned no list'; return { top, low, bottom: false }; }
    res.budget -= page.length;
    res.listed += page.length;
    if (!page.length) return { top, low, bottom: true };
    if (!top) top = page[0].signature;
    const n = await readPage(rpc, page, attacksOut, res);
    if (n > 0) low = page[n - 1].signature;
    if (n < page.length) return { top, low, bottom: false };
    if (page.length < lim) return { top, low, bottom: true };
    before = low;
  }
}

// Read one fleet, at most maxSigs signatures listed (spec v3 F1). Order: close an open gap, then read what is new
// above `newest`, then backfill below `oldest`. `newest` only ever covers a contiguous, fully read range.
// Returns { entry, listed, read, added, unparsed, missing, error, capped }; new attacks go into attacksOut[sig].
export async function scanFleet(rpc, addr, entry, { maxSigs = 200, attacksOut }) {
  const e = entry ? { ...migrateEntry(entry) } : { newest: null, oldest: null, done: false, gap: null };
  if (e.gap) e.gap = { ...e.gap };
  const res = { listed: 0, read: 0, added: 0, unparsed: 0, missing: 0, error: null, budget: maxSigs };
  const halted = () => !!res.error || res.missing > 0 || res.budget <= 0;
  if (!e.newest) {
    // nothing read yet: walk down from the newest signature
    const w = await walkDown(rpc, addr, null, null, attacksOut, res);
    if (w.low) { e.newest = w.top; e.oldest = w.low; e.done = w.bottom; }
    else if (w.bottom) e.done = true; // an empty history
  } else {
    if (e.gap) {
      const w = await walkDown(rpc, addr, e.gap.before, e.newest, attacksOut, res);
      if (w.bottom) { e.newest = e.gap.newest; e.gap = null; }
      else if (w.low) e.gap.before = w.low;
    }
    if (!e.gap && !halted()) {
      const w = await walkDown(rpc, addr, null, e.newest, attacksOut, res);
      if (w.bottom) { if (w.top) e.newest = w.top; }
      else if (w.low) e.gap = { newest: w.top, before: w.low };
    }
    if (!e.done && !halted()) {
      const w = await walkDown(rpc, addr, e.oldest, null, attacksOut, res);
      if (w.low) e.oldest = w.low;
      if (w.bottom) e.done = true;
    }
  }
  delete res.budget;
  return { ...res, entry: e, capped: isCapped(e) };
}

// ---------------------------------------------------------------------------------------------- CLI
function parseArgs(argv) {
  const o = { maxSigs: 200, fleets: Infinity, publishOnly: false, imports: [] };
  const val = (i, name) => { if (i + 1 >= argv.length) throw new Error(`${name} needs a value`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--max-sigs') { o.maxSigs = Number(val(i++, a)); if (!(o.maxSigs >= 1)) throw new Error('--max-sigs must be >= 1'); }
    else if (a === '--fleets') { o.fleets = Number(val(i++, a)); if (!(o.fleets >= 1)) throw new Error('--fleets must be >= 1'); }
    else if (a === '--publish-only') o.publishOnly = true;
    else if (a === '--import') o.imports.push(val(i++, a));
    else if (a === '--latest') o.latest = val(i++, a);
    else if (a === '--cache') o.cache = val(i++, a);
    else if (a === '--out') o.out = val(i++, a);
    else throw new Error(`unknown argument ${a}`);
  }
  return o;
}

async function main(argv) {
  const args = parseArgs(argv);
  const root = join(HERE, '..', '..');
  const latestPath = args.latest || join(root, 'Data', 'c4-live', 'latest.json');
  const cachePath = args.cache || join(root, 'Data', 'c4-live', 'combat-attacks.json');
  const outPath = args.out || join(root, 'Data', 'c4-combat-observed-data.js');
  const url = process.env.C4_RPC_URL || DEFAULT_RPC;
  const host = (() => { try { return new URL(url).host; } catch { return 'custom'; } })();

  const latest = JSON.parse(readFileSync(latestPath, 'utf8'));
  const fleets = latest.fleets || [];
  const cache = loadCache(cachePath);
  if (cache.migrated) {
    writeAtomic(cachePath, JSON.stringify(cache));
    console.log(`[combat] cache migrated to v2: ${cache.migrated} fleet entries now backfill from their recorded newest signature`);
  }
  const pubOpts = { rpcHost: host, snapshotAt: latest.generatedAt };

  for (const p of args.imports) {
    const r = importSample(cache, JSON.parse(readFileSync(p, 'utf8')));
    console.log(`[combat] imported ${r.added} attacks (${r.skipped} skipped) from ${p}`);
    writeAtomic(cachePath, JSON.stringify(cache));
  }

  if (!args.publishOnly) {
    const before = Object.keys(cache.attacks).length; // after the import: "new" means read from chain this run
    const picks = fleets.filter((f) => !f.npc && f.lc > 0).sort((a, b) => b.lc - a.lc).slice(0, args.fleets);
    const stats = { retries: 0, calls: 0 };
    const rpc = makeRpc(url, stats);
    let read = 0, failed = 0, capped = 0;
    for (const f of picks) {
      let r;
      try {
        r = await scanFleet(rpc, f.a, cache.fleets[f.a], { maxSigs: args.maxSigs, attacksOut: cache.attacks });
      } catch (e) { // scanFleet reports RPC failures in r.error; this is a bug, not the network
        console.log(`[combat] ${f.n} (${f.a.slice(0, 6)}): READ CRASHED: ${e.message}`);
        writeAtomic(cachePath, JSON.stringify(cache));
        failed++;
        continue;
      }
      // the entry is saved also after a failure: its cursors only cover what was fully read
      cache.fleets[f.a] = { ...r.entry, at: Math.floor(Date.now() / 1000) };
      cache.transactionsRead = (cache.transactionsRead || 0) + r.read;
      read += r.read;
      if (r.capped) capped++;
      writeAtomic(cachePath, JSON.stringify(cache));
      const extra = `${r.unparsed ? `, UNPARSED outcome lines ${r.unparsed}` : ''}${r.missing ? `, ${r.missing} transaction(s) not returned, retry next run` : ''}${r.capped ? ', older history or a gap still to read' : ''}`;
      if (r.error) { failed++; console.log(`[combat] ${f.n} (${f.a.slice(0, 6)}): READ FAILED after listing ${r.listed} / reading ${r.read}, progress kept, will continue next run: ${r.error}`); }
      else console.log(`[combat] ${f.n}: listed ${r.listed}, read ${r.read}, new attacks ${r.added}${extra}`);
    }
    console.log(`[combat] totals: fleets ${picks.length} (failed ${failed}, still capped ${capped}), transactions read ${read}, attacks total ${Object.keys(cache.attacks).length}, new attacks ${Object.keys(cache.attacks).length - before}, retries ${stats.retries}`);
  }

  try {
    const data = publish(cache, fleets, pubOpts, outPath);
    const m = data.meta;
    console.log(`[combat] published ${outPath}: ${data.rows.length} fleets, ${m.attacks} attacks, ${m.attackersUnknown} from unknown attackers, ${m.attackersNotScanned} from fleets not scanned, ${m.fleetsCapped} of ${m.fleetsScanned} fleets capped`);
  } catch (e) {
    console.log(`[combat] NOT PUBLISHED: ${e.message}`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`[combat] FAILED: ${e.message}`); process.exit(1); });
}
