import { linkedDispatch } from "./linkedDispatch.ts";

export type LinkedCommit = { task: string; sha: string };
type ReportRow = Parameters<typeof linkedDispatch>[1] & {
  status?: unknown; result?: unknown; resultOmitted?: unknown;
  runId?: unknown; parentNodeId?: unknown; providerThreadId?: unknown; providerInstanceId?: unknown; nativeTaskRef?: unknown;
  remoteChild?: { stoppedThere?: unknown } | null | undefined;
};

// One pair past this limit is returned as the overflow sentinel, so a longer
// list means the report is incomplete. Never present it as the full set.
export const linkedCommitLimit = 20;

// Untrusted claims from another machine. The caller still checks that each
// task belongs to the assignment, and nothing here verifies a commit.
export function linkedCommits(threadId: string, row: ReportRow): LinkedCommit[] {
  const remote = row.remoteChild;
  if (!linkedDispatch(threadId, row) || row.status !== "completed" || remote?.stoppedThere !== true ||
      row.resultOmitted || typeof row.result !== "string") return [];
  return commitLines(row.result, [threadId, row.id, row.runId, row.parentNodeId, row.providerThreadId,
    row.providerInstanceId, remote.environmentId, remote.threadId, remote.runId, nativeOf(row)]);
}

// The same untrusted claims from a direct local child that completed with a readable report.
export function localCommits(threadId: string, row: ReportRow & { childThreadId?: unknown }): LinkedCommit[] {
  if (row.remoteChild != null || typeof row.childThreadId !== "string" || !row.childThreadId ||
      row.childThreadId === threadId || row.status !== "completed" || row.resultOmitted ||
      typeof row.result !== "string") return [];
  return commitLines(row.result, [threadId, row.id, row.runId, row.parentNodeId, row.childThreadId,
    row.providerThreadId, row.providerInstanceId, nativeOf(row)]);
}

export function nativeOf(row: ReportRow): unknown {
  const native = row.nativeTaskRef;
  return native && typeof native === "object" && "nativeId" in native ? native.nativeId : native;
}

// A hash that equals one of the dispatch's own identifiers is never a commit.
function commitLines(result: string, own: unknown[]): LinkedCommit[] {
  const ids = new Set(own.map(id => typeof id === "string" ? id.toLowerCase() : undefined));
  const found = new Map<string, LinkedCommit>();
  let fence = "";
  for (const line of result.split(/\r?\n/)) {
    // A fenced line can be a quoted example or command output, not a report.
    const [, mark = "", rest = ""] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (fence) {
      if (mark.startsWith(fence) && !rest.trim()) fence = "";
      continue;
    }
    if (mark && !(mark[0] === "`" && rest.includes("`"))) { fence = mark; continue; }
    const [, task, hex] = /^COMMIT (T-[1-9]\d{0,14}): ([0-9a-f]{40}|[0-9a-f]{64})[ \t]*$/i.exec(line) ?? [];
    if (!task || !hex || !line.startsWith("COMMIT T-")) continue;
    const sha = hex.toLowerCase();
    if (/^0+$/.test(sha) || ids.has(sha)) continue;
    found.set(task + sha, { task, sha });
    if (found.size > linkedCommitLimit) break;
  }
  return [...found.values()];
}
