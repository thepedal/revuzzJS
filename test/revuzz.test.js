import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHeader, toWebGL2, declaredUniforms, missingUniforms, routableParams } from '../public/revuzz/glsl.js';
import { parseProject, blendCode, classifyImport, readImport, writeImport, shaderNames, addShaders, mediaNames, isImage } from '../public/revuzz/project.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const shaders = path.join(here, '..', 'public', 'revuzz', 'shaders');
const read = (f) => fs.readFileSync(path.join(shaders, f), 'utf8');

test('reads the @revuzz header', () => {
  const h = parseHeader(read('zoomtrails.frag'));
  assert.equal(h.kind, 'generator');
  assert.equal(h.feedback, true);
  assert.equal(h.blend, 'add');
  assert.deepEqual(routableParams(h).map((p) => p.name), ['uLevel', 'uDecay', 'uZoom', 'uRotate']);
  assert.deepEqual(parseHeader(read('composite.frag')).params, []);
});

test('dropdown params are not routed', () => {
  const h = parseHeader(read('tonemap_agx.frag'));
  assert.deepEqual(routableParams(h).map((p) => p.name), ['uExposure']);
});

test('swaps #version for ES precision', () => {
  assert.ok(!toWebGL2('#version 460 core\nlayout(binding = 3) uniform sampler2D a;').includes('binding'));
  assert.deepEqual(parseHeader(read('sky_ibl.frag')).textures, ['uEnvMap']);
  const out = toWebGL2(read('plasma.frag'));
  assert.ok(!out.includes('#version'));
  assert.ok(out.startsWith('precision highp float;'));
});

test('finds uniforms, including comma lists', () => {
  assert.deepEqual(declaredUniforms('uniform float uA, uB;\n// uniform float uC;\nuniform vec3 uD;'), ['uA', 'uB', 'uD']);
});

test('every shipped shader needs only params and standard uniforms', () => {
  for (const f of fs.readdirSync(shaders).filter((x) => x.endsWith('.frag'))) {
    if (f === 'composite.frag' || f === 'present.frag') continue;
    const src = read(f), h = parseHeader(src);
    assert.ok(['generator', 'effect', 'camera', 'geometry', 'light', 'projector'].includes(h.kind), `${f}: ${h.kind}`);
    assert.deepEqual(missingUniforms(src, h), [], f);
  }
});

test('reads a .revuzz project and keeps forward layers', () => {
  const { layers, skipped } = parseProject({
    Version: 1,
    Layers: [
      { Name: 'sky', Shader: 'sky.frag', Kind: 'Generator', Blend: 'Normal' },
      { Name: 'room', Shader: 'flock.frag', Kind: 'Simulate' },
      { Name: 'sky', Shader: 'trails.frag', Kind: 'Generator', Blend: 'Add', Feedback: true, ParamBases: { uDecay: 0.9 } },
      { Name: 'bad', Shader: 'pedal_pack_01/aux_producers/x.frag', Kind: 'Effect' },
    ],
  });
  assert.deepEqual(layers.map((l) => l.name), ['sky', 'sky2', 'bad']);
  assert.equal(layers[1].blend, 1);
  assert.equal(layers[1].feedback, true);
  assert.equal(layers[1].bases.uDecay, 0.9);
  assert.deepEqual(skipped.map((s) => s.name), ['room']);
  assert.equal(layers[2].shader, 'x.frag');                    // a path-style reference keeps its file name
});

test('demo project loads and every shader exists', () => {
  const p = fs.readFileSync(path.join(here, '..', 'public', 'revuzz', 'projects', 'demo.revuzz'), 'utf8');
  const { layers, skipped } = parseProject(p);
  assert.equal(skipped.length, 0);
  for (const l of layers) assert.ok(fs.existsSync(path.join(shaders, l.shader)), l.shader);
});

test('blend codes match ReVuzz BlendMode', () => {
  assert.deepEqual(['Normal', 'Add', 'Multiply', 'Screen', 'nope'].map(blendCode), [0, 1, 2, 3, 0]);
});

test('import: tells projects, shaders, sidecars and presets apart', () => {
  assert.equal(classifyImport('song.revuzz', '{"Version":1,"Layers":[]}').kind, 'project');
  assert.equal(classifyImport('old.json', '{"Layers":[{"Shader":"disc.frag"}]}').kind, 'project');
  assert.equal(classifyImport('mine.FRAG', 'void main(){}').kind, 'shader');
  const side = classifyImport('sprawl2026.revuzz.nodes.json', '{"nodes":[]}');
  assert.equal(side.kind, 'sidecar');
  assert.match(side.hint, /Pick sprawl2026\.revuzz instead/);
  assert.equal(classifyImport('p.revuzz.json', '{"format":"revuzzjs.preset"}').kind, 'other');
  assert.equal(classifyImport('x.json', 'not json').kind, 'other');
});

test('import: stored project round-trips', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  assert.equal(readImport(storage), null);
  writeImport(storage, { name: 'a.revuzz', text: '{"Layers":[]}', shaders: { 'x.frag': 'src' } });
  assert.deepEqual(readImport(storage), { name: 'a.revuzz', text: '{"Layers":[]}', shaders: { 'x.frag': 'src' } });
  writeImport(storage, null);
  assert.equal(readImport(storage), null);
});

test('import: only the shaders a project uses are kept', () => {
  const imp = { name: 'a.revuzz', shaders: { 'old.frag': '0' },
    text: JSON.stringify({ Layers: [{ Shader: 'pack/kali2d.frag' }, { Shader: 'bloom.frag' }, { Shader: 'old.frag' }, {}] }) };
  assert.deepEqual([...shaderNames(imp.text)], ['kali2d.frag', 'bloom.frag', 'old.frag']);
  assert.deepEqual(addShaders(imp, { 'kali2d.frag': 'k', 'unused.frag': 'u' }), ['kali2d.frag']);
  assert.deepEqual(imp.shaders, { 'old.frag': '0', 'kali2d.frag': 'k' });
  assert.equal(shaderNames('nope').size, 0);
});

test('import: image and video inputs are found by file name', () => {
  const text = JSON.stringify({ Layers: [
    { Name: 'sky', Shader: 'sky_ibl.frag', Kind: 'Generator', Textures: { uEnvMap: 'media\\studio.hdr' } },
    { Name: 'v', Shader: 'videosource.frag', Kind: 'Generator', Video: 'clips/loop.mp4', Textures: { uTex: 'media/floor.PNG' } }] });
  assert.deepEqual([...mediaNames(text)], ['studio.hdr', 'loop.mp4', 'floor.PNG']);
  assert.deepEqual(parseProject(text).layers[0].textures, { uEnvMap: 'studio.hdr' });
  assert.deepEqual(parseProject(text).layers[1].textures, { uVideo: 'loop.mp4', uTex: 'floor.PNG' });
  assert.equal(classifyImport('studio.hdr', '').kind, 'image');
  assert.equal(classifyImport('loop.MP4', '').kind, 'image');
  // As ReVuzz's TextureSlot: a still by its extension, anything else is a video.
  assert.deepEqual(['a.png', 'a.TGA', 'a.exr', 'a.gif'].map(isImage), [true, true, true, true]);
  assert.deepEqual(['a.mp4', 'a.mov', 'a.webm'].map(isImage), [false, false, false]);
});

test('the older "video" header key is a uVideo slot', () => {
  const h = parseHeader('/*@revuzz\n{ "kind": "geometry", "video": "", "textures": ["uTexFloor", { "name": "uTexWall", "default": "" }] }\n*/\nuniform sampler2D uVideo;');
  assert.deepEqual(h.textures, ['uVideo', 'uTexFloor', 'uTexWall']);
  assert.deepEqual(missingUniforms('/*@revuzz\n{ "video": "" }\n*/\nuniform sampler2D uVideo; uniform float uVideoLinear;'), []);
  assert.deepEqual(parseHeader('/*@revuzz\n{ "kind": "generator" }\n*/').textures, []);
});
