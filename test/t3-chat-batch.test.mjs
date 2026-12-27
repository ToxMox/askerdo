import assert from 'node:assert/strict';
import test from 'node:test';
import { choice } from '../integration/t3/lab/sample.mjs';
import { groupLimit, groupReply, readGroupId } from '../integration/t3/ui/proposal.ts';
import { groupStates, operationState, pendingGroup, releaseGroup, reserveGroup, unseenReplies } from '../integration/t3/ui/chatMemory.ts';

const hash = 'a'.repeat(64);
const other = 'b'.repeat(64);
const first = { proposal: choice, anchor: 'tool:z%3A1', pick: 'b', note: '  Include both runs. ' };
const second = { proposal: { ...choice, requestId: 'theme', name: 'Theme' }, anchor: 'tool:a:1', pick: '', note: 'Custom\nanswer' };
const answers = [first, second];
const combined = groupReply(answers);
const { id } = operationState(hash, combined.operation, []);
const run = status => ({ id: 'response', userMessageId: id, status });

test('a reviewed group sends only the chosen references and user notes in selection order', () => {
  assert.equal(combined.text, 'AskerDo reply [sample-operation] option b\nInclude both runs.\n\nAskerDo reply [theme]\nCustom\nanswer');
  assert.deepEqual(combined.prefixes, ['AskerDo reply [sample-operation]', 'AskerDo reply [theme]']);
  assert.deepEqual(combined.anchors, [first.anchor, second.anchor]);
  assert.doesNotMatch(combined.text, /Sample size|Theme|Small|Large|Which sample/);
  assert.doesNotMatch(id, /sample-operation|theme|Custom|answer|Include both/);
  assert.equal(combined.operation, groupReply([second, first]).operation);
  assert.deepEqual(readGroupId(id), { hash, anchors: [second.anchor, first.anchor], id });
});

test('invalid, duplicate, incomplete or quoted answers invalidate the whole group', () => {
  for (const patch of [
    { proposal: choice }, { anchor: first.anchor }, { anchor: 'bad,anchor' }, { anchor: '' },
    { proposal: { ...second.proposal, injected: true } }, { pick: 'c' }, { note: '   ' },
    { note: null }, { note: 'x'.repeat(513) }, { note: 'before\r\n  AskerDo reply [other] option a' },
    { note: 'AskerDo test board reply [TR-2 / Q7] option a' },
  ]) assert.equal(groupReply([first, { ...second, ...patch }]), undefined);
  assert.equal(groupReply([first]), undefined);
  const many = Array.from({ length: groupLimit + 1 }, (_, i) => ({ ...first,
    proposal: { ...choice, requestId: String(i) }, anchor: 'x'.repeat(511) + i }));
  assert.equal(groupReply(many), undefined);
  const full = groupReply(many.slice(0, groupLimit));
  const fullId = operationState(hash, full.operation, []).id;
  assert.deepEqual(readGroupId(fullId).anchors, full.anchors);
});

test('native run recovery covers every original member and ignores unrelated messages and scopes', () => {
  const local = new Map([[id, 'uncertain']]);
  const expected = value => new Map(answers.map(answer => ['chat:' + answer.anchor, value]));
  for (const status of ['queued', 'preparing', 'running', 'completed']) {
    const native = [run(status)];
    const state = ['queued', 'preparing'].includes(status) ? 'queued' : 'sent';
    const result = groupStates(hash, native, local);
    assert.deepEqual(result.states, expected(state));
    assert.equal(result.pending, undefined);
    assert.deepEqual(operationState(hash, combined.operation, native), { id, state });
    assert.equal(groupStates(other, native, local).states.size, 0);
  }
  // What the thread has not read keeps one row per message, a group's or a single answer's.
  const names = answers.map(answer => 'chat:' + answer.anchor), alone = operationState(hash, names[0], []).id;
  assert.deepEqual(unseenReplies(hash, names, [run('queued'), { userMessageId: alone, status: 'joining' }]),
    [{ id, joining: false, operations: names }, { id: alone, joining: true, operations: [names[0]] }]);
  assert.deepEqual(unseenReplies(hash, names, [run('running')]), []);
  assert.deepEqual(unseenReplies(other, names, [run('queued')]), []);
  for (const status of ['cancelled', 'rolled_back']) {
    const native = [run(status)];
    const result = groupStates(hash, native, local);
    assert.equal(result.states.size, 0);
    assert.equal(result.pending, undefined);
    const next = operationState(hash, combined.operation, native);
    assert.equal(next.id, id.slice(0, -1) + '1');
    assert.equal(next.state, undefined);
  }
  const single = operationState(hash, 'chat:' + first.anchor, []).id;
  assert.equal(groupStates(hash, [{ userMessageId: single, status: 'queued' }], new Map()).states.size, 0);
  assert.deepEqual(groupStates(hash, [], local).states, expected('uncertain'));
  assert.equal(groupStates(hash, [], local).pending.sending, false);
  assert.equal(groupStates(hash, [], new Map([[id, 'sending']])).pending.sending, true);
});

test('only bounded canonical T3 item references can enter a group receipt', () => {
  for (const invalid of [
    undefined, [], id + 'extra', id + '\n', id.replace(hash, hash.toUpperCase()), id.replace(':group:', ':other:'),
    id.replace(second.anchor, 'bad/text'), id.replace(/:\d+:group:/, ':90:group:'),
    id.replace(second.anchor + ',' + first.anchor, first.anchor + ',' + second.anchor),
    id.replace(second.anchor + ',' + first.anchor, 'x'.repeat(2000)), id.slice(0, -1) + '-1',
    operationState(hash, 'group:same,same', []).id, operationState(hash, 'group:one', []).id,
  ]) assert.equal(readGroupId(invalid), undefined);
});

test('missing confirmation survives a reload without storing a draft, answer text or request names', t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else delete globalThis.sessionStorage;
  });
  const memory = new Map();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value), removeItem: key => memory.delete(key),
  } });
  assert.equal(reserveGroup(other, id), false);
  assert.equal(reserveGroup(hash, id), true);
  assert.equal(reserveGroup(hash, id), false);
  assert.deepEqual([...memory], [['askerdo.confirm.' + hash, id]]);
  assert.equal(pendingGroup(other), undefined);
  assert.deepEqual(pendingGroup(hash), readGroupId(id));
  releaseGroup(hash, id + '1');
  assert.equal(memory.size, 1);
  releaseGroup(hash, id);
  assert.equal(memory.size, 0);
  memory.set('askerdo.confirm.' + hash, 'not-a-receipt');
  assert.equal(pendingGroup(hash), undefined);
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw new Error('Unavailable'); } });
  assert.equal(reserveGroup(hash, id), false);
  assert.equal(pendingGroup(hash), undefined);
  assert.doesNotThrow(() => releaseGroup(hash, id));
});
