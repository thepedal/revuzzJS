import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as proj from '../app/project.js';
import { classifyImport } from '../public/revuzz/project.js';
import { Writable } from 'node:stream';
import { cleanConfig } from '../app/config.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'revuzzjs-'));
const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); return file; };

// A project with parts this port doesn't play: they must come through a Save As untouched.
const PROJECT = '\uFEFF' + JSON.stringify({
  Version: 1,
  Layers: [
    { Name: 'sky', Shader: 'sky_ibl.frag', Kind: 'Generator', Textures: { uEnvMap: 'media\\studio.hdr' } },
    { Name: 'mine', Shader: 'pedal_pack_01\\aux_producers\\mine.frag', Kind: 'Generator', Video: 'clips/loop.mp4', Text: { Font: 'x.ttf' } },
    { Name: 'lib', Shader: 'packs/lib.frag', Kind: 'Effect' },
    { Name: 'gone', Shader: 'gone.frag', Kind: 'Effect', Textures: { uTex: 'C:\\nowhere\\gone.png' } },
    { Name: 'proj', Shader: 'projector.frag', Kind: 'Projector' },
    { Name: 'sim', Shader: 'sim.frag', Kind: 'Simulate' },
  ],
  Shadows: { Enabled: true, Size: 2048 },
  Automation: [{ Layer: 'sky', Param: 'uGain', Keys: [[0, 0], [4, 1]] }],
}, null, 2);

function setup() {
  const dir = tmp(), lib = tmp();
  const file = write(path.join(dir, 'song', 'sprawl.revuzz'), PROJECT);
  write(file + '.nodes.json', '{"nodes":1}');
  write(path.join(dir, 'song', 'media', 'Studio.HDR'), 'hdr-bytes');
  write(path.join(dir, 'song', 'clips', 'loop.mp4'), '0123456789');
  write(path.join(dir, 'song', 'shaders', 'pedal_pack_01', 'aux_producers', 'mine.frag'), '\uFEFFvoid main(){}');
  write(path.join(lib, 'deep', 'lib.frag'), '// lib');
  return { dir, lib, file };
}

test('a project is read with the shaders and images it names', () => {
  const { lib, file } = setup();
  const p = proj.readProject(file, { libraryDirs: [lib], builtin: (n) => n === 'sky_ibl.frag' || n === 'projector.frag' });
  assert.equal(p.name, 'sprawl.revuzz');
  assert.equal(JSON.parse(p.text).Layers.length, 6);                 // BOM dropped for the page
  assert.deepEqual(Object.keys(p.shaders).sort(), ['lib.frag', 'mine.frag']);
  assert.equal(p.shaders['mine.frag'], 'void main(){}');
  assert.equal(path.basename(p.images['studio.hdr']).toLowerCase(), 'studio.hdr');  // found whatever its case (Windows keeps the project's spelling)
  assert.equal(path.basename(p.videos['loop.mp4']), 'loop.mp4');     // a slot's file that isn't a still image is a video
  assert.deepEqual(p.missing.sort(), ['gone.frag', 'gone.png', 'sim.frag']);   // not the built-ins
  assert.equal(p.local.length, 3);                                   // the library shader is not the project's own
  assert.equal(p.routing, null);
});

test('Save writes only the companion file and the project stays byte for byte', () => {
  const { file } = setup();
  const before = fs.readFileSync(file);
  proj.saveSidecar(file, { smooth: false, route: { 'sky.Gain': { src: '/rebuzz/tap/a/rms', gain: 2, manual: true }, 'sky.Tilt': { src: null, gain: 1, manual: true } } });
  assert.ok(before.equals(fs.readFileSync(file)));
  const p = proj.readProject(file);
  assert.deepEqual(p.routing, { smooth: false, route: { 'sky.Gain': { src: '/rebuzz/tap/a/rms', gain: 2, manual: true } } });
  assert.equal(JSON.parse(fs.readFileSync(proj.sidecarPath(file), 'utf8')).project, 'sprawl.revuzz');
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith('.tmp')), []);
});

test('Save keeps overrides of params the page does not have today', () => {
  const saved = { smooth: true, route: { 'gone.Amount': { src: '/a', gain: 3 }, 'sky.Gain': { src: '/b', gain: 1 } } };
  const now = { smooth: true, route: { 'sky.Gain': { src: null, gain: 1, manual: true }, 'sky.Tilt': { src: '/c', gain: 0.5, manual: true } } };
  const merged = proj.mergeRouting(saved, now, ['sky.Gain', 'sky.Tilt']);
  assert.deepEqual(Object.keys(merged.route).sort(), ['gone.Amount', 'sky.Tilt']);
  assert.equal(merged.route['gone.Amount'].gain, 3);
});

test('unsaved changes are noticed, and only real ones', () => {
  const saved = { smooth: true, route: { 'sky.Gain': { src: '/b', gain: 1.5 }, 'gone.Amount': { src: '/a', gain: 3 } } };
  const same = { smooth: true, route: { 'sky.Gain': { src: '/b', gain: 1.5, manual: true }, 'sky.Tilt': { src: null, gain: 1, manual: false } } };
  const targets = ['sky.Gain', 'sky.Tilt'];
  assert.equal(proj.isDirty(saved, same, targets), false);
  assert.equal(proj.isDirty(saved, { ...same, smooth: false }, targets), true);
  assert.equal(proj.isDirty(saved, { smooth: true, route: { 'sky.Gain': { src: '/b', gain: 2 } } }, targets), true);
  assert.equal(proj.isDirty(saved, { smooth: true, route: {} }, targets), true);
  assert.equal(proj.isDirty(null, { smooth: true, route: { 'sky.Tilt': { src: null, gain: 1 } } }, targets), false);
  assert.equal(proj.isDirty(null, { smooth: true, route: { 'sky.Tilt': { src: '/c', gain: 1 } } }, targets), true);
  assert.equal(proj.isDirty(saved, { smooth: true, route: {} }, []), false);     // the project didn't load: nothing to lose
});

test('Save As copies the project unchanged, with its node layout and its own files', () => {
  const { dir, lib, file } = setup();
  const p = proj.readProject(file, { libraryDirs: [lib] });
  const dest = path.join(dir, 'live', 'sprawl-live.revuzz');
  fs.mkdirSync(path.dirname(dest));
  write(path.join(dir, 'live', 'media', 'Studio.HDR'), 'already here');
  const copied = proj.saveProjectAs(dest, { source: file, local: p.local });
  assert.ok(fs.readFileSync(file).equals(fs.readFileSync(dest)));      // projector, simulate, shadows, automation, BOM and all
  assert.equal(fs.readFileSync(dest + '.nodes.json', 'utf8'), '{"nodes":1}');
  assert.equal(copied, 2);                                             // the shader and the video; the image was already there
  assert.equal(fs.readFileSync(path.join(dir, 'live', 'clips', 'loop.mp4'), 'utf8'), '0123456789');
  assert.ok(fs.existsSync(path.join(dir, 'live', 'shaders', 'pedal_pack_01', 'aux_producers', 'mine.frag')));
  assert.equal(fs.readFileSync(path.join(dir, 'live', 'media', 'Studio.HDR'), 'utf8'), 'already here');
  assert.equal(fs.existsSync(path.join(dir, 'live', 'deep')), false);
  const again = proj.readProject(dest, { libraryDirs: [lib] });
  assert.deepEqual(again.missing.sort(), p.missing.sort());
});

test('Save As of a project imported in the panel writes its text', () => {
  const dest = path.join(tmp(), 'x.revuzz');
  proj.saveProjectAs(dest, { text: '{"Layers":[]}' });
  assert.equal(fs.readFileSync(dest, 'utf8'), '{"Layers":[]}');
  assert.throws(() => proj.saveProjectAs(dest + '2', {}), /nothing to save/);
});

test('a companion file that is not ours is refused', () => {
  assert.throws(() => proj.parseSidecar('{'), /JSON/);
  assert.throws(() => proj.parseSidecar('{"format":"revuzzjs.preset"}'), /not a ReVuzzJS project file/);
  assert.throws(() => proj.parseSidecar(JSON.stringify({ format: proj.FORMAT, version: 9 })), /newer/);
  const { file } = setup();
  write(proj.sidecarPath(file), 'junk');
  const p = proj.readProject(file);
  assert.equal(p.routing, null);
  assert.match(p.sidecarError, /JSON/);
});

test('the page names the companion file instead of calling it a broken preset', () => {
  assert.equal(classifyImport('sprawl.revuzz.revuzzjs.json', '{}').kind, 'sidecar');
});

test('recent projects and program arguments', () => {
  let list = [];
  for (let i = 0; i < 12; i++) list = proj.addRecent(list, path.join(os.tmpdir(), `p${i}.revuzz`));
  assert.equal(list.length, proj.MAX_RECENT);
  list = proj.addRecent(list, path.join(os.tmpdir(), 'P5.REVUZZ'));
  assert.equal(list.length, proj.MAX_RECENT);
  assert.equal(path.basename(list[0]), 'P5.REVUZZ');
  assert.equal(proj.projectArg(['electron', '.', '--flag', 'C:\\songs\\a b.revuzz']), 'C:\\songs\\a b.revuzz');
  assert.equal(proj.projectArg(['ReVuzzJS.exe']), null);
  const c = cleanConfig({ project: 'C:\\a.revuzz', recent: ['a', 'a', 5, 'b'], libraryDirs: 'x' });
  assert.deepEqual([c.project, c.recent, c.libraryDirs], ['C:\\a.revuzz', ['a', 'b'], []]);
});

test('a video is sent whole or in the part asked for', async () => {
  assert.equal(proj.byteRange(undefined, 10), null);
  assert.deepEqual(proj.byteRange('bytes=0-', 10), { start: 0, end: 9 });
  assert.deepEqual(proj.byteRange('bytes=2-5', 10), { start: 2, end: 5 });
  assert.deepEqual(proj.byteRange('bytes=4-99', 10), { start: 4, end: 9 });
  assert.deepEqual(proj.byteRange('bytes=-3', 10), { start: 7, end: 9 });
  assert.equal(proj.byteRange('bytes=10-', 10), false);
  assert.equal(proj.byteRange('lines=1-2', 10), null);

  const { file } = setup();
  const clip = path.join(path.dirname(file), 'clips', 'loop.mp4');
  const ask = (headers, method = 'GET', f = clip) => new Promise((resolve) => {
    const chunks = [], res = new Writable({ write(c, _e, cb) { chunks.push(c); cb(); } });
    res.writeHead = (status, head) => { res.status = status; res.head = head; return res; };
    res.on('finish', () => resolve({ status: res.status, head: res.head, body: Buffer.concat(chunks).toString() }));
    proj.sendFile(f, { method, headers }, res);
  });
  let r = await ask({});
  assert.deepEqual([r.status, r.body, r.head['Content-Type'], r.head['Accept-Ranges']], [200, '0123456789', 'video/mp4', 'bytes']);
  r = await ask({ range: 'bytes=2-5' });
  assert.deepEqual([r.status, r.body, r.head['Content-Range'], r.head['Content-Length']], [206, '2345', 'bytes 2-5/10', 4]);
  r = await ask({ range: 'bytes=20-' });
  assert.deepEqual([r.status, r.head['Content-Range']], [416, 'bytes */10']);
  r = await ask({}, 'HEAD');
  assert.deepEqual([r.status, r.body, r.head['Content-Length']], [200, '', 10]);
  assert.equal((await ask({}, 'GET', clip + '.nope')).status, 404);
});

test('values set by hand are saved, compared and merged like sources', () => {
  const now = { smooth: true, route: { 'sky.Gain': { src: null, gain: 1, manual: true, hold: 0.25 }, 'sky.Tilt': { src: null, gain: 1, manual: true } } };
  const text = proj.sidecarText('sky.revuzz', now);
  const back = proj.parseSidecar(text).routing;
  assert.deepEqual(back.route, { 'sky.Gain': { src: null, gain: 1, manual: true, hold: 0.25 } });
  const targets = ['sky.Gain', 'sky.Tilt'];
  assert.equal(proj.isDirty(back, now, targets), false);
  assert.equal(proj.isDirty(null, now, targets), true);
  assert.equal(proj.isDirty(back, { smooth: true, route: { 'sky.Gain': { src: null, gain: 1, hold: 0.5 } } }, targets), true);
  assert.equal(proj.cleanRouting({ route: { a: { src: null, hold: 'x' }, b: { src: null, hold: 7 } } }).route.b.hold, 1);
  assert.ok(!('a' in proj.cleanRouting({ route: { a: { src: null, hold: 'x' } } }).route));
});
