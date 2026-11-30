// Simulate layers: ReVuzz's GPU agent simulations (Render/SimField.cs, ParticleField.cs and the
// "compute" shader a simulate layer's header names), in WebGL2.
//
// ReVuzz keeps the agents in a shader storage buffer and advances them with a compute shader. WebGL2
// has neither, so here the agents live in float textures (one texel an agent, one texture for each
// vec4 of its state) and the compute rule is rewritten into a fragment shader that draws the next
// state: translateCompute() below. The rule's own code is kept as written; only its plumbing changes:
//
//   layout(std430, binding = 0) buffer X { vec4 s[]; };   ->  the agent textures
//   s[expr]                                                ->  a read of the previous state
//   s[expr] = value;                                       ->  this agent's next state
//   gl_GlobalInvocationID.x                                ->  this texel's agent number
//
// That fits a rule that writes only its own agent, which is how ReVuzz's rules are written. A rule
// reads the state from before this frame's step, where a compute shader can see other agents half
// updated. The deposit and fade passes are ReVuzz's, with the buffer fetch swapped for a texture fetch.
//
// Flock and fluid rules also look up their neighbours in a grid of bins that ReVuzz fills with a
// compute pass and atomic counters. Here the agents' positions are read back and binned in
// JavaScript (binAgents), and the rule reads the counts and buckets from two textures.
//
// A layer whose header names an "sdf" file senses a 3D distance volume (SdfVolume.cs): the file's
// map(p) is evaluated at every voxel of a 128 cubed texture, one slice a draw, and the rule samples
// it as uSceneSDF.
//
// translateCompute and simSupport touch no DOM or three.js, so they can be unit tested in Node.

// The substrates ported so far, by the header's "sim" key ('' is the default, physarum's field), with
// the vec4s of state per agent and the defaults ReVuzz's substrate uses for a param the layer lacks.
export const SUBSTRATES = {
  field: { stride: 1, defaults: { uDeposit: 1, uDecay: 0.9, uSenseAngle: 0.4, uSenseDist: 9, uTurn: 0.4, uSpeed: 1 } },
  particles: { stride: 2, defaults: { uSpeed: 1, uGravity: 0.05, uDrag: 0.01, uSwirl: 0, uSwirlScale: 0.03, uEmit: 1, uLife: 110,
    uEmitSpeed: 3.2, uSpread: 0.45, uEmitX: 0.5, uEmitY: 0.12, uEmitDir: 1.5708, uDeposit: 1, uDecay: 0.9, uPointSize: 3 } },
  // PointCloudField.cs: an agent is a point in the world (pos.xyz, attr), and the deposit draws it
  // through the scene camera. The rule's own knobs are whatever float params the layer declares.
  pointcloud: { stride: 1, camera: true, defaults: { uDeposit: 0.12, uDecay: 0.6, uPointSize: 6, uSizeByDepth: 1 } },
  // SceneCollisionField.cs: (pos.xyz, age) (vel.xyz, life) (settled, attr, seed, spare). The rule
  // integrates the agents and settles them where they meet the geometry the camera sees.
  scenecollide: { stride: 3, camera: true, defaults: { uDeposit: 0.14, uDecay: 0.55, uPointSize: 6, uSizeByDepth: 1, uOcclude: 1 } },
  // FlockField.cs: (pos.xyz, _) (vel.xyz, _), with the neighbour bins.
  flock: { stride: 2, camera: true, bins: true, defaults: { uWorldSize: 3, uRadius: 0.35, uVmax: 0.06, uDeposit: 0.14, uDecay: 0.6, uPointSize: 5, uSizeByDepth: 1 } },
  // FluidField.cs: (pos.xyz, density) (vel.xyz, pressure) (force.xyz, _), with the neighbour bins. The
  // rule runs three times a frame: density, force, integrate (uPass 0, 1, 2).
  fluid: { stride: 3, camera: true, bins: true, passes: 3, defaults: { uWorldSize: 3, uRadius: 1, uVmax: 2, uDeposit: 0.14, uDecay: 0.55, uPointSize: 5, uSizeByDepth: 1 } },
};
export const MAX_GRID_DIM = 32, BUCKET_K = 48;                 // the bin grid's fixed size, as FlockField's
const COUNT_W = 256, BUCKET_W = 2048;                          // the width of the two bin textures

// The bin grid for this frame (FlockField.Step's sizing): a cell is never smaller than the radius, so
// a rule that looks in the 27 cells around an agent sees every neighbour within it.
export function binGrid(worldSize, radius, center = [0, 0, 0]) {
  const half = Math.max(0.01, worldSize);
  const cell = Math.max(radius, 2 * half / MAX_GRID_DIM);
  const dim = Math.min(MAX_GRID_DIM, Math.max(1, Math.ceil(2 * half / cell)));
  return { half, cell, dim, min: center.map((c) => c - half) };
}

// Fill the bins: positions is the agents' first vec4s (x, y, z, _), counts gets how many agents fell
// in each cell, bucket the first BUCKET_K of their numbers (the rest are dropped, a density cap).
export function binAgents(positions, count, grid, counts, bucket) {
  const { dim, cell, min } = grid, top = dim - 1;
  counts.fill(0, 0, dim * dim * dim);
  const clampCell = (v) => Math.min(top, Math.max(0, Math.floor(v)));
  for (let i = 0; i < count; i++) {
    const x = positions[i * 4], y = positions[i * 4 + 1], z = positions[i * 4 + 2];
    if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) continue;
    const c = clampCell((x - min[0]) / cell) + clampCell((y - min[1]) / cell) * dim + clampCell((z - min[2]) / cell) * dim * dim;
    const slot = counts[c]++;
    if (slot < BUCKET_K) bucket[c * BUCKET_K + slot] = i;
  }
}
export const DEFAULT_AGENTS = 262144, DEFAULT_GRID = 512;      // Layer.DefaultAgents / DefaultGrid

const substrateOf = (header) => SUBSTRATES[String(header.sim || 'field').toLowerCase()] ?? null;

export const SDF_RES = 128;                                    // SdfVolume.Res

// The fragment shader that draws one slice of the distance volume from an authored map(p).
export function sdfBakeSource(mapSrc) {
  const body = mapSrc.replace(/^\s*#version[^\n]*\n/m, '').replace(/\/\*@revuzz[\s\S]*?\*\//, '');
  return `precision highp float;\nprecision highp int;
uniform vec3 uFieldMin; uniform vec3 uFieldSize; uniform int uRes; uniform float uTime; uniform float _uSlice;
out vec4 _frag;
${body}
void main(){
  vec3 p = uFieldMin + vec3(gl_FragCoord.xy, _uSlice + 0.5) / float(uRes) * uFieldSize;
  _frag = vec4(map(p), 0.0, 0.0, 0.0);
}
`;
}

// Can this simulate layer be played? Returns null if so, else why not. sdfSrc: the header's "sdf"
// file, if it names one.
export function simSupport(header, computeSrc, sdfSrc = null) {
  if (!header.compute) return 'its header names no "compute" shader';
  if (!substrateOf(header)) return `"${header.sim}" simulations aren't in the browser port yet`;
  if (header.sdf && sdfSrc == null) return `${header.sdf} hasn't been added`;
  if (header.sdf && !/\bfloat\s+map\s*\(\s*vec3\b/.test(sdfSrc)) return `${header.sdf} has no float map(vec3 p)`;
  if (computeSrc == null) return `${header.compute} hasn't been added`;
  try { translateCompute(computeSrc, { stride: substrateOf(header).stride, width: 2, bins: !!substrateOf(header).bins, sdf: !!header.sdf }); } catch (e) { return `${header.compute}: ${e.message}`; }
  return null;
}

const BUFFER = /layout\s*\(\s*std430\s*,\s*binding\s*=\s*(\d+)\s*\)\s*buffer\s+\w+\s*\{\s*(\w+)\s+(\w+)\s*\[\s*\]\s*;\s*\}\s*;/g;
const BIN_FETCH = { 1: ['_uCellCount', COUNT_W], 2: ['_uCellBucket', BUCKET_W] };      // binding -> texture, width

// The uniforms a shader declares: [{ type, name }].
export function uniformsOf(src) {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const out = [];
  for (const m of code.matchAll(/\buniform\s+(\w+)\s+([^;]+);/g)) {
    for (const part of m[2].split(',')) { const name = part.trim().split(/[\s[]/)[0]; if (name) out.push({ type: m[1], name }); }
  }
  return out;
}

// A compute update rule -> the body of a GLSL ES 3.00 fragment shader that draws every agent's next
// state. stride: vec4s per agent. width: the agent textures' width in texels. bins: the substrate has
// neighbour bins (uint buffers at bindings 1 and 2: counts and buckets), which the rule may read.
// sdf: the layer has a distance volume, which the rule may sample as a sampler3D.
// Throws if the rule uses something this translation doesn't cover.
export function translateCompute(src, { stride, width, bins = false, sdf = false }) {
  let code = src.replace(/^\s*#version[^\n]*\n/, '');
  const buffers = [...code.matchAll(BUFFER)];
  const agents = buffers.find((b) => b[1] === '0');
  if (!agents || agents[2] !== 'vec4') throw new Error('no vec4 agent buffer at binding 0');
  const others = buffers.filter((b) => b !== agents);
  if (others.length && !bins) throw new Error('it uses more than the agent buffer (neighbour bins), which this kind of simulation does not have');
  for (const b of others) if (!BIN_FETCH[b[1]] || b[2] !== 'uint') throw new Error(`it uses a buffer at binding ${b[1]} that the browser port does not have`);
  const bare = code.replace(/\/\/.*$/gm, '');
  if (/\b(imageStore|imageLoad|atomic\w+)\b/.test(bare)) throw new Error('it uses images or atomics, which the browser port does not have');
  if (!sdf && /\bsampler3D\b/.test(bare)) throw new Error('it samples a 3D texture, but its header names no "sdf" file to fill one');
  const name = agents[3];
  code = code.replace(BUFFER, '')
    .replace(/layout\s*\(\s*local_size_x[^)]*\)\s*in\s*;/, '')
    .replace(/layout\s*\(\s*binding\s*=\s*\d+\s*\)\s*/g, '')
    // Writes first (an assignment, not ==; to the whole vec4 or to some of its components), then
    // every other use is a read.
    .replace(new RegExp(`\\b${name}\\s*\\[([^\\]]*)\\]\\s*=(?!=)\\s*([^;]*);`, 'g'), '_wr(uint($1), $2);')
    .replace(new RegExp(`\\b${name}\\s*\\[([^\\]]*)\\]\\s*\\.([xyzwrgba]{1,4})\\s*=(?!=)\\s*([^;]*);`, 'g'), (_, at, part, value) =>
      `{ uint _k = uint(${at}) % ${stride}u; ${[...Array(stride).keys()].map((k) => `if (_k == ${k}u) _out${k}.${part} = (${value});`).join(' ')} }`)
    .replace(new RegExp(`\\b${name}\\s*\\[([^\\]]*)\\]`, 'g'), '_rd(uint($1))')
    .replace(/\bgl_GlobalInvocationID\.x\b/g, '_gid')
    .replace(/\bvoid\s+main\s*\(\s*(void)?\s*\)/, 'void _rule()');
  for (const b of others) {
    if (new RegExp(`\\b${b[3]}\\s*\\[[^\\]]*\\]\\s*=(?!=)`).test(code)) throw new Error(`it writes ${b[3]}, which only the engine fills`);
    code = code.replace(new RegExp(`\\b${b[3]}\\s*\\[([^\\]]*)\\]`, 'g'), `_bin${b[1]}(uint($1))`);
  }
  if (/\bgl_(GlobalInvocationID|LocalInvocationID|WorkGroupID|NumWorkGroups)\b/.test(code)) throw new Error('it uses a compute built-in other than gl_GlobalInvocationID.x');
  const ks = [...Array(stride).keys()];
  const head = [
    'precision highp float;', 'precision highp int;', 'precision highp sampler2D;', 'precision highp sampler3D;',
    '#define REVUZZ_WEBGL2 1',
    ...ks.map((k) => `uniform sampler2D _uAgent${k};`),
    ...ks.map((k) => `layout(location = ${k}) out vec4 _out${k};`),
    'uniform uint _uAgentCount;',
    'uint _gid;',
    ...others.map((b) => { const [tex, w] = BIN_FETCH[b[1]];
      return `uniform sampler2D ${tex};\nuint _bin${b[1]}(uint i){ return uint(texelFetch(${tex}, ivec2(int(i % ${w}u), int(i / ${w}u)), 0).r + 0.5); }`; }),
    `vec4 _rd(uint idx){ uint a = idx / ${stride}u; uint k = idx - a * ${stride}u; ivec2 tc = ivec2(int(a % ${width}u), int(a / ${width}u));`,
    ...ks.slice(1).map((k) => `  if (k == ${k}u) return texelFetch(_uAgent${k}, tc, 0);`),
    '  return texelFetch(_uAgent0, tc, 0); }',
    `void _wr(uint idx, vec4 v){ uint k = idx % ${stride}u;`,
    ...ks.map((k) => `  if (k == ${k}u) _out${k} = v;`),
    '}',
  ].join('\n');
  const tail = [
    'void main(){',
    `  _gid = uint(gl_FragCoord.y) * ${width}u + uint(gl_FragCoord.x);`,
    ...ks.map((k) => `  _out${k} = _rd(_gid * ${stride}u + ${k}u);`),      // an agent the rule leaves alone keeps its state
    '  if (_gid < _uAgentCount) _rule();',
    '}',
  ].join('\n');
  return `${head}\n${code}\n${tail}\n`;
}

// ---- in the page --------------------------------------------------------------------------------

const QUAD_VERT = `in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const ES = 'precision highp float;\nprecision highp int;\nprecision highp sampler2D;\n';

// The engine's own passes (each substrate's fade and deposit), with the agent fetch from a texture.
const fetchAgent = (k, width) => `texelFetch(uAgent${k}, ivec2(gl_VertexID % ${width}, gl_VertexID / ${width}), 0)`;
const PASSES = {
  field: (width) => ({
    // 3x3 box blur of the trail, wrapped as a torus, times the decay.
    fade: `${ES}in vec2 vUv; out vec4 frag; uniform sampler2D uTrail; uniform vec2 uGrid; uniform float uDecay;
void main(){
  vec2 texel = 1.0 / uGrid; float sum = 0.0;
  for (int dy = -1; dy <= 1; ++dy) for (int dx = -1; dx <= 1; ++dx) sum += texture(uTrail, fract(vUv + vec2(dx, dy) * texel)).r;
  frag = vec4((sum / 9.0) * uDecay, 0.0, 0.0, 1.0);
}`,
    depositVert: `${ES}uniform sampler2D uAgent0; uniform vec2 uGrid;
void main(){
  vec2 pos = ${fetchAgent(0, width)}.xy;
  gl_Position = vec4((pos / uGrid) * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 1.0;
}`,
    depositFrag: `${ES}out vec4 frag; uniform float uDeposit;
void main(){ frag = vec4(uDeposit, 0.0, 0.0, 0.0); }`,
  }),
  particles: (width) => ({
    fade: `${ES}in vec2 vUv; out vec4 frag; uniform sampler2D uTrail; uniform float uDecay;
void main(){ frag = texture(uTrail, vUv) * uDecay; }`,
    depositVert: `${ES}uniform sampler2D uAgent0; uniform sampler2D uAgent1; uniform vec2 uGrid; uniform float uPointSize;
out float vHeat;
void main(){
  vec4 s0 = ${fetchAgent(0, width)};
  vec4 s1 = ${fetchAgent(1, width)};
  float age = s1.x, life = max(s1.y, 1.0);
  float heat = clamp(1.0 - age / life, 0.0, 1.0);
  vHeat = heat;
  gl_Position = vec4((s0.xy / uGrid) * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = mix(1.0, uPointSize, heat);
}`,
    depositFrag: `${ES}in float vHeat; out vec4 frag; uniform float uDeposit;
void main(){
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float bright = uDeposit * vHeat * (1.0 - r2);
  frag = vec4(bright, bright * vHeat, 0.0, 0.0);
}`,
  }),
  pointcloud: (width) => ({
    fade: `${ES}in vec2 vUv; out vec4 frag; uniform sampler2D uTrail; uniform float uDecay;
void main(){ frag = texture(uTrail, vUv) * uDecay; }`,
    // The point's world position through the scene camera, with the frame's aspect folded in so the
    // square field holds the whole picture. A hidden point (.w < 0) or one behind the camera is clipped.
    depositVert: `${ES}uniform sampler2D uAgent0;
uniform vec3 uCamPos, uCamRight, uCamUp, uCamForward;
uniform float uCamFov, uAspect, uPointSize, uSizeByDepth;
out float vDepth;
void main(){
  vec4 a = ${fetchAgent(0, width)};
  if (a.w < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; vDepth = 0.0; return; }
  vec3 rel = a.xyz - uCamPos;
  float zc = dot(rel, uCamForward);
  if (zc <= 1e-3) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; vDepth = 0.0; return; }
  float focal = 1.0 / tan(0.5 * uCamFov);
  float ndcx = (dot(rel, uCamRight) / zc) * focal / max(uAspect, 0.05);
  float ndcy = (dot(rel, uCamUp) / zc) * focal;
  gl_Position = vec4(ndcx, ndcy, 0.0, 1.0);
  vDepth = clamp(1.0 / zc, 0.0, 1.0);
  gl_PointSize = mix(1.0, uPointSize, mix(1.0, vDepth, clamp(uSizeByDepth, 0.0, 1.0)));
}`,
    depositFrag: `${ES}in float vDepth; out vec4 frag; uniform float uDeposit;
void main(){
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float b = uDeposit * (1.0 - r2);
  frag = vec4(b, b * vDepth, 0.0, 0.0);
}`,
  }),
  scenecollide: (width) => ({
    fade: `${ES}in vec2 vUv; out vec4 frag; uniform sampler2D uTrail; uniform float uDecay;
void main(){ frag = texture(uTrail, vUv) * uDecay; }`,
    // As pointcloud's, for a living agent, carrying the key the rule recorded (a2.y) and fading a
    // point that sits behind the visible surface along its view ray (uOcclude).
    depositVert: `${ES}uniform sampler2D uAgent0; uniform sampler2D uAgent1; uniform sampler2D uAgent2;
uniform vec3 uCamPos, uCamRight, uCamUp, uCamForward;
uniform float uCamFov, uAspect, uPointSize, uSizeByDepth;
uniform sampler2D uSceneNormal; uniform int uHasScene; uniform float uOcclude;
out float vDepth; out float vAttr; out float vOcc;
void main(){
  vec4 a0 = ${fetchAgent(0, width)};
  vec4 a1 = ${fetchAgent(1, width)};
  vec4 a2 = ${fetchAgent(2, width)};
  float age = a0.w, life = max(a1.w, 1e-4);
  if (age >= life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; vDepth = 0.0; vAttr = 0.0; vOcc = 0.0; return; }
  vec3 rel = a0.xyz - uCamPos;
  float zc = dot(rel, uCamForward);
  if (zc <= 1e-3) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; vDepth = 0.0; vAttr = 0.0; vOcc = 0.0; return; }
  float focal = 1.0 / tan(0.5 * uCamFov);
  float ndcx = (dot(rel, uCamRight) / zc) * focal / max(uAspect, 0.05);
  float ndcy = (dot(rel, uCamUp) / zc) * focal;
  gl_Position = vec4(ndcx, ndcy, 0.0, 1.0);
  vDepth = clamp(1.0 / zc, 0.0, 1.0);
  vAttr = clamp(a2.y, 0.0, 1.0);
  gl_PointSize = mix(1.0, uPointSize, mix(1.0, vDepth, clamp(uSizeByDepth, 0.0, 1.0)));
  const float kBias = 0.03;
  const float kBand = 0.12;
  vOcc = 1.0;
  if (uOcclude > 0.0 && uHasScene == 1) {
    vec2 uv = vec2(ndcx, ndcy) * 0.5 + 0.5;
    if (all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)))) {
      float tScene = textureLod(uSceneNormal, uv, 0.0).a;
      if (tScene > 0.0) {
        float behind = length(rel) - tScene;
        vOcc = 1.0 - uOcclude * smoothstep(0.0, kBand, behind - kBias);
      }
    }
  }
}`,
    depositFrag: `${ES}in float vDepth; in float vAttr; in float vOcc; out vec4 frag; uniform float uDeposit;
void main(){
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float b = uDeposit * (1.0 - r2) * vOcc;
  frag = vec4(b, b * vAttr, 0.0, 0.0);
}`,
  }),
  flock: (width) => SWARM(width),
  fluid: (width) => SWARM(width),
};
// Flock and fluid share a deposit: the point through the camera, keyed by its speed over uVmax.
function SWARM(width) {
  return {
    fade: `${ES}in vec2 vUv; out vec4 frag; uniform sampler2D uTrail; uniform float uDecay;
void main(){ frag = texture(uTrail, vUv) * uDecay; }`,
    depositVert: `${ES}uniform sampler2D uAgent0; uniform sampler2D uAgent1;
uniform vec3 uCamPos, uCamRight, uCamUp, uCamForward;
uniform float uCamFov, uAspect, uPointSize, uSizeByDepth, uVmax;
out float vDepth; out float vAttr;
void main(){
  vec3 pos = ${fetchAgent(0, width)}.xyz;
  vec3 vel = ${fetchAgent(1, width)}.xyz;
  vec3 rel = pos - uCamPos;
  float zc = dot(rel, uCamForward);
  if (zc <= 1e-3) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; vDepth = 0.0; vAttr = 0.0; return; }
  float focal = 1.0 / tan(0.5 * uCamFov);
  float ndcx = (dot(rel, uCamRight) / zc) * focal / max(uAspect, 0.05);
  float ndcy = (dot(rel, uCamUp) / zc) * focal;
  gl_Position = vec4(ndcx, ndcy, 0.0, 1.0);
  vDepth = clamp(1.0 / zc, 0.0, 1.0);
  vAttr = clamp(length(vel) / max(uVmax, 1e-4), 0.0, 1.0);
  gl_PointSize = mix(1.0, uPointSize, mix(1.0, vDepth, clamp(uSizeByDepth, 0.0, 1.0)));
}`,
    depositFrag: `${ES}in float vDepth; in float vAttr; out vec4 frag; uniform float uDeposit;
void main(){
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float b = uDeposit * (1.0 - r2);
  frag = vec4(b, b * vAttr, 0.0, 0.0);
}`,
  };
}

// Each agent's starting state, as each substrate's Seed lays it out: [Float32Array per vec4].
function seed(kind, count, width, height, grid, random) {
  const data = [...Array(SUBSTRATES[kind].stride)].map(() => new Float32Array(width * height * 4));
  const side = Math.ceil(Math.cbrt(count)), spacing = 0.5, half = 0.5 * (side - 1) * spacing;      // the fluid's block
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    if (kind === 'flock') {                                                   // anywhere in a box, drifting slowly
      data[0].set([random() * 2 - 1, random() * 2 - 1, random() * 2 - 1, 0], o);
      data[1].set([(random() - 0.5) * 0.02, (random() - 0.5) * 0.02, (random() - 0.5) * 0.02, 0], o);
      continue;
    }
    if (kind === 'fluid') {                                                   // a cube lattice at the rest spacing, at rest
      const at = [i % side, Math.floor(i / side) % side, Math.floor(i / (side * side))];
      data[0].set([...at.map((n) => n * spacing - half + (random() - 0.5) * 0.02), 0], o);
      continue;
    }
    if (kind === 'pointcloud') {                                              // in the unit ball, with a random attribute
      let x, y, z;
      do { x = random() * 2 - 1; y = random() * 2 - 1; z = random() * 2 - 1; } while (x * x + y * y + z * z > 1);
      data[0].set([x, y, z, random()], o);
      continue;
    }
    if (kind === 'scenecollide') {                                            // every agent dead, so uEmit is the birth control
      data[0].set([random() * 2 - 1, random() * 2 - 1, random() * 2 - 1, 1e9], o);
      data[1][o + 3] = 1;                                                     // life
      data[2][o + 2] = random();                                              // seed
      continue;
    }
    data[0][o] = random() * grid; data[0][o + 1] = random() * grid;
    if (kind === 'field') data[0][o + 2] = random() * Math.PI * 2;             // heading
    else { data[1][o] = 1e9; data[1][o + 1] = 1; data[1][o + 2] = random(); }   // age (starts dead), life, seed
  }
  return data;
}

// env: { THREE, renderer, vertex } from the stack. header: the display shader's. computeSrc: the rule.
// Returns { field (the texture the display shader reads as uField), step({ time, v }), dispose(), info }.
export function createSim(env, header, computeSrc, tag = 'sim', random = Math.random, sdfSrc = null) {
  const { THREE, renderer } = env;
  const kind = String(header.sim || 'field').toLowerCase(), sub = SUBSTRATES[kind];
  const count = Math.max(1, header.agents > 0 ? header.agents : DEFAULT_AGENTS);
  const grid = Math.max(16, header.grid > 0 ? header.grid : DEFAULT_GRID);
  const width = Math.min(2048, 2 ** Math.ceil(Math.log2(Math.sqrt(count)))), height = Math.ceil(count / width);
  const ks = [...Array(sub.stride).keys()];

  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  // Points with no data of their own: the vertex shader finds each agent by gl_VertexID.
  const cloud = new THREE.BufferGeometry();
  cloud.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count), 1));
  cloud.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);       // nothing to measure: three only wants one to exist
  const points = new THREE.Points(cloud);
  points.frustumCulled = false;
  scene.add(quad, points);
  const mat = (vertexShader, fragmentShader, uniforms, opts = {}) => new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader, fragmentShader: `${fragmentShader}\n// revuzz-layer: ${tag}\n`, uniforms,
    depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...opts });
  const run = (object, material, rt, slice = 0) => {
    quad.visible = object === quad; points.visible = object === points;
    object.material = material;
    renderer.setRenderTarget(rt, slice);
    renderer.render(scene, camera);
  };

  const agentTarget = () => new THREE.WebGLRenderTarget(width, height, { count: sub.stride, type: THREE.FloatType, format: THREE.RGBAFormat,
    depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const trailTarget = () => new THREE.WebGLRenderTarget(grid, grid, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping });
  let agents = [agentTarget(), agentTarget()], trail = [trailTarget(), trailTarget()];
  for (const t of trail) { renderer.setRenderTarget(t); renderer.setClearColor(0x000000, 1); renderer.clear(true, false, false); }

  // Seed: upload the starting state and draw it into the first agent target.
  const seeds = seed(kind, count, width, height, grid, random).map((d) => {
    const t = new THREE.DataTexture(d, width, height, THREE.RGBAFormat, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
    return t;
  });
  const seedMat = mat(QUAD_VERT, `${ES}${ks.map((k) => `uniform sampler2D uSeed${k}; layout(location = ${k}) out vec4 o${k};`).join('\n')}
void main(){ ivec2 tc = ivec2(gl_FragCoord.xy); ${ks.map((k) => `o${k} = texelFetch(uSeed${k}, tc, 0);`).join(' ')} }`,
    Object.fromEntries(ks.map((k) => [`uSeed${k}`, { value: seeds[k] }])));
  run(quad, seedMat, agents[0]);
  seedMat.dispose(); for (const t of seeds) t.dispose();

  // The rule. Its float uniforms are the layer's params (or the substrate's default for one the
  // layer doesn't declare); the rest are set here each step.
  const declared = uniformsOf(computeSrc);
  const uRule = { _uAgentCount: { value: count }, uGrid: { value: new THREE.Vector2(grid, grid) }, uCount: { value: count },
    uTrail: { value: null }, uTime: { value: 0 } };
  // The scene camera, shared with the deposit; a rule may also read the geometry's normals.
  const uCam = { uCamPos: { value: new THREE.Vector3() }, uCamRight: { value: new THREE.Vector3(1, 0, 0) }, uCamUp: { value: new THREE.Vector3(0, 1, 0) },
    uCamForward: { value: new THREE.Vector3(0, 0, 1) }, uCamFov: { value: 1 }, uAspect: { value: 1 } };
  const uScene = { uSceneNormal: { value: null }, uHasScene: { value: 0 } };
  if (sub.camera) Object.assign(uRule, uCam, uScene, { uHasField: { value: 0 } });
  // The neighbour bins: two textures refilled from the agents' positions every step.
  let bins = null;
  if (sub.bins) {
    const cells = MAX_GRID_DIM ** 3, gl = renderer.getContext();
    const binTexture = (data, w) => {
      const t = new THREE.DataTexture(data, w, data.length / w, THREE.RedFormat, THREE.FloatType);
      t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
      renderer.initTexture(t);
      return t;
    };
    const counts = new Float32Array(cells), bucket = new Float32Array(cells * BUCKET_K);
    bins = { counts, bucket, positions: new Float32Array(width * height * 4), countTex: binTexture(counts, COUNT_W), bucketTex: binTexture(bucket, BUCKET_W),
      // Send only the rows the grid uses this frame.
      upload(tex, data, w, used) {
        const rows = Math.max(1, Math.ceil(used / w));
        renderer.state.bindTexture(gl.TEXTURE_2D, renderer.properties.get(tex).__webglTexture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, rows, gl.RED, gl.FLOAT, data.subarray(0, w * rows));
      } };
    Object.assign(uRule, { _uCellCount: { value: bins.countTex }, _uCellBucket: { value: bins.bucketTex }, uGridDim: { value: 1 }, uCellSize: { value: 1 },
      uGridMin: { value: new THREE.Vector3() }, uBucketK: { value: BUCKET_K }, uCenter: { value: new THREE.Vector3() } });
    if (sub.passes) Object.assign(uRule, { uBoxHalf: { value: 1 }, uPass: { value: 0 } });      // the fluid's
  }
  // The distance volume: map(p) drawn into a 3D texture a slice at a time, when its inputs change.
  let sdf = null;
  if (header.sdf && sdfSrc != null) {
    const volume = new THREE.WebGL3DRenderTarget(SDF_RES, SDF_RES, SDF_RES, { format: THREE.RedFormat, type: THREE.HalfFloatType, depthBuffer: false });
    volume.texture.minFilter = volume.texture.magFilter = THREE.LinearFilter;
    volume.texture.wrapS = volume.texture.wrapT = volume.texture.wrapR = THREE.ClampToEdgeWrapping;
    volume.texture.generateMipmaps = false;
    const uBake = { uFieldMin: { value: new THREE.Vector3() }, uFieldSize: { value: new THREE.Vector3() }, uRes: { value: SDF_RES }, uTime: { value: 0 }, _uSlice: { value: 0 } };
    const bakeKnobs = uniformsOf(sdfSrc).filter((u) => u.type === 'float' && !(u.name in uBake));
    for (const u of bakeKnobs) uBake[u.name] = { value: 0 };
    sdf = { volume, uBake, bakeKnobs, bake: mat(QUAD_VERT, sdfBakeSource(sdfSrc), uBake), animated: /\buTime\b/.test(sdfSrc.replace(/\/\/.*$/gm, '')), key: null };
    Object.assign(uRule, { uSceneSDF: { value: volume.texture }, uFieldMin: uBake.uFieldMin, uFieldSize: uBake.uFieldSize, uSdfRes: { value: SDF_RES } });
    if (uRule.uHasField) uRule.uHasField.value = 1; else uRule.uHasField = { value: 1 };
  }
  for (const k of ks) uRule[`_uAgent${k}`] = { value: null };
  const knobs = declared.filter((u) => u.type === 'float' && !(u.name in uRule));
  for (const u of knobs) uRule[u.name] = { value: sub.defaults[u.name] ?? 0 };
  const update = mat(QUAD_VERT, translateCompute(computeSrc, { stride: sub.stride, width, bins: !!sub.bins, sdf: !!header.sdf }), uRule);

  const passes = PASSES[kind](width);
  const uFade = { uTrail: { value: null }, uGrid: uRule.uGrid, uDecay: { value: 0.9 } };
  const fade = mat(env.vertex, passes.fade, uFade);
  const uDeposit = { uGrid: uRule.uGrid, uDeposit: { value: 1 }, uPointSize: { value: 3 }, uSizeByDepth: { value: 1 }, uOcclude: { value: 1 }, uVmax: { value: 1 }, ...uCam, ...uScene };
  for (const k of ks) uDeposit[`uAgent${k}`] = { value: null };
  const deposit = mat(passes.depositVert, passes.depositFrag, uDeposit, { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor });

  return {
    info: `${kind} simulation${header.sdf ? ' with a distance volume' : ''}, ${count} agents on a ${grid}×${grid} field`,
    get field() { return trail[0].texture; },
    // v(name, fallback): the layer's live param. time: wall-clock seconds. For a camera substrate,
    // cam: the scene camera's basis ({ position, right, up, forward, fov }), aspect: the frame's, and
    // sceneNormal: the geometry's normal+distance texture so far this frame (null if none).
    step({ time, v, cam, aspect = 1, sceneNormal = null }) {
      const val = (name) => v(name, sub.defaults[name] ?? 0);
      if (sub.camera && cam) {
        uCam.uCamPos.value.fromArray(cam.position); uCam.uCamRight.value.fromArray(cam.right);
        uCam.uCamUp.value.fromArray(cam.up); uCam.uCamForward.value.fromArray(cam.forward);
        uCam.uCamFov.value = cam.fov; uCam.uAspect.value = aspect;
        uScene.uSceneNormal.value = sceneNormal; uScene.uHasScene.value = sceneNormal ? 1 : 0;
      }
      // 1. the rule: every agent's next state, from the current trail
      for (const u of knobs) uRule[u.name].value = val(u.name);
      uRule.uTime.value = time;
      uRule.uTrail.value = trail[0].texture;
      if (bins) {
        const center = [v('uCenterX', 0), v('uCenterY', 0), v('uCenterZ', 0)];
        const g = binGrid(val('uWorldSize'), val('uRadius'), center), cells = g.dim ** 3;
        renderer.readRenderTargetPixels(agents[0], 0, 0, width, height, bins.positions);
        binAgents(bins.positions, count, g, bins.counts, bins.bucket);
        bins.upload(bins.countTex, bins.counts, COUNT_W, cells);
        bins.upload(bins.bucketTex, bins.bucket, BUCKET_W, cells * BUCKET_K);
        uRule.uGridDim.value = g.dim; uRule.uCellSize.value = g.cell; uRule.uGridMin.value.fromArray(g.min);
        uRule.uCenter.value.fromArray(center);
        if (sub.passes) uRule.uBoxHalf.value = g.half;
      }
      if (sdf) {
        // The box is centred on the origin with half-extent uFieldHalf. Redraw the volume only when
        // something it depends on has changed.
        const fh = Math.max(0.1, v('uFieldHalf', 3));
        for (const u of sdf.bakeKnobs) sdf.uBake[u.name].value = v(u.name, 0);
        const key = [fh, sdf.animated ? time : 0, ...sdf.bakeKnobs.map((u) => sdf.uBake[u.name].value)].join(',');
        if (key !== sdf.key) {
          sdf.key = key;
          sdf.uBake.uFieldMin.value.setScalar(-fh); sdf.uBake.uFieldSize.value.setScalar(2 * fh); sdf.uBake.uTime.value = time;
          for (let z = 0; z < SDF_RES; z++) { sdf.uBake._uSlice.value = z; sdf.bake.uniformsNeedUpdate = true; run(quad, sdf.bake, sdf.volume, z); }
        }
      }
      for (let pass = 0; pass < (sub.passes ?? 1); pass++) {
        if (sub.passes) uRule.uPass.value = pass;
        for (const k of ks) uRule[`_uAgent${k}`].value = agents[0].textures[k];
        run(quad, update, agents[1]);
        agents = [agents[1], agents[0]];
      }
      // 2. fade (and for the field, diffuse) the trail into the other buffer
      uFade.uTrail.value = trail[0].texture; uFade.uDecay.value = val('uDecay');
      run(quad, fade, trail[1]);
      // 3. deposit: every agent adds to it as a point
      uDeposit.uDeposit.value = val('uDeposit'); uDeposit.uPointSize.value = val('uPointSize'); uDeposit.uSizeByDepth.value = val('uSizeByDepth'); uDeposit.uOcclude.value = val('uOcclude'); uDeposit.uVmax.value = val('uVmax');
      for (const k of ks) uDeposit[`uAgent${k}`].value = agents[0].textures[k];
      const keep = renderer.autoClear;
      renderer.autoClear = false;
      run(points, deposit, trail[1]);
      renderer.autoClear = keep;
      trail = [trail[1], trail[0]];
    },
    dispose() {
      for (const t of [...agents, ...trail]) t.dispose();
      update.dispose(); fade.dispose(); deposit.dispose(); cloud.dispose(); quad.geometry.dispose();
      bins?.countTex.dispose(); bins?.bucketTex.dispose(); sdf?.volume.dispose(); sdf?.bake.dispose();
    },
  };
}
