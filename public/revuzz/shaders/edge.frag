#version 460 core
/*@revuzz
{ "kind":"effect",
  "params":[ {"name":"uStrength","type":"float","default":1.0,"min":0.0,"max":4.0,"desc":"Edge-detection strength."} ] }
*/
in vec2 vUv; out vec4 frag;
uniform sampler2D uPrevious; uniform vec2 uResolution; uniform float uStrength;
float lum(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
void main(){
    vec2 px = 1.0 / uResolution;
    float tl=lum(texture(uPrevious,vUv+px*vec2(-1,-1)).rgb);
    float tm=lum(texture(uPrevious,vUv+px*vec2( 0,-1)).rgb);
    float tr=lum(texture(uPrevious,vUv+px*vec2( 1,-1)).rgb);
    float ml=lum(texture(uPrevious,vUv+px*vec2(-1, 0)).rgb);
    float mr=lum(texture(uPrevious,vUv+px*vec2( 1, 0)).rgb);
    float bl=lum(texture(uPrevious,vUv+px*vec2(-1, 1)).rgb);
    float bm=lum(texture(uPrevious,vUv+px*vec2( 0, 1)).rgb);
    float br=lum(texture(uPrevious,vUv+px*vec2( 1, 1)).rgb);
    float gx = -tl - 2.0*ml - bl + tr + 2.0*mr + br;
    float gy = -tl - 2.0*tm - tr + bl + 2.0*bm + br;
    float g = sqrt(gx*gx + gy*gy) * uStrength;
    frag = vec4(vec3(g), 1.0);
}
