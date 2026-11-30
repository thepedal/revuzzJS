#version 460 core
/*@revuzz
{ "kind":"generator",
  "params":[
    {"name":"uColorA","type":"color","default":[0.05,0.10,0.20],"desc":"Cell colour A."},
    {"name":"uColorB","type":"color","default":[0.90,0.70,0.30],"desc":"Cell colour B."},
    {"name":"uScale","type":"float","default":6.0,"min":1.0,"max":30.0,"desc":"Cell density."},
    {"name":"uSpeed","type":"float","default":1.0,"min":0.0,"max":5.0,"desc":"Animation speed."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uTime; uniform vec3 uColorA; uniform vec3 uColorB; uniform float uScale; uniform float uSpeed;
vec2 hash2(vec2 p){ p = vec2(dot(p,vec2(127.1,311.7)), dot(p,vec2(269.5,183.3))); return fract(sin(p)*43758.5453); }
void main(){
    vec2 p = vUv * uScale;
    vec2 i = floor(p), f = fract(p);
    float md = 1e9;
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
        vec2 g = vec2(float(x), float(y));
        vec2 o = hash2(i+g);
        o = 0.5 + 0.5*sin(uTime*uSpeed + 6.2831*o);
        md = min(md, length(g + o - f));
    }
    frag = vec4(toLinear(mix(uColorA, uColorB, md)), 1.0);
}
