import { LIVE, parseLive } from './live.js';        // first: a browser following the desktop app takes its project in here
import * as THREE from 'three';
import { decodePacket } from './osc.js';
import { createWatch } from './watch.js';
import { Router, SONG, short } from './routing.js';
import * as presets from './presets.js';
import { groupSources, Learner } from './sources.js';
import * as shader from './scenes/shader.js';
import * as tunnel from './scenes/tunnel.js';
import * as terrain from './scenes/terrain.js';
import * as particles from './scenes/particles.js';
import * as revuzz from './scenes/revuzz.js';
import { classifyImport, readImport, writeImport, addShaders, mediaNames, MEDIA_EXT, fontNames, FONT_EXT, AUTO_FONT } from './revuzz/project.js';
import { putMedia, clearMedia } from './revuzz/media.js';
import { FrameStats, createGpuTimer, frameText, msText } from './perf.js';

// ---- modes --------------------------------------------------------------------------------
// ?ui=dock    the desktop app's control window: the panel becomes docked panes around a preview.
// ?follow=1   the desktop app's output window: it saves nothing, and takes the scene, the routing
//             and project imports from the control window as that one saves them (storage events).
const QUERY = new URLSearchParams(location.search);
//             (none)      a browser on the page the desktop app serves follows it too: see live.js.
//                         ?follow=0 keeps the page its own.
const DOCK = QUERY.get('ui') === 'dock', FOLLOW = QUERY.get('follow') === '1' || !!LIVE;
// /watch      a viewer somewhere else: the sound comes with the data, and the two are played in step,
//             a moment behind (watch.js). The panel starts hidden.
const WATCH = !DOCK && (location.pathname === '/watch' || QUERY.get('watch') === '1');
document.body.classList.toggle('dock', DOCK);
const RELOAD_STORE = 'revuzzjs.sync.reload';

// ---- scenes -------------------------------------------------------------------------------
// To add a scene: write public/scenes/<id>.js exporting `routes` and `create(renderer)`
// (see shader.js), then list it here. Each scene has its own routing, saved separately.
const SCENES = [
  { id: 'shader', name: 'shader', mod: shader, store: 'revuzzjs.routing.v1', marksStale: true },
  { id: 'tunnel', name: 'ring tunnel', mod: tunnel, store: 'revuzzjs.routing.tunnel.v1' },
  { id: 'terrain', name: 'spectrum terrain', mod: terrain, store: 'revuzzjs.routing.terrain.v1' },
  { id: 'particles', name: 'particle field', mod: particles, store: 'revuzzjs.routing.particles.v1' },
  { id: 'revuzz', name: 'ReVuzz project', mod: revuzz, store: 'revuzzjs.routing.revuzz.v2' },
];
const SCENE_STORE = 'revuzzjs.scene';

for (const s of SCENES) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(s.store)); } catch {}
  s.router = new Router(s.mod.routes, saved);
}
// `leaving`: the page is about to reload with another project, whose routing is already stored.
let leaving = false;
// Saving is the whole routing as text, and in the desktop app the output window reads it all back in
// (a storage event), so a slider being dragged doesn't save on every movement: the save waits a
// moment for the next change, and happens at once when the pointer lets go or the page is left.
// The output window hears of each movement by itself, at once (tellFollowers below).
const SAVE_WAIT = 250;
const unsaved = new Set();
let saveTimer = 0;
function saveNow() {
  clearTimeout(saveTimer); saveTimer = 0;
  if (!FOLLOW && !leaving) for (const s of unsaved) localStorage.setItem(s.store, JSON.stringify(s.router.save()));
  unsaved.clear();
}
const persist = () => { if (FOLLOW || leaving) return; unsaved.add(cur); saveTimer ||= setTimeout(saveNow, SAVE_WAIT); };
const persistAll = () => { if (FOLLOW || leaving) return; for (const s of SCENES) unsaved.add(s); saveNow(); };
addEventListener('pointerup', () => { if (unsaved.size) saveNow(); });
addEventListener('pagehide', saveNow);

const fromHash = LIVE ? -1 : SCENES.findIndex((s) => s.id === location.hash.slice(1));   // following: the app's scene, not the address's
let cur = SCENES[fromHash >= 0 ? fromHash : Math.max(0, SCENES.findIndex((s) => s.id === localStorage.getItem(SCENE_STORE)))];
let router = cur.router;

// ---- WebSocket from the bridge ------------------------------------------------------------
const $status = document.getElementById('status');
let packets = 0, sourcesGrew = false;
function onOsc(data) {
  packets++;
  const now = performance.now();
  let grew = false;
  // Every scene's router sees every message, so switching scenes never loses sources.
  decodePacket(data, (addr, args) => {
    for (const s of SCENES) if (s.router.onMessage(addr, args, now) && s === cur) grew = true;
  });
  if (grew) sourcesGrew = true;                               // the panel takes them in once a frame (the frame loop)
}
let socket = null;
function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/osc`);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => { socket = ws; setStatus('bridge connected, waiting for OSC', 'warn'); };
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') onOsc(e.data);
    else if (e.data.startsWith('{"pass":"')) onPass(e.data);      // a note from the app's other window
    else onLive(e.data);                                          // the desktop app's state; OSC is binary
  };
  ws.onclose = () => { if (socket === ws) socket = null; setStatus('bridge offline, retrying…', 'bad'); setTimeout(connect, 1000); };
}
// The desktop app's two windows tell each other small things: how the output window is doing, a
// slider as it moves. When they share a browser that is a BroadcastChannel; when the output window
// is a process of its own (?out=1) nothing is shared, and the note goes by way of the bridge, which
// passes it on to pages on this computer only. A note may arrive both ways: each is safe to take twice.
const OUT = QUERY.get('out') === '1';                         // the output window as a process of its own
const noteTakers = {};
function onPass(text) {
  let m;
  try { m = JSON.parse(text); } catch { return; }
  if (typeof m?.pass === 'string' && Object.hasOwn(noteTakers, m.pass)) noteTakers[m.pass](m.data);
}
function noteLine(name, on) {
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(`revuzzjs.${name}`) : null;
  if (channel) channel.onmessage = (e) => on(e.data);
  noteTakers[name] = on;
  return (data) => {
    channel?.postMessage(data);
    if (socket?.readyState === 1) socket.send(JSON.stringify({ pass: name, data }));
  };
}
function setStatus(text, cls) { $status.textContent = text; $status.className = cls; }
// A viewer takes the stamped stream instead, and applies each datagram when the sound gets to it.
const watch = WATCH ? createWatch({ onData: onOsc, onText: (t) => onLive(t), onStatus: setStatus }) : null;
if (watch) window.revuzzjsWatch = watch; else connect();

// ---- three.js -----------------------------------------------------------------------------
const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });

// The picture fills the window, or the preview pane in the control window.
const viewW = () => (DOCK ? Math.max(1, canvas.clientWidth) : innerWidth);
const viewH = () => (DOCK ? Math.max(1, canvas.clientHeight) : innerHeight);
const DPR = Math.min(devicePixelRatio, 2);
function resize() {
  renderer.setPixelRatio(DPR);                                // a ReVuzz project sets the canvas to its picture's size while it shows
  renderer.setSize(viewW(), viewH(), false);
  for (const s of SCENES) s.view?.resize(viewW(), viewH());
}
addEventListener('resize', resize);
if (DOCK) new ResizeObserver(resize).observe(canvas);

// Red line along the bottom when no OSC has arrived for a second, for scenes that don't draw one.
const STALE_RED = new THREE.Color().setRGB(0.35, 0.06, 0.06, THREE.SRGBColorSpace), keepClear = new THREE.Color();
function drawStaleMarker() {
  const h = Math.max(4, Math.round(viewH() * 0.012));
  const a = renderer.getClearAlpha();
  renderer.getClearColor(keepClear);
  renderer.setScissorTest(true);
  renderer.setScissor(0, 0, viewW(), h);
  renderer.setClearColor(STALE_RED, 1);
  renderer.clear(true, false, false);
  renderer.setScissorTest(false);
  renderer.setClearColor(keepClear, a);
}

const $scene = document.getElementById('scene');
$scene.replaceChildren(...SCENES.map((s, i) => new Option(`${i + 1}/${SCENES.length} ${s.name}`, s.id)));
$scene.onchange = () => { setScene(SCENES.findIndex((s) => s.id === $scene.value)); $scene.blur(); };

let aside = false;                                            // the preview is making room for the output window (see stepAside)
function setScene(i) {
  cur = SCENES[(i % SCENES.length + SCENES.length) % SCENES.length];
  router = cur.router;
  if (!cur.view) { cur.view = cur.mod.create(renderer); cur.view.resize(viewW(), viewH()); if (aside) cur.mod.info?.setAside?.(true); }
  if (!FOLLOW) localStorage.setItem(SCENE_STORE, cur.id);
  history.replaceState(null, '', '#' + cur.id);
  $scene.value = cur.id;
  sel = Math.max(0, Math.min(sel, router.targets.length - 1));
  $smooth.checked = router.smooth;
  showSceneInfo();
  buildRoutes();
  resize();                                                   // the canvas back to the window's size after a project had it
}

// ---- scene info (the ReVuzz scene: which project loaded, and what was left out) ---------------
const $info = document.getElementById('sceneInfo');
function showSceneInfo() {
  const info = cur.mod.info;
  $info.hidden = !info;
  if (!info) return;
  info.changed = () => { if (cur.mod.info === info) showSceneInfo(); };
  $info.className = info.bad ? 'bad' : '';
  document.getElementById('sceneInfoText').textContent = info.text + (info.skipped.length ? ` · ${info.skipped.length} left out` : '');
  const list = $info.querySelector('ul');
  const lines = [...info.skipped, ...info.notes, ...(info.diag ?? [])];
  const was = list.hidden, first = !list.dataset.for;
  list.replaceChildren(...lines.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  // Open the list by itself when something is wrong; otherwise leave it as the user had it.
  if (first || info.bad !== (list.dataset.for === 'bad')) list.hidden = !info.bad; else list.hidden = was;
  list.dataset.for = info.bad ? 'bad' : 'ok';
  document.getElementById('sceneInfoWhy').hidden = !lines.length;
  document.getElementById('sceneInfoRetry').hidden = !info.retry;
  // Diagnostics: look at one layer's output, and measure again.
  const $view = document.getElementById('sceneInfoView');
  // In the control window the layer list is always there; the measurements stay behind "why?".
  document.getElementById('sceneInfoDiag').hidden = (list.hidden && !DOCK) || !info.views?.length;
  if (info.views && $view.options.length !== info.views.length + 1) {
    $view.replaceChildren(new Option('the finished picture', ''), ...info.views.map((v, i) => new Option(v, i)));
    if (DOCK) $view.size = Math.min(10, $view.options.length);    // a list of the layers, not a dropdown
  }
  document.getElementById('sceneInfoDemo').hidden = !info.imported;
  // Shaders the project uses that aren't built in: name them, with buttons to add them.
  const $missing = document.getElementById('sceneInfoMissing');
  $missing.hidden = !info.missingFiles.length;
  $missing.querySelector('span').textContent = `needs ${info.missingFiles.join(', ')}`;
}
document.getElementById('sceneInfoWhy').onclick = () => { const l = $info.querySelector('ul'); l.hidden = !l.hidden; showSceneInfo(); };
document.getElementById('sceneInfoRetry').onclick = () => cur.mod.info?.retry?.();
document.getElementById('sceneInfoCheck').onclick = () => cur.mod.info?.check?.();
document.getElementById('sceneInfoView').onchange = (e) => cur.mod.info?.setView?.(e.target.value === '' ? -1 : Number(e.target.value));
document.getElementById('sceneInfoDemo').onclick = async () => { writeImport(localStorage, null); await clearMedia().catch(() => {}); showRevuzz(); };

// The ReVuzz scene reads its project when the page loads, so a new project means a reload.
const REVUZZ = SCENES.find((s) => s.id === 'revuzz');
function showRevuzz(routing = null) {
  leaving = true;
  clearTimeout(saveTimer); unsaved.clear();
  localStorage.removeItem(REVUZZ.store);            // overrides belong to the project they were made on
  if (routing) localStorage.setItem(REVUZZ.store, JSON.stringify(routing));   // ...or come with it (the app's File > Open)
  localStorage.setItem(SCENE_STORE, 'revuzz');
  localStorage.setItem(RELOAD_STORE, String(Date.now()));   // the output window reloads with us
  // Drops any ?revuzz=, which would win over an import, and keeps the app's own flags.
  const keep = new URLSearchParams([...QUERY].filter(([k]) => k !== 'revuzz')).toString();
  location.href = location.pathname + (keep ? '?' + keep : '') + '#revuzz';
  location.reload();
}

// ---- routing panel ------------------------------------------------------------------------
const $routes = document.getElementById('routes');
const $sources = document.getElementById('sources');
const $srcCount = document.getElementById('srcCount');
const $song = document.getElementById('song');
const $smooth = document.getElementById('smooth');
const $keys = document.getElementById('targetKeys');
let sel = 0;
let rows = {};
// Addresses come off the wire and out of imported preset files, so escape them before innerHTML.
const esc = (x) => String(x).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// The panel is only kept up while it can be seen: the desktop app's output window, a /watch viewer
// and a page with the panel hidden (H) leave it alone, and build it when it is shown.
const $panel = document.getElementById('panel');
const panelShown = () => DOCK || !$panel.classList.contains('hidden');
let panelStale = true;

// ---- the rows -------------------------------------------------------------------------------
// One row a target. A scene that puts its targets in groups (the ReVuzz scene: a layer's params)
// gets a heading for each, which folds its rows away and carries the group's own switch (the
// layer's on/off), and a box above the table narrows the rows to what is typed in it.
const $filter = document.getElementById('routeFilter');
const FOLD_STORE = 'revuzzjs.fold';
let folded = new Set();
try { folded = new Set(JSON.parse(localStorage.getItem(FOLD_STORE)) ?? []); } catch {}
const foldKey = (g) => `${cur.id}\n${cur.mod.info?.name ?? ''}\n${g}`;
let rowTargets = [];                      // the targets that have a row, in order: keys 1-9 pick the first nine
let heads = {};                           // group -> its heading's parts

// What a target's source button says.
function sourceLabel(t) {
  const src = router.route[t].src;
  if (learning?.t === t) return 'listening: move a control…';
  if (!src) return `— ${router.spec.note?.[t] || 'none'} —`;
  return short(src) + (router.sources.includes(src) ? '' : ' (waiting)');
}

function buildRoutes() {
  if (!panelShown()) { panelStale = true; return; }
  panelStale = false;
  closePicker();
  $routes.replaceChildren();
  rows = {}; heads = {}; rowTargets = [];
  const spec = router.spec, help = spec.help || {};
  const switches = new Set(Object.values(spec.toggle ?? {}));
  let group = null;
  router.targets.forEach((t, i) => {
    const g = spec.group?.[t] ?? null;
    if (g !== null && g !== group) {
      group = g;
      const tr = document.createElement('tr');
      tr.className = 'group';
      tr.innerHTML = `<td colspan="5"><button class="fold" title="fold or unfold this layer's parameters"></button><label><input type="checkbox"><b></b></label><span class="kind"></span><button class="back" title="hand the switch back to the project" hidden>×</button><span class="ms" title="the graphics card's time for this layer (the output window's while it is open)"></span></td>`;
      tr.querySelector('b').textContent = g;
      tr.querySelector('.kind').textContent = spec.groupNote?.[g] ?? '';
      const sw = spec.toggle?.[g], box = tr.querySelector('input'), back = tr.querySelector('.back');
      box.hidden = !sw;
      if (sw) {
        box.title = help[sw] || '';
        box.onchange = () => { if (router.setHold(sw, box.checked ? 1 : 0)) { tellFollowers(sw); persist(); } box.blur(); };
        back.onclick = () => { router.setSource(sw, null); persist(); buildRoutes(); };
      }
      tr.querySelector('.fold').onclick = () => {
        const k = foldKey(g);
        if (folded.has(k)) folded.delete(k); else folded.add(k);
        localStorage.setItem(FOLD_STORE, JSON.stringify([...folded]));
        showRows();
      };
      $routes.appendChild(tr);
      heads[g] = { tr, box, back, sw, ms: tr.querySelector('.ms'), fold: tr.querySelector('.fold') };
    }
    if (switches.has(t)) return;                              // shown as its group's switch, not as a row
    const n = rowTargets.push(t);
    const tr = document.createElement('tr');
    // A scene can say what drives an unrouted target (the ReVuzz scene: the project's own mapping).
    const none = spec.note?.[t] || 'none';
    const src = router.route[t].src;
    tr.innerHTML = `<td class="name" title="${esc(help[t] || '')}">${n <= 9 ? n + ' ' : ''}${esc((g !== null && spec.label?.[t]) || spec.display?.[t] || t)}</td>
      <td><div class="bar"><i></i></div></td>
      <td><button class="src" title="pick a source for this parameter, or have it learned"></button></td>
      <td class="gain" title="drag or scroll to change gain"></td>
      <td><button title="clear">×</button></td>`;
    tr.dataset.find = `${g ?? ''} ${spec.label?.[t] ?? spec.display?.[t] ?? t}`.toLowerCase();
    tr.dataset.group = g ?? '';
    const pick = tr.querySelector('.src');
    pick.textContent = sourceLabel(t);
    pick.classList.toggle('none', !src);
    pick.onclick = () => { sel = i; openPicker(t, pick); };
    tr.querySelector('.name').onclick = () => { sel = i; };
    const clear = tr.querySelector('td:last-child button');
    clear.title = 'clear: no source, and no value set by hand';
    clear.onclick = () => { router.setSource(t, null); persist(); buildRoutes(); };
    // The bar of a target nothing drives is a slider: drag (or scroll) to set the value by hand.
    const bar = tr.querySelector('.bar');
    const hand = !src && !spec.driven?.includes(t);
    bar.classList.toggle('hand', hand);
    bar.title = hand ? 'drag or scroll to set by hand · × hands it back'
      : src ? 'follows its source' : `follows the ${none}`;
    if (hand) {
      const setAt = (e) => {
        const b = bar.getBoundingClientRect();
        if (router.setHold(t, (e.clientX - b.left) / Math.max(1, b.width))) { showHold(t); tellFollowers(t); persist(); }
      };
      bar.onpointerdown = (e) => { if (e.button !== 0) return; e.preventDefault(); bar.setPointerCapture(e.pointerId); sel = i; setAt(e); };
      bar.onpointermove = (e) => { if (bar.hasPointerCapture(e.pointerId)) setAt(e); };
      bar.onwheel = (e) => {
        e.preventDefault();
        const from = router.route[t].hold ?? router.route[t].shown;
        if (router.setHold(t, from + (e.deltaY < 0 ? 0.01 : -0.01))) { showHold(t); tellFollowers(t); persist(); }
      };
    }
    const gain = tr.querySelector('.gain');
    gain.onwheel = (e) => { e.preventDefault(); router.scaleGain(t, e.deltaY < 0 ? 1.1 : 1 / 1.1); tellFollowers(t); persist(); };
    $routes.appendChild(tr);
    rows[t] = { tr, bar: tr.querySelector('.bar i'), gain };
  });
  $keys.textContent = Math.min(9, rowTargets.length);       // later targets: click the name
  $filter.hidden = rowTargets.length < 9;                     // a short list needs no narrowing
  showRows();
  buildSources();
}
// Which rows show: those of unfolded groups, or, while something is typed in the box, those it fits.
function showRows() {
  const words = $filter.hidden ? [] : $filter.value.toLowerCase().split(/\s+/).filter(Boolean);
  const seen = new Set();
  for (const t of rowTargets) {
    const tr = rows[t].tr, g = tr.dataset.group;
    const fits = words.every((w) => tr.dataset.find.includes(w));
    tr.hidden = words.length ? !fits : !!g && folded.has(foldKey(g));
    if (fits) seen.add(g);
  }
  for (const [g, h] of Object.entries(heads)) {
    h.tr.hidden = words.length > 0 && !seen.has(g);
    const shut = !words.length && folded.has(foldKey(g));
    h.fold.textContent = shut ? '▸' : '▾';
    h.tr.classList.toggle('shut', shut);
  }
}
$filter.oninput = showRows;
$filter.onkeydown = (e) => { if (e.key === 'Escape') { $filter.value = ''; showRows(); $filter.blur(); } };

// The list of sources, and nothing else: all that a new source changes for a row is which of them
// auto-routing gave it, and that waits while the picker is open.
function buildSources() {
  $sources.replaceChildren(...router.sources.map((a) => {
    const li = document.createElement('li');
    li.innerHTML = `<span title="${esc(a)}"></span><span></span>`;
    li.firstChild.textContent = short(a);
    li.dataset.addr = a;
    return li;
  }));
  $srcCount.textContent = router.sources.length;
  if (DOCK && !router.sources.length) {
    $sources.replaceChildren(Object.assign(document.createElement('li'), { className: 'hint',
      textContent: 'Nothing received yet. Press play in ReBuzz; taps and parameters are listed here as they arrive.' }));
  }
}
function takeInSources() {
  sourcesGrew = false;
  persist();                                                  // auto-routing may have given targets the new sources
  if (!panelShown()) { panelStale = true; return; }
  if (picking) { panelStale = true; buildSources(); fillPicker(); }
  else buildRoutes();
}

// ---- the source picker ------------------------------------------------------------------------
// A list of every source under a search box, grouped by where it comes from (a tap, a machine's
// params, the song), each with its value as it moves. Type to narrow it, arrows and Enter or a click
// to pick, Esc to leave. "learn" listens instead: the next source moved by hand is taken (sources.js).
const $picker = document.getElementById('picker'), $pickFind = document.getElementById('pickFind'), $pickList = document.getElementById('pickList');
let picking = null;                       // { t, at: index of the lit entry }
let learning = null;                      // { t, learner }
function openPicker(t, anchor) {
  if (learning) { stopLearning('stopped listening'); return; }
  picking = { t, at: 0 };
  $pickFind.value = '';
  $picker.hidden = false;
  // Under the button, or above it where there is no room below.
  const b = anchor.getBoundingClientRect(), h = Math.min(340, innerHeight - 16), w = Math.max(260, b.width);
  $picker.style.width = `${w}px`;
  $picker.style.left = `${Math.max(8, Math.min(b.left, innerWidth - w - 8))}px`;
  $picker.style.top = `${b.bottom + h + 4 <= innerHeight ? b.bottom + 2 : Math.max(8, b.top - h - 2)}px`;
  $picker.style.maxHeight = `${h}px`;
  fillPicker();
  const cur = [...$pickList.querySelectorAll('li.item')].findIndex((li) => li.dataset.addr === (router.route[t].src ?? ''));
  lightEntry(Math.max(0, cur), true);
  $pickFind.focus();
}
function closePicker() {
  if (!picking) return;
  picking = null;
  $picker.hidden = true;
  if (panelStale) buildRoutes();                              // sources that arrived while it was open
}
function fillPicker() {
  if (!picking) return;
  const t = picking.t, src = router.route[t].src, query = $pickFind.value;
  const parts = [];
  if (!query.trim()) parts.push(`<li class="item" data-addr=""><span>— ${esc(router.spec.note?.[t] || 'none')} —</span><span></span></li>`);
  if (src && !router.sources.includes(src) && !query.trim()) parts.push(`<li class="item" data-addr="${esc(src)}"><span>${esc(short(src))} (waiting)</span><span></span></li>`);
  for (const g of groupSources(router.sources, query)) {
    parts.push(`<li class="head">${esc(g.group)}</li>`);
    for (const it of g.items) parts.push(`<li class="item" data-addr="${esc(it.address)}" title="${esc(it.address)}"><span>${esc(it.name)}</span><span></span></li>`);
  }
  if (!parts.length) parts.push(`<li class="head">no source has "${esc(query.trim())}" in its name</li>`);
  $pickList.innerHTML = parts.join('');
  for (const li of $pickList.querySelectorAll('li.item')) li.classList.toggle('cur', li.dataset.addr === (src ?? ''));
  lightEntry(Math.min(picking.at, Math.max(0, $pickList.querySelectorAll('li.item').length - 1)));
  showPickerValues();
}
function lightEntry(i, scroll = true) {
  const items = $pickList.querySelectorAll('li.item');
  if (!picking || !items.length) return;
  picking.at = (i + items.length) % items.length;
  items.forEach((li, k) => li.classList.toggle('lit', k === picking.at));
  if (scroll) items[picking.at].scrollIntoView({ block: 'nearest' });
}
function showPickerValues() {
  if (!picking) return;
  for (const li of $pickList.querySelectorAll('li.item')) {
    const a = li.dataset.addr;
    li.lastChild.textContent = a && router.vals.has(a) ? router.vals.get(a).toFixed(3) : '';
  }
}
function pickSource(address) {
  const t = picking?.t;
  if (!t) return;
  router.setSource(t, address || null);
  persist();
  panelStale = true;                                          // closing the picker builds the rows again
  closePicker();
}
$pickFind.oninput = () => { if (picking) { picking.at = 0; fillPicker(); } };
$pickFind.onkeydown = (e) => {
  if (e.key === 'ArrowDown') lightEntry(picking.at + 1);
  else if (e.key === 'ArrowUp') lightEntry(picking.at - 1);
  else if (e.key === 'Enter') { const li = $pickList.querySelectorAll('li.item')[picking.at]; if (li) pickSource(li.dataset.addr); }
  else if (e.key === 'Escape') closePicker();
  else return;
  e.preventDefault();
};
$pickList.onclick = (e) => { const li = e.target.closest('li.item'); if (li) pickSource(li.dataset.addr); };
$pickList.onpointermove = (e) => { const li = e.target.closest('li.item'); if (li) lightEntry([...$pickList.querySelectorAll('li.item')].indexOf(li), false); };
addEventListener('pointerdown', (e) => { if (picking && !$picker.contains(e.target) && !e.target.closest?.('button.src')) closePicker(); }, true);
addEventListener('resize', closePicker);

// Learn: the next source the user moves becomes this target's.
const learnVals = () => router.sources.map((a) => [a, router.vals.get(a) ?? 0]);
function startLearning(t) {
  picking = null; $picker.hidden = true;
  learning = { t, learner: new Learner(learnVals(), performance.now()) };
  buildRoutes();
  presetMsg('listening: move a control in ReBuzz (Esc to stop)');
}
function stopLearning(text = '', cls = '') {
  if (!learning) return;
  learning = null;
  buildRoutes();
  presetMsg(text, cls);
}
function stepLearning(now) {
  const { t, learner } = learning;
  const got = learner.update(learnVals(), now);
  if (got) { router.setSource(t, got); persist(); stopLearning(`learned ${short(got)} for ${router.spec.label?.[t] ?? t}`, 'ok'); }
  else if (learner.timedOut) stopLearning('nothing was moved, so nothing was learned', 'bad');
}
document.getElementById('pickLearn').onclick = () => { if (picking) startLearning(picking.t); };
addEventListener('keydown', (e) => { if (e.key === 'Escape' && learning) { stopLearning('stopped listening'); e.preventDefault(); } }, true);

// The desktop app's output window is told of a value set by hand or a gain as it changes, in a few
// bytes, and takes the saved routing a moment later (see persist above).
const sayFollow = DOCK || OUT || QUERY.get('follow') === '1' ? noteLine('follow', (m) => {
  if (DOCK) return;
  const r = SCENES.find((s) => s.store === m?.store)?.router;
  if (!r || !Object.hasOwn(r.route, m.t)) return;
  if (Number.isFinite(m.gain) && m.gain > 0) r.route[m.t].gain = Math.min(64, Math.max(0.05, m.gain));
  if (Number.isFinite(m.hold)) r.setHold(m.t, m.hold);
}) : null;
function tellFollowers(t) {
  if (!DOCK || !sayFollow) return;
  const r = router.route[t];
  sayFollow({ store: cur.store, t, gain: r.gain, hold: r.src ? null : r.hold });
}

// A value set by hand, drawn at once (the panel otherwise catches up a few times a second).
function showHold(t) {
  const row = rows[t], r = router.route[t];
  if (!row || r.hold === null) return;
  row.bar.style.width = (r.hold * 100).toFixed(1) + '%';
  row.tr.classList.add('held');
  row.gain.textContent = holdText(t, r.hold);
}
// What a bar position stands for: the param's own value where the scene gives its range.
function holdText(t, hold) {
  const range = router.spec.range?.[t];
  if (!range) return hold.toFixed(2);
  const v = range[0] + hold * (range[1] - range[0]), span = Math.abs(range[1] - range[0]);
  return v.toFixed(span >= 100 ? 0 : span >= 10 ? 1 : span >= 1 ? 2 : 3);
}

$smooth.onchange = () => { router.smooth = $smooth.checked; persist(); };
document.getElementById('reset').onclick = () => { router.reset(); persist(); buildRoutes(); };

// ---- presets ------------------------------------------------------------------------------
// A preset holds every scene's routing plus the scene choice. Saved in localStorage, and exported
// or imported as .json files so they survive a browser reset and can sit next to the song.
const library = new presets.Library(localStorage);
const ACTIVE_STORE = 'revuzzjs.preset.active';
const $preset = document.getElementById('preset');
const $presetName = document.getElementById('presetName');
const $presetMsg = document.getElementById('presetMsg');
let active = library.has(localStorage.getItem(ACTIVE_STORE)) ? localStorage.getItem(ACTIVE_STORE) : '';
let msgTimer = 0;

function presetMsg(text, cls = '') {
  $presetMsg.textContent = text;
  $presetMsg.className = cls;
  clearTimeout(msgTimer);
  if (text) msgTimer = setTimeout(() => presetMsg(''), 6000);
}

function setActive(name) {
  active = name || '';
  if (active) localStorage.setItem(ACTIVE_STORE, active); else localStorage.removeItem(ACTIVE_STORE);
  buildPresets();
}

function buildPresets() {
  const names = library.names();
  $preset.replaceChildren(new Option(names.length ? '— recall —' : '— none saved —', ''),
    ...names.map((n) => new Option(n, n)));
  $preset.value = active;
  if (active && document.activeElement !== $presetName) $presetName.value = active;
}

function recall(name) {
  const p = library.get(name);
  if (!p) return;
  const id = presets.apply(p, SCENES);
  persistAll();
  setActive(p.name);
  $presetName.value = p.name;
  const i = SCENES.findIndex((s) => s.id === id);
  setScene(i >= 0 ? i : SCENES.indexOf(cur));     // also rebuilds the panel for the new routing
  const waiting = SCENES.reduce((n, s) => n + s.router.targets.filter((t) => {
    const src = s.router.route[t].src; return src && !s.router.sources.includes(src); }).length, 0);
  presetMsg(`recalled "${p.name}"` + (waiting ? ` · ${waiting} source${waiting > 1 ? 's' : ''} waiting` : ''), 'ok');
}

function save() {
  const name = presets.cleanName($presetName.value) || active;
  if (!name) { presetMsg('type a name first', 'bad'); $presetName.focus(); return; }
  if (library.has(name) && name !== active && !confirm(`Replace the preset "${name}"?`)) return;
  library.put(presets.capture(name, SCENES, cur.id));
  setActive(name);
  $presetName.value = name;
  presetMsg(`saved "${name}"`, 'ok');
}

function download(text, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

$preset.onchange = () => { if ($preset.value) recall($preset.value); else setActive(''); $preset.blur(); };
$presetName.onkeydown = (e) => { if (e.key === 'Enter') { save(); $presetName.blur(); } else if (e.key === 'Escape') $presetName.blur(); };
document.getElementById('presetSave').onclick = save;
document.getElementById('presetDelete').onclick = () => {
  if (!active) { presetMsg('pick a preset to delete', 'bad'); return; }
  if (!confirm(`Delete the preset "${active}"? Export it first if you may want it back.`)) return;
  library.remove(active);
  presetMsg(`deleted "${active}"`);
  setActive('');
  $presetName.value = '';
};
document.getElementById('presetExport').onclick = () => {
  // With nothing selected, export what's on screen now, under the typed name if there is one.
  const p = library.get(active) ?? presets.capture(presets.cleanName($presetName.value) || 'current routing', SCENES, cur.id);
  download(presets.toFile(p), presets.fileName(p.name));
  presetMsg(`exported "${p.name}"`, 'ok');
};
document.getElementById('presetExportAll').onclick = () => {
  const names = library.names();
  if (!names.length) { presetMsg('no saved presets to export', 'bad'); return; }
  download(presets.toFile(names.map((n) => library.get(n))), 'revuzzjs-presets.revuzz.json');
  presetMsg(`exported ${names.length} preset${names.length > 1 ? 's' : ''}`, 'ok');
};
// Everything that can be imported goes through here, from the import… button, the "add shaders…"
// buttons and files dropped on the page: presets (.json), a ReVuzz project (.revuzz) and its shaders (.frag).
async function importFiles(files, { assetsOnly = false } = {}) {
  const added = [], errors = [];
  let proj = null;
  const frags = {}, images = [], fonts = [];
  for (const f of files) {
    if (FONT_EXT.test(f.name)) { fonts.push(f); continue; }
    if (MEDIA_EXT.test(f.name)) { images.push(f); continue; }
    if (!/\.(json|revuzz|frag|comp)$/i.test(f.name)) continue;     // a picked folder holds fonts, notes
    if (assetsOnly && !/\.(frag|comp)$/i.test(f.name)) continue;      // "add files / folder": never swap the project
    const text = await f.text();
    const c = classifyImport(f.name, text);
    if (c.kind === 'shader') { frags[f.name] = text; continue; }
    if (c.kind === 'project') { proj = { name: f.name, text }; continue; }
    if (c.kind === 'sidecar') { errors.push(c.hint); continue; }
    try {
      const { presets: list, errors: bad } = presets.parseFile(text);
      for (const p of list) added.push(library.put(p).name);
      errors.push(...bad.map((m) => `${f.name}: ${m}`));
    } catch (e) { errors.push(`${f.name}: ${e.message}`); }
  }
  const nAssets = Object.keys(frags).length + images.length + fonts.length;
  if (proj || nAssets) {
    // Shaders, images and videos go to the project picked with them, else to the one already loaded.
    // Re-importing the same project keeps the files it already had.
    const stored = readImport(localStorage);
    const same = stored?.name === proj?.name;
    const imp = proj ? { ...proj, shaders: same ? stored.shaders : {} } : stored;
    if (!imp) errors.push('load the .revuzz project first, then add its files');
    else {
      const used = addShaders(imp, frags);
      const wanted = mediaNames(imp.text), keep = images.filter((f) => wanted.has(f.name));
      // Fonts: the ones the project's text layers pick by name, and the first of the rest (by name,
      // as ReVuzz takes the first .ttf in its fonts folder) for a layer that leaves the pick to "auto".
      const text = fontNames(imp.text);
      fonts.sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1);
      const keepFonts = text.any ? fonts.filter((f) => text.named.has(f.name)).map((f) => [f.name, f]) : [];
      if (text.any && fonts.length) keepFonts.push([AUTO_FONT, fonts.find((f) => /\.ttf$/i.test(f.name)) ?? fonts[0]]);
      if (!proj && !used.length && !keep.length && !keepFonts.length) errors.push(`none of those ${nAssets} files are used by ${imp.name}`);
      else {
        try {
          if (proj && !same) await clearMedia();
          for (const f of keep) await putMedia(f.name, f);
          for (const [key, f] of keepFonts) await putMedia(key, f);
          writeImport(localStorage, imp);
          showRevuzz();
          return;
        } catch (e) { console.warn('import:', e); errors.push(`${imp.name} and its files are too big for the browser's storage`); }
      }
    }
  }
  if (added.length === 1 && !errors.length) { recall(added[0]); presetMsg(`imported and recalled "${added[0]}"`, 'ok'); return; }
  buildPresets();
  const text = [added.length ? `imported ${added.length}: ${added.join(', ')}` : '', ...errors].filter(Boolean).join(' · ');
  presetMsg(text || 'nothing imported', errors.length ? 'bad' : 'ok');
  if (errors.length) console.warn('import:', errors);
}
for (const [button, input] of [['presetImport', 'presetFile'], ['shaderAdd', 'shaderFile'], ['shaderAddDir', 'shaderDir']]) {
  const $in = document.getElementById(input);
  document.getElementById(button).onclick = () => $in.click();
  $in.onchange = async () => { const files = [...$in.files]; $in.value = ''; await importFiles(files, { assetsOnly: input !== 'presetFile' }); };
}
// Drop files anywhere on the page.
addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); document.body.classList.add('drop'); } });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files.length) return;
  e.preventDefault();
  document.body.classList.remove('drop');
  importFiles([...e.dataTransfer.files]);
});

function cyclePreset(step) {
  const names = library.names();
  if (!names.length) { presetMsg('no saved presets'); return; }
  const i = names.indexOf(active);
  recall(names[(((i < 0 ? (step > 0 ? -1 : 0) : i) + step) % names.length + names.length) % names.length]);
}
buildPresets();

let pps = 0;
setInterval(() => { pps = packets; packets = 0; }, 1000);

function updatePanel(shown) {
  for (const h of Object.values(heads)) {
    if (!h.sw) continue;
    const r = router.route[h.sw], driven = router.spec.driven?.includes(h.sw);
    const held = !r.src && r.hold !== null && !driven;
    h.box.checked = shown[h.sw] >= 0.5;
    h.box.disabled = !!driven || !!r.src;                     // the project's own mapping or automation has it
    h.back.hidden = !held;
    h.tr.classList.toggle('off', shown[h.sw] < 0.5);
  }
  showPickerValues();
  router.targets.forEach((t, i) => {
    const r = router.route[t], row = rows[t];
    if (!row) return;
    row.tr.classList.toggle('sel', i === sel);
    row.tr.classList.toggle('unrouted', !r.src);
    const held = !r.src && r.hold !== null && !router.spec.driven?.includes(t);
    row.tr.classList.toggle('held', held);
    row.bar.style.width = (shown[t] * 100).toFixed(1) + '%';
    row.gain.textContent = held ? holdText(t, r.hold) : '×' + r.gain.toFixed(2);
    row.gain.title = held ? 'the value set by hand' : 'drag or scroll to change gain';
  });
  const used = new Set(router.targets.map((t) => router.route[t].src));
  for (const li of $sources.children) {
    if (!li.dataset.addr) continue;                         // the control window's "nothing yet" line
    const v = router.vals.get(li.dataset.addr) ?? 0;
    li.lastChild.textContent = v.toFixed(3);
    li.classList.toggle('used', used.has(li.dataset.addr));
  }
  const v = router.vals;
  if (router.haveSong) {
    const bpb = v.get(SONG + 'beatsperbar') ?? 4, bar = v.get(SONG + 'bar') ?? 0;
    $song.textContent = `${v.get(SONG + 'playing') ? '▶ playing' : '■ stopped'} · ` +
      `${(v.get(SONG + 'bpm') ?? 0).toFixed(1)} bpm · beat ${Math.floor(bar * bpb) + 1}/${bpb}`;
  } else {
    $song.textContent = router.vals.size ? 'no /rebuzz/song data (is Pedal OSC Data in the song?)'
                                         : 'no transport data';
  }
  if ($status.className !== 'bad') {
    if (router.stale) setStatus(router.lastRx ? 'OSC stopped' : 'bridge connected, waiting for OSC', 'warn');
    else setStatus(`receiving · ${pps} pkt/s` + (LIVE ? ' · following the app' : ''), 'ok');
  }
}

// ---- keys (same as shader.py, plus H, F and N) -------------------------------------------
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = router.targets[sel];
  const k = e.key;
  if (!t && '[]{}+-=_0'.includes(k)) return;            // a scene with no targets (an empty ReVuzz project)
  if (k >= '1' && k <= '9') { const pick = rowTargets[Number(k) - 1] ?? (rowTargets.length ? null : router.targets[Number(k) - 1]); if (pick) sel = router.targets.indexOf(pick); }
  else if (k === 'n' || k === 'N') setScene(SCENES.indexOf(cur) + (e.shiftKey ? -1 : 1));
  else if (k === 'p' || k === 'P') cyclePreset(e.shiftKey ? -1 : 1);
  else if (k === ']' || k === '}') { router.cycle(t, 1); persist(); buildRoutes(); }
  else if (k === '[' || k === '{') { router.cycle(t, -1); persist(); buildRoutes(); }
  else if (k === '+' || k === '=') { router.scaleGain(t, 1.25); tellFollowers(t); persist(); }
  else if (k === '-' || k === '_') { router.scaleGain(t, 1 / 1.25); tellFollowers(t); persist(); }
  else if (k === '0') { router.setSource(t, null); persist(); buildRoutes(); }
  else if (k === 's' || k === 'S') { router.smooth = !router.smooth; $smooth.checked = router.smooth; persist(); }
  else if (k === 'l' || k === 'L') { const d = document.getElementById('sourcesBox'); d.open = !d.open; }
  else if ((k === 'h' || k === 'H') && !DOCK) { $panel.classList.toggle('hidden'); if (panelStale) buildRoutes(); showPerf(); }
  else if ((k === 'i' || k === 'I') && !DOCK) setPerf(!perfOn);
  else if ((k === 'f' || k === 'F') && !DOCK) {
    if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen();
  } else return;
  e.preventDefault();
});

// ?panel=0 starts with the panel hidden (H shows it), for a clean capture in OBS.
if ((QUERY.get('panel') === '0' || (WATCH && QUERY.get('panel') !== '1')) && !DOCK) document.getElementById('panel').classList.add('hidden');

// ---- the desktop app's two windows ----------------------------------------------------------
// Control window: the sources list stays open, and the preview can be switched off to leave the
// whole GPU to the output window.
const PREVIEW_STORE = 'revuzzjs.app.preview';
let preview = true;
const BOOT = Date.now();
let liveSent = '';
if (DOCK) {
  document.getElementById('sourcesBox').open = true;
  document.querySelector('#sceneInfoDiag label').firstChild.textContent = 'preview the picture after a layer ';
  document.body.append(document.getElementById('paneRouting'));   // out of the left column, to sit under the preview
  const $preview = document.getElementById('preview');
  document.getElementById('previewBox').hidden = false;
  preview = $preview.checked = localStorage.getItem(PREVIEW_STORE) !== '0';
  canvas.classList.toggle('off', !preview);
  $preview.onchange = () => {
    preview = $preview.checked;
    localStorage.setItem(PREVIEW_STORE, preview ? '1' : '0');
    canvas.classList.toggle('off', !preview);
    $preview.blur();
  };

  // The app's File menu (app/main.js) works through these. It reads project files from disk and
  // serves them from the bridge; here they go into the page's storage like an import.
  window.revuzzjsApp = {
    // What is loaded, and the ReVuzz scene's routing as the panel has it now.
    state: () => ({ project: readImport(localStorage)?.name ?? null, routing: REVUZZ.router.save(), targets: REVUZZ.router.targets }),
    projectText: () => readImport(localStorage)?.text ?? null,
    // For browsers that follow the app (live.js): the scene and every scene's routing as JSON, or
    // null if that is what the last call returned. boot: changes when this page loads again.
    live() {
      const text = JSON.stringify({ boot: BOOT, project: readImport(localStorage)?.name ?? null, scene: cur.id,
        stores: Object.fromEntries(SCENES.map((s) => [s.store, s.router.save()])) });
      if (text === liveSent) return null;
      return (liveSent = text);
    },
    // The project as stored here, for one imported in the panel (the app has no file to read).
    projectCopy: () => readImport(localStorage),
    // base: where the bridge serves { name, text, shaders, images: [name], routing } and the images.
    // keep: hold on to the shaders and images already stored (Save As of what is on screen).
    async open(base, { keep = false } = {}) {
      try {
        const res = await fetch(base + 'project.json');
        if (!res.ok) throw new Error(`the app's project copy is gone (${res.status})`);
        const b = await res.json();
        const stored = readImport(localStorage);
        keep ||= stored?.name === b.name;              // reloading the same project keeps files added by hand
        const blobs = [];
        for (const name of b.images) {
          const r = await fetch(`${base}media/${encodeURIComponent(name)}`);
          if (!r.ok) throw new Error(`${name}: ${r.status}`);
          blobs.push([name, await r.blob()]);
        }
        if (!keep) await clearMedia();
        for (const [name, blob] of blobs) await putMedia(name, blob);
        writeImport(localStorage, { name: b.name, text: b.text, shaders: { ...(keep ? stored?.shaders : {}), ...b.shaders } });
        setTimeout(() => showRevuzz(b.routing), 0);   // after this call has answered
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e?.name === 'QuotaExceededError' ? 'the project and its shaders are too big for the app\'s storage' : String(e?.message ?? e) };
      }
    },
    async close() {
      writeImport(localStorage, null);
      await clearMedia().catch(() => {});
      setTimeout(() => showRevuzz(), 0);
      return { ok: true };
    },
  };
}
// Following. The output window follows what the control window saves: both are the same origin, so
// its writes to localStorage arrive here as storage events. A browser outside the app is sent the
// same things by the bridge (onLive below).
function followScene(id) {
  const i = SCENES.findIndex((s) => s.id === id);
  if (i >= 0 && SCENES[i] !== cur) setScene(i);
}
function followRouting(store, routing) {
  const s = SCENES.find((x) => x.store === store);
  if (!s || !routing) return;
  try { s.router.load(routing); } catch { return; }
  if (s === cur) { $smooth.checked = router.smooth; buildRoutes(); }
}
if (FOLLOW && !LIVE) addEventListener('storage', (e) => {
  if (e.storageArea !== localStorage) return;
  if (e.key === RELOAD_STORE) {
    // A project was imported or dropped. Start a moment after the control window, so two shader
    // compiles don't land on the GPU at once.
    setTimeout(() => { location.hash = '#revuzz'; location.reload(); }, 1200);
    return;
  }
  if (e.key === SCENE_STORE) { followScene(e.newValue); return; }
  if (!e.newValue) return;
  try { followRouting(e.key, JSON.parse(e.newValue)); } catch {}
});
// A browser following the desktop app: the app's state, sent when it changes and on connecting.
// Another project means a reload, which takes it in (live.js); so does an app that has only just
// started, for a page that was open before it.
let liveReload = 0, liveText = '';
function onLive(text) {
  if (DOCK || QUERY.get('follow') === '1' || QUERY.get('follow') === '0' || text === liveText) return;
  const state = parseLive(text);
  if (!state || liveReload) return;
  liveText = text;
  if (!LIVE) {                                                // at most once in ten seconds, should the app's copy not load
    if (Date.now() - Number(sessionStorage.getItem('revuzzjs.live.retry') ?? 0) < 10000) return;
    sessionStorage.setItem('revuzzjs.live.retry', String(Date.now()));
  }
  if (!LIVE || (state.project?.id ?? '') !== (LIVE.project?.id ?? '')) {
    liveReload = setTimeout(() => location.reload(), 1200);   // after the control window, as above
    return;
  }
  followScene(state.scene);
  for (const [store, routing] of Object.entries(state.stores ?? {})) followRouting(store, routing);
}
if (LIVE?.error) console.warn('[live] could not take in the app\'s project:', LIVE.error);

// ---- the readout (perf.js) ------------------------------------------------------------------
// How fast frames come, how many were missed, and the graphics card's time for a frame: for each
// layer of a ReVuzz project (in the list of layers behind "why?"), in one piece for the other
// scenes. I shows it and hides it; the desktop app's control window always shows it, for its own
// preview and for the output window, which tells it once a second how it is doing.
const PERF_STORE = 'revuzzjs.perf';
const OUTPUT = QUERY.get('follow') === '1' || OUT;            // the desktop app's output window
const $perf = document.getElementById('perf'), $perfHud = document.getElementById('perfHud');
const frames = new FrameStats();
let perfOn = DOCK || (!FOLLOW && localStorage.getItem(PERF_STORE) === '1');
let pageMs;                                                   // this page's own work for a frame (script and draw calls), smoothed
let gpuTimer;                                                 // made when first needed; null: this browser has none
let wantedAt = -Infinity, outReport = null;
const sayPerf = DOCK || OUTPUT ? noteLine('perf', (m) => {
  if (OUTPUT && m?.want) wantedAt = performance.now();        // the control window is looking
  else if (DOCK && m?.report && typeof m.report.frame === 'object') outReport = { ...m.report, at: performance.now() };
}) : null;
// ?aside=1 (the control window's light preview): while the output window is drawing, the preview
// takes a small share of the graphics card (360p, 15 frames a second). One card draws both
// pictures, and the output window's is the one that counts.
const ASIDE = DOCK && QUERY.get('aside') === '1', ASIDE_FPS = 15;
let outLive = false;                                          // control window: the output window is drawing
function stepAside(on) {
  if (on === aside) return;
  aside = on;
  cur.mod.info?.setAside?.(on);
  frames.reset();
}
const timing = () => perfOn || !!cur.mod.info?.wantsTimer || performance.now() - wantedAt < 5000;
function setPerf(on) {
  perfOn = on;
  if (!FOLLOW) localStorage.setItem(PERF_STORE, on ? '1' : '0');   // the output window's is for now only: OBS is looking at it
  frames.reset();
  showPerf();
}
// What this page measured: { frame, gpu, width, height, layers: [{ name, ms }] }.
function perfReport() {
  const t = cur.mod.info?.timings?.() ?? null;
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  return { frame: frames.read(), scene: cur.id,
    gpu: t ? t.total : gpuTimer?.ms('frame'), width: t?.width ?? size.x, height: t?.height ?? size.y,
    geometry: t?.geometry ?? null, auto: t?.auto ?? null, autoRest: !!t?.autoRest, aside, page: pageMs, own: OUT,
    layers: t ? t.layers.map((l) => ({ name: l.name, ms: l.ms })) : null };
}
// "GPU 9.8 ms at 1280×720", with "auto 70%" while the detail is being held down and the geometry's own size if it has one.
const gpuText = (r) => (r.gpu === undefined ? '' : ` · GPU ${msText(r.gpu)}`) + ` at ${r.width}×${r.height}`
  + (r.auto !== null && r.auto !== undefined && (r.auto < 1 || r.autoRest) ? ` (auto ${Math.round(r.auto * 100)}%${r.autoRest ? ', less was no faster' : ''})` : '')
  + (r.geometry ? `, geometry ${r.geometry[0]}×${r.geometry[1]}` : '')
  + (r.aside ? ' (making room)' : '');
// Where a slow window's time is not going: "page 0.8 ms · display 16.7 ms" under GPU times that fit
// says the wait is for the display or the window manager, not for anything drawn here.
const whereText = (r) => (isSlow(r) && r.page !== undefined ? `\n        page ${msText(r.page)} · display ${msText(r.frame.refresh)}` : '');
const lineOf = (r) => frameText(r.frame) + (r.frame.fps ? gpuText(r) : '');
// Slow: frames are being missed, or the graphics card needs most of a frame's time.
const isSlow = (r) => r.frame.dropped > 2 || (r.gpu !== undefined && r.frame.refresh > 0 && r.gpu > 0.8 * r.frame.refresh);
function showPerf() {
  const hud = perfOn && !DOCK && document.getElementById('panel').classList.contains('hidden');
  $perf.hidden = !perfOn; $perfHud.hidden = !hud;
  if (OUTPUT && timing()) sayPerf?.({ report: perfReport() });
  if (DOCK) sayPerf?.({ want: 1 });
  if (!perfOn) return;
  const out = DOCK && outReport && performance.now() - outReport.at < 3000 ? outReport : null;
  outLive = !!out && out.frame.fps > 0;
  if (ASIDE) stepAside(outLive);
  const mine = perfReport();
  const lines = DOCK
    // Two short lines a window: the control window's column is narrow.
    ? [['preview', preview ? mine : null, 'off'], ['output ', out, 'window closed']].map(([name, r, none]) => ({ slow: !!r && isSlow(r),
      text: `${name} ${r ? frameText(r.frame) + (r.frame.fps ? `\n        ${gpuText(r).replace(/^ (· )?/, '')}${whereText(r)}` : '') : none}` }))
    : [{ text: lineOf(mine), slow: isSlow(mine) }];
  // Layer times: the output window's where there is one (it is the picture that counts), else this page's.
  const from = out?.layers && out.scene === cur.id ? out : mine;
  if (hud) {
    const rows = (mine.layers ?? []).filter((l) => l.ms !== undefined).map((l) => ({ text: `${msText(l.ms).padStart(7)}  ${l.name}`, slow: false }));
    lines.push(...rows);
  }
  const fill = ($el) => $el.replaceChildren(...lines.map((l, i) => Object.assign(document.createElement('span'), { textContent: l.text + (i < lines.length - 1 ? '\n' : ''), className: l.slow ? 'slow' : '' })));
  fill(hud ? $perfHud : $perf);
  // Beside each layer in the list of layers.
  const $view = document.getElementById('sceneInfoView'), views = cur.mod.info?.views ?? [];
  for (let i = 0; i < views.length && i + 1 < $view.options.length; i++) {
    const ms = from.layers?.[i]?.name && views[i] === `after ${from.layers[i].name}` ? from.layers[i].ms : undefined;
    const text = views[i] + (ms === undefined ? '' : ` · ${msText(ms)}`);
    if ($view.options[i + 1].textContent !== text) $view.options[i + 1].textContent = text;
  }
  // And in each layer's heading in Layers and parameters.
  for (const [g, h] of Object.entries(heads)) {
    const text = msText(from.layers?.find((l) => l.name === g)?.ms);
    if (h.ms.textContent !== text) h.ms.textContent = text;
  }
}
setInterval(showPerf, 500);
addEventListener('visibilitychange', () => frames.reset());   // a hidden page draws nothing: not a slow frame

// ---- frame loop ---------------------------------------------------------------------------
setScene(SCENES.indexOf(cur));
resize();
const t0 = performance.now();
let last = t0, panelTick = 0;
// ?fps=30 (or any rate below the display's): draw at most that many frames a second. The display
// still calls 60 or 144 times; the calls that come too soon are passed over.
const FPS_CAP = Number(QUERY.get('fps')) > 0 ? Math.min(240, Number(QUERY.get('fps'))) : 0;
let due = 0;                                                  // when the next frame may be drawn
// The control window while the output window draws: every frame it puts on its own display can
// cost the output window one of its frames (two displays, one clock in the browser), so it asks for
// few. The light preview at 15 a second; with the preview off, the bars and numbers at 5. An
// output window in a process of its own is not held up this way, and only the preview makes room.
const QUIET_PANEL_MS = 200;
const quietWait = () => (!DOCK || !outLive ? 0 : !preview ? (outReport?.own ? 0 : QUIET_PANEL_MS) : aside ? 1000 / ASIDE_FPS : 0);
function tick() {
  frame();
  const wait = quietWait();
  // Not asking the display at all between frames: a call passed over still wakes the window.
  if (wait) setTimeout(() => requestAnimationFrame(tick), Math.max(0, wait - 8));
  else requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
function frame() {
  const now = performance.now();
  const quiet = quietWait() > 0, cap = quiet ? 0 : FPS_CAP;
  if (cap) {
    if (now < due - 3) { watch?.tick(); return; }             // 3 ms: a display's frames don't arrive to the millisecond
    due = now - due > 2000 / cap ? now + 1000 / cap : due + 1000 / cap;   // keep the beat, unless it was lost
  }
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  watch?.tick();                                              // the datagrams whose moment in the sound has come
  // Only the visible scene's router steps; the others keep latching values.
  const shown = router.step();
  const ctx = { vals: router.vals, stale: router.stale, haveSong: router.haveSong, time: (now - t0) / 1000, dt };
  frames.add(now);
  if (preview) {
    // The readout's GPU timer: a ReVuzz project times each of its layers, the other scenes the whole frame.
    const gpu = timing() ? (gpuTimer === undefined ? (gpuTimer = createGpuTimer(renderer.getContext())) : gpuTimer) : null;
    const byLayer = cur.mod.info?.setTimer;
    if (byLayer) cur.mod.info.setTimer(gpu); else gpu?.begin('frame');
    cur.view.render(shown, ctx, router);
    if (ctx.stale && !cur.marksStale) drawStaleMarker();
    gpu?.poll();                                              // closes what is open, and takes in earlier frames' times
  } else cur.view.idle?.();
  if (sourcesGrew) takeInSources();
  if (learning) stepLearning(now);
  if ((quiet || (panelTick = (panelTick + 1) % 3) === 0) && panelShown()) updatePanel(shown);   // ~20 Hz is plenty for text
  const took = performance.now() - now;
  pageMs = pageMs === undefined ? took : pageMs + 0.1 * (took - pageMs);
}
