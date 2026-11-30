// Project files for the desktop app: reading a ReVuzz project and the files it uses from disk, and
// the ReVuzzJS file kept beside it. No Electron in here, so `npm test` can cover it.
//
// The .revuzz file is ReVuzz's. This app plays it and never writes to it: Save writes only
//
//   <project>.revuzz.revuzzjs.json
//     { format: 'revuzzjs.project', version: 1, project: 'sprawl.revuzz', savedAt: ISO time,
//       routing: { smooth, route: { '<layer>.<Param>': { src, gain, manual } } } }
//
// which holds what can be changed here: the panel's overrides of the project's params. Save As
// copies the .revuzz byte for byte, so layers, slots and tracks this port doesn't draw yet (shadow
// maps, projector and simulate layers, video and text inputs, automation) come through untouched.

import fs from 'node:fs';
import path from 'node:path';
import { SUPPORTED_KINDS } from '../public/revuzz/glsl.js';

export const FORMAT = 'revuzzjs.project';
export const VERSION = 1;
export const SIDECAR_EXT = '.revuzzjs.json';
export const NODES_EXT = '.nodes.json';              // ReVuzz's own node-layout file
export const IMAGE_EXT = /\.(png|jpe?g|webp|bmp|hdr|exr)$/i;
export const MAX_RECENT = 10;

export const sidecarPath = (file) => file + SIDECAR_EXT;

// ---- what a project refers to -------------------------------------------------------------------

const baseName = (ref) => String(ref ?? '').split(/[\\/]/).pop();

// { shaders: [{ ref, played }], images: [ref] } as written in the project, one entry per file name.
export function projectRefs(text) {
  const p = JSON.parse(text);
  if (!p || typeof p !== 'object' || !Array.isArray(p.Layers)) throw new Error('not a ReVuzz project (no Layers)');
  const shaders = new Map(), images = new Map();
  for (const l of p.Layers) {
    if (!l || typeof l !== 'object') continue;
    const s = baseName(l.Shader);
    // played: a layer kind the port draws. Only those are worth reporting when the file can't be found.
    const played = SUPPORTED_KINDS.has(String(l.Kind ?? 'Generator').toLowerCase());
    if (/^[\w.-]+\.frag$/.test(s)) shaders.set(s, { ref: String(l.Shader), played: played || !!shaders.get(s)?.played });
    for (const ref of [l.Video, ...Object.values(l.Textures ?? {})]) {
      const f = baseName(ref);
      if (IMAGE_EXT.test(f) && !images.has(f)) images.set(f, String(ref));
    }
  }
  return { shaders: [...shaders.values()], images: [...images.values()] };
}

// A folder's files by lower-cased name, a few levels down. Built once per folder per open.
function indexDir(dir, depth = 5, budget = { left: 20000 }, out = new Map()) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  const dirs = [];
  for (const e of entries) {
    if (budget.left-- <= 0) return out;
    if (e.isDirectory()) { if (!/^(node_modules|\.git|\$RECYCLE\.BIN)$/i.test(e.name)) dirs.push(e.name); }
    else { const k = e.name.toLowerCase(); if (!out.has(k)) out.set(k, path.join(dir, e.name)); }
  }
  if (depth > 0) for (const d of dirs) indexDir(path.join(dir, d), depth - 1, budget, out);
  return out;
}

const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };

// Where a file the project names is: the path as written (absolute, or under the project's folder
// or its shaders/ or media/), else any file of that name under the project's folder, else under
// one of the library folders. Returns null if it isn't found.
export function makeResolver(projectDir, libraryDirs = []) {
  const indexes = new Map();
  const index = (dir) => { if (!indexes.has(dir)) indexes.set(dir, indexDir(dir)); return indexes.get(dir); };
  return (ref) => {
    const rel = String(ref).replace(/\\/g, '/');
    const base = rel.split('/').pop();
    if (path.isAbsolute(rel) || /^[a-zA-Z]:\//.test(rel)) { if (isFile(rel)) return path.normalize(rel); }
    else {
      for (const sub of ['', 'shaders', 'media']) {
        const f = path.join(projectDir, sub, rel);
        if (isFile(f)) return f;
      }
    }
    for (const dir of [projectDir, ...libraryDirs]) {
      const hit = index(dir).get(base.toLowerCase());
      if (hit) return hit;
    }
    return null;
  };
}

// Read a project and what it uses. builtin(name) says whether the app ships a shader of that name.
// Returns { file, name, text, shaders: { 'x.frag': source }, images: { 'sky.hdr': path },
//           missing: [file name], local: [path under the project's folder], routing, sidecarError }.
export function readProject(file, { libraryDirs = [], builtin = () => false } = {}) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const refs = projectRefs(text);
  const dir = path.dirname(file);
  const resolve = makeResolver(dir, libraryDirs);
  const shaders = {}, images = {}, missing = [], local = [];
  const inProject = (f) => !path.relative(dir, f).startsWith('..') && !path.isAbsolute(path.relative(dir, f));
  for (const { ref, played } of refs.shaders) {
    const name = baseName(ref), f = resolve(ref);
    if (f) { shaders[name] = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''); if (inProject(f)) local.push(f); }
    else if (played && !builtin(name)) missing.push(name);
  }
  for (const ref of refs.images) {
    const name = baseName(ref), f = resolve(ref);
    if (f) { images[name] = f; if (inProject(f)) local.push(f); } else missing.push(name);
  }
  let routing = null, sidecarError = null;
  try { routing = parseSidecar(fs.readFileSync(sidecarPath(file), 'utf8')).routing; }
  catch (e) { if (e.code !== 'ENOENT') sidecarError = e.message; }
  return { file, name: path.basename(file), text, shaders, images, missing, local, routing, sidecarError };
}

// ---- the ReVuzzJS file beside the project -------------------------------------------------------

const cleanGain = (g) => (Number.isFinite(Number(g)) && Number(g) > 0 ? Math.min(64, Math.max(0.05, Number(g))) : 1);

// Routing as it is compared and stored: only targets that have a source, since a cleared target
// is the same as one never touched (the project drives it).
export function cleanRouting(r) {
  const route = {};
  for (const [t, v] of Object.entries(r?.route ?? {})) {
    if (v && typeof v === 'object' && typeof v.src === 'string' && v.src) route[t] = { src: v.src, gain: cleanGain(v.gain), manual: true };
  }
  return { smooth: r?.smooth !== false, route };
}

export function parseSidecar(text) {
  let d;
  try { d = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch { throw new Error('not a JSON file'); }
  if (d?.format !== FORMAT) throw new Error(`not a ReVuzzJS project file (format "${d?.format ?? 'missing'}")`);
  if (!(Number(d.version) >= 1)) throw new Error('missing version');
  if (Number(d.version) > VERSION) throw new Error(`version ${d.version} is newer than this app understands`);
  return { project: typeof d.project === 'string' ? d.project : null, routing: cleanRouting(d.routing) };
}

// What Save writes. `now` is what the panel holds, `targets` the params this project has on the
// page, `saved` what the file held before. Overrides of params the page doesn't have (a layer whose
// shader is missing today, or isn't in the port yet) are carried over from `saved`, not dropped.
export function mergeRouting(saved, now, targets) {
  const known = new Set(targets), old = cleanRouting(saved), cur = cleanRouting(now);
  const route = {};
  for (const [t, v] of Object.entries(old.route)) if (!known.has(t)) route[t] = v;
  for (const [t, v] of Object.entries(cur.route)) if (known.has(t)) route[t] = v;
  return { smooth: cur.smooth, route };
}

const key = (r) => JSON.stringify([r.smooth, Object.keys(r.route).sort().map((t) => [t, r.route[t].src, Math.round(r.route[t].gain * 1000)])]);

// Has the panel's routing moved away from what the file holds?
export function isDirty(saved, now, targets) {
  return key(mergeRouting(saved, now, targets)) !== key(cleanRouting(saved));
}

export function sidecarText(projectName, routing, now = new Date()) {
  return JSON.stringify({ format: FORMAT, version: VERSION, project: projectName, savedAt: now.toISOString(), routing: cleanRouting(routing) }, null, 2) + '\n';
}

// Write beside the target and rename over it, so a crash mid-write can't leave half a file.
export function writeFileSafe(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  try { fs.renameSync(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
}

export function saveSidecar(file, routing, now = new Date()) {
  writeFileSafe(sidecarPath(file), sidecarText(path.basename(file), routing, now));
}

// Save As. With a source file: copy it byte for byte, with ReVuzz's node layout, and (into another
// folder) the project's own shaders and images at the same places under the new folder; a file that
// is already there is left alone. Without one (a project imported in the panel): write its text.
// Returns the number of files copied alongside.
export function saveProjectAs(dest, { source = null, text = null, local = [] } = {}) {
  let copied = 0;
  if (source && path.resolve(source) !== path.resolve(dest)) {
    fs.copyFileSync(source, dest);
    if (isFile(source + NODES_EXT)) fs.copyFileSync(source + NODES_EXT, dest + NODES_EXT);
    const from = path.dirname(path.resolve(source)), to = path.dirname(path.resolve(dest));
    if (from !== to) for (const f of local) {
      const target = path.join(to, path.relative(from, f));
      if (fs.existsSync(target)) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(f, target);
      copied++;
    }
  } else if (!source) {
    if (typeof text !== 'string') throw new Error('nothing to save');
    writeFileSafe(dest, text);
  }
  return copied;
}

// ---- recent projects ----------------------------------------------------------------------------

export function addRecent(list, file) {
  const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  return [file, ...(list ?? []).filter((f) => !same(f, file))].slice(0, MAX_RECENT);
}

// The first .revuzz file among a program's arguments (ReVuzzJS.exe "C:\songs\sprawl.revuzz").
export function projectArg(argv) {
  return (argv ?? []).slice(1).find((a) => typeof a === 'string' && /\.revuzz$/i.test(a) && !a.startsWith('-')) ?? null;
}
