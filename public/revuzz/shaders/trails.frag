#version 460 core
/*@revuzz
{ "kind": "generator", "feedback": true, "blend": "add",
  "params": [
    {"name":"uLevel","type":"float","default":0.85,"min":0.0,"max":1.0,"desc":"New-frame contribution (map an OSC level)."},
    {"name":"uDecay","type":"float","default":0.94,"min":0.5,"max":0.995,"desc":"Trail length (previous-frame retention)."}
  ] }
*/
in vec2 vUv;
out vec4 frag;
uniform sampler2D uFeedback;
uniform float uTime;
uniform float uLevel;
uniform float uDecay;
void main(){
    vec2 fbUv = (vUv - 0.5) * 0.992 + 0.5;
    vec3 fb = texture(uFeedback, fbUv).rgb * uDecay;
    vec2 c = 0.5 + 0.3 * vec2(cos(uTime * 0.9), sin(uTime * 1.3));
    float dot = smoothstep(0.06, 0.0, distance(vUv, c)) * uLevel;
    frag = vec4(max(fb, vec3(dot)), 1.0);
}
