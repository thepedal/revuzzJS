import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHeader, toWebGL2, declaredUniforms, missingUniforms, routableParams } from '../public/revuzz/glsl.js';
import { parseProject, blendCode } from '../public/revuzz/project.js';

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
    assert.ok(['generator', 'effect'].includes(h.kind), `${f}: ${h.kind}`);
    assert.deepEqual(missingUniforms(src, h), [], f);
  }
});

test('reads a .revuzz project and keeps forward layers', () => {
  const { layers, skipped } = parseProject({
    Version: 1,
    Layers: [
      { Name: 'sky', Shader: 'sky.frag', Kind: 'Generator', Blend: 'Normal' },
      { Name: 'room', Shader: 'scene.frag', Kind: 'Geometry' },
      { Name: 'sky', Shader: 'trails.frag', Kind: 'Generator', Blend: 'Add', Feedback: true, ParamBases: { uDecay: 0.9 } },
      { Name: 'bad', Shader: '../x.frag', Kind: 'Effect' },
    ],
  });
  assert.deepEqual(layers.map((l) => l.name), ['sky', 'sky2']);
  assert.equal(layers[1].blend, 1);
  assert.equal(layers[1].feedback, true);
  assert.equal(layers[1].bases.uDecay, 0.9);
  assert.deepEqual(skipped.map((s) => s.name), ['room', 'bad']);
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
