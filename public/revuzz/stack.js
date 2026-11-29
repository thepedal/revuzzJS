// A three.js port of the forward half of ReVuzz's LayerStack (Render/LayerStack.cs):
//
//   content   : layer shader -> scratch (or its own history if feedback; effects sample the accumulator as uPrevious)
//   composite : composite.frag blends scratch over the accumulator -> the other accumulator, then swap
//   present   : present.frag copies the final accumulator to the screen
//
// Targets are half-float like ReVuzz's RGBA16F, so shaders work in linear HDR and a tonemap layer
// (tonemap_agx.frag / tonemap_aces.frag) at the top of the stack does the display encode, as in ReVuzz.
import * as THREE from 'three';
import { parseHeader, toWebGL2, VERTEX, missingUniforms } from './glsl.js';

const BASE = new URL('./shaders/', import.meta.url);

export async function fetchShader(file) {
  const res = await fetch(new URL(file, BASE));
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  return res.text();
}

function material(src, extra = {}) {
  const uniforms = {};
  for (const [k, v] of Object.entries(extra)) uniforms[k] = { value: v };
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERTEX, fragmentShader: toWebGL2(src),
    uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
  });
}

function target(w, h) {
  return new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
  });
}

// layers: from project.parseProject(). sources: { 'plasma.frag': '<glsl>' , composite.frag, present.frag }.
export function createStack(renderer, layers, sources) {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  scene.add(quad);

  const composite = material(sources['composite.frag'], { uDst: null, uSrc: null, uBlend: 0, uOpacity: 1 });
  const present = material(sources['present.frag'], { uTex: null, uDither: 1 });

  let w = 2, h = 2;
  let acc = [target(w, h), target(w, h)], scratch = target(w, h);

  const live = layers.map((l) => {
    const src = sources[l.shader];
    const header = parseHeader(src);
    const u = { uTime: 0, uBeat: 0, uBar: 0, uResolution: new THREE.Vector2(w, h), uPrevious: null, uFeedback: null, uAux: null, uHasAux: 0 };
    for (const p of header.params) {
      if (p.type === 'color') {
        const c = l.colors[p.name] ?? p.default ?? [1, 1, 1];
        u[p.name] = new THREE.Vector3(c[0], c[1], c[2]);
      } else if (typeof p.default === 'number' || p.type === 'float') {
        u[p.name] = Number(l.bases[p.name] ?? p.default ?? 0);
      }
    }
    const missing = missingUniforms(src, header);
    if (missing.length) console.warn(`[revuzz] ${l.name} (${l.shader}) uses ${missing.join(', ')}, which this port doesn't set`);
    const feedback = l.feedback || header.feedback;
    // An aux producer draws into its own buffer and is never composited; a tiling one repeats and is mipmapped.
    let aux = null;
    if (header.aux) {
      aux = target(w, h);
      if (header.auxMip) {
        Object.assign(aux.texture, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
          generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
      }
    }
    const consumesAux = !header.aux && /\buAux\b/.test(src);
    return { ...l, header, feedback, aux, consumesAux, mat: material(src, u), hist: feedback ? [target(w, h), target(w, h)] : null };
  });
  const targets = () => [...acc, scratch, ...live.flatMap((l) => [...(l.hist ?? []), ...(l.aux ? [l.aux] : [])])];

  function draw(mat, rt) {
    quad.material = mat;
    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
  }

  return {
    layers: live,
    resize(width, height) {
      w = Math.max(2, Math.floor(width)); h = Math.max(2, Math.floor(height));
      for (const t of targets()) t.setSize(w, h);
      for (const l of live) l.mat.uniforms.uResolution.value.set(w, h);
    },
    // The caller sets param uniforms on layers[i].mat first. time/beat/bar as ReVuzz pushes them.
    render({ time, beat, bar }) {
      const keep = renderer.autoClear;
      renderer.autoClear = false;
      renderer.setRenderTarget(acc[0]);
      renderer.setClearColor(0x000000, 1);
      renderer.clear(true, false, false);
      // Pair aux producers and consumers by order of appearance among enabled layers, as ReVuzz does.
      const producers = live.filter((l) => l.enabled && l.aux);
      let consumer = 0;
      for (const l of live) {
        if (!l.enabled) continue;
        const u = l.mat.uniforms;
        u.uTime.value = time; u.uBeat.value = beat; u.uBar.value = bar;
        u.uPrevious.value = acc[0].texture;
        if (l.aux) { draw(l.mat, l.aux); continue; }
        if (l.consumesAux) {
          const p = producers[consumer++];
          u.uAux.value = p ? p.aux.texture : null;
          u.uHasAux.value = p ? 1 : 0;
        }
        let content = scratch;
        if (l.hist) { u.uFeedback.value = l.hist[0].texture; content = l.hist[1]; }
        draw(l.mat, content);
        composite.uniforms.uDst.value = acc[0].texture;
        composite.uniforms.uSrc.value = content.texture;
        composite.uniforms.uBlend.value = l.blend;
        composite.uniforms.uOpacity.value = l.opacity;
        draw(composite, acc[1]);
        acc = [acc[1], acc[0]];
        if (l.hist) l.hist = [l.hist[1], l.hist[0]];
      }
      present.uniforms.uTex.value = acc[0].texture;
      draw(present, null);
      renderer.autoClear = keep;
    },
    dispose() {
      for (const t of targets()) t.dispose();
      for (const l of live) l.mat.dispose();
      composite.dispose(); present.dispose(); quad.geometry.dispose();
    },
  };
}
