// The ReVuzzJS relay: runs on the server and hands the bridge's /stream on to every viewer, so the
// Windows PC sends the sound and data once however many people watch.
//
//   viewers ── nginx :443 /stream ──> this relay ──one WebSocket──> 127.0.0.1:8090/stream
//                                     (127.0.0.1:8091)              (the bridge: an SSH tunnel's end,
//                                                                    or ws://10.77.0.2:8080/stream
//                                                                    over the WireGuard link)
//
// It only ever reads from the bridge's /stream, the same address a viewer would use, and it ignores
// whatever a viewer sends, so it gives viewers no way to the sound sender or to anything that
// changes the app. Frames are passed on untouched (public/sync.js has the format); the two text
// frames a newcomer needs, the app's state and whether sound is being sent, are kept and sent to
// each viewer as they join. The relay connects to the bridge when the first viewer arrives and
// lets go a little after the last one leaves, so an empty room costs the PC nothing.
//
//   node relay.mjs [--port 8091] [--host 127.0.0.1] [--upstream ws://127.0.0.1:8090/stream] [--max 2000]
//
// setup.sh installs this as the revuzz-relay service. `ws` comes from the repo's node_modules, or
// from Debian's node-ws package on the server. `npm test` covers it (test/relay.test.js).

import http from 'node:http';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { WebSocket, WebSocketServer } = createRequire(import.meta.url)('ws');

export const RELAY_DEFAULTS = {
  host: '127.0.0.1', port: 8091, upstream: 'ws://127.0.0.1:8090/stream',
  max: 2000,              // viewers at once; more are turned away
  linger: 10000,          // ms the bridge connection is kept after the last viewer leaves
  retry: 1000,            // ms between tries while the bridge cannot be reached
  ping: 30000,            // ms between checks that each viewer is still there
  bridgePing: 5000,       // ms between checks that the bridge is still there: a PC that went to sleep
                          // or lost its network closes nothing, it just stops answering
  skipAbove: 1024 * 1024, // bytes waiting for one viewer above which sound and data are skipped for them
  dropAbove: 8 * 1024 * 1024, // ... and above which that viewer is disconnected
};

const NO_SOUND = JSON.stringify({ sync: 1, audio: null });

// Which of the two kept text frames this is: 'live' (the app's state), 'sync' (sound on or off), or null.
function kindOf(text) {
  try {
    const m = JSON.parse(text);
    return m && m.live === 1 ? 'live' : m && m.sync === 1 ? 'sync' : null;
  } catch { return null; }
}

export function createRelay(options = {}) {
  const opts = { ...RELAY_DEFAULTS, ...options };
  const relay = new EventEmitter();
  const log = (line) => relay.emit('log', line);
  let server = null, wss = null, up = null, upOpen = false, wasOpen = false;
  let retryTimer = null, lingerTimer = null, pingTimer = null, reportTimer = null, bridgeTimer = null;
  let kept = {};                                        // { live, sync }: the newest of each, as text
  let reported = -1, frames = 0, skipped = 0;

  const viewers = () => (wss ? wss.clients.size : 0);

  // Tell the bridge how many are watching, so the app can show it (at most once a second).
  function report() {
    if (reportTimer || !upOpen) return;
    reportTimer = setTimeout(() => {
      reportTimer = null;
      const n = viewers();
      if (upOpen && n !== reported) { reported = n; up.send(JSON.stringify({ relay: 1, viewers: n })); }
    }, reported < 0 ? 0 : 1000);
  }

  function toViewers(data, binary) {
    for (const ws of wss.clients) {
      if (ws.readyState !== 1) continue;
      if (ws.bufferedAmount > opts.dropAbove) { ws.terminate(); continue; }
      // Skip rather than queue for a viewer who has fallen behind: their page rides out the gap.
      if (binary && ws.bufferedAmount > opts.skipAbove) { skipped++; continue; }
      ws.send(data, { binary });
    }
  }

  function connect() {
    clearTimeout(retryTimer); retryTimer = null;
    if (up || !wss || !viewers()) return;
    const ws = up = new WebSocket(opts.upstream, { perMessageDeflate: false, handshakeTimeout: 5000 });
    ws.on('open', () => {
      upOpen = wasOpen = true; reported = -1;
      log('bridge connected');
      report();
      // Ask now and then whether the bridge is still there, and let go of one that did not answer.
      let answered = true;
      ws.on('pong', () => { answered = true; });
      clearInterval(bridgeTimer);
      bridgeTimer = setInterval(() => {
        if (ws !== up) return;
        if (!answered) { log('bridge stopped answering'); ws.terminate(); return; }
        answered = false;
        ws.ping();
      }, opts.bridgePing);
      bridgeTimer.unref();
    });
    ws.on('message', (data, isBinary) => {
      if (ws !== up || !wss) return;
      if (isBinary) { frames++; toViewers(data, true); return; }
      const text = data.toString(), kind = kindOf(text);
      if (kind) kept[kind] = text;
      toViewers(text, false);
    });
    ws.on('error', () => {});
    ws.on('close', () => {
      if (ws !== up) return;
      up = null; upOpen = false;
      clearInterval(bridgeTimer); bridgeTimer = null;
      if (wasOpen) {
        log('bridge gone');
        wasOpen = false;
        // The app's state stays as it was; the sound has stopped until the bridge is back.
        if (kept.sync && kept.sync !== NO_SOUND && wss) toViewers(NO_SOUND, false);
        delete kept.sync;
      }
      if (wss && viewers()) retryTimer = setTimeout(connect, opts.retry);
    });
  }

  function disconnect() {
    clearTimeout(retryTimer); retryTimer = null;
    clearTimeout(reportTimer); reportTimer = null;
    clearInterval(bridgeTimer); bridgeTimer = null;
    const ws = up;
    up = null; upOpen = false; wasOpen = false;
    kept = {};
    if (ws) { ws.removeAllListeners('close'); ws.on('error', () => {}); ws.terminate(); log('bridge let go: nobody is watching'); }
  }

  function onViewer(ws, req) {
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('message', () => {});                         // viewers only listen
    ws.on('error', () => {});
    ws.on('close', () => {
      log(`viewer left, ${viewers()} watching`);
      report();
      if (wss && !viewers()) { clearTimeout(lingerTimer); lingerTimer = setTimeout(() => { if (!viewers()) disconnect(); }, opts.linger); }
    });
    log(`viewer connected (${req.headers['x-forwarded-for'] ?? req.socket.remoteAddress}), ${viewers()} watching`);
    clearTimeout(lingerTimer); lingerTimer = null;
    if (kept.live) ws.send(kept.live);
    if (kept.sync) ws.send(kept.sync);
    connect();
    report();
  }

  relay.options = opts;
  relay.running = false;
  relay.stats = () => ({ viewers: viewers(), bridge: upOpen, frames, skipped });

  relay.start = async () => {
    if (relay.running) return;
    // Anything but the stream is nginx's business; this answers so a mistake is easy to see.
    server = http.createServer((req, res) => {
      if (req.url === '/relay/health') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify(relay.stats()));
        return;
      }
      res.writeHead(404).end('not found');
    });
    wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
    wss.on('connection', onViewer);
    server.on('upgrade', (req, socket, head) => {
      let pathname = '';
      try { pathname = new URL(req.url, 'http://x').pathname; } catch {}
      if (pathname !== '/stream') { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
      if (viewers() >= opts.max) { socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); return; }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(opts.port, opts.host, () => { server.off('error', reject); resolve(); });
      });
    } catch (err) {
      server = wss = null;
      throw err;
    }
    pingTimer = setInterval(() => {
      for (const ws of wss.clients) {
        if (!ws.alive) { ws.terminate(); continue; }
        ws.alive = false;
        ws.ping();
      }
    }, opts.ping);
    pingTimer.unref();
    relay.running = true;
    log(`relay: viewers on http://${opts.host}:${opts.port}/stream, bridge at ${opts.upstream}`);
  };

  relay.stop = async () => {
    if (!relay.running) return;
    relay.running = false;
    clearInterval(pingTimer); clearTimeout(lingerTimer);
    pingTimer = lingerTimer = null;
    const w = wss, s = server;
    wss = server = null;
    disconnect();
    for (const ws of w.clients) ws.terminate();
    await new Promise((r) => w.close(() => r()));
    s.closeAllConnections?.();
    await new Promise((r) => s.close(() => r()));
    log('relay stopped');
  };

  return relay;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (name, def) => {
    const i = process.argv.indexOf('--' + name);
    return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
  };
  const relay = createRelay({
    host: arg('host', RELAY_DEFAULTS.host),
    port: Number(arg('port', RELAY_DEFAULTS.port)),
    upstream: arg('upstream', RELAY_DEFAULTS.upstream),
    max: Number(arg('max', RELAY_DEFAULTS.max)),
  });
  relay.on('log', (line) => console.log(line));
  setInterval(() => {
    const s = relay.stats();
    if (s.viewers) console.log(`${s.viewers} watching, bridge ${s.bridge ? 'connected' : 'not reachable'}, ${s.skipped} frames skipped for slow viewers`);
  }, 60000).unref();
  relay.start().catch((err) => { console.error(err.message); process.exit(1); });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => relay.stop().then(() => process.exit(0)));
}
