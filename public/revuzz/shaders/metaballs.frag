#version 460 core
/*@revuzz
{ "kind":"generator",
  "params":[
    {"name":"uColor","type":"color","default":[0.9,0.2,0.6],"desc":"Blob colour."},
    {"name":"uScale","type":"float","default":1.0,"min":0.3,"max":3.0,"desc":"Blob field scale."},
    {"name":"uSpeed","type":"float","default":1.0,"min":0.0,"max":4.0,"desc":"Motion speed."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uTime; uniform vec3 uColor; uniform float uScale; uniform float uSpeed;
void main(){
    vec2 p = vUv;
    float t = uTime * uSpeed;
    vec2 c1 = 0.5 + 0.30*vec2(cos(t),       sin(t*1.3));
    vec2 c2 = 0.5 + 0.30*vec2(cos(t*0.7+2.0),sin(t*0.9));
    vec2 c3 = 0.5 + 0.25*vec2(cos(t*1.1+4.0),sin(t*0.6+1.0));
    float f = 0.02/dot(p-c1,p-c1) + 0.02/dot(p-c2,p-c2) + 0.02/dot(p-c3,p-c3);
    float v = smoothstep(0.8, 1.2, f*uScale);
    frag = vec4(toLinear(uColor * v), 1.0);
}
