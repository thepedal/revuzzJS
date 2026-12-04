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
