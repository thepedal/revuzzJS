import test from 'node:test';
import assert from 'node:assert/strict';
import { FrameStats, createGpuTimer, frameText, msText } from '../public/perf.js';

test('steady frames: the rate, and none missed', () => {
  const f = new FrameStats();
  for (let i = 0; i <= 60; i++) f.add(i * 1000 / 60);
  const r = f.read();
  assert.ok(Math.abs(r.fps - 60) < 0.01);
  assert.ok(Math.abs(r.ms - 16.667) < 0.01);
  assert.equal(r.dropped, 0);
  assert.equal(frameText(r), '60.0 fps · 16.7 ms');
});

test('a frame that takes three refreshes counts as two missed', () => {
  const f = new FrameStats();
  let t = 0;
  for (let i = 0; i < 40; i++) { f.add(t); t += i === 20 ? 50 : 1000 / 60; }
  const r = f.read();
  assert.equal(r.dropped, 2);
  assert.ok(Math.abs(r.worst - 50) < 1e-9);
  assert.match(frameText(r), /2 missed$/);
});

test('only the last two seconds count, and reset starts afresh', () => {
  const f = new FrameStats();
  let t = 0;
  for (let i = 0; i < 30; i++) { f.add(t); t += 100; }        // 10 fps for three seconds
  for (let i = 0; i < 240; i++) { f.add(t); t += 10; }        // then 100 fps
  assert.ok(Math.abs(f.read().fps - 100) < 0.01);
  assert.equal(frameText(f.read()), '100 fps · 10.0 ms');
  f.reset();
  assert.equal(f.read().fps, 0);
  assert.equal(frameText(f.read()), 'no frames yet');
  f.add(t); f.add(t + 20);
  assert.ok(Math.abs(f.read().fps - 50) < 0.01);
});

// A stand-in for WebGL2's timer queries: a result is ready `lag` polls after its query ended.
function fakeGl({ lag = 1, ext = true } = {}) {
  let id = 0, open = null, disjoint = false;
  const gl = {
    made: 0, deleted: 0, polls: 0, times: [],
    getExtension: (n) => (ext && n === 'EXT_disjoint_timer_query_webgl2' ? {} : null),
    createQuery() { gl.made++; return { id: ++id }; },
    deleteQuery() { gl.deleted++; },
    beginQuery(target, q) { assert.equal(open, null, 'one query at a time'); open = q; },
    endQuery() { assert.ok(open, 'a query is open'); open.ns = gl.times.shift() ?? 0; open.at = gl.polls; open = null; },
    getParameter() { const d = disjoint; disjoint = false; gl.polls++; return d; },
    getQueryParameter: (q, what) => (what === 0x8867 ? gl.polls - q.at > lag : q.ns),
    spoil() { disjoint = true; },
  };
  return gl;
}

test('no timer queries: no timer', () => {
  assert.equal(createGpuTimer(fakeGl({ ext: false })), null);
  assert.equal(createGpuTimer({}), null);
});

test('parts are timed one at a time and come back smoothed, by name', () => {
  const gl = fakeGl();
  const t = createGpuTimer(gl);
  const frame = (a, b) => { gl.times.push(a * 1e6, b * 1e6); t.begin('plasma'); t.begin('bloom'); t.poll(); };
  frame(2, 8);
  assert.equal(t.ms('plasma'), undefined);                    // not back yet
  frame(2, 8); frame(2, 8);
  assert.equal(t.ms('plasma'), 2);
  assert.equal(t.ms('bloom'), 8);
  frame(4, 8); frame(4, 8); frame(4, 8);
  assert.ok(t.ms('plasma') > 2 && t.ms('plasma') < 4);        // eased towards the new time
  assert.ok(gl.made <= 6, 'queries are used again');
});

test('the same name twice in a frame adds up, and frames that come back together stay apart', () => {
  const gl = fakeGl({ lag: 3 });
  const t = createGpuTimer(gl);
  for (let i = 0; i < 6; i++) { gl.times.push(1e6, 2e6); t.begin('light'); t.begin('light'); t.poll(); }
  assert.ok(Math.abs(t.ms('light') - 3) < 1e-9);
});

test('an interrupted GPU spoils what was waiting; a part no longer drawn is forgotten', () => {
  const gl = fakeGl();
  const t = createGpuTimer(gl);
  gl.times.push(5e6); t.begin('a'); gl.spoil(); t.poll();
  t.poll(); t.poll();
  assert.equal(t.ms('a'), undefined);
  assert.equal(t.waiting, 0);
  gl.times.push(5e6); t.begin('a'); t.poll(); t.poll(); t.poll();
  assert.equal(t.ms('a'), 5);
  for (let i = 0; i < 130; i++) { t.begin('b'); t.poll(); }
  assert.equal(t.ms('a'), undefined);
  t.dispose();
  assert.ok(gl.deleted > 0);
});

test('times read short', () => {
  assert.equal(msText(3.14159), '3.1 ms');
  assert.equal(msText(12.6), '13 ms');
  assert.equal(msText(undefined), '');
});
