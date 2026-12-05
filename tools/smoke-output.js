// Smoke test of a built app (CI, after `npm run dist`): start the packaged program as the output
// window's own process, exactly as the app does (app/outputhost.js), and check that its window
// comes up, answers over the pipe and closes when asked.
//
//   node tools/smoke-output.js dist/win-unpacked/ReVuzzJS.exe
//   node tools/smoke-output.js node_modules/electron/dist/electron .     (unbuilt, for trying it)

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startOutput } from '../app/outputhost.js';

const exe = path.resolve(process.argv[2] ?? '');
const args = process.argv.slice(3);                          // none for a built app; the app's folder for a bare Electron
if (!fs.existsSync(exe)) { console.error(`smoke: no program at ${exe}`); process.exit(2); }

const fail = (why) => { console.error(`smoke: FAILED, ${why}`); process.exit(1); };
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'revuzzjs-smoke-'));
let asked = false, fetched = false;

// The page the window is given; that it was fetched shows the window loaded it.
const server = http.createServer((req, res) => {
  fetched = true;
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<!doctype html><title>smoke</title><body style="background:#000">');
});
server.listen(0, 'localhost', () => {
  const port = server.address().port;
  const out = startOutput({
    exe, args, readyWithin: 60000,
    // software drawing, so a machine with no graphics card will do
    job: { url: `http://localhost:${port}/?out=1`, port, title: 'ReVuzzJS Output', x: 0, y: 0, w: 640, h: 360,
           fullscreen: false, onTop: false, angle: 'default', userData, switches: [['disable-gpu', '']] },
    log: (t) => console.log(`smoke: ${t}`),
    onReady: () => {
      console.log('smoke: the output process said its window is up');
      out.setContentSize(800, 450);
      // Give the page a moment to be fetched, then ask the window to close.
      const t = Date.now();
      const wait = setInterval(() => {
        if (!fetched && Date.now() - t < 20000) return;
        clearInterval(wait);
        if (!fetched) fail('the window never fetched its page');
        asked = true; out.close();
      }, 200);
    },
    onClosed: (wasReady) => {
      server.close();
      if (!wasReady) fail('the output process ended without its window coming up');
      if (!asked) fail('the output process ended before it was asked to');
      console.log('smoke: OK, the packaged output window ran as its own process and closed when asked');
      process.exit(0);
    },
  });
  setTimeout(() => { out.kill(); fail('timed out'); }, 120000).unref();
});
