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
  if (!m) return { kind: null, feedback: false, aux: false, auxMip: false, blend: 'normal', params: [] };
  const h = JSON.parse(m[1]);
  return {
    kind: h.kind ?? null,
    feedback: !!h.feedback,
    aux: !!h.aux,          // an invisible precompute: drawn to its own buffer, read by a later layer as uAux
    auxMip: !!h.auxMip,    // that buffer tiles (repeat wrap) and is mipmapped
    blend: String(h.blend ?? 'normal').toLowerCase(),
    params: Array.isArray(h.params) ? h.params : [],
  };
}

// Kinds that render as one fullscreen pass into the 2D composite. The 3D kinds (geometry, light,
// camera, projector, simulate) need ReVuzz's deferred G-buffer, shadow maps or compute, which WebGL2
// doesn't have, so they are skipped.
export const FORWARD_KINDS = new Set(['generator', 'effect']);

// Uniforms the stack sets on every layer, as ReVuzz's Layer.Apply does for forward layers.
// A shader that declares something else outside its params (uCamPos, uEnvMap, uVideo, ...) needs
// engine state this port doesn't have yet.
export const STANDARD_UNIFORMS = new Set(['uTime', 'uBeat', 'uBar', 'uResolution', 'uPrevious', 'uFeedback', 'uAux', 'uHasAux']);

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

// Uniforms a shader needs that neither its header params nor the stack provide.
export function missingUniforms(src, header = parseHeader(src)) {
  const params = new Set(header.params.map((p) => p.name));
  return declaredUniforms(src).filter((u) => !params.has(u) && !STANDARD_UNIFORMS.has(u));
}

// GLSL 4.60 core -> GLSL ES 3.00 body. three.js adds `#version 300 es` itself for a
// RawShaderMaterial with glslVersion GLSL3, so drop ours and add the precision ES requires.
export function toWebGL2(src) {
  const body = src.replace(/^\s*#version[^\n]*\n/, '');
  return 'precision highp float;\nprecision highp int;\n#define REVUZZ_WEBGL2 1\n' + body;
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
