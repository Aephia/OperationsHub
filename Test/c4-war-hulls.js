// Real War Room asset selection and WebGL loading with a synthetic fleet per reviewed hull.
// Run from the repo root with node Test/c4-war-hulls.js (same Playwright as ship-teardown-drive).
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {createRequire} = require('node:module');
const req = createRequire(path.join(require('node:os').homedir(), '.claude/skills/teardown/node_modules/x.js'));
const {chromium} = req('playwright');
const root = path.resolve(__dirname, '..');
const manifest = require('../Images/ships/models/manifest.json');
const names = ['Armstrong IMP Tap', 'Busan Pulse', 'Busan The Last Stand mk. VIII', 'Calico Maxhog',
  'Calico Shipit', 'Fimbul BYOS Butch', 'Fimbul BYOS Earp', 'Opal Jet', 'Fimbul ECOS Bombarella',
  'Fimbul Sledbarge', 'Ogrika Ruch', 'Pearce R6', 'Rainbow Phi', 'Fimbul BYOS Ranger', 'Fimbul BYOS Tankship'];

(async () => {
  const browser = await chromium.launch({args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist']});
  try {
    const page = await browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    // No network or running Hub server needed. Resolve only the scene and its local assets.
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
      if (url.origin !== 'http://hub.test' || !file.startsWith(root + path.sep)) return route.abort();
      if (url.pathname === '/C4Live/test.html') return route.fulfill({contentType: 'text/html', body:
        '<link rel="stylesheet" href="c4-war.css"><div id="map" style="position:absolute;inset:0"></div><section class="war" id="war" tabindex="-1"></section>' +
        '<script src="c4-scene.js"></script><script src="c4-war.js"></script>'});
      if (!/^\/(C4Live\/c4-((scene|war)\.js|war\.css)|Images\/(ships|stake)\/)/.test(url.pathname)) return route.abort();
      return route.fulfill({path: file});
    });
    await page.goto('http://hub.test/C4Live/test.html');
    await page.evaluate(names => {
      const fleets = names.map((name, i) => ({a: String(i), n: name, o: 'review', ships: 1,
        x: (i % 5 - 2) * 15, y: (1 - Math.floor(i / 5)) * 18, s: {kind: 'idle'},
        flag: name + (i % 2 ? ' Default Config' : ' Kinetic Damage Max Config')}));
      const systems = [1, 2, 3, 4, 5].map(t => ({a: 's' + t, n: 'Tier ' + t, x: (t - 3) * 12, y: 9}));
      const stakes = systems.map((s, i) => ({a: 'k' + i, sys: s.a, o: 'review', tier: i + 1, st: 'active'}));
      const latest = {systems, fleets, stakes, owners: [], statKeys: []};
      const scene = window.scene = C4Scene.mount(document.querySelector('#map'), {reducedMotion: false});
      scene.setData(latest, []);
      C4War.open(document.querySelector('#war'), {latest, scene, reducedMotion: false, mine: new Set(['review'])});
    }, names);
    await page.waitForFunction(n => {
      const d = window.scene.warDebug();
      return d.modelsFailed || d.picturesReady || (d.modelsReady === n && d.beacons.every(b => b.ready && b.vis));
    }, names.length, {timeout: 45000});
    await page.waitForFunction(() => window.scene.warDebug().beacons.every(b => b.padSpan === 1.4 && b.spanPx >= 5.99));
    const d = await page.evaluate(() => window.scene.warDebug());
    assert.deepEqual(errors, []);
    assert.equal(d.modelsFailed, 0);
    assert.equal(d.picturesReady, 0);
    assert.equal(d.modelsReady, names.length);
    assert.ok(d.painted >= names.length);
    assert.deepEqual(d.beacons.map(b => b.model).filter(Boolean).sort(), names.map(n => manifest[n].file).sort());
    assert.ok(d.beacons.every(b => b.ready && !b.image && !b.box));
    const ships = require('../Data/ships-data.json').ships;
    for (const [name, entry] of Object.entries(manifest)) {
      assert.equal(entry.shipSize, ships.find(s => s.name === name).shipSize, name);
    }
    for (const name of names) {
      const entry = manifest[name], b = d.beacons.find(b => b.model === entry.file);
      assert.ok(b.hullSpan >= b.padSpan, name);
      assert.ok(Math.abs(b.length - (1.4 + 3.6 * (entry.shipSize - 10) / 510)) < 1e-6, name);
    }
    const jet = d.beacons.find(b => b.model === manifest['Opal Jet'].file);
    const commander = d.beacons.find(b => b.model === manifest['Fimbul BYOS Tankship'].file);
    for (let t = 1; t <= 5; ++t) {
      const stake = d.beacons.find(b => b.key.endsWith('|s' + t + '|stake'));
      const expected = jet.padSpan + (commander.length - jet.padSpan) * (t - 1) / 4;
      assert.ok(Math.abs(stake.length - expected) < 1e-6, 'T' + t);
      assert.ok(stake.r >= stake.spanPx / 2);
    }
    assert.ok(jet.r > jet.spanPx / 2);
    assert.ok(d.beacons.filter(b => b.model).every(b => b.spinOffset < 1e-5));
    await page.waitForFunction(({key, yaw}) => window.scene.warDebug().beacons.some(b =>
      b.key === key && b.yaw > yaw + 0.1 && b.spinOffset < 1e-5), jet, {timeout: 5000});
    await page.evaluate(() => {
      window.scene.on('pick', p => { window.picked = p; });
      window.scene.warFly(0, 0, 14, 0.72, 0);
    });
    await page.waitForFunction(({key, spanPx}) => {
      const d = window.scene.warDebug();
      return d.dist < 15 && d.beacons.find(b => b.key === key).spanPx > 2 * spanPx;
    }, jet, {timeout: 5000});
    const close = await page.evaluate(key => window.scene.warDebug().beacons.find(b => b.key === key), jet.key);
    assert.ok(close.spanPx > jet.spanPx && close.hullSpan >= close.padSpan);
    assert.equal(await page.evaluate(({x, y}) => document.elementFromPoint(x, y).tagName, close), 'CANVAS');
    await page.mouse.click(close.x, close.y);
    assert.deepEqual(await page.evaluate(() => window.picked), {type: 'war', id: jet.key});
    console.log('PASS 15 painted flagships, T1-T5 stakes, hex minimum, catalogue sizing and zoomed Opal Jet selection',
      {overview: jet.spanPx, zoomed: close.spanPx});
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
