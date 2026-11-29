#version 460 core
/*@revuzz
{
  "kind": "generator",
  "blend": "normal",
  "textures": ["uEnvMap"],
  "catalogue": { "group": "The 3D scene", "blurb": "Camera-locked equirectangular environment map — the background that matches lighting.frag's IBL reflections." },
  "params": [
    {
      "name": "uEnvIntensity",
      "type": "float",
      "default": 1.0,
      "min": 0.0,
      "max": 4.0,
      "desc": "Sky brightness.",
      "group": "Environment (IBL)",
      "groupOpen": true
    },
    {
      "name": "uEnvExposure",
      "type": "float",
      "default": 1.0,
      "min": 0.0,
      "max": 3.0,
      "desc": "Environment-only exposure (match the light layer for a consistent look).",
      "group": "Environment (IBL)"
    },
    {
      "name": "uEnvBoost",
      "type": "float",
      "default": 1.0,
      "min": 1.0,
      "max": 4.0,
      "desc": "Fake-HDR punch for an 8-bit map: lifts highlights so a bright sun/window blooms.",
      "group": "Environment (IBL)"
    },
    {
      "name": "uEnvRot",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Environment yaw in turns. MATCH lighting.frag's uEnvRot so the visible sky and the reflections turn together (map both to the same source).",
      "group": "Environment (IBL)"
    },
    {
      "name": "uBlur",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 1.0,
      "desc": "Soften the background via mip LOD, keeping the mirror reflections in the light pass crisp (0 = sharp).",
      "group": "Environment (IBL)"
    }
  ]
}
*/

// A forward background that draws the SAME equirectangular map lighting.frag reflects, so the
// chrome/gloss shows the actual surroundings instead of a two-colour gradient. Place it at the
// BOTTOM of the stack: the deferred lit result composites over it, and every geometry `discard`
// (the "sky-shaped hole") reveals it. Pick the same file on this layer's uEnvMap and the light
// layer's uEnvMap, and keep uEnvRot equal on both.
//
// The env map is a "textures" source -> unit 2, Repeat wrap + full mip chain (VideoTexture),
// uploaded LDR Rgba8 (no GPU sRGB decode), so toLinear() on sample. Output is OPAQUE linear HDR;
// the bloom + tonemap top of the stack pick up bright regions (aided by uEnvBoost).

in vec2 vUv;
out vec4 frag;

uniform vec2  uResolution;
uniform vec3  uCamPos;
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform vec3  uCamForward;
uniform float uCamFov;

uniform sampler2D uEnvMap;   // unit 2 (equirectangular)
uniform float uEnvMapLinear; // 1 = linear HDR (.hdr, Rgba16f, may exceed 1.0); 0 = sRGB LDR (.png/.jpg)

uniform float uEnvIntensity;
uniform float uEnvExposure;
uniform float uEnvBoost;
uniform float uEnvRot;
uniform float uBlur;

const float PI  = 3.14159265;
const float TAU = 6.28318531;

vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

vec2 dir2equirect(vec3 d){
    float yaw = uEnvRot * TAU;
    float c = cos(yaw), s = sin(yaw);
    vec3  r = vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
    float u = atan(r.z, r.x) / TAU + 0.5;
    float vv = acos(clamp(r.y, -1.0, 1.0)) / PI;
    return vec2(u, vv);
}

void main(){
    // Rebuild the view ray from the shared camera, exactly as the geometry passes and sky.frag do,
    // so the horizon sits where the ground's does and the map is camera-locked.
    vec2 uv = vUv * 2.0 - 1.0;
    uv.x *= uResolution.x / uResolution.y;
    float focal = 1.0 / tan(0.5 * uCamFov);
    vec3 rd = normalize(uv.x * uCamRight + uv.y * uCamUp + focal * uCamForward);

    float maxLod = float(max(textureQueryLevels(uEnvMap) - 1, 0));
    vec3 raw = textureLod(uEnvMap, dir2equirect(rd), uBlur * maxLod).rgb;
    vec3 c = (uEnvMapLinear > 0.5) ? max(raw, 0.0) : toLinear(raw);   // HDR already linear; LDR is sRGB
    c = pow(c, vec3(max(uEnvBoost, 1.0)));   // guard: boost < 1 (e.g. a mis-ranged mapping) would flatten the map; pow(c,0) = 1

    frag = vec4(c * uEnvIntensity * uEnvExposure, 1.0);   // opaque linear HDR
}
