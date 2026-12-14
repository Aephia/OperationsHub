// Module guides shown by the landing page's "Module Guide" buttons (index.html reads moduleHelpContent[data-module]).
// Rewritten 2026-10-01 to describe the rebuilt modules. Release status (c4_status) is not a thing the hub shows.
const moduleHelpContent = {
    planetExplorer: {
        title: 'Planet Explorer',
        sections: [
            { heading: 'What it is', content: 'Every system and planet in Galia (945 systems, 3,901 bodies) from the SAGE export: deposits with richness, faction, star type, starbase level, King and Core status, region risk zone and raw-tier cap.' },
            { heading: 'Explorer tab', content: `
                <ul>
                    <li><strong>Finder:</strong> type any words to match the SAGE code, the lore name and the faction (<em>004 king</em>, <em>verzan</em>, <em>css oni</em>); the system list is grouped by region</li>
                    <li><strong>Orrery:</strong> each system is drawn from its own orbit, angle and scale data; the star is coloured by type, planets by category, belts are dotted rings</li>
                    <li><strong>System and planet views:</strong> click a planet row or an orrery body for its deposits; richness is shown as the value plus a bar against the richest deposit of the same resource in Galia (tier-1 ores run to 7.0, tiers 2-5 stay under 2.2)</li>
                    <li><strong>Warp links:</strong> chips jump to the connected systems. Belts are marked "ships only" - no central hub, so no claim stake</li>
                </ul>` },
            { heading: 'Analytics tab', content: `
                <p><strong>Resource analytics:</strong> deposits by planet category, by tier and by territory; a sortable, searchable resource atlas (tier, deposits, systems, regions, min / median / best richness) whose rows open the ten richest deposits; resources that are not in every region; the most diverse systems.</p>
                <p><strong>Manufacturing:</strong> which planets hold the raws for the most recipes.</p>
                <p><strong>Territory:</strong> the Galia map in faction colour with the top systems pinned, faction dominance per region.</p>` },
            { heading: 'Tips', content: `
                <ul>
                    <li>Start from a recipe in the ClaimStake Explorer ("Where to stake for a recipe") and come here to read the planet itself</li>
                    <li>The raw-tier cap on a region badge tells you which deposit tiers can exist there</li>
                </ul>` }
        ]
    },

    shipExplorer: {
        title: 'Ship Explorer',
        sections: [
            { heading: 'What it is', content: 'The 67 ships with their configurations and the 40+ stats the SAGE export tracks (cargo, combat, travel, mining, scanning, repair), with hull renders and a comparison table.' },
            { heading: 'Explorer tab', content: `
                <ul>
                    <li><strong>Hull gallery:</strong> one card per ship with its render, size, role, class and four key stats; filter by size, manufacturer and role; a card adds the ship to the comparison</li>
                    <li><strong>Ship view:</strong> drag the turntable to rotate the hull; the spec sheet compares each stat with the best ship of the same size</li>
                    <li><strong>Comparison table:</strong> selected ships side by side; type above the Stat column to find a stat, tick <em>Changed only</em> to see only the stats the chosen configurations change; hover the (i) for what a stat means and its unit</li>
                    <li><strong>Configurations:</strong> switch to compare loadouts and how components move each stat</li>
                </ul>` },
            { heading: 'Analytics tab', content: `
                <p><strong>Fleet overview:</strong> hulls by size and role, leaders by cargo, hit points, mining rate, scan power, subwarp speed and warp distance.</p>
                <p><strong>Configuration costs:</strong> the resources each configuration needs, with the components that take you to their recipes.</p>` },
            { heading: 'Tips', content: `
                <ul>
                    <li>Compare within one size tier first; the bars are scaled to the best ship of that size</li>
                    <li>A component's recipe opens in the Recipe Explorer planner, which gives the raw bill</li>
                </ul>` }
        ]
    },

    recipeExplorer: {
        title: 'Recipe Explorer',
        sections: [
            { heading: 'What it is', content: 'A production planner over every recipe in the SAGE export: pick what you want to make and how many, and get every raw to gather, every intermediate to craft in build order, how long it takes and the whole chain as one graph. An item can have more than one recipe: a recipe whose name carries a tag in brackets, or a starter recipe at a tier where its name has no other recipe, is an intermediate recipe for the plain item - the same item, made a different way, so a faction does not have to depend on a rival\'s exclusive raw.' },
            { heading: 'Planner tab', content: `
                <ul>
                    <li><strong>Finder (left):</strong> search by output or by ingredient; chips for what a recipe makes (ship components, weapons, buildings, components, ingredients and so on), its tier and the starbase level it needs; five sorts. Every recipe is its own row, under its full name exactly as the data writes it, grouped under the item it makes: the heading shows the plain name and "6 recipes" ("2 of 5 recipes" when a filter hides some). An item made only one way is a single row with no heading. An item's recipes are its standard recipe, its tagged intermediate recipes and, for the same name at the same tier, a faction's own recipe (for example the MUD, ONI and USTUR starter recipes); the same name at another tier is another item, except a starter recipe at a tier where its name has no other recipe: it joins the item nearest in tier and is labelled by its tier and the faction-exclusive raws its chain uses (for example "Starter T1 · Diamond (MUD)"). A tagged recipe whose plain name has no standard recipe sits under the item its id names. Each row says its kind at the right, and the <b>Recipe kind</b> and <b>Faction</b> chips filter by it: Standard, Starter, the other kinds a recipe\'s tags or id name, and the faction a tag names or the only faction that may craft it; a chip is drawn only for a kind some recipe has, and a family with nothing to tell apart is not drawn. Chips in one line mean any of them; a kind and a faction together mean both. Every filter and both searches test each recipe row itself, and the counts are recipe rows. <strong>+</strong> on a heading adds the item (the faction routing chooses the recipe); <strong>+</strong> on a recipe row adds the item made that way, kept even when a faction routes the plan. Click a heading for the standard recipe, a row for that recipe</li>
                    <li><strong>Plan (right):</strong> each item with an editable quantity; an item made another way than its standard recipe (picked in its sheet) shows that way's tags. The same item can be in the plan more than once when the ways differ; the craft list then has one row per way, each with its own crafts and ingredients. A plan saved by an older version of the page keeps every row and quantity. Only two things fix a way against the faction routing: your pick in the sheet\'s ways box, and a link or saved row naming a tagged recipe; an item added by another recipe id of the same tier (an old plan, a link, the Command Deck) is made that way at faction None and routed like any other step once a faction is chosen, and a link by name adds the item itself. Quantities are whole numbers from 1 to 100,000. Click an item to show its chain alone in the graph, click it again for the whole plan. The plan survives a reload</li>
                    <li><strong>Faction:</strong> None plans every step with its recipe as named. Pick MUD, ONI or USTUR and every step uses a recipe that faction may craft; where the standard recipe's chain needs a raw only a rival holds (one of the 18 faction-exclusive raws), the step switches to an intermediate recipe whose chain does not, if there is one; a step that uses a faction's own recipe says so ("USTUR recipe"). The line under the numbers says "No rival raws needed" or names each rival raw still needed, its owner and the step that takes it; a step is counted and marked as switched only when routing moves it onto a way that is not the item's standard one, and it carries that way's tags or name in the craft list. The choice is kept with the plan</li>
                    <li><strong>The whole chain:</strong> one graph for the plan with total quantities on every link - drag to pan, wheel to zoom, hover a node to trace everything above and below it, click a node to open it</li>
                    <li><strong>Raw bill and craft list:</strong> always the totals for every recipe in the plan. Raws are coloured claim-stake extractor versus fleet mining only; the craft list runs deepest first with crafts (units divided by output per craft, rounded up) and time</li>
                    <li><strong>Headline numbers:</strong> raw kinds and units, intermediates and crafts, the critical path (everything in parallel), the sequential total, the highest starbase level any step needs, and the raws no claim stake can mine</li>
                </ul>` },
            { heading: 'Recipe sheet', content: '<p>Any finder row, graph node or craft-list name opens the recipe: its own chain, ingredients, build time, production steps, starbase level, planet types, the other tiers of the same output, who uses the output, and an add-to-plan button. When the item can be made more than one way, <b>Ways to make it</b> lists every way, the standard recipe first: who may craft it, the starbase level, its ingredients and its <b>ores</b> - the raws of that way\'s whole chain, with a faction\'s exclusive raw marked by its owner. With a faction chosen in the plan each way also says whether that faction still needs a rival\'s exclusive raw. Click a way to show it in the same sheet; <b>Use in plan</b> makes the plan build the item that way. The sheet\'s <b>Supply chain</b> draws the chain of the recipe shown; the ores of the other ways are in <b>Ways to make it</b>. With a faction chosen the chain is drawn the way that faction\'s routing makes it, unless you picked a way. Links go to the Resources Explorer.</p>' },
            { heading: 'Research to craft it', content: '<p>On the plan, the <b>Research nodes</b> box beside the raw bill lists every node the whole plan needs. Under the supply chain, the recipe sheet lists every research node you need before you can craft the recipe, prerequisites included, with the track level each one asks for and the XP that level takes. Below it: the extra nodes for crafting the whole chain from raws. <b>Council Rank</b> does not gate recipes; it gates what you own and fly (claim stakes, hab tiers, fleets). The only Council Rank node crafting needs is Crafting Habs - Tier 1, the free hab you craft in. Nodes you marked researched on the Command Deck show a tick and leave the totals; click a node to open it there.</p>' },
            { heading: 'Analytics tab', content: `
                <p><strong>Top row:</strong> an intermediate recipe counts as the item it makes, so it counts as an inventory resource when that item is one; one figure gives how many recipes are another way to make an item (the tagged intermediate recipes and the same-tier recipes of one item, such as a faction\'s own recipe) and for how many items.</p>
                <p><strong>What the catalogue makes:</strong> recipes by output type, and each type by tier.</p>
                <p><strong>Build time:</strong> how long one craft takes by output type; the longest crafts and the deepest chains.</p>
                <p><strong>Where things are crafted:</strong> planet type by output type, starbase level required, faction-exclusive recipes.</p>
                <p><strong>Ingredient demand:</strong> every resource ranked by how many recipes list it as a direct ingredient (each recipe once); category chips, 50 per page, search keeps the global rank; click a row for the recipes that use it.</p>
                <p><strong>Gated recipes:</strong> exotic outputs and research-gated recipes.</p>` },
            { heading: 'Tips', content: `
                <ul>
                    <li>Build times are the export's constructionTime read as seconds; ship components carry very large quantities per craft, so a plan of a few ship parts runs to days when crafted one at a time</li>
                    <li>The Crafting Hab Explorer hands a whole hab build over here with one button</li>
                </ul>` }
        ]
    },

    claimStakeExplorer: {
        title: 'ClaimStake Explorer',
        sections: [
            { heading: 'What it is', content: 'Everything about claim stakes: the buildings, which tier of stake to buy, where each raw deposit is, which planet can feed a recipe, and a visual Stake Builder.' },
            { heading: 'Explorer tab', content: `
                <ul>
                    <li><strong>Buildings:</strong> search and filter the hubs, extractors, processors, farms and infrastructure by tier, planet type and function; cards show slots, power, crew, storage and cost</li>
                </ul>` },
            { heading: 'Analytics tab', content: `
                <p><strong>Which tier to buy:</strong> per planet type, what one tier-N stake holds once its hubs are up - slots, the hub set, one extractor and one processor at that tier, and the best lean stake as "extractors that fit" with the binding limit (slots, crew or power). Extractor crew grows as n cubed, so tiers 2-3 bind on crew.</p>
                <p><strong>Deposit atlas:</strong> the 93 raws with stakeable-planet count, belt count, best richness, territory, and whether an extractor family exists; a row opens its ten richest planets and a Plan-stake button.</p>
                <p><strong>Where to stake for a recipe:</strong> search any craftable output, expand it to raws, and rank every stakeable planet by coverage, then richness; filter by territory; hand a planet to the Stake Builder.</p>` },
            { heading: 'Stake Builder tab', content: `
                <ul>
                    <li><strong>Pick a planet</strong> (searchable, faction and category chips; belts cannot hold a stake) and the stake you will buy: Standard or Cultivation, tier 1-5. A stake is bought per tier and holds that tier's buildings only</li>
                    <li><strong>Catalogue with the rules:</strong> hubs unlock their family, extractors need their deposit on the planet, processors need every input on the planet (an in-plan input is flagged as a chain), the fuel processor needs a tier-3 stake</li>
                    <li><strong>Pad and gauges:</strong> the isometric pad shows every building and the resource chains; gauges for slots, power and crew</li>
                    <li><strong>Sheet:</strong> bill of materials with build time, net production per tick, build timeline, power budget, slots and crew by kind. Construct facility plays the build; Export PNG saves the pad and the sheets. The plan survives a reload</li>
                </ul>` },
            { heading: 'Tips', content: `
                <ul>
                    <li>Extraction is the bottleneck of every plan: a T1 processor eats 1 per tick, a T1 extractor makes 0.02, so the ledger goes negative the moment a processor is added - that is the data</li>
                    <li>Six raws have no extractor family and some deposits exist only in belts; a fleet mines those</li>
                </ul>` }
        ]
    },

    resourcesExplorer: {
        title: 'Resources Explorer',
        sections: [
            { heading: 'What it is', content: 'All 3,526 resources (93 raw, 757 processed, 1,372 components, 1,304 advanced): where each comes from, what it is made of, who asks for it, and its whole supply chain as a graph.' },
            { heading: 'Explorer tab', content: `
                <ul>
                    <li><strong>Cards:</strong> tier, the source line (a raw: planets, belts, best richness, planet types; crafted: the ingredients), steps from raw, and a demand bar (recipes that list it as a direct ingredient)</li>
                    <li><strong>Filters:</strong> category, tier, comes-from (claim-stake extractor, fleet mining only, crafted); sort by use, reach, name, tier or steps from raw</li>
                </ul>` },
            { heading: 'Resource sheet', content: `
                <ul>
                    <li><strong>Supply chain:</strong> the deduplicated recipe tree down to raws, laid out in levels; drag to pan, wheel to zoom, hover a node to trace its path, click a node to open it (a back button keeps the trail). Below it the raw bill</li>
                    <li><strong>Where it is found</strong> (raws): a galaxy map with the systems that carry the deposit lit by territory and sized by richness; planets, belts, best richness, extractor rate; planet types, regions, the richest bodies</li>
                    <li><strong>How it is made</strong> (crafted): ingredients, build time, production steps, starbase level, planet types</li>
                    <li><strong>Who asks for it:</strong> the largest consumers per craft and the product types</li>
                </ul>` },
            { heading: 'Analytics tab', content: `
                <p><strong>The economy's shape:</strong> category by tier and tier by category.</p>
                <p><strong>Steps from raw:</strong> how deep the chains run and how many ingredients recipes take.</p>
                <p><strong>Demand:</strong> every resource ranked by direct recipe use, 50 per page, search keeps the rank.</p>
                <p><strong>Raw backbone:</strong> the 93 deposits ranked by reach (how many crafted resources need them anywhere in their tree), raw kinds per planet type, and the raws no claim stake can mine.</p>
                <p><strong>Data gaps:</strong> what the export leaves out, so a zero reads as a gap and not as a fact.</p>` },
            { heading: 'Tips', content: `
                <ul>
                    <li>Base value and stack size are not shown: the export gives every resource a value of tier times ten and a stack of 100</li>
                    <li>A raw with an extractor kit but deposits only in belts is still fleet-mined - no stake can sit on a belt</li>
                </ul>` }
        ]
    },

    hubExplorer: {
        title: 'Crafting Hab Explorer',
        sections: [
            { heading: 'What it is', content: 'A crafting-hab builder: the 5 hab tiers, 4 crafting stations and 5 cargo storages with what each holds, takes, gives and costs, and what a build adds up to. Slots, storage, jobs, speed, cost and research are the figures the game holds on chain. (Crafting habs only: station housing is a separate thing and is not on this page.)' },
            { heading: 'Builder tab', content: `
                <ul>
                    <li><strong>Catalogue (left):</strong> every hab asset with its four key numbers, the modules it needs and the research it asks for; "craft it" opens the asset's recipe in the Recipe Explorer</li>
                    <li><strong>Build (right):</strong> one hab tier, then any number of stations, storages, pads and decorations with quantities. Gauges for slots (used against what the hab holds, red when over), storage, jobs and throughput (jobs times speed); the module bill; install and craft time; the research the build asks for. The build survives a reload</li>
                    <li><strong>Raw bill for the whole build:</strong> opens the Recipe Explorer planner with every asset's recipe loaded</li>
                </ul>` },
            { heading: 'Ladders tab', content: '<p>Hab tiers (slots held, what the core takes, storage, XP, install, modules, the recipe) with a table of how many stations of each size fit; crafting stations (speed, jobs, jobs per 100 slots, research, what you get back); cargo storage (storage per slot); landing pads and decorations from their recipes; and where the figures come from.</p>' },
            { heading: 'Tips', content: `
                <ul>
                    <li>A hab holds 65 / 487 / 2,049 / 8,193 / 32,769 slots by tier. Its own core building takes 3 / 8 / 15 / 25 / 40 of them (counted because that is how players' placed habs read; the tables do not say), a station 8 / 64 / 216 / 512 and a storage 1 to 5</li>
                    <li>Cargo storage adds storage only; it gives no job</li>
                    <li>Among stations, small ones give the most jobs per slot and large ones craft faster. A hab can also hold more than one core building (set the quantity on the hab row): each adds a job and storage for few slots</li>
                    <li>Landing pads and decorations are recipes only: the game's tables hold no hab building for them, so they take no slots here</li>
                </ul>` }
        ]
    },

    crewExplorer: {
        title: 'Crew Explorer',
        sections: [
            { heading: 'What it is', content: 'Your own Star Atlas crew, analysed. Enter a wallet, a SAGE player profile, or both, and the page loads every crew member held there from the public Star Atlas crew feed.' },
            { heading: 'Loading', content: `
                <ul>
                    <li>The wallet shows crew still held in it; the SAGE player profile shows crew deposited into SAGE. Enter both to see everything</li>
                    <li>A loading screen counts the crew as they arrive. Loading stops by itself after 5 minutes or 40,000 crew, and you can stop it early and keep what is loaded</li>
                    <li>The roster is saved on your device, so the next visit opens at once. <strong>Reload</strong> reads it again; <strong>Forget this roster</strong> deletes the saved copy</li>
                    <li>The addresses you type are sent only to the Star Atlas crew feed</li>
                </ul>` },
            { heading: 'The tabs', content: `
                <ul>
                    <li><strong>Filters:</strong> rarity, faction, species, aptitude and XP rate apply to every tab. Picking several aptitudes keeps crew that have all of them</li>
                    <li><strong>Overview:</strong> the roster in a few sentences, counts by rarity, faction, species, university, body and age, and a table comparing any two of those. Click a bar or a number to filter</li>
                    <li><strong>Aptitudes:</strong> how many crew have each aptitude at minor (+25% XP), major (+50%) and anomaly (+100%) rate, the perks each aptitude unlocks, and the best crew for the aptitudes you pick</li>
                    <li><strong>Personality:</strong> the five personality traits as distributions, and their averages by species, faction, rarity or aptitude</li>
                    <li><strong>Roster:</strong> every crew member as a card, sortable; click one for the full sheet, and click the portrait in the sheet to see it full size</li>
                </ul>` },
            { heading: 'Sounds', content: 'Clicks, tab changes and opening or closing a crew sheet make short, quiet sounds, and a soft chime plays when a whole roster has loaded. The speaker button in the top bar turns them off; the choice is remembered on this device.' },
            { heading: 'Good to know', content: 'Perks come from the official Crew Aptitude Perks sheet, which describes planned features. Any crew can level any aptitude; a rolled aptitude only earns its XP faster. The feed does not publish XP or levels, so those are not shown.' }
        ]
    },

    c4Live: {
        title: 'C4 Live',
        sections: [
            { heading: 'What it is', content: 'The SAGE C4 test realm on z.ink, read off the chain by your own browser (built on Aephia\'s Atlas Kit). Every fleet, star system, asteroid being mined, claim stake and player owner, on a live galaxy map with analytics around it. Between reads the mining counters keep running at each fleet\'s on-chain rate.' },
            { heading: 'Getting data', content: `
                <ul>
                    <li>Your first visit reads the z.ink chain behind a loading screen, which takes about half a minute, and saves the result on your PC</li>
                    <li>Later visits open instantly from that saved copy and show how old it is. <strong>Refresh</strong> reads the chain again, at most once every 5 minutes</li>
                    <li>You do not have to press Refresh to catch up: when the page opens, when you come back to its tab, and every 5 minutes while its tab is showing, it checks whether the game was updated on chain or the saved copy is older than an hour. Either one reads the chain on its own; after a game update the page says so, and history and events start again from that read. If such a read fails, the page waits 5 minutes before trying on its own again (Refresh still works)</li>
                    <li>Trend charts come from comparing reads, so they start empty and fill in as you refresh</li>
                    <li>Wealth uses mainnet reference prices published with the site, and says how old they are</li>
                </ul>` },
            { heading: 'The map and the tabs', content: `
                <ul>
                    <li><strong>Map:</strong> star systems in their starbase faction's colour, every fleet as a small faction-coloured dot that becomes its true-scale ship as you zoom in, fleets moving along their real warp and subwarp legs, mining fleets beaming to their asteroid, recent combat as hot spots. Hover anything for what it is; click a fleet for its owner, an asteroid for who mines it, a system for its starbase. The faction chips filter the map and every tab together</li>
                    <li><strong>Mining:</strong> live output by resource, how concentrated it is (top owners and fleets), the busiest asteroids, and mined per hour as settled on chain</li>
                    <li><strong>Resource:</strong> pick any resource (filter the list by typing) and the map draws a green bar on every system that has it. The taller the bar, the richer the system for it: the richness of each of its planets and asteroids holding it, added up, so three rich bodies make a taller bar than one. The list in the tab marks where each deposit sits: a solid ring for planets only, a dotted ring for an asteroid belt only, both for both. Systems without it fade back while the bars are up. The tab lists the richest systems (click to fly there) and the richest single bodies (click for the body), and the live mining rate when someone is mining it. The choice stays in the link (<code>?tab=resource&amp;res=Iron Ore</code>)</li>
                    <li><strong>Combat:</strong> fleets in combat and engagements in the last 24 hours, the feed, likely pairings, faction against faction, and losses</li>
                    <li><strong>Fleets</strong> and <strong>Owners:</strong> states, sizes and a searchable table; the owner leaderboard. The find box takes a profile address or a fleet name</li>
                    <li><strong>War Room:</strong> the button under the map controls turns this same map into a war table. Wherever you or a player you marked <strong>My enemy</strong> (or pick one inside) has something, a line of light rises from the spot to the real hull of the fleet's flagship, or to the claim stake, with its figures above: fire power, hull and shield, or the stake's tier, output and governance module. Click a beacon to open that system: every fleet and claim stake there stands on its own line, and clicking one fills the card with all of it (ships, ammunition, fuel, cargo; buildings, output, rent, the governance module and their contribution and voting power). The panel compares fire power (damage a second on paper), staying power (hull and shield) and economy power (units a second from claim stakes and mining ships) with yours, and lists their strongest fleets, richest systems and their council and career points. The map moves as always; Escape steps back. Quiet music and sounds play there; the speaker button in the top bar silences everything, <strong>Music off</strong> in the room only the music</li>
                </ul>` },
            { heading: 'What is measured and what is derived', content: `
                <ul>
                    <li><strong>Read from the chain:</strong> fleet state, position, ships, hp and shields, mining rate per resource, starbase faction and level, claim stakes, an owner's ATLAS, council rank and career XP</li>
                    <li><strong>Combat is derived:</strong> the chain keeps no combat log. A fleet whose last-combat time moved between two reads <em>took part</em> in a fight; both sides carry the same second, which is how likely opponents are paired. "Took damage" appears only when hull or shields fell. Fleets that disappear right after combat (NPCs are closed when they die) are shown as probable kills, and destroyed counts are a lower bound</li>
                    <li><strong>Mining:</strong> the live counter runs each fleet's on-chain rate forward. Mined per hour comes from each asteroid's mined counter, which only moves when mining settles on chain, so it runs below the live rate</li>
                    <li><strong>Owners</strong> are shown by their on-chain player name, or by profile address if they have none. Names are not unique. All NPC fleets share one profile and are kept apart from players; on the map they are acid green, whatever faction the chain gives them</li>
                    <li><strong>Banners:</strong> the page says how old your saved data is, when a read was partial, when a refresh could not reach the chain, and when a data file could not be loaded. Counters freeze once the saved data is more than two hours old</li>
                </ul>` }
        ]
    },

    commandDeck: {
        title: 'Command Deck',
        sections: [
            { heading: 'What it is', content: 'The module that joins the others: the research tree, an empire planner over your stakes, fleets, hab and production plan, a ships-versus-stakes calculator, and a Loadouts bench that compares hull configurations on hauling, mining, scanning, combat, fleet points and crafting cost. It reads the same plan the Recipe Explorer holds, the same hab build the Crafting Hab Explorer holds, and the same configuration maths the Ship Explorer uses.' },
            { heading: 'Research tab', content: `
                <ul>
                    <li><strong>The tree:</strong> 282 nodes on seven tracks. A node sits one column right of the deepest node it requires; an arrow is a required research tag. The track chips jump to a band</li>
                    <li><strong>Path to:</strong> type a recipe, a stake building, a hull, a stake or hab tier, or a node. The tree lights what you need and the panel prices it: the level each track must reach and the XP that takes, track points, ATLAS and tokens. For a recipe the path covers its whole chain from raws</li>
                    <li><strong>Getting the raws:</strong> a recipe's path also covers its raws. Choose claim stakes, a mining fleet, or already in hand. Stakes add the extractor nodes on the Mining track and the tier-1 stake; a raw outside your own low-risk zone adds zone access. Set your faction with the chips next to the search box</li>
                    <li><strong>Levels on other tracks:</strong> when the path needs a level on a track, that band says so (for example "LEVEL 8 NEEDED"), even if no node on it is needed</li>
                    <li><strong>A node:</strong> click one for what it gives you - the export's own description, every effect in words (fleet cap +7 points, fly hulls up to Medium, crafting time -5 %, +5 % yield per level on 31 named asteroid resources), what it needs, how many recipes and stake buildings name it as a gate, and the nodes it leads to. A node the export describes but gives no effect says so</li>
                    <li><strong>My research:</strong> mark nodes researched (kept in this browser). Every bill then counts only what is left, and Next nodes ranks what you can research now</li>
                </ul>` },
            { heading: 'Empire tab', content: `
                <ul>
                    <li><strong>Production plan:</strong> the Recipe Explorer's plan. Add, remove or resize recipes on either page</li>
                    <li><strong>Claim stakes:</strong> pick a tier and a planet; the planner ranks planets by how many still-missing raws they carry. A stake fills itself with every extractor that fits; move extractors between raws with the steppers and switch first-stage processors on. A stake holds buildings of its tier and lower: the T1…T5 chips under a raw pick the extractor tier the steppers act on (each shows how many stand), and every processor names its tier, with a tier filter when several are offered. An extraction or processing hub is the lowest tier that serves what stands on the stake; the central hub, storage hub, crew quarters and power plants are the stake's tier</li>
                    <li><strong>Stake figures are the chain's:</strong> each raw at the planet's chain richness (always - there is no switch), capped at the planet's ceiling for the stake's tier, processors after the ceiling, fuel from the capped raw. A raw row shows the richness and what one extractor makes on that planet; one line on the card says how much room is left under the ceiling, or, at it, what the extractors would make and the share every raw is scaled to. At the ceiling + still works but its tip says it adds nothing, and Auto-fill stops there and says how many slots it left free. If the chain files do not load, a line under the settings strip says the figures are the export's base figures</li>
                    <li><strong>Mining fleets:</strong> a hull, a count, one raw and the body it mines. Fleets are the only source for raws no stake can extract</li>
                    <li><strong>Who supplies what:</strong> sources on the left, one row per line of the bill with the time to gather it, the plan's recipes on the right. Hover anything to trace it</li>
                    <li><strong>Hab schedule:</strong> the plan's crafts on your hab's real jobs (the Crafting Hab Explorer's saved build: the hab's job, each station's jobs at its speed; cargo storage adds no job). One lane per job, a block per run of one craft, the critical path in gold, the busy share of each job. Below it: the path as a chain, a sentence saying whether the queue (crafts waiting for a free job) or the chain (crafts waiting for an input) sets the time, the busiest and idlest job, and the queue in start order. The tile shows the scheduled time with the lower bound beside it. Raws are taken as in hand; with no hab build saved, one job at 1x stands in</li>
                    <li><strong>Research this needs:</strong> the nodes behind your stake tiers, buildings, hull sizes and recipes, with a button that lights them on the tree</li>
                </ul>` },
            { heading: 'Ships vs Stakes tab', content: `
                <ul>
                    <li>Pick a raw, a hull (and its configuration) and a stake tier: the verdict says how many of one equal the other. Stake and hull rates are per second, shown per hour</li>
                    <li>Both are compared on one real planet, named under the verdict with its richness and the stake's ceiling: the lowest-richness planet in your faction's territory that holds the raw and can host its extractor (any territory if yours has none). The hull mines at its rate times that richness; the stake's output is capped at the planet's ceiling for its tier</li>
                    <li>The stake starts at its ceiling: the fewest extractors that reach it, or every one that fits if the slots run out first. Built at its own tier; the hub's small trickle of other raws is left out</li>
                    <li>Type the asks you see on the market for output per dollar and for the price a stake would need to match a hull</li>
                    <li>Step the stake's extractors on its card - past the ceiling one more adds almost nothing; <strong>Every tier and hull</strong> folds away each tier's ceiling, the extractors that reach it, output, fair prices, hold, storage, fuel, food and crew</li>
                </ul>` },
            { heading: 'Loadouts tab', content: `
                <ul>
                    <li><strong>Loadouts:</strong> two to four cards, each a hull and one of its configurations (Tier One to Five, Cargo Boost, Fast Freight, Mining, damage kits and so on). The fitted components change the stats - the Ship Explorer's numbers. The same cards feed all five views below</li>
                    <li><strong>Haul:</strong> cargo delivered an hour and fuel per unit against route length. A line steps down wherever that loadout needs one more jump, so a bigger hold with a shorter warp range can lose inside a band of distances and win outside it; every crossover is listed with its reason</li>
                    <li><strong>Mine:</strong> fill the hold at mining rate times richness, haul it to the drop-off, repeat: ore delivered an hour, share of time spent mining, food and fuel per unit, ore per crew-hour</li>
                    <li><strong>Scan:</strong> one scan per cooldown: SDU an hour, tokens an hour, SDU per token and per crew-hour; scan power is shown as the export describes it, a result multiplier</li>
                    <li><strong>Fight:</strong> every pair fought with the game's own combat formula, 50 to 500 bouts with the first strike alternating: win share, draws, mean rounds. Re-roll to see the noise. <em>Show the formula</em> prints the formula as exported (it is JavaScript, run here unchanged); <em>Download</em> saves it</li>
                    <li><strong>Fleet:</strong> hulls with counts against the Fleet Size cap of a Council Rank tier (points per class 1, 4, 9 ... 81): points used, totals, what still fits. A row can be sent to the cards, and <em>Research this fleet needs</em> lights the hull sizes and the Fleet Size tier on the Research tab</li>
                    <li><strong>Cost:</strong> each configuration's components as recipes and raws, side by side, with a button that adds the recipes to your production plan</li>
                    <li><strong>Route length</strong> (Haul, Mine, Fleet): neighbouring systems are about 1.1 apart, Foy to Eternity 10.2</li>
                </ul>` },
            { heading: 'Tips', content: `
                <ul>
                    <li>The export has no prices; the price boxes start with asks quoted on 2026-10-04 and keep what you type</li>
                    <li>How track XP and points are earned, the hardness of a deposit, and crew, food and fuel prices are not in the data</li>
                </ul>` }
        ]
    }
};

// classic script: a top-level const is not a window property, so expose it explicitly for any reader that checks window
window.moduleHelpContent = moduleHelpContent;
