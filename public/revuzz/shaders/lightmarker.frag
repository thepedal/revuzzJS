#version 460 core
/*@revuzz
{ "kind": "light", "blend": "add",
  "params": [
    {"name":"uMarkSize","type":"float","default":0.15,"min":0.02,"max":0.6,"desc":"Marker orb radius (world units)."},
    {"name":"uMarkGlow","type":"float","default":4.0,"min":0.0,"max":16.0,"desc":"Marker brightness (HDR; >1 blooms)."},
    {"name":"uMarkGhost","type":"float","default":0.18,"min":0.0,"max":1.0,"desc":"How brightly the orb still shows when behind geometry (0 = fully hidden)."},
    {"name":"uMarkColor","type":"color","default":[1.0,0.92,0.72],"desc":"Marker colour (match the key light)."}
  ] }
*/

// LIGHT-MARKER pass — a PREVIEW GIZMO, not a real light. It reads the shared uLightPos (the
// same key-light world position lighting.frag uses, set by the engine's LightRig) and draws a
// glowing orb there so you can SEE where the light is while you drag the light params. Additive
// blend, so it adds a bloomable glow over the already-lit scene without touching it.
//
// PLACE IT IN THE STACK DIRECTLY ABOVE lighting.frag (and below bloom/tonemap).
//
// No light params of its own any more: since it reads the shared uLightPos, it can never fall
// out of sync with the light pass. It's a `light`-kind layer only so the stack binds the
// G-buffer (units 6/7) for the occlusion test below.
//
// LIMITATION: it can only draw a lamp that is on-screen and in front of the camera. A lamp
// behind the camera or outside the view frustum won't appear here — that's the job of the
// UI mini-map (the always-visible top-down schematic), the next piece.

in vec2 vUv;
out vec4 frag;

uniform vec2  uResolution;
uniform vec3  uCamPos;
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform vec3  uCamForward;
uniform float uCamFov;
uniform vec3  uLightPos;      // engine-set: shared key-light world position (LightRig)

uniform sampler2D gNormal;    // unit 7 (bound by the stack for light layers); .a = scene hit distance t

uniform float uMarkSize;
uniform float uMarkGlow;
uniform float uMarkGhost;
uniform vec3  uMarkColor;

vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

void main(){
    // primary ray from the shared camera — same construction as every 3D layer
    vec2 uv = vUv * 2.0 - 1.0;
    uv.x *= uResolution.x / uResolution.y;
    float focal = 1.0 / tan(0.5 * uCamFov);
    vec3 ro = uCamPos;
    vec3 rd = normalize(uv.x * uCamRight + uv.y * uCamUp + focal * uCamForward);

    vec3  toL  = uLightPos - ro;
    float dcam = length(toL);                 // camera -> lamp distance
    vec3  Ldir = toL / max(dcam, 1e-4);

    float cosang = dot(rd, Ldir);
    if (cosang <= 0.0){ frag = vec4(0.0); return; }   // lamp behind / beside the camera

    // Angular marker: solid core + soft surrounding glow, sized by the orb's apparent radius,
    // so it stays a clean shape at any distance and never sub-pixel-flickers. Bloom does the rest.
    float ang = acos(clamp(cosang, -1.0, 1.0));       // angle between this ray and the lamp
    float apr = atan(uMarkSize / max(dcam, 1e-3));    // apparent angular radius of the orb
    float core = 1.0 - smoothstep(apr * 0.5, apr, ang);
    float halo = exp(-(ang * ang) / max(apr * apr * 4.0, 1e-8)) * 0.5;
    float inten = max(core, halo);
    if (inten <= 0.0015){ frag = vec4(0.0); return; }

    // Occlusion: if the scene surface at this pixel is nearer than the lamp, the orb is behind
    // geometry — dim it to a ghost (uMarkGhost) instead of hiding it, so you can still locate a
    // lamp that's tucked behind a wall or the object.
    float sceneT = texture(gNormal, vUv).a;
    float vis = (sceneT > 0.0 && sceneT < dcam - 0.02) ? uMarkGhost : 1.0;

    vec3 glow = toLinear(uMarkColor) * uMarkGlow * inten * vis;
    frag = vec4(glow, inten);                 // additive; HDR core (>1) blooms into a soft light
}
