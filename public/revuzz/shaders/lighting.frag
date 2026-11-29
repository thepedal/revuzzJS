#version 460 core
/*@revuzz
{
  "kind": "light",
  "blend": "normal",
  "textures": ["uEnvMap"],
  "params": [
    {
      "name": "uKeyAz",
      "type": "float",
      "default": 0.35,
      "min": 0.0,
      "max": 1.0,
      "desc": "ORBIT mode: key light azimuth (horizontal angle around the room).",
      "group": "Key light",
      "groupOpen": true
    },
    {
      "name": "uKeyEl",
      "type": "float",
      "default": 0.55,
      "min": 0.0,
      "max": 1.0,
      "desc": "ORBIT mode: key light elevation (vertical angle).",
      "group": "Key light"
    },
    {
      "name": "uKeyDist",
      "type": "float",
      "default": 2.2,
      "min": 0.5,
      "max": 6.0,
      "desc": "ORBIT mode: key light distance from room centre.",
      "group": "Key light"
    },
    {
      "name": "uLightMode",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Placement: 0 = orbit (az/el/dist), 1 = direct XYZ. Engine-read by LightRig.",
      "group": "Key light"
    },
    {
      "name": "uLightX",
      "type": "float",
      "default": -1.28,
      "min": -4.0,
      "max": 4.0,
      "desc": "XYZ mode: light world X. Driven by the gizmo / mini-map.",
      "group": "Key light"
    },
    {
      "name": "uLightY",
      "type": "float",
      "default": 1.94,
      "min": 0.3,
      "max": 4.0,
      "desc": "XYZ mode: light world Y (height).",
      "group": "Key light"
    },
    {
      "name": "uLightZ",
      "type": "float",
      "default": 1.76,
      "min": -4.0,
      "max": 4.0,
      "desc": "XYZ mode: light world Z (depth).",
      "group": "Key light"
    },
    {
      "name": "uKeyPow",
      "type": "float",
      "default": 8.0,
      "min": 0.0,
      "max": 30.0,
      "desc": "Key light intensity.",
      "group": "Key light"
    },
    {
      "name": "uKeyColor",
      "type": "color",
      "default": [
        1.0,
        0.92,
        0.72
      ],
      "desc": "Key light colour.",
      "group": "Key light"
    },
    {
      "name": "uAmbient",
      "type": "float",
      "default": 0.12,
      "min": 0.0,
      "max": 0.6,
      "desc": "Hemisphere ambient strength.",
      "group": "Ambient"
    },
    {
      "name": "uSkyColor",
      "type": "color",
      "default": [
        0.55,
        0.62,
        0.75
      ],
      "desc": "Ambient sky (up) colour.",
      "group": "Ambient"
    },
    {
      "name": "uGroundColor",
      "type": "color",
      "default": [
        0.3,
        0.26,
        0.22
      ],
      "desc": "Ambient ground (down) colour.",
      "group": "Ambient"
    },
    {
      "name": "uEnvOn",
      "type": "float",
      "default": 1.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Master enable for the image-based-lighting environment map (uEnvMap). 0 = pure hemisphere ambient.",
      "group": "Environment (IBL)",
      "groupOpen": true
    },
    {
      "name": "uEnvMix",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Blend the two-colour hemisphere ambient toward the environment map. Raise AFTER picking a map on uEnvMap (an unpicked map samples black). Doubles as an instant A/B of probe vs. real IBL.",
      "group": "Environment (IBL)"
    },
    {
      "name": "uEnvIntensity",
      "type": "float",
      "default": 1.0,
      "min": 0.0,
      "max": 4.0,
      "desc": "Overall gain on the environment light (diffuse irradiance + reflection). Good rms target for a breathing environment.",
      "group": "Environment (IBL)"
    },
    {
      "name": "uEnvAmbient",
      "type": "float",
      "default": 1.0,
      "min": 0.0,
      "max": 4.0,
      "desc": "Master gain for the image-based ambient, INDEPENDENT of the indoor uAmbient knob (which stays with the two-colour hemisphere). This is the knob to raise if the IBL looks dim; uAmbient no longer throttles it.",
      "group": "Environment (IBL)"
    },
    {
      "name": "uEnvExposure",
      "type": "float",
      "default": 1.0,
      "min": 0.0,
      "max": 3.0,
      "desc": "Environment-only exposure. A good rms target — the whole IBL breathes with level.",
      "group": "Environment (IBL)"
    },
    {
      "name": "uEnvBoost",
      "type": "float",
      "default": 1.0,
      "min": 1.0,
      "max": 4.0,
      "desc": "Fake-HDR punch for an 8-bit map: lifts highlights / crushes darks so bright regions still bloom. A true .hdr/.exr map would not need this (engine uploads LDR Rgba8).",
      "group": "Environment (IBL)"
    },
    {
      "name": "uEnvRot",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Environment yaw in turns. Map to /rebuzz/song/bar (gain 1) to spin the surroundings once per bar — reflections and image light sweep together. MATCH this on sky_ibl.frag.",
      "group": "Environment (IBL)"
    },
    {
      "name": "uShadow",
      "type": "float",
      "default": 1.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Contact-shadow strength.",
      "group": "Shadows"
    },
    {
      "name": "uShadowDist",
      "type": "float",
      "default": 3.0,
      "min": 0.3,
      "max": 8.0,
      "desc": "How far the screen-space shadow reaches.",
      "group": "Shadows"
    },
    {
      "name": "uShadowThick",
      "type": "float",
      "default": 0.6,
      "min": 0.05,
      "max": 3.0,
      "desc": "Shadow occluder thickness / bias.",
      "group": "Shadows"
    },
    {
      "name": "uShadowMap",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 2.0,
      "labels": ["Off", "Baked", "Live"],
      "desc": "Real shadow maps for the key light (all directions) and the sun / moon, rendered from the light's eye - so off-screen and behind-camera objects cast shadows, and nothing shimmers as the camera moves. Off: contact shadows only (as before). Baked: re-rendered only when the light, the sun or the camera's aim area moves, or a geometry layer is added / removed / switched (press Rebake after moving an object). Live: every frame, for animated geometry - while the key light holds still it refreshes 2 of its 6 cube faces per frame (about 3 extra geometry passes with the sun, at the map size); a moving key light renders all 6.",
      "group": "Shadow maps",
      "groupOpen": true
    },
    {
      "name": "uShadowRes",
      "type": "float",
      "default": 1.0,
      "min": 0.0,
      "max": 2.0,
      "labels": ["256", "512", "1024"],
      "desc": "Shadow-map resolution (per cube face, and for the sun). Higher = crisper shadows, more memory (512: about 35-45 MB, 1024: about 140-180 MB; the larger figure with the sun on) and more cost each time they re-render.",
      "group": "Shadow maps"
    },
    {
      "name": "uShadowMapAmt",
      "type": "float",
      "default": 1.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Shadow-map darkness (1 = the light is fully blocked). Contact shadows keep their own strength (uShadow); the darker of the two wins.",
      "group": "Shadow maps"
    },
    {
      "name": "uShadowBias",
      "type": "float",
      "default": 0.02,
      "min": 0.0,
      "max": 0.3,
      "desc": "Extra constant tolerance on top of the automatic angle-aware bias (2.14.2). The default should be acne-free; raise it only if a surface still speckles or stripes, lower it if shadows look detached from the objects casting them.",
      "group": "Shadow maps"
    },
    {
      "name": "uShadowSoft",
      "type": "float",
      "default": 1.5,
      "min": 0.0,
      "max": 6.0,
      "desc": "Shadow-map edge softness, in map texels (a 3x3 filter spread this far). 0 = hard.",
      "group": "Shadow maps"
    },
    {
      "name": "uSunShadowRange",
      "type": "float",
      "default": 12.0,
      "min": 1.0,
      "max": 40.0,
      "desc": "Sun / moon map coverage: half-width (world units) around the camera's look-at target. Beyond it only contact shadows apply. Smaller = sharper; larger = shadows further out (and very slightly fanned at the edge).",
      "group": "Shadow maps"
    },
    {
      "name": "uSunEnable",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Directional sun on/off (outdoor). 0 leaves the indoor rig unchanged.",
      "group": "Sun"
    },
    {
      "name": "uSunAz",
      "type": "float",
      "default": 0.35,
      "min": 0.0,
      "max": 1.0,
      "desc": "Sun azimuth (turns). FREE mode: direct compass direction. PATH mode: rotates the whole arc's compass. Drives the sky disc too.",
      "group": "Sun"
    },
    {
      "name": "uSunEl",
      "type": "float",
      "default": 0.18,
      "min": -0.1,
      "max": 0.5,
      "desc": "FREE mode: sun elevation (turns). Map this for a manual day-night sweep.",
      "group": "Sun"
    },
    {
      "name": "uSunMode",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Sun placement: 0 = free (uSunAz/uSunEl), 1 = path (auto daily arc). Engine-read by SunRig.",
      "group": "Sun"
    },
    {
      "name": "uSunPhase",
      "type": "float",
      "default": 0.5,
      "min": 0.0,
      "max": 1.0,
      "desc": "PATH mode: time of day along the arc (0/1 = midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset). Scrub or map.",
      "group": "Sun"
    },
    {
      "name": "uSunRate",
      "type": "float",
      "default": 0.0,
      "min": -0.5,
      "max": 0.5,
      "desc": "PATH mode: auto-advance speed, day-cycles per bar (tempo-locked; 0 = off, negative = reverse).",
      "group": "Sun"
    },
    {
      "name": "uPathTilt",
      "type": "float",
      "default": 0.5,
      "min": 0.0,
      "max": 1.0,
      "desc": "PATH mode: latitude-like arc tilt (0 = sun climbs overhead, 1 = low grazing arc).",
      "group": "Sun"
    },
    {
      "name": "uSeason",
      "type": "float",
      "default": 0.0,
      "min": -1.0,
      "max": 1.0,
      "desc": "PATH mode: season / declination (-1 winter, 0 equinox, +1 summer) — raises or lowers the whole arc.",
      "group": "Sun"
    },
    {
      "name": "uSunPow",
      "type": "float",
      "default": 3.0,
      "min": 0.0,
      "max": 12.0,
      "desc": "Sun light strength (no distance falloff).",
      "group": "Sun"
    },
    {
      "name": "uSunColor",
      "type": "color",
      "default": [
        1.0,
        0.93,
        0.78
      ],
      "desc": "Sun light colour.",
      "group": "Sun"
    },
    {
      "name": "uSunsetWarmth",
      "type": "float",
      "default": 1.0,
      "min": 0.0,
      "max": 2.0,
      "desc": "Sunset reddening + palette shift as the sun nears the horizon. Single source — drives the sky too.",
      "group": "Sun"
    },
    {
      "name": "uFog",
      "type": "float",
      "default": 0.7,
      "min": 0.0,
      "max": 1.0,
      "desc": "Distance haze: dissolves far ground into the sky (aerial perspective). 0 = off.",
      "group": "Fog"
    },
    {
      "name": "uFogStart",
      "type": "float",
      "default": 18.0,
      "min": 0.0,
      "max": 95.0,
      "desc": "Distance where the haze begins; nearer geometry is untouched.",
      "group": "Fog"
    },
    {
      "name": "uMoonPow",
      "type": "float",
      "default": 0.4,
      "min": 0.0,
      "max": 4.0,
      "desc": "Moonlight strength (cool directional, night only).",
      "group": "Moon"
    },
    {
      "name": "uMoonColor",
      "type": "color",
      "default": [
        0.55,
        0.65,
        0.95
      ],
      "desc": "Moonlight colour (cool).",
      "group": "Moon"
    },
    {
      "name": "uMoonPhase",
      "type": "float",
      "default": 0.5,
      "min": 0.0,
      "max": 1.0,
      "desc": "Moon phase: 0/1 = new, 0.25/0.75 = quarter, 0.5 = full. Drives the sky disc too; scales moonlight by the lit fraction.",
      "group": "Moon"
    },
    {
      "name": "uShadingSoft",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Softens the light/dark terminator on all directional terms (half-Lambert wrap). Tames salt-and-pepper speckle on high-detail geometry (e.g. fractals) as the light moves. 0 = hard Lambert.",
      "group": "Quality"
    },
    {
      "name": "uFireflyClamp",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 20.0,
      "desc": "Clamp lit HDR luminance to this max before bloom (0 = off). Set high (~4+) to kill bright single-pixel sparkles as the light moves, without dimming the scene.",
      "group": "Quality"
    },
    {
      "name": "uNormalSmooth",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Blur the G-buffer normal across same-surface neighbours before shading (edge-aware, variable 5x5 radius). Tames per-pixel normal speckle on high-detail geometry (fractals) — the main cause of the 'busy'/crawl as the light moves. 0 = off; up to 24 extra texture reads when on.",
      "group": "Quality"
    },
    {
      "name": "uEmissive",
      "type": "float",
      "default": 1.5,
      "min": 0.0,
      "max": 8.0,
      "desc": "v2.10.1: master gain on the emission channel (gMaterial.a). A geometry shader writes .a > 0 to make a surface self-lit (it glows its own albedo, independent of the lights); this scales that before it feeds bloom. Suppressed by metalness (metals have no diffuse self-glow). 0 = emission off.",
      "group": "Emission",
      "groupOpen": true
    }
  ]
}
*/

// LIGHT pass (deferred resolve). Reads the shared G-buffer (albedo + world normal + hit
// distance t), reconstructs world position from the shared camera, and lights every covered
// pixel with ONE rig — so the whole composited 3D scene (room + every object layer) is lit
// consistently from here, and mapping these params to OSC relights the lot on the beat.
// One key lamp (inverse-square) + a two-colour hemisphere ambient + a screen-space contact
// shadow, plus an OPTIONAL directional sun for outdoor scenes (uSunEnable).
//
// The lamp's WORLD POSITION now arrives as the engine-set uLightPos (like uCam*), computed by
// LightRig from the params above — orbit (uKeyAz/El/Dist) or direct XYZ (uLightMode=1,
// uLightX/Y/Z). One source of truth, shared with the preview marker (lightmarker.frag).
//
// The SUN is directional (parallel rays, no inverse-square), so it lights the ground evenly to
// the horizon instead of spotlighting it. It reuses the same screen-space contact shadow,
// marched toward the sun. It is GATED OFF by default: the light pass lights all geometry with
// no per-layer material flag, so an enabled sun would also light a room interior — keep it 0
// indoors, 1 for the ground+sky outdoor setup (where no room layer is present). uSunAz/uSunEl
// (and uSunsetWarmth/uMoonPhase) are the SINGLE SOURCE: SunRig turns them into the engine-set
// uSunDir/uMoonDir + shared scalars, pushed to every layer — the sky reads those, so nothing to
// keep in sync by hand.

in vec2 vUv;
out vec4 frag;

uniform vec2  uResolution;
uniform vec3  uCamPos;
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform vec3  uCamForward;
uniform float uCamFov;
uniform vec3  uLightPos;     // engine-set: shared key-light world position (LightRig)

uniform sampler2D gAlbedo;   // unit 6 (bound by the stack)
uniform sampler2D gNormal;   // unit 7
uniform sampler2D gMaterial; // unit 10: r=roughness, g=metal, b=reflectance (dielectric F0) [v2.9.0], a=emission [v2.10.1]

// v2.10.0: optional image-based-lighting environment map. A "textures" source, so it binds to
// unit 2 with Repeat wrap + a full mip chain (VideoTexture) — the mip chain is what lets the
// specular reflection prefilter by roughness via textureLod. Uploaded LDR Rgba8 (no GPU sRGB
// decode), so toLinear() on sample; 1x1 black until a file is picked (harmless: uEnvMix gates it).
uniform sampler2D uEnvMap;   // unit 2 (equirectangular)
// Companion flag set by the engine from the source's extension (v2.10.0): 1 = the bound map is a
// linear HDR image (.hdr, uploaded Rgba16f) whose values may exceed 1.0 -> do NOT sRGB-decode it;
// 0 = an LDR sRGB image (.png/.jpg) -> toLinear on sample. Defaults to 0 for a standalone compile.
uniform float uEnvMapLinear;

uniform float uKeyPow;
uniform float uAmbient;
uniform float uShadow;
uniform float uShadowDist;
uniform float uShadowThick;

// v2.14.1 shadow maps (engine-bound; see Render/ShadowMaps.cs). t = true distance from the light's eye.
uniform float uShadowMap;
uniform float uShadowMapAmt;
uniform float uShadowBias;
uniform float uShadowSoft;
uniform samplerCube uKeyShadowCube;  // unit 14: key light, RGBA32F, .a = distance from uLightPos (0 = nothing)
uniform float uHasKeyShadow;
uniform float uKeyShadowSize;        // face size in texels
uniform sampler2D uSunShadowMap;     // unit 15: sun / moon, .a = distance from uSunShadowPos (0 = nothing)
uniform float uSunShadowCaster;      // 0 none, 1 sun, 2 moon
uniform vec3  uSunShadowPos;
uniform vec3  uSunShadowRight;
uniform vec3  uSunShadowUp;
uniform vec3  uSunShadowForward;
uniform float uSunShadowFov;         // vertical = horizontal (square map), radians
uniform float uSunShadowSize;
uniform vec3  uKeyColor;
uniform vec3  uSkyColor;
uniform vec3  uGroundColor;

uniform float uSunEnable;
uniform float uSunAz;        // authored here (the sun rig's home); the engine reads these
uniform float uSunEl;        // to compute the shared uSunDir, exactly as uKeyAz/El -> uLightPos
uniform float uSunPow;
uniform vec3  uSunColor;
uniform float uSunsetWarmth;
uniform float uFog;
uniform float uFogStart;
uniform float uMoonPow;
uniform vec3  uMoonColor;
uniform float uMoonPhase;
uniform float uShadingSoft;
uniform float uFireflyClamp;
uniform float uNormalSmooth;
uniform float uEmissive;      // v2.10.1: master gain on the gMaterial.a emission channel

uniform float uEnvOn;
uniform float uEnvMix;
uniform float uEnvIntensity;
uniform float uEnvAmbient;
uniform float uEnvExposure;
uniform float uEnvBoost;
uniform float uEnvRot;

// Diffuse response with a controllable terminator. At uShadingSoft=0 it's plain Lambert
// (max(N·L,0), hard day-night line); toward 1 it wraps to half-Lambert ((N·L*0.5+0.5)^2), which
// fills the terminator so a high-frequency surface (fractal crenulations) doesn't flip pixels
// between lit and black as the light sweeps — the "busy"/crawl fix. Applied to key, sun and moon.
float softDiffuse(float ndl){
    float hard = max(ndl, 0.0);
    float wrap = ndl * 0.5 + 0.5;
    wrap = wrap * wrap;
    return mix(hard, wrap, clamp(uShadingSoft, 0.0, 1.0));
}

// Shared sun/moon environment, engine-set for every layer (SunRig, from the light layer's params
// above). Both this pass and sky.frag read these, so the cast beam/moonlight and the drawn discs
// are one source of truth. uSunDir falls back to the local az/el if unset (old engine).
uniform vec3  uSunDir;
uniform vec3  uMoonDir;

const float PI  = 3.14159265;
const float TAU = 6.28318531;
const float FAR = 100.0;          // matches the geometry passes; the far end of the t range

vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

// --- Environment map (IBL), v2.10.0 -------------------------------------------------------------
// World direction -> equirectangular uv, with a Y-axis yaw (uEnvRot, in turns). u wraps (Repeat),
// v runs 0=up(+Y) .. 1=down. Sampling at an explicit LOD is a cheap prefilter: the top mip is a
// near-uniform average (≈ diffuse irradiance), and mid mips are the blurred reflections a rough
// surface wants — so roughness maps straight onto LOD. No derivative seam (explicit lod, not auto).
vec2 dir2equirect(vec3 d){
    float yaw = uEnvRot * TAU;
    float c = cos(yaw), s = sin(yaw);
    vec3  r = vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
    float u = atan(r.z, r.x) / TAU + 0.5;
    float vv = acos(clamp(r.y, -1.0, 1.0)) / PI;
    return vec2(u, vv);
}
vec3 sampleEnvLod(vec3 dir, float lod){
    vec3 raw = textureLod(uEnvMap, dir2equirect(dir), lod).rgb;
    // LDR (.png/.jpg) is sRGB -> decode; HDR (.hdr) is already linear radiance (may exceed 1.0) -> take raw.
    vec3 c = (uEnvMapLinear > 0.5) ? max(raw, 0.0) : toLinear(raw);
    c = pow(c, vec3(max(uEnvBoost, 1.0)));       // fake-HDR punch for LDR (leave at 1.0 for a real HDR map); >= 1 so a stray 0 can't flatten the map
    return c * uEnvIntensity * uEnvExposure;
}

// --- Cook-Torrance GGX (metal/rough), v2.9.0 ---------------------------------------------------
// The BRDF pieces are the ReVuzz master copy (notes/lightSurface.glsl) — authored for the forward
// SDF model and now the shading core of the DEFERRED light pass. Roughness/metal/reflectance arrive
// per pixel from gMaterial; a matte dielectric (the cleared default) reduces to the old Lambert look.
vec3  fSchlick(float ct, vec3 F0){ return F0 + (1.0 - F0) * pow(clamp(1.0 - ct, 0.0, 1.0), 5.0); }
float dGGX(float NoH, float a){ float a2=a*a; float d=NoH*NoH*(a2-1.0)+1.0; return a2/max(PI*d*d, 1e-6); }
float gSmith(float NoV, float NoL, float a){ float k=a*a*0.5;
    return (NoV/(NoV*(1.0-k)+k)) * (NoL/(NoL*(1.0-k)+k)); }

// One direct light. `radiance` already folds in colour * intensity (and any distance attenuation),
// so this is reused verbatim by the key lamp, the sun and the moon. CONVENTION (documented in
// ReVuzz_PBR_Design): the diffuse term carries NO explicit 1/PI, so a matte dielectric matches the
// pre-PBR Lambert term exactly (existing projects don't dim); the specular is scaled by PI to sit in
// the same units, preserving the diffuse<->specular balance. The soft terminator (uShadingSoft) shapes
// the DIFFUSE only; specular uses the raw N·L so it vanishes cleanly at the horizon (no terminator spike).
vec3 shadePBR(vec3 n, vec3 v, vec3 L, vec3 albedo, vec3 F0, float metal, float a,
              vec3 radiance, float shadow){
    float rawNdL = dot(n, L);
    float NoL = max(rawNdL, 0.0);
    float NoV = max(dot(n, v), 1e-4);
    vec3  H   = normalize(L + v);
    float NoH = max(dot(n, H), 0.0);
    vec3  F   = fSchlick(max(dot(H, v), 0.0), F0);
    vec3  spec= (dGGX(NoH, a) * gSmith(NoV, NoL, a) * F) / max(4.0 * NoV * NoL, 1e-4);
    vec3  kd  = (1.0 - F) * (1.0 - metal);
    vec3  diffuse  = kd * albedo * softDiffuse(rawNdL);   // soft terminator, matches old Lambert
    vec3  specular = PI * spec * NoL;                     // raw N·L cancels the BRDF 1/NoL, no spike
    return (diffuse + specular) * radiance * shadow;
}

vec3 sunDirection(){
    if (length(uSunDir) > 0.5) return normalize(uSunDir);   // engine value wins
    float az = uSunAz * TAU;
    float el = uSunEl * TAU;
    float ce = cos(el);
    return normalize(vec3(ce * cos(az), sin(el), ce * sin(az)));
}

// interleaved gradient noise — a pleasing dither for the shadow-ray start offset
float ign(vec2 q){ return fract(52.9829189 * fract(dot(q, vec2(0.06711056, 0.00583715)))); }

// Screen-space shadow. March from the surface toward the lamp; project each step back into
// the G-buffer and test whether stored geometry sits in FRONT of the ray point (occluding the
// light). Catches on-screen occluders — the fractal onto the floor, room self-shadowing — but
// by construction misses occluders that are off-screen or behind nearer surfaces. The
// thickness test stops a foreground surface shadowing everything far behind it.
// (For the sun, pass a large distToLight so maxDist falls back to uShadowDist, and L = sunDir.)
float ssShadow(vec3 p, vec3 n, vec3 L, float distToLight, float aspect, float focal){
    const int STEPS = 24;
    float maxDist = min(distToLight, uShadowDist);
    float stepLen = maxDist / float(STEPS);
    float j = ign(gl_FragCoord.xy);                        // dither the start -> soft edge, no banding
    vec3  q = p + n * 0.02 + L * stepLen * (0.5 + j);
    for (int i = 0; i < STEPS; i++){
        vec3  v = q - uCamPos;
        float c = dot(v, uCamForward);
        if (c <= 0.0) break;                               // behind the camera
        vec2 su = vec2(0.5 + 0.5 * focal * dot(v, uCamRight) / (c * aspect),
                       0.5 + 0.5 * focal * dot(v, uCamUp)    /  c);
        if (su.x < 0.0 || su.x > 1.0 || su.y < 0.0 || su.y > 1.0) break;   // off-screen
        float ts = texture(gNormal, su).a;                 // stored surface distance there
        float dq = length(v);
        if (ts > 0.0 && ts < dq - 0.02 && (dq - ts) < uShadowThick)
            return 1.0 - clamp(uShadow, 0.0, 1.0);         // occluded
        q += L * stepLen;
    }
    return 1.0;
}

// ---- shadow maps (v2.14.1; acne fix v2.14.2) ----
// Self-shadowing ("acne") is the hard part at grazing light, e.g. a low sun on a flat floor: the floor
// stores its OWN distance in the map, and two things make a lit receiver look occluded by itself:
//  (1) the soft-edge taps look up NEIGHBOURING map rays, where the same tilted surface sits at a
//      different distance — so each tap is compared against where the receiver's own PLANE meets that
//      tap's ray (receiver-plane depth), not against the receiver's single distance;
//  (2) the map is point-sampled, so a stored distance belongs to the texel centre's ray, up to half a
//      texel away — covered by a slope-scaled bias of half a texel's footprint times tan(angle), plus
//      the user's constant uShadowBias (march precision of the geometry seen from far away).
// (3) the GEOMETRY'S OWN MARCH stops early, a little in front of the surface — scene.frag / ground.frag
//     accept a hit at d < 0.0006·t + 0.0004 — and a shadow map is rendered from far away (the sun eye is
//     ~70 units out), so the stored distance is short by up to that tolerance / sin(angle) along a
//     grazing ray: ~0.14 at an 18° sun. That was the remaining striping in 2.14.2 (v2.14.3).
float marchSlack(float dist, float NoL){ return (0.0006 * dist + 0.0004) / max(NoL, 0.1); }

float slopeTan(float NoL){ return min(sqrt(max(1.0 - NoL * NoL, 0.0)) / max(NoL, 0.05), 10.0); }   // capped near-parallel

// Distance along ray dir (unit, from eye) to the receiver's tangent plane through p with normal n.
// Falls back to `fallback` when the tap ray runs (almost) parallel to the plane.
float planeDist(vec3 eye, vec3 dir, vec3 p, vec3 n, float fallback){
    float dn = dot(dir, n);
    if (dn > -1e-3) return fallback;                     // light hits the front face: dn < 0
    return min(dot(p - eye, n) / dn, fallback * 4.0);
}

// Key light: the cube is indexed by the light-to-point direction. Tap offsets are taken in the plane
// perpendicular to it; one face texel subtends ~2/N radians at the face centre (90° over N texels).
float keyShadowMap(vec3 p, vec3 n, vec3 lp){
    vec3  d    = p - lp;
    float dist = length(d);
    if (dist < 1e-4) return 1.0;
    vec3  dir  = d / dist;
    float NoL  = clamp(dot(n, -dir), 0.0, 1.0);
    float texel = dist * 2.0 / max(uKeyShadowSize, 1.0);           // map texel footprint at the receiver
    float bias = uShadowBias + 0.5 * texel * slopeTan(NoL) + marchSlack(dist, NoL);
    vec3  t1   = normalize(cross(dir, abs(dir.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3  t2   = cross(dir, t1);
    float r    = uShadowSoft * 2.0 / max(uKeyShadowSize, 1.0);
    float vis  = 0.0;
    for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++){
        vec3  tdir = normalize(dir + (t1 * float(x) + t2 * float(y)) * r);
        float tOcc = texture(uKeyShadowCube, tdir).a;
        float tRec = planeDist(lp, tdir, p, n, dist);              // the receiver itself, along this tap
        vis += (tOcc <= 0.0 || tOcc + bias >= tRec) ? 1.0 : 0.0;
    }
    return 1.0 - clamp(uShadowMapAmt, 0.0, 1.0) * (1.0 - vis / 9.0);
}

// Sun / moon: project into the far-perspective sun eye. Fades to 'no information' (1) over the last
// ~8% of the map so its boundary never draws a line; contact shadows still apply everywhere.
float sunShadowMap(vec3 p, vec3 n, vec3 ldir){
    vec3  rel = p - uSunShadowPos;
    float c   = dot(rel, uSunShadowForward);
    if (c <= 1e-4) return 1.0;
    float th  = tan(0.5 * uSunShadowFov);
    float f   = 1.0 / th;
    vec2  suv = vec2(dot(rel, uSunShadowRight), dot(rel, uSunShadowUp)) / c * f * 0.5 + 0.5;
    vec2  e   = min(suv, 1.0 - suv);
    float edge = min(e.x, e.y);
    if (edge <= 0.0) return 1.0;
    float fade = smoothstep(0.0, 0.08, edge);
    float dist = length(rel);
    float NoL  = clamp(dot(n, ldir), 0.0, 1.0);
    float texel = c * 2.0 * th / max(uSunShadowSize, 1.0);           // map texel footprint at the receiver
    float bias = uShadowBias + 0.5 * texel * slopeTan(NoL) + marchSlack(dist, NoL);
    vec2  tap  = vec2(uShadowSoft / max(uSunShadowSize, 1.0));
    float vis  = 0.0;
    for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++){
        vec2  tuv  = suv + vec2(float(x), float(y)) * tap;
        vec2  ndc  = (tuv * 2.0 - 1.0) * th;
        vec3  tdir = normalize(uSunShadowRight * ndc.x + uSunShadowUp * ndc.y + uSunShadowForward);
        float tOcc = texture(uSunShadowMap, tuv).a;
        float tRec = planeDist(uSunShadowPos, tdir, p, n, dist);    // the receiver itself, along this tap
        vis += (tOcc <= 0.0 || tOcc + bias >= tRec) ? 1.0 : 0.0;
    }
    float s = 1.0 - clamp(uShadowMapAmt, 0.0, 1.0) * (1.0 - vis / 9.0);
    return mix(1.0, s, fade);
}

void main(){
    vec4 nd = texture(gNormal, vUv);
    float t = nd.a;
    if (t <= 0.0){ frag = vec4(0.0); return; }   // no geometry here -> transparent, layer below shows

    // Reconstruct world position: rebuild the primary ray from the shared camera, march t along it.
    vec2 uv = vUv * 2.0 - 1.0;
    uv.x *= uResolution.x / uResolution.y;
    float focal = 1.0 / tan(0.5 * uCamFov);
    float aspect = uResolution.x / uResolution.y;
    vec3 rd = normalize(uv.x * uCamRight + uv.y * uCamUp + focal * uCamForward);
    vec3 p  = uCamPos + rd * t;

    // Normal from the G-buffer. Optionally average across same-surface neighbours (edge-aware via
    // the stored distance t in .a) to tame per-pixel normal speckle on high-frequency geometry —
    // the root cause of the fractal "busy"/crawl. The knob scales BOTH the kernel spacing and the
    // blend, so higher = a genuinely wider average (5x5 taps, spacing 1->2 px, ~4 px reach at max).
    // Skipped entirely when uNormalSmooth = 0. NOTE: a downstream fix — softening the fractal's own
    // normal epsilon at the source — is cheaper and more complete; this is the geometry-agnostic net.
    vec3 n;
    if (uNormalSmooth > 0.001){
        float amt = clamp(uNormalSmooth, 0.0, 1.0);
        vec2  px  = (1.0 / uResolution) * mix(1.0, 2.0, amt);   // kernel spreads as the knob rises
        vec3  nsum = nd.xyz; float wsum = 1.0;
        for (int dy = -2; dy <= 2; dy++)
        for (int dx = -2; dx <= 2; dx++){
            if (dx == 0 && dy == 0) continue;
            vec4 s = texture(gNormal, vUv + vec2(float(dx), float(dy)) * px);
            float w = (s.a > 0.0 && abs(s.a - t) < 0.15 * t + 0.05) ? 1.0 : 0.0;  // same surface only
            nsum += s.xyz * w; wsum += w;
        }
        vec3 avg = nsum / max(wsum, 1.0);
        n = normalize(mix(nd.xyz, avg, amt));
    } else {
        n = normalize(nd.xyz);
    }
    vec4 ga     = texture(gAlbedo, vUv);          // rgb = linear albedo, a = ambient occlusion
    vec3 albedo = ga.rgb;
    float ao    = ga.a;

    // PBR material (v2.9.0): roughness / metal / reflectance. A geometry shader that doesn't write
    // gMaterial reads back the cleared matte-dielectric default (rough 1, metal 0, reflectance 0.5),
    // so it lights as plain diffuse — the same as before PBR.
    vec4  gm    = texture(gMaterial, vUv);
    float rough = clamp(gm.r, 0.03, 1.0);         // floor keeps the GGX lobe finite
    float metal = clamp(gm.g, 0.0, 1.0);
    // v2.14.0: a Plate-mode projector marks a pixel UNLIT with a negative sentinel in .b (geometry
    // never writes reflectance < 0, and it clears to 0): b = -(1 + u), u = unlit amount 0..1. The lit
    // fraction falls back to the usual 0.5 reflectance under that footprint. See projector.frag.
    float unlit = 0.0;
    float refl  = clamp(gm.b, 0.0, 1.0);
    if (gm.b < 0.0){ unlit = clamp(-gm.b - 1.0, 0.0, 1.0); refl = 0.5; }
    float a     = max(rough * rough, 1e-3);
    // Dielectric F0 from reflectance (0.5 -> 0.04, the usual 4%); metals take albedo as F0 (tinted spec).
    vec3  F0    = mix(vec3(0.08 * refl), albedo, metal);
    vec3  v     = -rd;                             // view direction (toward the camera)
    float NoV   = max(dot(n, v), 1e-4);

    // key lamp: inverse-square point light at the shared world position, Cook-Torrance BRDF.
    vec3  lp    = uLightPos;
    vec3  toL   = lp - p;
    float dL    = length(toL);
    vec3  L     = toL / max(dL, 1e-4);
    float atten = uKeyPow / (1.0 + dL * dL);
    float sh    = (dot(n, L) > 0.0 && uShadow > 0.001)
                ? ssShadow(p, n, L, dL, aspect, focal) : 1.0;
    if (uHasKeyShadow > 0.5 && dot(n, L) > 0.0) sh = min(sh, keyShadowMap(p, n, lp));   // v2.14.1
    vec3  key   = shadePBR(n, v, L, albedo, F0, metal, a, toLinear(uKeyColor) * atten, sh);

    // directional sun (outdoor): parallel rays -> NO inverse-square falloff, so the ground
    // stays lit to the horizon. Reuses the contact-shadow march toward the sun direction.
    vec3 sun = vec3(0.0);
    if (uSunEnable > 0.5){
        vec3  sdir  = sunDirection();
        float sraw  = dot(n, sdir);
        float ssh   = (sraw > 0.0 && uShadow > 0.001)
                    ? ssShadow(p, n, sdir, 1.0e6, aspect, focal) : 1.0;
        if (uSunShadowCaster > 0.5 && uSunShadowCaster < 1.5 && sraw > 0.0)
            ssh = min(ssh, sunShadowMap(p, n, sdir));                                       // v2.14.1
        // Atmospheric extinction — IDENTICAL to sky.frag's sunExtinction(), so the beam reddens
        // in lock-step with the disc as the sun (shared uSunDir) drops toward the horizon.
        float airmass = 1.0 / max(sdir.y + 0.05, 0.05);
        vec3  ext     = exp(-vec3(0.24, 0.55, 1.10) * (airmass - 1.0) * 0.35 * uSunsetWarmth);
        // ...and cut the beam off AT the horizon, matching the disc, so a set sun stops lighting
        // the ground (otherwise the heavily-reddened leak paints an ember rim on the dune faces).
        float daylight = smoothstep(-0.02, 0.04, sdir.y);
        // Directional: no inverse-square. The Cook-Torrance term gives the ground/water real sun
        // glints (a glossy surface now flashes a specular highlight, not just a diffuse gradient).
        sun = shadePBR(n, v, sdir, albedo, F0, metal, a,
                       toLinear(uSunColor) * ext * uSunPow * daylight, ssh);
    }

    // directional moonlight (night only): cool, dim, no falloff. Uses the engine's shared uMoonDir
    // (SunRig) so the cast light matches the drawn disc. Faded in by the same night ramp as the
    // moon disc. Gated behind uSunEnable so the indoor rig is untouched.
    vec3 moon = vec3(0.0);
    float moonNight = smoothstep(0.02, -0.18, sunDirection().y);
    if (uSunEnable > 0.5 && moonNight > 0.001 && length(uMoonDir) > 0.5){
        vec3  mdir  = normalize(uMoonDir);
        float mraw  = dot(n, mdir);
        float msh   = (mraw > 0.0 && uShadow > 0.001)
                    ? ssShadow(p, n, mdir, 1.0e6, aspect, focal) : 1.0;
        if (uSunShadowCaster > 1.5 && mraw > 0.0) msh = min(msh, sunShadowMap(p, n, mdir));   // v2.14.1
        // A crescent casts far less light than a full moon: scale by the lit fraction sin^2(pi*phase).
        float illum = sin(PI * clamp(uMoonPhase, 0.0, 1.0));
        illum *= illum;
        moon = shadePBR(n, v, mdir, albedo, F0, metal, a,
                        toLinear(uMoonColor) * uMoonPow * moonNight * illum, msh);
    }

    // Ambient (PBL): the two-colour hemisphere doubles as a cheap IBL probe. Diffuse irradiance is
    // the same up/down gradient as before (with the night cool-shift preserved); the added term is a
    // Fresnel-weighted reflection of that env in the mirror direction, blurred toward the irradiance
    // as roughness rises. Metals (kd=0) get no diffuse ambient, only the albedo-tinted reflection —
    // which is what reads as "metal". A matte dielectric ≈ the old ambient plus a faint grazing rim.
    float hemi   = 0.5 + 0.5 * n.y;
    vec3  ambSky = mix(toLinear(uSkyColor), toLinear(vec3(0.06, 0.09, 0.20)), moonNight);
    vec3  grd    = toLinear(uGroundColor);
    vec3  irr    = mix(grd, ambSky, hemi);                 // hemisphere diffuse irradiance
    vec3  rdir   = reflect(-v, n);                         // = reflect(rd, n)
    float hemiR  = 0.5 + 0.5 * rdir.y;
    vec3  reflCol = mix(mix(grd, ambSky, hemiR), irr, rough);   // rougher = blurrier -> irradiance

    vec3  Fenv   = fSchlick(NoV, F0);                      // horizon-brightened Fresnel
    vec3  kdEnv  = (1.0 - Fenv) * (1.0 - metal);

    // Hemisphere ambient, on the master uAmbient knob (the pre-IBL term, unchanged).
    vec3  amb    = (kdEnv * albedo * irr + reflCol * Fenv) * uAmbient;

    // v2.10.0: environment-map ambient, on its OWN gain (uEnvAmbient) so it does NOT ride the indoor
    // uAmbient knob. Diffuse irradiance is the map's top mip along the normal; the reflection is
    // sampled at a mip LOD that rises with the PER-PIXEL roughness from gMaterial (prefiltered — a
    // metal reads a sharp reflection, a matte surface a blurred one). Same Fenv/kd split, so the
    // metal-vs-dielectric energy behaviour is identical. Blended over the hemisphere term by uEnvMix:
    // at uEnvMix=0 (or an unpicked, black map) this branch is skipped and the ambient is
    // byte-for-byte the pre-IBL result — no regression.
    float envAmt = clamp(uEnvOn, 0.0, 1.0) * clamp(uEnvMix, 0.0, 1.0);
    if (envAmt > 0.001){
        float maxLod = float(max(textureQueryLevels(uEnvMap) - 1, 0));
        vec3  envIrr = sampleEnvLod(n,    maxLod);          // top mip ≈ diffuse irradiance
        vec3  envRfl = sampleEnvLod(rdir, rough * maxLod);  // roughness-prefiltered reflection
        vec3  ambEnv = (kdEnv * albedo * envIrr + envRfl * Fenv) * uEnvAmbient;
        amb = mix(amb, ambEnv, envAmt);
    }
    amb *= ao;

    // Distance haze (aerial perspective) done as an ALPHA dissolve, not a painted colour. Far ground
    // sits near the horizon line, and the compositor draws this pass OVER the sky, so dropping alpha
    // with distance reveals the sky right there — which IS the horizon glow: warm toward the sun,
    // cool away, sunset-correct and azimuth-correct for free, with no fog colour to keep in sync
    // (the sky stays the single source). Distance-gated, so near geometry (indoor rooms) is untouched.
    float fog = smoothstep(uFogStart, FAR, t) * clamp(uFog, 0.0, 1.0);

    // Firefly clamp: cap lit HDR luminance (hue preserved) before this feeds bloom, so a bright
    // single-pixel speck from a noisy fractal normal can't bloom into a crawling sparkle. 0 = off.
    vec3 lit = key + sun + moon + amb;
    if (uFireflyClamp > 0.001){
        float lum = dot(lit, vec3(0.2126, 0.7152, 0.0722));
        if (lum > uFireflyClamp) lit *= uFireflyClamp / lum;
    }

    // v2.10.1: emission. gMaterial.a is a self-lit term — the surface glows its OWN albedo, with no
    // light/shadow/AO dependence — added here, AFTER the firefly clamp, so intentional glow survives
    // to feed bloom (the clamp only tames noise sparkles from the lit terms). Suppressed by metalness:
    // a metal has no diffuse, so no diffuse-style self-glow (matches text3d's uMetal note). Emission
    // clears to 0 in the G-buffer, so any shader that doesn't write .a is unchanged.
    lit += albedo * clamp(gm.a, 0.0, 8.0) * uEmissive * (1.0 - metal);

    // v2.14.0: Plate projection — show the projected radiance as-is (no light, shadow, AO or BRDF).
    // Fog still applies below, so a plate recedes with distance like everything else.
    lit = mix(lit, albedo, unlit);

    frag = vec4(lit, 1.0 - fog);   // linear HDR; alpha carries the haze
}
