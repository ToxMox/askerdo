// A local mailbox for guard reminders. A host opens a short-lived assignment
// for one provider session in one checkout, feeds it readings through
// workerStep, and the session's own command hook takes at most one canned
// reminder per queued stage. Rows hold hashes, stages and worker counters only:
// no reminder text, hook input, board state or path in clear.
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { isAbsolute, join, normalize, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { commandNotice, invocationNotice } from './invocation-notice.mjs';
import { REMINDERS } from './reminder-text.mjs';
import { reminderObservation } from './reminder-reading.mjs';
export { REMINDERS };

const FILE = 'reminders.sqlite';
const VERSION = 1;
const PROVIDERS = ['antigravity', 'codex'];
export const DEFAULT_TTL_MS = 30 * 60 * 1000;
export const MAX_TTL_MS = 2 * 60 * 60 * 1000;

const id = v => typeof v === 'string' && !!v && v === v.trim() && !/[\x00-\x1f\x7f]/.test(v);
const count = n => n === undefined || (Number.isSafeInteger(n) && n > 0);
const hash = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const place = cwd => {
  const p = normalize(resolve(cwd)).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? p.toLowerCase() : p;
};
const sessionKey = (provider, nativeId) => hash(['session', provider, nativeId]);
const bindKey = (provider, nativeId, cwd) => hash(['bind', provider, nativeId, place(cwd)]);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS assignment (
  id TEXT PRIMARY KEY, session TEXT NOT NULL UNIQUE, bind TEXT NOT NULL UNIQUE,
  policy TEXT NOT NULL, state TEXT, ttl INTEGER NOT NULL, expires INTEGER NOT NULL,
  delivered INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS pending (
  id TEXT PRIMARY KEY REFERENCES assignment(id) ON DELETE CASCADE,
  stage TEXT NOT NULL CHECK (stage IN ('soft', 'hard')));`;

function policyOf(p = {}) {
  const { on, soft, hard, remind, strategy } = p;
  if (typeof on !== 'boolean' || ![soft, hard, remind].every(count) ||
      ![undefined, 'handoff', 'compact'].includes(strategy)) throw new Error('Invalid guard policy');
  return { on, soft, hard, remind, strategy };
}

function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Host side. dir is an explicit absolute local folder the host owns. A host
// that hands out its own notices passes null and leaves nothing on disk.
export function openMailbox(dir, { now = Date.now } = {}) {
  if (dir !== null) {
    if (typeof dir !== 'string' || !isAbsolute(dir)) throw new Error('Mailbox needs an absolute directory');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const db = new DatabaseSync(dir === null ? ':memory:' : join(dir, FILE));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version !== 0 && version !== VERSION) {
    db.close();
    throw new Error('Unknown mailbox version');
  }
  db.exec(SCHEMA + `PRAGMA user_version = ${VERSION};`);
  const purge = () => db.prepare('DELETE FROM assignment WHERE expires <= ?').run(now());
  const unread = aid => !!db.prepare('SELECT 1 FROM pending WHERE id = ?').get(aid);
  // Inside the caller's transaction, roll back only a stage the worker never took.
  function discardUnread(aid, state) {
    if (db.prepare('DELETE FROM pending WHERE id = ?').run(aid).changes) Object.assign(state, state.heard);
    delete state.heard;
  }
  const live = aid => db.prepare('SELECT * FROM assignment WHERE id = ? AND expires > ?').get(aid, now());

  return {
    // One live assignment per provider session, whatever its checkout.
    open({ provider, nativeId, cwd, ttlMs = DEFAULT_TTL_MS, policy, heard }) {
      if (!PROVIDERS.includes(provider) || !id(nativeId) || typeof cwd !== 'string' || !isAbsolute(cwd))
        throw new Error('Invalid assignment');
      if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0 || ttlMs > MAX_TTL_MS) throw new Error('Invalid lifetime');
      const kept = JSON.stringify(policyOf(policy));
      return tx(db, () => {
        purge();
        const aid = randomUUID();
        try {
          db.prepare('INSERT INTO assignment (id, session, bind, policy, ttl, expires) VALUES (?, ?, ?, ?, ?, ?)')
            .run(aid, sessionKey(provider, nativeId), bindKey(provider, nativeId, cwd), kept, ttlMs, now() + ttlMs);
        } catch (e) {
          if (/UNIQUE/.test(e.message)) throw new Error('Session already has a live assignment');
          throw e;
        }
        if (heard) db.prepare('UPDATE assignment SET state = ? WHERE id = ?')
          .run(JSON.stringify({ kind: 'native', id: aid, generation: 1, sequence: 0, ...heard }), aid);
        return { id: aid };
      });
    },

    // What the worker has really been told, leaving out an unread notice.
    heard(aid) {
      const row = db.prepare('SELECT state FROM assignment WHERE id = ?').get(aid);
      const state = row?.state && JSON.parse(row.state);
      const { last, wrap, restore } = (state && unread(aid) ? state.heard : state) || {};
      return last || wrap ? { last, wrap: wrap ?? null, restore: !!restore } : undefined;
    },

    // A reading renews the lifetime. Returns the stage queued, if any.
    async put(aid, { tokens, autoCompactAt, sequence, compacted } = {}) {
      // Only the host evaluates policy. A packaged hook needs no board or
      // worker modules and can return only the two built-in reminders.
      const { workerStep } = await import('./workers.mjs');
      return tx(db, () => {
        purge();
        const row = live(aid);
        if (!row) throw new Error('No live assignment');
        const policy = { ...JSON.parse(row.policy), autoCompactAt };
        const event = { kind: 'native', id: aid, generation: 1, sequence, status: 'running', fresh: true,
          canNotify: true, tokens, ...(compacted === true ? { compacted: true } : {}) };
        const before = row.state ? JSON.parse(row.state) : undefined;
        if (compacted === true && before) discardUnread(aid, before);
        const { state, notice } = workerStep(before, event, policy);
        // What the worker had heard before its unread notice, for a limit change to fall back to.
        if (notice) state.heard = compacted === true ? { last: 0, wrap: before?.wrap ?? null, restore: !!before?.wrap }
          : unread(aid) && before.heard || { last: before?.last ?? 0, wrap: before?.wrap ?? null, restore: !!before?.restore };
        state.autoCompactAt = autoCompactAt;
        db.prepare('UPDATE assignment SET state = ?, expires = ? WHERE id = ?')
          .run(JSON.stringify(state), now() + row.ttl, aid);
        if (notice) db.prepare('INSERT OR REPLACE INTO pending (id, stage) VALUES (?, ?)').run(aid, notice.stage);
        return { queued: notice?.stage ?? null };
      });
    },

    // Changed limits judge the last reading again. A notice the worker has not
    // read is withdrawn first. One it has read stays in force.
    async retune(aid, next) {
      const kept = JSON.stringify(policyOf(next));
      const { workerStep } = await import('./workers.mjs');
      return tx(db, () => {
        const row = live(aid);
        if (!row) throw new Error('No live assignment');
        if (row.policy === kept) return { queued: null };
        db.prepare('UPDATE assignment SET policy = ? WHERE id = ?').run(kept, aid);
        if (!row.state) return { queued: null };
        let state = JSON.parse(row.state);
        discardUnread(aid, state);
        const heard = { last: state.last, wrap: state.wrap ?? null, restore: !!state.restore };
        const step = last => workerStep({ ...state, last, sequence: 0 }, { kind: 'native', id: aid, generation: 1, sequence: 1,
          status: 'running', fresh: true, canNotify: true, tokens: state.tokens },
        { ...next, autoCompactAt: state.autoCompactAt });
        // A lowered hard floor is news to a worker that only heard the soft notice.
        const urgent = state.wrap === 'soft' && step(0);
        const { state: after, notice } = urgent?.notice?.stage === 'hard' ? urgent : step(state.last);
        state = { ...after, sequence: state.sequence, ...(notice && { heard }) };
        db.prepare('UPDATE assignment SET state = ? WHERE id = ?').run(JSON.stringify(state), aid);
        if (notice) db.prepare('INSERT INTO pending (id, stage) VALUES (?, ?)').run(aid, notice.stage);
        return { queued: notice?.stage ?? null };
      });
    },

    // Keep the same pending stage through a long tool without replaying usage.
    renew(aid) {
      const at = now();
      return db.prepare('UPDATE assignment SET expires = ? + ttl WHERE id = ? AND expires > ?')
        .run(at, aid, at).changes === 1;
    },

    // A compaction replaced the count. An unread notice from before it is
    // withdrawn, and no limit change may judge that count again.
    withdraw(aid) {
      return tx(db, () => {
        const row = live(aid);
        if (!row?.state) return false;
        const state = JSON.parse(row.state);
        discardUnread(aid, state);
        state.tokens = null;
        db.prepare('UPDATE assignment SET state = ? WHERE id = ?').run(JSON.stringify(state), aid);
        return true;
      });
    },

    // Drops a queued reminder; the assignment stays.
    cancel(aid) {
      return db.prepare('DELETE FROM pending WHERE id = ?').run(aid).changes > 0;
    },

    take(aid) {
      return tx(db, () => live(aid) && consume(db,aid));
    },

    retire(aid) {
      return db.prepare('DELETE FROM assignment WHERE id = ?').run(aid).changes > 0;
    },

    status(aid) {
      const row = live(aid);
      if (!row) return { live: false, pending: null, delivered: 0 };
      const p = db.prepare('SELECT stage FROM pending WHERE id = ?').get(aid);
      return { live: true, pending: p?.stage ?? null, delivered: row.delivered };
    },

    close() { db.close(); },
  };
}

// The host supplies updates for a selected worker. The first good report
// fixes the run and native session until disposal. A missing or ended run
// after that point withdraws any unread message. heard carries what a run was
// told from one watch to the next.
// expect: the exact run a watch that lost its reads was bound to. A
// replacement binds to nothing else.
export function workerReminders({ dir, threadId, parentThreadId, projectId, cwd, policy, current, bind, heard,
  expect, now = Date.now, onClose = () => {} }) {
  let box, assignment, owner, unbind, stamp = 0, sequence = 0, closed = false, failed = false, timer, controller, turn = Promise.resolve();
  // A compaction before this watch began is already part of what was heard.
  let lastReset = now();
  const runKey = r => JSON.stringify([r.provider, r.nativeId, r.runId]);
  // A reading and a limit change must not overtake each other.
  const inTurn = step => (turn = turn.catch(() => {}).then(() => closed ? undefined : step()));
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    controller?.abort();
    try {
      unbind?.();
      const told = heard && owner && box.heard(assignment.id);
      if (told) heard.set(runKey(owner), { ...told, reset: lastReset });
      if (assignment) box.retire(assignment.id);
    }
    finally { box?.close(); onClose(); }
  }
  async function update(projection, { compacted = false } = {}) {
    if (closed) return;
    try {
      if (!policy.on || !current()) return close();
      const reading = reminderObservation({ projection, threadId, parentThreadId, projectId, cwd, now: now(), lastStamp: stamp });
      if (!reading) return owner ? close() : undefined;
      if (reading.waiting && !owner) return;
      if (!owner && expect !== undefined && runKey(reading) !== expect) return close();
      if (!owner) {
        box = openMailbox(dir, { now });
        const { reset, ...told } = heard?.get(runKey(reading)) ?? {};
        // A compaction since the last watch began is news to this one.
        if (Number.isSafeInteger(reset) && reset < lastReset) lastReset = reset;
        assignment = box.open({ ...reading, policy, heard: told.last || told.wrap ? told : undefined });
        owner = reading;
        unbind = bind?.(owner, () => !closed && current() ? box.take(assignment.id) : undefined);
      }
      if (owner.runId !== reading.runId || owner.provider !== reading.provider ||
          owner.nativeId !== reading.nativeId || owner.cwd !== reading.cwd) return close();
      if (reading.waiting && reading.compactedAt > lastReset && reading.compactedAt <= now()) box.withdraw(assignment.id);
      if (reading.waiting || reading.updatedAt === stamp) {
        if (!box.renew(assignment.id)) close();
        return;
      }
      if (reading.updatedAt < stamp) return;
      stamp = reading.updatedAt;
      // Only a count measured after a compaction this watch saw starts a new cycle.
      if (reading.compactedAt > lastReset && reading.compactedAt <= now()) {
        lastReset = reading.compactedAt;
        compacted = true;
      }
      return await inTurn(() => box.put(assignment.id, { ...reading, sequence: ++sequence, compacted }));
    } catch (error) { close(); throw error; }
  }
  // New limits for the same assignment. They never enroll or rebind a worker.
  async function retune(next) {
    if (closed) return;
    try {
      if (!next.on || !current()) return close();
      policy = next;
      if (assignment) return await inTurn(() => box.retune(assignment.id, next));
    } catch (error) { close(); throw error; }
  }
  // The host can supply events directly or follow a selected local worker.
  // A slow read never overlaps the next one. Closing cancels the active read.
  async function follow(read) {
    if (closed || controller || typeof read !== 'function') throw new Error('Expected one worker reader');
    controller = new AbortController();
    async function refresh() {
      if (closed) return;
      try {
        if (!current() || !policy.on) return close();
        const projection = await Promise.resolve(read(controller.signal)).catch(error => {
          if (!controller.signal.aborted) { failed = true; throw error; }
        });
        if (closed) return;
        const run = projection?.runs?.[0];
        if (projection?.thread?.id !== threadId || projection.thread.projectId !== projectId ||
            projection.thread.lineage?.parentThreadId !== parentThreadId ||
            !run || projection.runs.length !== 1 || run.completedAt != null ||
            !['preparing', 'starting', 'running', 'waiting'].includes(run.status)) return close();
        const result = await update(projection);
        if (!closed) timer = setTimeout(() => refresh().catch(() => {}), 3000).unref();
        return result;
      } catch (error) {
        close();
        throw error;
      }
    }
    return refresh();
  }
  return Object.freeze({ update, retune, follow, close, get closed() { return closed; },
    // Ended by a failed read rather than by its worker, and the run it was bound to.
    get failed() { return failed; }, get key() { return owner ? runKey(owner) : expect; } });
}

function consume(db,aid) {
  const row = db.prepare('DELETE FROM pending WHERE id = ? RETURNING stage').get(aid);
  if (!row || !Object.hasOwn(REMINDERS,row.stage)) return;
  db.prepare('UPDATE assignment SET delivered = delivered + 1 WHERE id = ?').run(aid);
  return REMINDERS[row.stage];
}

// Hook side. Opens an existing mailbox only; any problem answers {}.
export async function takeReminder(dir, { provider, event, signal, now = Date.now } = {}) {
  let db;
  try {
    if (typeof dir !== 'string' || !isAbsolute(dir) || !PROVIDERS.includes(provider) || !event ||
        typeof event !== 'object') return {};
    const nativeId = provider === 'codex' ? event.session_id : event.conversationId;
    const cwd = event.cwd;
    if (!id(nativeId) || typeof cwd !== 'string' || !isAbsolute(cwd)) return {};
    const url = pathToFileURL(join(dir, FILE));
    url.searchParams.set('mode', 'rw');
    db = new DatabaseSync(url);
    db.exec('PRAGMA busy_timeout = 2000; PRAGMA foreign_keys = ON;');
    if (db.prepare('PRAGMA user_version').get().user_version !== VERSION) return {};
    const take = () => tx(db, () => {
      const row = db.prepare('SELECT id FROM assignment WHERE bind = ? AND expires > ?')
        .get(bindKey(provider, nativeId, cwd), now());
      return row && consume(db,row.id);
    });
    return await invocationNotice({ provider, cwd, nativeId, event, take, signal });
  } catch {
    return {};
  } finally {
    try { db?.close(); } catch {}
  }
}

export async function main(argv = process.argv.slice(2), input = process.stdin, out = process.stdout) {
  return commandNotice(takeReminder, argv, input, out);
}

const self = p => process.platform === 'win32' ? p.toLowerCase() : p;
if (process.argv[1] && self(resolve(process.argv[1])) === self(fileURLToPath(import.meta.url)))
  main().catch(() => process.stdout.write('{}'));
