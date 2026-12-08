// measure_war_sfx.js - decode every SFX/war/*.mp3 in a real browser decoder and write SFX/war/report.json:
// seconds, peak, RMS, the share of the file that is near silence, and the spectral centroid (where the energy sits).
// The page takes its play gains from that file (gain = target loudness / measured RMS), so run this after every remake.
//
//   node Tools/sfx/measure_war_sfx.js <path to a playwright package dir, or set PLAYWRIGHT_DIR>
//
// A dead take shows here before anyone has to listen: RMS near zero, or a centroid under 80 Hz (pure sub-bass).
const fs = require('fs'), path = require('path');
const DIR = path.resolve(__dirname, '../../SFX/war');
const PW = process.argv[2] || process.env.PLAYWRIGHT_DIR;
if (!PW) { console.error('give the folder that holds node_modules/playwright'); process.exit(2); }
(async () => {
    const { chromium } = require('module').createRequire(path.join(PW, 'x.js'))('playwright');
    const names = fs.readdirSync(DIR).filter(f => f.endsWith('.mp3')).sort();
    if (!names.length) { console.error('no mp3 in ' + DIR); process.exit(2); }
    const browser = await chromium.launch({ headless: true });
    const report = {};
    let bad = 0;
    try {
        const page = await browser.newPage();
        for (const f of names) {
            const b64 = fs.readFileSync(path.join(DIR, f)).toString('base64');
            const r = await page.evaluate(async (b64) => {
                const bin = atob(b64), u8 = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
                const buf = await new OfflineAudioContext(2, 2, 44100).decodeAudioData(u8.buffer);
                const n = buf.length, ch = buf.numberOfChannels, mono = new Float32Array(n);
                for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / ch; }
                let peak = 0, sq = 0, quiet = 0;
                for (let i = 0; i < n; i++) { const a = Math.abs(mono[i]); if (a > peak) peak = a; sq += a * a; if (a < 0.002) quiet++; }
                // centroid from 16 evenly spaced 4096-sample frames (plain DFT magnitudes on a coarse bin grid is enough here)
                const N = 4096, frames = Math.min(16, Math.max(1, Math.floor(n / N)));
                let num = 0, den = 0;
                for (let fi = 0; fi < frames; fi++) {
                    const off = Math.floor((n - N) * (frames === 1 ? 0 : fi / (frames - 1)));
                    if (off < 0) break;
                    for (let k = 2; k < N / 2; k += 4) {
                        let re = 0, im = 0; const w = 2 * Math.PI * k / N;
                        for (let i = 0; i < N; i += 2) { const hann = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N), v = mono[off + i] * hann; re += v * Math.cos(w * i); im -= v * Math.sin(w * i); }
                        const mag = Math.hypot(re, im), hz = k * buf.sampleRate / N;
                        if (hz < 11000) { num += mag * hz; den += mag; }   // every second sample was used: nothing above 11 kHz is valid
                    }
                }
                // the loudest tenth-of-a-second block: what a short knock is heard at
                const B = Math.floor(buf.sampleRate / 10); let loud = 0;
                for (let o = 0; o + B <= n; o += B) { let s = 0; for (let i = 0; i < B; i++) s += mono[o + i] * mono[o + i]; loud = Math.max(loud, Math.sqrt(s / B)); }
                return { seconds: +(n / buf.sampleRate).toFixed(3), channels: ch, peak: +peak.toFixed(4), rms: +Math.sqrt(sq / n).toFixed(5), loud: +loud.toFixed(5), quietShare: +(quiet / n).toFixed(3), centroidHz: den ? Math.round(num / den) : 0 };
            }, b64);
            r.bytes = fs.statSync(path.join(DIR, f)).size;
            const dead = r.rms < 0.003 || r.centroidHz < 80;
            if (dead) bad++;
            report[f.replace(/\.mp3$/, '')] = r;
            console.log((dead ? 'DEAD  ' : 'ok    ') + f.padEnd(12) + JSON.stringify(r));
        }
    } finally { await browser.close(); }
    const out = path.join(DIR, 'report.json'), tmp = out + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(report, null, 1) + '\n'); fs.renameSync(tmp, out);
    console.log('wrote ' + out + (bad ? '  (' + bad + ' dead take' + (bad === 1 ? '' : 's') + ': remake with --only)' : ''));
    process.exit(bad ? 1 : 0);
})();
