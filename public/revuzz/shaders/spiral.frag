#version 460 core
/*@revuzz
{ "kind":"generator",
  "params":[
    {"name":"uColor","type":"color","default":[1.0,0.5,0.8],"desc":"Spiral colour."},
    {"name":"uArms","type":"float","default":5.0,"min":1.0,"max":20.0,"desc":"Number of arms."},
    {"name":"uSpeed","type":"float","default":1.0,"min":-5.0,"max":5.0,"desc":"Rotation speed."},
    {"name":"uTwist","type":"float","default":10.0,"min":-40.0,"max":40.0,"desc":"Twist amount."}
  ] }
*/
in vec2 vUv; out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform float uTime; uniform vec3 uColor; uniform float uArms; uniform float uSpeed; uniform float uTwist;
void main(){
    vec2 c = vUv - 0.5;
    float a = atan(c.y, c.x);
    float r = length(c);
    float v = 0.5 + 0.5*sin(a*uArms + r*uTwist - uTime*uSpeed);
    frag = vec4(toLinear(uColor * v), 1.0);
}
