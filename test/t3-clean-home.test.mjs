// First use and diagnosis through the real CLI in a home Claude never started in.
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { t3Health } from '../integration/t3/release/health.mjs';
import { boardJoinCode, startBoard } from '../lib/board-call.mjs';
import { revokeToken } from '../server/api.mjs';
import { cliLauncher, pluginVersion } from '../lib/node-helpers.mjs';
import { runNode, startNode } from './helpers/run-node.mjs';
import { childEnv, tempDir } from './helpers/sandbox.mjs';

const cli = fileURLToPath(new URL('../bin/askerdo.mjs', import.meta.url));
const launcherFor = file => cliLauncher().replace(/"file:.*"/, () => JSON.stringify(pathToFileURL(file).href));

// Ends a child that hangs, so a failure never holds the run open.
const STUCK_MS = 120000;

// A home can hold a server, so it goes at the end of the file, after every test has stopped its own.
// ASKERDO_NO_BOARD: the sync behind a saved option would otherwise start a detached server that outlives the run.
function cleanHome() {
  const home = realpathSync.native(tempDir('askerdo-t3-'));
  const env = childEnv({
    HOME:home, USERPROFILE:home, LOCALAPPDATA:join(home, 'local'),
    ASKERDO_NO_BOARD:'1', ASKERDO_SCHTASKS:join(home, 'no-schtasks'),
  });
  for (const name of ['ASKERDO_BOARD_URL', 'ASKERDO_BOARD_TOKEN', 'CLAUDE_PLUGIN_DATA',
    'CLAUDECODE', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_PLUGIN_CACHE_DIR', 'CODEX_HOME', 'GEMINI_HOME', 'T3CODE_THREAD_ID']) delete env[name];
  // Asynchronous, so a board in this process can answer the command.
  const run = async (file, ...args) => {
    // The update check reads this checkout's own git state, which no case here is about.
    const at = args[0] === 'status' ? { ...env, GIT_DIR:join(home, 'no-remote.git') } : env;
    const { status, stdout, stderr } = await runNode([file, ...args], { env:at, cwd:home, timeout:STUCK_MS });
    return { code:status, stdout, stderr };
  };
  const json = async (...args) => {
    const result = await run(cli, ...args, '--json');
    assert.ok(result.stdout.trim(), `${args[0]} exited ${result.code} without JSON: ${result.stderr.trim()}`);
    return JSON.parse(result.stdout);
  };
  const root = join(home, '.claude', 'askerdo');
  return { home, env, run, json, root, launcher:join(root, 'cli.mjs'), pc:join(root, 'pc') };
}
const problem = (report, key) => report.problems.find(p => p.key === key);

test('diagnosis in a clean home writes nothing and names steps that need no Claude', async () => {
  const { home, env, json } = cleanHome();
  const first = await json('status');
  assert.deepEqual(first.problems.map(p => p.key), ['config']);
  assert.ok(first.problems[0].fix.includes(cli) && /setup --install, then .* join <board address> <code>/.test(first.problems[0].fix));
  const t3 = await json('status', '--t3');
  assert.equal(t3.launcher, 'absent');
  assert.deepEqual(t3.problems.map(p => p.key), ['Frontend']);
  assert.match(t3.problems[0].says, /not installed/);
  assert.doesNotMatch(JSON.stringify([first.problems, t3.problems]), /askerdo:configure|new session|saved frontend/);
  assert.deepEqual(readdirSync(home), []);
  // T3 has run but no frontend was installed, so no version can mismatch one.
  const data = join(home, '.t3', 'userdata');
  mkdirSync(data, { recursive:true });
  for (const serverVersion of ['0.1.18-nightly.20261221.6574', '0.1.17']) {
    writeFileSync(join(data, 'server-runtime.json'), JSON.stringify({ serverVersion }));
    const report = t3Health(env, home);
    assert.deepEqual(report.problems.map(p => p.key), ['Frontend']);
    assert.equal(report.runtime, 'v' + serverVersion);
  }
});

test('setup replaces only a launcher whose AskerDo copy is gone and resumes a partial setup', async () => {
  const { home, json, launcher, pc, root, run } = cleanHome();
  const copy = join(home, 'copy', 'bin', 'askerdo.mjs');
  mkdirSync(join(home, 'copy', 'bin'), { recursive:true });
  mkdirSync(root, { recursive:true });
  writeFileSync(copy, '');
  // A live copy and a file AskerDo did not write both stay, byte for byte.
  for (const text of [launcherFor(copy), '// another tool\nawait import("file:///gone/bin/askerdo.mjs");\n']) {
    writeFileSync(launcher, text);
    assert.equal((await json('setup', '--install')).launcherStatus, 'different');
    assert.equal(readFileSync(launcher, 'utf8'), text);
    const said = (await run(cli, 'setup')).stdout;
    assert.match(said, text.includes('another tool') ? /did not write the file/ : /belongs to the AskerDo copy at/);
    assert.match(said, /stay untouched/);
    assert.ok(!problem(await json('status', '--t3'), 'CLI'));
  }
  rmSync(pc, { recursive:true });
  writeFileSync(launcher, launcherFor(copy));
  renameSync(join(home, 'copy'), join(home, 'moved'));
  assert.notEqual((await run(launcher, 'setup')).code, 0);
  assert.match(problem(await json('status', '--t3'), 'CLI').fix, /setup --install/);
  const preview = await json('setup');
  assert.equal(preview.launcherStatus, 'stale');
  assert.deepEqual(preview.create, [launcher, pc]);
  assert.ok(preview.replaces && preview.launcherTarget === copy);
  const words = (await run(cli, 'setup')).stdout;
  assert.ok(words.includes('gone, ' + copy) && words.includes(cli + '" setup --install to replace ' + launcher + ' and create ' + pc));
  assert.equal(readFileSync(launcher, 'utf8'), launcherFor(copy));
  const done = await run(cli, 'setup', '--install');
  assert.ok(done.stdout.includes('Replaced ' + launcher + ' and created ' + pc) && done.stdout.includes(cli + '" join <board address>'));
  assert.equal(readFileSync(launcher, 'utf8'), cliLauncher());
  assert.deepEqual(readdirSync(root).sort(), ['cli.mjs', 'pc']);
  assert.ok(!problem(await json('status', '--t3'), 'CLI'));
  // A removed plugin leaves its copy for days. Without Claude nothing else repoints the launcher.
  const left = join(home, 'left', 'bin', 'askerdo.mjs');
  mkdirSync(join(home, 'left', 'bin'), { recursive:true });
  writeFileSync(left, '');
  writeFileSync(join(home, 'left', '.orphaned_at'), '1');
  writeFileSync(launcher, launcherFor(left));
  const plugins = join(home, '.claude', 'plugins');
  mkdirSync(plugins);
  writeFileSync(join(plugins, 'installed_plugins.json'), JSON.stringify({ plugins:{ 'askerdo@askerdo':[] } }));
  assert.equal((await json('setup', '--install')).launcherStatus, 'different');
  rmSync(plugins, { recursive:true });
  assert.ok(problem(await json('status', '--t3'), 'CLI'));
  const stale = (await run(cli, 'setup')).stdout;
  assert.ok(stale.includes(left) && /retired|removed plugin/i.test(stale));
  assert.deepEqual((await json('setup', '--install')).created, [launcher]);
  assert.equal(readFileSync(launcher, 'utf8'), cliLauncher());
  // An interrupted setup can leave the launcher without its folder.
  const { mtimeNs } = statSync(launcher, { bigint:true });
  rmSync(pc, { recursive:true });
  assert.deepEqual((await json('setup', '--install')).created, [pc]);
  assert.equal(statSync(launcher, { bigint:true }).mtimeNs, mtimeNs);
});

test('a joined home diagnoses a missing or dead launcher, a revoked board token and their recovery', async t => {
  const { home, json, launcher, pc, root, run } = cleanHome();
  const board = await startBoard();
  t.after(async () => { await board.close(); board.db.close(); });
  const { code } = await boardJoinCode('sample-pc', { url:board.url, token:board.token });
  // Joining from the checkout before setup is the order most likely to go wrong.
  assert.equal((await run(cli, 'join', board.url, code, '--device', 'sample-pc')).code, 0);
  const saved = readFileSync(join(pc, 'config.json'), 'utf8');
  const missing = problem(await json('status'), 'store');
  assert.match(missing.says, /no launcher/);
  assert.ok(missing.fix.includes(cli + '" setup --install'));
  writeFileSync(launcher, launcherFor(join(home, 'gone', 'bin', 'askerdo.mjs')));
  assert.match(problem(await json('status'), 'store').says, /copy that is gone/);
  assert.deepEqual((await json('setup', '--install')).created, [launcher]);
  const healthy = JSON.parse((await run(launcher, 'status', '--json')).stdout);
  assert.deepEqual(healthy.problems.map(p => p.key), ['server']);
  assert.ok(healthy.problems[0].fix.includes(cli + '" board'));
  const { boardToken } = JSON.parse(saved);
  assert.ok(readFileSync(join(pc, 'config.json'), 'utf8') === saved);
  revokeToken(board.db, 'sample-pc');
  const denied = problem(await json('status'), 'board');
  assert.match(denied.says, /does not know this PC's token/);
  assert.ok(!JSON.stringify(denied).includes(boardToken));
  // The settings hold no board name, so each printed way back asks for it. Followed as printed, it adds no second device.
  const devices = () => board.db.prepare('SELECT device FROM tokens WHERE revoked IS NULL ORDER BY device').all().map(r => r.device);
  const others = devices();
  const config = join(pc, 'config.json');
  for (const [text, key] of [[saved, 'board'], [null, 'config'], ['{"boardUrl":"http', 'config'], ['{"queue":"hub"}', 'config']]) {
    if (text === null) rmSync(config); else writeFileSync(config, text);
    const { fix } = problem(await json('status'), key);
    assert.match(fix, /node "\$HOME\/\.claude\/askerdo\/cli\.mjs" join-code --device </);
    // An earlier client's status suggests the hostname. The server's own refusal must be sufficient.
    if (key === 'board') {
      const { stderr } = await run(cli, 'list');
      const [, device] = stderr.match(/join-code --device (<[^>]+>)/) ?? [];
      assert.ok(device && stderr.includes('join <board address> <code> --device ' + device), stderr);
      assert.ok(!stderr.includes(boardToken));
    }
    const [, name] = / join-code --device (<[^>]+>)/.exec(fix);
    if (text === null) assert.match((await run(cli, 'list')).stderr, /status first/);
    if (text?.endsWith('http')) rmSync(config);
    const { code } = await boardJoinCode('sample-pc', { url:board.url, token:board.token });
    const steps = fix.slice(fix.indexOf(name)).split(cli + '" ')[1].split(' here')[0];
    const args = steps.replace('<board address>', board.url).replace('<code>', code).replace(name, 'sample-pc').split(' ');
    assert.equal((await run(launcher, ...args)).code, 0, steps);
    assert.ok(!problem(await json('status'), key));
    assert.deepEqual(devices(), [...others, 'sample-pc'].sort());
  }

  // A PC using T3 can have Claude installed without starting it to make today's copy.
  assert.ok(!healthy.checks.some(c => c.key === 'backup'));
  carry(home);
  const host = join(root, 'board-host');
  mkdirSync(host, { recursive:true });
  writeFileSync(join(host, 'host.json'), JSON.stringify({ port:Number(new URL(board.url).port) }));
  const copy = async (...args) => (await json('status', ...args)).checks.find(c => c.key === 'backup');
  assert.equal(await copy('--pc-only'), undefined);
  const missingCopy = await copy();
  assert.ok(missingCopy?.note && missingCopy.says.includes(cli + '" backup'));
  assert.ok(!existsSync(join(host, 'backups')));
});

const worker = name => fileURLToPath(new URL('../integration/t3/' + name + '.mjs', import.meta.url));
const link = 't3-thread://v2/sample/thread';

// One supervised reader, as the connector starts it. It asks for T3's grants only once its board settings hold.
async function native(env) {
  const child = startNode([worker('native-board'), link, 'host', 'none', 'project', 'track', 'AskerDo board ' + 'b'.repeat(32), '--background'], { env });
  let out = '', err = '';
  child.stderr.on('data', data => { err += data; });
  child.stdout.on('data', data => { out += data; if (/^list$/m.test(out)) child.stdin.end(); });
  const [code] = await once(child, 'close');
  return { out, err, code };
}

test('a thread reader explains a missing or damaged board before any T3 access, and leaves at once',
  { skip:process.platform !== 'win32' && 'Windows launchers' }, async () => {
    const { env, home, json, pc } = cleanHome();
    const boardUrl = 'http://127.0.0.1:9', boardToken = 'private-token';
    const config = join(pc, 'config.json');
    mkdirSync(pc, { recursive:true });
    for (const [text, expected, joined] of [
      [null, /has not joined a board/],
      ['{"boardUrl":"http', /damaged[\s\S]*\.claude\/askerdo\/pc\/config\.json/],
      [JSON.stringify({ boardUrl }), /no device token/],
      [JSON.stringify({ boardUrl:'file:private-board', boardToken }), /address is not usable/],
      [JSON.stringify({ boardUrl, boardToken }), /^list$/m, true],
    ]) {
      if (text !== null) writeFileSync(config, text);
      const { out, err, code } = await native(env);
      assert.match(out, expected);
      assert.deepEqual([/^list$/m.test(out), code, err], [!!joined, joined ? 0 : 1, '']);
      if (!joined) assert.match(out, /^ended blocked$/m);
      // The controller ends the connection on any other or longer line.
      for (const line of out.trimEnd().split('\n')) assert.ok(/^(list$|ended |status [ -~]+$)/.test(line) && line.length < 1024, line);
      // The PC check names the same damage, and no step needs a command on the path.
      const status = problem(await json('status'), 'config');
      assert.equal(/are damaged/.test(status?.says), /settings on this PC are damaged/.test(out));
      assert.doesNotMatch(out + JSON.stringify(status ?? {}), /(?:run|with) askerdo /);
      for (const secret of ['private-', boardUrl, home, home.replaceAll('\\', '/')]) assert.ok(!out.includes(secret), 'private detail shown');
      if (text !== null) assert.equal(readFileSync(config, 'utf8'), text);
    }
  });


const carry = home => {
  mkdirSync(join(home, '.claude', 'plugins'), { recursive:true });
  writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), '{"plugins":{"askerdo@askerdo":[]}}');
};

test('a cancelled board move succeeds only once this PC reads the board again', async t => {
  const { run, root } = cleanHome();
  let ours = true;
  const serve = async answer => {
    const server = createHttpServer((req, res) => {
      if (ours && req.url.endsWith('/ping')) {
        res.writeHead(204, { 'x-askerdo-board':pluginVersion(), 'x-askerdo-code':'current' }).end();
        return;
      }
      const body = answer(req.url);
      res.writeHead(body ? 200 : 404, { 'content-type':'application/json' }).end(JSON.stringify(body || {}));
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
    return server.address().port;
  };
  // The board answers at once; the local server is still waiting to try it again.
  const board = await serve(() => ({ ok:true }));
  let reads = 0;
  const local = await serve(url => url.endsWith('/state') && { ok:true, result:{ online:++reads > 2 } });
  const secret = 'c3'.repeat(16);
  for (const dir of ['board', 'board-host']) mkdirSync(join(root, dir), { recursive:true });
  writeFileSync(join(root, 'board', 'secret'), secret);
  writeFileSync(join(root, 'board', 'port'), String(local));
  writeFileSync(join(root, 'board', 'local.json'), JSON.stringify({ url:`http://127.0.0.1:${local}/${secret}/local`, board:`http://localhost:${board}`, pid:process.pid }));
  writeFileSync(join(root, 'board-host', 'host.json'), JSON.stringify({ port:board }));
  writeFileSync(join(root, 'board-host', 'hold.json'), JSON.stringify({ why:'a move', url:'http://127.0.0.1:9' }));
  const { code, stdout, stderr } = await run(cli, 'board', 'move', '--cancel', '--json');
  assert.equal(code, 0, stderr);
  assert.equal(JSON.parse(stdout).answering, true);
  assert.ok(reads > 2, 'It waited for the local server to reconnect');
  const hold = join(root, 'board-host', 'hold.json');
  assert.ok(!existsSync(hold));

  // A different program holds the local port. The hosted board still answers.
  ours = false;
  rmSync(join(root, 'board', 'local.json'));
  writeFileSync(hold, JSON.stringify({ why:'a move', url:'http://127.0.0.1:9' }));
  const refused = await run(cli, 'board', 'move', '--cancel', '--json');
  assert.equal(refused.code, 0, refused.stderr);
  assert.equal(JSON.parse(refused.stdout).answering, false);
  assert.ok(!existsSync(hold));
});

// Start a server, resolve once its output matches and stop it with the test.
async function serve(t, env, match, ...args) {
  const child = spawn(process.execPath, args, { env, windowsHide:true, timeout:STUCK_MS, stdio:['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stderr.resume();
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode) return;
    const closed = once(child, 'close');
    child.kill();
    await closed;
  });
  return new Promise((done, fail) => {
    child.once('close', () => fail(new Error('Server stopped early')));
    child.stdout.setEncoding('utf8').on('data', part => { out += part; if (match.test(out)) done(out); });
  });
}
const repo = fileURLToPath(new URL('..', import.meta.url));
const printed = (text, url) => {
  const [, args] = /^ *node bin\/askerdo\.mjs (join .+)$/m.exec(text);
  return args.replace(/http:\/\/(<this host>|\S+?):\d+/, url).split(' ');
};

test('the printed commands join a first PC to a new board and a second PC through the first', async t => {
  const host = realpathSync.native(tempDir('askerdo-t3-')), db = join(host, 'askerdo.db');
  const server = join(repo, 'server', 'cli.mjs');
  const first = cleanHome(), second = cleanHome();
  const start = await serve(t, first.env, /reaches this board at/, '--disable-warning=ExperimentalWarning', server,
    'serve', '--db', db, '--port', '0', '--host', '127.0.0.1');
  const [, port] = /listening on 127\.0\.0\.1:(\d+)/.exec(start), url = 'http://127.0.0.1:' + port;
  assert.match(start, /run \/askerdo:configure/);
  assert.match(start, /not on this host/);
  // The host supervisor can retry only if a failed server exits.
  const clash = await second.run(server, 'serve', '--db', join(second.home, 'other.db'), '--port', port, '--host', '127.0.0.1');
  assert.equal(clash.code, 1, clash.stderr);
  assert.match(clash.stderr, /EADDRINUSE/);
  const setup = printed(start, url);
  assert.deepEqual(setup.slice(3), ['--seed']);
  // The PC that has not joined has no code to give.
  assert.equal((await second.run(cli, 'join-code')).code, 1);
  assert.equal((await first.run(cli, ...setup, '--device', 'first')).code, 0);
  const reused = await second.run(cli, ...setup, '--device', 'second');
  assert.notEqual(reused.code, 0);
  assert.ok(!existsSync(join(second.pc, 'config.json')));
  const spent = await first.run(server, 'setup-code', '--db', db, '--port', port);
  assert.equal(spent.code, 1);
  assert.match(spent.stderr, /mint a join code on a PC on the board/);
  const line = printed((await first.run(cli, 'join-code', '--device', 'second')).stdout, url);
  assert.deepEqual(line.slice(3), ['--device', 'second']);
  assert.equal((await second.run(cli, ...line)).code, 0);
  assert.notEqual((await second.run(cli, ...line)).code, 0);
  const tokens = [first, second].map(pc => JSON.parse(readFileSync(join(pc.pc, 'config.json'), 'utf8')).boardToken);
  assert.notEqual(tokens[0], tokens[1]);
  for (const pc of [first, second]) assert.equal((await pc.run(cli, 'list')).code, 0);
});

test('the local server words a missing board for its own PC and gives both routes for another', async t => {
  const board = await startBoard();
  t.after(async () => { await board.close(); board.db.close(); });
  {
    const { env, root, run } = cleanHome();
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const { port } = probe.address();
    await new Promise(done => probe.close(done));
    const secret = 'a1'.repeat(16), base = 'http://127.0.0.1:' + port + '/' + secret;
    mkdirSync(join(root, 'board'), { recursive:true });
    for (const [name, text] of [['secret', secret], ['port', String(port)], ['notify.json', '{"enabled":false,"sound":false,"tray":false}']])
      writeFileSync(join(root, 'board', name), text + '\n');
    await serve(t, env, /\n/, join(repo, 'hooks', 'board-server.mjs'), '--root', root);
    const none = await (await fetch(base + '/')).text();
    assert.ok(none.includes(cli + '" board here'), none);
    assert.doesNotMatch(none, /askerdo:configure/);
    assert.ok(none.includes(cli + '" join <board address> <code>'), none);
    assert.equal((await fetch(base + '/api/join-code', { method:'POST' })).status, 409);
    const { code } = await boardJoinCode('host-pc', { url:board.url, token:board.token });
    assert.equal((await run(cli, 'join', board.url, code, '--device', 'host-pc')).code, 0);
    const page = await (await fetch(base + '/add-pc')).text();
    assert.match(page, /askerdo:configure/);
    assert.match(page, /without Claude there, run in its AskerDo checkout/);
    for (const [, script] of page.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(script);
    for (const [, id] of page.matchAll(/getElementById\("([^"]+)"\)/g)) assert.ok(page.includes('id="' + id + '"'), id);
    const minted = await (await fetch(base + '/api/join-code', { method:'POST' })).json();
    assert.ok(minted.line.startsWith('node "$HOME/.claude/plugins/marketplaces/askerdo/bin/askerdo.mjs" join '));
    assert.equal(minted.checkoutLine, minted.line.replace(/^node "[^"]*"/, 'node bin/askerdo.mjs'));
    const next = cleanHome();
    assert.equal((await next.run(cli, ...printed(minted.checkoutLine, board.url), '--device', 'next')).code, 0);
  }
});

test('a home where Claude carries AskerDo keeps the session and interview advice', async () => {
  const { home, json } = cleanHome();
  mkdirSync(join(home, '.claude', 'plugins'), { recursive:true });
  const registry = join(home, '.claude', 'plugins', 'installed_plugins.json');
  for (const [text, carried] of [['{"plugins":{"askerdo@askerdo":[]}}', true], ['{"plugins":{"other@market":[]}}', false], ['{', true]]) {
    writeFileSync(registry, text);
    assert.equal(/askerdo:configure/.test(problem(await json('status'), 'config').fix), carried, text);
  }
});

test('frontend diagnosis separates never installed, interrupted and altered folders', () => {
  const { home, env } = cleanHome();
  const frontend = (at = env) => problem(t3Health(at, home), 'Frontend').says;
  const { LOCALAPPDATA, ...other } = env;
  assert.match(frontend(other), /No local application folder/);
  assert.match(frontend(), /not installed/);
  const watched = join(LOCALAPPDATA, 'AskerDo-T3-Development');
  const lock = join(watched, '.installing'), owner = pid => writeFileSync(join(lock, 'owner.json'), JSON.stringify({ pid }));
  mkdirSync(lock, { recursive:true });
  owner(process.ppid);
  assert.ok(!t3Health(env, home).problems.some(row => row.key === 'Frontend'), 'one that still runs is no fault');
  owner(spawnSync(process.execPath, ['-e', '']).pid);
  assert.match(frontend(), /interrupted/);
  rmSync(join(watched, '.installing'), { recursive:true });
  assert.match(frontend(), /different from its receipt/);
  assert.ok(!existsSync(join(home, '.claude')));
});

test('setup, joining and diagnosis stay inside the temporary sandbox home', async t => {
  const { home, env, json, run, launcher } = cleanHome();
  const sandbox = realpathSync.native(tempDir('askerdo-t3-', t));
  env.ASKERDO_SANDBOX_HOME = sandbox;
  assert.ok((await json('setup', '--install')).launcher.startsWith(sandbox));
  assert.equal((await json('status', '--t3')).launcher, 'current');
  assert.ok(!existsSync(launcher) && !existsSync(join(home, '.claude')));
  const board = await startBoard();
  t.after(async () => { await board.close(); board.db.close(); });
  const { code } = await boardJoinCode('win-worker-temp', { url:board.url, token:board.token });
  const joined = await run(cli, 'join', board.url, code, '--device', 'win-worker-temp');
  assert.equal(joined.code, 0, joined.stderr);
  assert.deepEqual((await json('status')).problems.map(p => p.key), ['server']);
  assert.ok(!existsSync(join(sandbox, '.claude', 'askerdo', 'board')), 'no local board server or identity created');
  // The original home still has neither setup nor a board connection.
  delete env.ASKERDO_SANDBOX_HOME;
  assert.deepEqual(readdirSync(home), []);
  assert.deepEqual((await json('status')).problems.map(p => p.key), ['config']);
  assert.equal((await json('status', '--t3')).launcher, 'absent');
});

test('a manual Codex refresh in a home Claude never started in writes only its own file, past a stale launcher', async () => {
  const { home, env, run, root, launcher } = cleanHome();
  env.ASKERDO_BOARD_URL = 'file:' + join(home, 'board.db').replace(/\\/g, '/');
  // A launcher left behind by a copy that is gone, which the checkout command must not need or touch.
  mkdirSync(root, { recursive:true });
  const stale = launcherFor(join(home, 'gone', 'bin', 'askerdo.mjs'));
  writeFileSync(launcher, stale);
  const git = (dir, ...args) => new Promise((done, fail) => execFile('git', ['-C', dir, ...args], { env, windowsHide:true },
    (error, stdout) => (error ? fail(error) : done(stdout))));
  const project = async (name, agents) => {
    const dir = join(home, name);
    mkdirSync(dir);
    await git(dir, 'init', '-q');
    writeFileSync(join(dir, 'AGENTS.md'), agents);
    return dir;
  };
  const refresh = async dir => {
    const { status, stdout, stderr } = await runNode([cli, 'codex', 'refresh', '--json'], { env, cwd:dir });
    return { code:status, out:stdout ? JSON.parse(stdout) : null, stderr };
  };
  const mine = await project('mine', '# Use port 5000\n');
  const first = await refresh(mine);
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual([first.out.did, first.out.created, first.out.excluded], ['wrote', true, true]);
  const override = join(mine, 'AGENTS.override.md');
  assert.match(readFileSync(override, 'utf8'), /port 5000[\s\S]*Rules in force/);
  assert.match(readFileSync(join(mine, '.git', 'info', 'exclude'), 'utf8'), /^\/AGENTS\.override\.md$/m);
  assert.equal((await refresh(mine)).out.did, 'same');
  // A board rule change reaches the file only when the user runs the refresh again.
  const rule = await run(cli, 'settings', 'rule', 'add', 'sample-check', '--text', 'Run the sample check first.', '--for', 'agents');
  assert.equal(rule.code, 0, rule.stderr);
  assert.doesNotMatch(readFileSync(override, 'utf8'), /sample check/);
  assert.equal((await refresh(mine)).out.did, 'wrote');
  assert.match(readFileSync(override, 'utf8'), /Run the sample check first/);
  // Instructions AskerDo did not write stay byte for byte, and so does an unmarked rest file.
  const theirs = await project('theirs', '# Their rules\n');
  const own = '# Written by hand\n';
  writeFileSync(join(theirs, 'AGENTS.override.md'), own);
  const left = await refresh(theirs);
  assert.deepEqual([left.code, left.out.did], [0, 'left']);
  assert.equal(readFileSync(join(theirs, 'AGENTS.override.md'), 'utf8'), own);
  writeFileSync(join(mine, 'AGENTS.override.rest.md'), own);
  assert.equal((await refresh(mine)).out.did, 'same');
  assert.equal(readFileSync(join(mine, 'AGENTS.override.rest.md'), 'utf8'), own);
  assert.equal(readFileSync(launcher, 'utf8'), stale);
  assert.ok(!existsSync(join(root, 'pc', 'config.json')), 'no setup was written for it');
});
