// stake-processors-view.js - the "On a claim stake" block, shared by the Recipe Explorer sheet and the Resources
// Explorer sheet. Pure string building from Data/stake-processors-data.js families (the chain's tables); the join of
// families to the hub's items is ResourceModel.processorsMaking / processorsNeeding. Without the bundle nobody calls
// this, and the pages render as before.
//   units per hour = perSecond x 3600, "modelled at full supply" (the inputs never run out)
//   starbase row  = the FASTEST chain recipe for the same cargo; its seconds are a craft and every one makes 1 unit
//   no multiplier is printed: the stake's figures sit beside the starbase's and the reader compares
(function () {
    'use strict';
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
    const KIND = {
        same: 'Same recipe', quantities: 'Same inputs, other amounts', alternate: 'Other inputs', 'stake-only': 'Made only on a claim stake'
    };
    const perHour = t => t.perSecond * 3600;
    const inputs = list => list.map(i => `${esc(i.name)} &times;${num(i.perUnit)}`).join(' &middot; ') || 'no inputs';
    const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
    // renamed: the family was JOINED to a hub item of another name (Gold / Conductive Alloy, Resonium / Lunar Resonator): it makes
    // another cargo on chain than the item shown. That is said once, in the head note, never per family, and the family has no kind
    // label ("made only on a claim stake" is true of the other cargo, not of the item). A panel of families that only NEED the
    // item (opts.joined === false) never says it.
    const renamed = (f, o) => !!(o && o.hubName && o.joined !== false && !same(f.output.name, o.hubName));
    const kindLabel = (f, o) => renamed(f, o) ? '' : (KIND[f.kind] || f.kind);
    const kindTag = (f, o) => renamed(f, o) ? '' : `<small class="rp-stake-kind" data-kind="${esc(f.kind)}">${esc(kindLabel(f, o))}</small>`;
    const cargoNote = (families, o) => { const n = [...new Set(families.filter(f => renamed(f, o)).map(f => f.output.name))]; return n.length ? `${n.join(' and ')} ${n.length > 1 ? 'are separate cargos' : 'is a separate cargo'} on chain from ${o.hubName}` : ''; };
    const where = f => f.needs ? `a planet with ${esc(f.needs.name)}` : 'any planet';

    // one family, full: kind and placement, the stake's inputs beside the starbase's, one line per processor tier
    function family(f, o) {
        const t1 = f.tiers[0], sb = f.starbase[0];
        return `<div class="rp-way rp-stake-fam" data-stake-family="${esc(f.key)}">
            <div class="rp-way-h"><b>${esc(f.family)}</b>${kindTag(f, o)}<small>${where(f)}</small></div>
            <div class="rp-way-r"><span class="k">On the stake, per unit</span><span>${inputs(t1.inputs)}</span></div>
            ${sb ? `<div class="rp-way-r"><span class="k">Starbase, fastest recipe</span><span>${inputs(sb.inputs)} &middot; ${num(sb.seconds)} seconds a unit &middot; starbase L${num(sb.level)}</span></div>`
                : `<div class="rp-way-r"><span class="k">Starbase</span><span>no starbase recipe makes ${esc(f.output.name)}</span></div>`}
            ${f.tiers.map(t => `<div class="rp-way-r rp-stake-tier"><span class="k">Tier ${num(t.tier)} processor</span><span>${num(perHour(t))} units per hour &middot; crew ${num(t.crew)}</span></div>`).join('')}
        </div>`;
    }
    // one family, one line: for a resource that the processors need on the planet or make
    function line(f, o) {
        const t1 = f.tiers[0];
        return `<div class="rp-stake-line" data-stake-family="${esc(f.key)}"><b>${esc(f.family)}</b> <small>makes ${esc(f.output.name)}</small> ${kindTag(f, o)} <small>${num(perHour(t1))} units per hour and crew ${num(t1.crew)} at Tier ${num(t1.tier)}${f.tiers.length > 1 ? `, ${num(perHour(f.tiers[f.tiers.length - 1]))} and ${num(f.tiers[f.tiers.length - 1].crew)} at Tier ${num(f.tiers[f.tiers.length - 1].tier)}` : ''}</small></div>`;
    }
    // opts.hubName: the hub item the block is shown for. opts.joined === false: the families only need that item (no renamed wording).
    // opts.compact: one line a family. opts.title / opts.note: head text; when a family makes another cargo than the item (renamed)
    // the title is opts.renamedTitle or 'Claim-stake processors' and the note says so once. Returns '' for no families.
    function html(families, opts) {
        opts = opts || {};
        if (!families || !families.length) return '';
        const cn = cargoNote(families, opts);
        const title = cn ? (opts.renamedTitle || 'Claim-stake processors') : (opts.title || 'On a claim stake'), note = cn ? cn + ' (units per hour modelled at full supply)' : (opts.note || 'units per hour modelled at full supply');
        return `<section class="rx-panel rp-stake-box" data-stake-box>
            <div class="rx-panel-head"><h3>${esc(title)}</h3><span>${esc(note)}</span></div>
            <div class="rp-way-list">${families.map(f => opts.compact ? line(f, opts) : family(f, opts)).join('')}</div>
        </section>`;
    }
    window.StakeProcessorsView = { html, KIND, perHour, renamed };
    if (typeof module !== 'undefined') module.exports = window.StakeProcessorsView;
})();
