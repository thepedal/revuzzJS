import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { lineReader, startOutput } from '../app/outputhost.js';

const HOST = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app', 'outputhost.js')).href;

test('lines of JSON are read from pieces, and chatter between them is passed over', () => {
  const got = [];
  const read = lineReader((m) => got.push(m));
  read('{"ev":"rea'); read('dy"}\n[123:ERROR] something\n{"ev":"size","w":'); read('960,"h":540}\n{not json}\n');
  assert.deepEqual(got, [{ ev: 'ready' }, { ev: 'size', w: 960, h: 540 }]);
});

// A stand-in for the output window's process, with no input or output of its own, as a windowed
// program on Windows has: it joins the app's pipe, says it is ready and writes down what it is told.
function standIn(body) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'out-')), 'child.mjs');
  fs.writeFileSync(file, body);
  return file;
}
const until = async (ok, ms = 4000) => { const t = Date.now(); while (!ok()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };

test('the output window process: started with its job, told what to do, and its news taken in', async () => {
  const seen = path.join(os.tmpdir(), `out-seen-${process.pid}.txt`);
  const child = standIn(`
    import fs from 'node:fs';
    import { joinApp } from ${JSON.stringify(HOST)};
    const job = JSON.parse(process.env.REVUZZJS_OUTPUT);
    fs.writeFileSync(${JSON.stringify(seen)}, 'job ' + job.url + '\\n');
    const say = joinApp(job, (m) => {
      fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify(m) + '\\n');
      if (m.cmd === 'fullscreen') say({ ev: 'fullscreen', on: m.on });
      if (m.cmd === 'size') say({ ev: 'size', w: m.w + 2, h: m.h });
      if (m.cmd === 'close') process.exit(0);
    }, () => process.exit(0));
    say({ ev: 'ready' });
    setInterval(() => {}, 1000);
  `);
  let ready = 0, changes = 0, closed = null;
  const out = startOutput({ exe: process.execPath, args: [child], job: { url: 'http://localhost:1/?out=1', w: 1280, h: 720, fullscreen: false },
    onReady: () => ready++, onChange: () => changes++, onClosed: (r) => { closed = r; } });
  assert.equal(out.own, true);
  await until(() => ready === 1);
  assert.deepEqual(out.getContentSize(), [1280, 720]);
  out.setFullScreen(true);
  assert.equal(out.isFullScreen(), true);                     // at once, as a window's own answer would be
  out.setContentSize(960, 540);
  await until(() => changes >= 2);
  assert.deepEqual(out.getContentSize(), [962, 540]);         // the size the window says it has
  out.setAlwaysOnTop(true); out.setPosition(10, 20); out.loadURL('http://localhost:1/?out=1&res=540'); out.focus();
  out.close();
  await until(() => closed !== null);
  assert.equal(closed, true);
  const told = fs.readFileSync(seen, 'utf8').trim().split('\n');
  assert.equal(told[0], 'job http://localhost:1/?out=1');
  assert.deepEqual(told.slice(1).map((l) => JSON.parse(l).cmd), ['fullscreen', 'size', 'onTop', 'position', 'url', 'focus', 'close']);
  fs.rmSync(seen, { force: true });
});

test('the copy ends when the app stops it, and a stranger on the pipe is not listened to', async () => {
  const jobFile = path.join(os.tmpdir(), `out-job-${process.pid}.json`);
  const child = standIn(`
    import fs from 'node:fs';
    import { joinApp } from ${JSON.stringify(HOST)};
    const job = JSON.parse(process.env.REVUZZJS_OUTPUT);
    fs.writeFileSync(${JSON.stringify(jobFile)}, JSON.stringify(job));
    const say = joinApp(job, () => {}, () => process.exit(0));
    say({ ev: 'ready' });
    setInterval(() => {}, 1000);
  `);
  let ready = 0, changes = 0, closed = null;
  const out = startOutput({ exe: process.execPath, args: [child], job: { w: 100, h: 100 }, onReady: () => ready++, onChange: () => changes++, onClosed: (r) => { closed = r; } });
  await until(() => ready === 1);
  const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
  // Someone else who found the pipe, without the word and then with a second hello.
  for (const hello of [{ ev: 'hello', token: 'guess' }, { ev: 'hello', token: job.token }]) {
    const s = net.connect(job.pipe);
    await new Promise((r) => s.on('connect', r));
    s.write(JSON.stringify(hello) + '\n' + JSON.stringify({ ev: 'fullscreen', on: true }) + '\n');
    await new Promise((r) => { s.on('close', r); s.on('error', r); });
  }
  assert.equal(changes, 0);
  assert.equal(out.isFullScreen(), false);
  assert.equal(closed, null);                                 // and the real one is still there
  out.kill();
  await until(() => closed !== null);
  assert.equal(closed, true);
  fs.rmSync(jobFile, { force: true });
});

test('a process that ends before it is ready, never answers, or cannot be started, is reported as never having come up', async () => {
  let closed = null;
  startOutput({ exe: process.execPath, args: [standIn('process.exit(3);')], job: { w: 1, h: 1 }, onClosed: (r) => { closed = r; } });
  await until(() => closed !== null);
  assert.equal(closed, false);
  closed = null;
  const silent = standIn('setInterval(() => {}, 1000);');      // starts, and never says it is ready
  startOutput({ exe: process.execPath, args: [silent], job: { w: 1, h: 1 }, readyWithin: 200, onClosed: (r) => { closed = r; } });
  await until(() => closed !== null);
  assert.equal(closed, false);
  closed = null;
  const logs = [];
  startOutput({ exe: path.join(os.tmpdir(), 'no-such-program-here'), job: { w: 1, h: 1 }, onClosed: (r) => { closed = r; }, log: (t) => logs.push(t) });
  await until(() => closed !== null);
  assert.equal(closed, false);
  assert.match(logs.join('\n'), /could not start/);
});
