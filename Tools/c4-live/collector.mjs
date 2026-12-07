// C4 Live collector - reads the SAGE C4 test realm on z.ink through @aephia/atlas-kit and writes the
// files the C4Live/ tab animates from. Runs hourly (owner rule 2026-11-06): `npm run collect` loops,
// `npm run collect:once` runs one pass (for Task Scheduler).
//
// Output (Data/c4-live/, git-ignored - it changes every hour):
//   latest.json   slim snapshot: fleets, owners, systems, asteroids, stakes, kpis
//   history.json  one KPI point per run (bounded)
//   events.json   combat / destruction / starbase events derived by diffing runs (bounded)
//   owners.json   per-owner series (bounded), for the owner drill-down
//   db.json       the commit point: diff cursor + history + events + owner series in ONE atomic file;
//                 the three served files above are copies of it. (A legacy state.json from the first
//                 version is migrated once, then renamed state.json.migrated.)
//
// The chain keeps no combat log and no mining history, so both are DERIVED here:
//   combat  = a fleet's lastCombatUpdate moved (hp/sp before -> after), or a starbase's did
//   mining  = per-asteroid cumulative amountMinedUnitsRaw, differenced between runs
// Env: C4_RPC_URL (default: the public z.ink test endpoint), C4_INTERVAL_MIN (default 60),
//      C4_MAINNET_RPC_URL (default: the public Solana mainnet endpoint; reference prices only, <= 1 call / 55 min).
//
// Owner identity and wealth (2026-11-07) are ENRICHMENT: a failed name, wallet or price read never fails the
// pass and never marks it partial. It keeps the last known values (with the time they were read) and adds a
// note to quality.notes. Never a partial read written as truth.
//   names   one getProgramAccounts on the z.ink player-profile program (PlayerName accounts), sanitised here
//   wallet  profileKeys[0] of each owner's Profile account, only when that key is scoped to the profile program
//   cargo   rolled up from the fleet accounts already read (cargo pods are nested in the Fleet account: 0 calls)
//   prices  Solana MAINNET Galactic Marketplace order book + galaxy.staratlas.com/nfts, cached in prices.json
//   gov     governance (fees, voting, governance module) - governance.mjs, 15 getProgramAccounts, all or nothing;
//           kept in db.json state.gov so a failed read re-serves the last block (its own `at`) on the same chain version

import { createDefaultRpcTransport, createSolanaRpcFromTransport, getAddressDecoder } from '@solana/kit';
import { createSageContext } from '@aephia/atlas-kit/client';
import { discoverFleetAddresses, getFleets } from '@aephia/atlas-kit/fleets';
import { getFleetMiningState } from '@aephia/atlas-kit/mining';
import { getCharacterForProfile, getResearchCatalog } from '@aephia/atlas-kit/identity';
import { getAllClaimStakes, listClaimStakeDefinitions, listClaimStakeBuildingDefinitions } from '@aephia/atlas-kit/claim-stakes';
import { getStarSystems, getAllCelestialBodies } from '@aephia/atlas-kit/world';
import { listCargoDefinitions } from '@aephia/atlas-kit/cargo';
import { listRecipes } from '@aephia/atlas-kit/crafting';
import { getScanPatterns, maybeGetScanPatternPolicy, maybeGetScanLootProfile, maybeGetScanSignalForFleet, deriveScanLootOdds } from '@aephia/atlas-kit/scanning';
import { readGovernance, GOV_CALLS, GOV_SHAPE } from './governance.mjs';
// The governance read's own limit inside the pass (a hung getProgramAccounts must not cost the whole pass).
const GOV_LIMIT_MS = 60_000;
import { mkdirSync, readFileSync, writeFileSync, appendFileSync, renameSync, existsSync, statSync, unlinkSync, openSync, closeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.C4_OUT_DIR || join(HERE, '..', '..', 'Data', 'c4-live');
const DEFAULT_RPC = 'https://testnet-rpc.z.ink';
const RPC_URL = process.env.C4_RPC_URL || DEFAULT_RPC;
// Only the HOST is ever written out: paid endpoints carry their key in the path or query string, and
// latest.json is served to every visitor of the page.
const RPC_LABEL = (() => { try { return new URL(RPC_URL).host; } catch { return 'custom'; } })();
const INTERVAL_MIN = (() => {
  const raw = process.env.C4_INTERVAL_MIN;
  const v = raw === undefined || raw === '' ? 60 : Number(raw);
  if (!Number.isFinite(v) || v < 5) { console.log(`[c4-live] C4_INTERVAL_MIN=${JSON.stringify(raw)} is not a number >= 5 - using 60`); return 60; }
  return v;
})();
const MAX_HISTORY = 24 * 90;     // 90 days of hourly points
const MAX_EVENTS = 8000;
const MAX_OWNER_POINTS = 24 * 14; // 14 days per owner
const OWNER_TTL_SEC = 14 * 86400; // drop the series of an owner not seen for 14 days
const CONCURRENCY = 8;
const MAX_FAIL_SHARE = 0.05;      // more failed per-fleet / per-owner reads than this = a partial pass
const PASS_TIMEOUT_MS = Number(process.env.C4_PASS_TIMEOUT_MS) > 0 ? Number(process.env.C4_PASS_TIMEOUT_MS) : 10 * 60_000; // env only for tests
const LOCK_STALE_MS = 30 * 60_000;

const resName = (o) => o.cargo?.name || `cargo#${o.cargo?.id}`;
const num = (v) => (v === undefined || v === null ? 0 : typeof v === 'bigint' ? Number(v) : Number(v));
const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
// Claim stake building kind from the chain name ("Ice Giant Central Hub Tier 1", "Ore Breaker - Iron Ore Tier 1",
// "Fuel Processor Tier 1"): the 12 kinds the stake view draws. `ex` = the building has a resourceExtraction entry.
export const STAKE_KIND_BY_NAME = [['Central Hub', 'central_hub'], ['Cultivation Hub', 'cultivation_hub'], ['Extraction Hub', 'extraction_hub'],
  ['Processing Hub', 'processing_hub'], ['Storage Hub', 'storage_hub'], ['Farm Hub', 'farm_hub'], ['Power Plant', 'power_plant'],
  ['Crew Quarters', 'crew_quarters'], ['Storage Module', 'storage_module']];
export function buildingKind(name, ex) {
  const s = String(name ?? '');
  for (const [word, kind] of STAKE_KIND_BY_NAME) if (s.includes(word)) return kind;
  if (/Processor(\s+Tier\s+\w+)?\s*$/.test(s)) return 'processor';
  if (s.includes('Farm')) return 'farm';
  return ex ? 'extractor' : 'processor';
}
const ATLAS_DECIMALS = 1e8; // kit: FLOYDS_PER_ATLAS = 100_000_000
// --log <file>: also append every log line to <file>, rotated to <file>.1 once it passes 5 MB (checked at
// start and every pass) so an hourly scheduled job cannot grow it without bound. Used by install-schedule.ps1.
const LOG_FILE = (() => { const i = process.argv.indexOf('--log'); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : null; })();
const LOG_MAX_BYTES = 5 * 1024 * 1024;
function rotateLog() {
  if (!LOG_FILE) return;
  try { if (existsSync(LOG_FILE) && statSync(LOG_FILE).size > LOG_MAX_BYTES) renameSync(LOG_FILE, `${LOG_FILE}.1`); } catch { /* best effort */ }
}
rotateLog();
const log = (...a) => {
  const line = [new Date().toISOString(), '[c4-live]', ...a].map((x) => (typeof x === 'string' ? x : String(x))).join(' ');
  console.log(line);
  if (LOG_FILE) { try { appendFileSync(LOG_FILE, line + '\n'); } catch { /* logging must never fail a pass */ } }
};

// A corrupt file must ABORT the pass, never silently become "empty" and overwrite months of data.
function readJson(name, fallback) {
  const p = join(OUT, name);
  if (!existsSync(p)) return fallback;
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch (e) {
    const moved = `${p}.corrupt-${Date.now()}`;
    renameSync(p, moved);
    throw new Error(`${name} is unreadable (${e.message}); moved to ${moved} - pass aborted, restore it or delete it (the next pass then starts a fresh cursor and recovers history/events/owners from the served copies)`);
  }
}
// Temp + rename: a failed serialise never truncates the previous file (LESSONS #38). Per-process temp
// name, so two collectors can never rename each other's half-written temp into place.
function writeJson(name, obj) {
  const p = join(OUT, name);
  const tmp = `${p}.tmp.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(obj));
  renameSync(tmp, p);
}
// One collector at a time (the loop and the scheduled --once job could otherwise overlap).
function takeLock() {
  const p = join(OUT, '.lock');
  try {
    if (existsSync(p) && Date.now() - statSync(p).mtimeMs > LOCK_STALE_MS) { log('WARN removing stale lock', p); unlinkSync(p); }
    // A token, so a pass only ever removes ITS OWN lock - never one a later pass took over.
    const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const fd = openSync(p, 'wx'); writeFileSync(fd, token); closeSync(fd);
    return () => {
      try { if (readFileSync(p, 'utf8') === token) unlinkSync(p); else log('WARN lock was taken over by another pass - leaving it'); }
      catch { /* already gone */ }
    };
  } catch (e) {
    if (e.code === 'EEXIST') throw new Error(`another collector holds ${p} - skipping this pass`);
    throw e;
  }
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0, failed = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      try { out[k] = await fn(items[k]); } catch (e) { failed++; out[k] = undefined; if (failed <= 3) log('WARN read failed', e.code || '', String(e.message).slice(0, 160)); }
    }
  }));
  return { out, failed };
}

// ==== owner identity: names + wallet (z.ink player-profile program) ===================================
export const PROFILE_PROGRAM = 'C4PRoFNroxxzdgeCoM31LJjYRg7kT6ymogSTAT99iD1u';
// PlayerName: disc(8) version(1) profile(32) bump(1) name UTF-8 @42..end (verified against
// @staratlas/dev-player-profile getPlayerNameDecoder by Test/c4-collector-check.js).
export const PLAYER_NAME_DISC = Uint8Array.from([102, 9, 241, 98, 96, 196, 212, 161]);
// Profile: 28-byte header, u16 key count @28, ProfileKey[] @30, 80 B each (key 32, scope 32, expire i64, perms 8).
const PROFILE_KEYS_AT = 30, PROFILE_KEY_SIZE = 80;
export const NAME_MAX = 32;
const MULTI_CHUNK = 100;               // getMultipleAccounts limit
const IDENT_TTL_SEC = OWNER_TTL_SEC;   // last-known identity of an owner not seen for 14 days is dropped
const addrDec = getAddressDecoder();
const addrOf = (bytes) => addrDec.decode(bytes);
const b64 = (data) => Buffer.from(Array.isArray(data) ? data[0] : data, 'base64');

// Names are USER TEXT shown to every visitor. Strip C0/C1 controls, DEL, zero-width and bidi controls
// (U+061C, U+200B, U+200E/F, U+202A-202E, U+2066-2069, U+FEFF), collapse whitespace, trim, cap at NAME_MAX
// code points. The UI must still render it as text (never innerHTML). Names are not unique.
const NAME_STRIP = /[\u0000-\u001F\u007F-\u009F؜​‎‏‪-‮⁦-⁩﻿]/g;
export function sanitizeName(raw) {
  if (typeof raw !== 'string') return { name: null, len: 0, trunc: false };
  const clean = raw.replace(NAME_STRIP, '').replace(/\s+/g, ' ').trim();
  const cps = Array.from(clean); // code points, so a cap never splits a surrogate pair
  if (!cps.length) return { name: null, len: 0, trunc: false };
  return { name: cps.slice(0, NAME_MAX).join(''), len: cps.length, trunc: cps.length > NAME_MAX };
}
// ---- research: each owner's unlocked nodes + the catalogue (id, name, trees, level per tree) --------------------------------
// The kit names the seven skill trees with dashes; the hub's keys are camelCase. An xp category outside this table
// keeps the node, drops that tree from t / lv, and is counted in one quality note.
export const RESEARCH_TREES = { 'council-rank': 'councilRank', pilot: 'pilot', 'data-runner': 'dataRunner', mining: 'mining', building: 'building', crafting: 'crafting', combat: 'combat' };
export const RESEARCH_NAME_MAX = 80;
// unlockedNodes -> integers, ascending, de-duplicated; anything that is not a safe non-negative integer is dropped.
export function nodeIds(list) {
  if (!Array.isArray(list)) return [];
  const out = new Set();
  for (const v of list) { const n = typeof v === 'bigint' ? Number(v) : v; if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) out.add(n); }
  return [...out].sort((a, b) => a - b);
}
// A research-point count (a track's spent, a node's cost) -> non-negative safe integer, or null when it is not one.
// The kit gives bigint; a JSON copy gives a decimal string; anything else (fraction, negative, huge, text) is null.
export function pointsOf(v) {
  const n = typeof v === 'bigint' ? Number(v) : typeof v === 'string' ? (/^\d{1,15}$/.test(v) ? Number(v) : NaN) : v;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
}
// catalogue -> { research: { seq, at, nodes }, unknown: [categories not in RESEARCH_TREES], badCost: n }; null when the catalogue holds no node.
// Each node's c[i] is its point cost in tree t[i]; a cost that is not a points count is kept as 0 and counted in badCost.
export function buildResearch(cat, nowSec) {
  const rows = Array.isArray(cat?.nodes) ? cat.nodes : [];
  const unknown = new Set(), nodes = [], seen = new Set();
  let badCost = 0;
  for (const r of rows) {
    const id = typeof r?.id === 'bigint' ? Number(r.id) : r?.id;
    if (!Number.isSafeInteger(id) || id < 0 || seen.has(id)) continue;
    seen.add(id);
    const t = [], lv = [], c = [];
    for (const x of Array.isArray(r.xpCosts) ? r.xpCosts : []) {
      const key = Object.prototype.hasOwnProperty.call(RESEARCH_TREES, x?.category) ? RESEARCH_TREES[x.category] : null;
      if (!key) { unknown.add(String(x?.category).slice(0, 40)); continue; }
      const m = Number(x.minimumLevel);
      const cost = pointsOf(x.costRaw);
      if (cost === null) badCost++;
      t.push(key); lv.push(Number.isSafeInteger(m) && m >= 0 ? m : 0); c.push(cost ?? 0);
    }
    const name = typeof r.name === 'string' ? Array.from(r.name.replace(NAME_STRIP, '').replace(/\s+/g, ' ').trim()).slice(0, RESEARCH_NAME_MAX).join('') : '';
    nodes.push({ id, n: name, t, lv, c });
  }
  if (!nodes.length) return null;
  nodes.sort((a, b) => a.id - b.id);
  const seq = typeof cat?.sequenceId === 'bigint' ? Number(cat.sequenceId) : cat?.sequenceId;
  return { research: { seq: Number.isFinite(seq) ? seq : null, at: nowSec, nodes }, unknown: [...unknown], badCost };
}
const utf8 = new TextDecoder('utf-8', { fatal: false });
export function decodePlayerName(buf) {
  if (!buf || buf.length < 42) throw new Error(`PlayerName account too short (${buf?.length} B)`);
  for (let i = 0; i < 8; i++) if (buf[i] !== PLAYER_NAME_DISC[i]) throw new Error('not a PlayerName account (discriminator)');
  return { profile: addrOf(buf.subarray(9, 41)), raw: utf8.decode(buf.subarray(42)) };
}
// The auth wallet is profileKeys[0] when its scope is the profile program itself. A SAGE-scoped key is a
// session key (a hot key the game signs with), never the wallet, so it yields null + a reason.
export function decodeProfileWallet(buf, owner) {
  if (owner && owner !== PROFILE_PROGRAM) return { wallet: null, why: 'account not owned by the player-profile program' };
  if (!buf || buf.length < PROFILE_KEYS_AT) return { wallet: null, why: 'profile account too short' };
  const n = buf.readUInt16LE(28);
  if (n < 1) return { wallet: null, why: 'profile has no keys' };
  if (buf.length < PROFILE_KEYS_AT + n * PROFILE_KEY_SIZE) return { wallet: null, why: 'profile key list truncated' };
  const key = addrOf(buf.subarray(PROFILE_KEYS_AT, PROFILE_KEYS_AT + 32));
  const scope = addrOf(buf.subarray(PROFILE_KEYS_AT + 32, PROFILE_KEYS_AT + 64));
  if (scope !== PROFILE_PROGRAM) return { wallet: null, why: `profileKeys[0] is scoped to ${scope}, not the player-profile program` };
  return { wallet: key, why: null };
}

// Two independent reads; each returns null on failure (with a note), never a partial map.
export async function readIdentities(rpc, ownerIds, signal) {
  const res = { names: null, wallets: null, notes: [], calls: 0, ms: 0 };
  const t = Date.now();
  try {
    res.calls++;
    const accs = await rpc.getProgramAccounts(PROFILE_PROGRAM, {
      encoding: 'base64',
      filters: [{ memcmp: { offset: 0n, bytes: Buffer.from(PLAYER_NAME_DISC).toString('base64'), encoding: 'base64' } }],
    }).send({ abortSignal: signal });
    const names = new Map();
    for (const a of accs) {
      const { profile, raw } = decodePlayerName(b64(a.account.data));
      if (!names.has(profile)) names.set(profile, sanitizeName(raw));
    }
    res.names = names;
  } catch (e) { res.notes.push(`names read failed: ${String(e.message).slice(0, 120)}`); }
  try {
    const wallets = new Map();
    for (let i = 0; i < ownerIds.length; i += MULTI_CHUNK) {
      const chunk = ownerIds.slice(i, i + MULTI_CHUNK);
      res.calls++;
      const { value } = await rpc.getMultipleAccounts(chunk, { encoding: 'base64' }).send({ abortSignal: signal });
      if (!Array.isArray(value) || value.length !== chunk.length) throw new Error('getMultipleAccounts returned a short list');
      chunk.forEach((p, k) => {
        const v = value[k];
        wallets.set(p, v ? decodeProfileWallet(b64(v.data), v.owner) : { wallet: null, why: 'profile account not found' });
      });
    }
    res.wallets = wallets;
  } catch (e) { res.notes.push(`wallet read failed: ${String(e.message).slice(0, 120)}`); }
  res.ms = Date.now() - t;
  return res;
}

// ==== mainnet reference prices (Galactic Marketplace on Solana mainnet) ===============================
// Reference only: z.ink items are test-realm items, these are what the same-named item trades for on mainnet.
const MAINNET_RPC_URL = process.env.C4_MAINNET_RPC_URL || 'https://api.mainnet-beta.solana.com';
const MAINNET_LABEL = (() => { try { return new URL(MAINNET_RPC_URL).host; } catch { return 'custom'; } })();
export const GM_PROGRAM = 'traderDnaR5w6Tcoi3NFm53i48FTDNbGjBSZwWXDRrg';
export const ATLAS_MINT = 'ATLASXmbPQxBUYbxPsV97usA3fPQYEqzQBUHgiFCUsXx';
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const PRICE_SCALE = { [ATLAS_MINT]: 1e8, [USDC_MINT]: 1e6 };
const NFTS_URL = 'https://galaxy.staratlas.com/nfts';
// The ATLAS price in US dollars (2026-11-25), for setting marketplace values in ATLAS against origination prices in
// USDC. Public endpoint, no key; read only with the price book (at most once per 55 min) and never from the browser.
const ATLAS_USD_URL = 'https://api.coingecko.com/api/v3/simple/price?ids=star-atlas&vs_currencies=usd&include_last_updated_at=true';
// -> { usd, at, source } or null. Pure: the parsed answer in, the record out (a missing, zero or text price = null).
export function atlasUsdOf(j, nowSec) {
  const e = j && typeof j === 'object' ? j['star-atlas'] : null;
  if (!e || !Number.isFinite(e.usd) || !(e.usd > 0)) return null;   // Number.isFinite is false for text
  const at = Number.isFinite(e.last_updated_at) && e.last_updated_at > 0 && e.last_updated_at <= nowSec + 3600 ? e.last_updated_at : nowSec;
  return { usd: e.usd, at, source: 'coingecko' };
}
// Reference prices for the page, from the price book: resources as name -> [best bid, best ask] in ATLAS (null where
// that side of the book is empty), origination prices, and the ATLAS price in dollars. Pure.
export function refPrices(prices) {
  const out = {};
  if (!prices || typeof prices !== 'object') return out;
  const px = {};
  for (const it of Array.isArray(prices.items) ? prices.items : []) {
    if (!it || it.itemType !== 'resource' || typeof it.name !== 'string' || !it.atlas) continue;
    const side = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
    const b = side(it.atlas.bestBid), a = side(it.atlas.bestAsk);
    if (b !== null || a !== null) Object.defineProperty(px, it.name, { value: [b, a], enumerable: true, writable: true, configurable: true });
  }
  if (Object.keys(px).length) out.px = px;
  if (prices.msrp && typeof prices.msrp === 'object' && !Array.isArray(prices.msrp) && Object.keys(prices.msrp).length) out.msrp = prices.msrp;
  const r = prices.atlasUsd;
  if (r && typeof r.usd === 'number' && Number.isFinite(r.usd) && r.usd > 0) { out.atlasUsd = r.usd; out.atlasUsdAt = Number.isFinite(r.at) ? r.at : null; }
  return out;
}
const PRICES_MIN_AGE_SEC = 55 * 60;   // the public mainnet RPC is rate-limited: at most one book read per 55 min
const PRICES_STALE_SEC = 26 * 3600;   // older than this the page should say "stale"
export const ORDER_SIZE = 201;
// OrderAccount (201 B, no version byte): disc 8, initializer 8..40, currencyMint 40..72, assetMint 72..104,
// two token accounts, side u8 @168 (0 buy, 1 sell), price u64 @169, origQty @177, remainingQty @185, createdAt i64 @193.
export function decodeOrder(buf) {
  if (!buf || buf.length !== ORDER_SIZE) throw new Error(`order account is ${buf?.length} B, expected ${ORDER_SIZE}`);
  return {
    currency: addrOf(buf.subarray(40, 72)), asset: addrOf(buf.subarray(72, 104)), side: buf[168],
    priceRaw: buf.readBigUInt64LE(169), origQty: buf.readBigUInt64LE(177), remQty: buf.readBigUInt64LE(185),
    createdAt: Number(buf.readBigInt64LE(193)),
  };
}
// orders: decoded orders; nfts: the galaxy API list. Only items the API names are kept.
export function buildPriceBook(orders, nfts, fetchedAt) {
  const meta = new Map();
  for (const n of nfts) if (n && typeof n.mint === 'string' && typeof n.name === 'string') {
    meta.set(n.mint, { name: n.name, symbol: n.symbol ?? null, itemType: n.attributes?.itemType ?? null });
  }
  // Origination price (2026-11-25): the price in USDC the marketplace list states for the item's first sale
  // (tradeSettings.msrp). Kept for ships and claim stake tiers only, by item name, whether or not an order is open.
  const msrp = new Map();
  for (const n of nfts) {
    const v = n?.tradeSettings?.msrp;
    if (!n || typeof n.name !== 'string' || !v || v.currencySymbol !== 'USDC' || !Number.isFinite(v.value) || !(v.value > 0)) continue;   // Number.isFinite is false for text
    if (n.attributes?.itemType === 'ship' || /^Claim Stake Tier [1-9]$/.test(n.name)) msrp.set(n.name, v.value);
  }
  const book = new Map();
  let used = 0, unknownMint = 0, otherCurrency = 0;
  for (const o of orders) {
    const scale = PRICE_SCALE[o.currency];
    if (!scale) { otherCurrency++; continue; }
    if (o.remQty <= 0n || (o.side !== 0 && o.side !== 1)) continue;
    if (!meta.has(o.asset)) { unknownMint++; continue; }
    const cur = o.currency === ATLAS_MINT ? 'atlas' : 'usdc';
    const it = (book.get(o.asset) ?? book.set(o.asset, { mint: o.asset, ...meta.get(o.asset) }).get(o.asset));
    const B = (it[cur] ??= { bestBid: null, bestAsk: null, bids: 0, asks: 0 });
    const px = Number(o.priceRaw) / scale;
    if (o.side === 0) { B.bids++; if (B.bestBid === null || px > B.bestBid) B.bestBid = px; }
    else { B.asks++; if (B.bestAsk === null || px < B.bestAsk) B.bestAsk = px; }
    used++;
  }
  const items = [...book.values()].map((it) => {
    for (const c of ['atlas', 'usdc']) if (it[c]) it[c].orders = it[c].bids + it[c].asks;
    return it;
  }).sort((a, b) => a.name.localeCompare(b.name));
  return {
    fetchedAt, source: 'solana-mainnet galactic marketplace', rpc: MAINNET_LABEL, program: GM_PROGRAM,
    currencies: { atlas: { mint: ATLAS_MINT, priceDecimals: 8 }, usdc: { mint: USDC_MINT, priceDecimals: 6 } },
    counts: { orders: orders.length, used, unknownMint, otherCurrency, items: items.length },
    items,
    msrp: Object.fromEntries([...msrp].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))),
  };
}
async function rpcPost(url, method, params, signal, timeoutMs) {
  const sig = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)].filter(Boolean));
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: sig,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  if (!r.ok) throw new Error(`${method} HTTP ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(`${method} ${JSON.stringify(j.error).slice(0, 120)}`);
  return j.result;
}
// Reads prices.json without ever aborting the pass: a corrupt cache is moved aside and treated as none.
function readPricesCache() {
  const p = join(OUT, 'prices.json');
  if (!existsSync(p)) return null;
  try { const j = JSON.parse(readFileSync(p, 'utf8')); return j && Array.isArray(j.items) ? j : null; } catch {
    try { renameSync(p, `${p}.corrupt-${Date.now()}`); } catch { /* best effort */ }
    return null;
  }
}
// Returns { prices (fresh or cached, or null), fetched, notes[], calls }. Writes prices.json only from a
// complete, validated read. Every mainnet attempt is stamped in prices.attempt.json BEFORE the call, so a
// failing endpoint is also retried at most once per 55 min, even in a 5-minute loop.
export async function refreshPrices(pass, nowSec) {
  const res = { prices: readPricesCache(), fetched: false, notes: [], calls: 0, ms: 0 };
  let attempt = null;
  try { attempt = JSON.parse(readFileSync(join(OUT, 'prices.attempt.json'), 'utf8')); } catch { /* none yet */ }
  const lastAt = Math.max(res.prices?.fetchedAt || 0, attempt?.at || 0);
  if (nowSec - lastAt < PRICES_MIN_AGE_SEC) {
    if (attempt && attempt.ok === false && attempt.at >= (res.prices?.fetchedAt || 0)) res.notes.push(`price refresh failed at ${attempt.at} (${attempt.error}); next try after ${attempt.at + PRICES_MIN_AGE_SEC}`);
    return res;
  }
  const t = Date.now();
  writeJson('prices.attempt.json', { at: nowSec, ok: null });
  try {
    const signal = pass.abort?.signal;
    const nr = await fetch(NFTS_URL, { signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)].filter(Boolean)) });
    if (!nr.ok) throw new Error(`nfts HTTP ${nr.status}`);
    const nfts = await nr.json();
    if (!Array.isArray(nfts) || nfts.length < 100) throw new Error(`nfts list looks wrong (${Array.isArray(nfts) ? nfts.length : typeof nfts} entries)`);
    res.calls++;
    const accs = await rpcPost(MAINNET_RPC_URL, 'getProgramAccounts', [GM_PROGRAM, { encoding: 'base64', filters: [{ dataSize: ORDER_SIZE }] }], signal, 180_000);
    if (!Array.isArray(accs) || !accs.length) throw new Error('order book read returned no orders');
    const orders = accs.map((a) => decodeOrder(b64(a.account.data)));
    const prices = buildPriceBook(orders, nfts, nowSec);
    if (!prices.items.length) throw new Error('no priced items after decoding');
    // the ATLAS price: a failed read keeps the one already in the saved book (its own date stays with it)
    let rate = null;
    try {
      const rr = await fetch(ATLAS_USD_URL, { signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)].filter(Boolean)) });
      if (!rr.ok) throw new Error('HTTP ' + rr.status);
      rate = atlasUsdOf(await rr.json(), nowSec);
      if (!rate) throw new Error('no price in the answer');
    } catch (e) { res.notes.push('ATLAS price read failed (' + String(e.message).slice(0, 60) + ')' + (res.prices?.atlasUsd ? ' - keeping the saved one' : '')); }
    prices.atlasUsd = rate || res.prices?.atlasUsd || null;
    if (pass.aborted) throw new Error('pass timed out');
    writeJson('prices.json', prices);
    writeJson('prices.attempt.json', { at: nowSec, ok: true });
    res.prices = prices; res.fetched = true;
  } catch (e) {
    // A malformed URL is quoted whole by fetch(), key included, and this text reaches latest.json: redact before cutting.
    const msg = String(e.message).split(MAINNET_RPC_URL).join(MAINNET_LABEL).slice(0, 120);
    try { writeJson('prices.attempt.json', { at: nowSec, ok: false, error: msg }); } catch { /* best effort */ }
    res.notes.push(`price refresh failed: ${msg}${res.prices ? ` - keeping prices from ${res.prices.fetchedAt}` : ' - no reference prices'}`);
  }
  res.ms = Date.now() - t;
  return res;
}

// ==== holdings + reference match ======================================================================
const normName = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Only items with an ATLAS price can value anything. Hulls match by the LONGEST mainnet ship name that is a
// whole-word prefix of the z.ink config name ("Armstrong IMP Tip Mining Min Config" -> "Armstrong IMP Tip");
// cargo matches a non-ship item by exact normalised name.
export function priceIndex(prices) {
  const ships = [], other = new Map();
  for (const it of prices?.items || []) {
    if (!it.atlas || (it.atlas.bestBid === null && it.atlas.bestAsk === null)) continue;
    const e = { name: it.name, mint: it.mint, n: normName(it.name), bid: it.atlas.bestBid, ask: it.atlas.bestAsk };
    if (it.itemType === 'ship') ships.push(e); else if (!other.has(e.n)) other.set(e.n, e);
  }
  ships.sort((a, b) => b.n.length - a.n.length);
  return { ships, other };
}
export function matchHull(configName, idx) {
  const n = normName(configName);
  return idx.ships.find((s) => n === s.n || n.startsWith(s.n + ' ')) || null;
}
export const matchCargo = (name, idx) => idx.other.get(normName(name)) || null;
const itemUnits = (it) => num(it?.amount ?? it?.quantityRaw);
// Per owner, from the fleet accounts already read: hull counts and cargo hold + fuel + ammo by cargo name.
export function rollupHoldings(fleetsRaw) {
  const by = {};
  for (const f of fleetsRaw) {
    const p = f.ownerProfile?.address;
    if (!p || f.npcFactionId) continue;
    const H = (by[p] ??= { hulls: {}, cargo: {} });
    for (const s of f.ships || []) H.hulls[s.name] = (H.hulls[s.name] || 0) + num(s.quantity ?? 1);
    for (const it of [...(f.cargoHold?.items || []), f.fuel, f.ammo]) {
      const u = itemUnits(it);
      if (it && u > 0) H.cargo[it.name || `cargo#${it.id}`] = (H.cargo[it.name || `cargo#${it.id}`] || 0) + u;
    }
  }
  return by;
}
export function refValue(h, idx, pricesAt) {
  let bid = 0, ask = 0, priced = 0, unpriced = 0;
  const lines = [];
  const add = (kind, name, qty, m) => {
    if (!m) { unpriced++; return; }
    priced++;
    if (m.bid !== null) bid += qty * m.bid;
    if (m.ask !== null) ask += qty * m.ask;
    lines.push({ kind, name, ref: m.name, qty, bid: m.bid, ask: m.ask });
  };
  for (const [name, q] of Object.entries(h.hulls)) add('hull', name, q, matchHull(name, idx));
  for (const [name, q] of Object.entries(h.cargo)) add('cargo', name, q, matchCargo(name, idx));
  if (!priced) return null;
  lines.sort((a, b) => (b.qty * (b.bid ?? b.ask ?? 0)) - (a.qty * (a.bid ?? a.ask ?? 0)));
  return { basis: 'mainnet reference', currency: 'ATLAS', atBid: round(bid, 2), atAsk: round(ask, 2), priced, unpriced,
    pricesAt, top: lines.slice(0, 8) };
}

// ==== ship stats (latest.statKeys / latest.shipDefs / fleet.st) =======================================
// A chain stat value is a number (hp: 400), a numeric string (cargoCapacity: "2764") or a fixed-point pair
// { raw, value } (use .value). Anything else (missing, empty string, junk) is not a number: null here.
export function statNum(v) {
  if (v !== null && typeof v === 'object') v = v.value;
  if (typeof v === 'bigint') v = Number(v);
  else if (typeof v === 'string') v = v.trim() === '' ? NaN : Number(v);
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
const STAT_GROUPS = ['cargo', 'combat', 'misc', 'movement'];
// "group.key" for every stat with a finite value somewhere (fleet totals or any ship), sorted. *Raw keys
// duplicate a converted sibling (recoveryFeeRaw = recoveryFeeAtlas in base units) and are skipped.
export function statUnion(fleetsRaw) {
  const keys = new Set();
  const take = (stats) => {
    if (!stats || typeof stats !== 'object') return;
    for (const g of STAT_GROUPS) {
      const grp = stats[g];
      if (!grp || typeof grp !== 'object') continue;
      for (const k of Object.keys(grp)) if (!k.endsWith('Raw') && statNum(grp[k]) !== null) keys.add(`${g}.${k}`);
    }
  };
  for (const f of fleetsRaw || []) {
    take(f?.stats);
    for (const sh of f?.ships || []) take(sh?.stats);
  }
  return [...keys].sort();
}
// One number per key (rounded to 6 decimals); a stat missing here = 0. Always keys.length entries.
export function statRow(stats, keys) {
  return keys.map((key) => {
    const i = key.indexOf('.'), grp = stats?.[key.slice(0, i)];
    const v = grp && typeof grp === 'object' && Object.hasOwn(grp, key.slice(i + 1)) ? statNum(grp[key.slice(i + 1)]) : null;
    return v === null ? 0 : round(v, 6);
  });
}
// Ship config name (as in fleet.types) -> { sz, seq, st }. Null-prototype map: names come from the chain, so
// "__proto__" / "constructor" stay plain keys. Same name on two definitions: the higher definitionSequenceId wins.
export function shipDefsOf(fleetsRaw, keys) {
  const defs = Object.create(null);
  for (const f of fleetsRaw || []) {
    for (const sh of f?.ships || []) {
      if (typeof sh?.name !== 'string' || !sh.name) continue;
      const seq = statNum(sh.definitionSequenceId) ?? 0, cur = defs[sh.name];
      if (cur && cur.seq >= seq) continue;
      defs[sh.name] = { sz: typeof sh.sizeClass === 'string' ? sh.sizeClass : null, seq, st: statRow(sh.stats, keys) };
    }
  }
  return defs;
}
// Cargo hold items with a quantity, largest first: [{ n, q }]. A nameless item is "cargo#<id>".
export function holdOf(cargoHold) {
  const out = [];
  for (const it of cargoHold?.items || []) {
    const q = statNum(it?.amount);
    if (q === null || q <= 0) continue;
    out.push({ n: typeof it.name === 'string' && it.name ? it.name : `cargo#${it?.id}`, q });
  }
  return out.sort((a, b) => b.q - a.q);
}
// The per-fleet extras besides st: ap, fuel, ammo, hold always; stance/pend/rent only when present.
export function fleetExtras(f) {
  const x = { ap: statNum(f.ap) ?? 0, fuel: statNum(f.fuel?.amount) ?? 0, ammo: statNum(f.ammo?.amount) ?? 0, hold: holdOf(f.cargoHold) };
  if (typeof f.stance?.ammoUsage === 'string' && f.stance.ammoUsage) x.stance = f.stance.ammoUsage;
  const pend = statNum(f.pendingHp), rent = statNum(f.rentedCrew);
  if (pend !== null && pend > 0) x.pend = pend;
  if (rent !== null && rent > 0) x.rent = rent;
  return x;
}

export function slimFleet(f) {
  const s = f.state || {};
  const st = { kind: s.kind };
  if (s.kind === 'warp' || s.kind === 'subwarp') {
    st.departs = num(s.departsAtUnixSeconds); st.arrives = num(s.arrivesAtUnixSeconds);
    if (s.from) st.from = [round(s.from.x), round(s.from.y)];
    st.to = s.to ? [round(s.to.x), round(s.to.y)] : undefined;
  } else if (s.kind === 'mining') {
    st.asteroid = s.asteroid?.address;
    st.resources = (s.resources || []).map((r) => r.name);
  } else if (s.kind === 'docked') {
    st.system = s.system?.address;
  } else if (s.kind === 'respawn') {
    st.recovers = num(s.recoversAtUnixSeconds);
  }
  const shipNames = Object.create(null);   // keyed by chain text: a model named "constructor" or "__proto__" is a plain key
  for (const sh of f.ships || []) shipNames[sh.name] = (shipNames[sh.name] || 0) + num(sh.quantity ?? 1);
  // Flagship = the largest size class in the fleet (ties: the most numerous), drawn as the fleet's silhouette.
  const SIZE_RANK = { 'xx-small': 0, 'x-small': 1, small: 2, medium: 3, large: 4, capital: 5, commander: 6, titan: 7 };
  let flag = null;
  for (const sh of f.ships || []) {
    const r = Object.hasOwn(SIZE_RANK, sh.sizeClass) ? SIZE_RANK[sh.sizeClass] : -1, q = num(sh.quantity ?? 1);
    if (!flag || r > flag.r || (r === flag.r && q > flag.q)) flag = { r, q, name: sh.name, size: sh.sizeClass };
  }
  return {
    a: f.address,
    n: sanitizeName(f.name).name,   // player-typed: same control/bidi stripping as owner names
    o: f.ownerProfile?.address,
    fa: f.faction,
    npc: f.npcFactionId || 0,
    s: st,
    x: round(f.location?.x ?? 0), y: round(f.location?.y ?? 0),
    hp: num(f.hp), hpMax: num(f.stats?.combat?.hp), sp: num(f.sp), spMax: num(f.stats?.combat?.sp),
    ships: num(f.shipCounts?.total),
    size: Object.fromEntries(Object.entries(f.shipCounts || {}).filter(([k, v]) => k !== 'total' && num(v) > 0).map(([k, v]) => [k, num(v)])),
    types: shipNames,
    flag: flag ? flag.name : null, flagSize: flag ? flag.size : null,
    crew: num(f.crewCount),
    mineRate: round(f.stats?.cargo?.miningRate?.value ?? 0, 6),
    cargo: num(f.cargoHold?.storageCost), cargoCap: num(f.stats?.cargo?.cargoCapacity),
    lc: num(f.lastCombatUpdate),
    lu: num(f.lastUpdateAt),
    ...fleetExtras(f),
  };
}

// ==== chain version ("epoch") =========================================================================
// The game can be updated on chain: a new genesis (the test chain was reset) or a new deploy of the SAGE
// program. Either can wipe or re-create every account, so diffing the new chain against the saved state would
// mix two games (fake `gone` events, a vanish guard firing three passes running, old history beside new).
// epoch = { genesis, sage }: genesis = getGenesisHash; sage = the program's last deploy slot. SAGE is owned by
// the upgradeable BPF loader: its 36-byte account is a u32 tag (2 = Program) + the programdata address, and the
// programdata account holds the last deploy slot as u64 LE at bytes 4..12 (read 2026-11-20: tag 2, slot
// 59540350). Three calls; nothing else is read.
export const SAGE_PROGRAM = 'C4SAgeKLgb3pTLWhVr6NRwWyYFuTR7ZeSXFrzoLwfMzF'; // = atlas-kit SAGE_PROGRAM_ADDRESS (checked by the test)
export const UPGRADEABLE_LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111';
const b64Data = (d) => (Array.isArray(d) && typeof d[0] === 'string' ? Buffer.from(d[0], 'base64') : null);
// Throws when the genesis hash cannot be read. `sage` is null when the program account is not the
// upgradeable-loader shape, or its programdata cannot be read (null never forces a new epoch: see sameEpoch).
export async function readChainEpoch(rpc, signal) {
  const opt = signal ? { abortSignal: signal } : undefined;
  const genesis = await rpc.getGenesisHash().send(opt);
  if (typeof genesis !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(genesis)) throw new Error(`genesis hash unreadable: ${String(genesis).slice(0, 60)}`);
  let sage = null;
  try {
    const p = (await rpc.getAccountInfo(SAGE_PROGRAM, { encoding: 'base64' }).send(opt))?.value;
    const pb = p && p.owner === UPGRADEABLE_LOADER ? b64Data(p.data) : null;
    // tag u32 LE = 2, read byte by byte: the browser's Buffer stand-in (collect-src/buffer-shim.js) has no readUInt32LE
    if (pb && pb.length === 36 && pb[0] === 2 && pb[1] === 0 && pb[2] === 0 && pb[3] === 0) {
      const pd = getAddressDecoder().decode(pb.subarray(4, 36));
      const d = (await rpc.getAccountInfo(pd, { encoding: 'base64', dataSlice: { offset: 4, length: 8 } }).send(opt))?.value;
      const sb = d && d.owner === UPGRADEABLE_LOADER ? b64Data(d.data) : null;
      if (sb && sb.length === 8) { const slot = Number(sb.readBigUInt64LE(0)); if (Number.isSafeInteger(slot) && slot > 0) sage = slot; }
    }
  } catch (e) {
    if (signal?.aborted) throw e; // a timeout is the caller's failure, not "no program"
    sage = null;
  }
  return { genesis, sage };
}
// Same game version = same genesis AND (same SAGE deploy slot, or either side does not know it). Anything that
// is not a { genesis: string } is never "the same" - callers decide what a missing epoch means.
export function sameEpoch(a, b) {
  if (!a || !b || typeof a.genesis !== 'string' || typeof b.genesis !== 'string' || !a.genesis) return false;
  if (a.genesis !== b.genesis) return false;
  const known = (v) => v !== null && v !== undefined;
  return !known(a.sage) || !known(b.sage) || a.sage === b.sage;
}
// ---- one read per account per pass (2026-11-25) ---------------------------------------------------------------
// Measured on the live page: the kit readers each fetch the game account on their own (3.5 MB, about 815 KB gzipped),
// three times in one pass and once more for the crafting read: 2.4 MB of a 4.2 MB pass. shareTransport() wraps the
// RPC transport so that an identical getAccountInfo (same address, same options) is sent once and every later caller
// gets its own copy of that answer. Only getAccountInfo is shared: list reads and everything else go straight through.
// A pass starts with an empty share (collect() clears it), so a pass never sees an account older than itself; the
// crafting read, which runs when the Analytics tab opens, may reuse the pass's answer for SHARE_MS.
// A failed or error answer is never kept. Known cost: callers that share a read share its abort (the pass has one
// abort signal; a crafting read joined to a pass read fails if that pass is aborted, and can be asked again).
export const SHARE_MS = 10 * 60 * 1000;
const SHARED = new Map();
const canon = (v) => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? `${x}n`
  : x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((n) => [n, x[n]])) : x));
export function shareTransport(inner, cache = SHARED, now = Date.now, ttl = SHARE_MS) {
  return (req) => {
    const pl = req?.payload;
    if (!pl || pl.method !== 'getAccountInfo') return inner(req);
    const key = canon(pl.params);
    const hit = cache.get(key);
    if (hit && now() - hit.at < ttl) return hit.p.then((v) => ({ ...structuredClone(v), id: pl.id }));
    // inner runs NOW, in the caller's tick: the kit wires the abort signal when it runs, and an abort fired in the same
    // tick would be missed one microtask later. A synchronous throw still becomes a rejection.
    const e = { at: now(), p: new Promise((res) => res(inner(req))) };
    cache.set(key, e);
    const drop = () => { if (cache.get(key) === e) cache.delete(key); };
    e.p.then((v) => { if (!v || typeof v !== 'object' || 'error' in v || !('result' in v)) drop(); }, drop);
    return e.p;
  };
}
// ---- fleets the bindings cannot decode (2026-11-25) ----------------------------------------------------------------
// The kit's fleet discovery decodes every fleet account and is all-or-nothing: on 2026-11-25 the game put 115 of 1,124
// fleets into a ninth fleet state the bindings do not know ("Union variant out of range ... got 8"), and every pass
// failed. discoverReadable() asks again with each undecodable account left out; skipTransport() removes those accounts
// from the list answer and, while a discovery is being repeated (ctl.hold), answers the same list read from memory, so
// the chain is asked once. ctl = { skip: Set of addresses, hold: Map or null }. Past MAX_UNREAD the pass fails as before.
export const MAX_UNREAD = 400;
export function skipTransport(inner, ctl) {
  return async (req) => {
    const pl = req?.payload;
    if (!pl || pl.method !== 'getProgramAccounts' || (!ctl.hold && !ctl.skip.size)) return inner(req);
    let p;
    if (ctl.hold) {
      const hold = ctl.hold, key = canon(pl.params);
      p = hold.get(key);
      if (!p) {
        p = new Promise((res) => res(inner(req)));
        hold.set(key, p);
        p.then((v) => { if (!v || typeof v !== 'object' || 'error' in v || !('result' in v)) hold.delete(key); }, () => hold.delete(key));
      }
    } else p = inner(req);
    const v = await p;
    const list = v && typeof v === 'object' && (Array.isArray(v.result) ? v.result : v.result && Array.isArray(v.result.value) ? v.result.value : null);
    if (!list) return v;
    const keep = structuredClone(list.filter((a) => !ctl.skip.has(a?.pubkey)));
    return { ...v, id: pl.id, result: Array.isArray(v.result) ? keep : { ...v.result, value: keep } };
  };
}
export async function discoverReadable(discover, ctl, max = MAX_UNREAD) {
  ctl.hold = new Map();
  try {
    for (;;) {
      try { return await discover(); } catch (e) {
        if (e?.code !== 'ACCOUNT_DECODE_FAILED' || typeof e.address !== 'string' || !e.address || ctl.skip.has(e.address) || ctl.skip.size >= max) throw e;
        ctl.skip.add(e.address);
      }
    }
  } finally { ctl.hold = null; }
}
// Since @aephia/atlas-kit 0.8.0-next.18 an unknown fleet state no longer throws: the fleet comes back with
// state { kind: 'unrecognized', variant } (kit internal/c4/fleet.js). Such a fleet takes the same leave-out path as a
// refused account: its address joins ctl.skip, so it is counted in quality.unreadFleets, its saved entry moves to
// state.left (a side record no page reads) and no `gone` is written; refused + unrecognized together are capped by MAX_UNREAD (over it the pass fails, nothing
// written). Returns the fleets that stay; decodeSanity judges only those.
export function leaveOutUnrecognized(fleetsRaw, ctl, max = MAX_UNREAD) {
  const keep = [], out = [];
  for (const f of fleetsRaw) {
    if (f?.state?.kind === 'unrecognized' && typeof f.address === 'string' && f.address) out.push(f);
    else keep.push(f);
  }
  if (!out.length) return fleetsRaw;
  const variants = [...new Set(out.map((f) => String(f.state.variant)))].sort();
  const fresh = new Set(out.map((f) => f.address).filter((a) => !ctl.skip.has(a)));
  if (ctl.skip.size + fresh.size > max) {
    throw Object.assign(new Error(`${out.length} fleets are in a state the kit does not know (variant ${variants.join(', ')}) and ${ctl.skip.size} accounts could not be decoded - more than ${max} to leave out; nothing written`), { code: 'FLEET_STATE_UNRECOGNIZED' });
  }
  for (const a of fresh) ctl.skip.add(a);
  log(`WARN ${out.length} fleets are in a state the kit does not know (variant ${variants.join(', ')}) - left out of this pass`);
  return keep;
}
// The pass's and the crafting read's RPC: the kit's default transport behind the share (and, for a pass, the skip list).
const sharedRpc = (ctl) => { const t = createDefaultRpcTransport({ url: RPC_URL }); return createSolanaRpcFromTransport(shareTransport(ctl ? skipTransport(t, ctl) : t)); };
// A plain RPC with NO sharing, for C4Collect.epoch() in the browser (main.js cannot import the kit itself) and the
// config snapshot: the chain-version probe must read the chain every time, never an answer kept from a minute ago.
export const openRpc = () => createSolanaRpcFromTransport(createDefaultRpcTransport({ url: RPC_URL }));
// ---- Crafting jobs per recipe (2026-11-23) ------------------------------------------------------------------------
// Every Recipe account stores how many Crafting Processes were STARTED from it (one use per start, whatever the
// quantity crafted; a cancelled process gives its use back). That is a lifetime count of JOBS, not of units made:
// jobs x ingredient quantity is only the least that can have been consumed. Read on demand (the Analytics tab), not in
// the hourly pass. craftingDoc is pure; readCrafting is the one chain read.
export const CRAFT_NAME_MAX = 80;
export function craftingDoc(recipes, nowSec) {
  const int = (v) => { const n = typeof v === 'bigint' ? Number(v) : typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN; return Number.isSafeInteger(n) && n >= 0 ? n : null; };
  const name = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, CRAFT_NAME_MAX) : '');
  const items = (list) => (Array.isArray(list) ? list : []).map((i) => [name(i && i.name), int(i && i.quantityRaw)]).filter(([n, q]) => n && q !== null);
  const rows = (Array.isArray(recipes) ? recipes : []).filter((r) => r && typeof r === 'object');
  const used = [];
  for (const r of rows) {
    const u = int(r.usageCountRaw), n = name(r.name);
    if (!n || !u) continue;
    used.push({ n, u, i: items(r.ingredients), o: items(r.outputs) });
  }
  used.sort((a, b) => b.u - a.u || (a.n < b.n ? -1 : a.n > b.n ? 1 : 0));
  return { v: 1, generatedAt: nowSec, read: rows.length, used: used.length, jobs: used.reduce((t, r) => t + r.u, 0), recipes: used };
}
export async function readCrafting(deps = {}) {
  const ctx = (deps.createSageContext || createSageContext)({ cluster: 'zink-ptr', rpc: deps.rpc || sharedRpc() });
  if (deps.onCtx) deps.onCtx(ctx);
  try {
    const rows = await (deps.listRecipes || listRecipes)(ctx);
    if (!Array.isArray(rows) || !rows.length) throw new Error('no recipes were read');
    return craftingDoc(rows, deps.now ? deps.now() : Math.floor(Date.now() / 1000));
  } finally {
    try { await ctx?.dispose?.(); } catch { /* nothing to release */ }
  }
}
// ---- Scanning (2026-12-02) ----------------------------------------------------------------------------------------
// Since the 2026-12-01 game update the chain holds scanning in three kinds of account, read through the kit's public
// scanning module: a policy per scan pattern, a loot profile per region, a signal per fleet that has scanned. Read on
// demand (the Analytics tab, C4Collect.scanning), never by the hourly pass. scanDoc is pure; readScanning is the read.
// The odds are the kit's own arithmetic (deriveScanLootOdds), never a copy of it.
export const SCAN_MAX_FLEETS = 400;
export const SCAN_CONCURRENCY = 4;
export const SCAN_POLICY_IDS = [0, 1, 2, 3, 4, 5, 6, 7];
export const SCAN_ODDS_BASIS = 'all research unlocked, no exhaustion';
const SCAN_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
// A kit value made JSON-safe: bigint -> number when it is a safe integer, else its decimal string; nested values too.
export function scanJson(v) {
  if (typeof v === 'bigint') { const n = Number(v); return Number.isSafeInteger(n) ? n : v.toString(); }
  if (Array.isArray(v)) return v.map(scanJson);
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) if (typeof x !== 'function' && x !== undefined) o[k] = scanJson(x); return o; }
  return typeof v === 'function' ? undefined : v;
}
const scanCargo = (c) => ({ id: scanJson(c?.id ?? null), name: typeof c?.name === 'string' ? c.name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, CRAFT_NAME_MAX) : '' });
const pick = (o, keys) => { const r = {}; for (const k of keys) r[k] = scanJson(o?.[k] ?? null); return r; };
const POLICY_KEYS = ['patternId', 'strategy', 'contactChanceBasisPoints', 'maximumRarity', 'valueBudgetRaw', 'requiredResearchTagIds', 'signalLifetimeSeconds',
  'noContactXpRaw', 'recoveryXpRaw', 'exhaustionPerRecoveryBasisPoints', 'maximumExhaustionBasisPoints', 'exhaustionDecaySeconds', 'allowedFocusCategories',
  'targetRadius', 'status', 'revision'];
export function scanPatternRow(p) {
  return { id: scanJson(p.id), name: scanCargo({ name: p.name }).name, status: p.status ?? null, cooldownMultiplier: scanJson(p.cooldownMultiplier ?? null),
    costs: (Array.isArray(p.costs) ? p.costs : []).map((c) => ({ cargo: scanCargo(c?.cargo), multiplier: scanJson(c?.multiplier ?? null) })) };
}
export const scanPolicyRow = (p) => pick(p, POLICY_KEYS);
export function scanProfileRow(l) {
  return { regionId: scanJson(l.regionId), status: l.status ?? null, revision: scanJson(l.revision ?? null), riskValueMultiplierBasisPoints: scanJson(l.riskValueMultiplierBasisPoints ?? null),
    loot: (Array.isArray(l.loot) ? l.loot : []).map((r) => ({ cargo: scanCargo(r?.cargo), ...pick(r, ['rarity', 'category', 'valueUnits', 'baseQuantityRaw', 'rollWeight', 'supportedPatternIds', 'requiredResearchTagIds']) })) };
}
export function scanSignalRow(s, fleet) {
  const a = s.attempt, c = s.contact, n = s.noContact, r = s.receipt, h = s.recoveryHistory;
  return {
    fleet: s.fleet?.address ?? fleet, owner: s.ownerProfile?.address ?? null, sequence: scanJson(s.sequence ?? null), status: s.status ?? null,
    cooldownEndsAt: scanJson(s.cooldownEndsAtUnixSeconds ?? null),
    recoveryHistory: h ? { lastRegionId: scanJson(h.lastRegionId ?? null), consecutiveRecoveries: scanJson(h.consecutiveRecoveries ?? null), lastRecoveryAt: scanJson(h.lastRecoveryAtUnixSeconds ?? null) } : null,
    attempt: a ? { patternId: scanJson(a.patternId ?? null), regionId: scanJson(a.regionId ?? null), focus: a.focus ?? null,
      effectiveScanPower: scanJson(a.effectiveScanPower && typeof a.effectiveScanPower === 'object' ? a.effectiveScanPower.value : a.effectiveScanPower ?? null),
      contactChanceBasisPoints: scanJson(a.contactChanceBasisPoints ?? null), exhaustionBasisPoints: scanJson(a.exhaustionBasisPoints ?? null),
      eligibleRows: Array.isArray(a.eligibleLootRowIndexes) ? a.eligibleLootRowIndexes.length : null, detectedAt: scanJson(a.detectedAtUnixSeconds ?? null) } : null,
    contact: c ? { cargo: scanCargo(c.cargo), rarity: c.rarity ?? null, category: c.category ?? null, baseQuantity: scanJson(c.baseQuantityRaw ?? null),
      nominalQuantity: scanJson(c.nominalQuantityRaw ?? null), expiresAt: scanJson(c.expiresAtUnixSeconds ?? null) } : null,
    noContact: n ? { xpAwarded: scanJson(n.xpAwardedRaw ?? null), resolvedAt: scanJson(n.resolvedAtUnixSeconds ?? null) } : null,
    receipt: r ? { cargo: scanCargo(r.cargo), rarity: r.rarity ?? null, category: r.category ?? null, nominalQuantity: scanJson(r.nominalQuantityRaw ?? null),
      acceptedQuantity: scanJson(r.acceptedQuantityRaw ?? null), clippedQuantity: scanJson(r.clippedQuantityRaw ?? null),
      xpAwarded: scanJson(r.xpAwardedRaw ?? null), resolvedAt: scanJson(r.resolvedAtUnixSeconds ?? null) } : null,
  };
}
// Every research tag any policy or loot row asks for: the odds are drawn as if all of them were unlocked.
export function scanResearchTags(policies, profiles) {
  const t = new Set();
  for (const p of policies) for (const x of p.requiredResearchTagIds || []) t.add(x);
  for (const l of profiles) for (const r of l.loot || []) for (const x of r.requiredResearchTagIds || []) t.add(x);
  return [...t].filter((x) => Number.isSafeInteger(x) && x >= 0 && x <= 65535).sort((a, b) => a - b);
}
export function scanOddsRows(policies, profiles, derive, notes) {
  const unlocked = scanResearchTags(policies, profiles);
  const out = [];
  let invalid = 0;
  for (const p of policies) {
    if (p.status !== 'active') continue;
    for (const l of profiles) {
      let o;
      try { o = derive(p, l, { unlockedResearchTagIds: unlocked, requiredRegionResearchTagIds: [], exhaustionBasisPoints: 0 }); }
      catch { invalid++; out.push({ patternId: p.patternId, regionId: l.regionId, status: 'unavailable', reasons: ['invalid-input'], basis: SCAN_ODDS_BASIS, contactProbability: null, resources: [] }); continue; }
      if (o.status !== 'available') { out.push({ patternId: p.patternId, regionId: l.regionId, status: o.status, reasons: [...(o.reasons || [])], basis: SCAN_ODDS_BASIS, contactProbability: null, resources: [] }); continue; }
      out.push({ patternId: p.patternId, regionId: l.regionId, status: 'available', basis: SCAN_ODDS_BASIS, contactProbability: o.contactProbability,
        eligibleRows: o.eligibleRows.map((e) => e.rowIndex),
        resources: o.resources.map((s) => ({ cargo: scanCargo(s.cargo), weight: scanJson(s.weight), conditionalProbability: s.conditionalProbability, perScanProbability: s.perScanProbability })) });
    }
  }
  if (invalid) notes.push(`${invalid} pattern x region odds could not be derived (the kit refused the input)`);
  return out;
}
// Bounded concurrency in order; a failed item is undefined + counted, never thrown. Stops taking new items once
// `stopped()` is true (the read timed out).
async function scanPool(items, n, fn, stopped) {
  const out = new Array(items.length);
  let i = 0, failed = 0;
  await Promise.all(Array.from({ length: Math.max(0, Math.min(n, items.length)) }, async () => {
    while (i < items.length && !stopped()) {
      const k = i++;
      try { out[k] = await fn(items[k], k); } catch { failed++; out[k] = undefined; }
    }
  }));
  return { out, failed };
}
// opts (from the page): { fleets: [addresses, priority order], maxFleets, regions: [ids], concurrency, onProgress(done, total, what) }
// deps (tests and main.js only): kit functions, rpc, now, onCtx, signal.
export async function readScanning(opts = {}, deps = {}) {
  const t0 = Date.now();
  const K = { createSageContext, getScanPatterns, maybeGetScanPatternPolicy, maybeGetScanLootProfile, maybeGetScanSignalForFleet, deriveScanLootOdds, getStarSystems, ...deps.kit };
  const notes = [];
  const maxFleets = Number.isSafeInteger(opts.maxFleets) && opts.maxFleets > 0 ? opts.maxFleets : SCAN_MAX_FLEETS;
  const conc = Number.isSafeInteger(opts.concurrency) && opts.concurrency > 0 ? Math.min(opts.concurrency, 16) : SCAN_CONCURRENCY;
  const asked = [];
  const seen = new Set();
  let badFleet = 0;
  for (const f of Array.isArray(opts.fleets) ? opts.fleets : []) {
    if (typeof f !== 'string' || !SCAN_ADDRESS.test(f)) { badFleet++; continue; }
    if (!seen.has(f)) { seen.add(f); asked.push(f); }
  }
  if (badFleet) notes.push(`${badFleet} fleet entries were not addresses and were skipped`);
  const fleets = asked.slice(0, maxFleets);
  const stopped = () => !!deps.signal?.aborted;
  const ctx = K.createSageContext({ cluster: 'zink-ptr', rpc: deps.rpc || sharedRpc() });
  if (deps.onCtx) deps.onCtx(ctx);
  try {
    let regions;
    if (Array.isArray(opts.regions)) regions = [...new Set(opts.regions.filter((r) => Number.isSafeInteger(r) && r >= 0 && r <= 65535))].sort((a, b) => a - b);
    else regions = [...new Set((await K.getStarSystems(ctx)).map((s) => s?.regionId).filter((r) => Number.isSafeInteger(r) && r >= 0 && r <= 65535))].sort((a, b) => a - b);
    const total = 1 + SCAN_POLICY_IDS.length + regions.length + fleets.length;
    let done = 0;
    const progress = (what) => { done++; if (typeof opts.onProgress === 'function') { try { opts.onProgress(done, total, what); } catch { /* the page's problem */ } } };
    let patternsRaw = [];
    try { patternsRaw = await K.getScanPatterns(ctx); } catch { notes.push('the scan patterns could not be read'); }
    progress('patterns');
    const pol = await scanPool(SCAN_POLICY_IDS, conc, async (id) => { try { return await K.maybeGetScanPatternPolicy(ctx, id); } finally { progress('policies'); } }, stopped);
    const prof = await scanPool(regions, conc, async (r) => { try { return await K.maybeGetScanLootProfile(ctx, r); } finally { progress('profiles'); } }, stopped);
    const sig = await scanPool(fleets, conc, async (f) => { try { return await K.maybeGetScanSignalForFleet(ctx, f); } finally { progress('signals'); } }, stopped);
    if (stopped()) throw new Error('the scanning read was stopped');
    const policies = pol.out.filter(Boolean);
    const profiles = prof.out.filter(Boolean);
    if (!policies.length) throw new Error('no scan pattern policies were read');
    if (!profiles.length) throw new Error('no scan loot profiles were read');
    if (pol.failed) notes.push(`${pol.failed} policy reads failed`);
    if (prof.failed) notes.push(`${prof.failed} loot profile reads failed`);
    if (regions.length - prof.failed - profiles.length > 0) notes.push(`${regions.length - prof.failed - profiles.length} regions have no loot profile`);
    if (deps.onRaw) deps.onRaw({ patterns: patternsRaw, policies, profiles, signals: sig.out.filter(Boolean) }); // the probe's --raw dump
    const signals = [];
    sig.out.forEach((s, k) => { if (s) signals.push(scanSignalRow(s, fleets[k])); });
    return {
      v: 1, readAt: deps.now ? deps.now() : Math.floor(Date.now() / 1000),
      patterns: (Array.isArray(patternsRaw) ? patternsRaw : []).map(scanPatternRow).sort((a, b) => a.id - b.id),
      policies: policies.map(scanPolicyRow),
      profiles: profiles.map(scanProfileRow),
      odds: scanOddsRows(policies, profiles, K.deriveScanLootOdds, notes),
      signals,
      quality: { fleetsAsked: fleets.length, fleetsRead: fleets.length - sig.failed, withSignal: signals.length, failed: sig.failed, policiesFailed: pol.failed, profilesFailed: prof.failed,
        capped: asked.length > fleets.length, regionsAsked: regions.length, profilesRead: profiles.length, patternsRead: Array.isArray(patternsRaw) ? patternsRaw.length : 0,
        tookMs: Date.now() - t0, notes },
    };
  } finally {
    try { await ctx?.dispose?.(); } catch { /* nothing to release */ }
  }
}
// Decode sanity: a changed account layout can decode to nonsense instead of throwing. Refuse such a pass before
// anything is written. Measured on the 2026-11-20 chain: see the hand-in of task #15 (systems and fleets 100 %).
export const SANE_SHARE = 0.95;
export const FLEET_KINDS = new Set(['idle', 'docked', 'mining', 'warp', 'subwarp', 'claimStakeTransfer', 'destroyed', 'respawn']);
export function decodeSanity(systemsRaw, fleetsRaw) {
  const sysOk = systemsRaw.filter((s) => Number.isFinite(s?.coordinates?.x) && Number.isFinite(s?.coordinates?.y)
    && typeof s?.name === 'string' && s.name.trim() !== '').length;
  const fleetOk = fleetsRaw.filter((f) => FLEET_KINDS.has(f?.state?.kind)).length;
  const r = { systems: systemsRaw.length, systemsOk: sysOk, fleets: fleetsRaw.length, fleetsOk: fleetOk, problem: null };
  if (!systemsRaw.length) r.problem = 'no star system was read';
  else if (sysOk < systemsRaw.length * SANE_SHARE) r.problem = `only ${sysOk} of ${systemsRaw.length} star systems have a position and a name`;
  else if (fleetsRaw.length && fleetOk < fleetsRaw.length * SANE_SHARE) r.problem = `only ${fleetOk} of ${fleetsRaw.length} fleets are in a state this collector knows`;
  return r;
}
const NOTE_NEW_EPOCH = 'The game was updated on chain. History and events start again from this read.';
const NOTE_EPOCH_UNREAD = 'Could not check whether the game was updated on chain; this read is compared with the saved one as usual.';
const NOTE_EMPTY_GALAXY = 'No fleets were read. This is the first read of this game version, so the galaxy is shown without fleets.';
const NOTE_EMPTY_AGAIN = 'No fleets were read, and the previous read of this game version had none either, so the galaxy is shown without fleets.';
const freshDb = () => ({ v: 1, state: { runAt: 0, cumAt: 0, fleets: {}, starbases: {}, asteroidCum: {} }, history: [], events: [], owners: {} });

// `pass` is shared with main(): on timeout main sets pass.aborted and disposes pass.ctx, which aborts the
// kit's in-flight reads; a pass that still reaches the commit point checks the flag and writes nothing.
// `deps` exists for Test/c4-collector-check.js: it swaps the enrichment readers to prove a failing one
// degrades instead of failing the pass.
export async function collect(pass, deps = {}) {
  const readIdent = deps.readIdentities || readIdentities;
  const readPrices = deps.refreshPrices || refreshPrices;
  const readEpoch = deps.readEpoch || readChainEpoch;
  // A fake chain (deps.chain, offline tests) never reaches the real governance accounts: no reader given = not read.
  const readGov = deps.readGovernance || (deps.chain ? null : readGovernance);
  const govLimit = deps.govLimitMs || GOV_LIMIT_MS; // tests inject a short limit
  // deps.chain swaps the kit readers (offline tests only); the real pass always uses the kit.
  const K = { createSageContext, discoverFleetAddresses, getFleets, getStarSystems, getAllClaimStakes, getFleetMiningState,
    getCharacterForProfile, getResearchCatalog, listClaimStakeDefinitions, listClaimStakeBuildingDefinitions, getAllCelestialBodies, listCargoDefinitions, ...(deps.chain || {}) };
  // A fake chain (offline tests) never reaches the real catalogue: no reader given = not read.
  const readResearch = deps.chain && !deps.chain.getResearchCatalog ? null : K.getResearchCatalog;
  const t0 = Date.now();
  // Taken from the pass START, before the reads: a chain event landing during this pass's reads then
  // falls in the NEXT history window instead of slipping between two windows.
  const nowSec = Math.floor(t0 / 1000);
  mkdirSync(OUT, { recursive: true });
  const unlock = takeLock();
  let ctx;
  try {
    let db = loadDb(); // a corrupt file aborts here, before any network read
    SHARED.clear(); // a pass shares account reads only with itself
    const unread = { skip: new Set(), hold: null }; // fleets whose account the bindings cannot decode
    pass.unread = unread.skip; // (offline tests: a fake discovery reads this set)
    const rpc = sharedRpc(unread);
    pass.abort ??= new AbortController();
    ctx = K.createSageContext({ cluster: 'zink-ptr', rpc });
    pass.ctx = ctx;
    // ---- chain version: a new one starts a fresh cursor BEFORE anything is diffed ----------------
    // Read failed: go on as before, keep the stored epoch, say so. No stored epoch (data saved before this
    // check existed): adopt the one read, no reset. Stored differs from read: NEW EPOCH - empty state,
    // history, events, owner series and identity cache, so the pass runs with first-run semantics.
    const epochNotes = [];
    let epochRead = null;
    try { epochRead = await readEpoch(rpc, pass.abort.signal); } catch (e) {
      epochNotes.push(NOTE_EPOCH_UNREAD);
      log('WARN chain version read failed - comparing with the saved state as usual', e.code || '', String(e.message).slice(0, 120));
    }
    const stored = db.state.epoch && typeof db.state.epoch.genesis === 'string' ? db.state.epoch : null;
    let epoch = stored, epochChanged = false;
    if (epochRead) {
      if (!stored) epoch = { genesis: epochRead.genesis, sage: epochRead.sage ?? null, since: nowSec };
      else if (sameEpoch(stored, epochRead)) epoch = { genesis: stored.genesis, sage: stored.sage ?? epochRead.sage ?? null, since: stored.since ?? nowSec };
      else {
        epochChanged = true;
        epoch = { genesis: epochRead.genesis, sage: epochRead.sage ?? null, since: nowSec };
        db = freshDb();
        epochNotes.push(NOTE_NEW_EPOCH);
        log(`NEW CHAIN VERSION: genesis ${stored.genesis} -> ${epochRead.genesis}, SAGE deploy slot ${stored.sage} -> ${epochRead.sage} - fresh cursor, history and events start again`);
      }
    }
    // ---- reads -------------------------------------------------------------------------------
    // getFleets is all-or-nothing: a fleet closed between discovery and read throws. Re-discover once.
    let addrs = await discoverReadable(() => K.discoverFleetAddresses(ctx), unread);
    let fleetsRaw;
    try { fleetsRaw = await K.getFleets(ctx, addrs); } catch (e) {
      if (e.code !== 'ACCOUNT_NOT_FOUND') throw e;
      log('WARN a fleet vanished between discovery and read - re-discovering once');
      addrs = await discoverReadable(() => K.discoverFleetAddresses(ctx), unread);
      fleetsRaw = await K.getFleets(ctx, addrs, { refresh: true });
    }
    log('fleets discovered', addrs.length, 'read', fleetsRaw.length);
    if (unread.skip.size) log(`WARN ${unread.skip.size} fleet accounts could not be decoded (a state the bindings do not know) - left out of this pass`);
    fleetsRaw = leaveOutUnrecognized(fleetsRaw, unread);
    const systemsRaw = await K.getStarSystems(ctx);
    // Guard: an empty read must never overwrite a good snapshot (LESSONS #14). The exceptions, all needing star
    // systems read: a first run, a new chain version, or a stored snapshot that itself has no fleets (an empty
    // galaxy written before) - in each there is no fleet of THIS game to protect.
    if (!fleetsRaw.length) {
      const firstOfVersion = epochChanged || !db.state.runAt;
      const nothingToProtect = firstOfVersion || !Object.keys(db.state.fleets || {}).length;
      if (!(nothingToProtect && systemsRaw.length)) throw new Error('zero fleets read - refusing to write');
      epochNotes.push(firstOfVersion ? NOTE_EMPTY_GALAXY : NOTE_EMPTY_AGAIN);
      log('WARN zero fleets with', systemsRaw.length, 'systems and no saved fleets of this game version - writing the empty galaxy');
    }
    // Decode sanity: a changed account layout must throw here, not be written as a galaxy of nonsense.
    const sanity = decodeSanity(systemsRaw, fleetsRaw);
    log(`decode sanity: systems ${sanity.systemsOk}/${sanity.systems} named + placed, fleets ${sanity.fleetsOk}/${sanity.fleets} in a known state`);
    if (sanity.problem) throw new Error(`decode sanity failed: ${sanity.problem} - the account layout may have changed; nothing written`);

    // the same rule for claim stakes: an undecodable stake account is left out, not fatal
    const unreadFleetN = unread.skip.size;
    const stakesRaw = await discoverReadable(() => K.getAllClaimStakes(ctx), unread);
    const unreadStakeN = unread.skip.size - unreadFleetN;
    if (unreadStakeN) log(`WARN ${unreadStakeN} claim stake accounts could not be decoded - left out of this pass`);
    const fleets = fleetsRaw.map(slimFleet);
    // stats as arrays aligned to one key list (size: latest.json is kept in the visitor's IndexedDB)
    const statKeys = statUnion(fleetsRaw);
    fleets.forEach((f, i) => { f.st = statRow(fleetsRaw[i].stats, statKeys); });
    const shipDefs = shipDefsOf(fleetsRaw, statKeys);

    const miningFleets = fleets.filter((f) => f.s.kind === 'mining');
    const { out: miningStates, failed: mineFailed } = await pool(miningFleets, CONCURRENCY, (f) => K.getFleetMiningState(ctx, f.a));

    const ownerIds = [...new Set(fleets.filter((f) => !f.npc && f.o).map((f) => f.o))];
    const { out: chars, failed: charFailed } = await pool(ownerIds, CONCURRENCY, (p) => K.getCharacterForProfile(ctx, p));
    log('mining states', miningStates.filter(Boolean).length, '/', miningFleets.length, 'failed', mineFailed,
      '| characters', chars.filter(Boolean).length, '/', ownerIds.length, 'failed', charFailed,
      '| systems', systemsRaw.length, '| stakes', stakesRaw.length);
    // A partial pass would write too-low totals as truth (a fake galaxy-wide dip). Record the read
    // quality in every output, and above the threshold keep it out of the time series.
    const quality = {
      mineFailed, mineTotal: miningFleets.length, charFailed, charTotal: ownerIds.length,
      partial: mineFailed > miningFleets.length * MAX_FAIL_SHARE || charFailed > ownerIds.length * MAX_FAIL_SHARE,
    };
    // Fleets left out because their account could not be decoded: the page says so; counts are that much lower.
    if (unreadFleetN) quality.unreadFleets = unreadFleetN;
    if (unreadStakeN) quality.unreadStakes = unreadStakeN;
    if (quality.partial) log(`WARN PARTIAL pass (mining ${mineFailed}/${miningFleets.length}, characters ${charFailed}/${ownerIds.length} failed) - latest.json is marked partial and no history/owner points are added`);
    // nowSec: taken at the pass start (top of collect), before the epoch read and every other read

    // ---- systems + body -> system map -------------------------------------------------------
    const bodyToSystem = {};
    const systems = systemsRaw.map((s) => {
      for (const b of s.celestialBodyAddresses || []) bodyToSystem[b] = s.address;
      const sb = s.starbase;
      // Gate links (map decoration only - a malformed list yields [] and never fails a pass):
      // id = chain systemId, to = de-duplicated sorted integer systemIds of the connections.
      // Only a number or bigint counts as an id: Number('') and Number([]) are 0, which is a real system.
      const gateId = (v) => { const n = typeof v === 'number' || typeof v === 'bigint' ? Number(v) : NaN; return Number.isSafeInteger(n) && n >= 0 ? n : null; };
      const sysId = gateId(s.systemId);
      const toSet = new Set();
      if (Array.isArray(s.connections)) {
        for (const c of s.connections) {
          const t = gateId(c?.systemId);
          if (t !== null && t !== sysId) toSet.add(t);
        }
      }
      const to = [...toSet].sort((p, q) => p - q);
      return {
        id: sysId, to,
        a: s.address, n: s.name, r: s.regionId, x: round(s.coordinates.x), y: round(s.coordinates.y),
        f: sb?.owner ?? null, lvl: sb ? Number(String(sb.level).replace(/\D/g, '') || 0) : 0,
        hp: num(sb?.hp), sp: num(sb?.sp), lc: num(sb?.lastCombatUpdateUnixSeconds),
        built: num(sb?.builtDestroyedAtUnixSeconds),
        links: to.length,
      };
    });
    const sysByAddr = Object.fromEntries(systems.map((s) => [s.a, s]));

    // ---- mining: per-fleet live rates, per-asteroid cumulative ---------------------------------
    const asteroids = {};
    const fleetMine = {};
    miningFleets.forEach((f, i) => {
      const m = miningStates[i];
      if (!m) return;
      const out = m.outputs.map((o) => ({ r: resName(o), ups: round(num(o.unitsPerSecond), 6) }));
      fleetMine[f.a] = {
        // ups = what the fleet actually yields (sum of outputs, richness applied) - the same unit as
        // galaxyUps/resUps, so owner and faction totals add up to the galaxy. baseUps = the fleet's stat.
        ups: round(out.reduce((s, o) => s + o.ups, 0), 6),
        baseUps: round(num(m.miningRate?.unitsPerSecond), 6),
        out,
        since: num(m.lastUpdatedAtUnixSeconds),
      };
      const ast = m.asteroid?.address;
      if (!ast) return;
      const sys = sysByAddr[bodyToSystem[ast]];
      const A = (asteroids[ast] ??= { a: ast, sys: sys?.a ?? null, sysName: sys?.n ?? null, x: sys?.x ?? f.x, y: sys?.y ?? f.y, fleets: 0, ups: 0, res: {} });
      A.fleets += 1;
      for (const o of m.outputs) {
        const r = resName(o);
        const R = (A.res[r] ??= { cum: 0, miners: 0, ups: 0, rich: 0 });
        // asteroid-level counter shared by every fleet on it; reads land at slightly different times
        R.cum = Math.max(R.cum, num(o.amountMinedUnitsRaw));
        R.miners = num(o.activeMinerCountRaw);
        R.rich = round(num(o.richness?.value), 4);
        R.ups = round(R.ups + num(o.unitsPerSecond), 6);
        A.ups = round(A.ups + num(o.unitsPerSecond), 6);
      }
    });
    for (const f of fleets) if (fleetMine[f.a]) f.mine = fleetMine[f.a];

    // ---- owners --------------------------------------------------------------------------------
    const owners = {};
    ownerIds.forEach((p, i) => {
      const c = chars[i];
      const mine = fleets.filter((f) => f.o === p);
      const facCount = {};
      for (const f of mine) facCount[f.fa] = (facCount[f.fa] || 0) + 1;
      owners[p] = {
        p,
        fa: Object.entries(facCount).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'unaligned',
        fleets: mine.length,
        ships: mine.reduce((s, f) => s + f.ships, 0),
        mining: mine.filter((f) => f.s.kind === 'mining').length,
        ups: round(mine.reduce((s, f) => s + (f.mine?.ups || 0), 0), 6),
        destroyed: mine.filter((f) => f.s.kind === 'destroyed').length,
        atlas: c ? round(num(c.atlas), 4) : null,
        rank: c ? num(c.xp?.councilRank?.level) : null,
        // points spent per track: a points count, or absent when the character was not read or the value is not one
        rankSp: c ? pointsOf(c.xp?.councilRank?.spent) ?? undefined : undefined,
        rankEarned: c ? pointsOf(c.xp?.councilRank?.earned) ?? undefined : undefined, // council points earned (the kit: available = earned - spent)
        xp: c ? Object.fromEntries(['pilot', 'dataRunner', 'mining', 'building', 'crafting', 'combat']
          .map((k) => { const sp = pointsOf(c.xp?.[k]?.spent); return [k, sp === null ? { xp: num(c.xp?.[k]?.earned), lvl: num(c.xp?.[k]?.level) } : { xp: num(c.xp?.[k]?.earned), lvl: num(c.xp?.[k]?.level), sp }]; })) : null,
        stakes: c ? num(c.counts?.claimStakes) : 0,
        habs: c ? num(c.counts?.craftingHabs) : 0,
        lastCombat: Math.max(0, ...mine.map((f) => f.lc)),
        nodes: c ? nodeIds(c.modifiers?.unlockedNodes) : null, // unlocked research node ids; null = character not read
      };
    });

    // ---- owner identity (names, wallet) - enrichment, degrades to the last known values ------------
    // A failed or suspect read keeps each owner's previous value with the time it was read (nameAt /
    // walletAt) and adds a quality note. It never touches quality.partial.
    quality.notes = [...epochNotes];
    const prevIdent = db.state.ident || {};
    let ident;
    try { ident = await readIdent(rpc, ownerIds, pass.abort.signal); } catch (e) { ident = { names: null, wallets: null, notes: [`identity read failed: ${String(e.message).slice(0, 120)}`], calls: 0, ms: 0 }; }
    quality.notes.push(...ident.notes);
    const prevNamed = Object.values(prevIdent).filter((v) => v.n).length;
    if (ident.names && prevNamed >= 20 && ident.names.size < prevNamed * 0.5) {
      quality.notes.push(`names read suspect: ${ident.names.size} names vs ${prevNamed} named owners last pass - keeping previous names`);
      ident.names = null;
    }
    quality.namesFailed = !ident.names || undefined;
    quality.walletsFailed = !ident.wallets || undefined;
    const nextIdent = {};
    for (const p of ownerIds) {
      const prev = prevIdent[p] || {};
      const e = { ...prev };
      if (ident.names) { const nm = ident.names.get(p); e.n = nm?.name ?? null; e.nt = nm?.trunc ? nm.len : undefined; e.na = nowSec; }
      if (ident.wallets) { const w = ident.wallets.get(p); e.w = w?.wallet ?? null; e.wy = w?.why ?? undefined; e.wa = nowSec; }
      nextIdent[p] = e;
      const o = owners[p];
      o.name = e.n ?? null; o.nameAt = e.na ?? null;
      if (e.nt) o.nameLen = e.nt; // the raw name was this many code points; `name` is cut at NAME_MAX
      o.wallet = e.w ?? null; o.walletAt = e.wa ?? null;
      if (e.wy) o.walletWhy = e.wy;
    }
    for (const [p, e] of Object.entries(prevIdent)) if (!nextIdent[p] && Math.max(e.na || 0, e.wa || 0) >= nowSec - IDENT_TTL_SEC) nextIdent[p] = e;

    // ---- holdings (z.ink) + mainnet reference value ------------------------------------------------
    const tPrices = Date.now();
    let pr;
    try { pr = await readPrices(pass, nowSec); } catch (e) { pr = { prices: readPricesCache(), fetched: false, notes: [`price refresh failed: ${String(e.message).slice(0, 120)}`], calls: 0 }; }
    quality.notes.push(...pr.notes);
    if (pr.notes.some((n) => n.startsWith('price refresh failed'))) quality.pricesFailed = true;
    const prices = pr.prices;
    const idx = priceIndex(prices);
    const holdings = rollupHoldings(fleetsRaw);
    const hullNames = new Set(), cargoNames = new Set();
    for (const p of ownerIds) {
      const o = owners[p];
      const h = holdings[p] || { hulls: {}, cargo: {} };
      for (const n of Object.keys(h.hulls)) hullNames.add(n);
      for (const n of Object.keys(h.cargo)) cargoNames.add(n);
      o.holdings = {
        atlas: o.atlas, fleets: o.fleets, ships: o.ships, hulls: h.hulls,
        cargo: Object.entries(h.cargo).map(([name, units]) => ({ name, units })).sort((a, b) => b.units - a.units),
      };
      const rv = prices ? refValue(h, idx, prices.fetchedAt) : null;
      if (rv) o.holdings.refValue = rv;
    }
    const ref = prices ? {
      pricesAt: prices.fetchedAt, source: prices.source, fetchedThisPass: pr.fetched,
      stale: nowSec - prices.fetchedAt > PRICES_STALE_SEC,
      // msrp: origination prices in USDC by item name (ships, claim stake tiers); px: resources, [bid, ask] in ATLAS;
      // atlasUsd: the ATLAS price in dollars. Each is absent when the price book does not hold it (books before 2026-11-25).
      ...refPrices(prices),
      match: {
        hulls: { matched: [...hullNames].filter((n) => matchHull(n, idx)).length, total: hullNames.size },
        cargo: { matched: [...cargoNames].filter((n) => matchCargo(n, idx)).length, total: cargoNames.size },
      },
    } : null;
    if (!quality.notes.length) delete quality.notes;
    log(`identity: names ${ident.names ? ident.names.size : 'FAILED'} wallets ${ident.wallets ? [...ident.wallets.values()].filter((w) => w.wallet).length : 'FAILED'}`,
      `(${ident.calls} calls, ${ident.ms} ms) | prices ${prices ? `${prices.items.length} items from ${prices.fetchedAt}` : 'none'} fetched=${pr.fetched}`,
      `(${pr.calls} mainnet calls, ${Date.now() - tPrices} ms)`,
      ref ? `| match hulls ${ref.match.hulls.matched}/${ref.match.hulls.total} cargo ${ref.match.cargo.matched}/${ref.match.cargo.total}` : '');

    // ---- claim stakes --------------------------------------------------------------------------
    // Definition id -> name and tier ("Claim Stake Tier 1", tier "one"). Optional: on failure stakes keep
    // only `def` (the raw id).
    let stakeDefs = {};
    try {
      stakeDefs = Object.fromEntries((await K.listClaimStakeDefinitions(ctx)).map((d) => [d.id, { name: d.name, tier: d.tier, slots: num(d.slots) }]));
    } catch (e) {
      quality.stakeDefsFailed = true; // the page shows "tier unknown (read failed)", not a blank
      log('WARN claim stake definitions read failed', e.code || '', String(e.message).slice(0, 120));
    }
    // Building definitions (ONE read per pass; only the ids the live stakes use are kept) and cargo names (ONE read per
    // pass, shared with the bodies block below). Both optional: a failure sets a quality flag, the stakes keep their
    // chain fields, and pw / cs / su are left out - never zeros that look like facts.
    const usedBuildingIds = new Set();
    for (const k of stakesRaw) for (const b of k.buildings || []) usedBuildingIds.add(num(b.buildingId));
    let buildingDefs = null;
    if (usedBuildingIds.size) {
      try {
        buildingDefs = {};
        for (const d of await K.listClaimStakeBuildingDefinitions(ctx)) {
          const id = num(d.id);
          if (!usedBuildingIds.has(id)) continue;
          const ex = d.resourceExtraction || [];
          // `out` / `use` do NOT come from here: a definition's rates are the maximum for every resource the hub type
          // could extract; the stake's own stored production (resources.netProduction) is the truth.
          buildingDefs[id] = { n: d.name == null ? `building #${id}` : String(d.name), k: buildingKind(d.name, ex.length > 0), power: num(d.power), cs: num(d.crewSlots), su: num(d.slots) };
        }
      } catch (e) {
        buildingDefs = null;
        quality.buildingDefsFailed = true; // the page shows the buildings by id and no power / production
        log('WARN claim stake building definitions read failed', e.code || '', String(e.message).slice(0, 120));
      }
    }
    let cargoDefs = null, cargoDefsErr = null;
    try { cargoDefs = await K.listCargoDefinitions(ctx); } catch (e) { cargoDefsErr = e; }
    const cargoName = Object.fromEntries((cargoDefs || []).map((c) => [c.id, c.name]));
    // ---- governance - enrichment: a failed or suspect read keeps the previous block of this chain version ----
    // db was replaced by a fresh one on a new chain version, so there db.state.gov is absent and the block is dropped.
    const tGov = Date.now();
    const storedGov = db.state.gov && typeof db.state.gov === 'object' ? db.state.gov : null;
    // A block of another shape (older build: no `v`, or the unverified atlasDecimals) is never re-served.
    const prevGov = storedGov && storedGov.v === GOV_SHAPE && !('atlasDecimals' in storedGov) ? storedGov : null;
    let gov = null, govNote = null;
    if (readGov) {
      // Its own limit, combined with the pass abort. The race also covers a reader that ignores the signal.
      const govCtl = new AbortController();
      const govTimer = setTimeout(() => govCtl.abort(new Error(`timed out after ${govLimit / 1000} s`)), govLimit);
      const govSig = AbortSignal.any([pass.abort.signal, govCtl.signal]);
      let stop = null;
      try {
        gov = await Promise.race([
          readGov(rpc, { signal: govSig, cargoNames: cargoName, program: ctx.programs?.sage, game: ctx.game, takenAt: nowSec }),
          new Promise((_, rej) => {
            stop = () => rej(govSig.reason instanceof Error ? govSig.reason : new Error('aborted'));
            if (govSig.aborted) stop(); else govSig.addEventListener('abort', stop, { once: true });
          }),
        ]);
        if (!gov || typeof gov !== 'object' || !gov.systems) throw new Error('reader returned no block');
        const n = Object.keys(gov.systems).length, prevN = Object.keys(prevGov?.systems || {}).length;
        if (!n && prevN) { gov = null; govNote = `governance read suspect: 0 systems vs ${prevN} last pass`; }
      } catch (e) {
        // the RPC URL may carry a key (paid endpoints) and this text reaches latest.json: redact before cutting
        gov = null; govNote = `governance read failed: ${String(e?.message ?? e).split(RPC_URL).join(RPC_LABEL).slice(0, 120)}`;
      } finally { clearTimeout(govTimer); if (stop) govSig.removeEventListener('abort', stop); }
    }
    if (govNote) {
      gov = prevGov;
      quality.govFailed = true;
      const dropped = storedGov && !prevGov ? ' (the stored block has an older shape and was dropped)' : '';
      (quality.notes ??= []).push(`${govNote}${gov ? ` - keeping governance read at ${gov.at}` : ` - no governance shown${dropped}`}`);
    }
    log(`governance: ${!readGov ? 'not read (fake chain)' : gov && !govNote ? `${Object.keys(gov.systems).length} systems` : govNote}`, `(${readGov ? GOV_CALLS : 0} calls, ${Date.now() - tGov} ms)`);
    // ---- research catalogue - enrichment: a failed read keeps the previous block (with its own `at`) and adds a note ----
    // It never touches quality.partial. No previous block (new chain version, or never read) = research null.
    const tRes = Date.now();
    const prevRes = db.state.research && typeof db.state.research === 'object' && Array.isArray(db.state.research.nodes) ? db.state.research : null;
    let research = null, resNote = null;
    if (readResearch) {
      try {
        const built = buildResearch(await readResearch(ctx), nowSec);
        if (!built) throw new Error('catalogue holds no node');
        research = built.research;
        if (built.unknown.length) (quality.notes ??= []).push(`research catalogue: unknown skill tree ${built.unknown.join(', ')} - those trees are left out of the node`);
        if (built.badCost) (quality.notes ??= []).push(`research catalogue: ${built.badCost} point cost(s) are not a points count - shown as 0`);
      } catch (e) {
        resNote = `research catalogue read failed: ${String(e?.message ?? e).split(RPC_URL).join(RPC_LABEL).slice(0, 120)}`;
      }
      if (resNote) {
        research = prevRes;
        (quality.notes ??= []).push(`${resNote} - ${research ? `keeping research read at ${research.at}` : 'no research shown'}`);
      }
    } else research = prevRes;
    log(`research: ${!readResearch ? 'not read (fake chain)' : resNote ?? `${research.nodes.length} nodes`}`, `(${Date.now() - tRes} ms)`);
    const TIER_NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
    const stakes = stakesRaw.map((k) => {
      const def = stakeDefs[k.claimStakeDefinitionId];
      const sys = sysByAddr[bodyToSystem[k.body?.address]];
      const row = {
        a: k.address, o: k.ownerProfile?.address, st: k.state?.kind, def: k.claimStakeDefinitionId,
        b: (k.buildings || []).reduce((s, b) => s + num(b.quantity), 0),
        sys: sys?.a ?? null, sysName: sys?.n ?? null, x: sys?.x ?? null, y: sys?.y ?? null,
        crew: num(k.neededCrew), body: k.body?.address ?? null,
        defName: def?.name ?? null, tier: def ? (TIER_NUM[def.tier] ?? def.tier) : null, slots: def?.slots ?? null,
      };
      // buildings: name + kind from the definitions; without them "building #id" / processor, and no sums
      let known = !quality.buildingDefsFailed;
      row.bl = (k.buildings || []).map((b) => {
        const id = num(b.buildingId), q = num(b.quantity), bd = buildingDefs?.[id];
        if (!bd) known = false;
        return { id, n: bd ? bd.n : `building #${id}`, q, k: bd ? bd.k : 'processor' };
      });
      if (known) {
        let gen = 0, use = 0, cs = 0, su = 0;
        for (const b of k.buildings || []) {
          const bd = buildingDefs[num(b.buildingId)], q = num(b.quantity);
          if (bd.power > 0) gen += bd.power * q; else use += -bd.power * q;
          cs += bd.cs * q; su += bd.su * q;
        }
        row.pw = { gen, use }; row.cs = cs; row.su = su;
      }
      // out / use: the stake's own stored net production, independent of the building definitions
      const net = k.resources?.netProduction;
      if (Array.isArray(net)) {
        const side = (sign) => net.map((e) => ({ r: cargoName[e.id] || (e.name ? String(e.name) : `cargo#${e.id}`), ps: round(sign * num(e.ratePerSecond), 9) }))
          .filter((o) => o.ps > 0).sort((p, q) => q.ps - p.ps || (p.r < q.r ? -1 : 1));
        row.out = side(1);
        row.use = side(-1);
      }
      const items = k.resources?.inventory?.items;
      if (Array.isArray(items)) {
        row.inv = items.map((i) => ({ r: String(i.name ?? `cargo#${i.id}`), q: num(i.quantityRaw) })).filter((i) => i.q > 0)
          .sort((p, q) => q.q - p.q || (p.r < q.r ? -1 : 1));
        row.fuel = row.inv.filter((i) => i.r === 'Fuel').reduce((s, i) => s + i.q, 0);
      }
      const cp = k.resources?.capacity;
      if (cp) row.cap = { used: num(cp.usedRaw), total: num(cp.totalRaw) };
      if (k.rentBalanceRaw !== undefined && k.rentBalanceRaw !== null) row.rent = { bal: num(k.rentBalanceRaw) / ATLAS_DECIMALS, at: num(k.lastRentAtUnixSeconds) };
      if (k.constructionRemainingSeconds !== undefined && k.constructionRemainingSeconds !== null) row.con = { rem: num(k.constructionRemainingSeconds), at: num(k.constructionProgressAtUnixSeconds) };
      return row;
    });
    for (const k of stakes) if (owners[k.o]) owners[k.o].stakesLive = (owners[k.o].stakesLive || 0) + 1;

    // ---- celestial bodies (planets + asteroids) for the system view --------------------------
    // Optional: a failed read keeps the previous bodies.json (bodies change rarely) and is recorded
    // in quality.bodiesFailed - it never fails the pass. The chain gives no position inside a system;
    // the scene lays bodies out on stylised orbits.
    let bodies = null;
    try {
      const bodiesRaw = await K.getAllCelestialBodies(ctx);
      if (cargoDefsErr) throw cargoDefsErr; // the cargo read (made above for the stakes too) failed: same outcome as before
      const stakesByBody = {};
      for (const k of stakes) if (k.body) (stakesByBody[k.body] ??= []).push(k.a);
      bodies = bodiesRaw.map((b) => {
        const d = b.details || {};
        const out = {
          a: b.address, id: b.id, n: b.name, k: b.kind, sys: b.system?.address ?? null,
          res: (d.resources || []).map((r) => {
            const e = { r: cargoName[r.cargoId] || `cargo#${r.cargoId}`, rich: round(num(r.richness?.value), 3) };
            if (num(r.amountMined)) e.mined = num(r.amountMined);
            if (num(r.miners)) e.miners = num(r.miners);
            return e;
          }),
        };
        if (b.kind === 'planet') {
          out.sub = d.subtype ?? null;
          out.claimed = (d.claimedPlots || []).filter((p) => (p.structures || []).length).length;
        }
        if (stakesByBody[b.address]) out.stakes = stakesByBody[b.address];
        return out;
      });
      log('bodies', bodies.length, '(planets', bodies.filter((b) => b.k === 'planet').length, ')');
    } catch (e) {
      quality.bodiesFailed = true;
      // Within one chain version the previous bodies.json is kept. On a new one it belongs to the OLD game, so it
      // is replaced by { bodies: null, failed: true } at the write below (the page then shows "could not be loaded").
      log(`WARN bodies read failed - ${epochChanged ? 'new chain version: the old bodies.json is replaced by an empty failed marker' : 'keeping the previous bodies.json'}`, e.code || '', String(e.message).slice(0, 160));
    }

    // ---- diff against the previous run -> events ----------------------------------------------
    // db.json is the single commit point: state cursor + history + events + owner series are written in
    // ONE atomic rename, so a crash can never leave a new history point beside an old cursor (which
    // double-counted minedDelta and duplicated events). The served history/events/owners files are
    // copies written after it; losing one of those costs nothing, the next pass rewrites it.
    const state = db.state;
    const firstRun = !state.runAt;
    const events = db.events;
    const newEvents = [];
    const LIVE = new Set(['idle', 'docked', 'mining', 'warp', 'subwarp', 'claimStakeTransfer']);
    // lastCombatUpdate moves for BOTH sides of a fight (verifier 2026-11-06: attacker and defender share the
    // exact second), so a combat event means "took part". `dmg` says whether hp or shields actually fell
    // since the previous run; `vs` lists the other fleets stamped with the same second (the likely opponents).
    const byLc = {};
    for (const f of fleets) if (f.lc > 0) (byLc[f.lc] ??= []).push(f);
    const seenNow = new Set();
    // prev = what the previous pass knew: the fleets it read, plus the side record of fleets it could not (see `left`)
    const prev = { ...(state.left && typeof state.left === 'object' && !Array.isArray(state.left) ? state.left : {}), ...state.fleets };
    for (const f of fleets) {
      seenNow.add(f.a);
      const p = prev[f.a];
      if (f.lc > 0 && (!p || f.lc > p.lc)) {
        newEvents.push({
          t: f.lc, k: 'combat', f: f.a, n: f.n, o: f.o, fa: f.fa, npc: f.npc, x: f.x, y: f.y,
          hp0: p ? p.hp : null, hp1: f.hp, sp0: p ? p.sp : null, sp1: f.sp, hpMax: f.hpMax,
          dmg: p ? (f.hp < p.hp || f.sp < p.sp) : null,
          vs: (byLc[f.lc] || []).filter((g) => g.a !== f.a).slice(0, 6).map((g) => ({ f: g.a, n: g.n, o: g.o, fa: g.fa, npc: g.npc })),
          dead: f.s.kind === 'destroyed', seed: firstRun || !p,
        });
      }
      // destroyed -> respawn can both happen inside one hour, so a live fleet now respawning was destroyed too
      if (p && LIVE.has(p.k) && (f.s.kind === 'destroyed' || f.s.kind === 'respawn')) {
        newEvents.push({ t: f.lc || nowSec, k: 'destroyed', f: f.a, n: f.n, o: f.o, fa: f.fa, npc: f.npc, x: f.x, y: f.y, ships: f.ships });
      }
      if (!firstRun && !p) newEvents.push({ t: nowSec, k: 'newFleet', f: f.a, n: f.n, o: f.o, fa: f.fa, npc: f.npc, x: f.x, y: f.y, ships: f.ships });
    }
    // A fleet account that closed between runs leaves no state at all (NPC fleets are closed on death).
    // `gone` records it with its last known values; `afterCombat` = it had been in combat recently.
    // Only fleets read in THIS pass are kept in state.fleets (owner rule 2026-12-05: C4 Live shows on-chain fleets
    // only). A fleet the read did not return goes to state.left = { address: its last known entry }, a side record
    // no output file and no page reads. It exists for two things the diff cannot do without a previous entry:
    //   - a fleet that comes back is compared with what it was (damage, `destroyed`), and is not a `newFleet`;
    //   - the 10 % guard below still sees a short read on its second and third pass.
    // Who is in `left`: a fleet on chain that could not be decoded (while it stays so), and a fleet missing in a
    // suspect pass (dropped with a `gone` on its 3rd miss). A few missing fleets get a `gone` at once and are not kept.
    const left = {};
    if (!firstRun) {
      // A fleet that is on chain but could not be decoded has not vanished: no `gone`, its last known entry waits in left.
      for (const a of unread.skip) if (prev[a] && !seenNow.has(a)) left[a] = prev[a];
      const vanished = Object.entries(prev).filter(([a]) => !seenNow.has(a) && !unread.skip.has(a));
      const prevCount = Object.keys(prev).length;
      quality.vanished = vanished.length;
      const goneEvent = (a, p) => {
        if (!p.n) return; // entries from before this field existed carry no identity
        newEvents.push({ t: nowSec, k: 'gone', f: a, n: p.n, o: p.o, fa: p.fa, npc: p.npc, x: p.x, y: p.y, ships: p.ships,
          hp0: p.hp, hpMax: p.hpMax, afterCombat: p.lc > 0 && p.lc >= state.runAt - 3 * 3600 });
      };
      if (vanished.length > prevCount * 0.10) {
        // Guard: a truncated (non-empty) discovery would turn every missing fleet into `gone`. A truncated read is
        // unlikely to miss the SAME fleets three passes running, so a fleet missed on its 3rd consecutive suspect
        // pass is accepted as gone - otherwise a real mass vanish (a game update, an NPC wipe: NPCs are 18 % of
        // fleets) would keep the guard on forever and suppress every real `gone` after it.
        quality.suspectDiscovery = true;
        quality.partial = true; // a truncated fleet set must not reach history/owner series as truth
        let accepted = 0;
        for (const [a, p] of vanished) {
          const miss = (p.miss || 0) + 1;
          if (miss >= 3) { goneEvent(a, p); accepted++; } else left[a] = { ...p, miss };
        }
        log(`WARN ${vanished.length}/${prevCount} fleets vanished in one pass - suspect discovery (marked partial):`,
          `${Object.keys(left).length} kept in the side record, ${accepted} accepted as gone after 3 misses`);
      } else {
        for (const [a, p] of vanished) goneEvent(a, p);
      }
    }
    // A starbase's lastCombatUpdate is ALSO written at the second it is built, upgraded or destroyed: the
    // field the kit calls builtOrDestroyedAt then holds the SAME second (604 exact matches on 2026-11-06).
    // Only that exact match is a build stamp. lc < built is a real fight followed by a later build/destroy
    // (87 of them), and lc > built is a fight since (92). The current stamp is emitted whenever the log
    // lacks it, so stamps dropped by the earlier `lc > built` rule are restored (deduped by key).
    const keyOf = (e) => `${e.k}|${e.f || e.sys}|${e.t}`;
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      const s = sysByAddr[e.sys];
      if (e.k === 'starbaseCombat' && s && e.t === s.built) events.splice(i, 1); // build stamps from v1
    }
    const seen = new Set(events.map(keyOf));
    for (const s of systems) {
      const p = state.starbases[s.a];
      if (s.lc > 0 && s.lc !== s.built && !seen.has(`starbaseCombat|${s.a}|${s.lc}`)) {
        const moved = p && s.lc > p.lc;
        newEvents.push({ t: s.lc, k: 'starbaseCombat', sys: s.a, n: s.n, fa: s.f, x: s.x, y: s.y, hp0: moved ? p.hp : null, hp1: s.hp, seed: !moved });
      }
      if (p && p.f !== s.f && (p.f || s.f)) newEvents.push({ t: nowSec, k: 'captured', sys: s.a, n: s.n, from: p.f, fa: s.f, x: s.x, y: s.y });
    }
    // Seed events keep their own chain timestamps, so the timeline is honest. Sort, de-dup, bound.
    const added = [];
    for (const e of newEvents) { const key = keyOf(e); if (!seen.has(key)) { seen.add(key); events.push(e); added.push(e); } }
    events.sort((a, b) => a.t - b.t);
    if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);

    // Mined since last run, per resource: sum of positive deltas of each asteroid counter. A partial pass
    // does not advance the counters, so the next full pass still sees the whole interval.
    // Each key remembers WHEN its baseline was taken. A delta only counts when that baseline is from the
    // last full pass (at === state.cumAt); an asteroid idle then and mined again now would otherwise put
    // hours of output into a one-hour interval. Such keys are re-based silently.
    const asteroidCum = {};
    for (const [k, v] of Object.entries(state.asteroidCum || {})) asteroidCum[k] = typeof v === 'number' ? { cum: v, at: state.cumAt } : v;
    const minedDelta = {};
    for (const A of Object.values(asteroids)) {
      for (const [r, R] of Object.entries(A.res)) {
        const key = `${A.a}|${r}`;
        const prev = asteroidCum[key];
        if (prev && prev.at === state.cumAt && state.cumAt && R.cum > prev.cum) minedDelta[r] = (minedDelta[r] || 0) + (R.cum - prev.cum);
        // a counter that went DOWN (asteroid reset) re-bases to the new value instead of ratcheting
        if (!quality.partial) asteroidCum[key] = { cum: prev && R.cum < prev.cum ? R.cum : Math.max(prev?.cum ?? 0, R.cum), at: nowSec };
      }
    }
    const minedDtSec = state.cumAt ? nowSec - state.cumAt : 0; // the interval minedDelta covers

    // ---- KPIs ----------------------------------------------------------------------------------
    const byState = {}; const byFaction = {}; const resUps = {};
    for (const f of fleets) {
      byState[f.s.kind] = (byState[f.s.kind] || 0) + 1;
      const F = (byFaction[f.fa] ??= { fleets: 0, ships: 0, mining: 0, ups: 0 });
      F.fleets++; F.ships += f.ships; if (f.s.kind === 'mining') F.mining++; F.ups = round(F.ups + (f.mine?.ups || 0), 6);
      for (const o of f.mine?.out || []) resUps[o.r] = round((resUps[o.r] || 0) + o.ups, 6);
    }
    const sbByFaction = {};
    for (const s of systems) if (s.f) sbByFaction[s.f] = (sbByFaction[s.f] || 0) + 1;
    const dayAgo = nowSec - 86400;
    const kpis = {
      t: nowSec,
      fleets: fleets.length, ships: fleets.reduce((s, f) => s + f.ships, 0),
      players: ownerIds.length, npcFleets: fleets.filter((f) => f.npc).length,
      byState, byFaction, sbByFaction,
      galaxyUps: round(Object.values(resUps).reduce((s, v) => s + v, 0), 6),
      resUps,
      minedDelta, // units of the asteroid counter since the previous full run (empty on the first run)
      minedDtSec, // seconds that minedDelta covers (0 on the first run)
      activeAsteroids: Object.keys(asteroids).length,
      combat24h: events.filter((e) => e.k === 'combat' && e.t >= dayAgo).length,
      destroyed24h: events.filter((e) => e.k === 'destroyed' && e.t >= dayAgo).length,
      stakes: stakes.length, stakesActive: stakes.filter((k) => k.st === 'active').length,
      atlasTotal: round(Object.values(owners).reduce((s, o) => s + (o.atlas || 0), 0), 2),
    };

    // ---- history + owner series ----------------------------------------------------------------
    const history = db.history;
    if (!quality.partial) {
      // Counted from the event log since the previous history point, so events found on a partial pass
      // (which adds no history point) still land in the next one.
      const sinceT = history.length ? history[history.length - 1].t : Infinity;
      const inWindow = (e) => !e.seed && e.t > sinceT && e.t <= nowSec;
      history.push({ t: nowSec, fleets: kpis.fleets, ships: kpis.ships, players: kpis.players, mining: byState.mining || 0,
        galaxyUps: kpis.galaxyUps, resUps, minedDelta, minedDtSec,
        combat: events.filter((e) => e.k === 'combat' && inWindow(e)).length,
        destroyed: events.filter((e) => e.k === 'destroyed' && inWindow(e)).length, byFaction, atlasTotal: kpis.atlasTotal });
      if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY);
    }

    const ownerSeries = db.owners;
    if (!quality.partial) {
      for (const o of Object.values(owners)) {
        const arr = (ownerSeries[o.p] ??= []);
        arr.push([nowSec, o.fleets, o.mining, round(o.ups, 4), o.atlas, o.rank]);
        if (arr.length > MAX_OWNER_POINTS) arr.splice(0, arr.length - MAX_OWNER_POINTS);
      }
    }
    for (const [p, arr] of Object.entries(ownerSeries)) if (!arr.length || arr[arr.length - 1][0] < nowSec - OWNER_TTL_SEC) delete ownerSeries[p];

    const latest = {
      v: 1, generatedAt: nowSec, rpc: RPC_LABEL, intervalMin: INTERVAL_MIN, quality,
      tookMs: Date.now() - t0, kpis, fleets, owners: Object.values(owners), systems,
      asteroids: Object.values(asteroids), stakes, ref, statKeys, shipDefs,
      // the chain version this snapshot belongs to; changed = this pass started it (history began again here).
      // null only when no version was ever read (the read failed and nothing was stored).
      epoch: epoch ? { genesis: epoch.genesis, sage: epoch.sage ?? null, since: epoch.since, changed: epochChanged } : null,
      research, // { seq, at, nodes: [{ id, n, t, lv }] }; null = never read on this chain version
      gov, // governance (governance.mjs); null = never read on this chain version; gov.at = when it was read
    };

    // ---- write ---------------------------------------------------------------------------------
    // 1. db.json - the commit point (one atomic rename). 2. served copies. latest.json last, so the page
    // never shows a snapshot whose history/events are not on disk yet.
    if (pass.aborted) throw new Error('pass was timed out - discarding its results (nothing written)');
    // 0. A new chain version: retire the old game's bodies BEFORE the commit point, so a crash after db.json can
    // never leave the new version's db.json beside the old game's planets. The new bodies (if read) follow below.
    if (epochChanged) writeJson('bodies.json', { generatedAt: nowSec, bodies: null, failed: true });
    writeJson('db.json', {
      v: 1,
      state: {
        runAt: nowSec,
        cumAt: quality.partial ? state.cumAt || 0 : nowSec,
        fleets: Object.fromEntries(fleets.map((f) => [f.a, { lc: f.lc, hp: f.hp, sp: f.sp, k: f.s.kind,
          n: f.n, o: f.o, fa: f.fa, npc: f.npc, x: f.x, y: f.y, ships: f.ships, hpMax: f.hpMax }])),
        ...(Object.keys(left).length ? { left } : {}), // fleets not read this pass that are not gone: side record, never served
        starbases: Object.fromEntries(systems.map((s) => [s.a, { lc: s.lc, hp: s.hp, f: s.f }])),
        asteroidCum,
        ident: nextIdent, // last known name / wallet per owner, with the time each was read
        ...(research ? { research } : {}), // last good research catalogue (re-served when a read fails)
        ...(gov ? { gov } : {}), // last good governance block of this chain version (re-served when a read fails)
        ...(epoch ? { epoch: { genesis: epoch.genesis, sage: epoch.sage ?? null, since: epoch.since } } : {}),
      },
      history, events, owners: ownerSeries,
    });
    // The first version's cursor is consumed now. Retire it, so a later missing db.json means a fresh
    // cursor - never a silent resume from a days-old one.
    if (existsSync(join(OUT, 'state.json'))) { renameSync(join(OUT, 'state.json'), join(OUT, 'state.json.migrated')); log('migrated legacy state.json -> db.json'); }
    writeJson('history.json', history);
    writeJson('events.json', events);
    writeJson('owners.json', ownerSeries);
    // On a new chain version an EMPTY read is written too (this game has no bodies); a failed read leaves the marker.
    if (bodies && (bodies.length || epochChanged)) writeJson('bodies.json', { generatedAt: nowSec, bodies });
    writeJson('latest.json', latest);
    log(`WROTE fleets=${fleets.length} owners=${ownerIds.length} mining=${byState.mining || 0} asteroids=${kpis.activeAsteroids}`,
      `galaxyUps=${kpis.galaxyUps} addedEvents=${added.length} totalEvents=${events.length} history=${history.length}`,
      `partial=${quality.partial} firstRun=${firstRun} epochChanged=${epochChanged} took=${Date.now() - t0}ms`);
    return quality.partial ? 2 : 0;
  } finally {
    try { await ctx?.dispose?.(); } catch (e) { log('WARN dispose failed', e.message); }
    unlock();
  }
}

// db.json; or, once, the first version's state.json + served files; or a fresh cursor. A fresh cursor
// recovers history/events/owners from the served copies and re-seeds (seed events dedupe against them).
function loadDb() {
  const db = readJson('db.json', null);
  if (db) return db;
  const legacy = readJson('state.json', null);
  if (!legacy) log('WARN no db.json - starting a fresh cursor (first-run seeding); history/events/owners recovered from the served copies');
  return {
    v: 1,
    state: legacy ? { ...legacy, cumAt: legacy.cumAt ?? legacy.runAt } : { runAt: 0, cumAt: 0, fleets: {}, starbases: {}, asteroidCum: {} },
    history: readJson('history.json', []),
    events: readJson('events.json', []),
    owners: readJson('owners.json', {}),
  };
}

const once = process.argv.includes('--once');
async function main() {
  for (;;) {
    rotateLog(); // loop mode runs for weeks: rotate per pass, not only at start
    let code = 1;
    let timer;
    const pass = { aborted: false, ctx: null, abort: new AbortController() };
    let run;
    try {
      const timeout = new Promise((_, rej) => {
        timer = setTimeout(() => {
          pass.aborted = true;                                   // the commit point checks this
          pass.abort.abort();                                    // aborts the identity / price reads
          Promise.resolve(pass.ctx?.dispose?.()).catch(() => {}); // aborts the kit's in-flight reads
          rej(new Error(`pass exceeded ${PASS_TIMEOUT_MS / 60000} min - aborted`));
        }, PASS_TIMEOUT_MS);
      });
      run = collect(pass);
      code = await Promise.race([run, timeout]);
    } catch (e) { log('ERROR', e.code || '', e.stack || e.message); } finally { clearTimeout(timer); }
    // An aborted pass still has to reach its finally (dispose + unlock) before --once exits, or the lock leaks.
    if (pass.aborted && run) await Promise.race([run.catch(() => {}), new Promise((r) => setTimeout(r, 20_000))]);
    // --once exit: 0 full pass, 2 partial pass (written, marked partial), 1 failed (nothing written)
    if (once) process.exit(code);
    log(`sleeping ${INTERVAL_MIN} min`);
    await new Promise((r) => setTimeout(r, INTERVAL_MIN * 60_000));
  }
}
// Run only as a program; Test/c4-collector-check.js imports this file for its decoders and collect().
const isMain = process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (isMain) main();
