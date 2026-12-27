// One fixed, reviewed Guide attachment for the stock adapter experiment.
// No board, credential, free-form instruction, task, file content or diff.
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { buildStyleNote } from '../contract.mjs';

export const guideSentence = 'What changed in the band, and how can I check it?';
export const guideRequest = 'Please use these reply preferences for this thread.\n\n' + buildStyleNote();
const label = 'AskerDo Reply style';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function packet(commandId, messageId, contextId) {
  const record = {
    version: 1, contextId, kind: 'review-comment', label, sectionId: 'askerdo:reply-style:v1',
    sectionTitle: 'AskerDo Guide', filePath: 'AskerDo', startIndex: 0, endIndex: 0,
    rangeLabel: 'Reply style', text: guideRequest, diff: '',
  };
  return { commandId, messageId,
    text: guideSentence + '\n\n[' + label + '](t3-context://v1/review-comment/' + contextId + ')',
    context: { version: 1, records: [record] } };
}

export function guideInput() {
  return packet(randomUUID(), randomUUID(), 'review-comment_' + randomUUID());
}

// Compare independently with the actual CLI input. T3 renders metadata and
// adds two spaces to each line, even blank lines. No other edits are expected.
export function guideRendering(input) {
  const id = input?.context?.records?.[0]?.contextId;
  if (typeof id !== 'string' || !id.startsWith('review-comment_') || !uuid.test(id.slice('review-comment_'.length)) ||
      typeof input.commandId !== 'string' || !uuid.test(input.commandId) ||
      typeof input.messageId !== 'string' || !uuid.test(input.messageId) ||
      !isDeepStrictEqual(input, packet(input.commandId, input.messageId, id)) ||
      guideRequest.length > 16_000 || guideRequest !== guideRequest.trim() || /<\/?(?:context|t3_context)\b/i.test(guideRequest))
    throw new Error('Expected the exact Guide request with no extra context');
  return [
    guideSentence, '', '[Review comment: ' + label + '; ref=' + id + ']', '',
    '<t3_context version="1">', '<context kind="review-comment" id="' + id + '">',
    'file: AskerDo', 'range: Reply style (0-0)', 'section: AskerDo Guide', 'comment:',
    ...guideRequest.split('\n').map(line => '  ' + line),
    '</context>', '</t3_context>',
  ].join('\n');
}
