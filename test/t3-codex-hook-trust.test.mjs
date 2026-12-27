import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dropTempDir, tempDir } from './helpers/sandbox.mjs';
import { join } from 'node:path';
import test from 'node:test';
import { codexHookTrust } from '../integration/t3/codex-hook-trust.mjs';
import { findCodex } from '../integration/t3/codex-program.mjs';
import { hookArguments } from '../integration/t3/global-hooks.mjs';

const executable = process.platform === 'win32' && process.env.LOCALAPPDATA &&
  join(process.env.LOCALAPPDATA, 'Programs/OpenAI/Codex/bin/codex.exe');
const installed = process.env.ASKERDO_T3_CODEX_TRUST_TEST === '1' && executable && existsSync(executable);

// Every home variable points into the throwaway folder; any network use hits a dead port.
function profile() {
  const scratch = tempDir('askerdo-t3-');
  const root = realpathSync.native(scratch);
  const home = join(root, 'home'), project = join(root, 'project'), tmp = join(root, 'tmp');
  for (const dir of [home, project, tmp, join(project, '.git')]) mkdirSync(dir);
  writeFileSync(join(home, 'config.toml'), [
    'model_provider="askerdo_dead"', 'model="askerdo-none"', 'check_for_update_on_startup=false',
    'cli_auth_credentials_store="file"', '[analytics]', 'enabled=false',
    '[model_providers.askerdo_dead]', 'name="No model"', 'base_url="http://127.0.0.1:1/v1"',
    'wire_api="responses"', 'requires_openai_auth=false', '',
  ].join('\n'));
  const system = 'C:\\Windows\\System32', proxy = 'http://127.0.0.1:1';
  const env = { HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, TEMP: tmp, TMP: tmp,
    SystemRoot: 'C:\\Windows', WinDir: 'C:\\Windows', ComSpec: join(system, 'cmd.exe'), PATH: system,
    HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, NO_PROXY: '127.0.0.1,localhost', OTEL_SDK_DISABLED: 'true' };
  const hooks = list => writeFileSync(join(home, 'hooks.json'), JSON.stringify({ hooks: { PostToolUse:
    list.map(([command, timeout]) => ({ hooks: [{ type: 'command', command, timeout }] })) } }));
  return { root, home, project, env, hooks, clean: () => dropTempDir(scratch) };
}

// Opt in on Windows to run the installed app server against a synthetic home.
test('trust writes only the approved exact user hook and keeps older trust', { skip: !installed, timeout: 120_000 }, async () => {
  const p = profile();
  const OLD = 'node C:\\askerdo\\old-hook.mjs', NEW = 'node C:\\askerdo\\new-hook.mjs', SLOW = 'node C:\\askerdo\\slow.mjs';
  const at = command => ({ executable, home: p.home, project: p.project, command, env: p.env });
  try {
    p.hooks([[OLD, 10], [NEW, 10], [SLOW, 20]]);
    const old = await codexHookTrust(at(OLD));
    assert.equal((await codexHookTrust(at(OLD), old.approval)).applied, true);

    const preview = await codexHookTrust(at(NEW));
    assert.equal(preview.action, 'trust');
    assert.equal(preview.trustStatus, 'untrusted');
    const config = readFileSync(join(p.home, 'config.toml'), 'utf8');
    await assert.rejects(codexHookTrust(at(NEW), 'sha256:' + '0'.repeat(64)), /approval does not match/);
    assert.equal(readFileSync(join(p.home, 'config.toml'), 'utf8'), config);

    const {approved} = hookArguments(['trust','codex',preview.approval]);
    const done = await codexHookTrust(at(NEW), approved);
    assert.equal(done.applied, true);
    assert.equal(done.trustStatus, 'trusted');
    assert.equal((await codexHookTrust(at(OLD))).action, 'unchanged');
    assert.equal((await codexHookTrust(at(NEW))).action, 'unchanged');
    assert.ok(!existsSync(join(p.project, '.codex')));

    const file = join(p.home,'hooks.json');
    const configHooks = JSON.parse(readFileSync(file,'utf8'));
    const finish = {...at('node C:\\askerdo\\review-client.mjs'),event:'stop'};
    configHooks.hooks.Stop = [{hooks:[{type:'command',command:finish.command,timeout:5,statusMessage:'AskerDo finish check'}]}];
    writeFileSync(file,JSON.stringify(configHooks));
    await assert.rejects(codexHookTrust(at(finish.command)));
    const stop = await codexHookTrust(finish);
    assert.equal(stop.eventName,'stop');
    assert.equal((await codexHookTrust(finish,stop.approval)).applied,true);
    assert.equal((await codexHookTrust(at(NEW))).action,'unchanged');

    await assert.rejects(codexHookTrust(at(SLOW)), /not as a user PostToolUse 10s hook/);
    await assert.rejects(codexHookTrust(at('node C:\\askerdo\\absent.mjs')), /not listed/);
    p.hooks([[OLD, 10], [NEW, 10], [SLOW, 20], [NEW, 10]]);
    await assert.rejects(codexHookTrust(at(NEW)), /more than once/);
  } finally { p.clean(); }
});

// npm puts a script on PATH, and the Codex app keeps a copy T3 never starts.
test('setup asks the Codex T3 starts: its setting, then PATH and npm, and says so when it finds none', { skip: process.platform !== 'win32' }, t => {
  const home = realpathSync.native(tempDir('askerdo-t3-', t)), env = {}, put = (path, text = '') => {
    mkdirSync(join(home, path, '..'), { recursive: true });
    writeFileSync(join(home, path), text);
    return join(home, path);
  };
  const found = () => findCodex({ home, env });
  const set = instance => put('.t3/userdata/settings.json', JSON.stringify({ providerInstances: { codex: { driver: 'codex', ...instance } } }));
  const nothing = found();
  assert.equal(nothing.path, '');
  assert.ok(nothing.why && nothing.fix);

  const app = put('AppData/Local/OpenAI/Codex/bin/0123abcd/codex.exe');
  assert.deepEqual([found().path, found().by], [app, 'apart']);
  assert.ok(found().note.includes(app));

  const pkg = 'AppData/Roaming/npm/node_modules/@openai/codex/';
  put('AppData/Roaming/npm/codex.cmd', '@ECHO off\r\nendLocal & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n');
  put(pkg + 'bin/codex.js');
  assert.match(found().fix, /npm install/);
  put(pkg + 'node_modules/@openai/codex-win32-x64/package.json', '{}');
  const npm = put(pkg + 'node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe');
  assert.deepEqual([found().path, found().note], [npm, undefined]);

  const own = put('tools/codex.exe');
  set({ config: { binaryPath: '~/tools/codex.exe' } });
  assert.equal(found().path, own);
  // A script of the user's own is named, never run, and no other Codex stands in for it.
  set({ config: { binaryPath: put('tools/mine.cmd', 'codex.exe %*') } });
  assert.equal(found().path, '');
  assert.ok(found().why.includes('mine.cmd'));

  // On a Mac pnpm leaves a script that names its folder, and T3 starts the program that script would.
  const bin = '.local/bin/node_modules/@openai/codex/', onMac = () => findCodex({ home, env: { PATH: '/usr/bin' }, platform: 'darwin', login: () => '' });
  set({});
  put('.local/bin/codex', '#!/bin/sh\nexec node "$basedir/node_modules/@openai/codex/bin/codex.js" "$@"\n');
  put(bin + 'bin/codex.js');
  assert.equal(onMac().path, '');
  const program = put(bin + 'vendor/aarch64-apple-darwin/bin/codex');
  assert.equal(onMac().path, program);
});
