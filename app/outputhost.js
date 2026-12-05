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
// two talk in lines of JSON over a local pipe the app opens for that one copy (a named pipe on
// Windows, a socket file elsewhere). Not over stdin and stdout: a windowed program on Windows may
// be given none, and reads the end of its input at once. The copy says hello with the word it was
// given; when the pipe closes, either side knows the other has gone.
//
//   down  { cmd: 'fullscreen' | 'onTop', on }   { cmd: 'size', w, h }   { cmd: 'position', x, y }
//         { cmd: 'url', url }   { cmd: 'focus' }   { cmd: 'close' }
//   up    { ev: 'hello', token }   { ev: 'ready' }   { ev: 'fullscreen', on }   { ev: 'size', w, h }   { ev: 'log', text }
//
// No Electron in here, so `npm test` covers it with a stand-in for the child.

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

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

// A place for the pipe that nothing else is using.
function pipePath() {
  const name = `revuzzjs-output-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  return process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : path.join(os.tmpdir(), `${name}.sock`);
}

// The copy's end of it (app/outputproc.js): connect, say hello, then lines both ways.
// onMessage(m) for each command; onGone() when the app has gone.
export function joinApp(job, onMessage, onGone) {
  const sock = net.connect(job.pipe);
  let gone = false;
  const end = () => { if (!gone) { gone = true; onGone(); } };
  sock.setEncoding('utf8');
  sock.write(JSON.stringify({ ev: 'hello', token: job.token }) + '\n');     // first, ahead of anything said before the pipe is up
  sock.on('data', lineReader(onMessage));
  sock.on('error', end); sock.on('close', end);
  return (m) => { if (!gone && sock.writable) sock.write(JSON.stringify(m) + '\n'); };
}

// job: { url, title, x, y, w, h, fullscreen, onTop, angle, userData, port }.
// readyWithin: ms the process has to say it is ready.
// onReady(): the window is up. onClosed(ready): the process ended; ready says whether it ever came up.
// onChange(): fullscreen or size changed. log(text).
export function startOutput({ exe, args = [], job, env = process.env, readyWithin = 15000, onReady = () => {}, onClosed = () => {}, onChange = () => {}, log = () => {} }) {
  const pipe = pipePath(), token = crypto.randomBytes(16).toString('hex');
  let ready = false, ended = false, full = !!job.fullscreen, size = [job.w, job.h];
  let link = null, child = null;
  const send = (m) => { if (!ended && link?.writable) link.write(JSON.stringify(m) + '\n'); };
  const news = (m) => {
    if (m.ev === 'ready') { ready = true; clearTimeout(waiting); onReady(); }
    else if (m.ev === 'fullscreen') { full = !!m.on; onChange(); }
    else if (m.ev === 'size' && Number.isFinite(m.w) && Number.isFinite(m.h)) { size = [m.w, m.h]; onChange(); }
    else if (m.ev === 'log') log(`output window: ${String(m.text).slice(0, 300)}`);
  };
  const server = net.createServer((sock) => {
    // Only the copy that was given the word is listened to, and only one of it.
    let known = false;
    sock.setEncoding('utf8');
    sock.on('error', () => {});
    sock.on('data', lineReader((m) => {
      if (!known) {
        if (m.ev !== 'hello' || m.token !== token || link) { sock.destroy(); return; }
        known = true; link = sock;
        return;
      }
      news(m);
    }));
    // The pipe closing with the process still there: it is stuck, or going. Either way it goes.
    sock.on('close', () => { if (sock === link) { link = null; setTimeout(() => { if (!ended) child?.kill(); }, 1500).unref?.(); } });
  });
  server.on('error', (e) => { log(`output window: no pipe to talk to it over (${e.message})`); child?.kill(); end(); });
  const end = () => {
    if (ended) return;
    ended = true; clearTimeout(waiting);
    link?.destroy(); server.close();
    if (process.platform !== 'win32') fs.rm(pipe, { force: true }, () => {});
    onClosed(ready);
  };
  // A copy that starts but never shows its window (it may be sitting on an error box) is stopped.
  const waiting = setTimeout(() => { if (!ready && !ended) { log('output window: its process did not answer'); child ? child.kill() : end(); } }, readyWithin);
  server.listen(pipe, () => {
    if (ended) return;
    child = spawn(exe, args, { env: { ...env, REVUZZJS_OUTPUT: JSON.stringify({ ...job, pipe, token }) }, stdio: 'ignore' });
    child.on('error', (e) => { log(`output window: could not start its process (${e.message})`); end(); });
    child.on('exit', end);
  });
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
    close: () => { send({ cmd: 'close' }); setTimeout(() => { if (!ended) child?.kill(); }, 1500).unref?.(); },
    kill: () => { if (!ended) { child ? child.kill() : end(); } },
  };
}
