// Scene 4: a particle field. A slowly turning spiral of soft points, drawn entirely in the vertex
// shader, so tens of thousands cost almost nothing. SWIRL (an LFO, ideally) winds and unwinds the
// arms and speeds up the spin, onsets send a shockwave outward through the field, the bar phase
// sweeps a bright ring from the centre to the rim, and LOW/MID/HIGH light the inner, middle and
// outer parts of the disc. Points are big and soft rather than tiny and sharp, so the picture
// survives a compressed 1080p stream without turning into noise.
import * as THREE from 'three';
import { TAP, isTap, isSong, isParam } from '../routing.js';

export const BAND_GAIN = 4;

export const routes = {
  targets: ['SWIRL', 'BURST', 'LEVEL', 'BEAT', 'BAR', 'HUE', 'LOW', 'MID', 'HIGH'],
  help: {
    SWIRL: 'winds and unwinds the spiral arms, and speeds up the spin (an LFO works best)',
    BURST: 'a shockwave out through the field on each rise (onsets)',
    LEVEL: 'overall glow and point size',
    BEAT: 'a pulse of point size at the start of each beat (beat phase)',
    BAR: 'a bright ring sweeping from the centre to the rim once per bar (bar phase)',
    HUE: 'shifts the palette (drifts slowly when unrouted)',
    LOW: 'lifts and lights the inner disc',
    MID: 'lifts and lights the middle of the disc',
    HIGH: 'lifts and lights the rim and the outer halo',
  },
  defaults: {
    SWIRL: [isParam],
    BURST: [isTap('/onset')],
    LEVEL: [isTap('/rms')],
    BEAT: [isSong('beat')],
    BAR: [isSong('bar')],
    HUE: [isParam],
    LOW: [isTap('/band1'), isTap('/band0')],
    MID: [isTap('/band3'), isTap('/band4'), isTap('/band2')],
    HIGH: [isTap('/band6'), isTap('/band7'), isTap('/band5')],
  },
  // Phases that wrap: easing would sweep the ring backwards and smear the pulse.
  raw: ['BEAT', 'BAR'],
  // Real bands mostly sit around 0.02-0.15, so they start with the terrain's gain.
  gain: (t, a) => (a.startsWith(TAP) && /\/band\d$/.test(a) ? BAND_GAIN : undefined),
};

const COUNT = 26000;
const HALO = 0.14;               // share of points in a loose sphere around the disc
const ARMS = 3;
const MAX_BURSTS = 6;            // shockwaves alive at once (each lasts about two seconds)
const BURST_LIFE = 2.2;          // seconds
const RADIUS = 6;                // world units at r = 1

// Seeded random, so the field is the same shape every load.
function rng(seed) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}

const vertexShader = /* glsl */`
  attribute vec4 aSeed;          // r 0..1, base angle, height, random 0..1
  attribute float aHalo;         // 1 for halo points
  uniform float uTime, uSpin, uTwist, uLevel, uBeat, uBar, uBarOn, uLow, uMid, uHigh, uHue, uScale;
  uniform vec2 uBursts[${MAX_BURSTS}];   // (seconds since the burst, strength)
  varying vec3 vColor;
  varying float vAlpha;

  vec3 hsv(float h, float s, float v) {
    vec3 k = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
    return v * mix(vec3(1.0), k, s);
  }

  // A damped sine: the push and the spring back of a shockwave, tau seconds after it reaches us.
  float wave(float tau) {
    return tau <= 0.0 ? 0.0 : exp(-tau * 3.5) * sin(tau * 9.0);
  }

  void main() {
    float r = aSeed.x, rnd = aSeed.w;

    // Weights of the three band targets by distance from the centre: low inside, high at the rim.
    float wl = 1.0 - smoothstep(0.15, 0.5, r);
    float wh = smoothstep(0.5, 0.85, r);
    float wm = 1.0 - wl - wh;
    float band = aHalo > 0.5 ? uHigh * 0.8 + uMid * 0.2 : wl * uLow + wm * uMid + wh * uHigh;

    // Shockwaves travel out from the centre, so the rim moves a moment after the core.
    float push = 0.0;
    for (int i = 0; i < ${MAX_BURSTS}; i++) push += uBursts[i].y * wave(uBursts[i].x - r * 0.35);

    float ang = aSeed.y + uSpin * (aHalo > 0.5 ? 0.35 : 1.0) + uTwist * log(r / 0.45 + 0.05) * (1.0 - aHalo);
    float rr = r * (1.0 + push * (0.25 + 0.4 * rnd) + 0.18 * band * (0.4 + rnd));
    // A slow wobble so the arms breathe instead of turning like a rigid plate.
    rr += 0.025 * sin(uTime * 0.45 + rnd * 6.2832 + ang * 2.0);
    float y = aSeed.z * (1.0 + 1.6 * band + 0.6 * push);
    y += (1.0 - aHalo) * 0.05 * sin(ang * 3.0 - uTime * 0.6 + r * 5.0);

    vec3 p = aHalo > 0.5
      ? vec3(cos(ang) * rr * cos(aSeed.z), sin(aSeed.z) * rr, sin(ang) * rr * cos(aSeed.z))
      : vec3(cos(ang) * rr, y, sin(ang) * rr);
    vec4 mv = modelViewMatrix * vec4(p * ${RADIUS.toFixed(1)}, 1.0);
    gl_Position = projectionMatrix * mv;

    // The bar ring: a soft band of light at radius = bar phase, fading as it reaches the rim.
    float ring = uBarOn * exp(-pow((r - uBar * 1.05) / 0.06, 2.0)) * (1.0 - 0.6 * uBar) * (1.0 - aHalo * 0.7);
    float beat = pow(1.0 - uBeat, 4.0);
    float glow = clamp(push, 0.0, 1.0);

    float size = (0.05 + 0.05 * rnd * rnd) * (1.0 + 0.6 * aHalo) * (1.0 + 0.9 * band + 0.35 * beat + 0.5 * uLevel + 0.6 * ring + 0.4 * glow);
    gl_PointSize = clamp(size * uScale / -mv.z, 1.5, 48.0);

    float hue = uHue + 0.58 + r * 0.32 + rnd * 0.06 + aHalo * 0.1;
    float sat = 0.75 - 0.35 * ring - 0.3 * glow;
    float val = 0.22 + 0.7 * band + 0.25 * uLevel + 0.9 * ring + 0.55 * glow + 0.12 * beat;
    vColor = hsv(fract(hue), clamp(sat, 0.2, 0.9), val);
    vAlpha = (aHalo > 0.5 ? 0.22 : 0.42 + 0.08 * r) * smoothstep(1.08, 0.9, r);
  }
`;

const fragmentShader = /* glsl */`
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    // A soft round blob, no hard edge: smooth for the eye and for the stream encoder.
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = vAlpha * pow(max(0.0, 1.0 - d * d), 2.0);
    if (a < 0.003) discard;
    gl_FragColor = vec4(vColor * a, 1.0);
  }
`;

export function create(renderer) {
  const scene = new THREE.Scene();
  const bg = new THREE.Color();
  scene.background = bg;
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 200);

  const rand = rng(20261129);
  const gauss = () => (rand() + rand() + rand() - 1.5) / 1.5;   // cheap bell curve, -1..1
  const seeds = new Float32Array(COUNT * 4);
  const halo = new Float32Array(COUNT);
  for (let i = 0; i < COUNT; i++) {
    const s = i * 4;
    if (rand() < HALO) {
      // A loose shell around the disc: radius, longitude, latitude.
      seeds[s] = 0.55 + 0.5 * rand();
      seeds[s + 1] = rand() * Math.PI * 2;
      seeds[s + 2] = Math.asin(rand() * 2 - 1) * 0.8;
      halo[i] = 1;
    } else {
      // Log spiral arms, looser towards the rim, with a dense core.
      const r = 0.06 + 0.98 * Math.pow(rand(), 0.8);
      const arm = Math.floor(rand() * ARMS);
      const spread = (0.18 + 0.5 * (1 - r)) * gauss();
      seeds[s] = r;
      seeds[s + 1] = arm * (Math.PI * 2 / ARMS) + Math.log(r) * 2.2 + spread;
      seeds[s + 2] = gauss() * 0.05 * (1.4 - r);
    }
    seeds[s + 3] = rand();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  geo.setAttribute('aHalo', new THREE.BufferAttribute(halo, 1));

  const bursts = Array.from({ length: MAX_BURSTS }, () => new THREE.Vector2(99, 0));
  const uniforms = {
    uTime: { value: 0 }, uSpin: { value: 0 }, uTwist: { value: 0 }, uLevel: { value: 0 },
    uBeat: { value: 1 }, uBar: { value: 0 }, uBarOn: { value: 0 },
    uLow: { value: 0 }, uMid: { value: 0 }, uHigh: { value: 0 }, uHue: { value: 0 },
    uScale: { value: 500 }, uBursts: { value: bursts },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  scene.add(points);

  let spin = 0, twist = 0, idleHue = 0, lastBurst = 0, armed = true, nextSlot = 0;
  const size = new THREE.Vector2();

  return {
    resize(w, h) {
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      // Pixels per world unit at distance 1, so point sizes are in world units.
      renderer.getDrawingBufferSize(size);
      uniforms.uScale.value = size.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    },

    render(shown, ctx, router) {
      const { dt, time } = ctx;
      const live = (t) => !!router.route[t].src && !ctx.stale;

      // SWIRL: the spin speeds up with it, and the arms twist with it directly, so an LFO
      // visibly winds and unwinds the spiral. Unrouted, the field turns gently on its own.
      const sw = live('SWIRL') ? shown.SWIRL : 0.3;
      spin += dt * (0.06 + 0.5 * sw * sw);
      twist += ((sw - 0.5) * 1.6 - twist) * Math.min(1, dt * 4);

      // BURST: a new shockwave on each sharp rise. Onsets jump to 1 and decay, so a rise past
      // 0.45 fires and it re-arms once the value falls back below 0.25.
      const b = live('BURST') ? shown.BURST : 0;
      if (armed && b > 0.45 && time - lastBurst > 0.09) {
        bursts[nextSlot].set(0, 0.35 + 0.65 * b);
        nextSlot = (nextSlot + 1) % MAX_BURSTS;
        lastBurst = time;
        armed = false;
      } else if (b < 0.25) armed = true;
      for (const v of bursts) { v.x += dt; if (v.x > BURST_LIFE) v.y = 0; }

      if (!live('HUE')) idleHue += dt * 0.004;
      const u = uniforms;
      u.uTime.value = time;
      u.uSpin.value = spin;
      u.uTwist.value = twist;
      u.uLevel.value = shown.LEVEL;
      u.uBeat.value = live('BEAT') ? shown.BEAT : 1;
      u.uBar.value = shown.BAR;
      u.uBarOn.value += ((live('BAR') ? 1 : 0) - u.uBarOn.value) * Math.min(1, dt * 3);
      u.uLow.value = shown.LOW;
      u.uMid.value = shown.MID;
      u.uHigh.value = shown.HIGH;
      u.uHue.value = (live('HUE') ? shown.HUE * 0.8 : 0) + idleHue;

      bg.setHSL((u.uHue.value + 0.66) % 1, 0.5, 0.025 + 0.02 * shown.LEVEL, THREE.SRGBColorSpace);

      // Camera: a slow orbit, high enough to see the arms, dipping now and then for a side view.
      const a = time * 0.035;
      const elev = 0.55 + 0.25 * Math.sin(time * 0.05);
      const dist = 14.5 - 0.8 * shown.LEVEL;
      camera.position.set(Math.cos(a) * Math.cos(elev) * dist, Math.sin(elev) * dist, Math.sin(a) * Math.cos(elev) * dist);
      camera.lookAt(0, 0, 0);
      camera.rotateZ(Math.sin(time * 0.07) * 0.06);

      renderer.render(scene, camera);
    },

    dispose() { geo.dispose(); mat.dispose(); },
  };
}
