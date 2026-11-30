// ReVuzzJS desktop app (Electron). It runs the same bridge as `npm start` (lib/bridge.js) inside
// the app with a Start/Stop button, and opens two windows on the page the bridge serves:
//
//   control window  app/control.html: bridge, output and diagnostics panels. Beside them sits the
//                   page in ?ui=dock mode (project and scene, layers and parameters, presets,
//                   sources) in a view of its own. Not an <iframe>: a frame inside a file:// page
//                   gets partitioned storage, and the two windows share theirs to stay in step.
//   output window   the page with ?follow=1&panel=0: only the picture, for OBS or a second monitor.
//                   It follows what the control window saves (see "the desktop app's two windows"
//                   in public/main.js).
//
//   npm run app

import { app, BrowserWindow, WebContentsView, ipcMain, screen, shell, Menu, clipboard } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBridge } from '../lib/bridge.js';
import { cleanConfig, outputUrl, controlUrl } from './config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const configFile = path.join(app.getPath('userData'), 'config.json');

let config = cleanConfig(null);
try { config = cleanConfig(JSON.parse(fs.readFileSync(configFile, 'utf8'))); } catch {}
function saveConfig() {
  try {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
  } catch (e) { log(`could not save settings: ${e.message}`); }
}

// Graphics backend, for machines where a heavy project stalls the GPU process under Direct3D.
// Has to be set before the app is ready, so a change applies from the next launch.
if (config.angle !== 'default') app.commandLine.appendSwitch('use-angle', config.angle);
// The output window keeps drawing while it is covered or on another monitor.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

let control = null, panels = null, output = null, bridge = null;
let panelsRect = null;
let lastError = '', lastStats = null, quitting = false;
const logLines = [];

function log(line) {
  const stamped = `${new Date().toLocaleTimeString('en-GB')}  ${line}`;
  logLines.push(stamped);
  if (logLines.length > 400) logLines.splice(0, logLines.length - 400);
  control?.webContents.send('log', stamped);
}

function lanUrls() {
  const urls = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) urls.push(`http://${a.address}:${config.httpPort}/`);
  return urls;
}

function state() {
  return {
    running: !!bridge?.running, error: lastError, config, stats: lastStats,
    pageUrl: `http://localhost:${config.httpPort}/`, lanUrls: lanUrls(),
    output: { open: !!output, fullscreen: !!output?.isFullScreen() },
    displays: screen.getAllDisplays().map((d, i) => ({
      id: d.id, label: `${i + 1}: ${d.label || 'display'} ${d.size.width}×${d.size.height}` +
        (d.id === screen.getPrimaryDisplay().id ? ' (main)' : ''),
    })),
    version: app.getVersion(), angleNow: app.commandLine.getSwitchValue('use-angle') || 'default',
  };
}
const push = () => control?.webContents.send('state', state());

// ---- bridge ---------------------------------------------------------------------------------
async function startBridge() {
  if (bridge?.running) return;
  lastError = ''; lastStats = null;
  bridge = createBridge({
    oscHost: config.oscHost, oscPort: config.oscPort, httpPort: config.httpPort, statsEvery: 1000,
    // The installed app carries three.js beside app.asar (see "extraResources" in package.json):
    // electron-builder leaves any node_modules folder called "examples" out, addons included.
    threeDir: app.isPackaged ? path.join(process.resourcesPath, 'three') : undefined,
  });
  bridge.on('log', log);
  bridge.on('stats', (s) => { lastStats = s; control?.webContents.send('stats', s); });
  bridge.on('state', () => { if (!quitting) push(); });
  try {
    await bridge.start();
    if (output) output.loadURL(outputUrl(config));       // the port may have changed
    showPanels();
  } catch (e) {
    lastError = e.message;
    log(`could not start: ${e.message}`);
  }
  push();
}
async function stopBridge() {
  await bridge?.stop();
  lastStats = null;
  showPanels();
  push();
}

// ---- windows --------------------------------------------------------------------------------
// Links go to the real browser; neither window may wander off to another site.
function lockDown(contents, allow) {
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (e, url) => { if (!allow(url)) e.preventDefault(); });
}
const isPage = (url) => { try { const u = new URL(url); return u.hostname === 'localhost' && u.port === String(config.httpPort); } catch { return false; } };

function openControl() {
  control = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1000, minHeight: 600, backgroundColor: '#0b0d12',
    title: 'ReVuzzJS', show: false,
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  lockDown(control.webContents, () => false);
  control.loadFile(path.join(here, 'control.html'));
  control.once('ready-to-show', () => control.show());
  control.on('closed', () => { control = null; panels = null; app.quit(); });
}

// The page beside the control window's own panels: shown while the bridge runs, laid over the
// spot control.html reports for it.
function showPanels({ reload = false } = {}) {
  if (!control) return;
  if (!bridge?.running) { panels?.setVisible(false); return; }
  if (!panels) {
    panels = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    panels.setBackgroundColor('#0b0d12');
    lockDown(panels.webContents, isPage);
    panels.webContents.on('render-process-gone', (e, d) => log(`panels: renderer ${d.reason}`));
    control.contentView.addChildView(panels);
  }
  const url = panels.webContents.getURL();
  if (reload || !url.startsWith(controlUrl(config))) panels.webContents.loadURL(controlUrl(config));
  placePanels();
  panels.setVisible(true);
}
function placePanels() {
  if (!panels || !panelsRect || !control) return;
  const z = control.webContents.getZoomFactor();
  panels.setBounds({ x: Math.round(panelsRect.x * z), y: Math.round(panelsRect.y * z),
                     width: Math.round(panelsRect.width * z), height: Math.round(panelsRect.height * z) });
}

function openOutput() {
  if (output) { output.focus(); return; }
  if (!bridge?.running) return;
  const o = config.output;
  const display = screen.getAllDisplays().find((d) => d.id === o.display) ?? screen.getPrimaryDisplay();
  const [w, h] = o.size.split('x').map(Number);
  const area = display.workArea;
  output = new BrowserWindow({
    title: 'ReVuzzJS Output', useContentSize: true, width: w, height: h,
    x: Math.round(area.x + Math.max(0, (area.width - w) / 2)), y: Math.round(area.y + Math.max(0, (area.height - h) / 2)),
    backgroundColor: '#000000', autoHideMenuBar: true, fullscreen: o.fullscreen, alwaysOnTop: o.onTop,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  output.setMenuBarVisibility(false);
  lockDown(output.webContents, isPage);
  // Keep the title OBS matches on, whatever the page calls itself.
  output.on('page-title-updated', (e) => e.preventDefault());
  output.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { output.setFullScreen(!output.isFullScreen()); e.preventDefault(); }
    else if (input.key === 'Escape' && output.isFullScreen()) { output.setFullScreen(false); e.preventDefault(); }
  });
  output.webContents.on('render-process-gone', (e, d) => log(`output window: renderer ${d.reason}`));
  for (const ev of ['enter-full-screen', 'leave-full-screen']) output.on(ev, push);
  output.on('closed', () => { output = null; if (!quitting) push(); });
  output.loadURL(outputUrl(config));
  push();
}

app.on('child-process-gone', (e, d) => { if (d.type === 'GPU') log(`GPU process ${d.reason}. If this keeps happening, try another graphics backend under Diagnostics.`); });

// ---- control window requests ----------------------------------------------------------------
const handlers = {
  'get-state': () => ({ ...state(), log: logLines }),
  'bridge-start': async () => { await startBridge(); },
  'bridge-stop': async () => { await stopBridge(); },
  'set-config': (patch) => {
    const before = config;
    config = cleanConfig({ ...config, ...patch, output: { ...config.output, ...(patch?.output ?? {}) } });
    saveConfig();
    if (output) {
      if (before.output.onTop !== config.output.onTop) output.setAlwaysOnTop(config.output.onTop);
      if (before.output.res !== config.output.res && bridge?.running) output.loadURL(outputUrl(config));
      if (before.output.size !== config.output.size && !output.isFullScreen()) {
        const [w, h] = config.output.size.split('x').map(Number);
        output.setContentSize(w, h);
      }
      if (before.output.display !== config.output.display) {
        const d = screen.getAllDisplays().find((x) => x.id === config.output.display);
        if (d) {
          const full = output.isFullScreen();
          if (full) output.setFullScreen(false);
          const [w, h] = output.getContentSize();
          output.setPosition(Math.round(d.workArea.x + Math.max(0, (d.workArea.width - w) / 2)),
                             Math.round(d.workArea.y + Math.max(0, (d.workArea.height - h) / 2)));
          if (full) setTimeout(() => output?.setFullScreen(true), 200);
        }
      }
    }
    push();
  },
  'output-open': () => openOutput(),
  'output-close': () => output?.close(),
  'output-fullscreen': (on) => {
    config = cleanConfig({ ...config, output: { ...config.output, fullscreen: !!on } });
    saveConfig();
    output?.setFullScreen(!!on);
    push();
  },
  'open-browser': (url) => { if (isPage(url) || lanUrls().includes(url)) shell.openExternal(url); },
  'copy': (text) => clipboard.writeText(String(text).slice(0, 2000)),
  'layout': (r) => {
    if (!r || ![r.x, r.y, r.width, r.height].every(Number.isFinite)) return;
    panelsRect = { x: r.x, y: r.y, width: Math.max(0, r.width), height: Math.max(0, r.height) };
    placePanels();
  },
  'reload-panels': () => showPanels({ reload: true }),
  'devtools': () => (panels ?? control)?.webContents.openDevTools({ mode: 'detach' }),
  'relaunch': () => { app.relaunch(); app.quit(); },
};
for (const [name, fn] of Object.entries(handlers)) {
  ipcMain.handle(name, (e, arg) => {
    if (e.sender !== control?.webContents) return undefined;        // only the control window's own page
    return fn(arg);
  });
}

// ---- app ------------------------------------------------------------------------------------
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (control) { if (control.isMinimized()) control.restore(); control.focus(); } });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'File', submenu: [{ role: 'quit' }] },
      { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    ]));
    openControl();
    for (const ev of ['display-added', 'display-removed']) screen.on(ev, push);
    log(`ReVuzzJS ${app.getVersion()} · Electron ${process.versions.electron} · settings in ${configFile}`);
    if (config.autostart) await startBridge();
    if (config.output.autoOpen && bridge?.running) openOutput();
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { bridge?.stop(); });
}
