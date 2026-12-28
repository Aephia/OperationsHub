// app.js - C4 Live page (2026-11-06). Loads Data/c4-live/*.json (written hourly by Tools/c4-live), mounts the 3D map
// (C4Live/c4-scene.js, window.C4Scene - optional: without it the panels still work) and renders the HUD, four tabbed
// sections (Mining, Combat, Fleets, Owners) and the drawer (owner / asteroid / starbase). All numbers come from
// C4Model (c4-ui-model.js). Chain strings (fleet names, system names) are untrusted: everything goes through esc().
// Links IN: ?tab=mining|resource|combat|fleets|owners  ?res=<resource name> (with tab=resource)  ?owner=<profile>
// ?system=<address>  ?body=<address>
// Resource tab: since 2026-12-07 (owner: bars, for consistency) the map draws one COLUMN per system holding the
// resource, taller = richer, with a small ring at its foot for where the deposit sits. Before that:
// (2026-11-13): pick a resource, the map draws one ring per system holding it (bigger and brighter = a
// larger sum of its bodies' richness, M.resourceSystems = the scene's rule; rings, not columns, since the same
// evening). It needs bodies.json, so opening it starts that load. The choice lives in S.res, sessionStorage 'c4.res' and the URL (?tab=resource&res=); scene contract (typeof-guarded):
// setStatResource(name) before setStatLayer('resource').
// v2 layout (2026-11-07): the map fills the viewport; the tabs, the system view and the drawer live in a right-side
// glass dock (a bottom sheet under 700 px). Scene contract: setStatLayer(tab) on every tab change and at mount;
// setInsets({left,right,top,bottom}) = map px covered by the dock / drawer / KPI bar, on every geometry change.
// v3 (2026-11-07): setInsets also carries `avoid` (the floating HUD boxes, canvas px) so callouts stay out from under
// them; a callout pick ({type:'system', source:'callout'}) enters the system view; a deep link applied before the scene
// bundle arrived is replayed at mount; combat hot spots follow the shared nearest-system-within-1.2 rule.
// DACs (2026-11-07): C4Live/dacs.json is a HAND-KEPT list (DACs are mainnet-only today; see c4-ui-model.js). A missing or
// invalid file hides the DACs tab with a console note, never an error. "Show example" assigns real players to the DACs
// for display only: it lives in S.dac.example (never saved), shows a persistent EXAMPLE banner, and only the DACs tab,
// the owner drawer's labelled example row and scene.setDacs({example: true}) ever see it. Scene contract (typeof-guarded):
// setDacs({dacs: [{tag, color, members: [profile]}], example, focus, lens: {on, metrics, scope}}) on load / toggle / focus /
// lens change (v7: lens.on = colour the map by DAC conquest, M.dacConquest's rule); setStatLayer('dacs')
// while the DACs tab is active; focusDac(tag) when the scene has it (else the page flies to the members' centroid).
(function () {
    'use strict';
    const M = window.C4Model;
    const FV = window.C4FleetView || null;   // fleet view (c4-fleet-view.js); the page works without it
    const WAR = window.C4War || null;   // War Room (c4-war.js); the page works without it
    const INV = window.C4Inventory || null;   // inventory (c4-inventory.js); the page works without it
    const DATA = '../Data/c4-live/';
    // A local copy reads the collector's folder. The public site has no such folder: each visitor's browser reads z.ink
    // itself (c4-collect.js) and keeps the result on their PC (c4-store.js). ?chain=1 forces that mode on localhost.
    const LOCAL = (location.protocol === 'file:' || /^(localhost|127\.|\[::1\])/.test(location.hostname)) && !/[?&]chain=1\b/.test(location.search);
    const REFRESH_COOLDOWN_SEC = 5 * 60;   // the z.ink endpoint is shared and rate-limited
    const RETRY_COOLDOWN_SEC = 60;         // after any attempt, including one that failed
    const ATTEMPT_KEY = 'c4.read.at';
    const PROBE_KEY = 'c4.probe.at';       // the last "did the game change?" check, so a reload loop cannot hammer the endpoint
    const AUTO_REFRESH_SEC = 60 * 60;      // a saved copy older than this is refreshed without a click
    // a read the page started ON ITS OWN that failed: the automatic path waits REFRESH_COOLDOWN_SEC after it (kept in
    // localStorage, so a reload or a second tab cannot retry it at once); the Refresh button keeps the 60 s rule
    const AUTO_FAIL_KEY = 'c4.autoread.failed.at';
    // The saved copy carries this version as its own entry. Another (or no) version = the copy is discarded on open and the
    // visitor starts clean (loading screen, full read). Set to the release date when the chain or its files change shape.
    // 20261207: the read gained points spent / node costs, and the governance block stopped counting refunded receipts
    // (a saved copy from before showed 4,720 Alloy Frame at Pergamos until the visitor pressed Refresh)
    const DATA_VERSION = '20261207';
    const VERSION_KEY = 'data-version.json';
    let saved = null;                     // public site: Map of file name -> JSON text from the last good read
    const RELOAD_MS = 5 * 60 * 1000;
    const RM = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
    const LAYERS = [['systems', 'Systems'], ['fleets', 'Fleets'], ['mining', 'Mining'], ['routes', 'Routes'], ['gates', 'Gates'], ['combat', 'Combat'], ['territory', 'Territory'], ['labels', 'Labels']];
    const FILTERS = [['all', 'All'], ['mud', 'MUD'], ['oni', 'ONI'], ['ustur', 'Ustur'], ['npc', 'NPC']];
    const RES_ROWS = 12;

    const S = {
        latest: null, events: [], history: [], ownersSeries: {}, D: null, all: null,
        filter: 'all', states: null, ownerFocus: null, tab: 'mining', scene: null, sceneState: 'loading',
        mine: new Set(),   // player profiles that are the visitor's own (Utils/HubProfile.js), set in rebuild()
        layers: Object.fromEntries(LAYERS.map(l => [l[0], true])),
        fleetQ: '', fleetSort: ['ups', -1], fleetLimit: 30, ownerSort: ['ups', -1], ownerLimit: 50,
        seenEvents: null, drawer: null, stake: null, rendered: {},
        bodies: null, bodyIdx: null, bodiesP: null, bodiesErr: false, bodiesStale: false, sysView: null,
        view: 'tab',                                             // what the dock shows: 'tab' (S.tab) or 'system'
        res: null, resQ: '',                                     // Resource tab: the chosen resource, the picker's filter text
        // wide = the expanded dock (button in the dock head); wideUsed = the visitor pressed that button, ever.
        // The Analytics tab is always shown large (anBig) unless the visitor pressed the button while on it (anOff, this visit).
        dock: { collapsed: false, w: 440, anim: false, wide: false, wideUsed: false, anOff: false, lastW: 0 }, insets: null,
        an: { ro: null, w: 0, t: 0, bal: { combat: null, scanning: null } },   // Analytics tab: the width observer, the width last drawn, the debounce timer; bal = the Combat / Scanning reads (once per page load)
        // DACs: state 'loading' | 'ok' | 'off'; list = the parsed hand-kept file (NEVER written after load); example = the
        // preview toggle (memory only); cache = the derived views for the current snapshot + toggle
        // lens (v7): the conquest lens - on = map coloured by DAC instead of faction; metrics = the selected power metrics
        // (at least one); scope = one DAC tag or null (all DACs). Memory only, like the example toggle.
        dac: { state: 'loading', list: [], errors: [], note: '', why: '', example: false, focus: null, cache: null, lens: { on: false, metrics: ['mining'], scope: null } }
    };
    const DOCK_MIN = 360, DOCK_MAX = 720, RAIL = 58, EDGE = 12;   // px; EDGE = the dock's margin to the viewport edge
    const WIDE_MAX = 1000, WIDE_FRAC = 0.62;                      // the expanded dock: min(1000px, 62vw)
    const AN_MAX = 100000, AN_FRAC = 1;                           // the dock while the Analytics tab is open: the whole page inside the edge margins (2026-11-23); no pixel cap, a wide monitor is filled too
    const SV_FULL_PX = 700;                                       // the stake view goes full screen when less than this is left beside a wide dock
    const SHEET_MQ = window.matchMedia ? window.matchMedia('(max-width: 699px)') : { matches: false };
    const $ = (sel, el) => (el || document).querySelector(sel);
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const now = () => Date.now() / 1000;
    const fa = g => `<span class="c4-fa fc-${esc(g)}"><i></i>${esc(M.GROUP_LABEL[g] || g)}</span>`;
    const st = k => `<span class="c4-st st-${esc(k)}">${esc(M.STATE_LABEL[k] || k)}</span>`;
    // v5 (2026-11-07): an owner shows its on-chain NAME (user-typed text: esc only, never raw HTML), falling back to the
    // short profile address; the tooltip always carries the full profile address (names are not unique), and a name
    // the collector cut at 32 characters ends in an ellipsis
    // a profile that is the visitor's own gets the c4-me class and a "You" tag wherever its name is written
    // a profile marked "my enemy" (2026-12-07) gets c4-foe and an "Enemy" tag the same way; yours wins over enemy
    const ownerLabel = p => { const d = M.displayName(S.ident && S.ident.get(p), p), me = !!p && S.mine.has(p), foe = !me && !!p && !!S.foes && S.foes.has(p);
        return `<span class="c4-on${d.named ? '' : ' unnamed'}${me ? ' c4-me' : ''}${foe ? ' c4-foe' : ''}" title="${esc((me ? 'You (your profile). ' : foe ? 'Marked as your enemy. ' : '') + (d.truncated ? 'Name cut at 32 characters. ' : '') + 'Profile ' + (p || ''))}">${esc(d.text)}${me ? '<i class="c4-me-tag">You</i>' : ''}${foe ? '<i class="c4-foe-tag">Enemy</i>' : ''}</span>`; };
    // ---- my profile (2026-11-26): the hub profile (Utils/HubProfile.js) picks out what is the visitor's own in this read
    const HP = window.HubProfile || null;
    const pushMine = () => { if (S.scene && typeof S.scene.setMine === 'function') sceneCall(s => s.setMine([...S.mine])); if (S.scene && typeof S.scene.setFoes === 'function') sceneCall(s => s.setFoes([...(S.foes || [])])); };
    // the "my enemy" line of an owner drawer (owner 2026-12-07): marks the player, kept in this browser only. Not
    // offered on a profile that is the visitor's own.
    const foeRow = p => {
        if (!HP || typeof HP.markFoe !== 'function' || S.mine.has(p)) return '';
        const on = !!S.foes && S.foes.has(p);
        return `<p class="c4-merow c4-foerow${on ? ' on' : ''}">${on ? '<i class="c4-foe-tag">Enemy</i>' : ''}<span>${on ? 'Marked as your enemy in this browser.' : 'Mark an enemy and their fleets and claim stakes get their own colour on the map and a tag in every list.'}</span>${on && WAR ? `<button class="c4-act" data-war="${esc(p)}" title="Their fleets, claim stakes, fire power and economy on the war table">War Room</button>` : ''}<button class="c4-act" data-foe="${esc(p)}" data-on="${on ? '0' : '1'}">${on ? 'Not my enemy' : 'My enemy'}</button></p>`;
    };
    // the "is this you" line of an owner drawer: why it counts as yours, and the button that marks / unmarks it
    const meRow = p => {
        if (!HP) return '';
        const rec = (S.ident && S.ident.get(p)) || null, why = HP.whyMine({ p, wallet: rec && rec.wallet }, HP.get());
        const text = why === 'marked' ? 'Marked as you in this browser.' : why === 'wallet' ? 'Its wallet is the wallet in your profile.' : why === 'profile' ? 'It is the player profile in your profile.' : 'Mark it and your fleets and claim stakes get their own colour on the map and a tag in every list.';
        return `<p class="c4-merow${why ? ' on' : ''}">${why ? '<i class="c4-me-tag">You</i>' : ''}<span>${text}</span>${why && why !== 'marked' ? '' : `<button class="c4-act" data-me="${esc(p)}" data-on="${why ? '0' : '1'}">${why ? 'Not me' : 'This is me'}</button>`}</p>`;
    };
    const ownerPlain = p => M.ownerText(S.ident, p);
    const nameLc = p => M.cleanName(((S.ident && S.ident.get(p)) || {}).name).toLowerCase();
    // relative time from the WALL CLOCK (not the snapshot); refreshAgo() keeps every [data-ago] current
    const agoSpan = t => `<span data-ago="${+t}">${M.ago(now() - t)} ago</span>`;
    const refreshAgo = () => document.querySelectorAll('[data-ago]').forEach(el => { el.textContent = M.ago(now() - +el.dataset.ago) + ' ago'; });
    const ownerName = (p, npc) => npc ? 'NPC (shared profile)' : ownerLabel(p);
    // the row class and the "You" tag for a row keyed by a profile that is the visitor's own; '' for anyone else
    const meAttr = p => !!p && S.mine.has(p) ? ' class="c4-me"' : '';
    const meTag = p => !!p && S.mine.has(p) ? '<i class="c4-me-tag">You</i>' : '';
    const sideHtml = sd => sd.group === 'npc' ? `${fa('npc')}` : `${fa(sd.group)} <span class="addr">${ownerLabel(sd.o)}</span>`;

    // ================================================================== loading
    async function getJson(name) {
        if (!LOCAL) {
            if (!saved || !saved.has(name)) throw new Error(name + ' is not saved');
            return JSON.parse(saved.get(name));
        }
        const r = await fetch(DATA + name + '?t=' + Date.now(), { cache: 'no-store' });
        if (!r.ok) throw new Error(name + ' ' + r.status);
        return r.json();
    }
    function loadCollector() {
        return S.collectorP || (S.collectorP = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'c4-collect.js?v=cbdecc3c75';
            s.onload = resolve;
            s.onerror = () => { S.collectorP = null; reject(new Error('c4-collect.js failed to load')); };
            document.head.append(s);
        }));
    }
    // One read of the chain, saved only once the whole pass has succeeded. The lock stops two tabs racing each other.
    // The saved files of this PC without the version entry; an empty Map when they carry another (or no) data version.
    async function readStore() {
        const all = await window.C4Store.getAll();
        let v = null; try { v = JSON.parse(all.get(VERSION_KEY)); } catch (e) { /* no entry */ }
        all.delete(VERSION_KEY);
        return v === DATA_VERSION ? all : new Map();
    }
    const epochOf = files => { try { return JSON.parse(files.get('latest.json')).epoch || null; } catch (e) { return null; } };
    const sameEpochAs = (a, b) => window.C4Collect && typeof window.C4Collect.sameEpoch === 'function' ? window.C4Collect.sameEpoch(a, b) : !!a && !!b && a.genesis === b.genesis && (a.sage === b.sage || a.sage == null || b.sage == null);
    // staleEpoch: the chain version the page is showing when this read was started because the game changed. A copy that
    // another tab saved in the meantime only counts as "just read" when it is NOT still that old version.
    async function readChain(staleEpoch) {
        await loadCollector();
        const prices = await fetch('prices.json', { cache: 'no-cache' }).then(r => r.ok ? r.text() : null).catch(() => null);
        const run = async () => {
            const base = await readStore().catch(() => saved || new Map());
            // Another tab may have read while this one waited for the lock: use its result instead of reading again.
            if (generatedAtIn(base) > now() - REFRESH_COOLDOWN_SEC && generatedAtIn(base) <= now() && !(staleEpoch && sameEpochAs(epochOf(base), staleEpoch))) { saved = base; return; }
            try { localStorage.setItem(ATTEMPT_KEY, String(now())); } catch (e) { /* private mode */ }
            const res = await window.C4Collect.run(base, prices);
            // the check said the game changed, but this read still sees the old version: keep the clean saved copy (P2)
            if (staleEpoch && !res.epochChanged && sameEpochAs(epochOf(res.files), staleEpoch)) throw new Error('the chain still reads as the version before the update');
            saved = res.files;
            S.lastRead = { epochChanged: !!res.epochChanged };
            S.notSaved = false;
            const out = new Map(saved); out.set(VERSION_KEY, JSON.stringify(DATA_VERSION));
            try { await window.C4Store.putAll(out); } catch (e) { S.notSaved = true; console.warn('C4 Live: could not save to this PC', e); }
        };
        return navigator.locks ? navigator.locks.request('c4-live-read', run) : run();
    }
    const hasSaved = () => { try { const l = JSON.parse(saved.get('latest.json')); return Array.isArray(l.fleets) && !!l.generatedAt; } catch (e) { return false; } };
    const generatedAtIn = files => { try { return +JSON.parse(files.get('latest.json')).generatedAt || 0; } catch (e) { return 0; } };
    const lastAttempt = () => { try { return +localStorage.getItem(ATTEMPT_KEY) || 0; } catch (e) { return 0; } };
    // Seconds until another read is allowed. A timestamp in the future (a clock that was wrong) never locks the button.
    function refreshWait() {
        const t = now(), g = S.latest ? S.latest.generatedAt : 0, a = lastAttempt();
        return Math.max(0, g && g <= t ? REFRESH_COOLDOWN_SEC - (t - g) : 0, a && a <= t ? RETRY_COOLDOWN_SEC - (t - a) : 0);
    }
    const retryWait = () => { const t = now(), a = lastAttempt(); return a && a <= t ? Math.max(0, RETRY_COOLDOWN_SEC - (t - a)) : 0; };
    // the Refresh button: after a failed chain-update read the saved copy is of no use, so only the 60 s retry rule holds
    const buttonWait = () => S.updateFailed ? retryWait() : refreshWait();
    // chainUpdated: the game changed on chain, so the saved copy is of no use and the 5-minute rule for a fresh copy does
    // not apply (only the 60 s retry rule does).
    // auto: started by the page itself (autoUpdate), not by the Refresh button; a failure then stamps AUTO_FAIL_KEY.
    async function refreshChain(chainUpdated, auto) {
        if (S.refreshing || (chainUpdated ? retryWait() : refreshWait()) > 0) return;
        S.refreshing = true; S.refreshErr = false; S.updateNote = false; S.updateFailed = false; S.updateReading = !!chainUpdated; S.lastRead = null; renderAge();
        try {
            await readChain(chainUpdated ? S.latest && S.latest.epoch : null);
            await load(false, true);
            if (S.lastRead && S.lastRead.epochChanged) S.updateNote = true;
        }
        catch (e) {
            S.refreshErr = true; S.updateFailed = !!chainUpdated; console.warn('C4 Live: refresh failed', e);
            if (auto === true) { try { localStorage.setItem(AUTO_FAIL_KEY, String(now())); } catch (e2) { /* private mode */ } }
        }
        finally { S.refreshing = false; S.updateReading = false; renderAge(); }
    }
    // Public site, after the saved copy is on screen: has the game been updated on chain, or is the copy old? Either one
    // refreshes through the same path as the Refresh button. A failed check does nothing: the saved view stays.
    async function autoUpdate() {
        if (LOCAL || !S.latest || S.refreshing || document.hidden) return;
        const t = now(), last = Math.max(lastAttempt(), (() => { try { return +localStorage.getItem(PROBE_KEY) || 0; } catch (e) { return 0; } })());
        if (last && last <= t && t - last < RETRY_COOLDOWN_SEC) return;
        const autoFail = (() => { try { return +localStorage.getItem(AUTO_FAIL_KEY) || 0; } catch (e) { return 0; } })();
        if (autoFail && autoFail <= t && t - autoFail < REFRESH_COOLDOWN_SEC) return;   // P5: no automatic retry for 5 minutes
        let changed = false;
        if (S.latest.epoch) {
            try {
                await loadCollector();
                if (typeof window.C4Collect.epoch !== 'function') return;
                try { localStorage.setItem(PROBE_KEY, String(now())); } catch (e) { /* private mode */ }
                const cur = await window.C4Collect.epoch();
                changed = !sameEpochAs(cur, S.latest.epoch);
            } catch (e) { console.warn('C4 Live: could not check the chain version', e); return; }
        }
        if (changed) await refreshChain(true, true);
        else if (S.latest.generatedAt <= now() && now() - S.latest.generatedAt > AUTO_REFRESH_SEC) await refreshChain(false, true);
    }
    async function load(initial, fresh) {
        if (!LOCAL && !initial && !fresh) return;   // the public site only changes when its Refresh button says so
        if (!LOCAL && initial) {
            saved = await readStore().catch(() => new Map());
            if (!hasSaved()) {
                showLoading();
                await new Promise(r => setTimeout(r, refreshWait() * 1000));   // "Try again" reloads the page: keep the limit
                try { await readChain(); } catch (e) { console.warn('C4 Live: first read failed', e); showFailed(); return; }
            }
        }
        let latest;
        try { latest = await getJson('latest.json'); }
        catch (e) { if (initial || !S.latest) showEmpty(); return; }
        if (!latest || !Array.isArray(latest.fleets) || !latest.generatedAt) { if (initial || !S.latest) showEmpty(); return; }
        if (!initial && S.latest && latest.generatedAt === S.latest.generatedAt) return;   // no new run yet
        const failed = [];
        const side = (name, dflt) => getJson(name).catch(() => { failed.push(name); return dflt; });
        const [events, history, ownersSeries] = await Promise.all([side('events.json', []), side('history.json', []), side('owners.json', {})]);
        S.loadErr = failed;
        $('#c4Empty').hidden = true;
        // a copy another tab read on the NEW chain version reaches this tab without epochChanged: compare the versions
        const prevEpoch = S.latest && S.latest.epoch;
        const epochMoved = !initial && !!prevEpoch && !!latest.epoch && !sameEpochAs(prevEpoch, latest.epoch);
        if (epochMoved) S.updateNote = true;
        S.latest = latest; S.events = M.onChainEvents(latest, events); S.history = Array.isArray(history) ? history : []; S.ownersSeries = ownersSeries || {};
        rebuild(!initial);
        // a read that started a new chain version (this tab's read, or another tab's saved copy) makes the planets in memory
        // another game's: drop them. S.bodies = [] (not null) so the reload below runs and the scene is handed an EMPTY list
        if (!initial && (epochMoved || (S.lastRead && S.lastRead.epochChanged) || (latest.epoch && latest.epoch.changed))) { S.bodies = []; S.bodyIdx = null; S.bodiesStale = false; S.bodiesP = null; }
        if (!initial && S.bodies) { S.bodiesP = null; await loadBodies(false); }   // load() pushes the single setData below
        if (S.scene) { try { S.scene.setData(S.latest, S.events, S.bodies || undefined); } catch (e) { console.warn('C4 Live: scene.setData failed', e); } }
        // rebuild() reopened the drawer while the old planets were still in memory: draw an open body drawer again
        if (!initial && S.drawer && S.drawer.kind === 'body') reopenDrawer();
        if (!initial) reopenStake();
        pushDacs();
        if (S.sysView) renderSystemPanel();
        if (initial) { await S.dacP; applyParams(); }
    }
    function showLoading() {
        const el = $('#c4Empty'); el.hidden = false;
        el.innerHTML = '<div class="c4-loading"><i class="c4-spin" aria-hidden="true"></i><h2>Loading C4 Live</h2><p role="status">Reading the z.ink chain. The first load takes about half a minute, then this page opens instantly from your PC.</p></div>';
    }
    function showFailed() {
        const el = $('#c4Empty'); el.hidden = false;
        el.innerHTML = '<div class="c4-loading"><h2>Could not read the game</h2><p>The read from the z.ink chain failed, so there is nothing to show yet.</p><button type="button" class="c4-refresh" data-c4-retry>Try again</button></div>';
    }
    function showEmpty() {
        if (!LOCAL) { showFailed(); return; }
        const el = $('#c4Empty'); el.hidden = false;
        const file = location.protocol === 'file:';
        el.innerHTML = `<div><h2>No C4 Live data yet</h2>
            <p>${file ? 'This page reads JSON files, so it has to be served over HTTP. From the repo root run <code>python -m http.server 8000</code> and open <a href="http://localhost:8000/C4Live/index.html">localhost:8000/C4Live/index.html</a>.'
                : 'The collector has not written <b>Data/c4-live/latest.json</b> yet. From the repo root run:'}</p>
            ${file ? '' : '<code>cd Tools/c4-live &amp;&amp; npm run collect</code><p>One pass takes about 15 seconds; this page checks again every 5 minutes, or reload when it finishes.</p>'}</div>`;
    }

    function rebuild(isReload) {
        const prevSeen = S.seenEvents;
        S.D = M.build(S.latest, S.events, S.history, S.ownersSeries, { faction: S.filter });
        S.all = S.filter === 'all' ? S.D : M.build(S.latest, S.events, S.history, S.ownersSeries, { faction: 'all' });
        S.ident = S.all.ident;
        S.mine = HP ? HP.mineSet(S.latest, HP.get()) : new Set();
        S.foes = HP && typeof HP.foeSet === 'function' ? HP.foeSet(S.mine) : new Set();
        pushMine();
        if (WAR && WAR.isOpen()) WAR.update(warCtx());   // a new read, or a player marked / unmarked, redraws the open War Room
        S.seenEvents = new Set(S.events.map(evKey));
        S.fresh = isReload && prevSeen ? new Set(S.events.map(evKey).filter(k => !prevSeen.has(k))) : new Set();
        renderKpis(); renderControls(); renderAge();
        S.rendered = {};
        renderTab(S.tab, !isReload);
        if (S.drawer) reopenDrawer();
        reopenStake();
        if (FV) FV.refresh(fvCtx());
        if (INV) INV.refresh(invCtx());
    }
    const evKey = e => e.t + ':' + e.k + ':' + (e.f || e.sys);

    // ================================================================== motion helpers
    function countUp(el, to, f, dur) {
        if (!el) return;
        const from = el._v != null ? el._v : 0; el._v = to;
        if (RM.matches || from === to) { el.textContent = f(to); return; }
        const t0 = performance.now(); dur = dur || 900;
        const step = t => { const k = Math.min(1, Math.max(0, (t - t0) / dur)); const e = 1 - Math.pow(1 - k, 4);   /* a frame's timestamp can precede t0 */ el.textContent = f(from + (to - from) * e); if (k < 1) requestAnimationFrame(step); };
        requestAnimationFrame(step);
    }
    function animateIn(el) { if (RM.matches) return; el.classList.remove('c4-anim'); void el.offsetWidth; el.classList.add('c4-anim'); }

    // live projection, every frame: KPI counter + the per-resource counters of the Mining tab
    // map scale in px per map unit AT THE VIEW CENTRE, from the scene's public screenOf (no camera access needed):
    // probe the visible system nearest the centre of the map and measure one map unit there (perspective makes a
    // far-away probe read small). null if the scene or a visible probe is unavailable.
    function mapPxPerUnit() {
        if (!S.scene || typeof S.scene.screenOf !== 'function' || !S.latest) return null;
        try {
            const r = $('#c4Map').getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
            // preferred: the scene's own drawn size of the visible fleet nearest the centre (same formula, hull height and
            // depth as FLEET_VS), converted to px per map unit by its class length
            if (typeof S.scene.fleetPixelSize === 'function') {
                // prefer a MEDIUM-class probe (the class the threshold is defined on: no class conversion, so the reading
                // is the scene's own number); any class only when no medium fleet is on screen
                let bf = null, bfd = Infinity, bm = null, bmd = Infinity;
                for (const f of S.latest.fleets) {
                    const st = f.s && f.s.kind; if (st === 'warp' || st === 'subwarp') continue;
                    const p = S.scene.screenOf(f.x, f.y);
                    if (!p || !p.visible) continue;
                    const d = (p.clientX - cx) ** 2 + (p.clientY - cy) ** 2;
                    if (d < bfd) { bfd = d; bf = f; }
                    if (f.flagSize === 'medium' && d < bmd) { bmd = d; bm = f; }
                }
                if (bm) bf = bm;
                const hp = bf ? S.scene.fleetPixelSize(bf.a) : null;
                const v = hp != null ? M.pxPerUnitFromHull(hp, bf.flagSize) : null;
                if (v != null) return v;
            }
            let best = null, bd = Infinity;
            for (const s of S.latest.systems || []) {
                const p = S.scene.screenOf(s.x, s.y);
                if (!p || !p.visible) continue;
                const d = (p.clientX - cx) ** 2 + (p.clientY - cy) ** 2;
                if (d < bd) { bd = d; best = { s, p }; }
            }
            if (!best) return null;
            const q = S.scene.screenOf(best.s.x + 1, best.s.y);
            return q && isFinite(q.clientX) ? Math.hypot(q.clientX - best.p.clientX, q.clientY - best.p.clientY) : null;
        } catch (e) { return null; }
    }
    // KPI counter text: three significant digits past a million ("103M", "1.04B"), so the value fits a narrow KPI column
    const kpiNum = n => n >= 1e9 ? (n / 1e9).toPrecision(3) + 'B' : n >= 1e6 ? (n / 1e6).toPrecision(3) + 'M' : M.fmt(n, 0);
    let hintT = 0;
    function updateShipHint(t) {
        if (t - hintT < 250) return;
        hintT = t;
        const el = $('#c4ShipHint'); if (!el) return;
        const filtered = !!(S.states || S.ownerFocus || (S.filter && S.filter !== 'all'));
        const show = M.shipHintVisible(filtered, filtered ? mapPxPerUnit() : null);
        if (show !== el.classList.contains('show')) { el.classList.toggle('show', show); queueInsets(); }
    }
    function tick(t) {
        updateShipHint(t || performance.now());
        if (S.D && S.latest) {
            const t = now();
            const live = M.liveMined(S.D.mining.ups, S.latest, t);
            const k = $('#kpiMined'); if (k) k.textContent = kpiNum(live.units);
            const ks = $('#kpiMinedS'); if (ks) ks.textContent = live.frozen ? (LOCAL ? 'collector stopped' : 'saved data, refresh to update') : `current rate, ${M.fmt(S.D.mining.ups)} u/s`;
            document.querySelectorAll('[data-live-ups]').forEach(el => { el.textContent = M.fmt(M.liveMined(+el.dataset.liveUps, S.latest, t).units, 0); });
        }
        requestAnimationFrame(tick);
    }
    function renderAge() {
        if (!S.latest) return;
        const a = M.dataAge(S.latest, now());
        const el = $('#c4Age');
        const when = new Date(S.latest.generatedAt * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const tail = a.state === 'stopped' ? ` - <b>the collector looks stopped</b> (no run for over two intervals). Run <b>npm run collect</b> in Tools/c4-live; the projected counters are frozen.`
            : a.state === 'late' ? ' - the next run is overdue.' : `, next run in about <b>${M.ago(a.next)}</b>. Counters project the current mining rates forward.`;
        const notes = M.qualityNotes(S.latest.quality).concat((S.loadErr || []).map(f => `${f} could not be loaded, so the panels that use it are empty.`));
        if (!LOCAL) {
            const wait = buttonWait();
            const label = S.refreshing ? 'Refreshing...' : wait > 0 ? `Refresh in ${M.ago(wait)}` : 'Refresh';
            const extra = (S.updateReading ? ['The game was updated on chain. Reading the new state...'] : [])
                .concat(S.updateFailed ? ['The game was updated on chain, but the new state could not be read. This is still your saved data from before the update. Press Refresh to try again.']
                    : S.refreshErr ? ['The read from the z.ink chain failed, so this is still your saved data.'] : [])
                // this tab's read, or a saved copy (reload, another tab) whose read started the new version (P3)
                .concat(S.updateNote || (S.latest.epoch && S.latest.epoch.changed === true) ? ['The game was updated on chain, so history and events start again from this read.'] : [])
                .concat(Array.isArray(S.latest.fleets) && !S.latest.fleets.length ? ['No fleets were found on chain at this read.'] : [])
                .concat(S.notSaved ?['This browser could not save the data, so it will load again next time.'] : []);
            el.innerHTML = `<div class="c4-glass c4-age c4-saved${a.state !== 'ok' ? ' stale' : ''}" id="c4AgeBox"><span>Saved data from <b>${M.ago(a.age)} ago</b> (${esc(when)})</span><button type="button" class="c4-refresh" data-c4-refresh${S.refreshing || wait > 0 ? ' disabled' : ''}>${label}</button></div>`
                + notes.concat(extra).map(n => `<div class="c4-glass c4-age c4-qual">${esc(n)}</div>`).join('');
            $('.c4-live-dot').classList.toggle('stale', a.state !== 'ok');
            queueInsets();
            return;
        }
        // .lg = the full sentence (desktop); .sm = a one-line chip for phones, where the banner must not eat the map
        // (v3: the stopped banner took 70 of 354 map px at 390x844). The chip folds the quality notes into a count.
        const short = a.state === 'stopped' ? `<b>Collector stopped</b> · snapshot ${M.ago(a.age)} ago` : a.state === 'late' ? `Run overdue · snapshot <b>${M.ago(a.age)}</b> ago` : `Snapshot <b>${M.ago(a.age)}</b> ago · next in ${M.ago(a.next)}`;
        const nNote = notes.length ? ` · ${notes.length} note${notes.length === 1 ? '' : 's'}` : '';
        // v7: stopped = a compact amber chip (one line on desktop too); the full instruction is its tooltip and opens on click
        const stopTip = 'The collector looks stopped: no run for over two intervals. Run "npm run collect" in Tools/c4-live; the projected counters are frozen.';
        const lg = a.state === 'stopped'
            ? `<button type="button" class="c4-stopchip" data-age-detail aria-expanded="${S.ageOpen ? 'true' : 'false'}" title="${esc(stopTip)}"><i aria-hidden="true"></i>Collector stopped</button> snapshot <b>${M.ago(a.age)} ago</b> (${esc(when)})${S.ageOpen ? `<span class="c4-stopdetail">${tail}</span>` : ''}`
            : `Snapshot <b>${M.ago(a.age)} ago</b> (${esc(when)})${tail}`;
        el.innerHTML = `<div class="c4-glass c4-age${a.state !== 'ok' ? ' stale' : ''}${a.state === 'stopped' ? ' stopped' : ''}${a.state === 'stopped' && S.ageOpen ? ' open' : ''}" id="c4AgeBox"${notes.length ? ` title="${esc(notes.join('\n'))}"` : a.state === 'stopped' ? ` title="${esc(stopTip)}"` : ''}><span class="lg">${lg}</span><span class="sm">${short}${nNote}</span></div>`
            + notes.map(n => `<div class="c4-glass c4-age c4-qual">${esc(n)}</div>`).join('');
        $('.c4-live-dot').classList.toggle('stale', a.state !== 'ok');
        queueInsets();
    }

    // ================================================================== HUD
    function renderKpis() {
        const k = S.D.kpi, el = $('#c4Kpis');
        if (!el.firstChild) {
            el.innerHTML = `<div class="c4-glass c4-kpis">
                <div class="c4-kpi"><span>Players</span><b id="kpiPlayers">0</b><small id="kpiPlayersS"></small></div>
                <div class="c4-kpi"><span>Fleets</span><b id="kpiFleets">0</b><small id="kpiFleetsS"></small></div>
                <div class="c4-kpi"><span>Ships</span><b id="kpiShips">0</b><small>in those fleets</small></div>
                <div class="c4-kpi"><span>Mining fleets</span><b id="kpiMining">0</b><small id="kpiMiningS"></small></div>
                <div class="c4-kpi hot"><span>Mined (projected)</span><b id="kpiMined">0</b><small id="kpiMinedS"></small></div>
                <div class="c4-kpi"><span>In combat 24 h</span><b id="kpiCombat">0</b><small id="kpiCombatS">fleets</small></div>
                <div class="c4-kpi"><span>Destroyed now</span><b id="kpiDead">0</b><small>fleets in that state</small></div>
                <div class="c4-kpi"><span>Claim stakes</span><b id="kpiStakes">0</b><small>on chain</small></div></div>`;
        }
        const i = n => M.fmt(n, 0);
        countUp($('#kpiPlayers'), k.players, i); $('#kpiPlayersS').textContent = 'owners with fleets';
        countUp($('#kpiFleets'), k.fleets, i); $('#kpiFleetsS').textContent = `${M.fmt(k.playerFleets, 0)} player / ${M.fmt(k.npcFleets, 0)} NPC`;
        countUp($('#kpiShips'), k.ships, i);
        countUp($('#kpiMining'), k.miningFleets, i); $('#kpiMiningS').textContent = k.fleets ? M.pct(k.miningFleets / k.fleets) + ' of fleets' : '';
        countUp($('#kpiCombat'), k.combat24, i); $('#kpiCombatS').textContent = `fleets, ${M.fmt(k.eng24, 0)} engagements`;
        countUp($('#kpiDead'), k.destroyedNow, i);
        countUp($('#kpiStakes'), k.stakes, i);
        // where the bar is narrow the sub-line is hidden (CSS); its text stays readable as the tooltip
        el.querySelectorAll('.c4-kpi').forEach(x => { const s = x.querySelector('small'); x.title = x.querySelector('span').textContent + (s && s.textContent ? ': ' + s.textContent : ''); });
    }
    // the "You" box of the map controls: the colour the map uses for the visitor, one chip per own player (opens it)
    // the "Enemies" box under it: the colour the map uses for them, one chip per marked player (opens it)
    function foeBox() {
        if (!HP || !S.foes || !S.foes.size || !S.all) return '';
        const by = new Map(S.all.owners.map(o => [o.p, o]));
        const stakes = (S.latest.stakes || []).filter(k => S.foes.has(k.o)).length;
        const chips = [...S.foes].map(p => { const o = by.get(p); return `<button class="c4-chip c4-foechip" data-owner="${esc(p)}" title="Open this player">${esc(ownerPlain(p))} · ${o ? o.fleets : 0} fleet${o && o.fleets === 1 ? '' : 's'}</button>`; }).join('');
        return `<div class="c4-glass c4-box c4-mebox c4-foebox"><h4><span class="dot" style="background:var(--foe)"></span>Enemies</h4><div class="c4-chips">${chips}</div>${stakes ? `<p class="c4-menote">${stakes} claim stake${stakes === 1 ? '' : 's'} of theirs, in this colour too.</p>` : ''}<p class="c4-menote">A ring in this colour marks every system where they mine or hold a claim stake.</p></div>`;
    }
    // the way into the War Room (owner 2026-12-07): always offered; an enemy can be picked inside it
    function warBox() {
        if (!WAR || !S.latest) return '';
        const n = S.foes ? S.foes.size : 0;
        return `<div class="c4-glass c4-box c4-warbox"><button type="button" class="c4-warbtn" data-war title="The galaxy as a war table: your fleets and claim stakes against ${n ? 'your marked enemies' : 'an enemy you pick'}, with their fire power and economy">War Room</button></div>`;
    }
    const warCtx = () => ({ latest: S.latest, mine: S.mine, foes: S.foes || new Set(), name: ownerPlain, reducedMotion: RM.matches, scene: S.scene,
        // called when the War Room opens and closes: its dossier takes the place of the page's own right-hand panel
        // (owner 2026-12-07: "when the war room side panel is showing hide the other panel, and show it when we close")
        layout: () => { document.body.classList.toggle('c4-war-on', !!(WAR && WAR.isOpen())); pushInsets(true); },
        markFoe: (p, on) => (HP && typeof HP.markFoe === 'function' ? HP.markFoe(p, on) : false), openOwner: p => openOwner(p),
        openFleet: (p, fleet) => openFleetView(p, fleet), openStake: addr => openStake(addr) });
    const lore = window.C4Lore;
    let requestedLore = new URLSearchParams(location.search).get('lore');
    function openLore(chapter) {
        if (!S.latest || !lore || lore.active || WAR?.isOpen()) return;
        if (S.drawer) closeDrawer();
        $('#c4Tip').hidden = true;
        const restore = S.scene?.saveView?.();
        lore.open(S.latest.systems, S.scene, () => {
            pushInsets(true);
            pushStatLayer();
            sceneCall(scene => {
                for (const [key, on] of Object.entries(S.layers)) scene.setLayer(key, on);
                restore?.();
            });
        }, chapter);
        pushInsets(true);
        pushStatLayer();
        sceneCall(scene => {
            for (const key of Object.keys(S.layers)) scene.setLayer(key, key === 'systems');
        });
    }
    function openWar(p) { if (WAR && S.latest) WAR.open($('#c4War'), warCtx(), p || null); }
    function mineBox() {
        if (!HP || !S.mine.size || !S.all) return '';
        const mine = S.all.owners.filter(o => S.mine.has(o.p) && !o.npc);
        const stakes = (S.latest.stakes || []).filter(k => S.mine.has(k.o)).length;
        const chips = mine.map(o => `<button class="c4-chip c4-mechip" data-owner="${esc(o.p)}" title="Open your player">${esc(ownerPlain(o.p))} · ${o.fleets} fleet${o.fleets === 1 ? '' : 's'}</button>`).join('');
        return `<div class="c4-glass c4-box c4-mebox"><h4><span class="dot" style="background:var(--me)"></span>You</h4><div class="c4-chips">${chips || '<span class="c4-menone">No fleet of yours in this read.</span>'}</div>${stakes ? `<p class="c4-menote">${stakes} claim stake${stakes === 1 ? '' : 's'} of yours, in this colour too.</p>` : ''}<p class="c4-menote">A ring in this colour marks every system where you mine or hold a claim stake.</p></div>`;
    }
    function renderControls() {
        const trigger = $('#loreOpen');
        trigger.disabled = !S.latest || !lore || S.sceneState === 'loading';
        if (requestedLore !== null && !trigger.disabled) {
            const chapter = requestedLore;
            requestedLore = null;
            requestAnimationFrame(() => openLore(chapter));
        }
        const el = $('#c4Controls');
        // v7: when DACs are loaded the Faction box also carries the conquest lens switch (Colour by Faction | DAC)
        const L0 = S.dac.lens, dacOk = S.dac.state === 'ok';
        const lensRow = dacOk ? `<div class="c4-chips c4-hud-lens" role="group" aria-label="Colour the map by"><span class="lab">Colour</span><button type="button" class="c4-chip${L0.on ? '' : ' on'}" data-dac-colour="faction" aria-pressed="${L0.on ? 'false' : 'true'}">Faction</button><button type="button" class="c4-chip${L0.on ? ' on' : ''}" data-dac-colour="dac" aria-pressed="${L0.on ? 'true' : 'false'}">DAC</button></div>`
            + (L0.on ? `<p class="c4-hud-lensnote">Map coloured by DAC conquest: ${esc(L0.metrics.map(m => M.CONQUEST_LABEL[m]).join(' + '))}${L0.scope ? `, ${esc(L0.scope)} only` : ''}${S.dac.example ? ' <b class="c4-exmark">EXAMPLE</b>' : ''}</p>` : '') : '';
        el.innerHTML = `<div class="c4-glass c4-box"><h4>Faction</h4><div class="c4-chips">${FILTERS.map(([v, l]) =>
            `<button class="c4-chip${S.filter === v ? ' on' : ''}" data-filter="${v}">${v !== 'all' ? `<span class="dot fc-${v}" style="background:var(--fc)"></span>` : ''}${l}</button>`).join('')}</div>${lensRow}</div>
            <div class="c4-glass c4-box"${S.sceneState !== 'ready' ? ' hidden' : ''}><h4>Layers</h4>${LAYERS.map(([v, l]) =>
            `<label class="c4-layer"><input type="checkbox" data-layer="${v}"${S.layers[v] ? ' checked' : ''}>${l}</label>`).join('')}</div>
            ${mineBox()}${foeBox()}${warBox()}
            ${S.states || S.ownerFocus ? `<div class="c4-glass c4-box"><h4>Map focus</h4><div class="c4-chips">${S.states ? `<button class="c4-chip on" data-clear="states">${esc(M.STATE_LABEL[S.states[0]])} only &times;</button>` : ''}${S.ownerFocus ? `<button class="c4-chip on" data-clear="owner">${ownerLabel(S.ownerFocus)} &times;</button>` : ''}</div></div>` : ''}`;
        queueInsets();
    }
    function pushFilter() {
        if (!S.scene) return;
        try { S.scene.setFilter({ faction: S.filter === 'all' ? null : S.filter, states: S.states, owner: S.ownerFocus }); } catch (e) { console.warn('C4 Live: setFilter failed', e); }
    }
    function sceneCall(fn) { if (S.scene) { try { fn(S.scene); } catch (e) { console.warn('C4 Live: scene call failed', e); } } }
    // the map is always on screen (v2). A focus asked for before the scene bundle arrived (deep link, slow network) is
    // kept and replayed by mountScene (v3 race fix)
    function focusXY(x, y, zoom) { if (S.scene) sceneCall(s => s.focusPoint(x, y, zoom)); else S.pendingPoint = [x, y, zoom]; }

    // ================================================================== dock (v2): tabs + system view, collapse, resize, insets
    // the scene draws the active tab's stats on the map; guarded because the scene may predate the contract
    function pushStatLayer() {
        if (S.scene && typeof S.scene.setStatResource === 'function') { try { S.scene.setStatResource(S.res); } catch (e) { console.warn('C4 Live: setStatResource failed', e); } }
        if (S.scene && typeof S.scene.setStatLayer === 'function') { try { S.scene.setStatLayer(lore?.active ? null : M.STAT_TABS.includes(S.tab) ? S.tab : S.tab === 'dacs' ? 'dacs' : null); } catch (e) { console.warn('C4 Live: setStatLayer failed', e); } }
    }
    function setTab(tab) {
        S.tab = tab;
        if (tab === 'resource' && !S.bodyIdx) S.rendered.resource = false;   // re-entering after a failed load retries (F3)
        pushStatLayer();
        showView('tab');
        renderTab(tab, true);
        resourceUrl();
    }
    // swap the dock content: the outgoing section fades out, the incoming one fades/rises in (CSS), cards stagger
    let viewTok = 0;
    function showView(view) {
        S.view = view === 'system' && S.sysView ? 'system' : 'tab';
        syncDockW();   // Analytics is shown large; every other view goes back to the visitor's size
        const dock = $('#c4Dock');
        dock.dataset.acc = S.view === 'system' ? 'system' : S.tab;
        document.querySelectorAll('.c4-tab').forEach(b => {
            const on = S.view === 'system' ? b.dataset.view === 'system' : b.dataset.tab === S.tab;
            b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        fitTabs();
        const next = S.view === 'system' ? $('#c4SysPanel') : $('#sec-' + S.tab);
        const prev = [...document.querySelectorAll('.c4-sec.active')].filter(s => s !== next);
        const tok = ++viewTok;
        const swap = () => {
            if (tok !== viewTok) return;
            document.querySelectorAll('.c4-sec').forEach(s => { s.classList.remove('leaving'); s.classList.toggle('active', s === next); });
            $('#c4Main').scrollTop = 0;
        };
        if (!prev.length || RM.matches) { swap(); return; }
        prev.forEach(s => s.classList.add('leaving'));
        setTimeout(swap, 140);
    }
    // v4: the tab row never scrolls (a scrolled-off System tab was a 6 px sliver under the dock head). It sheds labels
    // until every tab fits: level 0 = all labelled; 1 = the inactive data tabs show icons only (the active tab and the
    // System tab keep their names); 2 = only the active tab is labelled; 3 = icons only. Every tab keeps its title
    // tooltip, which is also its accessible name when the label is hidden. Runs on any width or label change.
    function fitTabs() {
        const nav = $('#c4Tabs');
        if (!nav) return;
        // level 4 = icons only, packed closer (seven or eight tabs in a 360 px dock, since the Analytics tab)
        for (let lv = 0; lv <= 4; lv++) { nav.dataset.fit = String(lv); if (nav.scrollWidth <= nav.clientWidth + 1) return; }
    }
    function setDockCollapsed(c) {
        if (S.dock.collapsed === c) return;
        S.dock.collapsed = c;
        const dock = $('#c4Dock'), btn = $('#c4DockToggle');
        dock.classList.toggle('collapsed', c);
        btn.setAttribute('aria-expanded', c ? 'false' : 'true');
        btn.title = c ? 'Show the panel (D)' : 'Hide the panel (D)';
        try { localStorage.setItem('c4.dock.collapsed', c ? '1' : '0'); } catch (e) { /* private mode */ }
        // the size transition runs ~0.5 s: tell the scene the TARGET geometry now (it can reframe in step), then the
        // measured one when the transition ends; resize-observer readings in between are ignored
        S.dock.anim = !RM.matches;
        pushInsets(true, targetDockRect());
        clearTimeout(S.dock.animT);
        if (!S.dock.anim) pushInsets(true);
        else S.dock.animT = setTimeout(() => { if (S.dock.anim) { S.dock.anim = false; pushInsets(false); } }, 900);   // transitionend can be skipped
    }
    function setDockWidth(w, persist) {
        const max = Math.max(DOCK_MIN, Math.min(DOCK_MAX, Math.round(window.innerWidth * 0.6)));
        S.dock.w = Math.round(Math.max(DOCK_MIN, Math.min(max, w)));
        document.documentElement.style.setProperty('--dock-w', dockW() + 'px');
        if (persist) { try { localStorage.setItem('c4.dock.w', String(S.dock.w)); } catch (e) { /* private mode */ } }
        svFit();
    }
    // the dock's width now: the visitor's own width (S.dock.w), or min(1000px, 62vw) when expanded. Phones keep the bottom
    // sheet, whatever was saved. Never narrower than the visitor's own width.
    // Analytics open (and not shrunk by the visitor): the full page width less the edge margins, like the claim stake view.
    const anBig = () => S.view === 'tab' && S.tab === 'analytics' && !S.dock.anOff && !SHEET_MQ.matches;
    const onAn = () => S.view === 'tab' && S.tab === 'analytics' && !SHEET_MQ.matches;
    // on Analytics the size is that tab's own (large, or the visitor's normal width once they shrank it): the remembered
    // wide choice belongs to the other tabs and is never changed from here
    const dockBig = () => onAn() ? anBig() : S.dock.wide && !SHEET_MQ.matches;
    function dockW() {
        if (SHEET_MQ.matches) return S.dock.w;
        if (onAn()) return anBig() ? Math.max(S.dock.w, Math.round(Math.min(AN_MAX, window.innerWidth * AN_FRAC - 2 * EDGE))) : S.dock.w;
        return S.dock.wide ? Math.max(S.dock.w, Math.round(Math.min(WIDE_MAX, window.innerWidth * WIDE_FRAC))) : S.dock.w;
    }
    // apply the dock's width when what decides it changed (tab, view, the size button); the map follows as for expand
    function syncDockW() {
        const w = dockW();
        syncWideBtn();
        if (w === S.dock.lastW) return;
        const first = !S.dock.lastW; S.dock.lastW = w;
        setDockWidth(S.dock.w, false);
        if (first) return;
        S.dock.anim = !RM.matches;
        pushInsets(true, targetDockRect());
        clearTimeout(S.dock.animT);
        if (!S.dock.anim) pushInsets(true);
        else S.dock.animT = setTimeout(() => { if (S.dock.anim) { S.dock.anim = false; pushInsets(false); } }, 900);
    }
    // expand / restore the dock. byUser = the button (remembered, and it disarms the automatic expansion); otherwise the
    // automatic one from opening Analytics (not remembered)
    function setDockWide(on, byUser) {
        on = !!on;
        if (byUser) { S.dock.wideUsed = true; try { localStorage.setItem('c4.dock.wide', on ? '1' : '0'); } catch (e) { /* private mode */ } }
        S.dock.wide = on;
        syncDockW();   // the width transition runs ~0.55 s: the map gets the TARGET geometry now, the measured one when it ends
    }
    function syncWideBtn() {
        const b = $('#c4DockWide'); if (!b) return;
        b.setAttribute('aria-pressed', dockBig() ? 'true' : 'false');
        b.title = dockBig() ? 'Back to the normal panel size' : 'Make the panel larger';
        $('#c4Dock').classList.toggle('wide', dockBig());
    }
    // the stake view sits left of the dock; beside an expanded dock it would be a sliver, so below SV_FULL_PX it covers the page
    function svFit() {
        const el = $('#c4StakeView'); if (!el) return;
        const left = window.innerWidth - dockW() - 3 * EDGE;
        el.classList.toggle('sv-full', dockBig() && !SHEET_MQ.matches && left < SV_FULL_PX);
    }
    // the layout box of an element without its running transform (a spring slide is mid-flight when we measure)
    function layoutRect(el) {
        const r = el.getBoundingClientRect();
        const tf = getComputedStyle(el).transform;
        if (!tf || tf === 'none') return r;
        try { const m = new DOMMatrixReadOnly(tf); return { left: r.left - m.e, right: r.right - m.e, top: r.top - m.f, bottom: r.bottom - m.f }; } catch (e) { return r; }
    }
    // where the dock WILL be once the collapse/expand transition settles
    function targetDockRect() {
        const W = window.innerWidth, H = window.innerHeight;
        if (SHEET_MQ.matches) { const h = S.dock.collapsed ? RAIL : Math.round(H * 0.58); return { left: 0, right: W, top: H - h, bottom: H }; }
        const w = S.dock.collapsed ? RAIL : dockW();
        return { left: W - EDGE - w, right: W - EDGE, top: EDGE, bottom: H - EDGE };
    }
    // the floating HUD boxes the map shows through (v3 `avoid`): map controls, brand, age / collector banner and quality
    // notes, the ship hint while shown. Hidden boxes (display:none) have no client rects and drop out.
    function hudRects() {
        const els = [...document.querySelectorAll('#c4Controls > .c4-glass, .c4-brand, #c4Age > .c4-age, #c4DacEx')];
        const hint = $('#c4ShipHint'); if (hint && hint.classList.contains('show')) els.push(hint);
        // layoutRect: the box where it settles, without a running transform (the hint rises 4 px as it fades in)
        return els.filter(el => el.getClientRects().length).map(layoutRect);
    }
    function currentInsets(dockRect) {
        const map = $('#c4Map').getBoundingClientRect();
        const kpi = $('#c4Kpis'), drawer = $('#c4Drawer');
        return M.coverInsets(map, {
            sheet: SHEET_MQ.matches,
            dock: lore?.active ? layoutRect($('#lorePanel')) : dockRect || layoutRect($('#c4Dock')),
            drawer: WAR && WAR.isOpen() && $('#c4War .war-panel') ? layoutRect($('#c4War .war-panel')) : S.drawer && drawer.classList.contains('open') ? layoutRect(drawer) : null,
            kpi: kpi.offsetParent ? kpi.getBoundingClientRect() : null,
            avoid: hudRects()
        });
    }
    // send the covered map area to the scene when it changed (force = send even if equal, e.g. right after mount)
    function pushInsets(force, dockRect) {
        let ins = currentInsets(dockRect);
        const css = document.documentElement.style, prev = [css.getPropertyValue('--ins-r'), css.getPropertyValue('--ins-b'), css.getPropertyValue('--kpi-b')].join();
        css.setProperty('--ins-r', ins.right + 'px');
        css.setProperty('--ins-b', ins.bottom + 'px');
        css.setProperty('--kpi-b', ins.top + 'px');
        // the HUD boxes are placed BY these variables (map controls under the KPI bar, banner above the sheet): when they
        // moved, measure again so the `avoid` rects describe where the boxes are now, not where they were
        if ([ins.right + 'px', ins.bottom + 'px', ins.top + 'px'].join() !== prev) ins = currentInsets(dockRect);
        if (!force && M.sameInsets(ins, S.insets)) return;
        S.insets = ins;
        if (S.scene && typeof S.scene.setInsets === 'function') { try { S.scene.setInsets(ins); } catch (e) { console.warn('C4 Live: setInsets failed', e); } }
    }
    let insRaf = 0;
    function queueInsets() { if (S.dock.anim || insRaf) return; insRaf = requestAnimationFrame(() => { insRaf = 0; pushInsets(false); }); }
    function wireDock() {
        let w = 440, c = false, wd = null;
        try { w = +localStorage.getItem('c4.dock.w') || 440; c = localStorage.getItem('c4.dock.collapsed') === '1'; wd = localStorage.getItem('c4.dock.wide'); } catch (e) { /* private mode */ }
        S.dock.wideUsed = wd === '1' || wd === '0'; S.dock.wide = wd === '1';
        syncWideBtn();
        setDockWidth(w, false);
        if (c) { S.dock.collapsed = true; $('#c4Dock').classList.add('collapsed'); $('#c4DockToggle').setAttribute('aria-expanded', 'false'); $('#c4DockToggle').title = 'Show the panel (D)'; }
        const dock = $('#c4Dock');
        dock.addEventListener('transitionend', e => { if (e.target === dock && /width|height|transform/.test(e.propertyName)) { S.dock.anim = false; pushInsets(false); } });
        $('#c4Drawer').addEventListener('transitionend', e => { if (e.target.id === 'c4Drawer' && e.propertyName === 'transform') pushInsets(false); });
        // the HUD boxes too: their size feeds the scene's `avoid` rects (renderControls / renderAge / the ship hint also
        // queue an update, since a child of a full-width container can change size without the container doing so)
        if (window.ResizeObserver) { const ro = new ResizeObserver(queueInsets); [$('#c4Map'), dock, $('#c4Kpis'), $('#c4Controls'), $('.c4-brand'), $('#c4Age'), $('#c4ShipHint')].forEach(el => el && ro.observe(el)); }
        // tab fit: the dock box (its size never depends on the labels, so shedding one cannot loop the observer), then
        // once more when the web fonts land (Orbitron is wider than the fallback)
        if (window.ResizeObserver) new ResizeObserver(fitTabs).observe(dock);
        window.addEventListener('resize', fitTabs);
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitTabs, () => {});
        fitTabs();
        window.addEventListener('resize', () => { setDockWidth(S.dock.w, false); queueInsets(); });
        if (SHEET_MQ.addEventListener) SHEET_MQ.addEventListener('change', () => { syncDockW(); svFit(); pushInsets(false); });
        // drag the dock's left edge to resize (desktop only)
        const grip = $('#c4DockGrip');
        grip.addEventListener('pointerdown', e => {
            if (S.dock.collapsed || SHEET_MQ.matches || dockBig()) return;     // the expanded width is fixed; restore it first
            e.preventDefault(); grip.setPointerCapture(e.pointerId); dock.classList.add('resizing');
            const move = ev => { setDockWidth(window.innerWidth - EDGE - ev.clientX, false); queueInsets(); };
            const up = () => { grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); dock.classList.remove('resizing'); setDockWidth(S.dock.w, true); pushInsets(false); };
            grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
        });
    }
    function renderTab(tab, animate) {
        if (!S.D) return;
        const el = $('#sec-' + tab);
        if (!S.rendered[tab]) { ({ mining: renderMining, resource: renderResource, combat: renderCombat, fleets: renderFleets, owners: renderOwners, analytics: renderAnalytics, dacs: renderDacs })[tab](el); S.rendered[tab] = true; }
        if (animate) animateIn(el);
    }
    // ---- Analytics tab (2026-11-22): c4-analytics.js builds the model from latest.json (+ bodies.json for planet types)
    // and draws it at the width the pane has now; it is drawn again when the pane changes width (expand, window resize)
    const AN_LABEL = { governance: 'Governance', mining: 'Mining', council: 'Council rank', stakes: 'Claim stakes', compare: 'Ships vs stakes', economy: 'Emission', crafting: 'Crafting', combat: 'Combat', scanning: 'Scanning' };
    // ---- Combat and Scanning (2026-12-02): each is read only when ITS section is first opened (c4-analytics.js calls
    // opts.onOpen), never on page load or tab open. Combat loads c4-balance-model.js, the chain ship table
    // (Data/ship-config-combat-data.js, ~100 KB gzipped) and ship-roles.json; Scanning makes one chain read through the
    // browser collector (about 80 requests + 1 per fleet). The scanning document stays in memory only, never stored.
    const SCAN_CAP = 150;   // every visitor who opens Scanning pays about 80 calls + 1 per fleet on the shared public RPC: 300 fleets was 379 calls and 42 s at 8 at once (measured 2026-12-02)
    const loadScript = src => new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = () => reject(new Error(src.split('?')[0] + ' did not load')); document.head.append(s); });
    function loadBalance() { return S.an.balP || (S.an.balP = (window.C4Balance ? Promise.resolve() : loadScript('c4-balance-model.js?v=61a4b9b9ae')).catch(e => { S.an.balP = null; throw e; })); }
    function anOpen(id) {
        if (id === 'combat' && !S.an.bal.combat) startCombat();
        else if (id === 'scanning' && !S.an.bal.scanning) startScanning();
    }
    function anRetry(id) { if (id === 'scanning' && S.an.bal.scanning && S.an.bal.scanning.failed) { S.an.bal.scanning = null; startScanning(); } }
    const pxNow = () => (S.latest && S.latest.ref && S.latest.ref.px) || null;
    function startCombat() {
        S.an.bal.combat = { pending: true }; swapSection('combat');
        const roles = fetch('ship-roles.json', { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error('ship-roles.json answered ' + r.status); return r.json(); });
        const table = window.shipConfigCombat ? Promise.resolve() : loadScript('../Data/ship-config-combat-data.js?v=0c31897517');
        // a file that did not load is passed as absent: the model then says which block it is missing, never zeros
        const observed = window.c4CombatObserved ? Promise.resolve() : loadScript('../Data/c4-combat-observed-data.js?v=02b37155ed');
        Promise.allSettled([loadBalance(), roles, table, observed]).then(([b, r, t, o]) => {
            [b, r, t, o].forEach(x => { if (x.status === 'rejected') console.warn('C4 Live: combat input', x.reason); });
            if (b.status === 'rejected' || !window.C4Balance) { S.an.bal.combat = { failed: true, why: 'the balance model did not load' }; return; }
            S.an.rolesDoc = r.status === 'fulfilled' ? r.value : null;
            S.an.bal.combat = { model: combatModel(), latest: S.latest, observed: observedModel() };
        }).catch(e => { console.warn('C4 Live: combat', e); S.an.bal.combat = { failed: true, why: 'the figures could not be computed', observed: observedModel() }; }).then(() => swapSection('combat'));
    }
    const combatModel = () => window.C4Balance.buildCombat({ latest: S.latest, events: S.events, table: window.shipConfigCombat || null, roles: S.an.rolesDoc || null, px: pxNow(), now: Math.floor(Date.now() / 1000) });
    // the measured damage table's input; a read that fails here must not take the rest of the section down
    // only fleets in the latest chain read are shown: rows of fleets no longer on chain are counted in offChain for the caption
    const observedModel = () => {
        try {
            const ob = window.c4CombatObserved, filter = !!(ob && Array.isArray(ob.rows) && S.latest);
            const rows = filter ? M.onChainRows(S.latest, ob.rows) : null;
            const O = window.C4Balance.buildObserved({ observed: filter ? Object.assign({}, ob, { rows }) : ob || null, table: window.shipConfigCombat || null, roles: S.an.rolesDoc || null });
            if (filter && O && !O.missing) { const keep = new Set(rows); const off = ob.rows.filter(r => r && typeof r === 'object' && !keep.has(r)); O.offChain = { fleets: off.length, attacks: off.reduce((t, r) => t + (Number(r.attacks) || 0), 0) }; }
            return O;
        } catch (e) { console.warn('C4 Live: observed combat', e); return null; }
    };
    function startScanning() {
        const L = S.latest || {};
        const players = (L.fleets || []).filter(f => f && Number(f.npc) === 0 && typeof f.a === 'string');
        const xp = new Map((L.owners || []).map(o => [o.p, (o.xp && o.xp.dataRunner && Number(o.xp.dataRunner.xp)) || 0]));
        const fleets = players.slice().sort((a, b) => (xp.get(b.o) || 0) - (xp.get(a.o) || 0) || (a.a < b.a ? -1 : 1)).slice(0, SCAN_CAP).map(f => f.a);
        S.an.bal.scanning = { pending: true, progress: null }; swapSection('scanning');
        const onProgress = (done, total) => {
            const s = S.an.bal.scanning; if (!s || !s.pending) return;
            s.progress = { done, total };
            const p = document.querySelector('#c4an-scanning [data-an-prog]');
            if (p && Number.isFinite(done) && Number.isFinite(total)) p.textContent = `Reading scanning from the chain... ${done} of ${total}`;
        };
        Promise.all([loadBalance(), loadCollector()]).then(() => {
            if (typeof window.C4Collect.scanning !== 'function') throw new Error('this collector build has no scanning read');
            return window.C4Collect.scanning({ fleets, maxFleets: SCAN_CAP, concurrency: 8, onProgress });   // 8 at once: half the wait of 4 (300 fleets: 42 s against 80.5 s, no errors)
        }).then(doc => {
            const q = (doc && doc.quality) || {};
            const od = Array.isArray(doc && doc.odds) ? doc.odds.find(o => o && o.status !== 'unavailable' && typeof o.basis === 'string') : null;
            // a region is named by its systems in this read: the first two by name
            const byR = new Map();
            for (const s of L.systems || []) if (s && Number.isInteger(s.r) && typeof s.n === 'string') (byR.get(s.r) || byR.set(s.r, []).get(s.r)).push(s.n);
            const regionNames = {};
            for (const [r, n] of byR) { n.sort(); regionNames[r] = n.slice(0, 2).join(', ') + (n.length > 2 ? ', ...' : ''); }
            S.an.bal.scanning = { model: window.C4Balance.buildScanning({ doc, latest: L, px: pxNow(), now: Math.floor(Date.now() / 1000) }), asked: Number.isFinite(q.fleetsAsked) ? q.fleetsAsked : fleets.length, players: players.length, quality: { capped: q.capped === true }, oddsBasisText: od ? od.basis : '', regionNames };
        // .catch, not a second argument: a throw while building the model must also end in the failed state with its retry, never in "Reading..." for ever
        }).catch(e => { console.warn('C4 Live: scanning read', e); S.an.bal.scanning = { failed: true, why: /timed out/.test(String(e && e.message)) ? 'the read took too long' : 'the chain did not answer every request' }; })
            .then(() => swapSection('scanning'));
    }
    // the balance input of A.build; the combat figures follow a newer collector read
    function anBalance() {
        const c = S.an.bal.combat;
        // the measured table of a failed combat section follows a newer read too (only fleets on chain are shown)
        if (c && c.failed && c.observed && c.observedFor !== S.latest && window.C4Balance) { c.observed = observedModel(); c.observedFor = S.latest; }
        if (c && c.model && c.latest !== S.latest && window.C4Balance) { try { c.model = combatModel(); c.observed = observedModel(); c.latest = S.latest; } catch (e) { console.warn('C4 Live: combat', e); } }
        return S.an.bal;
    }
    const anBuild = A => A.build(S.latest, S.bodies ? { bodies: S.bodies } : null, S.an.craft || null, anBalance());
    function renderAnalytics(el) {
        const A = window.C4Analytics;
        if (S.an.ro) { S.an.ro.disconnect(); S.an.ro = null; }
        if (!A || typeof A.build !== 'function' || typeof A.render !== 'function') { el.innerHTML = note('The analytics charts did not load (c4-analytics.js). Reload the page to try again.'); return; }
        el.innerHTML = `<nav class="c4an-nav" id="c4AnNav" aria-label="Analytics sections">${(A.sections || []).map(id => `<button type="button" data-an="${esc(id)}">${esc(AN_LABEL[id] || id)}</button>`).join('')}</nav><div class="c4an-mount" id="c4AnMount"></div>`;
        if (!S.bodies && !S.bodiesP && !S.bodiesErr) loadBodies();   // planet types; the charts draw first without them and again when they land
        // crafting jobs per recipe: one chain read through the browser collector, asked for once per page load. When it
        // lands only the Crafting section is swapped in, so an open detail card elsewhere on the tab stays open.
        if (!S.an.craft) {
            S.an.craft = { pending: true };
            loadCollector().then(() => { if (typeof window.C4Collect.crafting !== 'function') throw new Error('this collector build has no crafting read'); return window.C4Collect.crafting(); })
                .then(doc => { S.an.craft = doc && Array.isArray(doc.recipes) ? doc : { failed: true }; }, e => { console.warn('C4 Live: crafting read', e); S.an.craft = { failed: true }; })
                .then(swapCrafting);
        }
        S.an.w = 0;
        paintAnalytics();
        const pane = $('#c4Main');
        if (pane && !S.an.spy) {
            let raf = 0;
            S.an.spy = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; spyAnalytics(); }); };
            pane.addEventListener('scroll', S.an.spy, { passive: true });
        }
        spyAnalytics();
        const mount = $('#c4AnMount');
        if (window.ResizeObserver) {
            S.an.ro = new ResizeObserver(() => { clearTimeout(S.an.t); S.an.t = setTimeout(() => { const m = $('#c4AnMount'); if (m && Math.abs(m.clientWidth - S.an.w) >= 2 && m.clientWidth > 0) paintAnalytics(); }, 120); });
            S.an.ro.observe(mount);
        }
    }
    // a dot or row card in the Analytics tab asks the page to open what it names: an owner, a fleet's owner, or a claim stake; the tab stays as it is
    function anPick(p) {
        if (!p || typeof p.id !== 'string' || !p.id) return;
        if (p.kind === 'owner') openOwner(p.id);
        else if (p.kind === 'stake') openStake(p.id);
        else if (p.kind === 'fleet') { const f = ((S.latest && S.latest.fleets) || []).find(x => x && x.a === p.id); if (f && f.o) openOwner(f.o); }
    }
    // the crafting read landed: draw the tab off-screen at the same width and move only its Crafting section into the page
    function swapCrafting() { swapSection('crafting'); }
    // the same for any one section (crafting, combat, scanning): the rest of the tab, and an open detail card, stay as they are
    function swapSection(id) {
        const A = window.C4Analytics, m = $('#c4AnMount'), old = m && m.querySelector('#c4an-' + id);
        if (!A || !m || !S.latest) return;
        if (!old || !m._c4an) { if (S.tab === 'analytics') paintAnalytics(); return; }
        try {
            const tmp = document.createElement('div'), model = anBuild(A);
            A.render(tmp, model, { width: S.an.w || m.clientWidth || 360, reducedMotion: true, esc, isMine: anIsMine, fleetOwner: fleetOwnerOf });   // the same "yours" marks as the full paint
            const fresh = tmp.querySelector('#c4an-' + id);
            if (fresh) { old.replaceWith(fresh); m._c4an.model[id] = model[id]; }
        } catch (e) { console.warn('C4 Live: ' + id + ' section', e); }
    }
    // mark the nav button of the section the reader is in: the last section whose top has passed the nav row
    function spyAnalytics() {
        const nav = $('#c4AnNav'), pane = $('#c4Main');
        if (!nav || !pane || S.tab !== 'analytics') return;
        const line = nav.getBoundingClientRect().bottom + 0.3 * pane.clientHeight;   // a section counts once its top is in the upper third of the pane
        let cur = null;
        nav.querySelectorAll('[data-an]').forEach(b => { const sec = document.getElementById('c4an-' + b.dataset.an); if (sec && (cur === null || sec.getBoundingClientRect().top <= line)) cur = cur === null || sec.getBoundingClientRect().top <= line ? b.dataset.an : cur; });
        nav.querySelectorAll('[data-an]').forEach(b => { const on = b.dataset.an === cur; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
    }
    // the owner profile of a fleet account in this read ('' when the fleet is not in it): rows keyed by fleet (the measured damage table) carry no owner of their own
    let fleetOwnerIdx = null, fleetOwnerFor = null;
    function fleetOwnerOf(a) {
        if (fleetOwnerFor !== S.latest) { fleetOwnerFor = S.latest; fleetOwnerIdx = new Map(((S.latest && S.latest.fleets) || []).map(f => [f.a, f.o])); }
        return fleetOwnerIdx.get(a) || '';
    }
    const anIsMine = p => !!p && S.mine.has(p);
    function paintAnalytics() {
        const A = window.C4Analytics, m = $('#c4AnMount');
        if (!A || !m || !S.latest) return;
        // the pane may be hidden (clientWidth 0) while another tab fades out: use the width the dock is heading for
        const w = m.clientWidth > 0 ? m.clientWidth : Math.max(240, (S.dock.collapsed ? S.dock.w : dockW()) - 2 * 13 - 2);
        const main = $('#c4Main'), top = main ? main.scrollTop : 0;
        try { A.render(m, anBuild(A), { width: w, reducedMotion: RM.matches, esc, onPick: anPick, onOpen: anOpen, onRetry: anRetry, isMine: anIsMine, fleetOwner: fleetOwnerOf }); S.an.w = m.clientWidth > 0 ? m.clientWidth : w; }
        catch (e) { console.warn('C4 Live: analytics failed', e); m.innerHTML = note('The analytics charts could not be drawn from this data.'); }
        if (main) main.scrollTop = top;
    }
    const card = (cls, i, title, sub, body) => `<div class="c4-card ${cls}" style="--i:${i}"><h3>${title}</h3>${sub ? `<p class="sub">${sub}</p>` : ''}${body}</div>`;
    const note = html => `<div class="c4-note">${html}</div>`;
    function bars(rows, opt) {
        opt = opt || {};
        const max = opt.max || Math.max(...rows.map(r => r.v), 0) || 1;
        return `<div class="c4-bars">${rows.map((r, i) => `<div class="c4-bar${r.click ? ' click' : ''}${r.on ? ' on' : ''}${r.me ? ' c4-me' : ''}" style="--i:${i}"${r.click ? ` ${r.click}` : ''}${r.tip ? ` data-tip="${esc(r.tip)}"` : ''}>
            <span class="lab" title="${esc(r.labText || '')}">${r.lab}</span>
            <span class="trk">${(r.parts || [{ v: r.v, c: r.c }]).map(p => `<i style="--w:${Math.max(p.v > 0 ? 0.6 : 0, 100 * p.v / max)}%;${p.c ? `--c:${p.c}` : ''}"></i>`).join('')}</span>
            <span class="val">${r.val}</span>${r.extra || ''}</div>`).join('')}</div>`;
    }

    // ================================================================== Mining
    function renderMining(el) {
        const m = S.D.mining;
        if (!m.ups) { el.innerHTML = `<p class="c4-verdict">${S.D.verdicts.mining}</p>`; return; }
        const top = m.resources.slice(0, RES_ROWS);
        const rest = m.resources.slice(RES_ROWS);
        const rows = top.map(r => ({ lab: esc(r.r), labText: r.r, v: r.ups, val: `${M.fmt(r.ups)}<em>${M.pct(r.share)}</em>`, extra: `<span class="live" data-live-ups="${r.ups}">0</span>` }));
        if (rest.length) { const u = rest.reduce((s, r) => s + r.ups, 0); rows.push({ lab: `${rest.length} other resources`, labText: rest.map(r => r.r).join(', '), v: u, c: 'var(--text-dim)', val: `${M.fmt(u)}<em>${M.pct(u / m.ups)}</em>`, extra: `<span class="live" data-live-ups="${u}">0</span>` }); }
        const res = `<div class="c4-res"><div class="c4-res-head"><span>Resource</span><span></span><span>u/s, share</span><span>Projected</span></div>${bars(rows)}</div>`;

        // v3: the main resource sits under the asteroid's system (two-line cell) so the table fits the dock column
        const astRows = m.asteroids.slice(0, 12).map(a => `<tr${a.owners.some(x => S.mine.has(x.p)) ? ' class="c4-me"' : ''} data-ast="${esc(a.a)}"><td class="l c2"><b>${esc(a.sysName)}</b><small>${esc(a.topRes)} ${M.pct(a.topResShare)}</small></td><td class="n">${a.fleets}</td><td class="n">${a.ownerCount}</td><td class="n">${M.fmt(a.ups)}</td></tr>`).join('');
        const ast = `<div class="c4-tw"><table class="c4-table c4-fit"><thead><tr><th title="asteroid's system / its main resource">Asteroid / resource</th><th>Fleets</th><th>Owners</th><th>u/s</th></tr></thead><tbody>${astRows}</tbody></table></div>`;

        const ownRows = m.owners.filter(o => !o.npc).slice(0, 10).map(o => ({ lab: `${fa(o.group)} <span class="addr">${ownerLabel(o.p)}</span>`, labText: ownerPlain(o.p) + ' - ' + o.p, v: o.ups, me: S.mine.has(o.p), val: `${M.fmt(o.ups)}<em>${M.pct(o.ups / m.ups)}</em>`, click: `data-owner="${esc(o.p)}"` }));
        const fltRows = m.fleets.slice(0, 10).map(x => ({ lab: esc(x.f.n || M.shortAddr(x.f.a)) + meTag(x.f.o), me: S.mine.has(x.f.o), labText: `${x.f.n} - owner ${ownerPlain(x.f.o)} (${x.f.o})`, v: x.ups, val: `${M.fmt(x.ups)}<em>${M.pct(x.ups / m.ups)}</em>`, click: `data-owner="${esc(x.f.o)}" data-fx="${x.f.x}" data-fy="${x.f.y}"` }));

        el.innerHTML = `<p class="c4-verdict">${S.D.verdicts.mining}</p><div class="c4-grid">
            ${card('w8', 0, 'Live output by resource', `${m.resources.length} resources from ${m.miningFleets} fleets; the right column ticks at the current rate.`, res)}
            ${card('w4', 1, 'How concentrated', `Cumulative share of output by owners, largest first. Hover to read any point.`, lorenz(m))}
            ${card('w6', 2, 'Top asteroids', `${m.asteroids.length} asteroids are being mined. Click one for who mines it.`, ast)}
            ${card('w6', 3, 'Mined, settled on chain', 'Asteroid counters diffed over each run, scaled to an approximate hourly rate. Counters move only when a fleet\'s mining settles, so this lags the live rate.', minedChart())}
            ${card('w6', 4, 'Top mining owners', `${m.miningOwners} owners mine. Click for the owner.`, bars(ownRows))}
            ${card('w6', 5, 'Top mining fleets', 'Click to fly there and open the owner.', bars(fltRows))}
        </div>`;
    }
    // ================================================================== Resource (2026-11-13)
    // bodies.json is needed: the tab starts its (memoised) load and re-renders when it lands or fails
    const RES_LIST = 12;
    function resourceIndexNow() { return S.bodies ? M.resourceIndex(S.bodies, S.latest.systems) : []; }
    function pickResource() {
        if (S.res) return S.res;
        let r = null; try { r = sessionStorage.getItem('c4.res'); } catch (e) { /* private mode */ }
        const idx = resourceIndexNow();
        S.res = r && idx.some(x => x.r === r) ? r : M.defaultResource(idx, S.D.mining.resources, M.placedCount(S.latest.systems));
        return S.res;
    }
    // review F1: a pick rebuilds only #c4ResBody (verdict + cards), never the picker row, so the select keeps focus and
    // ArrowUp / ArrowDown step through resources one change at a time
    function setResource(name) {
        if (typeof name !== 'string' || !name || name === S.res) return;
        S.res = name;
        try { sessionStorage.setItem('c4.res', name); } catch (e) { /* private mode */ }
        sceneCall(s => { if (typeof s.setStatResource === 'function') s.setStatResource(name); });
        const body = $('#c4ResBody'), sel = $('#c4ResSel');
        if (S.tab === 'resource' && body && sel && S.bodyIdx) {
            const idx = resourceIndexNow();
            if (idx.some(x => x.r === name)) sel.querySelectorAll('option[data-nf]').forEach(o => o.remove());   // a stale "not found" entry goes
            body.innerHTML = resourceBody(name);
        } else { S.rendered.resource = false; if (S.tab === 'resource') renderTab('resource', false); }
        resourceUrl();
    }
    // the URL follows the Resource tab (?tab=resource&res=...); leaving the tab drops both, other params stay
    function resourceUrl() {
        if (!window.history || typeof history.replaceState !== 'function') return;
        try {
            const u = new URL(location.href), p = u.searchParams;
            if (S.tab === 'resource') { p.set('tab', 'resource'); if (S.res) p.set('res', S.res); else p.delete('res'); }
            else if (p.get('tab') === 'resource') { p.delete('tab'); p.delete('res'); }
            else return;
            if (u.href !== location.href) history.replaceState(history.state, '', u.href);
        } catch (e) { /* file: or a sandboxed frame */ }
    }
    function resourceOptions(idx) {
        const q = S.resQ.trim().toLowerCase();
        const shown = idx.filter(x => !q || x.r.toLowerCase().includes(q) || x.r === S.res);
        const cur = idx.some(x => x.r === S.res) ? '' : `<option value="${esc(S.res || '')}" data-nf selected>${esc(S.res || 'none')} - not found</option>`;
        return cur + shown.map(x => `<option value="${esc(x.r)}"${x.r === S.res ? ' selected' : ''}>${esc(x.r)} - ${x.systems} system${x.systems === 1 ? '' : 's'}</option>`).join('');
    }
    function renderResource(el) {
        if (!S.bodyIdx) {
            // review F3: no load in flight (never started, or the last one failed) -> start one, so re-entering the tab
            // retries a failed bodies.json. Not while a settle is re-rendering this tab: that would retry in a loop.
            if (!S.bodiesP && !S.resSettling) loadBodies();   // its settle re-renders this tab (resourceBodiesSettled)
            const loading = !!S.bodiesP;
            el.innerHTML = `<p class="c4-verdict">Richness by resource, from every planet and asteroid.</p>${note(loading ? 'Loading planets and asteroids...' : S.bodiesUnread ? esc(UNREAD_BODIES) : '<b>bodies.json could not be loaded</b>, so resource richness cannot be shown on the map or here. The other tabs still work; open this tab again to retry.')}`;
            return;
        }
        const idx = resourceIndexNow();
        if (!idx.length) { el.innerHTML = `<p class="c4-verdict">No body in this snapshot lists a resource.</p>${note('bodies.json loaded but holds no resources with a richness.')}`; return; }
        const name = pickResource();
        sceneCall(s => { if (typeof s.setStatResource === 'function') s.setStatResource(name); });
        const picker = `<div class="c4-res-pick"><label for="c4ResSel">Resource</label>
            <input id="c4ResQ" type="search" placeholder="filter ${idx.length} resources" autocomplete="off" spellcheck="false" value="${esc(S.resQ)}" aria-label="Filter the resource list">
            <select id="c4ResSel" class="c4-dac-scope" data-res-pick aria-label="Resource shown on the map">${resourceOptions(idx)}</select></div>`;
        el.innerHTML = `${picker}<div id="c4ResBody">${resourceBody(name)}</div>`;
    }
    // a small picture of the map's ring for one "where" (planet / belt / both): the same three marks as the scene shader
    function ringMark(where) {
        const dot = 'stroke-dasharray="1.9 2.1"';
        const body = where === 'belt' ? `<circle cx="9" cy="9" r="5.5" ${dot}/>`
            : where === 'both' ? `<circle cx="9" cy="9" r="4.2"/><circle cx="9" cy="9" r="7.4" ${dot}/>`
                : '<circle cx="9" cy="9" r="5.5"/>';
        return `<svg class="c4-ring-mark" viewBox="0 0 18 18" width="18" height="18" aria-hidden="true" fill="none" stroke="${M.RES_HEX}" stroke-width="1.6">${body}</svg>`;
    }
    // the verdict + cards for one resource (everything below the picker). Units (review F7): richness is a bare number
    // everywhere ("best 6.5", no "x"); a system bar reads "total 52" because its number is a sum.
    function resourceBody(name) {
        const v = M.resourceView(S.latest, S.bodies, name, S.D.mining.resources);
        if (!v.found) return `<p class="c4-verdict">${v.verdict}</p>${note('No planet or asteroid lists it, so the map shows no bars. Pick another resource above.')}`;
        const bod = n => `${n} bod${n === 1 ? 'y' : 'ies'}`;
        // WHERE the deposit sits (owner 2026-11-15): the map draws a dotted ring for "asteroid belt only", a solid ring for
        // "planets only" and solid + dotted for both; the legend below names the three and counts the systems in each
        const sysRows = v.systems.slice(0, RES_LIST).map(s => ({ lab: `${ringMark(s.where)}${esc(s.name)}`, labText: `${s.name} (${M.RES_WHERE_TEXT[s.where]})`, v: s.sum, c: M.RES_HEX,
            val: `total ${M.fmtRich(s.sum)}<em>${bod(s.n)}</em>`, click: `data-sys="${esc(s.sys)}"`,
            tip: `${s.name}\n${name} · total ${M.fmtRich(s.sum)} · best ${M.fmtRich(s.best)} · ${bod(s.n)}\n${M.RES_WHERE_TEXT[s.where]}\nclick to fly there` }));
        const nWhere = { planet: 0, belt: 0, both: 0 };
        for (const s of v.systems) nWhere[s.where] = (nWhere[s.where] || 0) + 1;
        const legend = `<div class="c4-res-legend" aria-label="Where the deposit sits, as marked in the list below"><span class="c4-res-lh">On the map, bar height = richness. Marks in the list:</span>
            <span>${ringMark('planet')}solid: planets only <b>${nWhere.planet}</b></span>
            <span>${ringMark('belt')}dotted: asteroid belt only <b>${nWhere.belt}</b></span>
            <span>${ringMark('both')}solid + dotted: both <b>${nWhere.both}</b></span></div>`;
        const bodyRows = v.bodies.slice(0, RES_LIST).map(b => ({ lab: `${esc(b.name)} <small class="c4-res-in">${esc(b.sysName)}</small>`, labText: `${b.name} (${b.kind}) in ${b.sysName}`, v: b.rich, c: M.RES_HEX,
            val: M.fmtRich(b.rich), click: `data-body="${esc(b.a)}"`, tip: `${b.name}\n${b.kind} in ${b.sysName}\n${name} richness ${M.fmtRich(b.rich)}\nclick for the full sheet` }));
        return `<p class="c4-verdict">${v.verdict}</p>${legend}${S.bodiesStale ? note(STALE_BODIES) : ''}<div class="c4-grid">
            ${card('w6', 0, 'Richest systems', `Total richness of ${esc(name)}: each system's bodies added up (a taller bar on the map). ${v.nSystems} systems; click one to fly there.`, bars(sysRows))}
            ${card('w6', 1, 'Richest bodies', `Richness of ${esc(name)} on single planets and asteroids. ${v.nBodies} bodies; click one for its sheet.`, bars(bodyRows))}
        </div>`;
    }
    // cumulative share curve (owners ranked by output); hover crosshair
    function lorenz(m) {
        const v = m.owners.map(o => o.ups); const n = v.length; if (!n) return note('No miners.');
        const W = 320, H = 200, L = 34, B = 22, T = 8, R = 8;
        let acc = 0; const pts = [[0, 0]]; v.forEach((u, i) => { acc += u; pts.push([i + 1, acc / m.ups]); });
        const X = i => L + (W - L - R) * i / n, Y = s => T + (H - T - B) * (1 - s);
        const d = pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join(' ');
        const len = Math.round(pts.reduce((s, p, i) => i ? s + Math.hypot(X(p[0]) - X(pts[i - 1][0]), Y(p[1]) - Y(pts[i - 1][1])) : 0, 0));
        const k10 = Math.min(10, n);
        const grid = [0, 0.25, 0.5, 0.75, 1].map(s => `<line class="gl" x1="${L}" x2="${W - R}" y1="${Y(s)}" y2="${Y(s)}"/><text x="${L - 5}" y="${Y(s) + 4}" text-anchor="end">${s * 100}%</text>`).join('');
        return `<svg class="c4-svg" viewBox="0 0 ${W} ${H}" data-lorenz='${JSON.stringify(pts.map(p => +p[1].toFixed(4)))}' data-x0="${L}" data-x1="${W - R}" data-n="${n}">
            <defs><linearGradient id="c4gradA" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4fd8ff" stop-opacity="0.28"/><stop offset="1" stop-color="#4fd8ff" stop-opacity="0"/></linearGradient></defs>
            ${grid}<line class="ax" x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}"/>
            <path class="ar" d="${d} L${X(n)} ${Y(0)} L${X(0)} ${Y(0)} Z"/><path class="ln" d="${d}" style="--len:${len}"/>
            <circle class="mk" cx="${X(k10)}" cy="${Y(pts[k10][1])}" r="4"/><text x="${X(k10) + 7}" y="${Y(pts[k10][1]) + 12}" style="fill:#fff">top ${k10}</text>
            <text x="${L}" y="${H - 5}">1</text><text x="${W - R}" y="${H - 5}" text-anchor="end">${n} owners</text>
            <line class="xh" y1="${T}" y2="${Y(0)}" x1="-10" x2="-10"/><rect class="hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}"/></svg>`;
    }
    function minedChart() {
        const s = S.D.series;
        if (!s.points.length) return note(`Settled mining starts after the next run: it needs two snapshots to diff, and there ${s.runs === 1 ? 'is <b>1</b>' : `are <b>${s.runs}</b>`} so far.`);
        const W = 420, H = 170, L = 40, B = 22, T = 10, R = 4;   // sized for the dock column (v2)
        const max = Math.max(...s.points.map(p => p.perHour)) || 1;
        const bw = Math.min(40, (W - L - R) / s.points.length - 4);
        const cols = s.points.map((p, i) => {
            const x = L + (W - L - R) * (i + 0.5) / s.points.length - bw / 2, h = (H - T - B) * p.perHour / max;
            const tip = `${new Date(p.t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}\nabout ${M.fmt(p.perHour, 0)} units/h\n${M.fmt(p.units, 0)} settled over ${M.ago(p.dtSec)}`;
            return `<g class="col" data-tip="${esc(tip)}"><rect class="colr" style="--i:${i}" x="${x.toFixed(1)}" y="${(H - B - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, h).toFixed(1)}" rx="3" fill="var(--cyan)"/><rect class="hit" x="${x - 2}" y="${T}" width="${bw + 4}" height="${H - T - B}"/></g>`;
        }).join('');
        const grid = [0, 0.5, 1].map(f => `<line class="gl" x1="${L}" x2="${W - R}" y1="${T + (H - T - B) * (1 - f)}" y2="${T + (H - T - B) * (1 - f)}"/><text x="${L - 5}" y="${T + (H - T - B) * (1 - f) + 4}" text-anchor="end">${M.fmt(max * f, 0)}</text>`).join('');
        const one = s.points.length === 1 ? '<p class="sub" style="margin-top:0.4rem">One interval so far; a trend needs more runs.</p>' : '';
        return `<svg class="c4-svg" viewBox="0 0 ${W} ${H}">${grid}<line class="ax" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>${cols}<text x="${L}" y="${H - 5}">approx. units per hour, per run</text></svg>${one}`;
    }

    // ================================================================== Combat
    function renderCombat(el) {
        const c = S.D.combat, t0 = S.latest.generatedAt;
        // hourly timeline: stacked fleet / starbase
        const W = 440, H = 170, L = 26, B = 22, T = 8, R = 4;   // sized for the dock column (v2)
        const max = Math.max(1, ...c.hours.map(h => h.fleet + h.starbase));
        const bw = (W - L - R) / 24 - 3;
        const cols = c.hours.map((h, i) => {
            const x = L + i * (W - L - R) / 24 + 1.5, sc = (H - T - B) / max;
            const hf = h.fleet * sc, hs = h.starbase * sc, gap = hf && hs ? 2 : 0;
            const hm = s => new Date(s * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const tip = `${hm(h.start)} - ${hm(h.start + 3600)}\n${h.fleet} fleet${h.fleet === 1 ? '' : 's'} in combat\n${h.starbase} starbase event${h.starbase === 1 ? '' : 's'}`;
            return `<g class="col" data-tip="${esc(tip)}">${hf ? `<rect class="colr" style="--i:${i}" x="${x.toFixed(1)}" y="${(H - B - hf).toFixed(1)}" width="${bw.toFixed(1)}" height="${hf.toFixed(1)}" rx="2" fill="var(--s-fleet)"/>` : ''}${hs ? `<rect class="colr" style="--i:${i}" x="${x.toFixed(1)}" y="${(H - B - hf - gap - hs).toFixed(1)}" width="${bw.toFixed(1)}" height="${hs.toFixed(1)}" rx="2" fill="var(--s-sb)"/>` : ''}<rect class="hit" x="${x.toFixed(1)}" y="${T}" width="${(bw + 3).toFixed(1)}" height="${H - T - B}"/></g>`;
        }).join('');
        const ticks = [0, 6, 12, 18, 23].map(i => `<text x="${L + i * (W - L - R) / 24 + bw / 2}" y="${H - 6}" text-anchor="middle">${i === 23 ? 'last h' : '-' + (24 - i) + ' h'}</text>`).join('');
        const grid = [0, 0.5, 1].map(f => `<line class="gl" x1="${L}" x2="${W - R}" y1="${T + (H - T - B) * (1 - f)}" y2="${T + (H - T - B) * (1 - f)}"/><text x="${L - 5}" y="${T + (H - T - B) * (1 - f) + 4}" text-anchor="end">${Math.round(max * f)}</text>`).join('');
        const timeline = `<div class="c4-legend"><span><i style="background:var(--s-fleet)"></i>Fleets in combat</span><span><i style="background:var(--s-sb)"></i>Starbase combat / capture</span></div>
            <svg class="c4-svg" viewBox="0 0 ${W} ${H}">${grid}<line class="ax" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>${cols}${ticks}</svg>`;

        const feed = `<ul class="c4-feed" id="c4Feed">${c.feed.slice(0, 80).map((e, i) => feedItem(e, i, t0)).join('')}</ul>`;
        const players = c.engagedOwners.filter(o => o.group !== 'npc');
        const npcFights = c.engagedOwners.filter(o => o.group === 'npc').reduce((s, o) => s + o.count, 0);
        const eventsMissing = (S.loadErr || []).includes('events.json');
        const engaged = players.length ? bars(players.slice(0, 8).map(o => ({ lab: `${fa(o.group)} <span class="addr">${ownerLabel(o.o)}</span>`, labText: ownerPlain(o.o) + ' - ' + o.o, v: o.count, me: S.mine.has(o.o), c: 'var(--s-fleet)', val: `${o.count}<em>${o.fleets} fleet${o.fleets === 1 ? '' : 's'}</em>`, click: `data-owner="${esc(o.o)}"` })))
            + (npcFights ? `<p class="sub" style="margin:0.6rem 0 0">NPC fleets (all on one shared profile) add <b>${npcFights}</b> participations.</p>` : '') : note('No player fleet in combat on record.');
        const deadLi = f => `<li data-owner="${esc(f.o)}" data-fx="${f.x}" data-fy="${f.y}"><span class="l">${fa(M.groupOf(f))} ${esc(f.n || M.shortAddr(f.a))} <em style="color:var(--text-muted);font-style:normal">${ownerName(f.o, f.npc)}</em></span><span class="n">${f.ships} ship${f.ships === 1 ? '' : 's'}</span></li>`;
        const goneLi = e => `<li${meAttr(e.o)} data-owner="${esc(e.o)}" data-fx="${e.x}" data-fy="${e.y}"><span class="l">${fa(M.eventGroup(e))} ${esc(e.n || M.shortAddr(e.f))}${meTag(e.o)} <span class="c4-st ${e.afterCombat ? 'st-destroyed' : ''}">${e.afterCombat ? 'probable kill' : 'closed'}</span></span><span class="n">${agoSpan(e.t)}</span></li>`;
        const dead = (c.destroyedNow.length ? `<ul class="c4-list">${c.destroyedNow.slice(0, 14).map(deadLi).join('')}</ul>` : note('No fleet is in the destroyed state.'))
            + (c.goneAll.length ? `<div class="c4-dsec" style="margin-top:0.8rem"><span>Accounts closed between runs</span></div><ul class="c4-list">${c.goneAll.slice(0, 10).map(goneLi).join('')}</ul>` : '');
        const selfNote = c.pairsAll.selfPairs ? `<p class="sub" style="margin:0.5rem 0 0">${c.pairsAll.selfPairs} pairing${c.pairsAll.selfPairs === 1 ? '' : 's'} between fleets of the same owner (for NPCs: the one shared NPC profile) are left out of this list; the matrix diagonal still counts them.</p>` : '';
        const pairs = (c.pairsAll.pairings.length ? `<ul class="c4-list">${c.pairsAll.pairings.slice(0, 10).map(p => `<li data-fx="${p.x}" data-fy="${p.y}" data-tip="${esc(`${M.sideLabel(p.a, S.ident)}: ${p.a.names.join(', ')}\n${M.sideLabel(p.b, S.ident)}: ${p.b.names.join(', ')}`)}"><span class="l">${sideHtml(p.a)} <em style="color:var(--text-muted);font-style:normal">vs</em> ${sideHtml(p.b)}${p.same ? ' <span class="c4-st">same faction</span>' : ''}</span><span class="n">${p.count}</span></li>`).join('')}</ul>`
            : note('No combat event carries a likely opponent yet; seed events from the first run never do.')) + selfNote;
        const sbs = c.starbases.length ? `<ul class="c4-list">${c.starbases.slice(0, 12).map(s => `<li data-sys="${esc(s.sys)}" data-fx="${s.x}" data-fy="${s.y}"><span class="l">${fa(s.fa)} ${esc(s.n)}${s.captures ? ` <span class="c4-st st-destroyed">captured</span>` : ''}</span><span class="n">${agoSpan(s.last)}</span></li>`).join('')}</ul>
            <p class="sub" style="margin:0.5rem 0 0">${c.starbases.length} starbases have a combat record; ${c.captured} capture${c.captured === 1 ? '' : 's'} seen.</p>` : note('No starbase combat recorded.');
        // hot spots: the same rule as the map's combat callouts (M.combatHotSpots), so both name the same places
        const hs = c.hotSpots.slice(0, 8);
        const hotCard = hs.length ? bars(hs.map(h => ({ lab: esc(h.name), labText: h.name, v: h.n, c: 'var(--s-fleet)', val: `${h.n}<em>${agoSpan(h.last)}</em>`,
            click: h.sys ? `data-enter-system="${esc(h.sys)}"` : `data-fx="${h.x}" data-fy="${h.y}"`, tip: `${h.name}\n${h.n} combat event${h.n === 1 ? '' : 's'} in 24 h\n${h.sys ? 'click to enter the system' : 'no system within 1.2 units; click to fly there'}` })))
            + (c.hotSpots.length > hs.length ? `<p class="sub" style="margin:0.5rem 0 0">${c.hotSpots.length - hs.length} more places had combat.</p>` : '')
            : note('No combat in the 24 h before the snapshot.');
        el.innerHTML = `<p class="c4-verdict">${S.D.verdicts.combat}</p><div class="c4-grid">
            ${card('w8', 0, 'Combat by hour', 'The 24 hours before the snapshot, chain timestamps. Hover a column.', timeline)}
            ${card('w4', 0, 'Hot spots, 24 h', 'Each event counts at the nearest system within 1.2 map units (else a deep-space cell), as on the map. Click to go there.', hotCard)}
            ${card('w4', 1, 'Faction vs faction (likely)', 'Fleets stamped with the same combat second. The chain keeps no attacker record, and allies can share a stamp.', matrix(c.pairsAll))}
            ${card('w6', 2, 'Live feed', `Newest first, ${M.fmt(c.total, 0)} combat events on file. Click one to fly there. <span class="c4-seed">first seen</span> = found on a fleet's first sighting, so no before-values.`, eventsMissing ? note('events.json could not be loaded.') : feed)}
            ${card('w6', 3, 'Likely pairings', 'Owner against owner, from fleets stamped in the same combat second. Hover for fleet names.', pairs)}
            ${card('w6', 4, 'Most engaged players', 'Combat participations per owner across the event file.', engaged)}
            ${card('w6', 5, 'Destroyed fleets', `At least ${c.destroyedNow.length} fleets are in the destroyed state now. Closed accounts are listed apart: closing right after combat is a probable kill, not a confirmed one.`, dead)}
            ${card('w12', 6, 'Starbases under fire', 'Most recent first. Click for the starbase.', sbs)}
        </div>`;
    }
    function feedItem(e, i, t0) {
        const g = M.eventGroup(e);
        const vs = Array.isArray(e.vs) && e.vs.length ? ` vs ${e.vs.slice(0, 2).map(v => v.n || M.shortAddr(v.f)).join(', ')}${e.vs.length > 2 ? ` +${e.vs.length - 2}` : ''} (likely)` : '';
        const what = e.k === 'combat' ? (e.dead ? 'in combat, left at 0 hp' : e.dmg ? 'in combat, took damage' : 'took part in combat') + vs
            : e.k === 'destroyed' ? 'destroyed' : e.k === 'gone' ? (e.afterCombat ? 'account closed after combat (probable kill)' : 'account closed')
            : e.k === 'starbaseCombat' ? 'starbase under fire' : e.k === 'captured' ? 'starbase captured' : e.k === 'newFleet' ? 'new fleet' : e.k;
        const hp = e.hp1 != null && e.hpMax ? Math.max(0, Math.min(1, e.hp1 / e.hpMax)) : null;
        const hpb = hp != null ? `<span class="hpb${hp < 0.35 ? ' low' : ''}" title="hull ${M.fmt(e.hp1, 0)} / ${M.fmt(e.hpMax, 0)}"><b style="--w:${(hp * 100).toFixed(0)}%"></b></span>` : '';
        const who = e.o ? ownerName(e.o, e.npc) : '';
        const fresh = S.fresh && S.fresh.has(evKey(e));
        return `<li class="k-${esc(e.k)}${fresh ? ' fresh' : ''}" style="--i:${Math.min(i, 16)}" data-ev="${i}" data-fx="${e.x}" data-fy="${e.y}" ${e.o ? `data-owner="${esc(e.o)}"` : ''} ${e.sys ? `data-sys="${esc(e.sys)}"` : ''}>
            <i></i><span><span class="f1">${esc(e.n || '')} ${hpb}${e.seed ? '<span class="c4-seed">first seen</span>' : ''}</span><span class="f2">${fa(g)} ${esc(what)}${who ? ' - ' + who : ''}</span></span>
            <span class="tm">${agoSpan(e.t)}</span></li>`;
    }
    function matrix(p) {
        const G = M.GROUPS;
        const max = Math.max(1, ...G.flatMap(a => G.map(b => p.matrix[a][b])));
        const cells = G.map(a => `<div class="h">${esc(M.GROUP_LABEL[a])}</div>` + G.map(b => { const v = p.matrix[a][b]; return `<div class="c${v ? '' : ' z'}" style="--a:${v ? (0.18 + 0.7 * v / max).toFixed(2) : 0.03}" data-tip="${esc(`${M.GROUP_LABEL[a]} with ${M.GROUP_LABEL[b]}${a === b ? ' (may be allies)' : ''}\n${v} likely pairing${v === 1 ? '' : 's'}`)}">${v || '·'}</div>`; }).join('')).join('');
        return `<div class="c4-mx" style="grid-template-columns: 4.2rem repeat(${G.length}, 1fr)"><div class="h"></div>${G.map(g => `<div class="h">${esc(M.GROUP_LABEL[g])}</div>`).join('')}${cells}</div>
            <p class="sub" style="margin:0.6rem 0 0"><b>${p.linked}</b> of ${p.linked + p.unlinked} combat participations carry a likely opponent; seed events from the first run never do.</p>`;
    }

    // ================================================================== Fleets
    function renderFleets(el) {
        const fl = S.D.fleetsView;
        const stRows = M.STATES.filter(k => fl.byState[k] && (fl.byState[k].player + fl.byState[k].npc)).map(k => {
            const b = fl.byState[k], n = b.player + b.npc;
            return { lab: st(k), labText: k, v: n, parts: [{ v: b.player, c: 'var(--s-fleet)' }, { v: b.npc, c: 'var(--npc)' }], val: `${M.fmt(n, 0)}<em>${M.pct(n / fl.n)}</em>`, click: `data-state="${esc(k)}"`, on: S.states && S.states[0] === k, tip: `${M.STATE_LABEL[k]}\n${b.player} player, ${b.npc} NPC fleets` };
        });
        const gRows = Object.entries(fl.byGroup).sort((a, b) => b[1].ships - a[1].ships).map(([g, b]) => ({ lab: fa(g), labText: g, v: b.ships, c: 'var(--fc)', val: `${M.fmt(b.ships, 0)}<em>${M.fmt(b.fleets, 0)} fleets</em>`, click: `data-filter="${esc(g)}"`, tip: `${M.GROUP_LABEL[g] || g}\n${b.fleets} fleets, ${b.ships} ships, ${b.mining} mining` }));
        const sRows = M.SIZES.filter(s => fl.size[s]).map(s => ({ lab: esc(s), v: fl.size[s], val: `${M.fmt(fl.size[s], 0)}<em>${M.pct(fl.size[s] / fl.ships)}</em>` }));
        el.innerHTML = `<p class="c4-verdict">${S.D.verdicts.fleets}</p><div class="c4-grid">
            ${card('w4', 0, 'What fleets are doing', 'Click a state to show only those fleets on the map.', `<div class="c4-legend"><span><i style="background:var(--s-fleet)"></i>Player</span><span><i style="background:var(--npc)"></i>NPC</span></div>${bars(stRows)}`)}
            ${card('w4', 1, 'Ships by faction', 'Click a faction to filter the whole page.', `<div class="gfac">${bars(gRows)}</div>`)}
            ${card('w4', 2, 'Ship size classes', `${M.fmt(fl.ships, 0)} ships by hull class.`, bars(sRows))}
            ${card('w12', 3, 'Fleet table', '', `<div class="c4-tools"><input class="c4-search" id="c4FleetQ" type="search" placeholder="Search fleet name, owner name or address" value="${esc(S.fleetQ)}" spellcheck="false"><span class="cnt" id="c4FleetCnt"></span></div><div id="c4FleetTable"></div>`)}
        </div>`;
        // faction bars use the faction colour
        el.querySelectorAll('.gfac .c4-bar').forEach((b, i) => { const g = gRows[i] && gRows[i].labText; if (g) b.classList.add('fc-' + String(g).replace(/\W/g, '')); });
        renderFleetTable();
    }
    function renderFleetTable() {
        const box = $('#c4FleetTable'); if (!box) return;
        const q = S.fleetQ.trim().toLowerCase();
        let list = S.D.fleets;
        if (q) list = list.filter(f => (f.n || '').toLowerCase().includes(q) || f.a.toLowerCase().includes(q) || (f.o || '').toLowerCase().includes(q) || (!f.npc && nameLc(f.o).includes(q)));
        const [key, dir] = S.fleetSort;
        const val = { name: f => (f.n || '').toLowerCase(), ships: f => f.ships || 0, ups: f => M.fleetUps(f), hp: f => f.hpMax ? f.hp / f.hpMax : 0, lc: f => f.lc || 0, state: f => f.s.kind };
        list = list.slice().sort((a, b) => { const x = val[key](a), y = val[key](b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
        $('#c4FleetCnt').textContent = `${list.length} of ${S.D.fleets.length} fleets`;
        const t0 = S.latest.generatedAt;
        // v3: sized for the dock column. Owner sits under the fleet name and the state under the faction (two-line cells),
        // so the table fits 360-720 px without a horizontal scroll; the long fleet name ellipsises with a tooltip.
        const th = (k, l, cls, tip) => `<th data-sort="${k}" class="${cls || ''}${key === k ? ' sorted' : ''}"${tip ? ` title="${tip}"` : ''}>${l}${key === k ? (dir < 0 ? ' ▾' : ' ▴') : ''}</th>`;
        box.innerHTML = `<div class="c4-tw"><table class="c4-table c4-fit" data-table="fleets"><thead><tr>${th('name', 'Fleet / owner', 'l')}${th('state', 'Faction / state', 'l')}${th('ships', 'Ships')}${th('hp', 'Hull', 'opt2', 'hull points left')}${th('ups', 'u/s', '', 'mining units per second')}${th('lc', 'Fought', 'opt2', 'last combat')}</tr></thead><tbody>
            ${list.slice(0, S.fleetLimit).map(f => `<tr data-owner="${esc(f.o)}" data-fx="${f.x}" data-fy="${f.y}"><td class="l c2"><b class="nm" title="${esc(f.n || f.a)}">${esc(f.n || M.shortAddr(f.a))}</b><small class="addr">${ownerName(f.o, f.npc)}</small></td><td class="l c2">${fa(M.groupOf(f))}<small>${st(f.s.kind)}</small></td><td class="n">${f.ships}</td><td class="n opt2">${f.hpMax ? M.pct(f.hp / f.hpMax) : '-'}</td><td class="n">${M.fleetUps(f) ? M.fmt(M.fleetUps(f)) : '-'}</td><td class="tm opt2">${f.lc ? agoSpan(f.lc) : 'never'}</td></tr>`).join('')}
            </tbody></table></div>${list.length > S.fleetLimit ? `<button class="c4-more" data-more="fleets">Show ${Math.min(100, list.length - S.fleetLimit)} more</button>` : ''}`;
    }

    // ================================================================== Owners
    function renderOwners(el) {
        el.innerHTML = `<p class="c4-verdict">${S.D.verdicts.owners}</p><div class="c4-grid">
            ${card('w12', 0, 'Owner leaderboard', 'Players only (NPC fleets share one owner, shown in the Combat and Fleets tabs). Click a column to sort, a row for the owner. Names are the players\' own on-chain names and are not unique, so every tooltip carries the profile address. Wealth is a mainnet reference value (best bids), not a z.ink price.', `<div class="c4-tools"><input class="c4-search" id="c4OwnerQ" type="search" placeholder="Filter by name or profile address" spellcheck="false"><span class="cnt" id="c4OwnerCnt"></span></div><div id="c4OwnerTable"></div>`)}
        </div>`;
        renderOwnerTable();
    }
    function renderOwnerTable() {
        const box = $('#c4OwnerTable'); if (!box) return;
        const q = ($('#c4OwnerQ') || {}).value ? $('#c4OwnerQ').value.trim().toLowerCase() : '';
        let list = S.D.players;
        if (q) list = list.filter(o => o.p.toLowerCase().includes(q) || M.cleanName(o.name).toLowerCase().includes(q));
        const [key, dir] = S.ownerSort;
        const val = { fleets: o => o.fleets, ships: o => o.ships, ups: o => o.ups, atlas: o => o.atlas || 0, rank: o => o.rank != null ? o.rank : -1, xp: o => o.xpTotal, stakes: o => o.stakes, wealth: o => o.refBid != null ? o.refBid : -1 };
        list = list.slice().sort((a, b) => (val[key](a) - val[key](b)) * dir || b.ships - a.ships);
        // owner ask 2026-12-07: the visitor's own row(s) sit first so they need no scrolling; the # column keeps each
        // row's REAL position in the sort (first in the list is not rank 1), and a pinned row shows past the row limit
        const pos = new Map(list.map((o, i) => [o.p, i + 1]));
        const pinned = list.filter(o => S.mine.has(o.p));
        const shown = pinned.concat(list.filter(o => !S.mine.has(o.p)).slice(0, Math.max(0, S.ownerLimit - pinned.length)));
        $('#c4OwnerCnt').textContent = `${list.length} of ${S.D.players.length} players`;
        // v3: sized for the dock column (the v2 table ran 690 px wide in a 383 px dock and was cut at its edge): the
        // faction sits under the address, headers are short with the full name as a tooltip, and the list position and
        // council rank columns show only when the dock is wide enough (container query on the dock body)
        const th = (k, l, tip, cls) => `<th data-sort="${k}" class="${cls || ''}${key === k ? ' sorted' : ''}" title="${tip}">${l}${key === k ? (dir < 0 ? ' ▾' : ' ▴') : ''}</th>`;
        box.innerHTML = `<div class="c4-tw"><table class="c4-table c4-fit" data-table="owners"><thead><tr><th class="l opt">#</th><th class="l">Owner</th>${th('fleets', 'Fleets', 'fleets')}${th('ships', 'Ships', 'ships')}${th('ups', 'u/s', 'mining units per second')}${th('atlas', 'ATLAS', 'ATLAS balance', 'opt2')}${th('rank', 'Rank', 'council rank', 'opt')}${th('xp', 'XP', 'total XP, all careers', 'opt')}${th('wealth', 'Wealth', 'mainnet REFERENCE value of the hulls and cargo at best bids, in ATLAS (z.ink items priced like the same-named Solana mainnet item)')}${th('stakes', 'Stakes', 'claim stakes', 'opt')}</tr></thead><tbody>
            ${shown.map(o => `<tr${S.mine.has(o.p) ? ` class="c4-me c4-pin" title="Your row, kept first. Position ${pos.get(o.p)} of ${list.length} in this sort."` : S.foes && S.foes.has(o.p) ? ' class="c4-foe"' : ''} data-owner="${esc(o.p)}"><td class="l opt">${pos.get(o.p)}</td><td class="l c2"><b class="addr">${ownerLabel(o.p)}</b><small>${fa(o.group)}${walletChip(o.wallet, true)}</small></td><td class="n">${o.fleets}</td><td class="n">${o.ships}</td><td class="n">${o.ups ? M.fmt(o.ups) : '-'}</td><td class="n opt2">${o.atlas != null ? M.fmt(o.atlas, 0) : '-'}</td><td class="n opt">${o.rank != null ? o.rank : '-'}</td><td class="n opt">${M.fmt(o.xpTotal, 0)}</td><td class="n wl"${o.refBid != null ? ` title="${esc(`Mainnet reference: ${M.rangeText({ lo: Math.min(o.refBid, o.refAsk != null ? o.refAsk : o.refBid), hi: Math.max(o.refBid, o.refAsk != null ? o.refAsk : o.refBid) })} (bids ${M.fmt(o.refBid, 0)}, asks ${o.refAsk != null ? M.fmt(o.refAsk, 0) : '-'})`)}"` : ''}>${o.refBid != null ? M.fmt(o.refBid, 0) : '-'}</td><td class="n opt">${o.stakes || '-'}</td></tr>`).join('')}
            </tbody></table></div>${list.length > S.ownerLimit ? `<button class="c4-more" data-more="owners">Show ${Math.min(100, list.length - S.ownerLimit)} more</button>` : ''}`;
    }

    // ================================================================== DACs (2026-11-07, hand-kept list + example preview)
    async function loadDacs() {
        let j = null, why = '';
        try {
            const r = await fetch('dacs.json?t=' + Date.now(), { cache: 'no-store' });
            if (!r.ok) why = 'dacs.json ' + r.status; else j = await r.json();
        } catch (e) { why = 'dacs.json could not be read (' + (e && e.message) + ')'; }
        const p = j ? M.parseDacs(j) : null;
        if (!p || !p.ok) {
            S.dac.state = 'off'; S.dac.list = []; S.dac.why = why || (p && p.errors[0]) || 'invalid';
            console.info('C4 Live: DACs hidden - ' + S.dac.why);
        } else {
            S.dac.state = 'ok'; S.dac.list = p.dacs; S.dac.errors = p.errors; S.dac.note = p.note;
            if (p.errors.length) console.info('C4 Live: dacs.json - ' + p.errors.join('; '));
        }
        S.dac.cache = null;
        applyDacState();
    }
    function applyDacState() {
        const on = S.dac.state === 'ok';
        const tb = $('.c4-tab[data-tab="dacs"]'); if (tb) tb.hidden = !on;
        if (!on && S.tab === 'dacs') setTab('mining');
        if (!on) { S.dac.lens.on = false; S.dac.lens.scope = null; }
        S.rendered.dacs = false;
        if (on && S.tab === 'dacs' && S.view === 'tab') renderTab('dacs', false);
        renderDacBanner(); pushDacs(); fitTabs(); renderControls();
    }
    // the derived views: real = the file as matched to this snapshot; shown = what the DACs tab draws (real, or the
    // example when the preview is on). Rebuilt when the snapshot, the toggle or the list changes.
    function dacData() {
        if (S.dac.state !== 'ok' || !S.latest || !S.all) return null;
        const c = S.dac.cache;
        if (!c || c.latest !== S.latest || c.events !== S.events || c.all !== S.all || c.ex !== S.dac.example || c.list !== S.dac.list) {
            const real = M.resolveDacs(S.latest, S.dac.list);
            const shown = S.dac.example ? M.resolveDacs(S.latest, M.exampleDacs(S.latest, S.dac.list)) : real;
            S.dac.cache = { latest: S.latest, events: S.events, all: S.all, ex: S.dac.example, list: S.dac.list, real, shown, rows: M.dacSummary(S.latest, shown.dacs, S.all.owners) };
        }
        return S.dac.cache;
    }
    function pushDacs() {
        if (!S.scene || typeof S.scene.setDacs !== 'function') return;
        const d = dacData();
        const L0 = S.dac.lens;
        try { S.scene.setDacs({ dacs: d ? d.shown.dacs.map(x => ({ tag: x.tag, color: x.color, members: x.profiles.slice() })) : [], example: !!(d && S.dac.example), focus: S.dac.focus,
            lens: { on: !!(d && L0.on), metrics: L0.metrics.slice(), scope: L0.scope } }); }
        catch (e) { console.warn('C4 Live: setDacs failed', e); }
    }
    // the conquest result for the current lens (M.dacConquest, the rule the scene paints), cached per snapshot + lens
    function dacConquestNow() {
        const d = dacData(); if (!d) return null;
        const L0 = S.dac.lens, key = L0.metrics.join(',') + '|' + (L0.scope || '');
        if (!d.conq || d.conqKey !== key) { d.conq = M.dacConquest(S.latest, S.events, d.shown.dacs.map(x => ({ tag: x.tag, members: x.profiles })), L0.metrics, L0.scope); d.conqKey = key; }
        return d.conq;
    }
    function lensChanged() {
        S.rendered.dacs = false;
        if (S.tab === 'dacs' && S.view === 'tab') renderTab('dacs', false);
        renderControls(); pushDacs();
    }
    function setLensOn(on) { S.dac.lens.on = !!on && S.dac.state === 'ok'; lensChanged(); }
    function toggleLensMetric(m) {
        if (!M.CONQUEST_METRICS.includes(m)) return;
        const cur = S.dac.lens.metrics, has = cur.includes(m);
        if (has && cur.length === 1) return;              // at least one stays on
        S.dac.lens.metrics = M.CONQUEST_METRICS.filter(x => x === m ? !has : cur.includes(x));
        lensChanged();
    }
    function setLensScope(tag) {
        const d = dacData();
        S.dac.lens.scope = tag && d && d.shown.dacs.some(x => x.tag === tag) ? tag : null;
        lensChanged();
    }
    // the lens controls (top of the DACs tab): Colour by Faction | DAC, Power chips, scope select, legend
    function lensBlock(d, n) {
        const L0 = S.dac.lens, ex = S.dac.example;
        const colour = `<div class="c4-chips" role="group" aria-label="Colour the map by"><button type="button" class="c4-chip${L0.on ? '' : ' on'}" data-dac-colour="faction" aria-pressed="${L0.on ? 'false' : 'true'}">Faction</button><button type="button" class="c4-chip${L0.on ? ' on' : ''}" data-dac-colour="dac" aria-pressed="${L0.on ? 'true' : 'false'}">DAC</button></div>`;
        const power = `<div class="c4-chips" role="group" aria-label="Power metrics">${M.CONQUEST_METRICS.map(m => { const on = L0.metrics.includes(m); return `<button type="button" class="c4-chip${on ? ' on' : ''}" data-dac-metric="${m}" aria-pressed="${on ? 'true' : 'false'}"${on && L0.metrics.length === 1 ? ' title="At least one power metric stays on"' : ''}>${M.CONQUEST_LABEL[m]}</button>`; }).join('')}</div>`;
        const scope = `<select class="c4-dac-scope" data-dac-scope aria-label="Which DACs compete"><option value="">All DACs</option>${d.shown.dacs.map(x => `<option value="${esc(x.tag)}"${L0.scope === x.tag ? ' selected' : ''}>${esc(x.tag)} - ${esc(x.name)}</option>`).join('')}</select>`;
        let legend = '';
        if (L0.on) {
            const c = dacConquestNow(), any = d.shown.dacs.some(x => x.profiles.length);
            if (!any) legend = `<p class="c4-dac-legend none">No members yet: nothing conquered. The map stays neutral until DAC members are listed.</p>`;
            else {
                const rows = d.shown.dacs.filter(x => !L0.scope || x.tag === L0.scope).map(x => ({ x, k: c.byDac[x.tag] || 0 })).sort((a, b) => b.k - a.k || (a.x.tag < b.x.tag ? -1 : 1));
                legend = `<ul class="c4-dac-legend">${rows.map(({ x, k }) => `<li class="${k ? '' : 'zero'}" data-dac-legend="${esc(x.tag)}"><i style="--dac:${esc(x.color)}"></i><span class="t">${esc(x.tag)}</span>${n(k)}<small>system${k === 1 ? '' : 's'}</small></li>`).join('')}${L0.scope ? '' : `<li class="ct" data-dac-legend="contested"><i></i><span class="t">Contested</span>${n(c.contested)}<small>tied</small></li>`}</ul>`;
            }
        }
        const how = `A DAC <b>conquers</b> a system when its share of the selected power there (members' share of the system's ${L0.metrics.map(m => M.CONQUEST_LABEL[m].toLowerCase()).join(' + ')}) is the largest; equal shares are contested.`;
        return `<div class="c4-dac-lens${L0.on ? ' on' : ''}${ex ? ' is-example' : ''}">
            <div class="c4-lrow"><span class="lab">Colour by</span>${colour}</div>
            <div class="c4-lrow"><span class="lab">Power</span>${power}</div>
            <div class="c4-lrow"><span class="lab">DACs</span>${scope}</div>
            ${legend}${L0.on ? `<p class="sub">${how}</p>` : ''}</div>`;
    }
    function renderDacBanner() { const b = $('#c4DacEx'); if (b) { b.hidden = !(S.dac.state === 'ok' && S.dac.example); queueInsets(); } }
    function setDacExample(on) {
        S.dac.example = !!on; S.dac.focus = null;
        // leaving the example with no real members: switch the conquest lens off too, or the map stays all grey with nothing
        // conquered (verifier-c4-lens 2026-11-07 20:48 EST: Hide example left the lens on over a memberless list)
        if (!on && !S.dac.list.some(x => x.members && x.members.length)) { S.dac.lens.on = false; S.dac.lens.scope = null; }
        S.rendered.dacs = false;
        if (S.tab === 'dacs' && S.view === 'tab') renderTab('dacs', false);
        renderDacBanner(); pushDacs(); renderControls();
        if (S.drawer && S.drawer.kind === 'owner') reopenDrawer();
    }
    function focusDac(tag) {
        S.dac.focus = S.dac.focus === tag ? null : tag;
        pushDacs();
        if (S.dac.focus) {
            if (S.scene && typeof S.scene.focusDac === 'function') sceneCall(s => s.focusDac(tag));
            else {
                // no scene support yet: fly to the centroid of the members' fleets that are not in transit
                const d = dacData(), row = d && d.rows.find(x => x.tag === tag);
                const mem = new Set(row ? row.profiles : []);
                const fl = S.latest.fleets.filter(f => mem.has(f.o) && f.s && f.s.kind !== 'warp' && f.s.kind !== 'subwarp' && isFinite(f.x) && isFinite(f.y));
                if (fl.length) focusXY(fl.reduce((s, f) => s + f.x, 0) / fl.length, fl.reduce((s, f) => s + f.y, 0) / fl.length);
            }
        }
        document.querySelectorAll('#sec-dacs .c4-dac').forEach(el => el.classList.toggle('on', el.dataset.dac === S.dac.focus));
    }
    const dacChip = x => x ? `<span class="c4-dacchip" style="--dac:${esc(x.color)}" title="${esc(x.name)}">${esc(x.tag)}</span>` : '';
    const dacFaction = f => f === 'all' ? '<span class="c4-fa fc-all"><i></i>All factions</span>' : fa(f);
    function renderDacs(el) {
        const d = dacData();
        if (!d) { el.innerHTML = `<p class="c4-verdict">DACs are not available.</p>`; return; }
        const ex = S.dac.example;
        // every DAC number in example mode carries the .ex mark (CSS shows it dashed with an EX tag) and says so
        const n = txt => `<b class="c4-dacn${ex ? ' ex' : ''}"${ex ? ' title="Example number - not real DAC membership"' : ''}>${txt}</b>`;
        const list = d.rows, N = list.length, matched = d.shown.tagsOf.size, withMembers = list.filter(x => x.profiles.length).length;
        const listed = d.real.dacs.reduce((s, x) => s + x.members.length, 0);
        const verdict = ex ? `Example: ${n(M.fmt(matched, 0))} C4 players placed in ${n(withMembers)} of ${N} DACs to show how this view will look.`
            : matched ? `${n(M.fmt(matched, 0))} C4 players are on the hand-kept list, across ${n(withMembers)} of ${N} DACs.`
            : `${n(N)} DACs on the hand-kept list; no members are listed yet.`;
        const banner = ex ? `<div class="c4-dac-banner" role="status"><b>EXAMPLE</b> - not real DAC membership. Real players are placed at random (seeded, stable) to preview this view; nothing here is saved or used anywhere else.</div>` : '';
        const tools = `<div class="c4-dac-tools"><button type="button" class="c4-act c4-dac-ex${ex ? ' on' : ''}" data-dac-example aria-pressed="${ex ? 'true' : 'false'}">${ex ? 'Hide example' : 'Show example'}</button><span class="sub">${ex ? 'Preview only.' : 'Preview with real players, clearly marked.'}</span></div>`;
        const howTo = `<b>How to add members:</b> edit <code>C4Live/dacs.json</code> and put a player's z.ink <b>profile address</b> or <b>wallet</b> in that DAC's <code>members</code> list (exact match). DACs exist only on Solana mainnet today, with no link from a mainnet member to a z.ink player, so this list is kept by hand; it switches to chain data when DACs reach z.ink.`;
        const empty = !ex && !matched ? note(howTo + (listed ? `<br>${listed} listed member${listed === 1 ? '' : 's'} match no owner in this snapshot.` : '')) : '';
        const own = new Map(S.all.owners.map(o => [o.p, o]));
        const rows = list.map((x, i) => {
            const t = x.totals;
            const stats = x.profiles.length ? `<div class="c4-dstats">${stat('Fleets', n(M.fmt(t.fleets, 0)))}${stat('Ships', n(M.fmt(t.ships, 0)))}${stat('Mining u/s', n(t.ups ? M.fmt(t.ups) : '0'))}${stat('Claim stakes', n(M.fmt(t.stakes, 0)))}${stat('Wealth (ref.)', t.priced ? n(esc(M.rangeText({ lo: t.lo, hi: t.hi }))) : '-')}</div>` : '';
            const sys = x.systems.length ? `<div class="c4-dac-sys"><span class="lab">Present in</span>${x.systems.slice(0, 8).map(s => `<button type="button" class="c4-chip" data-enter-system="${esc(s.a)}" title="${esc(`${s.n || s.a}: ${s.fleets} fleet${s.fleets === 1 ? '' : 's'}, ${s.stakes} stake${s.stakes === 1 ? '' : 's'}, ${M.fmt(s.ups)} u/s${ex ? ' (EXAMPLE)' : ''}`)}">${esc(s.n || M.shortAddr(s.a))} ${n(s.fleets)}</button>`).join('')}${x.systems.length > 8 ? `<small>+ ${x.systems.length - 8} more</small>` : ''}</div>` : '';
            const mem =x.profiles.length ? `<details class="c4-why"><summary>Members (${n(x.profiles.length)})</summary><ul class="c4-list">${x.profiles.slice().sort((a, b) => ((own.get(b) || {}).ships || 0) - ((own.get(a) || {}).ships || 0)).map(p => { const o = own.get(p); return `<li data-owner="${esc(p)}"><span class="l addr">${ownerLabel(p)}</span><span class="n">${o ? `${n(o.fleets)} fleet${o.fleets === 1 ? '' : 's'} / ${n(M.fmt(o.ships, 0))} ships` : 'no fleets'}</span></li>`; }).join('')}</ul></details>` : '';
            const um = !ex && x.unmatched.length ? `<p class="sub c4-warn">${x.unmatched.length} listed member${x.unmatched.length === 1 ? '' : 's'} not in this snapshot: ${x.unmatched.slice(0, 3).map(m => `<code>${esc(M.shortAddr(m))}</code>`).join(', ')}</p>` : '';
            return `<div class="c4-dac${S.dac.focus === x.tag ? ' on' : ''}" style="--dac:${esc(x.color)};--i:${i}" data-dac="${esc(x.tag)}">
                <button type="button" class="c4-dac-head" data-dac-focus="${esc(x.tag)}" title="Show ${esc(x.name)} on the map">${dacChip(x)}<span class="nm">${esc(x.name)}</span>${dacFaction(x.faction)}<span class="cnt">${n(x.profiles.length)} member${x.profiles.length === 1 ? '' : 's'}</span></button>
                ${stats}${sys}${mem}${um}<p class="sub c4-dac-src">Source: ${esc(x.source || 'not given')}</p></div>`;
        }).join('');
        el.innerHTML = `${banner}${lensBlock(d, n)}<p class="c4-verdict">${verdict}</p>${tools}${empty}<div class="c4-dacs${ex ? ' is-example' : ''}">${rows}</div>
            <p class="sub">Tags of the web-sourced DACs are short codes picked here; web entries come from an older guild list and are unverified. Click a DAC to show its members on the map, a member for the owner.</p>`;
    }
    // owner drawer: the REAL DAC chips (the hand-kept file); while the preview is on, a separate row clearly labelled EXAMPLE
    function dacRow(p) {
        const d = dacData(); if (!d) return '';
        const byTag = (set, t) => set.dacs.find(x => x.tag === t);
        const real = d.real.tagsOf.get(p) || [];
        let html = `<div class="c4-idrow c4-dacrow"><span class="lab">DAC</span>${real.length ? real.map(t => dacChip(byTag(d.real, t))).join('') : '<em>none on the hand-kept list</em>'}</div>`;
        if (S.dac.example) { const exT = d.shown.tagsOf.get(p) || []; html += `<div class="c4-idrow c4-dacrow ex"><span class="lab">Example</span>${exT.length ? exT.map(t => dacChip(byTag(d.shown, t))).join('') : '<em>none</em>'}<em class="c4-exmark">EXAMPLE - not real</em></div>`; }
        return html;
    }

    // ================================================================== drawer
    function openDrawer(kind, id, html) {
        S.drawer = { kind, id };
        const d = $('#c4Drawer');
        d.innerHTML = `<button class="x" data-close aria-label="Close">&times;</button>${html}`;
        d.classList.add('open'); d.setAttribute('aria-hidden', 'false'); d.scrollTop = 0;
        // v2: the drawer slides over the dock and leaves the map centre clear, so no scrim on desktop; phones keep it
        if (SHEET_MQ.matches) { const sc = $('#c4Scrim'); sc.hidden = false; requestAnimationFrame(() => sc.classList.add('show')); }
        pushInsets(false);
        if (!S.stake) d.focus({ preventScroll: true });   // behind the open stake view a reload must not pull focus out of it
        if (!RM.matches) d.querySelectorAll('.c4-anim-in').forEach((x, i) => x.style.setProperty('--i', i));
        d.classList.remove('c4-anim'); void d.offsetWidth; d.classList.add('c4-anim');
    }
    function closeDrawer() {
        S.drawer = null;
        const d = $('#c4Drawer'); d.classList.remove('open'); d.setAttribute('aria-hidden', 'true');
        const sc = $('#c4Scrim'); sc.classList.remove('show'); setTimeout(() => { if (!S.drawer) sc.hidden = true; }, 300);
        pushInsets(false);
    }
    function reopenDrawer() { const d = S.drawer; if (d.kind === 'owner') openOwner(d.id); else if (d.kind === 'asteroid') openAsteroid(d.id); else if (d.kind === 'system') openSystem(d.id); else if (d.kind === 'body') openBody(d.id); }
    const stat = (l, v) => `<div><span>${l}</span><b>${v}</b></div>`;

    // ================================================================== v5 identity, wallet, wealth (2026-11-07)
    // wallet chip: the first 4 characters of the AUTH WALLET (owners[].wallet, never the profile address) + copy of the
    // FULL wallet. A real <button>, so Enter / Space copy it from the keyboard.
    function walletChip(w, inRow) {
        const s = M.walletShort(w); if (!s) return '';
        return `<button type="button" class="c4-wal${inRow ? ' row' : ''}" data-copy="${esc(w)}" data-copy-what="Wallet" title="Copy the full wallet address" aria-label="Copy wallet ${esc(s)}, full address"><code>${esc(s)}</code><span>Copy</span></button>`;
    }
    function identRows(p, rec, npc) {
        const d = M.displayName(rec, p);
        const wal = npc ? '' : `<div class="c4-idrow"><span class="lab">Wallet</span>${walletChip(rec && rec.wallet) || `<em>${rec && rec.walletWhy ? 'not known: ' + esc(rec.walletWhy) : 'not known'}</em>`}</div>`;
        return `<div class="c4-ident">
            <div class="c4-idrow"><span class="lab">Profile</span><code class="c4-prof" title="${esc(p)}">${esc(M.shortAddr(p))}</code><button type="button" class="c4-copy" data-copy="${esc(p)}" data-copy-what="Profile address" aria-label="Copy the full profile address">Copy</button></div>
            ${wal}
            ${d.truncated ? `<div class="c4-idrow"><span class="lab">Name</span><em>cut at 32 of ${esc(rec.nameLen)} characters</em></div>` : ''}
            ${d.named && !npc ? '<p class="sub">Players pick their own names and names are not unique: the profile address is what identifies this owner.</p>' : ''}</div>`;
    }
    // ship silhouettes (Images/ships/silhouettes/atlas.json, optional): white top-down hulls in one sprite sheet
    let SIL = null;
    function loadSilhouettes() {
        fetch('../Images/ships/silhouettes/atlas.json', { cache: 'force-cache' }).then(r => r.ok ? r.json() : null).then(a => { if (a && a.entries && a.configToSlug) SIL = a; }).catch(() => {});
    }
    function silIcon(config) {
        if (!SIL) return '';
        let slug = SIL.configToSlug[config]; if (slug && SIL.aliases && SIL.aliases[slug]) slug = SIL.aliases[slug];
        const i = slug != null ? SIL.entries[slug] : null; if (i == null) return '<i class="c4-sil none"></i>';
        const px = 22, cols = SIL.cols || 8;
        return `<i class="c4-sil" style="background-size:${cols * px}px auto;background-position:-${(i % cols) * px}px -${Math.floor(i / cols) * px}px"></i>`;
    }
    // v7: short hull name + a small muted variant tag ("Busan Pulse" + "Mining Min"); the full config name is the row tooltip
    const hullCell = c => { const h = M.hullLabel(c); return `<span class="c4-hn">${esc(h.base)}</span>${h.variant ? `<em class="c4-hv">${esc(h.variant)}</em>` : ''}`; };
    function wealthSection(rec) {
        const w = M.wealthView(rec, S.latest);
        if (!w) return `<div class="c4-dsec"><span>Wealth</span></div>${note('No holdings record for this owner in this snapshot.')}`;
        const r = w.range;
        const when = r && r.pricesAt ? new Date(r.pricesAt * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
        const refLine = r ? `<div class="c4-worth" id="c4Worth"><b data-lo="${r.lo}" data-hi="${r.hi}">${esc(M.rangeText(r))}</b>
                <small>(mainnet reference, priced ${r.priced} of ${r.lines} line${r.lines === 1 ? '' : 's'}, prices from ${esc(when)}, ${agoSpan(r.pricesAt)})</small>
                <small class="c4-bidask">at best bids ${M.fmt(r.atBid, 0)} / at best asks ${M.fmt(r.atAsk, 0)}. Each sum covers only the lines that have that side of the book, so either can be the larger.</small></div>` : '';
        const notes = w.notes.map(n => `<p class="sub c4-warn">${esc(n)}</p>`).join('');
        const hulls = w.hulls.length ? `<ul class="c4-list c4-hulls">${w.hulls.slice(0, 8).map(([c, n]) => `<li title="${esc(c)}"><span class="l">${silIcon(c)}${hullCell(c)}</span><span class="n">x${n}</span></li>`).join('')}</ul>${w.hulls.length > 8 ? `<p class="sub">+ ${w.hulls.length - 8} more hull type${w.hulls.length - 8 === 1 ? '' : 's'}</p>` : ''}` : note('No ships in fleets.');
        const cargo = w.cargo.length ? `<ul class="c4-list">${w.cargo.slice(0, 6).map(c => `<li><span class="l">${esc(c.name)}</span><span class="n">${M.fmt(c.units, 0)} u</span></li>`).join('')}</ul>${w.cargo.length > 6 ? `<p class="sub">+ ${w.cargo.length - 6} more cargo line${w.cargo.length - 6 === 1 ? '' : 's'}</p>` : ''}` : note('No cargo in fleet holds.');
        const top = w.top.length ? `<details class="c4-why"><summary>Largest priced lines</summary><ul class="c4-list">${w.top.slice(0, 8).map(t => `<li title="${esc(t.name)} = mainnet ${esc(t.ref)}"><span class="l">${esc(t.ref)} <em>x${M.fmt(t.qty, 0)}</em></span><span class="n">bid ${t.bid != null ? M.fmt(t.bid, 0) : '-'} / ask ${t.ask != null ? M.fmt(t.ask, 0) : '-'}</span></li>`).join('')}</ul></details>` : '';
        return `<div class="c4-dsec"><span>Wealth</span><em class="c4-dsec-note">fleet holdings on z.ink</em></div>
            <div class="c4-anim-in c4-wealth" id="c4Wealth">
                <div class="c4-wline">${w.atlas != null ? `<b>${M.fmt(w.atlas, 0)}</b> ATLAS in game` : 'ATLAS unknown'} &middot; <b>${w.fleets}</b> fleet${w.fleets === 1 ? '' : 's'} &middot; <b>${M.fmt(w.ships, 0)}</b> ship${w.ships === 1 ? '' : 's'}</div>
                ${refLine}${notes}
                <p class="sub">${esc(w.caveat)}</p>
                <div class="c4-wcols"><div><h5>Hull mix</h5>${hulls}</div><div><h5>Cargo (raw units)</h5>${cargo}</div></div>
                ${top}
            </div>`;
    }
    // copy: Clipboard API first, then the old select + execCommand path (http pages, older browsers); a short toast says
    // what was copied. Focus goes back to the button so keyboard users stay where they were.
    async function copyText(text, btn) {
        try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch (e) { /* fall through */ }
        let ok = false;
        try {
            const ta = document.createElement('textarea');
            ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
            document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
            ok = !!document.execCommand('copy'); ta.remove();
        } catch (e) { ok = false; }
        if (btn) btn.focus({ preventScroll: true });
        return ok;
    }
    function toast(msg, ok) {
        let t = $('#c4Toast');
        if (!t) { t = document.createElement('div'); t.id = 'c4Toast'; t.className = 'c4-toast'; t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite'); document.body.appendChild(t); }
        t.textContent = msg; t.classList.toggle('bad', !ok);
        t.classList.remove('show'); void t.offsetWidth; t.classList.add('show');
        clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 1800);
    }

    // fleet view: one owner's fleets full screen, then one fleet's hero screen (c4-fleet-view.js draws both)
    const fvCtx = () => ({ latest: S.latest, ownerName: p => ownerPlain(p), isMine: p => !!p && S.mine.has(p), reducedMotion: RM.matches, artBase: '../Images/ships/', canFly: !!S.scene,
        flyTo: (x, y, f) => { if (SHEET_MQ.matches) closeDrawer(); flyToFleet(x, y, f); } });
    // "Fly to fleet": right in on the fleet, close enough to see its ships. The fleet is drawn where the scene places it NOW (a docked fleet sits beside its starbase, a travelling one
    // has moved since the read), so the aim is the scene's own position for it, read again once the flight has landed
    // because a travelling fleet moves on meanwhile; a fleet in flight gets a wider frame so it stays in view.
    // zoom 1600 = camera at 0.08 map units, where a medium hull is about 15 px tall (the scene check flies this close)
    const fleetZoom = f => (f && f.kind === 'warp' ? 160 : f && f.kind === 'subwarp' ? 800 : 1600);
    function flyToFleet(x, y, f) {
        const z = fleetZoom(f), now = () => { let p = null; sceneCall(s => { p = s.fleetScreen(f.a); }); return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null; };
        const p0 = f && f.a ? now() : null;
        focusXY(p0 ? p0.x : x, p0 ? p0.y : y, z);
        clearTimeout(flyToFleet.h);
        if (p0) flyToFleet.h = setTimeout(() => { const p1 = now(); if (p1 && !FV.isOpen() && !S.stake) focusXY(p1.x, p1.y, z); }, RM.matches ? 50 : 1750);
    }
    function openFleetView(p, fleet) { if (FV && S.latest) FV.open($('#c4FleetView'), fvCtx(), p, fleet); }
    // inventory: everything one owner holds, full screen (c4-inventory.js draws it). The category of an item is not in
    // the read: it comes from the hub catalog (Data/resources-data.js, about 1 MB), fetched on the first open only.
    // Until it is in, and if it never loads, the items show in one group and no category is claimed.
    let CAT = null, catP = null;
    function loadCatalog() {
        if (catP) return;
        catP = new Promise(res => { const s = document.createElement('script'); s.src = '../Data/resources-data.js'; s.onload = () => res(true); s.onerror = () => res(false); document.head.appendChild(s); })
            .then(ok => {
                let list = null;
                try { list = ok && typeof resourcesData !== 'undefined' && resourcesData && Array.isArray(resourcesData.resources) ? resourcesData.resources : null; } catch (e) { list = null; }
                if (!list) { catP = null; return; }   // not loaded: the next open tries again
                const m = new Map(); for (const r of list) if (r && typeof r.name === 'string' && typeof r.category === 'string') m.set(r.name, r.category);
                CAT = m;
                if (INV) INV.refresh(invCtx());
            });
    }
    const invIcon = (name, cat) => {
        const RI = window.ResourceIcons; if (!RI || !cat) return '';
        return cat === 'item' ? '../Images/icons/crate_component.webp' : RI.url(name, cat, '../Images/icons/');
    };
    const invCtx = () => ({ latest: S.latest, ownerName: p => ownerPlain(p), isMine: p => !!p && S.mine.has(p), reducedMotion: RM.matches, artBase: '../Images/ships/', stakeArtBase: '../Images/stake/',
        catOf: CAT ? n => CAT.get(n) || null : null, iconOf: invIcon, openFleets: FV ? p => openFleetView(p) : null, openStake: a => openStake(a) });
    function openInventory(p) { if (INV && S.latest && INV.open($('#c4Inventory'), invCtx(), p)) loadCatalog(); }
    const invBtn = p => INV ? `<button type="button" class="c4-act c4-inv-btn" data-inv="${esc(p)}" title="Ships and their configurations, cargo, crew, claim stakes and buildings, full screen"><span>${S.mine.has(p) ? 'My inventory' : 'Inventory'}</span><em>ships / cargo / crew / claim stakes</em></button>` : '';
    function openOwner(p) {
        // the drawer always shows the whole owner, whatever the faction filter
        const o = S.all.owners.find(x => x.p === p);
        if (!o) { const r0 = (S.ident && S.ident.get(p)) || null; openDrawer('owner', p, `<div class="kind">Owner</div><h2><span class="c4-dname">${ownerLabel(p)}</span></h2>${identRows(p, r0, false)}${meRow(p)}${dacRow(p)}<p class="c4-verdict">This profile owns no fleet in the latest snapshot.</p>${(S.latest.stakes || []).some(k => k.o === p) ? invBtn(p) : ''}${r0 ? wealthSection(r0) : ''}${(S.latest.owners || []).some(x => x && x.p === p) ? researchSection(p) : ''}`); return; }
        const t0 = S.latest.generatedAt;
        const minerRank = S.all.mining.owners.findIndex(x => x.p === p) + 1;
        o.minerCount = S.all.mining.miningOwners;
        const verdict = M.ownerVerdict(o, minerRank);
        const fl = o.fleetList.slice().sort((a, b) => M.fleetUps(b) - M.fleetUps(a) || b.ships - a.ships);
        const fleets = `<ul class="c4-list">${fl.map(f => `<li${meAttr(p)} data-fx="${f.x}" data-fy="${f.y}" data-zoom="3"><span class="l">${esc(f.n || M.shortAddr(f.a))} ${st(f.s.kind)}</span><span class="n">${f.ships} ship${f.ships === 1 ? '' : 's'}${M.fleetUps(f) ? ' / ' + M.fmt(M.fleetUps(f)) + ' u/s' : ''}</span></li>`).join('')}</ul>`;
        const res = Object.entries(o.res).sort((a, b) => b[1] - a[1]);
        const mining = res.length ? bars(res.slice(0, 10).map(([r, u]) => ({ lab: esc(r), v: u, val: `${M.fmt(u)}<em>${M.pct(u / o.ups)}</em>` }))) : note('No fleet of this owner is mining.');
        const xp = o.xp ? `<div class="c4-xp">${bars(M.CAREERS.map(c => { const x = o.xp[c] || { xp: 0, lvl: 0 }; const mx = S.D.careerMax[c] || 1; return { lab: esc(M.CAREER_LABEL[c]), v: x.xp / mx * 100, val: `Lv ${x.lvl}<em>${M.fmt(x.xp, 0)}</em>`, tip: `${M.CAREER_LABEL[c]}\n${M.fmt(x.xp, 0)} XP, level ${x.lvl}\nbar = share of the top player's ${M.fmt(mx, 0)}` }; }), { max: 100 })}</div><p class="sub" style="margin:0.3rem 0 0">Bars are scaled to the highest player in each career.</p>` : note('No profile record (NPC).');
        const evs = S.events.filter(e => e.o === p).sort((a, b) => b.t - a.t);
        const combat = evs.length ? `<ul class="c4-feed">${evs.slice(0, 20).map((e, i) => feedItem(e, i, t0)).join('')}</ul>` : note('No combat on record for this owner.');
        const ser = M.ownerSeries(S.ownersSeries, p);
        const sparks = ser.n < 2 ? note(`Trend starts after the next ${LOCAL ? 'hourly run' : 'refresh'} (${ser.n} point${ser.n === 1 ? '' : 's'} so far).`)
            : [['Fleets', ser.fleets, 0], ['Mining fleets', ser.mining, 0], ['ATLAS', ser.atlas, 0]].map(([l, v, d]) => `<div class="c4-spark"><span>${l}</span>${spark(v)}<b>${M.fmt(v[v.length - 1], d)}</b></div>`).join('');
        const stakes = o.stakesLive != null && o.stakesLive !== o.stakes ? `${o.stakes} (${o.stakesLive} live)` : (o.stakes || 0);
        const myStakes = (S.latest.stakes || []).filter(k => k.o === p);
        const stakeList = myStakes.length ? `<div class="c4-dsec"><span>Claim stakes</span></div><ul class="c4-list c4-anim-in" id="c4OwnerStakes">${myStakes.map(k => `<li${meAttr(p)} data-stake="${esc(k.a)}"><span class="l"><span class="c4-st" title="claim stake definition">${esc(M.stakeLabel(k, S.latest.quality))}</span> ${esc(k.sysName || '')} <span class="c4-st">${esc(k.st)}</span></span><span class="n">${esc(k.b)} bldg / ${esc(k.crew)} crew</span></li>`).join('')}</ul>` : '';
        const rec = (S.ident && S.ident.get(p)) || null;
        openDrawer('owner', p, `<div class="kind">${o.npc ? 'NPC (all NPC fleets share one profile)' : 'Player'}</div>
            <h2><span class="c4-dname">${o.npc ? 'NPC' : ownerLabel(p)}</span>${fa(o.group)}</h2>
            ${identRows(p, rec, o.npc)}${o.npc ? '' : meRow(p)}${o.npc ? '' : foeRow(p)}${o.npc ? '' : dacRow(p)}
            <p class="c4-verdict">${verdict}</p>
            <div class="c4-dstats c4-anim-in">${stat('Fleets', o.fleets)}${stat('Ships', M.fmt(o.ships, 0))}${stat('Mining u/s', o.ups ? M.fmt(o.ups) : '0')}${stat('ATLAS', o.atlas != null ? M.fmt(o.atlas, 0) : '-')}${stat('Council rank', o.rank != null ? o.rank : '-')}${stat('Claim stakes', stakes)}</div>
            ${o.npc ? '' : invBtn(p)}
            ${o.npc ? '' : wealthSection(rec)}${o.npc ? '' : M.governanceOwnerHtml(M.governanceForOwner(S.latest, p))}
            <div class="c4-dsec"><span>Fleets</span><span class="c4-acts">${FV ? `<button class="c4-act" data-fleet-view="${esc(p)}" title="Every fleet of this owner with its ships and stats">Fleet view</button>` : ''}<button class="c4-act" data-focus-owner="${esc(p)}"${S.scene ? '' : ' disabled title="3D map not loaded"'}>Fly to fleets</button></span></div><div class="c4-anim-in">${fleets}</div>
            ${stakeList}
            <div class="c4-dsec"><span>Mining by resource</span></div><div class="c4-anim-in">${mining}</div>
            <div class="c4-dsec"><span>Careers (XP)</span></div><div class="c4-anim-in">${xp}</div>
            ${o.npc ? '' : researchSection(p)}
            <div class="c4-dsec"><span>Combat history</span></div><div class="c4-anim-in">${combat}</div>
            <div class="c4-dsec"><span>${LOCAL ? 'Trend (hourly)' : 'Trend'}</span></div><div class="c4-anim-in">${sparks}</div>`);
    }
    // research points per track + the picks, from the collector's raw owner record (the aggregated owner has no nodes)
    function researchSection(p) {
        const lat = S.latest || {};
        const raw = (lat.owners || []).find(x => x && x.p === p) || null;
        return `<div class="c4-dsec"><span>Research points</span></div><div class="c4-anim-in">${M.researchPointsHtml(M.ownerResearchPoints(raw, lat.research), { earned: M.councilEarnedDiffers(lat.owners) })}</div>`;
    }
    function spark(v) {
        const W = 200, H = 26, mn = Math.min(...v), mx = Math.max(...v), r = mx - mn || 1;
        const d = v.map((y, i) => (i ? 'L' : 'M') + (W * i / (v.length - 1)).toFixed(1) + ' ' + (H - 3 - (H - 6) * (y - mn) / r).toFixed(1)).join(' ');
        return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="var(--cyan)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
    }
    function openAsteroid(id) {
        const a = S.all.mining.asteroids.find(x => x.a === id);
        const meta = (S.latest.asteroids || []).find(x => x.a === id);
        const name = (a && a.sysName) || (meta && meta.sysName) || M.shortAddr(id);
        if (a) focusXY(a.x, a.y);
        const res = a ? bars(Object.entries(a.res).sort((x, y) => y[1] - x[1]).slice(0, 10).map(([r, u]) => ({ lab: esc(r), v: u, val: `${M.fmt(u)}<em>${M.pct(u / a.ups)}</em>` }))) : '';
        const rich = meta ? Object.entries(meta.res || {}).filter(([, v]) => v.rich && v.rich !== 1).map(([r, v]) => `${esc(r)} x${v.rich}`).join(', ') : '';
        const owners = a ? `<ul class="c4-list">${a.owners.slice(0, 20).map(o => `<li data-owner="${esc(o.p)}"><span class="l addr">${ownerLabel(o.p)}</span><span class="n">${M.fmt(o.ups)} u/s / ${M.pct(o.ups / a.ups)}</span></li>`).join('')}</ul>` : '';
        openDrawer('asteroid', id, `<div class="kind">Asteroid</div><h2>${esc(name)}</h2><div class="full">${esc(id)}</div>
            <p class="c4-verdict">${M.asteroidVerdict(a, S.ident)}</p>
            ${a ? `<div class="c4-dsec"><span>Output by resource</span></div><div class="c4-anim-in">${res}</div>${rich ? `<p class="sub">Richness: ${rich}</p>` : ''}
            <div class="c4-dsec"><span>Who mines it</span></div><div class="c4-anim-in">${owners}</div>` : ''}`);
    }
    function openSystem(id) {
        const s = (S.latest.systems || []).find(x => x.a === id);
        if (!s) return;
        focusXY(s.x, s.y);
        const t0 = S.latest.generatedAt;
        const docked = S.latest.fleets.filter(f => f.s && f.s.kind === 'docked' && f.s.system === id);
        const asts = S.all.mining.asteroids.filter(a => a.sys === id);
        const stakes = (S.latest.stakes || []).filter(x => x.sys === id);
        const evs = S.events.filter(e => e.sys === id).sort((a, b) => b.t - a.t);
        const verdict = s.f ? `A level <b>${s.lvl}</b> ${esc(M.GROUP_LABEL[s.f] || s.f)} starbase with <b>${docked.length}</b> fleets docked${asts.length ? ` and <b>${M.fmt(asts.reduce((x, a) => x + a.ups, 0))} u/s</b> mined on its asteroids` : ''}; ${s.lc ? `last under fire <b>${agoSpan(s.lc)}</b>` : 'never under fire'}.`
            : `No starbase here; ${docked.length} fleets docked.`;
        openDrawer('system', id, `<div class="kind">${s.f ? 'Starbase' : 'System'}</div><h2>${esc(s.n)} ${s.f ? fa(s.f) : ''}</h2><div class="full">${esc(id)}</div>
            <div class="c4-dsec"><span>Planets, asteroids, stakes</span><button class="c4-act" data-enter-system="${esc(id)}">Enter system</button></div>
            <p class="c4-verdict">${verdict}</p>
            <div class="c4-dstats c4-anim-in">${stat('Level', s.lvl != null ? s.lvl : '-')}${stat('Hull', M.fmt(s.hp, 0))}${stat('Shield', M.fmt(s.sp, 0))}${stat('Docked fleets', docked.length)}${stat('Claim stakes', stakes.length)}${stat('Links', s.links != null ? s.links : '-')}</div>
            ${asts.length ? `<div class="c4-dsec"><span>Asteroids mined here</span></div><ul class="c4-list c4-anim-in">${asts.map(a => `<li data-ast="${esc(a.a)}"><span class="l">${esc(a.topRes)} and ${Object.keys(a.res).length - 1} more</span><span class="n">${M.fmt(a.ups)} u/s</span></li>`).join('')}</ul>` : ''}
            <div class="c4-dsec"><span>Starbase combat</span></div><div class="c4-anim-in">${evs.length ? `<ul class="c4-feed">${evs.slice(0, 15).map((e, i) => feedItem(e, i, t0)).join('')}</ul>` : note('No starbase combat recorded here.')}</div>
            ${docked.length ? `<div class="c4-dsec"><span>Docked fleets</span></div><ul class="c4-list c4-anim-in">${docked.slice(0, 25).map(f => `<li${meAttr(f.o)} data-owner="${esc(f.o)}"><span class="l">${fa(M.groupOf(f))} ${esc(f.n || M.shortAddr(f.a))}${meTag(f.o)}</span><span class="n">${f.ships} ships</span></li>`).join('')}</ul>` : ''}`);
    }

    // ================================================================== bodies, system panel, body drawer
    // bodies.json is 2 MB: fetched on the first system or body open, never on page load
    // push = also hand the bodies to the scene (false when load() is about to call setData itself)
    function loadBodies(push) {
        if (!S.bodiesP) {
            S.bodiesP = getJson('bodies.json').then(j => {
                // the collector's marker after a chain update whose planets read failed: this game's planets could not be
                // read. Nothing of the old game may stay: no list, no stale note, and the scene gets an EMPTY list (P1)
                if (j && j.failed === true && j.bodies == null) {
                    S.bodies = []; S.bodyIdx = null; S.bodiesErr = true; S.bodiesUnread = true; S.bodiesStale = false; S.bodiesP = null;
                    if (push !== false) sceneCall(sc => sc.setData(S.latest, S.events, []));
                    resourceBodiesSettled();
                    return null;
                }
                const list = j && Array.isArray(j.bodies) ? j.bodies : null;
                if (!list) throw new Error('bodies.json has no bodies[]');
                S.bodiesUnread = false;
                S.bodies = list; S.bodyIdx = M.indexBodies(list); S.bodiesErr = false; S.bodiesStale = false;
                if (push !== false) sceneCall(sc => sc.setData(S.latest, S.events, S.bodies));
                resourceBodiesSettled();
                return S.bodyIdx;
            }).catch(e => {
                console.warn('C4 Live: bodies.json', e);
                S.bodiesUnread = false;
                // a failed RE-load keeps the bodies we already have and says so; a failed first load has nothing to show
                if (S.bodyIdx) S.bodiesStale = true; else S.bodiesErr = true;
                S.bodiesP = S.bodyIdx ? Promise.resolve(S.bodyIdx) : null;
                resourceBodiesSettled();
                return S.bodyIdx;
            });
        }
        return S.bodiesP;
    }
    // the Resource tab waits on bodies.json: redraw it (and re-send its layer) whenever a load lands or fails
    function resourceBodiesSettled() {
        if (S.rendered.analytics) paintAnalytics();   // planet types arrived (or the list was dropped after a game update)
        S.rendered.resource = false;
        if (S.tab === 'resource' && S.D) {   // also behind the System view
            S.resSettling = true;
            try { renderTab('resource', false); } finally { S.resSettling = false; }
            pushStatLayer(); resourceUrl();
        }
    }
    const STALE_BODIES = 'Planets from the previous run; the latest bodies.json could not be loaded.';
    // the bodies.json marker (P1): the read after a game update could not read the planets, and the old ones are gone
    const UNREAD_BODIES = 'The planets and asteroids could not be read from the chain after the game update, so none are shown. A later refresh reads them again.';
    async function openSystemPanel(a, fromScene) {
        if (!S.latest) return;
        const sys = (S.latest.systems || []).find(x => x.a === a);
        if (!sys) return;
        S.sysView = a;
        const el = $('#c4SysPanel');
        el.hidden = false; el.classList.add('open');
        // the system is a fifth, contextual view of the dock (v2): its tab appears, the dock opens on it
        const tb = $('.c4-tab-sys'); tb.hidden = false; $('#c4SysTabName').textContent = sys.n || 'System'; tb.title = `System: ${sys.n || ''}`; fitTabs();
        // owner 2026-11-08 ("I am still seeing a transition"): a wheel zoom into a system (fromScene) must NOT slide the dock
        // open or swap its view - the dock's width change shifted the whole map (setInsets -> setViewOffset) and the panel
        // cross-faded, so the seamless scene still read as a new pane. The System tab appears (pulsed) and fills in the
        // background; only an explicit open (callout, list, deep link, Enter system) brings the dock to it.
        if (!fromScene) { setDockCollapsed(false); if (S.view !== 'system') showView('system'); }
        else if (S.view !== 'system') { tb.classList.remove('pulse'); void tb.offsetWidth; tb.classList.add('pulse'); }
        if (!fromScene) sceneCall(sc => sc.focusSystem(a));
        if (!S.bodyIdx) { el.innerHTML = `<div class="c4-sp-head"><button class="c4-act" data-galaxy>Back to galaxy</button><div class="kind">System</div><h2>${esc(sys.n)}</h2></div>${note('Loading planets and asteroids...')}`; await loadBodies(); }
        if (S.sysView === a) renderSystemPanel();
    }
    function closeSystemPanel(fromScene) {
        if (!S.sysView) return;
        // 2026-11-08 continuous world: the scene's null = no system dominates the view any more (a zoom-out or a pan). The
        // page stays still - the System tab keeps the last system until another one dominates or the user picks "Back to
        // galaxy" (builder-c4-scene-v10: the old showView('tab') swapped the dock content mid-zoom).
        if (fromScene) return;
        S.sysView = null;
        const el = $('#c4SysPanel'); el.classList.remove('open'); el.hidden = true;
        $('.c4-tab-sys').hidden = true;
        showView('tab');
        if (!fromScene) sceneCall(sc => sc.focusSystem(null));
    }
    function bodyRow(o) {
        const top = o.res.slice(0, 3).map(r => `${esc(r.r)} <em>x${esc(r.rich)}</em>`).join(', ');
        const work = o.isAsteroid ? (o.fleets.length ? `${o.fleets.length} fleet${o.fleets.length === 1 ? '' : 's'} / ${M.fmt(o.ups)} u/s` : 'no miners')
            : (o.stakes.length ? `${o.stakes.length} stake${o.stakes.length === 1 ? '' : 's'}` : 'unclaimed');
        const mineHere = (o.stakes || []).some(k => S.mine.has(k.o)) || (o.fleets || []).some(x => S.mine.has(x.f.o));   // a claim stake or a fleet of the visitor's on this body
        return `<li class="c4-body${mineHere ? ' c4-me' : ''}" data-body="${esc(o.a)}"><img src="${M.bodyImage(o.b, 128)}" alt="" loading="lazy">
            <span class="bt"><b>${esc(o.name)}</b><small>${esc(o.kind)} - ${o.res.length} resources</small><small class="top">${top}</small></span><span class="n">${work}</span></li>`;
    }
    function renderSystemPanel() {
        const el = $('#c4SysPanel');
        if (!S.sysView) return;
        const sys = (S.latest.systems || []).find(x => x.a === S.sysView);
        if (!sys) { closeSystemPanel(false); return; }
        if (!S.bodyIdx) {
            el.innerHTML = `<div class="c4-sp-head"><button class="c4-act" data-galaxy>Back to galaxy</button><h2>${esc(sys.n)}</h2></div>${note(S.bodiesUnread ? esc(UNREAD_BODIES) : S.bodiesErr ? 'bodies.json could not be loaded, so planets and asteroids are not shown.' : 'Loading planets and asteroids...')}`;
            return;
        }
        const v = M.buildSystem(S.latest, S.events, S.bodyIdx, S.sysView);
        const t0 = S.latest.generatedAt;
        const states = Object.entries(v.byState).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span class="c4-sp-st">${st(k)} ${n}</span>`).join(' ');
        const live = v.live.length ? bars(v.live.slice(0, 6).map(r => ({ lab: esc(r.r), v: r.ups, val: `${M.fmt(r.ups)}<em>${M.pct(r.ups / v.ups)}</em>` }))) : '';
        const combat = v.combat.length ? `<ul class="c4-feed">${v.combat.slice(0, 8).map((e, i) => feedItem(e, i, t0)).join('')}</ul>` : note('No combat on record here.');
        el.innerHTML = `<div class="c4-sp-head"><button class="c4-act" data-galaxy>Back to galaxy</button>
                <div class="kind">${sys.f ? `${esc(M.GROUP_LABEL[sys.f] || sys.f)} starbase, level ${esc(sys.lvl)}` : 'No starbase'}</div><h2>${esc(sys.n)}</h2></div>
            ${S.bodiesStale ? note(STALE_BODIES) : ''}<p class="c4-verdict">${v.verdict}</p>
            <div class="c4-dstats">${stat('Fleets here', `${v.fleets.length}`)}${stat('Mining u/s', v.ups ? M.fmt(v.ups) : '0')}${stat('Claim stakes', v.stakes.length)}</div>
            ${M.governanceHtml(M.governanceForSystem(S.latest, S.sysView))}
            <div class="c4-dsec"><span>Planets</span></div><ul class="c4-list c4-bodies">${v.planets.map(bodyRow).join('') || '<li>none</li>'}</ul>
            <div class="c4-dsec"><span>Asteroids</span></div><ul class="c4-list c4-bodies">${v.asteroids.map(bodyRow).join('') || '<li>none</li>'}</ul>
            <div class="c4-dsec"><span>Fleets by state</span></div><div class="c4-sp-states">${states || 'none'}</div>
            <p class="sub">${v.players} player and ${v.npc} NPC fleets: docked, mining here, parked within the system, or arrived from warp; fleets still in transit are not counted.</p>
            ${live ? `<div class="c4-dsec"><span>Live output (current rate)</span></div>${live}` : ''}
            <div class="c4-dsec"><span>Recent combat here</span></div>${combat}`;
    }
    async function openBody(a) {
        if (!S.latest) return;
        if (!S.bodyIdx) {
            openDrawer('body', a, `<div class="kind">Body</div>${note('Loading planets and asteroids...')}`);
            await loadBodies();
            if (!S.drawer || S.drawer.kind !== 'body' || S.drawer.id !== a) return;   // the user moved on meanwhile
        }
        if (!S.bodyIdx) { openDrawer('body', a, `<div class="kind">Body</div>${note(S.bodiesUnread ? esc(UNREAD_BODIES) : 'bodies.json could not be loaded.')}`); return; }
        const o = M.buildBody(S.latest, S.bodyIdx, a);
        if (!o) { openDrawer('body', a, `<div class="kind">Body</div><h2>${ownerLabel(a)}</h2>${note('This body is not in bodies.json.')}`); return; }
        const sys = (S.latest.systems || []).find(x => x.a === o.b.sys);
        const resBars = bars(o.res.map(r => ({ lab: esc(r.r), v: r.rich || 0, val: `x${esc(r.rich)}${o.isAsteroid && r.miners ? `<em>${r.miners} miner${r.miners === 1 ? '' : 's'}</em>` : ''}`,
            tip: `${r.r}\nrichness x${r.rich}${r.mined != null ? `\n${M.fmt(r.mined, 0)} units settled on chain` : ''}${r.miners ? `\n${r.miners} active miner${r.miners === 1 ? '' : 's'}` : ''}` })), { max: o.richMax || 1 });
        let body = '';
        if (o.isAsteroid) {
            const fl = o.fleets.length ? `<ul class="c4-list">${o.fleets.map(x => `<li data-owner="${esc(x.f.o)}"><span class="l">${fa(M.groupOf(x.f))} ${esc(x.f.n || M.shortAddr(x.f.a))} <em style="color:var(--text-muted);font-style:normal">${ownerName(x.f.o, x.f.npc)}</em></span><span class="n">${M.fmt(x.ups)} u/s</span></li>`).join('')}</ul>` : note('No fleet is mining here right now.');
            const live = o.live.length ? bars(o.live.map(r => ({ lab: esc(r.r), v: r.ups, val: `${M.fmt(r.ups)}<em>${M.pct(r.ups / o.ups)}</em>` }))) : '';
            body = `<div class="c4-dstats c4-anim-in">${stat('Mining u/s', o.ups ? M.fmt(o.ups) : '0')}${stat('Galaxy share', M.pct(o.share))}${stat('Settled on chain', M.fmt(o.mined, 0))}</div>
                <div class="c4-dsec"><span>Fleets mining now</span></div><div class="c4-anim-in">${fl}</div>
                ${live ? `<div class="c4-dsec"><span>Live output by resource</span></div><div class="c4-anim-in">${live}</div>` : ''}
                <div class="c4-dsec"><span>Resources and richness</span></div><div class="c4-anim-in">${resBars}</div>
                <p class="sub">Settled = the asteroid's cumulative counter, which moves when a fleet's mining settles on chain; ${o.activeMiners} active miner slot${o.activeMiners === 1 ? '' : 's'} across its resources.</p>`;
        } else {
            const stakes = o.stakes.length ? `<ul class="c4-list">${o.stakes.map(k => `<li data-stake="${esc(k.a)}"><span class="l"><span class="addr">${ownerLabel(k.o)}</span> <span class="c4-st">${esc(k.st)}</span><span class="c4-st" title="claim stake definition">${esc(M.stakeLabel(k, S.latest.quality))}</span></span><span class="n">${esc(k.b)} bldg / ${esc(k.crew)} crew</span></li>`).join('')}</ul>` : note('No claim stake on this planet.');
            body = `<div class="c4-dstats c4-anim-in">${stat('Claim stakes', o.stakes.length)}${stat('Owners', o.stakeOwners)}${stat('Claimed plots', o.claimed)}</div>
                <div class="c4-dsec"><span>Claim stakes</span></div><div class="c4-anim-in">${stakes}</div>
                <div class="c4-dsec"><span>Resources and richness</span></div><div class="c4-anim-in">${resBars}</div>`;
        }
        openDrawer('body', a, `<div class="c4-bimg"><img src="${M.bodyImage(o.b, 384)}" alt=""></div><div class="kind">${esc(o.kind)}${sys ? ` in <a href="#" data-enter-system="${esc(sys.a)}">${esc(sys.n)}</a>` : ''}</div>
            <h2>${esc(o.name)}<button class="c4-copy" data-copy="${esc(a)}">Copy</button></h2><div class="full">${esc(a)}</div>
            ${S.bodiesStale ? note(STALE_BODIES) : ''}<p class="c4-verdict">${o.verdict}</p>${body}`);
    }

    // ================================================================== claim stake view (2026-11-22)
    // Click a stake row (owner drawer, planet drawer) -> the map flies to the stake's system and a stage fades in over the
    // map area: the planet's ground, the stake's buildings as tiles on a hex grid (M.stakeLayout), and the numbers
    // (M.buildStake). Public chain data only. A field the saved copy lacks shows "-" and one line says so, never a zero.
    // Assets: Images/stake/manifest.json (tiles) + Images/stake/ground/manifest.json (grounds); a missing manifest or
    // ground image degrades to the contract defaults / a plain dark stage.
    const STAKE_ZOOM = 10;
    const SV_TILES = { unit: 150.147, anchor: [160, 302.59], squash: 0.5299, tiles: {} };
    const SV_GROUND = { w: 1600, h: 900, scale: 26, squash: 0.5299, clear: [7.6, 7.0], grounds: {} };
    const SV = { tiles: SV_TILES, ground: SV_GROUND, p: null };
    let svTok = 0, svHide = 0;
    function loadStakeAssets() {
        if (SV.p) return SV.p;
        const get = u => fetch(u).then(r => (r.ok ? r.json() : null)).catch(() => null);
        SV.p = Promise.all([get('../Images/stake/manifest.json'), get('../Images/stake/ground/manifest.json')]).then(([t, g]) => {
            if (t && t.unit > 0 && Array.isArray(t.anchor) && t.tiles && typeof t.tiles === 'object') SV.tiles = Object.assign({}, SV_TILES, t);
            if (g && g.scale > 0 && g.w > 0 && g.h > 0 && Array.isArray(g.clear) && g.grounds && typeof g.grounds === 'object') SV.ground = Object.assign({}, SV_GROUND, g);
        });
        return SV.p;
    }
    const svDash = '<span class="sv-dash">-</span>';
    const svKpi = (key, label, val, extra, cls, wide) => `<div class="sv-kpi${cls ? ' ' + cls : ''}${wide ? ' wide' : ''}" data-kpi="${key}"><span>${label}</span><b>${val}</b>${extra || ''}</div>`;
    // the tile for a building kind: the manifest's file (unknown kind -> the processor tile), a size and the anchor offset
    function svTile(kind) {
        const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);   // constructor / __proto__ from the chain are not tile names
        const t = (own(SV.tiles.tiles, kind) && SV.tiles.tiles[kind]) || (own(SV.tiles.tiles, 'processor') && SV.tiles.tiles.processor) || { file: kind + '.webp', size: [320, 385] };
        return { src: '../Images/stake/' + String(t.file || kind + '.webp').replace(/[^\w.-]/g, ''), w: (t.size && t.size[0]) || 320, h: (t.size && t.size[1]) || 385 };
    }
    function svStageHtml(v, lay) {
        const G = SV.ground, T = SV.tiles, f = v.buildings ? (v.underConstruction ? ' con' : '') : '';
        const live = v.st === 'active' && !v.underConstruction && !!v.buildings;
        const gfile = v.ground && (G.grounds[v.ground] || G.grounds.barren);
        const px = (x, y) => [50 + x / G.scale * 100, 50 + y * G.squash * (G.w / G.h) / G.scale * 100];   // world -> % of the stage
        let tiles = '';
        const pos = new Map();
        lay.cells.forEach(c => {
            const t = svTile(c.k), [l, tp] = px(c.x, c.y);
            pos.set(c, [l, tp]);
            const w = t.w * lay.R / (T.unit * G.scale) * 100;
            tiles += `<div class="sv-t k-${esc(c.k)}" data-kind="${esc(c.k)}" style="left:${l.toFixed(3)}%;top:${tp.toFixed(3)}%;width:${w.toFixed(3)}%;--ax:${(-T.anchor[0] / t.w * 100).toFixed(2)}%;--ay:${(-T.anchor[1] / t.h * 100).toFixed(2)}%;--dl:-${((c.ord * 0.37) % 2.4).toFixed(2)}s;z-index:${c.ord + 1}"><img src="${t.src}" alt="${esc((Object.prototype.hasOwnProperty.call(M.STAKE_KIND_LABEL, c.k) && M.STAKE_KIND_LABEL[c.k]) || c.k)}" draggable="false"></div>`;
        });
        // cargo dots: from each extractor to the nearest storage (else the central hub); a few, so the stage stays cheap
        let dots = '';
        if (live) {
            const sinks = lay.cells.filter(c => c.k === 'storage_module' || c.k === 'storage_hub'), fb = lay.cells.filter(c => c.k === 'central_hub');
            const to = sinks.length ? sinks : fb;
            lay.cells.filter(c => c.k === 'extractor').slice(0, 8).forEach((c, i) => {
                if (!to.length) return;
                const [x0, y0] = pos.get(c);
                let best = to[0], bd = Infinity; for (const s of to) { const d = (s.x - c.x) ** 2 + (s.y - c.y) ** 2; if (d < bd) { bd = d; best = s; } }
                const [x1, y1] = pos.get(best);
                dots += `<i class="sv-dot" style="left:${x0.toFixed(3)}%;top:${(y0 - 4).toFixed(3)}%;--dx:${(x1 - x0).toFixed(3)};--dy:${(y1 - y0).toFixed(3)};--dl:-${(i * 0.7).toFixed(2)}s"></i>`;
            });
        }
        const cr = G.clear, cw = 2 * cr[0] / G.scale * 100, ch = 2 * cr[1] * G.squash * (G.w / G.h) / G.scale * 100;
        let msg = '';
        if (!v.buildings) msg = v.defsFailed ? 'Buildings not known: the building definitions could not be read.' : 'Not read yet - refresh. This saved copy has no building list.';
        else if (!lay.shown) msg = 'No buildings placed on this claim stake yet.';
        let con = '';
        if (v.underConstruction) {
            const rem = v.con ? v.con.rem : null;
            con = `<div class="sv-conbar"><span>${v.st === 'design' ? 'In design' : 'Under construction'}${rem != null && rem > 0 ? ': ' + esc(M.ago(rem)) + ' left' : ''}</span><div class="sv-bar stripe"><i></i></div></div>`;
        }
        return `<div class="sv-stagewrap"><div class="sv-stage${gfile ? '' : ' noground'}${live ? ' live' : ''}${f}" data-ground="${esc(v.ground || '')}">
            ${gfile ? `<img class="sv-ground" src="../Images/stake/ground/${esc(String(gfile).replace(/[^\w.-]/g, ''))}" alt="" draggable="false">` : ''}
            <div class="sv-clearring" style="left:50%;top:50%;width:${cw.toFixed(2)}%;height:${ch.toFixed(2)}%"></div>
            ${tiles}${dots}<div class="sv-vig"></div>
            <span class="sv-state c4-st">${esc(v.st)}</span>
            ${lay.more > 0 ? `<span class="sv-more" data-more-n="${lay.more}">+${lay.more} more building${lay.more === 1 ? '' : 's'}</span>` : ''}
            ${msg ? `<div class="sv-empty">${esc(msg)}</div>` : ''}${con}</div></div>`;
    }
    // how long the fuel lasts: under 48 h one decimal, 48 h and over in days, 0 -> "empty"; unknown or no burn -> nothing
    function svFuelLine(h) {
        if (h == null || !isFinite(h) || h < 0) return '';
        const txt = h === 0 ? 'empty' : h < 48 ? 'lasts about ' + M.fmt(h, 1) + ' h' : 'lasts about ' + M.fmt(h / 24, 1) + ' days';
        return `<small class="sv-last${h < 6 ? ' low' : ''}" data-fuel-hours="${h}">${txt}</small>`;
    }
    function svStatsHtml(v, lay) {
        const F = (n, d) => M.fmt(n, d);
        const gen = S.latest && S.latest.generatedAt;
        const pw = v.power, sg = v.storage;
        const kp = [
            svKpi('fuel', 'Fuel', v.fuel == null ? svDash : F(v.fuel, 0), svFuelLine(v.fuelHours)),
            svKpi('crew', 'Crew needed / slots', `${v.crew.need == null ? svDash : F(v.crew.need, 0)} <em>/ ${v.crew.slots == null ? '-' : F(v.crew.slots, 0)}</em>`, v.crew.over ? '<small class="sv-crewnote">needs more crew than its slots give</small>' : ''),
            svKpi('power', 'Power made / used', pw ? `${F(pw.gen, 0)} <em>/ ${F(pw.use, 0)}</em>` : svDash, pw ? `<small>${pw.net >= 0 ? '+' + F(pw.net, 0) + ' surplus' : F(pw.net, 0) + ' deficit'}</small>` : '', pw ? (pw.net >= 0 ? 'good' : 'bad') : ''),
            svKpi('slots', 'Slots used / total', `${v.slots.used == null ? svDash : F(v.slots.used, 0)} <em>/ ${v.slots.total == null ? '-' : F(v.slots.total, 0)}</em>`),
            svKpi('storage', 'Storage used / total', sg ? `${F(sg.used, 0)} <em>/ ${F(sg.total, 0)}</em>` : svDash, sg && sg.pct != null ? `<div class="sv-bar"><i class="${sg.pct > 0.9 ? 'hot' : ''}" style="width:${(sg.pct * 100).toFixed(1)}%"></i></div><small>${sg.used > sg.total ? 'over capacity' : M.pct(sg.pct, 0) + ' full'}</small>` : '', '', true),
            svKpi('rent', 'Rent balance', v.rent ? `${F(v.rent.bal, 2)} <em>ATLAS</em>` : svDash, v.rent && v.rent.at && gen ? `<small>last rent time ${esc(M.ago(gen - v.rent.at))} before this copy</small>` : ''),
            svKpi('buildings', 'Buildings', v.buildings ? F(v.buildings.total, 0) : svDash),
            svKpi('state', 'State', esc(v.st) + (v.underConstruction ? ' <em>(building)</em>' : ''), '', '', true)
        ].join('');
        const prod = v.perHour ? (v.perHour.length ? `<ul>${v.perHour.slice(0, 14).map(x => `<li><span class="l">${esc(x.r)}</span><span class="n">${F(x.ph, x.ph < 10 ? 2 : 1)}<em> /h</em></span></li>`).join('')}</ul>` : '<p class="sub">No production.</p>') : `<p class="sub">${svDash} ${v.defsFailed ? 'building definitions could not be read' : 'not read yet - refresh'}</p>`;
        const use = v.usePerHour ? (v.usePerHour.length ? `<ul>${v.usePerHour.slice(0, 14).map(x => `<li><span class="l">${esc(x.r)}</span><span class="n">${F(x.ph, x.ph < 10 ? 2 : 1)}<em> /h</em></span></li>`).join('')}</ul>` : '') : `<p class="sub">${svDash} not read yet - refresh</p>`;
        const inv = v.inventory ? (v.inventory.length ? `<ul>${v.inventory.slice(0, 14).map(x => `<li><span class="l">${esc(x.r)}</span><span class="n">${F(x.q, 0)}</span></li>`).join('')}${v.inventory.length > 14 ? `<li><span class="l">+${v.inventory.length - 14} more</span><span class="n"></span></li>` : ''}</ul>` : '<p class="sub">Empty.</p>') : '<p class="sub">- not read yet - refresh</p>';
        const blds = v.buildings ? (v.buildings.list.length ? `<ul>${v.buildings.list.map(b => { const t = svTile(b.k); return `<li><span class="l"><img src="${t.src}" alt="" loading="lazy">${esc(b.n)}</span><span class="n">${b.qty == null ? svDash : 'x ' + F(b.qty, 0)}</span></li>`; }).join('')}</ul>` : '<p class="sub">None.</p>') : '<p class="sub">- not read yet - refresh</p>';
        return `${v.note ? `<p class="sv-note" data-gap>${esc(v.note)}</p>` : ''}
            <div class="sv-grid"><div><div class="sv-kpis">${kp}</div></div>
            <div class="sv-sec"><h3>Production per hour</h3>${prod}${use ? `<h3>Consumption per hour</h3>${use}` : ''}<h3>Inventory</h3>${inv}</div>
            <div class="sv-sec"><h3>Buildings</h3>${blds}</div></div>`;
    }
    // link to the Stake Builder (ClaimStakeExplorer) with this claim stake loaded: ?stake=<claim stake ACCOUNT address>, works for any stake in the read
    const stakeBuilderLink = a => a ? `<span><a class="sv-link" href="../ClaimStakeExplorer/index.html?stake=${esc(encodeURIComponent(a))}" target="_blank" rel="noopener">Open in the Stake Builder</a></span>` : '';
    function svHtml(v) {
        const lay = M.stakeLayout(v.buildings ? v.buildings.list : [], { clear: SV.ground.clear });
        const o = v.owner, b = v.body, sy = v.system;
        const links = `<span>Owner <button type="button" class="sv-link" data-sv-go="owner" data-id="${esc(v.k.o)}">${ownerLabel(v.k.o)}</button>${o && o.fa ? ' ' + fa(o.fa) : ''}</span>
            ${b ? `<span>Planet <button type="button" class="sv-link" data-sv-go="body" data-id="${esc(b.a)}">${esc(b.n)}</button></span>` : `<span>Planet ${svDash} <em>${S.bodiesUnread || !S.bodyIdx ? 'not read' : 'not in the planet list'}</em></span>`}
            ${sy ? `<span>System <button type="button" class="sv-link" data-sv-go="system" data-id="${esc(sy.a)}">${esc(sy.n)}</button></span>` : (v.k.sysName ? `<span>System ${esc(v.k.sysName)}</span>` : '')}
            ${stakeBuilderLink(v.k.a)}`;
        return `<button type="button" class="sv-x" data-sv-close aria-label="Close the claim stake view">&times;</button>
            <div class="sv-card" id="c4StakeCard"><div class="sv-head"><div class="kind">Claim stake${v.tier != null ? ' / tier ' + esc(v.tier) : ''}</div>
            <h2 id="c4StakeTitle">${esc(v.label)}<span class="c4-st">${esc(v.st)}</span></h2><div class="sv-where">${links}</div></div>
            ${svStageHtml(v, lay)}${svStatsHtml(v, lay)}</div>`;
    }
    function svRender() {
        const el = $('#c4StakeView'); if (!el || !S.stake) return;
        const v = S.latest ? M.buildStake(S.latest, S.bodyIdx, S.stake.a) : null;
        const card = el.querySelector('.sv-card'), top = card ? card.scrollTop : 0;
        const hadFocus = el.contains(document.activeElement);   // innerHTML below replaces the focused button: put focus back on the close button
        const refocus = () => { if (hadFocus) { const x = el.querySelector('.sv-x'); if (x) x.focus({ preventScroll: true }); } };
        if (!v) { el.innerHTML = `<button type="button" class="sv-x" data-sv-close aria-label="Close">&times;</button><div class="sv-card"><div class="sv-head"><div class="kind">Claim stake</div><h2>Not in the data</h2></div><p class="sv-note">This claim stake is not in the current data (it may have been removed).</p></div>`; return; }
        el.innerHTML = svHtml(v);
        refocus();
        el.querySelectorAll('img.sv-ground').forEach(im => im.addEventListener('error', () => { im.remove(); const st = el.querySelector('.sv-stage'); if (st) st.classList.add('noground'); }));
        const c2 = el.querySelector('.sv-card'); if (c2) c2.scrollTop = top;
    }
    async function openStake(a) {
        if (!S.latest || !(S.latest.stakes || []).some(k => k && k.a === a)) return false;
        const tok = ++svTok;
        const el = $('#c4StakeView'), sc = $('#c4StakeScrim');
        const was = !!S.stake;
        S.stake = { a, tok, from: was ? S.stake.from : document.activeElement };
        const k = S.latest.stakes.find(s => s.a === a);
        svFit();
        await loadStakeAssets();
        if (!S.bodyIdx) await loadBodies();
        if (!S.stake || S.stake.tok !== tok) return false;
        svRender();
        clearTimeout(svHide);
        el.hidden = false; sc.hidden = false; el.setAttribute('aria-hidden', 'false');
        void el.offsetWidth;
        el.classList.add('open'); sc.classList.add('open');
        if (!was && k && Number.isFinite(k.x) && Number.isFinite(k.y)) focusXY(k.x, k.y, STAKE_ZOOM);
        const x = el.querySelector('.sv-x'); if (x) x.focus({ preventScroll: true });
        return true;
    }
    // data reloaded while the view is open: draw it again from the fresh data (no new flight, no re-animation)
    function reopenStake() { if (S.stake && $('#c4StakeView').classList.contains('open')) svRender(); }
    // minimal focus trap for the stake view (aria-modal): Tab / Shift+Tab wrap between its first and last focusable element
    function svTrap(e) {
        const el = $('#c4StakeView'); if (!el || el.hidden) return;
        const fs = [...el.querySelectorAll('button, [href], input, select, textarea, [tabindex]')].filter(n => !n.disabled && n.tabIndex >= 0 && !n.closest('[hidden]'));
        if (!fs.length) { e.preventDefault(); el.focus({ preventScroll: true }); return; }
        const a = document.activeElement, first = fs[0], last = fs[fs.length - 1];
        if (e.shiftKey) { if (a === first || !el.contains(a) || a === el) { e.preventDefault(); last.focus({ preventScroll: true }); } }
        else if (a === last || !el.contains(a)) { e.preventDefault(); first.focus({ preventScroll: true }); }
    }
    function closeStake() {
        if (!S.stake) return;
        const from = S.stake.from; S.stake = null; svTok++;
        const el = $('#c4StakeView'), sc = $('#c4StakeScrim');
        el.classList.remove('open'); sc.classList.remove('open'); el.setAttribute('aria-hidden', 'true');
        clearTimeout(svHide);
        svHide = setTimeout(() => { if (!S.stake) { el.hidden = true; sc.hidden = true; el.innerHTML = ''; } }, RM.matches ? 0 : 460);
        if (from && from.isConnected && from.focus) from.focus({ preventScroll: true }); else if (S.drawer) $('#c4Drawer').focus({ preventScroll: true });
    }

    // ================================================================== find
    // several owners match a name: list them all (ranked), each a button that opens the owner; names are user text
    function findList(q, rows) {
        const box = document.createElement('div'); box.id = 'c4FindMsg'; box.className = 'c4-find-msg c4-find-list';
        const head = document.createElement('span');
        const exact = rows.filter(r => r.tier === 0).length;
        head.textContent = `${rows.length} owner${rows.length === 1 ? '' : 's'} match "${q}"${exact > 1 ? ` (${exact} share that exact name - check the profile address)` : ''}:`;
        box.appendChild(head);
        const ul = document.createElement('ul');
        for (const r of rows.slice(0, 12)) {
            const li = document.createElement('li');
            const b = document.createElement('button'); b.type = 'button'; b.dataset.owner = r.p; b.title = 'Profile ' + r.p;
            const nm = document.createElement('b'); nm.textContent = r.name;
            const ad = document.createElement('code'); ad.textContent = M.shortAddr(r.p);
            const sh = document.createElement('small'); sh.textContent = `${r.ships} ship${r.ships === 1 ? '' : 's'}`;
            b.append(nm, ad, sh); li.appendChild(b); ul.appendChild(li);
        }
        box.appendChild(ul);
        if (rows.length > 12) { const more = document.createElement('small'); more.textContent = `+ ${rows.length - 12} more - type more of the name`; box.appendChild(more); }
        $('.c4-find').appendChild(box);
    }
    function find(q) {
        q = q.trim(); const msg = $('#c4FindMsg'); if (msg) msg.remove();
        if (!q || !S.latest) return;
        const ql = q.toLowerCase();
        // v5 order: exact profile address, then names (exact > prefix > substring, case-insensitive; names are NOT
        // unique, so two exact matches list both), then a profile address prefix, then fleet names
        const exactAddr = S.all.owners.find(o => o.p === q) || (S.latest.owners || []).find(o => o.p === q);
        if (exactAddr) { openOwner(exactAddr.p); return; }
        const byName = M.findOwners(S.latest.owners || [], q);
        const best = byName.length ? byName.filter(x => x.tier === byName[0].tier) : [];
        const addrPre = ql.length >= 4 ? S.all.owners.find(o => o.p.toLowerCase().startsWith(ql)) : null;
        if (best.length === 1 && (best[0].tier === 0 || byName.length === 1)) { openOwner(best[0].p); return; }
        if (!byName.length && addrPre) { openOwner(addrPre.p); return; }
        if (byName.length) { findList(q, byName); return; }
        const fleets = S.latest.fleets.filter(f => f.a === q || (f.n || '').toLowerCase() === ql);
        const partial = fleets.length ? fleets : S.latest.fleets.filter(f => (f.n || '').toLowerCase().includes(ql));
        const owners = [...new Set(partial.map(f => f.o))];
        if (owners.length === 1) { openOwner(owners[0]); return; }
        const m = document.createElement('span'); m.id = 'c4FindMsg'; m.className = 'c4-find-msg';
        m.textContent = owners.length ? `${partial.length} fleets match (${owners.length} owners) - showing them in the fleet table` : 'No owner or fleet matches';
        $('.c4-find').appendChild(m);
        if (owners.length) { S.fleetQ = q; setTab('fleets'); S.rendered.fleets = false; renderTab('fleets', false); }
    }

    // ================================================================== scene
    function loadScene() {
        const s = document.createElement('script');
        s.src = 'c4-scene.js?v=78ff6b3cff';   // the stamp is the file's hash, written by Tools/c4-live/stamp.mjs (it was the clock: a fresh 190 KB download every half hour)
        s.onload = () => mountScene();
        s.onerror = () => noMap('The 3D map is not built yet (<b>C4Live/c4-scene.js</b> is missing). Everything below still works.');
        document.body.appendChild(s);
    }
    function noMap(html) { S.sceneState = 'none'; const n = $('#c4NoMap'); n.innerHTML = `<div>${html}</div>`; n.hidden = false; if (S.D) renderControls(); }
    // the profile changed (here, on the front page or in another tab): mark again and redraw what is open
    if (HP) HP.onChange(() => { if (!S.latest || !S.D) return; rebuild(true); if (S.drawer) reopenDrawer(); });
    function mountScene() {
        if (!window.C4Scene || typeof window.C4Scene.mount !== 'function') { noMap('The 3D map script loaded but did not register <b>C4Scene</b>.'); return; }
        try { S.scene = window.C4Scene.mount($('#c4Map'), { reducedMotion: RM.matches }); }
        catch (e) { console.warn('C4 Live: scene mount failed', e); noMap('The 3D map could not start in this browser (WebGL?). Everything below still works.'); return; }
        S.sceneState = 'ready';
        S.scene.on('pick', onPick);
        S.scene.on('hover', onHover);
        pushMine();
        if (S.latest) { sceneCall(s => s.setData(S.latest, S.events, S.bodies || undefined)); }
        if (typeof S.scene.on === 'function') { try { S.scene.on('systemView', v => { if (lore?.active) return; if (v && v.sys) openSystemPanel(v.sys, true); else closeSystemPanel(true); }); } catch (e) { console.warn('C4 Live: systemView hook failed', e); } }
        for (const [k, on] of Object.entries(S.layers)) if (!on) sceneCall(s => s.setLayer(k, false));
        pushFilter();
        pushStatLayer();      // the active tab's stats on the map from the first frame
        pushDacs();
        pushInsets(true);     // and the area the dock / KPI bar cover, so the scene frames the open part
        if (S.D) renderControls();
        if (S.drawer && S.drawer.kind === 'owner') reopenDrawer();
        replaySceneState();
    }
    // v3 race fix: a deep link applied while c4-scene.js was still loading (data first, bundle 1.5 s later) set the page
    // state but its scene calls went nowhere. Replay it now, after setData: the system view wins, else an owner focus,
    // else the last point a drawer flew to (?body / ?owner open drawers; openAsteroid / openSystem focus a point).
    function replaySceneState() {
        const pt = S.pendingPoint; S.pendingPoint = null;
        if (S.sysView) sceneCall(s => s.focusSystem(S.sysView));
        else if (S.ownerFocus) sceneCall(s => s.focusOwner(S.ownerFocus));
        else if (pt) sceneCall(s => s.focusPoint(pt[0], pt[1], pt[2]));
    }
    function onPick(p) {
        if (lore?.active) { if (p?.type === 'system') lore.pick(p.id); return; }
        if (!p) return;
        // while the War Room is up the map's clicks are its own: a beacon is picked, anything else lets go of the pick
        if (WAR && WAR.isOpen()) { WAR.pick(p.type === 'war' ? p.id : null); return; }
        if (p.type === 'war') return;
        // a stat callout names a system: enter its SYSTEM VIEW (dock System tab + scene.focusSystem), not the starbase
        // drawer (v3 contract). Plain map system clicks keep the drawer.
        if (p.type === 'system' && p.source === 'callout' && p.id) { if (S.drawer) closeDrawer(); openSystemPanel(p.id, false); return; }
        if (p.type === 'fleet') { const f = S.latest.fleets.find(x => x.a === p.id); const o = p.ownerProfile || (f && f.o); if (o) openOwner(o); }
        else if (p.type === 'asteroid') openAsteroid(p.id);
        else if (p.type === 'system') openSystem(p.id);
        else if (p.type === 'body') openBody(p.id);
    }
    function onHover(h) {
        if (lore?.active) return;
        const tip = $('#c4Tip');
        if (!h || !S.latest) { tip.hidden = true; return; }
        let body = '';
        if (h.type === 'fleet') {
            const f = S.latest.fleets.find(x => x.a === h.id);
            if (f) body = `<b>${esc(f.n || M.shortAddr(f.a))}</b>${fa(M.groupOf(f))} ${st(f.s.kind)}<br>${f.ships} ship${f.ships === 1 ? '' : 's'}${M.fleetUps(f) ? `, ${M.fmt(M.fleetUps(f))} u/s` : ''}<br><em>owner ${ownerName(f.o, f.npc)} - click for owner</em>`;
        } else if (h.type === 'asteroid') {
            const a = S.all.mining.asteroids.find(x => x.a === h.id);
            body = a ? `<b>${esc(a.sysName)} asteroid</b>${a.fleets} fleets, ${a.ownerCount} owners<br>${M.fmt(a.ups)} u/s, mostly ${esc(a.topRes)}<br><em>click for who mines it</em>` : '';
        } else if (h.type === 'system') {
            const s = (S.latest.systems || []).find(x => x.a === h.id);
            // Resource tab: the hovered system's richness for the chosen resource ("Iron Ore · best 2.4 · 3 bodies")
            const rr = s && S.tab === 'resource' && S.res && S.bodyIdx ? M.resourceSystems(S.bodyIdx.bySys.get(s.a) || [], [s], S.res)[0] : null;
            const rl = s && S.tab === 'resource' && S.res && S.bodyIdx ? `<br>${rr ? `${esc(S.res)} · total ${M.fmtRich(rr.sum)} · best ${M.fmtRich(rr.best)} · ${rr.n} bod${rr.n === 1 ? 'y' : 'ies'}` : `no ${esc(S.res)} here`}` : '';
            if (s) body = `<b>${esc(s.n)}</b>${s.f ? `${fa(s.f)} starbase, level ${s.lvl}` : 'no starbase'}${rl}<br><em>click for the starbase</em>`;
        }
        else if (h.type === 'body') {
            const o = S.bodyIdx && S.latest ? M.buildBody(S.latest, S.bodyIdx, h.id) : null;
            const lines = o ? M.bodyTip(o) : (h.label ? String(h.label).split(' - ') : []);
            if (lines.length) body = `<b>${esc(lines[0])}</b>${lines.slice(1).map(esc).join('<br>')}<br><em>click for the full sheet</em>`;
        }
        if (!body) body = `<b>${esc(h.label || '')}</b>`;
        tip.innerHTML = body; tip.hidden = false;
        const w = tip.offsetWidth, hh = tip.offsetHeight;
        tip.style.left = Math.min(window.innerWidth - w - 8, h.clientX + 14) + 'px';
        tip.style.top = Math.min(window.innerHeight - hh - 8, h.clientY + 14) + 'px';
    }

    // ================================================================== events
    function setFilter(f) {
        if (S.filter === f) f = 'all';
        S.filter = f; pushFilter(); rebuild(false);
    }
    function wire() {
        $('#loreOpen').addEventListener('click', () => openLore());
        document.addEventListener('click', e => {
            const t = e.target;
            if (INV && INV.onClick(e)) return;
            if (FV && FV.onClick(e)) return;
            const ivb = t.closest('[data-inv]'); if (ivb) { openInventory(ivb.dataset.inv); return; }
            const wb = t.closest('[data-war]'); if (wb) { openWar(wb.dataset.war); return; }
            const fvb = t.closest('[data-fleet-view]'); if (fvb) { openFleetView(fvb.dataset.fleetView); return; }
            const cp = t.closest('[data-copy]');
            if (cp) {
                const text = cp.dataset.copy, what = cp.dataset.copyWhat || 'Address';
                copyText(text, cp).then(ok => {
                    cp.classList.toggle('ok', ok); setTimeout(() => cp.classList.remove('ok'), 1400);
                    toast(ok ? `Copied ${what.toLowerCase()} ${text.slice(0, 4)}…${text.slice(-4)}` : `The browser blocked the copy. ${what}: ${text}`, ok);
                });
                return;
            }
            if (t.closest('[data-close]') || t.id === 'c4Scrim') { closeDrawer(); return; }
            if (t.closest('#c4DockToggle')) { setDockCollapsed(!S.dock.collapsed); return; }
            if (t.closest('#c4DockWide')) {
                // on Analytics the button shrinks / regrows that tab for this visit; elsewhere it is the remembered size choice
                if (S.view === 'tab' && S.tab === 'analytics' && !SHEET_MQ.matches) { S.dock.anOff = !S.dock.anOff; syncDockW(); }
                else setDockWide(!S.dock.wide, true);
                return;
            }
            const an = t.closest('[data-an]');
            if (an) {
                // a nav button always shows its section: a collapsed one is opened first, then scrolled to
                const A = window.C4Analytics, mount = $('#c4AnMount');
                if (A && mount && typeof A.setFolded === 'function' && A.isFolded(an.dataset.an)) A.setFolded(mount, an.dataset.an, false);
                const sec = document.getElementById('c4an-' + an.dataset.an); if (sec) sec.scrollIntoView({ behavior: RM.matches ? 'auto' : 'smooth', block: 'start' });
                return;
            }
            if (t.closest('[data-dac-example]')) { setDacExample(!S.dac.example); return; }
            if (t.closest('[data-age-detail]')) { S.ageOpen = !S.ageOpen; renderAge(); return; }
            if (t.closest('[data-c4-refresh]')) { refreshChain(!!S.updateFailed); return; }   // F3: a retry of a failed update read
            if (t.closest('[data-c4-retry]')) { location.reload(); return; }
            const dcol = t.closest('[data-dac-colour]'); if (dcol) { setLensOn(dcol.dataset.dacColour === 'dac'); return; }
            const dmet = t.closest('[data-dac-metric]'); if (dmet) { toggleLensMetric(dmet.dataset.dacMetric); return; }
            const df = t.closest('[data-dac-focus]'); if (df) { focusDac(df.dataset.dacFocus); return; }
            const tab = t.closest('.c4-tab');
            if (tab) { setDockCollapsed(false); if (tab.dataset.view === 'system') showView('system'); else setTab(tab.dataset.tab); return; }
            const fil = t.closest('[data-filter]'); if (fil) { setFilter(fil.dataset.filter); return; }
            const clr = t.closest('[data-clear]'); if (clr) { if (clr.dataset.clear === 'states') S.states = null; else { S.ownerFocus = null; } pushFilter(); renderControls(); S.rendered.fleets = false; if (S.tab === 'fleets') renderTab('fleets', false); return; }
            const stt = t.closest('[data-state]'); if (stt) { const k = stt.dataset.state; S.states = S.states && S.states[0] === k ? null : [k]; pushFilter(); renderControls(); S.rendered.fleets = false; renderTab('fleets', false); return; }
            const me = t.closest('[data-me]'); if (me) { if (HP) HP.markC4(me.dataset.me, me.dataset.on === '1'); return; }   // HP.onChange redraws
            const foe = t.closest('[data-foe]'); if (foe) { if (HP && typeof HP.markFoe === 'function') HP.markFoe(foe.dataset.foe, foe.dataset.on === '1'); return; }   // HP.onChange redraws
            const fo = t.closest('[data-focus-owner]'); if (fo) { S.ownerFocus = fo.dataset.focusOwner; pushFilter(); sceneCall(s => s.focusOwner(S.ownerFocus)); renderControls(); closeDrawer(); return; }
            const more = t.closest('[data-more]'); if (more) { if (more.dataset.more === 'fleets') { S.fleetLimit += 100; renderFleetTable(); } else { S.ownerLimit += 100; renderOwnerTable(); } return; }
            const srt = t.closest('th[data-sort]');
            if (srt) { const tbl = srt.closest('table').dataset.table; const k = srt.dataset.sort; const cur = tbl === 'fleets' ? S.fleetSort : S.ownerSort; const next = [k, cur[0] === k ? -cur[1] : (k === 'name' || k === 'state' ? 1 : -1)]; if (tbl === 'fleets') { S.fleetSort = next; renderFleetTable(); } else { S.ownerSort = next; renderOwnerTable(); } return; }
            const ev = t.closest('.c4-feed li');
            if (ev && t.closest('#sec-combat')) { const e2 = S.D.combat.feed[+ev.dataset.ev]; if (e2) { focusXY(e2.x, e2.y); sceneCall(s => s.pulseEvent(e2)); } return; }
            const es = t.closest('[data-enter-system]'); if (es) { e.preventDefault(); closeDrawer(); openSystemPanel(es.dataset.enterSystem, false); return; }
            if (t.closest('[data-galaxy]')) { closeSystemPanel(false); return; }
            if (t.closest('[data-sv-close]') || t.id === 'c4StakeScrim') { closeStake(); return; }
            const svg = t.closest('[data-sv-go]');
            if (svg) { const id = svg.dataset.id, kd = svg.dataset.svGo; closeStake(); if (kd === 'owner') openOwner(id); else if (kd === 'body') openBody(id); else { closeDrawer(); openSystemPanel(id, false); } return; }
            const stk = t.closest('[data-stake]'); if (stk) { openStake(stk.dataset.stake); return; }
            const bd = t.closest('[data-body]'); if (bd) { openBody(bd.dataset.body); return; }
            const ast = t.closest('[data-ast]'); if (ast) { openAsteroid(ast.dataset.ast); return; }
            const sys = t.closest('[data-sys]'); if (sys && !t.closest('.c4-feed')) { openSystem(sys.dataset.sys); return; }
            const fx = t.closest('[data-fx]');
            if (fx) { focusXY(+fx.dataset.fx, +fx.dataset.fy, fx.dataset.zoom ? +fx.dataset.zoom : 3); }
            const ow = t.closest('[data-owner]'); if (ow && !t.closest('.c4-drawer .c4-feed')) { openOwner(ow.dataset.owner); return; }
        });
        document.addEventListener('change', e => {
            const l = e.target.closest('[data-layer]');
            if (l) { S.layers[l.dataset.layer] = l.checked; sceneCall(s => s.setLayer(l.dataset.layer, l.checked)); }
            const sc = e.target.closest('[data-dac-scope]'); if (sc) setLensScope(sc.value || null);
            const rp = e.target.closest('[data-res-pick]'); if (rp) setResource(rp.value);
        });
        let qT;
        document.addEventListener('input', e => {
            if (e.target.id === 'c4FleetQ') { clearTimeout(qT); qT = setTimeout(() => { S.fleetQ = e.target.value; S.fleetLimit = 30; renderFleetTable(); }, 150); }
            if (e.target.id === 'c4OwnerQ') { clearTimeout(qT); qT = setTimeout(() => { S.ownerLimit = 50; renderOwnerTable(); }, 150); }
            // Resource picker filter: narrows the select's options in place (the input keeps focus); the current pick stays listed
            if (e.target.id === 'c4ResQ') { S.resQ = e.target.value; const sel = $('#c4ResSel'); if (sel && S.bodies) sel.innerHTML = resourceOptions(resourceIndexNow()); }
        });
        $('#c4Find').addEventListener('keydown', e => { if (e.key === 'Enter') find(e.target.value); });
        document.addEventListener('keydown', e => {
            if (lore?.active) { lore.key(e); return; }
            if (INV && INV.onKey(e)) return;   // the inventory is modal while open: Escape closes it, Tab stays inside
            if (FV && FV.onKey(e)) return;   // the fleet view is modal while open: Escape steps back, Tab stays inside
            if (e.key === 'Escape' && S.stake) { closeStake(); return; }
            if (S.stake) { if (e.key === 'Tab') svTrap(e); return; }   // modal: Tab stays inside the view, the page's single-key shortcuts (D) are off
            if (WAR && WAR.onKey(e)) return;   // the War Room (under the views above): Escape steps back out of it; keys typed in its dossier stay there
            if (e.key === 'Escape' && S.drawer) { closeDrawer(); return; }
            // D toggles the dock, unless the user is typing. Only TEXT entry blocks it: a focused layer checkbox, radio or
            // button does not (v3: D was dead after clicking a layer checkbox)
            const tg = e.target, NOTEXT = /^(checkbox|radio|button|submit|reset|range|color|file|image)$/i;
            const typing = tg && (tg.isContentEditable || tg.tagName === 'TEXTAREA' || tg.tagName === 'SELECT' || (tg.tagName === 'INPUT' && !NOTEXT.test(tg.type || 'text')));
            if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'd' || e.key === 'D')) { e.preventDefault(); setDockCollapsed(!S.dock.collapsed); }
        });
        // chart hover tooltips (SVG columns, bars with data-tip, matrix cells) and the cumulative-share crosshair
        const ct = $('#c4ChartTip');
        document.addEventListener('mousemove', e => {
            const t = e.target;
            const lz = t.closest && t.closest('svg[data-lorenz]');
            if (lz && t.classList.contains('hit')) {
                const pts = JSON.parse(lz.dataset.lorenz), n = +lz.dataset.n, x0 = +lz.dataset.x0, x1 = +lz.dataset.x1;
                const r = lz.getBoundingClientRect(), vb = lz.viewBox.baseVal;
                const vx = (e.clientX - r.left) * vb.width / r.width;
                const i = Math.max(1, Math.min(n, Math.round((vx - x0) / (x1 - x0) * n)));
                const xh = lz.querySelector('.xh'); const px = x0 + (x1 - x0) * i / n; xh.setAttribute('x1', px); xh.setAttribute('x2', px);
                showTip(ct, `Top ${i} owner${i === 1 ? '' : 's'}\n${M.pct(pts[i], 1)} of output`, e); return;
            }
            const tipEl = t.closest && t.closest('[data-tip]');
            if (tipEl) { showTip(ct, tipEl.dataset.tip, e); return; }
            ct.hidden = true;
            document.querySelectorAll('svg[data-lorenz] .xh').forEach(x => { x.setAttribute('x1', -10); x.setAttribute('x2', -10); });
        });
        document.addEventListener('visibilitychange', () => { if (!document.hidden) { renderAge(); load(false); autoUpdate(); } });
    }
    // plain text only: line 1 bold, the rest as lines. textContent, so a fleet name in a tip can never become markup
    function showTip(ct, text, e) {
        ct.textContent = '';
        String(text).split('\n').forEach((line, i) => { if (i) ct.appendChild(document.createElement('br')); const n = document.createElement(i ? 'span' : 'b'); n.textContent = line; ct.appendChild(n); });
        ct.hidden = false;
        const w = ct.offsetWidth, h = ct.offsetHeight;
        ct.style.left = Math.min(window.innerWidth - w - 8, e.clientX + 14) + 'px';
        ct.style.top = (e.clientY + 14 + h > window.innerHeight ? e.clientY - h - 10 : e.clientY + 14) + 'px';
    }
    function applyParams() {
        const p = new URLSearchParams(location.search);
        const res = p.get('res'); if (res && res.length <= 80) S.res = res;   // untrusted: compared and escaped, never markup
        const tab = p.get('tab'); if (['mining', 'resource', 'combat', 'fleets', 'owners', 'analytics'].includes(tab) || (tab === 'dacs' && S.dac.state === 'ok')) setTab(tab);
        const o = p.get('owner'); if (o) openOwner(o);
        const sy = p.get('system'); if (sy) openSystemPanel(sy, false);
        const bo = p.get('body'); if (bo) openBody(bo);
        const sk = p.get('stake'); if (sk && sk.length <= 64) openStake(sk);   // untrusted: matched against the stake list, never markup
    }

    // ================================================================== boot
    wire();
    wireDock();
    pushInsets(true);
    S.dacP = loadDacs();      // never rejects; load(true) waits for it before applying ?tab=dacs
    load(true).then(() => {
        autoUpdate();   // public site: the saved copy is up; check for a chain update or an old copy without a click
        requestAnimationFrame(tick);
        // the scene's system view needs bodies: preload on idle (2 s fallback) instead of waiting for a drawer.
        // loadBodies() is memoised, so a drawer opened meanwhile shares the same single fetch.
        if (S.latest) {
            const idle = window.requestIdleCallback ? fn => window.requestIdleCallback(fn, { timeout: 2000 }) : fn => setTimeout(fn, 2000);
            idle(() => { loadBodies().then(() => { if (S.sysView) renderSystemPanel(); }); });
        }
    });
    loadScene();
    loadSilhouettes();
    setInterval(() => load(false), RELOAD_MS);
    setInterval(autoUpdate, RELOAD_MS);   // public site, a tab left open: the same check as on open, every 5 minutes (P4)
    setInterval(() => { renderAge(); refreshAgo(); }, 15000);
})();
