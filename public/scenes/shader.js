// Scene 1: a port of pedal-osc/receiver/shader.py. One fullscreen quad and a fragment shader.
import * as THREE from 'three';
import { SONG, isTap, isSong, isParam } from '../routing.js';

export const routes = {
  targets: ['BRIGHT', 'SIZE', 'HUE', 'RING', 'WARP', 'FLASH'],
  help: {
    BRIGHT: 'background brightness', SIZE: 'centre disc radius', HUE: 'colour',
    RING: 'expanding ring radius', WARP: 'radial ripple distortion', FLASH: 'disc brightness pulse',
  },
  defaults: {
    BRIGHT: [isTap('/rms')],
    SIZE: [isTap('/rms')],
    FLASH: [isTap('/onset'), isSong('beat')],
    RING: [isSong('bar')],
    HUE: [isParam],
    WARP: [isParam],
  },
  shared: ['SIZE'],              // SIZE may share BRIGHT's tap
};

export function create(renderer) {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const uniforms = {
    uBright: { value: 0 }, uSize: { value: 0 }, uHue: { value: 0 },
    uRing: { value: 0 }, uWarp: { value: 0 }, uFlash: { value: 0 },
    uBar: { value: 0 }, uBeatsPerBar: { value: 4 }, uAspect: { value: 1 },
    uTime: { value: 0 }, uStale: { value: 1 }, uHaveSong: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */`
      varying vec2 vUv;
      uniform float uBright, uSize, uHue, uRing, uWarp, uFlash;
      uniform float uBar, uBeatsPerBar, uAspect, uTime, uStale, uHaveSong;

      vec3 tint(float h) { return 0.5 + 0.5 * cos(6.28318 * (h + vec3(0.00, 0.33, 0.67))); }

      void main() {
        vec3 base = tint(uHue * 0.85 + 0.08);
        vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
        float r = length(p);

        // WARP: radial ripple; displaces the radius every later feature reads.
        float rw = r + sin(r * 26.0 - uTime * 2.2) * uWarp * 0.05;

        vec3 col = vec3(uBright * 0.55) * base;                 // background

        float radius = 0.06 + 0.22 * uSize;                     // centre disc
        float disc = smoothstep(radius, radius - 0.012, rw);
        col += disc * (0.15 + 0.85 * uFlash) * base;

        float ringR = 0.18 + uRing * 0.34;                      // expanding ring
        float ring = smoothstep(0.013, 0.0, abs(rw - ringR)) * (1.0 - uRing) * 0.65;
        col += ring * vec3(0.35, 0.65, 1.00);

        // Beat ticks across the top from bar phase; dimmed when no transport data.
        if (vUv.y > 0.955) {
          float n = max(1.0, uBeatsPerBar);
          float slot = floor(vUv.x * n);
          float cur = floor(uBar * n);
          if (abs(fract(vUv.x * n) - 0.5) < 0.30) {
            vec3 lit = base * (0.35 + 0.65 * uFlash);
            col = (slot == cur) ? lit : vec3(0.10);
            if (uHaveSong < 0.5) col *= 0.25;
          }
        }
        if (vUv.y < 0.012 && uStale > 0.5) col = vec3(0.35, 0.06, 0.06);   // stale marker
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const geometry = new THREE.PlaneGeometry(2, 2);
  scene.add(new THREE.Mesh(geometry, material));

  return {
    resize(w, h) { uniforms.uAspect.value = w / Math.max(1, h); },
    render(shown, ctx) {
      uniforms.uBright.value = shown.BRIGHT;
      uniforms.uSize.value = shown.SIZE;
      uniforms.uHue.value = shown.HUE;
      uniforms.uRing.value = shown.RING;
      uniforms.uWarp.value = shown.WARP;
      uniforms.uFlash.value = shown.FLASH;
      uniforms.uBar.value = ctx.vals.get(SONG + 'bar') ?? 0;
      uniforms.uBeatsPerBar.value = Math.max(1, ctx.vals.get(SONG + 'beatsperbar') ?? 4);
      uniforms.uTime.value = ctx.time;
      uniforms.uStale.value = ctx.stale ? 1 : 0;
      uniforms.uHaveSong.value = ctx.haveSong ? 1 : 0;
      renderer.render(scene, camera);
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}
