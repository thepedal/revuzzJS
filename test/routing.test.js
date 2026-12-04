import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Router as BaseRouter } from '../public/routing.js';
import { routes as shaderRoutes } from '../public/scenes/shader.js';
import { routes as tunnelRoutes } from '../public/scenes/tunnel.js';
import { routes as terrainRoutes, BAND_GAIN } from '../public/scenes/terrain.js';
import { routes as particleRoutes, BAND_GAIN as PARTICLE_BAND_GAIN } from '../public/scenes/particles.js';

// The shader scene, as before scenes existed.
class Router extends BaseRouter { constructor(saved) { super(shaderRoutes, saved); } }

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

// The tap and params from a real session: one Pedal OSC named "pedalosc" with all bands and
// onset on, and Pedal OSC Data exporting PedalFM's lfo_mod.
const REAL = [['/rebuzz/v', 2], ['/rebuzz/tap/pedalosc/rms', 0.2], ['/rebuzz/tap/pedalosc/peak', 0.4],
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((b) => [`/rebuzz/tap/pedalosc/band${b}`, 0.3]),
  ['/rebuzz/tap/pedalosc/onset', 1], ['/rebuzz/song/beat', 0.1], ['/rebuzz/song/bar', 0.3],
  ['/rebuzz/song/bpm', 156], ['/rebuzz/song/playing', 1], ['/rebuzz/song/beatsperbar', 4],
  ['/rebuzz/param/pedalfm/lfo_mod', 0.5]];

test('tunnel auto-routes bar to TRAVEL, onset to FLASH and bands to LOW/MID/HIGH', () => {
  const r = new BaseRouter(tunnelRoutes);
  feed(r, REAL);
  const src = Object.fromEntries(Object.entries(r.route).map(([k, v]) => [k, v.src]));
  assert.deepEqual(src, {
    TRAVEL: '/rebuzz/song/bar', FLASH: '/rebuzz/tap/pedalosc/onset', PULSE: '/rebuzz/tap/pedalosc/rms',
    HUE: '/rebuzz/param/pedalfm/lfo_mod', SPIN: null,
    LOW: '/rebuzz/tap/pedalosc/band1', MID: '/rebuzz/tap/pedalosc/band3', HIGH: '/rebuzz/tap/pedalosc/band6' });
  assert.equal(r.route.LOW.gain, 1.5);
  assert.equal(r.route.PULSE.gain, 3.5);
  assert.equal(r.route.TRAVEL.gain, 1);
});

test('tunnel falls back to the bands a tap has when Bands < 8', () => {
  const r = new BaseRouter(tunnelRoutes);
  feed(r, [['/rebuzz/tap/t/band0', 0.1], ['/rebuzz/tap/t/band2', 0.1], ['/rebuzz/tap/t/band5', 0.1]]);
  assert.equal(r.route.LOW.src, '/rebuzz/tap/t/band0');
  assert.equal(r.route.MID.src, '/rebuzz/tap/t/band2');
  assert.equal(r.route.HIGH.src, '/rebuzz/tap/t/band5');
});

test('TRAVEL is never smoothed, so a wrapping bar phase does not sweep backwards', () => {
  const r = new BaseRouter(tunnelRoutes);
  feed(r, [['/rebuzz/song/bar', 0.98], ['/rebuzz/tap/x/rms', 0.2]]);
  r.step();
  feed(r, [['/rebuzz/song/bar', 0.01]]);
  const out = r.step();
  assert.ok(Math.abs(out.TRAVEL - 0.01) < 1e-6);
  assert.ok(r.smooth && out.PULSE < 0.7);       // other targets still ease
});

test('each scene keeps its own routing', () => {
  const a = new Router(), b = new BaseRouter(tunnelRoutes);
  feed(a, REAL); feed(b, REAL);
  a.setSource('HUE', null);
  assert.equal(b.route.HUE.src, '/rebuzz/param/pedalfm/lfo_mod');
  assert.deepEqual(Object.keys(b.save().route), tunnelRoutes.targets);
});

test('an auto-routed target moves up to a better source that arrives later', () => {
  const r = new Router();
  feed(r, [['/rebuzz/song/beat', 0.1]]);
  assert.equal(r.route.FLASH.src, '/rebuzz/song/beat');
  feed(r, [['/rebuzz/tap/master/onset', 1]]);
  assert.equal(r.route.FLASH.src, '/rebuzz/tap/master/onset');
  r.setSource('FLASH', '/rebuzz/song/beat');      // a choice the user made stays put
  feed(r, [['/rebuzz/tap/other/onset', 1]]);
  assert.equal(r.route.FLASH.src, '/rebuzz/song/beat');
});

test('terrain auto-routes each band to its own height target, rms to SHAKE and bar to TRAVEL', () => {
  const r = new BaseRouter(terrainRoutes);
  feed(r, REAL);
  const src = Object.fromEntries(Object.entries(r.route).map(([k, v]) => [k, v.src]));
  assert.deepEqual(src, {
    TRAVEL: '/rebuzz/song/bar', SHAKE: '/rebuzz/tap/pedalosc/rms', FLASH: '/rebuzz/tap/pedalosc/onset',
    HUE: '/rebuzz/param/pedalfm/lfo_mod',
    ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].map((b) => [`B${b}`, `/rebuzz/tap/pedalosc/band${b}`])) });
  assert.equal(r.route.B0.gain, BAND_GAIN);
  assert.ok(BAND_GAIN > 1.5);                     // real bands are small; the terrain needs more lift
  assert.equal(r.route.SHAKE.gain, 3.5);
  assert.ok(terrainRoutes.raw.includes('TRAVEL'));
});

test('terrain with Bands = 6 (the 12 sources in the real session) leaves B6 and B7 unrouted, and a param can drive one', () => {
  const r = new BaseRouter(terrainRoutes);
  feed(r, REAL.filter(([a]) => !/band[67]$/.test(a)));
  assert.equal(r.sources.length, 12);
  assert.equal(r.route.B6.src, null);
  assert.equal(r.route.B7.src, null);
  feed(r, [['/rebuzz/tap/t/band0', 0.1], ['/rebuzz/tap/t/band1', 0.1]]);
  assert.equal(r.route.B1.src, '/rebuzz/tap/pedalosc/band1');   // first tap keeps them
  r.setSource('B7', '/rebuzz/param/pedalfm/lfo_mod');
  r.smooth = false;
  assert.ok(Math.abs(r.step().B7 - 0.5) < 1e-6);
});

test('particles auto-route the LFO param to SWIRL, onset to BURST, and beat and bar unsmoothed', () => {
  const r = new BaseRouter(particleRoutes);
  feed(r, REAL);
  const src = Object.fromEntries(Object.entries(r.route).map(([k, v]) => [k, v.src]));
  assert.deepEqual(src, {
    SWIRL: '/rebuzz/param/pedalfm/lfo_mod', BURST: '/rebuzz/tap/pedalosc/onset', LEVEL: '/rebuzz/tap/pedalosc/rms',
    BEAT: '/rebuzz/song/beat', BAR: '/rebuzz/song/bar',
    HUE: null,                                    // the only param went to SWIRL; HUE drifts on its own
    LOW: '/rebuzz/tap/pedalosc/band1', MID: '/rebuzz/tap/pedalosc/band3', HIGH: '/rebuzz/tap/pedalosc/band6' });
  assert.equal(r.route.LOW.gain, PARTICLE_BAND_GAIN);
  assert.ok(PARTICLE_BAND_GAIN > 1.5);
  assert.equal(r.route.LEVEL.gain, 3.5);
  assert.ok(particleRoutes.raw.includes('BEAT') && particleRoutes.raw.includes('BAR'));
  feed(r, [['/rebuzz/param/pedalfm/cutoff', 0.2]]);
  assert.equal(r.route.HUE.src, '/rebuzz/param/pedalfm/cutoff');   // a second param fills HUE
  assert.equal(r.route.SWIRL.src, '/rebuzz/param/pedalfm/lfo_mod');
});

test('a target with no source can be set by hand, and a source takes it back', () => {
  const r = new Router();
  feed(r, [['/rebuzz/param/a/b', 0.5]]);
  assert.equal(r.setHold('HUE', 0.3), false);                 // HUE was auto-routed: it follows its source
  r.setSource('HUE', null);
  assert.equal(r.setHold('HUE', 1.7), true);
  assert.equal(r.route.HUE.hold, 1);                          // clamped to the bar
  r.setHold('HUE', 0.3);
  r.lastRx = 0;                                               // stale: a routed target falls to 0, this one stays
  assert.equal(r.step().HUE, 0.3);
  feed(r, [['/rebuzz/param/a/c', 0.9]]);
  assert.equal(r.route.HUE.src, null);                        // auto-routing leaves it alone

  const saved = JSON.parse(JSON.stringify(r.save()));
  assert.equal(saved.route.HUE.hold, 0.3);
  assert.ok(!('hold' in saved.route.BRIGHT));
  const again = new Router(saved);
  assert.equal(again.step().HUE, 0.3);
  again.load({ route: { HUE: { src: null, gain: 1, manual: true } } });   // a follower: the hold was cleared
  assert.equal(again.route.HUE.hold, null);

  r.setSource('HUE', '/rebuzz/param/a/c');
  assert.equal(r.route.HUE.hold, null);
  r.setSource('HUE', null); r.setHold('HUE', 0.5); r.reset();
  assert.equal(r.route.HUE.hold, null);
});
