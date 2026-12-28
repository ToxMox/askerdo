import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { dirname, join, relative } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { tempDir } from './helpers/sandbox.mjs';
import { boardCall, startBoard } from '../lib/board-call.mjs';
import { packageTools } from '../integration/t3/release/tools.mjs';
import { createServer } from 'node:http';
import { handleT3Project, projectState, setLeftOut } from '../lib/t3-project.mjs';
import { landedHandoff, t3Tool } from '../lib/t3-tools.mjs';
import { ownerOf } from '../lib/t3-owner.mjs';
import { quotedIn } from '../lib/mod-core.mjs';

test('MCP tools run from a verified private copy with read-only access to its own assets', t => {
  const root = tempDir('askerdo-t3-', t);
  const style = packageTools(root);
  assert.equal(style.command, process.execPath);
  assert.deepEqual(packageTools(root, { continuity: true, checkpoints: true }).args, [...style.args, '--continuity', '--checkpoints']);
  // The board tools add the one file with the local server's address, and the network to reach it.
  const route = join(root, 'local.json');
  assert.deepEqual(packageTools(root, { board: route }).args.filter(a => a.startsWith('--allow-')), [style.args[1], '--allow-fs-read=' + route, '--allow-net']);
  const [permission, access, script] = style.args;
  const folder = dirname(dirname(dirname(script)));
  assert.match(relative(root, folder), /^[a-f0-9]{64}$/);
  assert.equal(permission, '--permission');
  assert.equal(access, '--allow-fs-read=' + folder);
  assert.deepEqual(packageTools(root), style);
  writeFileSync(script, 'throw new Error("untrusted");');
  assert.throws(() => packageTools(root), /Modified tool distribution/);
});

// One child per connection, as a provider keeps it, asked over time.
async function connect(t, { command, args }, cwd) {
  const child = spawn(command, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    env: process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {} });
  const closed = once(child, 'close');
  t.after(async () => { child.stdin.end(); await closed; });
  const waiting = new Map();
  let id = 0;
  createInterface({ input: child.stdout }).on('line', line => { const m = JSON.parse(line); waiting.get(m.id)?.(m); });
  const send = m => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  const ask = (method, params) => new Promise(done => { waiting.set(++id, done); send({ id, method, params }); });
  const { result } = await ask('initialize', { protocolVersion: '2025-11-25' });
  send({ method: 'notifications/initialized' });
  return { hello: result.instructions, tools: async () => (await ask('tools/list')).result.tools.map(tool => tool.name),
    call: async (name, input = {}) => (await ask('tools/call', { name, arguments: input })).result,
    card: async () => { const m = await ask('resources/read', { uri: 'ui://askerdo/style.html' }); return m.result?.contents[0].text; } };
}

test('one registration follows the folder it runs in, the current settings and a project left out', async t => {
  const root = tempDir('askerdo-t3-', t), was = process.env.ASKERDO_SANDBOX_HOME;
  process.env.ASKERDO_SANDBOX_HOME = root;
  t.after(() => { if (was === undefined) delete process.env.ASKERDO_SANDBOX_HOME; else process.env.ASKERDO_SANDBOX_HOME = was; });
  const make = name => {
    const dir = join(root, name);
    mkdirSync(dir);
    execFileSync('git', ['init', '-q', dir]);
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://example.invalid/sample/' + name + '.git']);
    return dir;
  };
  const known = make('known'), fresh = make('fresh'), tree = join(root, 'tree');
  execFileSync('git', ['-C', known, '-c', 'user.name=Sample', '-c', 'user.email=sample@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'Start']);
  execFileSync('git', ['-C', known, 'worktree', 'add', '-q', tree]);
  const project = await projectState({ cwd: known, call: null });
  let weather = true, asked = 0;
  const reads = { listWork: () => [{ id: 'WS-1', projectRepos: [project.project] }], resolveSession: () => ({ replyPreferences: { weather } }) };
  const board = { read: async name => { asked++; return { result: reads[name](), stale: false }; } };
  const server = createServer((req, res) => handleT3Project(board, req, res));
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const route = join(root, 'local.json');
  const tool = packageTools(join(root, 'package'), { board: route, project: route });
  // The address appears after the tools were registered, as it does when the server starts later.
  const early = await connect(t, tool, known);
  assert.equal(await early.card(), undefined);
  assert.equal((await early.call('askerdo_style')).isError, true);
  writeFileSync(route, JSON.stringify({ url: 'http://127.0.0.1:' + server.address().port + '/secret/local' }));

  const main = await connect(t, tool, known), branch = await connect(t, tool, tree);
  assert.equal(main.hello, undefined);
  for (const chat of [main, branch]) assert.match((await chat.call('askerdo_project')).content[0].text, /Project known.* on the AskerDo board/);
  assert.match(await main.card(), /WEATHER/);
  weather = false;
  await new Promise(done => setTimeout(done, 1600));
  assert.doesNotMatch(await main.card(), /WEATHER/);

  const other = await connect(t, tool, fresh);
  assert.match(other.hello, /t3 leave-out/);
  // The example a thread copies for the first workstream is one the board takes.
  const real = await startBoard();
  t.after(() => real.close());
  assert.ok((await boardCall('createRecord', { kind: 'workstream', ...JSON.parse(/\{.*\}/.exec(other.hello)[0]) }, { env: { ASKERDO_BOARD_URL: real.url, ASKERDO_BOARD_TOKEN: real.token }, direct: true })).id);
  assert.ok((await other.tools()).includes('ask'));
  assert.equal(setLeftOut(fresh, true), true);
  await new Promise(done => setTimeout(done, 1600));
  const before = asked;
  assert.deepEqual(await other.tools(), []);
  assert.equal((await other.call('ask', {})).isError, true);
  assert.ok(asked > before);
  assert.deepEqual((await branch.tools()).includes('askerdo_project'), true);
  assert.equal(setLeftOut(fresh, false), true);
  assert.ok((await (await connect(t, tool, fresh)).tools()).length);
});

test('a thread\'s tool call saves under its own name, a chat it started updates only its task, and only the user answers where work goes', async () => {
  const ran = [];
  let typed = {};
  const run = async call => {
    ran.push(call);
    return { code: 0, stdout: JSON.stringify(call.argv[0] === 'show' ? { id: 'Q7', name: 'where it goes', labels: ['placement'], ...typed } : { id: 'TR-1', at: 'then', boardUrl: 'http://127.0.0.1:1/secret/r/x' }), stderr: '' };
  };
  const call = (name, input, thread) => t3Tool({ op: 'call', name, input, thread, cwd: tempDir('askerdo-t3-') }, { run, version: '1.0.0' });
  const noted = await call('note', { id: 'TR-1', body: 'Checked.' }, 'thread-1');
  assert.equal(noted.isError, undefined);
  assert.ok(!noted.text.includes('secret'));
  assert.equal(ran[0].argv[ran[0].argv.indexOf('--session') + 1], ownerOf('thread-1'));
  assert.equal(ran[0].stdin, 'Checked.');
  const agent = 'thread:delegated-task:1';
  for (const [name, input] of [['note', { id: 'TR-1', body: 'Checked.' }], ['task_update', { id: 'T-1', inHand: true }], ['fact', { title: 'x', body: 'y' }]])
    assert.equal((await call(name, input, agent)).isError, true);
  assert.equal(ran.length, 1);
  for (const [name, input] of [['note', { id: 'T-1', body: 'Checked.' }], ['task_update', { id: 'T-1', checks: { done: [1] } }]]) {
    assert.equal((await call(name, input, agent)).isError, undefined);
    const { argv, env } = ran.pop();
    assert.deepEqual([argv[argv.indexOf('--session') + 1], env.T3CODE_THREAD_ID], [agent, agent]);
  }
  assert.equal((await call('answer', { id: 'Q7', pick: 'a' }, 'thread-1')).isError, true);
  // The thread's reader saved the token the user typed, so the agent hears that it stands and writes nothing.
  typed = { status: 'answered', answer: 'Q7a, on this track', answered: '2026-12-28T17:02:24Z' };
  const stands = await call('answer', { id: 'Q7', pick: 'a' }, 'thread-1');
  assert.deepEqual([stands.isError, /saved/.test(stands.text), stands.text.includes('on this track'), stands.text.includes('2026-12-28 17:02')], [undefined, true, true, true]);
  assert.equal((await call('answer', { id: 'Q7', pick: 'b' }, 'thread-1')).isError, true);
  assert.deepEqual(ran.slice(1).map(c => c.argv[0]), ['show', 'show', 'show']);

  // Plain words count only when T3 recorded them as the user's, and never for a question that carries a go.
  const heard = 'It belongs with the scanner faults, so put it in the field bugs track please';
  const plain = (words, q = {}) => { typed = { created: '2026-12-28T17:00:00Z', ...q };
    return t3Tool({ op: 'call', name: 'answer', input: { id: 'Q7', words }, thread: 'thread-1', cwd: tempDir('askerdo-t3-') }, { run, version: '1.0.0', typed: async (thread, words) => thread === 'thread-1' && quotedIn(heard, words) }); };
  const answers = () => ran.filter(c => c.argv[0] === 'answer');
  assert.deepEqual([(await plain('put it on the next track')).isError, (await plain('field bugs track', { goOption: 'a' })).isError, answers().length], [true, true, 0]);
  assert.equal((await plain('"belongs with the  Scanner Faults"')).isError, undefined);
  assert.ok(answers()[0].argv.includes('--user') && answers()[0].argv.includes('--words'));

  // Taking back is the thread's own act, never the user's.
  assert.equal((await call('take_back', { id: 'Q7' }, 'thread-1')).isError, true);
  assert.equal((await call('take_back', { id: 'Q7', reason: 'asked twice', stands: 'Q8' }, 'thread-1')).isError, undefined);
  const { argv } = ran.at(-1);
  assert.deepEqual([argv[0], argv.includes('--user'), argv[argv.indexOf('--session') + 1]], ['take-back', false, ownerOf('thread-1')]);

  // A handoff that waited for agents lands and its reply is lost. The next try names the track, which the thread no longer holds.
  let landed = false;
  const lossy = async ({ argv }) => {
    if (argv[0] === 'track') return { code: 0, stdout: JSON.stringify(landed ? { held: false } : { held: true, track: 'TR-1', workstream: 'WS-1' }), stderr: '' };
    const again = landed;
    landed = true;
    return again && argv.includes('TR-1') ? { code: 0, stdout: JSON.stringify({ id: 'TR-1.1', track: 'TR-1', status: 'waiting', released: true }), stderr: '' } : { code: 2, stdout: '', stderr: 'AskerDo: no reply came back. It may have run' };
  };
  const wish = { input: { focus: 'Go on', state: 'Half done.' }, cwd: tempDir('askerdo-t3-') };
  const tell = () => landedHandoff('thread-1', wish, ['one'], { run: lossy, version: '1.0.0' });
  assert.equal(await tell(), '');
  const told = await tell();
  assert.ok(told.includes('TR-1.1') && !told.includes('not written'), told);
});
