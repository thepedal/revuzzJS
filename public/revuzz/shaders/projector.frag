#version 460 core
/*@revuzz
{
  "kind": "projector",
  "blend": "normal",
  "video": "",
  "params": [
    {
      "name": "uMode", "type": "float", "default": 0.0, "min": 0.0, "max": 2.0,
      "labels": ["Albedo", "Emission", "Plate", "Light"],
      "desc": "Albedo: the projection becomes the surface colour and the light shades it (a projector in a lit room). Emission: also glows into bloom (uEmit x the light's uEmissive). Plate: shown exactly as projected, unlit (matte painting / camera projection; pair with Snapshot). Light: a spot / gobo light - the image is coloured LIGHT added to the scene (shaded by each surface's material, shadowed when Occlusion is on); with no image it's a plain white spot. Light mode lights all geometry the light layer shades.",
      "group": "Projection", "groupOpen": true
    },
    {
      "name": "uSource", "type": "float", "default": 0.0, "min": 0.0, "max": 2.0,
      "labels": ["Image", "Aux", "Previous frame"],
      "desc": "What is projected. Image: the source slot below (still, video, .hdr/.exr, Snapshot). Aux: a 2D look built in the stack - add any generator with \"aux\" on (it pairs with this projector in stack order, like other aux consumers). Previous frame: the last output frame before bloom/tonemap - video feedback thrown back into the scene.",
      "group": "Projection"
    },
    {
      "name": "uGain", "type": "float", "default": 1.0, "min": 0.0, "max": 8.0,
      "desc": "Brightness of the projected image. Albedo/Emission clamp the result to 0..1 (a surface can't reflect more than it receives); Plate keeps HDR.",
      "group": "Projection"
    },
    {
      "name": "uLightPower", "type": "float", "default": 8.0, "min": 0.0, "max": 60.0,
      "desc": "Light mode only: brightness of the projected light, inverse-square like the key light (same units as lighting's uKeyPow).",
      "group": "Projection"
    },
    {
      "name": "uLightColor", "type": "color", "default": [1.0, 1.0, 1.0],
      "desc": "Light mode only: tint multiplied into the projected light (white = the image's own colours).",
      "group": "Projection"
    },
    {
      "name": "uEmit", "type": "float", "default": 1.0, "min": 0.0, "max": 8.0,
      "desc": "Emission mode only: self-glow strength written to the surface (scaled again by lighting's uEmissive). Metals don't glow. Map onset for a flash on hits.",
      "group": "Projection"
    },
    {
      "name": "uAzimuth", "type": "float", "default": 0.25, "min": 0.0, "max": 1.0,
      "desc": "Projector angle around its target, in turns (same convention as the camera).",
      "group": "Framing", "groupOpen": true
    },
    {
      "name": "uElevation", "type": "float", "default": 10.0, "min": -89.0, "max": 89.0,
      "desc": "Projector height angle above the target, in degrees.",
      "group": "Framing"
    },
    {
      "name": "uRadius", "type": "float", "default": 4.0, "min": 0.1, "max": 200.0,
      "desc": "Distance from the projector to its target. No room clamp: a projector may stand outside the room.",
      "group": "Framing"
    },
    {
      "name": "uRoll", "type": "float", "default": 0.0, "min": -180.0, "max": 180.0,
      "desc": "Rotation of the projected frame about the projector axis, in degrees.",
      "group": "Framing"
    },
    {
      "name": "uFov", "type": "float", "default": 40.0, "min": 1.0, "max": 170.0,
      "desc": "Vertical field of view of the projector lens, in degrees (wider = a bigger, dimmer-looking throw).",
      "group": "Framing"
    },
    {
      "name": "uAspect", "type": "float", "default": 0.0, "min": 0.0, "max": 4.0,
      "desc": "Frame width/height override. 0 = the image's own aspect (recommended).",
      "group": "Framing"
    },
    {
      "name": "uTargetX", "type": "float", "default": 0.0, "min": -50.0, "max": 50.0,
      "desc": "Point the projector aims at, X (world).", "group": "Target"
    },
    {
      "name": "uTargetY", "type": "float", "default": 1.3, "min": -10.0, "max": 50.0,
      "desc": "Point the projector aims at, Y (world).", "group": "Target"
    },
    {
      "name": "uTargetZ", "type": "float", "default": 0.0, "min": -50.0, "max": 50.0,
      "desc": "Point the projector aims at, Z (world).", "group": "Target"
    },
    {
      "name": "uOrbitRate", "type": "float", "default": 0.0, "min": -4.0, "max": 4.0,
      "desc": "Auto-orbit in turns per bar, on the song clock (freezes when the transport stops). 1 = the projection sweeps once around its target per bar.",
      "group": "Motion"
    },
    {
      "name": "uShake", "type": "float", "default": 0.0, "min": 0.0, "max": 0.5,
      "desc": "Projector jitter amplitude (world units). Map onset with a short release for a projection that flinches on hits.",
      "group": "Motion"
    },
    {
      "name": "uFeather", "type": "float", "default": 0.02, "min": 0.0, "max": 0.5,
      "desc": "Soft edge at the frame border, as a fraction of the frame.",
      "group": "Coverage"
    },
    {
      "name": "uShape", "type": "float", "default": 0.0, "min": 0.0, "max": 1.0,
      "labels": ["Frame", "Round"],
      "desc": "Frame: the rectangle of the image. Round: an ellipse inscribed in it (a round spot; with Light mode and no image, a circle). uFeather softens either edge.",
      "group": "Coverage"
    },
    {
      "name": "uFaceMin", "type": "float", "default": 0.05, "min": -1.0, "max": 1.0,
      "desc": "Facing cutoff: surfaces turned further from the projector than this (cosine) receive nothing. Raise it to kill the smear on surfaces nearly parallel to the throw.",
      "group": "Coverage"
    },
    {
      "name": "uFaceSoft", "type": "float", "default": 0.2, "min": 0.0, "max": 1.0,
      "desc": "Softness of the facing cutoff.",
      "group": "Coverage"
    },
    {
      "name": "uTwoSided", "type": "float", "default": 0.0, "min": 0.0, "max": 1.0,
      "labels": ["Front faces", "Both sides"],
      "desc": "Also project onto surfaces facing away from the projector (Nuke-style through-projection).",
      "group": "Coverage"
    },
    {
      "name": "uNear", "type": "float", "default": 0.05, "min": 0.0, "max": 50.0,
      "desc": "Nothing closer to the projector than this receives the image.",
      "group": "Coverage"
    },
    {
      "name": "uFar", "type": "float", "default": 100.0, "min": 0.1, "max": 200.0,
      "desc": "Nothing farther from the projector than this receives the image.",
      "group": "Coverage"
    },
    {
      "name": "uRangeSoft", "type": "float", "default": 0.5, "min": 0.0, "max": 20.0,
      "desc": "Fade length at the near and far limits.",
      "group": "Coverage"
    },
    {
      "name": "uOcclusion", "type": "float", "default": 0.0, "min": 0.0, "max": 2.0,
      "labels": ["Off", "Baked", "Live"],
      "desc": "Off: the image lands on every surface in the frustum, even ones hidden from the projector. Baked: a projector depth map stops it at the first surface it hits, re-rendered only when the projector moves (or on Rebake) - free when still, right for matte painting. Live: re-rendered every frame, for moving geometry (costs about one extra geometry pass at the map size).",
      "group": "Occlusion", "groupOpen": true
    },
    {
      "name": "uOccRes", "type": "float", "default": 1.0, "min": 0.0, "max": 2.0,
      "labels": ["256", "512", "1024"],
      "desc": "Depth-map resolution (long side). Higher = crisper occlusion edges, more cost when it re-renders.",
      "group": "Occlusion"
    },
    {
      "name": "uOccluders", "type": "float", "default": 0.0, "min": 0.0, "max": 1.0,
      "labels": ["Geometry below", "All geometry"],
      "desc": "What blocks the throw: only the geometry this projector lands on (below it in the stack), or every enabled geometry layer - so an object above it can cast a projection shadow.",
      "group": "Occlusion"
    },
    {
      "name": "uOccBias", "type": "float", "default": 0.03, "min": 0.0, "max": 0.5,
      "desc": "How much farther than the nearest surface a point may be and still receive the image. Raise if a surface speckles or loses the projection on itself; lower if the image leaks just behind edges.",
      "group": "Occlusion"
    },
    {
      "name": "uOccSoft", "type": "float", "default": 1.0, "min": 0.0, "max": 4.0,
      "desc": "Softness of the occlusion edge, in depth-map texels (a 3x3 filter spread this far). 0 = hard.",
      "group": "Occlusion"
    }
  ]
}
*/

// PROJECTOR — a deferred decal (v2.14.0). Throws uVideo (an image, a video, or a Snapshot of the
// scene) onto the geometry BELOW this layer from the projector's own eye, the way Nuke's projection
// camera + Project3D does. The engine runs it inline in the geometry stage at its stack position:
//
//   - the geometry drawn so far arrives as the scene snapshot (uSceneNormal, unit 8: xyz normal,
//     a = hit distance t); world position = uCamPos + ray * t, exactly as the light pass rebuilds it;
//   - the position is projected into the projector frustum (the authoring guide's projectToScreen,
//     fed the projector basis) and the image sampled there;
//   - the engine shapes the writes with per-attachment masks + blend (LayerStack.BeginProjectorWrites):
//     gAlbedo.rgb by the layer's Blend/Opacity (AO in .a untouched), gNormal never, gMaterial.a with
//     MAX in Emission mode, gMaterial.b with MIN in Plate mode (the unlit sentinel -(1 + w) that
//     lighting.frag decodes). All three outputs are declared because the G-buffer's draw-buffer set
//     is constant; the masks decide what lands.
//
// Sources (Phase 3, uSource): Image = uVideo; Aux = a paired aux producer's buffer (unit 11); Previous =
// the previous output frame before bloom/tonemap (unit 13). Light mode (Phase 3, uMode 3): the stack
// does NOT run this in the geometry stage; it queues the projector and runs it again (uLightPass = 1)
// inside the master light layer's output, additively, reading the full G-buffer as uGAlbedo/uGNormal/
// uGMaterial — a spot / gobo light in the key light's units, shadowed by the depth map below.
// uAspect is resolved by the engine into uProjFrameAspect (so the depth map and Scene Map agree).
//
// Occlusion (Phase 2, uOcclusion Baked/Live): the engine re-renders the targeted geometry from the
// projector's eye into a small depth map (uProjDepth, unit 12; t = true distance along the projector's
// rays in .a) and the image is dropped wherever this surface is farther from the projector than the
// first thing the projector hits there. Off = Nuke's default: every receiving surface in the frustum.

in vec2 vUv;
layout(location = 0) out vec4 gAlbedo;
layout(location = 1) out vec4 gNormal;
layout(location = 2) out vec4 gMaterial;

uniform vec2  uResolution;
uniform vec3  uCamPos;
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform vec3  uCamForward;
uniform float uCamFov;

uniform sampler2D uSceneNormal;   // unit 8: geometry below this layer
uniform sampler2D uVideo;         // unit 2: the projected image
uniform float uVideoLinear;       // 1 when the slot holds a linear .hdr/.exr (e.g. a Snapshot)

// Engine-pushed per projector layer (Layer.Apply), never mappable.
uniform vec3  uProjPos;
uniform vec3  uProjRight;
uniform vec3  uProjUp;
uniform vec3  uProjForward;
uniform float uProjFov;           // vertical, radians
uniform float uProjOpacity;       // the layer's opacity
uniform float uProjBlend;         // the layer's BlendMode (0 normal, 1 add, 2 multiply, 3 screen)

uniform float uMode;
uniform float uSource;
uniform float uShape;
uniform float uLightPower;
uniform vec3  uLightColor;
uniform float uGain;
uniform float uEmit;
uniform float uAspect;
uniform float uFeather;
uniform float uFaceMin;
uniform float uFaceSoft;
uniform float uTwoSided;
uniform float uNear;
uniform float uFar;
uniform float uRangeSoft;
uniform float uOccBias;
uniform float uOccSoft;

// Phase 3: sources and Light mode, set by the stack per draw.
uniform sampler2D uAux;           // unit 11: paired aux producer buffer (Source = Aux)
uniform float uHasAux;
uniform sampler2D uPrevFrame;     // unit 13: previous output frame, pre display-post (Source = Previous)
uniform float uHasSource;         // 1 when the chosen source has real content this frame
uniform vec2  uSourceSize;        // its size in texels
uniform float uProjFrameAspect;   // the frame aspect to project with (engine-resolved, incl. uAspect)
uniform float uLightPass;         // 1 = Light mode's additive pass inside the master light layer
uniform sampler2D uGAlbedo;       // units 6/7/10: the G-buffer, read only in the light pass
uniform sampler2D uGNormal;
uniform sampler2D uGMaterial;

// Phase 2: the projector depth map, set by the stack per draw.
uniform sampler2D uProjDepth;     // unit 12: .a = distance from the projector (0 = nothing there)
uniform float uHasProjDepth;      // 1 when occlusion is on and the map is bound
uniform vec2  uProjDepthSize;     // map size in texels
uniform float uProjDepthAspect;   // map width / height (its own, exact)

// Fraction of a 3x3 neighbourhood in which this point is the first surface the projector hits.
// The map was rendered with the projector as the camera, so its uv is the projection of the same
// point with the MAP's aspect (not the image's — integer sizing makes them differ slightly).
float projectorVisibility(vec3 rel, float c, float f, float dist, float facing){
    vec2 duv = vec2(dot(rel, uProjRight) / c * f / uProjDepthAspect,
                    dot(rel, uProjUp)    / c * f) * 0.5 + 0.5;
    if (any(lessThan(duv, vec2(0.0))) || any(greaterThan(duv, vec2(1.0)))) return 1.0;
    // Bias grows at grazing angles (where one depth texel spans a long stretch of surface) and with
    // distance (march precision + the half-float t).
    float bias = uOccBias * (1.0 + 3.0 * (1.0 - clamp(facing, 0.0, 1.0))) + 0.004 * dist;
    vec2  tap = uOccSoft / uProjDepthSize;
    float vis = 0.0;
    for (int dy = -1; dy <= 1; dy++)
    for (int dx = -1; dx <= 1; dx++){
        float tOcc = texture(uProjDepth, duv + vec2(float(dx), float(dy)) * tap).a;
        vis += (tOcc <= 0.0 || dist <= tOcc + bias) ? 1.0 : 0.0;   // empty texel = nothing blocks
    }
    return vis / 9.0;
}

vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

// The shared camera's primary ray through screen uv — identical to every geometry pass.
vec3 rayThrough(vec2 uv){
    vec2 ndc = uv * 2.0 - 1.0;
    ndc.x *= uResolution.x / uResolution.y;
    float focal = 1.0 / tan(0.5 * uCamFov);
    return normalize(ndc.x * uCamRight + ndc.y * uCamUp + focal * uCamForward);
}

// Sample the chosen source at frame uv (0..1, origin bottom-left, y up). Images are stored top-down
// (flip V) and their slot texture WRAPS, so they're inset by half a texel at the sampled mip; the aux
// and previous-frame buffers are GL render targets (bottom-up, linear radiance already).
vec3 sampleSource(int src, vec2 uv, float lod){
    if (src == 1)
        return textureLod(uAux, clamp(uv, vec2(0.0), vec2(1.0)), lod).rgb;
    if (src == 2)
        return textureLod(uPrevFrame, clamp(uv, vec2(0.0), vec2(1.0)), 0.0).rgb;
    vec2 ts = max(uSourceSize, vec2(1.0));
    vec2 hv = clamp(0.5 * exp2(lod) / ts, vec2(0.0), vec2(0.5));
    vec2 suv = clamp(vec2(uv.x, 1.0 - uv.y), hv, 1.0 - hv);
    vec3 c = textureLod(uVideo, suv, lod).rgb;
    return uVideoLinear > 0.5 ? c : toLinear(c);
}

// Cook-Torrance, same convention as lighting.frag's shadePBR (no 1/PI on diffuse; specular x PI),
// minus its soft terminator (a lighting-only param) — so projected light sits in the key light's units.
const float PI = 3.14159265;
vec3 projectedLight(vec3 n, vec3 v, vec3 L, vec3 albedo, vec3 F0, float metal, float a, vec3 radiance){
    float NoL = max(dot(n, L), 0.0);
    if (NoL <= 0.0) return vec3(0.0);
    float NoV = max(dot(n, v), 1e-4);
    vec3  H   = normalize(L + v);
    float NoH = max(dot(n, H), 0.0);
    vec3  F   = F0 + (1.0 - F0) * pow(clamp(1.0 - max(dot(H, v), 0.0), 0.0, 1.0), 5.0);
    float a2  = a * a;
    float d   = NoH * NoH * (a2 - 1.0) + 1.0;
    float D   = a2 / max(PI * d * d, 1e-6);
    float k   = a * a * 0.5;
    float G   = (NoV / (NoV * (1.0 - k) + k)) * (NoL / (NoL * (1.0 - k) + k));
    vec3  spec = (D * G * F) / max(4.0 * NoV * NoL, 1e-4);
    vec3  kd  = (1.0 - F) * (1.0 - metal);
    return (kd * albedo * NoL + PI * spec * NoL) * radiance;
}

void main(){
    bool lightPass = uLightPass > 0.5;
    int  mode = int(uMode + 0.5);
    int  src  = int(uSource + 0.5);

    // The surface: the snapshot of the geometry below (G-buffer modes), or the full G-buffer (Light pass).
    vec4 sc = lightPass ? texture(uGNormal, vUv) : texture(uSceneNormal, vUv);
    if (sc.a <= 0.0) discard;                         // no geometry here

    // No content: project nothing — except a Light-mode image projector, which is a plain white spot.
    bool white = false;
    if (uHasSource < 0.5){
        if (lightPass && src == 0) white = true;
        else discard;
    }

    vec3 rd = rayThrough(vUv);
    vec3 p  = uCamPos + rd * sc.a;
    vec3 n  = normalize(sc.xyz);

    // Into the projector frustum.
    vec3  rel = p - uProjPos;
    float c   = dot(rel, uProjForward);               // depth along the projector axis
    if (c <= 1e-4) discard;                           // behind the projector
    float aspect = max(uProjFrameAspect, 1e-3);
    float tp  = tan(0.5 * uProjFov);
    float f   = 1.0 / max(tp, 1e-4);
    vec2  uv  = vec2(dot(rel, uProjRight) / c * f / aspect,
                     dot(rel, uProjUp)    / c * f) * 0.5 + 0.5;
    vec2  e   = min(uv, 1.0 - uv);
    float edge = min(e.x, e.y);
    if (edge < 0.0) discard;                          // outside the frame

    // Coverage weight: frame (or round) feather x facing x near/far range x layer opacity x occlusion.
    float w;
    if (uShape > 0.5){
        float r = length((uv - 0.5) * 2.0);           // 1 at the inscribed ellipse
        if (r > 1.0) discard;
        w = 1.0 - smoothstep(1.0 - max(2.0 * uFeather, 1e-4), 1.0, r);
    } else {
        w = uFeather > 1e-5 ? smoothstep(0.0, uFeather, edge) : 1.0;
    }
    float dist = max(length(rel), 1e-6);
    float facing = dot(n, -rel / dist);               // 1 = square-on to the projector
    if (uTwoSided > 0.5 && !lightPass) facing = abs(facing);   // light never reaches a back face
    w *= smoothstep(uFaceMin, uFaceMin + max(uFaceSoft, 1e-4), facing);
    float rs = max(uRangeSoft, 1e-4);
    w *= smoothstep(uNear, uNear + rs, c) * (1.0 - smoothstep(uFar - rs, uFar, c));
    w *= clamp(uProjOpacity, 0.0, 1.0);
    if (w >= 1.0 / 255.0 && uHasProjDepth > 0.5)
        w *= projectorVisibility(rel, c, f, dist, facing);
    if (w < 1.0 / 255.0) discard;                     // keeps a zero-strength edge from planting a sentinel

    // Analytic LOD: one screen pixel's footprint on the surface over one source texel's footprint
    // there. Screen-space derivatives would spike at every silhouette (the classic decal halo).
    float camFoot = sc.a * (2.0 * tan(0.5 * uCamFov) / uResolution.y) / max(abs(dot(n, -rd)), 0.15);
    float texFoot = c * (2.0 * tp / max(uSourceSize.y, 1.0)) / max(abs(facing), 0.15);
    float lod = clamp(log2(max(camFoot / max(texFoot, 1e-8), 1e-6)), 0.0, 16.0);

    vec3 img = white ? vec3(1.0) : sampleSource(src, uv, lod);
    img = max(img * uGain, vec3(0.0));

    // ---- Light mode: additive light into the master light layer's output (alpha is masked). ----
    if (lightPass){
        vec3 albedo = texture(uGAlbedo, vUv).rgb;
        vec4 gm = texture(uGMaterial, vUv);
        float unlit = gm.b < 0.0 ? clamp(-gm.b - 1.0, 0.0, 1.0) : 0.0;   // a Plate pixel takes no light
        float refl  = gm.b < 0.0 ? 0.5 : clamp(gm.b, 0.0, 1.0);
        float rough = clamp(gm.r, 0.03, 1.0);
        float metal = clamp(gm.g, 0.0, 1.0);
        vec3  F0 = mix(vec3(0.08 * refl), albedo, metal);
        vec3  L  = -rel / dist;
        vec3  radiance = img * toLinear(uLightColor) * uLightPower / (1.0 + dist * dist);
        vec3  lit = projectedLight(n, -rd, L, albedo, F0, metal, max(rough * rough, 1e-3), radiance);
        gAlbedo   = vec4(lit * w * (1.0 - unlit), 0.0);
        gNormal   = vec4(0.0);
        gMaterial = vec4(0.0);
        return;
    }

    img = mode == 2 ? img                              // Plate: radiance, HDR allowed
                    : clamp(img, 0.0, 1.0);            // Albedo/Emission: a reflectance

    // Attachment 0. Premultiplied for Normal/Add/Screen (blend ONE,…); Multiply writes mix(1,img,w)
    // and the blend (DST_COLOR, ZERO) multiplies it in.
    if (int(uProjBlend + 0.5) == 2) gAlbedo = vec4(mix(vec3(1.0), img, w), 1.0);
    else                            gAlbedo = vec4(img * w, w);

    gNormal   = vec4(0.0);                            // masked: never written
    // .b = Plate sentinel (MIN), .a = emission (MAX). The engine masks whichever the mode doesn't use.
    gMaterial = vec4(0.0, 0.0, -(1.0 + w), uEmit * w);
}
