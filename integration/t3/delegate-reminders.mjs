import { verifyRoot } from './host.mjs';
import { workerReminders } from './local-reminders.mjs';
import { createT3DelegateReader, createT3ReminderReader } from './rpc/reader.mjs';

// Both the track owner and the foreground project reader pin the same parent.
// A project reader can observe identity but has no board lease or write path.
// A paired helper supplies its own reads instead: the children its owner read
// already verified, and each child's own read through its rotating grant.
export function parentMonitor({ source, reads, selection, dir, current, policy, onClose, bind, heard }) {
  const { environmentId, threadId, cwd } = selection;
  const options = { url: source?.url, token: source?.token, environmentId };
  // A resumed watch must not repeat what the worker heard, even without a paired helper's map.
  heard ??= new Map();
  let roster;
  return delegateReminders({ current, policy, onClose,
    async read(signal) {
      if (reads) return reads.delegates();
      roster ??= createT3DelegateReader({ ...options, threadId });
      const snapshot = await roster(signal);
      verifyRoot(snapshot, selection, selection);
      return snapshot.delegates;
    },
    start(id, settings, expect) {
      const reader = reads ? signal => reads.worker(id, signal) : createT3ReminderReader({ ...options, threadId: id });
      const watcher = workerReminders({ dir, threadId: id, projectId: selection.projectId, cwd,
        parentThreadId: threadId, policy: settings, current, bind, heard, expect });
      return { watcher, ready: watcher.follow(reader) };
    },
  });
}

// One parent monitor per opt-in host connection. No worker can enroll itself.
function delegateReminders({ read, policy, current, start, onClose }) {
  const abort = new AbortController();
  const watching = new Map();
  let timer, pending, closed = false, nextPolicy = 0, failures = 0;
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    abort.abort();
    for (const watcher of watching.values()) watcher.close();
    watching.clear();
    onClose();
  }
  function forget(id) {
    watching.get(id)?.close();
    watching.delete(id);
  }
  async function update() {
    if (closed || !current()) return close();
    const initial = nextPolicy === 0;
    let settings;
    if (initial) {
      settings = await policy();
      if (closed || !current() || !settings.on) return close();
    }
    const ids = new Set(await read(abort.signal));
    if (closed || !current()) return close();
    for (const id of watching.keys()) if (!ids.has(id)) forget(id);
    // Retry a failed read only for the same listed assignment and run.
    // An ended or moved run stays closed.
    const lost = new Map([...watching].filter(([id, w]) => ids.has(id) && w.closed && w.failed)
      .map(([id, w]) => [id, w.key]));
    const added = [...ids].filter(id => !watching.has(id) || lost.has(id));
    if (initial || added.length || Date.now() >= nextPolicy) {
      settings ??= await policy();
      if (closed || !current() || !settings.on) return close();
      nextPolicy = Date.now() + 30000;
      // Workers already running follow a changed limit too. A failed change ends only that watch.
      await Promise.all([...watching.values()].map(w => w.retune(settings).catch(() => {})));
      if (closed || !current()) return close();
    }
    // Keep closed entries while the parent still lists the same assignment.
    // A late projection must not rearm a worker after its run ended.
    await Promise.all(added.map(async id => {
      const { watcher, ready } = start(id, settings, lost.get(id));
      watching.set(id, watcher);
      try { await ready; } catch { watcher.close(); failures++; }
    }));
    if (closed || !current()) return close();
    timer = setTimeout(() => refresh().catch(() => {}), 3000).unref();
  }
  function refresh() {
    if (pending) return pending;
    clearTimeout(timer);
    pending = update().catch(error => {
      if (!closed) { close(); throw error; }
    }).finally(() => { pending = null; });
    return pending;
  }
  return Object.freeze({ close, refresh, forget, get closed() { return closed; }, get failures() { return failures; },
    get count() { return [...watching.values()].filter(w => !w.closed).length; } });
}
