// Host side only. The trusted user installation owns the parent folder.
// A fresh Stop proves knowledge of the bound native identifiers, then
// validates a signed response to its own random challenge. Only the client
// can format the fixed review text. There is no message or command channel.
import { createPublicKey, KeyObject, randomBytes, sign, timingSafeEqual } from 'node:crypto';
import { closeSync, constants, lstatSync, openSync, readFileSync, realpathSync, unlinkSync, watch, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { bindReviewChannel } from './review.mjs';
import { reviewLimit } from './review-client.mjs';
import { reviewReason } from './review-reason.mjs';

const unavailable = () => new Error('Local review channel unavailable');
const stat = path => lstatSync(path, { throwIfNoEntry: false });
const safe = path => stat(path)?.isDirectory() && !relative(path, realpathSync.native(path));

function read(path, size) {
  const info = stat(path);
  if (!info || info.size === 0) return;
  if (!info.isFile() || info.nlink !== 1 || info.size !== size) throw unavailable();
  const data = readFileSync(path, 'utf8');
  if (data.length !== size) throw unavailable();
  return data;
}

export function reviewPublicPin(key) {
  if (!(key instanceof KeyObject) || key.type !== 'private' || key.asymmetricKeyType !== 'ed25519') throw unavailable();
  return createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64url');
}

export function openReviewChannel({ folder, key, grant } = {}) {
  if (typeof folder !== 'string' || !isAbsolute(folder) || resolve(folder) !== folder) throw unavailable();
  const pending = join(folder, 'pending');
  const requests = join(folder, 'requests');
  const trusted = () => safe(folder) && safe(pending) && safe(requests);
  if (!trusted()) throw unavailable();
  const publicPin = reviewPublicPin(key);
  const { id, until, challenge, receipt, stop, signal, retired } = bindReviewChannel(grant);
  if (until <= Date.now() || until - Date.now() > reviewLimit) throw unavailable();
  const nonce = randomBytes(32).toString('hex');
  const marker = join(pending, id);
  const request = join(requests, nonce);
  const response = join(pending, nonce + '.reply');
  const ready = nonce + ' ' + until;
  const finished = Promise.withResolvers();
  // T3 may terminate the entire Windows process tree on terminal close.
  // libuv 1.52 uses the Windows CRT _O_TEMPORARY (0x0040) for delete on
  // last close. Hold only files we create exclusively. A crash cannot leave
  // a marker that blocks the next review of this turn. The client's
  // single-use challenge still belongs to the client until validated.
  const handles = [];
  function publish(path, data) {
    if (process.platform !== 'win32') return writeFileSync(path, data, { flag: 'wx', mode: 0o600 });
    const temporary = 0x0040;
    const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | temporary, 0o600);
    handles.push(fd);
    writeFileSync(fd, data);
  }
  let watcher, timer, checking = false, published = false, closed = false, answer, original;
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    watcher?.close();
    signal.removeEventListener('abort', close);
    retired.removeEventListener('abort', withdrawn);
    if (grant.status() === 'armed') grant.cancel();
    // Closing handles cannot erase a different file later placed at the
    // same name. Other files still require an exact content match.
    const owned = handles.length ? [] : [[marker, published && ready], [response, answer]];
    for (const fd of handles) {
      try { closeSync(fd); } catch { /* The OS also closes handles on exit. */ }
    }
    for (const [file, content] of [...owned, [request, original]]) {
      try { if (content && trusted() && read(file, content.length) === content) unlinkSync(file); }
      catch { /* The signed response expires and cannot be reused. */ }
    }
    // The durable claim precedes signing. Only a successful write means
    // we issued a reply. Neither outcome allows a second intervention.
    const status = grant.status();
    finished.resolve(status === 'used' && answer === undefined ? 'spent' : status);
  }
  function withdrawn() {
    if (grant.status() !== 'used') close();
  }
  function expire() {
    if (closed) return;
    if (Date.now() >= until) return close();
    timer = setTimeout(expire, Math.max(1, until - Date.now()));
  }
  function current() {
    return !closed && !signal.aborted && Date.now() < until && trusted() && read(marker, ready.length) === ready;
  }
  async function consume() {
    if (closed || checking || !published) return;
    try {
      if (!current() || grant.status() !== 'armed') return close();
      const data = read(request, 129);
      if (!data) return;
      checking = true;
      if (!/^[a-f0-9]{64} [a-f0-9]{64}$/.test(data)) return close();
      const [value, proof] = data.split(' ');
      if (!timingSafeEqual(Buffer.from(challenge(nonce, value)), Buffer.from(proof))) return close();
      original = data;
      const result = await stop();
      if (!current() || grant.status() !== 'used' || result.decision !== 'block' || result.reason !== reviewReason ||
          read(request, 129) !== original) return close();
      const signature = sign(null, receipt(nonce, value, until), key).toString('base64url');
      publish(response, signature);
      answer = signature;
      // Let the one waiting process read its response. A missing consumer
      // still spends the allowance. Cancellation removes it immediately.
      clearTimeout(timer);
      timer = setTimeout(close, Math.max(0, Math.min(3500, until - Date.now())));
    } catch { close(); }
  }
  try {
    // A directory event can arrive before the writer finishes. Observe
    // both creation and content changes. A missed notification is quiet.
    watcher = watch(requests, (_, filename) => {
      if (filename === nonce || filename === null) void consume();
    });
    watcher.on('error', close);
    if (grant.status() !== 'armed' || stat(request) || stat(response)) throw unavailable();
    publish(marker, ready);
    published = true;
    signal.addEventListener('abort', close, { once: true });
    retired.addEventListener('abort', withdrawn, { once: true });
    timer = setTimeout(expire, Math.max(0, until - Date.now()));
    void consume();
    return Object.freeze({ publicPin, close, done: finished.promise });
  } catch {
    close();
    throw unavailable();
  }
}
