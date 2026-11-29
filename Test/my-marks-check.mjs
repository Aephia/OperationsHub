#!/usr/bin/env node
// my-marks-check.mjs - "where is mine on the map" (2026-11-28), Node only, no browser.
//   MM  C4 Live: M.mineMarks (C4Live/scene-src/model.js) - one row per system where the visitor mines or holds a claim
//       stake; expected rows are typed here or recounted by a second, differently written loop over the local read
//   MW  C4 Live wiring: the scene writes the rings after setData AND after setMine, and the bundle carries them
//   DM  Command Deck, Empire map (CommandDeck/deck-map.js run in a vm with stub data): a mining fleet is a pink ringed
//       mark with a name; fleets on one spot share a mark; the fleet just added is ringed; a stake pin moves it aside
//   Each mutant (a one-line break of the shipped source) must make at least one check fail.
//   node Test/my-marks-check.mjs      exit 0 = all PASS
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath, pathToFileURL} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');   // a CRLF checkout must not silence a mutant
let pass = 0, fail = 0, quiet = false;
const ok = (cond, msg, detail) => { if (cond) pass++; else fail++; if (!quiet) console.log((cond ? '  PASS ' : '  FAIL ') + msg + (!cond && detail !== undefined ? '  -> ' + detail : '')); };

// ------------------------------------------------------------------------------------------------ MM
const MODEL_SRC = read('C4Live/scene-src/model.js');
const loadModel = async (src) => {
  if (!src) return import(pathToFileURL(path.join(ROOT, 'C4Live', 'scene-src', 'model.js')).href);
  return import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
};
const ME = 'me-profile', ME2 = 'me-two', OTHER = 'someone-else';
const SYNTH = {
  systems: [{a: 'S1', n: 'One', x: 1, y: 2}, {a: 'S2', n: 'Two', x: 5, y: 6}, {a: 'S3', n: 'Three', x: 9, y: 9}, {a: 'S4', n: 'Four', x: -3, y: 4}, {a: 'S5', n: 'NoPlace', x: 'x', y: 0}],
  asteroids: [{a: 'A1', sys: 'S1'}, {a: 'A2', sys: 'S2'}, {a: 'A3', sys: 'S3'}, {a: 'A9', sys: 'S9'}],
  fleets: [
    {a: 'f1', o: ME, npc: 0, s: {kind: 'mining', asteroid: 'A1'}},
    {a: 'f2', o: ME, npc: 0, s: {kind: 'mining', asteroid: 'A1'}},
    {a: 'f3', o: ME2, npc: 0, s: {kind: 'mining', asteroid: 'A2'}},
    {a: 'f4', o: ME, npc: 0, s: {kind: 'docked', system: 'S3'}},           // docked: not a mining location
    {a: 'f5', o: OTHER, npc: 0, s: {kind: 'mining', asteroid: 'A3'}},      // someone else's
    {a: 'f6', o: ME, npc: 1, s: {kind: 'mining', asteroid: 'A3'}},         // an NPC fleet never counts
    {a: 'f7', o: ME, npc: 0, s: {kind: 'mining', asteroid: 'A9'}},         // its system is not on the map
    {a: 'f8', o: ME, npc: 0, s: {kind: 'mining', asteroid: 'nope'}},       // unknown asteroid
    {a: 'f10', o: ME, npc: 0, s: {kind: 'transit', asteroid: 'A3'}},      // not mining, whatever else its state carries
    null, {a: 'f9', o: ME},
  ],
  stakes: [{a: 'k1', o: ME, sys: 'S2'}, {a: 'k2', o: ME, sys: 'S4'}, {a: 'k3', o: ME, sys: 'S4'}, {a: 'k4', o: OTHER, sys: 'S3'}, {a: 'k5', o: ME, sys: 'S5'}, {a: 'k6', o: ME}, null],
};
const WANT = [{a: 'S1', n: 'One', x: 1, y: 2, mining: 2, stakes: 0}, {a: 'S2', n: 'Two', x: 5, y: 6, mining: 1, stakes: 1}, {a: 'S4', n: 'Four', x: -3, y: 4, mining: 0, stakes: 2}];

function mm(M, local) {
  const f = M.mineMarks;
  if (typeof f !== 'function') { ok(false, 'M.mineMarks exists'); return; }
  const got = f(SYNTH, new Set([ME, ME2]));
  ok(JSON.stringify(got) === JSON.stringify(WANT), 'two mining fleets on one rock, a mining fleet plus a stake, two stakes: three rows with those counts, by address', JSON.stringify(got));
  ok(!got.some((r) => r.a === 'S3'), 'a docked fleet, someone else\'s fleet or stake and an NPC fleet give no row (S3 stays out)');
  ok(JSON.stringify(f(SYNTH, new Set([ME]))) === JSON.stringify([WANT[0], {...WANT[1], mining: 0}, WANT[2]]), 'with one of two profiles marked, the other profile\'s fleet is not counted');
  ok(f(SYNTH, new Set()).length === 0 && f(SYNTH, null).length === 0 && f(null, new Set([ME])).length === 0 && f({}, new Set([ME])).length === 0, 'nobody marked, no set, no read, an empty read: no rows and no throw');
  ok(f(SYNTH, new Set([OTHER])).length === 1 && f(SYNTH, new Set([OTHER]))[0].a === 'S3', 'positive control: marking the other player gives their one system (S3: a fleet and a stake)');
  if (!local) { if (!quiet) console.log('  (no local read in Data/c4-live: the recount on real data is skipped)'); return; }
  // the local read: the busiest real player, recounted by a second loop written differently (system -> counts)
  const sysOK = new Set(local.systems.filter((s) => s && s.a && Number.isFinite(s.x) && Number.isFinite(s.y)).map((s) => s.a));
  const ast = Object.fromEntries((local.asteroids || []).map((a) => [a.a, a.sys]));
  const per = {};
  for (const fl of local.fleets) if (fl && !fl.npc && fl.s && fl.s.kind === 'mining') (per[fl.o] = per[fl.o] || 0), per[fl.o]++;
  const top = Object.entries(per).sort((a, b) => b[1] - a[1])[0];
  if (!top) return;
  const who = top[0], want = {};
  local.fleets.forEach((fl) => { if (fl && fl.o === who && !fl.npc && fl.s && fl.s.kind === 'mining' && sysOK.has(ast[fl.s.asteroid])) { const c = want[ast[fl.s.asteroid]] = want[ast[fl.s.asteroid]] || [0, 0]; c[0]++; } });
  (local.stakes || []).forEach((k) => { if (k && k.o === who && sysOK.has(k.sys)) { const c = want[k.sys] = want[k.sys] || [0, 0]; c[1]++; } });
  const rows = f(local, new Set([who]));
  const same = rows.length === Object.keys(want).length && rows.every((r) => want[r.a] && want[r.a][0] === r.mining && want[r.a][1] === r.stakes);
  ok(same && rows.length > 0, `local read: the player with the most mining fleets (${top[1]}) gets ${rows.length} systems, equal to the recount`, JSON.stringify(rows).slice(0, 300));
  ok(rows.reduce((s, r) => s + r.mining, 0) <= top[1] && rows.reduce((s, r) => s + r.mining, 0) > 0, 'and the rows hold no more mining fleets than that player has');
}

// ------------------------------------------------------------------------------------------------ MW
function mw(main, bundle) {
  const body = (name, open) => { const i = main.indexOf(open); return i < 0 ? '' : main.slice(i, i + 6000); };
  const setData = body('setData', 'function setData(latest, events, bodies) {'), setMine = body('setMine', 'setMine(list) {').slice(0, 500);
  ok(/writeFleets\(\);\s*writeMineMarks\(\);/.test(setData), 'scene: setData writes the rings right after the fleets (a new read moves them)');
  ok(/writeMineMarks\(\)/.test(setMine), 'scene: setMine writes the rings (marking "This is me" shows them without a reload)');
  ok(/M\.mineMarks\(D\.latest, mine\)/.test(main) && /mineMarksMesh\.visible = mineRows\.length > 0/.test(main), 'scene: the rings come from M.mineMarks over the current read and hide when there are none');
  ok(/shaderMat\(MINEMARK_VS, MINEMARK_FS, \{[^\n]*uCol: \{value: new THREE\.Vector3\(\.\.\.M\.MINE_COLOR\)\}\}, U\.uGal, 'premult'\)/.test(main), 'scene: the ring is drawn in MINE_COLOR and fades with the galaxy markers (uGal)');
  ok(/MINE_MARK = \{r: (\d+)/.test(main) && +RegExp.$1 >= 10, `scene: the ring's radius is a fixed ${RegExp.$1} px on screen (10 or more: a 3 px dot was the complaint)`);
  ok(bundle.includes('vSeed*6.2831853') || bundle.includes('vSeed * 6.2831853'), 'bundle: C4Live/c4-scene.js carries the ring shader (rebuilt after the source change)');
}

// ------------------------------------------------------------------------------------------------ DM
const MAP_SRC = read('CommandDeck/deck-map.js'), CSS = read('CommandDeck/deck.css');
function deckMap(src) {
  const win = {DeckUI: {esc: (s) => String(s).replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c])), num: (n) => String(n), dur: (s) => s + ' s', snd() {}}, DeckStore: {s: {faction: 'mud', tick: 60}}};
  vm.runInNewContext(src, {window: win, Math, Map, Set, Array, Object, String, Infinity});
  const systems = [{key: 'A', name: 'Alpha', xy: [0, 0], terr: 'mud', sb: 0}, {key: 'B', name: 'Beta', xy: [40, 0], terr: 'oni', sb: 2}, {key: 'C', name: 'Gamma', xy: [20, 30], terr: 'ustur', sb: 6}];
  const G = {systems, byKey: new Map(systems.map((s) => [s.key, s])), css: () => systems[2]};
  const planets = [{key: 'A:0', sysKey: 'A', name: 'Alpha I', system: 'Alpha'}, {key: 'B:0', sysKey: 'B', name: 'Beta Belt', system: 'Beta'}];
  const tab = {ctx: {galaxy: G}, se: {planets, planetByKey: new Map(planets.map((p) => [p.key, p]))}, root: {addEventListener() {}, querySelector: () => null}, stakes: [], lastFleet: null};
  const map = new win.DeckEmpireMap(tab);
  const fleet = (id, bodyKey, raw, label) => ({id, task: 'mine', label, raw, body: tab.se.planetByKey.get(bodyKey), dest: null});
  const draw = (fleets) => { map.ops = {fleets, stakes: []}; return map.svgInner(); };
  return {tab, map, fleet, draw};
}
const marks = (svg) => [...svg.matchAll(/<g class="fmk( new)?">([\s\S]*?)<\/g>/g)].map((m) => ({fresh: !!m[1], html: m[2], label: (m[2].match(/<text class="fl"[^>]*>(.*?)<\/text>/) || [])[1], x: +(m[2].match(/<circle class="fring" cx="([-\d.]+)"/) || [])[1], tip: (m[2].match(/<title>([\s\S]*?)<\/title>/) || [])[1]}));
function dm(src, css) {
  let D; try { D = deckMap(src); } catch (e) { ok(false, 'deck-map.js loads in the vm', e.message); return; }
  const {tab, fleet, draw} = D;
  ok(marks(draw([])).length === 0, 'no mining fleet: no mark');
  let m = marks(draw([fleet('f1', 'A:0', 'Titanium Ore', '1 × IMP')]));
  ok(m.length === 1 && /class="fring"/.test(m[0].html) && /class="fm"/.test(m[0].html), 'one mining fleet: one mark made of a ring and a diamond');
  ok(m.length === 1 && m[0].label === '1 × IMP · Titanium Ore · Alpha I', 'the mark is named: fleet, raw and body beside it', m[0] && m[0].label);
  ok(m.length === 1 && !m[0].fresh && !/class="fnew"/.test(m[0].html), 'a fleet that was not just added has no "new" ring');
  tab.lastFleet = 'f1';
  m = marks(draw([fleet('f1', 'A:0', 'Titanium Ore', '1 × IMP')]));
  ok(m.length === 1 && m[0].fresh && /class="fnew"/.test(m[0].html), 'the fleet just added gets the dashed "new" ring');
  m = marks(draw([fleet('f1', 'A:0', 'Titanium Ore', '1 × IMP'), fleet('f2', 'A:0', 'Iron Ore', '2 × Tap'), fleet('f3', 'B:0', 'Hydrogen', '1 × IMP')]));
  const a = m.find((x) => /mining fleets/.test(x.label || '')), b = m.find((x) => /Hydrogen/.test(x.label || ''));
  ok(m.length === 2 && !!a && a.label === '2 mining fleets · Alpha' && /Titanium Ore/.test(a.tip) && /Iron Ore/.test(a.tip), 'two fleets in one system share one mark, counted, both named in the hover text', JSON.stringify(m.map((x) => x.label)));
  ok(!!b && b.label === '1 × IMP · Hydrogen · Beta Belt' && !b.fresh && a && a.fresh, 'the other system keeps its own mark; only the mark holding the new fleet is ringed');
  const x0 = marks(draw([fleet('f3', 'B:0', 'Hydrogen', '1 × IMP')]))[0].x;
  tab.stakes = [{id: 's1', key: 'B:0', tier: 2}];
  const x1 = marks(draw([fleet('f3', 'B:0', 'Hydrogen', '1 × IMP')]))[0].x;
  ok(Math.abs((x0 - x1) - 20) < 0.11, 'a stake pin on the same system moves the fleet mark 20 px to the left of it', `${x0} -> ${x1}`);
  tab.stakes = [];
  ok(marks(draw([{id: 'h1', task: 'haul', label: '1 × Hauler', stake: null, dest: null}, {id: 'f9', task: 'mine', label: 'x', raw: 'y', body: null, dest: null}])).length === 0, 'a haul fleet and a mining fleet with no body draw no mark and do not throw');
  // the look: the "yours" pink of C4 Live, and the key shows the same mark
  const rule = (sel) => { const i = css.indexOf(sel + ' {'); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)); };
  ok(/fill: #ff5cf0/.test(rule('.cd-map .fm')) && /stroke: #ff5cf0/.test(rule('.cd-map .fring')), 'style: the diamond and its ring are the pink of "yours" (#ff5cf0), not the orange of the USTUR dots');
  ok(/fill: #[0-9a-f]{6}/.test(rule('.cd-map .fl')) && /stroke: #000/.test(rule('.cd-map .fl')), 'style: the name has a dark outline, so it reads over any dot');
  ok(/class="fmkey"/.test(src) && /background: #ff5cf0/.test(rule('.cd-map-key i.fmkey')), 'the map key lists "your mining fleet" with the same colour');
}

// ------------------------------------------------------------------------------------------------ run + mutants
let local = null;
try { local = JSON.parse(fs.readFileSync(path.join(ROOT, 'Data', 'c4-live', 'latest.json'), 'utf8')); } catch (e) { /* no local read on this machine */ }
const MAIN_SRC = read('C4Live/scene-src/main.js'), BUNDLE = fs.readFileSync(path.join(ROOT, 'C4Live', 'c4-scene.js'), 'utf8');
console.log('\n[MM] C4 Live: the systems where the visitor mines or holds a claim stake');
mm(await loadModel(null), local);
console.log('\n[MW] C4 Live: the scene draws them');
mw(MAIN_SRC, BUNDLE);
console.log('\n[DM] Command Deck: a mining fleet on the Empire map');
dm(MAP_SRC, CSS);
const shipped = {pass, fail};

console.log('\n[mutants] each must make at least one check fail');
const MUT = [
  ['model', 'docked fleets counted as mining', "f.s.kind !== 'mining' || !has(f.o)", '!has(f.o)'],
  ['model', 'NPC fleets counted', "if (!f || f.npc || !f.s || f.s.kind !== 'mining'", "if (!f || !f.s || f.s.kind !== 'mining'"],
  ['model', 'everyone counted as mine', "mine.has(p);\n  const sysBy", "true;\n  const sysBy"],
  ['model', 'stakes left out', 'const r = row(k.sys); if (r) r.stakes++;', 'const r = row(k.sys);'],
  ['model', 'a fleet placed by its own address, not its asteroid\'s system', 'row(astSys.get(f.s.asteroid))', 'row(f.s.asteroid)'],
  ['main', 'setMine does not write the rings', 'world.paintStakes(mine); writeMineMarks();', 'world.paintStakes(mine);'],
  ['main', 'setData does not write the rings', 'writeFleets();\n    writeMineMarks();', 'writeFleets();'],
  ['main', 'the ring is 3 px', 'MINE_MARK = {r: 13', 'MINE_MARK = {r: 3'],
  ['map', 'the name is not drawn', '<text class="fl" x=', '<text class="fx" x='],
  ['map', 'no ring round the diamond', '<circle class="fring"', '<circle class="fz"'],
  ['map', 'every fleet ringed as new', 'list.some(f => f.id === tab.lastFleet)', 'true'],
  ['map', 'fleets on one spot not grouped', '(spots.get(k) || spots.set(k, []).get(k)).push(f);', 'spots.set(k + f.id, [f]);'],
  ['map', 'the mark sits on the stake pin', "(bySys.has(f0.body.sysKey) ? 20 : 0)", '0'],
  ['css', 'the diamond is orange again', '.cd-map .fm { fill: #ff5cf0;', '.cd-map .fm { fill: #dd7429;'],
];
// fails of one group on a given source, counted apart from the shipped run; a mutant is caught only when its group
// fails MORE checks than the shipped source does (so a check that is already red cannot "catch" anything)
const failsOf = async (where, mut) => {
  const keep = [pass, fail, quiet]; pass = fail = 0; quiet = true;
  try {
    if (where === 'model') mm(await loadModel(mut || null), local);
    else if (where === 'main') mw(mut || MAIN_SRC, BUNDLE);
    else dm(where === 'map' && mut ? mut : MAP_SRC, where === 'css' && mut ? mut : CSS);
  } catch (e) { fail++; }
  const n = fail; [pass, fail, quiet] = keep; return n;
};
const base = {model: await failsOf('model'), main: await failsOf('main'), map: await failsOf('map'), css: await failsOf('css')};
let caught = 0;
for (const [where, name, from, to] of MUT) {
  const src = {model: MODEL_SRC, main: MAIN_SRC, map: MAP_SRC, css: CSS}[where];
  const times = src.split(from).length - 1;
  const hit = times === 1 && (await failsOf(where, src.replace(from, to))) > base[where];
  if (hit) caught++;
  console.log(`  ${hit ? 'PASS' : 'FAIL'} mutant caught: ${name}${times === 1 ? '' : ` (its target text occurs ${times} times, must be once)`}`);
}
pass = shipped.pass + caught; fail = shipped.fail + (MUT.length - caught);
console.log(`\n${pass} passed, ${fail} failed (${caught} of ${MUT.length} mutants caught)`);
process.exit(fail ? 1 : 0);
