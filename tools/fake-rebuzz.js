// Stand-in for ReBuzz: sends the same schema-v2 bundles as Pedal OSC (one tap named "master")
// and Pedal OSC Data (transport plus two params), at ~125 bundles/s each. Lets you work on visuals
// without ReBuzz running. The signal itself is lib/testsignal.js, which the desktop app's
// "Play test signal" runs too.
//
//   node tools/fake-rebuzz.js [--host 127.0.0.1] [--port 9000] [--bpm 128] [--bands 8] [--align]
//
// --align counts beats from the clock's own zero instead of from when this started, so at 120 bpm
// a beat lands on every half second: the same moments as the sender page's test beeps (send.js).

import { createTestSignal } from '../lib/testsignal.js';
export { encodeMessage, encodeBundle } from '../lib/testsignal.js';

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const host = arg('host', '127.0.0.1'), port = Number(arg('port', 9000)), bpm = Number(arg('bpm', 128));
  await createTestSignal({ host, port, bpm, bands: Number(arg('bands', 8)), align: process.argv.includes('--align') }).start();
  console.log(`fake ReBuzz -> udp://${host}:${port} at ${bpm} bpm (Ctrl+C to stop)`);
}
