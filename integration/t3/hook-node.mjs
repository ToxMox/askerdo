// The Node a provider hook runs. The AskerDo package names its own copy here on
// a PC that had no Node 26, and that stays the answer so a later Node changes no hook.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, relative, resolve } from 'node:path';
import { nodeName, packageHome, packageLauncher, programFiles, programFilesOf } from '../../lib/places.mjs';
import { wordsFor } from './system-words.mjs';

export { packageHome };
// Where the package named none: Program Files, or on a Mac the link Homebrew or Node's own installer keeps through updates.
const macNodes = ['/opt/homebrew/bin/node', '/usr/local/bin/node'];
export const shared = process.platform === 'darwin' ? macNodes.find(path => existsSync(path)) ?? macNodes[0] : 'C:\\PROGRA~1\\nodejs\\node.exe';
export const hookNodeFile = local => join(packageHome(local), 'hook-node.txt');

// A shell reads the command, so the path must need no quotes. Letters of any language are plain.
export const plainPath = path => /^(?:[a-z]:\\[\p{L}\p{M}\p{N}_.\\~-]+\\node\.exe|\/[\p{L}\p{M}\p{N}_.\/-]+\/node)$/iu.test(path);

export function hookNode(local = programFiles()) {
  try {
    const path = readFileSync(hookNodeFile(local), 'utf8').trim();
    if (plainPath(path) && statSync(path).isFile()) return path;
  } catch { /* no package copy on this PC */ }
  return shared;
}

// Whether AskerDo itself could have written this Node into a hook, now or before the PC's Node changed.
export const hookNodeWas = path => path === shared || macNodes.includes(path) || plainPath(path) && /[\\/](?:AskerDo-T3|ASKERD~\w+)[\\/]node[\\/]node(?:\.exe)?$/i.test(path);

// The command the package leaves on a PC, or null where no package is installed.
export function packageCommand(local = programFiles(), platform = process.platform) {
  const file = local && packageLauncher(local, platform);
  return file && existsSync(file) ? file : null;
}
// How a person types it: PowerShell runs a quoted path only after an &. A Mac has one short form for its usual place.
export const typedCommand = (file, platform = process.platform) => platform === 'win32' ? '& "' + file + '"' :
  file === packageLauncher(programFilesOf(homedir(), {}, platform), platform) ? wordsFor(platform).run : '"' + file + '"';

export const inside = (folder, path) => {
  const rel = relative(resolve(folder).toLowerCase(), resolve(path).toLowerCase());
  return !!rel && !/^(\.\.|[a-z]:)/.test(rel);
};
// Whether this very code is a copy the package installed.
export const fromPackage = (local = programFiles()) => !!local && inside(join(packageHome(local), 'versions'), import.meta.dirname);

// The node command's own file, or undefined where this PC has none.
export const nodeOnPath = (env = process.env) => String(env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)
  .map(dir => join(dir.replace(/^"|"$/g, ''), nodeName())).find(file => existsSync(file));
