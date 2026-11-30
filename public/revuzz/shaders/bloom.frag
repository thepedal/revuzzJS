#version 460 core
/*@revuzz
{ "kind": "effect", "blend": "add",
  "params": [
    {"name":"uBloom","type":"float","default":0.5,"min":0.0,"max":2.0,"desc":"Bloom intensity (amount of glow added)."},
    {"name":"uThreshold","type":"float","default":1.0,"min":0.0,"max":4.0,"desc":"Brightness above which pixels bloom."},
    {"name":"uRadius","type":"float","default":1.0,"min":0.1,"max":3.0,"desc":"Bloom blur radius in pixels."} ] }
*/
// ============================================================================
// bloom.frag  —  HDR glow, single layer, ADD-blended
// ----------------------------------------------------------------------------
// Sits ABOVE the generators and BELOW the terminal tonemap. It reads uPrevious
// (the linear-HDR accumulator), extracts the energy over uThreshold, blurs it in
// a Vogel disk, and outputs ONLY the glow — the "add" blend in the header lets
// composite.frag add it back over the sharp image below. Because the pipeline is
// now linear HDR, uThreshold ~1.0 blooms exactly the light that exceeds display
// white, which is the physically-motivated bright-pass. This is the single
// biggest "alive / present" cue in the whole set — and it only exists because
// the accumulator is float now.
//
// HONEST BOUNDARY: one pass, no mip/downsample chain, so a WIDE soft bloom means
// a large radius spreading a fixed tap count thin — bright sub-pixel points can
// sparkle. For film-grade bloom, split into a threshold+downsample+H-blur layer
// and a V-blur+upsample layer (separable, mip-based). This single-pass Vogel
// version is the good-enough glow; upgrade only if it aliases or reads weak.
// ============================================================================
in vec2 vUv;
out vec4 frag;

uniform sampler2D uPrevious;   // unit 0 — the accumulator below (LINEAR HDR)
uniform vec2  uResolution;
uniform float uBloom;
uniform float uThreshold;
uniform float uRadius;

#define TAPS 32

vec3 brightPass(vec2 uv){
    vec3 c = texture(uPrevious, uv).rgb;
    // soft knee around the threshold, then keep only the excess energy
    float l = max(max(c.r, c.g), c.b);
    float k = max(l - uThreshold, 0.0) / max(l, 1e-4);
    return c * k;
}

void main(){
    vec2 texel = 1.0 / uResolution;
    float aspect = uResolution.x / uResolution.y;

    vec3 sum = vec3(0.0);
    float golden = 2.39996323;               // golden angle
    float spread = uRadius * 14.0;           // in texels at TAPS density
    for(int i = 0; i < TAPS; i++){
        float t = (float(i) + 0.5) / float(TAPS);
        float r = sqrt(t) * spread;          // even area coverage
        float ang = float(i) * golden;
        vec2 off = vec2(cos(ang), sin(ang)) * r;
        off.x /= aspect;                     // keep the disk round on wide frames
        sum += brightPass(vUv + off * texel);
    }
    sum /= float(TAPS);

    frag = vec4(sum * uBloom, 1.0);          // glow only; header "add" composites it
}
