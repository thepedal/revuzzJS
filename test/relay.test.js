import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { WebSocket, WebSocketServer } from 'ws';
import { createBridge } from '../lib/bridge.js';
import { createRelay } from '../deploy/watch/relay.mjs';
import { KIND_DATA, KIND_AUDIO, parseFrame, parseSync } from '../public/sync.js';

const OSC = 41000 + (process.pid % 500), HTTP = OSC + 1000, RELAY = OSC + 2000;
const once = (em, ev) => new Promise((r) => em.once(ev, r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 3000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (fn()) return;
  assert.fail(`timed out waiting for ${what}`);
}
const datagram = (name) => Buffer.from(`/${name}\0\0\0\0\0`.slice(0, 8) + ',f\0\0\0\0\0\0', 'latin1');
function osc(name, port) {
  const udp = dgram.createSocket('udp4');
  udp.send(datagram(name), port, '127.0.0.1', () => udp.close());
}
// A viewer: everything it was sent, text and binary apart.
async function viewer(port, path = '/stream') {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  const v = { ws, texts: [], frames: [] };
  ws.on('message', (data, isBinary) => {
    if (isBinary) v.frames.push(parseFrame(data.buffer.slice(data.byteOffset, data.byteOffset + data.length)));
    else v.texts.push(data.toString());
  });
  await once(ws, 'open');
  return v;
}
const names = (v) => v.frames.filter((f) => f.kind === KIND_DATA).map((f) => Buffer.from(f.payload).toString('latin1').slice(0, 3));

async function pair(n, extra = {}) {
  const bridge = createBridge({ oscHost: '127.0.0.1', oscPort: OSC + n, httpPort: HTTP + n, sendKey: 'k', hello: () => '{"live":1,"scene":"tunnel"}' });
  const relay = createRelay({ port: RELAY + n, upstream: `ws://127.0.0.1:${HTTP + n}/stream`, retry: 30, linger: 80, ...extra });
  await bridge.start();
  await relay.start();
  return { bridge, relay, osc: (name) => osc(name, OSC + n), port: RELAY + n, http: HTTP + n,
           stop: async () => { await relay.stop(); await bridge.stop(); } };
}

test('one connection to the bridge feeds every viewer of the relay the same frames', async () => {
  const p = await pair(0);
  const vs = [await viewer(p.port), await viewer(p.port), await viewer(p.port)];
  await until(() => vs.every((v) => v.texts.length >= 2), 'the state and sync frames');
  for (const v of vs) {
    assert.equal(v.texts[0], '{"live":1,"scene":"tunnel"}');
    assert.deepEqual(parseSync(v.texts[1]), { sync: 1, audio: null });
  }
  await until(() => p.bridge.stats().watchers === 3, 'the head count to reach the bridge');
  assert.equal(p.relay.stats().bridge, true);

  p.osc('a1'); await sleep(20); p.osc('a2');
  await until(() => vs.every((v) => v.frames.length === 2), 'two frames each');
  for (const v of vs) {
    assert.deepEqual(names(v), ['/a1', '/a2']);
    assert.deepEqual(v.frames.map((f) => f.m), vs[0].frames.map((f) => f.m));   // the bridge's stamps, untouched
  }
  assert.ok(vs[0].frames[1].m > vs[0].frames[0].m);

  vs[2].ws.close();
  await until(() => p.bridge.stats().watchers === 2, 'the count to drop', 4000);
  await p.stop();
});

test('someone who joins later is told the state and that sound is on, and gets the sound', async () => {
  const p = await pair(10);
  const first = await viewer(p.port);
  await until(() => first.texts.length >= 2, 'the first frames');
  const sender = new WebSocket(`ws://127.0.0.1:${p.http}/send?key=k`);
  await once(sender, 'open');
  sender.send(JSON.stringify({ base: Date.now(), audio: { codec: 'opus', rate: 48000, channels: 2, kbps: 96 } }));
  await until(() => first.texts.length >= 3, 'sound on');
  p.bridge.broadcast('{"live":1,"scene":"terrain"}');
  await until(() => first.texts.length >= 4, 'the new state');

  const late = await viewer(p.port);
  await until(() => late.texts.length >= 2, 'the kept frames');
  assert.equal(late.texts[0], '{"live":1,"scene":"terrain"}');
  assert.equal(parseSync(late.texts[1]).audio.kbps, 96);
  assert.equal(late.texts.length, 2);

  const packet = Buffer.alloc(8 + 40, 7);
  packet.writeDoubleBE(1.5, 0);
  sender.send(packet);
  await until(() => late.frames.length === 1 && first.frames.length === 1, 'the sound packet');
  assert.equal(late.frames[0].kind, KIND_AUDIO);
  assert.equal(late.frames[0].m, 1.5);
  assert.equal(late.frames[0].payload.length, 40);
  sender.close();
  await p.stop();
});

test('viewers of the relay can only listen', async () => {
  const p = await pair(20);
  const v = await viewer(p.port);
  await until(() => p.bridge.stats().watchers === 1, 'the count');
  // What a viewer says goes nowhere: not to other viewers, not to the bridge's count.
  const other = await viewer(p.port);
  await until(() => other.texts.length >= 2, 'frames');
  v.ws.send(JSON.stringify({ relay: 1, viewers: 500 }));
  v.ws.send(JSON.stringify({ sync: 1, audio: { codec: 'opus', rate: 48000, channels: 2, kbps: 1 } }));
  v.ws.send(Buffer.from([1, 2, 3]));
  await until(() => p.bridge.stats().watchers === 2, 'the count of two');
  await sleep(100);
  assert.equal(p.bridge.stats().watchers, 2);
  assert.equal(other.texts.length, 2);
  assert.equal(other.frames.length, 0);
  // The relay has no sender, no undelayed data and no pages.
  for (const path of ['/send?key=k', '/send', '/osc', '/']) {
    const ws = new WebSocket(`ws://127.0.0.1:${p.port}${path}`);
    const [err] = await once(ws, 'error').then((e) => [e]);
    assert.match(String(err.message), /403/, path);
  }
  for (const path of ['/', '/send.html', '/app/live.json']) assert.equal((await fetch(`http://127.0.0.1:${p.port}${path}`)).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${p.port}/stream`, { method: 'POST', body: 'x' })).status, 404);
  await p.stop();
});

test('viewers stay through a break in the bridge and carry on when it is back', async () => {
  const p = await pair(30);
  const v = await viewer(p.port);
  await until(() => v.texts.length >= 2, 'frames');
  const sender = new WebSocket(`ws://127.0.0.1:${p.http}/send?key=k`);
  await once(sender, 'open');
  sender.send(JSON.stringify({ audio: { codec: 'opus', rate: 48000, channels: 1, kbps: 64 } }));
  await until(() => v.texts.length >= 3, 'sound on');

  await p.bridge.stop();
  await until(() => v.texts.length >= 4, 'word that the sound stopped');
  assert.deepEqual(parseSync(v.texts[3]), { sync: 1, audio: null });
  assert.equal(v.ws.readyState, 1);
  assert.equal(p.relay.stats().bridge, false);

  await p.bridge.start();
  await until(() => p.relay.stats().bridge && v.texts.length >= 6, 'the bridge again');
  assert.equal(v.texts[4], '{"live":1,"scene":"tunnel"}');
  p.osc('b1');
  await until(() => v.frames.length === 1, 'a frame after the break');
  assert.deepEqual(names(v), ['/b1']);
  await p.stop();
});

test('a bridge that stops answering without closing (the PC asleep, the link down) is let go and tried again', async () => {
  // Stands in for the bridge: takes the connection and never answers a ping.
  const silent = new WebSocketServer({ port: HTTP + 50, autoPong: false });
  let connections = 0;
  silent.on('connection', (ws) => { connections++; ws.send('{"sync":1,"audio":{"codec":"opus"}}'); });
  await once(silent, 'listening');
  const relay = createRelay({ port: RELAY + 50, upstream: `ws://127.0.0.1:${HTTP + 50}/stream`, retry: 30, linger: 80, bridgePing: 40 });
  const logs = [];
  relay.on('log', (line) => logs.push(line));
  await relay.start();
  const v = await viewer(RELAY + 50);
  await until(() => connections >= 2, 'a second try at the bridge');
  assert.ok(logs.includes('bridge stopped answering'));
  await until(() => v.texts.some((t) => parseSync(t)?.audio === null), 'word that the sound stopped');
  assert.equal(v.ws.readyState, 1);
  await relay.stop();
  for (const ws of silent.clients) ws.terminate();
  await new Promise((r) => silent.close(r));
});

test('the relay lets the bridge go when nobody watches, and takes no more than its limit', async () => {
  const p = await pair(40, { max: 2 });
  assert.equal(p.bridge.stats().watchers, 0);                  // nobody yet: not connected at all
  await sleep(60);
  assert.equal(p.relay.stats().bridge, false);
  const a = await viewer(p.port), b = await viewer(p.port);
  await until(() => p.bridge.stats().watchers === 2, 'two');
  const c = new WebSocket(`ws://127.0.0.1:${p.port}/stream`);
  assert.match(String((await once(c, 'error')).message), /503/);
  a.ws.close(); b.ws.close();
  await until(() => !p.relay.stats().bridge && p.bridge.stats().watchers === 0, 'the bridge to be let go', 4000);
  // and it comes back for the next viewer, with the state
  const d = await viewer(p.port);
  await until(() => d.texts.length >= 2, 'frames again');
  assert.equal(d.texts[0], '{"live":1,"scene":"tunnel"}');
  await p.stop();
});
