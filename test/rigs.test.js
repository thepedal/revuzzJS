import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cameraBasis, cameraFromRig, clampToRoom, lightPosition, skyFromRig, moonFrom, sunPath, SongClock } from '../public/revuzz/rigs.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const nearV = (a, b, eps = 1e-6) => a.forEach((x, i) => near(x, b[i], eps));
const params = (o) => (name, fallback) => (name in o ? o[name] : fallback);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

test('camera basis is orthonormal and looks at the target', () => {
  const b = cameraBasis({ position: [0, 1, 5], target: [0, 1, 0], fov: 60, roll: 0 });
  nearV(b.forward, [0, 0, -1]); nearV(b.right, [1, 0, 0]); nearV(b.up, [0, 1, 0]);
  near(b.fov, Math.PI / 3);
  const r = cameraBasis({ position: [0, 1, 5], target: [0, 1, 0], fov: 60, roll: 90 });
  nearV(r.right, [0, 1, 0]); nearV(r.up, [-1, 0, 0]);                 // rolled about the view axis
  const d = cameraBasis({ position: [0, 5, 0], target: [0, 0, 0], fov: 60, roll: 0 });
  near(dot(d.right, d.forward), 0);                                    // straight down still gives a basis
});

test('camera rig: orbit, modulators on bars, clamp', () => {
  const c = cameraFromRig(params({ uAzimuth: 0, uElevation: 0, uRadius: 2, uTargetY: 1 }), 0, 0);
  nearV(c.position, [2, 1, 0]); nearV(c.target, [0, 1, 0]);
  const q = cameraFromRig(params({ uAzimuth: 0, uElevation: 0, uRadius: 2, uTargetY: 1, uOrbitRate: 1 }), 0, 0.25);
  nearV(q.position, [0, 1, 2]);                                        // a quarter turn after a quarter bar
  const far = cameraFromRig(params({ uAzimuth: 0, uElevation: 0, uRadius: 50, uTargetY: 1 }), 0, 0);
  nearV(far.position, [3.7, 1, 0]);                                    // kept inside the default room
  assert.equal(cameraFromRig(params({ uFov: 150 }), 0, 0).fov, 100);
  nearV(clampToRoom([0, -5, 9], 4, 4, 3.2), [0, 0.3, 3.7]);
});

test('key light: orbit and XYZ modes', () => {
  nearV(lightPosition(params({ uKeyAz: 0, uKeyEl: 0.5, uKeyDist: 2 })), [2, 1.6, 0]);
  nearV(lightPosition(params({ uKeyAz: 0, uKeyEl: 1, uKeyDist: 2 })), [0, 3.6, 0]);
  nearV(lightPosition(params({ uLightMode: 1, uLightX: 1, uLightY: 2, uLightZ: 3 })), [1, 2, 3]);
});

test('sun and moon', () => {
  const none = skyFromRig(params({}), () => false, 0);
  nearV(none.sun, [0, 0, 0]);
  const free = skyFromRig(params({ uSunAz: 0, uSunEl: 0.25, uSunsetWarmth: 0.4 }), (n) => n === 'uSunAz', 0);
  nearV(free.sun, [0, 1, 0]); near(free.sunsetWarmth, 0.4);
  near(Math.hypot(...moonFrom([0, 1, 0])), 1);
  assert.ok(moonFrom([0, 1, 0])[1] < 0);                               // opposite the sun
  nearV(sunPath(0.5, 0, 0, 0), [0, 1, 0], 1e-6);                       // noon on the equator at equinox: overhead
  assert.ok(sunPath(0, 0.5, 0, 0)[1] < 0);                             // midnight: below the horizon
});

test('song clock: accumulates, freezes, resets, holds through a seek', () => {
  const v = { '/rebuzz/song/playing': 1, '/rebuzz/song/beat': 0, '/rebuzz/song/beatsperbar': 3 };
  const c = new SongClock(), get = (a) => v[a];
  c.update(get);
  for (const p of [0.2, 0.4, 0.6, 0.8, 0.0, 0.2]) { v['/rebuzz/song/beat'] = p; c.update(get); }
  near(c.beats, 1.2); near(c.bars, 0.4);
  v['/rebuzz/song/playing'] = 0; v['/rebuzz/song/beat'] = 0.9; c.update(get);
  near(c.beats, 1.2);                                                  // stopped: frozen
  v['/rebuzz/song/playing'] = 1; v['/rebuzz/song/beat'] = 0.5; c.update(get);
  near(c.beats, 1.2);                                                  // a jump mid-song: hold
  v['/rebuzz/song/beat'] = 0.6; c.update(get);
  near(c.beats, 1.3);
  v['/rebuzz/song/beat'] = 0.01; c.update(get);
  near(c.beats, 0);                                                    // a jump to the top: back to the start
});

// ---- shadow maps ----------------------------------------------------------------------------------
import { shadowSettings, cubeFaceEye, sunShadowEye, cameraBasis as basisOf, SUN_EYE_DISTANCE } from '../public/revuzz/rigs.js';

test('shadow map settings are read from the light layer as ShadowSettings does', () => {
  const v = (o) => (n, f) => o[n] ?? f;
  assert.deepEqual(shadowSettings(v({})), { mode: 0, size: 512, sunRange: 12, sunEnabled: false });
  assert.deepEqual(shadowSettings(v({ uShadowMap: 1.6, uShadowRes: 2, uSunShadowRange: 99, uSunEnable: 1 })), { mode: 2, size: 1024, sunRange: 40, sunEnabled: true });
  assert.equal(shadowSettings(v({ uShadowRes: 0 })).size, 256);
  assert.equal(shadowSettings(v({ uShadowMap: 7 })).mode, 2);
});

test('the cube face eyes match GL\'s face orientation', () => {
  // GL samples face texel (s, t) along major + sc(2s-1) + tc(2t-1). For each face, [major, sc, tc]:
  const GL = [
    [[1, 0, 0], [0, 0, -1], [0, -1, 0]], [[-1, 0, 0], [0, 0, 1], [0, -1, 0]],
    [[0, 1, 0], [1, 0, 0], [0, 0, 1]], [[0, -1, 0], [1, 0, 0], [0, 0, -1]],
    [[0, 0, 1], [1, 0, 0], [0, -1, 0]], [[0, 0, -1], [-1, 0, 0], [0, -1, 0]],
  ];
  const round = (a) => a.map((x) => Math.round(x) + 0);
  for (let f = 0; f < 6; f++) {
    const b = basisOf(cubeFaceEye([3, 2, 1], f));
    assert.deepEqual([round(b.forward), round(b.right), round(b.up)], GL[f], `face ${f}`);
    assert.ok(Math.abs(b.fov - Math.PI / 2) < 1e-12);
    assert.deepEqual(b.position, [3, 2, 1]);
  }
});

test('the sun map eye sits up the light from a focus snapped to a grid', () => {
  const up = { sun: [0, 1, 0], moon: [0, -1, 0] };
  const s = sunShadowEye(up, [1.4, 1.3, -0.2], 12);                  // grid = 3
  assert.equal(s.caster, 1);
  assert.deepEqual(s.focus.map((x) => x + 0), [0, 0, 0]);
  assert.deepEqual(s.eye.position, [0, SUN_EYE_DISTANCE, 0]);
  assert.deepEqual(s.eye.worldUp, [0, 0, 1]);                       // looking straight down: another up
  assert.ok(Math.abs(s.eye.fov - 2 * Math.atan(12 / 70) * 180 / Math.PI) < 1e-9);
  assert.equal(sunShadowEye({ sun: [0.8, -0.6, 0], moon: [-0.8, 0.6, 0] }, [0, 0, 0], 12).caster, 2);   // sun down, moon up
  assert.equal(sunShadowEye({ sun: [1, 0.01, 0], moon: [-1, -0.01, 0] }, [0, 0, 0], 12), null);         // both at the horizon
  assert.equal(sunShadowEye({ sun: [0, 0, 0], moon: [0, 0, 0] }, [0, 0, 0], 12), null);                 // no sun rig
});

// ---- projector ------------------------------------------------------------------------------------
import { projectorSettings, projectorFromRig, projectorFrameAspect, projectorDepthSize, isDisplayPost } from '../public/revuzz/rigs.js';

test('a projector\'s settings, eye and frame follow ProjectorRig', () => {
  const v = (o) => (n, f) => o[n] ?? f;
  assert.deepEqual(projectorSettings(v({})), { mode: 0, source: 0, occlusion: 0, occSize: 512, occludersAll: false, aspect: 0 });
  assert.deepEqual(projectorSettings(v({ uMode: 3, uSource: 2.4, uOcclusion: 1, uOccRes: 0, uOccluders: 1, uAspect: 2 })),
    { mode: 3, source: 2, occlusion: 1, occSize: 256, occludersAll: true, aspect: 2 });
  // Defaults: azimuth a quarter turn (+Z), 10 degrees up, 4 away from (0, 1.3, 0).
  const eye = projectorFromRig(v({}), 0, 0), c = Math.cos(10 * Math.PI / 180), s = Math.sin(10 * Math.PI / 180);
  nearV(eye.position, [0, 1.3 + 4 * s, 4 * c]);
  assert.deepEqual(eye.target, [0, 1.3, 0]);
  assert.equal(eye.fov, 40);
  nearV(projectorFromRig(v({ uOrbitRate: 1 }), 0, 0.25).position, [-4 * c, 1.3 + 4 * s, 0]);   // a quarter turn on after a quarter bar
  assert.equal(projectorFromRig(v({ uFov: 500 }), 0, 0).fov, 170);
  nearV(projectorFromRig(v({ uRadius: 200, uElevation: 0 }), 0, 0).position, [0, 1.3, 200]);  // no room clamp, unlike the camera

  assert.equal(projectorFrameAspect(2, 640, 480, false), 2);            // the override wins
  assert.equal(projectorFrameAspect(0, 640, 480, false), 640 / 480);
  assert.equal(projectorFrameAspect(0, 0, 0, true), 1);                 // a light with no image: a plain spot
  assert.equal(projectorFrameAspect(0, 1, 1, false), 16 / 9);           // nothing loaded yet
  assert.deepEqual(projectorDepthSize(16 / 9, 512), [512, 288]);
  assert.deepEqual(projectorDepthSize(0.5, 1024), [512, 1024]);
  assert.deepEqual(['tonemap_agx.frag', 'Tonemap_ACES.frag', 'bloom.frag', 'bloom2.frag', 'vignette.frag'].map(isDisplayPost), [true, true, true, false, false]);
});
