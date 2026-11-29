#version 460 core
/*@revuzz
{ "kind":"effect",
  "params":[
    {"name":"uThreshold","type":"float","default":0.5,"min":0.0,"max":1.0,"desc":"Cutoff level."},
    {"name":"uColorLo","type":"color","default":[0.05,0.0,0.15],"desc":"Colour below the cutoff."},
    {"name":"uColorHi","type":"color","default":[1.0,0.9,0.6],"desc":"Colour above the cutoff."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform sampler2D uPrevious; uniform float uThreshold; uniform vec3 uColorLo; uniform vec3 uColorHi;
void main(){
    float l = dot(texture(uPrevious, vUv).rgb, vec3(0.299, 0.587, 0.114));
    frag = vec4(mix(toLinear(uColorLo), toLinear(uColorHi), step(uThreshold, l)), 1.0);
}
