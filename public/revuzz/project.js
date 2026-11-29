// Read a ReVuzz project (.revuzz, the JSON scene file ReVuzz saves; see ReVuzz Project/ProjectDto.cs)
// and keep the layers this browser port can draw. No DOM or three.js here, so it can be unit tested.
//
// What's used:     Layers[].Name, Shader, Kind, Blend, Opacity, Enabled, Feedback, ParamBases, ColorBases
// Mappings and Mixers are read by mapping.js from the same file (parseProject returns it as `project`).
// What's ignored:  Automation, textures, video and text slots, and every 3D layer kind.

import { FORWARD_KINDS } from './glsl.js';

// ReVuzz BlendMode codes, as composite.frag reads them from uBlend.
export const BLEND = { normal: 0, add: 1, multiply: 2, screen: 3 };

export function blendCode(name) {
  return BLEND[String(name ?? 'normal').toLowerCase()] ?? 0;
}

// Returns { layers: [...], skipped: [{ name, reason }], project }. Names are made unique, since routing
// targets are named after them.
export function parseProject(json) {
  const p = typeof json === 'string' ? JSON.parse(json) : json;
  if (!p || typeof p !== 'object' || !Array.isArray(p.Layers)) throw new Error('not a ReVuzz project (no Layers)');
  const layers = [], skipped = [], used = new Set();
  for (const l of p.Layers) {
    const kind = String(l.Kind ?? 'Generator').toLowerCase();
    const name = String(l.Name || String(l.Shader ?? '').replace(/\.frag$/, '') || 'layer');
    if (!FORWARD_KINDS.has(kind)) { skipped.push({ name, reason: `${kind} layers need ReVuzz's 3D pipeline` }); continue; }
    if (!/^[\w.-]+\.frag$/.test(String(l.Shader ?? ''))) { skipped.push({ name, reason: `shader "${l.Shader}" is not a plain .frag name` }); continue; }
    let unique = name, n = 2;
    while (used.has(unique)) unique = `${name}${n++}`;
    used.add(unique);
    layers.push({
      name: unique,
      shader: l.Shader,
      kind,
      blend: blendCode(l.Blend),
      opacity: Number.isFinite(l.Opacity) ? l.Opacity : 1,
      enabled: l.Enabled !== false,
      feedback: !!l.Feedback,
      bases: { ...(l.ParamBases ?? {}) },
      colors: { ...(l.ColorBases ?? {}) },
    });
  }
  return { layers, skipped, project: p };
}

// ---- importing a project from the page ---------------------------------------------------------

export const IMPORT_STORE = 'revuzzjs.revuzz.import';

// What a file picked in the import dialog is, from its name and text:
//   { kind: 'project', data }   a .revuzz scene file (any JSON with a Layers list)
//   { kind: 'shader' }          a .frag
//   { kind: 'sidecar', hint }   ReVuzz's <project>.revuzz.nodes.json node-layout file, which holds no scene
//   { kind: 'other' }           anything else (a ReVuzzJS preset, or not for us)
export function classifyImport(name, text) {
  const lower = String(name).toLowerCase();
  if (lower.endsWith('.frag')) return { kind: 'shader' };
  if (lower.endsWith('.nodes.json')) {
    return { kind: 'sidecar', hint: `${name} is ReVuzz's node-layout file, not the project. Pick ${name.slice(0, -'.nodes.json'.length)} instead` };
  }
  let data;
  try { data = JSON.parse(text); } catch { return { kind: 'other' }; }
  if (data && typeof data === 'object' && !Array.isArray(data) && Array.isArray(data.Layers)) return { kind: 'project', data };
  return { kind: 'other' };
}

// The stored import: { name, text, shaders: { 'x.frag': '<glsl>' } }, or null.
export function readImport(storage) {
  try {
    const v = JSON.parse(storage.getItem(IMPORT_STORE));
    if (v && typeof v.text === 'string') return { name: String(v.name ?? 'project'), text: v.text, shaders: { ...(v.shaders ?? {}) } };
  } catch {}
  return null;
}

export function writeImport(storage, imp) {
  if (imp) storage.setItem(IMPORT_STORE, JSON.stringify(imp)); else storage.removeItem(IMPORT_STORE);
}
