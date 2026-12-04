// The control window's only door to the main process: named requests, and three kinds of news.
const { contextBridge, ipcRenderer } = require('electron');

const REQUESTS = ['get-state', 'bridge-start', 'bridge-stop', 'set-config', 'output-open', 'output-close',
  'output-fullscreen', 'sender-open', 'open-browser', 'copy', 'devtools', 'relaunch', 'layout', 'reload-panels',
  'project-open', 'project-save', 'project-save-as', 'project-reload', 'project-close',
  'link-setup', 'link-remove', 'link-get-wireguard', 'signal-toggle'];
const NEWS = ['state', 'stats', 'log'];

contextBridge.exposeInMainWorld('revuzzApp', {
  request: (name, arg) => (REQUESTS.includes(name) ? ipcRenderer.invoke(name, arg) : Promise.reject(new Error('unknown request'))),
  on: (name, fn) => { if (NEWS.includes(name)) ipcRenderer.on(name, (e, data) => fn(data)); },
});
