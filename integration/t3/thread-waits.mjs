// What a T3 thread waits on the user for, and telling the board so, with the thread's name. The board decides where a notification goes.
import { createHash } from 'node:crypto';
import { forecastWaits, permissionSays, replyAsk, saysCut as cut, saysPlain as plain } from '../../lib/mod-core.mjs';
import { popupTitle } from '../../lib/question-target.mjs';
import { wordsFor } from './system-words.mjs';

const sys = wordsFor(process.platform);
const LATE = 10 * 60000, OLDER = 10 * 60000;
const live = run => ['preparing', 'starting', 'running', 'waiting'].includes(run.status);
const ms = at => Date.parse(at) || 0;
const AGENT = { approval: 'asks for permission', card: 'needs something only you can enter', step: 'waits for a step only you can do' };

// The thread's name and every wait T3 shows now: { id, at, says }, plus what names a permission. `unread` are agents T3 could not be asked about.
export function waitsOf({ thread, runs, runtimeRequests, messages, turnItems, providerThreads }, workers = []) {
  const list = rows => Array.isArray(rows) ? rows : [];
  const waits = [], all = list(runs).filter(run => run.status !== 'rolled_back').toSorted((a, b) => a.ordinal - b.ordinal);
  const items = list(turnItems), of = id => all.find(run => run.id === id);
  for (const request of list(runtimeRequests)) {
    if (request.status !== 'pending' || request.kind === 'auth_refresh') continue;
    const wait = { id: 'request-' + request.id, at: ms(request.createdAt) };
    if (request.kind === 'user_input') {
      const asked = items.find(item => item.type === 'user_input_request' && item.requestId === request.id)?.questions ?? [];
      waits.push({ ...wait, says: cut(plain(asked[0]?.question) || 'Asks you a question') + (asked.length > 1 ? ' (and ' + (asked.length - 1) + ' more)' : '') });
      continue;
    }
    // Claude names the tool call it asks about. T3 keeps a tool's name only on some kinds of row.
    const ref = request.nativeRequestRef, native = ref?.driver === 'claudeAgent' ? ref.nativeId : undefined;
    const tool = native && items.find(item => item.type === 'dynamic_tool' && item.nativeItemRef?.nativeId === native)?.toolName;
    waits.push({ ...wait, permission: { kind: request.kind, ...(tool && { tool }), ...(native && { call: native }) } });
  }
  const moved = Math.max(0, ...list(messages).filter(m => m.role === 'user' && m.createdBy === 'user' && m.scheduledTaskId == null).map(m => ms(m.createdAt)));
  for (const item of items) {
    const at = ms(item.startedAt ?? item.updatedAt), wait = { id: 'card-' + item.id, at };
    if (item.type === 'secret_request' && item.secretStatus === 'pending' && of(item.runId) && live(of(item.runId)))
      waits.push({ ...wait, says: cut('Asks you to enter: ' + plain(item.label)) });
    // A link card goes on asking after its run, until the user writes again or a later run ends.
    if (item.type === 'link_request' && item.linkStatus === 'pending' && moved <= at &&
        !all.some(run => run.status === 'completed' && run.ordinal > of(item.runId)?.ordinal))
      waits.push({ ...wait, says: 'Asks you to link another ' + sys.other });
  }
  for (const leg of list(providerThreads)) for (const task of list(leg.pendingBackgroundTasks))
    if (task?.needsUserAction === true) waits.push({ id: 'step-' + task.taskId + '@' + (task.needsUserActionAt ?? ''), at: ms(task.needsUserActionAt), says: 'Waits for a step only you can do' });
  const last = all.at(-1);
  if (last?.status === 'completed' && !all.some(run => live(run) || run.status === 'queued') &&
      thread.settledOverride !== 'settled' && thread.settledAt == null && thread.snoozedUntil == null && thread.rollbackRequestId == null) {
    const reply = list(messages).filter(m => m.role === 'assistant' && m.runId === last.id && typeof m.text === 'string' && m.text.trim())
      .reduce((a, b) => a && ms(a.createdAt) > ms(b.createdAt) ? a : b, undefined)?.text;
    if (forecastWaits(reply)) waits.push({ id: 'turn-' + last.id, at: ms(last.completedAt), says: replyAsk(reply), turn: true });
  }
  for (const row of workers) if (row.how === 'running' && AGENT[row.waits])
    waits.push({ id: 'agent-' + row.id, says: cut('An agent' + (row.title ? ', ' + plain(row.title) + ',' : '') + ' ' + AGENT[row.waits]), ...(row.waits === 'approval' && { permission: {} }) });
  const title = popupTitle(thread.title);
  return { ...(title && { title }), waits, unread: workers.filter(row => row.waits === 'unread').map(row => 'agent-' + row.id) };
}

// Tells the board of each wait once, takes it back when the thread goes on, and keeps the thread's name there.
// A board without the verbs answers 404, and is asked again only after a while.
export function threadTeller({ call, session, toolName = async () => undefined, now = Date.now }) {
  const known = new Map();
  let name, first = true, busy, quiet = 0, seq = 0;
  const ask = (verb, input) => call(verb, { session, ...input }, { session });
  // An agent can wait twice under one id, so the time is in the key where T3 gives none.
  const keyOf = wait => 't3-' + createHash('sha256').update(JSON.stringify([session, wait.id, wait.at || [now(), seq++]])).digest('hex').slice(0, 40);
  async function pass({ title, waits, unread = [] }, { project, track }) {
    if (title && title !== name) { await ask('threadName', { name: title }); name = title; }
    for (const wait of waits) {
      let had = known.get(wait.id);
      // A wait from before this reader began was told then, or is no news now.
      if (!had) known.set(wait.id, had = { key: keyOf(wait), done: first && !wait.at || wait.at > 0 && now() - wait.at > LATE });
      if (had.done) continue;
      const { permission } = wait;
      const says = wait.says ?? permissionSays({ ...permission, tool: permission.tool ?? (permission.call && await toolName(permission.call).catch(() => undefined)) });
      const { raised } = await ask('raiseAlert', { event: 'needs-you', key: had.key, says, app: 'T3', ...(permission && { permission: true }),
        ...(title && { thread: title }), ...(track && { track }), ...(project && { project }) });
      // The board told a turn's question already. Anything else the thread waits for is told once that is answered.
      had.done = raised || wait.turn === true;
    }
    const here = new Set([...waits.map(wait => wait.id), ...unread]), gone = [...known].filter(([id]) => !here.has(id));
    if (!here.size && (first || gone.length)) await ask('settleAlert', {});
    else for (const [, { key }] of gone) await ask('settleAlert', { key });
    for (const [id] of gone) known.delete(id);
    first = false;
  }
  const run = work => busy ??= work().catch(error => { if (error?.status === 404) quiet = now() + OLDER; }).finally(() => { busy = undefined; });
  return {
    // A read that comes during a pass is left out: the next one is seconds away.
    heard(row, about = {}) { return Array.isArray(row?.waits) && now() >= quiet ? run(() => pass(row, about)) : busy; },
    // The thread is gone from T3, or AskerDo may no longer read it.
    async over() { await busy; if (now() >= quiet) await run(() => ask('settleAlert', {})); },
  };
}
