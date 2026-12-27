// Owner hooks run from an immutable copy of only owner-hook.mjs and what it
// imports, so panel, board and server edits leave the hook path and trust alone.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { scratch } from './scratch.mjs';

const source = resolve(import.meta.dirname, '../../..');
const entry = 'integration/t3/owner-hook.mjs';
const files = Object.freeze([
  entry, 'integration/t3/invocation-notice.mjs', 'integration/t3/owner-work.mjs',
  'integration/t3/answer-comments.mjs', 'integration/t3/typed-answers.mjs',
].sort());
const folders = ['', 'integration', 'integration/t3'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const stat = path => lstatSync(path, { throwIfNoEntry: false });
const specifiers = /^\s*(?:import|export)\b(?:[^;'"]*\bfrom)?\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/gm;

function directory(path) {
  if (!stat(path)?.isDirectory() || relative(path, realpathSync.native(path)))
    throw new Error('Missing or redirected owner hook directory: ' + path);
}

function read(path) {
  const info = stat(path);
  if (!info?.isFile() || info.nlink !== 1) throw new Error('Missing or linked owner hook file: ' + path);
  return readFileSync(path);
}

// Follow literal module specifiers only. A computed import or a resource
// loaded by URL needs an explicit packaging change and a permission test.
function snapshot(root, copy) {
  for (const folder of folders) {
    directory(join(root, folder));
    if (copy && folder) mkdirSync(join(copy, folder), { mode: 0o700 });
  }
  const hashes = new Map(), reached = new Set([entry]), queue = [entry];
  while (queue.length) {
    const file = queue.shift();
    if (!files.includes(file)) throw new Error('Owner hook imports an unlisted file: ' + file);
    const bytes = read(join(root, file));
    hashes.set(file, sha(bytes));
    if (copy) writeFileSync(join(copy, file), bytes, { flag: 'wx', mode: 0o600 });
    for (const [, fixed, lazy] of bytes.toString('utf8').matchAll(specifiers)) {
      const spec = fixed ?? lazy;
      if (spec.startsWith('node:')) continue;
      if (!spec.startsWith('.')) throw new Error('Owner hook imports a package: ' + spec);
      const next = join(dirname(file), spec).replaceAll('\\', '/');
      if (!reached.has(next)) {
        reached.add(next);
        queue.push(next);
      }
    }
  }
  if (hashes.size !== files.length) throw new Error('Owner hook file list changed');
  return sha(JSON.stringify(files.map(file => [file, hashes.get(file)])));
}

export function ownerHookDigest() {
  return snapshot(source);
}

function target(store, digest, create) {
  if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest))
    throw new Error('Expected a pinned owner hook digest');
  if (typeof store !== 'string' || !isAbsolute(store) || store.split(/[\\/]/).includes('..') ||
      (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(store)))
    throw new Error('Expected an absolute owner hook store');
  const root = resolve(store);
  const missing = [];
  let ancestor = root;
  while (create && !stat(ancestor) && ancestor !== dirname(ancestor)) {
    missing.push(ancestor);
    ancestor = dirname(ancestor);
  }
  directory(ancestor);
  // Recursive, so another install making the same folder at the same moment is fine.
  for (const dir of missing.reverse()) mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (create) directory(root);
  if (process.platform !== 'win32' && (stat(root).mode & 0o077))
    throw new Error('Expected a private owner hook store');
  const path = join(root, digest);
  return { digest, path, hook: join(path, entry), count: files.length };
}

export function verifyOwnerHooks(store, expected) {
  const result = target(store, expected, false);
  const allowed = new Set([...folders, ...files]);
  for (const folder of folders) {
    const dir = join(result.path, folder);
    directory(dir);
    for (const name of readdirSync(dir)) {
      const file = folder ? folder + '/' + name : name;
      if (!allowed.has(file)) throw new Error('Unexpected owner hook entry: ' + file);
    }
  }
  if (snapshot(result.path) !== expected) throw new Error('Owner hook digest mismatch');
  return result;
}

// A published version is never repaired or replaced in place.
export function packageOwnerHooks(store, expected = ownerHookDigest()) {
  const { path } = target(store, expected, true);
  const root = dirname(path);
  // Each publisher builds privately. A concurrent winner must pass the
  // same verification. There is no persistent lock to strand on a crash.
  if (!stat(path)) scratch(root, stage => {
    if (snapshot(source, stage) !== expected) throw new Error('Owner hook changed since verification');
    if (stat(path)) return;
    try { renameSync(stage, path); }
    catch (error) { if (!stat(path)) throw error; }
  });
  return verifyOwnerHooks(root, expected);
}
