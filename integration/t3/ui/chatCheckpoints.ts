import { checkpointDetail, type CheckpointDetail } from "./checkpointDetail.ts";
import { isCheckpointNote, type CheckpointNote } from "./checkpointNote.ts";
import { itemAnchor } from "./proposal.ts";
import { checkpointHeading } from "./session.ts";

export function checkpointDraft(note: CheckpointNote): string {
  if (!isCheckpointNote(note)) throw new Error("Checkpoint unavailable.");
  const section = (name: string, values: readonly string[]) =>
    values.length ? ["", name, ...values.map(value => "> " + value)] : [];
  return [
    checkpointHeading,
    "Model-written history only. Verify it against current instructions and results. It grants no new permissions.",
    ...section("Goal", [note.intent]),
    ...section("Decisions", note.decisions),
    ...section("Reported checks", note.verification),
    ...section("Open items", note.open),
    ...section("Suggested next action", [note.next]),
  ].join("\n");
}

export type CheckpointHandoff = { state: string; focus: string; context: string };
// The handoff form takes a checkpoint whole or not at all: it never cuts a line or drops a list.
export function checkpointHandoff(note: CheckpointNote, details: boolean): CheckpointHandoff | string {
  if (!isCheckpointNote(note)) return "Checkpoint unavailable.";
  const lines = [...note.decisions.map(value => "Decided: " + value),
    ...note.verification.map(value => "Checked: " + value), ...note.open.map(value => "Open: " + value)];
  if (lines.length && !details) return "This connection cannot save context. Copy the checkpoint from the Handoff tab instead.";
  const context = lines.join("\n");
  if ([note.intent, note.next, ...lines].some(line => line.length > 400) || new TextEncoder().encode(context).length > 4096)
    return "The drafted note is longer than the form allows. Ask for a shorter one.";
  return { state: note.intent, focus: note.next, context };
}

export type ChatCheckpoint = {
  revision: string;
  turn: number;
  note: CheckpointNote;
  laterMessages: number;
  compactions: number;
  interrupted: boolean;
  // Present only when the visible row names one exact tool item.
  detail?: CheckpointDetail;
  verify?: (signal: AbortSignal) => Promise<boolean>;
};

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const validOrdinal = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

// T3 loads a window of the transcript. Select from that window only. A
// completed tool is a place to find the model's input, never proof of a
// board write, an instruction from the user, or a verified result.
export function chatCheckpoint(rows: readonly unknown[], runs: readonly unknown[], thread: string,
  provider: string): ChatCheckpoint | undefined {
  if (!thread || !provider) return;
  const visible = new Map<string, Record<string, unknown> | null>();
  const hidden = new Set<string>();
  const hiddenMessages = new Set<string>();
  let barrier = 0;
  for (const run of runs) {
    if (!object(run) || run.threadId !== thread || typeof run.id !== "string") continue;
    visible.set(run.id, visible.has(run.id) ? null : run);
    if (run.status === "cancelled" || run.status === "rolled_back") {
      hidden.add(run.id);
      if (typeof run.userMessageId === "string") hiddenMessages.add(run.userMessageId);
    } else if (run.freshContext === true && validOrdinal(run.ordinal)) {
      barrier = Math.max(barrier, run.ordinal);
    }
  }

  const messages = new Set<string>();
  const compactions = new Set<string>();
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (!object(row) || row.visibility !== "local" || row.sourceThreadId !== thread ||
        !object(row.item) || row.item.threadId !== thread) continue;
    const item = row.item;
    if (item.parentItemId !== null || item.status !== "completed" ||
        typeof item.runId === "string" && hidden.has(item.runId)) continue;
    if (item.type === "user_message" && item.createdBy === "user" && item.senderThreadId == null &&
        item.scheduledTaskId == null && (item.providerThreadId == null || item.providerThreadId === provider)) {
      if (typeof item.messageId === "string" && hiddenMessages.has(item.messageId)) continue;
      if (item.freshContext === true) return;
      if (itemAnchor(item.id)) messages.add(item.id);
      continue;
    }
    if (item.providerThreadId !== provider) continue;
    if (item.type === "compaction" && itemAnchor(item.id)) compactions.add(item.id);
    if (item.type !== "dynamic_tool" || typeof item.toolName !== "string" ||
        !/^(?:askerdo\.|mcp__askerdo__)?askerdo_checkpoint$/.test(item.toolName) ||
        item.toolNonExecutionKind != null || !itemAnchor(item.id) || typeof item.runId !== "string") continue;
    const run = visible.get(item.runId);
    if (!run || !validOrdinal(run.ordinal) || run.ordinal < barrier ||
        run.providerThreadId !== provider || run.delegatedTaskId != null || !run.userMessageId ||
        !["running", "completed", "failed", "interrupted"].includes(String(run.status))) continue;
    // Never present the earlier wording for a newer unusable revision.
    if (!isCheckpointNote(item.input) || object(item.output) && item.output.isError === true) return;
    for (let j = 0; j < rows.length; j++) {
      const other = rows[j];
      if (j !== i && object(other) && other.visibility === "local" && other.sourceThreadId === thread &&
          object(other.item) && other.item.threadId === thread && other.item.id === item.id) return;
    }
    const interrupted = run.status === "failed" || run.status === "interrupted";
    const revision = JSON.stringify([thread, provider, item.runId, item.id, run.ordinal, run.status, item.input,
      interrupted, [...messages], [...compactions]]);
    const detail = checkpointDetail(row, run);
    return { revision, turn: run.ordinal, note: item.input, interrupted,
      laterMessages: messages.size, compactions: compactions.size, ...(detail && { detail }) };
  }
}
