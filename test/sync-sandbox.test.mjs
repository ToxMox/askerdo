/* The sync's sandbox seam: a session started with ASKERDO_ROOT or
 * ASKERDO_SANDBOX_HOME set writes its output style, settings, data dir and
 * launchers under the sandbox and not one byte under the home it was handed. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pluginRoot } from '../lib/node-helpers.mjs';
import { childEnv, tempDir } from './helpers/sandbox.mjs';
import { execNode } from './helpers/run-node.mjs';

const syncScript = join(pluginRoot, 'hooks', 'sync.mjs');
const STYLE = join('.claude', 'output-styles', 'askerdo.md');
const DATA = join('.claude', 'plugins', 'data', 'askerdo-askerdo');
/* where the sync logs: this PC's own folder, a fresh one or the one the old DATA moved into */
const PC = join('.claude', 'askerdo', 'pc');
const STALE_LAUNCHER = '/* AskerDo launcher, maintained by the AskerDo sync; edits are overwritten */\n'
  + 'await import("file:///C:/nowhere/bin/askerdo.mjs");\n';

/* A fake home with every file the sync would touch at the real one: a stale
   style, a settings file that selects nothing, a hub config, and the store
   root holding a launcher that points nowhere. */
function fakeHome() {
  const home = tempDir('ttd-sbx-home-');
  const put = (rel, text) => {
    mkdirSync(join(home, rel, '..'), { recursive: true });
    writeFileSync(join(home, rel), text);
  };
  put(join(DATA, 'config.json'), JSON.stringify({ name: 'Probe', queue: 'hub' }));
  put(STYLE, 'stale style\n');
  put(join('.claude', 'settings.json'), '{ "theme": "dark" }\n');
  put(join('.claude', 'askerdo', 'cli.mjs'), STALE_LAUNCHER);
  return home;
}

/* Every file and directory under a tree, with its bytes and mtime: equal
   snapshots mean nothing was created, removed, or written. */
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const st = statSync(p);
      const rel = relative(dir, p);
      if (st.isDirectory()) { out[rel + '/'] = st.mtimeMs; walk(p); } else out[rel] = readFileSync(p, 'utf8') + '@' + st.mtimeMs;
    }
  };
  walk(dir);
  return out;
}

/* The runner's own seam variables are stripped first, so the case decides them. */
async function runSync(home, extra, flags = [], input) {
  const env = { ...childEnv() };
  for (const k of ['ASKERDO_ROOT', 'ASKERDO_SANDBOX_HOME', 'ASKERDO_NO_BOARD']) delete env[k];
  return (await execNode([syncScript, ...flags], {
    env: {
      ...env, HOME: home, USERPROFILE: home,
      /* the harness hands a session the REAL data dir; the seam must not trust it */
      CLAUDE_PLUGIN_DATA: join(home, DATA),
      /* never a real scheduler, even if the ensure were reached */
      ASKERDO_SCHTASKS: join(home, 'no-such-scheduler.exe'),
      ASKERDO_SID: 'S-1-5-21-4242-4242-4242-1001',
      ...extra,
    },
    input: JSON.stringify(input || { session_id: 'sess-sbx', cwd: 'C:/repos/proj-a', source: 'startup' }),
  })).stdout;
}

test('THE SANDBOX SEAM: with ASKERDO_ROOT set the home gets no writes and the sandbox gets them all', async () => {
  const home = fakeHome();
  const before = snapshot(home);
  const sandbox = tempDir('ttd-sbx-seam-');
  const rig = join(sandbox, 'askerdo');
  mkdirSync(rig);
  /* a clone of the live store holds a launcher another (newer) copy owns; the sandbox's root is still ours */
  const other = join(sandbox, 'live-copy');
  mkdirSync(join(other, 'bin'), { recursive: true });
  mkdirSync(join(other, '.claude-plugin'));
  writeFileSync(join(other, 'bin', 'askerdo.mjs'), '');
  writeFileSync(join(other, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '99.0.0' }));
  writeFileSync(join(rig, 'cli.mjs'), '/* AskerDo launcher, maintained by the AskerDo sync; edits are overwritten */\n'
    + 'await import(' + JSON.stringify(pathToFileURL(join(other, 'bin', 'askerdo.mjs')).href) + ');\n');
  const sbxHome = join(sandbox, 'askerdo-home');
  /* the project whose settings name this sandbox, where the app reads a style */
  const project = join(sandbox, 'project');
  mkdirSync(join(project, '.claude'), { recursive: true });
  writeFileSync(join(project, '.claude', 'settings.local.json'), JSON.stringify({ env: { ASKERDO_ROOT: rig } }));

  const out = await runSync(home, { ASKERDO_ROOT: rig, CLAUDE_PROJECT_DIR: project });
  await runSync(home, { ASKERDO_ROOT: rig }, ['--install']);

  assert.deepEqual(snapshot(home), before, 'the handed home was not written');
  assert.ok(out.includes('output style regenerated'), out);
  /* no nag that the sandbox's own empty settings do not select the style */
  assert.ok(!out.includes('does not select it'), out);
  const style = readFileSync(join(sbxHome, STYLE), 'utf8');
  assert.ok(style.includes('--names-line'), 'the style was built from the saved config (queue hub), read only');
  assert.equal(JSON.parse(readFileSync(join(sbxHome, '.claude', 'settings.json'), 'utf8')).outputStyle,
    'AskerDo', '--install selects the style in the sandbox settings');
  const launcher = readFileSync(join(rig, 'cli.mjs'), 'utf8');
  assert.ok(launcher.includes(pathToFileURL(join(pluginRoot, 'bin', 'askerdo.mjs')).href), launcher);
  /* the contract names that launcher, so the model's CLI calls run this copy's code */
  assert.ok(style.includes('node ' + join(rig, 'cli.mjs').replace(/\\/g, '/') + ' register'), 'the style names the sandbox launcher');
  assert.ok(!style.includes('~/.claude/askerdo/cli.mjs register'), 'and not the live one');
  const own = readFileSync(join(project, '.claude', 'output-styles', 'askerdo-sandbox.md'), 'utf8');
  assert.ok(/^name: askerdo-sandbox$/m.test(own) && own.includes('node ' + join(rig, 'cli.mjs').replace(/\\/g, '/') + ' register'),
    'the project gets the sandbox style under its own name');
  assert.ok(existsSync(join(sbxHome, PC, 'sync.log')), 'the sync log lands in the sandbox data dir');
  /* the /askerdo command file lands in the sandbox home too (the home's snapshot above holds none) */
  assert.match(readFileSync(join(sbxHome, '.claude', 'commands', 'askerdo.md'), 'utf8'), /^---\ndescription: /);
  /* the board ensure is skipped by name: it registers the one machine-wide task */
  assert.match(readFileSync(join(rig, 'log'), 'utf8'), /board ensure skipped: sandbox/);
});

test('a sandbox seam that cannot be used writes nothing anywhere and says so', async () => {
  for (const extra of [
    { ASKERDO_SANDBOX_HOME: 'relative/home' },
    { ASKERDO_SANDBOX_HOME: 'C:/no/such/sandbox/home' },
    { ASKERDO_ROOT: 'C:/no/such/sandbox/askerdo' },
  ]) {
    const home = fakeHome();
    const before = snapshot(home);
    const out = await runSync(home, extra);
    assert.deepEqual(snapshot(home), before, JSON.stringify(extra) + ': the handed home was not written');
    assert.match(out, /AskerDo: sandbox seam .* nothing was written/, out);
  }
});
