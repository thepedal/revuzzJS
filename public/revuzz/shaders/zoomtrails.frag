#version 460 core
/*@revuzz
{ "kind":"generator", "feedback":true, "blend":"add",
  "params":[
    {"name":"uLevel","type":"float","default":0.8,"min":0.0,"max":1.0,"desc":"New-frame contribution."},
    {"name":"uDecay","type":"float","default":0.95,"min":0.5,"max":0.995,"desc":"Trail retention."},
    {"name":"uZoom","type":"float","default":0.99,"min":0.90,"max":1.10,"desc":"Per-frame zoom."},
    {"name":"uRotate","type":"float","default":0.0,"min":-0.05,"max":0.05,"desc":"Per-frame rotation."},
    {"name":"uColor","type":"color","default":[0.6,0.9,1.0],"desc":"Trail tint."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uTime; uniform sampler2D uFeedback;
uniform float uLevel; uniform float uDecay; uniform float uZoom; uniform float uRotate; uniform vec3 uColor;
void main(){
    vec2 c = vUv - 0.5;
    float s = sin(uRotate), co = cos(uRotate);
    c = mat2(co, -s, s, co) * c * uZoom;
    vec3 fb = texture(uFeedback, c + 0.5).rgb * uDecay;
    vec2 p = 0.5 + 0.3 * vec2(cos(uTime * 0.7), sin(uTime * 1.1));
    float dot = smoothstep(0.05, 0.0, distance(vUv, p)) * uLevel;
    frag = vec4(max(fb, toLinear(uColor) * dot), 1.0);
}
