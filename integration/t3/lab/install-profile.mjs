// Runs real package files on scratch Windows profiles with no Node on PATH: a new PC, then one that
// already has an AskerDo command and Claude plugin. Codex is a stand-in. Nothing of this account is read
// but the signed T3 program, which is copied. Usage: install-profile.mjs <package.cmd> [<newer package.cmd>]
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { boardJoinCode, startBoard } from '../../../lib/board-call.mjs';
import { finish, json, profile, put, step, windows, work } from './scratch-pc.mjs';

const [first, second] = process.argv.slice(2).map(file => resolve(file));
const repository = resolve(import.meta.dirname, '../../..');

function hook(pc, command, event) {
  const [exe, ...args] = command.match(/"[^"]*"|\S+/g).map(part => part.replace(/^"|"$/g, ''));
  const said = spawnSync(exe, args, { cwd: pc.home, encoding: 'utf8', input: JSON.stringify(event), env: { ...pc.env, CODEX_INTERNAL_ORIGINATOR_OVERRIDE: 't3code' }, timeout: 15000 });
  assert.equal(said.status, 0, said.stderr);
  return { exe, said: said.stdout };
}
const problems = async pc => JSON.parse(await pc.run(pc.cmd, 'check --json').catch(error => error.message.slice(error.message.indexOf('{')))).problems;
const started = pc => json(join(pc.at.codex, 'hooks.json')).hooks.SessionStart.flatMap(group => group.hooks).find(one => one.command.includes('chat-start')).command;

async function newPc(board) {
  const pc = profile('new'), { cmd, run } = pc;
  const left = await run(first, '--yes --own-files-only');
  assert.ok(pc.intact() && !existsSync(join(pc.root, 'cli.mjs')) && !pc.server());
  assert.match(left, /Codex and Antigravity \w+ do not have AskerDo/);
  step('new PC: o leaves the files of other programs alone and says what is missing');

  const { code } = await boardJoinCode('scratch-pc', { url: board.url, token: board.token });
  const said = await run(cmd, 'setup --yes --connect-chats --board ' + board.url + ' --code ' + code + ' --device scratch-pc');
  console.log(said);
  let state = await pc.check();
  assert.deepEqual(state.problems, []);
  assert.match(await run(cmd, 'run settings'), /t3Connect/);
  assert.equal(json(join(pc.root, 'pc/config.json')).t3Connect, 'on');
  assert.ok((await run(cmd, 'run list')) !== undefined);
  const old = pc.version(), node = join(pc.local, 'AskerDo-T3/node/node.exe').toLowerCase();
  assert.ok(pc.server().dir.includes(old));
  const start = hook(pc, started(pc), { hook_event_name: 'SessionStart', source: 'startup', cwd: pc.home, session_id: 'one' });
  assert.equal(start.exe.toLowerCase(), node);
  assert.match(start.said, /askerdo-t3\.cmd/);
  assert.ok(json(join(pc.at.antigravity, 'mcp_config.json')).mcpServers.askerdo.command.toLowerCase() === node);
  step('new PC: one answer sets up both providers, the command, the server, the board and connecting, all on the packaged Node');

  // The server runs from the files being repaired.
  const lib = join(pc.local, 'AskerDo-T3/versions', old, 'lib/t3-project.mjs'), whole = readFileSync(lib, 'utf8'), { pid } = pc.server();
  assert.match(await run(first, '--yes'), /already installed/);
  assert.equal(pc.server().pid, pid);
  const root = join(pc.local, 'AskerDo-T3-Development'), page = join(root, json(join(root, 'installed.json')).folder, 'index.html');
  appendFileSync(page, 'x');
  assert.equal((await problems(pc)).length, 1);
  await run(first, '--yes');
  assert.deepEqual([await problems(pc), pc.server().pid], [[], pid]);
  appendFileSync(lib, '\n// damaged\n');
  assert.equal((await problems(pc)).length, 1);
  await run(first, '--yes');
  assert.equal(readFileSync(lib, 'utf8'), whole);
  assert.notEqual(pc.server().pid, pid);
  assert.deepEqual((await pc.check()).problems, []);
  step('new PC: the same package leaves a good setup alone and repairs a damaged one while its server runs');

  if (second) {
    await run(second, '--yes');
    assert.notEqual(pc.version(), old);
    assert.ok(pc.server().dir.includes(pc.version()) && readFileSync(join(pc.root, 'cli.mjs'), 'utf8').includes(pc.version()));
    assert.deepEqual((await pc.check()).problems, []);
    await run(cmd, 'go-back --yes');
    assert.equal(pc.version(), old);
    assert.ok(pc.server().dir.includes(old) && readFileSync(join(pc.root, 'cli.mjs'), 'utf8').includes(old));
    assert.deepEqual((await pc.check()).problems, []);
    // As a window closed during an update leaves it.
    const file = join(pc.local, 'AskerDo-T3/state.json'), state = json(file);
    put(file, JSON.stringify({ ...state, pending: { id: state.previous.id, panel: state.previous.panel, over: state.current.panel.digest } }));
    assert.deepEqual((await pc.check()).problems, []);
    assert.equal(json(file).pending, null);
    assert.match(await run(first, '--yes'), /already installed/);
    step('new PC: a stopped update is put back, and the same package finds nothing to change');
    step('new PC: an update and a way back move the command, the server and the entries with them');
  }

  writeFileSync(join(pc.at.codex, 'hooks.json'), pc.files[join(pc.at.codex, 'hooks.json')]);
  state = JSON.parse(await run(cmd, 'check --json', 1));
  assert.ok(state.problems.length && state.problems.every(p => p.problem && p.fix));
  console.log(JSON.stringify(state.problems, null, 1));
  await run(cmd, 'setup --yes');
  assert.deepEqual((await pc.check()).problems, []);
  step('new PC: check names a lost entry with its fix, and that fix works');

  await run(cmd, 'remove --yes');
  assert.ok(!existsSync(join(pc.root, 'cli.mjs')) && !pc.server() && !existsSync(join(pc.local, 'AskerDo-T3')));
  // The step above changed hooks.json by hand, so there only AskerDo's own part goes.
  const edited = join(pc.at.codex, 'hooks.json');
  assert.deepEqual(json(edited), JSON.parse(pc.files[edited]));
  put(edited, pc.files[edited]);
  assert.ok(pc.intact(), 'a file did not get its bytes back');
  step('new PC: remove gives untouched files their earlier bytes, takes only its part from an edited one, and stops the server');
}

async function oldPc() {
  const pc = profile('old'), checkout = join(work, 'old', 'checkout'), { cmd, run } = pc;
  mkdirSync(checkout);
  const archive = join(work, 'old', 'copy.tar');
  for (const [exe, args] of [['git', ['-C', repository, 'archive', '-o', archive, 'HEAD']], [join(windows, 'System32/tar.exe'), ['-xf', archive, '-C', checkout]]])
    assert.equal(spawnSync(exe, args).status, 0);
  const made = spawnSync(process.execPath, [join(checkout, 'integration/t3/setup-cli.mjs'), '--install'], { env: pc.env, encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  const plugins = join(pc.at.claude, 'plugins/installed_plugins.json'), settings = join(pc.at.claude, 'settings.json'), launcher = join(pc.root, 'cli.mjs');
  put(plugins, JSON.stringify({ plugins: { 'askerdo@askerdo': [{ scope: 'user', installPath: checkout }] } }));
  put(settings, JSON.stringify({ enabledPlugins: { 'askerdo@askerdo': true } }));
  const kept = () => [plugins, settings, launcher].map(file => readFileSync(file, 'utf8')), before = kept();
  assert.ok(before[2].includes('checkout'));
  console.log(await run(first, '--yes --connect-chats'));
  assert.deepEqual(kept(), before);
  assert.ok(pc.server().dir.startsWith(checkout));
  assert.deepEqual((await pc.check()).problems, []);
  step('PC with AskerDo: its command and Claude plugin stay byte for byte, and its own copy serves the chats');
  await run(cmd, 'remove --yes');
  assert.deepEqual(kept(), before);
  assert.ok(pc.intact() && !existsSync(join(pc.local, 'AskerDo-T3')));
  step('PC with AskerDo: remove keeps both too');
}

const board = await startBoard({ device: 'lab' });
let failed = false;
try { await newPc(board); await oldPc(); }
catch (error) { failed = true; console.error(error); process.exitCode = 1; }
finally {
  await board.close();
  finish(failed);
}
