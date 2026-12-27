import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { syntheticOwner } from './helpers/t3-review-owner.mjs';
import { openReviewChannel, reviewPublicPin } from '../integration/t3/provider/review-channel.mjs';
import { clientFlags, reviewKeys } from '../integration/t3/provider/review-client.mjs';
import { reviewReason } from '../integration/t3/provider/review-reason.mjs';
import { runNode } from './helpers/run-node.mjs';
import { tempDir } from './helpers/sandbox.mjs';

const block = { decision: 'block', reason: reviewReason };
const privateData = 'CONTENT-MUST-STAY-IN-STDIN';

async function fixture(t, { wait, deadline = 20_000 } = {}) {
  const root = realpathSync.native(tempDir('askerdo-t3-', t));
  const folder = join(root, 'Review client');
  const pending = join(folder, 'pending'), requests = join(folder, 'requests');
  const cwd = join(root, 'Private project');
  for (const path of [folder, pending, requests, cwd]) mkdirSync(path);
  for (const file of ['review-client.mjs','review-reason.mjs'])
    copyFileSync(new URL('../integration/t3/provider/' + file, import.meta.url), join(folder, file));
  const { db, key, grant, controller, intent, snapshot, channel, nativeId } =
    await syntheticOwner(folder, cwd, wait, deadline);
  t.after(() => { channel.close(); db.close(); });
  const event = { hook_event_name: 'Stop', cwd, session_id: nativeId, turn_id: 'turn',
    stop_hook_active: false, last_assistant_message: privateData, transcript_path: privateData };
  const run = async (extra = {}, pin = channel.publicPin, flags = clientFlags(folder), real = false) => {
    const { status: code, stdout: output, stderr: error } = await runNode([...flags, join(folder, 'review-client.mjs'), pin], {
      cwd, real, env: { SystemRoot: process.env.SystemRoot ?? '' },
      input: typeof extra === 'string' ? extra : JSON.stringify({ ...event, ...extra }),
    });
    assert.equal(code, 0, error);
    assert.ok(!output.includes(privateData) && !error.includes(privateData));
    return JSON.parse(output);
  };
  const files = dir => readdirSync(dir).map(file => readFileSync(join(dir, file), 'utf8'));
  const spend = () => db.prepare('SELECT count(*) AS count FROM t3_reviewed_runs').get().count;
  const marker = () => files(pending).find(data => data.length === 78)?.split(' ')[0];
  return { folder, pending, requests, key, grant, controller, intent, snapshot, channel, run, files, spend,
    marker, id: reviewKeys(cwd, nativeId, event.turn_id).id };
}

test('an abruptly killed Windows owner does not strand a marker or delete a neighbor', {
  skip: process.platform !== 'win32', timeout: 120000,
}, async t => {
  const root = realpathSync.native(tempDir('askerdo-t3-', t));
  const folder = join(root, 'Review client'), pending = join(folder, 'pending');
  const project = join(root, 'Private project');
  for (const path of [folder, pending, join(folder, 'requests'), project]) mkdirSync(path);
  const marker = join(pending, reviewKeys(project, 'private-native-id', 'turn').id);
  const other = join(pending, 'other-review');
  writeFileSync(other, 'neighbor', { flag: 'wx' });
  const worker = fileURLToPath(new URL('./helpers/t3-review-owner.mjs', import.meta.url));
  let previous;
  for (let i = 0; i < 2; i++) {
    const child = spawn(process.execPath, [worker, '--synthetic-owner'], { cwd: root, windowsHide: true, timeout: 60000,
      env: { SystemRoot: process.env.SystemRoot }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    const closed = once(child, 'close');
    const alarm = closed.then(() => 'closed');
    try {
      assert.equal(await Promise.race([once(child, 'message').then(([msg]) => msg), alarm]), 'armed');
      const ready = readFileSync(marker, 'utf8');
      assert.match(ready, /^[a-f0-9]{64} [0-9]{13}$/);
      assert.notEqual(previous, ready);
      previous = ready;
      assert.throws(() => writeFileSync(marker, 'collision', { flag: 'wx' }), { code: 'EEXIST' });
    } finally {
      if (child.exitCode === null && !child.killed) child.kill('SIGKILL');
      await closed;
    }
    assert.deepEqual(readdirSync(pending), ['other-review']);
    assert.equal(readFileSync(other, 'utf8'), 'neighbor');
  }
});

test('the restricted client gets one fixed response for the exact selected Stop and stores no event text', async t => {
  const lab = await fixture(t);
  const results = await Promise.all([1, 2].map(() => lab.run({}, undefined, undefined, true)));
  assert.deepEqual(results.filter(row => row.decision), [block]);
  assert.deepEqual(results.filter(row => !row.decision), [{}]);
  assert.equal(lab.grant.status(),'used');
  assert.equal(lab.spend(),2);
  // The host removes these 3.5 s after it answers, which one more client can outlast on a busy PC.
  const contents = [...lab.files(lab.pending), ...lab.files(lab.requests)];
  assert.equal(contents.length,3);
  assert.ok(contents.every(data => ![privateData, 'private-native-id', 'Private project', 'Stop', reviewReason]
    .some(value => data.includes(value))));
  assert.deepEqual(await lab.run(),{});
  assert.equal(lab.spend(),2);
  lab.channel.close();
  assert.equal(await lab.channel.done,'used');
  assert.deepEqual(lab.files(lab.pending),[]);
  assert.deepEqual(lab.files(lab.requests),[]);
});

test('wrong roots, re-entry, malformed and oversized Stop events and missing permissions stay silent', async t => {
  // The same grant must outlive all fourteen sequential Node startups,
  // including on a loaded host. Client timeouts and expiry tests are separate.
  const lab = await fixture(t, { deadline: 100_000 });
  for (const other of [{session_id:'sibling'},{turn_id:'earlier'},{cwd:'somewhere'},
    {parent_thread_id:'other'},{agent_id:'child'},{agent_type:'worker'},{parent_session_id:'other'},
    {hook_event_name:'PostToolUse'},{stop_hook_active:true},{stop_hook_active:null},'{','x'.repeat(132000)])
    assert.deepEqual(await lab.run(other),{});
  assert.deepEqual(await lab.run({},undefined,[]),{});
  assert.deepEqual(lab.files(lab.requests),[]);
  assert.equal(lab.spend(),0);
  assert.deepEqual(await lab.run(),block);
});

test('an unrecognized signing key or a lost response cannot produce a second grant', async t => {
  const lab = await fixture(t);
  const other = reviewPublicPin(generateKeyPairSync('ed25519').privateKey);
  assert.deepEqual(await lab.run({},other),{});
  assert.equal(lab.spend(),2);
  assert.deepEqual(await lab.run(),{});
  assert.throws(() => openReviewChannel(lab),/unavailable/);
  lab.channel.close();
  assert.equal(await lab.channel.done,'used');
});

test('a reply collision spends the grant without reporting that a reminder was issued', async t => {
  const lab = await fixture(t);
  const collision = randomBytes(64).toString('base64url');
  writeFileSync(join(lab.pending, lab.marker() + '.reply'), collision);
  assert.deepEqual(await lab.run(),{});
  assert.equal(await lab.channel.done,'spent');
  assert.equal(lab.grant.status(),'used');
  assert.equal(lab.spend(),2);
  assert.deepEqual(lab.files(lab.pending),[collision]);
  assert.deepEqual(lab.files(lab.requests),[]);
  assert.deepEqual(await lab.run(),{});
});

test('a pause racing the authenticated read retires the local signal before a decision', async t => {
  const entered = Promise.withResolvers(), proceed = Promise.withResolvers();
  const lab = await fixture(t, { wait() { entered.resolve(); return proceed.promise; } });
  const child = lab.run();
  try {
    const won = await Promise.race([entered.promise.then(() => true),child.then(() => false)]);
    assert.equal(won,true);
    lab.controller.abort();
    assert.equal(await lab.channel.done,'cancelled');
  } finally { proceed.resolve(); }
  assert.deepEqual(await child,{});
  assert.equal(lab.spend(),0);
  assert.deepEqual(lab.files(lab.pending),[]);
});
