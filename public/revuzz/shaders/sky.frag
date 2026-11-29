#version 460 core
/*@revuzz
{
  "kind": "generator",
  "blend": "normal",
  "params": [
    {
      "name": "uZenithCol",
      "type": "color",
      "default": [
        0.1,
        0.22,
        0.52
      ],
      "desc": "Sky colour straight up.",
      "group": "Sky gradient",
      "groupOpen": true
    },
    {
      "name": "uHorizonCol",
      "type": "color",
      "default": [
        0.62,
        0.72,
        0.86
      ],
      "desc": "Sky colour at the horizon.",
      "group": "Sky gradient"
    },
    {
      "name": "uGroundCol",
      "type": "color",
      "default": [
        0.4,
        0.42,
        0.46
      ],
      "desc": "Haze fill below the horizon (behind distant ground).",
      "group": "Sky gradient"
    },
    {
      "name": "uHorizonSharp",
      "type": "float",
      "default": 2.2,
      "min": 0.5,
      "max": 8.0,
      "desc": "Gradient falloff from horizon to zenith.",
      "group": "Sky gradient"
    },
    {
      "name": "uHaze",
      "type": "float",
      "default": 0.25,
      "min": 0.0,
      "max": 1.0,
      "desc": "Bright band hugging the horizon.",
      "group": "Sky gradient"
    },
    {
      "name": "uSunSize",
      "type": "float",
      "default": 0.03,
      "min": 0.005,
      "max": 0.2,
      "desc": "Sun angular radius.",
      "group": "Sun"
    },
    {
      "name": "uSunColor",
      "type": "color",
      "default": [
        1.0,
        0.93,
        0.78
      ],
      "desc": "Sun disc colour.",
      "group": "Sun"
    },
    {
      "name": "uSunIntensity",
      "type": "float",
      "default": 6.0,
      "min": 0.0,
      "max": 30.0,
      "desc": "Sun disc HDR brightness (feeds bloom).",
      "group": "Sun"
    },
    {
      "name": "uGlowStrength",
      "type": "float",
      "default": 1.0,
      "min": 0.0,
      "max": 3.0,
      "desc": "Horizon glow strength, concentrated toward the sun's azimuth.",
      "group": "Sun"
    },
    {
      "name": "uMoonSize",
      "type": "float",
      "default": 0.035,
      "min": 0.008,
      "max": 0.15,
      "desc": "Moon angular radius.",
      "group": "Moon"
    },
    {
      "name": "uMoonBright",
      "type": "float",
      "default": 1.2,
      "min": 0.0,
      "max": 6.0,
      "desc": "Moon disc brightness (night only).",
      "group": "Moon"
    },
    {
      "name": "uMoonColor",
      "type": "color",
      "default": [
        0.8,
        0.85,
        1.0
      ],
      "desc": "Moon colour (cool).",
      "group": "Moon"
    },
    {
      "name": "uStarBright",
      "type": "float",
      "default": 1.5,
      "min": 0.0,
      "max": 6.0,
      "desc": "Starfield brightness (night only).",
      "group": "Stars"
    },
    {
      "name": "uStarDrift",
      "type": "float",
      "default": 0.01,
      "min": 0.0,
      "max": 0.2,
      "desc": "Star rotation speed about the celestial pole.",
      "group": "Stars"
    },
    {
      "name": "uStarTwinkle",
      "type": "float",
      "default": 0.6,
      "min": 0.0,
      "max": 1.0,
      "desc": "Twinkle depth (0 = steady, 1 = strong scintillation).",
      "group": "Stars"
    }
  ]
}
*/

// FORWARD generator layer — NOT a geometry pass. It writes a single lit colour, does not
// touch the G-buffer, and is never lit by lighting.frag. Place it at the BOTTOM of the layer
// stack: it fills the frame opaquely, then the deferred room/ground/objects composite over it
// and, wherever a geometry ray missed (discarded), this sky shows through. That discard is the
// "sky-shaped hole" the geometry contract deliberately leaves; this layer fills it.
//
// Output is LINEAR HDR to match the pipeline (bloom + tonemap follow), so a bright sun disc
// blooms. If it reads too dark/bright, the composite point vs tonemap is the thing to check.
//
// The sun DIRECTION comes from the engine's shared uSunDir (SunRig, authored on the light pass),
// so the disc drawn here and the beam cast in lighting.frag are one vector and can't drift. The
// whole sky mood — palette, horizon glow, disc colour + brightness — is driven off that vector's
// ELEVATION, so lowering the sun paints a real sunrise/sunset. uSunsetWarmth / uGlowStrength are
// the art knobs; uSunSize / uSunColor / uSunIntensity style the disc.

in vec2 vUv;
out vec4 frag;                     // forward pass: one output, not the MRT pair

uniform vec2  uResolution;
uniform float uTime;
uniform vec3  uCamPos;             // engine-set on every layer; used to rebuild the view ray
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform vec3  uCamForward;
uniform float uCamFov;

uniform vec3  uZenithCol;
uniform vec3  uHorizonCol;
uniform vec3  uGroundCol;
uniform float uHorizonSharp;
uniform float uHaze;
uniform float uSunSize;
uniform vec3  uSunColor;
uniform float uSunIntensity;
uniform float uSunsetWarmth;
uniform float uGlowStrength;
uniform float uMoonSize;
uniform float uMoonBright;
uniform vec3  uMoonColor;
uniform float uMoonPhase;
uniform float uStarBright;
uniform float uStarDrift;
uniform float uStarTwinkle;

// Engine-shared sky environment, pushed to EVERY layer (like uCam* / uLightPos), computed once by
// SunRig from the light pass. Single source of truth — the disc/beam/palette here and in
// lighting.frag read the same values and can never drift. uSunsetWarmth and uMoonPhase are AUTHORED
// on the light layer (their sliders live there); this pass just consumes them as uniforms. uSunDir
// falls back to a baked default if unset so a standalone load is never NaN.
uniform vec3  uSunDir;
uniform vec3  uMoonDir;

// Baked default direction == the old uSunAz=0.35 / uSunEl=0.18 fallback, so a standalone load
// still puts the sun where it used to sit.
const vec3 SUN_FALLBACK = vec3(-0.2503, 0.9048, 0.3445);
const float TAU = 6.28318531;

vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }

vec3 sunDirection(){
    return length(uSunDir) > 0.5 ? normalize(uSunDir) : SUN_FALLBACK;
}

// Atmospheric extinction toward the sun: as it nears the horizon the light path lengthens
// (airmass grows) and blue scatters out first, so the sun reddens. IDENTICAL formula in
// lighting.frag, so the disc and the cast beam redden in lock-step off the shared uSunDir.
vec3 sunExtinction(float sunUp){
    float airmass = 1.0 / max(sunUp + 0.05, 0.05);
    return exp(-vec3(0.24, 0.55, 1.10) * (airmass - 1.0) * 0.35 * uSunsetWarmth);
}

// ---- night sky: a phased moon + procedural stars, faded in on the sun-elevation 'night' factor
// so dusk -> night -> dawn is one continuous sweep of the shared sun. The moon direction is the
// engine's shared uMoonDir (SunRig), so it agrees with the moonlight cast in lighting.frag. ----

float hash31(vec3 p){
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

// Rodrigues rotation about a pole axis — the stars wheel about the celestial pole with time.
vec3 rotAboutPole(vec3 d, vec3 pole, float ang){
    float c = cos(ang), s = sin(ang);
    return d * c + cross(pole, d) * s + pole * dot(pole, d) * (1.0 - c);
}

// One cellular star layer: sparse points with a magnitude distribution (most faint, a few bright)
// so the brightest go HDR and bloom picks them up as sparkles. Each twinkles on its own phase.
float starLayer(vec3 dir, float density){
    vec3 c  = dir * density;
    vec3 id = floor(c);
    vec3 f  = fract(c) - 0.5;
    float h = hash31(id);
    float present = smoothstep(0.980, 1.0, h);
    vec3  off = (vec3(hash31(id + 11.3), hash31(id + 27.7), hash31(id + 41.1)) - 0.5) * 0.7;
    float d = length(f - off);
    float core = smoothstep(0.08, 0.0, d);
    float mag  = 0.25 + pow(hash31(id + 3.7), 4.0) * 4.0;   // long tail -> rare bright stars (HDR)
    // twinkle: two per-star frequencies beat into an irregular scintillation; uStarTwinkle sets depth.
    float tf = 1.5 + 3.0 * hash31(id + 5.1);                // each star flickers at its own rate
    float s1 = 0.5 + 0.5 * sin(uTime * tf + h * 130.0);
    float s2 = 0.5 + 0.5 * sin(uTime * tf * 2.3 + h * 57.0);
    float tw = mix(1.0, s1 * s2, clamp(uStarTwinkle, 0.0, 1.0));
    return present * core * mag * tw;
}

// A soft, broken-up Milky Way band around one great circle.
float vnoise3(vec3 p){
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i + vec3(0,0,0)), n100 = hash31(i + vec3(1,0,0));
    float n010 = hash31(i + vec3(0,1,0)), n110 = hash31(i + vec3(1,1,0));
    float n001 = hash31(i + vec3(0,0,1)), n101 = hash31(i + vec3(1,0,1));
    float n011 = hash31(i + vec3(0,1,1)), n111 = hash31(i + vec3(1,1,1));
    return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
               mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
}
float milkyBand(vec3 dir){
    vec3 bandN = normalize(vec3(0.2, 0.3, 1.0));
    float b = 1.0 - smoothstep(0.0, 0.32, abs(dot(dir, bandN)));
    float n = vnoise3(dir * 8.0) * 0.6 + vnoise3(dir * 20.0) * 0.4;   // smooth clouds, 2 octaves
    return b * n;
}

void main(){
    // Identical primary-ray construction to the geometry passes, so the sky is locked to the
    // shared camera and the horizon sits exactly where the ground's does.
    vec2 uv = vUv * 2.0 - 1.0;
    uv.x *= uResolution.x / uResolution.y;
    float focal = 1.0 / tan(0.5 * uCamFov);
    vec3 rd = normalize(uv.x * uCamRight + uv.y * uCamUp + focal * uCamForward);

    vec3  sd    = sunDirection();
    float up    = rd.y;            // view elevation: -1 down .. +1 up
    float sunUp = sd.y;            // sun elevation: sin(elev), 0 at the horizon

    // How "golden hour" are we? A Gaussian in sun height peaking just above the horizon, plus a
    // night ramp once it drops below. Every colour decision below keys off these two scalars, so
    // one control (uSunEl -> uSunDir) drives the entire mood.
    float golden = clamp(exp(-pow((sunUp - 0.02) / 0.16, 2.0)) * uSunsetWarmth, 0.0, 1.0);
    float night  = smoothstep(0.05, -0.25, sunUp);           // 0 above .. 1 well below horizon

    // Vertical gradient coordinate (0 horizon .. 1 zenith).
    float g = pow(clamp(up, 0.0, 1.0), 1.0 / max(uHorizonSharp, 0.25));

    // DAY palette (user params) — 2-stop horizon -> zenith.
    vec3 dayCol = mix(toLinear(uHorizonCol), toLinear(uZenithCol), g);

    // GOLDEN palette — the classic 3-stop sunset stack: hot orange -> dusty magenta -> deep indigo.
    vec3 gHor = toLinear(vec3(1.00, 0.38, 0.14));
    vec3 gMid = toLinear(vec3(0.83, 0.40, 0.52));
    vec3 gZen = toLinear(vec3(0.16, 0.17, 0.36));
    vec3 goldenCol = g < 0.5 ? mix(gHor, gMid, g * 2.0)
                             : mix(gMid, gZen, (g - 0.5) * 2.0);

    vec3 col = mix(dayCol, goldenCol, golden);

    // NIGHT — sink toward deep blue as the sun goes under.
    col = mix(col, toLinear(vec3(0.015, 0.03, 0.075)) * (0.4 + 0.6 * g), night);

    // Below the horizon: ease toward a dusk-darkened haze fill (keeps the ground/sky seam soft).
    vec3 gndCol = toLinear(uGroundCol) * (1.0 - 0.7 * night);
    col = mix(col, gndCol, smoothstep(0.0, -0.22, up));

    // Directional horizon glow: brightest at eye level AND toward the sun's azimuth. Near-uniform
    // in day, concentrating hard toward the sun (and warming) at golden hour — so *sweeping* uSunAz
    // drags a warm band around the sky instead of just teleporting the disc.
    float horizGlow = exp(-abs(up) * 6.0);
    vec2  rh = rd.xz, sh = sd.xz;
    float rhl = length(rh), shl = length(sh);
    float azAlign  = (rhl > 1e-4 && shl > 1e-4) ? dot(rh / rhl, sh / shl) : 1.0;  // -1 anti .. 1 toward
    float toward   = 0.5 + 0.5 * azAlign;
    float dirStr   = mix(0.35, 1.0, golden);
    float glowBand = horizGlow * mix(1.0 - dirStr, 1.0, pow(toward, 2.0)) * uGlowStrength;
    float hazeAmt  = mix(uHaze, 0.9, golden);
    vec3  glowCol  = mix(toLinear(uHorizonCol) * 1.4, gHor * 1.7, golden);
    col = mix(col, glowCol, clamp(glowBand * hazeAmt, 0.0, 1.0));

    // Belt of Venus: a soft pink band on the ANTI-solar side, just above the horizon, golden-hour
    // only. Cheap, subtle, and sells "the sun is low over there".
    float belt = exp(-pow((up - 0.10) / 0.08, 2.0)) * (1.0 - toward);
    col = mix(col, toLinear(vec3(0.74, 0.56, 0.62)), clamp(golden * belt * 0.35, 0.0, 1.0));

    // ---- night sky: stars + moon, faded in as the sun goes under (moonNight) ----
    float moonNight = smoothstep(0.02, -0.18, sunUp);       // 0 day .. 1 night

    // Stars: wheel about a tilted celestial pole with time; only above the horizon, hidden by any
    // horizon glow and by daylight. Two densities for depth, plus a faint Milky Way band.
    if (moonNight > 0.001 && up > -0.02){
        vec3  pole  = normalize(vec3(0.25, 1.0, 0.05));
        vec3  sdir2 = rotAboutPole(rd, pole, uTime * uStarDrift);
        float st    = starLayer(sdir2, 260.0) + 0.5 * starLayer(sdir2, 520.0);
        float mw    = milkyBand(sdir2) * 0.12;
        float vis   = moonNight * smoothstep(-0.02, 0.14, up) * (1.0 - clamp(glowBand, 0.0, 1.0));
        vec3  scol  = mix(vec3(0.7, 0.8, 1.0), vec3(1.0, 0.9, 0.8), hash31(floor(sdir2 * 260.0) + 7.0));
        col += (st * scol + mw * vec3(0.6, 0.7, 0.9)) * vis * uStarBright;
    }

    // Moon: BILLBOARDED — measured in screen space, not angular space, so it stays a clean round
    // disc at any size or screen position (an angular disc this large would project to an ellipse
    // off-axis, exactly like a circle at the edge of a wide-angle photo). Phase is explicit
    // (uMoonPhase, independent of elevation) with the terminator oriented toward the sun on screen.
    if (moonNight > 0.001 && length(uMoonDir) > 0.5){
        vec3  mFwd = normalize(uMoonDir);
        float mfront = dot(mFwd, uCamForward);
        float angM = acos(clamp(dot(rd, mFwd), -1.0, 1.0));
        float mglow = exp(-angM * 10.0) * 0.22;
        vec3  mcol = toLinear(uMoonColor);
        vec3  add  = mcol * mglow;                    // soft halo always (round enough)

        if (moonNight > 0.001 && mfront > 0.05){
            // project the moon centre (and the sun) into the same scaled-UV space the rays use;
            // that space is isotropic on screen, so a round disc here is round on screen.
            vec2 muv = vec2(dot(mFwd, uCamRight), dot(mFwd, uCamUp)) / mfront * focal;
            vec2 duv = uv - muv;
            float rad = max(uMoonSize, 1e-3) * focal;
            vec2 q = duv / rad;
            float r2 = dot(q, q);

            // sun direction on screen -> terminator axis (fallback if the sun is behind the camera)
            float sfront = dot(sd, uCamForward);
            vec2  suv = sfront > 0.05 ? vec2(dot(sd, uCamRight), dot(sd, uCamUp)) / sfront * focal
                                      : muv + vec2(1.0, 0.0);
            vec2  xax = normalize(suv - muv + vec2(1e-6, 0.0));   // toward sun on screen
            vec2  yax = vec2(-xax.y, xax.x);

            vec3 surf = mcol * 0.06;                  // earthshine on the dark limb
            if (r2 < 1.0){
                float w  = sqrt(max(1.0 - r2, 0.0));
                float lx = dot(q, xax);               // toward sun
                float ly = dot(q, yax);
                float alpha = (0.5 - clamp(uMoonPhase, 0.0, 1.0)) * TAU;
                vec3  Lloc  = vec3(sin(alpha), 0.0, cos(alpha));   // (sun-axis, up, toward viewer)
                vec3  Nloc  = vec3(lx, ly, w);
                float lit   = smoothstep(-0.06, 0.12, dot(Nloc, Lloc));
                surf = mcol * (0.06 + lit) * mix(1.0, 0.75, r2);
            }
            float mask = 1.0 - smoothstep(0.94, 1.02, sqrt(r2));
            add = surf * mask + mcol * mglow;
        }
        col += add * uMoonBright * moonNight;
    }

    // Sun disc: reddens (extinction) AND dims as it nears the horizon. The dimming is deliberate and
    // AgX-aware — a very bright disc desaturates to white regardless of hue, so a low sun must be dim
    // to read red. It now sets cleanly AT the horizon: gone by the time it dips below, so it can't
    // bleed through the (now fog-transparent) far ground.
    vec3  sunTint = toLinear(uSunColor) * sunExtinction(sunUp);
    float discDim = mix(0.25, 1.0, smoothstep(0.0, 0.22, sunUp)) * smoothstep(-0.005, 0.035, sunUp);
    float ang  = acos(clamp(dot(rd, sd), -1.0, 1.0));
    float disc = 1.0 - smoothstep(uSunSize, uSunSize * 1.6, ang);
    float halo = exp(-ang * 6.0) * 0.5;
    col += sunTint * uSunIntensity * discDim * (disc + halo);

    frag = vec4(col, 1.0);                              // opaque background
}
