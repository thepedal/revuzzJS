#version 460 core
/*@revuzz
{ "kind":"generator", "feedback":true, "blend":"add",
  "params":[
    {"name":"uLevel","type":"float","default":0.8,"min":0.0,"max":1.0,"desc":"New-frame contribution."},
    {"name":"uDecay","type":"float","default":0.96,"min":0.5,"max":0.995,"desc":"Trail retention."},
    {"name":"uAngle","type":"float","default":0.25,"min":0.0,"max":1.0,"desc":"Smear direction, in radians."},
    {"name":"uColor","type":"color","default":[1.0,0.6,0.2],"desc":"Smear tint."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uTime; uniform sampler2D uFeedback;
uniform float uLevel; uniform float uDecay; uniform float uAngle; uniform vec3 uColor;
void main(){
    float a = uAngle * 6.2831;
    vec2 dir = vec2(cos(a), sin(a)) * 0.003;
    vec3 fb = texture(uFeedback, vUv - dir).rgb * uDecay;
    vec2 p = 0.5 + 0.3*vec2(cos(uTime*0.8), sin(uTime*1.2));
    float dot = smoothstep(0.05, 0.0, distance(vUv, p)) * uLevel;
    frag = vec4(max(fb, toLinear(uColor) * dot), 1.0);
}
