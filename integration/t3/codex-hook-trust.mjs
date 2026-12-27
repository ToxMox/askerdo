// Review, then trust, one exact user hook of AskerDo's four events in a Codex home
// through the official app server. Nothing else in the trust state is touched.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { isDeepStrictEqual } from 'node:util';
import { codexNamed } from './codex-program.mjs';

// A busy PC can take many seconds to start a program: only a real hang ends this.
const TIMEOUT_MS = 60_000;
const EVENTS = { postToolUse: 'PostToolUse', userPromptSubmit: 'UserPromptSubmit', stop: 'Stop', sessionStart: 'SessionStart' };
const fail = why => { throw new Error('Codex hook trust: ' + why); };
const samePath = (a, b) => typeof a === 'string' && typeof b === 'string' &&
  (process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b));

// One fresh stdio app server per read or write; a server-initiated request ends it.
export async function codexSession({ executable, home, project, env }, steps) {
  const child = spawn(executable, ['app-server', '--listen', 'stdio://'],
    { env: { ...(env ?? process.env), CODEX_HOME: home }, cwd: project, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map();
  let next = 1, failure = null;
  const stop = why => {
    failure ??= new Error('Codex hook trust: ' + why);
    for (const p of pending.values()) p.reject(failure);
    pending.clear();
  };
  const timer = setTimeout(() => { stop('app server timed out'); child.kill(); }, TIMEOUT_MS);
  const closed = new Promise(r => child.once('close', r));
  child.on('error', () => stop('app server did not start'));
  child.on('close', () => stop('app server closed'));
  child.stdin.on('error', () => stop('app server input closed'));
  createInterface({ input: child.stdout }).on('line', line => {
    let m;
    try { m = JSON.parse(line); } catch { return stop('unreadable app server line'); }
    if (m.method && m.id != null) return stop('app server asked ' + m.method);
    const p = m.id != null && pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error) p.reject(new Error('Codex hook trust request failed.'));
    else p.resolve(m.result);
  });
  const write = body => child.stdin.write(JSON.stringify(body) + '\n');
  const call = (method, params) => {
    if (failure) return Promise.reject(failure);
    const id = next++;
    write({ id, method, params });
    return new Promise((ok, no) => pending.set(id, { resolve: ok, reject: no }));
  };
  try {
    await call('initialize', { clientInfo: { name: 'askerdo_hook_trust', version: '0.1.0' },
      capabilities: { experimentalApi: true } });
    write({ method: 'initialized', params: {} });
    return await steps(call);
  } finally {
    clearTimeout(timer);
    child.stdin.end();
    const kill = setTimeout(() => child.kill(), 5000);
    await closed;
    clearTimeout(kill);
  }
}

async function inventory(f) {
  return codexSession(f, async call => {
    const config = await call('config/read', { cwd: f.project, includeLayers: true });
    const list = await call('hooks/list', { cwds: [f.project] });
    return { config, list };
  });
}

// The user layer, its hooks list row and the one hook that matches every field.
function locate(f, { config, list }) {
  const configFile = join(f.home, 'config.toml'), hooksFile = join(f.home, 'hooks.json');
  const layers = config?.layers ?? [];
  const users = layers.filter(l => l.name?.type === 'user');
  if (users.length !== 1 || !samePath(users[0].name.file, configFile) || typeof users[0].version !== 'string')
    fail('the user config layer is not this home');
  const rows = list?.data ?? [];
  if (rows.length !== 1 || !samePath(rows[0].cwd, f.project)) fail('hooks list did not answer for this project');
  if (rows[0].errors?.length) fail('Codex reported hook errors');
  // During migration a project can still have the identical command. Only
  // the user registration can be approved by this operation.
  const same = rows[0].hooks.filter(h => h.command === f.command && h.source !== 'project');
  const exact = same.filter(h => h.source === 'user' && samePath(h.sourcePath, hooksFile) &&
    h.handlerType === 'command' && h.eventName === f.event && h.async === false && h.timeoutSec === f.timeout &&
    h.matcher == null && h.enabled === true &&
    h.isManaged === false && h.pluginId == null && h.environmentId == null &&
    typeof h.key === 'string' && h.key && typeof h.currentHash === 'string' && h.currentHash);
  // One command can serve several events, each with a trust of its own.
  if (exact.length > 1 || (exact.length === 1 && same.filter(h => h.eventName === f.event).length > 1)) fail('the command is listed more than once');
  if (!exact.length) fail(same.length ? 'the command is listed but not as a user ' +
    EVENTS[f.event] + ' ' + f.timeout + 's' + ' hook' : 'the command is not listed');
  return { user: users[0], layers, hooks: rows[0].hooks, hook: exact[0] };
}

const digest = parts => 'sha256:' + createHash('sha256').update(JSON.stringify(parts)).digest('hex');

function review(f, { hook }) {
  const action = hook.trustStatus === 'trusted' ? 'unchanged' : 'trust';
  const fields = { action, key: hook.key, currentHash: hook.currentHash, sourcePath: hook.sourcePath, command: hook.command };
  return { ...fields, approval: digest([f.home, f.project, fields]), trustStatus: hook.trustStatus,
    eventName: hook.eventName, timeoutSec: hook.timeoutSec, matcher: hook.matcher ?? null };
}

function inputs({ executable, home, project, command, env, event = 'postToolUse' }) {
  if (!Object.hasOwn(EVENTS, event)) fail('unsupported hook event');
  if (![executable, home, project].every(p => typeof p === 'string' && isAbsolute(p))) fail('paths must be absolute');
  // Started without a shell, so only the program itself is taken, never npm's script.
  if (!codexNamed(executable) || !statSync(executable, { throwIfNoEntry: false })?.isFile()) fail('executable is not codex');
  for (const dir of [home, project]) if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) fail('missing folder');
  if (typeof command !== 'string' || !command.trim() || /[\r\n]/.test(command)) fail('command must be one line');
  return { executable, home: resolve(home), project: resolve(project), command, env, event, timeout:event === 'stop' ? 5 : 10 };
}

// approved undefined previews. Only the approval digest of a fresh preview
// writes, and only that hook's hooks.state entry, guarded by the layer version.
export async function codexHookTrust(options, approved) {
  const f = inputs(options);
  const before = locate(f, await inventory(f));
  const seen = review(f, before);
  if (approved === undefined) return seen;
  if (approved !== seen.approval) fail('approval does not match the hook as it stands');
  if (seen.action === 'unchanged') return { ...seen, applied: false };
  const prior = before.user.config?.hooks?.state?.[seen.key];
  const entry = { ...(prior && typeof prior === 'object' ? prior : {}), trusted_hash: seen.currentHash };
  const written = await codexSession(f, call => call('config/value/write', {
    keyPath: 'hooks.state', mergeStrategy: 'upsert', value: { [seen.key]: entry },
    filePath: before.user.name.file, expectedVersion: before.user.version,
  }));
  if (written?.status !== 'ok' || !samePath(written.filePath, before.user.name.file)) fail('Codex did not record the trust');
  const after = locate(f, await inventory(f));
  const kept = before.hooks.filter(h => h.trustStatus === 'trusted').every(h =>
    after.hooks.some(a => a.key === h.key && a.currentHash === h.currentHash && a.trustStatus === 'trusted'));
  const layer = l => JSON.stringify([l.name, l.version]);
  const others = ls => ls.filter(l => l.name?.type !== 'user').map(layer).join('\n');
  const expected = structuredClone(before.user.config);
  expected.hooks ??= {};
  expected.hooks.state ??= {};
  expected.hooks.state[seen.key] = entry;
  if (after.hook.key !== seen.key || after.hook.currentHash !== seen.currentHash || after.hook.trustStatus !== 'trusted' ||
      !kept || others(after.layers) !== others(before.layers) ||
      !isDeepStrictEqual(after.user.config, expected))
    fail('the fresh read does not show exactly this hook newly trusted');
  return { ...review(f, after), action: 'trust', approval: seen.approval, applied: true };
}
