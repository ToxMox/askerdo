import { isAbsolute } from 'node:path';

// T3 v0.1.16. The host supplies an authenticated, environment-bound reader and
// an independently verified caller. This is never an MCP tool or renderer API.
function check(condition, reason, end, tell) {
  if (!condition) throw Object.assign(new Error('Cannot bind T3 root: ' + reason), end && { end }, tell && { tell });
}

function valid(value) {
  return typeof value === 'string' && value.length > 0 && value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
}

function unique(rows, id) {
  check(valid(id) && Array.isArray(rows), 'missing provider metadata');
  const matches = rows.filter(row => row?.id === id);
  check(matches.length === 1, 'missing or ambiguous provider record');
  return matches[0];
}

const reviewFields = ['providerThreads', 'providerSessions', 'runs', 'attempts', 'nodes', 'providerTurns', 'runtimeRequests', 'messages', 'subagents'];
const ended = new Set(['completed', 'cancelled', 'failed', 'interrupted', 'rolled_back']);

// Only an operator-selected request may use this board-free observation.
// It cannot produce a board binding. At Stop the trusted host must match
// these IDs to both its original observation and the incoming Codex event.
export async function observeReviewRequest(read, scope, signal, phase = 'stop') {
  const { environmentId, projectId, threadId, cwd, instance, providerThreadId, runId, userMessageId } = scope ?? {};
  check(typeof read === 'function' && [environmentId, projectId, threadId, cwd, instance,
    providerThreadId, runId, userMessageId].every(valid) && isAbsolute(cwd), 'invalid review selection');
  let result;
  try {
    result = await read('orchestration.getThreadProjection',
      { threadId, fields: reviewFields }, signal);
  } catch { throw new Error('Cannot bind T3 root: review unavailable'); }
  check(!signal?.aborted && result?.reviewEnvironmentId === environmentId &&
    result.workMessageId === userMessageId, 'changed review selection');
  const leg = unique(result.providerThreads, providerThreadId);
  const nativeId = leg.nativeThreadRef?.nativeId;
  const root = verifyRoot(result, { environmentId, projectId, threadId, cwd, instance, providerThreadId },
    { role: 'root', provider: 'codex', nativeId });
  const run = unique(result.runs, runId);
  const turn = result.providerTurns?.find(row => row.runAttemptId === run.activeAttemptId);
  const turnId = turn?.nativeTurnRef?.nativeId;
  check(valid(nativeId) && valid(turnId) && run.userMessageId === userMessageId, 'missing review identity');
  verifyTurn(result, root, runId, turnId);
  // Stock Codex commands do not count toward the run. Require the exact
  // provider turn and a strong item reference for that case. At Stop all
  // tools must have finished, regardless of countsForRun.
  const directCommand = node => node.countsForRun === false && node.providerTurnId === turn.id &&
    node.nativeItemRef?.driver === 'codex' && node.nativeItemRef.strength === 'strong' &&
    valid(node.nativeItemRef.nativeId) && node.nativeItemRef.nativeId.length <= 1024 &&
    /^[A-Za-z0-9_](?:[A-Za-z0-9_:-]|%[0-9A-Fa-f]{2})*$/.test(node.nativeItemRef.nativeId);
  const activeTool = node => phase === 'select' && node.kind === 'tool_call' && valid(node.id) &&
    (node.countsForRun === true || directCommand(node)) && node.completedAt === null && node.runId === runId &&
    node.threadId === threadId && node.providerThreadId === providerThreadId &&
    node.parentNodeId === run.rootNodeId && node.rootNodeId === run.rootNodeId &&
    (node.providerTurnId === null || node.providerTurnId === turn.id);
  // Check the independent subagent and execution-node projections. Output
  // and the Stop hook itself can still be streaming during this observation.
  check(Array.isArray(result.subagents) && result.subagents.every(row =>
    ['completed', 'cancelled', 'failed', 'interrupted'].includes(row?.status)) &&
    result.nodes.every(node => node.id === run.rootNodeId || ended.has(node.status) ||
      (node.status === 'running' && (['hook', 'assistant_message', 'reasoning'].includes(node.kind) ||
        activeTool(node)))) &&
    result.providerThreads.every(other => other === leg ||
      (['not_loaded', 'idle', 'archived', 'closed'].includes(other.status) &&
        Array.isArray(other.pendingBackgroundTasks) && !other.pendingBackgroundTasks.length)) &&
    result.providerSessions.every(session => session.id === leg.providerSessionId
      ? ['ready', 'running'].includes(session.status) : ['ready', 'stopped'].includes(session.status)),
  'other work may be active');
  return Object.freeze({ nativeId, turnId, providerSessionId: leg.providerSessionId,
    attemptId: run.activeAttemptId, nodeId: run.rootNodeId, providerTurnId: turn.id });
}

function verifyTurn(snapshot, root, runId, turnId) {
  const { thread, runs, attempts, providerThreads, providerTurns, nodes, runtimeRequests } = snapshot;
  const { threadId, providerThreadId, nativeId, instance } = root;
  const leg = unique(providerThreads, providerThreadId);
  check(leg.status === 'active' && !leg.forkedFrom && !leg.goal && Array.isArray(leg.pendingBackgroundTasks) &&
    !leg.pendingBackgroundTasks.length && !thread.handoff && !thread.snoozedUntil && !thread.settledAt,
    'inactive or busy provider');
  const run = unique(runs, runId);
  const running = item => item?.status === 'running' && item.completedAt === null;
  check(running(run) && run.threadId === threadId && run.providerThreadId === providerThreadId &&
    run.providerInstanceId === instance && !run.delegatedTaskId && valid(run.userMessageId) &&
    runs.every(r => r === run || ended.has(r?.status)), 'inactive run or queued work');
  const attempt = unique(attempts, run.activeAttemptId);
  const node = unique(nodes, run.rootNodeId);
  check(running(attempt) && attempt.runId === runId && attempt.rootNodeId === node.id &&
    attempt.nativeThreadId === nativeId && attempt.providerThreadId === providerThreadId &&
    attempt.providerInstanceId === instance && attempt.reason === 'initial' &&
    attempts.every(a => a === attempt || a?.runId !== runId), 'unverified attempt');
  check(running(node) && node.kind === 'root_turn' && node.threadId === threadId && node.runId === runId &&
    node.parentNodeId === null && node.rootNodeId === node.id && node.providerThreadId === providerThreadId &&
    nodes.every(n => n !== null && (n.kind !== 'subagent' || ended.has(n.status))), 'unverified root node');
  check(Array.isArray(runtimeRequests) && runtimeRequests.every(r =>
    ['resolved', 'expired', 'cancelled'].includes(r?.status)), 'unresolved runtime request');
  // T3 leaves both forward pointers null during a normal Codex turn. Join
  // by the reverse link and separately match the native session and turn.
  check(Array.isArray(providerTurns), 'missing turns');
  const matches = providerTurns.filter(t => t?.runAttemptId === attempt.id);
  const [turn] = matches;
  const native = (ref, id) => ref?.driver === 'codex' && ref.strength === 'strong' && ref.nativeId === id;
  check(matches.length === 1 && running(turn) && valid(turn.id) && !turn.promptDropped &&
    turn.providerThreadId === providerThreadId && turn.nodeId === node.id &&
    (attempt.providerTurnId === null || attempt.providerTurnId === turn.id) &&
    (node.providerTurnId === null || node.providerTurnId === turn.id) &&
    (!turn.nativeThreadRef || native(turn.nativeThreadRef, nativeId)) && native(turn.nativeTurnRef, turnId) &&
    providerTurns.every(t => t === turn || (t?.id !== turn.id && t?.nativeTurnRef?.nativeId !== turnId &&
      ended.has(t?.status))), 'ambiguous or inactive native turn');
  return Object.freeze({ ...root, runId, turnId });
}

function codexCheckout(root, result, leg) {
  if (root === undefined) return;
  check(leg.driver === 'codex' && root?.threadId === result.thread.id &&
    root.providerThreadId === leg.id && valid(root.cwd) && isAbsolute(root.cwd), 'invalid Codex workspace');
  return root.cwd;
}

// T3 marks a saved conversation not loaded while it starts a queued message.
// Its native id, leg and session stay the same, so a pinned pairing holds.
const resting = leg => leg.status === 'idle' || leg.status === 'not_loaded';

function detachedWorkspace(result, leg) {
  const workspace = result.idleWorkspace;
  if (leg.driver === 'codex' && resting(leg) && valid(leg.providerSessionId) &&
      Array.isArray(result.providerSessions) && !result.providerSessions.some(s => s?.id === leg.providerSessionId) &&
      workspace?.threadId === result.thread.id && workspace.providerThreadId === leg.id &&
      valid(workspace.cwd) && isAbsolute(workspace.cwd)) return workspace.cwd;
}

export function verifyRoot(result, scope, { role, provider, nativeId }, guidedBoard = false) {
  const { board, environmentId, projectId, threadId, cwd, instance, providerThreadId } = scope;
  const { thread, providerThreads, providerSessions } = result ?? {};
  check(thread?.id === threadId && thread.projectId === projectId &&
    (thread.worktreePath === null || thread.worktreePath === cwd) &&
    thread.archivedAt === null && thread.deletedAt === null, 'inactive or different thread', 'refused',
    'This thread was archived, deleted or moved to another folder, so it is not connected.');
  // T3 names the next provider before its leg starts, so a later try can succeed.
  check(thread.activeProviderThreadId === providerThreadId && thread.providerInstanceId === instance,
    'provider is changing');

  const lineage = thread.lineage;
  check(lineage?.rootThreadId === threadId && lineage.parentThreadId === null &&
    lineage.relationshipToParent === null && !lineage.sideChat && !lineage.workflowStep &&
    thread.forkedFrom === null && thread.delegatedFrom == null && thread.workflowRun == null,
    'not an independent root', 'refused', 'Only a main thread can connect, not a delegate, a side thread or a fork.');

  const leg = unique(providerThreads, providerThreadId);
  check(leg.appThreadId === threadId && leg.ownerNodeId === null && leg.driver === provider &&
    leg.providerInstanceId === instance &&
    (['idle', 'active'].includes(leg.status) || (guidedBoard && resting(leg))),
    'provider thread mismatch');
  const ref = leg.nativeThreadRef;
  // Stock Antigravity can leave an extra idle root for the very same
  // process and native conversation. Only the selected leg may be active.
  const savedAlias = other => guidedBoard && provider === 'antigravity' && other.status === 'idle' &&
    other.appThreadId === threadId && other.ownerNodeId === null && other.providerInstanceId === instance &&
    other.providerSessionId === leg.providerSessionId && other.nativeThreadRef?.strength === 'strong' &&
    other.nativeThreadRef.driver === provider;
  check(ref?.strength === 'strong' && ref.driver === provider && ref.nativeId === nativeId &&
    !providerThreads.some(other => other !== leg && other?.driver === provider &&
      other.nativeThreadRef?.nativeId === nativeId && !savedAlias(other)), 'missing or ambiguous native identity');

  const detached = guidedBoard && detachedWorkspace(result, leg);
  if (detached) {
    check(detached === cwd, 'detached provider workspace mismatch');
  } else {
    const session = unique(providerSessions, leg.providerSessionId);
    // The desktop can unload an idle model while retaining the saved root and
    // native conversation. A pinned board view can retain that pairing.
    // A stopped process never authenticates a provider or a tool.
    const savedRoot = guidedBoard && resting(leg) && session.status === 'stopped' &&
      (provider === 'claudeAgent' || provider === 'codex' || provider === 'antigravity');
    const folder = codexCheckout(result.codexWorkspace, result, leg) ?? session.cwd;
    check(folder === cwd && session.driver === provider && session.providerInstanceId === instance &&
      (savedRoot || ['ready', 'running', 'waiting'].includes(session.status)), 'provider session mismatch');
  }
  return Object.freeze({
    board, environmentId, projectId, threadId, cwd, provider, instance, providerThreadId, nativeId, role,
  });
}

// The desktop operator selects the conversation. Observing its active leg
// does not authenticate any model, tool call or child agent.
export function observeDesktop(read, selected) {
  return desktopSelection(read, selected, false);
}

export function observeGuidedBoard(read, selected) {
  return desktopSelection(read, selected, true);
}

async function desktopSelection(read, { environmentId, projectId, threadId, cwd }, guidedBoard) {
  check([environmentId, threadId].every(valid), 'invalid desktop selection');
  const result = await read('orchestration.getThreadProjection', {
    threadId, fields: ['providerThreads', 'providerSessions'],
  });
  const providerThreadId = result?.thread?.activeProviderThreadId;
  const leg = unique(result?.providerThreads, providerThreadId);
  if (projectId === undefined) projectId = result.thread.projectId;
  if (cwd === undefined) cwd = (guidedBoard ? detachedWorkspace(result, leg) : undefined) ??
    codexCheckout(result.codexWorkspace, result, leg) ?? unique(result.providerSessions, leg.providerSessionId).cwd;
  check([projectId, cwd].every(valid) && isAbsolute(cwd), 'invalid desktop project');
  const instance = result.thread.providerInstanceId;
  const provider = leg.driver;
  const nativeId = leg.nativeThreadRef?.nativeId;
  check([instance, provider, nativeId, leg.providerSessionId].every(valid), 'incomplete desktop observation');
  const selection = { environmentId, projectId, threadId, cwd, providerThreadId, instance };
  verifyRoot(result, selection, { provider, nativeId }, guidedBoard);
  return Object.freeze({ ...selection, provider, nativeId, providerSessionId: leg.providerSessionId });
}

// One connection serves a chat at a time. A second one says so, since the first may be an old T3 terminal.
export function lockChat(db) {
  try { db.exec('BEGIN IMMEDIATE'); }
  catch (error) {
    if (/locked/.test(error.message)) error.tell = 'This thread already has an AskerDo connection. If you opened one in a T3 terminal, close that terminal, then connect again.';
    throw error;
  }
}
