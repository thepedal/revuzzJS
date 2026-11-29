// A three.js port of ReVuzz's LayerStack (Render/LayerStack.cs), bottom layer first:
//
//   camera    : draws nothing; its params place the shared eye (rigs.js)
//   geometry  : raymarches surface data into the shared G-buffer (albedo, normal + hit distance,
//               material), depth-tested so the nearest surface wins across geometry layers
//   aux       : an aux producer draws into its own buffer, which the next uAux consumer reads
//   forward   : generator / effect / light -> scratch (or its own history if feedback). Effects read
//               the picture so far as uPrevious; a light reads the G-buffer and shades it
//   composite : composite.frag blends scratch over the accumulator -> the other accumulator, then swap
//   present   : present.frag copies the final accumulator to the screen
//
// Targets are half-float like ReVuzz's RGBA16F, so shaders work in linear HDR and a tonemap layer
// (tonemap_agx.frag / tonemap_aces.frag) at the top of the stack does the display encode, as in ReVuzz.
//
// Not ported: shadow maps (the light pass is told there are none and falls back to its traced
// shadows), projectors, compute sims, and image / video / text inputs.
import * as THREE from 'three';
import { parseHeader, toWebGL2, VERTEX } from './glsl.js';
import { cameraBasis, cameraFromRig, fallbackCamera, lightPosition, fallbackLight, skyFromRig, noSky } from './rigs.js';

const BASE = new URL('./shaders/', import.meta.url);

export async function fetchShader(file) {
  const res = await fetch(new URL(file, BASE));
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  return res.text();
}

function material(src, uniforms, opts = {}) {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERTEX, fragmentShader: toWebGL2(src),
    uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...opts,
  });
}
const wrap = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { value: v }]));

function target(w, h) {
  return new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
  });
}

// albedo (rgb, a = AO), normal (xyz, w = hit distance; 0 = no geometry), material, plus depth.
function gbufferTarget(w, h) {
  return new THREE.WebGLRenderTarget(w, h, {
    count: 3, type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: true,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
  });
}

const COPY = `#version 460 core
in vec2 vUv; out vec4 frag; uniform sampler2D uTex;
void main(){ frag = texture(uTex, vUv); }`;

// layers: from project.parseProject(). sources: { 'plasma.frag': '<glsl>', composite.frag, present.frag }.
export function createStack(renderer, layers, sources) {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  scene.add(quad);

  const composite = material(sources['composite.frag'], wrap({ uDst: null, uSrc: null, uBlend: 0, uOpacity: 1 }));
  const present = material(sources['present.frag'], wrap({ uTex: null, uDither: 1 }));
  const copy = material(COPY, wrap({ uTex: null }));

  let w = 2, h = 2;
  let acc = [target(w, h), target(w, h)], scratch = target(w, h);
  const needsG = layers.some((l) => l.kind === 'geometry' || l.kind === 'light');
  const gbuffer = needsG ? gbufferTarget(w, h) : null;
  let snapshot = null;                    // the G-buffer normals so far, for geometry that reads the layers below it

  // Uniforms the engine sets on every layer (Layer.Apply). Shared objects, so one write reaches all.
  const shared = wrap({
    uTime: 0, uBeat: 0, uBar: 0, uResolution: new THREE.Vector2(w, h),
    uCamPos: new THREE.Vector3(), uCamRight: new THREE.Vector3(), uCamUp: new THREE.Vector3(),
    uCamForward: new THREE.Vector3(), uCamFov: 1,
    uLightPos: new THREE.Vector3(), uSunDir: new THREE.Vector3(), uMoonDir: new THREE.Vector3(),
    uSunsetWarmth: 1, uMoonPhase: 0.5,
    gAlbedo: gbuffer?.textures[0] ?? null, gNormal: gbuffer?.textures[1] ?? null, gMaterial: gbuffer?.textures[2] ?? null,
    uHasScene: gbuffer ? 1 : 0,
    // No shadow maps yet: the light pass falls back to its traced shadows.
    // Every sampler a shader declares needs a value here, even an empty one: samplers left out all
    // sit on texture unit 0, and WebGL refuses to draw with a 2D and a cube sampler on one unit.
    uHasKeyShadow: 0, uKeyShadowSize: 1, uSunShadowCaster: 0, uSunShadowSize: 1, uSunShadowFov: 1,
    uKeyShadowCube: null, uSunShadowMap: null,
  });

  const live = layers.map((l) => {
    const src = sources[l.shader];
    const header = parseHeader(src);
    // Header params are this layer's own; a param named like a shared uniform (the light layer's
    // uSunsetWarmth) wins, as it does in ReVuzz.
    const uniforms = { ...shared, ...wrap({ uPrevious: null, uFeedback: null, uAux: null, uHasAux: 0, uSceneNormal: null }) };
    for (const p of header.params) {
      if (p.type === 'color') {
        const c = l.colors[p.name] ?? p.default ?? [1, 1, 1];
        uniforms[p.name] = { value: new THREE.Vector3(c[0], c[1], c[2]) };
      } else if (typeof p.default === 'number' || p.type === 'float') {
        uniforms[p.name] = { value: Number(l.bases[p.name] ?? p.default ?? 0) };
      }
    }
    // Image inputs: empty until images can be imported (an empty texture reads as black).
    for (const t of header.textures) { uniforms[t] = { value: null }; uniforms[t + 'Linear'] = { value: 0 }; }
    const feedback = l.feedback || header.feedback;
    // An aux producer draws into its own buffer and is never composited; a tiling one repeats and is mipmapped.
    let aux = null;
    if (header.aux && l.kind !== 'camera') {
      aux = target(w, h);
      if (header.auxMip) {
        Object.assign(aux.texture, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
          generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
      }
    }
    const mat = l.kind === 'camera' ? null
      : l.kind === 'geometry' ? material(src, uniforms, { depthTest: true, depthWrite: true, depthFunc: THREE.LessDepth })
      : material(src, uniforms);
    return {
      ...l, header, feedback, aux, uniforms, mat,
      consumesAux: !aux && (l.kind === 'effect' || l.kind === 'geometry') && /\buAux\b/.test(src),
      readsScene: l.kind === 'geometry' && /\buSceneNormal\b/.test(src),
      hist: feedback && mat ? [target(w, h), target(w, h)] : null,
    };
  });
  const targets = () => [...acc, scratch, ...(gbuffer ? [gbuffer] : []), ...(snapshot ? [snapshot] : []),
    ...live.flatMap((l) => [...(l.hist ?? []), ...(l.aux ? [l.aux] : [])])];

  const reader = (l) => (name, fallback) => {
    const v = l.uniforms[name]?.value;
    return typeof v === 'number' ? v : fallback;
  };
  const isParam = (l, name) => l.header.params.some((p) => p.name === name);

  function draw(mat, rt) {
    quad.material = mat;
    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
  }

  return {
    layers: live,
    resize(width, height) {
      w = Math.max(2, Math.floor(width)); h = Math.max(2, Math.floor(height));
      for (const t of targets()) t.setSize(w, h);
      shared.uResolution.value.set(w, h);
    },
    // The caller sets param uniforms on layers[i].uniforms first. time: wall-clock seconds;
    // beat/bar: the song clock's running totals, as ReVuzz pushes them.
    render({ time, beat, bar }) {
      const keep = renderer.autoClear;
      renderer.autoClear = false;

      // Shared engine state, from the first camera layer and the light layer that carries the rig.
      const camLayer = live.find((l) => l.kind === 'camera');
      const lightLayer = live.find((l) => l.kind === 'light' && isParam(l, 'uKeyAz'));
      const cam = cameraBasis(camLayer ? cameraFromRig(reader(camLayer), time, bar) : fallbackCamera());
      const light = lightLayer ? lightPosition(reader(lightLayer)) : fallbackLight();
      const sky = lightLayer ? skyFromRig(reader(lightLayer), (n) => isParam(lightLayer, n), bar) : noSky();
      shared.uTime.value = time; shared.uBeat.value = beat; shared.uBar.value = bar;
      shared.uCamPos.value.fromArray(cam.position); shared.uCamRight.value.fromArray(cam.right);
      shared.uCamUp.value.fromArray(cam.up); shared.uCamForward.value.fromArray(cam.forward);
      shared.uCamFov.value = cam.fov;
      shared.uLightPos.value.fromArray(light);
      shared.uSunDir.value.fromArray(sky.sun); shared.uMoonDir.value.fromArray(sky.moon);
      shared.uSunsetWarmth.value = sky.sunsetWarmth; shared.uMoonPhase.value = sky.moonPhase;

      renderer.setRenderTarget(acc[0]);
      renderer.setClearColor(0x000000, 1);
      renderer.clear(true, false, false);
      if (gbuffer) {
        renderer.setRenderTarget(gbuffer);
        renderer.setClearColor(0x000000, 0);
        renderer.clear(true, true, false);
      }

      // Pair aux producers and consumers by order of appearance among enabled layers, as ReVuzz does.
      const producers = live.filter((l) => l.enabled && l.aux);
      let consumer = 0;
      for (const l of live) {
        if (!l.enabled || !l.mat) continue;
        const u = l.uniforms;
        u.uPrevious.value = acc[0].texture;
        if (l.aux) { draw(l.mat, l.aux); continue; }
        if (l.consumesAux) {
          const p = producers[consumer++];
          u.uAux.value = p ? p.aux.texture : null;
          u.uHasAux.value = p ? 1 : 0;
        }
        if (l.kind === 'geometry') {
          if (l.readsScene) {
            snapshot ??= target(w, h);
            snapshot.texture.minFilter = snapshot.texture.magFilter = THREE.NearestFilter;
            copy.uniforms.uTex.value = gbuffer.textures[1];
            draw(copy, snapshot);
            u.uSceneNormal.value = snapshot.texture;
          }
          draw(l.mat, gbuffer);
          continue;
        }
        let content = scratch;
        if (l.hist) { u.uFeedback.value = l.hist[0].texture; content = l.hist[1]; }
        draw(l.mat, content);
        composite.uniforms.uDst.value = acc[0].texture;
        composite.uniforms.uSrc.value = content.texture;
        composite.uniforms.uBlend.value = l.blend;
        composite.uniforms.uOpacity.value = l.opacity;
        draw(composite, acc[1]);
        acc = [acc[1], acc[0]];
        if (l.hist) l.hist = [l.hist[1], l.hist[0]];
      }
      present.uniforms.uTex.value = acc[0].texture;
      draw(present, null);
      renderer.autoClear = keep;
    },
    dispose() {
      for (const t of targets()) t.dispose();
      for (const l of live) l.mat?.dispose();
      composite.dispose(); present.dispose(); copy.dispose(); quad.geometry.dispose();
    },
  };
}
