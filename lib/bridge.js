// The ReVuzzJS bridge as a module: OSC in over UDP, every datagram forwarded unchanged as one
// binary WebSocket frame to each connected browser, and the page served over HTTP.
// bridge.js (npm start) and the desktop app (app/main.js) both run this.
//
//   const bridge = createBridge({ oscPort: 9000, httpPort: 8080 });   // threeDir: where three.js is, if not node_modules
//                                                                      // extra(path, res): answer a request yourself, return true
//                                                                      // hello(): a text frame for a browser that just connected
//   bridge.broadcast(text): a text frame to every browser. OSC is binary frames, so the page tells them apart.
//   bridge.on('log', (line) => ...); bridge.on('stats', (s) => ...);
//   await bridge.start();  ...  await bridge.stop();

import dgram from 'node:dgram';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.frag': 'text/plain; charset=utf-8', '.revuzz': 'application/json',
};

export const DEFAULTS = { oscHost: '0.0.0.0', oscPort: 9000, httpPort: 8080 };

export function portError(err, { oscPort, httpPort }) {
  if (err.code !== 'EADDRINUSE') return err.message;
  return err.syscall === 'bind' && err.port !== httpPort
    ? `UDP port ${oscPort} is taken - is shader.py, oscdump.py or another bridge still running? ` +
      `Pick another OSC port, and set "Port +" on the machines to match.`
    : `Port ${httpPort} is taken - is another bridge (npm start) still running? Pick another page port.`;
}

export function createBridge(options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const statsEvery = opts.statsEvery ?? 5000;
  // "/" -> public/, "/three/" -> node_modules/three/ (so the page works offline, no CDN).
  const roots = [
    ['/three/', opts.threeDir ?? path.join(root, 'node_modules', 'three')],
    ['/', path.join(root, 'public')],
  ];
  const bridge = new EventEmitter();
  const log = (line) => bridge.emit('log', line);
  let server = null, wss = null, udp = null, timer = null;
  let packets = 0, bytes = 0, totalPackets = 0;
  const senders = new Set();

  function serve(req, res) {
    let url;
    try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
    catch { res.writeHead(400).end('bad request'); return; }
    if (opts.extra?.(url, res, req)) return;                     // the desktop app's own pages (an opened project)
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
  }

  const snapshot = (seconds) => ({
    packets, bytes, seconds, totalPackets,
    browsers: wss ? wss.clients.size : 0, senders: [...senders],
  });

  bridge.options = opts;
  bridge.running = false;
  bridge.stats = () => snapshot(0);
  bridge.broadcast = (text) => {
    if (wss) for (const ws of wss.clients) if (ws.readyState === 1) ws.send(String(text));
  };

  bridge.start = async () => {
    if (bridge.running) return;
    packets = bytes = totalPackets = 0;
    senders.clear();
    try {
      server = http.createServer(serve);
      wss = new WebSocketServer({ server, path: '/osc' });
      wss.on('error', () => {});                               // the http server reports listen errors
      wss.on('connection', (ws, req) => {
        log(`browser connected (${req.socket.remoteAddress}), ${wss.clients.size} open`);
        ws.on('close', () => log(`browser left, ${wss ? wss.clients.size : 0} open`));
        ws.on('error', () => {});
        const hello = opts.hello?.();
        if (typeof hello === 'string') ws.send(hello);
      });

      // No reuseAddr: on Windows it lets a second bridge bind the same port without an error, and
      // then only one of the two gets the packets. A taken port should say so.
      udp = dgram.createSocket({ type: 'udp4' });
      udp.on('message', (msg, rinfo) => {
        packets++; totalPackets++; bytes += msg.length;
        const who = rinfo.address + ':' + rinfo.port;
        if (!senders.has(who)) { senders.add(who); log(`OSC sender seen: ${who}`); }
        for (const ws of wss.clients) {
          // Drop rather than queue if a tab falls behind: only the newest values matter.
          if (ws.readyState === 1 && ws.bufferedAmount < 256 * 1024) ws.send(msg, { binary: true });
        }
      });

      await new Promise((resolve, reject) => {
        udp.once('error', reject);
        udp.bind(opts.oscPort, opts.oscHost, () => { udp.off('error', reject); resolve(); });
      });
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(opts.httpPort, () => { server.off('error', reject); resolve(); });
      });
    } catch (err) {
      await close();
      throw Object.assign(new Error(portError(err, opts)), { code: err.code });
    }
    // After a clean start, an error means the socket died: say so and stop.
    udp.on('error', (err) => { log(`UDP error: ${err.message}`); bridge.stop(); });
    server.on('error', (err) => log(`HTTP error: ${err.message}`));
    bridge.running = true;
    log(`OSC in:  udp://${opts.oscHost}:${opts.oscPort}`);
    log(`Page:    http://localhost:${opts.httpPort}/`);
    timer = setInterval(() => {
      bridge.emit('stats', snapshot(statsEvery / 1000));
      packets = 0; bytes = 0;
    }, statsEvery);
    timer.unref();
    bridge.emit('state', true);
  };

  async function close() {
    clearInterval(timer); timer = null;
    const u = udp, w = wss, s = server;
    udp = wss = server = null;
    if (u) await new Promise((r) => { try { u.close(r); } catch { r(); } });
    if (w) for (const ws of w.clients) ws.terminate();
    if (w) await new Promise((r) => w.close(() => r()));
    if (s) {
      s.closeAllConnections?.();
      if (s.listening) await new Promise((r) => s.close(() => r()));
    }
  }

  bridge.stop = async () => {
    if (!bridge.running) return;
    bridge.running = false;
    await close();
    log('bridge stopped');
    bridge.emit('state', false);
  };

  return bridge;
}
