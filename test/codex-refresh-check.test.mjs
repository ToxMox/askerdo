// codex refresh --check: the refresh's own decisions with nothing written, on a disposable
// git checkout and a disposable file board, through the real CLI.
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tempDir } from './helpers/sandbox.mjs';
import { join } from 'node:path';
import { runNode } from './helpers/run-node.mjs';

const CLI = join(import.meta.dirname, '..', 'bin', 'askerdo.mjs');

const SECRET = 'Synthetic decision text that must stay on the board';

function fixture(t) {
  const base = tempDir('onboard-handover-', t);
  const repo = join(base, 'repo');
  mkdirSync(repo);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
  writeFileSync(join(repo, 'AGENTS.md'), '# Project\n\nKeep commits small.\n');
  const db = join(base, 'board.db');
  const home = join(base, 'home');
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: base, TEMP: base, TMP: base,
    ASKERDO_SANDBOX_HOME: join(base, 'sandbox'), ASKERDO_SCHTASKS: join(base, 'no-schtasks.exe'), ASKERDO_BOARD_URL: 'file:' + db,
    ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }) };
  mkdirSync(home);
  mkdirSync(env.ASKERDO_SANDBOX_HOME);
  // A module copy of its own per command, so no board handle outlives it.
  const run = async (...argv) => {
    const stdin = typeof argv.at(-1) === 'object' ? JSON.stringify(argv.pop()) : '';
    const r = await runNode([CLI, ...argv], { cwd: repo, env, input: stdin });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  const check = async () => { const r = await run('codex', 'refresh', '--check', '--json'); return { ...r, out: r.stdout && JSON.parse(r.stdout) }; };
  // Every file under the base, with its size and change time, so a check that writes anything shows.
  const snap = () => {
    const out = {};
    const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n), s = statSync(p);
      if (s.isDirectory()) walk(p); else out[p] = s.size + ':' + s.mtimeMs; } };
    walk(base);
    return out;
  };
  return { base, repo, db, env, run, check, snap };
}

test('codex refresh --check reports what a refresh would do and writes nothing', async (t) => {
  const f = fixture(t);
  // No board file yet: the check refuses without creating one.
  let before = f.snap();
  const missing = await f.check();
  assert.equal(missing.code, 2, missing.stderr);
  assert.match(missing.stderr, /board file is not there/);
  assert.deepEqual(f.snap(), before);

  // A refresh creates the board and the override; a decision added afterwards makes it stale.
  assert.equal((await f.run('codex', 'refresh', '--json')).code, 0);
  const decided = await f.run('decide', '--json', { title: SECRET, body: 'b', projects: [f.repo], files: ['src/**'] });
  assert.equal(decided.code, 0, decided.stderr);
  before = f.snap();
  const stale = await f.check();
  assert.equal(stale.code, 1, stale.stderr);
  assert.equal(stale.out.did, 'stale');
  assert.equal(stale.out.override, 'rewrite');
  assert.deepEqual(stale.out.excludes, []);
  assert.deepEqual(f.snap(), before, 'the check wrote nothing, not even a write log beside the board');
  const human = await f.run('codex', 'refresh', '--check');
  assert.match(human.stdout, /a refresh would rewrite .*AGENTS\.override\.md; nothing was written/);
  for (const r of [stale.stdout, human.stdout]) assert.ok(!r.includes(SECRET) && !r.includes('src/**'), 'no board content printed');

  // The refresh applies exactly what the check said; afterwards the check is current.
  const applied = await f.run('codex', 'refresh', '--json');
  assert.equal(JSON.parse(applied.stdout).did, 'wrote');
  const current = await f.check();
  assert.deepEqual([current.code, current.out.did, current.out.override], [0, 'current', 'same']);

  // A user's own override is left alone, as the writer leaves it.
  const own = join(f.repo, 'AGENTS.override.md');
  writeFileSync(own, 'mine\n');
  const left = await f.check();
  assert.deepEqual([left.code, left.out.did], [0, 'left']);
  assert.equal(readFileSync(own, 'utf8'), 'mine\n');
  rmSync(own);
});
