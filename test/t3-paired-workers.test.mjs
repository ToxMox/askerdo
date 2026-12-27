import assert from 'node:assert/strict';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import { pairedGuard } from '../integration/t3/paired-guard.mjs';
import { pairedWorkers } from '../integration/t3/paired-workers.mjs';
import { REMINDERS } from '../integration/t3/reminder-text.mjs';
import { ownerWorkers } from '../integration/t3/owner-events.mjs';
import { RULES_HEAD } from '../server/rules-block.mjs';
import { workerNotices } from '../integration/t3/worker-notices.mjs';
import { takeRules } from '../integration/t3/owner-hook.mjs';
import { tempDir } from './helpers/sandbox.mjs';
import { withBoardReader } from '../integration/t3/board-session.mjs';

const ref = (driver, nativeId) => ({ driver, strength: 'strong', nativeId });
const active = { status: 'running', completedAt: null };

// A T3 v0.1.16 delegated child in its first run, stamped against the real clock.
function child(id, driver, cwd, run = 'run') {
  const now = Date.now(), codex = driver === 'codex';
  return {
    thread: { id, projectId: 'project', creationSource: 'mcp', createdBy: 'agent',
      lineage: { parentThreadId: 'parent', rootThreadId: 'parent', relationshipToParent: 'subagent' },
      activeProviderThreadId: 'leg', providerInstanceId: 'one', archivedAt: null, deletedAt: null },
    providerThreads: [{ id: 'leg', driver, providerInstanceId: 'one', providerSessionId: 'session',
      appThreadId: id, ownerNodeId: null, status: 'active', nativeThreadRef: ref(driver, id + '-native'),
      contextUsage: codex ? null : { usedTokens: 9000 }, updatedAt: new Date(now - 500).toISOString() }],
    providerSessions: [{ id: 'session', driver, providerInstanceId: 'one', status: 'running', cwd }],
    runs: [{ ...active, id: run, threadId: id, ordinal: 1, providerThreadId: 'leg', activeAttemptId: 'attempt' }],
    attempts: [{ ...active, id: 'attempt', runId: run, providerThreadId: 'leg', nativeThreadId: id + '-native' }],
    providerTurns: [{ ...active, id: 'turn', providerThreadId: 'leg', runAttemptId: 'attempt',
      startedAt: new Date(now - 5000).toISOString(),
      // The first tool callback can precede the first usage report.
    }],
  };
}

function harness(t, { brief = (role, tasks, driver) => `Brief for ${role} on ${tasks.join(',')} by ${driver}` } = {}) {
  const cwd = tempDir('askerdo-t3-', t);
  const children = new Map();
  const calls = { rules: 0 };
  const seen = { environmentId: 'lab', projectId: 'project', threadId: 'parent', cwd };
  let offset = 0;
  const make = () => pairedWorkers({ directory: cwd, seen, current: () => true, now:() => Date.now()+offset,
    readChild: async id => children.get(id),
    rules: async (role, tasks, driver) => { calls.rules++; return brief(role, tasks, driver); } });
  const codex = (id, tool, signal) => takeRules(cwd, { provider: 'codex', signal, event: { cwd, hook_event_name: 'PostToolUse',
    session_id: id + '-native', turn_id: 'one', tool_use_id: tool } })
    .then(r => r.hookSpecificOutput?.additionalContext);
  const agy = id => takeRules(cwd, { provider: 'antigravity', event: { cwd, hookEventName: 'PreInvocation',
    conversationId: id + '-native', invocationNum: 2, initialNumSteps: 0 } })
    .then(r => r.injectSteps?.[0]?.systemMessage?.systemMessage);
  return { cwd, children, calls, make, codex, agy, advance(ms) { offset += ms; } };
}

test('each direct Codex and Antigravity worker gets its brief once, whatever the refreshes and races', async t => {
  const h = harness(t);
  h.children.set('a', child('a', 'codex', h.cwd));
  h.children.set('b', child('b', 'antigravity', h.cwd));
  h.children.set('c', child('c', 'claudeAgent', h.cwd));
  const paired = await h.make();
  t.after(paired.close);
  const rows = [
    { threadId: 'a', driver: 'codex', role: 'implement', tasks: ['T-1'], id: 'd1' },
    { threadId: 'b', driver: 'antigravity', role: 'review', tasks: ['T-2'], id: 'd2' },
    { threadId: 'c', driver: 'claudeAgent', role: 'implement', tasks: [], id: 'd3' },
  ];
  await Promise.all([paired.update(rows), paired.update(rows)]);
  assert.equal(paired.bound, 2);
  const codex = (await Promise.all([h.codex('a', 'x'), h.codex('a', 'y')])).filter(Boolean);
  assert.equal(codex.length, 1);
  assert.match(codex[0], /implement on T-1/);
  assert.match(await h.agy('b'), /review on T-2/);
  await paired.update(rows);
  await paired.update(rows.slice(1));
  await paired.update(rows);
  assert.equal(await h.codex('a', 'z'), undefined);
  assert.equal(await h.agy('b'), undefined);
  assert.equal(await h.codex('c', 'z'), undefined);
  const next = child('a', 'codex', h.cwd, 'followup');
  Object.assign(next.runs[0], { ordinal:2, delegatedTaskId:'second' });
  next.runs.unshift({id:'prior', ordinal:1, status:'completed'});
  h.children.set('a',next);
  const followup = { ...rows[0], id:'later', nodeId:'wrong', role:'design' };
  await paired.update([followup]);
  assert.equal(paired.bound,0);
  await paired.update([{...followup,nodeId:'second'}]);
  assert.match(await h.codex('a','next'),/design/);
  paired.close();
});

test('briefs coexist with a guard and stay quiet on disabled rules or a changed run', async t => {
  let enabled = false;
  const h = harness(t, { brief: role => enabled ? 'Brief for ' + role : undefined });
  h.children.set('a', child('a', 'codex', h.cwd));
  h.children.set('g', child('g', 'codex', h.cwd));
  const guard = await workerNotices(h.cwd, Date.now() + 60_000, () => true);
  t.after(guard.close);
  guard.bind({ provider: 'codex', nativeId: 'g-native', cwd: h.cwd }, () => 'Guard reminder');
  const paired = await h.make();
  t.after(paired.close);
  const rows = [{ threadId: 'a', driver: 'codex', role: 'implement', tasks: [], id: 'd1' },
    { threadId: 'g', driver: 'codex', role: 'implement', tasks: [], id: 'd2' }];
  await paired.update(rows);
  assert.equal(paired.bound, 0, 'disabled rules hold no slot');
  enabled = true;
  const reads = h.calls.rules;
  await paired.update(rows);
  assert.equal(h.calls.rules,reads);
  h.advance(61_000);
  await paired.update(rows);
  assert.equal(paired.bound, 2);
  const both = await h.codex('g','x');
  assert.match(both,/Brief for implement/);
  assert.match(both,/Guard reminder/);
  assert.doesNotMatch(await h.codex('g','y'),/Brief/);
  h.children.set('a', child('a', 'codex', h.cwd, 'later'));
  assert.equal(await h.codex('a', 'x'), undefined);
  assert.equal(paired.bound, 0);
  paired.close();
});

test('a callback disconnected during the lease check can collect its brief at the next tool', async t => {
  const waiting = Promise.withResolvers(), resume = Promise.withResolvers();
  let slow = false;
  const h = harness(t,{ brief:async () => {
    if (slow) { waiting.resolve(); await resume.promise; }
    return 'Checked brief';
  } });
  h.children.set('a',child('a','codex',h.cwd));
  const paired = await h.make();
  t.after(paired.close);
  await paired.update([{id:'once',threadId:'a',role:'test',tasks:[],driver:'codex'}]);
  slow = true;
  const control = new AbortController();
  const first = h.codex('a','x',control.signal);
  await waiting.promise;
  control.abort();
  assert.equal(await first,undefined);
  await new Promise(resolve => setTimeout(resolve,30));
  resume.resolve();
  assert.match(await h.codex('a','y'),/Checked/);
  assert.equal(await h.codex('a','z'),undefined);
});

test('a just launched worker whose first read has no running turn binds once the turn starts, without another update', async t => {
  const h = harness(t);
  const reads = new Map();
  for (const id of ['a', 'b']) {
    const full = child(id, 'codex', h.cwd);
    // The child's first read precedes its native turn.
    h.children.set(id, { ...full, providerTurns: [] });
    reads.set(id, full);
  }
  const paired = await h.make();
  t.after(paired.close);
  const at = Date.now();
  const rows = [{ threadId: 'a', driver: 'codex', role: 'implement', tasks: [], id: 'd1', at },
    { threadId: 'b', driver: 'codex', role: 'implement', tasks: [], id: 'd2', at }];
  await paired.update(rows);
  assert.equal(paired.bound, 0);
  // Row b leaves before its turn shows: it must not come back.
  await paired.update(rows.slice(0, 1));
  h.children.set('a', reads.get('a'));
  h.children.set('b', reads.get('b'));
  const until = Date.now() + 5000;
  while (paired.bound === 0 && Date.now() < until) await new Promise(r => setTimeout(r, 25));
  assert.equal(paired.bound, 1);
  assert.match(await h.codex('a', 'x'), /implement/);
  assert.equal(await h.codex('b', 'x'), undefined);
  assert.equal(await h.codex('a', 'y'), undefined);
});

// The parent a paired owner read sees: real dispatch rows, turned into assignments
// by the same code the helper runs.
function parentRead(cwd, dispatches) {
  const at = new Date(Date.now() - 2000).toISOString();
  const thread = { id: 'parent', projectId: 'project', activeProviderThreadId: 'root-leg', providerInstanceId: 'one',
    rollbackRequestId: null };
  const runs = [{ id: 'root-run', threadId: 'parent', rootNodeId: 'main', providerThreadId: 'root-leg', providerInstanceId: 'one' }];
  const nodes = [], subagents = [];
  for (const { id, driver, prompt = 'T-1 Count the sample.', linked } of dispatches) {
    nodes.push({ id, threadId: 'parent', kind: 'subagent', runId: 'root-run', rootNodeId: 'main', parentNodeId: 'main' });
    subagents.push({ id, threadId: 'parent', runId: 'root-run', parentNodeId: 'main', origin: 'app_owned', createdBy: 'agent',
      driver, status: 'running', startedAt: at, completedAt: null, prompt, childThreadId: linked ? null : id,
      ...(linked && { remoteChild: { environmentId: 'far', threadId: id, runId: 'far-run', label: 'Studio' } }) });
  }
  const assignments = [];
  ownerWorkers({ thread, runs, nodes, subagents }, assignments);
  return assignments;
}

test('a paired guard reads only assigned workers and withdraws what an ended assignment, lease or setting leaves unread', async t => {
  // The monitor reads its workers every three seconds. More often shows the same order sooner.
  const later = globalThis.setTimeout;
  globalThis.setTimeout = (run, ms, ...rest) => later(run, ms === 3000 ? 60 : ms, ...rest);
  t.after(() => { globalThis.setTimeout = later; });
  const h = harness(t);
  const seen = { environmentId: 'lab', projectId: 'project', threadId: 'parent', cwd: h.cwd, provider: 'codex', nativeId: 'parent-native' };
  const report = (id, driver, tokens) => {
    const row = child(id, driver, h.cwd);
    // Stamped on the mocked clock, as T3 would stamp it.
    const usage = { usedTokens: tokens, updatedAt: new Date(Date.now()).toISOString() };
    if (driver === 'codex') row.providerTurns[0].tokenUsage = usage;
    else Object.assign(row.providerThreads[0], { contextUsage: usage, updatedAt: usage.updatedAt });
    h.children.set(id, row);
  };
  const limits = { on: false, soft: 300000, hard: 450000, remind: 25000, strategy: 'handoff' };
  const heard = new Map(), read = [];
  let offset = 0, slow = true, lease = true, skip = 0;
  // The monitor checks its limits on the process clock every 30 seconds.
  const clock = Date.now;
  t.mock.method(Date, 'now', () => clock() + skip);
  const open = () => {
    const guard = pairedGuard({ directory: h.cwd, seen, heard, current: () => true, now: () => Date.now() + offset,
      policy: async () => { if (!lease) throw new Error('Track assignment changed'); return { ...limits }; },
      reads: { async worker(id, row, signal) {
        assert.ok(row.threadId === id && signal instanceof AbortSignal);
        read.push(id);
        if (slow) { slow = false; throw Object.assign(new Error('Slow'), { code: 'T3_OFFLINE' }); }
        return h.children.get(id);
      } } });
    t.after(guard.close);
    return guard;
  };
  const all = parentRead(h.cwd, [{ id: 'a', driver: 'codex' }, { id: 'b', driver: 'antigravity' },
    { id: 'briefed', driver: 'codex', prompt: RULES_HEAD + '\nT-1 Count the sample.' },
    { id: 'far', driver: 'codex', linked: true }, { id: 'claude', driver: 'claudeAgent' }]);
  const rows = all.filter(r => !r.prepared);
  assert.deepEqual(rows.map(r => r.threadId).sort(), ['a', 'b', 'claude']);
  assert.deepEqual(all.filter(r => r.prepared).map(r => r.threadId), ['briefed']);
  for (const [id, driver] of [['a', 'codex'], ['b', 'antigravity'], ['briefed', 'codex']]) report(id, driver, 320000);

  let guard = open();
  await guard.update(rows);
  await guard.update([]);
  assert.deepEqual(read, [], 'an off guard or no assignment reads no worker');
  limits.on = true;
  await guard.update(rows);
  assert.equal(guard.count, 0, 'it waits before asking again');
  offset = 31000;
  await guard.update(all);
  assert.equal(guard.count, 3, 'one slow read does not end the watch');
  assert.deepEqual([...new Set(read)].sort(), ['a', 'b', 'briefed'], 'only assigned Codex and Antigravity children are read');
  assert.equal(await h.codex('briefed', 'x'), REMINDERS.soft);
  await guard.update(rows);
  assert.equal(guard.count, 2);
  assert.equal(await h.codex('a', 'x'), REMINDERS.soft);
  assert.equal(await h.codex('a', 'y'), undefined);

  // The sibling's assignment ends with its notice unread.
  await guard.update(rows.filter(r => r.threadId === 'a'));
  assert.equal(guard.count, 1);
  assert.equal(await h.agy('b'), undefined);
  // Back on the next owner read, it is told once, as nobody heard it before.
  const reads = id => read.filter(x => x === id).length, settled = reads('b');
  await guard.update(rows);
  for (let i = 0; i < 200 && reads('b') === settled; i++) await new Promise(r => setTimeout(r, 30));
  await new Promise(r => setTimeout(r, 100));
  assert.equal(await h.agy('b'), REMINDERS.soft);

  // T3 drops and returns. Only a new mark is news, and an unread one is offered again.
  guard.close();
  guard = open();
  await guard.update(rows);
  assert.equal(await h.codex('a', 'z'), undefined);
  guard.close();
  report('a', 'codex', 460000);
  for (let i = 0; i < 2; i++) { guard = open(); await guard.update(rows); if (!i) guard.close(); }
  assert.equal(await h.codex('a', 'hard'), REMINDERS.hard);

  // A changed lease ends the watch at the next limit check and withdraws the unread notice.
  report('a', 'codex', 500000);
  report('b', 'antigravity', 470000);
  for (let i = 0, from = reads('a'); i < 200 && reads('a') < from + 2; i++) await new Promise(r => setTimeout(r, 30));
  lease = false;
  skip = 31000;
  for (let i = 0; i < 200 && guard.count; i++) await new Promise(r => setTimeout(r, 30));
  const before = read.length;
  assert.deepEqual([await h.codex('a', 'lease'), await h.agy('b')], [undefined, undefined]);
  await new Promise(r => setTimeout(r, 200));
  assert.equal(read.length, before, 'nothing is read after the lease changed');

  // The channel lapses under a long worker and is opened again around it.
  lease = true;
  offset = 0;
  skip = 0;
  guard.close();
  guard = open();
  await guard.update(rows);
  skip = 14 * 60000;
  report('a', 'codex', 530000);
  for (let i = 0; i < 10 && guard.count; i++) await new Promise(r => setTimeout(r, 50));
  skip = 16 * 60000;
  assert.equal(await h.codex('a', 'later'), REMINDERS.hard);
});

// The installed-style channel: the paired guard, real worker notices and the
// owner hook's client. A warning measured before a compaction never arrives.
test('a paired guard withdraws a warning a compaction made stale and starts one new cycle', async t => {
  const h = harness(t);
  const seen = { environmentId: 'lab', projectId: 'project', threadId: 'parent', cwd: h.cwd, provider: 'codex',
    nativeId: 'parent-native', providerThreadId: 'root-leg', instance: 'one' };
  const rows = parentRead(h.cwd, [{ id: 'a', driver: 'antigravity' }]);
  const row = child('a', 'antigravity', h.cwd);
  h.children.set('a', row);
  const leg = row.providerThreads[0];
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  // The worker slice carries the compaction time and the count it replaced.
  const report = (tokens, extra = {}) => Object.assign(row, extra, leg.contextUsage = { usedTokens: tokens, maxTokens: 1000000 },
    { providerThreads: [Object.assign(leg, { updatedAt: new Date(clock - 5).toISOString() })] });
  const limits = { on: true, soft: 300000, hard: 450000, remind: 50000, strategy: 'handoff' };
  const heard = new Map();
  const open = async () => {
    const guard = pairedGuard({ directory: h.cwd, seen, heard, current: () => true, policy: async () => ({ ...limits }),
      reads: { worker: async id => h.children.get(id) } });
    t.after(guard.close);
    await guard.update(rows);
    return guard;
  };
  // The monitor and its watch each read again on their own three-second timers.
  const step = async ms => {
    clock += ms;
    for (let i = 0; i < 2; i++) {
      t.mock.timers.tick(3000);
      for (let j = 0; j < 20; j++) await new Promise(r => setImmediate(r));
    }
  };
  report(320000);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let guard = await open();
  assert.equal(guard.count, 1);
  assert.equal(await h.agy('a'), REMINDERS.soft);
  // A later mark is queued and left unread. Then the worker compacts and
  // T3 republishes the replaced count with a new stamp.
  report(380000);
  await step(3000);
  report(380000, { compactedAt: clock - 10, compactedCounts: [380000] });
  await step(3000);
  assert.equal(await h.agy('a'), undefined, 'the pre-compaction warning was withdrawn');
  // Lower limits, read on the monitor's next policy check, judge no replaced count.
  limits.soft = 200000;
  limits.hard = 250000;
  await step(31000);
  assert.equal(guard.count, 1);
  assert.equal(await h.agy('a'), undefined);
  // A long wait on the same stamp keeps the watch and tells nothing.
  await step(150000);
  assert.equal(guard.count, 1);
  assert.equal(await h.agy('a'), undefined);
  // A reconnect before a fresh count opens nothing.
  guard.close();
  report(380000, { compactedAt: row.compactedAt, compactedCounts: [380000] });
  guard = await open();
  assert.equal(await h.agy('a'), undefined);
  // The first fresh count starts the new cycle once, at the new limits.
  report(210000);
  await step(3000);
  assert.equal(await h.agy('a'), REMINDERS.soft);
  report(215000);
  await step(3000);
  assert.equal(await h.agy('a'), undefined);
  // History stays: past the new hard floor is news, once.
  report(260000);
  await step(3000);
  assert.equal(await h.agy('a'), REMINDERS.hard);
  assert.equal(await h.agy('a'), undefined);
  guard.close();
});

// Worker reads can fail while the parent roster still answers. A watch they
// end resumes for the same run only, and repeats nothing the worker heard.
test('a paired guard resumes a watch lost to failed worker reads, for the same run only', async t => {
  const h = harness(t);
  const seen = { environmentId: 'lab', projectId: 'project', threadId: 'parent', cwd: h.cwd, provider: 'codex',
    nativeId: 'parent-native', providerThreadId: 'root-leg', instance: 'one' };
  const rows = parentRead(h.cwd, [{ id: 'a', driver: 'codex' }]);
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  const report = (tokens, run = 'run') => {
    const row = child('a', 'codex', h.cwd, run);
    row.providerTurns[0].tokenUsage = { usedTokens: tokens, updatedAt: new Date(clock - 5).toISOString() };
    h.children.set('a', row);
  };
  let failing = 0, workerReads = 0;
  const guard = pairedGuard({ directory: h.cwd, seen, heard: new Map(), current: () => true,
    policy: async () => ({ on: true, soft: 300000, hard: 450000, remind: 50000, strategy: 'handoff' }),
    reads: { worker: async id => {
      workerReads++;
      if (failing > 0) { failing--; throw Object.assign(new Error('Slow'), { code: 'T3_OFFLINE' }); }
      return h.children.get(id);
    } } });
  t.after(guard.close);
  const settle = async () => { for (let j = 0; j < 30; j++) await new Promise(r => setImmediate(r)); };
  // Each tick runs the monitor's and the watch's three-second reads, and the one-second retry pauses.
  const step = async () => { clock += 3000; for (const ms of [1000, 1000, 1000]) { t.mock.timers.tick(ms); await settle(); } };
  // The guard's retry pause is a named builtin import, so the mock reaches it only once synced.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  syncBuiltinESMExports();
  t.after(() => { t.mock.timers.reset(); syncBuiltinESMExports(); });
  report(320000);
  await guard.update(rows);
  assert.equal(await h.codex('a', 'one'), REMINDERS.soft);
  // A burst longer than the three tries ends the watch. The roster still lists the worker.
  failing = 7;
  for (let i = 0; i < 6 && failing; i++) await step();
  assert.equal(failing, 0);
  const lost = workerReads;
  report(330000);
  for (let i = 0; i < 4; i++) await step();
  assert.ok(workerReads > lost, 'the watch resumed reading');
  assert.equal(guard.count, 1);
  assert.equal(await h.codex('a', 'two'), undefined, 'a heard soft is not repeated');
  report(460000);
  await step();
  assert.equal(await h.codex('a', 'three'), REMINDERS.hard);
  // After another lost watch, a different run under the same listing is not taken on.
  failing = 7;
  for (let i = 0; i < 6 && failing; i++) await step();
  report(500000, 'run-2');
  for (let i = 0; i < 4; i++) await step();
  assert.equal(guard.count, 0);
  assert.equal(await h.codex('a', 'four'), undefined);
  guard.close();
});

// The installed-style channel with overlapping workers: real pairedGuard,
// worker notices and the hook client, through outages, a replaced run and a compaction.
test('a paired guard keeps siblings apart through worker and parent outages, a replaced run and a compaction', async t => {
  const h = harness(t);
  const seen = { environmentId: 'lab', projectId: 'project', threadId: 'parent', cwd: h.cwd, provider: 'codex',
    nativeId: 'parent-native', providerThreadId: 'root-leg', instance: 'one' };
  const rows = parentRead(h.cwd, [{ id: 'a', driver: 'codex' }, { id: 'b', driver: 'antigravity' }]);
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  // a is Codex, b is Antigravity. Each report is a fresh measurement.
  const report = (id, tokens, { run = 'run', ...extra } = {}) => {
    const row = child(id, id === 'a' ? 'codex' : 'antigravity', h.cwd, run);
    clock += 10;
    const at = new Date(clock - 5).toISOString();
    if (id === 'a') row.providerTurns[0].tokenUsage = { usedTokens: tokens, updatedAt: at };
    else Object.assign(row.providerThreads[0], { contextUsage: { usedTokens: tokens, maxTokens: 1000000 }, updatedAt: at });
    h.children.set(id, Object.assign(row, extra));
  };
  const down = { a: 0 };
  const offline = () => Object.assign(new Error('Offline'), { code: 'T3_OFFLINE' });
  const guard = pairedGuard({ directory: h.cwd, seen, heard: new Map(), current: () => true,
    policy: async () => ({ on: true, soft: 300000, hard: 450000, remind: 50000, strategy: 'handoff' }),
    reads: {
      worker: async id => { if (id === 'a' && down.a > 0) { down.a--; throw offline(); } return h.children.get(id); },
    } });
  t.after(guard.close);
  const settle = async () => { for (let j = 0; j < 30; j++) await new Promise(r => setImmediate(r)); };
  const step = async (n = 1) => {
    for (let i = 0; i < n; i++) { clock += 3000; for (let k = 0; k < 3; k++) { t.mock.timers.tick(1000); await settle(); } }
  };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  syncBuiltinESMExports();
  t.after(() => { t.mock.timers.reset(); syncBuiltinESMExports(); });
  report('a', 320000);
  report('b', 320000);
  await guard.update(rows);
  assert.equal(guard.count, 2);
  assert.equal(await h.codex('a', 'one'), REMINDERS.soft);
  assert.equal(await h.agy('b'), REMINDERS.soft);

  // a's reads fail past the retries while b crosses hard: b is told on time.
  down.a = 7;
  report('b', 460000);
  await step();
  assert.equal(await h.agy('b'), REMINDERS.hard);
  await step(6);
  assert.equal(down.a, 0);
  // a's watch comes back for its run and repeats nothing it heard.
  report('a', 330000);
  await step(3);
  assert.equal(guard.count, 2);
  assert.equal(await h.codex('a', 'two'), undefined);

  // A compaction withdraws a's unread hard warning. b's history is untouched.
  report('a', 460000);
  await step();
  const compactedAt = clock - 1000;
  h.children.get('a').compactedAt = compactedAt;
  h.children.get('a').providerTurns[0].tokenUsage.updatedAt = new Date(compactedAt - 1000).toISOString();
  await step();
  assert.equal(await h.codex('a', 'three'), undefined, 'the pre-compaction warning was withdrawn');
  assert.equal(await h.agy('b'), undefined);
  // The first fresh count restores the wrap a lost to its compaction, once.
  report('a', 200000, { compactedAt });
  await step();
  assert.equal(await h.codex('a', 'restored'), REMINDERS.soft);
  assert.equal(await h.codex('a', 'again'), undefined);

  // On losing the parent snapshot the helper drops all assignments.
  await guard.update([]);
  await step(2);
  assert.equal(guard.count, 0);
  clock += 31000;
  report('a', 210000, { compactedAt });
  report('b', 470000);
  await guard.update(rows);
  assert.equal(guard.count, 2);
  assert.equal(await h.codex('a', 'four'), undefined);
  assert.equal(await h.agy('b'), undefined);

  // a's new cycle queues soft, unread. A run replacing a under the same
  // listing gets none of it, and b keeps its watch.
  report('a', 320000, { compactedAt });
  await step();
  report('a', 320000, { run: 'run-2' });
  await step(2);
  assert.equal(await h.codex('a', 'five'), undefined, 'a new run takes no predecessor warning');
  assert.equal(guard.count, 1);
  report('b', 520000);
  await step();
  assert.equal(guard.count, 1);
  guard.close();
});

// The guard as the helper runs it: through the owner's rotating read grant,
// with a stand-in grant CLI, owner read and child read underneath.
test('a paired guard follows only eligible assignments through grant rotation, replacement, cancellation and a failed renewal', async t => {
  const h = harness(t);
  const seen = { environmentId: 'lab', projectId: 'project', threadId: 'parent', cwd: h.cwd, provider: 'codex', nativeId: 'parent-native' };
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  const report = (id, driver, tokens, run = 'run') => {
    clock += 10;
    const row = child(id, driver, h.cwd, run);
    const usage = { usedTokens: tokens, updatedAt: new Date(clock - 5).toISOString() };
    if (driver === 'codex') row.providerTurns[0].tokenUsage = usage;
    else Object.assign(row.providerThreads[0], { contextUsage: usage, updatedAt: usage.updatedAt });
    h.children.set(id, row);
  };
  // One live grant at a time, each single-scope, issued only through the CLI.
  let grants = [], issued = 0, refuse = false;
  const cli = async (action, ...args) => {
    if (action === 'list') return JSON.stringify(grants);
    if (action === 'revoke') { grants = grants.filter(g => g.sessionId !== args[0]); return ''; }
    assert.equal(action, 'issue');
    assert.deepEqual(args.slice(0, 4), ['--ttl', '15m', '--scope', 'orchestration:read']);
    assert.ok(grants.length <= 1);
    if (refuse) throw new Error('Issue refused');
    const grant = { method: 'bearer-access-token', scopes: ['orchestration:read'], token: 'token-' + issued,
      sessionId: 'grant-' + issued++, expiresAt: new Date(clock + 15 * 60000).toISOString(),
      client: { label: args[args.indexOf('--label') + 1] } };
    grants.push(grant);
    return JSON.stringify(grant);
  };
  let dispatches = [{ id: 'a', driver: 'codex' }, { id: 'p', driver: 'antigravity', prompt: RULES_HEAD + '\nT-1 Count.' },
    { id: 'claude', driver: 'claudeAgent' }, { id: 'far', driver: 'codex', linked: true }];
  let rename = {};
  const startedAt = clock - 2000;
  const ownerReads = [], childReads = [];
  let hang;
  const ownerReader = access => async () => {
    ownerReads.push(access.token);
    // T3 keeps a dispatch's start time, so each read lists the same row.
    const assignments = parentRead(h.cwd, dispatches).map(r => ({ ...r, at: startedAt, ...(rename[r.threadId] && { id: rename[r.threadId] }) }));
    return { assignments };
  };
  const childReader = access => async signal => {
    assert.equal(access.timeoutMs, 2000);
    childReads.push([access.threadId, access.token]);
    if (hang && access.threadId === 'a') await new Promise((_, reject) => {
      hang.resolve();
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    return h.children.get(access.threadId);
  };
  const settle = async () => { for (let j = 0; j < 30; j++) await new Promise(r => setImmediate(r)); };
  const step = async (n = 1) => {
    for (let i = 0; i < n; i++) { clock += 3000; for (let k = 0; k < 3; k++) { t.mock.timers.tick(1000); await settle(); } }
  };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  syncBuiltinESMExports();
  t.after(() => { t.mock.timers.reset(); syncBuiltinESMExports(); });
  const policy = async () => ({ on: true, soft: 300000, hard: 450000, remind: 50000, strategy: 'handoff' });
  const heard = new Map();
  let owned = true;
  await withBoardReader({ cli, endpoint: () => 'ws://127.0.0.1:9/never', selection: { environmentId: 'lab', threadId: 'parent' },
    signal: new AbortController().signal, ownerReader, childReader }, async (read, owner) => {
    const open = () => {
      const guard = pairedGuard({ directory: h.cwd, seen, reads: owner.guard, policy, heard, current: () => owned });
      t.after(guard.close);
      return guard;
    };
    // The helper's pass: one owner read, then the guard with that read's rows.
    const pass = async guard => { const { assignments } = await owner(); await guard.update(assignments); return assignments; };
    for (const [id, driver] of [['a', 'codex'], ['p', 'antigravity'], ['claude', 'claudeAgent']]) report(id, driver, 320000);
    let guard = open();
    const rows = await pass(guard);
    assert.deepEqual(rows.map(r => [r.threadId, !!r.prepared]).sort(), [['a', false], ['claude', false], ['p', true]]);
    assert.equal(guard.count, 2);
    assert.equal(await h.codex('a', 'one'), REMINDERS.soft);
    assert.equal(await h.agy('p'), REMINDERS.soft, 'a prepared dispatch is guarded');
    // The brief reader can serve Claude, but the guard reader must refuse it.
    await assert.rejects(owner.guard.worker('claude', rows.find(r => r.threadId === 'claude'), new AbortController().signal));
    // A row the latest owner read does not hold is never read.
    await guard.update([...rows, { ...rows[0], threadId: 'stray', id: 'stray' }]);
    await step(2);
    assert.deepEqual([...new Set(childReads.map(([id]) => id))].sort(), ['a', 'p']);

    // Near the grant's end the next read renews it once, and the old one is revoked.
    clock += 13.5 * 60000;
    report('a', 'codex', 330000);
    report('p', 'antigravity', 330000);
    await pass(guard);
    await step(2);
    assert.equal(issued, 2);
    assert.deepEqual(grants.map(g => g.sessionId), ['grant-1']);
    assert.ok(childReads.at(-1)[1] === 'token-1');
    // The notice channel was opened again around both workers.
    report('a', 'codex', 460000);
    await step(2);
    assert.equal(await h.codex('a', 'two'), REMINDERS.hard);
    assert.equal(await h.agy('p'), undefined);

    // p's hard notice waits unread. A new dispatch takes over its thread.
    report('p', 'antigravity', 460000);
    await step();
    rename = { p: 'p-next' };
    report('p', 'antigravity', 100000, 'run-2');
    await pass(guard);
    await step(2);
    assert.equal(await h.agy('p'), undefined, 'a replacement takes no earlier warning');
    assert.equal(guard.count, 2);

    // Closing mid-read cancels it, and the owner's next read is not held up.
    hang = Promise.withResolvers();
    const waiting = hang.promise;
    await step();
    await waiting;
    guard.close();
    await settle();
    hang = undefined;
    assert.ok((await owner()).assignments.length);

    // A lost lease stops a new guard before it reads any child.
    owned = false;
    const before = childReads.length;
    guard = open();
    await pass(guard);
    await step(2);
    assert.equal(childReads.length, before);
    owned = true;

    // A failed renewal fails the read. The guard never asks for a grant of its own.
    // p's new run has an unread soft notice when access ends. It is withdrawn.
    guard = open();
    report('p', 'antigravity', 320000, 'run-2');
    await pass(guard);
    await step();
    clock += 13.5 * 60000;
    refuse = true;
    await step(4);
    await assert.rejects(owner(), /ended|unavailable/);
    await step(4);
    assert.equal(issued, 2);
    assert.equal(await h.agy('p'), undefined);
    guard.close();
  });
  assert.deepEqual(grants, [], 'the grant is revoked at the end');
  // Six passes and a check of the old grant at each of the two renewals. The guard made no owner read of its own.
  assert.equal(ownerReads.length, 8);
});
