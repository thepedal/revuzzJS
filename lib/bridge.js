// The ReVuzzJS bridge as a module: OSC in over UDP, every datagram forwarded unchanged as one
// binary WebSocket frame to each connected browser, and the page served over HTTP.
// bridge.js (npm start) and the desktop app (app/main.js) both run this.
//
//   const bridge = createBridge({ oscPort: 9000, httpPort: 8080 });   // threeDir: where three.js is, if not node_modules
//                                                                      // extra(path, res): answer a request yourself, return true
//                                                                      // hello(): a text frame for a browser that just connected
//   bridge.broadcast(text): a text frame to every browser. OSC is binary frames, so the page tells them apart.
//
// Three WebSockets on the page's port:
//   /osc      every OSC datagram as it arrives, for pages on this computer or network (as before)
//   /stream   the same datagrams and the sound, each stamped with a time on one shared timeline, for
//             pages that play both back in step a moment later (/watch; public/sync.js has the format).
//             A relay on a server (deploy/watch/relay.mjs) is one such connection that hands the
//             stream on to many viewers; it says how many, as { relay: 1, viewers }, for the count.
//   /send     where the sound comes in: the sender page (public/send.html) on this computer, which
//             must show the key in bridge.sendUrl. One sender at a time.
//   bridge.on('log', (line) => ...); bridge.on('stats', (s) => ...);
//   await bridge.start();  ...  await bridge.stop();

import dgram from 'node:dgram';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { KIND_DATA, KIND_AUDIO, stamp, syncMessage } from '../public/sync.js';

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

const PASS_MAX = 16 * 1024;            // bytes of a note one local page passes to the others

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
  let streams = null, sendWss = null, sender = null;
  let packets = 0, bytes = 0, totalPackets = 0, audioBytes = 0;
  const senders = new Set();
  const sendKey = opts.sendKey ?? crypto.randomBytes(12).toString('hex');

  // The shared timeline: seconds since `base` (this computer's clock, in ms), which is when the
  // bridge started until a sender says when its sound's time zero was. `offset` (seconds) is the
  // sender's trim: how much later than its OSC values the same moment's sound was captured.
  const wall = () => performance.timeOrigin + performance.now();
  let base = wall(), offset = 0, audio = null;
  const toStreams = (frame, binary) => {
    for (const ws of streams.clients) if (ws.readyState === 1 && (!binary || ws.bufferedAmount < 1024 * 1024)) ws.send(frame, { binary });
  };
  const sync = () => syncMessage(audio);

  function fromSender(ws, data, isBinary) {
    if (isBinary) {                                              // 8 bytes of media time, then one Opus packet
      if (!audio || data.length < 9 || data.length > 4000) return;
      audioBytes += data.length - 8;
      toStreams(stamp(KIND_AUDIO, data.readDoubleBE(0), data.subarray(8)), true);
      return;
    }
    let m;
    try { m = JSON.parse(data.toString()); } catch { return; }
    if (Number.isFinite(m?.base)) base = m.base;
    if (Number.isFinite(m?.offset)) offset = Math.max(-2, Math.min(2, m.offset));
    if ('audio' in (m ?? {})) {
      const a = m.audio;
      audio = a && a.codec === 'opus' && a.rate === 48000 && (a.channels === 1 || a.channels === 2)
        ? { codec: 'opus', rate: 48000, channels: a.channels, kbps: Number(a.kbps) || 0 } : null;
      log(audio ? `sound: sending Opus, ${audio.channels} ch, ${audio.kbps} kb/s` : 'sound: stopped');
      toStreams(sync(), false);
    }
  }

  function serve(req, res) {
    let url;
    try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
    catch { res.writeHead(400).end('bad request'); return; }
    if (opts.extra?.(url, res, req)) return;                     // the desktop app's own pages (an opened project)
    if (url === '/' || url === '/watch') url = '/index.html';   // /watch: the same page, playing in step with the sound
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

  // The sound may only come from this computer, from the page that was given the key. A request
  // that came through a proxy or tunnel arrives from this computer too, so those are refused.
  function isLocal(req) {
    const from = req.socket.remoteAddress ?? '';
    return (from === '127.0.0.1' || from === '::1' || from === '::ffff:127.0.0.1') && !req.headers['x-forwarded-for'] && !req.headers.forwarded;
  }
  function maySend(req, url) {
    const local = isLocal(req);
    const key = Buffer.from(String(url.searchParams.get('key') ?? '')), want = Buffer.from(sendKey);
    return local &&
      key.length === want.length && crypto.timingSafeEqual(key, want);
  }

  // Everyone on /stream; a relay counts as the viewers it says it has.
  const watching = () => {
    let n = 0;
    if (streams) for (const ws of streams.clients) n += ws.relayViewers ?? 1;
    return n;
  };

  // Servers passing the stream on (deploy/watch/relay.mjs). One is only connected while someone watches.
  const relays = () => {
    let n = 0;
    if (streams) for (const ws of streams.clients) if (ws.relayViewers !== undefined) n++;
    return n;
  };

  const snapshot = (seconds) => ({
    packets, bytes, seconds, totalPackets,
    browsers: wss ? wss.clients.size : 0, senders: [...senders],
    watchers: watching(), relays: relays(), audio: !!audio, audioBytes,
  });

  bridge.options = opts;
  bridge.running = false;
  bridge.stats = () => snapshot(0);
  bridge.broadcast = (text) => {
    for (const set of [wss, streams]) if (set) for (const ws of set.clients) if (ws.readyState === 1) ws.send(String(text));
  };
  // The sender page's address, key included. Only pages on this computer are let in with it.
  bridge.sendUrl = `http://localhost:${opts.httpPort}/send.html?key=${sendKey}`;

  bridge.start = async () => {
    if (bridge.running) return;
    packets = bytes = totalPackets = audioBytes = 0;
    senders.clear();
    base = wall(); offset = 0; audio = null;
    try {
      server = http.createServer(serve);
      wss = new WebSocketServer({ noServer: true });
      streams = new WebSocketServer({ noServer: true, maxPayload: 1024 });
      sendWss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
      wss.on('connection', (ws, req) => {
        log(`browser connected (${req.socket.remoteAddress}), ${wss.clients.size} open`);
        ws.on('close', () => log(`browser left, ${wss ? wss.clients.size : 0} open`));
        ws.on('error', () => {});
        // Pages on this computer may pass each other short notes: the desktop app's control window
        // and its output window, which runs as a process of its own and shares nothing else with
        // it (the readout, a slider as it moves). { "pass": name, "data": ... } goes to the other
        // pages on this computer as it came. Nothing from another computer is listened to or told.
        ws.local = isLocal(req);
        ws.on('message', (data, isBinary) => {
          if (isBinary || !ws.local || data.length > PASS_MAX) return;
          const text = data.toString();
          if (!text.startsWith('{"pass":"')) return;
          for (const other of wss.clients) if (other !== ws && other.local && other.readyState === 1) other.send(text);
        });
        const hello = opts.hello?.();
        if (typeof hello === 'string') ws.send(hello);
      });
      streams.on('connection', (ws, req) => {
        log(`viewer connected (${req.socket.remoteAddress}), ${watching()} watching`);
        ws.on('close', () => log(`${ws.relayViewers === undefined ? 'viewer' : 'relay'} left, ${watching()} watching`));
        ws.on('error', () => {});
        ws.on('message', (data, isBinary) => {                   // only a relay's head count is listened to
          if (isBinary) return;
          let m;
          try { m = JSON.parse(data.toString()); } catch { return; }
          if (m?.relay !== 1 || !Number.isFinite(m.viewers)) return;
          if (ws.relayViewers === undefined) log('that viewer is a relay: it passes the stream on to its own viewers');
          ws.relayViewers = Math.max(0, Math.min(1e6, Math.floor(m.viewers)));
        });
        const hello = opts.hello?.();
        if (typeof hello === 'string') ws.send(hello);
        ws.send(sync());
      });
      sendWss.on('connection', (ws) => {
        sender?.close(4000, 'another sender took over');
        sender = ws;
        log('sound: sender page connected');
        ws.on('message', (data, isBinary) => { if (ws === sender) fromSender(ws, data, isBinary); });
        ws.on('error', () => {});
        ws.on('close', () => {
          if (ws !== sender) return;
          sender = null;
          if (audio) { audio = null; log('sound: sender page left'); if (streams) toStreams(sync(), false); }
        });
      });
      server.on('upgrade', (req, socket, head) => {
        let url;
        try { url = new URL(req.url, 'http://x'); } catch { socket.destroy(); return; }
        const to = url.pathname === '/osc' ? wss : url.pathname === '/stream' ? streams
          : url.pathname === '/send' && maySend(req, url) ? sendWss : null;
        if (!to) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
        to.handleUpgrade(req, socket, head, (ws) => to.emit('connection', ws, req));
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
        if (streams.clients.size) toStreams(stamp(KIND_DATA, (wall() - base) / 1000 + offset, msg), true);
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
    log(`Watch:   http://localhost:${opts.httpPort}/watch  (sound and picture in step, a moment behind)`);
    timer = setInterval(() => {
      bridge.emit('stats', snapshot(statsEvery / 1000));
      packets = 0; bytes = 0; audioBytes = 0;
    }, statsEvery);
    timer.unref();
    bridge.emit('state', true);
  };

  async function close() {
    clearInterval(timer); timer = null;
    const u = udp, sets = [wss, streams, sendWss], s = server;
    udp = wss = streams = sendWss = server = null;
    sender = null; audio = null;
    if (u) await new Promise((r) => { try { u.close(r); } catch { r(); } });
    for (const w of sets) {
      if (!w) continue;
      for (const ws of w.clients) ws.terminate();
      await new Promise((r) => w.close(() => r()));
    }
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
