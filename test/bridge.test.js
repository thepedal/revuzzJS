import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { WebSocket } from 'ws';
import { createBridge } from '../lib/bridge.js';

const OSC = 39000 + (process.pid % 500), HTTP = OSC + 1000;
const once = (em, ev) => new Promise((r) => em.once(ev, r));

test('bridge serves the page, forwards OSC, and can stop and start again', async () => {
  const bridge = createBridge({ oscHost: '127.0.0.1', oscPort: OSC, httpPort: HTTP });
  const logs = [];
  bridge.on('log', (l) => logs.push(l));
  for (let round = 0; round < 2; round++) {
    await bridge.start();
    assert.equal(bridge.running, true);
    const page = await fetch(`http://127.0.0.1:${HTTP}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /ReVuzzJS/);
    assert.equal((await fetch(`http://127.0.0.1:${HTTP}/three/build/three.module.js`)).status, 200);
    assert.equal((await fetch(`http://127.0.0.1:${HTTP}/..%2fpackage.json`)).status, 404);

    const ws = new WebSocket(`ws://127.0.0.1:${HTTP}/osc`);
    await once(ws, 'open');
    const got = once(ws, 'message');
    const udp = dgram.createSocket('udp4');
    udp.send(Buffer.from('/x\0\0,f\0\0\0\0\0\0'), OSC, '127.0.0.1');
    assert.equal((await got).toString('latin1').slice(0, 2), '/x');
    udp.close();
    assert.equal(bridge.stats().totalPackets, 1);
    assert.equal(bridge.stats().browsers, 1);

    const closed = once(ws, 'close');
    await bridge.stop();
    await closed;
    assert.equal(bridge.running, false);
    await assert.rejects(fetch(`http://127.0.0.1:${HTTP}/`));
  }
  assert.ok(logs.some((l) => l.startsWith('OSC sender seen')));
});

test('a taken port gives a readable error and leaves the bridge stopped', async () => {
  const a = createBridge({ oscHost: '127.0.0.1', oscPort: OSC + 2, httpPort: HTTP + 2 });
  const b = createBridge({ oscHost: '127.0.0.1', oscPort: OSC + 3, httpPort: HTTP + 2 });
  await a.start();
  await assert.rejects(b.start(), /Port \d+ is taken.*page port/);
  assert.equal(b.running, false);
  await a.stop();
  await b.start();          // the UDP socket from the failed start was released
  await b.stop();
});

test('a taken OSC port is reported too', async () => {
  const a = createBridge({ oscHost: '127.0.0.1', oscPort: OSC + 4, httpPort: HTTP + 4 });
  const b = createBridge({ oscHost: '127.0.0.1', oscPort: OSC + 4, httpPort: HTTP + 5 });
  await a.start();
  await assert.rejects(b.start(), /UDP port \d+ is taken/);
  await a.stop();
});

test('pages on this computer pass each other notes; a page that came through a proxy is left out', async () => {
  const port = HTTP + 20;
  const bridge = createBridge({ oscHost: '127.0.0.1', oscPort: OSC + 20, httpPort: port });
  await bridge.start();
  const open = async (headers) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/osc`, { headers }); await once(ws, 'open'); ws.got = []; ws.on('message', (d) => ws.got.push(d.toString())); return ws; };
  const a = await open(), b = await open(), far = await open({ 'x-forwarded-for': '203.0.113.9' });
  const note = JSON.stringify({ pass: 'perf', data: { want: 1 } });
  a.send(note);
  a.send('{"live":1}');                                       // not a note: not passed on
  a.send(JSON.stringify({ pass: 'perf', data: 'x'.repeat(20000) }));   // too long
  far.send(JSON.stringify({ pass: 'follow', data: { t: 'zoom', hold: 1 } }));   // not from this computer: not listened to
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(b.got, [note]);
  assert.deepEqual(a.got, []);                                // not back to the page that sent it
  assert.deepEqual(far.got, []);                              // and nothing is told to the far one
  for (const ws of [a, b, far]) ws.close();
  await bridge.stop();
});
