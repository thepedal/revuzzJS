import * as THREE from 'three';
import { decodePacket } from './osc.js';
import { Router, TARGETS, TARGET_HELP, SONG, short } from './routing.js';

const STORE = 'revuzzjs.routing.v1';
let saved = null;
try { saved = JSON.parse(localStorage.getItem(STORE)); } catch {}
const router = new Router(saved);
const persist = () => localStorage.setItem(STORE, JSON.stringify(router.save()));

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
    decodePacket(e.data, (addr, args) => { if (router.onMessage(addr, args, now)) grew = true; });
    if (grew) { buildRoutes(); persist(); }
  };
  ws.onclose = () => { setStatus('bridge offline, retrying…', 'bad'); setTimeout(connect, 1000); };
}
function setStatus(text, cls) { $status.textContent = text; $status.className = cls; }
connect();

// ---- three.js: one fullscreen quad, the shader.py fragment shader ------------------------
const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

const uniforms = {
  uBright: { value: 0 }, uSize: { value: 0 }, uHue: { value: 0 },
  uRing: { value: 0 }, uWarp: { value: 0 }, uFlash: { value: 0 },
  uBar: { value: 0 }, uBeatsPerBar: { value: 4 }, uAspect: { value: 1 },
  uTime: { value: 0 }, uStale: { value: 1 }, uHaveSong: { value: 0 },
};

const material = new THREE.ShaderMaterial({
  uniforms,
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */`
    varying vec2 vUv;
    uniform float uBright, uSize, uHue, uRing, uWarp, uFlash;
    uniform float uBar, uBeatsPerBar, uAspect, uTime, uStale, uHaveSong;

    vec3 tint(float h) { return 0.5 + 0.5 * cos(6.28318 * (h + vec3(0.00, 0.33, 0.67))); }

    void main() {
      vec3 base = tint(uHue * 0.85 + 0.08);
      vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
      float r = length(p);

      // WARP: radial ripple; displaces the radius every later feature reads.
      float rw = r + sin(r * 26.0 - uTime * 2.2) * uWarp * 0.05;

      vec3 col = vec3(uBright * 0.55) * base;                 // background

      float radius = 0.06 + 0.22 * uSize;                     // centre disc
      float disc = smoothstep(radius, radius - 0.012, rw);
      col += disc * (0.15 + 0.85 * uFlash) * base;

      float ringR = 0.18 + uRing * 0.34;                      // expanding ring
      float ring = smoothstep(0.013, 0.0, abs(rw - ringR)) * (1.0 - uRing) * 0.65;
      col += ring * vec3(0.35, 0.65, 1.00);

      // Beat ticks across the top from bar phase; dimmed when no transport data.
      if (vUv.y > 0.955) {
        float n = max(1.0, uBeatsPerBar);
        float slot = floor(vUv.x * n);
        float cur = floor(uBar * n);
        if (abs(fract(vUv.x * n) - 0.5) < 0.30) {
          vec3 lit = base * (0.35 + 0.65 * uFlash);
          col = (slot == cur) ? lit : vec3(0.10);
          if (uHaveSong < 0.5) col *= 0.25;
        }
      }
      if (vUv.y < 0.012 && uStale > 0.5) col = vec3(0.35, 0.06, 0.06);   // stale marker
      gl_FragColor = vec4(col, 1.0);
    }`,
});
scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  uniforms.uAspect.value = innerWidth / Math.max(1, innerHeight);
}
addEventListener('resize', resize);
resize();

// ---- routing panel ------------------------------------------------------------------------
const $routes = document.getElementById('routes');
const $sources = document.getElementById('sources');
const $srcCount = document.getElementById('srcCount');
const $song = document.getElementById('song');
const $smooth = document.getElementById('smooth');
let sel = 0;
const rows = {};

function buildRoutes() {
  $routes.replaceChildren();
  TARGETS.forEach((t, i) => {
    const tr = document.createElement('tr');
    const opts = ['<option value="">— none —</option>']
      .concat(router.sources.map((a) => `<option value="${a}">${short(a)}</option>`));
    const src = router.route[t].src;
    if (src && !router.sources.includes(src)) opts.push(`<option value="${src}">${short(src)} (waiting)</option>`);
    tr.innerHTML = `<td class="name" title="${TARGET_HELP[t]}">${i + 1} ${t}</td>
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
  $sources.replaceChildren(...router.sources.map((a) => {
    const li = document.createElement('li');
    li.innerHTML = `<span title="${a}"></span><span></span>`;
    li.firstChild.textContent = short(a);
    li.dataset.addr = a;
    return li;
  }));
  $srcCount.textContent = router.sources.length;
}
buildRoutes();

$smooth.checked = router.smooth;
$smooth.onchange = () => { router.smooth = $smooth.checked; persist(); };
document.getElementById('reset').onclick = () => { router.reset(); persist(); buildRoutes(); };

let pps = 0;
setInterval(() => { pps = packets; packets = 0; }, 1000);

function updatePanel(shown) {
  TARGETS.forEach((t, i) => {
    const r = router.route[t], row = rows[t];
    row.tr.classList.toggle('sel', i === sel);
    row.tr.classList.toggle('unrouted', !r.src);
    row.bar.style.width = (shown[t] * 100).toFixed(1) + '%';
    row.gain.textContent = '×' + r.gain.toFixed(2);
  });
  const used = new Set(TARGETS.map((t) => router.route[t].src));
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

// ---- keys (same as shader.py, plus H and F) ----------------------------------------------
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = TARGETS[sel];
  const k = e.key;
  if (k >= '1' && k <= '6') sel = Number(k) - 1;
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
const t0 = performance.now();
let panelTick = 0;
renderer.setAnimationLoop(() => {
  const shown = router.step();
  uniforms.uBright.value = shown.BRIGHT;
  uniforms.uSize.value = shown.SIZE;
  uniforms.uHue.value = shown.HUE;
  uniforms.uRing.value = shown.RING;
  uniforms.uWarp.value = shown.WARP;
  uniforms.uFlash.value = shown.FLASH;
  uniforms.uBar.value = router.vals.get(SONG + 'bar') ?? 0;
  uniforms.uBeatsPerBar.value = Math.max(1, router.vals.get(SONG + 'beatsperbar') ?? 4);
  uniforms.uTime.value = (performance.now() - t0) / 1000;
  uniforms.uStale.value = router.stale ? 1 : 0;
  uniforms.uHaveSong.value = router.haveSong ? 1 : 0;
  renderer.render(scene, camera);
  if ((panelTick = (panelTick + 1) % 3) === 0) updatePanel(shown);   // ~20 Hz is plenty for text
});
