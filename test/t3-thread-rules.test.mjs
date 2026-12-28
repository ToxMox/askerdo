import assert from 'node:assert/strict';
import test from 'node:test';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { boardCall, startBoard } from '../lib/board-call.mjs';
import { runScript } from '../lib/mod-scripts.mjs';
import { createThreadRules } from '../lib/t3-rules.mjs';
import { createStarted } from '../lib/t3-started.mjs';
import { t3Tool } from '../lib/t3-tools.mjs';
import { tempDir } from './helpers/sandbox.mjs';

/* The board is the real one. T3's record holds only what is read of it, in T3's own columns. */
test('a T3 agent gets its task\'s track rules and a thread its own, a change alone once, and all again after a compaction', async (t) => {
  const home = tempDir('askerdo-t3-', t), cwd = join(home, 'project'), file = join(home, 'statev2.sqlite'), log = join(home, 'rollout.jsonl');
  mkdirSync(cwd);
  writeFileSync(log, '');
  const board = await startBoard();
  t.after(async () => { await board.close(); board.db.close(); });
  const env = { ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token }, actor = { session: 't3-main' };
  const call = (verb, input, session = 't3-main') => boardCall(verb, input, { session, env, direct: true });
  const ws = await call('createRecord', { kind: 'workstream', name: 'Shop', description: 'x' });
  const line = (name, op, slug, text, more) => call('profileRule', { name, op, slug, ...(text && { text }), ...more });
  const track = async (name, record) => {
    await call('profileDefine', { name, set: ['agent.soft=300000'] });
    await line(name, 'add', 'own', 'Line of ' + name + '.');
    await call('profileAdd', { record, name });
  };
  const a = await call('newTrack', { workstream: ws.id, name: 'Stock', session: actor.session });
  const b = await call('newTrack', { workstream: ws.id, name: 'Till', session: 'other' });
  await track('stock', a.key);
  await track('till', b.key);
  await line('till', 'add', 'main', 'Session only.', { for: 'session' });
  await line('till', 'add', 'check', 'Reviewers only.', { for: 'agents:review' });
  const task = await call('createRecord', { kind: 'task', name: 'Count', track: b.key, description: 'x', intent: 'y' }, 'other');

  const db = new DatabaseSync(file);
  t.after(() => db.close());
  db.exec(`CREATE TABLE orchestration_v2_projection_provider_threads (driver, thread_id, payload_json, updated_at);
    CREATE TABLE orchestration_v2_projection_threads (thread_id, title);
    CREATE TABLE orchestration_v2_projection_messages (message_id, thread_id, role, payload_json, created_at)`);
  let n = 0;
  const said = (thread, text, author = { senderThreadId: 'main', createdBy: 'agent', creationSource: 'mcp' }) => db.prepare('INSERT INTO orchestration_v2_projection_messages VALUES (?, ?, ?, ?, ?)').run('m' + ++n, thread, 'user', JSON.stringify({ text, ...author }), String(n));
  const agent = 'thread:delegated-task:one';
  for (const [thread, native] of [['main', 'n-main'], [agent, 'n-agent'], ['typed', 'n-typed']]) {
    db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?, ?)').run(thread, 'Work');
    db.prepare('INSERT INTO orchestration_v2_projection_provider_threads VALUES (?, ?, ?, ?)').run('codex', thread, JSON.stringify({ nativeThreadRef: { nativeId: native } }), '1');
  }
  said('main', 'Go.');
  said('typed', 'Go.', { createdBy: 'user', creationSource: 'web' });
  said(agent, 'Act as the review sub-agent for this task.\n\n' + task.id + ' is your task.');

  let out = false, look = 'Plain replies.';
  let work = '';
  const make = () => createThreadRules({ file, started: async (thread) => (thread === 'main' && work ? { text: work, done() { work = ''; } } : { text: '' }), quiet: () => out, style: () => look, dir: join(home, 'told'), call, place: async (dir) => ({ where: { cwd: dir, repos: {} } }), wait: 0 });
  mkdirSync(join(home, 'told'));
  let rules = make();
  const ask = async (native, event = 'prompt', sent = true) => {
    const { text, done } = await rules.ask({ provider: 'codex', native, cwd, event, transcript: log });
    done(sent);
    return text;
  };
  const main = await ask('n-main');
  assert.match(main, /Line of stock/);
  assert.doesNotMatch(main, /Line of till/);
  /* Codex's start hook gives all three the same text: T3's record says whose thread it is */
  const own = /user's own thread/, assigned = /do not apply/;
  assert.match(main, own, 'a thread started through T3\'s tools keeps the style');
  assert.doesNotMatch(await ask('n-typed'), new RegExp(own.source + '|' + assigned.source));
  look = 'Short replies.';
  assert.match(await ask('n-main', 'step'), /Short replies/);
  assert.equal(await ask('n-main'), '');
  work = 'Tasks given.';
  assert.match(await ask('n-main', 'step', false) && await ask('n-main', 'step'), /Tasks given/, 'told again when the hook never took it');
  assert.equal(await ask('n-main'), '');
  await ask('n-agent', 'prompt', false);
  const first = await ask('n-agent');
  for (const its of [/Line of till/, /Reviewers only/, assigned]) assert.match(first, its, 'told again when the hook never took it');
  assert.doesNotMatch(first, /Line of stock|Session only|Short replies/);
  said(agent, 'One more thing.');
  rules = make();
  assert.equal(await ask('n-agent'), '', 'a follow-up and a restart repeat nothing');

  await line('till', 'add', 'own', 'The till line, reworded.');
  const change = await ask('n-agent', 'step');
  assert.match(change, /The till line, reworded/);
  assert.doesNotMatch(change, /Reviewers only/);
  assert.equal(await ask('n-agent'), '');
  appendFileSync(log, '{"timestamp":"x","type":"compacted","payload":{}}\n');
  const whole = await ask('n-agent', 'compact');
  for (const its of [/The till line, reworded/, /Reviewers only/, assigned]) assert.match(whole, its);
  assert.doesNotMatch(whole, /Line of till/);
  assert.equal(await ask('n-agent', 'step'), '');

  const plugin = await runScript({ argv: ['rules', '--cwd', cwd, '--session', 't3-thread:project:one%3Atwo', '--track', a.key, '--json'], env });
  assert.match(plugin.stdout, /Line of stock/, 'the id T3 gives a thread is a session');

  assert.match(await ask('n-main', 'compact'), own);
  out = true;
  assert.equal(await ask('n-main', 'compact'), '', 'a project left out of AskerDo hears nothing');
});

/* the rows are Codex 0.180's and Antigravity's own, cut to what is read of them. The hooks send no call, only their transcript. */
test('a Codex and an Antigravity thread hear of a record once when a call touches it, in another checkout too, and again after a compaction', async (t) => {
  const home = tempDir('askerdo-t3-', t), file = join(home, 'statev2.sqlite');
  const repo = (name) => { const dir = join(home, name); mkdirSync(join(dir, '.git'), { recursive: true }); writeFileSync(join(dir, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/shop/till.git\n'); return dir; };
  const cwd = repo('main'), other = repo('second');
  const board = await startBoard();
  t.after(async () => { await board.close(); board.db.close(); });
  let reads = 0;
  const call = (verb, input) => { if (verb === 'decisionTriggers') reads++; return boardCall(verb, input, { session: 's', env: { ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token }, direct: true }); };
  for (const [title, more] of [['Blue tills', { files: ['ui/**'] }], ['Publish by hand', { commands: ['npm publish'] }]]) await call('decide', { title, words: title + '.', projectRepos: ['github.com/shop/till'], ...more });
  await call('scanProject', { project: cwd, repo: 'github.com/shop/till', files: [{ name: 'count.md', proc: { slug: 'count', title: 'Count the till', summary: 'Count.', repos: {}, refs: [], triggers: { words: [], commands: ['npm run count'], files: [] } } }] });
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  db.exec(`CREATE TABLE orchestration_v2_projection_provider_threads (driver, thread_id, payload_json, updated_at);
    CREATE TABLE orchestration_v2_projection_threads (thread_id, title);
    CREATE TABLE orchestration_v2_projection_messages (message_id, thread_id, role, payload_json, created_at)`);
  mkdirSync(join(home, 'told'));
  const make = () => createThreadRules({ file, dir: join(home, 'told'), call, stamp: () => 1, place: async (dir) => ({ where: { cwd: dir, repos: {} } }), wait: 0 });
  const done = (item) => ({ timestamp: 'x', type: 'event_msg', payload: { type: 'item_completed', thread_id: 'x', turn_id: 'x', item } });
  const step = (name, args) => ({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [{ name, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, JSON.stringify(v)])) }] });
  const css = join(other, 'ui', 'a.css');
  for (const [provider, edit, shell, lost] of [
    ['codex', done({ type: 'FileChange', id: 'e', changes: { [css]: { type: 'update', unified_diff: '@@ -1 +1 @@\n-a\n+b\n', move_path: null } }, status: 'completed' }),
      (command) => done({ type: 'CommandExecution', id: 'c', command: ['pwsh.exe', '-Command', command], cwd: pathToFileURL(cwd).href, status: 'completed', exit_code: 0 }), { type: 'compacted', payload: {} }],
    ['antigravity', step('edit_file', { Path: css, Target: 'a', Replacement: 'b' }), (CommandLine) => step('run_command', { CommandLine, WaitMsBeforeAsync: 5000 }), { type: 'CHECKPOINT', status: 'DONE' }],
  ]) {
    db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?, ?)').run(provider, 'Work');
    db.prepare('INSERT INTO orchestration_v2_projection_provider_threads VALUES (?, ?, ?, ?)').run(provider, provider, JSON.stringify({ nativeThreadRef: { nativeId: 'n-' + provider } }), '1');
    const log = join(home, provider + '.jsonl'), add = (row) => appendFileSync(log, JSON.stringify(row) + '\n');
    let rules = make();
    const ask = async (sent = true) => {
      const { text, done: end } = await rules.ask({ provider, native: 'n-' + provider, cwd, event: 'step', transcript: log });
      end(sent);
      return text;
    };
    writeFileSync(log, '');
    add(shell('npm publish'));
    assert.doesNotMatch(await ask(), /Publish by hand/, 'what ran before the thread was followed is not told late');
    add(edit);
    await ask(false);
    assert.match(await ask(), /ui\/a\.css[\s\S]*Blue tills/, provider + ': told again when the hook never took it');
    rules = make();
    add(edit);
    add(shell('npm test'));
    assert.equal(await ask(), '', 'a restart repeats nothing');
    add(shell('npm publish'));
    add(lost);
    add(edit);
    const again = await ask();
    assert.match(again, /Blue tills/, 'told again once a compaction took it');
    assert.doesNotMatch(again, /Publish by hand/, 'a call from before the compaction is behind it');
    add(shell('npm run count'));
    assert.match(await ask(), /count/, 'a procedure comes the same way');
    assert.equal(await ask(), '');
    if (provider !== 'codex') continue;
    /* a sub-agent of Codex's own: its hook names the thread's session, its own id and its own transcript */
    const own = join(home, 'sub.jsonl');
    const sub = async (agent = 'sub-one') => {
      const { text, done: end } = await rules.ask({ provider, native: 'n-codex', cwd, event: 'agent', agent, transcript: own });
      end(true);
      return text;
    };
    add(lost);
    writeFileSync(own, JSON.stringify(edit) + '\n');
    const heard = await sub();
    assert.match(heard, /Blue tills/, 'its first call counts, whatever its thread was told');
    assert.doesNotMatch(heard, /As of/, 'and it gets records alone');
    appendFileSync(own, JSON.stringify(edit) + '\n');
    assert.equal(await sub(), '', 'once');
    add(edit);
    assert.match(await ask(), /Blue tills/, 'what it heard does not count for its thread');
    await assert.rejects(sub(null), { status: 400 });
  }
  assert.ok(reads <= 4, 'the board is asked again only when it moved, not at each call');
});

/* the board is the real one, T3's record is in its own columns. */
test('a thread another thread started has the tasks its first message leads with in its own hand, once, until it is put away', async (t) => {
  const home = tempDir('askerdo-t3-', t), record = join(home, 'statev2.sqlite'), file = join(home, 't3-started.json');
  const board = await startBoard();
  t.after(async () => { await board.close(); board.db.close(); });
  const env = { ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token };
  const call = (verb, input, session = 't3-main') => boardCall(verb, input, { session, env, direct: true });
  const ws = await call('createRecord', { kind: 'workstream', name: 'Shop', description: 'x' });
  const [one, two, three] = await Promise.all(['Count', 'Sort', 'Label'].map((name) => call('createRecord', { kind: 'task', name, workstream: ws.id, description: 'x', intent: 'y' }).then((r) => r.id)));
  const db = new DatabaseSync(record);
  t.after(() => db.close());
  db.exec(`CREATE TABLE orchestration_v2_projection_threads (thread_id, title, archived_at, deleted_at, payload_json);
    CREATE TABLE orchestration_v2_projection_messages (message_id, thread_id, role, payload_json, created_at);
    CREATE TABLE orchestration_v2_projection_runs (thread_id, status)`);
  let n = 0;
  const say = (thread, text, more = { createdBy: 'agent', creationSource: 'mcp', senderThreadId: 'main' }) => db.prepare('INSERT INTO orchestration_v2_projection_messages VALUES (?, ?, ?, ?, ?)').run('m' + ++n, thread, 'user', JSON.stringify({ text, ...more }), String(n));
  const start = (thread, text, more = {}, title = 'Work') => {
    db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, NULL, NULL, ?)').run(thread, title, JSON.stringify(more));
    db.prepare('INSERT INTO orchestration_v2_projection_runs VALUES (?, ?)').run(thread, 'running');
    if (text) say(thread, text);
  };
  const open = async (task) => (await call('taskRuns', { task })).runs.filter((r) => !r.ended).map((r) => [r.worker, r.session]);
  let clock = Date.now();
  const make = () => createStarted({ file, record, call, now: () => clock });
  let started = make();
  /* as a Claude thread's plugin asks, through the local server's tool route */
  const ask = (thread) => t3Tool({ op: 'started', thread }, { started });

  /* the starter had one in hand and gives it away; create_threads' ids and a linked PC's sender read the same */
  await call('openRun', { tasks: [one], worker: 'session' });
  start('mcp:launch:a');
  assert.equal((await ask('mcp:launch:a')).again, true, 'its message is not there yet');
  assert.deepEqual(await open(one), [['session', 't3-main']], 'a thread that never starts takes nothing');
  say('mcp:launch:a', one + ' is your task: count the shelves.\n\n' + three + ' comes after it.', { createdBy: 'agent', creationSource: 'mcp', linkedSender: { threadId: 'main', environmentId: 'other-pc' } });
  const told = await ask('mcp:launch:a');
  assert.deepEqual([told.tasks, await open(one), await open(three)], [[one], [['session', 't3-mcp:launch:a']], []]);
  assert.match(told.text, /in hand for this thread/);
  await call('taskUpdate', { id: one, inHand: true }, 't3-mcp:launch:a');
  assert.equal((await open(one)).length, 1, 'taking it as well opens no second run');
  started = make();
  assert.deepEqual([await ask('mcp:launch:a'), (await open(one)).length], [{ text: '' }, 1], 'a restart says and takes nothing again');

  /* a second thread on it is refused, and told who has it */
  start('thread:mcp:b:0', 'Go on.', {}, one + ' and ' + two + ' Shelves');
  const second = await ask('thread:mcp:b:0');
  assert.deepEqual([second.tasks, await open(one), await open(two)], [[two], [['session', 't3-mcp:launch:a']], [['session', 't3-thread:mcp:b:0']]]);
  assert.match(second.text, new RegExp(one + ' has another session'));

  /* no work given: an agent another PC sent, a thread with more said in it, one the user began */
  start('mcp:launch:agent', three + ': go.', { delegatedFrom: { threadId: 'main', environmentId: 'other-pc' } });
  start('mcp:launch:later', 'Hello.');
  say('mcp:launch:later', three + ' is done.');
  start('mcp:launch:typed');
  say('mcp:launch:typed', three + ': go.', { createdBy: 'user', creationSource: 'web' });
  for (const thread of ['mcp:launch:agent', 'mcp:launch:later', 'mcp:launch:typed', 'main']) assert.deepEqual(await ask(thread), { text: '' });
  assert.deepEqual(await open(three), []);

  /* put away, each way T3 has, its tasks are free again; one that still works or only rests keeps them */
  const idle = (thread) => db.prepare('UPDATE orchestration_v2_projection_runs SET status = ? WHERE thread_id = ?').run('completed', thread);
  db.prepare('UPDATE orchestration_v2_projection_threads SET archived_at = ? WHERE thread_id = ?').run('x', 'mcp:launch:a');
  idle('thread:mcp:b:0');
  await started.look();
  assert.deepEqual([(await open(one)).length, (await open(two)).length], [1, 1]);
  idle('mcp:launch:a');
  db.prepare('UPDATE orchestration_v2_projection_threads SET payload_json = ? WHERE thread_id = ?').run('{"settledOverride":"settled"}', 'thread:mcp:b:0');
  await started.look();
  assert.deepEqual([await open(one), await open(two)], [[], []]);
  assert.equal((await call('taskRuns', { task: one })).runs[0].how, 'handed_on');
});
