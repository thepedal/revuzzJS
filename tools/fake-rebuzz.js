// Stand-in for ReBuzz: sends the same schema-v2 bundles as Pedal OSC (one tap named "master")
// and Pedal OSC Data (transport plus two params), byte-for-byte in the same format as
// OscEncoder.cs, at ~125 bundles/s each. Lets you work on visuals without ReBuzz running.
//
//   node tools/fake-rebuzz.js [--host 127.0.0.1] [--port 9000] [--bpm 128] [--bands 8] [--align]
//
// --align counts beats from the clock's own zero instead of from when this started, so at 120 bpm
// a beat lands on every half second: the same moments as the sender page's test beeps (send.js).

import dgram from 'node:dgram';

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const HOST = arg('host', '127.0.0.1');
const PORT = Number(arg('port', 9000));
const BPM = Number(arg('bpm', 128));
const ALIGN = process.argv.includes('--align');
const BANDS = Math.max(0, Math.min(8, Number(arg('bands', 8))));   // like Pedal OSC's Bands parameter

function oscString(s) {
  const n = Buffer.byteLength(s);
  const b = Buffer.alloc((n + 4) & ~3);         // at least one NUL, padded to 4
  b.write(s);
  return b;
}
export function encodeMessage(address, value) {
  const f = Buffer.alloc(4); f.writeFloatBE(value);
  return Buffer.concat([oscString(address), oscString(',f'), f]);
}
// Same layout as OscEncoder.EncodeBundle: "#bundle", timetag 1 ("immediately"), size-prefixed messages.
export function encodeBundle(msgs) {
  const parts = [oscString('#bundle'), Buffer.from([0, 0, 0, 0, 0, 0, 0, 1])];
  for (const [a, v] of msgs) {
    const m = encodeMessage(a, v);
    const len = Buffer.alloc(4); len.writeInt32BE(m.length);
    parts.push(len, m);
  }
  return Buffer.concat(parts);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const tapSock = dgram.createSocket('udp4');   // two sockets, like two machines
  const dataSock = dgram.createSocket('udp4');
  const t0 = ALIGN ? 0 : Date.now();
  let onset = 0, lastBeat = -1, rms = 0;

  setInterval(() => {
    const t = (Date.now() - t0) / 1000;
    const beats = t * BPM / 60;
    const beat = beats % 1, bar = (beats / 4) % 1;
    if (Math.floor(beats) !== lastBeat) { lastBeat = Math.floor(beats); onset = 1; }
    const kick = Math.exp(-beat * 6);
    rms += (0.08 + 0.2 * kick - rms) * 0.3;

    const tap = [['/rebuzz/v', 2], ['/rebuzz/tap/master/rms', rms],
                 ['/rebuzz/tap/master/peak', Math.min(1, rms * 2.5)]];
    for (let b = 0; b < BANDS; b++) {
      const v = b < 2 ? 0.7 * kick : 0.15 + 0.1 * Math.sin(t * (1 + b) + b) + (b === 6 ? 0.3 * ((beats * 2) % 1 < 0.1) : 0);
      tap.push([`/rebuzz/tap/master/band${b}`, Math.max(0, Math.min(1, v))]);
    }
    tap.push(['/rebuzz/tap/master/onset', onset]);
    onset *= 0.8;

    const data = [['/rebuzz/v', 2], ['/rebuzz/song/beat', beat], ['/rebuzz/song/bar', bar],
                  ['/rebuzz/song/bpm', BPM], ['/rebuzz/song/playing', 1], ['/rebuzz/song/beatsperbar', 4],
                  ['/rebuzz/param/filter/cutoff', 0.5 + 0.5 * Math.sin(t * 0.4)],
                  ['/rebuzz/param/filter/resonance', 0.5 + 0.5 * Math.sin(t * 0.13 + 1)]];

    const a = encodeBundle(tap), d = encodeBundle(data);
    tapSock.send(a, PORT, HOST);
    dataSock.send(d, PORT, HOST);
  }, 8);
  console.log(`fake ReBuzz -> udp://${HOST}:${PORT} at ${BPM} bpm (Ctrl+C to stop)`);
}
