#version 460 core
/*@revuzz
{ "kind":"generator",
  "params":[
    {"name":"uColor","type":"color","default":[0.2,1.0,0.5],"desc":"Wave colour."},
    {"name":"uFreq","type":"float","default":3.0,"min":0.5,"max":20.0,"desc":"Wave frequency."},
    {"name":"uAmp","type":"float","default":0.25,"min":0.0,"max":0.5,"desc":"Wave amplitude."},
    {"name":"uLevel","type":"float","default":1.0,"min":0.0,"max":1.0,"desc":"Brightness (map an OSC level)."},
    {"name":"uSpeed","type":"float","default":2.0,"min":-10.0,"max":10.0,"desc":"Scroll speed."},
    {"name":"uThickness","type":"float","default":0.02,"min":0.002,"max":0.1,"desc":"Line thickness."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uTime; uniform vec3 uColor; uniform float uFreq; uniform float uAmp; uniform float uLevel; uniform float uSpeed; uniform float uThickness;
void main(){
    float y = 0.5 + sin(vUv.x*uFreq*6.2831 - uTime*uSpeed) * uAmp * uLevel;
    float v = smoothstep(uThickness, 0.0, abs(vUv.y - y));
    frag = vec4(toLinear(uColor * v), 1.0);
}
