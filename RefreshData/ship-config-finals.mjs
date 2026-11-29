// ship-config-finals.mjs - the FINAL stats of every saved ship configuration -> Data/ship-config-finals-data.js
//
// WHY (2026-11-29): the hub worked a configuration's stats out itself, from the export's component formulas
// (ShipExplorer/config-calculator.js). That is not what the game uses. Star Atlas publishes, for every saved
// configuration, the "approved fixed V7 outcomes" and keeps the formula result beside them as "rawStats"; the on-chain
// ship table carries the approved values. Armstrong IMP Tip, Mining Min: formula 6.388/s, game 8.905/s. Players read
// the game's figure, so the hub now shows it.
//
// TWO SOURCES, each used for what it states:
//   SES    https://ses.staratlas.com/SAGE Editor Suite/Mining/data/  (mining-configurations.json + mining-data.json)
//          exact decimals for seven stats: mining rate, food and ammo while mining, hold, tank, loading rate, crew
//   CHAIN  Data/c4-live/config/ship_configurations.json (config-snapshot.mjs; local, not published) - every other
//          stat the two sides state in the same unit. A stat is taken from the chain only when the BARE hull's chain
//          value equals the export's base for every hull (the unit proof below); combat stats are left to the formula.
// Where both state a value they must agree (the chain stores fixed point), or nothing is written.
//
//   node RefreshData/ship-config-finals.mjs              fetch SES, read the chain snapshot, write the data file
//   node RefreshData/ship-config-finals.mjs --ses <dir>  read the two SES files from <dir> instead of fetching
//   node RefreshData/ship-config-finals.mjs --check      everything but the write; exit 1 when the file on disk differs
// Exit 1 and nothing written on: a missing source, a hull or configuration that cannot be matched, a failed unit
// proof for an SES stat, or SES and chain disagreeing.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'Data', 'ship-config-finals-data.js');
const SES_URL = 'https://ses.staratlas.com/SAGE%20Editor%20Suite/Mining/data/';
const arg = n => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };
const CHECK = process.argv.includes('--check');
const fail = m => { console.error('REFUSED: ' + m); process.exit(1); };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

// SES statFields name -> the hub's flat stat key (ammoCapacity is "Programs-owned": SES gives null, so it is not here)
const SES_KEYS = { asteroidMiningRate: 'asteroid_mining_rate', asteroidMiningFoodRate: 'asteroid_mining_food_rate', asteroidMiningAmmoRate: 'asteroid_mining_ammo_rate', cargoCapacity: 'cargo_capacity', fuelCapacity: 'fuel_capacity', loadingRate: 'loading_rate', requiredCrew: 'required_crew' };
// hub flat key -> path in the chain row's stats. Candidates only: each must pass the unit proof to be used.
const CHAIN_KEYS = {
    asteroid_mining_rate: 'cargo.miningRate', asteroid_mining_food_rate: 'cargo.foodConsumptionRate', asteroid_mining_ammo_rate: 'cargo.ammoConsumptionRate',
    cargo_capacity: 'cargo.cargoCapacity', fuel_capacity: 'cargo.fuelCapacity', loading_rate: 'cargo.loadRate', required_crew: 'misc.requiredCrew',
    warp_speed: 'movement.warpSpeed', max_warp_distance: 'movement.maxWarpDistance', warp_fuel_consumption: 'movement.warpFuelConsumptionRate',
    warp_cool_down: 'movement.warpCoolDownSeconds', warp_spool_time: 'combat.warpSpoolTimeSeconds', warp_lane_speed: 'movement.warpLaneSpeed',
    subwarp_speed: 'movement.subwarpSpeed', subwarp_fuel_consumption: 'movement.subwarpFuelConsumptionRate', planet_exit_fuel: 'movement.planetExitFuelAmount',
    scan_power: 'misc.scanPower', scan_cool_down: 'misc.scanCoolDownSeconds', scan_cost: 'misc.scanCost', passenger_capacity: 'misc.passengerCapacity'
};
// two figures for one stat agree when they are within 1 %, within one step of the chain's fixed point (1/16384, which
// is more than 1 % of the smallest rates) or, for the large whole-number stats, within half a unit
const STEP = 1 / 16384;
const agree = (a, b) => a === b || Math.abs(a - b) <= Math.max(0.01 * Math.max(Math.abs(a), Math.abs(b)), STEP) || (Math.abs(a) >= 20 && Math.abs(a - b) <= 0.51);
const num = v => (v && typeof v === 'object' ? Number(v.value) : v == null || v === '' ? null : Number(v));
const at = (stats, p) => { let v = stats; for (const k of p.split('.')) v = v == null ? v : v[k]; return v; };
const r6 = v => Number(Number(v).toPrecision(7));

async function sesFile(name) {
    const dir = arg('--ses');
    if (dir) { const p = path.join(dir, name); if (!fs.existsSync(p)) fail('no ' + p); return fs.readFileSync(p); }
    const res = await fetch(SES_URL + name); if (!res.ok) fail('SES ' + name + ' -> HTTP ' + res.status);
    return Buffer.from(await res.arrayBuffer());
}

const cfgBuf = await sesFile('mining-configurations.json'), dataBuf = await sesFile('mining-data.json');
const SES = JSON.parse(cfgBuf), SD = JSON.parse(dataBuf);
const fields = SD.configurationContract && SD.configurationContract.statFields;
if (!Array.isArray(fields) || !SES.ships) fail('the SES files do not have the expected layout (configurationContract.statFields, ships)');
for (const f of Object.keys(SES_KEYS)) if (!fields.includes(f)) fail('SES no longer lists the stat ' + f);

// the hub's own hulls and saved configurations (the export), and the export's base row per hull
const require = createRequire(import.meta.url);
globalThis.window = globalThis;
const hubShips = require(path.join(ROOT, 'Data', 'ships-data.js')).ships, combat = require(path.join(ROOT, 'Data', 'combat-data.js'));
const baseRow = new Map(combat.allShips.map(r => [r['Ship Name'], r]));

const chainPath = path.join(ROOT, 'Data', 'c4-live', 'config', 'ship_configurations.json');
if (!fs.existsSync(chainPath)) fail('no chain snapshot at ' + chainPath + ' (run Tools/c4-live/config-snapshot.mjs)');
const chainBuf = fs.readFileSync(chainPath), CH = JSON.parse(chainBuf);
const chainBy = new Map(CH.rows.map(r => [r.name, r]));

// ---- SES rows by hull name and configuration name
const sesBy = new Map();
for (const s of SD.ships) {
    const list = SES.ships[s.slug]; if (!list) fail('SES has no configurations for ' + s.name);
    sesBy.set(s.name, new Map(Object.values(list).map(c => [c.name, c])));
}

// ---- unit proof: the bare hull (Default) must read the same on both sides as the export's base, for every hull
const proof = {}, sesIdx = {}; for (const [f, k] of Object.entries(SES_KEYS)) sesIdx[k] = fields.indexOf(f);
const hulls = hubShips.filter(s => baseRow.has(s.name) && (s.configurations || []).length);
const chainHulls = hulls.filter(s => chainBy.has(s.name + ' Default Config'));
for (const [k, p] of Object.entries(CHAIN_KEYS)) {
    let ok = 0, bad = [];
    for (const s of chainHulls) { const b = baseRow.get(s.name)[k], c = num(at(chainBy.get(s.name + ' Default Config').stats, p)); if (typeof b === 'number' && c != null && agree(b, c)) ok++; else bad.push(s.name + ' ' + b + '/' + c); }
    proof[k] = { ok, of: chainHulls.length, bad };
}
// SES: its rawStats (the formula result) on the bare hull must BE the export's base - same field, same unit, same
// authoring source. Its approved value may differ even there: 50 of 61 bare hulls mine at another rate in the game
// than the export's base says (Busan Thrill of Life 0.0776 -> 0.1531), which is why the SES value is always stored.
const bareDiffers = {};
for (const k of Object.values(SES_KEYS)) {
    const bad = []; bareDiffers[k] = 0;
    for (const s of hulls) { const d = sesBy.get(s.name) && sesBy.get(s.name).get('Default'); if (!d) { bad.push(s.name + ' (no SES Default)'); continue; } const b = baseRow.get(s.name)[k], v = d.rawStats[sesIdx[k]]; if (!(typeof b === 'number' && typeof v === 'number' && agree(b, v))) bad.push(s.name + ' ' + b + '/' + v); else if (!agree(b, d.stats[sesIdx[k]])) bareDiffers[k]++; }
    if (bad.length) fail('SES rawStats ' + k + ' does not match the export base on the bare hull: ' + bad.slice(0, 5).join('; '));
}
const chainKeys = Object.keys(CHAIN_KEYS).filter(k => !(k in sesIdx) && proof[k].ok === proof[k].of && proof[k].of > 0);
const rejected = Object.keys(CHAIN_KEYS).filter(k => !(k in sesIdx) && !chainKeys.includes(k));
const keys = [...Object.values(SES_KEYS), ...chainKeys];

// ---- the table, and the SES-against-chain cross check on the seven shared stats
// bare[hull][stat]: the game's figure for the hull with NOTHING fitted, where it is not the export's base. The hub
// replaces the export's base with it at load (ShipConfigCalculator.applyBareHull).
const ships = {}, bare = {}; let configs = 0, changed = 0, cross = 0; const crossBad = [], noChain = [];
for (const s of hulls) {
    const sesCfgs = sesBy.get(s.name), base = baseRow.get(s.name), dChain = chainBy.get(s.name + ' Default Config');
    if (!dChain) noChain.push(s.name);
    const out = {};
    for (const cfg of s.configurations) {
        const sc = sesCfgs.get(cfg.name); if (!sc) fail('SES has no configuration "' + cfg.name + '" for ' + s.name);
        const cc = dChain ? chainBy.get(s.name + ' ' + cfg.name + ' Config') : null;
        if (dChain && !cc) fail('the chain has no row "' + s.name + ' ' + cfg.name + ' Config"');
        // SES stats are always stated. For a chain stat, null = the configuration leaves the hull's base alone (and the
        // bare hull reads the same on the chain as in the export for every hull - the unit proof - so base is right)
        const row = keys.map(k => {
            if (k in sesIdx) {
                const v = sc.stats[sesIdx[k]]; if (typeof v !== 'number') fail('SES ' + s.name + ' / ' + cfg.name + ' has no ' + k);
                if (cc) { const c = num(at(cc.stats, CHAIN_KEYS[k])); cross++; if (c == null || !agree(v, c)) crossBad.push(s.name + ' / ' + cfg.name + ' ' + k + ': SES ' + v + ', chain ' + c); }
                // any difference at all goes into bare (not the 1 % `agree`): 0.0007 against the export's 0.000705 would
                // otherwise leave the Default configuration reading "changed" against its own hull
                if (cfg.name === 'Default' && r6(v) !== r6(base[k])) (bare[s.name] = bare[s.name] || {})[k] = r6(v);
                return r6(v);                                   // always stated: the hull's own base may itself be replaced (bare)
            }
            if (!cc) return undefined;                          // a hull the chain does not list: the formula stays for this stat
            const raw = at(cc.stats, CHAIN_KEYS[k]), d = at(dChain.stats, CHAIN_KEYS[k]);
            return JSON.stringify(raw) === JSON.stringify(d) ? null : r6(num(raw));
        });
        if (row.some((v, i) => v != null && v !== base[keys[i]])) changed++;
        out[cfg.name] = row.map(v => (v === undefined ? 'f' : v)); configs++;
    }
    ships[s.name] = out;
}
if (crossBad.length) fail(crossBad.length + ' of ' + cross + ' SES values disagree with the chain: ' + crossBad.slice(0, 8).join(' | '));
if (!configs) fail('no configurations matched');
const tip = ships['Armstrong IMP Tip'] && ships['Armstrong IMP Tip']['Mining Min'];
if (!tip || Math.abs(tip[keys.indexOf('asteroid_mining_rate')] - 8.9055) > 0.001) fail('positive control: Armstrong IMP Tip / Mining Min mining rate is not 8.9055 (' + (tip && tip[keys.indexOf('asteroid_mining_rate')]) + ')');

const meta = {
    what: 'Final stats of every saved ship configuration, as the game uses them. keys[i] names values[i]; null = the configuration leaves the hull base alone; "f" = no source states it for this hull, the formula result stays. bare[hull][stat] = the game value of the hull with nothing fitted, where it is not the export base.',
    bareHullsWhoseGameValueDiffersFromTheExportBase: bareDiffers,
    sesUrl: decodeURI(SES_URL), sesConfigurationsSha256: sha(cfgBuf), sesDataSha256: sha(dataBuf), sesKeys: Object.values(SES_KEYS),
    chainReadAt: new Date(CH.readAt * 1000).toISOString(), chainSha256: sha(chainBuf), chainKeys, chainKeysRejected: rejected,
    hulls: hulls.length, hullsNotOnChain: noChain, hubEntriesLeftOut: hubShips.filter(s => !hulls.includes(s)).map(s => s.name + (baseRow.has(s.name) ? ' (no saved configurations)' : ' (no stat row)')), configurations: configs, configurationsThatChangeAStat: changed, crossChecked: cross
};
const body = '// Generated by RefreshData/ship-config-finals.mjs - do not edit. Sources and proof are in meta.\n'
    + 'const shipConfigFinals = ' + JSON.stringify({ meta, keys, bare, ships }) + ';\n\n'
    + "if (typeof window !== 'undefined') {\n    window.shipConfigFinals = shipConfigFinals;\n}\n\n"
    + "if (typeof module !== 'undefined' && module.exports) {\n    module.exports = shipConfigFinals;\n}\n";

console.log('hulls ' + hulls.length + ' (' + noChain.length + ' not on chain: ' + noChain.join(', ') + '), configurations ' + configs + ', ' + changed + ' change a stat');
console.log('SES stats   : ' + Object.values(SES_KEYS).join(', '));
console.log('chain stats : ' + chainKeys.join(', '));
console.log('rejected    : ' + (rejected.map(k => k + ' (' + proof[k].ok + '/' + proof[k].of + ', e.g. ' + proof[k].bad[0] + ')').join('; ') || 'none'));
console.log('bare hulls whose game value differs from the export base: ' + JSON.stringify(bareDiffers));
console.log('cross check : ' + cross + ' SES values against the chain, 0 disagree');
console.log('IMP Tip Mining Min: ' + keys.map((k, i) => k + '=' + tip[i]).join(' '));
if (CHECK) { const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : ''; if (cur !== body) fail('--check: ' + OUT + ' differs from a fresh build'); console.log('--check: the file on disk is current'); process.exit(0); }
const tmp = OUT + '.tmp'; fs.writeFileSync(tmp, body); fs.renameSync(tmp, OUT);
console.log('wrote ' + OUT + ' (' + body.length + ' bytes)');
