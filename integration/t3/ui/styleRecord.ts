import type { ContextRecord, ContextReference, StyleRecord } from "./t3Context";

export const askerdoStyleSectionId = "askerdo:reply-style:v1";
export const styleIntro = "Please use these reply preferences for this thread.\n\n";
// A chip or a queued message from before still says this.
const earlierIntro = "Please use these reply preferences for this conversation.\n\n";
export const styleRequest = (note?: string) => note?.trim() ? styleIntro + note : "";
// "stale" is one valid AskerDo chip whose text predates the current preview.
export type StyleState = "empty" | "attached" | "stale" | "other" | "plain";
export type StyleAttachment = {
  state: StyleState;
  unavailable: string | null;
  add: (request: string) => string | null;
};
const label = "AskerDo Reply style";
const fields = ["version", "contextId", "kind", "label", "sectionId", "sectionTitle", "filePath",
  "rangeLabel", "startIndex", "endIndex", "text", "diff"];

export function isAskerDoStyleText(value: unknown): value is string {
  // T3 clamps longer review comments. Never attach a shortened preference.
  return typeof value === "string" && value.length <= 16_000 && [styleIntro, earlierIntro].some(intro => value.startsWith(intro) &&
    value.slice(intro.length).trim().length > 0) && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(value);
}

// This recognizes the editor shape only. A pasted chip can have a new T3
// producer ID. Neither that ID nor any of the text establishes authority.
export function isAskerDoStyleRecord(value: unknown): value is StyleRecord {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== fields.length || fields.some(key => !Object.hasOwn(value, key))) return false;
  const record = value as Record<string, unknown>;
  return record.version === 1 && record.kind === "review-comment" &&
    typeof record.contextId === "string" && /^review-comment_[A-Za-z0-9_-]{1,113}$/.test(record.contextId) &&
    record.label === label && record.sectionId === askerdoStyleSectionId &&
    record.sectionTitle === "AskerDo Guide" && record.filePath === "AskerDo" &&
    record.rangeLabel === "Reply style" && record.startIndex === 0 && record.endIndex === 0 &&
    record.diff === "" && isAskerDoStyleText(record.text);
}

// The styles a queued message still points at. A deleted reference stays
// deleted, although T3 keeps the record it left behind.
export function queuedStyles(
  records: readonly ContextRecord[],
  references: () => readonly ContextReference[],
) {
  const candidates = records.filter(isAskerDoStyleRecord);
  if (!candidates.length) return candidates;
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  for (const record of records) {
    if (seen.has(record.contextId)) ambiguous.add(record.contextId);
    seen.add(record.contextId);
  }
  const linked = new Set<string>();
  for (const ref of references()) {
    if (ref.kind === "review-comment" && !ref.image && ref.label === label) linked.add(ref.contextId);
    else ambiguous.add(ref.contextId);
  }
  return candidates.filter(c => linked.has(c.contextId) && !ambiguous.has(c.contextId));
}

// Whether a queued message holds nothing but what its draft holds too, so the draft can move to T3's stash. T3 answers no
// for every review comment. The one reply is the first the text still points at.
export function stashable(records: readonly ContextRecord[], references: () => readonly ContextReference[]): boolean {
  if (!records.some(isAskerDoStyleRecord)) return false;
  const linked = new Set(references().map(ref => ref.contextId));
  const reply = records.find(record => record.kind === "response" && linked.has(record.contextId));
  return records.every(record => record.kind === "thread" || record.kind === "environment" || "attachmentId" in record || record === reply || isAskerDoStyleRecord(record));
}
