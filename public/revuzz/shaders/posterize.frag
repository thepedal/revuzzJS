#version 460 core
/*@revuzz
{ "kind":"effect",
  "params":[ {"name":"uLevels","type":"float","default":4.0,"min":2.0,"max":16.0,"desc":"Number of quantised colour levels."} ] }
*/
in vec2 vUv; out vec4 frag;
uniform sampler2D uPrevious; uniform float uLevels;
void main(){
    vec3 c = texture(uPrevious, vUv).rgb;
    c = floor(c * uLevels) / uLevels;
    frag = vec4(c, 1.0);
}
