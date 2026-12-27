import { isCheckpointNote, type CheckpointNote } from "./checkpointNote.ts";

// Plain data only. The revision is opaque to callers and is not T3's own
// getTurnItem revision parameter.
export type CheckpointDetail = {
  readonly threadId: string;
  readonly itemId: string;
  readonly revision: string;
};

// The exact text of a valid call to the packaged askerdo_checkpoint tool.
export const checkpointAcknowledgement = "Valid thread checkpoint proposal. T3 may keep it in the thread. " +
  "No board change, new message or permission grant. Summarize it in the thread if the preview is unavailable. " +
  "Continue the requested work unless the user asked you to stop.";
// What the tool answered before, as threads still hold it.
const earlier = "Valid chat checkpoint proposal. T3 may retain it in chat. No board change, new message or permission grant. " +
  "Summarize it in chat if the preview is unavailable. Continue the requested work unless the user asked you to stop.";

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const own = (value: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const missing = Symbol("missing");

// A key the schema always carries, as string or null. An absent key means
// the row is not the full T3 shape, so it proves nothing.
function nullable(value: Record<string, unknown>, key: string): string | null | typeof missing {
  if (!own(value, key)) return missing;
  const field = value[key];
  return field === null ? null : text(field) ? field : missing;
}

// The web client decodes dates to DateTime values; the wire carries ISO text.
function stamp(value: unknown): string | null | typeof missing {
  if (value === null) return null;
  const millis = typeof value === "string" ? Date.parse(value)
    : object(value) && typeof value.epochMilliseconds === "number" ? value.epochMilliseconds
    : value instanceof Date ? value.getTime() : NaN;
  return Number.isSafeInteger(millis) && Math.abs(millis) <= 8_640_000_000_000_000
    ? new Date(millis).toISOString() : missing;
}

function nativeRef(value: unknown): unknown[] | null | typeof missing {
  if (value === null) return null;
  if (!object(value) || !text(value.driver) || !(value.nativeId === null || text(value.nativeId)) ||
      !text(value.strength) || !(value.fingerprint === undefined || text(value.fingerprint)) ||
      !(value.ordinal === undefined || count(value.ordinal))) return missing;
  return [value.driver, value.nativeId, value.strength, value.fingerprint ?? null, value.ordinal ?? null];
}

// Field names follow the tool schema order and arrays keep their order, so
// key order inside the stored input never changes the comparison.
const canonicalNote = (note: CheckpointNote) =>
  [note.version, note.intent, [...note.decisions], [...note.verification], note.next, [...note.open]];

function itemKey(item: Record<string, unknown>): unknown[] | undefined {
  if (!text(item.id) || !text(item.threadId) || !text(item.runId) || !text(item.toolName) ||
      !count(item.ordinal) || own(item, "deferredWork") || !isCheckpointNote(item.input)) return;
  const node = nullable(item, "nodeId");
  const provider = nullable(item, "providerThreadId");
  const turn = nullable(item, "providerTurnId");
  const ref = own(item, "nativeItemRef") ? nativeRef(item.nativeItemRef) : missing;
  const updated = stamp(item.updatedAt);
  const completed = own(item, "completedAt") ? stamp(item.completedAt) : missing;
  if ([node, provider, turn, ref, completed].includes(missing) || updated === missing || updated === null ||
      provider === null) return;
  return [item.threadId, item.id, item.runId, node, provider, turn, ref, item.ordinal, item.toolName,
    updated, completed, canonicalNote(item.input)];
}

// The tool returns one text block. ACP keeps the result object; Codex keeps
// its content array. Anything else, an error flag included, is not a success.
export function isCheckpointAcknowledgement(output: unknown): boolean {
  let content = output;
  if (object(output)) {
    if (Object.keys(output).some(key => key !== "content" && key !== "isError") ||
        own(output, "isError") && output.isError !== false) return false;
    content = output.content;
  }
  if (!Array.isArray(content) || content.length !== 1 || !object(content[0])) return false;
  const block = content[0];
  return block.type === "text" && (block.text === checkpointAcknowledgement || block.text === earlier) &&
    Object.keys(block).every(key => key === "type" || key === "text" || block[key] == null);
}

// Pure. Takes a row and run chatCheckpoint already validated as the unique
// current note. Returns nothing when the visible data cannot name it exactly.
export function checkpointDetail(row: Record<string, unknown>, run: Record<string, unknown>): CheckpointDetail | undefined {
  const item = row.item;
  if (!object(item) || row.visibility !== "local" || row.sourceThreadId !== item.threadId ||
      row.sourceItemId !== item.id || item.type !== "dynamic_tool" || item.status !== "completed" ||
      item.parentItemId !== null || item.toolNonExecutionKind != null) return;
  // Quiet rows omit the output; a visible output must already be the success.
  if (own(item, "output") && item.output !== undefined && !isCheckpointAcknowledgement(item.output)) return;
  const key = itemKey(item);
  const root = nullable(run, "rootNodeId");
  if (!key || root === missing || run.id !== item.runId || run.threadId !== item.threadId ||
      run.providerThreadId !== item.providerThreadId || !count(run.ordinal) || run.ordinal < 1 ||
      !text(run.userMessageId) || !text(run.providerInstanceId)) return;
  const revision = JSON.stringify([key, [run.id, run.ordinal, run.userMessageId, run.providerInstanceId,
    run.providerThreadId, root]]);
  return { threadId: item.threadId as string, itemId: item.id as string, revision };
}

// The later getTurnItem response carries the bare item. It verifies only the
// same identity, the same note and a validated success from the tool.
export function matchesCheckpointDetail(detail: CheckpointDetail, item: unknown): boolean {
  if (!object(detail) || !text(detail.threadId) || !text(detail.itemId) || !text(detail.revision) ||
      !object(item) || item.threadId !== detail.threadId || item.id !== detail.itemId ||
      item.type !== "dynamic_tool" || item.status !== "completed" || item.parentItemId !== null ||
      item.toolNonExecutionKind != null || item.outputOmitted === true || !isCheckpointAcknowledgement(item.output)) return false;
  let expected: unknown;
  try { expected = JSON.parse(detail.revision); } catch { return false; }
  const key = itemKey(item);
  return Array.isArray(expected) && expected.length === 2 && !!key && JSON.stringify(expected[0]) === JSON.stringify(key);
}
