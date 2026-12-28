// On-demand reading. Only fixed public paths are fetched, never map or player data.
(() => {
    'use strict';
    const base = 'https://joseeduardonoot.github.io/star-atlas-lore/';
    const pages = window.C4LorePages;
    const cache = new Map();
    const element = (tag, text) => {
        const node = document.createElement(tag);
        if (text != null) node.textContent = text;
        return node;
    };
    const button = (text, fn) => {
        const b = element('button', text);
        b.onclick = fn;
        return b;
    };
    const known = path => Object.hasOwn(pages, path) && /^[a-z0-9_/]+\/$/.test(path);
    const allowed = new Set('P EM STRONG B I S DEL BR HR BLOCKQUOTE PRE CODE UL OL LI DL DT DD H1 H2 H3 H4 H5 H6 TABLE THEAD TBODY TFOOT TR TD TH SUP SUB DETAILS SUMMARY'.split(' '));
    const forbidden = new Set('SCRIPT STYLE IFRAME OBJECT SVG MATH FORM TEMPLATE NOSCRIPT'.split(' '));
    const artRules = [
        [/ocean|abyss|underwater|bathyria|aquatic|sunken/i, 'ocean'],
        [/garden|forest|eden|sanctuary|flora|agriculture/i, 'garden'],
        [/trade|market|commerce|diplomacy|merchants|station|capital/i, 'market'],
        [/military|defense|defence|fleet|shipyard|fortress|bastion|army/i, 'fleet'],
        [/war\b|siege|battle|invasion|catastrophe/i, 'ruin'],
        [/birth|temple|elder|conscience|ioki/i, 'spire'],
        [/migration|voyage|exodus|serene/i, 'ark'],
        [/nebula|celestial|orbit|stellar/i, 'twins'],
        [/neuno|parasite/i, 'living'],
        [/coral|biodiversity|wildlife/i, 'coral']
    ];
    function illustration(title) {
        return artRules.find(([test]) => test.test(title))?.[1];
    }
    function picture(art, title) {
        const b = element('button'), img = element('img');
        b.dataset.art = art;
        b.className = 'folio-art';
        img.src = 'lore/' + art + '.webp';
        img.alt = title + ' · thematic concept art';
        img.loading = 'lazy';
        img.width = 1672;
        img.height = 941;
        b.append(img, element('span','Concept art  ⤢'));
        return b;
    }

    // Parse in an inert template. Reconstruct the reading surface from plain text and
    // allowed semantic elements. Never import wiki nodes, attributes, CSS or URLs.
    function cleanText(text) {
        return text.replaceAll('\u00e2\u20ac\u201d', '\u2014')
            .replaceAll('\u00e2\u20ac\u201c', '\u2013').replaceAll('\u00e2\u2020\u2019', '\u2192');
    }
    function read(html, path, follow) {
        const inert = document.createElement('template');
        inert.innerHTML = html;
        const article = inert.content.querySelector('article');
        if (!article?.querySelector('h1')) throw Error('Missing article');
        const headings = [], body = element('div');
        body.className = 'folio-body';
        function copy(node, parent) {
            if (node.nodeType === 3) { parent.append(cleanText(node.data)); return; }
            const tag = node.tagName;
            if (!tag || forbidden.has(tag) || node.classList.contains('headerlink')) return;
            if (tag === 'A') {
                const label = cleanText(node.textContent);
                let url;
                try { url = new URL(node.getAttribute('href') || '', base + path); } catch {}
                const target = url?.href.startsWith(base) && url.pathname.slice(new URL(base).pathname.length);
                if (target && known(target)) {
                    const a = element('a', label);
                    a.href = base + target;
                    a.rel = 'noreferrer';
                    a.onclick = e => { e.preventDefault(); follow(target, url.hash.slice(1)); };
                    parent.append(a);
                } else parent.append(label);
                return;
            }
            const dest = allowed.has(tag) ? element(tag) : parent;
            if (dest !== parent) {
                if (tag === 'TABLE') {
                    const wrap = element('div');
                    wrap.className = 'folio-table';
                    wrap.tabIndex = 0;
                    wrap.append(dest);
                    parent.append(wrap);
                } else parent.append(dest);
            }
            if (/^H[1-6]$/.test(tag)) headings.push({node:dest, id:node.id, level:Number(tag[1])});
            node.childNodes.forEach(n => copy(n, dest));
        }
        article.childNodes.forEach(n => copy(n, body));
        const used = new Set();
        let previous = -4, activeArt = '', system = '';
        const portrait = {'species/ustur/':3,'species/mierese/':160,'species/punaab/':161,'species/human/':1,'species/sogmian/':12}[path];
        if (portrait) {
            const pic = picture(portrait, pages[path]);
            pic.classList.add('folio-portrait');
            pic.querySelector('span').textContent = 'Star Atlas crew #' + portrait;
            pic.querySelector('img').alt = pages[path] + ' crew #' + portrait;
            headings[0].node.after(pic);
        }
        headings.forEach(({node}, i) => {
            const title = node.textContent.trim(), art = illustration(title);
            if (headings[i].level <= 2) system = headings[i].id.match(/^the-([a-z]+)-system-css-/)?.[1] || '';
            headings[i].system = system;
            if (art) activeArt = art;
            headings[i].art = activeArt;
            if (i && art && !used.has(art) && i - previous >= 3) {
                used.add(art);
                previous = i;
                node.after(picture(art, title));
            }
        });
        return {headings, body};
    }

    window.createLoreReader = (root, navigate, focusSystem) => {
        const $ = sel => root.querySelector(sel);
        const scroll = $('.lore-scroll'), reader = $('#loreReader'), menu = $('#loreMenu');
        const source = element('a', 'Star Atlas Lore Wiki ↗');
        source.target = '_blank';
        source.rel = 'noopener noreferrer';
        const jump = element('select');
        jump.setAttribute('aria-label','Jump to a section');
        const controls = element('div');
        controls.className = 'folio-controls';
        const content = element('div'), shelf = element('div');
        shelf.className = 'folio-library';
        shelf.hidden = true;
        const search = element('input');
        search.type = 'search';
        search.placeholder = 'Search titles, factions, species…';
        search.setAttribute('aria-label','Search wiki titles');
        const results = element('div');
        const category = element('select');
        category.setAttribute('aria-label','Wiki category');
        category.add(new Option('All topics',''));
        for (const topic of new Set(Object.keys(pages).map(p => p.split('/')[0]))) {
            category.add(new Option(topic[0].toUpperCase()+topic.slice(1), topic));
        }
        shelf.append(search,category,results);
        let request, current, headings = [], cover, stack = [];
        const top = node => {
            scroll.scrollTop += node.getBoundingClientRect().top - scroll.getBoundingClientRect().top -
                (node === reader ? 0 : controls.offsetHeight + 10);
        };
        const back = button('← Back', () => {
            const old = stack.pop();
            if (old) load(old.path, '', true, old.offset);
        });
        const openShelf = button('Library', () => {
            shelf.hidden = !shelf.hidden;
            if (!shelf.hidden) { filter(); search.focus(); }
        });
        function filter() {
            const query = search.value.trim().toLowerCase();
            results.replaceChildren();
            for (const [path,title] of Object.entries(pages)) {
                if (category.value && !path.startsWith(category.value+'/')) continue;
                if (!(title+' '+path).toLowerCase().includes(query)) continue;
                const row = button(title, () => follow(path));
                row.append(element('small', path.split('/')[0]));
                results.append(row);
            }
            if (!results.childElementCount) results.textContent = 'No matching titles.';
        }
        category.onchange = search.oninput = filter;
        menu.append(button('Full account', () => { shelf.hidden = true; top(reader); }),
            button('Crew', () => { shelf.hidden = true; top($('.lore-crew')); }), openShelf);
        menu.after(shelf);
        controls.append(back, jump, button('↑', () => { scroll.scrollTop = 0; }));
        controls.lastChild.setAttribute('aria-label','Return to chapter cover');
        reader.append(controls,source,content);
        function go(h) {
            if (!h) return;
            jump.value = headings.indexOf(h);
            top(h.node);
            if (h.system) focusSystem(h.system);
            syncSection();

        }
        // Only inspect headings on scroll. Binary search keeps long reference pages cheap.
        function syncSection() {
            if (!headings.length) return;
            const line = scroll.getBoundingClientRect().top + controls.offsetHeight + 18;
            let lo = 0, hi = headings.length;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (headings[mid].node.getBoundingClientRect().top <= line) lo = mid + 1;
                else hi = mid;
            }
            const inArticle = reader.getBoundingClientRect().bottom > line && lo > 0;
            const active = inArticle ? headings[lo-1] : null;
            if (document.activeElement !== jump) jump.selectedIndex = Math.max(0, lo-1);
            const sky = $('#loreSky'), scene = active?.art ? 'url("lore/'+active.art+'.webp")' : cover;
            if (sky.style.backgroundImage !== scene) sky.style.backgroundImage = scene;
        }
        scroll.addEventListener('scroll', syncSection, {passive:true});
        jump.onchange = () => go(headings[Number(jump.value)]);
        function follow(path, fragment = '') {
            shelf.hidden = true;
            if (path === current && headings.length) {
                go(headings.find(h => h.id === fragment) || headings[0]);
                return;
            }
            if (navigate(path, fragment)) return;
            stack.push({path:current, offset:scroll.scrollTop});
            load(path, fragment, true);
        }
        async function load(path, fragment, reveal, offset) {
            if (!known(path)) return;
            request?.abort();
            const controller = request = new AbortController();
            current = path;
            headings = [];
            back.hidden = !stack.length;
            source.href = base + path;
            jump.replaceChildren(new Option('Loading sections…'));
            content.replaceChildren(element('p','Opening ' + pages[path] + '…'));
            if (reveal) top(reader);
            const timer = setTimeout(() => controller.abort(), 18000);
            try {
                let html = cache.get(path);
                if (!html) {
                    const res = await fetch(base+path, {credentials:'omit', referrerPolicy:'no-referrer',
                        redirect:'error', signal:controller.signal});
                    if (!res.ok) throw Error('HTTP '+res.status);
                    html = await res.text();
                }
                if (controller !== request || !root.isConnected) return;
                const data = read(html, path, follow);
                cache.set(path, html);
                if (cache.size > 6) cache.delete(cache.keys().next().value);
                content.replaceChildren(data.body);
                headings = data.headings;
                jump.replaceChildren(...headings.map(({node,level}, i) =>
                    new Option('· '.repeat(Math.max(0,level-2))+node.textContent.trim(), i)));
                const dest = fragment && headings.find(h => h.id === fragment || h.id.startsWith(fragment+'-'));
                if (dest) go(dest);
                else if (offset != null) scroll.scrollTop = offset;
                else if (reveal) top(reader);
                syncSection();
            } catch {
                if (request !== controller) return;
                jump.replaceChildren(new Option('Article unavailable'));
                content.replaceChildren(element('p','The wiki could not be reached. The map, summaries and crew remain available.'),
                    button('Retry', () => load(path,fragment,true)));
            } finally { clearTimeout(timer); }
        }
        return {
            region(path, fragment) {
                cover = $('#loreSky').style.backgroundImage;
                stack = [];
                shelf.hidden = true;
                load(path, fragment, !!fragment);
            },
            follow,
            close() { request?.abort(); request = null; }
        };
    };
})();
