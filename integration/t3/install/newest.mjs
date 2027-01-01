// The newer AskerDo from its release page, after a press on Update in T3 (lib/t3-release.mjs starts this). It takes the
// file, proves whose it is, updates AskerDo's plugin for Claude first, and has the package's own setup do the rest.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, statfsSync, writeSync } from 'node:fs';
import { join, relative } from 'node:path';
import { boardUrl } from '../../../lib/board-call.mjs';
import { versionBehind } from '../../../lib/mod-core.mjs';
import { claudeHome, sandboxHome, storeRoot } from '../../../lib/node-helpers.mjs';
import { pluginHere } from '../../../lib/plugin-updates.mjs';
import { writeAtomic } from '../../../lib/store-io.mjs';
import { boardFirst, installedHere, lookForRelease, newerRelease, ownedHere, releaseFile, releaseFolder, stepsOf, updateDone, updateFile } from '../../../lib/t3-release.mjs';
import { findProgram } from '../codex-program.mjs';
import { nodeOnPath } from '../hook-node.mjs';
import { nativeProgram } from '../release/native.mjs';
import { watchedPins } from '../release/support-release.mjs';
import { screensFollow } from './progress.mjs';
import { ASKERDO_PUBLISHER, panelReceipt, programs, T3_PUBLISHER } from './check.mjs';
import { endTree, inWords, its, mac } from './system.mjs';
import { appAround, packagesIn, runsOn, versionOf } from './updates.mjs';

const HOUR = 3600000, STILL = 60000, BEAT = 1000, ROOM = 2.5e9;
const COMMAND = 'claude plugin update askerdo@askerdo';
const read = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };

const hashOf = async file => { const hash = createHash('sha256'); for await (const bytes of createReadStream(file)) hash.update(bytes); return hash.digest('hex'); };
// Takes the file, or keeps one that is whole already. Anything but the promised bytes is deleted.
export async function take({ url, size, sha256 }, file, had = () => {}, still = STILL) {
  try { if (statSync(file).size === size && await hashOf(file) === sha256) return; } catch { /* not here yet */ }
  const lost = new AbortController(), late = setTimeout(() => lost.abort(new Error('The download stopped.')), still), part = file + '.part';
  try {
    const answer = await fetch(url, { signal: lost.signal, headers: { 'User-Agent': 'AskerDo' } }).catch(error => { throw lost.signal.aborted ? error : new Error('GitHub could not be reached.'); });
    if (!answer.ok) throw new Error('GitHub answered ' + answer.status + ' for the file.');
    const hash = createHash('sha256'), out = openSync(part, 'w');
    let got = 0;
    try {
      for await (const bytes of answer.body) {
        late.refresh();
        if ((got += bytes.length) > size) break;
        hash.update(bytes);
        for (let at = 0; at < bytes.length;) at += writeSync(out, bytes, at);
        had(got);
      }
    } catch (error) { throw lost.signal.aborted || error.code ? error : new Error('The connection was lost during the download.'); }
    finally { closeSync(out); }
    if (got !== size || hash.digest('hex') !== sha256) throw new Error('The file is not the one the release page promises, so it was deleted.');
    renameSync(part, file);
  } finally { clearTimeout(late); rmSync(part, { force: true, maxRetries: 6 }); }
}

// The maker a valid signature names, by the number or team that no other maker has.
const maker = found => found?.valid ? found.who?.find(one => (mac ? /^[A-Z0-9]{10}$/ : /^1\.3\.6\.1\.4\.1\.311\.97(\.\d+){4}$/).test(one)) : undefined;
// Whether the file comes from the maker of the AskerDo in use. One this PC built itself names none, so on Windows
// AskerDo's own is asked for.
const wanted = inUse => { const makers = new Set(inUse.map(maker)); return makers.size === 1 && [...makers][0] || (mac ? undefined : ASKERDO_PUBLISHER); };
export const sameMaker = (file, inUse) => { const want = wanted(inUse); return !!want && maker(file) === want; };

// Runs a program to its end and gives its code and words.
function run(file, args, { env = process.env, minutes = 10, cwd } = {}) {
  const script = !mac && /\.(cmd|bat)$/i.test(file);
  return new Promise(done => {
    let said = '';
    const child = script ? spawn(join(process.env.SystemRoot, 'System32', 'cmd.exe'), ['/d', '/s', '/c', '""' + file + '" ' + args.join(' ') + '"'], { env, cwd, windowsVerbatimArguments: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn(file, args, { env, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const late = setTimeout(() => endTree(child.pid), minutes * 60000), end = code => { clearTimeout(late); done({ code, said }); };
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', text => { said += text; process.stdout.write(text); });
    child.on('error', error => { said += error.message; end(1); });
    // A server the program started can hold its output open, so its own end is what counts.
    child.on('exit', code => setTimeout(end, 500, code ?? 1));
  });
}

const dirs = dir => { try { return readdirSync(dir, { withFileTypes: true }).filter(one => one.isDirectory()).map(one => one.name); } catch { return []; } };
// The claude command, or the one Claude's own app keeps for itself, which puts none on the PATH. On a Mac that is
// claude-code/<version>/claude.app, and in early versions of the app a bare program there (anthropics/claude-code#90748, #36735).
export function findClaude(home, env = process.env, onMac = mac) {
  const found = findProgram('claude', { home, env, platform: onMac ? 'darwin' : process.platform });
  if (found) return found;
  const later = (a, b) => versionBehind(a.version, b.version) ? 1 : -1;
  if (onMac) {
    const at = join(home, 'Library/Application Support/Claude/claude-code');
    return dirs(at).sort((a, b) => later({ version: a }, { version: b })).flatMap(version => ['claude.app/Contents/MacOS/claude', 'claude'].map(file => join(at, version, file)))
      .find(file => statSync(file, { throwIfNoEntry: false })?.isFile()) ?? null;
  }
  const { LOCALAPPDATA: local, APPDATA: roaming } = env, packages = local ? join(local, 'Packages') : '';
  const apps = [...local ? dirs(join(local, 'Claude-Data')).map(name => join(local, 'Claude-Data', name)) : [], ...roaming ? [join(roaming, 'Claude')] : [],
    ...packages ? dirs(packages).filter(name => name.startsWith('Claude_')).map(name => join(packages, name, 'LocalCache/Roaming/Claude')) : []];
  return apps.map(app => join(app, 'claude-code')).flatMap(at => dirs(at).flatMap(version => dirs(join(at, version)).map(build => ({ version, file: join(at, version, build, 'claude.exe') }))))
    .filter(({ file }) => existsSync(file)).sort(later)[0]?.file ?? null;
}

// AskerDo's plugin for Claude, where this PC has one that is older. Its own first step then moves the local server along.
const olderPlugin = version => { const was = pluginHere(process.env); return !!was && versionBehind(was.version, version); };
async function plugin(version, home, part) {
  const env = process.env;
  part(1);
  const by = ' Run ' + COMMAND + ' in a terminal, start Claude once, then try again here.', claude = findClaude(home, env);
  if (!claude) throw new Error('AskerDo\'s plugin for Claude has to be updated first, and the claude program was not found. If you use Claude\'s app alone, open it and start a Code session there once, so the app fetches its own claude. Then try again here. Or run ' + COMMAND + ' in a terminal that has claude.');
  const { said } = await run(claude, ['plugin', 'update', 'askerdo@askerdo'], { env: { ...env, ...sandboxHome(env) && { CLAUDE_CONFIG_DIR: claudeHome(env) } } });
  const now = pluginHere(env);
  if (!now || versionBehind(now.version, version)) throw new Error('AskerDo\'s plugin for Claude could not be updated' + (lastLine(said) ? ': ' + lastLine(said) : '.') + by);
  part(2);
  const sync = await run(nodeOnPath(env) ?? process.execPath, [join(now.dir, 'hooks', 'sync.mjs')], { minutes: 3 });
  if (sync.code !== 0) console.log('The plugin is updated. Its first step ended with ' + sync.code + ', and Claude repeats it at its next start.');
}
const lastLine = text => text.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).at(-1)?.slice(0, 300) ?? '';

// What the package's own setup says when it ends without installing: what it marked, or else its last words.
export function whyNot(said) {
  const text = said.replace(/\r/g, ''), marked = /^ {2}STOP {2}(.+(?:\n {8}\S.*)?)/m.exec(text)?.[1];
  return (marked ?? text.trim().split(/\n\s*\n/).at(-1)).split('\n').map(line => line.trim()).filter(Boolean).slice(-4).join(' ').slice(0, 600);
}

// `setup` lends its lock and its records. Every way out of here either installed the version or says why not.
export async function installNewest(at, setup) {
  const { local } = at, file = updateFile(local), claim = read(file);
  if (claim?.state !== 'working') return;
  const { version } = claim;
  // The steps this PC needs, once they are known. The screens' is sure when the file is here.
  let doing = { step: 'look' }, steps;
  // Windows refuses a write while another program reads the file, so how it ended is worth a few tries.
  const note = (more, left = 20) => {
    try { writeAtomic(file, JSON.stringify({ version, pid: process.pid, at: Date.now(), ...more })); }
    catch (error) { if (!left) throw error; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250); note(more, left - 1); }
  };
  const beat = () => { try { note({ state: 'working', ...steps && { steps }, ...doing }, 0); } catch { /* the next one */ } };
  const step = (name, more) => { doing = { step: name, ...more }; console.log(new Date().toISOString() + ' ' + name); beat(); };
  const timer = setInterval(beat, BEAT);
  try {
    step('look');
    if (claim.again || !(Date.now() - read(releaseFile(local))?.at < HOUR)) await lookForRelease(local);
    const found = newerRelease(local);
    // It is in already, or a later one came out. The notice then shows that one, with what changed in it.
    if (!found || found.version !== version) return updateDone(local);
    if (ownedHere()) throw new Error('AskerDo runs from a development copy here, which its owner updates.');
    const board = await boardFirst(storeRoot(), found.needs);
    if (board === undefined) throw new Error('Your board at ' + new URL(boardUrl()).host + ' does not answer, so AskerDo cannot tell whether it is ready for ' + version + '.');
    if (board) throw new Error('Update your board at ' + board.at + ' first. It runs AskerDo ' + board.runs + ', and ' + version + ' needs ' + board.needs + ' or later.');
    const pins = watchedPins(join(at.root, panelReceipt(at).folder)), connector = ['board', 'finish'].map(kind => nativeProgram(at.native, pins[kind]));
    const now = programs([at.app, ...connector]), withPlugin = olderPlugin(version), { approved } = read(at.state) ?? {};
    const plan = (has, runs) => { steps = stepsOf({ plugin: withPlugin, screens: screensFollow(has, runs, approved, at) }); };
    plan(found.t3, now.of(at.app)?.version);
    // Nothing downloaded could match a Mac's own build, so it is told before the download.
    if (mac) { if (!wanted(connector.map(now.of))) throw new Error('The AskerDo on this Mac was built without a maker\'s name, so no download can be matched to it. Choose All changes, take the file for your Mac there and install it yourself once. After that Update works here.'); }
    // `update` looks in the folder itself, so a file lies one deeper until it is proven.
    const folder = releaseFolder(local), fresh = join(folder, 'new'), path = join(fresh, found.file.name), kept = join(folder, found.file.name);
    mkdirSync(fresh, { recursive: true });
    if (existsSync(kept)) renameSync(kept, path);
    for (const [dir, keep] of [[folder, 'new'], [fresh, found.file.name]]) for (const name of readdirSync(dir)) if (name !== keep) rmSync(join(dir, name), { recursive: true, force: true, maxRetries: 6 });
    const free = statfsSync(folder);
    if (free.bavail * free.bsize < ROOM) throw new Error('This needs 2.5 GB free on the drive while it works.');

    step('download', { had: 0, total: found.file.size });
    await take(found.file, path, had => { doing.had = had; });

    step('check');
    if (mac && spawnSync('/usr/bin/ditto', ['-x', '-k', path, fresh]).status !== 0) throw new Error('The file could not be unpacked.');
    const pack = packagesIn(fresh).find(one => versionOf(one.id) === version), signed = pack && mac ? appAround(pack.file) : pack?.file;
    if (!signed) throw new Error('The file holds no AskerDo ' + version + ' for this ' + its.pc + '.');
    const look = programs([at.app, signed, ...connector]), t3 = look.of(at.app);
    if (!sameMaker(look.of(signed), connector.map(look.of)) || mac && spawnSync('/usr/sbin/spctl', ['-a', '-t', 'exec', signed]).status !== 0) {
      rmSync(folder, { recursive: true, force: true, maxRetries: 6 });
      throw new Error(its.system + ' could not confirm that the file comes from the maker of the AskerDo you have, so it was deleted.');
    }
    if (!t3?.valid || !t3.who?.includes(T3_PUBLISHER)) throw new Error(its.system + ' could not confirm the T3 Code on this ' + its.pc + '.');
    if (!runsOn(pack, t3.version)) throw new Error('AskerDo ' + version + ' needs T3 Code ' + pack.t3 + ' or later, and this is ' + t3.version + '. Update T3 Code first.');
    plan(pack.t3, t3.version);
    const proven = file => join(folder, relative(fresh, file));
    renameSync(signed, proven(signed));

    if (withPlugin) { step('plugin'); await plugin(version, at.home, part => { Object.assign(doing, { part, of: 2 }); beat(); }); }

    step('install');
    // Another setup at work ends first, and one that was cut off is put right.
    await setup.settled();
    const { said } = await run(mac ? '/bin/sh' : proven(pack.file), [...mac ? [proven(pack.file)] : [], 'install', '--auto'], { cwd: local, minutes: 30 });
    if (versionBehind(installedHere(local)?.version, version)) throw new Error(whyNot(said) + ' The file is ' + proven(signed));
    // Going back held every later package. This one the user asked for.
    setup.unhold();
    updateDone(local);
  } catch (error) {
    console.log(error.stack);
    note({ state: 'failed', says: inWords(error) });
    process.exitCode = 1;
  } finally { clearInterval(timer); }
}
