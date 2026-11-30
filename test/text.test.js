import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fontMetrics, layout, coverageToSdf } from '../public/revuzz/text.js';
import { parseHeader, textParams, fontChoice, missingUniforms } from '../public/revuzz/glsl.js';
import { parseProject, fontNames } from '../public/revuzz/project.js';
import { findFont } from '../app/project.js';

// The smallest thing with the two tables the baker reads: head (unitsPerEm) and hhea (ascender, descender).
function fakeFont({ unitsPerEm = 2048, ascent = 1854, descent = -434, ttc = false } = {}) {
  const at = ttc ? 16 : 0, b = Buffer.alloc(at + 12 + 32 + 54 + 36);
  if (ttc) { b.write('ttcf', 0, 'latin1'); b.writeUInt32BE(1, 8); b.writeUInt32BE(16, 12); }
  b.writeUInt32BE(0x00010000, at); b.writeUInt16BE(2, at + 4);
  const head = at + 44, hhea = head + 54;
  b.write('head', at + 12, 'latin1'); b.writeUInt32BE(head, at + 20);
  b.write('hhea', at + 28, 'latin1'); b.writeUInt32BE(hhea, at + 36);
  b.writeUInt16BE(unitsPerEm, head + 18);
  b.writeInt16BE(ascent, hhea + 4); b.writeInt16BE(descent, hhea + 6);
  return b;
}

test('font metrics come from head and hhea, as stb_truetype reads them', () => {
  assert.deepEqual(fontMetrics(fakeFont()), { unitsPerEm: 2048, ascent: 1854, descent: -434 });
  assert.deepEqual(fontMetrics(fakeFont({ ttc: true, unitsPerEm: 1000, ascent: 800, descent: -200 })), { unitsPerEm: 1000, ascent: 800, descent: -200 });
  const f = fakeFont(), ab = f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength);
  assert.equal(fontMetrics(ab).unitsPerEm, 2048);                       // an ArrayBuffer, as fetch gives
  assert.equal(fontMetrics(Buffer.from('not a font at all')), null);
});

test('the atlas is laid out as TextSdfBaker does', () => {
  // Arial's numbers at sdfPx 256: scale = 256 / 2288, ascent ceil(207.4) = 208, descent ceil(48.6) = 49, pad 128.
  const l = layout({ unitsPerEm: 2048, ascent: 1854, descent: -434 }, 256, (size) => size * 3.21);
  assert.ok(Math.abs(l.fontSize - 256 * 2048 / 2288) < 1e-9);
  assert.deepEqual([l.pad, l.baseline, l.height], [128, 336, 208 + 49 + 256]);
  assert.equal(l.width, Math.ceil(l.fontSize * 3.21) + 256);
  assert.equal(l.ok, true);
  assert.equal(layout({ unitsPerEm: 1000, ascent: 800, descent: -200 }, 8, () => 10).pad, 16);          // px clamps to 32
  assert.equal(layout({ unitsPerEm: 1000, ascent: 800, descent: -200 }, 1024, () => 20000).ok, false);  // over 12 million pixels
});

test('coverage becomes a signed distance with the edge at one half', () => {
  const w = 40, h = 20, cover = new Uint8Array(w * h);
  for (let y = 6; y < 14; y++) for (let x = 10; x < 30; x++) cover[y * w + x] = 255;   // a 20 x 8 block
  const sdf = coverageToSdf(cover, w, h);
  const at = (x, y) => sdf[(y * w + x) * 4];
  const enc = (px) => Math.round((0.5 + 0.5 * Math.min(1, Math.max(-1, px / (h * 0.5)))) * 255);
  assert.equal(at(20, 9), enc(4));              // 4 pixels in from the top edge (rows 6..13)
  assert.equal(at(10, 6), enc(1));              // a corner pixel: 1 from the outside
  assert.equal(at(9, 9), enc(-1));              // just outside
  assert.equal(at(0, 9), enc(-10));             // far outside: a true distance, clamped only at half the height
  assert.equal(at(5, 2), enc(-Math.hypot(5, 4)));
  assert.equal(sdf[3], 255);
  assert.equal(sdf[1], sdf[0]); assert.equal(sdf[2], sdf[0]);
  // The same from RGBA bytes, as a canvas hands them over.
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba[i * 4] = cover[i];
  assert.deepEqual(coverageToSdf(rgba, w, h, 4), sdf);
});

test('text params, the font pick and the project\'s words are read', () => {
  const src = '/*@revuzz { "kind": "geometry", "params": ['
    + '{ "name": "uText", "type": "text", "default": "REVUZZ", "sdfPx": 256 },'
    + '{ "name": "uFont", "type": "font", "default": "" },'
    + '{ "name": "uSize", "type": "float", "default": 1.5, "min": 0.2, "max": 6 } ] } */\nuniform sampler2D uText; uniform float uSize;';
  const h = parseHeader(src), [t] = textParams(h);
  assert.deepEqual(t, { name: 'uText', default: 'REVUZZ', font: '', px: 256 });
  assert.deepEqual(missingUniforms(src, h), []);
  assert.equal(fontChoice(h, {}, t), '');                                // auto: the first .ttf found
  assert.equal(fontChoice(h, { uFont: 'Inter.ttf' }, t), 'Inter.ttf');
  assert.equal(fontChoice(h, { uFont: '' }, { ...t, font: 'Header.ttf' }), 'Header.ttf');
  const text = JSON.stringify({ Layers: [{ Name: 'words', Shader: 'text3d.frag', Kind: 'Geometry', TextValues: { uText: 'SPRAWL', uFont: 'Inter.ttf' } }, { Name: 'p', Shader: 'plasma.frag' }] });
  assert.deepEqual(parseProject(text).layers[0].texts, { uText: 'SPRAWL', uFont: 'Inter.ttf' });
  assert.deepEqual(parseProject(text).layers[1].texts, {});
  assert.deepEqual([...fontNames(text).named], ['Inter.ttf']);
  assert.equal(fontNames(text).any, true);
  assert.equal(fontNames(JSON.stringify({ Layers: [{ Shader: 'plasma.frag' }] })).any, false);
});

test('a font is found on disk in ReVuzz\'s order', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'revuzzjs-font-'));
  const put = (...p) => { const f = path.join(dir, ...p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x'); return f; };
  const proj = path.join(dir, 'song'), lib = path.join(dir, 'shaders');
  fs.mkdirSync(proj);
  assert.equal(findFont('', proj, [lib]), null);
  const deep = put('shaders', 'packs', 'a', 'Deep.ttf');
  assert.equal(findFont('', proj, [lib]), deep);                         // anywhere under a root, last resort
  const loose = put('shaders', 'arial.ttf');
  assert.equal(findFont('', proj, [lib]), loose);                        // a loose .ttf at a root's top level
  put('shaders', 'fonts', 'Zed.ttf'); const first = put('shaders', 'fonts', 'inter.ttf');
  assert.equal(findFont('', proj, [lib]), first);                        // first by name in <root>/fonts
  assert.equal(path.basename(findFont('Zed.ttf', proj, [lib])), 'Zed.ttf');
  assert.equal(findFont('Missing.ttf', proj, [lib]), first);             // a named font that's gone: the first there is
  const own = put('song', 'fonts', 'Own.ttf');
  assert.equal(findFont('', proj, [lib]), own);                          // the project's own fonts come first
  const secret = put('secret.txt');
  assert.equal(findFont(secret, proj, [lib]), own);                      // never anything but a font file
});
