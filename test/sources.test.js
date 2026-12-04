import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceParts, groupSources, Learner, LEARN_WATCH, LEARN_GIVE_UP } from '../public/sources.js';

const ADDRS = ['/rebuzz/tap/kick/rms', '/rebuzz/tap/kick/band0', '/rebuzz/song/beat', '/rebuzz/param/3o3/Cutoff',
  '/rebuzz/param/3o3/Res', '/rebuzz/tap/bass/rms', '/rebuzz/param/Delay/Dry thru', 'lfo/sine', '/custom/x'];

test('a source belongs to its tap, its machine, the song or the LFOs', () => {
  assert.deepEqual(sourceParts('/rebuzz/tap/kick/rms'), { group: 'tap kick', name: 'rms' });
  assert.deepEqual(sourceParts('/rebuzz/param/3o3/Cutoff'), { group: '3o3', name: 'Cutoff' });
  assert.deepEqual(sourceParts('/rebuzz/param/Rack/3o3/Cutoff'), { group: 'Rack/3o3', name: 'Cutoff' });
  assert.deepEqual(sourceParts('/rebuzz/param/loose'), { group: 'params', name: 'loose' });
  assert.deepEqual(sourceParts('/rebuzz/song/bar'), { group: 'song', name: 'bar' });
  assert.deepEqual(sourceParts('lfo/sine'), { group: 'lfo', name: 'sine' });
  assert.deepEqual(sourceParts('/custom/x'), { group: 'other', name: '/custom/x' });
});

test('sources are grouped in the order their groups first arrived', () => {
  const g = groupSources(ADDRS);
  assert.deepEqual(g.map((x) => x.group), ['tap kick', 'song', '3o3', 'tap bass', 'Delay', 'lfo', 'other']);
  assert.deepEqual(g[0].items, [{ address: '/rebuzz/tap/kick/rms', name: 'rms' }, { address: '/rebuzz/tap/kick/band0', name: 'band0' }]);
  assert.equal(g.reduce((n, x) => n + x.items.length, 0), ADDRS.length);
});

test('typing narrows the list: every word, any case, in the name or its group', () => {
  const names = (q) => groupSources(ADDRS, q).flatMap((x) => x.items.map((i) => i.address));
  assert.deepEqual(names('cut'), ['/rebuzz/param/3o3/Cutoff']);
  assert.deepEqual(names('KICK rms'), ['/rebuzz/tap/kick/rms']);
  assert.deepEqual(names('tap rms'), ['/rebuzz/tap/kick/rms', '/rebuzz/tap/bass/rms']);
  assert.deepEqual(names('3o3'), ['/rebuzz/param/3o3/Cutoff', '/rebuzz/param/3o3/Res']);
  assert.deepEqual(names('nothing like this'), []);
  assert.equal(names('  ').length, ADDRS.length);
});

test('learn picks the param that was moved, not a tap, the song or a param that moves by itself', () => {
  const vals = new Map([['/rebuzz/tap/kick/onset', 0], ['/rebuzz/song/beat', 0.0], ['/rebuzz/param/3o3/Cutoff', 0.5],
    ['/rebuzz/param/3o3/Res', 0.2], ['/rebuzz/param/lfo/Rate', 0.1]]);
  const learner = new Learner(vals, 1000);
  let got = null, t = 1000;
  const song = () => {
    vals.set('/rebuzz/song/beat', (t / 500) % 1);
    vals.set('/rebuzz/tap/kick/onset', t > 2000 && (t / 500) % 1 < 0.1 ? 1 : 0);   // quiet at first, then a spike on each beat
    vals.set('/rebuzz/param/lfo/Rate', 0.5 + 0.4 * Math.sin(t / 80));               // a pattern automates this one
  };
  for (; t < 2600 && !got; t += 16) { song(); got = learner.update(vals, t); }
  assert.equal(got, null);
  // Now the cutoff is turned.
  for (let i = 0; i < 20 && !got; i++, t += 16) { song(); vals.set('/rebuzz/param/3o3/Cutoff', 0.5 + i * 0.01); got = learner.update(vals, t); }
  assert.equal(got, '/rebuzz/param/3o3/Cutoff');
  assert.equal(learner.update(vals, t + 16), null);             // once only
});

test('learn: a control moved straight away still counts once it has gone far enough, and a new source can be the one', () => {
  const vals = new Map([['/rebuzz/param/a', 0.5]]);
  const learner = new Learner(vals, 0);
  vals.set('/rebuzz/param/a', 0.505);                           // a nudge too small to count as moving by itself
  assert.equal(learner.update(vals, 100), null);
  vals.set('/rebuzz/param/b', 0.3);                             // first seen after learning began
  assert.equal(learner.update(vals, LEARN_WATCH + 10), null);
  vals.set('/rebuzz/param/b', 0.6);
  assert.equal(learner.update(vals, LEARN_WATCH + 30), '/rebuzz/param/b');
});

test('learn gives up when nothing is moved', () => {
  const vals = new Map([['/rebuzz/param/a', 0.5]]);
  const learner = new Learner(vals, 0);
  assert.equal(learner.update(vals, LEARN_GIVE_UP - 1), null);
  assert.ok(!learner.timedOut);
  assert.equal(learner.update(vals, LEARN_GIVE_UP + 1), null);
  assert.equal(learner.timedOut, true);
});
