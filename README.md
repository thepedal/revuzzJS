# ReVuzzJS

three.js visuals in the browser, driven live by ReBuzz over OSC. It receives the schema-v2
stream from [Pedal OSC](https://github.com/thepedal/pedal-osc) (audio taps) and
[Pedal OSC Data](https://github.com/thepedal/pedal-osc-data) (transport and machine parameters).

There are four scenes. Press `N` (or pick from the dropdown in the panel) to switch.

- **shader**: a port of `pedal-osc/receiver/shader.py`, with the same six routable targets, the same
  auto-routing and the same keys, and a routing panel in the page instead of console output.
- **ring tunnel**: a flight through a winding tunnel of hexagonal rings. Bar phase moves the camera
  one ring per beat, onsets flash, and the low, mid and high bands light the rings.
- **spectrum terrain**: a wireframe landscape built from the eight bands. Each new row is a snapshot of
  the spectrum, mirrored so the lows rise in the middle and the highs along the edges, and the rows
  scroll toward you four per beat. `rms` shakes the camera.
- **particle field**: 26,000 soft points in a slowly turning spiral. An LFO parameter winds and
  unwinds the arms, onsets send shockwaves out through the field, the bar phase sweeps a ring of
  light from the centre to the rim, and the low, mid and high bands lift the inner disc, the middle
  and the rim.

![Routing panel over the shader](docs/screenshot.png)
![Ring tunnel](docs/tunnel.png)
![Spectrum terrain](docs/terrain.png)
![Particle field](docs/particles.png)

```
ReBuzz machines --OSC/UDP :9000--> bridge.js --WebSocket /osc--> browser (three.js)
                                      └── also serves the page on :8080
```

## Run

Requires Node 18 or newer.

```bash
npm install
npm start                 # OSC in on udp 0.0.0.0:9000, page on http://localhost:8080/
```

Open http://localhost:8080/ and press play in ReBuzz. Addresses appear in the panel as they arrive.

Without ReBuzz, run `npm run fake` in a second terminal. It sends the same bundles as both machines:
a tap named `master` at 128 bpm, plus `filter/cutoff` and `filter/resonance` params. `--bands 6`
sends only the first six bands, like a tap with **Bands** set to 6.

Options: `node bridge.js --osc-port 9001 --http-port 8081 --osc-host 0.0.0.0`. To change the OSC
port, set **Port +** on both machines to match (9000 + offset). The bridge holds UDP 9000, so stop
`shader.py` or `oscdump.py` first, or give one of them another port.

On another machine on the LAN: set **Dst IP 1-4** on both machines to the bridge machine's address,
then open `http://<bridge-ip>:8080/` from any browser.

To let people watch from elsewhere, OBS can stream the page and the ReBuzz audio to a MediaMTX
server you run yourself: see [deploy/mediamtx](deploy/mediamtx/README.md).

## Targets

Each scene has its own targets and its own saved routing. Every source can drive any target, so an
exported machine parameter can move the tunnel camera or light the rings as easily as a tap can.
An auto-routed target moves up to a better default when one appears later (a tap's `onset`
replaces `song/beat` on FLASH, for example). A target you chose by hand stays put.

### shader

| Target | Effect | Default source |
|---|---|---|
| BRIGHT | background brightness | first tap `rms` (gain ×3.5) |
| SIZE | centre disc radius | first tap `rms` (gain ×3.5) |
| HUE | colour | first exported param |
| RING | expanding ring radius | `song/bar` |
| WARP | radial ripple | second exported param |
| FLASH | disc pulse | tap `onset`, else `song/beat` |

### ring tunnel

| Target | Effect | Default source |
|---|---|---|
| TRAVEL | camera position (one ring per beat) | `song/bar` (not smoothed; drifts slowly when unrouted) |
| FLASH | white flash on rings and background | tap `onset`, else `song/beat` |
| PULSE | ring radius swell | first tap `rms` (gain ×3.5) |
| HUE | shifts the palette | first exported param |
| SPIN | ring rotation speed | second exported param |
| LOW | warm rings | tap `band1`, else `band0` (gain ×1.5) |
| MID | middle rings | tap `band3`, `band4` or `band2` (gain ×1.5) |
| HIGH | cool rings | tap `band6`, `band7` or `band5` (gain ×1.5) |

The rings run low to high in groups of eight, so each ring's brightness blends the LOW, MID and HIGH
values for its place in the group. Every downbeat ring is a little brighter.

### spectrum terrain

| Target | Effect | Default source |
|---|---|---|
| TRAVEL | scroll position (four rows per beat) | `song/bar` (not smoothed; scrolls at a steady pace when unrouted) |
| SHAKE | camera shake (grows with the square of the value) | first tap `rms` (gain ×3.5) |
| FLASH | brightens the wireframe and the sun | tap `onset`, else `song/beat` |
| HUE | shifts the palette | first exported param |
| B0–B7 | height of each band's strip, B0 in the centre out to B7 at the edges | tap `band0`–`band7` (gain ×4) |

Heights are blended between neighbouring bands across the width. Only routed bands are used, and
they are stretched across the full width, so a tap with **Bands** below 8 (or a band you clear)
leaves no flat strip at the edges. Any source works on a band, so a param can raise a ridge too. The scene has twelve targets: keys `1`–`9` select the first nine, and you click a
target's name for B5–B7.

### particle field

| Target | Effect | Default source |
|---|---|---|
| SWIRL | winds and unwinds the spiral arms and speeds up the spin | first exported param (an LFO such as `pedalfm/lfo_mod` works best) |
| BURST | a shockwave out through the field each time the value jumps | tap `onset` |
| LEVEL | overall glow and point size, and pulls the camera in a little | first tap `rms` (gain ×3.5) |
| BEAT | a pulse of point size at the start of each beat | `song/beat` (not smoothed) |
| BAR | a ring of light sweeping from the centre to the rim once per bar | `song/bar` (not smoothed) |
| HUE | shifts the palette | second exported param (drifts slowly when unrouted) |
| LOW | lifts and lights the inner disc | tap `band1`, else `band0` (gain ×4) |
| MID | lifts and lights the middle of the disc | tap `band3`, `band4` or `band2` (gain ×4) |
| HIGH | lifts and lights the rim and the outer halo | tap `band6`, `band7` or `band5` (gain ×4) |

BURST fires when the value rises past 0.45 and re-arms once it falls below 0.25, so any source that
jumps works, not only an onset. Up to six shockwaves overlap. With a single exported param, SWIRL
takes it and HUE drifts on its own. The points are large and soft, with no fine sparkle, so the
picture holds up in a compressed 1080p stream.

Pick any source per target from its dropdown. Scroll on the gain value to adjust it. Routing,
gains and smoothing are saved in the browser (localStorage). A saved source that isn't on the
wire yet shows as "(waiting)" and lights up when it arrives. **auto-route** forgets the saved routing.

## Presets

A preset is a named snapshot of every scene's routing (sources, gains, smoothing) plus the scene
that was showing, so one pick brings back a song's whole setup.

- **save**: type a name (the song's, say) and press **save** or Enter. Saving under the selected
  preset's name updates it; reusing another preset's name asks before replacing it.
- **recall**: pick one from the dropdown, or press `P` / `Shift+P` to step through them. Parameter
  addresses change from song to song, so a source the preset routes but that isn't on the wire shows
  as "(waiting)" and lights up when it arrives. Targets the preset left on auto-routing are auto-routed
  again against what's arriving now.
- **delete**: removes the selected preset (it asks first).
- **export** downloads the selected preset as `<name>.revuzz.json` (with nothing selected, the routing
  on screen now). **export all** puts every preset in one file. **import…** reads one or more of either
  kind; a preset with the same name as a saved one replaces it, and importing a single preset also
  recalls it.

Presets live in the browser's localStorage, so a cleared browser or another machine starts empty.
Export them and keep the files next to the songs.

| Key | Action |
|---|---|
| `N` / `Shift+N` | next / previous scene (also `#shader`, `#tunnel`, `#terrain` or `#particles` in the URL) |
| `P` / `Shift+P` | next / previous preset |
| `1`–`9` | select target (as many as the scene has; click the name for targets past 9) |
| `[` `]` | cycle that target's source |
| `+` `-` | that target's gain |
| `0` | clear target |
| `S` | smoothing on/off |
| `L` | show sources with live values |
| `H` | hide panel |
| `F` | fullscreen |

A red line along the bottom means no OSC has arrived for more than a second. The beat ticks across
the top are dimmed when no `/rebuzz/song` data is arriving.

## Files

- `bridge.js`: UDP to WebSocket forwarder and static file server. It forwards raw OSC packets unchanged.
- `public/osc.js`: OSC decoder (bundles, `f i d h s T F N I`).
- `public/routing.js`: latched values and source-to-target routing, without DOM code.
- `public/presets.js`: preset capture, recall, validation, file import and export, without DOM code.
- `public/main.js`: renderer, scene switching, panel and keys.
- `public/scenes/*.js`: one file per scene, exporting its routing spec (`routes`) and `create(renderer)`.
  To add a scene, copy one, then list it in `SCENES` at the top of `main.js`.
- `tools/fake-rebuzz.js`: test sender.
- `npm test`: decoder, routing and preset tests.
- `deploy/mediamtx/`: config and setup script for streaming to remote viewers through MediaMTX.
