// The output window as a program of its own: see app/outputhost.js for why, and for the lines of
// JSON the two pass over a local pipe. Started by the app with REVUZZJS_OUTPUT set; it shows
// one window with the page's picture and ends when that window closes or the app goes away.

import { app, BrowserWindow, shell } from 'electron';
import { joinApp } from './outputhost.js';

const job = JSON.parse(process.env.REVUZZJS_OUTPUT);
// Commands that come before the window is up wait for it. The app going away, however it went,
// ends this copy too.
let win = null;
const early = [];
const say = joinApp(job, (m) => { if (win) obey(m); else early.push(m); }, () => app.quit());
function obey(m) {
  if (win.isDestroyed()) return;
  if (m.cmd === 'fullscreen') win.setFullScreen(!!m.on);
  else if (m.cmd === 'onTop') win.setAlwaysOnTop(!!m.on);
  else if (m.cmd === 'size' && m.w > 0 && m.h > 0) win.setContentSize(Math.round(m.w), Math.round(m.h));
  else if (m.cmd === 'position' && Number.isFinite(m.x) && Number.isFinite(m.y)) win.setPosition(Math.round(m.x), Math.round(m.y));
  else if (m.cmd === 'url' && isPage(m.url)) win.loadURL(m.url);
  else if (m.cmd === 'focus') { if (win.isMinimized()) win.restore(); win.focus(); }
  else if (m.cmd === 'close') win.close();
}

// A profile of its own: two copies of the browser cannot share one. The page takes the project,
// scene and routing from the app through the bridge (public/live.js), as a browser would.
app.setPath('userData', job.userData);
if (job.angle && job.angle !== 'default') app.commandLine.appendSwitch('use-angle', job.angle);
for (const [name, value] of job.switches ?? []) app.commandLine.appendSwitch(name, value);
// Keep drawing while covered or on another monitor, as in app/main.js.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const isPage = (url) => { try { const u = new URL(url); return u.hostname === 'localhost' && u.port === String(job.port); } catch { return false; } };

app.whenReady().then(() => {
  win = new BrowserWindow({
    title: job.title, useContentSize: true, width: job.w, height: job.h, x: job.x, y: job.y,
    backgroundColor: '#000000', autoHideMenuBar: true, fullscreen: !!job.fullscreen, alwaysOnTop: !!job.onTop,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!isPage(url)) e.preventDefault(); });
  win.on('page-title-updated', (e) => e.preventDefault());     // keep the title OBS matches on
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    else if (input.key === 'Escape' && win.isFullScreen()) { win.setFullScreen(false); e.preventDefault(); }
  });
  win.webContents.on('render-process-gone', (e, d) => say({ ev: 'log', text: `renderer ${d.reason}` }));
  win.on('enter-full-screen', () => say({ ev: 'fullscreen', on: true }));
  win.on('leave-full-screen', () => say({ ev: 'fullscreen', on: false }));
  win.on('resize', () => { if (!win.isFullScreen()) { const [w, h] = win.getContentSize(); say({ ev: 'size', w, h }); } });
  win.on('closed', () => app.quit());
  win.loadURL(job.url);
  say({ ev: 'ready' });
  for (const m of early.splice(0)) obey(m);
});
app.on('window-all-closed', () => app.quit());
