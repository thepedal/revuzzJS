// Scene: a ReVuzz project, drawn with ReVuzz's own shaders and driven by its own mappings. Loads a
// .revuzz scene file from public/revuzz/projects/ (demo.revuzz, or ?revuzz=<file>.revuzz), fetches each
// layer's .frag from public/revuzz/shaders/, runs the forward layers (generators, effects, feedback)
// through a port of ReVuzz's layer stack, and plays the project's Mappings and Mixers with ReVuzz's
// transform rules (public/revuzz/mapping.js), including the built-in lfo/* sources.
//
// Every float param is also a target in the routing panel, named "<layer>.<Param>". Routing one there
// overrides the project for that param: it sweeps the param's declared [min, max] as the routed value
// goes 0..1, like the other scenes. Clear it to hand the param back to the project.
import { SONG } from '../routing.js';
import { parseHeader, routableParams } from '../revuzz/glsl.js';
import { parseProject } from '../revuzz/project.js';
import { createStack, fetchShader } from '../revuzz/stack.js';
import { MappingEngine, Waveforms, sources, ENABLE_PARAM, colorComponent, withComponent } from '../revuzz/mapping.js';

const file = new URLSearchParams(location.search).get('revuzz') || 'demo.revuzz';
const safe = /^[\w.-]+\.revuzz$/.test(file) ? file : 'demo.revuzz';

async function load() {
  const res = await fetch(new URL(`../revuzz/projects/${safe}`, import.meta.url));
  if (!res.ok) throw new Error(`${safe}: ${res.status}`);
  const { layers, skipped, project } = parseProject(await res.text());
  for (const s of skipped) console.warn(`[revuzz] skipped layer ${s.name}: ${s.reason}`);
  const files = new Set(['composite.frag', 'present.frag', ...layers.map((l) => l.shader)]);
  const sources = Object.fromEntries(await Promise.all([...files].map(async (f) => [f, await fetchShader(f)])));
  return { layers, sources, engine: MappingEngine.fromProject(project) };
}

let project;
try { project = await load(); } catch (e) {
  console.error('[revuzz] could not load the project:', e);
  project = { layers: [], sources: null, engine: new MappingEngine(), error: e };
}

const label = (p) => p.name.replace(/^u/, '');
const TARGETS = project.sources ? project.layers.flatMap((l) =>
  routableParams(parseHeader(project.sources[l.shader])).map((p) => ({ t: `${l.name}.${label(p)}`, layer: l.name, p }))) : [];
const mapped = project.engine.targets();
const isMapped = (x) => mapped.has(`${x.layer}\0${x.p.name}`);

// No auto-routing: the project's mappings drive the params, and the panel is for overrides.
export const routes = {
  targets: TARGETS.map((x) => x.t),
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

  // What a param goes back to every frame before mappings drive it (Layer.ResetToBase).
  const bases = stack.layers.map((l) => ({
    l, enabled: l.enabled,
    floats: l.header.params.filter((p) => p.type !== 'color' && l.mat.uniforms[p.name])
      .map((p) => ({ u: l.mat.uniforms[p.name], base: Number(l.bases[p.name] ?? p.default ?? 0) })),
    colors: l.header.params.filter((p) => p.type === 'color' && l.mat.uniforms[p.name])
      .map((p) => ({ u: l.mat.uniforms[p.name], base: (l.colors[p.name] ?? p.default ?? [1, 1, 1]).slice(0, 3) })),
  }));
  const decl = (l, name) => l.header.params.find((p) => p.name === name);

  // Program.cs's apply callback: On/Off, one HSV component of a colour, or a float clamped to its range.
  function apply(layer, param, value) {
    const l = byName[layer];
    if (!l) return;
    if (param === ENABLE_PARAM) { l.enabled = value >= 0.5; return; }
    const cc = colorComponent(param);
    if (cc) {
      const p = decl(l, cc.name), u = l.mat.uniforms[cc.name];
      if (p?.type !== 'color' || !u) return;
      const rgb = withComponent([u.value.x, u.value.y, u.value.z], cc.comp, value);
      u.value.set(rgb[0], rgb[1], rgb[2]);
      return;
    }
    const p = decl(l, param), u = l.mat.uniforms[param];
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
        const u = byName[x.layer].mat.uniforms[x.p.name];
        if (!u) continue;
        if (router.route[x.t].src) u.value = x.p.min + shown[x.t] * (x.p.max - x.p.min);
        // Otherwise show where the project has put the param, so the panel's bars follow its mappings.
        else shown[x.t] = Math.min(1, Math.max(0, (u.value - x.p.min) / (x.p.max - x.p.min)));
      }
      stack.render({ time: ctx.time, beat: ctx.vals.get(SONG + 'beat') ?? 0, bar: ctx.vals.get(SONG + 'bar') ?? 0 });
    },
    dispose() { stack.dispose(); },
  };
}
