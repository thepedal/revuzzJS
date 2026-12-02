// Stand-in for ReBuzz playing revuzzjs-demo.bmxml: sends what the song's five Pedal OSC taps and
// its Pedal OSC Data machine would send, following the song's 24-bar arrangement, so the project's
// mappings can be seen moving without ReBuzz. The levels are sketched from the patterns, not
// measured from the machines' sound.
//
//   node examples/rebuzz-demo/fake-song.js [--host 127.0.0.1] [--port 9000] [--bar 0]
//
// --bar starts at that bar of the loop: 0 intro, 4 kick and bass, 12 the lead comes in, 20 breakdown.

import dgram from 'node:dgram';
import { encodeBundle } from '../../tools/fake-rebuzz.js';

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

export const BPM = 128, BARS = 24;
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// The arrangement, as in the song's sequence. Steps are sixteenths within the bar.
const kickSteps = (bar) => (bar < 4 ? [] : bar === 11 || bar === 19 || bar === 23 ? [0, 4, 8, 11, 12, 14, 15]
  : bar < 20 ? [0, 4, 8, 12] : []);
const hatSteps = (bar) => (bar < 2 ? [] : bar >= 8 && bar < 20 ? [...Array(16).keys()] : [2, 6, 10, 14]);
const BASS_LINE = [0, 2, 3, 5, 6, 8, 10, 11, 13, 14, 15];
const BASS_TURN = [0, 2, 3, 5, 6, 8, 9, 10, 12, 13, 14, 15];
const bassSteps = (bar) => (bar % 4 === 3 ? BASS_TURN : BASS_LINE);
const leadSteps = (bar) => (bar >= 12 ? [0, 2, 4, 6, 8, 10, 12, 14] : []);

// The 3o3's filter over each four-bar pattern, normalised as Pedal OSC Data sends it. u is 0..1.
export function filter(bar, u) {
  if (bar < 4) return { cutoff: (30 + 80 * u) / 240, res: 90 / 128, env: 70 / 128 };
  if (bar < 12) return { cutoff: (90 + 110 * (0.5 - 0.5 * Math.cos(2 * Math.PI * u))) / 240, res: 100 / 128, env: 90 / 128 };
  if (bar < 20) return { cutoff: (185 + 45 * Math.sin(4 * Math.PI * u)) / 240, res: 115 / 128, env: 110 / 128 };
  return { cutoff: (200 - 160 * u) / 240, res: 120 / 128, env: 60 / 128 };
}

// One instrument's tap: an envelope retriggered on its steps, and Pedal OSC's onset (1, then x0.8 a send).
function voice(decay, level) {
  let last = -1, env = 0, onset = 0;
  return {
    tick(step16, steps, dt) {
      const s = Math.floor(step16);
      if (s !== last) { last = s; if (steps.includes(((s % 16) + 16) % 16)) { env = 1; onset = 1; } }
      const out = { rms: level * env, onset };
      env *= Math.exp(-dt / decay); onset *= 0.8;
      return out;
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const HOST = arg('host', '127.0.0.1'), PORT = Number(arg('port', 9000)), START = Number(arg('bar', 0));
  const sock = dgram.createSocket('udp4');
  const t0 = Date.now();
  const kick = voice(0.12, 0.3), bass = voice(0.1, 0.2), hats = voice(0.03, 0.1), lead = voice(0.25, 0.12);
  let then = t0;

  setInterval(() => {
    const now = Date.now(), dt = (now - then) / 1000; then = now;
    const beats = (now - t0) / 1000 * BPM / 60 + START * 4;
    const bar = Math.floor(beats / 4) % BARS, step16 = beats * 4;
    const k = kick.tick(step16, kickSteps(bar), dt), b = bass.tick(step16, bassSteps(bar), dt);
    const h = hats.tick(step16, hatSteps(bar), dt), l = lead.tick(step16, leadSteps(bar), dt);
    const f = filter(bar, ((beats / 4) % 4) / 4);
    const bright = b.rms * f.cutoff;                       // an open filter puts the bass into the mids

    const taps = { kick: k, bass: b, hats: h, lead: l };
    for (const [name, v] of Object.entries(taps)) {
      const msgs = [['/rebuzz/v', 2], [`/rebuzz/tap/${name}/rms`, v.rms], [`/rebuzz/tap/${name}/peak`, clamp01(v.rms * 2.5)],
        [`/rebuzz/tap/${name}/onset`, v.onset]];
      sock.send(encodeBundle(msgs), PORT, HOST);
    }
    const bands = [0.8 * k.rms, k.rms + 0.6 * b.rms, 0.8 * b.rms, 2 * bright + 0.5 * l.rms, bright + l.rms, 0.6 * l.rms + 0.3 * h.rms, h.rms, 0.8 * h.rms];
    const mix = clamp01(Math.hypot(k.rms, b.rms, h.rms, l.rms));
    sock.send(encodeBundle([['/rebuzz/v', 2], ['/rebuzz/tap/mix/rms', mix], ['/rebuzz/tap/mix/peak', clamp01(mix * 2.5)],
      ...bands.map((v, i) => [`/rebuzz/tap/mix/band${i}`, clamp01(v)]), ['/rebuzz/tap/mix/onset', Math.max(k.onset, h.onset * 0.5)]]), PORT, HOST);

    sock.send(encodeBundle([['/rebuzz/v', 2], ['/rebuzz/song/beat', beats % 1], ['/rebuzz/song/bar', (beats / 4) % 1],
      ['/rebuzz/song/bpm', BPM], ['/rebuzz/song/playing', 1], ['/rebuzz/song/beatsperbar', 4],
      ['/rebuzz/param/3o3/cutoff', f.cutoff], ['/rebuzz/param/3o3/res', f.res], ['/rebuzz/param/3o3/env_mod', f.env]]), PORT, HOST);
  }, 8);
  console.log(`demo song -> udp://${HOST}:${PORT} at ${BPM} bpm, from bar ${START} (Ctrl+C to stop)`);
}
