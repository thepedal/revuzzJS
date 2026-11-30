#version 460 core
/*@revuzz
{ "kind": "generator", "blend": "add",
  "params": [
    {"name":"uLevel","type":"float","default":0.0,"min":0.0,"max":1.0,"desc":"Pulse size / brightness (map an OSC level here)."},
    {"name":"uTint","type":"color","default":[1.0,1.0,1.0],"desc":"Disc colour."}
  ] }
*/
in vec2 vUv;
out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uLevel;
uniform vec3 uTint;
void main(){
    vec2 c = vUv - 0.5;
    float v = uLevel * (1.0 - length(c));
    frag = vec4(toLinear(vec3(max(v, 0.0)) * uTint), 1.0);
}
