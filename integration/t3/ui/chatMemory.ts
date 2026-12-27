import { readGroupId, readReplyId, replyHeaders, matchesAnswer, type Proposal } from "./proposal.ts";

export type ReplyRun = { id: string; status: string; userMessageId?: string };
export type ReplyState = "sending" | "sent" | "queued" | "uncertain" | "edited";
export type ReplyReceipt = "queued" | "joining" | "received" | "cancelled" | "rolled_back" | "failed" | "interrupted" | "edited" | "unknown";

// A native queued-run edit replaces message text while keeping both IDs.
// Check the authoritative message even before its turn item is visible.
// A missing page or an ambiguous match must never release a command ID.
export function replyEdits(hash: string | undefined, thread: string | undefined, runs: readonly ReplyRun[] = [],
  messages: readonly unknown[] = [], anchors?: ReadonlyMap<Proposal, string>, numbers?: ReadonlyMap<Proposal, string>) {
  if (!hash || !thread || !messages.length) return;
  const prefix = "askerdo:" + hash + ":";
  const owners = new Map<string, string | null>();
  for (const { id, userMessageId, status } of runs) {
    if (!userMessageId?.startsWith(prefix) || cancelled(status)) continue;
    owners.set(userMessageId, owners.has(userMessageId) ? null : id);
  }
  if (!owners.size) return;
  const texts = new Map<string, string | null>();
  for (const candidate of messages) {
    if (!candidate || typeof candidate !== "object") continue;
    const row = candidate as Record<string, unknown>;
    if (typeof row.id !== "string" || !owners.get(row.id)) continue;
    const owned = !texts.has(row.id) && owners.get(row.id) === row.runId && row.threadId === thread &&
      row.role === "user" && row.createdBy === "user" && row.creationSource === "web" && row.streaming === false &&
      row.senderThreadId == null && row.scheduledTaskId == null && row.textOmitted == null;
    texts.set(row.id, owned && typeof row.text === "string" ? row.text : null);
  }
  const questions = new Map<string, Proposal>();
  for (const [proposal, anchor] of anchors ?? []) questions.set(anchor, proposal);
  const detached = new Set<string>();
  for (const [id, text] of texts) {
    const original = readReplyId(id);
    if (!original?.anchors || text == null) continue;
    const headers = replyHeaders(text, original.single);
    for (const anchor of original.anchors) {
      const question = questions.get(anchor);
      if (question && !headers.some(h => !h.detail?.board && matchesAnswer(h, question, numbers?.get(question))))
        detached.add("chat:" + anchor);
    }
  }
  return {
    detached,
    differs(id: string, expected: string) {
      const text = texts.get(id);
      return text != null && text !== expected;
    },
  };
}
// A local attempt or a transport acknowledgement cannot attest to the native
// outcome. A receipt identifies one run, including after a later retry.
export function replyReceipt(hash: string, id: string, runs: readonly ReplyRun[]): ReplyReceipt {
  if (!id.startsWith("askerdo:" + hash + ":")) return "unknown";
  const matching = runs.filter(run => run.userMessageId === id);
  if (matching.length !== 1) return "unknown";
  const status = matching[0]?.status;
  switch (status) {
    case "queued": case "preparing": return "queued";
    // In the running turn, and not read by the thread yet.
    case "joining": return "joining";
    case "running": case "completed": return "received";
    case "cancelled": case "rolled_back": case "failed": case "interrupted": return status;
    default: return "unknown";
  }
}
export const cancelled = (status: string) => status === "cancelled" || status === "rolled_back";
export const runState = (status: string): "queued" | "sent" =>
  status === "queued" || status === "preparing" ? "queued" : "sent";

// Stable command and message IDs let T3 deduplicate a repeated press. Only
// an explicit native cancellation or rollback opens a new attempt.
export function operationState(hash: string, operation: string, runs: readonly ReplyRun[]): {
  id: string; state: "sent" | "queued" | undefined;
} {
  const prefix = "askerdo:" + hash + ":" + operation.length + ":" + operation + ":";
  let attempt = 0;
  for (const run of runs) {
    if (!run.userMessageId?.startsWith(prefix)) continue;
    const suffix = run.userMessageId.slice(prefix.length);
    const index = Number(suffix);
    if (!Number.isSafeInteger(index) || index < 0 || String(index) !== suffix) continue;
    if (!cancelled(run.status)) return { id: run.userMessageId, state: runState(run.status) };
    attempt = Math.max(attempt, index + 1);
  }
  return { id: prefix + attempt, state: undefined };
}

// A group counts as delivered for each original item, including when the
// user message itself is on another page. Native outcomes outrank local ones.
export function groupStates(hash: string, runs: readonly ReplyRun[], local: ReadonlyMap<string, ReplyState>) {
  const states = new Map<string, ReplyState>();
  const observed = new Set<string>();
  let pending: { id: string; anchors: string[]; sending: boolean } | undefined;
  for (const run of runs) {
    const group = readGroupId(run.userMessageId);
    if (group?.hash !== hash) continue;
    observed.add(group.id);
    if (!cancelled(run.status)) for (const anchor of group.anchors) states.set("chat:" + anchor, runState(run.status));
  }
  for (const [id, state] of local) {
    if (observed.has(id)) continue;
    const group = readGroupId(id);
    if (group?.hash !== hash) continue;
    for (const anchor of group.anchors) if (!states.has("chat:" + anchor)) states.set("chat:" + anchor, state);
    if (state === "sending" || state === "uncertain")
      pending = { id, anchors: group.anchors, sending: state === "sending" };
  }
  return { states, pending };
}

// The answers to chat questions that T3 has and the thread has not read, one row per message.
export type Unseen = { id: string; joining: boolean; operations: string[] };
export function unseenReplies(hash: string, operations: readonly string[], runs: readonly ReplyRun[]): Unseen[] {
  return runs.flatMap(run => {
    const id = run.userMessageId, joining = run.status === "joining";
    if (!id || (!joining && runState(run.status) !== "queued")) return [];
    const group = readGroupId(id), members = group?.hash === hash ? group.anchors.map(anchor => "chat:" + anchor) : [];
    const mine = operations.filter(operation => members.includes(operation) || operationState(hash, operation, [run]).state);
    return mine.length ? [{ id, joining, operations: mine }] : [];
  });
}

// Persist only the message ID while its acknowledgement is missing. A stale
// or fabricated receipt can pause a send, never create or resend an answer.
const receiptKey = (hash: string) => "askerdo.confirm." + hash;
export function pendingGroup(hash: string) {
  try {
    const group = readGroupId(sessionStorage.getItem(receiptKey(hash)));
    return group?.hash === hash ? group : undefined;
  } catch { return undefined; }
}

export function reserveGroup(hash: string, id: string) {
  if (readGroupId(id)?.hash !== hash || pendingGroup(hash)) return false;
  try {
    sessionStorage.setItem(receiptKey(hash), id);
    return pendingGroup(hash)?.id === id;
  } catch { return false; }
}

export function releaseGroup(hash: string, id: string) {
  try {
    if (pendingGroup(hash)?.id === id) sessionStorage.removeItem(receiptKey(hash));
  } catch { /* Retain the hold on reload if storage is unavailable. */ }
}

// T3 replays a receipt by command ID even if the message changed. Pin exact
// bytes in memory only. After reload an opaque hold can veto a replay, never
// authorize one. Checking a group unlocks its forms, not its old command ID.
export function replyAttempts() {
  const originals = new Map<string, string>();
  const key = (id: string) => "askerdo.attempt." + id;
  function check(id: string, text: string) {
    if (originals.has(id)) return originals.get(id) === text ? "same" : "changed";
    try { if (sessionStorage.getItem(key(id)) !== null) return "unknown"; }
    catch { return "offline"; }
    return "new";
  }
  function hold(id: string) {
    try {
      sessionStorage.setItem(key(id), "1");
      return sessionStorage.getItem(key(id)) === "1";
    } catch { return false; }
  }
  return {
    check, hold,
    reserve(id: string, text: string) {
      const state = check(id, text);
      if (state !== "new") return state === "same";
      if (!hold(id)) return false;
      originals.set(id, text);
      return true;
    },
    settle(id: string) {
      originals.delete(id);
      try { sessionStorage.removeItem(key(id)); }
      catch { /* A stale hold only prevents a replay. */ }
    },
  };
}
