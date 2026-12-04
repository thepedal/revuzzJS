// The desktop app's settings: defaults, clean-up of whatever is in config.json, and the page URLs
// its two windows open. No Electron in here, so `npm test` can cover it.

export const SIZES = ['1280x720', '1920x1080', '2560x1440', '3840x2160', '960x540', '1080x1080', '1080x1920'];
export const RES = ['', '360', '540', '720', '1080', 'full'];       // '' = the page's default (720p's worth of pixels)
export const ANGLES = ['default', 'd3d11', 'gl', 'vulkan'];
export const FPS = ['', '60', '30'];                                  // '' = the display's own rate
export const GEO = ['', '75', '50'];                                  // geometry layers' size, % of the picture's ('' = the same)
export const PREVIEWS = ['light', 'full'];                            // the control window's preview: 540p at 30 fps, or as the page draws

export const DEFAULT_CONFIG = {
  oscHost: '0.0.0.0', oscPort: 9000, httpPort: 8080,
  autostart: true,
  guide: true,          // show "Getting started" in the control window
  angle: 'default',
  freePresent: false,     // frames are handed to Windows without waiting for the display (see app/main.js)
  output: { display: 0, size: '1280x720', fullscreen: false, onTop: false, res: '', autoOpen: false, auto: false, fps: '', geo: '' },
  preview: 'light',
  project: '',          // the .revuzz file that is open, if it was opened from disk
  recent: [],           // project files, newest first
  libraryDirs: [],      // folders searched for shaders and images a project's own folder doesn't hold
  link: { port: 0, server: '' },   // the server link the app set up: the page port its firewall rule is for, and the server's address on it
};

const port = (v, def) => (Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 65535 ? Number(v) : def);
const pick = (v, list, def) => (list.includes(v) ? v : def);
const paths = (v, max) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x && x.length < 1000))].slice(0, max) : []);

export function cleanConfig(c) {
  const d = DEFAULT_CONFIG, o = c?.output ?? {};
  const cfg = {
    oscHost: typeof c?.oscHost === 'string' && /^[0-9.]{7,15}$/.test(c.oscHost) ? c.oscHost : d.oscHost,
    oscPort: port(c?.oscPort, d.oscPort),
    httpPort: port(c?.httpPort, d.httpPort),
    autostart: typeof c?.autostart === 'boolean' ? c.autostart : d.autostart,
    guide: typeof c?.guide === 'boolean' ? c.guide : d.guide,
    angle: pick(c?.angle, ANGLES, d.angle),
    freePresent: typeof c?.freePresent === 'boolean' ? c.freePresent : d.freePresent,
    output: {
      display: Number.isFinite(Number(o.display)) ? Number(o.display) : d.output.display,
      size: pick(o.size, SIZES, d.output.size),
      fullscreen: !!o.fullscreen, onTop: !!o.onTop,
      res: pick(String(o.res ?? ''), RES, ''),
      autoOpen: !!o.autoOpen,
      auto: !!o.auto, fps: pick(String(o.fps ?? ''), FPS, ''), geo: pick(String(o.geo ?? ''), GEO, ''),
    },
    preview: pick(c?.preview, PREVIEWS, d.preview),
    project: typeof c?.project === 'string' && c.project.length < 1000 ? c.project : '',
    recent: paths(c?.recent, 10),
    libraryDirs: paths(c?.libraryDirs, 20),
    link: {
      port: port(c?.link?.port, 0),
      server: typeof c?.link?.server === 'string' && /^[0-9.]{7,15}$/.test(c.link.server) ? c.link.server : '',
    },
  };
  return cfg;
}

// The geometry's size changes the look, so the preview takes the output window's; holding the frame
// rate and the rate itself are the output window's own.
const geo = (c) => (c.output.geo ? `&geo=${c.output.geo}` : '');
export const controlUrl = (c) => `http://localhost:${c.httpPort}/?ui=dock${c.preview === 'light' ? '&res=540&fps=30&aside=1' : ''}${geo(c)}`;
export const outputUrl = (c) => `http://localhost:${c.httpPort}/?follow=1&panel=0${c.output.res ? `&res=${c.output.res}` : ''}` +
  `${c.output.auto ? '&auto=1' : ''}${c.output.fps ? `&fps=${c.output.fps}` : ''}${geo(c)}`;
