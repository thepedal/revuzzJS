#version 460 core
/*@revuzz
{ "kind":"generator",
  "params":[
    {"name":"uColorA","type":"color","default":[0.20,0.10,0.60],"desc":"First plasma colour."},
    {"name":"uColorB","type":"color","default":[0.90,0.60,0.20],"desc":"Second plasma colour."},
    {"name":"uScale","type":"float","default":4.0,"min":1.0,"max":20.0,"desc":"Pattern scale."},
    {"name":"uSpeed","type":"float","default":1.0,"min":0.0,"max":5.0,"desc":"Animation speed."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uTime; uniform vec3 uColorA; uniform vec3 uColorB; uniform float uScale; uniform float uSpeed;
void main(){
    vec2 p = vUv * uScale;
    float t = uTime * uSpeed;
    float v = sin(p.x + t) + sin(p.y + t*1.3) + sin((p.x+p.y)*0.7 + t*0.8)
            + sin(length(p - uScale*0.5) - t);
    v = v * 0.125 + 0.5;
    frag = vec4(toLinear(mix(uColorA, uColorB, clamp(v,0.0,1.0))), 1.0);
}
