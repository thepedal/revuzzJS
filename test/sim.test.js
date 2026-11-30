import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { translateCompute, simSupport, uniformsOf, SUBSTRATES, binGrid, binAgents, MAX_GRID_DIM, BUCKET_K, sdfBakeSource } from '../public/revuzz/sim.js';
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
  // A substrate with bins reads them from two textures; the rule may not write them.
  const binned = translateCompute(bins.replace('uint i = gl_GlobalInvocationID.x;', 'uint i = gl_GlobalInvocationID.x; uint n = cellCount[3]; s[0].w = float(n);'), { stride: 1, width: 2, bins: true });
  assert.match(binned, /uint n = _bin1\(uint\(3\)\);/);
  assert.match(binned, /uniform sampler2D _uCellCount;/);
  assert.match(binned, /_out0\.w = \(float\(n\)\);/);            // a write to one component keeps the rest
  assert.throws(() => translateCompute(bins.replace('uint i = gl_GlobalInvocationID.x;', 'uint i = gl_GlobalInvocationID.x; cellCount[0] = 1u;'), { stride: 1, width: 2, bins: true }), /writes cellCount/);
  assert.throws(() => translateCompute('void main(){}', { stride: 1, width: 2 }), /agent buffer/);
  assert.throws(() => translateCompute(RULE.replace('uniform float uTime;', 'uniform sampler3D uSceneSDF;'), { stride: 1, width: 2 }), /names no "sdf" file/);
  assert.equal(simSupport(parseHeader(FRAG()), RULE), null);
  assert.equal(simSupport(parseHeader(FRAG('"sim": "particles",')), RULE), null);
  assert.equal(simSupport(parseHeader(FRAG('"sim": "flock",')), RULE), null);
  assert.match(simSupport(parseHeader(FRAG('"sim": "cloth",')), RULE), /"cloth" simulations aren't in the browser port yet/);
  assert.match(simSupport(parseHeader(FRAG()), null), /rule\.comp hasn't been added/);
  assert.match(simSupport(parseHeader('/*@revuzz\n{ "kind": "simulate" }\n*/'), null), /no "compute"/);
  assert.equal(simSupport(parseHeader(FRAG('"sim": "pointcloud",')), RULE.replace('uniform float uTime;', 'uniform float uTime; uniform vec3 uCamPos; uniform sampler2D uSceneNormal; uniform int uHasScene;')), null);
  assert.equal(simSupport(parseHeader(FRAG('"sim": "scenecollide",')), RULE), null);
  // A layer with an "sdf" file needs it, and it has to hold a map(); its rule may then sample a 3D texture.
  const sdfHeader = parseHeader(FRAG('"sim": "scenecollide", "sdf": "scene_map.comp",')), sdfRule = RULE.replace('uniform float uTime;', 'uniform float uTime; uniform sampler3D uSceneSDF;');
  assert.match(simSupport(sdfHeader, sdfRule), /scene_map\.comp hasn't been added/);
  assert.match(simSupport(sdfHeader, sdfRule, 'float sd(vec3 p){ return 1.0; }'), /no float map\(vec3 p\)/);
  assert.equal(simSupport(sdfHeader, sdfRule, 'uniform float uBoxHalf;\nfloat map(vec3 p){ return length(p) - uBoxHalf; }'), null);
  const bake = sdfBakeSource('#version 460 core\n/*@revuzz { } */\nfloat map(vec3 p){ return p.y; }');
  assert.ok(!/#version|@revuzz/.test(bake));
  assert.match(bake, /_frag = vec4\(map\(p\), 0\.0, 0\.0, 0\.0\);/);
  assert.deepEqual(Object.keys(SUBSTRATES), ['field', 'particles', 'pointcloud', 'scenecollide', 'flock', 'fluid']);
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

test('neighbour bins match ReVuzz\'s grid sizing and a brute-force search', () => {
  // FlockField's defaults: a 6 unit box at radius 0.35 is 18 cells a side.
  assert.deepEqual(binGrid(3, 0.35), { half: 3, cell: 0.35, dim: 18, min: [-3, -3, -3] });
  assert.equal(binGrid(3, 0.01).dim, MAX_GRID_DIM);                       // a cell never shrinks below box / 32
  assert.equal(binGrid(3, 0.01).cell, 6 / MAX_GRID_DIM);
  assert.deepEqual(binGrid(1, 5, [1, 2, 3]), { half: 1, cell: 5, dim: 1, min: [0, 1, 2] });

  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const count = 400, g = binGrid(3, 0.6), pos = new Float32Array(count * 4);
  for (let i = 0; i < count * 4; i++) pos[i] = random() * 6.4 - 3.2;       // some outside the box: clamped to its edge cells
  const counts = new Float32Array(MAX_GRID_DIM ** 3).fill(9), bucket = new Float32Array(MAX_GRID_DIM ** 3 * BUCKET_K);
  binAgents(pos, count, g, counts, bucket);
  assert.equal(counts.slice(0, g.dim ** 3).reduce((a, b) => a + b), count);
  // Every pair within the radius is found by looking in the 27 cells around an agent.
  const cellOf = (i) => [0, 1, 2].map((a) => Math.min(g.dim - 1, Math.max(0, Math.floor((pos[i * 4 + a] - g.min[a]) / g.cell))));
  const inside = (i) => [0, 1, 2].every((a) => Math.abs(pos[i * 4 + a]) <= 3);
  for (let i = 0; i < count; i++) {
    if (!inside(i)) continue;
    const found = new Set(), c = cellOf(i);
    for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const n = [c[0] + dx, c[1] + dy, c[2] + dz];
      if (n.some((v) => v < 0 || v >= g.dim)) continue;
      const cell = n[0] + n[1] * g.dim + n[2] * g.dim * g.dim;
      for (let k = 0; k < Math.min(counts[cell], BUCKET_K); k++) found.add(bucket[cell * BUCKET_K + k]);
    }
    for (let j = 0; j < count; j++) {
      if (!inside(j)) continue;
      const d = Math.hypot(pos[i * 4] - pos[j * 4], pos[i * 4 + 1] - pos[j * 4 + 1], pos[i * 4 + 2] - pos[j * 4 + 2]);
      if (d <= 0.6) assert.ok(found.has(j), `agent ${j} is within reach of ${i}`);
    }
  }
  // A crowded cell keeps the first BUCKET_K and still counts them all.
  const crowd = new Float32Array(100 * 4);
  binAgents(crowd, 100, binGrid(1, 1), counts, bucket);
  const at = 1 + 2 + 4;                                                    // the origin, in a 2 cell grid
  assert.equal(counts[at], 100);
  assert.deepEqual([...bucket.slice(at * BUCKET_K, at * BUCKET_K + 3)], [0, 1, 2]);
});
