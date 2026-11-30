#version 460 core
/*@revuzz
{ "kind":"generator",
  "params":[
    {"name":"uColor","type":"color","default":[1.0,1.0,1.0],"desc":"Star colour."},
    {"name":"uDensity","type":"float","default":30.0,"min":5.0,"max":100.0,"desc":"Star density."},
    {"name":"uSpeed","type":"float","default":1.0,"min":0.0,"max":5.0,"desc":"Fly-through speed."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uTime; uniform vec3 uColor; uniform float uDensity; uniform float uSpeed;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
void main(){
    vec2 uv = vUv; uv.y += uTime * uSpeed * 0.1;
    vec2 g = uv * uDensity;
    vec2 id = floor(g); vec2 gv = fract(g) - 0.5;
    float s = hash(id);
    float bright = smoothstep(0.08*s, 0.0, length(gv)) * step(0.75, s);
    frag = vec4(toLinear(uColor * bright), 1.0);
}
