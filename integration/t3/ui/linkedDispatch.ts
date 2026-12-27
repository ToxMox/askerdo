// A linked task has no local child thread. Never use just the local node
// or the machine's display label to associate it with a board run.
type LinkedRow = {
  threadId?: unknown; id?: unknown; childThreadId?: unknown; createdBy?: unknown;
  origin?: unknown; workflow?: unknown;
  remoteChild?: { environmentId?: unknown; threadId?: unknown; runId?: unknown; label?: unknown } | null | undefined;
};

function valid(value: unknown) {
  return typeof value === "string" && value.length > 0 && value.length <= 1024 &&
    value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
}

// A terminal coordinator status alone can mean that T3 lost contact.
// Only the peer's recorded end settles a linked worker.
export function remoteEndPending(row: { remoteChild?: { stoppedThere?: boolean | undefined } | null | undefined }) {
  return row.remoteChild != null && row.remoteChild.stoppedThere !== true;
}

// Private input to a digest. Never serialize the tuple into the panel or
// send it to the board. Old peers without a run ID can only show a label.
export function linkedDispatch(threadId: string, row: LinkedRow): string | undefined {
  const remote = row.remoteChild;
  if (!remote || row.childThreadId !== null || row.workflow || row.createdBy !== "agent" ||
      row.origin !== "app_owned" || row.threadId !== threadId || typeof remote.label !== "string") return;
  const parts = [threadId, row.id, remote.environmentId, remote.threadId, remote.runId];
  if (parts.every(valid)) return JSON.stringify(parts);
}
