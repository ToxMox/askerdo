/* Functional tests for the carrier sync, run against a sandboxed fake home
 * directory (HOME/USERPROFILE plus CLAUDE_PLUGIN_DATA all point into temp
 * dirs), so the real ~/.claude is never touched. The config lives in the
 * home's askerdo/pc/. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildOutputStyle, buildChatPreferences } from '../lib/builder.js';
import { DEFAULT_CONFIG, pluginRoot, pluginVersion } from '../lib/node-helpers.mjs';
import { childEnv, tempDir } from './helpers/sandbox.mjs';

const syncScript = join(pluginRoot, 'hooks', 'sync.mjs');
const version = pluginVersion();
const docsPath = join(pluginRoot, 'docs').replace(/\\/g, '/') + '/';

function expectedStyle(cfg) {
  return buildOutputStyle({ ...DEFAULT_CONFIG, ...cfg, rev: version, docsPath });
}

function sandbox(cfg) {
  const home = tempDir('ttd-home-');
  // The prefix matters: dataDir() only honors CLAUDE_PLUGIN_DATA when its
  // basename starts with the plugin name.
  const plugin = tempDir('askerdo-data-');
  const data = join(home, '.claude', 'askerdo', 'pc');
  mkdirSync(join(home, '.claude'), { recursive: true });
  if (cfg) {
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, 'config.json'), JSON.stringify(cfg));
  }
  const mdPath = join(home, '.claude', 'CLAUDE.md');
  const stylePath = join(home, '.claude', 'output-styles', 'askerdo.md');
  const settingsPath = join(home, '.claude', 'settings.json');
  return {
    home, data, plugin, mdPath, stylePath, settingsPath,
    md: () => readFileSync(mdPath, 'utf8'),
    style: () => readFileSync(stylePath, 'utf8'),
    settings: () => JSON.parse(readFileSync(settingsPath, 'utf8')),
    log: () => readFileSync(join(data, 'sync.log'), 'utf8'),
    run: (...flags) => execFileSync(process.execPath, [syncScript, ...flags], {
      env: { ...childEnv(), HOME: home, USERPROFILE: home, CLAUDE_PLUGIN_DATA: plugin },
      encoding: 'utf8',
    }),
  };
}

test('the hook writes the output style and announces the revision', () => {
  const sb = sandbox({ name: 'Probe' });
  const out = sb.run();
  assert.equal(sb.style(), expectedStyle({ name: 'Probe' }));
  assert.ok(out.includes('output style regenerated at rev ' + version), out);
  assert.ok(out.includes('after /clear'), out);
  const again = sb.run();
  assert.ok(!again.includes('output style regenerated'), again);
  assert.ok(sb.log().includes('created output style rev ' + version), sb.log());
  assert.ok(!sb.log().includes('output style current'), 'a no-op run logs nothing: ' + sb.log());
});

test('a repeated hook run inside the debounce window stays quiet', () => {
  const sb = sandbox({ name: 'Probe' });
  const first = sb.run();
  assert.ok(first.includes('does not select it'), first);
  const second = sb.run();
  assert.ok(!second.includes('does not select it'), second);
  const warnings = sb.log().split('\n').filter((l) => l.includes('outputStyle not selected'));
  assert.equal(warnings.length, 1, sb.log());
});

test('a hand edit inside the style file loses to the generator', () => {
  const sb = sandbox({ name: 'Probe' });
  sb.run();
  writeFileSync(sb.stylePath, '---\nname: askerdo\n---\n\nmine now\n');
  sb.run();
  assert.equal(sb.style(), expectedStyle({ name: 'Probe' }));
});

test('config edits converge at the next sync, and a saved name is ignored', () => {
  const sb = sandbox({ name: 'Probe' });
  sb.run();
  writeFileSync(join(sb.data, 'config.json'), JSON.stringify({ name: 'Renamed', weather: false }));
  sb.run();
  assert.equal(sb.style(), expectedStyle({ weather: false }));
  assert.ok(sb.style().includes('## Talking to the user (presentation contract)') && !sb.style().includes('Renamed'));
});

test("a board user's sync takes the options on their profile, and an offline start builds from this PC's copy", async () => {
  const { boardCall } = await import('../lib/board-call.mjs');
  const board = 'file:' + join(tempDir('askerdo-store-'), 'board.db').replace(/\\/g, '/');
  const env = { ASKERDO_BOARD_URL: board };
  await boardCall('profileDefine', { name: 'personal', set: ['contract.weather=off'] }, { env });
  await boardCall('profileAdd', { record: 'default', name: 'personal' }, { env });
  const sb = sandbox({ name: 'Probe', queue: 'text', boardUrl: board, boardToken: 'device-token' });
  sb.run();
  const saved = JSON.parse(readFileSync(join(sb.data, 'config.json'), 'utf8'));
  assert.deepEqual([saved.weather, saved.boardToken], [false, 'device-token']);
  assert.equal(sb.style(), expectedStyle(saved));
  /* the board out of reach, with no local server: the style still comes from the pulled copy */
  writeFileSync(join(sb.data, 'config.json'), JSON.stringify({ ...saved, boardUrl: 'http://127.0.0.1:9' }));
  sb.run();
  assert.equal(sb.style(), expectedStyle(saved));
});

test('custom rules from the config reach the style file', () => {
  const sb = sandbox({ name: 'Probe', custom: ['Always name the branch.'] });
  sb.run();
  assert.ok(sb.style().includes('. Always name the branch.\n'), sb.style());
});

test('the hook warns when settings.json does not select the style', () => {
  const sb = sandbox({ name: 'Probe' });
  const out = sb.run();
  assert.ok(out.includes('does not select it'), out);
  assert.ok(out.includes('no outputStyle set'), out);
  assert.ok(out.includes('/askerdo:configure'), out);
  assert.equal(existsSync(sb.settingsPath), false);
});

test('the hook names the foreign style it found instead of ours, and moves the old lowercase name to AskerDo', () => {
  const sb = sandbox({ name: 'Probe' });
  writeFileSync(sb.settingsPath, JSON.stringify({ outputStyle: 'Explanatory' }));
  const out = sb.run();
  assert.ok(out.includes('outputStyle is "Explanatory"'), out);
  assert.deepEqual(sb.settings(), { outputStyle: 'Explanatory' });
  assert.equal(existsSync(sb.settingsPath + '.bak'), false);
  /* the app matches the name case sensitively, so the old value would leave the style unselected */
  const old = sandbox({ name: 'Probe' });
  const before = JSON.stringify({ model: 'opus', outputStyle: 'askerdo' });
  writeFileSync(old.settingsPath, before);
  const moved = old.run();
  assert.deepEqual(old.settings(), { model: 'opus', outputStyle: 'AskerDo' });
  assert.equal(readFileSync(old.settingsPath + '.bak', 'utf8'), before);
  assert.ok(/^name: AskerDo$/m.test(old.style()), old.style());
  assert.ok(!moved.includes('does not select it'), moved);
});

test('--install selects the style and keeps every other setting', () => {
  const sb = sandbox({ name: 'Probe' });
  const before = '{\n  "model": "opus",\n  "env": { "FOO": "bar" }\n}\n';
  writeFileSync(sb.settingsPath, before);
  const out = sb.run('--install');
  assert.deepEqual(sb.settings(), { model: 'opus', env: { FOO: 'bar' }, outputStyle: 'AskerDo' });
  assert.ok(out.includes('selected the "AskerDo" output style'), out);
  assert.equal(readFileSync(sb.settingsPath + '.bak', 'utf8'), before);
});

test('--install creates settings.json when there is none, without a backup', () => {
  const sb = sandbox({ name: 'Probe' });
  sb.run('--install');
  assert.deepEqual(sb.settings(), { outputStyle: 'AskerDo' });
  assert.equal(existsSync(sb.settingsPath + '.bak'), false);
});

test('--install is idempotent and keeps a single settings backup', () => {
  const sb = sandbox({ name: 'Probe' });
  writeFileSync(sb.settingsPath, '{"model":"opus"}');
  sb.run('--install');
  const after = readFileSync(sb.settingsPath, 'utf8');
  const out = sb.run('--install');
  assert.equal(readFileSync(sb.settingsPath, 'utf8'), after);
  assert.ok(!out.includes('selected the'), out);
  assert.ok(!out.includes('does not select it'), out);
  const baks = readdirSync(join(sb.home, '.claude')).filter((f) => f.startsWith('settings.json.bak'));
  assert.deepEqual(baks, ['settings.json.bak']);
});

test('an unrelated settings.json.bak is never clobbered', () => {
  const sb = sandbox({ name: 'Probe' });
  writeFileSync(sb.settingsPath, '{"model":"opus"}');
  writeFileSync(sb.settingsPath + '.bak', 'someone else was here');
  const out = sb.run('--install');
  assert.equal(readFileSync(sb.settingsPath + '.bak', 'utf8'), 'someone else was here');
  assert.equal(readFileSync(sb.settingsPath + '.bak1', 'utf8'), '{"model":"opus"}');
  assert.ok(out.includes('settings.json.bak1'), 'the install line names the backup it took: ' + out);
});

test('--install replaces another output style and says what it was', () => {
  const sb = sandbox({ name: 'Probe' });
  writeFileSync(sb.settingsPath, '{"outputStyle":"Learning"}');
  const out = sb.run('--install');
  assert.equal(sb.settings().outputStyle, 'AskerDo');
  assert.ok(out.includes('was "Learning"'), out);
});

test('unparsable settings.json is left alone', () => {
  const sb = sandbox({ name: 'Probe' });
  writeFileSync(sb.settingsPath, '{ this is not json');
  const out = sb.run('--install');
  assert.equal(readFileSync(sb.settingsPath, 'utf8'), '{ this is not json');
  assert.ok(out.includes('not a JSON object'), out);
  assert.equal(existsSync(sb.settingsPath + '.bak'), false);
});

test('no config means no writes at all', () => {
  const sb = sandbox(null);
  writeFileSync(sb.mdPath, '# Mine\n');
  sb.run('--install');
  assert.equal(sb.md(), '# Mine\n');
  assert.equal(existsSync(sb.stylePath), false);
  assert.equal(existsSync(sb.settingsPath), false);
});

test('no config nudges configure', () => {
  const sb = sandbox(null);
  writeFileSync(sb.mdPath, '# Mine\n');
  const out = sb.run();
  assert.ok(out.includes('installed but not configured'), out);
  assert.ok(out.includes('/askerdo:configure'), out);
  assert.equal(sb.md(), '# Mine\n');
  assert.deepEqual([readdirSync(sb.plugin), existsSync(sb.data)], [[], false], 'an unconfigured run leaves no trace');
});

test('an unconfigured run never creates the data directory', () => {
  const sb = sandbox(null);
  // the ghost mirrors the stray "-inline" dir observed live: a data-dir name
  // the harness used in one context, holding nothing
  const ghost = join(sb.home, '.claude', 'plugins', 'data', 'askerdo-inline');
  const out = execFileSync(process.execPath, [syncScript], {
    env: { ...childEnv(), HOME: sb.home, USERPROFILE: sb.home, CLAUDE_PLUGIN_DATA: ghost },
    encoding: 'utf8',
  });
  assert.ok(out.includes('installed but not configured'), out);
  assert.equal(existsSync(ghost), false, 'the ghost dir must not be seeded');
});

test('the old plugin data dir moves into pc/ whole and stays as it was; an older session\'s later save there is taken', () => {
  const sb = sandbox(null);
  /* a sibling of the dir the harness names, as the harness names it inconsistently */
  const sibling = join(sb.home, '.claude', 'plugins', 'data', 'askerdo-askerdo');
  mkdirSync(join(sibling, 'kept'), { recursive: true });
  writeFileSync(join(sibling, 'config.json'), JSON.stringify({ name: 'Probe', weather: false }));
  writeFileSync(join(sibling, 'kept', 'TR-1.md'), 'kept\n');
  const out = sb.run();
  assert.ok(!out.includes('not configured'), out);
  assert.equal(sb.style(), expectedStyle({ weather: false }));
  assert.equal(readFileSync(join(sb.data, 'kept', 'TR-1.md'), 'utf8'), 'kept\n');
  assert.deepEqual(readdirSync(sibling).sort(), ['config.json', 'kept'], 'the old dir is untouched');
  assert.equal(readdirSync(sb.plugin).length, 0);
  /* this PC changes fold in pc/, then a session on an older copy saves weather in the old dir */
  const pcFile = join(sb.data, 'config.json');
  writeFileSync(pcFile, JSON.stringify({ ...JSON.parse(readFileSync(pcFile, 'utf8')), fold: false }));
  writeFileSync(join(sibling, 'config.json'), JSON.stringify({ name: 'Probe', weather: true }));
  sb.run();
  assert.equal(sb.style(), expectedStyle({ weather: true, fold: false }));
  /* taken once: pc/ wins again after */
  writeFileSync(pcFile, JSON.stringify({ ...JSON.parse(readFileSync(pcFile, 'utf8')), weather: false }));
  sb.run();
  assert.equal(sb.style(), expectedStyle({ weather: false, fold: false }));
  /* a marketplace remove and add leaves the app's switch off; the saved on puts it back */
  const known = join(sb.home, '.claude', 'plugins', 'known_marketplaces.json');
  writeFileSync(known, JSON.stringify({ askerdo: { installLocation: 'x' } }));
  writeFileSync(pcFile, JSON.stringify({ ...JSON.parse(readFileSync(pcFile, 'utf8')), pluginUpdates: 'on' }));
  sb.run();
  assert.equal(JSON.parse(readFileSync(known, 'utf8')).askerdo.autoUpdate, true);
  /* an off the person set in /plugin stays off and becomes the saved answer */
  writeFileSync(known, JSON.stringify({ askerdo: { installLocation: 'x', autoUpdate: false } }));
  sb.run();
  assert.equal(JSON.parse(readFileSync(known, 'utf8')).askerdo.autoUpdate, false);
  assert.equal(JSON.parse(readFileSync(pcFile, 'utf8')).pluginUpdates, 'off');
});

test('a leaked foreign CLAUDE_PLUGIN_DATA is ignored in favor of the fallback', () => {
  const sb = sandbox(null);
  const fallback = join(sb.home, '.claude', 'plugins', 'data', 'askerdo-askerdo');
  mkdirSync(fallback, { recursive: true });
  writeFileSync(join(fallback, 'config.json'), JSON.stringify({ name: 'Probe' }));
  const decoy = tempDir('other-plugin-data-');
  execFileSync(process.execPath, [syncScript], {
    env: { ...childEnv(), HOME: sb.home, USERPROFILE: sb.home, CLAUDE_PLUGIN_DATA: decoy },
    encoding: 'utf8',
  });
  assert.equal(sb.style(), expectedStyle({ name: 'Probe' }));
  assert.equal(readdirSync(decoy).length, 0);
  assert.ok(existsSync(join(sb.data, 'config.json')));
});

test('--chat-prefs prints and records the export', () => {
  const sb = sandbox({ name: 'Probe' });
  const out = sb.run('--chat-prefs');
  const want = buildChatPreferences({ ...DEFAULT_CONFIG, name: 'Probe' }) + '\n';
  assert.equal(out, want);
  assert.equal(readFileSync(join(sb.data, 'claude-chat-preferences.md'), 'utf8'), want);
  assert.equal(existsSync(sb.stylePath), false);
});

test('custom rules stay out of the claude.ai chat text', () => {
  const sb = sandbox({ name: 'Probe', custom: ['Always name the branch.'] });
  assert.ok(!sb.run('--chat-prefs').includes('Always name the branch.'));
});

test('drifted config triggers the re-paste nudge', () => {
  const sb = sandbox({ name: 'Probe' });
  sb.run('--chat-prefs');
  // The name never appears in the chat text, so drift a toggle that does.
  writeFileSync(join(sb.data, 'config.json'), JSON.stringify({ name: 'Probe', emdash: false }));
  const out = sb.run('--install');
  assert.ok(out.includes('stale'));
});
