#version 460 core
/*@revuzz
{ "kind":"effect",
  "params":[ {"name":"uAmount","type":"float","default":3.0,"min":0.0,"max":20.0,"desc":"Chromatic-aberration offset."} ] }
*/
in vec2 vUv; out vec4 frag;
uniform sampler2D uPrevious; uniform vec2 uResolution; uniform float uAmount;
void main(){
    vec2 o = vec2(uAmount, 0.0) / uResolution;
    float r = texture(uPrevious, vUv + o).r;
    float g = texture(uPrevious, vUv).g;
    float b = texture(uPrevious, vUv - o).b;
    frag = vec4(r, g, b, 1.0);
}
