// deck-calc.js - Command Deck, Ships vs Stakes tab (2026-10-04, layout reworked 2026-10-26, on the chain's stake
// figures 2026-12-07).
// A mining hull's rate is per second and so is a claim stake's output (CommandDeck.TICK_S = 1), so the two compare
// directly. The page leads with what it decides: buy a hull or a stake for this raw.
//   - verdict: one hull against one stake of the chosen tier, in words - how many of one equal the other, the same
//     per dollar, and what each asks of the player (unload the hold vs storage full); under it one sentence names the
//     reference planet, its richness and the stake's ceiling there
//   - head to head: the two side by side (art from Images/ships and Images/stake), asks typed on the cards, the
//     stake's extractor count stepped on its card. Any hull with a mining rate can be picked (the Tap by default)
//   - every tier and hull in a fold-away: ceiling, extractors to reach it, units per hour, fair prices, hold /
//     storage / fuel / food / crew
// ON THE CHAIN (2026-12-07): both sides are compared on ONE REAL planet, StakeEngine.refPlanet(raw, tier, faction) -
// the lowest-richness stakeable planet of the player's territory that holds the raw and can host its extractor at the
// tier (else of every territory). The hull mines at its rate x the raw's richness there; the stake goes through the
// engine (extractors x rate x richness, capped at the planet's ceiling for the tier, fuel 1 per 500 raw after it). The
// reference stake is the stake AT ITS CEILING: the fewest extractors whose raw total reaches it (StakeEngine.
// stakeAtCeiling), or every extractor that fits when the slots run out first. A stake is built at its own tier here
// (lower-tier buildings are allowed on a stake; this tab does not mix them).
// OFF THE CHAIN (StakeEngine.chain false, a data file did not load): the export's rates, every extractor that fits,
// no ceiling, richness cancels - as before - and the page says so in one line.
// Prices are the player's input; nothing here knows crew, food, fuel or building-material prices.
(function () {
    'use strict';

    const { esc, num, dur, usd, snd, PRICE_DATE } = window.DeckUI;
    const Store = window.DeckStore, Calc = window.CommandDeck.Calc, TICK_S = window.CommandDeck.TICK_S;
    const short = n => n.replace(/^Armstrong /, '');
    const usdF = v => (v != null && v > 0 && v < 0.01 ? '< $0.01' : usd(v));
    const times = v => (v >= 100 ? num(v, 0) : num(v, v >= 10 ? 1 : 2));
    const ART_SHIPS = '../Images/ships/', STAKE_ART = '../Images/stake/extractor.webp';
    const FACTIONS = ['mud', 'oni', 'ustur'];
    const xtr = n => `${n} extractor${n === 1 ? '' : 's'}`;

    class CalcTab {
        constructor(root, ctx) {
            this.root = root; this.se = ctx.se; this.empire = ctx.empire; this.rm = ctx.rm;
            this.loadout = ctx.loadout || null;                                          // fits a hull with one of its configurations
            // raws a stake has an extractor for at every tier (whether a planet can host one is the compute's question)
            this.raws = this.rm.list.filter(r => r.category === 'raw' && [1, 2, 3, 4, 5].every(t => (this.se.extractors.get(r.id + '|' + t) || []).length)).sort((a, b) => a.name.localeCompare(b.name));
            this.shipArt = {};
            this.bind();
            Store.on(() => { if (this.visible()) this.render(); else this.stale = true; });
            this.stale = true;
            // hull portraits: the Ship Explorer's art manifest (keyed by ship name); the page works without it
            if (typeof fetch === 'function') fetch(ART_SHIPS + 'manifest.json').then(r => (r.ok ? r.json() : {})).then(m => { this.shipArt = m || {}; if (this.visible() && this.c) this.render(); }).catch(() => { });
        }
        visible() { return this.root.closest('.tab-content').classList.contains('active'); }
        show() { if (this.stale) this.render(); }

        bind() {
            this.root.addEventListener('change', e => {
                const raw = e.target.closest('[data-raw]'); if (raw) { Store.s.calc.raw = raw.value; Store.save(); return; }
                const ref = e.target.closest('[data-ref]'); if (ref) { Store.s.calc.ref = ref.value; Store.save(); return; }
                const cfg = e.target.closest('[data-cfg]'); if (cfg) { Store.s.calc.cfg = cfg.value; Store.save(); return; }
                const ps = e.target.closest('[data-price-ship]'); if (ps) { Store.setPrice('ships', ps.dataset.priceShip, ps.value); return; }
                const pt = e.target.closest('[data-price-stake]'); if (pt) { Store.setPrice('stakes', pt.dataset.priceStake, pt.value); return; }
            });
            this.root.addEventListener('click', e => {
                const tr = e.target.closest('[data-calc-tier]'); if (tr) { snd('select'); Store.s.calc.tier = +tr.dataset.calcTier; Store.save(); return; }
                // extractors on the chosen stake: 1..the most that fit (kept per tier)
                const ex = e.target.closest('[data-ext-step]'); if (ex && this.c && this.c.stake) { const st = this.c.stake, n = Math.max(1, Math.min(st.max, st.k + +ex.dataset.extStep)); if (n !== st.k) { snd('select'); Store.s.calc.ext = Object.assign({}, Store.s.calc.ext, { [st.tier]: n }); Store.save(); } return; }
            });
            this.root.addEventListener('toggle', e => { if (e.target.matches && e.target.matches('details[data-fold]')) this.folds = Object.assign(this.folds || {}, { [e.target.dataset.fold]: e.target.open }); }, true);
        }

        compute() {
            const s = Store.s, raw = this.raws.find(r => r.id === s.calc.raw) || this.raws.find(r => r.id === 'copper-ore') || this.raws[0];
            const faction = FACTIONS.includes(s.faction) ? s.faction : 'ustur', chain = !!this.se.chain;
            const refShip = this.empire.shipByName.get(s.calc.ref), refName = refShip && refShip.rate > 0 ? s.calc.ref : 'Armstrong IMP Tap';   // any hull that mines; the Tap by default
            const base = this.fitted(refName, s.calc.cfg);
            // the reference planet per tier (refPlanet's rule); the tiers with one are the stake chips
            const refs = {}; [1, 2, 3, 4, 5].forEach(t => { const r = this.se.refPlanet(raw.id, t, faction); if (r) refs[t] = r; });
            const avail = Object.keys(refs).map(Number);
            if (!avail.length) { const ref = Object.assign({}, base, { base: base.rate }); return { s, raw, ref, ships: [ref], tiers: [], stake: null, where: null, chain, faction }; }
            const tier = avail.includes(s.calc.tier) ? s.calc.tier : avail[avail.length - 1], where = refs[tier], planet = where.planet;
            // on the chain the hull mines at the deposit's richness on that planet; off it richness cancels (as before)
            const rich = chain ? where.richness : 1;
            const ref = Object.assign({}, base, { base: base.rate, rate: base.rate * rich, rich }), ships = [ref];
            // every tier on the same planet, at its ceiling; a tier the planet cannot host is left out
            const tiers = [1, 2, 3, 4, 5].map(t => this.se.stakeAtCeiling(planet, t, raw.id)).filter(Boolean);
            // the chosen stake: its tier with the extractor count the player set (the ceiling's count when unset)
            const stake = this.se.stakeOn(planet, tier, raw.id, (s.calc.ext || {})[tier]);
            return { s, raw, ref, ships, tiers, stake, where, chain, faction, avail };
        }
        // units an hour from a per-second figure (TICK_S = 1)
        perHour(perTick) { return perTick * 3600 / TICK_S; }
        // the hull with a configuration fitted (the Loadouts engine): mining rate, hold, food and crew as fitted.
        // 'Default' is the export's own fit and equals the base row; no Loadouts engine -> the base row
        fitted(name, cfg) {
            const base = this.empire.shipByName.get(name), cfgs = this.loadout ? this.loadout.configsOf(name) : [];
            const use = cfgs.includes(cfg) ? cfg : (cfgs.includes('Default') ? 'Default' : cfgs[0] || null);
            const st = use && this.loadout.stats(name, use);
            if (!st) return Object.assign({}, base, { cfg: null, cfgs });
            const m = st.mod;
            return Object.assign({}, base, { cfg: use, cfgs, rate: m.asteroid_mining_rate || 0, cargo: m.cargo_capacity || 0, food: m.asteroid_mining_food_rate || 0, crew: m.required_crew || 0 });
        }

        // what the stake is, in words: at its ceiling, full and under it, or n of max extractors
        stakeIs(t, chain) {
            if (t.kCeil && t.k === t.kCeil) return { a: `a T${t.tier} stake at its ceiling (${xtr(t.k)})`, many: `T${t.tier} stakes at their ceiling`, tag: 'at its ceiling' };
            if (t.k === t.max && !t.atCeiling) return chain && t.ceiling != null ? { a: `a full T${t.tier} stake, under its ceiling`, many: `full T${t.tier} stakes`, tag: 'full, under its ceiling' } : { a: `a full T${t.tier} stake`, many: `full T${t.tier} stakes`, tag: 'full' };
            return { a: `a T${t.tier} stake with ${t.k} of ${t.max} extractors`, many: `T${t.tier} stakes (${xtr(t.k)})`, tag: '' };
        }
        // the one sentence under the verdict: the planet, its richness and the ceiling (or the export line off the chain)
        planetLine(c, t) {
            const p = c.where.planet, at = `${esc(p.name)} (${esc(p.system)})`;
            if (!c.chain) return `Export figures: the chain's stake files did not load, so the stake has no planet ceiling and fills every slot; hull and stake compare at the same richness.`;
            const where = c.where.home ? '' : ` - no planet in your territory holds it, so the lowest-richness one anywhere`;
            const ceil = t.ceiling == null ? `no ceiling known for T${t.tier} there` : `the T${t.tier} ceiling is ${num(this.perHour(t.ceiling))} raw / h`;
            const other = t.other > 0 ? ` The hub's passive trickle of other raws (${num(this.perHour(t.other))} / h) counts against the ceiling and is left out.` : '';
            return `Compared on ${at}${where}: ${esc(c.raw.name)} richness ${num(c.where.richness, 2)}, ${ceil}.${other}`;
        }

        // the verdict: the chosen hull against the chosen stake, in words
        verdictHTML(c, t) {
            const { raw, ref } = c;
            const hullH = ref.rate * 3600, stakeH = this.perHour(t.perTick), hp = Store.shipPrice(ref.name), sp = Store.stakePrice(t.tier);
            const fit = ref.cfg && ref.cfg !== 'Default' ? ` (${esc(ref.cfg)})` : '', H = esc(short(ref.name)), is = this.stakeIs(t, c.chain);
            const hullWins = hullH >= stakeH, r = hullWins ? hullH / Math.max(1e-12, stakeH) : stakeH / hullH;
            const head = hullWins ? `One ${H}${fit} mines what <b>${times(r)}</b> ${is.many} do` : `One ${is.a.replace(/^a /, '')} mines what <b>${times(r)}</b> ${H}s${fit} do`;
            let dollar;
            if (hp && sp) {
                const hd = hullH / hp, sd = stakeH / sp, w = hd >= sd, k = w ? hd / sd : sd / hd;
                dollar = `Per dollar (${usd(hp)} against ${usd(sp)}) the <b class="${w ? 'hull' : 'stake'}">${w ? H : 'stake'}</b> gives <b>${times(k)}×</b> more.`;
            } else dollar = `Type ${hp ? '' : `the ${H}'s ask${sp ? '' : ' and '}`}${sp ? '' : `the T${t.tier} stake's ask`} on the cards below to compare per dollar.`;
            const fill = ref.cargo / ref.rate, full = t.storage / t.perTick * TICK_S;
            return `<section class="cd-verdict ${hullWins ? 'hull' : 'stake'}">
                <p class="cd-verdict-ctx">${esc(raw.name)} · ${H}${fit} against ${is.a}, built at its own tier · rates per second, shown per hour</p>
                <h2>${head}.</h2>
                <ul>
                    <li>${dollar}</li>
                    <li>What each asks of you: the ${H} needs unloading every <b>${dur(fill)}</b>; the stake fills its storage in <b>${dur(full)}</b> and needs no pilot.</li>
                </ul>
                <p class="rx-note">${this.planetLine(c, t)}</p>
            </section>`;
        }

        // the two cards side by side
        duelHTML(c, t) {
            const { ref } = c, hp = Store.shipPrice(ref.name), sp = Store.stakePrice(t.tier);
            const hullH = ref.rate * 3600, stakeH = this.perHour(t.perTick), win = hullH >= stakeH ? 'hull' : 'stake';
            const a = this.shipArt[ref.name], img = a && a.hero ? `<img src="${ART_SHIPS}${esc(a.hero)}" alt="" loading="lazy">` : '';
            const fill = ref.cargo / ref.rate, full = t.storage / t.perTick * TICK_S, is = this.stakeIs(t, c.chain);
            const row = (k, v, cls) => `<div${cls ? ` class="${cls}"` : ''}><dt>${k}</dt><dd>${v}</dd></div>`;
            // what the next extractor adds: nothing past the ceiling but the rounding of the capped shares
            const more = t.k >= t.max ? '' : t.atCeiling ? ` · one more adds ${num(this.perHour(t.gainNext || 0))} / h (ceiling)` : '';
            const hull = `<article class="cd-duel-card hull${win === 'hull' ? ' win' : ''}">
                <div class="cd-duel-art">${img}</div>
                <div class="cd-duel-head"><small>Hull · ${esc(ref.cfg || 'Default')} configuration</small><b>${esc(ref.name)}</b></div>
                <dl>
                    ${row('Mines', `<b>${num(hullH)}</b> / h${c.chain && ref.rich !== 1 ? ` <small>${num(ref.base * 3600)} x richness ${num(ref.rich, 2)}</small>` : ''}`, 'big')}
                    ${row('Per dollar', hp ? `${num(hullH / hp)} / h per $` : '–')}
                    ${row('Ask', `<input type="number" class="sb-input" min="0" step="any" value="${hp || ''}" placeholder="USD" data-price-ship="${esc(ref.name)}">`)}
                    ${row('Hold', `${num(ref.cargo)} · full in ${dur(fill)} · ${num(86400 / fill, 0)} unloads a day`)}
                    ${row('Upkeep', `${num(ref.food * 3600)} food / h while mining`)}
                    ${row('Crew', num(ref.crew))}
                </dl>
            </article>`;
            const stake = `<article class="cd-duel-card stake${win === 'stake' ? ' win' : ''}">
                <div class="cd-duel-art"><img src="${STAKE_ART}" alt="" loading="lazy"><i class="t t${t.tier}">T${t.tier}</i></div>
                <div class="cd-duel-head"><small>${t.kind === 'cultivation' ? 'Cultivation stake' : 'Claim stake'}${is.tag ? ', ' + is.tag : ''}</small><b>T${t.tier} · ${t.k} of ${t.max} extractors</b></div>
                <dl>
                    ${row('Mines', `<b>${num(stakeH)}</b> / h`, 'big')}
                    ${row('Extractors', `<span class="cd-extstep"><button type="button" data-ext-step="-1" ${t.k > 1 ? '' : 'disabled'} aria-label="One fewer extractor">−</button><b>${t.k}</b><button type="button" data-ext-step="1" ${t.k < t.max ? '' : 'disabled'} aria-label="One more extractor">+</button></span><small>of ${t.max} that fit${t.kCeil ? ` · ${t.kCeil} reach the ceiling` : ''}${more}</small>`)}
                    ${c.chain ? row('Ceiling', t.ceiling == null ? '–' : `${num(this.perHour(t.ceiling))} raw / h on ${esc(c.where.planet.name)}`) : ''}
                    ${row('Per dollar', sp ? `${num(stakeH / sp)} / h per $` : '–')}
                    ${row('Ask', `<input type="number" class="sb-input" min="0" step="any" value="${sp || ''}" placeholder="USD" data-price-stake="${t.tier}">`)}
                    ${row('Storage', `${num(t.storage)} · full in ${dur(full)}`)}
                    ${row('Upkeep', t.fuel == null ? '–' : `${num(this.perHour(t.fuel))} fuel / h${c.chain ? ' (1 per 500 raw extracted)' : ` (power plant + ${t.kind === 'cultivation' ? 'cultivation' : 'central'} hub)`}`)}
                    ${row('Crew', `${num(t.crew)} · ${num(t.used)} of ${num(t.S)} slots`)}
                </dl>
            </article>`;
            return `<div class="cd-duel">${hull}<span class="cd-duel-vs">vs</span>${stake}</div>`;
        }

        inputsHTML(c) {
            const { raw, ref, tiers } = c, on = c.stake ? c.stake.tier : null;
            return `<section class="cd-inputs">
                    <label><span>Raw mined</span><select class="sb-input" data-raw>${this.raws.map(r => `<option value="${esc(r.id)}"${r.id === raw.id ? ' selected' : ''}>${esc(r.name)} (T${r.tier})</option>`).join('')}</select></label>
                    <label><span>Hull</span><select class="sb-input" data-ref>${this.empire.miners.map(h => `<option value="${esc(h.name)}"${h.name === ref.name ? ' selected' : ''}>${esc(h.name)} - ${num(h.rate)} /s</option>`).join('')}</select></label>
                    <label><span>Config</span><select class="sb-input" data-cfg ${ref.cfgs.length ? '' : 'disabled'}>${(ref.cfgs.length ? ref.cfgs : ['Default']).map(n => `<option value="${esc(n)}"${n === (ref.cfg || 'Default') ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
                    <div class="chips"><span class="cd-inputs-lbl">Stake</span>${(c.avail || tiers.map(x => x.tier)).map(n => `<button type="button" class="chip${n === on ? ' on' : ''}" data-calc-tier="${n}"><i class="t t${n}">T${n}</i></button>`).join('')}</div>
                </section>`;
        }

        render() {
            this.stale = false;
            const c = this.c = this.compute(), { raw, ref, ships, tiers } = c;
            const t = c.stake;                                                         // the chosen tier, with the extractors set
            if (!t) {
                // no planet anywhere can host a stake of this raw (no deposit on a stakeable body with a richness for it)
                this.root.innerHTML = `${this.inputsHTML(c)}
                <section class="cd-verdict hull"><p class="cd-verdict-ctx">${esc(raw.name)}</p><h2>${esc(raw.name)} cannot be extracted by a stake.</h2>
                <ul><li>No stakeable planet holds it with an extractor a stake can run${c.chain ? ' and a richness on the chain' : ''}: only a hull mines it.</li></ul></section>`;
                return;
            }
            const refPrice = Store.shipPrice(ref.name), folds = this.folds || {}, pname = esc(c.where.planet.name);

            // every tier against the chosen hull on the same planet: its ceiling, the extractors that reach it, output,
            // how many hulls it equals, the ask, the fair price and the crew
            const tierRows = tiers.map(x => {
                const sp = Store.stakePrice(x.tier), fair = Calc.fairPrice(x.perTick, ref.rate, refPrice), xh = this.perHour(x.perTick);
                const ext = c.chain && !x.kCeil ? `${x.k} <small>all, under it</small>` : `${x.k}`;
                return `<tr${x.tier === t.tier ? ' class="on"' : ''}><th><span class="t t${x.tier}">T${x.tier}</span></th>${c.chain ? `<td>${x.ceiling == null ? '–' : num(this.perHour(x.ceiling))}</td>` : ''}<td>${ext}</td><td>${num(xh)}</td><td>${num(xh / (ref.rate * 3600))}</td><td class="ask"><input type="number" class="sb-input" min="0" step="any" value="${sp || ''}" placeholder="–" data-price-stake="${x.tier}"></td><td>${fair == null ? '–' : usdF(fair)}</td><td>${num(x.crew)}</td></tr>`;
            }).join('');
            const tierNote = c.chain
                ? `Each tier is its stake on ${pname} at its ceiling: the fewest extractors whose raw output reaches it, or every extractor that fits when the slots run out first.`
                : `Each tier is its fullest stake on the raw.`;

            this.root.innerHTML = `
                ${this.inputsHTML(c)}
                ${this.verdictHTML(c, t)}
                ${this.duelHTML(c, t)}
                <details class="cd-fold cd-alltiers" data-fold="all"${folds.all ? ' open' : ''}>
                    <summary><b>Every tier and hull</b><span>ceiling, output, fair prices, hold, storage, fuel, food and crew</span></summary>
                    <div class="an-tablewrap"><table class="an-table"><thead><tr><th>Stake</th>${c.chain ? '<th>ceiling / h</th>' : ''}<th>extractors</th><th>per hour</th><th>= ${esc(short(ref.name))}s</th><th>ask (USD)</th><th>fair price</th><th>crew</th></tr></thead><tbody>${tierRows}</tbody></table></div>
                    <p class="rx-note">${tierNote} Fair price: what the stake would have to cost to match the ${esc(short(ref.name))}${refPrice ? ` at ${usd(refPrice)}` : ''} per dollar${refPrice ? '' : ' (type the hull\'s ask)'}.</p>
                    <div class="an-tablewrap"><table class="an-table"><thead><tr><th>Hull</th><th>per second</th><th>hold</th><th>hold full in</th><th>hold fills a day (no travel)</th><th>food per unit</th><th>crew</th><th>ask (USD)</th></tr></thead><tbody>
                        ${ships.map(h => `<tr${h.name === ref.name ? ' class="on"' : ''}><th>${esc(h.name)}</th><td>${num(h.rate)}</td><td>${num(h.cargo)}</td><td>${dur(h.cargo / h.rate)}</td><td>${num(86400 / (h.cargo / h.rate), 1)}</td><td>${num(h.food / h.rate, 4)}</td><td>${h.crew}</td><td class="ask"><input type="number" class="sb-input" min="0" step="any" value="${Store.shipPrice(h.name) || ''}" placeholder="–" data-price-ship="${esc(h.name)}"></td></tr>`).join('')}
                    </tbody></table></div>
                    <div class="an-tablewrap"><table class="an-table"><thead><tr><th>Stake</th><th>extractors</th><th>per second</th><th>fuel per second</th><th>fuel per unit</th><th>storage</th><th>storage full in</th><th>crew</th></tr></thead><tbody>
                        ${tiers.map(x => `<tr${x.tier === t.tier ? ' class="on"' : ''}><th><span class="t t${x.tier}">T${x.tier}</span> ${num(x.used)} of ${num(x.S)} slots</th><td>${x.k}</td><td>${num(x.perTick / TICK_S)}</td><td>${x.fuel == null ? '–' : num(x.fuel / TICK_S)}</td><td>${x.fuelPerUnit == null ? '–' : num(x.fuelPerUnit, 4)}</td><td>${num(x.storage)}</td><td>${dur(x.storage / x.perTick * TICK_S)}</td><td>${num(x.crew)}</td></tr>`).join('')}
                    </tbody></table></div>
                    <p class="rx-note">The export has no prices: the asks start as quoted on ${PRICE_DATE} (Tap, IMP, T3 to T5) and what you type stays in this browser. ${c.chain
                        ? `Hull and stake are compared on ${pname}: the hull at its export mining rate times the raw's richness there, the stake on the chain's rules (extractors x rate x richness, capped at the planet's ceiling for the tier, fuel 1 per 500 raw extracted).`
                        : `Off the chain: the export's rates, no planet ceiling, and hull and stake on the same deposit so richness cancels; stake fuel is the export's rate for the power plant + the stake's hub.`} Hardness slows the hull and is not counted, so the hull's figures are an upper bound. Hold and food are the hull's figures in the export; no stake building carries a food field. A hull's fuel depends on the route (Loadouts tab).</p>
                </details>`;
        }
    }

    window.DeckCalcTab = CalcTab;
})();
