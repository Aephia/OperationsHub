// deck-model.js - Command Deck data model (2026-10-04). The one module that joins every data set in the hub:
//   research  (Data/research-data.js: nodes, gate AND-sets, level thresholds - split from the SAGE export)
//   recipes + resources + planets + buildings  (through ResourcesExplorer/resource-model.js and
//             RecipeExplorer/recipe-model.js, the same models those explorers use, so counts agree)
//   ships     (Data/ships-data.js)
// Three engines here, no invented scores (a fourth, Loadout, lives in deck-loadout.js on the Ship Explorer calculator):
//   ResearchModel - what a node needs (prerequisite closure, track levels -> XP, points, ATLAS, tokens) and what it
//                   gates (recipes, stake buildings, stake tiers, hab tiers, ship sizes)
//   StakeEngine   - one claim stake on one planet, holding buildings of its tier and lower: hubs follow what is placed, crew quarters and power
//                   plants are added until crew and power balance, the slot count decides whether it fits;
//                   production per SECOND (extractors + the central hub's passive extraction on this planet's deposits,
//                   processors run at full supply: inputs taken from what the stake makes, the shortfall hauled in).
//                   ON THE CHAIN since 2026-12-07 when Data/stake-chain-data.js, Data/stake-bodies-data.js and
//                   Utils/StakeOutput.js are loaded (engine.chain): the chain's building rows, the planet's chain richness
//                   and ceiling, the chain's fuel rule (Test/command-deck-chain-check.js: every expressible live stake exact)
//   Empire        - many stakes + mining fleets against a production plan's bill: who supplies what, how long
// UNITS: a stake rate is per TICK and a tick is one second (TICK_S below, a fixed fact, not a setting); a ship's
// mining rate is per SECOND. Totals are shown per hour (x 3,600).
// Owner rules applied: a stake is bought per tier and never upgraded; it holds buildings of its tier and LOWER (the
// chain's rule, read 2026-12-04, overturning the 2026-09-27 "tier-N buildings only"; owner 2026-12-07: "we should be
// able to allow low tier buildings"); belts hold no stake; the central hub yields only raws the planet has a deposit
// of; release status is never surfaced.
// A SAVED STAKE'S EXTRACTORS (alloc, 2026-12-07): raw -> n means n extractors AT THE STAKE'S TIER (the only shape
// before lower tiers, so every older save reads the same); raw -> { "<tier>": n, ... } names the tier of each stack
// (e.g. a Tier 3 stake: { "copper-ore": { "1": 6, "2": 2 } }). StakeEngine.stacks() reads both, packAlloc() writes
// the number form whenever a raw has only stake-tier extractors, so an unchanged old plan saves byte-identical.
(function () {
    'use strict';

    const PT_SLUG = ['terrestrial', 'volcanic', 'barren', 'asteroid-belt', 'gas-giant', 'ice-giant', 'dark', 'oceanic'];
    const PT_NAME = ['Terrestrial', 'Volcanic', 'Barren', 'Asteroid Belt', 'Gas Giant', 'Ice Giant', 'Dark', 'Oceanic'];
    const PT_TAG = ['terrestrial-planet', 'volcanic-planet', 'barren-planet', 'asteroid-belt', 'gas-giant-planet', 'ice-giant-planet', 'dark-planet', 'oceanic-planet'];
    const FACTION = ['oni', 'mud', 'ustur'];                       // planet.type / 8, as the Stake Builder reads it
    // TWO CARGOS THE EXPORT MERGES (R2, fix round 1 2026-12-06): on chain Gold (cargo 1104) and Conductive Alloy (12824)
    // are two cargos, so are Resonium (1222) and Lunar Resonator (12825); the export files both under one id (gold,
    // resonium) named after the hub item. Every stake processor making `gold` / `resonium` in the export (Conductive
    // Alloy Processor, Resonium Processor, Lunar Resonator Processor, T1-T5) makes the chain cargo Gold / Resonium (the
    // chain's rate rows in Data/stake-chain-data.js; the export's c4_runtime block carries no output cargo id, and the
    // Deck does not load that 714 KB file - Test/command-deck-check.js B2 holds this table against it). So a processor's
    // gold / resonium (output, and input: Resonium Utility Matrix takes Resonium) is keyed apart: it never satisfies or
    // stops a bill line for the hub items Conductive Alloy / Lunar Resonator
    const CHAIN_OUT = { gold: 'chain-gold', resonium: 'chain-resonium' };
    const CHAIN_OUT_NAME = new Map([['chain-gold', 'Gold'], ['chain-resonium', 'Resonium']]);
    const HUB_FOR = {                                              // required tag -> the hub that grants it
        'enables-extractors': 'extraction-hub', 'enables-processors': 'processing-hub', 'storage-hub': 'storage-hub',
        'enables-storage-modules': 'storage-hub', 'enables-organic-extractors': 'farm-hub', 'enables-plant-extractors': 'farm-hub',
        'enables-biomass-extractor': 'farm-hub', 'enables-food-processor': 'farm-hub'
    };
    // THE CHAIN DECIDES WHICH HUB A BUILDING NEEDS (2026-11-29, owner rule: on chain is always right). HUB_FOR reads the
    // export's descriptive tags and is wrong for 200 of 1,625 buildings: it asks for a farm hub for the Food Processor
    // (chain: processing hub), the Biomass Extractor and Farm (chain: extraction hub) and every cultivation plant
    // extractor and farm (chain: no hub, the cultivation hub alone), and for a storage hub for a Storage Module
    // (chain: none). No building on chain requires a farm hub at all. The runtime tags the chain enforces are in
    // c4_runtime.required_tags (identical to the on-chain table for all 1,625: Test/stake-chain-parity-check.js):
    // 20-24 extraction hub, 30-34 processing hub, 40-44 farm hub, 50-54 storage hub. HUB_FOR is the fallback for a
    // building with no runtime block.
    const RT_HUB = id => (id >= 20 && id <= 24 ? 'extraction-hub' : id >= 30 && id <= 34 ? 'processing-hub' : id >= 40 && id <= 44 ? 'farm-hub' : id >= 50 && id <= 54 ? 'storage-hub' : null);
    const hubsNeeded = b => {
        if (b && b.c4_runtime) return Array.from(new Set((b.c4_runtime.required_tags || []).map(RT_HUB).filter(Boolean)));
        return Array.from(new Set(((b && b.requiredTags) || []).map(t => HUB_FOR[t]).filter(Boolean)));
    };
    const HUB_LABEL = { 'extraction-hub': 'Extraction Hub', 'processing-hub': 'Processing Hub', 'storage-hub': 'Storage Hub', 'farm-hub': 'Farm Hub' };
    // research: the keys node costs and level requirements use -> track label (the node "tag") and thresholds key
    const TRACKS = [
        { key: 'CouncilRank', label: 'Council Rank', xp: 'council_rank' }, { key: 'Pilot', label: 'Pilot', xp: 'pilot' },
        { key: 'Mining', label: 'Mining', xp: 'mining' }, { key: 'Building', label: 'Building', xp: 'building' },
        { key: 'Crafting', label: 'Crafting', xp: 'crafting' }, { key: 'DataRunner', label: 'Data Running', xp: 'data_runner' },
        { key: 'Combat', label: 'Combat', xp: 'combat' }
    ];
    const TRACK_BY_KEY = new Map(TRACKS.map(t => [t.key, t]));
    const TRACK_BY_LABEL = new Map(TRACKS.map(t => [t.label, t]));
    const SIZE_VALUE = { XXS: 'XxSmall', XS: 'XSmall', Small: 'Small', Medium: 'Medium', Large: 'Large', Capital: 'Capital', Commander: 'Commander', Titan: 'Titan' };
    const ATLAS_DECIMALS = 1e8;                                    // the ATLAS mint has 8 decimals; costs are in base units
    const DEV_NOTE = /Phase \d|C4-only|universe\.json|TODO|Combat v2:/;          // editor notes in node descriptions
    const COMBAT_STAT = { hit_chance: 'hit chance', aim_ability: 'aim', crit_multiplier: 'the critical-hit multiplier' };
    const slug = n => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

    // ------------------------------------------------------------------------------------------------ research
    class ResearchModel {
        constructor(data, recipeModel, ships) {
            const D = data || {};
            this.exportDate = D.exportDate || null;
            this.thresholds = D.thresholds || {};
            this.tokenNames = D.tokenNames || {};
            const G = D.gates || {};
            this.gate = { recipes: G.recipes || {}, buildings: G.buildings || {}, claimStakes: G.claimStakes || {}, craftingHabs: G.craftingHabs || {} };
            this.recipeCount = G.recipeCount || 0;
            this.rc = recipeModel || null;
            this.ships = ships || [];
            this.buildNodes(D.nodes || []);
            this.indexGates();
            this.indexZones();
            this.layout = this.computeLayout();
        }

        // ---- zones. A region is a faction's low-risk zone or a medium-risk zone (the export has no high-risk region
        // yet). Access is a character value some nodes grant: security_zone_access (Medium / High) and
        // enemy_faction_zone_access. Several nodes grant the same value, one per activity ladder (scanning in Data
        // Running, extraction in Mining, construction in Building); the export does not say whether each covers
        // every activity, so the grant on the activity's own track is preferred, else the cheapest, and the page
        // names the others.
        indexZones() {
            const cost = n => { const b = this.bill(this.closureOfNode(n), new Set(this.start ? [this.start.id] : [])); return [b.todo, Object.values(b.xp).reduce((a, v) => a + (v || 0), 0), n.order]; };
            const sort = list => list.map(n => ({ n, c: cost(n) })).sort((a, b) => a.c[0] - b.c[0] || a.c[1] - b.c[1] || a.c[2] - b.c[2]).map(x => x.n);
            this.zoneGrants = {
                medium: sort(this.nodes.filter(n => n.grants.security_zone_access === 'MediumRiskZone')),
                high: sort(this.nodes.filter(n => n.grants.security_zone_access === 'HighRiskZone')),
                enemy: sort(this.nodes.filter(n => n.grants.enemy_faction_zone_access))
            };
        }
        // 'own' | 'medium' | 'enemy' | 'high' for a body, seen by a player of `faction` ('mud' | 'oni' | 'ustur')
        zoneClass(body, faction) {
            const z = body.zone || { risk: 'medium' };
            if (z.risk === 'low') return z.faction === faction ? 'own' : 'enemy';
            return z.risk === 'high' ? 'high' : 'medium';
        }
        zoneGrant(cls, preferTrackKey) {
            const list = this.zoneGrants[cls] || [];
            return list.find(n => n.track.key === preferTrackKey) || list[0] || null;
        }

        // How a player of `faction` gets one raw, and the research that takes.
        //   mode 'stake': a tier-1 claim stake where one can extract it (the least research a stake needs: the
        //                 extractor's own gates - drill type, Mining Gear T1, hardness, a faction-building node if
        //                 the kit is faction-locked - plus owning a tier-1 stake), a mining fleet where none can
        //   mode 'fleet': a mining fleet (the export gates no raw behind research for a ship; only the zone counts)
        // In both, the nearest zone class that has it wins: own low-risk zone, then medium risk, then another
        // faction's low-risk zone.
        rawRoute(res, faction, mode, se) {
            const bodies = se.bodiesOf(res.id);
            const exts = (se.extractors.get(res.id + '|1') || []);
            const mine = exts.filter(b => { const f = se.factionTag(b); return !f || f === faction; });
            const order = ['own', 'medium', 'enemy', 'high'];
            // within a zone class: bodies in the player's own territory first, then the richest
            const home = p => (String(p.terr).toLowerCase().startsWith(faction.slice(0, 3)) ? 0 : 1);
            const inClass = cls => bodies.filter(p => this.zoneClass(p, faction) === cls).sort((a, b) => home(a) - home(b) || b.deposits.get(res.id).richness - a.deposits.get(res.id).richness || a.name.localeCompare(b.name));
            const out = { res, route: 'none', cls: null, body: null, extractor: null, zoneNode: null, zoneAlts: [], tags: [], why: '' };
            const finish = (route, cls, body, prefer) => {
                out.route = route; out.cls = cls; out.body = { name: body.name, system: body.system, richness: body.deposits.get(res.id).richness, belt: body.cat === 3 };
                out.zoneNode = this.zoneGrant(cls, prefer); out.zoneAlts = (this.zoneGrants[cls] || []).filter(n => n !== out.zoneNode);
                const tags = new Set(out.zoneNode ? out.zoneNode.tags : []);
                if (route === 'stake') { this.buildingGate(out.extractor.id).forEach(t => tags.add(t)); this.stakeGate(1, se.kindOf(out.extractor)).forEach(t => tags.add(t)); }
                out.tags = Array.from(tags);
                return out;
            };
            if (mode === 'stake') {
                for (const cls of order) {
                    for (const p of inClass(cls)) { const b = p.stakeable && mine.find(x => se.usable(x, p, 1)); if (b) { out.extractor = b; return finish('stake', cls, p, 'Building'); } }
                }
                out.why = !exts.length ? 'no extractor kit' : !mine.length ? `extractor kit locked to ${se.factionTag(exts[0]).toUpperCase()}` : !bodies.some(p => p.stakeable) ? 'found on belts only' : 'no planet a stake can extract it on';
            }
            for (const cls of order) { const list = inClass(cls); if (list.length) return finish('fleet', cls, list[0], 'Mining'); }
            out.why = 'no deposit in the map data';
            return out;
        }
        // The chain under THIS recipe (2026-10-25): the root is the recipe itself and each ingredient resolves by name
        // the way Empire.expand resolves it (rm.recipeByName). 318 output names have several recipes, so the name's
        // DAG (rm.dag) is another recipe's chain for every variant. crafted: the recipes under the root; raws: Map
        // name -> resource; isRaw: the root itself is a raw (a "recipe" with no ingredients, e.g. Copper Ore).
        chainOf(recipe) {
            const rm = this.rc.rm, crafted = [], raws = new Map(), seen = new Set([recipe.outputName]);
            const root = rm.byName.get(recipe.outputName), isRaw = !!(root && root.category === 'raw');
            const walk = rec => (rec.ingredients || []).forEach(i => {
                if (seen.has(i.name)) return;                                     // once per name; also the cycle guard
                seen.add(i.name);
                const res = rm.byName.get(i.name), r = rm.recipeByName.get(i.name);
                if (res && res.category === 'raw') { raws.set(i.name, res); return; }
                if (r && r.ingredients && r.ingredients.length) { crafted.push(r); walk(r); }
            });
            if (isRaw) raws.set(recipe.outputName, root); else walk(recipe);
            return { crafted, raws, isRaw };
        }
        // every raw under a recipe (the raw itself when the goal is a raw), each with its route; tags = the research
        // all of it takes
        gather(recipe, faction, mode, se) {
            const rows = [], tags = new Set();
            if (!this.rc || mode === 'hand') return { rows, tags, mode };
            this.chainOf(recipe).raws.forEach(res => {
                const r = this.rawRoute(res, faction, mode, se); rows.push(r); r.tags.forEach(t => tags.add(t));
            });
            const rank = { own: 0, medium: 1, enemy: 2, high: 3 };
            rows.sort((a, b) => (a.route === 'none') - (b.route === 'none') || (rank[a.cls] || 0) - (rank[b.cls] || 0) || (a.route === 'fleet') - (b.route === 'fleet') || a.res.name.localeCompare(b.res.name));
            return { rows, tags, mode };
        }

        buildNodes(raw) {
            // a node's track is its tag, or the track its cost is paid on (Daily Check-In has no tag)
            const trackOf = n => {
                if (n.tag && TRACK_BY_LABEL.has(n.tag)) return TRACK_BY_LABEL.get(n.tag);
                const xp = n.cost && n.cost.xp_cost ? Object.keys(n.cost.xp_cost)[0] : null;
                return xp && TRACK_BY_KEY.has(xp) ? TRACK_BY_KEY.get(xp) : null;
            };
            this.nodes = []; this.dropped = [];
            raw.forEach((n, order) => {
                const track = trackOf(n);
                const cv = n.character_value_changes || null, cost = n.cost || null, req = n.requirements || null;
                if (!track) { this.dropped.push(n.name); return; }           // no track and no numbers: nothing to draw
                const grants = {}; if (cv) Object.keys(cv).forEach(k => { if (k !== 'research_tags') grants[k] = cv[k]; });
                this.nodes.push({
                    id: n.id, name: n.name, order, track, parentId: n.parent || null, hasData: !!(cv || cost || req),
                    tags: (cv && cv.research_tags) || [], grants,
                    level: (req && req.level) || {}, reqTags: (req && req.required_tags) || [],
                    atlas: (cost && cost.atlas_cost) || 0, points: (cost && cost.xp_cost) || {}, tokens: (cost && cost.token_cost) || {},
                    scalability: n.scalability || '', description: n.description || ''
                });
            });
            this.byId = new Map(this.nodes.map(n => [n.id, n]));
            this.nodeOfTag = new Map();
            this.nodes.forEach(n => n.tags.forEach(t => this.nodeOfTag.set(t, n)));
            // prerequisites: the nodes that grant the required tags (the real gate); a node with no numbers hangs
            // off its editor parent so it still has a place in the tree
            this.nodes.forEach(n => {
                n.prereqs = n.reqTags.map(t => this.nodeOfTag.get(t)).filter(p => p && p !== n);
                n.primary = n.prereqs[0] || (!n.hasData && n.parentId ? this.byId.get(n.parentId) || null : null);
                n.children = [];
            });
            // what a node opens: the nodes that require one of its tags (and the no-number nodes hung off it)
            this.nodes.forEach(n => (n.prereqs.length ? n.prereqs : (n.primary ? [n.primary] : [])).forEach(p => p.children.push(n)));
            const depth = (n, trail) => {
                if (n.depth != null) return n.depth;
                if (trail.has(n)) return 0;
                trail.add(n);
                const ups = n.prereqs.length ? n.prereqs : (n.primary ? [n.primary] : []);
                n.depth = ups.length ? 1 + Math.max(...ups.map(p => depth(p, trail))) : 0;
                trail.delete(n);
                return n.depth;
            };
            this.nodes.forEach(n => depth(n, new Set()));
            // two names are used twice (Enemy Faction Scanning, Deep Space Scanning - once after Contested Space Scanning,
            // once after Regional Tiers): those get their prerequisite as a suffix. byName keeps the bare name as a
            // fallback (the first such node) for old links; links by id are exact
            const uses = new Map(); this.nodes.forEach(n => uses.set(n.name, (uses.get(n.name) || 0) + 1));
            this.byName = new Map();
            this.nodes.forEach(n => {
                n.baseName = n.name;
                if (uses.get(n.name) > 1) n.name = `${n.baseName} (after ${n.primary ? n.primary.name : n.track.label})`;
            });
            this.nodes.forEach(n => this.byName.set(n.name, n));
            this.nodes.forEach(n => { if (!this.byName.has(n.baseName)) this.byName.set(n.baseName, n); });
            this.start = this.nodes.find(n => n.tags.includes(0)) || null;
            this.tracks = TRACKS.filter(t => this.nodes.some(n => n.track === t));
        }

        indexGates() {
            // tag -> the recipes / buildings it is one of the gates of
            this.recipesByTag = new Map(); this.buildingsByTag = new Map();
            const add = (map, tag, id) => { let a = map.get(tag); if (!a) { a = []; map.set(tag, a); } a.push(id); };
            Object.entries(this.gate.recipes).forEach(([id, tags]) => tags.forEach(t => add(this.recipesByTag, t, id)));
            Object.entries(this.gate.buildings).forEach(([id, tags]) => tags.forEach(t => add(this.buildingsByTag, t, id)));
            this.gatedRecipes = Object.keys(this.gate.recipes).length;
            this.gatedBuildings = Object.keys(this.gate.buildings).length;
        }

        // every node needed to hold `tags`, prerequisites included
        closure(tags) {
            const need = new Set(), stack = Array.from(tags || []);
            while (stack.length) {
                const n = this.nodeOfTag.get(stack.pop());
                if (!n || need.has(n)) continue;
                need.add(n);
                n.reqTags.forEach(t => stack.push(t));
            }
            return need;
        }
        closureOfNode(node) { const s = this.closure(node.reqTags); s.add(node); return s; }

        xpFor(trackKey, level) {
            const t = TRACK_BY_KEY.get(trackKey), lv = t && this.thresholds[t.xp];
            if (!level) return 0;
            return lv && level >= 1 && level <= lv.length ? lv[level - 1] : null;
        }

        // what a set of nodes costs. owned (Set of node ids) is left out of the totals: the bill is what is still to do
        bill(nodeSet, owned) {
            const has = owned || new Set();
            const rows = Array.from(nodeSet).sort((a, b) => a.depth - b.depth || a.order - b.order).map(n => ({ node: n, owned: has.has(n.id) }));
            const levels = {}, points = {}, tokens = {}; let atlas = 0, todo = 0;
            rows.forEach(({ node: n, owned: o }) => {
                if (o) return;
                todo++;
                Object.entries(n.level).forEach(([k, v]) => { levels[k] = Math.max(levels[k] || 0, v); });
                Object.entries(n.points).forEach(([k, v]) => { points[k] = (points[k] || 0) + v; });
                Object.entries(n.tokens).forEach(([k, v]) => { const name = this.tokenNames[k] || ('cargo #' + k); tokens[name] = (tokens[name] || 0) + v; });
                atlas += n.atlas;
            });
            const xp = {}; Object.entries(levels).forEach(([k, v]) => { xp[k] = this.xpFor(k, v); });
            return { rows, todo, levels, xp, points, tokens, atlas: atlas / ATLAS_DECIMALS };
        }

        ownedTags(ownedIds) { const s = new Set(); (ownedIds || []).forEach(id => { const n = this.byId.get(id); if (n) n.tags.forEach(t => s.add(t)); }); return s; }

        // ---- gates of things
        recipeGate(outputId) { return this.gate.recipes[outputId] || []; }
        // craft it yourself from raws: the gates of this recipe and of every recipe in its own chain (chainOf). A raw
        // is gathered, not crafted: its "recipe" gate does not apply.
        chainGate(recipe) {
            if (!this.rc) return new Set(this.recipeGate(recipe.outputId));
            const c = this.chainOf(recipe);
            const tags = new Set(c.isRaw ? [] : this.recipeGate(recipe.outputId));
            c.crafted.forEach(r => this.recipeGate(r.outputId).forEach(t => tags.add(t)));
            return tags;
        }
        buildingGate(id) { return this.gate.buildings[id] || []; }
        // kind 'cultivation' reads the cultivation stake's own gate (the same nodes as the claim stake's in the
        // 2026-11-12 export, but a separate entry)
        stakeGate(tier, kind) { return this.gate.claimStakes[(kind === 'cultivation' ? 'cultivation-stake-tier-' : 'claim-stake-tier-') + tier] || []; }
        habGate(id) { return this.gate.craftingHabs[id] || []; }
        shipSizeNode(sizeTier) { const v = SIZE_VALUE[sizeTier]; return v ? this.nodes.find(n => n.grants.max_ship_size === v) || null : null; }
        shipGate(ship) { const n = this.shipSizeNode(ship.sizeTier); return n ? n.tags : []; }

        // ---- what a node is a gate of
        unlocks(node) {
            const recipes = new Set(), buildings = new Set();
            node.tags.forEach(t => { (this.recipesByTag.get(t) || []).forEach(id => recipes.add(id)); (this.buildingsByTag.get(t) || []).forEach(id => buildings.add(id)); });
            const byType = new Map();
            if (this.rc) recipes.forEach(id => { const r = this.rc.byId.get(id); const k = r ? r.typeLabel : 'Other'; byType.set(k, (byType.get(k) || 0) + 1); });
            const stakes = Object.entries(this.gate.claimStakes).filter(([, tags]) => tags.some(t => node.tags.includes(t))).map(([id]) => id);
            const habs = Object.entries(this.gate.craftingHabs).filter(([, tags]) => tags.some(t => node.tags.includes(t))).map(([id]) => id);
            return { recipes: recipes.size, buildings: buildings.size, byType: Array.from(byType.entries()).sort((a, b) => b[1] - a[1]), stakes, habs };
        }
        // recipes whose every gate is held. skip(recipe): leave a recipe out of the count (needs the recipe model)
        craftable(tagSet, skip) {
            if (skip && this.rc) return this.rc.recipes.filter(r => !skip(r) && this.recipeGate(r.outputId).every(t => tagSet.has(t))).length;
            let n = this.recipeCount - this.gatedRecipes;
            Object.values(this.gate.recipes).forEach(tags => { if (tags.every(t => tagSet.has(t))) n++; });
            return n;
        }
        // recipes that become craftable the moment this node is added to what is held
        completes(node, tagSet) {
            const ids = new Set(); node.tags.forEach(t => (this.recipesByTag.get(t) || []).forEach(id => ids.add(id)));
            let n = 0;
            ids.forEach(id => { if (this.gate.recipes[id].every(t => tagSet.has(t) || node.tags.includes(t))) n++; });
            return n;
        }
        available(node, tagSet) { return node.hasData && node.reqTags.every(t => tagSet.has(t)); }

        // What a node gives the player, in words (2026-10-06): the export's own sentence, every
        // character_value_changes grant as a sentence, and the nodes it opens. The export saved its descriptions
        // through the wrong code page (an em dash arrives as "â€”", an apostrophe as "â€™"); repaired here, on
        // display, so the data stays as exported.
        static fixText(s) {
            // the sequences are UTF-8 bytes read as cp1252: C3 A2 = "â", E2 80 = "â€" ...
            return String(s || '').replace(/\s*(?:â€”|â€“)\s*/g, ' - ').replace(/â€™|â€˜/g, '\'')
                .replace(/â€œ|â€\x9d/g, '"').replace(/â€¦/g, '...').replace(/Â /g, ' ').replace(/\s+-\s+-\s+/g, ' - ').trim();
        }
        // what the page shows (2026-10-25): fixText, then the editor's working notes dropped sentence by sentence
        // (release phases, TODOs, file names - owner rule: release status is never surfaced), and the plot sentence
        // that reads as if a stake were upgraded replaced (owner rule: a stake is bought at its tier, never upgraded)
        // name: the node's name - the plot sentence is replaced to fit it (claim stakes, crafting habs; other plots keep
        // their text minus "Upgrades to Tier 5"). A "Combat v2: <stat> (magnitude TODO ...)" note keeps its stat in words.
        static cleanText(s, name) {
            const PLOT = /Base tier is free for all but not productive\.\s*Upgrades to Tier 5\.?/g;
            let t = ResearchModel.fixText(s);
            if (/^Claim Stakes\b/.test(name || '')) t = t.replace(PLOT, 'Lets you own claim stakes of this tier; a stake is bought at its tier and never upgraded.');
            else if (/^Crafting Habs\b/.test(name || '')) t = t.replace(PLOT, 'Lets you own crafting habs of this tier.');
            else t = t.replace(/\s*Upgrades to Tier 5\.?/g, '');
            t = t.replace(/Combat v2:\s*([a-z_]+)(?: tier)?\s*\(magnitude TODO[^)]*\)\.?/g, (m, k) => `Raises ${COMBAT_STAT[k] || k.replace(/_/g, ' ')}; the export gives no magnitude yet.`);
            return t.split(/(?<=[.!?])\s+/).filter(x => x && !DEV_NOTE.test(x)).join(' ').trim();
        }
        grantText(key, v, node) {
            const pct = x => (x > 0 ? '+' : '-') + Math.round(Math.abs(x) * 100) + ' %';
            const perLevel = node && node.scalability === 'Unlimited';        // a prestige track: the grant repeats every level
            const SIZE = { XxSmall: 'XX-Small', XSmall: 'X-Small', Small: 'Small', Medium: 'Medium', Large: 'Large', Capital: 'Capital', Commander: 'Commander', Titan: 'Titan' };
            const ZONE = { MediumRiskZone: 'Travel into medium-risk zones (faction-owned or neutral)', HighRiskZone: 'Travel into high-risk zones' };
            const n = x => Number(x).toLocaleString('en-US');
            switch (key) {
                case 'fleet_size': return { text: `Fleet cap +${n(v)} points${node ? ` (${n(this.fleetCapAt(node))} in total)` : ''}` };
                case 'max_ship_size': return { text: `Fly hulls up to ${SIZE[v] || v}` };
                case 'fleet_concurrency': return { text: `Up to ${n(v)} fleets in operation at once` };
                case 'max_residential_plots': return { text: perLevel ? `+${n(v)} residential (crafting-hab) plot${v === 1 ? '' : 's'} per level` : `Up to ${n(v)} residential (crafting-hab) plots` };
                case 'max_productive_plots': return { text: perLevel ? `+${n(v)} productive (claim-stake) plot${v === 1 ? '' : 's'} per level` : `Up to ${n(v)} productive (claim-stake) plots` };
                case 'max_residential_plot_tier': return { text: `Crafting habs up to tier ${v}` };
                case 'max_productive_plot_tier': return { text: `Claim stakes up to tier ${v}` };
                case 'crafting_job_concurrency_bonus': return { text: `+${n(v)} crafting job${v === 1 ? '' : 's'} running at once` };
                case 'security_zone_access': return { text: ZONE[v] || `Zone access: ${v}` };
                case 'enemy_faction_zone_access': return { text: 'Travel into enemy faction zones' };
                case 'crafting_efficiency_modifier': return { text: `Crafting efficiency ${pct(v)}` };
                case 'crafting_time_modifier': return { text: `Crafting time ${pct(v)}` };
                case 'subwarp_speed_modifier': return { text: `Subwarp speed ${pct(v)}` };
                case 'warp_speed_modifier': return { text: `Warp speed ${pct(v)}` };
                case 'scan_power_modifier': return { text: `Scan power ${pct(v)}` };
                case 'scan_cool_down_modifier': return { text: `Scan cooldown ${pct(v)}` };
                case 'respawn_time_modifier': return { text: `Fleet respawn time ${pct(v)}` };
                case 'warp_lane_fee_modifier': return { text: `Warp lane fees ${pct(v)}` };
                // export 2026-11-19: Warp Cooldown 1-4 and the Targeting ladder
                case 'warp_cooldown_modifier': return { text: `Warp cooldown ${pct(v)}` };
                case 'hit_chance_modifier': return { text: `Hit chance ${pct(v)}` };
                case 'max_daily_streak_length': return { text: `Daily check-in streak up to ${n(v)} days` };
                case 'cargo_categories': return { text: `Carry all ${Array.isArray(v) ? v.length : n(v)} cargo categories` };
                case 'rare_mineral_discovery': {
                    const ids = Object.keys(v || {}), f = ids.length ? v[ids[0]] : 1;
                    const list = ids.map(id => this.tokenNames[id]).filter(Boolean);
                    return { text: `${pct(f - 1)} yield${perLevel ? ' per level' : ''} on ${ids.length} asteroid-mined resources`, list };
                }
                default: return { text: `${key.replace(/_/g, ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : v}`, raw: true };
            }
        }
        // the Fleet Size cap once this node is held: the grants ADD up (each tier's description quotes the running total)
        fleetCapAt(node) { let c = 0; this.closureOfNode(node).forEach(n => { c += +n.grants.fleet_size || 0; }); return c; }
        // the cap ladder, smallest first: the Starting Node's cap, then every node that raises it
        fleetLadder() {
            if (!this._ladder) this._ladder = this.nodes.filter(n => n.grants.fleet_size).map(n => ({ node: n, cap: this.fleetCapAt(n) })).sort((a, b) => a.cap - b.cap);
            return this._ladder;
        }
        // the smallest rung whose cap holds `points` (null above the top rung)
        fleetSizeFor(points) { return this.fleetLadder().find(r => r.cap >= points) || null; }
        benefit(node) {
            return {
                text: ResearchModel.cleanText(node.description, node.baseName || node.name),
                grants: Object.entries(node.grants).map(([k, v]) => this.grantText(k, v, node)),
                leadsTo: node.children.slice().sort((a, b) => a.order - b.order)
            };
        }

        // ---- tree layout: one band per track, x = prerequisite depth, rows from a leaf-order walk of the in-track tree
        computeLayout() {
            const bands = []; let row0 = 0;
            const maxDepth = Math.max(0, ...this.nodes.map(n => n.depth));
            this.tracks.forEach(track => {
                const mine = this.nodes.filter(n => n.track === track);
                const kids = new Map();
                const roots = [];
                mine.forEach(n => { if (n.primary && n.primary.track === track) { (kids.get(n.primary) || kids.set(n.primary, []).get(n.primary)).push(n); } else roots.push(n); });
                let row = 0; const seen = new Set();
                const place = n => {
                    if (seen.has(n)) return n.row; seen.add(n);
                    const ks = (kids.get(n) || []).filter(k => !seen.has(k));
                    if (!ks.length) { n.row = row++; return n.row; }
                    const ys = ks.map(place);
                    n.row = (ys[0] + ys[ys.length - 1]) / 2;
                    return n.row;
                };
                roots.sort((a, b) => a.depth - b.depth || a.order - b.order).forEach(place);
                mine.forEach(n => { if (!seen.has(n)) place(n); n.y = row0 + n.row; });
                bands.push({ track, from: row0, rows: row, count: mine.length });
                row0 += row + 1.2;
            });
            return { bands, rows: row0, maxDepth };
        }
    }
    ResearchModel.TRACKS = TRACKS; ResearchModel.TRACK_BY_KEY = TRACK_BY_KEY; ResearchModel.SIZE_VALUE = SIZE_VALUE;

    // -------------------------------------------------------------------------------------------- claim stakes
    class StakeEngine {
        // ON THE CHAIN (2026-12-07, owner rule 2026-11-29: the chain outranks the export). chainInputs = { stakeChain
        // (Data/stake-chain-data.js), stakeBodies (Data/stake-bodies-data.js), StakeOutput (Utils/StakeOutput.js) }.
        // Not passed (undefined): read from window.stakeChain / window.stakeBodies / window.StakeOutput. Passed as null or
        // {} (or any of the three missing): the export fallback. this.chain is true only with all three present; then
        // every building row carries the chain's slots, power, crew, crew slots, storage and per-second rates (overlay
        // below), stake slots are the chain's, production() goes through StakeOutput.compute and a building with no
        // chain row is left out (this.chainInfo.missed; 0 of 1,625 on the 2026-11-29 tables). this.chain false: the
        // export rows exactly as before this change (the page shows the flag).
        constructor(buildingData, resourceModel, planetData, chainInputs) {
            const B = buildingData || {};
            const W = typeof window !== 'undefined' ? window : {};
            const ci = chainInputs === undefined ? { stakeChain: W.stakeChain, stakeBodies: W.stakeBodies, StakeOutput: W.StakeOutput } : (chainInputs || {});
            const SC = ci.stakeChain, SBd = ci.stakeBodies, SO = ci.StakeOutput;
            this.chain = !!(SC && SC.buildings && SBd && SBd.meta && SBd.bodies && SO && typeof SO.compute === 'function' && typeof SO.fromBundle === 'function');
            this.SO = this.chain ? SO : null; this.SB = this.chain ? SBd : null;
            this.chainInfo = { matched: 0, missed: [], renamed: [] };
            this.bl = this.chain ? this._overlay(B.buildings || [], SC) : (B.buildings || []);
            this.by = new Map(this.bl.map(b => [b.id, b]));
            this.rm = resourceModel;
            this.slots = {};
            // two stake kinds since the 2026-11-12 export: a standard claim stake (central hub) and a cultivation stake
            // (cultivation hub; the organic extractors stand only there). Slots are per kind and tier
            this.slotsCult = {};
            (B.claimStakeDefinitions || []).forEach(d => { if (d.id.startsWith('claim-stake-')) this.slots[d.tier] = d.slots; else if (d.id.startsWith('cultivation-stake-')) this.slotsCult[d.tier] = d.slots; });
            if (this.chain && SC.stakes) Object.values(SC.stakes).forEach(d => { const m = /^(Claim|Cultivation) Stake Tier (\d)$/.exec(String(d.name)); if (m && Number.isInteger(d.slots)) (m[1] === 'Claim' ? this.slots : this.slotsCult)[+m[2]] = d.slots; });
            // extractors by the raw they extract, processors by tier
            this.extractors = new Map(); this.processors = new Map();
            this.bl.forEach(b => {
                const tags = b.addedTags || [];
                if (tags.includes('extractor') && b.resourceExtractionRate) {
                    Object.keys(b.resourceExtractionRate).forEach(raw => { const k = raw + '|' + b.tier; (this.extractors.get(k) || this.extractors.set(k, []).get(k)).push(b); });
                } else if (tags.includes('processor') && b.resourceRate) {
                    (this.processors.get(b.tier) || this.processors.set(b.tier, []).get(b.tier)).push(b);
                }
            });
            // THE CHAIN DECIDES WHERE A PROCESSOR STANDS (2026-12-06): its runtime tags name at most one cargo the body
            // must hold (an id of 300 or more; no building provides one), or none - then it stands on any planet and its
            // inputs are hauled in. Of the 158 Tier 1 processors 86 name one, 72 none (Connection Assembly: tags 8 and
            // 30 only; Conductive Alloy: 8, 30 and 311 Copper Ore). cargo tag -> resource, read off the extractors (one
            // raw extracted, one cargo tag), then off the one-input processors (Zinc Processor: no extractor names its tag)
            this.cargoRes = new Map();
            const cargoTags = b => ((b.c4_runtime && b.c4_runtime.required_tags) || []).filter(t => t >= 300);
            this.bl.forEach(b => { const e = Object.keys(b.resourceExtractionRate || {}), c = cargoTags(b); if (!b.comesWithStake && e.length === 1 && c.length === 1 && !this.cargoRes.has(c[0])) this.cargoRes.set(c[0], e[0]); });
            this.bl.forEach(b => { const i = this.inputs(b), c = cargoTags(b); if (!b.comesWithStake && i.length === 1 && c.length === 1 && !this.cargoRes.has(c[0])) this.cargoRes.set(c[0], i[0][0]); });
            this._cargoTags = cargoTags;
            this.planets = []; this.planetByKey = new Map(); this._bodies = new Map();
            // region -> zone: {LowRiskZone: faction} is that faction's safe zone, a string is the risk level
            const zones = new Map(((planetData && planetData.regionDefinitions) || []).map(g => {
                const z = g.risk_zone;
                if (z && typeof z === 'object' && z.LowRiskZone) return [g.id, { risk: 'low', faction: String(z.LowRiskZone).toLowerCase(), region: g.name }];
                return [g.id, { risk: /high/i.test(String(z)) ? 'high' : 'medium', faction: null, region: g.name }];
            }));
            ((planetData && planetData.mapData) || []).forEach(s => (s.planets || []).forEach((p, i) => {
                const cat = p.type % 8;
                const deposits = new Map(); (p.resources || []).forEach(r => deposits.set(slug(r.name), { name: r.name, richness: r.richness }));
                const pl = { key: s.key + ':' + i, name: p.name, system: s.name || s.key, sysKey: s.key, xy: s.coordinates, type: p.type, cat, slug: PT_SLUG[cat], catName: PT_NAME[cat], faction: FACTION[Math.floor(p.type / 8)] || 'oni', terr: s.closestFaction || s.faction || '', deposits, stakeable: cat !== 3, zone: zones.get(s.regionId) || { risk: 'medium', faction: null, region: '' } };
                this.planets.push(pl); this.planetByKey.set(pl.key, pl);
                deposits.forEach((d, raw) => { (this._bodies.get(raw) || this._bodies.set(raw, []).get(raw)).push(pl); });
            }));
        }
        // export rows -> the same rows with the chain's figures (the Stake Builder's overlay, ClaimStakeExplorer/construction.js:
        // name key = lowercase with every non [a-z0-9] removed, "<name> Tier <tier>" then "<name>"). Rates stay keyed by the
        // Deck's resource ids, per SECOND (chain ps = raw / 1,024); chainExtract / chainNet keep the chain's own rows
        // ({ r: chain cargo name, raw: units per 1,024 s }) for StakeOutput, chainIds maps chain cargo name -> Deck id.
        // A chain cargo whose slug is not one of the export row's keys (15 processors on 2026-11-29: Alpha Strike Serum
        // Processor makes "Berserker Serum", Mineral Metabolizer Processor "Cryo-Metabolic Stimulant", ...) keeps the export's
        // id when exactly one export key of the same sign is left to pair with (listed in chainInfo.renamed), else its slug.
        // The export's fuel rates are dropped: the chain's rows carry no Fuel, the burn is the stake's (StakeOutput R4).
        _overlay(list, SC) {
            const key = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
            const raw = ps => Math.round(Number(ps) * 1024);
            const out = [];
            list.forEach(b => {
                const c = SC.buildings[key(b.name + ' Tier ' + b.tier)] || SC.buildings[key(b.name)];
                if (!c) { this.chainInfo.missed.push(b.id); return; }
                this.chainInfo.matched++;
                const ids = new Map(), exp = new Set(Object.keys(b.resourceExtractionRate || {}).concat(Object.keys(b.resourceRate || {}))), left = [];
                (c.extract || []).concat(c.net || []).forEach(x => { const s = slug(x.r); if (exp.has(s)) ids.set(String(x.r), s); else left.push(x); });
                const taken = new Set(ids.values()), sign = v => Math.sign(Number(v));
                left.forEach(x => {
                    const cand = Object.entries(b.resourceRate || {}).filter(([k, v]) => k !== 'fuel' && !taken.has(k) && sign(v) === sign(x.ps));
                    const peers = left.filter(y => sign(y.ps) === sign(x.ps));
                    if (cand.length === 1 && peers.length === 1) { ids.set(String(x.r), cand[0][0]); this.chainInfo.renamed.push({ id: b.id, chain: String(x.r), deck: cand[0][0] }); }
                    else ids.set(String(x.r), slug(x.r));
                });
                const per = rows => { const o = {}; (rows || []).forEach(x => { const k = ids.get(String(x.r)); o[k] = (o[k] || 0) + Number(x.ps); }); return o; };
                out.push(Object.assign({}, b, {
                    chain: true, chainId: c.id, chainIds: ids,
                    slots: Number(c.slots), power: Number(c.power), neededCrew: Number(c.neededCrew), crewSlots: Number(c.crewSlots), storage: Number(c.storage),
                    resourceExtractionRate: per(c.extract), resourceRate: per(c.net),
                    chainExtract: (c.extract || []).map(x => ({ r: String(x.r), raw: raw(x.ps) })), chainNet: (c.net || []).map(x => ({ r: String(x.r), raw: raw(x.ps) }))
                }));
            });
            return out;
        }
        bodiesOf(raw) { return this._bodies.get(raw) || []; }                     // every body with a deposit of it, belts included
        factionTag(b) { return (b.requiredTags || []).find(t => FACTION.includes(t)) || null; }

        infra(planet, kind, tier) { return this.by.get(`${planet.slug}-${kind}-t${tier}`) || null; }
        resName(id) { if (CHAIN_OUT_NAME.has(id)) return CHAIN_OUT_NAME.get(id); const r = this.rm && this.rm.byId.get(id); return r ? r.name : id.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); }
        // a processor's inputs and outputs under the chain's cargo (R2, fix round 1 2026-12-06): see CHAIN_OUT. Inputs too:
        // Resonium Utility Matrix Processor takes the chain's Resonium (1222), so a Resonium Processor on the same stake
        // feeds it and a hauled one is billed as Resonium. Every reader of a processor's rates goes through these two
        // the hub item the export merged a chain cargo with ('chain-gold' -> "Conductive Alloy"), else null
        chainHub(id) { const k = Object.keys(CHAIN_OUT).find(x => CHAIN_OUT[x] === id); return k ? this.resName(k) : null; }
        rates(b) { const proc = ((b && b.addedTags) || []).includes('processor'); return Object.entries(b.resourceRate || {}).map(([k, v]) => [proc && CHAIN_OUT[k] ? CHAIN_OUT[k] : k, v]); }
        inputs(b) { return this.rates(b).filter(([, v]) => v < 0); }
        outputs(b) { return this.rates(b).filter(([, v]) => v > 0); }

        // the stake kind a building is locked to: 'standard', 'cultivation', or null when it stands on either
        kindOf(b) { const t = (b && b.requiredTags) || []; return t.includes('cultivation-stake-only') ? 'cultivation' : t.includes('standard-stake-only') ? 'standard' : null; }
        slotsOf(tier, kind) { return kind === 'cultivation' && this.slotsCult[tier] != null ? this.slotsCult[tier] : this.slots[tier]; }
        // can this building stand on this planet in a stake of its own kind at this tier (hubs aside)? The stake kind
        // is not judged here: layout() refuses a stake that mixes standard and cultivation buildings
        usable(b, planet, tier) {
            // tier: the STAKE's. A building of that tier or lower stands on it (chain rule, 2026-12-07 in the Deck)
            if (!(b.tier >= 1 && b.tier <= tier)) return false;
            // faction tags still gate, processors included (owner decision 2026-12-04; fix round 1, 2026-12-06, undoes
            // task 8's processor exemption): a building with SEVERAL faction tags stands on a planet of ANY of them
            // (Signal Modulator, "oni" + "ustur", stood nowhere when all were required at once)
            const fac = (b.requiredTags || []).filter(t => FACTION.includes(t));
            if (fac.length && !fac.includes(planet.faction)) return false;
            return (b.requiredTags || []).every(t => {
                if (/-t\d$/.test(t)) return true;                                   // upgrade-path tags: ignored (fixed-tier rule)
                if (t.endsWith('-planet') || t === 'asteroid-belt') return t === PT_TAG[planet.cat];
                if (FACTION.includes(t)) return true;                               // judged above: any of them
                if (t.endsWith('-stake-only') || t === 'organic-focused') return true;   // the stake kind: kindOf / layout
                if (t === 'tier-3-plus') return b.c4_runtime ? true : tier >= 3;   // not a chain rule: on chain Fuel Processor T1 has minimum tier one and no such tag (2026-11-29)
                let m;
                if ((m = /^enables-(.+)-(extraction|farming)$/.exec(t))) return planet.deposits.has(m[1]);
                // a processor: the cargo its chain tags name must be on the body (none named: any planet, inputs hauled
                // in). With no runtime block, the export's old rule: every input a deposit of the planet
                if (/^enables-(.+)-processing$/.test(t)) { const need = this.placeNeeds(b); return need ? need.every(k => planet.deposits.has(k)) : false; }
                return true;                                                         // hub and central-hub tags: the layout adds the hub
            });
        }
        // the resources a processor needs on the body: [] = any planet; null = a cargo tag no extractor or one-input
        // processor maps to a resource (it then stands nowhere rather than everywhere)
        placeNeeds(b) {
            if (!b.c4_runtime) return this.inputs(b).map(([k]) => k);
            const out = this._cargoTags(b).map(t => this.cargoRes.get(t));
            return out.every(Boolean) ? out : null;
        }
        // the hubs a building's placement tags name, plus the storage hub every layout adds, at its tier, on a planet of
        // the type it names (else any stakeable one) - no deposit or input check. For a goal no stakeable planet can
        // hold (a cultivation farm, a processor whose resource no stakeable body carries); a hub's gate is the same on
        // every planet type in the export.
        hubsFor(b) {
            const pt = (b.requiredTags || []).find(t => t.endsWith('-planet'));
            const planet = this.planets.find(p => p.stakeable && (!pt || PT_TAG[p.cat] === pt)); if (!planet) return [];
            const kinds = new Set(['storage-hub']); hubsNeeded(b).forEach(k => kinds.add(k));
            return Array.from(kinds).map(k => this.infra(planet, k, b.tier)).filter(Boolean);
        }
        // the extractor of `raw` at building tier bt (default: the stake's) a tier-`tier` stake on this planet can run
        extractorFor(planet, raw, tier, bt) { const t = bt == null ? tier : bt; return (this.extractors.get(raw + '|' + t) || []).find(b => this.usable(b, planet, tier)) || null; }
        // a saved alloc as stacks [{ raw, t, n }] (shape: head comment). A bare number is n at the stake's tier
        stacks(alloc, tier) {
            const out = [];
            Object.entries(alloc || {}).forEach(([raw, v]) => {
                if (v && typeof v === 'object') Object.keys(v).sort((a, b) => a - b).forEach(t => { const n = v[t]; if (n > 0 && /^[1-5]$/.test(t)) out.push({ raw, t: +t, n }); });
                else if (v > 0) out.push({ raw, t: tier, n: v });
            });
            return out;
        }
        // stacks -> the saved alloc: a raw with only stake-tier extractors is a bare number (the old shape)
        // A Map keyed by raw and Object.fromEntries (own properties only): a raw named "__proto__" can neither write to
        // Object.prototype nor re-parent the result (2026-12-07 review)
        packAlloc(stacks, tier) {
            const by = new Map();
            (stacks || []).forEach(({ raw, t, n }) => { if (n > 0) { let m = by.get(raw); if (!m) by.set(raw, (m = Object.create(null))); m[t] = (m[t] || 0) + n; } });
            return Object.fromEntries(Array.from(by, ([raw, m]) => { const ks = Object.keys(m); return [raw, ks.length === 1 && +ks[0] === tier ? m[ks[0]] : Object.assign({}, m)]; }));
        }
        // raws this planet lets a tier-N stake extract (processable() below: the processors it lets it run). Each row's
        // b / rate is the stake-tier extractor; opts.lower adds the lower tiers (row.tiers: [{ t, b, rate }] ascending,
        // and b / rate then the highest of them) - the stake card's tier picker. Without it (suggestions, auto-fill,
        // Ships vs Stakes) a row is the stake's tier alone, as before 2026-12-07
        extractable(planet, tier, opts) {
            const lower = !!(opts && opts.lower), out = [];
            planet.deposits.forEach((d, raw) => {
                const tiers = [];
                for (let t = lower ? 1 : tier; t <= tier; t++) { const b = this.extractorFor(planet, raw, tier, t); if (b) tiers.push({ t, b, rate: b.resourceExtractionRate[raw] }); }
                if (!tiers.length) return;
                const top = tiers[tiers.length - 1];
                out.push({ raw, name: d.name, richness: d.richness, b: top.b, rate: top.rate, kind: this.kindOf(top.b) || 'standard', tiers });
            });
            return out;
        }
        // the kind of what stands on a stake: 'standard', 'cultivation', or null while nothing kind-locked is placed.
        // Counted in extractors (a processor counts one); the larger side wins and a tie reads standard
        stakeKind(planet, tier, alloc, procs) {
            const n = { standard: 0, cultivation: 0 };
            this.stacks(alloc, tier).forEach(({ raw, t, n: k }) => { const b = this.extractorFor(planet, raw, tier, t), kd = b && this.kindOf(b); if (kd) n[kd] += k; });
            (procs || []).forEach(id => { const b = this.by.get(id), kd = b && this.usable(b, planet, tier) ? this.kindOf(b) : null; if (kd) n[kd] += 1; });
            return n.cultivation > n.standard ? 'cultivation' : n.standard ? 'standard' : null;
        }
        // A saved stake against today's data. Drops the extractors the planet no longer has a deposit or a kit for
        // (gone), the processors that cannot run here (goneProcs) and, when what is left mixes the two stake kinds,
        // everything of the smaller kind (offKind). Returns the cleaned alloc and procs and what went, so the
        // caller can say so. A stack above the stake's tier (saved bytes; a stake holds its tier and lower) is not "gone
        // from the data": it is listed apart in `above` as { raw, t, n }, and its raw's other stacks stay
        cleanStake(planet, tier, alloc, procs) {
            // per stack (raw at a building tier); a raw is named in gone / offKind once, however many of its stacks went
            const gone = [], offKind = [], above = [], note = (list, raw) => { if (!list.includes(raw)) list.push(raw); };
            let st = this.stacks(alloc, tier).filter(x => {
                if (this.extractorFor(planet, x.raw, tier, x.t)) return true;
                if (x.t > tier) above.push({ raw: x.raw, t: x.t, n: x.n }); else note(gone, x.raw);
                return false;
            });
            const runs = (procs || []).filter(id => { const b = this.by.get(id); return !!b && this.usable(b, planet, tier); });
            const kind = this.stakeKind(planet, tier, this.packAlloc(st, tier), runs);
            st = st.filter(x => { const kd = this.kindOf(this.extractorFor(planet, x.raw, tier, x.t)); if (kd && kind && kd !== kind) { note(offKind, x.raw); return false; } return true; });
            const keep = runs.filter(id => { const kd = this.kindOf(this.by.get(id)); return !kd || !kind || kd === kind; });
            return { alloc: this.packAlloc(st, tier), procs: keep, kind, gone, above, offKind, goneProcs: (procs || []).filter(id => !keep.includes(id)) };
        }
        // every processor of the stake's tier and lower that runs here, by tier ascending (a Tier 1 stake: as before)
        processable(planet, tier) { const out = []; for (let t = 1; t <= tier; t++) (this.processors.get(t) || []).forEach(b => { if (this.inputs(b).length && this.usable(b, planet, tier)) out.push(b); }); return out; }

        // One stake: alloc {raw: extractor count at the stake's tier | {tier: count}} (stacks()), procs [processor id]. Hubs follow what is placed (plus the storage
        // hub), then crew quarters and power plants until crew is housed and power is not negative.
        layout(planet, tier, alloc, procs, opts) {
            const o = Object.assign({ storage: true }, opts || {});
            const items = [];                                                        // {b, n, role}
            this.stacks(alloc, tier).forEach(({ raw, t, n }) => { const b = this.extractorFor(planet, raw, tier, t); if (b) items.push({ b, n, role: 'extractor', raw }); });
            (procs || []).forEach(id => { const b = this.by.get(id); if (b && this.usable(b, planet, tier)) items.push({ b, n: 1, role: 'processor' }); });
            // the stake's kind follows what stands on it: one cultivation-only building makes it a cultivation stake
            // (the cultivation hub replaces the central hub); standard-only and cultivation-only buildings never share one
            const kinds = new Set(items.map(it => this.kindOf(it.b)).filter(Boolean));
            const mixed = kinds.size > 1, kind = kinds.has('cultivation') ? 'cultivation' : 'standard';
            const S = this.slotsOf(tier, kind), central = this.infra(planet, kind === 'cultivation' ? 'cultivation-hub' : 'central-hub', tier);
            if (!central || !planet.stakeable) return { ok: false, reason: 'no stake can stand here', kind, S, used: 0, items: [], extractors: 0, processors: 0, hubs: [], ncq: 0, npp: 0, crewNeed: 0, crewCap: 0, power: 0, storage: 0 };
            // each hub kind once, at the LOWEST tier serving every building that needs it (a Tier M hub serves tier <= M:
            // the highest tier among them). The storage hub, like the central hub, crew quarters and power plants, is
            // the stake's tier
            const hubs = new Set(), hubTier = {}; if (o.storage) hubs.add('storage-hub');
            items.forEach(it => hubsNeeded(it.b).forEach(k => { hubs.add(k); hubTier[k] = Math.max(hubTier[k] || 0, it.b.tier); }));
            hubs.forEach(k => { if (k === 'storage-hub' || !hubTier[k]) hubTier[k] = tier; });
            const fixed = Array.from(hubs).map(k => this.infra(planet, k, hubTier[k])).filter(Boolean);
            const cq = this.infra(planet, 'crew-quarters', tier), pp = this.infra(planet, 'power-plant', tier);
            const sum = f => fixed.reduce((a, b) => a + (f(b) || 0), 0) + items.reduce((a, it) => a + (f(it.b) || 0) * it.n, 0);
            const s0 = sum(b => b.slots), p0 = central.power + sum(b => b.power);
            const cap0 = central.crewSlots + sum(b => b.crewSlots), need0 = central.neededCrew + sum(b => b.neededCrew);
            let ncq = 0, npp = 0, cap = cap0, need = need0, pw = p0;
            for (let guard = 0; guard < 20000; guard++) {
                cap = cap0 + ncq * cq.crewSlots + npp * pp.crewSlots;
                need = need0 + ncq * cq.neededCrew + npp * pp.neededCrew;
                pw = p0 + ncq * cq.power + npp * pp.power;
                if (cap < need) ncq++; else if (pw < 0) npp++; else break;
            }
            const used = s0 + ncq * cq.slots + npp * pp.slots;
            const all = [{ b: central, n: 1, role: 'central' }].concat(fixed.map(b => ({ b, n: 1, role: 'hub' })), ncq ? [{ b: cq, n: ncq, role: 'crew' }] : [], npp ? [{ b: pp, n: npp, role: 'power' }] : [], items);
            const extractors = items.filter(i => i.role === 'extractor').reduce((a, i) => a + i.n, 0);
            return {
                ok: used <= S && !mixed, kind, mixed, reason: mixed ? 'standard and cultivation buildings need separate stakes' : (used > S ? 'over the slot budget' : ''),
                S, used, ncq, npp, hubs: Array.from(hubs), hubTier, extractors, processors: items.filter(i => i.role === 'processor').length,
                power: pw, crewCap: cap, crewNeed: need, items: all, central,
                storage: all.reduce((a, it) => a + (it.b.storage || 0) * it.n, 0)
            };
        }

        // spread as many extractors as fit over `raws` (in that order, round-robin)
        autoAlloc(planet, tier, raws, procs) {
            const alloc = {}; let list = raws.filter(r => this.extractorFor(planet, r, tier));
            if (!list.length) return alloc;
            // one stake, one kind: the processors already on it decide, else the first raw in the caller's order
            const kindOfRaw = r => this.kindOf(this.extractorFor(planet, r, tier));
            const procKind = (procs || []).map(id => this.kindOf(this.by.get(id))).find(Boolean);
            const kind = procKind || list.map(kindOfRaw).find(Boolean) || null;
            if (kind) list = list.filter(r => { const k = kindOfRaw(r); return !k || k === kind; });
            if (!list.length) return alloc;
            // ON THE CHAIN (2026-12-07): an extractor that does not raise the stake's capped raw total (the planet's
            // ceiling, StakeOutput R2) is not placed: once the stake is over its ceiling the fill stops, and a raw whose
            // next extractor adds nothing leaves the rotation. The export fallback fills every slot, as before
            let cap = this.chain ? this.cappedRaw(planet, tier, alloc, procs) : null;
            for (let i = 0, guard = 0; guard < 5000 && list.length; guard++) {
                i = i % list.length;
                const next = Object.assign({}, alloc); next[list[i]] = (next[list[i]] || 0) + 1;
                if (!this.layout(planet, tier, next, procs).ok) break;
                if (cap) {
                    if (cap.isCapped) break;
                    const c = this.cappedRaw(planet, tier, next, procs);
                    if (c.total <= cap.total) { list.splice(i, 1); continue; }
                    cap = c;
                }
                alloc[list[i]] = next[list[i]];
                i++;
            }
            return alloc;
        }
        // ON THE CHAIN: the stake's capped raw total (extraction after the planet's ceiling, the central hub's passive rows
        // included, processors excluded) as StakeOutput's integer per 1,024 s, and whether it is over the ceiling. null off chain
        cappedRaw(planet, tier, alloc, procs) {
            if (!this.chain) return null;
            const r = this.chainOutput(planet, tier, this.layout(planet, tier, alloc, procs)).perWindow;
            return { total: r.cappedTotal, nominal: r.nominalTotal, ceiling: r.ceiling, isCapped: r.isCapped };
        }
        // what ONE more extractor of `raw` at building tier t (default: the stake's) adds to the capped raw total, per
        // SECOND: { gain, before, after, isCapped (the stake as it is), ok (the layout with it fits) }. gain 0 on a capped
        // stake: the card can say the extractor adds nothing (manual + stays allowed). null off chain or without such an extractor
        extractorGain(planet, tier, alloc, procs, raw, t) {
            if (!this.chain) return null;
            const bt = t == null ? tier : t; if (!this.extractorFor(planet, raw, tier, bt)) return null;
            const st = this.stacks(alloc, tier); const hit = st.find(x => x.raw === raw && x.t === bt);
            if (hit) hit.n++; else st.push({ raw, t: bt, n: 1 });
            const next = this.packAlloc(st, tier), a = this.cappedRaw(planet, tier, alloc, procs), b = this.cappedRaw(planet, tier, next, procs), W = this.SO.WINDOW_S;
            return { gain: (b.total - a.total) / W, before: a.total / W, after: b.total / W, isCapped: a.isCapped, ok: this.layout(planet, tier, next, procs).ok };
        }
        // the planet's chain body for a stake family (StakeOutput.fromBundle), cached; null when the planet is not in the bundle
        bodyOf(planet, family) {
            const memo = this._bodyMemo || (this._bodyMemo = new Map()), k = planet.key + '|' + family;
            if (memo.has(k)) return memo.get(k);
            let b = null;
            try { b = this.SO.fromBundle(this.SB, String(planet.system || ''), String(planet.name || ''), family); } catch (e) { b = null; }
            memo.set(k, b);
            return b;
        }
        // StakeOutput.compute over a layout's buildings: one stack per chain building (q = how many stand), the chain's
        // own rows (per 1,024 s), the planet's body for the stake's family. Returns per SECOND (/ WINDOW_S, here and only
        // here): avail (Map Deck id -> capped extraction, the central hub's passive rows included), ext / passive (the same
        // split by source: the hub's share of a cargo is its nominal share, so a capped cargo is split pro rata), fuel, and
        // the fields production() adds (perWindow = the module's own result, per 1,024 s)
        chainOutput(planet, tier, L) {
            const SO = this.SO, W = SO.WINDOW_S, family = L.kind === 'cultivation' ? 'cultivation' : 'standard';
            const body = planet && planet.stakeable !== false ? this.bodyOf(planet, family) : null;
            const stacks = new Map(), names = new Map();
            (L.items || []).forEach(it => {
                const k = it.b.chainId, s = stacks.get(k);
                if (s) s.q += it.n; else stacks.set(k, { q: it.n, b: it.b });
                (it.b.chainIds || new Map()).forEach((id, r) => { if (!names.has(r)) names.set(r, id); });
            });
            const toStack = s => ({ q: s.q, extract: s.b.chainExtract || [], net: s.b.chainNet || [] });
            const res = SO.compute({ tier, family, stacks: Array.from(stacks.values()).map(toStack), body });
            const hub = (L.items || []).find(it => it.role === 'central'), hubNom = new Map();
            if (hub && body) SO.compute({ tier, family, stacks: [toStack({ q: 1, b: hub.b })], body: { rich: body.rich, ceilDay: null } }).rows.forEach(r => hubNom.set(r.r, r.nominal));
            const id = r => names.get(r) || slug(r), avail = new Map(), ext = new Map(), passive = new Map();
            res.rows.forEach(r => {
                if (!(r.capped > 0)) return;
                const k = id(r.r), hp = Math.min(hubNom.get(r.r) || 0, r.nominal), pv = hp === r.nominal ? r.capped : r.capped * hp / r.nominal;
                avail.set(k, (avail.get(k) || 0) + r.capped / W);
                if (pv > 0) passive.set(k, (passive.get(k) || 0) + pv / W);
                if (r.capped - pv > 0) ext.set(k, (ext.get(k) || 0) + (r.capped - pv) / W);
            });
            return {
                avail, ext, passive, fuel: res.fuel / W, perWindow: res,
                fields: {
                    chain: true, ceiling: res.ceiling == null ? null : res.ceiling / W, nominal: res.nominalTotal / W, capped: res.cappedTotal / W,
                    isCapped: res.isCapped, lost: (res.nominalTotal - res.cappedTotal) / W, complete: res.complete,
                    body: body ? { key: String(planet.system) + '|' + String(planet.name), family, sub: body.sub } : null, perWindow: res
                }
            };
        }

        // production per SECOND (a stake tick is one second).
        // ON THE CHAIN (this.chain, 2026-12-07): extraction, the planet's ceiling, the fuel burn and the processors' rates
        // are StakeOutput.compute over the layout's buildings (chainOutput above) with the planet's chain body
        // (StakeOutput.fromBundle(stakeBodies, planet.system, planet.name, family)) - richness is the planet's chain value,
        // always; opts.richness is ignored (richness: false gives the same figures). The module works in integer units per
        // 1,024 s; chainOutput divides by StakeOutput.WINDOW_S once, so every figure below is per second. The export's
        // per-building fuel rates play no part: fuel = the module's burn, ceil(capped raw / 500) per 1,024 s.
        // OFF THE CHAIN (export fallback, this.chain false): the export's rates; richness: multiply deposit-based extraction
        // by the deposit's richness (an assumption the page states); fuel = the export's per-building fuel rates.
        // A processor's inputs (fix round 1, 2026-12-06): a placed processor runs at FULL supply. Each input is taken
        // first from what the stake makes (extracted, the hub's passive trickle, or the output of another processor on
        // it, which runs first) and the shortfall is hauled in: hauled = need - min(need, made). So making more of an
        // input on the stake never lowers a processor's output; it only hauls less. (Before this round a processor ran at
        // the fraction its own-made inputs allowed, so one extractor of a hauled input could CUT its output.)
        // Returns, beside the totals:
        //   hauled:   Map id -> per tick hauled in, over the stake
        //   procs[i]: { b, fed, makes, from, hauled, bill }. fed = the share of the processor's input units the stake
        //             itself makes (0..1; it no longer limits the output). from[j] = { id, name, rate, used, own, haul,
        //             hauled (true when any of it is hauled) }. hauled = the inputs with a shortfall, rate = per tick
        //             hauled. bill = Map id -> per tick of hauled goods embedded in what it makes (its own hauls plus
        //             those carried in the same-stake inputs it took).
        //   embedded: Map good id -> Map hauled id -> per tick, the hauled goods carried in the stake's NET output of
        //             that good (an input taken from a pool takes that pool's share of what it carries). Summed over the
        //             net goods it equals `hauled`: every hauled unit ends in something the stake puts out.
        // Processors that feed another one run first; a processor with no inputs makes nothing.
        //   extracted / passive: Map raw -> per second (on chain: after the ceiling; the hub's share of a capped cargo is
        //             pro rata to its nominal share). net = what the stake puts out per second (processor outputs included,
        //             the fuel burn NOT netted: fuel is its own field, as before). On chain net - hauled - fuel (on fuel)
        //             is the chain's out / use (Test/command-deck-chain-check.js).
        //   chain (bool), ceiling (per second, null when the body or its ceiling is unknown), nominal (uncapped raw total
        //             per second), capped (raw total after the ceiling), isCapped, lost (nominal - capped), complete (false:
        //             the planet is not in the bodies bundle - extraction left out, never invented), body ({ key
        //             "<system>|<planet>", family, sub } or null), perWindow (StakeOutput's result, per 1,024 s; null off chain)
        production(planet, tier, alloc, procs, opts) {
            const o = Object.assign({ richness: false }, opts || {});
            const L = this.layout(planet, tier, alloc, procs, o);
            let ext = new Map(), passive = new Map(), avail, co = null;
            if (this.chain) {
                co = this.chainOutput(planet, tier, L);
                ext = co.ext; passive = co.passive; avail = new Map(co.avail);
            } else {
                const mult = raw => (o.richness && planet.deposits.has(raw) ? planet.deposits.get(raw).richness : 1);
                L.items.forEach(it => {
                    if (it.role === 'extractor') ext.set(it.raw, (ext.get(it.raw) || 0) + it.n * it.b.resourceExtractionRate[it.raw] * mult(it.raw));
                    if (it.role === 'central') Object.entries(it.b.resourceExtractionRate || {}).forEach(([raw, v]) => { if (planet.deposits.has(raw)) passive.set(raw, v * mult(raw)); });   // owner rule 2026-10-03
                });
                avail = new Map(ext); passive.forEach((v, k) => avail.set(k, (avail.get(k) || 0) + v));
            }
            const made = new Map(), hauled = new Map(), procRows = [];
            const pItems = L.items.filter(it => it.role === 'processor');
            // feeders first: a processor runs once no processor still waiting makes one of its inputs (a loop runs as placed)
            const order = [], wait = pItems.slice();
            while (wait.length) {
                const i = wait.findIndex(it => !wait.some(w => w !== it && this.outputs(w.b).some(([k]) => this.inputs(it.b).some(([q]) => q === k))));
                order.push(wait.splice(i < 0 ? 0 : i, 1)[0]);
            }
            // content: good id -> Map hauled id -> per tick carried in the stake's pool of that good
            const content = new Map(), EPS = 1e-12;
            order.forEach(it => {
                const ins = this.inputs(it.b), outs = this.outputs(it.b), f = ins.length ? 1 : 0, bill = new Map();
                let needSum = 0, ownSum = 0;
                const from = ins.map(([k, v]) => {
                    const need = -v * f, have = Math.max(0, avail.get(k) || 0), took = Math.min(need, have), haul = need - took > EPS ? need - took : 0;
                    if (took > 0) {
                        const c = content.get(k), s = took / have;
                        if (c) c.forEach((a, h) => { bill.set(h, (bill.get(h) || 0) + a * s); c.set(h, a * (1 - s)); });
                        avail.set(k, have - took);
                    }
                    if (haul) { hauled.set(k, (hauled.get(k) || 0) + haul); bill.set(k, (bill.get(k) || 0) + haul); }
                    needSum += need; ownSum += took;
                    return { id: k, name: this.resName(k), rate: -v, used: need, own: took, haul, hauled: haul > 0 };
                });
                const outSum = outs.reduce((a, [, v]) => a + v * f, 0);
                outs.forEach(([k, v]) => {
                    made.set(k, (made.get(k) || 0) + v * f); avail.set(k, (avail.get(k) || 0) + v * f);
                    if (outSum > 0 && bill.size) { const c = content.get(k) || content.set(k, new Map()).get(k); bill.forEach((a, h) => c.set(h, (c.get(h) || 0) + a * v * f / outSum)); }
                });
                procRows.push({ b: it.b, fed: needSum > 0 ? ownSum / needSum : 0, makes: outs.map(([k, v]) => ({ id: k, name: this.resName(k), rate: v, out: v * f })), from, hauled: from.filter(x => x.haul > 0).map(x => ({ id: x.id, name: x.name, rate: x.haul })), bill });
            });
            const net = new Map(); avail.forEach((v, k) => { if (v > EPS) net.set(k, v); });
            const embedded = new Map(); net.forEach((v, k) => { const c = content.get(k); if (!c) return; const m = new Map(); c.forEach((a, h) => { if (a > EPS) m.set(h, a); }); if (m.size) embedded.set(k, m); });
            let fuel = 0;
            if (co) fuel = co.fuel;
            else L.items.forEach(it => { const v = (it.b.resourceRate || {}).fuel; if (v < 0) fuel += -v * it.n; });
            const sum = m => { let a = 0; m.forEach(v => { a += v; }); return a; }, raw0 = sum(ext) + sum(passive);
            return Object.assign({ layout: L, net, extracted: ext, passive, made, hauled, procs: procRows, fuel, embedded },
                co ? co.fields : { chain: false, ceiling: null, nominal: raw0, capped: raw0, isCapped: false, lost: 0, complete: true, body: null, perWindow: null });
        }

        // ---- Ships vs Stakes on the chain (2026-12-07). A stake is compared on a REAL planet: its richness multiplies the
        // extractors and its ceiling caps the stake's raw total (StakeOutput through production()). refPlanet picks the
        // planet, stakeOn builds the stake with n extractors there, stakeAtCeiling the smallest n that reaches the ceiling.
        // The raw's richness on a planet: on chain the body's value for the raw's chain cargo (StakeOutput.fromBundle,
        // the family of the raw's extractor at this tier), else the export deposit's. null = no deposit, no extractor
        // here, or (on chain) no body / no richness row for it
        richnessOf(planet, raw, tier) {
            const d = planet && planet.deposits.get(raw); if (!d) return null;
            if (!this.chain) return d.richness;
            const b = this.extractorFor(planet, raw, tier); if (!b) return null;
            const body = this.bodyOf(planet, this.kindOf(b) === 'cultivation' ? 'cultivation' : 'standard'); if (!body) return null;
            const r = Array.from(b.chainIds || new Map()).find(([, id]) => id === raw);
            const v = r && body.rich[r[0]];
            // the bundle holds a short decimal, or the stored U16F48 integer as a string (StakeOutput.richInt)
            return v == null ? null : typeof v === 'string' ? Number(BigInt(v)) / 2 ** 48 : Number(v);
        }
        // The reference planet for `raw` at stake tier `tier`, seen by a player of `faction` (rule, 2026-12-07): among the
        // stakeable planets of that faction's territory (planet.terr, 'MUD' | 'ONI' | 'UST') that hold the raw, can host its
        // extractor at that tier and have a richness for it (richnessOf), the LOWEST richness, ties by name then key; none
        // in the territory -> the same over every territory (home false); none anywhere -> null.
        // Returns { planet, richness, home }
        refPlanet(raw, tier, faction) {
            const memo = this._refMemo || (this._refMemo = new Map()), key = raw + '|' + tier + '|' + faction;
            if (memo.has(key)) return memo.get(key);
            const terr = String(faction || '').slice(0, 3).toUpperCase();
            const all = this.bodiesOf(raw).filter(p => p.stakeable && this.extractorFor(p, raw, tier)).map(p => ({ planet: p, richness: this.richnessOf(p, raw, tier) })).filter(x => x.richness != null);
            const best = list => list.slice().sort((a, b) => a.richness - b.richness || a.planet.name.localeCompare(b.planet.name) || a.planet.key.localeCompare(b.planet.key))[0] || null;
            const own = best(all.filter(x => String(x.planet.terr).toUpperCase() === terr)), any = own ? null : best(all);
            const out = own ? Object.assign({ home: true }, own) : any ? Object.assign({ home: false }, any) : null;
            memo.set(key, out);
            return out;
        }
        // the most extractors of `raw` a tier-`tier` stake on this planet holds (the layout really places n), 0 = none
        maxOn(planet, tier, raw) {
            const memo = this._maxMemo || (this._maxMemo = new Map()), key = planet.key + '|' + tier + '|' + raw;
            if (memo.has(key)) return memo.get(key);
            let max = 0;
            if (this.extractorFor(planet, raw, tier)) for (let n = 1; n < 5000; n++) { const L = this.layout(planet, tier, { [raw]: n }, []); if (!L.ok || L.extractors !== n) break; max = n; }
            memo.set(key, max);
            return max;
        }
        // A tier-`tier` stake on `planet` with n extractors of `raw` (clamped to 1..max; none or 0 = the ceiling's count,
        // stakeAtCeiling). Figures per SECOND, through production(): perTick = the stake's output of THIS raw after the
        // ceiling (its extractors and the hub's passive row of it, if any); other = the hub's passive rows of OTHER raws
        // (left out of perTick; they count against the ceiling); capped / nominal / ceiling = the raw totals (atCeiling:
        // nominal >= ceiling - capped itself sits a few units under it, each cargo's share is floored); fuel = the
        // engine's burn for this plan on this planet. kCeil = the smallest count whose capped raw total reaches the ceiling
        // (null: the slots run out first, or the ceiling is unknown / off chain). gainNext = what one more extractor adds
        // (extractorGain; null at max or off chain)
        stakeOn(planet, tier, raw, n) {
            const max = this.maxOn(planet, tier, raw); if (!max) return null;
            const kCeil = this._kCeil(planet, tier, raw, max);
            const k = Math.max(1, Math.min(max, Math.floor(n) || kCeil || max)), alloc = { [raw]: k };
            const pr = this.production(planet, tier, alloc, [], { richness: false }), L = pr.layout;
            const perTick = (pr.extracted.get(raw) || 0) + (pr.passive.get(raw) || 0);
            let other = 0; pr.passive.forEach((v, id) => { if (id !== raw) other += v; });
            const g = k < max ? this.extractorGain(planet, tier, alloc, [], raw) : null;
            return {
                tier, raw, k, max, kCeil, planet, richness: this.richnessOf(planet, raw, tier), rate: (this.extractorFor(planet, raw, tier).resourceExtractionRate || {})[raw] || 0,
                perTick, other, capped: pr.capped, nominal: pr.nominal, ceiling: pr.ceiling, isCapped: pr.isCapped, atCeiling: pr.ceiling != null && pr.nominal >= pr.ceiling,
                chain: pr.chain, complete: pr.complete, fuel: pr.fuel, fuelPerUnit: perTick > 0 ? pr.fuel / perTick : null, gainNext: g ? g.gain : null,
                storage: L.storage, ncq: L.ncq, npp: L.npp, used: L.used, S: L.S, crew: L.crewNeed, kind: L.kind
            };
        }
        // the stake at its ceiling: the smallest extractor count that reaches it, else every extractor that fits
        stakeAtCeiling(planet, tier, raw) { return this.stakeOn(planet, tier, raw, 0); }
        _kCeil(planet, tier, raw, max) {
            if (!this.chain) return null;
            const memo = this._kCeilMemo || (this._kCeilMemo = new Map()), key = planet.key + '|' + tier + '|' + raw;
            if (memo.has(key)) return memo.get(key);
            let out = null;
            for (let n = 1; n <= max; n++) { const c = this.cappedRaw(planet, tier, { [raw]: n }, []); if (c.ceiling == null) break; if (c.nominal >= c.ceiling) { out = n; break; } }
            memo.set(key, out);
            return out;
        }

        // LEGACY (export reference, before 2026-12-07): the "full stake" - every extractor that fits, all on one raw, on a
        // made-up planet with no body and no ceiling. The Ships vs Stakes tab no longer uses it (stakeOn above); kept for
        // Test/command-deck-check.js and the layout checks in Test/command-deck-loadout-check.js
        fullStake(tier, raw) { const s = this.stakeBase(tier, raw); return s && this.stakeWith(tier, raw, s.max); }
        // the same stake with n of those extractors (1..max): fewer extractors, less crew, power and fuel; storage is the
        // hubs' and does not change
        stakeWith(tier, raw, n) {
            const s = this.stakeBase(tier, raw); if (!s) return null;
            const k = Math.max(1, Math.min(s.max, Math.floor(n) || s.max)), L = this.layout(s.fake, tier, { [raw]: k }, []);
            return { tier, raw, k, max: s.max, rate: s.rate, perTick: k * s.rate, storage: L.storage, ncq: L.ncq, npp: L.npp, used: L.used, S: L.S, crew: L.crewNeed, kind: L.kind };
        }
        // a planet the extractor stands on, and how many fit (cached per tier and raw)
        stakeBase(tier, raw) {
            const key = tier + '|' + raw, memo = this._stakeBase || (this._stakeBase = new Map());
            if (memo.has(key)) return memo.get(key);
            const b = (this.extractors.get(raw + '|' + tier) || [])[0] || null;
            let out = null;
            if (b) {
                const fake = { slug: 'terrestrial', cat: Math.max(0, PT_TAG.findIndex(t => (b.requiredTags || []).includes(t))), faction: (b.requiredTags || []).find(t => FACTION.includes(t)) || 'oni', stakeable: true, deposits: new Map([[raw, { name: raw, richness: 1 }]]) };
                fake.slug = PT_SLUG[fake.cat];
                // "n fit" counts only when the layout really placed n extractors: a kit no stake accepts places none,
                // and an empty layout is ok at every n (2026-11-11: that read as a 4,999-extractor stake)
                let max = 0; for (let n = 1; n < 5000; n++) { const L = this.layout(fake, tier, { [raw]: n }, []); if (!L.ok || L.extractors !== n) break; max = n; }
                if (max) out = { fake, rate: b.resourceExtractionRate[raw], max };
            }
            memo.set(key, out);
            return out;
        }
    }
    StakeEngine.HUB_LABEL = HUB_LABEL; StakeEngine.PT_NAME = PT_NAME;

    // ------------------------------------------------------------------------------------------------- empire
    class Empire {
        // fleetPoints: Data/combat-data.js fleetPoints ({ classes, composition_limits }); optional
        constructor(stakeEngine, recipeModel, ships, fleetPoints) {
            this.se = stakeEngine; this.rc = recipeModel; this.rm = recipeModel.rm;
            this.pointClass = new Map(((fleetPoints && fleetPoints.classes) || []).map(c => [c.class, c]));
            this.limits = (fleetPoints && fleetPoints.composition_limits) || {};
            this.ships = (ships || []).map(s => ({
                name: s.name, size: s.sizeTier, spec: s.spec, crew: (s.crew && s.crew.required) || 0,
                rate: (s.stats && s.stats.mining && s.stats.mining.asteroidMiningRate) || 0,
                food: (s.stats && s.stats.mining && s.stats.mining.asteroidMiningFoodRate) || 0,
                cargo: (s.stats && s.stats.capacities && s.stats.capacities.cargoCapacity) || 0
            }));
            this.shipByName = new Map(this.ships.map(s => [s.name, s]));
            this.miners = this.ships.filter(s => s.rate > 0).sort((a, b) => b.rate - a.rate || a.name.localeCompare(b.name));
        }

        // Fleet-capacity points (2026-10-25): what a hull counts against the Fleet Size cap - the export's
        // capacity_points, which differ from combat_points only for a Titan (128 vs 81). null: no class row.
        capacityPoints(shipName) {
            const s = this.shipByName.get(shipName); if (!s) return null;
            const c = this.pointClass.get(SIZE_VALUE[s.size] || String(s.size || '').replace(/\s+/g, ''));
            return c ? c.capacity_points : null;
        }
        // each fleet row is one fleet: count x capacity points against the cap, and the composition limits
        // (max_titans, max_commanders_plus_titans) checked per fleet. fleets: [{id, ship, count}]
        fleetPoints(fleets) {
            const L = this.limits, rows = (fleets || []).map(f => {
                const s = this.shipByName.get(f.ship), n = Math.max(1, +f.count || 1), p = this.capacityPoints(f.ship);
                const titans = s && s.size === 'Titan' ? n : 0, big = s && (s.size === 'Titan' || s.size === 'Commander') ? n : 0;
                const warn = [];
                if (L.max_titans != null && titans > L.max_titans) warn.push(`${titans} Titans (at most ${L.max_titans} a fleet)`);
                if (L.max_commanders_plus_titans != null && big > L.max_commanders_plus_titans) warn.push(`${big} Commander and Titan hulls (at most ${L.max_commanders_plus_titans} a fleet)`);
                return { id: f.id, ship: f.ship, count: n, each: p, points: p == null ? null : p * n, warn };
            });
            const known = rows.filter(r => r.points != null);
            return { rows, max: known.reduce((a, r) => Math.max(a, r.points), 0), sum: known.reduce((a, r) => a + r.points, 0), unknown: rows.length - known.length };
        }

        // the plan's bill, expanded like the Recipe Explorer's planner but stopping at anything in `stop` (goods a
        // stake processor already makes). items: [{id, qty}]. haul (optional): Map name -> [{ name, perUnit }], the inputs
        // a stake hauls in for each unit of a good it makes; they are billed (and expanded) where the walk stops.
        // A plan GOAL in `stop` stops too (fix round 1, 2026-12-06; before, the goal was always crafted from its recipe,
        // so a stake making the goal moved no number): it is a leaf the stake's output covers, and its hauls are billed.
        expand(items, stop, haul) {
            const stopAt = stop || new Set(), hauls = haul || new Map();
            const leaves = new Map(), crafts = new Map(), steps = new Map(), byItem = [];
            let sequential = 0;
            const walk = (name, qty, trail, viaRecipe, own) => {
                const res = this.rm.byName.get(name), rec = viaRecipe || this.rm.recipeByName.get(name);
                const isRaw = res && res.category === 'raw';
                const craftable = !isRaw && rec && rec.ingredients && rec.ingredients.length && !trail.has(name) && !stopAt.has(name);
                if (!craftable) {
                    leaves.set(name, (leaves.get(name) || 0) + qty); own.set(name, (own.get(name) || 0) + qty);
                    // a good a stake processor makes: what that stake hauls in for it is demand too
                    if (stopAt.has(name) && !trail.has(name) && hauls.has(name)) { trail.add(name); hauls.get(name).forEach(h => walk(h.name, qty * h.perUnit, trail, null, own)); trail.delete(name); }
                    return;
                }
                const n = Math.ceil(qty / (rec.outputQuantity || 1));
                crafts.set(name, (crafts.get(name) || 0) + n); sequential += n * (rec.constructionTime || 0);
                // the step the schedule needs: one craft's time, what one craft makes, what one craft takes
                if (!steps.has(name)) steps.set(name, { name, each: rec.constructionTime || 0, outQ: rec.outputQuantity || 1, ings: rec.ingredients.map(i => ({ name: i.name, qty: i.quantity })) });
                trail.add(name);
                rec.ingredients.forEach(i => walk(i.name, i.quantity * n, trail, null, own));
                trail.delete(name);
            };
            (items || []).forEach(it => { const rec = this.rc.byId.get(it.id); if (!rec) return; const own = new Map(); walk(rec.outputName, it.qty, new Set(), rec, own); byItem.push({ id: it.id, name: rec.outputName, qty: it.qty, leaves: own }); });
            let craftCount = 0; crafts.forEach(n => { craftCount += n; });
            return { leaves, crafts, steps, craftCount, sequential, byItem };
        }

        // ---- hab schedule (2026-10-08): the plan's crafts placed on the hab's job lanes, in dependency order.
        // plan: expand()'s result (crafts: Map name -> count, steps: Map name -> { each, outQ, ings }).
        // hab:  { lanes: [{ label, speed }] } or { jobs: n } (n lanes at 1x). A lane runs one craft at a time and a
        //       craft on it takes each / speed seconds. Raws are taken as in hand (gathering them is the bill).
        // Rule: a craft may start when every crafted input it takes is in the pool (made - reserved >= the recipe's
        // quantity) and a lane is free; the fastest free lane takes the ready craft with the longest tail (its own time
        // plus the longest tail of anything that uses it); on a tie the kind the lane just ran, then more crafts left.
        // Each start records
        // what it waited for - an input finishing (the chain) or the lane's previous craft (the queue) - so the chain
        // from the last craft back to time 0 is the critical path, and its waits say where the time went.
        // Batches (2026-10-24): a plan over MAX_JOBS crafts (one Ammo TTN T5 is 236 million) is placed in batches - a
        // job is up to `batch` crafts of one kind, taking batch x each / speed and its inputs x batch - so the loop stays
        // bounded. Each kind keeps at least one batch per lane; under the cap every batch is one craft, as before.
        schedule(plan, hab) {
            const EPS = 1e-9, MAX_JOBS = 20000;
            const src = hab && hab.lanes && hab.lanes.length ? hab.lanes : Array.from({ length: Math.max(1, Math.floor((hab && hab.jobs) || 1)) }, () => ({ speed: 1 }));
            const lanes = src.map((l, i) => ({ i, label: l.label || `Job ${i + 1}`, speed: l.speed > 0 ? +l.speed : 1, freeAt: 0, last: null, busy: 0, jobs: [] }));
            const counts = (plan && plan.crafts) || new Map(), steps = (plan && plan.steps) || new Map();
            const types = [];
            counts.forEach((n, name) => { const s = steps.get(name); if (n > 0 && s) types.push({ name, total: n, left: n, each: s.each || 0, outQ: s.outQ || 1, ings: [], raw: s.ings, made: 0, reserved: 0, doneAt: -1, doneNow: 0, lastDone: null, users: [], first: null, last: null, laneTime: 0, onPath: 0 }); });
            const byName = new Map(types.map(t => [t.name, t]));
            types.forEach(t => { t.ings = t.raw.filter(i => byName.has(i.name)).map(i => ({ ty: byName.get(i.name), qty: i.qty })); t.ings.forEach(i => i.ty.users.push(t)); delete t.raw; });
            const memo = new Map(), tail = t => { if (memo.has(t.name)) return memo.get(t.name); memo.set(t.name, 0); const v = t.each + (t.users.length ? Math.max(...t.users.map(tail)) : 0); memo.set(t.name, v); return v; };
            types.forEach(t => { t.tail = tail(t); });
            const crafts = types.reduce((a, t) => a + t.total, 0), batched = crafts > MAX_JOBS;
            types.forEach(t => { t.batch = batched ? Math.max(1, Math.ceil(t.total / Math.max(lanes.length, Math.ceil(t.total * MAX_JOBS / crafts)))) : 1; });
            const size = t => Math.min(t.batch, t.left);                                  // crafts in the kind's next job
            const ready = t => t.left > 0 && t.ings.every(i => i.ty.made - i.ty.reserved >= i.qty * size(t) - EPS);
            const jobs = []; let left = crafts, t = 0, guard = 0, complete = true;
            const finish = () => { let any = false; lanes.forEach(l => { const j = l.last; if (j && !j.done && j.end <= t + EPS) { j.done = true; const ty = byName.get(j.name); ty.made += ty.outQ * j.n; ty.doneNow += ty.outQ * j.n; ty.doneAt = t; ty.lastDone = j; ty.last = j.end; any = true; } }); return any; };
            while (left > 0) {
                if (++guard > 5e6) { complete = false; break; }
                const done = finish();
                let started = false;
                const free = lanes.filter(l => l.freeAt <= t + EPS).sort((a, b) => b.speed - a.speed || a.i - b.i);
                for (const lane of free) {
                    const cands = types.filter(ready); if (!cands.length) break;
                    const same = ty => (lane.last && lane.last.name === ty.name ? 1 : 0);          // on a tie, keep the kind the lane just ran
                    cands.sort((a, b) => b.tail - a.tail || same(b) - same(a) || b.left - a.left || a.name.localeCompare(b.name));
                    const ty = cands[0], n = size(ty);
                    let cause = { kind: t > 0 ? 'free' : 'start', job: null };
                    ty.ings.forEach(i => { const s = i.ty; if (Math.abs(s.doneAt - t) <= EPS && s.made - s.reserved - s.doneNow < i.qty * n - EPS) cause = { kind: 'input', job: s.lastDone }; });
                    if (cause.kind !== 'input' && lane.last && Math.abs(lane.last.end - t) <= EPS) cause = { kind: 'lane', job: lane.last };
                    ty.ings.forEach(i => { i.ty.reserved += i.qty * n; });
                    const job = { id: jobs.length, name: ty.name, lane: lane.i, k: ty.total - ty.left + 1, n, start: t, end: t + n * ty.each / lane.speed, cause, done: false };
                    jobs.push(job); lane.jobs.push(job); lane.last = job; lane.freeAt = job.end; lane.busy += job.end - t;
                    if (ty.first == null) ty.first = t; ty.laneTime += job.end - t; ty.left -= n; left -= n; started = true;
                }
                if (started || done) { if (lanes.some(l => l.last && !l.last.done && l.last.end <= t + EPS)) continue; if (started) continue; }
                const busy = lanes.filter(l => l.last && !l.last.done);
                if (!busy.length) { complete = false; break; }                          // nothing runs and nothing is ready: cannot happen on a DAG
                const next = Math.min(...busy.map(l => l.last.end));
                if (next > t + EPS) { t = next; types.forEach(ty => { ty.doneNow = 0; }); }
            }
            finish();
            const makespan = jobs.reduce((a, j) => (j.end > a ? j.end : a), 0);            // no spread: a big plan has 100k+ jobs and overflows the stack
            // the critical path: from the craft that finishes last, back through what each one waited for
            const onPath = new Set(); const chain = [];
            let cur = jobs.length ? jobs.reduce((a, j) => (j.end > a.end ? j : a), jobs[0]) : null;
            while (cur) { onPath.add(cur.id); chain.unshift(cur); cur = cur.cause.job; }
            const path = []; chain.forEach(j => { const seg = path[path.length - 1]; if (seg && seg.name === j.name && seg.lane === j.lane && Math.abs(seg.end - j.start) <= EPS && j.cause.kind === 'lane') { seg.n += j.n; seg.end = j.end; } else path.push({ name: j.name, lane: j.lane, n: j.n, start: j.start, end: j.end, kind: j.cause.kind }); byName.get(j.name).onPath += j.end - j.start; });
            const pathBy = { input: 0, lane: 0, start: 0 }; chain.forEach(j => { pathBy[j.cause.kind === 'input' ? 'input' : j.cause.kind === 'lane' ? 'lane' : 'start'] += j.end - j.start; });
            // runs: consecutive crafts of one kind on one lane, for drawing
            lanes.forEach(l => { l.runs = []; l.jobs.forEach(j => { const r = l.runs[l.runs.length - 1]; if (r && r.name === j.name && Math.abs(r.end - j.start) <= EPS) { r.n += j.n; r.end = j.end; r.path = r.path || onPath.has(j.id); } else l.runs.push({ name: j.name, n: j.n, start: j.start, end: j.end, path: onPath.has(j.id) }); }); l.util = makespan > 0 ? l.busy / makespan : 0; });
            const work = types.reduce((a, ty) => a + ty.total * ty.each, 0), speedSum = lanes.reduce((a, l) => a + l.speed, 0);
            const byType = types.map(ty => ({ name: ty.name, crafts: ty.total, each: ty.each, outQ: ty.outQ, first: ty.first, last: ty.last, laneTime: ty.laneTime, onPath: ty.onPath, tail: ty.tail, needs: ty.ings.map(i => i.ty.name) })).sort((a, b) => a.first - b.first || b.tail - a.tail || a.name.localeCompare(b.name));
            return { lanes: lanes.map(l => ({ i: l.i, label: l.label, speed: l.speed, busy: l.busy, util: l.util, jobs: l.jobs, runs: l.runs })), jobs, crafts: crafts - left, batched, makespan, path, pathBy, byType, work, speedSum, parallel: speedSum > 0 ? work / speedSum : 0, chain: types.length ? Math.max(...types.map(ty => ty.tail)) : 0, complete };
        }

        // the Crafting Hab Explorer's saved build as job lanes: the hab's own jobs at 1x, each station's jobs at its speed,
        // and a storage's job bonus at 1x where the model has one (the export states one; on chain a storage gives no
        // job, so with the chain table loaded there is none). rows: HubModel.plan(items).rows
        static lanesFromHab(rows) {
            const lanes = [];
            const list = (rows || []).filter(r => r && r.item);
            list.filter(r => r.item.kind === 'hab').forEach(r => { for (let j = 0; j < (r.item.jobs || 0) * ((r.it && r.it.qty) || 1); j++) lanes.push({ label: `Hab T${r.item.tier || '?'}`, speed: 1, kind: 'hab' }); });
            list.filter(r => r.item.kind === 'station').sort((a, b) => (b.item.speed || 1) - (a.item.speed || 1)).forEach(r => { for (let q = 0; q < r.it.qty; q++) for (let j = 0; j < (r.item.jobs || 0); j++) lanes.push({ label: `${r.item.size || ''} station${r.it.qty > 1 ? ' ' + (q + 1) : ''}`.trim(), speed: r.item.speed || 1, kind: 'station' }); });
            list.filter(r => r.item.kind === 'storage').forEach(r => { for (let j = 0; j < (r.item.jobs || 0) * r.it.qty; j++) lanes.push({ label: `Storage T${r.item.tier || '?'} bonus`, speed: 1, kind: 'storage' }); });
            return lanes;
        }

        // ---- operations (2026-10-26, the Empire map): what every stake and fleet makes, burns and moves, per hour.
        // fleets carry a task: 'mine' (raw at body; dest = drop-off system key, '' = mined at the body, nothing hauled),
        // 'haul' (a stake's whole output from the stake to dest) or 'supply' (R4 - Fuel, Food, Ammunition, Repair Kit -
        // from dest to the stake, for everything based there; see R4 below).
        // opts: { richness, galaxy: Galaxy, stats: shipName -> flat stat row (Loadout) }
        // A trip is Loadout.trip / Loadout.mine over the straight-line map distance between the two systems, read as AU
        // (the export's speeds are AU/s; nothing states the map's unit). Cargo is counted 1 unit = 1 CU.
        ops(stakes, fleets, opts) {
            const o = Object.assign({ richness: false }, opts || {}), G = o.galaxy, LO = window.CommandDeck.Loadout;   // richness: read off chain only (the fallback's base figures); on chain it is the planet's, always
            const perHour = 3600 / TICK_S, ledger = new Map();
            // `haulIn`: per hour of `burned` that is a stake processor's hauled input (fix round 1: the ledger says so)
            const put = (name, field, v, who, haul) => { if (!(v > 0)) return; const r = ledger.get(name) || ledger.set(name, { name, made: 0, burned: 0, haulIn: 0, by: [] }).get(name); r[field] += v; if (haul) r.haulIn += v; r.by.push({ who, field, v, haul: !!haul }); };
            const stakeRows = (stakes || []).map(s => {
                const planet = this.se.planetByKey.get(s.key); if (!planet) return null;
                const p = this.se.production(planet, s.tier, s.alloc, s.procs, { richness: o.richness });
                let out = 0; p.net.forEach((v, id) => { out += v * perHour; put(this.se.resName(id), 'made', v * perHour, `T${s.tier} ${planet.name}`); });
                const fuel = p.fuel * perHour; put('Fuel', 'burned', fuel, `T${s.tier} ${planet.name} (power plants and hub)`);
                p.hauled.forEach((v, id) => put(this.se.resName(id), 'burned', v * perHour, `T${s.tier} ${planet.name} (hauled in for its processors, modelled at full supply)`, true));
                return { id: s.id, label: `T${s.tier} ${planet.name}`, planet, tier: s.tier, out, fuel, storage: p.layout.storage, hauled: 0, supplied: 0, haulers: [], suppliers: [] };
            }).filter(Boolean);
            const stakeById = new Map(stakeRows.map(r => [r.id, r]));
            const fleetRows = (fleets || []).map(f => {
                const task = f.task === 'haul' || f.task === 'supply' ? f.task : 'mine', n = Math.max(1, +f.count || 1);
                const st = o.stats ? o.stats(f.ship) : null, ship = this.shipByName.get(f.ship);
                const row = { id: f.id, task, ship: f.ship, count: n, label: `${n} × ${String(f.ship).replace(/^Armstrong /, '')}`, perHour: 0, fuel: 0, food: 0, ammo: 0, d: null, trip: null, warn: [] };
                if (task === 'mine') {
                    const body = this.se.planetByKey.get(f.body); row.raw = f.raw; row.body = body || null;
                    const dest = G && f.dest && G.byKey.get(f.dest);
                    if (dest && body && st) {
                        row.dest = dest; row.d = G.dist(body.sysKey, dest.key);
                        const m = LO.mine(st, row.d, 'warp', f.richness || 1);
                        if (m) { const cyc = n * 3600 / m.cycle; row.trip = m; row.perHour = st.cargo_capacity * cyc; row.fuel = m.fuel * cyc; row.food = m.food * cyc; row.ammo = m.ammo * cyc; if (!m.trip.tankOk) row.warn.push('one round trip burns more fuel than the tank holds'); }
                    } else if (ship && body && f.raw) { row.perHour = ship.rate * n * (f.richness || 1) * 3600; row.food = ship.food * n * 3600; }
                    const shares = this.fleetShares(f); row.raws = shares.map(s => s.name); if (row.raws.length > 1) row.raw = row.raws.join(', ');   // shown on the map and the ledger
                    shares.forEach(s => put(s.name, 'made', row.perHour * s.share, row.label));
                } else {
                    const src = stakeById.get(f.from), dest = G && f.dest && G.byKey.get(f.dest);
                    row.stake = src || null; row.dest = dest || null;
                    row.cap = 0; row.busy = 0;
                    if (src && dest && st) {
                        row.d = G.dist(src.planet.sysKey, dest.key);
                        const t = LO.trip(st, row.d, 'warp');
                        if (t) { row.trip = t; row.cap = t.perHour * n; row.fuelPerUnit = t.fuelPerUnit; if (!t.tankOk) row.warn.push('one round trip burns more fuel than the tank holds'); }
                        (task === 'haul' ? src.haulers : src.suppliers).push(row);
                    }
                }
                if (task === 'mine') { put('Fuel', 'burned', row.fuel, row.label); put('Food', 'burned', row.food, row.label); put('Ammunition', 'burned', row.ammo, row.label); }
                return row;
            });
            // a run flies only when there is cargo: the haulers of a stake share its output (the suppliers its R4 need)
            // in proportion to their capacity, and burn fuel for what they move. What they cannot move fills the storage.
            const share = (rows, need) => {
                const cap = rows.reduce((a, r) => a + r.cap, 0), k = cap > 0 ? Math.min(1, need / cap) : 0;
                rows.forEach(r => { r.busy = k; r.perHour = r.cap * k; r.fuel = r.perHour * (r.fuelPerUnit || 0); put('Fuel', 'burned', r.fuel, r.label); });
                return { cap, moved: cap * k };
            };
            // R4 (owner, 2026-10-26: "all R4 supply"): the four basics - Fuel, Food, Ammunition, Repair Kit (the toolkit).
            // A stake is the base of: its own buildings (fuel; the export lists no other stake upkeep), its haul runs
            // (they refuel there) and every mining fleet whose drop-off is the stake's system (it restocks there). An R4
            // supply run brings that base's need, its hold shared over the four by need. A fleet that drops off at a
            // starbase restocks there instead: its R4 is in the ledger as burned, to buy at that starbase.
            const baseOf = new Map(); stakeRows.forEach(r => { if (!baseOf.has(r.planet.sysKey)) baseOf.set(r.planet.sysKey, r); });
            stakeRows.forEach(r => {
                const h = share(r.haulers, r.out);
                r.hauled = h.moved; r.haulCap = h.cap;
                r.backlog = Math.max(0, r.out - h.cap);
                r.fullIn = r.backlog > 0 && r.storage > 0 ? r.storage / r.backlog : Infinity;   // hours
                r.r4 = { need: { Fuel: r.fuel + r.haulers.reduce((a, x) => a + x.fuel, 0), Food: 0, Ammunition: 0, 'Repair Kit': 0 }, from: [] };
            });
            fleetRows.forEach(f => { if (f.task !== 'mine' || !f.dest) return; const b = baseOf.get(f.dest.key); if (!b) return; f.base = b; b.r4.need.Fuel += f.fuel; b.r4.need.Food += f.food; b.r4.need.Ammunition += f.ammo; b.r4.from.push(f.label); });
            stakeRows.forEach(r => {
                const need = r.r4.need, total = R4.reduce((a, k) => a + need[k], 0), q = share(r.suppliers, total), k = total > 0 ? q.moved / total : 0;
                r.r4.total = total; r.r4.brought = Object.fromEntries(R4.map(n => [n, need[n] * k])); r.r4.gap = Math.max(0, total - q.cap);
                r.supplied = q.moved; r.supplyCap = q.cap;
                r.fuelGap = Math.max(0, need.Fuel - r.r4.brought.Fuel);
            });
            const rows = Array.from(ledger.values()).map(r => Object.assign(r, { net: r.made - r.burned }));
            return { stakes: stakeRows, fleets: fleetRows, rows, ledger, perHour };
        }

        // stakes: [{id, key, tier, alloc, procs}], fleets: [{id, ship, count, raw (name), richness, task?}]
        // Supply is returned per hour (a stake tick is TICK_S seconds).
        // fleetPerSec (optional): fleet -> units a second it delivers (the Empire map's mining cycle), else rate at the body
        coverage(items, stakes, fleets, opts) {
            const o = Object.assign({ richness: false }, opts || {});   // off chain only, as in ops()
            const perTickToHour = 3600 / TICK_S;
            const sources = [];
            // The bill stops at a good a stake processor makes AND the stake puts out (net > 0). A good the stake makes
            // but turns all of into a downstream good (net 0) is not stopped: the plan crafts it like any good (fix round
            // 1, 2026-12-06 - before, it read "made by a stake processor" with 0 supply). `used` lists those names.
            // haul: per stopped good, the hauled goods carried in each unit the stakes put out (production().embedded:
            // a chained processor's feeder hauls reach the bill through its consumer's output), over every stake making it
            const stop = new Set(), used = new Set();
            const hNet = new Map(), hIn = new Map();
            (stakes || []).forEach(s => {
                const planet = this.se.planetByKey.get(s.key); if (!planet) return;
                const p = this.se.production(planet, s.tier, s.alloc, s.procs, { richness: o.richness });
                const supply = new Map(); p.net.forEach((v, id) => supply.set(this.se.resName(id), v * perTickToHour));
                p.made.forEach((v, id) => {
                    if (!(v > 0)) return;
                    const name = this.se.resName(id), n = p.net.get(id) || 0;
                    if (!(n > 0)) { used.add(name); return; }
                    stop.add(name); hNet.set(name, (hNet.get(name) || 0) + n);
                    const per = hIn.get(name) || hIn.set(name, new Map()).get(name);
                    (p.embedded.get(id) || new Map()).forEach((a, h) => { const hn = this.se.resName(h); per.set(hn, (per.get(hn) || 0) + a); });
                });
                sources.push({ id: s.id, kind: 'stake', label: `T${s.tier} ${planet.name}`, planet, tier: s.tier, prod: p, supply });
            });
            stop.forEach(n => used.delete(n));
            (fleets || []).forEach(f => {
                const ship = this.shipByName.get(f.ship); if (!ship || !f.raw || (f.task && f.task !== 'mine')) return;
                const given = o.fleetPerSec ? o.fleetPerSec(f) : null;
                const perSec = given != null ? given : ship.rate * (f.count || 1) * (f.richness || 1);
                sources.push({ id: f.id, kind: 'fleet', label: `${f.count || 1} × ${ship.name.replace(/^Armstrong /, '')}`, ship, count: f.count || 1, perSec, supply: new Map(this.fleetShares(f).map(s => [s.name, perSec * 3600 * s.share])) });
            });
            const haul = new Map(); hIn.forEach((per, name) => { const list = Array.from(per.entries()).filter(([, v]) => v > 0).map(([n, v]) => ({ name: n, perUnit: v / hNet.get(name) })); if (list.length) haul.set(name, list); });
            const x = this.expand(items, stop, haul);
            const rows = Array.from(x.leaves.entries()).map(([name, need]) => {
                const res = this.rm.byName.get(name) || null;
                const from = sources.map(s => ({ id: s.id, perHour: s.supply.get(name) || 0 })).filter(r => r.perHour > 0);
                const perHour = from.reduce((a, r) => a + r.perHour, 0);
                return { name, res, need, perHour, hours: perHour > 0 ? need / perHour : Infinity, from, users: x.byItem.filter(b => b.leaves.has(name)).map(b => ({ id: b.id, name: b.name, units: b.leaves.get(name) })) };
            }).sort((a, b) => (b.hours === a.hours ? b.need - a.need : (b.hours === Infinity ? 1 : a.hours === Infinity ? -1 : b.hours - a.hours)));
            const covered = rows.filter(r => r.perHour > 0);
            return { rows, sources, expansion: x, stop, used, haul, covered: covered.length, uncovered: rows.filter(r => r.perHour <= 0), hours: covered.length ? Math.max(...covered.map(r => r.hours)) : 0 };
        }

        // bodies that carry a raw (belts included: ships mine anywhere). rank(planet) orders them first - the page
        // passes the zone seen by the player's faction, so the home zone comes before riskier ones - then richness
        bodiesFor(rawName, rank) {
            const id = slug(rawName), out = [];
            this.se.bodiesOf(id).forEach(p => { out.push({ key: p.key, name: p.name, system: p.system, catName: p.catName, belt: p.cat === 3, richness: p.deposits.get(id).richness, rank: rank ? rank(p) : 0, planet: p }); });
            return out.sort((a, b) => a.rank - b.rank || b.richness - a.richness || a.name.localeCompare(b.name));
        }

        // A mining fleet mines up to eight raws of one body at once (owner, 2026-11-27) and its rate is shared equally:
        // each raw comes at rate x its richness / n. The C4 Live read of that day agrees on all 656 fleet-raw pairs.
        // So the fleet's whole output is rate x the MEAN richness (fleetRichness: what the fleet's `richness` holds),
        // and a raw's share of that output is its richness over the sum (fleetShares).
        //   f: { raw (the first raw), more: [other raw names], body } -> [{ name, richness, share }]
        fleetRaws(f) {
            const names = []; [f && f.raw].concat(f && Array.isArray(f.more) ? f.more : []).forEach(n => { if (typeof n === 'string' && n && !names.includes(n) && names.length < Empire.MAX_RAWS) names.push(n); });
            const body = f && this.se.planetByKey.get(f.body);
            // a body that does not carry the first raw (saved bytes, or a deposit the data dropped): the fleet is read as
            // one raw at its saved richness, as before this rule - shares from deposits against a saved total would not add up
            if (body && names.length > 1) { if (!body.deposits.has(slug(names[0]))) names.length = 1; else for (let i = names.length - 1; i > 0; i--) if (!body.deposits.has(slug(names[i]))) names.splice(i, 1); }
            return names.map(name => { const d = body && body.deposits.get(slug(name)); return { name, richness: d ? d.richness : (name === f.raw && f.richness > 0 && names.length === 1 ? f.richness : 1) }; });
        }
        fleetShares(f) { const r = this.fleetRaws(f), sum = r.reduce((a, x) => a + x.richness, 0); return r.map(x => Object.assign(x, { share: sum > 0 ? x.richness / sum : 1 / r.length })); }
        fleetRichness(f) { const r = this.fleetRaws(f); return r.length ? r.reduce((a, x) => a + x.richness, 0) / r.length : 1; }

        // Suggestions for a bill (2026-11-27): what the player already holds and already produces in the game is
        // taken off first; for what is still missing and has no source in the plan, where to place a claim stake
        // and where to send a mining fleet.
        //   rows: coverage().rows ({ name, res, need, perHour })
        //   o.stock: Map name -> units held (the C4 Live read: fleet holds + claim stake storage)
        //   o.made:  Map name -> { perHour, from: [labels] } (what the player's real stakes and mining fleets make)
        //   o.rank(planet): lower = better placed (the page passes the zone seen by the player's faction)
        //   o.gate(planet, tier): true when the system's starbase is too low for a kit of that tier
        // A line is 'held' (stock covers the need), 'producing' (the player already makes it: hours = the missing
        // part at that rate), 'planned' (the plan's own stakes or fleets supply it) or 'lacking'.
        // Stakes are picked greedily, lowest tier first: the planet whose stake of one kind (standard or
        // cultivation - they cannot share a stake) extracts the most lacking raws; ties go to a system whose
        // starbase allows the tier, then the better zone, then the richer deposits. Nothing here is a price or a
        // yield forecast: a pick says only that the extractor kit exists and the deposit is there.
        suggest(rows, o) {
            o = o || {};
            const stock = o.stock || new Map(), made = o.made || new Map(), rank = o.rank || (() => 0), gate = o.gate || (() => false), max = o.maxStakes || 6;
            const lines = (rows || []).map(r => {
                const have = Math.max(0, Math.floor(stock.get(r.name) || 0)), short = Math.max(0, r.need - have), m = made.get(r.name);
                const raw = !!r.res && r.res.category === 'raw';
                const line = { name: r.name, res: r.res, need: r.need, have, short, raw, perHour: 0, from: [], hours: null, stake: null, ships: null, status: 'lacking' };
                if (short <= 0) line.status = 'held';
                else if (m && m.perHour > 0) { line.status = 'producing'; line.perHour = m.perHour; line.from = m.from || []; line.hours = short / m.perHour; }
                else if (r.perHour > 0) { line.status = 'planned'; line.perHour = r.perHour; line.hours = short / r.perHour; }
                return line;
            });
            const lacking = lines.filter(l => l.status === 'lacking');
            // where ships can mine it: one fleet mines up to eight raws of a body at once, so the missing raws are
            // grouped by body, fewest fleets first - the body carrying the most of them (the eight richest when it
            // carries more), then the better placed, then the richer. l.ships = the body of the line's group.
            const fleets = [], open = new Map(lacking.filter(l => l.raw).map(l => [slug(l.name), l]));
            const bodies = new Map(); open.forEach((l, id) => this.se.bodiesOf(id).forEach(p => { if (!bodies.has(p.key)) bodies.set(p.key, p); }));
            while (open.size) {
                let best = null;
                bodies.forEach(p => {
                    const raws = []; open.forEach((l, id) => { const d = p.deposits.get(id); if (d) raws.push({ name: l.name, id, richness: d.richness }); });
                    if (!raws.length) return;
                    raws.sort((a, b) => b.richness - a.richness || a.name.localeCompare(b.name)); raws.length = Math.min(raws.length, Empire.MAX_RAWS);
                    const v = { planet: p, raws, rank: rank(p), rich: raws.reduce((a, x) => a + x.richness, 0) };
                    if (!best || v.raws.length > best.raws.length || (v.raws.length === best.raws.length && (v.rank !== best.rank ? v.rank < best.rank : v.rich !== best.rich ? v.rich > best.rich : v.planet.name.localeCompare(best.planet.name) < 0))) best = v;
                });
                if (!best) break;
                const body = { key: best.planet.key, name: best.planet.name, system: best.planet.system, belt: best.planet.cat === 3, planet: best.planet };
                best.raws.forEach(x => { const l = open.get(x.id); l.ships = Object.assign({ richness: x.richness }, body); open.delete(x.id); });
                fleets.push({ body, raws: best.raws.map(x => ({ name: x.name, richness: x.richness })) });
            }
            // stakes
            const want = new Map(lacking.filter(l => l.raw && l.res.stakeMinable).map(l => [slug(l.name), l]));
            const picks = [];
            for (let tier = 1; tier <= 5 && want.size && picks.length < max; tier++) {
                const cands = [];
                this.se.planets.forEach(p => {
                    if (!p.stakeable) return;
                    const ext = this.se.extractable(p, tier).filter(x => want.has(x.raw)); if (!ext.length) return;
                    ['standard', 'cultivation'].forEach(kind => { const k = ext.filter(x => x.kind === kind); if (k.length) cands.push({ planet: p, tier, kind, ext: k, rank: rank(p), gated: !!gate(p, tier) }); });
                });
                while (want.size && picks.length < max) {
                    let best = null;
                    cands.forEach(c => {
                        const covers = c.ext.filter(x => want.has(x.raw)); if (!covers.length) return;
                        const v = { planet: c.planet, tier: c.tier, kind: c.kind, covers, rank: c.rank, gated: c.gated, rich: covers.reduce((a, x) => a + x.richness, 0) };
                        if (!best || v.covers.length > best.covers.length || (v.covers.length === best.covers.length && (v.gated !== best.gated ? !v.gated : v.rank !== best.rank ? v.rank < best.rank : v.rich !== best.rich ? v.rich > best.rich : v.planet.name.localeCompare(best.planet.name) < 0))) best = v;
                    });
                    if (!best) break;
                    best.covers = best.covers.map(x => ({ raw: x.raw, name: x.name, richness: x.richness })).sort((a, b) => b.richness - a.richness || a.name.localeCompare(b.name));
                    best.covers.forEach(x => { want.get(x.raw).stake = best; want.delete(x.raw); });
                    picks.push(best);
                }
            }
            const count = s => lines.filter(l => l.status === s).length;
            return { lines, picks, fleets, ships: lacking.filter(l => l.ships), stuck: lacking.filter(l => !l.stake && !l.ships),
                counts: { held: count('held'), producing: count('producing'), planned: count('planned'), lacking: lacking.length } };
        }
    }

    const R4 = ['Fuel', 'Food', 'Ammunition', 'Repair Kit'];          // the four basics (Hydrogen, Biomass, Copper Ore, Iron Ore)
    Empire.R4 = R4;
    Empire.MAX_RAWS = 8;                                              // raws one mining fleet mines at once

    // ------------------------------------------------------------------------------------------------- galaxy
    // The map's systems (planet-data mapData): coordinates as exported (the page flips Y so north is up), territory
    // (closestFaction), starbase tier (0 = no starbase; 6 = the faction's CSS, the one market).
    class Galaxy {
        constructor(planetData) {
            const FAC = { MUD: 'mud', ONI: 'oni', UST: 'ustur', USTUR: 'ustur' };
            this.systems = ((planetData && planetData.mapData) || []).filter(s => Array.isArray(s.coordinates)).map(s => ({
                key: s.key, name: s.name || s.key, xy: s.coordinates, terr: FAC[String(s.closestFaction || s.faction || '').toUpperCase()] || null,
                sb: (s.starbase && +s.starbase.tier) || 0, bodies: (s.planets || []).length, raw: s     // raw: star + planets (orbit, angle, scale) for the orrery
            }));
            this.byKey = new Map(this.systems.map(s => [s.key, s]));
            this.starbases = this.systems.filter(s => s.sb > 0);
        }
        dist(a, b) { const p = this.byKey.get(a), q = this.byKey.get(b); return p && q ? Math.hypot(p.xy[0] - q.xy[0], p.xy[1] - q.xy[1]) : null; }
        // the nearest system with a starbase of at least minTier (itself when it has one)
        nearestStarbase(key, minTier) {
            const t = minTier || 1; let best = null, bd = Infinity;
            this.starbases.forEach(s => { if (s.sb < t) return; const d = this.dist(key, s.key); if (d < bd || (d === bd && s.name < best.name)) { bd = d; best = s; } });
            return best ? { sys: best, d: bd } : null;
        }
        css(faction) { return this.systems.find(s => s.sb === 6 && s.terr === faction) || null; }
    }

    // ----------------------------------------------------------------------------------- ships vs stakes maths
    // A claim-stake tick is one second: the one place the page holds it. Not a setting.
    const TICK_S = 1;
    // perTick: what the stake makes in one tick (TICK_S seconds); perSec: what the ship mines in one second (same
    // deposit, so richness cancels).
    const Calc = {
        fairPrice(perTick, perSec, shipPrice) { return perSec > 0 && shipPrice > 0 ? (perTick / TICK_S) / (perSec / shipPrice) : null; }   // stake price that matches the ship per dollar
    };

    window.CommandDeck = { ResearchModel, StakeEngine, Empire, Galaxy, Calc, TICK_S, slug, PT_NAME, PT_SLUG, FACTION, TRACKS, ATLAS_DECIMALS, hubsNeeded };
})();
