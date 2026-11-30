#version 460 core
/*@revuzz
{ "kind":"effect",
  "params":[ {"name":"uSize","type":"float","default":16.0,"min":2.0,"max":128.0,"desc":"Pixel block size."} ] }
*/
in vec2 vUv; out vec4 frag;
uniform sampler2D uPrevious; uniform float uSize;
void main(){
    vec2 uv = (floor(vUv * uSize) + 0.5) / uSize;
    frag = vec4(texture(uPrevious, uv).rgb, 1.0);
}
