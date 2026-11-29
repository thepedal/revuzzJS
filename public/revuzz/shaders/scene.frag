#version 460 core
/*@revuzz
{
  "kind": "geometry",
  "blend": "normal",
  "material": true,
  "textures": [
    "uTexFloor",
    "uTexWall",
    "uTexCeil"
  ],
  "params": [
    {
      "name": "uHalfW",
      "type": "float",
      "default": 4.0,
      "min": 2.5,
      "max": 8.0,
      "desc": "Room half-width.",
      "group": "Room",
      "groupOpen": true
    },
    {
      "name": "uHalfD",
      "type": "float",
      "default": 4.0,
      "min": 2.5,
      "max": 8.0,
      "desc": "Room half-depth.",
      "group": "Room"
    },
    {
      "name": "uHeight",
      "type": "float",
      "default": 3.2,
      "min": 2.0,
      "max": 6.0,
      "desc": "Room height.",
      "group": "Room"
    },
    {
      "name": "uCorner",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 8.0,
      "desc": "Corner rounding (box toward circle).",
      "group": "Room"
    },
    {
      "name": "uWobbleAmp",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.2,
      "desc": "Wall wobble amplitude.",
      "group": "Shape"
    },
    {
      "name": "uWobbleFreq",
      "type": "float",
      "default": 5.0,
      "min": 0.0,
      "max": 12.0,
      "desc": "Wall wobble lobe count.",
      "group": "Shape"
    },
    {
      "name": "uWobblePhase",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Wall wobble phase.",
      "group": "Shape"
    },
    {
      "name": "uDome",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Ceiling dome amount.",
      "group": "Shape"
    },
    {
      "name": "uFillet",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Cove radius where walls meet floor/ceiling.",
      "group": "Shape"
    },
    {
      "name": "uSphere",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Morph the room toward a sphere.",
      "group": "Shape"
    },
    {
      "name": "uWallWrap",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Wall UV mode (planar to cylindrical).",
      "group": "Surface"
    },
    {
      "name": "uTexScale",
      "type": "float",
      "default": 0.4,
      "min": 0.05,
      "max": 2.0,
      "desc": "Surface texture scale.",
      "group": "Surface"
    },
    {
      "name": "uTexVary",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Tile seam / repetition hiding.",
      "group": "Surface"
    },
    {
      "name": "uFloorTint",
      "type": "color",
      "default": [
        1.0,
        1.0,
        1.0
      ],
      "desc": "Floor tint.",
      "group": "Colours"
    },
    {
      "name": "uWallTint",
      "type": "color",
      "default": [
        1.0,
        1.0,
        1.0
      ],
      "desc": "Wall tint.",
      "group": "Colours"
    },
    {
      "name": "uCeilTint",
      "type": "color",
      "default": [
        1.0,
        1.0,
        1.0
      ],
      "desc": "Ceiling tint.",
      "group": "Colours"
    },
    {"name":"uRough","type":"float","default":0.75,"min":0.0,"max":1.0,"desc":"PBR surface roughness (0 = mirror-gloss, 1 = matte). Map for a wet/polish sweep.","group":"Material","groupOpen":true},
    {"name":"uMetal","type":"float","default":0.0,"min":0.0,"max":1.0,"desc":"PBR metalness (0 = dielectric paint/plaster, 1 = bare-metal room).","group":"Material"},
    {"name":"uEmit","type":"float","default":0.0,"min":0.0,"max":4.0,"desc":"v2.10.1: emission — self-lit glow (× albedo), fed to bloom. 0 = off. Scaled globally by the light layer's uEmissive; suppressed by metalness.","group":"Material"}
  ]
}
*/

// GEOMETRY pass (deferred). Emits surface data — not lit colour — into the G-buffer:
//   gAlbedo = (linear albedo, 0)        gNormal = (world normal, hit distance t)
// and gl_FragDepth = t/FAR so the depth test picks the nearest surface across geometry
// layers (occlusion for free). All lighting lives in the light pass (lighting.frag).
// A ray MISS discards, so an object layer over the room lets the room show beneath it.

in vec2 vUv;
layout(location = 0) out vec4 gAlbedo;
layout(location = 1) out vec4 gNormal;
layout(location = 2) out vec4 gMaterial;  // v2.9.0: roughness / metal / reflectance for the PBR light pass

uniform vec2  uResolution;
uniform float uTime;
uniform vec3  uCamPos;
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform vec3  uCamForward;
uniform float uCamFov;

uniform sampler2D uTexFloor;
uniform sampler2D uTexWall;
uniform sampler2D uTexCeil;

uniform float uHalfW;
uniform float uHalfD;
uniform float uHeight;
uniform float uCorner;
uniform float uWobbleAmp;
uniform float uWobbleFreq;
uniform float uWobblePhase;
uniform float uDome;
uniform float uFillet;
uniform float uSphere;
uniform float uWallWrap;
uniform float uTexScale;
uniform float uTexVary;
uniform vec3  uFloorTint;
uniform vec3  uWallTint;
uniform vec3  uCeilTint;
uniform float uRough;
uniform float uMetal;
uniform float uEmit;   // v2.10.1

const float PI  = 3.14159265;
const float TAU = 6.28318531;
const float FAR = 100.0;   // depth-normalisation + march far limit (shared across geometry layers)

vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

float smax(float a, float b, float k){
    if (k <= 0.0) return max(a, b);
    float h = clamp(0.5 - 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) + k * h * (1.0 - h);
}
float sdEllipsoid(vec3 p, vec3 r){
    float k0 = length(p / r);
    float k1 = length(p / (r * r));
    return k0 * (k0 - 1.0) / max(k1, 1e-6);
}
float sdRoundBox2D(vec2 p, vec2 b, float r){
    vec2 q = abs(p) - b;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float wallSDF(vec2 xz){
    float r = clamp(uCorner, 0.0, min(uHalfW, uHalfD));
    float d = sdRoundBox2D(xz, vec2(uHalfW, uHalfD) - r, r);
    if (uWobbleAmp > 0.0){
        float k   = floor(uWobbleFreq + 0.5);
        float ang = atan(xz.y, xz.x);
        d += uWobbleAmp * sin(k * ang + uWobblePhase * TAU);
    }
    return d;
}
float roomSDF(vec3 p){
    float w = wallSDF(p.xz);
    float inset = clamp(-w / max(min(uHalfW, uHalfD), 0.001), 0.0, 1.0);
    float domeH = min(uHalfW, uHalfD) * 0.6;
    float ceilY = uHeight + uDome * domeH * smoothstep(0.0, 1.0, inset);
    float slab = max(-p.y, p.y - ceilY);
    float k = uFillet * 0.5 * min(min(uHalfW, uHalfD), uHeight * 0.5);
    float room = smax(w, slab, k);
    if (uSphere > 0.0){
        vec3 c   = vec3(0.0, uHeight * 0.5, 0.0);
        vec3 rad = vec3(uHalfW, uHeight * 0.5, uHalfD);
        room = mix(room, sdEllipsoid(p - c, rad), clamp(uSphere, 0.0, 1.0));
    }
    return room;
}
float sceneDist(vec3 p){ return -roomSDF(p); }

vec3 calcNormal(vec3 p){
    vec2 e = vec2(0.0015, 0.0);
    return normalize(vec3(
        sceneDist(p + e.xyy) - sceneDist(p - e.xyy),
        sceneDist(p + e.yxy) - sceneDist(p - e.yxy),
        sceneDist(p + e.yyx) - sceneDist(p - e.yyx)));
}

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
vec3 sampleTex(sampler2D s, vec2 wuv){
    vec2 sz = vec2(textureSize(s, 0));
    // v2.14.4: an EMPTY slot (the 1x1 black placeholder) reads as white, so the tint alone sets the
    // colour instead of the surface rendering black — same rule as ground.frag.
    if (sz.x <= 1.0 && sz.y <= 1.0) return vec3(1.0);
    float aspect = sz.x / max(sz.y, 1.0);
    vec2 uv = wuv * uTexScale;
    uv.y *= aspect;
    vec2 ddx = dFdx(uv), ddy = dFdy(uv);
    if (uTexVary <= 0.001) return textureGrad(s, uv, ddx, ddy).rgb;
    float k  = vnoise(wuv * 0.5);
    float l  = k * 8.0;
    float f  = fract(l);
    float ia = floor(l), ib = ia + 1.0;
    vec2 offa = sin(vec2(3.0, 7.0) * ia) * uTexVary;
    vec2 offb = sin(vec2(3.0, 7.0) * ib) * uTexVary;
    vec3 ca = textureGrad(s, uv + offa, ddx, ddy).rgb;
    vec3 cb = textureGrad(s, uv + offb, ddx, ddy).rgb;
    return mix(ca, cb, smoothstep(0.2, 0.8, f));
}
vec3 sampleWall(vec3 p, vec3 n){
    if (uWallWrap > 0.5){
        float ang  = atan(p.z, p.x);
        float rnom = 0.5 * (uHalfW + uHalfD);
        return sampleTex(uTexWall, vec2(ang * rnom, p.y));
    }
    vec2 wuv = abs(n.x) > abs(n.z) ? p.zy : p.xy;
    return sampleTex(uTexWall, wuv);
}
// Normal-blended per-surface albedo (LINEAR). No lighting here — that's the light pass.
vec3 shadeSurface(vec3 p, vec3 n){
    float wy    = pow(abs(n.y), 4.0);
    float wside = pow(clamp(length(n.xz), 0.0, 1.0), 4.0);
    float wfloor = n.y >= 0.0 ? wy : 0.0;
    float wceil  = n.y <  0.0 ? wy : 0.0;
    float sum = wfloor + wceil + wside + 1e-5;
    vec3 fC = toLinear(sampleTex(uTexFloor, p.xz)) * toLinear(uFloorTint);
    vec3 cC = toLinear(sampleTex(uTexCeil,  p.xz)) * toLinear(uCeilTint);
    vec3 wC = toLinear(sampleWall(p, n))           * toLinear(uWallTint);
    return (fC * wfloor + cC * wceil + wC * wside) / sum;
}

void main(){
    vec2 uv = vUv * 2.0 - 1.0;
    uv.x *= uResolution.x / uResolution.y;
    float focal = 1.0 / tan(0.5 * uCamFov);
    vec3 ro = uCamPos;
    vec3 rd = normalize(uv.x * uCamRight + uv.y * uCamUp + focal * uCamForward);

    float t = 0.02;
    bool hit = false;
    for (int i = 0; i < 360; i++){
        float d = sceneDist(ro + rd * t);
        if (d < 0.0006 * t + 0.0004){ hit = true; break; }
        t += d * 0.55;
        if (t > FAR) break;
    }
    if (!hit) discard;                       // miss -> leave the G-buffer to the layer below

    vec3 p = ro + rd * t;
    vec3 n = calcNormal(p);
    vec3 albedo = shadeSurface(p, n);

    gAlbedo = vec4(albedo, 1.0);             // linear, UNLIT; a = AO (1 = none for the room)
    gNormal = vec4(n, t);                    // world normal + hit distance
    gMaterial = vec4(uRough, uMetal, 0.5, uEmit); // PBR: roughness, metal, reflectance (0.5 -> 4% F0)
    gl_FragDepth = clamp(t / FAR, 0.0, 1.0); // nearest surface wins across geometry layers
}
