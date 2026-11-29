import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ValueTransform, applyShape, applyOp, Waveforms, sources, gainFor, MappingEngine,
  colorComponent, rgbToHsv, hsvToRgb, withComponent,
} from '../public/revuzz/mapping.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test('transform: affine, clamp and invert in ReVuzz order', () => {
  const t = new ValueTransform({ Gain: 4, Offset: 0.1 });
  near(t.apply(0.1, 0), 0.5);
  near(t.apply(0.5, 0), 1);                       // clamped to the default 0..1
  const inv = new ValueTransform({ ClampMin: 2, ClampMax: 6, Invert: true });
  near(inv.apply(3, 0), 5);                       // reflected within 2..6
  near(inv.apply(10, 0), 2);
  const swapped = new ValueTransform({ ClampMin: 1, ClampMax: -1 });
  near(swapped.apply(-3, 0), -1);                 // a swapped clamp reads as min/max
});

test('transform: curves', () => {
  near(new ValueTransform({ Curve: 'Exponential', CurveAmount: 2 }).apply(0.5, 0), 0.25);
  near(new ValueTransform({ Curve: 'Logarithmic', CurveAmount: 2 }).apply(0.25, 0), 0.5);
  near(new ValueTransform({ Curve: 'Exponential', Offset: -1 }).apply(0.5, 0), 0);   // negative base guarded
});

test('transform: attack and release are one-pole, first value primes', () => {
  const t = new ValueTransform({ AttackSeconds: 0, ReleaseSeconds: 1 });
  near(t.apply(0, 0.1), 0);
  near(t.apply(1, 0.1), 1);                       // instant rise
  near(t.apply(0, 1), Math.exp(-1));              // falls by 1 - e^(-dt/tau)
  const slow = new ValueTransform({ AttackSeconds: 0.5 });
  slow.apply(0, 0.1);
  near(slow.apply(1, 0.5), 1 - Math.exp(-1));
});

test('transform: gate latches with hysteresis', () => {
  const t = new ValueTransform({ Gate: true, GateOn: 0.6, GateOff: 0.4 });
  assert.deepEqual([0.3, 0.55, 0.65, 0.5, 0.45, 0.39, 0.59].map((v) => t.apply(v, 0)), [0, 0, 1, 1, 1, 0, 0]);
});

test('maths ops match MathOp.ApplyShape', () => {
  near(applyShape('Invert', 0, 0.2), 0.8);
  near(applyShape('Rectify', 0, 0.25), 0.5);
  near(applyShape('Power', 3, 0.5), 0.125);
  assert.deepEqual([0, 0.24, 0.26, 0.74, 1].map((x) => applyShape('Steps', 4, x)), [0, 0, 1 / 3, 2 / 3, 1]);
  near(applyShape('Wrap', 2, 0.75), 0.5);
  near(applyShape('Fold', 2, 0.75), 0.5);
  near(applyShape('Fold', 2, 0.25), 0.5);
  near(applyShape('Sine', 1, 0.25), 1);
  near(applyShape('Smooth', 0, 0.5), 0.5);
  assert.equal(applyShape('Threshold', 0.5, 0.49), 0);
  const get = (a) => ({ y: 0.5 })[a];
  near(applyOp({ kind: 'MulSource', amount: 1, other: 'y', enabled: true }, 0.8, get), 0.4);
  near(applyOp({ kind: 'MulSource', amount: 0.5, other: 'y', enabled: true }, 0.8, get), 0.6);
  near(applyOp({ kind: 'AddSource', amount: 1, other: 'missing', enabled: true }, 0.8, get), 0.8);   // no source: pass through
  near(applyOp({ kind: 'Invert', amount: 0, enabled: false }, 0.8, get), 0.8);
});

test('LFOs: shapes, rates and phase offsets', () => {
  const w = new Waveforms(() => 0.9);
  w.tick(1);                                       // 0.25 Hz -> phase 0.25
  near(w.get('lfo/sine'), 1);
  near(w.get('lfo/triangle'), 0.5);
  near(w.get('lfo/saw'), 0.25);
  near(w.get('lfo/square'), 0);                   // 0.5 Hz -> phase 0.5
  near(w.phased('lfo/sine', 0.5), 0);
  assert.equal(w.phased('lfo/random', 0.5), undefined);
  w.tick(0.5);                                    // random at 1 Hz wraps once: 0.5 -> 0.9
  near(w.get('lfo/random'), 0.5 + 0.4 * 0.5);
});

test('song ramps shift by wrapping; levels have no phase', () => {
  const vals = new Map([['/rebuzz/song/beat', 0.75], ['/rebuzz/tap/a/rms', 0.2]]);
  const src = sources(vals, new Waveforms());
  near(src.phased('/rebuzz/song/beat', 0.5), 0.25);
  assert.equal(src.phased('/rebuzz/tap/a/rms', 0.5), undefined);
  near(src.get('/rebuzz/tap/a/rms'), 0.2);
});

test('default gain by address type', () => {
  assert.equal(gainFor('/rebuzz/tap/x/rms'), 3.5);
  assert.equal(gainFor('/rebuzz/tap/x/peak'), 3.5);
  assert.equal(gainFor('/rebuzz/tap/x/onset'), 1);
  assert.equal(gainFor('/rebuzz/param/a/b'), 1);
});

test('engine: project mappings, mixers, auto-discover and ordering', () => {
  const e = MappingEngine.fromProject({
    Mixers: [{ Name: 'mix 1', Source: '/rebuzz/param/a' }, { Name: 'mix 1', Source: 'x' }],
    Mappings: [
      { TargetLayer: 'disc', TargetParam: 'uLevel', AutoDiscover: true, Transform: { Gain: 2 } },
      { TargetLayer: 'a', TargetParam: 'uX', Bus: 'mix 1', Transform: { Gain: 2, ClampMax: 10 } },
      { TargetLayer: 'a', TargetParam: 'uY', Bus: 'gone', Source: '/rebuzz/param/a', Transform: {} },
      { TargetLayer: 'a', TargetParam: 'uX', Source: '/rebuzz/param/b', MathOps: [{ Kind: 'Nope' }, { Kind: 'Invert' }] },
      { TargetParam: 'no layer' },
    ],
  });
  assert.equal(e.mappings.length, 4);
  assert.equal(e.mixers.size, 1);
  assert.equal(e.mappings[1].source, '/rebuzz/param/a');      // send follows its mixer
  assert.equal(e.mappings[2].bus, null);                       // missing mixer -> direct wire
  assert.equal(e.mappings[3].ops.length, 1);                   // unknown op dropped
  assert.equal(e.mappings[0].transform.gain, 2);               // file gain wins over the seeded default

  const vals = new Map([['/rebuzz/param/a', 0.25], ['/rebuzz/param/b', 0.1], ['/rebuzz/tap/lead/rms', 0.2]]);
  const src = sources(vals, new Waveforms());
  e.autoDiscoverPending(src);
  assert.equal(e.mappings[0].source, '/rebuzz/tap/lead/rms');
  const out = [];
  e.evaluate(src, 0, (l, p, v) => out.push([l, p, Number(v.toFixed(6))]));
  assert.deepEqual(out, [
    ['disc', 'uLevel', 0.7],                                  // auto-discover re-seeds the tap gain (x3.5), as in ReVuzz
    ['a', 'uX', 0.5],
    ['a', 'uY', 0.25],
    ['a', 'uX', 0.9],                                         // later mapping wins a shared target
  ]);
});

test('colour components', () => {
  assert.deepEqual(colorComponent('uTint@h'), { name: 'uTint', comp: 0 });
  assert.equal(colorComponent('uTint'), null);
  const [h, s, v] = rgbToHsv([1, 0, 0]);
  assert.deepEqual([h, s, v], [0, 1, 1]);
  hsvToRgb([1 / 3, 1, 1]).forEach((c, i) => near(c, [0, 1, 0][i]));
  withComponent([1, 0, 0], 0, 2 / 3).forEach((c, i) => near(c, [0, 0, 1][i]));
  withComponent([1, 0, 0], 2, 0.5).forEach((c, i) => near(c, [0.5, 0, 0][i]));
});
