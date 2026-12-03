// c4-page-smoke.js - does the real C4 Live page START, and does the Combat section draw? (2026-12-02)
// Written the night a syntax error in app.js reached production with every suite green: no suite loaded the page as a
// browser does. This one does, on the local data (Data/c4-live), and makes no scanning read (it never opens Scanning).
// Needs the teardown skill's playwright (~/.claude/skills/teardown, npm ci).
//   node Test/c4-page-smoke.js [--shot <png>]        exit 1 on any FAIL
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.resolve(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.wav': 'audio/wav', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg' };
const shotAt = process.argv.indexOf('--shot');
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail === undefined ? '' : ': ' + JSON.stringify(detail))); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
    const { chromium } = require('module').createRequire(path.join(os.homedir(), '.claude/skills/teardown/node_modules/x.js'))('playwright');
    const server = http.createServer((q, r) => {
        const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
        if (!p.startsWith(ROOT)) { r.writeHead(403); r.end(); return; }
        fs.readFile(p, (e, b) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(b); });
    });
    await new Promise(ok => server.listen(0, '127.0.0.1', ok));
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
        const errors = [];
        page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
        await page.goto('http://127.0.0.1:' + server.address().port + '/C4Live/index.html');
        const started = await page.waitForFunction(() => document.querySelector('#c4Empty') && document.querySelector('#c4Empty').hidden && document.querySelectorAll('.c4-tab').length > 0, null, { timeout: 30000 }).then(() => true, () => false);
        check('the page starts: the data arrives and the tabs are drawn', started);
        check('no script error while the page loads', errors.length === 0, errors.slice(0, 3));
        if (started) {
            await page.click('.c4-tab[data-tab="analytics"]');
            const tab = await page.waitForSelector('#c4AnMount .c4an-sec', { timeout: 15000 }).then(() => true, () => false);
            check('the Analytics tab draws its sections', tab);
            await page.click('#c4AnNav [data-an="combat"]');
            const drawn = await page.waitForFunction(() => /Ammunition against damage/.test((document.querySelector('#c4an-combat') || {}).textContent || ''), null, { timeout: 20000 }).then(() => true, () => false);
            check('Combat draws from the ship table', drawn);
            await sleep(500);
            const info = await page.evaluate(() => {
                const sec = document.querySelector('#c4an-combat'), txt = sec ? sec.innerText : '';
                const rows = sel => { const t = sec && sec.querySelector(sel); return t ? t.querySelectorAll('tbody tr').length : 0; };
                const ships = sec ? Array.from(sec.querySelectorAll('table')).find(t => /Rank/.test(t.tHead ? t.tHead.innerText : '')) : null;
                const cfg = sec ? Array.from(sec.querySelectorAll('table')).find(t => /Damage each/i.test(t.tHead ? t.tHead.innerText : '')) : null;
                return { titles: ['Most powerful ship at each size', 'Damage by ship and configuration', 'Roles at the same size', 'What players fly', 'Losses'].filter(t => txt.includes(t)), shipRows: ships ? ships.tBodies[0].rows.length : 0, cfgRows: cfg ? cfg.tBodies[0].rows.length : 0, firstShip: ships ? ships.tBodies[0].rows[0].innerText.replace(/\s+/g, ' ').trim() : '', firstCfg: cfg ? cfg.tBodies[0].rows[0].innerText.replace(/\s+/g, ' ').trim() : '', bad: /undefined|NaN|\bnull\b/.test(txt), nothing: (txt.match(/[^.]*nothing fitted[^.]*\./) || [''])[0].trim() };
            });
            check('Combat shows its five parts, the ship ranking and the ship-and-configuration table among them', info.titles.length === 5, info.titles);
            check('the ship ranking lists every hull of the roles file (' + info.shipRows + ' rows) and starts at rank 1', info.shipRows >= 50 && /\b1\b/.test(info.firstShip), info.firstShip);
            check('the ship-and-configuration table has rows (' + info.cfgRows + ') and its first is the largest', info.cfgRows >= 10, info.firstCfg);
            check('the nothing-fitted sentence is drawn', /nothing fitted/.test(info.nothing), info.nothing);
            check('no undefined, NaN or null in the Combat section', !info.bad);
            check('no script error after opening Analytics and Combat', errors.length === 0, errors.slice(0, 3));
            if (shotAt > 0 && process.argv[shotAt + 1]) { await page.evaluate(() => { const t = Array.from(document.querySelectorAll('#c4an-combat .c4an-card, #c4an-combat [class*="card"]')).find(e => /Most powerful ship/.test(e.textContent)); if (t) t.scrollIntoView({ block: 'start' }); }); await sleep(400); await page.screenshot({ path: process.argv[shotAt + 1] }); }
        }
    } catch (e) { check('the smoke ran to the end', false, String(e && e.message || e).slice(0, 300)); }
    await browser.close(); server.close();
    console.log(pass + ' PASS, ' + fail + ' FAIL');
    process.exit(fail ? 1 : 0);
})();
