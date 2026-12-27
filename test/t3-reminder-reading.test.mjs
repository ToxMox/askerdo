import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { createT3ReminderReader } from '../integration/t3/rpc/reader.mjs';
import { reminderObservation, workerAssignment } from '../integration/t3/reminder-reading.mjs';
import { parentMonitor } from '../integration/t3/delegate-reminders.mjs';
import { agentPolicy, valuesOf } from '../server/verbs/profile-rules.mjs';
import { syntheticObservation } from '../integration/t3/lab/desktop.mjs';
import { event } from '../integration/t3/lab/sample.mjs';
import { workerReminders, takeReminder } from '../integration/t3/local-reminders.mjs';
import { join } from 'node:path';
import { freshBoard } from './helpers/board-db.mjs';
import { runVerb } from '../server/verbs/index.mjs';
import { tempDir } from './helpers/sandbox.mjs';
import { compactedCount, compactionEnd, freshnessCases, turnStart } from './helpers/usage-freshness.mjs';

const first = event.threadId;
const now = 1797040000000;
const iso = offset => new Date(now + offset).toISOString();
const cwd = process.cwd();
const ref = (driver, nativeId) => ({ driver, strength: 'strong', nativeId });
const active = { status: 'running', completedAt: null };

// The fields T3 v0.1.16 projects for a delegated child in its first run.
function projection(driver) {
  const codex = driver === 'codex';
  return {
    thread: { id: 'child', projectId: 'project', creationSource: 'mcp', createdBy: 'agent',
      lineage: { parentThreadId: 'parent', rootThreadId: 'parent', relationshipToParent: 'subagent' },
      activeProviderThreadId: 'leg', providerInstanceId: 'second', archivedAt: null, deletedAt: null },
    providerThreads: [{ id: 'leg', driver, providerInstanceId: 'second', providerSessionId: 'session',
      appThreadId: 'child', ownerNodeId: null, status: 'active', nativeThreadRef: ref(driver, 'native'),
      contextUsage: codex ? null : { usedTokens: 90000, maxTokens: 1000000 },
      // A decoded projection carries DateTime values rather than strings.
      updatedAt: { epochMilliseconds: now - 2000 } }],
    providerSessions: [{ id: 'session', driver, providerInstanceId: 'second', status: 'running', cwd }],
    runs: [{ ...active, id: 'run', threadId: 'child', ordinal: 1, providerThreadId: 'leg', activeAttemptId: 'attempt' }],
    attempts: [{ ...active, id: 'attempt', runId: 'run', providerThreadId: 'leg', nativeThreadId: 'native',
      providerTurnId: null }],
    providerTurns: [{ ...active, id: 'pt', providerThreadId: 'leg', runAttemptId: 'attempt', ordinal: 1,
      startedAt: iso(-45000), nativeTurnRef: codex ? ref('codex', 'turn') : null,
      ...(codex ? { tokenUsage: { usedTokens: 320000, maxTokens: 1000000, autoCompactThreshold: 400000,
        updatedAt: iso(-1000) } } : {}) }],
  };
}
const read = (p, extra) => {
  const seen = reminderObservation({ projection: p, threadId: 'child', projectId: 'project', parentThreadId: 'parent', cwd, now, ...extra });
  return seen?.waiting ? undefined : seen;
};

test('a Codex worker reads its running turn and an Antigravity worker its provider thread', () => {
  assert.deepEqual(read(projection('codex')), { provider: 'codex', nativeId: 'native', cwd, tokens: 320000,
    autoCompactAt: 400000, updatedAt: now - 1000, runId: 'run', compactedAt: 0 });
  assert.deepEqual(read(projection('antigravity')), { provider: 'antigravity', nativeId: 'native', cwd,
    tokens: 90000, updatedAt: now - 2000, runId: 'run', compactedAt: 0 });
});

test('anything but the current first running assignment reads nothing', () => {
  const cases = {
    'another parent': p => { p.thread.lineage.parentThreadId = 'other'; },
    'a provider-native child': p => { p.thread.creationSource = 'provider'; },
    'a provider without a reading': p => { p.providerThreads[0].driver = 'claudeAgent'; },
    'another checkout': p => { p.providerSessions[0].cwd = `${cwd}-other`; },
    'a later run': p => { p.runs.push({ ...p.runs[0], id: 'run-2', ordinal: 2 }); },
    'a finished turn': p => { Object.assign(p.providerTurns[0], { status: 'completed', completedAt: iso(-10) }); },
    'a report from before the turn': p => { p.providerTurns[0].tokenUsage.updatedAt = iso(-50000); },
    'a stale report': p => { p.providerTurns[0].startedAt = iso(-200000);
      p.providerTurns[0].tokenUsage.updatedAt = iso(-150000); },
    'a report from the future': p => { p.providerTurns[0].tokenUsage.updatedAt = iso(5000); },
    'no usage yet': p => { delete p.providerTurns[0].tokenUsage; },
  };
  for (const [name, change] of Object.entries(cases)) {
    const p = projection('codex');
    change(p);
    assert.equal(read(p), undefined, name);
  }
  const ag = projection('antigravity');
  ag.providerThreads[0].contextUsage = null;
  assert.equal(read(ag), undefined, 'Antigravity before its first usage update');
  assert.equal(read(projection('codex'), { now: Number.NaN }), undefined, 'no clock');
});

test('a worker in a separate worktree keeps its reminder through a long tool and can still escalate', async t => {
  let clock = now;
  const dir = tempDir('askerdo-t3-', t);
  const p = projection('codex');
  const worktree = p.thread.worktreePath = p.providerSessions[0].cwd = join(dir, 'worktree');
  const watcher = workerReminders({ dir, cwd, projectId: 'project', threadId: 'child', parentThreadId: 'parent',
    policy: { on: true, soft: 300000, hard: 350000, remind: 50000 }, current: () => true, now: () => clock });
  try {
    const event = { hook_event_name: 'PostToolUse', session_id: 'native', turn_id: 'turn', tool_use_id: 'call', cwd };
    const take = () => takeReminder(dir, { provider: 'codex', event, now: () => clock });
    assert.equal((await watcher.update(p)).queued, 'soft');
    clock += 150000;
    await watcher.update(p);
    assert.deepEqual(await take(), {});
    event.cwd = worktree;
    assert.ok((await take()).hookSpecificOutput?.additionalContext);
    await watcher.update(p);
    assert.deepEqual(await take(), {});
    Object.assign(p.providerTurns[0].tokenUsage, { usedTokens: 380000, updatedAt: new Date(clock).toISOString() });
    assert.equal((await watcher.update(p)).queued, 'hard');
    p.providerSessions[0].cwd = p.thread.worktreePath = cwd;
    await watcher.update(p);
    assert.deepEqual(await take(), {});
  } finally { watcher.close(); }
});

test('following a selected worker stops an outstanding read and ignores a late result', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dir = tempDir('askerdo-t3-', t);
  const p = projection('codex');
  const watcher = workerReminders({ dir, cwd, projectId: 'project', threadId: 'child', parentThreadId: 'parent',
    policy: { on: true, soft: 300000, hard: 350000, remind: 50000 }, current: () => true, now: () => now });
  const pending = Promise.withResolvers();
  const reads = [];
  assert.equal((await watcher.follow(signal => {
    reads.push(signal);
    return reads.length === 1 ? p : pending.promise;
  })).queued, 'soft');
  t.mock.timers.tick(30000);
  assert.equal(reads.length, 2);
  watcher.close();
  assert.ok(reads[1].aborted);
  pending.resolve(p);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(30000);
  assert.equal(reads.length, 2);
  const event = { hook_event_name: 'PostToolUse', session_id: 'native', turn_id: 'turn', tool_use_id: 'call', cwd };
  assert.deepEqual(await takeReminder(dir, { provider: 'codex', event, now: () => now }), {});
});

test('following a paired parent enrolls direct local workers once and drops their notices when stopped', async t => {
  const directory = tempDir('askerdo-t3-', t);
  const db = freshBoard(), selected = { ...event, cwd: directory };
  t.after(() => db.close());
  const call = (verb, input) => runVerb(db, verb, input, { pc: 'fixture' });
  const server = createServer((req, res) => res.end(JSON.stringify(req.url.includes('well-known') ?
    { environmentId: 'local', orchestrationProtocolVersion: 2 } :
    { authenticated: true, sessionMethod: 'bearer-access-token', permissions: ['orchestration:read'] })));
  await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const config = { url: 'http://127.0.0.1:' + server.address().port, token: 'synthetic' };
  const profile = set => call('profileDefine', { name: 'worker-test', set });
  await profile(['agent.on=on', 'agent.soft=300k']);
  await call('profileAdd', { record: 'default', name: 'worker-test' });
  const root = { ...syntheticObservation(selected), messages: [], turnItems: [] };
  root.thread.worktreePath = null;
  const scope = (threadId,providerThreadId) => ({ kind:'root_run', id:'scope', threadId, providerThreadId,
    cwd:directory, runId:'run', nodeId:'node', parentScopeId:null, ordinalWithinParent:0, advancesAppRunCount:true });
  const agent = { threadId: first, createdBy: 'agent', origin: 'app_owned', driver: 'codex',
    status: 'running', completedAt: null, prompt: 'private' };
  root.subagents = [{ ...agent, childThreadId: 'child' },
    { ...agent, childThreadId: 'other', driver: 'antigravity' },
    { ...agent, childThreadId: 'native-child', origin: 'provider_native' },
    { ...agent, childThreadId: 'workflow', workflow: {} },
    { ...agent, childThreadId: 'remote', remoteChild: {} },
    { ...agent, childThreadId: 'duplicate' }, { ...agent, childThreadId: 'duplicate' },
    { ...agent, childThreadId: 'elsewhere', threadId: 'wrong' }];
  const requests = [];
  let childOverride;
  function snapshot(id) {
    if (id === first) return root;
    const p = projection(id === 'child' ? 'codex' : 'antigravity');
    p.messages = p.turnItems = [];
    p.thread.worktreePath = null;
    p.thread.id = p.providerThreads[0].appThreadId = p.runs[0].threadId = id;
    p.thread.lineage.parentThreadId = p.thread.lineage.rootThreadId = first;
    p.providerSessions[0].cwd = directory;
    if (id === 'child') {
      p.providerSessions[0].cwd = process.cwd();
      p.runs[0].rootNodeId = 'node';
      p.checkpointScopes = [scope(id,'leg')];
      childOverride?.(p);
    }
    p.providerTurns[0].startedAt = new Date(Date.now() - 5000).toISOString();
    const usage = p.providerTurns[0].tokenUsage || p.providerThreads[0].contextUsage;
    usage.usedTokens = 320000;
    p.providerThreads[0].updatedAt = usage.updatedAt = new Date(Date.now() - 1000).toISOString();
    return p;
  }
  t.mock.method(globalThis, 'WebSocket', function () {
    const socket = new EventTarget();
    socket.close = () => {};
    socket.send = message => {
      const { id, payload } = JSON.parse(message);
      requests.push(payload.threadId);
      socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
        _tag: 'Exit', requestId: id, exit: { _tag: 'Success', value: !payload.fields.includes('subagents') && payload.threadId === first ?
          { ...root, subagents: [] } : snapshot(payload.threadId) },
      }) }));
    };
    queueMicrotask(() => socket.dispatchEvent(new Event('open')));
    return socket;
  });
  const child = createT3ReminderReader({ ...config, environmentId:'local', threadId:'child' });
  async function assignment(change) {
    childOverride = change;
    return workerAssignment({ projection:await child(), threadId:'child', parentThreadId:first,
      projectId:'project', cwd:directory, now:Date.now() });
  }
  for (const patch of [{ runId:'other' }, { nodeId:'other' }, { cwd:process.cwd() }]) {
    assert.equal(await assignment(p => {
      p.providerSessions[0].cwd = directory;
      Object.assign(p.checkpointScopes[0],patch);
    }), undefined);
  }
  const worktree = join(directory,'child-worktree');
  assert.equal((await assignment(p => {
    p.thread.worktreePath = p.checkpointScopes[0].cwd = worktree;
  })).cwd, worktree);
  childOverride = undefined;
  requests.length = 0;
  const monitor = parentMonitor({ source:config, selection:selected, dir:join(directory, 'reminders'), current:() => true, onClose() {},
    policy: async () => agentPolicy(valuesOf(await call('resolveSession', { cwd:directory }))) });
  await monitor.refresh();
  assert.equal(monitor.failures, 0);
  assert.equal(monitor.count, 2);
  await monitor.refresh();
  assert.deepEqual(requests, [first, 'child', 'other', first]);
  const take = () => takeReminder(join(directory, 'reminders'), { provider: 'codex', event: {
    hook_event_name: 'PostToolUse', session_id: 'native', turn_id: 'turn', tool_use_id: 'call', cwd: directory,
  } });
  assert.ok((await take()).hookSpecificOutput?.additionalContext);
  root.subagents[0].status = 'completed';
  await monitor.refresh();
  assert.equal(monitor.count, 1);
  await profile(['agent.on=off']);
  root.subagents.push({ ...agent, childThreadId: 'new' });
  await monitor.refresh();
  assert.ok(monitor.closed);
  assert.ok(!requests.includes('new'));
  assert.deepEqual(await takeReminder(join(directory, 'reminders'), { provider: 'antigravity', event: {
    hookEventName: 'PreInvocation', conversationId: 'native', rootConversationId: 'native',
    invocationNum: 1, initialNumSteps: 2, cwd: directory,
  } }), {});
});

// The reminder read through the real reader, with turn items it must not forward.
async function servedChild(t) {
  const server = createServer((req, res) => res.end(JSON.stringify(req.url.includes('well-known') ?
    { environmentId: 'local', orchestrationProtocolVersion: 2 } :
    { authenticated: true, sessionMethod: 'bearer-access-token', permissions: ['orchestration:read'] })));
  await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  let served;
  t.mock.method(globalThis, 'WebSocket', function () {
    const socket = new EventTarget();
    socket.close = () => {};
    socket.send = message => {
      const { id } = JSON.parse(message);
      socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
        _tag: 'Exit', requestId: id, exit: { _tag: 'Success', value: served } }) }));
    };
    queueMicrotask(() => socket.dispatchEvent(new Event('open')));
    return socket;
  });
  const read = createT3ReminderReader({ url: 'http://127.0.0.1:' + server.address().port, token: 'synthetic',
    environmentId: 'local', threadId: 'child' });
  return async p => { served = p; return read(); };
}

function compactable(driver, c, at) {
  const p = projection(driver);
  const turn = p.providerTurns[0];
  const iso = offset => new Date(at + offset).toISOString();
  Object.assign(p.runs[0], { rootNodeId: 'node', providerInstanceId: 'second' });
  Object.assign(p.thread, { worktreePath: null, forkedFrom: null });
  // The wire carries ISO strings.
  p.providerThreads[0].updatedAt = iso(-2000);
  p.nodes = [{ ...active, id: 'node', runId: 'run', threadId: 'child', kind: 'root_turn', parentNodeId: null, rootNodeId: 'node' }];
  p.turnItems = [];
  p.messages = [];
  p.checkpointScopes = [{ kind: 'root_run', id: 'scope', threadId: 'child', runId: 'run', nodeId: 'node', cwd,
    parentScopeId: null, providerThreadId: 'leg', ordinalWithinParent: 0, advancesAppRunCount: true }];
  Object.assign(turn, { nodeId: 'node', startedAt: iso(c.start ?? turnStart) });
  if (driver === 'codex') turn.tokenUsage = { usedTokens: c.tokens, maxTokens: 10000, updatedAt: iso(c.at) };
  else Object.assign(p.providerThreads[0], { contextUsage: { usedTokens: c.tokens, maxTokens: 10000 }, updatedAt: iso(c.at) });
  if (c.compacted) p.turnItems.push({ id: 'compact', type: 'compaction', status: 'completed', parentItemId: null,
    threadId: 'child', runId: 'run', nodeId: 'node', providerThreadId: 'leg', providerTurnId: 'pt', driver,
    nativeItemRef: { strength: 'strong', driver, nativeId: 'c1' }, beforeTokenCount: compactedCount,
    summary: 'PRIVATE summary', startedAt: iso(compactionEnd - 300), completedAt: iso(compactionEnd) });
  return p;
}

test('the worker reader applies the shared usage freshness table', async t => {
  const serve = await servedChild(t);
  for (const c of freshnessCases) for (const [driver, current] of Object.entries(c.drivers)) {
    const at = Date.now();
    const slice = await serve(compactable(driver, c, at));
    assert.doesNotMatch(JSON.stringify(slice), /PRIVATE|turnItems|summary/);
    assert.equal(slice.compactedAt, c.compacted ? at + compactionEnd : 0);
    const reading = read(slice, { now: Date.now() });
    assert.equal(reading?.tokens, current ? c.tokens : undefined, driver + ': ' + c.name);
  }
});

test('a worker waits through a carried count, keeps its watch through stale reports and starts a cycle after compaction', async t => {
  let clock = now;
  const dir = tempDir('askerdo-t3-', t);
  const heard = new Map();
  const policy = { on: true, soft: 300000, hard: 450000, remind: 50000 };
  const watch = () => workerReminders({ dir, cwd, projectId: 'project', threadId: 'child', parentThreadId: 'parent',
    policy, current: () => true, now: () => clock, heard });
  const event = { hookEventName: 'PreInvocation', conversationId: 'native', rootConversationId: 'native',
    invocationNum: 1, initialNumSteps: 2, cwd };
  const take = async () => !!(await takeReminder(dir, { provider: 'antigravity', event, now: () => clock })).injectSteps;
  const p = projection('antigravity');
  const leg = p.providerThreads[0];
  const start = Date.parse(p.providerTurns[0].startedAt);
  // The previous turn's count, carried at the turn start, opens nothing.
  Object.assign(leg, { contextUsage: { usedTokens: 320000, maxTokens: 1000000 }, updatedAt: { epochMilliseconds: start } });
  let watcher = watch();
  assert.equal(await watcher.update(p), undefined);
  assert.equal(await take(), false);
  // The first valid reading tells soft once.
  leg.updatedAt = { epochMilliseconds: start + 1 };
  assert.equal((await watcher.update(p)).queued, 'soft');
  assert.equal(await take(), true);
  // Past two minutes the watch stays and nothing repeats.
  clock += 150000;
  leg.updatedAt = { epochMilliseconds: start + 2 };
  assert.equal(await watcher.update(p), undefined);
  assert.equal(watcher.closed, false);
  // The replaced count republished after a compaction is no reading.
  p.compactedAt = clock - 10;
  p.compactedCounts = [320000];
  leg.updatedAt = { epochMilliseconds: clock - 5 };
  assert.equal(await watcher.update(p), undefined);
  assert.equal(await take(), false);
  // The new count starts a new cycle and tells soft again, once.
  leg.contextUsage.usedTokens = 310000;
  leg.updatedAt = { epochMilliseconds: clock - 4 };
  assert.equal((await watcher.update(p)).queued, 'soft');
  assert.equal(await take(), true);
  leg.updatedAt = { epochMilliseconds: clock - 3 };
  assert.equal((await watcher.update(p)).queued, null);
  // A reconnected watch keeps what was heard and the earlier compaction.
  watcher.close();
  watcher = watch();
  leg.updatedAt = { epochMilliseconds: clock - 2 };
  assert.equal((await watcher.update(p)).queued, null);
  assert.equal(await take(), false);
  leg.contextUsage.usedTokens = 460000;
  leg.updatedAt = { epochMilliseconds: clock - 1 };
  assert.equal((await watcher.update(p)).queued, 'hard');
  assert.equal(await take(), true);
  watcher.close();
});

// An unread notice measured before a compaction must not reach the worker
// after it, through a renewal, a limit change or a reconnect.
test('a compaction withdraws an unread warning and limits judge no replaced count', async t => {
  let clock = now;
  const dir = tempDir('askerdo-t3-', t);
  const heard = new Map();
  const policy = { on: true, soft: 300000, hard: 450000, remind: 50000 };
  const watch = () => workerReminders({ dir, cwd, projectId: 'project', threadId: 'child', parentThreadId: 'parent',
    policy, current: () => true, now: () => clock, heard });
  const event = { hookEventName: 'PreInvocation', conversationId: 'native', rootConversationId: 'native',
    invocationNum: 1, initialNumSteps: 2, cwd };
  const take = async () => (await takeReminder(dir, { provider: 'antigravity', event, now: () => clock })).injectSteps?.length ?? 0;
  const p = projection('antigravity');
  const leg = p.providerThreads[0];
  const at = ms => { leg.updatedAt = { epochMilliseconds: ms }; };
  leg.contextUsage = { usedTokens: 320000, maxTokens: 1000000 };
  let watcher = watch();
  // The first poll after compaction can already carry a new count. An
  // uncollected warning is not a request to restore the old wrap.
  at(clock - 1);
  assert.equal((await watcher.update(p)).queued, 'soft');
  clock += 1000;
  p.compactedAt = clock - 10;
  leg.contextUsage.usedTokens = 60000;
  at(clock - 5);
  assert.equal((await watcher.update(p)).queued, null);
  assert.equal(await take(), 0);
  clock += 4000;
  leg.contextUsage.usedTokens = 320000;
  // Heard soft at 320k, then 380k queues an unread reminder.
  at(clock - 3000);
  assert.equal((await watcher.update(p)).queued, 'soft');
  assert.equal(await take(), 1);
  clock += 1000;
  leg.contextUsage.usedTokens = 380000;
  at(clock - 1);
  assert.equal((await watcher.update(p)).queued, 'soft');
  // The worker compacts. The replaced count comes back with a new stamp.
  clock += 1000;
  Object.assign(p, { compactedAt: clock - 10, compactedCounts: [380000] });
  at(clock - 5);
  assert.equal(await watcher.update(p), undefined);
  assert.equal(await take(), 0, 'the pre-compaction reminder was withdrawn');
  // A lowered limit cannot judge the replaced count.
  assert.equal((await watcher.retune({ ...policy, soft: 200000, hard: 250000 })).queued, null);
  assert.equal(await take(), 0);
  // A reconnect before a fresh count opens nothing and repeats nothing.
  watcher.close();
  watcher = watch();
  clock += 1000;
  at(clock - 5);
  assert.equal(await watcher.update(p), undefined);
  assert.equal(await take(), 0);
  // The first fresh count starts the new cycle once, at the new limits.
  watcher.close();
  watcher = workerReminders({ dir, cwd, projectId: 'project', threadId: 'child', parentThreadId: 'parent',
    policy: { ...policy, soft: 200000, hard: 250000 }, current: () => true, now: () => clock, heard });
  leg.contextUsage.usedTokens = 210000;
  at(clock - 1);
  assert.equal((await watcher.update(p)).queued, 'soft');
  assert.equal(await take(), 1);
  at(clock);
  assert.equal((await watcher.update(p)).queued, null);
  assert.equal(await take(), 0);
  watcher.close();
});
