import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import '../app/guide.js';
import { cleanConfig } from '../app/config.js';
import { createTestSignal, signalAt, newSignalState } from '../lib/testsignal.js';
import { decodePacket } from '../public/osc.js';

const guideSteps = globalThis.guideSteps;
const base = (over = {}) => ({ running: true, error: '', config: cleanConfig(null), stats: { packets: 0, seconds: 1, senders: [] },
  signal: { on: false, ports: [] }, project: { name: null, path: null }, output: { open: false }, ...over });
const step = (st, key) => guideSteps(st).find((s) => s.key === key);

test('a stopped bridge is the first thing to do, and says why it stopped', () => {
  const st = base({ running: false, error: 'UDP port 9000 is taken', stats: null });
  const [bridge, osc, , output] = guideSteps(st);
  assert.equal(bridge.done, false);
  assert.equal(bridge.hint, 'UDP port 9000 is taken');
  assert.deepEqual(bridge.action, { label: 'Start', request: 'bridge-toggle' });
  assert.equal(osc.done, false);
  assert.equal(osc.action, null);                                // nothing to play a test signal to
  assert.equal(output.action.disabled, true);
});

test('no OSC yet: where ReBuzz should send, and the test signal to try instead', () => {
  const osc = step(base(), 'osc');
  assert.equal(osc.done, false);
  assert.match(osc.hint, /Nothing on UDP port 9000 yet/);
  assert.match(osc.hint, /"Port \+" at 0/);
  assert.deepEqual(osc.action, { label: 'Play test signal', request: 'signal-toggle' });
  assert.match(step(base({ config: cleanConfig({ oscPort: 9003 }) }), 'osc').hint, /port 9003 \(their "Port \+" at 3\)/);
  assert.doesNotMatch(step(base({ config: cleanConfig({ oscPort: 7000 }) }), 'osc').hint, /Port \+/);
});

test('OSC that stopped is told apart from OSC that never came', () => {
  const osc = step(base({ stats: { packets: 0, seconds: 1, senders: ['192.168.1.20:51000'] } }), 'osc');
  assert.match(osc.hint, /earlier: 192\.168\.1\.20:51000/);
  assert.match(osc.hint, /Is the song playing/);
});

test('OSC arriving ticks the step and names the sender, but not the test signal as one', () => {
  const live = step(base({ stats: { packets: 250, seconds: 1, senders: ['127.0.0.1:50000'] } }), 'osc');
  assert.equal(live.done, true);
  assert.equal(live.hint, '250 packets a second from 127.0.0.1:50000.');
  assert.equal(live.action, null);
  const test = step(base({ stats: { packets: 250, seconds: 1, senders: ['127.0.0.1:40001', '127.0.0.1:40002'] }, signal: { on: true, ports: [40001, 40002] } }), 'osc');
  assert.equal(test.done, true);
  assert.equal(test.title, 'The test signal is playing');
  assert.deepEqual(test.action, { label: 'Stop test signal', request: 'signal-toggle' });
});

test('project and output steps', () => {
  assert.deepEqual(step(base(), 'project').action, { label: 'Open…', request: 'project-open' });
  const open = step(base({ project: { name: 'sprawl.revuzz', path: 'C:\\songs\\sprawl.revuzz' } }), 'project');
  assert.equal(open.done, true);
  assert.equal(open.hint, 'C:\\songs\\sprawl.revuzz');
  assert.deepEqual(step(base(), 'output').action, { label: 'Open', request: 'output-open', disabled: false });
  assert.equal(step(base({ output: { open: true } }), 'output').done, true);
  assert.ok(guideSteps(base({ stats: { packets: 9, seconds: 1, senders: [] }, project: { name: 'a.revuzz' }, output: { open: true } })).every((s) => s.done));
});

test('the Getting started setting defaults to on and is kept', () => {
  assert.equal(cleanConfig(null).guide, true);
  assert.equal(cleanConfig({ guide: false }).guide, false);
  assert.equal(cleanConfig({ guide: 'no' }).guide, true);
});

test('the test signal is what ReBuzz would send: a beat, a tap and the transport', () => {
  const state = newSignalState();
  const a = signalAt(0, state, { bpm: 120, bands: 8 });
  assert.equal(Object.fromEntries(a.tap)['/rebuzz/tap/master/onset'], 1);          // a beat lands at zero
  assert.equal(a.tap.length, 2 + 1 + 8 + 1);
  const d = Object.fromEntries(signalAt(0.25, state, { bpm: 120 }).data);
  assert.equal(d['/rebuzz/song/beat'], 0.5);
  assert.equal(d['/rebuzz/song/bpm'], 120);
  assert.equal(d['/rebuzz/song/playing'], 1);
  assert.equal(signalAt(1, newSignalState(), { bands: 0 }).tap.length, 4);
});

test('the test signal sends both bundles to the port, from the ports it says, and stops', async () => {
  const sock = dgram.createSocket('udp4');
  await new Promise((r) => sock.bind(0, '127.0.0.1', r));
  const seen = new Set(), from = new Set();
  sock.on('message', (msg, rinfo) => { from.add(rinfo.port); decodePacket(msg, (addr) => seen.add(addr)); });
  const signal = createTestSignal({ port: sock.address().port });
  await signal.start();
  assert.equal(signal.running, true);
  assert.equal(signal.ports.length, 2);
  await new Promise((r) => setTimeout(r, 120));
  const ports = [...signal.ports];
  signal.stop();
  assert.equal(signal.running, false);
  assert.ok(seen.has('/rebuzz/tap/master/rms') && seen.has('/rebuzz/song/beat') && seen.has('/rebuzz/param/filter/cutoff'));
  assert.deepEqual([...from].sort(), ports.sort());
  const n = seen.size;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(seen.size, n);
  sock.close();
});
