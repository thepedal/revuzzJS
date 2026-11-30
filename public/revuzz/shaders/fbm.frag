#version 460 core
/*@revuzz
{ "kind":"generator",
  "params":[
    {"name":"uColor","type":"color","default":[0.6,0.8,1.0],"desc":"Base colour."},
    {"name":"uScale","type":"float","default":4.0,"min":1.0,"max":20.0,"desc":"Noise spatial frequency."},
    {"name":"uSpeed","type":"float","default":0.5,"min":0.0,"max":3.0,"desc":"Animation speed."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uTime; uniform vec3 uColor; uniform float uScale; uniform float uSpeed;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float vnoise(vec2 p){
    vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    float a=hash(i), b=hash(i+vec2(1,0)), c=hash(i+vec2(0,1)), d=hash(i+vec2(1,1));
    return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
}
float fbm(vec2 p){ float v=0.0, amp=0.5; for(int i=0;i<5;i++){ v+=amp*vnoise(p); p*=2.0; amp*=0.5; } return v; }
void main(){
    float n = fbm(vUv*uScale + vec2(uTime*uSpeed, 0.0));
    frag = vec4(toLinear(uColor * n), 1.0);
}
