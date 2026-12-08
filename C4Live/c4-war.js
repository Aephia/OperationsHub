// c4-war.js - the War Room of C4 Live (owner 2026-12-07): a mode of the live map. Over every spot where the
// visitor or a player marked "My enemy" has something, a line of light rises to the real hull of the fleet's flagship
// or to the claim stake, with its figures floating above; a dossier beside it sets one enemy's fire power and economy
// against the visitor's own. Everything shown is read from the same chain snapshot as the rest of the page.
//
// Three parts in this file; the beacons themselves are a layer of the live map's scene (scene-src/war.js):
//   model  pure (no DOM, no clock): what a player has, where, and the two scores. window.C4War.model / module.exports
//   table  which beacons stand on the map and what their tags say; handed to the page's scene (setWar)
//   sound  a music bed and five effects from SFX/war/ (made by Tools/sfx/build_war_sfx.mjs), levelled from
//          SFX/war/report.json, off whenever the page's interface sounds are off, music with its own switch
//
// THE TWO SCORES (decided with the owner; the parts are always shown beside the score)
//   fire power     damage a second on paper: for every fleet that is not destroyed, the damage of one full attack
//                  (the eight damage stats added) divided by the seconds its action points take to refill
//                  (combat.ap / combat.apRegenRate, about 30 s on every fleet read 2026-12-07). Paper, not measured:
//                  misses, counters and range are not in it.
//   economy power  units a second: what the player's active claim stakes produce (stakes[].out[].ps) plus what
//                  their mining fleets are mining right now (fleets[].mine.ups).
(function (root) {
    'use strict';

    // =================================================================================================== model
    const isNum = v => typeof v === 'number' && Number.isFinite(v);
    const num = v => (isNum(v) ? v : 0);
    const DMG_RE = /^combat\.damage[A-Z][A-Za-z]*$/, VAR_RE = /Variance$/;
    const SIZES = ['xx-small', 'x-small', 'small', 'medium', 'large', 'capital', 'commander', 'titan'];
    const SNAP_R = 0.6;   // a fleet within this of a system stands on it (the page's own membership radius)

    const keyCache = new WeakMap();
    function statIndex(latest) {
        const keys = (latest && Array.isArray(latest.statKeys)) ? latest.statKeys : null;
        if (!keys) return { dmg: [], ap: -1, regen: -1 };
        let c = keyCache.get(keys);
        if (!c) {
            c = { dmg: [], ap: keys.indexOf('combat.ap'), regen: keys.indexOf('combat.apRegenRate') };
            keys.forEach((k, i) => { if (typeof k === 'string' && DMG_RE.test(k) && !VAR_RE.test(k)) c.dmg.push(i); });
            keyCache.set(keys, c);
        }
        return c;
    }
    const alive = f => !!f && !!f.s && f.s.kind !== 'destroyed';
    // one fleet: volley = damage of one full attack, recharge = seconds to refill, dps = volley / recharge
    function fleetPower(f, ix) {
        const st = f && Array.isArray(f.st) ? f.st : null;
        if (!st || !alive(f)) return { volley: 0, recharge: 0, dps: 0, staying: alive(f) ? num(f.hpMax) + num(f.spMax) : 0 };
        let volley = 0; for (const i of ix.dmg) volley += Math.max(0, num(st[i]));
        const ap = num(st[ix.ap]), regen = num(st[ix.regen]);
        const recharge = ap > 0 && regen > 0 ? ap / regen : 0;
        return { volley, recharge, dps: recharge > 0 ? volley / recharge : 0, staying: num(f.hpMax) + num(f.spMax) };
    }
    // nearest system within SNAP_R, from a one-unit grid
    function snapper(systems) {
        const grid = new Map(), cell = (x, y) => Math.floor(x) + ':' + Math.floor(y);
        for (const s of systems) { if (!s || !isNum(s.x) || !isNum(s.y)) continue; const k = cell(s.x, s.y); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(s); }
        return (x, y) => {
            if (!isNum(x) || !isNum(y)) return null;
            let best = null, bd = SNAP_R * SNAP_R;
            for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
                const l = grid.get(cell(x + i, y + j)); if (!l) continue;
                for (const s of l) { const d = (s.x - x) ** 2 + (s.y - y) ** 2; if (d < bd) { bd = d; best = s; } }
            }
            return best;
        };
    }
    const prepCache = new WeakMap();
    function prep(latest) {
        let p = prepCache.get(latest);
        if (p) return p;
        const systems = (latest.systems || []).filter(s => s && isNum(s.x) && isNum(s.y));
        const byA = new Map(systems.map(s => [s.a, s]));
        const find = snapper(systems);
        const where = f => {   // the system a fleet stands on, or null (in flight / open space)
            if (f.s && f.s.kind === 'docked' && byA.has(f.s.system)) return byA.get(f.s.system);
            return find(f.x, f.y);
        };
        p = { systems, byA, where, ix: statIndex(latest), owners: new Map((latest.owners || []).filter(o => o && o.p).map(o => [o.p, o])) };
        prepCache.set(latest, p);
        return p;
    }
    // everything one side holds. profiles = a Set (the visitor may be several players; an enemy is one)
    function dossier(latest, profiles) {
        const set = profiles instanceof Set ? profiles : new Set(profiles || []);
        if (!latest || !set.size) return null;
        const P = prep(latest);
        const d = { profiles: [...set], fleets: 0, destroyed: 0, ships: 0, fire: 0, volley: 0, staying: 0, bySize: {}, top: [], flying: [],
            stakes: 0, stakesIdle: 0, tiers: {}, stakeUps: 0, shipUps: 0, econ: 0, atlas: 0, atlasKnown: false, systems: [], heaviest: null, combatLvl: null, lastCombat: null };
        const sys = new Map();
        const at = s => { let r = sys.get(s.a); if (!r) sys.set(s.a, r = { a: s.a, n: s.n || 'System', x: s.x, y: s.y, fleets: 0, ships: 0, fire: 0, stakes: 0, tier: 0, ups: 0 }); return r; };
        for (const f of latest.fleets || []) {
            if (!f || f.npc || !set.has(f.o)) continue;
            if (!alive(f)) { d.destroyed++; continue; }
            const pw = fleetPower(f, P.ix), s = where(P, f), ups = f.mine && isNum(f.mine.ups) ? Math.max(0, f.mine.ups) : 0;
            d.fleets++; d.ships += num(f.ships); d.fire += pw.dps; d.volley += pw.volley; d.staying += pw.staying; d.shipUps += ups;
            for (const k of Object.keys(f.size || {})) if (SIZES.includes(k)) d.bySize[k] = (d.bySize[k] || 0) + num(f.size[k]);
            const row = { a: f.a, n: typeof f.n === 'string' ? f.n : '', flag: typeof f.flag === 'string' ? f.flag : '', ships: num(f.ships), dps: pw.dps, volley: pw.volley, staying: pw.staying,
                state: f.s.kind, sys: s ? s.a : null, sysName: s ? (s.n || 'System') : null, x: s ? s.x : num(f.x), y: s ? s.y : num(f.y) };
            d.top.push(row);
            if (s) { const r = at(s); r.fleets++; r.ships += row.ships; r.fire += pw.dps; r.ups += ups; }
            else d.flying.push(row);
        }
        for (const k of latest.stakes || []) {
            if (!k || !set.has(k.o)) continue;
            d.stakes++;
            const tier = isNum(k.tier) && k.tier >= 1 && k.tier <= 9 ? Math.floor(k.tier) : 0;
            if (tier) d.tiers[tier] = (d.tiers[tier] || 0) + 1;
            let ups = 0;
            if (k.st === 'active') for (const o of k.out || []) ups += Math.max(0, num(o && o.ps)); else d.stakesIdle++;
            d.stakeUps += ups;
            const s = P.byA.get(k.sys);
            if (s) { const r = at(s); r.stakes++; r.tier = Math.max(r.tier, tier); r.ups += ups; }
        }
        for (const p of set) {
            const o = P.owners.get(p); if (!o) continue;
            if (isNum(o.atlas)) { d.atlas += o.atlas; d.atlasKnown = true; }
            const lvl = o.xp && o.xp.combat && isNum(o.xp.combat.lvl) ? o.xp.combat.lvl : null;
            if (lvl != null && (d.combatLvl == null || lvl > d.combatLvl)) d.combatLvl = lvl;
            if (isNum(o.lastCombat) && (d.lastCombat == null || o.lastCombat > d.lastCombat)) d.lastCombat = o.lastCombat;
        }
        d.econ = d.stakeUps + d.shipUps;
        // ties broken by address so the order never depends on the read's row order
        d.top.sort((a, b) => b.dps - a.dps || b.staying - a.staying || (a.a < b.a ? -1 : a.a > b.a ? 1 : 0));
        d.systems = [...sys.values()].sort((a, b) => b.fire - a.fire || b.ups - a.ups || (a.a < b.a ? -1 : 1));
        d.rich = d.systems.filter(s => s.ups > 0).sort((a, b) => b.ups - a.ups || (a.a < b.a ? -1 : 1));
        d.heaviest = d.systems.find(s => s.fire > 0) || d.rich[0] || d.systems[0] || (d.flying[0] ? { a: null, n: 'In flight', x: d.flying[0].x, y: d.flying[0].y } : null);
        return d;
    }
    function where(P, f) { return P.where(f); }
    // the read's own rows of one side, by place: systems = Map(system address -> { s, fleets[], stakes[] }), flying =
    // living fleets that stand on no system. Destroyed and NPC fleets are left out, as in dossier().
    function holdings(latest, profiles) {
        const set = profiles instanceof Set ? profiles : new Set(profiles || []), out = { systems: new Map(), flying: [] };
        if (!latest || !set.size) return out;
        const P = prep(latest), at = s => { let r = out.systems.get(s.a); if (!r) out.systems.set(s.a, r = { s, fleets: [], stakes: [] }); return r; };
        for (const f of latest.fleets || []) { if (!f || f.npc || !set.has(f.o) || !alive(f)) continue; const s = P.where(f); if (s) at(s).fleets.push(f); else out.flying.push(f); }
        for (const k of latest.stakes || []) { if (!k || !set.has(k.o)) continue; const s = P.byA.get(k.sys); if (s) at(s).stakes.push(k); }
        return out;
    }
    // every player by fire power, strongest first (the picker of the empty War Room)
    function ranking(latest, exclude) {
        if (!latest) return [];
        const P = prep(latest), by = new Map();
        for (const f of latest.fleets || []) {
            if (!f || f.npc || !f.o || (exclude && exclude.has(f.o)) || !alive(f)) continue;
            let r = by.get(f.o); if (!r) by.set(f.o, r = { p: f.o, fire: 0, fleets: 0, ships: 0 });
            r.fire += fleetPower(f, P.ix).dps; r.fleets++; r.ships += num(f.ships);
        }
        return [...by.values()].sort((a, b) => b.fire - a.fire || b.ships - a.ships || (a.p < b.p ? -1 : 1));
    }
    // the pieces on the table: one per side and system, plus one per fleet in flight. side = 'me' | 'foe'
    function pieces(latest, mine, foes) {
        const out = [];
        const add = (side, owner, d) => {
            if (!d) return;
            for (const s of d.systems) out.push({ side, owner, kind: 'sys', a: s.a, n: s.n, x: s.x, y: s.y, fleets: s.fleets, ships: s.ships, fire: s.fire, stakes: s.stakes, tier: s.tier, ups: s.ups });
            for (const f of d.flying) out.push({ side, owner, kind: 'fly', a: f.a, n: f.n || 'Fleet', x: f.x, y: f.y, fleets: 1, ships: f.ships, fire: f.dps, stakes: 0, tier: 0, ups: 0 });
        };
        const m = mine instanceof Set ? mine : new Set(mine || []);
        if (m.size) add('me', null, dossier(latest, m));
        for (const p of foes || []) if (!m.has(p)) add('foe', p, dossier(latest, new Set([p])));
        return out;
    }
    // convex hull of points [[x,y]...] (monotone chain); fewer than 3 distinct points give back what there is
    function hull(pts) {
        const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        if (p.length < 3) return p;
        const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
        const lo = [], up = [];
        for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
        for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
        lo.pop(); up.pop();
        return lo.concat(up);
    }
    // the tiles of the board: one per region, coloured by the faction that holds most of its systems
    function regions(latest) {
        const by = new Map();
        for (const s of (latest && latest.systems) || []) {
            if (!s || !isNum(s.x) || !isNum(s.y) || s.r == null) continue;
            let r = by.get(s.r); if (!r) by.set(s.r, r = { r: s.r, pts: [], f: {} });
            r.pts.push([s.x, s.y]); const f = typeof s.f === 'string' ? s.f : 'unaligned'; r.f[f] = (r.f[f] || 0) + 1;
        }
        return [...by.values()].map(r => ({ r: r.r, hull: hull(r.pts), n: r.pts.length, f: Object.entries(r.f).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0] }));
    }
    // 1234 -> "1.2k"; small numbers keep one or two decimals so "0.4 a second" is not shown as 0
    function compact(v) {
        if (!isNum(v)) return '-';
        const a = Math.abs(v);
        if (a >= 1e9) return (v / 1e9).toFixed(a >= 1e10 ? 0 : 1) + 'B';
        if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
        if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'k';
        if (a >= 100 || a === 0) return String(Math.round(v));
        return a >= 10 ? v.toFixed(1) : v.toFixed(2);
    }
    const model = { statIndex, fleetPower, snapper, dossier, holdings, ranking, pieces, hull, regions, compact, SNAP_R, SIZES };

    if (typeof module !== 'undefined' && module.exports) { module.exports = model; return; }
    if (typeof document === 'undefined') return;

    // =================================================================================================== sound
    const SFX_BASE = (() => { const s = document.currentScript; try { return new URL('../SFX/war/', s ? s.src : location.href).href; } catch (e) { return '../SFX/war/'; } })();
    const ASSET_BASE = (() => { const s = document.currentScript; try { return new URL('./', s ? s.src : location.href).href; } catch (e) { return ''; } })();
    const SOUNDS = ['bed', 'open', 'close', 'place', 'select', 'sweep'];
    // what each file should be heard at (linear, against full scale): the bed by its average level, an effect by its
    // loudest tenth of a second. Subtle by rule: the bed sits about 30 dB under full scale, the effects a little above it.
    const TARGET = { bed: 0.03, open: 0.05, close: 0.045, place: 0.05, select: 0.045, sweep: 0.035 };
    const MAX_GAIN = 4, FX_LOWPASS_HZ = 3200, BED_XFADE_S = 3, MUSIC_KEY = 'aephia-war-music';
    const A = { ctx: null, bufs: {}, report: null, loading: null, bedGain: null, fxBus: null, bedTimer: 0, bedOn: false, bedLive: new Set(), bedTok: 0, bedStarts: 0, last: {}, played: [], musicOff: false };
    try { A.musicOff = localStorage.getItem(MUSIC_KEY) === 'off'; } catch (e) { /* not remembered */ }
    const soundsOff = () => !!(window.UiSfx && window.UiSfx.isOff && window.UiSfx.isOff());
    function gainOf(name) {
        const r = A.report && A.report[name]; if (!r) return 0;
        const heard = name === 'bed' ? r.rms : r.loud;
        return isNum(heard) && heard > 0.001 ? Math.min(MAX_GAIN, TARGET[name] / heard) : 0;   // an unmeasured or dead file stays silent
    }
    function audioLoad() {
        if (A.loading) return A.loading;
        const get = (f, as) => fetch(SFX_BASE + f).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r[as](); });
        A.loading = get('report.json', 'json').then(rep => { A.report = rep && typeof rep === 'object' ? rep : {}; })
            .then(() => Promise.all(SOUNDS.map(n => get(n + '.mp3', 'arrayBuffer').then(b => A.ctx.decodeAudioData(b)).then(buf => { A.bufs[n] = buf; }).catch(() => {}))))
            .catch(() => { A.report = A.report || {}; });
        return A.loading;
    }
    // only ever called from a click (opening the room), which is what lets a browser start audio
    function audioWake() {
        if (soundsOff()) return false;
        const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return false;
        if (!A.ctx) {
            A.ctx = new AC();
            A.fxBus = A.ctx.createBiquadFilter(); A.fxBus.type = 'lowpass'; A.fxBus.frequency.value = FX_LOWPASS_HZ; A.fxBus.connect(A.ctx.destination);
            A.bedGain = A.ctx.createGain(); A.bedGain.gain.value = 0; A.bedGain.connect(A.ctx.destination);
        }
        if (A.ctx.state === 'suspended') A.ctx.resume().catch(() => {});
        audioLoad();
        return true;
    }
    function fx(name, opt) {
        if (soundsOff() || !A.ctx || !A.bufs[name]) return;
        const now = performance.now(), gap = (opt && opt.gap) || 140;
        if (now - (A.last[name] || -1e9) < gap) return;
        A.last[name] = now;
        const g = gainOf(name) * ((opt && opt.vol) || 1); if (!(g > 0)) return;
        const src = A.ctx.createBufferSource(), gain = A.ctx.createGain();
        src.buffer = A.bufs[name]; if (opt && opt.rate) src.playbackRate.value = opt.rate;
        gain.gain.value = g; src.connect(gain); gain.connect(A.fxBus); src.start();
        A.played.push(name); if (A.played.length > 100) A.played.shift();
    }
    // the bed loops by overlapping itself: each pass fades in and out over BED_XFADE_S, so there is no seam and no click
    // end every bed pass that is playing: each fades over `fade` seconds and is then stopped (review 2026-12-07: turning
    // the bed off used to leave its 30 s pass running, so off-then-on or close-then-open played two beds at once)
    function bedStop(fade) {
        clearTimeout(A.bedTimer); A.bedTimer = 0;
        if (!A.ctx) return;
        const t = A.ctx.currentTime;
        for (const p of A.bedLive) {
            try { p.g.gain.cancelScheduledValues(t); p.g.gain.setValueAtTime(p.g.gain.value, t); p.g.gain.linearRampToValueAtTime(0, t + fade); p.src.stop(t + fade + 0.02); } catch (e) { /* already ended */ }
        }
        A.bedLive.clear();
    }
    function bedPass() {
        A.bedTimer = 0;
        if (!A.bedOn || !A.ctx || !A.bufs.bed) return;
        // a suspended context's clock stands still: a pass scheduled now would pile up with the next ones and all start
        // together on resume. Wait instead (the tab coming back calls bedPass itself).
        if (A.ctx.state !== 'running') { A.bedTimer = setTimeout(bedPass, 500); return; }
        const buf = A.bufs.bed, t = A.ctx.currentTime, x = Math.min(BED_XFADE_S, buf.duration / 4);
        const src = A.ctx.createBufferSource(), g = A.ctx.createGain(), pass = { src, g };
        src.buffer = buf; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + x);
        g.gain.setValueAtTime(1, t + buf.duration - x); g.gain.linearRampToValueAtTime(0, t + buf.duration);
        src.connect(g); g.connect(A.bedGain); src.start(t); src.stop(t + buf.duration + 0.05);
        A.bedLive.add(pass); src.onended = () => { A.bedLive.delete(pass); };
        A.bedStarts++;
        A.bedTimer = setTimeout(bedPass, Math.max(1000, (buf.duration - x) * 1000));
    }
    function bedSet(on) {
        const want = !!on && !A.musicOff && !soundsOff();
        if (!A.ctx) return;
        const ramp = (to, secs) => { const t = A.ctx.currentTime, g = A.bedGain.gain; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(to, t + secs); };
        if (want && !A.bedOn) {
            A.bedOn = true; const tok = ++A.bedTok;
            // the level is known only once report.json and the file have arrived: fade in from there, over three seconds
            (A.loading || Promise.resolve()).then(() => { if (!A.bedOn || tok !== A.bedTok) return; bedStop(0.3); ramp(gainOf('bed'), 3); bedPass(); });
        } else if (!want && A.bedOn) {
            A.bedOn = false; A.bedTok++;
            ramp(0, 0.9); bedStop(0.9);
        }
    }
    // the tab going away pauses the audio clock: stop the bed outright, and start one fresh pass when the tab is back
    function audioHidden(hidden) {
        if (!A.ctx) return;
        if (hidden) { bedStop(0); A.ctx.suspend().catch(() => {}); }
        else if (!soundsOff()) A.ctx.resume().then(() => { if (A.bedOn && !A.bedTimer && !A.bedLive.size) bedPass(); }).catch(() => {});
    }

    // =================================================================================================== table
    // The beacons are drawn by the live map's own scene (scene-src/war.js, reached through ctx.scene.setWar). This part
    // decides WHAT stands on the map: one beacon per thing, each with the HTML of the
    // tag that floats over it. Two depths: the whole table (one ship and one claim-stake beacon per side and system,
    // a beacon per fleet in flight) and an opened system (a beacon per fleet and per claim stake, set round it).
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const MODEL_BASE = ASSET_BASE + '../Images/ships/models/', IMAGE_BASE = ASSET_BASE + '../Images/ships/', TILE_BASE = ASSET_BASE + '../Images/stake/';
    const SIZE_K = { 'xx-small': 0, 'x-small': 0.12, small: 0.25, medium: 0.42, large: 0.58, capital: 0.72, commander: 0.86, titan: 1 };
    const FLY_MS = 1400, RING_R = 3.6;   // RING_R: map units between the beacons of an opened system, and between its rings
    const V = { el: null, host: null, sc: null, scWait: null, ctx: null, open: false, sel: null, zoom: null, pick: null, hover: null, items: new Map(), me: null, foe: null,
        msg: '', latestRef: null, adding: false, q: '', lastFocus: null, t0: 0, lastMuteCheck: 0, muteTimer: 0, still: false, hulls: null, hullsAsked: false, fresh: 0 };

    function cssColor(name, fallback) { const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback; }
    const readColors = () => ({ mud: cssColor('--mud', '#ff5b6e'), oni: cssColor('--oni', '#4fd8ff'), ustur: cssColor('--ust', '#ffcc33'), unaligned: '#7d8aa8', me: cssColor('--me', '#ff5cf0'), foe: cssColor('--foe', '#b388ff') });
    // which hulls have a model: Images/ships/models/manifest.json, keyed by ship name ("Pearce X4")
    function hullsLoad() {
        if (V.hullsAsked) return V.hullsAsked;
        V.hullsAsked = fetch(MODEL_BASE + 'manifest.json', { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .then(m => { const out = []; for (const k of Object.keys(m || {})) { const f = m[k] && m[k].file; if (typeof f === 'string' && /^[a-z0-9-]+\.glb$/.test(f)) out.push([k, f]); } V.hulls = out.sort((a, b) => b[0].length - a[0].length); })
            .catch(() => { V.hulls = []; });
        const arts = fetch(IMAGE_BASE + 'manifest.json', { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .then(m => { const out = []; for (const k of Object.keys(m || {})) { const f = m[k] && (m[k].store || m[k].hero); if (typeof f === 'string' && /^[A-Za-z0-9_-]+\.webp$/.test(f)) out.push([k, f]); } V.arts = out.sort((a, b) => b[0].length - a[0].length); })
            .catch(() => { V.arts = []; });
        V.hullsAsked = Promise.all([V.hullsAsked, arts]);
        return V.hullsAsked;
    }
    // "Fimbul Mamba EX Default Config" -> the model of "Fimbul Mamba EX" (the longest ship name the config starts with)
    function hullOf(config) { if (!V.hulls || typeof config !== 'string') return null; for (const [k, f] of V.hulls) if (config === k || config.startsWith(k + ' ')) return f; return null; }
    // the picture of a ship (Images/ships/manifest.json, the same art the fleet view uses), by the same name rule
    function artOf(config) { if (!V.arts || typeof config !== 'string') return null; for (const [k, f] of V.arts) if (config === k || config.startsWith(k + ' ')) return f; return null; }
    // a fleet is shown as its flagship: the hull in 3D, or, when that ship has no model, its picture in a box (owner
    // 2026-12-07). Only a flagship with neither falls back to another hull of the fleet, then to the wire marker.
    function fleetLook(f) {
        const m = hullOf(f.flag); if (m) return { model: m };
        const a = artOf(f.flag); if (a) return { image: a };
        const o = fleetModel(f); return o ? { model: o } : {};
    }
    function fleetModel(f) {
        const m = hullOf(f.flag); if (m) return m;
        const t = f.types && typeof f.types === 'object' ? Object.entries(f.types).sort((a, b) => num(b[1]) - num(a[1]) || (a[0] < b[0] ? -1 : 1)) : [];
        for (const [n] of t) { const x = hullOf(n); if (x) return x; }
        return null;
    }
    const shipName = c => String(c || '').replace(/ Default Config$/, '').replace(/ Config$/, '');
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const nameOf = p => (V.ctx && V.ctx.name ? V.ctx.name(p) : String(p).slice(0, 4) + '…' + String(p).slice(-5));
    const sysNameOf = a => { const s = V.ctx && prep(V.ctx.latest).byA.get(a); return s ? (s.n || 'System') : null; };
    function stateText(f) {
        const s = f.s || {}, k = s.kind;
        if (k === 'mining') return 'Mining' + (Array.isArray(s.resources) && s.resources.length ? ' ' + s.resources.slice(0, 2).join(', ') : '');
        if (k === 'docked') return 'Docked' + (sysNameOf(s.system) ? ' at ' + sysNameOf(s.system) : '');
        if (k === 'warp' || k === 'subwarp') { const P = prep(V.ctx.latest), to = Array.isArray(s.to) && isNum(s.to[0]) && isNum(s.to[1]) ? P.where({ x: s.to[0], y: s.to[1], s: {} }) : null, at = P.where(f); return to && at === to ? 'Arriving at ' + (to.n || 'a system') : (k === 'warp' ? 'In warp' : 'Under way') + (to ? ' to ' + (to.n || 'a system') : ''); }
        if (k === 'idle') return 'Holding position';
        if (k === 'claimStakeTransfer') return 'Loading at a claim stake';
        return typeof k === 'string' ? k : 'State not read';
    }
    const stakeTile = k => { const kinds = new Set((k.bl || []).map(b => b && b.k)); return kinds.has('processor') || kinds.has('processing_hub') ? 'processing_hub.webp' : kinds.has('farm') || kinds.has('farm_hub') || kinds.has('cultivation_hub') ? 'farm_hub.webp' : kinds.has('extractor') || kinds.has('extraction_hub') ? 'extraction_hub.webp' : 'central_hub.webp'; };
    const stakeUps = k => { let u = 0; if (k.st === 'active') for (const o of k.out || []) u += Math.max(0, num(o && o.ps)); return u; };
    // what this player has put into governance at one system: their contribution to the module and their voting power
    function govShare(latest, p, sys) {
        const g = latest && latest.gov, out = { units: 0, lp: 0, refunded: 0, power: 0, crew: 0 };
        if (!g || typeof g !== 'object') return out;
        for (const c of Array.isArray(g.contributors) ? g.contributors : []) if (c && c.p === p && c.sys === sys) { out.units += num(c.units); out.lp += num(c.lp); out.refunded += num(c.refunded); }
        for (const v of g.voters && Array.isArray(g.voters.top) ? g.voters.top : []) if (v && v.p === p && v.sys === sys) { out.power += num(v.power); out.crew += num(v.crew); }
        return out;
    }
    const govOf = a => (root.C4Model && root.C4Model.governanceForSystem ? root.C4Model.governanceForSystem(V.ctx.latest, a) : null);
    const stat = (l, v) => `<span class="t-k"><i>${esc(l)}</i>${esc(v)}</span>`;
    function fleetTag(f, pw, big) {
        const hp = isNum(f.hp) ? f.hp : num(f.hpMax), sp = isNum(f.sp) ? f.sp : num(f.spMax);
        return `<span class="t-n">${esc(f.n || 'Fleet')}</span><span class="t-s">${esc(shipName(f.flag) || 'Fleet')} · ${plural(num(f.ships), 'ship')}</span>` +
            `<span class="t-r">${stat('Fire', pw.dps > 0 ? compact(pw.dps) + '/s' : 'unarmed')}${stat('Hull', compact(hp))}${stat('Shield', compact(sp))}</span>` + (big ? `<span class="t-s t-st">${esc(stateText(f))}</span>` : '');
    }
    function stakeTag(k, p) {
        const g = govOf(k.sys), sh = govShare(V.ctx.latest, p, k.sys), ups = stakeUps(k);
        const gov = g ? `<span class="t-s t-gov">Governance module ${esc(g.module.text)}${sh.units > 0 ? ` · their part ${esc(compact(sh.units))} units` : ''}${sh.power > 0 ? ` · ${esc(compact(sh.power))} voting power` : ''}</span>` : '';
        return `<span class="t-n">Claim stake T${isNum(k.tier) ? k.tier : '?'}</span><span class="t-s">${k.st === 'active' ? '' : esc(String(k.st || 'state not read')) + ' · '}${plural(num(k.b), 'building')} · crew ${num(k.cs || k.crew)}</span>` +
            `<span class="t-r">${stat('Output', compact(ups) + '/s')}${k.pw ? stat('Power', compact(num(k.pw.use)) + ' / ' + compact(num(k.pw.gen))) : ''}</span>${gov}`;
    }
    // where the HEADS of an opened system's beacons stand: rings round it, strongest first on the inner ring, RING_R
    // apart. The foot of each line stays on the asset's own position (owner 2026-12-07), so the lines lean outwards.
    function ringSpots(n) {
        if (n <= 1) return [[0, 0]];
        const out = []; let left = n, ring = 0;
        while (left > 0) { const r = RING_R + ring * RING_R, cap = Math.max(4, Math.floor(6.2832 * r / RING_R)), m = Math.min(cap, left); for (let i = 0; i < m; i++) { const a = -Math.PI / 2 + (i + (ring % 2) * 0.5) * 6.2832 / m; out.push([Math.cos(a) * r, Math.sin(a) * r]); } left -= m; ring++; }
        return out;
    }
    function buildBeacons() {
        const ctx = V.ctx, latest = ctx.latest, mine = ctx.mine || new Set(), P = prep(latest), list = [];
        const foes = [...(ctx.foes || [])].filter(p => !mine.has(p));
        V.items = new Map();
        const sides = []; if (mine.size) sides.push({ side: 'me', owner: '', set: mine }); for (const p of foes) sides.push({ side: 'foe', owner: p, set: new Set([p]) });
        let maxFire = 0; const held = sides.map(s => Object.assign({ h: holdings(latest, s.set) }, s));
        for (const s of held) for (const r of s.h.systems.values()) { let f = 0; for (const x of r.fleets) f += fleetPower(x, P.ix).dps; r.fire = f; maxFire = Math.max(maxFire, f); }
        const norm = v => (maxFire > 0 && v > 0 ? clamp(Math.log(1 + v) / Math.log(1 + maxFire), 0.05, 1) : 0);
        const slots = new Map();   // beacons that share a spot on the whole table stand side by side
        let zs = null, clear = 0;
        if (V.zoom) { const zh = held.find(s => s.side === V.zoom.side && s.owner === V.zoom.owner), r = zh && zh.h.systems.get(V.zoom.a); if (r) { zs = r.s; clear = ringSpots(r.fleets.length + r.stakes.length).reduce((m, q) => Math.max(m, Math.hypot(q[0], q[1])), 0) + RING_R; } }
        const aside = (x, y) => !!zs && Math.hypot(x - zs.x, y - zs.y) < clear;
        const add = (b, item) => { list.push(b); V.items.set(b.key, item); };
        for (const s of held) {
            const dim = !!zs || (s.side === 'foe' && s.owner !== V.sel), who = s.side === 'me' ? 'Yours' : nameOf(s.owner);
            const z = V.zoom && V.zoom.side === s.side && V.zoom.owner === s.owner ? V.zoom.a : null;
            for (const r of s.h.systems.values()) {
                const fl = r.fleets.map(f => ({ f, pw: fleetPower(f, P.ix) })).sort((a, b) => b.pw.dps - a.pw.dps || b.pw.staying - a.pw.staying || (a.f.a < b.f.a ? -1 : 1));
                const sk = r.stakes.slice().sort((a, b) => num(b.tier) - num(a.tier) || stakeUps(b) - stakeUps(a) || (a.a < b.a ? -1 : 1));
                if (z === r.s.a) {
                    const spots = ringSpots(fl.length + sk.length); let i = 0;
                    for (const { f, pw } of fl) { const q = spots[i++], key = `f|${s.side}|${s.owner}|${f.a}`, docked = f.s && f.s.kind === 'docked'; add({ key, side: s.side, kind: 'ship', x: !docked && isNum(f.x) ? f.x : r.s.x, y: !docked && isNum(f.y) ? f.y : r.s.y, tx: r.s.x + q[0], ty: r.s.y + q[1], ...fleetLook(f), size: SIZE_K[f.flagSize] == null ? 0.3 : SIZE_K[f.flagSize], lift: 0.15 + 0.5 * norm(pw.dps), weight: pw.dps + 1, big: true, tag: fleetTag(f, pw, true), label: `${f.n || 'Fleet'}, ${who}` }, { type: 'fleet', side: s.side, owner: s.owner, sys: r.s, f, pw }); }
                    for (const k of sk) { const q = spots[i++], key = `k|${s.side}|${s.owner}|${k.a}`; add({ key, side: s.side, kind: 'stake', x: r.s.x, y: r.s.y, tx: r.s.x + q[0], ty: r.s.y + q[1], tile: stakeTile(k), size: clamp(num(k.tier) / 5, 0, 1), lift: 0, weight: stakeUps(k), big: true, tag: stakeTag(k, k.o), label: `Claim stake tier ${k.tier}, ${who}` }, { type: 'stake', side: s.side, owner: s.owner, sys: r.s, k }); }
                    continue;
                }
                if (aside(r.s.x, r.s.y)) continue;
                const base = { side: s.side, dim, x: r.s.x, y: r.s.y }, here = slots.get(r.s.a) || []; slots.set(r.s.a, here);
                if (fl.length) {
                    const lead = fl[0].f, ships = fl.reduce((n, x) => n + num(x.f.ships), 0), stay = fl.reduce((n, x) => n + x.pw.staying, 0), key = `g|${s.side}|${s.owner}|${r.s.a}|ship`;
                    const b = Object.assign({ key, kind: 'ship', ...fleetLook(lead), size: SIZE_K[lead.flagSize] == null ? 0.3 : SIZE_K[lead.flagSize], lift: norm(r.fire), weight: r.fire + 1,
                        tag: `<span class="t-n">${esc(r.s.n || 'System')}</span><span class="t-s">${s.side === 'foe' && s.owner !== V.sel ? esc(who) + ' · ' : ''}${plural(fl.length, 'fleet')} · ${plural(ships, 'ship')}</span><span class="t-r">${stat('Fire', r.fire > 0 ? compact(r.fire) + '/s' : 'unarmed')}${stat('Hull + shield', compact(stay))}</span>`,
                        label: `${r.s.n || 'System'}: ${plural(fl.length, 'fleet')}, ${who}` }, base);
                    add(b, { type: 'group', side: s.side, owner: s.owner, sys: r.s }); here.push(b);
                }
                if (sk.length) {
                    const ups = sk.reduce((n, k) => n + stakeUps(k), 0), tier = sk.reduce((n, k) => Math.max(n, num(k.tier)), 0), key = `g|${s.side}|${s.owner}|${r.s.a}|stake`, g = govOf(r.s.a);
                    const b = Object.assign({ key, kind: 'stake', tile: stakeTile(sk[0]), size: clamp(tier / 5, 0, 1), lift: 0, weight: ups,
                        tag: `<span class="t-n">${fl.length ? '' : esc(r.s.n || 'System') + ' · '}${plural(sk.length, 'claim stake')}</span><span class="t-s">${s.side === 'foe' && s.owner !== V.sel ? esc(who) + ' · ' : ''}highest tier ${tier || '?'}${g && g.module.state !== 'none' ? ' · gov. module ' + esc(g.module.state) : ''}</span><span class="t-r">${stat('Output', compact(ups) + '/s')}</span>`,
                        label: `${r.s.n || 'System'}: ${plural(sk.length, 'claim stake')}, ${who}` }, base);
                    add(b, { type: 'group', side: s.side, owner: s.owner, sys: r.s }); here.push(b);
                }
            }
            for (const f of s.h.flying) {
                if (aside(num(f.x), num(f.y))) continue;
                const pw = fleetPower(f, P.ix), key = `f|${s.side}|${s.owner}|${f.a}`;
                add({ key, side: s.side, dim, kind: 'ship', x: num(f.x), y: num(f.y), ...fleetLook(f), size: SIZE_K[f.flagSize] == null ? 0.3 : SIZE_K[f.flagSize], lift: 0.1 + 0.6 * norm(pw.dps), weight: pw.dps + 0.5, tag: fleetTag(f, pw, false), label: `${f.n || 'Fleet'} in flight, ${who}` }, { type: 'fleet', side: s.side, owner: s.owner, sys: null, f, pw });
            }
        }
        for (const here of slots.values()) if (here.length > 1) here.forEach((b, j) => { b.ox = (j - (here.length - 1) / 2) * 4.2; });
        return list;
    }

    // =================================================================================================== dossier
    const SIZE_LABEL = { 'xx-small': 'XXS', 'x-small': 'XS', small: 'S', medium: 'M', large: 'L', capital: 'Cap', commander: 'Cmd', titan: 'Titan' };
    function versus(label, title, mine, theirs, unit) {
        const max = Math.max(num(mine), num(theirs), 1e-9), w = v => (v == null ? 0 : Math.max(v > 0 ? 3 : 0, Math.round(100 * v / max)));
        const verdict = mine == null ? '' : theirs > mine * 1.1 ? '<i class="war-v war-v-bad">they lead</i>' : mine > theirs * 1.1 ? '<i class="war-v war-v-good">you lead</i>' : '<i class="war-v">level</i>';
        return `<div class="war-vs" title="${esc(title)}"><div class="war-vs-h"><span>${esc(label)}</span>${verdict}</div>
            <div class="war-bar war-bar-foe"><i style="width:${w(theirs)}%"></i><b>${esc(compact(theirs))}${unit ? ' <small>' + esc(unit) + '</small>' : ''}</b></div>
            <div class="war-bar war-bar-me"><i style="width:${w(mine)}%"></i><b>${mine == null ? '<small>mark your own player to compare</small>' : esc(compact(mine)) + (unit ? ' <small>' + esc(unit) + '</small>' : '')}</b></div></div>`;
    }
    function pickerHtml(part) {
        const latest = V.ctx.latest, mine = V.ctx.mine || new Set(), foes = V.ctx.foes || new Set();
        const q = V.q.trim().toLowerCase();
        let rows = ranking(latest, new Set([...mine, ...foes]));
        if (q) rows = rows.filter(r => nameOf(r.p).toLowerCase().includes(q) || r.p.toLowerCase().startsWith(q));
        const head = q ? 'Players matching' : 'Strongest players by fire power';
        const list = rows.slice(0, 8).map(r => `<li><span class="war-pn">${esc(nameOf(r.p))}</span><span class="war-pm">${esc(compact(r.fire))}/s · ${r.fleets} fleet${r.fleets === 1 ? '' : 's'}</span><button type="button" class="war-btn" data-war-mark="${esc(r.p)}">My enemy</button></li>`).join('');
        if (part) return { head, list: list || '<li class="war-none">No player matches.</li>' };
        return `<div class="war-pick">${V.msg ? `<p class="war-msg" role="alert">${esc(V.msg)}</p>` : ''}<label><span class="war-pick-h">${head}</span><input type="search" class="war-q" placeholder="find a player by name" value="${esc(V.q)}" autocomplete="off" spellcheck="false"></label><ul>${list || '<li class="war-none">No player matches.</li>'}</ul></div>`;
    }
    const row = (l, v) => `<li><span>${esc(l)}</span><b>${v}</b></li>`;
    const bar = (l, now, max) => { const m = num(max), n = isNum(now) ? now : m, w = m > 0 ? clamp(Math.round(100 * n / m), 0, 100) : 0; return `<li class="war-meter"><span>${esc(l)}</span><b>${esc(compact(n))} <small>of ${esc(compact(m))}</small></b><i><u style="width:${w}%"></u></i></li>`; };
    // the card of the beacon that is picked: everything the read holds about that one fleet or claim stake
    function pickHtml(it) {
        const who = it.side === 'me' ? 'Yours' : nameOf(it.owner);
        if (it.type === 'fleet') {
            const f = it.f, pw = it.pw, types = f.types && typeof f.types === 'object' ? Object.entries(f.types).sort((a, b) => num(b[1]) - num(a[1]) || (a[0] < b[0] ? -1 : 1)) : [];
            const hold = Array.isArray(f.hold) ? f.hold.filter(h => h && h.n && num(h.q) > 0).slice(0, 4) : [];
            return `<div class="war-pickcard war-${it.side}"><h4>${esc(f.n || 'Fleet')} <small>${esc(who)} · fleet</small></h4><p class="war-pc-s">${esc(stateText(f))}${it.sys ? (stateText(f).includes(it.sys.n || '\u0000') ? '' : ' · ' + esc(it.sys.n || 'System')) : ' · in open space'}</p>
                ${V.ctx.openFleet ? `<span class="war-acts"><button type="button" class="war-btn" data-war-view-fleet="${esc(f.a)}" title="Open this fleet in the fleet view: every ship, the full stat sheet, cargo">Fleet details</button></span>` : ''}
                <ul class="war-kv">${row('Flagship', esc(shipName(f.flag) || '-'))}${row('Fire power', pw.dps > 0 ? `${esc(compact(pw.dps))} <small>damage/s</small>` : 'unarmed')}${row('One full volley', `${esc(compact(pw.volley))}${pw.recharge > 0 ? ` <small>every ${esc(pw.recharge.toFixed(0))} s</small>` : ''}`)}
                ${bar('Hull', f.hp, f.hpMax)}${bar('Shield', f.sp, f.spMax)}${isNum(f.ap) ? row('Action points', esc(compact(f.ap))) : ''}${isNum(f.ammo) ? row('Ammunition', esc(compact(f.ammo))) : ''}${isNum(f.fuel) ? row('Fuel', esc(compact(f.fuel))) : ''}
                ${isNum(f.cargoCap) && f.cargoCap > 0 ? bar('Cargo', num(f.cargo), f.cargoCap) : ''}${isNum(f.crew) ? row('Crew', esc(String(f.crew))) : ''}${typeof f.stance === 'string' ? row('Stance', esc(f.stance)) : ''}${f.mine && isNum(f.mine.ups) && f.mine.ups > 0 ? row('Mining', `${esc(compact(f.mine.ups))} <small>units/s</small>`) : ''}</ul>
                ${types.length ? `<h5>${plural(num(f.ships), 'ship')}</h5><ul class="war-kv war-ships">${types.map(([n, c]) => row(shipName(n), '× ' + esc(String(num(c))))).join('')}</ul>` : ''}
                ${hold.length ? `<h5>In the hold</h5><ul class="war-kv">${hold.map(h => row(h.n, esc(compact(num(h.q))))).join('')}</ul>` : ''}</div>`;
        }
        if (it.type === 'stake') {
            const k = it.k, g = govOf(k.sys), sh = govShare(V.ctx.latest, k.o, k.sys), kinds = new Map();
            for (const b of k.bl || []) if (b && b.k) kinds.set(b.k, (kinds.get(b.k) || 0) + Math.max(1, num(b.q)));
            const kl = root.C4Model && root.C4Model.STAKE_KIND_LABEL || {};
            const outs = (k.out || []).filter(o => o && o.r && num(o.ps) > 0).sort((a, b) => b.ps - a.ps).slice(0, 6);
            let gov = V.ctx.latest.gov ? `<h5>Governance at ${esc(it.sys.n || 'this system')}</h5><ul class="war-kv">${row('Module', 'no governance at this system in this read')}</ul>` : '';
            if (g) {
                gov = `<h5>Governance at ${esc(it.sys.n || 'this system')}</h5><ul class="war-kv">${row('Module', esc(g.module.text))}${g.module.parts.map(p => bar(p.name, p.funded, p.need)).join('')}
                    ${row('Their contribution', sh.units > 0 ? `${esc(compact(sh.units))} <small>units · ${esc(compact(sh.lp))} loyalty points</small>` : 'none on record')}${sh.refunded > 0 ? row('Refunded to them', esc(compact(sh.refunded)) + ' <small>units</small>') : ''}
                    ${row('Their voting power here', sh.power > 0 ? `${esc(compact(sh.power))}${sh.crew ? ` <small>from ${esc(String(sh.crew))} crew</small>` : ''}` : 'none allocated')}${g.voting ? row('All voting power here', `${esc(compact(g.voting.power))} <small>${plural(g.voting.voters, 'voter')}</small>`) : ''}${g.feeSrc ? row('Fees', esc(g.feeSrc)) : ''}</ul>`;
            }
            return `<div class="war-pickcard war-${it.side}"><h4>${esc(k.defName || 'Claim stake')} <small>${esc(who)} · ${esc(it.sys.n || 'System')}</small></h4><p class="war-pc-s">${esc(k.st === 'active' ? 'Active' : String(k.st || 'state not read'))} · ${plural(num(k.b), 'building')}</p>
                ${V.ctx.openStake ? `<span class="war-acts"><button type="button" class="war-btn" data-war-view-stake="${esc(k.a)}" title="Open this claim stake in the claim stake view: its buildings laid out, storage, upkeep">Claim stake details</button></span>` : ''}
                <ul class="war-kv">${row('Output', `${esc(compact(stakeUps(k)))} <small>units/s</small>`)}${k.pw ? bar('Power used', num(k.pw.use), num(k.pw.gen)) : ''}${row('Crew', esc(String(num(k.cs || k.crew))))}${k.cap && num(k.cap.total) > 0 ? bar('Storage', num(k.cap.used), k.cap.total) : ''}${isNum(k.fuel) ? row('Fuel', esc(compact(k.fuel))) : ''}${k.rent && isNum(k.rent.bal) ? row('Rent paid ahead', `${esc(compact(k.rent.bal))} <small>ATLAS</small>`) : ''}</ul>
                ${outs.length ? `<h5>Producing</h5><ul class="war-kv">${outs.map(o => row(o.r, `${esc(compact(o.ps))} <small>/s</small>`)).join('')}</ul>` : ''}
                ${kinds.size ? `<h5>Buildings</h5><ul class="war-kv">${[...kinds.entries()].sort((a, b) => b[1] - a[1]).map(([kd, n]) => row(kl[kd] || kd.replace(/_/g, ' '), '× ' + n)).join('')}</ul>` : ''}${gov}</div>`;
        }
        return '';
    }
    // the chosen enemy's council and career points (the page's own model) and what they hold in governance
    function pointsHtml(p) {
        const M = root.C4Model, latest = V.ctx.latest, rec = prep(latest).owners.get(p); let html = '';
        if (M && M.governanceForOwner) { const lines = M.governanceForOwner(latest, p); if (lines.length) html += `<h4>Governance</h4><ul class="war-kv">${lines.map(l => row(l.l, esc(l.n))).join('')}</ul>`; }
        if (M && M.ownerResearchPoints && rec) {
            const rp = M.ownerResearchPoints(rec, latest.research);
            if (rp.read && rp.tracks.length) html += `<h4>Points: level, spent, free</h4><ul class="war-kv war-pts">${rp.tracks.map(t => `<li><span>${esc(t.label)}</span><b>${t.lvl == null ? '-' : t.lvl} <small>lvl</small> · ${t.spent == null ? '-' : t.spent} <small>spent</small> · <em${t.free > 0 ? ' class="has"' : ''}>${t.free == null ? '-' : t.free}</em> <small>free</small>${t.picks ? ` · ${t.picks.length} <small>picks</small>` : ''}</b></li>`).join('')}</ul>`;
        }
        return html;
    }
    function renderPanel() {
        const el = V.el.querySelector('.war-panel-body'); if (!el) return;
        const keep = el.parentNode.scrollTop;
        const foes = [...(V.ctx.foes || [])].filter(p => !(V.ctx.mine && V.ctx.mine.has(p)));
        const me = V.me, d = V.foe, it = V.pick ? V.items.get(V.pick) : null;
        const chips = foes.map(p => `<button type="button" class="war-chip${p === V.sel ? ' on' : ''}" data-war-sel="${esc(p)}">${esc(nameOf(p))}</button>`).join('');
        let html = `<div class="war-foes"><span class="war-lab">Enemies</span>${chips || '<span class="war-none">None marked yet.</span>'}<button type="button" class="war-chip war-add${V.adding || !foes.length ? ' on' : ''}" data-war-add aria-expanded="${V.adding || !foes.length ? 'true' : 'false'}">+ Add</button></div>`;
        if (V.adding || !foes.length) html += pickerHtml();
        if (!foes.length) html += `<p class="war-note">Mark a player as your enemy and every fleet and claim stake of theirs is raised over the map in violet${me ? ', next to yours' : ''}. It is kept in this browser only.</p>`;
        if (it) html += pickHtml(it);
        if (d) {
            const ago = d.lastCombat != null && V.ctx.latest.generatedAt ? Math.max(0, V.ctx.latest.generatedAt - d.lastCombat) : null;
            const agoTxt = ago == null ? 'no combat on record' : ago < 3600 ? 'fought within the hour' : ago < 86400 ? `fought ${Math.round(ago / 3600)} h ago` : `fought ${Math.round(ago / 86400)} d ago`;
            html += `<div class="war-head"><h3>${esc(nameOf(V.sel))}</h3><span class="war-sub">Combat level ${d.combatLvl == null ? '-' : d.combatLvl} · ${esc(agoTxt)}</span>
                <span class="war-acts"><button type="button" class="war-btn" data-war-owner="${esc(V.sel)}">Open player</button><button type="button" class="war-btn war-btn-q" data-war-unmark="${esc(V.sel)}">Not my enemy</button></span></div>`;
            html += `<div class="war-legend"><span><i class="war-sw war-sw-foe"></i>them</span><span><i class="war-sw war-sw-me"></i>you</span></div>`;
            html += versus('Fire power', 'Damage a second on paper: for each fleet that is not destroyed, the damage of one full attack divided by the seconds its action points take to refill. Misses and counters are not in it.', me ? me.fire : null, d.fire, 'damage/s');
            html += versus('Staying power', 'Hull points plus shield points of every fleet that is not destroyed.', me ? me.staying : null, d.staying, 'hull + shield');
            html += versus('Economy power', 'Units a second: what their active claim stakes produce plus what their mining fleets are mining in this read.', me ? me.econ : null, d.econ, 'units/s');
            const tiers = Object.keys(d.tiers).sort().map(t => `T${t} × ${d.tiers[t]}`).join(', ');
            const sizes = SIZES.filter(s => d.bySize[s]).map(s => `<span class="war-size"><b>${d.bySize[s]}</b>${SIZE_LABEL[s]}</span>`).join('');
            html += `<dl class="war-facts">
                <div><dt>Fleets</dt><dd>${d.fleets}${d.destroyed ? ` <small>+ ${d.destroyed} destroyed</small>` : ''}</dd></div>
                <div><dt>Ships</dt><dd>${d.ships}</dd></div>
                <div><dt>One full volley</dt><dd>${esc(compact(d.volley))}</dd></div>
                <div><dt>Claim stakes</dt><dd>${d.stakes}${tiers ? ` <small>${esc(tiers)}</small>` : ''}${d.stakesIdle ? ` <small>${d.stakesIdle} not active</small>` : ''}</dd></div>
                <div><dt>From stakes</dt><dd>${esc(compact(d.stakeUps))} <small>units/s</small></dd></div>
                <div><dt>From mining ships</dt><dd>${esc(compact(d.shipUps))} <small>units/s</small></dd></div>
                <div><dt>ATLAS held</dt><dd>${d.atlasKnown ? esc(compact(d.atlas)) : '-'}</dd></div>
                <div><dt>Systems held</dt><dd>${d.systems.length}${d.flying.length ? ` <small>+ ${d.flying.length} in flight</small>` : ''}</dd></div></dl>`;
            if (sizes) html += `<div class="war-sizes" title="Ships by hull size, destroyed fleets left out">${sizes}</div>`;
            const top = d.top.filter(f => f.dps > 0).slice(0, 6);
            html += `<h4>Strongest fleets</h4>` + (top.length ? `<ol class="war-list">${top.map(f => `<li><button type="button" data-war-fleet="${esc(f.a)}" title="Go to this fleet on the table"><span class="war-ln">${esc(f.n || 'Fleet')}<small>${esc(shipName(f.flag))} · ${f.ships} ship${f.ships === 1 ? '' : 's'}</small></span><span class="war-lv">${esc(compact(f.dps))}/s<small>${esc(f.sysName || 'in flight')}</small></span></button></li>`).join('')}</ol>` : `<p class="war-none">No fleet of theirs carries a weapon in this read.</p>`);
            const rich = d.rich.slice(0, 5);
            html += `<h4>Where their economy sits</h4>` + (rich.length ? `<ol class="war-list">${rich.map(s => `<li><button type="button" data-war-sys="${esc(s.a)}" title="Open this system on the table"><span class="war-ln">${esc(s.n)}<small>${[s.stakes ? `${s.stakes} stake${s.stakes === 1 ? '' : 's'}` : '', s.fleets ? `${s.fleets} fleet${s.fleets === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')}</small></span><span class="war-lv">${esc(compact(s.ups))}<small>units/s</small></span></button></li>`).join('')}</ol>` : `<p class="war-none">Nothing of theirs is producing in this read.</p>`);
            html += pointsHtml(V.sel);
        }
        if (V.msg3d) html += `<p class="war-msg" role="status">${esc(V.msg3d)}</p>`;
        html += `<p class="war-foot">Every figure is from the chain read. Fire power is on paper: the damage of a full attack over the action point refill, not measured hits. A hull shown over a spot is the fleet's flagship; a flagship with no 3D model here is shown as its picture in a box.</p>`;
        el.innerHTML = html;
        el.parentNode.scrollTop = it && V.pickFresh ? 0 : keep; V.pickFresh = false;
        const q = el.querySelector('.war-q'); if (q && V.qFocus) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
        const w = V.el.querySelector('.war-where');
        if (w) { const z = V.zoom, s = z && prep(V.ctx.latest).byA.get(z.a); w.hidden = !s; if (s) w.textContent = `${s.n || 'System'} · ${z.side === 'me' ? 'yours' : nameOf(z.owner)}`; }
        const hm = V.el.querySelector('[data-war-home]'); if (hm) hm.textContent = V.zoom ? '← Whole map' : 'Whole map';
    }
    function paintSound() {
        const b = V.el.querySelector('[data-war-music]'); if (!b) return;
        const off = soundsOff(), on = !off && !A.musicOff;
        b.setAttribute('aria-pressed', String(on)); b.textContent = off ? 'Sound off' : on ? 'Music on' : 'Music off';
        b.title = off ? 'The page\'s interface sounds are off (speaker button in the top bar), so the War Room is silent too' : on ? 'Background music is on - click to turn it off' : 'Background music is off - click to turn it on';
        b.disabled = off;
    }

    // =================================================================================================== lifecycle
    function rebuild() {
        const ctx = V.ctx, latest = ctx.latest, mine = ctx.mine || new Set();
        const foes = [...(ctx.foes || [])].filter(p => !mine.has(p));
        if (!foes.includes(V.sel)) { V.sel = foes[0] || null; if (V.zoom && V.zoom.side === 'foe') V.zoom = null; }
        if (V.zoom && V.zoom.side === 'foe' && !foes.includes(V.zoom.owner)) V.zoom = null;
        V.me = mine.size ? dossier(latest, mine) : null;
        V.foe = V.sel ? dossier(latest, new Set([V.sel])) : null;
        let list = buildBeacons();
        if (V.zoom && !list.some(b => b.big)) { V.zoom = null; list = buildBeacons(); }   // the opened system holds nothing of that side any more
        if (V.pick && !V.items.has(V.pick)) V.pick = null;
        if (V.sc) {
            const fresh = V.sc.setBeacons(list);
            V.sc.setSelected(V.pick);
            if (fresh > 0 && !V.still) for (let i = 0; i < Math.min(V.zoom ? 1 : 3, fresh); i++) setTimeout(() => { if (V.open) fx('place', { gap: 100, vol: 1 - 0.25 * i, rate: 0.94 + 0.06 * i }); }, 500 + i * 170);
        }
        renderPanel();
    }
    function fly(to, ms, quiet) { if (!V.sc) return; V.sc.flyTo(to, ms || FLY_MS); if (!quiet && !V.still) fx('sweep', { gap: 500 }); }
    function focusFoe(quiet) { const hv = V.foe && V.foe.heaviest; if (hv) fly({ x: hv.x, y: hv.y, dist: 52, pitch: 0.7 }, FLY_MS, quiet); }
    // open one system: its fleets and claim stakes stand apart, each with its own tag
    function openSystem(side, owner, a, pickKey) {
        const s = prep(V.ctx.latest).byA.get(a); if (!s) return;
        if (side === 'foe' && owner !== V.sel) { V.sel = owner; fx('select'); }
        V.zoom = { side, owner, a }; V.pick = null; rebuild();
        if (!V.zoom) return;
        let n = 0; for (const it of V.items.values()) if (it.type !== 'group' && it.sys && it.sys.a === a && it.side === side && it.owner === owner) n++;
        let rings = 0; for (let left = n > 1 ? n : 0; left > 0; rings++) left -= Math.max(4, Math.floor(6.2832 * (rings + 1)));
        if (pickKey && V.items.has(pickKey)) { V.pick = pickKey; V.pickFresh = true; V.sc && V.sc.setSelected(pickKey); renderPanel(); }
        fly({ x: s.x, y: s.y, dist: clamp(30 + rings * 12, 30, 80), pitch: 0.7 });
    }
    function leaveZoom() { if (!V.zoom) return false; const s = prep(V.ctx.latest).byA.get(V.zoom.a); V.zoom = null; V.pick = null; rebuild(); if (s) fly({ x: s.x, y: s.y, dist: 60, pitch: 0.75 }); return true; }
    function select(p) {
        if (p === V.sel && !V.zoom) { focusFoe(); return; }
        V.sel = p; V.pick = null; V.zoom = null; fx('select'); rebuild(); focusFoe(true);
    }
    function onPick(key) {
        const it = key ? V.items.get(key) : null;
        if (!it) { if (V.pick) { V.pick = null; V.sc && V.sc.setSelected(null); renderPanel(); } return; }
        if (it.type === 'group') { openSystem(it.side, it.owner, it.sys.a); return; }
        if (it.side === 'foe' && it.owner !== V.sel) { V.sel = it.owner; rebuild(); }
        V.pick = key; V.pickFresh = true; V.sc && V.sc.setSelected(key); fx('select', { gap: 90 }); renderPanel();
        if (!it.sys && V.sc) fly({ x: num(it.f.x), y: num(it.f.y), dist: Math.min(V.sc.camera().dist, 34), pitch: 0.7 }, 1000, true);
    }
    function onClick(ev) {
        const t = ev.target; if (!t || !t.closest) return;
        if (t.closest('[data-war-close]')) { close(); return; }
        const b = t.closest('[data-war-sel]'); if (b) { select(b.dataset.warSel); return; }
        if (t.closest('[data-war-add]')) { V.adding = !V.adding; V.qFocus = V.adding; renderPanel(); V.qFocus = false; return; }
        const mk = t.closest('[data-war-mark]'); if (mk) {
            const who = mk.dataset.warMark, prev = V.sel, wasAdding = V.adding;
            V.adding = false; V.q = ''; V.msg = ''; V.sel = who; V.zoom = null; V.pendingFocus = true;
            const res = V.ctx.markFoe ? V.ctx.markFoe(who, true) : false;   // the list on success; false or a list without them when refused
            if (!Array.isArray(res) || !res.includes(who)) { V.sel = prev; V.pendingFocus = false; V.adding = wasAdding; V.msg = 'Could not mark this player: 50 enemies is the limit, or this browser is not letting the page save.'; renderPanel(); }
            else fx('select');
            return;
        }
        const um = t.closest('[data-war-unmark]'); if (um) { if (V.ctx.markFoe) V.ctx.markFoe(um.dataset.warUnmark, false); return; }
        const ow = t.closest('[data-war-owner]'); if (ow) { const p = ow.dataset.warOwner; close(); if (V.ctx.openOwner) V.ctx.openOwner(p); return; }
        const fl = t.closest('[data-war-fleet]'); if (fl) {
            const f = (V.ctx.latest.fleets || []).find(x => x && x.a === fl.dataset.warFleet); if (!f) return;
            const s = prep(V.ctx.latest).where(f), key = `f|foe|${V.sel}|${f.a}`;
            if (s) openSystem('foe', V.sel, s.a, key); else { if (V.zoom) { V.zoom = null; rebuild(); } onPick(key); }
            return;
        }
        const vf = t.closest('[data-war-view-fleet]'); if (vf) { const f = (V.ctx.latest.fleets || []).find(x => x && x.a === vf.dataset.warViewFleet); if (f && V.ctx.openFleet) V.ctx.openFleet(f.o, f.a); return; }
        const vs = t.closest('[data-war-view-stake]'); if (vs) { if (V.ctx.openStake) V.ctx.openStake(vs.dataset.warViewStake); return; }
        const sy = t.closest('[data-war-sys]'); if (sy) { openSystem('foe', V.sel, sy.dataset.warSys); return; }
        if (t.closest('[data-war-home]')) { V.zoom = null; V.pick = null; rebuild(); if (V.sc) fly(Object.assign({}, V.sc.HOME)); return; }
        if (t.closest('[data-war-music]')) { A.musicOff = !A.musicOff; try { localStorage.setItem(MUSIC_KEY, A.musicOff ? 'off' : 'on'); } catch (e) { /* applied, not remembered */ } bedSet(true); paintSound(); return; }
    }
    function onInput(ev) {
        const t = ev.target; if (!t || !t.classList || !t.classList.contains('war-q')) return;
        V.q = t.value;
        const box = t.closest('.war-pick'), part = pickerHtml(true), ul = box && box.querySelector('ul'), h = box && box.querySelector('.war-pick-h');
        if (ul) ul.innerHTML = part.list; if (h) h.textContent = part.head;
    }
    function build(el) {
        el.innerHTML = `<div class="war-top"><div class="war-title"><small>C4 Live</small><h2>War Room</h2></div>
                <span class="war-where" hidden></span>
                <span class="war-hint">Click a beacon to open its system · the map moves as always</span>
                <button type="button" class="war-btn" data-war-home title="Back to the whole map">Whole map</button>
                <button type="button" class="war-btn" data-war-music aria-pressed="true">Music on</button>
                <button type="button" class="war-btn war-x" data-war-close title="Close the War Room (Esc)" aria-label="Close the War Room">&times;</button></div>
            <aside class="war-panel" aria-label="Enemy dossier"><div class="war-panel-body"></div></aside>`;
        el.addEventListener('click', onClick); el.addEventListener('input', onInput);
        document.addEventListener('visibilitychange', () => { if (V.open) audioHidden(document.hidden); });
    }
    // the table is the live C4 map (owner 2026-12-07: "why can't we use the C4 live map directly"): the page hands in
    // its scene, whose War Room layer (scene-src/war.js) draws the beacons. null when that scene has no such layer.
    function adapt(scene) {
        if (!scene || typeof scene.setWar !== 'function' || scene.ok === false) return null;
        const opt = { bases: { model: MODEL_BASE, image: IMAGE_BASE, tile: TILE_BASE }, colors: readColors() };
        const polar = pitch => Math.PI / 2 - (isNum(pitch) ? pitch : 0.85);   // the map measures its tilt from straight down
        return { ok: true, HOME: { x: 0.5, y: 0.5, dist: 128, pitch: Math.PI / 2 - 0.72 },
            setBeacons: l => scene.setWar(l, opt), setSelected: k => scene.warSelect(k),
            flyTo: (to, ms) => scene.warFly(to.x, to.y, to.dist, polar(to.pitch), V.still ? 0 : (ms || FLY_MS) / 1000),
            camera: () => { const d = scene.warDebug(); return { dist: d.dist, x: d.target ? d.target[0] : 0, y: d.target ? d.target[1] : 0 }; },
            stop: () => scene.setWar(null), debug: () => scene.warDebug() };
    }
    function open(el, ctx, p) {
        if (!el || !ctx || !ctx.latest) return false;
        if (V.el !== el) { V.el = el; build(el); }
        V.ctx = ctx; V.still = !!ctx.reducedMotion; V.lastFocus = document.activeElement; V.openedFor = p || null;
        if (p && ctx.foes && ctx.foes.has(p)) V.sel = p;
        el.hidden = false; el.setAttribute('aria-hidden', 'false'); el.classList.add('open'); V.open = true; V.adding = false; V.q = ''; V.pick = null; V.zoom = null;
        if (audioWake()) { (A.loading || Promise.resolve()).then(() => { if (V.open) fx('open'); }); bedSet(true); }
        paintSound();
        clearInterval(V.muteTimer); V.muteTimer = setInterval(() => { if (V.open && A.bedOn && soundsOff()) { bedSet(false); paintSound(); } }, 1000);
        V.sc = null; rebuild();                                   // the dossier at once; the beacons when the hull list is in
        if (V.ctx.layout) V.ctx.layout();                         // the map keeps its centre clear of the dossier
        const sc = adapt(ctx.scene), tok = V.openTok = (V.openTok || 0) + 1;
        if (!sc) V.msg3d = 'The 3D map is not running in this browser, so there are no beacons to show. The dossier still works.';
        else hullsLoad().then(() => {
            if (!V.open || tok !== V.openTok) return;
            V.sc = sc; V.msg3d = ''; rebuild();
            clearTimeout(V.t0); V.t0 = setTimeout(() => { if (V.open && V.foe && !V.zoom) focusFoe(); }, V.still ? 0 : 500);
        });
        el.focus({ preventScroll: true });
        return true;
    }
    function update(ctx) {
        if (!V.open || !ctx || !ctx.latest) return;
        const hadFoe = !!V.foe, prev = V.sel; V.ctx = ctx; V.still = !!ctx.reducedMotion;
        rebuild();
        if (V.pendingFocus || (!hadFoe && V.foe) || prev !== V.sel) { V.pendingFocus = false; if (V.foe) focusFoe(true); }
        paintSound();
    }
    function close() {
        if (!V.open) return;
        V.open = false; clearTimeout(V.t0); clearInterval(V.muteTimer); V.muteTimer = 0; if (V.sc) V.sc.stop(); V.sc = null;
        fx('close'); bedSet(false);
        V.el.classList.remove('open'); V.el.setAttribute('aria-hidden', 'true'); V.el.hidden = true;
        if (V.ctx.layout) V.ctx.layout();
        // the page redraws its controls and drawer behind the room (a new read, a player marked), so the button that
        // opened it may be a dead node by now: find the living one again
        let back = V.lastFocus && document.contains(V.lastFocus) ? V.lastFocus : null;
        if (!back && V.openedFor) back = [...document.querySelectorAll('[data-war]')].find(n => n.dataset.war === V.openedFor) || null;
        if (!back) back = document.querySelector('.c4-warbtn');
        if (back && back.focus) { try { back.focus({ preventScroll: true }); } catch (e) { /* gone */ } }
    }
    // the map stays live beside the dossier, so this is not a modal: Escape steps back (the search, then the opened
    // system, then the War Room); any other key is the page's, unless it was typed inside the dossier
    function onKey(e) {
        if (!V.open) return false;
        if (e.key === 'Escape') {
            if (V.adding && (V.ctx.foes || new Set()).size) { V.adding = false; V.q = ''; renderPanel(); }
            else if (!leaveZoom()) close();
            e.preventDefault(); return true;
        }
        return !!(e.target && V.el.contains(e.target));
    }
    const debug = () => ({ open: V.open, sel: V.sel, zoom: V.zoom && Object.assign({}, V.zoom), pick: V.pick, hulls: V.hulls ? V.hulls.length : null,
        items: [...V.items.entries()].map(([key, it]) => ({ key, type: it.type, side: it.side, owner: it.owner, sys: it.sys ? it.sys.a : null, n: it.sys ? it.sys.n : null, fleet: it.f ? it.f.a : null, stake: it.k ? it.k.a : null })),
        scene: V.sc ? V.sc.debug() : null, me: V.me && { fire: V.me.fire, econ: V.me.econ, staying: V.me.staying }, foe: V.foe && { fire: V.foe.fire, econ: V.foe.econ, staying: V.foe.staying, fleets: V.foe.fleets, stakes: V.foe.stakes },
        audio: { state: A.ctx ? A.ctx.state : 'none', loaded: Object.keys(A.bufs).sort(), bedOn: A.bedOn, bedLive: A.bedLive.size, bedStarts: A.bedStarts, bedTimer: !!A.bedTimer, musicOff: A.musicOff, played: A.played.slice(), gains: Object.fromEntries(SOUNDS.map(n => [n, +gainOf(n).toFixed(4)])), bedLevel: A.bedGain ? +A.bedGain.gain.value.toFixed(4) : null } });

    root.C4War = { model, open, update, close, onKey, isOpen: () => V.open, debug, TARGET, pick: onPick };
})(typeof window !== 'undefined' ? window : globalThis);
