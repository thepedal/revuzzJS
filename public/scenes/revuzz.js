// Scene: a ReVuzz project, drawn with ReVuzz's own shaders. Loads a .revuzz scene file from
// public/revuzz/projects/ (demo.revuzz, or ?revuzz=<file>.revuzz), fetches each layer's .frag from
// public/revuzz/shaders/ and runs the forward layers (generators, effects, feedback) through a port
// of ReVuzz's layer stack. Every float param becomes a routing target named "<layer>.<Param>".
//
// Values: an unrouted param sits at its base (the project's ParamBases, else the header default).
// A routed one sweeps its declared [min, max] as the routed value goes 0..1, like the other scenes.
import { SONG, isTap, isSong, isParam } from '../routing.js';
import { parseHeader, routableParams } from '../revuzz/glsl.js';
import { parseProject } from '../revuzz/project.js';
import { createStack, fetchShader } from '../revuzz/stack.js';

const file = new URLSearchParams(location.search).get('revuzz') || 'demo.revuzz';
const safe = /^[\w.-]+\.revuzz$/.test(file) ? file : 'demo.revuzz';

async function load() {
  const res = await fetch(new URL(`../revuzz/projects/${safe}`, import.meta.url));
  if (!res.ok) throw new Error(`${safe}: ${res.status}`);
  const { layers, skipped } = parseProject(await res.text());
  for (const s of skipped) console.warn(`[revuzz] skipped layer ${s.name}: ${s.reason}`);
  const files = new Set(['composite.frag', 'present.frag', ...layers.map((l) => l.shader)]);
  const sources = Object.fromEntries(await Promise.all([...files].map(async (f) => [f, await fetchShader(f)])));
  return { layers, sources };
}

let project;
try { project = await load(); } catch (e) {
  console.error('[revuzz] could not load the project:', e);
  project = { layers: [], sources: null, error: e };
}

const label = (p) => p.name.replace(/^u/, '');
const targetsOf = (layers, sources) => layers.flatMap((l) =>
  routableParams(parseHeader(sources[l.shader])).map((p) => ({ t: `${l.name}.${label(p)}`, layer: l.name, p })));
const TARGETS = project.sources ? targetsOf(project.layers, project.sources) : [];

// Starting routes for the demo project: kick to the disc, hits to the trails and the colour split,
// bar phase to the trail rotation and an exported machine param to the plasma speed.
const HINTS = {
  'disc.Level': [isTap('/rms')],
  'trails.Level': [isTap('/onset'), isSong('beat')],
  'rgb.Amount': [isTap('/onset'), isSong('beat')],
  'trails.Rotate': [isSong('bar')],
  'plasma.Speed': [isParam],
};

export const routes = {
  targets: TARGETS.map((x) => x.t),
  help: Object.fromEntries(TARGETS.map((x) => [x.t, `${x.t}: ${x.p.desc ?? ''} (${x.p.min}–${x.p.max})`])),
  defaults: Object.fromEntries(TARGETS.filter((x) => HINTS[x.t]).map((x) => [x.t, HINTS[x.t]])),
  shared: ['rgb.Amount'],
  raw: ['trails.Rotate'],
};

export function create(renderer) {
  if (!project.sources) {
    return { resize() {}, render() { renderer.setRenderTarget(null); renderer.setClearColor(0x200000); renderer.clear(); }, dispose() {} };
  }
  const stack = createStack(renderer, project.layers, project.sources);
  const byName = Object.fromEntries(stack.layers.map((l) => [l.name, l]));
  return {
    resize(w, h) {
      const dpr = renderer.getPixelRatio();
      stack.resize(w * dpr, h * dpr);
    },
    render(shown, ctx, router) {
      for (const x of TARGETS) {
        const l = byName[x.layer], u = l.mat.uniforms[x.p.name];
        if (!u) continue;
        u.value = router.route[x.t].src
          ? x.p.min + shown[x.t] * (x.p.max - x.p.min)
          : Number(l.bases[x.p.name] ?? x.p.default ?? 0);
      }
      stack.render({ time: ctx.time, beat: ctx.vals.get(SONG + 'beat') ?? 0, bar: ctx.vals.get(SONG + 'bar') ?? 0 });
    },
    dispose() { stack.dispose(); },
  };
}
