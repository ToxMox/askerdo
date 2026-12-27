import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { observeReviewRequest } from '../host.mjs';
import { reviewTargetFields } from '../ui/reviewSelection.ts';
import { reviewReason } from './review-reason.mjs';
import { reviewKeys } from './review-client.mjs';

const unavailable = () => new Error('Request review unavailable');
const digest = fields => createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const pins = new WeakMap();

const stat = path => lstatSync(path, { throwIfNoEntry: false });

// Codex decides trust. Count the reviewed group once across both scopes.
// The private fixtures pass only a project to avoid consulting a real home.
export function configured(cwd, hook, userFolder) {
  try {
    if (!isAbsolute(cwd) || (process.platform === 'win32' && !/^[a-z]:\\/i.test(cwd))) return false;
    if (!Array.isArray(hook?.hooks?.Stop) || hook.hooks.Stop.length !== 1) return false;
    const dirs = [join(cwd,'.codex')];
    if (userFolder && relative(dirs[0],userFolder)) dirs.push(userFolder);
    let matches = 0;
    for (const dir of dirs) {
      if (!stat(dir)) continue;
      if (!isAbsolute(dir) || !stat(dir).isDirectory() || relative(dir, realpathSync.native(dir))) return false;
      const file = join(dir, 'hooks.json');
      const info = stat(file);
      if (!info) continue;
      const limit = dir === userFolder ? 1024*1024 : 65536;
      if (!info.isFile() || info.nlink !== 1 || info.size < 1 || info.size > limit) return false;
      const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/,''));
      const groups = data.hooks?.Stop ?? [];
      if (!Array.isArray(groups)) return false;
      const exact = groups.filter(group => isDeepStrictEqual(group,hook.hooks.Stop[0])).length;
      const copies = (JSON.stringify(data).match(/review-client\.mjs/gi) ?? []).length;
      if (copies && copies !== exact) return false;
      matches += exact;
    }
    return matches === 1;
  } catch { return false; }
}

export function openClaims(path) {
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    const info = stat(path + suffix);
    if (info && (!info.isFile() || info.nlink !== 1)) throw unavailable();
  }
  const db = new DatabaseSync(path, { timeout: 350, allowExtension: false });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL');
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view') LIMIT 1").get()) throw unavailable();
    return db;
  } catch (e) { db.close(); throw e; }
}

// Host-private. The client receives only a digest and a random challenge.
// Never let a message, hook or the command line provide a replacement binding.
export function bindReviewChannel(grant) {
  const pin = pins.get(grant);
  if (!pin || grant.status() !== 'armed') throw unavailable();
  pins.delete(grant);
  return pin;
}

// Match runtime.mjs exactly. The operator keeps one private database across
// launches. No new run, turn or project permissions can be recovered from it.
function claims(db, { environmentId, threadId, runId }, { nativeId, turnId }) {
  const keys = [digest([environmentId, threadId, runId]),
    digest(['codex-turn', environmentId, threadId, nativeId, turnId])];
  if (db.isTransaction) throw unavailable();
  db.exec('CREATE TABLE IF NOT EXISTS t3_reviewed_runs (digest TEXT PRIMARY KEY) WITHOUT ROWID');
  if (db.prepare('SELECT 1 FROM t3_reviewed_runs WHERE digest IN (?, ?)').get(...keys)) throw unavailable();
  const spend = db.prepare('INSERT OR IGNORE INTO t3_reviewed_runs (digest) VALUES (?), (?)');
  return current => {
    if (db.isTransaction) return false;
    db.exec('BEGIN IMMEDIATE');
    try {
      const accepted = spend.run(...keys).changes === 2 && current();
      db.exec(accepted ? 'COMMIT' : 'ROLLBACK');
      return accepted;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  };
}

// The host must establish the user's opt-in, continued intent, pauses,
// interruption, handoff and whether a decision blocks all work independently.
// T3 can veto for pending approvals, new input and visible work. Account for
// any additional work outside T3 in inspect(). A review makes no assertion
// that a requirement is missing or that the user allowed any new action.
export async function armRequestReview({ db, read, scope, signal, until, inspect, timeoutMs = 2000, selection } = {}) {
  if (!(db instanceof DatabaseSync) || !(signal instanceof AbortSignal) || typeof inspect !== 'function' ||
      !Number.isSafeInteger(until) || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000)
    throw unavailable();
  const { environmentId, projectId, threadId, cwd, instance, providerThreadId, runId, userMessageId } = scope ?? {};
  const selected = { environmentId, projectId, threadId, cwd, instance, providerThreadId, runId, userMessageId };
  // Direct in-process callers choose the current pin. A copied command
  // must match the exact pin from the original Guide observation.
  const copied = selection === undefined ? null : { expected: selection?.expected, textDigest: selection?.textDigest };
  const control = new AbortController();
  const cancellation = AbortSignal.any([signal, control.signal]);
  let state = 'armed', checking = false, committed = false;
  function retire(reason) {
    if (state !== 'armed') return;
    state = committed && reason !== 'used' ? 'spent' : reason;
    control.abort();
  }
  function status() {
    if (state !== 'armed') return state;
    if (signal.aborted) retire('cancelled');
    else if (Date.now() >= until) retire('expired');
    if (state !== 'armed') return state;
    try {
      const view = inspect();
      if (view instanceof Promise) void view.catch(() => {});
      if (signal.aborted || view?.authorized === false || view?.intent === 'pause' ||
          view?.interrupted === true || view?.handoff === true || view?.paused === true || view?.finished === true)
        retire('cancelled');
      else if (view?.authorized !== true || typeof view.then === 'function' ||
          view.fresh !== true || view.intent !== 'continue' ||
          view.interrupted !== false || view.handoff !== false || view.waitingForUser !== false ||
          ['paused', 'finished', 'pendingApproval', 'userInputQueued', 'workInFlight'].some(
            key => key in view && view[key] !== false)) retire('unavailable');
    } catch { retire('unavailable'); }
    return state;
  }
  const current = deadline => status() === 'armed' && Date.now() < deadline;
  // Bound even an injected reader that fails to honor cancellation. The
  // authenticated RPC reader also closes its underlying request on abort.
  async function observe(deadline, phase) {
    if (!current(deadline)) throw unavailable();
    let abort;
    const stopped = new Promise((_, reject) => {
      abort = () => reject(unavailable());
      cancellation.addEventListener('abort', abort, { once: true });
    });
    const timer = setTimeout(() => retire(Date.now() >= until ? 'expired' : 'unavailable'), deadline - Date.now());
    try {
      const pin = await Promise.race([stopped, observeReviewRequest(read, selected, cancellation, phase)]);
      if (!current(deadline)) throw unavailable();
      return pin;
    } finally {
      clearTimeout(timer);
      cancellation.removeEventListener('abort', abort);
    }
  }

  const deadline = () => Math.min(until, Date.now() + timeoutMs);
  let pin, claim;
  try {
    const end = deadline();
    pin = await observe(end, 'select');
    if (copied && digest(reviewTargetFields(selected, pin, copied.textDigest)) !== copied.expected)
      throw unavailable();
    claim = claims(db, selected, pin);
    if (!current(end)) throw unavailable();
  } catch { throw unavailable(); }

  async function stop(event) {
    if (state !== 'armed' || checking || event?.hook_event_name !== 'Stop' ||
        event.session_id !== pin.nativeId || event.turn_id !== pin.turnId || event.cwd !== cwd ||
        event.agent_id != null || event.agent_type != null ||
        event.parent_thread_id != null || event.parent_session_id != null) return {};
    checking = true;
    try {
      if (event.stop_hook_active !== false) return {};
      const end = deadline();
      const latest = await observe(end, 'stop');
      if (Object.keys(pin).some(key => pin[key] !== latest[key])) return {};
      committed = claim(() => current(end));
      if (!committed || !current(end)) return {};
      retire('used');
      return { decision: 'block', reason: reviewReason };
    } catch { return {}; }
    finally {
      // Only the first matching Stop can ask. A failed observation or a
      // lost response never creates another allowance.
      if (status() === 'armed') retire('unavailable');
    }
  }
  const grant = Object.freeze({ stop, status, cancel: () => retire('cancelled') });
  pins.set(grant, {
    ...reviewKeys(cwd, pin.nativeId, pin.turnId), until, signal, retired: control.signal,
    stop: () => stop({ hook_event_name: 'Stop', cwd, session_id: pin.nativeId,
      turn_id: pin.turnId, stop_hook_active: false }),
  });
  return grant;
}
