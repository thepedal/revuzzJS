// "Getting started" in the control window: the four things that have to be true before there is a
// picture that moves, each with what to do about it. guideSteps(state) takes the state the main
// process sends (app/main.js state()) and returns
//
//   [{ key, done, title, hint, action: { label, request, disabled } | null }, ...]
//
// No imports or exports: control.html loads this as a plain script, and `npm test` imports it for
// the function it leaves on globalThis.
globalThis.guideSteps = function guideSteps(st) {
  const c = st.config, s = st.running ? st.stats : null;
  const rate = s?.seconds ? Math.round(s.packets / s.seconds) : 0;
  const signal = !!st.signal?.on;
  const mine = new Set((st.signal?.ports ?? []).map((p) => `127.0.0.1:${p}`));
  const others = (s?.senders ?? []).filter((a) => !mine.has(a));
  const plus = c.oscPort >= 9000 && c.oscPort < 9100 ? ` (their "Port +" at ${c.oscPort - 9000})` : '';

  const bridge = {
    key: 'bridge', done: !!st.running, title: 'The bridge is listening',
    hint: st.running ? `For OSC on UDP port ${c.oscPort}, and serving the page on port ${c.httpPort}.`
      : st.error || 'It receives OSC from ReBuzz and serves the page the panels and the output window show.',
    action: st.running ? null : { label: 'Start', request: 'bridge-toggle' },
  };

  const osc = { key: 'osc', done: rate > 0, title: 'OSC is arriving', hint: '', action: null };
  if (!st.running) osc.hint = 'Start the bridge first.';
  else if (signal) {
    osc.title = 'The test signal is playing';
    osc.hint = `A stand-in for ReBuzz: a 128 bpm beat, one tap and two params${rate ? `, ${rate} packets a second` : ''}. Stop it before ReBuzz plays, or the two are mixed.`;
    osc.action = { label: 'Stop test signal', request: 'signal-toggle' };
  } else if (rate > 0) {
    osc.hint = `${rate} packets a second from ${others.length ? others.join(', ') : 'ReBuzz'}.`;
  } else {
    osc.hint = (others.length ? `Nothing in the last second (earlier: ${others.join(', ')}). Is the song playing? `
      : `Nothing on UDP port ${c.oscPort} yet. In ReBuzz, put Pedal OSC after an instrument and Pedal OSC Data in the song, sending to this computer on port ${c.oscPort}${plus}, and press play. `)
      + 'Or see it move without ReBuzz:';
    osc.action = { label: 'Play test signal', request: 'signal-toggle' };
  }

  const p = st.project ?? {};
  const project = {
    key: 'project', done: !!p.name, title: p.name ? `${p.name} is open` : 'Open your project',
    hint: p.name ? (p.path ?? 'Imported in the panel. Save as… puts it in a file.')
      : 'The built-in demo is showing. Open a .revuzz project from ReVuzz to play your own; its mappings come with it.',
    action: p.name ? null : { label: 'Open…', request: 'project-open' },
  };

  const open = !!st.output?.open;
  const output = {
    key: 'output', done: open, title: open ? 'The output window is open' : 'Open the output window',
    hint: open ? 'Only the picture. In OBS, add a Window Capture of "ReVuzzJS Output", or put it fullscreen on a second monitor.'
      : 'A clean window with only the picture, for OBS or a second monitor.',
    action: open ? null : { label: 'Open', request: 'output-open', disabled: !st.running },
  };

  return [bridge, osc, project, output];
};
