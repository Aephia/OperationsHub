#!/usr/bin/env node
// stake-chain-parity-check.js - claim stake buildings: the hub's export-derived data and rules against the ON-CHAIN table.
// Owner rule 2026-11-29: "the on chain is always right ... use it to test our json dependant code".
//
// Source of truth: Data/c4-live/config/claim_stake_buildings.json (Tools/c4-live/config-snapshot.mjs; local, not in the
// repo). Without it this check cannot run: it says so and exits 3 (not 0 - a skipped parity check is not a pass).
//
// HARD checks (exit 1 on any FAIL):
//   - every export building is on chain, and the export's runtime tags (c4_runtime.required_tags) are the chain's
//   - the hubs each page says a building needs (CommandDeck hubsNeeded, ClaimStakeExplorer hubsNeeded) are the hubs
//     the chain's tags name; the stake kind each page reads (standard / cultivation) is the chain's
//   - crew, crew slots and build time are the chain's
// KNOWN GAPS (printed as GAP, pinned by count): fields where the export the hub still reads is NOT what the chain
// holds. A gap line passes only while its count is exactly the pinned one, so a gap that grows, shrinks or closes
// fails the run and has to be looked at. They are the work list for moving the hub's building data onto the chain.
// Since 2026-12-04 the Stake Builder no longer SHOWS these export values: it overlays every building with the chain's
// figures from Data/stake-chain-data.js (Test/stake-builder-chain-rules-check.js proves it); the gaps still describe the
// export, which the other pages read.
//
//   node Test/stake-chain-parity-check.js < /dev/null
//   node Test/stake-chain-parity-check.js --descriptive     NEGATIVE: hub needs read from the export's descriptive tags
//                                                          (the rule before 2026-11-29); must FAIL
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const chainPath = path.join(ROOT, 'Data/c4-live/config/claim_stake_buildings.json');
if (!fs.existsSync(chainPath)) { console.log('CANNOT RUN: no on-chain table at ' + chainPath + ' (node Tools/c4-live/config-snapshot.mjs). Not a pass.'); process.exit(3); }
const DESCRIPTIVE = process.argv.includes('--descriptive');
global.window = global;
const load = f => require(path.join(ROOT, f));
const CH = JSON.parse(fs.readFileSync(chainPath, 'utf8'));
const B = load('Data/buildings-data.js').buildings;
load('ResourcesExplorer/resource-model.js'); load('RecipeExplorer/recipe-model.js'); load('HubExplorer/hub-model.js'); load('CommandDeck/deck-model.js');
const D = window.CommandDeck;

let pass = 0, fail = 0;
const check = (label, ok, got) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (got === undefined || (ok && got === '') ? '' : ': ' + (typeof got === 'string' ? got : JSON.stringify(got)))); };
const gap = (label, n, pinned, sample) => { const ok = n === pinned; if (ok) pass++; else fail++; console.log((ok ? 'GAP   ' : 'FAIL  ') + label + ': ' + n + ' of ' + B.length + ' differ' + (ok ? '' : ' (pinned ' + pinned + ': the gap moved, look at it)') + (sample ? '   e.g. ' + sample : '')); };
const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const num = v => (v && typeof v === 'object' ? Number(v.value) : Number(v));
const by = new Map(CH.rows.map(r => [norm(r.name), r]));
const rowOf = b => by.get(norm(b.name + ' Tier ' + b.tier)) || by.get(norm(b.name));
console.log('on-chain table read ' + new Date(CH.readAt * 1000).toISOString() + ', ' + CH.rows.length + ' rows; hub buildings ' + B.length);

// ---- every building is on chain, once
// The join is by name + tier (the chain has no slug). 35 Storage Modules share five names on chain (one row per planet
// type, "Storage Module Tier N", all with the same tags), so for them the name picks one of seven rows: good enough for
// tags, hubs and kind, NOT for a per-planet-type field. They are left out of the field gaps below and counted here.
const nameCount = {}; CH.rows.forEach(r => { nameCount[norm(r.name)] = (nameCount[norm(r.name)] || 0) + 1; });
const ambiguous = b => { const r = rowOf(b); return !!r && nameCount[norm(r.name)] > 1; };
const unmatched = B.filter(b => !rowOf(b)).map(b => b.id), seen = new Set(B.map(b => rowOf(b)).filter(Boolean));
const notReached = CH.rows.filter(r => !seen.has(r)), amb = B.filter(ambiguous);
check('every hub building has an on-chain row; the only rows not reached one to one are the 35 same-named Storage Modules', !unmatched.length && B.length === CH.rows.length && amb.length === 35 && amb.every(b => /storage-module-t\d$/.test(b.id)) && notReached.every(r => /^Storage Module Tier \d$/.test(r.name)) && notReached.length === 30, { unmatched: unmatched.slice(0, 5), ambiguous: amb.length, notReached: notReached.length });
const sameTags = Object.keys(nameCount).filter(k => nameCount[k] > 1).every(k => new Set(CH.rows.filter(r => norm(r.name) === k).map(r => JSON.stringify([r.requiredTagIds, r.providedTagIds]))).size === 1);
check('  and those same-named rows carry identical tags, so the name join is safe for tags, hubs and kind', sameTags);
const pairs = B.map(b => [b, rowOf(b)]).filter(p => p[1]);
const fieldPairs = pairs.filter(([b]) => !ambiguous(b));

// ---- the export's runtime tags ARE the chain's
const sorted = a => [...(a || [])].sort((x, y) => x - y).join(',');
const tagBad = pairs.filter(([b, r]) => !b.c4_runtime || sorted(b.c4_runtime.required_tags) !== sorted(r.requiredTagIds));
check('required tags: the export\'s runtime tags equal the chain\'s for every building', !tagBad.length, tagBad.slice(0, 4).map(([b, r]) => b.id + ' export[' + sorted((b.c4_runtime || {}).required_tags) + '] chain[' + sorted(r.requiredTagIds) + ']'));
// provided tags: equal once the chain's two extra ids (40001, 40002 - not in the export's tag list) are set aside
const addBad = pairs.filter(([b, r]) => sorted((b.c4_runtime || {}).added_tags) !== sorted((r.providedTagIds || []).filter(t => t < 40000)));
check('provided tags: the export\'s equal the chain\'s (ids 40001 / 40002, which only the chain has, set aside)', !addBad.length, addBad.slice(0, 4).map(([b, r]) => b.id + ' export[' + sorted((b.c4_runtime || {}).added_tags) + '] chain[' + sorted(r.providedTagIds) + ']'));
const extraTag = pairs.filter(([b, r]) => (r.providedTagIds || []).some(t => t >= 40000));

// ---- hubs: what the chain's tags name (derived here from the chain row alone) against what each page computes
const BLOCK = id => (id >= 20 && id <= 24 ? 'extraction' : id >= 30 && id <= 34 ? 'processing' : id >= 40 && id <= 44 ? 'farm' : id >= 50 && id <= 54 ? 'storage' : null);
const chainHubs = r => [...new Set((r.requiredTagIds || []).map(BLOCK).filter(Boolean))].sort().join('+') || 'none';
const strip = b => (DESCRIPTIVE ? Object.assign({}, b, { c4_runtime: undefined }) : b);
const deckBad = pairs.filter(([b, r]) => D.hubsNeeded(strip(b)).map(h => h.replace('-hub', '')).sort().join('+') !== (chainHubs(r) === 'none' ? '' : chainHubs(r)));
check('Command Deck: the hubs a building needs are the hubs the chain\'s tags name, all ' + pairs.length, !deckBad.length, deckBad.length + ' wrong, e.g. ' + deckBad.slice(0, 3).map(([b, r]) => b.id + ' deck[' + D.hubsNeeded(strip(b)).join('+') + '] chain[' + chainHubs(r) + ']').join('; '));
// the Stake Builder's own two lines, lifted from its source (the file needs a browser to load whole)
const cs = fs.readFileSync(path.join(ROOT, 'ClaimStakeExplorer/construction.js'), 'utf8');
const m1 = /const RT_HUB = [^\n]+\n\s*const hubsNeeded = [^\n]+/.exec(cs), m0 = /const HUB_FOR = \{[\s\S]*?\};/.exec(cs);
check('Stake Builder: its hub rule is where this check expects it', !!m1 && !!m0);
if (m1 && m0) {
    const { hubsNeeded, HUB_FOR } = new Function(m0[0] + '\n' + m1[0] + '\nreturn { hubsNeeded, HUB_FOR };')();
    const sbHubs = b => { const rt = hubsNeeded(strip(b)); return (rt || [...new Set((b.requiredTags || []).map(t => HUB_FOR[t]).filter(Boolean))]).map(h => h.replace('_hub', '')).sort().join('+') || 'none'; };
    const sbBad = pairs.filter(([b, r]) => sbHubs(b) !== chainHubs(r));
    check('Stake Builder: likewise, all ' + pairs.length, !sbBad.length, sbBad.length + ' wrong, e.g. ' + sbBad.slice(0, 3).map(([b, r]) => b.id + ' builder[' + sbHubs(b) + '] chain[' + chainHubs(r) + ']').join('; '));
    check('Stake Builder: the descriptive hub tags are skipped when the chain\'s tags are there, and a missing hub is reported from them', /if \(rtHubs && \(HUB_FOR\[t\] \|\| t === 'tier-3-plus'\)\) continue;/.test(cs) && /if \(have\.has\(t\) \|\| !StakeData\.provTier\.has\(t\)\) return;/.test(cs));
}
const farmNeeders = CH.rows.filter(r => (r.requiredTagIds || []).some(id => id >= 40 && id <= 44)).length;
check('positive control: the chain names hubs at all (extraction for an extractor) and no building requires a farm hub', chainHubs(by.get(norm('Ore Breaker - Copper Ore Tier 1'))) === 'extraction' && farmNeeders === 0, farmNeeders);
const fp = B.find(b => b.id === 'food-processor-t1'), be = B.find(b => b.id === 'biomass-extractor-t1'), mg = B.find(b => b.id === 'magmaroot-extractor-t1'), sm = B.find(b => /storage-module-t1$/.test(b.id));
check('  Food Processor needs a processing hub, Biomass Extractor an extraction hub, a cultivation extractor and a Storage Module none', JSON.stringify([fp, be, mg, sm].map(b => D.hubsNeeded(strip(b)))) === JSON.stringify([['processing-hub'], ['extraction-hub'], [], []]), [fp, be, mg, sm].map(b => D.hubsNeeded(strip(b)).join('+') || 'none'));

// ---- stake kind
const SE = new D.StakeEngine(load('Data/buildings-data.js'), new window.ResourceModel(load('Data/resources-data.js').resources, load('Data/recipes-data.js').recipes, load('Data/planet-data.js'), B), load('Data/planet-data.js'));
const chainKind = r => ((r.requiredTagIds || []).includes(9) ? 'cultivation' : (r.requiredTagIds || []).includes(8) ? 'standard' : null);
const kindBad = pairs.filter(([b, r]) => SE.kindOf(b) !== chainKind(r));
const farmHubs = pairs.filter(([b]) => /farm-hub-t\d$/.test(b.id));
check('stake kind (standard / cultivation / either) as the Command Deck reads it is the chain\'s, all ' + pairs.length, !kindBad.length, kindBad.slice(0, 4).map(([b, r]) => b.id + ' deck ' + SE.kindOf(b) + ' chain ' + chainKind(r)));
check('  the 35 farm hubs stand on cultivation stakes only, on chain and in the hub', farmHubs.length === 35 && farmHubs.every(([b, r]) => chainKind(r) === 'cultivation' && SE.kindOf(b) === 'cultivation'), farmHubs.length);
// a standard stake with a Food Processor: no farm hub in the layout, and it stands
const planet = SE.planets.find(p => p.stakeable && p.deposits.has('biomass') && SE.usable(fp, p, 1));
if (!planet) check('a planet where the Food Processor T1 can stand exists', false);
else {
    const L = SE.layout(planet, 1, {}, [fp.id], {}), hubs = (L.hubs || []).map(h => (h && (h.id || h.name)) || String(h));
    check('a standard stake with a Food Processor stands with a processing hub and no farm hub (' + planet.name + ')', L.ok && L.kind === 'standard' && !hubs.some(h => /farm/i.test(h)) && hubs.some(h => /processing/i.test(h)), { ok: L.ok, kind: L.kind, hubs, reason: L.reason });
}
// minimum tier: the chain's is each building's own tier, and the export's "tier-3-plus" tag is NOT a chain rule
const WORD = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const tierBad = pairs.filter(([b, r]) => WORD[r.minimumTier] !== b.tier || b.minimumTier !== b.tier);
check('minimum tier on chain is the building\'s own tier, for every building (and the export agrees)', !tierBad.length, tierBad.slice(0, 3).map(([b, r]) => b.id + ' chain ' + r.minimumTier));
const fuel1 = DESCRIPTIVE ? strip(B.find(b => b.id === 'fuel-processor-t1')) : B.find(b => b.id === 'fuel-processor-t1');
const hPlanet = SE.planets.find(p => p.stakeable && p.deposits.has('hydrogen')), noH = SE.planets.find(p => p.stakeable && !p.deposits.has('hydrogen'));
check('Fuel Processor T1 stands on a tier-1 stake where the planet has Hydrogen (the chain asks for tier one + Hydrogen present), and not where it has none', !!hPlanet && !!noH && SE.usable(fuel1, hPlanet, 1) === true && SE.usable(fuel1, noH, 1) === false, hPlanet && [hPlanet.name, SE.usable(fuel1, hPlanet, 1), noH.name, SE.usable(fuel1, noH, 1)]);

// ---- fields that already agree
const eq = (f, g) => pairs.filter(([b, r]) => Number(f(b)) !== Number(g(r)));
check('needed crew, crew slots and build time are the chain\'s for every building', !eq(b => b.neededCrew, r => r.neededCrew).length && !eq(b => b.crewSlots, r => r.crewSlots).length && !eq(b => b.constructionTime, r => r.constructionDurationSeconds).length);

// ---- KNOWN GAPS: the export the hub reads is not what the chain holds
const ex = list => list.slice(0, 2).map(([b, r, a, c]) => b.id + ' export ' + a + ' chain ' + c).join('; ');
const slotsBad = fieldPairs.map(([b, r]) => [b, r, b.slots, r.slots]).filter(x => Number(x[2]) !== Number(x[3]));
const powerBad = fieldPairs.map(([b, r]) => [b, r, b.power, num(r.power)]).filter(x => Number(x[2]) !== Number(x[3]));
const storBad = fieldPairs.map(([b, r]) => [b, r, b.storage, Number(r.resourceStorageRaw)]).filter(x => Number(x[2]) !== Number(x[3]));
const rateOf = (b, r) => { const e = Object.entries(b.resourceExtractionRate || {}), c = r.resourceExtraction || []; const cm = new Map(c.map(x => [slug(x.cargo), num(x.rate)])); if (e.length !== c.length) return [e.length + ' raws', c.length + ' raws']; for (const [k, v] of e) { const cv = cm.get(k); if (cv === undefined || Math.abs(cv - v) > Math.max(1e-3, 0.005 * Math.abs(v))) return [k + ' ' + v, cv]; } return null; };
const extBad = fieldPairs.map(([b, r]) => { const d = rateOf(b, r); return d ? [b, r, d[0], d[1]] : null; }).filter(Boolean);
const prodOf = (b, r) => { const e = Object.entries(b.resourceRate || {}), c = r.netResourceProduction || []; const cm = new Map(c.map(x => [slug(x.cargo), num(x.rate)])); if (e.length !== c.length) return [e.length + ' lines', c.length + ' lines']; for (const [k, v] of e) { const cv = cm.get(k); if (cv === undefined || Math.abs(cv - v) > Math.max(1e-3, 0.005 * Math.abs(v))) return [k + ' ' + v, cv]; } return null; };
const prodBad = fieldPairs.map(([b, r]) => { const d = prodOf(b, r); return d ? [b, r, d[0], d[1]] : null; }).filter(Boolean);
const costOf = (b, r) => { const e = Object.entries(b.constructionCost || {}), c = r.constructionCost || []; const cm = new Map(c.map(x => [slug(x.cargo), Number(x.quantityRaw)])); if (e.length !== c.length) return [e.length + ' lines', c.length + ' lines']; for (const [k, v] of e) { if (cm.get(k) !== Number(v)) return [k + ' ' + v, cm.get(k)]; } return null; };
const costBad = fieldPairs.map(([b, r]) => { const d = costOf(b, r); return d ? [b, r, d[0], d[1]] : null; }).filter(Boolean);
// pinned from the chain read of 2026-11-29 06:11 UTC against the export of 2026-11-29
const PIN = { slots: 28, power: 521, storage: 105, extraction: 520, production: 155, cost: 37 };
const pinArg = process.argv.includes('--show-gaps');
const g = (key, label, list) => { if (PIN[key] == null || pinArg) console.log('MEASURED  ' + label + ': ' + list.length + ' of ' + B.length + ' differ   e.g. ' + ex(list)); if (PIN[key] != null) gap(label, list.length, PIN[key], ex(list)); };
g('slots', 'slots', slotsBad); g('power', 'power', powerBad); g('storage', 'storage', storBad); g('extraction', 'extraction rates', extBad); g('production', 'processor input and output rates', prodBad); g('cost', 'construction cost', costBad);

console.log(pass + ' passed, ' + fail + ' failed' + (DESCRIPTIVE ? '  (negative run: hub needs from the descriptive tags)' : ''));
process.exit(fail ? 1 : 0);
