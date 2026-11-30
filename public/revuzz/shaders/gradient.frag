#version 460 core
/*@revuzz
{ "kind":"generator",
  "params":[
    {"name":"uColorA","type":"color","default":[0.10,0.10,0.30],"desc":"Start colour."},
    {"name":"uColorB","type":"color","default":[0.80,0.30,0.50],"desc":"End colour."},
    {"name":"uAngle","type":"float","default":0.0,"min":0.0,"max":1.0,"desc":"Gradient angle, in radians."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform vec3 uColorA; uniform vec3 uColorB; uniform float uAngle;
void main(){
    float a = uAngle * 6.28318;
    vec2 dir = vec2(cos(a), sin(a));
    float t = clamp(dot(vUv - 0.5, dir) + 0.5, 0.0, 1.0);
    frag = vec4(toLinear(mix(uColorA, uColorB, t)), 1.0);
}
