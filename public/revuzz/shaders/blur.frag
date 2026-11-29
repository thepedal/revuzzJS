#version 460 core
/*@revuzz
{ "kind":"effect",
  "params":[ {"name":"uRadius","type":"float","default":2.0,"min":0.0,"max":8.0,"desc":"Blur radius in pixels."} ] }
*/
in vec2 vUv; out vec4 frag;
uniform sampler2D uPrevious; uniform vec2 uResolution; uniform float uRadius;
void main(){
    vec2 px = uRadius / uResolution;
    vec3 s = vec3(0.0);
    s += texture(uPrevious, vUv + px*vec2(-1,-1)).rgb;
    s += texture(uPrevious, vUv + px*vec2( 0,-1)).rgb;
    s += texture(uPrevious, vUv + px*vec2( 1,-1)).rgb;
    s += texture(uPrevious, vUv + px*vec2(-1, 0)).rgb;
    s += texture(uPrevious, vUv).rgb;
    s += texture(uPrevious, vUv + px*vec2( 1, 0)).rgb;
    s += texture(uPrevious, vUv + px*vec2(-1, 1)).rgb;
    s += texture(uPrevious, vUv + px*vec2( 0, 1)).rgb;
    s += texture(uPrevious, vUv + px*vec2( 1, 1)).rgb;
    frag = vec4(s / 9.0, 1.0);
}
