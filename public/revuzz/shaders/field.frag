#version 460 core
/*@revuzz
{ "kind": "generator",
  "params": [ {"name":"uHueSpeed","type":"float","default":1.0,"min":0.0,"max":5.0,"desc":"Hue cycling speed."} ] }
*/
in vec2 vUv;
out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uTime;
uniform float uHueSpeed;
vec3 hsv2rgb(vec3 c){
    vec3 p = abs(fract(c.xxx + vec3(0.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0);
    return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}
void main(){
    float h = fract(vUv.y * 0.3 + uTime * uHueSpeed * 0.05);
    frag = vec4(toLinear(hsv2rgb(vec3(h, 0.5, 0.12))), 1.0);
}
