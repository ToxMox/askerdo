/* scripts/run-tests.mjs: the process is the subject, so it is spawned.
   A test that writes into HOME fails a green run, and a red run exits with its own status. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv, isSandboxName, tempDir } from './helpers/sandbox.mjs';
import { appEngine, clearStopped, drawPluginReport, fileFault, takeTurn } from '../scripts/run-tests.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'run-tests.mjs');
/* the board and data-dir variables a spawned CLI would honour over the throwaway home */
const OUTSIDE = { ASKERDO_BOARD_URL: 'http://127.0.0.1:9', ASKERDO_BOARD_TOKEN: 'x', CLAUDE_PLUGIN_DATA: 'askerdo-elsewhere' };
/* what a copy of the runner needs in a repo of its own */
const RUNNER = ['scripts/run-tests.mjs', 'scripts/whole-suite.mjs', 'scripts/reads.cjs', 'scripts/passed.mjs', 'test/helpers/run-node.mjs', 'test/helpers/run-node-preload.cjs'];
const runOn = (file) => spawnSync(process.execPath, [SCRIPT, file], { encoding: 'utf8', env: childEnv(OUTSIDE), windowsHide: true });
const homeOf = (out) => (out.match(/run-tests: home (.+)/) || [])[1]?.trim();
const logOf = (out) => (out.match(/run-tests: log (.+)/) || [])[1]?.trim() || join(tmpdir(), 'no-log');

test('a leftover in the throwaway home fails a passing run, a sandbox held open to the end is removed, and a failing run keeps its own exit status', (t) => {
  const dir = tempDir('askerdo-run-tests-', t);
  const leaves = join(dir, 'leaves.test.mjs');
  writeFileSync(leaves, "import { test } from 'node:test';\nimport { writeFileSync } from 'node:fs';\nimport { join } from 'node:path';\n"
    + "const seen = " + JSON.stringify(Object.keys(OUTSIDE)) + ".filter((k) => process.env[k] !== undefined);\n"
    + "test('writes home', () => writeFileSync(join(process.env.HOME, seen.length ? 'leaked-' + seen.join('-') : 'stray.txt'), 'x'));\n");
  const fails = join(dir, 'fails.test.mjs');
  /* the database stays open until the process ends, as boardCall's file: boards do */
  writeFileSync(fails, "import { test } from 'node:test';\nimport { DatabaseSync } from 'node:sqlite';\n"
    + "import { tempDir } from " + JSON.stringify(new URL('./helpers/sandbox.mjs', import.meta.url).href) + ";\n"
    + "test('quiet-green-case', () => { const held = tempDir('askerdo-run-tests-'); globalThis.db = new DatabaseSync(held + '/held.db');\n"
    + "  globalThis.db.exec('CREATE TABLE t (n)'); console.log('held ' + held); });\n"
    + "test('loud-red-case', () => { throw new Error('red-mark'); });\n");

  const left = runOn(leaves);
  t.after(() => rmSync(logOf(left.stdout), { force: true }));
  assert.notEqual(left.status, 0, left.stdout);
  assert.match(left.stdout, /stray\.txt/, 'the board and data-dir variables stay out of the child');
  assert.ok(homeOf(left.stdout) && !existsSync(homeOf(left.stdout)), 'the throwaway home is removed');

  const red = runOn(fails);
  assert.equal(red.status, 1, red.stdout);
  assert.doesNotMatch(red.stdout, /proc ran/);
  /* the console names the failure with its message and the counts; a passing test is only in the log */
  assert.ok(['loud-red-case', 'red-mark', '1 pass', '1 fail'].every((w) => red.stdout.includes(w)), red.stdout);
  assert.doesNotMatch(red.stdout, /quiet-green-case/);
  t.after(() => rmSync(logOf(red.stdout), { force: true }));
  const whole = readFileSync(logOf(red.stdout), 'utf8');
  assert.match(whole, /quiet-green-case/);
  const held = /held (.+)/.exec(whole)[1].trim();
  assert.ok(isSandboxName(basename(held)) && !existsSync(held), 'the runner removes it once the test process is gone');

  /* a plugin file run refuses a file that is no plugin test before it takes a turn or makes a home */
  const missing = join(dir, 'gone.test.tsx');
  const refused = spawnSync(process.execPath, [SCRIPT, '--plugin', fails, missing], { encoding: 'utf8', env: childEnv(OUTSIDE), windowsHide: true });
  assert.equal(refused.status, 2, refused.stdout);
  assert.ok(refused.stdout.includes('fails.test.mjs') && refused.stdout.includes('gone.test.tsx'), refused.stdout);
  assert.ok(!homeOf(refused.stdout) && !/waiting/.test(refused.stdout), refused.stdout);
});

/* a full run gives the files that start no process to three shared ones, where node cannot see a file go missing */
test('a full run names each shared file that dies on load or never ends, and still runs the others', (t) => {
  const dir = tempDir('askerdo-run-tests-', t);
  const repo = join(dirname(SCRIPT), '..');
  for (const f of RUNNER) cpSync(join(repo, f), join(dir, f));
  const file = (name, body) => writeFileSync(join(dir, 'test', name + '.test.mjs'), "import { test } from 'node:test';\n" + body);
  file('dies', "throw new Error('load-mark');\n");
  file('hangs', 'await new Promise(() => {});\n');
  file('red', "test('red-case', () => { throw new Error('red-mark'); });\n");
  file('own', "import 'node:child_process';\ntest('own-case', () => { throw new Error('own-mark'); });\n");
  const r = spawnSync(process.execPath, [join(dir, 'scripts', 'run-tests.mjs')], { encoding: 'utf8', env: childEnv({ ASKERDO_RUN_TESTS_TURN: '1' }), windowsHide: true });
  t.after(() => rmSync(logOf(r.stdout), { force: true }));
  assert.equal(r.status, 1, r.stdout);
  for (const [name, mark] of [['dies', 'load-mark'], ['hangs', 'exit code 13'], ['red', 'red-mark'], ['own', 'own-mark']]) {
    const at = r.stdout.indexOf('fail test/' + name + '.test.mjs');
    assert.ok(at >= 0 && r.stdout.slice(at).split('run-tests: ')[0].includes(mark), name + '\n' + r.stdout);
  }
});

test('a file that passed is skipped, in another worktree too, until something it reads changes: an import three down, or a file only its child opens', (t) => {
  const home = tempDir('askerdo-run-tests-', t), one = join(home, 'one'), two = join(home, 'two');
  const git = (...args) => assert.equal(spawnSync('git', args, { cwd: home, windowsHide: true }).status, 0, args.join(' '));
  for (const f of RUNNER) cpSync(join(dirname(SCRIPT), '..', f), join(one, f));
  const put = (dir, name, text) => writeFileSync(join(dir, 'test', name), text);
  const use = "import { test } from 'node:test';\n";
  put(one, 'a.mjs', "export * from './b.mjs';\n");
  put(one, 'b.mjs', "export * from './c.mjs';\n");
  put(one, 'c.mjs', 'export const n = 1;\n');
  put(one, 'deep.test.mjs', use + "import { n } from './a.mjs';\ntest('deep', () => { if (!n) throw n; });\n");
  put(one, 'data.txt', 'x');
  put(one, 'child.mjs', "import { readFileSync } from 'node:fs';\nreadFileSync(new URL('./data.txt', import.meta.url));\n");
  put(one, 'starts.test.mjs', use + "import { execFileSync } from 'node:child_process';\nimport { fileURLToPath } from 'node:url';\n"
    + "test('starts', () => { execFileSync(process.execPath, [fileURLToPath(new URL('./child.mjs', import.meta.url))], { env: { SystemRoot: process.env.SystemRoot } }); });\n");
  /* neither a failure nor a test left out is ever a pass */
  put(one, 'red.test.mjs', use + "test('red', () => { throw new Error('red-mark'); });\n");
  put(one, 'out.test.mjs', use + "test('out', { skip: true }, () => {});\n");
  git('init', '-q', one);
  git('-C', one, 'add', '.');
  git('-C', one, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'one');
  git('-C', one, 'worktree', 'add', '-q', two);
  const ran = (dir) => {
    const r = spawnSync(process.execPath, [join(dir, 'scripts', 'run-tests.mjs'), '--verbose'], { encoding: 'utf8', env: childEnv({ ASKERDO_RUN_TESTS_TURN: '1' }), windowsHide: true });
    rmSync(logOf(r.stdout), { force: true });
    return ['deep', 'starts', 'red', 'out'].filter((name) => new RegExp('^\\S+ ' + name + ' \\(', 'm').test(r.stdout));
  };
  assert.deepEqual(ran(one), ['deep', 'starts', 'red', 'out']);
  assert.deepEqual(ran(two), ['red', 'out']);
  put(two, 'c.mjs', 'export const n = 2;\n');
  assert.deepEqual(ran(two), ['deep', 'red', 'out']);
  put(two, 'data.txt', 'y');
  assert.deepEqual(ran(two), ['starts', 'red', 'out']);
});

/* the PC's queue: a plugin run started beside a node run waits for it */
test('a plugin run waits for a live run queued before it; a dead runner\'s turn is dropped; a full node run waits for a full one, a node run naming files for none but a plugin run', async (t) => {
  const dir = tempDir('askerdo-run-tests-', t);
  const before = Date.now() - 1000;
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  const live = join(dir, before + '-' + process.pid + '-node');
  writeFileSync(live, JSON.stringify({ full: true }));
  writeFileSync(join(dir, before + '-' + dead + '-plugin'), '{}');

  (await takeTurn('node', { dir, pollMs: 10 }))();
  assert.deepEqual(readdirSync(dir), [basename(live)], 'the dead plugin turn is gone and the node turn did not wait');

  const queue = (kind, opts) => {
    const q = { told: [], done: false };
    q.turn = takeTurn(kind, { dir, pollMs: 10, ...opts, onWait: (ahead) => q.told.push(ahead.map((a) => a.pid)) }).then((r) => { q.done = true; return r; });
    return q;
  };
  /* the parent's pid stands for a second live runner */
  const full = queue('node', { full: true, pid: process.ppid });
  await new Promise((ok) => setTimeout(ok, 150));
  assert.deepEqual([full.done, full.told], [false, [[process.pid]]], 'the full node run waits for the live full one');
  const plugin = queue('plugin');
  await new Promise((ok) => setTimeout(ok, 150));
  assert.deepEqual([plugin.done, plugin.told], [false, [[process.pid, process.ppid]]], 'the plugin run waits for both node runs');
  rmSync(live);
  (await full.turn)();
  (await plugin.turn)();
  assert.deepEqual(readdirSync(dir), []);

  /* a plugin run naming files holds the plugin turn: a node run naming files waits for it */
  const files = await takeTurn('plugin', { dir, pollMs: 10 });
  /* turns order by the millisecond and a tie goes to the lower pid, so the second must start later */
  await new Promise((ok) => setTimeout(ok, 5));
  const look = queue('node', { pid: process.ppid });
  await new Promise((ok) => setTimeout(ok, 150));
  assert.deepEqual([look.done, look.told], [false, [[process.pid]]], 'the node look waits for the plugin file run');
  files();
  (await look.turn)();
  assert.deepEqual(readdirSync(dir), []);
});

test('a stopped run\'s folder goes at the next start with what its links point at left alone, and a live run keeps its own', (t) => {
  const base = tempDir('askerdo-run-tests-', t);
  const [turns, kept] = [join(base, 'turns'), join(base, 'kept')];
  const [stopped, live] = [join(base, 'askerdo-run-aaaaaa'), join(base, 'askerdo-run-bbbbbb')];
  for (const d of [turns, kept, join(stopped, 'in'), live]) mkdirSync(d, { recursive: true });
  writeFileSync(join(kept, 'mine.txt'), 'x');
  symlinkSync(kept, join(stopped, 'in', 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  const now = Date.now();
  utimesSync(stopped, new Date(now - 60000), new Date(now - 60000));
  writeFileSync(join(turns, (now - 30000) + '-' + process.pid + '-node'), '{}');
  assert.deepEqual(clearStopped({ base, dir: turns }), [basename(stopped)]);
  assert.deepEqual([existsSync(stopped), existsSync(live), readdirSync(kept)], [false, true, ['mine.txt']]);
});

/* an app install that keeps its engines under Roaming, where the pick found none */
test('the plugin run takes the newest engine from either folder the app keeps engines in, and a file run reads the report of its child, failing one that ran no case', (t) => {
  const dir = tempDir('askerdo-run-tests-', t);
  const engine = (...parts) => { const d = join(dir, ...parts); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'claude.exe'), ''); return join(d, 'claude.exe'); };
  const env = { LOCALAPPDATA: join(dir, 'Local'), APPDATA: join(dir, 'Roaming') };
  assert.equal(appEngine(env), null);
  const roaming = engine('Roaming', 'Claude', 'claude-code', '2.1.9', 'b1');
  assert.deepEqual(appEngine(env), { version: '2.1.9', exe: roaming });
  const local = engine('Local', 'Claude-Data', 'p1', 'claude-code', '2.1.10', 'b2');
  assert.deepEqual(appEngine(env), { version: '2.1.10', exe: local });

  /* a file run reads the engine child's report line; output with none counts as no report */
  const line = 'claude-plugin-test-report ' + JSON.stringify({ file: 'x.test.tsx', results: [
    { title: 'green-case', ms: 12, failure: null }, { title: 'red-case', ms: 5000, failure: { message: 'red-mark' } }] });
  const nl = String.fromCharCode(10);
  const d = drawPluginReport(['noise', line, ''].join(nl));
  assert.deepEqual([d.pass, d.fail, d.reports], [1, 1, 1]);
  assert.ok(d.lines.some((l) => l.includes('red-case')) && d.lines.some((l) => l.includes('red-mark')), d.lines.join(nl));
  assert.equal(drawPluginReport('(pass) looks green' + nl).reports, 0);
  /* a file whose report holds no case fails, as one with no report does */
  const none = drawPluginReport('claude-plugin-test-report ' + JSON.stringify({ file: 'x.test.tsx', results: [] }) + nl);
  assert.deepEqual([none.reports, /ran no case/.test(fileFault(none, 'x.test.tsx')), !!fileFault(drawPluginReport(''), 'x'), fileFault(d, 'x')], [1, true, true, '']);
});
