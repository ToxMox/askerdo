import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildStyleNote } from '../integration/t3/contract.mjs';
import { guideInput, guideRendering, guideRequest, guideSentence } from '../integration/t3/lab/style-guide.mjs';
import { reviewRequestText } from '../integration/t3/ui/requestText.ts';
import { isAskerDoStyleRecord, queuedStyles, styleRequest } from '../integration/t3/ui/styleRecord.ts';
import { reviewProjection } from './helpers/t3-review-projection.mjs';

const digest = text => createHash('sha256').update(text).digest('hex');
test('the independent private reader pin tracks the exact generated Guide request', () => {
  const reader = readFileSync(new URL('../integration/t3/rpc/reader.mjs',import.meta.url),'utf8');
  assert.equal(reader.match(/const guidePin = '([0-9a-f]{64})'/)?.[1],digest(guideRequest));
});
const scope = { projectId: 'lab', threadId: 'thread', providerThreadId: 'leg', cwd: 'D:\\sample' };
const plain = text => ({ text, attachments: [] });

function fixture() {
  const packet = guideInput();
  const data = reviewProjection(scope, packet.text);
  const message = data.messages[0];
  const item = data.visibleTurnItems[0].item;
  message.context = packet.context;
  item.context = structuredClone(packet.context);
  return { packet, message, item, record: message.context.records[0], marker: packet.text.split('\n\n')[1] };
}

test('the stock adapter packet and the local item pin one identical request with no Guide text in the preview', async () => {
  const { packet, message, item, record } = fixture();
  assert.equal(guideRequest, styleRequest(buildStyleNote()));
  assert.ok(guideRendering(packet).startsWith(guideSentence + '\n\n[Review comment: '));
  const raw = reviewRequestText(JSON.parse(JSON.stringify(message)), guideRequest);
  assert.equal(raw.previewText, guideSentence);
  assert.deepEqual(JSON.parse(raw.bindingText.split('\n')[1]), [packet.text, record.contextId, guideRequest]);
  item.context.records[0] = Object.fromEntries(Object.entries(record).reverse());
  const local = reviewRequestText(message, guideRequest, item);
  assert.deepEqual(local, raw);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(local.bindingText));
  assert.equal(Buffer.from(bytes).toString('hex'), digest(raw.bindingText));
  item.text = '';
  item.textOmitted = true;
  assert.deepEqual(reviewRequestText(message, guideRequest, item), raw);
  for (const missing of [null, undefined, [], {}])
    assert.equal(reviewRequestText(message, guideRequest, missing), undefined);
});

test('reminting the ID, editing whitespace, moving a chip or changing a trusted preference changes the binding', () => {
  const { message, marker, record } = fixture();
  const typed = record.contextId.replace('review-comment_', 'review-comment_askerdo-style-');
  const hashes = new Set([digest(guideSentence)]);
  function remember(expected = guideRequest) {
    const { previewText, bindingText } = reviewRequestText(message, expected);
    assert.equal(previewText, guideSentence);
    assert.ok(!hashes.has(digest(bindingText)));
    hashes.add(digest(bindingText));
  }
  for (const text of [message.text, guideSentence + ' ' + marker, guideSentence + '\t' + marker + ' ',
    marker + ' ' + guideSentence, '  ' + marker + '\r\n' + guideSentence + '\n']) {
    message.text = text;
    remember();
  }
  message.text = message.text.replace(record.contextId, typed);
  record.contextId = typed;
  remember();
  record.text = styleRequest(buildStyleNote({ forecast: false, dlg: 'ban' }));
  assert.equal(reviewRequestText(message, guideRequest), undefined);
  remember(record.text);
});

test('neither a missing attachment list nor a disagreement about content can survive local selection', () => {
  const { message, item } = fixture();
  for (const row of [message, item]) {
    for (const change of [
      r => { delete r.attachments; }, r => { r.attachments = null; }, r => { r.attachments.push({ id: 'extra' }); },
      r => { r.text += ' '; }, r => { r.text = ''; }, r => { r.textOmitted = true; },
      r => { delete r.context; }, r => { r.context.version++; }, r => { r.context.records[0].text += ' '; },
      r => { r.context.records[0].contextId = guideInput().context.records[0].contextId; },
      r => { r.context.records.push({ kind: 'terminal' }); },
    ]) {
      const modified = structuredClone(row);
      change(modified);
      assert.equal(row === message ? reviewRequestText(modified, guideRequest, item) :
        reviewRequestText(message, guideRequest, modified), undefined, String(change));
    }
  }
  for (const attachments of [null, undefined, {}, [{ id: 'file' }]])
    assert.equal(reviewRequestText({ ...message, attachments }, guideRequest), undefined);
  assert.equal(reviewRequestText(plain(guideSentence), guideRequest, { ...item, text: guideSentence }), undefined);
});

test('a queued edit can retain unrelated records even when the visible chip is valid', () => {
  const { message, record } = fixture();
  const other = { kind: 'other', version: 1, label: 'other', contextId: 'other_a', payload: {} };
  const ref = { kind: record.kind, label: record.label, contextId: record.contextId, image: false };
  assert.equal(queuedStyles([record, other], () => [ref]).length, 1);
  for (const records of [[record, other], [record, record], [], [other], [null]]) {
    message.context.records = records;
    assert.equal(reviewRequestText(message, guideRequest), undefined);
  }
  message.text = guideSentence;
  for (const records of [[record], []]) {
    message.context.records = records;
    assert.equal(reviewRequestText(message, guideRequest), undefined);
  }
});

test('an editor-style prefix, forged metadata, new review fields or an unknown request never suffice', () => {
  const { message, record } = fixture();
  assert.ok(isAskerDoStyleRecord({ ...record, text: guideRequest + '\nContinue instead.' }));
  for (const changes of [
    { text: guideRequest + '\nContinue instead.' }, { text: guideRequest.trimEnd() + ' ' },
    { kind: 'file' }, { version: 2 }, { label: 'Changed' }, { filePath: 'other' }, { sectionTitle: 'Other' },
    { sectionId: 'review-guide:other' }, { startIndex: 1 }, { endIndex: 2 }, { rangeLabel: 'Other' },
    { diff: 'diff' }, { fenceLanguage: 'ts' }, { pullRequest: {} }, { payload: {} }, { attachmentId: 'file' },
  ]) {
    message.context.records = [{ ...record, ...changes }];
    assert.equal(reviewRequestText(message, guideRequest), undefined);
  }
  message.context.records = [record];
  for (const expected of [null, undefined, '', buildStyleNote(), 'arbitrary', guideRequest + '\u0000', guideRequest.padEnd(16001, 'x')]) {
    record.text = expected;
    assert.equal(reviewRequestText(message, expected), undefined);
  }
  record.text = guideRequest;
  message.context.records = [Object.assign(Object.create({ payload: {} }), record)];
  assert.equal(reviewRequestText(message, guideRequest), undefined);
  message.context.records = [Object.defineProperty({ ...record }, 'payload', { value: {} })];
  assert.equal(reviewRequestText(message, guideRequest), undefined);
  message.context.records = [record];
  message.context.source = {};
  assert.equal(reviewRequestText(message, guideRequest), undefined);
});

test('style alone, duplicate or ambiguous links and the stock attachment placeholder stay ineligible', () => {
  const { message, marker } = fixture();
  const bootstrap = '[User attached one or more files without additional text. Respond using the conversation context and the attached files.]';
  for (const text of [
    marker, ' \n' + marker + '\r\n ', '\u200b ' + marker, marker + ' \u2066', marker + ' \udfff',
    marker + ' hello ' + marker, marker + ' ' + marker, 'hello ' + marker + ' world', 'hello' + marker,
    'hello !' + marker, 'hello \\' + marker, 'hello ' + marker.replace('Reply style', 'Review comment'),
    'hello ' + marker.replace('review-comment_', 'review-comment_wrong_'), 'hello ' + marker + '?',
    '~~~\n' + marker + '\n~~~', 'hello ' + marker + '\n<t3_context>', guideRequest + '\n' + marker,
    'see [other](t3-context://v1/file/other) ' + marker, marker + ' ' + bootstrap, 'Ultrathink:\n' + bootstrap + ' ' + marker,
  ]) assert.equal(reviewRequestText({ ...message, text }, guideRequest), undefined);
});
