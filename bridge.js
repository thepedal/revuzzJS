// ReVuzzJS bridge: receives OSC over UDP from the ReBuzz machines (Pedal OSC, Pedal OSC Data)
// and forwards every datagram unchanged, as one binary WebSocket frame, to each connected
// browser. It also serves the page, so the whole setup is `npm start` and open the URL.
//
//   node bridge.js [--osc-port 9000] [--osc-host 0.0.0.0] [--http-port 8080]

import dgram from 'node:dgram';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const here = path.dirname(fileURLToPath(import.meta.url));

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const OSC_HOST = arg('osc-host', '0.0.0.0');   // 0.0.0.0 so LAN senders reach us too
const OSC_PORT = Number(arg('osc-port', 9000));
const HTTP_PORT = Number(arg('http-port', 8080));

// ---- static files -------------------------------------------------------------------------
// "/" -> public/, "/three/" -> node_modules/three/ (so the page works offline, no CDN).
const roots = [
  ['/three/', path.join(here, 'node_modules', 'three')],
  ['/', path.join(here, 'public')],
];
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.frag': 'text/plain; charset=utf-8', '.revuzz': 'application/json',
};

const server = http.createServer((req, res) => {
  let url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (url === '/') url = '/index.html';
  for (const [prefix, dir] of roots) {
    if (!url.startsWith(prefix)) continue;
    const file = path.normalize(path.join(dir, url.slice(prefix.length)));
    if (!file.startsWith(dir + path.sep)) break;           // no ../ escapes
    fs.readFile(file, (err, body) => {
      if (err) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream',
                           'Cache-Control': 'no-cache' });
      res.end(body);
    });
    return;
  }
  res.writeHead(404).end('not found');
});

// ---- WebSocket fan-out --------------------------------------------------------------------
const wss = new WebSocketServer({ server, path: '/osc' });
wss.on('connection', (ws, req) => {
  console.log(`browser connected (${req.socket.remoteAddress}), ${wss.clients.size} open`);
  ws.on('close', () => console.log(`browser left, ${wss.clients.size} open`));
});

// ---- UDP in -------------------------------------------------------------------------------
const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
let packets = 0, bytes = 0;
const senders = new Set();

udp.on('message', (msg, rinfo) => {
  packets++; bytes += msg.length;
  const who = rinfo.address + ':' + rinfo.port;
  if (!senders.has(who)) { senders.add(who); console.log(`OSC sender seen: ${who}`); }
  for (const ws of wss.clients) {
    // Drop rather than queue if a tab falls behind: only the newest values matter.
    if (ws.readyState === 1 && ws.bufferedAmount < 256 * 1024) ws.send(msg, { binary: true });
  }
});
udp.on('error', (err) => {
  console.error(`UDP error: ${err.message}`);
  if (err.code === 'EADDRINUSE')
    console.error(`Port ${OSC_PORT} is taken - is shader.py or oscdump.py still running? ` +
                  `Use --osc-port, and set "Port +" on the machines to match.`);
  process.exit(1);
});
udp.bind(OSC_PORT, OSC_HOST, () => console.log(`OSC in:  udp://${OSC_HOST}:${OSC_PORT}`));

server.listen(HTTP_PORT, () => console.log(`Page:    http://localhost:${HTTP_PORT}/`));

setInterval(() => {
  if (packets) console.log(`${packets} packets/5s, ${(bytes / 5 / 1024).toFixed(1)} KB/s, ` +
                           `${wss.clients.size} browser(s)`);
  packets = 0; bytes = 0;
}, 5000).unref();
