// deck-store.js - Command Deck shared state and formatting (2026-10-04).
// One settings object for the Empire and Ships-vs-Stakes tabs, kept in localStorage. A claim-stake tick is one
// second (CommandDeck.TICK_S in deck-model.js) and is not a setting: an older saved state's tick / tickSource is
// ignored on load and dropped at the next save.
// Richness is not a setting either (2026-12-07): a stake's figures are the chain's (deck-model.js production() via
// Utils/StakeOutput.js) with the planet's chain richness always applied. An older saved state's `richness` is
// ignored on load and dropped at the next save.
//   faction   the player's faction ('mud' | 'oni' | 'ustur'): decides which low-risk zone is "yours" and which
//             faction-locked extractor kits a stake of yours can run. A choice, default USTUR.
//   gather    how a recipe's raws are had on the Research tab: 'stake' (claim stakes, a fleet where no stake can),
//             'fleet', or 'hand' (already bought - crafting research only).
//   prices    USD asks the player types. The export carries no prices. The defaults are asks quoted on 2026-10-04
//             and say so on the page.
(function () {
    'use strict';

    const KEY = 'commandDeck.settings.v1';
    const PRICE_DATE = '2026-10-04';
    const DEFAULTS = {
        faction: 'ustur', gather: 'stake',
        prices: { ships: { 'Armstrong IMP Tap': 160, 'Armstrong IMP': 2500 }, stakes: { 3: 176, 4: 415, 5: 1925 } },
        calc: { raw: 'copper-ore', ref: 'Armstrong IMP Tap', tier: 5, cfg: 'Default', ext: {} }
    };
    const clone = o => JSON.parse(JSON.stringify(o));

    const Store = {
        listeners: [],
        s: (() => {
            const d = clone(DEFAULTS);
            try {
                const v = JSON.parse(localStorage.getItem(KEY) || 'null');
                if (v && typeof v === 'object') {
                    if (['mud', 'oni', 'ustur'].includes(v.faction)) d.faction = v.faction;
                    if (['stake', 'fleet', 'hand'].includes(v.gather)) d.gather = v.gather;
                    const obj = x => x && typeof x === 'object' && !Array.isArray(x);
                    if (v.prices && obj(v.prices.ships)) d.prices.ships = v.prices.ships;
                    if (v.prices && obj(v.prices.stakes)) d.prices.stakes = v.prices.stakes;
                    if (v.calc && v.calc.raw) d.calc.raw = v.calc.raw;
                    if (v.calc && v.calc.ref) d.calc.ref = v.calc.ref;
                    if (v.calc && [1, 2, 3, 4, 5].includes(v.calc.tier)) d.calc.tier = v.calc.tier;
                    if (v.calc && typeof v.calc.cfg === 'string' && v.calc.cfg.length < 64) d.calc.cfg = v.calc.cfg;
                    if (v.calc && obj(v.calc.ext)) [1, 2, 3, 4, 5].forEach(t => { const n = Math.floor(+v.calc.ext[t]); if (n >= 1 && n < 5000) d.calc.ext[t] = n; });
                }
            } catch (e) { /* storage unavailable or corrupt: defaults */ }
            return d;
        })(),
        save() { try { localStorage.setItem(KEY, JSON.stringify(this.s)); } catch (e) { /* storage unavailable */ } this.listeners.forEach(f => f(this.s)); },
        on(f) { this.listeners.push(f); },
        setFaction(f) { if (['mud', 'oni', 'ustur'].includes(f)) { this.s.faction = f; this.save(); } },
        setGather(g) { if (['stake', 'fleet', 'hand'].includes(g)) { this.s.gather = g; this.save(); } },
        setPrice(kind, key, v) { const n = parseFloat(v); if (n > 0) this.s.prices[kind][key] = n; else delete this.s.prices[kind][key]; this.save(); },
        shipPrice(name) { return this.s.prices.ships[name] || null; },
        stakePrice(tier) { return this.s.prices.stakes[tier] || null; },
        read(key, fallback) { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v == null ? fallback : v; } catch (e) { return fallback; } },
        write(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } }
    };

    // ---- formatting shared by the three tabs
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = (v, d) => {
        if (v == null || !isFinite(v)) return '–';
        const a = Math.abs(v);
        if (d == null && a > 0 && a < 1) return Number(v.toPrecision(3)).toLocaleString('en-US', { maximumFractionDigits: 8 });   // three significant figures
        const digits = d != null ? d : (a < 100 ? 2 : a < 1000 ? 1 : 0);
        return v.toLocaleString('en-US', { maximumFractionDigits: digits });
    };
    const dur = sec => {
        if (sec == null || !isFinite(sec)) return '–';
        if (sec < 10) return num(sec) + ' s';
        if (sec < 90) return num(sec, 1) + ' s';
        const m = sec / 60; if (m < 90) return num(m, 1) + ' min';
        const h = m / 60; if (h < 48) return num(h, 1) + ' h';
        const dd = h / 24; if (dd < 730) return num(dd, 1) + ' days';
        return num(dd / 365, 1) + ' years';
    };
    const usd = v => (v == null || !isFinite(v) ? '–' : '$' + num(v, v < 10 ? 2 : 0));
    const snd = n => { if (window.spaceSounds && window.spaceSounds[n]) window.spaceSounds[n](); };
    // a recipe's name without a trailing copy of its own tier ("Ammo L T5" at T5 -> "Ammo L"; "Pearce T1" at T5 stays),
    // and the name with its tier once ("Ammo L T5", not "Ammo L T5 T5"; "Pearce T1 T5")
    const recipeName = r => { const suf = ' T' + r.outputTier; return r.outputName.endsWith(suf) ? r.outputName.slice(0, -suf.length) : r.outputName; };
    const recipeLabel = r => `${recipeName(r)} T${r.outputTier}`;
    const FACTIONS = [['mud', 'MUD'], ['oni', 'ONI'], ['ustur', 'USTUR']];
    const factionChips = () => `<span class="cd-me"><span>My faction</span>${FACTIONS.map(([k, l]) => `<button type="button" class="chip${Store.s.faction === k ? ' on' : ''}" data-faction="${k}"><i style="background:var(--${k === 'ustur' ? 'ust' : k})"></i>${l}</button>`).join('')}</span>`;
    const ZONE_TEXT = { own: 'your low-risk zone', medium: 'medium-risk zone', enemy: "another faction's low-risk zone", high: 'high-risk zone' };

    // the settings strip the Empire tab shows: the faction chips and the units note (the richness switch went on
    // 2026-12-07 - richness is the planet's chain value, always)
    function settingsStrip(opts) {
        const o = opts || {};
        return `<section class="cd-strip" data-strip>
            ${o.faction ? factionChips() : ''}
            <p class="cd-strip-note">Stake and ship rates are <b>per second</b>; totals on this tab are per hour.</p>
        </section>`;
    }
    // The banner at the top of the Empire and Logistics tabs (2026-12-08, owner: "explain the differentiation",
    // then "larger and more visible"): the two tabs side by side, the question each answers, the one you are on
    // lit and the other a link to it.
    const WHICH = [
        ['logistics', 'Logistics', 'Where do I mine it?', 'The bases to mine a recipe\'s raws at, as three plans to compare: closest, richest, fewest bases.'],
        ['empire', 'Empire', 'How much, and how long?', 'The claim stakes and fleets you place, what they make an hour, and when the bill is gathered and crafted.']
    ];
    function whichBanner(active) {
        return `<nav class="cd-which" aria-label="Which tab answers what">${WHICH.map(([k, name, q, text]) => {
            const on = k === active, body = `<span class="cd-which-tag">${on ? 'You are here' : 'Open this tab'}</span><b>${name}</b><em>${q}</em><span class="cd-which-text">${text}</span>`;
            return on ? `<div class="cd-which-cell on">${body}</div>` : `<a class="cd-which-cell" href="?tab=${k}">${body}</a>`;
        }).join('')}</nav>`;
    }
    function bindStrip(root) {
        root.addEventListener('click', e => {
            const f = e.target.closest('[data-faction]'); if (f) { snd('select'); Store.setFaction(f.dataset.faction); }
        });
    }

    window.DeckStore = Store;
    window.DeckUI = { esc, num, dur, usd, snd, recipeName, recipeLabel, settingsStrip, bindStrip, factionChips, whichBanner, PRICE_DATE, FACTIONS, ZONE_TEXT };
})();
