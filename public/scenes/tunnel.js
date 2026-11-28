// Scene 2: a ring tunnel. The camera flies along a winding path through hexagonal rings.
// Bar phase moves the camera (one ring per beat), onset flashes, and the low/mid/high band
// targets light the rings, so the tunnel reads as a spectrum from warm (low) to cool (high).
import * as THREE from 'three';
import { SONG, TAP, isTap, isSong, isParam } from '../routing.js';

export const routes = {
  targets: ['TRAVEL', 'FLASH', 'PULSE', 'HUE', 'SPIN', 'LOW', 'MID', 'HIGH'],
  help: {
    TRAVEL: 'camera position along the tunnel (bar phase: one ring per beat)',
    FLASH: 'white flash on rings and background',
    PULSE: 'ring radius swell',
    HUE: 'shifts the whole palette',
    SPIN: 'ring rotation speed',
    LOW: 'brightness of the warm (low band) rings',
    MID: 'brightness of the middle rings',
    HIGH: 'brightness of the cool (high band) rings',
  },
  defaults: {
    TRAVEL: [isSong('bar')],
    FLASH: [isTap('/onset'), isSong('beat')],
    PULSE: [isTap('/rms')],
    HUE: [isParam],
    SPIN: [isParam],
    LOW: [isTap('/band1'), isTap('/band0')],
    MID: [isTap('/band3'), isTap('/band4'), isTap('/band2')],
    HIGH: [isTap('/band6'), isTap('/band7'), isTap('/band5')],
  },
  raw: ['TRAVEL'],               // a wrapping phase: easing would sweep the camera backwards
  // Bands already span more of 0..1 than rms, so they start with less gain.
  gain: (t, a) => (a.startsWith(TAP) && /\/band\d$/.test(a) ? 1.5 : undefined),
};

const RINGS = 44;                // rings drawn ahead of the camera
const SPACING = 1.25;            // world units between rings
const RADIUS = 2.0;
const IDLE_SPEED = 0.6;          // rings per second when TRAVEL has no live source
const LOOK_AHEAD = 3.5;          // rings

// Centre line of the tunnel at ring index s (continuous).
function path(s, out) {
  return out.set(
    Math.sin(s * 0.071) * 1.7 + Math.sin(s * 0.023 + 1.3) * 2.4,
    Math.cos(s * 0.053) * 1.3 + Math.sin(s * 0.017) * 1.1,
    -s * SPACING);
}

// Spectrum position 0..1 of ring s: eight rings run low -> high, then repeat.
const spectrumPos = (s) => (((s % 8) + 8) % 8) / 7;

export function create(renderer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const camera = new THREE.PerspectiveCamera(72, 1, 0.05, 200);

  // Six-sided rings so SPIN is visible. A thin bright core plus a fat dim halo fakes a glow.
  const coreGeo = new THREE.TorusGeometry(RADIUS, 0.022, 4, 6);
  const haloGeo = new THREE.TorusGeometry(RADIUS, 0.075, 6, 6);
  const mat = () => new THREE.MeshBasicMaterial({
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
  const coreMat = mat(), haloMat = mat();
  const core = new THREE.InstancedMesh(coreGeo, coreMat, RINGS);
  const halo = new THREE.InstancedMesh(haloGeo, haloMat, RINGS);
  for (const m of [core, halo]) {
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color());           // allocates instanceColor
    m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    scene.add(m);
  }

  const o = new THREE.Object3D();
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  const col = new THREE.Color(), haloCol = new THREE.Color();
  const bg = new THREE.Color(), WHITE = new THREE.Color(1, 1, 1);

  // Camera travel state: s is the camera's ring index, continuous.
  let s = 0, tracking = false, lastPhase = 0, wraps = 0, base = 0, spin = 0, lastBpb = 0;

  function advance(shown, ctx, routed, bpb) {
    if (bpb !== lastBpb) { tracking = false; lastBpb = bpb; }   // re-anchor so the camera doesn't jump
    if (routed && !ctx.stale) {
      const v = shown.TRAVEL;
      if (!tracking) { tracking = true; wraps = 0; lastPhase = v; base = s - v * bpb; }
      const d = v - lastPhase;
      if (d < -0.5) wraps++;                       // bar phase wrapped 1 -> 0
      else if (d > 0.5) wraps--;
      lastPhase = v;
      s = base + (wraps + v) * bpb;
    } else {
      tracking = false;                            // keep drifting; resume from here
      s += ctx.dt * IDLE_SPEED;
    }
  }

  return {
    resize(w, h) { camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); },

    render(shown, ctx, router) {
      const bpb = Math.max(1, Math.round(ctx.vals.get(SONG + 'beatsperbar') ?? 4));
      advance(shown, ctx, !!router.route.TRAVEL.src, bpb);
      spin += ctx.dt * (0.15 + shown.SPIN * 3.0);

      path(s, camera.position);
      camera.lookAt(path(s + LOOK_AHEAD, q));
      // Lean into the bends a little.
      camera.rotateZ((path(s + LOOK_AHEAD * 2, p).x - camera.position.x) * -0.06);

      const flash = shown.FLASH ** 2;              // squared: a sharp hit with a short tail
      const radius = 1 + 0.45 * shown.PULSE;
      const first = Math.floor(s);
      for (let i = 0; i < RINGS; i++) {
        const k = first + i;                       // ring index; colour sticks to the ring
        path(k, o.position);
        o.lookAt(path(k + 0.01, q));
        o.rotateZ(k * 0.09 + spin);
        o.scale.setScalar(radius);
        o.updateMatrix();
        core.setMatrixAt(i, o.matrix);
        halo.setMatrixAt(i, o.matrix);

        const u = spectrumPos(k);
        const level = u < 0.5 ? THREE.MathUtils.lerp(shown.LOW, shown.MID, u * 2)
                              : THREE.MathUtils.lerp(shown.MID, shown.HIGH, (u - 0.5) * 2);
        const d = k - s;                           // distance ahead in rings
        const fade = THREE.MathUtils.smoothstep(d, 0.0, 1.5) * (1 - d / RINGS) ** 1.6;
        const downbeat = ((k % bpb) + bpb) % bpb === 0 ? 1.5 : 1.0;
        col.setHSL((shown.HUE * 0.85 + 0.02 + u * 0.62) % 1, 0.9, 0.1 + 0.5 * level);
        col.multiplyScalar(downbeat).lerp(WHITE, flash * 0.55);
        col.multiplyScalar(fade * (0.35 + 0.65 * level + flash * 0.6));
        haloCol.copy(col).multiplyScalar(0.13);
        core.setColorAt(i, col);
        halo.setColorAt(i, haloCol);
      }
      for (const m of [core, halo]) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }

      bg.setHSL((shown.HUE * 0.85 + 0.6) % 1, 0.7, 0.015 + 0.07 * flash);
      scene.background = bg;
      renderer.render(scene, camera);
    },

    dispose() { coreGeo.dispose(); haloGeo.dispose(); coreMat.dispose(); haloMat.dispose(); },
  };
}
