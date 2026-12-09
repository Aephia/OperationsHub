// deck-logistics.js - Command Deck, Logistics tab (2026-12-08). The planner is deck-logistics-model.js.
// "Where do I mine every raw of this recipe": the recipes are expanded to raws (the Empire tab's expander, nothing
// stopped at a processor), then three plans are shown side by side - closest, richest, fewest bases - each a list
// of bases with the raws mined at it, no raw twice.
//   step 1  the recipes (a list of this tab's own; one button copies the Empire plan in)
//   step 2  where to measure from and which bases must be used: the faction's CSS, the systems your own C4 assets
//           sit in (the shared profile, Utils/HubProfile.js, on the C4 Live read) and any system you add. Your asset
//           systems are ranked for the bill (mean distance to each raw's nearest base), the best placed first
//   then    the three plans, each with a small map and a "Copy as text" button (for a chat post)
// Saved in localStorage (commandDeck.logistics.v1): items, from, must, extra, method, zone. Saved bytes are untrusted:
// every shape is checked on load and a system key is kept only while the map holds it.
(function () {
    'use strict';

    const { esc, num, snd, recipeName, recipeLabel, factionChips, bindStrip } = window.DeckUI;
    const Store = window.DeckStore;
    const KEY = 'commandDeck.logistics.v1', PLAN_KEY = 'recipeExplorer.plan.v1';
    const CSS = 'css';                                   // the "from" token that follows the faction: its CSS system
    const FAC_LABEL = { oni: 'ONI', mud: 'MUD', ustur: 'USTUR' };
    const FAC_COLOR = { mud: '#ff4444', oni: '#4f7dff', ustur: '#ffd36b' };
    const PLAN = {
        A: { title: 'Plan A', name: 'Closest', color: '#4fd8ff', rule: 'Every raw at the base nearest to where you measure from. A tie goes to the richer deposit.' },
        B: { title: 'Plan B', name: 'Richest', color: '#7ee8a4', rule: 'Every raw at the base with its richest deposit. A tie goes to the nearer base.' },
        C: { title: 'Plan C', name: 'Fewest bases', color: '#ffb86b', rule: 'The fewest bases that carry every raw; among the smallest sets, the nearest one. Each raw then sits at the nearest of them.' }
    };
    const ZONES = [['safe', 'Low-risk zone only'], ['medium', 'Low + medium risk']];
    const MARKET = 'buy on the Galactic Marketplace';
    const METHODS = [['ships', 'Ships'], ['stakes', 'Claim stakes']];
    const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : (many || one + 's')}`;
    const au = d => num(d, d < 100 ? 1 : 0);

    class LogisticsTab {
        constructor(root, ctx) {
            this.root = root; this.ctx = ctx; this.G = ctx.galaxy; this.se = ctx.se;
            this.model = new window.CommandDeck.Logistics(ctx.se, ctx.galaxy);
            const v = Store.read(KEY, {}) || {}, arr = x => (Array.isArray(x) ? x : []), sys = k => typeof k === 'string' && this.G.byKey.has(k);
            this.items = arr(v.items).filter(x => x && typeof x.id === 'string' && ctx.rc.byId.has(x.id)).slice(0, 40).map(x => ({ id: x.id, qty: Math.max(1, Math.min(100000, Math.floor(+x.qty) || 1)) }));
            const uniq = l => Array.from(new Set(l)).slice(0, 60);          // a key saved twice made a tick that would not clear
            this.from = uniq(arr(v.from).filter(k => k === CSS || sys(k))); if (!this.from.length) this.from = [CSS];
            this.must = uniq(arr(v.must).filter(sys));
            this.extra = uniq(arr(v.extra).filter(sys));
            this.method = v.method === 'stakes' ? 'stakes' : 'ships';
            this.zone = v.zone === 'safe' ? 'safe' : 'medium';             // 'all' (anywhere) went on 2026-12-08: a location is inside the faction's space
            this.q = ''; this.sysQ = ''; this.stale = true;
            this.c4 = { asked: false, ready: false, latest: null, why: '', mine: null };
            bindStrip(root); this.bind();
            Store.on(() => { if (this.visible()) this.render(); else this.stale = true; });
            const H = window.HubProfile; if (H) H.onChange(() => { this.c4.asked = false; if (this.visible()) this.loadC4(); });
        }
        visible() { return this.root.closest('.tab-content').classList.contains('active'); }
        show() { this.loadC4(); this.render(); }
        save() { Store.write(KEY, { items: this.items, from: this.from, must: this.must, extra: this.extra, method: this.method, zone: this.zone }); }

        // ---- the player's own assets: the systems their C4 claim stakes and fleets sit in
        loadC4() {
            const H = window.HubProfile, c = this.c4;
            if (!H || c.asked) return;
            c.asked = true;
            // the read is wanted with or without a profile (2026-12-08): it says which faction holds each system
            const done = () => { c.ready = true; c.mine = c.latest && H.isSet(H.get()) ? H.assets(c.latest, H.get()) : null; this.sites = null; this.chain = null; this.memo = null; if (this.visible()) this.render(); };
            if (c.latest) return done();                                 // a profile change: the same read, other assets
            c.ready = false;
            H.loadC4('../').then(r => { c.latest = r.latest; c.why = r.why || ''; }, () => { c.why = 'The C4 Live data could not be read.'; }).then(done);
        }
        // Map hub system key -> { stakes, fleets }. A chain system joins the hub's map by its number (the read's
        // systems[].id = the map's c4_numerical_id: all 945 agree on coordinates), never by name. A stake names its
        // system's address; a fleet has coordinates: the system within 0.6 of them, else it is in open space, not listed.
        // A fleet in warp or subwarp keeps the coordinates of where it LEFT (review 2026-12-08: 117 of 263 moving player
        // fleets had long arrived elsewhere): it is placed at its destination once its arrival time has passed, else not listed.
        // the read's systems on the hub's map: byAddr (chain address -> hub system) and ctrl (hub key -> the faction
        // that holds the system on chain: 'mud' | 'oni' | 'ustur' | 'unaligned'). null without a read.
        chainSystems() {
            if (this.chain) return this.chain;
            const c = this.c4; if (!c.latest || !Array.isArray(c.latest.systems)) return null;
            const byNum = new Map(); this.G.systems.forEach(s => { if (s.raw && s.raw.c4_numerical_id != null) byNum.set(+s.raw.c4_numerical_id, s); });
            const byAddr = new Map(), ctrl = new Map();
            c.latest.systems.forEach(s => { const hub = s && byNum.get(+s.id); if (!hub) return; if (typeof s.a === 'string') byAddr.set(s.a, hub); if (typeof s.f === 'string') ctrl.set(hub.key, s.f.toLowerCase()); });
            return (this.chain = { byAddr, ctrl });
        }
        // The factions a location may belong to (owner rule 2026-12-08: "location must be within faction"): yours when
        // you measure from the CSS or from a system your own assets sit in, and the faction whose space any other
        // measure-from system lies in.
        terr() {
            const set = new Set(), sites = this.assetSites(), css = this.cssKey(), me = Store.s.faction;
            this.from.forEach(k => { if (k === CSS || k === css) { set.add(me); return; } const s = this.G.byKey.get(k); if (!s) return; if (sites.has(k)) set.add(me); if (s.terr) set.add(s.terr); });
            if (!set.size) set.add(me);
            return set;
        }
        terrLabel() { return Array.from(this.terr()).map(f => FAC_LABEL[f] || f).join(' / '); }
        assetSites() {
            if (this.sites) return this.sites;
            const out = new Map(), c = this.c4, ch = this.chainSystems(); if (!c.mine || !ch) return (this.sites = out);
            const byAddr = ch.byAddr;
            const add = (hub, k) => { if (!hub) return; const r = out.get(hub.key) || out.set(hub.key, { stakes: 0, fleets: 0 }).get(hub.key); r[k]++; };
            c.mine.stakes.forEach(s => add(byAddr.get(s.sys), 'stakes'));
            c.mine.fleets.forEach(f => {
                if (f.s && f.s.kind === 'destroyed') return;
                let hub = f.s && typeof f.s.system === 'string' ? byAddr.get(f.s.system) : null;
                const moving = f.s && (f.s.kind === 'warp' || f.s.kind === 'subwarp');
                let at = [f.x, f.y];
                if (moving) { if (!(Array.isArray(f.s.to) && f.s.arrives <= c.latest.generatedAt)) return; at = f.s.to; }
                if (!hub && isFinite(at[0]) && isFinite(at[1])) { let bd = 0.6; this.G.systems.forEach(s => { const d = Math.hypot(s.xy[0] - at[0], s.xy[1] - at[1]); if (d < bd) { bd = d; hub = s; } }); }
                add(hub, 'fleets');
            });
            return (this.sites = out);
        }

        // ---- the bill and the plan
        cssKey() { const s = this.G.css(Store.s.faction); return s ? s.key : null; }
        origins() { const out = []; this.from.forEach(k => { const key = k === CSS ? this.cssKey() : k; if (key && !out.includes(key)) out.push(key); }); return out; }
        zoneOf(p) { const R = this.ctx.research; return R ? R.zoneClass(p, Store.s.faction) : 'medium'; }
        // a body counts when its system lies in the space of one of the factions of terr(); a low-risk zone must be one
        // of theirs; 'safe' keeps low-risk zones only
        allow() { const z = this.zone, T = this.terr(); return p => { const s = this.G.byKey.get(p.sysKey); if (!s || !T.has(s.terr)) return false; return p.zone.risk === 'low' ? T.has(p.zone.faction) : z !== 'safe'; }; }
        bill() {
            const x = this.ctx.empire.expand(this.items, new Set()), raws = [], other = [];
            x.leaves.forEach((need, name) => { const res = this.ctx.rm.byName.get(name); if (res && res.category === 'raw') raws.push({ name, id: window.CommandDeck.slug(name), need }); else other.push({ name, need }); });
            raws.sort((a, b) => a.name.localeCompare(b.name));
            return { raws, other };
        }
        compute() {
            // one plan per set of inputs: a re-render that changed none of them (a search box, the C4 read landing) reuses it
            const T = this.terr(), ch = this.chainSystems();
            const key = JSON.stringify([this.items, this.method, this.zone, this.origins(), this.must, Store.s.faction, Array.from(T), ch ? this.c4.latest.generatedAt || 1 : 0]);
            if (this.memo && this.memo.key === key) return this.memo.R;
            const b = this.bill(), o = { method: this.method, allow: this.allow(), origins: this.origins(), tagged: this.must, faction: Store.s.faction, budgetMs: 250,
                // under claim stakes, a raw no stake can mine (no kit: Zinc) is planned by ship in the same space
                byShip: true,
                // a raw with no location in the faction's space: its location outside is shown, marked "buy"
                fallback: p => { const s = this.G.byKey.get(p.sysKey); return !!s && !T.has(s.terr); },
                // held by one of those factions in the latest C4 Live read? null when there is no read
                held: k => (ch && ch.ctrl.has(k) ? T.has(ch.ctrl.get(k)) : null) };
            const R = { bill: b, o, res: this.model.plan(b.raws, o) };
            this.memo = { key, R }; return R;
        }

        // ------------------------------------------------------------------ actions
        bind() {
            const root = this.root;
            root.addEventListener('input', e => {
                if (e.target.id === 'lgFind') { this.q = e.target.value; this.renderFind(); }
                if (e.target.id === 'lgSysFind') { this.sysQ = e.target.value; this.renderSysFind(); }
            });
            root.addEventListener('change', e => {
                const t = e.target;
                if (t.dataset.lgQty != null) { const it = this.items[+t.dataset.lgQty]; if (it) { it.qty = Math.max(1, Math.min(100000, Math.floor(+t.value) || 1)); this.commit(); } }
                // the CSS row stands for the token AND its own key (a faction change can leave the key in the list): both go
                if (t.dataset.lgFrom != null) { const k = t.dataset.lgFrom; this.toggle(this.from, k, t.checked); if (k === CSS) this.toggle(this.from, this.cssKey(), false); if (!this.from.length) this.from = [CSS]; this.commit(); }
                if (t.dataset.lgMust != null) { this.toggle(this.must, t.dataset.lgMust, t.checked); this.commit(); }
            });
            root.addEventListener('click', e => {
                const hit = sel => e.target.closest(sel);
                let b;
                if ((b = hit('[data-lg-add]'))) { if (this.items.length < 40 && !this.items.some(i => i.id === b.dataset.lgAdd)) this.items.push({ id: b.dataset.lgAdd, qty: 1 }); this.q = ''; snd('select'); this.commit(); }
                else if ((b = hit('[data-lg-remove]'))) { this.items.splice(+b.dataset.lgRemove, 1); snd('select'); this.commit(); }
                else if (hit('[data-lg-empire]')) { const v = Store.read(PLAN_KEY, []); this.items = (Array.isArray(v) ? v : []).filter(x => x && this.ctx.rc.byId.has(x.id)).slice(0, 40).map(x => ({ id: x.id, qty: Math.max(1, Math.min(100000, Math.floor(+x.qty) || 1)) })); snd('select'); this.commit(); }
                else if ((b = hit('[data-lg-sys]'))) { const k = b.dataset.lgSys; if (this.G.byKey.has(k) && !this.extra.includes(k) && this.extra.length < 60) this.extra.push(k); this.sysQ = ''; snd('select'); this.commit(); }
                else if ((b = hit('[data-lg-drop]'))) { const k = b.dataset.lgDrop; [this.extra, this.from, this.must].forEach(l => this.toggle(l, k, false)); if (!this.from.length) this.from = [CSS]; snd('select'); this.commit(); }
                else if ((b = hit('[data-lg-method]'))) { this.method = b.dataset.lgMethod === 'stakes' ? 'stakes' : 'ships'; snd('select'); this.commit(); }
                else if ((b = hit('[data-lg-zone]'))) { this.zone = b.dataset.lgZone === 'safe' ? 'safe' : 'medium'; snd('select'); this.commit(); }
                else if ((b = hit('[data-lg-copy]'))) this.copy(b);
            });
        }
        toggle(list, k, on) { const i = list.indexOf(k); if (on && i < 0) list.push(k); if (!on && i >= 0) list.splice(i, 1); }
        commit() { this.save(); this.render(); }
        copy(btn) {
            const text = btn.dataset.lgCopy === 'all' ? ['A', 'B', 'C'].map(k => this.text(k)).join('\n\n') : this.text(btn.dataset.lgCopy);
            const done = ok => { const old = btn.textContent; btn.textContent = ok ? 'Copied' : 'Copy failed'; setTimeout(() => { btn.textContent = old; }, 1400); };
            const fallback = () => { const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (err) { ok = false; } ta.remove(); done(ok); };
            snd('select');
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => done(true), fallback); else fallback();
        }

        // ------------------------------------------------------------------ text (a chat post)
        fromText() { return this.origins().map(k => this.sysLabel(k)).join(', '); }
        sysLabel(k) { const s = this.G.byKey.get(k); return s ? s.name + (s.sb === 6 ? ' (CSS)' : '') : '?'; }
        text(key) {
            const R = this.last, p = R.res.plans[key], P = PLAN[key], many = R.res.origins.length > 1;
            const head = `${P.title} - ${P.name.toLowerCase()} | ${this.items.map(it => { const r = this.ctx.rc.byId.get(it.id); return `${recipeLabel(r)} x${it.qty}`; }).join(', ')}`;
            const sub = `${plural(p.count, 'base')}, ${plural(R.res.raws.length, 'raw')} | ${this.method === 'stakes' ? 'claim stakes' : 'ships'} | measured from ${this.fromText()}${R.res.tagged.length ? ` | must use: ${R.res.tagged.map(k => this.sysLabel(k)).join(', ')}` : ''}`;
            const lines = p.bases.filter(b => b.raws.length).map((b, i) => `${i + 1}. ${b.name} (starbase ${b.sb || 'none'}, ${au(b.d)} AU${many && b.origin ? ' from ' + this.sysLabel(b.origin) : ''}${b.tagged ? ', must use' : ''}${b.buy ? `, ${this.buyText(b).toUpperCase()}` : ''}): ${b.raws.map(r => `${r.name} x${num(r.richness)}${r.byShip ? ' (by ship)' : ''}`).join(', ')}`);
            const miss = R.res.missing.length ? [`No location under these settings: ${R.res.missing.map(r => r.name).join(', ')}`] : [];
            return [head, sub].concat(lines, miss).join('\n');
        }

        // why a base's raws are bought, not mined (owner rule 2026-12-08)
        buyText(b) { return b.buy === 'outside' ? `outside ${this.terrLabel()} space: ${MARKET}` : `not held by ${this.terrLabel()}: ${MARKET}`; }

        // ------------------------------------------------------------------ render
        render() {
            this.stale = false;
            const R = this.last = this.compute(), n = R.bill.raws.length;
            const names = this.items.map(it => { const r = this.ctx.rc.byId.get(it.id); return `${esc(recipeName(r))} ×${num(it.qty)}`; }).join(', ');
            this.root.innerHTML = `
                ${window.DeckUI.whichBanner('logistics')}
                <section class="cd-strip" data-strip>${factionChips()}<p class="cd-strip-note">Where to mine every raw of a recipe, three ways. Distances are the map's, from where you measure to the base; richness is the deposit's. A plan says where the deposit is: it is not a yield or a travel time.</p></section>
                <div class="cd-stages">
                    ${this.stage(1, 'What to craft', this.items.length ? `${names} · ${plural(n, 'raw')}` : 'pick the recipe you want a mining plan for', this.itemsHTML(R), this.items.length > 0)}
                    ${this.stage(2, 'Measure from, must use', `from ${esc(this.fromText())}${this.must.length ? ` · must use ${esc(this.must.map(k => this.sysLabel(k)).join(', '))}` : ''}`, this.placesHTML(R), true)}
                </div>
                ${this.items.length ? this.plansHTML(R) : '<p class="lg-empty">Add a recipe above and the three plans appear here.</p>'}`;
            this.renderFind(); this.renderSysFind();
        }
        stage(n, title, summary, body, done) {
            return `<details class="cd-stage${done ? ' done' : ''}" open><summary><i class="cd-stage-n">${done ? '✓' : n}</i><b>${title}</b><span>${summary}</span><em class="cd-stage-chev" aria-hidden="true"></em></summary><div class="cd-stage-body">${body}</div></details>`;
        }
        itemsHTML(R) {
            const other = R.bill.other.length ? `<p class="rx-note warn">Not raws and with no recipe in the data, so not planned: ${R.bill.other.map(o => esc(o.name)).join(', ')}.</p>` : '';
            const fold = R.bill.raws.length ? `<details class="lg-fold"><summary>The bill: ${plural(R.bill.raws.length, 'raw')}</summary><div class="lg-bill">${R.bill.raws.map(r => `<span><b>${esc(r.name)}</b> ${num(r.need)}</span>`).join('')}</div></details>` : '';
            return `<div class="cd-goalbar">
                <div class="rp-items">
                    ${this.items.map((it, i) => { const r = this.ctx.rc.byId.get(it.id); return `<div class="rp-item"><span class="rp-item-name"><i class="t t${r.outputTier}">T${r.outputTier}</i>${esc(recipeName(r))}<small>${esc(r.typeLabel)}</small></span><label>&times;<input type="number" min="1" max="100000" value="${it.qty}" data-lg-qty="${i}"></label><button type="button" class="rp-x" data-lg-remove="${i}" title="Remove">&times;</button></div>`; }).join('')}
                    <div class="cd-find cd-goalfind"><input type="search" class="sb-input" id="lgFind" placeholder="Add a recipe…" autocomplete="off" spellcheck="false" value="${esc(this.q)}"><div class="cd-results" id="lgResults" hidden></div></div>
                    <button type="button" class="sb-btn ghost" data-lg-empire title="Replace this list with the plan of the Empire tab and the Recipe Explorer">Use the Empire plan</button>
                </div>
            </div>${other}${fold}`;
        }
        renderFind() {
            const box = this.root.querySelector('#lgResults'); if (!box) return;
            const words = this.q.toLowerCase().split(/\s+/).filter(Boolean);
            if (!words.length) { box.hidden = true; box.innerHTML = ''; return; }
            const have = new Set(this.items.map(i => i.id));
            const hits = this.ctx.rc.recipes.filter(r => !have.has(r.outputId) && words.every(w => r.outputName.toLowerCase().includes(w))).sort((a, b) => a.outputName.length - b.outputName.length || a.outputName.localeCompare(b.outputName) || a.outputTier - b.outputTier).slice(0, 12);
            box.hidden = !hits.length;
            box.innerHTML = hits.map(r => `<button type="button" data-lg-add="${esc(r.outputId)}"><em>${esc(r.typeLabel)}</em><b>${esc(recipeLabel(r))}</b></button>`).join('');
        }
        renderSysFind() {
            const box = this.root.querySelector('#lgSysResults'); if (!box) return;
            const words = this.sysQ.toLowerCase().split(/\s+/).filter(Boolean);
            if (!words.length) { box.hidden = true; box.innerHTML = ''; return; }
            const hits = this.G.systems.filter(s => words.every(w => s.name.toLowerCase().includes(w))).sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name)).slice(0, 12);
            box.hidden = !hits.length;
            box.innerHTML = hits.map(s => `<button type="button" data-lg-sys="${esc(s.key)}"><em>${s.sb ? 'starbase ' + s.sb : 'no starbase'}</em><b>${esc(s.name)}</b><small>${FAC_LABEL[s.terr] || ''}</small></button>`).join('');
        }
        // step 2: one row per place - the CSS, your asset systems (ranked for the bill), the systems you added
        placesHTML(R) {
            const H = window.HubProfile, c = this.c4, css = this.cssKey(), sites = this.assetSites();
            const keys = []; const push = k => { if (k && !keys.includes(k)) keys.push(k); };
            push(css); sites.forEach((_, k) => push(k)); this.extra.forEach(push); this.from.forEach(k => { if (k !== CSS) push(k); }); this.must.forEach(push);
            const sc = this.model.score(R.bill.raws, keys, { method: this.method, allow: this.allow(), faction: Store.s.faction });
            const mine = keys.filter(k => sites.has(k) && k !== css).sort((a, b) => (sc.get(a).mean - sc.get(b).mean) || this.sysLabel(a).localeCompare(this.sysLabel(b)));
            const rest = keys.filter(k => k !== css && !sites.has(k));
            const best = R.bill.raws.length && mine.length > 1 ? mine[0] : null;
            const row = (k, what, drop) => {
                const s = this.G.byKey.get(k), v = sc.get(k), isCss = k === css, fromOn = isCss ? this.from.includes(CSS) || this.from.includes(k) : this.from.includes(k);
                return `<tr${k === best ? ' class="best"' : ''}>
                    <td><b>${esc(s.name)}</b> <small>${s.sb ? 'starbase ' + s.sb : 'no starbase'} · ${FAC_LABEL[s.terr] || ''}</small>${k === best ? '<i class="lg-best" title="Of your asset systems, the one with the least mean distance to the raws of this bill">best placed</i>' : ''}</td>
                    <td>${what}</td>
                    <td class="n">${R.bill.raws.length && v ? au(v.mean) + ' AU' : '–'}</td>
                    <td class="c"><input type="checkbox" data-lg-from="${isCss ? CSS : esc(k)}"${fromOn ? ' checked' : ''} aria-label="Measure from ${esc(s.name)}"></td>
                    <td class="c"><input type="checkbox" data-lg-must="${esc(k)}"${this.must.includes(k) ? ' checked' : ''} aria-label="Must use ${esc(s.name)}"></td>
                    <td class="c">${drop ? `<button type="button" class="rp-x" data-lg-drop="${esc(k)}" title="Remove from this list">&times;</button>` : ''}</td></tr>`;
            };
            const siteText = k => { const a = sites.get(k), parts = []; if (a.stakes) parts.push(plural(a.stakes, 'claim stake')); if (a.fleets) parts.push(plural(a.fleets, 'fleet')); return 'yours: ' + parts.join(', '); };
            const home = '<a href="../index.html#profile">the Operations Hub front page</a>', live = '<a href="../C4Live/index.html">C4 Live</a>';
            let note = '';
            if (!H) note = '';
            else if (!c.ready) note = 'Reading C4 Live...';
            else if (!H.isSet(H.get())) note = `Set your wallet or profile on ${home} and the systems your claim stakes and fleets sit in are listed here, ranked for the bill.`;
            else if (!c.latest) note = `${esc(c.why)} Open ${live}.`;
            else if (!sites.size) note = `No claim stake or fleet of yours sits in a system in the latest C4 Live read.`;
            const rows = (css ? row(css, `${FAC_LABEL[Store.s.faction]} central space station`, false) : '') + mine.map(k => row(k, siteText(k), false)).join('') + rest.map(k => row(k, 'added by you', true)).join('');
            return `<div class="lg-opts">
                    <span class="lg-opt"><span>Mined with</span>${METHODS.map(([k, l]) => `<button type="button" class="chip${this.method === k ? ' on' : ''}" data-lg-method="${k}">${l}</button>`).join('')}</span>
                    <span class="lg-opt"><span>Where</span>${ZONES.map(([k, l]) => `<button type="button" class="chip${this.zone === k ? ' on' : ''}" data-lg-zone="${k}">${l}</button>`).join('')}</span>
                </div>
                <p class="rx-note">${this.method === 'stakes' ? 'Claim stakes: only planets a Tier 1 extractor kit for the raw stands on, and a kit your faction may run. Belts and raws with no kit drop out.' : 'Ships: any body that carries the raw, asteroid belts included.'} <b>Measure from</b>: distance is counted from the nearest ticked system. <b>Must use</b>: every raw that base carries is mined there in all three plans, and only the rest is planned.</p>
                <p class="rx-note">Locations are inside <b>${esc(this.terrLabel())}</b> space: your faction's when you measure from the CSS or your own assets, and the faction's whose space any other system you measure from lies in. <b>Bases that faction holds come first</b> (the latest C4 Live read): a raw is planned at a base it does not hold only when no base it holds carries the raw, and outside its space only when the space has none. Those still get their location and number, marked <b>${MARKET}</b>.</p>
                <table class="lg-places"><thead><tr><th>System</th><th></th><th class="n" title="The mean distance from this system to each raw's nearest base">Mean distance to the raws</th><th class="c">Measure from</th><th class="c">Must use</th><th></th></tr></thead><tbody>${rows}</tbody></table>
                ${note ? `<p class="rx-note">${note}</p>` : ''}
                <div class="cd-find lg-sysfind"><input type="search" class="sb-input" id="lgSysFind" placeholder="Add any system to this list…" autocomplete="off" spellcheck="false" value="${esc(this.sysQ)}"><div class="cd-results" id="lgSysResults" hidden></div></div>`;
        }
        plansHTML(R) {
            const res = R.res;
            if (!R.bill.raws.length) return '<p class="lg-empty">These recipes expand to no raw in the data.</p>';
            const hints = []; if (this.zone === 'safe') hints.push('"Low + medium risk"'); if (this.method === 'stakes') hints.push('"Ships" (a raw with no extractor kit, or on belts only)');
            const miss = res.missing.length ? `<p class="lg-miss">No base under these settings for <b>${res.missing.map(r => esc(r.name)).join(', ')}</b>. ${hints.length ? 'Try ' + hints.join(' or ') + '.' : 'No body in the data carries it.'}</p>` : '';
            const ctrlNote = this.chainSystems() ? '' : `<p class="rx-note warn">Which faction holds a system comes from the C4 Live read, and this browser has none: no base is marked "not held". ${esc(this.c4.ready ? this.c4.why : 'Reading it...')} <a href="../C4Live/index.html">Open C4 Live</a></p>`;
            return `<div class="lg-head"><h3>Three plans <small>${plural(res.raws.length, 'raw')} · measured from ${esc(this.fromText())}</small></h3><button type="button" class="sb-btn ghost" data-lg-copy="all">Copy all three as text</button></div>
                ${miss}${ctrlNote}<div class="lg-plans">${['A', 'B', 'C'].map(k => this.planHTML(k, R)).join('')}</div>`;
        }
        planHTML(key, R) {
            const p = R.res.plans[key], P = PLAN[key], many = R.res.origins.length > 1;
            const used = p.bases.filter(b => b.raws.length), idle = p.bases.filter(b => !b.raws.length);
            const zone = b => { const z = this.zoneOf(b.raws[0].body); return `<span class="cd-zone ${z}">${z === 'own' ? 'low risk' : z === 'enemy' ? 'low risk, ' + (FAC_LABEL[b.raws[0].body.zone.faction] || 'rival') + ' zone' : z + ' risk'}</span>`; };
            const bases = used.map((b, i) => `<li class="lg-base${b.tagged ? ' tag' : ''}${b.buy ? ' buy' : ''}">
                    <div class="lg-base-h"><i>${i + 1}</i><b>${esc(b.name)}</b><span>${b.sb ? 'starbase ' + b.sb : '<em class="warn">no starbase</em>'} · ${au(b.d)} AU${many && b.origin ? ' from ' + esc(this.sysLabel(b.origin)) : ''} · ${zone(b)}${b.tagged ? ' · <em class="tagm">must use</em>' : ''}</span></div>
                    ${b.buy ? `<p class="lg-buy">${esc(this.buyText(b))}</p>` : ''}
                    <ul>${b.raws.map(r => `<li><b>${esc(r.name)}</b><span class="rk" title="The richest deposit of it in this system">×${num(r.richness)}</span><small>${esc(r.body.name)}${r.belt ? ' · belt' : ''}${r.bodies > 1 ? ` · ${r.bodies} bodies here` : ''}${r.noBase ? ' · no starbase system carries it' : ''}${r.byShip ? ' · <b class="lg-byship" title="No claim stake can mine this raw under these settings (no extractor kit for it), so it is planned for a mining ship">no claim stake mines it: by ship</b>' : ''}</small></li>`).join('')}</ul>
                </li>`).join('');
            const idleNote = idle.length ? `<p class="rx-note">Must use, but nothing of this bill is there under these settings: ${idle.map(b => esc(b.name)).join(', ')}.</p>` : '';
            const proven = key === 'C' && !p.proven ? '<p class="rx-note warn">The search for a smaller set stopped at its limit: this is the smallest set found, not a proven minimum.</p>' : '';
            return `<section class="lg-plan" style="--c:${P.color}">
                <div class="lg-plan-h"><h4>${P.title} <span>${P.name}</span></h4><button type="button" class="sb-btn ghost" data-lg-copy="${key}">Copy as text</button></div>
                <p class="lg-rule">${P.rule}</p>
                <div class="lg-stats"><div><b>${num(p.count)}</b><span>base${p.count === 1 ? '' : 's'}</span></div><div><b>${au(p.dist)}</b><span>AU, bases summed</span></div><div><b>${au(p.far)}</b><span>AU, the farthest</span></div><div><b>×${num(p.rich)}</b><span>mean richness</span></div></div>
                ${p.buy ? `<p class="lg-buysum"><b>${num(p.buy)}</b> of ${plural(R.res.raws.length, 'raw')}: ${MARKET} <small>(the bases with a dashed mark)</small></p>` : ''}
                ${this.mapHTML(used, R.res.origins, P.color)}
                <ol class="lg-bases">${bases}</ol>${idleNote}${proven}
            </section>`;
        }
        // the whole map, small: every system a faint dot in its territory's colour, the plan's bases numbered as in
        // the list, a diamond where distance is measured from. North is up (Y flipped, as on the Empire map).
        mapHTML(bases, origins, color) {
            const S = this.G.systems; if (!S.length) return '';
            if (!this.box) { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; S.forEach(s => { x0 = Math.min(x0, s.xy[0]); x1 = Math.max(x1, s.xy[0]); y0 = Math.min(y0, s.xy[1]); y1 = Math.max(y1, s.xy[1]); }); this.box = { x0, x1, y0, y1 }; }
            const B = this.box, W = 320, pad = 12, k = (W - 2 * pad) / Math.max(B.x1 - B.x0, B.y1 - B.y0), Hh = (B.y1 - B.y0) * k + 2 * pad;
            const X = x => (pad + (x - B.x0) * k).toFixed(1), Y = y => (pad + (B.y1 - y) * k).toFixed(1);
            if (!this.dots) this.dots = S.map(s => `<circle cx="${X(s.xy[0])}" cy="${Y(s.xy[1])}" r="0.9" fill="${FAC_COLOR[s.terr] || '#888'}"/>`).join('');
            const at = key => this.G.byKey.get(key).xy;
            const links = bases.map(b => { if (!b.origin || b.origin === b.sysKey) return ''; const a = at(b.sysKey), o = at(b.origin); return `<line x1="${X(a[0])}" y1="${Y(a[1])}" x2="${X(o[0])}" y2="${Y(o[1])}"/>`; }).join('');
            const marks = bases.map((b, i) => { const a = at(b.sysKey); return `<g${b.buy ? ' class="buy"' : ''} transform="translate(${X(a[0])} ${Y(a[1])})"><circle r="6.5"${b.buy ? ` stroke="${color}"` : ''}/><text y="2.6"${b.buy ? ` fill="${color}"` : ''}>${i + 1}</text></g>`; }).join('');
            const orig = origins.map(o => { const a = at(o); return `<path transform="translate(${X(a[0])} ${Y(a[1])})" d="M0 -5 L5 0 L0 5 L-5 0 Z"/>`; }).join('');
            return `<svg class="lg-map" viewBox="0 0 ${W} ${Hh.toFixed(0)}" role="img" aria-label="The plan's bases on the map"><g class="dots">${this.dots}</g><g class="links" stroke="${color}">${links}</g><g class="orig">${orig}</g><g class="marks" fill="${color}">${marks}</g></svg>`;
        }
    }

    window.DeckLogisticsTab = LogisticsTab;
})();
