#version 460 core
/*@revuzz
{ "kind": "effect", "blend": "normal",
  "params": [
    {"name":"uExposure","type":"float","default":1.0,"min":0.0,"max":4.0,"desc":"Exposure multiplier before tonemapping (stops of gain)."},
    {"name":"uLook","type":"float","default":0.0,"min":0.0,"max":2.0,"labels":["Neutral","Golden","Punchy"],"desc":"AgX look/grade applied after tonemapping."} ] }
*/
// ============================================================================
// tonemap_agx.frag  —  TERMINAL layer, drop-in swap for tonemap_aces.frag
// ----------------------------------------------------------------------------
// AgX (Benjamin Wrensch's minimal implementation of Troy Sobotka's transform).
// It holds hue and desaturates gracefully as values climb, instead of ACES'
// skew toward white/yellow — the better "real" for saturated neon, at the cost
// of a couple of 3x3 matrices and a longer curve. uLook picks the grade:
// 0 = neutral (default), 1 = golden (warm), 2 = punchy (contrast + saturation).
//
// DISPLAY-ENCODE CONTRACT: agxEotf already produces display-referred output, so
// this file does NOT append a separate sRGB OETF — the encode is baked in. Same
// framebuffer assumption as the ACES file (plain, non-sRGB, straight to display).
// If AgX looks noticeably darker/brighter than ACES on hardware, the FBO/swapchain
// is doing its own sRGB conversion (double-encode) — fix the framebuffer format,
// don't patch the curve.
// ============================================================================
in vec2 vUv;
out vec4 frag;

uniform sampler2D uPrevious;   // unit 0 — full composited scene (LINEAR HDR)
uniform float uExposure;
uniform float uLook;           // 0 neutral, 1 golden, 2 punchy

// Mean error^2 fit of the AgX sigmoid (Wrensch)
vec3 agxDefaultContrastApprox(vec3 x){
    vec3 x2 = x * x;
    vec3 x4 = x2 * x2;
    return + 15.5   * x4 * x2
           - 40.14  * x4 * x
           + 31.96  * x4
           - 6.868  * x2 * x
           + 0.4298 * x2
           + 0.1191 * x
           - 0.00232;
}

vec3 agx(vec3 val){
    const mat3 m = mat3(
        0.842479062253094,  0.0423282422610123, 0.0423756549057051,
        0.0784335999999992, 0.878468636469772,  0.0784336,
        0.0792237451477643, 0.0791661274605434, 0.879142973793104);
    const float min_ev = -12.47393;
    const float max_ev =   4.026069;
    val = m * val;
    val = clamp(log2(val), min_ev, max_ev);
    val = (val - min_ev) / (max_ev - min_ev);
    return agxDefaultContrastApprox(val);
}

vec3 agxEotf(vec3 val){
    const mat3 mInv = mat3(
         1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
        -0.0980208811401368,  1.15190312990417,   -0.0980434501171241,
        -0.0990297440797205, -0.0989611768448433,  1.15107367264116);
    val = mInv * val;
    val = pow(clamp(val, 0.0, 1.0), vec3(2.2));   // baked display encode — see note
    return val;
}

vec3 agxLook(vec3 val, float look){
    const vec3 lw = vec3(0.2126, 0.7152, 0.0722);
    float luma = dot(val, lw);
    vec3 slope = vec3(1.0), power = vec3(1.0);
    float sat = 1.0;
    if(look > 1.5){            // punchy
        power = vec3(1.35);
        sat   = 1.4;
    } else if(look > 0.5){     // golden
        slope = vec3(1.0, 0.9, 0.5);
        power = vec3(0.8);
        sat   = 1.3;
    }
    val = pow(max(val * slope, 0.0), power);
    return luma + sat * (val - luma);
}

void main(){
    vec3 c = texture(uPrevious, vUv).rgb * uExposure;   // linear HDR
    c = agx(c);
    c = agxLook(c, uLook);
    c = agxEotf(c);                                     // -> display sRGB (no extra OETF)
    frag = vec4(c, 1.0);
}
