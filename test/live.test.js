import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createBridge } from '../lib/bridge.js';
import { createLive } from '../app/live.js';
import { followApp, parseLive, LIVE_STORE, LIVE } from '../public/live.js';
import { readImport, writeImport } from '../public/revuzz/project.js';

const HTTP = 41000 + (process.pid % 500), OSC = HTTP + 1000;
const once = (em, ev) => new Promise((r) => em.once(ev, r));

function fakeStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
function fakeMedia() {
  const files = new Map();
  return { files, putMedia: async (n, b) => { files.set(n, b); }, clearMedia: async () => { files.clear(); } };
}

test('outside a browser there is nothing to follow', () => assert.equal(LIVE, null));

test('a browser takes in the project, scene and routing the app shares, and hears of changes', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'revuzzjs-live-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const img = path.join(dir, 'sky.png'), secret = path.join(dir, 'secret.txt');
  fs.writeFileSync(img, 'PNGDATA'); fs.writeFileSync(secret, 'no');

  const live = createLive();
  const bridge = createBridge({ oscHost: '127.0.0.1', oscPort: OSC, httpPort: HTTP, extra: (url, res) => live.serve(url, res), hello: () => live.message() });
  await bridge.start();
  t.after(() => bridge.stop());
  const base = `http://127.0.0.1:${HTTP}`;
  const fetchAt = (u, o) => fetch(base + u, o);

  // No project yet: the browser's own import gives way to the demo, as in the app.
  const storage = fakeStorage(), media = fakeMedia();
  writeImport(storage, { name: 'mine.revuzz', text: '{"Layers":[]}', shaders: {} });
  let state = await followApp({ storage, fetch: fetchAt, ...media });
  assert.equal(state.project, null);
  assert.equal(readImport(storage), null);

  const routing = { smooth: true, route: { 'a.Scale': { src: '/rebuzz/tap/x/rms', gain: 2, manual: true } } };
  assert.equal(live.setProject({ name: 'p.revuzz', text: '{"Layers":[]}', shaders: { 'a.frag': 'void main(){}' }, images: { 'sky.png': img } }), true);
  assert.equal(live.setPage({ scene: 'revuzz', stores: { 'revuzzjs.routing.revuzz.v2': routing, 'elsewhere': { x: 1 } } }), true);
  assert.equal(live.setPage({ scene: 'revuzz', stores: { 'revuzzjs.routing.revuzz.v2': routing } }), false);

  state = await followApp({ storage, fetch: fetchAt, ...media });
  assert.equal(state.project.name, 'p.revuzz');
  assert.equal(state.error, undefined);
  assert.deepEqual(readImport(storage), { name: 'p.revuzz', text: '{"Layers":[]}', shaders: { 'a.frag': 'void main(){}' } });
  assert.equal(await media.files.get('sky.png').text(), 'PNGDATA');
  assert.equal(storage.getItem('revuzzjs.scene'), 'revuzz');
  assert.deepEqual(JSON.parse(storage.getItem('revuzzjs.routing.revuzz.v2')), routing);
  assert.equal(storage.getItem('elsewhere'), null);
  assert.equal(storage.getItem(LIVE_STORE), state.project.id);

  // The same project again is not fetched again.
  let fetched = [];
  await followApp({ storage, fetch: (u, o) => { fetched.push(u); return fetchAt(u, o); }, ...media });
  assert.deepEqual(fetched, ['/app/live.json']);

  // Only the project's own files, by name: nothing else on disk, whatever the address.
  const id = state.project.id;
  for (const u of [`/app/live/${id}/media/secret.txt`, `/app/live/${id}/media/..%2Fsecret.txt`, `/app/live/${id}/media/${encodeURIComponent(secret)}`,
    `/app/live/${id}/media/`, `/app/live/${id}/../../package.json`, `/app/live/wrong/project.json`, `/app/live/${id}`, '/app/live/'])
    assert.equal((await fetch(base + u)).status, 404, u);

  // A change of image file gives the project a new id, so browsers fetch it again.
  fs.writeFileSync(img, 'PNGDATA2');
  live.setProject({ name: 'p.revuzz', text: '{"Layers":[]}', shaders: { 'a.frag': 'void main(){}' }, images: { 'sky.png': img } });
  assert.notEqual(live.project.id, id);

  // A browser that connects is told the state; a change is sent to it.
  const ws = new WebSocket(`ws://127.0.0.1:${HTTP}/osc`);
  const hello = await once(ws, 'message');
  assert.equal(parseLive(hello.toString()).project.id, live.project.id);
  const next = once(ws, 'message');
  live.setPage({ scene: 'tunnel', stores: {} });
  bridge.broadcast(live.message());
  assert.equal(parseLive((await next).toString()).scene, 'tunnel');
  ws.close();

  // The project closed in the app: the browser goes back to the demo.
  live.setProject(null);
  state = await followApp({ storage, fetch: fetchAt, ...media });
  assert.equal(readImport(storage), null);
  assert.equal(media.files.size, 0);
  assert.equal(storage.getItem(LIVE_STORE), null);
});

test('with no app behind the bridge the page is left alone', async (t) => {
  const bridge = createBridge({ oscHost: '127.0.0.1', oscPort: OSC + 2, httpPort: HTTP + 2 });
  await bridge.start();
  t.after(() => bridge.stop());
  const storage = fakeStorage();
  writeImport(storage, { name: 'mine.revuzz', text: '{"Layers":[]}', shaders: {} });
  assert.equal(await followApp({ storage, fetch: (u, o) => fetch(`http://127.0.0.1:${HTTP + 2}${u}`, o), ...fakeMedia() }), null);
  assert.equal(readImport(storage).name, 'mine.revuzz');
});
