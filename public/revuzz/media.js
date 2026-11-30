// Image inputs for an imported ReVuzz project: kept in IndexedDB (they are too big for localStorage)
// under their file names, and decoded into textures set up as ReVuzz's TextureSlot does: rows top-down
// (v = 0 is the top of the image), repeat wrap, a full mip chain, and no sRGB decode (shaders linearise
// LDR images themselves). An .hdr or .exr is linear float, flagged to the shader as <name>Linear = 1.
import * as THREE from 'three';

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

// Returns { texture, linear } for a stored image, or null if it isn't stored. Throws if it won't decode.
export async function loadTexture(name) {
  const blob = await getMedia(name);
  if (!blob) return null;
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'hdr' || ext === 'exr') {
    const mod = ext === 'hdr' ? await import('three/addons/loaders/RGBELoader.js') : await import('three/addons/loaders/EXRLoader.js');
    const loader = ext === 'hdr' ? new mod.RGBELoader() : new mod.EXRLoader();
    loader.setDataType(THREE.HalfFloatType);
    const d = loader.parse(await blob.arrayBuffer());
    const tex = new THREE.DataTexture(d.data, d.width, d.height, d.format ?? THREE.RGBAFormat, THREE.HalfFloatType);
    // three's .hdr data is top-down already; its .exr data is bottom-up, so flip that on upload.
    tex.flipY = ext === 'exr';
    return { texture: finish(tex), linear: 1 };
  }
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const tex = new THREE.Texture(bitmap);
  tex.flipY = false;
  tex.premultiplyAlpha = false;
  return { texture: finish(tex), linear: 0 };
}
