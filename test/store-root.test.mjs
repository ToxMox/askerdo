/* The store root's resolution, read over fake homes under the OS temp dir: the
   real user store is never touched and nothing here creates a store. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { storeRoot } from '../lib/node-helpers.mjs';
import { tempDir } from './helpers/sandbox.mjs';

const NEW = 'askerdo';

/* Each case gets its own home. */
function home(...slugs) {
  const dir = tempDir('askerdo-root-');
  for (const slug of slugs) mkdirSync(join(dir, '.claude', slug), { recursive: true });
  return dir;
}

test('the new root is taken when it is the only one', () => {
  const h = home(NEW);
  assert.equal(storeRoot(h, {}), join(h, '.claude', NEW));
});

/* ---- the ASKERDO_ROOT seam, read before the default ------------- */

/* The env is HANDED IN everywhere above and below, so no case can inherit a
   variable from the runner and no case mutates the runner's environment. */
const seamDir = () => tempDir('askerdo-root-');
const logOf = (root) => {
  try { return readFileSync(join(root, 'log'), 'utf8').trim().split('\n'); } catch { return []; }
};

test('a seam naming an existing directory wins over the default', () => {
  const h = home(NEW);
  const rig = seamDir();
  assert.equal(storeRoot(h, { ASKERDO_ROOT: rig }), rig);
  assert.deepEqual(logOf(join(h, '.claude', NEW)), []);
  const log = logOf(rig);
  assert.equal(log.length, 1, log.join(' | '));
  assert.ok(log[0].includes('ASKERDO_ROOT'), log[0]);
  assert.ok(log[0].includes(rig), log[0]);
});

test('a seam naming a path that does not exist falls through and creates nothing', () => {
  const h = home(NEW);
  const missing = join(seamDir(), 'never-made');
  const picked = storeRoot(h, { ASKERDO_ROOT: missing });
  assert.equal(picked, join(h, '.claude', NEW));
  assert.equal(existsSync(missing), false, 'the seam path was materialized');
  const log = logOf(picked);
  assert.equal(log.length, 1, log.join(' | '));
  assert.ok(log[0].includes('a path that does not exist'), log[0]);
  assert.ok(log[0].includes(missing), log[0]);
});
