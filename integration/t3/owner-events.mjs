import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { agentChecks, leading, mainDepthNote, marksCrossed, marksFor, missedTaskIds, runEndHow, tasksOfDispatch } from '../../lib/mod-core.mjs';
import { linkedNextStep, noLinkedReply, reportHandedOn } from './linked-return.mjs';
import { linkedCommits, localCommits } from './ui/linkedCommits.ts';
import { linkedDispatch, remoteEndPending } from './ui/linkedDispatch.ts';
import { observeGuidedBoard } from './host.mjs';
import { byTheUser, isTyped, typedAnswers, typedText } from './typed-answers.mjs';
import { linkedKey } from './worker-waits.mjs';
import { RULES_HEAD } from '../../server/rules-block.mjs';
import { wordsFor } from './system-words.mjs';

const sys = wordsFor(process.platform);

// The desktop projection is read inside the helper. Keep only the answers the user typed.
// Unrelated text, provider output and other participants never leave it.
export function ownerEvents(projection) {
  return ownerActivity(projection).filter(event => event.question);
}

// The answers the panel sent this chat, by the name it gave each message. No words leave the read.
export function panelReplies({ thread, runs, messages }) {
  const ids = [...messages.filter(m => m.threadId === thread.id && m.role === 'user').map(m => m.id), ...runs.map(r => r.userMessageId)];
  return [...new Set(ids.flatMap(id => /^askerdo:.*:board:([a-f0-9]{64}):\d+$/.exec(id ?? '')?.[1] ?? []))].slice(-100);
}

// What the user typed in this thread, as digests alone. Words another sender used too are nobody's.
export function typedHere({ thread, messages }) {
  const mine = new Set(), others = new Set();
  for (const m of messages.filter(m => m.threadId === thread.id && m.role === 'user').slice(-200))
    (isTyped(m) ? mine : others).add(createHash('sha256').update(typedText(m.text)).digest('hex'));
  return [...mine].filter(d => !others.has(d)).slice(-40);
}

// Only a hint to refresh the roster. The full owner read still has to find
// the worker, validate its assignment and check the lease independently.
export function latestOwnerCall(projection) {
  const latest = ownerActivity({ ...projection, messages: [] }).at(-1);
  if (latest) return { id:latest.id, at:latest.at };
}

// ACP can initially show a completed steer before marking it pending. With no
// later timestamp, wait for a successful end without Stop, even if the clock
// moved backwards. A Stop can race a normally completed run.
function answerDelivery(item, run, turnItems, agy) {
  if (item.inputIntent !== 'steer' && item.inputIntent !== 'promoted_queued_to_steer') return 'chat';
  const start = Date.parse(item.startedAt), end = Date.parse(item.completedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return;
  if (end <= start && (run.status !== 'completed' || turnItems.some(i =>
    i.threadId === run.threadId && i.runId === run.id && i.type === 'run_interrupt_request'))) return;
  // Codex and Claude also mark a refused offer complete. Leave the board
  // result available to the owner hook if the turn has not succeeded.
  return !agy && run.status !== 'completed' ? 'notice' : 'chat';
}

// One message can answer several questions. The first keeps the message's own id.
const typedEvents = (m, extra) => typedAnswers(m.text).map((answer, i) => ({ id: i ? m.id + '#' + answer.question : m.id,
  at: Date.parse(m.createdAt), ...answer, ...(i && { message: m.id }), ...extra }));

function ownerActivity({ thread, runs, messages, turnItems, nodes, providerThreads }) {
  if (thread.rollbackRequestId != null) return [];
  const leg = thread.activeProviderThreadId;
  const agy = providerThreads?.some(row => row.id === leg && row.driver === 'antigravity');
  const calls = new Map(nodes.filter(n => n.kind === 'tool_call' && n.threadId === thread.id)
    .map(n => [n.id, n]));
  const eligible = new Map(runs.filter(r => r.threadId === thread.id && r.providerThreadId === leg &&
    r.providerInstanceId === thread.providerInstanceId && r.rootNodeId &&
    ['running', 'completed', 'failed', 'interrupted'].includes(r.status)).map(run => [run.id, run]));
  // A delivered answer needs no model, so a turn that fails or is stopped before the next read keeps it.
  const ended = run => run.status === 'failed' || run.status === 'interrupted';
  const sent = new Map(messages.filter(m => m.threadId === thread.id && m.role === 'user' &&
    byTheUser(m) && m.context == null)
    .map(m => [m.id, m]));
  const events = [], delivered = new Set();
  for (const item of turnItems) {
    const run = eligible.get(item.runId);
    if (!run || !item.id || item.threadId !== thread.id || item.parentItemId !== null ||
        item.status !== 'completed' || item.deferredWork || item.toolNonExecutionKind != null) continue;
    if (item.type === 'user_message') {
      const m = sent.get(item.messageId);
      if (!m || !Array.isArray(m.attachments) || m.runId !== run.id || item.nodeId !== run.rootNodeId || item.createdBy !== 'user' ||
          item.creationSource !== m.creationSource ||
          item.senderThreadId != null || item.scheduledTaskId != null || item.freshContext ||
          (item.providerThreadId != null && item.providerThreadId !== leg) ||
          (!item.textOmitted && item.text !== m.text)) continue;
      const answers = typedEvents(m);
      const delivery = answers.length && answerDelivery(item, run, turnItems, agy);
      if (!delivery) continue;
      delivered.add(m.id);
      events.push(...answers.map(answer => ({ ...answer, ...(delivery === 'notice' && { notifyOwner:true }) })));
    } else if (item.type === 'dynamic_tool' && !ended(run) && item.providerThreadId === leg &&
        !item.output?.isError) {
      const call = calls.get(item.nodeId);
      if (!call || call.runId !== run.id || call.parentNodeId !== run.rootNodeId || call.rootNodeId !== run.rootNodeId) continue;
      // T3 records Codex's dispatch under t3-code-direct and agy's under its own t3-code server.
      if (item.toolName === 't3-code-direct.delegate_task' || (agy && item.toolName === 't3-code.delegate_task'))
        events.push({ id:item.id, at:Date.parse(item.completedAt) });
    }
  }
  // T3 keeps the id but renews createdAt when it requeues an unread steer or promotes a queued message.
  // Show an undelivered answer as waiting, so the helper can hold it to the time it first saw.
  for (const m of sent.values()) {
    if (Array.isArray(m.attachments) && !delivered.has(m.id)) events.push(...typedEvents(m, { waiting:true }));
  }
  return events.filter(event => Number.isFinite(event.at)).sort((a, b) => a.at - b.at);
}

// T3 can mark an unfinished item completed when closing its provider turn.
// Separate the ACP command receipt from ordinary tool closure. Return the
// time alone so a shortened history cannot rearm an earlier reminder.
export function lastOwnerCompaction({ thread, runs, turnItems, providerTurns, nodes }) {
  if (thread.rollbackRequestId != null || !Array.isArray(providerTurns)) return 0;
  const leg = thread.activeProviderThreadId;
  const turns = new Map(providerTurns.map(t => [t.id, t]));
  const owners = new Map(runs.filter(r => r.threadId === thread.id && r.providerThreadId === leg &&
    r.providerInstanceId === thread.providerInstanceId && r.rootNodeId && ['running','completed'].includes(r.status))
    .map(r => [r.id, r]));
  let latest = 0;
  let tools;
  for (const item of turnItems) {
    if (item.type !== 'compaction' || item.status !== 'completed' || item.parentItemId !== null ||
        item.threadId !== thread.id || item.providerThreadId !== leg || !item.nodeId ||
        !item.nativeItemRef?.nativeId || item.nativeItemRef.driver !== item.driver) continue;
    const run = owners.get(item.runId);
    const root = run?.rootNodeId;
    const turn = turns.get(item.providerTurnId);
    const end = Date.parse(item.completedAt);
    if (!root || !turn || turn.providerThreadId !== leg || turn.nodeId !== root ||
        !(Date.parse(turn.startedAt) <= Date.parse(item.startedAt) && Date.parse(item.startedAt) <= end)) continue;
    if (item.nativeItemRef.strength === 'weak') {
      // T3 v0.1.16 emits this exact root item only for a successful
      // /compact with no explicit ACP update. It spans the whole turn.
      if (item.driver === 'antigravity' && item.nodeId === root && run.status === 'completed' &&
          turn.status === 'completed' && turn.startedAt === item.startedAt && turn.completedAt === item.completedAt &&
          Number.isSafeInteger(turn.ordinal) && item.nativeItemRef.nativeId.endsWith(':turn:' + turn.ordinal + ':compaction'))
        latest = Math.max(latest, end);
      continue;
    }
    if (item.nativeItemRef.strength !== 'strong') continue;
    if (item.nodeId !== root) {
      // The stock ACP adapter places an explicit compaction on a direct
      // tool node. The provider turn itself still belongs to the root.
      if (!['antigravity','acpRegistry'].includes(item.driver) ||
          !/^acp-compaction:.+/.test(item.nativeItemRef.nativeId) || !Array.isArray(nodes)) continue;
      tools ??= new Map(nodes.map(n => [n.id,n]));
      const node = tools.get(item.nodeId);
      if (node?.kind !== 'tool_call' || node.status !== 'completed' || node.parentNodeId !== root ||
          node.rootNodeId !== root || node.threadId !== thread.id || node.runId !== item.runId ||
          node.providerThreadId !== leg || node.providerTurnId !== item.providerTurnId ||
          node.nativeItemRef?.strength !== 'strong' || node.nativeItemRef.driver !== item.driver ||
          node.nativeItemRef.nativeId !== item.nativeItemRef.nativeId) continue;
    }
    if (turn.completedAt === null ? turn.status !== 'running' : !(end < Date.parse(turn.completedAt))) continue;
    latest = Math.max(latest, end);
  }
  return latest;
}

// A follow-up reuses the worker's thread. Check every raw row, since one this
// owner would skip still replaces an earlier report. startedAt is the
// request time, so only the starts order them. Equal starts prove nothing.
function sameChildOf(row) {
  const { environmentId, threadId } = row.remoteChild ?? {};
  return other => row.remoteChild == null
    ? other.remoteChild == null && other.childThreadId === row.childThreadId
    : other.remoteChild?.environmentId === environmentId && other.remoteChild.threadId === threadId;
}

function childOrder(row, at, subagents) {
  const sameChild = sameChildOf(row);
  let order = 'latest';
  for (const other of subagents) {
    if (other === row || !sameChild(other)) continue;
    const start = Date.parse(other.startedAt);
    if (start > at || (!Number.isFinite(start) && other.completedAt == null)) return 'superseded';
    if (!(start < at)) order = 'unclear';
  }
  return order;
}

const dispatchId = key => createHash('sha256').update(key).digest('hex');

// Confirmed earlier returns on the same worker thread, as dispatch digests.
// Only the board can show which of them served a task on this lease.
function earlierReturns(row, at, threadId, subagents) {
  if (row.remoteChild == null) return subagents.flatMap(other => {
    // T3 v0.1.16 copies a returned local dispatch into each follow-up on its child thread.
    const earlier = other !== row && other.remoteChild == null && other.childThreadId === row.childThreadId &&
      other.threadId === threadId && other.origin === 'app_owned' && other.createdBy === 'agent' && !other.workflow &&
      typeof other.id === 'string' && other.id && ['completed','cancelled','interrupted'].includes(other.status) &&
      Date.parse(other.startedAt) < at;
    return earlier ? [dispatchId(JSON.stringify([threadId, other.id]))] : [];
  });
  const { environmentId, threadId: remote } = row.remoteChild;
  return subagents.flatMap(other => {
    const key = other.remoteChild?.environmentId === environmentId && other.remoteChild.threadId === remote &&
      ['completed','cancelled','interrupted'].includes(other.status) && !remoteEndPending(other) && Date.parse(other.startedAt) < at &&
      linkedDispatch(threadId, other);
    return key ? [dispatchId(key)] : [];
  });
}

// A dispatch's task labels. Stock taskPrompt prepends the chosen role to a
// non-general dispatch, and T3 copies the earlier dispatch's title into a
// follow-up, so a follow-up's own labels are its prompt's.
function dispatchTasks(row, subagents) {
  const raw = !row.promptOmitted && typeof row.prompt === 'string' ? row.prompt : '';
  const prefix = /^Act as the (test|implementation|research|review|design) sub-agent for this task\.\r?\n\r?\n/.exec(raw);
  const prompt = prefix ? raw.slice(prefix[0].length) : raw;
  const at = Date.parse(row.startedAt), sameChild = sameChildOf(row);
  const title = subagents.some(other => other !== row && sameChild(other) && Date.parse(other.startedAt) < at) ? '' : row.title;
  return { prefix, prompt, title, tasks: tasksOfDispatch({ description: leading(title), prompt: leading(prompt) }) };
}

// The job an agent was sent on, for its board run. Its task ids go: every list shows those beside it,
// and T3 keeps the first request's title on a follow-up about another task.
const jobOf = row => typeof row.title === 'string'
  ? row.title.replace(/^[\s#]*(?:T-[1-9]\d*\b[\s,:;.&-]*(?:and\s+(?=T-))?)*/, '').trim() : '';

// A message with no label goes on with what the worker last served, as a resumed native
// agent does. One that names some other task is no continuation.
function continuedTasks(row, subagents, labelsOf) {
  const at = Date.parse(row.startedAt), { prompt, title, tasks } = labelsOf(row);
  if (tasks.length) return [];
  const [last] = subagents.filter(other => other !== row && sameChildOf(row)(other) && Date.parse(other.startedAt) < at &&
    labelsOf(other).tasks.length).toSorted((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  const served = last ? labelsOf(last).tasks : [];
  return missedTaskIds({ description:title, prompt }, tasks).every(task => served.includes(task)) ? served : [];
}

// The task each listed dispatch was sent on, newest first, whatever became of its
// board run. The agent list keeps its headings by these.
const dispatchKey = (thread, row) => row.remoteChild == null ? JSON.stringify([thread, row.id]) : linkedDispatch(thread, row);
// The id each listed agent goes by here, with T3's own beside it.
export const dispatchIds = ({ thread, subagents }) => (Array.isArray(subagents) ? subagents : []).flatMap(row => {
  const key = row.threadId === thread.id && row.origin === 'app_owned' && row.id && dispatchKey(thread.id, row);
  return key ? [[dispatchId(key), row.id]] : [];
});

export function dispatchedTasks({ thread, subagents }, limit = 100) {
  if (!Array.isArray(subagents)) return [];
  const labels = new Map();
  const labelsOf = row => labels.get(row) ?? labels.set(row, dispatchTasks(row, subagents)).get(row);
  return subagents.filter(row => row.threadId === thread.id && row.origin === 'app_owned' && row.id && !row.workflow)
    .toSorted((a, b) => (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0)).flatMap(row => {
      const key = dispatchKey(thread.id, row);
      const [task] = [...labelsOf(row).tasks, ...continuedTasks(row, subagents, labelsOf)];
      return key && task ? [{ dispatch:dispatchId(key), task }] : [];
    }).slice(0, limit);
}

// A T3 dispatch has its own node, even when it reuses a child thread. Keep
// the task labels, check flags and outcome. Only the host's brief reader
// needs the child id. Never forward it to the board or the renderer.
const ended = { completed:'finished', failed:'failed', stopped:'was stopped' };

// The runs on other PCs no task of T3 follows (linked-sends.mjs), as rows beside its agents. The report was not read
// here, so one that finished may have left work.
export const sentWorkers = (thread, rows, waits) => rows.map(row => {
  const { environmentId, threadId, run, at } = row, title = jobOf(row), driver = ['claudeAgent','codex','antigravity'].includes(row.driver) ? row.driver : undefined;
  // A message with no label goes on with the task the agent was first sent on.
  const { tasks: own, prompt } = dispatchTasks(row, []), served = own.length ? own : dispatchTasks({ ...row, prompt:row.first }, []).tasks;
  const tasks = missedTaskIds({ description:row.title, prompt }, own).every(task => served.includes(task)) ? served : own;
  // Those of a thread of its own have its own run on the board, so none opens here.
  const wait = row.unread ? 'unread' : waits.get(linkedKey(row));
  const name = title.replace(/[\s"]+/g, ' ').slice(0, 80);
  return { id:dispatchId(JSON.stringify([thread, environmentId, threadId, run])), at, title, tasks:row.own ? [] : tasks, how:row.ended ? runEndHow(row.ended, true) : 'running', driver, away:true, machine:environmentId,
    // T3 may list none of these, so the panel draws them from here.
    shown:{ thread:threadId, status:row.ended === 'stopped' ? 'interrupted' : row.ended ?? 'running', ...(row.ended && { ended:row.since }) },
    ...(wait && !row.ended && { waits:wait }),
    ...(row.ended && !row.seen && { notice:{ key:JSON.stringify([environmentId, threadId, run]), text:'T3 agent ' + (name ? '"' + name + '"' : 'you sent') +
      (tasks.length ? ' (' + tasks.join(', ') + ')' : '') + ' on another ' + sys.other + ' ' + ended[row.ended] + ', and T3 does not bring this report itself. Read it with t3_thread_read, environmentId "' +
      environmentId + '" and threadId "' + threadId + '", and go on from it.' } }) };
});

export function ownerWorkers({ thread, runs, nodes, subagents }, assignments, waits) {
  if (thread.rollbackRequestId != null || !Array.isArray(subagents)) return [];
  // T3 reads only the latest turns, and lists an agent of an earlier one without its turn.
  const turns = new Set(runs.map(r => r.id)), listed = new Set(nodes.map(n => n.id));
  const parents = new Map(runs.filter(r => r.threadId === thread.id && r.rootNodeId).map(r => [r.id, r]));
  const byId = new Map(nodes.filter(n => n.threadId === thread.id).map(n => [n.id, n]));
  const children = new Map();
  if (assignments) for (const row of subagents) if (row.remoteChild == null && ['running','waiting'].includes(row.status))
    children.set(row.childThreadId, (children.get(row.childThreadId) ?? 0) + 1);
  // One label read per row for this read, shared by every later-request check.
  const labels = new Map();
  const labelsOf = row => {
    if (!labels.has(row)) labels.set(row, dispatchTasks(row, subagents));
    return labels.get(row);
  };
  const result = [];
  for (const row of subagents) {
    const run = parents.get(row.runId), node = byId.get(row.id), parent = byId.get(row.parentNodeId);
    const remote = row.remoteChild;
    const linked = remote != null && linkedDispatch(thread.id, row);
    const older = !turns.has(row.runId) || !listed.has(row.id);
    if (row.threadId !== thread.id || row.origin !== 'app_owned' || row.createdBy !== 'agent' ||
        row.workflow || (remote != null ? !linked : !row.childThreadId || row.childThreadId === thread.id) ||
        !row.id || (!older && (!run || node?.kind !== 'subagent' || node.runId !== run.id || node.rootNodeId !== run.rootNodeId ||
        node.parentNodeId !== row.parentNodeId || (row.parentNodeId !== run.rootNodeId &&
        !(parent?.kind === 'tool_call' && parent.runId === run.id && parent.parentNodeId === run.rootNodeId))))) continue;
    const at = Date.parse(row.startedAt);
    const active = ['running','waiting'].includes(row.status);
    if (!Number.isFinite(at) || (active ? row.completedAt !== null :
        !['completed','cancelled','interrupted','failed'].includes(row.status) || !(Date.parse(row.completedAt) >= at))) continue;
    // Losing contact can look terminal while the other machine keeps working.
    // Let the existing run age without renewal until T3 confirms its end.
    if (linked && remoteEndPending(row) !== active) continue;
    const { prefix, prompt, title, tasks } = labelsOf(row);
    // A worker sent before the chat changed provider still works for it. Only its
    // board run follows it: no brief, report or return reaches the new provider.
    const past = older || run.providerThreadId !== thread.activeProviderThreadId || run.providerInstanceId !== thread.providerInstanceId;
    const sameChild = sameChildOf(row);
    const id = dispatchId(linked || JSON.stringify([thread.id, row.id]));
    // A missing linked report could hide a handoff. Never infer a clean finish from it.
    const silent = noLinkedReply(row);
    const missing = silent || row.resultOmitted || typeof row.result !== 'string' || !row.result.trim();
    const how = active ? 'running' : runEndHow(['cancelled','interrupted'].includes(row.status) ? 'stopped' : row.status,
      missing ? !!linked : reportHandedOn(row.result));
    const driver = ['claudeAgent','codex','antigravity'].includes(row.driver) ? row.driver : undefined;
    // T3's word on how it ended, with nothing left out.
    const sure = !active && (row.status === 'failed' || (row.status === 'completed' && !missing));
    const wait = active && waits?.get(linked ? linkedKey(remote) : row.childThreadId);
    if (past) {
      result.push({ id, at, title:jobOf(row), tasks, how, driver, ...(sure && { sure }), ...(wait && { waits:wait, ...(linked && { away:true }) }) });
      continue;
    }
    const complete = active && !row.promptOmitted && prompt.trim();
    // Claude already gets project rules from the mod. Only a named task
    // needs the additional track context through the paired reader.
    // A prepared brief already carries the rules: the guard follows it, no brief is sent.
    const prepared = prompt.includes(RULES_HEAD);
    if (assignments && !linked && complete && driver && (driver !== 'claudeAgent' || (tasks.length && !prepared)) &&
        children.get(row.childThreadId) === 1)
      assignments.push({threadId:row.childThreadId, nodeId:row.id, id, at, driver, role:prefix?.[1] ?? 'general', tasks,
        ...(prepared && { prepared:true })});
    const missed = complete ? missedTaskIds({description:title, prompt}, tasks).slice(0, 5) : [];
    // A mention is evidence for an advisory only. Never turn it into an assignment.
    const slips = complete && tasks.length ? agentChecks({prompt}, {rules:{}, inject:false}) : [];
    // A local child's report reaches status the same way. It never has a next step.
    const reports = linked ? linkedCommits(thread.id, row) : localCommits(thread.id, row);
    // The board opens no run past five tasks, so such a row has no return to match.
    const returned = linked && row.status === 'completed' && tasks.length > 0 && tasks.length <= 5;
    // An omitted local report can still hide commits.
    const local = !linked && row.status === 'completed' && tasks.length > 0 && tasks.length <= 5;
    const hidden = local && row.resultOmitted === true;
    const order = returned && (silent || !missing) && how === 'handed_on' && childOrder(row, at, subagents);
    const nextStep = order === 'latest' && linkedNextStep(thread.id, row);
    // A silent linked worker leaves no next step to quote. Its report
    // remains unavailable in status even when the open task is announced.
    const unavailable = hidden || (returned && ((missing && !silent) || (order && order !== 'superseded' && !nextStep)));
    // A later request on the thread replaces a missed follow-up only for the tasks it names,
    // read as childOrder reads later rows. Another task's or an unlabelled one leaves the gap.
    const named = new Set();
    for (const other of subagents) {
      if (other === row || !sameChild(other)) continue;
      const start = Date.parse(other.startedAt);
      if (Number.isFinite(start) ? start >= at : other.completedAt == null) for (const task of labelsOf(other).tasks) named.add(task);
    }
    const gaps = tasks.filter(task => !named.has(task));
    const follows = (returned || local) && gaps.length ? earlierReturns(row, at, thread.id, subagents) : [];
    // Nightly supplies a placeholder for a local completion without a message.
    // Match only that whole result, including the optional model substitution.
    const noReport = !row.resultOmitted && (silent || (local && !missing &&
      /^(?:Requested model [^\r\n]+?; the provider reported running [^\r\n]+\.\n\n)?Child task completed without an assistant result\.$/.test(row.result)));
    // Only a visible result, with no later request on that thread.
    // A cancelled, failed or lost worker never returned its task.
    const back = row.status === 'completed' && (!missing || noReport) && childOrder(row, at, subagents) === 'latest';
    // Two requests at once on one worker cannot both be its run.
    const alone = subagents.every(other => other === row || !sameChild(other) || (other.completedAt != null &&
      ['completed','cancelled','interrupted','failed'].includes(other.status) && !remoteEndPending(other)));
    const carried = complete && alone ? continuedTasks(row, subagents, labelsOf) : [];
    result.push({ id, at, title:jobOf(row), tasks: carried.length ? carried : tasks, how, driver, ...(missed.length && !carried.length && {missed}),
      ...(sure && !noReport && { sure }),
      ...(wait && { waits:wait, ...(linked && { away:true }) }),
      ...(linked && active && { machine:remote.environmentId }),
      ...(back && { returned:noReport ? 'silent' : how }),
      ...(nextStep && { nextStep }),
      ...(unavailable && { unavailable:true }),
      ...(follows.length && { follows, ...(gaps.length < tasks.length && { followTasks:gaps }) }),
      ...(reports.length && { reports }),
      ...(slips.some(s => s.id === 'state') && {missingNote:true}),
      ...(slips.some(s => s.id === 'size') && {missingSize:true}) });
  }
  return result;
}

// The panel's local display choice is private to its renderer. Provider
// advice follows the track's resolved main settings, like the Claude mod.
// Its marks are kept per conversation and lease in the existing local journal.
export function depthReminder(db, seen, board, track, session, leaseSeq) {
  const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
  const owner = hash([hash([seen.environmentId, seen.projectId, seen.threadId]), seen.cwd, seen.providerThreadId, seen.providerSessionId,
    seen.instance, seen.provider, seen.nativeId, board, track, session, leaseSeq]);
  db.exec('CREATE TABLE IF NOT EXISTS t3_owner_depth (stamp TEXT PRIMARY KEY)');
  const sent = db.prepare('SELECT 1 FROM t3_owner_depth WHERE stamp = ?');
  const claim = db.prepare('INSERT OR IGNORE INTO t3_owner_depth VALUES (?)');
  return (depth, policy) => {
    if (!depth || policy?.on !== true) return;
    const { usedTokens:tokens, maxTokens:window, updatedAt, compactedAt } = depth;
    if (![tokens, window, updatedAt, compactedAt].every(Number.isSafeInteger) ||
        tokens <= 0 || tokens > window || updatedAt <= compactedAt || updatedAt > Date.now() ||
        compactedAt < 0 || !Number.isInteger(policy.window) || !Number.isInteger(policy.wrap) ||
        policy.window < 1 || policy.wrap > 99 || policy.window >= policy.wrap) return;
    const reading = { tokens, window };
    const crossed = marksCrossed(reading, [], marksFor(policy));
    if (!crossed.length) return;
    const checkpoint = policy.strategy === 'checkpoint';
    // A handoff boundary persists across compaction. Checkpoint reminders
    // become available again only after a verified new context cycle.
    const stamp = m => hash([owner, m.kind, checkpoint ? compactedAt : 0]);
    const top = crossed.at(-1);
    if (sent.get(stamp(top))) return;
    // Claim at the last synchronous step after rechecking the lease. A
    // concurrent callback, a jump over both marks or a restart cannot repeat it.
    return () => {
      let won = false;
      for (const m of crossed) won = claim.run(stamp(m)).changes === 1;
      if (!won) return;
      if (checkpoint) return mainDepthNote(reading, crossed);
      const advice = top.kind === 'wrap'
        ? 'Prepare a handoff summary at the next clean boundary. Include the goal, verified results, outstanding decisions and next step.'
        : 'Plan a clean handoff boundary. Finish and verify work in flight, including any agent results.';
      return 'AskerDo shared context mark (' + top.percent + '%). ' + advice +
        ' Keep working within the current request. The user decides the transfer, by asking in this thread or on the Handoff page in Tracks. This notice grants no permission to release the track or start another thread.';
    };
  };
}

// Observe only while the paired root holds this lease. A token binds to the
// version that was open before the message arrived, never to a later edit.
export function ownerSync({ read, seen, handle, leaseSeq, questions, workers, compacted, pollSoon, report, depth: remind, typed, now = Date.now }) {
  const opened = now();
  let since = opened, previous = new Map();
  let lastReset = since, latestCompaction = 0;
  const consumed = new Set();
  // Earliest time seen for each typed answer, by message id.
  const sentAt = new Map();
  let signalled, initial = true;
  async function openChoices() {
    const { entries } = await questions.readPanelCards(handle, leaseSeq);
    const firstSeen = now();
    return new Map(entries.map(({ card }) => {
      const old = previous.get(card.id);
      const unchanged = old && old.card.key === card.key && old.card.version === card.version;
      return [card.id, { card, firstSeen: unchanged ? old.firstSeen : firstSeen }];
    }));
  }
  async function observeReset(snapshot) {
    const current = await observeGuidedBoard(async () => snapshot, seen);
    if (!isDeepStrictEqual(current, seen)) throw new Error('Conversation changed');
    if (snapshot.compactedAt > latestCompaction && snapshot.compactedAt <= now()) latestCompaction = snapshot.compactedAt;
    if (snapshot.compactedAt > lastReset && snapshot.compactedAt <= now()) {
      lastReset = snapshot.compactedAt;
      compacted?.();
    }
  }
  async function sync(view) {
    const snapshot = await read();
    await observeReset(snapshot);
    for (const { id, at, question } of snapshot.events) if (question) sentAt.set(id, Math.min(at, sentAt.get(id) ?? at));
    const first = initial;
    initial = false;
    if (workers && snapshot.workers) await workers(snapshot.workers, snapshot.dispatched);
    const plain = await openChoices();
    const observed = now();
    // An answer sent before this connection, as while the chat changed provider or this PC restarted. The board knows
    // when a question was asked and reworded, so `typed` takes one that fits what is open now. Only the latest are asked about.
    const heardLate = async (event, at) => {
      if (!typed) return;
      try { if (await typed(event, at, true) === 'saved') report('answer-recorded', event.question + event.pick); }
      catch { typed.lost(event); report('answer-unconfirmed'); }
    };
    if (first) for (const event of snapshot.events.filter(e => e.question && !e.waiting && e.at <= opened).slice(-20)) {
      consumed.add(event.id);
      await heardLate(event, event.at);
    }
    for (const event of snapshot.events) {
      if (event.waiting || event.at <= since || event.at > observed || consumed.has(event.id)) continue;
      consumed.add(event.id);
      try {
        const at = sentAt.get(event.id);
        if (at <= opened) {
          await heardLate(event, at);
          continue;
        }
        const old = previous.get(event.question);
        const card = plain.get(event.question)?.card;
        const exact = old && card && at >= old.firstSeen && old.card.key === card.key && old.card.version === card.version &&
          card.options.some(option => option.type === event.pick) && !event.note && !event.unclear;
        if (typed && !exact) {
          const state = await typed(event, at);
          if (state) report(state === 'saved' ? 'answer-recorded' : 'answer-unmatched', state === 'saved' ? event.question + event.pick : undefined);
          continue;
        }
        if (!exact) {
          report('answer-unmatched');
          continue;
        }
        try { await questions.answer(handle, card, event.pick, undefined, event.notifyOwner ? 'notice' : 'chat'); }
        catch (error) {
          // The board refused it, most likely for another device's answer a moment earlier. Say which stands.
          if (error?.status !== 400 || !typed) throw error;
          await typed(event, at);
          report('answer-unmatched');
          continue;
        }
        typed?.saved(event, card.name);
        report('answer-recorded', event.question + event.pick);
      } catch {
        typed?.lost(event);
        report('answer-unconfirmed');
      }
    }
    previous = plain;
    if (consumed.size > 2048) {
      since = observed;
      consumed.clear();
    }
    return { candidate:snapshot.candidate,
      reports:snapshot.workers?.filter(row => row.reports?.length || row.nextStep || row.unavailable || row.follows),
      assignments:snapshot.assignments };
  }
  // A callback cannot supply or process a write. A completed call seen
  // independently in T3 can advance the next normal, lease-checked poll.
  sync.checkReset = async () => {
    const snapshot = await (read.reset ?? read)();
    await observeReset(snapshot);
    const call = snapshot.latestCall;
    if (call && call.at > since && call.at <= now() && call.id !== signalled && !consumed.has(call.id)) {
      signalled = call.id;
      pollSoon?.();
    }
    if (snapshot.depth || snapshot.questionTurn) return { ...snapshot.depth, compactedAt:snapshot.compactedAt ?? 0,
      ...(snapshot.questionTurn && {questionTurn:snapshot.questionTurn}) };
  };
  // Another owner read can observe a compaction while this callback is
  // waiting for the board or rejoining a refreshed notice reader.
  sync.depth = (depth, policy) => {
    if (!depth || depth.compactedAt !== latestCompaction) return;
    const take = remind(depth, policy);
    if (take) return () => depth.compactedAt === latestCompaction ? take() : undefined;
  };
  return sync;
}
