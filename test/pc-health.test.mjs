/* the diagnosis names each problem a person hits after an update, with its fix. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runsInCaller } from '../lib/cli-commands.mjs';
import { healthText, pcHealth, plainHealth } from '../lib/pc-health.mjs';
import { runScript } from '../lib/mod-scripts.mjs';
import { statusModel } from '../lib/mod-core.mjs';
import { pluginUpdates, setPluginUpdates } from '../lib/plugin-updates.mjs';
import { PROTOCOL } from '../server/paths.mjs';
import { tempDir } from './helpers/sandbox.mjs';

const healthy = {
  env: { ASKERDO_BOARD_URL: 'http://board.test:8080', ASKERDO_BOARD_TOKEN: 't' }, platform: 'win32',
  root: '/store', config: { queue: 'hub', boardUrl: 'http://board.test:8080' }, version: '0.8.13', needs: () => '0.8.13', replaced: false, device: 'pc-two',
  exists: () => true, identity: () => ({ port: 17435, secret: 's' }), place: () => null,
  health: async () => ({ ok: true, version: '0.8.13' }), token: async () => 'ok',
  ping: async () => ({ listening: true, mine: true, version: '0.8.13', tray: 'up' }), checkout: () => null, claude: () => true,
};

test('the diagnosis names each problem with its fix, and none on a healthy PC', async (t) => {
  const rows = [
    { name: 'healthy', over: {}, keys: [] },
    { name: 'no config', over: { env: {}, config: null, exists: () => false }, keys: ['config'], fix: /configure.*join-code --device <board name>.*pc-two only if/ },
    { name: 'board unreachable', over: { health: async () => null }, keys: ['board'], fix: /reachable/ },
    { name: 'board hosted here down', over: { health: async () => null, hosted: () => true }, keys: ['board'], command: 'board' },
    { name: 'token unknown', over: { token: async () => 'denied' }, keys: ['board'], fix: /join-code --device <board name>.*node "[^"]*cli\.mjs" join .*--device <board name>/ },
    /* a board on a newer protocol refuses every call: this PC updates, its press copying the command */
    { name: 'board on a newer protocol', over: { health: async () => ({ ok: true, protocol: PROTOCOL + 1, version: '0.8.13' }) }, keys: ['board'], fix: /plugin update/, copy: /plugin update/ },
    /* an update that did not take; an old board with no commit fails nothing */
    { name: 'board on an older shipped commit', over: { shipped: () => [{ commit: '86b0d444' }, { commit: '2c5a27a0' }], health: async () => ({ ok: true, version: '0.8.13', commit: '2c5a27a0' }) }, keys: ['board'], fix: /update again/ },
    { name: 'board with no commit', over: { shipped: () => [{ commit: '86b0d444' }] }, keys: [] },
    { name: 'older local server', over: { ping: async () => ({ listening: true, mine: true, version: undefined }) }, keys: ['server'], command: 'board --restart' },
    { name: 'port held', over: { ping: async () => ({ listening: true, mine: false }) }, keys: ['server'], fix: /port 17435/ },
    /* a server too slow to answer the ping is busy, not another program */
    { name: 'server busy', over: { ping: async () => ({ listening: true, mine: false, busy: true }) }, keys: ['server'], command: 'board --restart' },
    { name: 'tray closed', over: { ping: async () => ({ listening: true, mine: true, version: '0.8.13', tray: 'closed' }) }, keys: ['tray'], command: 'board' },
    { name: 'tray exe missing', over: { exists: (f) => !/tray/.test(f), ping: async () => ({ listening: true, mine: true, version: '0.8.13', tray: 'down' }) }, keys: ['tray'], fix: /plugin update/ },
    { name: 'sandbox seam, no tray', over: { env: { ...healthy.env, ASKERDO_SANDBOX_HOME: '/sb' }, ping: async () => ({ listening: true, mine: true, version: '0.8.13', tray: 'down' }) }, keys: [] },
    { name: 'tray switched off', over: { ping: async () => ({ listening: true, mine: true, version: '0.8.13', tray: 'off' }) }, keys: [] },
    /* a Mac's words, and nothing about a program its copy does not carry */
    { name: 'Mac, no menu bar program', over: { platform: 'darwin', login: () => '', exists: (f) => !/askerdo-tray$/.test(f), ping: async () => ({ listening: true, mine: true, version: '0.8.13', tray: 'down' }) }, keys: [] },
    { name: 'Mac, no login item and the app exited', over: { platform: 'darwin', login: () => 'there is no login item', ping: async () => ({ listening: true, mine: true, version: '0.8.13', tray: 'closed' }) }, keys: ['login', 'tray'], command: 'board --restart' },
    { name: 'Mac, no config', over: { platform: 'darwin', env: {}, config: null, exists: () => false }, keys: ['config'], fix: /configure/ },
    { name: 'older session saved in the old folder', over: { place: () => ({ says: 'saved', fix: 'start a new session' }) }, keys: ['settings'], fix: /new session/ },
    { name: 'checkout behind its upstream', over: { checkout: async () => ({ behind: 2, upstream: 'origin/main', remote: 'origin', branch: 'main', dir: '/repo' }) }, keys: ['checkout'], fix: /pull --ff-only/, copy: /pull --ff-only/ },
    { name: 'destination paused by its failure', over: { paused: () => [{ id: 'd-0a1b2c', name: 'Phone', kind: 'pushover', reason: 'HTTP 400' }] }, keys: ['destinations'], command: 'notify test d-0a1b2c' },
    { name: 'replaced copy', over: { replaced: true, ping: async () => ({ listening: true, mine: true, version: '0.8.14' }) }, keys: ['copy'], fix: /new session/ },
    { name: 'damaged settings', over: { env: {}, config: { queue: 'text' }, saved: { file: '/pc/config.json', fault: 'damaged' } }, keys: ['config'], fix: /repair that file.*join-code --device <board name>/ },
  ];
  for (const row of rows) {
    const r = await pcHealth({ ...healthy, ...row.over });
    assert.deepEqual(r.problems.map((p) => p.key), row.keys, row.name);
    assert.equal(r.ok, !row.keys.length, row.name);
    /* the short list of a T3 package PC leaves no problem out */
    for (const p of r.problems) assert.ok(plainHealth(r, 'check').toLowerCase().includes(p.says.toLowerCase()), row.name);
    if (row.over.platform === 'darwin') assert.doesNotMatch(JSON.stringify(r).replace('listed under This PC', ''), /\bthis PC\b/i, row.name);
    if (row.fix) assert.match(r.problems[0].fix, row.fix, row.name);
    if (row.command) assert.equal(r.problems[0].command, row.command, row.name);
    if (row.copy) assert.match(r.problems[0].copy, row.copy, row.name);
  }
  /* a PC with no Claude is never told to start a session or update the plugin */
  const alone = { claude: () => false, carrier: () => ({ session: 's-old', at: 1 }) };
  const past = (n) => ({ behind: 2, ahead: n, upstream: 'origin/main', remote: 'origin', branch: 'main', dir: '/repo' });
  for (const over of [{ replaced: true }, { checkout: async () => past(0) }, { checkout: async () => past(1) },
    { place: () => ({ says: 'saved', fix: 'start a new session', alone: 'copy it' }) },
    rows.find((r) => /newer protocol/.test(r.name)).over, rows.find((r) => /exe missing/.test(r.name)).over]) {
    const r = await pcHealth({ ...healthy, ...alone, ...over });
    assert.equal(r.problems.length, 1, JSON.stringify(r.problems));
    assert.doesNotMatch(JSON.stringify(r.problems), /new session|plugin update|askerdo:|run askerdo /);
  }
  /* nothing makes the daily copy of a board hosted here without Claude, so its age is a note */
  const aged = async (day) => (await pcHealth({ ...healthy, ...alone, hosted: () => true, backup: () => day && { day, file: '/b.db' } })).checks.find((c) => c.key === 'backup');
  for (const day of [null, '2020-01-02']) assert.ok((await aged(day)).note);
  assert.ok(!(await aged(new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10))).note);
  /* the status row's chip says where the fix is: a refused protocol fixed here reads apart from a board fault */
  const chip = async (over) => statusModel({ health: (await pcHealth({ ...healthy, ...over })).problems[0] }).segments.find((s) => s.key === 'health').pic.label;
  const here = await chip(rows.find((r) => /newer protocol/.test(r.name)).over);
  const away = await chip(rows.find((r) => /unreachable/.test(r.name)).over);
  assert.notEqual(here, away);
  assert.equal(await chip({ health: async () => ({ ok: true, protocol: PROTOCOL - 1, version: '0.8.13' }) }), away);
  /* a session's prompt with no carrier section, as the mod's script marks it, is named until a prompt carries it again */
  const env = { ...healthy.env, ASKERDO_SANDBOX_HOME: tempDir('askerdo-pc-health-', t) };
  assert.equal((await runScript({ argv: ['mod-carrier', 'missing', '--session', 's-1'], env })).code, 0);
  const marked = await pcHealth({ ...healthy, env });
  assert.deepEqual(marked.problems.map((p) => p.key), ['prompt']);
  assert.match(healthText(marked), /context_management.*s-1/);
  /* the prompt hooks off is a note naming the session, no problem, so status exits 0 and the band draws nothing */
  await runScript({ argv: ['mod-carrier', 'off', '--session', 's-3'], env });
  const off = await pcHealth({ ...healthy, env });
  assert.deepEqual([off.ok, off.checks.filter((c) => c.note).map((c) => c.key)], [true, ['prompt']]);
  assert.match(healthText(off), /^NOTE +prompt: .*s-3/m);
  await runScript({ argv: ['mod-carrier', 'seen', '--session', 's-2'], env });
  assert.equal((await pcHealth({ ...healthy, env })).ok, true);
  /* through the local route the copy check would read the server's copy, not the caller's */
  assert.ok(runsInCaller(['status']), 'status runs in the caller');
});

/* configure's yes sets the app's switch, keeping everything else in both files */
test('turning on auto-update merges into the app files and keeps every other key', (t) => {
  const claude = tempDir('askerdo-pc-health-', t);
  mkdirSync(join(claude, 'plugins'));
  const known = join(claude, 'plugins', 'known_marketplaces.json');
  const settings = join(claude, 'settings.json');
  writeFileSync(known, JSON.stringify({ askerdo: { source: { source: 'github', repo: 'ToxMox/askerdo' }, installLocation: 'x' }, other: { autoUpdate: false } }));
  writeFileSync(settings, JSON.stringify({ outputStyle: 'askerdo', extraKnownMarketplaces: { askerdo: { source: { source: 'github', repo: 'ToxMox/askerdo' }, autoUpdate: false } } }));
  const opts = { env: {}, claude, name: 'askerdo' };
  assert.equal(pluginUpdates(opts).on, false);
  assert.equal(setPluginUpdates(true, opts).ok, true);
  assert.equal(pluginUpdates(opts).on, true);
  /* a PC whose app config lives in CLAUDE_CONFIG_DIR is read there */
  assert.equal(pluginUpdates({ env: { CLAUDE_CONFIG_DIR: claude }, name: 'askerdo' }).on, true);
  const k = JSON.parse(readFileSync(known, 'utf8'));
  assert.deepEqual(k.other, { autoUpdate: false });
  assert.equal(k.askerdo.installLocation, 'x');
  const s = JSON.parse(readFileSync(settings, 'utf8'));
  assert.equal(s.outputStyle, 'askerdo');
  assert.equal(s.extraKnownMarketplaces.askerdo.source.repo, 'ToxMox/askerdo');
  assert.equal(s.extraKnownMarketplaces.askerdo.autoUpdate, true);
});
