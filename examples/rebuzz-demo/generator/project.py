"""Writes the demo .revuzz project.   python3 -I project.py <out.revuzz>"""
import json, sys

def layer(name, shader, kind='Generator', blend='Normal', params=None, colors=None, **extra):
    l = dict(Name=name, Shader=shader, Kind=kind, Blend=blend, **extra)
    if params: l['ParamBases'] = params
    if colors: l['ColorBases'] = colors
    return l

def m(layer, param, source=None, bus=None, ops=None, phase=None, **transform):
    d = dict(TargetLayer=layer, TargetParam=param)
    if source: d['Source'] = source
    if bus: d['Bus'] = bus
    if phase is not None: d['Phase'] = phase
    if ops: d['MathOps'] = [dict(Kind=k, Amount=a) for k, a in ops]
    d['Transform'] = transform
    return d

KICK, BASS, HATS, LEAD, MIX = ('/rebuzz/tap/%s/' % n for n in ('kick', 'bass', 'hats', 'lead', 'mix'))
ACID = '/rebuzz/param/3o3/'
BAR = '/rebuzz/song/bar'

layers = [
    layer('tunnel', 'tunnel.frag', params=dict(uScale=6.0, uSpeed=0.8), colors=dict(uColor=[0.2, 0.45, 1.0])),
    layer('rings', 'rings.frag', blend='Add', Opacity=0.6,
          params=dict(uCount=6.0, uSpeed=1.2, uThickness=0.1), colors=dict(uColor=[1.0, 0.35, 0.1])),
    layer('spiral', 'spiral.frag', blend='Add', Opacity=0.7,
          params=dict(uArms=5.0, uSpeed=1.5, uTwist=10.0), colors=dict(uColor=[0.9, 0.3, 1.0])),
    layer('hex', 'hexgrid.frag', blend='Add', Opacity=0.5,
          params=dict(uScale=8.0), colors=dict(uColorA=[0.0, 0.0, 0.0], uColorB=[0.2, 0.9, 0.8])),
    layer('disc', 'disc.frag', blend='Add', params=dict(uLevel=0.0), colors=dict(uTint=[1.0, 0.8, 0.55])),
    layer('trails', 'zoomtrails.frag', blend='Add', Feedback=True,
          params=dict(uLevel=0.8, uDecay=0.95, uZoom=0.985, uRotate=0.01), colors=dict(uColor=[0.6, 0.9, 1.0])),
    layer('swirl', 'swirl.frag', kind='Effect', params=dict(uAngle=0.0, uRadius=0.6)),
    layer('mirror', 'mirror.frag', kind='Effect', params=dict(uSegments=8.0)),
    layer('rgb', 'rgbshift.frag', kind='Effect', params=dict(uAmount=0.5)),
    layer('bloom', 'bloom.frag', kind='Effect', blend='Add', params=dict(uBloom=0.3, uThreshold=0.8, uRadius=1.2)),
    layer('vignette', 'vignette.frag', kind='Effect', params=dict(uAmount=0.7)),
    layer('tone', 'tonemap_agx.frag', kind='Effect', params=dict(uExposure=1.4, uLook=2.0)),
]

mappings = [
    # The 3o3's filter, as Pedal OSC Data sends it (cutoff 0..240 arrives as 0..1)
    m('tunnel', 'uColor@h', bus='filter', Gain=0.75, Offset=0.55, ClampMin=0, ClampMax=2, AttackSeconds=0.1, ReleaseSeconds=0.1),
    m('swirl', 'uAngle', bus='filter', Gain=8, Offset=-4, ClampMin=-6, ClampMax=6, AttackSeconds=0.2, ReleaseSeconds=0.2),
    m('tunnel', 'uScale', ACID + 'res', Gain=14, Offset=-6, ClampMin=1, ClampMax=20, AttackSeconds=1.0, ReleaseSeconds=1.0),
    m('rings', 'uCount', ACID + 'env_mod', Gain=14, Offset=-2, ClampMin=1, ClampMax=50, AttackSeconds=1.0, ReleaseSeconds=1.0),

    # Bass level: the tunnel lights up on every note
    m('tunnel', 'uColor@v', BASS + 'rms', Gain=3.0, Offset=0.45, ClampMin=0, ClampMax=1, AttackSeconds=0.01, ReleaseSeconds=0.12),

    # Kick: a disc, thick rings that are only there while the kick plays, and a punch in the trails
    m('disc', 'uLevel', KICK + 'onset', Gain=0.9, ClampMin=0, ClampMax=1, ReleaseSeconds=0.18),
    m('rings', 'uThickness', KICK + 'onset', Gain=0.8, Offset=0.08, ClampMin=0.05, ClampMax=1, ReleaseSeconds=0.25),
    m('rings', 'uColor@v', KICK + 'rms', Gain=5.0, Offset=0.0, ClampMin=0, ClampMax=1, AttackSeconds=0.02, ReleaseSeconds=0.6),
    m('trails', 'uZoom', KICK + 'onset', Gain=-0.05, Offset=0.99, ClampMin=0.9, ClampMax=1.1, ReleaseSeconds=0.15),

    # Hats: the hex grid's edges flash and the colours split
    m('hex', 'uColorB@v', HATS + 'onset', Gain=1.0, ClampMin=0, ClampMax=1, ReleaseSeconds=0.08),
    m('rgb', 'uAmount', HATS + 'onset', Gain=10, Offset=0.5, ClampMin=0, ClampMax=20, ReleaseSeconds=0.06),

    # Lead: the spiral fades in with it, and the kaleidoscope switches on while it plays
    m('spiral', 'uColor@v', LEAD + 'rms', Gain=6.0, ClampMin=0, ClampMax=1, AttackSeconds=0.05, ReleaseSeconds=0.3),
    m('mirror', '@enabled', LEAD + 'rms', Gain=6.0, ClampMin=0, ClampMax=1, ReleaseSeconds=0.6, Gate=True, GateOn=0.3, GateOff=0.08),

    # Song position: the kaleidoscope steps 6, 8, 10, 12 segments on the four beats of the bar,
    # and the trails go once round the colour wheel every bar
    m('mirror', 'uSegments', BAR, ops=[('Steps', 4)], Gain=6, Offset=6, ClampMin=2, ClampMax=24),
    m('trails', 'uColor@h', BAR, Gain=1.0, ClampMin=0, ClampMax=1),

    # The whole mix: trail brightness, glow from the low band, a little exposure
    m('trails', 'uLevel', MIX + 'rms', Gain=3.5, ClampMin=0, ClampMax=1, ReleaseSeconds=0.08),
    m('bloom', 'uBloom', MIX + 'band1', Gain=4.0, Offset=0.2, ClampMin=0, ClampMax=2, ReleaseSeconds=0.2),
    m('tone', 'uExposure', MIX + 'rms', Gain=1.5, Offset=1.1, ClampMin=0.6, ClampMax=2, AttackSeconds=0.3, ReleaseSeconds=0.6),

    # Built-in LFOs, so something moves before ReBuzz plays
    m('trails', 'uRotate', 'lfo/sine', Gain=0.04, Offset=-0.02, ClampMin=-0.05, ClampMax=0.05),
    m('spiral', 'uTwist', 'lfo/sine', phase=0.25, Gain=50, Offset=-25, ClampMin=-40, ClampMax=40),
    m('hex', 'uScale', 'lfo/triangle', Gain=6, Offset=5, ClampMin=1, ClampMax=30),
]

project = dict(Version=1, Osc=dict(Port=9000), Layers=layers, Mappings=mappings, Automation=[],
               Mixers=[dict(Name='filter', Source=ACID + 'cutoff')])
json.dump(project, open(sys.argv[1], 'w'), indent=2)
open(sys.argv[1], 'a').write('\n')
print(len(layers), 'layers,', len(mappings), 'mappings')
