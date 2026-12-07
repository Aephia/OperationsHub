#!/usr/bin/env node
// stake-hub-loader-check.js - the page's shared loader must not take a stake's own hub away.
//
// WHY (2026-12-07): the Claim Stake Explorer page runs Utils/DataLoader.js processClaimStakeData() over the SAME building
// objects the Stake Builder reads (window.rawBuildingData.buildings). It rewrote comesWithStake from the 'central-hub'
// tag alone, so a cultivation stake's hub (tag 'cultivation-hub') lost the flag: in a browser every cultivation stake
// started with an empty pad and every hub and farm card disabled. The Node checks of the Stake Builder never ran the
// loader, so 2,543 of 2,543 planets looked fine there. This check runs the loader as the page does.
//   LD1  after processClaimStakeData every building the export marks comesWithStake still carries it
//   LD2  both hub kinds are among them at every tier (positive control: the subject exists)
//   LD3  no building gains the flag that the export does not give it
//   NG   negative control: with the old line restored in a copy of the loader, LD1 fails on the cultivation hubs
//   node Test/stake-hub-loader-check.js      exit 0 = all PASS
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let pass = 0, fail = 0;
const ok = (c, msg, detail) => { if (c) { pass++; console.log('  PASS ' + msg); } else { fail++; console.log('  FAIL ' + msg + (detail !== undefined ? '  -> ' + detail : '')); } };

const LOADER = rd('Utils/DataLoader.js'), DATA = rd('Data/buildings-data.js');
const NEW_LINE = /building\.comesWithStake = building\.comesWithStake === true \|\| [^;]+;/;
const OLD_LINE = "building.comesWithStake = building.addedTags?.includes('central-hub') || false;";

// one page-like realm: the data file, then the loader, then the loader's pass over the data
function run(loaderSrc) {
    const box = { console: { log() {}, warn() {}, error() {} } }; box.window = box; vm.createContext(box);
    vm.runInContext(DATA + '\n;this.__raw = (typeof rawBuildingData !== "undefined") ? rawBuildingData : window.rawBuildingData;', box);
    const raw = box.__raw, before = new Map(raw.buildings.map(b => [b.id, b.comesWithStake === true]));
    vm.runInContext(loaderSrc + '\n;this.__DL = DataLoader;', box);
    box.__DL.processClaimStakeData(raw);
    return { raw, before };
}
const kind = b => ((b.addedTags || []).includes('cultivation-hub') ? 'cultivation' : (b.addedTags || []).includes('central-hub') ? 'central' : null);

const A = run(LOADER);
const marked = A.raw.buildings.filter(b => A.before.get(b.id));
const lost = marked.filter(b => b.comesWithStake !== true);
ok(marked.length > 0 && lost.length === 0, 'LD1 every building the export marks "comes with the stake" keeps the flag after the page\'s loader (' + marked.length + ' buildings)', lost.slice(0, 5).map(b => b.id).join(', '));
const tiers = k => Array.from(new Set(marked.filter(b => kind(b) === k).map(b => b.tier))).sort().join(',');
ok(tiers('central') === '1,2,3,4,5' && tiers('cultivation') === '1,2,3,4,5', 'LD2 positive control: central hubs and cultivation hubs are both among them at tiers 1-5', 'central ' + tiers('central') + ' / cultivation ' + tiers('cultivation'));
const gained = A.raw.buildings.filter(b => !A.before.get(b.id) && b.comesWithStake === true);
ok(gained.length === 0, 'LD3 no building gains the flag from the loader', gained.slice(0, 5).map(b => b.id).join(', '));

ok(NEW_LINE.test(LOADER), 'NG setup: the loader line under test is where this check expects it');
const B = run(LOADER.replace(NEW_LINE, OLD_LINE));
const lostOld = B.raw.buildings.filter(b => B.before.get(b.id) && b.comesWithStake !== true);
ok(lostOld.length > 0 && lostOld.every(b => kind(b) === 'cultivation'), 'NG with the old line restored the cultivation hubs lose the flag (' + lostOld.length + ' of them) - so LD1 can fail', lostOld.length + ' lost, kinds ' + Array.from(new Set(lostOld.map(kind))).join(','));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exitCode = fail ? 1 : 0;
