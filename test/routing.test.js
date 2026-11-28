import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Router } from '../public/routing.js';

const feed = (r, pairs) => pairs.forEach(([a, v]) => r.onMessage(a, [v], performance.now()));

test('auto-routes like shader.py', () => {
  const r = new Router();
  feed(r, [['/rebuzz/v', 2], ['/rebuzz/tap/master/rms', 0.2], ['/rebuzz/tap/master/onset', 1],
           ['/rebuzz/song/beat', 0.1], ['/rebuzz/song/bar', 0.3], ['/rebuzz/song/bpm', 120],
           ['/rebuzz/param/filter/cutoff', 0.5], ['/rebuzz/param/filter/res', 0.4]]);
  const src = Object.fromEntries(Object.entries(r.route).map(([k, v]) => [k, v.src]));
  assert.deepEqual(src, {
    BRIGHT: '/rebuzz/tap/master/rms', SIZE: '/rebuzz/tap/master/rms', HUE: '/rebuzz/param/filter/cutoff',
    RING: '/rebuzz/song/bar', WARP: '/rebuzz/param/filter/res', FLASH: '/rebuzz/tap/master/onset' });
  assert.ok(!r.sources.includes('/rebuzz/song/bpm'));
  assert.equal(r.route.BRIGHT.gain, 3.5);
});

test('FLASH falls back to beat phase without an onset stream', () => {
  const r = new Router();
  feed(r, [['/rebuzz/song/beat', 0.1]]);
  assert.equal(r.route.FLASH.src, '/rebuzz/song/beat');
});

test('a cleared target is not refilled by auto-routing', () => {
  const r = new Router();
  feed(r, [['/rebuzz/param/a/b', 0.5]]);
  r.setSource('HUE', null);
  feed(r, [['/rebuzz/param/a/c', 0.5]]);
  assert.equal(r.route.HUE.src, null);
});

test('routing survives save and load', () => {
  const r = new Router();
  feed(r, [['/rebuzz/param/a/b', 0.5], ['/rebuzz/param/a/c', 0.5]]);
  r.cycle('HUE', 1);
  r.scaleGain('HUE', 2);
  const r2 = new Router(JSON.parse(JSON.stringify(r.save())));
  assert.equal(r2.route.HUE.src, r.route.HUE.src);
  assert.equal(r2.route.HUE.gain, 2);
});

test('step() clamps and applies gain', () => {
  const r = new Router();
  r.smooth = false;
  feed(r, [['/rebuzz/tap/master/rms', 0.2]]);
  const out = r.step();
  assert.ok(Math.abs(out.BRIGHT - 0.7) < 1e-6);
  feed(r, [['/rebuzz/tap/master/rms', 0.9]]);
  assert.equal(r.step().BRIGHT, 1);
});
