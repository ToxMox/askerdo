/* The tasks of a T3 thread that another thread started. It is a thread of its own, so its tasks are in its own
   hand: they are taken at its first message, once, whatever provider runs it and on the PC that runs it. A thread that
   never starts takes nothing, and one put away lets its tasks go. T3's own record says all of it. */
import { existsSync, readFileSync } from 'node:fs';
import { HEARD_MS } from '../server/paths.mjs';
import { refusalOf } from './board-call.mjs';
import { linkedChat } from './linked-chat.mjs';
import { startedTasks } from './mod-core.mjs';
import { writeAtomic } from './store-io.mjs';
import { isStarted, ownerOf } from './t3-owner.mjs';

const WORKING = "('preparing', 'queued', 'starting', 'running', 'waiting')";

/* { first, tasks, starter, busy, over }, or null when T3 has no such thread. `first`: its first message is there. The
   tasks are read while that is its only one. An agent sent from another PC has such an id too, and its starter keeps its run. */
export async function startedThread(file, thread) {
  if (!isStarted(thread) || !existsSync(file)) return null;
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const row = db.prepare('SELECT title, archived_at, deleted_at, payload_json FROM orchestration_v2_projection_threads WHERE thread_id = ?').get(thread);
    if (!row) return null;
    const its = JSON.parse(row.payload_json);
    const said = db.prepare(`SELECT payload_json FROM orchestration_v2_projection_messages WHERE thread_id = ? AND role = 'user' ORDER BY created_at, message_id LIMIT 2`).all(thread).map((m) => JSON.parse(m.payload_json));
    const busy = Boolean(db.prepare('SELECT 1 FROM orchestration_v2_projection_runs WHERE thread_id = ? AND status IN ' + WORKING + ' LIMIT 1').get(thread));
    const [first] = said;
    const given = said.length === 1 && first.createdBy === 'agent' && first.creationSource === 'mcp' && !its.delegatedFrom && !its.workflowRun && !linkedChat(thread, first.text);
    return { first: Boolean(first), tasks: given ? startedTasks({ title: row.title, message: first.text }) : [],
      starter: first?.senderThreadId ?? first?.linkedSender?.threadId ?? its.launchedFrom?.threadId ?? null,
      busy, over: !busy && Boolean(row.archived_at || row.deleted_at || its.settledOverride === 'settled') };
  } finally { db.close(); }
}

const NOTHING = { text: '' };
const KEEP = 500;

/* createStarted({ file, record, call, log }): `record` is T3's record, `file` keeps which threads took what,
   call(verb, input, session) asks the board. */
export function createStarted({ file, record, call, log = () => {}, every = 60000, now = Date.now }) {
  const kept = new Map(), asking = new Map();
  let timer = null, busy = null, stopped = false;
  try { for (const [thread, row] of JSON.parse(readFileSync(file, 'utf8'))) kept.set(thread, row); } catch { /* none yet */ }
  const save = () => {
    while (kept.size > KEEP) kept.delete(kept.keys().next().value);
    try { writeAtomic(file, JSON.stringify([...kept]) + '\n', 0o600); } catch (e) { log('t3 started: not saved: ' + e.message); }
  };

  async function take(thread) {
    const it = await startedThread(record, thread);
    if (!it?.first) return null;
    const session = ownerOf(thread), tasks = [], refused = [];
    for (const id of it.tasks) {
      try {
        const { runs } = await call('taskRuns', { task: id }, session);
        const others = runs.filter((r) => !r.ended && r.session !== session);
        /* the starter had it in hand and gave it away: its run ends as this one opens. Anyone else's stands, as at a dispatch */
        const given = others.length > 0 && others.every((r) => r.worker === 'session' && r.session === ownerOf(it.starter));
        await call('openRun', { tasks: [id], worker: 'session', ...(given && { takeOver: true }) }, session);
        tasks.push(id);
      } catch (e) {
        if (!refusalOf(e)) throw e;
        refused.push(e.message);
      }
    }
    const blocks = await Promise.all(tasks.map((id) => call('taskBlock', { id }, session).then((b) => b?.text, () => '')));
    const text = [
      tasks.length && 'AskerDo took ' + tasks.join(', ') + ' in hand for this thread, since its first message gives it that work. This is a thread of its own, not an agent, so you keep '
        + (tasks.length > 1 ? 'these tasks' : 'the task') + ' current: tick each step as it is done, and close a task when its work lands. When the thread that started this one is to close it, or you stop before that, let it go (`task_update` with inHand false).',
      refused.length && 'AskerDo opened no run for this thread on what its first message names: ' + refused.join('. ') + '. Do no work on that before it is settled, and say so in your reply.',
      ...blocks,
    ].filter(Boolean).join('\n\n');
    return { tasks, ...(text && { text }) };
  }

  /* { text, tasks?, again?, done? }: what to tell the thread, once `done()` is called. `again`: T3 has not written its first message yet. */
  async function ask(thread) {
    if (!isStarted(thread) || !ownerOf(thread)) return NOTHING;
    if (!kept.has(thread)) {
      if (!asking.has(thread)) asking.set(thread, take(thread).then((row) => { if (row) { kept.set(thread, row); save(); } }).finally(() => asking.delete(thread)));
      await asking.get(thread);
    }
    const row = kept.get(thread);
    if (!row) return { text: '', again: true };
    return row.text ? { text: row.text, tasks: row.tasks, done() { delete row.text; save(); } } : NOTHING;
  }

  /* A working thread's runs are heard here, since Codex and Antigravity have no clock of their own. One archived, settled or
     deleted lets its tasks go, and so do its agents nobody heard lately. */
  async function look() {
    for (const [thread, row] of [...kept]) {
      if (stopped) return;
      if (!row.tasks.length) continue;
      try {
        const it = await startedThread(record, thread), session = ownerOf(thread);
        if (it?.busy) await call('renewRuns', { sessionRuns: true }, session);
        if (!it?.over) continue;
        const { runs } = await call('sessionRuns', { session }, session);
        for (const r of runs) if (r.worker === 'session' || now() - Date.parse(r.heard) > HEARD_MS) await call('endRun', { run: r.run, how: 'handed_on' }, session);
        kept.set(thread, { tasks: [] });
        save();
      } catch (e) { log('t3 started: ' + ((e && e.message) || e)); }
    }
  }
  function wait() {
    if (stopped) return;
    timer = setTimeout(() => { busy = look().finally(() => { busy = null; wait(); }); }, every);
    timer.unref?.();
  }
  return { ask, look, start: wait, async stop() { stopped = true; clearTimeout(timer); await busy; } };
}
