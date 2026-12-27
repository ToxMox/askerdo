// The one answer to where this computer keeps AskerDo's program files: %LOCALAPPDATA% on Windows, ~/.askerdo on a Mac.
// The package and the panel each have a folder in it, with the same names on both. Loads Node's own modules only.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, posix } from 'node:path';

const mac = platform => platform === 'darwin';
// A Mac's paths have no other form, so a test elsewhere sees them as the Mac does.
const at = (platform, ...parts) => (mac(platform) ? posix.join : join)(...parts);

// The Mac's folder follows the home a scratch run names. ~/Library has a space, which would break the hook commands.
const macHome = env => env.ASKERDO_SANDBOX_HOME?.trim() || env.HOME || homedir();

// Undefined where the environment names none, so nothing is read or written by a guess.
export const programFiles = (env = process.env, platform = process.platform) =>
  mac(platform) ? at(platform, macHome(env), '.askerdo') : env.LOCALAPPDATA || undefined;
// The same folder for one home, for whoever has to name it all the same.
export const programFilesOf = (home, env = {}, platform = process.platform) =>
  mac(platform) ? at(platform, home, '.askerdo') : env.LOCALAPPDATA || join(home, 'AppData', 'Local');

export const packageHome = (local, platform = process.platform) => at(platform, local, 'AskerDo-T3');
export const panelHome = (local, platform = process.platform) => at(platform, local, 'AskerDo-T3-Development');
export const nodeName = (platform = process.platform) => mac(platform) ? 'node' : 'node.exe';
// The package's own Node, and the command it leaves on the computer.
export const packageNode = (local, platform = process.platform) => at(platform, packageHome(local, platform), 'node', nodeName(platform));
export const commandName = (platform = process.platform) => mac(platform) ? 'askerdo-t3' : 'askerdo-t3.cmd';
export const packageLauncher = (local, platform = process.platform) => at(platform, packageHome(local, platform), commandName(platform));

// T3's desktop app: a program on Windows, a folder on a Mac, for every user or for this one.
export function t3App(local, { name = 'T3 Code (Nightly)', platform = process.platform, exists = existsSync } = {}) {
  if (!mac(platform)) return join(local, 'Programs', 't3code', name + '.exe');
  const all = ['/Applications', posix.join(posix.dirname(local), 'Applications')].map(dir => posix.join(dir, name + '.app'));
  return all.find(path => exists(path)) ?? all[0];
}
// The file of it that changes with each T3 update.
export const t3Stamp = (app, platform = process.platform) => mac(platform) ? posix.join(app, 'Contents/Info.plist') : app;
