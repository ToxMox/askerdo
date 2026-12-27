import assert from 'node:assert/strict';
import test from 'node:test';
import { choice } from '../integration/t3/lab/sample.mjs';
import { groupReply } from '../integration/t3/ui/proposal.ts';
import { aheadOf, postMessage, replyRuns } from '../integration/t3/ui/turnMessage.ts';
import { operationState, releaseGroup, replyAttempts, replyEdits, replyReceipt, reserveGroup } from '../integration/t3/ui/chatMemory.ts';

const hash = 'a'.repeat(64);
const single = 'chat:tool-1';
const { id } = operationState(hash, single, []);
const run = (status, userMessageId = id) => ({ id: 'native', status, userMessageId });
const editedRow = { id, runId:'native', role:'user', threadId:'thread', createdBy:'user', creationSource:'web',
  streaming:false, text:'The keyboard work comes first.' };

test('a native edit can remove the reply but cannot release its command ID or settle a different revision', () => {
  const native = run('queued');
  const anchors = new Map([[choice, 'tool-1']]);
  const check = (rows, runs = [native]) => replyEdits(hash, 'thread', runs, rows, anchors);
  const header = 'AskerDo reply [' + choice.requestId + '] option b';
  const evidence = check([editedRow]);
  assert.deepEqual([...evidence.detached], [single]);
  assert.equal(evidence.differs(id, header), true);
  assert.deepEqual(operationState(hash, single, [native]), { id, state:'queued' });
  for (const text of [header,header + '\nRevised note','AskerDo reply [' + choice.requestId + ']\nMy own answer']) {
    assert.equal(check([{...editedRow, text}]).detached.size, 0);
  }
  for (const text of ['',header.replace('option b','option f'), 'Another note\n' + header]) {
    assert.equal(check([{...editedRow, text}]).detached.has(single), true);
  }
  for (const rows of [[],[editedRow,editedRow], ...[
    {id:'foreign'}, {role:'assistant'}, {createdBy:'model'}, {threadId:'other'}, {runId:'other'}, {streaming:true},
    {creationSource:'linked'}, {senderThreadId:'sender'}, {scheduledTaskId:'job'}, {textOmitted:true},
  ].map(patch => [{...editedRow,...patch}])]) {
    assert.ok(!check(rows)?.detached.size);
    assert.ok(!check(rows)?.differs(id, header));
  }
  for (const runs of [[native,native],[run('cancelled')],[run('rolled_back')],[run('queued',id.replace(hash,'0'.repeat(64)))]])
    assert.ok(!check([editedRow],runs)?.detached.size);
});

test('removing one answer from a native group leaves its sibling alone even after the turn finishes', () => {
  const other = {...choice,requestId:'separate'};
  const anchors = new Map([[choice,'tool-1'],[other,'tool-2']]);
  const original = groupReply([...anchors].map(([proposal,anchor])=>({proposal,anchor,pick:'a',note:''})));
  const groupId = operationState(hash,original.operation,[]).id;
  for (const status of ['queued','running','completed']) {
    const runs = [run(status,groupId)];
    const check = text => [...replyEdits(hash,'thread',runs,[{...editedRow,id:groupId,text}],anchors).detached];
    assert.deepEqual(check(original.text),[]);
    assert.deepEqual(check('AskerDo reply [separate] option b'),[single]);
    assert.deepEqual(check('Unrelated text'), [single,'chat:tool-2']);
    assert.equal(operationState(hash,original.operation,runs).id,groupId);
  }
});
function tab(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else delete globalThis.sessionStorage;
  });
  const rows = new Map();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: key => rows.get(key) ?? null, setItem: (key, value) => rows.set(key, value), removeItem: key => rows.delete(key),
  } });
  return rows;
}

test('an uncertain single permits the identical message only, a native cancellation opens a new attempt', t => {
  const rows = tab(t);
  const attempts = replyAttempts();
  const text = 'AskerDo reply [private] option a\nKeep this note';
  assert.equal(attempts.reserve(id, text), true);
  for (const edit of [text.replace('option a', 'option b'), text + '.', text.replace('\n', '\r\n')]) {
    assert.equal(attempts.check(id, edit), 'changed');
    assert.equal(attempts.reserve(id, edit), false);
  }
  assert.equal(attempts.reserve(id, text), true);
  assert.doesNotMatch(JSON.stringify([...rows]), /private|option|Keep this note/);
  const reloaded = replyAttempts();
  assert.equal(reloaded.check(id, text), 'unknown');
  assert.equal(reloaded.reserve(id, text), false);
  for (const status of ['cancelled', 'rolled_back']) {
    const next = operationState(hash, single, [run(status)]);
    assert.notEqual(next.id, id);
    assert.ok(reloaded.reserve(next.id, 'A separate choice'));
    reloaded.settle(next.id);
  }
  attempts.settle(id);
  assert.equal(rows.size, 0);
});

test('checking a group does not rebind its ID to different answers, notes or order', t => {
  const rows = tab(t);
  const a = { proposal: choice, pick: 'a', note: 'Private feedback', anchor: 'one' };
  const b = { ...a, proposal: { ...choice, requestId: 'another' }, anchor: 'two' };
  const before = groupReply([a, b]);
  const group = operationState(hash, before.operation, []).id;
  const attempts = replyAttempts();
  assert.equal(reserveGroup(hash, group), true);
  assert.ok(attempts.reserve(group, before.text));
  releaseGroup(hash, group);
  assert.ok(attempts.reserve(group, before.text));
  for (const answers of [[b, a], [{ ...a, pick: 'b' }, b], [a, { ...b, note: 'Different' }]]) {
    const edit = groupReply(answers);
    assert.equal(edit.operation, before.operation);
    assert.equal(attempts.reserve(group, edit.text), false);
  }
  assert.equal(replyAttempts().reserve(group, before.text), false);
  assert.doesNotMatch(JSON.stringify([...rows]), /Private|Different|another|option/);
  attempts.settle(group);
  assert.equal(rows.size, 0);
});

test('storage failures never authorize an unverified new attempt', t => {
  tab(t);
  const attempts = replyAttempts();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw new Error('Unavailable'); } });
  assert.equal(attempts.reserve(id, 'answer'), false);
  assert.doesNotThrow(() => attempts.settle(id));
});

test('the native receipt follows one exact message in one scope without inferring model delivery', () => {
  const operation = 'board:' + 'b'.repeat(64);
  const first = operationState(hash, operation, []).id;
  const later = operationState(hash, operation, [run('cancelled', first)]).id;
  for (const [status, expected] of Object.entries({ preparing: 'queued', queued: 'queued', running: 'received',
    completed: 'received', cancelled: 'cancelled', rolled_back: 'rolled_back', failed: 'failed',
    interrupted: 'interrupted', future: 'unknown' })) {
    const runs = [run('completed', later), run(status, first)];
    assert.equal(replyReceipt(hash, first, runs), expected);
    assert.equal(replyReceipt('c'.repeat(64), first, runs), 'unknown');
    assert.equal(replyReceipt(hash, first, [...runs, run('completed', first)]), 'unknown');
  }
  assert.equal(replyReceipt(hash, first, [run('queued', later)]), 'unknown');
});

test('a message that a turn refuses waits in the queue once, and one with no reply is never sent again', async () => {
  const posting = async (mode, ...results) => {
    const sent = [], result = await postMessage('m', mode, async (command, how) => { sent.push([command, how]); return results[sent.length - 1]; });
    return [result, sent];
  };
  const [late, both] = await posting('steer', { ok: false, refused: true }, { ok: true });
  assert.equal(late, 'queued');
  assert.deepEqual(both.map(row => row[1]), ['steer', 'queue']);
  assert.notEqual(both[0][0], both[1][0], 'T3 answers a refused command the same way for ever');
  assert.deepEqual([(await posting('steer', { ok: true }))[0], (await posting('steer', { ok: false }))[1].length], ['joined', 1]);
});

test('an answer that joined a running turn is found there, with the state of its own message', () => {
  const turn = { id: 'turn', status: 'running', userMessageId: 'typed' }, message = { id, role: 'user', runId: 'turn' };
  const row = status => ({ item: { type: 'user_message', messageId: id, status } });
  const seen = (runs, status) => replyReceipt(hash, id, replyRuns(runs, [message], [row(status)]));
  assert.equal(seen([turn], 'pending'), 'joining');
  assert.equal(seen([turn], 'completed'), 'received');
  // T3 cancels the queued run of a message that it moves into the turn.
  const moved = [{ ...run('cancelled'), id: 'waited' }, turn];
  assert.equal(seen(moved, 'completed'), 'received');
  assert.deepEqual(operationState(hash, single, replyRuns(moved, [message], [row('completed')])), { id, state: 'sent' });
});

test('a waiting answer goes ahead of ordinary messages and behind earlier answers', () => {
  const other = operationState(hash, 'chat:tool-2', []).id, queue = (...ids) => ids.map(userMessageId => ({ run: { id: 'run-' + userMessageId, userMessageId } }));
  assert.equal(aheadOf(queue(other, 'typed', 'later', id), id).before.userMessageId, 'typed');
  assert.equal(aheadOf(queue(other, id, 'typed'), id), undefined);
  assert.equal(aheadOf(queue('typed'), id), undefined);
});
