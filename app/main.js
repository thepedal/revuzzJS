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
//
// File menu: Open, Save and Save As work on .revuzz project files on disk (see "project files"
// below and app/project.js).
//
//   npm run app                        npm run app -- C:\songs\sprawl.revuzz

import { app, BrowserWindow, WebContentsView, ipcMain, screen, shell, Menu, clipboard, dialog, session, desktopCapturer, contentTracing } from 'electron';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBridge } from '../lib/bridge.js';
import { buildId } from '../lib/build.js';
import { startOutput } from './outputhost.js';
import { createTestSignal } from '../lib/testsignal.js';
import { cleanConfig, outputUrl, controlUrl } from './config.js';
import * as proj from './project.js';
import { createLive } from './live.js';
import { createHdriCache } from './hdri.js';
import * as link from './link.js';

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
// Windows otherwise counts a window that another one covers as hidden, and its frames stop coming
// at the display's rate: the output window is usually behind the control window, or captured by OBS.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

// The commit a checkout is running, for the version line: read once, it is the code that was loaded.
const BUILD = buildId(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
let control = null, panels = null, output = null, sender = null, bridge = null;
let panelsRect = null;
let lastError = '', lastStats = null, quitting = false;
let outputAsked = false;                                      // the output window was asked to close, by the app
let ownFailed = false;                                        // the output window's own process would not start: not tried again this run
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
    output: { open: !!output, fullscreen: !!output?.isFullScreen(), own: !!output?.own },
    sender: { open: !!sender },
    signal: { on: !!signal?.running, ports: signal?.ports ?? [] },
    displays: screen.getAllDisplays().map((d, i) => ({
      id: d.id, label: `${i + 1}: ${d.label || 'display'} ${d.size.width}×${d.size.height}` +
        (d.id === screen.getPrimaryDisplay().id ? ' (main)' : ''),
    })),
    project: { name: project.name, path: project.path, dirty: project.dirty },
    link: linkState,
    version: app.getVersion() + (BUILD ? ` (${BUILD})` : ''), angleNow: app.commandLine.getSwitchValue('use-angle') || 'default',
  };
}
const push = () => control?.webContents.send('state', state());

// ---- bridge ---------------------------------------------------------------------------------
async function startBridge() {
  if (bridge?.running) return;
  lastError = ''; lastStats = null;
  bridge = createBridge({
    oscHost: config.oscHost, oscPort: config.oscPort, httpPort: config.httpPort, statsEvery: 1000,
    extra: serveProject,
    hello: () => live.message(),                         // a browser that connects is told what is on screen
    // The installed app carries three.js beside app.asar (see "extraResources" in package.json):
    // electron-builder leaves any node_modules folder called "examples" out, addons included.
    threeDir: app.isPackaged ? path.join(process.resourcesPath, 'three') : undefined,
  });
  bridge.on('log', log);
  bridge.on('stats', (s) => { lastStats = s; control?.webContents.send('stats', s); });
  bridge.on('state', () => { if (!quitting) push(); });
  try {
    await bridge.start();
    if (output) output.loadURL(outputUrl(config, output.own));       // the port may have changed
    if (sender) sender.loadURL(bridge.sendUrl);          // and each start has a new sender key
    showPanels();
  } catch (e) {
    lastError = e.message;
    log(`could not start: ${e.message}`);
  }
  push();
}
async function stopBridge() {
  stopSignal();
  await bridge?.stop();
  lastStats = null;
  showPanels();
  push();
}

// ---- the test signal (lib/testsignal.js) --------------------------------------------------------
// A stand-in for ReBuzz, sent to the bridge's own OSC port: something to look at and route before
// ReBuzz is set up. It stops with the bridge and never starts by itself.
let signal = null;
function stopSignal() {
  if (!signal?.running) return;
  signal.stop(); signal = null;
  log('test signal: stopped');
}
async function toggleSignal() {
  if (signal?.running) stopSignal();
  else if (bridge?.running) {
    signal = createTestSignal({ host: '127.0.0.1', port: config.oscPort });
    try { await signal.start(); log(`test signal: playing to udp://127.0.0.1:${config.oscPort} (128 bpm, one tap, two params)`); }
    catch (e) { signal = null; log(`test signal: could not start: ${e.message}`); }
  }
  push();
}

// ---- the link to a server for viewers over the internet (app/link.js) -------------------------
const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
let linkState = {
  canSetup: process.platform === 'win32',
  address: '',            // this computer's address on the link, '' while it is off
  service: 'unknown',     // WireGuard's tunnel service: running, stopped, none, unknown
  wireguard: false,       // is WireGuard for Windows installed
  busy: false,
};
const run = (file, args) => new Promise((resolve) => {
  execFile(file, args, { windowsHide: true, timeout: 120000 }, (err, stdout) => resolve({ code: err ? (err.code ?? 1) : 0, stdout: String(stdout ?? '') }));
});
async function checkLink() {
  const next = { ...linkState, address: link.linkAddress(os.networkInterfaces()) };
  if (process.platform === 'win32') {
    next.wireguard = fs.existsSync(path.join(programFiles, 'WireGuard', 'wireguard.exe'));
    const sc = await run('sc.exe', ['query', link.SERVICE_NAME]);
    next.service = link.serviceState(sc.code, sc.stdout);
  }
  next.busy = linkState.busy;
  const changed = JSON.stringify(next) !== JSON.stringify(linkState);
  linkState = next;
  if (changed) push();
}
// Run one of link.js's scripts as administrator and read how it went.
async function elevated(script, token) {
  linkState = { ...linkState, busy: true }; push();
  try {
    await run('powershell.exe', link.elevatedArgs(script));
    let text = '';
    try { text = fs.readFileSync(path.join(programFiles, link.DATA_DIR, link.RESULT_FILE), 'utf8'); } catch {}
    const r = link.readResult(text, token);
    // No word from this run at all: the administrator prompt was answered No, or never shown.
    if (!r.ok && !text.includes(token)) r.error = 'Nothing was changed: Windows did not get a Yes at its administrator prompt.';
    return r;
  } finally {
    linkState = { ...linkState, busy: false };
    await checkLink();
    push();
  }
}
async function setupLink(text) {
  if (process.platform !== 'win32') return { ok: false, error: 'The app sets the link up on Windows only.' };
  if (linkState.busy) return { ok: false, error: 'Already working on it.' };
  const parsed = link.parseLinkConfig(text);
  if (!parsed.ok) return parsed;
  if (!linkState.wireguard) return { ok: false, error: 'WireGuard for Windows is not installed yet.' };
  const token = crypto.randomBytes(8).toString('hex');
  const r = await elevated(link.setupScript({ conf: parsed.conf, serverAddress: parsed.serverAddress, httpPort: config.httpPort, token }), token);
  if (r.ok) {
    config = cleanConfig({ ...config, link: { port: config.httpPort, server: parsed.serverAddress } });
    saveConfig();
    log(`server link: set up, to ${parsed.endpoint}; the server (${parsed.serverAddress}) may reach port ${config.httpPort}`);
    push();
  } else log(`server link: not set up: ${r.error}`);
  return r;
}
async function removeLink() {
  if (process.platform !== 'win32' || linkState.busy) return { ok: false, error: '' };
  const { response } = await dialog.showMessageBox(control, {
    type: 'question', buttons: ['Remove the link', 'Cancel'], defaultId: 1, cancelId: 1,
    message: 'Remove the link to the server?',
    detail: 'Viewers over the internet will see "Not live right now" until a link is set up again. The server is not changed.',
  });
  if (response !== 0) return { ok: false, error: '' };
  const token = crypto.randomBytes(8).toString('hex');
  const r = await elevated(link.removeScript({ token }), token);
  if (r.ok) {
    config = cleanConfig({ ...config, link: { port: 0, server: '' } });
    saveConfig();
    log('server link: removed');
    push();
  } else log(`server link: not removed: ${r.error}`);
  return r;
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
    width: 1440, height: 990, minWidth: 1000, minHeight: 600, backgroundColor: '#0b0d12',
    title: 'ReVuzzJS', show: false,
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  lockDown(control.webContents, () => false);
  control.loadFile(path.join(here, 'control.html'));
  control.once('ready-to-show', () => control.show());
  control.on('page-title-updated', (e) => e.preventDefault());      // the title names the project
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
  if (reload || url.split('#')[0] !== controlUrl(config)) panels.webContents.loadURL(controlUrl(config));
  placePanels();
  panels.setVisible(true);
}
function placePanels() {
  if (!panels || !panelsRect || !control) return;
  const z = control.webContents.getZoomFactor();
  panels.setBounds({ x: Math.round(panelsRect.x * z), y: Math.round(panelsRect.y * z),
                     width: Math.round(panelsRect.width * z), height: Math.round(panelsRect.height * z) });
}

// Graphics switches this copy was started with go to the output window's copy too, so a machine
// that needs one to draw at all needs it once. --output-debugging-port=N opens the output window's
// own copy to a debugger, as --remote-debugging-port does for this one.
const PASS_ON = ['use-gl', 'enable-unsafe-swiftshader', 'ignore-gpu-blocklist', 'disable-gpu', 'disable-gpu-compositing', 'no-sandbox'];
function passedOn() {
  const list = PASS_ON.filter((n) => app.commandLine.hasSwitch(n)).map((n) => [n, app.commandLine.getSwitchValue(n)]);
  if (config.angle === 'default' && app.commandLine.hasSwitch('use-angle')) list.push(['use-angle', app.commandLine.getSwitchValue('use-angle')]);
  const port = app.commandLine.getSwitchValue('output-debugging-port');
  if (/^\d{2,5}$/.test(port)) list.push(['remote-debugging-port', port]);
  return list;
}

function openOutput() {
  if (output) { output.focus(); return; }
  if (!bridge?.running) return;
  const o = config.output;
  const display = screen.getAllDisplays().find((d) => d.id === o.display) ?? screen.getPrimaryDisplay();
  const [w, h] = o.size.split('x').map(Number);
  const area = display.workArea;
  const x = Math.round(area.x + Math.max(0, (area.width - w) / 2)), y = Math.round(area.y + Math.max(0, (area.height - h) / 2));
  // In a process of its own, so the control window's frames cannot hold its frames up
  // (app/outputhost.js). If that process will not start, the window opens in this one as before.
  if (o.own && !ownFailed) {
    const mine = startOutput({
      exe: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()],
      job: { url: outputUrl(config, true), port: config.httpPort, title: 'ReVuzzJS Output', x, y, w, h, fullscreen: o.fullscreen, onTop: o.onTop,
             angle: config.angle, userData: path.join(app.getPath('userData'), 'output-window'), switches: passedOn() },
      log, onReady: () => { upAt = Date.now(); push(); }, onChange: () => { if (!quitting) push(); },
      onClosed: (wasReady) => {
        if (output !== mine) return;
        output = null;
        if (quitting) return;
        // Never came up, or went again within seconds without being asked to: not tried again this run.
        const brief = wasReady && !outputAsked && Date.now() - upAt < 5000;
        if (!wasReady || brief) {
          ownFailed = true;
          log(`output window: its own process ${brief ? 'closed again at once' : 'did not start'}, so it opens inside the app`);
          openOutput();
        } else push();
      },
    });
    let upAt = 0;
    outputAsked = false;
    output = mine;
    push();
    return;
  }
  output = new BrowserWindow({
    title: 'ReVuzzJS Output', useContentSize: true, width: w, height: h, x, y,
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

// The sound sender (public/send.html): a small window that captures this computer's sound and gives
// it to the bridge for /watch viewers. It has to stay open while sending, minimised or not.
const isSendPage = (url) => { try { return isPage(url) && new URL(url).pathname === '/send.html'; } catch { return false; } };
function openSender() {
  if (sender) { sender.show(); sender.focus(); return; }
  if (!bridge?.running) return;
  sender = new BrowserWindow({
    title: 'ReVuzzJS Sound Sender', width: 460, height: 380, backgroundColor: '#0b0d12', autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  sender.setMenuBarVisibility(false);
  lockDown(sender.webContents, isSendPage);
  sender.on('closed', () => { sender = null; if (!quitting) push(); });
  sender.loadURL(bridge.sendUrl);
  push();
}
// "This computer's sound" on the sender page: answered here with the whole system's output
// (Windows loopback), with no picker. Only that page gets it; the screen that has to come with it
// is dropped by the page at once.
function allowSystemSound() {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    if (!isSendPage(request.frame?.url ?? '')) { callback(null); return; }
    desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .then((sources) => callback(process.platform === 'win32' ? { video: sources[0], audio: 'loopback' } : { video: sources[0] }))
      .catch(() => callback(null));
  });
}

// ---- project files ----------------------------------------------------------------------------
// The page keeps the project it plays in its own storage (as the panel's import… always has). The
// File menu reads a .revuzz and the shaders and images it uses from disk, serves that copy from the
// bridge under a one-time address, and has the page take it in. What can be changed here is the
// panel's overrides of the project's params; Save writes those beside the project and leaves the
// .revuzz itself alone (app/project.js).
const FILTERS = [{ name: 'ReVuzz project', extensions: ['revuzz'] }, { name: 'All files', extensions: ['*'] }];
// path: the file it came from (null: the demo, or one imported in the panel). saved: the routing
// that file's companion holds (null: none; undefined: not read yet).
let project = { path: config.project || null, name: null, dirty: false, saved: undefined };
let served = null, projectBusy = false, lastSnap = null;

const builtin = (name) => fs.existsSync(path.join(here, '..', 'public', 'revuzz', 'shaders', name));
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

// The videos the open project uses, by file name. They are too big to copy into the page, so it
// plays them from here (/app/media/<name>) for as long as the project is open. Found again from
// the project file when the app starts with a project already open.
let videos = null;                                           // { of: <project path>, files: { name: path } }
function videoFiles() {
  if (!project.path) return {};
  if (videos?.of !== project.path) {
    let files = {};
    try { files = proj.readProject(project.path, { libraryDirs: config.libraryDirs, builtin }).videos; } catch {}
    videos = { of: project.path, files };
  }
  return videos.files;
}

function serveProject(url, res, req) {
  if (live.serve(url, res)) return true;                     // what browsers that follow the app fetch
  if (url.startsWith('/app/media/')) {
    const name = url.slice('/app/media/'.length), files = videoFiles();
    if (Object.hasOwn(files, name)) proj.sendFile(files[name], req, res); else res.writeHead(404).end('not found');
    return true;
  }
  // The font a text layer asks for (by name, or '' for the first .ttf there is), found on disk.
  if (url.startsWith('/app/font/')) {
    const file = project.path ? proj.findFont(url.slice('/app/font/'.length), path.dirname(project.path), config.libraryDirs) : null;
    fs.readFile(file ?? '', (err, body) => {
      if (err) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, { 'Content-Type': 'font/ttf', 'Cache-Control': 'no-store', 'X-Font-Name': encodeURIComponent(path.basename(file)) }).end(body);
    });
    return true;
  }
  const prefix = served && `/app/${served.token}/`;
  if (!prefix || !url.startsWith(prefix)) return false;
  const rest = url.slice(prefix.length);
  if (rest === 'project.json') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(served.json);
    return true;
  }
  const name = rest.startsWith('media/') ? rest.slice(6) : '';
  if (!Object.hasOwn(served.images, name)) { res.writeHead(404).end('not found'); return true; }
  fs.readFile(served.images[name], (err, body) => {
    if (err) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' }).end(body);
  });
  return true;
}

// ---- browsers that follow the app -------------------------------------------------------------
// A browser on the served page (this computer's or another's) has storage of its own, so it cannot
// see the project the control window holds. `live` keeps a copy for it: the project read from disk
// (or the panel's own import), and the control window's scene and routing, asked for a few times a
// second and sent on when they change. app/live.js serves it; public/live.js is the page's side.
const live = createLive();
let liveFor = null;                                          // what live's project was made from
let shareTurn = 0;
function shareProject(p, key) {
  liveFor = key; shareTurn++;
  if (live.setProject(p)) bridge?.broadcast(live.message());
}

// Big environment maps go to browsers as smaller copies (app/hdri.js), kept beside the settings.
// An .exr is decoded by three.js, which the installed app carries beside app.asar.
const hdri = createHdriCache(path.join(app.getPath('userData'), 'hdri-cache'), { log, exr: async () => {
  const dir = app.isPackaged ? path.join(process.resourcesPath, 'three') : null;
  const at = (rel, bare) => import(dir ? pathToFileURL(path.join(dir, rel)).href : bare);
  const T = await at('build/three.module.js', 'three');
  const { EXRLoader } = await at('examples/jsm/loaders/EXRLoader.js', 'three/addons/loaders/EXRLoader.js');
  const loader = new EXRLoader().setDataType(T.HalfFloatType);
  return { decode: (bytes) => loader.parse(bytes), toFloat: T.DataUtils.fromHalfFloat };
} });
// The images as the app's own windows get them: the files, or the smaller copies if that is ticked.
const appImages = (images) => hdri.all(images, config.hdri.app ? config.hdri.viewers : '');

// Share a project read from disk. Making the copies of a 16K map takes a few seconds the first
// time; browsers keep what they had until then, and the app's own windows don't wait.
async function shareFile(p, file) {
  const key = `file:${file}`, turn = ++shareTurn;
  liveFor = key;
  try {
    const images = await hdri.all(p.images, config.hdri.viewers), full = await appImages(p.images);
    if (turn !== shareTurn) return;                          // another project, or another size, since
    if (live.setProject({ name: p.name, text: p.text, shaders: p.shaders, images, full })) bridge?.broadcast(live.message());
  } catch (e) { log(`browsers cannot be sent ${p.name}: ${e.message}`); }
}
// The HDRI size changed: send browsers the open project again.
function reshare() {
  if (!project.path || projectBusy) return;
  try { shareFile(proj.readProject(project.path, { libraryDirs: config.libraryDirs, builtin }), project.path); } catch {}
}
async function syncLive() {
  if (projectBusy || !bridge?.running) return;
  const text = await callPage('window.revuzzjsApp.live()');
  if (typeof text !== 'string' || projectBusy) return;
  let page;
  try { page = JSON.parse(text); } catch { return; }
  if (!page.project) { if (liveFor !== null) shareProject(null, null); }
  else if (project.path && page.project === path.basename(project.path)) {
    // Open since the last run (File > Open shares it itself): read it from disk again.
    if (liveFor !== `file:${project.path}`) {
      try {
        shareFile(proj.readProject(project.path, { libraryDirs: config.libraryDirs, builtin }), project.path);
      } catch (e) { liveFor = `file:${project.path}`; log(`browsers cannot be sent ${page.project}: ${e.message}`); }
    }
  } else if (liveFor !== `page:${page.boot}`) {
    // Imported in the panel: there is no file, so take the page's copy. Its images stay in the
    // page's storage and are not sent.
    const copy = await callPage('window.revuzzjsApp.projectCopy()');
    if (copy?.text) shareProject({ name: copy.name, text: copy.text, shaders: copy.shaders, images: {} }, `page:${page.boot}`);
  }
  if (live.setPage(page)) bridge?.broadcast(live.message());
}

// Run one of the page's window.revuzzjsApp functions (public/main.js). `wait`: how long to keep
// trying while the page is still loading. Returns undefined if the page isn't there.
async function callPage(expr, wait = 0) {
  const until = Date.now() + wait;
  for (;;) {
    if (panels && bridge?.running) {
      try {
        const r = await panels.webContents.executeJavaScript(`window.revuzzjsApp ? (${expr}) : '~none'`);
        if (r !== '~none') return r;
      } catch {}
    }
    if (Date.now() >= until) return undefined;
    await new Promise((r) => setTimeout(r, 250));
  }
}
const pageState = async () => { const s = await callPage('window.revuzzjsApp.state()'); if (s) lastSnap = s; return s ?? lastSnap; };

function showProject() {
  if (control) control.setTitle(`${project.dirty ? '*' : ''}${project.name ?? 'demo project'} - ReVuzzJS`);
  buildMenu();
  push();
}

// Keep up with the page: which project it holds (the panel can import or drop one itself, and
// then there is no file behind it), and whether its routing has moved away from the saved one.
async function syncProject() {
  if (projectBusy) return;
  const snap = await callPage('window.revuzzjsApp.state()');
  if (!snap || projectBusy) return;
  lastSnap = snap;
  const before = JSON.stringify(project);
  if (project.path && snap.project !== path.basename(project.path)) {
    project.path = null; project.saved = null;
    config = cleanConfig({ ...config, project: '' }); saveConfig();
  }
  if (project.path && project.saved === undefined) {         // open since the last run: read what was saved
    try { project.saved = proj.parseSidecar(fs.readFileSync(proj.sidecarPath(project.path), 'utf8')).routing; }
    catch { project.saved = null; }
  }
  project.name = snap.project;
  project.dirty = !!snap.project && proj.isDirty(project.saved, snap.routing, snap.targets);
  if (JSON.stringify(project) !== before) showProject();
}

function failed(what, e) {
  log(`${what}: ${e.message}`);
  if (control) dialog.showMessageBox(control, { type: 'error', title: 'ReVuzzJS', message: what, detail: e.message });
}

// Before the project on screen is replaced: offer to save routing that isn't in a file yet.
// Returns false if the user backed out.
async function okToLeave() {
  await syncProject();
  if (!project.dirty || !control) return true;
  const { response } = await dialog.showMessageBox(control, {
    type: 'question', title: 'ReVuzzJS', buttons: ['Save', "Don't Save", 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
    message: `Save the routing changes for ${project.name}?`,
    detail: 'The sources, gains and values set by hand in Layers and parameters are replaced when another project opens.',
  });
  if (response === 2) return false;
  return response === 1 || saveProject();
}

// keep: hold on to shaders and images the page already has. routing: start with this routing in
// place of the saved one (a reload from disk keeps what is on screen).
async function openProject(file, { ask = true, keep = false, routing } = {}) {
  if (projectBusy) return false;
  if (ask && !(await okToLeave())) return false;
  projectBusy = true;
  try {
    if (!bridge?.running) {
      await startBridge();
      if (!bridge?.running) throw new Error(`The bridge is not running, and the project plays on the page it serves. ${lastError}`);
    }
    const p = proj.readProject(file, { libraryDirs: config.libraryDirs, builtin });
    served = {
      token: crypto.randomBytes(12).toString('hex'), images: await appImages(p.images),
      json: JSON.stringify({ name: p.name, text: p.text, shaders: p.shaders, images: Object.keys(p.images), routing: routing ?? p.routing }),
    };
    const r = await callPage(`window.revuzzjsApp.open(${JSON.stringify(`/app/${served.token}/`)}, ${JSON.stringify({ keep })})`, 20000);
    if (!r?.ok) throw new Error(r?.error ?? 'The panels did not answer.');
    project = { path: file, name: p.name, dirty: false, saved: p.routing };
    videos = { of: file, files: p.videos };
    shareFile(p, file);
    config = cleanConfig({ ...config, project: file, recent: proj.addRecent(config.recent, file) });
    saveConfig();
    const nVideos = Object.keys(p.videos).length;
    log(`opened ${file}: ${Object.keys(p.shaders).length} shaders, ${Object.keys(p.images).length} images and ${nVideos} video${nVideos === 1 ? '' : 's'} from disk` +
      (routing ? ', keeping the routing on screen' : p.routing ? `, routing from ${path.basename(proj.sidecarPath(file))}` : ''));
    if (p.missing.length) log(`not found beside the project or in the shader and media folders: ${p.missing.join(', ')}`);
    if (p.sidecarError) log(`${path.basename(proj.sidecarPath(file))} was not used: ${p.sidecarError}`);
    // The page reloads with the project now; let it come back before looking at it again.
    await new Promise((res) => setTimeout(res, 400));
    await callPage('1', 20000);
    return true;
  } catch (e) {
    if (e.code === 'ENOENT' && config.recent.some((f) => samePath(f, file))) {
      config = cleanConfig({ ...config, recent: config.recent.filter((f) => !samePath(f, file)) }); saveConfig();
    }
    failed(`Could not open ${path.basename(file)}`, e.code === 'ENOENT' ? new Error(`${file} is not there any more.`) : e);
    return false;
  } finally {
    served = null;
    projectBusy = false;
    showProject();
    syncProject();
  }
}

async function pickProject() {
  if (!control) return false;
  const start = project.path ?? config.recent[0];
  const r = await dialog.showOpenDialog(control, { title: 'Open a ReVuzz project', properties: ['openFile'], filters: FILTERS,
    ...(start ? { defaultPath: path.dirname(start) } : {}) });
  if (r.canceled || !r.filePaths[0]) return false;
  let file = r.filePaths[0];
  // ReVuzz's node layout and this app's routing file sit beside the project; take the project.
  for (const ext of [proj.NODES_EXT, proj.SIDECAR_EXT]) if (file.toLowerCase().endsWith(`.revuzz${ext}`)) file = file.slice(0, -ext.length);
  return openProject(file);
}

// The routing to write: the panel's, plus saved overrides of params the page doesn't have today.
async function routingNow(name) {
  const snap = await pageState();
  if (!snap || snap.project !== name) throw new Error('The panels are not showing this project. Start the bridge and try again.');
  return proj.mergeRouting(project.saved, snap.routing, snap.targets);
}

async function saveProject() {
  if (!project.path) return saveProjectAs();
  try {
    const routing = await routingNow(path.basename(project.path));
    proj.saveSidecar(project.path, routing);
    project.saved = routing; project.dirty = false;
    log(`saved the routing of ${Object.keys(routing.route).length} params to ${proj.sidecarPath(project.path)} (${path.basename(project.path)} itself is not changed)`);
    showProject();
    return true;
  } catch (e) { failed(`Could not save ${path.basename(project.path)}`, e); return false; }
}

async function saveProjectAs() {
  if (!control || projectBusy) return false;
  const snap = await pageState();
  if (!snap?.project) {
    dialog.showMessageBox(control, { type: 'info', title: 'ReVuzzJS', message: 'There is no project to save.', detail: 'The demo project is built in. Open a .revuzz project first.' });
    return false;
  }
  const r = await dialog.showSaveDialog(control, { title: 'Save the project as', filters: FILTERS,
    defaultPath: project.path ?? path.join(app.getPath('documents'), snap.project) });
  if (r.canceled || !r.filePath) return false;
  const dest = /\.revuzz$/i.test(r.filePath) ? r.filePath : `${r.filePath}.revuzz`;
  if (project.path && samePath(dest, project.path)) return saveProject();
  try {
    const routing = await routingNow(snap.project);
    const source = project.path;
    const local = source ? proj.readProject(source, { libraryDirs: config.libraryDirs, builtin }).local : [];
    const text = source ? null : await callPage('window.revuzzjsApp.projectText()');
    const copied = proj.saveProjectAs(dest, { source, text, local });
    proj.saveSidecar(dest, routing);
    log(`saved a copy as ${dest}` + (copied ? `, with ${copied} of its shaders and images` : ''));
    return openProject(dest, { ask: false, keep: true });
  } catch (e) { failed(`Could not save ${path.basename(dest)}`, e); return false; }
}

// Read the project and its files again (after saving it in ReVuzz), keeping the panel's routing.
async function reloadProject() {
  if (!project.path || projectBusy) return false;
  let routing;
  try { routing = await routingNow(path.basename(project.path)); } catch {}
  return openProject(project.path, { ask: false, routing });
}

async function closeProject() {
  if (projectBusy || !(await okToLeave())) return false;
  projectBusy = true;
  try {
    await callPage('window.revuzzjsApp.close()', 5000);
    project = { path: null, name: null, dirty: false, saved: null };
    config = cleanConfig({ ...config, project: '' }); saveConfig();
    await new Promise((res) => setTimeout(res, 400));
    await callPage('1', 20000);
  } finally { projectBusy = false; showProject(); }
  return true;
}

async function addLibraryDir() {
  if (!control) return;
  const r = await dialog.showOpenDialog(control, { title: 'A folder of shaders, images, videos or fonts that projects use', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return;
  config = cleanConfig({ ...config, libraryDirs: [...config.libraryDirs, r.filePaths[0]] }); saveConfig();
  buildMenu();
  if (project.path) reloadProject();
}

const amp = (text) => text.replace(/&/g, '&&');          // a lone & in a menu label underlines the next letter
function buildMenu() {
  const open = !!project.name;
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '&File', submenu: [
      { label: '&Open Project…', accelerator: 'CmdOrCtrl+O', click: () => pickProject() },
      { label: 'Open &Recent', submenu: [
        ...config.recent.map((f) => ({ label: amp(f), click: () => openProject(f) })),
        ...(config.recent.length ? [{ type: 'separator' }] : []),
        { label: 'Clear Recent', enabled: config.recent.length > 0, click: () => { config = cleanConfig({ ...config, recent: [] }); saveConfig(); buildMenu(); } },
      ] },
      { label: 'Reload Project from &Disk', accelerator: 'F5', enabled: !!project.path, click: () => reloadProject() },
      { type: 'separator' },
      { label: '&Save', accelerator: 'CmdOrCtrl+S', enabled: open, click: () => saveProject() },
      { label: 'Save &As…', accelerator: 'CmdOrCtrl+Shift+S', enabled: open, click: () => saveProjectAs() },
      { type: 'separator' },
      { label: '&Close Project', enabled: open, click: () => closeProject() },
      { type: 'separator' },
      { label: 'Shader and &Media Folders', submenu: [
        { label: 'Add Folder…', click: () => addLibraryDir() },
        ...(config.libraryDirs.length ? [{ type: 'separator' }] : []),
        ...config.libraryDirs.map((d) => ({ label: amp(`Remove ${d}`), click: () => {
          config = cleanConfig({ ...config, libraryDirs: config.libraryDirs.filter((x) => x !== d) }); saveConfig(); buildMenu(); } })),
      ] },
      { type: 'separator' },
      { role: 'quit' },
    ] },
    { label: '&View', submenu: [
      { label: '&Getting Started', type: 'checkbox', checked: config.guide, click: (item) => { config = cleanConfig({ ...config, guide: item.checked }); saveConfig(); push(); } },
      { type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' },
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' },
      { type: 'separator' }, { label: 'Record a &Performance Trace (5 seconds)', click: recordTrace }] },
  ]));
}

// View > Record a Performance Trace: five seconds of what the browser inside the app was doing (its
// windows' frames, the graphics process, the display's ticks), saved as a file for whoever is
// looking into missed frames. It holds timings and the app's own page addresses, nothing typed.
let tracing = false;
async function recordTrace() {
  if (tracing) return;
  tracing = true;
  try {
    await contentTracing.startRecording({
      included_categories: ['gpu', 'viz', 'cc', 'benchmark', 'latency', 'latencyInfo', 'toplevel', 'ui', 'blink', 'rail',
        'disabled-by-default-gpu.service', 'disabled-by-default-viz.framesink'],
    });
    log('recording a performance trace for 5 seconds…');
    await new Promise((res) => setTimeout(res, 5000));
    const file = path.join(app.getPath('temp'), `revuzzjs-trace-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    await contentTracing.stopRecording(file);
    log(`performance trace saved: ${file}`);
    shell.showItemInFolder(file);
  } catch (e) { log(`could not record a trace: ${e.message}`); }
  tracing = false;
}

// A project file given to the program: ReVuzzJS.exe C:\songs\sprawl.revuzz
function openFromArgs(argv, cwd = process.cwd()) {
  const arg = proj.projectArg(argv);
  if (arg) openProject(path.resolve(cwd, arg));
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
    if (before.guide !== config.guide) buildMenu();
    if (before.hdri.viewers !== config.hdri.viewers || before.hdri.app !== config.hdri.app) {
      // The app's own windows take the project in again if what they show changed; browsers are told either way.
      if (before.hdri.app !== config.hdri.app || config.hdri.app) reloadProject(); else reshare();
    }
    if (output) {
      if (before.output.onTop !== config.output.onTop) output.setAlwaysOnTop(config.output.onTop);
      if (outputUrl(before) !== outputUrl(config) && bridge?.running) output.loadURL(outputUrl(config, output.own));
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
    if (controlUrl(before) !== controlUrl(config)) showPanels();       // the preview's detail, or the geometry's
    push();
  },
  'output-open': () => openOutput(),
  'sender-open': () => openSender(),
  'output-close': () => { outputAsked = true; output?.close(); },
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
  'project-open': () => { pickProject(); },
  'project-save': () => { saveProject(); },
  'project-save-as': () => { saveProjectAs(); },
  'project-reload': () => { reloadProject(); },
  'project-close': () => { closeProject(); },
  'link-setup': (text) => setupLink(text),
  'link-remove': () => removeLink(),
  'link-get-wireguard': () => { shell.openExternal(link.WIREGUARD_URL); },
  'signal-toggle': () => toggleSignal(),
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
  app.on('second-instance', (e, argv, cwd) => {
    if (control) { if (control.isMinimized()) control.restore(); control.focus(); }
    openFromArgs(argv, cwd);
  });
  app.whenReady().then(async () => {
    allowSystemSound();
    openControl();
    showProject();
    for (const ev of ['display-added', 'display-removed']) screen.on(ev, push);
    log(`ReVuzzJS ${app.getVersion()}${BUILD ? ` (${BUILD})` : ''} · Electron ${process.versions.electron} · settings in ${configFile}`);
    if (config.autostart) await startBridge();
    if (config.output.autoOpen && bridge?.running) openOutput();
    openFromArgs(process.argv);
    setInterval(syncProject, 1500);
    setInterval(syncLive, 300);
    checkLink();
    setInterval(checkLink, 3000);
  });
  app.on('before-quit', () => { quitting = true; output?.kill?.(); });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { signal?.stop(); bridge?.stop(); });
}
