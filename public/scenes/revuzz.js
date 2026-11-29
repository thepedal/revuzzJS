// Scene: a ReVuzz project, drawn with ReVuzz's own shaders and driven by its own mappings. Loads a
// .revuzz scene file (imported from the panel, ?revuzz=<file>.revuzz, or the demo), fetches each
// layer's .frag from public/revuzz/shaders/, runs the forward layers (generators, effects, feedback)
// through a port of ReVuzz's layer stack, and plays the project's Mappings and Mixers with ReVuzz's
// transform rules (public/revuzz/mapping.js), including the built-in lfo/* sources.
//
// Every float param is also a target in the routing panel, named "<layer>.<Param>". Routing one there
// overrides the project for that param: it sweeps the param's declared [min, max] as the routed value
// goes 0..1, like the other scenes. Clear it to hand the param back to the project.
import { parseHeader, routableParams, missingUniforms } from '../revuzz/glsl.js';
import { parseProject, readImport } from '../revuzz/project.js';
import { createStack, fetchShader } from '../revuzz/stack.js';
import { SongClock } from '../revuzz/rigs.js';
import { MappingEngine, Waveforms, sources, ENABLE_PARAM, colorComponent, withComponent } from '../revuzz/mapping.js';

// Which project: ?revuzz=<file>.revuzz from public/revuzz/projects/, else one imported with the panel's
// import… button (kept in localStorage, with any .frag files picked alongside it), else the demo.
const asked = new URLSearchParams(location.search).get('revuzz');
const imported = asked ? null : readImport(localStorage);

async function load() {
  let text, name;
  if (imported) { text = imported.text; name = imported.name; }
  else {
    name = asked && /^[\w.-]+\.revuzz$/.test(asked) ? asked : 'demo.revuzz';
    const res = await fetch(new URL(`../revuzz/projects/${name}`, import.meta.url));
    if (!res.ok) throw new Error(`${name}: ${res.status}`);
    text = await res.text();
  }
  const parsed = parseProject(text);
  const skipped = [...parsed.skipped];
  // A shader imported with the project wins over the built-in of the same name, as a project's own
  // shaders/ folder does in ReVuzz.
  const sources = {};
  const get = async (f) => {
    if (!(f in sources)) sources[f] = imported?.shaders[f] ?? await fetchShader(f).catch(() => null);
    return sources[f];
  };
  await Promise.all(['composite.frag', 'present.frag'].map(get));
  const layers = [], notes = [], missingFiles = new Set();
  for (const l of parsed.layers) {
    const src = await get(l.shader);
    if (src === null) { missingFiles.add(l.shader); skipped.push({ name: l.name, reason: `${l.shader} hasn't been added` }); continue; }
    // Inputs the port can't supply yet read as black; the layer still draws.
    let header, missing;
    try { header = parseHeader(src); missing = missingUniforms(src, header); }
    catch { skipped.push({ name: l.name, reason: `${l.shader} has a broken @revuzz header` }); continue; }
    if (header.textures.length) notes.push(`${l.name}: image input ${header.textures.join(', ')} isn't loaded yet, so it reads as black`);
    if (missing.length) notes.push(`${l.name}: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ', …' : ''} not supplied yet`);
    layers.push(l);
  }
  for (const s of skipped) console.warn(`[revuzz] skipped layer ${s.name}: ${s.reason}`);
  return { name, layers, skipped, notes, missingFiles: [...missingFiles], total: parsed.layers.length + parsed.skipped.length, sources, engine: MappingEngine.fromProject(parsed.project) };
}

let project;
try { project = await load(); } catch (e) {
  console.error('[revuzz] could not load the project:', e);
  project = { name: imported?.name ?? asked ?? 'demo.revuzz', layers: [], skipped: [], notes: [], missingFiles: [], total: 0, sources: null, engine: new MappingEngine(), error: e };
}

// For the panel: what loaded, and what was left out and why.
export const info = {
  name: project.name,
  imported: !!imported,
  text: project.error ? `${project.name}: ${project.error.message}`
    : `${project.name}: ${project.layers.length} of ${project.total} layers drawn`,
  skipped: project.skipped.map((s) => `${s.name}: ${s.reason}`),
  notes: project.notes,
  missingFiles: project.missingFiles,          // shaders to add with the panel's "add shaders…"
  bad: !!project.error || project.layers.length === 0,
};

const label = (p) => p.name.replace(/^u/, '');
const TARGETS = project.sources ? project.layers.flatMap((l) =>
  routableParams(parseHeader(project.sources[l.shader])).map((p) => ({ t: `${l.name}.${label(p)}`, layer: l.name, p }))) : [];
const mapped = project.engine.targets();
const isMapped = (x) => mapped.has(`${x.layer}\0${x.p.name}`);

// No auto-routing: the project's mappings drive the params, and the panel is for overrides.
// What the panel shows for a target: the param name always in full, the layer name cut to fit.
const ROOM = 18;
const shown = (x) => {
  const param = label(x.p);
  if (x.t.length <= ROOM) return x.t;
  return `${x.layer.slice(0, Math.max(3, ROOM - param.length - 2))}….${param}`;
};

export const routes = {
  targets: TARGETS.map((x) => x.t),
  display: Object.fromEntries(TARGETS.map((x) => [x.t, shown(x)])),
  help: Object.fromEntries(TARGETS.map((x) => [x.t, `${x.t}: ${x.p.desc ?? ''} (${x.p.min}–${x.p.max})`])),
  note: Object.fromEntries(TARGETS.filter(isMapped).map((x) => [x.t, 'project mapping'])),
  defaults: {},
};

export function create(renderer) {
  if (!project.sources) {
    return { resize() {}, render() { renderer.setRenderTarget(null); renderer.setClearColor(0x200000); renderer.clear(); }, dispose() {} };
  }
  const stack = createStack(renderer, project.layers, project.sources);
  const byName = Object.fromEntries(stack.layers.map((l) => [l.name, l]));
  const lfo = new Waveforms();
  const clock = new SongClock();

  // What a param goes back to every frame before mappings drive it (Layer.ResetToBase).
  const bases = stack.layers.map((l) => ({
    l, enabled: l.enabled,
    floats: l.header.params.filter((p) => p.type !== 'color' && l.uniforms[p.name])
      .map((p) => ({ u: l.uniforms[p.name], base: Number(l.bases[p.name] ?? p.default ?? 0) })),
    colors: l.header.params.filter((p) => p.type === 'color' && l.uniforms[p.name])
      .map((p) => ({ u: l.uniforms[p.name], base: (l.colors[p.name] ?? p.default ?? [1, 1, 1]).slice(0, 3) })),
  }));
  const decl = (l, name) => l.header.params.find((p) => p.name === name);

  // Program.cs's apply callback: On/Off, one HSV component of a colour, or a float clamped to its range.
  function apply(layer, param, value) {
    const l = byName[layer];
    if (!l) return;
    if (param === ENABLE_PARAM) { l.enabled = value >= 0.5; return; }
    const cc = colorComponent(param);
    if (cc) {
      const p = decl(l, cc.name), u = l.uniforms[cc.name];
      if (p?.type !== 'color' || !u) return;
      const rgb = withComponent([u.value.x, u.value.y, u.value.z], cc.comp, value);
      u.value.set(rgb[0], rgb[1], rgb[2]);
      return;
    }
    const p = decl(l, param), u = l.uniforms[param];
    if (!p || p.type === 'color' || !u) return;
    const lo = Math.min(p.min ?? -Infinity, p.max ?? Infinity), hi = Math.max(p.min ?? -Infinity, p.max ?? Infinity);
    u.value = Number.isFinite(value) ? Math.min(hi, Math.max(lo, value)) : Number(l.bases[param] ?? p.default ?? 0);
  }

  return {
    resize(w, h) {
      const dpr = renderer.getPixelRatio();
      stack.resize(w * dpr, h * dpr);
    },
    render(shown, ctx, router) {
      for (const b of bases) {
        b.l.enabled = b.enabled;
        for (const f of b.floats) f.u.value = f.base;
        for (const c of b.colors) c.u.value.set(c.base[0], c.base[1], c.base[2]);
      }
      lfo.tick(ctx.dt);
      const src = sources(ctx.vals, lfo);
      project.engine.autoDiscoverPending(src);
      project.engine.evaluate(src, ctx.dt, apply);
      // Panel overrides win over the project, per param.
      for (const x of TARGETS) {
        const u = byName[x.layer].uniforms[x.p.name];
        if (!u) continue;
        if (router.route[x.t].src) u.value = x.p.min + shown[x.t] * (x.p.max - x.p.min);
        // Otherwise show where the project has put the param, so the panel's bars follow its mappings.
        else shown[x.t] = Math.min(1, Math.max(0, (u.value - x.p.min) / (x.p.max - x.p.min)));
      }
      // uBeat / uBar and the camera and sun rigs run on the song clock's running totals, as in ReVuzz.
      clock.update((a) => ctx.vals.get(a));
      stack.render({ time: ctx.time, beat: clock.beats, bar: clock.bars });
    },
    dispose() { stack.dispose(); },
  };
}
