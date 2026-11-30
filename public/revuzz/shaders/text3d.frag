#version 460 core
/*@revuzz {
  "kind": "geometry",
  "blend": "normal",
  "material": true,
  "params": [
    { "name": "uText", "type": "text", "default": "REVUZZ", "sdfPx": 256, "group": "Text", "groupOpen": true, "desc": "type your words — baked to a crisp SDF (drop a .ttf in shaders/fonts/)" },
    { "name": "uFont", "type": "font", "default": "", "group": "Text", "desc": "font: pick a .ttf from shaders/fonts/ (auto = first found)" },
    { "name": "uThresh", "type": "float", "default": 0.5,  "min": 0.2,  "max": 0.8, "group": "Text", "desc": "edge level (0.5 = the baked SDF edge; higher = bolder letters)" },

    { "name": "uPosX",    "type": "float", "default":  0.0, "min": -6.0, "max": 6.0, "group": "Placement", "desc": "world X" },
    { "name": "uPosY",    "type": "float", "default":  0.6, "min": -2.0, "max": 6.0, "group": "Placement", "desc": "world Y (height)" },
    { "name": "uPosZ",    "type": "float", "default":  0.0, "min": -6.0, "max": 6.0, "group": "Placement", "desc": "world Z" },
    { "name": "uSize",    "type": "float", "default":  1.5, "min":  0.2, "max": 6.0, "group": "Placement", "desc": "overall scale (letter height)" },
    { "name": "uYaw",     "type": "float", "default":  0.0, "min": -1.0, "max": 1.0, "group": "Placement", "desc": "turns; map uBar for 1 turn/bar" },
    { "name": "uPitch",   "type": "float", "default":  0.0, "min": -1.0, "max": 1.0, "group": "Placement", "desc": "turns" },
    { "name": "uRoll",    "type": "float", "default":  0.0, "min": -1.0, "max": 1.0, "group": "Placement", "desc": "turns" },

    { "name": "uExtrude", "type": "float", "default": 0.12, "min": 0.01, "max": 1.0, "group": "Extrude", "desc": "half-depth; map a band -> letters breathe" },
    { "name": "uBevel",   "type": "float", "default": 0.02, "min": 0.0,  "max": 0.2, "group": "Extrude", "desc": "edge rounding (offset) — catches a highlight" },
    { "name": "uWobble",  "type": "float", "default": 0.0,  "min": 0.0,  "max": 1.0, "group": "Extrude", "desc": "molten face displacement" },
    { "name": "uWobFreq", "type": "float", "default": 3.0,  "min": 0.5,  "max": 12.0, "group": "Extrude", "desc": "wobble frequency" },

    { "name": "uHue",      "type": "float", "default": 0.0,  "min": 0.0,  "max": 1.0, "group": "Colour", "desc": "hue rotation (map an LFO)" },
    { "name": "uEmissive", "type": "float", "default": 0.15, "min": 0.0,  "max": 4.0, "group": "Colour", "desc": "albedo lift for visibility + the bloom tail (map onset)" },
    { "name": "uColor",    "type": "color", "default": [0.95, 0.92, 0.86], "group": "Colour", "desc": "face colour" },
    { "name": "uSide",     "type": "color", "default": [0.95, 0.92, 0.86], "group": "Colour", "desc": "side-wall colour (defaults to the face colour; set differently for a two-tone look)" },

    { "name": "uEdgeWidth","type": "float", "default": 0.0, "min": 0.0,  "max": 0.1, "group": "Edge", "desc": "outline band (0 = off)" },
    { "name": "uEdgeGlow", "type": "float", "default": 0.0, "min": 0.0,  "max": 6.0, "group": "Edge", "desc": "outline HDR punch (map onset)" },
    { "name": "uEdgeColor","type": "color", "default": [1.0, 0.5, 0.1], "group": "Edge", "desc": "outline colour" },

    { "name": "uQuality",  "type": "float", "default": 160.0, "min": 24.0, "max": 256.0, "group": "Quality", "desc": "march step budget (raise toward 256 for very deep extrude at grazing angles)" },

    { "name": "uRough", "type": "float", "default": 0.35, "min": 0.0, "max": 1.0, "group": "Material", "groupOpen": true, "desc": "PBR roughness (0 = chrome/mirror, 1 = matte). Pairs with uMetal for chrome/gold letters." },
    { "name": "uMetal", "type": "float", "default": 0.0, "min": 0.0, "max": 1.0, "group": "Material", "desc": "PBR metalness. Set 1 + a gold/steel uColor for metallic type. NOTE: metals have no diffuse, so uEmissive's lift is suppressed as this rises." },
    { "name": "uEmit", "type": "float", "default": 0.0, "min": 0.0, "max": 4.0, "group": "Material", "desc": "v2.10.1: emission — self-lit glow (x albedo) for neon/hot type, fed to bloom. 0 = off. Scaled by the light layer's uEmissive; suppressed by metalness." }
  ]
} */

in vec2 vUv;
layout(location = 0) out vec4 gAlbedo;   // rgb = LINEAR albedo, a = AO (1 = none)
layout(location = 1) out vec4 gNormal;   // xyz = world normal, w = hit distance t
layout(location = 2) out vec4 gMaterial; // v2.9.0: roughness / metal / reflectance (PBR)

uniform vec2  uResolution;
uniform float uTime;

// shared camera — engine-set every frame for every layer
uniform vec3  uCamPos;
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform vec3  uCamForward;
uniform float uCamFov;

// the baked text SDF (single channel in .r; 0.5 = edge, >0.5 inside). The engine rasterises the
// "uText" string to this texture and binds it here — the param name IS the sampler name.
uniform sampler2D uText;

uniform float uThresh;
uniform float uPosX, uPosY, uPosZ, uSize, uYaw, uPitch, uRoll;
uniform float uExtrude, uBevel, uWobble, uWobFreq;
uniform float uHue, uEmissive;
uniform vec3  uColor, uSide;
uniform float uEdgeWidth, uEdgeGlow;
uniform vec3  uEdgeColor;
uniform float uQuality;
uniform float uRough, uMetal, uEmit;   // uEmit v2.10.1

const float FAR = 100.0;   // MUST match scene.frag so the depth test is consistent
const float TAU = 6.28318530718;

vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

mat3  gInvRot;
float gAspect;

vec3 hueRotate(vec3 c, float h){
    // rgb -> hsv (Sam Hocevar). NOTE: rgb2hsv and hsv2rgb use DIFFERENT K constants — reusing one
    // for both (an easy mistake) collapses every colour to grey, which then reads as warm-white under
    // a bright warm key. Identity at h == 0.
    const vec4 K1 = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
    vec4 p = mix(vec4(c.bg, K1.wz), vec4(c.gb, K1.xy), step(c.b, c.g));
    vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
    float d = q.x - min(q.w, q.y);
    float e = 1.0e-10;
    vec3 hsv = vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
    hsv.x = fract(hsv.x + h);                      // shift hue
    // hsv -> rgb (its own K)
    const vec4 K2 = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
    vec3 rgb = abs(fract(hsv.xxx + K2.xyz) * 6.0 - K2.www);
    return hsv.z * mix(K2.xxx, clamp(rgb - K2.xxx, 0.0, 1.0), hsv.y);
}

mat3 rotXYZ(float rx, float ry, float rz){
    float cx = cos(rx), sx = sin(rx);
    float cy = cos(ry), sy = sin(ry);
    float cz = cos(rz), sz = sin(rz);
    mat3 Rx = mat3(1,0,0, 0,cx,-sx, 0,sx,cx);
    mat3 Ry = mat3(cy,0,sy, 0,1,0, -sy,0,cy);
    mat3 Rz = mat3(cz,-sz,0, sz,cz,0, 0,0,1);
    return Rz * Ry * Rx;
}

// 2D signed distance of the text at local plane coords (negative inside a letter). The bitmap is
// mapped to a plane 1 local unit tall, gAspect wide, so pixels stay square. The baked SDF crosses
// 0.5 sub-texel-accurately under bilinear sampling -> crisp edges at any on-screen size.
float glyphSDF(vec2 pl){
    vec2 uv = vec2(pl.x / max(gAspect, 1.0e-3) + 0.5, pl.y + 0.5);
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))))
        return 1.0;                       // outside the bitmap -> outside the text
    uv.y = 1.0 - uv.y;                    // baked top-down, like the image path
    float s = texture(uText, uv).r;       // metric: (s-0.5)*2*MaxDistLocal = signed local dist (+inside)
    // SDF_SCALE = 2 * TextSdfBaker.MaxDistLocal (0.5) = 1.0: recovers TRUE local distance. Fixed, not
    // a uniform — a user distance scale here only ever compressed the field and starved the marcher
    // (gaps stop reporting real distances), which was the deep-extrude/end-on munging. Metric always.
    const float SDF_SCALE = 1.0;
    float sd = (uThresh - s) * SDF_SCALE;
    // Gaps between letters report real, large distances -> big march steps (deep extrude near end-on
    // reaches the far letters). Kept strictly metric: bending it wrecks the extruded side-wall normals
    // at grazing angles. Any uv OUTSIDE the bitmap returns +1.0 (above); a missing font (s==0) reads
    // outside, so no phantom slab.
    return sd;
}

float opExtrude(float d2, float pz, float h){
    vec2 w = vec2(d2, abs(pz) - h);
    return min(max(w.x, w.y), 0.0) + length(max(w, vec2(0.0)));
}

float glyphMap(vec3 q){
    float d2 = glyphSDF(q.xy);
    float d  = opExtrude(d2, q.z, uExtrude);
    d -= uBevel;
    if (uWobble > 0.0)
        d -= uWobble * 0.08 * sin(TAU * q.x * uWobFreq) * sin(TAU * q.y * uWobFreq);
    return d;
}

float map(vec3 p){
    vec3 q = gInvRot * (p - vec3(uPosX, uPosY, uPosZ)) / uSize;
    return glyphMap(q) * uSize;
}

// Analytic normal of the extruded slab, evaluated in LOCAL space, returned in WORLD space. Far more
// robust than central differences on the 3D field: a face is exactly +/-Z, a side wall is the in-plane
// gradient, and the exterior corner blends the two by their positive distances (which also gives a
// smooth normal across a bevelled edge). This is what kills the grazing-tops fray — a face seen
// edge-on no longer straddles a thin wall with tiny finite differences. (Validated vs a numerical
// gradient: exact on faces/walls/corners; the only divergence is the zero-width sharp crease, which
// uBevel rounds.)
vec3 slabNormal(vec3 q){
    float e = 2.0 / float(max(textureSize(uText, 0).y, 1));   // ~2 texels, in local units
    float dC = glyphSDF(q.xy);
    vec2  g2 = vec2(glyphSDF(q.xy + vec2(e, 0.0)) - glyphSDF(q.xy - vec2(e, 0.0)),
                    glyphSDF(q.xy + vec2(0.0, e)) - glyphSDF(q.xy - vec2(0.0, e)));
    float gl = length(g2);
    vec2  gdir = gl > 1e-5 ? g2 / gl : vec2(1.0, 0.0);
    float wz = abs(q.z) - uExtrude;
    vec3  grad;
    if (dC > 0.0 && wz > 0.0)                                   // exterior corner: blend by distances
        grad = normalize(vec3(gdir * max(dC, 0.0), sign(q.z) * max(wz, 0.0)) + 1e-6);
    else if (dC > wz)                                           // side wall
        grad = vec3(gdir, 0.0);
    else                                                        // front / back face
        grad = vec3(0.0, 0.0, q.z >= 0.0 ? 1.0 : -1.0);
    return normalize(transpose(gInvRot) * grad);               // local -> world (rotation)
}

// Ray vs the word's ORIENTED bounding box (its local frame). he = world-space half-extents. The ray
// is rotated into local by the pure rotation invRot, so it stays unit-length and t stays in world
// units (we still march map() in world space). Returns [tEnter, tExit]; x>y means a miss. A tight box
// (not a loose sphere) is what keeps a WIDE word's far letters inside the march budget at grazing
// angles — the sphere's huge empty span was eating the steps before the ray reached them.
vec2 hitBox(vec3 ro, vec3 rd, vec3 center, mat3 invRot, vec3 he){
    vec3 lro = invRot * (ro - center);
    vec3 lrd = invRot * rd;
    vec3 inv = 1.0 / lrd;                 // parallel-axis -> inf, handled by the min/max slab test
    vec3 n = inv * lro;
    vec3 k = abs(inv) * he;
    vec3 t1 = -n - k, t2 = -n + k;
    float tN = max(max(t1.x, t1.y), t1.z);
    float tF = min(min(t2.x, t2.y), t2.z);
    if (tN > tF || tF < 0.0) return vec2(1.0, -1.0);
    return vec2(tN, tF);
}

// CSG ray-prism intersection in LOCAL space (unit-height plane; ray already unit, t in local units).
// The extrusion is the intersection of a Z-slab (|z|<=uExtrude) and the glyph prism (glyphSDF<=0).
// Whichever constraint you cross LAST is the entry surface: cross the cap plane while inside the glyph
// -> exact CAP hit; cross the glyph outline while inside the slab -> WALL hit. Caps are solved in
// closed form (no marching -> no grazing quantisation -> the shape stays consistent as the camera
// orbits). The flat cap interior returns exactly; a short confined march near the entry rounds the
// uBevel edge and resolves walls/inner-corners (a thin, well-conditioned region, not a grazing flat
// surface). Validated vs a reference march across a full orbit incl. near-end-on: err < 1e-4, no
// terracing. Returns local t of the hit, or -1.0 on miss.
float csgHit(vec3 lro, vec3 lrd){
    float tz0, tz1;                                   // 1) ray vs Z-slab |z| <= uExtrude
    if (abs(lrd.z) < 1e-7){
        if (abs(lro.z) > uExtrude) return -1.0;
        tz0 = -1e9; tz1 = 1e9;
    } else {
        float ta = ( uExtrude - lro.z) / lrd.z;
        float tb = (-uExtrude - lro.z) / lrd.z;
        tz0 = min(ta, tb); tz1 = max(ta, tb);
    }
    if (tz1 < 0.0) return -1.0;

    float sxy = length(lrd.xy);                        // 2) ray vs glyph prism (walls) via 2D trace
    float tg0 = -1.0;
    float tStart = max(tz0, 0.0);
    if (sxy < 1e-6){
        if (glyphSDF(lro.xy) < 0.0) tg0 = tStart; else return -1.0;
    } else {
        float t = tStart;
        if (glyphSDF((lro + lrd * t).xy) < 0.0) tg0 = t;
        for (int i = 0; i < 96 && tg0 < 0.0; i++){
            float d = glyphSDF((lro + lrd * t).xy);
            if (d < 1e-5){ tg0 = t; break; }
            t += max(d / sxy * 0.8, 1e-4);
            if (t > tz1) break;
        }
        if (tg0 < 0.0) return -1.0;
    }

    float tenter = max(tz0, tg0);                      // 3) CSG entry = the later constraint
    if (tenter > tz1 + 1e-4) return -1.0;
    tenter = max(tenter, 0.0);

    // 4) exact flat cap (the terracing-prone surface): bevelled cap plane at +/-(uExtrude+uBevel),
    //    valid where strictly interior (clear of the bevel band). No march -> no terracing.
    if (tz0 >= tg0 && abs(lrd.z) > 1e-7){
        float zc = (lrd.z > 0.0) ? -(uExtrude + uBevel) : (uExtrude + uBevel);
        float tcap = (zc - lro.z) / lrd.z;
        if (tcap > 0.0 && glyphSDF((lro + lrd * tcap).xy) < -uBevel) return tcap;
    }

    // 5) confined refine march of the true bevelled SDF: rounds the uBevel edge / resolves the wall.
    //    Bounded window near the entry (can't reach the far flat cap, so it can't terrace it).
    float t = max(tenter - 2.5 * uBevel, tStart);
    float tStop = tenter + 4.0 * uBevel + 0.02;
    for (int i = 0; i < 32; i++){
        vec3 q = lro + lrd * t;
        float d = opExtrude(glyphSDF(q.xy), q.z, uExtrude) - uBevel;
        if (d < 3e-4) return t;
        t += max(d * 0.6, 5e-4);
        if (t > tStop) break;
    }
    return tenter;                                     // flat cap/wall away from any edge = sharp entry
}

void main(){
    vec2 uv = vUv * 2.0 - 1.0;
    uv.x *= uResolution.x / uResolution.y;
    float focal = 1.0 / tan(0.5 * uCamFov);
    vec3 ro = uCamPos;
    vec3 rd = normalize(uv.x * uCamRight + uv.y * uCamUp + focal * uCamForward);

    gInvRot = transpose(rotXYZ(uPitch * TAU, uYaw * TAU, uRoll * TAU));
    ivec2 ts = textureSize(uText, 0);
    gAspect = (ts.y > 0) ? float(ts.x) / float(ts.y) : 1.0;

    vec3  center = vec3(uPosX, uPosY, uPosZ);

    // Local-space ray (pure rotation keeps it unit; positions scaled to the unit-height plane). Work in
    // local t, convert to world t = tLocal * uSize for depth / the light pass.
    vec3 lro = gInvRot * (ro - center) / uSize;
    vec3 lrd = gInvRot * rd;                     // unit (gInvRot is a rotation)

    float t;                                     // world-space hit distance
    if (uWobble <= 0.0){
        // Closed-form CSG intersection: exact caps + walls, bevel-corner refine. Consistent under orbit.
        float tL = csgHit(lro, lrd);
        if (tL < 0.0) discard;
        t = tL * uSize;
    } else {
        // Wobble displaces the caps (no longer planar) -> fall back to the metric over-relaxation march.
        float pad = uSize * (uBevel + uWobble * 0.1 + 0.03);
        vec3  he  = uSize * vec3(0.5 * max(gAspect, 1.0), 0.5, uExtrude) + pad;
        vec2  seg = hitBox(ro, rd, center, gInvRot, he);
        if (seg.x > seg.y) discard;
        float px = 2.0 * tan(0.5 * uCamFov) / uResolution.y;
        int   maxSteps = int(clamp(uQuality, 24.0, 256.0));
        float tt = max(seg.x, 0.0);
        bool  hit = false;
        for (int i = 0; i < maxSteps; i++){
            float d = map(ro + rd * tt);
            if (d < max(0.0004, tt * px * 0.6)){ hit = true; break; }
            tt += d * 0.4;
            if (tt > seg.y) break;
        }
        if (!hit) discard;
        t = tt;
    }

    vec3 p = ro + rd * t;
    vec3 q = gInvRot * (p - center) / uSize;
    vec3 n = slabNormal(q);

    float faceness = smoothstep(uExtrude * 0.6, uExtrude * 0.98, abs(q.z));
    vec3  albedo   = mix(toLinear(uSide), toLinear(uColor), faceness);

    if (uEdgeWidth > 0.0){
        float d2   = glyphSDF(q.xy);
        float edge = 1.0 - smoothstep(uEdgeWidth * 0.5, uEdgeWidth, abs(d2));
        albedo = mix(albedo, toLinear(uEdgeColor) * (1.0 + uEdgeGlow), edge);
    }

    albedo = hueRotate(albedo, uHue);
    albedo *= (1.0 + uEmissive);

    float ao = 1.0, sca = 1.0;
    for (int i = 1; i <= 5; i++){
        float hd = 0.01 * uSize + 0.03 * uSize * float(i);
        ao -= (hd - map(p + n * hd)) * sca;
        sca *= 0.6;
    }
    ao = clamp(ao, 0.0, 1.0);

    gAlbedo = vec4(albedo, ao);
    gNormal = vec4(n, t);
    gMaterial = vec4(uRough, uMetal, 0.5, uEmit); // PBR: roughness, metal, reflectance (0.5 -> 4% F0)
    gl_FragDepth = clamp(t / FAR, 0.0, 1.0);
}
