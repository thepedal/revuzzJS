// Named routing presets: a snapshot of every scene's routing plus the scene that was showing, so a
// song's whole setup comes back in one step. No DOM here, so it can be unit tested in Node.
//
// A preset as stored and as exported to a .json file:
//   { format: 'revuzzjs.preset', version: 1, name, scene: 'tunnel', savedAt: ISO time,
//     scenes: { shader: <Router.save()>, tunnel: ..., terrain: ... } }
// An export of several presets wraps them: { format: 'revuzzjs.presets', version: 1, presets: [...] }.

export const FORMAT = 'revuzzjs.preset';
export const BUNDLE = 'revuzzjs.presets';
export const VERSION = 1;
export const STORE = 'revuzzjs.presets.v1';

// scenes: [{ id, router }]. sceneId: the scene showing now.
export function capture(name, scenes, sceneId, now = new Date()) {
  return {
    format: FORMAT, version: VERSION, name: cleanName(name), scene: sceneId, savedAt: now.toISOString(),
    scenes: Object.fromEntries(scenes.map((s) => [s.id, s.router.save()])),
  };
}

// Put a preset's routing into the routers. A scene the preset has no entry for is left as it is.
// Within a scene, targets the preset doesn't mention go back to auto-routing. A source that isn't on
// the wire stays routed and shows "(waiting)" until it arrives, as saved routing always has.
// Returns the id of the scene to show, or null if the preset's scene isn't one of ours.
export function apply(preset, scenes) {
  for (const s of scenes) {
    const saved = preset.scenes[s.id];
    if (!saved) continue;
    for (const t of s.router.targets) Object.assign(s.router.route[t], { src: null, gain: 1, manual: false, hold: null });
    s.router.load(saved);
    s.router.autoroute();
  }
  return scenes.some((s) => s.id === preset.scene) ? preset.scene : null;
}

export function cleanName(name) {
  return String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

// Check one preset from a file or from storage. Returns a clean copy, or throws with a reason.
export function validate(p) {
  if (!p || typeof p !== 'object') throw new Error('not a preset');
  if (p.format !== FORMAT) throw new Error(`not a ReVuzzJS preset (format "${p.format ?? 'missing'}")`);
  if (!(Number(p.version) >= 1)) throw new Error('missing version');
  if (Number(p.version) > VERSION) throw new Error(`preset version ${p.version} is newer than this page understands`);
  const name = cleanName(p.name);
  if (!name) throw new Error('preset has no name');
  if (!p.scenes || typeof p.scenes !== 'object' || Array.isArray(p.scenes)) throw new Error(`"${name}" has no scenes`);
  const scenes = {};
  for (const [id, s] of Object.entries(p.scenes)) {
    if (!s || typeof s !== 'object' || !s.route || typeof s.route !== 'object') continue;
    const route = {};
    for (const [t, r] of Object.entries(s.route)) {
      if (!r || typeof r !== 'object') continue;
      const gain = Number(r.gain);
      const src = typeof r.src === 'string' && r.src ? r.src : null;
      const hold = !src && r.hold != null && Number.isFinite(Number(r.hold)) ? Math.min(1, Math.max(0, Number(r.hold))) : null;
      route[t] = {
        src,
        gain: Number.isFinite(gain) && gain > 0 ? Math.min(64, Math.max(0.05, gain)) : 1,
        manual: !!r.manual || hold !== null,
        ...(hold !== null ? { hold } : {}),                 // a value set by hand on the bar
      };
    }
    scenes[id] = { ...(typeof s.smooth === 'boolean' ? { smooth: s.smooth } : {}), route };
  }
  if (!Object.keys(scenes).length) throw new Error(`"${name}" has no scene routing`);
  return { format: FORMAT, version: VERSION, name, scene: typeof p.scene === 'string' ? p.scene : null,
    savedAt: typeof p.savedAt === 'string' ? p.savedAt : null, scenes };
}

// Parse the text of an imported file: one preset, a bundle of them, or a plain array.
// Returns { presets, errors } so one bad entry doesn't sink the rest.
export function parseFile(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('not a JSON file'); }
  const list = Array.isArray(data) ? data : data?.format === BUNDLE ? data.presets : [data];
  if (!Array.isArray(list)) throw new Error('preset bundle has no presets list');
  const presets = [], errors = [];
  for (const p of list) {
    try { presets.push(validate(p)); } catch (e) { errors.push(e.message); }
  }
  return { presets, errors };
}

export function toFile(presets) {
  const list = Array.isArray(presets) ? presets : [presets];
  const data = list.length === 1 ? list[0] : { format: BUNDLE, version: VERSION, presets: list };
  return JSON.stringify(data, null, 2) + '\n';
}

// A safe file name for Windows and everything else: "My Song: intro" -> "my-song-intro.revuzz.json".
export function fileName(name) {
  const base = cleanName(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'preset';
  return `${base}.revuzz.json`;
}

// The preset library in localStorage (or anything with getItem/setItem), keyed by name.
export class Library {
  constructor(storage, key = STORE) {
    this.storage = storage;
    this.key = key;
    this.items = {};
    let raw = null;
    try { raw = JSON.parse(storage.getItem(key)); } catch {}
    for (const p of Object.values(raw && typeof raw === 'object' ? raw : {})) {
      try { const v = validate(p); this.items[v.name] = v; } catch {}
    }
  }
  names() { return Object.keys(this.items).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })); }
  get(name) { return this.items[name] ?? null; }
  has(name) { return name in this.items; }
  put(preset) { const v = validate(preset); this.items[v.name] = v; this.persist(); return v; }
  remove(name) { const had = this.has(name); delete this.items[name]; this.persist(); return had; }
  persist() { this.storage.setItem(this.key, JSON.stringify(this.items)); }
}
