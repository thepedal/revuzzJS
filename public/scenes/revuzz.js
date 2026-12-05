// Scene: a ReVuzz project, drawn with ReVuzz's own shaders and driven by its own mappings. Loads a
// .revuzz scene file (imported from the panel, ?revuzz=<file>.revuzz, or the demo), fetches each
// layer's .frag from public/revuzz/shaders/, runs the forward layers (generators, effects, feedback)
// through a port of ReVuzz's layer stack, and plays the project's Mappings and Mixers with ReVuzz's
// transform rules (public/revuzz/mapping.js), including the built-in lfo/* sources, and its keyframe
// Automation tracks (public/revuzz/automation.js).
//
// Every float param is also a target in the routing panel, named "<layer>.<Param>". Routing one there
// overrides the project for that param: it sweeps the param's declared [min, max] as the routed value
// goes 0..1, like the other scenes. Clear it to hand the param back to the project. A param nothing
// drives (no mapping or automation in the project, no source in the panel) can be set by hand on its
// bar, and stays there (Router.setHold).
import { parseHeader, routableParams, missingUniforms, textParams, fontChoice } from '../revuzz/glsl.js';
import { parseProject, readImport, isImage } from '../revuzz/project.js';
import '../live.js';                 // a browser following the desktop app stores the app's project first
import { createStack, fetchShader } from '../revuzz/stack.js';
import { simSupport } from '../revuzz/sim.js';
import { loadTexture, loadFontBytes, dataTexture } from '../revuzz/media.js';
import { loadFont, bakeText, SYSTEM_FONT } from '../revuzz/text.js';
import { SongClock } from '../revuzz/rigs.js';
import { DetailGovernor } from '../perf.js';
import { AutomationEngine } from '../revuzz/automation.js';
import { MappingEngine, Waveforms, sources, ENABLE_PARAM, colorComponent, withComponent } from '../revuzz/mapping.js';

// Which project: ?revuzz=<file>.revuzz from public/revuzz/projects/, else one imported with the panel's
// import… button (kept in localStorage, with any .frag files picked alongside it), else the demo.
const asked = new URLSearchParams(location.search).get('revuzz');
const imported = asked ? null : readImport(localStorage);

// Fonts for text inputs, loaded once per file name ('' is the first .ttf found).
const fonts = new Map();
function fontFor(name) {
  if (!fonts.has(name)) fonts.set(name, (async () => {
    const f = imported ? await loadFontBytes(name) : null;
    if (!f) return { font: SYSTEM_FONT, found: null };
    try { return { font: await loadFont(f.bytes), found: f.name }; }
    catch { return { font: SYSTEM_FONT, found: null, broken: f.name }; }
  })());
  return fonts.get(name);
}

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
    // A simulate layer needs its compute rule, and a substrate this port has.
    if (l.kind === 'simulate') {
      const file = header.compute.split(/[\\/]/).pop();
      const rule = file ? (imported?.shaders[file] ?? null) : null;
      const mapFile = header.sdf.split(/[\\/]/).pop();
      const map = mapFile ? (imported?.shaders[mapFile] ?? null) : null;
      const why = simSupport(header, rule, map);
      if (why) {
        if (file && rule === null) missingFiles.add(file);
        else if (mapFile && map === null) missingFiles.add(mapFile);
        skipped.push({ name: l.name, reason: why }); continue;
      }
      l.compute = rule; l.sdfMap = map;
    }
    // Image and video inputs: the project names a file per slot; it has to be added like a shader
    // (the desktop app finds it on disk itself).
    l.images = {};
    for (const slot of header.textures) {
      const file = l.textures[slot];
      if (!file) continue;                       // nothing picked in ReVuzz either: the slot stays empty
      const what = isImage(file) ? 'image' : 'video';
      try {
        const t = imported ? await loadTexture(file) : null;
        if (t) l.images[slot] = t;
        else { missingFiles.add(file); notes.push(`${l.name}: ${what} ${file} hasn't been added, so ${slot} reads as black`); }
      } catch (e) { notes.push(`${l.name}: ${what} ${file} couldn't be ${what === 'video' ? 'played' : 'read'} (${e.message}), so ${slot} reads as black`); }
    }
    // Text inputs: the words (the project's, else the header's) baked in the layer's font.
    for (const p of textParams(header)) {
      const words = l.texts[p.name] ?? p.default;
      if (!words) continue;                      // no words: nothing to draw, as in ReVuzz
      const want = fontChoice(header, l.texts, p);
      const { font, found, broken } = await fontFor(want);
      if (!found) {
        if (want) missingFiles.add(want);
        notes.push(`${l.name}: ${broken ? `the font ${broken} couldn't be read` : want ? `the font ${want} hasn't been found` : 'no .ttf font has been found'}, so "${words}" is drawn in the system's sans-serif`);
      }
      try {
        const baked = bakeText(words, font, p.px || 256);
        if (baked) l.images[p.name] = { texture: dataTexture(baked), linear: 0, dispose() { this.texture.dispose(); } };
        else notes.push(`${l.name}: "${words.slice(0, 24)}" is too long to bake, so ${p.name} reads as black`);
      } catch (e) { notes.push(`${l.name}: the text couldn't be baked (${e.message})`); }
    }
    if (missing.length) notes.push(`${l.name}: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ', …' : ''} not supplied yet`);
    layers.push(l);
  }
  for (const s of skipped) console.warn(`[revuzz] skipped layer ${s.name}: ${s.reason}`);
  return { name, layers, skipped, notes, missingFiles: [...missingFiles], total: parsed.layers.length + parsed.skipped.length, sources, engine: MappingEngine.fromProject(parsed.project), automation: AutomationEngine.fromProject(parsed.project) };
}

// The load guard. Starting a project compiles its shaders, and a heavy one can stall or kill the tab
// on some machines. The flag below is set while a project starts and cleared once frames are
// flowing (or the page is left normally), so if it's still there on the next visit the last start
// never finished, and the project waits for "try again" instead of taking the page down again.
// The desktop app's output window keeps its own flag, so the control window's start isn't taken for a stall.
const GUARD = 'revuzzjs.revuzz.loading' + (/[?&](follow|out)=1(&|$)/.test(location.search) ? '.output' : '');
const stuck = localStorage.getItem(GUARD);
addEventListener('pagehide', () => localStorage.removeItem(GUARD));

// Internal resolution: 1280x720's worth of pixels unless ?res=<height> or ?res=full says otherwise.
// Raymarched layers cost per pixel, and the picture is scaled up to the window.
const resArg = new URLSearchParams(location.search).get('res');
const maxPixels = resArg === 'full' ? Infinity : (Number(resArg) > 0 ? Number(resArg) : 720) ** 2 * 16 / 9;
// ?auto=1   draw fewer pixels than that while frames would otherwise come late, and go back up when
//           there is room (DetailGovernor). ?fps=30 or 60 is the rate it holds; without one, 60.
// ?geo=50   draw the geometry layers (the G-buffer) at that percentage of the picture's size. The
//           raymarchers are usually what a frame costs; lights and effects stay at the picture's size.
const pageArgs = new URLSearchParams(location.search);
const AUTO = pageArgs.get('auto') === '1';
const fpsArg = Number(pageArgs.get('fps'));
const geoArg = Number(pageArgs.get('geo'));
const geometryScale = geoArg >= 25 && geoArg < 100 ? geoArg / 100 : 1;

let project;
try { project = await load(); } catch (e) {
  console.error('[revuzz] could not load the project:', e);
  project = { name: imported?.name ?? asked ?? 'demo.revuzz', layers: [], skipped: [], notes: [], missingFiles: [], total: 0, sources: null, engine: new MappingEngine(), automation: new AutomationEngine(), error: e };
}

const blocked = !project.error && stuck !== null && stuck === project.name;
const summary = `${project.name}: ${project.layers.length} of ${project.total} layers drawn`;

// For the panel: what loaded, and what was left out and why. main.js sets info.changed to hear of updates.
export const info = {
  name: project.name,
  imported: !!imported,
  text: project.error ? `${project.name}: ${project.error.message}`
    : blocked ? `${project.name} didn't finish starting last time, so it's on hold` : summary,
  retry: blocked ? () => { localStorage.removeItem(GUARD); location.reload(); } : null,
  diag: [],                                    // what the renderer measured (stack.probe)
  views: [], setView() {},                     // look at one layer's output or the G-buffer
  setTimer() {}, timings: () => null,          // the readout: GPU time per layer (stack.timings)
  wantsTimer: AUTO,                            // holding the frame rate works best from the GPU's own times
  check() {},                                  // measure again
  skipped: project.skipped.map((s) => `${s.name}: ${s.reason}`),
  notes: project.notes,
  missingFiles: project.missingFiles,          // shaders to add with the panel's "add shaders…"
  bad: !!project.error || blocked || project.layers.length === 0,
};
const tell = (change) => { Object.assign(info, change); info.changed?.(); };

const label = (p) => (p.name === '@opacity' ? 'opacity' : p.name === ENABLE_PARAM ? 'on' : p.name.replace(/^u/, ''));
// Besides its params, a layer that draws has two targets of its own: whether it is on, and (where it
// is blended into the picture) its opacity. They are routed, set by hand and saved like any param;
// the panel shows the first as the layer's switch.
const ON = { name: ENABLE_PARAM, min: 0, max: 1, desc: 'the layer on (from half up) or off' };
const OPACITY = { name: '@opacity', min: 0, max: 1, desc: 'how much of the layer is blended into the picture' };
const TARGETS = project.sources ? project.layers.flatMap((l) => {
  const header = parseHeader(project.sources[l.shader]);
  const blended = l.kind !== 'camera' && l.kind !== 'geometry' && !header.aux;
  return [
    ...(l.kind === 'camera' ? [] : [{ t: `${l.name}.@on`, layer: l.name, p: ON, special: 'on' }]),
    ...(blended ? [{ t: `${l.name}.@opacity`, layer: l.name, p: OPACITY, special: 'opacity' }] : []),
    ...routableParams(header).map((p) => ({ t: `${l.name}.${label(p)}`, layer: l.name, p })),
  ];
}) : [];
const mapped = project.engine.targets();
const isMapped = (x) => mapped.has(`${x.layer}\0${x.p.name}`);
const automated = project.automation.targets();
const isAutomated = (x) => automated.has(`${x.layer}\0${x.p.name}`);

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
  note: Object.fromEntries(TARGETS.filter((x) => isMapped(x) || isAutomated(x)).map((x) => [x.t, isAutomated(x) ? 'project automation' : 'project mapping'])),
  // For the panel: the value a bar position stands for, and the params the project drives itself
  // (their bars follow it, and can't be dragged).
  range: Object.fromEntries(TARGETS.map((x) => [x.t, [x.p.min, x.p.max]])),
  driven: TARGETS.filter((x) => isMapped(x) || isAutomated(x)).map((x) => x.t),
  defaults: {},
  // For the panel's layout: each target's layer, its name within the layer, the layer's kind, and
  // the target that is the layer's switch.
  group: Object.fromEntries(TARGETS.map((x) => [x.t, x.layer])),
  label: Object.fromEntries(TARGETS.map((x) => [x.t, label(x.p)])),
  groupNote: Object.fromEntries(project.layers.map((l) => [l.name, l.kind])),
  toggle: Object.fromEntries(TARGETS.filter((x) => x.special === 'on').map((x) => [x.layer, x.t])),
};
const DRIVEN = new Set(routes.driven);

export function create(renderer) {
  if (!project.sources || blocked) {
    return { resize() {}, render() { renderer.setRenderTarget(null); renderer.setClearColor(0x200000); renderer.clear(); }, dispose() {} };
  }
  localStorage.setItem(GUARD, project.name);
  const stack = createStack(renderer, project.layers, project.sources, { geometryScale });
  const governor = AUTO ? new DetailGovernor({ budget: 1000 / (fpsArg > 0 ? fpsArg : 60) }) : null;
  let viewW = 2, viewH = 2, autoScale = 1, viewing = -1, measured = 0;
  let pixelCap = maxPixels;                                   // less while the preview makes room for the output window
  let frames = 0, lost = false;
  stack.prepare((done, of, name) => tell({ text: done < of ? `${project.name}: compiling shaders ${done + 1} of ${of} (${name})…` : summary }));
  renderer.domElement.addEventListener('webglcontextlost', () => {
    lost = true;
    tell({ bad: true, text: `${project.name}: the browser dropped the graphics context (the GPU took too long). Reload to try again, or lower the resolution with ?res=360` });
  });
  async function check() {
    const r = await stack.probe();
    tell({
      diag: [...stack.problems, ...r.lines], bad: r.black || r.nan || stack.problems.length > 0,
      text: summary + (r.nan ? ' · picture has NaNs, see why?' : r.black ? ' · but the picture is black, see why?' : ''),
    });
  }
  Object.assign(info, { views: stack.views, setView: (i) => { viewing = i; stack.setView(i); }, check,
    setTimer: (t) => stack.setTimer(t), timings: () => ({ ...stack.timings(), auto: governor ? autoScale : null, autoRest: !!governor?.resting(performance.now()) }) });
  const byName = Object.fromEntries(stack.layers.map((l) => [l.name, l]));
  const lfo = new Waveforms();
  const clock = new SongClock();
  const media = stack.layers.flatMap((l) => Object.values(l.images ?? {}));

  // What a param goes back to every frame before mappings drive it (Layer.ResetToBase).
  const bases = stack.layers.map((l) => ({
    l, enabled: l.enabled, opacity: l.opacity,
    floats: l.header.params.filter((p) => p.type !== 'color' && p.type !== 'text' && p.type !== 'font' && l.uniforms[p.name])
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
    if (!p || p.type === 'color' || p.type === 'text' || p.type === 'font' || !u) return;
    const lo = Math.min(p.min ?? -Infinity, p.max ?? Infinity), hi = Math.max(p.min ?? -Infinity, p.max ?? Infinity);
    u.value = Number.isFinite(value) ? Math.min(hi, Math.max(lo, value)) : Number(l.bases[param] ?? p.default ?? 0);
  }

  function fit() {
    const dpr = Math.min(devicePixelRatio, 2);                // main.js's; the renderer's own is 1 while this scene shows
    const k = Math.min(1, Math.sqrt(pixelCap / (viewW * dpr * viewH * dpr))) * autoScale;
    stack.resize(viewW * dpr * k, viewH * dpr * k);
  }
  // The canvas itself is the picture's size while this scene shows, and the browser scales it to
  // the window. A canvas the window's size (times the display's scaling, with the antialiasing a
  // project has no use for) is a cost every frame that no setting here could lower: on a 150%
  // display a 1920x1080 window is 2880x1620 of it.
  function fitCanvas() {
    const [width, height] = stack.size();
    if (renderer.domElement.width !== width || renderer.domElement.height !== height) renderer.setDrawingBufferSize(width, height, 1);
  }
  info.setAside = (on) => { pixelCap = on ? Math.min(maxPixels, 360 ** 2 * 16 / 9) : maxPixels; fit(); };
  return {
    resize(w, h) { viewW = w; viewH = h; fit(); },
    // Not being drawn (the control window with its preview off): once the shaders are compiled the
    // project has started as far as it will here, so it must not be found "on hold" next time.
    idle() { if (stack.ready && frames < 3) { frames = 3; localStorage.removeItem(GUARD); } },
    render(shown, ctx, router) {
      if (!stack.ready || lost) { renderer.setRenderTarget(null); renderer.setClearColor(0x05070a); renderer.clear(); return; }
      fitCanvas();
      // Frames are flowing: the project is safe to start again next time. Then take stock once.
      if (++frames === 3) localStorage.removeItem(GUARD);
      if (frames === 20) check();
      for (const b of bases) {
        b.l.enabled = b.enabled; b.l.opacity = b.opacity;
        for (const f of b.floats) f.u.value = f.base;
        for (const c of b.colors) c.u.value.set(c.base[0], c.base[1], c.base[2]);
      }
      lfo.tick(ctx.dt);
      const src = sources(ctx.vals, lfo);
      project.engine.autoDiscoverPending(src);
      // uBeat / uBar, the automation tracks and the camera and sun rigs run on the song clock's
      // running totals, as in ReVuzz.
      clock.update((a) => ctx.vals.get(a));
      project.engine.evaluate(src, ctx.dt, apply);
      project.automation.evaluate(clock.beats, apply);      // keyframes win over a mapping on the same param
      // Panel overrides win over the project, per param.
      for (const x of TARGETS) {
        const r = router.route[x.t];
        if (x.special) {
          // The layer's own switch and opacity, by the same rule as a param.
          const l = byName[x.layer], over = r.src || (r.hold !== null && !DRIVEN.has(x.t));
          if (x.special === 'on') { if (over) l.enabled = shown[x.t] >= 0.5; else shown[x.t] = l.enabled ? 1 : 0; }
          else if (over) l.opacity = shown[x.t]; else shown[x.t] = Math.min(1, Math.max(0, l.opacity));
          continue;
        }
        const u = byName[x.layer].uniforms[x.p.name];
        if (!u) continue;
        // A source wins anywhere; a value set by hand only where the project drives nothing.
        if (r.src || (r.hold !== null && !DRIVEN.has(x.t))) u.value = x.p.min + shown[x.t] * (x.p.max - x.p.min);
        // Otherwise show where the project has put the param, so the panel's bars follow its mappings.
        else shown[x.t] = Math.min(1, Math.max(0, (u.value - x.p.min) / (x.p.max - x.p.min)));
      }
      for (const m of media) m.update?.(ctx.time);          // animated .gif / .webp inputs step by the clock
      stack.render({ time: ctx.time, beat: clock.beats, bar: clock.bars });
      // Holding the frame rate: only on the finished picture, which is what the times are of.
      if (governor && viewing < 0 && frames > 20) {
        const next = governor.sample(performance.now(), stack.timings().total, ctx.dt * 1000);
        if (next !== autoScale) { autoScale = next; this.resize(viewW, viewH); }
      }
    },
    dispose() { stack.dispose(); for (const m of media) m.dispose?.(); },
  };
}
