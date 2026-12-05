// The source picker's list, and "learn". No DOM here, so `npm test` covers it.
//
//   groupSources(addresses, query)   the sources a picker shows: grouped by where they come from (a tap,
//                                    a machine's params, the song), narrowed by what was typed
//   new Learner(vals, now)           then learner.update(vals, now) every frame: the address of the
//                                    source that was moved by hand, once one has been

import { SONG, TAP, PARAM, short } from './routing.js';

// { group, name }: "/rebuzz/param/3o3/Cutoff" is Cutoff in the group "3o3".
export function sourceParts(address) {
  for (const [prefix, lead] of [[TAP, 'tap '], [PARAM, '']]) {
    if (!address.startsWith(prefix)) continue;
    const rest = address.slice(prefix.length), cut = rest.lastIndexOf('/');
    return cut > 0 ? { group: lead + rest.slice(0, cut), name: rest.slice(cut + 1) } : { group: lead ? 'taps' : 'params', name: rest };
  }
  if (address.startsWith(SONG)) return { group: 'song', name: address.slice(SONG.length) };
  if (address.startsWith('lfo/')) return { group: 'lfo', name: address.slice(4) };
  return { group: 'other', name: address };
}

// [{ group, items: [{ address, name }] }], groups in the order their first source arrived. Every
// word of the query has to be somewhere in the source's name as the panel shows it, in any case.
export function groupSources(addresses, query = '') {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map();
  for (const address of addresses) {
    const { group, name } = sourceParts(address);
    const hay = `${short(address)} ${group}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    if (!groups.has(group)) groups.set(group, { group, items: [] });
    groups.get(group).items.push({ address, name });
  }
  return [...groups.values()];
}

// Learn: which source did the user just move? A tap's levels and the song position can't be moved by
// hand, so they are never the answer. A param can also move by itself (a pattern that automates it),
// so the first moments only watch: anything that moves then is left out. After that, the first of
// the others to move far enough from where it stood is the one.
export const canLearn = (address) => !address.startsWith(TAP) && !address.startsWith(SONG);
export const LEARN_WATCH = 600, LEARN_MOVE = 0.04, LEARN_STILL = 0.01, LEARN_GIVE_UP = 20000;

export class Learner {
  constructor(vals, now) {
    this.start = now;
    this.from = new Map(vals);           // where every source stood when learning began
    this.busy = new Set();               // sources that move by themselves
    this.done = false;
  }

  // Returns the learned address, or null while still listening. `timedOut` is set when it gives up.
  update(vals, now) {
    if (this.done) return null;
    const watching = now - this.start < LEARN_WATCH;
    let best = null, most = LEARN_MOVE;
    for (const [address, v] of vals) {
      if (!canLearn(address)) continue;
      if (!this.from.has(address)) { this.from.set(address, v); continue; }     // arrived since: starts from here
      const moved = Math.abs(v - this.from.get(address));
      if (watching) { if (moved > LEARN_STILL) this.busy.add(address); continue; }
      if (this.busy.has(address)) continue;
      if (moved > most) { most = moved; best = address; }
    }
    if (best) { this.done = true; return best; }
    if (now - this.start > LEARN_GIVE_UP) { this.done = true; this.timedOut = true; }
    return null;
  }
}
