#version 460 core
/*@revuzz
{ "kind": "generator", "blend": "normal", "video": "",
  "params": [
    {"name":"uGain","type":"float","default":1.0,"min":0.0,"max":4.0,"desc":"Source brightness gain."},
    {"name":"uTint","type":"color","default":[1.0,1.0,1.0],"desc":"Source tint."}
  ] }
*/
// A source layer as a plain generator: colour comes from a texture instead of from
// procedural math. Because it is an ordinary generator, EVERY effect and feedback layer
// above it already applies for free (blur, rgbshift, hueshift, edge, trails, echo, ...) —
// that is the whole point of doing source-in as a layer.
//
// The bound texture (uVideo) may be a VIDEO (streamed via ffmpeg) or a still IMAGE (loaded
// once) — the shader can't tell and doesn't care; a decoded frame and a decoded image are
// the same texture. The engine picks the backing by the file's extension; this ONE shader
// serves both (which is why there is no separate "image" shader).
//
// The engine binds uVideo to the decoded pixels on its own texture unit, the way it binds
// uPrevious / uFeedback — a sampler, NOT a mappable param (so uVideo is not in "params").
// The "video" header key names the default file (kept for back-compat; it really marks
// "wants a unit-2 source texture"), in the spirit of "feedback": true; the project file /
// UI overrides it (the colour-param persistence pattern, applied to a path).
//
// uGain is an ordinary float param, so OSC can drive video brightness through the mapping
// engine exactly like disc.uLevel. uTint reuses the colour-param path.
in vec2 vUv;
out vec4 frag;
vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

uniform sampler2D uVideo;
uniform float uGain;
uniform vec3 uTint;
void main(){
    // GL samples bottom-up while ffmpeg emits top-down rawvideo: flip Y. This is the
    // read-side mirror of the recorder's "-vf vflip". If a clip is upside down on your
    // driver, this single line is the toggle (the recorder's vflip finding).
    vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
    vec3 rgb = texture(uVideo, uv).rgb;
    frag = vec4(toLinear(rgb * uGain * uTint), 1.0);
}
