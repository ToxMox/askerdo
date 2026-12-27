// Shape of a saved session observed through the T3 reader in a disposable test.
export function syntheticObservation(leg) {
  const { threadId, projectId, cwd } = leg;
  return {
    thread: { id: threadId, projectId, providerInstanceId: leg.instance, activeProviderThreadId: leg.providerThreadId,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null, worktreePath: cwd, deletedAt: null, archivedAt: null },
    providerThreads: [{ id: leg.providerThreadId, driver: leg.provider, providerInstanceId: leg.instance,
      appThreadId: threadId, ownerNodeId: null, providerSessionId: 'session', status: 'active',
      nativeThreadRef: { strength: 'strong', driver: leg.provider, nativeId: leg.nativeId } }],
    providerSessions: [{ id: 'session', driver: leg.provider, providerInstanceId: leg.instance, cwd, status: 'running' }],
  };
}
