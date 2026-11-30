#version 460 core
/*@revuzz
{ "kind":"effect",
  "params":[
    {"name":"uAngle","type":"float","default":3.0,"min":-10.0,"max":10.0,"desc":"Swirl strength / angle."},
    {"name":"uRadius","type":"float","default":0.5,"min":0.05,"max":1.0,"desc":"Swirl radius."}
  ] }
*/
in vec2 vUv; out vec4 frag;
uniform sampler2D uPrevious; uniform float uAngle; uniform float uRadius;
void main(){
    vec2 c = vUv - 0.5;
    float r = length(c);
    float a = uAngle * (1.0 - smoothstep(0.0, uRadius, r));
    float s = sin(a), co = cos(a);
    vec2 uv = mat2(co, -s, s, co) * c + 0.5;
    frag = vec4(texture(uPrevious, uv).rgb, 1.0);
}
