// Start a local OperationsHub HTTP server on 127.0.0.1:8000 before running this check.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(path.join(require('node:os').homedir(), '.claude/skills/teardown/node_modules/playwright'));
const { systems } = require('../Data/c4-live/latest.json');

(async () => {
    const browser = await chromium.launch({args:['--enable-unsafe-swiftshader']});
    try {
        const page = await browser.newPage({ viewport:{width:1000,height:720}, reducedMotion:'reduce' });
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        const origin = 'http://127.0.0.1:8000';
        const wiki = 'https://joseeduardonoot.github.io/star-atlas-lore/';
        const requests = [];
        await page.route('**/*', r => {
            const url = r.request().url();
            if (new URL(url).origin === origin) return r.continue();
            if (!url.startsWith(wiki)) return r.abort();
            requests.push(url);
            assert.equal(r.request().headers().referer, undefined);
            if (!url.endsWith('c4_lore_layer/') && !url.endsWith('species/ustur/')) return r.abort();
            const body = url.endsWith('species/ustur/') ? '<article><h1>Ustur</h1><p>Origins</p></article>' :
                '<article><h1>Exodus</h1><h2 id="the-bastion-system-css-mud-core-02">Bastion</h2>' +
                '<script>window.unsafe=true</script><h3>Overview</h3><p onclick="bad()">Fleet</p>' +
                '<a href="../../species/ustur/">Ustur</a><table><tr><td>Fortification</td></tr></table>' +
                '<a href="https://example.org/">Offsite</a></article>';
            return r.fulfill({body,contentType:'text/html',headers:{'Access-Control-Allow-Origin':'*'}});
        });
        await page.goto(origin + '/C4Live/?lore=Neuno');
        await page.waitForSelector('#lorePins .chosen:visible');
        assert.equal(await page.textContent('.lore-picture strong'), 'Neuno');
        for (const [width, expected] of [[700,487.5],[1440,636.48],[1920,741],[1000,487.5]]) {
            await page.setViewportSize({width,height:720});
            const reader = await page.locator('#lorePanel').boundingBox();
            assert.ok(Math.abs(reader.width - expected) < 1, JSON.stringify(reader));
            const pins = await page.locator('#lorePins').boundingBox();
            const controls = await page.locator('.lore-tools').boundingBox();
            assert.ok(Math.abs(pins.x + pins.width - reader.x) < 1);
            assert.ok(controls.x + controls.width <= reader.x);
        }
        await page.waitForSelector('#loreReader button:text("Retry")');
        const entries = await page.evaluate(() => window.C4Stories);
        const regions = new Set();
        for (const [name] of entries) {
            const matches = systems.filter(s => s.n === name);
            assert.equal(matches.length, 1, name);
            regions.add(matches[0].r);
        }
        assert.equal(regions.size, entries.length);
        const result = await page.evaluate(async () => {
            const chapters = [], urls = new Set();
            for (let i=0; i<window.C4Stories.length; i++) {
                document.querySelector('#loreNext').click();
                chapters.push(document.querySelector('.lore-picture strong').textContent);
                for (const el of document.querySelectorAll('[data-person]')) {
                    el.click();
                    for (const img of document.querySelectorAll('#lore img[src]')) urls.add(img.src);
                }
            }
            await Promise.all([...urls].map(src => { const img = new Image(); img.src = src; return img.decode(); }));
            return {chapters, images:urls.size};
        });
        assert.deepEqual(result.chapters, entries.map((_,i) => entries[(i+2)%entries.length][0]));
        assert.ok(result.images >= 16);
        await page.evaluate(() => document.querySelector('#lorePins .chosen').click());
        await page.evaluate(() => [...document.querySelectorAll('#lorePins button')].find(b => b.textContent === 'Bastion').click());
        await page.waitForSelector('.folio-body table');
        assert.equal(await page.textContent('#lorePins .chosen'), 'Bastion');
        assert.equal(await page.textContent('.folio-body td'), 'Fortification');
        assert.equal(await page.locator('.folio-body script,.folio-body [onclick],.folio-body a[href*=example]').count(), 0);
        await page.click('.folio-body a');
        await page.waitForSelector('.folio-body h1:text("Ustur")');
        await page.click('.folio-controls button:first-child');
        await page.waitForSelector('.folio-body h1:text("Exodus")');
        await page.click('#loreMenu button:last-child');
        await page.fill('.folio-library input','convergence war');
        assert.ok(await page.locator('.folio-library button').count());
        await page.click('#loreMenu button:last-child');
        await page.click('.folio-controls button:last-child');
        assert.ok(requests.some(url => url.endsWith('species/ustur/')));
        await page.click('.lore-picture');
        await page.waitForSelector('dialog[open]');
        await page.keyboard.press('Escape');
        assert.ok(await page.isVisible('#lorePanel'));
        await page.keyboard.press('Escape');
        assert.ok(await page.isVisible('#c4Dock'));
        await page.setViewportSize({width:390,height:844});
        await page.click('#loreOpen');
        await page.selectOption('#loreList','2');
        await page.waitForSelector('#lorePins .chosen:visible');
        assert.equal(await page.textContent('.lore-picture strong'), 'Eternity');
        assert.equal(await page.locator('#lore a[href^="eternity/"]').count(),0);
        const panel = await page.locator('#lorePanel').boundingBox();
        assert.ok(panel.y > 200 && panel.x >= 0 && panel.width <= 390);
        await page.click('#loreClose');
        assert.ok(await page.isVisible('#c4Dock'));
        assert.deepEqual(errors, []);
        console.log('OK', regions.size, 'chapters,', result.images, 'images, desktop and mobile');
    } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
