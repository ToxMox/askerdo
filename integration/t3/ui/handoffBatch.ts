import type { ThreadStructure } from "./t3Data";
import { handoffReservation } from "./session.ts";
import type { HandoffDraftCheck } from "./handoffDrafts";

type Projection = Pick<ThreadStructure, "thread" | "runs" | "messages" | "turnItems">;

const unavailable = () => new Error("Expected a reviewed handoff request");
const valid = (value: unknown) => typeof value === "string" && !!value && value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;

// Stock create_threads records one completed thread_created item per
// destination on the requesting run. Reconstruct order from those items,
// never from a title, transcript, model response or project thread list.
export function reservedThreads(projection: Projection, pin: {
  threadId: string; providerThreadId: string; runId: string; count: number;
}) {
  if (!positive(pin?.count) || pin.count > 3 || !Array.isArray(projection?.runs) ||
      !Array.isArray(projection.turnItems)) throw unavailable();
  const runs = projection.runs.filter(r => r?.id === pin.runId);
  const [run] = runs;
  if (runs.length !== 1 || !valid(run?.rootNodeId) || run.threadId !== pin.threadId ||
      run.providerThreadId !== pin.providerThreadId || projection.thread?.id !== pin.threadId) throw unavailable();
  const items = projection.turnItems.filter((row): row is Extract<typeof row, { type: "thread_created" }> => row?.type === 'thread_created' && row.runId === pin.runId)
    .sort((a, b) => a.ordinal - b.ordinal);
  const ids = items.map(row => row.targetThreadId);
  if (items.length !== pin.count || new Set(ids).size !== pin.count ||
      items.some((row, i) => row.threadId !== pin.threadId || row.providerThreadId !== pin.providerThreadId ||
        row.nodeId !== run.rootNodeId || row.status !== 'completed' || row.targetRunId !== null ||
        !valid(ids[i]) || ids[i] === pin.threadId || !Number.isSafeInteger(row.ordinal) || row.ordinal < 0 ||
        (i && row.ordinal === items[i - 1]?.ordinal) ||
        row.targetProviderInstanceId !== projection.thread?.providerInstanceId ||
        row.targetModel !== projection.thread?.modelSelection?.model)) throw unavailable();
  return ids;
}

export type DraftReview = { key: string; count: number; check: () => HandoffDraftCheck[] | null };

// This only selects draft indicators. A matched request cannot start a thread.
export function batchSelection(p: Projection) {
  const threadId = p.thread.id, providerThreadId = p.thread.activeProviderThreadId;
  if (!providerThreadId || !p.runs.length) return;
  const run = p.runs.reduce((a, b) => a.ordinal > b.ordinal ? a : b);
  if (run.threadId !== threadId || run.providerThreadId !== providerThreadId ||
      run.providerInstanceId !== p.thread.providerInstanceId || !["completed", "running"].includes(run.status) ||
      !run.userMessageId || p.runs.some(other => other !== run && other.ordinal >= run.ordinal)) return;
  const inputs = p.messages.filter(m => m.id === run.userMessageId || (m.runId === run.id && m.role !== "assistant"));
  const m = inputs[0];
  if (!m || inputs.length !== 1 || m.id !== run.userMessageId || m.threadId !== threadId || m.runId !== run.id ||
      m.role !== "user" || m.createdBy !== "user" || m.creationSource !== "web" || m.streaming !== false ||
      m.senderThreadId != null || m.context != null || !Array.isArray(m.attachments) || m.attachments.length ||
      typeof m.text !== "string") return;
  const count = Number(/^Reserve up to ([123]) /.exec(m.text)?.[1]);
  const local = /Stop by (\d{4}-\d\d-\d\d \d\d:\d\d) /.exec(m.text)?.[1]?.replace(" ", "T");
  if (!count || !local) return;
  const { request, deadline } = handoffReservation(count, local, 0);
  if (!deadline || request !== m.text) return;
  try {
    const ids = reservedThreads(p, { threadId, providerThreadId, runId: run.id, count });
    return { key: JSON.stringify([threadId, providerThreadId, run.id, m.id, ...ids]), count, ids,
      deadline, settled: run.status === "completed", local, request };
  } catch { return; }
}

export function draftReview(p: Projection, read: (id: string) => HandoffDraftCheck, now = Date.now): DraftReview | undefined {
  const batch = batchSelection(p);
  if (!batch) return;
  const { key, count, local, request, ids } = batch;
  return { key, count, check() {
    if (handoffReservation(count, local, now()).request !== request) return null;
    return ids.map(read);
  } };
}
