// Give a PC without Claude startup the same CLI. An existing launcher is
// owned by its installer. Do not import it or edit any settings. Only one
// whose AskerDo copy is gone, or was left behind by a removed Claude plugin,
// is replaced, as the Claude sync does.
import { randomUUID } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deadLauncher, launcherTarget } from '../../lib/launcher.mjs';
import { cliLauncher, pluginRoot, replacedCopy, sandboxHome } from '../../lib/node-helpers.mjs';

const stat = path => lstatSync(path, { throwIfNoEntry:false });
function folder(home, install) {
  if (!isAbsolute(home) || (install && (!stat(home)?.isDirectory() || relative(home, realpathSync.native(home)))))
    throw new Error('Expected a local home folder.');
  let dir = home;
  for (const name of ['.claude','askerdo']) {
    dir = join(dir,name);
    if (install) mkdirSync(dir,{recursive:true,mode:0o700});
    const entry = stat(dir);
    if (entry && (!entry.isDirectory() || relative(dir,realpathSync.native(dir))))
      throw new Error('Check the launcher folder for links or conflicting files.');
  }
  return dir;
}

export function launcherStatus(home, env = process.env) {
  try {
    const file = join(folder(home,false),'cli.mjs');
    const info = stat(file);
    if (!info) return 'absent';
    if (!info.isFile() || info.nlink !== 1) return 'unavailable';
    if (info.size < 65536 && readFileSync(file,'utf8') === cliLauncher()) return 'current';
    return deadLauncher(file, env) ? 'stale' : 'different';
  } catch { return 'unavailable'; }
}

function target() {
  const sandbox = sandboxHome();
  if (sandbox?.problem || sandbox?.from === 'ASKERDO_ROOT' || replacedCopy() ||
      !stat(join(pluginRoot,'bin','askerdo.mjs'))?.isFile())
    throw new Error('Check the selected home and the AskerDo checkout.');
  const home = sandbox?.home ?? homedir();
  const status = launcherStatus(home);
  if (status === 'unavailable') throw new Error('Check the launcher location for a link or unreadable file.');
  return { home, status };
}

const needed = status => status === 'absent' || status === 'stale';
function createLauncher(home) {
  const dir = folder(home,true), file = join(dir,'cli.mjs');
  const temp = join(dir,'.launcher-' + randomUUID());
  writeFileSync(temp,cliLauncher(),{flag:'wx',mode:0o600});
  try {
    if (launcherStatus(home) === 'stale') renameSync(temp,file);
    else linkSync(temp,file);
  } finally { if (stat(temp)) unlinkSync(temp); }
}

// Keep the original launcher-only entry point independent of the PC data
// directory. A new empty directory never displaces a legacy config.json.
export function setupPc(install) {
  const { home, status } = target();
  const dir = folder(home, false);
  const pc = join(dir, 'pc');
  const info = stat(pc);
  if (info && (!info.isDirectory() || relative(pc, realpathSync.native(pc))))
    throw new Error('Check the PC data folder for a link or conflicting file.');
  // Read before a replacement, so the report can say what it pointed at.
  const pointed = launcherTarget(join(dir, 'cli.mjs'));
  const missing = [...(needed(status) ? [join(dir, 'cli.mjs')] : []), ...(!info ? [pc] : [])];
  if (install && missing.length) {
    if (needed(status)) createLauncher(home);
    if (!info) mkdirSync(pc, { mode: 0o700 });
  }
  return { checkout: pluginRoot, launcher: join(dir, 'cli.mjs'), launcherStatus: install && needed(status) ? 'current' : status,
    launcherTarget: pointed, replaces: status === 'stale', pc, create: install ? [] : missing, created: install ? missing : [] };
}

function main(args) {
  const install = args.length === 1 && args[0] === '--install';
  if (args.length && !install) throw new Error('Preview without arguments or use --install.');
  const { home, status } = target();
  if (status === 'current') return 'This checkout already supplies the shared launcher.';
  if (status === 'different') throw new Error('The existing launcher differs from this checkout. Use node bin/askerdo.mjs for this copy.');
  if (!install) return (status === 'stale' ? 'Its AskerDo copy is missing or retired. Would replace ' : 'Would create ') + join(home,'.claude','askerdo','cli.mjs') + ' for ' + pluginRoot +
    '. Run with --install to write only the launcher.';
  createLauncher(home);
  return (status === 'stale' ? 'Replaced' : 'Created') + ' the shared launcher. Check it with node "$HOME/.claude/askerdo/cli.mjs" status --t3.';
}

if (import.meta.main ?? (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try {
    const args = process.argv.slice(2);
    if (args[0] === 'hooks') {
      const { setupHooks } = await import('./global-hooks.mjs');
      console.log(JSON.stringify(await setupHooks(args.slice(1)),null,2));
    } else console.log(main(args));
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
