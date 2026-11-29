import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Router } from '../public/routing.js';
import * as presets from '../public/presets.js';
import { routes as shaderRoutes } from '../public/scenes/shader.js';
import { routes as tunnelRoutes } from '../public/scenes/tunnel.js';
import { routes as terrainRoutes } from '../public/scenes/terrain.js';
import { routes as particleRoutes } from '../public/scenes/particles.js';

const feed = (r, pairs) => pairs.forEach(([a, v]) => r.onMessage(a, [v], performance.now()));
const makeScenes = () => [
  { id: 'shader', router: new Router(shaderRoutes) },
  { id: 'tunnel', router: new Router(tunnelRoutes) },
  { id: 'terrain', router: new Router(terrainRoutes) },
  { id: 'particles', router: new Router(particleRoutes) },
];
const SONG_A = [['/rebuzz/tap/master/rms', 0.2], ['/rebuzz/tap/master/onset', 1], ['/rebuzz/song/bar', 0.3],
  ['/rebuzz/param/filter/cutoff', 0.5], ['/rebuzz/param/filter/res', 0.4]];
const feedAll = (scenes, pairs) => scenes.forEach((s) => feed(s.router, pairs));
const srcs = (r) => Object.fromEntries(r.targets.map((t) => [t, r.route[t].src]));

class MemStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
}

test('a preset captures every scene and the scene choice, and recalls them', () => {
  const a = makeScenes();
  feedAll(a, SONG_A);
  a[0].router.setSource('HUE', '/rebuzz/param/filter/res');
  a[0].router.scaleGain('HUE', 2);
  a[1].router.smooth = false;
  a[2].router.setSource('B7', '/rebuzz/param/filter/cutoff');
  a[3].router.setSource('HUE', '/rebuzz/param/filter/res');
  a[3].router.scaleGain('LOW', 0.5);
  const p = presets.capture('  Song   A ', a, 'tunnel', new Date('2026-11-29T00:00:00Z'));
  assert.equal(p.name, 'Song A');
  assert.equal(p.scene, 'tunnel');
  assert.deepEqual(Object.keys(p.scenes), ['shader', 'tunnel', 'terrain', 'particles']);

  // Through a file and back, into fresh routers that see the same song.
  const { presets: [q], errors } = presets.parseFile(presets.toFile(p));
  assert.deepEqual(errors, []);
  const b = makeScenes();
  feedAll(b, SONG_A);
  b[0].router.setSource('HUE', null);
  assert.equal(presets.apply(q, b), 'tunnel');
  for (let i = 0; i < 4; i++) assert.deepEqual(srcs(b[i].router), srcs(a[i].router));
  assert.equal(b[0].router.route.HUE.gain, 2);
  assert.equal(b[1].router.smooth, false);
  assert.equal(b[2].router.route.B7.manual, true);
  assert.equal(b[3].router.route.HUE.src, '/rebuzz/param/filter/res');
  assert.equal(b[3].router.route.LOW.gain, a[3].router.route.LOW.gain);
});

test('recalling into a song without those addresses keeps them routed (waiting) and auto-routes the rest', () => {
  const a = makeScenes();
  feedAll(a, SONG_A);
  a[0].router.setSource('WARP', '/rebuzz/param/filter/res');
  const p = presets.validate(presets.capture('A', a, 'shader'));

  const b = makeScenes();
  feedAll(b, [['/rebuzz/tap/other/rms', 0.1], ['/rebuzz/param/fm/lfo', 0.5]]);
  presets.apply(p, b);
  const r = b[0].router;
  assert.equal(r.route.WARP.src, '/rebuzz/param/filter/res');   // manual, not on the wire: waits
  assert.ok(!r.sources.includes(r.route.WARP.src));
  feed(r, [['/rebuzz/param/filter/res', 0.7]]);
  assert.equal(r.route.WARP.src, '/rebuzz/param/filter/res');    // and lights up when it arrives
  r.smooth = false;
  assert.ok(Math.abs(r.step().WARP - 0.7) < 1e-6);
});

test('a target the preset does not mention goes back to auto-routing', () => {
  const p = presets.validate({ format: presets.FORMAT, version: 1, name: 'x', scene: 'shader',
    scenes: { shader: { route: { HUE: { src: null, gain: 1, manual: true } } } } });
  const b = makeScenes();
  feedAll(b, SONG_A);
  b[0].router.setSource('BRIGHT', null);
  b[1].router.setSource('HUE', null);
  presets.apply(p, b);
  assert.equal(b[0].router.route.BRIGHT.src, '/rebuzz/tap/master/rms');
  assert.equal(b[0].router.route.HUE.src, null);
  assert.equal(b[1].router.route.HUE.src, null);       // a scene the preset lacks is untouched
});

test('an unknown scene in a preset is ignored and the scene choice falls back', () => {
  const p = presets.validate({ format: presets.FORMAT, version: 1, name: 'x', scene: 'gone',
    scenes: { gone: { route: {} }, shader: { route: {} } } });
  assert.equal(presets.apply(p, makeScenes()), null);
});

test('validate rejects junk and cleans what it keeps', () => {
  assert.throws(() => presets.validate(null));
  assert.throws(() => presets.validate({ format: 'other', name: 'x' }), /not a ReVuzzJS preset/);
  assert.throws(() => presets.validate({ format: presets.FORMAT, version: 9, name: 'x', scenes: { a: { route: {} } } }), /newer/);
  assert.throws(() => presets.validate({ format: presets.FORMAT, version: 1, name: ' ', scenes: { a: { route: {} } } }), /no name/);
  assert.throws(() => presets.validate({ format: presets.FORMAT, version: 1, name: 'x', scenes: {} }), /no scene routing/);
  const v = presets.validate({ format: presets.FORMAT, version: 1, name: 'x', scenes: { shader: { smooth: 'yes',
    route: { HUE: { src: 5, gain: 'abc' }, SIZE: { src: '/a', gain: 1000, manual: 1 }, BAD: 3 } } } });
  assert.deepEqual(v.scenes.shader, { route: { HUE: { src: null, gain: 1, manual: false },
    SIZE: { src: '/a', gain: 64, manual: true } } });
});

test('import reads one preset, a bundle or an array, and reports bad entries without dropping good ones', () => {
  const p = presets.capture('One', makeScenes(), 'shader');
  const two = { ...p, name: 'Two' };
  assert.equal(presets.parseFile(presets.toFile(p)).presets.length, 1);
  const bundle = presets.parseFile(presets.toFile([p, two]));
  assert.deepEqual(bundle.presets.map((x) => x.name), ['One', 'Two']);
  const mixed = presets.parseFile(JSON.stringify([p, { format: 'nope' }]));
  assert.equal(mixed.presets.length, 1);
  assert.equal(mixed.errors.length, 1);
  assert.throws(() => presets.parseFile('not json'), /JSON/);
});

test('file names are safe on Windows', () => {
  assert.equal(presets.fileName('My Song: intro / v2?'), 'my-song-intro-v2.revuzz.json');
  assert.equal(presets.fileName('***'), 'preset.revuzz.json');
});

test('the library saves, lists, replaces and deletes by name, and survives a reload', () => {
  const store = new MemStorage();
  const lib = new presets.Library(store);
  const scenes = makeScenes();
  lib.put(presets.capture('song 10', scenes, 'shader'));
  lib.put(presets.capture('song 2', scenes, 'tunnel'));
  lib.put(presets.capture('Song 2', scenes, 'terrain'));    // a different name (case counts)
  lib.put(presets.capture('song 2', scenes, 'terrain'));    // replaces
  assert.deepEqual(lib.names(), ['song 2', 'Song 2', 'song 10']);
  assert.equal(lib.get('song 2').scene, 'terrain');
  assert.ok(lib.remove('song 10'));
  assert.ok(!lib.remove('song 10'));
  const again = new presets.Library(store);
  assert.deepEqual(again.names(), ['song 2', 'Song 2']);
  store.setItem(presets.STORE, '{broken');
  assert.deepEqual(new presets.Library(store).names(), []);
});
