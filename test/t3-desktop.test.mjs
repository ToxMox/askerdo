import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { openDesktop } from '../integration/t3/desktop.mjs';
import { depthStatus } from '../integration/t3/owner-depth.mjs';
import { noticeKey, workKey } from '../integration/t3/owner-work.mjs';
import { runCommand } from '../lib/cli-commands.mjs';
import { dropTempDir, tempDir } from './helpers/sandbox.mjs';

const event = { board: 'lab', environmentId: 'test', projectId: 'project', threadId: 'one',
  role: 'root', cwd: process.cwd(), provider: 'codex', instance: 'local', providerThreadId: 'leg', nativeId: 'one' };

test('a paired owner reads its context depth through the CLI without consuming anything or passing off another reply', async t => {
  const home = tempDir('askerdo-t3-');
  const directory = join(home, '.askerdo', 't3', 'desktop');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const owner = { ...event, session: event.threadId }, bindings = { requireCurrent: () => owner };
  const touched = [];
  const other = name => async () => { touched.push(name); return { audience: 'session', text: 'Private rules' }; };
  const work = { key: workKey(event.threadId, home), notice: noticeKey({ ...event, cwd: home }),
    rules: other('rules'), read: other('work'), incoming: other('incoming'), checkReset: other('reset'), readBack: other('inbox') };
  const desktop = await openDesktop({ directory, bindings, work });
  t.after(async () => { try { await desktop.close(); } finally { dropTempDir(home); } });
  desktop.publish(owner);
  const status = (args = [], thread = event.threadId) => runCommand({ argv: ['status', '--t3-depth', ...args], cwd: home,
    env: { HOME: home, USERPROFILE: home, T3CODE_THREAD_ID: thread } });

  // Helpers without the callback, and one that answers with its rules.
  assert.notEqual((await status()).code, 0);
  work.readDepth = other('depth');
  const wrong = await status();
  assert.notEqual(wrong.code, 0);
  assert.doesNotMatch(wrong.stdout + wrong.stderr, /Private rules/);
  touched.length = 0;

  let provider = 'codex', snapshot, meter = { on: true, window: 30, wrap: 40, strategy: 'handoff' };
  work.readDepth = async handle => {
    assert.equal(handle, owner);
    return depthStatus(provider, snapshot, meter);
  };
  const read = async () => {
    const result = await status(['--json']);
    assert.equal(result.code, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const reading = (fields = {}) => ({ thread: { id: 'private-thread' }, compactedAt: 0,
    depth: { usedTokens: 90500, maxTokens: 190000, updatedAt: Date.now(), nativeId: 'private-native', ...fields } });
  snapshot = reading();
  assert.deepEqual(await read(), { audience: 'depth', provider: 'codex', state: 'current',
    usage: { unit: 'tokens', used: 90500, max: 190000, percent: 47 },
    policy: { on: true, strategy: 'handoff', unit: 'percent', window: 30, wrap: 40 } });
  const plain = (await status()).stdout;
  for (const part of ['90,500', '190,000', '47%', '30%', '40%', 'handoff']) assert.ok(plain.includes(part), part);

  provider = 'antigravity';
  meter = { on: false, window: 55, wrap: 70, strategy: 'checkpoint' };
  const off = await read();
  assert.deepEqual([off.provider, off.state, off.policy.on, off.policy.strategy], ['antigravity', 'current', false, 'checkpoint']);
  assert.match((await status()).stdout, /\boff\b.*checkpoint/);
  for (const [state, next] of [
    ['missing', { compactedAt: 0 }], ['missing', reading({ usedTokens: 190001 })], ['missing', reading({ updatedAt: Date.now() + 60000 })],
    ['stale', reading({ updatedAt: Date.now() - 120000 })], ['stale', { ...reading(), compactedAt: Date.now() + 1000 }],
  ]) {
    snapshot = next;
    const result = await read();
    assert.equal(result.state, state);
    assert.equal(result.usage, undefined);
    assert.equal(result.policy.window, 55);
  }
  snapshot = reading();
  provider = 'claudeAgent';
  meter = undefined;
  assert.deepEqual(await read(), { audience: 'depth', provider: 'claude', state: 'unsupported' });

  assert.notEqual((await status([], 'another')).code, 0);
  for (const flag of ['--t3', '--t3-work', '--t3-rules', '--pc-only']) assert.notEqual((await status([flag])).code, 0, flag);
  // A shell without the thread id says so rather than blaming the pairing.
  const bare = await runCommand({ argv: ['status', '--t3-work'], cwd: home, env: { HOME: home, USERPROFILE: home } });
  assert.notEqual(bare.code, 0);
  assert.match(bare.stderr, /T3CODE_THREAD_ID/);
  const { port, token } = JSON.parse(readFileSync(join(directory, work.key + '.work'), 'utf8'));
  const raw = headers => fetch('http://127.0.0.1:' + port + '/rules', { method: 'POST', headers: { Connection: 'close',
    Authorization: 'Bearer ' + token, 'X-AskerDo-Work': work.key, 'X-AskerDo-Audience': 'depth', ...headers } });
  assert.equal((await raw()).status, 200);
  assert.equal((await raw({ 'X-AskerDo-Tasks': 'T-1' })).status, 400);
  assert.equal((await raw({ Authorization: 'Bearer ' + '0'.repeat(64) })).status, 403);
  // A pairing that ends during the read releases nothing.
  work.readDepth = async () => { desktop.revoke(owner); return depthStatus('codex', reading()); };
  assert.equal((await raw()).status, 409);
  assert.deepEqual(touched, []);
});
