// Read a ReVuzz project (.revuzz, the JSON scene file ReVuzz saves; see ReVuzz Project/ProjectDto.cs)
// and keep the layers this browser port can draw. No DOM or three.js here, so it can be unit tested.
//
// What's used:     Layers[].Name, Shader, Kind, Blend, Opacity, Enabled, Feedback, ParamBases, ColorBases
// Mappings and Mixers are read by mapping.js, and Automation by automation.js, from the same file
// (parseProject returns it as `project`).
// Also used:      Layers[].Textures and Video (image and video inputs, by file name; see media.js)
// Also used:      Layers[].TextValues (the words of a text param and the font picked; see text.js)
// Nothing a layer holds is ignored; a simulate layer whose substrate isn't ported is left out by the scene.

import { SUPPORTED_KINDS, headerFiles } from './glsl.js';

// ReVuzz BlendMode codes, as composite.frag reads them from uBlend.
export const BLEND = { normal: 0, add: 1, multiply: 2, screen: 3 };

export function blendCode(name) {
  return BLEND[String(name ?? 'normal').toLowerCase()] ?? 0;
}

// "pack/sub/x.frag" or "pack\\x.frag" -> "x.frag"; null if it isn't a .frag name.
export function shaderFile(ref) {
  const base = String(ref ?? '').split(/[\\/]/).pop();
  return /^[\w.-]+\.frag$/.test(base) ? base : null;
}

// What a slot's file is, as ReVuzz's TextureSlot decides it from the extension: a still image, or else
// a video. (ReVuzz hands .gif and .webp to ffmpeg; here the browser decodes them, animation and all.)
export const IMAGE_EXT = /\.(png|jpe?g|webp|bmp|tga|gif|hdr|exr)$/i;
export const isImage = (file) => IMAGE_EXT.test(String(file));
// Anything else with an extension is taken for a video. MEDIA_EXT is for picking files out of a
// folder, where most files are something else.
export const MEDIA_EXT = /\.(png|jpe?g|webp|bmp|tga|gif|hdr|exr|mp4|m4v|mov|webm|mkv|avi|ogv|ogg|mpg|mpeg|wmv|flv|ts|mts|m2ts|3gp)$/i;

// "media\\sky.hdr" -> "sky.hdr"
const baseName = (ref) => String(ref ?? '').split(/[\\/]/).pop();

// A layer's image and video inputs, { sampler name: file name }. The legacy single Video slot is uVideo.
function layerMedia(l) {
  const out = {};
  const slots = { ...(l?.Video ? { uVideo: l.Video } : {}), ...(l?.Textures ?? {}) };
  for (const [slot, ref] of Object.entries(slots)) {
    const file = baseName(ref);
    if (/\.[A-Za-z0-9]+$/.test(file)) out[slot] = file;
  }
  return out;
}

const strings = (o) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([, v]) => typeof v === 'string'));

// Fonts: a text layer's font pick is a file name among its TextValues.
export const FONT_EXT = /\.(ttf|otf|ttc)$/i;
export const AUTO_FONT = 'font:auto';                 // where the page keeps "the first .ttf found"

// { named: the font files a project's text layers pick, any: whether it has text layers at all }.
export function fontNames(text) {
  try {
    const values = JSON.parse(text).Layers.flatMap((l) => Object.values(strings(l?.TextValues)));
    const layers = JSON.parse(text).Layers.filter((l) => l?.TextValues && typeof l.TextValues === 'object');
    return { named: new Set(values.map(baseName).filter((v) => FONT_EXT.test(v))), any: layers.length > 0 };
  } catch { return { named: new Set(), any: false }; }
}

// The image and video file names a project's layers use.
export function mediaNames(text) {
  try { return new Set(JSON.parse(text).Layers.flatMap((l) => Object.values(layerMedia(l)))); }
  catch { return new Set(); }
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
    if (!SUPPORTED_KINDS.has(kind)) { skipped.push({ name, reason: `${kind} layers aren't in the browser port yet` }); continue; }
    // ReVuzz stores a library shader by its path under shaders/ ("pedal_pack_01/aux_producers/x.frag").
    // Here shaders are looked up by file name alone, as an import holds them.
    const shader = shaderFile(l.Shader);
    if (!shader) { skipped.push({ name, reason: `shader "${l.Shader}" is not a .frag name` }); continue; }
    let unique = name, n = 2;
    while (used.has(unique)) unique = `${name}${n++}`;
    used.add(unique);
    layers.push({
      name: unique,
      shader,
      kind,
      blend: blendCode(l.Blend),
      opacity: Number.isFinite(l.Opacity) ? l.Opacity : 1,
      enabled: l.Enabled !== false,
      feedback: !!l.Feedback,
      bases: { ...(l.ParamBases ?? {}) },
      colors: { ...(l.ColorBases ?? {}) },
      texts: strings(l.TextValues),      // { uText: 'REVUZZ', uFont: 'Inter.ttf' }: text params and font picks
      textures: layerMedia(l),           // { uEnvMap: 'studio.hdr' }: image and video inputs, by file name
    });
  }
  return { layers, skipped, project: p };
}

// ---- importing a project from the page ---------------------------------------------------------

export const IMPORT_STORE = 'revuzzjs.revuzz.import';

// What a file picked in the import dialog is, from its name and text:
//   { kind: 'project', data }   a .revuzz scene file (any JSON with a Layers list)
//   { kind: 'shader' }          a .frag
//   { kind: 'image' }           an image or a video (an environment map or a texture)
//   { kind: 'sidecar', hint }   ReVuzz's <project>.revuzz.nodes.json node-layout file, or the desktop app's
//                               <project>.revuzz.revuzzjs.json routing file; neither holds a scene
//   { kind: 'other' }           anything else (a ReVuzzJS preset, or not for us)
export function classifyImport(name, text) {
  const lower = String(name).toLowerCase();
  if (lower.endsWith('.frag') || lower.endsWith('.comp')) return { kind: 'shader' };
  if (MEDIA_EXT.test(lower)) return { kind: 'image' };
  if (lower.endsWith('.revuzzjs.json')) {
    return { kind: 'sidecar', hint: `${name} holds the routing the desktop app saved for a project. Open the project itself: ${name.slice(0, -'.revuzzjs.json'.length)}` };
  }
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

// The .frag file names a project's layers use (all kinds, so the list stays right as more kinds port).
export function shaderNames(text) {
  try { return new Set(JSON.parse(text).Layers.map((l) => shaderFile(l?.Shader)).filter(Boolean)); }
  catch { return new Set(); }
}

// Merge picked shaders into an import, keeping only the ones its project uses, so that picking a whole
// shaders folder doesn't fill the browser's storage: the layers' .frag files, and the files those name
// in their headers (a simulate layer's compute rule). Returns the names that were added.
export function addShaders(imp, frags) {
  const wanted = shaderNames(imp.text), added = [];
  const take = (name) => {
    if (!(name in frags) || added.includes(name)) return;
    imp.shaders[name] = frags[name];
    added.push(name);
  };
  for (const name of Object.keys(frags)) if (wanted.has(name)) take(name);
  for (const name of [...wanted]) for (const f of headerFiles(imp.shaders[name] ?? '')) take(f);
  return added;
}
