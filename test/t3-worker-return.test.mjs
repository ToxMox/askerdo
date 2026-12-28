import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { boardCall, startBoard } from '../lib/board-call.mjs';
import { readDelegateBrief } from '../lib/delegate-guard.mjs';
import { openCompanion } from '../integration/t3/companion.mjs';
import { companionBoard } from '../integration/t3/companion-replies.mjs';
import { sessionFor } from '../integration/t3/identity.mjs';
import { choice } from '../integration/t3/lab/sample.mjs';
import { unrecordedFollowUp } from '../integration/t3/linked-return.mjs';
import { dispatchedTasks, ownerWorkers, sentWorkers } from '../integration/t3/owner-events.mjs';
import { takeRules } from '../integration/t3/owner-hook.mjs';
import { NO_ASKERDO } from '../lib/t3-machines.mjs';
import { linkedSends } from '../integration/t3/linked-sends.mjs';
import { linkedKey, linkedWaits, waitOf } from '../integration/t3/worker-waits.mjs';
import { runNode } from './helpers/run-node.mjs';
import { tempDir, dropTempDir } from './helpers/sandbox.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const REPORT = 'Private footer report.\n\n';
const now = () => new Date().toISOString();

// The HTTP board, companion, worker roster, owner hook and Claude plugin client
// are real. Only the T3 rows are synthetic. Both local and linked rows use T3's own shape.
async function returnLab(t, provider = 'codex') {
  const cwd = tempDir('askerdo-t3-'), directory = join(cwd, '.askerdo', 't3');
  const board = await startBoard();
  const hosts = [];
  t.after(async () => {
    for (const host of hosts) await host.close();
    await board.close();
    board.db.close();
    dropTempDir(cwd);
  });
  const env = { ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token };
  let intercept;
  const call = async (verb, input, actor) => {
    const result = await boardCall(verb, input, { ...actor, env, direct: true });
    await intercept?.(verb, input);
    return result;
  };
  const selection = { threadId: 'root', environmentId: 'lab' };
  const data = {
    thread: { id: 'root', projectId: 'proj', providerInstanceId: 'one', activeProviderThreadId: 'leg',
      lineage: { rootThreadId: 'root', parentThreadId: null, relationshipToParent: null },
      forkedFrom: null, worktreePath: null, deletedAt: null, archivedAt: null },
    providerThreads: [{ id: 'leg', driver: provider, providerInstanceId: 'one', appThreadId: 'root', ownerNodeId: null,
      providerSessionId: 's', status: 'active', nativeThreadRef: { strength: 'strong', driver: provider, nativeId: 'n' } }],
    providerSessions: [{ id: 's', driver: provider, providerInstanceId: 'one', cwd, status: 'running' }],
  };
  const session = sessionFor({ ...selection, board: companionBoard(board.url), projectId: 'proj', cwd }), actor = { session };
  const ws = await call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const { key: track } = await call('newTrack', { workstream: ws.id, name: 'Sample', ...actor }, actor);
  const { leaseSeq, holder } = await call('trackView', { track, leaseSequence: true });
  const run = { id: 'run', threadId: 'root', providerThreadId: 'leg', providerInstanceId: 'one', rootNodeId: 'main', status: 'running' };
  // `old` holds the agents of turns T3's read no longer covers: it lists those at work, without their turn.
  const rows = [], old = new Set(), waits = new Map(), sent = [];
  const observe = () => [...ownerWorkers({ ...data, runs: [run], nodes: rows.filter(row => !old.has(row)),
    subagents: rows.filter(row => !old.has(row) || row.status === 'running') }, undefined, waits), ...sentWorkers('root', sent, waits)];
  let latestCall, reading;
  const readOwner = async () => (await reading?.(), { ...data, events: [], assignments: [], workers: observe() });
  const launch = { cwd, parent: true };
  // The cheap read before each callback names only the last completed dispatch call.
  readOwner.reset = async () => ({ ...data, latestCall });
  readOwner.agents = async ids => (reading?.(ids ?? 'all'), ownerWorkers({ ...data, runs: [], nodes: [], subagents: rows }).filter(row => !ids || ids.includes(row.id)));
  const lab = {
    cwd, data, rows, old, waits, sent, call, session, track, returned(id) { latestCall = { id, at: Date.now() }; }, on(fn) { intercept = fn; }, onRead(fn) { reading = fn; },
    task: async (name, extra) => call('createRecord', { name: 'Private heading ' + name, description: 'Private text', track, ...extra }, actor),
    async pair(extra) {
      const host = await openCompanion({ directory, selection, read: async () => data, readOwner, call, track, leaseSeq, boardOrigin: board.url, ...extra });
      hosts.push(host);
      await pause(3); // A dispatch counts only after the pairing starts.
      return host;
    },
    dispatch(id, prompt, { linked = false, child = 'child-' + id } = {}) {
      const row = { id, threadId: 'root', parentNodeId: 'main', rootNodeId: 'main', runId: 'run', kind: 'subagent',
        createdBy: 'agent', origin: 'app_owned', driver: 'antigravity', status: 'running', startedAt: now(), completedAt: null, prompt,
        childThreadId: linked ? null : child,
        ...(linked && { remoteChild: { environmentId: 'private-env', threadId: child, runId: 'private-run-' + id, label: 'private-machine' } }) };
      rows.push(row);
      return row;
    },
    finish(row, next = 'none', status = 'completed') {
      Object.assign(row, { status, completedAt: now(), result: REPORT + 'CONTINUE: ' + next });
      if (row.remoteChild) row.remoteChild.stoppedThere = true;
    },
    // The plugin's own call after a tool result, through the shipped script.
    async plugin({ native = data.providerThreads[0].nativeThreadRef.nativeId, thread = 'root', dispatched, at = launch } = {}) {
      const text = await readDelegateBrief({ session: { id: async () => native }, plugin: { root },
        fs: { exists: async file => existsSync(file) },
        process: { async run([, script], { cwd, stdin }) {
          const { status, stdout } = await runNode([script], { cwd, input: stdin,
            env: { HOME: cwd, USERPROFILE: cwd, SystemRoot: process.env.SystemRoot } });
          return { exitCode: status, stdout };
        } } }, thread, at, dispatched) ?? '';
      assert.doesNotMatch(text, /Private (footer|heading|text)|private-|Which height/);
      return text;
    },
    // One owner callback. The helper tells the model nothing else here.
    async notice() { return (await lab.callback()).split('\n').find(line => line.startsWith('Track status only.')) ?? ''; },
    async callback() {
      if (data.providerThreads[0].driver === 'claudeAgent') return lab.plugin();
      const codex = data.providerThreads[0].driver === 'codex', nativeId = data.providerThreads[0].nativeThreadRef.nativeId;
      const reply = await takeRules(directory, codex
        ? { provider: 'codex', event: { cwd, hook_event_name: 'PostToolUse', session_id: nativeId, turn_id: 'one', tool_use_id: 'next' } }
        : { provider: 'antigravity', event: { cwd, hookEventName: 'PreInvocation', conversationId: nativeId, invocationNum: 1, initialNumSteps: 0 } });
      const text = reply.hookSpecificOutput?.additionalContext ?? reply.injectSteps?.[0].systemMessage.systemMessage ?? '';
      assert.doesNotMatch(text, /Private (footer|heading|text)|private-|Which height/);
      return text;
    },
    // The companion's clock moved on, as a minute's wait would.
    async later(ms, run) {
      const clock = Date.now;
      Date.now = () => clock() + ms;
      try { return await run(); } finally { Date.now = clock; }
    },
    act: (action, task) => call('leasedWrite', { operation: 'trackTask', track, since: holder.since, leaseSeq,
      payload: { session, request: { action, task, requestId: action + '-' + task } } }, actor),
    gate: task => call('leasedWrite', { operation: 'registerGated', track, leaseSeq, since: holder.since,
      payload: { ...Object.fromEntries(Object.entries(choice).filter(([k]) => k !== 'requestId')), kind: 'choice',
        gates: [task], ...actor, projectRepo: 'demo' } }, actor),
    runs: async task => (await call('taskRuns', { task })).runs,
  };
  return lab;
}

// Codex and Antigravity share the notice route. Claude has the dispatch one.
const each = (name, run) => {
  for (const provider of ['codex', 'claudeAgent']) test(name + ' (' + provider + ')', t => run(t, provider));
};

for (const provider of ['codex', 'antigravity', 'claudeAgent']) for (const linked of [false, true]) {
  test(`a ${provider} owner hears once that a ${linked ? 'linked' : 'local'} worker left its task open`, async t => {
    const lab = await returnLab(t, provider);
    const done = await lab.task('done'), partly = await lab.task('partly'), other = await lab.task('other');
    const host = await lab.pair();
    const a = lab.dispatch('a', done.id + ' Check widths.', { linked }), b = lab.dispatch('b', partly.id + ' Check heights.', { linked });
    await host.refresh();
    assert.equal(await lab.notice(), '');

    // The board saves the first ending and its reply goes missing.
    let lost = false;
    lab.on((verb, input) => {
      if (lost || input.operation !== 'trackWorker' || input.payload.how === 'running') return;
      lost = true;
      throw new Error('Reply lost');
    });
    lab.finish(a);
    lab.finish(b, 'Which height should I keep?');
    await host.refresh();
    await host.refresh();
    assert.ok(lost);
    const heard = (await Promise.all([lab.notice(), lab.notice()])).filter(Boolean);
    assert.equal(heard.length, 1);
    assert.match(heard[0], new RegExp('returned by an agent, still open and free for this thread 1 \\(' + done.id + '\\)'));
    assert.match(heard[0], new RegExp('handed on by an agent, still open and free for this thread 1 \\(' + partly.id + '\\)'));
    assert.match(heard[0], /Respect pauses and handoffs\./);
    assert.ok(!heard[0].includes(other.id));
    await host.refresh();
    assert.equal(await lab.notice(), '');

    // A second helper sees the same T3 rows and closed runs, and stays quiet.
    await host.close();
    const again = await lab.pair();
    await again.refresh();
    assert.equal(await lab.notice(), '');
    assert.equal((await lab.call('trackView', { track: lab.track })).done, 0);
    assert.deepEqual([(await lab.runs(done.id)).map(r => r.how), (await lab.runs(partly.id)).map(r => r.how)],
      [['finished'], ['handed_on']]);
  });
}

each('a worker that returns while the helper is closed is announced once after the reconnect', async (t, provider) => {
  const lab = await returnLab(t, provider);
  const task = await lab.task('away'), mine = await lab.task('mine');
  await lab.act('take', mine.id);
  const first = await lab.pair();
  const row = lab.dispatch('a', task.id + ', ' + mine.id + ' Check widths.');
  await first.refresh();
  await first.close();
  lab.finish(row);
  row.promptOmitted = true; // Only the board still knows what it served.
  const second = await lab.pair();
  const text = await lab.notice();
  assert.deepEqual(/free for this thread 2 \((.*?)\)/.exec(text)?.[1].split(', ').sort(), [task.id, mine.id].sort());
  await second.close();
  await lab.pair();
  assert.equal(await lab.notice(), '');
});

// the warning came only with a brief the command wrote.
each('work sent by hand to a computer without AskerDo is told once, and never for one that has it', async (t, provider) => {
  const lab = await returnLab(t, provider);
  const task = await lab.task('far'), marks = new Set();
  const host = await lab.pair({ machineWarning: id => !marks.has(id) && !!marks.add(id) });
  const heard = async () => { await host.refresh(); return (await lab.callback()).split('\n').filter(line => line.includes(NO_ASKERDO)).length; };
  await lab.call('pcMap', { pc: 'other', map: { 't3.environment/joined': 'C:/sample/environment-id' } });
  lab.dispatch('a', task.id + ' Check widths.', { linked: true }).remoteChild.environmentId = 'joined';
  assert.equal(await heard(), 0);
  lab.dispatch('b', 'Look at the page.', { linked: true });
  assert.equal(await heard(), 1);
  lab.dispatch('c', task.id + ' Check heights.', { linked: true });
  assert.equal(await heard(), 0);
});

// T3 shows the user an agent that needs an approval, and tells the chat that sent it nothing.
each('an agent that waits on the user is told to its chat once, and again when it goes on', async (t, provider) => {
  const lab = await returnLab(t, provider);
  const task = await lab.task('asks'), host = await lab.pair(), linked = provider === 'codex';
  const row = Object.assign(lab.dispatch('a', task.id + ' Check widths.', { linked }), { title: task.id + ' Width check' });
  const key = linked ? linkedKey(row.remoteChild) : row.childThreadId;
  const heard = async () => (await lab.callback()).split('\n').filter(line => line.startsWith('T3 agent '));
  await host.refresh();
  assert.deepEqual(await heard(), []);
  for (const [shell, told] of [[{ pendingRuntimeRequest: { kind: 'command' } }, /Width check.*waits on the user/], [undefined, /Width check.*at work again/]]) {
    lab.waits.set(key, waitOf(shell));
    await host.refresh();
    const lines = await heard();
    assert.equal(lines.length, 1);
    assert.match(lines[0], told);
    assert.ok(lines[0].includes(task.id));
    // A read T3 did not answer changes nothing.
    lab.waits.set(key, 'unread');
    await host.refresh();
    assert.deepEqual(await heard(), []);
  }
  // Its run never stopped, and the chat can have the question T3 already hands it.
  assert.deepEqual((await lab.runs(task.id)).map(r => [r.job, !!r.ended]), [['Width check', false]]);
  assert.equal(waitOf({ pendingRuntimeRequest: { kind: 'user_input' } }), undefined);
});

// an agent on another PC has no summary on this one, so its wait is read from the thread T3 relays.
test('an agent on another PC waits on the user by what its relayed thread says', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const opened = [];
  const far = linkedWaits((child, item, over) => { opened.push({ item, over }); return () => {}; });
  const read = () => far.read([{ key: 'a' }]).get('a');
  const event = (type, payload) => opened.at(-1).item({ kind: 'event', event: { type, payload } });
  const run = status => ({ id: 'one', ordinal: 1, status }), request = { id: 'ask', kind: 'command', status: 'pending' };
  const snapshot = more => opened.at(-1).item({ kind: 'snapshot', projection: { runs: [run('running')], runtimeRequests: [], providerThreads: [], turnItems: [], ...more } });
  assert.equal(read(), 'unread');
  snapshot();
  assert.equal(read(), undefined);
  event('runtime-request.updated', request);
  assert.equal(read(), 'approval');
  event('runtime-request.updated', { ...request, status: 'resolved' });
  // The app to close on a phone: the agent ended its turn and only the user can end the wait.
  event('provider-thread.updated', { id: 'leg', pendingBackgroundTasks: [{ needsUserAction: true }] });
  assert.equal(read(), undefined);
  event('run.updated', run('completed'));
  assert.equal(read(), 'step');
  // A link that broke says nothing until it is back.
  opened[0].over();
  assert.equal(read(), 'unread');
  t.mock.timers.tick(60_000);
  assert.equal(read(), 'unread');
  assert.equal(opened.length, 2);
  snapshot();
  assert.equal(read(), undefined);
  // An end it saw settles on while the link is away.
  const ended = () => far.read([{ key: 'b', pick: runs => runs.at(-1) }]).picked.get('b').ended;
  ended();
  snapshot({ runs: [run('completed')] });
  assert.equal(ended(), undefined);
  opened.at(-1).over();
  t.mock.timers.tick(31_000);
  ended();
  snapshot({ runs: [run('completed')] });
  assert.equal(ended(), 'completed');
});

// a message that starts a run on the other PC while the thread's first task there is still open belongs to no
// task, so T3 tells nobody when it ends. Its one notice for a launch is lost with a restart.
test('a run on another PC is the thread\'s to hear only when no task or notice of T3 follows it, a launched agent\'s later ones too', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const file = join(tempDir('askerdo-t3-'), 'linked', 'sends.json'), items = [], subagents = [], wakes = [], streams = new Map();
  const call = (tool, threadId, input, output) => items.push({ type: 'dynamic_tool', threadId: 'root', status: 'completed', completedAt: now(), toolName: 'mcp__t3-code__t3_thread_' + tool,
    input: { environmentId: 'joined', ...input }, output: { threadId, ...output } });
  const far = {}, connect = () => Object.assign(far, linkedWaits((child, item) => { streams.set(child.threadId, item); return () => {}; }, { idle: 900_000 }), { sends: linkedSends(file) });
  const runs = (threadId, ...rows) => streams.get(threadId)({ kind: 'snapshot', projection: { messages: [{ id: 'typed', createdBy: 'user' }], runs: rows.map(([by, status], i) => ({ id: threadId + i, ordinal: i + 1, userMessageId: by, status, completedAt: status === 'running' ? null : now() })) } });
  const read = () => {
    far.sends.collect({ thread: { id: 'root' }, turnItems: items, runs: wakes, subagents }, 'here');
    const waits = far.read(far.sends.open().map(one => ({ ...one, key: linkedKey(one) })));
    const rows = sentWorkers('root', far.sends.rows(waits.picked), waits);
    // A launched thread has its task in its own hand there, so only the agent's opens a run here.
    for (const row of rows) assert.deepEqual(row.tasks, row.title === 'mine' ? ['T-1'] : [], row.title);
    return rows.map(row => [row.title, row.how, !!row.notice]);
  };
  const settle = () => { read(); t.mock.timers.tick(31_000); return read(); };
  connect();
  for (const id of ['gap', 'task']) subagents.push({ title: id, remoteChild: { environmentId: 'joined', threadId: id, runId: id + '0' } });
  call('send', 'gap', { threadId: 'gap' }, { messageId: 'more' });
  call('send', 'task', { threadId: 'task' }, { messageId: 'again' });
  subagents.push({ title: 'task', remoteChild: { environmentId: 'joined', threadId: 'task', runId: 'task1' } });
  for (const id of ['dropped', 'noticed', 'quiet']) call('launch', id, { title: id, message: 'T-1: go.', notifyOnCompletion: id !== 'quiet' });
  call('launch', 'mine', { title: 'mine', message: 'T-1: go.', delegatedFrom: { threadId: 'root' } });
  read();
  assert.deepEqual([...streams.keys()].sort(), ['dropped', 'gap', 'mine', 'noticed', 'task']);
  runs('gap', ['first', 'completed'], ['more', 'running']);
  runs('task', ['first', 'completed'], ['again', 'completed']);
  for (const id of ['dropped', 'noticed', 'mine']) runs(id, ['go', 'running']);
  assert.deepEqual(read(), [['gap', 'running', false], ['dropped', 'running', false], ['noticed', 'running', false], ['mine', 'running', false]]);
  runs('gap', ['first', 'completed'], ['more', 'completed']);
  runs('dropped', ['go', 'failed']);
  runs('noticed', ['go', 'completed']);
  wakes.push({ userMessageId: 'message:launch-notice:joined:noticed:noticed0' });
  // T3 was not asked to bring the first run of this one. Its later runs are the thread's, unless the user typed them there.
  runs('mine', ['go', 'completed']);
  const quiet = [['noticed', 'handed_on', false], ['mine', 'handed_on', false]], told = [['gap', 'handed_on', true], ['dropped', 'failed', true], ...quiet];
  assert.deepEqual(settle(), told);
  // The connector starts again, T3 shows none of the older calls, and what ended stands without a new stream.
  items.length = 0;
  streams.clear();
  connect();
  assert.deepEqual([read(), [...streams.keys()]], [told, ['mine']]);
  runs('mine', ['go', 'completed'], ['typed', 'completed']);
  assert.deepEqual(settle().at(-1), ['mine', 'handed_on', false]);
  runs('mine', ['go', 'completed'], ['typed', 'completed'], ['itself', 'running']);
  assert.deepEqual(read().at(-1), ['mine', 'running', false]);
  runs('mine', ['go', 'completed'], ['typed', 'completed'], ['itself', 'completed']);
  assert.deepEqual(settle().at(-1), ['mine', 'handed_on', true]);
  // More work reached it before its last run had settled, so that run is over too.
  runs('mine', ['go', 'completed'], ['typed', 'completed'], ['itself', 'completed'], ['more', 'running']);
  read();
  runs('mine', ['go', 'completed'], ['typed', 'completed'], ['itself', 'completed'], ['more', 'completed'], ['on', 'running']);
  assert.deepEqual(read().slice(-2), [['mine', 'handed_on', false], ['mine', 'running', false]]);
  // The thread looked for itself.
  call('read', 'gap', { threadId: 'gap' }, {});
  assert.deepEqual(read().slice(0, 2), [['gap', 'handed_on', false], told[1]]);
});

each('the end of a run T3 does not follow ends its board run and is told once', async (t, provider) => {
  const lab = await returnLab(t, provider), task = await lab.task('far'), keys = [];
  const host = await lab.pair({ localServer: async ({ notice }) => notice ? (keys.push(notice.key), { yours: !notice.key.includes('window'), told: true }) : null });
  const heard = async () => (await lab.callback()).split('\n').filter(line => line.startsWith('T3 agent '));
  const send = run => lab.sent.push({ environmentId: 'joined', threadId: 'far', at: Date.now(), title: 'Width check', prompt: task.id + ' Check.', run }) && host.refresh();
  await send('one');
  assert.deepEqual([await heard(), (await lab.runs(task.id)).map(r => r.how ?? 'open')], [[], ['open']]);
  lab.sent[0].ended = 'completed';
  await host.refresh();
  const [line, ...more] = await heard();
  assert.match(line, /Width check.*finished.*t3_thread_read/);
  assert.deepEqual([more, await heard(), (await lab.runs(task.id)).map(r => r.how)], [[], [], ['handed_on']]);
  // A T3 window brought this one.
  await send('window');
  lab.sent[1].ended = 'failed';
  await host.refresh();
  assert.deepEqual(await heard(), []);
  assert.ok(keys.some(key => key.includes('window')));
});

// T3 alone says a worker is at work. A board run closed over it opens again and ends with the real result,
// whether the companion saw the close or was closed too, and a provider switch keeps following it.
test('a run closed while its worker still works opens again and ends once with the real result', async t => {
  const lab = await returnLab(t, 'claudeAgent');
  const ways = ['watching', 'reconnect', 'late', 'switch', 'steady'];
  const tasks = Object.fromEntries(await Promise.all(ways.map(async way => [way, await lab.task(way)])));
  let host = await lab.pair();
  const rows = Object.fromEntries(ways.map(way => [way, lab.dispatch(way, tasks[way].id + ' Check.', { linked: way === 'switch' })]));
  const ends = async () => Object.fromEntries(await Promise.all(ways.map(async way =>
    [way, (await lab.runs(tasks[way].id)).toReversed().map(r => r.how ?? 'open')])));
  const close = async way => {
    const [{ run }] = await lab.runs(tasks[way].id);
    await lab.call('endRun', { run, how: 'handed_on' }, { session: lab.session });
  };
  await host.refresh();
  await close('watching');
  await lab.later(61000, () => host.refresh());
  assert.deepEqual((await ends()).watching, ['handed_on', 'open']);
  await host.close();
  for (const way of ['reconnect', 'late']) await close(way);
  lab.finish(rows.late);
  // The chat moves to another provider while its workers go on.
  const [leg] = lab.data.providerThreads;
  lab.data.thread.activeProviderThreadId = leg.id = 'second';
  leg.driver = leg.nativeThreadRef.driver = lab.data.providerSessions[0].driver = 'codex';
  host = await lab.pair();
  await host.refresh();
  const open = { watching: ['handed_on', 'open'], reconnect: ['handed_on', 'open'], late: ['handed_on', 'finished'], switch: ['open'], steady: ['open'] };
  assert.deepEqual(await ends(), open);
  // Each worker is heard again a minute on, the last provider's too.
  let heard = 0;
  lab.on((verb, input) => { if (input.operation === 'trackWorker' && input.payload.how === 'running') heard++; });
  await lab.later(61000, () => host.refresh());
  assert.equal(heard, 4);
  // Failed, cancelled and finished workers each end their run once, by T3's word.
  lab.finish(rows.watching);
  lab.finish(rows.reconnect, 'none', 'failed');
  lab.finish(rows.steady, 'none', 'cancelled');
  await host.refresh();
  await host.close();
  host = await lab.pair();
  await host.refresh();
  assert.deepEqual(await ends(), { ...open, watching: ['handed_on', 'finished'], reconnect: ['handed_on', 'failed'], steady: ['handed_on'] });
  // Each keeps the task it was sent on, a message with no label included.
  lab.dispatch('more', 'Keep going.', { child: 'child-steady' });
  assert.deepEqual(dispatchedTasks({ thread: lab.data.thread, subagents: lab.rows }).map(r => r.task).sort(),
    [...ways.map(way => tasks[way].id), tasks.steady.id].sort());
});

// T3's read covers the latest turns alone, so the end of an agent sent before them never came.
test('an agent of a turn T3 no longer lists is still heard, and its end ends the run, after a restart too', async t => {
  const lab = await returnLab(t, 'claudeAgent');
  const seen = await lab.task('seen'), missed = await lab.task('missed');
  let host = await lab.pair();
  const rows = [seen, missed].map((task, i) => lab.dispatch('early-' + i, task.id + ' Check.'));
  await host.refresh();
  const ends = async () => (await Promise.all([seen, missed].map(task => lab.runs(task.id)))).map(runs => runs.map(r => r.how ?? 'open'));
  for (const row of rows) lab.old.add(row);
  let heard = 0, asked = [];
  lab.on((verb, input) => { if (input.operation === 'trackWorker' && input.payload.how === 'running') heard++; });
  lab.onRead(ids => { if (ids) asked.push(ids); });
  await lab.later(61000, () => host.refresh());
  assert.equal(heard, 2);
  assert.deepEqual([await ends(), asked], [[['open'], ['open']], []]);
  lab.finish(rows[0]);
  await host.refresh();
  assert.deepEqual(await ends(), [['finished'], ['open']]);
  await host.close();
  lab.finish(rows[1]);
  // a list T3 did not hand over is said, and asked for again. Claude's own agents are never in it.
  asked = [];
  const told = [];
  lab.onRead(ids => { if (ids) { asked.push(ids); if (asked.length === 1) throw new Error('Cut off'); } });
  host = await lab.pair({ onActivity: event => told.push(event) });
  await host.refresh();
  await host.refresh();
  assert.deepEqual([await ends(), asked, told.filter(event => event.startsWith('agents-'))], [[['finished'], ['open']], ['all'], ['agents-unread']]);
  await lab.later(61000, () => host.refresh());
  await host.refresh();
  assert.deepEqual([await ends(), asked], [[['finished'], ['finished']], ['all', 'all']]);
  await host.close();
  await lab.call('openRun', { tasks: [missed.id], agentId: 'claude-agent', job: 'Look' }, { session: lab.session });
  host = await lab.pair();
  await host.refresh();
  assert.equal(asked.length, 2);
});

each('an unconfirmed, cancelled or unread ending never reads as a return', async (t, provider) => {
  const lab = await returnLab(t, provider);
  const host = await lab.pair();
  const quiet = async (why) => { await host.refresh(); assert.equal(await lab.notice(), '', why); };
  for (const status of ['failed', 'cancelled', 'interrupted']) {
    const row = lab.dispatch(status, (await lab.task(status)).id + ' Check.');
    await host.refresh();
    lab.finish(row, 'none', status);
    await quiet(status);
  }
  for (const linked of [false, true]) {
    const row = lab.dispatch('unread-' + linked, (await lab.task('unread')).id + ' Check.', { linked });
    await host.refresh();
    lab.finish(row);
    row.resultOmitted = true;
    await quiet('unread report');
  }
  const task = await lab.task('contact');
  const row = lab.dispatch('contact', task.id + ' Check.', { linked: true });
  await host.refresh();
  Object.assign(row, { status: 'completed', completedAt: now(), result: REPORT });
  await quiet('lost contact');
  assert.ok(!(await lab.runs(task.id))[0].ended);
  row.remoteChild.stoppedThere = true;
  await host.refresh();
  assert.ok((await lab.notice()).includes(task.id));

  // A local run can end successfully without producing an assistant message.
  // Nightly may prepend the model it actually ran, even on a silent turn.
  const fallback = 'Child task completed without an assistant result.';
  const prefix = 'Requested model sample; the provider reported running another.\n\n';
  const remote = '(The thread in the linked environment ended without a reply.)';
  for (const [id, result, latest = result] of [
    ['bare', fallback], ['prefixed', prefix + fallback], ['linked', remote],
    ['revised', fallback, REPORT], ['withdrawn', REPORT, fallback],
  ]) {
    const open = await lab.task(id);
    const child = lab.dispatch(id, open.id + ' Verify.', { linked: result === remote });
    await host.refresh();
    lab.finish(child);
    child.result = result;
    await host.refresh();
    child.result = latest;
    const alert = await lab.notice();
    assert.ok(alert.includes(open.id), id);
    assert.equal(/without a report|no report/i.test(alert), latest !== REPORT, id);
    assert.equal(/check the agent's report/i.test(alert), latest === REPORT, id);
    assert.doesNotMatch(alert, /Requested model/);
    await quiet('ending already announced');
  }
});

each('a later request on the worker\'s own thread withdraws its return', async (t, provider) => {
  const lab = await returnLab(t, provider);
  const host = await lab.pair();
  for (const linked of [false, true]) {
    const task = await lab.task('reused');
    const row = lab.dispatch('reused-' + linked, task.id + ' Check widths.', { linked, child: 'shared-' + linked });
    await host.refresh();
    lab.finish(row);
    await host.refresh(); // Ready to announce, with no callback yet.
    await pause(3);
    // a message with no label is the same worker going on with its task.
    const more = lab.dispatch('follow-' + linked, 'Keep going.', { linked, child: 'shared-' + linked });
    await host.refresh();
    assert.deepEqual((await lab.runs(task.id)).map(r => r.how), [null, 'finished']);
    assert.equal(await lab.notice(), '');
    lab.finish(more);
    await host.refresh();
    assert.deepEqual((await lab.runs(task.id)).map(r => r.how), ['finished', 'finished']);
    assert.ok((await lab.notice()).includes(task.id));
  }
  const task = await lab.task('rolled back');
  const row = lab.dispatch('gone', task.id + ' Check.');
  await host.refresh();
  lab.finish(row);
  await host.refresh();
  lab.data.thread.rollbackRequestId = 'rollback';
  await host.refresh();
  assert.equal(await lab.notice(), '');
});

test('the callback right after a waited dispatch already carries its return', async t => {
  const lab = await returnLab(t);
  const host = await lab.pair();
  const task = await lab.task('waited');
  const row = lab.dispatch('a', task.id + ' Check.');
  await host.refresh();
  lab.finish(row);
  lab.returned('call'); // No poll has run since.
  assert.ok((await lab.notice()).includes(task.id));
});

each('a task that is gated, reassigned, closed, held elsewhere or taken back is left out', async (t, provider) => {
  const lab = await returnLab(t, provider);
  const host = await lab.pair();
  const back = async (name, change, extra) => {
    const task = await lab.task(name, extra);
    const row = lab.dispatch(name, task.id + ' Check.');
    await host.refresh();
    lab.finish(row);
    await host.refresh();
    await change?.(task);
    return task;
  };
  await back('gated', task => lab.gate(task.id));
  await back('reassigned', async task => { lab.dispatch('next', task.id + ' Again.'); await host.refresh(); });
  await back('closed', task => lab.act('complete', task.id));
  await back('elsewhere', task => lab.call('openRun', { tasks: [task.id], worker: 'session' }, { session: 'private-holder' }));
  await back('look', undefined, { labels: ['look'] });
  await back('again', async task => { await pause(1100); await lab.act('take', task.id); });
  const free = await back('free');
  assert.match(await lab.notice(), new RegExp('free for this thread 1 \\(' + free.id + '\\)\\. Check'));
  assert.equal(await lab.notice(), '');

  // Two workers on one task. Only the last return frees it.
  const shared = await lab.task('shared');
  const a = lab.dispatch('one', shared.id + ' Widths.'), b = lab.dispatch('two', shared.id + ' Heights.');
  await host.refresh();
  lab.finish(a);
  await host.refresh();
  assert.equal(await lab.notice(), '');
  await pause(1100);
  lab.finish(b);
  await host.refresh();
  assert.match(await lab.notice(), new RegExp('1 \\(' + shared.id + '\\)'));
});

each('a held task needs its own run history, and an unread one waits for the next callback', async (t, provider) => {
  const lab = await returnLab(t, provider);
  const host = await lab.pair();
  const task = await lab.task('mine');
  await lab.act('take', task.id);
  const row = lab.dispatch('a', task.id + ' Check.');
  await host.refresh();
  lab.finish(row);
  await host.refresh();
  let failed = 0;
  lab.on(verb => { if (verb === 'taskRuns' && !failed++) throw new Error('No history'); });
  assert.equal(await lab.notice(), '');
  assert.equal(failed, 1);
  assert.ok((await lab.notice()).includes(task.id));
  assert.equal(await lab.notice(), '');
});

each('a provider switch or a lost lease drops a waiting return', async (t, provider) => {
  const lab = await returnLab(t, provider);
  const host = await lab.pair();
  const task = await lab.task('switched');
  const row = lab.dispatch('a', task.id + ' Check.');
  await host.refresh();
  lab.finish(row);
  await host.refresh();
  const [leg] = lab.data.providerThreads;
  lab.data.thread.activeProviderThreadId = leg.id = 'second';
  leg.driver = leg.nativeThreadRef.driver = lab.data.providerSessions[0].driver = 'antigravity';
  assert.equal(await lab.notice(), '');
  await assert.rejects(host.refresh());
  const next = await lab.pair();
  await next.refresh();
  assert.equal(await lab.notice(), '');

  await next.close();
  lab.rows.length = 0;
  lab.data.thread.activeProviderThreadId = leg.id = 'leg';
  const third = await lab.pair();
  const other = await lab.task('released');
  const late = lab.dispatch('b', other.id + ' Check.');
  await third.refresh();
  lab.finish(late);
  await third.refresh();
  assert.equal((await lab.runs(other.id))[0].how, 'finished');
  await lab.call('takeOver', { track: lab.track, session: 'private-holder' }, { session: 'private-holder' });
  assert.equal(await lab.notice(), '');
});

async function waiting(t, provider = 'claudeAgent') {
  const lab = await returnLab(t, provider);
  const host = await lab.pair();
  const task = await lab.task('waiting');
  const row = lab.dispatch('a', task.id + ' Check.', { child: 'shared' });
  await host.refresh();
  lab.finish(row);
  await host.refresh();
  return { lab, host, task };
}

test('an unrecorded linked follow-up needs a confirmed run from its own thread, task and lease', () => {
  const run = { id:'run', threadId:'root', providerThreadId:'leg', providerInstanceId:'one', rootNodeId:'main' };
  const row = (id, second, remote, patch) => ({ id, threadId:'root', parentNodeId:'main', rootNodeId:'main', runId:'run',
    kind:'subagent', createdBy:'agent', origin:'app_owned', driver:'codex', status:'completed', childThreadId:null,
    startedAt:`2026-01-01T00:00:0${second}Z`, completedAt:'2026-01-01T00:01:00Z', prompt:'T-1 Check', result:'CONTINUE: none',
    remoteChild:{ environmentId:'env', threadId:'far', runId:'run-' + id, label:'Studio', stoppedThere:true, ...remote }, ...patch });
  const see = (...rows) => ownerWorkers({ thread:{ id:'root', activeProviderThreadId:'leg', providerInstanceId:'one' },
    runs:[run], nodes:rows, subagents:rows });
  const first = row('first', 1), next = row('next', 2);
  const [{ id:earlier }, { id:agent, follows }] = see(first, next);
  assert.deepEqual(follows, [earlier]);
  assert.ok(!see(first, next)[0].follows);
  for (const other of [row('first', 1, { threadId:'elsewhere' }), row('first', 1, { environmentId:'elsewhere' }),
    row('first', 1, { runId:undefined }), row('first', 1, { stoppedThere:undefined }), row('first', 1, {}, { status:'failed' }),
    row('first', 2), row('first', 3)])
    assert.ok(!see(other, next).find(w => w.id === agent).follows, JSON.stringify(other));
  // Only a labelled return that nothing has replaced can be missing.
  for (const patch of [{ prompt:'Look again' }, { status:'running', completedAt:null, remoteChild:{ ...next.remoteChild, stoppedThere:undefined } }])
    assert.ok(!see(first, { ...next, ...patch }).some(w => w.follows), JSON.stringify(patch));
  assert.ok(!see(first, next, row('last', 3, {}, { status:'pending', completedAt:null })).some(w => w.follows));
  // A later request for another task, or for none, leaves the earlier gap; one naming its task settles it.
  const followed = later => see(first, next, later).find(w => w.id === agent).follows;
  for (const prompt of ['T-2 Other work', 'Look again']) assert.deepEqual(followed(row('last', 3, {}, { prompt })), [earlier], prompt);
  assert.equal(followed(row('last', 3, {}, { prompt:'T-2 T-1 Both' })), undefined);
  // A two-task follow-up keeps the gap for the task a later request did not name.
  const pair = { ...next, prompt:'T-1 T-2 Check both' };
  const narrowed = see(first, pair, row('last', 3, {}, { prompt:'T-1 Only one' })).find(w => w.id === agent);
  assert.deepEqual([narrowed.follows, narrowed.followTasks], [[earlier], ['T-2']]);
  assert.equal(see(first, pair).find(w => w.id === agent).followTasks, undefined);

  const past = { session:'me', worker:'agent', agentId:earlier, ended:'then', how:'handed_on' };
  const gap = runs => unrecordedFollowUp(runs, 'me', agent, follows);
  assert.equal(gap([past]), true);
  assert.equal(gap([past, { ...past, agentId:agent, ended:null }]), false);
  for (const patch of [{ session:'other' }, { worker:'session' }, { ended:null }, { how:'failed' }, { agentId:'another lease' }])
    assert.equal(gap([{ ...past, ...patch }]), false, JSON.stringify(patch));
});

test('only the exact Claude parent can take a return', async t => {
  const { lab, host, task } = await waiting(t);
  const other = () => ({ cwd: lab.cwd, parent: true });
  assert.equal(await lab.plugin({ native: 'other', at: other() }), '');
  assert.equal(await lab.plugin({ thread: 'elsewhere', at: other() }), '');
  for (const parent of [true, undefined])
    assert.equal(await lab.plugin({ native: 'worker', thread: 'thread:delegated-task:shared', at: { cwd: lab.cwd, parent } }), '');
  assert.ok((await lab.notice()).includes(task.id));
  await host.refresh();
  assert.equal(await lab.notice(), '');
});

test('a parent that just sent its worker a follow-up hears no stale return', async t => {
  for (const provider of ['claudeAgent', 'codex', 'antigravity']) {
    const { lab, host } = await waiting(t, provider);
    await pause(3);
    lab.dispatch('follow', 'Keep going.', { child: 'shared' }); // No poll has run since.
    assert.equal(provider === 'claudeAgent' ? await lab.plugin({ dispatched: true }) : await lab.notice(), '', provider);
    await host.refresh();
    assert.equal(await lab.notice(), '', provider);
  }
});

test('a Claude return waits when T3 cannot be read again in time', async t => {
  const { lab, host, task } = await waiting(t);
  let release;
  const held = new Promise(resolve => { release = resolve; });
  lab.onRead(() => held);
  const slow = await lab.plugin();
  lab.onRead();
  release(); // Before any assertion, or a failure would hang the cleanup.
  assert.equal(slow, '');
  await host.refresh();
  lab.onRead(() => { throw new Error('No roster'); });
  assert.equal(await lab.plugin(), '');
  lab.onRead();
  assert.ok((await lab.notice()).includes(task.id));
  assert.equal(await lab.notice(), '');
});

test('a Claude refusal is never lost behind a return', async t => {
  const lab = await returnLab(t, 'claudeAgent');
  const host = await lab.pair();
  const mine = await lab.task('mine'), taken = await lab.task('taken');
  await lab.act('take', mine.id);
  await lab.call('openRun', { tasks: [taken.id], worker: 'session' }, { session: 'private-holder' });
  const row = lab.dispatch('a', mine.id + ' Check.');
  lab.dispatch('b', taken.id + ' Check.');
  await host.refresh();
  lab.finish(row);
  await host.refresh();
  lab.on(verb => { if (verb === 'taskRuns') throw new Error('No history'); });
  const first = await lab.plugin();
  assert.match(first, new RegExp('could not open a board run for ' + taken.id));
  assert.ok(!first.includes('Track status only.'));
  lab.on();
  const second = await lab.plugin();
  assert.ok(second.includes(mine.id) && !second.includes(taken.id));
  assert.equal(await lab.plugin(), '');

  // With both readable, one call carries both.
  const free = await lab.task('free'), held = await lab.task('held');
  await lab.call('openRun', { tasks: [held.id], worker: 'session' }, { session: 'private-holder' });
  const next = lab.dispatch('c', free.id + ' Check.');
  lab.dispatch('d', held.id + ' Check.');
  await host.refresh();
  lab.finish(next);
  await host.refresh();
  const both = (await Promise.all([lab.plugin(), lab.plugin()])).filter(Boolean).join('\n');
  assert.equal(both.match(/Track status only\./g)?.length, 1);
  assert.equal(both.match(/could not open a board run/g)?.length, 1);
  assert.ok(both.includes(free.id) && both.includes(held.id));
});
