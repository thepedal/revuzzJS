#version 460 core
/*@revuzz
{ "kind": "geometry", "blend": "normal", "material": true,
  "textures": ["uTexGround"],
  "params": [
    {"name":"uGroundY","type":"float","default":0.0,"min":-4.0,"max":2.0,"desc":"Ground height (world Y)."},
    {"name":"uUndulate","type":"float","default":0.0,"min":0.0,"max":3.0,"desc":"Terrain amplitude (0 = dead flat)."},
    {"name":"uTint","type":"color","default":[1.0,1.0,1.0],"desc":"Overall ground tint."},

    {"name":"uUndScale","type":"float","default":0.08,"min":0.01,"max":0.5,"group":"Terrain","groupOpen":true,"desc":"Base frequency (larger = tighter features)."},
    {"name":"uRoughness","type":"float","default":0.5,"min":0.2,"max":0.72,"group":"Terrain","desc":"Fractal gain: high = rougher, craggier."},
    {"name":"uRidge","type":"float","default":0.0,"min":0.0,"max":1.0,"group":"Terrain","desc":"Billowy dunes (0) to sharp mountain ridges (1)."},
    {"name":"uWarp","type":"float","default":0.0,"min":0.0,"max":1.0,"group":"Terrain","desc":"Domain warp: eroded, flowing, valley-carved forms."},
    {"name":"uDetail","type":"float","default":0.2,"min":0.0,"max":1.0,"group":"Terrain","desc":"High-frequency shading relief (normal only, not marched)."},

    {"name":"uHorizon","type":"float","default":1.0,"min":0.3,"max":3.0,"group":"Horizon","desc":"Distance over which relief fades flat for a clean horizon."},

    {"name":"uTexScale","type":"float","default":0.4,"min":0.05,"max":2.0,"group":"Surface","desc":"Detail texture scale."},
    {"name":"uTexVary","type":"float","default":0.0,"min":0.0,"max":1.0,"group":"Surface","desc":"Tile seam / repetition hiding."},
    {"name":"uMacroVary","type":"float","default":0.0,"min":0.0,"max":1.0,"group":"Surface","desc":"Large-scale colour patchiness across the ground."},

    {"name":"uRockTint","type":"color","default":[0.42,0.40,0.38],"group":"Strata","desc":"Colour of steep slopes (cliff / rock)."},
    {"name":"uRockAmt","type":"float","default":0.0,"min":0.0,"max":1.0,"group":"Strata","desc":"How strongly slopes turn to rock."},
    {"name":"uRockSlope","type":"float","default":0.55,"min":0.0,"max":1.0,"group":"Strata","desc":"Slope at which rock takes over (0 = gentle, 1 = only cliffs)."},
    {"name":"uSnowTint","type":"color","default":[0.92,0.94,1.0],"group":"Strata","desc":"Colour of high ground (snow / peak)."},
    {"name":"uSnowAmt","type":"float","default":0.0,"min":0.0,"max":1.0,"group":"Strata","desc":"How strongly high ground turns to snow."},
    {"name":"uSnowLine","type":"float","default":1.0,"min":-2.0,"max":4.0,"group":"Strata","desc":"World height at which snow begins."},
    {"name":"uSnowSlope","type":"float","default":0.35,"min":0.0,"max":1.0,"group":"Strata","desc":"How much steep faces shed snow (0 = full blanket, 1 = only flats)."},

    {"name":"uAO","type":"float","default":0.5,"min":0.0,"max":1.0,"group":"Occlusion","desc":"Valley / crease ambient occlusion strength (feeds the light pass)."},

    {"name":"uRough","type":"float","default":0.9,"min":0.0,"max":1.0,"group":"Material","groupOpen":true,"desc":"PBR surface roughness (0 = wet-gloss, 1 = dry matte earth). NOTE: distinct from Terrain's uRoughness (fractal gain)."},
    {"name":"uMetal","type":"float","default":0.0,"min":0.0,"max":1.0,"group":"Material","desc":"PBR metalness (0 = rock/soil, 1 = ore-like metallic ground)."},
    {"name":"uEmit","type":"float","default":0.0,"min":0.0,"max":4.0,"group":"Material","desc":"v2.10.1: emission — self-lit glow (x albedo), fed to bloom. 0 = off. Scaled by the light layer's uEmissive."}
  ] }
*/

// GEOMETRY pass (deferred). Sibling of scene.frag: emits surface data into the G-buffer,
// NOT lit colour. A ray that reaches the terrain writes albedo/normal/AO/t; a ray that
// misses -> discard, so the forward sky layer beneath the stack shows through. The horizon
// is simply where the ground distance reaches FAR. All lighting (sun/moon/fog) is done by
// lighting.frag; add the sun term there for an outdoor read.
//
// This is the "central terrain" ground: a domain-warpable, ridge-blendable fractal height
// field with slope/height stratification (rock on cliffs, snow on peaks), high-frequency
// detail packed into the shading normal only, and real valley ambient occlusion written to
// the G-buffer. All of it is gated so uUndulate <= 0 stays the fast, dead-flat path.

in vec2 vUv;
layout(location = 0) out vec4 gAlbedo;   // rgb = LINEAR albedo, a = AO (1 = none)
layout(location = 1) out vec4 gNormal;   // xyz = world normal, w = hit distance t
layout(location = 2) out vec4 gMaterial; // v2.9.0: roughness / metal / reflectance (PBR)

uniform vec2  uResolution;
uniform float uTime;
uniform vec3  uCamPos;
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform vec3  uCamForward;
uniform float uCamFov;

uniform sampler2D uTexGround;

uniform float uGroundY;
uniform float uUndulate;
uniform vec3  uTint;

uniform float uUndScale;
uniform float uRoughness;
uniform float uRidge;
uniform float uWarp;
uniform float uDetail;

uniform float uHorizon;

uniform float uTexScale;
uniform float uTexVary;
uniform float uMacroVary;

uniform vec3  uRockTint;
uniform float uRockAmt;
uniform float uRockSlope;
uniform vec3  uSnowTint;
uniform float uSnowAmt;
uniform float uSnowLine;
uniform float uSnowSlope;

uniform float uAO;
uniform float uRough;
uniform float uMetal;
uniform float uEmit;   // v2.10.1

const float FAR = 100.0;   // MUST match scene.frag so the depth test is consistent
const int   OCT = 5;       // fractal octaves for the macro field (fixed -> cheap to unroll)

vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

// --- value noise (same construction as scene.frag, so the two shaders match) ---
float hash12(vec2 p){
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
float vnoise(vec2 p){
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash12(i), b = hash12(i + vec2(1, 0));
    float c = hash12(i + vec2(0, 1)), d = hash12(i + vec2(1, 1));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// --- fractal terrain field, in noise space, ~[0,1] ---------------------------------------
// One knob per axis of "character": uRoughness is the per-octave gain (how much the fine
// detail survives), uRidge folds each octave into a sharp crest (dunes -> mountains), and
// uWarp displaces the whole domain by a low-frequency noise vector for eroded, river-carved
// forms. Octave count is a fixed constant so the loop unrolls to a handful of noise taps;
// richness is dialled by amplitude (roughness), never by loop length.
float fbmTerrain(vec2 q){
    if (uWarp > 0.0){
        // domain warp: sample the field at a position that itself wobbles with the terrain
        vec2 w = vec2(vnoise(q * 0.5 + 11.5), vnoise(q * 0.5 + 3.7)) - 0.5;
        q += w * uWarp * 2.5;
    }
    float amp = 0.5, freq = 1.0, sum = 0.0, norm = 0.0;
    for (int o = 0; o < OCT; o++){
        float n = vnoise(q * freq);
        float r = 1.0 - abs(2.0 * n - 1.0);   // fold to a ridge...
        r *= r;                                // ...and sharpen the crest
        n = mix(n, r, uRidge);
        sum  += n * amp;
        norm += amp;
        freq *= 2.0;                           // lacunarity 2
        amp  *= uRoughness;                    // gain
    }
    return sum / max(norm, 1e-4);              // normalise back to ~0..1
}

// Full-amplitude macro height (world Y). NO distance fade — this is the honest terrain.
float terrainMacro(vec2 xz){
    if (uUndulate <= 0.0) return uGroundY;
    float h = fbmTerrain(xz * uUndScale);
    return uGroundY + (h - 0.5) * 2.0 * uUndulate;
}

// Macro height PLUS high-frequency relief, used ONLY for the shading normal. The extra
// octaves are never marched (the surface is smooth to the ray), they just tilt the normal
// so the light pass reads fine surface texture for free. Zero-mean, so it doesn't shift the
// surface it perturbs.
float terrainDetail(vec2 xz){
    float base = terrainMacro(xz);
    if (uDetail <= 0.0 || uUndulate <= 0.0) return base;
    vec2 q = xz * uUndScale;
    float d = (vnoise(q *  6.3) - 0.5) * 0.5
            + (vnoise(q * 13.1) - 0.5) * 0.25
            + (vnoise(q * 27.0) - 0.5) * 0.125;
    return base + d * uDetail * uUndulate * 0.6;
}

// March height field: the macro field with amplitude faded to flat at distance. Two reasons
// (unchanged from the original): the far horizon reads as a clean silhouette (the
// non-conservative SDF has nothing to overshoot out there, and the analytic floor can take
// over), and distant relief you can't resolve anyway is cheap to drop. Fade is by distance
// from the camera, so hills stay crisp underfoot. uHorizon scales the fade band.
float terrainMarch(vec2 xz){
    if (uUndulate <= 0.0) return uGroundY;
    float dist = length(xz - uCamPos.xz);
    float fade = 1.0 - smoothstep(18.0 * uHorizon, 45.0 * uHorizon, dist);
    if (fade <= 0.0) return uGroundY;
    return uGroundY + (terrainMacro(xz) - uGroundY) * fade;
}

// SDF as vertical distance to the (faded) height field. Exact for the flat case (normal is
// +Y, so vertical == Euclidean); undulation makes it a NON-conservative over-estimate on
// slopes, hence the conservative march step + analytic floor in main().
float map(vec3 p){ return p.y - terrainMarch(p.xz); }

// Same, but against the full DETAIL field — for the shading normal only. On the flattened
// far plane the absolute value is meaningless, but calcNormal uses only finite DIFFERENCES,
// so this yields the full dune/mountain relief (with detail) regardless of the actual (flat)
// surface height. That's what keeps the far band shading like terrain, not a dead strip.
float mapDetail(vec3 p){ return p.y - terrainDetail(p.xz); }

vec3 calcNormal(vec3 p){
    // Flat ground has a constant up-normal; skip the taps and any noise cost.
    if (uUndulate <= 0.0) return vec3(0.0, 1.0, 0.0);
    const float h = 0.01;    // wider epsilon than an object: hills are low-frequency
    const vec2  k = vec2(1.0, -1.0);
    return normalize(
        k.xyy * mapDetail(p + k.xyy * h) +
        k.yyx * mapDetail(p + k.yyx * h) +
        k.yxy * mapDetail(p + k.yxy * h) +
        k.xxx * mapDetail(p + k.xxx * h));
}

// Valley / crease ambient occlusion from the height field: sample a ring of neighbours at a
// few metres' radius; where the terrain around you sits higher than you do, you're in a
// hollow and get occluded. Cheap (one ring, macro field only), written to gAlbedo.a so the
// light pass darkens creases in its ambient term. Kept out of the march loop — evaluated
// once, on the hit point.
float terrainAO(vec3 p){
    if (uAO <= 0.0 || uUndulate <= 0.0) return 1.0;
    float h0  = terrainMacro(p.xz);
    float occ = 0.0;
    const int N = 6;
    const float r = 0.7;                       // world-space ring radius
    for (int i = 0; i < N; i++){
        float a = 6.2831853 * float(i) / float(N);
        vec2  o = vec2(cos(a), sin(a)) * r;
        occ += max(terrainMacro(p.xz + o) - h0, 0.0);
    }
    occ /= float(N);
    // normalise the occlusion by amplitude so the AO read is roughly scale-independent
    return clamp(1.0 - occ * uAO * (1.5 / max(uUndulate, 0.15)), 0.25, 1.0);
}

// --- texturing: planar XZ with the same seam-hiding as scene.frag's sampleTex ------------
vec3 sampleGround(vec2 wuv){
    vec2 sz = vec2(textureSize(uTexGround, 0));
    // v2.14.4: an EMPTY slot is the engine's 1x1 black placeholder; treat it as white so the tint
    // alone sets the colour (it used to multiply the whole ground to black).
    if (sz.x <= 1.0 && sz.y <= 1.0) return vec3(1.0);
    float aspect = sz.x / max(sz.y, 1.0);
    vec2 uv = wuv * uTexScale;
    uv.y *= aspect;
    vec2 ddx = dFdx(uv), ddy = dFdy(uv);
    if (uTexVary <= 0.001) return textureGrad(uTexGround, uv, ddx, ddy).rgb;
    float kk = vnoise(wuv * 0.5);
    float l  = kk * 8.0;
    float f  = fract(l);
    float ia = floor(l), ib = ia + 1.0;
    vec2 offa = sin(vec2(3.0, 7.0) * ia) * uTexVary;
    vec2 offb = sin(vec2(3.0, 7.0) * ib) * uTexVary;
    vec3 ca = textureGrad(uTexGround, uv + offa, ddx, ddy).rgb;
    vec3 cb = textureGrad(uTexGround, uv + offb, ddx, ddy).rgb;
    return mix(ca, cb, smoothstep(0.2, 0.8, f));
}

// Slope- and height-based stratification. The base ground is the detail texture * tint; rock
// (by slope) and snow (by world height) are then composited OVER that finished colour with a
// mix, NOT folded into the tint — a multiplicative tint can only ever DARKEN, so a light layer
// like snow multiplied over mid-tone soil is a near no-op. Each stratum keeps a little texture
// grain (modulated, not replaced) so the surface never reads as dead-flat paint. Large-scale
// macro variation breaks up the flats.
vec3 stratify(vec3 p, vec3 n){
    vec3 tex = toLinear(sampleGround(p.xz));       // linear detail texture
    float texL = dot(tex, vec3(0.33));             // rough luminance, for grain modulation
    float slope = clamp(1.0 - n.y, 0.0, 1.0);      // 0 flat .. 1 vertical

    // base ground = texture * tint, with optional large-scale patchiness
    vec3 baseTint = toLinear(uTint);
    if (uMacroVary > 0.0){
        float m = vnoise(p.xz * uUndScale * 0.35) - 0.5;
        baseTint *= 1.0 + m * uMacroVary;
    }
    vec3 col = tex * baseTint;

    // rock on steep slopes — composited over, keeping the texture grain
    if (uRockAmt > 0.0){
        float rock = smoothstep(uRockSlope, min(uRockSlope + 0.22, 1.0), slope);
        vec3 rockCol = toLinear(uRockTint) * (0.5 + tex);   // grain-modulated rock
        col = mix(col, rockCol, clamp(rock * uRockAmt, 0.0, 1.0));
    }

    // snow on high ground — covers the ground (mix over), so a light snow colour actually reads
    if (uSnowAmt > 0.0){
        float snow = smoothstep(uSnowLine - 0.35, uSnowLine + 0.35, p.y);
        snow *= 1.0 - uSnowSlope * slope;                   // steep faces shed snow (0 = full blanket)
        // clean, bright snow with its OWN faint sparkle — do NOT tint it by the soil texture,
        // which only drags it back toward tan. Sparkle can push slightly over 1 to catch bloom.
        float sparkle = vnoise(p.xz * 6.0) * vnoise(p.xz * 17.0);
        vec3 snowCol = toLinear(uSnowTint) * (0.96 + 0.12 * sparkle);
        col = mix(col, snowCol, clamp(snow * uSnowAmt, 0.0, 1.0));
    }

    return col;
}

void main(){
    vec2 uv = vUv * 2.0 - 1.0;
    uv.x *= uResolution.x / uResolution.y;
    float focal = 1.0 / tan(0.5 * uCamFov);
    vec3 ro = uCamPos;
    vec3 rd = normalize(uv.x * uCamRight + uv.y * uCamUp + focal * uCamForward);

    // Early-out for rays pointing at or above the horizon over flat ground: they never hit,
    // so hand the whole upper half of the frame to the sky without marching.
    if (uUndulate <= 0.0 && rd.y >= -1e-4 && ro.y >= uGroundY) discard;

    // Non-conservative when undulating, so a constant conservative step. Ridged and warped
    // fields are steeper than smooth ones, so shorten the step further as those rise; the far
    // horizon is still handled by the analytic floor below, NOT by ever-smaller steps (which
    // just exhaust the iteration budget on grazing rays). Flat ground is an exact SDF -> full.
    float stepScale = 0.95;
    if (uUndulate > 0.0){
        stepScale = mix(0.5, 0.4, clamp(uRidge, 0.0, 1.0));
        stepScale *= mix(1.0, 0.9, clamp(uWarp, 0.0, 1.0));
    }

    int MAXI = 320 + int(step(1.0e20, uTime));   // non-constant bound: no static unroll
    float t = 0.02;
    bool hit = false;
    for (int i = 0; i < MAXI; i++){
        vec3 p = ro + rd * t;
        float d = map(p);
        if (d < 0.0006 * t + 0.0004){ hit = true; break; }
        t += d * stepScale;
        if (t > FAR) break;
    }

    // Analytic floor for the far field: a descending ray that ran out of march budget still
    // has an exact answer where the terrain has faded flat — the base plane y=uGroundY. Accept
    // that hit only where the displacement there is negligible (the far, flattened region), so
    // near hills are never wrongly skipped. This is what makes the horizon a clean edge instead
    // of the ragged sky-through slivers left by exhausted grazing rays.
    if (!hit && rd.y < -1e-4){
        float tp = (uGroundY - ro.y) / rd.y;
        if (tp > 0.0 && tp <= FAR){
            vec3 pp = ro + rd * tp;
            if (abs(terrainMarch(pp.xz) - uGroundY) < 0.02){ t = tp; hit = true; }
        }
    }
    if (!hit) discard;                       // genuine miss -> sky shows through from below

    vec3 p = ro + rd * t;
    vec3 n = calcNormal(p);
    float ao = terrainAO(p);
    vec3 albedo = stratify(p, n);            // linear, already includes uTint

    gAlbedo = vec4(albedo, ao);              // linear, UNLIT; AO into .a for the light pass
    gNormal = vec4(n, t);                    // world normal + hit distance
    gMaterial = vec4(uRough, uMetal, 0.5, uEmit); // PBR: roughness, metal, reflectance (0.5 -> 4% F0)
    gl_FragDepth = clamp(t / FAR, 0.0, 1.0); // nearest surface wins across geometry layers
}
