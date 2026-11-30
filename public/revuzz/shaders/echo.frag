#version 460 core
/*@revuzz
{ "kind":"generator", "feedback":true, "blend":"add",
  "params":[
    {"name":"uLevel","type":"float","default":0.8,"min":0.0,"max":1.0,"desc":"New-frame contribution (map an OSC level)."},
    {"name":"uDecay","type":"float","default":0.92,"min":0.5,"max":0.995,"desc":"Previous-frame retention (trail length)."},
    {"name":"uScale","type":"float","default":1.03,"min":0.90,"max":1.15,"desc":"Per-frame zoom of the feedback."},
    {"name":"uColor","type":"color","default":[0.8,0.9,1.0],"desc":"Echo tint."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uTime; uniform sampler2D uFeedback;
uniform float uLevel; uniform float uDecay; uniform float uScale; uniform vec3 uColor;
void main(){
    vec2 c = (vUv - 0.5) * uScale + 0.5;
    vec3 fb = texture(uFeedback, c).rgb * uDecay;
    vec2 p = 0.5 + 0.35*vec2(cos(uTime), sin(uTime*1.4));
    float dot = smoothstep(0.04, 0.0, distance(vUv, p)) * uLevel;
    frag = vec4(max(fb, toLinear(uColor) * dot), 1.0);
}
