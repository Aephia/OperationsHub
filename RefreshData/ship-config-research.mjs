// ship-config-research.mjs - the research a ship configuration needs -> Data/ship-config-research-data.js
//
// WHY (2026-11-29): the Ship Explorer's fleet simulator says which Council Rank and skill levels a fleet needs. A
// hull's size is only part of it: on chain every saved ship configuration carries the research tags it asks for
// (weapons, components, countermeasures), and 1,693 of 2,928 configurations ask for more than the hull-size node.
// The chain's tables are local (Data/c4-live/config, not published), so the page needs this small file.
//
// SOURCES (both from `node Tools/c4-live/config-snapshot.mjs`):
//   ship_configurations.json   rows "<hull> <configuration> Config" with researchRequirementTagIds
//   research_catalog.json      every research node: the tags it grants, the tags it needs, levels and points per
//                              track (xpCosts), ATLAS, cargo
// OUTPUT: { meta, nodes: { id: { n, r: [node ids needed first], x: [[track, level asked, points cost]], a: ATLAS,
//           c: [[cargo name, quantity]] } }, sets: [[node ids]], ships: { hull: { configuration: index into sets } } }
// A configuration that asks for nothing is not listed. Nodes are listed with everything they need first, so a
// reader can walk the whole path. The Starting Node (id 0), which every player has, is left out everywhere.
//
//   node RefreshData/ship-config-research.mjs           write the data file
//   node RefreshData/ship-config-research.mjs --check   everything but the write; exit 1 when the file on disk differs
// Exit 1 and nothing written on: a missing table, a chain row that matches no hull or configuration of the hub, a
// hub configuration with no chain row, or a tag granted by two nodes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'Data', 'ship-config-research-data.js');
const CFG = path.join(ROOT, 'Data', 'c4-live', 'config');
const CHECK = process.argv.includes('--check');
const fail = m => { console.error('REFUSED: ' + m); process.exit(1); };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const read = name => { const p = path.join(CFG, name); if (!fs.existsSync(p)) fail('no ' + p + ' (node Tools/c4-live/config-snapshot.mjs)'); const b = fs.readFileSync(p); return { json: JSON.parse(b), sha: sha(b) }; };

const require = createRequire(import.meta.url);
globalThis.window = globalThis;
const hubShips = require(path.join(ROOT, 'Data', 'ships-data.js')).ships.filter(s => s.manufacturer !== 'Custom');
const SC = read('ship_configurations.json'), RC = read('research_catalog.json');
const index = JSON.parse(fs.readFileSync(path.join(CFG, 'index.json'), 'utf8'));

// ---- research nodes: which node grants a tag
const START = 0, GOD = 9999;
const nodeById = new Map(RC.json.rows.map(r => [r.id, r]));
const grantor = new Map();
for (const r of RC.json.rows) {
    if (r.id === GOD) continue;
    for (const t of (r.modifier && r.modifier.researchTags) || []) {
        if (grantor.has(t) && grantor.get(t) !== r.id) fail('tag ' + t + ' is granted by node ' + grantor.get(t) + ' and node ' + r.id);
        grantor.set(t, r.id);
    }
}
const noNode = new Set();
// tag ids -> the ids of the nodes to research (not the Starting Node); a tag no node grants is recorded
const nodesFor = tags => { const out = []; for (const t of tags || []) { const g = grantor.get(t); if (g === undefined) { noNode.add(t); continue; } if (g !== START && !out.includes(g)) out.push(g); } return out.sort((a, b) => a - b); };

// ---- configurations: chain row -> hub hull + configuration
const hullNames = hubShips.map(s => s.name).sort((a, b) => b.length - a.length);
const ships = {}, sets = [], setIndex = new Map(), used = new Set();
let rows = 0, withResearch = 0; const seen = new Set();
for (const r of SC.json.rows) {
    if (!/ Config$/.test(r.name)) fail('chain row with an unexpected name: ' + r.name);
    const base = r.name.replace(/ Config$/, ''), hull = hullNames.find(h => base.startsWith(h + ' '));
    if (!hull) fail('chain row matches no hull of the hub: ' + r.name);
    const config = base.slice(hull.length + 1), ship = hubShips.find(s => s.name === hull);
    if (!(ship.configurations || []).some(c => c.name === config)) fail('chain row matches no configuration of ' + hull + ': ' + config);
    if (seen.has(hull + '|' + config)) fail('two chain rows for ' + hull + ' / ' + config);
    seen.add(hull + '|' + config); rows++;
    const ids = nodesFor(r.researchRequirementTagIds);
    if (!ids.length) continue;
    withResearch++; ids.forEach(i => used.add(i));
    const key = ids.join(',');
    if (!setIndex.has(key)) { setIndex.set(key, sets.length); sets.push(ids); }
    (ships[hull] = ships[hull] || {})[config] = setIndex.get(key);
}
for (const s of hubShips) for (const c of s.configurations || []) if (!seen.has(s.name + '|' + c.name)) fail('the hub\'s ' + s.name + ' / ' + c.name + ' has no row on chain');

// ---- every node a configuration needs, with what it needs first, plus the fleet-size and hull-size nodes
const want = new Set(used);
for (const r of RC.json.rows) if (r.id !== START && r.id !== GOD && r.modifier && (r.modifier.fleetSize || (r.modifier.maxShipSize && r.modifier.maxShipSize !== 'xx-small'))) want.add(r.id);
const queue = [...want];
while (queue.length) { const id = queue.pop(); const r = nodeById.get(id); if (!r) fail('node ' + id + ' is not in the research table'); for (const p of nodesFor(r.requiredTagIds)) if (!want.has(p)) { want.add(p); queue.push(p); } }
const nodes = {};
for (const id of [...want].sort((a, b) => a - b)) {
    const r = nodeById.get(id);
    if (r.maxLevel !== 1 || r.costGrowthBasisPoints) fail('node ' + id + ' has levels of its own (maxLevel ' + r.maxLevel + '): the page reads every node as bought once');
    nodes[id] = {
        n: r.name,
        r: nodesFor(r.requiredTagIds),
        x: (r.xpCosts || []).map(x => [x.category, Number(x.minimumLevel), Number(x.costRaw)]),
        a: r.atlasCost,
        c: (r.cargoCosts || []).map(c => [c.cargo, Number(c.quantityRaw)])
    };
}

const table = n => index.tables && index.tables[n] ? index.tables[n] : {};
const iso = t => (t ? new Date(t * 1000).toISOString() : null);
const data = {
    meta: {
        what: 'Research a saved ship configuration asks for on chain. ships[hull][configuration] = index into sets; sets[i] = ids of the research nodes the configuration names (the hull-size node among them). nodes[id] = { n: name, r: ids of the nodes needed first, x: [[track, level asked for, points it costs]], a: ATLAS, c: [[cargo, quantity]] }. A configuration that is not listed asks for nothing. The Starting Node is left out.',
        chainReadAt: iso(index.takenAt),
        shipTableUnchangedSince: iso(table('ship_configurations').unchangedSince || table('ship_configurations').readAt),
        researchTableUnchangedSince: iso(table('research_catalog').unchangedSince || table('research_catalog').readAt),
        shipTableSha256: SC.sha, researchTableSha256: RC.sha,
        configurations: rows, configurationsThatAskForResearch: withResearch,
        configurationsThatAskForMoreThanAHullSizeNode: Object.values(ships).reduce((s, h) => s + Object.values(h).filter(i => sets[i].some(id => !(nodeById.get(id).modifier.maxShipSize && nodeById.get(id).modifier.maxShipSize !== 'xx-small'))).length, 0),
        sets: sets.length, nodes: Object.keys(nodes).length,
        tagsNoNodeGrants: [...noNode].sort((a, b) => a - b)
    },
    nodes, sets, ships
};

const body = '// GENERATED by RefreshData/ship-config-research.mjs from the on-chain ship and research tables. Do not edit.\n'
    + 'const shipConfigResearch = ' + JSON.stringify(data) + ';\n\n'
    + "if (typeof window !== 'undefined') {\n    window.shipConfigResearch = shipConfigResearch;\n}\n\n"
    + "if (typeof module !== 'undefined' && module.exports) {\n    module.exports = shipConfigResearch;\n}\n";

console.log(JSON.stringify(Object.assign({}, data.meta, { what: undefined }), null, 1));
if (CHECK) {
    const same = fs.existsSync(OUT) && fs.readFileSync(OUT, 'utf8') === body;
    console.log(same ? 'CHECK: the file on disk is what the chain tables give' : 'CHECK: the file on disk DIFFERS from what the chain tables give');
    process.exit(same ? 0 : 1);
}
const tmp = OUT + '.tmp'; fs.writeFileSync(tmp, body); fs.renameSync(tmp, OUT);
console.log('wrote ' + path.relative(ROOT, OUT) + ' (' + body.length + ' bytes)');
