#version 460 core
/*@revuzz
{ "kind":"generator",
  "params":[
    {"name":"uColorA","type":"color","default":[0.05,0.05,0.08],"desc":"Background colour."},
    {"name":"uColorB","type":"color","default":[0.20,0.90,0.60],"desc":"Line colour."},
    {"name":"uScale","type":"float","default":8.0,"min":1.0,"max":40.0,"desc":"Cells across the screen."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform vec3 uColorA; uniform vec3 uColorB; uniform float uScale;
void main(){
    vec2 g = fract(vUv * uScale);
    float line = clamp(step(0.92, g.x) + step(0.92, g.y), 0.0, 1.0);
    frag = vec4(toLinear(mix(uColorA, uColorB, line)), 1.0);
}
