// The control window's own panels (bridge, output window, diagnostics). The rest of the window is
// the page the bridge serves, in ?ui=dock mode, which the main process lays over <main>.
const api = window.revuzzApp;
const $ = (id) => document.getElementById(id);
let st = null, busy = false;

const set = (patch) => api.request('set-config', patch);

function render() {
  if (!st) return;
  const c = st.config, on = st.running;
  $('dot').className = 'dot ' + (on ? (st.stats?.packets ? 'ok' : 'warn') : st.error ? 'bad' : '');
  $('bridgeState').textContent = busy ? 'working…' : on ? 'running' : 'stopped';
  $('toggle').textContent = on ? 'Stop' : 'Start';
  $('toggle').classList.toggle('stop', on);
  $('toggle').disabled = $('startBig').disabled = busy;
  $('bridgeError').hidden = !st.error;
  $('bridgeError').textContent = st.error;
  for (const id of ['oscPort', 'httpPort']) {
    $(id).disabled = on;
    if (document.activeElement !== $(id)) $(id).value = c[id];
  }
  $('autostart').checked = c.autostart;
  renderStats();

  const p = st.project;
  $('projName').textContent = (p.name ?? 'demo project') + (p.dirty ? ' *' : '');
  $('projName').title = [p.path ?? (p.name ? 'Imported in the panel. Save as… puts it in a file.' : 'Built in. Open a .revuzz project to play your own.'),
    p.dirty ? 'The routing has changes that are not saved.' : ''].filter(Boolean).join('\n');
  $('projSave').disabled = $('projSaveAs').disabled = !p.name;
  $('projReload').disabled = !p.path;

  const urls = on ? [st.pageUrl, ...st.lanUrls] : [];
  $('urls').replaceChildren(...urls.map((u, i) => {
    const li = document.createElement('li');
    const span = Object.assign(document.createElement('span'), { textContent: u, title: i ? 'For other devices on your network' : 'On this computer' });
    const open = Object.assign(document.createElement('button'), { textContent: 'open', onclick: () => api.request('open-browser', u) });
    const copy = Object.assign(document.createElement('button'), { textContent: 'copy', onclick: () => api.request('copy', u) });
    li.append(span, open, copy);
    return li;
  }));
  if (!on) $('urls').replaceChildren(Object.assign(document.createElement('li'), { className: 'hint', textContent: 'Start the bridge to serve the page.' }));

  const o = c.output;
  $('outState').textContent = st.output.open ? (st.output.fullscreen ? 'open, fullscreen' : 'open') : 'closed';
  $('outToggle').textContent = st.output.open ? 'Close' : 'Open';
  $('outToggle').classList.toggle('stop', st.output.open);
  $('outToggle').disabled = !on && !st.output.open;
  $('display').replaceChildren(...st.displays.map((d) => new Option(d.label, d.id)));
  $('display').value = st.displays.some((d) => d.id === o.display) ? o.display : st.displays[0]?.id;
  $('size').value = o.size; $('res').value = o.res; $('geo').value = o.geo; $('fps').value = o.fps;
  $('previewMode').value = c.preview; $('auto').checked = o.auto;
  $('fullscreen').checked = st.output.open ? st.output.fullscreen : o.fullscreen;
  $('onTop').checked = o.onTop; $('autoOpen').checked = o.autoOpen; $('own').checked = o.own;

  $('hdri').value = c.hdri.viewers; $('hdriApp').checked = c.hdri.app; $('hdriApp').disabled = !c.hdri.viewers;
  renderLink();
  renderGuide();

  $('angle').value = c.angle;
  $('angleNote').hidden = c.angle === st.angleNow;
  $('version').textContent = `ReVuzzJS ${st.version}`;

  // While the bridge runs the main process lays the page over <main>; the start card is underneath.
  $('stopped').hidden = on;
  $('stoppedText').textContent = st.error || 'The bridge is stopped. Start it to receive OSC from ReBuzz and load the panels.';
  $('stoppedText').className = st.error ? 'bad' : '';
}

function renderStats() {
  const s = st?.running ? st.stats : null;
  $('rate').textContent = s ? `${Math.round(s.packets / s.seconds)} pkt/s · ${(s.bytes / s.seconds / 1024).toFixed(1)} KB/s` : st?.running ? 'waiting for OSC' : '–';
  const testPorts = new Set((st?.signal?.ports ?? []).map((p) => `127.0.0.1:${p}`));
  $('senders').textContent = s?.senders.length ? s.senders.map((a) => (testPorts.has(a) ? 'test signal' : a)).filter((a, i, all) => all.indexOf(a) === i).join(', ') : st?.running ? 'none yet' : '–';
  $('viewers').textContent = s ? String(s.browsers) : '–';
  $('watching').textContent = s ? `${s.watchers} watching · ${s.audio ? `sound ${(s.audioBytes / s.seconds * 8 / 1000).toFixed(0)} kb/s` : 'no sound sent'}` : '–';
  $('senderOpen').disabled = !st?.running;
  renderLink();
  renderGuide();
  if (st?.running) $('dot').className = 'dot ' + (s?.packets ? 'ok' : 'warn');
}

// Getting started (guide.js): what is in place and what to do next. Rows are made once and then
// only changed, so a button isn't swapped out from under the pointer when the numbers move.
const guideRows = new Map();
const guideDo = (request) => (request === 'bridge-toggle' ? toggleBridge() : api.request(request));
function renderGuide() {
  if (!st) return;
  $('guide').hidden = !st.config.guide;
  if (!st.config.guide) return;
  const steps = guideSteps(st), next = steps.find((x) => !x.done)?.key;
  for (const step of steps) {
    let row = guideRows.get(step.key);
    if (!row) {
      const li = document.createElement('li');
      const body = document.createElement('div');
      row = { li, title: Object.assign(document.createElement('div'), { className: 'title' }),
        hint: Object.assign(document.createElement('div'), { className: 'hint' }), button: document.createElement('button'), request: '' };
      row.button.onclick = () => guideDo(row.request);
      body.append(row.title, row.hint, row.button);
      li.append(Object.assign(document.createElement('span'), { className: 'tick' }), body);
      $('steps').append(li);
      guideRows.set(step.key, row);
    }
    row.li.className = step.done ? 'done' : step.key === next ? 'next' : '';
    if (row.title.textContent !== step.title) row.title.textContent = step.title;
    if (row.hint.textContent !== step.hint) row.hint.textContent = step.hint;
    row.hint.hidden = step.done && !step.action;              // a step that is in place needs no more than its tick
    row.li.title = step.done ? step.hint : '';
    row.button.hidden = !step.action;
    if (step.action) {
      if (row.button.textContent !== step.action.label) row.button.textContent = step.action.label;
      row.button.disabled = !!step.action.disabled || busy;
      row.button.className = step.key === next ? 'primary' : '';
      row.request = step.action.request;
    }
  }
  $('guideHide').textContent = next ? 'hide' : 'all set · hide';
}
$('guideHide').onclick = () => set({ guide: false });

// The link to a server for viewers over the internet.
let linkOpen = false, linkError = '';
function renderLink() {
  const l = st?.link;
  if (!l) return;
  const s = st.running ? st.stats : null, c = st.config;
  const on = !!l.address, installed = l.service === 'running' || l.service === 'stopped';
  $('linkDot').className = 'dot ' + (on ? 'ok' : installed ? 'warn' : '');
  $('linkState').textContent = l.busy ? 'working…' : on ? `on · ${l.address}`
    : l.service === 'running' ? 'starting…' : l.service === 'stopped' ? 'switched off' : 'not set up';
  $('linkNote').textContent = on
    ? (s?.relays ? `The server is passing the stream on: ${s.watchers} watching.`
      : st.running ? 'Up. The server connects when someone opens the watch page.' : 'Up. Start the bridge to go live.')
    : l.service === 'stopped' ? 'The tunnel is installed but not running: Activate "revuzz" in the WireGuard window, or set it up again.'
    : l.canSetup ? 'For viewers over the internet through a server you run (deploy/watch). Set up once; it then stays on.'
    : 'For viewers over the internet through a server you run. The app sets this up on Windows; elsewhere see deploy/watch.';
  const stale = on && c.link.port && c.link.port !== c.httpPort;
  $('linkWarn').hidden = !stale;
  $('linkWarn').textContent = stale ? `The server is let in on port ${c.link.port}, but the page is on ${c.httpPort} now. Set up again to move it.` : '';
  $('linkSetup').hidden = !l.canSetup || linkOpen;
  $('linkSetup').textContent = installed || on ? 'Set up again…' : 'Set up…';
  $('linkSetup').disabled = l.busy;
  $('linkForm').hidden = !linkOpen;
  $('linkGet').hidden = l.wireguard;
  $('linkInstall').disabled = l.busy || !l.wireguard;
  $('linkInstall').textContent = l.busy ? 'working…' : 'Install';
  const error = linkError || (linkOpen && !l.wireguard ? 'WireGuard for Windows is not installed yet. Get it, install it, and come back here: no need to add anything in its window.' : '');
  $('linkError').hidden = !error;
  $('linkError').textContent = error;
  $('linkMore').hidden = !l.canSetup || linkOpen || !(installed || on);
  $('linkRemove').disabled = l.busy;
}
$('linkSetup').onclick = () => { linkOpen = true; linkError = ''; renderLink(); $('linkText').focus(); };
$('linkCancel').onclick = () => { linkOpen = false; linkError = ''; $('linkText').value = ''; renderLink(); };
$('linkGet').onclick = () => api.request('link-get-wireguard');
$('linkInstall').onclick = async () => {
  linkError = ''; renderLink();
  const r = await api.request('link-setup', $('linkText').value);
  if (r?.ok) { linkOpen = false; $('linkText').value = ''; } else linkError = r?.error || 'It did not work.';
  renderLink();
};
$('linkRemove').onclick = async () => {
  const r = await api.request('link-remove');
  linkError = '';
  if (r && !r.ok && r.error) { linkOpen = true; linkError = r.error; }
  renderLink();
};

async function toggleBridge() {
  if (busy) return;
  busy = true; render();
  try {
    if (st.running) await api.request('bridge-stop');
    else {
      await set({ oscPort: Number($('oscPort').value), httpPort: Number($('httpPort').value) });
      await api.request('bridge-start');
    }
  } finally { busy = false; render(); }
}
$('toggle').onclick = $('startBig').onclick = toggleBridge;
for (const id of ['oscPort', 'httpPort']) {
  $(id).onchange = () => set({ [id]: Number($(id).value) });
  $(id).onkeydown = (e) => { if (e.key === 'Enter') { $(id).blur(); if (!st.running) toggleBridge(); } };
}
$('autostart').onchange = (e) => set({ autostart: e.target.checked });

for (const [id, req] of [['projOpen', 'project-open'], ['projSave', 'project-save'], ['projSaveAs', 'project-save-as'], ['projReload', 'project-reload']]) {
  $(id).onclick = () => api.request(req);
}

$('senderOpen').onclick = () => api.request('sender-open');
$('outToggle').onclick = () => api.request(st.output.open ? 'output-close' : 'output-open');
$('display').onchange = (e) => set({ output: { display: Number(e.target.value) } });
$('size').onchange = (e) => set({ output: { size: e.target.value } });
$('res').onchange = (e) => set({ output: { res: e.target.value } });
$('geo').onchange = (e) => set({ output: { geo: e.target.value } });
$('fps').onchange = (e) => set({ output: { fps: e.target.value } });
$('auto').onchange = (e) => set({ output: { auto: e.target.checked } });
$('previewMode').onchange = (e) => set({ preview: e.target.value });
$('fullscreen').onchange = (e) => api.request('output-fullscreen', e.target.checked);
$('onTop').onchange = (e) => set({ output: { onTop: e.target.checked } });
$('autoOpen').onchange = (e) => set({ output: { autoOpen: e.target.checked } });
$('own').onchange = (e) => set({ output: { own: e.target.checked } });

$('hdri').onchange = (e) => set({ hdri: { ...st.config.hdri, viewers: e.target.value } });
$('hdriApp').onchange = (e) => set({ hdri: { ...st.config.hdri, app: e.target.checked } });

$('angle').onchange = (e) => set({ angle: e.target.value });
$('relaunch').onclick = () => api.request('relaunch');
$('reloadPanels').onclick = () => api.request('reload-panels');
$('devtools').onclick = () => api.request('devtools');
$('copyLog').onclick = () => api.request('copy', $('log').textContent);

function addLog(lines) {
  const $log = $('log'), stick = $log.scrollTop + $log.clientHeight >= $log.scrollHeight - 4;
  $log.textContent += lines.map((l) => l + '\n').join('');
  if ($log.textContent.length > 60000) $log.textContent = $log.textContent.slice(-40000);
  if (stick) $log.scrollTop = $log.scrollHeight;
}

api.on('state', (s) => { st = { ...s, stats: s.stats ?? null }; render(); });
api.on('stats', (s) => { if (st) { st.stats = s; renderStats(); } });
// Lines logged before the first answer are in that answer's backlog.
let started = false;
api.on('log', (line) => { if (started) addLog([line]); });
api.request('get-state').then((s) => { st = s; addLog(s.log); started = true; render(); });

// Tell the main process where the page goes.
const $main = document.querySelector('main');
const layout = () => { const r = $main.getBoundingClientRect(); api.request('layout', { x: r.x, y: r.y, width: r.width, height: r.height }); };
new ResizeObserver(layout).observe($main);
addEventListener('resize', layout);
layout();
