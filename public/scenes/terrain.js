// Scene 3: a spectrum terrain. Each new row of the landscape is a snapshot of the eight band
// targets, mirrored so the lows rise in the middle and the highs along the edges, and the rows
// scroll toward the camera with the bar phase (four rows per beat). SHAKE rattles the camera.
import * as THREE from 'three';
import { SONG, TAP, isTap, isSong, isParam } from '../routing.js';

const BANDS = ['B0', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7'];
export const BAND_GAIN = 4;

export const routes = {
  targets: ['TRAVEL', 'SHAKE', 'FLASH', 'HUE', ...BANDS],
  help: {
    TRAVEL: 'scroll position (bar phase: four rows per beat)',
    SHAKE: 'camera shake',
    FLASH: 'brightens the wireframe and the sun',
    HUE: 'shifts the palette',
    ...Object.fromEntries(BANDS.map((b, i) => [b, `height of band ${i} (${i ? 'further out' : 'the centre'}; lows in the middle, highs at the edges)`])),
  },
  defaults: {
    TRAVEL: [isSong('bar')],
    SHAKE: [isTap('/rms')],
    FLASH: [isTap('/onset'), isSong('beat')],
    HUE: [isParam],
    ...Object.fromEntries(BANDS.map((b, i) => [b, [isTap(`/band${i}`)]])),
  },
  raw: ['TRAVEL'],               // a wrapping phase: easing would scroll backwards
  // Bands on real audio mostly sit around 0.02-0.15 (a loud mix reads ~0.25 rms), and the terrain
  // needs them to fill 0..1 to make hills, so they start with more gain than in the tunnel.
  gain: (t, a) => (a.startsWith(TAP) && /\/band\d$/.test(a) ? BAND_GAIN : undefined),
};

const COLS = 97;                 // odd, so there is a centre column
const ROWS = 110;
const WIDTH = 24;              // wide enough that the edges stay out of view
const SPACING = 0.22;            // world units between rows
const ROWS_PER_BEAT = 4;
const IDLE_SPEED = 6;            // rows per second when TRAVEL has no live source
const HEIGHT = 2.6;              // world units at a band level of 1
const LIFT = 0.75;               // height = level^LIFT, so quiet bands still raise a little ground

// Small fixed bumps, so a quiet passage still reads as ground and a loud one as rough rock.
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };

export function create(renderer) {
  const scene = new THREE.Scene();
  const bg = new THREE.Color();
  scene.background = bg;
  scene.fog = new THREE.Fog(bg, 6, ROWS * SPACING * 0.95);
  const camera = new THREE.PerspectiveCamera(62, 1, 0.05, 200);

  // Heights live in a ring of rows; row age 0 is the newest, drawn furthest away.
  const heights = new Float32Array(ROWS * COLS);
  let head = 0;                  // ring index of the newest row

  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(ROWS * COLS * 3);
  const colors = new Float32Array(ROWS * COLS * 3);
  for (let j = 0; j < ROWS; j++) {
    for (let c = 0; c < COLS; c++) {
      const v = (j * COLS + c) * 3;
      pos[v] = (c / (COLS - 1) - 0.5) * WIDTH;
      pos[v + 2] = -j * SPACING;
    }
  }
  const idx = [];
  for (let j = 0; j < ROWS - 1; j++) {
    for (let c = 0; c < COLS - 1; c++) {
      const a = j * COLS + c, b = a + 1, d = a + COLS, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  geo.setIndex(idx);
  const posAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const colAttr = new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('color', colAttr);

  // A dark solid surface hides the lines behind each ridge; the bright wireframe sits on top.
  const solidMat = new THREE.MeshBasicMaterial({
    color: 0x050508, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const wireMat = new THREE.MeshBasicMaterial({
    vertexColors: true, wireframe: true });
  const ground = new THREE.Group();
  for (const m of [new THREE.Mesh(geo, solidMat), new THREE.Mesh(geo, wireMat)]) {
    m.frustumCulled = false;
    ground.add(m);
  }
  scene.add(ground);

  // A sun on the horizon that swells with FLASH.
  const sunMat = new THREE.MeshBasicMaterial({ fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const sunGeo = new THREE.CircleGeometry(5, 48);
  const sun = new THREE.Mesh(sunGeo, sunMat);
  sun.position.set(0, 2.5, -ROWS * SPACING - 4);
  scene.add(sun);

  // Ground past the far edge of the terrain, in the sky colour, so the sun sets behind a horizon
  // instead of showing its lower half under the last row.
  const horizonMat = new THREE.MeshBasicMaterial({ fog: false });
  const horizonGeo = new THREE.PlaneGeometry(400, 200);
  const horizon = new THREE.Mesh(horizonGeo, horizonMat);
  horizon.rotation.x = -Math.PI / 2;
  horizon.position.set(0, 0, -ROWS * SPACING - 100);
  scene.add(horizon);

  const bands = new Float32Array(8);
  let nBands = 8;
  const col = new THREE.Color(), WHITE = new THREE.Color(1, 1, 1);
  const LOOK = new THREE.Vector3(0, 0.9, -12);

  // Spectrum position of column c: 0 in the middle, 1 at either edge.
  const spec = new Float32Array(COLS);
  for (let c = 0; c < COLS; c++) spec[c] = Math.abs(c / (COLS - 1) - 0.5) * 2;

  let rowCount = 0;              // total rows pushed; seeds the bumps so they scroll with the ground
  // Only the routed bands make up the landscape, stretched across the full width, so a tap
  // with Bands < 8 (or a band you cleared) leaves no flat strip at the edges.
  function pushRow(shown, route) {
    nBands = 0;
    for (let b = 0; b < 8; b++) if (route[BANDS[b]].src) bands[nBands++] = shown[BANDS[b]];
    head = (head + 1) % ROWS;
    rowCount++;
    const base = head * COLS;
    for (let c = 0; c < COLS; c++) {
      let level = 0;
      if (nBands === 1) level = bands[0];
      else if (nBands > 1) {
        const f = spec[c] * (nBands - 1), i = Math.min(nBands - 2, Math.floor(f));
        level = THREE.MathUtils.lerp(bands[i], bands[i + 1], f - i);
      }
      level **= LIFT;
      // Flatten the very centre a touch, like a valley floor, and let the edges climb.
      const shape = 0.55 + 0.45 * THREE.MathUtils.smoothstep(spec[c], 0.0, 0.25);
      const rough = hash(c, rowCount) * (0.03 + 0.12 * level);
      heights[base + c] = (level * shape + rough) * HEIGHT;
    }
  }

  // Scroll state, the same anchoring as the tunnel camera: s is a continuous row count.
  let s = 0, pushed = 0, tracking = false, lastPhase = 0, wraps = 0, anchor = 0, lastBpb = 0;
  function advance(shown, ctx, routed, bpb) {
    if (bpb !== lastBpb) { tracking = false; lastBpb = bpb; }
    if (routed && !ctx.stale) {
      const v = shown.TRAVEL;
      if (!tracking) { tracking = true; wraps = 0; lastPhase = v; anchor = s - v * bpb * ROWS_PER_BEAT; }
      const d = v - lastPhase;
      if (d < -0.5) wraps++;
      else if (d > 0.5) wraps--;
      lastPhase = v;
      s = Math.max(s, anchor + (wraps + v) * bpb * ROWS_PER_BEAT);   // never scroll backwards
    } else {
      tracking = false;
      s += ctx.dt * IDLE_SPEED;
    }
  }

  return {
    resize(w, h) { camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); },

    render(shown, ctx, router) {
      const bpb = Math.max(1, Math.round(ctx.vals.get(SONG + 'beatsperbar') ?? 4));
      advance(shown, ctx, !!router.route.TRAVEL.src, bpb);
      const want = Math.floor(s);
      if (want - pushed > ROWS) pushed = want - ROWS;             // a big jump: refill, don't loop
      while (pushed < want) { pushRow(shown, router.route); pushed++; }

      // Write heights back to front: geometry row j shows the row of age ROWS-1-j.
      for (let j = 0; j < ROWS; j++) {
        const r = ((head - (ROWS - 1 - j)) % ROWS + ROWS) % ROWS;
        for (let c = 0; c < COLS; c++) pos[(j * COLS + c) * 3 + 1] = heights[r * COLS + c];
      }
      ground.position.z = (s - want) * SPACING + 1;   // slide toward the camera by the fraction of a row

      const flash = shown.FLASH ** 2;
      const hue = shown.HUE * 0.85;
      for (let j = 0; j < ROWS; j++) {
        for (let c = 0; c < COLS; c++) {
          const v = j * COLS + c;
          const hgt = pos[v * 3 + 1] / HEIGHT;
          col.setHSL((hue + 0.78 - spec[c] * 0.3 + hgt * 0.12) % 1, 0.9, 0.22 + 0.4 * Math.min(1, hgt), THREE.SRGBColorSpace);
          col.lerp(WHITE, flash * 0.35).multiplyScalar(0.6 + 0.4 * flash);
          colors[v * 3] = col.r; colors[v * 3 + 1] = col.g; colors[v * 3 + 2] = col.b;
        }
      }
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;

      bg.setHSL((hue + 0.68) % 1, 0.6, 0.03 + 0.04 * flash, THREE.SRGBColorSpace);
      scene.fog.color.copy(bg);                    // Fog keeps its own copy of the colour
      horizonMat.color.copy(bg);
      sunMat.color.setHSL((hue + 0.05) % 1, 0.85, 0.4 + 0.15 * flash, THREE.SRGBColorSpace);
      sun.scale.setScalar(1 + 0.15 * flash);

      // Camera: a slow sway, plus a fast rattle that grows with the square of SHAKE.
      const t = ctx.time, k = shown.SHAKE ** 2 * 0.3;
      camera.position.set(
        Math.sin(t * 0.21) * 0.8 + k * (Math.sin(t * 41) + Math.sin(t * 67 + 1)) * 0.5,
        3.1 + k * (Math.sin(t * 53 + 2) + Math.sin(t * 29)) * 0.5,
        1.5);
      camera.lookAt(LOOK);
      camera.rotateZ(Math.sin(t * 0.17) * 0.04 + k * Math.sin(t * 37) * 0.15);

      renderer.render(scene, camera);
    },

    dispose() { geo.dispose(); solidMat.dispose(); wireMat.dispose(); sunGeo.dispose(); sunMat.dispose(); horizonGeo.dispose(); horizonMat.dispose(); },
  };
}
