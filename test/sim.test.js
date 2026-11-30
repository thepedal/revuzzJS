import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { translateCompute, simSupport, uniformsOf, SUBSTRATES } from '../public/revuzz/sim.js';
import { parseHeader, headerFiles } from '../public/revuzz/glsl.js';
import { addShaders, classifyImport } from '../public/revuzz/project.js';
import { readProject } from '../app/project.js';

// A rule in the shape of ReVuzz's particles_update.comp: two vec4s an agent, written at the end.
const RULE = `#version 460 core
layout(local_size_x = 256) in;
layout(std430, binding = 0) buffer Particles { vec4 s[]; };
uniform vec2  uGrid;
uniform uint  uCount;
uniform float uSpeed, uGravity;
uniform float uTime;
void main()
{
    uint i = gl_GlobalInvocationID.x;
    if (i >= uCount) return;
    vec4 s0 = s[i * 2u + 0u];
    vec4 s1 = s[i * 2u + 1u];
    if (s1.x == s[i * 2u + 1u].y) s1.x = 0.0;
    s[i * 2u + 0u] = vec4(mod(s0.xy + s0.zw * uSpeed, uGrid), s0.zw - vec2(0.0, uGravity));
    s[i * 2u + 1u] = s1;
}`;
const FRAG = (extra = '') => `/*@revuzz\n{ "kind": "simulate", ${extra} "compute": "rule.comp", "agents": 4096, "grid": 256, "params": [] }\n*/\nuniform sampler2D uField;`;

test('a compute rule becomes a fragment shader over the agent textures', () => {
  const out = translateCompute(RULE, { stride: 2, width: 64 });
  assert.ok(!/#version|local_size|buffer|gl_GlobalInvocationID/.test(out));
  assert.ok(out.includes('uint i = _gid;'));
  assert.ok(out.includes('vec4 s0 = _rd(uint(i * 2u + 0u));'));
  assert.ok(out.includes('if (s1.x == _rd(uint(i * 2u + 1u)).y) s1.x = 0.0;'));           // a comparison stays a read
  assert.ok(out.includes('_wr(uint(i * 2u + 0u), vec4(mod(s0.xy + s0.zw * uSpeed, uGrid), s0.zw - vec2(0.0, uGravity)));'));
  assert.ok(out.includes('_wr(uint(i * 2u + 1u), s1);'));
  assert.ok(out.includes('void _rule()') && out.includes('if (_gid < _uAgentCount) _rule();'));
  assert.ok(out.includes('layout(location = 1) out vec4 _out1;') && !out.includes('_out2'));
  assert.ok(out.includes('_gid = uint(gl_FragCoord.y) * 64u + uint(gl_FragCoord.x);'));
  assert.ok(out.includes('_out1 = _rd(_gid * 2u + 1u);'));                                 // untouched agents keep their state
  assert.deepEqual(uniformsOf(RULE).map((u) => `${u.type} ${u.name}`), ['vec2 uGrid', 'uint uCount', 'float uSpeed', 'float uGravity', 'float uTime']);
});

test('a rule this port can\'t run says why', () => {
  const bins = RULE.replace('uniform vec2', 'layout(std430, binding = 1) buffer CellCount { uint cellCount[]; };\nuniform vec2');
  assert.throws(() => translateCompute(bins, { stride: 1, width: 2 }), /neighbour bins/);
  assert.throws(() => translateCompute('void main(){}', { stride: 1, width: 2 }), /agent buffer/);
  assert.throws(() => translateCompute(RULE.replace('uniform float uTime;', 'uniform sampler3D uSceneSDF;'), { stride: 1, width: 2 }), /3D texture/);
  assert.equal(simSupport(parseHeader(FRAG()), RULE), null);
  assert.equal(simSupport(parseHeader(FRAG('"sim": "particles",')), RULE), null);
  assert.match(simSupport(parseHeader(FRAG('"sim": "flock",')), RULE), /"flock" simulations aren't in the browser port yet/);
  assert.match(simSupport(parseHeader(FRAG()), null), /rule\.comp hasn't been added/);
  assert.match(simSupport(parseHeader('/*@revuzz\n{ "kind": "simulate" }\n*/'), null), /no "compute"/);
  assert.equal(simSupport(parseHeader(FRAG('"sim": "pointcloud",')), RULE.replace('uniform float uTime;', 'uniform float uTime; uniform vec3 uCamPos; uniform sampler2D uSceneNormal; uniform int uHasScene;')), null);
  assert.equal(simSupport(parseHeader(FRAG('"sim": "scenecollide",')), RULE), null);
  assert.match(simSupport(parseHeader(FRAG('"sim": "scenecollide", "sdf": "scene_map.comp",')), RULE), /3D distance volume \(scene_map\.comp\)/);
  assert.deepEqual(Object.keys(SUBSTRATES), ['field', 'particles', 'pointcloud', 'scenecollide']);
  assert.equal(SUBSTRATES.scenecollide.stride, 3);
  assert.equal(SUBSTRATES.pointcloud.stride, 1);
});

test('a simulate layer\'s compute rule travels with its shader', () => {
  assert.deepEqual(headerFiles(FRAG()), ['rule.comp']);
  assert.deepEqual(headerFiles('no header'), []);
  assert.equal(classifyImport('rule.comp', '').kind, 'shader');
  const imp = { name: 'p', shaders: {}, text: JSON.stringify({ Layers: [{ Shader: 'pack/slime.frag', Kind: 'Simulate' }] }) };
  assert.deepEqual(addShaders(imp, { 'slime.frag': FRAG(), 'rule.comp': RULE, 'other.comp': 'x' }), ['slime.frag', 'rule.comp']);
  assert.deepEqual(addShaders(imp, { 'rule.comp': RULE + ' ' }), ['rule.comp']);          // added later, on its own

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'revuzzjs-sim-'));
  fs.mkdirSync(path.join(dir, 'shaders', 'pack'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'shaders', 'pack', 'slime.frag'), FRAG());
  fs.writeFileSync(path.join(dir, 'shaders', 'pack', 'rule.comp'), RULE);
  fs.writeFileSync(path.join(dir, 'p.revuzz'), imp.text);
  const p = readProject(path.join(dir, 'p.revuzz'));
  assert.deepEqual(Object.keys(p.shaders).sort(), ['rule.comp', 'slime.frag']);
  assert.deepEqual(p.missing, []);
  fs.rmSync(path.join(dir, 'shaders', 'pack', 'rule.comp'));
  assert.deepEqual(readProject(path.join(dir, 'p.revuzz')).missing, ['rule.comp']);
});
