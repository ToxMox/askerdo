import { askerdoStyleSectionId, isAskerDoStyleRecord, isAskerDoStyleText, styleIntro, type StyleState } from "./styleRecord";
import { commentRecord, contextReferences, referenceText, withReference } from "./t3Context";
import type { Composer, EnvironmentId } from "./t3Data";

type Input = ReturnType<Composer["getSendContext"]>;
type Draft = { prompt: string; reviewComments: ReadonlyArray<Input["reviewComments"][number]> };

// Subscribe to this small result, never the draft itself. A selector must
// not rerender the whole chat surface for every character the user types.
export function draftStyle(draft: Draft | null | undefined, request: string): StyleState {
  if (!draft) return "empty";
  const comments = draft.reviewComments.filter(row => row.sectionId === askerdoStyleSectionId);
  const plain = draft.prompt.includes(styleIntro);
  if (!comments.length) return plain ? "plain" : "empty";
  if (plain || comments.length !== 1 ||
      draft.reviewComments.filter(row => row.id === comments[0]!.id).length !== 1) return "other";
  const record = commentRecord(comments[0]!);
  if (!isAskerDoStyleRecord(record)) return "other";
  const refs = contextReferences(draft.prompt).filter(r => r.contextId === record.contextId);
  if (refs.length !== 1 || refs[0]?.kind !== record.kind || refs[0].label !== record.label || refs[0].image) return "other";
  return record.text === request ? "attached" : "stale";
}

// Use T3's ordinary editor import path. The fragment stays in memory and
// never touches the system clipboard or the send/queue APIs.
export function attachStyle(
  composer: Pick<Composer, "getSendContext" | "insertTextAtEnd"> | null,
  environmentId: EnvironmentId, request: string,
): string | null {
  if (!composer || !isAskerDoStyleText(request)) return "Copy the text above instead.";
  const draft = composer.getSendContext();
  if (draft.answeringPendingUserInput || draft.shownPendingApprovalIds.length) return "Finish the T3 request first.";
  if (draft.multipleModelSelections !== null) return "Choose one model for this request.";
  if (draft.prompt.trimStart().startsWith("/")) return "Finish the slash command first.";
  if (draftStyle(draft, request) !== "empty") return "There is already a reply style in the draft.";
  const record = commentRecord({
    id: "askerdo-style-" + crypto.randomUUID(), sectionId: askerdoStyleSectionId,
    sectionTitle: "AskerDo Guide", filePath: "AskerDo", rangeLabel: "Reply style",
    startIndex: 0, endIndex: 0, text: request, diff: "",
  });
  if (!isAskerDoStyleRecord(record) || record.text !== request) return "T3 could not keep this style. Copy the text above instead.";
  const after = withReference(draft.prompt, record);
  if (!contextReferences(after).some(r => r.contextId === record.contextId &&
      r.kind === record.kind && !r.image && r.label === record.label)) return "Close the code block in your draft first.";
  const text = referenceText(record) + " ";
  return composer.insertTextAtEnd(text, { ensureLeadingBoundary: true,
    clipboardPaste: { text, context: { version: 1, source: { environmentId }, records: [record] }, hasCopiedContext: true },
  }) ? null : "The composer is busy. Try again.";
}
