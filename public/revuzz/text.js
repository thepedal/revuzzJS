// Text inputs: a "text" param in a shader's header is a typed string that the engine bakes into a
// signed-distance-field texture and binds to the sampler of the same name (text3d.frag's uText).
// Ported from ReVuzz 2.14.4, Render/TextSdfBaker.cs and TextSlot.cs.
//
// ReVuzz rasterises the glyphs with stb_truetype; here a 2D canvas does, from the same .ttf, at the
// same size and on the same layout (pad, baseline, atlas size), so letters land where ReVuzz puts
// them to within a pixel of hinting and kerning. The coverage -> distance step is ReVuzz's, line for line.
// fontMetrics and coverageToSdf touch no DOM, so they can be unit tested in Node.

const MAX_DIST_LOCAL = 0.5;          // the distance is metric over +-half the plane height
const MAX_PIXELS = 12_000_000;

// A font's unitsPerEm and its hhea ascender / descender (what stbtt_GetFontVMetrics reads), from the
// bytes of a .ttf / .otf (or the first face of a .ttc). null if the tables aren't there.
export function fontMetrics(bytes) {
  try {
    const d = new DataView(bytes instanceof ArrayBuffer ? bytes : bytes.buffer, bytes.byteOffset ?? 0, bytes.byteLength);
    let at = 0;
    if (d.getUint32(0) === 0x74746366) at = d.getUint32(12);            // 'ttcf': offset of the first face
    const n = d.getUint16(at + 4), tables = {};
    for (let i = 0; i < n; i++) {
      const rec = at + 12 + i * 16;
      tables[String.fromCharCode(d.getUint8(rec), d.getUint8(rec + 1), d.getUint8(rec + 2), d.getUint8(rec + 3))] = d.getUint32(rec + 8);
    }
    if (tables.head === undefined || tables.hhea === undefined) return null;
    const unitsPerEm = d.getUint16(tables.head + 18);
    const ascent = d.getInt16(tables.hhea + 4), descent = d.getInt16(tables.hhea + 6);
    return unitsPerEm > 0 && ascent - descent > 0 ? { unitsPerEm, ascent, descent } : null;
  } catch { return null; }
}

// Where the baker puts things for a glyph height of `px` (TextSdfBaker.Bake). m: fontMetrics().
// penWidth(fontSize) measures the string's advance at that font size.
export function layout(m, px, penWidth) {
  px = Math.min(1024, Math.max(32, Math.round(px) || 256));
  const scale = px / (m.ascent - m.descent);                           // stbtt_ScaleForPixelHeight
  const fontSize = scale * m.unitsPerEm;
  const ascent = Math.ceil(m.ascent * scale), descent = Math.ceil(-m.descent * scale);
  const pad = Math.max(4, Math.round(px * MAX_DIST_LOCAL));
  const width = Math.ceil(penWidth(fontSize)) + pad * 2, height = ascent + descent + pad * 2;
  return { fontSize, pad, baseline: pad + ascent, width, height, ok: width > 0 && height > 0 && width * height <= MAX_PIXELS };
}

// 8SSEDT: spread the offset to the nearest seed pixel with two raster sweeps.
function edt(dx, dy, w, h) {
  const compare = (x, y, ox, oy) => {
    const nx = x + ox, ny = y + oy;
    if (nx < 0 || nx >= w || ny < 0 || ny >= h) return;
    const a = y * w + x, b = ny * w + nx;
    const cx = dx[b] + ox, cy = dy[b] + oy;
    if (cx * cx + cy * cy < dx[a] * dx[a] + dy[a] * dy[a]) { dx[a] = cx; dy[a] = cy; }
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) { compare(x, y, -1, 0); compare(x, y, 0, -1); compare(x, y, -1, -1); compare(x, y, 1, -1); }
    for (let x = w - 1; x >= 0; x--) compare(x, y, 1, 0);
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) { compare(x, y, 1, 0); compare(x, y, 0, 1); compare(x, y, 1, 1); compare(x, y, -1, 1); }
    for (let x = 0; x < w; x++) compare(x, y, -1, 0);
  }
}

// Coverage (0..255, one byte a pixel, `step` bytes apart) -> RGBA8 with the signed distance in
// r = g = b: 0.5 is the glyph edge, above it is inside, and (s - 0.5) * 2 * 0.5 is the distance in
// plane heights (TextSdfBaker.CoverageToSdfRgba).
export function coverageToSdf(cover, w, h, step = 1) {
  const n = w * h, INF = 1e9;
  const gx = new Float32Array(n), gy = new Float32Array(n), hx = new Float32Array(n), hy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (cover[i * step] >= 128) { hx[i] = hy[i] = INF; } else { gx[i] = gy[i] = INF; }
  }
  edt(gx, gy, w, h);                 // to the nearest inside pixel (0 inside)
  edt(hx, hy, w, h);                 // to the nearest outside pixel (0 outside)
  const rgba = new Uint8Array(n * 4), inv = 1 / (h * MAX_DIST_LOCAL);
  for (let i = 0; i < n; i++) {
    const sd = Math.hypot(hx[i], hy[i]) - Math.hypot(gx[i], gy[i]);     // pixels: + inside, - outside
    const e = 0.5 + 0.5 * Math.min(1, Math.max(-1, sd * inv));
    const b = Math.min(255, Math.max(0, Math.round(e * 255)));
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

// ---- in the page --------------------------------------------------------------------------------

let faces = 0;

// A font to bake with, from a .ttf's bytes: { family, metrics }. Throws if the browser won't take it.
export async function loadFont(bytes) {
  const family = `revuzz-font-${++faces}`;
  const face = new FontFace(family, bytes);
  await face.load();
  document.fonts.add(face);
  return { family: `"${family}"`, metrics: fontMetrics(bytes) };
}

// With no .ttf to hand, the system's sans-serif stands in, so the words show (ReVuzz draws nothing).
export const SYSTEM_FONT = { family: 'Arial, Helvetica, sans-serif', metrics: null };

// Bake a string: { data: Uint8Array RGBA (rows top-down), width, height }, or null for no text or
// one too long to fit a texture.
export function bakeText(text, font, px = 256) {
  if (!text) return null;
  const canvas = document.createElement('canvas');
  let ctx = canvas.getContext('2d', { willReadFrequently: true });
  const set = (size) => { ctx.font = `${size}px ${font.family}`; ctx.textBaseline = 'alphabetic'; };
  let m = font.metrics;
  if (!m) {                           // no file to read the metrics from: ask the canvas
    set(1000);
    const t = ctx.measureText(text);
    m = { unitsPerEm: 1000, ascent: t.fontBoundingBoxAscent || 900, descent: -(t.fontBoundingBoxDescent || 200) };
  }
  const l = layout(m, px, (size) => { set(size); return ctx.measureText(text).width; });
  if (!l.ok) return null;
  canvas.width = l.width; canvas.height = l.height;                    // resizing clears the context's state
  ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, l.width, l.height);
  set(l.fontSize);
  ctx.fillStyle = '#fff';
  ctx.fillText(text, l.pad, l.baseline);
  const cover = ctx.getImageData(0, 0, l.width, l.height).data;        // white on black: red is the coverage
  return { data: coverageToSdf(cover, l.width, l.height, 4), width: l.width, height: l.height };
}
