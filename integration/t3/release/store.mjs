// This manifest selects a verified folder for the operator. T3 keeps its own
// frontend preference. Never replace files under a running desktop frontend.
import { createHash, randomUUID } from 'node:crypto';
import {
  lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync,
  renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { nightlies } from '../ui/hosts.mjs';
import { scratch } from './scratch.mjs';

export { scratch };

// The default stays the stable release every older manifest and receipt names.
export const release = 'v0.1.16';
// Each T3 runtime AskerDo has been built and checked against; anything else is refused.
// Earlier nightlies stay listed: a rollback still names them.
export const releases = new Map([
  ['v0.1.16', 'stable'],
  ...nightlies.map(({ release }) => [release, 'nightly']),
]);
const shape = /^v\d{1,6}\.\d{1,6}\.\d{1,6}(?:-nightly\.\d{8}\.\d{1,9})?$/;

// Parse a T3 version with or without its v prefix. Returns null for any other shape.
export function parseRelease(text) {
  if (typeof text !== 'string') return null;
  const name = text.startsWith('v') ? text : 'v' + text;
  if (!shape.test(name)) return null;
  return { release: name, channel: name.includes('-nightly.') ? 'nightly' : 'stable', verified: releases.has(name) };
}

export function verifiedRelease(name) {
  const known = typeof name === 'string' && releases.has(name) && parseRelease(name);
  if (!known) throw new Error('Unknown or unverified T3 release: ' + String(name).slice(0, 80));
  return name;
}
const manifest = 'askerdo-frontend.json';
const buildId = /^[a-f0-9]{64}$/;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const stat = path => lstatSync(path, { throwIfNoEntry: false });

function directory(path) {
  if (!stat(path)?.isDirectory()) throw new Error('Expected a real directory: ' + path);
  return realpathSync(path);
}

function contains(root, path) {
  const rest = relative(root, path);
  return rest !== '..' && !rest.startsWith('..' + sep) && !isAbsolute(rest);
}

const identity = info => [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':');

// Include every relative name and content digest, including lazy-loaded assets.
// No links, junctions or special files are valid release inputs.
// seen carries digests hashed earlier in the same locked run: a file whose
// identity is unchanged keeps its digest, any other file is read again.
export function distribution(root, copy, files = new Map(), seen = null, build = release) {
  let entry;
  let mounted = false;
  function visit(folder) {
    for (const name of readdirSync(join(root, folder)).sort()) {
      const file = folder ? folder + '/' + name : name;
      const path = join(root, file);
      const info = lstatSync(path, { bigint: true });
      if (info.isDirectory()) {
        if (copy) mkdirSync(join(copy, file));
        visit(file);
        continue;
      }
      if (!info.isFile()) throw new Error('Unsupported release entry: ' + file);
      const chat = /^assets\/ChatView-[\w-]+\.js$/.test(file);
      const known = !copy && file !== 'index.html' && seen?.get(file);
      if (known && known.id === identity(info)) {
        files.set(file, known.digest);
        if (known.mounted) mounted = true;
        continue;
      }
      const bytes = readFileSync(path);
      const digest = sha(bytes);
      files.set(file, digest);
      if (file === 'index.html')
        entry = /<script\b[^>]*\bsrc=["']\/(assets\/[\w.-]+\.js)["']/i.exec(bytes.toString())?.[1];
      const mount = chat && bytes.includes('AskerDo');
      if (mount) mounted = true;
      if (seen) {
        const id = identity(info);
        if (id !== identity(lstatSync(path, { bigint: true }))) throw new Error('Release file changed during verification');
        seen.set(file, { id, digest, mounted: mount });
      }
      if (copy) writeFileSync(join(copy, file), bytes, { flag: 'wx' });
    }
  }
  visit('');
  if (!entry || !files.has(entry) || files.get(entry) === sha('') || !mounted)
    throw new Error('Missing T3 entry script or AskerDo ChatView');
  return sha(JSON.stringify([build, ...files]));
}

function read(root, initial = false) {
  const path = join(root, manifest);
  if (!stat(path) && initial && readdirSync(root).every(name => name === '.publishing')) return null;
  if (!stat(path)?.isFile()) throw new Error('Missing or unsafe release manifest');
  const state = JSON.parse(readFileSync(path, 'utf8'));
  const valid = id => typeof id === 'string' && buildId.test(id);
  // Format 1 holds one release. Format 2 adds previousRelease once a rollback crosses releases.
  const crossing = state?.format === 2;
  if (!(state?.format === 1 || crossing) || !releases.has(state.release) || !valid(state.selected) ||
      !(state.previous === null || (valid(state.previous) && state.previous !== state.selected)) ||
      (crossing && (state.previous === null || !releases.has(state.previousRelease) || state.previousRelease === state.release)))
    throw new Error('Invalid release manifest or incompatible T3 version');
  return { ...state, previousRelease: state.previous === null ? null : state.previousRelease ?? state.release };
}

function folder(root, build, id) {
  return join(root, verifiedRelease(build) + '-' + id);
}

function verified(root, build, id) {
  const path = directory(folder(root, build, id));
  if (distribution(path, undefined, undefined, null, build) !== id) throw new Error('Release digest mismatch');
  return path;
}

// Find the one immutable folder holding this digest, whichever verified release built it.
export function locate(store, id) {
  if (typeof id !== 'string' || !buildId.test(id)) throw new Error('Expected an exact frontend release digest');
  const root = directory(store);
  const found = readdirSync(root).filter(name => name.endsWith('-' + id) && releases.has(name.slice(0, -id.length - 1)));
  if (found.length !== 1) throw new Error('No single retained build for ' + id.slice(0, 8));
  const build = found[0].slice(0, -id.length - 1);
  return { release: build, path: directory(join(root, found[0])) };
}

function manifestState(release, selected, previousRelease, previous) {
  if (previous === null || previousRelease === release) return { format: 1, release, selected, previous };
  return { format: 2, release, selected, previous, previousRelease };
}

function select(root, build, selected, previousRelease, previous) {
  const path = verified(root, build, selected);
  const state = manifestState(build, selected, previousRelease, previous);
  const temp = join(root, manifest + '.' + randomUUID());
  writeFileSync(temp, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', flush: true });
  try {
    renameSync(temp, join(root, manifest));
  } finally {
    if (stat(temp)) unlinkSync(temp);
  }
  return { ...state, previousRelease: previous === null ? null : previousRelease, path };
}

function update(root, action) {
  const lock = join(root, '.publishing');
  mkdirSync(lock);
  try {
    return action();
  } finally {
    rmdirSync(lock);
  }
}

// build names the T3 release the distribution was built from, with its v prefix.
export function publish(dist, store, testedDigest = null, build = release) {
  verifiedRelease(build);
  const source = directory(dist);
  const target = resolve(store);
  const root = stat(target) ? directory(target) : join(directory(dirname(target)), basename(target));
  if (contains(source, root) || contains(root, source)) throw new Error('Release directories must be disjoint');
  if (!stat(root)) mkdirSync(root, { mode: 0o700 });
  return update(root, () => {
    const old = read(root, true);
    return scratch(root, stage => {
      const id = distribution(source, stage, undefined, null, build);
      if (testedDigest !== null && id !== testedDigest) throw new Error('Distribution changed during verification');
      const dest = folder(root, build, id);
      if (!stat(dest)) renameSync(stage, dest);
      if (id === old?.selected && build === old.release) return status(root);
      if (old) verified(root, old.release, old.selected);
      return select(root, build, id, old?.release ?? null, old?.selected ?? null);
    });
  });
}

// With expected, refuse a store whose selection was built for another T3 release.
export function status(store, expected = null) {
  const root = directory(store);
  const state = read(root);
  if (expected !== null && state.release !== verifiedRelease(expected))
    throw new Error('Selected build is for T3 ' + state.release + ', not ' + expected);
  return { ...state, path: verified(root, state.release, state.selected) };
}

export function rollback(store) {
  const root = directory(store);
  return update(root, () => {
    const { previous, previousRelease } = read(root);
    if (!previous) throw new Error('No previous build. Restore the bundled frontend in T3.');
    // Rolling back must still work if the selected build has disappeared.
    return select(root, previousRelease, previous, null, null);
  });
}
