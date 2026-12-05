// The performance readout: how fast frames are coming, how many were missed, and how long the
// graphics card spends on each part of a frame. No DOM or three.js here, so `npm test` covers it.
//
//   const frames = new FrameStats();
//   frames.add(now)                    every frame, with performance.now()
//   frames.read()                      { fps, ms, worst, dropped, refresh } over the last two seconds
//
//   const gpu = createGpuTimer(gl);    null where the browser has no timer queries
//   gpu.begin('plasma'); ...draw...    one part at a time: begin() closes the part before it
//   gpu.end();
//   gpu.poll()                         once a frame: takes in the results that have come back
//   gpu.ms('plasma')                   milliseconds, smoothed over a few frames (undefined: none yet)
//
// GPU times come from EXT_disjoint_timer_query_webgl2, which desktop Chromium has. They arrive a
// frame or two late and are rounded by the browser, so they are for comparing layers, not for
// counting microseconds.

const SPAN = 2000;                       // ms of history the readout looks at

export class FrameStats {
  constructor(span = SPAN) { this.span = span; this.times = []; this.gaps = []; this.last = null; }

  add(now) {
    if (this.last !== null) {
      const gap = now - this.last;
      if (gap > 0) { this.times.push(now); this.gaps.push(gap); }
    }
    this.last = now;
    let n = 0;
    while (n < this.times.length - 1 && now - this.times[n] > this.span) n++;
    if (n) { this.times.splice(0, n); this.gaps.splice(0, n); }
  }

  // After a pause that isn't a slow frame (a hidden tab, a project loading): start counting afresh.
  reset() { this.times.length = 0; this.gaps.length = 0; this.last = null; }

  read() {
    const g = this.gaps;
    if (!g.length) return { fps: 0, ms: 0, worst: 0, dropped: 0, refresh: 0 };
    const sum = g.reduce((a, b) => a + b, 0), ms = sum / g.length;
    // The display's own frame time: the quick end of what was seen. A frame that took about twice
    // that long missed one refresh, three times two, and so on.
    const sorted = [...g].sort((a, b) => a - b);
    const refresh = sorted[Math.floor(sorted.length * 0.1)];
    let dropped = 0;
    for (const x of g) dropped += Math.max(0, Math.round(x / refresh) - 1);
    return { fps: 1000 / ms, ms, worst: sorted[sorted.length - 1], dropped, refresh };
  }
}

const TIME_ELAPSED = 0x88BF, GPU_DISJOINT = 0x8FBB, QUERY_RESULT = 0x8866, QUERY_RESULT_AVAILABLE = 0x8867;
const EASE = 0.2;                        // how much of each new reading goes into the smoothed one
const MAX_PENDING = 600;                 // results that never come back (a lost context) are let go

export function createGpuTimer(gl) {
  const ext = gl.getExtension?.('EXT_disjoint_timer_query_webgl2');
  if (!ext || !gl.createQuery) return null;
  const pool = [], pending = [], smoothed = new Map(), seen = new Map();
  let open = null, frame = 0;

  function end() {
    if (!open) return;
    gl.endQuery(TIME_ELAPSED);
    pending.push(open);
    open = null;
  }

  return {
    begin(label) {
      end();
      const query = pool.pop() ?? gl.createQuery();
      if (!query) return;
      gl.beginQuery(TIME_ELAPSED, query);
      open = { query, label, frame };
    },
    end,
    // Take in what has come back, oldest first. A "disjoint" (the GPU was interrupted: another
    // program, a power state change) spoils everything that was waiting.
    poll() {
      end();
      frame++;
      if (gl.getParameter(GPU_DISJOINT)) {
        for (const p of pending) pool.push(p.query);
        pending.length = 0;
        return;
      }
      // Parts with the same name in one frame add up; each frame's sum is then eased in by itself.
      let sums = new Map(), of = -1;
      const flush = () => {
        for (const [label, ms] of sums) {
          const was = smoothed.get(label);
          smoothed.set(label, was === undefined ? ms : was + EASE * (ms - was));
          seen.set(label, frame);
        }
        sums = new Map();
      };
      while (pending.length && gl.getQueryParameter(pending[0].query, QUERY_RESULT_AVAILABLE)) {
        const p = pending.shift();
        if (p.frame !== of) { flush(); of = p.frame; }
        sums.set(p.label, (sums.get(p.label) ?? 0) + gl.getQueryParameter(p.query, QUERY_RESULT) / 1e6);
        pool.push(p.query);
      }
      flush();
      while (pending.length > MAX_PENDING) gl.deleteQuery(pending.shift().query);
      // A part that hasn't been drawn for a while (a layer switched off) stops being reported.
      for (const [label, at] of seen) if (frame - at > 120) { seen.delete(label); smoothed.delete(label); }
    },
    ms: (label) => smoothed.get(label),
    get waiting() { return pending.length; },
    dispose() {
      end();
      for (const p of pending) gl.deleteQuery(p.query);
      for (const q of pool) gl.deleteQuery(q);
      pending.length = pool.length = 0;
      smoothed.clear(); seen.clear();
    },
  };
}

// "59.9 fps · 16.7 ms · 2 missed": one line for the panel.
export function frameText(r) {
  if (!r || !r.fps) return 'no frames yet';
  return `${r.fps >= 99.5 ? r.fps.toFixed(0) : r.fps.toFixed(1)} fps · ${r.ms.toFixed(1)} ms` +
    (r.dropped ? ` · ${r.dropped} missed` : '');
}
export const msText = (ms) => (ms === undefined || ms === null ? '' : ms >= 10 ? `${ms.toFixed(0)} ms` : `${ms.toFixed(1)} ms`);

// Holding the frame rate by drawing fewer pixels. Every frame it is told how the last one went, and
// it answers with the scale to draw at: 1 is the detail asked for, less is each side that much shorter.
//
//   const governor = new DetailGovernor({ budget: 1000 / 60 });
//   const scale = governor.sample(now, gpuMs, frameMs);   // gpuMs: undefined where there is no GPU timer
//
// With GPU times it knows how much room there is, and goes straight to the scale that should fill
// most of a frame's time (cost goes with the pixel count, the square of the scale). Without them it
// only sees frames arriving late, so it steps down while they are, and now and then tries a step back
// up, waiting longer each time that turns out to be too much.
export class DetailGovernor {
  constructor({ budget = 1000 / 60, min = 0.35, every = 1000, settle = 700 } = {}) {
    Object.assign(this, { budget, min, every, settle });
    this.scale = 1;
    this.since = null; this.n = 0; this.gpuSum = 0; this.gpuN = 0; this.frameSum = 0;
    this.quietUntil = 0;                 // readings before this are from before the last change
    this.probeWait = 4000; this.nextProbe = null; this.probedFrom = null;
    // The way down so far, [{ scale, frame }], and what follows when it turns out not to help:
    // trouble is left alone until restUntil (longer each time), unless frames get clearly worse than restFrame.
    this.trail = []; this.restFor = 30000; this.restUntil = 0; this.restFrame = Infinity;
  }

  // The most detail on the way down whose frames were about as quick as they are now, once the
  // pixels have been halved below it (or the floor reached) for nothing: undefined while going
  // down is still buying something. With vsync a frame is late or it isn't, so one step may show
  // nothing; half the pixels showing nothing means the picture's size is not what frames wait for
  // (the display, the window manager, another program, a card that slows down when it has less to do).
  knee(frame) {
    // "About as quick" is judged by how far over a frame's time each was, not by the whole frame
    // time: from 18 ms to 17 is most of the way to 16.7, though it is only a few percent.
    const over = Math.max(0, frame - this.budget);
    const best = this.trail.find((t) => t.frame - this.budget <= 2 * over + 0.3);
    if (!best || best.scale <= this.scale) return undefined;
    return this.scale <= 0.72 * best.scale || this.scale === this.min ? best.scale : undefined;
  }

  // Less detail was tried and brought nothing, and trouble is being left alone for now.
  resting(now) { return now < this.restUntil; }

  sample(now, gpuMs, frameMs) {
    if (now < this.quietUntil) { this.since = null; return this.scale; }
    if (this.since === null) { this.since = now; this.n = this.gpuSum = this.gpuN = this.frameSum = 0; }
    this.n++; this.frameSum += frameMs;
    if (gpuMs !== undefined) { this.gpuSum += gpuMs; this.gpuN++; }
    if (now - this.since < this.every || this.n < 5) return this.scale;
    const gpu = this.gpuN ? this.gpuSum / this.gpuN : undefined, frame = this.frameSum / this.n;
    this.since = null;
    let next = this.scale;
    const load = gpu === undefined ? undefined : gpu / this.budget;
    const heavy = load > 0.9, late = frame > 1.12 * this.budget, probed = this.probedFrom;
    this.probedFrom = null;
    const resting = now < this.restUntil && frame < 1.25 * this.restFrame;
    if ((heavy || late) && !resting) {
      if (probed !== null) {
        // Trouble right after a step up: that step was too much, so wait twice as long before the next.
        next = probed; this.probeWait = Math.min(60000, this.probeWait * 2);
      } else {
        if (this.trail.at(-1)?.scale !== this.scale) this.trail.push({ scale: this.scale, frame });
        const knee = this.knee(frame);
        if (knee !== undefined) {
          next = knee; this.trail = [];
          this.restUntil = now + this.restFor; this.restFor = Math.min(600000, this.restFor * 2); this.restFrame = frame;
        } else next = this.scale * (heavy ? Math.max(0.7, Math.sqrt(0.8 / load)) : 0.85);
      }
      // Late with a GPU time that fits, or none to go by: the way back up is by trial, not by GPU time.
      if (!heavy || probed !== null) this.nextProbe = now + this.probeWait;
    } else if (!heavy && !late && this.scale < 1) {
      if (probed !== null) this.trail = [];                   // a step up that held: the way down is history
      // Back up. With GPU times and no trouble on the way down, straight to what they say fits;
      // otherwise a step at a time, now and then.
      if (load !== undefined && this.nextProbe === null) { if (load < 0.55) next = this.scale * Math.min(1.2, Math.sqrt(0.75 / load)); }
      else if (load === undefined || load < 0.8) {
        this.nextProbe ??= now + this.probeWait;
        if (now >= this.nextProbe) {
          this.probedFrom = this.scale; this.nextProbe = now + this.probeWait;
          next = this.scale * (load === undefined ? 1.1 : Math.min(1.1, Math.sqrt(0.88 / load)));
        }
      }
    }
    next = Math.min(1, Math.max(this.min, next));
    // A change too small to be worth new buffers, unless it reaches one of the ends.
    if (next !== 1 && next !== this.min && Math.abs(next - this.scale) / this.scale < 0.04) { this.probedFrom = null; return this.scale; }
    if (next !== this.scale) { this.scale = next; this.quietUntil = now + this.settle; }
    if (this.scale === 1 && this.probedFrom === null) { this.trail = []; if (gpu !== undefined) this.nextProbe = null; }
    return this.scale;
  }
}
