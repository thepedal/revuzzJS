import test from 'node:test';
import assert from 'node:assert/strict';
import { FrameStats, createGpuTimer, frameText, msText, DetailGovernor } from '../public/perf.js';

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

// Run a governor against a pretend GPU whose time goes with the pixel count: `full` ms at scale 1.
function run(governor, seconds, full, { timer = true, fps = 60, from = 0, other = 0, stuck = 0 } = {}) {
  const budget = 1000 / fps;
  let now = from, scale = governor.scale, changes = 0;
  while (now < from + seconds * 1000) {
    const gpu = full * scale * scale;
    // vsync: late frames wait for the next refresh. `other`: ms of the card's time that another window takes.
    const frame = Math.max(stuck, Math.max(1, Math.ceil((gpu + other) / budget - 1e-9)) * budget);   // stuck: frames this late whatever is drawn
    now += frame;
    const next = governor.sample(now, timer ? gpu : undefined, frame);
    if (next !== scale) { changes++; scale = next; }
  }
  return { scale, changes, now, gpu: full * scale * scale };
}

test('with GPU times: detail drops until a frame fits, and stays there', () => {
  const g = new DetailGovernor({ budget: 1000 / 60 });
  const r = run(g, 20, 23);                                   // 23 ms at full detail, as a heavy ground layer
  assert.ok(r.gpu < 0.9 * 1000 / 60 && r.gpu > 0.55 * 1000 / 60, `GPU ${r.gpu.toFixed(1)} ms`);
  assert.ok(r.scale < 1 && r.scale > 0.7);
  assert.ok(r.changes <= 3, `${r.changes} changes`);
  const later = run(g, 20, 23, { from: r.now });
  assert.equal(later.changes, 0);
});

test('with GPU times: detail comes back when the load goes away, and a light project is left alone', () => {
  const g = new DetailGovernor({ budget: 1000 / 60 });
  const heavy = run(g, 10, 60);
  assert.ok(heavy.scale < 0.6);
  const light = run(g, 20, 6, { from: heavy.now });
  assert.equal(light.scale, 1);
  assert.equal(run(new DetailGovernor(), 10, 8).changes, 0);
});

test('it never goes below its floor', () => {
  const g = new DetailGovernor({ budget: 1000 / 60, min: 0.35 });
  assert.equal(run(g, 30, 2000).scale, 0.35);
});

test('without GPU times: steps down while frames are late, then tries going back up less and less often', () => {
  const g = new DetailGovernor({ budget: 1000 / 60 });
  const r = run(g, 20, 23, { timer: false });
  assert.ok(r.gpu <= 1000 / 60 * 1.01, `GPU ${r.gpu.toFixed(1)} ms`);
  assert.ok(r.scale < 1);
  const early = run(g, 60, 23, { timer: false, from: r.now });
  const late = run(g, 60, 23, { timer: false, from: early.now });
  assert.ok(late.changes < early.changes || late.changes <= 2, `${early.changes} then ${late.changes}`);
  assert.equal(run(g, 200, 5, { timer: false, from: late.now }).scale, 1);       // and all the way up once it is light
});

test('a frame-rate cap is the budget', () => {
  const g = new DetailGovernor({ budget: 1000 / 30 });
  assert.equal(run(g, 10, 23, { fps: 30 }).scale, 1);          // 23 ms fits in a 30 fps frame
});

test('with GPU times that fit but late frames (another window on the card): detail still drops', () => {
  const g = new DetailGovernor({ budget: 1000 / 60 });
  const r = run(g, 30, 14, { other: 9 });                     // 14 ms of its own: under 90% of a frame
  assert.ok(r.gpu + 9 <= 1000 / 60 * 1.01, `${(r.gpu + 9).toFixed(1)} ms in all`);
  assert.ok(r.scale < 1 && r.scale > 0.35);
  const free = run(g, 120, 14, { from: r.now });              // the other window goes away
  assert.equal(free.scale, 1);
});

test('late frames that less detail does not cure: it goes back to where it was and leaves them alone', () => {
  for (const timer of [true, false]) {
    const g = new DetailGovernor({ budget: 1000 / 60 });
    const r = run(g, 20, 8, { stuck: 21, timer });
    assert.equal(r.scale, 1, `timer ${timer}`);
    assert.ok(r.changes <= 5, `${r.changes} changes`);
    assert.equal(run(g, 8, 8, { stuck: 21, timer, from: r.now }).changes, 0);
  }
});

test('another window that takes over half of the card: several steps before frames fit, and it gets there', () => {
  const g = new DetailGovernor({ budget: 1000 / 60 });
  const r = run(g, 30, 14, { other: 9 });
  assert.ok(r.gpu + 9 <= 1000 / 60 * 1.01 && r.scale < 0.8, `scale ${r.scale.toFixed(2)}`);
});

test('frames that are late only now and then, whatever is drawn: it does not end up parked at the floor', () => {
  const g = new DetailGovernor({ budget: 1000 / 60 });
  let now = 0, n = 0, scale = 1, least = 1;
  const second = (late) => { for (let i = 0; i < 55; i++) { now += late ? 19.6 : 18.2; scale = g.sample(now, 5.5 * scale * scale, late ? 19.6 : 18.2); least = Math.min(least, scale); } };
  for (; n < 120; n++) second(n % 3 !== 0);                   // two seconds in three are late
  assert.equal(scale, 1);
  assert.ok(least >= 0.35);
  let moved = 0; const was = scale;
  for (n = 0; n < 20; n++) { second(n % 3 !== 0); if (scale !== was) moved++; }
  assert.equal(moved, 0);
});

test('a heavy project on a machine whose frames come late anyway: detail settles where the GPU time fits, not at the floor', () => {
  const g = new DetailGovernor({ budget: 1000 / 60 });
  const r = run(g, 25, 25, { stuck: 19.3 });                  // 25 ms at full detail, and 19 ms frames whatever is drawn
  assert.ok(r.scale > 0.6 && r.scale < 0.85, `scale ${r.scale.toFixed(2)}`);
  assert.ok(r.gpu < 0.9 * 1000 / 60);
  let low = 0, now = r.now;                                   // the next ten minutes: at most short dips
  for (let i = 0; i < 600; i++) { const x = run(g, 1, 25, { stuck: 19.3, from: now }); now = x.now; if (x.scale < 0.5) low++; }
  assert.ok(low < 30, `${low} of 600 seconds below half detail`);
});

test('a card whose time does not go down with the pixels: back to the detail it had, not the floor', () => {
  // The readings of the Windows test: 19 ms frames whatever is drawn, and a GPU time that stays near 11 ms.
  const g = new DetailGovernor({ budget: 1000 / 60 });
  let now = 0, scale = 1, low = 0;
  for (let i = 0; i < 55 * 300; i++) {
    now += 19.2;
    scale = g.sample(now, 11 + 3 * scale, 19.2);
    if (i > 55 * 20 && scale < 0.6) low++;
  }
  assert.ok(scale > 0.8, `scale ${scale.toFixed(2)}`);
  assert.ok(low < 55 * 30, `${Math.round(low / 55)} of 280 seconds below 60%`);
});

test('just over a frame\'s time: a small gain in milliseconds that cures it is not taken for no gain', () => {
  // 18.2 ms frames at full detail, 17.0 at three quarters, on time below that; the GPU time barely moves.
  const g = new DetailGovernor({ budget: 1000 / 60 });
  let now = 0, scale = 1;
  for (let i = 0; i < 60 * 40; i++) {
    const frame = scale > 0.9 ? 18.2 : scale > 0.7 ? 17.0 : 16.7;
    now += frame;
    scale = g.sample(now, 15 + 3 * scale, frame);
  }
  assert.ok(scale < 0.95, `scale ${scale.toFixed(2)}`);        // it did not go back to full detail and 18.2 ms
});
