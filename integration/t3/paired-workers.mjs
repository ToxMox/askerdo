// Delivers each paired owner's direct worker brief once, through the same
// user hook notice channel as guard reminders. The roster names the workers;
// nothing a worker sends can enroll it, pick its text or repeat a delivery.
import { workerAssignment } from './reminder-reading.mjs';
import { workerNotices } from './worker-notices.mjs';

const providers = ['codex', 'antigravity', 'claudeAgent'];
// One notice server lives this long; a lapsed binding is opened again.
const LIFETIME = 15 * 60_000;
const MARGIN = 30_000;
// A just dispatched child can be read before its native turn starts.
const ATTEMPTS = 20, RECENT = 30_000;
// The first rechecks come quickly: a worker's first call may be its only one.
const startupDelay = tries => [100, 100, 200, 200, 400][tries] ?? 500;
const valid = s => typeof s === 'string' && s.length > 0 && s === s.trim() && !/[\x00-\x1f\x7f]/.test(s);

export async function pairedWorkers({ directory, seen, readChild, rules, current, onBound, delivered = new Set(), now = Date.now }) {
  const { threadId: parentThreadId, projectId, cwd } = seen ?? {};
  if (![parentThreadId, projectId, cwd].every(valid) || typeof readChild !== 'function' ||
      typeof rules !== 'function' || typeof current !== 'function') throw new Error('Invalid paired workers');
  const live = () => !closed && current();
  // Dispatch keys survive a row's removal, so a returning row is not served twice.
  const entries = new Map();
  // Unresolved new assignments awaiting their first turn: key -> { row, tries, timer }.
  const pending = new Map();
  let closed = false, notices, deadline = 0, chain = Promise.resolve();

  const keyOf = row => row.threadId + '\n' + row.id;
  const alike = (a, b) => !!b && a.driver === b.driver && a.role === b.role && a.nodeId === b.nodeId &&
    a.at === b.at && a.tasks.join('\n') === b.tasks.join('\n');
  function rowOk(row) {
    // A prepared dispatch carries its own brief.
    return row && row.prepared == null && [row.threadId, row.id, row.role].every(valid) && row.threadId !== parentThreadId &&
      providers.includes(row.driver) && Array.isArray(row.tasks) &&
      (row.driver !== 'claudeAgent' || row.tasks.length > 0);
  }
  async function reading(entry) {
    const projection = await readChild(entry.row.threadId, entry.row);
    if (!live() || !projection) return;
    const found = workerAssignment({ projection, threadId: entry.row.threadId, projectId, parentThreadId, cwd,
      nodeId:entry.row.nodeId, now: now() });
    return found?.provider === entry.row.driver ? found : undefined;
  }
  const same = (a, b) => a.provider === b.provider && a.nativeId === b.nativeId && a.cwd === b.cwd &&
    a.runId === b.runId;
  function unbind(entry) {
    const release = entry.unbind;
    entry.unbind = undefined;
    release?.();
  }
  function cancel(key) {
    const wait = pending.get(key);
    if (!wait) return;
    pending.delete(key);
    clearTimeout(wait.timer);
  }
  function schedule(key, row, tries) {
    if (!(tries < ATTEMPTS) || !Number.isFinite(row.at) || row.at > now() || now() - row.at > RECENT || delivered.has(key)) return;
    const wait = { row, tries: tries + 1 };
    wait.timer = setTimeout(() => {
      if (pending.get(key) !== wait) return;
      const next = chain.then(async () => {
        if (pending.get(key) !== wait) return;
        pending.delete(key);
        if (!live()) return close();
        const entry = entries.get(key);
        if (entry?.unbind || entry?.claimed || delivered.has(key)) return;
        if (await admit(key, row, wait.tries) === false) close();
      });
      chain = next.catch(() => {});
    }, startupDelay(tries));
    wait.timer.unref?.();
    pending.set(key, wait);
  }
  function drop(key) {
    const entry = entries.get(key);
    if (!entry) return;
    entries.delete(key);
    unbind(entry);
  }
  // The hook's take: claimed before any await, so a concurrent take gets nothing.
  async function take(key, entry, apart) {
    if (entry.claimed || delivered.has(key) || entries.get(key) !== entry || !live()) return;
    entry.claimed = true;
    let text;
    try {
      const found = await reading(entry);
      if (entries.get(key) !== entry || !live()) return;
      if (!found || !same(found, entry.owner)) return drop(key);
      text = await rules(entry.row.role, entry.row.tasks, apart ? 'apart' : entry.row.driver);
      if (entries.get(key) !== entry || !live()) { text = undefined; return; }
      // Rules turned off since binding: give the notice slot back.
      if (typeof text !== 'string' || (!apart && !text.trim())) { text = undefined; return drop(key); }
      // A timed-out hook can disconnect while we check the current lease.
      // Release the claim on disconnect so the next callback can try again.
      return { text, finish(sent) {
        if (entries.get(key) !== entry) return;
        if (!sent) { entry.claimed = false; return; }
        delivered.add(key);
        drop(key);
      } };
    } catch {
      text = undefined;
    } finally {
      if (text === undefined) entry.claimed = false;
    }
  }

  function lapse() {
    if (!notices || now() < deadline - MARGIN) return;
    for (const entry of entries.values()) unbind(entry);
    notices.close();
    notices = undefined;
  }
  async function channel() {
    lapse();
    if (notices) return notices;
    const until = now() + LIFETIME;
    const server = await workerNotices(directory, until, live, {brief:true});
    if (!live()) { server.close(); return; }
    notices = server;
    deadline = until;
    return notices;
  }

  // Reads one row and binds its brief; false when the session went away.
  async function admit(key, row, tries) {
    let entry = entries.get(key);
    try {
      const found = await reading(entry ?? { row });
      if (!live()) return false;
      if (!found) {
        drop(key);
        schedule(key, row, tries);
        return;
      }
      if (entry && !same(found, entry.owner)) { drop(key); entry = undefined; }
      if (!entry) entries.set(key, entry = { row, owner: found });
      // A disabled brief needs no registration.
      // Back off unavailable or disabled rules. Never cache rule text.
      entry.retryAt = now() + 60_000;
      const text = await rules(row.role, row.tasks, row.driver);
      if (!live()) return false;
      if (entries.get(key) !== entry || typeof text !== 'string' || !text.trim()) return;
      entry.retryAt = 0;
      const server = await channel();
      if (!server || entries.get(key) !== entry || entry.unbind || !live()) return;
      // A separate descriptor leaves the independent guard in place.
      try { entry.unbind = server.bind(found, apart => take(key, entry, apart)); }
      catch { return schedule(key, row, tries); }
      onBound?.();
    } catch {
      // Unavailable rules or notices can recover while the worker starts.
      if (entries.get(key) !== entry) return;
      unbind(entry ?? {});
      schedule(key, row, tries);
    }
  }

  async function refresh(rows) {
    if (!live()) return close();
    lapse();
    const wanted = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (rowOk(row) && !delivered.has(keyOf(row))) wanted.set(keyOf(row), row);
    }
    for (const key of [...entries.keys()]) if (!wanted.has(key)) drop(key);
    // A removed or replaced assignment stops its wait and its count.
    for (const [key, wait] of [...pending]) if (!alike(wait.row, wanted.get(key))) cancel(key);
    for (const [key, row] of wanted) {
      if (!live()) return close();
      const entry = entries.get(key);
      if (entry?.claimed || entry?.unbind || entry?.retryAt > now()) continue;
      // This refresh reads now; a wait it supersedes keeps its count.
      const tries = pending.get(key)?.tries ?? 0;
      cancel(key);
      if (await admit(key, row, tries) === false) return close();
    }
    if (!entries.size && notices) { notices.close(); notices = undefined; }
  }

  function close() {
    if (closed) return;
    closed = true;
    for (const key of [...pending.keys()]) cancel(key);
    for (const key of [...entries.keys()]) drop(key);
    notices?.close();
    notices = undefined;
  }

  return Object.freeze({
    // Refreshes run one after another; a later one sees the earlier one's bindings.
    update(rows) {
      const next = chain.then(() => refresh(rows));
      chain = next.catch(() => {});
      return next;
    },
    close,
    get closed() { return closed; },
    get bound() { return [...entries.values()].filter(e => e.unbind).length; },
  });
}
