// The sender page (send.html), on the computer that runs ReBuzz and the bridge. It captures sound,
// encodes it as Opus with the browser's own encoder, and gives each packet to the bridge's /send
// socket with its place on the sound's own clock: the number of samples captured before it. It
// also tells the bridge when, on this computer's clock, that count started, which is what lets
// the bridge put the OSC data on the same timeline (sync.js).
//
// Sound from:
//   this computer's sound   what the speakers play (Windows). In the desktop app it starts at once;
//                           in a browser it asks for a screen to share, and "share system audio"
//                           must be ticked. Sound that goes straight to an ASIO driver is not in it.
//   an input                a loopback or virtual cable input, an interface's mix input, a microphone
//   test beeps              a beep on every half second of the clock, which is every beat of
//                           `npm run fake -- --bpm 120 --align`: sound and data to check sync with
//
// Whatever the source, it goes through a 48 kHz stereo AudioContext, so the encoder always gets the
// same thing and the meter can listen in.

import { BaseEstimator } from './sync.js';

const RATE = 48000, KBPS = 96;
const $ = (id) => document.getElementById(id);
const key = new URLSearchParams(location.search).get('key') ?? '';
const wall = () => performance.timeOrigin + performance.now();
const STORE = 'revuzzjs.send';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch {}
const save = () => localStorage.setItem(STORE, JSON.stringify({ source: $('source').value, offset: Number($('offset').value) || 0 }));

let run = null;                                    // what is live: { ws, ctx, stream, encoder, reader, timer }
let sent = 0, sentBytes = 0;

function status(text, cls = '') { $('status').textContent = text; $('status').className = cls; }

async function listSources() {
  const opts = [new Option("this computer's sound (what the speakers play)", 'system')];
  try {
    for (const d of await navigator.mediaDevices.enumerateDevices())
      if (d.kind === 'audioinput' && d.deviceId) opts.push(new Option(`input: ${d.label || 'audio input (name shown once allowed)'}`, `in:${d.deviceId}`));
  } catch {}
  opts.push(new Option('test beeps, 120 bpm (with: npm run fake -- --bpm 120 --align)', 'beeps'));
  const want = run ? $('source').value : saved.source;
  $('source').replaceChildren(...opts);
  if (opts.some((o) => o.value === want)) $('source').value = want;
}

const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 };

// A node carrying the chosen sound, plus the stream behind it (to stop later).
async function openSource(ctx, which) {
  if (which === 'beeps') {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const osc = ctx.createOscillator();
    osc.frequency.value = 880;
    osc.connect(gain);
    osc.start();
    // A 50 ms beep on every half second of this computer's clock, scheduled a little ahead.
    let next = Math.ceil(wall() / 500) * 500;
    const plan = () => {
      while (next - wall() < 400) {
        const at = ctx.currentTime + (next - wall()) / 1000;
        if (at > ctx.currentTime) {
          gain.gain.setValueAtTime(next % 2000 === 0 ? 0.5 : 0.25, at);
          gain.gain.setValueAtTime(0, at + 0.05);
        }
        next += 500;
      }
    };
    plan();
    return { node: gain, stop: () => { osc.stop(); }, plan };
  }
  let stream;
  if (which === 'system') {
    // The desktop app answers this itself with the whole system's sound; a browser shows its picker.
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: RAW, systemAudio: 'include' });
    for (const t of stream.getVideoTracks()) { t.stop(); stream.removeTrack(t); }
    if (!stream.getAudioTracks().length) throw new Error('no sound came with that. In a browser, tick "Also share system audio" and pick the entire screen.');
  } else {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { ...RAW, deviceId: { exact: which.slice(3) } } });
  }
  return { node: ctx.createMediaStreamSource(stream), stop: () => stream.getTracks().forEach((t) => t.stop()) };
}

async function start() {
  if (!('AudioEncoder' in window) || !('MediaStreamTrackProcessor' in window)) throw new Error('this browser cannot encode sound (it needs the desktop app, or Chrome or Edge on http://localhost)');
  const r = run = { stopped: false };
  r.ws = new WebSocket(`ws://${location.host}/send?key=${encodeURIComponent(key)}`);
  r.ws.binaryType = 'arraybuffer';
  await new Promise((resolve, reject) => {
    r.ws.onopen = resolve;
    r.ws.onerror = () => reject(new Error('the bridge did not let this page in. Open it from the app, or from the address `npm start` prints (it carries a key).'));
  });
  r.ws.onclose = (e) => { if (!r.stopped) stop(e.code === 4000 ? 'another sender page took over' : 'the bridge went away'); };

  r.ctx = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
  await r.ctx.resume();
  r.source = await openSource(r.ctx, $('source').value);
  const analyser = r.ctx.createAnalyser();
  analyser.fftSize = 1024;
  const dest = new MediaStreamAudioDestinationNode(r.ctx, { channelCount: 2, channelCountMode: 'explicit' });
  r.source.node.connect(analyser);
  r.source.node.connect(dest);

  let est = new BaseEstimator(2000), settled = false;
  let samples = 0, lastBase = 0;
  r.encoder = new AudioEncoder({
    output: (chunk) => {
      if (r.ws.readyState !== 1) return;
      const frame = new Uint8Array(8 + chunk.byteLength);
      new DataView(frame.buffer).setFloat64(0, chunk.timestamp / 1e6);
      chunk.copyTo(frame.subarray(8));
      r.ws.send(frame);
      sent++; sentBytes += chunk.byteLength;
    },
    error: (e) => stop(`encoder: ${e.message}`),
  });
  r.encoder.configure({ codec: 'opus', sampleRate: RATE, numberOfChannels: 2, bitrate: KBPS * 1000 });
  const offset = () => (Number($('offset').value) || 0) / 1000;
  const tell = (extra = {}) => { if (r.ws.readyState === 1) r.ws.send(JSON.stringify({ base: est.value, offset: offset(), ...extra })); };

  // Sound in, in blocks. Each is given its place on the sample count before it is encoded, so a
  // packet's timestamp is the count of samples before it whatever the capture's own stamps say.
  r.reader = new MediaStreamTrackProcessor({ track: dest.stream.getAudioTracks()[0] }).readable.getReader();
  (async () => {
    let told = false;
    for (;;) {
      const { value: block, done } = await r.reader.read().catch(() => ({ done: true }));
      if (done || r.stopped) { block?.close(); break; }
      const n = block.numberOfFrames, ch = block.numberOfChannels;
      const data = new Float32Array(n * 2);
      block.copyTo(data.subarray(0, n), { planeIndex: 0, format: 'f32-planar' });
      block.copyTo(data.subarray(n), { planeIndex: Math.min(1, ch - 1), format: 'f32-planar' });
      block.close();
      samples += n;
      // A capture starts with a burst of blocks that says nothing about the clock: start the
      // estimate again once it has settled.
      if (!settled && samples > RATE * 1.5) { settled = true; est = new BaseEstimator(2000); }
      est.add(wall(), samples / RATE);                       // this block ended about now
      if (!told) { told = true; tell({ audio: { codec: 'opus', rate: RATE, channels: 2, kbps: KBPS } }); lastBase = wall(); }
      else if (wall() - lastBase > 500) { tell(); lastBase = wall(); }
      r.encoder.encode(new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2,
        timestamp: Math.round((samples - n) / RATE * 1e6), data }));
    }
  })();

  const buf = new Float32Array(analyser.fftSize);
  r.timer = setInterval(() => {
    r.source.plan?.();
    analyser.getFloatTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v));
    $('level').style.width = `${Math.min(100, Math.sqrt(peak) * 100)}%`;
  }, 100);
  r.report = setInterval(() => {
    status(`sending · ${(sentBytes * 8 / 1000).toFixed(0)} kb/s Opus · ${sent} packets/s`, 'ok');
    sent = sentBytes = 0;
  }, 1000);
  $('go').textContent = 'Stop'; $('go').classList.add('stop');
  $('source').disabled = true;
  status('sending…', 'ok');
  listSources();                                              // input names are known once one was allowed
}

function stop(why = '') {
  const r = run;
  if (!r) return;
  run = null; r.stopped = true;
  clearInterval(r.timer); clearInterval(r.report);
  try { if (r.ws?.readyState === 1) r.ws.send(JSON.stringify({ audio: null })); } catch {}
  try { r.reader?.cancel(); } catch {}
  try { if (r.encoder?.state !== 'closed') r.encoder?.close(); } catch {}
  try { r.source?.stop(); } catch {}
  r.ctx?.close();
  r.ws?.close();
  $('go').textContent = 'Start'; $('go').classList.remove('stop');
  $('source').disabled = false;
  $('level').style.width = '0';
  status(why ? `stopped: ${why}` : 'not sending', why ? 'bad' : '');
}

$('go').onclick = async () => {
  if (run) { stop(); return; }
  $('go').disabled = true;
  save();
  try { await start(); }
  catch (e) { stop(e.name === 'NotAllowedError' ? 'the sound was not allowed, or the picker was closed' : e.message); }
  $('go').disabled = false;
};
$('offset').value = Number(saved.offset) || 0;
$('offset').onchange = save;
$('source').onchange = save;
$('watchUrl').innerHTML = `Viewers open <code>http://&lt;this computer&gt;:${location.port || 80}/watch</code> and click once for sound.`;
navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (!run) listSources(); });
await listSources();
window.revuzzjsSend = { start: () => $('go').click(), running: () => !!run };
if (new URLSearchParams(location.search).get('auto') === '1') $('go').click();   // needs a page that may start sound unasked (the app, tests)
