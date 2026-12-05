// Smaller environment maps. A project can name an HDRI of 8K or 16K (Poly Haven's go up to 24K): a
// few hundred megabytes that every browser following the app has to download, and a texture of a
// gigabyte or more once it is decoded. A lighting or sky shader reads it blurred or at a distance,
// and gets the same picture from a map a fraction of that size. So the app makes a copy no wider
// than the size picked (File > HDRI Size for Viewers), keeps it in a folder of its own, and serves
// that in place of the file. The file itself is never changed.
//
// An .hdr or .exr wider than the limit becomes a Radiance .hdr (RGBE, run-length coded) under the
// same name: the page tells the two formats apart by their first bytes, not by the name (media.js).
// Pixels are averaged over the area each new pixel covers, in linear light, so the brightness of the
// sky and the sun's total light stay what they were. Other images are served as they are.
//
// No Electron in here, so `npm test` can cover it.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const HDRI_SIZES = ['', '4096', '2048', '1024'];        // '' = as the file is
export const HDRI_EXT = /\.(hdr|exr)$/i;
const VERSION = 1;                                             // of the copies this writes: part of their names
const KEEP_DAYS = 60;                                          // a copy not used for this long is deleted
const tick = () => new Promise((r) => setImmediate(r));

// ---- Radiance .hdr ------------------------------------------------------------------------------

// { width, height, offset } of an .hdr whose rows run top to bottom, left to right (what every tool
// writes); null for anything else.
export function hdrHeader(buf) {
  if (buf.length < 12 || buf[0] !== 0x23 || buf[1] !== 0x3f) return null;        // "#?"
  const end = Math.min(buf.length, 8192);
  let at = 0, blank = false, rle = true;
  while (at < end) {
    let nl = buf.indexOf(0x0a, at);
    if (nl < 0 || nl >= end) return null;
    const line = buf.toString('latin1', at, nl).trim();
    at = nl + 1;
    if (!blank) {
      if (line === '') blank = true;
      else if (/^FORMAT=/.test(line) && !/32-bit_rle_rgbe/.test(line)) rle = false;       // XYZE: not handled
      continue;
    }
    const m = /^-Y (\d+) \+X (\d+)$/.exec(line);
    if (!m || !rle) return null;
    const height = Number(m[1]), width = Number(m[2]);
    return width > 0 && height > 0 ? { width, height, offset: at } : null;
  }
  return null;
}

// Read one row of RGBE pixels at `at` into `row` (width * 4 bytes). Returns where the next row starts.
function readRow(buf, at, width, row) {
  const coded = width >= 8 && width <= 0x7fff && buf[at] === 2 && buf[at + 1] === 2 && ((buf[at + 2] << 8) | buf[at + 3]) === width;
  if (!coded) {
    if (at + width * 4 > buf.length) throw new Error('the file ends early');
    buf.copy(row, 0, at, at + width * 4);
    return at + width * 4;
  }
  at += 4;
  for (let c = 0; c < 4; c++) {
    let x = 0;
    while (x < width) {
      if (at >= buf.length) throw new Error('the file ends early');
      let n = buf[at++];
      if (n > 128) {
        n -= 128;
        if (x + n > width) throw new Error('a damaged row');
        const v = buf[at++];
        for (let i = 0; i < n; i++, x++) row[x * 4 + c] = v;
      } else {
        if (n === 0 || x + n > width) throw new Error('a damaged row');
        for (let i = 0; i < n; i++, x++) row[x * 4 + c] = buf[at++];
      }
    }
  }
  return at;
}

// One channel of a row, run-length coded as Radiance does it: a run of 4 or more as (128 + n, value),
// anything else as (n, n bytes).
function packChannel(src, c, width, out, at) {
  let x = 0;
  while (x < width) {
    let run = 1;
    const v = src[x * 4 + c];
    while (run < 127 && x + run < width && src[(x + run) * 4 + c] === v) run++;
    if (run >= 4) { out[at++] = 128 + run; out[at++] = v; x += run; continue; }
    // Literals up to the next run of 4, or 128 of them.
    let n = 0;
    const start = x;
    while (x < width && n < 128) {
      if (x + 3 < width) {
        const w = src[x * 4 + c];
        if (src[(x + 1) * 4 + c] === w && src[(x + 2) * 4 + c] === w && src[(x + 3) * 4 + c] === w) break;
      }
      x++; n++;
    }
    out[at++] = n;
    for (let i = 0; i < n; i++) out[at++] = src[(start + i) * 4 + c];
  }
  return at;
}

// The bytes of an .hdr file from linear RGB floats (width * height * 3, rows top to bottom).
export function encodeHdr(rgb, width, height) {
  const head = Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`, 'latin1');
  const coded = width >= 8 && width <= 0x7fff;
  const out = Buffer.allocUnsafe(head.length + height * (4 + width * 4 + Math.ceil(width / 64) * 8 + 8));
  head.copy(out);
  let at = head.length;
  const row = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0, i = y * width * 3; x < width; x++, i += 3) {
      const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
      const v = Math.max(r, g, b);
      const o = x * 4;
      if (!(v > 1e-32) || !Number.isFinite(v)) { row[o] = row[o + 1] = row[o + 2] = row[o + 3] = 0; continue; }
      let e = Math.floor(Math.log2(v)) + 1;                    // v = m * 2^e with m in [0.5, 1)
      if (v >= 2 ** e) e++; else if (v < 2 ** (e - 1)) e--;
      e = Math.min(127, Math.max(-127, e));
      const s = 256 / 2 ** e;
      row[o] = Math.min(255, Math.max(0, r * s + 0.5) | 0); row[o + 1] = Math.min(255, Math.max(0, g * s + 0.5) | 0);
      row[o + 2] = Math.min(255, Math.max(0, b * s + 0.5) | 0); row[o + 3] = e + 128;
    }
    if (!coded) { out.set(row, at); at += width * 4; continue; }
    out[at++] = 2; out[at++] = 2; out[at++] = width >> 8; out[at++] = width & 255;
    for (let c = 0; c < 4; c++) at = packChannel(row, c, width, out, at);
  }
  return out.subarray(0, at);
}

// ---- making it smaller --------------------------------------------------------------------------

// Averages rows of linear RGB into a picture `tw` wide, one source row at a time, so a 16K file is
// never held decoded. add(row): the next source row, top first, as width * 3 floats.
function shrinker(width, height, tw) {
  const th = Math.max(1, Math.round(height * tw / width));
  const sx = width / tw, sy = height / th;
  const out = new Float32Array(tw * th * 3), line = new Float64Array(tw * 3);
  // Each new pixel's share of the source columns: whole columns, and a part of the two at its ends.
  const x0 = new Int32Array(tw), x1 = new Int32Array(tw), w0 = new Float64Array(tw), w1 = new Float64Array(tw);
  for (let t = 0; t < tw; t++) {
    const a = t * sx, b = Math.min(width, (t + 1) * sx);
    x0[t] = Math.floor(a); x1[t] = Math.min(width - 1, Math.ceil(b) - 1);
    w0[t] = Math.min(b, x0[t] + 1) - a; w1[t] = x1[t] > x0[t] ? b - x1[t] : 0;
  }
  let y = 0;
  return {
    width: tw, height: th, out,
    add(row) {
      for (let t = 0; t < tw; t++) {
        const a = x0[t], b = x1[t];
        for (let c = 0; c < 3; c++) {
          let s = row[a * 3 + c] * w0[t];
          for (let x = a + 1; x < b; x++) s += row[x * 3 + c];
          if (b > a) s += row[b * 3 + c] * w1[t];
          line[t * 3 + c] = s / sx;
        }
      }
      // This row lies in one new row, or across the edge between two.
      const t0 = Math.min(th - 1, Math.floor(y / sy)), edge = (t0 + 1) * sy;
      const part = t0 + 1 < th && y + 1 > edge ? (edge - y) : 1;
      for (let i = 0, o = t0 * tw * 3; i < tw * 3; i++) out[o + i] += line[i] * part / sy;
      if (part < 1) for (let i = 0, o = (t0 + 1) * tw * 3; i < tw * 3; i++) out[o + i] += line[i] * (1 - part) / sy;
      y++;
    },
  };
}

// An .hdr file's bytes, no wider than `max`. Returns { data, width, height, from: [w, h] }, or null
// when it is small enough already or isn't an .hdr this reads.
export async function shrinkHdr(buf, max) {
  const h = hdrHeader(buf);
  if (!h || h.width <= max) return null;
  const s = shrinker(h.width, h.height, max);
  const bytes = Buffer.allocUnsafe(h.width * 4), row = new Float32Array(h.width * 3);
  const scale = new Float32Array(256);
  for (let e = 1; e < 256; e++) scale[e] = 2 ** (e - 136);
  let at = h.offset;
  for (let y = 0; y < h.height; y++) {
    at = readRow(buf, at, h.width, bytes);
    for (let x = 0; x < h.width; x++) {
      const f = scale[bytes[x * 4 + 3]];
      row[x * 3] = bytes[x * 4] * f; row[x * 3 + 1] = bytes[x * 4 + 1] * f; row[x * 3 + 2] = bytes[x * 4 + 2] * f;
    }
    s.add(row);
    if ((y & 63) === 63) await tick();                         // the app's bridge shares this thread
  }
  return { data: encodeHdr(s.out, s.width, s.height), width: s.width, height: s.height, from: [h.width, h.height] };
}

// The width an .exr's header gives it (its data window); 0 if this can't tell.
export function exrWidth(buf) {
  if (buf.length < 16 || buf.readUInt32LE(0) !== 20000630) return 0;
  let at = 8;
  const str = () => { const z = buf.indexOf(0, at); if (z < 0 || z - at > 255) throw new Error('bad'); const s = buf.toString('latin1', at, z); at = z + 1; return s; };
  try {
    for (let i = 0; i < 200 && at < buf.length; i++) {
      const name = str();
      if (!name) return 0;
      str();
      const size = buf.readInt32LE(at); at += 4;
      if (name === 'dataWindow' && size === 16) return buf.readInt32LE(at + 8) - buf.readInt32LE(at) + 1;
      at += size;
    }
  } catch {}
  return 0;
}

// The same for an .exr. decode(arrayBuffer) is three.js's EXRLoader set to half floats: it returns
// { data: Uint16Array, width, height } with rows bottom to top. toFloat turns a half float into a number.
export async function shrinkExr(buf, max, { decode, toFloat }) {
  if (exrWidth(buf) <= max) return null;
  const d = decode(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const { width, height, data } = d;
  if (!(width > max) || !data?.length) return null;
  const ch = Math.round(data.length / (width * height));       // 4 (RGBA) or 1 (a grey map)
  const half = !(data instanceof Float32Array);
  const s = shrinker(width, height, max);
  const row = new Float32Array(width * 3);
  await tick();
  for (let y = 0; y < height; y++) {
    const o = (height - 1 - y) * width * ch;
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        const v = data[o + x * ch + (ch >= 3 ? c : 0)];
        const f = half ? toFloat(v) : v;
        row[x * 3 + c] = f > 0 && Number.isFinite(f) ? f : 0;
      }
    }
    s.add(row);
    if ((y & 63) === 63) await tick();
  }
  return { data: encodeHdr(s.out, s.width, s.height), width: s.width, height: s.height, from: [width, height] };
}

// ---- the copies the app keeps -------------------------------------------------------------------

// createHdriCache(dir, { exr, log }).get(file, size) answers with the path to serve for `file` at
// `size` (one of HDRI_SIZES): the file itself when it needs nothing done, or can't be read, else a
// copy in `dir`, made the first time and found again after. exr: async () => { decode, toFloat }
// (three.js, loaded only when an .exr turns up); without it an .exr is served as it is.
export function createHdriCache(dir, { exr = null, log = () => {} } = {}) {
  const known = new Map();                                     // key -> Promise<path>
  let swept = false;
  const sweep = () => {
    if (swept) return;
    swept = true;
    try {
      const old = Date.now() - KEEP_DAYS * 86400e3;
      for (const n of fs.readdirSync(dir)) {
        const f = path.join(dir, n);
        if (/^[0-9a-f]{24}\.(hdr|keep|tmp)$/.test(n) && fs.statSync(f).mtimeMs < old) fs.unlinkSync(f);
      }
    } catch {}
  };

  async function make(file, max, key) {
    const small = path.join(dir, `${key}.hdr`), asIs = path.join(dir, `${key}.keep`);
    const touch = (f) => { try { const now = new Date(); fs.utimesSync(f, now, now); } catch {} };
    if (fs.existsSync(small)) { touch(small); return small; }
    if (fs.existsSync(asIs)) { touch(asIs); return file; }
    const name = path.basename(file), isExr = /\.exr$/i.test(name);
    try {
      fs.mkdirSync(dir, { recursive: true });
      sweep();
      // The header says whether there is anything to do, before the whole file is read.
      const fd = await fs.promises.open(file, 'r');
      let head;
      try { head = Buffer.alloc(8192); const r = await fd.read(head, 0, 8192, 0); head = head.subarray(0, r.bytesRead); } finally { await fd.close(); }
      const width = isExr ? exrWidth(head) : (hdrHeader(head)?.width ?? 0);
      if (width && width <= max) { fs.writeFileSync(asIs, ''); return file; }
      if (isExr && !exr) return file;
      const started = Date.now();
      log(`making a ${max} pixel wide copy of ${name}…`);
      const buf = await fs.promises.readFile(file);
      const r = isExr ? await shrinkExr(buf, max, await exr()) : await shrinkHdr(buf, max);
      if (!r) { fs.writeFileSync(asIs, ''); return file; }
      const tmp = `${small}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, r.data);
      fs.renameSync(tmp, small);
      const mb = (n) => (n / 1048576).toFixed(n < 10485760 ? 1 : 0);
      log(`${name}: ${r.from[0]}x${r.from[1]}, ${mb(buf.length)} MB, is sent as ${r.width}x${r.height}, ${mb(r.data.length)} MB (${((Date.now() - started) / 1000).toFixed(1)} s, kept for next time)`);
      return small;
    } catch (e) {
      log(`${name} is sent as it is: a smaller copy could not be made (${e.message})`);
      return file;
    }
  }

  return {
    dir,
    get(file, size) {
      const max = Number(size);
      if (!max || !HDRI_SIZES.includes(String(size)) || !HDRI_EXT.test(file)) return Promise.resolve(file);
      let stamp;
      try { const st = fs.statSync(file); stamp = `${st.size}:${st.mtimeMs}`; } catch { return Promise.resolve(file); }
      const key = crypto.createHash('sha1').update(`${VERSION}\0${path.resolve(file)}\0${stamp}\0${max}`).digest('hex').slice(0, 24);
      if (!known.has(key)) {
        const p = make(file, max, key);
        known.set(key, p);
        p.then((f) => { if (f === file) known.delete(key); });   // look again next time: the reason may have gone
      }
      return known.get(key);
    },
    // { name: path } -> the same with each path as get() answers.
    async all(images, size) {
      const out = {};
      for (const [name, file] of Object.entries(images ?? {})) out[name] = await this.get(file, size);
      return out;
    },
  };
}
