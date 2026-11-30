#version 460 core
/*@revuzz
{ "kind":"generator",
  "params":[
    {"name":"uColor","type":"color","default":[0.9,0.9,0.9],"desc":"Stripe colour."},
    {"name":"uCount","type":"float","default":10.0,"min":1.0,"max":60.0,"desc":"Number of stripes."},
    {"name":"uSpeed","type":"float","default":1.0,"min":-5.0,"max":5.0,"desc":"Scroll speed."},
    {"name":"uAngle","type":"float","default":0.125,"min":0.0,"max":1.0,"desc":"Stripe angle, in radians."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uTime; uniform vec3 uColor; uniform float uCount; uniform float uSpeed; uniform float uAngle;
void main(){
    float a = uAngle * 6.28318;
    float coord = dot(vUv, vec2(cos(a), sin(a)));
    float s = step(0.5, fract(coord * uCount - uTime * uSpeed));
    frag = vec4(toLinear(uColor * s), 1.0);
}
