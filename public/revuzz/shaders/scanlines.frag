#version 460 core
/*@revuzz
{ "kind":"effect",
  "params":[
    {"name":"uCount","type":"float","default":200.0,"min":20.0,"max":800.0,"desc":"Number of scanlines."},
    {"name":"uStrength","type":"float","default":0.5,"min":0.0,"max":1.0,"desc":"Scanline darkening strength."}
  ] }
*/
in vec2 vUv; out vec4 frag;
uniform sampler2D uPrevious; uniform float uCount; uniform float uStrength;
void main(){
    vec3 c = texture(uPrevious, vUv).rgb;
    float s = 0.5 + 0.5*sin(vUv.y * uCount * 6.2831);
    frag = vec4(c * mix(1.0, s, uStrength), 1.0);
}
