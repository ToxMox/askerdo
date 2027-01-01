/* The local server's T3 connector (docs/t3/self-connect.md) against a stand-in helper process, a
   stand-in T3 and a real board: no T3 chat, grant or installed helper is reached. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { boardCall, startBoard } from '../lib/board-call.mjs';
import { dataDir, pluginRoot, pluginVersion } from '../lib/node-helpers.mjs';
import { tasksOfDispatch } from '../lib/mod-core.mjs';
import { takeRules } from '../integration/t3/owner-hook.mjs';
import { createMcp } from '../integration/t3/mcp.mjs';
import { withBoardTools } from '../integration/t3/board-tools.mjs';
import { ownerOf } from '../lib/t3-owner.mjs';
import { moveOver, settle } from '../lib/t3-owner-move.mjs';
import { createT3Connector, helperEnv } from '../lib/t3-connector.mjs';
import { createLater } from '../lib/t3-later.mjs';
import { agentsOf } from '../lib/t3-switch.mjs';
import { packageTools } from '../integration/t3/release/tools.mjs';
import { runNode } from './helpers/run-node.mjs';
import { childEnv, quietPort, tempDir } from './helpers/sandbox.mjs';

const NATIVE = 'native-1';
const CHAT = 'chat-1';
const T3 = ownerOf(CHAT);
const times = { wait: 5000, stop: 3000, first: 20, delay: 20, most: 100, calm: 400 };

/* The helper's side of the contract: one JSON line per start in runs.log, its answer from plan.json
   (the first line it says after starting), and an end when stdin closes. */
function standIn() {
  const dir = tempDir('askerdo-t3-connect-');
  const script = join(dir, 'helper.mjs');
  const runs = join(dir, 'runs.log');
  const plan = join(dir, 'plan.json');
  writeFileSync(script, `
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
const say = (row) => appendFileSync(${JSON.stringify(runs)}, JSON.stringify(row) + '\\n');
const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(ASKERDO_|CLAUDE|T3CODE_|NODE_)/.test(k)));
say({ start: own, args: process.argv.slice(2) });
const [, , , , threadId] = own.ASKERDO_BOARD_LINK.split('/');
const plan = JSON.parse(readFileSync(${JSON.stringify(plan)}, 'utf8'));
const end = (why) => process.stdout.write('ended ' + why + '\\n', () => process.exit(why === 'stopped' ? 0 : 1));
while (plan.after && !existsSync(plan.after)) await new Promise((r) => setTimeout(r, 20));
if (plan.aside) process.stdout.write('status ' + plan.aside + '\\nstatus Ready. Paired.\\n');
if (plan.paired) process.stdout.write('paired ' + JSON.stringify({ session: ${JSON.stringify(T3)}, native: ${JSON.stringify(NATIVE)}, ...plan.ids, environmentId: 'env-1', threadId }) + '\\n');
const nth = readFileSync(${JSON.stringify(runs)}, 'utf8').split('"start":').length - 1;
if (plan.end && !(nth > plan.first)) { process.stdout.write('status ' + (plan.status || 'gone') + '\\n'); setTimeout(() => end(plan.end), 30); }
process.stdin.resume().on('end', () => { say({ stopped: true }); end('stopped'); });
`);
  const read = () => (existsSync(runs) ? readFileSync(runs, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { dir, helper: { command: process.execPath, args: [script], digest: 'b'.repeat(64) },
    plan: (p) => writeFileSync(plan, JSON.stringify(p)), starts: () => read().filter((r) => r.start), stops: () => read().filter((r) => r.stopped).length };
}

async function until(look, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    const v = await look();
    if (v) return v;
  }
  return assert.fail('nothing came of ' + look);
}

/* one PC on the board: its own store and home, its real local server and its CLI */
async function onePc(t, board, extra) {
  const home = tempDir('askerdo-t3-connect-');
  const root = join(home, '.claude', 'askerdo');
  const [secret, port] = [randomBytes(16).toString('hex'), await quietPort()];
  mkdirSync(join(root, 'board'), { recursive: true });
  writeFileSync(join(root, 'board', 'secret'), secret + '\n');
  writeFileSync(join(root, 'board', 'port'), port + '\n');
  writeFileSync(join(root, 'board', 'notify.json'), JSON.stringify({ enabled: false, tray: false }));
  const env = childEnv({ ASKERDO_ROOT: root, ASKERDO_SANDBOX_HOME: home, ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token, ...extra });
  const serve = async () => {
    const proc = spawn(process.execPath, [join(pluginRoot, 'hooks', 'board-server.mjs'), '--root', root], { env, stdio: 'ignore', windowsHide: true });
    const over = new Promise((ok) => proc.on('close', ok));
    t.after(() => { proc.kill(); return over; });
    await until(() => fetch('http://127.0.0.1:' + port + '/' + secret + '/local/state').then((r) => r.ok, () => false));
    return { over };
  };
  const cli = async (argv, own, cwd) => {
    const { status, stdout, stderr } = await runNode([join(pluginRoot, 'bin', 'askerdo.mjs'), ...argv], { env: { ...env, ...own }, cwd });
    return { code: status, out: stdout + stderr };
  };
  return { home, root, env, secret, port, serve, cli };
}

test('what a thread held under its earlier names moves to its owner id, a cut move goes on, and another thread keeps its track', async (t) => {
  const board = await startBoard();
  t.after(() => board.close());
  const call = (name, input, session) => boardCall(name, input, { env: childEnv({ ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token }), direct: true, ...(session && { session }) });
  const ws = await call('createRecord', { kind: 'workstream', name: 'Sample', description: 'A sample' });
  const [owner, OLD] = [T3, 't3-' + 'a'.repeat(64)];
  const task = async (name, track) => (await call('createRecord', { kind: 'task', name, description: 'Sample', intent: 'Sample', track }, NATIVE)).id;
  const holder = async (track) => (await call('trackView', { track: track.id })).holder;
  const track = await call('newTrack', { workstream: ws.id, name: 'Held by the Claude session', session: NATIVE }, NATIVE);
  const second = await call('newTrack', { workstream: ws.id, name: 'Held by the old name', session: OLD }, OLD);
  const theirs = await call('newTrack', { workstream: ws.id, name: 'Held elsewhere', session: 'someone-else' }, 'someone-else');
  const [own, agents, helper] = [await task('Own work', track.id), await task('Agent work', track.id), await task('T3 agent work', track.id)];
  await call('taskUpdate', { id: own, inHand: true }, NATIVE);
  await call('openRun', { tasks: [agents], agentId: 'agent-1', job: 'sample job', lives: 'claude:1' }, NATIVE);
  await call('openRun', { tasks: [helper], agentId: 't3-worker-' + 'e'.repeat(64), job: 'Codex delegate' }, NATIVE);
  const ask = await call('register', { kind: 'general', name: 'sample', ask: 'Is this right?', why: 'A sample.', blocking: false, session: NATIVE, track: null, workstream: ws.id, projectRepo: 'sample/sample' }, NATIVE);
  const { since } = await holder(track);

  /* cut off before the track moved: the old name still holds it, so the next one finishes */
  const cut = (name, ...rest) => { if (name === 'takeOver') throw new Error('cut'); return call(name, ...rest); };
  await assert.rejects(moveOver(cut, owner, [NATIVE, OLD]), /cut/);
  assert.equal((await holder(track)).session, NATIVE);
  assert.deepEqual(await moveOver(call, owner, [NATIVE, OLD]), { track: track.id, stays: [second.id] });

  const now = await holder(track);
  assert.deepEqual([now.session, now.since], [owner, since], 'the same hold goes on');
  assert.deepEqual([(await holder(second)).session, (await holder(theirs)).session], [OLD, 'someone-else']);
  const runs = async (session) => (await call('sessionRuns', { session })).runs.map((r) => [r.worker, r.agentId, r.lives, r.tasks[0].id]);
  assert.deepEqual((await runs(owner)).sort(), [['agent', 'agent-1', 'claude:1', agents], ['session', null, null, own]].sort());
  assert.deepEqual(await runs(NATIVE), []);
  assert.deepEqual((await call('list', { session: owner })).map((q) => q.id), [ask.id], 'its question still reaches it');

  /* what this PC keeps moves too */
  const root = tempDir('askerdo-t3-connect-');
  mkdirSync(join(root, 'inbox'));
  writeFileSync(join(root, 'inbox', NATIVE + '.jsonl'), '{"id":"Q1"}\n');
  writeFileSync(join(root, 'queued-answers.json'), JSON.stringify({ sessions: { [NATIVE]: { at: 1, answers: [{ id: 'Q2', pick: 'a' }] } } }));
  await settle({ session: owner, thread: CHAT, names: [NATIVE] }, { root, data: root, call });
  assert.match(readFileSync(join(root, 'inbox', owner + '.jsonl'), 'utf8'), /Q1/);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(root, 'queued-answers.json'), 'utf8')).sessions), [owner]);
});

test('a chat connects only once approved, acts as its T3 thread from its shell, its plugin and its panel, and its helper ends with the server and comes back claiming',
  { skip: process.platform !== 'win32', timeout: 120000 }, async (t) => {
    const s = standIn();
    s.plan({ paired: true });
    const t3 = createServer((req, res) => res.end(JSON.stringify({ environmentId: 'env-1' })));
    await new Promise((ok) => t3.listen(0, '127.0.0.1', ok));
    t.after(() => t3.close());
    writeFileSync(join(s.dir, 'runtime.json'), JSON.stringify({ origin: 'http://127.0.0.1:' + t3.address().port }));
    writeFileSync(join(s.dir, 'stand-in.json'), JSON.stringify({ helper: s.helper, runtime: join(s.dir, 'runtime.json'), times }));

    const board = await startBoard();
    t.after(() => board.close());
    const { home, root, env, secret, port, serve, cli } = await onePc(t, board, { ASKERDO_T3_STAND_IN: join(s.dir, 'stand-in.json') });
    const call = (name, input, actor) => boardCall(name, input, { env, direct: true, ...actor });
    const ws = await call('createRecord', { kind: 'workstream', name: 'Sample', description: 'A sample' });
    const track = await call('newTrack', { workstream: ws.id, name: 'Sample track', session: T3 }, { session: T3 });

    const both = { T3CODE_THREAD_ID: CHAT, CLAUDE_CODE_SESSION_ID: NATIVE };
    const connect = ['t3', 'connect', track.id, '--json'];
    const { over } = await serve();

    const off = await cli(['t3', 'connect', '--json'], both);
    assert.equal(off.code, 1);
    assert.match(off.out, /settings set t3Connect on/);
    /* picking up needs no such yes, and the track the thread holds makes room */
    const next = await call('newTrack', { workstream: ws.id, name: 'Next track', hold: false }, { session: 'someone-else' });
    for (const id of [next.id, track.id]) {
      const moved = await cli(['t3', 'connect', id, '--json'], both);
      assert.equal(moved.code, 0, moved.out);
      assert.equal((await call('trackView', { track: id })).holder?.session, T3, moved.out);
    }
    assert.equal((await cli(['settings', 'set', 't3Connect', 'on'])).code, 0);
    assert.equal(JSON.parse((await cli(connect, { T3CODE_THREAD_ID: 'thread:delegated-task:x' })).out).status, 'refused');
    assert.equal(JSON.parse((await cli(connect)).out).status, 'no-chat');
    assert.equal(s.starts().length, 0, 'nothing started before an approved main chat asked');

    const on = await cli(connect, both);
    assert.equal(JSON.parse(on.out).status, 'paired', on.out);
    assert.deepEqual(s.starts()[0], { args: ['--background'], start: helperEnv({}, { link: 't3-thread://v2/env-1/' + CHAT, breadth: 'track', digest: s.helper.digest }) });

    /* the packaged project tool, under its own permissions: T3 names the chat, never the model */
    const tool = packageTools(join(s.dir, 'tools'), { connect: join(root, 'board', 'local.json') });
    const ask = (args, thread) => new Promise((ok) => {
      const p = spawn(tool.command, tool.args, { env: { SystemRoot: process.env.SystemRoot, ...(thread ? { T3CODE_THREAD_ID: thread } : {}) }, windowsHide: true });
      let out = '';
      p.stdout.on('data', (d) => { out += d; });
      p.on('close', () => ok(JSON.parse(out.trim().split('\n').at(-1)).result));
      p.stdin.end([{ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }, { method: 'notifications/initialized' },
        { id: 2, method: 'tools/call', params: { name: 'askerdo_connect', arguments: args } }].map((m) => JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n').join(''));
    });
    assert.equal((await ask({ track: track.id }, CHAT)).isError, undefined);
    for (const [args, thread] of [[{ track: track.id }], [{ track: track.id, thread: CHAT }, 'chat-2'], [{ track: track.id }, 'thread:delegated-task:x']]) {
      assert.equal((await ask(args, thread)).isError, true);
    }
    assert.equal(s.starts().length, 1);

    const park = ['track', 'park', track.id, '--reason', 'sample'];
    for (const own of [{ T3CODE_THREAD_ID: 'chat-2' }, { CLAUDE_CODE_SESSION_ID: 'native-9' }]) {
      assert.notEqual((await cli(park, own)).code, 0, 'another thread or session is not the holder');
    }
    /* a codex someone starts in the thread's shell is a chat of its own, which Codex's own file tells from T3's */
    const codex = (source) => {
      const now = new Date(), id = now.getTime().toString(16).padStart(12, '0').replace(/^(.{8})/, '$1-') + '-7' + randomBytes(2).toString('hex').slice(1) + '-8abc-' + randomBytes(6).toString('hex');
      const dir = join(home, '.codex', 'sessions', String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0'));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'rollout-sample-' + id + '.jsonl'), JSON.stringify({ type: 'session_meta', payload: { id, source } }) + '\n');
      return { ...both, CODEX_HOME: join(home, '.codex'), CODEX_THREAD_ID: id };
    };
    const [nested, threads] = [codex('exec'), codex('vscode')];
    assert.notEqual((await cli(park, nested)).code, 0, 'it lets nothing of the thread go');
    const took1 = await cli(['resume', next.id], nested);
    assert.equal((await call('trackView', { track: next.id })).holder?.session, nested.CODEX_THREAD_ID, took1.out);
    assert.match((await cli(['track', 'mine', '--json'], threads)).out, new RegExp(track.id));
    assert.equal(JSON.parse((await cli(['t3', 'disconnect', '--json'], { T3CODE_THREAD_ID: 'chat-2' })).out).status, 'none');
    assert.notEqual((await cli([...park, '--session', 'someone-else'], both)).code, 0);

    const kept = readFileSync(join(root, 'board', 't3-chats.json'), 'utf8');
    assert.deepEqual(JSON.parse(kept).chats, [{ environmentId: 'env-1', threadId: CHAT, track: track.id, breadth: 'track', session: T3, native: NATIVE }]);
    await fetch('http://127.0.0.1:' + port + '/' + secret + '/stop', { method: 'POST' });
    await over;
    assert.equal(s.stops(), 1, 'the helper ended before its server did');

    /* as a board join leaves it */
    const config = join(dataDir(env), 'config.json');
    writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, 'utf8')), queue: 'hub' }));
    await serve();
    await until(() => s.starts().length === 2);
    await until(async () => JSON.parse((await cli(['t3', 'connections', '--json'], both)).out).connections[0].state === 'paired');

    /* the calls its CLI and its mod make */
    const mine = { session: T3 };
    const at = 'http://127.0.0.1:' + port + '/' + secret + '/local/';
    const mod = async (path, body) => {
      const r = await (await fetch(at + path, { headers: { 'x-askerdo-t3-thread': CHAT, 'x-askerdo-native': NATIVE }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })).json();
      assert.ok(r.ok, path + ': ' + r.error);
      return r.result;
    };
    const task = async (name) => (await call('createRecord', { kind: 'task', name, description: 'Sample', intent: 'Sample', track: track.id }, { session: T3 })).id;
    const [agents, own] = [await task('Agent work'), await task('Own work')];
    await call('openRun', { tasks: [agents], agentId: 'agent-1', job: 'sample job' }, mine);
    /* the plugin's process carries no session id of its own, so a plugin from before this names its Claude one */
    const took = await cli(['task', 'update', own, '--in-hand', '--session', NATIVE, '--json'], { T3CODE_THREAD_ID: CHAT, ASKERDO_MOD: '1' });
    assert.equal(took.code, 0, took.out);
    const inbox = join(root, 'inbox');
    mkdirSync(inbox, { recursive: true });
    writeFileSync(join(inbox, T3 + '.jsonl'), JSON.stringify({ kind: 'answer', id: 'Q1', name: 'sample', key: 'aaaaaaaa', seq: 1, pick: 'a', by: 'user', at: new Date().toISOString() }) + '\n');
    const band = await until(async () => {
      const b = await mod('band?session=' + T3);
      return b.track && b.hand.length && b;
    });
    assert.equal(band.track.id, track.id);
    assert.equal(band.track.holder.session, T3);
    assert.deepEqual(band.hand.map((x) => x.id), [own]);
    /* the look a lost resume reply advises, run from the chat's own shell with no session named */
    const look = await cli(['resume', track.id, '--read-only'], both);
    assert.match(look.out, /held by this session/);
    assert.equal(look.code, 0, look.out);
    assert.deepEqual(band.inbox.events.map((e) => [e.box, e.raw.id]), [[T3, 'Q1']], 'an answer to the chat reaches its mod');
    const taken = await fetch(at + 'mod', { method: 'POST', body: JSON.stringify({ argv: ['mod-inbox', 'take', '--session', T3], cwd: home, env: { ...env, T3CODE_THREAD_ID: CHAT }, version: pluginVersion() }) });
    assert.deepEqual(JSON.parse((await taken.json()).stdout).events.map((e) => [e.box, e.raw.id]), [[T3, 'Q1']]);
    const runs = async () => (await mod('verbs/sessionRuns', { input: mine, ...mine })).runs.map((r) => r.agentId || r.worker).sort();
    assert.deepEqual(await runs(), ['agent-1', 'session']);
    const renewed = await mod('verbs/renewLease', { input: { ...mine, agentIds: ['agent-1'] }, ...mine });
    assert.ok(renewed.held && renewed.runs.length === 2 && renewed.runs.every((r) => r.heard === renewed.at));
    await mod('verbs/openRun', { input: { tasks: [agents], agentId: 'agent-2', job: 'second job' }, ...mine });
    await mod('verbs/endRun', { input: { agentId: 'agent-1', how: 'finished' }, ...mine });
    assert.deepEqual(await runs(), ['agent-2', 'session']);
    const closing = await task('Work to close');
    await call('openRun', { tasks: [closing], agentId: 'agent-4', job: 'last job' }, mine);
    const closed = await cli(['task', 'update', closing, '--status', 'done'], both);
    assert.equal(closed.code, 0, closed.out);
    /* a /clear gives the chat a new Claude id, and it is still the same thread */
    const cleared = await cli(['resume', track.id, '--json'], { T3CODE_THREAD_ID: CHAT, CLAUDE_CODE_SESSION_ID: 'native-2' });
    assert.equal(cleared.code, 0, cleared.out);
    assert.equal((await call('trackView', { track: track.id })).holder.session, T3);
    assert.deepEqual(await runs(), ['agent-2', 'session']);
    /* another session's run still refuses the chat */
    const foreign = await task('Work elsewhere');
    await call('openRun', { tasks: [foreign], agentId: 'agent-3', job: 'other job' }, { session: 'someone-else' });
    assert.notEqual((await cli(['task', 'update', foreign, '--in-hand'], both)).code, 0);

    const parked = await cli([...park, '--session', NATIVE], both);
    assert.equal(parked.code, 0, parked.out);

    assert.equal(JSON.parse((await cli(['t3', 'disconnect', '--json'], both)).out).status, 'disconnected');
    assert.deepEqual(JSON.parse(readFileSync(join(root, 'board', 't3-chats.json'), 'utf8')).chats, []);
    assert.equal(s.starts().length, 2);

    /* the track its Claude session held comes along when the chat connects, which is no take-over; another chat's take is one */
    const hold = (session) => call('newTrack', { workstream: ws.id, name: 'Held by ' + session, session }, { session });
    const [ours, theirs] = [await hold('native-3'), await hold('native-4')];
    await call('takeOver', { track: theirs.id, session: 'someone-else', reason: 'sample' }, { session: 'someone-else' });
    s.plan({ paired: true, ids: { session: ownerOf('chat-3'), native: 'native-3' } });
    const claimed = await cli(['t3', 'connect', ours.id, '--json'], { T3CODE_THREAD_ID: 'chat-3', CLAUDE_CODE_SESSION_ID: 'native-3' });
    assert.equal(JSON.parse(claimed.out).status, 'paired', claimed.out);
    assert.equal((await call('trackView', { track: ours.id })).holder.session, ownerOf('chat-3'));
    const box = (session) => { try { return readFileSync(join(inbox, session + '.jsonl'), 'utf8'); } catch { return ''; } };
    await until(() => box('native-4').includes(theirs.id));
    assert.equal(box('native-3'), '');

    /* every other command that gives a thread a track connects it too, and a look at one does not */
    const reads = async (thread) => JSON.parse((await cli(['t3', 'connections', '--json'], { T3CODE_THREAD_ID: thread })).out).connections.find((c) => c.thread === thread);
    assert.equal((await cli(['resume', theirs.id, '--read-only'], { T3CODE_THREAD_ID: 'chat-4' })).code, 0);
    const free = await call('newTrack', { workstream: ws.id, name: 'Free track', hold: false }, { session: 'someone-else' });
    for (const [thread, argv] of [['chat-4', ['resume', theirs.id, '--take-over']], ['chat-5', ['resume', free.id]],
      ['chat-6', ['track', 'new', '--workstream', ws.id, '--name', 'Made here', '--session', ownerOf('chat-6')]]]) {
      assert.equal(await reads(thread), undefined);
      s.plan({ paired: true, ids: { session: ownerOf(thread), native: null, threadId: thread } });
      const got = await cli(argv, { T3CODE_THREAD_ID: thread });
      assert.equal(got.code, 0, got.out);
      const { track } = JSON.parse((await cli(['track', 'mine', '--json'], { T3CODE_THREAD_ID: thread })).out);
      await until(async () => { const c = await reads(thread); return c?.state === 'paired' && c.track === track; });
    }
  });

test('a connection comes back after offline and never after a refusal, and an approval taken back ends it', { timeout: 90000 }, async (t) => {
  const s = standIn();
  let approved = true;
  const file = join(s.dir, 'chats.json');
  let view = { state: 'new' };
  let held = null;
  let [stamp, broken] = ['1', false];
  const said = [];
  const board = async (verb, input) => {
    if (verb === 'leasedWrite') { held = view.id; view = { state: 'active', holder: { session: T3 } }; }
    return verb === 'trackView' ? (view = { ...view, id: input.track }) : verb === 'trackKickoff' ? { handoff: { id: 'TR-2.1', fromSession: 'someone-else', verify: [] } } : { track: input.session === T3 ? held : null };
  };
  const made = (platform) => createT3Connector({ file, platform, approved: () => approved, board,
    log: (s) => said.push(s), select: async () => (broken ? Promise.reject(new Error('half installed')) : s.helper), installed: () => stamp, environment: async () => 'env-1', times, cli: 'sample-cli', inspect: async () => found,
    whereIs: async (thread) => (thread === 'chat-far' ? { here: false, pc: 'pc-far' } : { here: true }) });
  const chats = made('win32');
  let found = [{ key: 'Codex', problem: 'Hooks are missing.', fix: 'Run askerdo t3 setup and approve the change.' }, { key: 'T3', problem: 'T3 is older.', fix: 'Update T3.' }];
  t.after(() => chats.stop());
  s.plan({ paired: true, end: 'offline', first: 1 });
  /* a chat of another PC's T3 gets no reader here and no track, only the PC to do it on */
  const far = await chats.request({ op: 'connect', thread: 'chat-far', track: 'TR-1' });
  assert.equal(far.status, 'refused');
  assert.match(far.text, /pc-far/);
  assert.deepEqual([held, s.starts().length], [null, 0]);
  assert.equal((await chats.request({ op: 'connect', thread: CHAT, track: 'TR-1' })).status, 'paired');
  await until(() => s.starts().length > 1);
  assert.equal(held, 'TR-1', 'the server took the track itself');

  const state = async () => (await chats.request({ op: 'connections', thread: CHAT })).connections.at(-1)?.state;
  await until(async () => await state() === 'paired');
  /* a popup's click opens only a thread this PC runs */
  assert.deepEqual([chats.at(T3), chats.at('t3-chat-far')], [{ environmentId: 'env-1', threadId: CHAT }, null]);
  /* a thread no connector reads has its waits told by the PC itself */
  assert.deepEqual([chats.tells(T3), chats.tells(T3.slice(0, 8)), chats.tells('t3-chat-far')], [true, true, false]);
  approved = false;
  assert.equal(chats.tells(T3), false);
  chats.follow();
  assert.notEqual(await state(), 'paired');
  await until(() => s.stops() === 1);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).chats.length, 1);

  /* an update a helper waits for never costs the chat its connection; one built before `blocked` calls it refused */
  approved = true;
  for (const end of ['refused', 'blocked']) {
    const stops = s.stops();
    s.plan({ end, status: 'Cannot verify a supported T3 Code desktop. Update AskerDo, then reconnect.' });
    chats.follow();
    const tries = s.starts().length;
    const row = async () => (await chats.request({ op: 'connections', thread: CHAT })).connections[0];
    await until(() => s.starts().length > tries + 1);
    assert.match((await row()).says, /Update AskerDo/);
    await until(() => chats.state(CHAT).state === 'blocked');
    assert.match(chats.state(CHAT).says, /Update AskerDo/, 'the panel says what it waits for');
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).chats.length, 1);
    s.plan({ paired: true });
    await until(async () => (await row()).state === 'paired');
    approved = false;
    chats.follow();
    await until(() => s.stops() > stops);
    approved = true;
  }

  s.plan({ end: 'refused', status: 'Access was withdrawn in T3.' });
  chats.follow();
  const [last] = await until(async () => {
    const { connections } = await chats.request({ op: 'connections', thread: CHAT });
    return connections[0]?.state === 'ended' && connections;
  });
  assert.ok(last.here && /withdrawn/.test(last.says), 'the chat can still read why its connection ended');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).chats.length, 0);
  const n = s.starts().length;
  const again = await chats.request({ op: 'connect', thread: CHAT, track: 'TR-1' });
  assert.equal(again.status, 'held', 'the thread keeps its track with no reader');
  assert.match(again.text, /withdrawn/);
  await new Promise((r) => setTimeout(r, times.most * 3));
  assert.equal(s.starts().length, n + 1, 'one try for the one request, and none after it');

  /* with no track the chat gets its project's page, and a track taken later needs no new start */
  held = null;
  const ask = (track) => chats.request({ op: 'connect', thread: CHAT, ...(track ? { track } : {}) });
  const kept = () => JSON.parse(readFileSync(file, 'utf8')).chats.map((r) => r.track);
  s.plan({ paired: true });
  const page = await ask();
  assert.deepEqual([page.status, page.track], ['paired', null]);
  view = { state: 'new' };
  assert.equal((await ask('TR-2')).track, 'TR-2');
  assert.deepEqual([s.starts().length, kept()], [n + 2, ['TR-2']]);

  /* asked for no track, a chat that holds one gets that one */
  assert.equal((await chats.request({ op: 'disconnect', thread: CHAT })).status, 'disconnected');
  assert.equal(chats.state(CHAT).state, 'none');
  assert.equal((await ask()).track, 'TR-2');

  /* an install brings a running connection the new helper once, and one that changed nothing leaves it alone */
  const [ran, ended] = [s.starts().length, s.stops()];
  const looks = async () => { for (let i = 0; i < 5; i++) { chats.follow(); await new Promise((r) => setTimeout(r, 30)); } };
  stamp = '2';
  await looks();
  assert.equal(s.starts().length, ran);
  Object.assign(s.helper, { digest: 'c'.repeat(64) });
  [stamp, broken] = ['3', true];
  await looks();
  assert.equal(await state(), 'paired', 'an install still under way costs nothing');
  broken = false;
  s.plan({ paired: true, aside: 'An agent could not be read.' });
  await until(() => { chats.follow(); return s.starts().length > ran; });
  await until(async () => await state() === 'paired');
  await looks();
  assert.deepEqual([s.starts().length, s.stops(), s.starts().at(-1).start.ASKERDO_BOARD_PACKAGE], [ran + 1, ended + 1, s.helper.digest]);
  assert.equal(said.filter((l) => l.includes('An agent could not be read.')).length, 1, 'the log has what a working connector could not do');

  /* the T3 check takes long: a page gets the last one at once, and the next look replaces it */
  const health = (more) => chats.request({ op: 'health', thread: CHAT, cwd: s.dir, ...more });
  assert.deepEqual((await health()).problems, []);
  const seen = await until(async () => { const r = await health(); return !r.checking && r; });
  assert.deepEqual(seen.problems.map((p) => [p.problem, p.command]), [['Hooks are missing.', 'sample-cli t3 setup'], ['T3 is older.', undefined]]);
  found = [];
  assert.equal((await health({ again: true })).checking, true);
  await until(async () => !(await health()).problems.length);

  /* a Mac's server brings back what the last one held, and connects a thread itself */
  await chats.stop();
  const mac = made('darwin');
  t.after(() => mac.stop());
  const before = s.starts().length;
  mac.start();
  await until(() => s.starts().length > before);
  assert.equal((await mac.request({ op: 'connect', thread: CHAT })).status, 'paired');
});

test('a chat asked for another track lets go of its own first, never loses one, and gets each handoff once', { timeout: 60000 }, async (t) => {
  const s = standIn();
  s.plan({ paired: true });
  const cwd = tempDir('askerdo-t3-connect-');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', ...args], { cwd, stdio: 'ignore' });
  git('init', '-b', 'main');
  git('commit', '--allow-empty', '-m', 'Sample');
  const server = await startBoard();
  t.after(() => server.close());
  const env = { ASKERDO_BOARD_URL: server.url, ASKERDO_BOARD_TOKEN: server.token };
  const board = (verb, input, actor) => boardCall(verb, input, { env, direct: true, ...actor });
  const later = createLater({ file: join(s.dir, 'later.json'), every: 50, running: () => agentsOf(board, T3), carry: { track: async (thread, wish) => { if (thread === 'broken') throw new Error('gone'); return chats.landed(thread, wish); } } });
  later.keep('broken', 'track', {}, []); // another thread's failing wish holds up none of what follows
  const chats = createT3Connector({ file: join(s.dir, 'chats.json'), platform: 'win32', approved: () => true, board, select: async () => s.helper, environment: async () => 'env-1', later: () => later, times });
  t.after(() => Promise.all([chats.stop(), later.stop()]));
  const connect = (input) => chats.request({ op: 'connect', thread: CHAT, cwd, ...input });
  const view = (track) => board('trackView', { track });
  const holder = async (track) => (await view(track)).holder?.session;

  const ws = await board('createRecord', { kind: 'workstream', name: 'Sample', description: 'A sample', projects: [cwd] });
  const other = async (name, session) => {
    const { id } = await board('newTrack', { workstream: ws.id, name, session }, { session });
    return id;
  };
  const settings = await other('Settings page', 'someone-else');
  const handOver = (commit) => board('writeHandoff', { track: settings, session: 'someone-else',
    focus: 'Draw the form', state: 'The layout is agreed.', verify: [{ path: cwd, branch: 'main', commit, ok: true }] }, { session: 'someone-else' });
  await handOver('a'.repeat(40));
  const busy = await other('Export page', 'a-third');

  const made = await connect({ create: { name: 'Import page', goal: 'Read a sample file.' } });
  assert.equal(made.status, 'paired', made.text);
  assert.match(made.text, /Read a sample file/);
  assert.deepEqual([chats.unread(CHAT, 0), chats.unread(CHAT, Date.now())], [true, false], 'which agents run is unknown until the first read');
  const own = made.track;
  assert.equal(await holder(own), T3);
  await chats.request({ op: 'seen', thread: CHAT, session: T3, cwd });

  const leave = { how: 'handoff', focus: 'Read the second file', state: 'The first file reads.' };
  assert.equal((await connect({ find: 'page' })).status, 'choice', 'two that fit are the user\'s to pick from');
  assert.equal((await connect({ track: busy, leave })).status, 'refused');
  writeFileSync(join(cwd, 'draft.txt'), 'sample');
  const { id: task } = await board('createRecord', { kind: 'task', name: 'Sample task', description: 'Sample', intent: 'Sample', track: own }, { session: T3 });
  await board('openRun', { tasks: [task], agentId: 'agent-1', job: 'sample job' }, { session: T3 });
  const waits = await connect({ track: settings, leave });
  assert.equal(waits.status, 'later');
  assert.match(waits.text, /sample job/);
  assert.equal(await holder(own), T3, 'nothing so far moved the track this chat holds');
  assert.equal(await holder(busy), 'a-third');
  await board('endRun', { agentId: 'agent-1', how: 'finished' }, { session: T3 });
  await until(async () => await holder(settings) === T3);

  /* what happened while it waited, and what to start from, come with the thread's next answer */
  assert.match((await chats.request({ op: 'tracks', thread: CHAT, cwd: s.dir })).text, /only in this folder: draft\.txt/, 'a list is an answer too');
  const moved = await connect({ track: settings });
  assert.deepEqual([moved.status, moved.track], ['paired', settings], moved.text);
  assert.match(moved.text, /The layout is agreed/);
  assert.equal(await holder(settings), T3);
  assert.match(moved.text, /aaaaaaaaaaaa/, 'the commit its handoff names is not here');
  assert.deepEqual([(await view(own)).state, (await board('trackKickoff', { track: own })).handoff.focus], ['waiting', leave.focus]);
  assert.doesNotMatch((await connect({ track: settings })).text, /The layout is agreed/, 'the handoff is given once');

  /* the one it holds is parked by itself, and a parked one needs only its name */
  const back = await connect({ track: own });
  assert.deepEqual([back.status, await holder(own)], ['paired', T3], back.text);
  assert.match(back.text, /The first file reads/);
  assert.match(back.text, new RegExp(settings + '.*parked.*pick up ' + settings, 's'));
  assert.equal((await view(settings)).state, 'parked');
  assert.equal((await connect({ track: settings, leave })).status, 'paired');
  assert.deepEqual([await holder(settings), await holder(own), s.starts().length], [T3, undefined, 1], 'one reader throughout');

  /* the text of a press waits for the panel */
  assert.equal((await connect({ track: own, wait: false })).status, 'choice', 'an older panel opens its three ways with this');
  const press = await connect({ track: own, leave: { how: 'park', reason: 'later' }, wait: false });
  assert.equal(press.status, 'switching', press.text);
  await until(async () => (await chats.request({ op: 'pickup', thread: CHAT })).state === 'paired');
  const start = () => chats.request({ op: 'start', thread: CHAT });
  assert.match((await start()).text, /The first file reads/);
  assert.deepEqual(await start(), {});
  await chats.request({ op: 'start', thread: CHAT, sent: false });
  assert.ok((await start()).text, 'a start that did not go out can be tried again');
});

test('a linked computer with AskerDo is known by its own server, and its helper works from the board', { timeout: 60000 }, async (t) => {
  const board = await startBoard();
  t.after(() => board.close());
  const { home, root, serve, cli, env } = await onePc(t, board);
  const project = join(home, 'project');
  mkdirSync(join(project, 'lib'), { recursive: true });
  mkdirSync(join(home, '.t3', 'userdata'), { recursive: true });
  writeFileSync(join(home, '.t3', 'userdata', 'environment-id'), 'env-far\n');
  const call = (name, input, actor) => boardCall(name, input, { env, direct: true, ...actor });
  const owner = { session: 'coordinator' };
  const ws = await call('createRecord', { kind: 'workstream', name: 'Sample', description: 'A sample' });
  const track = await call('newTrack', { workstream: ws.id, name: 'Sample track', ...owner }, owner);
  const task = await call('createRecord', { kind: 'task', name: 'Measure', description: 'Measure the walnut shelf', intent: 'Sample', track: track.id }, owner);
  for (let i = 1; i <= 17; i++) await call('taskUpdate', { id: task.id, note: 'Reading number ' + i }, owner);
  await call('openRun', { tasks: [task.id], agentId: 'agent-1', job: 'sample job' }, owner);
  await call('decide', { title: 'Keep the teal labels', words: 'Teal.', files: ['lib/*.js'], projects: [project] }, owner);
  await serve();

  const draft = (machine) => cli(['status', '--t3-rules', '--linked', '--role', 'implementation', '--tasks', task.id, '--machine', machine], { T3CODE_THREAD_ID: 'main-1' });
  const sent = await until(async () => { const r = await draft('env-far'); return r.code === 0 && r; });
  assert.deepEqual(tasksOfDispatch({ prompt: sent.out }), [task.id], 'the panel still finds its task');
  assert.ok(!sent.out.includes('walnut'), 'the dispatch leaves the task text to the board');
  assert.match((await draft('env-other')).out, /--acceptance/, 'an unknown computer needs the task written out');

  const command = /cli\.mjs" (task brief .*)$/m.exec(sent.out)[1].split(' ');
  /* T3's record and the transcripts, as this computer's hooks and local server read them */
  const record = new DatabaseSync(join(home, '.t3', 'userdata', 'statev2.sqlite'));
  t.after(() => record.close());
  record.exec(`CREATE TABLE orchestration_v2_projection_provider_threads (driver, thread_id, payload_json, updated_at);
    CREATE TABLE orchestration_v2_projection_threads (thread_id, title);
    CREATE TABLE orchestration_v2_projection_messages (message_id, thread_id, role, payload_json, created_at)`);
  const linked = (provider, thread, native) => {
    record.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?, ?)').run(thread, 'Measure');
    record.prepare('INSERT INTO orchestration_v2_projection_provider_threads VALUES (?, ?, ?, ?)').run(provider, thread, JSON.stringify({ nativeThreadRef: { nativeId: native } }), '1');
    record.prepare('INSERT INTO orchestration_v2_projection_messages VALUES (?, ?, ?, ?, ?)').run(thread, thread, 'user', JSON.stringify({ text: sent.out }), '1');
    const log = join(home, native + '.jsonl');
    writeFileSync(log, '');
    return { log, add: (row) => appendFileSync(log, JSON.stringify(row) + '\n') };
  };
  const hook = async (provider, thread, e) => JSON.stringify(await takeRules(join(home, '.askerdo', 't3'), { provider, event: { cwd: project, ...e }, env: { T3CODE_THREAD_ID: thread, CODEX_INTERNAL_ORIGINATOR_OVERRIDE: 't3code' } }));
  const codex = { T3CODE_THREAD_ID: 'mcp:launch:one', CODEX_THREAD_ID: 'codex-one' };
  const brief = await cli(command, codex, project);
  assert.equal(brief.code, 0, brief.out);
  for (const part of ['walnut', '--journal-tail 15', 'search "' + task.id, 'task update ' + task.id]) assert.ok(brief.out.includes(part), part + ' in ' + brief.out);
  const one = linked('codex', 'mcp:launch:one', 'codex-one');
  const step = (n) => hook('codex', 'mcp:launch:one', { hook_event_name: 'PostToolUse', turn_id: 't', session_id: 'codex-one', tool_use_id: 'c' + n, transcript_path: one.log });
  assert.doesNotMatch(await step(1), /teal labels/);
  one.add({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'FileChange', id: 'e', status: 'completed', changes: { [join(project, 'lib', 'a.js')]: { type: 'add', content: 'x' } } } } });
  assert.match(await step(2), /Keep the teal labels/);
  assert.doesNotMatch(await step(3), /teal labels/, 'said once');

  const two = linked('antigravity', 'mcp:launch:two', 'agy-one');
  const before = (n) => hook('antigravity', 'mcp:launch:two', { conversationId: 'agy-one', hookEventName: 'PreInvocation', invocationNum: n, initialNumSteps: n, transcriptPath: two.log });
  assert.doesNotMatch(await before(1), /teal labels/);
  two.add({ type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'edit_file', args: { Path: JSON.stringify(join(project, 'lib', 'a.js')), Replacement: '"x"' } }] });
  assert.match(await before(2), /Keep the teal labels/);

  const noted = await cli(['task', 'update', task.id, '--note', 'Measured from afar'], codex, project);
  assert.equal(noted.code, 0, noted.out);
  assert.notEqual((await cli(['task', 'update', task.id, '--status', 'done'], codex, project)).code, 0, 'the coordinator closes its own task');

  /* a page asked for after a note came in between is still given, and names what to read again when text moved */
  await call('taskUpdate', { id: task.id, description: 'Measure the walnut shelf. ' + 'Every edge counts. '.repeat(500) }, owner);
  const page = async (n) => { const r = await cli([...command, '--brief-page', n, '--json'], codex, project); return r.code ? r.out : JSON.parse(r.out); };
  const first = await page('1');
  await call('taskUpdate', { id: task.id, note: 'Reading from the oak desk' }, owner);
  let [rest, on] = ['', await page(first.next)];
  assert.deepEqual([on.page, /page 1 again/.test(on.changed)], [2, false], on);
  for (; ; on = await page(on.next)) { rest += on.text; if (!on.next) break; }
  assert.match(rest, /oak desk/);
  await call('taskUpdate', { id: task.id, name: 'Measure twice' }, owner);
  assert.match((await page(first.next)).changed, /page 1 again/);
  assert.match(await page('99'), /no page 99/);

  /* the same brief whole through the thread's tool */
  const wanted = JSON.parse(/`task_brief` tool with (\{.*?\})\./.exec(sent.out)[1]);
  const tools = async (thread) => {
    const receive = withBoardTools(createMcp(), { route: join(root, 'board', 'local.json'), thread, apart: false, cwd: project });
    await receive({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
    await receive({ jsonrpc: '2.0', method: 'notifications/initialized' });
    assert.ok((await receive({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).result.tools.some((x) => x.name === 'task_brief'));
    return async (name, args) => (await receive({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } })).result;
  };
  for (const thread of ['mcp:launch:three', 'thread:delegated-task:one']) {
    const use = await tools(thread);
    const whole = await use('task_brief', wanted);
    assert.ok(!whole.isError, whole.content[0].text);
    for (const part of ['Rules in force', 'walnut', 'oak desk', '`task_update` tool', 'task update ' + task.id]) assert.ok(whole.content[0].text.includes(part), part);
    assert.ok(!(await use('task_update', { id: task.id, note: 'Measured by tool' })).isError);
    assert.ok((await use('task_brief', { record: task.id })).content[0].text.includes('Measured by tool'));
  }
});
