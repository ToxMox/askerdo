/* T3 updates itself and keeps the AskerDo panel it had. This notices a changed T3 or a package put in
   AskerDo's own folder, and has the installed setup look for a match (docs/t3/install.md), or make one
   where the user turned that on (docs/t3/auto-build.md). */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { DEFAULT_CONFIG, accountHome, dataDir, isLiveRoot, loadConfig } from './node-helpers.mjs';
import { packageHome, packageLauncher, packageNode, programFiles, t3App, t3Stamp } from './places.mjs';
import { wordsFor } from '../integration/t3/system-words.mjs';

const sys = wordsFor(process.platform);

const inside = (home, path) => resolve(path).toLowerCase().startsWith(resolve(home).toLowerCase() + sep);
const stamp = (path) => { const at = statSync(path); return at.size + ':' + at.mtimeMs; };

/* What the build of a matching window last said about itself, or null. */
export function buildOf(local) {
  try { return JSON.parse(readFileSync(join(packageHome(local), 'build.json'), 'utf8')); } catch { return null; }
}
/* A build says it is at work every few seconds, so one that fell silent was cut off. */
export const buildDue = (was, now = Date.now()) => !!was && (was.state === 'making' ? now - was.at > 300000 : was.again <= now);

/* This PC's settings. One that never saved any has the defaults, and a file that cannot be read turns nothing on. */
export function pcConfig(env = process.env) {
  const dir = dataDir(env);
  return loadConfig(env) ?? (dir && existsSync(join(dir, 'config.json')) ? {} : DEFAULT_CONFIG);
}

/* How this PC follows T3. `how` tells one choice from another, since a new one is a reason to look at once. */
export function t3Follow(env = process.env) {
  const { t3Build: mode = 'off', t3Builder: own = '' } = pcConfig(env);
  return { mode, own, how: mode + ' ' + own };
}

const OLDER = 'The new ones need a newer AskerDo';
/* For T3's windows: whether this PC makes the window itself, the build at work with the part it is at, and the one thing
   to say when it could not. One that is made is being put in, its last part. */
export function windowFollows(local, now = Date.now()) {
  const was = buildOf(local), late = was?.state === 'made' && now - was.at > 600000;
  if (was?.state === 'making' ? !buildDue(was, now) : was?.state === 'made' && !late) return was.step === 'look' ? {} : { making: { t3: was.t3, step: was.state === 'made' ? 'install' : was.step, ...(was.total && { had: was.had, total: was.total }) } };
  if (was?.state === 'waiting' && !was.older && !was.behind && was.waits < 8) return { making: { t3: was.t3, step: 'waiting' } };
  const says = was?.state === 'changed' ? OLDER + ', because T3 changed code it relies on.'
    : was?.state === 'waiting' ? was.older ? was.waits > 2 ? OLDER + '.' : undefined : was.behind ? 'There are none for this T3 version. The new ones come by themselves after T3\'s next update.' : 'The new ones are not out yet. AskerDo puts them in by itself once they are.'
    : was?.tries > 2 ? 'AskerDo could not make the new ones on this ' + sys.pc + ' yet. It keeps trying by itself.'
    : late ? 'The new ones are ready but could not be put in. ' + sys.command + ' update does it.' : undefined;
  return says ? { t3: was.t3, says } : {};
}

/* An install was cut off, before or after its version was in place. The look puts it right, whatever else there is to do. */
function cutOff(base) {
  try { const { pending, unfinished } = JSON.parse(readFileSync(join(base, 'state.json'), 'utf8')); return !!(pending || unfinished); } catch { return false; }
}

/* The AskerDo a window would be made from, and whether the user went back: another one is a reason to look again. */
function madeFrom(base) {
  try { const { current, hold } = JSON.parse(readFileSync(join(base, 'state.json'), 'utf8')); return (current?.id ?? '') + (hold ? ' held' : ''); } catch { return ''; }
}

/* What a package is called: a program or script on Windows, and on a Mac a script or the app that holds one. */
export const packageFile = (name, platform = process.platform) => (platform === 'darwin' ? /\.(command|app)$/i : /\.(cmd|exe)$/i).test(name);

/* What an update could follow from, or null while there is nothing to install, make or clear away. `on` is how T3 is
   followed here, or false. */
export function updateMark(local, on = false) {
  const base = packageHome(local), folder = join(base, 'packages');
  try {
    statSync(packageLauncher(local));
    const was = buildOf(local), build = on ? ['build ' + on + madeFrom(base) + (buildDue(was) ? ':' + was.at : '')] : existsSync(join(base, 'build')) ? ['clear'] : [];
    if (cutOff(base)) build.push('cut off');
    const packages = (existsSync(folder) ? readdirSync(folder) : []).filter((name) => packageFile(name)).map((name) => name + ':' + stamp(join(folder, name)));
    return packages.length || build.length ? [stamp(t3Stamp(t3App(local))), ...packages, ...build].join('|') : null;
  } catch { return null; }
}

/* Node itself, not its .cmd: a detached cmd has no console, so what it starts would open a window. */
function update(local) {
  const base = packageHome(local), version = readFileSync(join(base, 'current.txt'), 'utf8').trim();
  spawn(packageNode(local), [join(base, 'versions', version, 'integration', 't3', 'install', 'setup.mjs'), 'update', '--auto'],
    { cwd: local, detached: true, windowsHide: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

/* A setup at work turns another one away, so the look waits for it: it runs once for each mark. */
function setupRuns(local) {
  try { process.kill(JSON.parse(readFileSync(join(packageHome(local), 'busy.json'), 'utf8')).pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/* A mark counts once it stood still for one step, so a file still being copied is not read. */
export function updateWatch(local, run = update, on = () => false) {
  let seen = null, done = null;
  return () => {
    const mark = updateMark(local, on()), still = mark === seen;
    seen = mark;
    /* turned off and on again, the same state is a new reason to look */
    if (!mark) done = null;
    if (!mark || !still || mark === done || setupRuns(local)) return false;
    done = mark;
    try { run(local); } catch { /* being installed or removed */ }
    return true;
  };
}

/* Only the live store reaches the T3 on this PC. Any other reaches one inside its scratch home. */
export const reached = (root, env) => {
  const local = programFiles(env), home = env.ASKERDO_SANDBOX_HOME;
  return ['win32', 'darwin'].includes(process.platform) && local && (home ? inside(home, local) : isLiveRoot(root, homedir, accountHome)) ? local : null;
};
const builds = (env) => { const { mode, how } = t3Follow(env); return ['ready', 'on'].includes(mode) && how; };
export function followedHere(root, env = process.env) {
  const local = reached(root, env);
  return local && builds(env) ? windowFollows(local) : undefined;
}
export function startUpdateWatch(root, env = process.env, every = 10000) {
  const local = reached(root, env);
  if (!local) return null;
  const timer = setInterval(updateWatch(local, update, () => builds(env)), every);
  timer.unref();
  return timer;
}
