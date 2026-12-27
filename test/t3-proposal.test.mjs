import assert from 'node:assert/strict';
import test from 'node:test';
import { choice } from '../integration/t3/lab/sample.mjs';
import { chatReply, offeredQuestion } from '../integration/t3/ui/proposal.ts';

test('chat drafts contain only a reference, a valid choice and user-authored text', () => {
  assert.equal(chatReply(choice, 'b', '  Include both runs. '), 'AskerDo reply [sample-operation] option b\nInclude both runs.');
  assert.equal(chatReply(choice, '', 'Neither'), 'AskerDo reply [sample-operation]\nNeither');
  for (const [pick, note] of [['g', ''], ['', '  '], ['a', 'z'.repeat(513)]])
    assert.equal(chatReply(choice, pick, note), '');
  assert.equal(chatReply({ ...choice, requestId: 'unsafe\ntext' }, 'a', ''), '');
});

test('renderer considers only local, completed proposals in the current app and provider thread', () => {
  const item = { id: 'one', type: 'dynamic_tool', status: 'completed', input: choice, threadId: 't',
    providerThreadId: 'p', parentItemId: null, toolName: 'askerdo.askerdo_propose' };
  const row = { visibility: 'local', sourceThreadId: 't', item };
  const visible = rows => rows.flatMap(r => offeredQuestion(r, 't', 'p')?.proposal ?? []);
  assert.deepEqual(visible([row]), [choice]);
  assert.deepEqual(visible([{ ...row, visibility: 'inherited' }, { ...row, sourceThreadId: 'elsewhere' }]), []);
  for (const patch of [{ type: 'assistant_message' }, { status: 'failed' }, { status: 'running' },
    { threadId: 'fork' }, { providerThreadId: 'old' }, { parentItemId: 'worker' },
    { toolName: 'askerdo_choice' }, { toolNonExecutionKind: 'denied' }, { input: { ...choice, gates: [] } }])
    assert.deepEqual(visible([{ ...row, item: { ...item, ...patch } }]), []);
});
