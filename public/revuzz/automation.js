// ReVuzz's keyframe automation (Mapping/AutomationTrack.cs and AutomationEngine.cs, ReVuzz 2.14.4):
// a project's Automation list holds one curve per (layer, param), sampled by song position in beats.
// No DOM or three.js here, so it can be unit tested.
//
// A track's value goes to the same targets a mapping's does (a float param, @enabled, a colour
// component), with no transform: the keys are the values. Tracks run after the mappings each frame,
// so a keyframed param wins over a mapping on it.

const INTERP = { hold: 'hold', linear: 'linear', smooth: 'smooth' };

export class AutomationTrack {
  constructor(layer, param) {
    this.layer = layer; this.param = param;
    this.interp = 'smooth';
    this.loopBeats = 0;            // 0: a timeline that holds at its ends; > 0: repeats every N beats
    this.keys = [];                // { beat, value }, sorted by beat
  }

  // Insert a key in beat order; a key at (nearly) the same beat is replaced.
  addKey(beat, value) {
    const k = this.keys;
    for (let i = 0; i < k.length; i++) {
      if (Math.abs(k[i].beat - beat) < 1e-3) { k[i] = { beat, value }; return; }
      if (k[i].beat > beat) { k.splice(i, 0, { beat, value }); return; }
    }
    k.push({ beat, value });
  }

  // The value at a song position, or undefined for a track with no keys.
  sample(beats) {
    const k = this.keys, n = k.length;
    if (n === 0) return undefined;
    if (n === 1) return k[0].value;
    const loop = this.loopBeats > 1e-3;
    const pos = loop ? beats - Math.floor(beats / this.loopBeats) * this.loopBeats : beats;
    if (!loop) {
      if (pos <= k[0].beat) return k[0].value;
      if (pos >= k[n - 1].beat) return k[n - 1].value;
    }
    for (let i = 0; i < n - 1; i++) {
      const a = k[i], b = k[i + 1];
      if (pos >= a.beat && pos <= b.beat) {
        const span = b.beat - a.beat;
        return this.blend(a.value, b.value, span > 1e-6 ? (pos - a.beat) / span : 0);
      }
    }
    // The loop's seam: from the last key round to the first.
    if (loop) {
      const a = k[n - 1], b = k[0];
      const span = (this.loopBeats - a.beat) + b.beat;
      const t = span > 1e-6 ? (pos >= a.beat ? pos - a.beat : (this.loopBeats - a.beat) + pos) / span : 0;
      return this.blend(a.value, b.value, t);
    }
    return k[n - 1].value;
  }

  blend(av, bv, t) {
    if (this.interp === 'hold') return av;
    t = Math.min(1, Math.max(0, t));
    if (this.interp === 'smooth') t = t * t * (3 - 2 * t);
    return av + (bv - av) * t;
  }
}

export class AutomationEngine {
  constructor() { this.tracks = []; }

  // From a parsed .revuzz project (ProjectBuilder.BuildAutomation). A track or key that isn't in
  // ReVuzz's shape is left out.
  static fromProject(project) {
    const e = new AutomationEngine();
    for (const t of Array.isArray(project?.Automation) ? project.Automation : []) {
      if (!t || typeof t !== 'object' || typeof t.TargetLayer !== 'string' || typeof t.TargetParam !== 'string') continue;
      const track = new AutomationTrack(t.TargetLayer, t.TargetParam);
      track.interp = INTERP[String(t.Interp ?? 'Smooth').toLowerCase()] ?? 'smooth';
      track.loopBeats = Number.isFinite(t.LoopBeats) ? t.LoopBeats : 0;
      for (const k of Array.isArray(t.Keys) ? t.Keys : []) {
        if (Number.isFinite(k?.Beat) && Number.isFinite(k?.Value)) track.addKey(k.Beat, k.Value);
      }
      e.tracks.push(track);
    }
    return e;
  }

  // "layer\0param" of every track that has keys.
  targets() { return new Set(this.tracks.filter((t) => t.keys.length).map((t) => `${t.layer}\0${t.param}`)); }

  evaluate(beats, apply) {
    for (const t of this.tracks) {
      const v = t.sample(beats);
      if (v !== undefined) apply(t.layer, t.param, v);
    }
  }
}
