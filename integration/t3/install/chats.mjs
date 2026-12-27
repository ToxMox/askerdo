// What a setup shares with other programs: AskerDo in every Codex and Antigravity project, the AskerDo
// command, the board, this PC's local server and whether chats may connect themselves.
// An AskerDo copy that was here first keeps its command and its server.
import { spawnSync } from 'node:child_process';
import { existsSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { dropBoardServer, serverCopy } from '../../../lib/board-ensure.mjs';
import { launcherTarget } from '../../../lib/launcher.mjs';
import { cliLauncher, loadConfig, storeRoot } from '../../../lib/node-helpers.mjs';
import { inside, nodeOnPath } from '../hook-node.mjs';
import { place, reviewSetup, setupOwner, setupTools, undoSetup } from '../pc-setup.mjs';
import { setupPc } from '../setup-cli.mjs';
import { refreshStartText } from '../start-text.mjs';
import { programOf } from './system.mjs';

export const launcherFile = at => join(at.home, '.claude', 'askerdo', 'cli.mjs');

// The copy the shared command runs, or null for none or somebody's own file.
export function launcherCopy(at) {
  const target = launcherTarget(launcherFile(at));
  if (!target) return null;
  const dir = dirname(dirname(target));
  return { dir, ours: inside(at.versions, dir), there: existsSync(target) };
}

// The PC's own command where there is one, so its version answers. dir is the package's copy.
// Another copy keeps its own Node, so a server it starts does not depend on the package.
export function commandLine(at, dir) {
  const copy = launcherCopy(at);
  return [copy?.there && !copy.ours && nodeOnPath() || at.node, copy?.there ? launcherFile(at) : join(dir, 'bin', 'askerdo.mjs')];
}
export function runCommand(at, dir, args) {
  const [node, file] = commandLine(at, dir), run = spawnSync(node, [file, ...args], { cwd: at.home, encoding: 'utf8', windowsHide: true, timeout: 120000 });
  const said = (run.stderr?.trim() || run.stdout?.trim() || run.error?.message || 'It gave no reason.').split(/\r?\n/)[0].replace(/^askerdo: /i, '');
  return { ok: run.status === 0, said };
}

// Runs in the version being switched to, so the command names that version.
export function applyLauncher(at, add) {
  const copy = launcherCopy(at);
  if (copy?.ours) {
    const temp = launcherFile(at) + '.' + randomUUID();
    writeFileSync(temp, cliLauncher(), { flag: 'wx', flush: true });
    renameSync(temp, launcherFile(at));
  } else if (add) setupPc(true);
  return {};
}

// The address and code as join-code prints them, alone or inside the whole line it prints.
export function joinFrom(text) {
  // Everything join-code prints may be pasted. The line that joins holds both, after the address alone.
  const [, url, rest] = /\bjoin\s+(https?:\/\/[^\s"']+)([^\r\n]*)/i.exec(text ?? '') ?? /(https?:\/\/[^\s"']+)([^\r\n]*)/i.exec(text ?? '') ?? [];
  if (!url) return null;
  const device = /--device[ =]+(\S+)/.exec(rest)?.[1];
  const code = rest.replace(/--device[ =]+\S+/, '').trim().split(/\s+/)[0];
  return code && !code.startsWith('-') ? { url, code, ...(device && { device }) } : null;
}
export const joinBoard = (at, dir, { url, code, device }) => runCommand(at, dir, ['join', url, code, ...(device ? ['--device', device] : [])]);

// Its own advice to run it again goes: the caller names that step.
export function makeBoard(at, dir) {
  const { ok, said } = runCommand(at, dir, ['board', 'here']);
  return { ok, said: said.replace(/\.? (?:To resume, run|Once it runs, retry) .*$/, '').replace(/\.$/, '') };
}

export const connects = () => loadConfig()?.t3Connect === 'on';
export const setConnects = (at, dir, on) => runCommand(at, dir, ['settings', 'set', 't3Connect', on ? 'on' : 'off']);

// Starts the local server, or moves it off a package version that is no longer the one in use.
export async function startServer(at, dir) {
  const runs = await serverCopy(storeRoot()), copy = launcherCopy(at), wanted = copy?.there ? copy.dir : dir;
  const same = runs && !inside(at.versions, runs.dir) || runs?.dir.toLowerCase() === wanted.toLowerCase();
  if (same) return { ok: true };
  return runCommand(at, dir, ['board', ...(runs ? ['--restart'] : [])]);
}
// The server a removal has to stop: the package's copy, or any copy running on the package's Node.
export async function ownServer(at) {
  const runs = await serverCopy(storeRoot());
  if (!runs) return null;
  const exe = inside(at.base, runs.dir) || programOf(runs.pid);
  return exe === true || exe && inside(at.base, exe) ? runs : null;
}
export async function stopServer(at, task) {
  const own = await ownServer(at);
  return dropBoardServer(storeRoot(), path => inside(at.base, path) || path === own?.dir, { task });
}

// The package names its own Node, also before the first install has put it there.
export const reviewChats = (at, hooksRun = true) => reviewSetup({ ...place(process.env, at.home), node: at.node, by: 'package', hooksRun });

export async function applyChats(at) {
  const where = place(process.env, at.home), review = await setupTools(undefined, where);
  const done = review.approval ? await setupTools(review.approval, where) : review;
  refreshStartText(where.locations.directory, loadConfig() ?? {});
  return { kept: done.kept, problems: done.check.problems, waiting: done.waiting };
}

export const undoRows = async at => {
  const where = place(process.env, at.home);
  return setupOwner(where) === 'package' ? (await undoSetup(undefined, where)).files.filter(file => file.how !== 'unchanged') : [];
};
export async function undoChats(at) {
  const where = place(process.env, at.home);
  if (setupOwner(where) === 'package') await undoSetup((await undoSetup(undefined, where)).approval, where);
}

const chats = { codex: 'Codex', antigravity: 'Antigravity', t3: 'T3' };
export const keptText = k => (chats[k.provider] ?? k.provider) + ' ' + k.what + ': ' + k.why;
// What each Codex hook does. The person approves every one, so the list names them.
const codexHooks = { codex: 'your answers and reminders after a step', 'codex-start': 'your reply style in a new thread', 'codex-prompt': 'your rules with each message',
  'codex-compact': 'your rules again after a compaction' };
// One row per file and kind, in words for the person who approves it.
export function chatRows({ changes }) {
  const rows = new Map(), hooks = new Map();
  for (const c of changes) {
    if (c.action === 'manual') continue;
    if (c.kind === 'codexHook' && c.action !== 'retire') {
      const verb = c.action === 'add' ? 'Add' : 'Update', named = hooks.get(verb) ?? [];
      if (!named.length) { hooks.set(verb, named); rows.set(c.path + verb, [verb, named, c.path]); }
      named.push(codexHooks[c.target]);
      continue;
    }
    const what = c.action === 'retire' ? 'older AskerDo entries for single projects, once the new ones work'
      : c.what === 'trust' ? 'your trust for AskerDo\'s hooks, so Codex runs them without asking'
        : c.what === 'tools' ? 'the AskerDo tools for ' + chats[c.provider] + ' threads in every project'
          : 'the AskerDo entries that bring ' + chats[c.provider] + ' threads your rules, answers and reply style'
            + (c.kind === 'antigravityHook' && /antigravity-(t3|start)/.test(c.target) ? ' in T3' : '');
    const verb = { add: 'Add', update: 'Update', trust: 'Add', retire: 'Remove' }[c.action];
    rows.set(c.path + what, rows.get(c.path + what) ?? [verb, what, c.path]);
    if (c.target === 'antigravity-start') rows.set(c.path + 'asks', [verb, 'your yes to AskerDo\'s own tools, so Antigravity threads in T3 use them without asking', c.path]);
  }
  return [...rows.values()].map(([verb, what, path]) => [verb, Array.isArray(what) ? 'the AskerDo ' + (what.length > 1 ? 'hooks' : 'hook') + ' for Codex threads: ' + what.join(', ') : what, path]);
}

export function removeLauncher(at) {
  if (launcherCopy(at)?.ours) unlinkSync(launcherFile(at));
}
