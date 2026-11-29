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

    // ---------------------------------------------------------------------------------------------------------------
    // C4 fleet rules: how many ships fit in one fleet, and what research the fleet needs.
    // Every number is the chain's (research table and combat configuration of the z.ink test chain; the research
    // table was unchanged between the reads of 2026-11-23 and 2026-11-29). Test/fleet-sim-check.js compares this block
    // with Data/c4-live/config and with every player fleet on chain:
    //   - a fleet's ships cost points by hull size; the total may not pass the owner's fleet-size cap. All 1,041
    //     player fleets of the 2026-11-29 read are within their owner's cap and 331 sit exactly on it. Raising the
    //     points of XXS, XS, Small, Medium or Large by one would put fleets over their cap, so those five values are
    //     exact. No fleet on chain is near its cap with a Capital, Commander or Titan, so those three values
    //     (36 / 49 / 128, from the game's export) are NOT confirmed by the chain.
    //   - the cap is PER FLEET: 9 at the start, raised by the Council Rank nodes Fleet Size - Tier 1..8 to 312, which
    //     is also the chain's maxFleetSize.
    //   - a new player may fly hulls up to Small. Medium and larger each need a Pilot node, which also asks for a
    //     Council Rank level. No fleet on chain holds a hull larger than its owner has researched.
    // ---------------------------------------------------------------------------------------------------------------
    const C4 = {
        sizes: ['XXS', 'XS', 'Small', 'Medium', 'Large', 'Capital', 'Commander', 'Titan'],
        chainSize: { XXS: 'xx-small', XS: 'x-small', Small: 'small', Medium: 'medium', Large: 'large', Capital: 'capital', Commander: 'commander', Titan: 'titan' },
        points: { XXS: 1, XS: 4, Small: 9, Medium: 16, Large: 25, Capital: 36, Commander: 49, Titan: 128 },
        pointsConfirmedOnChain: ['XXS', 'XS', 'Small', 'Medium', 'Large'],
        startCap: 9,
        startMaxSize: 'Small',
        maxFleetPoints: 312,
        atlasPerNode: 350,
        // Council Rank nodes, one point each. councilRank = the level the node asks for.
        fleetSize: [
            { id: 1, tier: 1, grant: 4, cap: 13, councilRank: 0 },
            { id: 2, tier: 2, grant: 13, cap: 26, councilRank: 1 },
            { id: 3, tier: 3, grant: 23, cap: 49, councilRank: 1 },
            { id: 4, tier: 4, grant: 33, cap: 82, councilRank: 1 },
            { id: 5, tier: 5, grant: 43, cap: 125, councilRank: 1 },
            { id: 6, tier: 6, grant: 52, cap: 177, councilRank: 1 },
            { id: 7, tier: 7, grant: 62, cap: 239, councilRank: 1 },
            { id: 8, tier: 8, grant: 73, cap: 312, councilRank: 1 }
        ],
        // Pilot nodes, each needs the one before it. pilotPoints = Pilot points the node costs.
        shipSize: [
            { id: 33, size: 'Medium', name: 'Medium Ships', councilRank: 2, pilot: 3, pilotPoints: 1 },
            { id: 34, size: 'Large', name: 'Large Ships', councilRank: 3, pilot: 6, pilotPoints: 2 },
            { id: 35, size: 'Capital', name: 'Capital Ships', councilRank: 4, pilot: 10, pilotPoints: 3 },
            { id: 36, size: 'Commander', name: 'Commander Ships', councilRank: 5, pilot: 15, pilotPoints: 4 },
            { id: 37, size: 'Titan', name: 'Titan Ships', councilRank: 6, pilot: 22, pilotPoints: 5, fleetSizeTier: 6 }
        ]
    };

    // members: [{ size, qty }] (size = the hub's size word)  ->  what one fleet of them costs and needs.
    //   points, rows [{ i, each, total }], unknown [member index with no point value]
    //   cap (points the needed research allows), fleetTier (highest Fleet Size tier needed for the POINTS, 0 = none),
    //   over (points above the game's maximum of 312; such a fleet cannot exist), room (cap - points)
    //   largest (largest hull size), sizeNodes / fleetNodes (research nodes needed, in order)
    //   councilRank / pilot (levels needed), councilRankPoints / pilotPoints (points the nodes cost), atlas
    // With `research` (the table of Data/ship-config-research-data.js) and members that carry `nodes` (the node ids
    // their configuration asks for), the answer is the whole list: nodes [{ id, name, kind, rows, x, atlas }] with
    // kind fleet / size / config / before (needed first by another node), levels { track: highest level asked },
    // spend { track: points }, and complete = true. Without it only the fleet-size and hull-size part is known.
    function requirements(members, rules, research) {
        const R = rules || C4;
        const rows = [], unknown = [];
        let points = 0, largest = -1;
        (members || []).forEach((m, i) => {
            const qty = Math.floor(Number(m && m.qty));
            if (!(qty >= 1)) return;
            const each = m ? R.points[m.size] : undefined;
            if (!isNum(each)) { unknown.push(i); return; }
            rows.push({ i, each, total: each * qty });
            points += each * qty;
            largest = Math.max(largest, R.sizes.indexOf(m.size));
        });
        const over = Math.max(0, points - R.maxFleetPoints);
        const forPoints = points <= R.startCap ? null : (R.fleetSize.find(t => t.cap >= points) || R.fleetSize[R.fleetSize.length - 1]);
        const fleetTier = forPoints ? forPoints.tier : 0;
        const sizeNodes = R.shipSize.filter(n => R.sizes.indexOf(n.size) <= largest);
        // a size node may itself ask for a Fleet Size tier (Titan Ships needs Tier 6)
        const tierNeeded = Math.max(fleetTier, ...sizeNodes.map(n => n.fleetSizeTier || 0));
        const fleetNodes = R.fleetSize.filter(t => t.tier <= tierNeeded);
        const cap = fleetTier ? forPoints.cap : R.startCap;
        const all = sizeNodes.concat(fleetNodes);
        const out = {
            points, rows, unknown, over, cap, room: cap - points, fleetTier, tierNeeded,
            largest: largest === -1 ? null : R.sizes[largest],
            sizeNodes, fleetNodes,
            councilRank: Math.max(0, ...all.map(n => n.councilRank || 0)),
            pilot: Math.max(0, ...sizeNodes.map(n => n.pilot)),
            councilRankPoints: fleetNodes.length,
            pilotPoints: sizeNodes.reduce((s, n) => s + n.pilotPoints, 0),
            atlas: all.length * R.atlasPerNode
        };
        // the full list, per track: needs the research table (Data/ship-config-research-data.js)
        const T = research && research.nodes ? research.nodes : null;
        out.complete = !!T;
        const list = new Map();   // node id -> { id, kind, rows }
        const add = (id, kind, row) => {
            let e = list.get(id);
            if (!e) { e = { id, kind, rows: [] }; list.set(id, e); }
            else if (KIND_RANK[kind] < KIND_RANK[e.kind]) e.kind = kind;
            if (row !== undefined && e.rows.indexOf(row) === -1) e.rows.push(row);
            return e;
        };
        fleetNodes.forEach(n => add(n.id, 'fleet'));
        sizeNodes.forEach(n => add(n.id, 'size'));
        (members || []).forEach((m, i) => { if (Math.floor(Number(m && m.qty)) >= 1) (m.nodes || []).forEach(id => add(id, 'config', i)); });
        if (T) {
            // everything a named node needs first
            const queue = Array.from(list.keys());
            while (queue.length) { const n = T[queue.pop()]; ((n && n.r) || []).forEach(p => { if (!list.has(p)) { add(p, 'before'); queue.push(p); } }); }
        }
        const levels = {}, spend = {};
        let atlas = 0, unknownNodes = 0;
        out.nodes = Array.from(list.values()).sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.id - b.id).map(e => {
            const n = T ? T[e.id] : null;
            if (!n) { unknownNodes++; return Object.assign(e, { name: null, x: [], atlas: null }); }
            n.x.forEach(x => { levels[x[0]] = Math.max(levels[x[0]] || 0, x[1]); if (x[2]) spend[x[0]] = (spend[x[0]] || 0) + x[2]; });
            atlas += n.a || 0;
            return Object.assign(e, { name: n.n, x: n.x, atlas: n.a || 0, cargo: n.c || [] });
        });
        if (T && !unknownNodes) {
            out.levels = levels; out.spend = spend; out.atlas = atlas;
            out.councilRank = levels['council-rank'] || 0; out.pilot = levels.pilot || 0;
            out.councilRankPoints = spend['council-rank'] || 0; out.pilotPoints = spend.pilot || 0;
        } else {
            out.complete = false;
            out.levels = { 'council-rank': out.councilRank, pilot: out.pilot };
            out.spend = { 'council-rank': out.councilRankPoints, pilot: out.pilotPoints };
        }
        return out;
    }
    const KIND_RANK = { fleet: 0, size: 1, config: 2, before: 3 };
    const TRACKS = { 'council-rank': 'Council Rank', pilot: 'Pilot', combat: 'Combat', mining: 'Mining', 'data-runner': 'Data Runner', crafting: 'Crafting', building: 'Building' };

    // the research node ids a saved configuration asks for on chain ([] when none, or when the table is not loaded)
    function configNodes(research, shipName, configName) {
        const h = research && research.ships ? research.ships[shipName] : null;
        const i = h ? h[configName] : undefined;
        return i === undefined || !research.sets || !Array.isArray(research.sets[i]) ? [] : research.sets[i];
    }

    const api = { RULES, RULE_TEXT, RULE_HELP, C4, TRACKS, combine, passengers, requirements, configNodes };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.FleetSim = api;

    // ---------------------------------------------------------------------------------------------------------------
    // The page part: a section of the Analytics tab. Needs the ShipExplorer class of app.js.
    // ---------------------------------------------------------------------------------------------------------------
    if (typeof root.document === 'undefined' || typeof ShipExplorer === 'undefined') return;
    const P = ShipExplorer.prototype;
    const STORE = 'opsHub.shipExplorer.fleetSim.v1';
    const MAX_ROWS = 12, MAX_QTY = 999;
    const SIZE_ORDER = C4.sizes;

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
            ${this.renderFleetSimNeeds(fitted)}
            <h4 class="fs-h4">Fleet stats</h4>
            <div class="fs-table-wrap">
                <table class="fs-table">
                    <thead><tr><th>Stat</th><th>Fleet</th><th title="Against the same ships with nothing fitted (Default configuration)">vs nothing fitted</th><th>Combines</th>${head}</tr></thead>
                    <tbody>${body}</tbody>
                </table>
            </div>
            <p class="fs-foot">A highlighted cell is the ship that sets the fleet value. Every stat here is the game's own value for the ship and its configuration. Combat stats and ammo capacity are not shown yet: the ship records on this page do not match the chain for them.</p>`;
    };

    // fleet points against the C4 cap, and the research one fleet of these ships needs
    P.renderFleetSimNeeds = function (fitted) {
        const research = root.shipConfigResearch || null;
        const q = requirements(fitted.map(m => ({ size: m.ship.sizeTier, qty: m.qty, nodes: configNodes(research, m.ship.name, m.config) })), C4, research);
        const n = v => Number(v).toLocaleString('en-US');
        const max = C4.maxFleetPoints;
        const unconfirmed = fitted.some(m => C4.points[m.ship.sizeTier] !== undefined && C4.pointsConfirmedOnChain.indexOf(m.ship.sizeTier) === -1);

        let verdict, cls;
        if (q.over) {
            verdict = `<b>Too many ships for one fleet.</b> This fleet costs ${n(q.points)} points and a fleet can never hold more than ${n(max)}: take out ${n(q.over)} ${q.over === 1 ? 'point' : 'points'} of ships.`;
            cls = 'fs-bad';
        } else if (!q.fleetTier) {
            verdict = `<b>Within a new player's fleet points.</b> ${n(q.points)} of the ${n(C4.startCap)} points every player starts with${q.room ? `, ${n(q.room)} to spare` : ', none to spare'}.`;
            cls = 'fs-ok';
        } else {
            verdict = `<b>Needs Fleet Size - Tier ${q.fleetTier}.</b> ${n(q.points)} points is more than the ${n(C4.startCap)} a player starts with; Tier ${q.fleetTier} allows ${n(q.cap)}${q.room ? `, which leaves ${n(q.room)} to spare` : ', with none to spare'}.`;
            cls = 'fs-need';
        }

        // the ladder: where this fleet lands among the caps
        const steps = [{ label: 'Start', cap: C4.startCap, tier: 0 }].concat(C4.fleetSize.map(t => ({ label: 'Tier ' + t.tier, cap: t.cap, tier: t.tier })));
        const ladder = steps.map(s => `<span class="fs-step${!q.over && s.tier === q.fleetTier ? ' fs-step-on' : ''}${s.cap < q.points ? ' fs-step-short' : ''}"><small>${esc(s.label)}</small>${n(s.cap)}</span>`).join('');
        const pct = Math.min(100, q.points / max * 100);

        const pointRows = fitted.map((m, i) => {
            const r = q.rows.find(x => x.i === i);
            return `<tr><td class="fs-num">${i + 1}</td><td>${esc(m.ship.name)}</td><td>${esc(m.ship.sizeTier || '')}</td><td class="fs-r">${r ? n(r.each) : '-'}</td><td class="fs-r">${n(m.qty)}</td><td class="fs-r"><b>${r ? n(r.total) : '-'}</b></td></tr>`;
        }).join('');

        const track = t => TRACKS[t] || t;
        const tierOf = id => C4.fleetSize.find(t => t.id === id), sizeOf = id => C4.shipSize.find(s => s.id === id);
        const why = e => {
            if (e.kind === 'fleet') { const t = tierOf(e.id); return t && t.tier <= q.fleetTier ? `raises the fleet cap to ${n(t.cap)} points` : 'needed first by another node'; }
            if (e.kind === 'size') { const s = sizeOf(e.id); return s ? `lets you fly ${s.size} hulls` : 'hull size'; }
            if (e.kind === 'config') return 'asked for by the configuration in row ' + e.rows.map(i => i + 1).join(', ');
            return 'needed first by another node';
        };
        const nodeRows = q.nodes.map(e => {
            // without the research table only the fleet-size and hull-size nodes are known, from the block above
            const t = tierOf(e.id), s = sizeOf(e.id);
            const name = e.name || (t ? 'Fleet Size - Tier ' + t.tier : s ? s.name : 'Node ' + e.id);
            const x = e.name ? e.x : t ? [['council-rank', t.councilRank, 1]] : s ? [['council-rank', s.councilRank, 0], ['pilot', s.pilot, s.pilotPoints]] : [];
            const level = x.filter(v => v[1] > 0).map(v => `${track(v[0])} ${v[1]}`).join(' and ') || 'none';
            const cost = x.filter(v => v[2] > 0).map(v => `${v[2]} ${track(v[0])} ${v[2] === 1 ? 'point' : 'points'}`).join(', ') || 'no points';
            const cargo = (e.cargo || []).map(c => `${n(c[1])} ${c[0]}`).join(', ');
            return `<tr><td>${esc(name)}</td><td>${esc(why(e))}</td><td>${esc(level)}</td><td>${esc(cost)}${cargo ? `<small> + ${esc(cargo)}</small>` : ''}</td><td class="fs-r">${n(e.atlas === null || e.atlas === undefined ? C4.atlasPerNode : e.atlas)}</td></tr>`;
        }).join('');
        const order = Object.keys(TRACKS);
        const tracks = Object.keys(Object.assign({}, q.levels, q.spend)).filter(t => (q.levels[t] || 0) > 0 || (q.spend[t] || 0) > 0).sort((a, b) => (order.indexOf(a) + 99) % 99 - (order.indexOf(b) + 99) % 99);
        const cards = tracks.map(t => `<div class="fs-card"><small>${esc(track(t))}</small><b>Level ${q.levels[t] || 0}</b><span>${q.spend[t] ? `${q.spend[t]} ${q.spend[t] === 1 ? 'point' : 'points'} to spend` : 'no points to spend'}</span></div>`).join('');
        const fittedRows = fitted.filter(m => m.config !== 'Default').length;

        const needs = q.nodes.length ? `
            <h4 class="fs-h4 fs-h4-gap">What you need to fly it</h4>
            <div class="fs-need-cards">
                ${cards}
                <div class="fs-card"><small>Research nodes</small><b>${q.nodes.length}</b><span>${n(q.atlas)} ATLAS</span></div>
            </div>
            <div class="fs-table-wrap"><table class="fs-table fs-nodes">
                <thead><tr><th>Research node</th><th>Why this fleet needs it</th><th>Level it asks for</th><th>Cost</th><th>ATLAS</th></tr></thead>
                <tbody>${nodeRows}</tbody>
            </table></div>
            <p class="fs-foot">This is the whole path from a new player: every node is listed with the ones it needs first. A level is what a node asks for before you can buy it; points are what it costs on that track.${q.complete ? ' Hull sizes, fleet size and what each configuration asks for all come from the chain\'s ship and research tables.' : ' What the configurations themselves ask for (weapons, components) could not be loaded, so only fleet size and hull size are listed.'}</p>`
            : q.complete
                ? `<p class="fs-none-needed"><b>No research needed.</b> A new player can fly ${q.largest ? `${esc(q.largest)} hulls` : 'these hulls'}${fittedRows ? `, has ${n(C4.startCap)} fleet points, and the configurations chosen ask for no research` : ` and has ${n(C4.startCap)} fleet points`}.</p>`
                : `<p class="fs-none-needed"><b>No fleet-size or hull-size research needed.</b> What the configurations themselves ask for (weapons, components) could not be loaded, so this is not the whole answer.</p>`;
        const unknownSizes = q.unknown.length ? `<p class="fs-verdict fs-bad">Row ${q.unknown.map(i => i + 1).join(', ')}: no point value is known for this hull size, so the points above leave it out.</p>` : '';

        return `
            <div class="fs-needs" id="fleetSimNeeds">
                <h4>Fleet points and research (C4 rules)</h4>
                <p class="fs-verdict ${cls}">${verdict}</p>
                ${unknownSizes}
                <div class="fs-meter" role="img" aria-label="${n(q.points)} of ${n(max)} fleet points"><i class="${cls}" style="width:${pct.toFixed(1)}%"></i></div>
                <div class="fs-ladder" aria-label="Fleet point caps by Fleet Size tier">${ladder}</div>
                <div class="fs-table-wrap fs-points-wrap"><table class="fs-table fs-points">
                    <thead><tr><th></th><th>Ship</th><th>Size</th><th>Points each</th><th>How many</th><th>Points</th></tr></thead>
                    <tbody>${pointRows}<tr class="fs-total"><td></td><td colspan="4">One fleet</td><td class="fs-r"><b>${n(q.points)}</b></td></tr></tbody>
                </table></div>
                ${needs}
                <p class="fs-foot">The cap is per fleet. Points by hull size: XXS 1, XS 4, Small 9, Medium 16, Large 25, Capital 36, Commander 49, Titan 128. Caps, nodes and levels are the chain's research table; the points of XXS to Large are confirmed by the fleets on chain.${unconfirmed ? ' The points of Capital, Commander and Titan hulls come from the game\'s export and no fleet on chain is close enough to its cap to confirm them.' : ''}</p>
            </div>`;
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
