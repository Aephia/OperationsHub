(() => {
    'use strict';
    const wiki = 'https://joseeduardonoot.github.io/star-atlas-lore/';
    const species = [
        ['Human', 1, 14, 'Descendants of the travelers aboard the Serene, humans remember the Photoli Ahr as the guide who led them away from Earth.'],
        ['Mierese', 160, 163, 'Mierese storytellers carry history by voice. Each has three names. Their slender frames and lavender skin distinguish them from the other people of the Consortium.'],
        ['Ustur', 3, 4, 'Beneath the plates of an Ustur is a core. The Elder Conscience connects individuals while allowing each a private mental space.'],
        ['Punaab', 161, 27, 'These small mammals stand well below a human waist. High Punaab merchants and Profound Punaab makers follow different traditions. Both have kin seeking another life in Communion.'],
        ['Sogmian', 12, 165, 'Sogmian warriors inherit a tradition of law and philosophy associated with Segal the Wise. The fall of House Akalma still divides their history.']
    ];
    const root = document.getElementById('lore');
    const $ = sel => root.querySelector(sel);
    const link = (path, label) => `<a href="${wiki}${path}/" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;
    const portraits = (id, name) => `<button data-art="${id}" aria-label="Enlarge ${name} crew #${id}"><img src="lore/${id}.webp" alt="${name} crew #${id}"><small>#${id}</small></button>`;

    window.C4Lore = {
        get active() { return !root.hidden; },
        open(systems, scene, done, chapter) {
            const byName = new Map(systems.map(s => [s.n, s]));
            const entries = window.C4Stories.filter(([name]) => byName.has(name));
            if (!entries.length) return;
            const anchors = entries.map(([name]) => byName.get(name));
            const paths = entries.map(([name,,,,path]) => 'geography/'+(path || 'sectors/'+name.toLowerCase().replace(/[ -]/g,'_'))+'/');
            const subSystems = ['Ecclesia','Bastion','Forum','Oasis','Laboris','Vigil','Dosk','Maharog','Eskri','Akenari','Ohravim','Segalir'];
            const sites = anchors.concat(subSystems.map(n => byName.get(n)).filter(s => s && anchors.some(a => a.r === s.r)));
            let index = 0, selected = 0, frame, person;
            document.body.classList.add('lore-on');
            root.hidden = false;
            root.innerHTML = `
                <div id="loreSky"></div><div id="lorePins"></div>
                <div class="lore-tools"><button id="loreExit">← C4 Live</button><button id="loreWide">Galaxy</button></div>
                <aside id="lorePanel" aria-label="Lore chapters">
                    <header><small>GALIA &nbsp; / &nbsp; LORE ATLAS</small><button id="loreClose" aria-label="Close lore">×</button></header>
                    <nav><button id="loreBack" aria-label="Previous chapter">‹</button>
                    <select id="loreList" aria-label="Choose a chapter">${entries.map(([n], i) => `<option value="${i}">${String(i + 1).padStart(2, '0')}  ·  ${n}</option>`).join('')}</select>
                    <button id="loreNext" aria-label="Next chapter">›</button></nav>
                    <div id="loreMenu"></div>
                    <div class="lore-scroll">
                        <article aria-live="polite"></article>
                        <section id="loreReader" aria-label="Wiki reader"></section>
                        <section class="lore-crew"><small>PEOPLES OF GALIA</small><div class="lore-tabs">${species.map(([n,id],i) => `<button data-person="${i}"><img src="lore/${id}.webp" alt="">${n}</button>`).join('')}</div>
                        <div id="loreBio"></div></section>
                        <footer>Stories adapted from ${link('geography','Star Atlas Lore Wiki')}. AI concept scenes illustrate shared themes. Crew portraits from Star Atlas.</footer>
                    </div>
                </aside>
                <dialog><button aria-label="Close enlarged image">×</button><img alt=""><p></p></dialog>`;
            const pins = sites.map((s, i) => {
                const b = document.createElement('button');
                b.textContent = s.n;
                b.onclick = () => visit(i);
                b.tabIndex = -1; // keyboard selection is available in the chapter list
                $('#lorePins').append(b);
                return b;
            });
            function focus(i) {
                if (i < 0) return;
                selected = i;
                pins.forEach((b,j) => b.classList.toggle('chosen', j === i));
                scene?.focusPoint(sites[i].x, sites[i].y, i >= entries.length ? 9 : 3.6);
            }
            function visit(i) {
                if (i < entries.length) return show(i);
                const parent = anchors.findIndex(a => a.r === sites[i].r);
                show(parent, 'the-' + sites[i].n.toLowerCase() + '-system-css', i);
            }
            const reader = window.createLoreReader(root, (path, fragment) => {
                const i = paths.indexOf(path);
                if (i < 0) return false;
                show(i, fragment);
                if (!fragment) $('#loreMenu button').click();
                return true;
            }, name => {
                const i = sites.findIndex(s => s.n.toLowerCase() === name);
                if (i >= 0 && i !== selected) focus(i);
            });
            function project() {
                if (!scene?.mapScreen) return;
                const w = $('#lorePins').clientWidth, h = $('#lorePins').clientHeight;
                const used = [];
                // Give the selected marker priority, then suppress overlapping labels.
                for (let k = -1; k < pins.length; k++) {
                    if (k === selected) continue;
                    const i = k < 0 ? selected : k, s = sites[i], b = pins[i];
                    const [x, y] = scene.mapScreen(s.x, s.y) || [-1, -1];
                    const width = 26 + s.n.length * 8;
                    const left = x + 12 + width < w ? x + 12 : x - width - 10;
                    b.hidden = x < 10 || y < 14 || x > w - 10 || y > h - 15 ||
                        (y < 72 && x < 230) || used.some(r => Math.abs(r.y - y) < 34 && Math.min(x, left) < r.end && Math.max(x + 10, left + width) > r.start);
                    if (b.hidden) continue;
                    used.push({start: Math.min(x, left) - 14, end: Math.max(x + 10, left + width), y});
                    b.style.transform = `translate(${x}px,${y}px)`;
                    b.style.setProperty('--shift', (left - x) + 'px');
                }
                frame = requestAnimationFrame(project);
            }
            function bio(i) {
                person = i;
                const [n,a,b,copy] = species[i];
                root.querySelectorAll('[data-person]').forEach((el,k) => el.setAttribute('aria-pressed', k === i));
                $('#loreBio').innerHTML = `<div>${portraits(a,n)}${portraits(b,n)}</div><div><p>${copy}</p><button data-history="${n.toLowerCase()}">${n} history</button></div>`;
            }
            function show(i, fragment = '', site) {
                index = (i + entries.length) % entries.length;
                const [name, art, title, text] = entries[index];
                $('#loreList').value = index;
                $('#loreSky').style.backgroundImage = `url("lore/${art}.webp")`;
                focus(site ?? index);
                $('article').innerHTML = `<button class="lore-picture" data-art="${art}" aria-label="Enlarge concept art">
                    <img src="lore/${art}.webp" alt="${title} · thematic concept art"><span>⤢</span>
                    <strong>${name}</strong></button>
                    <div class="lore-copy"><small>REGIONAL HISTORY &nbsp; / &nbsp; ${index+1} OF ${entries.length}</small>
                    <h2>${title}</h2><p>${text}</p></div>`;
                bio(index < 3 ? index : /Segal|Vega Fall|Akalma/.test(name) ? 4 : name === 'Communion' ? 3 : art === 'spire' ? 2 : person ?? 0);
                $('.lore-scroll').scrollTop = 0;
                reader.region(paths[index], fragment);
            }
            const dialog = $('dialog');
            const exit = () => {
                reader.close();
                cancelAnimationFrame(frame);
                root.hidden = true;
                document.body.classList.remove('lore-on');
                root.replaceChildren();
                root.onclick = this.pick = this.key = null;
                done();
                document.getElementById('loreOpen').focus();
            };
            this.pick = id => {
                const s = systems.find(x => x.a === id);
                const site = sites.indexOf(s);
                if (site >= 0) return visit(site);
                const i = s ? anchors.findIndex(x => x.r === s.r) : -1;
                if (i >= 0) show(i);
            };
            this.key = e => {
                if (dialog.open || e.key !== 'Escape') return;
                exit();
            };
            root.onclick = e => {
                const b = e.target.closest('button');
                if (!b || dialog.open) return;
                if (b.dataset.history) reader.follow('species/'+b.dataset.history+'/');
                if (b.dataset.person !== undefined) bio(Number(b.dataset.person));
                if (b.dataset.art) {
                    const img = b.querySelector('img');
                    $('dialog img').src = img.src;
                    $('dialog img').alt = $('dialog p').textContent = img.alt;
                    dialog.showModal();
                }
            };
            dialog.onclick = () => dialog.close();
            $('#loreClose').onclick = $('#loreExit').onclick = exit;
            $('#loreBack').onclick = () => show(index-1);
            $('#loreNext').onclick = () => show(index+1);
            $('#loreList').onchange = e => show(Number(e.target.value));
            $('#loreWide').onclick = () => scene?.focusPoint(0,0,0.85);
            $('#loreWide').hidden = !scene;
            const initial = sites.findIndex(s => s.n.toLowerCase() === chapter?.toLowerCase());
            visit(Math.max(0, initial));
            project();
            $('#loreList').focus();
        }
    };
})();
