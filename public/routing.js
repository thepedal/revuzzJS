// Values latched from the OSC stream, plus the routing of sources to visual targets.
// A port of the routing model in pedal-osc/receiver/shader.py. No DOM or three.js here,
// so it can be unit tested in Node.

export const SONG = '/rebuzz/song/';
export const TAP = '/rebuzz/tap/';
export const PARAM = '/rebuzz/param/';

export const TARGETS = ['BRIGHT', 'SIZE', 'HUE', 'RING', 'WARP', 'FLASH'];
export const TARGET_HELP = {
  BRIGHT: 'background brightness', SIZE: 'centre disc radius', HUE: 'colour',
  RING: 'expanding ring radius', WARP: 'radial ripple distortion', FLASH: 'disc brightness pulse',
};

// Structural addresses: shown in the status line, not offered as routable sources.
const SKIP = new Set(['/rebuzz/v', SONG + 'bpm', SONG + 'playing', SONG + 'beatsperbar']);

const isTap = (suffix) => (a) => a.startsWith(TAP) && a.endsWith(suffix);
// Preference order per target; first predicate with an available source wins.
const DEFAULTS = {
  BRIGHT: [isTap('/rms')],
  SIZE: [isTap('/rms')],
  FLASH: [isTap('/onset'), (a) => a === SONG + 'beat'],
  RING: [(a) => a === SONG + 'bar'],
  HUE: [(a) => a.startsWith(PARAM)],
  WARP: [(a) => a.startsWith(PARAM)],
};

// Tap levels are small (a loud mix reads ~0.25); everything else is already 0..1.
export const defaultGain = (a) => (a.startsWith(TAP) ? 3.5 : 1.0);

export function short(a) {
  if (!a) return '';
  if (a.startsWith(PARAM)) return a.slice(PARAM.length);
  if (a.startsWith(TAP)) return 'tap ' + a.slice(TAP.length);
  if (a.startsWith(SONG)) return 'song ' + a.slice(SONG.length);
  return a;
}

export class Router {
  constructor(saved) {
    this.vals = new Map();       // address -> newest value
    this.sources = [];           // routable addresses in first-seen order
    this.lastRx = 0;
    this.smooth = true;
    // manual = the user chose (or cleared) this target, so auto-routing leaves it alone.
    this.route = Object.fromEntries(TARGETS.map((t) => [t, { src: null, gain: 1, shown: 0, manual: false }]));
    if (saved) this.load(saved);
  }

  onMessage(address, args, now) {
    const v = Number(args[0]);
    if (!Number.isFinite(v)) return false;
    this.vals.set(address, v);
    this.lastRx = now;
    if (!SKIP.has(address) && !this.sources.includes(address)) {
      this.sources.push(address);
      this.autoroute();
      return true;               // a new source appeared
    }
    return false;
  }

  autoroute() {
    for (const t of TARGETS) {
      const r = this.route[t];
      if (r.src !== null || r.manual) continue;
      const taken = new Set(TARGETS.map((x) => this.route[x].src).filter(Boolean));
      let chosen = null;
      for (const pred of DEFAULTS[t] || []) {
        // SIZE may share BRIGHT's tap; otherwise prefer a source nothing else uses.
        chosen = this.sources.find((a) => pred(a) && (!taken.has(a) || t === 'SIZE')) || null;
        if (chosen) break;
      }
      if (chosen) { r.src = chosen; r.gain = defaultGain(chosen); }
    }
  }

  setSource(t, src) {
    const r = this.route[t];
    r.src = src || null; r.manual = true;
    if (src) r.gain = defaultGain(src);
  }

  cycle(t, step) {
    if (!this.sources.length) return;
    const i = this.sources.indexOf(this.route[t].src);
    const n = this.sources.length;
    this.setSource(t, this.sources[(((i < 0 ? (step > 0 ? -1 : 0) : i) + step) % n + n) % n]);
  }

  scaleGain(t, f) { const r = this.route[t]; r.gain = Math.min(64, Math.max(0.05, r.gain * f)); }

  reset() {
    for (const t of TARGETS) Object.assign(this.route[t], { src: null, gain: 1, manual: false });
    this.autoroute();
  }

  get stale() { return this.lastRx === 0 || performance.now() - this.lastRx > 1000; }
  get haveSong() { for (const k of this.vals.keys()) if (k.startsWith(SONG)) return true; return false; }

  // Advance the displayed value of every target one frame. Returns { BRIGHT: 0..1, ... }.
  step() {
    const stale = this.stale, out = {};
    for (const t of TARGETS) {
      const r = this.route[t];
      let target = 0;
      if (r.src && !stale) target = Math.min(1, Math.max(0, (this.vals.get(r.src) ?? 0) * r.gain));
      if (this.smooth) r.shown += (target > r.shown ? 0.55 : 0.14) * (target - r.shown);
      else r.shown = target;
      out[t] = r.shown;
    }
    return out;
  }

  save() {
    return { smooth: this.smooth,
      route: Object.fromEntries(TARGETS.map((t) => {
        const { src, gain, manual } = this.route[t]; return [t, { src, gain, manual }]; })) };
  }

  load(s) {
    if (typeof s.smooth === 'boolean') this.smooth = s.smooth;
    for (const t of TARGETS) {
      const r = s.route?.[t];
      if (!r) continue;
      // A saved source that is not on the wire yet stays routed; it lights up when it arrives.
      Object.assign(this.route[t], { src: r.src ?? null, gain: Number(r.gain) || 1, manual: !!r.manual });
    }
  }
}
