/* Functional tests for the hub additions to the carrier sync: the stable launcher and
 * the board ensure, spawned against a sandboxed fake home with synthetic paths. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pluginRoot, pluginVersion } from '../lib/node-helpers.mjs';
import { childEnv, tempDir } from './helpers/sandbox.mjs';
import { execNode } from './helpers/run-node.mjs';

const syncScript = join(pluginRoot, 'hooks', 'sync.mjs');

function sandbox(cfg) {
  const home = tempDir('ttd-hub-home-');
  /* a fake home is a fresh machine, so the sync resolves the new root */
  const root = join(home, '.claude', 'askerdo');
  /* the harness still names the plugin data dir; this PC's files live in pc/ */
  const plugin = join(home, '.claude', 'plugins', 'data', 'askerdo-askerdo');
  const data = join(root, 'pc');
  mkdirSync(plugin, { recursive: true });
  mkdirSync(data, { recursive: true });
  if (cfg) writeFileSync(join(data, 'config.json'), JSON.stringify(cfg));
  return {
    home, data, plugin, root,
    launcher: join(root, 'cli.mjs'),
    run: async (input, extraEnv = {}, flags = []) => (await execNode([syncScript, ...flags], {
      env: {
        ...childEnv(), HOME: home, USERPROFILE: home, CLAUDE_PLUGIN_DATA: plugin,
        /* the board ensure is its own test surface (board-server.test.mjs) and
           would spawn a detached server per case here */
        ASKERDO_NO_BOARD: '1',
        /* this copy may itself be a worktree; the cases below name the kind they test */
        ASKERDO_COPY_KIND: 'checkout',
        ...extraEnv,
      },
      input: input === undefined ? undefined : JSON.stringify(input),
    })).stdout,
  };
}

const hookInput = (session, cwd) => ({
  session_id: session, cwd, hook_event_name: 'SessionStart', source: 'startup',
});

/* the carrier's own lines share the AskerDo prefix; each names the output style */
const summaryLines = (out) => out.split('\n').filter((l) => l.startsWith('AskerDo:') && !l.includes('output style'));

test('hub mode with an empty store writes the launcher and stays silent', async () => {
  const sb = sandbox({ name: 'Probe', queue: 'hub' });
  const out = await sb.run(hookInput('sess-a', 'C:/repos/proj-a'));
  assert.deepEqual(summaryLines(out), []);
  assert.ok(out.includes('output style regenerated'), out);
  const content = readFileSync(sb.launcher, 'utf8');
  const target = pathToFileURL(join(pluginRoot, 'bin', 'askerdo.mjs')).href;
  assert.ok(content.includes(target), 'launcher points at this install: ' + content);
  assert.ok(content.includes('bin/askerdo.mjs'), content);
  /* the first line is what a person opening the file reads, so it is the brand */
  assert.ok(content.startsWith('/* AskerDo launcher'), content);
});

test('fail open: a file where the store root should be leaves sync intact', async () => {
  const sb = sandbox(null);
  /* no pc/ can exist there, so the config stays in the old plugin data dir */
  rmSync(sb.root, { recursive: true });
  writeFileSync(join(sb.plugin, 'config.json'), JSON.stringify({ name: 'Probe', queue: 'hub' }));
  writeFileSync(sb.root, 'not a directory');
  const out = await sb.run(hookInput('sess-a', 'C:/repos/proj-a'));
  assert.ok(out.includes('output style regenerated'), out);
  assert.deepEqual(summaryLines(out), []);
  assert.equal(readFileSync(sb.root, 'utf8'), 'not a directory');
});

/* ---- a launcher another copy owns ------------------- */

/* A plugin copy at another root, as the launcher sees it: a plugin.json with
   the given version and the entry the launcher imports. */
function otherCopy(version) {
  const root = join(tempDir('ttd-hub-home-'), 'plugin');
  mkdirSync(join(root, '.claude-plugin'), { recursive: true });
  mkdirSync(join(root, 'bin'), { recursive: true });
  if (version !== null) {
    writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'askerdo', version }));
  }
  writeFileSync(join(root, 'bin', 'askerdo.mjs'), '// another copy\n');
  return root;
}

const launcherFor = (root) => '/* AskerDo launcher, maintained by the AskerDo sync; edits are overwritten */\n'
  + 'await import(' + JSON.stringify(pathToFileURL(join(root, 'bin', 'askerdo.mjs')).href) + ');\n';

/* this copy's version moved by one in the given place, so a case never pins it */
function bump(delta) {
  const parts = pluginVersion().split('.').map(Number);
  parts[2] += delta;
  if (parts[2] < 0) { parts[1] -= 1; parts[2] = 99; }
  return parts.join('.');
}

test('a launcher owned by an equal or newer copy at another root is left alone, and the skip is logged', async () => {
  for (const version of [pluginVersion(), bump(1)]) {
    const sb = sandbox({ name: 'Probe', queue: 'hub' });
    const other = otherCopy(version);
    mkdirSync(sb.root, { recursive: true });
    writeFileSync(sb.launcher, launcherFor(other));
    await sb.run(hookInput('sess-a', 'C:/repos/proj-a'));
    assert.equal(readFileSync(sb.launcher, 'utf8'), launcherFor(other), version + ': the launcher kept its copy');
    const sync = readFileSync(join(sb.data, 'sync.log'), 'utf8');
    assert.match(sync, /launcher left at .* points at version /, sync);
  }
});

test('a worktree copy never takes a launcher a live copy owns, even when newer; dead ones it may', async () => {
  const ours = launcherFor(pluginRoot);
  for (const version of [bump(-1), pluginVersion(), bump(1)]) {
    const sb = sandbox({ name: 'Probe', queue: 'hub' });
    const other = otherCopy(version);
    mkdirSync(sb.root, { recursive: true });
    writeFileSync(sb.launcher, launcherFor(other));
    await sb.run(hookInput('sess-a', 'C:/repos/proj-a'), { ASKERDO_COPY_KIND: 'worktree' });
    assert.equal(readFileSync(sb.launcher, 'utf8'), launcherFor(other), version + ': the live copy keeps its launcher');
    assert.match(readFileSync(join(sb.data, 'sync.log'), 'utf8'), /is a git worktree, which never takes it/);
  }
  const sb = sandbox({ name: 'Probe', queue: 'hub' });
  mkdirSync(sb.root, { recursive: true });
  writeFileSync(sb.launcher, launcherFor(join(sb.home, 'gone')));
  await sb.run(hookInput('sess-a', 'C:/repos/proj-a'), { ASKERDO_COPY_KIND: 'worktree' });
  assert.equal(readFileSync(sb.launcher, 'utf8'), ours, 'a launcher whose copy is gone is repointed');
});

/* Codex's AGENTS.override.md, only beside an AGENTS.md, git-ignored locally, never over one AskerDo did not write */
test('the AGENTS.override.md writer: beside an AGENTS.md only, excluded once, unchanged text kept, a foreign file left alone', async () => {
  const { writeAgentsOverride, overrideText, OVERRIDE, OVERRIDE_MAX, REST } = await import('../lib/agents-override.mjs');
  const repo = (agents) => {
    const dir = join(tempDir('ttd-hub-home-'), 'proj');
    mkdirSync(join(dir, '.git', 'info'), { recursive: true });
    if (agents !== undefined) writeFileSync(join(dir, 'AGENTS.md'), agents);
    return dir;
  };
  const rows = [{ text: 'Run the linter before each commit.' }, { text: 'Keep each function short.' }];
  const excludedAs = (dir, name) => readFileSync(join(dir, '.git', 'info', 'exclude'), 'utf8').split('\n').filter((l) => l === '/' + name).length;
  const excluded = (dir) => excludedAs(dir, OVERRIDE);

  const dir = repo('# Proj\n\nUse tabs.\n\n## AskerDo\n\n- the board pointer for Claude\n');
  assert.equal(writeAgentsOverride(dir, rows).did, 'wrote');
  const text = readFileSync(join(dir, OVERRIDE), 'utf8');
  assert.ok(text.includes('Use tabs.') && rows.every((r) => text.includes(r.text)), text);
  assert.ok(!text.includes('board pointer for Claude'), "AGENTS.md's own AskerDo section stays out");
  assert.equal(writeAgentsOverride(dir, rows).did, 'same');
  assert.equal(excluded(dir), 1);

  // A direct T3 worker can start in the same checkout as its owner.
  const sb = sandbox({ queue: 'hub' });
  const shared = repo('# Owner draft');
  const start = (thread, flags) => sb.run(hookInput('shared', shared), {
    CLAUDE_PROJECT_DIR: shared, ASKERDO_BOARD_URL: 'memory:shared-startup', T3CODE_THREAD_ID: thread,
  }, flags);
  const worker = 'thread:delegated-task:sample';
  await start('thread:root');
  const copy = () => readFileSync(join(shared, OVERRIDE), 'utf8');
  assert.match(copy(), /Owner draft/);
  writeFileSync(join(shared, 'AGENTS.md'), '# Updated draft');
  await start(worker);
  assert.match(copy(), /Owner draft/);
  await start(worker, ['--no-pull']);
  assert.match(copy(), /Updated draft/);

  const bare = repo();
  assert.equal(writeAgentsOverride(bare, rows).did, 'none');
  assert.equal(existsSync(join(bare, OVERRIDE)), false);

  const theirs = repo('# Theirs\n');
  writeFileSync(join(theirs, OVERRIDE), 'my own override\n');
  assert.equal(writeAgentsOverride(theirs, rows).did, 'left');
  assert.equal(readFileSync(join(theirs, OVERRIDE), 'utf8'), 'my own override\n');

  /* every procedure card is named with the file holding its steps */
  const cards = [{ id: 'PR-1', name: 'Release the app', path: dir.replace(/\\/g, '/') + '/docs/procedures/release.md', commands: ['npm publish'], files: [], words: ['release'], badge: 'fresh' },
    { id: 'PR-2', name: 'Join a PC', path: 'C:/plugin/docs/procedures/join-a-pc.md', commands: [], files: ['.mcp.json'], words: [], badge: 'stale', reasons: ['changed since'], everywhere: true }];
  assert.equal(writeAgentsOverride(dir, rows, [], null, { cards }).did, 'wrote');
  const withCards = readFileSync(join(dir, OVERRIDE), 'utf8');
  assert.ok(withCards.includes('`docs/procedures/release.md`') && withCards.includes('`npm publish`') && withCards.includes('C:/plugin/docs/procedures/join-a-pc.md'), withCards);

  /* over Codex's cap AGENTS.md's text stays whole; what is left out goes whole to the rest file the override names, which
     goes again once everything fits */
  const big = 'x'.repeat(OVERRIDE_MAX - 1000);
  const many = rows.concat(Array.from({ length: 20 }, (_, i) => 'Rule number ' + i + ' of the long list.'));
  writeFileSync(join(dir, 'AGENTS.md'), big);
  const over = writeAgentsOverride(dir, many, [{ name: 'Never edit generated files', files: ['gen/**'] }], null, { cards });
  const main = readFileSync(over.path, 'utf8');
  const both = main + readFileSync(over.rest, 'utf8');
  assert.ok(main.includes(big) && main.includes(REST) && Buffer.byteLength(main) <= OVERRIDE_MAX && many.every((r) => both.includes(typeof r === 'string' ? r : r.text))
    && both.includes('PR-1') && both.includes('PR-2') && both.includes('generated files'), over.leftBy);
  assert.equal(excludedAs(dir, REST), 1);
  writeAgentsOverride(dir, rows);
  assert.equal(existsSync(over.rest), false);
  /* the project's own Codex config sets the budget */
  mkdirSync(join(dir, '.codex'));
  writeFileSync(join(dir, '.codex', 'config.toml'), 'project_doc_max_bytes = 1024\n');
  writeFileSync(join(dir, 'AGENTS.md'), '# Proj\n');
  const small = writeAgentsOverride(dir, many, [], null, { cards });
  assert.ok(small.left > 0 && Buffer.byteLength(readFileSync(small.path, 'utf8')) <= 1024, JSON.stringify(small));
  /* an AGENTS.md over the budget on its own still leaves the rest file's name inside what Codex reads */
  assert.ok(Buffer.from(overrideText('y'.repeat(2000), many, [], { max: 1024 }).text).subarray(0, 1024).toString().includes(REST));
  /* a decision on the project's files reaches Codex worded with its scope; a rule's detail pointer, which Codex cannot open, goes */
  const scoped = overrideText('# Proj', [{ text: 'Keep commits small. (detail: K-4)' }], [{ name: 'Never edit generated files', files: ['src/gen/**'], commands: [] }]).text;
  assert.ok(scoped.includes('- Keep commits small.\n') && /When editing `src\/gen\/\*\*`: Never edit generated files/.test(scoped), scoped);
});
