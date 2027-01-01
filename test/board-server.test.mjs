/* Posture, lifetime and ensure tests for the AskerDo board server.
   Every case runs against a throwaway --root with identity written by hand, so
   no test ever touches the real store or squats the shipped default port. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
/* aliased: `resolve` is already a promise settler in more than one closure
   below, and one name meaning two things in one file reads badly */
import { join, resolve as resolvePath } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';
import { hostname } from 'node:os';
import { LEGACY_TASK_NAME, ensureBoardServer, mergeUnderway, registeringNode } from '../lib/board-ensure.mjs';
import { TASK_NAME, parseAction, taskXml, wantedAction, xmlEscape } from '../lib/board-task.mjs';
import { agentFile, parseAgent } from '../lib/board-agent.mjs';
import { restartForCode } from '../lib/board-host.mjs';
import { pluginRoot, pluginVersion } from '../lib/node-helpers.mjs';
/* the frame builder's own list and its own encoder: a case that spelled either
   again would be pinning its own arithmetic rather than the server's */
import { boardJoin, boardRequest, startBoard } from '../lib/board-call.mjs';
import { childEnv, quietPort, tempDir } from './helpers/sandbox.mjs';
import { startNode } from './helpers/run-node.mjs';
import { runCli } from './helpers/cli.mjs';

/* only a real hang reaches it: a replace is three process starts, seconds each on a busy PC */
const HANG_MS = 120000;

const boardScript = join(pluginRoot, 'hooks', 'board-server.mjs');
const version = pluginVersion();

/* The notification channel, off in every sandbox: a server never overwrites an
   existing settings file, so this is how a suite run on a Windows desktop stays
   free of real alerts and real tray processes. */
const CHANNEL_OFF = JSON.stringify({
  enabled: false, woken: false, closed: false, sound: false, tray: false,
});

/* The identity the store would have minted, written directly, into a home that
   already exists: only the no-flag fallback case needs a SECOND store under the
   one home, and `slug` is which of the two roots it lands in. */
async function seedStore(home, slug) {
  const root = join(home, '.claude', slug);
  const secret = randomBytes(16).toString('hex');
  const port = await quietPort();
  mkdirSync(join(root, 'board'), { recursive: true });
  writeFileSync(join(root, 'board', 'secret'), secret + '\n');
  writeFileSync(join(root, 'board', 'port'), String(port) + '\n');
  writeFileSync(join(root, 'board', 'notify.json'), CHANNEL_OFF + '\n');
  return { home, root, secret, port, base: 'http://127.0.0.1:' + port + '/' + secret };
}

/* Tests hand the server a root, and only the fallback case hands it a home. The root
   sits under a throwaway home because the server refuses a root outside ~/.claude. */
async function mint(prefix = 'nd-board-', slug = 'askerdo') {
  return seedStore(tempDir(prefix), slug);
}

/* `script` is the tree seam: the manifest-bump case runs a COPY of the server so
   the manifest it resolves can be edited without touching the repo's own */
/* `args` is the flag seam: the one case that passes anything else passes
   nothing, because argRoot's no-flag fallback is what it proves. */
/* A worker thread, unless `real`: the cases about one server replacing, adopting or outliving another keep
   processes. The pid is one no process has, so an ensure that ends a server by its pid cannot end this file. */
const NO_PID = 0x7ffffff0;
const startReal = (t, sb, env, nodeArgs, script, args) => start(t, sb, env, nodeArgs, script, args, true);
function start(t, sb, env = {}, nodeArgs = [], script = boardScript, args = ['--root', sb.root], real = false) {
  const proc = !real ? startNode([...nodeArgs, script, ...args], { env: { ...childEnv(), ...env }, pid: NO_PID }) : spawn(process.execPath, [...nodeArgs, script, ...args], {
    env: { ...childEnv(), ...env },
    /* named rather than inherited, so a case about a RELATIVE ref can say what that
       ref would have resolved against: the repo root */
    cwd: pluginRoot,
  });
  let out = '';
  let err = '';
  proc.stdout.setEncoding('utf8');
  proc.stderr.setEncoding('utf8');
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { err += d; });
  const closed = new Promise((resolve) => proc.on('close', (code) => resolve(code)));
  const line = new Promise((resolve, reject) => {
    proc.on('error', reject);
    proc.stdout.on('data', () => {
      const nl = out.indexOf('\n');
      if (nl > 0) resolve(out.slice(0, nl));
    });
    proc.on('close', () => resolve(out.split('\n')[0]));
  });
  t.after(async () => {
    try { await fetch(sb.base + '/stop', { method: 'POST' }); } catch {}
    try { proc.kill(); } catch {}
  });
  return { proc, closed, line, stdout: () => out, stderr: () => err };
}

/* fetch refuses to set Host and normalizes the path, so posture cases that
   need either go out over a raw request. */
function raw(port, path, { method = 'GET', host } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: '127.0.0.1', port, path, method,
      headers: host === undefined ? {} : { Host: host },
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* Poll until every condition holds AT ONCE: autoWake renames the question file
   before it rebuilds index.md. 100ms is deliberate and must not be lowered, or
   the store's atomic renames fail with EPERM on Windows; the cap is a deadline. */
async function pollUntil(check, capMs = 15000) {
  const deadline = Date.now() + capMs;
  for (;;) {
    if (await check()) return true;
    if (Date.now() >= deadline) return false;
    await sleep(100);
  }
}

/* A test board (lib/board-call.mjs startBoard), the env that points a spawned
   server at it, and `verb(name, input, body)` writing it as another PC would. */
async function onBoard(t) {
  /* a quiet port: a case that closes the board finds its port still refusing */
  const b = await startBoard({ port: await quietPort() });
  t.after(() => b.close());
  const verb = (name, input, body = {}) => boardRequest('POST', '/api/v1/verbs/' + name,
    { input, ...body, opts: { strict: false, inherit: false } }, { url: b.url, token: b.token });
  return { b, verb, env: { ASKERDO_BOARD_URL: b.url, ASKERDO_BOARD_TOKEN: b.token } };
}

/* a question as a session registers it on the board */
const asked = (over = {}) => ({
  name: 'store shape', gist: 'One file or a server?', projectDir: 'C:/repos/my-app', session: 'sess-a',
  blocking: true, ask: 'One file (a, my pick) or a server (b)?', pick: 'a',
  options: [
    { type: 'a', option: 'single file', getsYou: 'simple', costsYou: 'contention' },
    { type: 'b', option: 'a server', getsYou: 'one writer', costsYou: 'a box to run' },
  ],
  ...over,
});

/* until the server's local board holds the board's working set, so a row after
   this is a live one (it raises its alert) */
const boardLoaded = (sb) => pollUntil(async () => {
  try { return (await (await fetch(sb.base + '/local/state')).json()).result.loaded === true; } catch { return false; }
});

/* a server on `board` (onBoard's), up and its cache loaded */
async function startOn(t, sb, board, env = {}, nodeArgs = []) {
  const srv = start(t, sb, { ...board.env, ...env }, nodeArgs);
  await srv.line;
  assert.ok(await boardLoaded(sb), 'the local board loaded');
  return srv;
}

/* A listener that is emphatically not a board. */
function stranger(t, port) {
  const srv = createServer((req, res) => { res.writeHead(200); res.end('someone else\n'); });
  t.after(() => { try { srv.close(); } catch {} });
  return new Promise((resolve) => srv.listen(port, '127.0.0.1', () => resolve(srv)));
}

/* An injected hub whose boardSnapshot NEVER resolves, through a module
   resolution hook: the ping is the liveness signal the tray reaps against and
   the handshake probes, so a store must never get a vote on it. */
function shimLib(name, replacement) {
  const dir = tempDir('nd-shim-');
  const real = pathToFileURL(join(pluginRoot, 'lib', name)).href;
  const shim = join(dir, 'shim-' + name);
  /* the star carries every export the shim does not replace, and REAL is what
     a replacement wraps when it needs the original rather than a stand-in */
  writeFileSync(shim, 'export * from ' + JSON.stringify(real) + ';\n'
    + 'import * as REAL from ' + JSON.stringify(real) + ';\n' + replacement);
  const hooks = join(dir, 'hooks.mjs');
  writeFileSync(hooks, 'const SHIM = ' + JSON.stringify(pathToFileURL(shim).href) + ';\n'
    + 'const SPEC = ' + JSON.stringify('../lib/' + name) + ';\n'
    + 'export async function resolve(spec, context, next) {\n'
    + '  const parent = String((context && context.parentURL) || "");\n'
    + "  if (spec === SPEC && parent.endsWith('/hooks/board-server.mjs')) {\n"
    + '    return next(SHIM, context);\n'
    + '  }\n'
    + '  return next(spec, context);\n'
    + '}\n');
  const entry = join(dir, 'register.mjs');
  writeFileSync(entry, "import { register } from 'node:module';\n"
    + 'register(' + JSON.stringify(pathToFileURL(hooks).href) + ');\n');
  return ['--import', pathToFileURL(entry).href];
}

/* THE NOTIFICATION CHANNEL forced for a spawned server: the test route
   is the only one that asks the notifier whether it exists, so a case about it
   would pass on a Windows desktop and 503 on the runner. ON is win32. */
const channelOn = () => shimLib('notify.mjs',
  'export function createNotifier(deps) {\n'
  + "  return REAL.createNotifier({ ...deps, platform: 'win32' });\n"
  + '}\n');

/* ---- the launcher's scheduled task, through the injected runner ---- */

/* NO CASE IN THIS SUITE REGISTERS, RUNS OR DELETES A REAL SCHEDULED TASK: the
   ensure takes its schtasks runner and its SID reader through the options bag,
   so every case hands in fakes and `whoami` is never spawned. */
const FAKE_SID = 'S-1-5-21-4242-4242-4242-1001';

function taskRunner({ current = null, create = null, ran = null, onRun = null, drop = null, legacy = !!drop } = {}) {
  const calls = [];
  const xmlFiles = [];
  const docs = [];
  const run = (args) => {
    calls.push(args);
    /* the old task name's cleanup: the default is what schtasks says on a machine
       that never had a task under the old name, which is every sandbox and every
       machine whose first ensure already removed it */
    if (args[0] === '/delete') {
      return drop || { code: 1, stdout: '', stderr: 'ERROR: The system cannot find the file specified.' };
    }
    if (args[0] === '/query' && args[2] === LEGACY_TASK_NAME) {
      return legacy ? { code: 0, stdout: LEGACY_TASK_NAME, stderr: '' } : { code: 1, stdout: '', stderr: 'ERROR: The system cannot find the file specified.' };
    }
    if (args[0] === '/query') {
      if (!current) {
        return { code: 1, stdout: '', stderr: 'ERROR: The system cannot find the file specified.' };
      }
      return { code: 0, stderr: '', stdout: taskXml({ sid: FAKE_SID, command: current.command, args: current.args }) };
    }
    if (args[0] === '/create') {
      const file = args[4];
      xmlFiles.push(file);
      /* read while it still exists: the ensure deletes it in a finally, and
         the document is what the register is actually made of */
      const text = readFileSync(file).toString('utf16le');
      const bom = text.charCodeAt(0) === 0xfeff;
      docs.push({ file, bom, text: bom ? text.slice(1) : text });
      return create || { code: 0, stdout: 'SUCCESS: the task has been created.', stderr: '' };
    }
    if (args[0] === '/run') {
      if (onRun) onRun();
      return ran || { code: 0, stdout: 'SUCCESS: Attempted to run the scheduled task.', stderr: '' };
    }
    throw new Error('the ensure ran an unexpected schtasks verb: ' + args.join(' '));
  };
  return { run, calls, xmlFiles, docs, sid: () => FAKE_SID, verbs: () => calls.map((c) => c[0]) };
}

/* A throwaway COPY of the plugin tree at the SAME relative layout: pluginVersion
   resolves the manifest from lib/node-helpers.mjs's own module location, so a
   copied lib/ is what gives the copied server a copied manifest to read. */
function copyTree(ver) {
  const dir = tempDir('nd-tree-');
  /* server/: lib/board-call.mjs and lib/local-board.mjs import it */
  for (const name of ['lib', 'hooks', 'server']) {
    cpSync(join(pluginRoot, name), join(dir, name), { recursive: true });
  }
  /* the T3 files the server loads as it starts */
  for (const name of ['ended-view.mjs', 'answer-comments.mjs', 'typed-answers.mjs', 'system-words.mjs']) {
    cpSync(join(pluginRoot, 'integration', 't3', name), join(dir, 'integration', 't3', name));
  }
  writeManifest(dir, ver);
  return dir;
}

/* The real manifest's shape with a plainly synthetic version in it, so neither
   number a case asserts on can be confused with a build that ever shipped. */
function writeManifest(dir, ver) {
  const real = JSON.parse(readFileSync(join(pluginRoot, '.claude-plugin', 'plugin.json'), 'utf8'));
  mkdirSync(join(dir, '.claude-plugin'), { recursive: true });
  writeFileSync(join(dir, '.claude-plugin', 'plugin.json'),
    JSON.stringify({ ...real, version: ver }, null, 2) + '\n');
}

test('a wrong secret is a flat 404 on every route, and the server stays up; every response carries the sniffing and referrer guards; the Host check accepts exactly three names; the secret ping answers 204 with its version; only /stop ends it', async (t) => {
  const sb = await mint();
  const srv = start(t, sb);
  await srv.line;
  const html = await fetch(sb.base + '/');
  /* the whole credential is the URL path, so Referer is the one channel that
     could hand it to a third party */
  assert.equal(html.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(html.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await fetch(sb.base + '/assets/house.css')).headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await fetch(sb.base + '/nope')).headers.get('x-content-type-options'), 'nosniff');
  const ping = await raw(sb.port, '/' + sb.secret + '/ping', { method: 'POST' });
  assert.equal(ping.headers['x-content-type-options'], 'nosniff');
  /* the whitelist, not Object.prototype, decides what is an asset name */
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
    assert.equal((await fetch(sb.base + '/assets/' + name)).status, 404, name);
  }
  const path = '/' + sb.secret + '/';
  const ok = async (host) => assert.equal((await raw(sb.port, path, { host })).status, 200, host);
  const no = async (host) => assert.equal((await raw(sb.port, path, { host })).status, 404, host);
  await ok('askerdo.localhost:' + sb.port);
  await ok('localhost:' + sb.port);
  await ok('127.0.0.1:' + sb.port);
  await ok('ASKERDO.LOCALHOST:' + sb.port);
  /* the deliberate divergence from the edit server: this one never binds v6 */
  await no('[::1]:' + sb.port);
  await no('attacker.example');
  /* a fourth name, and any accepted name on any other port */
  await no('askerdo.localhost.example:' + sb.port);
  await no('askerdo.localhost:' + (sb.port + 1));
  await no('askerdo.localhost');
  const wrong = 'http://127.0.0.1:' + sb.port + '/deadbeefdeadbeefdeadbeefdeadbeef';
  for (const [route, method] of [['/', 'GET'], ['/q/Q1', 'GET'], ['/assets/house.css', 'GET'],
    ['/ping', 'POST'], ['/stop', 'POST']]) {
    const res = await fetch(wrong + route, { method });
    assert.equal(res.status, 404, route);
    assert.match(res.headers.get('content-type'), /text\/plain/);
    assert.equal(await res.text(), 'not found\n');
  }
  /* near-misses of the REAL secret: a prefix compare or a truncated compare
     would pass all of these, and a wholly different secret cannot show it */
  for (const near of [sb.secret + 'x', sb.secret.slice(0, 8),
    sb.secret.slice(0, 31) + (sb.secret[31] === 'a' ? 'b' : 'a')]) {
    const r = await raw(sb.port, '/' + near + '/', { host: '127.0.0.1:' + sb.port });
    assert.equal(r.status, 404, near);
  }
  assert.equal((await fetch(sb.base + '/')).status, 200, 'the server survived every refusal');
  assert.equal(srv.proc.exitCode, null);
  const res = await raw(sb.port, '/' + sb.secret + '/ping', { method: 'POST' });
  assert.equal(res.status, 204);
  assert.equal(res.headers['x-askerdo-board'], version);
  assert.equal(res.headers['cache-control'], 'no-store');
  /* additive beside the version header and never instead of it: the whole
     adopt/replace/stranger handshake still keys on the 204 plus a string
     x-askerdo-board. This one lets the tray tell its own server from a stranger. */
  assert.match(res.headers['x-askerdo-instance'], /^[0-9a-f]{16}$/);
  /* and the third additive header, the live dot the tray wears: an empty
     store is quiet, and this sandbox has the whole notification channel
     switched off, which is exactly the independence the header promises */
  assert.equal(res.headers['x-askerdo-dot'], 'quiet');

  /* the right secret on the wrong method is still a flat 404: a GET-able /stop
     would be reachable from any page the secret leaks into, since an <img src> is
     a GET, which is why the route table pins the method as well as the path */
  for (const [m, p] of [['GET', '/ping'], ['GET', '/stop'], ['POST', '/'],
    ['POST', '/q/Q1'], ['POST', '/assets/house.css'], ['DELETE', '/']]) {
    const r = await raw(sb.port, '/' + sb.secret + p, { method: m });
    assert.equal(r.status, 404, m + ' ' + p);
  }
  assert.equal(srv.proc.exitCode, null, 'no wrong-method request acted');
  const stopped = await fetch(sb.base + '/stop', { method: 'POST' });
  assert.equal(stopped.status, 200);
  assert.deepEqual(await stopped.json(), { ok: true, stopped: true });
  assert.equal(await srv.closed, 0);
});

test('the root and record links open the board pages through a login link, and with no board set say so; Add a PC mints a code that joins', async (t) => {
  const no = { redirect: 'manual' };
  const sb = await mint();
  await start(t, sb).line;
  for (const route of ['/', '/q/Q4']) {
    const none = await fetch(sb.base + route, no);
    assert.equal(none.status, 200, route + ': no board set, and the link says so');
    assert.match(none.headers.get('content-type'), /text\/plain/);
    assert.equal(none.headers.get('access-control-allow-origin'), null);
  }
  assert.equal((await fetch(sb.base + '/api/join-code', { method: 'POST' })).status, 409, 'no board, no join code');
  const { b, env } = await onBoard(t);
  const sb2 = await mint();
  await start(t, sb2, env).line;
  assert.equal((await fetch(sb2.base + '/add-pc')).status, 200);
  const minted = await (await fetch(sb2.base + '/api/join-code', { method: 'POST' })).json();
  assert.ok(minted.line.includes(minted.code) && minted.until, JSON.stringify(minted));
  /* a board reached on loopback is named by this PC's network name, which another PC can reach */
  const at = new URL(minted.board);
  assert.equal(at.hostname, hostname().toLowerCase());
  assert.equal(at.port, new URL(b.url).port);
  assert.ok(minted.line.includes(minted.board), minted.line);
  assert.equal((await boardJoin(b.url, minted.code, 'pc-two')).device, 'pc-two', 'the code the page shows joins');
  for (const [route, page] of [['/', '/'], ['/r/Q4', '/r/Q4'], ['/needs-you?project=proj', '/needs-you?project=proj'], ['/override/3', '/override/3']]) {
    const login = await fetch(sb2.base + route, no);
    assert.match(String(login.headers.get('location')), /\/login\//, route);
    const landed = await fetch(login.headers.get('location'), no);
    assert.equal(landed.headers.get('location'), page, route);
    assert.match(String(landed.headers.get('set-cookie')), /askerdo_web=/, route);
  }
});

test('a stale-version instance is replaced through the secret stop route', { timeout: HANG_MS }, async (t) => {
  const sb = await mint();
  const old = startReal(t, sb, { ASKERDO_BOARD_VERSION: '0.0.1' });
  await old.line;
  const before = await raw(sb.port, '/' + sb.secret + '/ping', { method: 'POST' });
  assert.equal(before.headers['x-askerdo-board'], '0.0.1');

  /* THE REPLACE PATH GOES THROUGH THE TASK like every other start. The
     fake runner answers a CURRENT action, so only /query and /run are issued,
     and the fake /run spawns what the scheduler would have spawned. */
  let fresh = null;
  const task = taskRunner({ current: wantedAction(sb.root, registeringNode()), onRun: () => { fresh = startReal(t, sb); } });
  const r = await ensureBoardServer(sb.root, { platform: 'win32', run: task.run, sid: task.sid, home: () => sb.home });
  t.after(async () => { try { await fetch(sb.base + '/stop', { method: 'POST' }); } catch {} });
  assert.equal(r.status, 'replaced');
  assert.equal(await old.closed, 0, 'the stale instance stopped itself');
  assert.deepEqual(task.verbs(), ['/query', '/run'], 'a current action is never re-registered');
  /* AND THE STOP CAME FIRST: a replacement started while the stale instance still
     held the port would have ADOPTED it and said so, so a server that BOUND the
     port proves the secret /stop landed before the task was run. */
  await fresh.line;
  assert.ok(!fresh.stdout().includes('adopted'),
    'the identity port was free when the task ran: ' + JSON.stringify(fresh.stdout()));
  const after = await raw(sb.port, '/' + sb.secret + '/ping', { method: 'POST' });
  assert.equal(after.status, 204);
  assert.equal(after.headers['x-askerdo-board'], version);
  assert.equal((await fetch(sb.base + '/')).status, 200);
});

/* Seen live: a merge left a file that did not parse, the restart stopped the old server,
   and the PC had no local server until someone started one by hand. */
test('code that does not load leaves the old server serving and says why; the repaired code restarts it',
  { timeout: HANG_MS }, async (t) => {
    const sb = await mint();
    const tree = copyTree(version);
    const hoursAgo = new Date(Date.now() - 3 * 3600e3);
    for (const d of ['hooks', 'lib', 'server']) {
      for (const n of readdirSync(join(tree, d), { recursive: true })) {
        const f = join(tree, d, String(n));
        if (/\.(c?m?js|json)$/.test(f)) utimesSync(f, hoursAgo, statSync(f).mtime);
      }
    }
    /* the scratch seam: a restart starts the copy's server detached, never through the task */
    const srv = startReal(t, sb, { ASKERDO_RESTART_DETACHED: '1' }, [], join(tree, 'hooks', 'board-server.mjs'));
    await srv.line;
    const ping = () => raw(sb.port, '/' + sb.secret + '/ping', { method: 'POST' }).then((r) => r.headers, () => ({}));
    const until = async (ok, ms) => {
      for (const end = Date.now() + ms; Date.now() < end;) {
        const h = await ping();
        if (ok(h)) return h;
        await new Promise((r) => setTimeout(r, 100));
      }
      return ping();
    };
    const first = await ping();

    const file = join(tree, 'lib', 'local-board.mjs');
    const good = readFileSync(file, 'utf8');
    writeFileSync(file, good + '\nexport const = ;\n');
    const held = await until((h) => h['x-askerdo-code'] === 'held', 20000);
    assert.equal(held['x-askerdo-code'], 'held', 'the server holds on its old code');
    assert.match(held['x-askerdo-held'], /local-board\.mjs/, 'the ping names the file');
    assert.equal(held['x-askerdo-instance'], first['x-askerdo-instance'], 'the old server kept running');
    /* this call is refused for its made-up caller, never for the code: held calls stay here */
    const call = await fetch(sb.base + '/local/cli', { method: 'POST', body: JSON.stringify({ argv: ['help'], cwd: pluginRoot, env: {}, version }) });
    assert.doesNotMatch(await call.text(), /since replaced/, 'a held server serves the calls the broken code could not');
    assert.match(readFileSync(join(sb.root, 'log'), 'utf8'), /does not load: lib\/local-board\.mjs:\d+: SyntaxError/);

    writeFileSync(file, good);
    const fresh = await until((h) => h['x-askerdo-instance'] && h['x-askerdo-instance'] !== first['x-askerdo-instance'], 30000);
    assert.notEqual(fresh['x-askerdo-instance'], first['x-askerdo-instance'], 'the repaired code restarted it');
    assert.equal(fresh['x-askerdo-code'], 'current');
    assert.equal(await srv.closed, 0, 'the old server stopped itself');

    // Our ping can win the race with the detached helper's own readiness probe.
    // Stopping the replacement then leaves the helper retrying a deleted fixture.
    const acknowledged = () => /restart for changed code(?:, try \d+)?: (?:restarted|started|running)\b/
      .test(readFileSync(join(sb.root, 'log'), 'utf8'));
    for (const end = Date.now() + 12000; !acknowledged() && Date.now() < end;)
      await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(acknowledged(), 'the detached helper observed the replacement before teardown');

    /* a restart that left no server is tried again by its helper, each try logged */
    const outs = [{ status: 'failed', detail: 'the replacement server did not answer' }, { status: 'failed' }, { status: 'started' }];
    const asked = [];
    const lines = [];
    const back = await restartForCode(sb.root, {
      ensure: async (_r, o) => { asked.push(o.restart === true); return outs.shift(); },
      waits: [1, 1, 1], sleep: async () => {}, ping: async () => ({ listening: false }), log: (s) => lines.push(s), platform: 'test',
    });
    assert.equal(back.status, 'started');
    assert.deepEqual(asked, [true, false, false], 'the tries after the restart start a server');
    assert.equal(lines.length, 3);

    /* a merge under way is waited out: MERGE_HEAD in a worktree's git dir, or conflict markers */
    const repo = tempDir('nd-tree-');
    mkdirSync(join(repo, 'gitdir'), { recursive: true });
    mkdirSync(join(repo, 'wt', 'lib'), { recursive: true });
    writeFileSync(join(repo, 'wt', '.git'), 'gitdir: ../gitdir\n');
    writeFileSync(join(repo, 'wt', 'lib', 'a.mjs'), 'export const a = 1;\n');
    assert.equal(mergeUnderway(join(repo, 'wt'), [join(repo, 'wt', 'lib', 'a.mjs')]), '');
    writeFileSync(join(repo, 'gitdir', 'MERGE_HEAD'), 'x\n');
    assert.match(mergeUnderway(join(repo, 'wt')), /merge/);
    rmSync(join(repo, 'gitdir', 'MERGE_HEAD'));
    writeFileSync(join(repo, 'wt', 'lib', 'a.mjs'), '<<<<<<< HEAD\nexport const a = 1;\n=======\n>>>>>>> lane\n');
    assert.match(mergeUnderway(join(repo, 'wt'), [join(repo, 'wt', 'lib', 'a.mjs')]), /lib\/a\.mjs/);
  });

test('ensureBoardServer starts, adopts, and refuses', async (t) => {
  const cold = await mint();
  /* `starts` is the TASK: the argv is what this half asserts, and the fake /run
     stands in for the task instance, so `adopts` below is still a real second call
     against a real running server. */
  const task = taskRunner({ onRun: () => start(t, cold) });
  const started = await ensureBoardServer(cold.root, { platform: 'win32', run: task.run, sid: task.sid, home: () => cold.home });
  t.after(async () => { try { await fetch(cold.base + '/stop', { method: 'POST' }); } catch {} });
  assert.equal(started.status, 'started');
  assert.equal(started.port, cold.port);
  assert.equal(started.url, 'http://askerdo.localhost:' + cold.port + '/' + cold.secret + '/');
  assert.equal(started.altUrl, 'http://127.0.0.1:' + cold.port + '/' + cold.secret + '/');
  assert.equal((await fetch(cold.base + '/')).status, 200);
  assert.deepEqual(task.verbs(), ['/query', '/query', '/create', '/run']);

  const again = await ensureBoardServer(cold.root, { platform: 'win32', run: task.run, sid: task.sid, home: () => cold.home });
  assert.equal(again.status, 'running');
  assert.equal(again.url, started.url);
  assert.deepEqual(task.verbs(), ['/query', '/query', '/create', '/run'],
    'a board that already answers is not a task worth touching');

  const held = await mint();
  await stranger(t, held.port);
  const other = taskRunner();
  const foreign = await ensureBoardServer(held.root, { platform: 'win32', waitMs: 500, run: other.run, sid: other.sid, home: () => held.home });
  assert.equal(foreign.status, 'foreign');
  assert.equal(foreign.port, held.port);
  assert.deepEqual(other.verbs(), [],
    'a stranger on the identity port is refused before anything is registered or run');
});

/* ---- the decision sequence, the document, and the refusals -------- */

test('a cold ensure registers the task, runs it, and waits for the ping', { timeout: HANG_MS }, async (t) => {
  const sb = await mint();
  const task = taskRunner({ onRun: () => start(t, sb) });
  const r = await ensureBoardServer(sb.root, { platform: 'win32', run: task.run, sid: task.sid, home: () => sb.home });
  t.after(async () => { try { await fetch(sb.base + '/stop', { method: 'POST' }); } catch {} });
  assert.equal(r.status, 'started');

  /* THE ARGV, in order and whole */
  assert.deepEqual(task.verbs(), ['/query', '/query', '/create', '/run']);
  assert.deepEqual(task.calls[0], ['/query', '/tn', TASK_NAME, '/xml']);
  /* the old task is looked for immediately before the register; a PC
     that never had it deletes nothing and logs nothing about it */
  assert.deepEqual(task.calls[1], ['/query', '/tn', LEGACY_TASK_NAME]);
  assert.ok(!existsSync(join(sb.root, 'log')) || !readFileSync(join(sb.root, 'log'), 'utf8').includes(LEGACY_TASK_NAME));
  assert.deepEqual(task.calls[2].slice(0, 4), ['/create', '/tn', TASK_NAME, '/xml']);
  assert.equal(task.calls[2][5], '/f', 'the create overwrites a task of the same name');
  assert.deepEqual(task.calls[3], ['/run', '/tn', TASK_NAME]);
  assert.equal(TASK_NAME, 'AskerDo board', 'the brand goes to schtasks as one argument');

  /* THE DOCUMENT the create was made of: UTF-16 with a BOM, the wanted action,
     and the SID it was handed */
  assert.equal(task.docs.length, 1);
  assert.equal(task.docs[0].bom, true, 'schtasks reads the file as Unicode');
  assert.deepEqual(parseAction(task.docs[0].text), wantedAction(sb.root, registeringNode()));
  assert.ok(task.docs[0].text.includes('<UserId>' + FAKE_SID + '</UserId>'));

  /* AND IT IS GONE: the file carried an identity, so it does not outlive the
     register even by a tick */
  assert.equal(existsSync(task.xmlFiles[0]), false, 'the temp XML is deleted in a finally');
  assert.equal((await fetch(sb.base + '/')).status, 200);
});

test('a stale action is re-registered at the new checkout', { timeout: HANG_MS }, async (t) => {
  const sb = await mint();
  const older = {
    command: 'C:\\cache\\askerdo-0.0.1\\assets\\askerdo-tray.exe',
    args: ['--serve', '--root', sb.root],
  };
  const task = taskRunner({ current: older, onRun: () => start(t, sb) });
  const r = await ensureBoardServer(sb.root, { platform: 'win32', run: task.run, sid: task.sid, home: () => sb.home });
  t.after(async () => { try { await fetch(sb.base + '/stop', { method: 'POST' }); } catch {} });
  assert.equal(r.status, 'started');
  assert.deepEqual(task.verbs(), ['/query', '/query', '/create', '/run']);
  assert.deepEqual(parseAction(task.docs[0].text), wantedAction(sb.root, registeringNode()),
    'the new action names this checkout, not the one the task carried');
});

test('a redirected home never queries, writes or runs the task, and starts detached', { timeout: HANG_MS }, async () => {
  const home = tempDir('nd-board-');
  const root = join(home, '.claude', 'askerdo');
  for (const account of [() => tempDir('nd-board-'), () => null]) {
    const task = taskRunner();
    let detached = 0;
    const r = await ensureBoardServer(root, {
      run: task.run, sid: task.sid, platform: 'win32', home: () => home, account, waitMs: 50,
      start: () => { detached += 1; return { ok: true }; },
    });
    assert.equal(r.status, 'failed', 'nothing answers the stub start');
    assert.equal(detached, 1);
    assert.deepEqual(task.verbs(), [], 'the task was never named');
  }
});

test('on a Mac the login item is written once, repaired when its Node moved, and a refused one still leaves a server', { timeout: HANG_MS }, async (t) => {
  const sb = await mint();
  const file = agentFile(sb.home);
  const calls = [];
  let held = null;
  let refuse = false;
  let old = null;
  const runs = (pid) => { try { return Boolean(pid && process.kill(pid, 0)); } catch { return false; } };
  const launchctl = ([verb, target, path]) => {
    calls.push(verb);
    const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
    const no = { code: 5, stdout: '', stderr: 'Bootstrap failed: 5: Input/output error' };
    if (target !== 'gui/501' && target !== 'gui/501/com.toxmox.askerdo.board') throw new Error('unexpected target ' + target);
    if (verb === 'print') return target === 'gui/501' ? ok() : held === null ? no : ok(held);
    if (verb === 'bootout') { held = null; return ok(); }
    if (verb === 'bootstrap') { if (refuse) return no; held = parseAgent(readFileSync(path, 'utf8')).join('\n'); start(t, sb); return ok(); }
    /* launchd answers ok and starts nothing while the job's process lives */
    if (verb === 'kickstart') { if (!runs(old)) start(t, sb); return ok(); }
    throw new Error('unexpected verb ' + verb);
  };
  let detached = 0;
  const ensure = (over = {}) => ensureBoardServer(sb.root, { platform: 'darwin', launchctl, uid: () => 501, home: () => sb.home,
    start: () => { detached += 1; return { ok: true }; }, ...over });
  const stop = async () => { await fetch(sb.base + '/stop', { method: 'POST' }); await pollUntil(async () => !(await fetch(sb.base + '/').then(() => true, () => false))); calls.length = 0; };
  t.after(async () => { try { await fetch(sb.base + '/stop', { method: 'POST' }); } catch {} });

  assert.equal((await ensure()).status, 'started');
  assert.deepEqual(calls, ['print', 'print', 'bootstrap']);
  const args = parseAgent(readFileSync(file, 'utf8'));
  assert.deepEqual(args.slice(1), [join(pluginRoot, 'hooks', 'board-server.mjs'), '--root', sb.root]);

  await stop();
  assert.equal((await ensure()).status, 'started');
  assert.deepEqual(calls, ['print', 'print', 'kickstart'], 'a login item that is right is only run');

  await stop();
  writeFileSync(file, readFileSync(file, 'utf8').replace(xmlEscape(args[0]), '/gone/node'));
  assert.equal((await ensure()).status, 'started');
  assert.ok(calls.includes('bootout') && calls.includes('bootstrap'), 'launchd reads the repaired one');
  assert.deepEqual(parseAgent(readFileSync(file, 'utf8')), args);

  await stop();
  const local = join(sb.root, 'board', 'local.json');
  await start(t, sb).line;
  await pollUntil(async () => existsSync(local));
  old = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1000)']).pid;
  writeFileSync(local, JSON.stringify({ pid: old }));
  assert.equal((await ensure({ restart: true, loads: async () => ({ ok: true }) })).status, 'restarted', 'the next server starts once the old process is gone');
  assert.equal(detached, 0);

  await stop();
  held = null;
  refuse = true;
  await ensure({ waitMs: 50 });
  assert.equal(detached, 1);
  assert.match(readFileSync(join(sb.root, 'log'), 'utf8'), /Input\/output error.*started without it/);
});

/* ---- the SID's command, and prove before stop --------------------- */

/* AND THE WRITE ITSELF IS AHEAD OF THE STOP: `schtasks /create` rewrites the register
   alone, so the create is free to fail with that board still up. Registered after the
   stop, a denied create would leave the machine with no board. */
test('a create that fails on the replace path leaves the stale board serving',
  { timeout: HANG_MS }, async (t) => {
    const sb = await mint();
    const old = start(t, sb, { ASKERDO_BOARD_VERSION: '0.0.1' });
    await old.line;
    const task = taskRunner({ create: { code: 1, stdout: '', stderr: 'ERROR: Access is denied.' } });
    const r = await ensureBoardServer(sb.root, {
      platform: 'win32', run: task.run, sid: task.sid, waitMs: 300, home: () => sb.home,
    });
    assert.equal(r.status, 'failed');
    assert.match(r.detail, /could not be registered/);
    assert.match(r.detail, /schtasks \/create exited 1/);
    assert.match(r.detail, /Access is denied/, 'the scheduler\'s own first line');

    /* THE ARGV: the create was issued, and it was issued before anything was
       stopped, because the run was never reached at all */
    assert.deepEqual(task.verbs(), ['/query', '/query', '/create'], 'the run is never reached');
    assert.equal(existsSync(task.xmlFiles[0]), false, 'and the temp XML still does not survive');

    /* AND THE STOP NEVER LANDED: the stale instance is alive, still holds the
       port, and still answers with the build it booted with */
    assert.equal(old.proc.exitCode, null, 'a board was stopped for a register that failed');
    const ping = await raw(sb.port, '/' + sb.secret + '/ping', { method: 'POST' });
    assert.equal(ping.status, 204);
    assert.equal(ping.headers['x-askerdo-board'], '0.0.1');
    assert.equal((await fetch(sb.base + '/')).status, 200);
  });

/* The tray's readings end to end off the board's cache: the dot on the ping
   header the tray reads, the counts and both lists on the stream. */
test('the tray dot, counts and both lists follow the board', async (t) => {
  const { verb, env } = await onBoard(t);
  const sb = await mint();
  await start(t, sb, { ...env, ASKERDO_WATCH_MS: '100', ASKERDO_BEAT_MS: '4000' }).line;
  const dot = async (want) => {
    let last = null;
    await pollUntil(async () => {
      last = (await raw(sb.port, '/' + sb.secret + '/ping', { method: 'POST' })).headers['x-askerdo-dot'];
      return last === want;
    });
    return last;
  };
  assert.ok(await boardLoaded(sb));
  assert.equal(await dot('quiet'), 'quiet', 'nothing open: no dot at all');
  const es = stream(t, sb);
  assert.ok(await es.waitFor(() => es.of('hello')[0]));

  const q1 = await verb('register', asked({ name: 'the blocker' }), { session: 'sess-a' });
  assert.equal(await dot('blocking'), 'blocking');
  const one = await es.waitFor(() => es.of('change').find((e) => e.tray.blocking === 1));
  assert.deepEqual(one.tray.questions.map((q) => q.id), [q1.id]);
  assert.deepEqual(Object.keys(one.tray.questions[0]).sort(), ['id', 'key', 'name']);
  assert.deepEqual(one.tray.waitingQuestions, [], 'nothing waiting is an empty second list');

  const q2 = await verb('register', asked({ name: 'a waiting one', blocking: false }), { session: 'sess-a' });
  const two = await es.waitFor(() => es.of('change').find((e) => e.tray.waiting === 1));
  assert.deepEqual(two.tray.waitingQuestions.map((q) => q.id), [q2.id]);
  assert.deepEqual(two.tray.questions.map((q) => q.id), [q1.id], 'and the first list did not move');

  /* answered leaves the corner: only OPEN questions count */
  await verb('answer', { id: q1.id, pick: 'a' }, { user: true });
  assert.equal(await dot('waiting'), 'waiting');

  /* only snoozed questions left keeps the dot quiet; the hover counts them all and names two */
  const more = [q2];
  for (const name of ['second nap', 'third nap']) more.push(await verb('register', asked({ name, blocking: false }), { session: 'sess-a' }));
  for (const q of more) await verb('snooze', { id: q.id, until: '2099-01-02' }, { session: 'sess-a' });
  assert.equal(await dot('quiet'), 'quiet');
  const asleep = await es.waitFor(() => es.of('change').find((e) => e.tray.asleep === 3));
  assert.equal(asleep.tray.dot, 'quiet');
  assert.deepEqual(asleep.tray.asleepQuestions.map((q) => q.id), more.slice(0, 2).map((q) => q.id));
  assert.ok(asleep.tray.asleepQuestions.every((q) => q.name && q.wake), 'each named line carries its wake words');
});

/* ---- the answer-bar api ----------------------------------------- */

const post = (url, body) => fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

/* fetch cannot report a response that arrives while the server is hanging up
   on an oversized upload; a raw request can. */
function rawPost(port, path, body) {
  return new Promise((resolve) => {
    const req = httpRequest({
      host: '127.0.0.1', port, path, method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, body: text }));
    });
    req.on('error', () => resolve({ status: 0, body: '' }));
    req.end(body);
  });
}

/* ---- the file viewer (docs/file-refs-spec.md section 3) ---------------- */

/* TWO records whose refs cover the shapes the f/ routes must tell apart, over
   five REAL files: the sibling makes authority a reachability question, and the
   second record makes it a per-record one. Real temp paths on either platform. */
async function seedRefs(t, verb) {
  const docs = tempDir('nd-refs-', t);
  const named = join(docs, 'spec.md');
  const sibling = join(docs, 'sibling.md');
  const binary = join(docs, 'blob.dat');
  const big = join(docs, 'big.txt');
  const other = join(docs, 'other.md');
  /* CRLF and multi-byte text on purpose, written as escapes so this file stays
     ASCII: the raw route promises EXACT bytes and a byte COUNT, and both are
     what a decode-and-re-encode or a character count would quietly change */
  writeFileSync(named, '# spec\n\ntwo lines and a trailing newline\r\n'
    + 'caf\u00e9 \u65e5\u672c\u8a9e \ud83d\ude00\n');
  writeFileSync(sibling, 'the sibling nothing refs\n');
  writeFileSync(binary, Buffer.from([0x41, 0x00, 0x42]));
  writeFileSync(big, 'x'.repeat(1048577));
  writeFileSync(other, 'the file the second record names\n');
  /* index 0 is the file, 1 a work id, 2 the binary, 3 the oversize one, and 4
     a plainly synthetic path on a drive letter no machine has */
  const rec = await verb('createRecord', {
    kind: 'task', name: 'refs demo', description: 'A record with refs.', wake: '2099-01-01',
    refs: [named, 'WS-9', binary, big, 'X:/no-such-root/missing.md'],
  });
  /* a NON-TASK kind, so the routes are exercised on more than one prefix, and
     the three shapes that are not openable: a UNC path, a slash-rooted one, and
     a relative one naming a file that really does exist under the server's cwd */
  const ws = await verb('createRecord', {
    kind: 'workstream', name: 'refs demo scope', description: 'A second record, naming a file of its own.',
    refs: [other, '\\\\synthetic-host\\share\\notes.md', '//synthetic-host/share/notes.md',
      'assets/house.css'],
  });
  return { docs, named, sibling, binary, big, other, rec, ws };
}

test('the raw route serves exact bytes and refuses everything that is not a served file', async (t) => {
  const board = await onBoard(t);
  const sb = await mint();
  const { named, rec } = await seedRefs(t, board.verb);
  const srv = await startOn(t, sb, board);
  const at = (n, tail = '/raw') => sb.base + '/f/' + rec.id + '/' + n + tail;

  const ok = await fetch(at(0));
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-type'), /^text\/plain; charset=utf-8$/);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(ok.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(ok.headers.get('access-control-allow-origin'), null);
  const bytes = readFileSync(named);
  assert.deepEqual(Buffer.from(await ok.arrayBuffer()), bytes, 'byte for byte');
  /* CRLF survived the round trip, and so did every multi-byte character: this
     route ships a file, it does not normalize one */
  assert.ok(bytes.includes('\r\n'), 'the fixture really carries a CRLF');
  assert.ok(bytes.length > bytes.toString('utf8').length, 'and really is multi-byte');
  /* the length header is the BYTE count, which is the number the viewer's
     rich-render cap measures against; a character count would under-report this
     very file */
  assert.equal(Number(ok.headers.get('content-length')), bytes.length);

  /* a ref that is not a path is not a file: a work id holds its position in
     the list and resolves to nothing */
  assert.equal((await fetch(at(1))).status, 404);
  /* text only, and size-capped, each with its own status so the page can say
     which one happened rather than "something went wrong" */
  assert.equal((await fetch(at(2))).status, 415);
  const capped = await fetch(at(3));
  assert.equal(capped.status, 413);
  /* a refusal keeps the posture every other answer here keeps */
  assert.match(capped.headers.get('content-type'), /^text\/plain; charset=utf-8$/);
  assert.equal(capped.headers.get('cache-control'), 'no-store');
  assert.equal(capped.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(capped.headers.get('referrer-policy'), 'no-referrer');
  /* named here, not there now */
  assert.equal((await fetch(at(4))).status, 404);
  /* past the end of the list */
  assert.equal((await fetch(at(5))).status, 404);
  /* the two closed shapes: a work token and a small non-negative integer in its
     ONE spelling, so 0 is an index and 00 is not a URL */
  for (const bad of ['-1', '1.0', '0x0', '00', '01', '00000', 'a', '']) {
    assert.equal((await fetch(at(bad))).status, 404, 'index ' + JSON.stringify(bad));
  }
  for (const bad of ['T-', 'Q', 'Q-1', 'Q1x', 'WS-9x', '..']) {
    assert.equal((await fetch(sb.base + '/f/' + bad + '/0/raw')).status, 404, bad);
  }
  /* two segments is the page and three ending in raw is the bytes; there is no
     fourth shape, so a deeper URL is not a deeper read */
  assert.equal((await fetch(at(0, ''))).status, 200);
  assert.equal((await fetch(at(0, '/raw/more'))).status, 404);
  assert.equal((await fetch(at(0, '/bytes'))).status, 404);
  assert.equal((await fetch(sb.base + '/f/' + rec.id)).status, 404);
  assert.equal((await fetch(sb.base + '/f/')).status, 404);
  /* and the route is GET, like every other read here */
  assert.equal((await raw(sb.port, '/' + sb.secret + '/f/' + rec.id + '/0/raw', { method: 'POST' })).status, 404);
});

/* The redline said out loud (spec section 6): the refs list is the ONLY path
   authority. There is no path parameter to traverse out of, so this proves both
   sides: a file beside a served one is unreachable until the record names it. */
test('the refs list is the only path authority, and a sibling file is unreachable', async (t) => {
  const board = await onBoard(t);
  const sb = await mint();
  const { named, sibling, other, rec, ws } = await seedRefs(t, board.verb);
  const srv = await startOn(t, sb, board);
  const secretText = readFileSync(sibling, 'utf8');

  /* the posture first: a stranger's secret and a wrong Host are flat 404s on
     both shapes, exactly as on every other route */
  const wrong = 'http://127.0.0.1:' + sb.port + '/deadbeefdeadbeefdeadbeefdeadbeef';
  for (const tail of ['/f/' + rec.id + '/0', '/f/' + rec.id + '/0/raw']) {
    const bad = await fetch(wrong + tail);
    assert.equal(bad.status, 404, tail);
    assert.equal(await bad.text(), 'not found\n');
    assert.equal((await raw(sb.port, '/' + sb.secret + tail, { host: 'attacker.example' })).status, 404, tail);
  }

  /* every crafted shape that tries to name a path, raw so the client never
     normalizes it away. None of them is even a route: the index segment is a
     closed integer and the id segment a closed token. */
  const crafted = [
    '/f/' + rec.id + '/0/../sibling.md/raw',
    '/f/' + rec.id + '/0%2f..%2fsibling.md/raw',
    '/f/' + rec.id + '/..%2fsibling.md/raw',
    '/f/' + rec.id + '/' + encodeURIComponent(sibling) + '/raw',
    '/f/' + encodeURIComponent(sibling) + '/0/raw',
    '/f/' + rec.id + '/0/raw?path=' + encodeURIComponent(sibling),
  ];
  for (const path of crafted) {
    const r = await raw(sb.port, path);
    assert.notEqual(r.status, 200, path);
    assert.ok(!r.body.includes(secretText.trim()), path);
  }
  /* and no index of this record reaches it either: five refs, and the sibling
     is in none of them. The COUNT is asserted too, so this loop can never pass
     by finding nothing to check. */
  const namedText = readFileSync(named, 'utf8');
  let served = 0;
  for (let i = 0; i < 8; i++) {
    const r = await fetch(sb.base + '/f/' + rec.id + '/' + i + '/raw');
    if (r.status !== 200) continue;
    served += 1;
    assert.equal(await r.text(), namedText, 'index ' + i);
  }
  assert.equal(served, 1, 'exactly one index of this record serves bytes');

  /* the authority is THIS record's list and not the store's. A second record
     names a file of its own, and each record serves its own file at its own
     URL: an index is a position in one list, never a key into every list. */
  const otherText = readFileSync(other, 'utf8');
  assert.notEqual(otherText, namedText, 'the two files differ, so serving one is not serving the other');
  const second = await fetch(sb.base + '/f/' + ws.id + '/0/raw');
  assert.equal(second.status, 200, 'the workstream serves its own ref');
  assert.equal(await second.text(), otherText);
  const first = await fetch(sb.base + '/f/' + rec.id + '/0/raw');
  assert.equal(await first.text(), namedText, 'and the task still serves its own');
  /* the workstream names ONE openable file, so the task's longer list does not
     extend it: every position past its own is a 404, not another record's ref */
  for (const i of [4, 5, 6]) {
    assert.equal((await fetch(sb.base + '/f/' + ws.id + '/' + i + '/raw')).status, 404, 'ws index ' + i);
  }

  /* the positive control, which is what makes the negative mean something: the
     check is the LIST, so the sibling serves the moment the record names it,
     and nothing else about the server changed to allow it */
  await board.verb('editRecord', { id: rec.id, addRef: [sibling] });
  let nowServed = null;
  assert.ok(await pollUntil(async () => (nowServed = await fetch(sb.base + '/f/' + rec.id + '/5/raw')).status === 200));
  assert.equal(await nowServed.text(), secretText);
});

/* ---- the snapshot cache, the fragment route, the events channel --- */

/* One HELD event stream, read frame by frame. The route never ends, so nothing
   here awaits the response: `frames` is what has arrived so far and `waitFor` is
   a deadline over it. */
function stream(t, sb, path = '/api/events', headers = {}) {
  const frames = [];
  let raw = '';
  const req = httpRequest({
    host: '127.0.0.1', port: sb.port, path: '/' + sb.secret + path, method: 'GET', headers,
  });
  const head = new Promise((resolve, reject) => {
    req.on('response', (res) => {
      res.setEncoding('utf8');
      res.on('data', (d) => {
        raw += d;
        let cut = raw.indexOf('\n\n');
        while (cut >= 0) {
          frames.push(raw.slice(0, cut));
          raw = raw.slice(cut + 2);
          cut = raw.indexOf('\n\n');
        }
      });
      resolve(res);
    });
    req.on('error', reject);
  });
  req.end();
  t.after(() => { try { req.destroy(); } catch { /* already gone */ } });
  const of = (name) => frames.filter((f) => f.startsWith('event: ' + name + '\n'))
    .map((f) => JSON.parse(f.slice(f.indexOf('\ndata: ') + '\ndata: '.length)));
  return {
    head,
    frames,
    of,
    beats: () => frames.filter((f) => f.startsWith(': ')),
    close: () => req.destroy(),
    async waitFor(check, capMs = 15000) {
      const deadline = Date.now() + capMs;
      for (;;) {
        const hit = check();
        if (hit) return hit;
        if (Date.now() >= deadline) return null;
        await sleep(50);
      }
    },
  };
}

/* ---- question evidence on the same routes ------------------------------ */

/* A QUESTION whose EVIDENCE covers the shapes the routes must tell apart, plus a
   second question with none and a sibling nothing names. Evidence entries are
   free strings, which is why the route classifies them rather than trusts them. */
async function seedEvidence(t, verb) {
  const docs = tempDir('nd-ev-', t);
  const named = join(docs, 'proof.md');
  const sibling = join(docs, 'unnamed.md');
  const binary = join(docs, 'blob.dat');
  writeFileSync(named, '# proof\n\nthe lines a cite chip quotes\n');
  writeFileSync(sibling, 'the sibling no question names\n');
  writeFileSync(binary, Buffer.from([0x41, 0x00, 0x42]));
  const q = await verb('register', asked({
    name: 'evidence demo', gist: 'Which file backs the claim?',
    evidence: [named, 'not a path at all', binary, 'X:/no-such-root/missing.md'],
  }), { session: 'sess-a' });
  const bare = await verb('register', asked({
    name: 'nothing cited', gist: 'A question with no evidence at all.',
  }), { session: 'sess-a' });
  return { docs, named, sibling, binary, q, bare };
}

/* ---- open-in (docs/file-refs-spec.md section 4) ----------------- */

/* THE SERVER SPAWNS NOTHING: it writes a FRAME to the tray stream and the exe is the
   one opener, so every case below attaches the stream the exe would hold and reads
   the frames off it. */
async function trayOn(t, sb) {
  const es = stream(t, sb, '/api/events', { 'x-askerdo-tray': await instanceOf(sb) });
  assert.ok(await es.waitFor(() => es.of('hello')[0]), 'the tray stream attached');
  return es;
}

/* THE TRAY THAT CANNOT BE STARTED, AND COUNTS WHAT IT WAS ASKED: the open's own
   demand has no `enabled` gate, so a case with nothing attached would start the
   COMMITTED EXE on a Windows desktop, and no case in this suite may. */
const trayNoOpen = () => shimLib('tray.mjs',
  "import { appendFileSync } from 'node:fs';\n"
  + 'export function createTray(deps) {\n'
  + '  const real = REAL.createTray(deps);\n'
  + '  const out = process.env.ASKERDO_SHIM_DEMANDS;\n'
  + '  return { ...real, start: () => {}, ensureRunning: () => Promise.resolve(false),\n'
  + '    ensureForOpen: () => {\n'
  + '      try { appendFileSync(out, "open\\n"); } catch {}\n'
  + '      return Promise.resolve(false);\n'
  + '    } };\n'
  + '}\n');

/* THE WIN32 BRANCH, forced for a spawned server as channelOn forces the
   notifier's platform: the exe is a Windows binary, so the frame builder answers
   a sentence anywhere else and every shape below dies on a Linux runner. */
const openOnWin = () => shimLib('open-in.mjs',
  'export function openFrame(kind, target, isDir, settings) {\n'
  + "  return REAL.openFrame(kind, target, isDir, settings, 'win32');\n"
  + '}\n');

const demandCount = (file) => {
  try { return readFileSync(file, 'utf8').split('open\n').length - 1; } catch { return 0; }
};

/* A tools file per case, so the demand count and the shim env are one call. */
function openEnv(t, extra = {}) {
  const demands = join(tempDir('nd-shim-', t), 'demands.log');
  writeFileSync(demands, '');
  return { demands, env: { ASKERDO_SHIM_DEMANDS: demands, ...extra } };
}

/* The channel OFF exactly as mint() writes it, plus whatever editor templates
   the case needs: the five booleans stay false so a suite run on a Windows
   desktop raises no alert, and the shims above mean no case starts the exe. */
function writeOpenSettings(sb, extra) {
  writeFileSync(join(sb.root, 'board', 'notify.json'), JSON.stringify({
    enabled: false, woken: false, closed: false, sound: false, tray: false, ...extra,
  }) + '\n');
}

/* A scheme template and a command template, so both halves of the editor kind
   are exercised from one settings file shape. */
const SCHEME_EDITOR = { file: 'editor://open/{path}:{line}:{col}', folder: 'editor://open/{path}/' };

test('the open route validates its body, its record, and its ref before anything runs',
  async (t) => {
    const board = await onBoard(t);
    const sb = await mint();
    const { rec, ws } = await seedRefs(t, board.verb);
    /* both templates empty, so every kind that reads one refuses in words and
       nothing in this case can reach the push */
    writeOpenSettings(sb, { editor: { file: '', folder: '' } });
    const tools = openEnv(t);
    const srv = await startOn(t, sb, board, tools.env, [...trayNoOpen(), ...openOnWin()]);
    const at = (id, n) => sb.base + '/f/' + id + '/' + n + '/open';

    /* the body first, refused before the store is read */
    const cases = [
      ['not json at all', 400, /not JSON/],
      ['[1,2,3]', 400, /must be a JSON object/],
      ['"a string"', 400, /must be a JSON object/],
      ['42', 400, /must be a JSON object/],
      [{}, 400, /kind must be a string/],
      [{ kind: 1 }, 400, /kind must be a string/],
      /* THE OLD KEY IS REFUSED BY NAME, the read-only keys' own idiom: a stale page
         learns what happened rather than being ignored */
      [{ preset: 'command' }, 400,
        /^preset was renamed kind; the kinds are open, openwith, reveal, editor, project, terminal, claude$/],
      [{ preset: 'reveal', kind: 'open' }, 400, /preset was renamed kind/],
      /* a page may name a kind and may never supply a path or a program (spec
         section 6), so both are unknown keys at the door */
      [{ kind: 'open', path: 'X:/synthetic/elsewhere/x.md' }, 400, /unknown key: path/],
      [{ kind: 'editor', editor: 'anything' }, 400, /unknown key: editor/],
      [{ kind: 'open', shove: 1 }, 400, /unknown key: shove/],
      /* the old preset ids are values off the list, and the sentence names every kind
         there is */
      [{ kind: 'vscode' }, 400,
        /^kind must be one of open, openwith, reveal, editor, project, terminal, claude$/],
      [{ kind: 'obsidian' }, 400, /kind must be one of/],
      [{ kind: 'scheme' }, 400, /kind must be one of/],
      [{ kind: 'command' }, 400, /kind must be one of/],
      /* a prototype name is a value like any other and is refused like one */
      [{ kind: 'constructor' }, 400, /kind must be one of/],
      [{ kind: '' }, 400, /kind must be one of/],
    ];
    for (const body of cases) {
      const res = await post(at(rec.id, 0), body[0]);
      assert.equal(res.status, body[1], JSON.stringify(body[0]).slice(0, 60));
      assert.match((await res.json()).error, body[2]);
    }

    /* then the SAME resolution the raw route runs, and every refusal it makes is a
       404 here for the same reason it is one there. `reveal` is the kind
       throughout, so nothing can be blamed on the settings. */
    assert.equal((await post(at('T-999', 0), { kind: 'reveal' })).status, 404, 'unknown record');
    assert.equal((await post(at(rec.id, 9), { kind: 'reveal' })).status, 404, 'past the end');
    assert.equal((await post(at(rec.id, 1), { kind: 'reveal' })).status, 404, 'a work id is not a file');
    assert.equal((await post(at(ws.id, 1), { kind: 'reveal' })).status, 404, 'a UNC ref');
    assert.equal((await post(at(ws.id, 2), { kind: 'reveal' })).status, 404, 'a slash-rooted ref');
    assert.equal((await post(at(ws.id, 3), { kind: 'reveal' })).status, 404, 'a relative ref');
    for (const bad of ['T-', 'Q', 'Q-1', 'Q1x', 'WS-9x', '..']) {
      assert.equal((await post(at(bad, 0), { kind: 'reveal' })).status, 404, bad);
    }
    for (const bad of ['-1', '00', '01', '1.0', 'a', '']) {
      assert.equal((await post(at(rec.id, bad), { kind: 'reveal' })).status, 404, 'index ' + bad);
    }

    /* and only THEN the settings. The record and the ref are both real here, so
       an unset template is a 409 that names which one is missing rather than a
       404 that would say the ref was not there. */
    const unset = await post(at(rec.id, 0), { kind: 'editor' });
    assert.equal(unset.status, 409);
    assert.match((await unset.json()).error,
      /^no editor file template is set; set one on the notifications page$/);
    const noFolder = await post(at(rec.id, 0), { kind: 'project' });
    assert.equal(noFolder.status, 409);
    assert.match((await noFolder.json()).error, /^no editor folder template is set/);

    /* the 64KB cap, the answer bar's own: it answers and hangs up mid-upload,
       which fetch reports as a network failure, so this one goes out raw */
    const big = await rawPost(sb.port, '/' + sb.secret + '/f/' + rec.id + '/0/open',
      JSON.stringify({ kind: 'open', pad: 'x'.repeat(70000) }));
    assert.equal(big.status, 400);
    assert.match(big.body, /body too large/);

    /* the METHOD is part of each shape: GET on /open and POST on /raw are both
       the flat 404, not each other's route */
    assert.equal((await fetch(at(rec.id, 0))).status, 404, 'GET on open');
    assert.equal((await raw(sb.port, '/' + sb.secret + '/f/' + rec.id + '/0/raw',
      { method: 'POST' })).status, 404, 'POST on raw');
    /* and a deeper URL is still not a deeper anything */
    assert.equal((await post(sb.base + '/f/' + rec.id + '/0/open/more', { kind: 'reveal' })).status, 404);

    /* the posture every other route keeps: a stranger's secret and a wrong Host
       are flat 404s here too */
    const wrong = 'http://127.0.0.1:' + sb.port + '/deadbeefdeadbeefdeadbeefdeadbeef';
    assert.equal((await post(wrong + '/f/' + rec.id + '/0/open', { kind: 'reveal' })).status, 404);
    assert.equal((await raw(sb.port, '/' + sb.secret + '/f/' + rec.id + '/0/open',
      { method: 'POST', host: 'attacker.example' })).status, 404);
    /* NOT ONE OF THOSE REACHED THE PUSH: no frame was built, so no tray was ever
       demanded and board/recent.json was never written */
    assert.equal(demandCount(tools.demands), 0);
    assert.equal(existsSync(join(sb.root, 'board', 'recent.json')), false);
    assert.equal(srv.proc.exitCode, null);
  });

/* The redline (spec section 6) on the route that DISPATCHES something: the refs
   list is the only path authority. The frames on the stream make the negative
   provable, since a crafted shape that reached the exe would be one here. */
test('a path the record never named is unreachable through open, exactly as through raw',
  async (t) => {
    const board = await onBoard(t);
    const sb = await mint();
    const { named, sibling, rec } = await seedRefs(t, board.verb);
    const tools = openEnv(t);
    const srv = await startOn(t, sb, board, tools.env, [...trayNoOpen(), ...openOnWin()]);
    const es = await trayOn(t, sb);

    /* every crafted shape that tries to name the sibling, WITH the secret so
       each refusal is about the shape rather than about the prefix, and raw so
       the client never normalizes one away */
    const crafted = [
      '/f/' + rec.id + '/0/../sibling.md/open',
      '/f/' + rec.id + '/0%2f..%2fsibling.md/open',
      '/f/' + rec.id + '/..%2fsibling.md/open',
      '/f/' + rec.id + '/' + encodeURIComponent(sibling) + '/open',
      '/f/' + encodeURIComponent(sibling) + '/0/open',
      '/f/' + rec.id + '/0/open/' + encodeURIComponent(sibling),
    ];
    for (const path of crafted) {
      const r = await rawPost(sb.port, '/' + sb.secret + path, JSON.stringify({ kind: 'open' }));
      assert.notEqual(r.status, 200, path);
      assert.ok(!r.body.includes('sibling'), path);
    }
    /* nothing was dispatched by any of them, which is the strongest form of the
       rule: a frame naming that file would be sitting on the stream */
    await sleep(300);
    assert.deepEqual(es.of('open'), [], 'no frame was ever written');

    /* a query string is not a path parameter either: this one IS a route, and
       what it opens is the record's own ref at index 0 and never the sibling
       the query names */
    const ignored = await rawPost(sb.port, '/' + sb.secret + '/f/' + rec.id + '/0/open?path='
      + encodeURIComponent(sibling), JSON.stringify({ kind: 'open' }));
    assert.equal(ignored.status, 200);
    assert.ok(await es.waitFor(() => es.of('open').length === 1));
    assert.deepEqual(es.of('open')[0],
      { kind: 'open', verb: 'open', path: resolvePath(named) });

    /* the positive control, which is what makes the negative mean something:
       the check is the LIST, so the sibling opens the moment the record names
       it, and nothing else about the server changed to allow it */
    await board.verb('editRecord', { id: rec.id, addRef: [sibling] });
    assert.ok(await pollUntil(async () => (await post(sb.base + '/f/' + rec.id + '/5/open', { kind: 'open' })).status === 200));
    assert.ok(await es.waitFor(() => es.of('open').length === 2));
    assert.deepEqual(es.of('open')[1],
      { kind: 'open', verb: 'open', path: resolvePath(sibling) });
    assert.equal(demandCount(tools.demands), 0, 'a tray was attached throughout');
    assert.equal(srv.proc.exitCode, null);
  });

/* A 200 says the frame was WRITTEN TO THE TRAY and nothing more. The failure that
   matters is having nobody to write to: a 503 CARRYING THE REASON, because the row's
   error span prints the server's own sentence. */
test('no tray to take the open is a 503 with its reason, and the demand is made at most once',
  async (t) => {
    const board = await onBoard(t);
    const sb = await mint();
    const { rec } = await seedRefs(t, board.verb);
    writeOpenSettings(sb, { editor: SCHEME_EDITOR });
    const tools = openEnv(t);
    /* the shim can never attach, so this is the whole of the no-tray path: the
       committed exe is never started by any case in this suite. THE CHANNEL IS FORCED
       ON or a non-Windows runner has no tray object to demand. */
    const srv = await startOn(t, sb, board, tools.env, [...channelOn(), ...trayNoOpen(), ...openOnWin()]);

    const res = await post(sb.base + '/f/' + rec.id + '/0/open', { kind: 'open' });
    assert.equal(res.status, 503);
    assert.match(res.headers.get('content-type'), /^application\/json/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(),
      { error: 'the tray did not attach, so the open was not sent' });

    /* ONE DEMAND PER OPEN AND NEVER TWO: the loop makes it at most once, whether
       it was there to be made at the start or only after a dead stream dropped */
    assert.equal(demandCount(tools.demands), 1);
    assert.equal((await post(sb.base + '/f/' + rec.id + '/0/open', { kind: 'open' })).status, 503);
    assert.equal(demandCount(tools.demands), 2, 'one each, never two for one');

    /* NOTHING WAS TOUCHED EITHER: the stamp is written on a dispatched open and
       a refusal is not one, so reading a file is still not touching it */
    assert.equal(existsSync(join(sb.root, 'board', 'recent.json')), false);

    /* THE assert that says the board is still serving: a 503 is an answer, not a
       server that fell over on the way to one */
    const ping = await raw(sb.port, '/' + sb.secret + '/ping', { method: 'POST' });
    assert.equal(ping.status, 204);
    assert.equal(srv.proc.exitCode, null);

    /* and the attach is what turns the same post into a 200, with nothing else
       about the server changed */
    const es = await trayOn(t, sb);
    assert.equal((await post(sb.base + '/f/' + rec.id + '/0/open', { kind: 'open' })).status, 200);
    assert.ok(await es.waitFor(() => es.of('open').length === 1));
    assert.equal(demandCount(tools.demands), 2, 'a stream on the wire demands nothing');
  });

test('the board verb prints both URL forms and refuses --port', async (t) => {
  const home = tempDir('nd-board-cli-');
  const root = join(home, '.claude', 'askerdo');
  const secret = randomBytes(16).toString('hex');
  const port = await quietPort();
  mkdirSync(join(root, 'board'), { recursive: true });
  writeFileSync(join(root, 'board', 'secret'), secret + '\n');
  writeFileSync(join(root, 'board', 'port'), String(port) + '\n');
  writeFileSync(join(root, 'board', 'notify.json'), CHANNEL_OFF + '\n');
  const base = 'http://127.0.0.1:' + port + '/' + secret;
  t.after(async () => { try { await fetch(base + '/stop', { method: 'POST' }); } catch {} });

  const run = (args, env = {}) => runCli(args, { env: { ...childEnv(), HOME: home, USERPROFILE: home, ...env } });

  /* THE BOARD IS PUT UP HERE, not by the verb: the CLI's start goes through the
     scheduled task, and no case in this suite registers a real one. What the verb
     owes a person is what it PRINTS, which is what this asserts. */
  const srv = spawn(process.execPath, [boardScript, '--root', root], {
    env: { ...childEnv(), HOME: home, USERPROFILE: home }, cwd: pluginRoot,
  });
  t.after(() => { try { srv.kill(); } catch {} });
  srv.stdout.setEncoding('utf8');
  await new Promise((resolve, reject) => {
    let seen = '';
    srv.on('error', reject);
    srv.stdout.on('data', (d) => { seen += d; if (seen.includes('\n')) resolve(seen); });
  });

  const json = await run(['board', '--json']);
  assert.equal(json.code, 0, json.err);
  const r = JSON.parse(json.out);
  assert.deepEqual(Object.keys(r).sort(), ['altUrl', 'port', 'status', 'url', 'versions']);
  assert.equal(r.versions.pc, version);
  assert.equal(r.status, 'running');
  assert.equal(r.port, port);
  assert.equal(r.url, 'http://askerdo.localhost:' + port + '/' + secret + '/');
  assert.equal(r.altUrl, 'http://127.0.0.1:' + port + '/' + secret + '/');
  assert.equal((await fetch(base + '/')).status, 200);

  const human = await run(['board']);
  assert.equal(human.code, 0, human.err);
  assert.match(human.out, /^board running at http:\/\/askerdo\.localhost:/);
  assert.match(human.out, /loopback form \(for the OS resolver\): http:\/\/127\.0\.0\.1:/);

  const refused = await run(['board', '--port', '9']);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /the board port is minted at store initialization and is permanent/);
  assert.match(refused.err, /breaks old links/);
});

/* ---- the tray stream, its identity gate, and the alert relay ------ */

/* The instance this server minted, off the route that already carries it. */
async function instanceOf(sb) {
  const ping = await raw(sb.port, '/' + sb.secret + '/ping', { method: 'POST' });
  assert.equal(ping.status, 204);
  return ping.headers['x-askerdo-instance'];
}

/* The relay body the CLI's work half posts (lib/notify.mjs relayAlert): an
   alert with no card, so no relay case reads the store. */
const RELAY_ALERT = { kind: 'done', title: 'counter rebuild done' };
const RELAY = JSON.stringify({ alert: RELAY_ALERT });
/* the headers of a tray that draws the popup (tray/src/net.rs) */
const popupTray = (inst) => ({ 'x-askerdo-tray': inst, 'x-askerdo-popup': '1' });

test('the tray attaches with the server own instance, and a stranger is refused', async (t) => {
  const { verb, env } = await onBoard(t);
  const q1 = await verb('register', asked(), { session: 'sess-a' });
  const sb = await mint();
  const srv = start(t, sb, { ...env, ASKERDO_WATCH_MS: '100', ASKERDO_BEAT_MS: '4000' });
  await srv.line;
  assert.ok(await boardLoaded(sb));
  const inst = await instanceOf(sb);

  /* the instance in the header IS the check, and it is made before any stream
     exists: a tray whose server was replaced on the port would otherwise wear
     the replacement's dot while its own board URL named a server that is gone */
  const stranger = await fetch(sb.base + '/api/events',
    { headers: { 'x-askerdo-tray': 'deadbeefdeadbeef' } });
  assert.equal(stranger.status, 409);
  assert.match(stranger.headers.get('content-type'), /^text\/plain/);
  assert.equal(stranger.headers.get('cache-control'), 'no-store');
  assert.equal(await stranger.text(), 'another instance\n');

  const es = stream(t, sb, '/api/events', { 'x-askerdo-tray': inst });
  const head = await es.head;
  assert.equal(head.statusCode, 200, 'the tray reads the very stream a page does');
  assert.equal(head.headers['content-type'], 'text/event-stream; charset=utf-8');

  /* THE ADDITIVE FIELD, on the hello: the instance to compare against, the
     corner, the blocking count, and the cadence the tray times its own
     liveness window against */
  const hello = await es.waitFor(() => es.of('hello')[0]);
  const { bypass, ...menu } = hello.tray;
  assert.deepEqual(bypass.on, [], 'the frame carries the placement bypass block');
  assert.deepEqual(menu, {
    instance: inst, dot: 'blocking', blocking: 1, beatMs: 4000,
    /* THE MENU'S FIVE, additive beside the four above and ignored by the page
       exactly as those are. THE NAMES ARE THE LITERAL ONES THE FIXTURES REGISTERED:
       a clause reading the value out of the frame it pins can never fail. */
    waiting: 0,
    /* and the key the tray opens it by */
    questions: [{ id: q1.id, name: 'store shape', key: q1.key }],
    waitingQuestions: [],
    asleep: 0,
    asleepQuestions: [],
    /* the TENTH field, additive beside the other nine and empty until the
       opener has touched something: nothing has been opened on this board */
    recent: [],
    pausedUntil: '',
    pauseLabel: '',
  });

  /* and on the change, off the same reading the ping headers come from */
  const q2 = await verb('register', asked({ name: 'second shape' }), { session: 'sess-a' });
  const change = await es.waitFor(() => es.of('change').find((e) => e.tray.blocking === 2));
  assert.deepEqual(change.tray.questions.map((q) => q.id), [q1.id, q2.id],
    'oldest first, which is what decides the five when more than five block');
  const ping = await raw(sb.port, '/' + sb.secret + '/ping', { method: 'POST' });
  assert.equal(ping.headers['x-askerdo-dot'], change.tray.dot, 'one dot, two wires');

  /* a PAGE gets the same field and ignores it: one payload builder, one shape */
  const page = stream(t, sb);
  const seen = await page.waitFor(() => page.of('hello')[0]);
  assert.deepEqual(seen.tray, change.tray);
});

test('the relay route hands the alert to the attached tray and answers 503 when there is none', async (t) => {
  const sb = await mint();
  const srv = start(t, sb, { ASKERDO_BEAT_MS: '4000' });
  await srv.line;
  const post = (body) => fetch(sb.base + '/api/relay', { method: 'POST', body });

  const none = await post(RELAY);
  assert.equal(none.status, 503, 'no tray attached');
  assert.deepEqual(await none.json(), { error: 'no tray attached' });

  /* a PAGE stream is not a tray: it never makes the route answer for one */
  const page = stream(t, sb);
  assert.ok(await page.waitFor(() => page.of('hello')[0]));
  assert.equal((await post(RELAY)).status, 503);

  const es = stream(t, sb, '/api/events', popupTray(await instanceOf(sb)));
  assert.ok(await es.waitFor(() => es.of('hello')[0]));
  const ok = await post(RELAY);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(await ok.text(), '', 'a relay has nothing to say back');
  /* the alert arrives on its own event name, and on the tray stream only */
  const frame = await es.waitFor(() => es.of('alert')[0]);
  assert.equal(frame.title, RELAY_ALERT.title);
  assert.equal(page.of('alert').length, 0);

  /* 400 on a body that carries no alert */
  for (const bad of ['{}', '{"alert":null}', '{"alert":42}', '{"alert":[]}', '[]', 'null', 'not json at all']) {
    const res = await post(bad);
    assert.equal(res.status, 400, bad);
    assert.match(res.headers.get('content-type'), /^application\/json/, bad);
  }
  /* and the same 64KB cap every other POST here keeps */
  const big = await post(JSON.stringify({ alert: { ...RELAY_ALERT, pad: 'x'.repeat(70 * 1024) } }));
  assert.equal(big.status, 400);
  assert.deepEqual(await big.json(), { error: 'body too large' });

  /* secret-prefixed like every api route, POST only, and one alert per call */
  assert.equal((await raw(sb.port, '/api/relay', { method: 'POST' })).status, 404);
  assert.equal((await fetch(sb.base + '/api/relay')).status, 404, 'a GET is the flat 404');
  assert.equal(es.of('alert').length, 1, 'nothing above relayed a second one');
});

/* AND THE SAME MODULE WITH ITS TWO SPAWNS TAKEN OUT, for a case that turns the
   channel ON: a real exe attaching would replace the case's stream and raise a
   real popup. `start` and `ensureRunning` are the two doors, both stubbed. */
const trayNoSpawn = () => shimLib('tray.mjs',
  'export function createTray(deps) {\n'
  + '  const real = REAL.createTray(deps);\n'
  + '  return { ...real, start: () => {}, ensureRunning: () => Promise.resolve(false) };\n'
  + '}\n');

/* ---- the notifications page and its three routes ------------------ */

/* The board folder as it stands, notify.json apart: the settings routes write
   that ONE file, and this is what proves they wrote nothing else. */
function boardStamp(sb) {
  const dir = join(sb.root, 'board');
  /* the timing log is the server's own: a loop lag row lands there under load, whatever was clicked */
  return readdirSync(dir).sort().filter((name) => name !== 'notify.json' && name !== 'timings-local.log')
    .map((name) => {
      let body;
      try { body = readFileSync(join(dir, name), 'utf8'); } catch { body = '<not a file>'; }
      return name + ':' + body;
    }).join('|');
}

const settingsOf = (sb) => JSON.parse(readFileSync(join(sb.root, 'board', 'notify.json'), 'utf8'));

test('a page write patches notify.json alone, and the answer is what was written', async (t) => {
  const sb = await mint();
  const srv = start(t, sb, { ASKERDO_BEAT_MS: '4000' }, channelOn());
  await srv.line;
  const write = (body) => post(sb.base + '/api/notify', body);

  /* a file with no legacy boolean in it, so the rows start at their defaults, plus
     a key a person hand-added and the one the page is never shown. The channel
     stays off, which is every sandbox's own posture. */
  writeFileSync(join(sb.root, 'board', 'notify.json'), JSON.stringify({
    enabled: false, tray: false, openCommand: 'code -g {path}:{line}', mine: 'keep me',
  }, null, 2) + '\n');
  /* the board's OWN lazy writes first (board/view.json lands on the first page
     render), so what this case compares is what the settings routes did and
     not what a first paint did */
  await (await fetch(sb.base + '/')).text();
  await (await fetch(sb.base + '/api/notify')).json();
  const before = boardStamp(sb);

  const one = await write({ categories: { blocking: { sound: 'Mail' } } });
  assert.equal(one.status, 200);
  const body = await one.json();
  assert.equal(body.ok, true);
  /* the settings AS THEY NOW STAND, which is what the page repaints from, and
     still without the three the page may never see */
  assert.deepEqual(Object.keys(body.settings).sort(),
    ['boardOld', 'boardSends', 'categories', 'destinationEvents', 'destinationKinds', 'destinations', 'editor', 'enabled', 'held', 'pauseLabel',
      'pausedUntil', 'quietFrom', 'quietTo', 'tray']);
  assert.equal(body.settings.categories.blocking.sound, 'Mail');
  assert.equal(body.settings.categories.blocking.show, true, 'the rest of the row stands');
  assert.equal(body.settings.categories.open.sound, 'Default', 'and so do the rows beside it');

  const disk = settingsOf(sb);
  assert.equal(disk.categories.blocking.sound, 'Mail');
  assert.equal(disk.mine, 'keep me', 'a hand-added key survives a page write');
  /* THE THREE RETIRED KEYS GO ON THE FIRST WRITE, in the idiom the three
     superseded booleans already use, and NOTHING MIGRATES: the old key named a
     program the SERVER ran and the new one names one the EXE runs */
  assert.equal(disk.openCommand, undefined, 'the retired key is dropped, not carried');
  assert.equal(disk.editor.file, 'vscode://file/{path}:{line}:{col}', 'and the default stands');

  /* one value at a time, each landing over the last, the editor's two templates
     included: they are the one writable key that is an object of its own */
  assert.equal((await write({ tray: true })).status, 200);
  assert.equal((await write({ quietFrom: '22:00' })).status, 200);
  assert.equal((await write({ quietTo: '07:00' })).status, 200);
  assert.equal((await write({ editor: { file: 'zed://file{path}:{line}' } })).status, 200);
  const now = await (await fetch(sb.base + '/api/notify')).json();
  assert.equal(now.tray, true);
  assert.equal(now.enabled, false);
  assert.equal(now.quietFrom, '22:00');
  assert.equal(now.quietTo, '07:00');
  assert.equal(now.editor.file, 'zed://file{path}:{line}');
  assert.equal(now.editor.folder, 'vscode://file/{path}/', 'the template beside it stands');
  assert.equal(now.categories.blocking.sound, 'Mail', 'and the first write is still there');

  /* NOTHING ELSE MOVED: no other board file */
  assert.equal(boardStamp(sb), before);
});

/* ---- the tray menu's five fields, the pause verb and the fan-out --- */

/* THE PAUSE IS NOT A FACT ABOUT THE STORE, so it is read off notify.json on
   every frame rather than off the reading, and this is the address it is
   written through. */
const pauseOf = (sb) => {
  try { return JSON.parse(readFileSync(join(sb.root, 'board', 'notify.json'), 'utf8')).pausedUntil; } catch { return null; }
};

test('the pause verb resolves server-side, lands in notify.json, and reaches the menu',
  async (t) => {
    const sb = await mint();
    const srv = start(t, sb, { ASKERDO_WATCH_MS: '100', ASKERDO_BEAT_MS: '4000' },
      channelOn());
    await srv.line;
    const write = (body) => post(sb.base + '/api/notify', body);
    const es = stream(t, sb, '/api/events', { 'x-askerdo-tray': await instanceOf(sb) });
    await es.waitFor(() => es.of('hello')[0]);

    /* `until-resume` is the token, carried through as itself */
    const forever = await write({ pause: 'until-resume' });
    assert.equal(forever.status, 200);
    const fbody = await forever.json();
    assert.equal(fbody.settings.pausedUntil, 'until-resume');
    assert.equal(fbody.settings.pauseLabel, 'until I resume');
    assert.equal(pauseOf(sb), 'until-resume', 'the write landed in notify.json');
    /* THE TICK IS KICKED, so the frame goes on the next turn rather than at the
       watcher's next period: this is what puts a pause on the menu at once */
    const held = await es.waitFor(() => es.of('change')
      .find((e) => e.tray.pausedUntil === 'until-resume'));
    assert.equal(held.tray.pauseLabel, 'until I resume');

    /* `hour` and `tomorrow` become STAMPS the server computed off its own clock */
    for (const [token, shape] of [
      ['hour', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/],
      ['tomorrow', /T07:00:00[+-]\d\d:\d\d$/],
    ]) {
      const res = await write({ pause: token });
      assert.equal(res.status, 200, token);
      const body = await res.json();
      assert.match(body.settings.pausedUntil, shape, token);
      assert.match(body.settings.pauseLabel, /^until \d\d:\d\d( tomorrow)?$/, token);
      assert.equal(pauseOf(sb), body.settings.pausedUntil, token);
    }

    /* RESUME, and it must NOT hit the empty-patch refusal: a POST of
       { pause: '' } produces a pausedUntil of '' in the patch, which is a
       non-empty patch, or Resume would be unclickable */
    const resume = await write({ pause: '' });
    assert.equal(resume.status, 200);
    const rbody = await resume.json();
    assert.equal(rbody.settings.pausedUntil, '');
    assert.equal(rbody.settings.pauseLabel, '');
    assert.equal(pauseOf(sb), '');
    const back = await es.waitFor(() => es.of('change')
      .find((e) => e.tray.pausedUntil === '' && e.tray.pauseLabel === ''));
    assert.ok(back);
  });

/* ---- the alert entry point and the popup's stream event ---------- */

test('the alert route draws the popup on a tray that announced one, and nothing on one that did not',
  async (t) => {
    const board = await onBoard(t);
    const sb = await mint();
    const { q } = await seedEvidence(t, board.verb);
    const srv = await startOn(t, sb, board, { ASKERDO_BEAT_MS: '4000' }, [...trayNoSpawn()]);
    const post = (body) => fetch(sb.base + '/api/alert',
      { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
    const base = 'http://127.0.0.1:' + sb.port + '/' + sb.secret + '/';
    const ask = { kind: 'blocker', title: q.id + ' needs you', where: 'WS-11', card: q.id, files: true };

    /* the sandbox leaves the channel off, and the alert keeps the notify gates */
    assert.deepEqual(await (await post(ask)).json(),
      { ok: true, via: 'held', reason: 'notifications are off' });
    /* the board took this PC's own settings, and what is set there holds here */
    const until = (held) => pollUntil(async () => (await (await fetch(sb.base + '/api/notify')).json()).held === held);
    await board.verb('notifySet', { on: true, ticks: { popup: { blocking: true } } });
    await until('');
    const none = await post(ask);
    assert.equal(none.status, 503, 'no tray attached, and nothing behind it');

    /* an exe that never announced the popup gets nothing, never a toast */
    const inst = await instanceOf(sb);
    const old = stream(t, sb, '/api/events', { 'x-askerdo-tray': inst });
    assert.ok(await old.waitFor(() => old.of('hello')[0]));
    const refused = await post(ask);
    assert.equal(refused.status, 503);
    assert.ok((await refused.json()).error.includes('popup'), 'the refusal names the reason');
    await sleep(200);
    assert.equal(old.of('alert').length + old.of('toast').length, 0);

    /* the popup exe gets the frame, with the files as id, position and name */
    const es = stream(t, sb, '/api/events', { 'x-askerdo-tray': inst, 'x-askerdo-popup': '1' });
    assert.ok(await es.waitFor(() => es.of('hello')[0]));
    const viaPopup = await post(ask);
    assert.deepEqual(await viaPopup.json(), { ok: true, via: 'popup', files: 2 });
    const frame = await es.waitFor(() => es.of('alert')[0]);
    assert.deepEqual(Object.keys(frame), ['kind', 'title', 'where', 'blocking', 'card', 'files', 'sound', 'question']);
    assert.equal(frame.kind, 'blocker');
    assert.equal(frame.blocking, true);
    assert.equal(frame.card, base + 'r/' + q.id);
    assert.deepEqual(frame.files, [
      { id: q.id, index: 0, name: 'proof.md' }, { id: q.id, index: 2, name: 'blob.dat' },
    ], 'no path rides the wire, and a ref not on disk is not offered');
    assert.ok(!JSON.stringify(frame).includes(sb.root), 'no store path either');
    assert.equal(es.of('toast').length + old.of('toast').length, 0, 'no toast event is ever written');
    const one = await post({ ...ask, files: [2, 3] });
    assert.deepEqual(await one.json(), { ok: true, via: 'popup', files: 1 });

    /* 400 on a shape the popup cannot draw or a link off this board */
    for (const bad of [
      '{}', 'null', 'not json', { kind: 'nope', title: 'x' }, { kind: 'info' },
      { kind: 'info', title: 'x', card: 'https://example.com/' },
      { kind: 'info', title: 'x', files: true },
      { kind: 'info', title: 'x', card: 'work', files: [0] },
    ]) {
      const res = await post(bad);
      assert.equal(res.status, 400, JSON.stringify(bad));
    }
    assert.equal((await fetch(sb.base + '/api/alert')).status, 404, 'a GET is the flat 404');

    /* the pause holds an alert like any other, and says so */
    await board.verb('notifySet', { pause: 'until-resume' });
    await until('paused');
    assert.deepEqual(await (await post(ask)).json(), { ok: true, via: 'held', reason: 'paused' });
    assert.equal(es.of('alert').length, 2);
  });

test('on a board that sends, a question draws one popup from the board and none from its row, and the tray\'s page is the board\'s with a key that opens the keys page alone', async (t) => {
  const board = await onBoard(t);
  const sb = await mint();
  await startOn(t, sb, board, {}, [...trayNoSpawn()]);
  assert.ok(await pollUntil(async () => (await board.verb('notifyView', {})).popup.pcs[0]?.connected));
  await board.verb('notifySet', { on: true, ticks: { popup: { blocking: true } }, popup: { pcs: { test: { on: true } } } });
  const es = stream(t, sb, '/api/events', { 'x-askerdo-tray': await instanceOf(sb), 'x-askerdo-popup': '1' });
  assert.ok(await es.waitFor(() => es.of('hello')[0]));
  await board.verb('register', asked(), { session: 'sess-a', pc: 'test' });
  const frame = await es.waitFor(() => es.of('alert')[0]);
  assert.ok(frame.title.includes('One file'), 'the whole ask');
  await sleep(300);
  assert.equal(es.of('alert').length, 1);

  const page = await fetch(sb.base + '/notifications', { redirect: 'manual' });
  const to = decodeURIComponent(page.headers.get('location'));
  const [, port, key] = /#pc=(\d+)\.(\w+)/.exec(to);
  assert.equal(Number(port), sb.port);
  assert.ok(!to.includes(sb.secret));
  const at = (path) => fetch('http://127.0.0.1:' + sb.port + path).then((r) => r.status);
  assert.deepEqual([await at('/keys/' + key + '/'), await at('/' + key + '/api/notify'), await at('/keys/' + key + '/local/state')], [200, 404, 404]);

  /* with the board away a wait draws here, and goes when its session goes on */
  await board.b.close();
  const post = (path, body) => fetch(sb.base + '/api/' + path, { method: 'POST', body: JSON.stringify(body) });
  assert.equal((await (await post('alert', { kind: 'needs-you', title: 'Shall I print it?', session: 'sess-a', key: 'wait-1' })).json()).via, 'popup');
  await post('alert/settle', { session: 'sess-a' });
  assert.ok(await es.waitFor(() => es.of('retract').find((r) => r.key === 'wait-1')));
});
