#version 460 core
/*@revuzz
{ "kind":"effect",
  "params":[ {"name":"uSegments","type":"float","default":6.0,"min":2.0,"max":24.0,"desc":"Kaleidoscope segment count."} ] }
*/
in vec2 vUv; out vec4 frag;
uniform sampler2D uPrevious; uniform float uSegments;
void main(){
    vec2 c = vUv - 0.5;
    float a = atan(c.y, c.x);
    float r = length(c);
    float seg = 6.2831 / uSegments;
    a = mod(a, seg);
    a = abs(a - seg*0.5);
    vec2 uv = vec2(cos(a), sin(a)) * r + 0.5;
    frag = vec4(texture(uPrevious, uv).rgb, 1.0);
}
