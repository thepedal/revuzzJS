// `npm run app`: start the desktop app. Electron's program file is fetched on first use, not by
// `npm install` (npm no longer runs unapproved install scripts), so check for it here and say what
// is happening while it downloads. Electron is then started by its full path, so a stray
// electron.exe in the project folder can't be picked up in its place.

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
