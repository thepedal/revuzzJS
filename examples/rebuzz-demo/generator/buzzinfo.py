"""Reads a native Buzz machine DLL's CMachineInfo (name, tracks, parameters, attributes) straight from
the file, by following its exported GetInfo. Works for the 32-bit and 64-bit machines ReBuzz ships.

    python3 -I buzzinfo.py "Gear/Generators/FSM KickXP.x64.dll" ...
"""
import struct, sys, json
def parse(path):
    d = open(path,'rb').read()
    pe = struct.unpack_from('<I', d, 0x3c)[0]
    nsec = struct.unpack_from('<H', d, pe+6)[0]
    optsz = struct.unpack_from('<H', d, pe+20)[0]
    opt = pe+24
    magic = struct.unpack_from('<H', d, opt)[0]
    x64 = magic == 0x20b
    base = struct.unpack_from('<Q' if x64 else '<I', d, opt+(24 if x64 else 28))[0]
    ddir = opt + (112 if x64 else 96)
    exp_rva = struct.unpack_from('<I', d, ddir)[0]
    secs = []
    so = opt+optsz
    for i in range(nsec):
        vs, va, rs, ro = struct.unpack_from('<IIII', d, so+i*40+8)
        secs.append((va, max(vs, rs), ro, rs))
    def off(rva):
        for va, vs, ro, rs in secs:
            if va <= rva < va+vs:
                o = rva-va
                return ro+o if o < rs else None
        return None
    def cstr(va):
        if va == 0: return None
        o = off(va-base)
        if o is None: return None
        e = d.index(b'\0', o)
        return d[o:e].decode('latin-1')
    eo = off(exp_rva)
    nnames = struct.unpack_from('<I', d, eo+24)[0]
    funcs, names, ords = struct.unpack_from('<III', d, eo+28)
    gi = None
    for i in range(nnames):
        n = cstr(base+struct.unpack_from('<I', d, off(names)+4*i)[0])
        if n == 'GetInfo':
            o = struct.unpack_from('<H', d, off(ords)+2*i)[0]
            gi = struct.unpack_from('<I', d, off(funcs)+4*o)[0]
    co = off(gi)
    code = d[co:co+32]
    # follow jmp thunk
    for _ in range(3):
        if code[0] == 0xE9:
            gi = gi + 5 + struct.unpack_from('<i', code, 1)[0]
            co = off(gi); code = d[co:co+32]
    if x64:
        i = code.find(b'\x48\x8d\x05')
        assert i >= 0, code.hex()
        info = gi + i + 7 + struct.unpack_from('<i', code, i+3)[0]
    else:
        i = code.find(b'\xb8')
        assert i >= 0, code.hex()
        info = struct.unpack_from('<I', code, i+1)[0] - base
    io = off(info)
    P = 8 if x64 else 4
    pf = '<Q' if x64 else '<I'
    Type, Version, Flags, minT, maxT, nG, nT = struct.unpack_from('<7i', d, io)
    if x64:
        pp = struct.unpack_from('<Q', d, io+32)[0]; nA = struct.unpack_from('<i', d, io+40)[0]
        pa, pn, ps, pau, pc = struct.unpack_from('<5Q', d, io+48)
    else:
        pp, nA, pa, pn, ps, pau, pc = struct.unpack_from('<IiIIIII', d, io+28)
    params = []
    for k in range(nG+nT):
        pv = struct.unpack_from(pf, d, off(pp-base)+P*k)[0]
        po = off(pv-base)
        if x64:
            t = struct.unpack_from('<i', d, po)[0]; n, ds = struct.unpack_from('<QQ', d, po+8)
            mn, mx, nv, fl, df = struct.unpack_from('<5i', d, po+24)
        else:
            t, n, ds, mn, mx, nv, fl, df = struct.unpack_from('<iIIiiiii', d, po)
        params.append(dict(Type=t, Name=cstr(n), Description=cstr(ds), Min=mn, Max=mx, NoValue=nv, Flags=fl, Def=df, group=1 if k < nG else 2))
    attrs = []
    for k in range(nA):
        av = struct.unpack_from(pf, d, off(pa-base)+P*k)[0]
        ao = off(av-base)
        if x64:
            n = struct.unpack_from('<Q', d, ao)[0]; mn, mx, df = struct.unpack_from('<3i', d, ao+8)
        else:
            n, mn, mx, df = struct.unpack_from('<Iiii', d, ao)
        attrs.append(dict(Name=cstr(n), Min=mn, Max=mx, Def=df))
    return dict(x64=x64, Type=Type, Version=Version, Flags=Flags, minTracks=minT, maxTracks=maxT, nGlobal=nG, nTrack=nT,
                Name=cstr(pn), ShortName=cstr(ps), Author=cstr(pau), Commands=cstr(pc), params=params, attrs=attrs)
if __name__ == '__main__':
    for p in sys.argv[1:]:
        try:
            m = parse(p)
        except Exception as e:
            print('FAIL', p, repr(e)); continue
        print(f"== {p.split('/')[-1]} | {m['Name']} | {m['ShortName']} | type {m['Type']} flags {m['Flags']:#x} tracks {m['minTracks']}-{m['maxTracks']} x64={m['x64']}")
        for q in m['params']:
            print(f"   g{q['group']} t{q['Type']} {q['Name']!r:28} {q['Min']:>6} {q['Max']:>6} no={q['NoValue']:>6} fl={q['Flags']} def={q['Def']:>6}  {q['Description']}")
        for a in m['attrs']: print('   attr', a)
