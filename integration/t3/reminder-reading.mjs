// T3 v0.1.16. Reads one delegated worker's context use from its thread
// projection for a local advisory reminder. It grants no access, settles
// nothing and writes nothing.
const providers = ['codex', 'antigravity'];
// The pane's cutoff limits new readings. A running tool can outlive it.
const lifetime = 120_000;
const valid = s => typeof s === 'string' && s.length > 0 && s === s.trim() && !/[\x00-\x1f\x7f]/.test(s);
const whole = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => Number.isSafeInteger(n) && n > 0;
const running = row => row?.status === 'running' && row.completedAt == null;
// The wire carries ISO strings; a decoded projection carries DateTime values.
const time = stamp => typeof stamp === 'string' ? Date.parse(stamp) : stamp?.epochMilliseconds;
const one = (rows, test) => {
  const found = Array.isArray(rows) ? rows.filter(test) : [];
  return found.length === 1 ? found[0] : undefined;
};

// The same worker with no current count: a stale, carried or compacted report.
export const reminderObservation = input => readAssignment(input, true);
// The first worker callback may precede any token report.
export const workerAssignment = input => readAssignment(input, false);

function readAssignment({ projection, threadId, projectId, parentThreadId, cwd, now, lastStamp, nodeId } = {}, usageRequired) {
  try {
    if (![threadId, projectId, parentThreadId, cwd].every(valid) || threadId === parentThreadId || !positive(now)) return;
    const { thread, providerThreads, providerSessions, runs, attempts, providerTurns } = projection ?? {};
    // A T3-managed delegate: an agent-made subagent thread, not a provider-native
    // child, a workflow step, a side chat or a handed-off thread.
    if (thread?.id !== threadId || thread.projectId !== projectId || thread.creationSource !== 'mcp' ||
        thread.createdBy !== 'agent' || thread.lineage?.parentThreadId !== parentThreadId ||
        thread.lineage.relationshipToParent !== 'subagent' || thread.lineage.sideChat || thread.lineage.workflowStep ||
        thread.workflowRun || thread.delegatedFrom || thread.handoff || thread.archivedAt != null ||
        thread.deletedAt != null || !valid(thread.activeProviderThreadId)) return;
    const leg = one(providerThreads, p => p.id === thread.activeProviderThreadId);
    const provider = leg?.driver;
    const claudeBrief = !usageRequired && provider === 'claudeAgent';
    if (!(providers.includes(provider) || claudeBrief) || leg.appThreadId !== threadId || leg.ownerNodeId != null ||
        leg.status !== 'active' || leg.providerInstanceId !== thread.providerInstanceId) return;
    const ref = leg.nativeThreadRef;
    const nativeId = ref?.nativeId;
    if (ref?.driver !== provider || ref.strength !== 'strong' || !valid(nativeId)) return;
    const session = one(providerSessions, s => s.id === leg.providerSessionId);
    const workspace = provider === 'codex' ? projection.codexWorkspace : undefined;
    if (workspace !== undefined && (workspace?.threadId !== threadId || workspace.providerThreadId !== leg.id)) return;
    const folder = workspace === undefined ? session?.cwd : workspace.cwd;
    if (!session || session.driver !== provider || session.providerInstanceId !== leg.providerInstanceId ||
        !valid(folder) || folder !== (thread.worktreePath ?? cwd) ||
        !['ready', 'running', 'waiting'].includes(session.status)) return;

    // A follow-up needs the exact task link. The guard still monitors only
    // the first assignment, independently of any later role briefs.
    const run = one(runs, running);
    if (!run || !valid(run.id) || run.threadId !== threadId ||
        run.providerThreadId !== leg.id) return;
    const first = runs.length === 1 && run.ordinal === 1;
    if (!first && (usageRequired || !valid(nodeId) || run.delegatedTaskId !== nodeId)) return;
    if (!usageRequired && run.delegatedTaskId != null && run.delegatedTaskId !== nodeId) return;
    const attempt = one(attempts, a => a.id === run.activeAttemptId);
    if (!attempt || attempt.runId !== run.id || !running(attempt) || attempt.providerThreadId !== leg.id ||
        (attempt.nativeThreadId != null && attempt.nativeThreadId !== nativeId)) return;
    const turn = one(providerTurns, t => t.providerThreadId === leg.id && running(t));
    const start = time(turn?.startedAt);
    if (!turn || turn.runAttemptId !== attempt.id || turn.promptDropped ||
        (attempt.providerTurnId != null && attempt.providerTurnId !== turn.id) ||
        (turn.nativeThreadRef?.nativeId != null && turn.nativeThreadRef.nativeId !== nativeId) ||
        !positive(start) || start > now) return;

    if (!usageRequired) return { provider, nativeId, cwd: folder, runId: run.id, ...(claudeBrief && {threadId}) };
    // Codex reports on the turn. ACP agents such as Antigravity report on the
    // provider thread, stamped by that thread's own update.
    const usage = provider === 'codex' ? turn.tokenUsage : leg.contextUsage;
    const updatedAt = time(provider === 'codex' ? usage?.updatedAt : leg.updatedAt);
    const tokens = usage?.usedTokens;
    const compactedAt = whole(projection.compactedAt) ? projection.compactedAt : 0;
    const waiting = { provider, nativeId, cwd: folder, runId: run.id, compactedAt, waiting: true };
    if (!whole(tokens) || !positive(updatedAt) || updatedAt > now ||
        (positive(usage.maxTokens) && tokens > usage.maxTokens)) return waiting;
    // As in the owner reader: ACP stamps the leg with the turn start when it
    // carries the last turn's count, and may republish the count a
    // compaction replaced with a new stamp.
    if (updatedAt < start || (provider === 'antigravity' && updatedAt === start) || updatedAt <= compactedAt ||
        (now - updatedAt >= lifetime && updatedAt !== lastStamp) ||
        (provider === 'antigravity' && projection.compactedCounts?.includes(tokens))) return waiting;
    const threshold = usage.autoCompactThreshold;
    return { provider, nativeId, cwd: folder, tokens,
      ...(positive(threshold) ? { autoCompactAt: threshold } : {}), updatedAt, runId: run.id, compactedAt };
  } catch { return; }
}
