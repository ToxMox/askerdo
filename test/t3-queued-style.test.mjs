import assert from 'node:assert/strict';
import test from 'node:test';
import { buildStyleNote } from '../integration/t3/contract.mjs';
import {
  askerdoStyleSectionId, isAskerDoStyleRecord, isAskerDoStyleText, queuedStyles, stashable,
} from '../integration/t3/ui/styleRecord.ts';

const heading = 'Please use these reply preferences for this thread.\n\n';
const style = Object.freeze({
  version: 1, kind: 'review-comment', contextId: 'review-comment_askerdo-style-example', label: 'AskerDo Reply style',
  sectionId: 'askerdo:reply-style:v1', sectionTitle: 'AskerDo Guide', filePath: 'AskerDo',
  rangeLabel: 'Reply style', startIndex: 0, endIndex: 0, diff: '', text: heading + buildStyleNote(),
});
const reference = ({ contextId, kind, label }) => ({ contextId, kind, label, image: false });
const ref = reference(style);
const file = Object.freeze({ version: 1, kind: 'file', contextId: 'file_a', label: 'notes.txt', attachmentId: 'a' });
const comment = Object.freeze({ ...style, contextId: 'review-comment_other', sectionId: 'diff:review', text: 'Check this' });
const extension = Object.freeze({ version: 1, contextId: 'custom_a', kind: 'other', label: 'Other', payload: { mode: 1 } });

test('a queued reply style accepts the exact guide shape and T3-reminted IDs within the review limits', () => {
  assert.equal(askerdoStyleSectionId, style.sectionId);
  assert.ok(isAskerDoStyleRecord(style));
  for (const contextId of ['review-comment_39fe6fd4-8283-4bf7-ba28-a4e90486eb8a', 'review-comment_' + 'a'.repeat(113)]) {
    const reminted = { ...style, contextId, text: heading + buildStyleNote({ forecast: false, dlg: 'ban' }) };
    assert.ok(isAskerDoStyleRecord(reminted));
    assert.deepEqual(queuedStyles([reminted], () => [reference(reminted)]), [reminted]);
  }
  assert.ok(isAskerDoStyleText(style.text.padEnd(16_000, 'x')));
  for (const text of [null, '', heading, heading + '  ', heading.trim() + ' extra', 'prefix' + style.text,
    style.text.padEnd(16_001, 'x'), style.text + '\u0000', style.text + '\u007f'])
    assert.equal(isAskerDoStyleText(text), false);
});

test('malformed markers and other comments stay outside the style handling path', () => {
  const invalid = [
    { version: 2 }, { kind: 'file' }, { contextId: 'mention_a' }, { contextId: 'review-comment_' },
    { contextId: 'review-comment_unsafe/id' }, { contextId: 'review-comment_' + 'a'.repeat(114) },
    { label: 'Unexpected' }, { sectionId: 'askerdo:reply-style:v2' }, { sectionTitle: 'Guide' },
    { filePath: 'other/AskerDo' }, { startIndex: 1 }, { endIndex: 3 }, { rangeLabel: 'Style' },
    { diff: 'extra content' }, { text: 'ordinary review' }, { pullRequest: {} }, { fenceLanguage: 'md' },
  ].map(changes => ({ ...style, ...changes }));
  const { diff, ...incomplete } = style;
  for (const value of [null, [], Object.create(style), incomplete, ...invalid]) assert.ok(!isAskerDoStyleRecord(value));
  const records = Object.freeze([file, comment, extension, ...invalid]);
  assert.deepEqual(queuedStyles(records, () => assert.fail('Unrelated drafts should skip the extra parse')), []);
});

test('a queued message gives its draft the style its text still points at, and no other', () => {
  const original = Object.freeze([file, style, comment, extension]);
  for (const references of [[ref], [reference(file), ref, ref, reference(extension)]]) assert.deepEqual(queuedStyles(original, () => references), [style]);
  // A removed chip, a conflicting one or an id another record shares.
  for (const references of [[], [reference(file)], [{ ...ref, contextId: 'other' }], [{ ...ref, image: true }],
    [{ ...ref, kind: 'terminal' }], [{ ...ref, label: 'Another label' }], [ref, { ...ref, kind: 'other' }]]) assert.deepEqual(queuedStyles(original, () => references), []);
  for (const collision of [comment, file, extension, style]) assert.deepEqual(queuedStyles([style, { ...collision, contextId: style.contextId }], () => [ref]), []);
  const other = { ...style, contextId: 'review-comment_another' };
  assert.deepEqual(queuedStyles([style, other], () => [reference(other)]), [other]);
});

test('a queued message with a style moves to the stash only when its draft holds all of it', () => {
  const mention = { ...extension, contextId: 'thread_a', kind: 'thread' }, reply = { ...extension, contextId: 'response_a', kind: 'response' };
  assert.equal(stashable([style, file, mention, reply], () => [ref, reference(reply)]), true);
  // T3 answers for a message without a style. A reply the text left behind and any other comment stay out of a draft.
  assert.equal(stashable([mention], () => []), false);
  assert.equal(stashable([style, reply], () => [ref]), false);
  assert.equal(stashable([style, comment], () => [ref]), false);
});
