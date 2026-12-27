// One setup for every project on this PC. Codex and Antigravity get the tools
// and hooks in their own user settings. Claude keeps its user plugin, which
// already supplies both, so nothing is registered there.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { isDeepStrictEqual } from 'node:util';
import { serverCopy } from '../../lib/board-ensure.mjs';
import { launcherTarget, sharedCli } from '../../lib/launcher.mjs';
import { dataDir, loadConfig, storeRoot } from '../../lib/node-helpers.mjs';
import { packageHome, packageLauncher, packageNode, programFiles } from '../../lib/places.mjs';
import { checkoutOf, normDir } from '../../lib/project-id.mjs';
import { readMap } from '../../lib/project-map.mjs';
import { setLeftOut } from '../../lib/t3-project.mjs';
import { codexHookTrust, codexSession } from './codex-hook-trust.mjs';
import { codexLine, findCodex, hasAntigravity } from './codex-program.mjs';
import { claudeCopy, claudeHooks, events, hookHealth, setupLocations, userHook } from './global-hooks.mjs';
import { fromPackage, hookNode, typedCommand } from './hook-node.mjs';
import { EARLIER_TOOLS, projectHook } from './project-hooks.mjs';
import { unavailable } from './project-tool.mjs';
import { packageTools, plannedTools } from './release/tools.mjs';
import { refreshStartText } from './start-text.mjs';
import { wordsFor } from './system-words.mjs';

const its = wordsFor(process.platform);
const check = (ok, why) => { if (!ok) throw new Error(why); };
const sha = data => createHash('sha256').update(data).digest('hex');
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const isDir = path => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
const plugin = 'askerdo@askerdo';
const LIMIT = 16 * 1024 * 1024;
const hookName = target => target.endsWith('-start') ? 'thread start hook' : { 'codex-prompt':'rules hook', 'codex-compact':'rules after a compaction hook' }[target] ?? 'hook';
// Codex reviews each hook apart.
const trusts = ['codex', 'codex-prompt', 'codex-start', 'codex-compact'].map(target => [target, events[target]]);
// T3 keeps the command under transport, Codex and Antigravity in the entry itself.
const ours = entry => [entry?.args, entry?.transport?.args].some(args => Array.isArray(args) &&
  args.some(arg => /[\\/]integration[\\/]t3[\\/]style-server\.mjs$/.test(arg)));

const names = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', t3: 'T3' };
const targetNames = { codex: 'Codex', 'codex-start': 'new Codex threads', 'codex-prompt': 'the rules of Codex threads', 'codex-compact': 'the rules after a Codex compaction', antigravity: 'Antigravity', 'antigravity-t3': 'Antigravity in T3',
  'antigravity-start': 'new Antigravity threads in T3' };

function read(path) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return null;
  check(info.isFile() && info.nlink === 1 && info.size < LIMIT, 'Expected a regular settings file: ' + path);
  return readFileSync(path);
}
const text = (path, bytes) => {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new Error('Cannot read ' + path + '. No changes made there.'); }
};
const mark = path => { const bytes = read(path); return bytes && sha(bytes); };

// Replace a settings file only if it is still the one that was reviewed.
function write(path, before, next) {
  const same = () => { const now = read(path); return before === null ? now === null : now !== null && now.equals(before); };
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = join(dirname(path), '.askerdo-' + randomUUID() + '.tmp');
  if (next !== null) writeFileSync(temp, next, { flag: 'wx', mode: 0o600 });
  try {
    check(same(), path + ' changed while it was being edited. Review it again.');
    if (next !== null) renameSync(temp, path);
    else if (before !== null) unlinkSync(path);
  } finally { if (existsSync(temp)) unlinkSync(temp); }
}

function json(path, source) {
  const body = (source ?? '').replace(/^\uFEFF/, '');
  if (!body.trim()) return {};
  let value;
  try { value = JSON.parse(body); } catch { /* handled below */ }
  check(object(value), 'Cannot parse ' + path + '. No changes made there.');
  return value;
}
const jsonText = value => Object.keys(value).length ? JSON.stringify(value, null, 2) + '\n' : null;

// The askerdo tables of a Codex config, as whole lines. Everything else stays byte for byte.
const askerdoTable = /^\s*\[\s*(?:mcp_servers|"mcp_servers"|'mcp_servers')\s*\.\s*(?:askerdo|"askerdo"|'askerdo')\s*[.\]]/;
function tables(source) {
  const own = [], rest = [];
  let inside = false, section = '', loose = [];
  for (const line of source.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    if (/^\s*\[/.test(line)) { inside = askerdoTable.test(line); section = line.trim(); }
    // A comment after the last own line belongs to whatever comes next.
    else if (inside && /^\s*(?:#|$)/.test(line)) { loose.push(line); continue; }
    if (!inside && (/^\s*(?:mcp_servers|"mcp_servers"|'mcp_servers')\s*=/.test(line) || (/mcp_servers/.test(line) && /askerdo["']?\s*[.=]/.test(line)) ||
        (/^\[\s*["']?mcp_servers["']?\s*\]/.test(section) && /^\s*["']?askerdo["']?\s*[.=]/.test(line))))
      throw new Error('Codex has its MCP servers in a form this setup does not edit.');
    (inside ? own : rest).push(...loose, line);
    loose = [];
  }
  rest.push(...loose);
  return { own: own.join(''), rest: rest.join('') };
}
// Codex keeps its trust in a hook under the hook's file, its event as post_tool_use, and its place there.
function trustedAs(path, source) {
  const { hooks } = json(path, source), named = event => event.replace(/[a-z](?=[A-Z])/g, '$&_');
  return codexParts.map(([, event, own]) => [event, (hooks?.[event] ?? []).findIndex(own)])
    .filter(([, at]) => at >= 0).map(([event, at]) => (path + ':' + named(event) + ':' + at + ':').toLowerCase());
}
function withoutTrust(source, keys) {
  let inside = false;
  const left = (source.match(/[^\n]*\n|[^\n]+$/g) ?? []).filter(line => {
    if (/^\s*\[/.test(line)) {
      const [, quoted, plain] = /^\s*\[hooks\.state\.(?:(".+")|'(.+)')\]\s*$/.exec(line) ?? [];
      let name = plain ?? '';
      if (quoted) try { name = JSON.parse(quoted); } catch { /* not a key Codex wrote for a hook */ }
      inside = keys.some(own => name.toLowerCase().startsWith(own));
    } else if (/^\s*#/.test(line)) return true;
    return !inside;
  }).join('');
  // Codex wrote this heading for them.
  return left === source || left.includes('[hooks.state.') ? left : left.replace(/^\[hooks\.state\]\r?\n\s*(?=\[|#|$(?![^]))/m, '');
}
// Codex starts a tool process without its own environment, so the chat's id is named. Antigravity passes it as it is.
// Codex's own id is there only when a chat's shell started that Codex, which then serves no T3 chat.
const PASSED = ['T3CODE_THREAD_ID', 'CODEX_THREAD_ID'];
export const toml = server => '[mcp_servers.askerdo]\ncommand = ' + JSON.stringify(server.command) + '\nargs = ' + JSON.stringify(server.args) + '\nenv_vars = ' + JSON.stringify(PASSED) + '\n';
function tomlServer(own) {
  const value = key => { try { return JSON.parse(new RegExp('^' + key + ' = (.+?)\\r?$', 'm').exec(own)?.[1]); } catch { return undefined; } };
  return own ? { command: value('command'), args: value('args'), passed: value('env_vars') } : undefined;
}

// AskerDo's own part of each kind of file, read and put back without touching the rest.
const holds = file => value => JSON.stringify(value ?? null).toLowerCase().includes(file);
// The key a part is saved under, its event and its mark. The later of two in one list comes first, so both can go whole.
const owner = holds('owner-hook.mjs');
const codexParts = [['PostToolUse', 'PostToolUse', owner], ['UserPromptSubmit', 'UserPromptSubmit', owner],
  ['compact', 'SessionStart', owner], ['SessionStart', 'SessionStart', holds('chat-start.mjs')]];
const codexKeys = { codex: 'PostToolUse', 'codex-prompt': 'UserPromptSubmit', 'codex-compact': 'compact', 'codex-start': 'SessionStart' };
const picked = entries => { const found = entries.filter(([, value]) => value !== undefined); return found.length ? Object.fromEntries(found) : undefined; };
const kinds = {
  toml: {
    get: (path, source) => tables(source ?? '').own || undefined,
    set(path, source, part) {
      const eol = /\r\n/.test(source ?? '') ? '\r\n' : '\n';
      const { own, rest } = tables(source ?? '');
      if (part === undefined) return own ? rest || null : source;
      const block = part.replace(/\r?\n/g, eol);
      return own && source.includes(own) ? source.replace(own, () => block) : rest + (rest && !rest.endsWith('\n') ? eol : '') + (rest ? eol : '') + block;
    },
  },
  servers: {
    get: (path, source) => json(path, source).mcpServers?.askerdo,
    set(path, source, part) {
      const value = json(path, source);
      check(value.mcpServers === undefined || object(value.mcpServers), 'Unsupported layout in ' + path);
      value.mcpServers = { ...value.mcpServers };
      if (part === undefined) delete value.mcpServers.askerdo; else value.mcpServers.askerdo = part;
      if (!Object.keys(value.mcpServers).length) delete value.mcpServers;
      return jsonText(value);
    },
  },
  codexHook: {
    get(path, source) {
      const { hooks } = json(path, source);
      return picked(codexParts.map(([key, event, own]) => [key, hooks?.[event]?.find(own)]));
    },
    set(path, source, part) {
      const value = json(path, source), hooks = { ...value.hooks };
      for (const [key, event, own] of codexParts) {
        const list = [...hooks[event] ?? []], at = list.findIndex(own), next = part?.[key];
        // Codex keys trust by position. Later handlers keep their slots.
        if (at >= 0 && !next && at === list.length - 1) list.pop();
        else if (at >= 0) list[at] = next ?? { hooks: [] };
        else if (next) list.push(next);
        else continue;
        if (list.length) hooks[event] = list; else delete hooks[event];
      }
      const { hooks: _, ...rest } = value;
      return jsonText(Object.keys(hooks).length ? { ...value, hooks } : rest);
    },
  },
  antigravityHook: {
    get(path, source) {
      const value = json(path, source);
      return picked(['askerdo', 'askerdo-start'].map(name => [name, value[name]]));
    },
    set(path, source, part) {
      const { askerdo, 'askerdo-start': start, ...value } = json(path, source);
      return jsonText({ ...value, ...part });
    },
  },
  // T3 keeps a server for all projects and one list per project.
  t3: {
    get(path, source) {
      const value = json(path, source), found = {};
      if (ours(value.mcpServers?.askerdo)) found[''] = value.mcpServers.askerdo;
      for (const [id, entry] of Object.entries(value.projectSettingsOverrides ?? {}))
        if (ours(entry?.mcpServers?.askerdo)) found[id] = entry.mcpServers.askerdo;
      return Object.keys(found).length ? found : undefined;
    },
    set(path, source, part = {}) {
      const value = json(path, source), had = this.get(path, source) ?? {};
      for (const id of new Set([...Object.keys(had), ...Object.keys(part)])) {
        const owner = id ? (value.projectSettingsOverrides ??= {})[id] ??= {} : value;
        owner.mcpServers = { ...owner.mcpServers };
        if (part[id]) owner.mcpServers.askerdo ??= part[id]; else delete owner.mcpServers.askerdo;
      }
      return JSON.stringify(value, null, 2) + (source.endsWith('\n') ? '\n' : '');
    },
  },
};

// Folders of the projects T3 lists, for their names and their own hook copies. Best effort and read only.
async function t3Projects(home) {
  for (const name of ['statev2.sqlite', 'state.sqlite']) {
    const file = join(home, '.t3', 'userdata', name);
    if (!existsSync(file)) continue;
    try {
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(file, { readOnly: true });
      try { return db.prepare('SELECT project_id AS id, title, workspace_root AS folder FROM projection_projects WHERE deleted_at IS NULL').all(); }
      finally { db.close(); }
    } catch { /* another T3 version: the project map still names the folders */ }
  }
  return [];
}

export function place(base = process.env, project = process.cwd()) {
  const { locations, home, env } = setupLocations(base);
  // Settings the package wrote name its own Node, which is there whether or not this PC has another.
  const node = fromPackage() ? packageNode(programFiles()) : process.execPath;
  const codex = findCodex({ home, env, codexHome: locations.codex });
  return { locations, home, env, project, node, by: fromPackage() ? 'package' : 'checkout', codex, executable: codex.path,
    route: join(storeRoot(undefined, base), 'board', 'local.json'), projects: Object.values(readMap(dataDir(base))), trust: codexHookTrust,
    codexConfig: target => codexSession(target, call => call('config/read', { cwd: target.project })) };
}

const toolStore = at => join(at.locations.directory, 'project-tools');
const recordFile = at => join(at.locations.directory, 'setup.json');
const toolOptions = at => ({ board: at.route, continuity: true, checkpoints: true, project: at.route, connect: at.route, node: at.node });
const files = at => ({
  codexConfig: join(at.locations.codex, 'config.toml'),
  antigravityServers: join(at.locations.antigravity, 'mcp_config.json'),
  t3: join(at.home, '.t3', 'userdata', 'settings.json'),
});

function record(at) {
  const bytes = read(recordFile(at));
  if (!bytes) return { version: 1, files: [] };
  const value = json(recordFile(at), bytes.toString('utf8'));
  check(value.version === 1 && Array.isArray(value.files), 'Cannot read the setup record ' + recordFile(at));
  return value;
}
// Who set this PC up: 'package', 'checkout' or null. A second copy would undo the first one's entries.
export const setupOwner = at => { const saved = record(at); return saved.files.length ? saved.by ?? 'checkout' : null; };
// The command to type for this setup, whole for a package: its folder is not on PATH.
const typed = by => by === 'package' ? typedCommand(packageLauncher(programFiles() ?? '')) : 'askerdo';
const setupCommand = by => typed(by) + (by === 'package' ? ' setup' : ' t3 setup');
const elsewhere = { package: 'The AskerDo package set this ' + its.pc + ' up. Run the newer package file, or ' + its.command + ' setup.',
  checkout: 'Another AskerDo copy set this ' + its.pc + ' up. Run askerdo t3 undo from it first.' };

async function plan(at) {
  const { locations, project } = at, path = files(at);
  const server = plannedTools(toolStore(at), toolOptions(at));
  const changes = [], kept = [], waiting = [], providers = {}, targets = [], fresh = hasAntigravity(at);
  const attempt = (provider, what, make) => {
    try { const change = make(); if (change) changes.push({ provider, what, ...change }); return true; }
    catch (error) { kept.push({ provider, what, why: error.message }); return false; }
  };
  const tools = (kind, file, part) => () => {
    const bytes = read(file), source = bytes && text(file, bytes), had = kinds[kind].get(file, source);
    const old = kind === 'toml' ? tomlServer(had) : had;
    check(had === undefined || ours(old), 'Another MCP server named askerdo is registered in ' + file + '. It stays as it is.');
    const passes = kind !== 'toml' || PASSED.every(name => old?.passed?.includes(name));
    if (old && old.command === server.command && isDeepStrictEqual(old.args, server.args) && passes) return;
    // Codex keeps per tool approvals beside the entry. Only the command, its arguments and what it is passed are replaced.
    const passed = 'env_vars = ' + JSON.stringify([...new Set([...old?.passed ?? [], ...PASSED])]);
    const next = kind === 'toml' && had ? (/^env_vars = /m.test(had) ? had : had.replace(/^args = .*$/m, line => line + '\nenv_vars = []'))
      .replace(/^command = .*$/m, () => 'command = ' + JSON.stringify(server.command))
      .replace(/^args = .*$/m, () => 'args = ' + JSON.stringify(server.args)).replace(/^env_vars = .*$/m, () => passed) : kind === 'servers' && had ? { ...had, ...server } : part;
    return { action: had === undefined ? 'add' : 'update', kind, path: file, entry: next, before: bytes && sha(bytes) };
  };
  const hook = async (provider, target) => {
    const kind = provider === 'codex' ? 'codexHook' : 'antigravityHook';
    try {
      const state = hookHealth(locations, project).user[target];
      check(state !== 'unverified', 'Another or modified hook is present in ' + locations[target] + '. It stays as it is.');
      check(at.hooksRun ?? (!['win32', 'darwin'].includes(process.platform) || existsSync(hookNode())), at.by === 'package'
        ? 'A hook command cannot hold the path ' + at.node + (process.platform === 'darwin' ? '.' : ', and Windows has no short name for it.') : 'There is no Node 26 on this ' + its.pc + ' that a hook can run.');
      const review = await userHook({ locations, project, provider: target, action: state === 'absent' ? 'install' : 'update', fresh });
      targets.push(target);
      // Codex runs no hook it does not trust, so with no Codex to trust the new entry the earlier one stays.
      if (provider === 'codex' && review.action === 'update' && !existsSync(at.executable)) {
        changes.push({ provider, what: hookName(target), action: 'manual', command: review.entry.hooks[0].command });
        return;
      }
      if (review.action !== 'unchanged' || state === 'damaged') changes.push({ provider, what: hookName(target), action: review.action === 'install' ? 'add' : 'update', target,
        kind, path: review.path, entry: review.entry, approval: review.approval });
      return review;
    } catch (error) { kept.push({ provider, what: hookName(target), why: error.message }); }
  };

  const claude = claudeHooks(locations.claude, project);
  providers.claude = claude === 'user-plugin' || claude === 'project-disabled' ? 'plugin' : claude;
  // A provider T3 can start is set up before its first thread too, so nobody has to come back for it.
  if (isDir(locations.codex) || at.codex?.path && at.codex.by !== 'apart') {
    providers.codex = attempt('codex', 'tools', tools('toml', path.codexConfig, toml(server))) ? 'ready' : 'kept';
    for (const [target, event] of trusts) {
      const review = await hook('codex', target);
      if (!review) continue;
      const command = review.entry.hooks[0].command;
      let trusted = false;
      if (review.action === 'unchanged' && existsSync(at.executable)) try {
        trusted = (await at.trust({ executable: at.executable, home: locations.codex, project, command, event, env: at.codexEnv })).action === 'unchanged';
      } catch { /* reviewed again after the hook is in place */ }
      if (!trusted) changes.push(existsSync(at.executable) ? { provider: 'codex', what: 'trust', action: 'trust', kind: 'toml', path: path.codexConfig, command, event, hook: target }
        : { provider: 'codex', what: 'trust', action: 'manual', command });
    }
  } else {
    providers.codex = 'absent';
    if (at.codex?.path) waiting.push({ provider: 'codex', problem: 'Codex is on this ' + its.pc + ' but has no settings yet, so its threads do not have AskerDo.', fix: 'Open one Codex thread in T3' });
  }
  // T3 runs Antigravity in a profile of its own and copies the user's tools into it at each start, so either folder will do.
  const inT3 = fresh || isDir(dirname(locations['antigravity-t3']));
  if (inT3 || isDir(dirname(locations.antigravity))) {
    providers.antigravity = attempt('antigravity', 'tools', tools('servers', path.antigravityServers, server)) ? 'ready' : 'kept';
    await hook('antigravity', 'antigravity');
  } else providers.antigravity = 'absent';
  if (inT3) for (const target of ['antigravity-t3', 'antigravity-start']) await hook('antigravity', target);
  else if (providers.antigravity !== 'absent') waiting.push({ provider: 'antigravity', fix: 'Open one Antigravity thread in T3',
    problem: 'T3 has not started Antigravity on this ' + its.pc + ' yet, so its threads do not have your rules and answers.' });

  // Older entries for single projects, removed only once their replacement is confirmed.
  const listed = await t3Projects(at.home), named = id => listed.find(row => row.id === id)?.title ?? id;
  try {
    const bytes = read(path.t3), found = bytes && kinds.t3.get(path.t3, text(path.t3, bytes));
    if (found) changes.push({ provider: 't3', what: 'old tools', action: 'retire', kind: 't3', path: path.t3, projects: Object.keys(found).map(id => id ? named(id) : 'all projects'), entry: found });
  } catch (error) { kept.push({ provider: 't3', what: 'old tools', why: error.message }); }
  const folders = new Map([...listed.map(row => row.folder), ...at.projects, project].filter(f => typeof f === 'string' && isAbsolute(f) && isDir(f)).map(f => [normDir(f), resolve(f)]));
  for (const folder of folders.values()) for (const [provider, target, dir] of [['codex', 'codex', '.codex'], ['antigravity', 'antigravity', '.agents']]) {
    if (normDir(join(folder, dir)) === normDir(locations[target]) || !existsSync(join(folder, dir, 'hooks.json'))) continue;
    try {
      const old = projectHook({ directory: locations.directory, provider, project: folder, remove: true });
      if (old.action === 'remove') changes.push({ provider, what: 'old hook', action: 'retire', target, kind: provider === 'codex' ? 'codexHook' : 'antigravityHook', path: old.path, project: folder, entry: old.entry, approval: old.approval });
    } catch (error) { kept.push({ provider, what: 'old hook', why: join(folder, dir, 'hooks.json') + ': ' + error.message }); }
  }
  return { server, providers, targets, changes, kept, waiting, approval: changes.some(c => c.action !== 'manual') ? sha(JSON.stringify([server, changes])) : null };
}

// Run the registered command as a provider would and ask it about the folder.
function answers(server, cwd, start = spawn) {
  return new Promise(done => {
    const child = start(server.command, server.args, { cwd, windowsHide: true, timeout: 60000, stdio: ['pipe', 'pipe', 'ignore'],
      env: process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {} });
    let said = null;
    createInterface({ input: child.stdout }).on('line', line => {
      try { const m = JSON.parse(line); if (m.id === 2) { said = m.result?.content?.[0]?.text ?? null; child.stdin.end(); } } catch { child.kill(); }
    });
    child.stdin.on('error', () => {});
    child.on('error', () => done(null));
    child.on('close', () => done(said));
    for (const m of [{ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }, { method: 'notifications/initialized' },
      { id: 2, method: 'tools/call', params: { name: 'askerdo_project', arguments: {} } }]) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  });
}

// An AskerDo copy the setup leaves alone can be older than this version. It runs the local server, so the panel
// and the tools get no answer until that copy is updated. Returns what to say, or null.
const answering = ['t3-thread.mjs', 't3-tools.mjs'];
export async function olderCopy(at = place()) {
  const command = launcherTarget(join(at.home, '.claude', 'askerdo', 'cli.mjs'));
  const copies = [command && dirname(dirname(command)), (await serverCopy(dirname(dirname(at.route))))?.dir, claudeCopy(at.locations.claude)];
  // The package brings its own copies up to date.
  const own = packageHome(programFiles() ?? '');
  const dir = copies.find(copy => copy && isDir(copy) && !normDir(copy).startsWith(normDir(own) + '/') && !answering.every(file => existsSync(join(copy, 'lib', file))));
  if (!dir) return null;
  const cached = normDir(dir).startsWith(normDir(join(at.locations.claude, 'plugins')) + '/');
  const git = 'git -C "' + dir + '" ';
  return { problem: 'The AskerDo copy in ' + dir + ' runs AskerDo\'s local server on this ' + its.pc + ' and is older than this version. The panel and the AskerDo tools of Codex and Antigravity threads do not work until you update it.',
    fix: (cached ? 'Run claude plugin update askerdo@askerdo in a terminal' :
      existsSync(join(dir, '.git')) ? 'Run ' + git + 'pull. If this stays, that branch is behind: run ' + git + 'switch with the name of the branch this version came from' :
        'Replace that folder\'s files with a newer AskerDo') + ', then start Claude Code once.' };
}

// What a provider has to do first, which is no fault of the setup.
const toDo = (at, waiting) => waiting.map(({ provider, problem, fix }) => ({ provider, problem,
  fix: fix + ', then run ' + setupCommand(at.by) }));

async function confirm(at, { server, providers, targets, waiting }) {
  const { locations, project } = at, problems = [], path = files(at);
  const again = 'run ' + setupCommand(at.by) + ' again.';
  const report = (problem, fix = again[0].toUpperCase() + again.slice(1)) => problems.push({ problem, fix });
  // Where no provider starts the tools there is nothing to try.
  const used = ['codex', 'antigravity'].some(id => providers[id] === 'ready'), said = used ? await answers(server, project, at.start) : null;
  const older = await olderCopy(at);
  if (older) problems.push(older);
  if (!used) { /* nothing registered */ }
  else if (said === null) report('The registered tools do not start.');
  else if (older) { /* named above */ }
  else if (said === unavailable) report('AskerDo\'s local server on this ' + its.pc + ' does not answer the tools yet.',
    'Run ' + typed(at.by) + (at.by === 'package' ? ' run' : '') + ' board, or start a new Claude Code session after an update. Then ' + again);
  const user = hookHealth(locations, project).user;
  for (const target of new Set([...['codex', 'antigravity'].filter(id => providers[id] === 'ready'), ...targets]))
    if (user[target] !== 'current') report('The AskerDo entry for ' + targetNames[target] + ' is ' + user[target] + '.');
  if (providers.codex === 'ready') {
    if (!existsSync(at.executable)) report('Codex does not trust the AskerDo hooks yet. ' + (at.codex?.why ?? 'Codex was not found.'), (at.codex?.fix ?? 'Install Codex.') + ' Then ' + again);
    else try {
      const target = { executable: at.executable, home: locations.codex, project, env: at.codexEnv };
      const { config } = await at.codexConfig(target);
      const seen = config?.mcp_servers?.askerdo;
      check(seen?.command === server.command && isDeepStrictEqual(seen.args, server.args), 'Codex does not read the registered tools.');
      for (const [provider, event] of trusts.filter(([id]) => targets.includes(id) && user[id] === 'current')) {
        const command = (await userHook({ locations, project, provider, action: 'update' })).entry.hooks[0].command;
        check((await at.trust({ ...target, command, event })).action === 'unchanged', 'Codex does not trust the entry for ' + targetNames[provider] + ' yet.');
      }
    } catch (error) { report(error.message); }
  }
  if (providers.antigravity === 'ready') {
    const seen = kinds.servers.get(path.antigravityServers, text(path.antigravityServers, read(path.antigravityServers) ?? Buffer.alloc(0)));
    if (!ours(seen) || !isDeepStrictEqual(seen.args, server.args)) report('Antigravity\'s settings do not hold the registered tools.');
  }
  return { confirmed: !problems.length, problems, waiting: toDo(at, waiting), tools: said };
}

// Every file keeps its first bytes and the mark AskerDo left, so undo can tell its own edits from later ones.
async function tracked(at, saved, { path, kind }, action) {
  let file = saved.files.find(f => f.path === path);
  const bytes = read(path), now = bytes && sha(bytes);
  if (!file) saved.files.push(file = { path, kind, before: bytes && bytes.toString('base64'), ...(!isDir(dirname(path)) && { made: missing(dirname(path)) }) });
  else if (file.after !== now) file.edited = true;
  file.after = now;
  save(at, saved);
  try { await action(bytes); }
  finally { file.after = mark(path); save(at, saved); }
}
// Before an earlier version takes over: it stops at a hook it did not write. All of them know the one after a step,
// without a limit, and the one for a new thread. In Antigravity they know no approval for AskerDo's tools, and
// expect an entry after each tool, under its old names.
// A later version adds the others again.
export async function earlierHooks(at = place()) {
  for (const target of setupOwner(at) ? ['antigravity', 'antigravity-t3'] : []) {
    const profile = join(at.locations[target], 'hooks.json'), had = read(profile);
    const part = had && structuredClone(kinds.antigravityHook.get(profile, text(profile, had)));
    if (!part) continue;
    delete part['askerdo-start']?.PreToolUse;
    if (part.askerdo) part.askerdo.PostToolUse = [{ matcher: EARLIER_TOOLS, hooks: part.askerdo.PreInvocation }];
    await tracked(at, record(at), { path: profile, kind: 'antigravityHook' }, bytes => write(profile, bytes, kinds.antigravityHook.set(profile, text(profile, bytes), part)));
  }
  const path = join(at.locations.codex, 'hooks.json'), saved = record(at), now = saved.files.length ? read(path) : null;
  const { PostToolUse: step, SessionStart } = now && kinds.codexHook.get(path, text(path, now)) || {};
  if (!step) return;
  const PostToolUse = { ...step, hooks: step.hooks.map(({ additionalContextLimit, ...hook }) => hook) };
  await tracked(at, saved, { path, kind: 'codexHook' }, bytes => write(path, bytes, kinds.codexHook.set(path, text(path, bytes), { PostToolUse, SessionStart })));
}
// The folders a write is about to create, the deepest first.
function missing(dir) {
  const found = [];
  for (; !existsSync(dir) && dir !== dirname(dir); dir = dirname(dir)) found.push(dir);
  return found;
}
function save(at, saved) {
  const path = recordFile(at);
  write(path, read(path), JSON.stringify(saved, null, 2) + '\n');
}

// What a setup would change, with nothing written.
export async function reviewSetup(at = place()) {
  const wanted = await plan(at);
  return { ...wanted, waiting: toDo(at, wanted.waiting), owner: setupOwner(at) };
}

// Undefined previews. The reviewed hash applies exactly that preview.
export async function setupTools(approved, at = place()) {
  const owner = setupOwner(at);
  check(owner === null || owner === (at.by ?? 'checkout'), elsewhere[owner]);
  const wanted = await plan(at);
  const { server, providers, changes, kept, approval } = wanted, codex = at.codex, waiting = toDo(at, wanted.waiting);
  if (approved === undefined) return { preview: true, providers, codex, changes, kept, waiting, approval, ...(approval ? {} : { check: await confirm(at, wanted) }) };
  check(approval !== null, 'Everything is set up already.');
  check(approved === approval, 'Something changed since the preview. Review it again.');
  const saved = record(at), left = new Map(), hooks = join(at.locations.codex, 'hooks.json'), had = read(hooks);
  saved.by ??= at.by ?? 'checkout';
  packageTools(toolStore(at), toolOptions(at));
  for (const change of changes.filter(c => ['add', 'update'].includes(c.action))) await tracked(at, saved, change, async bytes => {
    if (change.target) {
      const options = { locations: at.locations, project: at.project, provider: change.target, action: change.action === 'add' ? 'install' : 'update', fresh: true };
      // Two entries share a file. After the first one, only that write may differ from the preview.
      let { approval } = change;
      if (left.has(change.path) && left.get(change.path) === (bytes && sha(bytes))) {
        const again = await userHook(options);
        check(isDeepStrictEqual(again.entry, change.entry), change.path + ' changed since the preview. Review it again.');
        ({ approval } = again);
      }
      await userHook(options, approval);
      return left.set(change.path, mark(change.path));
    }
    check((bytes && sha(bytes)) === change.before, change.path + ' changed since the preview. Review it again.');
    write(change.path, bytes, kinds[change.kind].set(change.path, bytes && text(change.path, bytes), change.entry));
  });
  for (const trust of changes.filter(c => c.action === 'trust')) {
    const before = mark(trust.path);
    try {
      await tracked(at, saved, trust, async () => {
        const target = { executable: at.executable, home: at.locations.codex, project: at.project, command: trust.command, event: trust.event, env: at.codexEnv };
        await at.trust(target, (await at.trust(target)).approval);
      });
    } catch (error) {
      kept.push({ provider: 'codex', what: 'trust', why: error.message });
      // An untrusted entry is silent, and Codex still trusts the one this update replaced: that one goes back.
      if (mark(trust.path) !== before || !changes.some(c => c.target === trust.hook && c.action === 'update')) continue;
      await tracked(at, saved, { path: hooks, kind: 'codexHook' }, bytes => {
        const source = text(hooks, bytes), key = codexKeys[trust.hook];
        write(hooks, bytes, kinds.codexHook.set(hooks, source, { ...kinds.codexHook.get(hooks, source), [key]: kinds.codexHook.get(hooks, text(hooks, had))[key] }));
      });
    }
  }
  refreshStartText(at.locations.directory, loadConfig() ?? {});
  const result = await confirm(at, wanted);
  const old = changes.filter(c => c.action === 'retire'), retired = [];
  for (const change of old) {
    const reason = !result.confirmed ? 'its replacement is not confirmed yet' :
      // That entry also serves Claude, so the plugin has to be there first.
      change.kind === 't3' && providers.claude !== 'plugin' ? 'Claude has no AskerDo user plugin to replace it' :
        change.kind === 't3' && [providers.codex, providers.antigravity].includes('kept') ? 'another askerdo entry blocks its replacement' : null;
    if (reason) { kept.push({ provider: change.provider, what: change.what, why: change.path + ': ' + reason + '.' }); continue; }
    try {
      await tracked(at, saved, change, async bytes => {
        if (change.what === 'old hook') return userHook({ locations: at.locations, project: change.project, provider: change.target, action: 'retire', executable: at.executable }, change.approval);
        const source = text(change.path, bytes);
        check(isDeepStrictEqual(kinds.t3.get(change.path, source), change.entry), 'The T3 entries changed. Review them again.');
        write(change.path, bytes, kinds.t3.set(change.path, source));
      });
      retired.push(change);
    } catch (error) { kept.push({ provider: change.provider, what: change.what, why: error.message }); }
  }
  return { preview: false, providers, codex, changes: changes.filter(c => c.action !== 'retire').concat(retired), kept, waiting, check: result };
}

// Whether chats in every project have AskerDo here, for a PC check. Never writes. Codex is asked only
// where a setup was made. offered: there is a provider a setup could still add it to.
export async function setupHealth(at = place()) {
  const owner = setupOwner(at), command = setupCommand(owner), wanted = await plan(at);
  if (!owner) return { owner, problems: [], waiting: toDo(at, wanted.waiting), ready: [], offered: wanted.changes.some(c => c.what === 'tools') };
  const again = 'Run ' + command + ' and approve the change.';
  const blocked = wanted.kept.filter(k => k.what !== 'old tools' && k.what !== 'old hook')
    .map(k => ({ problem: names[k.provider] + ' ' + k.what + ': ' + k.why, fix: 'Fix or remove that entry by hand, then run ' + command + '.' }));
  // Another copy's entries differ from this one's by design, so only a missing one counts there.
  const open = wanted.changes.filter(c => owner === at.by ? c.action !== 'retire' : c.action === 'add');
  // A provider with nothing yet is one step for the person, not one per file.
  const none = ['codex', 'antigravity'].filter(id => open.some(c => c.provider === id && c.what === 'tools' && c.action === 'add'));
  const missing = open.map(c => none.includes(c.provider) && c.action !== 'manual' ? { problem: names[c.provider] + ' threads do not have AskerDo yet.', fix: again } : ({ problem: names[c.provider] + ': the AskerDo ' + (c.what === 'trust' ? 'hooks are not trusted yet' : c.what + ' ' +
    (c.what === 'tools' ? 'are ' : 'is ') + (c.action === 'add' ? 'missing' : 'out of date')) + '.',
  fix: c.action === 'manual' ? (at.codex?.why ?? 'Codex was not found.') + ' ' + (at.codex?.fix ?? 'Install Codex.') + ' Then run ' + command + '.' : again }));
  // T3 gives a chat its own project entry first, so an older one hides the new tools there.
  const old = owner !== at.by ? [] : wanted.changes.filter(c => c.action === 'retire').map(c => ({
    problem: c.kind === 't3' ? 'T3 still starts an older AskerDo tool in ' + c.projects.join(', ') + ', and its threads use that one.' : names[c.provider] + ' still has an older AskerDo hook in ' + c.path + '.',
    fix: c.kind === 't3' && wanted.providers.claude !== 'plugin' ? 'Claude has only that tool there. Install the AskerDo plugin in Claude Code first. Then run ' + command + '.' : again }));
  const seen = new Set(), problems = [...missing, ...blocked, ...open.length || owner !== at.by ? [] : (await confirm(at, wanted)).problems, ...old];
  return { owner, problems: problems.filter(p => !seen.has(p.problem) && seen.add(p.problem)), waiting: toDo({ ...at, by: owner }, wanted.waiting),
    ready: ['codex', 'antigravity'].filter(id => wanted.providers[id] !== 'absent' && !wanted.waiting.some(w => w.provider === id)).map(id => names[id]) };
}

export async function undoSetup(approved, at = place()) {
  const saved = record(at);
  const steps = saved.files.map(file => {
    const now = mark(file.path), before = file.before === null ? null : Buffer.from(file.before, 'base64');
    if (now === (before && sha(before))) return { file, before, now, how: 'unchanged' };
    return { file, before, now, how: now === file.after && !file.edited ? 'exact' : 'own part' };
  });
  const files = steps.map(({ file, how }) => ({ path: file.path, how, added: file.before === null }));
  const approval = steps.length ? sha(JSON.stringify(steps.map(({ file, now, how }) => [file.path, now, how]))) : null;
  if (approved === undefined) return { preview: true, files, approval };
  check(approval !== null, 'There is no AskerDo setup to undo on this ' + its.pc + '.');
  check(approved === approval, 'Something changed since the preview. Review it again.');
  // Read first: the hooks go before the file that holds their trust.
  const trusted = saved.files.filter(f => f.kind === 'codexHook').flatMap(({ path }) => { const bytes = read(path); return bytes ? trustedAs(path, text(path, bytes)) : []; });
  for (const { file, before, how } of steps.toReversed()) {
    const bytes = read(file.path);
    if (how === 'exact') write(file.path, bytes, before);
    else if (how === 'own part') {
      const kind = kinds[file.kind], was = kind.get(file.path, before && text(file.path, before));
      const own = kind.set(file.path, bytes && text(file.path, bytes), was);
      const next = own && file.kind === 'toml' ? withoutTrust(own, trusted) || null : own;
      if (bytes || next) write(file.path, bytes, next);
    }
    for (const dir of file.made ?? []) try { rmdirSync(dir); } catch { /* something else is in there now */ }
    saved.files = saved.files.filter(f => f !== file);
    save(at, saved);
  }
  unlinkSync(recordFile(at));
  return { preview: false, files, tools: toolStore(at) };
}

// The plugin's own switch for one folder. A worktree has its own, so each existing one gets it.
function claudeSwitch(folder, off) {
  const run = spawnSync('git', ['-C', folder, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  const trees = run.status === 0 ? [...run.stdout.matchAll(/^worktree (.+)$/gm)].map(m => m[1].trim()) : [folder];
  const changed = [];
  for (const tree of trees.filter(isDir)) {
    const path = join(tree, '.claude', 'settings.local.json'), bytes = read(path);
    const value = json(path, bytes && text(path, bytes));
    if ((value.enabledPlugins?.[plugin] === false) === off) continue;
    const { [plugin]: _, ...others } = value.enabledPlugins ?? {};
    const { enabledPlugins, ...rest } = value;
    const plugins = off ? { ...others, [plugin]: false } : others;
    write(path, bytes, jsonText({ ...rest, ...(Object.keys(plugins).length && { enabledPlugins: plugins }) }));
    changed.push(path);
  }
  return changed;
}

export function leaveOut(folder, out, at = place()) {
  check(isDir(folder), 'Choose an existing project folder.');
  const main = checkoutOf(folder);
  const changed = setLeftOut(folder, out);
  // New Codex and Antigravity chats read the list from here.
  refreshStartText(at.locations.directory, loadConfig() ?? {});
  const installed = !['absent', 'unverified'].includes(claudeHooks(at.locations.claude));
  return { folder: main, leftOut: out, changed, claude: installed ? claudeSwitch(main, out) : [] };
}

const claudeWords = {
  plugin: 'its AskerDo user plugin supplies the tools and hooks in every project. Nothing is registered.',
  absent: 'no AskerDo plugin. Run claude plugin marketplace add ToxMox/askerdo, then claude plugin install askerdo@askerdo.',
  disabled: 'the AskerDo plugin or its hooks are turned off in the user settings. They stay that way.',
};
const changeWords = {
  add: 'Add', update: 'Update', trust: 'Trust in Codex', retire: 'Remove, once the new entries are confirmed',
  manual: 'Left to you, because the program that has to trust it was not found:',
};
// T3 falls back to another provider by itself (serverSettings.ts, TextGeneration.ts).
export const titles = 'T3 does not write thread titles with Antigravity while it has hooks or tools. It uses Codex or Claude for them. With Antigravity alone, threads get no written titles.';
const doneWords = { add: 'Added', update: 'Updated', trust: 'Trusted', retire: 'Removed' };
const shown = value => (typeof value === 'string' ? value.trim() : JSON.stringify(value, null, 2)).split('\n').map(l => '    ' + l).join('\n');

export function setupText(action, r) {
  if (action === 'leave-out' || action === 'include') return r.folder + (r.leftOut ? ' is left out of AskerDo on this ' + its.pc + '.' : ' uses AskerDo.')
    + ' Codex and Antigravity tools follow at once, new threads and Claude from their next start.' + r.claude.map(p => '\nClaude plugin ' + (r.leftOut ? 'off' : 'on') + ' in ' + p).join('')
    + (r.leftOut && r.claude.length ? '\nA worktree made later is left out in T3 too. For Claude outside T3 it needs this command again.' : '');
  if (action === 'undo') {
    if (!r.files.length) return 'There is no AskerDo setup to undo on this ' + its.pc + '.';
    const how = { exact: r.preview ? 'gets its earlier bytes back' : 'has its earlier bytes back', unchanged: 'is already as it was',
      'own part': 'changed since the setup, so only the AskerDo part ' + (r.preview ? 'goes' : 'went') + ' back' };
    return r.files.map(f => f.path + ' ' + how[f.how] + '.').join('\n') + (r.preview ? '\nTo undo: ' + sharedCli + ' t3 undo ' + r.approval
      : '\nThe tool files stay in ' + r.tools + ' for threads that still run them. Nothing registers them.');
  }
  const lines = ['Claude: ' + (claudeWords[r.providers.claude] ?? 'check its AskerDo plugin (' + r.providers.claude + '). Nothing is registered.')];
  for (const id of ['codex', 'antigravity']) if (r.providers[id] === 'absent' && !r.waiting.some(w => w.provider === id)) lines.push(names[id] + ': not set up on this ' + its.pc + '.');
  if (r.providers.codex !== 'absent') { const { text, next } = codexLine(r.codex); lines.push(text + (next ? ' ' + next : '')); }
  for (const c of r.changes) lines.push('', (r.preview || c.action === 'manual' ? changeWords : doneWords)[c.action] + ': ' + names[c.provider] + ' ' + c.what
    + (c.path ? ' in ' + c.path : '') + (c.projects ? ' for ' + c.projects.join(', ') : ''), shown(c.command ?? c.entry));
  if (r.changes.some(c => c.what === 'old tools')) lines.push('Other T3 providers used AskerDo only through that entry and lose it in those projects.');
  if (r.changes.some(c => c.target === 'antigravity-t3')) lines.push(titles);
  if (r.waiting.length) lines.push('', ...r.waiting.map(w => w.problem + ' ' + w.fix));
  if (r.kept.length) lines.push('', 'Left as it is:', ...r.kept.map(k => '- ' + names[k.provider] + ' ' + k.what + ': ' + k.why));
  if (r.check && (r.check.tools !== null || !r.check.confirmed)) lines.push('', r.check.confirmed ? 'Confirmed: the settings are in place and the tools answer.' : 'Not confirmed yet:', ...r.check.problems.map(p => '- ' + p.problem + ' ' + p.fix));
  if (r.approval) lines.push('', 'Nothing changed yet. To apply exactly this: ' + sharedCli + ' t3 setup ' + r.approval);
  else if (r.preview) lines.push('', 'Nothing to change.');
  else lines.push('', 'New threads use this. Threads already open keep what they started with. To undo: ' + sharedCli + ' t3 undo');
  return lines.join('\n');
}
