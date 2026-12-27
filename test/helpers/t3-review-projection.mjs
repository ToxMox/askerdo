import { addTurn } from './t3-turn.mjs';

// Stock-shaped test data for the selector and its mounted Guide controls.
export function reviewProjection(scope, text) {
  const { projectId, threadId, cwd, providerThreadId } = scope;
  const providerInstanceId = 'codex-account';
  const modelSelection = { instanceId: providerInstanceId };
  const data = addTurn({
    thread: { id: threadId, projectId, activeProviderThreadId: providerThreadId, providerInstanceId,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      worktreePath: null, archivedAt: null, deletedAt: null, settledAt: null, forkedFrom: null, modelSelection },
    providerThreads: [{ id: providerThreadId, providerInstanceId, driver: 'codex', appThreadId: threadId,
      status: 'active', ownerNodeId: null, providerSessionId: 'session',
      nativeThreadRef: { driver: 'codex', nativeId: 'native', strength: 'strong' } }],
    providerSessions: [{ id: 'session', providerInstanceId, driver: 'codex', status: 'ready', cwd }],
    subagents: [],
  });
  data.runs[0].modelSelection = modelSelection;
  data.runs[0].activeAttemptId = data.attempts[0].id = data.providerTurns[0].runAttemptId = 'attempt:run%3A1';
  data.checkpointScopes = [{ kind: 'root_run', id: 'scope', threadId, providerThreadId, runId: 'run', nodeId: 'node',
    cwd, parentScopeId: null, ordinalWithinParent: 0, advancesAppRunCount: true }];
  const fields = { runId: 'run', nodeId: 'node', threadId, text, attachments: [], createdBy: 'user', creationSource: 'web' };
  data.messages = [{ ...fields, id: 'message', role: 'user', streaming: false }];
  data.visibleTurnItems = [{ visibility: 'local', sourceThreadId: threadId, sourceItemId: 'item', item: {
    ...fields, id: 'item', type: 'user_message', providerThreadId, parentItemId: null, messageId: 'message',
    inputIntent: 'turn_start', status: 'completed',
  } }];
  return data;
}
