"""Builds the demo song as JSON shaped like ReBuzz's BMXMLSong classes.

    python3 -I song.py <ReBuzz Gear folder> <out.json>

Machine parameter tables come from the stock machine DLLs themselves (buzzinfo.py), so parameter
names and order match what ReBuzz reads from the same files.
"""
import base64, json, math, struct, sys, os

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import buzzinfo

GEAR, OUT = sys.argv[1], sys.argv[2]

BPM, TPB = 128, 4
BAR = 16                      # ticks per bar at TPB 4, 4/4
NOTE_OFF = 255
STATE = 2

def note(name):
    """'A-2' or 'C#3' -> Buzz note byte: (octave << 4) | (semitone + 1)."""
    semis = {'C-': 0, 'C#': 1, 'D-': 2, 'D#': 3, 'E-': 4, 'F-': 5, 'F#': 6, 'G-': 7, 'G#': 8, 'A-': 9, 'A#': 10, 'B-': 11}
    return (int(name[2]) << 4) | (semis[name[:2]] + 1)

# ---- machines ----------------------------------------------------------------------------------

TYPE = {0: 'Master', 1: 'Generator', 2: 'Effect'}
PTYPE = {0: 'Note', 1: 'Switch', 2: 'Byte', 3: 'Word'}

def param(name, desc, ptype, lo, hi, novalue, flags, default):
    if ptype == 'Switch': lo, hi = 0, 1          # as ReBuzz's UIMessage.ReadParameter
    return dict(Name=name, Description=desc or '', Type=ptype, MinValue=lo, MaxValue=hi, NoValue=novalue,
                Flags=flags, DefValue=default)

def input_group():
    return dict(Type='Input', TrackCount=0, Parameters=[
        dict(param('Amp', 'Amp (0=0%, 4000=100%, FFFE=~400%)', 'Word', 0, 0xfffe, 0, STATE, 0x4000), Values=[]),
        dict(param('Pan', 'Pan (0=Left, 4000=Center, 8000=Right)', 'Word', 0, 0x8000, 0, STATE, 0x4000), Values=[]),
    ])

class Machine:
    def __init__(self, name, library, mtype, x, y, globals_, tracks_, track_count, attrs=(), hidden=False):
        self.name, self.library, self.type, self.x, self.y = name, library, mtype, x, y
        self.globals, self.tracks, self.track_count, self.attrs = globals_, tracks_, track_count, list(attrs)
        self.gvals = {}                       # global param index -> value
        self.tvals = {}                       # (track, param index) -> value
        self.patterns = []                    # (name, length, {(group, track, index): [(tick, value)]})
        self.data = None
        self.editor = None

    def gi(self, name, nth=0):
        return [i for i, p in enumerate(self.globals) if p['Name'] == name][nth]

    def ti(self, name):
        return [i for i, p in enumerate(self.tracks) if p['Name'] == name][0]

    def set(self, name, value, track=None):
        if track is None:
            p = self.globals[self.gi(name)]
            assert p['MinValue'] <= value <= p['MaxValue'], (self.name, name, value)
            self.gvals[self.gi(name)] = value
        else:
            p = self.tracks[self.ti(name)]
            assert p['MinValue'] <= value <= p['MaxValue'], (self.name, name, value)
            self.tvals[(track, self.ti(name))] = value

    def groups(self):
        def group(gtype, params, count, value_of):
            out = []
            for i, p in enumerate(params):
                # Only state parameters carry a saved value. A note or trigger has nothing to restore.
                vals = [dict(Track=t, Value=value_of(t, i, p)) for t in range(count)] if p['Flags'] & STATE else []
                out.append(dict(p, Values=vals))
            return dict(Type=gtype, TrackCount=count, Parameters=out)
        return [
            input_group(),
            group('Global', self.globals, 1, lambda t, i, p: self.gvals.get(i, p['DefValue'])),
            group('Track', self.tracks, self.track_count, lambda t, i, p: self.tvals.get((t, i), p['DefValue'])),
        ]

    def dto(self):
        return dict(
            Library=self.library, Data=base64.b64encode(self.data).decode() if self.data is not None else None,
            EditorMachine=self.editor, Name=self.name,
            Patterns=[dict(Name=n, Length=length, Columns=[]) for n, length, _ in self.patterns],
            ParameterGroups=self.groups(),
            Attributes=[dict(Name=a['Name'], Value=a['Def']) for a in self.attrs],
            Type=self.type, X=self.x, Y=self.y, IsMuted=False, MIDIInputChannel=-1, OverrideLatency=-1,
            OversampleFactor=1, IsWireless=False, BaseOctave=4, ParameterWindowVisible=False,
            GUIWindowVisible=False, IsBypassed=False)

def native(name, dll, x, y, tracks=None):
    info = buzzinfo.parse(os.path.join(GEAR, dll))
    lib = os.path.basename(dll)
    lib = lib[:-8] if lib.endswith('.x64.dll') else lib[:-4]      # as MachineDLLScanner names a library
    ps = [param(p['Name'], p['Description'], PTYPE[p['Type']], p['Min'], p['Max'], p['NoValue'], p['Flags'], p['Def'])
          for p in info['params']]
    g = [p for p, q in zip(ps, info['params']) if q['group'] == 1]
    t = [p for p, q in zip(ps, info['params']) if q['group'] == 2]
    count = info['minTracks'] if tracks is None else tracks
    assert info['minTracks'] <= count <= info['maxTracks']
    return Machine(name, lib, TYPE[info['Type']], x, y, g, t, count, info['attrs'])

def managed_int(name, desc, lo, hi, default):
    return param(name, desc, 'Word' if hi > 254 else 'Byte', lo, hi, 65535 if hi > 254 else 255, STATE, default)

def pedal_osc(name, x, y):
    # Parameters as declared in thepedal/pedal-osc PedalOsc.cs (2.4.0)
    g = [managed_int('Sensitivity', 'Scales level before sending (64 = x1.0, 127 = x8).', 0, 127, 64),
         managed_int('Smooth', 'One-pole smoothing on the sent level (0 = none).', 0, 127, 0),
         managed_int('Bands', 'Log-spaced FFT bands to publish (0 = off).', 0, 8, 8),
         managed_int('Onset', 'Transient/onset sensitivity (0 = off; higher = more sensitive).', 0, 127, 64),
         managed_int('Dst IP 1', 'Destination IP octet 1 (0 = loopback).', 0, 254, 0),
         managed_int('Dst IP 2', 'Destination IP octet 2.', 0, 254, 0),
         managed_int('Dst IP 3', 'Destination IP octet 3.', 0, 254, 0),
         managed_int('Dst IP 4', 'Destination IP octet 4.', 0, 254, 0),
         managed_int('Port +', 'Destination port offset from 9000.', 0, 127, 0)]
    return Machine(name, 'Pedal OSC', 'Effect', x, y, g, [], 0)

def pedal_osc_data(name, x, y, selection):
    # Parameters and MachineState as in thepedal/pedal-osc-data PedalOscData.cs (2.0)
    g = [managed_int('Beats/Bar', 'Beats per bar, for the bar-phase output.', 1, 16, 4),
         managed_int('Dst IP 1', 'Destination IP octet 1 (all four 0 = loopback).', 0, 254, 192),
         managed_int('Dst IP 2', 'Destination IP octet 2.', 0, 254, 168),
         managed_int('Dst IP 3', 'Destination IP octet 3.', 0, 254, 0),
         managed_int('Dst IP 4', 'Destination IP octet 4.', 0, 254, 0),
         managed_int('Port +', 'Destination port offset from 9000.', 0, 127, 0)]
    m = Machine(name, 'Pedal OSC Data', 'Generator', x, y, g, [], 0)
    for p in ('Dst IP 1', 'Dst IP 2', 'Dst IP 3', 'Dst IP 4'): m.set(p, 0)        # loopback

    def netstr(s):                                                               # BinaryWriter.Write(string)
        b = s.encode('utf-8'); assert len(b) < 128
        return bytes([len(b)]) + b
    blob = bytes([1]) + struct.pack('<i', len(selection))
    for machine, params in selection:
        blob += netstr(machine) + struct.pack('<i', len(params)) + b''.join(netstr(p) for p in params)
    state = ('<?xml version="1.0" encoding="utf-8"?>\n'
             '<StateData xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">\n'
             '  <Version>1</Version>\n'
             f'  <Data>{base64.b64encode(blob).decode()}</Data>\n'
             '</StateData>').encode('utf-8')
    # As MachineManager.GetMachineData wraps a managed machine's state: version byte, size, content
    m.data = bytes([2]) + struct.pack('<i', len(state)) + state
    return m

def editor(name, target):
    """A hidden Modern Pattern Editor holding the target's patterns in PatternXP format (version 3),
    written the way ReBuzz's own .bmx loader writes it (BMXFile.ReadTrack)."""
    g = [param('Dummy', '', 'Switch', 0, 1, 255, STATE, 0)]
    m = Machine(name, 'Modern Pattern Editor', 'Generator', 0, 0, g, [], 0)
    cstr = lambda s: s.encode('ascii') + b'\0'
    i32 = lambda v: struct.pack('<i', v)
    d = bytes([3]) + i32(len(target.patterns))
    for pname, length, cols in target.patterns:
        d += cstr(pname) + i32(4)                                               # rows per beat
        columns = [(1, 0, i) for i in range(len(target.globals))]
        columns += [(2, t, i) for t in range(target.track_count) for i in range(len(target.tracks))]
        d += i32(len(columns))
        for group, track, i in columns:
            events = sorted(cols.get((group, track, i), []))
            p = (target.globals if group == 1 else target.tracks)[i]
            for tick, value in events:
                assert 0 <= tick < length, (target.name, pname, tick)
                ok = value == p['NoValue'] or p['MinValue'] <= value <= p['MaxValue'] or (p['Type'] == 'Note' and value == NOTE_OFF)
                assert ok, (target.name, pname, p['Name'], value)
            index = i if group == 1 else len(target.globals) + i
            d += cstr(target.name) + i32(index) + i32(track) + b'\0' + i32(len(events))
            for tick, value in events: d += i32(tick) + i32(value)
    m.data = d
    target.editor = name
    return m

# ---- the song ----------------------------------------------------------------------------------

master = Machine('Master', 'Master', 'Master', 0.62, 0.0,
                 [param('Volume', 'Master Volume (0=0 dB, 4000=-80 dB)', 'Word', 0, 0x4000, 65535, STATE, 0),
                  param('BPM', 'Beats Per Minute (10-200 hex)', 'Word', 10, 0x200, 65535, STATE, 126),
                  param('TPB', 'Ticks Per Beat (1-20 hex)', 'Byte', 1, 0x20, 255, STATE, 4)], [], 0)
master.set('BPM', BPM); master.set('TPB', TPB)

kick = native('KickXP', 'Generators/FSM KickXP.x64.dll', -0.72, -0.60)
acid = native('3o3', 'Generators/Oomek Aggressor 303.x64.dll', -0.72, -0.20)
hats = native('Noise', 'Generators/Jeskola Noise Generator.dll', -0.72, 0.20)
lead = native('Infector', 'Generators/FSM Infector.x64.dll', -0.72, 0.60)
delay = native('Delay', 'Effects/Jeskola Delay.dll', -0.42, 0.60)

tap_kick = pedal_osc('kick', -0.12, -0.60)
tap_bass = pedal_osc('bass', -0.12, -0.20)
tap_hats = pedal_osc('hats', -0.12, 0.20)
tap_lead = pedal_osc('lead', -0.12, 0.60)
tap_mix = pedal_osc('mix', 0.25, 0.0)
osc_data = pedal_osc_data('OSCData', 0.62, -0.60, [('3o3', ['Cutoff', 'Res', 'Env.Mod'])])

acid.set('Osc Type', 0); acid.set('Cutoff', 60); acid.set('Res', 100); acid.set('Env.Mod', 90)
acid.set('Decay', 50); acid.set('Accent Level', 90)
hats.set('Attack', 1, 0); hats.set('Sustain', 8, 0); hats.set('Release', 60, 0); hats.set('Volume', 0x50, 0)
delay.set('Length', 3, 0); delay.set('Feedback', 90, 0); delay.set('Wet out', 40, 0)

# Kick: four on the floor, and a fill for the end of a section
T = kick.ti('Trigger')
kick.patterns.append(('four', BAR, {(2, 0, T): [(t, 200) for t in (0, 4, 8, 12)]}))
kick.patterns.append(('fill', BAR, {(2, 0, T): [(0, 200), (4, 200), (8, 200), (11, 150), (12, 200), (14, 170), (15, 140)]}))

# Hats: offbeats, and a busier sixteenth pattern with an open hat at the end of the bar
TR, VOL, REL = hats.ti('Trigger'), hats.ti('Volume'), hats.ti('Release')
hats.patterns.append(('off', BAR, {(2, 0, TR): [(t, 1) for t in (2, 6, 10, 14)],
                                   (2, 0, VOL): [(0, 0x50)], (2, 0, REL): [(0, 60)]}))
hats.patterns.append(('busy', BAR, {(2, 0, TR): [(t, 1) for t in range(BAR)],
                                    (2, 0, VOL): [(t, 0x58 if t % 4 == 2 else 0x38 if t % 2 == 0 else 0x24) for t in range(BAR)],
                                    (2, 0, REL): [(0, 60), (14, 260)]}))

# Acid bass: one bar line, repeated, with the filter automated across four bars
N, SL, AC = acid.ti('Note'), acid.ti('Slide'), acid.ti('Accent')
CUT, RES, ENV = acid.gi('Cutoff'), acid.gi('Res'), acid.gi('Env.Mod')
LINE = [(0, 'A-2', 0, 1), (2, 'A-2', 0, 0), (3, 'A-3', 1, 0), (5, 'G-2', 0, 0), (6, 'A-2', 0, 1), (8, 'C-3', 0, 0),
        (10, 'A-2', 0, 0), (11, 'E-3', 1, 1), (13, 'D-3', 0, 0), (14, 'A-2', 0, 0), (15, 'G-2', 0, 0)]
TURN = [(0, 'A-2', 0, 1), (2, 'A-2', 0, 0), (3, 'A-3', 1, 0), (5, 'G-2', 0, 0), (6, 'A-2', 0, 1), (8, 'C-3', 1, 0),
        (9, 'D-3', 1, 0), (10, 'E-3', 0, 1), (12, 'G-3', 1, 0), (13, 'A-3', 0, 1), (14, 'E-3', 0, 0), (15, 'G-3', 0, 1)]

def bass(name, cutoff, res, env):
    notes, slides, accents = [], [], []
    for bar in range(4):
        line = TURN if bar == 3 else LINE
        steps = {s for s, *_ in line}
        for step, n, slide, accent in line:
            t = bar * BAR + step
            notes.append((t, note(n)))
            if slide: slides.append((t, 1))
            if accent: accents.append((t, 1))
            if (step + 1) % BAR not in steps and not slide: notes.append((t + 1, NOTE_OFF))
    cols = {(2, 0, N): notes, (2, 0, SL): slides, (2, 0, AC): accents,
            (1, 0, CUT): [(t, max(0, min(240, round(cutoff(t / 64))))) for t in range(64)],
            (1, 0, RES): [(0, res)], (1, 0, ENV): [(0, env)]}
    acid.patterns.append((name, 64, cols))

bass('intro', lambda u: 30 + 80 * u, 90, 70)                                     # the filter opens slowly
bass('main', lambda u: 90 + 110 * (0.5 - 0.5 * math.cos(2 * math.pi * u)), 100, 90)   # one slow swell
bass('peak', lambda u: 185 + 45 * math.sin(4 * math.pi * u), 115, 110)           # wide open, wobbling
bass('drop', lambda u: 200 - 160 * u, 120, 60)                                   # and closes again

# Lead: an eighth-note arpeggio over Am, F, C, G, one bar each
LN, VEL = lead.ti('Note'), lead.ti('Velocity')
CHORDS = [('A-4', 'C-5', 'E-5'), ('F-4', 'A-4', 'C-5'), ('G-4', 'C-5', 'E-5'), ('G-4', 'B-4', 'D-5')]
def arp(name, order, top):
    notes, vels = [], []
    for bar, chord in enumerate(CHORDS):
        tones = list(chord) + [chord[0][:2] + str(int(chord[0][2]) + 1)]         # the root an octave up
        for k, idx in enumerate(order):
            t = bar * BAR + k * 2
            notes.append((t, note(tones[idx])))
            vels.append((t, top if k % 4 == 0 else top - 60))
    lead.patterns.append((name, 64, {(2, 0, LN): notes, (2, 0, VEL): vels}))
arp('arp', [0, 1, 2, 1, 0, 2, 1, 2], 220)
arp('high', [0, 2, 3, 2, 1, 3, 2, 3], 235)

# Sequence: 24 bars, looping. bars -> pattern name
def bars(spec):
    return [(b * BAR, name) for b, name in spec]
SEQ = [
    (kick, bars([(b, 'four') for b in range(4, 20) if b not in (11, 19)] + [(11, 'fill'), (19, 'fill'), (23, 'fill')])),
    (acid, bars([(0, 'intro'), (4, 'main'), (8, 'main'), (12, 'peak'), (16, 'peak'), (20, 'drop')])),
    (hats, bars([(2, 'off'), (3, 'off')] + [(b, 'off') for b in range(4, 8)] + [(b, 'busy') for b in range(8, 20)]
                + [(b, 'off') for b in range(20, 24)])),
    (lead, bars([(12, 'arp'), (16, 'high'), (20, 'arp')])),
]
SONG_END = 24 * BAR

editors = [editor(chr(1) + 'pe%d' % (i + 1), m) for i, (m, _) in enumerate(SEQ)]
machines = [master, kick, acid, hats, lead, delay, tap_kick, tap_bass, tap_hats, tap_lead, tap_mix, osc_data] + editors

def wire(src, dst, amp=0x4000):
    return dict(Source=src.name, Destination=dst.name, Amp=amp, Pan=0x4000, SourceChannel=0, DestinationChannel=0,
                SourceChannels=[0], DestinationChannels=[0])
connections = [
    wire(kick, tap_kick), wire(acid, tap_bass, 0x3000), wire(hats, tap_hats, 0x2000),
    wire(lead, delay, 0x2800), wire(delay, tap_lead),
    wire(tap_kick, tap_mix), wire(tap_bass, tap_mix), wire(tap_hats, tap_mix), wire(tap_lead, tap_mix),
    wire(tap_mix, master),
] + [wire(e, master) for e in editors]                 # as ReBuzzCore.CreateEditor connects an editor

def sequence(m, events):
    lengths = {n: length for n, length, _ in m.patterns}
    evs = sorted(events)
    for (t, n), nxt in zip(evs, evs[1:] + [(SONG_END, None)]): assert t + lengths[n] <= nxt[0], (m.name, t, n)
    return dict(Events=[dict(Time=t, Type='PlayPattern', Span=lengths[n], Pattern=n) for t, n in evs],
                Machine=m.name, IsDisabled=False)

INFO = """ReVuzzJS demo song, 128 bpm, 24 bars, looping.

Sound: FSM Kick XP, Oomek Aggressor 3o3, Jeskola Noise Generator, FSM Infector and Jeskola Delay.
OSC: five Pedal OSC taps (kick, bass, hats, lead, mix) and Pedal OSC Data, which sends the song
position and the 3o3's Cutoff, Res and Env.Mod. Everything goes to 127.0.0.1:9000.

Open revuzzjs-demo.revuzz in the ReVuzzJS desktop app, start its bridge, and press play here."""

song = dict(
    Name='revuzzjs-demo', Build=0, BuildString='Written by the ReVuzzJS demo song generator',
    Machines=[m.dto() for m in machines], MachineGroup=[],
    Sequences=[sequence(m, ev) for m, ev in SEQ], Waves=[], SubSenctions=[],
    MachineConnections=connections, InfoText=INFO,
    LoopStart=0, LoopEnd=SONG_END, SongEnd=SONG_END, Speed=0, Looping=True)

json.dump(song, open(OUT, 'w'), indent=1)
print('machines:', ', '.join(repr(m.name) for m in machines))
print('ticks:', SONG_END, 'patterns:', sum(len(m.patterns) for m in machines))
