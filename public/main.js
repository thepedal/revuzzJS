import * as THREE from 'three';
import { decodePacket } from './osc.js';
import { Router, SONG, short } from './routing.js';
import * as shader from './scenes/shader.js';
import * as tunnel from './scenes/tunnel.js';
import * as terrain from './scenes/terrain.js';

// ---- scenes -------------------------------------------------------------------------------
// To add a scene: write public/scenes/<id>.js exporting `routes` and `create(renderer)`
// (see shader.js), then list it here. Each scene has its own routing, saved separately.
const SCENES = [
  { id: 'shader', name: 'shader', mod: shader, store: 'revuzzjs.routing.v1', marksStale: true },
  { id: 'tunnel', name: 'ring tunnel', mod: tunnel, store: 'revuzzjs.routing.tunnel.v1' },
  { id: 'terrain', name: 'spectrum terrain', mod: terrain, store: 'revuzzjs.routing.terrain.v1' },
];
const SCENE_STORE = 'revuzzjs.scene';

for (const s of SCENES) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(s.store)); } catch {}
  s.router = new Router(s.mod.routes, saved);
}
const persist = () => localStorage.setItem(cur.store, JSON.stringify(router.save()));

const fromHash = SCENES.findIndex((s) => s.id === location.hash.slice(1));
let cur = SCENES[fromHash >= 0 ? fromHash : Math.max(0, SCENES.findIndex((s) => s.id === localStorage.getItem(SCENE_STORE)))];
let router = cur.router;

// ---- WebSocket from the bridge ------------------------------------------------------------
const $status = document.getElementById('status');
let packets = 0;
function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/osc`);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => setStatus('bridge connected, waiting for OSC', 'warn');
  ws.onmessage = (e) => {
    packets++;
    const now = performance.now();
    let grew = false;
    // Every scene's router sees every message, so switching scenes never loses sources.
    decodePacket(e.data, (addr, args) => {
      for (const s of SCENES) if (s.router.onMessage(addr, args, now) && s === cur) grew = true;
    });
    if (grew) { buildRoutes(); persist(); }
  };
  ws.onclose = () => { setStatus('bridge offline, retrying…', 'bad'); setTimeout(connect, 1000); };
}
function setStatus(text, cls) { $status.textContent = text; $status.className = cls; }
connect();

// ---- three.js -----------------------------------------------------------------------------
const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  for (const s of SCENES) s.view?.resize(innerWidth, innerHeight);
}
addEventListener('resize', resize);

// Red line along the bottom when no OSC has arrived for a second, for scenes that don't draw one.
const STALE_RED = new THREE.Color().setRGB(0.35, 0.06, 0.06, THREE.SRGBColorSpace), keepClear = new THREE.Color();
function drawStaleMarker() {
  const h = Math.max(4, Math.round(innerHeight * 0.012));
  const a = renderer.getClearAlpha();
  renderer.getClearColor(keepClear);
  renderer.setScissorTest(true);
  renderer.setScissor(0, 0, innerWidth, h);
  renderer.setClearColor(STALE_RED, 1);
  renderer.clear(true, false, false);
  renderer.setScissorTest(false);
  renderer.setClearColor(keepClear, a);
}

const $scene = document.getElementById('scene');
$scene.replaceChildren(...SCENES.map((s, i) => new Option(`${i + 1}/${SCENES.length} ${s.name}`, s.id)));
$scene.onchange = () => { setScene(SCENES.findIndex((s) => s.id === $scene.value)); $scene.blur(); };

function setScene(i) {
  cur = SCENES[(i % SCENES.length + SCENES.length) % SCENES.length];
  router = cur.router;
  if (!cur.view) { cur.view = cur.mod.create(renderer); cur.view.resize(innerWidth, innerHeight); }
  localStorage.setItem(SCENE_STORE, cur.id);
  history.replaceState(null, '', '#' + cur.id);
  $scene.value = cur.id;
  sel = Math.min(sel, router.targets.length - 1);
  $smooth.checked = router.smooth;
  buildRoutes();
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

function buildRoutes() {
  $routes.replaceChildren();
  rows = {};
  const help = router.spec.help || {};
  router.targets.forEach((t, i) => {
    const tr = document.createElement('tr');
    const opts = ['<option value="">— none —</option>']
      .concat(router.sources.map((a) => `<option value="${a}">${short(a)}</option>`));
    const src = router.route[t].src;
    if (src && !router.sources.includes(src)) opts.push(`<option value="${src}">${short(src)} (waiting)</option>`);
    tr.innerHTML = `<td class="name" title="${help[t] || ''}">${i + 1} ${t}</td>
      <td><div class="bar"><i></i></div></td>
      <td><select>${opts.join('')}</select></td>
      <td class="gain" title="drag or scroll to change gain"></td>
      <td><button title="clear">×</button></td>`;
    const select = tr.querySelector('select');
    select.value = src || '';
    select.onchange = () => { router.setSource(t, select.value); persist(); buildRoutes(); };
    tr.querySelector('.name').onclick = () => { sel = i; };
    tr.querySelector('button').onclick = () => { router.setSource(t, null); persist(); buildRoutes(); };
    const gain = tr.querySelector('.gain');
    gain.onwheel = (e) => { e.preventDefault(); router.scaleGain(t, e.deltaY < 0 ? 1.1 : 1 / 1.1); persist(); };
    $routes.appendChild(tr);
    rows[t] = { tr, bar: tr.querySelector('.bar i'), gain };
  });
  $keys.textContent = Math.min(9, router.targets.length);   // later targets: click the name
  $sources.replaceChildren(...router.sources.map((a) => {
    const li = document.createElement('li');
    li.innerHTML = `<span title="${a}"></span><span></span>`;
    li.firstChild.textContent = short(a);
    li.dataset.addr = a;
    return li;
  }));
  $srcCount.textContent = router.sources.length;
}

$smooth.onchange = () => { router.smooth = $smooth.checked; persist(); };
document.getElementById('reset').onclick = () => { router.reset(); persist(); buildRoutes(); };

let pps = 0;
setInterval(() => { pps = packets; packets = 0; }, 1000);

function updatePanel(shown) {
  router.targets.forEach((t, i) => {
    const r = router.route[t], row = rows[t];
    row.tr.classList.toggle('sel', i === sel);
    row.tr.classList.toggle('unrouted', !r.src);
    row.bar.style.width = (shown[t] * 100).toFixed(1) + '%';
    row.gain.textContent = '×' + r.gain.toFixed(2);
  });
  const used = new Set(router.targets.map((t) => router.route[t].src));
  for (const li of $sources.children) {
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
    else setStatus(`receiving · ${pps} pkt/s`, 'ok');
  }
}

// ---- keys (same as shader.py, plus H, F and N) -------------------------------------------
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = router.targets[sel];
  const k = e.key;
  if (k >= '1' && k <= '9') { if (Number(k) <= router.targets.length) sel = Number(k) - 1; }
  else if (k === 'n' || k === 'N') setScene(SCENES.indexOf(cur) + (e.shiftKey ? -1 : 1));
  else if (k === ']' || k === '}') { router.cycle(t, 1); persist(); buildRoutes(); }
  else if (k === '[' || k === '{') { router.cycle(t, -1); persist(); buildRoutes(); }
  else if (k === '+' || k === '=') { router.scaleGain(t, 1.25); persist(); }
  else if (k === '-' || k === '_') { router.scaleGain(t, 1 / 1.25); persist(); }
  else if (k === '0') { router.setSource(t, null); persist(); buildRoutes(); }
  else if (k === 's' || k === 'S') { router.smooth = !router.smooth; $smooth.checked = router.smooth; persist(); }
  else if (k === 'l' || k === 'L') { const d = document.getElementById('sourcesBox'); d.open = !d.open; }
  else if (k === 'h' || k === 'H') document.getElementById('panel').classList.toggle('hidden');
  else if (k === 'f' || k === 'F') {
    if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen();
  } else return;
  e.preventDefault();
});

// ---- frame loop ---------------------------------------------------------------------------
setScene(SCENES.indexOf(cur));
resize();
const t0 = performance.now();
let last = t0, panelTick = 0;
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  // Only the visible scene's router steps; the others keep latching values.
  const shown = router.step();
  const ctx = { vals: router.vals, stale: router.stale, haveSong: router.haveSong, time: (now - t0) / 1000, dt };
  cur.view.render(shown, ctx, router);
  if (ctx.stale && !cur.marksStale) drawStaleMarker();
  if ((panelTick = (panelTick + 1) % 3) === 0) updatePanel(shown);   // ~20 Hz is plenty for text
});
