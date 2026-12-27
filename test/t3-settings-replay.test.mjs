/* A signed-in browser session changes settings on the board's map over HTTP. Each saved change and
   reset must reach what the thread's panel shows and the workers already running. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import { join } from 'node:path';
import { boardCall, boardLoginLink, startBoard } from '../lib/board-call.mjs';
import { companionBoard } from '../integration/t3/companion-replies.mjs';
import { threadSettings } from '../integration/t3/thread-extras.mjs';
import { sessionFor } from '../integration/t3/identity.mjs';
import { syntheticObservation } from '../integration/t3/lab/desktop.mjs';
import { REMINDERS, openMailbox, takeReminder } from '../integration/t3/local-reminders.mjs';
import { parentMonitor } from '../integration/t3/delegate-reminders.mjs';
import { agentPolicy, valuesOf } from '../server/verbs/profile-rules.mjs';
import { dropTempDir, tempDir } from './helpers/sandbox.mjs';

const REPO = 'github.com/example/app';
const LIB = 'github.com/example/lib';

async function pairing(t) {
  const directory = tempDir('askerdo-t3-');
  t.after(() => dropTempDir(directory));
  const git = (...args) => execFileSync('git', args, { cwd: directory, windowsHide: true, stdio: 'ignore' });
  git('init', '-b', 'main');
  git('remote', 'add', 'origin', 'https://' + REPO + '.git');
  const board = await startBoard();
  t.after(async () => { await board.close(); board.db.close(); });
  const env = { ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token };
  const call = (name, input, actor) => boardCall(name, input, { ...actor, env, direct: true });
  const selection = { threadId: 'root', environmentId: 'lab' };
  const session = sessionFor({ ...selection, board: companionBoard(board.url), projectId: 'proj', cwd: directory });
  // The workstream spans two remotes, and only the first is the paired checkout's.
  const ws = await call('createRecord', { kind: 'workstream', name: 'Shared', description: 'Sample', projectRepos: [REPO, LIB] });
  const { key: track, id } = await call('newTrack', { workstream: ws.id, name: 'Paired', session }, { session });
  const sibling = await call('newTrack', { workstream: ws.id, name: 'Sibling', hold: false }, { session });
  const panel = () => threadSettings(call, { track: { key: track, id, name: 'Paired', workstream: ws.id }, cwd: directory, provider: 'codex' });

  const link = await boardLoginLink('/settings/map', { url: board.url, token: board.token });
  const signed = await fetch(link.url, { redirect: 'manual' });
  const cookie = signed.headers.get('set-cookie').split(';')[0];
  const request = async (path, form) => {
    const response = await fetch(board.url + '/settings/map/' + path, { headers: { cookie, origin: board.url },
      ...(form && { method: 'POST', body: new URLSearchParams(form) }) });
    return { status: response.status, body: await response.json() };
  };
  const map = async (focus, project) => {
    const { status, body } = await request('data?' + new URLSearchParams({ focus, ...(project && { project }) }));
    assert.equal(status, 200, JSON.stringify(body));
    return body;
  };
  const start = await map('default');
  const projects = Object.fromEntries(['app', 'lib'].map(name =>
    [name, start.nodes.find(n => n.kind === 'project' && n.name === name).id]));
  async function change(focus, key, value) {
    const { project, revision } = await map(focus);
    const form = { focus, project, revision, key, op: value === undefined ? 'unset' : 'set', ...(value !== undefined && { value }) };
    const preview = await request('preview', form);
    if (preview.status !== 200) return preview;
    return request('save', { ...form, confirmation: preview.body.confirmation });
  }
  const save = async (...args) => {
    const { status, body } = await change(...args);
    assert.equal(status, 200, args.join(' ') + ' ' + JSON.stringify(body));
    return body;
  };
  return { board: companionBoard(board.url), call, change, db: board.db, directory, id, map, panel, projects, save, sibling: sibling.id, track, ws: ws.id };
}

const LEVEL = { default: 'default', project: 'project', workstream: 'workstream', track: 'track' };

test('map changes and resets over HTTP reach an open pairing at every level, worker limits included', async t => {
  const b = await pairing(t);
  // The panel and the map describe the same configured value and source for the paired track.
  async function agrees(step) {
    const panel = await b.panel();
    const model = await b.map(b.id, b.projects.app);
    const kinds = new Map(model.nodes.map(n => [n.id, n.kind]));
    assert.ok(panel.sharedSettings, step + ': the panel kept its settings');
    for (const row of panel.sharedSettings) {
      const mine = model.rows.find(r => r.key === row.key);
      const unit = { percent: v => v + '%', tokens: v => v.toLocaleString('en-US') + ' tokens',
        bool: v => v ? 'On' : 'Off', choice: v => mine.choices[v] }[mine.kind];
      assert.equal(row.level, mine.source ? LEVEL[kinds.get(mine.source)] : 'built-in', step + ': source of ' + row.key);
      assert.equal(row.shown, unit(mine.value) + (mine.adjusted ? ' configured' : ''), step + ': ' + row.key);
      assert.equal(row.label.includes(' raised to ' + (mine.adjusted ? unit(mine.adjusted.value) : '')), !!mine.adjusted, step + ': limit of ' + row.key);
    }
    return Object.fromEntries(panel.sharedSettings.map(r => [r.key, r]));
  }
  // The worker guard's own inputs: the same verb and checkout scope its host resolves.
  const worker = async () => {
    const eff = await b.call('resolveSession', { cwd: b.directory, repo: REPO, repos: { [b.directory]: REPO }, track: b.track });
    const { soft, hard, on } = agentPolicy(valuesOf(eff));
    return [on, soft, hard];
  };
  const at = async (step, level, limits, shown) => {
    const rows = await agrees(step);
    assert.equal(rows['agent.soft'].level, level, step);
    assert.equal(rows['agent.soft'].shown, shown, step);
    assert.deepEqual(await worker(), [false, ...limits], step);
    return rows;
  };

  await at('start', 'built-in', [350000, 450000], '350,000 tokens');
  await b.save('default', 'agent.soft', '300k');
  await at('everywhere', 'default', [300000, 450000], '300,000 tokens');
  await b.save(b.projects.app, 'agent.soft', '200k');
  await at('project', 'project', [200000, 450000], '200,000 tokens');
  // The other project of the same workstream never reaches this checkout.
  const lib = await b.save(b.projects.lib, 'agent.soft', '100k');
  assert.ok(lib.affected.some(n => n.id === b.id));
  await at('other project', 'project', [200000, 450000], '200,000 tokens');
  await b.save(b.ws, 'agent.soft', '250k');
  await at('workstream', 'workstream', [250000, 450000], '250,000 tokens');
  await b.save(b.sibling, 'agent.soft', '120k');
  await at('sibling track', 'workstream', [250000, 450000], '250,000 tokens');
  // Passing the wider hard floor raises the limit in force and keeps the configured one.
  const raised = await b.save(b.id, 'agent.soft', '500k');
  assert.deepEqual(raised.limits, [{ key: 'agent.hard', before: 450000, after: 501000, by: 'agent.soft' }]);
  let rows = await at('track', 'track', [500000, 501000], '500,000 tokens');
  assert.equal(rows['agent.hard'].level, 'built-in');
  // A wider edit under a narrower override counts it as an exception and leaves it alone.
  assert.ok((await b.save(b.ws, 'agent.soft', '260k')).exceptions >= 2);
  await at('workstream under a track', 'track', [500000, 501000], '500,000 tokens');
  await b.save(b.ws, 'agent.hard', '600k');
  rows = await at('wider hard floor', 'track', [500000, 600000], '500,000 tokens');
  assert.deepEqual([rows['agent.hard'].level, rows['agent.hard'].shown], ['workstream', '600,000 tokens']);

  // Resets fall back one level at a time.
  await b.save(b.ws, 'agent.hard');
  await b.save(b.id, 'agent.soft');
  await at('track reset', 'workstream', [260000, 450000], '260,000 tokens');
  assert.equal((await b.change(b.id, 'agent.soft')).status, 400, 'an inherited value has nothing to reset here');
  await b.save(b.ws, 'agent.soft');
  await at('workstream reset', 'project', [200000, 450000], '200,000 tokens');
  await b.save(b.projects.app, 'agent.soft');
  await at('project reset', 'default', [300000, 450000], '300,000 tokens');
  await b.save('default', 'agent.soft');
  await at('everywhere reset', 'built-in', [350000, 450000], '350,000 tokens');

  // Session marks, a switch and a choice follow the same route into the same pairing.
  await b.save(b.ws, 'main.window', '55');
  await b.save(b.projects.app, 'main.strategy', 'checkpoint');
  await b.save(b.id, 'dispatch.inject', 'off');
  await agrees('marks');
  assert.deepEqual((await b.panel()).meter, { on: true, window: 55, wrap: 56, strategy: 'checkpoint' });
  for (const [focus, key] of [[b.ws, 'main.window'], [b.projects.app, 'main.strategy'], [b.id, 'dispatch.inject']])
    await b.save(focus, key);
  assert.ok(Object.values(await agrees('all reset')).every(r => r.level === 'built-in'));
  assert.deepEqual((await b.panel()).meter, { on: true, window: 30, wrap: 40, strategy: 'handoff' });

  // The header tint reaches the owner as a palette name only, narrowest layer first; none clears a wider one.
  const band = async () => (await b.panel()).bandColour;
  assert.equal(await band(), undefined);
  await b.save(b.projects.app, 'band.colour', 'blue');
  assert.equal(await band(), 'blue');
  await b.save(b.projects.lib, 'band.colour', 'red');
  await b.save(b.id, 'band.colour', 'green');
  assert.equal(await band(), 'green');
  await b.save(b.id, 'band.colour', 'none');
  assert.equal(await band(), undefined);
  await b.save(b.id, 'band.colour');
  assert.equal(await band(), 'blue');
  await b.save(b.projects.app, 'band.colour');
  assert.equal(await band(), undefined);
});

test('the highest handoff window the map accepts still reads in the open pairing', async t => {
  const b = await pairing(t);
  const { min, max } = (await b.map(b.id)).rows.find(r => r.key === 'main.window');
  await b.save(b.id, 'main.window', String(max));
  const panel = await b.panel();
  assert.ok(panel.sharedSettings, 'the panel lost every setting at ' + max + '%');
  assert.deepEqual(panel.meter, { on: true, window: max, wrap: max + 1, strategy: 'handoff' });
  assert.equal((await b.change(b.id, 'main.window', String(max + 1))).status, 400);
  // A window saved at 99 before the cap has no valid wrap line. Reply preferences survive it, and a reset recovers.
  b.db.prepare("UPDATE records SET fields = json_set(fields, '$.profile.settings.\"main.window\"', 99) WHERE kind = 'profile'").run();
  const stuck = await b.panel();
  assert.equal(stuck.meter, undefined);
  assert.match(stuck.styleNote, /WEATHER/);
  await b.save(b.id, 'main.window');
  assert.deepEqual((await b.panel()).meter, { on: true, window: 30, wrap: 40, strategy: 'handoff' });
  await b.save(b.id, 'main.window', String(min));
  assert.equal((await b.panel()).meter.window, min);
});

/* The worker host on the paired track, over the same HTTP board. Its T3 records are synthetic:
   the real readers poll them through a stand-in socket, quickly, and the real hook takes the notice. */
async function workerHost(t, b) {
  const store = tempDir('askerdo-t3-');
  const scope = { board: b.board, environmentId: 'lab', projectId: 'proj', threadId: 'root', role: 'root', cwd: b.directory,
    provider: 'codex', instance: 'one', providerThreadId: 'leg', nativeId: 'n' };
  const root = { ...syntheticObservation(scope), messages: [], turnItems: [] };
  root.thread.worktreePath = null;
  const area = (threadId, providerThreadId) => [{ kind: 'root_run', id: 'scope', threadId, providerThreadId, cwd: b.directory,
    runId: 'run', nodeId: 'node', parentScopeId: null, ordinalWithinParent: 0, advancesAppRunCount: true }];
  const started = Date.now() - 5000;
  const workers = {};
  function worker(id, driver) {
    workers[id] = { driver, native: id + '-native', run: 'run', tokens: 0, at: Date.now() - 1000, reads: 0 };
    root.subagents.push({ threadId: 'root', childThreadId: id, createdBy: 'agent', origin: 'app_owned', driver,
      status: 'running', completedAt: null, prompt: 'private' });
  }
  root.subagents = [];
  function child(id) {
    const { driver, native, run, tokens, at } = workers[id];
    workers[id].reads++;
    const active = { status: 'running', completedAt: null };
    const ref = { driver, strength: 'strong', nativeId: native };
    const usage = { usedTokens: tokens, maxTokens: 1000000, updatedAt: new Date(at).toISOString() };
    return { messages: [], turnItems: [], checkpointScopes: area(id, 'leg-' + id),
      thread: { id, projectId: 'proj', creationSource: 'mcp', createdBy: 'agent', worktreePath: null,
        lineage: { parentThreadId: 'root', rootThreadId: 'root', relationshipToParent: 'subagent' },
        activeProviderThreadId: 'leg-' + id, providerInstanceId: 'second', archivedAt: null, deletedAt: null },
      providerThreads: [{ id: 'leg-' + id, driver, providerInstanceId: 'second', providerSessionId: 'session', appThreadId: id,
        ownerNodeId: null, status: 'active', nativeThreadRef: ref, contextUsage: driver === 'codex' ? null : usage,
        updatedAt: usage.updatedAt }],
      providerSessions: [{ id: 'session', driver, providerInstanceId: 'second', status: 'running', cwd: b.directory }],
      runs: [{ ...active, id: run, threadId: id, ordinal: 1, providerThreadId: 'leg-' + id, activeAttemptId: 'attempt', rootNodeId: 'node' }],
      attempts: [{ ...active, id: 'attempt', runId: run, providerThreadId: 'leg-' + id, nativeThreadId: native, providerTurnId: null }],
      providerTurns: [{ ...active, id: 'pt', providerThreadId: 'leg-' + id, runAttemptId: 'attempt', ordinal: 1,
        startedAt: new Date(started).toISOString(), ...(driver === 'codex' && { tokenUsage: usage }) }] };
  }
  t.mock.method(globalThis, 'WebSocket', function () {
    const socket = new EventTarget();
    socket.close = () => {};
    socket.send = message => {
      const { id, payload } = JSON.parse(message);
      socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ _tag: 'Exit', requestId: id,
        exit: { _tag: 'Success', value: payload.threadId === 'root' ? { ...root, checkpointScopes: area('root', 'leg') }
          : child(payload.threadId) } }) }));
    };
    queueMicrotask(() => socket.dispatchEvent(new Event('open')));
    return socket;
  });
  const server = createServer((req, res) => res.end(JSON.stringify(req.url.includes('well-known')
    ? { environmentId: 'lab', orchestrationProtocolVersion: 2 }
    : { authenticated: true, sessionMethod: 'bearer-access-token', permissions: ['orchestration:read'] })));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  // Three-second polls run quickly. The clock jumps only for the 30-second settings recheck.
  const timer = globalThis.setTimeout, clock = Date.now;
  let skipped = 0, rechecks = 0;
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => timer(fn, ms === 3000 ? 20 : ms, ...args));
  t.mock.method(Date, 'now', () => clock() + skipped);

  t.after(() => { server.close(); dropTempDir(store); });
  async function reads(id) {
    const seen = workers[id].reads;
    for (let i = 0; workers[id].reads < seen + 3; i++) { assert.ok(i < 500, id + ' is no longer followed'); await pause(10); }
  }
  return { worker, workers, reads,
    async follow() {
      const monitor = parentMonitor({ source: { url: 'http://127.0.0.1:' + server.address().port, token: 'synthetic' },
        selection: scope, dir: join(store, 'reminders'), current: () => true, onClose() {},
        policy: async () => agentPolicy(valuesOf(await b.call('resolveSession', { cwd: b.directory, repo: REPO, repos: { [b.directory]: REPO }, track: b.track }))) });
      t.after(() => monitor.close());
      await monitor.refresh();
      return monitor;
    },
    async report(id, tokens) {
      Object.assign(workers[id], { tokens, at: Math.max(Date.now(), workers[id].at + 1) });
      await reads(id);
    },
    async recheck(monitor) {
      // The first call can join a poll that began before the jump.
      skipped = ++rechecks * 31000;
      try { await monitor.refresh(); await monitor.refresh(); } finally { skipped = 0; }
    },
    async take(id, patch = {}) {
      const { driver, native } = workers[id];
      const event = driver === 'codex'
        ? { hook_event_name: 'PostToolUse', session_id: native, turn_id: 'turn', tool_use_id: 'call', cwd: b.directory }
        : { hookEventName: 'PreInvocation', conversationId: native, rootConversationId: native, invocationNum: 1, initialNumSteps: 2, cwd: b.directory };
      const reply = await takeReminder(join(store, 'reminders'), { provider: driver, event: { ...event, ...patch } });
      const text = reply.hookSpecificOutput?.additionalContext ?? reply.injectSteps?.[0].systemMessage.systemMessage;
      return text === undefined ? null : Object.keys(REMINDERS).find(k => REMINDERS[k] === text);
    } };
}

test('a limit changed or reset on the map reaches workers already running, and only their own sessions', async t => {
  const b = await pairing(t);
  const h = await workerHost(t, b);
  await b.save(b.ws, 'agent.on', 'on');
  await b.save(b.id, 'agent.soft', '300k');
  h.worker('one', 'codex');
  h.worker('two', 'antigravity');
  h.workers.one.tokens = h.workers.two.tokens = 320000;
  const monitor = await h.follow();
  assert.deepEqual([monitor.count, monitor.failures], [2, 0]);

  // Both have an unread soft notice. Raising the limit past them withdraws it.
  await b.save(b.id, 'agent.soft', '500k');
  await h.recheck(monitor);
  assert.deepEqual([await h.take('one'), await h.take('two')], [null, null]);
  // Past the configured 450k hard floor, below the 501k one in force.
  for (const id of ['one', 'two']) await h.report(id, 460000);
  assert.deepEqual([await h.take('one'), await h.take('two')], [null, null]);

  // The reset restores 350k and 450k, and the same reading is now past the hard floor.
  await b.save(b.id, 'agent.soft');
  await h.recheck(monitor);
  for (const patch of [{ session_id: 'two-native' }, { session_id: 'n' }, { cwd: b.directory + '-other' }, { agent_id: 'child' }])
    assert.equal(await h.take('one', patch), null, JSON.stringify(patch));
  assert.equal(await h.take('one'), 'hard');
  assert.equal(await h.take('one'), null);

  // Raised again before worker two read anything: it gets each raised mark in turn.
  await b.save(b.id, 'agent.soft', '500k');
  await h.recheck(monitor);
  assert.deepEqual([await h.take('one'), await h.take('two')], [null, null]);
  await h.report('two', 500500);
  assert.equal(await h.take('two'), 'soft');
  await h.report('two', 500900);
  assert.equal(await h.take('two'), null);
  await h.report('two', 501500);
  // The open panel names the limit that worker just crossed, and other settings still follow the map.
  const hard = (await b.panel()).sharedSettings.find(r => r.key === 'agent.hard');
  assert.match(hard.label, /raised to 501,000 tokens/);
  await b.save(b.id, 'main.window', '35');
  assert.equal((await b.panel()).meter.window, 35);

  // A replaced session gets neither the old worker's unread hard notice nor one of its own.
  const old = h.workers.two.native;
  h.workers.two.native = 'two-next';
  for (let i = 0; monitor.count > 1; i++) { assert.ok(i < 500); await pause(10); }
  await h.recheck(monitor);
  assert.equal(await h.take('two', { conversationId: old, rootConversationId: old }), null);
  assert.equal(await h.take('two'), null);

  // Worker one is still followed. Resetting the switch ends its watch at the next recheck.
  assert.equal(monitor.count, 1);
  await h.report('one', 520000);
  await b.save(b.ws, 'agent.on');
  await h.recheck(monitor);
  assert.ok(monitor.closed);
  assert.equal(await h.take('one'), null);
});

test('a withdrawn notice never counts as heard, and a hard floor lowered under a warned worker is urgent', async t => {
  const dir = tempDir('askerdo-t3-');
  const box = openMailbox(join(dir, 'mailbox'));
  t.after(() => { box.close(); dropTempDir(dir); });
  const limits = (soft, hard) => ({ on: true, strategy: 'handoff', soft, hard, remind: 25000 });
  const open = nativeId => box.open({ provider: 'codex', nativeId, cwd: dir, policy: limits(300000, 450000) }).id;

  const quiet = open('quiet');
  assert.deepEqual(await box.put(quiet, { tokens: 320000, sequence: 1 }), { queued: 'soft' });
  assert.deepEqual(await box.retune(quiet, limits(500000, 600000)), { queued: null });
  assert.deepEqual(await box.put(quiet, { tokens: 1000, sequence: 2, compacted: true }), { queued: null }, 'nothing to restore');

  const warned = open('warned');
  await box.put(warned, { tokens: 320000, sequence: 1 });
  assert.equal(box.take(warned), REMINDERS.soft);
  assert.deepEqual(await box.retune(warned, limits(250000, 450000)), { queued: null }, 'soft is not repeated');
  assert.deepEqual(await box.retune(warned, limits(250000, 310000)), { queued: 'hard' });
  assert.deepEqual(await box.retune(warned, limits(250000, 450000)), { queued: null });
  assert.deepEqual(await box.put(warned, { tokens: 1000, sequence: 2, compacted: true }), { queued: 'soft' }, 'what it read is restored');

  // A worker that reports its own compaction limit keeps it through a change.
  const compact = open('compact');
  await box.put(compact, { tokens: 200000, sequence: 1, autoCompactAt: 400000 });
  assert.deepEqual(await box.retune(compact, { ...limits(150000, 450000), strategy: 'compact' }), { queued: null });
  assert.deepEqual(await box.retune(compact, limits(150000, 450000)), { queued: 'soft' });
});
