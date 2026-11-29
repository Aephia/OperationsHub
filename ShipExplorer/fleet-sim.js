// fleet-sim.js - Fleet simulator (Ship Explorer > Analytics), 2026-11-29.
// Put ships and configurations into one fleet and read the fleet's stats.
//
// HOW A FLEET COMBINES ITS SHIPS is read from the chain, not assumed: every rule below was fitted on the on-chain
// fleets of the z.ink test chain (392 fleets holding more than one kind of ship, read 2026-11-29) and holds for all
// of them. Test/fleet-sim-check.js re-fits the rules against Data/c4-live/latest.json whenever that file is present.
//   add     the fleet has the sum of its ships (holds, tanks, rates, crew, fuel use, scan power and cost)
//   slowest the fleet moves at its slowest ship (warp, subwarp and warp-lane speed)
//   longest the fleet waits for its slowest ship (warp cool-down, warp spool, scan cool-down)
//   longest the fleet warps as far as its LONGEST-range ship (max warp distance; the chain says so on all 390 mixed
//           fleets whose ships differ in range). Warp speed rests on few fleets: nearly every hull warps at one speed
// ONLY stats the hub states as the chain has them are shown: for all 1,524 on-chain fleets of that read, the hub's
// ship values combined by these rules give the chain's fleet value for every stat below. Left out on purpose:
//   - combat stats and ammo capacity: the hub's ship records do not match the chain there (hit points, shields, AP,
//     ammo hold), so a fleet total of them would be wrong however it is combined
//   - crit multiplier, repair cost, repair efficiency: the chain combines them in a way these rules do not explain
(function (root) {
    'use strict';

    // [group, stat key (hub), chain stat key, rule]
    const RULES = [
        ['Mining', 'asteroid_mining_rate', 'cargo.miningRate', 'add'],
        ['Mining', 'asteroid_mining_food_rate', 'cargo.foodConsumptionRate', 'add'],
        ['Mining', 'asteroid_mining_ammo_rate', 'cargo.ammoConsumptionRate', 'add'],
        ['Hold and tanks', 'cargo_capacity', 'cargo.cargoCapacity', 'add'],
        ['Hold and tanks', 'fuel_capacity', 'cargo.fuelCapacity', 'add'],
        ['Hold and tanks', 'loading_rate', 'cargo.loadRate', 'add'],
        ['Travel', 'warp_speed', 'movement.warpSpeed', 'slowest'],
        ['Travel', 'max_warp_distance', 'movement.maxWarpDistance', 'longest'],
        ['Travel', 'warp_cool_down', 'movement.warpCoolDownSeconds', 'longest'],
        ['Travel', 'warp_spool_time', 'combat.warpSpoolTimeSeconds', 'longest'],
        ['Travel', 'warp_fuel_consumption', 'movement.warpFuelConsumptionRate', 'add'],
        ['Travel', 'warp_lane_speed', 'movement.warpLaneSpeed', 'slowest'],
        ['Travel', 'subwarp_speed', 'movement.subwarpSpeed', 'slowest'],
        ['Travel', 'subwarp_fuel_consumption', 'movement.subwarpFuelConsumptionRate', 'add'],
        ['Travel', 'planet_exit_fuel', 'movement.planetExitFuelAmount', 'add'],
        ['Scanning', 'scan_power', 'misc.scanPower', 'add'],
        ['Scanning', 'scan_cool_down', 'misc.scanCoolDownSeconds', 'longest'],
        ['Scanning', 'scan_cost', 'misc.scanCost', 'add'],
        ['Crew', 'required_crew', 'misc.requiredCrew', 'add'],
        ['Crew', 'passengers', 'misc.passengerCapacity', 'add']
    ].map(r => ({ group: r[0], key: r[1], chain: r[2], rule: r[3] }));

    const RULE_TEXT = {
        add: 'adds up',
        slowest: 'slowest ship',
        longest: 'longest'
    };
    const RULE_HELP = {
        add: 'The fleet has the sum of its ships.',
        slowest: 'The fleet moves at the speed of its slowest ship.',
        longest: 'The fleet takes the highest value among its ships.'
    };

    const isNum = v => typeof v === 'number' && Number.isFinite(v);

    // members: [{ label, qty, values: { statKey: number } }]  ->  { statKey: { value, rule, setBy: [member index], parts: [{ i, each, total }] } }
    // A member with no number for a stat is left out of that stat; a stat no member states is not returned.
    function combine(members, rules) {
        const out = {};
        (rules || RULES).forEach(r => {
            const parts = [];
            (members || []).forEach((m, i) => {
                const qty = Math.floor(Number(m && m.qty));
                const each = m && m.values ? m.values[r.key] : undefined;
                if (!(qty >= 1) || !isNum(each)) return;
                parts.push({ i, each, total: r.rule === 'add' ? each * qty : each });
            });
            if (!parts.length) return;
            let value, setBy = [];
            if (r.rule === 'add') {
                value = parts.reduce((s, p) => s + p.total, 0);
            } else {
                value = r.rule === 'slowest' ? Math.min(...parts.map(p => p.each)) : Math.max(...parts.map(p => p.each));
                // name the ship that sets the value only when the ships differ
                if (parts.some(p => p.each !== value)) setBy = parts.filter(p => p.each === value).map(p => p.i);
            }
            out[r.key] = { value, rule: r.rule, setBy, parts };
        });
        return out;
    }

    // The page calls this stat "passengers", the game's table "passenger_capacity", so the calculator does not put the
    // game's value in by itself. A number in the table is the game's value; null = the game keeps the hull's base;
    // anything else (not stated, unknown configuration) leaves the formula result.
    function passengers(table, shipName, configName, base, formula) {
        const row = table && table.ships && table.ships[shipName] ? table.ships[shipName][configName] : null;
        const i = table && Array.isArray(table.keys) ? table.keys.indexOf('passenger_capacity') : -1;
        if (!Array.isArray(row) || i === -1) return formula;
        if (isNum(row[i])) return row[i];
        return row[i] === null && isNum(base) ? base : formula;
    }

    const api = { RULES, RULE_TEXT, RULE_HELP, combine, passengers };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.FleetSim = api;

    // ---------------------------------------------------------------------------------------------------------------
    // The page part: a section of the Analytics tab. Needs the ShipExplorer class of app.js.
    // ---------------------------------------------------------------------------------------------------------------
    if (typeof root.document === 'undefined' || typeof ShipExplorer === 'undefined') return;
    const P = ShipExplorer.prototype;
    const STORE = 'opsHub.shipExplorer.fleetSim.v1';
    const MAX_ROWS = 12, MAX_QTY = 999;
    const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'CAP', 'CMD', 'TTN', 'C8'];

    const esc = s => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    P.fleetSimShips = function () {
        return (this.ships || []).filter(s => s && s.manufacturer !== 'Custom' && Array.isArray(s.configurations) && s.configurations.length);
    };

    P.fleetSimLoad = function () {
        if (this._fleetSim) return this._fleetSim;
        let rows = [];
        try {
            const saved = JSON.parse(root.localStorage.getItem(STORE) || 'null');
            if (saved && Array.isArray(saved.rows)) rows = saved.rows;
        } catch (e) { rows = []; }
        // keep only rows that still name a known ship and configuration
        const ships = this.fleetSimShips();
        rows = rows.map(r => {
            const ship = ships.find(s => s.name === (r && r.ship));
            if (!ship) return null;
            const cfg = ship.configurations.find(c => c.name === r.config) || ship.configurations.find(c => c.name === 'Default') || ship.configurations[0];
            const qty = Math.min(MAX_QTY, Math.max(1, Math.floor(Number(r.qty)) || 1));
            return { ship: ship.name, config: cfg.name, qty };
        }).filter(Boolean).slice(0, MAX_ROWS);
        this._fleetSim = { rows };
        return this._fleetSim;
    };

    P.fleetSimSave = function () {
        try { root.localStorage.setItem(STORE, JSON.stringify({ rows: this.fleetSimLoad().rows })); } catch (e) { /* private mode: the fleet lasts for this visit */ }
    };

    P.fleetSimValues = function (ship, configName) {
        const r = this.getModifiedStatsForConfig(ship, configName);
        const values = Object.assign({}, r && r.values ? r.values : {});
        values.passengers = passengers(root.shipConfigFinals, ship.name, configName, this.getBaseStatValue(ship, 'passengers'), values.passengers);
        return values;
    };

    // the fleet as the model wants it, plus the same ships with nothing fitted (the "Default" configuration)
    P.fleetSimMembers = function () {
        const ships = this.fleetSimShips();
        const fitted = [], bare = [];
        this.fleetSimLoad().rows.forEach(r => {
            const ship = ships.find(s => s.name === r.ship);
            if (!ship) return;
            const label = `${ship.name} / ${r.config}`;
            fitted.push({ label, ship, config: r.config, qty: r.qty, values: this.fleetSimValues(ship, r.config) });
            const def = ship.configurations.find(c => c.name === 'Default');
            bare.push({ label, qty: r.qty, values: def ? this.fleetSimValues(ship, 'Default') : this.fleetSimValues(ship, r.config) });
        });
        return { fitted, bare };
    };

    P.renderFleetSimulator = function () {
        const state = this.fleetSimLoad();
        const ships = this.fleetSimShips();
        if (!ships.length) return '<div class="analytics-section fleet-sim"><h3>Fleet simulator</h3><p class="section-note">Loading ships...</p></div>';

        const bySize = new Map();
        ships.forEach(s => { const k = s.sizeTier || 'Other'; if (!bySize.has(k)) bySize.set(k, []); bySize.get(k).push(s); });
        const sizes = Array.from(bySize.keys()).sort((a, b) => (SIZE_ORDER.indexOf(a) + 100) % 100 - (SIZE_ORDER.indexOf(b) + 100) % 100 || String(a).localeCompare(String(b)));
        const shipOptions = sel => sizes.map(sz => `<optgroup label="${esc(sz)}">${bySize.get(sz).slice().sort((a, b) => a.name.localeCompare(b.name)).map(s => `<option value="${esc(s.name)}"${s.name === sel ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</optgroup>`).join('');

        const rowsHtml = state.rows.map((r, i) => {
            const ship = ships.find(s => s.name === r.ship);
            const cfgs = ship ? ship.configurations : [];
            return `<tr>
                <td class="fs-num">${i + 1}</td>
                <td><select class="fs-input" data-fs="ship" data-i="${i}" aria-label="Ship in row ${i + 1}">${shipOptions(r.ship)}</select></td>
                <td><select class="fs-input" data-fs="config" data-i="${i}" aria-label="Configuration in row ${i + 1}">${cfgs.map(c => `<option value="${esc(c.name)}"${c.name === r.config ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></td>
                <td><input class="fs-input fs-qty" type="number" min="1" max="${MAX_QTY}" step="1" value="${r.qty}" data-fs="qty" data-i="${i}" aria-label="How many in row ${i + 1}"></td>
                <td><button type="button" class="fs-btn fs-remove" data-fs="remove" data-i="${i}" title="Remove this row" aria-label="Remove row ${i + 1}">&#10005;</button></td>
            </tr>`;
        }).join('');

        const builder = `
            <div class="fs-builder">
                ${state.rows.length ? `<table class="fs-rows"><thead><tr><th></th><th>Ship</th><th>Configuration</th><th>How many</th><th></th></tr></thead><tbody>${rowsHtml}</tbody></table>` : '<p class="fs-empty">No ships in the fleet yet. Add one to start.</p>'}
                <div class="fs-actions">
                    <button type="button" class="fs-btn fs-add" data-fs="add"${state.rows.length >= MAX_ROWS ? ' disabled' : ''}>+ Add ship</button>
                    ${state.rows.length ? '<button type="button" class="fs-btn" data-fs="clear">Clear fleet</button>' : ''}
                </div>
            </div>`;

        return `
            <div class="analytics-section fleet-sim" id="fleetSim">
                <h3>Fleet simulator</h3>
                <p class="section-note">Put ships and configurations into one fleet and see what the fleet as a whole can do. How ships combine is taken from the fleets on chain: holds, tanks, rates and crew add up, the fleet moves at its slowest ship, and it waits for its longest cool-down.</p>
                ${builder}
                <div id="fleetSimResult">${state.rows.length ? this.renderFleetSimResult() : ''}</div>
            </div>`;
    };

    P.renderFleetSimResult = function () {
        const { fitted, bare } = this.fleetSimMembers();
        if (!fitted.length) return '';
        const now = combine(fitted), base = combine(bare);
        const fmt = v => this.fleetSimFormat(v);
        const shipCount = fitted.reduce((s, m) => s + m.qty, 0);
        const anyFit = fitted.some(m => m.config !== 'Default');
        const loading = !this.componentDataLoaded;

        const head = fitted.map((m, i) => `<th class="fs-member" title="${esc(m.label)}"><span class="fs-member-n">${i + 1}</span> ${esc(m.ship.name)}<small>${esc(m.config)}${m.qty > 1 ? ` &times; ${m.qty}` : ''}</small></th>`).join('');
        let body = '', group = null;
        RULES.forEach(r => {
            const c = now[r.key];
            if (!c) return;
            // a stat every ship has at zero says nothing about this fleet
            if (c.value === 0 && c.parts.every(p => p.each === 0)) return;
            if (r.group !== group) { group = r.group; body += `<tr class="fs-group"><th colspan="${4 + fitted.length}">${esc(group)}</th></tr>`; }
            const b = base[r.key];
            let delta = '<td class="fs-delta"></td>';
            if (anyFit && b && isNum(b.value) && b.value !== c.value) {
                const pct = b.value !== 0 ? (c.value - b.value) / Math.abs(b.value) * 100 : null;
                delta = `<td class="fs-delta ${c.value > b.value ? 'fs-up' : 'fs-down'}" title="With nothing fitted: ${esc(fmt(b.value))}">${pct === null ? esc(fmt(c.value - b.value)) : (pct > 0 ? '+' : '') + pct.toFixed(1) + '%'}</td>`;
            } else if (anyFit && b) {
                delta = '<td class="fs-delta fs-same">same</td>';
            }
            const cells = fitted.map((m, i) => {
                const p = c.parts.find(x => x.i === i);
                if (!p) return '<td class="fs-cell fs-none">-</td>';
                const sets = c.setBy.indexOf(i) !== -1;
                const text = r.rule === 'add' && m.qty > 1 ? `${esc(fmt(p.total))}<small>${esc(fmt(p.each))} each</small>` : esc(fmt(p.each));
                return `<td class="fs-cell${sets ? ' fs-sets' : ''}"${sets ? ' title="This ship sets the fleet value"' : ''}>${text}</td>`;
            }).join('');
            body += `<tr>
                <td class="fs-stat">${esc(this.getStatLabel(r.key))}</td>
                <td class="fs-fleet">${esc(fmt(c.value))}</td>
                ${delta}
                <td class="fs-rule" title="${esc(RULE_HELP[r.rule])}">${esc(RULE_TEXT[r.rule])}</td>
                ${cells}
            </tr>`;
        });

        return `
            <div class="fs-summary">
                <span><b>${shipCount}</b> ${shipCount === 1 ? 'ship' : 'ships'}</span>
                <span><b>${fitted.length}</b> ${fitted.length === 1 ? 'row' : 'rows'}</span>
                ${loading ? '<span class="fs-loading">Component data is still loading; fitted values will fill in.</span>' : ''}
            </div>
            <div class="fs-table-wrap">
                <table class="fs-table">
                    <thead><tr><th>Stat</th><th>Fleet</th><th title="Against the same ships with nothing fitted (Default configuration)">vs nothing fitted</th><th>Combines</th>${head}</tr></thead>
                    <tbody>${body}</tbody>
                </table>
            </div>
            <p class="fs-foot">A highlighted cell is the ship that sets the fleet value. Every stat here is the game's own value for the ship and its configuration. Combat stats and ammo capacity are not shown yet: the ship records on this page do not match the chain for them.</p>`;
    };

    // resultOnly: the rows above stay as they are (a control keeps its focus, and a click that follows a typed
    // quantity still lands on its button). Taking a focused control out of the page can fire its change event, which
    // lands back here: that call only marks the work as stale and the loop renders once more.
    // Called by the app before it rebuilds the Analytics tab on its own (data finished loading, a timer): a quantity
    // still being typed is taken first, so the rebuilt row cannot show an older number than the fleet holds.
    P.fleetSimCommit = function () {
        const el = root.document.activeElement;
        if (el && el.closest && el.closest('#fleetSim') && el.dataset && el.dataset.fs && el.tagName !== 'BUTTON' && el.blur) el.blur();
    };

    P.fleetSimRefresh = function (resultOnly) {
        if (this._fleetSimBusy) { this._fleetSimStale = true; if (!resultOnly) this._fleetSimStaleAll = true; return; }
        this._fleetSimBusy = true;
        try {
            let all = !resultOnly, guard = 0;
            do {
                this._fleetSimStale = false; this._fleetSimStaleAll = false;
                const el = root.document.getElementById(all ? 'fleetSim' : 'fleetSimResult');
                if (!el) break;
                const tmp = root.document.createElement('div');
                tmp.innerHTML = all ? this.renderFleetSimulator() : `<div id="fleetSimResult">${this.renderFleetSimResult()}</div>`;
                el.replaceWith(tmp.firstElementChild);
                all = this._fleetSimStaleAll;
            } while (this._fleetSimStale && ++guard < 5);
        } finally { this._fleetSimBusy = false; }
    };

    // whole numbers plain, small values with enough digits to tell two ships apart
    P.fleetSimFormat = function (v) {
        if (!isNum(v)) return '-';
        if (Number.isInteger(v)) return v.toLocaleString('en-US');
        const a = Math.abs(v);
        if (a >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
        if (a >= 100) return v.toFixed(1);
        if (a >= 10) return v.toFixed(2);
        if (a >= 1) return v.toFixed(3);
        if (a >= 0.01) return v.toFixed(4);
        return String(Number(v.toPrecision(4)));
    };

    P.fleetSimAct = function (target, type) {
        const act = target && target.dataset ? target.dataset.fs : null;
        if (!act) return false;
        const state = this.fleetSimLoad();
        const ships = this.fleetSimShips();
        const i = Number(target.dataset.i);
        const row = state.rows[i];
        if (type === 'click') {
            if (act === 'add') {
                if (state.rows.length >= MAX_ROWS) return true;
                const last = state.rows[state.rows.length - 1];
                const ship = (last && ships.find(s => s.name === last.ship)) || ships.find(s => s.name === 'Armstrong IMP Tip') || ships[0];
                const cfg = ship.configurations.find(c => c.name === 'Default') || ship.configurations[0];
                state.rows.push({ ship: ship.name, config: cfg.name, qty: 1 });
            } else if (act === 'remove' && row) {
                state.rows.splice(i, 1);
            } else if (act === 'clear') {
                state.rows = [];
            } else return false;
        } else if (type === 'change' && row) {
            if (act === 'ship') {
                const ship = ships.find(s => s.name === target.value);
                if (!ship) return true;
                row.ship = ship.name;
                // keep the configuration when the new hull has one of the same name
                const cfg = ship.configurations.find(c => c.name === row.config) || ship.configurations.find(c => c.name === 'Default') || ship.configurations[0];
                row.config = cfg.name;
            } else if (act === 'config') {
                row.config = target.value;
            } else if (act === 'qty') {
                row.qty = Math.min(MAX_QTY, Math.max(1, Math.floor(Number(target.value)) || 1));
                if (String(row.qty) !== target.value) target.value = row.qty;
            } else return false;
        } else return false;
        this.fleetSimSave();
        const resultOnly = type === 'change' && (act === 'qty' || act === 'config');
        this.fleetSimRefresh(resultOnly);
        if (!resultOnly) {
            // the rows were rebuilt: put the keyboard back where the user was
            const sel = act === 'ship' ? `[data-fs="ship"][data-i="${i}"]` : act === 'add' ? `[data-fs="ship"][data-i="${state.rows.length - 1}"]` : '[data-fs="add"]';
            const el = root.document.querySelector('#fleetSim ' + sel);
            if (el && el.focus) el.focus();
        }
        return true;
    };

    // one listener each for the page's life: the section is re-rendered, its container is not
    root.document.addEventListener('click', e => {
        const app = root.shipExplorer, t = e.target && e.target.closest ? e.target.closest('#fleetSim [data-fs]') : null;
        if (app && t && t.tagName === 'BUTTON') app.fleetSimAct(t, 'click');
    });
    root.document.addEventListener('change', e => {
        const app = root.shipExplorer, t = e.target && e.target.closest ? e.target.closest('#fleetSim [data-fs]') : null;
        if (app && t && t.tagName !== 'BUTTON') app.fleetSimAct(t, 'change');
    });
})(typeof window !== 'undefined' ? window : globalThis);
