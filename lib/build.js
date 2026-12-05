// Which commit a checkout is running: "fb63f96", or '' where there is no .git (an installed app).
// Read from the files, with no git program needed. Shown beside the version in the control window,
// so "is this the build with the fix?" has an answer on screen.
import fs from 'node:fs';
import path from 'node:path';

export function buildId(root) {
  try {
    const git = path.join(root, '.git');
    const head = fs.readFileSync(path.join(git, 'HEAD'), 'utf8').trim();
    const ref = /^ref: (.+)$/.exec(head)?.[1];
    if (!ref) return /^[0-9a-f]{40}$/.test(head) ? head.slice(0, 7) : '';
    let sha = '';
    try { sha = fs.readFileSync(path.join(git, ref), 'utf8').trim(); }
    catch {
      const packed = fs.readFileSync(path.join(git, 'packed-refs'), 'utf8');
      sha = packed.split('\n').find((l) => l.endsWith(' ' + ref))?.split(' ')[0] ?? '';
    }
    return /^[0-9a-f]{40}$/.test(sha) ? sha.slice(0, 7) : '';
  } catch { return ''; }
}
