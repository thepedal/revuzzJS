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
//   projector : a decal, drawn at its place among the geometry layers: it reads the surfaces drawn so
//               far, throws its image on them from its own eye and blends that into the G-buffer.
//               In Light mode it is added into the master light's picture instead, as a spot light
//   shadows   : before the master light draws, its shadow maps are brought up to date: the geometry
//               layers drawn again from the key light (six faces of a cube) and from the sun or moon
//
//   simulate  : before a simulate layer draws, its agents are stepped (sim.js) and the field they
//               leave is handed to its shader as uField; then it composites like a generator
import * as THREE from 'three';
import { parseHeader, toWebGL2, VERTEX } from './glsl.js';
import { createSim } from './sim.js';
import { cameraBasis, cameraFromRig, fallbackCamera, lightPosition, fallbackLight, skyFromRig, noSky,
  shadowSettings, cubeFaceEye, sunShadowEye, SHADOW_OFF, SHADOW_LIVE, FACES_PER_LIVE_FRAME,
  projectorSettings, projectorFromRig, projectorFrameAspect, projectorDepthSize, isDisplayPost,
  PROJ_EMISSION, PROJ_PLATE, PROJ_LIGHT, SRC_AUX, SRC_PREVIOUS, OCC_OFF, OCC_LIVE } from './rigs.js';

const BASE = new URL('./shaders/', import.meta.url);

export async function fetchShader(file) {
  const res = await fetch(new URL(file, BASE));
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  return res.text();
}

// tag: who the shader belongs to, so a compile error can be pinned on its layer (see onShaderError).
const TAG = '\n// revuzz-layer: ';
function material(src, uniforms, opts = {}, tag = 'engine') {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERTEX, fragmentShader: toWebGL2(src) + TAG + tag + '\n',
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

// Diagnostics. PROBE boils a float buffer down to bytes that any browser can read back:
// r = brightest channel (c / (1 + c)), g = 1 where a value is NaN or infinite, b = alpha (the
// G-buffer normal's alpha is the hit distance, so b > 0 there means "geometry was hit").
const PROBE = `#version 460 core
in vec2 vUv; out vec4 frag; uniform sampler2D uTex;
void main(){
  vec4 s = texture(uTex, vUv);
  bool bad = any(isnan(s)) || any(isinf(s));
  float m = bad ? 0.0 : max(max(abs(s.r), abs(s.g)), abs(s.b));
  frag = vec4(m / (1.0 + m), bad ? 1.0 : 0.0, bad ? 0.0 : clamp(abs(s.a), 0.0, 1.0), 1.0);
}`;
// DEBUG shows any buffer on screen: uMode 0 = colour (HDR squeezed into range), 1 = normals, 2 = raw.
const DEBUG = `#version 460 core
in vec2 vUv; out vec4 frag; uniform sampler2D uTex; uniform float uMode;
void main(){
  vec4 s = texture(uTex, vUv);
  vec3 c = uMode > 1.5 ? clamp(s.rgb, 0.0, 1.0)
         : uMode > 0.5 ? (s.a > 0.0 ? s.rgb * 0.5 + 0.5 : vec3(0.0))
         : pow(max(s.rgb, 0.0) / (1.0 + max(s.rgb, 0.0)), vec3(1.0 / 2.2));
  if (any(isnan(s)) || any(isinf(s))) c = vec3(1.0, 0.0, 1.0);   // magenta = not a number
  frag = vec4(c, 1.0);
}`;
const PROBE_N = 16;

// layers: from project.parseProject(). sources: { 'plasma.frag': '<glsl>', composite.frag, present.frag }.
// geometryScale: the G-buffer's size as a share of the picture's (1: the same). Raymarched geometry
// is usually what a frame costs, and the light and effect layers above it keep the picture's own size.
export function createStack(renderer, layers, sources, { geometryScale = 1 } = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  scene.add(quad);

  const composite = material(sources['composite.frag'], wrap({ uDst: null, uSrc: null, uBlend: 0, uOpacity: 1 }));
  const present = material(sources['present.frag'], wrap({ uTex: null, uDither: 1 }));
  const copy = material(COPY, wrap({ uTex: null }));
  const probeMat = material(PROBE, wrap({ uTex: null }));
  const debugMat = material(DEBUG, wrap({ uTex: null, uMode: 0 }));
  const probeRT = new THREE.WebGLRenderTarget(PROBE_N, PROBE_N, { depthBuffer: false,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const probePx = new Uint8Array(PROBE_N * PROBE_N * 4);

  // What this browser can and can't do, and anything that went wrong, for the panel's "why?".
  const gl = renderer.getContext();
  const problems = [];                    // lines for the panel
  const failed = new Set();               // layer names whose shader didn't compile
  const ext = (n) => renderer.extensions.has(n);
  const floatTargets = ext('EXT_color_buffer_float') || ext('EXT_color_buffer_half_float');
  if (!floatTargets) problems.push("this browser can't draw into float buffers (EXT_color_buffer_float is off), which ReVuzz's pipeline needs");
  const prevOnError = renderer.debug.onShaderError;
  renderer.debug.onShaderError = (g, program, vs, fs) => {
    const src = g.getShaderSource(fs) ?? '';
    const tag = src.includes(TAG) ? src.slice(src.lastIndexOf(TAG) + TAG.length).trim() : 'engine';
    const log = (g.getShaderInfoLog(fs) || g.getShaderInfoLog(vs) || g.getProgramInfoLog(program) || 'no log').trim();
    failed.add(tag);
    problems.push(`${tag}: shader didn't compile here: ${log.split('\n').slice(0, 3).join(' / ').slice(0, 300)}`);
    console.error(`[revuzz] ${tag}: shader error\n${log}`);
  };
  let ready = false, view = null, probeNext = null;
  let gpu = null;                         // the readout's GPU timer (perf.js), while someone is looking

  let w = 2, h = 2;
  const gScale = Math.min(1, Math.max(0.25, Number(geometryScale) || 1));
  const gSize = () => [Math.max(2, Math.round(w * gScale)), Math.max(2, Math.round(h * gScale))];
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
    // The master light's shadow maps (updateShadows). With none, the light pass uses its traced shadows.
    // Every sampler a shader declares needs a value here, even an empty one: samplers left out all
    // sit on texture unit 0, and WebGL refuses to draw with a 2D and a cube sampler on one unit.
    uHasKeyShadow: 0, uKeyShadowSize: 1, uSunShadowCaster: 0, uSunShadowSize: 1, uSunShadowFov: 1,
    uKeyShadowCube: null, uSunShadowMap: null,
    uSunShadowPos: new THREE.Vector3(), uSunShadowRight: new THREE.Vector3(), uSunShadowUp: new THREE.Vector3(),
    uSunShadowForward: new THREE.Vector3(),
  });

  const live = layers.map((l) => {
    const src = sources[l.shader];
    const header = parseHeader(src);
    // Header params are this layer's own; a param named like a shared uniform (the light layer's
    // uSunsetWarmth) wins, as it does in ReVuzz.
    const uniforms = { ...shared, ...wrap({ uPrevious: null, uFeedback: null, uAux: null, uHasAux: 0, uSceneNormal: null, uField: null }) };
    for (const p of header.params) {
      if (p.type === 'color') {
        const c = l.colors[p.name] ?? p.default ?? [1, 1, 1];
        uniforms[p.name] = { value: new THREE.Vector3(c[0], c[1], c[2]) };
      } else if (typeof p.default === 'number' || p.type === 'float') {
        uniforms[p.name] = { value: Number(l.bases[p.name] ?? p.default ?? 0) };
      }
    }
    // Image and video inputs (media.js). An empty slot reads as black.
    for (const t of header.textures) {
      uniforms[t] = { value: l.images?.[t]?.texture ?? null };
      uniforms[t + 'Linear'] = { value: l.images?.[t]?.linear ?? 0 };
    }
    // Text inputs (text.js): the baked words, on the sampler named after the text param.
    for (const p of header.params) {
      if (p.type === 'text') uniforms[p.name] = { value: l.images?.[p.name]?.texture ?? null };
    }
    // A projector's own eye, source and depth map, set per draw (drawProjector).
    if (l.kind === 'projector') {
      Object.assign(uniforms, wrap({
        uProjPos: new THREE.Vector3(), uProjRight: new THREE.Vector3(), uProjUp: new THREE.Vector3(), uProjForward: new THREE.Vector3(),
        uProjFov: 1, uProjOpacity: 1, uProjBlend: 0, uPrevFrame: null, uHasSource: 0, uSourceSize: new THREE.Vector2(1, 1),
        uProjFrameAspect: 16 / 9, uLightPass: 0, uGAlbedo: null, uGNormal: null, uGMaterial: null,
        uProjDepth: null, uHasProjDepth: 0, uProjDepthSize: new THREE.Vector2(1, 1), uProjDepthAspect: 1,
      }));
    }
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
      : l.kind === 'geometry' ? material(src, uniforms, { depthTest: true, depthWrite: true, depthFunc: THREE.LessDepth }, l.name)
      : material(src, uniforms, {}, l.name);
    // Light mode draws the projector a second time, added into the light layer's picture with its
    // alpha left alone.
    const lightMat = l.kind !== 'projector' ? null : material(src, uniforms, {
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor }, l.name);
    return {
      ...l, header, feedback, aux, uniforms, mat, lightMat, depth: null, sim: null,
      consumesAux: !aux && (l.kind === 'effect' || l.kind === 'geometry') && /\buAux\b/.test(src),
      readsScene: l.kind === 'geometry' && /\buSceneNormal\b/.test(src),
      hist: feedback && mat ? [target(w, h), target(w, h)] : null,
    };
  });
  let prevFrame = null;                   // the picture before display post, for a projector that throws it back
  // Simulate layers: build each one's agents and field. One that can't be built is left out.
  for (const l of live) {
    if (l.kind !== 'simulate') continue;
    try { l.sim = createSim({ THREE, renderer, vertex: VERTEX }, l.header, l.compute, l.name, Math.random, l.sdfMap ?? null); }
    catch (e) { problems.push(`${l.name}: the simulation couldn't be set up (${e.message})`); failed.add(l.name); }
  }
  // The picture-sized buffers. The G-buffer and the copy of its normals have the geometry's size.
  const targets = () => [...acc, scratch, ...(prevFrame ? [prevFrame] : []),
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

  // ---- shadow maps for the master light (ShadowMaps.cs, LayerStack.UpdateShadowMaps) --------------
  // A shadow map is the geometry layers drawn again from the light's eye into a private G-buffer;
  // the hit distance along that eye's rays (the normal target's alpha) is what the light pass reads.
  // It is kept in 32-bit float so the bias can stay small.
  const preciseType = ext('EXT_color_buffer_float') ? THREE.FloatType : THREE.HalfFloatType;
  function shadowTarget(n) {
    const t = gbufferTarget(n, n);
    t.textures[1].type = preciseType;
    return t;
  }
  // { size, face, cube, sun, key: {...bake key}, sunKey, nextFace, keyValid, sunValid, caster, counts }
  let shadows = null;
  function releaseShadows() {
    if (!shadows) return;
    shadows.face.dispose(); shadows.cube.dispose(); shadows.sun?.dispose();
    shadows = null;
  }
  const setCamera = (b) => {
    shared.uCamPos.value.fromArray(b.position); shared.uCamRight.value.fromArray(b.right);
    shared.uCamUp.value.fromArray(b.up); shared.uCamForward.value.fromArray(b.forward);
    shared.uCamFov.value = b.fov;
  };
  // Draw every enabled geometry layer into `rt` (n x n) from another eye (RenderGeometryFromEye). The
  // camera is only uniforms, so the shaders need nothing new. A layer that reads the geometry below it
  // sees none here, the state it already falls back from.
  function renderGeometryFromEye(rt, eye, n, m = n, end = live.length) {
    setCamera(cameraBasis(eye));
    shared.uResolution.value.set(n, m);
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    for (const g of live.slice(0, end)) {
      if (!g.enabled || g.kind !== 'geometry' || g.aux || !g.mat || failed.has(g.name)) continue;
      const below = g.uniforms.uSceneNormal.value;
      g.uniforms.uSceneNormal.value = null;
      draw(g.mat, rt);
      g.uniforms.uSceneNormal.value = below;
    }
  }
  const same = (a, b) => !!a && !!b && a.every((x, i) => Math.abs(x - b[i]) < 1e-4);
  // Called right before the master light draws. pose: the scene camera. Leaves the shared camera
  // uniforms and uResolution as it found them.
  function updateShadows(l, pose, basis, lightPos, sky) {
    const cfg = shadowSettings(reader(l));
    if (cfg.mode === SHADOW_OFF) {
      releaseShadows();
      shared.uHasKeyShadow.value = 0; shared.uSunShadowCaster.value = 0;
      shared.uKeyShadowCube.value = null; shared.uSunShadowMap.value = null;
      return;
    }
    const n = cfg.size, isLive = cfg.mode === SHADOW_LIVE;
    if (shadows && shadows.size !== n) releaseShadows();
    shadows ??= {
      size: n, face: shadowTarget(n), sun: null, nextFace: 0, keyValid: false, sunValid: false, caster: 0, keyRenders: 0, sunRenders: 0,
      cube: new THREE.WebGLCubeRenderTarget(n, { type: preciseType, format: THREE.RGBAFormat, depthBuffer: false,
        generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }),
    };
    const sh = shadows;
    // Which geometry layers take part and whether each is on. Their params aren't in it: they move
    // every frame for anything animated, and Live is the mode for that.
    const sig = live.filter((g) => g.kind === 'geometry' && !g.aux).map((g) => `${g.name}:${g.enabled ? 1 : 0}`).join('|');

    // Key light: a cube around uLightPos. Live with the light still: two faces a frame, in turn.
    const keyStale = !sh.keyValid || sh.keySig !== sig || !same(sh.keyPos, lightPos);
    if (isLive || keyStale) {
      let first = 0, count = 6;
      if (!keyStale) { first = sh.nextFace; count = FACES_PER_LIVE_FRAME; sh.nextFace = (sh.nextFace + count) % 6; } else sh.nextFace = 0;
      for (let k = 0; k < count; k++) {
        const f = (first + k) % 6;
        renderGeometryFromEye(sh.face, cubeFaceEye(lightPos, f), n);
        copy.uniforms.uTex.value = sh.face.textures[1];
        quad.material = copy;
        renderer.setRenderTarget(sh.cube, f);
        renderer.render(scene, camera);
      }
      sh.keyPos = [...lightPos]; sh.keySig = sig; sh.keyValid = true; sh.keyRenders++;
    }

    // Sun or moon: one far-perspective map around where the camera looks.
    const sun = cfg.sunEnabled ? sunShadowEye(sky, pose.target, cfg.sunRange) : null;
    if (sun) {
      sh.sun ??= shadowTarget(n);
      const stale = !sh.sunValid || sh.sunSig !== sig || Math.abs(cfg.sunRange - sh.sunRange) > 1e-4
        || !same(sh.sunPos, sun.eye.position) || !same(sh.sunFocus, sun.focus);
      if (isLive || stale) {
        renderGeometryFromEye(sh.sun, sun.eye, n);
        sh.sunPos = [...sun.eye.position]; sh.sunFocus = [...sun.focus]; sh.sunRange = cfg.sunRange; sh.sunSig = sig;
        sh.sunValid = true; sh.sunRenders++;
      }
      const b = cameraBasis(sun.eye);
      shared.uSunShadowPos.value.fromArray(b.position); shared.uSunShadowRight.value.fromArray(b.right);
      shared.uSunShadowUp.value.fromArray(b.up); shared.uSunShadowForward.value.fromArray(b.forward);
      shared.uSunShadowFov.value = b.fov;
      shared.uSunShadowSize.value = n;
      shared.uSunShadowMap.value = sh.sun.textures[1];
    } else sh.sunValid = false;
    sh.caster = sun && sh.sunValid ? sun.caster : 0;

    shared.uHasKeyShadow.value = sh.keyValid ? 1 : 0;
    shared.uKeyShadowCube.value = sh.cube.texture;
    shared.uKeyShadowSize.value = n;
    shared.uSunShadowCaster.value = sh.caster;
    if (!sh.caster) shared.uSunShadowMap.value = null;
    setCamera(basis);
    shared.uResolution.value.set(w, h);
  }

  // ---- projector layers (LayerStack.cs, ProjectorRig.cs, ProjectorDepth.cs) -----------------------
  // Writing a projection into the G-buffer needs a different blend and write mask on each of its
  // three targets, which WebGL2 has only as an extension (desktop Chromium has it).
  const indexed = renderer.extensions.get('OES_draw_buffers_indexed');
  if (!indexed && layers.some((l) => l.kind === 'projector')) {
    problems.push("this browser can't blend into one G-buffer target at a time (OES_draw_buffers_indexed is off), so projector layers only work in Light mode");
  }
  const texSize = (tex) => {
    const i = tex?.image;
    return i ? [i.videoWidth || i.width || 1, i.videoHeight || i.height || 1] : [1, 1];
  };
  const snapshotScene = () => {
    snapshot ??= target(...gSize());
    snapshot.texture.minFilter = snapshot.texture.magFilter = THREE.NearestFilter;
    copy.uniforms.uTex.value = gbuffer.textures[1];
    draw(copy, snapshot);
    return snapshot.texture;
  };
  const lights = [];                      // Light-mode projectors waiting for the master light this frame

  // What a projector samples this frame (ResolveProjectorSource): { kind, has, w, h, aspect }.
  function projectorSource(l, cfg, auxProducer) {
    let has, sw = 1, shh = 1;
    if (cfg.source === SRC_AUX) { has = !!auxProducer; if (has) { sw = w; shh = h; } }
    else if (cfg.source === SRC_PREVIOUS) { has = !!prevFrame?.filled; sw = w; shh = h; }
    else { [sw, shh] = texSize(l.uniforms.uVideo?.value); has = sw > 1 || shh > 1; if (!has) sw = shh = 1; }
    const light = cfg.mode === PROJ_LIGHT;
    return { kind: cfg.source, has, w: sw, h: shh, aspect: projectorFrameAspect(cfg.aspect, has ? sw : 0, has ? shh : 0, light && !has) };
  }

  // The projector's own depth map, for occlusion (UpdateProjectorDepth): the geometry it can be
  // blocked by, drawn from its eye. Baked: drawn again when the eye, the size or the layer set changes.
  function projectorDepth(l, index, cfg, eye, aspect) {
    const [dw, dh] = projectorDepthSize(aspect, cfg.occSize);
    const end = cfg.occludersAll ? live.length : index;
    const sig = `${cfg.occludersAll}|` + live.slice(0, end).filter((g) => g.kind === 'geometry' && !g.aux).map((g) => `${g.name}:${g.enabled ? 1 : 0}`).join('|');
    const d = (l.depth ??= { target: gbufferTarget(dw, dh), valid: false, renders: 0 });
    if (d.w !== dw || d.h !== dh) { d.target.setSize(dw, dh); d.w = dw; d.h = dh; d.valid = false; }
    const key = [...eye.position, ...eye.target, eye.fov, eye.roll];
    if (cfg.occlusion === OCC_LIVE || !d.valid || d.sig !== sig || !same(d.key, key)) {
      renderGeometryFromEye(d.target, eye, dw, dh, end);
      d.key = key; d.sig = sig; d.valid = true; d.renders++;
    }
    return d;
  }
  const releaseDepth = (l) => { l.depth?.target.dispose(); l.depth = null; };

  // Set a projector's per-draw uniforms (Layer.Apply's projector part and SetProjectorDrawUniforms).
  function projectorUniforms(l, eye, src, lightPass, depth) {
    const u = l.uniforms, b = cameraBasis(eye);
    u.uProjPos.value.fromArray(b.position); u.uProjRight.value.fromArray(b.right);
    u.uProjUp.value.fromArray(b.up); u.uProjForward.value.fromArray(b.forward);
    u.uProjFov.value = b.fov;
    u.uProjOpacity.value = l.opacity; u.uProjBlend.value = l.blend;
    u.uPrevFrame.value = src.kind === SRC_PREVIOUS && prevFrame ? prevFrame.texture : null;
    u.uHasSource.value = src.has ? 1 : 0;
    u.uSourceSize.value.set(src.w, src.h);
    u.uProjFrameAspect.value = src.aspect;
    u.uLightPass.value = lightPass ? 1 : 0;
    u.uHasProjDepth.value = depth ? 1 : 0;
    u.uProjDepth.value = depth ? depth.target.textures[1] : null;
    u.uProjDepthSize.value.set(depth?.w ?? 1, depth?.h ?? 1);
    u.uProjDepthAspect.value = depth ? depth.w / Math.max(depth.h, 1) : 1;
    // The G-buffer is read only by the light pass. While the projection is being written into it,
    // these must not point at it, or the draw reads and writes the same textures.
    u.uGAlbedo.value = lightPass ? gbuffer.textures[0] : null;
    u.uGNormal.value = lightPass ? gbuffer.textures[1] : null;
    u.uGMaterial.value = lightPass ? gbuffer.textures[2] : null;
  }

  // Draw the projection into the G-buffer (BeginProjectorWrites .. EndProjectorWrites):
  //   albedo    rgb blended by the layer's blend mode, alpha (AO) kept
  //   normal    never written
  //   material  kept, except alpha with MAX (Emission) or blue with MIN (Plate's unlit mark)
  function writeProjection(l, mode) {
    const x = indexed;
    x.colorMaskiOES(0, true, true, true, false);
    x.colorMaskiOES(1, false, false, false, false);
    x.colorMaskiOES(2, false, false, mode === PROJ_PLATE, mode === PROJ_EMISSION);
    x.enableiOES(gl.BLEND, 0);
    x.blendEquationiOES(0, gl.FUNC_ADD);
    if (l.blend === 1) x.blendFunciOES(0, gl.ONE, gl.ONE);
    else if (l.blend === 3) x.blendFunciOES(0, gl.ONE, gl.ONE_MINUS_SRC_COLOR);
    else if (l.blend === 2) x.blendFunciOES(0, gl.DST_COLOR, gl.ZERO);
    else x.blendFunciOES(0, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    x.disableiOES(gl.BLEND, 1);
    if (mode === PROJ_EMISSION || mode === PROJ_PLATE) {
      x.enableiOES(gl.BLEND, 2);
      x.blendEquationiOES(2, mode === PROJ_PLATE ? gl.MIN : gl.MAX);
    } else x.disableiOES(gl.BLEND, 2);
    draw(l.mat, gbuffer);
    for (let i = 0; i < 3; i++) {
      x.colorMaskiOES(i, true, true, true, true);
      x.disableiOES(gl.BLEND, i);
      x.blendEquationiOES(i, gl.FUNC_ADD);
      x.blendFunciOES(i, gl.ONE, gl.ZERO);
    }
    renderer.resetState();                // three keeps its own record of the blend state: start it afresh
  }

  // A projector at its place in the stack. Returns a line for the diagnostics.
  function drawProjector(l, index, auxProducer, time, bar, basis) {
    const cfg = projectorSettings(reader(l));
    const eye = projectorFromRig(reader(l), time, bar);
    const src = projectorSource(l, cfg, auxProducer);
    let depth = null;
    if (cfg.occlusion !== OCC_OFF) {
      depth = projectorDepth(l, index, cfg, eye, src.aspect);
      setCamera(basis);
      shared.uResolution.value.set(w, h);
    } else releaseDepth(l);
    const what = `${['albedo', 'emission', 'plate', 'light'][cfg.mode]} from ${['its image', 'an aux buffer', 'the previous frame'][cfg.source]}`
      + (src.has ? ` (${src.w}×${src.h})` : ', which is empty') + (depth ? `, depth map ${depth.w}×${depth.h} drawn ${depth.renders}` : '');
    if (cfg.mode === PROJ_LIGHT) { lights.push({ l, eye, src, depth }); return what; }
    if (!indexed) return what + ': not drawn (see above)';
    l.uniforms.uSceneNormal.value = snapshotScene();          // the geometry below this projector
    projectorUniforms(l, eye, src, false, depth);
    writeProjection(l, cfg.mode);
    return what;
  }

  // Boil a buffer down to PROBE_N x PROBE_N bytes and say what's in it.
  function measure(texture) {
    probeMat.uniforms.uTex.value = texture;
    draw(probeMat, probeRT);
    renderer.readRenderTargetPixels(probeRT, 0, 0, PROBE_N, PROBE_N, probePx);
    let lit = 0, nan = 0, alpha = 0, max = 0;
    for (let i = 0; i < probePx.length; i += 4) {
      if (probePx[i] > 3) lit++;                 // > 3: some browsers add a little noise to readbacks
      if (probePx[i + 1] > 127) nan++;
      if (probePx[i + 2] > 3) alpha++;
      max = Math.max(max, probePx[i]);
    }
    const n = PROBE_N * PROBE_N, m = Math.min(max, 254) / 255;
    return { lit: lit / n, nan: nan / n, alpha: alpha / n, max: m / (1 - m) };
  }
  function framebufferOk(rt, what) {
    renderer.setRenderTarget(rt);
    const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (st !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) {
      problems.push(`the ${what} can't be drawn into in this browser (framebuffer status 0x${st.toString(16)})`);
      return false;
    }
    return true;
  }
  function drainErrors(where) {
    const names = { 0x500: 'INVALID_ENUM', 0x501: 'INVALID_VALUE', 0x502: 'INVALID_OPERATION', 0x505: 'OUT_OF_MEMORY', 0x506: 'INVALID_FRAMEBUFFER_OPERATION', 0x9242: 'CONTEXT_LOST' };
    const seen = new Set();
    for (let e = gl.getError(), i = 0; e !== gl.NO_ERROR && i < 8; e = gl.getError(), i++) seen.add(names[e] ?? `0x${e.toString(16)}`);
    return seen.size ? `${where}: GL error ${[...seen].join(', ')}` : null;
  }

  // What can be looked at on its own (setView): the picture after each layer, and the G-buffer.
  const views = [
    ...live.filter((l) => l.mat).map((l) => ({ name: `after ${l.name}`, layer: l })),
    ...(gbuffer ? ['albedo', 'normals', 'material'].map((n, i) => ({ name: `G-buffer ${n}`, g: i })) : []),
  ];

  return {
    layers: live,
    views: views.map((v) => v.name),
    problems,
    get ready() { return ready; },
    setView(i) { view = views[i] ?? null; },
    // The readout (perf.js): time each layer's drawing on the graphics card with `timer`, or stop (null).
    setTimer(timer) { gpu = timer ?? null; },
    // What the timer has measured: the size drawn at, and milliseconds for each layer that draws, in
    // the order of `views` (a layer that is off, or not measured yet, has none). A master light's time
    // includes its shadow maps, a simulate layer's its agents' step.
    size: () => [w, h],
    timings() {
      const parts = live.map((l, i) => ({ l, ms: gpu?.ms(`layer:${i}`) })).filter((x) => x.l.mat)
        .map((x) => ({ name: x.l.name, kind: x.l.kind, ms: x.l.enabled ? x.ms : undefined }));
      const present = gpu?.ms('present');
      const known = parts.filter((x) => x.ms !== undefined);
      return { width: w, height: h, geometry: gbuffer && gScale < 1 ? gSize() : null, layers: parts, present,
        total: gpu && (known.length || present !== undefined) ? known.reduce((a, x) => a + x.ms, present ?? 0) : undefined };
    },
    // Compile every shader before the first frame, one at a time, off the main thread where the
    // browser can (KHR_parallel_shader_compile). Big raymarchers take seconds to compile on Windows
    // (ANGLE turns them into HLSL), and compiling them inside the first frame freezes the tab.
    async prepare(onProgress) {
      const mats = [
        ...live.filter((l) => l.mat).map((l) => ({ name: l.name, mat: l.mat, rt: (l.kind === 'geometry' || l.kind === 'projector') && gbuffer ? gbuffer : scratch })),
        ...live.filter((l) => l.lightMat).map((l) => ({ name: l.name, mat: l.lightMat, rt: scratch })),
        { name: 'composite', mat: composite, rt: scratch }, { name: 'copy', mat: copy, rt: scratch },
        { name: 'probe', mat: probeMat, rt: probeRT }, { name: 'debug', mat: debugMat, rt: null },
        { name: 'present', mat: present, rt: null },
      ];
      let done = 0;
      for (const m of mats) {
        onProgress?.(done++, mats.length, m.name);
        quad.material = m.mat;
        renderer.setRenderTarget(m.rt);            // the program is keyed on the target it draws into
        try { await renderer.compileAsync(scene, camera); }
        catch (e) { problems.push(`${m.name}: ${e.message}`); }
      }
      renderer.setRenderTarget(null);
      ready = true;
      onProgress?.(mats.length, mats.length, '');
    },
    // Measure every layer's output on the next frame; resolves with lines for the panel.
    probe() { return new Promise((resolve) => { probeNext = resolve; }); },
    resize(width, height) {
      w = Math.max(2, Math.floor(width)); h = Math.max(2, Math.floor(height));
      for (const t of targets()) t.setSize(w, h);
      gbuffer?.setSize(...gSize()); snapshot?.setSize(...gSize());
      shared.uResolution.value.set(w, h);
    },
    // The caller sets param uniforms on layers[i].uniforms first. time: wall-clock seconds;
    // beat/bar: the song clock's running totals, as ReVuzz pushes them.
    render({ time, beat, bar }) {
      if (!ready) return;
      const keep = renderer.autoClear;
      renderer.autoClear = false;
      const probing = probeNext, report = [];
      probeNext = null;
      if (probing) {
        drainErrors('');
        report.push(`drawing at ${w}×${h}, float buffers ${floatTargets ? 'ok' : 'MISSING'}, background compile ${ext('KHR_parallel_shader_compile') ? 'ok' : 'not available'}`);
        framebufferOk(acc[0], 'picture buffer');
        if (gbuffer) framebufferOk(gbuffer, 'G-buffer (3 float targets + depth)');
      }
      const pct = (x) => `${Math.round(x * 100)}%`;
      const desc = (m) => m.nan > 0 ? `NaN in ${pct(m.nan)} of it` : m.lit === 0 ? 'all black' : `lit over ${pct(m.lit)}, peak ${m.max.toFixed(2)}`;
      const say = (l, what, m) => report.push(`${l.name} (${l.kind}) ${what}: ${desc(m)}`);
      let stopped = null;

      // Shared engine state, from the first camera layer and the light layer that carries the rig.
      const camLayer = live.find((l) => l.kind === 'camera');
      const lightLayer = live.find((l) => l.kind === 'light' && isParam(l, 'uKeyAz'));
      const pose = camLayer ? cameraFromRig(reader(camLayer), time, bar) : fallbackCamera();
      const cam = cameraBasis(pose);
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
      lights.length = 0;
      // A projector whose source is Previous needs the picture from before display post kept.
      const needsPrev = live.some((l) => l.enabled && l.kind === 'projector' && projectorSettings(reader(l)).source === SRC_PREVIOUS);
      if (!needsPrev && prevFrame) { prevFrame.dispose(); prevFrame = null; }
      let prevTaken = false, index = -1;
      for (const l of live) {
        index++;
        if (needsPrev && !prevTaken && l.enabled && isDisplayPost(l.shader)) {
          if (!prevFrame) { prevFrame = target(w, h); prevFrame.filled = false; }
          copy.uniforms.uTex.value = acc[0].texture;
          draw(copy, prevFrame);
          prevFrame.filled = true; prevTaken = true;
        }
        if (!l.enabled && l.depth) releaseDepth(l);
        if (!l.enabled || !l.mat) continue;
        const u = l.uniforms;
        u.uPrevious.value = acc[0].texture;
        if (failed.has(l.name)) continue;
        gpu?.begin(`layer:${index}`);                          // everything this layer draws, until the next one starts
        if (l.kind === 'projector') {
          if (!gbuffer) continue;                              // no deferred scene: nothing to project onto
          // A projector takes an aux buffer only while its source is Aux, so one on an image never
          // shifts the pairing of the consumers after it.
          let p = null;
          if (/\buAux\b/.test(sources[l.shader]) && projectorSettings(reader(l)).source === SRC_AUX) p = producers[consumer++] ?? null;
          u.uAux.value = p ? p.aux.texture : null;
          u.uHasAux.value = p ? 1 : 0;
          const line = drawProjector(l, index, p, time, bar, cam);
          if (probing) {
            report.push(`${l.name} (projector) throws ${line}`);
            const err = drainErrors(l.name); if (err) report.push(err);
          }
          if (view?.layer === l) { stopped = { tex: gbuffer.textures[0], mode: 0 }; break; }
          continue;
        }
        if (l.aux) {
          draw(l.mat, l.aux);
          if (probing) say(l, 'aux buffer', measure(l.aux.texture));
          if (view?.layer === l) { stopped = { tex: l.aux.texture, mode: 0 }; break; }
          continue;
        }
        if (l.consumesAux) {
          const p = producers[consumer++];
          u.uAux.value = p ? p.aux.texture : null;
          u.uHasAux.value = p ? 1 : 0;
        }
        if (l.kind === 'geometry') {
          if (l.readsScene) u.uSceneNormal.value = snapshotScene();
          draw(l.mat, gbuffer);
          if (probing) {
            const hit = measure(gbuffer.textures[1]), alb = measure(gbuffer.textures[0]);
            report.push(`${l.name} (geometry) G-buffer so far: surfaces over ${pct(hit.alpha)} of the frame, albedo ${alb.nan > 0 ? 'has NaN' : alb.lit === 0 ? 'all black' : `peak ${alb.max.toFixed(2)}`}`);
            const err = drainErrors(l.name); if (err) report.push(err);
          }
          if (view?.layer === l) { stopped = { tex: gbuffer.textures[0], mode: 0 }; break; }
          continue;
        }
        // The master light (the one that carries the key-light rig) gets its shadow maps first.
        if (l === lightLayer && gbuffer) {
          updateShadows(l, pose, cam, light, sky);
          if (probing && shadows) {
            report.push(`${l.name} shadow maps: ${shadows.size}×${shadows.size}, key light cube drawn ${shadows.keyRenders} time${shadows.keyRenders === 1 ? '' : 's'}`
              + (shadows.caster ? `, ${shadows.caster === 1 ? 'sun' : 'moon'} map drawn ${shadows.sunRenders}` : ', no sun or moon map'));
            const err = drainErrors(`${l.name} shadow maps`); if (err) report.push(err);
          }
        }
        if (l.sim) {
          l.sim.step({ time, v: reader(l), cam, aspect: w / h, sceneNormal: gbuffer ? gbuffer.textures[1] : null });
          u.uField.value = l.sim.field;
          if (probing) { report.push(`${l.name}: ${l.sim.info}; its field: ${desc(measure(l.sim.field))}`); const err = drainErrors(`${l.name} simulation`); if (err) report.push(err); }
        }
        let content = scratch;
        if (l.hist) { u.uFeedback.value = l.hist[0].texture; content = l.hist[1]; }
        draw(l.mat, content);
        // Light-mode projectors add their light into the master light's picture before it is
        // composited, so its fog and blend apply to them as to the key light.
        if (l === lightLayer && gbuffer && lights.length) {
          for (const pl of lights) {
            projectorUniforms(pl.l, pl.eye, pl.src, true, pl.depth);
            draw(pl.l.lightMat, content);
          }
          lights.length = 0;
        }
        composite.uniforms.uDst.value = acc[0].texture;
        composite.uniforms.uSrc.value = content.texture;
        composite.uniforms.uBlend.value = l.blend;
        composite.uniforms.uOpacity.value = l.opacity;
        draw(composite, acc[1]);
        acc = [acc[1], acc[0]];
        if (probing) {
          const own = measure(content.texture);
          report.push(`${l.name} (${l.kind}) draws: ${desc(own)}; picture after it: ${desc(measure(acc[0].texture))}`);
          const err = drainErrors(l.name); if (err) report.push(err);
        }
        if (l.hist) l.hist = [l.hist[1], l.hist[0]];
        if (view?.layer === l) { stopped = { tex: acc[0].texture, mode: 0 }; break; }
      }
      if (view && 'g' in view) stopped = { tex: gbuffer.textures[view.g], mode: view.g === 1 ? 1 : 2 };
      gpu?.begin('present');
      if (stopped) {
        debugMat.uniforms.uTex.value = stopped.tex; debugMat.uniforms.uMode.value = stopped.mode;
        draw(debugMat, null);
      } else {
        present.uniforms.uTex.value = acc[0].texture;
        draw(present, null);
      }
      gpu?.end();
      if (probing) {
        const end = measure(acc[0].texture);
        probing({ lines: report, black: end.lit === 0 && end.nan === 0, nan: end.nan > 0 });
      }
      renderer.autoClear = keep;
    },
    dispose() {
      for (const t of targets()) t.dispose();
      gbuffer?.dispose(); snapshot?.dispose();
      releaseShadows();
      for (const l of live) { l.mat?.dispose(); l.lightMat?.dispose(); releaseDepth(l); l.sim?.dispose(); }
      composite.dispose(); present.dispose(); copy.dispose(); probeMat.dispose(); debugMat.dispose();
      probeRT.dispose(); quad.geometry.dispose();
      renderer.debug.onShaderError = prevOnError;
    },
  };
}
