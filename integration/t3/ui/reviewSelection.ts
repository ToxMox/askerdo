import type { ThreadStructure } from "./t3Data";
import { remoteEndPending } from "./linkedDispatch.ts";
import { scopeKey, type ViewScope } from "./view.ts";
import { importedUserHistory, reviewRequestText } from "./requestText.ts";

export const reviewMinutes = Object.freeze([15, 60, 240, 480] as const);
export type ReviewMinutes = typeof reviewMinutes[number];
export type ReviewTarget = Readonly<{
  link: string; expected: string; run: string; message: string; request: string; minutes: ReviewMinutes;
}>;
export type ReviewSelection = Readonly<{
  key: string;
  preview: string;
  styleAttached?: true;
  target: (minutes: ReviewMinutes) => Promise<ReviewTarget>;
  command: (minutes: ReviewMinutes) => Promise<string>;
}>;

// The caller knows about navigation, drafts, connection changes and local
// work that has yet to reach the projection. Require affirmative UI evidence.
export type ReviewEligibility = {
  local: boolean; current: boolean; working: boolean; blocked: boolean; activeRunId: string | null;
};

// The UI can disappear before its command runs. Bind the command itself
// to the selected native turn, independently of the transient preview key.
// This is a stale-selection check. The operator still confirms in person.
export function reviewTargetFields(
  scope: ViewScope & { runId: string; userMessageId: string; instance: string },
  pin: { providerSessionId: string; nativeId: string; attemptId: string; nodeId: string; providerTurnId: string; turnId: string },
  requestHash: string,
) {
  const fields = ["askerdo:finish-review:v2", scope.environmentId, scope.projectId, scope.threadId, scope.cwd,
    scope.providerThreadId, scope.instance, scope.runId, scope.userMessageId, pin.providerSessionId, pin.nativeId,
    pin.attemptId, pin.nodeId, pin.providerTurnId, pin.turnId, requestHash];
  if (!fields.every(field => typeof field === "string" && field.trim()) || !/^[a-f0-9]{64}$/.test(requestHash))
    throw new Error("Incomplete finish review selection");
  return fields;
}
async function sha256(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
}

const argument = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_][A-Za-z0-9_:-]{0,1023}$/.test(value);
// A stock run ID embeds the encoded thread. Accept exactly that shape in
// addition to literal IDs, without accepting arbitrary percent escapes.
function selectedRun(id: unknown, thread: string) {
  if (typeof id !== "string" || id.length > 1024) return false;
  if (!id.startsWith("run:thread:")) return argument(id);
  const prefix = "run:thread:" + encodeURIComponent(thread) + ":ordinal:";
  return id.startsWith(prefix) && /^[1-9][0-9]*$/.test(id.slice(prefix.length));
}
// The remaining derived IDs never enter the shell.
const internal = (value: unknown): value is string => typeof value === "string" && value.length <= 1024 &&
  /^[A-Za-z0-9_](?:[A-Za-z0-9_:-]|%[0-9A-Fa-f]{2})*$/.test(value);
const finished = new Set(["completed", "interrupted", "cancelled", "failed"]);
const ended = new Set([...finished, "rolled_back"]);
const running = <T extends { status: string; completedAt: unknown }>(row?: T): row is T =>
  row?.status === "running" && row.completedAt === null;

function only<T>(rows: readonly T[], match: (row: T) => boolean): T | undefined {
  let found: T | undefined;
  for (const row of rows) {
    if (!match(row)) continue;
    if (found !== undefined) return;
    found = row;
  }
  return found;
}

// A synchronous render invalidation key only. The command and private
// host independently use SHA-256 of the complete, unmodified user input.
function changeKey(parts: readonly string[]) {
  const data = JSON.stringify(parts);
  let a = 2166136261, b = 5381;
  for (let i = 0; i < data.length; i++) {
    const code = data.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619);
    b = Math.imul(b, 33) ^ code;
  }
  return [a, b].map(n => (n >>> 0).toString(16).padStart(8, "0")).join("");
}

// Match the host's path comparison without Node. Windows ignores case and
// slash style; unresolved relative segments simply fail to match.
function folderKey(path: string) {
  const windows = /^[A-Za-z]:[\\/]/.test(path);
  if (!windows && !path.startsWith("/")) return;
  const folder = windows ? path.replaceAll("/", "\\").toLowerCase() : path;
  return folder.replace(windows ? /\\+$/ : /\/+$/, "");
}

// A shared Codex process reports its first chat's folder. Bind the folder to
// this chat's root scopes, including the exact current run and root node.
function ownWorkspace(p: ThreadStructure, cwd: string, runId: string, rootId: string) {
  const roots = p.checkpointScopes.filter(scope => scope.kind === "root_run");
  const folder = folderKey(cwd);
  // The host pins this spelling, so another one would yield a stale command.
  return folder !== undefined && (p.thread.worktreePath ?? roots[0]?.cwd) === cwd &&
    new Set(roots.map(root => root.id)).size === roots.length &&
    new Set(roots.map(root => root.runId)).size === roots.length &&
    roots.every(root => [root.id, root.runId, root.nodeId, root.cwd].every(value => typeof value === "string" && value.trim()) &&
      root.threadId === p.thread.id && root.providerThreadId === p.thread.activeProviderThreadId &&
      root.parentScopeId === null && root.ordinalWithinParent === 0 && root.advancesAppRunCount === true &&
      folderKey(root.cwd) === folder) &&
    roots.some(root => root.runId === runId && root.nodeId === rootId);
}

function busy(p: ThreadStructure, runId: string, rootId: string, turnId: string) {
  const ownTool = (n: ThreadStructure["nodes"][number]) => n.kind === "tool_call" && internal(n.id) &&
    // The stock Codex adapter marks even a direct foreground command uncounted.
    (n.countsForRun === true || (n.countsForRun === false && n.providerTurnId === turnId &&
      n.nativeItemRef?.driver === "codex" && n.nativeItemRef.strength === "strong" &&
      internal(n.nativeItemRef.nativeId))) &&
    n.completedAt === null && n.threadId === p.thread.id &&
    n.parentNodeId === rootId && n.rootNodeId === rootId && n.providerThreadId === p.thread.activeProviderThreadId &&
    (n.providerTurnId === null || n.providerTurnId === turnId);
  return p.runtimeRequests.some(r => !["resolved", "expired", "cancelled"].includes(r.status)) ||
    p.nodes.some(n => n.id !== rootId && !ended.has(n.status) &&
      !(n.runId === runId && n.status === "running" &&
        (["hook", "assistant_message", "reasoning"].includes(n.kind) || ownTool(n)))) ||
    p.subagents.some(a => a.threadId !== p.thread.id || !finished.has(a.status) || remoteEndPending(a) ||
      (a.completionDelivery !== undefined &&
        !["acknowledged", "delivered", "disposed"].includes(a.completionDelivery?.state ?? "")) ||
      (a.workflow !== undefined && (!Array.isArray(a.workflow?.agents) ||
        a.workflow.agents.some(agent => !["completed", "failed"].includes(agent?.state ?? ""))))) ||
    p.visibleTurnItems.some(row => !row.item || row.item.deferredWork?.deferredTurn === true);
}

function userText(p: ThreadStructure, runId: string, rootId: string, messageId: string, turnId: string,
  standardStyle?: string) {
  const input = only(p.messages, m => m.id === messageId || (m.runId === runId && m.role !== "assistant"));
  if (!input || input.id !== messageId || input.runId !== runId || input.nodeId !== rootId ||
      input.threadId !== p.thread.id || input.role !== "user" || input.createdBy !== "user" ||
      input.creationSource !== "web" || input.streaming !== false || input.scheduledTaskId != null ||
      input.senderThreadId != null || input.linkedSender != null || input.idleCompaction != null ||
      input.workflowScript != null || input.delegatedCompletion != null || input.notification != null) return;
  const runs = new Set(p.runs.map(run => run.id));
  if (p.messages.some(m => m.role === "user" && (!m.runId || !runs.has(m.runId)) &&
      !importedUserHistory(p.thread, m, input))) return;
  const row = only(p.visibleTurnItems, ({ item }) => item.type === "user_message" &&
    (item.messageId === messageId || item.runId === runId));
  const item = row?.item;
  if (!row || row.visibility !== "local" || row.sourceThreadId !== p.thread.id ||
      item?.type !== "user_message" || !internal(item.id) || item.id !== row.sourceItemId || item.threadId !== p.thread.id ||
      item.nodeId !== rootId || item.runId !== runId || item.messageId !== messageId ||
      item.providerThreadId !== p.thread.activeProviderThreadId || item.parentItemId !== null ||
      (item.providerTurnId != null && item.providerTurnId !== turnId) ||
      item.inputIntent !== "turn_start" || item.createdBy !== "user" || item.creationSource !== "web" ||
      item.status !== "completed" || item.workflowScript != null ||
      item.scheduledTaskId != null || item.senderThreadId != null || item.linkedSender != null ||
      item.idleCompaction != null) return;
  return reviewRequestText(input, standardStyle, item);
}

export function reviewSelection(scope: ViewScope | null, p: ThreadStructure | null | undefined,
  ui: ReviewEligibility, standardStyle?: string): ReviewSelection | undefined {
  if (!scope || !p?.thread || ui?.local !== true || ui.current !== true || ui.working !== true ||
      ui.blocked !== false) return;
  const { environmentId, projectId, threadId, cwd, providerThreadId } = scope;
  const { thread } = p;
  const instance = thread.providerInstanceId;
  if (!argument(environmentId) || !argument(threadId) || !selectedRun(ui.activeRunId, threadId) ||
      ![projectId, instance, providerThreadId].every(internal) ||
      typeof cwd !== "string" || !/^(?:[A-Za-z]:[\\/]|\/)/.test(cwd) || cwd.trim() !== cwd || /[\x00-\x1f\x7f]/.test(cwd) ||
      thread.id !== threadId || thread.projectId !== projectId || thread.activeProviderThreadId !== providerThreadId ||
      thread.modelSelection?.instanceId !== instance || (thread.worktreePath !== null && thread.worktreePath !== cwd) ||
      thread.archivedAt !== null || thread.deletedAt !== null || thread.settledAt != null ||
      thread.settledOverride === "settled" || thread.snoozedUntil != null || thread.rollbackRequestId != null ||
      thread.handoff != null || thread.delegatedFrom != null || thread.workflowRun != null || thread.forkedFrom !== null ||
      thread.lineage?.rootThreadId !== threadId || thread.lineage.parentThreadId !== null ||
      thread.lineage.relationshipToParent !== null || thread.lineage.workflowStep || thread.lineage.sideChat) return;
  if (![p.runs, p.messages, p.attempts, p.nodes, p.providerSessions, p.providerTurns, p.providerThreads,
    p.runtimeRequests, p.subagents, p.visibleTurnItems, p.checkpointScopes].every(rows => Array.isArray(rows) && rows.every(Boolean))) return;

  const run = only(p.runs, r => r.id === ui.activeRunId);
  if (!running(run) || !argument(run.userMessageId) || !internal(run.activeAttemptId) || !internal(run.rootNodeId) ||
      run.threadId !== threadId || run.providerThreadId !== providerThreadId || run.providerInstanceId !== instance ||
      run.modelSelection?.instanceId !== instance || run.queueHeld || run.explicitQueue || run.queuePosition != null ||
      run.steerWhenReadyRunId != null || run.contextHandoffId != null || run.restartContinuationOfRunId != null ||
      run.manualContinuationOfRunId != null || run.usageLimitContinuationOfRunId != null || run.delegatedTaskId != null ||
      run.delegatedCompletion != null || run.sourcePlanRef != null || run.outputSchema != null ||
      p.runs.some(r => r !== run && (!ended.has(r.status) || r.userMessageId === run.userMessageId))) return;

  const leg = only(p.providerThreads, t => t.id === providerThreadId);
  const native = leg?.nativeThreadRef;
  if (!leg || leg.appThreadId !== threadId || leg.ownerNodeId !== null || leg.driver !== "codex" ||
      leg.status !== "active" || leg.providerInstanceId !== instance || leg.forkedFrom != null || leg.goal != null ||
      !internal(leg.providerSessionId) || native?.driver !== "codex" || native.strength !== "strong" ||
      !internal(native.nativeId) || p.providerThreads.some(t => !Array.isArray(t.pendingBackgroundTasks) ||
        t.pendingBackgroundTasks.length || (t !== leg && (t.nativeThreadRef?.nativeId === native.nativeId ||
          !["not_loaded", "idle", "archived", "closed"].includes(t.status))))) return;
  const session = only(p.providerSessions, s => s.id === leg.providerSessionId);
  if (!session || session.driver !== "codex" || session.providerInstanceId !== instance ||
      !ownWorkspace(p, cwd, run.id, run.rootNodeId) ||
      !["running", "ready"].includes(session.status) ||
      p.providerSessions.some(s => s !== session && !["ready", "stopped"].includes(s.status))) return;

  const attempt = only(p.attempts, a => a.runId === run.id || a.id === run.activeAttemptId);
  const node = only(p.nodes, n => n.id === run.rootNodeId);
  if (!running(attempt) || attempt.id !== run.activeAttemptId || attempt.runId !== run.id ||
      attempt.rootNodeId !== run.rootNodeId || attempt.nativeThreadId !== native.nativeId ||
      attempt.providerInstanceId !== instance || attempt.providerThreadId !== leg.id || attempt.reason !== "initial" ||
      p.attempts.some(a => a !== attempt && !finished.has(a.status) && a.status !== "superseded") ||
      !running(node) || node.kind !== "root_turn" || node.rootNodeId !== node.id || node.parentNodeId !== null ||
      node.threadId !== threadId || node.runId !== run.id || node.providerThreadId !== leg.id) return;
  const turn = only(p.providerTurns, t => t.runAttemptId === attempt.id);
  const ref = turn?.nativeTurnRef;
  if (!running(turn) || !internal(turn.id) || turn.providerThreadId !== leg.id || turn.nodeId !== node.id ||
      turn.promptDropped || ref?.driver !== "codex" || ref.strength !== "strong" || !internal(ref.nativeId) ||
      (turn.nativeThreadRef && (turn.nativeThreadRef.driver !== "codex" || turn.nativeThreadRef.strength !== "strong" ||
        turn.nativeThreadRef.nativeId !== native.nativeId)) ||
      (node.providerTurnId !== null && node.providerTurnId !== turn.id) ||
      (attempt.providerTurnId !== null && attempt.providerTurnId !== turn.id) ||
      busy(p, run.id, run.rootNodeId, turn.id) ||
      p.providerTurns.some(t => t !== turn && (t.id === turn.id || !ended.has(t.status) ||
        t.nativeTurnRef?.nativeId === ref.nativeId))) return;

  const { id: runId, userMessageId } = run;
  const request = userText(p, runId, node.id, userMessageId, turn.id, standardStyle);
  if (!request) return;
  const { bindingText: text, previewText } = request;
  const binding = { environmentId, projectId, threadId, cwd, providerThreadId, instance, runId, userMessageId };
  const pin = { providerSessionId: session.id, nativeId: native.nativeId, attemptId: attempt.id,
    nodeId: node.id, providerTurnId: turn.id, turnId: ref.nativeId };
  const key = changeKey([scopeKey(binding), runId, userMessageId, instance, session.id, native.nativeId,
    attempt.id, node.id, turn.id, ref.nativeId, text]);
  const line = previewText.replace(/[\s\x00-\x1f\x7f-\x9f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/gu, " ").trim();
  const preview = Array.from(line.slice(0, 256)).slice(0, 112).join("");
  if (!preview) return;
  async function target(minutes: ReviewMinutes): Promise<ReviewTarget> {
    if (!reviewMinutes.includes(minutes)) throw new Error("Invalid review duration");
    const hash = await sha256(text);
    const expected = await sha256(JSON.stringify(reviewTargetFields(binding, pin, hash)));
    return Object.freeze({ link: "t3-thread://v2/" + environmentId + "/" + threadId,
      expected, run: runId, message: userMessageId, request: hash, minutes });
  }
  return Object.freeze({
    key, target, preview: preview + (preview.length < line.length ? "..." : ""),
    ...(text !== previewText && { styleAttached: true as const }),
    async command(minutes: ReviewMinutes) {
      const t = await target(minutes);
      return "pwsh -NoProfile -File .\\integration\\t3\\lab\\review-turn.ps1 -ThreadLink '" +
        t.link + "' -ExpectedScope '" + t.expected + "' -RunId '" + t.run +
        "' -MessageId '" + t.message + "' -RequestHash '" + t.request + "' -Minutes " + t.minutes;
    },
  });
}
