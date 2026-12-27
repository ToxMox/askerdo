// The selector and private reader check identities, origin and run state
// independently. Both use the same input and imported history checks.
type ReviewText = Readonly<{ previewText: string; bindingText: string }>;
const domain = "askerdo:finish-review:guide:v1\n";
const intro = "Please use these reply preferences for this thread.";
const heading = "AskerDo reply preferences for this thread. These only affect presentation.";
const bootstrap = "[User attached one or more files without additional text. Respond using the conversation context and the attached files.]";
const guide = {
  version: 1, kind: "review-comment", label: "AskerDo Reply style", sectionId: "askerdo:reply-style:v1",
  sectionTitle: "AskerDo Guide", filePath: "AskerDo", startIndex: 0, endIndex: 0, rangeLabel: "Reply style", diff: "",
};
const fixed = Object.entries(guide);
// The composer starts with a scoped UUID. T3 can mint a fresh UUID on paste.
const idPattern = /^review-comment_(?:askerdo-style-)?[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// T3 tests for a custom "payload" using the in operator. An inherited
// payload could otherwise replace the visible review comment at delivery.
function exactShape(value: unknown, fields: number): value is Record<string, unknown> {
  if (!object(value) || Reflect.ownKeys(value).length !== fields) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function noFiles(row: unknown): row is Record<string, unknown> {
  return object(row) && Object.hasOwn(row, "attachments") && Array.isArray(row.attachments) &&
    row.attachments.length === 0 && Object.hasOwn(row, "text");
}

// Accept exactly one stored record, including after a queued edit. Ignoring
// unreferenced records could hide extra data from the operator's selection.
function guideId(context: unknown, request: string) {
  if (!exactShape(context, 2) ||
      !Object.hasOwn(context, "version") || context.version !== 1 || !Object.hasOwn(context, "records") ||
      !Array.isArray(context.records) || context.records.length !== 1) return;
  const record: unknown = context.records[0];
  if (!exactShape(record, fixed.length + 2) || "payload" in record ||
      fixed.some(([key, value]) => !Object.hasOwn(record, key) || record[key] !== value) ||
      !Object.hasOwn(record, "text") || record.text !== request ||
      !Object.hasOwn(record, "contextId") || typeof record.contextId !== "string" ||
      !idPattern.test(record.contextId)) return;
  return record.contextId;
}

// T3 sends UTC strings over RPC and decodes them to Effect dates in the UI.
function millis(value: unknown): number {
  const at = typeof value === "string" ? Date.parse(value) : object(value) ? value.epochMilliseconds : undefined;
  return typeof at === "number" && Number.isSafeInteger(at) ? at : NaN;
}

// Native imports and migrated conversations retain server-created history
// without runs. Only finished history predating this request is inert.
// A pending user send, a steer or a linked continuation still blocks review.
export function importedUserHistory(thread: unknown, prior: unknown, current: unknown): boolean {
  if (!object(thread) || thread.historyOrigin !== "v1_import" || !object(prior) || !object(current) ||
      prior.threadId !== thread.id || typeof prior.id !== "string" || !prior.id || prior.id === current.id ||
      prior.role !== "user" || prior.createdBy !== "user" || prior.creationSource !== "server" ||
      prior.runId !== null || prior.nodeId !== null || prior.streaming !== false ||
      prior.senderThreadId != null || prior.linkedSender != null || prior.scheduledTaskId != null ||
      prior.workflowScript != null || prior.delegatedCompletion != null || prior.notification != null ||
      prior.idleCompaction != null) return false;
  const updated = millis(prior.updatedAt);
  return millis(prior.createdAt) <= updated && updated < millis(current.createdAt);
}

function readable(text: string) {
  return /[^\s\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(text) &&
    !/t3-context:|<\/?t3_context\b/i.test(text) && text.trim().replace(/^Ultrathink:\s*/i, "") !== bootstrap;
}

// Supply a locally generated Guide request, never the value from a message.
// The raw reader has only a message. The UI also supplies the local turn item,
// which T3 may deduplicate by blanking just the repeated text.
export function reviewRequestText(message: unknown, expectedStyleRequest: unknown, item?: unknown): ReviewText | undefined {
  if (!noFiles(message) || message.textOmitted != null || typeof message.text !== "string" ||
      /[\uD800-\uDFFF]/u.test(message.text) || message.text.startsWith(domain)) return;
  const { text, context } = message;
  const paired = arguments.length > 2;
  let itemContext: unknown;
  if (paired) {
    if (!noFiles(item) || (item.textOmitted === true ? item.text !== "" :
      item.textOmitted != null || item.text !== text)) return;
    itemContext = item.context;
  }
  if (context == null) {
    if (itemContext != null || !readable(text)) return;
    return { previewText: text, bindingText: text };
  }

  if (typeof expectedStyleRequest !== "string" || expectedStyleRequest.length > 16_000 ||
      !expectedStyleRequest.startsWith(intro + "\n\n" + heading + "\n\n") ||
      expectedStyleRequest.trim() !== expectedStyleRequest ||
      /[\u0000-\u0008\u000b-\u001f\u007f\uD800-\uDFFF]|<\/?(?:context|t3_context)\b/iu.test(expectedStyleRequest)) return;
  const id = guideId(context, expectedStyleRequest);
  if (!id || (paired && guideId(itemContext, expectedStyleRequest) !== id)) return;
  const marker = "[" + guide.label + "](t3-context://v1/review-comment/" + id + ")";
  const source = text.trim();
  // Only the two simple composer positions. Never splice words together
  // or interpret a fenced example, image, duplicate or unbound reference.
  const first = source.startsWith(marker);
  if (!first && !source.endsWith(marker)) return;
  const body = first ? source.slice(marker.length) : source.slice(0, -marker.length);
  if (first ? !/^\s/u.test(body) : !/\s$/u.test(body)) return;
  const previewText = body.trim();
  if (!readable(previewText) || previewText.includes(intro) || previewText.includes(heading) ||
      previewText.includes("~~~") || previewText.includes("```")) return;

  // Preserve plain request hashes. Pin every variable field for a styled
  // request, including whitespace, chip position, producer ID and exact note.
  return { previewText, bindingText: domain + JSON.stringify([text, id, expectedStyleRequest]) };
}
