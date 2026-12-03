// ship-config-combat.mjs - the chain's stats (combat and, since 2026-12-02 evening, every other fleet simulator stat)
// of every saved ship configuration -> Data/ship-config-combat-data.js
//
// WHY (2026-12-02): players asked the fleet simulator for hit points, shields, damage and recharge. The hub's ship
// records (the export) state combat on another scale than the chain (RefreshData/ship-config-finals.mjs rejects every
// combat stat in its unit proof), and the owner's rule is that the chain is right. So these values come from the chain's
// ship table ALONE, each configuration's own row, and are kept in their own table.
//
// SOURCE  Data/c4-live/config/ship_configurations.json (Tools/c4-live/config-snapshot.mjs; local, not published). One
//         row per hull and saved configuration, named "<hull> <configuration> Config". A value is a plain number, a
//         decimal string or { raw, value } (value is used).
// Only the stats the fleet simulator shows are written: KEYS is the `chain` field of every rule in
// ShipExplorer/fleet-sim.js (read from that file, so the page and this table cannot name different stats); a fleet's
// value of each was fitted on the fleets on chain (Test/fleet-sim-check.js section 2).
// 2026-12-02 (evening): the 20 older stats (mining, hold and tanks, travel, scanning, crew) are written too. The hub's
// ship pages carry the game's design decimals; the chain keeps each stat on its own fixed-point grid (1/16384 mining
// rates, 1/64 load and fuel rates, 1/256 warp range, 1/65536 speeds), so the simulator takes these from here as well.
//
//   node RefreshData/ship-config-combat.mjs           read the chain snapshot, write the data file
//   node RefreshData/ship-config-combat.mjs --check   everything but the write; exit 1 when the file on disk differs
// Values are written EXACTLY as the chain states them: integers as the integer (a decimal string must be a safe
// integer and round-trip), fixed-point stats as the snapshot's value, which must be raw / 2^k exactly; every row of
// one stat must use the same k (the grid is read from the data, not assumed). Nothing is rounded: an earlier
// toPrecision(7) wrote 132,666,400 for an ammo capacity of 132,666,440.
// Exit 1 ("REFUSED", nothing written) on: a missing, empty or truncated (not JSON) snapshot, no readAt, a hub hull or
// configuration the chain has no row for (a partial snapshot), a stat that is not a number or is negative, a value
// that is not raw / 2^k, a stat on more than one grid, or the positive controls (Armstrong IMP Tip / Default; The
// Last Stand mk. VIII ammo capacity; Fimbul Airbike / Default food rate 11/16384) not reading as known.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'Data', 'ship-config-combat-data.js');
const CHECK = process.argv.includes('--check');
const fail = m => { console.error('REFUSED: ' + m); process.exit(1); };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

const require = createRequire(import.meta.url);
globalThis.window = globalThis;
// the chain's stat paths, in the order the table stores them: one per rule of the fleet simulator
const SIM = require(path.join(ROOT, 'ShipExplorer', 'fleet-sim.js'));
const KEYS = (SIM && Array.isArray(SIM.RULES) ? SIM.RULES : []).map(r => r.chain);
if (KEYS.length < 40 || new Set(KEYS).size !== KEYS.length || !KEYS.every(k => /^[a-z]+\.[A-Za-z]+$/.test(k))) fail('ShipExplorer/fleet-sim.js does not give 40+ distinct chain stat paths (got ' + KEYS.length + ')');
// fixed-point grid per stat (k of 2^k), read from the rows; a stat on two grids is refused
const grid = {};
// the chain's value, exactly, or a string saying why it cannot be taken
const num = (v, key) => {
    if (v && typeof v === 'object') {
        const raw = String(v.raw), n = v.value;
        if (typeof n !== 'number' || !Number.isFinite(n)) return 'value is not a number';
        if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) return 'raw ' + raw + ' is not a safe integer';
        if (Number(raw) === 0) return n === 0 ? 0 : 'value ' + n + ' is not raw 0';
        // the k with raw / 2^k === value (division by a power of two is exact in a double)
        let k = 0; while (k <= 32 && Number(raw) / 2 ** k !== n) k++;
        if (k > 32) return 'value ' + n + ' is not raw ' + raw + ' / 2^k';
        (grid[key] = grid[key] || new Set()).add(k);
        return n;
    }
    if (typeof v === 'number') return Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v)) ? v : 'not a finite safe number';
    if (typeof v === 'string' && /^-?\d+$/.test(v)) { const n = Number(v); return Number.isSafeInteger(n) && String(n) === v.replace(/^(-?)0+(?=\d)/, '$1') ? n : 'integer string ' + v + ' is not exact as a number'; }
    return 'not a number';
};
const at = (stats, p) => { let v = stats; for (const k of p.split('.')) v = v == null ? v : v[k]; return v; };

const chainPath = path.join(ROOT, 'Data', 'c4-live', 'config', 'ship_configurations.json');
if (!fs.existsSync(chainPath)) fail('no chain snapshot at ' + chainPath + ' (run Tools/c4-live/config-snapshot.mjs)');
const chainBuf = fs.readFileSync(chainPath);
if (!chainBuf.length) fail('the chain snapshot is empty');
let CH;
try { CH = JSON.parse(chainBuf); } catch (e) { fail('the chain snapshot is not valid JSON (truncated?): ' + e.message); }
if (!CH || typeof CH !== 'object') fail('the chain snapshot is not an object');
if (!(typeof CH.readAt === 'number' && Number.isFinite(CH.readAt) && CH.readAt > 0)) fail('the chain snapshot has no readAt (when it was read)');
if (!Array.isArray(CH.rows) || !CH.rows.length) fail('the chain snapshot has no rows');
const chainBy = new Map(CH.rows.map(r => [r.name, r]));

const hubShips = require(path.join(ROOT, 'Data', 'ships-data.js')).ships;
const hulls = hubShips.filter(s => s && s.manufacturer !== 'Custom' && (s.configurations || []).length);
if (!hulls.length) fail('no hub hulls with saved configurations in Data/ships-data.js');

const ships = {}, noChain = [], bad = [];
let configs = 0;
for (const s of hulls) {
    if (!chainBy.has(s.name + ' Default Config')) { noChain.push(s.name); continue; }
    const out = {};
    for (const cfg of s.configurations) {
        const row = chainBy.get(s.name + ' ' + cfg.name + ' Config');
        if (!row) { bad.push('no chain row "' + s.name + ' ' + cfg.name + ' Config"'); continue; }
        out[cfg.name] = KEYS.map(k => {
            const v = num(at(row.stats, k), k);
            if (typeof v === 'string') bad.push(s.name + ' / ' + cfg.name + ' ' + k + ' = ' + JSON.stringify(at(row.stats, k)) + ' (' + v + ')');
            else if (v < 0) bad.push(s.name + ' / ' + cfg.name + ' ' + k + ' = ' + v + ' (negative)');
            return v;
        });
        configs++;
    }
    ships[s.name] = out;
}
// a partial snapshot (a cut read) would otherwise write a table of the few hulls it holds and exit 0
if (noChain.length) fail(noChain.length + ' hub hulls have no chain row (a partial snapshot?): ' + noChain.slice(0, 6).join(', '));
if (bad.length) fail(bad.length + ' problems: ' + bad.slice(0, 6).join(' | '));
if (!configs) fail('no configurations matched');
// one fixed-point grid per stat: a row on another grid is a changed or broken read, not a value to pass on
const twoGrids = Object.keys(grid).filter(k => grid[k].size !== 1);
if (twoGrids.length) fail('more than one fixed-point grid for ' + twoGrids.map(k => k + ' (1/2^' + Array.from(grid[k]).join(', 1/2^') + ')').join(', '));

// positive control: a row known on 2026-12-02
const tip = ships['Armstrong IMP Tip'] && ships['Armstrong IMP Tip'].Default;
const want = { 'combat.hp': 785, 'combat.sp': 321, 'combat.ap': 22, 'combat.shieldRechargeRate': 2.65625, 'combat.shieldBreakDelaySeconds': 34, 'cargo.ammoCapacity': 11610 };
const ctl = Object.entries(want).filter(([k, v]) => !tip || tip[KEYS.indexOf(k)] !== v);
if (ctl.length) fail('positive control: Armstrong IMP Tip / Default does not read ' + ctl.map(([k, v]) => k + ' ' + v + ' (got ' + (tip && tip[KEYS.indexOf(k)]) + ')').join(', '));
// positive control for exact integers: a value of 9 digits that 7-digit rounding changed (132,666,400)
const stand = ships['Busan The Last Stand mk. VIII'] && ships['Busan The Last Stand mk. VIII'].Default;
if (!stand || stand[KEYS.indexOf('cargo.ammoCapacity')] !== 132666440) fail('positive control: Busan The Last Stand mk. VIII / Default ammo capacity is not 132666440 (got ' + (stand && stand[KEYS.indexOf('cargo.ammoCapacity')]) + ')');
// positive control for an older stat on a fine grid: the hub's 0.0007 is 11/16384 on chain
const air = ships['Fimbul Airbike'] && ships['Fimbul Airbike'].Default;
const airWant = { 'cargo.foodConsumptionRate': 0.00067138671875, 'movement.maxWarpDistance': 1.75, 'movement.subwarpSpeed': 0.002777099609375, 'cargo.cargoCapacity': 249 };
const airBad = Object.entries(airWant).filter(([k, v]) => !air || air[KEYS.indexOf(k)] !== v);
if (airBad.length) fail('positive control: Fimbul Airbike / Default does not read ' + airBad.map(([k, v]) => k + ' ' + v + ' (got ' + (air && air[KEYS.indexOf(k)]) + ')').join(', '));

const meta = {
    what: 'The fleet simulator\'s stats of every saved ship configuration, from the chain\'s ship table alone (never the export), exactly as the chain stores them. keys[i] names ships[hull][configuration][i]. A hull listed in hullsNotOnChain has no rows: the page shows "-" for its combat stats and the hub\'s values, marked, for the rest.',
    grids: Object.fromEntries(Object.keys(grid).sort().map(k => [k, 2 ** Array.from(grid[k])[0]])),
    source: 'Data/c4-live/config/ship_configurations.json',
    chainReadAt: new Date(CH.readAt * 1000).toISOString(), chainSha256: sha(chainBuf), chainRows: CH.rows.length,
    hulls: Object.keys(ships).length, configurations: configs, hullsNotOnChain: noChain
};
const body = '// Generated by RefreshData/ship-config-combat.mjs - do not edit. Source is in meta.\n'
    + 'const shipConfigCombat = ' + JSON.stringify({ meta, keys: KEYS, ships }) + ';\n\n'
    + "if (typeof window !== 'undefined') {\n    window.shipConfigCombat = shipConfigCombat;\n}\n\n"
    + "if (typeof module !== 'undefined' && module.exports) {\n    module.exports = shipConfigCombat;\n}\n";

console.log('hulls ' + Object.keys(ships).length + ' (' + noChain.length + ' not on chain: ' + noChain.join(', ') + '), configurations ' + configs + ', chain rows ' + CH.rows.length + ' read ' + meta.chainReadAt);
console.log('IMP Tip Default: ' + KEYS.map((k, i) => k.replace(/^\w+\./, '') + '=' + tip[i]).join(' '));
if (CHECK) { const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : ''; if (cur !== body) fail('--check: ' + OUT + ' differs from a fresh build'); console.log('--check: the file on disk is current'); process.exit(0); }
const tmp = OUT + '.tmp'; fs.writeFileSync(tmp, body);
if (fs.statSync(tmp).size !== Buffer.byteLength(body)) { fs.unlinkSync(tmp); fail('short write to ' + tmp); }
fs.renameSync(tmp, OUT);
console.log('wrote ' + OUT + ' (' + body.length + ' bytes)');
