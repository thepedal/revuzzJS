#version 460 core
/*@revuzz
{ "kind": "effect", "blend": "normal",
  "params": [
    {"name":"uExposure","type":"float","default":1.0,"min":0.0,"max":4.0,"desc":"Exposure multiplier before ACES tonemapping."} ] }
*/
// ============================================================================
// tonemap_aces.frag  —  TERMINAL layer (the ALTERNATIVE; AgX is the default).
// ----------------------------------------------------------------------------
// The ONE place linear HDR becomes display sRGB. Narkowicz ACES fit: compact and
// punchy, but it skews saturated brights toward white/yellow — with wall-to-wall
// neon content that hue-shift shows, which is why tonemap_agx.frag is the default
// here. Kept as a fallback for an A/B, or if AgX reads too muted for a given set.
//
// uExposure is the sleeper reactive target: map it to rms and the whole frame
// breathes exposure on the level — light responding to the music, not a colour
// cycle. Placed on the terminal layer so it scales the fully-composited scene.
//
// DISPLAY-ENCODE CONTRACT: this shader does the sRGB encode itself and writes to
// a PLAIN (non-sRGB) framebuffer presented straight to the display. If your FBO
// or swapchain is an sRGB format, the encode happens twice and everything washes
// out — drop the final pow() here (and use the AgX file's matching note).
// ============================================================================
in vec2 vUv;
out vec4 frag;

uniform sampler2D uPrevious;   // unit 0 — the full composited scene (LINEAR HDR)
uniform float uExposure;

vec3 aces(vec3 x){
    // Krzysztof Narkowicz fit
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main(){
    vec3 c = texture(uPrevious, vUv).rgb * uExposure;   // linear HDR
    c = aces(c);                                        // tonemap in linear
    c = pow(c, vec3(1.0 / 2.2));                        // sRGB OETF (display encode)
    frag = vec4(c, 1.0);
}
