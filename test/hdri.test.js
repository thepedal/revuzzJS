import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { EXRExporter } from 'three/addons/exporters/EXRExporter.js';
import { encodeHdr, hdrHeader, shrinkHdr, shrinkExr, exrWidth, createHdriCache } from '../app/hdri.js';
import { createLive } from '../app/live.js';
import { cleanConfig } from '../app/config.js';
import { hdrKind } from '../public/revuzz/media.js';

// A sky: a ramp across, a ramp down, and a sun of a few very bright pixels. Rows top to bottom.
function sky(w, h) {
  const rgb = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgb.set([x / w, y / h, 0.25], (y * w + x) * 3);
  if (w >= 20 && h >= 12) for (let y = 8; y < 12; y++) for (let x = 16; x < 20; x++) rgb.set([40000, 30000, 20000], (y * w + x) * 3);
  return rgb;
}
const ab = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const read = (bytes) => new RGBELoader().setDataType(THREE.FloatType).parse(ab(bytes));     // as the page reads it
const mean = (data, step) => { let s = 0; for (let i = 0; i < data.length; i += step) s += data[i]; return s / (data.length / step); };

test('an .hdr this writes is one three.js reads back', () => {
  const rgb = sky(64, 32), bytes = encodeHdr(rgb, 64, 32);
  assert.deepEqual(hdrHeader(bytes), { width: 64, height: 32, offset: bytes.indexOf('+X 64\n') + 6 });
  const d = read(bytes);
  assert.equal(d.width, 64); assert.equal(d.height, 32);
  for (let i = 0; i < 64 * 32; i++) for (let c = 0; c < 3; c++) {
    const a = rgb[i * 3 + c], b = d.data[i * 4 + c];
    assert.ok(Math.abs(a - b) <= Math.max(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]) / 128, `pixel ${i} channel ${c}: ${a} became ${b}`);
  }
  assert.equal(read(encodeHdr(sky(4, 2), 4, 2)).width, 4);                  // too narrow to run-length code
});

test('a big .hdr comes out smaller with the same light in it', async () => {
  const rgb = sky(256, 128), bytes = Buffer.from(encodeHdr(rgb, 256, 128));
  assert.equal(await shrinkHdr(bytes, 256), null);                           // small enough already
  assert.equal(await shrinkHdr(Buffer.from('not an hdr at all'), 64), null);
  const r = await shrinkHdr(bytes, 64);
  assert.deepEqual([r.width, r.height, r.from], [64, 32, [256, 128]]);
  assert.ok(r.data.length < bytes.length / 4);
  const d = read(r.data);
  for (const c of [0, 1, 2]) {
    const before = mean(rgb.subarray(c), 3), after = mean(d.data.subarray(c), 4);
    assert.ok(Math.abs(before - after) / before < 0.01, `channel ${c}: ${before} became ${after}`);
  }
  // The sun filled one new pixel exactly, and the ramps are where they were.
  const px = (x, y) => [...d.data.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 3)];
  assert.ok(Math.abs(px(4, 2)[0] - 40000) < 400 && Math.abs(px(4, 2)[2] - 20000) < 400);
  assert.ok(Math.abs(px(63, 0)[0] - 0.99) < 0.02 && Math.abs(px(0, 31)[1] - 0.98) < 0.02);
  // A size that doesn't divide: still the same light.
  const odd = await shrinkHdr(Buffer.from(encodeHdr(sky(250, 125), 250, 125)), 64);
  assert.deepEqual([odd.width, odd.height], [64, 32]);
  assert.ok(Math.abs(mean(read(odd.data).data, 4) - mean(sky(250, 125), 3)) / mean(sky(250, 125), 3) < 0.01);
});

test('a big .exr comes out as a smaller .hdr, the right way up', async () => {
  const w = 128, h = 64, rgb = sky(w, h), rgba = new Float32Array(w * h * 4).fill(1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set(rgb.subarray((y * w + x) * 3, (y * w + x) * 3 + 3), ((h - 1 - y) * w + x) * 4);
  const exr = Buffer.from(await new EXRExporter().parse(new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat, THREE.FloatType), { type: THREE.HalfFloatType }));
  assert.equal(exrWidth(exr), 128);
  assert.equal(exrWidth(Buffer.from('nope')), 0);
  const loader = new EXRLoader().setDataType(THREE.HalfFloatType);
  const tools = { decode: (b) => loader.parse(b), toFloat: THREE.DataUtils.fromHalfFloat };
  assert.equal(await shrinkExr(exr, 128, tools), null);
  const r = await shrinkExr(exr, 32, tools);
  assert.deepEqual([r.width, r.height], [32, 16]);
  assert.equal(hdrKind(r.data, 'exr'), 'hdr');                               // the page reads it by its bytes, whatever its name
  assert.equal(hdrKind(exr, 'hdr'), 'exr');
  assert.equal(hdrKind(new Uint8Array(4), 'exr'), 'exr');
  const d = read(r.data), px = (x, y) => [...d.data.subarray((y * 32 + x) * 4, (y * 32 + x) * 4 + 3)];
  assert.ok(Math.abs(px(4, 2)[0] - 40000) < 400, `the sun is at ${px(4, 2)}`);     // near the top, as in the file
  assert.ok(px(0, 15)[1] > 0.9 && px(0, 0)[1] < 0.1);
});

test('copies are made once, kept, and only for maps that are too big', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'revuzzjs-hdri-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const big = path.join(dir, 'big.hdr'), small = path.join(dir, 'small.hdr'), png = path.join(dir, 'a.png'), bad = path.join(dir, 'bad.hdr');
  fs.writeFileSync(big, encodeHdr(sky(4200, 16), 4200, 16)); fs.writeFileSync(small, encodeHdr(sky(64, 32), 64, 32));
  fs.writeFileSync(png, 'PNG'); fs.writeFileSync(bad, '#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 4 +X 9000\ncut short');
  const lines = [], cache = createHdriCache(path.join(dir, 'cache'), { log: (l) => lines.push(l) });

  assert.equal(await cache.get(big, ''), big);                               // "as the file is"
  assert.equal(await cache.get(big, '999'), big);                            // not a size there is
  assert.equal(await cache.get(png, '1024'), png);
  assert.equal(await cache.get(small, '1024'), small);
  assert.equal(await cache.get(path.join(dir, 'gone.hdr'), '1024'), path.join(dir, 'gone.hdr'));
  assert.equal(await cache.get(bad, '1024'), bad);                           // a damaged file goes as it is, with a line in the log
  assert.match(lines.at(-1), /bad\.hdr is sent as it is/);

  const copy = await cache.get(big, '1024');
  assert.equal(path.dirname(copy), cache.dir);
  assert.equal(hdrHeader(fs.readFileSync(copy)).width, 1024);
  assert.match(lines.at(-1), /big\.hdr: 4200x16.* is sent as 1024x4/);
  const made = lines.length;
  assert.equal(await cache.get(big, '1024'), copy);
  assert.equal(await createHdriCache(cache.dir, { log: (l) => lines.push(l) }).get(big, '1024'), copy);   // after a restart too
  assert.equal(lines.length, made);
  assert.notEqual(await cache.get(big, '2048'), copy);                       // each size has its own
  assert.deepEqual(await cache.all({ 'big.hdr': big, 'a.png': png }, '1024'), { 'big.hdr': copy, 'a.png': png });

  fs.writeFileSync(big, encodeHdr(sky(4400, 16), 4400, 16));                 // the file changed: a new copy
  assert.notEqual(await cache.get(big, '1024'), copy);
});

test('browsers get the copy, the app\'s own windows the file', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'revuzzjs-hdri-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'sky.hdr'), copy = path.join(dir, 'copy.hdr');
  fs.writeFileSync(file, 'the whole file'); fs.writeFileSync(copy, 'small');
  const live = createLive(), p = { name: 'p.revuzz', text: '{"Layers":[]}', shaders: {} };
  const get = (url) => new Promise((resolve) => {
    const res = { writeHead(code) { this.code = code; return this; }, end(body) { resolve({ code: this.code, body: String(body ?? '') }); } };
    assert.equal(live.serve(url, res), true);
  });
  live.setProject({ ...p, images: { 'sky.hdr': file } });
  const plain = live.project.id;
  assert.equal((await get(`/app/live/${plain}/full/sky.hdr`)).body, 'the whole file');   // nothing made smaller: the same either way
  live.setProject({ ...p, images: { 'sky.hdr': copy }, full: { 'sky.hdr': file } });
  const id = live.project.id;
  assert.notEqual(id, plain);                                                // so browsers fetch it again
  assert.equal((await get(`/app/live/${id}/media/sky.hdr`)).body, 'small');
  assert.equal((await get(`/app/live/${id}/full/sky.hdr`)).body, 'the whole file');
  assert.equal((await get(`/app/live/${id}/full/other.hdr`)).code, 404);
  assert.equal((await get(`/app/live/${id}/elsewhere/sky.hdr`)).code, 404);
});

test('the HDRI setting', () => {
  assert.deepEqual(cleanConfig(null).hdri, { viewers: '2048', app: false });
  assert.deepEqual(cleanConfig({ hdri: { viewers: '', app: 1 } }).hdri, { viewers: '', app: true });
  assert.deepEqual(cleanConfig({ hdri: { viewers: 1024 } }).hdri, { viewers: '1024', app: false });
  assert.deepEqual(cleanConfig({ hdri: { viewers: '512' } }).hdri, { viewers: '2048', app: false });
});
