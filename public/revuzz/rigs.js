// The engine state ReVuzz shares with every shader: the scene camera, the key light, the sun and
// moon, and the song clock. Ported from ReVuzz 2.14.4: Render/Camera.cs, CameraRig.cs, LightRig.cs,
// SunRig.cs and Osc/SongClock.cs. Vectors are plain [x, y, z] arrays.
// No DOM or three.js here, so it can be unit tested in Node.

const TAU = Math.PI * 2, RAD = Math.PI / 180;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len2 = (a) => a[0] * a[0] + a[1] * a[1] + a[2] * a[2];
const norm = (a, fallback) => { const l = Math.sqrt(len2(a)); return l > 1e-6 ? scale(a, 1 / l) : fallback; };

// ---- camera (Camera.cs) ------------------------------------------------------------------------

// The fixed pose ReVuzz uses when a project has no camera layer.
export const fallbackCamera = () => ({ position: [2.2, 1.7, 2.8], target: [0, 1.3, 0], fov: 60, roll: 0 });

// cam: { position, target, fov (degrees), roll (degrees), worldUp (optional) } -> what shaders get as uCam*.
export function cameraBasis(cam) {
  const f = sub(cam.target, cam.position);
  const forward = len2(f) > 1e-12 ? norm(f, [0, 0, -1]) : [0, 0, -1];
  const r = cross(forward, cam.worldUp ?? [0, 1, 0]);
  let right = len2(r) > 1e-12 ? norm(r, [1, 0, 0]) : [1, 0, 0];
  let up = cross(right, forward);
  const roll = (cam.roll || 0) * RAD;
  if (roll !== 0) {
    const c = Math.cos(roll), s = Math.sin(roll);
    const rr = add(scale(right, c), scale(up, s));
    up = sub(scale(up, c), scale(right, s));
    right = rr;
  }
  return { position: cam.position, forward, right, up, fov: cam.fov * RAD };
}

// ---- camera rig (CameraRig.cs) -----------------------------------------------------------------

const WALL_MARGIN = 0.30;

export function clampToRoom(pos, halfW, halfD, height) {
  const hw = Math.max(0.1, halfW - WALL_MARGIN), hd = Math.max(0.1, halfD - WALL_MARGIN), h = Math.max(0.2, height - WALL_MARGIN);
  return [clamp(pos[0], -hw, hw), clamp(pos[1], WALL_MARGIN, h), clamp(pos[2], -hd, hd)];
}

export function orbitDirection(az, el) {
  const ce = Math.cos(el);
  return [ce * Math.cos(az), Math.sin(el), ce * Math.sin(az)];
}

// v(name, fallback) reads the camera layer's live param. time: wall-clock seconds. bars: song position.
export function cameraFromRig(v, time, bars) {
  const orbit = v('uOrbitRate', 0) * bars;
  const bob = v('uBobAmp', 0) * Math.sin(TAU * v('uBobRate', 0.5) * bars);
  const breathe = v('uDollyAmp', 0) * Math.sin(TAU * v('uDollyRate', 0.5) * bars);
  const az = (v('uAzimuth', 0.144) + orbit) * TAU;
  const el = (v('uElevation', 6.4) + bob) * RAD;
  const radius = v('uRadius', 3.58) + v('uPush', 0) + breathe;
  const target = [v('uTargetX', 0), v('uTargetY', 1.3), v('uTargetZ', 0)];
  let pos = add(target, scale(orbitDirection(az, el), radius));
  const sh = v('uShake', 0);
  if (sh !== 0) pos = add(pos, scale([Math.sin(time * 37.13), Math.sin(time * 29.73 + 1.7), Math.sin(time * 43.19 + 4.1)], sh));
  pos = clampToRoom(pos, v('uBoundHalfW', 4), v('uBoundHalfD', 4), v('uBoundH', 3.2));
  return { position: pos, target, fov: clamp(v('uFov', 60) + v('uFovPunch', 0), 20, 100), roll: v('uRoll', 0) };
}

// ---- key light (LightRig.cs) -------------------------------------------------------------------

const LIGHT_CENTRE = [0, 1.6, 0];
export const fallbackLight = () => [0, 1.6, 0];

export function lightPosition(v) {
  if (v('uLightMode', 0) >= 0.5) return [v('uLightX', -1.28), v('uLightY', 1.94), v('uLightZ', 1.76)];
  const az = v('uKeyAz', 0.35) * TAU, el = (v('uKeyEl', 0.55) - 0.5) * Math.PI, dist = v('uKeyDist', 2.2);
  const ce = Math.cos(el);
  return add(LIGHT_CENTRE, scale([ce * Math.cos(az), Math.sin(el), ce * Math.sin(az)], dist));
}

// ---- sun and moon (SunRig.cs) ------------------------------------------------------------------

// What every layer gets when no light layer authors a sun: zero vectors leave each shader on its own fallback.
export const noSky = () => ({ sun: [0, 0, 0], moon: [0, 0, 0], sunsetWarmth: 1, moonPhase: 0.5 });

export function moonFrom(sun) {
  const anti = scale(sun, -1), a = 0.07 * TAU, ca = Math.cos(a), sa = Math.sin(a);
  return norm([ca * anti[0] + sa * anti[2], anti[1] + 0.15, -sa * anti[0] + ca * anti[2]], [0, 1, 0]);
}

export function sunPath(phase, tilt, season, compassTurns) {
  const lat = clamp(tilt, 0, 1) * 75 * RAD, dec = clamp(season, -1, 1) * 23.44 * RAD;
  const H = (phase - Math.floor(phase) - 0.5) * TAU;
  const sinEl = clamp(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H), -1, 1);
  const el = Math.asin(sinEl), cosEl = Math.cos(el);
  const A = Math.atan2(-Math.cos(dec) * Math.sin(H), Math.sin(dec) * Math.cos(lat) - Math.cos(dec) * Math.sin(lat) * Math.cos(H))
    + compassTurns * TAU;
  return [cosEl * Math.sin(A), Math.sin(el), cosEl * Math.cos(A)];
}

// has(name): does the light layer declare the param. Returns the shared sky, or noSky() without sun params.
export function skyFromRig(v, has, bars) {
  if (!has('uSunAz') && !has('uSunEl')) return noSky();
  let sun;
  if (v('uSunMode', 0) >= 0.5) {
    sun = sunPath(v('uSunPhase', 0.5) + v('uSunRate', 0) * bars, v('uPathTilt', 0.5), v('uSeason', 0), v('uSunAz', 0));
  } else {
    const az = v('uSunAz', 0.35) * TAU, el = v('uSunEl', 0.18) * TAU, ce = Math.cos(el);
    sun = norm([ce * Math.cos(az), Math.sin(el), ce * Math.sin(az)], [0, 1, 0]);
  }
  return { sun, moon: moonFrom(sun), sunsetWarmth: v('uSunsetWarmth', 1), moonPhase: v('uMoonPhase', 0.5) };
}

// ---- song clock (SongClock.cs, the host half) --------------------------------------------------

// Total beats, rebuilt from the beat phase on the wire: runs with the music, freezes on stop, resets
// on return-to-start and holds through a mid-song seek. Shaders get it as uBeat, and beats/beatsPerBar
// as uBar. (ReVuzz's author playhead, for scrubbing with no host, has no counterpart here.)
export class SongClock {
  constructor() { this.beats = 0; this.beatsPerBar = 4; this.playing = false; this.seen = false; this.lastPlaying = false; this.lastPhase = 0; }

  get bars() { return this.beats / Math.max(1, this.beatsPerBar); }

  // get(address) -> newest OSC value or undefined.
  update(get) {
    const START_EPS = 0.05, MAX_STEP = 0.25;
    const playing = (get('/rebuzz/song/playing') ?? 0) >= 0.5;
    this.playing = playing;
    const bpb = get('/rebuzz/song/beatsperbar');
    if (bpb >= 1) this.beatsPerBar = bpb;
    let phase = get('/rebuzz/song/beat');
    if (phase === undefined) return;
    phase = clamp(phase, 0, 1);
    if (!this.seen) { this.seen = true; this.lastPhase = phase; this.lastPlaying = playing; }
    else {
      if (playing && !this.lastPlaying && phase < START_EPS) this.beats = 0;
      if (playing) {
        let step = phase - this.lastPhase;
        if (step < 0) step += 1;
        if (step <= MAX_STEP) this.beats += step;
        else if (phase < START_EPS) this.beats = 0;
      }
      this.lastPhase = phase;
    }
    this.lastPlaying = playing;
  }
}

// ---- shadow maps (ShadowMaps.cs, ShadowSettings.cs and LayerStack.UpdateShadowMaps) -------------

export const SHADOW_OFF = 0, SHADOW_BAKED = 1, SHADOW_LIVE = 2;
export const SUN_EYE_DISTANCE = 70;          // geometry shaders march to 100, so the eye leaves room past the focus
export const FACES_PER_LIVE_FRAME = 2;

// v(name, fallback) reads the master light layer's live param.
export function shadowSettings(v) {
  const res = clamp(Math.round(v('uShadowRes', 1)), 0, 2);
  return {
    mode: clamp(Math.round(v('uShadowMap', 0)), SHADOW_OFF, SHADOW_LIVE),
    size: res === 0 ? 256 : res === 2 ? 1024 : 512,
    sunRange: clamp(v('uSunShadowRange', 12), 1, 40),
    sunEnabled: v('uSunEnable', 0) > 0.5,
  };
}

// The six eyes of the key light's cube map, in GL's face order (+X, -X, +Y, -Y, +Z, -Z). With these
// up vectors and a 90 degree view on a square target, a render's uv is the cube face's own (s, t).
const FACES = [
  [[1, 0, 0], [0, -1, 0]], [[-1, 0, 0], [0, -1, 0]],
  [[0, 1, 0], [0, 0, 1]], [[0, -1, 0], [0, 0, -1]],
  [[0, 0, 1], [0, -1, 0]], [[0, 0, -1], [0, -1, 0]],
];
export function cubeFaceEye(lightPos, face) {
  const [f, u] = FACES[face];
  return { position: lightPos, target: add(lightPos, f), worldUp: u, fov: 90, roll: 0 };
}

// Which body casts the sun map, and from where. sky: { sun, moon }. cameraTarget: where the scene
// camera looks. Returns null when neither body is up, else { caster: 1 sun | 2 moon, eye, focus }:
// a far perspective eye up the light's direction from a focus snapped to a grid, so the map holds
// still while the camera makes small moves.
export function sunShadowEye(sky, cameraTarget, range) {
  if (len2(sky.sun) <= 0.25) return null;
  const sun = norm(sky.sun, [0, 1, 0]), moon = len2(sky.moon) > 0.25 ? norm(sky.moon, [0, 0, 0]) : [0, 0, 0];
  let caster = 0, dir;
  if (sun[1] > 0.02) { caster = 1; dir = sun; } else if (moon[1] > 0.02) { caster = 2; dir = moon; }
  if (!caster) return null;
  const grid = Math.max(range * 0.25, 0.05);
  const focus = cameraTarget.map((t) => Math.round(t / grid) * grid);
  return {
    caster, focus,
    eye: { position: add(focus, scale(dir, SUN_EYE_DISTANCE)), target: focus, worldUp: Math.abs(dir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0],
      fov: 2 * Math.atan(range / SUN_EYE_DISTANCE) / RAD, roll: 0 },
  };
}

// ---- projector (ProjectorRig.cs) ----------------------------------------------------------------

export const PROJ_ALBEDO = 0, PROJ_EMISSION = 1, PROJ_PLATE = 2, PROJ_LIGHT = 3;
export const SRC_IMAGE = 0, SRC_AUX = 1, SRC_PREVIOUS = 2;
export const OCC_OFF = 0, OCC_BAKED = 1, OCC_LIVE = 2;

// v(name, fallback) reads the projector layer's live param.
export function projectorSettings(v) {
  const occRes = clamp(Math.round(v('uOccRes', 1)), 0, 2);
  return {
    mode: clamp(Math.round(v('uMode', 0)), PROJ_ALBEDO, PROJ_LIGHT),
    source: clamp(Math.round(v('uSource', 0)), SRC_IMAGE, SRC_PREVIOUS),
    occlusion: clamp(Math.round(v('uOcclusion', 0)), OCC_OFF, OCC_LIVE),
    occSize: occRes === 0 ? 256 : occRes === 2 ? 1024 : 512,
    occludersAll: v('uOccluders', 0) >= 0.5,
    aspect: v('uAspect', 0),
  };
}

// The projector's eye: the camera's orbit parameters, with no room clamp and no bob or dolly.
// time: wall-clock seconds (the shake). bars: song position (the auto-orbit).
export function projectorFromRig(v, time, bars) {
  const az = (v('uAzimuth', 0.25) + v('uOrbitRate', 0) * bars) * TAU;
  const el = v('uElevation', 10) * RAD;
  const radius = Math.max(v('uRadius', 4), 1e-3);
  const target = [v('uTargetX', 0), v('uTargetY', 1.3), v('uTargetZ', 0)];
  let pos = add(target, scale(orbitDirection(az, el), radius));
  const sh = v('uShake', 0);
  if (sh !== 0) pos = add(pos, scale([Math.sin(time * 31.71 + 0.9), Math.sin(time * 27.37 + 2.3), Math.sin(time * 41.13 + 5.2)], sh));
  return { position: pos, target, fov: clamp(v('uFov', 40), 1, 170), roll: v('uRoll', 0) };
}

// Width / height of the projected frame: the uAspect override when above 0, else the source's own
// size, else 1:1 for a light with no image (a plain spot), else 16:9.
export function projectorFrameAspect(override, srcW, srcH, lightNoImage) {
  if (override > 0) return override;
  if (lightNoImage) return 1;
  if (srcW > 1 || srcH > 1) return srcW / Math.max(srcH, 1);
  return 16 / 9;
}

// The depth map's size for a frame aspect: `longSide` on the long side.
export function projectorDepthSize(aspect, longSide) {
  aspect = clamp(aspect, 0.05, 20);
  return aspect >= 1 ? [longSide, Math.max(1, Math.round(longSide / aspect))] : [Math.max(1, Math.round(longSide * aspect)), longSide];
}

// The bundled display-post shaders (tonemap, bloom), by file name. The previous-frame buffer a
// projector can throw back into the scene is taken just below the first of them.
export function isDisplayPost(shaderFile) {
  const s = String(shaderFile).toLowerCase();
  return s.startsWith('tonemap') || s === 'bloom.frag';
}
