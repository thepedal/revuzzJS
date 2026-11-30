import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as proj from '../app/project.js';
import { classifyImport } from '../public/revuzz/project.js';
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
  write(path.join(dir, 'song', 'shaders', 'pedal_pack_01', 'aux_producers', 'mine.frag'), '\uFEFFvoid main(){}');
  write(path.join(lib, 'deep', 'lib.frag'), '// lib');
  return { dir, lib, file };
}

test('a project is read with the shaders and images it names', () => {
  const { lib, file } = setup();
  const p = proj.readProject(file, { libraryDirs: [lib], builtin: (n) => n === 'sky_ibl.frag' });
  assert.equal(p.name, 'sprawl.revuzz');
  assert.equal(JSON.parse(p.text).Layers.length, 6);                 // BOM dropped for the page
  assert.deepEqual(Object.keys(p.shaders).sort(), ['lib.frag', 'mine.frag']);
  assert.equal(p.shaders['mine.frag'], 'void main(){}');
  assert.equal(path.basename(p.images['studio.hdr']).toLowerCase(), 'studio.hdr');  // found whatever its case (Windows keeps the project's spelling)
  assert.deepEqual(p.missing.sort(), ['gone.frag', 'gone.png']);     // not built-ins, nor layers the port can't play, nor a video
  assert.equal(p.local.length, 2);                                   // the library shader is not the project's own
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
  assert.equal(copied, 1);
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
