// The demo in examples/rebuzz-demo: the project and the ReBuzz song must stay in step, so every
// source the project maps is an address the song's machines send.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHeader } from '../public/revuzz/glsl.js';
import { parseProject } from '../public/revuzz/project.js';
import { MappingEngine, Waveforms, sources, MATH_OPS, colorComponent, ENABLE_PARAM } from '../public/revuzz/mapping.js';
import { filter } from '../examples/rebuzz-demo/fake-song.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const demo = path.join(here, '..', 'examples', 'rebuzz-demo');
const shaders = path.join(here, '..', 'public', 'revuzz', 'shaders');
const projectText = fs.readFileSync(path.join(demo, 'revuzzjs-demo.revuzz'), 'utf8');
const songText = fs.readFileSync(path.join(demo, 'revuzzjs-demo.bmxml'), 'utf8');

// As Pedal OSC and Pedal OSC Data fold a name into an address: [a-z0-9_]
const sanitise = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '_');
// XmlConvert.DecodeName: _xHHHH_ back to the character
const decodeName = (s) => s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

// The song's machines, from the .bmxml: { name, library, data }
function songMachines() {
  return [...songText.matchAll(/<Machine>\s*<Library>([^<]*)<\/Library>(?:\s*<Data>([^<]*)<\/Data>)?(?:\s*<EditorMachine>[^<]*<\/EditorMachine>)?\s*<Name>([^<]*)<\/Name>/g)]
    .map(([, library, data, name]) => ({ library, data, name: decodeName(name) }));
}

// The addresses the song sends: each Pedal OSC tap's values, the transport, and the parameters
// selected in Pedal OSC Data's saved state (a BinaryWriter list inside its MachineState XML).
function songAddresses() {
  const out = new Set(['/rebuzz/song/beat', '/rebuzz/song/bar', '/rebuzz/song/bpm', '/rebuzz/song/playing', '/rebuzz/song/beatsperbar']);
  for (const m of songMachines()) {
    if (m.library === 'Pedal OSC') {
      for (const v of ['rms', 'peak', 'onset', ...Array.from({ length: 8 }, (_, i) => `band${i}`)]) out.add(`/rebuzz/tap/${sanitise(m.name)}/${v}`);
    }
    if (m.library === 'Pedal OSC Data') {
      const blob = Buffer.from(m.data, 'base64');
      assert.equal(blob[0], 2);                                            // managed machine data: version, size, state XML
      const xml = blob.subarray(5, 5 + blob.readInt32LE(1)).toString('utf8');
      const d = Buffer.from(/<Data>([^<]*)<\/Data>/.exec(xml)[1], 'base64');
      let i = 1;
      const int = () => { const v = d.readInt32LE(i); i += 4; return v; };
      const str = () => { const n = d[i++]; const s = d.toString('utf8', i, i + n); i += n; return s; };
      for (let k = int(); k > 0; k--) {
        const machine = str();
        for (let p = int(); p > 0; p--) out.add(`/rebuzz/param/${sanitise(machine)}/${sanitise(str())}`);
      }
      assert.equal(i, d.length);
    }
  }
  return out;
}

test('demo project: every layer draws and every mapping has a target', () => {
  const { layers, skipped, project } = parseProject(projectText);
  assert.equal(skipped.length, 0);
  const params = {};
  for (const l of layers) {
    assert.ok(fs.existsSync(path.join(shaders, l.shader)), l.shader);
    params[l.name] = parseHeader(fs.readFileSync(path.join(shaders, l.shader), 'utf8')).params;
  }
  for (const m of project.Mappings) {
    const decl = params[m.TargetLayer];
    assert.ok(decl, `layer ${m.TargetLayer}`);
    if (m.TargetParam === ENABLE_PARAM) continue;
    const cc = colorComponent(m.TargetParam);
    const p = decl.find((x) => x.name === (cc ? cc.name : m.TargetParam));
    assert.ok(p, `${m.TargetLayer}.${m.TargetParam}`);
    assert.equal(p.type === 'color', !!cc, `${m.TargetLayer}.${m.TargetParam}`);
    for (const o of m.MathOps ?? []) assert.ok(MATH_OPS.includes(o.Kind), o.Kind);
    if (!cc) {                                                             // the clamp stays inside the param's own range
      assert.ok(m.Transform.ClampMin >= p.min && m.Transform.ClampMax <= p.max, `${m.TargetLayer}.${m.TargetParam} clamp`);
    }
  }
});

test('demo project maps only what the demo song sends', () => {
  const sent = songAddresses();
  const { project } = parseProject(projectText);
  const engine = MappingEngine.fromProject(project);
  assert.equal(engine.mappings.length, project.Mappings.length);
  const used = new Set(engine.mappings.map((m) => m.source));
  for (const a of used) assert.ok(a && (a.startsWith('lfo/') || sent.has(a)), `${a} is not sent by the song`);
  for (const tap of ['kick', 'bass', 'hats', 'lead', 'mix']) assert.ok([...used].some((a) => a.startsWith(`/rebuzz/tap/${tap}/`)), tap);
  for (const p of ['cutoff', 'res', 'env_mod']) assert.ok(used.has(`/rebuzz/param/3o3/${p}`), p);
});

test('demo song: the machines the README names, wired to the master', () => {
  const ms = songMachines();
  assert.deepEqual(ms.filter((m) => m.name.charCodeAt(0) !== 1).map((m) => m.library), ['Master', 'FSM KickXP', 'Oomek Aggressor 303',
    'Jeskola Noise Generator', 'FSM Infector', 'Jeskola Delay', 'Pedal OSC', 'Pedal OSC', 'Pedal OSC', 'Pedal OSC', 'Pedal OSC', 'Pedal OSC Data']);
  assert.equal(ms.filter((m) => m.library === 'Modern Pattern Editor').length, 4);
  assert.match(songText, /<Source>mix<\/Source>\s*<Destination>Master<\/Destination>/);
});

test('demo project: the kaleidoscope follows the lead, and the filter turns the tunnel', () => {
  const { project } = parseProject(projectText);
  const engine = MappingEngine.fromProject(project);
  const vals = new Map(), lfo = new Waveforms(() => 0.5);
  const run = (set) => {
    for (const [a, v] of Object.entries(set)) vals.set(a, v);
    const got = {};
    for (let i = 0; i < 240; i++) engine.evaluate(sources(vals, lfo), 1 / 60, (l, p, v) => { got[`${l}.${p}`] = v; });
    return got;
  };
  const f0 = filter(0, 0), f1 = filter(12, 0.125);
  const quiet = run({ '/rebuzz/tap/lead/rms': 0, '/rebuzz/tap/kick/onset': 0, '/rebuzz/param/3o3/cutoff': f0.cutoff, '/rebuzz/song/bar': 0.6 });
  assert.equal(quiet['mirror.@enabled'], 0);
  assert.equal(quiet['mirror.uSegments'], 10);                             // third beat of the bar
  assert.equal(quiet['disc.uLevel'], 0);
  const loud = run({ '/rebuzz/tap/lead/rms': 0.12, '/rebuzz/tap/kick/onset': 1, '/rebuzz/param/3o3/cutoff': f1.cutoff });
  assert.equal(loud['mirror.@enabled'], 1);
  assert.ok(loud['disc.uLevel'] > 0.8);
  assert.ok(loud['swirl.uAngle'] > 2 && quiet['swirl.uAngle'] < -2);       // closed filter one way, open the other
  assert.notEqual(Math.round(loud['tunnel.uColor@h'] * 20), Math.round(quiet['tunnel.uColor@h'] * 20));
});
