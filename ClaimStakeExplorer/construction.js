// construction.js - the Stake Builder (2026-09-30). Pick a planet, pick the stake tier you will buy, place buildings on
// an isometric hex pad (Blender-rendered tiles, Images/stake/), watch slots / power / crew, read the bill of materials
// and the production ledger, then play the construction sequence. Replaces the 2025 GaliaViewer port.
//
// Rules the data does not state (owner-confirmed, see the star-atlas-sage-research skill):
//   - a stake is bought per tier and holds buildings UP TO its tier (2026-12-04, the chain's rule: a building stands where
//     the stake's tier >= its minimum tier and its required tags are provided; tags are cumulative by tier, so a tier-K
//     extractor needs an extraction hub of tier K or higher). The export's "-tN" upgrade-path tags are ignored.
//   - every figure a building has on chain (slots, power, crew, storage, build time, rates, cost) comes from
//     Data/stake-chain-data.js (window.stakeChain, generated from the on-chain table); a building it lacks, or a page
//     without the bundle, keeps the export's values and says so
//   - asteroid belts cannot hold a stake (no central hub exists for them)
//   - a processor needs on the planet only the ONE resource its chain row names as a required tag (id >= 300, e.g.
//     Conductive Alloy Processor: Copper Ore); most name none and stand anywhere their hub does. Its other inputs are
//     hauled in or made on the stake (the amber "chain" state, status()); a cargo is shown under the chain's name
// Fill processing line (2026-12-06): pick an output the planet's processors may make and the builder places the
// processing hub, the processors, and the power plants and crew quarters they need, by one rule (fillLine below: most
// units per hour per crew, then fewest crew, then fewest slots); what may stand where is status(), as for any building.
// Readouts sit in the bill card; "One full store of inputs lasts" needs Data/stake-processors-data.js (cargo sizes).
// Test/stake-builder-line-check.js.
// The plan's output (2026-12-07): the chain's rules through Utils/StakeOutput.js with Data/stake-bodies-data.js - the
// planet's richness and ceiling, processors after it, fuel - see production(); base rates, said in one line, without them.
// Test/stake-builder-onchain-check.js (OUT: every complete live stake reproduces its stored rows; UN: plans built there).
// Slots per tier come from claimStakeDefinitions (65 / 487 / 2,049 / 6,251 / 15,553). Power is the signed sum of
// every building's power (the central hub supplies +100 at T1). Crew: neededCrew must fit in crewSlots.
(function () {
    'use strict';

    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const slug = n => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const num = (v, d) => (typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: d == null ? (v && Math.abs(v) < 0.01 ? 4 : 3) : d }) : '0');
    // a richness for display: the bodies bundle holds decimals, but the chain's own form is the U16F48 integer as a string
    // (round(decimal x 2^48)); either way the page shows the decimal, never the 15-digit integer
    const richNum = v => (typeof v === 'string' && /^\d{1,25}$/.test(v) ? +(Number(BigInt(v)) / 2 ** 48).toFixed(6) : Number(v));
    const T = window.StakeTiles;
    const kindOf = T.kindOf, KIND_LABEL = T.KIND_LABEL, KIND_GROUP = T.KIND_GROUP;

    const CAT_TAG = ['terrestrial-planet', 'volcanic-planet', 'barren-planet', 'asteroid-belt', 'gas-giant-planet', 'ice-giant-planet', 'dark-planet', 'oceanic-planet'];
    const CAT_NAME = ['Terrestrial', 'Volcanic', 'Barren', 'Asteroid Belt', 'Gas Giant', 'Ice Giant', 'Dark', 'Oceanic'];
    const CAT_COLOR = ['#3fae79', '#e2512b', '#b7a58a', '#9a9a9a', '#d99a4e', '#7fd0ff', '#6b70b8', '#2f8cff'];
    const FACTION = ['oni', 'mud', 'ustur'];
    const FACTION_LABEL = { oni: 'ONI', mud: 'MUD', ustur: 'USTUR' };
    const factionTags = b => (b.requiredTags || []).filter(t => FACTION.includes(t));
    const factionOK = (b, pg) => { const f = factionTags(b); return !f.length || f.some(t => pg.has(t)); };
    const HUB_FOR = {
        'enables-extractors': 'extraction_hub', 'enables-processors': 'processing_hub', 'storage-hub': 'storage_hub',
        'enables-storage-modules': 'storage_hub', 'enables-organic-extractors': 'farm_hub', 'enables-plant-extractors': 'farm_hub',
        'enables-biomass-extractor': 'farm_hub', 'enables-food-processor': 'farm_hub'
    };
    // What a building of each kind ENABLES on a per-tier stake. The export only puts the enables-* tags on the
    // tier-1 hubs (its upgrade-path model); a stake bought at tier N holds tier-N hubs, so the grants follow the kind.
    const KIND_GRANTS = {
        central_hub: ['enables-processing-hub', 'enables-storage-hub', 'enables-extraction-hub', 'enables-farm-hub', 'enables-crew-quarters', 'enables-power-plant'],
        cultivation_hub: ['enables-processing-hub', 'enables-storage-hub', 'enables-extraction-hub', 'enables-farm-hub', 'enables-crew-quarters', 'enables-power-plant'],
        extraction_hub: ['enables-extractors'], processing_hub: ['enables-processors'], storage_hub: ['storage-hub', 'enables-storage-modules'],
        farm_hub: ['enables-organic-extractors', 'enables-biomass-extractor', 'enables-food-processor', 'enables-plant-extractors']
    };
    const PARENT_HUB = { extractor: 'extraction_hub', processor: 'processing_hub', storage_module: 'storage_hub', farm: 'farm_hub' };
    // THE CHAIN DECIDES WHICH HUB A BUILDING NEEDS (2026-11-29, owner rule: on chain is always right). HUB_FOR above
    // reads the export's descriptive tags and is wrong for 200 of 1,625 buildings (a farm hub for the Food Processor,
    // the Biomass Extractor and Farm and every cultivation plant building; a storage hub for a Storage Module). The
    // runtime tags the chain enforces are in c4_runtime.required_tags (identical to the on-chain table for all 1,625:
    // Test/stake-chain-parity-check.js): 20-24 extraction hub, 30-34 processing hub, 40-44 farm hub (no building asks
    // for one), 50-54 storage hub. null = no runtime block on this building: the descriptive tags decide, as before.
    const RT_HUB = id => (id >= 20 && id <= 24 ? 'extraction_hub' : id >= 30 && id <= 34 ? 'processing_hub' : id >= 40 && id <= 44 ? 'farm_hub' : id >= 50 && id <= 54 ? 'storage_hub' : null);
    const hubsNeeded = b => (b && b.c4_runtime ? Array.from(new Set((b.c4_runtime.required_tags || []).map(RT_HUB).filter(Boolean))) : null);
    // the runtime tags themselves: the chain bundle's first, else the export's copy (equal for all 1,625 on 2026-11-29)
    const reqTags = b => (b && b.chainReq) || (b && b.c4_runtime ? b.c4_runtime.required_tags || [] : null);
    const provTags = b => (b && b.chainProv) || (b && b.c4_runtime && b.c4_runtime.added_tags) || [];
    const HUB_CELL = { extraction_hub: [1, -1], processing_hub: [-1, 1], storage_hub: [1, 0], farm_hub: [-1, 0], power_plant: [0, -1], crew_quarters: [0, 1] };
    const GROUPS = [['all', 'All'], ['hubs', 'Hubs'], ['extractors', 'Extractors'], ['processors', 'Processors'], ['farms', 'Farms'], ['support', 'Support']];
    const BUILD_RANK = { central_hub: 0, cultivation_hub: 0, power_plant: 1, crew_quarters: 1, extraction_hub: 2, processing_hub: 2, storage_hub: 2, farm_hub: 2 };
    const STORE_KEY = 'csx.stakePlan';
    // FUEL IS A STAKE RULE, NOT A BUILDING FIGURE. The chain's netResourceProduction carries no Fuel; a stake burns 1 Fuel
    // per 500 units of its CAPPED raw extraction, rounded up per 1,024 s (processor output is not counted). The rule, with
    // richness, the planet's ceiling and processors, lives in Utils/StakeOutput.js (2026-12-07, 461 of 461 live stakes
    // exact: Test/stake-output-check.js) and production() uses it. fuelBurn() is the same rule on BASE rates, for a page
    // without that module or Data/stake-bodies-data.js (production() mode 'base', which says so).
    // Test/stake-builder-chain-rules-check.js re-measures the rule on Data/c4-live/latest.json.
    const FUEL_DIVISOR = 500, FUEL_WINDOW_S = 1024;
    const fuelBurn = out => (out > 0 ? Math.ceil(Math.round(out * FUEL_WINDOW_S) / FUEL_DIVISOR) / FUEL_WINDOW_S : 0);

    // ---- the processing line (2026-12-06): the one rule "Fill processing line" places by. Pure: numbers in, numbers out.
    // o = { slotsMax, base: the stake's own hub {slots, power, crew, crewSlots},
    //       procs: [{ perSecond, crew, power, slots, hubs: [index into o.hubs this processor may stand under] }],
    //       hubs / plants / quarters: [{ slots, power, crew, crewSlots }] }   power is signed: > 0 made, < 0 drawn.
    // Over every processor, processing hub, power plant tier and crew quarters tier, and every processor count that fits
    // the slots, the least support that makes power >= 0 and crew housed >= crew needed; then the best by: most units
    // per hour per crew on the stake, tie -> fewest crew, tie -> fewest slots. Returns null when nothing fits.
    const fillLine = o => {
        const none = { slots: 0, power: 0, crew: 0, crewSlots: 0, none: true };
        const plants = [none].concat(o.plants || []), quarters = [none].concat(o.quarters || []);
        let best = null;
        const better = (c, b) => {
            if (!b) return true;
            const x = c.perHour * b.crew, y = b.perHour * c.crew;   // ratio compare without dividing
            if (Math.abs(x - y) > 1e-9 * Math.max(Math.abs(x), Math.abs(y))) return x > y;
            return c.crew !== b.crew ? c.crew < b.crew : c.slots < b.slots;
        };
        (o.procs || []).forEach((P, pi) => (P.hubs || []).forEach(hi => {
            const H = o.hubs[hi];
            if (!(P.slots > 0) || !(P.perSecond > 0)) return;
            for (let n = 1; ; n++) {
                const s0 = o.base.slots + H.slots + n * P.slots;
                if (s0 > o.slotsMax) break;
                const p0 = o.base.power + H.power + n * P.power, c0 = o.base.crew + H.crew + n * P.crew, cap0 = o.base.crewSlots + H.crewSlots;
                plants.forEach((PL, li) => {
                    quarters.forEach((Q, qi) => {
                        const plantsFor = m => { const pw = p0 + m * Q.power; return pw >= 0 ? 0 : PL.none || !(PL.power > 0) ? Infinity : Math.ceil(-pw / PL.power - 1e-9); };
                        let m = 0;
                        if (!Q.none) { if (!(Q.crewSlots > 0)) return; const k = plantsFor(0); if (k === Infinity) return; m = Math.max(0, Math.ceil((c0 + k * PL.crew - cap0) / Q.crewSlots - 1e-9)); }
                        for (; ; m++) {
                            const k = plantsFor(m); if (k === Infinity) return;
                            const slots = s0 + k * PL.slots + m * Q.slots; if (slots > o.slotsMax) return;
                            const crew = c0 + k * PL.crew, cap = cap0 + m * Q.crewSlots;
                            if (cap >= crew) {
                                if (k === 0 && !PL.none) return;          // the same layout is counted under "no plant" (quarters can
                                                                          // turn power negative, so a plant is tried at every count)
                                const c = { proc: pi, n, hub: hi, plant: PL.none ? -1 : li - 1, plants: k, quarters: m, quarter: Q.none ? -1 : qi - 1,
                                    crew, crewSlots: cap, slots, power: p0 + m * Q.power + k * PL.power, perHour: n * P.perSecond * 3600 };
                                if (m === 0 && !Q.none) return;           // likewise "no quarters"
                                if (better(c, best)) best = c;
                                return;
                            }
                            if (Q.none) return;
                        }
                    });
                });
            }
        }));
        return best;
    };
    window.StakeLine = { fill: fillLine };

    // ---- pad geometry (pointy-top axial hexes, squashed by the tile camera's elevation)
    const R = 54, RINGS = 3, SQRT3 = Math.sqrt(3);
    const SQ = T.squash();
    const STAGE_W = 700, STAGE_H = 420, CX = STAGE_W / 2, CY = 250;
    // k = the drawing scale of the pad: 1 for the 37-cell pad (RINGS rings), smaller for a pad grown by whole rings so
    // that it still fits the same stage (a pad of n rings is 2n+1 cells across)
    const toScreen = (q, r, k) => { k = k || 1; return [CX + k * R * SQRT3 * (q + r / 2), CY + k * R * 1.5 * r * SQ]; };
    const MAX_RINGS = 40;
    const cellsOf = n => 3 * n * (n + 1) + 1;                           // 37 for 3 rings, 61 for 4, 91 for 5
    const ringsFor = count => { let n = RINGS; while (n < MAX_RINGS && cellsOf(n) < count) n++; return n; };
    const padScale = n => (n <= RINGS ? 1 : (2 * RINGS + 1) / (2 * n + 1));
    const ringsOf = plan => { const n = plan && plan.rings; return Number.isInteger(n) && n >= RINGS && n <= MAX_RINGS ? n : RINGS; };
    const spiralCache = new Map();
    const spiralOf = rings => {
        if (spiralCache.has(rings)) return spiralCache.get(rings);
        const cells = [[0, 0]];
        const dirs = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
        for (let n = 1; n <= rings; n++) {
            let q = 0, r = -n;
            for (let side = 0; side < 6; side++) {
                for (let i = 0; i < n; i++) { cells.push([q, r]); q += dirs[side][0]; r += dirs[side][1]; }
            }
        }
        spiralCache.set(rings, cells);
        return cells;
    };
    const hexPoints = (cx, cy, k) => { k = k || 1; const pts = []; for (let i = 0; i < 6; i++) { const a = Math.PI / 180 * (60 * i - 30); pts.push((cx + k * R * Math.cos(a)).toFixed(1) + ',' + (cy + k * R * Math.sin(a) * SQ).toFixed(1)); } return pts.join(' '); };
    const gridHTML = rings => { const k = padScale(rings); return spiralOf(rings).map(([q, r]) => { const [x, y] = toScreen(q, r, k); return `<polygon class="cell" data-q="${q}" data-r="${r}" points="${hexPoints(x, y, k)}"/>`; }).join(''); };

    // ---- data
    const StakeData = {
        ready: false,
        init() {
            if (this.ready) return;
            // the export's buildings, each overlaid with the chain's figures when Data/stake-chain-data.js is loaded
            // (owner rule 2026-11-29: the chain is always right). Matched by name + " Tier " + tier, as the tests do.
            const exp = (window.rawBuildingData && window.rawBuildingData.buildings) || [];
            const sc = window.stakeChain && window.stakeChain.buildings ? window.stakeChain : null;
            this.chain = sc ? { readAt: (sc.meta && sc.meta.chainReadAt) || '', matched: 0, missed: [] } : null;
            this.chainName = new Map();   // cargo slug -> the chain's own cargo name (5 chain cargos are not in resources-data)
            this.buildings = sc ? exp.map(b => this.overlay(b, sc.buildings)) : exp;
            // tag -> the lowest tier of a building that provides it (the chain's tags are cumulative by tier)
            this.provTier = new Map();
            this.buildings.forEach(b => provTags(b).forEach(t => { if (!this.provTier.has(t) || b.tier < this.provTier.get(t)) this.provTier.set(t, b.tier); }));
            // the stake-kind tags: what the hub that comes with a stake requires beyond its planet type (8 standard, 9 cultivation)
            this.stakeTags = new Set();
            this.buildings.forEach(b => { if (b.comesWithStake) (reqTags(b) || []).forEach(t => { if (!(t >= 0 && t < CAT_TAG.length)) this.stakeTags.add(t); }); });
            // cargo tag -> resource, read off the extractors (one resource extracted, one cargo tag required)
            this.cargoRes = new Map();
            // and off the one-input processors (Zinc Processor: Zinc Ore, whose extractor names no single cargo)
            this.buildings.forEach(b => { const e = Object.keys(b.resourceExtractionRate || {}), c = (reqTags(b) || []).filter(t => this.cargoTag(t)); if (!b.comesWithStake && e.length === 1 && c.length === 1) this.cargoRes.set(c[0], e[0]); });
            this.buildings.forEach(b => { const i = this.inputs(b), c = (reqTags(b) || []).filter(t => this.cargoTag(t)); if (!b.comesWithStake && i.length === 1 && c.length === 1 && !this.cargoRes.has(c[0])) this.cargoRes.set(c[0], i[0]); });
            const defs = (window.rawBuildingData && window.rawBuildingData.claimStakeDefinitions) || [];
            this.slots = { standard: {}, cultivation: {} };
            defs.forEach(d => { const k = d.id.startsWith('cultivation') ? 'cultivation' : 'standard'; this.slots[k][d.tier] = d.slots; });
            [1, 2, 3, 4, 5].forEach(t => { this.slots.standard[t] = this.slots.standard[t] || [65, 487, 2049, 6251, 15553][t - 1]; this.slots.cultivation[t] = this.slots.cultivation[t] || this.slots.standard[t]; });
            this.res = new Map(((window.resourcesData && window.resourcesData.resources) || []).map(r => [r.id, r]));
            this.systems = ((window.planetData && window.planetData.mapData) || []).filter(s => s.planets && s.planets.length);
            this.maxRich = new Map();
            this.planets = [];
            this.systems.forEach(s => s.planets.forEach((p, i) => {
                (p.resources || []).forEach(r => { const k = slug(r.name); if ((this.maxRich.get(k) || 0) < r.richness) this.maxRich.set(k, r.richness); });
                this.planets.push({ key: s.key + ':' + i, system: s, planet: p, index: i, cat: p.type % 8, faction: FACTION[Math.floor(p.type / 8)] || 'oni', deposits: (p.resources || []).length });
            }));
            this.ready = true;
        },
        // a tag no building and no stake provides and that is not a planet type: a cargo the planet must hold
        cargoTag(t) { return !this.provTier.has(t) && !this.stakeTags.has(t) && !(t >= 0 && t < CAT_TAG.length); },
        overlay(b, cb) {
            const key = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
            const c = cb[key(b.name + ' Tier ' + b.tier)] || cb[key(b.name)];
            if (!c) { this.chain.missed.push(b.id); return Object.assign({}, b, { chain: false }); }
            this.chain.matched++;
            const per = (list, f) => { const o = {}; (list || []).forEach(x => { const k = slug(x.r); if (!this.chainName.has(k)) this.chainName.set(k, String(x.r)); o[k] = (o[k] || 0) + f(x); }); return o; };
            // never blank a key the chain does not carry: the chain's rows carry no Fuel (a stake-level rule, compute()),
            // so the export's fuel figure stays on the building, marked as the export's
            const rate = per(c.net, x => Number(x.ps)), rateFromExport = [];
            if (b.resourceRate && b.resourceRate.fuel != null && rate.fuel == null) { rate.fuel = b.resourceRate.fuel; rateFromExport.push('fuel'); }
            const o = Object.assign({}, b, {
                chain: true, chainId: c.id, chainReq: c.req || [], chainProv: c.prov || [],
                // the chain's own rows under the chain's cargo names, for StakeOutput (production(): rate.raw = ps x 1,024)
                chainExtract: (c.extract || []).slice(), chainNet: (c.net || []).slice(),
                slots: Number(c.slots), power: Number(c.power), neededCrew: Number(c.neededCrew), crewSlots: Number(c.crewSlots),
                storage: Number(c.storage), constructionTime: Number(c.buildSeconds),
                resourceExtractionRate: per(c.extract, x => Number(x.ps)), resourceRate: rate, rateFromExport
            });
            // the same-named Storage Modules (one chain row per planet type, the row does not say which) differ only in
            // cost; the bundle lists them as variants. The variant whose materials are the export building's materials is
            // this planet type's row; when none or several fit, the export's per-planet cost stays (and the tip says so)
            let cost = c.cost;
            if (Array.isArray(c.variants) && c.variants.length > 1) {
                const want = Object.keys(b.constructionCost || {}).sort().join('|');
                const fit = c.variants.filter(v => (v.cost || []).map(x => slug(x.r)).sort().join('|') === want);
                cost = fit.length === 1 ? fit[0].cost : null;
                if (fit.length === 1) o.chainId = fit[0].id;
            }
            if (Array.isArray(cost)) o.constructionCost = per(cost, x => Number(x.q)); else o.costFromExport = true;
            return o;
        },
        // a cargo a chain row names is shown under the CHAIN's name (owner rule: the chain is the authority). The export
        // names two of them otherwise (2026-12-06): 'gold' "Conductive Alloy" (chain: Gold, made by the Conductive Alloy
        // Processor) and 'resonium' "Lunar Resonator" (chain: Resonium). Every reader goes through here: catalogue,
        // ledger, bill, tips, flows, status texts and the processing line.
        resName(id) { if (!this.ready) this.init(); if (this.chainName && this.chainName.has(id)) return this.chainName.get(id); const r = this.res.get(id); return r ? r.name : id.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); },
        resTier(id) { if (!this.ready) this.init(); const r = this.res.get(id); return r ? r.tier : null; },
        resCat(id) { if (!this.ready) this.init(); const r = this.res.get(id); return r ? r.category : ''; },
        // a building's own rates: a key kept from the export beside the chain's figures (rateFromExport: the fuel, a stake
        // rule on chain - compute()) is not one of them (review 2026-12-04: the tip showed it as a chain figure)
        rates(b) { const x = b.rateFromExport || []; return Object.entries(b.resourceRate || {}).filter(([k]) => !x.includes(k)); },
        inputs(b) { return this.rates(b).filter(([, v]) => v < 0).map(([k]) => k); },
        outputs(b) { return this.rates(b).filter(([, v]) => v > 0).map(([k]) => k).concat(Object.keys(b.resourceExtractionRate || {})); }
    };
    window.StakeData = StakeData;

    // ---- the builder
    class StakeBuilder {
        constructor(root) {
            this.root = root;
            this.plan = null;              // { key, system, planet, index, tier, kind, items: [{uid, b, cell}] }
            this.uid = 0;
            this.filters = { q: '', factions: new Set(), cats: new Set() };
            this.cat = { q: '', group: 'all', tier: null };   // tier: null = the stake's own tier (the page opens as before), 'all', or 1..5
            this.listLimit = 60;
            this.sequence = null;
            StakeData.init();
            this.mine = { ready: false, latest: null, bodies: null, stakes: [], why: '', profile: null };   // the visitor's own C4 claim stakes
            this.gridRings = RINGS;        // the rings the drawn grid has (renderPad redraws it when a plan needs another count)
            this.pendingStake = null;      // ?stake= waiting for the C4 read
            this.renderShell();
            this.bind();
            this.renderMine(); this.initMine();
            this.renderPlanetList();
            this.restore();
            this.renderAll();
            T.ready.then(() => this.renderPad());
        }

        // ------------------------------------------------------------------ shell
        renderShell() {
            this.root.innerHTML = `
            <div class="sb">
                <aside class="sb-side">
                    <div class="sb-mine" id="sbMine"></div>
                    <div class="sb-side-head"><h3>Planet</h3><span class="sb-count" id="sbPlanetCount"></span></div>
                    <input type="text" id="sbSearch" class="sb-input" placeholder="System or planet name" autocomplete="off">
                    <div class="chips" id="sbFactions">${FACTION.map(f => `<button type="button" class="chip f-${f}" data-f="${f}">${FACTION_LABEL[f]}</button>`).join('')}</div>
                    <div class="chips" id="sbCats">${CAT_NAME.map((n, i) => i === 3 ? '' : `<button type="button" class="chip" data-c="${i}" style="--c:${CAT_COLOR[i]}"><i></i>${n}</button>`).join('')}</div>
                    <div class="sb-planets" id="sbPlanets"></div>
                </aside>
                <section class="sb-main">
                    <div class="sb-top">
                        <div class="sb-planet-card" id="sbPlanetCard"></div>
                        <div class="sb-stake" id="sbStake"></div>
                        <div class="sb-gauges" id="sbGauges"></div>
                    </div>
                    <div class="sb-pad-wrap" id="sbPadWrap">
                        <div class="sb-pad-bar">
                            <div class="sb-pad-title"><b id="sbPadTitle">Stake pad</b><span id="sbPadSub"></span></div>
                            <div class="sb-pad-actions">
                                <button type="button" class="sb-btn" data-act="construct" title="Play the construction sequence">&#x25B6; Construct facility</button>
                                <button type="button" class="sb-btn ghost" data-act="export">Export PNG</button>
                                <button type="button" class="sb-btn ghost danger" data-act="clear">Clear</button>
                            </div>
                        </div>
                        <div class="sb-stage-box" id="sbStageBox">
                            <div class="sb-stage" id="sbStage" style="width:${STAGE_W}px;height:${STAGE_H}px">
                                <svg class="sb-grid" viewBox="0 0 ${STAGE_W} ${STAGE_H}" width="${STAGE_W}" height="${STAGE_H}" aria-hidden="true">${gridHTML(RINGS)}</svg>
                                <svg class="sb-flow" viewBox="0 0 ${STAGE_W} ${STAGE_H}" width="${STAGE_W}" height="${STAGE_H}" aria-hidden="true"></svg>
                                <div class="sb-tiles" id="sbTiles"></div>
                                <div class="sb-empty" id="sbEmpty"><b>Pick a planet</b><span>The pad opens on any planet that can hold a claim stake.</span></div>
                            </div>
                            <div class="sb-build-strip" id="sbStrip" hidden></div>
                        </div>
                        <div class="sb-legend">
                            <span><i style="--c:#4fd8ff"></i>hub</span><span><i style="--c:#ff9a3c"></i>extractor</span><span><i style="--c:#b48cff"></i>processor</span><span><i style="--c:#ffd36b"></i>storage</span><span><i style="--c:#7ee8a4"></i>farm</span><span class="flowkey"><svg width="34" height="10"><path d="M1 5 H33" class="flow"/></svg>resource chain</span>
                        </div>
                    </div>
                    <div class="sb-charts" id="sbCharts"></div>
                </section>
                <aside class="sb-cat">
                    <div class="sb-side-head"><h3>Catalogue</h3><span class="sb-count" id="sbCatCount"></span></div>
                    <input type="text" id="sbCatSearch" class="sb-input" placeholder="Search buildings" autocomplete="off">
                    <div class="chips" id="sbGroups">${GROUPS.map(([k, n]) => `<button type="button" class="chip${k === 'all' ? ' on' : ''}" data-g="${k}">${n}</button>`).join('')}</div>
                    <div class="chips sb-tierf" id="sbTierF" title="Building tier shown (the stake holds every tier up to its own)"></div>
                    <div class="sb-cat-list" id="sbCatList"></div>
                </aside>
            </div>
            <div class="sb-tip" id="sbTip" hidden></div>
            <div class="sb-toast" id="sbToast" hidden></div>`;
            this.$ = id => this.root.querySelector('#' + id) || document.getElementById(id);
        }

        bind() {
            const root = this.root;
            const snd = (n) => { if (window.spaceSounds && window.spaceSounds[n]) window.spaceSounds[n](); };
            this.$('sbSearch').addEventListener('input', e => { this.filters.q = e.target.value.trim().toLowerCase(); this.listLimit = 60; this.renderPlanetList(); });
            this.$('sbFactions').addEventListener('click', e => { const c = e.target.closest('[data-f]'); if (!c) return; const f = c.dataset.f; this.filters.factions.has(f) ? this.filters.factions.delete(f) : this.filters.factions.add(f); c.classList.toggle('on'); snd('select'); this.listLimit = 60; this.renderPlanetList(); });
            this.$('sbCats').addEventListener('click', e => { const c = e.target.closest('[data-c]'); if (!c) return; const k = +c.dataset.c; this.filters.cats.has(k) ? this.filters.cats.delete(k) : this.filters.cats.add(k); c.classList.toggle('on'); snd('select'); this.listLimit = 60; this.renderPlanetList(); });
            this.$('sbPlanets').addEventListener('click', e => {
                const more = e.target.closest('[data-more]'); if (more) { this.listLimit += 120; this.renderPlanetList(); return; }
                const row = e.target.closest('[data-key]'); if (!row || row.classList.contains('belt')) return;
                snd('click'); this.selectPlanet(row.dataset.key);
            });
            this.$('sbMine').addEventListener('click', e => { const r = e.target.closest('[data-stake]'); if (!r || r.disabled) return; snd('click'); this.loadStake(r.dataset.stake); });
            this.$('sbStake').addEventListener('click', e => {
                const t = e.target.closest('[data-tier]'); if (t) { snd('select'); this.setTier(+t.dataset.tier); return; }
                const k = e.target.closest('[data-kind]'); if (k) { snd('select'); this.setKind(k.dataset.kind); return; }
                const l = e.target.closest('[data-line]'); if (l && !l.disabled) { snd('click'); this.fillLineFor(this.lineSel); }
            });
            this.$('sbStake').addEventListener('change', e => {
                if (e.target.id !== 'sbLineOut') return;
                this.lineSel = e.target.value; snd('select');
                const btn = this.$('sbStake').querySelector('[data-line]'); if (btn) btn.disabled = !this.lineSel;
            });
            this.$('sbCatSearch').addEventListener('input', e => { this.cat.q = e.target.value.trim().toLowerCase(); this.renderCatalogue(); });
            this.$('sbGroups').addEventListener('click', e => { const c = e.target.closest('[data-g]'); if (!c) return; this.cat.group = c.dataset.g; this.$('sbGroups').querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === c)); snd('select'); this.renderCatalogue(); });
            this.$('sbTierF').addEventListener('click', e => { const c = e.target.closest('[data-ft]'); if (!c) return; this.cat.tier = c.dataset.ft === 'all' ? 'all' : +c.dataset.ft; snd('select'); this.renderCatalogue(); });
            const list = this.$('sbCatList');
            list.addEventListener('click', e => {
                const add = e.target.closest('[data-add]'); if (add) { e.stopPropagation(); this.addBuilding(add.dataset.add, true); return; }
                const card = e.target.closest('[data-id]'); if (card) this.showTip(card.dataset.id, e.clientX, e.clientY, null);
            });
            list.addEventListener('mouseover', e => { const card = e.target.closest('[data-id]'); this.hotDeposits(card ? this.byId(card.dataset.id) : null); });
            list.addEventListener('mouseleave', () => this.hotDeposits(null));
            this.$('sbTiles').addEventListener('click', e => { const t = e.target.closest('[data-uid]'); if (!t) return; snd('click'); const it = this.plan.items.find(i => i.uid === +t.dataset.uid); if (it) this.showTip(it.b.id, e.clientX, e.clientY, it); });
            root.querySelector('.sb-pad-actions').addEventListener('click', e => {
                const b = e.target.closest('[data-act]'); if (!b) return;
                ({ construct: () => this.construct(), export: () => this.exportPNG(), clear: () => this.clear() })[b.dataset.act]();
            });
            const tip = this.$('sbTip');
            tip.addEventListener('click', e => {
                const a = e.target.closest('[data-tip]'); if (!a) return;
                if (a.dataset.tip === 'close') this.hideTip();
                else if (a.dataset.tip === 'add') { this.addBuilding(a.dataset.id, true); this.hideTip(); }
                else if (a.dataset.tip === 'remove') { this.removeItem(+a.dataset.uid); this.hideTip(); }
                else if (a.dataset.tip === 'recipe') { if (window.ConstructionUtils) ConstructionUtils.openRecipeExplorer(a.dataset.name, +a.dataset.tier); }
            });
            document.addEventListener('keydown', e => { if (e.key === 'Escape') { this.hideTip(); this.stopSequence(); } });
            document.addEventListener('click', e => { if (!tip.hidden && !tip.contains(e.target) && !e.target.closest('[data-id],[data-uid]')) this.hideTip(); });
            document.addEventListener('visibilitychange', () => { this.$('sbStage').classList.toggle('paused', document.hidden); });
            const fit = () => { const box = this.$('sbStageBox'); const s = Math.min(1, (box.clientWidth - 8) / STAGE_W); this.$('sbStage').style.transform = `scale(${s})`; box.style.height = Math.round(STAGE_H * s) + 'px'; };
            this.fit = fit;
            window.addEventListener('resize', fit);
            fit();
        }

        byId(id) { return StakeData.buildings.find(b => b.id === id); }

        // --------------------------------------------------------------- planets
        filteredPlanets() {
            const f = this.filters;
            return StakeData.planets.filter(p => {
                if (f.factions.size && !f.factions.has(p.faction)) return false;
                if (f.cats.size && !f.cats.has(p.cat)) return false;
                if (f.q) { const s = p.system; if (!(String(p.planet.name || '').toLowerCase().includes(f.q) || String(s.name || '').toLowerCase().includes(f.q) || String(s.key || '').toLowerCase().includes(f.q))) return false; }
                return true;
            });
        }

        renderPlanetList() {
            const all = this.filteredPlanets();
            const shown = all.slice(0, this.listLimit);
            const cur = this.plan && this.plan.key;
            this.$('sbPlanetCount').textContent = `${all.length.toLocaleString()} of ${StakeData.planets.length.toLocaleString()}`;
            this.$('sbPlanets').innerHTML = shown.map(p => {
                const belt = p.cat === 3;
                return `<button type="button" class="sb-prow${belt ? ' belt' : ''}${p.key === cur ? ' on' : ''}" data-key="${esc(p.key)}" ${belt ? 'title="Asteroid belts cannot hold a claim stake (no central hub exists for them)"' : ''}>
                    <i class="pdot" style="--c:${CAT_COLOR[p.cat]}"></i>
                    <span class="pn">${esc(p.planet.name || 'Planet ' + (p.index + 1))}</span>
                    <span class="ps">${esc(p.system.name || p.system.key)}</span>
                    <span class="pb"><em class="f-${p.faction}">${FACTION_LABEL[p.faction]}</em><em>${CAT_NAME[p.cat]}</em>${belt ? '<em class="no">no stake</em>' : `<em>${p.deposits} deposits</em>`}</span>
                </button>`;
            }).join('') + (all.length > shown.length ? `<button type="button" class="sb-more" data-more>Show more (${(all.length - shown.length).toLocaleString()} left)</button>` : '');
        }

        selectPlanet(key) {
            this.pendingStake = null;   // the visitor chose something while a ?stake= link waited for the C4 read: their choice stands
            const p = StakeData.planets.find(x => x.key === key);
            if (!p || p.cat === 3) return;
            const tier = this.plan ? this.plan.tier : 1, kind = this.plan ? this.plan.kind : 'standard';
            this.plan = { key, system: p.system, planet: p.planet, index: p.index, tier, kind, items: [] };
            this.addStakeBuildings();
            this.hideTip(); this.stopSequence();
            this.renderPlanetList(); this.renderMine();
            this.renderAll();
            this.save();
        }

        setTier(tier) {
            if (!this.plan || this.plan.tier === tier) return;
            // a building AT the old stake tier follows the stake up and down; one below it keeps its tier when the new stake
            // holds it and comes down to the new tier when it does not (review 2026-12-04: T3 -> T1 -> T3 came back all T1)
            const from = this.plan.tier;
            const rank = b => (BUILD_RANK[kindOf(b)] != null ? BUILD_RANK[kindOf(b)] : 3);   // hubs first: a dependent finds its hub placed
            const old = this.plan.items.filter(i => !i.b.comesWithStake).sort((a, b) => rank(a.b) - rank(b.b) || a.uid - b.uid).map(i => {
                const to = i.b.tier === from || i.b.tier > tier ? tier : i.b.tier;
                return { id: to === i.b.tier ? i.b.id : i.b.id.replace(/-t\d$/, '-t' + to), moved: to !== i.b.tier };
            });
            this.plan.tier = tier; this.plan.items = []; this.cat.tier = null; delete this.plan.onChain; delete this.plan.rings; this.renderMine();
            this.addStakeBuildings();
            let kept = 0, moved = 0, merged = 0;
            old.forEach(o => {
                const b = this.byId(o.id);
                // a hub whose every tag the hubs already placed provide adds nothing (review 2026-12-04: T3 -> T1 turned an
                // Extraction Hub T1 and an Extraction Hub T3 into two Extraction Hub T1)
                const pt = b && BUILD_RANK[kindOf(b)] === 2 ? provTags(b) : [];
                if (pt.length) { const have = this.ctx().tags; if (pt.every(t => have.has(t))) { merged++; return; } }
                if (b && this.catalogue().includes(b) && this.addBuilding(o.id, false)) { kept++; if (o.moved) moved++; }
            });
            const lost = old.length - kept - merged, said = [];
            if (kept) said.push(kept + ' building' + (kept > 1 ? 's' : '') + ' carried over' + (moved ? ', ' + moved + ' changed tier' : ''));
            if (merged) said.push(merged + ' duplicate hub' + (merged > 1 ? 's' : '') + ' merged');
            if (lost) said.push(lost + ' did not fit');
            this.toast(`Tier ${tier} stake: ${StakeData.slots[this.plan.kind][tier].toLocaleString()} slots. ${said.length ? said.join('; ') + '.' : 'It holds buildings up to tier ' + tier + '.'}`);
            this.renderAll(); this.save();
        }

        setKind(kind) {
            if (!this.plan || this.plan.kind === kind) return;
            this.plan.kind = kind; this.plan.items = []; delete this.plan.onChain; delete this.plan.rings; delete this.plan.line; this.renderMine();
            this.addStakeBuildings();
            this.toast(kind === 'cultivation' ? 'Cultivation stake: the cultivation hub replaces the central hub and farms unlock.' : 'Standard stake.');
            this.renderAll(); this.save();
        }

        addStakeBuildings() {
            const p = this.plan;
            const want = p.kind === 'cultivation' ? 'cultivation_hub' : 'central_hub';
            const hub = StakeData.buildings.find(b => b.comesWithStake && b.tier === p.tier && kindOf(b) === want && this.planetOK(b));
            if (hub) p.items.push({ uid: ++this.uid, b: hub, cell: [0, 0] });
        }


        // ------------------------------------------------- my claim stakes (2026-11-26)
        // The hub profile (Utils/HubProfile.js) picks the visitor's own claim stakes out of the C4 Live read; a click
        // puts one on the pad as it stands on chain. From there it is a plan like any other: edits change the plan only.
        initMine() {
            const H = window.HubProfile; if (!H) return;
            const apply = () => {
                const m = this.mine;
                m.profile = H.get();
                m.stakes = m.latest ? H.assets(m.latest, m.profile).stakes.slice().sort((a, b) => (b.tier || 0) - (a.tier || 0) || String(a.sysName).localeCompare(String(b.sysName))) : [];
                this.renderMine();
            };
            H.onChange(apply);
            H.loadC4('../', { bodies: true }).then(r => { this.mine.latest = r.latest; this.mine.why = r.why || ''; this.mine.bodies = new Map((r.bodies || []).map(b => [b.a, b])); }, () => { this.mine.why = 'The C4 Live data could not be read.'; })
                .then(() => { this.mine.ready = true; apply(); if (this.pendingStake) { const a = this.pendingStake; this.pendingStake = null; this.openStake(a); } });
        }
        // ?stake=<claim stake account address> (C4 Live links here): any stake of the last read, not only the visitor's.
        // The value is untrusted: it must be a base58 address and is only ever compared with the read, never put in markup.
        // Waits for the C4 read when it is not in yet. Returns the load result, or null (with a toast saying why).
        openStake(raw) {
            const H = window.HubProfile;
            const addr = typeof raw === 'string' ? raw.trim() : '';
            if (!H || !H.isAddress(addr)) { this.toast('The stake in the link is not a claim stake address.', 'bad'); return null; }
            if (!this.mine.ready) { this.pendingStake = addr; this.toast('Reading the C4 Live data for the stake in the link...'); return null; }
            if (!this.mine.latest) { this.toast('The stake in the link cannot be shown: ' + (this.mine.why || 'the C4 Live data could not be read.'), 'bad'); return null; }
            if (!this.stakeInRead(addr)) { this.toast('That claim stake is not in the last C4 Live read.', 'bad'); return null; }
            return this.loadStake(addr, { link: true });
        }
        stakeInRead(addr) {
            const list = this.mine.latest && Array.isArray(this.mine.latest.stakes) ? this.mine.latest.stakes : [];
            return list.find(x => x && x.a === addr) || null;
        }
        // who holds a stake of the read: { mine, name } (name from the read's owners, else the shortened profile address)
        ownerOf(st) {
            const m = this.mine;
            const mine =!!(m.stakes && m.stakes.some(x => x.a === st.a));
            const o = (m.latest && Array.isArray(m.latest.owners) ? m.latest.owners : []).find(x => x && x.p === st.o);
            const p = typeof st.o === 'string' ? st.o : '';
            const name = (o && typeof o.name === 'string' && o.name.trim()) ? o.name.trim().slice(0, 40) : (p.length > 10 ? p.slice(0, 4) + '...' + p.slice(-4) : (p || 'an unknown owner'));
            return { mine, name };
        }
        // the Stake Builder's planet for a stake: its system by name, then the planet by the name C4 gives the body;
        // without the planets file, the one planet of that system whose type the stake's hub names
        planetOfStake(st) {
            const inSys = StakeData.planets.filter(p => p.system.name === st.sysName && p.cat !== 3);
            const body = this.mine.bodies && this.mine.bodies.get(st.body);
            if (body && body.n) { const hit = inSys.find(p => p.planet.name === body.n); if (hit) return hit; }
            const hub = (st.bl || []).find(x => x.k === 'central_hub' || x.k === 'cultivation_hub');
            const same = hub ? inSys.filter(p => String(hub.n).startsWith(CAT_NAME[p.cat] + ' ')) : [];
            return same.length === 1 ? same[0] : null;
        }
        stakeLabel(st) {
            const body = this.mine.bodies && this.mine.bodies.get(st.body);
            return { planet: (body && body.n) || 'Planet in ' + (st.sysName || 'an unknown system'), n: (st.bl || []).reduce((a, x) => a + (x.q > 0 ? x.q : 0), 0), cult: /^Cultivation/i.test(st.defName || '') };
        }
        renderMine() {
            const el = this.$('sbMine'); if (!el) return;
            const H = window.HubProfile, m = this.mine;
            const head = n => '<div class="sb-side-head"><h3>My claim stakes</h3><span class="sb-count">' + (n == null ? '' : n) + '</span></div>';
            const note = html => { el.innerHTML = head(null) + '<p class="sb-mine-note">' + html + '</p>'; };
            if (!H) { el.innerHTML = ''; return; }
            if (!m.ready) return note('Looking for your claim stakes...');
            if (!H.isSet(m.profile)) return note('Set your profile on <a href="../index.html#profile">the front page</a> and your C4 claim stakes are listed here.');
            if (!m.latest) return note(esc(m.why) + ' Open <a href="../C4Live/index.html">C4 Live</a>.');
            if (!m.stakes.length) return note('No claim stake of yours in the last C4 Live read. If your C4 player is not matched, open <a href="../C4Live/index.html">C4 Live</a>, click your name and press <b>This is me</b>.');
            const cur = this.plan && this.plan.onChain && this.plan.onChain.a;
            el.innerHTML = head(m.stakes.length) + '<div class="sb-mine-list">' + m.stakes.map(st => {
                const L = this.stakeLabel(st), ok = !!this.planetOfStake(st);
                return '<button type="button" class="sb-prow sb-mrow' + (st.a === cur ? ' on' : '') + '" data-stake="' + esc(st.a) + '"' + (ok ? ' title="Put this stake on the pad as it stands on chain"' : ' disabled title="Its planet could not be matched to the planet data"') + '>' +
                    '<i class="pdot me"></i><span class="pn">' + esc(L.planet) + '</span><span class="ps">' + esc(st.sysName || '') + '</span>' +
                    '<span class="pb"><em>T' + esc(st.tier) + '</em><em>' + (L.cult ? 'Cultivation' : 'Standard') + '</em><em>' + L.n + ' building' + (L.n === 1 ? '' : 's') + '</em>' + (st.st && st.st !== 'active' ? '<em class="no">' + esc(st.st) + '</em>' : '') + '</span></button>';
            }).join('') + '</div>';
        }
        // one of the visitor's stakes -> the pad, building by building. Returns { placed, total, missing, overflow, offTier }
        // or null when the planet is not known. Buildings are placed as they are on chain: no rule of the builder is
        // applied to them (a real stake may hold what the builder's rules would refuse).
        // opts.link: opened from a ?stake= link - shown, but NOT saved over the visitor's own saved plan; the first change
        // they make to it saves it as theirs (review finding 2026-11-26: a link silently replaced the saved plan)
        loadStake(addr, opts) {
            this.pendingStake = null;
            const st = this.stakeInRead(addr); if (!st) return null;
            const p = this.planetOfStake(st);
            if (!p) { this.toast('The planet of this stake could not be matched to the planet data.', 'bad'); return null; }
            const kind = /^Cultivation/i.test(st.defName || '') ? 'cultivation' : 'standard', tier = [1, 2, 3, 4, 5].includes(st.tier) ? st.tier : 1;
            this.stopSequence(); this.hideTip();
            this.plan = { key: p.key, system: p.system, planet: p.planet, index: p.index, tier, kind, items: [] }; this.cat.tier = null;
            const who = this.ownerOf(st);
            const res = { a: st.a, at: this.mine.latest.generatedAt || 0, state: st.st || '', placed: 0, total: 0, missing: 0, overflow: 0, offTier: 0, mine: who.mine, owner: who.name, rings: RINGS };
            const want = [];
            for (const x of st.bl || []) {
                const q = x && x.q > 0 ? Math.floor(x.q) : 0; if (!q) continue;
                res.total += q;
                const cands = StakeData.buildings.filter(b => b.name + ' Tier ' + b.tier === x.n);
                const b = cands.find(c => this.planetOK(c)) || cands[0];
                if (!b) { res.missing += q; continue; }
                if (b.tier > tier) res.offTier += q;   // lower tiers stand on a higher-tier stake (the chain's rule)
                want.push({ b, q });
            }
            // the pad grows by whole rings until what the stake holds fits (the stake's own hub counts once if the read names none)
            const count = want.reduce((a, w) => a + w.q, 0) + (want.some(w => w.b.comesWithStake) ? 0 : 1);
            this.plan.rings = res.rings = ringsFor(count);
            const rank = b => (b.comesWithStake ? -1 : BUILD_RANK[kindOf(b)] != null ? BUILD_RANK[kindOf(b)] : 3);
            want.sort((a, b) => rank(a.b) - rank(b.b) || a.b.name.localeCompare(b.b.name));
            for (const w of want) for (let i = 0; i < w.q; i++) {
                const item = { uid: ++this.uid, b: w.b, cell: null };
                item.cell = w.b.comesWithStake && !this.plan.items.length ? [0, 0] : this.findCell(item);
                if (!item.cell) { res.overflow++; continue; }
                this.plan.items.push(item); res.placed++;
            }
            if (!this.plan.items.some(i => i.b.comesWithStake)) this.addStakeBuildings();   // the read named no hub: the stake's own
            this.plan.onChain = res;
            this.renderPlanetList(); this.renderMine(); this.renderAll(); if (!(opts && opts.link)) this.save();
            if (window.spaceSounds && window.spaceSounds.success) window.spaceSounds.success();
            return res;
        }
        onChainNote() {
            const c = this.plan && this.plan.onChain; if (!c) return '';
            const s = Math.max(0, Math.round(Date.now() / 1000 - c.at)), ago = s < 5400 ? Math.max(1, Math.round(s / 60)) + ' min ago' : s < 172800 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago';
            const parts = [];
            if (c.overflow) parts.push(c.overflow + ' more do not fit on the pad, so the gauges below leave them out');
            else if (c.rings > RINGS) parts.push('the pad is drawn ' + c.rings + ' rings wide (' + cellsOf(c.rings) + ' cells) to hold them all');
            if (c.missing) parts.push(c.missing + ' are not in the building data');
            if (c.offTier) parts.push(c.offTier + ' are of a higher tier than the stake');
            const whose = c.mine || c.owner == null ? 'Your claim stake' : 'Claim stake of ' + esc(c.owner);
            return '<div class="sb-onchain"><b>' + whose + '</b> as read from the chain ' + ago + (c.state && c.state !== 'active' ? ' (' + esc(c.state) + ')' : '') + ': ' + c.placed + ' of ' + c.total + ' buildings on the pad' + (parts.length ? '; ' + parts.join('; ') : '') + '. Anything you change here is a plan, not the chain.</div>';
        }

        // ------------------------------------------------------------- rules
        planetGrants() {
            if (this._pgKey === this.plan.key && this._pg) return this._pg;
            const p = this.plan.planet;
            const g = new Set([CAT_TAG[p.type % 8], FACTION[Math.floor(p.type / 8)] || 'oni']);
            const deposits = new Set();
            (p.resources || []).forEach(r => { const s = slug(r.name); deposits.add(s); g.add('enables-' + s + '-extraction'); g.add('enables-' + s + '-farming'); });
            this._pg = g; this._deposits = deposits; this._pgKey = this.plan.key;
            return g;
        }
        deposits() { this.planetGrants(); return this._deposits; }
        // owner rule 2026-10-03: the central hub only yields raws this planet has a deposit of (its list is per planet TYPE)
        extOf(b) {
            const e = Object.entries(b.resourceExtractionRate || {});
            if (!b.comesWithStake || !this.plan) return e;
            const d = this.deposits();
            return e.filter(([k]) => d.has(k));
        }
        outputsOf(b) { return StakeData.rates(b).filter(([, v]) => v > 0).map(([k]) => k).concat(this.extOf(b).map(([k]) => k)); }
        stakeGrants() {
            const g = new Set([this.plan.kind === 'cultivation' ? 'cultivation-stake-only' : 'standard-stake-only']);
            if (this.plan.kind === 'cultivation') g.add('organic-focused');
            if (this.plan.tier >= 3) g.add('tier-3-plus');
            return g;
        }
        planetOK(b) {
            const pg = this.planetGrants(), sg = this.stakeGrants();
            // faction tags still gate (owner decision 2026-12-04): the chain's tag table has none, but a row's research
            // requirements may carry a faction lock, which the tag table cannot rule out. A building with SEVERAL faction tags
            // stands on a planet of ANY of them (fix round 1, 2026-12-06: Signal Modulator, oni + ustur, stood nowhere)
            if (!factionOK(b, pg)) return false;
            return (b.requiredTags || []).every(t => {
                if (/-t\d$/.test(t) || FACTION.includes(t)) return true;
                if (t.endsWith('-planet') || t === 'asteroid-belt') return pg.has(t);
                if (t.endsWith('-stake-only') || t === 'organic-focused') return sg.has(t);
                return true;
            });
        }
        catalogue() {
            const k = this.plan.key + '|' + this.plan.tier + '|' + this.plan.kind;
            if (this._catKey === k) return this._cat;
            // every tier up to the stake's (the chain's minimum-tier rule); the tier chips only narrow what is SHOWN
            this._cat = StakeData.buildings.filter(b => b.tier <= this.plan.tier && !b.comesWithStake && this.planetOK(b));
            this._catKey = k;
            return this._cat;
        }
        ctx() {
            const grants = new Set(), produced = new Set(), tags = new Set();
            this.plan.items.forEach(i => { (i.b.addedTags || []).forEach(t => grants.add(t)); (KIND_GRANTS[kindOf(i.b)] || []).forEach(t => grants.add(t)); provTags(i.b).forEach(t => tags.add(t)); this.outputsOf(i.b).forEach(o => produced.add(o)); });
            return { pg: this.planetGrants(), sg: this.stakeGrants(), grants, produced, deposits: this.deposits(), kinds: new Set(this.plan.items.map(i => kindOf(i.b))), tags };
        }
        status(b, ctx) {
            const missing = []; let chain = false;
            // hubs and tiers: from the chain's runtime tags when the building has them (the descriptive hub tags are then
            // skipped). A required tag some building provides must be provided by a PLACED one: a hub-block tag (20-54) is a
            // hub to add - of the tier the tag names or higher, since hub tags are cumulative - and any other (10-14 central,
            // 60-64 cultivation hub) means the stake's own hub is of too low a tier.
            const rtHubs = reqTags(b), have = ctx.tags || new Set();
            if (rtHubs) rtHubs.forEach(t => {
                if (have.has(t) || !StakeData.provTier.has(t)) return;
                const h = RT_HUB(t), n = StakeData.provTier.get(t);
                if (h) missing.push({ tag: t, hub: h, text: 'needs a ' + KIND_LABEL[h] + (n > 1 ? ' of tier ' + n + '+' : '') });
                else missing.push({ tag: t, text: 'needs a tier ' + n + '+ stake' });
            });
            for (const t of b.requiredTags || []) {
                if (/-t\d$/.test(t)) continue;
                if (rtHubs && (HUB_FOR[t] || t === 'tier-3-plus')) continue;   // tier-3-plus is not a chain rule: Fuel Processor T1 has minimum tier one on chain
                if (ctx.pg.has(t) || ctx.sg.has(t) || ctx.grants.has(t)) continue;
                if (FACTION.includes(t)) {   // several faction tags: any one of them (planetOK); reported once
                    const fs = factionTags(b);
                    if (fs[0] === t && !factionOK(b, ctx.pg)) missing.push({ tag: t, text: fs.length > 1 ? 'needs a planet of ' + fs.map(x => FACTION_LABEL[x]).join(' or ') : 'needs ' + t });
                    continue;
                }
                let m;
                if ((m = /^enables-(.+)-processing$/.exec(t))) {
                    // the chain asks a processor for a cargo on the planet only when its row names one (Chromite Processor:
                    // Chromite Ore); most (Focus Booster: tags 8 and 30 alone) take inputs hauled in
                    // (Barrier Material: Silica only, not its Iron). With no runtime tags, every input, as before.
                    const cargo = rtHubs ? rtHubs.filter(x => StakeData.cargoTag(x)) : null;
                    if (cargo && StakeData.inputs(b).some(x => !ctx.deposits.has(x))) chain = true;   // an input hauled in: the amber state
                    if (cargo && !cargo.length) continue;
                    const ins = cargo ? cargo.map(x => StakeData.cargoRes.get(x) || 'cargo-' + x) : StakeData.inputs(b);
                    const bad = ins.filter(x => !ctx.deposits.has(x) && !ctx.produced.has(x));
                    if (bad.length) missing.push({ tag: t, text: 'needs ' + bad.map(x => StakeData.resName(x)).join(' + ') + ' on this planet' });
                    else if (ins.some(x => !ctx.deposits.has(x))) chain = true;
                    continue;
                }
                if ((m = /^enables-(.+)-(extraction|farming)$/.exec(t))) { missing.push({ tag: t, text: 'no ' + StakeData.resName(m[1]) + ' deposit here' }); continue; }
                if (HUB_FOR[t]) { missing.push({ tag: t, hub: HUB_FOR[t], text: 'needs a ' + KIND_LABEL[HUB_FOR[t]] }); continue; }
                if (t === 'tier-3-plus') { missing.push({ tag: t, text: 'needs a tier 3+ stake' }); continue; }
                if (t.startsWith('enables-')) { missing.push({ tag: t, text: 'needs the central hub' }); continue; }
                missing.push({ tag: t, text: 'needs ' + t });
            }
            const hubs = [...new Set(missing.filter(x => x.hub).map(x => x.hub))];
            return { ok: !missing.length, chain, missing, hubs, hard: missing.some(x => !x.hub) };
        }
        // the cheapest hub of a kind that provides a tag and can stand here now: lowest tier, then fewest slots, then the
        // smallest bill (a Tier 2 extractor brings an Extraction Hub Tier 2, not Tier 5)
        hubFor(kind, tag, ctx) {
            const bill = b => Object.values(b.constructionCost || {}).reduce((a, v) => a + v, 0);
            return this.catalogue().filter(x => kindOf(x) === kind && (tag == null || provTags(x).includes(tag)) && this.status(x, ctx).ok)
                .sort((a, b) => a.tier - b.tier || (a.slots || 0) - (b.slots || 0) || bill(a) - bill(b))[0] || null;
        }

        // ------------------------------------------------- processing line (2026-12-06)
        // What may stand where is status() with the same ctx a placed hub would give: no second placement rule here.
        stakeCtx() {
            const keep = this.plan.items;
            this.plan.items = keep.filter(i => i.b.comesWithStake);
            try { return this.ctx(); } finally { this.plan.items = keep; }
        }
        withHub(ctx, h) {
            return Object.assign({}, ctx, {
                tags: new Set([...ctx.tags, ...provTags(h)]), grants: new Set([...ctx.grants, ...(h.addedTags || []), ...(KIND_GRANTS[kindOf(h)] || [])]),
                kinds: new Set([...ctx.kinds, kindOf(h)])
            });
        }
        // a building whose rates are the export's (not on the chain table, with the table loaded) is left out: other units
        lineRate(b, out) { if (StakeData.chain && b.chain === false) return 0; const r = StakeData.rates(b).find(([k]) => k === out); return r ? r[1] : 0; }
        // every processor, processing hub, power plant and crew quarters this stake may hold, with the hubs each processor
        // may stand under; cached per planet, tier and kind
        lineSetup() {
            const k = this.plan.key + '|' + this.plan.tier + '|' + this.plan.kind;
            if (this._lineKey === k) return this._line;
            const ctx0 = this.stakeCtx(), cat = this.catalogue();
            const ok = (b, ctx) => this.status(b, ctx).ok;
            const hubs = cat.filter(b => kindOf(b) === 'processing_hub' && ok(b, ctx0));
            const plants = cat.filter(b => kindOf(b) === 'power_plant' && ok(b, ctx0) && b.power > 0);
            const quarters = cat.filter(b => kindOf(b) === 'crew_quarters' && ok(b, ctx0) && b.crewSlots > 0);
            const hubCtx = hubs.map(h => this.withHub(ctx0, h));
            const procs = cat.filter(b => kindOf(b) === 'processor').map(b => ({ b, hubs: hubs.map((h, i) => (ok(b, hubCtx[i]) ? i : -1)).filter(i => i >= 0) })).filter(p => p.hubs.length);
            const outs = new Map();
            procs.forEach(p => StakeData.rates(p.b).forEach(([r, v]) => { if (v > 0 && this.lineRate(p.b, r) > 0 && !outs.has(r)) outs.set(r, StakeData.resName(r)); }));
            this._line = { hubs, plants, quarters, procs, outputs: [...outs].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)) };
            this._lineKey = k;
            return this._line;
        }
        // the pure rule's input for one output on this stake: the stake's own hub as the base
        lineProblem(out) {
            const L = this.lineSetup(), base = this.plan.items.filter(i => i.b.comesWithStake).map(i => i.b);
            const fig = b => ({ slots: b.slots || 0, power: b.power || 0, crew: b.neededCrew || 0, crewSlots: b.crewSlots || 0 });
            const sum = f => base.reduce((a, b) => a + (f(b) || 0), 0);
            const procs = L.procs.filter(p => this.lineRate(p.b, out) > 0);
            return {
                refs: { procs: procs.map(p => p.b), hubs: L.hubs, plants: L.plants, quarters: L.quarters },
                o: { slotsMax: StakeData.slots[this.plan.kind][this.plan.tier], base: { slots: sum(b => b.slots), power: sum(b => b.power), crew: sum(b => b.neededCrew), crewSlots: sum(b => b.crewSlots) },
                    procs: procs.map(p => Object.assign(fig(p.b), { perSecond: this.lineRate(p.b, out), hubs: p.hubs })), hubs: L.hubs.map(fig), plants: L.plants.map(fig), quarters: L.quarters.map(fig) }
            };
        }
        // the button: the plan becomes the stake's own hub plus the line the rule picks (anything else placed is replaced)
        fillLineFor(out) {
            if (!this.plan) { this.toast('Pick a planet first.'); return null; }
            if (!out || !this.lineSetup().outputs.some(x => x.id === out)) { this.toast('Pick an output this planet allows first.', 'bad'); return null; }
            const P = this.lineProblem(out), r = fillLine(P.o);
            if (!r) { this.toast(`No processing line for ${StakeData.resName(out)} fits a tier ${this.plan.tier} stake.`, 'bad'); return null; }
            const proc = P.refs.procs[r.proc], hub = P.refs.hubs[r.hub];
            const list = [hub].concat(Array(r.plants).fill(P.refs.plants[r.plant]), Array(r.quarters).fill(P.refs.quarters[r.quarter]), Array(r.n).fill(proc));
            this.stopSequence(); this.hideTip(); this.pendingStake = null;
            // the pad is replaced without a question (no modal); the toast says how many buildings went (fix round 1, S2)
            const replaced = this.plan.items.filter(i => !i.b.comesWithStake).length;
            this.plan.items = this.plan.items.filter(i => i.b.comesWithStake); delete this.plan.onChain;
            this.plan.rings = ringsFor(this.plan.items.length + list.length);
            if (!this.placeAll(list)) this.toast('The pad is full.', 'bad');
            this.plan.line = { out };
            const v = this.compute(), crew = v.crewNeeded;
            const what = [r.n + ' x ' + proc.name + ' T' + proc.tier, hub.name + ' T' + hub.tier];
            if (r.plants) what.push(r.plants + ' x ' + P.refs.plants[r.plant].name + ' T' + P.refs.plants[r.plant].tier);
            if (r.quarters) what.push(r.quarters + ' x ' + P.refs.quarters[r.quarter].name + ' T' + P.refs.quarters[r.quarter].tier);
            this.toast(`${replaced ? 'Replaced ' + replaced + ' building' + (replaced === 1 ? '' : 's') + '. ' : ''}Processing line placed: ${what.join(', ')}. ${num(r.perHour / crew, 1)} ${StakeData.resName(out)} per hour per crew, modelled at full supply.`, v.valid ? 'ok' : 'bad');
            if (window.spaceSounds && window.spaceSounds.success) window.spaceSounds.success();
            this.renderAll(); this.save();
            return r;
        }
        // the line's readouts, from the placed plan: the processors there that make the line's output
        lineReadout(v) {
            const out = this.plan && this.plan.line && this.plan.line.out; if (!out) return null;
            const procs = this.plan.items.map(i => i.b).filter(b => kindOf(b) === 'processor' && this.lineRate(b, out) > 0);
            if (!procs.length) return null;
            const ins = new Map(); let perSec = 0;
            procs.forEach(b => { perSec += this.lineRate(b, out); StakeData.rates(b).forEach(([k, x]) => { if (x < 0) ins.set(k, (ins.get(k) || 0) - x); }); });
            // how long one full store of inputs lasts: storage / sum(input per second x its cargo size), sizes from
            // Data/stake-processors-data.js; without it (or a processor it does not hold) the line is left out
            let lasts = null;
            const SP = window.stakeProcessors && Array.isArray(window.stakeProcessors.families) ? window.stakeProcessors.families : null;
            if (SP && v.storage > 0) {
                let load = 0, known = true;
                procs.forEach(b => {
                    const f = SP.find(x => x.family === b.name), t = f && (f.tiers || []).find(x => x.tier === b.tier);
                    if (!t || !(t.perSecond > 0) || !Array.isArray(t.inputs)) { known = false; return; }
                    t.inputs.forEach(x => { if (x.perUnit > 0 && x.size > 0) load += x.perUnit * t.perSecond * x.size; else known = false; });
                });
                if (known && load > 0) lasts = { sec: v.storage / load, load };
            }
            return { out, perHour: perSec * 3600, inputs: [...ins].map(([k, x]) => ({ id: k, perHour: x * 3600 })), lasts };
        }

        compute() {
            const p = this.plan, bs = p.items.map(i => i.b);
            const slotsMax = StakeData.slots[p.kind][p.tier];
            const sum = f => bs.reduce((a, b) => a + (f(b) || 0), 0);
            const cost = {};
            bs.forEach(b => Object.entries(b.constructionCost || {}).forEach(([k, v]) => { cost[k] = (cost[k] || 0) + v; }));
            const v = {
                slotsUsed: sum(b => b.slots), slotsMax, power: sum(b => b.power), powerIn: sum(b => Math.max(0, b.power)), powerOut: sum(b => Math.max(0, -b.power)),
                crewSlots: sum(b => b.crewSlots), crewNeeded: sum(b => b.neededCrew), storage: sum(b => b.storage), time: sum(b => b.constructionTime),
                cost: Object.entries(cost).sort((a, b) => b[1] - a[1]),
                out: this.production(bs)   // THE one reader of the plan's output: ledger, fuel, ceiling (production() below)
            };
            v.ledger = v.out.ledger;   // the same rows (read by Test/stake-builder-line-check.js S4); the page reads v.out
            v.slotsOk = v.slotsUsed <= slotsMax; v.powerOk = v.power >= 0; v.crewOk = v.crewNeeded <= v.crewSlots;
            v.valid = v.slotsOk && v.powerOk && v.crewOk;
            return v;
        }

        // ---- the plan's output (2026-12-07): ONE accessor; every reader of the ledger, the fuel burn and the ceiling reads
        // compute().out. Mode 'chain': the chain bundle, Data/stake-bodies-data.js and Utils/StakeOutput.js are loaded and the
        // plan's planet is in the bodies bundle -> StakeOutput.compute over the plan's buildings stacked by building: the
        // planet's richness, its claim ceiling for the stake's tier and family (every raw scaled to its share when over),
        // processors after the ceiling (never throttled), Fuel = ceil(capped raw extraction / 500) per 1,024 s.
        // Mode 'base' (the chain bundle without the bodies bundle or the module, or a planet it lacks): base building rates,
        // the fuel rule on them, and `why` says what is missing. Mode 'export': no chain bundle, the export's figures.
        // A building not on the chain bundle (marked *) has the export's rates in other units: out of the totals (outside).
        // Every ledger row: { id, name, prod, cons, net } per SECOND (a stake tick is 1 s), passive (central hub only);
        // mode 'chain' adds rawNet (per 1,024 s, the chain's unit), nominal / capped per second, and noYield rows (an
        // extractor for a cargo the planet's chain body lacks: 0, with the reason).
        production(bs) {
            const p = this.plan, SO = window.StakeOutput, SB = window.stakeBodies;
            const onChain = !!StakeData.chain, outside = [], inside = [];
            bs.forEach(b => (onChain && b.chain === false ? outside : inside).push(b));
            let why = '';
            if (!onChain) why = 'export';
            else if (!SO || typeof SO.compute !== 'function' || typeof SO.fromBundle !== 'function') why = 'module';
            else if (!SB || !SB.meta || !SB.bodies) why = 'bodies';
            else {
                let body = null;
                try { body = SO.fromBundle(SB, String(p.system.name || ''), String(p.planet.name || ''), p.kind === 'cultivation' ? 'cultivation' : 'standard'); } catch (e) { console.warn('StakeOutput.fromBundle: ' + e.message); }
                if (!body) why = 'planet';
                else { const r = this.chainProduction(inside, body, SO); if (r) { r.outside = outside; return r; } why = 'error'; }
            }
            const r = this.baseProduction(inside, onChain);
            r.outside = outside; r.why = why;
            return r;
        }
        chainProduction(bs, body, SO) {
            const p = this.plan, W = SO.WINDOW_S, raw = ps => Math.round(Number(ps) * W);   // ps = raw / 1,024 exactly
            const stacks = new Map();   // one stack per chain building (the chain counts a stake's buildings this way)
            bs.forEach(b => { const k = b.chainId != null ? 'c' + b.chainId : 'n' + b.name + '|' + b.tier, s = stacks.get(k); if (s) s.q++; else stacks.set(k, { q: 1, b }); });
            const list = [...stacks.values()];
            let res;
            try {
                res = SO.compute({ tier: p.tier, family: p.kind === 'cultivation' ? 'cultivation' : 'standard', body,
                    stacks: list.map(s => ({ q: s.q, extract: (s.b.chainExtract || []).map(x => ({ r: String(x.r), raw: raw(x.ps) })), net: (s.b.chainNet || []).map(x => ({ r: String(x.r), raw: raw(x.ps) })) })) });
            } catch (e) { console.warn('StakeOutput.compute: ' + e.message); return null; }
            // made / used per cargo, for the hover only (the rule and the net are StakeOutput's)
            const made = new Map(), used = new Map(), own = new Set(), extracted = new Set(), add = (m, k, v) => m.set(k, (m.get(k) || 0) + v);
            list.forEach(s => {
                const hub = !!s.b.comesWithStake;
                (s.b.chainNet || []).forEach(x => { const v = s.q * raw(x.ps); if (v > 0) { add(made, String(x.r), v); if (!hub) own.add(String(x.r)); } else if (v < 0) add(used, String(x.r), -v); });
                if (!hub) (s.b.chainExtract || []).forEach(x => { own.add(String(x.r)); extracted.add(String(x.r)); });
            });
            const row = (r, o) => Object.assign({ id: slug(r), name: StakeData.resName(slug(r)), cargo: r }, o);
            // a cargo the planet holds at richness 0 yields 0: its row says so, as a missing cargo's does
            const zeroRich = r => { try { return Object.prototype.hasOwnProperty.call(body.rich, r) && SO.richInt(body.rich[r]) === 0n; } catch (e) { return false; } };
            const ledger = res.rows.map(x => {
                const burn = x.r === 'Fuel' ? res.fuel : 0;
                return row(x.r, { prod: (x.capped + (made.get(x.r) || 0)) / W, cons: ((used.get(x.r) || 0) + burn) / W, net: x.net / W, rawNet: x.net, nominal: x.nominal / W, capped: x.capped / W, passive: !!(x.capped > 0 && !own.has(x.r)), zeroRich: x.net === 0 && x.nominal === 0 && zeroRich(x.r) });
            });
            // an extractor placed for a cargo this planet's chain body does not hold yields nothing: a zero row with its reason
            // (the central hub's list is per planet TYPE: its cargos the planet lacks are simply not there, no row)
            const noYield = res.noYield.filter(r => extracted.has(r));
            noYield.forEach(r => ledger.push(row(r, { prod: 0, cons: 0, net: 0, rawNet: 0, nominal: 0, capped: 0, passive: false, noYield: true })));
            ledger.sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || a.name.localeCompare(b.name));
            return { mode: 'chain', ledger, fuel: res.fuel / W, fuelRaw: res.fuel, ceiling: res.ceiling, nominalTotal: res.nominalTotal, cappedTotal: res.cappedTotal, isCapped: res.isCapped, noYield, rich: body.rich, why: '' };
        }
        baseProduction(bs, onChain) {
            const prod = {}, cons = {};
            bs.forEach(b => {
                this.extOf(b).forEach(([k, v]) => { prod[k] = (prod[k] || 0) + v; });
                Object.entries(b.resourceRate || {}).forEach(([k, v]) => {
                    if (onChain && v < 0 && (b.rateFromExport || []).includes(k)) return;   // the export's fuel gives way to the stake rule
                    if (v > 0) prod[k] = (prod[k] || 0) + v; else cons[k] = (cons[k] || 0) + -v;
                });
            });
            let fuelRule = null;
            if (onChain) {
                const out = Object.keys(prod).reduce((a, k) => a + Math.max(0, prod[k] - (cons[k] || 0)), 0);
                const burn = fuelBurn(out);
                fuelRule = { out, burn };
                if (burn) cons.fuel = (cons.fuel || 0) + burn;
            }
            const keys = [...new Set([...Object.keys(prod), ...Object.keys(cons)])];
            const ledger = keys.map(k => ({ id: k, name: StakeData.resName(k), prod: prod[k] || 0, cons: cons[k] || 0, net: (prod[k] || 0) - (cons[k] || 0), passive: !!(prod[k] && !bs.some(b => kindOf(b) !== 'central_hub' && kindOf(b) !== 'cultivation_hub' && ((b.resourceExtractionRate || {})[k] || ((b.resourceRate || {})[k] > 0)))) }))
                .sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || a.name.localeCompare(b.name));
            return { mode: onChain ? 'base' : 'export', ledger, fuel: cons.fuel || 0, fuelRule, ceiling: null };
        }
        // the visible line of a plan whose figures are NOT the chain's rules (mode 'base'), else ''
        baseNote(o) {
            if (!o || o.mode !== 'base') return '';
            const what = o.why === 'planet' ? 'this planet is not in Data/stake-bodies-data.js' : o.why === 'error' ? 'the output module refused this plan (see the console)' : (o.why === 'module' ? 'Utils/StakeOutput.js' : 'Data/stake-bodies-data.js') + ' did not load';
            return 'Base rates: without the planet\'s richness and its ceiling (' + what + ').';
        }

        buildOrder() {
            const rank = i => (BUILD_RANK[kindOf(i.b)] != null ? BUILD_RANK[kindOf(i.b)] : 3);
            return this.plan.items.slice().sort((a, b) => rank(a) - rank(b) || a.uid - b.uid);
        }

        // ------------------------------------------------------------ mutate
        addBuilding(id, announce) {
            if (announce) this.pendingStake = null;   // a click by the visitor (not a restore): a waiting ?stake= link gives way
            if (!this.plan) { this.toast('Pick a planet first.'); return false; }
            const b = this.byId(id); if (!b) return false;
            const st = this.status(b, this.ctx());
            if (st.hard) { this.toast(`${b.name}: ${st.missing.filter(x => !x.hub).map(x => x.text).join('; ')}.`, 'bad'); return false; }
            const added = [];
            // a hub added here is taken back out when the building itself then does not fit (review 2026-12-04: it stayed
            // in plan.items, unrendered and unsaved). place() only pushes, so cutting back to the old length undoes it.
            const before = this.plan.items.length, rollback = () => { this.plan.items.length = before; return false; };
            // a hub is added only when no placed hub already provides the tag (status() lists only unprovided ones)
            const byKind = new Set();   // a building with no runtime tags names a hub by descriptive tag: one per kind
            for (const need of st.missing.filter(x => x.hub)) {
                const ctx = this.ctx(); if (typeof need.tag === 'number' ? ctx.tags.has(need.tag) : byKind.has(need.hub)) continue;
                byKind.add(need.hub);
                const hub = this.hubFor(need.hub, typeof need.tag === 'number' ? need.tag : null, ctx);
                if (!hub) { this.toast(`${b.name} ${need.text}, and none fits this stake.`, 'bad'); return rollback(); }
                if (!this.place(hub)) return rollback();
                added.push(hub.name);
            }
            if (!this.place(b)) return rollback();
            if (announce) {
                if (window.spaceSounds) window.spaceSounds.success();
                this.toast(added.length ? `Added ${b.name} with ${added.join(' and ')}.` : `Added ${b.name}.`, st.chain ? 'warn' : 'ok');
            }
            this.renderAll(); this.save();
            return true;
        }

        place(b) {
            const v = this.compute();
            const slots = v.slotsUsed + (b.slots || 0), max = v.slotsMax;
            if (slots > max) { this.toast(`No room: ${b.name} needs ${b.slots} slots, ${(max - v.slotsUsed).toLocaleString()} left on this tier ${this.plan.tier} stake.`, 'bad'); return false; }
            const item = { uid: ++this.uid, b, cell: null };
            item.cell = this.findCell(item);
            if (!item.cell) { this.toast('The pad is full.', 'bad'); return false; }
            this.plan.items.push(item);
            this.lastAdded = item.uid;
            return true;
        }

        // many buildings at once (the processing line: up to 1,443 processors at tier 5): each gets the cell findCell()
        // would give it in turn - least distance over the free cells, the first in spiral order on a tie - from ONE
        // used-cell set and ONE distance order per anchor, instead of a full pad scan per building (fix round 1, S3).
        // Pushes until a building finds no cell; returns false then, true when all are placed.
        placeAll(list) {
            const used = new Set(this.plan.items.filter(i => i.cell).map(i => i.cell.join(',')));
            const spiral = spiralOf(ringsOf(this.plan)), orders = new Map(), parents = new Map();
            const order = anchor => {
                const key = anchor.join(','); let o = orders.get(key); if (o) return o;
                const [ax, ay] = toScreen(anchor[0], anchor[1]);
                const cells = [];
                spiral.forEach((c, i) => {
                    if (c[0] === 0 && c[1] === 0) return;
                    const [x, y] = toScreen(c[0], c[1]);
                    cells.push({ c, i, d: Math.hypot(x - ax, (y - ay) / SQ) + 0.25 * Math.hypot(x - CX, (y - CY) / SQ) });
                });
                cells.sort((a, b) => a.d - b.d || a.i - b.i);
                o = { cells, at: 0 }; orders.set(key, o); return o;
            };
            for (const b of list) {
                const item = { uid: ++this.uid, b, cell: null }, kind = kindOf(b), hc = HUB_CELL[kind];
                if (hc && !used.has(hc.join(','))) item.cell = hc;
                else {
                    const parentKind = PARENT_HUB[kind] || kind;
                    let parent = parents.get(parentKind);
                    if (!parent) { parent = this.plan.items.find(i => kindOf(i.b) === parentKind && i.cell); if (parent) parents.set(parentKind, parent); }
                    const anchor = parent ? parent.cell : (HUB_CELL[parentKind] || [0, 0]);
                    const o = order(anchor);
                    while (o.at < o.cells.length && used.has(o.cells[o.at].c.join(','))) o.at++;
                    item.cell = o.at < o.cells.length ? o.cells[o.at].c : null;
                }
                if (!item.cell) return false;
                used.add(item.cell.join(',')); this.plan.items.push(item);
            }
            return true;
        }

        findCell(item) {
            const used = new Set(this.plan.items.filter(i => i.cell).map(i => i.cell.join(',')));
            const free = c => !used.has(c.join(','));
            const kind = kindOf(item.b);
            if (HUB_CELL[kind] && free(HUB_CELL[kind])) return HUB_CELL[kind];
            let anchor = [0, 0];
            const parentKind = PARENT_HUB[kind] || kind;
            const parent = this.plan.items.find(i => kindOf(i.b) === parentKind && i.cell);
            if (parent) anchor = parent.cell; else if (HUB_CELL[parentKind]) anchor = HUB_CELL[parentKind];
            const [ax, ay] = toScreen(anchor[0], anchor[1]);
            let best = null, bestD = Infinity;
            spiralOf(ringsOf(this.plan)).forEach(c => {
                if (!free(c)) return;
                if (c[0] === 0 && c[1] === 0) return;
                const [x, y] = toScreen(c[0], c[1]);
                const d = Math.hypot(x - ax, (y - ay) / SQ) + 0.25 * Math.hypot(x - CX, (y - CY) / SQ);
                if (d < bestD) { bestD = d; best = c; }
            });
            return best;
        }

        removeItem(uid) {
            const i = this.plan.items.findIndex(x => x.uid === uid);
            if (i < 0) return;
            if (this.plan.items[i].b.comesWithStake) { this.toast('The hub comes with the stake and cannot be removed.', 'bad'); return; }
            const b = this.plan.items[i].b;
            // a hub that placed buildings still need stays (review 2026-12-04): unless another placed hub serves them, a
            // building that needed no hub before the removal and needs one after it is a dependent
            const needsHub = (it, ctx) => this.status(it.b, ctx).missing.some(x => x.hub);
            const ctx0 = this.ctx(), fine = this.plan.items.filter(it => it.uid !== uid && !it.b.comesWithStake && !needsHub(it, ctx0));
            const [gone] = this.plan.items.splice(i, 1);
            const ctx1 = this.ctx(), dependents = fine.filter(it => needsHub(it, ctx1)).length;
            if (dependents) {
                this.plan.items.splice(i, 0, gone);
                this.toast(`${b.name} cannot be removed: ${dependents} building${dependents === 1 ? ' depends' : 's depend'} on it. Remove ${dependents === 1 ? 'it' : 'them'} first.`, 'bad');
                return;
            }
            if (window.spaceSounds) window.spaceSounds.deselect();
            this.toast(`Removed ${b.name}.`);
            this.renderAll(); this.save();
        }

        clear() {
            if (!this.plan) return;
            this.plan.items = this.plan.items.filter(i => i.b.comesWithStake); delete this.plan.line;
            this.stopSequence(); this.hideTip();
            this.renderAll(); this.save();
        }

        save() {
            try {
                if (!this.plan) return;
                localStorage.setItem(STORE_KEY, JSON.stringify({ key: this.plan.key, tier: this.plan.tier, kind: this.plan.kind, rings: ringsOf(this.plan), line: this.plan.line ? this.plan.line.out : undefined, ids: this.plan.items.filter(i => !i.b.comesWithStake).map(i => i.b.id) }));
            } catch (e) { /* storage is a convenience only */ }
        }
        restore() {
            try {
                const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
                if (!s || !s.key) return;
                const p = StakeData.planets.find(x => x.key === s.key);
                if (!p || p.cat === 3) return;
                // a saved tier / kind is checked as openStake checks a read's (a "3" string, 9 or markup never reaches the page)
                const tier = [1, 2, 3, 4, 5].includes(+s.tier) ? +s.tier : 1, kind = s.kind === 'cultivation' ? 'cultivation' : 'standard';
                this.plan = { key: s.key, system: p.system, planet: p.planet, index: p.index, tier, kind, items: [] };
                if (ringsOf(s) > RINGS) this.plan.rings = ringsOf(s);   // a saved plan keeps the pad it had; an old save has none
                if (typeof s.line === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s.line)) this.plan.line = { out: s.line };   // the processing line's output (readouts only)
                this.addStakeBuildings();
                (s.ids || []).forEach(id => { if (this.byId(id)) this.addBuilding(id, false); });
                // a plan saved under older rules can come back different (2026-11-29: hubs follow the chain - a Food
                // Processor brings a processing hub, a farm hub no longer stands on a standard stake). Say what changed.
                const count = list => list.reduce((m, id) => m.set(id, (m.get(id) || 0) + 1), new Map());
                const was = count((s.ids || []).filter(id => this.byId(id))), now = count(this.plan.items.filter(i => !i.b.comesWithStake).map(i => i.b.id));
                const diff = (a, b) => { const out = []; a.forEach((n, id) => { if (n > (b.get(id) || 0)) out.push(this.byId(id).name); }); return [...new Set(out)]; };
                const added = diff(now, was), removed = diff(was, now);
                this.restoreNote = added.length || removed.length ? 'Your saved plan was updated to the game\'s on-chain building rules' + (added.length ? ': added ' + added.join(', ') : '') + (removed.length ? (added.length ? '; ' : ': ') + 'removed ' + removed.join(', ') : '') + '.' : '';
                if (this.restoreNote) this.toast(this.restoreNote);
                this.renderPlanetList();
            } catch (e) { /* ignore a bad save */ }
        }

        // ------------------------------------------------------------ render
        renderAll() { this.renderPlanetCard(); this.renderStake(); this.renderGauges(); this.renderPad(); this.renderCharts(); this.renderCatalogue(); }

        renderPlanetCard() {
            const el = this.$('sbPlanetCard');
            if (!this.plan) { el.innerHTML = `<div class="sb-pc-empty">No planet selected</div>`; return; }
            const p = this.plan.planet, s = this.plan.system, cat = p.type % 8, fac = FACTION[Math.floor(p.type / 8)] || 'oni';
            const sphere = window.Orrery ? Orrery.planetSphereHTML(p, 84) : `<i class="pdot big" style="--c:${CAT_COLOR[cat]}"></i>`;
            // richness as the chain holds it (Data/stake-bodies-data.js) when the plan's output is on the chain's rules; a
            // deposit the export lists and the chain body lacks yields nothing (0), one only the chain lists is added
            const o = this.compute().out, rich = o.mode === 'chain' ? o.rich : null;
            const depList = (p.resources || []).map(r => (rich ? { name: r.name, richness: Object.prototype.hasOwnProperty.call(rich, r.name) ? richNum(rich[r.name]) : 0, src: Object.prototype.hasOwnProperty.call(rich, r.name) ? 'chain' : 'none' } : { name: r.name, richness: r.richness, src: 'export' }));
            if (rich) Object.keys(rich).forEach(n => { if (!depList.some(d => d.name === n)) depList.push({ name: n, richness: richNum(rich[n]), src: 'chain' }); });
            const depTitle = r => r.name + (r.src === 'none' ? ': listed by the export but not on this planet on chain - an extractor here yields nothing' : ' richness ' + r.richness + (r.src === 'chain' ? ' on chain' : ' (export)'));
            const deps = depList.sort((a, b) => (StakeData.resTier(slug(a.name)) || 9) - (StakeData.resTier(slug(b.name)) || 9) || a.name.localeCompare(b.name));
            el.innerHTML = `
                <div class="sb-pc-visual">${sphere}</div>
                <div class="sb-pc-body">
                    <div class="sb-pc-name">${esc(p.name || 'Planet ' + (this.plan.index + 1))}</div>
                    <div class="sb-pc-sub"><em class="f-${fac}">${FACTION_LABEL[fac]}</em> ${esc(CAT_NAME[cat])} &middot; ${esc(s.name || s.key)}${s.starbase && s.starbase.tier ? ' &middot; starbase T' + s.starbase.tier : ''}${s.closestFaction ? ' &middot; ' + esc(s.closestFaction) + ' territory' : ''}</div>
                    <div class="rtags" id="sbDeposits">${deps.map(r => { const k = slug(r.name), t = StakeData.resTier(k), mx = StakeData.maxRich.get(k) || 1; return `<span class="rtag" data-res="${esc(k)}" data-rich="${esc(r.src)}" title="${esc(depTitle(r))} (best anywhere ${mx})">${t ? `<i class="t t${t}">T${t}</i>` : '<i></i>'}<span class="rname">${esc(r.name)}</span><span class="rbar"><i style="width:${Math.round(100 * Math.min(1, r.richness / mx))}%"></i></span><span class="rval">${r.richness}</span></span>`; }).join('')}</div>
                </div>`;
        }

        renderStake() {
            const el = this.$('sbStake');
            if (!this.plan) { el.innerHTML = ''; return; }
            const p = this.plan;
            el.innerHTML = `
                <div class="sb-kind">${['standard', 'cultivation'].map(k => `<button type="button" class="chip${p.kind === k ? ' on' : ''}" data-kind="${k}">${k === 'standard' ? 'Standard stake' : 'Cultivation stake'}</button>`).join('')}</div>
                <div class="sb-tiers">${[1, 2, 3, 4, 5].map(t => `<button type="button" class="sb-tier${p.tier === t ? ' on' : ''}" data-tier="${t}"><b>T${t}</b><span>${StakeData.slots[p.kind][t].toLocaleString()}</span><small>slots</small></button>`).join('')}</div>
                <div class="sb-rule">A stake is bought per tier and holds buildings up to tier ${p.tier}. The ${p.kind === 'cultivation' ? 'cultivation' : 'central'} hub comes with it.${this.sourceNote()}</div>${this.lineControl()}${this.onChainNote()}`;
        }
        // one select of the outputs this planet's processors may make, one button; nothing when no processor may stand here
        lineControl() {
            const outs = this.lineSetup().outputs;
            if (!outs.length) return '';
            if (!outs.some(x => x.id === this.lineSel)) this.lineSel = '';
            return `<div class="sb-line" title="Places the processing hub, the processors, and the power plants and crew quarters they need: most units per hour per crew, then fewest crew, then fewest slots. Replaces the buildings on the pad.">
                <select class="sb-input" id="sbLineOut" aria-label="Processor output"><option value="">Processor output (${outs.length})</option>${outs.map(x => `<option value="${esc(x.id)}"${x.id === this.lineSel ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
                <button type="button" class="sb-btn" data-line${this.lineSel ? '' : ' disabled'}>Fill processing line</button></div>`;
        }
        // the processing line's lines in the bill card (lineReadout), or nothing when the plan has no line
        lineKV(v) {
            const L = this.lineReadout(v); if (!L) return '';
            const name = StakeData.resName(L.out);
            let h = `<div class="sb-kv sb-line-kv"><span>${esc(name)} per hour <small>processing line, modelled at full supply</small></span><b>${num(L.perHour, 0)}</b></div>`;
            h += L.inputs.map(x => `<div class="sb-kv sb-line-kv"><span>${esc(StakeData.resName(x.id))} needed per hour</span><b class="neg">${num(x.perHour, 0)}</b></div>`).join('');
            if (L.lasts) h += `<div class="sb-kv sb-line-kv" title="${esc('Storage ' + v.storage.toLocaleString() + ' / inputs ' + num(L.lasts.load) + ' cargo units per second (input per second x its cargo size, Data/stake-processors-data.js), with nothing else stored')}"><span>One full store of inputs lasts <small>with nothing else stored</small></span><b>${this.fmtTime(Math.floor(L.lasts.sec))}</b></div>`;
            return h;
        }
        // the hover text of the fuel line: where the figure comes from
        fuelNote(v) {
            const o = v.out;
            if (o.mode === 'export') return 'Fuel from the export (buildings.json): the on-chain building table is not loaded.';
            const rule = 'The stake burns 1 Fuel per ' + FUEL_DIVISOR + ' units of raw extraction, rounded up per ' + FUEL_WINDOW_S.toLocaleString() + ' s; processor output does not count.';
            if (o.mode === 'chain') return rule + ' This plan: raw extraction ' + o.cappedTotal.toLocaleString() + ' per ' + FUEL_WINDOW_S.toLocaleString() + ' s after richness and the planet\'s ceiling -> ' + o.fuelRaw.toLocaleString() + ' Fuel per ' + FUEL_WINDOW_S.toLocaleString() + ' s.';
            return rule + ' This plan: on base rates, output ' + num(o.fuelRule.out) + ' per second. ' + this.baseNote(o);
        }
        // the production card's ceiling line (mode 'chain'): raw extraction against this planet's ceiling, per hour
        ceilingLine(o) {
            if (!o || o.mode !== 'chain') return '';
            const ph = x => num(x * 3600 / FUEL_WINDOW_S, 0), fam = this.plan.kind === 'cultivation' ? 'cultivation' : 'claim';
            if (o.ceiling === null) return `<p class="sb-ceil" data-ceil="unknown">Raw extraction ${ph(o.nominalTotal)} per hour. This planet's ceiling for a tier ${this.plan.tier} ${fam} stake is not in the chain data, so none is applied.</p>`;
            const head = `Raw extraction ${ph(o.nominalTotal)} of ${ph(o.ceiling)} per hour <small>this planet's ceiling for a tier ${this.plan.tier} ${fam} stake</small>`;
            // over: the ceiling figure first (the card is ~220 px wide); each raw is floored on its own, so one more extractor
            // can still move the total by a unit or two - "nothing but rounding", not "nothing" (2026-12-07 browser drive)
            if (o.isCapped) return `<p class="sb-ceil over" data-ceil="over">At this planet's tier ${this.plan.tier} ${fam} ceiling: ${ph(o.ceiling)} per hour.<br>The extractors would make ${ph(o.nominalTotal)}; every raw is scaled to its share (${num(100 * o.cappedTotal / o.nominalTotal, 1)}%).<br>Another extractor adds nothing but rounding.</p>`;
            return `<p class="sb-ceil" data-ceil="under">${head}<br>Under the ceiling: room for ${ph(o.ceiling - o.nominalTotal)} more per hour.</p>`;
        }
        // where the figures come from: one line, never one per building (a building the chain lacks carries a quiet mark)
        sourceNote() {
            const c = StakeData.chain;
            if (!c) return ' <span class="sb-src" title="Data/stake-chain-data.js did not load">Figures are the export\'s: the on-chain building table is not loaded.</span>';
            const when = c.readAt ? String(c.readAt).slice(0, 10) : '';
            return ' <span class="sb-src">Figures from the on-chain table' + (when ? ' read ' + esc(when) : '') + (c.missed.length ? '; ' + c.missed.length + ' building' + (c.missed.length === 1 ? '' : 's') + ' not on it keep the export\'s (marked *), and their rates, in other units, are left out of the production totals' : ', 0 buildings unmatched') + '.</span>';
        }

        gauge(label, used, max, ok, unit, hint) {
            const f = max > 0 ? Math.min(1, used / max) : (used > 0 ? 1 : 0);
            const C = 2 * Math.PI * 27, arc = C * 0.75;
            const cls = !ok ? 'bad' : (f > 0.85 ? 'warn' : 'ok');
            return `<div class="sb-gauge ${cls}" title="${esc(hint || '')}">
                <svg viewBox="0 0 64 64" width="64" height="64"><circle class="track" cx="32" cy="32" r="27" stroke-dasharray="${arc} ${C}" transform="rotate(135 32 32)"/><circle class="val" cx="32" cy="32" r="27" stroke-dasharray="${arc} ${C}" stroke-dashoffset="${arc * (1 - f)}" transform="rotate(135 32 32)"/></svg>
                <div class="sb-gauge-text"><b>${esc(used.toLocaleString())}</b><span>/ ${esc(max.toLocaleString())}${unit || ''}</span></div>
                <div class="sb-gauge-label">${esc(label)}</div>
            </div>`;
        }

        renderGauges() {
            const el = this.$('sbGauges');
            if (!this.plan) { el.innerHTML = ''; return; }
            const v = this.compute();
            el.innerHTML = this.gauge('Slots', v.slotsUsed, v.slotsMax, v.slotsOk, '', 'Building slots used on this stake')
                + this.gauge('Power', v.powerOut, v.powerIn, v.powerOk, '', `Power drawn / generated (net ${v.power >= 0 ? '+' : ''}${v.power})`)
                + this.gauge('Crew', v.crewNeeded, v.crewSlots, v.crewOk, '', 'Crew needed / crew housed');
        }

        renderPad() {
            const tiles = this.$('sbTiles'), flow = this.root.querySelector('.sb-flow'), empty = this.$('sbEmpty');
            const stage = this.$('sbStage');
            stage.classList.toggle('reduced', !!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
            if (!this.plan) { tiles.innerHTML = ''; flow.innerHTML = ''; empty.hidden = false; this.$('sbPadTitle').textContent = 'Stake pad'; this.$('sbPadSub').textContent = ''; return; }
            empty.hidden = true;
            const p = this.plan, cat = p.planet.type % 8;
            stage.style.setProperty('--pad-tint', CAT_COLOR[cat]);
            this.$('sbPadTitle').textContent = `${p.planet.name || 'Planet'} · tier ${p.tier} ${p.kind === 'cultivation' ? 'cultivation' : 'claim'} stake`;
            this.$('sbPadSub').textContent = `${p.items.length} building${p.items.length === 1 ? '' : 's'}`;
            const rings = ringsOf(p), k = padScale(rings);
            if (this.gridRings !== rings) { const g = this.root.querySelector('.sb-grid'); if (g) g.innerHTML = gridHTML(rings); this.gridRings = rings; }
            stage.classList.toggle('big', rings > RINGS);
            const unit = T.unit(), [ax, ay] = T.anchor(), s = R * k / unit;
            const seen = new Set(this.plan.items.map(i => i.uid));
            // keep existing tile nodes (so the drop animation only plays for new ones), remove the gone, add the new
            // one pass over the tile nodes (a lookup per tile was a DOM scan per tile: 1,448 x 1,448 on a full T5 line)
            const have = new Map();
            tiles.querySelectorAll('[data-uid]').forEach(n => { if (!seen.has(+n.dataset.uid)) n.remove(); else have.set(+n.dataset.uid, n); });
            p.items.forEach(it => {
                if (!it.cell) return;
                const [x, y] = toScreen(it.cell[0], it.cell[1], k);
                const kind = kindOf(it.b), [w, h] = T.size(kind);
                let n = have.get(it.uid);
                if (!n) {
                    n = document.createElement('div');
                    n.className = `tile k-${kind}${it.uid === this.lastAdded ? ' drop' : ''}`;
                    n.dataset.uid = it.uid;
                    n.innerHTML = `<img src="${T.url(kind)}" alt="" draggable="false"><span class="tile-tag">${esc(it.b.name)}</span>`;
                    tiles.appendChild(n);
                }
                n.style.left = (x - ax * s) + 'px'; n.style.top = (y - ay * s) + 'px'; n.style.width = (w * s) + 'px'; n.style.height = (h * s) + 'px';
                n.style.zIndex = 10 + Math.round(y);
            });
            this.lastAdded = null;
            // resource chains: producer -> consumer; hubs -> central hub (faint)
            const pos = new Map(p.items.filter(i => i.cell).map(i => [i.uid, toScreen(i.cell[0], i.cell[1], k)]));
            const paths = [];
            const centre = p.items.find(i => i.b.comesWithStake);
            // the producers of each good, in plan order, found once (was every item x every processor input: 6M tests, 1.7 s)
            const makers = new Map();
            p.items.forEach(src => { if (!src.b.comesWithStake) StakeData.outputs(src.b).forEach(res => { if (!makers.has(res)) makers.set(res, []); const l = makers.get(res); if (l[l.length - 1] !== src) l.push(src); }); });
            p.items.forEach(i => {
                const k = kindOf(i.b);
                if (centre && i !== centre && KIND_GROUP[k] === 'hubs') { const [x1, y1] = pos.get(i.uid), [x2, y2] = pos.get(centre.uid); paths.push(`<path class="hub" d="M${x1} ${y1} L${x2} ${y2}"/>`); }
                if (k !== 'processor') return;
                StakeData.inputs(i.b).forEach(res => {
                    (makers.get(res) || []).forEach(src => {
                        if (src === i) return;
                        const [x1, y1] = pos.get(src.uid), [x2, y2] = pos.get(i.uid);
                        const mx = (x1 + x2) / 2, my = Math.min(y1, y2) - 28;
                        paths.push(`<path class="flow c-${esc(StakeData.resCat(res) || 'raw')}" d="M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}"><title>${esc(StakeData.resName(res))}: ${esc(src.b.name)} → ${esc(i.b.name)}</title></path>`);
                    });
                });
            });
            flow.innerHTML = paths.join('');
            // mark the cells that hold a building
            const used = new Set(p.items.filter(i => i.cell).map(i => i.cell.join(',')));
            this.root.querySelectorAll('.sb-grid .cell').forEach(c => c.classList.toggle('used', used.has(c.dataset.q + ',' + c.dataset.r)));
            this.fit && this.fit();
        }

        fmtTime(sec) {
            if (!sec) return '0';
            if (sec < 60) return sec + ' s';
            const m = Math.round(sec / 60);
            if (m < 60) return m + ' min';
            const h = Math.floor(m / 60), mm = m % 60;
            return h + ' h' + (mm ? ' ' + mm + ' min' : '');
        }

        renderCatalogue() {
            const list = this.$('sbCatList'), count = this.$('sbCatCount');
            const tf = this.$('sbTierF');
            if (!this.plan) { list.innerHTML = '<p class="sb-muted">Pick a planet to see what can be built there.</p>'; count.textContent = ''; tf.innerHTML = ''; return; }
            const ctx = this.ctx(), O = this.compute().out;
            const q = this.cat.q, g = this.cat.group;
            const ft = this.cat.tier === 'all' || (this.cat.tier >= 1 && this.cat.tier <= this.plan.tier) ? this.cat.tier : this.plan.tier;
            tf.innerHTML = this.plan.tier > 1 ? [['all', 'All tiers']].concat(Array.from({ length: this.plan.tier }, (_, i) => [i + 1, 'T' + (i + 1)])).map(([k, n]) => `<button type="button" class="chip${ft === k ? ' on' : ''}" data-ft="${k}">${n}</button>`).join('') : '';
            let rows = this.catalogue().map(b => ({ b, kind: kindOf(b), st: this.status(b, ctx) }));
            if (ft !== 'all') rows = rows.filter(r => r.b.tier === ft);
            if (g !== 'all') rows = rows.filter(r => KIND_GROUP[r.kind] === g);
            if (q) rows = rows.filter(r => r.b.name.toLowerCase().includes(q) || StakeData.outputs(r.b).some(o => StakeData.resName(o).toLowerCase().includes(q)) || StakeData.inputs(r.b).some(o => StakeData.resName(o).toLowerCase().includes(q)));
            const rank = r => (r.st.ok ? (r.st.chain ? 1 : 0) : (r.st.hard ? 3 : 2));
            rows.sort((a, b) => rank(a) - rank(b) || (KIND_GROUP[a.kind] === 'hubs' ? -1 : 0) - (KIND_GROUP[b.kind] === 'hubs' ? -1 : 0) || a.b.name.localeCompare(b.b.name));
            const placed = new Map(); this.plan.items.forEach(i => placed.set(i.b.id, (placed.get(i.b.id) || 0) + 1));
            count.textContent = `${rows.length} of ${this.catalogue().length}`;
            list.innerHTML = rows.length ? rows.map(r => {
                const b = r.b, st = r.st;
                const cls = st.ok ? (st.chain ? 'chain' : 'ok') : (st.hard ? 'locked' : 'hub');
                const ins = StakeData.inputs(b), outs = StakeData.outputs(b);
                let line = '';
                // on the chain's rules the card shows one building's rate on THIS planet (richness applied, before the
                // ceiling) with the base rate in the hover; on base rates it shows the base rate (2026-12-07 browser drive)
                if (r.kind === 'extractor' || r.kind === 'farm') line = Object.entries(b.resourceExtractionRate || {}).map(([k, v]) => {
                    const h = this.hereOf(b, k, v, O), nm = esc(StakeData.resName(k));
                    if (!h) return `+${num(v)} ${nm}`;
                    return `<span class="sb-here" title="${esc('base +' + num(v) + ' per second; ' + (h.rich === null ? 'this planet holds none on chain' : 'at richness ' + h.rich + ' on this planet, before the ceiling'))}">+${num(h.here)} ${nm}</span>`;
                }).join(', ');
                else if (r.kind === 'processor') line = `${ins.map(k => esc(StakeData.resName(k))).join(' + ')} &rarr; ${outs.map(k => esc(StakeData.resName(k))).join(', ')}`;
                else if (b.storage) line = `${b.storage.toLocaleString()} storage`;
                else if (b.crewSlots) line = `houses ${b.crewSlots} crew`;
                else if (b.power > 0) line = `+${b.power} power`;
                const why = st.ok ? (st.chain ? 'an input is not a deposit here: hauled in or made on this stake' : '') : st.missing.map(x => x.text).join('; ');
                const n = placed.get(b.id) || 0;
                return `<div class="sb-bcard ${cls}" data-id="${esc(b.id)}" data-res="${esc(outs.concat(ins).join(' '))}">
                    ${T.thumbHTML(r.kind)}
                    <div class="sb-bbody">
                        <div class="sb-bhead"><span class="nm">${esc(b.name)}${ft === 'all' || b.tier !== this.plan.tier ? ` <i class="sb-bt">T${b.tier}</i>` : ''}${b.chain === false ? '<i class="sb-exp" title="Not in the on-chain table: the export\'s figures">*</i>' : ''}</span>${n ? `<span class="placed">&times;${n}</span>` : ''}</div>
                        <div class="sb-bstats"><span>&#x25A3; ${b.slots}</span><span class="${b.power < 0 ? 'neg' : 'pos'}">&#x26A1; ${b.power > 0 ? '+' : ''}${b.power}</span><span>&#x1F465; ${b.neededCrew || 0}${b.crewSlots ? '/' + b.crewSlots : ''}</span></div>
                        ${line ? `<div class="sb-bline">${line}</div>` : ''}
                        ${why ? `<div class="sb-bwhy">${esc(why)}</div>` : ''}
                    </div>
                    <button type="button" class="sb-add" data-add="${esc(b.id)}" ${st.hard ? 'disabled' : ''} title="${st.hubs.length ? 'Adds the ' + st.hubs.map(h => KIND_LABEL[h]).join(' and ') + ' first' : 'Add to the pad'}">${st.hubs.length ? '+ hub' : '+'}</button>
                </div>`;
            }).join('') : '<p class="sb-muted">Nothing matches.</p>';
        }

        hotDeposits(b) {
            const want = new Set(b ? StakeData.inputs(b).concat(this.extOf(b).map(([k]) => k)) : []);
            this.root.querySelectorAll('#sbDeposits .rtag').forEach(t => t.classList.toggle('hot', want.has(t.dataset.res)));
        }

        // -------------------------------------------------------------- tip
        showTip(id, x, y, item) {
            const b = this.byId(id); if (!b) return;
            const tip = this.$('sbTip'), kind = kindOf(b);
            const st = this.plan ? this.status(b, this.ctx()) : { ok: false, missing: [], hubs: [], hard: true };
            const rows = [['Tier', 'T' + b.tier], ['Slots', b.slots], ['Power', (b.power > 0 ? '+' : '') + b.power], ['Crew needed', b.neededCrew || 0], ['Crew housed', b.crewSlots || 0], ['Storage', (b.storage || 0).toLocaleString()], ['Build time', b.constructionTime ? this.fmtTime(b.constructionTime) : 'with stake'], ['Figures', b.chain ? 'on chain' + (b.costFromExport ? ' (cost: export, per planet type)' : '') : b.chain === false ? 'export (not on chain)' : 'export']];
            const ext = this.extOf(b), rate = StakeData.rates(b), leftOut = (b.rateFromExport || []).filter(k => (b.resourceRate || {})[k] != null);
            tip.innerHTML = `
                <button type="button" class="sb-tip-x" data-tip="close" aria-label="Close">&times;</button>
                <div class="sb-tip-head">${T.thumbHTML(kind, 'tile-thumb lg')}<div><b>${esc(b.name)}</b><span>${esc(KIND_LABEL[kind])}${b.comesWithStake ? ' · comes with the stake' : ''}</span></div></div>
                <div class="sb-tip-grid">${rows.map(([k, v]) => `<span>${k}</span><b>${esc(String(v))}</b>`).join('')}</div>
                ${ext.length ? `<div class="sb-tip-sec"><h5>Extracts ${b.chain ? 'per second' : '/ tick'}</h5>${ext.map(([k, v]) => `<span class="pos">+${num(v)} ${esc(StakeData.resName(k))}${this.richHere(b, k, v)}</span>`).join('')}</div>` : ''}
                ${rate.length ? `<div class="sb-tip-sec"><h5>Rates ${b.chain ? 'per second' : '/ tick'}</h5>${rate.map(([k, v]) => `<span class="${v < 0 ? 'neg' : 'pos'}">${v > 0 ? '+' : ''}${num(v)} ${esc(StakeData.resName(k))}</span>`).join('')}</div>` : ''}
                ${leftOut.includes('fuel') ? '<div class="sb-tip-note">Fuel: a stake rule, see Fuel burn</div>' : ''}
                ${Object.keys(b.constructionCost || {}).length ? `<div class="sb-tip-sec"><h5>Construction cost</h5>${Object.entries(b.constructionCost).map(([k, v]) => `<span>${v} ${esc(StakeData.resName(k))}</span>`).join('')}</div>` : ''}
                ${!item && !st.ok ? `<div class="sb-tip-why">${esc(st.missing.map(m => m.text).join('; '))}</div>` : ''}
                <div class="sb-tip-actions">
                    ${item ? (item.b.comesWithStake ? '' : `<button type="button" class="sb-btn danger" data-tip="remove" data-uid="${item.uid}">Remove</button>`) : `<button type="button" class="sb-btn" data-tip="add" data-id="${esc(b.id)}" ${st.hard ? 'disabled' : ''}>${st.hubs.length ? 'Add with ' + st.hubs.map(h => KIND_LABEL[h]).join(' + ') : 'Add to pad'}</button>`}
                    <button type="button" class="sb-btn ghost" data-tip="recipe" data-name="${esc(b.name)}" data-tier="${b.tier}">Recipe</button>
                </div>`;
            tip.hidden = false;
            const w = tip.offsetWidth, h = tip.offsetHeight;
            tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, x + 12)) + 'px';
            tip.style.top = Math.max(8, Math.min(window.innerHeight - h - 8, y + 12)) + 'px';
            if (window.spaceSounds) window.spaceSounds.openPopup();
        }
        // an extractor's rate on THIS planet (mode 'chain'): the chain's richness applied, one building, before the ceiling
        richHere(b, k, v) {
            const h = this.hereOf(b, k, v, this.plan && b.chain ? this.compute().out : null);
            if (!h) return '';
            if (h.rich === null) return ` <small class="sb-rich none">here 0: not on this planet on chain</small>`;
            return ` <small class="sb-rich">here +${num(h.here)} at richness ${esc(String(h.rich))}, before the ceiling</small>`;
        }
        // one building's rate of cargo k (base v per second) on THIS planet when the plan is on the chain's rules (o = compute().out,
        // mode 'chain'): floor(rate.raw x richInt / 2^48) per 1,024 s, before the ceiling. rich null = the planet lacks the cargo.
        // null when the plan is not on the chain's rules (the page shows base rates then)
        hereOf(b, k, v, o) {
            if (!this.plan || !b.chain || !o || o.mode !== 'chain') return null;
            const cargo = StakeData.resName(k), SO = window.StakeOutput;
            if (!Object.prototype.hasOwnProperty.call(o.rich, cargo)) return { here: 0, rich: null };
            const raw = Math.round(v * SO.WINDOW_S);
            return { here: Number(BigInt(raw) * SO.richInt(o.rich[cargo]) / (2n ** 48n)) / SO.WINDOW_S, rich: richNum(o.rich[cargo]) };
        }
        hideTip() { const tip = this.$('sbTip'); if (tip && !tip.hidden) { tip.hidden = true; } }

        toast(msg, cls) {
            const t = this.$('sbToast');
            t.textContent = msg; t.className = 'sb-toast ' + (cls || ''); t.hidden = false;
            clearTimeout(this._toastT); this._toastT = setTimeout(() => { t.hidden = true; }, 3800);
        }

        // ------------------------------------------------- construction sequence
        construct() {
            if (!this.plan) { this.toast('Pick a planet first.'); return; }
            const v = this.compute();
            if (!v.valid) { this.toast('Fix the plan first: ' + [!v.slotsOk ? 'slots' : '', !v.powerOk ? 'power' : '', !v.crewOk ? 'crew' : ''].filter(Boolean).join(', ') + ' over the limit.', 'bad'); return; }
            if (this.plan.items.length < 2) { this.toast('Add at least one building to construct.'); return; }
            this.stopSequence(); this.hideTip();
            if (window.spaceSounds) window.spaceSounds.scan();
            const order = this.buildOrder(), total = Math.max(1, v.time);
            const stage = this.$('sbStage'), strip = this.$('sbStrip'), tiles = this.$('sbTiles');
            const reduced = stage.classList.contains('reduced');
            stage.classList.add('building');
            tiles.querySelectorAll('.tile').forEach(n => n.classList.add('ghost'));
            strip.hidden = false;
            const steps = order.map(i => ({ i, ms: reduced ? 120 : Math.max(380, Math.min(1900, 9000 * (i.b.constructionTime || 0) / total)) + 250 }));
            let k = 0, elapsed = 0;
            const seq = this.sequence = { timer: null, done: false };
            const step = () => {
                if (seq !== this.sequence) return;
                if (k >= steps.length) {
                    strip.innerHTML = `<div class="sb-strip-done"><b>Facility online</b><span>${order.length} buildings · ${this.fmtTime(v.time)} · ${v.slotsUsed.toLocaleString()} of ${v.slotsMax.toLocaleString()} slots · power ${v.power >= 0 ? '+' : ''}${v.power} · crew ${v.crewNeeded}/${v.crewSlots}</span><button type="button" class="sb-btn ghost" data-stop>Close</button></div>`;
                    strip.querySelector('[data-stop]').addEventListener('click', () => this.stopSequence());
                    stage.classList.remove('building'); stage.classList.add('online');
                    if (window.spaceSounds) window.spaceSounds.success();
                    seq.done = true;
                    return;
                }
                const { i, ms } = steps[k];
                const n = tiles.querySelector(`[data-uid="${i.uid}"]`);
                if (n) { n.classList.remove('ghost'); n.classList.add('rise'); n.style.setProperty('--ms', ms + 'ms'); }
                elapsed += i.b.constructionTime || 0;
                strip.innerHTML = `<div class="sb-strip-row"><span class="st">${k + 1} / ${steps.length}</span><b>${esc(i.b.name)}</b><span class="tm">${i.b.constructionTime ? this.fmtTime(i.b.constructionTime) : 'with stake'}</span><span class="el">elapsed ${this.fmtTime(elapsed)}</span></div><div class="sb-strip-bar"><i style="width:${Math.round(100 * (k + 1) / steps.length)}%"></i></div>`;
                k++;
                seq.timer = setTimeout(step, ms);
            };
            step();
        }
        stopSequence() {
            if (!this.sequence) return;
            clearTimeout(this.sequence.timer); this.sequence = null;
            const stage = this.$('sbStage'); stage.classList.remove('building', 'online');
            this.$('sbTiles').querySelectorAll('.tile').forEach(n => { n.classList.remove('ghost', 'rise'); });
            this.$('sbStrip').hidden = true;
        }

        // ------------------------------------------------------------ charts
        // Plain HTML bars in the page's own style (no Chart.js): thin marks, rounded data ends, 2 px gaps between
        // stacked segments, one hue for nominal series, a warm/cool pair with a neutral axis for signed values,
        // kind colours (validated for CVD) for identity, hover tooltips on every mark, values in text tokens.
        renderCharts() {
            const el = this.$('sbCharts');
            if (!this.plan) { el.innerHTML = ''; return; }
            const v = this.compute(), items = this.plan.items, order = this.buildOrder();
            const KC = { central_hub: 'hub', cultivation_hub: 'hub', extraction_hub: 'hub', processing_hub: 'hub', storage_hub: 'hub', farm_hub: 'hub', power_plant: 'hub', crew_quarters: 'hub', extractor: 'extractor', processor: 'processor', storage_module: 'storage', farm: 'farm' };
            const kc = b => KC[kindOf(b)] || 'hub';
            const legend = `<div class="ch-legend">${[['hub', 'Hubs & support'], ['extractor', 'Extractors'], ['processor', 'Processors'], ['storage', 'Storage'], ['farm', 'Farms']].map(([k, n]) => `<span><i class="c-${k}"></i>${n}</span>`).join('')}</div>`;
            const short = n => n.replace(/^(Ice Giant|Gas Giant|Terrestrial|Volcanic|Barren|Dark|Oceanic) /, '');
            const tip = t => `<span class="ct">${esc(t)}</span>`;

            // 1. power budget: generation right (cool), draw left (warm), one row per building
            const pmax = Math.max(1, ...items.map(i => Math.abs(i.b.power || 0)));
            const prow = items.slice().sort((x, y) => Math.abs(y.b.power || 0) - Math.abs(x.b.power || 0)).map(i => {
                const pw = i.b.power || 0, w = Math.abs(pw) / pmax * 50;
                return `<div class="ch-row"><span class="ch-lbl">${esc(short(i.b.name))}</span><div class="ch-div"><i class="axis"></i>${pw < 0 ? `<b class="neg" style="right:50%;width:${w}%">${tip(short(i.b.name) + ' draws ' + -pw)}</b>` : `<b class="pos" style="left:50%;width:${w}%">${tip(short(i.b.name) + ' generates +' + pw)}</b>`}</div><span class="ch-val ${pw < 0 ? 'neg' : 'pos'}">${pw > 0 ? '+' : ''}${pw}</span></div>`;
            }).join('');
            const power = `<div class="sb-card ch half"><h4>Power budget <span>net ${v.power >= 0 ? '+' : ''}${v.power}</span></h4><div class="ch-key"><span><i class="k-neg"></i>draw ${v.powerOut}</span><span><i class="k-pos"></i>generation ${v.powerIn}</span></div>${prow}</div>`;

            // 2. slots and crew: stacked by kind over the stake's limits
            const byKind = key => { const m = {}; items.forEach(i => { const k = kc(i.b); m[k] = (m[k] || 0) + (i.b[key] || 0); }); return Object.entries(m).filter(([, n]) => n > 0); };
            const stack = (title, parts, max, unit) => {
                const total = parts.reduce((a, [, n]) => a + n, 0), over = total > max, span = Math.max(max, total);
                return `<div class="ch-stack"><div class="ch-stack-head"><span>${title}</span><b class="${over ? 'neg' : ''}">${total.toLocaleString()} / ${max.toLocaleString()}${unit}</b></div><div class="ch-track">${parts.map(([k, n]) => `<b class="c-${k}" style="width:${n / span * 100}%">${tip(k + ': ' + n.toLocaleString())}</b>`).join('')}${over ? '' : `<i class="cap" style="left:${max / span * 100}%"></i>`}</div></div>`;
            };
            const slots = `<div class="sb-card ch half"><h4>Slots and crew <span>tier ${this.plan.tier}</span></h4>${stack('Slots used', byKind('slots'), v.slotsMax, '')}${stack('Crew needed', byKind('neededCrew'), v.crewSlots, ' housed')}${legend}</div>`;

            // 3. build timeline: sequential gantt in build order
            let cum = 0; const T = Math.max(1, v.time);
            const trow = order.map(i => { const d = i.b.constructionTime || 0, x = cum / T * 100, w = Math.max(0.6, d / T * 100); cum += d; return `<div class="ch-row"><span class="ch-lbl">${esc(short(i.b.name))}</span><div class="ch-gantt"><b class="c-${kc(i.b)}" style="left:${x}%;width:${w}%">${tip(short(i.b.name) + ': ' + (d ? this.fmtTime(d) : 'with the stake') + ', done at ' + this.fmtTime(cum))}</b></div><span class="ch-val">${d ? this.fmtTime(d) : '–'}</span></div>`; }).join('');
            const ticks = [0, 0.5, 1].map(f => `<span style="left:${f * 100}%">${this.fmtTime(Math.round(T * f))}</span>`).join('');
            const timeline = `<div class="sb-card ch"><h4>Build timeline <span>${this.fmtTime(v.time)} sequential</span></h4>${trow}<div class="ch-row"><span class="ch-lbl"></span><div class="ch-axis">${ticks}</div><span class="ch-val"></span></div><div class="sb-verdict ${v.valid ? 'ok' : 'bad'}">${v.valid ? 'Plan is valid: slots, power and crew all fit.' : [!v.slotsOk ? `slots over by ${(v.slotsUsed - v.slotsMax).toLocaleString()}` : '', !v.powerOk ? `power short by ${(-v.power).toLocaleString()}` : '', !v.crewOk ? `crew short by ${v.crewNeeded - v.crewSlots}` : ''].filter(Boolean).join(' · ')}</div></div>`;

            // 4. production net per resource: positive right (cool), negative left (warm)
            // the central hub extracts every raw its planet type lists, passively, from the moment the stake exists - shown by default
            const O = v.out, unitS = O.mode === 'export' ? 'per tick' : 'per second';   // an export figure keeps its own label
            const led = O.ledger.filter(r => !r.passive).concat(O.ledger.filter(r => r.passive));
            const nPassive = O.ledger.filter(r => r.passive).length;
            const hubTag = r => r.passive ? '<i class="hubt" title="Passive output of the central hub (only raws this planet has a deposit of)">HUB</i>' : '';
            const nmax = Math.max(0.001, ...led.map(r => Math.abs(r.net)));
            const rowTip = r => r.noYield ? r.name + ': 0 - this planet holds no ' + r.name + ' on chain, so its extractor yields nothing' : r.zeroRich ? r.name + ': 0 - richness 0 on this planet, so its extractor yields nothing' : r.name + ': made +' + num(r.prod) + ', used -' + num(r.cons) + ' ' + unitS + (O.mode === 'export' ? '' : ' (net ' + num(r.net * 3600, 0) + ' per hour)') + (O.isCapped && r.capped < r.nominal ? '; extraction ' + num(r.nominal) + ' scaled to ' + num(r.capped) + ' by the ceiling' : '');
            const nrow = led.map(r => { const w = Math.abs(r.net) / nmax * 50; return `<div class="ch-row${r.passive ? ' passive' : ''}${r.noYield || r.zeroRich ? ' noyield' : ''}"><span class="ch-lbl">${hubTag(r)}${esc(r.name)}</span><div class="ch-div"><i class="axis"></i>${r.noYield ? `<span class="ch-why">not on this planet on chain: yields nothing</span>` : r.zeroRich ? `<span class="ch-why">richness 0 on this planet: yields nothing</span>` : r.net < 0 ? `<b class="neg" style="right:50%;width:${w}%">${tip(rowTip(r))}</b>` : `<b class="pos" style="left:50%;width:${w}%">${tip(rowTip(r))}</b>`}</div><span class="ch-val ${r.net < 0 ? 'neg' : 'pos'}">${(r.net > 0 ? '+' : '') + num(r.net)}</span></div>`; }).join('');
            const foot = O.mode === 'chain'
                ? 'After this planet\'s richness and its ceiling, as the chain computes them; processors run after the ceiling and keep running when an input is short.'
                : O.mode === 'base' ? '<b class="sb-base">' + this.baseNote(O) + '</b>' : 'The export\'s rates (the on-chain building table is not loaded).';
            const prod = `<div class="sb-card ch net"><h4>Net production ${unitS} <span>${nPassive ? 'incl. ' + nPassive + ' from the central hub' : ''}</span></h4>${this.ceilingLine(O)}<div class="ch-key"><span><i class="k-neg"></i>deficit (haul in)</span><span><i class="k-pos"></i>surplus</span></div>${nrow || '<p class="sb-muted">Nothing is produced yet.</p>'}<p class="sb-foot">A negative net must be hauled in (or the chain runs faster than the extractor feeding it). ${foot} <b>HUB</b> rows are the central hub's passive extraction: it comes with the stake and yields, from day one, each raw its planet type lists that this planet has a deposit of.</p></div>`;

            // 5. construction materials: the bill itself - every material as one-hue bars, plus the plan totals
            const cmax = Math.max(1, ...v.cost.map(([, q]) => q));
            const crow = v.cost.map(([k, q]) => { const t = StakeData.resTier(k); return `<div class="ch-row"><span class="ch-lbl">${t ? `<i class="t t${t}">T${t}</i>` : ''}${esc(StakeData.resName(k))}</span><div class="ch-bar"><b style="width:${q / cmax * 100}%">${tip(StakeData.resName(k) + ': ' + q.toLocaleString())}</b></div><span class="ch-val">${q.toLocaleString()}</span></div>`; }).join('');
            const mats = `<div class="sb-card ch"><h4>Bill of materials <span>${v.cost.length} material${v.cost.length === 1 ? '' : 's'}</span></h4>${crow || '<p class="sb-muted">The hub comes with the stake. Add buildings to see what they cost.</p>'}
                <div class="sb-kv"><span>Build time (sequential)</span><b>${this.fmtTime(v.time)}</b></div>
                <div class="sb-kv"><span>Storage on the stake</span><b>${v.storage.toLocaleString()}</b></div>${this.lineKV(v)}
                <div class="sb-kv" title="${esc(this.fuelNote(v))}"><span>Fuel burn <small>${O.mode === 'export' ? 'export' : '1 Fuel per ' + FUEL_DIVISOR + ' raw extracted, rounded up per ' + FUEL_WINDOW_S.toLocaleString() + ' s' + (O.mode === 'base' ? ', on base rates' : '')}</small></span><b class="${O.fuel ? 'neg' : ''}">${O.fuel ? '-' + num(O.fuel) + ' ' + unitS : 'none'}</b></div>
                <p class="sb-foot">${StakeData.chain ? 'Costs, storage and build times (seconds) from the on-chain building table' + (StakeData.chain.readAt ? ' read ' + esc(String(StakeData.chain.readAt).slice(0, 10)) : '') + ' (a Storage Module\'s cost is the chain row with its planet type\'s materials).' : 'Costs from the export (buildings.json): the on-chain building table is not loaded. Times are the export\'s values read as seconds.'}</p></div>`;

            el.innerHTML = mats + prod + timeline + power + slots;
        }

        // ------------------------------------------------------------ export
        async exportPNG() {
            if (!this.plan) { this.toast('Pick a planet first.'); return; }
            const v = this.compute(), p = this.plan;
            const W = 1400, PADX = 40;
            const order = this.buildOrder();
            const rowsL = Math.max(v.cost.length, v.out.ledger.length, order.length);
            const H = 150 + STAGE_H + 60 + 24 * Math.min(rowsL, 22) + 100;
            const c = document.createElement('canvas'); c.width = W * 2; c.height = H * 2;
            const g = c.getContext('2d'); g.scale(2, 2);
            g.fillStyle = '#04060f'; g.fillRect(0, 0, W, H);
            g.fillStyle = '#4fd8ff'; g.font = '700 12px Orbitron, sans-serif'; g.fillText('AEPHIA INDUSTRIES · OPERATIONS HUB · STAKE BUILDER', PADX, 40);
            g.fillStyle = '#fff'; g.font = '700 30px Rajdhani, sans-serif'; g.fillText(`${p.planet.name || 'Planet'} · tier ${p.tier} ${p.kind} stake`, PADX, 78);
            g.fillStyle = '#b4c6ef'; g.font = '500 15px Rajdhani, sans-serif';
            g.fillText(`${p.system.name || p.system.key} · ${CAT_NAME[p.planet.type % 8]} · ${FACTION_LABEL[FACTION[Math.floor(p.planet.type / 8)] || 'oni']} · ${order.length} buildings · slots ${v.slotsUsed.toLocaleString()} / ${v.slotsMax.toLocaleString()} · power ${v.power >= 0 ? '+' : ''}${v.power} · crew ${v.crewNeeded} / ${v.crewSlots} · ${new Date().toLocaleString()}`, PADX, 104);
            // the pad
            const ox = (W - STAGE_W) / 2, oy = 130;
            g.strokeStyle = 'rgba(120,200,255,0.18)'; g.lineWidth = 1;
            const pk = padScale(ringsOf(p));
            spiralOf(ringsOf(p)).forEach(([q, r]) => { const [x, y] = toScreen(q, r, pk); g.beginPath(); for (let i = 0; i < 6; i++) { const a = Math.PI / 180 * (60 * i - 30); const px = ox + x + pk * R * Math.cos(a), py = oy + y + pk * R * Math.sin(a) * SQ; i ? g.lineTo(px, py) : g.moveTo(px, py); } g.closePath(); g.stroke(); });
            const unit = T.unit(), [ax, ay] = T.anchor(), s = pk * R / unit;
            const items = p.items.filter(i => i.cell).map(i => ({ i, xy: toScreen(i.cell[0], i.cell[1], pk) })).sort((a, b) => a.xy[1] - b.xy[1]);
            await Promise.all(items.map(({ i, xy }) => new Promise(res => {
                const kind = kindOf(i.b), [w, h] = T.size(kind), im = new Image();
                im.onload = () => { g.drawImage(im, ox + xy[0] - ax * s, oy + xy[1] - ay * s, w * s, h * s); res(); }; im.onerror = res; im.src = T.url(kind);
            })));
            // three columns
            const y0 = oy + STAGE_H + 40, colW = (W - PADX * 2) / 3;
            const col = (n, title, lines) => {
                const x = PADX + n * colW;
                g.fillStyle = '#4fd8ff'; g.font = '700 11px Orbitron, sans-serif'; g.fillText(title.toUpperCase(), x, y0);
                g.font = '500 14px Rajdhani, sans-serif';
                lines.slice(0, 22).forEach((l, k) => { g.fillStyle = l[2] || '#e6edf7'; g.fillText(l[0], x, y0 + 24 + k * 22); g.textAlign = 'right'; g.fillText(l[1], x + colW - 24, y0 + 24 + k * 22); g.textAlign = 'left'; });
                if (lines.length > 22) { g.fillStyle = '#64748b'; g.fillText(`+ ${lines.length - 22} more`, x, y0 + 24 + 22 * 22); }
            };
            col(0, 'Bill of materials', v.cost.map(([k, q]) => [StakeData.resName(k), q.toLocaleString()]));
            col(1, v.out.mode === 'export' ? 'Production per tick' : v.out.mode === 'base' ? 'Production per second, base rates' : 'Production per second', v.out.ledger.map(r => [r.name, (r.net > 0 ? '+' : '') + num(r.net), r.net < 0 ? '#ff8a7a' : '#7ee8a4']));
            let cum = 0;
            col(2, 'Build order', order.map((i, n) => { cum += i.b.constructionTime || 0; return [`${n + 1}. ${i.b.name}`, this.fmtTime(cum)]; }));
            // the image says which production figures it shows (review 2026-12-07): after richness and the ceiling, or base rates
            const prodSrc = v.out.mode === 'chain' ? 'production after this planet\'s richness and its tier ' + p.tier + ' ceiling, as the chain computes it'
                : v.out.mode === 'base' ? 'production at ' + this.baseNote(v.out).replace(/^Base rates/, 'base rates').replace(/\.$/, '') : 'production from the export';
            g.fillStyle = '#64748b'; g.font = '500 12px Rajdhani, sans-serif'; g.fillText('Generated by the ClaimStake Explorer · ' + (StakeData.chain ? 'figures from the on-chain building table' + (StakeData.chain.readAt ? ' read ' + String(StakeData.chain.readAt).slice(0, 10) : '') + ' · ' + prodSrc : 'figures from the export (buildings.json), times read as seconds'), PADX, H - 24);
            const a = document.createElement('a');
            const now = new Date(), ymd = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
            a.download = `stake_${slug(p.planet.name || 'planet')}_T${p.tier}_${ymd}.png`;
            a.href = c.toDataURL('image/png'); a.click();
            this.toast('PNG exported.');
        }
    }

    // ---- entry point used by app.js when the Construction tab opens
    window.initializeConstructionTab = function () {
        if (window.constructionManager) return;
        const root = document.getElementById('constructionContent');
        if (!root) return;
        window.constructionManager = new StakeBuilder(root);
    };

    // ---- ?stake=<claim stake account address>: open the Stake Builder on that stake (C4 Live links here, 2026-11-26)
    // The page's own app (app.js) is built after DOMContentLoaded and loads its data first, so wait for it, then open
    // the tab, then let the builder check the value and read the stake from the C4 data (openStake).
    window.stakeFromQuery = function (search) {
        try { return new URLSearchParams(search == null ? (window.location && window.location.search) || '' : search).get('stake'); } catch (e) { return null; }
    };
    window.openStakeFromQuery = async function (raw) {
        const app = window.claimStakeApp;
        try {
            if (app && typeof app.switchTab === 'function') await app.switchTab('construction'); else window.initializeConstructionTab();
            if (window.constructionManager) window.constructionManager.openStake(raw);
        } catch (e) { console.error('The stake in the link could not be opened', e); }
    };
    (function () {
        const raw = window.stakeFromQuery();
        if (raw == null || typeof document === 'undefined' || !document.addEventListener) return;
        let tries = 0;
        const go = () => {
            const app = window.claimStakeApp;
            if ((app && app.data) || ++tries > 100) window.openStakeFromQuery(raw);
            else setTimeout(go, 200);
        };
        document.addEventListener('DOMContentLoaded', () => setTimeout(go, 0));
    })();
})();
