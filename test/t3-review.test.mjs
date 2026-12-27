import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { armRequestReview } from '../integration/t3/provider/review.mjs';
import { reviewReason } from '../integration/t3/provider/review-reason.mjs';
import { tempDir } from './helpers/sandbox.mjs';
import { addTurn } from './helpers/t3-turn.mjs';

const scope = { environmentId: 'lab', projectId: 'project', threadId: 'root', cwd: '/work',
  instance: 'one', providerThreadId: 'leg', runId: 'run', userMessageId: 'message' };
const intent = { fresh: true, authorized: true, intent: 'continue', interrupted: false,
  handoff: false, waitingForUser: false };
const stop = { hook_event_name: 'Stop', session_id: 'native', turn_id: 'turn', cwd: '/work', stop_hook_active: false };
const correction = { decision: 'block', reason: reviewReason };

function projection() {
  return addTurn({
    reviewEnvironmentId: 'lab', workMessageId: 'message', subagents: [],
    thread: { id: 'root', projectId: 'project', providerInstanceId: 'one', activeProviderThreadId: 'leg',
      lineage: { rootThreadId: 'root', parentThreadId: null, relationshipToParent: null },
      forkedFrom: null, worktreePath: null, deletedAt: null, archivedAt: null },
    providerThreads: [{ id: 'leg', driver: 'codex', providerInstanceId: 'one', appThreadId: 'root',
      ownerNodeId: null, providerSessionId: 'session', status: 'active',
      nativeThreadRef: { strength: 'strong', driver: 'codex', nativeId: 'native' } }],
    providerSessions: [{ id: 'session', driver: 'codex', providerInstanceId: 'one', cwd: '/work' }],
  });
}

function host(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => { if (db.isOpen) db.close(); });
  const control = new AbortController();
  const data = projection();
  const arm = overrides => armRequestReview({ db, read: () => data, scope, signal: control.signal,
    until: Date.now() + 60_000, inspect: () => intent, ...overrides });
  const keys = () => db.prepare('SELECT digest FROM t3_reviewed_runs').all().map(row => row.digest).sort();
  return { db, data, control, arm, keys };
}

test('a copied Guide command pins the native execution observed before launching the review', async t => {
  const { arm, data } = host(t);
  const textDigest = createHash('sha256').update('request').digest('hex');
  const fields = ['askerdo:finish-review:v2', 'lab', 'project', 'root', '/work', 'leg', 'one',
    'run', 'message', 'session', 'native', 'attempt', 'node', 'pt', 'turn', textDigest];
  const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const selection = { textDigest, expected: hash(fields) };
  for (const invalid of [null, {}, { ...selection, expected: hash(fields.slice(1, 6)) },
    ...fields.map((_, i) => ({ textDigest, expected: hash(fields.with(i, 'other')) }))])
    await assert.rejects(arm({ selection: invalid }), /unavailable/);
  data.providerTurns[0].nativeTurnRef.nativeId = 'replacement';
  await assert.rejects(arm({selection}), /unavailable/);
  data.providerTurns[0].nativeTurnRef.nativeId = 'turn';
  const grant = await arm({selection});
  assert.deepEqual(await grant.stop(stop), correction);
});

test('revocation immediately after commit keeps both claims, reports spent and never sends a reminder', async t => {
  const { arm, db, keys } = host(t);
  let writing = false;
  const grant = await arm({inspect() {
    if (db.isTransaction) writing = true;
    return { ...intent, authorized: !writing || db.isTransaction };
  }});
  assert.deepEqual(await grant.stop(stop), {});
  assert.equal(grant.status(), 'spent');
  assert.equal(keys().length, 2);
  await assert.rejects(arm(), /unavailable/);
});

test('only direct root tools with run or native turn evidence may be active at selection', async t => {
  const { arm, data, keys } = host(t);
  const tool = { ...data.nodes[0], id:'tool', kind:'tool_call', parentNodeId:'node', countsForRun:true };
  for (const patch of [{ threadId:'other' }, { providerThreadId:'another' }, { providerTurnId:'wrong' },
    { countsForRun:false }, { parentNodeId:'child' }, { rootNodeId:'elsewhere' }, { runId:'different' },
    { completedAt:'contradiction' }, { kind:'workflow' }, { id:'' }]) {
    data.nodes[1] = { ...tool, ...patch };
    await assert.rejects(arm(), /unavailable/);
  }
  data.nodes[1] = tool;
  const busy = await arm();
  assert.deepEqual(await busy.stop(stop), {});
  assert.deepEqual(keys(), []);
  const nativeItemRef = { driver:'codex', strength:'strong', nativeId:'call_123' };
  Object.assign(tool, { countsForRun:false, providerTurnId:data.providerTurns[0].id, nativeItemRef });
  for (const patch of [{ providerTurnId:null }, { countsForRun:undefined }, { runId:'other' },
    { nativeItemRef:{ ...nativeItemRef, strength:'weak' } }, { nativeItemRef:{ ...nativeItemRef, driver:'other' } },
    { nativeItemRef:{ ...nativeItemRef, nativeId:'' } }]) {
    data.nodes[1] = { ...tool, ...patch };
    await assert.rejects(arm(), /unavailable/);
  }
  data.nodes[1] = tool;
  assert.deepEqual(await (await arm()).stop(stop), {});
  assert.deepEqual(keys(), []);
  const done = await arm();
  tool.status = 'completed';
  assert.deepEqual(await done.stop(stop), correction);
});

test('only the selected root gets one fixed review, with the same run and turn claims as the runtime', async t => {
  const { arm, keys } = host(t);
  const selected = { ...scope };
  const grant = await arm({ scope: selected });
  selected.cwd = 'changed';
  assert.equal(grant.status(), 'armed');
  for (const patch of [{ hook_event_name: 'PostToolUse' }, { session_id: 'sibling' }, { turn_id: 'older' },
    { cwd: '/other' }, { parent_thread_id: 'root' }, { parent_session_id: 'root' },
    { agent_id: 'worker' }, { agent_type: 'worker' }]) assert.deepEqual(await grant.stop({ ...stop, ...patch }), {});
  assert.deepEqual(keys(), []);
  const event = { ...stop, last_assistant_message: 'secret', reason: 'secret', command: 'secret' };
  const results = await Promise.all([grant.stop(event), grant.stop(event)]);
  assert.deepEqual(results, [correction, {}]);
  assert.doesNotMatch(reviewReason, /secret|missing|outstanding|track|board/i);
  assert.equal(grant.status(), 'used');
  assert.deepEqual(await grant.stop(stop), {});
  await assert.rejects(arm(), /unavailable/);
  assert.deepEqual(keys(), [['lab', 'root', 'run'], ['codex-turn', 'lab', 'root', 'native', 'turn']]
    .map(key => createHash('sha256').update(JSON.stringify(key)).digest('hex')).sort());
});

test('matching either key is enough to reject a competing or reconnected host without spending the other', async t => {
  const { arm, keys } = host(t);
  const grant = await arm();
  const otherTurn = projection();
  otherTurn.providerTurns[0].nativeTurnRef.nativeId = 'replacement';
  const otherRun = projection();
  otherRun.runs[0].id = otherRun.nodes[0].runId = otherRun.attempts[0].runId = 'replacement';
  const sameRun = await arm({ read: () => otherTurn });
  const sameTurn = await arm({ scope: { ...scope, runId: 'replacement' }, read: () => otherRun });
  assert.deepEqual(await grant.stop(stop), correction);
  const before = keys();
  assert.deepEqual(await sameRun.stop({ ...stop, turn_id: 'replacement' }), {});
  assert.deepEqual(await sameTurn.stop(stop), {});
  assert.deepEqual(keys(), before);
});

test('two host connections spend one durable review even if the winning response is lost', async t => {
  const { arm } = host(t);
  const path = join(tempDir('askerdo-t3-', t), 'review.sqlite');
  const hosts = [new DatabaseSync(path), new DatabaseSync(path)];
  try {
    const grants = await Promise.all(hosts.map(db => arm({ db })));
    const replies = await Promise.all(grants.map(grant => grant.stop(stop)));
    assert.equal(replies.filter(reply => reply.decision === 'block').length, 1);
  } finally {
    for (const db of hosts) db.close();
  }
  const db = new DatabaseSync(path);
  try { await assert.rejects(arm({ db }), /unavailable/); }
  finally { db.close(); }
});

test('an unclear or changed request, worker, approval, session or turn fails quietly', async t => {
  const { arm, keys } = host(t);
  for (const change of [
    d => { delete d.reviewEnvironmentId; }, d => { d.workMessageId = 'other'; },
    d => { d.thread.projectId = 'other'; }, d => { d.thread.handoff = true; },
    d => { d.providerSessions[0].status = 'waiting'; },
    d => { d.providerThreads[0].providerSessionId = d.providerSessions[0].id = 'replacement'; },
    d => { d.attempts[0].id = d.runs[0].activeAttemptId = d.providerTurns[0].runAttemptId = 'new'; },
    d => { d.providerTurns[0].id = 'other'; }, d => { d.providerTurns[0].nativeTurnRef.nativeId = 'other'; },
    d => { d.runs.push({ status: 'queued' }); }, d => { d.runtimeRequests.push({ status: 'pending' }); },
    d => { d.subagents.push({ status: 'running' }); }, d => { delete d.subagents; },
    d => { d.nodes.push({ kind: 'workflow', status: 'running' }); },
    d => { d.nodes.push({ kind: 'subagent', status: 'waiting' }); },
    d => { d.nodes.push({ kind: 'tool_call', status: 'running' }); },
    d => { d.providerThreads[0].pendingBackgroundTasks.push(true); },
  ]) {
    let data = projection();
    const grant = await arm({ read: () => data });
    change(data);
    assert.deepEqual(await grant.stop(stop), {}, String(change));
    assert.equal(grant.status(), 'unavailable');
    data = projection();
    assert.deepEqual(await grant.stop(stop), {});
  }
  assert.deepEqual(keys(), []);
});

test('unknown intent, a pause, a finished request or a decision blocking all work suppresses the review', async t => {
  const { arm, keys } = host(t);
  for (const patch of [...Object.keys(intent).map(key => ({ [key]: undefined })),
    { authorized: false }, { intent: 'pause' }, { interrupted: true }, { handoff: true },
    { waitingForUser: true }, { finished: true }, { paused: true }, { workInFlight: true },
    { pendingApproval: true }, { userInputQueued: true }]) {
    let view = intent;
    const grant = await arm({ inspect: () => view });
    view = { ...intent, ...patch };
    assert.deepEqual(await grant.stop(stop), {});
    view = intent;
    assert.deepEqual(await grant.stop(stop), {});
  }
  for (const stop_hook_active of [true, undefined, 0]) {
    const grant = await arm();
    assert.deepEqual(await grant.stop({ ...stop, stop_hook_active }), {});
    assert.deepEqual(await grant.stop(stop), {});
  }
  assert.deepEqual(keys(), []);
});

test('disarming or expiring a request cancels a pending observation and never retries', async t => {
  const { arm, data, keys } = host(t);
  let view = intent;
  const paused = await arm({ inspect: () => view });
  view = { ...intent, intent: 'pause' };
  assert.equal(paused.status(), 'cancelled');
  view = intent;
  assert.deepEqual(await paused.stop(stop), {});
  for (const mode of ['cancel', 'abort', 'timeout']) {
    const controller = new AbortController();
    let ready = true, pending;
    const grant = await arm({ signal: controller.signal, timeoutMs: 100, read: (_, __, signal) => {
      if (ready) return data;
      pending = signal;
      return new Promise(() => {});
    } });
    ready = false;
    const result = grant.stop(stop);
    assert.equal(pending.aborted, false);
    if (mode === 'abort') controller.abort();
    if (mode === 'cancel') grant.cancel();
    assert.deepEqual(await result, {});
    assert.equal(pending.aborted, true);
    assert.equal(grant.status(), mode === 'timeout' ? 'unavailable' : 'cancelled');
  }
  t.mock.timers.enable({ apis: ['Date'], now: 10000 });
  const expired = await arm({ until: 10001 });
  t.mock.timers.tick(1);
  assert.deepEqual(await expired.stop(stop), {});
  assert.equal(expired.status(), 'expired');
  assert.deepEqual(keys(), []);
});

test('the last check can still veto before commit and storage or read errors never become prompts', async t => {
  const { arm, db, keys } = host(t);
  const grant = await arm({ inspect: () => ({ ...intent, interrupted: db.isTransaction }) });
  assert.deepEqual(await grant.stop(stop), {});
  assert.deepEqual(keys(), []);
  for (const options of [{ read: () => { throw Error('secret'); } }, { signal: AbortSignal.abort() },
    { inspect: () => null }, { inspect: async () => intent }, { inspect: () => ({ ...intent, then() {} }) },
    { until: Date.now() }, { db: undefined }, { timeoutMs: 0 }])
    await assert.rejects(arm(options), { message: 'Request review unavailable' });
  const closing = await arm();
  db.close();
  assert.deepEqual(await closing.stop(stop), {});
});
