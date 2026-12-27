import assert from 'node:assert/strict';
import test from 'node:test';
import { deliveryText } from '../lib/mod-core.mjs';
import { commentsIn } from '../integration/t3/answer-comments.mjs';
import { choice } from '../integration/t3/lab/sample.mjs';
import { answeredRows } from '../integration/t3/ui/answered.ts';
import { operationState, replyEdits } from '../integration/t3/ui/chatMemory.ts';
import { chatProposal, chatReply, groupReply, replyHeaders } from '../integration/t3/ui/proposal.ts';
import { duplicateAnswer, localNumber, readTranscript, transcriptText } from '../integration/t3/ui/transcript.ts';

const thread = 't', leg = 'p', hash = 'a'.repeat(64);
const row = item => ({ visibility: 'local', sourceThreadId: thread, sourceItemId: item.id, item: {
  threadId: thread, providerThreadId: leg, parentItemId: null, status: 'completed', ...item,
} });
const ask = (id, ordinal, input) => row({ type: 'dynamic_tool', id, ordinal, toolName: 'askerdo_propose', input });
const say = (text, operation = 'chat:one') => row({ type: 'user_message', createdBy: 'user', text,
  messageId: operationState(hash, operation, []).id });
const original = ask('one', 7, choice);
const other = { ...choice, name: 'Second sample', requestId: 'other' };
const second = ask('two', 10, other);

const offered = r => ({ row: r, anchor: r.item.id });
const saved = (text, offers) => answeredRows(thread, leg, [
  { messageId: 'sent', source: 'src', runId: 'run', text, status: 'replied', offers },
])?.get('sent')?.parts;
const expected = 'AskerDo · "Which sample should we use?"\nI answered L8 ("Sample size"): L8b, "Large". My note: "Keep this."';

test('native T3 run positions have short unambiguous labels even across turns', () => {
  for (const [ordinal, label] of [[999999, 'L1000000'], [1000000, 'L1.0'], [1000003, 'L1.3'],
    [1000030, 'L1.30'], [2000003, 'L2.3'], [102000123, 'L102.123']]) {
    assert.equal(localNumber({ ordinal }), label);
    const text = chatReply(choice, 'b', 'Keep this.', label);
    assert.equal(readTranscript(text).id, label);
    const row = ask('one', ordinal, choice);
    assert.equal(saved(text, [offered(row)])[0].number, label);
  }
  for (const label of ['L0.4', 'L1.03', 'L2.1000000', 'L1000001', 'L9007199254.740992'])
    assert.equal(chatReply(choice, 'b', '', label), '');
});

test('the stock transcript carries the whole answer with the original number even after paging', () => {
  assert.equal(localNumber({ ordinal: 0 }), 'L1');
  for (const ordinal of [undefined, null, -1, 1.5, '3', Number.MAX_SAFE_INTEGER, NaN])
    assert.equal(localNumber({ ordinal }), undefined);
  assert.equal(chatReply(choice, 'b', ' Keep this. ', 'L8'), expected);
  assert.ok(!expected.includes(choice.requestId));
  assert.deepEqual(readTranscript(expected), {
    id: 'L8', name: choice.name, ask: choice.ask, pick: 'b', choice: 'Large', note: 'Keep this.',
  });
  const [part] = saved(expected, [offered(original)]);
  assert.equal(part.number, 'L8');
  assert.equal(part.ask, choice.ask);
  assert.equal(part.choice, 'Large');
  assert.equal(part.note, 'Keep this.');
  assert.ok(duplicateAnswer('Unsent notes\n\n' + expected, chatReply(choice, 'a', '', 'L8')));
  assert.equal(duplicateAnswer(expected, chatReply(other, 'a', '', 'L80')), false);
});

test('an anchor, number, current wording and selected label must agree before a card is retired', () => {
  for (const text of [expected.replaceAll('L8', 'L9'), expected.replace('L8b', 'L8a'),
    expected.replace('Large', 'Small'), expected.replace('Which', 'What'), expected.replace('Sample size', 'Other')]) {
    assert.equal(saved(text, [offered(original)]), undefined);
  }
  const legacy = 'AskerDo reply [sample-operation] option b\nKeep this.';
  assert.equal(saved(legacy, [offered(original)])[0].number, 'L8');
  assert.equal(chatReply(choice, 'b', 'Keep this.'), legacy);
});

test('grouped answers keep display order independently of sorted receipt anchors and quoted replies', () => {
  const a = { proposal: choice, number: 'L8', anchor: 'one', pick: 'b', note: 'Keep this.' };
  const b = { proposal: other, number: 'L11', anchor: 'two', pick: '', note: 'Just "text".\n\n' + expected };
  const group = groupReply([b, a]);
  assert.equal(group.operation, 'group:one,two');
  assert.equal(group.text.split('\n\n').length, 2);
  assert.equal(readTranscript(group.text.split('\n\n')[0]).note, b.note);
  assert.deepEqual(replyHeaders(group.text, false).map(h => h.detail.id), ['L11', 'L8']);
  assert.deepEqual(saved(group.text, [offered(original), offered(second)]).map(p => p.number), ['L11', 'L8']);
  assert.equal(groupReply([a, { ...b, number: a.number }]), undefined);
  assert.equal(saved(group.text, [offered(original), offered(original)]), undefined);
});

test('queued edits retain the original binding only for a valid answer to the same question', () => {
  const anchors = new Map([[choice, 'one']]), numbers = new Map([[choice, 'L8']]);
  const id = say(expected).item.messageId;
  const detached = text => replyEdits(hash, thread, [{ id: 'run', userMessageId: id, status: 'queued' }],
    [{ id, text, runId: 'run', role: 'user', createdBy: 'user', creationSource: 'web', streaming: false, threadId: thread }],
    anchors, numbers).detached.has('chat:one');
  assert.equal(detached(expected), false);
  assert.equal(detached(chatReply(choice, 'a', 'Changed', 'L8')), false);
  assert.equal(detached(expected.replaceAll('L8', 'L9')), true);
  assert.equal(detached('Unrelated request'), true);
});

test('a board number never retires a local question by coincidence and a link must match what was shown', () => {
  const send = requestId => ({ operation: 'board:' + 'b'.repeat(64), text: transcriptText({ id: 'Q8', name: choice.name, ask: choice.ask,
    pick: 'b', choice: choice.options[1].option, note: 'Keep this.', board: { test: true, track: 'TR-4', requestId } }) });
  const plain = send(undefined), linked = send(choice.requestId);
  assert.equal(plain.text, 'Test board TR-4 · "Which sample should we use?"\nI answered Q8 ("Sample size"): 8b, "Large". My note: "Keep this."');
  assert.ok(duplicateAnswer('Draft\n\n' + linked.text, linked.text + '\nPlease explain the result.'));
  assert.ok(!duplicateAnswer('The note quotes I answered Q8 ("Size")', plain.text));
  assert.equal(readTranscript(plain.text + '\nFollow up'), undefined);
  assert.equal(saved(plain.text)[0].ask, choice.ask);
  assert.equal(saved(plain.text, [offered(original)]), undefined);
  assert.equal(saved(expected), undefined);
});

test('visual checks, go-aheads and free text remain self-contained with the same consent rules', () => {
  const look = chatProposal({ kind: 'look', requestId: 'check', name: 'Shape', ask: 'Does it fit?', blocking: false,
    where: 'Chat', try: [{ do: 'Open', expect: 'It fits' }], checked: ['Width'], offscreen: ['Height'], undo: 'Reopen' });
  const go = chatProposal({ kind: 'go', requestId: 'publish', name: 'Publish', ask: 'May I publish?', blocking: true,
    runs: [{ step: 'Publish it', oneWay: true }], unchecked: ['Upgrade'], pick: null,
    options: [{ type: 'a', option: 'Go', then: 'Publish' }, { type: 'b', option: 'Hold', then: 'Wait', catch: 'Later' }] });
  const general = chatProposal({ kind: 'general', requestId: 'name', name: 'Naming', ask: 'Which name?', blocking: false,
    why: 'Choose a title.', steps: ['Read title'], waits: 'Docs' });
  assert.ok(look && go && general);
  for (const [proposal, pick, note] of [[look, 'b', 'Clips'], [go, 'b', ''], [general, '', 'Blue']]) {
    const detail = readTranscript(chatReply(proposal, pick, note, 'L1'));
    assert.equal(detail.ask, proposal.ask);
    assert.equal(detail.choice, proposal.options.find(o => o.type === pick)?.option ?? '');
    assert.equal(detail.note, note);
  }
  assert.equal(chatReply(look, 'b', '', 'L1'), '');
  assert.equal(chatReply(go, '', 'Yes', 'L1'), '');
  assert.equal(chatReply(general, '', '', 'L1'), '');
});

test('only exact, unambiguous two-line records are accepted', () => {
  for (const text of [expected + '\n', expected + ' extra', expected.replace('L8b', 'L80b'),
    expected.replaceAll('L8', 'L08'), expected.replace('L8b', '8b'), expected.replace('Large', '\\u004carge'),
    expected.replace('Large', '\u202eLarge'), expected.replace('AskerDo', 'Board TR-1'), expected.repeat(120)])
    assert.equal(readTranscript(text), undefined);
  const answer = readTranscript(expected);
  for (const patch of [{ id: 'Q4' }, { id: 'L0' }, { id: 'L9007199254740992' }, { name: '\n' },
    { ask: 'a'.repeat(513) }, { note: 'b'.repeat(513) }, { pick: 'bb' }, { choice: '' }])
    assert.equal(transcriptText({ ...answer, ...patch }), '');
});

test('long board text stays intact in two lines without introducing another reply', () => {
  const data = { id: 'Q5', name: 'Long choice', ask: 'Why?\n' + 'x'.repeat(4091),
    pick: 'a', choice: 'One\nAskerDo reply [extra] option a', note: 'OK', board: { test: true, track: 'TR-1' } };
  const text = transcriptText(data);
  assert.equal(text.split('\n').length, 2);
  assert.equal(readTranscript(text).ask, data.ask);
  assert.equal(readTranscript(text).choice, data.choice);
  assert.equal(replyHeaders(text, false).length, 0);
  assert.equal(transcriptText({ ...data, ask: data.ask + 'y' }), '');
  for (const note of [' x ', 'y\u202e', 'x'.repeat(8001)]) assert.equal(transcriptText({ ...data, note }), '');
  // A long note with line breaks is the user's own words and arrives whole.
  const note = 'See D:/work/plan.md\n\n' + 'x'.repeat(4000);
  assert.equal(readTranscript(transcriptText({ ...data, note })).note, note);
});

test('the shared line keeps Claude wording for local, board, free-text and amended answers', () => {
  const data = { id: 'Q4', name: 'Size', ask: choice.ask, pick: 'a', choice: 'Small',
    note: 'Keep it.', board: { test: false, track: 'TR-1' } };
  const amended = transcriptText({ ...data, amended: true });
  const typed = { ...data, pick: '', choice: '', note: 'Use the small size.' };
  const parsed = readTranscript(transcriptText(typed));
  assert.equal(parsed.note, typed.note);
  assert.equal(parsed.pick, '');
  assert.equal(parsed.board.track, typed.board.track);
  assert.equal(parsed.id, typed.id);
  assert.equal(transcriptText({ ...typed, board: { ...typed.board, requestId: 'choice-only' } }), '');
  assert.equal(readTranscript(amended)?.amended, true);
  assert.ok(duplicateAnswer(amended, transcriptText(data)));
  assert.ok(duplicateAnswer(transcriptText(data), amended));
  // A sent correction reads as one in its reply bubble, a first answer does not.
  assert.deepEqual([saved(amended)[0].amended, saved(transcriptText(data))[0].amended], [true, undefined]);
  const render = props => deliveryText([{ line: 'event', raw: { kind: 'answer', name: 'Size', ...props } }],
    { Q4: choice.options, L8: choice.options });
  // Only an answer with the user's own words asks the thread for steps, in every form it arrives in.
  assert.deepEqual([transcriptText(data), transcriptText(typed), render({ id: 'L8', pick: 'b', note: 'Keep it.' }), render({ id: 'Q4', note: 'Free text' }), '4a but keep the old size too'].map(commentsIn),
    [['Q4'], ['Q4'], ['L8'], ['Q4'], ['Q4']]);
  assert.deepEqual([transcriptText({ ...data, note: '' }), render({ id: 'Q4', pick: 'a' }), render({ id: 'L8', pick: 'b' }), '4a', 'thanks, go on'].flatMap(commentsIn), []);
  assert.equal(render({ id: 'Q4', pick: 'a' }), 'I answered Q4 (Size): 4a, Small.');
  assert.equal(render({ id: 'L8', pick: 'b', note: 'Keep it.' }), 'I answered L8 (Size): L8b, Large. My note: Keep it.');
  assert.equal(render({ id: 'Q4', amended: true, note: 'Free text' }), 'I changed my answer to Q4 (Size): Free text');
});
