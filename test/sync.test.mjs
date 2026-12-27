/* Functional tests for the carrier sync, run against a sandboxed fake home
 * directory (HOME/USERPROFILE plus CLAUDE_PLUGIN_DATA all point into temp
 * dirs), so the real ~/.claude is never touched. The config lives in the
 * home's askerdo/pc/. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildOutputStyle } from '../lib/builder.js';
import { DEFAULT_CONFIG, pluginRoot, pluginVersion } from '../lib/node-helpers.mjs';
import { childEnv, tempDir } from './helpers/sandbox.mjs';
import { execNode } from './helpers/run-node.mjs';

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
    run: async (...flags) => (await execNode([syncScript, ...flags], {
      env: { ...childEnv(), HOME: home, USERPROFILE: home, CLAUDE_PLUGIN_DATA: plugin },
    })).stdout,
  };
}

test('the hook writes the output style and announces the revision', async () => {
  const sb = sandbox({ name: 'Probe' });
  const out = await sb.run();
  assert.equal(sb.style(), expectedStyle({ name: 'Probe' }));
  assert.ok(out.includes('output style regenerated at rev ' + version), out);
  assert.ok(out.includes('after /clear'), out);
  const again = await sb.run();
  assert.ok(!again.includes('output style regenerated'), again);
  assert.ok(sb.log().includes('created output style rev ' + version), sb.log());
  assert.ok(!sb.log().includes('output style current'), 'a no-op run logs nothing: ' + sb.log());
});

test('a hand edit inside the style file loses to the generator', async () => {
  const sb = sandbox({ name: 'Probe' });
  await sb.run();
  writeFileSync(sb.stylePath, '---\nname: askerdo\n---\n\nmine now\n');
  await sb.run();
  assert.equal(sb.style(), expectedStyle({ name: 'Probe' }));
});

test("a board user's sync takes the options on their profile, and an offline start builds from this PC's copy", async () => {
  const { boardCall } = await import('../lib/board-call.mjs');
  const board = 'file:' + join(tempDir('askerdo-store-'), 'board.db').replace(/\\/g, '/');
  const env = { ASKERDO_BOARD_URL: board };
  await boardCall('profileDefine', { name: 'personal', set: ['contract.weather=off'] }, { env });
  await boardCall('profileAdd', { record: 'default', name: 'personal' }, { env });
  const sb = sandbox({ name: 'Probe', queue: 'text', boardUrl: board, boardToken: 'device-token' });
  await sb.run();
  const saved = JSON.parse(readFileSync(join(sb.data, 'config.json'), 'utf8'));
  assert.deepEqual([saved.weather, saved.boardToken], [false, 'device-token']);
  assert.equal(sb.style(), expectedStyle(saved));
  /* the board out of reach, with no local server: the style still comes from the pulled copy */
  writeFileSync(join(sb.data, 'config.json'), JSON.stringify({ ...saved, boardUrl: 'http://127.0.0.1:9' }));
  await sb.run();
  assert.equal(sb.style(), expectedStyle(saved));
});

test('--install selects the style and keeps every other setting', async () => {
  const sb = sandbox({ name: 'Probe' });
  const before = '{\n  "model": "opus",\n  "env": { "FOO": "bar" }\n}\n';
  writeFileSync(sb.settingsPath, before);
  const out = await sb.run('--install');
  assert.deepEqual(sb.settings(), { model: 'opus', env: { FOO: 'bar' }, outputStyle: 'AskerDo' });
  assert.ok(out.includes('selected the "AskerDo" output style'), out);
  assert.equal(readFileSync(sb.settingsPath + '.bak', 'utf8'), before);
});

test('an unrelated settings.json.bak is never clobbered', async () => {
  const sb = sandbox({ name: 'Probe' });
  writeFileSync(sb.settingsPath, '{"model":"opus"}');
  writeFileSync(sb.settingsPath + '.bak', 'someone else was here');
  const out = await sb.run('--install');
  assert.equal(readFileSync(sb.settingsPath + '.bak', 'utf8'), 'someone else was here');
  assert.equal(readFileSync(sb.settingsPath + '.bak1', 'utf8'), '{"model":"opus"}');
  assert.ok(out.includes('settings.json.bak1'), 'the install line names the backup it took: ' + out);
});

test('unparsable settings.json is left alone', async () => {
  const sb = sandbox({ name: 'Probe' });
  writeFileSync(sb.settingsPath, '{ this is not json');
  const out = await sb.run('--install');
  assert.equal(readFileSync(sb.settingsPath, 'utf8'), '{ this is not json');
  assert.ok(out.includes('not a JSON object'), out);
  assert.equal(existsSync(sb.settingsPath + '.bak'), false);
});

test('no config means no writes at all', async () => {
  const sb = sandbox(null);
  writeFileSync(sb.mdPath, '# Mine\n');
  await sb.run('--install');
  assert.equal(sb.md(), '# Mine\n');
  assert.equal(existsSync(sb.stylePath), false);
  assert.equal(existsSync(sb.settingsPath), false);
});

test('the old plugin data dir moves into pc/ whole and stays as it was; an older session\'s later save there is taken', async () => {
  const sb = sandbox(null);
  /* a sibling of the dir the harness names, as the harness names it inconsistently */
  const sibling = join(sb.home, '.claude', 'plugins', 'data', 'askerdo-askerdo');
  mkdirSync(join(sibling, 'kept'), { recursive: true });
  writeFileSync(join(sibling, 'config.json'), JSON.stringify({ name: 'Probe', weather: false }));
  writeFileSync(join(sibling, 'kept', 'TR-1.md'), 'kept\n');
  const out = await sb.run();
  assert.ok(!out.includes('not configured'), out);
  assert.equal(sb.style(), expectedStyle({ weather: false }));
  assert.equal(readFileSync(join(sb.data, 'kept', 'TR-1.md'), 'utf8'), 'kept\n');
  assert.deepEqual(readdirSync(sibling).sort(), ['config.json', 'kept'], 'the old dir is untouched');
  assert.equal(readdirSync(sb.plugin).length, 0);
  /* this PC changes fold in pc/, then a session on an older copy saves weather in the old dir */
  const pcFile = join(sb.data, 'config.json');
  writeFileSync(pcFile, JSON.stringify({ ...JSON.parse(readFileSync(pcFile, 'utf8')), fold: false }));
  writeFileSync(join(sibling, 'config.json'), JSON.stringify({ name: 'Probe', weather: true }));
  await sb.run();
  assert.equal(sb.style(), expectedStyle({ weather: true, fold: false }));
  /* taken once: pc/ wins again after */
  writeFileSync(pcFile, JSON.stringify({ ...JSON.parse(readFileSync(pcFile, 'utf8')), weather: false }));
  await sb.run();
  assert.equal(sb.style(), expectedStyle({ weather: false, fold: false }));
  /* a marketplace remove and add leaves the app's switch off; the saved on puts it back */
  const known = join(sb.home, '.claude', 'plugins', 'known_marketplaces.json');
  writeFileSync(known, JSON.stringify({ askerdo: { installLocation: 'x' } }));
  writeFileSync(pcFile, JSON.stringify({ ...JSON.parse(readFileSync(pcFile, 'utf8')), pluginUpdates: 'on' }));
  await sb.run();
  assert.equal(JSON.parse(readFileSync(known, 'utf8')).askerdo.autoUpdate, true);
  /* an off the person set in /plugin stays off and becomes the saved answer */
  writeFileSync(known, JSON.stringify({ askerdo: { installLocation: 'x', autoUpdate: false } }));
  await sb.run();
  assert.equal(JSON.parse(readFileSync(known, 'utf8')).askerdo.autoUpdate, false);
  assert.equal(JSON.parse(readFileSync(pcFile, 'utf8')).pluginUpdates, 'off');
});
