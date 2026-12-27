import assert from 'node:assert/strict';
import test from 'node:test';
import { invocationNotice } from '../integration/t3/invocation-notice.mjs';
import { workerStep } from '../integration/t3/workers.mjs';

test('a queued guard reminder reaches only the selected worker on its next invocation', async () => {
  const cwd = process.cwd();
  const nativeId = 'private-worker';
  const event = { cwd, hookEventName: 'PreInvocation', conversationId: nativeId, rootConversationId: nativeId,
    initialNumSteps: 4, invocationNum: 1, lastUserInput: 'never forward this' };
  let calls = 0;
  const measure = (sequence, tokens, state) => workerStep(state, { kind: 'delegated', id: 'worker', generation: 1,
    sequence, status: 'running', fresh: true, canNotify: true, tokens },
  { on: true, strategy: 'handoff', soft: 400000, hard: 500000, remind: 50000 });
  const above = measure(1, 406000);
  assert.ok(above.notice);
  let pending = above.notice;
  function take(step) {
    calls++;
    assert.deepEqual(step, { provider: 'antigravity', nativeId, invocation: 1, initialSteps: 4 });
    const notice = pending;
    pending = undefined;
    return notice?.text;
  }
  const options = { provider: 'antigravity', cwd, nativeId, take };
  const receive = patch => invocationNotice({ ...options, event: { ...event, ...patch } });
  for (const patch of [{ cwd: cwd + '-other' }, { conversationId: 'sibling' }, { rootConversationId: 'parent' },
    { hookEventName: 'PostInvocation' }, { invocationNum: -1 }, { initialNumSteps: undefined }])
    assert.deepEqual(await receive(patch), {});
  assert.equal(calls, 0);
  assert.deepEqual(await receive({}), { injectSteps: [{ systemMessage: { systemMessage: above.notice.text } }] });
  assert.equal(calls, 1);
  pending = measure(2, 407000, above.state).notice;
  assert.deepEqual(await receive({}), {});
  assert.equal(calls, 2);
  const controller = new AbortController();
  assert.deepEqual(await invocationNotice({ ...options, event, signal: controller.signal,
    take() { controller.abort(); return 'late'; } }), {});
  assert.deepEqual(await invocationNotice({ ...options, event, take() { throw Error('offline'); } }), {});
});
