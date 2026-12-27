// Follows a paired owner's assigned workers with the shared Agent guard.
// The parent monitor and the worker notice channel do the work. Workers come
// only from the owner read the helper already makes, and each worker read is
// that child's own, so the guard reads no roster and asks for no new access.
import { setTimeout as pause } from 'node:timers/promises';
import { parentMonitor } from './delegate-reminders.mjs';
import { noticeKey } from './owner-work.mjs';
import { workerNotices } from './worker-notices.mjs';

// The monitor asks for the policy at least every 30 seconds, well inside the margin.
const LIFETIME = 15 * 60_000, MARGIN = 2 * 60_000, RETRY = 30_000;
// A worker brief covers Claude. The notice channel serves these two.
const providers = ['codex', 'antigravity'];

// Absorb brief interruptions before the monitor restarts the same run.
const steady = read => async (...args) => {
  const signal = args.at(-1);
  for (let tries = 1; ; tries++) {
    try { return await read(...args); }
    catch (error) { if (error?.code !== 'T3_OFFLINE' || tries === 3 || signal.aborted) throw error; }
    await pause(1000, undefined, { signal });
  }
};

// heard outlives one guard, so a reconnect never repeats a notice a worker has read.
export function pairedGuard({ directory, seen, reads, policy, current, heard = new Map(), now = Date.now }) {
  if (![reads?.worker, policy, current].every(f => typeof f === 'function')) throw new Error('Invalid paired guard');
  const worker = steady(reads.worker);
  const abort = new AbortController();
  // One notice binding per worker session.
  const slots = new Map();
  // The owner read's latest local assignments, by child thread.
  let assigned = new Map();
  let closed = false, monitor, notices, deadline = 0, retryAt = 0;
  const live = () => !closed && current();
  function attach(slot) {
    if (slot.release || !notices) return;
    try { slot.release = notices.bind(slot.owner, () => live() ? slot.take?.() : undefined); }
    catch { /* Tried again at the next check. */ }
  }
  function slotFor(owner) {
    const key = noticeKey(owner);
    if (!key) throw new Error('Invalid worker registration');
    let slot = slots.get(key);
    if (!slot) slots.set(key, slot = { key, owner });
    return slot;
  }
  // A slot with no guard text gives its notice key back.
  function settle(slot) {
    if (slot.take || slots.get(slot.key) !== slot) return;
    slots.delete(slot.key);
    slot.release?.();
    slot.release = undefined;
    if (!slots.size && !monitor) drop();
  }
  function drop() {
    for (const slot of slots.values()) { slot.release?.(); slot.release = undefined; }
    notices?.close();
    notices = undefined;
  }
  async function channel() {
    if (!notices || now() >= deadline - MARGIN) {
      const until = now() + LIFETIME;
      const next = await workerNotices(directory, until, live);
      if (!live()) return next.close();
      drop();
      notices = next;
      deadline = until;
    }
    // A new channel takes over every worker already followed.
    for (const slot of slots.values()) attach(slot);
  }
  function bind(owner, take) {
    const slot = slotFor(owner);
    slot.take = take;
    attach(slot);
    return () => { if (slot.take === take) slot.take = undefined; settle(slot); };
  }

  function close() {
    if (closed) return;
    closed = true;
    abort.abort();
    monitor?.close();
    drop();
    slots.clear();
  }
  return Object.freeze({
    // Called on every owner refresh with that read's assignments. Off or
    // failed waits before asking again. With no assignment nothing is read.
    async update(rows) {
      if (!live()) return close();
      const next = new Map((Array.isArray(rows) ? rows : [])
        .filter(row => providers.includes(row?.driver) && typeof row.threadId === 'string')
        .map(row => [row.threadId, row]));
      // Withdraw an old binding before another dispatch can reuse its thread.
      for (const [id, row] of assigned) if (next.get(id)?.id !== row.id) monitor?.forget(id);
      assigned = next;
      if (!assigned.size) {
        if (monitor) { monitor.close(); retryAt = 0; }
        return;
      }
      if (monitor || now() < retryAt) return;
      monitor = parentMonitor({ selection: seen, dir: null, current: live, bind, heard,
        reads: {
          delegates: () => [...assigned.keys()],
          async worker(id, signal) {
            const row = assigned.get(id);
            if (!row) return;
            return worker(id, row, signal);
          },
        },
        async policy() {
          const settings = await policy();
          if (settings.on && live()) await channel();
          return settings;
        },
        onClose() {
          monitor = undefined;
          retryAt = now() + RETRY;
          for (const slot of [...slots.values()]) { slot.take = undefined; settle(slot); }
          if (!slots.size) drop();
        },
      });
      await monitor.refresh().catch(() => {});
    },
    close,
    get closed() { return closed; },
    get count() { return monitor?.count ?? 0; },
  });
}
