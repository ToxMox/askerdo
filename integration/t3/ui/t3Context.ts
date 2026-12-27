// The context a T3 message carries, under AskerDo's names. Apart from t3Data.ts, because T3's own drawing of a draft reads
// a reply style through StyleDetails.tsx before the chat stands.
import { appendInlineContextReference } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import type { ComposerContextRecord, ReviewCommentContextRecord } from "@t3tools/contracts/composerContext";
import { collectComposerContextReferences, formatComposerContextReference, type ComposerContextReferenceOccurrence } from "@t3tools/shared/composerContextReferences";
import { reviewCommentContextRecord, reviewCommentFromRecord } from "~/lib/composerContextRecords";

// A reply style travels as one of T3's review comments.
export type { ComposerContextRecord as ContextRecord, ComposerContextReferenceOccurrence as ContextReference, ReviewCommentContextRecord as StyleRecord };
export type StyleComment = Parameters<typeof reviewCommentContextRecord>[0];
export const commentRecord = (comment: StyleComment) => reviewCommentContextRecord(comment);
export const recordComment = (record: ReviewCommentContextRecord) => reviewCommentFromRecord(record);
export const contextReferences = (text: string) => collectComposerContextReferences(text);
export const referenceText = (record: ComposerContextRecord) => formatComposerContextReference(record);
export const withReference = (text: string, record: ComposerContextRecord) => appendInlineContextReference(text, record);
