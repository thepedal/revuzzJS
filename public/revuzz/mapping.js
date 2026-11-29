// ReVuzz's mapping rules, ported from its C# so a project's Mappings react in the browser as they do
// in ReVuzz. Sources: Mapping/ValueTransform.cs, MathOp.cs, OscMapping.cs, MixerBus.cs,
// MappingEngine.cs, Osc/WaveformBank.cs and Osc/LatchedState.cs (ReVuzz 2.14.4).
// No DOM or three.js here, so it can be unit tested in Node.
//
// A mapping is: source value -> phase offset (periodic sources only) -> maths chain -> transform
// (gain, offset, curve, attack/release, clamp, invert, gate). The result is the param's value itself,
// in the param's own units; the caller clamps it to the param's declared [min, max].

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const TAP = '/rebuzz/tap/';

// ---- transform (ValueTransform.cs) -------------------------------------------------------------

export class ValueTransform {
  constructor(cfg = {}) {
    this.gain = 1; this.offset = 0; this.curve = 'Linear'; this.curveAmount = 2;
    this.attack = 0; this.release = 0; this.clampMin = 0; this.clampMax = 1;
    this.invert = false; this.gate = false; this.gateOn = 0.55; this.gateOff = 0.45;
    this.configure(cfg);
    this.reset();
  }

  // cfg uses the .revuzz field names (TransformDto).
  configure(t) {
    const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
    if ('Gain' in t) this.gain = num(t.Gain, 1);
    if ('Offset' in t) this.offset = num(t.Offset, 0);
    if ('Curve' in t) this.curve = String(t.Curve);
    if ('CurveAmount' in t) this.curveAmount = num(t.CurveAmount, 2);
    if ('AttackSeconds' in t) this.attack = num(t.AttackSeconds, 0);
    if ('ReleaseSeconds' in t) this.release = num(t.ReleaseSeconds, 0);
    if ('ClampMin' in t) this.clampMin = num(t.ClampMin, 0);
    if ('ClampMax' in t) this.clampMax = num(t.ClampMax, 1);
    if ('Invert' in t) this.invert = !!t.Invert;
    if ('Gate' in t) this.gate = !!t.Gate;
    if ('GateOn' in t) this.gateOn = num(t.GateOn, 0.55);
    if ('GateOff' in t) this.gateOff = num(t.GateOff, 0.45);
    return this;
  }

  reset() { this.primed = false; this.smoothed = 0; this.gatePrimed = false; this.gateHigh = false; this.last = 0; }

  apply(raw, dt) {
    let v = raw * this.gain + this.offset;                  // 1. affine
    v = this.applyCurve(v);                                 // 2. curve
    v = this.applySmoothing(v, dt);                         // 3. smoothing
    const lo = Math.min(this.clampMin, this.clampMax), hi = Math.max(this.clampMin, this.clampMax);
    v = clamp(v, lo, hi);                                   // 4. clamp
    if (this.invert) v = (lo + hi) - v;                     // 5. invert within the range
    v = this.applyGate(v);                                  // 6. gate
    this.last = v;
    return v;
  }

  applyCurve(v) {
    if (this.curve !== 'Exponential' && this.curve !== 'Logarithmic') return v;
    const b = Math.max(v, 0), amount = Math.max(this.curveAmount, 1e-4);
    return this.curve === 'Exponential' ? b ** amount : b ** (1 / amount);
  }

  applySmoothing(target, dt) {
    if (!this.primed) { this.smoothed = target; this.primed = true; return target; }
    const tau = target > this.smoothed ? this.attack : this.release;
    if (tau <= 0 || dt <= 0) this.smoothed = target;
    else this.smoothed += (1 - Math.exp(-dt / tau)) * (target - this.smoothed);
    return this.smoothed;
  }

  applyGate(v) {
    if (!this.gate) return v;
    const off = Math.min(this.gateOn, this.gateOff), on = Math.max(this.gateOn, this.gateOff);
    if (!this.gatePrimed) { this.gateHigh = v >= 0.5 * (on + off); this.gatePrimed = true; }
    else if (this.gateHigh) { if (v < off) this.gateHigh = false; }
    else if (v >= on) this.gateHigh = true;
    return this.gateHigh ? 1 : 0;
  }
}

// ---- maths chain (MathOp.cs) -------------------------------------------------------------------

export const MATH_OPS = ['Invert', 'Rectify', 'Power', 'Steps', 'Wrap', 'Fold', 'Sine', 'Smooth', 'Threshold',
  'MulSource', 'AddSource', 'SubSource', 'MinSource', 'MaxSource'];
const COMBINE = new Set(['MulSource', 'AddSource', 'SubSource', 'MinSource', 'MaxSource']);
const DEFAULT_AMOUNT = { Power: 2, Steps: 4, Wrap: 2, Fold: 2, Sine: 1, Threshold: 0.5, MulSource: 1, AddSource: 1, SubSource: 1 };

export function applyShape(kind, k, x) {
  switch (kind) {
    case 'Invert': return 1 - x;
    case 'Rectify': return Math.abs(2 * x - 1);
    case 'Power': return Math.max(x, 0) ** Math.max(k, 1e-4);
    case 'Steps': {
      const n = Math.max(2, Math.round(k));
      const i = Math.min(n - 1, Math.trunc(clamp(x, 0, 1) * n));
      return i / (n - 1);
    }
    case 'Wrap': { const t = x * Math.max(k, 1e-4); return t - Math.floor(t); }
    case 'Fold': {
      let t = x * Math.max(k, 1e-4);
      t -= 2 * Math.floor(t * 0.5);
      return t > 1 ? 2 - t : t;
    }
    case 'Sine': return 0.5 + 0.5 * Math.sin(x * TAU * k);
    case 'Smooth': { const c = clamp(x, 0, 1); return c * c * (3 - 2 * c); }
    case 'Threshold': return x >= k ? 1 : 0;
    default: return x;
  }
}

// op: { kind, amount, other, enabled }. get(address) -> value or undefined.
export function applyOp(op, x, get) {
  if (!op.enabled) return x;
  if (COMBINE.has(op.kind)) {
    const y = op.other ? get(op.other) : undefined;
    if (y === undefined) return x;
    const k = op.amount;
    switch (op.kind) {
      case 'MulSource': return x * (1 - k + k * y);
      case 'AddSource': return x + k * y;
      case 'SubSource': return x - k * y;
      case 'MinSource': return Math.min(x, y);
      case 'MaxSource': return Math.max(x, y);
    }
  }
  return applyShape(op.kind, op.amount, x);
}

// ---- built-in LFOs (WaveformBank.cs) -----------------------------------------------------------

export const LFO_MIN_RATE = 0.01, LFO_MAX_RATE = 8;

export class Waveforms {
  constructor(random = Math.random) {
    this.random = random;
    this.slots = [
      { address: 'lfo/sine', shape: 'sine', rate: 0.25 },
      { address: 'lfo/triangle', shape: 'triangle', rate: 0.25 },
      { address: 'lfo/saw', shape: 'saw', rate: 0.25 },
      { address: 'lfo/square', shape: 'square', rate: 0.5 },
      { address: 'lfo/random', shape: 'random', rate: 1 },
    ].map((s) => ({ ...s, phase: 0, from: 0.5, to: 0.5, last: 0 }));
    this.byAddress = new Map(this.slots.map((s) => [s.address, s]));
  }

  static isPeriodic(address) { return address.startsWith('lfo/') && address !== 'lfo/random'; }

  static shapeAt(s, p) {
    switch (s.shape) {
      case 'sine': return 0.5 + 0.5 * Math.sin(p * TAU);
      case 'triangle': return 1 - Math.abs(2 * p - 1);
      case 'saw': return p;
      case 'square': return p < 0.5 ? 1 : 0;
      case 'random': return s.from + (s.to - s.from) * p;
      default: return 0;
    }
  }

  tick(dt) {
    dt = Math.max(0, dt);
    for (const s of this.slots) {
      let phase = s.phase + dt * clamp(s.rate, LFO_MIN_RATE, LFO_MAX_RATE);
      if (s.shape === 'random') {
        while (phase >= 1) { phase -= 1; s.from = s.to; s.to = this.random(); }
      } else phase -= Math.floor(phase);
      s.phase = phase;
      s.last = Waveforms.shapeAt(s, phase);
    }
  }

  get(address) { return this.byAddress.get(address)?.last; }

  phased(address, offset) {
    const s = this.byAddress.get(address);
    if (!s || !Waveforms.isPeriodic(address)) return undefined;
    const w = s.phase + offset;
    return Waveforms.shapeAt(s, w - Math.floor(w));
  }
}

// ---- sources: OSC values plus the LFOs (LatchedState.cs) ---------------------------------------

export const isPhaseRamp = (a) => a.endsWith('/song/beat') || a.endsWith('/song/bar');

// vals: Map address -> newest OSC value (a Router's vals). lfo: Waveforms.
export function sources(vals, lfo) {
  const get = (a) => lfo.get(a) ?? vals.get(a);
  return {
    get,
    // The source read `offset` cycles further along, or undefined if it has no phase (or no value yet).
    phased(a, offset) {
      const p = lfo.phased(a, offset);
      if (p !== undefined) return p;
      if (isPhaseRamp(a) && vals.has(a)) { const w = vals.get(a) + offset; return w - Math.floor(w); }
      return undefined;
    },
    addresses: () => [...vals.keys(), ...lfo.slots.map((s) => s.address)],
  };
}

// ---- mappings, mixers and the engine (OscMapping.cs, MixerBus.cs, MappingEngine.cs) ------------

export function gainFor(address) {
  if (!address) return 1;
  return address.startsWith(TAP) && (address.endsWith('/rms') || address.endsWith('/peak')) ? 3.5 : 1;
}

export class Mapping {
  constructor(layer, param) {
    this.layer = layer; this.param = param;
    this.source = null; this.bus = null; this.phase = 0; this.autoDiscover = false;
    this.ops = []; this.transform = new ValueTransform();
  }

  // As OscMapping.SetSource: seeds the gain from the address type and clears the smoothing.
  setSource(src) { this.source = src || null; if (this.source) this.transform.gain = gainFor(this.source); this.transform.reset(); }
  // As OscMapping.Rebind: a mixer send keeps its own gain.
  rebind(src) { this.source = src || null; this.transform.reset(); }

  tryAutoDiscover(src) {
    if (this.source) return true;
    const a = src.addresses().find((x) => x.startsWith(TAP) && x.endsWith('/rms'));
    if (a) { this.setSource(a); return true; }
    return false;
  }

  // The value for the param: 0 when unbound or nothing has arrived, as in ReVuzz.
  evaluate(src, dt) {
    if (!this.source) return 0;
    let raw;
    const shifted = this.phase !== 0 ? src.phased(this.source, this.phase) : undefined;
    if (shifted !== undefined) raw = shifted;
    else { raw = src.get(this.source); if (raw === undefined) return 0; }
    for (const op of this.ops) raw = applyOp(op, raw, src.get);
    if (!Number.isFinite(raw)) raw = 0;
    return this.transform.apply(raw, dt);
  }
}

export class MappingEngine {
  constructor() { this.mappings = []; this.mixers = new Map(); }

  // From a .revuzz project's Mappings and Mixers (as ProjectBuilder.BuildEngine). Tolerant: a mapping
  // with no target, a duplicate mixer or an unknown maths op is dropped.
  static fromProject(p) {
    const e = new MappingEngine();
    for (const x of p.Mixers ?? []) {
      const name = String(x?.Name ?? '').trim();
      if (name && !e.mixers.has(name)) e.mixers.set(name, { name, source: x.Source || null });
    }
    for (const m of p.Mappings ?? []) {
      if (!m || !m.TargetLayer || !m.TargetParam) continue;
      const map = new Mapping(String(m.TargetLayer), String(m.TargetParam));
      map.autoDiscover = !!m.AutoDiscover;
      map.bus = m.Bus || null;
      map.phase = Number(m.Phase) || 0;
      if (m.Source) map.setSource(String(m.Source));
      map.transform.configure(m.Transform ?? {});
      for (const o of m.MathOps ?? []) {
        if (!MATH_OPS.includes(o?.Kind)) continue;
        map.ops.push({ kind: o.Kind, amount: Number.isFinite(o.Amount) ? o.Amount : DEFAULT_AMOUNT[o.Kind] ?? 0,
          other: o.Other || null, enabled: o.Enabled !== false });
      }
      e.mappings.push(map);
    }
    e.syncMixers();
    return e;
  }

  // Every send follows its mixer's input; a send whose mixer is gone becomes a direct wire.
  syncMixers() {
    for (const m of this.mappings) {
      if (!m.bus) continue;
      const b = this.mixers.get(m.bus);
      if (!b) { m.bus = null; continue; }
      if (m.source !== b.source) m.rebind(b.source);
    }
  }

  autoDiscoverPending(src) {
    for (const m of this.mappings) if (m.autoDiscover && !m.source) m.tryAutoDiscover(src);
  }

  // Calls apply(layer, param, value) for every bound mapping, in order (later mappings win a shared
  // target). The caller resets params to their bases first, so unmapped params revert.
  evaluate(src, dt, apply) {
    this.syncMixers();
    for (const m of this.mappings) if (m.source) apply(m.layer, m.param, m.evaluate(src, dt));
  }

  // Targets with at least one mapping, as "layer\0param".
  targets() { return new Set(this.mappings.map((m) => `${m.layer}\0${m.param}`)); }
}

// ---- param targets beyond plain floats (Layer.cs) ----------------------------------------------

export const ENABLE_PARAM = '@enabled';

// "uTint@h" -> { name: 'uTint', comp: 0 }; null for a plain param.
export function colorComponent(param) {
  const comp = param.endsWith('@h') ? 0 : param.endsWith('@s') ? 1 : param.endsWith('@v') ? 2 : -1;
  return comp < 0 ? null : { name: param.slice(0, -2), comp };
}

export function rgbToHsv([r, g, b]) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 1e-6) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6; if (h < 0) h += 1;
  }
  return [h, mx <= 1e-6 ? 0 : d / mx, mx];
}

export function hsvToRgb([hue, s, v]) {
  const h = (hue - Math.floor(hue)) * 6, c = v * s, x = c * (1 - Math.abs((h % 2) - 1)), m = v - c;
  const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return [r + m, g + m, b + m];
}

// Set one HSV component of an RGB colour, as Layer.SetColorComponentLive.
export function withComponent(rgb, comp, value) {
  const hsv = rgbToHsv(rgb);
  if (comp === 0) hsv[0] = value - Math.floor(value);
  else hsv[comp] = clamp(value, 0, 1);
  return hsvToRgb(hsv);
}
