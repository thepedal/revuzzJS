// ReVuzzJS bridge: receives OSC over UDP from the ReBuzz machines (Pedal OSC, Pedal OSC Data)
// and forwards every datagram unchanged, as one binary WebSocket frame, to each connected
// browser. It also serves the page, so the whole setup is `npm start` and open the URL.
// The desktop app (npm run app) runs the same bridge from lib/bridge.js with a Start/Stop button.
//
//   node bridge.js [--osc-port 9000] [--osc-host 0.0.0.0] [--http-port 8080]

import { createBridge, DEFAULTS } from './lib/bridge.js';

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const bridge = createBridge({
  oscHost: arg('osc-host', DEFAULTS.oscHost),   // 0.0.0.0 so LAN senders reach us too
  oscPort: Number(arg('osc-port', DEFAULTS.oscPort)),
  httpPort: Number(arg('http-port', DEFAULTS.httpPort)),
});
bridge.on('log', (line) => console.log(line));
bridge.on('stats', (s) => {
  if (s.packets) console.log(`${s.packets} packets/${s.seconds}s, ${(s.bytes / s.seconds / 1024).toFixed(1)} KB/s, ` +
                             `${s.browsers} browser(s)`);
});
bridge.start().then(() => console.log(`Sound:   ${bridge.sendUrl}  (open in Chrome or Edge on this computer to send sound to /watch)`)).catch((err) => { console.error(err.message); process.exit(1); });
