import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dropTempDir, tempDir } from './helpers/sandbox.mjs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { REMINDERS, openMailbox, takeReminder } from '../integration/t3/local-reminders.mjs';
import { workerStep } from '../integration/t3/workers.mjs';
import { runNode } from './helpers/run-node.mjs';

const policy = { on: true, strategy: 'handoff', soft: 400000, hard: 500000, remind: 50000 };
const script = fileURLToPath(new URL('../integration/t3/local-reminders.mjs', import.meta.url));

// Windows keeps an open database's files, so close boxes before removing.
function scratch(t) {
  const root = tempDir('askerdo-t3-');
  const boxes = [];
  t.after(() => {
    for (const box of boxes) box.close();
    dropTempDir(root);
  });
  const dir = join(root, 'mailbox');
  return { root, dir, cwd: join(root, 'checkout'), mailbox: options => boxes[boxes.push(openMailbox(dir, options)) - 1] };
}

test('a queued guard reminder reaches only its bound session, once, until cancelled, expired or retired', async t => {
  const { dir, cwd, mailbox } = scratch(t);
  let clock = 1000;
  const now = () => clock;
  const box = mailbox({ now });
  const nativeId = 'worker-session';
  const codex = { hook_event_name: 'PostToolUse', session_id: nativeId, turn_id: 't1', tool_use_id: 'c1', cwd,
    tool_response: 'never stored or returned' };
  const take = (patch = {}, provider = 'codex') => takeReminder(dir, { provider, event: { ...codex, ...patch }, now });
  const reply = text => ({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } });

  const { id } = box.open({ provider: 'codex', nativeId, cwd, ttlMs: 60000, policy });
  assert.throws(() => box.open({ provider: 'codex', nativeId, cwd: cwd + '-sibling', policy }), /live assignment/);
  assert.deepEqual(await box.put(id, { tokens: 1000, sequence: 1 }), { queued: null });
  assert.deepEqual(await take(), {});

  // The host side is workerStep's own policy, and its words are the canned ones.
  const direct = workerStep(undefined, { kind: 'native', id, generation: 1, sequence: 2, status: 'running',
    fresh: true, canNotify: true, tokens: 406000 }, policy);
  assert.equal(direct.notice.text, REMINDERS.soft);
  assert.deepEqual(await box.put(id, { tokens: 406000, sequence: 2 }), { queued: 'soft' });
  for (const file of readdirSync(dir))
    for (const secret of [nativeId, cwd, REMINDERS.soft.slice(0, 20)])
      assert.ok(!readFileSync(join(dir, file)).includes(Buffer.from(secret)), file);
  for (const patch of [{ cwd: cwd + '-other' }, { session_id: 'sibling' }, { agent_id: 'child' },
    { hook_event_name: 'PreToolUse' }])
    assert.deepEqual(await take(patch), {});
  assert.deepEqual(await take({}, 'antigravity'), {});
  assert.deepEqual(await take(), reply(REMINDERS.soft));
  assert.deepEqual(await take({ tool_use_id: 'c2' }), {});
  assert.equal(box.status(id).delivered, 1);

  assert.deepEqual(await box.put(id, { tokens: 506000, sequence: 3 }), { queued: 'hard' });
  assert.equal(box.cancel(id), true);
  assert.deepEqual(await take(), {});
  assert.deepEqual(await box.put(id, { tokens: 506000, sequence: 3 }), { queued: null });

  // A confirmed compaction restores the committed wrap; expiry then drops it.
  assert.deepEqual(await box.put(id, { tokens: 1000, sequence: 4, compacted: true }), { queued: 'hard' });
  clock += 60000;
  assert.deepEqual(await take(), {});
  await assert.rejects(box.put(id, { tokens: 1, sequence: 5 }), /No live assignment/);

  const again = box.open({ provider: 'codex', nativeId, cwd, policy }).id;
  await box.put(again, { tokens: 406000, sequence: 1 });
  assert.equal(box.retire(again), true);
  assert.deepEqual(await take(), {});
});

test('the command hook answers {} on missing or bad state and never creates a mailbox', async t => {
  const { root, dir, cwd, mailbox } = scratch(t);
  const run = async (args, input) => {
    const r = await runNode([script, ...args], { input, cwd: root });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const event = { hookEventName: 'PreInvocation', conversationId: 'agy-1', rootConversationId: 'agy-1',
    invocationNum: 2, initialNumSteps: 3, cwd };
  assert.deepEqual(await run([dir, 'antigravity'], JSON.stringify(event)), {});
  assert.equal(existsSync(dir), false);

  const box = mailbox();
  assert.deepEqual(await run([dir, 'antigravity'], 'not json'), {});
  assert.deepEqual(await run([dir, 'unknown'], JSON.stringify(event)), {});
  assert.deepEqual(await run([join(root, 'elsewhere'), 'antigravity'], JSON.stringify(event)), {});
  assert.equal(existsSync(join(root, 'elsewhere')), false);

  const { id } = box.open({ provider: 'antigravity', nativeId: 'agy-1', cwd, policy });
  await box.put(id, { tokens: 406000, sequence: 1 });
  assert.deepEqual(await run([dir, 'antigravity'], JSON.stringify(event)),
    { injectSteps: [{ systemMessage: { systemMessage: REMINDERS.soft } }] });
  assert.deepEqual(await run([dir, 'antigravity'], JSON.stringify(event)), {});
});
