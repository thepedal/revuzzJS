import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildId } from '../lib/build.js';

const SHA = 'fb63f960340b332d3489d7973e611cbd6d25dad6';
function repo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-'));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

test('the commit of a checkout: a branch, a packed branch, a detached head, and none', () => {
  assert.equal(buildId(repo({ '.git/HEAD': 'ref: refs/heads/main\n', '.git/refs/heads/main': SHA + '\n' })), 'fb63f96');
  assert.equal(buildId(repo({ '.git/HEAD': 'ref: refs/heads/main\n', '.git/packed-refs': `# pack-refs\n${'0'.repeat(40)} refs/heads/other\n${SHA} refs/heads/main\n` })), 'fb63f96');
  assert.equal(buildId(repo({ '.git/HEAD': SHA + '\n' })), 'fb63f96');
  assert.equal(buildId(repo({ 'readme': 'no git here' })), '');
  assert.equal(buildId(repo({ '.git/HEAD': 'ref: refs/heads/gone\n' })), '');
});
