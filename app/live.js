// What the desktop app shares with browsers on the page it serves, so a browser on this computer or
// another one on the network shows what the control window shows. A browser has storage of its own
// and cannot see the app's, so the app keeps a copy here:
//
//   GET /app/live.json                    { live: 1, project: { id, name } | null, scene, stores }
//   GET /app/live/<id>/project.json       { name, text, shaders, images: [name] } of the open project
//   GET /app/live/<id>/media/<name>       one of that project's images, as browsers get it: a big
//                                         environment map as the smaller copy the app made (app/hdri.js)
//   GET /app/live/<id>/full/<name>        the same as the app's own windows get it (its output window
//                                         in a process of its own asks here)
//
// and sends live.json's text again, as a WebSocket text frame, whenever it changes (lib/bridge.js:
// hello, broadcast). The page's side of this is public/live.js. Videos and fonts are already served
// by name (/app/media/, /app/font/ in app/main.js).
//
// Only files the open project names are served, looked up by name in a list made when the project
// was read: nothing in a request is ever joined to a path. No Electron in here, so `npm test` covers it.

import crypto from 'node:crypto';
import fs from 'node:fs';

const STORE = /^revuzzjs\.routing\.[\w.]+$/;

export function createLive() {
  let project = null;                                   // { id, name, json, images: { name: path }, full: { name: path } }
  let scene = null, stores = {};
  let text = '';

  const build = () => {
    const next = JSON.stringify({ live: 1, project: project && { id: project.id, name: project.name }, scene, stores });
    const changed = next !== text;
    text = next;
    return changed;
  };
  build();

  return {
    // The project on screen: { name, text, shaders: { file: glsl }, images: { name: path } }, or null
    // for the demo. full: the same images as the app's own windows show them, where that differs.
    // The id changes when the project, a shader or an image file does. Returns whether anything changed.
    setProject(p) {
      if (!p) { project = null; return build(); }
      const images = { ...(p.images ?? {}) }, full = { ...images, ...(p.full ?? {}) };
      const json = JSON.stringify({ name: p.name, text: p.text, shaders: p.shaders ?? {}, images: Object.keys(images) });
      const hash = crypto.createHash('sha1').update(json);
      const stamp = (file) => { try { const st = fs.statSync(file); return `${st.size}:${st.mtimeMs}`; } catch { return 'missing'; } };
      for (const [name, file] of Object.entries(images)) {
        hash.update(`\0${name}\0${stamp(file)}`);
        if (full[name] !== file) hash.update(`\0full\0${stamp(full[name])}`);
      }
      project = { id: hash.digest('hex').slice(0, 20), name: p.name, json, images, full };
      return build();
    },
    // The control window's scene and every scene's routing ({ storage key: routing }).
    setPage(s) {
      scene = typeof s?.scene === 'string' ? s.scene : null;
      stores = {};
      for (const [k, v] of Object.entries(s?.stores ?? {})) if (STORE.test(k) && v && typeof v === 'object') stores[k] = v;
      return build();
    },
    get project() { return project && { id: project.id, name: project.name }; },
    message: () => text,
    // Answer a request for one of the addresses above; false if it is not one of them.
    serve(url, res) {
      if (url === '/app/live.json') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(text);
        return true;
      }
      if (!url.startsWith('/app/live/')) return false;
      const rest = url.slice('/app/live/'.length), slash = rest.indexOf('/');
      const id = rest.slice(0, slash), what = rest.slice(slash + 1);
      if (slash < 0 || !project || id !== project.id) { res.writeHead(404).end('not found'); return true; }
      if (what === 'project.json') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(project.json);
        return true;
      }
      const from = what.startsWith('full/') ? project.full : project.images;
      const name = /^(media|full)\//.test(what) ? what.slice(what.indexOf('/') + 1) : '';
      if (!name || !Object.hasOwn(from, name)) { res.writeHead(404).end('not found'); return true; }
      fs.readFile(from[name], (err, body) => {
        if (err) { res.writeHead(404).end('not found'); return; }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' }).end(body);
      });
      return true;
    },
  };
}
