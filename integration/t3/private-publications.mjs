// Windows only. Short-lived private files the desktop reads by name. Every file
// this writer creates is exclusive, 0600 and delete on last close (libuv maps
// 0x0040 to _O_TEMPORARY), so an abrupt exit leaves none behind. The caller
// holds an exclusive host lease and keeps its own revision floor.
import { randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

const temporary = 0x0040;
// A former instance wrote one short value; anything larger is not ours.
const staleLimit = 64 * 1024;
const unavailable = () => new Error('Private publication unavailable');
const stat = path => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const trusted = folder => stat(folder)?.isDirectory() && !relative(folder, realpathSync.native(folder));
const same = (info, entry) => info?.isFile() && info.nlink === 1n && info.ino === entry.ino && info.dev === entry.dev;
const stale = info => info.isFile() && info.nlink === 1n && info.size <= BigInt(staleLimit);

export function createPrivatePublications() {
  if (process.platform !== 'win32') return;
  const live = new Map();
  let closed = false;

  function create(folder, base, text) {
    const at = join(folder, '.' + base + '.' + randomBytes(12).toString('hex'));
    const fd = openSync(at, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | temporary, 0o600);
    try {
      writeFileSync(fd, text);
      const own = fstatSync(fd, { bigint: true });
      const entry = { fd, at, ino: own.ino, dev: own.dev };
      if (!same(own, entry) || own.size !== BigInt(Buffer.byteLength(text)) || !same(stat(at), entry)) throw unavailable();
      return entry;
    } catch (error) {
      closeSync(fd);
      throw error;
    }
  }

  // Moves only a file whose identity is ours; a swap seen afterwards goes back.
  function move(entry, to) {
    if (!same(stat(entry.at), entry) || stat(to)) return false;
    const from = entry.at;
    renameSync(from, to);
    if (same(stat(to), entry)) {
      entry.at = to;
      return true;
    }
    try { if (!stat(from)) renameSync(to, from); } catch { /* a foreign file stays where it now is */ }
    throw unavailable();
  }

  function replace(file, text) {
    if (closed || typeof file !== 'string' || typeof text !== 'string' ||
        !isAbsolute(file) || resolve(file) !== file) throw unavailable();
    const folder = dirname(file), base = basename(file);
    if (!base || !trusted(folder)) throw unavailable();
    const prior = live.get(file);
    const current = stat(file);
    if (current && !(prior ? same(current, prior) : stale(current))) throw unavailable();
    let next;
    try {
      next = create(folder, base, text);
      if (prior && prior.at === file && !move(prior, join(folder, '.' + base + '.' + randomBytes(12).toString('hex')))) {
        throw unavailable();
      }
      // A stale file from a former instance is the one thing a publication overwrites.
      const left = stat(file);
      if (left && (prior || !current || !stale(left) || left.ino !== current.ino || left.dev !== current.dev)) {
        throw unavailable();
      }
      renameSync(next.at, file);
      if (!same(stat(file), next)) throw unavailable();
      next.at = file;
    } catch {
      if (next) {
        try { closeSync(next.fd); } catch { /* the OS closes it on exit */ }
      }
      if (prior && prior.at !== file) {
        try { move(prior, file); } catch { /* still held; it retires on close */ }
      }
      throw unavailable();
    }
    live.set(file, next);
    if (prior) {
      try { closeSync(prior.fd); } catch { /* the OS closes it on exit */ }
    }
  }

  function owns(file) {
    const entry = !closed && live.get(file);
    return !!entry && entry.at === file && same(stat(file), entry);
  }

  // Closing our handle deletes our file only, wherever it is now. A successor's
  // file at the name stays. Moving it aside first frees the name at once, even
  // while a reader still has it open.
  function retire(file) {
    const entry = live.get(file);
    if (!entry) return;
    live.delete(file);
    try {
      if (entry.at === file) move(entry, join(dirname(file), '.' + basename(file) + '.' + randomBytes(12).toString('hex')));
    } catch { /* a reader without delete sharing keeps it at the name until it closes */ }
    try { closeSync(entry.fd); } catch { /* the OS closes it on exit */ }
  }

  function close() {
    if (closed) return;
    closed = true;
    // Closing a handle retires only our own file, whatever name it holds now.
    for (const entry of live.values()) {
      try { closeSync(entry.fd); } catch { /* the OS closes it on exit */ }
    }
    live.clear();
  }

  return Object.freeze({ replace, owns, retire, close });
}
