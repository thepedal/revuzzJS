# ReVuzzJS

three.js visuals in the browser, driven live by ReBuzz over OSC. It receives the schema-v2
stream from [Pedal OSC](https://github.com/thepedal/pedal-osc) (audio taps) and
[Pedal OSC Data](https://github.com/thepedal/pedal-osc-data) (transport and machine parameters).

The first scene is a port of `pedal-osc/receiver/shader.py`. It has the same six routable
targets, the same auto-routing and the same keys, with a routing panel in the page instead of
console output.

![Routing panel over the shader](docs/screenshot.png)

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
a tap named `master` at 128 bpm, plus `filter/cutoff` and `filter/resonance` params.

Options: `node bridge.js --osc-port 9001 --http-port 8081 --osc-host 0.0.0.0`. To change the OSC
port, set **Port +** on both machines to match (9000 + offset). The bridge holds UDP 9000, so stop
`shader.py` or `oscdump.py` first, or give one of them another port.

On another machine on the LAN: set **Dst IP 1-4** on both machines to the bridge machine's address,
then open `http://<bridge-ip>:8080/` from any browser.

## Targets

| Target | Effect | Default source |
|---|---|---|
| BRIGHT | background brightness | first tap `rms` (gain ×3.5) |
| SIZE | centre disc radius | first tap `rms` (gain ×3.5) |
| HUE | colour | first exported param |
| RING | expanding ring radius | `song/bar` |
| WARP | radial ripple | second exported param |
| FLASH | disc pulse | tap `onset`, else `song/beat` |

Pick any source per target from its dropdown. Scroll on the gain value to adjust it. Routing,
gains and smoothing are saved in the browser (localStorage). A saved source that isn't on the
wire yet shows as "(waiting)" and lights up when it arrives. **auto-route** forgets the saved routing.

| Key | Action |
|---|---|
| `1`–`6` | select target |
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
- `public/main.js`: three.js scene, panel and keys.
- `tools/fake-rebuzz.js`: test sender.
- `npm test`: decoder and routing tests.
