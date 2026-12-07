// StakeOutput - a claim stake's output as the chain computes it. One pure module, no dependencies, browser + node.
// The Stake Builder and the Command Deck both call it, so the two pages cannot disagree.
// Check: node Test/stake-output-check.js (scores every stake of Data/c4-live/latest.json against its stored rows).
//
// UNITS. Every figure is an INTEGER number of units per 1,024 s (StakeOutput.WINDOW_S), the unit of a building's
// rate.raw on chain. A stake tick is 1 s; this module never speaks of "ticks". perSecond(v) = v / 1024.
// Only chain values are used: building rates (rate.raw), body richness (U16F48), body ceilings (u32 per day).
//
// THE RULES (fitted on the chain; 461 of 461 live stakes exact on the 2026-12-03 read)
// R1 extraction: per building STACK (q identical buildings) and per cargo it extracts:
//      floor(q x rate.raw x richInt / 2^48)
//    richInt = the body's richness of that cargo as the chain's U16F48 integer = round(decimal x 2^48), half up,
//    computed EXACTLY from the decimal's digits (NOT Math.round(x * 2**48): the double 5.4 is 5.40000000000000036,
//    which rounds 1519964874237542.4 the wrong way - 1,048 of 21,793 chain rows differ that way). A richness given as
//    an integer STRING is taken as richInt itself. A cargo the body does not have yields nothing (this is also how a
//    central hub's passive rows work). Summed per cargo -> nominal[c]; N = sum of nominal.
// R2 ceiling: C = floor(v x 1024 / 86400), v = the body's stored per-day ceiling for the stake's family and tier.
//    When N > C each cargo becomes floor(C x nominal[c] / N) (one floor per cargo); otherwise nominal stands.
// R3 processors: each stack adds q x netResourceProduction.raw per cargo (negative = consumed) AFTER the ceiling;
//    not capped, not counted toward C, never throttled when an input is short (the shortfall shows as a use row).
// R4 fuel: ceil(cappedTotal / 500), cappedTotal = sum of the capped extraction (processor output excluded);
//    netted on the "Fuel" row (a Fuel processor making 1024 with a burn of 13 shows 1011 out).
//
// API
// StakeOutput.compute({ tier, family, stacks, body }) ->
//   tier: integer 1..5. family: 'standard' | 'cultivation' (a stake whose definition name starts "Cultivation").
//   stacks: [{ q, extract: [{ r, raw }], net: [{ r, raw }] }] - q = building count (integer >= 0); r = cargo name;
//     raw = the chain rate.raw (integer, number or string; net raw may be negative). extract and net may be omitted.
//   body: { rich: { "<cargo name>": decimal number | integer string }, ceilDay: [5 numbers] | null } | null
//   returns {
//     rows: [{ r, nominal, capped, net }]  - one per cargo that is extracted here, processed, or burnt as fuel;
//                                           nominal = R1, capped = after R2, net = after R3 and R4
//     nominalTotal  N (R1 total)
//     ceiling       C per 1,024 s, or null when the body or its ceiling for this family/tier is unknown
//     isCapped      true when C is known and N > C
//     cappedTotal   sum of capped
//     fuel          R4 burn per 1,024 s
//     out: [{ r, v }]   net > 0, sorted by v descending then name
//     use: [{ r, v }]   -net for net < 0 (drained from inventory or hauled in), same order
//     noYield: [r]      cargos an extractor here would take that the (known) body does not have - they yield 0
//     bodyKnown         false when body is null
//     unknownRich: [r]  body null: every extracted cargo, whose richness is unknown
//     complete          false when body is null: extraction (and so fuel, the ceiling and every extracted row) is
//                       left OUT - the module never invents richness 1. The page must show this flag, not the sums
//                       as if final. Processor rows are still exact.
//   }
//   Bad input (tier, family, q, raw, a richness that is not a non-negative decimal or integer string) throws TypeError.
// StakeOutput.fromBundle(stakeBodies, systemName, planetName, family) -> the body argument above, from
//   Data/stake-bodies-data.js (decodes meta.cargo / meta.sub indices; adds sub = the planet subtype), or null when
//   the planet is not in the bundle (asteroids are not).
// StakeOutput.ceilingOf(ceilDay, tier) -> C (R2) or null. StakeOutput.richInt(v) -> BigInt U16F48 (R1).
// StakeOutput.perSecond(v) -> v / 1024. StakeOutput.WINDOW_S = 1024. StakeOutput.FUEL_DIVISOR = 500.
const StakeOutput = (function () {
    'use strict';
    const WINDOW_S = 1024;
    const DAY_S = 86400;
    const FUEL_DIVISOR = 500;
    const Q48 = 2n ** 48n;
    const FAMILIES = ['standard', 'cultivation'];

    function bad(msg) { throw new TypeError('StakeOutput: ' + msg); }

    // integer (number or string) -> BigInt; refuses fractions, NaN, exponents and anything else
    function toBig(v, what, allowNeg) {
        let s;
        if (typeof v === 'number') { if (!Number.isSafeInteger(v)) bad(what + ' is not a safe integer: ' + v); s = String(v); }
        else if (typeof v === 'string') s = v;
        else if (typeof v === 'bigint') s = v.toString();
        else bad(what + ' is not an integer: ' + v);
        if (!(allowNeg ? /^-?\d{1,30}$/ : /^\d{1,30}$/).test(s)) bad(what + ' is not an integer: ' + JSON.stringify(v));
        return BigInt(s);
    }

    // R1 richness: round(decimal x 2^48) half up, exact from the digits of the number's shortest decimal form.
    function richInt(v) {
        if (typeof v === 'string') {
            if (!/^\d{1,25}$/.test(v)) bad('richness string is not an integer: ' + JSON.stringify(v));
            return BigInt(v);
        }
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) bad('richness is not a non-negative number: ' + v);
        const m = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(v));
        if (!m) bad('richness not parsed: ' + v);
        const frac = m[2] || '';
        let p = BigInt(m[1] + frac), k = frac.length - (m[3] ? Number(m[3]) : 0);
        if (k < 0) { p *= 10n ** BigInt(-k); k = 0; }
        const d = 10n ** BigInt(k);
        return (2n * p * Q48 + d) / (2n * d); // floor(p*2^48/d + 1/2)
    }

    function ceilingOf(ceilDay, tier) {
        if (!Array.isArray(ceilDay)) return null;
        const v = ceilDay[tier - 1];
        if (v === null || v === undefined) return null;
        return Number(toBig(v, 'ceilDay[' + (tier - 1) + ']', false) * BigInt(WINDOW_S) / BigInt(DAY_S));
    }

    const perSecond = (v) => v / WINDOW_S;

    function compute(arg) {
        if (!arg || typeof arg !== 'object') bad('compute needs an object');
        const { tier, family, stacks, body } = arg;
        if (!Number.isInteger(tier) || tier < 1 || tier > 5) bad('tier must be 1..5: ' + tier);
        if (FAMILIES.indexOf(family) < 0) bad('family must be standard or cultivation: ' + family);
        if (!Array.isArray(stacks)) bad('stacks must be an array');
        if (body !== null && (typeof body !== 'object' || !body.rich || typeof body.rich !== 'object')) bad('body must be null or { rich, ceilDay }');

        const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
        const nominal = new Map(), proc = new Map();
        const noYield = new Set(), unknownRich = new Set();
        const richCache = new Map();
        for (const st of stacks) {
            if (!st || typeof st !== 'object') bad('a stack is not an object');
            const q = toBig(st.q, 'q', false);
            for (const e of st.extract || []) {
                const r = e && e.r;
                if (typeof r !== 'string' || !r) bad('extract row without a cargo name');
                const raw = toBig(e.raw, 'extract raw of ' + r, false);
                if (body === null) { unknownRich.add(r); continue; }
                if (!has(body.rich, r)) { noYield.add(r); continue; }
                if (!richCache.has(r)) richCache.set(r, richInt(body.rich[r]));
                const v = q * raw * richCache.get(r) / Q48; // floor per stack
                nominal.set(r, (nominal.get(r) || 0n) + v);
            }
            for (const e of st.net || []) {
                const r = e && e.r;
                if (typeof r !== 'string' || !r) bad('net row without a cargo name');
                proc.set(r, (proc.get(r) || 0n) + q * toBig(e.raw, 'net raw of ' + r, true));
            }
        }
        for (const r of nominal.keys()) noYield.delete(r); // another stack's row of the same cargo did yield

        let N = 0n;
        for (const v of nominal.values()) N += v;
        const ceiling = body === null ? null : ceilingOf(body.ceilDay, tier);
        const C = ceiling === null ? null : BigInt(ceiling);
        const isCapped = C !== null && N > C;
        const capped = new Map();
        let cappedTotal = 0n;
        for (const [r, v] of nominal) {
            const c = isCapped ? C * v / N : v;
            capped.set(r, c); cappedTotal += c;
        }
        const fuel = (cappedTotal + BigInt(FUEL_DIVISOR - 1)) / BigInt(FUEL_DIVISOR);

        const names = [];
        const add = (r) => { if (names.indexOf(r) < 0) names.push(r); };
        for (const r of nominal.keys()) add(r);
        for (const r of proc.keys()) add(r);
        if (fuel > 0n) add('Fuel');
        const rows = [], out = [], use = [];
        for (const r of names) {
            const c = capped.get(r) || 0n;
            const n = c + (proc.get(r) || 0n) - (r === 'Fuel' ? fuel : 0n);
            rows.push({ r, nominal: Number(nominal.get(r) || 0n), capped: Number(c), net: Number(n) });
            if (n > 0n) out.push({ r, v: Number(n) }); else if (n < 0n) use.push({ r, v: Number(-n) });
        }
        const order = (a, b) => b.v - a.v || (a.r < b.r ? -1 : a.r > b.r ? 1 : 0);
        out.sort(order); use.sort(order);
        return {
            rows, nominalTotal: Number(N), ceiling, isCapped, cappedTotal: Number(cappedTotal), fuel: Number(fuel),
            out, use, noYield: [...noYield].sort(), bodyKnown: body !== null, unknownRich: [...unknownRich].sort(),
            complete: body !== null,
        };
    }

    function fromBundle(stakeBodies, systemName, planetName, family) {
        if (FAMILIES.indexOf(family) < 0) bad('family must be standard or cultivation: ' + family);
        if (!stakeBodies || !stakeBodies.meta || !stakeBodies.bodies) bad('not a stake-bodies bundle');
        if (typeof systemName !== 'string' || typeof planetName !== 'string') return null;
        const key = systemName + '|' + planetName;
        if (!Object.prototype.hasOwnProperty.call(stakeBodies.bodies, key)) return null;
        const b = stakeBodies.bodies[key], cargo = stakeBodies.meta.cargo, rich = {};
        for (const i of Object.keys(b.r || {})) {
            const name = cargo[Number(i)];
            if (typeof name !== 'string') bad('cargo index ' + i + ' not in meta.cargo (' + key + ')');
            rich[name] = b.r[i];
        }
        const ceilDay = family === 'cultivation' ? b.cult : b.std;
        return { rich, ceilDay: Array.isArray(ceilDay) ? ceilDay.slice() : null, sub: (stakeBodies.meta.sub || [])[b.s] || null };
    }

    return { compute, fromBundle, ceilingOf, richInt, perSecond, WINDOW_S, FUEL_DIVISOR };
})();

if (typeof window !== 'undefined') {
    window.StakeOutput = StakeOutput;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = StakeOutput;
}
