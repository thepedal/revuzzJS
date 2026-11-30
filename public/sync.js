// Sound and picture in step for a viewer that is somewhere else. No DOM in here, so the bridge
// (lib/bridge.js) uses the same code and `npm test` covers it.
//
// The bridge puts every OSC datagram and every packet of sound on one timeline, "media time": seconds
// since the sender's sound started (or since the bridge started, while there is no sound). The
// sender page counts the samples it captures, so media time is the sound's own clock, and the bridge
// places each OSC datagram on it from the time it arrived. On /stream a binary frame is
//
//   byte 0       1: an OSC datagram    2: one Opus packet (48 kHz, 20 ms)
//   bytes 1-8    media time, a big-endian float64 of seconds
//   the rest     the datagram or the packet
//
// and a text frame is JSON: the desktop app's state (live.js), or { sync: 1, audio } with audio
// { codec: 'opus', rate, channels, kbps } while sound is being sent and null while it is not.
//
// The viewer plays the sound `delay` seconds after it arrives, on its sound card's clock, and applies
// each datagram when that clock reaches the datagram's media time (Timeline, DataQueue). The network
// can then hold either of them up by anything less than the delay without it showing.

export const KIND_DATA = 1, KIND_AUDIO = 2;

export function stamp(kind, m, payload) {
  const head = Buffer.alloc(9);
  head[0] = kind;
  head.writeDoubleBE(m, 1);
  return Buffer.concat([head, payload]);
}

export const syncMessage = (audio) => JSON.stringify({ sync: 1, audio: audio ?? null });
export const parseSync = (text) => {
  try { const s = JSON.parse(text); return s && s.sync === 1 ? s : null; } catch { return null; }
};

// { kind, m, payload } of a binary frame (an ArrayBuffer), or null.
export function parseFrame(buf) {
  if (!(buf instanceof ArrayBuffer) || buf.byteLength < 10) return null;
  const view = new DataView(buf), kind = view.getUint8(0), m = view.getFloat64(1);
  if ((kind !== KIND_DATA && kind !== KIND_AUDIO) || !Number.isFinite(m)) return null;
  return { kind, m, payload: new Uint8Array(buf, 9) };
}

// Where media time sits on the viewer's own clock (its AudioContext's, in seconds).
//   at(m, now)      when to play what has media time m. The first call sets the mapping so that it
//                   plays `delay` from now. A later one that would play in the past (the network
//                   stalled for longer than the delay) or more than `slack` too far ahead (the
//                   sender started again, or the two clocks drifted apart) sets it afresh.
//   playhead(now)   the media time being played at `now`, or null before anything arrived.
export class Timeline {
  constructor({ delay = 1, slack = 1 } = {}) {
    this.delay = delay; this.slack = slack;
    this.k = null;                 // viewer clock = media time + k
    this.resyncs = 0;
  }
  at(m, now) {
    const lead = this.k === null ? NaN : m + this.k - now;
    if (!(lead >= 0 && lead <= this.delay + this.slack)) {
      if (this.k !== null) this.resyncs++;
      this.k = now + this.delay - m;
    }
    return m + this.k;
  }
  // How far ahead of being played `m` is: the buffer the network has to work with.
  lead(m, now) { return this.k === null ? 0 : m + this.k - now; }
  playhead(now) { return this.k === null ? null : now - this.k; }
}

// Datagrams waiting for their moment, in arrival order (which is time order, give or take the
// sender's trim).
export class DataQueue {
  constructor(max = 5000) { this.items = []; this.max = max; this.dropped = 0; }
  push(m, payload) {
    this.items.push({ m, payload });
    if (this.items.length > this.max) { this.dropped += this.items.length - this.max; this.items.splice(0, this.items.length - this.max); }
  }
  // Hand over everything due by `playhead`, oldest first. Returns how many.
  drain(playhead, fn) {
    let n = 0;
    while (n < this.items.length && this.items[n].m <= playhead) n++;
    for (const it of this.items.splice(0, n)) fn(it.payload, it.m);
    return n;
  }
  clear() { this.items.length = 0; }
  get length() { return this.items.length; }
}

// The sender's side of the clock: when, on this computer's clock (ms), the sound's time zero was.
// Each block of captured sound gives one reading, "now minus the sound so far", which is late by
// however long the block took to get here; the earliest reading of the last few seconds is the
// one with the least hold-up, and following it keeps up with the sound card's drift.
export class BaseEstimator {
  constructor(windowMs = 4000) { this.windowMs = windowMs; this.cur = Infinity; this.prev = Infinity; this.since = null; }
  add(wallMs, mediaSeconds) {
    const reading = wallMs - mediaSeconds * 1000;
    if (this.since === null) this.since = wallMs;
    if (wallMs - this.since > this.windowMs) { this.prev = this.cur; this.cur = Infinity; this.since = wallMs; }
    if (reading < this.cur) this.cur = reading;
    return this.value;
  }
  get value() { return Math.min(this.cur, this.prev); }
}
