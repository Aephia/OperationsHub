// Real browser drive of the Crafting Hab Explorer. Needs the teardown skill's playwright (~/.claude/skills/teardown, npm ci).
//   node Test/crafting-hab-drive.js [--shots <dir>] [--dump]      exit 1 on any FAIL
// Builds a hab as a player would (clicks), reads what the page shows, and compares it with the placed habs on chain
// where Data/c4-live/habs-placed.json is present. --dump prints every card, gauge and table as text.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createRequire } = require('module');

const ROOT = path.join(__dirname, '..');
const req = createRequire(path.join(os.homedir(), '.claude/skills/teardown/node_modules/x.js'));
const { chromium } = req('playwright');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg' };
const arg = n => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };
const SHOTS = arg('--shots'), DUMP = process.argv.includes('--dump');

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? ': ' + JSON.stringify(detail) : ''}`); };

const server = http.createServer((q, r) => {
    const rel = decodeURIComponent(q.url.split('?')[0]);
    const p = path.join(ROOT, rel);
    if (!p.startsWith(ROOT)) { r.writeHead(403); r.end(); return; }
    fs.readFile(p, (e, b) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(b); });
});

(async () => {
    await new Promise(ok => server.listen(0, '127.0.0.1', ok));
    const port = server.address().port;
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/fonts\.g|favicon|ERR_INTERNET|net::ERR/.test(m.text())) errors.push(m.text()); });
    await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    try {
        await page.goto(`http://127.0.0.1:${port}/HubExplorer/index.html`);
        await page.waitForFunction(() => window.hubBuilder && document.querySelectorAll('.hb-card').length > 0, null, { timeout: 30000 });
        await page.evaluate(() => { localStorage.clear(); });
        await page.reload();
        await page.waitForFunction(() => window.hubBuilder && document.querySelectorAll('.hb-card').length > 0, null, { timeout: 30000 });
        const text = sel => page.evaluate(s => Array.from(document.querySelectorAll(s)).map(e => e.innerText.replace(/\s+/g, ' ').trim()), sel);
        const add = (id, n) => page.evaluate(async ([i, k]) => { for (let j = 0; j < k; j++) document.querySelector(`[data-add="${i}"]`).click(); }, [id, n || 1]);

        check('the page is titled Crafting Hab Explorer and its heading says so', (await page.title()).includes('Crafting Hab Explorer') && (await text('header h1'))[0] === 'Crafting Hab Explorer', [await page.title(), (await text('header h1'))[0]]);
        const cards = await text('.hb-card');
        if (DUMP) cards.forEach(c => console.log('   CARD ' + c));
        check('there are 21 cards and the Tier 1 hab card says it holds 65 slots and its core takes 3', cards.length === 21 && /Crafting Hab Tier 1/.test(cards[0]) && /65 slots held/i.test(cards[0]) && /takes 3 of the 65 slots: 62 left/.test(cards[0]), cards[0]);
        check('the Tier 5 hab card says 32,769', cards.some(c => /Crafting Hab Tier 5/.test(c) && /32,769 slots held/i.test(c)));
        const st = cards.filter(c => /Hab Cargo Storage/.test(c));
        check('no cargo storage card shows a job figure', st.length === 5 && st.every(c => !/\bjobs?\b/i.test(c)), st[4]);
        check('no card shows a broken figure (null, undefined, NaN) and a single job reads "1 job"', !cards.some(c => /null|undefined|NaN/.test(c)) && !cards.some(c => /\b1 jobs\b/i.test(c)), cards.filter(c => /null|undefined|NaN|\b1 jobs\b/i.test(c)).map(c => c.slice(0, 80)));
        check('the XS station card shows 1.25x speed, 2 jobs, 64 slots and its research', cards.some(c => /Hab Crafting Station XS/.test(c) && /1\.25× speed/i.test(c) && /2 jobs/i.test(c) && /64 slots taken/i.test(c) && /research first: Hab Assets \(350 ATLAS/.test(c)), cards.find(c => /Station XS/.test(c)));
        check('nothing on the page says a tier consumes the previous one', !(await page.evaluate(() => document.body.innerText)).match(/consumes the previous|eats the previous/i));

        // build: Tier 1 + 7 XXS, then an 8th
        await add('hab-t1'); await add('hab-crafting-station-xxs', 7);
        let gauges = await text('.hb-gauge');
        if (DUMP) gauges.forEach(g => console.log('   GAUGE ' + g));
        check('Tier 1 + 7 XXS stations: the slot gauge reads 59 / 65 with 6 free, jobs 8', /Slots 59 \/ 65/i.test(gauges[0]) && /6 free/.test(gauges[0]) && /Jobs 8/i.test(gauges[2]) && !(await page.evaluate(() => document.querySelector('.hb-gauge').classList.contains('over'))), gauges);
        await add('hab-crafting-station-xxs', 1);
        gauges = await text('.hb-gauge');
        check('an 8th XXS station: 67 / 65, the gauge is marked over by 2', /Slots 67 \/ 65/i.test(gauges[0]) && /over by 2/.test(gauges[0]) && await page.evaluate(() => document.querySelector('.hb-gauge').classList.contains('over')), gauges[0]);
        const notes = await text('#hbPlan .rx-note');
        if (DUMP) notes.forEach(n => console.log('   NOTE ' + n));
        check('the plan says what takes the slots (the core named), where the figures come from, and the research asked for', notes.some(n => /the hab's own core building \(3\)/.test(n) && /8 × Hab Crafting Station XXS \(8 each\)/.test(n) && /chain's hab tables, read \d{4}-\d\d-\d\d/.test(n)) && notes.some(n => /Research this build asks for: Hab Assets/.test(n)), notes);
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'hab-builder.png'), fullPage: false });

        // a second core building, as two placed Tier 1 habs have: set the quantity on the hab row
        await page.evaluate(() => document.querySelector('[data-plan-clear]').click());
        await add('hab-t1');
        await page.fill('#hbPlan input[data-qty="hab-t1"]', '2');
        await page.dispatchEvent('#hbPlan input[data-qty="hab-t1"]', 'change');
        gauges = await text('.hb-gauge');
        const note2 = (await text('#hbPlan .rx-note')).join(' ');
        if (DUMP) { gauges.forEach(g => console.log('   GAUGE2 ' + g)); console.log('   NOTE2 ' + note2); }
        check('two core buildings in a Tier 1 hab read as on chain (6 / 65, storage 2,000, jobs 2) and the page says two cores, not cargo storage', /Slots 6 \/ 65/i.test(gauges[0]) && /Storage 2,000/i.test(gauges[1]) && /2,000 from the hab's 2 core buildings \+ 0 from cargo storage/.test(gauges[1]) && /Jobs 2/i.test(gauges[2]) && /2 × the hab's core building \(3 each\)/.test(note2), gauges.slice(0, 3));

        // a real hab: Tier 2 + 7 XS + 6 T2 storage (one of the placed habs on chain: 468 / 487, 15 jobs, 11,000 storage)
        await page.evaluate(() => document.querySelector('[data-plan-clear]').click());
        await add('hab-t2'); await add('hab-crafting-station-xs', 7); await add('hab-cargo-storage-t2', 6);
        gauges = await text('.hb-gauge');
        check('Tier 2 + 7 XS stations + 6 T2 storage reads as that placed hab does on chain: 468 / 487, storage 11,000, jobs 15', /Slots 468 \/ 487/i.test(gauges[0]) && /Storage 11,000/i.test(gauges[1]) && /Jobs 15/i.test(gauges[2]), gauges);
        check('the build survives a reload', await (async () => { await page.reload(); await page.waitForFunction(() => document.querySelectorAll('.hb-gauge').length > 0, null, { timeout: 30000 }); return /Slots 468 \/ 487/i.test((await text('.hb-gauge'))[0]); })());

        // ladders
        await page.click('.nav-tab[data-tab="analytics"]');
        await page.waitForFunction(() => document.querySelectorAll('#analyticsContent .an-table').length > 0, null, { timeout: 15000 });
        const rows = await text('#analyticsContent .an-table tr');
        if (DUMP) rows.forEach(r => console.log('   ROW ' + r));
        check('Ladders: the slots row reads 65 / 487 / 2,049 / 8,193 / 32,769 and the core row 3 / 62 ... 40 / 32,729', rows.some(r => /^Slots it holds 65 487 2,049 8,193 32,769$/.test(r)) && rows.some(r => /^Its core building takes \/ left over 3 \/ 62 8 \/ 479 15 \/ 2,034 25 \/ 8,168 40 \/ 32,729$/.test(r)), rows.filter(r => /Slots it holds|core building/.test(r)));
        check('Ladders: the fit table says 7 XXS stations fit a Tier 1 hab for 8 jobs, and no XS', rows.some(r => /^XXS stations .*7 fit · 8 jobs 6 slots left/.test(r)) && !rows.some(r => /\b1 slots left/.test(r)) && rows.some(r => /^XS stations .*none fits 7 fit · 15 jobs/.test(r)), rows.filter(r => /stations \(/.test(r)).map(r => r.slice(0, 110)));
        check('Ladders: cargo storage has no job row', !rows.some(r => /job bonus/i.test(r)));
        const proof = (await text('#analyticsContent .an-section:last-of-type .an-head'))[0] || '';
        if (DUMP) console.log('   PROOF ' + proof);
        check('Ladders: the page says where the figures come from, and that counting the core is read from placed habs (7 XXS, not 8), not stated by the tables', /chain's hab tables, read \d{4}-\d\d-\d\d/.test(proof) && /not in those tables/.test(proof) && /no Tier 1 hab holds more than 7 XXS stations \(\d+ of \d+ stop there\) although 8 would fit/.test(proof) && /what players built, not a statement by the game/.test(proof), proof.slice(0, 260));
        check('Ladders: the station sentence says "among stations", and the second core is named under the fit table', /Among stations, a small one gives the most jobs per slot/.test(await page.evaluate(() => document.querySelector('#analyticsContent').innerText)) && /more than one core building \(\d+ placed habs? do/.test(await page.evaluate(() => document.querySelector('#analyticsContent').innerText)));
        check('no horizontal scroll on either tab at 1600 px', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'hab-ladders.png'), fullPage: true });

        // the evidence sentence reads its counts: serve the data file with the counts turned against the rules
        const dataSrc = fs.readFileSync(path.join(ROOT, 'Data/crafting-hab-chain-data.js'), 'utf8');
        const p2 = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
        await p2.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
        await p2.route(/crafting-hab-chain-data\.js/, r => r.fulfill({ contentType: 'text/javascript', body: dataSrc.replace('"overCapacityCountingCore":0', '"overCapacityCountingCore":3').replace('"moreFreeJobsThanCoreAndStationsGive":0', '"moreFreeJobsThanCoreAndStationsGive":4') }));
        await p2.goto(`http://127.0.0.1:${port}/HubExplorer/index.html`);
        await p2.waitForFunction(() => window.hubBuilder && document.querySelectorAll('.hb-card').length > 0, null, { timeout: 30000 });
        await p2.click('.nav-tab[data-tab="analytics"]');
        await p2.waitForFunction(() => document.querySelectorAll('#analyticsContent .an-table').length > 0, null, { timeout: 15000 });
        const turned = await p2.evaluate(() => document.querySelector('#analyticsContent').innerText);
        check('with the placed-hab counts turned against the rules the page says so (3 over, 4 with an unexplained job) and no longer says none is over', dataSrc.includes('"overCapacityCountingCore":0') && /do NOT agree with this page's rules \(3 over their slots with the core counted, 4 with a job/.test(turned) && !/none is over its slots/.test(turned), (turned.match(/Where these figures[^]{0,260}/i) || [''])[0].slice(0, 200));
        // the chain table missing: no caption may still speak for the chain
        await p2.unroute(/crafting-hab-chain-data\.js/);
        await p2.route(/crafting-hab-chain-data\.js/, r => r.fulfill({ status: 404, body: '' }));
        await p2.goto(`http://127.0.0.1:${port}/HubExplorer/index.html`);
        await p2.waitForFunction(() => window.hubBuilder && document.querySelectorAll('.hb-card').length > 0, null, { timeout: 30000 });
        const bare = await p2.evaluate(() => document.querySelector('#explorerTab').innerText);
        await p2.click('.nav-tab[data-tab="analytics"]');
        await p2.waitForFunction(() => document.querySelectorAll('#analyticsContent .an-table').length > 0, null, { timeout: 15000 });
        const bareL = await p2.evaluate(() => document.querySelector('#analyticsContent').innerText);
        check('without the chain table the page says it shows the export, and no caption claims the chain (no "adds no job", no "what the hab holds", no core sentence)', /chain's hab figures could not be loaded/i.test(bare) && !/adds no job/i.test(bare) && !/what the hab holds/i.test(bare) && !/core building/i.test(bare + bareL) && !/chain's hab tables, read/.test(bare + bareL), bare.slice(0, 160));
        await p2.close();

        // landing page and guide
        await page.goto(`http://127.0.0.1:${port}/index.html`);
        await page.waitForSelector('[data-module="hubExplorer"]', { timeout: 30000 });
        check('the landing card is named Crafting Hab Explorer and nothing on the landing page says Hub Explorer', (await page.evaluate(() => document.body.innerText)).includes('Crafting Hab Explorer') && !/Hub Explorer/.test(await page.evaluate(() => document.body.innerText)));
        await page.evaluate(() => document.querySelector('[data-module="hubExplorer"]').click());
        await page.waitForTimeout(400);
        const guide = await page.evaluate(() => document.body.innerText);
        check('its Module Guide opens with the new name and the chain slot figures', /Crafting Hab Explorer/.test(guide) && /65 \/ 487 \/ 2,049 \/ 8,193 \/ 32,769/.test(guide));
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'landing-guide.png') });
        check('no page errors', errors.length === 0, errors.slice(0, 3));
    } catch (e) { check('the drive ran to the end', false, String(e && e.message || e).slice(0, 300)); }
    await browser.close(); server.close();
    console.log(`${pass} PASS, ${fail} FAIL`);
    process.exit(fail ? 1 : 0);
})();
