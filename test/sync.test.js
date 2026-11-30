import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { WebSocket } from 'ws';
import { createBridge } from '../lib/bridge.js';
import { KIND_DATA, KIND_AUDIO, stamp, parseFrame, parseSync, syncMessage, Timeline, DataQueue, BaseEstimator } from '../public/sync.js';

const OSC = 41000 + (process.pid % 500), HTTP = OSC + 1000;
const once = (em, ev) => new Promise((r) => em.once(ev, r));
const ab = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);

test('a stamped frame comes back as it went in', () => {
  const f = parseFrame(ab(stamp(KIND_AUDIO, 12.345, Buffer.from([1, 2, 3]))));
  assert.equal(f.kind, KIND_AUDIO);
  assert.equal(f.m, 12.345);
  assert.deepEqual([...f.payload], [1, 2, 3]);
  assert.equal(parseFrame(ab(Buffer.from([9, 0, 0, 0, 0, 0, 0, 0, 0, 1]))), null);   // not a kind we know
  assert.equal(parseFrame(new ArrayBuffer(4)), null);
  assert.deepEqual(parseSync(syncMessage({ codec: 'opus' })), { sync: 1, audio: { codec: 'opus' } });
  assert.equal(parseSync('{"live":1}'), null);
});

test('the timeline plays everything one delay late and keeps packets end to end', () => {
  const t = new Timeline({ delay: 1 });
  assert.equal(t.playhead(5), null);
  assert.equal(t.at(100, 5), 6);                     // first packet: a delay from now
  assert.equal(t.at(100.25, 5.3), 6.25);             // arrived late, still plays right after the first
  assert.equal(t.at(100.5, 5.01), 6.5);            // arrived early, likewise
  assert.equal(t.playhead(6.25), 100.25);
  assert.equal(t.resyncs, 0);
});

test('the timeline starts afresh after a stall, a restart or drift', () => {
  const t = new Timeline({ delay: 1, slack: 1 });
  t.at(100, 5);
  assert.equal(t.at(100.5, 7), 8);                   // would have played at 6.5, which has passed
  assert.equal(t.resyncs, 1);
  assert.equal(t.at(0, 7.1), 8.1);                   // the sender started again from zero
  assert.equal(t.resyncs, 2);
  assert.equal(t.at(3.2, 7.2), 8.2);                 // 3.1 s ahead of the clock: too much buffered
  assert.equal(t.resyncs, 3);
});

test('queued datagrams come out when the playhead reaches them', () => {
  const q = new DataQueue(3);
  for (const m of [1, 2, 3]) q.push(m, m);
  const got = [];
  assert.equal(q.drain(0.5, (p) => got.push(p)), 0);
  assert.equal(q.drain(2, (p) => got.push(p)), 2);
  assert.deepEqual(got, [1, 2]);
  for (const m of [4, 5, 6]) q.push(m, m);           // over the limit: the oldest goes
  assert.equal(q.length, 3);
  assert.equal(q.dropped, 1);
  q.drain(10, (p) => got.push(p));
  assert.deepEqual(got, [1, 2, 4, 5, 6]);
});

test('the sender finds when its sound started from late readings', () => {
  const e = new BaseEstimator(4000);
  // Sound started at 1000 ms; blocks arrive 12, 3 and 30 ms late.
  e.add(1000 + 10 + 12, 0.010);
  e.add(1000 + 20 + 3, 0.020);
  assert.equal(e.add(1000 + 30 + 30, 0.030), 1003);
  // The sound card runs slow: later the least hold-up reads 1010, and the estimate follows.
  for (let i = 0; i < 12; i++) e.add(1000 + 1000 * (i + 1) + 10, i + 1);
  assert.equal(e.value, 1010);
});

test('the bridge stamps OSC for /stream, lets the keyed sender in, and passes its sound on', async () => {
  const bridge = createBridge({ oscHost: '127.0.0.1', oscPort: OSC, httpPort: HTTP, hello: () => '{"live":1}' });
  await bridge.start();
  try {
    assert.equal((await fetch(`http://127.0.0.1:${HTTP}/watch`)).status, 200);

    const viewer = new WebSocket(`ws://127.0.0.1:${HTTP}/stream`);
    viewer.binaryType = 'arraybuffer';
    const texts = [], frames = [];
    viewer.on('message', (d, bin) => (bin ? frames : texts).push(bin ? parseFrame(d) : d.toString()));
    await once(viewer, 'open');
    const until = async (fn) => { for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(fn()); };
    await until(() => texts.length === 2);
    assert.deepEqual(texts, ['{"live":1}', syncMessage(null)]);

    // The sender's door: no key, a wrong key, or a request that came through a proxy stay out.
    for (const [q, headers] of [['', {}], ['?key=nope', {}], [new URL(bridge.sendUrl).search, { 'X-Forwarded-For': '203.0.113.9' }]]) {
      const bad = new WebSocket(`ws://127.0.0.1:${HTTP}/send${q}`, { headers });
      const err = await once(bad, "error");
      assert.match(err.message, /403/);
    }
    const sender = new WebSocket(`ws://127.0.0.1:${HTTP}/send${new URL(bridge.sendUrl).search}`);
    await once(sender, 'open');

    // Sound that started two seconds ago, by this computer's clock; OSC that arrives now is 2 s in.
    const base = performance.timeOrigin + performance.now() - 2000;
    sender.send(JSON.stringify({ base, offset: 0.25, audio: { codec: 'opus', rate: 48000, channels: 2, kbps: 96 } }));
    await until(() => texts.length === 3);
    assert.deepEqual(parseSync(texts[2]).audio, { codec: 'opus', rate: 48000, channels: 2, kbps: 96 });

    const packet = Buffer.alloc(8 + 3);
    packet.writeDoubleBE(1.98, 0); packet.set([7, 8, 9], 8);
    sender.send(packet);
    const udp = dgram.createSocket('udp4');
    udp.send(Buffer.from('/x\0\0,f\0\0\0\0\0\0'), OSC, '127.0.0.1');
    await until(() => frames.length === 2);
    udp.close();
    const audio = frames.find((f) => f.kind === KIND_AUDIO), data = frames.find((f) => f.kind === KIND_DATA);
    assert.equal(audio.m, 1.98);
    assert.deepEqual([...audio.payload], [7, 8, 9]);
    assert.equal(Buffer.from(data.payload).toString('latin1').slice(0, 2), '/x');
    assert.ok(data.m > 2.25 && data.m < 2.75, `media time ${data.m}`);          // two seconds in, plus the trim
    assert.equal(bridge.stats().watchers, 1);
    assert.equal(bridge.stats().audio, true);

    sender.close();                                    // the sender going away is told to viewers
    await until(() => texts.length === 4);
    assert.equal(parseSync(texts[3]).audio, null);
    viewer.close();
  } finally { await bridge.stop(); }
});
