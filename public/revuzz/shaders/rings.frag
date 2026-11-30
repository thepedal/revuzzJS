#version 460 core
/*@revuzz
{ "kind":"generator",
  "params":[
    {"name":"uColor","type":"color","default":[0.30,0.80,1.0],"desc":"Ring colour."},
    {"name":"uCount","type":"float","default":10.0,"min":1.0,"max":50.0,"desc":"Number of rings."},
    {"name":"uSpeed","type":"float","default":1.0,"min":-5.0,"max":5.0,"desc":"Expansion speed."},
    {"name":"uThickness","type":"float","default":0.5,"min":0.05,"max":1.0,"desc":"Ring thickness."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uTime; uniform vec3 uColor; uniform float uCount; uniform float uSpeed; uniform float uThickness;
void main(){
    float d = distance(vUv, vec2(0.5));
    float phase = (d * uCount - uTime * uSpeed) * 6.28318;
    float v = 0.5 + 0.5 * cos(phase);
    v = pow(v, mix(8.0, 1.0, uThickness));
    frag = vec4(toLinear(uColor * v), 1.0);
}
