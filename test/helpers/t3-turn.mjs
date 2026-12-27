// The stock v0.1.16 Codex fixture has a ready session, a running native
// turn and null forward links from its execution node and run attempt.
export function addTurn(data) {
  const { id: threadId, activeProviderThreadId: providerThreadId, providerInstanceId } = data.thread;
  const leg = data.providerThreads.find(t => t.id === providerThreadId);
  leg.pendingBackgroundTasks = [];
  data.providerSessions[0].status = 'ready';
  const active = { status: 'running', completedAt: null, providerThreadId };
  data.runs = [{ ...active, id: 'run', threadId, providerInstanceId,
    rootNodeId: 'node', activeAttemptId: 'attempt', userMessageId: 'message' }];
  data.attempts = [{ ...active, id: 'attempt', runId: 'run', rootNodeId: 'node',
    nativeThreadId: leg.nativeThreadRef.nativeId, providerInstanceId, reason: 'initial', providerTurnId: null }];
  data.nodes = [{ ...active, id: 'node', runId: 'run', threadId, kind: 'root_turn',
    parentNodeId: null, rootNodeId: 'node', providerTurnId: null }];
  data.providerTurns = [{ ...active, id: 'pt', runAttemptId: 'attempt', nodeId: 'node',
    nativeTurnRef: { strength: 'strong', driver: 'codex', nativeId: 'turn' } }];
  data.runtimeRequests = [];
  return data;
}
