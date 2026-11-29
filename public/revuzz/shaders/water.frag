#version 460 core
/*@revuzz
{ "kind": "geometry", "blend": "normal", "material": true,
  "params": [
    {"name":"uWaterY","type":"float","default":-0.6,"min":-4.0,"max":2.0,"desc":"Water level (world Y). Water shows wherever the terrain dips below this."},
    {"name":"uDeep","type":"color","default":[0.02,0.08,0.12],"desc":"Deep-water colour."},
    {"name":"uShallow","type":"color","default":[0.20,0.55,0.60],"desc":"Shallow-water colour (near shore)."},

    {"name":"uWaveScale","type":"float","default":0.5,"min":0.05,"max":2.0,"group":"Waves","groupOpen":true,"desc":"Ripple frequency (larger = tighter ripples)."},
    {"name":"uWaveAmp","type":"float","default":0.3,"min":0.0,"max":1.0,"group":"Waves","desc":"Ripple strength (normal tilt; the surface stays flat)."},
    {"name":"uWaveSpeed","type":"float","default":0.6,"min":0.0,"max":3.0,"group":"Waves","desc":"Ripple animation speed."},
    {"name":"uWaveDir","type":"float","default":0.0,"min":0.0,"max":1.0,"group":"Waves","desc":"Main swell direction (0..1 = full turn). Good OSC target."},
    {"name":"uChop","type":"float","default":0.3,"min":0.0,"max":1.0,"group":"Waves","desc":"Choppy noise detail on top of the swell."},

    {"name":"uDepthFade","type":"float","default":2.0,"min":0.1,"max":8.0,"group":"Colour","desc":"Depth over which colour reaches full deep."},
    {"name":"uSkyTint","type":"color","default":[0.55,0.70,0.90],"group":"Colour","desc":"Colour picked up at grazing angles (match your sky)."},
    {"name":"uFresnel","type":"float","default":0.4,"min":0.0,"max":1.0,"group":"Colour","desc":"How strongly grazing angles take the sky tint."},

    {"name":"uShoreW","type":"float","default":0.12,"min":0.0,"max":1.0,"group":"Shore","desc":"Foam band width (in world height above the bed)."},
    {"name":"uFoam","type":"float","default":0.6,"min":0.0,"max":1.0,"group":"Shore","desc":"Shoreline foam intensity."},

    {"name":"uClarity","type":"float","default":0.0,"min":0.0,"max":1.0,"group":"Clarity","desc":"See-through shallows: dither-reveals the terrain beneath (needs the ground layer below)."},
    {"name":"uClarityDepth","type":"float","default":0.6,"min":0.05,"max":3.0,"group":"Clarity","desc":"Depth over which the water clouds back to opaque."},

    {"name":"uRough","type":"float","default":0.06,"min":0.0,"max":1.0,"group":"Material","groupOpen":true,"desc":"PBR surface roughness. Low = sharp sun/moon glints (calm water); raise for a broad, choppy sheen. Water is dielectric (metal 0, F0 ~2%)."},
    {"name":"uEmit","type":"float","default":0.0,"min":0.0,"max":4.0,"group":"Material","desc":"v2.10.1: emission — self-lit glow (x albedo), fed to bloom. 0 = off. Scaled by the light layer's uEmissive."}
  ] }
*/

// GEOMETRY pass (deferred). Sits ABOVE ground.frag and BELOW the sky in the stack. Writes a
// water surface into the G-buffer (albedo/normal/AO/t); a ray that misses the water plane, or
// where the terrain stands in front of it, discards so the ground (or sky) shows through.
// The light pass does all shading — the rippled normal we write is what gives moving
// highlights once the sun/moon terms are on.
//
// Placement is a flat plane at uWaterY, so it's intersected ANALYTICALLY (no march loop).
// Shoreline and water depth come from reading the terrain drawn below us through the standing
// uSceneNormal contract (unit 8): where the terrain rises above uWaterY the ground wins; where
// it sits below, we colour the water by how deep the bed is.
//
// Honest limits (see ReVuzz_Shader_Authoring "honest boundaries"): the water body is opaque
// unless uClarity dithers the shallows to reveal the terrain layer beneath; true mirror
// reflection of the scene is the light pass's job (or a forward uPrevious pass), not ours — we
// approximate the sky pickup with uSkyTint + fresnel. Tuned for looking DOWN onto water;
// submerged/looking-up is untuned.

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

// Standing contract: the geometry drawn BELOW this layer. xyz = world normal, a = hit
// distance t (a <= 0 means nothing there). Engine-bound to unit 8 for any geometry layer that
// declares it — no header entry, no app change.
uniform sampler2D uSceneNormal;

uniform float uWaterY;
uniform vec3  uDeep;
uniform vec3  uShallow;

uniform float uWaveScale;
uniform float uWaveAmp;
uniform float uWaveSpeed;
uniform float uWaveDir;
uniform float uChop;

uniform float uDepthFade;
uniform vec3  uSkyTint;
uniform float uFresnel;

uniform float uShoreW;
uniform float uFoam;

uniform float uClarity;
uniform float uClarityDepth;
uniform float uRough;
uniform float uEmit;   // v2.10.1

const float FAR = 100.0;   // MUST match scene.frag / ground.frag so the depth test is consistent

vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

// --- value noise (same construction as scene.frag / ground.frag) ---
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

// Surface height used only to derive the ripple normal — the plane itself stays flat, this
// just tilts the normal so the light pass reads moving water. A directional swell + a
// perpendicular cross-ripple + optional choppy noise.
float waveH(vec2 p){
    float tt  = uTime * uWaveSpeed;
    float ang = uWaveDir * 6.2831853;
    vec2  dir = vec2(cos(ang), sin(ang));
    vec2  q   = p * uWaveScale;

    float h  = sin(dot(q, dir) + tt) * 0.5;                            // main swell
    h       += sin(dot(q, vec2(dir.y, -dir.x)) * 1.7 + tt * 1.3) * 0.25; // cross-ripple

    // fine chop: 3 fast, higher-frequency octaves, each scrolling along the swell so it reads as
    // moving ripples. A single low-freq octave (the old version) collapsed into rounded blobs;
    // stacking higher frequencies breaks that up.
    float c = 0.0, amp = 0.5, f = 3.0;
    for (int i = 0; i < 3; i++){
        c   += (vnoise(q * f + dir * tt * (1.0 + float(i) * 0.4)) - 0.5) * amp;
        f   *= 2.1;
        amp *= 0.5;
    }
    return h + c * uChop;
}

// Ripple normal for the flat surface: finite-difference gradient of waveH, scaled by uWaveAmp.
vec3 waterNormal(vec2 p){
    const float e = 0.06;                      // small enough to resolve the fine chop octaves
    float h0 = waveH(p);
    float hx = waveH(p + vec2(e, 0.0));
    float hz = waveH(p + vec2(0.0, e));
    vec2  grad = vec2(hx - h0, hz - h0) / e;
    return normalize(vec3(-grad.x * uWaveAmp, 1.0, -grad.y * uWaveAmp));
}

void main(){
    vec2 uv = vUv * 2.0 - 1.0;
    uv.x *= uResolution.x / uResolution.y;
    float focal = 1.0 / tan(0.5 * uCamFov);
    vec3 ro = uCamPos;
    vec3 rd = normalize(uv.x * uCamRight + uv.y * uCamUp + focal * uCamForward);

    // Analytic ray/plane intersection at y = uWaterY. No march loop.
    if (abs(rd.y) < 1e-5) discard;                      // ray parallel to the water
    float t = (uWaterY - ro.y) / rd.y;
    if (t <= 0.0 || t > FAR) discard;                   // behind camera or beyond FAR

    vec3 p = ro + rd * t;                               // point on the water plane

    // Read the terrain drawn below us at this pixel (unit 8). Because our primary ray is built
    // identically to every geometry pass, reconstructing the terrain point with rd is exact.
    vec4  sc      = texture(uSceneNormal, vUv);
    bool  hasBed  = sc.a > 0.0;                         // false -> sky/void below (open water)
    float bedT    = sc.a;                               // terrain distance along this ray
    float bedY    = ro.y + rd.y * bedT;                 // terrain world height under this pixel

    // Coverage: if the terrain is NEARER than the water plane, land/a hill stands in front of
    // the water here -> let the ground show. This is the shoreline, following the terrain for free.
    if (hasBed && bedT < t) discard;

    // Water depth = how far the bed sits below the surface (open water reads as deep).
    float depth = hasBed ? max(uWaterY - bedY, 0.0) : uDepthFade * 4.0;

    // See-through shallows: dither-discard water pixels in proportion to clarity and shallowness,
    // revealing the terrain layer already in the buffer beneath us. A stable (time-invariant)
    // stipple so it doesn't sparkle; any SSAA/FXAA softens it toward smooth transparency.
    if (uClarity > 0.0 && hasBed){
        float shallow = 1.0 - clamp(depth / uClarityDepth, 0.0, 1.0);
        float reveal  = shallow * uClarity;
        if (hash12(gl_FragCoord.xy) < reveal) discard;
    }

    vec3 n = waterNormal(p.xz);

    // Body colour by depth, then a grazing-angle sky pickup (a cheap fresnel tint — NOT a real
    // reflection; that's the light pass / a forward pass), then shoreline foam.
    float depth01 = clamp(depth / uDepthFade, 0.0, 1.0);
    vec3  col     = mix(toLinear(uShallow), toLinear(uDeep), depth01);

    float fres = pow(1.0 - max(dot(n, -rd), 0.0), 5.0) * uFresnel;
    col = mix(col, toLinear(uSkyTint), fres);

    if (uFoam > 0.0 && hasBed){
        float foam = 1.0 - smoothstep(0.0, max(uShoreW, 1e-3), depth);
        foam *= 0.6 + 0.4 * vnoise(p.xz * uWaveScale * 3.0 + uTime * 0.3); // ragged edge
        col = mix(col, vec3(1.0), clamp(foam * uFoam, 0.0, 1.0));
    }

    gAlbedo = vec4(col, 1.0);                 // linear, UNLIT; AO = 1 (open water)
    gNormal = vec4(n, t);                     // rippled world normal + hit distance
    gMaterial = vec4(uRough, 0.0, 0.25, uEmit); // PBR: glossy dielectric (metal 0, reflectance 0.25 -> ~2% F0)
    gl_FragDepth = clamp(t / FAR, 0.0, 1.0);  // sorts against the terrain and the room
}
