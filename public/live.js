// Following the desktop app from a browser. The app's windows share one storage, which is how its
// output window follows its control window; a browser on this computer or another one has storage of
// its own. So the app serves what its control window shows (app/live.js), and a plain page that
// finds it there takes it in before anything else starts:
//
//   the open project, its shaders and images   into this browser's storage, as an import would be
//   the scene and every scene's routing        likewise
//
// and after that main.js applies the changes the bridge sends as WebSocket text frames. Such a page
// saves nothing of its own. ?follow=0 opts out, and the page is then its own as under `npm start`;
// with no app behind the bridge there is nothing at /app/live.json and nothing changes.
//
// scenes/revuzz.js imports this too: it reads the stored project as it loads, and has to wait.

import { readImport, writeImport } from './revuzz/project.js';

export const LIVE_STORE = 'revuzzjs.live.project';       // the id of the app project this browser holds
const SCENE_STORE = 'revuzzjs.scene';
const ROUTING = /^revuzzjs\.routing\.[\w.]+$/;

export const parseLive = (text) => {
  try { const s = JSON.parse(text); return s && s.live === 1 ? s : null; } catch { return null; }
};

// Put the app's scene and routing where the page reads them when it starts.
export function storeRouting(state, storage) {
  for (const [key, v] of Object.entries(state.stores ?? {})) if (ROUTING.test(key)) storage.setItem(key, JSON.stringify(v));
  if (typeof state.scene === 'string') storage.setItem(SCENE_STORE, state.scene);
}

// Make the stored project the app's one, fetching it only when this browser doesn't hold it already.
// full: ask for the images as the app's own windows have them (its output window), not the smaller
// environment maps browsers are sent.
export async function takeProject(state, { storage, fetch, putMedia, clearMedia, full = false }) {
  const want = state.project, have = readImport(storage);
  if (!want) {
    if (have) { writeImport(storage, null); await clearMedia().catch(() => {}); }
    storage.removeItem(LIVE_STORE);
    return;
  }
  if (storage.getItem(LIVE_STORE) === want.id && have?.name === want.name) return;
  const base = `/app/live/${encodeURIComponent(want.id)}/`;
  const res = await fetch(base + 'project.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`the app's copy of ${want.name} is gone (${res.status})`);
  const b = await res.json();
  const blobs = [];
  for (const name of b.images ?? []) {
    const r = await fetch(`${base}${full ? 'full' : 'media'}/${encodeURIComponent(name)}`, { cache: 'no-store' });
    if (r.ok) blobs.push([name, await r.blob()]);          // a missing image leaves that one layer without it
  }
  storage.removeItem(LIVE_STORE);
  await clearMedia().catch(() => {});
  for (const [name, blob] of blobs) await putMedia(name, blob);
  writeImport(storage, { name: b.name, text: b.text, shaders: { ...(b.shaders ?? {}) } });
  storage.setItem(LIVE_STORE, want.id);
}

// Returns the app's state, or null when there is no app to follow. state.error: why its project
// could not be taken in (the page then shows whatever it held).
export async function followApp(deps) {
  let state;
  try {
    const res = await deps.fetch('/app/live.json', { cache: 'no-store' });
    if (!res.ok) return null;
    state = parseLive(await res.text());
  } catch { return null; }
  if (!state) return null;
  try { await takeProject(state, deps); }
  catch (e) {
    state.error = e?.name === 'QuotaExceededError' ? `${state.project?.name} and its files are too big for this browser's storage` : String(e?.message ?? e);
  }
  storeRouting(state, deps.storage);
  return state;
}

async function start() {
  const q = new URLSearchParams(location.search);
  // The app's own windows don't need this: they share the storage the project is in.
  if (q.get('ui') === 'dock' || q.get('follow') === '1' || q.get('follow') === '0') return null;
  const { putMedia, clearMedia } = await import('./revuzz/media.js');
  return followApp({ storage: localStorage, fetch: (...a) => fetch(...a), putMedia, clearMedia, full: q.get('out') === '1' });
}

export const LIVE = typeof location === 'undefined' ? null : await start();
