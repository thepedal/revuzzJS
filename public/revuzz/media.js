// Image and video inputs for an imported ReVuzz project: kept in IndexedDB (they are too big for
// localStorage) under their file names, and decoded into textures set up as ReVuzz's TextureSlot does:
// rows top-down (v = 0 is the top of the image), repeat wrap, a full mip chain, and no sRGB decode
// (shaders linearise LDR images themselves). An .hdr or .exr is linear float, flagged to the shader as
// <name>Linear = 1. Which of the two it is comes from the file's first bytes, not its name: the
// desktop app sends browsers a big .exr environment map as a smaller .hdr under the same name.
//
// A video (any file that isn't a still image, as in ReVuzz) plays in a <video> element, looping at its
// own rate with no sound, where ReVuzz pipes it through ffmpeg. So it plays what this browser can
// decode: H.264 .mp4 / .mov, .webm and the like, but not ProRes, DNxHD or most .avi files.
// The desktop app doesn't copy a video into the page; it serves the file at /app/media/<name>.
import * as THREE from 'three';
import { isImage, AUTO_FONT } from './project.js';

const DB = 'revuzzjs', STORE = 'media';

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx(mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req?.result);
      t.onerror = t.onabort = () => reject(t.error);
    });
  } finally { db.close(); }
}

export const putMedia = (name, blob) => tx('readwrite', (s) => s.put(blob, name));
export const getMedia = (name) => tx('readonly', (s) => s.get(name));
export const clearMedia = () => tx('readwrite', (s) => s.clear());

function finish(tex) {
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// 'hdr' or 'exr' by a file's first bytes ("#?" starts a Radiance .hdr, 76 2f 31 01 an OpenEXR), else by its name.
export function hdrKind(head, ext) {
  if (head[0] === 0x23 && head[1] === 0x3f) return 'hdr';
  if (head[0] === 0x76 && head[1] === 0x2f && head[2] === 0x31 && head[3] === 0x01) return 'exr';
  return ext === 'exr' ? 'exr' : 'hdr';
}

// Returns { texture, linear, dispose } for an image or a video a project names, or null if the file
// hasn't been added. Throws if it won't decode or play.
export async function loadTexture(name) {
  const blob = await getMedia(name).catch(() => null);
  if (!isImage(name)) return loadVideo(name, blob);
  if (!blob) return null;
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'gif' || ext === 'webp') { const a = await loadAnimation(blob, ext); if (a) return a; }
  if (ext === 'tga') {
    const { TGALoader } = await import('three/addons/loaders/TGALoader.js');
    const d = new TGALoader().parse(await blob.arrayBuffer());
    const tex = new THREE.DataTexture(d.data, d.width, d.height, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.flipY = false;                            // the loader's rows are top-down already
    return { texture: finish(tex), linear: 0 };
  }
  if (ext === 'hdr' || ext === 'exr') {
    const bytes = await blob.arrayBuffer();
    const hdr = hdrKind(new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength)), ext) === 'hdr';
    const mod = hdr ? await import('three/addons/loaders/RGBELoader.js') : await import('three/addons/loaders/EXRLoader.js');
    const loader = hdr ? new mod.RGBELoader() : new mod.EXRLoader();
    loader.setDataType(THREE.HalfFloatType);
    const d = loader.parse(bytes);
    const tex = new THREE.DataTexture(d.data, d.width, d.height, d.format ?? THREE.RGBAFormat, THREE.HalfFloatType);
    // three's .hdr data is top-down already; its .exr data is bottom-up, so flip that on upload.
    tex.flipY = !hdr;
    return { texture: finish(tex), linear: 1 };
  }
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const tex = new THREE.Texture(bitmap);
  tex.flipY = false;
  tex.premultiplyAlpha = false;
  return { texture: finish(tex), linear: 0 };
}

// A texture from baked pixels (a text input's distance field): { data, width, height }, rows top-down.
export function dataTexture({ data, width, height }) {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.flipY = false;
  return finish(tex);
}

// The bytes of a font a text layer bakes in: the named file, else the first .ttf there is (name '').
// The page's own store first (fonts added by hand), then the desktop app, which looks on disk.
// Returns { bytes, name } or null.
export async function loadFontBytes(name) {
  for (const key of name ? [name, AUTO_FONT] : [AUTO_FONT]) {
    const blob = await getMedia(key).catch(() => null);
    if (blob) return { bytes: await blob.arrayBuffer(), name: key === AUTO_FONT ? (blob.name ?? 'the font added') : key };
  }
  try {
    const r = await fetch(APP_FONT + encodeURIComponent(name));
    if (r.ok) return { bytes: await r.arrayBuffer(), name: decodeURIComponent(r.headers.get('X-Font-Name') ?? name) };
  } catch {}
  return null;
}

// ---- video --------------------------------------------------------------------------------------

const APP_MEDIA = '/app/media/', APP_FONT = '/app/font/';
const FIRST_FRAME_MS = 10000;

// Why a <video> gave up, in words.
function videoError(v) {
  const code = v.error?.code;
  return code === 4 ? "this browser can't play that format; an H.264 .mp4 or a .webm will play"
    : code === 3 ? 'the file is damaged or uses a codec this browser lacks; an H.264 .mp4 or a .webm will play'
    : code === 2 ? 'reading it stopped part way' : (v.error?.message || 'it would not play');
}

async function loadVideo(name, blob) {
  let url, owned = false;
  if (blob) { url = URL.createObjectURL(blob); owned = true; }
  else {
    // The desktop app serves the open project's videos; anywhere else there is nothing at this address.
    url = APP_MEDIA + encodeURIComponent(name);
    const ok = await fetch(url, { method: 'HEAD' }).then((r) => r.ok, () => false);
    if (!ok) return null;
  }
  const v = document.createElement('video');
  Object.assign(v, { muted: true, loop: true, playsInline: true, preload: 'auto', autoplay: true });
  const stop = () => { v.pause(); v.removeAttribute('src'); v.load(); if (owned) URL.revokeObjectURL(url); };
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no picture after 10 seconds')), FIRST_FRAME_MS);
      v.addEventListener('loadeddata', () => { clearTimeout(timer); resolve(); }, { once: true });
      v.addEventListener('error', () => { clearTimeout(timer); reject(new Error(videoError(v))); }, { once: true });
      v.src = url;
    });
    if (!v.videoWidth) throw new Error('it has no picture (sound only?)');
  } catch (e) { stop(); throw e; }
  v.play().catch(() => {});                        // muted, so no click is needed
  const tex = new THREE.VideoTexture(v);
  tex.flipY = false;
  return { texture: finish(tex), linear: 0, video: v, dispose() { stop(); tex.dispose(); } };
}

// An animated .gif or .webp, which ReVuzz plays through ffmpeg like a video. Frames are decoded once
// and shown by the clock. Returns null for a single frame, or where the browser has no ImageDecoder
// (the caller then shows it as a still).
const MAX_ANIM_BYTES = 256 * 1024 * 1024;
async function loadAnimation(blob, ext) {
  if (typeof ImageDecoder === 'undefined') return null;
  let dec;
  try {
    dec = new ImageDecoder({ data: await blob.arrayBuffer(), type: `image/${ext}`, colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    await dec.tracks.ready;
    const track = dec.tracks.selectedTrack;
    if (!track?.animated || track.frameCount < 2) { dec.close(); return null; }
    const frames = [];
    let at = 0, bytes = 0;
    for (let i = 0; i < track.frameCount; i++) {
      const { image } = await dec.decode({ frameIndex: i });
      const bitmap = await createImageBitmap(image, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const ms = Math.max(20, (image.duration ?? 100000) / 1000);     // browsers floor a gif's frame time too
      image.close();
      bytes += bitmap.width * bitmap.height * 4;
      if (bytes > MAX_ANIM_BYTES) { bitmap.close(); break; }           // a long one: loop what fits
      frames.push({ bitmap, start: at }); at += ms;
    }
    dec.close();
    const tex = new THREE.Texture(frames[0].bitmap);
    tex.flipY = false; tex.premultiplyAlpha = false;
    finish(tex);
    let shown = 0;
    // Called by the stack once a frame.
    const update = (seconds) => {
      const t = (seconds * 1000) % at;
      let i = shown;
      if (frames[i].start > t) i = 0;
      while (i + 1 < frames.length && frames[i + 1].start <= t) i++;
      if (i !== shown) { shown = i; tex.image = frames[i].bitmap; tex.needsUpdate = true; }
    };
    return { texture: tex, linear: 0, update, dispose() { tex.dispose(); for (const f of frames) f.bitmap.close(); } };
  } catch { try { dec?.close(); } catch {} return null; }
}
