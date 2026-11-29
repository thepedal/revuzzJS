#version 460 core
/*@revuzz
{
  "kind": "camera",
  "blend": "normal",
  "params": [
    {
      "name": "uAzimuth",
      "type": "float",
      "default": 0.144,
      "min": 0.0,
      "max": 1.0,
      "desc": "Orbit angle around the target, in turns (map song/bar for a grid-locked orbit).",
      "group": "Framing",
      "groupOpen": true
    },
    {
      "name": "uElevation",
      "type": "float",
      "default": 6.4,
      "min": -45.0,
      "max": 75.0,
      "desc": "Vertical orbit angle, in degrees. Negative pitches the view UP (more sky); pair with a higher uTargetY / uBoundH so the eye stays in bounds while looking up.",
      "group": "Framing"
    },
    {
      "name": "uRoll",
      "type": "float",
      "default": 0.0,
      "min": -45.0,
      "max": 45.0,
      "desc": "Dutch tilt / horizon cant, in degrees.",
      "group": "Framing"
    },
    {
      "name": "uRadius",
      "type": "float",
      "default": 3.58,
      "min": 0.5,
      "max": 128.0,
      "desc": "Distance from the eye to the target.",
      "group": "Framing"
    },
    {
      "name": "uFov",
      "type": "float",
      "default": 60.0,
      "min": 30.0,
      "max": 90.0,
      "desc": "Vertical field of view, in degrees.",
      "group": "Framing"
    },
    {
      "name": "uTargetX",
      "type": "float",
      "default": 0.0,
      "min": -6.0,
      "max": 6.0,
      "desc": "Look-at point X (world space).",
      "group": "Target"
    },
    {
      "name": "uTargetY",
      "type": "float",
      "default": 1.3,
      "min": 0.0,
      "max": 6.0,
      "desc": "Look-at point Y / eye height.",
      "group": "Target"
    },
    {
      "name": "uTargetZ",
      "type": "float",
      "default": 0.0,
      "min": -6.0,
      "max": 6.0,
      "desc": "Look-at point Z (world space).",
      "group": "Target"
    },
    {
      "name": "uShake",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 0.6,
      "desc": "Reactive positional shake amplitude (map onset).",
      "group": "Reactive"
    },
    {
      "name": "uPush",
      "type": "float",
      "default": 0.0,
      "min": -3.0,
      "max": 3.0,
      "desc": "Reactive dolly added to the radius (map an energy source).",
      "group": "Reactive"
    },
    {
      "name": "uFovPunch",
      "type": "float",
      "default": 0.0,
      "min": -20.0,
      "max": 20.0,
      "desc": "Reactive FOV kick, in degrees (map onset).",
      "group": "Reactive"
    },
    {
      "name": "uOrbitRate",
      "type": "float",
      "default": 0.0,
      "min": -4.0,
      "max": 4.0,
      "desc": "Closed-loop orbit: turns per bar added to the azimuth (0 = off, negative = reverse). Tempo-locked, freezes on stop.",
      "group": "Auto-motion"
    },
    {
      "name": "uBobAmp",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 45.0,
      "desc": "Closed-loop elevation sway amplitude, in degrees (0 = off).",
      "group": "Auto-motion"
    },
    {
      "name": "uBobRate",
      "type": "float",
      "default": 0.5,
      "min": 0.0,
      "max": 4.0,
      "desc": "Elevation sway rate, in cycles per bar.",
      "group": "Auto-motion"
    },
    {
      "name": "uDollyAmp",
      "type": "float",
      "default": 0.0,
      "min": 0.0,
      "max": 3.0,
      "desc": "Closed-loop radius breathe amplitude (0 = off).",
      "group": "Auto-motion"
    },
    {
      "name": "uDollyRate",
      "type": "float",
      "default": 0.5,
      "min": 0.0,
      "max": 4.0,
      "desc": "Radius breathe rate, in cycles per bar.",
      "group": "Auto-motion"
    },
    {
      "name": "uBoundHalfW",
      "type": "float",
      "default": 4.0,
      "min": 2.5,
      "max": 8.0,
      "desc": "Room half-width used to keep the eye inside the walls.",
      "group": "Bounds"
    },
    {
      "name": "uBoundHalfD",
      "type": "float",
      "default": 4.0,
      "min": 2.5,
      "max": 8.0,
      "desc": "Room half-depth used to keep the eye inside the walls.",
      "group": "Bounds"
    },
    {
      "name": "uBoundH",
      "type": "float",
      "default": 3.2,
      "min": 2.0,
      "max": 30.0,
      "desc": "Eye height clamp (keeps the eye off the floor/ceiling). Indoor default is low; raise it for an outdoor vantage or to let a steep look-up keep its height.",
      "group": "Bounds"
    }
  ]
}
*/

// CAMERA layer. This produces NO pixels: the engine reads the params above (after
// mapping) to drive the shared eye — see Render/CameraRig.cs — and LayerStack.Render
// skips this layer entirely. The body exists only so the file loads as an ordinary
// Layer, reusing the whole param / mapping / persistence / UI-enumeration path.
//
// Base pose:      uAzimuth (turns) · uElevation (deg) · uRoll (deg, Dutch tilt) · uRadius · uFov (deg) · uTarget*
// Reactive (add): uShake (jitter amp) · uPush (dolly) · uFovPunch  — default 0, map to onset/rms
// Motion (loop):  uOrbitRate (turns/bar) · uBob* (elevation sway) · uDolly* (radius breathe) — tempo-locked, 0 = off
// Safety:         uBound*  — room half-extents; the eye is clamped inside (never tunnels a wall)

out vec4 frag;
void main() { frag = vec4(0.0); }
