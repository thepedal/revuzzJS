// A stand-in for ReBuzz: the same schema-v2 bundles as Pedal OSC (one tap named "master") and
// Pedal OSC Data (transport plus two params), byte for byte in the format of OscEncoder.cs, at about
// 125 bundles a second each. `npm run fake` (tools/fake-rebuzz.js) and the desktop app's "Play test
// signal" both run this, so there is something to look at and route before ReBuzz is set up.
//
//   const signal = createTestSignal({ host: '127.0.0.1', port: 9000, bpm: 128, bands: 8, align: false });
//   await signal.start();   signal.ports -> the two UDP ports it sends from   signal.stop();
//
// align: count beats from the clock's own zero instead of from the start, so at 120 bpm a beat lands
// on every half second: the same moments as the sender page's test beeps (public/send.js).

import dgram from 'node:dgram';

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

// The two bundles for the moment `t` seconds in: { tap, data }, each a list of [address, value].
// `state` carries what runs on from one call to the next: { onset, lastBeat, rms }.
export function signalAt(t, state, { bpm = 128, bands = 8 } = {}) {
  const beats = t * bpm / 60;
  const beat = beats % 1, bar = (beats / 4) % 1;
  if (Math.floor(beats) !== state.lastBeat) { state.lastBeat = Math.floor(beats); state.onset = 1; }
  const kick = Math.exp(-beat * 6);
  state.rms += (0.08 + 0.2 * kick - state.rms) * 0.3;

  const tap = [['/rebuzz/v', 2], ['/rebuzz/tap/master/rms', state.rms],
               ['/rebuzz/tap/master/peak', Math.min(1, state.rms * 2.5)]];
  for (let b = 0; b < bands; b++) {
    const v = b < 2 ? 0.7 * kick : 0.15 + 0.1 * Math.sin(t * (1 + b) + b) + (b === 6 ? 0.3 * ((beats * 2) % 1 < 0.1) : 0);
    tap.push([`/rebuzz/tap/master/band${b}`, Math.max(0, Math.min(1, v))]);
  }
  tap.push(['/rebuzz/tap/master/onset', state.onset]);
  state.onset *= 0.8;

  const data = [['/rebuzz/v', 2], ['/rebuzz/song/beat', beat], ['/rebuzz/song/bar', bar],
                ['/rebuzz/song/bpm', bpm], ['/rebuzz/song/playing', 1], ['/rebuzz/song/beatsperbar', 4],
                ['/rebuzz/param/filter/cutoff', 0.5 + 0.5 * Math.sin(t * 0.4)],
                ['/rebuzz/param/filter/resonance', 0.5 + 0.5 * Math.sin(t * 0.13 + 1)]];
  return { tap, data };
}
export const newSignalState = () => ({ onset: 0, lastBeat: -1, rms: 0 });

export function createTestSignal({ host = '127.0.0.1', port = 9000, bpm = 128, bands = 8, align = false } = {}) {
  bands = Math.max(0, Math.min(8, Number(bands) || 0));          // like Pedal OSC's Bands parameter
  let socks = null, timer = null;
  const signal = {
    running: false,
    ports: [],
    async start() {
      if (signal.running) return;
      socks = [dgram.createSocket('udp4'), dgram.createSocket('udp4')];   // two sockets, like two machines
      for (const s of socks) { s.on('error', () => {}); await new Promise((r) => s.bind(0, r)); }
      signal.ports = socks.map((s) => s.address().port);
      const t0 = align ? 0 : Date.now(), state = newSignalState();
      timer = setInterval(() => {
        const { tap, data } = signalAt((Date.now() - t0) / 1000, state, { bpm, bands });
        socks[0].send(encodeBundle(tap), port, host);
        socks[1].send(encodeBundle(data), port, host);
      }, 8);
      signal.running = true;
    },
    stop() {
      if (!signal.running) return;
      clearInterval(timer); timer = null;
      for (const s of socks) { try { s.close(); } catch {} }
      socks = null; signal.ports = []; signal.running = false;
    },
  };
  return signal;
}
