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
