#version 460 core
/*@revuzz
{ "kind":"generator",
  "params":[
    {"name":"uColorA","type":"color","default":[0.04,0.04,0.06],"desc":"Background colour."},
    {"name":"uColorB","type":"color","default":[0.90,0.40,0.20],"desc":"Cell colour."},
    {"name":"uScale","type":"float","default":6.0,"min":1.0,"max":30.0,"desc":"Hex cells across the screen."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform vec3 uColorA; uniform vec3 uColorB; uniform float uScale;
float hexDist(vec2 p){ p = abs(p); float c = dot(p, normalize(vec2(1.0, 1.73))); return max(c, p.x); }
void main(){
    vec2 uv = vUv * uScale;
    vec2 r = vec2(1.0, 1.73);
    vec2 a = mod(uv, r) - r*0.5;
    vec2 b = mod(uv - r*0.5, r) - r*0.5;
    vec2 gv = dot(a,a) < dot(b,b) ? a : b;
    float edge = smoothstep(0.45, 0.5, hexDist(gv));
    frag = vec4(toLinear(mix(uColorA, uColorB, edge)), 1.0);
}
