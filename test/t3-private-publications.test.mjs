import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync,
  symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPrivatePublications } from '../integration/t3/private-publications.mjs';
import { tempDir } from './helpers/sandbox.mjs';

const windows = { skip: process.platform !== 'win32' };
const refused = { message: 'Private publication unavailable' };
const read = fd => {
  const buf = Buffer.alloc(64);
  return buf.subarray(0, readSync(fd, buf, 0, buf.length, 0)).toString();
};

// The publisher closes before the sandbox drops, so hooks register in that order.
function setup(t) {
  const publications = createPrivatePublications();
  t.after(() => publications.close());
  const folder = join(realpathSync.native(tempDir('askerdo-t3-', t)), 'Desktop');
  mkdirSync(folder);
  writeFileSync(join(folder, 'other'), 'neighbor', { flag: 'wx' });
  return { publications, folder };
}

test('replacements and a retirement rotate in place while a reader keeps the version it opened', windows, t => {
  const { publications, folder } = setup(t);
  const file = join(folder, 'summary');
  publications.replace(file, 'first');
  assert.ok(publications.owns(file));
  const reader = openSync(file, 'r');
  try {
    publications.replace(file, 'second');
    assert.equal(readFileSync(file, 'utf8'), 'second');
    assert.equal(read(reader), 'first');
  } finally { closeSync(reader); }
  assert.deepEqual(readdirSync(folder), ['other', 'summary']);
  publications.replace(file, 'third');
  assert.equal(readFileSync(file, 'utf8'), 'third');
  assert.ok(publications.owns(file));
  assert.deepEqual(readdirSync(folder), ['other', 'summary']);
  assert.throws(() => writeFileSync(file, 'collision', { flag: 'wx' }), { code: 'EEXIST' });
  // Retiring frees the name at once. A reader keeps its copy and the next pairing publishes.
  const held = openSync(file, 'r');
  try {
    publications.retire(file);
    assert.equal(publications.owns(file), false);
    publications.replace(file, 'fresh');
    assert.equal(readFileSync(file, 'utf8'), 'fresh');
    assert.equal(read(held), 'third');
  } finally { closeSync(held); }
  assert.deepEqual(readdirSync(folder), ['other', 'summary']);
  publications.close();
  publications.close();
  assert.equal(publications.owns(file), false);
  assert.deepEqual(readdirSync(folder), ['other']);
  assert.throws(() => publications.replace(file, 'late'), refused);
});

test('a foreign file, link or junction at the name is never replaced or retired', windows, t => {
  const { publications, folder } = setup(t);
  const file = join(folder, 'summary');
  publications.replace(file, 'mine');
  renameSync(file, join(folder, 'moved'));
  writeFileSync(file, 'foreign', { flag: 'wx' });
  assert.throws(() => publications.replace(file, 'secret text'), error =>
    error.message === refused.message && !error.message.includes(folder) && !error.message.includes('secret'));
  assert.equal(publications.owns(file), false);

  const linked = join(folder, 'linked');
  writeFileSync(linked, 'old', { flag: 'wx' });
  linkSync(linked, join(folder, 'alias'));
  assert.throws(() => publications.replace(linked, 'new'), refused);
  const junction = join(folder, 'junction');
  mkdirSync(join(folder, 'target'));
  symlinkSync(join(folder, 'target'), junction, 'junction');
  assert.throws(() => publications.replace(junction, 'new'), refused);
  const large = join(folder, 'large');
  writeFileSync(large, 'x'.repeat(70 * 1024), { flag: 'wx' });
  assert.throws(() => publications.replace(large, 'new'), refused);

  const stale = join(folder, 'stale');
  writeFileSync(stale, 'former instance', { flag: 'wx' });
  publications.replace(stale, 'fresh');
  assert.equal(readFileSync(stale, 'utf8'), 'fresh');
  publications.close();
  assert.deepEqual(readdirSync(folder).sort(), ['alias', 'junction', 'large', 'linked', 'other', 'summary', 'target']);
  assert.equal(readFileSync(file, 'utf8'), 'foreign');
  assert.equal(readFileSync(linked, 'utf8'), 'old');
});

test('a publisher killed mid rotation leaves nothing it wrote, keeps a neighbor and admits its successor', {
  ...windows, timeout: 120000,
}, async t => {
  const root = realpathSync.native(tempDir('askerdo-t3-', t));
  const folder = join(root, 'Desktop');
  mkdirSync(folder);
  writeFileSync(join(folder, 'other'), 'neighbor', { flag: 'wx' });
  const worker = fileURLToPath(new URL('./helpers/t3-private-publisher.mjs', import.meta.url));
  const successor = createPrivatePublications();
  t.after(() => successor.close());
  {
    const child = spawn(process.execPath, [worker, '--private-publisher'], { cwd: root, windowsHide: true, timeout: 60000,
      env: { SystemRoot: process.env.SystemRoot }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    const closed = once(child, 'close');
    try {
      const first = await Promise.race([once(child, 'message').then(([msg]) => msg), closed.then(() => 'closed')]);
      assert.equal(first, 'armed');
      assert.equal(readFileSync(join(folder, 'summary'), 'utf8'), 'synthetic 0');
      // A successor cannot take a name the live publisher still holds.
      assert.throws(() => successor.replace(join(folder, 'summary'), 'successor'), /unavailable/);
      const rotating = once(child, 'message');
      child.send('rotate');
      assert.equal(await Promise.race([rotating.then(([msg]) => msg), closed.then(() => 'closed')]), 'rotating');
    } finally {
      if (child.exitCode === null && !child.killed) child.kill('SIGKILL');
      await closed;
    }
    assert.deepEqual(readdirSync(folder), ['other']);
    assert.equal(readFileSync(join(folder, 'other'), 'utf8'), 'neighbor');
  }
  // Once it is gone the successor publishes, and retiring removes only its own file.
  successor.replace(join(folder, 'summary'), 'successor');
  assert.equal(readFileSync(join(folder, 'summary'), 'utf8'), 'successor');
  successor.retire(join(folder, 'summary'));
  assert.deepEqual(readdirSync(folder), ['other']);
});
