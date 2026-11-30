#version 460 core
/*@revuzz
{ "kind":"generator",
  "params":[
    {"name":"uColor","type":"color","default":[1.0,0.8,0.4],"desc":"Glow colour."},
    {"name":"uRadius","type":"float","default":0.40,"min":0.0,"max":1.0,"desc":"Glow radius."},
    {"name":"uSoftness","type":"float","default":0.30,"min":0.001,"max":1.0,"desc":"Edge softness."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform vec3 uColor; uniform float uRadius; uniform float uSoftness;
void main(){
    float d = distance(vUv, vec2(0.5));
    float v = 1.0 - smoothstep(uRadius, uRadius + uSoftness, d);
    frag = vec4(toLinear(uColor * v), 1.0);
}
