import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodePacket } from '../public/osc.js';
import { encodeBundle } from '../tools/fake-rebuzz.js';

test('decodes a bundle in the OscEncoder.cs layout', () => {
  const pkt = encodeBundle([['/rebuzz/v', 2], ['/rebuzz/tap/master/rms', 0.25], ['/rebuzz/param/a_b/c', 0.5]]);
  const got = [];
  decodePacket(pkt, (a, args) => got.push([a, args[0]]));
  assert.deepEqual(got, [['/rebuzz/v', 2], ['/rebuzz/tap/master/rms', 0.25], ['/rebuzz/param/a_b/c', 0.5]]);
});

test('address whose length is a multiple of 4 still gets its NUL pad', () => {
  const pkt = encodeBundle([['/abc', 1], ['/rebuzz/song/bar', 0.75]]);  // 4 and 16 chars
  const got = [];
  decodePacket(pkt, (a, args) => got.push([a, args[0]]));
  assert.deepEqual(got, [['/abc', 1], ['/rebuzz/song/bar', 0.75]]);
});

test('ignores truncated packets without throwing', () => {
  const pkt = encodeBundle([['/rebuzz/song/beat', 0.5]]);
  let n = 0;
  decodePacket(pkt.subarray(0, pkt.length - 3), () => n++);
  assert.equal(n, 0);
});
