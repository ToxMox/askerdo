// The shared launcher, and whether Claude can repair it, as setup, the PC check
// and the CLI read them. No writes.
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeHome, pluginRoot, replacedCopy, sandboxHome } from './node-helpers.mjs';
import { wordsFor } from '../integration/t3/system-words.mjs';

const sys = wordsFor(process.platform);

const form = /^\/\* AskerDo launcher, maintained by the AskerDo sync; edits are overwritten \*\/\nawait import\(("(?:[^"\\]|\\.)*")\);\n?$/;

// The command that works with no launcher and nothing on the path. The T3 package brings a Node of its own,
// and a PC may have no other, so its copy is named by the command it leaves (integration/t3/install/files.mjs).
const mac = process.platform === 'darwin';
const packaged = basename(dirname(pluginRoot)) === 'versions' && join(pluginRoot, '..', '..', mac ? 'askerdo-t3' : 'askerdo-t3.cmd');
export const checkoutCli = packaged && existsSync(packaged) ? (mac ? '"' : '& "') + packaged + '" run' : 'node "' + join(pluginRoot, 'bin', 'askerdo.mjs') + '"';

// How a printed step names the CLI on another PC: every joined PC has this launcher, with or without Claude.
export const sharedCli = 'node "$HOME/.claude/askerdo/cli.mjs"';

// Whether Claude Code carries AskerDo here, so advice can name a session start or
// /askerdo:configure. An unreadable registry counts as yes and keeps that advice.
export function claudeCarries(env = process.env) {
  if (env.CLAUDECODE || env.CLAUDE_CODE_SESSION_ID) return true;
  const claude = claudeHome(env);
  const dir = !sandboxHome(env) && env.CLAUDE_CODE_PLUGIN_CACHE_DIR || (claude && join(claude, 'plugins'));
  const file = dir && join(dir, 'installed_plugins.json');
  if (!file || !existsSync(file)) return false;
  try { return Object.keys(JSON.parse(readFileSync(file, 'utf8')).plugins || {}).some(k => k.startsWith('askerdo@')); } catch { return true; }
}

// How a printed next step names the CLI here: a plain shell finds no askerdo command.
export const cliHere = (env = process.env) => (claudeCarries(env) ? 'askerdo' : checkoutCli);

// What a PC with no board can do: one of its own, or another PC's. A plain join takes the PC's name,
// so one that was on the board under another name reads status first.
export const noBoardYet = (env = process.env) => 'this ' + sys.pc + ' is on no AskerDo board yet. ' + (claudeCarries(env)
  ? '/askerdo:configure in Claude Code makes one on this ' + sys.pc + ' or joins one'
  : 'For a board on this ' + sys.pc + ' alone, run ' + checkoutCli + ' board here; to join one that another ' + sys.other + ' is on, choose Add a PC in the ' + sys.icon + ' there, then here run '
    + checkoutCli + ' join <board address> <code>')
  + '; if this ' + sys.pc + ' was on a board before, run ' + cliHere(env) + ' status first: its steps keep the name this ' + sys.pc + ' had';

// The file a launcher AskerDo wrote runs. Any other file is somebody's own.
export function launcherTarget(file) {
  try {
    const info = lstatSync(file);
    if (!info.isFile() || info.size >= 65536) return null;
    const target = fileURLToPath(JSON.parse(form.exec(readFileSync(file, 'utf8'))[1]));
    return /[\\/]bin[\\/]askerdo\.mjs$/.test(target) ? target : null;
  } catch { return null; }
}

// A copy Claude Code replaced or removed is deleted days later. With no Claude left
// to repoint its launcher, it counts as gone already.
export function deadLauncher(file, env = process.env) {
  const target = launcherTarget(file);
  if (!target) return null;
  return !existsSync(target) || (replacedCopy(dirname(dirname(target))) && !claudeCarries(env)) ? target : null;
}
