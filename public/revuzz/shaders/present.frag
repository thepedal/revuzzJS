#version 460 core

// Fixed plumbing: resolve the final accumulator to a target.
//
// Two jobs beyond a plain copy:
//  1. DOWNSAMPLE. With render-scale on, uTex (the accumulator) is larger than the target;
//     its linear filter box-averages on the way down (exact 2x2 at 2x). At 1x it is 1:1.
//  2. DITHER (uDither = 1). The accumulator is float but the default framebuffer is 8-bit, so
//     smooth dark ramps (night sky, soft bloom falloff) would band. Add ~1 LSB of triangular
//     (TPDF) noise, from the same interleaved-gradient-noise the lighting pass uses, BEFORE the
//     8-bit quantise. Static (no time term) so a held frame doesn't shimmer.
//
// When this pass only RESOLVES into an intermediate that a later pass (FXAA) will write to the
// screen, the caller sets uDither = 0: dithering a float intermediate is pointless, and the real
// 8-bit write (with dither) happens in that final pass instead.

in vec2 vUv;
out vec4 frag;

uniform sampler2D uTex;
uniform float uDither;   // 1 = dither for the final 8-bit write; 0 = plain resolve for a later pass

// interleaved gradient noise — matches lighting.frag's ign(), a pleasing low-discrepancy dither
float ign(vec2 q){ return fract(52.9829189 * fract(dot(q, vec2(0.06711056, 0.00583715)))); }

void main()
{
    vec3 c = texture(uTex, vUv).rgb;

    // TPDF dither: two decorrelated uniform samples -> triangular in [-1,1], scaled to 1 LSB.
    // Gated by uDither so this same shader also serves as a plain resolve/downsample pass.
    float d = ign(gl_FragCoord.xy) + ign(gl_FragCoord.xy + 113.0) - 1.0;
    c += uDither * d * (1.0 / 255.0);

    frag = vec4(c, 1.0);
}
