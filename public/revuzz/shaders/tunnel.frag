#version 460 core
/*@revuzz
{ "kind":"generator",
  "params":[
    {"name":"uColor","type":"color","default":[0.4,0.7,1.0],"desc":"Tunnel colour."},
    {"name":"uScale","type":"float","default":6.0,"min":1.0,"max":20.0,"desc":"Tunnel scale."},
    {"name":"uSpeed","type":"float","default":1.0,"min":-5.0,"max":5.0,"desc":"Travel speed."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uTime; uniform vec3 uColor; uniform float uScale; uniform float uSpeed;
void main(){
    vec2 c = vUv - 0.5;
    float r = length(c);
    float u = atan(c.y, c.x) / 6.2831;
    float v = 0.2 / max(r, 0.001) + uTime * uSpeed;
    float checker = mod(floor(u*uScale) + floor(v*uScale), 2.0);
    frag = vec4(toLinear(uColor * checker * min(r*2.5, 1.0)), 1.0);
}
