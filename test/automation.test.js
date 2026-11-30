import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AutomationTrack, AutomationEngine } from '../public/revuzz/automation.js';

const track = (interp, loop, keys) => {
  const t = new AutomationTrack('cam', 'uAzimuth');
  t.interp = interp; t.loopBeats = loop;
  for (const [b, v] of keys) t.addKey(b, v);
  return t;
};
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('a timeline holds at its ends and eases between keys', () => {
  const t = track('smooth', 0, [[8, 1], [4, 0]]);               // added out of order
  assert.deepEqual(t.keys.map((k) => k.beat), [4, 8]);
  assert.equal(t.sample(0), 0);
  assert.equal(t.sample(100), 1);
  near(t.sample(6), 0.5);
  near(t.sample(5), 0.15625);                                   // smoothstep(0.25)
  t.interp = 'linear'; near(t.sample(5), 0.25);
  t.interp = 'hold'; assert.equal(t.sample(7.99), 0); assert.equal(t.sample(8), 1);
});

test('a looped track wraps and blends across the seam', () => {
  const t = track('linear', 8, [[2, 0], [6, 1]]);
  near(t.sample(4), 0.5);
  near(t.sample(12), 0.5);                                      // a loop later
  near(t.sample(7), 0.75);                                      // seam: 6 -> (8 + 2), a quarter in
  near(t.sample(1), 0.25);                                      // three quarters in
  near(t.sample(-4), 0.5);                                      // before beat 0 wraps too
});

test('one key is a constant, no keys is no value, a key at the same beat replaces', () => {
  assert.equal(track('smooth', 0, [[3, 0.7]]).sample(99), 0.7);
  assert.equal(track('smooth', 0, []).sample(1), undefined);
  assert.deepEqual(track('smooth', 0, [[1, 0], [1.0005, 5]]).keys, [{ beat: 1, value: 0 }].map(() => ({ beat: 1.0005, value: 5 })));
});

test('tracks are read from a project and applied in order', () => {
  const e = AutomationEngine.fromProject({ Automation: [
    { TargetLayer: 'cam', TargetParam: 'uAzimuth', Interp: 'Linear', LoopBeats: 0, Keys: [{ Beat: 0, Value: 0 }, { Beat: 4, Value: 2 }] },
    { TargetLayer: 'disc', TargetParam: '@enabled', Interp: 'Hold', Keys: [{ Beat: 0, Value: 0 }, { Beat: 2, Value: 1 }] },
    { TargetLayer: 'empty', TargetParam: 'uX', Keys: [] },
    { Layer: 'old shape', Keys: [[0, 0]] }, null,
  ] });
  assert.equal(e.tracks.length, 3);
  assert.equal(e.tracks[2].interp, 'smooth');                   // ReVuzz's default
  assert.deepEqual([...e.targets()], ['cam\0uAzimuth', 'disc\0@enabled']);
  const got = [];
  e.evaluate(2, (l, p, v) => got.push([l, p, v]));
  assert.deepEqual(got, [['cam', 'uAzimuth', 1], ['disc', '@enabled', 1]]);
  assert.equal(AutomationEngine.fromProject({}).tracks.length, 0);
});
