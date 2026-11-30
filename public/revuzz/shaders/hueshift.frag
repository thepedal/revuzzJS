#version 460 core
/*@revuzz
{ "kind":"effect",
  "params":[ {"name":"uShift","type":"float","default":0.0,"min":0.0,"max":1.0,"desc":"Hue rotation amount."} ] }
*/
in vec2 vUv; out vec4 frag;
uniform sampler2D uPrevious; uniform float uShift;
vec3 rgb2hsv(vec3 c){
    vec4 K = vec4(0.0, -1.0/3.0, 2.0/3.0, -1.0);
    vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
    vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
    float d = q.x - min(q.w, q.y); float e = 1.0e-10;
    return vec3(abs(q.z + (q.w - q.y)/(6.0*d + e)), d/(q.x + e), q.x);
}
vec3 hsv2rgb(vec3 c){
    vec3 p = abs(fract(c.xxx + vec3(0.0, 2.0/3.0, 1.0/3.0))*6.0 - 3.0);
    return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}
void main(){
    vec3 h = rgb2hsv(texture(uPrevious, vUv).rgb);
    h.x = fract(h.x + uShift);
    frag = vec4(hsv2rgb(h), 1.0);
}
