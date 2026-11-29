#version 460 core
/*@revuzz
{ "kind": "effect",
  "params": [ {"name":"uAmount","type":"float","default":0.85,"min":0.0,"max":1.0,"desc":"Edge darkening strength."} ] }
*/
in vec2 vUv;
out vec4 frag;
uniform sampler2D uPrevious;
uniform float uAmount;
void main(){
    vec4 below = texture(uPrevious, vUv);
    float vig = smoothstep(0.75, 0.2, length(vUv - 0.5));
    vig = mix(1.0, vig, uAmount);
    frag = vec4(below.rgb * vig, below.a);
}
