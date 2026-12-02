# Demo: a ReBuzz song and the project it drives

Two files that go together:

- `revuzzjs-demo.bmxml`: a ReBuzz song, 128 bpm, 24 bars, looping. It plays through machines that
  ship with ReBuzz and sends OSC through Pedal OSC and Pedal OSC Data.
- `revuzzjs-demo.revuzz`: a ReVuzz project of twelve layers whose mappings listen to that song.

![Four moments of the loop: intro, kick and bass, the lead, the breakdown](preview.png)

## Use

1. In the ReVuzzJS desktop app, **File > Open Project…** and pick `revuzzjs-demo.revuzz`. The bridge
   starts with the app and listens on UDP 9000.
2. In ReBuzz, open `revuzzjs-demo.bmxml` and press play.

ReBuzz and ReVuzzJS are expected on the same computer: every machine in the song sends to
`127.0.0.1:9000`. For another computer, set **Dst IP 1-4** on the five taps and on `OSCData`.

The song needs [Pedal OSC](https://github.com/thepedal/pedal-osc) (2.4) and
[Pedal OSC Data](https://github.com/thepedal/pedal-osc-data) (2.0) in ReBuzz's `Gear` folder. Without
them ReBuzz lists them as missing and the song still plays, but sends nothing.

Without ReBuzz, `node examples/rebuzz-demo/fake-song.js` sends what the song would, following its
arrangement (`--bar 12` starts where the lead comes in). Its levels are sketched from the patterns,
not measured from the machines.

## The song

| Machine | Library | Plays |
|---|---|---|
| `KickXP` | FSM Kick XP | four on the floor from bar 5, with a fill at the end of each section |
| `3o3` | Oomek Aggressor 3o3 | an acid line in A minor all the way through; each four-bar pattern automates **Cutoff** and sets **Res** and **Env.Mod** |
| `Noise` | Jeskola Noise Generator | hats: offbeats, then sixteenths with an open hat at the end of the bar |
| `Infector` | FSM Infector | an eighth-note arpeggio over Am, F, C, G from bar 13, through `Delay` (Jeskola Delay) |
| `kick`, `bass`, `hats`, `lead` | Pedal OSC | one tap after each instrument |
| `mix` | Pedal OSC | a tap on the sum, just before the master |
| `OSCData` | Pedal OSC Data | song position, and the 3o3's Cutoff, Res and Env.Mod |

| Bars | |
|---|---|
| 1-4 | bass alone, the filter opening; hats from bar 3 |
| 5-12 | kick, bass and hats; the filter swells once every four bars |
| 13-20 | the lead joins; filter wide open and wobbling |
| 21-24 | no kick; lead and bass while the filter closes |

So the song sends `/rebuzz/tap/<kick|bass|hats|lead|mix>/…`, `/rebuzz/song/…` and
`/rebuzz/param/3o3/<cutoff|res|env_mod>`.

## The mappings

| Source | Drives | What you see |
|---|---|---|
| 3o3 **Cutoff** (mixer `filter`) | tunnel `uColor` hue, swirl `uAngle` | the tunnel's colour moves round the wheel as the filter opens, and the picture twists one way when it is closed and the other when open |
| 3o3 **Res** | tunnel `uScale` | finer checks at higher resonance, gliding over a second |
| 3o3 **Env.Mod** | rings `uCount` | more rings in the patterns with more envelope |
| `bass` level | tunnel `uColor` brightness | the tunnel lights on every bass note |
| `kick` onset | disc `uLevel`, rings `uThickness`, trails `uZoom` | a flash in the centre, the rings thicken, and the trails jump outward on every kick |
| `kick` level | rings `uColor` brightness | the rings are only there while the kick plays |
| `hats` onset | hex `uColorB` brightness, rgb `uAmount` | the hex grid's edges flash and the colours split on every hat |
| `lead` level | spiral `uColor` brightness, mirror On/Off | the spiral fades in with the lead, and the kaleidoscope switches on while it plays (a gate with hysteresis, held for a moment between notes) |
| `song/bar` | mirror `uSegments`, trails `uColor` hue | the kaleidoscope steps through 6, 8, 10 and 12 segments on the four beats, and the trails go once round the colour wheel per bar |
| `mix` level | trails `uLevel`, tone `uExposure` | brighter trails and a little more exposure when the mix is loud |
| `mix` band 1 | bloom `uBloom` | glow from the low end |
| `lfo/sine`, `lfo/triangle` | trails `uRotate`, spiral `uTwist`, hex `uScale` | slow drift, so the picture moves before ReBuzz plays |

Gains were set against `fake-song.js`. If a tap reads hotter or quieter in ReBuzz, trim the gain of
that param under **Layers and parameters**, or the tap's **Sensitivity**.

## What was and wasn't checked

The `.bmxml` was written by a program, not saved by ReBuzz, and **it has not been opened in ReBuzz**:
there was no Windows machine to run it on. What stands behind it:

- It is written, and read back, through ReBuzz's own song classes (copied unchanged from
  `ReBuzz/FileOps/BMXMLFile.cs`) with the same `XmlSerializer`, so its shape is what ReBuzz writes.
  After writing, the generator makes every read the loader makes that would fail on a missing element.
- Parameter names, order, ranges and defaults of the five stock machines are read from the DLLs in
  ReBuzz's `RunTime/Gear` folder, not typed in.
- Patterns are stored the way ReBuzz stores them when it opens an old `.bmx`: one hidden Modern
  Pattern Editor per instrument, holding PatternXP data (version 3).
- `test/example.test.js` checks that every source the project maps is one the song sends.

Not checked: that ReBuzz loads it without complaint, how the machines sound with these settings
(trigger and note values follow each parameter's own description), the levels the taps report, and
the library names `Pedal OSC` and `Pedal OSC Data`, which are taken from the two projects' assembly
names. If a machine comes up missing, the rest of the song still loads.

## Changing the song

`generator/` rebuilds both files. It needs Python 3, the .NET 8 SDK and a ReBuzz `Gear` folder:

```bash
cd examples/rebuzz-demo
python3 generator/song.py "C:/Program Files/ReBuzz/Gear" song.json     # machines, patterns, sequence
dotnet run --project generator/bmxmlgen -- song.json revuzzjs-demo.bmxml
python3 generator/project.py revuzzjs-demo.revuzz                      # layers and mappings
```

Notes, patterns and the arrangement are near the end of `song.py`. `buzzinfo.py` prints any native
machine's parameters. Saving the song from ReBuzz afterwards is fine: it rewrites the file in its own
Modern Pattern Editor format.
