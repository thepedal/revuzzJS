// The /watch page: a viewer who is somewhere else. It takes the bridge's /stream (sync.js), plays
// the sound a moment late on purpose, and hands each OSC datagram over when the sound reaches the
// time it was stamped with, so the picture this browser draws moves with what it hears.
//
//   const watch = createWatch({ onData(bytes), onText(text), onStatus(text, cls) });
//   watch.tick()    every frame, before the scene is drawn: hands over the datagrams that are due
//
// Browsers only let a page make sound after a click, so until then the datagrams are applied as
// they arrive (a silent, live picture) under a "click for sound" card.
//
//   ?delay=1.0   seconds the sound is held back; more rides out a worse connection
//   ?hud=0       no status line
//
// The sound is Opus, decoded here by opus-decoder (vendor/opus-decoder.min.js, WebAssembly) rather
// than the browser's own decoder, which pages served over plain http on a network don't get.

import { KIND_AUDIO, parseFrame, parseSync, Timeline, DataQueue } from './sync.js';

const RATE = 48000;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = Object.assign(document.createElement('script'), { src, onload: resolve, onerror: () => reject(new Error(`could not load ${src}`)) });
    document.head.append(s);
  });
}

export function createWatch({ onData, onText, onStatus = () => {} }) {
  const q = new URLSearchParams(location.search);
  const delay = Math.max(0.2, Math.min(10, Number(q.get('delay')) || 1));
  const timeline = new Timeline({ delay });
  const queue = new DataQueue();
  const ctx = new AudioContext({ sampleRate: RATE, latencyHint: 'playback' });
  const out = ctx.createGain();
  out.connect(ctx.destination);
  let decoder = null, audio = null, lastAudio = -Infinity, lead = 0, connected = false;
  let packets = 0;
  const api = { probe: null };                                // probe(kind, mediaTime, data): for tests and measuring

  // ---- the card and the status line -----------------------------------------------------------
  const card = Object.assign(document.createElement('button'), { id: 'watchStart', textContent: 'Click for sound, in step with the picture' });
  const hud = Object.assign(document.createElement('div'), { id: 'watchHud' });
  hud.hidden = q.get('hud') === '0';
  document.body.append(card, hud);
  const running = () => ctx.state === 'running';
  card.onclick = async () => {
    card.textContent = 'starting…';
    try {
      await ctx.resume();
      if (!decoder) {
        await loadScript('vendor/opus-decoder.min.js');
        const d = new window['opus-decoder'].OpusDecoder({ channels: 2 });
        await d.ready;
        decoder = d;
      }
      queue.clear();                                         // from here on the sound's clock decides
      card.hidden = true;
    } catch (e) { card.textContent = `No sound: ${e.message}. Click to try again.`; }
  };
  ctx.onstatechange = () => { if (!running()) { card.hidden = false; card.textContent = 'Click for sound, in step with the picture'; } };

  // ---- the stream -----------------------------------------------------------------------------
  function playPacket(m, bytes) {
    packets++;
    const now = ctx.currentTime;
    const before = timeline.resyncs;
    const when = timeline.at(m, now);
    if (timeline.resyncs !== before) queue.clear();           // another timeline: what is waiting belongs to the old one
    lastAudio = now;
    lead = when - now;
    let pcm;
    try { pcm = decoder.decodeFrame(bytes); } catch { return; }
    const n = pcm.samplesDecoded;
    if (!n) return;
    api.probe?.('audio', m, pcm.channelData[0]);
    const buf = ctx.createBuffer(2, n, RATE);
    buf.copyToChannel(pcm.channelData[0], 0);
    buf.copyToChannel(pcm.channelData[1] ?? pcm.channelData[0], 1);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(out);
    src.start(when);
  }

  function onFrame(data) {
    const f = parseFrame(data);
    if (!f) return;
    if (!running() || !decoder) {                             // no sound yet: a live picture
      if (f.kind !== KIND_AUDIO) onData(f.payload);
      return;
    }
    if (f.kind === KIND_AUDIO) { playPacket(f.m, f.payload); return; }
    // With no sound coming the datagrams keep the time themselves, still a delay behind.
    if (ctx.currentTime - lastAudio > 1.5) { timeline.at(f.m, ctx.currentTime); lead = timeline.lead(f.m, ctx.currentTime); }
    queue.push(f.m, f.payload.slice());
  }

  function connect() {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/stream`);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => { connected = true; onStatus('connected, waiting for OSC', 'warn'); };
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') { onFrame(e.data); return; }
      const s = parseSync(e.data);
      if (s) audio = s.audio; else onText(e.data);
    };
    ws.onclose = () => { connected = false; onStatus('bridge offline, retrying…', 'bad'); setTimeout(connect, 1000); };
  }
  connect();

  setInterval(() => {
    const sound = audio ? `sound ${audio.kbps} kb/s` : 'no sound is being sent';
    hud.textContent = !connected ? 'offline, retrying…'
      : !running() || !decoder ? `live picture, no sound yet · ${sound}`
      : `${audio && ctx.currentTime - lastAudio < 1.5 ? 'sound and picture in step' : 'picture only'} · ${sound} · ` +
        `${lead.toFixed(2)} s behind · ${timeline.resyncs} resync${timeline.resyncs === 1 ? '' : 's'}`;
  }, 500);

  return Object.assign(api, {
    timeline, queue,
    tick() {
      if (!running() || !decoder) return;
      // What is heard now left the mixer one output latency ago.
      const playhead = timeline.playhead(ctx.currentTime - (ctx.outputLatency || 0));
      if (playhead !== null) queue.drain(playhead, (bytes, m) => { api.probe?.('data', m, bytes); onData(bytes); });
    },
    stats: () => ({ running: running(), audio, packets, lead, resyncs: timeline.resyncs, queued: queue.length, playhead: timeline.playhead(ctx.currentTime) }),
  });
}
