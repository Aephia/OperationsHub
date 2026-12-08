// build_war_sfx.mjs - the War Room sounds of C4 Live (2026-12-07), made with the ElevenLabs sound-effects service.
//
//   node Tools/sfx/build_war_sfx.mjs            make every file that is missing
//   node Tools/sfx/build_war_sfx.mjs --only bed  remake one (overwrites it)
//
// The key is read from ELEVENLABS_API_KEY and is never written or printed. Only the prompts below are sent.
// Output: SFX/war/<name>.mp3 (mp3 so a 30 s bed is about half a megabyte; the page decodes it with Web Audio).
// The page plays each file at a gain derived from its measured loudness (SFX/war/report.json), so a take that comes
// back louder or quieter than the last does not change what is heard. Prompts ask for CONTENT, never for treatment
// ("quiet", "muted", "distant" return silence or pure sub-bass).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../SFX/war');
// name -> [prompt, seconds, loop, prompt influence]
const PROMPTS = {
    bed: ['Slow cinematic ambient music for a strategy war room: soft sustained synth pads over a warm low string drone, sparse far-off piano notes, calm and watchful, no drums, no percussion, no vocals', 30, true, 0.45],
    open: ['A large holographic strategy table powering up: a soft electronic hum swelling for a second and settling into a gentle shimmer', 2.5, false, 0.5],
    close: ['A holographic strategy table powering down: a soft electronic hum falling away and ending with a gentle click', 1.6, false, 0.5],
    place: ['One wooden board game piece set down on a felt covered table, a single soft knock', 0.6, false, 0.6],
    select: ['A single gentle sonar ping with a short soft echo', 1.4, false, 0.55],
    sweep: ['A smooth soft whoosh of air, a camera gliding across a table, half a second', 1.0, false, 0.5]
};

const key = process.env.ELEVENLABS_API_KEY;
if (!key) { console.error('ELEVENLABS_API_KEY is not set'); process.exit(2); }
const onlyAt = process.argv.indexOf('--only');
const only = onlyAt > 0 ? process.argv[onlyAt + 1] : null;
if (only && !PROMPTS[only]) { console.error('unknown sound: ' + only); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });

let failed = 0;
for (const [name, [text, seconds, loop, influence]] of Object.entries(PROMPTS)) {
    const file = path.join(OUT, name + '.mp3');
    if (only ? name !== only : fs.existsSync(file)) { if (!only) console.log('keep  ' + name); continue; }
    const body = { text, duration_seconds: seconds, prompt_influence: influence };
    if (loop) body.loop = true;
    let res;
    try {
        res = await fetch('https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128', {
            method: 'POST', headers: { 'xi-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body)
        });
    } catch (e) { console.error('FAIL  ' + name + ': ' + (e && e.message)); failed++; continue; }
    if (!res.ok) { console.error('FAIL  ' + name + ': HTTP ' + res.status + ' ' + (await res.text()).slice(0, 300)); failed++; continue; }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 2000) { console.error('FAIL  ' + name + ': only ' + buf.length + ' bytes'); failed++; continue; }
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, buf); fs.renameSync(tmp, file);
    console.log('made  ' + name + '  ' + buf.length + ' bytes');
}
process.exit(failed ? 1 : 0);
