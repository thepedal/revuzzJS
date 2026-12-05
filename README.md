# ReVuzzJS

three.js visuals in the browser, driven live by ReBuzz over OSC. It receives the schema-v2
stream from [Pedal OSC](https://github.com/thepedal/pedal-osc) (audio taps) and
[Pedal OSC Data](https://github.com/thepedal/pedal-osc-data) (transport and machine parameters).

There are five scenes. Press `N` (or pick from the dropdown in the panel) to switch.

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
- **ReVuzz project**: a project from ReVuzz, the native OSC-to-GLSL
  visualiser, drawn in the browser with ReVuzz's own `.frag` shaders, unchanged. See
  [ReVuzz projects](#revuzz-projects).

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

## Sound and picture in step, without video (experimental)

Instead of video, a viewer can be sent the OSC data and the sound, and draw the picture in their own
browser at their own resolution. Both travel on one clock, and the viewer plays them about a second
late so the picture moves with the sound whatever the network did in between. About 12 KB/s of
sound (Opus, 96 kb/s) on top of the data.

1. In the desktop app, under **Bridge**, press **Sound sender…**. Pick where the sound comes from and
   press **Start**. (With `npm start`, open the `Sound:` address it prints in Chrome or Edge.)
   - **this computer's sound**: what the speakers play, on Windows. If ReBuzz plays through an ASIO
     driver its sound is not part of that; pick an input instead.
   - **input: …**: a virtual cable, an interface's loopback input, or a microphone.
   - **test beeps**: a beep every half second, in time with `npm run fake -- --bpm 120 --align`.
     With both running, the picture should pulse exactly on each beep.
2. A viewer opens `http://<bridge-ip>:8080/watch` and clicks once (browsers only make sound after a
   click). The line at the bottom left says whether sound and picture are in step and how far behind.
3. If the picture moves before the sound, raise **Picture later by (ms)** in the sender; if after,
   lower it. It is how much later than its OSC values the same moment's sound is captured on your
   machine, so it is set once.

`/watch?delay=2` holds everything back two seconds instead of one, for a worse connection;
`?hud=0` hides the status line; `?panel=1` shows the panel.

How it works: the sender page counts the samples it captures, and that count is the clock ("media
time"). It tells the bridge when the count started, the bridge stamps each OSC datagram with its
place on that clock as it arrives, and the viewer applies each datagram when its own sound playback
reaches that time (`public/sync.js` has the format). Changes of scene, routing and project are not
delayed yet, so they reach a viewer about a second before the sound they were made to.

Over the internet: [deploy/watch](deploy/watch/README.md) puts `/watch` behind https on a server
you run, over a WireGuard link from this computer; the server hands the one stream on to every
viewer, so the size of the audience does not touch this computer's upload. Layers
that simulate (flock, fluid) run on their own in each browser, so two viewers see similar motion,
not the same.

## Desktop app

The same thing as one Windows program, with no terminal: its own window with panels, a Start/Stop
button for the bridge, and a separate clean output window for OBS or a second monitor.

![The desktop app's control window](docs/app.png)

```bash
npm install
npm run app
```

The first `npm run app` fetches Electron (about 100 MB, once), so it takes a minute. Tested with
Node 22 and Node 26.

On Windows you do not need Node at all: download the installer (`ReVuzzJS-Setup`) or the portable
`.exe` from the [latest release](https://github.com/thepedal/revuzzJS/releases/latest). The build is
not code-signed, so Windows SmartScreen asks before the first run ("More info", then "Run anyway").

To build both yourself, run `npm run dist` (on Windows), which writes them into `dist/`. Every pull
request and every push to `main` also builds both on GitHub: open the run under **Actions > Windows
app** and download **ReVuzzJS-windows** from its Artifacts. A push to `main` that changes the version
in `package.json` publishes them as a new release.

- **Getting started**: the four things a moving picture needs, each ticked once it is in place: the
  bridge listening, OSC arriving, a project open, the output window open. A step that is missing
  says what to do about it, with the port ReBuzz should send to, or whether OSC came earlier and
  has stopped. **Play test signal** sends the bridge what ReBuzz would (a 128 bpm beat, one tap
  named `master`, the transport and two params, the same as `npm run fake`), so the app can be
  tried, and a project routed, with no ReBuzz running. Stop it before ReBuzz plays. **hide** puts
  the pane away; **View > Getting Started** brings it back.
- **Project** and the **File** menu: open and save ReVuzz projects as files on disk. See
  [Project files](#project-files).
- **Bridge**: Start/Stop, the OSC and page ports, packets per second, who is sending, and the page's
  addresses for a browser on this computer or another one on the network. The bridge starts with the
  app unless you untick that. Windows Firewall asks once, because the bridge listens on the network.
  A browser opened on one of those addresses follows the control window: it shows the same scene,
  routing and project, and changes with them. The app sends it the open project with its shaders
  and images (only the files that project uses), and it plays videos and loads fonts from the app.
  That replaces whatever project that browser had imported on this address. Add `?follow=0` to the
  address for a page of its own, as under `npm start`. A project dropped on the control window
  rather than opened with File > Open is followed too, without its images.
- **Server link**: for viewers over the internet through a server you run
  ([deploy/watch](deploy/watch/README.md)). Paste the block the server's `wireguard.sh` printed and
  press **Install**: Windows asks once for administrator rights, and the app adds the WireGuard
  tunnel and the one firewall rule that lets the server, and nothing else, reach the page port. It
  needs [WireGuard for Windows](https://www.wireguard.com/install/) installed, and nothing done in
  WireGuard's own window. The link then stays on by itself, across restarts; the pane shows whether
  it is up and how many are watching through the server. **Remove** takes both away again. A link
  made by hand shows here too.
- **Output window**: only the picture, titled `ReVuzzJS Output` for an OBS Window Capture. Pick the
  monitor, the window size, fullscreen (`F11`, `Esc` leaves), and how much detail a ReVuzz project is
  drawn with: **Project detail** for the whole picture, **Geometry detail** for a 3D project's
  geometry layers alone, **Frame rate** for a limit of 60 or 30, and **lower the detail to hold the
  frame rate** to have the app pick the detail itself (see [ReVuzz projects](#revuzz-projects)).
  **Preview** is for this window's own preview: light (540p, 30 frames a second, the default) leaves
  more of the graphics card to the output window, and while the output window is open it drops to
  360p and 15 frames a second (the readout says "making room"), because one card draws both
  pictures. The output window follows the scene, routing, presets and project chosen in the control window, and
  keeps drawing while it is covered.
  The output window runs as **a process of its own** (a second copy of the program showing only the
  picture). Inside one process, every window's frames are handed to the display by one thread that
  waits for the display each time, so each frame the control window showed cost the output window
  one or two of its own: 52 frames a second in place of 60 on the laptop this was measured on,
  whatever the picture cost. The two windows then share nothing but the bridge, which passes the
  project, scene and routing to the output window as it does to any browser, and the readout and a
  slider as it moves between pages on this computer. A project dropped onto the panel (and not
  opened with File > Open) reaches the output window without its images. Untick **in a process of
  its own** to have the window inside the app as before; the app also falls back to that by itself
  if the second copy will not start.
- **Project and scene**, **Layers and parameters**, **Presets**, **Sources**: the page's panel, laid
  out as panes around a preview. Everything works as in the browser, including dropping a `.revuzz`
  project and its files on the window. For a ReVuzz project the layer list shows the picture after
  any one layer, in the preview only. Untick **preview** to leave the whole GPU to the output window.
  Under the song line is the readout: frames per second, the time between frames and how many were
  missed in the last two seconds, for the preview and for the output window, with the graphics
  card's time for one frame and the size it is drawn at. It turns amber when frames are being
  missed or the card needs most of a frame's time. For a ReVuzz project each layer in the layer
  list shows its own share of that time (the output window's while it is open), so the layer to
  lighten, or the **Project detail** to pick, can be read off. A light's time includes its shadow
  maps. Press `I` in the output window to see the same list over the picture; it is off again the
  next time the window opens. The card's times need a browser with GPU timer queries, which the
  app has; without them the readout shows the frame rate only.
- **Diagnostics**: the bridge log, the page's console, and the graphics backend (Direct3D 11, OpenGL
  or Vulkan, applied after a restart) for a machine where a heavy project stalls the GPU.

### Project files

| | | |
|---|---|---|
| **Open Project…** | `Ctrl+O` | Pick a `.revuzz` file. Its shaders, images and videos are read from disk with it, so there is nothing to add by hand. |
| **Open Recent** | | The last ten projects. |
| **Reload Project from Disk** | `F5` | Read the project and its files again after saving it in ReVuzz. The routing on screen stays. |
| **Save** | `Ctrl+S` | Write the routing and the values set by hand under **Layers and parameters** to `<project>.revuzz.revuzzjs.json`, beside the project. |
| **Save As…** | `Ctrl+Shift+S` | Copy the project under another name, with this routing. |
| **Close Project** | | Back to the demo. |
| **Shader and Media Folders** | | Extra folders to look in, such as ReVuzz's own `shaders` folder. |

A shader, image or video is looked for where the project says it is, then under the project's folder (by file
name, a few folders deep), then under the folders listed in **Shader and Media Folders**. The log under
Diagnostics names anything that wasn't found, and **add files…** in the panel still works for those.

ReVuzzJS plays a project; it doesn't edit one. What can be changed here is the routing: a source and a
gain on any of the project's params, and the smoothing switch. So **Save never writes to the `.revuzz`
file.** It writes only the `.revuzzjs.json` file beside it, which ReVuzz ignores, and the routing comes
back when the project is opened again. **Save As** copies the `.revuzz` byte for byte, with ReVuzz's
`.nodes.json` layout file and, into another folder, the project's own shaders, images and videos. Either way
the parts of a project this port doesn't play yet (some simulate layers) stay exactly as ReVuzz wrote them. Routing saved for a param that
isn't on screen today, because its shader is missing, is kept too.

A `*` beside the name means the routing has changes that aren't saved. Opening or closing a project
asks first. Quitting doesn't ask: the app remembers the project and its routing as they were.

A project can also be given to the program: `npm run app -- C:\songs\sprawl.revuzz`, or drop the file
on `ReVuzzJS.exe`. The panel's **import…** and dropping files on the window work as before; a project
that came in that way has no file behind it until **Save As…**.

**Big environment maps.** An HDRI from [Poly Haven](https://polyhaven.com/hdris) at 8K or 16K is
hundreds of megabytes, which every browser following the app (the page on port 8080, or `/watch`
through your server) has to download before it shows anything. So the app sends browsers a copy of
any `.hdr` or `.exr` no wider than **HDRIs for viewers** in the Bridge pane: 2K unless you pick 4K, 1K
or "as the file is". A 16K map of 400 MB goes out as about 8 MB at 2K, or 2 MB at 1K. The copy is made when the
project opens (a few seconds for a 16K map, with a line in the log), kept in
`%APPDATA%\revuzzjs\hdri-cache` for next time, and made again if the file changes; the file itself
is never touched. Pixels are averaged in linear light, so the lighting a scene gets from the map is
the same; only a sky drawn straight from the map is softer. The app's own windows keep showing the
file as it is, unless **in this app's windows too** is ticked, which is worth it on a graphics card
with no room for a 16K texture. Images added by hand in a browser's panel are not changed.

`npm start` and a plain browser still work as before, and can run instead of the app (not at the same
time on the same ports). Presets and imported projects are kept per program and per page port: the
app does not see the ones saved in Brave, so export them there and import them here. Settings are in
`%APPDATA%\revuzzjs\config.json`.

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

Pick any source per target from its source button: see [Picking a source](#picking-a-source). Scroll on the gain value to adjust it. Routing,
gains and smoothing are saved in the browser (localStorage). A saved source that isn't on the
wire yet shows as "(waiting)" and lights up when it arrives. **auto-route** forgets the saved routing.

### ReVuzz project

Shows the demo project until you load your own. To load one, press **import…** in the presets box and
pick the project's `.revuzz` file, or drop the file on the page. The page switches to this scene and
reloads with the project, which stays loaded until you import another or press **demo**.

A line under the transport says how many layers are drawn, and **why?** lists the ones left out. If the
project uses shaders that aren't ReVuzz built-ins, the line below names them. Press **add folder…** and
pick the folder that holds them (the project's `shaders/` folder, or your shader library): only the
shaders this project uses are kept. **add shaders…** picks individual `.frag` files instead, and dropping
`.frag` files on the page works too. A shader is matched by its file name, so a project that refers to
`pedal_pack_01/aux_producers/x.frag` takes any `x.frag` you add. The project and its shaders are kept in
this browser only. `sprawl.revuzz.nodes.json` is ReVuzz's node-layout file, not the project: pick
`sprawl.revuzz`.

`?revuzz=<file>.revuzz` loads a project from `public/revuzz/projects/` instead, for example
`http://localhost:8080/?revuzz=mine.revuzz#revuzz`. See [ReVuzz projects](#revuzz-projects).

The project's own mappings drive its params, with ReVuzz's rules, so nothing is auto-routed here. Every
float param of every layer is still a target, named `<layer>.<Param>`, and its bar shows where the
project has put it. A target the project maps reads "project mapping" on its source button. Pick a source
there to override the project for that param: it then sweeps the param's declared min..max as the routed
value goes 0..1. Clear it (`0` or ×) to hand the param back to the project.

A param nothing drives (no mapping or automation in the project, and no source picked) has a taller
bar: drag it, or scroll over it, to set the param by hand. It turns blue, the last column shows the
param's value, and it stays there until you pick a source or clear it with ×. These values are saved
with the routing: in presets, and by **Save** in the desktop app. In the other scenes a target with
no source can be set the same way.

The params are listed under a heading for each layer, with the layer's kind and, while the readout
is on, the graphics card's time for it. The arrow folds a layer's rows away, and the box above the
table narrows them to what is typed in it (a layer's name, a param's, or both). Each layer that draws
has two targets of its own besides its params:

- **on**, the tick in its heading. Untick it to switch the layer off, here and in the output window.
  × beside it hands the switch back to the project. It is greyed where the project's own mapping or
  automation switches the layer.
- **opacity**, the first row of a layer that is blended into the picture (not geometry, a camera or
  an aux producer). Set it by hand, or give it a source like any param.

Both are saved with the routing.

#### Picking a source

A target's source button opens a list of every source under a search box. Sources are grouped by
where they come from (each tap, each machine's params, the song) and show their values as they move.
Type to narrow the list: every word has to be in the source's name or its group, so `kick rms` or
`3o3 cut` is enough. Arrow keys and Enter pick, as does a click; Esc leaves. Sources that arrive
while the list is open are added to it.

**learn** listens instead: turn a knob or drag a slider in ReBuzz, and the param that moved becomes
the target's source. Taps and the song position are never learned, and a param that a pattern is
already moving is left out. Esc stops listening; it gives up by itself after 20 seconds.

The demo stacks plasma, a disc, zoom trails, an RGB split, a vignette and the AgX tonemap. Its mappings:

| Param | Driven by |
|---|---|
| disc `uLevel`, trails `uLevel` | the first tap `rms` to arrive (auto-discover), with a short release |
| rgb `uAmount` | `song/beat`, inverted and raised to a power, so it kicks on each beat and decays |
| trails `uRotate` | `lfo/sine`, swinging both ways |
| plasma `uSpeed`, plasma `uColorB` hue | a mixer on `lfo/triangle`; the hue send is half a cycle out of phase |

## ReVuzz projects

ReVuzzJS can run ReVuzz shaders and read its `.revuzz` scene files.
The shaders in `public/revuzz/shaders/` are copied unchanged from ReVuzz's `shaders/` folder: GLSL 4.60
with a JSON `@revuzz` header. `public/revuzz/glsl.js` swaps the `#version` line for WebGL2's
`#version 300 es` and a default precision, and that's the whole port. The 35 generators and effects
(including feedback) compile as they are.

`public/revuzz/stack.js` ports ReVuzz's layer stack: each layer draws into a
half-float target (its own history if it uses feedback), then ReVuzz's `composite.frag` blends it over
the accumulator with the layer's blend mode and opacity, and `present.frag` puts the result on screen.
Shaders work in linear HDR, so end a stack with `tonemap_agx.frag` or `tonemap_aces.frag`, as in ReVuzz.
Every layer gets `uTime`, `uBeat` and `uBar` (from `/rebuzz/song/`), `uResolution`, `uPrevious` and
`uFeedback`. An aux producer (`"aux": true` in its header) draws into its own buffer instead of the
picture, and the next effect that declares `uAux` reads it, paired in order as in ReVuzz.

`public/revuzz/mapping.js` ports ReVuzz's mapping rules, so a project's `Mappings` and `Mixers` play
back as authored:

- the transform, in ReVuzz's order: gain and offset, curve (linear, exponential, logarithmic), attack and
  release smoothing, clamp, invert, and the gate with hysteresis
- the per-mapping phase offset, for the LFOs and the `song/beat` and `song/bar` ramps
- the maths chain: Invert, Rectify, Power, Steps, Wrap, Fold, Sine, Smooth, Threshold, and the
  second-source ops (× + − min max)
- mixers (one input, many sends), auto-discover (first tap `rms`), and the ×3.5 default gain for tap
  `rms` and `peak`
- the built-in sources `lfo/sine`, `lfo/triangle`, `lfo/saw`, `lfo/square` and `lfo/random`, at ReVuzz's
  default rates (ReVuzz doesn't save LFO rates in the project)
- targets: a float param (clamped to its declared min..max), a layer's On/Off (`@enabled`), and one HSV
  component of a colour param (`uTint@h`, `@s`, `@v`)

Each frame every param goes back to its base, then mappings run in project order, so the last mapping on
a param wins, as in ReVuzz.

A project's keyframe **automation tracks** play too (`public/revuzz/automation.js`): each is sampled at
the song position in beats, with Hold, Linear or Smooth between keys, either as a timeline that holds at
its ends or as a loop every N beats that blends across the seam. Tracks run after the mappings, so a
keyframed param wins over a mapping on it; a source set in the panel still wins over both. The song
position is the running beat count ReVuzz's song clock builds from `/rebuzz/song/beat`: it runs while
ReBuzz plays, stops when it stops, and goes back to 0 when the song is started from the top.

3D layers follow ReVuzz's deferred pipeline: a `camera` layer places the shared eye, `geometry` layers
raymarch into a G-buffer (albedo, normal and hit distance, material, depth), and a `light` layer
(`lighting.frag`) shades it. Image slots (`"textures"` or `"video"` in a header, such as the environment
map of `sky_ibl.frag` and `lighting.frag`, or the face texture of `shapes3d.frag`) take `.hdr`, `.exr`,
`.png`, `.jpg`, `.bmp`, `.tga`, `.gif` and `.webp` files: the panel names the files a project needs, and
"add files…" or dropping them on the panel adds them. They are kept in the browser (IndexedDB), not
uploaded anywhere.

The same slots take a video, as in ReVuzz: any other file is played as one, looping at its own rate
with no sound. ReVuzz decodes video with ffmpeg; here the browser does, so it plays H.264 `.mp4` and
`.mov`, `.webm` (VP8, VP9, AV1) and whatever else Chromium can, and it can't play ProRes, DNxHD or most
`.avi` files. The panel says so when a file won't play; converting it to H.264 fixes it
(`ffmpeg -i clip.mov -c:v libx264 -pix_fmt yuv420p -an clip.mp4`, then pick that in ReVuzz). The
desktop app plays a video straight from disk; in a browser it is copied into the page's storage like
an image. An animated `.gif` or `.webp` plays too.

**Text inputs** work as in ReVuzz: a `"type": "text"` param (the `uText` of `text3d.frag`) holds typed
words, which are baked into a distance-field texture for the shader, in the font the layer's font
param picks. The words and the font pick come from the project's `TextValues`. The font file is looked
for as ReVuzz does: by name, else the first `.ttf` in a `fonts` folder, in the project's folder and
then in each folder under **Shader and Media Folders** (so add ReVuzz's `shaders` folder there if your
fonts live in its `fonts`). In a browser, add the `.ttf` with "add files…". With no font to be found
the words are drawn in the system's sans-serif, and the panel says so; ReVuzz draws nothing then.
ReVuzz rasterises glyphs with stb_truetype and this port with the browser's canvas, on the same
layout, so letter edges can differ by a fraction of a pixel.

**Shadow maps** follow ReVuzz 2.14: with **Shadow map** on the light layer set to Baked or Live, the
geometry layers are drawn again from the key light (six faces of a cube) and, with the sun on, from the
sun or moon, and `lighting.frag` reads those maps, so things off screen and behind the camera cast
shadows too. Baked draws the maps again when the light, the sun, the camera's look-at point or the set
of geometry layers changes; Live draws them every frame (two cube faces a frame while the light is
still). ReVuzz's Rebake button has no counterpart: after moving an object under Baked, press F5.

**Projector layers** (`projector.frag`) work as in ReVuzz 2.14: a projector throws its image, video,
aux buffer or the previous frame onto the geometry below it from its own eye. Albedo, Emission and
Plate modes blend into the G-buffer by the layer's blend mode and opacity; Light mode adds a spot or
gobo light into the master light's picture. Occlusion (Baked or Live) draws the projector's own depth
map so nearer surfaces block the throw. The previous-frame source is taken just below the first
tonemap or bloom layer, as in ReVuzz. ReVuzz's Snapshot, Grab view and Rebake are editing tools and
have no counterpart here; a Snapshot saved by ReVuzz is an image file and plays like any other.
Writing a projection needs the `OES_draw_buffers_indexed` WebGL extension, which desktop Chromium has;
"why?" in the panel says so if a browser lacks it.

**Simulate layers** run ReVuzz's agent simulations. ReVuzz keeps the agents in a storage buffer and
steps them with the compute shader the layer's header names; WebGL has no compute shaders, so
`public/revuzz/sim.js` keeps the agents in float textures and rewrites the compute rule into a fragment
shader that draws each agent's next state. The rule's own code runs as written (your `.comp` file is
read from disk beside its `.frag`, or added with "add files…"); only the buffer access is swapped. All
six of ReVuzz's substrates are ported: the trail field (`physarum.frag`), `"sim": "particles"`
(`particles.frag`), `"sim": "pointcloud"` (`pointcloud3d.frag`, `scenesense.frag`),
`"sim": "scenecollide"` (`scenecollide.frag`), `"sim": "flock"` (`flock.frag`, `flock_scene.frag`) and
`"sim": "fluid"` (`fluid.frag`). All but the first two keep their points in the world, draw them
through the scene camera, and let the rule read the geometry layers below it. Flock and fluid rules
find their neighbours in a grid of bins; ReVuzz fills it on the GPU, and here the agents' positions are
read back and binned in JavaScript each frame, which costs a GPU round trip. A rule sees the other agents as they were before the step, and agents are seeded
at random as in ReVuzz, so a run never matches ReVuzz agent for agent, only in behaviour.

A simulate layer whose header names an `"sdf"` file (`scenecollide_sdf.frag`, `flock_sdf.frag` with
`scene_map.comp`) also gets ReVuzz's 3D distance volume: the file's `map(p)` is drawn into a 128 cubed
texture that the rule samples as `uSceneSDF`. It is redrawn only when a param it reads changes, or every
frame if it reads `uTime`.

Starting a project:

- Shaders are compiled before the first frame, one at a time, with progress in the panel. Large
  raymarchers can take several seconds each on Windows.
- The picture is drawn at 1280×720's worth of pixels and scaled to the window. `?res=1080` (a height)
  or `?res=full` changes that, e.g. `http://localhost:8080/?res=1080#revuzz`.
- `?auto=1` holds the frame rate: while frames would come late the project is drawn with fewer
  pixels (down to about a third of each side), and with more again when there is room. It goes by
  the graphics card's own times where the browser gives them, and by late frames where it doesn't.
  The readout (`I`) shows the size in use. A layer with feedback starts its trails afresh when the
  size changes.
- `?geo=50` (or 75) draws the geometry layers at that percentage of the picture's size. In a 3D
  project the raymarched geometry is usually most of a frame; lights, text and effects keep the
  full detail, and the edges of shapes get coarser.
- `?fps=30` draws at most that many frames a second, in any scene.
- If a project doesn't finish starting (the tab froze or was killed), it's put on hold on the next
  visit, with a "try again" button, so the other scenes stay reachable.
- A second after the first frames the renderer measures every layer's output. "why?" lists the result:
  which layers draw something, which are black or contain NaNs, GL errors, shaders that failed to
  compile, and missing browser features. The "show" menu next to it puts the picture after any one
  layer, or a G-buffer target, on screen.

To use your own project, import it from the panel (see [the scene](#revuzz-project)). To ship one with
the page instead, copy the `.revuzz` file into `public/revuzz/projects/` and any shader it uses that isn't
already there into `public/revuzz/shaders/`.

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
| `N` / `Shift+N` | next / previous scene (also `#shader`, `#tunnel`, `#terrain`, `#particles` or `#revuzz` in the URL) |
| `P` / `Shift+P` | next / previous preset |
| `1`–`9` | select target (as many as the scene has; click the name for targets past 9) |
| `[` `]` | cycle that target's source |
| `+` `-` | that target's gain |
| `0` | clear target |
| `S` | smoothing on/off |
| `L` | show sources with live values |
| `H` | hide panel |
| `F` | fullscreen |
| `I` | frame times: frames per second, frames missed, and the graphics card's time per frame |

A red line along the bottom means no OSC has arrived for more than a second. The beat ticks across
the top are dimmed when no `/rebuzz/song` data is arriving.

## Files

- `bridge.js`: UDP to WebSocket forwarder and static file server. It forwards raw OSC packets unchanged.
- `public/osc.js`: OSC decoder (bundles, `f i d h s T F N I`).
- `public/routing.js`: latched values and source-to-target routing, without DOM code.
- `public/sources.js`: the source picker's grouping and search, and learn, without DOM code.
- `public/presets.js`: preset capture, recall, validation, file import and export, without DOM code.
- `public/main.js`: renderer, scene switching, panel and keys.
- `public/perf.js`: the readout's frame counter and GPU timer, without DOM code.
- `public/scenes/*.js`: one file per scene, exporting its routing spec (`routes`) and `create(renderer)`.
  To add a scene, copy one, then list it in `SCENES` at the top of `main.js`.
- `public/revuzz/`: ReVuzz shaders, projects and the layer stack that runs them (see [ReVuzz projects](#revuzz-projects)).
- `lib/bridge.js`: the bridge as a module; `bridge.js` and the desktop app both run it.
- `app/`: the desktop app (Electron): `main.js` runs the bridge and the windows, `control.*` is the control window's own panels.
- `public/sync.js`, `watch.js`, `send.js`: sound and picture in step for `/watch` viewers: the shared
  timeline, the viewer's playback, and the sender page that captures and encodes the sound.
- `public/vendor/opus-decoder.min.js`: [opus-decoder](https://github.com/eshaz/wasm-audio-decoders) 0.7.12
  (MIT; libopus, BSD), the viewer's Opus decoder.
- `lib/testsignal.js`: the stand-in for ReBuzz's OSC. `tools/fake-rebuzz.js` (`npm run fake`) and the app's **Play test signal** run it.
- `app/hdri.js`: the smaller copies of big environment maps that browsers are sent, without Electron code.
- `app/guide.js`: the steps of the control window's Getting started pane, without DOM code.
- `npm test`: decoder, routing, preset, ReVuzz loader and ReVuzz mapping tests.
- `deploy/mediamtx/`: config and setup script for streaming to remote viewers through MediaMTX.
- `deploy/watch/`: config, setup script and relay (`relay.mjs`) for `/watch` viewers over the internet.
