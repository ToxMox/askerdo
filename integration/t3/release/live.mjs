// Install into a dedicated user-selected T3 development directory. T3 watches
// index.html. Keep old content-addressed chunks available through the reload.
import { createHash } from 'node:crypto';
import {
  copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { panelHome, programFiles } from '../../../lib/places.mjs';
import { treeHashes } from '../install/files.mjs';
import { distribution, parseRelease, scratch, status, verifiedRelease } from './store.mjs';

const exists = path => lstatSync(path, { throwIfNoEntry: false });
// Folders other installers keep beside the watched one.
const beside = new Set(['.installing', 'native', 'companions', 'terminals', 'finish-reviews', 'previous']);
const mutable = new Set(['.vite/manifest.json', 'third-party-licenses.json', 'epub-preview.html', 'index.html']);
function realDirectory(path) {
  if (!exists(path)?.isDirectory() || realpathSync.native(path) !== resolve(path))
    throw new Error('Refusing a redirected or missing deployment directory');
}

// The receipt names the release of the watched files and the folder T3 was
// pointed at. Receipts before format 2 omit folder: it is the release name.
// The package that wrote it can be newer than this copy, so any T3 version is read.
export function readReceipt(text) {
  const receipt = typeof text === 'string' ? JSON.parse(text) : text;
  const folder = receipt?.folder ?? receipt?.release;
  if (!parseRelease(receipt?.release) || !/^[a-f0-9]{64}$/.test(receipt.selected) ||
      !/^[a-f0-9]{64}$/.test(receipt.digest) || typeof folder !== 'string' || !parseRelease(folder))
    throw new Error('Unknown or unverified install receipt');
  return { ...receipt, folder };
}

// Read and verify the watched install under parent (lib/places.mjs). The folder
// stays where the first install put it (v0.1.16 on existing PCs) across releases.
export function watchedInstall(parent, { expectedRelease, copy, files, seen } = {}) {
  const root = panelHome(parent);
  realDirectory(root);
  const stamp = join(root, 'installed.json');
  if (!exists(stamp)?.isFile()) throw new Error('Missing install receipt');
  const receipt = readReceipt(readFileSync(stamp, 'utf8'));
  if (expectedRelease !== undefined && expectedRelease !== receipt.release)
    throw new Error('The installed frontend needs its matching replay server');
  const path = join(root, receipt.folder);
  realDirectory(path);
  if (distribution(path, copy, files, seen, receipt.release) !== receipt.digest)
    throw new Error('Watched files differ from their receipt');
  return { root, path, folder: receipt.folder, release: receipt.release, selected: receipt.selected, digest: receipt.digest };
}

// Decide an install from names and digests: refuse a collision, else return every
// file the watched folder will hold and the digest its receipt will record.
// installed is the current release, or null for a first install.
export function merge(installed, current, own, next, target) {
  // A debug map names its sources' folders, which another Nightly or a builder on another system can have elsewhere
  // while the script beside it is the same. Require the exact script on both sides.
  const crossing = installed && installed !== own;
  for (const [file, digest] of current) {
    const shell = !file.startsWith('assets/');
    if (!next.has(file) && shell && !crossing) throw new Error('Missing static file: ' + file);
    if (!next.has(file) || next.get(file) === digest || mutable.has(file) || (crossing && shell)) continue;
    if (file.endsWith('.js.map')) {
      const script = file.slice(0, -4);
      if (current.has(script) && current.get(script) === next.get(script)) continue;
    }
    throw new Error('Asset collision: ' + file);
  }
  // Windows and a Mac give names differing only in case one path. Refuse those, and a file
  // sharing a folder's name, before any file moves.
  const names = new Map();
  // Empty folders have no receipt entry. Check their names without rereading file contents.
  function indexFolders(folder) {
    for (const entry of readdirSync(join(target, folder), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const path = folder + entry.name;
      names.set(path.toLowerCase(), path + '/');
      indexFolders(path + '/');
    }
  }
  if (target) indexFolders('');
  for (const file of [...current.keys(), ...next.keys()]) {
    const parts = file.split('/');
    for (let count = 1; count <= parts.length; count++) {
      const path = parts.slice(0, count).join('/');
      const name = count < parts.length ? path + '/' : path;
      const held = names.get(path.toLowerCase());
      if (held !== undefined && held !== name) throw new Error('Path collision: ' + file);
      names.set(path.toLowerCase(), name);
    }
  }
  // distribution walks each folder in name order. NUL sorts a folder as its bare name.
  const files = new Map([...current, ...next].map(([file]) => [file.replaceAll('/', '\0'), file])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, file]) => [file, next.get(file) ?? current.get(file)]));
  const digest = createHash('sha256').update(JSON.stringify([verifiedRelease(own), ...files])).digest('hex');
  return { files, digest };
}

// The hashed scripts no start page here reaches: what builds before this one left behind.
// Only names a build makes are candidates, and every page and manifest outside assets/ is a start. `at` says where a
// file is read, for a build whose pages are put away.
export function leftBehind(target, files, at = file => join(target, file)) {
  const names = new Map([...files.keys()].filter(file => /^assets\/[^/]+$/.test(file)).map(file => [file.slice(7), file]));
  const reached = new Set(), todo = [...files.keys()].filter(file => !file.startsWith('assets/') && /\.(?:html|json)$/.test(file));
  while (todo.length) {
    const text = readFileSync(at(todo.pop()), 'latin1');
    for (const [name] of text.matchAll(/[\w.-]+\.\w+/g)) {
      const file = names.get(name);
      if (!file || reached.has(file)) continue;
      reached.add(file);
      if (/\.(?:js|css|html|json)$/.test(file)) todo.push(file);
    }
  }
  return [...names.values()].filter(file => /-[\w-]{8}\.\w+(?:\.map)?$/.test(file) && !reached.has(file.replace(/\.map$/, '')));
}

// The install root, its one watched folder and what its receipt recorded.
function place(parent, own) {
  realDirectory(parent);
  const root = panelHome(parent);
  if (!exists(root)) mkdirSync(root, { mode: 0o700 });
  realDirectory(root);
  const stamp = join(root, 'installed.json');
  if (exists(stamp) && !exists(stamp).isFile()) throw new Error('Unsafe install receipt');
  const receipt = exists(stamp) ? readFileSync(stamp, 'utf8') : null;
  const previous = receipt === null ? null : readReceipt(receipt);
  // T3 keeps its custom frontend path, so a later release reuses the watched folder.
  const folder = previous?.folder ?? own;
  return { root, stamp, receipt, previous, folder, target: join(root, folder), lock: join(root, '.installing') };
}

const alive = pid => {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
};
const json = path => JSON.parse(readFileSync(path, 'utf8'));

// Whether the installer that left this lock still works.
// Other installers here take the same lock as an empty folder and name no process.
export function installing(lock, running = alive) {
  const file = join(lock, 'owner.json'), owner = exists(file) ? json(file).pid : null;
  return owner !== process.pid && (owner ? running(owner) : Date.now() - exists(lock).mtimeMs < 600000);
}

// Undo an install that was stopped part way. The journal names every file it
// was about to add or replace and holds the replaced ones, so no package is needed.
export function recover(parent, running = alive) {
  const root = panelHome(parent);
  if (!exists(root)) return 'clean';
  realDirectory(root);
  const lock = join(root, '.installing');
  if (!exists(lock)) return 'clean';
  realDirectory(lock);
  const names = readdirSync(lock);
  if (installing(lock, running)) return 'busy';
  const stamp = join(root, 'installed.json');
  let state = 'undone';
  if (names.includes('plan.json')) {
    const plan = json(join(lock, 'plan.json'));
    const target = join(root, parseRelease(plan.folder) ? plan.folder : '');
    const receipt = exists(stamp) ? readFileSync(stamp, 'utf8') : null;
    if (receipt !== plan.receipt) {
      keep(root, lock);
      state = 'finished';
    } else {
      if (plan.receipt === null) rmSync(target, { recursive: true, force: true });
      else {
        for (const file of plan.replaced) copyFileSync(join(lock, 'old', file), join(target, file));
        for (const file of plan.added) rmSync(join(target, file), { force: true });
        for (const file of plan.stale ?? []) if (exists(join(lock, 'stale', file))) renameSync(join(lock, 'stale', file), join(target, file));
      }
    }
  }
  for (const name of readdirSync(root)) if (name.startsWith('askerdo-web-')) rmSync(join(root, name), { recursive: true, force: true });
  rmSync(lock, { recursive: true, force: true });
  return state;
}

// What the last install replaced is all it takes to go back once. With `past` the build before stays the one to go back
// to: what it lacks comes from this install, and its own files win. Stopped at any point, the next run goes on with it.
function keep(root, lock) {
  const previous = join(root, 'previous'), ready = join(lock, 'previous'), file = join(lock, 'plan.json');
  const write = (path, data) => { writeFileSync(path + '.new', JSON.stringify(data), { flush: true }); renameSync(path + '.new', path); };
  let plan = json(file);
  if (plan.receipt === null) return rmSync(previous, { recursive: true, force: true });
  if (!exists(join(ready, 'plan.json'))) {
    const old = join(lock, 'old');
    // It was in its place already.
    if (plan.replaced.length && !exists(old) && !exists(join(ready, 'old'))) return undefined;
    if (plan.past) {
      const first = json(join(previous, 'plan.json')), there = name => exists(join(root, plan.folder, name));
      for (const name of first.replaced) {
        mkdirSync(dirname(join(old, name)), { recursive: true });
        copyFileSync(join(previous, 'old', name), join(old, name));
      }
      plan = { ...plan, past: false, receipt: first.receipt, replaced: [...new Set([...plan.replaced, ...first.replaced])].filter(there) };
      write(file, plan);
    }
    mkdirSync(ready, { recursive: true, mode: 0o700 });
    if (exists(old)) renameSync(old, join(ready, 'old'));
    write(join(ready, 'plan.json'), plan);
  }
  rmSync(previous, { recursive: true, force: true });
  return renameSync(ready, previous);
}

function locked(lock, action) {
  mkdirSync(lock);
  try {
    writeFileSync(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid }), { flush: true });
    return action();
  } catch (error) {
    if (exists(join(lock, 'plan.json'))) recover(dirname(dirname(lock)));
    throw error;
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

// Move the files of next that differ from current out of from, index.html last.
function change({ root, stamp, receipt, previous, folder, target, lock }, { from, own, selected, current, next, files, seen, repair, stale = [], past = false }) {
  const crossing = previous && previous.release !== own;
  const changed = [...next.keys()].filter(file => next.get(file) !== current.get(file));
  const added = changed.filter(file => !current.has(file));
  const replaced = changed.filter(file => current.has(file));
  for (const file of replaced) {
    const old = join(lock, 'old', file);
    mkdirSync(dirname(old), { recursive: true });
    copyFileSync(join(target, file), old);
    if (createHash('sha256').update(readFileSync(old)).digest('hex') !== current.get(file)) throw new Error('Cannot keep the earlier file: ' + file);
  }
  const plan = join(lock, 'plan.json');
  writeFileSync(plan + '.new', JSON.stringify({ receipt, folder, added, replaced, stale, past }), { flag: 'wx', flush: true });
  renameSync(plan + '.new', plan);
  if (!previous) {
    renameSync(from, target);
  } else {
    const install = file => {
      const dest = join(target, file);
      mkdirSync(dirname(dest), { recursive: true });
      realDirectory(dirname(dest));
      if (!current.has(file) && exists(dest)) throw new Error('Unexpected destination: ' + file);
      renameSync(join(from, file), dest);
    };
    const late = file => mutable.has(file) || (crossing && !file.startsWith('assets/'));
    for (const file of changed) if (!late(file)) install(file);
    for (const file of changed) if (late(file) && !mutable.has(file)) install(file);
    for (const file of mutable) if (changed.includes(file)) install(file);
  }
  if (repair) for (const file of current.keys()) if (!next.has(file)) rmSync(join(target, file));
  // They wait beside the journal until the receipt is written. One that is still open stays.
  mkdirSync(join(lock, 'stale/assets'), { recursive: true });
  for (const file of stale) try { renameSync(join(target, file), join(lock, 'stale', file)); files.delete(file); } catch { /* in use */ }
  for (const file of changed) seen.delete(file);
  const installed = new Map();
  const digest = distribution(target, undefined, installed, seen, own);
  for (const [file, hash] of files) {
    if (installed.get(file) !== hash) throw new Error('Installed file changed: ' + file);
  }
  if (installed.size !== files.size) throw new Error('Unexpected extra files');
  const pending = join(lock, 'receipt.json');
  writeFileSync(pending, JSON.stringify({ release: own, selected, digest, folder }), { flag: 'wx', flush: true });
  renameSync(pending, stamp);
  if (repair) rmSync(join(root, 'previous'), { recursive: true, force: true });
  else keep(root, lock);
  return { path: target, release: own, selected, changed: true };
}

// Hash each file once per run and re-read only those whose identity changed after that.
function verifiedFiles({ previous, target }, seen = new Map()) {
  const current = new Map();
  realDirectory(target);
  if (previous.digest !== distribution(target, undefined, current, seen, previous.release))
    throw new Error('Unexpected development files. Restore the immutable release.');
  return { current, seen };
}

export function deploy(store, parent, expected) {
  return deployBuild(status(store), parent, expected);
}

// build is one verified distribution: its folder, T3 release and digest.
// `past` keeps the way back to the build before the one in use, which this one takes the place of.
export function deployBuild(build, parent, expected, hashed = new Map(), past = false) {
  if (expected !== build.selected) throw new Error('Selected release changed');
  const own = build.release;
  const { root, lock } = place(parent, own);
  return locked(lock, () => {
    const here = place(parent, own);
    const { previous, target } = here;
    let current = new Map(), seen = new Map();
    if (previous) {
      ({ current, seen } = verifiedFiles(here, hashed));
      if (previous.selected === expected && previous.release === own)
        return { path: target, release: own, selected: expected, changed: false };
    } else if (readdirSync(root).some(file => !beside.has(file))) {
      throw new Error('Expected an unused development folder');
    }
    return scratch(root, stage => {
      const next = new Map();
      if (distribution(build.path, stage, undefined, null, own) !== expected ||
          distribution(stage, undefined, next, null, own) !== expected)
        throw new Error('Staged frontend changed');
      const { files } = merge(previous?.release ?? null, current, own, next, previous ? target : undefined);
      // The build in use stays whole, for a go back and for windows that still show it.
      const old = file => { const put = join(root, 'previous/old', file); return exists(put) ? put : join(target, file); };
      const back = past && previousBuild(parent) ? new Set(leftBehind(target, current, old)) : null;
      const stale = previous ? leftBehind(target, current).filter(file => !next.has(file) && (!back || back.has(file))) : [];
      return change(here, { from: stage, own, selected: expected, current, next, files, seen, stale, past: !!back });
    });
  });
}

// The watched files no longer match their receipt. Make the folder hold exactly
// this build: nothing else in it can be trusted, so there is no going back.
export function repairBuild(build, parent, expected) {
  if (expected !== build.selected) throw new Error('Selected release changed');
  const { root, lock } = place(parent, build.release);
  return locked(lock, () => {
    const here = place(parent, build.release);
    if (!here.previous) throw new Error('Missing install receipt');
    mkdirSync(here.target, { recursive: true });
    realDirectory(here.target);
    const current = new Map(Object.entries(treeHashes(here.target)));
    return scratch(root, stage => {
      const next = new Map();
      if (distribution(build.path, stage, undefined, null, build.release) !== expected ||
          distribution(stage, undefined, next, null, build.release) !== expected) throw new Error('Staged frontend changed');
      return change(here, { from: stage, own: build.release, selected: expected, current, next, files: next, seen: new Map(), repair: true });
    });
  });
}

// The build a go back would return to, or null.
export function previousBuild(parent) {
  const file = join(panelHome(parent), 'previous', 'plan.json');
  if (!exists(file)?.isFile()) return null;
  return readReceipt(json(file).receipt);
}

// Put back what the last install replaced. Its newer chunks stay until the next update, for windows
// still using them. Going back twice returns to the newer build.
export function goBack(parent) {
  const back = previousBuild(parent);
  if (!back) throw new Error('No earlier frontend to go back to');
  const { root, lock } = place(parent, back.release);
  return locked(lock, () => {
    const here = place(parent, back.release);
    if (!here.previous) throw new Error('Missing install receipt');
    const { current, seen } = verifiedFiles(here);
    const saved = join(root, 'previous');
    return scratch(root, stage => {
      const next = new Map();
      for (const file of json(join(saved, 'plan.json')).replaced) {
        const bytes = readFileSync(join(saved, 'old', file));
        mkdirSync(dirname(join(stage, file)), { recursive: true });
        writeFileSync(join(stage, file), bytes, { flag: 'wx' });
        next.set(file, createHash('sha256').update(bytes).digest('hex'));
      }
      const files = new Map([...current].map(([file, hash]) => [file, next.get(file) ?? hash]));
      return change(here, { from: stage, own: back.release, selected: back.selected, current, next, files, seen });
    });
  });
}

if (import.meta.main) {
  const [store, expected] = process.argv.slice(2);
  if (!store || !expected || !programFiles()) throw new Error('Expected release store and exact SHA-256 on Windows or a Mac');
  console.log(JSON.stringify(deploy(store, programFiles(), expected)));
}
