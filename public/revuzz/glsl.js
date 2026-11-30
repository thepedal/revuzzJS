// Read ReVuzz .frag files in the browser. ReVuzz compiles each .frag verbatim as desktop GLSL 4.60
// with a JSON "@revuzz" header in a block comment (see ReVuzz notes/ReVuzz_Shader_Authoring.md).
// WebGL2 wants GLSL ES 3.00, which already has `in`/`out` and texture(), so the forward shaders
// (generators and effects) need only their #version swapped and a default precision.
// No DOM or three.js here, so it can be unit tested in Node.

const HEADER = /\/\*@revuzz([\s\S]*?)\*\//;

// The header as ReVuzz reads it: { kind, feedback, blend, params: [{ name, type, default, min, max, ... }] }.
// Fixed plumbing shaders (composite.frag, present.frag) have none; they get an empty header.
export function parseHeader(src) {
  const m = HEADER.exec(src);
  if (!m) return { kind: null, feedback: false, aux: false, auxMip: false, blend: 'normal', compute: '', agents: 0, grid: 0, sim: '', sdf: '', params: [], textures: [] };
  const h = JSON.parse(m[1]);
  return {
    kind: h.kind ?? null,
    feedback: !!h.feedback,
    aux: !!h.aux,          // an invisible precompute: drawn to its own buffer, read by a later layer as uAux
    auxMip: !!h.auxMip,    // that buffer tiles (repeat wrap) and is mipmapped
    blend: String(h.blend ?? 'normal').toLowerCase(),
    // Simulate layers (sim.js): the compute rule's file, the agent count, the field size, and which
    // substrate runs it ('' or "field" is physarum's).
    compute: typeof h.compute === 'string' ? h.compute : '',
    agents: Number.isInteger(h.agents) ? h.agents : 0,
    grid: Number.isInteger(h.grid) ? h.grid : 0,
    sim: typeof h.sim === 'string' ? h.sim : '',
    sdf: typeof h.sdf === 'string' ? h.sdf : '',
    params: Array.isArray(h.params) ? h.params : [],
    // Image and video inputs. Each also gets a float <name>Linear: 1 for an HDR image.
    textures: textureSlots(h),
  };
}

// The sampler names a header asks the engine to feed (ShaderHeader.cs): the older "video" key (any
// string, even "") is one slot named uVideo, then "textures": each a name or { "name": ... }.
function textureSlots(h) {
  const out = [];
  if (typeof h.video === 'string') out.push('uVideo');
  for (const t of Array.isArray(h.textures) ? h.textures : []) {
    const name = typeof t === 'string' ? t : (t && typeof t === 'object' && typeof t.name === 'string' ? t.name : '');
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

// The typed-string params of a header ("type": "text"): each is baked to a distance-field texture and
// bound to the sampler of the same name (text.js). { name, default, font, px }.
export function textParams(header) {
  return header.params.filter((p) => p.type === 'text' && typeof p.name === 'string').map((p) => ({
    name: p.name, default: typeof p.default === 'string' ? p.default : '',
    font: typeof p.font === 'string' ? p.font : '',
    px: Number.isInteger(p.sdfPx) ? p.sdfPx : Number.isInteger(p.px) ? p.px : 0,
  }));
}

// The font a layer's text bakes in (Layer.EffectiveFontName): what its font-select param holds
// (texts: the project's TextValues for the layer), else the text param's own "font", else '' for
// the first .ttf found.
export function fontChoice(header, texts, textParam) {
  const fp = header.params.find((p) => p.type === 'font');
  const picked = fp ? (typeof texts?.[fp.name] === 'string' ? texts[fp.name] : (typeof fp.default === 'string' ? fp.default : '')) : '';
  return picked || textParam.font || '';
}

// Layer kinds the browser stack draws. A simulate layer is drawn when its substrate is one sim.js
// has (the scene checks that once the shader's header is read).
export const SUPPORTED_KINDS = new Set(['generator', 'effect', 'camera', 'geometry', 'light', 'projector', 'simulate']);

// The other files a shader's header names: a simulate layer's compute rule and its SDF map.
export function headerFiles(src) {
  try { const h = parseHeader(src); return [h.compute, h.sdf].map((f) => String(f).split(/[\\/]/).pop()).filter((f) => /^[\w.-]+\.(comp|frag|glsl)$/.test(f)); }
  catch { return []; }
}

// Uniforms the stack sets on every layer, as ReVuzz's Layer.Apply and LayerStack do.
export const STANDARD_UNIFORMS = new Set([
  'uTime', 'uBeat', 'uBar', 'uResolution', 'uPrevious', 'uFeedback', 'uAux', 'uHasAux',
  'uCamPos', 'uCamRight', 'uCamUp', 'uCamForward', 'uCamFov',
  'uLightPos', 'uSunDir', 'uMoonDir', 'uSunsetWarmth', 'uMoonPhase',
  'gAlbedo', 'gNormal', 'gMaterial', 'uHasScene', 'uSceneNormal', 'uField',
  // A projector layer's eye, source and depth map (stack.js drawProjector).
  'uProjPos', 'uProjRight', 'uProjUp', 'uProjForward', 'uProjFov', 'uProjOpacity', 'uProjBlend',
  'uPrevFrame', 'uHasSource', 'uSourceSize', 'uProjFrameAspect', 'uLightPass', 'uGAlbedo', 'uGNormal', 'uGMaterial',
  'uProjDepth', 'uHasProjDepth', 'uProjDepthSize', 'uProjDepthAspect',
  // The master light's shadow maps (stack.js updateShadows).
  'uKeyShadowCube', 'uHasKeyShadow', 'uKeyShadowSize', 'uSunShadowMap', 'uSunShadowCaster', 'uSunShadowPos',
  'uSunShadowRight', 'uSunShadowUp', 'uSunShadowForward', 'uSunShadowFov', 'uSunShadowSize',
]);

export function declaredUniforms(src) {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const out = [];
  for (const m of code.matchAll(/\buniform\s+\w+\s+([^;]+);/g)) {
    // `uniform float uA, uB;` declares several names.
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/[\s[]/)[0];
      if (name) out.push(name);
    }
  }
  return out;
}

// Uniforms a shader needs that its header params, its image inputs and the stack don't provide.
export function missingUniforms(src, header = parseHeader(src)) {
  const own = new Set(header.params.map((p) => p.name));
  for (const t of header.textures) { own.add(t); own.add(t + 'Linear'); }
  return declaredUniforms(src).filter((u) => !own.has(u) && !STANDARD_UNIFORMS.has(u));
}

// GLSL 4.60 core -> GLSL ES 3.00 body. three.js adds `#version 300 es` itself for a
// RawShaderMaterial with glslVersion GLSL3, so drop ours and add the precision ES requires.
// Two desktop-only things the built-ins use are patched:
//   textureQueryLevels(s)  -> the level count of a full mip chain, from textureSize
//   layout(binding = N)    -> removed (ES 3.00 has no binding qualifier; samplers are set by name)
export function toWebGL2(src) {
  const body = src.replace(/^\s*#version[^\n]*\n/, '')
    .replace(/layout\s*\(\s*binding\s*=\s*\d+\s*\)\s*/g, '');
  return 'precision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp samplerCube;\n'
    + '#define REVUZZ_WEBGL2 1\n'
    + '#define textureQueryLevels(s) (1 + int(floor(log2(float(max(textureSize(s, 0).x, textureSize(s, 0).y))))))\n'
    + body;
}

// The single vertex shader every ReVuzz pass shares: a fullscreen quad with vUv in 0..1.
export const VERTEX = `in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// Float params that make sense on a fader. Dropdowns (labels) and on/off switches stay at their base.
export function routableParams(header) {
  return header.params.filter((p) => p.type === 'float' && !p.labels
    && Number.isFinite(p.min) && Number.isFinite(p.max) && p.max > p.min);
}
