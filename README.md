# OperationsHub - Star Atlas Economic Tools & Analytics

**Aephia Industries**
*Comprehensive economic analysis and planning tools for Star Atlas*

[![Version](https://img.shields.io/badge/version-2.1-blue.svg)](https://github.com/yourusername/OperationsHub)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Status](https://img.shields.io/badge/status-production-success.svg)](README.md)

---

## 🚀 Quick Start

### Prerequisites
- Python 3.x (for local server)
- Modern web browser (Chrome, Edge, Firefox)
- Node.js (optional, for data refresh utilities)

### Installation

```bash
# Clone the repository
git clone https://github.com/yourusername/OperationsHub.git
cd OperationsHub

# Install dependencies (optional, for data refresh)
npm install

# Start the local server
python -m http.server 8000
# or use the provided batch file
./START-SERVER.bat
```

Then open your browser to: `http://localhost:8000`

---

## 🛰️ Landing page (`index.html` + `landing.css`, redesigned 2026-09-30)

The hub's front page is a Star Atlas "operations deck": a Cycles-rendered planet backdrop, three
transparent hull renders drifting at three depths, a marquee of 16 hulls, and one art card per module
(official claim-stake and station art and hull renders). The Region Map Explorer and its Galia-chart card were
removed on 2026-10-01 (owner: "we dont need it"); the Planet Explorer's Territory tab keeps the Galia map.

**Motion budget.** Every continuous effect is a CSS `transform`/`opacity` animation (compositor only):
no per-frame JavaScript, no `backdrop-filter`, the starfield is drawn once per resize, pointer and
scroll parallax write two CSS variables and only while the pointer moves or the hero is on screen.
Everything pauses when the tab is hidden and switches off under `prefers-reduced-motion`. The whole
image set is ~570 KB of WebP (`Images/landing/`).

**Rebuilding the images** (`Tools/landing/`, all read the Star Atlas raw assets in the Battle Arena repo):

```bash
# 1. planet backdrop - Blender 5.2, Cycles 128 spp on the GPU, ~1 min
"C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" -b -P Tools/landing/ops_planet.py -- <out.png> 2560 1440 128
# 2. hull cut-outs, card crops and the planet crops -> Images/landing/*.webp
python Tools/landing/pack_landing.py <out.png>
```

**Planet sprites and resource icons** (2026-10-23, both fully procedural, no source assets, renders go to a scratch dir):

```bash
B="C:\Program Files\Blender Foundation\Blender 5.2\blender.exe"
# 7 planet categories x 3 variants, 3 belt clusters, 5 star discs (512 px, ~1 min) -> Images/planets/ (53 webp, ~450 KB)
"$B" -b -P Tools/planets/render_planets.py -- <dir> 512 128 [name ...]
python Tools/planets/pack_planets.py <dir>          # 384 px portraits, 128 px orrery bodies, stars get the halo here
# 19 resource forms: 5 raw + 14 crafted x 3 category accents (256 px, ~1 min) -> Images/icons/ (47 webp, ~190 KB)
"$B" -b -P Tools/icons/render_icons.py -- <dir> 256 128 [form ...]
python Tools/icons/pack_icons.py <dir>
```

- `PlanetExplorer/orrery.js` draws each planet as its sprite (variant picked by a hash of the name), **rotated so the
  lit side faces the system's star**; a transparent circle on top keeps the title and the hover / highlight ring. A
  planet's radius is 0.68 of its sprite's half-size (rings and atmosphere sit in the margin); a star's disc is 1/2.6.
  `planetSphereHTML` (planet modal, system rows, Stake Builder) shows the 384 px sprite.
- `Utils/ResourceIcons.js` maps every one of the 3,526 resources to a form from its name (ship modules by family,
  then keywords, first rule wins; the raw forms are ore / crystal / gas / flora / exotic). Used by the ChainGraph pills
  (Resources sheet, Recipe plan), the resource cards and sheet header, and the Planet Explorer deposit cards. To
  review the mapping, classify the whole export and read the names under each form before changing a rule.

**Module Guides** (the button on every card) read `Documentation/module-help-content.js`, rewritten 2026-10-01 for
the rebuilt modules. They had been dead since the landing redesign: the file declares the table with a top-level
`const`, which is not a `window` property, and the click handler tested `window.moduleHelpContent` first; the handler
now tests the identifier and the file also assigns it to `window`.

`styles.css` still owns the JSON Manager and Module Guide modals; `landing.css` owns everything else on
the page and is loaded after it.

## 👤 Your profile (`Utils/HubProfile.js`, added 2026-11-26)

One profile for the whole hub: a **wallet** and a **SAGE player profile**, set once in the "Your profile" section of
the landing page (`landing-profile.js`) or in the Crew Explorer, and read by every module that can use it. It is kept
in this browser only (`localStorage` key `hub.profile.v1`); no page sends it anywhere except the Crew Explorer's own
call to the public crew feed. Only values that are valid addresses are ever stored.

| Module | What the profile does |
|---|---|
| Landing page | The form, a Forget button, and three cards saying what each module does with it. With C4 Live data in reach it names your C4 player and counts your fleets and claim stakes. |
| Crew Explorer | Its two fields arrive filled from the profile; a roster that loads writes its addresses back to the profile. **SAGE crew on Solana only, for now** (said above the form): C4 crew on z.ink is not read. |
| C4 Live | Your fleets are drawn in their own colour (`--me`, `#ff5cf0`) as larger ringed dots and ringed hulls, your claim stakes in the same colour, **a ring of that colour, a fixed 13 px on screen, marks every system where you mine or hold a claim stake** (it fades as you zoom in and the hulls and stakes themselves take over), your name carries a **You** tag in every list, and a **You** box in the map controls opens your player. The fleet view (owner page and single fleet) and the Analytics tab (governance player tables, producer bars, drill-down cards) carry the same mark. Every claim stake's view has **Open in the Stake Builder**. |
| Recipe Explorer | The planner counts what you hold in C4 against the plan (below). The finder has a **Craftable now** chip and marks each recipe row your cargo can craft ("can craft ×N"). |
| Command Deck | The Empire tab's step 1 gives **suggestions from your inventory**: what you already hold or produce, then where to place a claim stake or send a mining fleet for the rest (below). On the Empire map a mining fleet is a pink ringed diamond with its name (hull, raw, body); fleets on one spot share a mark, and the fleet just added carries a dashed ring. |
| ClaimStake Explorer | The Stake Builder lists **My claim stakes** (your C4 stakes: planet, system, tier, buildings). A click puts one on the pad as it stands on chain; from there it is a plan like any other. |

**Who is "you" in C4.** The C4 game runs on another chain (z.ink), so its player profile address is not the SAGE one.
A player in the C4 Live read is yours when its wallet equals the profile's wallet, when its address equals the
profile's player profile, or when you marked it: open the player on C4 Live and press **This is me** (stored as `c4`
in the profile; **Not me** removes it). A wallet or address match cannot be unmarked there: change the profile.

**Enemies in C4 Live** (2026-12-07). In a player's drawer on C4 Live, **My enemy** marks that player (up to 50;
**Not my enemy** removes it). Their fleets and claim stakes are drawn violet on the map (`FOE_HEX` in
`C4Live/scene-src/model.js`, `--foe` in `c4.css`), a violet ring marks every system where they mine or hold a claim
stake, their name carries an **Enemy** tag in the lists, and an **Enemies** box in the map controls lists them. The
list is kept in this browser only, under its own key `hub.c4foes.v1` (not inside the profile, so a page running an
older cached `HubProfile.js` cannot drop it). A player that is also yours is never shown as an enemy.

**NPC fleets in C4 Live** (2026-12-13). Every NPC fleet (`npc` not 0 in `latest.json`) is drawn acid green on the map
(`NPC_HEX` in `C4Live/scene-src/model.js`, `--npc` in `c4.css`), whatever faction the chain gives it: some NPC fleets
carry MUD, ONI or Ustur and were drawn in that faction's colour, like a player. The tracers of an NPC's fights
(the fight pulse itself keeps its fixed colour), the pulse of a new NPC fleet, a Fleets column where NPCs are the majority, a Mining column and the glow on a mined rock where NPC miners
make the most u/s, the Owners columns of a focused NPC profile, the **NPC** tag in the lists and the NPC part of the "What fleets
are doing" bars use the same green. Unaligned players keep the grey (`--unal`), which the Analytics charts also keep.
With **Colour by DAC** on, NPC fleets turn neutral like every other fleet. The NPC filter chip is unchanged.

**Lore in C4 Live**. Choose **Lore** beside the C4 Live logo or open `C4Live/?lore=Neuno`. Pick a diamond or choose a chapter
from the list to fly to its system. **Galaxy** pulls back. Selecting another star in a covered
region opens the same regional story. The reader takes up about 44% of a typical desktop screen
and sits below the map on phones. Click the artwork or a crew portrait to enlarge it.
Press Escape to close the image, then again to return to the previous map view.

The chapters in `C4Live/lore-stories.js` summarize the [Star Atlas Lore Wiki](https://joseeduardonoot.github.io/star-atlas-lore/).
They describe historical settings independently of current territorial control. The AI illustrations
are thematic and recur across chapters. Local crew examples use the [species guide](https://joseeduardonoot.github.io/star-atlas-lore/species/species_master_guide/)
and Star Atlas crew images from `https://cdn.staratlas.com/crew/v1/{id}_full.jpeg`.
**Full account** reads the article in the map dock. Use the section list to jump to a world, or
**Library** to search wiki page titles and filter by topic. The Exodus and Neuno systems have their
own map markers and section links, for example `C4Live/?lore=Bastion`. The scene art follows
the section as you scroll. **Crew** opens local portraits and links to species articles.

The catalog in `C4Live/lore-catalog.js` contains public titles and paths from the wiki search index.
The reader requests those pages from the Star Atlas Lore Wiki without credentials or referrers.
It rebuilds the article from text, tables and permitted formatting, keeping six recent pages in
memory. Full articles require a connection on first read. The local summaries and portraits work
without the wiki. Run `node Test/c4-lore-check.js` with the local server on port 8000.

**War Room in C4 Live** (2026-12-07). The **War Room** button under the map controls (and in a marked enemy's drawer)
turns the live map into a war table (it is a mode of the C4 Live map itself, not a second map: the map's layers,
labels and camera stay as they are, and the dossier docks on the right). Over every spot where you or a marked enemy has something,
a ring marks the place and a line of light rises to a **beacon head**: for fleets, the real hull of the flagship
(`Images/ships/models/*.glb`, turning slowly; a flagship with no model is shown as its official store picture in a framed box; `python -I Tools/landing/pack_store_art.py`, run after `pack_ships.py`, fetches those pictures from the Star Atlas galaxy catalogue and gives the six starbase tiers the catalogue's Space Station picture), for claim
stakes the rendered stake tile (`Images/stake/*.webp`). The figures float over the head: system, fleets and ships, fire
power, hull and shield; for stakes the count, highest tier, output and the state of the system's governance module.
**Click a beacon and its system opens**: every fleet and every claim stake there stands on its own line, each with its
own tag (fleet: flagship, ships, fire power, hull, shield, what it is doing; stake: tier, buildings, crew, output,
power, the governance module and that player's part in it). Click one of those and the card at the top of the dossier
holds everything the read has on it (a fleet's ships by hull, action points, ammunition, fuel, cargo, crew, stance, hold;
a stake's output by resource, buildings by kind, storage, rent paid ahead, and for governance: module state and
funding by resource, their contribution in units and loyalty points, their voting power there, the system's fees).
The foot of every line is the asset's own position (in an opened system the lines lean apart so the heads have room), and beacons grow and shrink with the zoom. Thruster meshes of the hulls are left out. Escape steps back: the opened system, then the room. The dossier on the right sets one enemy against you: **fire
power** (damage a second on paper: for every fleet that is not destroyed, the eight damage stats of one full attack
added, divided by the seconds its action points take to refill, `combat.ap / combat.apRegenRate`, about 30 s),
**staying power** (hull + shield) and **economy power** (units a second: active claim stakes' output plus what their
mining fleets are mining in this read), their strongest fleets and where their economy sits (a row opens that system),
what they hold in governance, and their council and career points (level, spent, free, picks). With nobody marked it
offers the strongest players to pick from.
Code: `C4Live/c4-war.js` (pure model, which beacons stand where and what their tags say, the dossier, sound),
`c4-war.css`, and the beacon layer of the map's own scene, `C4Live/scene-src/war.js` (reached through the scene's
`setWar` / `warSelect` / `warFly` / `warDebug`; rebuilt into `c4-scene.js` by `node C4Live/scene-src/build.mjs`, then
`node Tools/c4-live/stamp.mjs`). The layer builds nothing until the War Room is first opened; hulls are fetched one at
a time as beacons need them. Inside a system (closer than the map's own system view) the beacons step out and the
map's real fleets take over. Without WebGL the dossier still works and says there are no beacons.
Sound: a quiet music bed and five effects in `SFX/war/`, made with the ElevenLabs sound-effects service by
`node Tools/sfx/build_war_sfx.mjs` (key from `ELEVENLABS_API_KEY`, never written), measured by
`node Tools/sfx/measure_war_sfx.js <folder holding node_modules/playwright>` into `SFX/war/report.json`; the page
takes each play level from that report (bed about 0.03 of full scale, effects 0.035-0.05), so a remade take does not
change loudness. Silent whenever the page's interface sounds are off; **Music on/off** in the room is remembered.
Checks: `node Test/c4-war-check.js`.

**Craftable now** (Recipe Explorer finder, added 2026-11-27). Under "Your inventory" the **Craftable now** chip keeps
only the recipe rows you can craft at least once from the cargo in your C4 fleets' holds and on your claim stakes: every
direct ingredient held in the amount one craft needs (`RecipeModel.craftsFrom`, the `craft` filter of
`findRecipeRows`). With or without the chip, a row you can craft carries "can craft ×N" (N = the crafts the scarcest
ingredient allows). Only ingredients are tested: not the starbase level, the research or the crafting station; a
starbase's stores are not in the C4 Live read. Without a profile, a C4 read or any cargo, the block says which is
missing and the chip is not drawn. Check: `node Test/recipe-craftable-check.js`.

**Suggestions from your inventory** (Command Deck, Empire tab, step 1, added 2026-11-27). With a profile set and a
recipe in the plan, each line of the plan's bill is read against your C4 Live read (`Empire.suggest` in
`CommandDeck/deck-model.js`): **in your inventory** (your fleet holds and stake storage cover the need), **already
produced** (your real claim stakes or mining fleets make it: the rate, and the time for the missing part), **sourced by
this plan** (a stake or fleet already placed in the tab), or **without a source**. For the last group it suggests
claim stakes, lowest tier first: the stakeable planet whose stake of one kind (standard or cultivation) extracts the
most missing raws; ties go to a system whose starbase allows the tier, then your own zone, then the richer deposits;
at most six. Each suggestion is the planet row of step 2 with its Place buttons. It also groups the missing raws a
ship can mine into the fewest mining fleets: a fleet mines up to eight raws of one body at once, so each row is one
body (the one carrying the most missing raws, then the better placed, then the richer) with every raw the fleet would
mine there and a **+ Mining fleet** button that adds that one fleet (the only way for a raw no stake can extract).

**A mining fleet mines up to eight raws at once** (owner rule, 2026-11-27; the C4 Live read of that day agrees on every
mining fleet). The rate is shared equally: each raw comes at hull rate × count × its own richness ÷ the number of raws
mined. In step 3 a mining fleet card has **Also mines**: the other raws of its body, up to seven more. The fleet's
whole output is its rate × the mean richness, and each raw's share is its richness over the sum
(`Empire.fleetRaws` / `fleetShares` / `fleetRichness`); coverage and the ledger book each raw its share. A saved fleet
with one raw works as before. Only the bill's own lines are netted: a crafted good you hold is not taken off its ingredients here (the
planner below does that). A suggestion says the deposit and the extractor kit exist; it is not a yield forecast.
Check: `node Test/deck-suggest-check.js`; the map marks (the mining fleet on the Empire map, the "yours is here" rings on C4 Live): `node Test/my-marks-check.mjs`.

**Planning against what you hold** (Recipe Explorer, Planner tab, "My C4 resources"). With the box ticked, the plan is
counted against the cargo holds of your C4 fleets and the inventory of your C4 claim stakes:

- a need is met from what you hold first; an item you hold is neither crafted nor are its ingredients asked for
  (`RecipeModel.expand`, `opts.stock`);
- the strip states the share of the raw bill covered, the raw units and crafts left, and what was taken from your cargo;
- the raw bill and the craft list keep every row of the whole plan and mark each one covered, part covered or left;
- every box of the chain tree carries a progress bar (`ChainGraph` option `progress`, `RecipeModel.cover`): the part
  of that item you hold, plus the part still to craft counted by the average cover of its ingredients. Holding every
  input of a step fills its box though the craft is still to do; a box is full (green outline) only when all of it is
  covered. The bar's CSS rule names `rect` so it outranks the pill's own fill (without that it is painted invisible);
- **not counted:** what is stored in a starbase. The C4 Live read does not include starbase stores.

The planner reads the C4 Live data this browser can see: on the local server the collector's
`Data/c4-live/latest.json`, on the public site the copy the C4 Live page saved in the browser (open C4 Live once first).

**Your stakes in the Stake Builder.** A stake is matched to the builder's planet by its system name and the planet name C4 gives the body
(`bodies.json`), and each building by its name and tier. Buildings are placed as they are on chain: none of the builder's
placement rules is applied to them, and a real stake can hold buildings of another tier than the stake (39 of 270 did on
2026-11-26). The pad has 37 cells; a stake with more buildings (6 of 270, up to 122) grows it by whole rings (61, 91,
127 cells) drawn smaller in the same box, and the ring count is saved with the plan.

**A link to any stake.** `ClaimStakeExplorer/index.html?stake=<claim stake account address>` opens the Stake Builder
with that stake on the pad, yours or not (C4 Live's stake view links here). The value must be an address in the last
C4 Live read, else a toast says why. A stake opened from a link is shown but not saved over your own saved plan until
you change it, and picking a planet while the link is still loading cancels the link.

Checks: `node Test/hub-profile-check.js` (the stored profile, what counts as yours in a C4 read, the stock maths
against other plans of the unchanged model, the tree's bars) and `node Test/stake-builder-onchain-check.js` (every
stake of the read loads with nothing left over, the link, bad values, save and restore; skipped in words when
`Data/c4-live/latest.json` is not there).

## 📂 Explorer Applications

### 1. 🪐 **Planet Explorer**
Discover and analyze 3,901 planets across all star systems

**Visual upgrade (2026-09-30):** every system is drawn as an **orrery** (`PlanetExplorer/orrery.js`, SVG) from
the data's own `orbit`, `angle` and `scale`: the star is coloured by `star.type`, planets by category
(`type % 8`), asteroid belts are dotted rings, gas giants carry a ring. The system modal animates it (CSS
transforms only, off under reduced motion) and names every planet; planet rows and orrery bodies open the
planet modal, warp-link chips jump to the linked system. Cards carry badges for faction, star type, starbase
level (L6 = Central Space Station), King, Core and the region's risk zone and raw-tier cap. **Richness** is
shown as the value plus a bar against the richest deposit of the same resource in Galia (the old "x/5" was
wrong: tier-1 ores run to 7.0, tiers 2-5 stay under 2.2); tier badges come from `resources.json`. Belts are
marked "ships only" (no central hub, so no claim stake). Styles live in `PlanetExplorer/planet-visual.css`,
loaded after `styles.css`.

**Analytics tab (same date).** *Resource Analytics* was rebuilt (`analytics.js`): three bar charts (deposits
by planet category, by resource tier, tier mix by territory), a sortable, searchable **resource atlas** (one row
per resource: tier, deposits, systems, regions, min / median / best richness and the best deposit; a row opens
its ten richest deposits, each linking to the system view), "not in every region" using the map data's real
region names, and the most diverse systems as rank bars. *Territory* gained a **Galia map** (all 945 systems in
faction colour, the top 25 by the formula as pins, redrawn on Apply) and the Faction Dominance cards now render
on first load with real region names (they used to need an Apply click and showed name fragments). Chart faction
colours (MUD `#e8503a`, ONI `#3a86f0`, USTUR `#bf8a28`) passed the colour-vision checks of the dataviz skill on the
page's surface; category bars are single-hue by design.

**Features:**
- Filter by faction (MUD, ONI, USTUR) and planet type
- Star Systems list grouped by region number, each entry showing the SAGE code and the lore name
  (`004-MUD-KING-01 Verzan`), with a finder box above it that matches every word against code,
  name and faction (`004 king`, `verzan`, `css oni`)
- View detailed planet resources with tier badges; system and planet details show both the lore
  name and the legacy code (`Romaria 004-MUD-KING-01-P1`), and connected systems are named
- **Manufacturing Tab:** Top manufacturing planets by self-sufficiency score
- **Territory Tab:** Strategic system analysis and faction dominance

**Use Case:** Finding the best planets for manufacturing specific goods or identifying strategic territories

---

### 2. 🧪 **Recipe Explorer**
Every recipe in the export as a **production planner** (rebuilt 2026-10-01). Sits on the Resources Explorer's data model
(`ResourcesExplorer/resource-model.js`: recipe per output name live-first, deduplicated supply DAG, deposits,
extractor kits) plus `recipe-model.js` (recipes by `outputId` - 318 output names repeat across tiers - and the
quantity expansion). The chain graph is the shared `Utils/ChainGraph.js`, the same one the Resources sheet draws.

- **Planner tab:** left, the recipe finder - search by output or by ingredient, chips for what it makes (16 output
  types), output tier, starbase level, five sorts, 100 rows at a time.
  **+** adds a recipe to the plan; the plan survives a reload (localStorage). Right, the plan: each item with an
  editable quantity - **click an item to show its chain alone in the graph, click it again for the whole plan**
  (no modal; owner, 2026-10-01) - then the always-on sheet, whose numbers, raw bill and craft list always total
  every recipe in the plan:
  - **the whole chain** - one aggregated graph for the plan (a virtual "Production plan" root when there is more
    than one recipe) with total quantities on every link; drag, zoom, hover to trace, click to open
  - **raw bill** - every deposit to gather with units, coloured claim-stake extractor vs fleet-mining-only
  - **craft list in build order** - every intermediate deepest first, crafts = units ÷ output per craft rounded up,
    time = crafts × build time; the headline numbers carry the critical path (longest chain of build times,
    everything in parallel), the sequential total, the highest starbase level any step needs and the raws no claim
    stake can mine
- **Recipe sheet** (any row, plan item or node): the recipe's own chain, ingredients, build time, production steps,
  starbase level, planet types, the other tiers of the same output, who uses the output, add to /
  remove from the plan; links into the Resources Explorer. `?recipe=<outputId or name>` adds a recipe to the plan,
  `?search=` pre-fills the finder (both kept for cross-module links)
- **Research nodes** box beside the Raw bill and Craft list (2026-10-10): every node the whole plan needs (each
  recipe's full chain, as the plan crafts every intermediate), with the same rows, ticks and Council Rank line as below.
- **Research to craft it** (on the sheet, directly under the supply-chain graph, 2026-10-10): every research node
  the recipe needs (the gate map's AND-set plus prerequisites, through the Command Deck's `ResearchModel`, so both pages agree), each with its track level,
  the XP total per track, and the extra nodes for crafting the whole chain from raws. A Council Rank line says what
  that track contributes: only Crafting Habs - Tier 1 (a hab to craft in, free) - no recipe is gated by a Council Rank
  node or level. Nodes marked researched on the Command Deck show a tick and drop out of the totals; each node links
  to it there. Loads `Data/research-data.js` and `CommandDeck/deck-model.js`.
- **Analytics tab (five always-on sections, HTML bars):** what the catalogue makes (by output type, and each type
  by tier); build time by output type with the longest crafts and deepest chains; where things are crafted (planet
  type × output type, starbase level, the 616 faction-exclusive recipes); **ingredient demand** (every resource
  ranked by the recipes listing it, category chips, 50 per page, search keeps the global rank, click a row for the
  recipes using it - the one recipe-side ranking kept from the 2026-09-28 build); gated recipes (11 exotic, 45
  research-gated). Release status is not shown (see the Resources Explorer note)
- **Gone, and why:** the nested category checkboxes and the horizontal tree renderer (`enhanced-tree-renderer.js`,
  1,571 lines, replaced by the shared graph), the unreferenced `manufacturing-chain.js` /
  `chain-visualizer-styles.css`, and the recipe modal's complexity score (tier × 10 + ingredients × 5 + time ÷ 10 +
  unique × 3), "resource intensity", "time efficiency", "tier progression" and "material efficiency" labels -
  invented weights and thresholds. `styles.css` 1,930 → 362 lines
- Build times are the export's `constructionTime` read as seconds (units are not stated), as the ClaimStake
  Explorer reads them

**Use Case:** "what do I need, in what order, and how long, to make N of this" - before a stake plan or a trade

---

### 3. 💎 **Resources Explorer**
Every one of the 3,526 resources (93 raw, 757 processed, 1,372 components, 1,304 advanced): where it comes from, what
it is made of, who asks for it. **Rebuilt 2026-10-01** on a single data model (`resource-model.js`) read from the four
bundles the page loads (resources, recipes, planets, buildings); nothing derived, no Chart.js.

- **Explorer tab:** cards carry tier, the source line (a raw: planets, belts, best richness, planet types; crafted:
  the ingredients) and the demand bar (recipes that list it as a direct ingredient). Filters: category, tier,
  comes-from (claim-stake extractor / fleet mining only / crafted); sort by use, reach, name, tier or steps from raw;
  120 cards at a time with "show more". **Release status (`c4_status`) is deliberately not shown anywhere in the hub
  (owner, 2026-10-01): the release will be v2, so every recipe counts** - it survives only as a tie-break when several
  recipes share one output name
- **Resource sheet** (click a card): the **supply-chain graph** - the deduplicated recipe DAG laid out in layers
  (longest path from the output, one barycenter pass), pills coloured by category, dashed-flow edges, drag to pan,
  wheel to zoom, hover a node to light its upstream and downstream path, click a node to open it (back button keeps
  the trail). Chains run up to 168 resources / 271 links / 14 levels (Drone Port TTN T5); the SVG is sized in pixels
  so nodes stay legible and wide chains pan; the graph takes the full sheet width and ~74% of the viewport height
  (a 160-node chain fits whole on a 2560-wide screen). Under it, the **raw bill**: every deposit in the tree with how
  many recipes in that chain use it. Below, side by side: **Where it is found** for a raw (galaxy map of the 945 systems with
  the carrying systems lit by territory colour and sized by richness, planets / belts / best richness / T1 extractor
  rate, territory, planet types, regions, the twelve richest bodies) or **How it is made** for anything crafted
  (ingredients, build time, production steps, starbase level, planet types), then **Who asks for it** (the largest
  consumers per craft, live share, product types). **A raw's sheet has no chain section (2026-10-20):** it leads with
  *Where it is found* at full width - the map on the left (up to 66% of the viewport height), how it is mined and the
  facts beside it - then *Who asks for it*. Links into the Recipe Explorer (`?search=`), ClaimStake and
  Planet explorers; `?r=<name>` opens a sheet and `?search=` pre-fills the search for cross-module links
- **Analytics tab (five always-on sections, HTML bars):** the economy's shape (category x tier, and tier x category);
  steps from raw (depth histogram and ingredients-per-recipe, both by category); **demand** (all
  3,526 ranked by direct recipe use, 50 per page, search keeps the global rank - Power Regulation Module 962, the
  same count as the Recipe Explorer's Analytics tab); **raw backbone** (the 93 deposits ranked by reach = how many
  crafted resources need them anywhere in their tree, with direct use, planets, belts, richness, extractor; raw
  kinds per planet type; the raws no claim stake can mine); data gaps
- **Gone, and why:** "Most valuable resources" and "Average value" ranked tier, because `baseValue` is tier x 10 for
  all 3,526 resources and `stackSize` is 100 for every one; the Resource Flow tab's criticality score was invented
  weights and its "bottlenecks" counted extractor buildings as supply, so every crafted resource with a user was a
  bottleneck (`flow-analytics.js` deleted; 530 dead lines cut from `styles.css`). Base value, stack size and the
  generated descriptions are not shown anywhere
- **Rules applied:** a raw is stake-minable only if an extractor family exists AND a planet carries it - six raws
  have no kit (Aluminum, Garnet, Manganese, Osmium, Tritium, Zinc) and the belt-only deposits (e.g. Strontium
  Crystals: 0 planets, 271 belts, kit exists) are fleet-mined because no stake can sit on a belt

**Use Case:** what a resource depends on and what depends on it, before planning a stake or a production line

---

### 4. 🏗️ **ClaimStake Explorer**
Plan claim stake construction and analyze building efficiency

**Features:**
- Browse 100+ building types with filtering
- **Analytics tab (rebuilt 2026-09-30):** three questions the export can answer, all computed from the loaded
  data bundles (no derived JSON, no Chart.js)
  - **Which tier to buy:** per planet type, a T1-T5 table from `buildings.json`: stake slots, the central hub, the
    full hub set, one extractor and one processor at that tier, and the best lean stake (central + extraction hub
    + power plant + crew quarters as needed) expressed as "extractors that fit" with the binding limit (slots, crew
    or power). Extractor crew grows as n^3 while crew quarters house 5/10/20/40/80, so tiers 2-3 bind on crew
  - **Deposit atlas:** the 93 raw deposits with stakeable-planet count, belt count, best richness, territory
    counts, and whether an extractor family exists (six raws are fleet-mined only); click one for its ten richest
    planets and a "Plan stake" button into the Stake Builder
  - **Where to stake for a recipe:** search any of the 3,951 craftable outputs, expand its tree to raws, rank
    every stakeable planet by coverage (then richness), filter by territory, see the regions with full coverage
    and hand a planet to the Stake Builder. Fleet-only raws and unmapped ingredients are called out
  - The previous tab parsed faction and region out of planet NAMES with a pattern from the old naming scheme, so
    every planet was faction "SER"/region "Other" and the optimizer's faction filter matched nothing; it is gone
    (`recipe-optimizer.js`, `competitive-advantage.js`, `analytics-styles.css` deleted)
- **Stake Builder tab (rebuilt 2026-09-30):** plan one claim stake visually
  - pick a planet (3,901 bodies, searchable, faction and category chips; asteroid belts are listed but cannot hold a stake)
  - pick the stake you will buy: Standard or Cultivation, tier 1-5 with the slot counts from `claimStakeDefinitions`
    (65 / 487 / 2,049 / 6,251 / 15,553). A stake is bought per tier and **holds buildings up to its tier** (the chain's
    rule, 2026-12-04): the catalogue offers every tier the stake allows, and a small tier filter (All / T1..TN, default
    the stake's own tier) narrows what is shown. The export's `-tN` upgrade-path tags are ignored
  - the catalogue knows the chain's rules (its required / provided tags): hub tags are cumulative by tier, so a tier-K
    extractor needs an extraction hub of tier K or higher; adding it adds the cheapest hub that provides it only when no
    placed hub already does (several hubs of one kind, of any tiers, may stand together). Extractors need their deposit
    on the planet; a processor needs the cargo its chain row names (an input made by another building in the plan is
    allowed but flagged as an unverified chain)
  - **every building figure is the chain's**: slots, power, crew, storage, build time (seconds), extraction and
    processing rates (per second = per tick) and construction cost come from `Data/stake-chain-data.js` (generated from
    the on-chain table). The stake panel says the read date and how many buildings did not match (a building not on
    chain keeps the export's figures, is marked `*`, and its rates - in other units - are left out of the production
    totals); without the bundle the page runs on the export's figures and says so once
  - **the plan's output is the chain's** (2026-12-07): with `Data/stake-bodies-data.js` and `Utils/StakeOutput.js`
    loaded (both below) the net production card, the fuel burn and the PNG's production column come from
    `StakeOutput.compute` over the plan's buildings, stacked by building: each raw at the planet's chain richness, the
    planet's ceiling for the stake's tier and family (over it, every raw is scaled to its share and more extractors
    add nothing - one line on the card says which, in units per hour, with the room left when under), processors after
    the ceiling and never throttled (a short input shows as a deficit to haul in), and **fuel burn = 1 Fuel per 500
    units of capped raw extraction, rounded up per 1,024 s** (a stake rule: the chain's building rows carry no Fuel;
    processor output does not count). Figures read per second (a stake tick is 1 s). The deposit chips and the
    extractor tip show the planet's chain richness; an extractor for a cargo the planet's chain body lacks shows 0 with
    the reason, never its base rate. Every stake of the C4 Live read that loads completely reproduces its stored
    output and use rows exactly (`node Test/stake-builder-onchain-check.js`, section OUT). Without either file (or for a
    planet the bodies file lacks) the page keeps base building rates and says so in one line on the card; without the
    chain bundle the export's per-building fuel is shown, labelled "export". The building tip shows no Fuel line under
    its rates on chain, only "Fuel: a stake rule, see Fuel burn"
  - **per-planet richness and output ceilings from the chain** (2026-12-07): `Data/stake-bodies-data.js`
    (`window.stakeBodies`, ~400 KB, planets only) holds each planet's resource richness and its claim extraction
    ceilings (standard and cultivation, stake tier 1..5, units per day) read from the CelestialBody account; the shape
    and the conversion to per-1,024 s are written in its `meta`. Rebuild after a game redeploy:
    `node probe-ceilings.mjs` (run in `Tools/c4-live`; writes the git-ignored `Data/c4-live/body-ceilings.json`), then
    `node RefreshData/stake-bodies.mjs` (`--check` compares without writing). Check:
    `node Test/stake-bodies-data-check.js` (skips when `Data/c4-live` is absent)
  - **one stake output module for every page** (2026-12-07): `Utils/StakeOutput.js` (`window.StakeOutput`, also a
    node module; no dependencies) computes a stake's output on the chain's rules - extraction per building stack with
    the planet's richness (U16F48, rounded from the decimal's digits), the planet's ceiling for the stake's family and
    tier, processors added after the ceiling and never throttled, fuel = ceil(capped extraction / 500) netted on the
    Fuel row - as integers per 1,024 s (`perSecond()` for per second). `StakeOutput.fromBundle()` reads a planet from
    `Data/stake-bodies-data.js`. The API is written in the file's head comment; an unknown planet gives no ceiling and a
    `complete: false` flag instead of an invented richness. Check: `node Test/stake-output-check.js` - every stake of
    the C4 Live read exact (461 of 461 on the 2026-12-03 read), four wrong rules that must score worse, hand-worked
    unit cases and the browser path (the live part skips when `Data/c4-live` is absent)
  - changing the stake tier: a building at the old stake tier follows the stake up and down; one below it keeps its
    tier when the new stake holds it, else comes down to the new tier; the toast says how many changed tier, how many
    did not fit, and how many duplicate hubs were merged (a hub whose every tag the hubs already placed provide). A hub that
    placed buildings still need (and no other placed hub serves) is not removed
  - the pad is an isometric hex grid with a Blender-rendered tile per building kind (`Images/stake/`, 12 tiles,
    143 KB); extractors cluster by the Extraction Hub, processors by the Processing Hub, resource chains are drawn
    producer -> consumer; click a tile or a card for the full sheet (rates, cost, remove)
  - three gauges: slots, power (drawn / generated, the signed sum of every building's `power`) and crew
    (`neededCrew` against `crewSlots`)
  - **Construct facility** plays the build sequence on the pad (tiles rise in dependency order with the running
    clock); Export PNG draws the pad and the three sheets to a 2,800 px image
  - the sheet is five always-on charts drawn as plain HTML bars (no Chart.js on this page any more), one row of
    three plus a row of two: bill of materials (with build time, storage and fuel burn), net production per second
    (deficits in orange, made / used in the tooltip; since 2026-10-03 the central hub's passive extraction is listed by
    default, each row tagged HUB; owner rule: the hub yields only the raws this planet has a deposit of, though its
    list in buildings.json is per planet type - so a no-kit raw like Zinc Ore comes from the hub only where it is a deposit), build timeline (gantt in build order, with the plan verdict),
    power budget per building, slots and crew stacked by building kind; the kind palette passed the dataviz
    validator (CVD, lightness, contrast)
  - the plan survives a reload (localStorage)

**Art:** `Tools/landing/stake_tiles.py` renders the twelve tiles with Blender 5.2 (orthographic camera, elevation 32
deg, so a hex of circumradius r projects to 1.732r x 1.06r, the squash the page's grid uses) and
`Tools/landing/pack_stake_tiles.py` crops them with one fixed box and writes `Images/stake/manifest.json` (unit =
pixels per world unit, anchor = the ground centre), which is how the page scales a tile to a cell.
Since 2026-11-23 the tiles come from `Tools/landing/stake_tiles_hifi.py` (same camera and pad, so the same
manifest contract): modelled detail - lattice towers, pipes, tanks, vents, railings, ladders - and one procedural
painted-metal material with grime, crevice dirt, edge wear and panel seams. They render at 1280 px and pack at
640 px wide (`python pack_stake_tiles.py <render_dir> [width]`; it refuses to write unless all twelve renders are
there). The C4 Live claim stake view reads the same files, and its stage may now grow to 1100 px wide.
`stake_tiles.py` is the first, simpler set, kept as the reference for the contract.

**Use Case:** Optimizing claim stake layouts and identifying strategic manufacturing locations

---

### 5. 🏠 **Crafting Hab Explorer** (was the Hub Explorer until 2026-12-02; the folder is still `HubExplorer/`)
A crafting-hab **builder** on `hub-model.js`. Renamed because crafting habs and station housing are separate
things in the game; this page is crafting habs only. Since 2026-12-02 its figures are the **chain's**
(owner rule: the on-chain data is the authority), from `Data/crafting-hab-chain-data.js`, which
`RefreshData/crafting-hab-chain.mjs` writes from the local chain snapshot (`crafting_habs`, `hab_buildings`,
`research_catalog`). The export (`JSON/craftingHabBuildings.json`) still supplies ids and names, and the 21
`HAB_ASSETS` recipes the craft side (plus the 4 landing pads, 2 paints and the pet house, which have a recipe but
no hab building on chain).

- **What the chain corrected:** a hab **holds** 65 / 487 / 2,049 / 8,193 / 32,769 slots by tier; the export's
  3 / 8 / 15 / 25 / 40 (shown as the hab's slots before) are what the hab's own **core building takes**. Cargo
  storage gives **no job** (the export said +0 / +1 / +1 / +2 / +3). Station speed is 1 / the chain's time
  multiplier (XS 64/51, S 64/43, M 2). Stations and storage ask for the *Hab Assets* research node (M station also
  *Medium Crafting*). Storage, jobs of habs and stations, install time, XP and module cost were already the same
  on both sides; the generator prints every difference on each run. No tier's cost lists the tier below it, so the
  page no longer says a tier "consumes the previous"
- **Checked against placed habs:** `Tools/c4-live/probe-habs.mjs` (read-only) reads the habs players have placed
  into `Data/c4-live/habs-placed.json`; on 2026-12-02, 54 habs with buildings: none over its slots with the core
  counted, one exactly full, and no job a storage would explain. The generator folds that summary into the data file
  and the Ladders tab states it
- **Builder tab:** left, the catalogue - every hab asset as a card with its four key numbers, the modules it needs,
  the research it asks for, and a "craft it" link into the Recipe Explorer; right, the hab build: one hab tier, any
  number of stations, storages, pads and decorations with quantities, four gauges (slots used - core included -
  against what the hab holds, storage, jobs, throughput = jobs × speed), the module bill, install and craft time,
  research, and **"Raw bill for the whole build"**, which opens the Recipe Explorer planner with every asset's
  recipe loaded (`?plan=id:qty,…`). The build survives a reload (localStorage key `hubExplorer.plan.v1`, unchanged)
- **Ladders tab:** hab tiers with a "how many stations of one size fit" table, crafting stations (speed, jobs, jobs
  per 100 slots, research, refunds), cargo storage (storage per slot), landing pads and decorations from their
  recipes, and where the figures come from
- **Command Deck:** the hab schedule builds its job lanes from the same model with the chain table, so a storage
  no longer adds a lane and station speeds are the chain's
- **Refresh:** after a chain snapshot, `node RefreshData/crafting-hab-chain.mjs` (`--check` to compare only);
  `node Test/crafting-hab-check.js < /dev/null` (31 checks; `--mutants`: 11 sabotages of the model, each must fail);
  `node Test/crafting-hab-drive.js < /dev/null` reads the page in a headless browser (24 checks, among them the page
  with the chain table missing and with the placed-hab counts turned against its rules)
- **Inferred, and said so on the page:** no chain table states that a hab's own core building uses the hab's slots.
  The page counts it because placed habs read that way (no Tier 1 hab holds more than 7 XXS stations, 7 of 40 stop
  there, though 8 would fit with the core's 3 slots free; one Tier 2 hab sits at 487 / 487). The generator refuses
  to write the data file if a placed-hab read ever shows a hab over its slots or a job only storage could explain
- **More than one core:** two placed Tier 1 habs hold two core buildings (a job and 1,000 storage each for 3
  slots, no research). The hab row in the build takes a quantity for that; the hab asset is still crafted once
- **Gone:** the four-tab page (Hubs / Crafting / Storage / Planner) whose Landing Pads and Decorative sections were
  always empty (they filtered a list that holds neither), the `eval` of the data file, the JSON export button and
  the "efficiency rating" bar (speed ÷ 2); the old `styles.css` replaced by the shared base + `hub-visual.css`

**Use Case:** what a hab of tier N with these stations and storages gives you, what to bring, and what it all
costs in raws

---

### 6. 🚢 **Ship Explorer**
Compare ships, analyze configurations, and plan fleets

**A configuration shows the game's stats, not a formula result (2026-11-29).** The hub used to work a saved
configuration's stats out from the export's component formulas. The game does not use that result: it uses approved
fixed values per configuration (Armstrong IMP Tip, Mining Min: formula 6.388/s, game 8.905/s; of the seven stats below,
15,279 of 20,496 formula values missed the on-chain figure). `Data/ship-config-finals-data.js` now holds the game's
value for 61 hulls x 48 configurations and `config-calculator.js` returns it for a saved configuration (matched by hull
and configuration name), keeping the formula result as `details[stat].formulaValue`. The same calculator feeds the
Command Deck's Loadouts and Ships vs Stakes tabs, so they follow.
- **From the SAGE Editor Suite** (`https://ses.staratlas.com/SAGE Editor Suite/Mining/`, its "approved fixed V7
  outcomes"): mining rate, food and ammo while mining, hold, tank, loading rate, crew.
- **From the on-chain ship table** (`Data/c4-live/config`, local): warp speed, range, fuel, cooldown, spool and lane
  speed, subwarp speed and fuel, planet-exit fuel, scan power, cooldown and cost, passengers. Each is used only because
  the bare hull reads the same on the chain as in the export, for every hull.
- **Still formula results:** combat stats (hull, shields, damage, counters, repair), which the two sides do not state
  in the same unit, and the Ship view's per-part callouts (what one part group adds can only be read off the formula).
- **Bare hulls too:** the game rates 50 of 61 hulls with nothing fitted differently from the export's base for the
  three mining stats (Busan Thrill of Life 0.0776 in the export, 0.1531 in game; the three IMP hulls agree). The table's
  `bare` block holds those, and `ShipConfigCalculator.applyBareHull` writes them over the export's base when the Ship
  Explorer and the Command Deck load their ships (cards, Ship view, Empire planner, Loadouts base), keeping the export's
  figure as `stats.mining.exportValues`. Other pages that read `Data/ships-data.js` directly still see the export's.
- **Rebuild** after a game redeploy: `node Tools/c4-live/config-snapshot.mjs`, then
  `node RefreshData/ship-config-finals.mjs` (fetches the two SES files; `--ses <dir>` reads local copies; `--check`
  compares without writing). It refuses to write when a hull or configuration cannot be matched or when SES and the
  chain disagree on any of the 20,496 shared values. Check: `node Test/ship-config-finals-check.js` (`--no-finals`
  must fail, `--mutants` must catch all fifteen; it takes a few minutes). The two Command Deck suites do not load the
  table: they test the raw formula path and say so in their headers.

**Fleet simulator (Analytics tab, 2026-11-29).** The Analytics tab has two views: **Fleet simulator** (the default)
and **Hulls and configuration costs** (the charts and the cost table that were there before). In the simulator you add
rows of ship + configuration + how many, and read the fleet's stats: the fleet value, the change against the same
ships with nothing fitted, how the stat combines, and each row's share, with the ship that sets a speed or a cool-down
highlighted. The fleet is kept in the browser (`localStorage`, key `opsHub.shipExplorer.fleetSim.v1`).

- **Combat (2026-12-02, asked for by a guild manager).** The fleet table also has Hull and shields, Damage, Crits,
  Counters, Repair and loot, and Ammo. These values come from the chain's own ship table
  (`Data/ship-config-combat-data.js`, built by `node RefreshData/ship-config-combat.mjs` from the local chain
  snapshot), never from the export, which states combat on another scale (Armstrong IMP Tip: 3,040 hit points in the
  export, 785 on chain). How a fleet combines them was fitted on the fleets on chain: hull points, shields,
  kinetic damage, repair, loot and ammo add up, as mixed fleets prove; shield break delay is the longest. Energy,
  heat and superchill damage and four counters are seen adding up only on fleets of one kind of ship and are marked
  `*` on the page. A fleet has a crit chance only when every ship in it has one (the data cannot yet tell "lowest
  ship" from a rounded-down average; the check fails the day the two differ). The table holds the chain's values
  exactly, and the generator refuses a partial or malformed snapshot. Left out: crit
  multiplier, repair cost and repair efficiency (no simple rule fits), hit chance (100 % on every configuration), and
  EMP, gray goo and shockwave damage with their counters (no fleet on chain carries any yet, so the rule is unproven).
  A ship the table does not know makes the fleet value "-", never a partial sum. `node Test/fleet-sim-check.js`
  re-fits every rule. When new configurations are imported, rerun the generator and move the check's pinned count
- **Every row is the chain's value (2026-12-02).** Hold, tanks, rates, travel, scanning and crew now come from the
  same chain table as combat, at the chain's exact precision. Before, those rows used the hub's design decimals,
  which the chain rounds to a fixed-point grid per stat (1/16384 for mining rates, 1/64 for load and fuel rates,
  1/256 for warp range, 1/65536 for speeds); a fleet multiplies the per-ship rounding, and the mining food rate was
  up to 4.3 % off the chain on 545 fleets. The hub's ship pages still show the design decimals, and the footnote
  says so. A ship the chain's table does not list is marked "hub" on its column and keeps the hub's values. The
  check now compares every fleet at 0.02 % and every ship and configuration in use at one part in a million
- **How a fleet combines its ships is read from the chain**, not assumed (`ShipExplorer/fleet-sim.js`, `RULES`):
  holds, tanks, mining and loading rates, fuel use, scan power and cost, crew and passengers **add up**; warp, subwarp
  and warp-lane speed are the **slowest ship**; warp cool-down, warp spool and scan cool-down are the **longest**; and
  max warp distance is the **longest-range ship**, not the shortest (all 390 mixed fleets on chain whose ships
  differ in range). Warp speed rests on little evidence: nearly every hull warps at the same speed, so only a handful
  of fleets can tell slowest from fastest.
- **Only 20 stats are shown, the ones the hub states as the chain has them.** For all 1,524 fleets of the
  2026-11-29 read, the hub's ship values combined by these rules give the chain's fleet value, to within half a
  percent or one storage step (1/16384) per ship. Left out on purpose:
  combat stats and ammo capacity (the hub's ship records do not match the chain there: an IMP Tap + Compakt Hero fleet
  has 3,933 hit points on chain, the export's rows add to 18,630), and crit multiplier, repair cost and repair
  efficiency (the chain combines them in a way the three rules do not explain). Bringing the combat stats of ships
  from the chain's ship table is the next step before they can be simulated.
- **Fleet points and research (C4 rules)**, shown right under the ship rows (`FleetSim.C4`, `FleetSim.requirements`).
  Each hull costs points by size (XXS 1, XS 4, Small 9, Medium 16, Large 25, Capital 36, Commander 49, Titan 128) and
  one fleet may not pass its owner's cap: 9 for a new player, raised by the Council Rank nodes Fleet Size - Tier 1..8
  to 13 / 26 / 49 / 82 / 125 / 177 / 239 / 312 (312 is also the chain's `maxFleetSize`). The cap is per fleet. A new
  player flies hulls up to Small; Medium, Large, Capital, Commander and Titan each need a Pilot node that also asks for
  a Council Rank level (2 / 3 / 4 / 5 / 6) and a Pilot level (3 / 6 / 10 / 15 / 22); Titan Ships also needs Fleet Size
  Tier 6. The panel says whether the fleet fits, which tier it needs, how far over 312 it is, and lists every node on
  the path with its level, points and ATLAS. All of it is the chain's research table (unchanged between the reads of
  2026-11-23 and 2026-11-29). Checked against the players: none of the 1,041 player fleets on chain needs a node its
  owner lacks, 331 sit exactly on their owner's cap, and one point more on XXS, XS, Small, Medium or Large would put
  real fleets over. **Not confirmed by the chain:** the points of Capital, Commander and Titan hulls (from the
  export; no fleet is near its cap with one), and the panel says so when such a hull is in the fleet.
- **A configuration asks for research of its own.** On chain every saved ship configuration names the research
  nodes it needs (weapons, components, countermeasures): 1,832 of 2,928 name at least one, 1,693 more than the
  hull-size node (IMP Tap / Mining Min: Mining Rig I and Tractor Beam I, Mining level 3; Busan Thrill of Life / Tier
  One: Energy Weapons I, Council Rank 2 and Combat 1). No Default configuration asks for more than its hull size. The
  panel lists them with the nodes they need first, and gives one card per track (Council Rank, Pilot, Combat, Mining,
  Data Runner): the highest level asked and the points to spend. Data: `Data/ship-config-research-data.js` (58 KB,
  65 nodes), built by `node RefreshData/ship-config-research.mjs` from the local chain tables (`--check` compares
  without writing; run it after `config-snapshot.mjs` when the game redeploys). Without that file the panel says
  its answer is not complete instead of "no research needed". Checked against the players: every node and every
  level the panel would name for a fleet on chain, that fleet's owner has (34 fleets carry a fitted ship).
- Check: `node Test/fleet-sim-check.js` (57 checks; `--show` prints the fit per stat; `--mutants` must catch all
  twenty-seven; it tests the model and the data, the page itself was checked by hand in a browser; exit 3 = no chain read on this machine, the model checks alone passed). It reads
  `Data/c4-live/latest.json`, which is local.

#### On chain is always right (owner rule, 2026-11-29)

The uber export is the game team's authoring source; the chain is what the game runs. Where the chain states a fact, the
hub shows the chain's and the export-derived code is tested against it. The dependence on the export comes down one
fact family at a time. The chain tables are read by `node Tools/c4-live/config-snapshot.mjs` into `Data/c4-live/config`
(local, not in the repo); every figure taken from one carries the read date.

**Claim stake buildings: which hub, which stake, which tier (2026-11-29).** The Command Deck's Stake Engine and the
ClaimStake Explorer's Stake Builder read these from the export's descriptive tags (`requiredTags`). The chain enforces
the runtime tags (`c4_runtime.required_tags` in the export, identical to the on-chain table for all 1,625 buildings),
and the two disagree for 200 buildings:
- **Food Processor** needs a **processing hub** and Biomass on the planet, not a farm hub. **Biomass Extractor and
  Biomass Farm** need an **extraction hub**. Cultivation plant extractors and farms (150 buildings) need only the
  cultivation hub and their plant on the body. A Storage Module needs no hub. **No building on chain requires a farm
  hub**, and since the 2026-11-29 deploy a farm hub stands only on a cultivation stake.
- **`tier-3-plus` is not a chain rule:** Fuel Processor T1 has minimum tier one on chain. It needs a processing hub and
  **Hydrogen on the planet**.
- Both pages now take the hubs from the runtime tags (`hubsNeeded`), ignore `tier-3-plus` when a building has them, and
  the "which tier to buy" table's hub set has no farm hub. Stake kind (standard / cultivation) already matched.
- **Check:** `node Test/stake-chain-parity-check.js` (22 checks; `--descriptive` is the negative run and must fail;
  exit 3 when the chain table is not on the machine, which is not a pass) and
  `node Test/stake-builder-chain-rules-check.js` (checks on the real Stake Builder code - run it for the counts: hub
  verdicts against the chain's tags, one hub per kind however many buildings need it, a saved plan restored; since
  2026-12-04 also allow/refuse verdicts over every stake tier, kind and planet type against a fixpoint over the table's
  tags, three live mixed-tier stakes, the storage sum, every figure from the bundle, no rate key blanked, the fuel rule
  re-measured on the stored output of the stakes without a processor in the local C4 Live read (431 of 431 on
  2026-12-04), the stake-tier round trip, hub removal and rollback, unmatched buildings left out of the totals; fix
  round 2: no export fuel in the tip or any input/output list, the base-rates labels, a duplicate hub merged and the
  lost count printed on a tier change; `--mutants` must catch every mutant it lists).
- **A saved Stake Builder plan can come back different**, and says so: a plan saved with a farm hub and a Food Processor
  on a standard stake restores with a processing hub in place of the farm hub, with a note naming what was added and
  removed. Command Deck stakes store no hubs, so they simply recompute (slots, power and crew move without a note).
- **Known gaps the same check pins by count** (export value the hub still shows against the chain's, of 1,590 buildings
  that join one to one): extraction rates 520, power 521, processor rates 155, storage 105, construction cost 37,
  slots 28. A gap that grows, shrinks or closes fails the run. They are the work list for moving the building data
  onto the chain; the Stake Builder has moved (2026-12-04, it overlays the chain's figures), the other pages still
  show the export's. The extraction
  gap is not a unit: chain over export is 14.99, 16.00, 12.66, 9.85 and 7.72 at tiers 1 to 5, for every extractor.
- **Two more rules the hub applies that the chain's tags do not carry (found in review).** (1) CHANGED 2026-12-04 in
  the Stake Builder: a processor needs on the planet only the cargo its chain row names; any other input is hauled in
  and shown in the amber state (live stakes prove it: a Tier 5 stake at Izar runs Framework processors on Iron with no
  extractor). The Command Deck still wants every input. (2) Faction: STILL the owner's to decide - the export's faction
  tags still gate in every page, because a row's research requirements may carry a faction lock the tag table cannot
  rule out. Original finding:
  (1) a processor: the hub wants every input as a deposit on the planet (or made on the stake); the chain tags a
  processor with at most one resource, its first input, and 360 second-stage processors with none. (2) faction: 150
  buildings carry `oni` / `mud` / `ustur` in the export; the chain's building tags have no faction at all (it may be
  enforced elsewhere in the game; not checked).

**Visual upgrade (2026-09-30):** the comparison pane opens as a **hull gallery** (one card per ship with its
Cycles render, size chip, role, class and four key stats; size chips, manufacturer and role filters; a card
adds the ship to the comparison). Selected ships show as a strip above the comparison table. **Ship view**
opens a modal with a drag-to-rotate **turntable** (12 views) and a spec sheet whose bars compare each stat
with the best ship of the same size tier. The sidebar list carries thumbnails. Art: `Tools/landing/pack_ships.py`
packs the Battle Arena renders into `Images/ships/` (51 of 67 ships have a hull render) with `manifest.json`
keyed by the record's Ship Name; nine hulls without a model (Pulse, Ruch, Shipit, IMP Tap, Ranger, Butch,
Sledbarge, The Last Stand, Phi) fall back to the official store image from the Star Atlas galaxy catalogue
(`galaxy.staratlas.com/nfts`, the same images the market shows), still only; the six Custom starbases and the
unreleased Gallowspine show initials. The Analytics
tab opens with a **Fleet overview** (hulls by size and role, leaders by cargo, hit points, mining rate, scan
power, subwarp speed and warp distance) above the configuration resource totals. Display names no longer
repeat the manufacturer. Files: `ShipExplorer/ship-visual.js`, `ship-visual.css` (hooks in `app.js`).

**Teardown view (2026-11-01):** in Ship view, toggling a configuration pulls the 3D hull apart and flies in exactly
what that configuration fits; Default closes it again. The hull is cut into 7 sections x port/starboard x
dorsal/ventral (28 pieces, `STATIONS`/`SIDES`/`LAYERS` in `main.js`) and named meshes such as probe covers lift off
whole. Ship view is a full-screen **configuration bay**: the Loadout panel on the left (the number on a cell is how many
parts it fits), the Systems Readout on the right (numbers count and bars run to the configured value on every toggle;
the tick marks the base stat, a full bar is the most this hull reaches in any configuration; the accent colour means
better and red worse, so a lower cooldown or fuel use counts as an improvement), callout cards with leaders around the ship, and the Fitted
list and view controls below it. Every part comes from the record's `config.components` through
`teardown-src/fit.js`: the count shown is always the real one, and a group with more items than its draw cap (51 weapons
on a Rainbow Phi) draws the cap and still says x51. A callout's percentage is that part group's own effect: the stat with the configuration as
fitted against the same configuration without the group, as a share of the base stat. A hull with no model, or a browser without WebGL, keeps its turntable or still in the same
layout, and the loadout still drives the readout. The panels are a 1600x900 design scaled to the window with their edges on its edges, so spare width or height goes to the ship; nothing scrolls from 1280x600 up. At 1100 px wide or less, or where the scaled panels would be too small
to read, the bay stacks and scrolls instead.

On hulls with known gun positions the weapons seat on the real guns and ride that hull piece as it opens, and the Weapons card's leader reaches each gun; more weapons than guns gather beside them. `Tools/landing/pack_hull_mounts.py` fits the Battle Arena's muzzle picks onto our GLBs and stores `mounts` in the manifest only if they land on the mesh and the ship turned end for end fits clearly worse (36 of 60 hulls; the rest keep a weapons rack above the ship; on hulls with no visible guns a pick is the game's nose hardpoint). `teardown-src/works.js` adds the machinery revealed by opening the hull: ribs, a few short pipe runs that cross a gap here and there as stretching hoses, tanks, pumps, valves, turbines, junction boxes. It is built from each hull's own cross-sections and seeded by the hull, and it is illustration: no number on screen reads from it.

**Deck plan** (the fourth view button): no source model has an interior, so this is an illustrative layout and the bay says so on screen. `teardown-src/deck.js` takes real slices of the hull (a cell counts if hull is there at floor and ceiling height) and keeps the roomiest levels as decks: 1 up to size class 2, up to 2 to class 5, up to 3 from class 6. A hull with no sealed slice uses cells with hull above and below instead (labelled simplified), and one with no run of floor at all says it has no plan. Real: the outline, gun markers at the guns' true positions, and each room's number, which reads exactly as the readout. Close to real: the bridge sits as near the canopy's main cluster of glass as the floor reaches (the bow of the floor without glass), and engineering at the stern end of the lowest floor, which on some hulls is well forward of the true stern. Rough: rooms use one scale per hull and keep their place across loadouts, so a room grows with its own stat (square root, so a 16x stat does not swallow the deck) and floor nobody claims is Stores; two different rooms are only roughly comparable, because columns are coarse. Invented: which room sits next to which, plus rooms with no stat behind them such as Mess or Life support. Small hulls leave some stats out: fuel and ammo need class 2, crew class 3.

Paint (2026-12-08): each GLB also carries the hull's livery as `COLOR_0` (linear, 16-bit) - the source file's own
corner colour attribute, the same paint the Battle Arena shows. Six hulls the game tints instead of painting
(Lowbie, IMP Tip, Niruch, Treearrow, Superphoenix, Unibomba: `TINT` in the packer, re-read from the game's material
files 2026-12-14) are painted by its material's rule: deck colour where the surface faces up, hull colour elsewhere.
Pearce T1 carries the game's projected paint, read from the Battle Arena's `SM_Pearce_T1_VP.fbx` (`PAINT_FROM`). The C4 Live War Room and Ship Explorer use the same vertex colours. The teardown keeps them on the sectioned hull and detached parts.

The shared manifest in `Images/ships/models/` covers 60 ship records. Gallowspine keeps its existing fallback.
The 13 reviewed Blender scenes are local sources in the Battle Arena checkout under
`RawAssets/ShipsModels/HubStudies/v3/`. The site only needs the GLBs and manifest.
`Tools/landing/blender_export_study.py` converts the fixtures, pipes, paint and decal coverage into a single texture-free mesh per ship.
The web materials approximate the Blender finishes. Small lettering can lose detail and lights use painted colours.
Run `python Tools/landing/pack_hull_models.py --build --only "Rainbow Phi"` to rebuild a single ship.
The packer also refreshes the mount data. Validate with `python Tools/landing/pack_hull_models.py --check`
and `node Test/c4-war-hulls.js` for a browser check of 15 flagships and all five claim stake tiers.

The viewer source is `ShipExplorer/teardown-src/`;
rebuild the committed bundle with `node ShipExplorer/teardown-src/build.mjs` (it uses the teardown skill's locked
three.js install). Checks: `node Test/ship-teardown-check.js`, `node Test/ship-teardown-drive.js` (real browser), `python Tools/landing/pack_hull_mounts.py --check`.

**Features:**
- Multi-ship side-by-side comparison (67 ships available)
- Real-time stat calculations with component modifiers
- 40+ tracked stats (cargo, combat, travel, mining, scanning, repair)
- Stat search above the Stat column, and a **Changed only** filter for stats the selected configurations change
- Hover (or tab to) the ⓘ next to any stat for what it means and its unit, e.g. *Cargo Capacity - The amount
  of cargo this ship can hold. Unit: CU* (descriptions from the SAGE export, `JSON/stat-descriptions.json`)
- **Analytics Tab:**
  - Fleet construction costs per configuration
  - Resource efficiency rankings (cargo haulers, combat ships, etc.)
  - Component breakdown with recipe navigation

**Use Case:** Fleet planning, ship comparison, and component sourcing

---

### 7. 🧭 **Command Deck**
The module that joins the others (built 2026-10-04, Loadouts tab 2026-10-05). `CommandDeck/deck-model.js` builds
on the Resources and Recipe explorers' own models (so every count agrees with theirs) and adds four engines: the
research tree, a claim-stake engine (a stake holds buildings of its tier and lower), an empire coverage model, and a loadout engine (deck-loadout.js) on the Ship Explorer's
configuration calculator. Four tabs, everything always visible, no Chart.js, no animation.

- **Research tab:** the export's research tree, which no other module shows - 425 nodes on seven tracks drawn as one
  SVG (a band per track, a node one column right of the deepest node it requires, an arrow per required research
  tag; 12 nodes with no track and no numbers are left out, 40 that the export names but gives no numbers are drawn
  dashed). **Path to...** takes a recipe, a stake building, a hull, a stake or hab tier or a node, lights the
  prerequisite closure and prices it: the level each track must reach and the XP that takes (`levelThresholds`),
  track points, ATLAS (node cost in base units / 10^8) and tokens. A recipe's path is the gates of its **whole
  chain** (most recipes sit behind at least one gate; every gated stake building is covered).
  **A recipe's path also covers getting its raws**, by the player's choice of *claim stakes* (a fleet where no
  stake can), *a mining fleet*, or *already in hand*: a stake adds the extractor's own gates (drill type, Mining
  Gear T1, hardness, a faction-building node for a faction-locked kit) and the tier-1 stake node; any raw not
  found in the player's own low-risk zone adds **zone access** (medium risk, or another faction's zone). The
  player's faction is a chip on the page (default USTUR). For a USTUR player 54 of the 93 raws are in the home
  low-risk zone, 35 only in medium risk and 4 only in another faction's zone. A level the path needs on a track
  is written on that track's band (`LEVEL 8 NEEDED · 839 XP`) whether or not the path has a node there.
  A node's sheet (2026-10-06) opens with **what it gives**: the export's own description (its mis-coded dashes and
  apostrophes repaired on display, the data left as exported), every `character_value_changes` grant as a sentence
  (`Fleet cap +7 points`, `Fly hulls up to Medium`, `Crafting time -5 %`, `+5 % yield per level on 31 asteroid-mined
  resources` with the resources named from the export's cargo table, which `split-uber-export.js` now carries in
  `tokenNames`), then what it needs, what it is a gate of, and **Leads to**: the nodes that require it. A node the
  export names without a sentence or an effect says so instead of showing nothing. **My research** marks nodes
  researched (localStorage): bills count only what is left and *Research next* ranks what is open by recipes gated.
  **Layout (2026-10-27): verdict-first, like Ships vs Stakes and Loadouts.** No stat tiles; the legend and the
  method are in a *How to read the tree* fold. The side panel answers in words: a clicked node's card comes first
  and scrolls in below the sticky header (*Open now: it costs 350 ATLAS and 1 Mining track point; needs Mining
  level 1* / *Locked: research X first* / *Researched*); a goal reads *Framework T1: 11 nodes to research, 3,500
  ATLAS, 11 track points* with the longest grind (the track level with the most XP - *Crafting to level 15: 2,180
  XP*; a first level is 1 XP on every track and a Council Rank level 1 XP, so neither is ever called a grind), what to
  research now, and what gathering adds, then the path list and folds (track levels and XP, where the raws come
  from, why these nodes). *Research next* leads with one sentence (the node that completes the most recipes, else
  gates the most); every ranking sentence has a tie branch; nodes that gate nothing are a link list, not empty bars.
  Links in: `?recipe=<outputId|name>` (the Recipe Explorer's sheet has a *Research path* button), `?building=<id>`,
  `?ship=<name>`, `?stake=<tier>`, `?hab=<id>`, `?node=<name>`
- **Empire tab layout (2026-10-26): inputs first, then what they add up to.** Three fold-away steps - **1 What to
  make** (recipes), **2 Claim stakes** (search a planet or system by name; each result shows its plan raws and five
  buttons **T1-T5** that place a stake of that tier - dashed = a tier above the system's starbase level, every tier-N
  kit carries `min_starbase_level` Level N; no suggestions, no tier picker - owner rule 2026-10-26, "less to explain";
  the stake cards below), **3 Fleets** (*+ Mining fleet*, *+ Haul run*,
  *+ R4 supply*, one card per fleet). Each step's closed line summarises it (bill lines covered; stakes,
  extractors and output; fleets by job and fuel), and the open/closed state is remembered per viewer. Below them:
  the map, the ledger, the tiles, then the hab schedule and research at full width.
- **Empire map + ledger** (`CommandDeck/deck-map.js`): the galaxy map is OUTPUT ONLY (owner, 2026-10-26) - 945
  systems, north up, starbase size = level, the three CSS as stars, drawing what steps 1-3 hold: stake pins, mining
  diamonds, dashed routes per job, step 2's search hits and a ring on the system open in step 2. Drag pans, wheel
  zooms, *Fit* resets, hover names. **Planet-level zoom:** once a system's radius (0.42 map units, less where a
  neighbour is closer) reaches 26 px on screen it opens into its orrery - the Blender/Cycles star and planet sprites
  of `Images/planets/` through `PlanetExplorer/orrery.js` (its sprite helpers are exported for this), rings by the
  export's orbit, bodies at its angle, belts as dashed rings, names past 110 px - up to 60 systems at once; stake
  pins sit on their planet and routes start there. The one click the map answers is a planet: it opens a read-only
  card (rendered portrait, category, faction, zone, stakeable, starbase, distance to your CSS, orbit; deposits with
  icon, tier and richness against the galaxy best, which stake tiers can extract each, and the plan's need; your
  stakes and fleets there). Escape, x or a click outside closes it. Every fleet has a job: **mine** (raw at a body; with a drop-off it
  runs the full cycle - fill at rate x richness, fly there and back - via `Loadout.mine`), **haul** (the stake's
  whole output to a system, default your CSS) or **R4 supply** (from a starbase, default the stake's nearest, the four
  basics - Fuel, Food, Ammunition, Repair Kit - for the stake's BASE: its own buildings (fuel; the export lists no
  other stake upkeep), its haul runs (their road fuel) and every mining fleet whose drop-off is the stake's system
  (fuel, food, ammo per cycle); a fleet dropping off at a starbase restocks there and its R4 shows as burned, to buy
  there. The run's hold is shared over the four basics by need). A run
  flies only for what is there: haulers share the stake's output by capacity and burn fuel per unit moved
  (`Empire.ops` in `deck-model.js`; distances are straight lines between systems read as AU, hulls fly Default).
  The default hauler is the smallest hull class that keeps up alone, then the least fuel per unit. The **ledger**
  under the map (it absorbed *Who supplies what* on 2026-10-26): per resource made / burned / net per hour, what the
  plan needs, the time to gather it as a bar (orange = gathered last; "needs a fleet" where no stake can extract it),
  who supplies it and which plan recipes use it, shortfalls first; the note when the bill stops at a stake
  processor's product; alerts in words (fuel or food burned and not made; a stake whose haulers fall behind, when its
  storage is full and how many more of that hull would keep up); per-stake storage and fuel, per-fleet trips. Checks:
  `Test/command-deck-check.js` section 14 (M1-M7, closed-form trip maths from the flat stat row).
- **Empire tab:** many stakes + mining fleets + the hab against one production plan. The plan **is** the Recipe
  Explorer's plan (same localStorage key - edit it on either page); the hab jobs come from the Crafting Hab Explorer's saved
  build. A stake is a planet + a tier, placed in step 2, where planets are ranked by how many of the bill's
  still-uncovered raws they carry (count, then your zone first, then richness). The planner fills the stake with every extractor that fits (hubs follow what is placed,
  crew quarters and power plants are added until crew and power balance), and lets you move extractors between
  raws and switch first-stage processors on (fed by the stake's own extraction). A fleet is a hull, a count, a raw
  and a body (and a job - see the map + ledger above, which also carry what the old *Who supplies what* flow chart
  showed). The bill stops at anything a stake processor already makes. **Research this needs** totals the nodes behind the stake tiers,
  every building placed, the hull sizes, zone access for each stake and fleet body, and the plan's recipes, lists
  every node still to research (prerequisites included) per category in three columns - Council Rank, Pilot, Mining,
  Building, Crafting... with the track level each one asks - and lights them on the tree. Planet rows and stake cards carry the zone (low risk / medium risk / another faction's).
- **Empire tab stakes on the chain's figures** (2026-12-07): every stake on the tab (card, bill coverage, ledger) is
  the engine's `production()` through `Utils/StakeOutput.js` - the planet's chain richness (no switch), the planet's
  ceiling for the stake's tier, processors after the ceiling, fuel = ceil(capped raw / 500) per 1,024 s. The stake
  card shows each raw's richness and what one extractor makes on THAT planet, and one ceiling line per hour: under it
  "Raw extraction X of Y per hour - room for Z more"; at it "At this planet's Tier N ceiling: Y per hour. The
  extractors would make X; every raw is scaled to its share (P %). Another extractor adds nothing but rounding." The
  + on a raw stays enabled at the ceiling, its title saying what one more adds (`extractorGain`); auto-fill stops at
  the ceiling and says how many slots it left free. If the chain's files do not load, one line under the strip says
  the figures are the export's base figures and the ceiling line is absent. Checks: `Test/command-deck-check.js`
  section N (expectations from the chain rows and the bodies bundle in BigInt; `--deck-src=<dir>` runs the tab's
  scripts from a copy, the negative run) and `Test/command-deck-chain-check.js` (the engine against the chain).
  **Hab schedule** (2026-10-08): the plan's crafts placed on the hab's real jobs - one lane per job (the hab's job
  at 1x, each station job at its speed, each storage job bonus at 1x), a block per run of one craft, the critical
  path in gold, the busy share of each job, then the path as a chain of segments marked *after a free job* or
  *after an input*, a sentence saying whether the queue or the chain sets the time, and the queue in start order.
  `Empire.schedule` in `deck-model.js` is a pure list scheduler with a pooled inventory (a craft starts when its
  crafted inputs are in the pool and a lane is free; the fastest free lane takes the ready craft with the longest
  tail). The tile shows the scheduled time with the lower bound (work / speed) beside it. Reference: Power
  Regulation Module x100 on a T3 hab + S station + T3 storage (5 jobs) takes 88.4 min, 9.4 h on one job
- **Ships vs Stakes tab:** a hull's mining rate is per **second**, and so is a stake's (`CommandDeck.TICK_S` = 1 in
  `deck-model.js`; fixed, not a setting, since 2026-12-07). Reworked 2026-10-26 to lead with the decision: pick a raw, any hull with a mining rate (61 of 67; the Tap by default) and its **configuration** (the
  48 fits, applied by the Loadouts engine - Default equals the base row), a stake tier (T1-T5 chips) and, on the
  stake card, **how many extractors** (1 to the most that fit, kept per tier; crew quarters and power plants follow
  the count). **On the chain since 2026-12-07:** both sides are compared on ONE real planet, picked by a rule and
  named under the verdict with its richness and ceiling - the **lowest-richness** stakeable planet of your faction's
  territory that holds the raw and can host its extractor at the tier, ties by name, else of any territory
  (`StakeEngine.refPlanet`; Copper Ore: Imos for UST, CSS-ONI-KING-01-P4 for ONI, Pilgrim's Rest for MUD, all
  richness 1; Nitrogen for UST: Arkum, richness 2.7). The hull mines at its rate x the raw's richness there; the
  stake goes through the engine (extractors x rate x richness, capped at the planet's ceiling for the tier, fuel 1 per
  500 raw after it). The reference stake is the stake **at its ceiling** (`StakeEngine.stakeAtCeiling`): the fewest
  extractors whose raw output reaches it - on Imos 3 of the 6 that fit at T1, 6 of 7 at T5 - or every extractor that
  fits when the slots run out first ("a full T5 stake, under its ceiling"). Output is the chosen raw's share; the
  central hub's passive trickle of other raws counts against the ceiling and is left out (11 / h on Imos). A stake is
  built at its own tier here (lower-tier buildings are allowed on a stake; this tab does not mix them). The
  **verdict** says it in words ("One IMP Tap mines what 21.8 T1 stakes at their ceiling do", "One T5 stake at its
  ceiling (6 extractors) mines what 10.3 IMP Taps do": 714,122 Copper Ore an hour against the Tap's 69,091), the
  same per dollar, and what each asks of you (unload every 28 min against storage full in 10 h, no pilot). The T5
  stake burns 1,431 fuel an hour with 770 crew; a 7th extractor adds 3.5 an hour (the ceiling) and costs a second
  power plant (900 crew); 3 extractors make 405,007 an hour with 395 crew. Below it the two
  go **head to head** as cards with their art (`Images/ships` via its manifest, `Images/stake/extractor.webp`), the
  asks typed on the cards; **Every tier and hull** folds away, per tier on the same planet, the ceiling, the
  extractors that reach it, output per hour, fair prices and crew, then the hold / storage / fuel / food / crew
  tables. Figures from `node Test/command-deck-loadout-check.js` "-- B11" (by hand with BigInt from the chain rows
  and the bodies bundle). Off the chain (a data file did not load) the tab uses the export's rates, every extractor
  that fits and no ceiling, and says so in one line. Strontium Crystals and Titanium Ore have no planet a stake can
  extract them on: the tab says so. (The tick setting, the output-against-tick chart, the break-even ticks and the
  "measure your tick" panel were removed on 2026-12-07.)
- **Logistics tab** (2026-12-08, asked for by a guild faction director; `deck-logistics-model.js` is the planner,
  `deck-logistics.js` the tab, `?tab=logistics`): where to mine every raw of a recipe, three plans side by side,
  each a list of bases with the raws mined at it and no raw listed twice. **Plan A closest**: every raw at the base
  nearest to where you measure from (a tie: the richer deposit). **Plan B richest**: every raw at the base with its
  richest deposit (a tie: the nearer). **Plan C fewest bases**: the smallest set of bases that carries every raw,
  and among the smallest sets the one whose bases add up to the least distance; an exact search, and the card says
  so when it stopped at its limit instead. Step 1 is the recipe list (the tab's own; one button copies the Empire
  plan in), expanded to raws by the Empire tab's expander. Step 2 is one table of places - the faction's CSS, the
  systems your own C4 claim stakes and fleets sit in (shared profile on the C4 Live read, joined by the system's
  number, never its name) and any system you add - with two ticks per row: **Measure from** (several allowed: a
  base's distance is to the nearest, and the row names which) and **Must use** (every raw that base carries is
  mined there in all three plans; only the rest is planned). Your asset systems are ranked by their mean distance
  to the bill's raws and the best placed one is marked. Two switches: mined with **ships** (any body, belts
  included) or **claim stakes** (planets a Tier 1 extractor kit for the raw stands on, a kit your faction may
  run), and where (low-risk zone only / low + medium risk). Under claim stakes a raw no stake can mine (no
  extractor kit exists for it: Zinc Ore and the other ship-only raws) is planned for a ship in the same space and
  its line says **no claim stake mines it: by ship**; it is not sent outside the faction's space. **A location is inside the faction's space** (owner
  rule 2026-12-08): your faction's when you measure from the CSS or your own assets, plus the faction's whose
  space any other measure-from system lies in. A base that faction does not hold in the latest C4 Live read
  (the chain's `systems[].f`), and a raw found only outside its space, still gets its location and its number on
  the map, with a dashed mark and the line **buy on the Galactic Marketplace**; each plan counts those raws.
  With no C4 Live read in the browser no base is marked "not held" and the tab says so. A base is a system
  with a starbase where the raw has one. Each plan has a
  small map and a **Copy as text** button for a chat post. Distance is the map's, system to system; nothing on the
  tab is a yield or a travel time. Checks: `node Test/deck-logistics-check.js`.
- **Loadouts tab:** one set of two to four **loadouts** (a hull + one of its 48 configurations - Tier One..Five,
  Cargo Boost / Fast Freight / Mining / Scanning / Salvage / Repair / Rescue Min-Mid-Max, eight damage kits) shared by
  six sub-tabs. Engine `CommandDeck/deck-loadout.js`: the Ship Explorer's `ShipConfigCalculator`
  (`ShipExplorer/config-calculator.js` + `Data/ship-components-data.js` + `Data/ship-formulas-data.js`, loaded by this
  page too; 3,756 components, 0 missing) applied to each hull's **flat stat row** (`Data/combat-data.js` `allShips`, 74
  snake_case keys - the keys the calculator modifies and the keys the combat formula reads), so one fitted row serves
  every view. The export's travel units are unstated, so every figure is a comparison under one reading.
  **Layout (reworked 2026-10-26, as Ships vs Stakes):** the loadout cards carry the hull's art; every sub-tab opens
  with a **verdict in words** (who wins, by how much, the runner-up facts; "they ... the same" when the values tie,
  so a pair of fits that leave the scanner alone no longer crowns a winner), Haul and Mine draw **one chart** with a
  toggle (Cargo an hour / Fuel per unit; Ore an hour / Time mining), the at-distance table follows, and the crossover
  list, the stat table with the fit lists, Points by class, the raw bill and the method notes ("How this is worked
  out", which also holds the combat formula buttons) are folds whose open state survives sub-tab switches. Fleet
  Size is a select; an empty fleet shows no totals. Stat tiles and the Scan bar panels are gone.
  - **Haul:** cargo delivered an hour and fuel per unit against route length (log-log, 0.5-60 map units; each line a
    staircase that steps where that loadout needs one more jump), the at-distance table (jumps, times, cargo an hour,
    hold, fuel, trips a tank, gain over the bare hull), every crossover with its reason, the eleven hauling stats
    base -> fitted, the fit list. Round trip = straight line, ceil(d / range) jumps, spool before each, cooldown between
    and before the return leg, unload + load at the loading rate, planet-exit fuel once. Reference, Tap: *Cargo Boost
    Max* (hold x1.75, warp x1.2, range 12.16) hauls 222 k an hour at 10 units, 2.96x the bare Tap, and beats *Fast
    Freight Max* (hold x1.39, warp x1.6, range 13.16, warp fuel x0.71) everywhere except the jump windows 12.2-13.2,
    24.3-26.3, 36.5-39.5 and 48.6-52.7 units
  - **Mine:** a cycle = fill the hold at mining rate x richness (richness is an input - the export has no yield
    formula), haul it the route length, come back, repeat. Ore delivered an hour and the share of the cycle spent
    mining against route length; at distance: rate, fill, cycle, ore an hour, food and fuel per unit, crew, ore per
    crew-hour. Reference, Tap at 10 units, richness 1: *Mining Max* (rig x1.2 + 3.76/s, hold x1.55) 69.8 k an hour vs
    *Cargo Boost Max* 52.7 k vs bare 36.0 k; no crossover - the rig wins at every length
  - **Scan:** one scan per cooldown: SDU an hour, tokens an hour, SDU per token and per crew-hour, with scan power
    shown as the export describes it ("a multiplier for scan results" - what it multiplies is not stated, so it is
    not applied). Reference, Tap: bare 193 SDU every 732 s = 949 an hour; *Scanning Max* 1,606 an hour at 0.93 SDU
    per token
  - **Fight:** every pair fought with the export's own combat formula (`shipConfigurations.combatFormula`, a
    JavaScript IIFE, v1) run headless N times (50-500, default 200) with the first strike alternating, default
    consumables, no alpha or skill bonuses: win share bar, draw / mutual share, mean rounds; the combat stats base ->
    fitted (a fit can set a stat the hull has at 0 - kinetic damage); **Show the formula** prints the 1,535-line source
    as exported and **Download** saves it. Reference: Tap *Kinetic Damage Max* beats the
    bare Tap 100 % in ~42 rounds; *Cargo Boost Max* (T5 shields + hull) also beats the bare Tap 100 %; a mirror match
    splits within noise
  - **Fleet:** a fleet of hulls + configurations with counts against the Council Rank **Fleet Size** cap (research
    nodes: start 4, Tier 1..8 = 7 / 12 / 19 / 28 / 39 / 52 / 67 / 84). Points per hull from `globalCombatConfig.fleet_points`
    (XXS 1 · XS 4 · S 9 · M 16 · L 25 · CAP 36 · CMD 49 · TTN 81; capacity points equal combat points except Titan 128
    - the export does not say which the cap counts, combat points are used). Totals: points, hulls, crew, hold, cargo
    and ore an hour on the Haul / Mine route, HP, SP, damage; "what still fits" per loadout; a row can be sent to the
    loadout cards; **Research this fleet needs** hands the size nodes of every hull flown and the chosen Fleet Size
    tier to the Research tab. The ship sheet of earlier research (IMP 5, Tap 3) is a different scale and is not used
  - **Cost:** each fitted component matched to its recipe by name (`Cargo M T5`, `Power Core CAP T1`; a drone fit
    names a hull with no tier and is priced at T1, said on the page), expanded with the Recipe Explorer's planner (all
    statuses): recipes, crafts, raw units, critical path, a raw bill side by side, unpriced components listed, and
    **Add these recipes to the production plan** (writes `recipeExplorer.plan.v1`). Reference: Tap *Cargo Boost Max* =
    9 recipes, 1.18 M raw units of 53 kinds, Copper Ore 137.7 k on top
  - **Data:** `JSON/combat.json` / `Data/combat-data.js` (`combatData`), a new projection in `split-uber-export.js`:
    `globalCombatConfig.fleet_points` + `.combat`, `shipConfigurations.allShips`, `.combatFormula`,
    `.combatSimulatorConsumables`. Link in: `?tab=vs`
- **Inputs that are not in the data, and say so on the page:** prices (the boxes start with asks quoted on
  2026-10-04 and keep what you type). Richness is not one of them any more: a stake's output is the planet's chain
  richness, always, and the Empire tab's old "multiply by richness" switch is gone (2026-12-07; a saved setting is
  ignored).
  **Zone access is an open point:** two nodes grant medium-risk access (*Medium Risk Building*, Building 1, and
  *Contested Space Scanning*, Data Running 5), three grant enemy-zone access; the export does not say whether each
  covers every activity, so the page uses the grant on the activity's own track, or else the cheapest, and names
  the others. The export puts no research gate on what a ship may mine
- **Two stake kinds (2026-11-11, export of 2026-11-12):** the export locks the extractors of 15 organic raws
  (Magmaroot, Tidal Kelp, Shadowmoss ...) to **cultivation stakes** and 1,195 other buildings to standard ones. The
  Stake Engine reads the kind from what stands on the stake (`kindOf`, `layout().kind`): a cultivation stake stands on
  the planet type's cultivation hub in place of the central hub (no farm hub since 2026-11-29: the chain asks for none,
  see "On chain is always right"); a stake never mixes the two
  kinds (`layout().ok` is false and says why), so a planet with both needs two stakes. Ships vs Stakes names the kind
  on the stake card; in Empire the + of a raw of the other kind is off with the reason in its tooltip, and auto-fill
  keeps to the stake's kind (an emptied stake may become either). **Saved stakes are cleaned at load**
  (`StakeEngine.cleanStake`): extractors for a raw the planet no longer holds, processors that cannot run and, on a
  stake that mixes kinds, the smaller kind are dropped, and the card says what went for that session (the note is
  not stored). Farms (a second, slower organic building) are not modelled.
  Check: the *cultivation stakes* block of `node Test/command-deck-loadout-check.js` (expected values searched by hand
  from the building rows; `--old-model=<dir>` loads a pre-change `deck-model.js` and must fail)
- **Owner rules applied:** a stake is bought per tier and never upgraded, and holds buildings of its tier and lower
  (the chain's rule; since 2026-12-07 in the Deck too: each raw row on a stake card picks the extractor tier, T1…TN,
  with a count per tier; processors of every tier up to the stake's are offered, each marked with its tier; an
  extraction or processing hub is the lowest tier that serves what stands on it, the central hub, storage hub, crew
  quarters and power plants are the stake's tier. A saved stake's `alloc` is `{raw: n}` = n at the stake's tier, as
  before, or `{raw: {"<tier>": n}}`; auto-fill, the suggestions and Ships vs Stakes still build at the stake's tier.
  Check: section L of `node Test/command-deck-check.js`); a belt holds no stake; the central hub yields only raws the
  planet has a deposit of; release status is never shown
- **Data:** `Data/research-data.js`, from `JSON/research.json`, which `split-uber-export.js` now writes from the
  export's `researchNodes`, `researchGateMap` (reduced to its AND-sets) and `levelThresholds`
- **Check:** `node Test/command-deck-check.js` - 140 checks of the model against figures derived by other code in
  two research reports (full-stake layouts, fair prices, a research path), identities (the
  bill equals the Recipe Explorer planner's; loadout stats equal a fresh ShipConfigCalculator run), a by-hand
  derivation of the raw-gathering paths from the raw bundles, the hauling maths by hand and the crossovers against a
  direct scan of the two curves; `--sabotage` corrupts four inputs and must fail.
  `node Test/command-deck-tick-check.js` proves the fixed one-second tick on the real tab code: no tab renders a tick
  control, a saved state that still carries a tick (older browsers) gives exactly a fresh state's figures, and a
  stake's units per hour equal its per-second rate x 3,600 from the buildings data (`--src=<dir>` runs it on an
  older copy of `CommandDeck/`, which must fail)

**Use Case:** "what do I unlock, where do I stake, which hulls do I fly, how long does the plan take, and which
fitting hauls, mines or fights best, what my fleet cap allows, and what the fit costs" in one place.
What comes next is in [Documentation/ANALYTICS-ROADMAP.md](Documentation/ANALYTICS-ROADMAP.md)

### 8. 🛰️ **C4 Live** (built 2026-11-06)
Near-realtime economy analytics for the **SAGE C4 test realm on z.ink**. This is the only module that reads
the live chain; every other module reads the static uber-export. It has two halves:

- **On the public site, the visitor's browser is the collector.** `C4Live/c4-collect.js` is the same
  `collector.mjs` bundled for the browser (`node C4Live/collect-src/build.mjs`, run before a release; it also
  refreshes `C4Live/prices.json`). The first visit reads z.ink behind a loading screen and saves to IndexedDB
  (`C4Live/c4-store.js`) only after a whole pass succeeds; later visits open from that copy, and Refresh reads
  again at most every 5 minutes. The browser cannot read mainnet (the public RPC returns 403 to browser
  origins), so reference prices are the shipped `prices.json`. Combat history and trends build up per browser.
  The chain code needs a secure context, so this works on HTTPS or localhost only. Localhost keeps reading
  `Data/c4-live/` unless `?chain=1` is added.
- **A chain update comes through on its own (2026-11-20).** Every read records the game's chain version: the
  chain's genesis hash and the SAGE program's last deploy slot. On open, on return to the tab and every 5 minutes
  the page makes that small check (3 calls). If the version changed it reads the chain without a click and starts
  history and events again from that read, so nothing of the old game is diffed against or shown as current. A
  saved copy older than 60 minutes is refreshed the same way. A read that decodes as nonsense (no star systems,
  or under 95 % of systems or fleets readable) is refused and the last good copy stays up. `DATA_VERSION` in
  `C4Live/app.js` discards every visitor's saved copy once when it is bumped: bump it together with a rebuilt
  `c4-collect.js` if a game update changes account layouts and the reader has to be updated.
- **Governance (2026-11-24).** Every read also takes the on-chain governance of the 36 governed systems (fees in force,
  voting power, the governance module and who funded it) into `latest.gov`: 15 extra calls, about 1 s, ~26 KB
  (`Tools/c4-live/governance.mjs`). Like names and prices it never fails a read: if it fails, the last good governance
  of the same chain version is kept with its own time and a note. Check: `node Test/c4-governance-check.js`.
  Only a module receipt with `consumed` 1 counts as funding (2026-12-07: it sums to each project's `funded` on 49/49 project-resources); a refunded one (`consumed` 2, 0 LP) is shown small as "refunded" beside the player's row, never in their units.
- **Collector** (`Tools/c4-live/`, Node, for local copies): reads every fleet, star system, asteroid being mined, claim stake
  and player owner through Aephia's [Atlas Kit](https://docs.atlaskit.dev/) (`@aephia/atlas-kit`
  0.8.0-next.18 from the registry since 2026-12-01, on `@staratlas/dev-sage` 0.57.0; pinned by lockfile, own folder,
  `npm ci --ignore-scripts`). It runs **once an hour**: `npm run collect`
  loops, or `install-schedule.ps1` registers a Windows task. It writes `Data/c4-live/` (git-ignored). The
  data contract, the safety rules (single atomic commit file, lock, partial-pass and suspect-discovery
  gates, corrupt-file abort) and what is measured versus derived are in
  [Tools/c4-live/README.md](Tools/c4-live/README.md).
- **Module** (`C4Live/`): a 3D galaxy map (three.js, bundled from `C4Live/scene-src/` into
  `C4Live/c4-scene.js` by `node C4Live/scene-src/build.mjs`) under a glass HUD, plus Mining, Resource, Combat,
  Fleets and Owners tabs.
  - **Gates** (2026-11-21, restyled 2026-11-22): a `Gates` map layer (on by default, in the Layers box) draws one thin
    line between every pair of systems whose starbase gates connect. The pairs come from the chain: the collector
    writes each system's `id` and the ids it connects to (`to`) into `latest.json`, and `M.gateLinks` in
    `scene-src/model.js` turns them into one row per pair. The line is a hairline (about 1 px) with a narrow glow at
    every zoom, dimmer over the whole galaxy, cut into dashes once you zoom in, with one short packet of light running
    along it (still under reduced motion); it fades out before it reaches either system. The first version was a
    soft cloud band, which veiled the map. The look is the `M.GATE` constants. A saved copy from before this change
    has no `id` / `to`, so it draws no lines until the next read.
  - **Resource, since 2026-12-07 (owner: bars, for consistency with the other tabs):** every system holding the
    chosen resource gets a green COLUMN, its height linear between the resource's poorest and richest system (floor
    15 %). No ring is drawn on the map (a foot ring shipped and was removed the same day: owner, "it overwhelms the
    map"); where the deposit sits is told by the callout line and the marks in the dock list. The paragraph below describes the 2026-11-13 ring-only design it replaced.
  - **Resource** (2026-11-13): pick a resource; every system holding it gets a flat green ring on the map (no
    column), bigger, brighter and thicker-stroked the larger the SUM of `rich` over its bodies that list it (world
    scale, sized like the Combat heat rings, linear between the resource's poorest and richest system; best body and
    body count in the callout). The rings draw with a MAX blend, so a dense cluster stays separate green outlines
    instead of adding up to white, and systems without the resource are dimmed while the rings stand. Needs `bodies.json`, loaded when
    the tab opens. One rule in two files (`scene-src/model.js` and `c4-ui-model.js` `resourceSystems`), recounted
    by hand in `Test/c4-live-check.js` [18] (`C4_ONLY=resource` runs it alone). Link: `?tab=resource&res=<name>`.
  - **Map**: fleets move along their real warp and subwarp legs on the wall clock, mining fleets beam to
    their asteroids, and combat plays as pulses with tracers between paired fleets.
  - **Verdict first**: every tab opens with a sentence computed from the data.
  - **Live counter**: between hourly reads, the mined counter projects each fleet's on-chain rate forward.
  - **Drill-down**: clicking anything opens its owner, asteroid or starbase drawer.
  - **Claim stake view** (2026-11-22): click a claim stake row in an owner's or a planet's drawer (or open
    `?stake=<address>`). The map flies to the stake's system and a view opens with the stake's real buildings as
    tiles on a Blender-rendered surface for that planet type (`Images/stake/ground/`, 8 grounds rendered by
    `Tools/c4-live/stake-scene/render_grounds.py` with the same camera and light as the building tiles in
    `Images/stake/`, packed by `pack_grounds.py`). Motion shows what each building kind does and stops for a stake
    that is not active or is under construction. Stats: fuel and how long it lasts at the stake's own burn, crew
    needed against crew slots, power made against used, slots, storage, rent balance in ATLAS, production and
    consumption per hour, inventory, the building list. A field the saved copy does not have shows a dash and one
    "not read yet" line, never a zero. Model: `M.buildStake` / `M.stakeLayout` in `c4-ui-model.js`.
  - **Analytics tab** (2026-11-22): charts drawn from the same read, in `C4Live/c4-analytics.js` (a self-contained
    module: `C4Analytics.build(latest, bodies)` is pure, `render(el, model, opts)` draws inline SVG styled only by
    classes). Sections: mining rate per ship (by flagship size, by fleet size, base stat against actual, top
    resources); council rank (players per rank, what each rank holds, and the level of all six skills the chain
    stores - pilot, data runner, mining, building, crafting, combat - per rank and over all ranked players; and,
    since 2026-11-28, **who picked which research node**: the collector keeps each player's unlocked node ids
    (`owners[].nodes`) and the game's research catalogue (`latest.research`: id, name, tree and minimum level per
    node), and the section draws "Most picked research nodes" (top 15) plus one window per tree - Council rank,
    Pilot, Data runner, Mining, Building, Crafting, Combat - a bar per catalogue node with the players holding it
    (`#` | `%`), nodes nobody holds included. A node that needs council rank and a career sits in the career's
    window (its tooltip names the rank); a node every player holds (the Starting Node) is left out and named in the
    caption; a read saved before this shows one "refresh the read" note. Probe: `Tools/c4-live/probe-research.mjs`).
    Since 2026-12-07 the read also keeps **research points**: `owners[].xp[k].sp` (points spent in each career),
    `owners[].rankSp` / `owners[].rankEarned` (council points spent / earned) and `latest.research.nodes[].c` (each
    node's point cost per tree, aligned with `t`); a value that is not a points count is left out (a cost becomes 0
    with a quality note), and a read without them still loads. On the 2026-12-07 read, spent <= level and spent = the
    picked nodes' costs held for all 233 players and 7 tracks. Check: `node Test/c4-collector-check.js --offline`, [research].
    **Every section starts collapsed** (2026-11-28); the top button reads "Expand all", a nav jump opens its section.
    Then governance (2026-11-24, from `latest.gov`: systems with governance,
    modules installed, systems where votes set the fees and voting power allocated; per faction, the systems, modules,
    voting-enabled systems and voting power allocated; a fees table of only the systems whose fees differ from the
    defaults or whose voters ask for something else, or one sentence with the default fees and the allowed range when
    none do; module progress per system, the module bill and a "Who put what where" table (player, system, each resource with its units, total); voting power issued, the share allocated and a "Who committed voting power where" table (player, system, voting power, crew). A copy of the data without `gov` shows one note. It
    reuses the council emblem until a governance one is rendered); claim stakes (planet type, tier, state, buildings, building kinds, power, storage,
    fuel left, production, stakes per owner); ships against claim stakes (per resource, per crew member, per
    faction, by ship model against stake tier, who runs what); emission, sinks and starbases (2026-11-23: units per
    day by resource from ships and stakes with the 30-day figure at that rate, the median and average producing
    player and the share of the five largest, what claim stakes consume per day beside the same resource's
    emission, the ATLAS sitting in rent balances, a plain list of the sinks the read cannot see - fleet fuel /
    food / ammunition, crafting, starbase upgrade contributions, research, warp lane tolls, rent as a rate, combat
    losses - and the number of systems at each starbase level, in total and per faction; a "day" is the rate in
    the read times 86,400, not a measured day); crafting (2026-11-23: the crafting jobs started from each
    recipe and the jobs that drew on each ingredient, from the lifetime counter every recipe account stores. A job
    is one run whatever quantity it made, so these are runs, not units, and the amount consumed is not known; the
    hover text gives only the least it can be. It is one chain read through `C4Collect.crafting()`
    (`readCrafting` in the collector), made when the tab is opened, on the public site and on localhost alike, and
    nothing is stored); combat (2026-12-02, after a player told the game team that ammunition use follows ship
    count and that bombers out-damage everything: ammunition use against damage over every configuration of the
    chain's ship table, roles compared at the same hull size at each hull's highest-damage configuration, what
    player fleets fly and how long their ammunition lasts, and destroyed fleets by role. Figures come from
    `C4Live/c4-balance-model.js` (`window.C4Balance`, pure; `node Test/c4-balance-check.js`), which reads the
    published ship table `Data/ship-config-combat-data.js` and `C4Live/ship-roles.json`
    (`RefreshData/ship-roles.mjs`), both loaded only when the section is first opened. Account state keeps no
    record of ammunition burned or damage dealt in a fight, and no attacker: "who was there" is fleets stamped in
    the same combat second. **Damage per second, measured on chain (2026-12-03, asked for after a player asked
    whether the section measures DPS):** the first card of the section is a sortable table of what fleets really
    did, not what ship stats say. Every `attackFleet` transaction logs `COMBAT_V2_FLEET_OUTCOME` with the damage
    each side dealt, hit, dodge, crit, block and kill; `node Tools/c4-live/combat-observed.mjs --max-sigs 400`
    reads those transactions for every player fleet that has fought (from the local `Data/c4-live/latest.json`),
    keeps them in the local cache `Data/c4-live/combat-attacks.json` and publishes
    `Data/c4-combat-observed-data.js` (committed; `--publish-only` rebuilds it from the cache with no network).
    Each run reads what is new and then further back; run it again until the totals line says "still capped 0".
    It is too heavy for a visitor's browser (tens of thousands of transactions), so the page only loads the
    published file, when the Combat section is first opened. One row per player fleet: attacks, hit rate, median
    damage per hit, average damage per attack (misses count as zero), median seconds between attacks (gaps of 5
    minutes or less), damage per second = damage per attack / seconds between attacks, and the same per ship.
    The sentence above the table compares bomber and fighter flag ships only at hull sizes both fly. Ships and
    flag ship are the fleet's at the last game read, not necessarily when it attacked; the caption counts the
    attacks left out (NPC, unknown or unscanned fleets) and the fleets with older attacks not read yet.
    `node Test/c4-combat-observed-check.js` (reader, fake chain) and the "observed" checks of
    `Test/c4-balance-check.js` and `Test/c4-analytics-check.js`); scanning (2026-12-02: the five scan patterns' policies, every region's loot table, the kit's
    odds per pattern and region with all research unlocked and no exhaustion, where scanning pays in ATLAS at bid
    with the share of the chance that has no price beside it, and the last scan of up to 300 player fleets, those
    whose owners have the most data runner experience: scans done, exhaustion, contacts waiting, receipts of
    recovered scans. One on-demand read through `C4Collect.scanning()` (`readScanning` in the collector) when the
    SECTION is first opened, about 80 calls plus one per fleet, nothing stored; it is refused when no policy or no
    loot table could be read. The chain keeps only each fleet's latest scan.
    `node Tools/c4-live/probe-scanning.mjs [fleets] --json <file>` runs the same read from Node)). Each section
    opens with a header band: a small 3D emblem (rendered in Blender by
    `Tools/c4-live/analytics-art/render_emblems.py`, packed to `Images/c4an/` by `pack_emblems.py`), the title and
    two or three headline numbers. Bars sit on a faint rail and wear a halo of their own colour; cards rise in and
    each chart wipes in from its axis (off when the visitor asks for reduced motion); the nav row marks the section
    being read. A section collapses to its header band and opens again by a click on the band or its chevron
    button ("Collapse all" / "Expand all" at the top does every section); a nav button always opens its section
    before scrolling to it. The choice lasts for the page visit. Opening the tab widens the right panel to
    the full page width inside the edge margins (2026-11-23; it was min(2200px, 90vw)) and gives up to five columns (three from 1100 px, four from 1900 px, five from 2700 px); the panel returns to its own size on any other tab, and the
    size button there keeps its separate, remembered wide setting (min(1000px, 62vw)). Charts that count things
    have a number / percent switch (one per card, one for all). A dot or a row opens a card with what it stands
    for: for a fleet its name, owner, ship models and counts, crew, what it mines and its yield. In the Buildings
    card (2026-11-23) every bar of both charts opens the stakes behind it: the five with the most of that kind (or
    five of the stakes with that building count), each line the owner, the system and tier, and the count; the
    owner is a button that opens that claim stake's view. Under each stake tier in the ship-model chart there is one
    row per exact number of extractors found (no extractor, 1, 2, 3, 4, ...; no "3 or more" bucket). Stake figures are
    the rates the chain stores for each stake; against ships only resources that ships also mine are counted, and
    the caption says what was left out. Captions say what is counted and from how many rows; they give no verdict.
  - **Median / Daily total switch** (2026-11-24): one pair in the bar above the Analytics sections. *Median* is the
    default; *Daily total* redraws the three median charts as totals - units per day by flagship size, the totals each
    council rank holds (mining as units per day), and ship models against stake tiers (rows re-ordered largest total
    first). Each daily row also prints its median as a daily figure (`92.2M med 536K, n=164`: per ship, per player or
    per stake). A day is the rate in the read times 86,400 seconds. The totals are
    summed once in `build()`; the choice lives in memory only (`C4Analytics.setStat/getStat`), nothing is stored.
    In the daily view the *Ship models against stake tiers* card carries a **Sort: total / Sort: median** pair
    (2026-11-25): *median* orders the rows largest median per ship or per stake first, bars still daily totals
    (`C4Analytics.setRateSort/getRateSort`).
    **By median, one line per tier and extractor count** (2026-12-01, owner rule): wherever the rows run by median
    (the Median view, and Daily total with *Sort: median*) the chart draws one line per ship model and one per
    stake tier and number of extractors ("tier 2, 4 extractors"), each placed by its OWN median. The tier's median
    over all its stakes is not drawn there; a tier whose stakes carry no building list keeps its single line, and
    stakes without a building list inside a split tier are counted in the caption. *Sort: total* keeps the tier row
    with its extractor rows indented under it, fewest extractors first.
    **Per unit / Per dollar** (2026-12-04, owner-approved): a second pair on the same card. *Per dollar* = units a day
    per USDC of origination price (`latest.ref.msrp`; a ship in any configuration priced as its hull, a tier and its
    extractor rows as "Claim Stake Tier N"): the row's median x 86,400 / price. Rows with no listed price are left out
    and counted in the caption; with no prices in the data the pair is absent. In Daily total the pair is disabled (a
    tier total per dollar has no meaning). In memory only (`C4Analytics.setRatePer/getRatePer`).

The chain keeps **no combat log and no mining history**; both are derived by diffing hourly reads.
- **Combat**: a combat stamp means a fleet *took part*; both sides share the second.
- **Losses**: a destroyed count is a lower bound.
- **Mining**: settled on-chain mining lags the live rate.
- **Owners**: shown by on-chain player name, or by profile address if they have none; names are not unique.

The page says all of this where the numbers appear.

Checks: `node Test/c4-live-check.js` (panel model against the real data, with mutants that must fail),
`node Test/c4-browser-collect-check.js` (a real browser reading the real chain as a visitor) and
`node Test/c4-scene-check.js` (scene API, interpolation, picking and GPU draw in headless Chromium).
Added 2026-11-22: `node Test/c4-stake-view-check.js` (stake model and the view in a headless browser),
`node Test/c4-analytics-check.js` (every chart figure re-derived by an independent loop, with mutants),
`node Test/c4-panel-check.js` (the Analytics tab, the panel sizes, the detail cards),
`node Test/c4-collector-check.js` (collector; `--offline` for the unit part) and
`node Test/c4-config-snapshot-check.js` (the config snapshot below).

**Faster scene check** (2026-12-13). `node Test/c4-scene-run.js` runs `c4-scene-check.js` as 18 shards (its own
`MAIN_PARTS` / `ONLY_*` / `*_PARTS` switches): the shards with no timing check in parallel (`--jobs`, default 4), then the
fps / ms-per-frame shards one at a time with nothing else running. It merges one verdict (a check name printed by several
shards counts once, from the least-loaded copy), lists every FAIL with its shard and the command to re-run that shard
(`--only <shard>`), and exits 1 on any FAIL, crash, timeout or shard without a summary line. About 11-13 minutes
instead of 15 (the slowest shard, #58, is about 7 minutes by itself). The serial `node Test/c4-scene-check.js` stays
the reference: use it for a release, and whenever the runner and the serial run disagree. `OLD_BUNDLE`, `C4_LATEST` and
the other environment switches pass through to every shard.

**Bandwidth** (2026-11-25, measured on the live page with the browser's own byte counts). A first visit downloaded
5.1 MB, of which 4.2 MB were chain reads; three changes cut that:
- **One read per account per pass.** The kit readers each fetched the game account on their own (3.5 MB, about
  815 KB compressed): three times in a pass and once more when Analytics opened. The collector's RPC now shares an
  identical `getAccountInfo` (`shareTransport` in `Tools/c4-live/collector.mjs`): one request, a copy of the answer for
  each caller. A pass starts with an empty share; the crafting read may reuse the pass's answer for 10 minutes.
  Measured on one real pass: the game account 4 reads -> 1, pass 20.9 -> 14.1 MB of response bodies, crafting read
  5.5 -> 2.1 MB.
- **Stamps are file hashes, and stamped files are cached for a month.** `_headers` (repo root, read by Cloudflare
  Pages) keeps `/C4Live/*.js` and `*.css` for 30 days and ship, emblem and stake pictures and the click sounds for
  7 days; the page itself and every `.json` keep the default (asked again on every load). That is only safe because
  every `?v=` stamp is now the first 10 hex of the file's sha256: run **`node Tools/c4-live/stamp.mjs`** last, after
  any build or edit of a C4 Live file (`--check` to only verify). The map script used a clock stamp, which made every
  visitor download its 190 KB again each half hour; it is stamped like the rest now. Trade-off: a replaced picture can
  take up to a week to reach a returning visitor.
- **No refresh in a hidden tab** was already in place (`autoUpdate` returns while `document.hidden` and runs when the
  tab is shown again).
Check: `node Test/c4-cache-check.js` (stamps equal the hashes, no unstamped script, the header rules cover only what
may be kept); the shared read is covered in `node Test/c4-collector-check.js` (section [share], with mutants).

**Accounts the bindings cannot decode are left out** (2026-11-25): a game update put 115 of 1,124 fleets into a fleet
state the game bindings (`@staratlas/dev-sage` 0.56.0) do not know, and changed 55 claim stakes the same way; the kit's
readers are all-or-nothing, so every read failed and the page showed only saved data (nothing at all for a first visit).
The collector now repeats such a read with each undecodable account left out (`discoverReadable`, `skipTransport` in
`Tools/c4-live/collector.mjs`; the chain is asked once, at most `MAX_UNREAD` accounts are skipped), records
`quality.unreadFleets` / `quality.unreadStakes`, and the page says how many are left out. Fleet, ship and stake counts
are that much lower while it lasts, and history keeps running, so the trends show a step down at that read. A fleet
that cannot be decoded is not logged as gone; its last saved entry is kept. The fleet read takes about 30 s longer
while many accounts are skipped. Remove nothing when new bindings arrive: with none undecodable the path does nothing.
Check: `node Test/c4-collector-check.js --offline`, section [unread].

**The kit alone again** (2026-12-01). From 2026-11-26 a stopgap (`compat.mjs`) rewrote two account forms the game
added on 2026-11-25 (a new mining state for fleets, a 24-byte block at the end of claim stakes) into forms the kit
knew. `@aephia/atlas-kit` 0.8.0-next.18 (`@staratlas/dev-sage` 0.57.0) reads both itself, so the step, its probe and
the vendored kit build are gone and every account is read by the kit. The new mining state comes back from the kit as
an ordinary mining fleet. The leave-out path above stays for any future form the kit does not know, in both shapes
that can take: an account the kit refuses, and (since 0.8.0-next.18, which no longer refuses a fleet in an unknown
state) a fleet the kit returns with state `unrecognized`. `leaveOutUnrecognized` in the collector takes such fleets
out before the decode-sanity check and handles them exactly like refused ones: counted in `quality.unreadFleets` (the
same page notice), saved entry kept, no `gone` event, and refused plus unrecognized together capped by `MAX_UNREAD`
(over it the pass fails and writes nothing). Without it, more than 5 % of fleets in a new state would refuse the
whole pass and fewer would be drawn at a stale place. Checks: `node Test/c4-collector-check.js --offline`, section
[unrecognized] (with mutants); and `node Test/c4-collector-check.js`, section [kit-live]: the installed kit reads
every fleet and claim stake on z.ink, refuses none, and every fleet is in a state the collector knows.

**Profitability against origination price** (2026-11-25): a sortable table in the Ships against claim stakes section.
One row per ship model (mining fleets made only of that model, per ship) and per claim stake tier (per stake): what it
earns in a day at the Galactic Marketplace's best bids, what it costs to run (a stake's own consumption; a mining fleet's
food and ammunition, from the fleet's stat row), the net, and the days of net output it takes to equal the origination
price (the USDC price the marketplace lists for the item's first sale), at bids and at asks. "never" = the net is not
above zero. **Net/day ÷ price** (2026-11-27) = net dollars a day at best bids / origination price, as a percentage: what
a day returns on the price paid, negative when it burns more than it earns; values under 1 % print with two significant
digits (real rows sit near 0.008 % a day). Every header orders the rows; press again for the other way. Not in the costs: a ship's fuel for travel and
hauling, crew, rent, repairs, a stake's buildings. Prices are MAINNET prices set against output on the z.ink test chain:
a reference, not a forecast. Data: `latest.ref.px` (resource -> [bid, ask] in ATLAS), `latest.ref.msrp` (item -> USDC),
`latest.ref.atlasUsd` (CoinGecko), all taken from the price book the local collector builds (`refPrices`,
`atlasUsdOf` in `Tools/c4-live/collector.mjs`). **The public page uses the price file shipped with the site**
(`C4Live/prices.json`, refreshed by `node C4Live/collect-src/build.mjs` after a local pass): pressing Refresh re-reads
the chain, not the marketplace, because the public mainnet endpoint refuses browser requests. The table states the
time of its prices.
**Built stakes and cap rows** (2026-12-04, owner-approved): a tier row counts BUILT stakes only (at least one
extractor, processor or farm in the building list); the caption counts the stakes with output left out as unbuilt, and
a copy of the data with no building list keeps the old rule and says so. Under each tier (in the opening order) a
**"Tier N at its extraction cap"** row = the built stakes with no processor whose stored output is within 3 % of the
tier's highest such stake, drawn only when at least 3 stakes are that close (`CAP_BAND`, `CAP_MIN` in
`c4-analytics.js`); the caption names the tiers without one. Any other column order sorts it as an ordinary row.

**Median | Daily total on the section banners** (2026-11-25): the pair in the bar above the Analytics sections is
repeated on the banner of the three sections that have a chart with a total (Mining rate per ship, Council rank, Ships
against claim stakes). It is one setting: a press on any of them switches all three charts.

**Research points** (added 2026-12-07): the owner drawer lists, under Careers (XP), one row per track (council rank, then the six careers) with level, points spent, points free and the number of picks; a track with points to spend is marked, and each row opens to the research nodes held in that track with their point cost (a node in two trees appears under both). Free = level - spent for a career and council points earned - spent for the council (measured on the chain 2026-12-07); a read without these fields shows "-" and says so. Check: `C4_ONLY=points node Test/c4-live-check.js`.

**Fleet view** (added 2026-11-25): the owner drawer has a **Fleet view** button next to "Fly to fleets". It opens
every fleet of that owner full screen, one card per fleet (flagship picture, state, ship models, hull / shield / cargo
bars, where it is), largest fleet first, with totals on top and a chip per state. A card opens that fleet's **hero
screen**: the flagship on a turntable (drag to rotate; a still picture where no turntable exists), gauges for hull,
shield, action points, cargo, fuel and ammunition, every stat the chain states for the whole fleet (combat, damage,
countermeasures, repair, movement, cargo and mining, scanning, crew and recovery), the cargo hold, and the same stat
sheet for one ship of each model in the fleet. "Fly to fleet" closes the view and flies the map right in on the fleet, close enough to see its ships (a fleet in flight gets a wider frame so it stays in view). Escape steps
back (hero screen, list, closed), the arrow keys step through the fleets. The stats are read from the fleet accounts
(`latest.statKeys`, `latest.shipDefs`, `fleets[].st`; see `Tools/c4-live/README.md`); a saved copy of the data from
before they were collected shows the cards and says to refresh for the stat sheets. A stat named `...Seconds` is shown
in seconds; every other value is printed as the chain gives it, with no unit added. Pictures come from
`Images/ships/manifest.json`. Files: `C4Live/c4-fleet-view.js` (model + HTML, pure and escaped; the open / close /
keyboard part), `C4Live/c4-fleet-view.css`. Check: `node Test/c4-fleet-view-check.js` (model and HTML with mutants,
the real local read against the collector's own owner roll-up, the page wiring).

**Inventory** (added 2026-11-27): the owner drawer has an **Inventory** button under the stats ("My inventory" on a
profile that is yours). It opens everything that owner holds in the latest read, full screen, in four sections.
**Hangar**: one card per hull with its picture, how many, its size class and every configuration with its count.
**Cargo**: one slot per item with its icon and amount, summed over fleet holds, the fuel and ammunition tanks of every
fleet, and what is stored on claim stakes (a dot marks an item with stock on a stake; the tooltip gives the split);
chips filter by category (raw materials, processed, components, advanced, items). **Crew**: crew on fleets and on
claim stakes, and how many of the fleet crew are rented. **Claim stakes**: the buildings of all stakes by kind, then a
card per stake (tier, system, state, crew, power, fuel, storage used, each building with its count, what it produces
and stores) with a button that opens the stake view. Every number is a sum of rows of the read; nothing is estimated.
An item's category is not in the read: it comes from the hub catalog (`Data/resources-data.js`), fetched the first
time an inventory is opened; until it is in, the items show in one group with no category. Hull names come from the
ship art manifest; without it each configuration is its own card. Pictures: `Images/ships/`, `Images/icons/` (through
`Utils/ResourceIcons.js`) and `Images/stake/`. Escape closes the view. Files: `C4Live/c4-inventory.js` (model + HTML,
pure and escaped; the open / close / keyboard part), `C4Live/c4-inventory.css`. Check:
`node Test/c4-inventory-check.js` (a fixture counted by hand, the real local read recounted for every owner, escaping,
the page wiring, mutants).

**Territory on the map** (changed 2026-11-23): the territory layer is a soft glow spread by every faction-owned
starbase (`territoryField` in `C4Live/scene-src/model.js`). A region in which no faction holds a starbase is neutral
ground: its starbases push the glow back, so the border runs midway between the nearest owned and neutral starbase
and the region reads as unowned instead of taking its neighbour's colour (Ledgerlight's region read as Ustur before).
As soon as a faction takes a starbase in the region it stops pushing. Empty space further than 3.5 map units from
neutral ground is untouched. Check: `node Test/c4-territory-check.mjs` (hand-built map, the live read when present,
and source mutants that must fail). Rebuild the map bundle after a change: `node C4Live/scene-src/build.mjs`.

**On-chain config snapshot** (local tool, 2026-11-22): `npm run config-snapshot` in `Tools/c4-live` reads the game's
configuration as the chain holds it (claim stake buildings and definitions, recipes, ship configurations, cargo,
research catalog, combat, factions, territory regions and more: 17 tables today) into `Data/c4-live/config/`
(git-ignored) and logs what changed since the previous snapshot in `changes.jsonl`. It is not part of the hourly
pass or the public page. Details: `Tools/c4-live/CONFIG-SNAPSHOT.md`.

### 9. 🧑‍🚀 **Crew Explorer** (built 2026-11-10)

A visitor's own Star Atlas crew, analysed. They enter a **wallet**, a **SAGE player profile**, or both; the page
reads every crew card held there from the public Star Atlas crew feed, in their browser, with no key and no server.

- **Where crew lives.** Crew still in the wallet is listed under the wallet. Crew deposited into SAGE is held by the
  profile's `SagePlayerProfile` account; its address is computed in the browser (`crew-model.js`
  `sagePlayerProfileAddress`, no network call) and the feed is asked for that address. A wallet's profiles are not
  looked up: that needs a Solana RPC, and none of five public ones answered it from a browser without a key.
- **Loading.** 100 cards a call until an empty page, behind a loading screen with a live count. It stops by itself
  at 5 minutes or 40,000 cards and can be stopped early; either way the cards already read are shown and the roster
  is marked partial. One address failing never discards the other's cards. A request that never answers is
  cancelled at the limit, and Stop ends a request or a back-off wait at once. When nothing comes back the page says
  what happened (stopped, could not load, or no crew found) and never calls a failure "no crew". A real roster of about 2,600
  cards took 12 to 19 seconds over four runs (measured 2026-11-10).
- **Saved on the device.** The roster goes to IndexedDB (`crew-store.js`) only when at least one card came back,
  and part of a load (stopped, failed or timed out) never replaces a complete saved roster: it is shown, marked not
  saved, and the complete one returns on the next visit. A roster read back from the device is re-checked field by
  field like outside data (`cleanRecord`). Reload reads again; Forget deletes it. The typed addresses are sent only
  to the crew feed.
- **Tabs.** *Overview* (the roster in sentences chosen by rule, counts by rarity, faction, species, university,
  body and age, and a table comparing any two of them), *Aptitudes* (crew at minor / major / anomaly XP rate per
  aptitude, the perks each unlocks, and the best crew for the picked aptitudes), *Personality* (the five traits as
  distributions and as averages by group), *Roster* (sortable cards, a sheet per crew member; clicking the portrait
  in a sheet shows it full size, and a click or Escape closes it). The filters apply to
  every tab; several picked aptitudes mean "has all of them". Clicking a number in the compare table picks exactly
  the crew that cell counted, by card number, on top of the filters in force.
- **Files** (`CrewExplorer/`): `crew-model.js` (every number, no DOM), `crew-fetch.js` (the feed walk),
  `crew-store.js`, `app.js`, `crew.css`. Art (`Images/crew/`: six rarity frames and the bay backdrop) is rendered
  with Blender by `Tools/crew/`. Portraits load from the Star Atlas CDN and are never stored.
- **Trust boundary.** Crew names are outside text: everything is escaped, the portrait address is rebuilt from the
  card number, and the page's content policy allows only the crew feed and the portrait host. Names from the feed
  are never used as keys into plain objects (`constructor` is a legal aptitude name to send): rates and aptitudes
  are matched against the known lists.

How the feed behaves, measured: [Documentation/CREW-DATA-HOW-TO.md](Documentation/CREW-DATA-HOW-TO.md).
Checks: `node Test/crew-explorer-check.js` (model against brute-force counts and Python-derived address vectors,
the feed walk against a scripted fake feed; every rule also runs against broken copies of the source, and a broken
copy only counts as caught when the rule reports a problem, not when it merely crashes).

### Interface sounds (C4 Live and Crew Explorer, added 2026-11-10)

Five short sounds, `SFX/ui/{tap,tab,open,close,done}.wav` (about 170 KB together), played by `SFX/ui-sfx.js`. A page opts
in with one script tag that names which elements sound (`data-tap`, `data-tab`, `data-open-class`,
`data-open-unhide`), so neither page's own code decides when to play; the Crew Explorer adds one call, the chime
when a whole roster arrives. This is separate from the older `SFX/sounds.js` the other explorers use.

- **Kept quiet by rule.** Nothing plays on hover or on page load. Everything a click causes collapses to one sound
  (a card that opens a sheet is one "open", not a tap and an open). Sounds are at least 70 ms apart. A speaker
  button in the top bar turns them off, and the choice is remembered on the device for both pages.
- **Where they come from.** `Tools/sfx/build_ui_sfx.py` asks the ElevenLabs Sound Effects API for takes (key from
  the `ELEVENLABS_API_KEY` user environment variable, never in the repo), then picks and shapes them offline: a
  take is judged on what would ship, dropped when it is silent or its spectral centroid is above 2.6 kHz (shrill),
  cut to a maximum length, band-limited, and levelled to the same A-weighted loudness. `SFX/ui/report.json` records
  every take's numbers and which one was picked. The script also synthesises a fallback take of each sound.
- **Nobody heard them while building.** They were chosen from measurements; the mix lives in one line (`GAIN` in
  `SFX/ui-sfx.js`). Regenerate with `generate <scratch>` then `build <scratch>`.
- **Click set (2026-11-21, C4 Live).** The owner found the tonal set annoying on C4 Live, where every panel played
  a sweep. `data-set="click"` on the script tag swaps in `SFX/ui/click/` (same five names, about 24 KB): dry knocks
  of 22 to 120 ms with nothing that sweeps, chimes or rings, synthesised by `python -I Tools/sfx/build_ui_sfx.py
  clicks` (no service; it refuses to write a file longer than 0.13 s or one that rings past 30 ms). The Crew
  Explorer still plays the tonal set. Also unheard while building: tune pitch and decay in `CLICKS` in the script,
  loudness in `GAIN`.

---

## 🔬 Analytics Features

### Cross-Explorer Analytics Engine

All analytics are powered by the **CrossExplorerAnalytics** engine, combining data from:
- 3,901 planets
- every recipe in the export
- 93 resource types
- 1,625 buildings
- 67 ships with configurations

### Available Analytics:

1. **Resource Flow Analysis** (Resources Explorer)
   - Critical resource identification
   - Supply bottleneck detection
   - Usage pattern analysis

2. **Manufacturing Optimization** (Planet Explorer)
   - Self-sufficiency scoring
   - Specialized manufacturing hubs
   - Capability distribution

3. **Territory Control** (Planet Explorer)
   - Strategic system valuation
   - Faction dominance analysis
   - Territory quality metrics

4. **Stake planning** (ClaimStake Explorer)
   - Which tier to buy: what one tier-N stake runs once its hubs are up
   - Deposit atlas: where every raw sits, and which are fleet-mined only
   - Where to stake for a recipe: planets ranked by raw coverage, handed to the Stake Builder

5. **Fleet Resource Footprint** (Ship Explorer)
   - Construction costs per configuration
   - Component breakdown and sourcing
   - Modified stats analysis

6. **Cross-module planning** (Command Deck)
   - Research path and bill for any recipe, building, hull or tier
   - Empire coverage: stakes and fleets against a production plan's bill
   - Ships versus stakes by output and by price

---

## 🛠️ Data Pipeline

### RefreshData System v2.1

Enterprise-grade data validation and processing pipeline that transforms raw JSON files into validated, optimized data files.

**Features:**
- ✅ JSON Schema validation with Ajv
- ✅ Change detection with SHA-256 hashing
- ✅ Breaking change alerts
- ✅ Multi-part file processing
- ✅ Comprehensive validation reports
- ✅ Processes ALL 11 data sources

**Usage:**
```bash
# 1. Split a SAGE uber-export into the per-dataset sources under JSON/
#    (refuses to write if the component tree does not cover every ship configuration)
node RefreshData/split-uber-export.js "<path to>\uber-export-latest.json"

# 2. Validate and regenerate Data/*.js
npm run refresh
# or
cd RefreshData && node refresh-data.js

# 3. (optional) PDF report of the dataset and what changed since the previous import
python RefreshData/data-report.py      # -> Documentation/DATA-REPORT-<date>.pdf (needs Chrome or Edge)
```

The refresh's "breaking changes" alert compares element `[0]` of each list, so a re-ordered
export reads as removed fields; check the field set across all entries before treating it as real.

**Legacy system codes.** The 2026-09-11 export renamed every system and planet to a lore name
(`004-MUD-KING-01` -> `Verzan`, `...-P1` -> `Romaria`) and every region likewise (`R-MUD-004`).
System keys and region ids are stable, so `RefreshData/legacy-system-codes.js` rebuilds the codes
from the last code-named snapshot (git `27137dd^:JSON/planets.json` by default) into
`JSON/system-codes.json` and `Data/system-codes-data.js`; Planet Explorer attaches them at load
(`system.code`, `system.regionCode`, `planet.code`) and uses them for grouping, search and analytics
regions. It is a frozen reference, not part of `npm run refresh`: re-run it only if the snapshot
changes, and it refuses to write when any current system or region would be left without a code.
The export also carries sections nothing here consumes yet (`missions`, `cargoTypes`, the scan patterns,
`globalCombatConfig`, ...); the split script lists them at the end of its run.

**Research data (Command Deck, 2026-10-04).** The split writes `JSON/research.json`, a projection of three export
sections: `researchNodes` (nodes, connections, track names) as exported, `researchGateMap` reduced to its AND-sets
(`{id: [research tags]}` for recipes, stake buildings, stake tiers and hab tiers), `levelThresholds` as
`{track: [xp per level]}`, plus the cargo names of the token ids node costs use. Nothing in it is computed.
`npm run refresh` turns it into `Data/research-data.js` (`window.researchData`). On 2026-10-04 that one bundle was
generated on its own from the 2026-09-11 export (the other ten bundles were left untouched: a re-split of the same
export reproduces every existing `JSON/` file byte for byte), so `REFRESH-REPORT.json` lists it from the next full
refresh on.

**Combat data (Command Deck Loadouts, 2026-10-05).** The split also writes `JSON/combat.json`: `globalCombatConfig`'s
`fleet_points` (points per class, combat and capacity) and `combat` scalars, `shipConfigurations.allShips` (the flat
74-key stat row per hull the configuration calculator modifies and the combat formula reads), `combatFormula` (the
simulator's JavaScript, 80 KB, run headless by the Loadouts tab) and `combatSimulatorConsumables`. `npm run refresh`
turns it into `Data/combat-data.js` (`window.combatData`). Generated the same way: the other bundles differ from the
committed ones only by their timestamp header and were left untouched.

The split also writes `JSON/stat-descriptions.json` (Ship Explorer's stat tooltips) from
`shipConfigurations.statDescriptions`. Ship Explorer loads it directly, no `npm run refresh` needed.
A malformed section keeps the previous file and warns instead of failing the import. To regenerate
only that file, or pull it from the live SAGE Editor Suite (same 78 descriptions as of 2026-09-13):

```bash
node RefreshData/stat-descriptions.js "<path to>\uber-export-latest.json"
node RefreshData/stat-descriptions.js --ses
```

**Output:**
- Validated data files in `Data/` directory
- Validation report: `Data/REFRESH-REPORT.json`
- Exit code 1 on failures (CI/CD ready)

**See:** [RefreshData/IMPLEMENTATION-SUMMARY.md](RefreshData/IMPLEMENTATION-SUMMARY.md)

---

### Claim-stake processors across the hub (added 2026-12-06)

A processor on a claim stake turns inputs into a crafted good every second. The chain decides where one may stand:
of the 158 processor families, 86 need one named resource on the planet and 72 need none, so they stand on any
planet and are fed by hauling the inputs in. Four places in the hub use this.

- **Data** - `node RefreshData/stake-processors.mjs` reads the local chain tables in `Data/c4-live/config/`
  (`claim_stake_buildings`, `recipes`, `cargo`) and writes `Data/stake-processors-data.js` (`window.stakeProcessors`):
  one row per family with its output, the resource it needs (or none), rate, crew, power, slots and inputs at each
  tier, and every starbase recipe that makes the same cargo. `--check` compares without writing. It refuses a bad
  table (a missing tier, a zero rate, two resource tags) and keeps the old file.
  Check: `node Test/stake-processors-data-check.js`.
- **Recipe Explorer and Resources Explorer** - an item a processor makes shows an "On a claim stake" block: inputs per
  unit beside the fastest starbase recipe, units per hour and crew at each processor tier, and where it stands. A raw
  lists the processors that need it. Without the data file both pages render as before. In the Recipe Explorer's
  finder every row has two buttons (2026-12-07): `›` opens the recipe's details, `+` adds it to the plan, and a
  green "claim stake" mark shows on an item a processor makes.
  Check: `node Test/recipe-stake-processors-check.js` (`--neg` runs its sabotage cases).
- **Stake Builder** - "Fill processing line": pick an output the planet allows and it places the processing hub, the
  processors and the power plants and crew quarters they need, by the rule most units per hour per crew, then fewest
  crew, then fewest slots. It replaces what is on the pad and says how many buildings it replaced. The readout gives
  units per hour, each input per hour, and how long one full store of inputs lasts with nothing else stored.
  Check: `node Test/stake-builder-line-check.js` (`--mutants`).
- **Command Deck, Empire tab** - processors are offered by the chain's rule. A placed processor runs at full supply:
  it takes what the stake makes first and the rest is hauled in, shown as "hauled in, modelled at full supply" and
  added to the plan's bill. A plan goal that a stake makes stops the bill there. Check: section P of
  `node Test/command-deck-check.js`.

Rules these pages share:

- Faction tags still gate where a building may stand (owner decision 2026-12-04). A building tagged with several
  factions stands on a planet of any of them.
- **Gold and Resonium are cargos of their own on chain.** The export files the Conductive Alloy Processor's output
  under the item Conductive Alloy and the Resonium processors' under Lunar Resonator; on chain those processors make
  Gold (cargo 1104) and Resonium (1222), which no starbase recipe makes, while Conductive Alloy (12824) and Lunar
  Resonator (12825) are crafted at a starbase. The pages name the chain cargo and never count it as the hub item.
- Every rate is modelled at full supply: it assumes the inputs never run out and says so on the page.

The Command Deck places buildings of the stake's tier and lower since 2026-12-07 (the chain's rule; a stake is never
upgraded). (Its stake tick is a fixed one second since 2026-12-07.)

## 📁 Project Structure

```
OperationsHub/
├── index.html                          # Home page
├── START-SERVER.bat                    # Quick server start
│
├── PlanetExplorer/                     # Planet & territory analysis
├── RecipeExplorer/                     # Recipe & production chains
├── ResourcesExplorer/                  # Resource analysis & flow
├── ClaimStakeExplorer/                 # Building & facility planning
├── HubExplorer/                        # Crafting Hab Explorer
├── ShipExplorer/                       # Ship comparison & fleet
├── CommandDeck/                        # Research tree, empire planner, ships vs stakes (joins the others)
├── C4Live/                             # Live z.ink C4 analytics: 3D galaxy (scene-src -> c4-scene.js) + panels
├── CrewExplorer/                       # A visitor's own crew from the public crew feed: analytics + roster
├── Tools/c4-live/                      # Hourly z.ink collector (atlas-kit) -> Data/c4-live/ (git-ignored)
│
├── Utils/
│   ├── CrossExplorerAnalytics.js      # Analytics engine
│   └── DataLoader.js                  # Data loading system
│
├── Data/                               # Processed data files
│   ├── recipes-data.js                 # every recipe (about 5 MB)
│   ├── buildings-data.js               # 1,625 buildings (2.1 MB)
│   ├── planet-data.js                  # 3,901 planets (4.3 MB)
│   ├── resources-data.js               # 93 resources (864 KB)
│   ├── ships-data.js + .json           # 67 ships (12 MB each)
│   ├── crafting-hab-data.js            # Hub buildings
│   ├── ship-formulas-data.js           # Ship formulas (5.6 MB)
│   ├── ship-components-data.js         # Ship components (8.2 MB)
│   ├── resource-tier-data.js           # Resource tier analysis
│   ├── system-codes-data.js            # Legacy SAGE system/region codes (see Data Pipeline)
│   ├── research-data.js                # Research nodes, gate AND-sets, level thresholds (680 KB)
│   └── REFRESH-REPORT.json             # Validation report
│
├── JSON/                               # Raw JSON source files
├── RefreshData/                        # Data processing pipeline
│   ├── split-uber-export.js            # uber-export -> JSON/ sources (run first)
│   ├── stat-descriptions.js            # -> JSON/stat-descriptions.json (called by the split)
│   ├── legacy-system-codes.js          # -> JSON/system-codes.json + Data/system-codes-data.js
│   ├── refresh-data.js                 # Enhanced v2.1
│   ├── validation.js                   # Schema validator
│   ├── change-detection.js             # Change tracker
│   ├── reporting.js                    # Report generator
│   └── schemas/                        # 9 JSON schemas
│
├── Documentation/                      # User guides and docs
│   ├── USER-GUIDE.md                  # Complete user guide
│   ├── ANALYTICS-OVERVIEW.md          # Analytics architecture
│   ├── IMPLEMENTATION-STATUS.md       # Feature status
│   └── Archive/                       # Archived documentation
│
└── Test/                               # Test suite (216 tests)
```

---

## 💡 Key Features

### Where to stake for a recipe
The ClaimStake Explorer's Analytics tab answers "where do I put a stake to feed this item": pick an output, the
recipe tree is expanded to raw deposits (one recipe per output name, the live `v1` one preferred), and every
stakeable planet is ranked by how many of those raws it carries, with richness as the tiebreak. Full coverage means
one stake feeds the whole tree; raws with no extractor family (Tritium Ore, Garnet Crystals, Aluminum Ore, Zinc Ore,
Osmium Ore, Manganese Ore) must come from fleet mining and are flagged. "Plan a stake here" opens the Stake Builder on
that planet.

## 🧪 Testing

Comprehensive test suite with **216 tests** across 35 suites:

```bash
# Run all tests
npm test

# Run specific test file
node Test/test-recipes.js

# Command Deck model against independently derived figures (175 checks; --sabotage must fail)
node Test/command-deck-check.js

# Command Deck: the stake tick is a fixed 1 s (no control, a saved tick changes nothing, per hour = per second x 3,600)
node Test/command-deck-tick-check.js

# Crew Explorer model and feed walk (no network; every rule also has mutants that must fail)
node Test/crew-explorer-check.js

# The shared profile and the planner's "count what I hold" maths
node Test/hub-profile-check.js
```

**Coverage:**
- Data loading and validation
- Analytics calculations
- Cross-explorer integration
- Component formula application
- Resource flow analysis

---

## 🎯 Common Use Cases

### 1. Finding Manufacturing Hubs
1. Go to **Planet Explorer** → Manufacturing tab
2. Sort by self-sufficiency score
3. Click "View All Locations" for specific industries

### 2. Planning Claim Stake Construction
1. Go to **ClaimStake Explorer** → Construction tab
2. Select planet and tier
3. Add buildings while monitoring slot/power limits
4. Export plan as JSON

### 3. Optimizing Recipe Production
1. Go to **ClaimStake Explorer** → Recipe Optimizer tab
2. Search for recipe
3. Review top regions and resource availability
4. Identify single-planet vs multi-planet requirements

### 4. Comparing Ship Configurations
1. Go to **Ship Explorer** → Explorer tab
2. Add ships and select configurations
3. Compare modified stats side-by-side
4. Switch to Analytics for efficiency rankings

### 5. Analyzing Resource Supply Chains
1. Go to **Resources Explorer** → Resource Flow tab
2. Review critical resources and bottlenecks
3. Check supply chain depth
4. Plan manufacturing around availability

---

## 🔧 Technical Details

### Browser Requirements
- Modern browser (Chrome, Edge, Firefox recommended)
- JavaScript enabled
- Local storage enabled
- Canvas support (for 3D viewer)

### Data Sources
- Star Atlas game data: the SAGE uber-export (2026-11-29; `Data/REFRESH-REPORT.json` records the last refresh) - recipes, buildings, planets with lore names, ship components
- Legacy SAGE system codes (`004-MUD-KING-01`) recovered from the May 2026 export, keyed by system key
- Manually curated component formulas
- Community-validated recipes

### Performance
- Lazy-loaded analytics (1-3 seconds initial load)
- Cached data for instant subsequent loads
- Pagination for large datasets (50 per page)
- Optimized rendering for 3,000+ items

---

## 🐛 Troubleshooting

### Data Not Loading
1. Check browser console (F12) for errors
2. Verify JSON files exist in `/Data/` folder
3. Hard refresh (Ctrl+Shift+R)
4. Check server is running on port 8000

### Analytics Not Showing
1. First load takes 1-3 seconds (loading indicator shown)
2. Check console for errors
3. Verify `CrossExplorerAnalytics.js` is loaded
4. Try switching tabs to force reload

### Ship Modified Stats Not Working
1. Wait for component data to load (few seconds)
2. Check console for calculator errors
3. Try switching configurations

---

## 📚 Documentation

- **[USER-GUIDE.md](Documentation/USER-GUIDE.md)** - Complete user guide ⭐ START HERE
- **[ANALYTICS-OVERVIEW.md](Documentation/ANALYTICS-OVERVIEW.md)** - Analytics architecture
- **[IMPLEMENTATION-STATUS.md](Documentation/IMPLEMENTATION-STATUS.md)** - Feature status
- **[ANALYTICS-ROADMAP.md](Documentation/ANALYTICS-ROADMAP.md)** - Cross-module analytics: what is built (Command Deck) and the seven that are next
- **[RefreshData/IMPLEMENTATION-SUMMARY.md](RefreshData/IMPLEMENTATION-SUMMARY.md)** - Data pipeline details

---

## 🎓 Key Concepts

### Tiers (T1-T5)
- **T1:** Very Common - Basic resources, low value
- **T2:** Common - Intermediate resources
- **T3:** Uncommon - Valuable resources
- **T4:** Very Rare - High-value resources
- **T5:** Rarest - Premium resources, highest value

### Factions
- **MUD:** Brown/Orange faction
- **ONI:** Royal Blue faction
- **USTUR:** Dark Violet faction

### Self-Sufficiency Score
Percentage of recipes a planet can manufacture locally based on available resources. Higher score = less import dependency.

### Territory Value
Strategic score combining:
- Unique resources × 10
- Manufacturable recipes × 5
- Rare resources (T4-T5) × 20
- Average richness × 5

---

## 🤝 Contributing

Contributions are welcome! Please:
1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests if applicable
5. Submit a pull request

---

## 📄 License

MIT License - see [LICENSE](LICENSE) file for details

---

## 🙏 Acknowledgments

- **Star Atlas** team for the game data
- **Aephia Industries** community for feedback and testing
- **Three.js** for 3D visualization
- **Ajv** for JSON schema validation

---

## 📊 Statistics

- **Modules:** 7 (six explorers and the Command Deck)
- **Analytics Features:** 6 major systems
- **Test Coverage:** 216 tests across 35 suites
- **Data Points:** 4,261 total (planets, recipes, resources, buildings, ships)
- **Processing Pipeline:** 11 validated data sources
- **Code Quality:** Schema-validated, change-detected, CI/CD ready

---

**Last Updated:** November 29, 2026 (data from the 2026-11-29 SAGE uber-export)
**Version:** 2.1
**Status:** Production Ready 🚀

---

🎯 **Ready to explore the Star Atlas economy!** 🌌
