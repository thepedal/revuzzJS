// `npm run app`: start the desktop app. Newer npm versions don't run a package's install script
// unless it has been approved, which leaves Electron without its program file ("Electron failed to
// install correctly"). So check for it first, and fetch it with Electron's own installer if needed.

import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

let dir;
try { dir = path.dirname(require.resolve('electron/package.json')); }
catch { console.error('Electron is not installed. Run "npm install" first.'); process.exit(1); }

function installed() {
  try {
    const exe = fs.readFileSync(path.join(dir, 'path.txt'), 'utf8').trim();
    return fs.existsSync(path.join(dir, 'dist', exe));
  } catch { return false; }
}

if (!installed()) {
  console.log('Fetching Electron (once, about 100 MB)…');
  const r = spawnSync(process.execPath, [path.join(dir, 'install.js')], { stdio: 'inherit' });
  if (r.status !== 0 || !installed()) {
    console.error('Could not fetch Electron. Check the internet connection, then run "npm run app" again.');
    process.exit(1);
  }
}

const child = spawn(require('electron'), [root, ...process.argv.slice(2)], { stdio: 'inherit' });
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
