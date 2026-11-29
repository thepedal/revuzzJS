#version 460 core

// Fixed compositing plumbing (not an authored look): blend uSrc over uDst by mode,
// mixed by opacity. Blend codes match Render/BlendMode.cs.

in vec2 vUv;
out vec4 frag;

uniform sampler2D uDst;
uniform sampler2D uSrc;
uniform int uBlend;
uniform float uOpacity;

void main()
{
    vec4 d = texture(uDst, vUv);
    vec4 s = texture(uSrc, vUv);

    vec3 b;
    if (uBlend == 1)      b = d.rgb + s.rgb;                       // add
    else if (uBlend == 2) b = d.rgb * s.rgb;                       // multiply
    else if (uBlend == 3) b = 1.0 - (1.0 - d.rgb) * (1.0 - s.rgb); // screen
    else                  b = s.rgb;                               // normal

    float a = uOpacity * s.a;
    frag = vec4(mix(d.rgb, b, a), max(d.a, a));
}
