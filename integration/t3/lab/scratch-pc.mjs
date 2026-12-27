// A scratch Windows profile with no Node on PATH and stand-ins for Codex, for checks that run real package
// files. Nothing of this account is read but the signed T3 program, which is copied.
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardJoinCode } from '../../../lib/board-call.mjs';
import { codexSession } from '../codex-hook-trust.mjs';
import { hookLocations } from '../global-hooks.mjs';
import { watchedPins } from '../release/support-release.mjs';

export const windows = process.env.SystemRoot;
export const t3App = 'AppData/Local/Programs/t3code/T3 Code (Nightly).exe';
export const work = mkdtempSync(join(realpathSync.native(tmpdir()), 'askerdo-pc-'));
export const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
export const json = file => JSON.parse(readFileSync(file, 'utf8'));
export const step = text => console.log('ok  ' + text);

// The part of the Codex app server the setup uses, over the same config.toml and hooks.json.
const codex = String.raw`
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const home = process.env.CODEX_HOME, file = path.join(home, 'config.toml'), hooks = path.join(home, 'hooks.json');
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const source = () => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
function config() {
  const root = {}; let at = root;
  for (const line of source().split(/\r?\n/)) {
    const section = /^\[(.+)\]$/.exec(line), pair = /^([\w-]+) = (.+)$/.exec(line);
    if (section) at = [...section[1].matchAll(/"(?:[^"\\]|\\.)*"|'[^']*'|[\w-]+/g)].map(m => m[0][0] === '"' ? JSON.parse(m[0]) : m[0].replaceAll("'", '')).reduce((o, key) => o[key] ??= {}, root);
    else if (pair) at[pair[1]] = JSON.parse(pair[2]);
  }
  return root;
}
const layer = () => ({ name: { type: 'user', file }, version: sha(source()), config: config() });
function list(cwd) {
  const all = fs.existsSync(hooks) ? JSON.parse(fs.readFileSync(hooks, 'utf8')).hooks : {}, state = config().hooks?.state ?? {}, found = [];
  for (const [event, groups] of Object.entries(all)) groups.forEach((group, i) => (group.hooks ?? []).forEach((hook, j) => {
    const key = [hooks, event.replace(/[a-z](?=[A-Z])/g, '$&_').toLowerCase(), i, j].join(':'), currentHash = 'sha256:' + sha(JSON.stringify(hook));
    found.push({ command: hook.command, source: 'user', sourcePath: hooks, handlerType: 'command', eventName: event[0].toLowerCase() + event.slice(1), async: false,
      timeoutSec: hook.timeout ?? 600, matcher: null, enabled: true, isManaged: false, pluginId: null, environmentId: null, key, currentHash,
      trustStatus: state[key]?.trusted_hash === currentHash ? 'trusted' : 'untrusted' });
  }));
  return { data: [{ cwd, errors: [], hooks: found }] };
}
const calls = { initialize: () => ({}), 'config/read': () => ({ config: config(), layers: [layer()] }), 'hooks/list': p => list(p.cwds[0]),
  'config/value/write': p => {
    if (p.expectedVersion !== layer().version || p.keyPath !== 'hooks.state') throw new Error('stale');
    let text = source();
    for (const [key, value] of Object.entries(p.value)) {
      const head = "[hooks.state.'" + key + "']\n", body = head + 'trusted_hash = ' + JSON.stringify(value.trusted_hash) + '\n', at = text.indexOf(head);
      text = at < 0 ? text + (text && !text.endsWith('\n') ? '\n' : '') + body : text.slice(0, at) + body + text.slice(text.indexOf('\n', at + head.length) + 1);
    }
    fs.writeFileSync(file, text);
    return { status: 'ok', filePath: file };
  } };
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  if (id == null) return;
  let reply; try { reply = { result: calls[method](params) }; } catch (error) { reply = { error: { message: error.message } }; }
  process.stdout.write(JSON.stringify({ id, ...reply }) + '\n');
});
`;

export function profile(name, t3 = join(homedir(), t3App)) {
  const user = join(work, name, 'user'), home = join(work, name, 'pc'), local = join(home, 'AppData', 'Local');
  const root = join(home, '.claude', 'askerdo');
  for (const dir of [user, root, join(work, 'empty'), join(home, 'tmp')]) mkdirSync(dir, { recursive: true });
  mkdirSync(dirname(join(home, t3App)), { recursive: true });
  copyFileSync(t3, join(home, t3App));
  mkdirSync(join(local, 'Programs/OpenAI/Codex/bin'), { recursive: true });
  copyFileSync(process.execPath, join(local, 'Programs/OpenAI/Codex/bin/codex.exe'));
  put(join(home, 'app-server'), codex);
  // A window of PowerShell 7 passes on its module path, whose modules Windows PowerShell finds first and cannot load.
  put(join(home, 'PowerShell/7/Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1'),
    "@{ ModuleVersion='7.0.0.0'; PowerShellVersion='7.0'; GUID='a94c8c7e-9810-47c0-b8af-65089c13a35a'; CmdletsToExport='Get-AuthenticodeSignature' }");
  const env = { SystemRoot: windows, windir: windows, SystemDrive: process.env.SystemDrive, ComSpec: join(windows, 'System32/cmd.exe'), PATHEXT: process.env.PATHEXT,
    PSModulePath: join(home, 'PowerShell/7/Modules'),
    PATH: join(windows, 'System32') + ';' + windows, ProgramFiles: join(work, 'empty'), TEMP: join(home, 'tmp'), TMP: join(home, 'tmp'), USERNAME: process.env.USERNAME,
    USERPROFILE: user, LOCALAPPDATA: local, APPDATA: join(home, 'AppData/Roaming'), ASKERDO_SANDBOX_HOME: home, ASKERDO_ROOT: root };
  const at = hookLocations(home, {});
  mkdirSync(dirname(at['antigravity-t3']), { recursive: true });
  const files = {
    [join(at.codex, 'config.toml')]: '# mine\r\n[mcp_servers.other]\r\ncommand = "keep"',
    [join(at.codex, 'hooks.json')]: '{"hooks":{"PostToolUse":[{"hooks":[{"type":"command","command":"keep"}]}]}}',
    [join(at.antigravity, 'mcp_config.json')]: '{"mcpServers":{"other":{"command":"keep"}}}',
  };
  for (const [file, text] of Object.entries(files)) put(file, text);
  const cmd = join(local, 'AskerDo-T3', 'askerdo-t3.cmd');
  // stopAt ends the setup as a closed window would, once it has printed that text.
  const run = (file, args, code = 0, stopAt) => new Promise((ok, fail) => {
    const child = spawn(env.ComSpec, ['/d', '/s', '/c', '""' + file + '" ' + args + '"'], { cwd: home, env, windowsHide: true, windowsVerbatimArguments: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    let stopped = false;
    for (const out of [child.stdout, child.stderr]) out.setEncoding('utf8').on('data', part => {
      said += part;
      if (stopAt && !stopped && said.includes(stopAt)) { stopped = true; spawnSync(join(windows, 'System32/taskkill.exe'), ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true }); }
    });
    child.once('error', fail);
    // A server the command leaves running can hold the pipe, so its exit decides.
    child.once('exit', got => setTimeout(() => stopped || got === code ? ok(said) : fail(new Error(file + ' ' + args + ' ended with ' + got + '\n' + said)), 200));
  });
  const server = () => { try { const { code, pid } = json(join(root, 'board/local.json')); process.kill(pid, 0); return { dir: fileURLToPath(code), pid }; } catch { return null; } };
  return { home, local, root, env, at, files, cmd, run, server, intact: () => Object.entries(files).every(([file, text]) => readFileSync(file, 'utf8') === text),
    check: async () => JSON.parse(await run(cmd, 'check --json')), version: () => readFileSync(join(local, 'AskerDo-T3/current.txt'), 'utf8').trim() };
}

// Only a program that runs from the scratch folder is ended: a saved id can belong to another one by now.
const stopAll = () => spawnSync(join(windows, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command',
  "Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($env:WORK + '\\') } | Stop-Process -Force"], { env: { ...process.env, WORK: work }, windowsHide: true });
export function finish(failed) {
  stopAll();
  if (failed) console.error('Kept ' + work);
  else rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}

// Half a gigabyte that nothing here writes to is linked where the drive allows.
export function linked(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const [source, target] = [join(from, entry.name), join(to, entry.name)];
    if (entry.isDirectory()) linked(source, target);
    else try { linkSync(source, target); } catch { copyFileSync(source, target); }
  }
}

// Awaited, since the board these commands ask runs in this process.
export const call = (exe, args, cwd, env) => new Promise((ok, fail) => execFile(exe, args, { cwd, env, windowsHide: true, timeout: 120000 }, (error, out, err) =>
  error ? fail(new Error([exe, ...args].join(' ') + '\n' + out + err + error.message)) : ok((out + err).trim())));

// What the real Codex says about AskerDo's hooks: one row for each, with its event and whether it runs unasked.
export async function codexHooks(pc, executable) {
  const { data } = await codexSession({ executable, home: pc.at.codex, project: pc.home, env: pc.env }, ask => ask('hooks/list', { cwds: [pc.home] }));
  return data[0].hooks.filter(hook => /owner-hook|chat-start/.test(hook.command)).map(hook => hook.eventName + ' ' + hook.trustStatus).sort();
}

// AskerDo as a checkout that owns the command, the Claude plugin and the local server, and an older panel T3 already
// trusts. The remote reads this repository's objects and never writes them, and holds the two branches only.
export async function withCopy(pc, { panel, branch, before, to, after, board, device }) {
  const { home, local, env } = pc, base = dirname(home), copy = join(base, 'askerdo'), remote = join(base, 'remote.git'), repository = resolve(import.meta.dirname, '../../..');
  const nodeDir = join(process.env.ProgramFiles, 'nodejs'), node = join(nodeDir, 'node.exe'), launcher = join(pc.root, 'cli.mjs'), plugins = join(home, '.claude/plugins');
  Object.assign(env, { ProgramFiles: process.env.ProgramFiles, PATH: [env.PATH, nodeDir, join(process.env.ProgramFiles, 'Git/cmd')].join(';'),
    HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1,localhost', GIT_CONFIG_NOSYSTEM: '1' });
  const root = join(local, 'AskerDo-T3-Development'), { folder } = json(join(panel, 'installed.json'));
  mkdirSync(root);
  for (const part of ['installed.json', folder, ...Object.values(watchedPins(join(panel, folder))).map(digest => join('native', digest))])
    cpSync(join(panel, part), join(root, part), { recursive: true });
  put(join(home, '.t3/userdata/desktop-settings.json'), JSON.stringify({ customFrontend: { directory: join(root, folder) } }));

  const git = (...args) => call('git', args, copy, env), at = (...args) => call('git', args, home, env);
  await at('init', '-q', '--bare', remote);
  put(join(remote, 'objects/info/alternates'), resolve(repository, await at('-C', repository, 'rev-parse', '--git-path', 'objects')).replaceAll('\\', '/') + '\n');
  for (const [name, commit] of [[branch, before], [to, after]]) await at('--git-dir', remote, 'update-ref', 'refs/heads/' + name, await at('-C', repository, 'rev-parse', commit));
  // The remote is as that PC last saw it: its copy has not fetched since.
  await at('clone', '-q', '-c', 'core.autocrlf=false', '--branch', branch, '--single-branch', remote, copy);
  await git('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
  const kept = [launcher, join(plugins, 'known_marketplaces.json'), join(plugins, 'installed_plugins.json'), join(home, '.claude/settings.json')];
  put(kept[1], JSON.stringify({ askerdo: { source: { source: 'directory', path: copy }, installLocation: copy } }));
  put(kept[2], JSON.stringify({ version: 2, plugins: { 'askerdo@askerdo': [{ scope: 'user', installPath: join(plugins, 'cache/askerdo/askerdo/0.9.4'), version: '0.9.4' }] } }));
  put(kept[3], JSON.stringify({ enabledPlugins: { 'askerdo@askerdo': true } }));
  const { code } = await boardJoinCode(device, { url: board.url, token: board.token });
  console.log(await call(node, [join(copy, 'bin/askerdo.mjs'), 'join', board.url, code, '--device', device], home, env));
  const askerdo = (...args) => call(node, [launcher, ...args], home, env), claudeStart = () => call(node, [join(copy, 'hooks/sync.mjs')], home, env);
  await claudeStart();
  console.log((await askerdo('board')).replace(/https?:\S+/g, '<address>'));
  assert.ok(pc.server().dir.toLowerCase().startsWith(copy.toLowerCase()) && readFileSync(launcher, 'utf8').includes('/askerdo/'));
  return { panelRoot: root, folder, copy, git, node, askerdo, claudeStart, bytes: () => kept.map(file => readFileSync(file, 'utf8')),
    // This server runs on the PC's own Node, so it is ended by its id, and only from this folder.
    stopServer() { const runs = pc.server(); if (runs?.dir.toLowerCase().startsWith(work.toLowerCase())) process.kill(runs.pid); } };
}
