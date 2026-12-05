// The output window in a process of its own.
//
// Inside one Electron process every window's frames are handed to the display by a single thread of
// the graphics process, and each hand-over waits for the display. So a frame of the control window
// costs the output window one or two of its own: 52 frames a second in place of 60 on the machine
// this was measured on, whatever the picture cost. A second copy of the program has a graphics
// process of its own, and nothing the control window draws can hold it up.
//
// startOutput() starts that copy and returns an object with the handful of BrowserWindow methods
// app/main.js uses on its output window, so the rest of the app does not care which it has. The
// two talk in lines of JSON: commands down the child's stdin, events up its stdout.
//
//   down  { cmd: 'fullscreen' | 'onTop', on }   { cmd: 'size', w, h }   { cmd: 'position', x, y }
//         { cmd: 'url', url }   { cmd: 'focus' }   { cmd: 'close' }
//   up    { ev: 'ready' }   { ev: 'fullscreen', on }   { ev: 'size', w, h }   { ev: 'log', text }
//
// No Electron in here, so `npm test` covers it with a stand-in for the child.

import { spawn } from 'node:child_process';

// Lines of JSON out of a stream that delivers them in any pieces.
export function lineReader(onMessage) {
  let buf = '';
  return (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('{')) continue;                    // Chromium's own chatter
      try { onMessage(JSON.parse(line)); } catch { /* not ours */ }
    }
  };
}

// job: { url, title, x, y, w, h, fullscreen, onTop, angle, userData, port }.
// readyWithin: ms the process has to say it is ready.
// onReady(): the window is up. onClosed(ready): the process ended; ready says whether it ever came up.
// onChange(): fullscreen or size changed. log(text).
export function startOutput({ exe, args = [], job, env = process.env, readyWithin = 15000, onReady = () => {}, onClosed = () => {}, onChange = () => {}, log = () => {} }) {
  const child = spawn(exe, args, { env: { ...env, REVUZZJS_OUTPUT: JSON.stringify(job) }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: false });
  let ready = false, ended = false, full = !!job.fullscreen, size = [job.w, job.h];
  const send = (m) => { if (!ended && child.stdin.writable) child.stdin.write(JSON.stringify(m) + '\n'); };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', lineReader((m) => {
    if (m.ev === 'ready') { ready = true; clearTimeout(waiting); onReady(); }
    else if (m.ev === 'fullscreen') { full = !!m.on; onChange(); }
    else if (m.ev === 'size' && Number.isFinite(m.w) && Number.isFinite(m.h)) { size = [m.w, m.h]; onChange(); }
    else if (m.ev === 'log') log(`output window: ${String(m.text).slice(0, 300)}`);
  }));
  child.stdin.on('error', () => {});
  const end = () => { if (ended) return; ended = true; clearTimeout(waiting); onClosed(ready); };
  // A copy that starts but never shows its window (it may be sitting on an error box) is stopped.
  const waiting = setTimeout(() => { if (!ready && !ended) { log('output window: its process did not answer'); child.kill(); } }, readyWithin);
  child.on('error', (e) => { log(`output window: could not start its process (${e.message})`); end(); });
  child.on('exit', end);
  return {
    own: true,
    get ready() { return ready; },
    focus: () => send({ cmd: 'focus' }),
    loadURL: (url) => send({ cmd: 'url', url }),
    isFullScreen: () => full,
    setFullScreen: (on) => { full = !!on; send({ cmd: 'fullscreen', on: !!on }); },
    setAlwaysOnTop: (on) => send({ cmd: 'onTop', on: !!on }),
    setContentSize: (w, h) => { size = [w, h]; send({ cmd: 'size', w, h }); },
    getContentSize: () => [...size],
    setPosition: (x, y) => send({ cmd: 'position', x, y }),
    // Ask it to close; if it does not, stop it.
    close: () => { send({ cmd: 'close' }); setTimeout(() => { if (!ended) child.kill(); }, 1500).unref?.(); },
    kill: () => { if (!ended) child.kill(); },
  };
}
