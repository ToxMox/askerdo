import assert from 'node:assert/strict';
import test from 'node:test';
import { hasQueuedReply, replyActivity, replyTrail } from '../integration/t3/ui/replyTrail.ts';
import { operationState } from '../integration/t3/ui/chatMemory.ts';
import { answeredRows } from '../integration/t3/ui/answered.ts';
import { groupReply } from '../integration/t3/ui/proposal.ts';
import { transcriptText } from '../integration/t3/ui/transcript.ts';

// How a reply tells a choice: the ask, why, then the table.
const tellingMarkdown = ({ ask, because, options, pick, blocking }) => '**' + ask + '**\n\n' + (blocking ? 'Blocking. ' : 'Optional. ') + because +
  '\n\n|type|option|consequence|\n|-|-|-|\n' + options.map(o => '|' + o.type + '|' + o.option + (o.type === pick ? ' (recommended)' : '') + '|' + o.then + '|').join('\n');
import { choice } from '../integration/t3/lab/sample.mjs';

const hash = 'a'.repeat(64), thread = 'local-thread', provider = 'current-leg';
const board = 'board:' + 'b'.repeat(64);
const header = 'AskerDo board reply [TR-21 / Q4] option a';
const chat = 'AskerDo reply [private_request] option b\nprivate note';
const grouped = chat + '\n\nAskerDo reply [hidden] option c\n\nAskerDo reply [private_third] option a';
const trace = { ordinal: 1, kind: 'chat', count: 1, status: 'completed' };

function fixture(ordinal = 1, operation = 'chat:private%3Aitem' + ordinal, text = chat,
  userMessageId = operationState(hash, operation, []).id) {
  const run = { id: 'run-' + ordinal, threadId: thread, providerThreadId: provider, ordinal,
    userMessageId, rootNodeId: 'root-' + ordinal, status: 'completed' };
  const user = { id: userMessageId, runId: run.id, threadId: thread, nodeId: run.rootNodeId, text,
    role: 'user', createdBy: 'user', creationSource: 'web', streaming: false, accountId: 'private-account' };
  const assistant = { id: 'answer-' + ordinal, runId: run.id, threadId: thread, nodeId: 'node-' + ordinal,
    text: 'private answer', role: 'assistant', createdBy: 'agent', creationSource: 'provider', streaming: false };
  function source(message, fields) {
    const sourceItemId = 'source-' + message.id;
    return { visibility: 'local', sourceThreadId: thread, sourceItemId, item: {
      id: sourceItemId, messageId: message.id, threadId: thread, runId: run.id, providerThreadId: provider,
      nodeId: message.nodeId, status: 'completed', parentItemId: null, text: message.text, ...fields,
    } };
  }
  const input = source(user, { type: 'user_message', createdBy: 'user', creationSource: 'web', inputIntent: 'turn_start' });
  const output = source(assistant, { type: 'assistant_message', streaming: false, phase: 'final_answer' });
  return { run, user, assistant, input, output };
}

function project({ run, user, input, assistant, output }) {
  return replyTrail(hash, thread, provider, [run], [user, assistant], [input, output]);
}

test('only the eight newest valid native ordinals survive, without mutations or private fields', () => {
  const data = [9, 3, 1, 6, 11, 7, 8, 2, 4, 10, 5].map(n => fixture(n));
  data.push(fixture(12, board, header + '\n"private question" · "private choice" · Note "private note"'),
    fixture(13, 'group:first,second,third', grouped),
    fixture(14, 'chat:bad anchor'), fixture(15, 'group:second,first'));
  const args = [hash, thread, provider, data.map(f => f.run), data.map(f => f.user), data.map(f => f.input)];
  const before = structuredClone(args);
  const expected = [
    { ...trace, ordinal: 13, kind: 'group', count: 3 },
    { ...trace, ordinal: 12, kind: 'board', label: 'TR-21 / Q4 · a' },
    ...[11, 10, 9, 8, 7, 6].map(ordinal => ({ ...trace, ordinal })),
  ];
  assert.deepEqual(replyTrail(...args), expected);
  assert.deepEqual(args, before);
  args[3].reverse();
  args[5].reverse();
  assert.deepEqual(replyTrail(...args), expected);
  args[3].push(data.find(f => f.run.ordinal === 13).run);
  assert.deepEqual(replyTrail(...args).map(t => t.ordinal), [12, 11, 10, 9, 8, 7, 6, 5]);
});

test('only anchored board headers supply display coordinates, even after an edit', () => {
  const expected = { ...trace, kind: 'board', status: 'replied' };
  for (const text of [header, header.replace('board', 'test board') + '\r\nprivate',
    'AskerDo reply [private_request] option a\nTR-21 / Q4 · "private"',
    'AskerDo reply [private_request] option a\r\nTest board only. TR-21 / Q4 · "private"']) {
    assert.deepEqual(project(fixture(1, board, text)), [{ ...expected, label: 'TR-21 / Q4 · a' }]);
  }
  for (const text of ['edited', 'private\n' + header, header + ' private', header.replace('Q4', 'Q04'),
    header.replace('21', '1234567890123456'), header.replace('option a', 'option x'), chat + '\n' + header]) {
    assert.deepEqual(project(fixture(1, board, text)), [expected]);
  }
  assert.deepEqual(project(fixture(1, 'chat:private', header)), [{ ...trace, status: 'replied' }]);
});

test('only a loaded current user item gets a private navigation action', async () => {
  const f = fixture();
  const calls = [];
  const jump = async (...args) => { calls.push(args); return true; };
  const current = () => replyTrail(hash, thread, provider, [f.run],
    [f.user, f.assistant], [f.input, f.output], jump)[0];
  const button = {};
  const entry = current();
  assert.deepEqual(calls, []);
  assert.doesNotMatch(JSON.stringify(entry), /askerdo:|private|run-|source-|root-/);
  assert.equal(await entry.show(button), true);
  assert.deepEqual(calls, [[f.user.id, f.run.id, button]]);
  for (const status of ['queued', 'cancelled', 'rolled_back']) {
    f.run.status = status;
    assert.equal(current().show, undefined);
    assert.equal(replyTrail(hash, thread, provider, [f.run], [f.user], [], jump)[0].show, undefined);
  }
  f.run.status = 'completed';
  f.input.item.providerThreadId = 'wrong';
  assert.equal(current(), undefined);
  assert.equal(calls.length, 1);
});

test('native statuses outrank assistant rows and hidden queue history still needs its own user message', () => {
  for (const [native, status] of Object.entries({ queued: 'queued', preparing: 'queued', starting: 'running',
    running: 'running', waiting: 'running', cancelled: 'cancelled', rolled_back: 'rolled_back',
    failed: 'failed', interrupted: 'interrupted' })) {
    const f = fixture();
    f.run.status = native;
    assert.deepEqual(project(f), [{ ...trace, status }]);
    f.input.visibility = 'inherited';
    assert.deepEqual(project(f), []);
    const hidden = ['queued', 'cancelled', 'rolled_back'].includes(status);
    assert.deepEqual(replyTrail(hash, thread, provider, [f.run], [f.user], []), hidden ? [{ ...trace, status }] : []);
    assert.deepEqual(replyTrail(hash, thread, provider, [f.run], [], []), []);
  }
});

test('a retried operation and its cancelled attempt keep separate native outcomes', () => {
  const operation = 'chat:anchor';
  const first = fixture(1, operation);
  first.run.status = 'cancelled';
  const retry = fixture(2, operation, chat, operationState(hash, operation, [first.run]).id);
  const args = [hash, thread, provider, [first.run, retry.run], [first.user, retry.user, retry.assistant],
    [retry.input, retry.output]];
  const before = structuredClone(args);
  assert.deepEqual(replyTrail(...args), [{ ...trace, ordinal: 2, status: 'replied' }, { ...trace, status: 'cancelled' }]);
  assert.deepEqual(args, before);
});

test('an answer sent into a running turn is listed beside the message that started the turn', () => {
  const typed = fixture(1, 'chat:first'), late = fixture(2, 'chat:second');
  typed.run.status = 'running';
  Object.assign(late.user, { runId: typed.run.id, nodeId: 'step' });
  Object.assign(late.input.item, { runId: typed.run.id, nodeId: 'step', inputIntent: 'steer', status: 'pending' });
  const read = () => replyTrail(hash, thread, provider, [typed.run], [typed.user, late.user], [typed.input, late.input]).map(row => row.status);
  assert.deepEqual(read(), ['joining', 'running']);
  late.input.item.status = 'completed';
  assert.deepEqual(read(), ['running', 'running']);
  // Claude replies once per message it read, all in the one turn.
  typed.run.status = 'completed';
  const second = structuredClone(typed.output), reply = { ...typed.assistant, id: 'answer-again' };
  Object.assign(second, { sourceItemId: 'source-again' });
  Object.assign(second.item, { id: 'source-again', messageId: reply.id });
  assert.deepEqual(replyTrail(hash, thread, provider, [typed.run], [typed.user, late.user, typed.assistant, reply],
    [typed.input, late.input, typed.output, second]).map(row => row.status), ['replied', 'replied']);
});

test('typed copies, malformed receipts, missing scope and ambiguous owners cannot produce traces', () => {
  const { run, user, input } = fixture();
  for (const value of ['typed', run.userMessageId + '0', run.userMessageId.replace(hash, 'b'.repeat(64)),
    operationState(hash, 'group:a,a', []).id, operationState(hash, 'board:short', []).id]) {
    assert.deepEqual(project(fixture(1, board, header, value)), []);
  }
  for (const scope of [['', thread, provider], [hash, 'other', provider], [hash, thread, 'other']])
    assert.deepEqual(replyTrail(...scope, [run], [user], [input]), []);
  for (const duplicate of [run, { id: run.id }, { rootNodeId: run.rootNodeId },
    { userMessageId: user.id }, { threadId: thread, ordinal: run.ordinal }])
    assert.deepEqual(replyTrail(hash, thread, provider, [run, duplicate], [user], [input]), []);
  for (const duplicate of [user, { id: user.id }, { ...user, id: 'different' }])
    assert.deepEqual(replyTrail(hash, thread, provider, [run], [user, duplicate], [input]), []);
  for (const duplicate of [input, { sourceItemId: input.sourceItemId }, { item: { id: input.item.id } },
    { item: { messageId: user.id } }, { item: { type: 'user_message', runId: run.id } }])
    assert.deepEqual(replyTrail(hash, thread, provider, [run], [user], [input, duplicate]), []);
  assert.deepEqual(replyTrail(hash, thread, provider, [null, [], {}, run], [user, null], [input, 0]), [trace]);
});

test('only an exact local web user turn on the current root and leg is eligible', () => {
  const foreign = { senderThreadId: 'other', scheduledTaskId: 'task', linkedSender: {}, idleCompaction: {},
    delegatedCompletion: {}, workflowScript: true, notification: {}, delegatedTaskId: 'child' };
  for (const [part, changes] of Object.entries({
    run: { threadId: 'other', providerThreadId: 'old', rootNodeId: null, parentNodeId: 'parent',
      status: 'replied', delegatedTaskId: 'task' },
    user: { ...foreign, threadId: 'other', providerThreadId: 'old', nodeId: 'child', runId: 'other', role: 'assistant',
      createdBy: 'agent', creationSource: 'server', streaming: true, textOmitted: true, text: null },
    input: { visibility: 'shared', sourceThreadId: 'other', sourceItemId: 'other' },
    item: { ...foreign, threadId: 'other', providerThreadId: 'old', runId: 'other', nodeId: 'child',
      type: 'assistant_message', messageId: 'other', createdBy: 'agent', creationSource: 'mcp',
      parentItemId: 'parent', inputIntent: 'steer', status: 'running', text: 'different', textOmitted: true },
  })) {
    for (const [key, value] of Object.entries(changes)) {
      const f = fixture();
      (part === 'item' ? f.input.item : f[part])[key] = value;
      assert.deepEqual(project(f), [], part + '.' + key);
    }
  }
  for (const bad of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '2']) assert.deepEqual(project(fixture(bad)), []);
});

test('T3 structural assistant rows keep attribution without duplicating streamed text', () => {
  const f = fixture();
  delete f.output.item.text;
  assert.deepEqual(project(f), [{ ...trace, status: 'replied' }]);
  f.output.item.textOmitted = true;
  assert.deepEqual(project(f), [{ ...trace, status: 'replied' }]);
  f.output.item.text = undefined;
  assert.deepEqual(project(f), [trace]);
  delete f.output.item.text;
  f.assistant.text = ' ';
  assert.deepEqual(project(f), [trace]);
  f.assistant.text = 'body';
  f.assistant.creationSource = 'server';
  assert.deepEqual(project(f), [trace]);
  delete f.input.item.text;
  assert.deepEqual(project(f), []);
});

test('replied needs an attributable non-streaming assistant message and completed local source', () => {
  const { run, user, input, assistant, output } = fixture();
  for (const [messages, rows] of [
    [[], []], [[assistant], []], [[], [output]], [[assistant, assistant], [output]],
    [[assistant], [output, output]], [[assistant], [output, { sourceItemId: output.sourceItemId }]],
    [[assistant], [output, { item: { ...output.item, id: 'duplicate', messageId: 'different' } }]],
  ]) assert.deepEqual(replyTrail(hash, thread, provider, [run], [user, ...messages], [input, ...rows]), [trace]);
  for (const [part, changes] of Object.entries({
    assistant: { id: 'other', nodeId: 'child', threadId: 'other', runId: 'other', role: 'system', streaming: true,
      createdBy: 'user', creationSource: 'server', delegatedCompletion: {}, senderThreadId: 'other',
      providerThreadId: 'old', text: '' },
    output: { visibility: 'shared', sourceThreadId: 'other', sourceItemId: 'other' },
    item: { type: 'reasoning', nodeId: 'child', runId: 'other', messageId: 'different', threadId: 'other',
      providerThreadId: 'other', parentItemId: 'child', status: 'failed', streaming: true, delivery: 'async',
      phase: 'commentary', text: 'different', senderThreadId: 'other' },
  })) {
    for (const [key, value] of Object.entries(changes)) {
      const f = fixture();
      (part === 'item' ? f.output.item : f[part])[key] = value;
      assert.deepEqual(project(f), [trace], part + '.' + key);
    }
  }
  for (const row of [input, output]) Object.assign(row.item, { textOmitted: true, text: '' });
  input.item.inputIntent = 'queued_turn';
  delete output.item.phase;
  assert.deepEqual(project({ run, user, input, assistant, output }), [{ ...trace, status: 'replied' }]);
});

const asking = { instance: 'first', name: 'First agent' };
const selected = { instance: 'second', name: 'Other agent' };
function follow(f, route = asking) {
  Object.assign(f.run, { providerInstanceId: route.instance, modelSelection: { instanceId: route.instance } });
  f.user.followsThreadSelection = true;
  f.input.item.inputIntent = 'queued_turn';
  return f;
}

test('only queued answers following the conversation warn before a different provider is sent a draft', () => {
  const a = follow(fixture(1));
  const group = follow(fixture(2, 'group:first,second,third', grouped));
  const last = Array.from({ length: 10 }, (_, i) => follow(fixture(i + 3)));
  a.run.status = group.run.status = 'queued';
  a.run.queueHeld = true;
  const data = [a, group, ...last];
  const view = (draft = selected) => replyActivity(hash, thread, provider, data.map(f => f.run), data.map(f => f.user),
    last.map(f => f.input), undefined, { current: asking, draft });
  const before = structuredClone(data);
  assert.deepEqual(view().warning, { from: asking.name, to: selected.name, answers: 4, held: true });
  assert.equal(view().replies.length, 8);
  assert.ok(!JSON.stringify(view()).includes('private'));
  assert.deepEqual(data, before);
  assert.equal(view(asking).warning, undefined);
  assert.deepEqual(view({ ...selected, name: 'invalid\nlabel' }).warning,
    { from: asking.name, to: 'another provider', answers: 4, held: true });
  a.user.followsThreadSelection = false;
  assert.deepEqual(view().warning, { from: asking.name, to: selected.name, answers: 3, held: false });
  group.run.status = 'preparing';
  assert.equal(view().warning, undefined);
  group.run.status = 'queued';
  group.run.providerInstanceId = 'wrong';
  assert.equal(view().warning, undefined);
});

test('waiting receipts show the current provider while a held answer can still move', () => {
  const a = follow(fixture(1));
  a.run.status = 'queued';
  const read = () => replyActivity(hash, thread, provider, [a.run], [a.user], [], undefined, { current: asking });
  assert.deepEqual(read().replies[0].waiting, { provider: asking.name, held: false });
  assert.equal(read().warning, undefined);
  a.run.queueHeld = true;
  assert.deepEqual(read().replies[0].waiting, { provider: asking.name, held: true });
  a.user.followsThreadSelection = false;
  assert.equal(read().replies[0].waiting, undefined);
});

test('a moved receipt requires the original scope, current execution and an attributed queued input', () => {
  const prior = { ...asking, hash, providerThreadId: 'previous-leg' };
  const currentHash = 'c'.repeat(64);
  function projectMoved(f, earlier = [prior]) {
    return replyActivity(currentHash, thread, provider, [f.run], [f.user, f.assistant], [f.input, f.output], undefined,
      { current: selected, earlier });
  }
  const f = follow(fixture(), selected);
  const route = { from: asking.name, to: selected.name };
  assert.deepEqual(projectMoved(f), { replies: [{ ...trace, status: 'replied', route }] });
  const movedBoard = follow(fixture(1, board, header), selected);
  assert.deepEqual(projectMoved(movedBoard), { replies: [{ ...trace, status: 'replied', route, kind: 'board' }] });
  for (const previous of [[], [prior, prior], [{ ...prior, instance: selected.instance }],
    [{ ...prior, hash: currentHash }], [{ ...prior, providerThreadId: provider }], [{ ...prior, instance: '' }]]) {
    assert.deepEqual(projectMoved(f, previous), { replies: [] });
  }
  for (const change of [
    f => { delete f.user.followsThreadSelection; },
    f => { f.run.modelSelection = { instanceId: asking.instance }; },
    f => { f.run.providerThreadId = 'previous-leg'; },
    f => { f.run.status = 'cancelled'; },
    f => { f.input.visibility = 'shared'; },
    f => { f.input.item.inputIntent = 'turn_start'; },
    f => { f.input.item.providerThreadId = 'other'; },
    f => { f.input.item = undefined; },
  ]) {
    const bad = structuredClone(f);
    change(bad);
    assert.deepEqual(projectMoved(bad), { replies: [] });
  }
  const failed = structuredClone(f);
  failed.run.status = 'failed';
  assert.deepEqual(projectMoved(failed).replies, [{ ...trace, status: 'failed', route }]);
  const missing = [{ ...prior, name: 'name\u202e' }];
  assert.deepEqual(projectMoved(f, missing).replies[0].route, { from: 'the previous provider', to: selected.name });
});

test('a queued answer follows the chat after an intervening provider change', () => {
  const original = { ...asking, hash, providerThreadId: 'previous-leg' };
  const draft = { instance: 'third', name: 'Next connection' };
  const f = follow(fixture());
  Object.assign(f.run, { status: 'queued', providerThreadId: original.providerThreadId, queueHeld: true });
  const check = (row = f, earlier = [original], current = selected, next = draft, rows = []) =>
    replyActivity('c'.repeat(64), thread, provider, [row.run], [row.user], rows,
      undefined, { current, draft: next, earlier });
  const expected = { from: selected.name, to: draft.name, held: true, answers: 1 };
  assert.deepEqual(check().warning, expected);
  assert.deepEqual(check().replies, [{ ...trace, status: 'queued', waiting: { provider: selected.name, held: true } }]);
  assert.equal(check(f, [original], selected, selected).warning, undefined);
  assert.deepEqual(check(f, [original], { ...selected, name: '' }).warning, { ...expected, from: 'the current provider' });
  assert.deepEqual(check(f, [original], selected, { ...draft, name: selected.name }).warning, { ...expected, to: selected.name });
  for (const previous of [[], [original, original], [{ ...original, hash: 'z' }], [{ ...original, instance: 'bad' }],
    [{ ...original, providerThreadId: 'other' }], [original, { ...original, hash: 'duplicate provider' }]]) {
    assert.deepEqual(check(f, previous), { replies: [] });
  }
  for (const change of [
    f => { f.run.status = 'running'; },
    f => { f.run.status = 'completed'; },
    f => { f.user.followsThreadSelection = false; },
    f => { f.run.modelSelection = { instanceId: selected.instance }; },
    f => { f.run.providerInstanceId = selected.instance; },
    f => { f.user.threadId = 'other'; },
    f => { f.user.providerThreadId = provider; },
    f => { f.run.providerThreadId = 'foreign-leg'; },
  ]) {
    const bad = structuredClone(f);
    change(bad);
    assert.deepEqual(check(bad), { replies: [] });
  }
  assert.deepEqual(check(f, [original], selected, draft, [f.input]), { replies: [] });
  f.input.item.providerThreadId = original.providerThreadId;
  assert.deepEqual(check(f, [original], selected, draft, [f.input]).warning, expected);
});

test('an edited queued message never inherits the original group count or reveals its text', () => {
  const f = follow(fixture(1, 'group:first,second,third', grouped));
  f.run.status = 'queued';
  const read = () => replyActivity(hash, thread, provider, [f.run], [f.user], [], undefined,
    { current: asking, draft: selected });
  f.user.createdAt = { epochMilliseconds: 137 };
  f.user.updatedAt = { epochMilliseconds: 137 };
  assert.equal(read().warning.answers, 3);
  const changed = { from: asking.name, to: selected.name, answers: 0, held: false, edited: 1 };
  for (const update of [new Date(138), new Date(139).toISOString(), { epochMilliseconds: 140 }]) {
    f.user.updatedAt = update;
    assert.deepEqual(read().warning, changed);
    assert.equal(read().replies[0].count, 1);
    assert.equal(read().replies[0].edited, true);
  }
  f.user.updatedAt = f.user.createdAt;
  for (const body of ['unrelated private message', chat, [chat, chat, chat].join('\n\n')]) {
    f.user.text = body;
    assert.deepEqual(read().warning, changed);
    assert.ok(!JSON.stringify(read()).includes('private'));
  }
});

test('pending totals count every loaded waiting receipt and skip forged, crossed or unfollowed runs', () => {
  const group = follow(fixture(1, 'group:first,second,third', grouped));
  const edited = follow(fixture(2, 'group:a1,a2', chat));
  const chats = Array.from({ length: 10 }, (_, i) => follow(fixture(i + 3)));
  const unfollowed = fixture(13);
  const forged = follow(fixture(14, 'chat:x', chat, 'askerdo:typed'));
  const crossed = follow(fixture(15, 'chat:y', chat, operationState('d'.repeat(64), 'chat:y', []).id));
  const data = [group, edited, ...chats, unfollowed, forged, crossed];
  for (const f of data) f.run.status = 'queued';
  group.run.queueHeld = chats[0].run.queueHeld = true;
  const read = (draft) => replyActivity(hash, thread, provider, data.map(f => f.run), data.map(f => f.user), [],
    undefined, { current: asking, draft });
  const pending = { provider: asking.name, answers: 13, edited: 1, messages: 12, held: 2 };
  assert.equal(read().replies.length, 8);
  const { next, ...totals } = read().pending;
  assert.deepEqual(totals, pending);
  assert.equal(next(), group.user.id, 'the first paused one goes first');
  assert.equal(read().warning, undefined);
  assert.deepEqual(read(selected).warning, { from: asking.name, to: selected.name, answers: 13, held: true, edited: 1 });
  assert.ok(!JSON.stringify(read()).includes('private'));
  group.run.status = 'preparing';
  assert.deepEqual({ ...read().pending, next: undefined }, { ...pending, answers: 10, messages: 11, held: 1, next: undefined });
  assert.equal(replyActivity(hash, thread, provider, [unfollowed.run], [unfollowed.user], []).pending, undefined);
  assert.equal(hasQueuedReply(data.map(f => f.run)), true);
  assert.equal(hasQueuedReply([forged.run, { ...group.run, status: 'preparing' }, null, unfollowed.run.id]), false);
});

const ask = { ...choice, requestId: 'private_request', name: 'Sample layout' };
function inlineFixture() {
  const offered = fixture(1, 'other', 'Request', 'native-user');
  const submitted = fixture(2, 'chat:private%3Aitem1');
  const tool = {
    sourceItemId: 'private%3Aitem1', sourceThreadId: thread, visibility: 'local', position: 2,
    item: { id: 'private%3Aitem1', type: 'dynamic_tool', threadId: thread, providerThreadId: provider,
      providerTurnId: 'turn-1', runId: offered.run.id, parentItemId: null, status: 'completed',
      toolName: 'mcp__askerdo__askerdo_propose', input: ask },
  };
  offered.assistant.text = 'Prefix.\n\n' + tellingMarkdown(ask) + '\n\nSuffix.';
  offered.input.position = 1;
  offered.output.position = 3;
  offered.output.item.providerTurnId = 'turn-1';
  delete offered.output.item.text;
  submitted.input.position = 4;
  submitted.user.createdAt = { epochMillis: 500 };
  submitted.user.updatedAt = { epochMillis: 500 };
  submitted.output.position = 5;
  function collect(extra = []) {
    const data = [];
    const history = replyActivity(hash, thread, provider, [offered.run, submitted.run],
      [offered.user, offered.assistant, submitted.user, submitted.assistant],
      [offered.input, tool, offered.output, submitted.input, submitted.output, ...extra],
      undefined, undefined, input => data.push(input));
    assert.doesNotMatch(JSON.stringify(history), /private|Prefix|Suffix|Sample layout/);
    return answeredRows(thread, provider, data);
  }
  return { offered, submitted, tool, collect };
}

test('a settled local answer replaces only its exact question block and never changes private history', () => {
  const f = inlineFixture();
  const before = structuredClone([f.offered, f.submitted, f.tool]);
  const map = f.collect();
  assert.equal(map.size, 2);
  const card = map.get(f.offered.assistant.id), receipt = map.get(f.submitted.user.id);
  assert.equal(card.role, 'assistant');
  assert.equal(card.source, f.offered.output.item.id);
  assert.equal(card.before, 'Prefix.\n\n');
  assert.equal(card.after, '\n\nSuffix.');
  assert.equal(card.status, 'replied');
  assert.equal(card.receipt, f.submitted.user.id);
  assert.equal(card.part.choice, ask.options[1].option);
  assert.equal(card.part.note, 'private note');
  assert.equal(receipt.role, 'user');
  assert.deepEqual(receipt.parts, [card.part]);
  assert.deepEqual([f.offered, f.submitted, f.tool], before);
  f.offered.assistant.text += ' Changed.';
  assert.equal(f.collect().get(f.offered.assistant.id).after, '\n\nSuffix. Changed.');
  f.offered.assistant.text = 'Similar words: ' + ask.ask;
  assert.equal(f.collect().size, 1);
  assert.equal(f.collect().has(f.submitted.user.id), true);
});

test('missing, rejected, ambiguous, edited, moved or withdrawn submissions preserve native messages', () => {
  for (const change of [
    f => { f.submitted.user.updatedAt = { epochMillis: 501 }; },
    f => { f.submitted.user.attachments = [{}]; },
    f => { f.submitted.input.item.freshContext = true; },
    f => { f.submitted.input.item.type = 'assistant_message'; },
    f => { f.submitted.input.sourceThreadId = 'other'; },
    f => { f.submitted.input.visibility = 'inherited'; },
    f => { f.submitted.run.status = 'rolled_back'; },
    f => { f.submitted.run.status = 'queued'; },
    f => { f.offered.run.status = 'cancelled'; },
    f => { f.offered.run.providerThreadId = 'other'; },
    f => { f.tool.visibility = 'synthetic'; },
    f => { f.tool.item.input = { ...ask, requestId: 'new' }; },
    f => { f.tool.item.toolName = 'other.askerdo_propose'; },
    f => { f.tool.item.output = { isError: true }; },
    f => { f.tool.item.toolNonExecutionKind = 'blocked'; },
    f => { f.tool.item.parentItemId = 'other'; },
    f => { f.tool.sourceItemId = 'other'; },
    f => { f.tool.position = 5; },
  ]) {
    const f = inlineFixture();
    change(f);
    assert.equal(f.collect(), undefined, String(change));
  }
  const f = inlineFixture();
  assert.equal(f.collect([structuredClone(f.tool)]), undefined);
  f.offered.output.item.providerTurnId = 'other-turn';
  assert.equal(f.collect().has(f.offered.assistant.id), false);
  assert.equal(f.collect().has(f.submitted.user.id), true);
});

test('grouped answers use send order, reject injected headers and never guess one assistant question', () => {
  const second = { ...ask, requestId: 'earlier-option', name: 'Earlier' };
  const answers = [
    { anchor: 'z', proposal: ask, pick: 'b', note: 'First\nline two' },
    { anchor: 'a', proposal: second, pick: 'a', note: 'Second' },
  ];
  const group = groupReply(answers);
  const record = { status: 'completed', text: group.text, messageId: 'user', offers: answers.slice().reverse().map(a => ({
    anchor: a.anchor, row: { ...inlineFixture().tool, sourceItemId: a.anchor,
      item: { ...inlineFixture().tool.item, id: a.anchor, input: a.proposal } },
    telling: { messageId: 'assistant', text: tellingMarkdown(a.proposal) },
  })) };
  const map = answeredRows(thread, provider, [record]);
  assert.equal(map.size, 1);
  assert.deepEqual(map.get('user').parts.map(p => p.note), ['First\nline two', 'Second']);
  for (const text of [group.text + '\nAskerDo reply [injected] option a',
    group.text.replace('earlier-option', 'private_request'), group.text.replace('option b', 'option f')])
    assert.equal(answeredRows(thread, provider, [{ ...record, text }]), undefined);
});

test('a board receipt draws only the transmitted labels and note, with or without a linked proposal', () => {
  for (const testMode of ['test', undefined]) for (const requestId of [undefined, 'linked']) {
    const answer = { operation: 'board:' + 'b'.repeat(64), text: transcriptText({ id: 'Q7', ask: 'Which size?', name: 'Use "small" · layout',
      pick: 'a', choice: 'Keep · size', note: 'One "word"', board: { test: !!testMode, track: 'TR-4', requestId } }) };
    const f = fixture(1, answer.operation, answer.text);
    f.input.position = 7;
    const list = [];
    replyActivity(hash, thread, provider, [f.run], [f.user], [f.input], undefined, undefined, value => list.push(value));
    assert.equal(list.length, 1);
    const card = answeredRows(thread, provider, list).get(f.user.id);
    assert.deepEqual(card.parts, [{ ask: 'Which size?', name: 'Use "small" · layout', choice: 'Keep · size', pick: 'a', note: 'One "word"',
      board: (testMode ? 'Test board' : 'Board') + ' · TR-4 / Q7' }]);
    for (const changed of [answer.text + '\nExtra', answer.text + ' trailing', answer.text.replace('size', '\\u202esize')])
      assert.equal(answeredRows(thread, provider, [{ ...list[0], text: changed }]), undefined);
  }
});
