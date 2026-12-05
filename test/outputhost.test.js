import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lineReader, startOutput } from '../app/outputhost.js';

test('lines of JSON are read from pieces, and chatter between them is passed over', () => {
  const got = [];
  const read = lineReader((m) => got.push(m));
  read('{"ev":"rea'); read('dy"}\n[123:ERROR] something\n{"ev":"size","w":'); read('960,"h":540}\n{not json}\n');
  assert.deepEqual(got, [{ ev: 'ready' }, { ev: 'size', w: 960, h: 540 }]);
});

// A stand-in for the output window's process: it says it is ready and writes down what it is told.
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
    const job = JSON.parse(process.env.REVUZZJS_OUTPUT);
    const say = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
    fs.writeFileSync(${JSON.stringify(seen)}, 'job ' + job.url + '\\n');
    say({ ev: 'ready' });
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => {
      fs.appendFileSync(${JSON.stringify(seen)}, d);
      for (const line of d.split('\\n').filter(Boolean)) {
        const m = JSON.parse(line);
        if (m.cmd === 'fullscreen') say({ ev: 'fullscreen', on: m.on });
        if (m.cmd === 'size') say({ ev: 'size', w: m.w + 2, h: m.h });
        if (m.cmd === 'close') process.exit(0);
      }
    });
    process.stdin.on('end', () => process.exit(0));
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

test('a process that ends before it is ready, or cannot be started, is reported as never having come up', async () => {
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
