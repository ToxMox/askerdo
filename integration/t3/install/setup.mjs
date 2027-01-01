// Installs, updates, goes back and removes AskerDo in T3 on this PC. Runs on the
// Node inside the package. Shows its plan and asks once before the first write.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { serverCopy } from '../../../lib/board-ensure.mjs';
import { versionBehind } from '../../../lib/mod-core.mjs';
import { storeRoot } from '../../../lib/node-helpers.mjs';
import { nodeName, packageLauncher, programFiles, programFilesOf } from '../../../lib/places.mjs';
import { setupLocations } from '../global-hooks.mjs';
import { hookNodeFile, inside, plainPath, typedCommand } from '../hook-node.mjs';
import { earlierHooks, olderCopy, place, setupHealth, titles } from '../pc-setup.mjs';
import { deployBuild, goBack, previousBuild, recover, repairBuild, watchedInstall } from '../release/live.mjs';
import { checkInstalledNative, hasSignature, nativeProgram } from '../release/native.mjs';
import { distribution, parseRelease, releases } from '../release/store.mjs';
import { watchedPins } from '../release/support-release.mjs';
import {
  applyChats, applyLauncher, chatRows, commandLine, connects, joinBoard, makeBoard, joinFrom, keptText, launcherCopy, launcherFile, ownServer, removeLauncher, reviewChats, setConnects,
  startServer, stopServer, undoChats, undoRows,
} from './chats.mjs';
import { chosenFolder, panelReceipt, places, programs, readPc, samePlace, T3_PUBLISHER } from './check.mjs';
import { installedCommand, treeHashes } from './files.mjs';
import { powershell } from './powershell.mjs';
import { builderLines, endBuild, follow, followLines } from './follow.mjs';
import { installNewest } from './newest.mjs';
import { progress } from './progress.mjs';
import { newerRelease } from '../../../lib/t3-release.mjs';
import { copyText, inWords, its, mac, networkNote, press, runPackage, signIn, signInNote, usersOf } from './system.mjs';
import { appAround, bestPackage, sources } from './updates.mjs';

const line = mac ? '\n' : '\r\n';
const say = (...lines) => console.log(lines.join('\n'));
class Plain extends Error {}
const stop = (...lines) => { throw new Plain(lines.join('\n')); };
const at = places({ home: setupLocations().home, local: programFiles() ?? programFilesOf(homedir()) });
const read = path => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
const gone = path => rmSync(path, { recursive: true, force: true, maxRetries: 3 });
const inShell = (...args) => typedCommand(packageLauncher(at.local)) + ' ' + args.join(' ');

function save(path, text, mode) {
  const temp = path + '.' + randomUUID();
  writeFileSync(temp, text, { flag: 'wx', flush: true, mode });
  renameSync(temp, path);
}
function state() {
  const data = read(at.state) ?? { format: 1, current: null, previous: null, pending: null, own: { native: [], panel: null, chats: false, connect: false } };
  // After going back, this older version still has to read the receipt of the newer one.
  for (const record of [data.current, data.previous, data.pending]) if (parseRelease(record?.panel?.release)) releases.set(record.panel.release, 'nightly');
  return data;
}
const store = data => save(at.state, JSON.stringify(data, null, 2) + '\n');

// One setup at a time. A process that ended without cleaning up does not block the next.
async function busy(stage) {
  mkdirSync(at.base, { recursive: true });
  const file = join(at.base, 'busy.json'), auto = process.argv.includes('--auto'), looks = auto && process.argv[2] === 'update';
  let theirs;
  for (let left = 180; ; left--) {
    const { pid: other, stage: unpacked, auto: unasked } = read(file) ?? {};
    let runs = !!other && other !== process.pid;
    if (runs) try { process.kill(other, 0); } catch (error) { runs = error.code === 'EPERM'; }
    theirs = unpacked;
    if (!runs) break;
    // AskerDo's own look for an update is no setup the user can see, so their command and a press on Update wait for it.
    if (looks || !unasked || !left) stop('Another AskerDo setup is running on this ' + its.pc + '. Let it finish, then try again.');
    if (left === 180 && !process.argv.includes('--json')) say('AskerDo is looking for an update by itself. This goes on when that is done.');
    await wait(1000);
  }
  save(file, JSON.stringify({ pid: process.pid, stage, auto }));
  // A closed window leaves its unpacked package behind. One that never got this far may still be unpacking.
  const work = join(at.base, 'work');
  for (const name of existsSync(work) ? readdirSync(work) : []) {
    const left = join(work, name);
    try { if (!samePlace(left, stage) && (left === theirs || Date.now() - statSync(left).mtimeMs > 300000)) gone(left); } catch { /* in use */ }
  }
  return () => rmSync(file, { force: true });
}

const appOf = record => join(at.versions, record.id);
const name = record => record.adopted ? 'the panel that was here before' : 'AskerDo ' + record.version + ' (' + record.id.slice(record.version.length + 1) + ')';
const newest = data => [data.current, data.previous].find(record => record && !record.adopted);

// Steps that touch files other programs read run from the version they belong to.
function runVersion(record, ...args) {
  const result = spawnSync(at.node, [join(appOf(record), 'integration/t3/install/setup.mjs'), ...args],
    { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.status !== 0) throw new Error(result.stderr?.trim() || 'A step did not finish.');
  return JSON.parse(result.stdout);
}

function useVersion(data) {
  save(join(at.base, 'current.txt'), newest(data).id + line);
  const file = packageLauncher(at.local);
  // cmd may be reading this very file, so an identical one stays.
  if (!existsSync(file) || readFileSync(file, 'latin1') !== installedCommand) save(file, installedCommand, 0o755);
}

// Points every shared part at the version in use. Used by an install, a way back and a tidy-up.
async function connectVersion(data, { add = false, command = false, stopped = false } = {}) {
  const record = newest(data), open = [];
  const failed = (problem, fix) => open.push({ problem, fix });
  if (command || launcherCopy(at)?.ours) try { runVersion(record, 'apply-launcher', JSON.stringify({ add: command })); }
  catch (error) { failed('The AskerDo command was not set up. ' + error.message, 'Run ' + inShell('setup')); }
  const runs = await serverCopy(storeRoot());
  if (add || stopped || data.own.chats || runs && inside(at.versions, runs.dir)) {
    const server = await startServer(at, appOf(record));
    if (!server.ok) failed('AskerDo\'s local server did not start. ' + server.said, 'Run ' + inShell('run', 'board'));
  }
  if (add || data.own.chats) {
    data.own.chats = true;
    store(data);
    try {
      const { kept, problems, waiting = [] } = runVersion(record, 'apply-chats');
      for (const k of kept) failed('Left as it is: ' + keptText(k), 'Once that is settled, run ' + inShell('setup'));
      open.push(...problems, ...waiting);
    } catch (error) { failed('Codex and Antigravity were not set up. ' + error.message, 'Run ' + inShell('setup')); }
  }
  return open;
}

// Takes back what other programs read. Everything here is safe to repeat.
async function disconnect(data) {
  await undoChats(at);
  if (data.own.connect) setConnects(at, installedApp(data), false);
  await stopServer(at, true);
  removeLauncher(at);
  Object.assign(data.own, { chats: false, connect: false });
}
const installedApp = data => newest(data) ? appOf(newest(data)) : join(import.meta.dirname, '../../..');

// Another window of the AskerDo in use, made for another T3.
const sameApp = (a, b) => !!a && !a.adopted && a.version === b.version && a.commit === b.commit;
// The rest of an install whose version is in place.
async function finishRest(data) {
  useVersion(data);
  await connectVersion(data, data.unfinished);
  delete data.unfinished;
  store(data);
  prune(data);
}

// A stopped install left the earlier version working. Put away what it had started, or do the rest of one that had its
// version in place.
async function settle(quiet = false) {
  const undone = recover(at.local);
  if (undone === 'busy') stop('Another AskerDo setup is changing the panel. Let it finish, then run this again. If none is running, try again in ten minutes.');
  const data = state();
  const now = panelReceipt(at), back = previousBuild(at.local);
  const before = data.current?.panel?.digest ?? data.pending?.over, { window } = data.pending ?? {};
  // A window leaves the way back to the version before, so there is none to the window it replaced.
  if (window && now?.selected === window.panel.digest && before !== now.selected) Object.assign(data, { current: window, pending: null, unfinished: { stopped: true } });
  if (!data.pending) {
    if (!data.unfinished) return data;
    if (!quiet) say('The last install was stopped before it finished. Its version is in place, and the rest is done now.', '');
    await finishRest(data);
    return data;
  }
  if (before && now?.selected === data.pending.panel.digest && before !== now.selected && back?.selected === before) goBack(at.local);
  if (newest(data) && existsSync(at.node)) { useVersion(data); await connectVersion(data); }
  else if (existsSync(at.node)) await disconnect(data);
  if (!quiet) say(before ? 'The last change was stopped before it finished. The version from before it has been put back.' :
    'The last install was stopped before it finished. This one starts again from the beginning.', '');
  data.pending = null;
  store(data);
  return data;
}

function verifyStage(stage) {
  const manifest = read(join(stage, 'manifest.json'));
  const damaged = ['This package is damaged or incomplete, so nothing was changed.', 'Copy it again from where you got it, then run it again.'];
  if (manifest?.format !== 1 || !/^[\w.-]{1,80}$/.test(manifest.id)) stop(...damaged);
  const found = treeHashes(stage);
  delete found['manifest.json'];
  const missing = Object.keys(manifest.files).filter(name => !found[name]);
  if (missing.length) stop('Some files of this package disappeared while it was unpacked, for example ' + missing[0] + '.', 'Nothing was changed.',
    'Antivirus software may have removed them. Look at its history, then run this again.');
  if (Object.keys(found).length !== Object.keys(manifest.files).length ||
      Object.entries(found).some(([name, hash]) => manifest.files[name] !== hash)) stop(...damaged);
  // The panel names the helpers it opens. A mixed package would fail only when a chat connects.
  try {
    const { release, digest } = manifest.panel, pins = watchedPins(join(stage, 'panel'));
    if (distribution(join(stage, 'panel'), undefined, undefined, null, release) !== digest) throw new Error();
    for (const kind of ['board', 'finish']) if (pins[kind] !== manifest.native[kind].digest ||
      checkInstalledNative(join(stage, 'native'), kind, pins[kind]) !== manifest.native[kind].sha256) throw new Error();
  } catch { stop('The parts of this package do not belong together, so nothing was changed.', 'Ask whoever gave it to you for a new one.'); }
  return manifest;
}

const mark = { ok: '  ok    ', note: '  note  ', stop: '  STOP  ' };
const show = lines => { for (const { state: kind, text, next } of lines) say(mark[kind] + text + (next ? '\n        ' + next : '')); };

const works = check => { try { return check(); } catch { return false; } };
// One name for all of a version's own files, so a check without the package can tell they changed.
const appFiles = manifest => Object.fromEntries(Object.entries(manifest.files).filter(([file]) => file.startsWith('app/')).map(([file, hash]) => [file.slice(4), hash]));
const appDigest = files => createHash('sha256').update(JSON.stringify(Object.entries(files).sort(([a], [b]) => a < b ? -1 : 1))).digest('hex');
// Whether this version's own files are on this PC as the package has them.
function appWhole(manifest) {
  return works(() => appDigest(treeHashes(join(at.versions, manifest.id))) === appDigest(appFiles(manifest)));
}

// How the connector on this PC compares with the package's. `other` is whole and does the same: a build from another
// time, or the unsigned one of a package that is signed now. A signed one stays when the package has none.
function connectorHere(stage, kind, { digest, sha256 }) {
  if (!existsSync(join(at.native, digest))) return 'missing';
  try {
    if (checkInstalledNative(at.native, kind, digest) === sha256) return 'same';
    const [here, comes] = [at.native, join(stage, 'native')].map(dir => hasSignature(readFileSync(nativeProgram(dir, digest))));
    return here && !comes ? 'same' : 'other';
  } catch { return 'damaged'; }
}

// Which installed parts differ from the ones that were installed.
const hashed = new Map();
function damage(data, manifest, connector) {
  return { panel: !works(() => watchedInstall(at.local, { seen: hashed })), helpers: connector.includes('damaged'),
    app: data.current?.id === manifest.id && !appWhole(manifest) };
}

async function planOf(data, pc, manifest, invite, stage) {
  const connector = Object.entries(manifest.native).map(([kind, one]) => connectorHere(stage, kind, one));
  const own = [], broken = damage(data, manifest, connector);
  broken.panel &&= !!pc.receipt;
  const folder = join(at.root, pc.receipt?.folder ?? manifest.panel.release);
  const same = pc.receipt?.selected === manifest.panel.digest;
  own.push([broken.panel ? 'Repair' : pc.receipt ? same ? 'Keep' : 'Update' : 'Add', 'the AskerDo panel for T3', folder]);
  own.push([broken.helpers ? 'Repair' : connector.includes('missing') ? 'Add' : connector.includes('other') ? 'Update' : 'Keep',
    'the AskerDo connector, which connects a thread to your board' + (pc.connectorBy ? ', signed by ' + pc.connectorBy : ''), at.native]);
  own.push([broken.app ? 'Repair' : data.current ? 'Update' : 'Add', 'AskerDo\'s own commands', at.base]);
  own.push(['Allow', 'a package you put in this folder to install itself when T3 is updated. It changes only what this list names', at.packages]);
  own.push([!pc.ownNode ? 'Add' : pc.ownNode === manifest.node ? 'Keep' : 'Update', 'a copy of Node ' + manifest.node + ' that only AskerDo uses', dirname(at.node)]);
  const shared = await sharedPlan(pc, invite);
  own.push(...shared.board);
  // One that a thread held at the last install is still to be put in.
  return { own, same, waits: connector.includes('other'), broken, invite, ...shared };
}

// What an answer of y changes outside AskerDo's own folders.
async function sharedPlan(pc, invite) {
  const other = [], notes = [], board = [];
  let review = { changes: [], kept: [], approval: null };
  try { review = await reviewChats(at, nodeForHooks(pc) !== ''); } catch (error) { notes.push(error.message); }
  const older = await olderCopy(place(process.env, at.home));
  if (older) notes.push(older.problem + ' ' + older.fix);
  notes.push(...(review.waiting ?? []).map(({ problem, fix }) => problem + ' ' + fix));
  if (review.changes.some(c => c.target === 'antigravity-t3' && c.action === 'add')) notes.push(titles);
  const elsewhere = review.owner === 'checkout';
  if (elsewhere) notes.push('Another AskerDo copy already set up Codex and Antigravity here, so their entries stay as they are.');
  else {
    other.push(...chatRows(review));
    notes.push(...review.kept.map(k => 'Left as it is: ' + keptText(k)));
  }
  const file = launcherFile(at), command = ['absent', 'stale'].includes(pc.launcher);
  if (command) other.push([pc.launcher === 'stale' ? 'Repair' : 'Add', 'the AskerDo command', file]);
  // A board on this PC runs in the local server, so choosing one is choosing both.
  if ((!elsewhere || invite?.here) && !await serverCopy(storeRoot())) {
    (invite?.here ? board : other).push(['Start', 'AskerDo\'s local server, now and each time you sign in, with its ' + its.tray, signIn(at.home)]);
    if (mac) notes.push(signInNote, ...invite?.here ? [] : [networkNote]);
  }
  if (invite?.here) board.unshift(['Add', 'a board on this ' + its.pc + ', which no other ' + its.other + ' can reach', join(storeRoot(), 'board-host')]);
  else if (invite) board.push(['Join', 'the AskerDo board at ' + invite.url, join(dirname(file), 'pc')]);
  return { board, other, notes, command, elsewhere };
}

const rows = list => list.forEach(([verb, what, path]) => say('  ' + verb.padEnd(8) + what, '          ' + path));

// One reader for every question: a Windows console can stop answering a new one after a paste.
let reader;
const asked = () => { reader?.close(); reader = null; };
async function prompt(question, { pasted = false } = {}) {
  reader ??= createInterface({ input: process.stdin, output: process.stdout });
  // The other lines of a paste arrive at once. Left behind, they would answer the next question.
  const more = [], keep = text => more.push(text);
  if (pasted) reader.on('line', keep);
  try {
    const first = await reader.question(question + ' ');
    if (pasted) await wait(300);
    return [first, ...more].join('\n').trim();
  } finally { reader.off('line', keep); }
}

async function ask(question, answers, flags) {
  if (flags.yes) return flags.own && answers.includes('o') ? 'o' : flags.connect && answers.includes('c') ? 'c' : answers[0];
  if (!process.stdin.isTTY) stop('Nothing was changed, because this window cannot ask you a question.',
    'Run it in a ' + its.shell + ' window, or add --yes to accept the plan above.');
  for (;;) {
    const text = (await prompt(question)).toLowerCase(), answer = { yes: 'y', no: 'n' }[text] ?? text;
    if (answers.includes(answer)) { asked(); return answer; }
    say('Type one of: ' + answers.join(', '));
  }
}

// One answer covers the whole list. Connecting is its own letter, so nobody turns it on by accident. Entries that are
// there already move with every version, so an update cannot leave them alone and does not offer to.
function approve(plan, flags, data) {
  const answers = ['y', 'n'], lines = ['  y   yes'];
  if (!connects()) { answers.splice(1, 0, 'c'); lines.push('  c   yes, and let AskerDo read T3 for a thread that picks up a track, so the panel shows its agents and context'); }
  if (plan.other.length && !data.own.chats) { answers.splice(-1, 0, 'o'); lines.push('  o   only AskerDo\'s own folders' + (plan.invite ? plan.invite.here ? ' and the board, with the local server that runs it' : ' and the board' : '') + ', leaving Codex, Antigravity and the rest alone'); }
  say(...lines, '  n   no, change nothing', '');
  return ask('Go ahead? ' + answers.join(', ') + ':', answers, flags);
}

// Asked before the list, so the list can name the board. Without a question only its own option makes one.
async function chooseBoard(pc, flags) {
  if (pc.board) return null;
  if (flags.here && flags.board) stop('Choose one of --board-here and --board. Nothing was changed.');
  if (flags.here) return { here: true };
  if (flags.board) return joinFrom(flags.board + ' ' + (flags.code ?? '') + (flags.device ? ' --device ' + flags.device : '')) ?? stop('--board needs --code with it. Nothing was changed.');
  if (flags.yes || pc.unread || flags.only === 'check' || !process.stdin.isTTY) return null;
  say('', 'Do you want an AskerDo board? It keeps your questions, tracks and decisions. The panel is empty without one.',
    '  b   yes, make one on this ' + its.pc + '. You can move it to a server later, when you add a second ' + its.other,
    '  j   yes, join the board another ' + its.other + ' of yours is on. You need a code from that ' + its.other,
    '  n   not now', '');
  for (;;) {
    const text = await prompt('Board? b, j, n:', { pasted: true }), answer = text.toLowerCase(), invite = joinFrom(text);
    if (invite) return invite;
    if (['b', 'board'].includes(answer)) return { here: true };
    if (['n', 'no'].includes(answer)) return null;
    if (!['j', 'join'].includes(answer)) { say('Type one of: b, j, n'); continue; }
    say('On that ' + its.other + ' choose Add a PC in the ' + its.icon + ', or run askerdo join-code. Paste the line you get, or press Enter to go back.');
    for (;;) {
      const line = await prompt('Address and code:', { pasted: true }), found = joinFrom(line);
      if (found) return found;
      if (!line) break;
      say('That needs the board address and the code after it.');
    }
  }
}

// The files the user said yes to. An update that asks nothing stays inside them.
const approved = (data, list) => { data.approved = [...new Set([...data.approved ?? [], ...list.map(([, , path]) => path)])]; };
const skip = (data, id) => { if (id) data.skip = [...new Set([...data.skip ?? [], id])]; };
const unapproved = (data, plan) => !data.approved?.includes(at.packages) || data.own.chats && plan.other.some(([, , path]) => !data.approved.includes(path));

// The shared part of an answer, after the version is in place. Returns what is still open.
async function connect(data, { answer, invite, plan, stopped }) {
  const open = [], sharing = answer === 'y' || answer === 'c', app = installedApp(data);
  if (invite?.here) {
    say('Making the board');
    const made = makeBoard(at, app);
    if (made.ok) say('The board on this ' + its.pc + ' is ready.');
    else open.push({ problem: 'The board on this ' + its.pc + ' was not made: ' + made.said + '. AskerDo itself is installed.', fix: 'To try again run ' + inShell('run', 'board', 'here') });
  } else if (invite) {
    const joined = joinBoard(at, app, invite);
    if (!joined.ok) open.push({ problem: 'This ' + its.pc + ' did not join the board: ' + joined.said + '.', fix: 'Get a new code, then run ' + inShell('run', 'join', '<board address>', '<code>') });
  }
  if (answer === 'c') {
    const on = setConnects(at, app, true);
    if (on.ok) data.own.connect = true;
    else open.push({ problem: 'Connecting T3 threads was not turned on. ' + on.said, fix: 'Run ' + inShell('run', 'settings', 'set', 't3Connect', 'on') });
    store(data);
  }
  open.push(...await connectVersion(data, { add: sharing && !plan.elsewhere, command: sharing && plan.command, stopped }));
  return open;
}

// The version this AskerDo was built with, because the window it makes for a new T3 takes no other.
function installNode(stage, pc, manifest) {
  if (pc.ownNode === manifest.node) return;
  mkdirSync(dirname(at.node), { recursive: true });
  const fresh = at.node + '.new', old = at.node + '.' + randomUUID();
  // macOS remembers the signature of a program that was written over, so this is always a new file.
  rmSync(fresh, { force: true });
  copyFileSync(join(stage, 'node', nodeName()), fresh);
  // Open chats may be running the old one. Windows lets it be renamed, not deleted.
  if (existsSync(at.node)) renameSync(at.node, old);
  renameSync(fresh, at.node);
  try { rmSync(old, { force: true }); } catch { /* prune removes it later */ }
}

function installHelpers(stage, manifest) {
  mkdirSync(at.native, { recursive: true, mode: 0o700 });
  for (const [kind, one] of Object.entries(manifest.native)) {
    const { digest } = one, path = join(at.native, digest), here = connectorHere(stage, kind, one);
    if (here === 'same') continue;
    const temp = join(at.native, '.new-' + randomUUID());
    try {
      mkdirSync(temp, { mode: 0o700 });
      cpSync(join(stage, 'native', digest), join(temp, digest), { recursive: true });
      checkInstalledNative(temp, kind, digest);
      if (here !== 'missing') try { renameSync(path, join(temp, 'old')); } catch (error) {
        // A thread runs it, and Windows lets nobody move it. It does the same as the new one, so it stays.
        if (here !== 'other' || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
        continue;
      }
      try { renameSync(join(temp, digest), path); }
      // A scanner can hold the new files. The one threads use goes back before `temp` goes.
      catch (error) { if (here !== 'missing') renameSync(join(temp, 'old'), path); throw error; }
    } finally { gone(temp); }
  }
}

async function installApp(stage, record) {
  const path = appOf(record), temp = join(at.versions, '.new-' + randomUUID());
  mkdirSync(at.versions, { recursive: true });
  try {
    cpSync(join(stage, 'app'), temp, { recursive: true });
    // A server that just stopped lets go of its folder a moment later.
    for (let left = 20; existsSync(path); left--) {
      try { renameSync(path, temp + '-old'); }
      catch (error) { if (!left || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error; await wait(500); }
    }
    renameSync(temp, path);
  } finally { gone(temp); gone(temp + '-old'); }
}

// Program Files has no Node 26 here: hooks run the included copy, by a path that needs no quotes.
// Null keeps what the hooks name already, '' means there is no such path.
function nodeForHooks(pc) {
  if (pc.systemNode || existsSync(hookNodeFile(at.local))) return null;
  if (plainPath(at.node)) return at.node;
  if (mac) return '';
  const short = powershell('(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:LOOK_AT).ShortPath', { LOOK_AT: at.local });
  const path = join(short || at.local, relative(at.local, at.node));
  return plainPath(path) ? path : '';
}

// Keep the version in use and the one before it. A file still open stays until next time.
function prune(data) {
  const kept = [data.current, data.previous].filter(Boolean);
  const versions = new Set(kept.map(record => record.id));
  const native = new Set(kept.flatMap(record => record.native ?? []));
  const drop = (folder, keep, only = () => true) => {
    if (!existsSync(folder)) return;
    for (const name of readdirSync(folder)) if (!keep.has(name) && only(name)) { try { gone(join(folder, name)); } catch { /* in use */ } }
  };
  drop(at.versions, versions);
  drop(at.native, native, name => name.startsWith('.new-') || data.own.native.includes(name) && !kept.some(record => record.adopted));
  drop(dirname(at.node), new Set([basename(at.node)]));
}

async function install(flags) {
  const { stage } = flags;
  if (!stage) stop('To install or update, run the package file you were given.');
  const manifest = verifyStage(stage);
  say(name(manifest).replace('AskerDo', 'AskerDo for T3'), '');
  const release = await busy(stage);
  let data, changed = false, stopped = false;
  try {
    data = flags.only === 'check' ? state() : await settle();
    const pc = await readPc(at, manifest, { file: process.env.PACKAGE, connector: Object.values(manifest.native).map(({ digest }) => nativeProgram(join(stage, 'native'), digest)) });
    say('This ' + its.pc);
    show(pc.lines);
    if (pc.lines.some(line => line.state === 'stop')) stop('', 'Nothing was installed or changed.');
    const shown = progress(at, { version: manifest.version, t3: manifest.panel.release.slice(1), running: pc.t3, approved: data.approved });
    if (flags.only !== 'check') shown.part('read');
    const invite = await chooseBoard(pc, flags);
    // Every installed file is read once, and many updates leave many files.
    if (pc.receipt) say('', 'Reading the installed panel. This can take a few minutes.');
    const plan = await planOf(data, pc, manifest, invite, stage);
    if (data.current?.id === manifest.id && plan.same && !plan.waits && !plan.other.length && !invite && !(flags.connect && !connects()) && pc.ownNode && !Object.values(plan.broken).includes(true)) {
      const open = (await chatHealth()).problems;
      shown.done();
      say('', 'This version is already installed.' + (open.length ? '' : ' Nothing needs to change.'));
      return await nextSteps(pc, flags, true, open);
    }
    // Going back leads to another AskerDo, so a window keeps the version before, where its panel can still be put back.
    const past = data.previous, held = past?.panel.digest === data.current?.panel.digest || previousBuild(at.local)?.selected === past?.panel.digest;
    const window = data.current?.id !== manifest.id && sameApp(data.current, manifest) && !!past && !sameApp(past, manifest) && held && !plan.broken.panel && pc.receipt?.selected === data.current.panel.digest;
    say('', data.current?.id === manifest.id ? invite && plan.same && !Object.values(plan.broken).includes(true) ? 'This version is already installed. This adds what is missing' : 'Some of its files are missing or were changed. This will repair them' : window ? 'This will replace the T3 screens of ' + name(data.current) + '. Going back still leads to ' + name(past) : data.current ? 'This will replace ' + name(data.current) + ', which stays on this ' + its.pc + ' so you can go back' : 'This will install');
    rows(plan.own);
    if (data.current?.made > manifest.made) say('', '  note  This package is older than the version installed now.');
    if (plan.other.length) { say('', 'These files are shared with other programs'); rows(plan.other); }
    if (plan.notes.length) say('', ...plan.notes.map(note => '  note  ' + note));
    say('', 'Not touched: your threads, boards, board answers, accounts, models and Claude settings.');
    if (pc.receipt && !plan.same) say('Open T3 windows reload once.');
    if (flags.only === 'check') return say('', 'This was only a check. Nothing was installed or changed.');
    say('');
    // A look for a window can come after an update that began later.
    if (flags.auto && data.current && versionBehind(manifest.version, data.current.version)) stop('A newer AskerDo is installed already.');
    if (flags.auto && unapproved(data, plan)) stop('This package changes files you have not approved yet. Run it yourself to see them.');
    const answer = flags.auto ? 'o' : await approve(plan, flags, data);
    if (answer === 'n') return say('Nothing was installed or changed.');
    if (!flags.auto) approved(data, answer === 'o' ? plan.own : [...plan.own, ...plan.other]);
    say('');
    changed = true;

    const record = { id: manifest.id, version: manifest.version, commit: manifest.commit, made: manifest.made, panel: manifest.panel,
      native: Object.values(manifest.native).map(n => n.digest), app: appDigest(appFiles(manifest)) };
    data.own.panel ??= pc.receipt ? 'here before' : 'added';
    data.own.native = [...new Set([...data.own.native, ...record.native.filter(name => !existsSync(join(at.native, name)))])];
    data.pending = { id: record.id, panel: record.panel, over: pc.receipt?.selected ?? null, ...(window && { window: record }) };
    store(data);
    say('Copying AskerDo');
    shown.part('copy');
    installNode(stage, pc, manifest);
    const runs = await ownServer(at);
    // A folder a running server watches cannot be replaced.
    if (!appWhole(manifest)) {
      if (runs && inside(appOf(record), join(runs.dir, 'lib'))) ({ stopped } = await stopServer(at));
      await installApp(stage, record);
    }
    installHelpers(stage, manifest);
    say('Switching the panel');
    shown.part('switch');
    const live = (plan.broken.panel ? repairBuild : deployBuild)({ path: join(stage, 'panel'), release: manifest.panel.release, selected: manifest.panel.digest }, at.local, manifest.panel.digest, hashed, window && past.panel.digest !== data.current.panel.digest);

    const hooks = nodeForHooks(pc);
    if (hooks) save(hookNodeFile(at.local), hooks + line);
    if (data.current?.id !== record.id && !window) data.previous = data.current ??
      (pc.receipt && live.changed ? { adopted: true, panel: { release: pc.receipt.release, digest: pc.receipt.selected } } : data.previous);
    // A repaired folder holds this version only.
    if (plan.broken.panel) data.previous = null;
    data.current = record;
    data.pending = null;
    // Kept until the rest is done, so a cut from here on is finished by the next setup or by the local server's look.
    const sharing = ['y', 'c'].includes(answer);
    data.unfinished = { add: sharing && !plan.elsewhere, command: sharing && plan.command, stopped: stopped || !!runs };
    data.skip = data.skip?.filter(id => id !== record.id);
    if (!flags.auto) delete data.hold;
    const from = process.env.PACKAGE && dirname(appAround(process.env.PACKAGE) ?? process.env.PACKAGE);
    if (from && !inside(at.base, from)) data.from = from;
    mkdirSync(at.packages, { recursive: true });
    useVersion(data);
    store(data);
    // The version is in place. What fails from here is named and can be repeated.
    changed = false;
    say('Setting up your threads');
    shown.part('threads');
    const open = await connect(data, { answer, invite, plan, stopped });
    delete data.unfinished;
    store(data);
    prune(data);
    shown.done();
    say('', name(record) + ' is installed.');
    if (answer === 'o' && !data.own.chats) say('Left out, as you chose: Codex and Antigravity threads do not have AskerDo. To add it later run ' + inShell('setup'));
    await nextSteps({ ...pc, board: pc.board || invite }, flags, false, open);
  } catch (error) {
    if (!changed || error instanceof Plain) throw error;
    // A failure is undone here, a killed window by the next run.
    let undone = '';
    try { const before = await settle(true); if (stopped) await startServer(at, installedApp(before)); } catch { undone = 'Run this file again and it will tidy up first.'; }
    stop('The install did not finish: ' + inWords(error), data.current || data.pending?.over ? 'The version you had before still works.' : 'T3 Code works as it did before.', undone || 'Run this file again to retry.');
  } finally { release(); }
}

// What keeps chats that are set up from working.
const chatHealth = () => setupHealth(place(process.env, at.home))
  .catch(error => ({ owner: 'package', problems: [{ problem: error.message, fix: 'Run ' + inShell('check') }] }));
const unused = 'Codex and Antigravity are not on this ' + its.pc + ' yet.', later = 'Once you install one of them, run ' + inShell('setup');

async function nextSteps(pc, flags, again, open = []) {
  const folder = join(at.root, panelReceipt(at).folder);
  const steps = [];
  if (!samePlace(chosenFolder(at), folder)) {
    const copied = process.stdin.isTTY && !flags.yes && copyText(folder);
    steps.push(['Turn on the panel in T3 Code. T3 only lets you do this by hand, once. Later updates need no step.',
      '1. In T3 Code press ' + press('K') + ', type custom frontend and choose Configure.',
      '2. ' + (copied ? 'Press ' + press('V') + '. The folder is already on your clipboard:' : 'Enter this folder:'), '   ' + folder,
      ...mac ? ['   Its folder is hidden. If you choose Browse, press Command Shift G there and enter it.'] : [],
      '3. Choose Trust and Use. T3 asks because a panel runs inside T3 with the same rights as T3 itself.', '   T3 then reloads with the AskerDo mark at the top.']);
  }
  if (!pc.board) steps.push(['Get a board. It keeps your questions, tracks and decisions, and the panel shows none without it. In ' + its.shell + ', do one of these:',
    'For a board on this ' + its.pc + ' alone:', '   ' + inShell('run', 'board', 'here'),
    'To join one that another ' + its.other + ' is on, choose Add a PC in the ' + its.icon + ' there, then with its address and code:', '   ' + inShell('run', 'join', '<board address>', '<code>')]);
  for (const { problem, fix } of open) steps.push([problem, fix]);
  if (steps.length) say('', steps.length === 1 ? 'One step left' : steps.length + ' steps left');
  steps.forEach((lines, i) => say('', (steps.length > 1 ? String.fromCharCode(65 + i) + '. ' : '') + lines[0], ...lines.slice(1).map(line => '   ' + line)));
  if (!again) say('', 'Then start a new thread in T3. Threads already open keep what they started with.');
  if (!again) say('', 'Later, in ' + its.shell, '  Check it          ' + inShell('check'),
    '  Set up threads    ' + inShell('setup'), '  Go back one       ' + inShell('go-back'), '  Remove it         ' + inShell('remove'), '  Update            ' + inShell('update') + ', or run a newer package file');
  if (!samePlace(chosenFolder(at), folder) && process.stdin.isTTY && !flags.yes) {
    say('', 'Waiting for T3 to load the panel. Close this window or press ' + its.stop + ' to do it later.');
    for (let i = 0; i < 300 && !samePlace(chosenFolder(at), folder); i++) await wait(1000);
    if (samePlace(chosenFolder(at), folder)) say('T3 is using the AskerDo panel.');
  }
}

async function back(flags) {
  const release = await busy();
  try {
    const data = await settle(), to = data.previous;
    if (!data.current || !to) stop('There is no earlier version to go back to. Nothing was changed.');
    const moves = data.current.panel.digest !== to.panel.digest, older = !(to.made > data.current.made), threads = data.own.chats && !to.adopted;
    say('Installed now: ' + name(data.current), 'This switches to: ' + name(to), 'Your threads, boards and settings stay as they are.' + (moves ? ' Open T3 windows reload once.' : ''));
    if (threads) say('Codex and Antigravity threads get the tools and hooks of that version.');
    // An AskerDo copy that was here first runs the local server and keeps its version.
    const runs = await serverCopy(storeRoot());
    if (runs && !inside(at.versions, runs.dir) && older) say('The AskerDo copy in ' + runs.dir + ' stays at its version. Until you take it back too, the earlier panel can say that another session holds a track. Your commands and saves still work.');
    say('');
    if (await ask('Switch? y = yes, n = no:', ['y', 'n'], flags) === 'n') return say('Nothing was changed.');
    if (moves) {
      if (previousBuild(at.local)?.selected !== to.panel.digest) stop('The earlier panel is no longer on this ' + its.pc + '. Nothing was changed.', 'Run the package file of the version you want instead.');
      if (!to.adopted) for (const digest of to.native) if (!existsSync(join(at.native, digest))) stop('The earlier AskerDo connector is no longer on this ' + its.pc + '. Nothing was changed.', 'Run the package file of the version you want instead.');
    }
    data.pending = { id: to.id, panel: to.panel, over: data.current.panel.digest };
    data.hold = true;
    store(data);
    if (moves) goBack(at.local);
    // What it cannot change here, that version names itself.
    if (threads && older) await earlierHooks(place(process.env, at.home)).catch(() => {});
    data.pending = null;
    data.unfinished = { stopped: !!runs && inside(at.versions, runs.dir) };
    [data.current, data.previous] = [to, data.current];
    store(data);
    useVersion(data);
    const open = await connectVersion(data);
    delete data.unfinished;
    store(data);
    say('Done. ' + name(to)[0].toUpperCase() + name(to).slice(1) + ' is in use.', 'Run the same command again to switch back. No package installs itself until you run ' + inShell('update') + ' or a package file.', ...open.map(({ problem, fix }) => '  note  ' + problem + ' ' + fix));
  } finally { release(); }
}

async function check(flags) {
  const release = await busy();
  try {
    const data = await settle(flags.json);
    if (!data.current) stop('AskerDo for T3 is not installed for ' + its.user + '.');
    const record = newest(data);
    const pins = (() => { try { return watchedPins(join(at.root, panelReceipt(at).folder)); } catch { return null; } })(), kinds = ['board', 'finish'];
    const pc = await readPc(at, { t3: record.panel.release.slice(1) }, { connector: pins ? kinds.map(kind => nativeProgram(at.native, pins[kind])) : [] });
    const again = 'Run the package file again. It repairs this.';
    const lines = [];
    try { const { selected } = watchedInstall(at.local); lines.push({ state: 'ok', text: 'The panel is complete (' + selected.slice(0, 8) + ')' }); }
    catch { lines.push({ state: 'stop', text: 'The panel files are missing or were changed.', next: 'In T3 Code choose View, Restore Bundled Frontend. ' + again }); }
    try { for (const kind of kinds) checkInstalledNative(at.native, kind, pins[kind]);
      lines.push({ state: 'ok', text: 'The AskerDo connector is complete' + (pc.connectorBy ? ', signed by ' + pc.connectorBy : '') }); }
    catch { lines.push({ state: 'stop', text: 'The AskerDo connector is missing or was changed.', next: again }); }
    // A version installed before this was recorded has no digest to compare.
    if (record.app && !works(() => appDigest(treeHashes(appOf(record))) === record.app)) lines.push({ state: 'stop', text: 'AskerDo\'s own commands are missing or were changed.', next: again });
    if (!pc.ownNode) lines.push({ state: 'stop', text: 'The included copy of Node is missing or was changed.', next: again });
    const { owner, problems: found, waiting = [], ready = [], offered } = await setupHealth(place(process.env, at.home))
      .catch(error => ({ owner: 'package', problems: [{ problem: error.message, fix: again }] }));
    lines.push(...found.map(({ problem, fix }) => ({ state: 'stop', text: problem, next: fix })));
    if (!owner && offered) lines.push({ state: 'note', text: 'Codex and Antigravity threads do not have AskerDo.', next: 'To add it to every project run ' + inShell('setup') });
    else if (!owner && !waiting.length) lines.push({ state: 'note', text: unused, next: later });
    else if (!found.length && ready.length) lines.push({ state: 'ok', text: ready.join(' and ') + ' threads have AskerDo in every project' });
    lines.push(...waiting.map(({ problem, fix }) => ({ state: 'note', text: problem, next: fix })));
    lines.push(connects() ? { state: 'ok', text: 'AskerDo reads T3 for the threads that pick up a track' } :
      { state: 'note', text: 'AskerDo does not read T3 on this ' + its.pc + ', so the panel misses each thread\'s agents and context.', next: 'To allow it run ' + inShell('run', 'settings', 'set', 't3Connect', 'on') });
    const runs = await serverCopy(storeRoot());
    if (runs && inside(at.versions, runs.dir) && !inside(appOf(record), join(runs.dir, 'lib'))) lines.push({ state: 'stop', text: 'AskerDo\'s local server still runs another version than the one installed.', next: 'Run ' + inShell('run', 'board', '--restart') });
    const folder = join(at.root, pc.receipt?.folder ?? '');
    lines.push(samePlace(pc.chosen, folder) ? { state: 'ok', text: 'T3 is set to use this panel' } :
      { state: 'note', text: 'T3 is not using this panel yet.', next: 'Press ' + press('K') + ' in T3, type custom frontend, choose Configure and enter ' + folder });
    const newer = pc.t3 && await bestPackage(at, data, pc.t3);
    if (newer) lines.push({ state: 'note', text: 'A newer package that fits T3 is on this ' + its.pc + ': ' + newer.file, next: 'To install it run ' + inShell('update') });
    const out = newerRelease(at.local);
    if (out) lines.push({ state: 'note', text: 'AskerDo ' + out.version + ' is out.', next: 'Press Update in the AskerDo panel in T3, or take the file from ' + out.page });
    lines.push(...followLines(at, pc.t3, data), ...await builderLines());
    const listed = kind => [...pc.lines, ...lines].filter(line => line.state === kind).map(({ text, next }) => ({ problem: text, fix: next ?? null }));
    const problems = listed('stop');
    if (problems.length) process.exitCode = 1;
    if (flags.json) return console.log(JSON.stringify({ ok: !problems.length, version: record.id, previous: data.previous?.id ?? null, problems, notes: listed('note') }, null, 2));
    say('This ' + its.pc);
    show(pc.lines);
    say('', 'AskerDo in T3: ' + name(data.current) + (data.previous ? '. Can go back to ' + name(data.previous) : ''));
    show(lines);
    say('', problems.length ? problems.length + ' to fix, marked STOP.' : 'Everything AskerDo installed is in order.');
  } finally { release(); }
}

// For newest.mjs: every other setup is over and put right, and a way back no longer holds later packages.
async function settled() { const release = await busy(); try { await settle(true); } finally { release(); } }
function unhold() { const data = state(); if (data.hold) { delete data.hold; store(data); } }

// Looks for a package that brings the panel closer to the T3 running here. The package's own setup does the rest.
async function update(flags) {
  const release = await busy();
  let found, data, running;
  try {
    data = await settle(flags.auto);
    if (!data.current) stop('Install AskerDo for T3 first, with the package file.');
    if (flags.auto && !data.approved?.includes(at.packages)) return;
    if (!flags.auto && data.hold) { delete data.hold; store(data); }
    const app = programs([at.app]).of(at.app);
    if (!app?.valid || !app.who?.includes(T3_PUBLISHER)) stop(its.system + ' could not confirm the T3 Code on this ' + its.pc + '. Run ' + inShell('check'));
    running = app.version;
    found = await bestPackage(at, data, running, flags);
    // One try without a question. A failure is not repeated by itself.
    if (flags.auto && found) { skip(data, found.id); store(data); }
    say('T3 Code Nightly here is ' + app.version + '. The panel shows the screens of ' + data.current.panel.release.slice(1) + '.');
  } finally { release(); }
  if (!found && !flags.auto) return say('No newer package that fits is on this ' + its.pc + '. Looked in:', ...sources.map(source => source.where(at, data)).filter(Boolean).map(path => '  ' + path),
    '', 'Run a newer package file when you have one, or put it in the first folder. There it installs itself once T3 is at its version.');
  if (found) {
    say('Found ' + found.file, '');
    process.exitCode = runPackage(found.file, flags.auto ? ['--auto'] : flags.yes ? ['--yes'] : [], { quiet: flags.auto });
  }
  // What was installed can still be behind T3, so the record is read again.
  if (flags.auto) await follow(at, state(), running);
}

// The shared part again, for a PC where it was left out or a provider came later.
async function setup(flags) {
  const release = await busy();
  try {
    const data = await settle();
    if (!data.current) stop('Install AskerDo for T3 first, with the package file.');
    const pc = await readPc(at, { t3: newest(data).panel.release.slice(1) });
    const invite = await chooseBoard(pc, flags), plan = await sharedPlan(pc, invite);
    if (!plan.other.length && !invite && !(flags.connect && !connects())) {
      const { owner, problems: open } = await chatHealth(), notes = new Set([...plan.notes, ...open.map(({ problem, fix }) => problem + ' ' + fix)]);
      return say(open.length ? 'The settings are in place, but threads do not have everything yet.' : notes.size ? 'Nothing needs to change now.' : owner ? 'Your threads are set up already. Nothing needs to change.' : unused + ' ' + later, ...[...notes].map(note => '  note  ' + note));
    }
    if (plan.notes.length) say(...plan.notes.map(note => '  note  ' + note), '');
    if (plan.board.length) { say('Your board'); rows(plan.board); say(''); }
    if (plan.other.length) { say('These files are shared with other programs'); rows(plan.other); say(''); }
    const answer = await approve(plan, flags, data);
    if (answer === 'n') return say('Nothing was changed.');
    approved(data, [...plan.board, ...answer === 'o' ? [] : plan.other]);
    const open = await connect(data, { answer, invite, plan });
    store(data);
    say(open.length ? 'The settings are in place, but not everything works yet.' : 'Done. New threads use it. Threads already open keep what they started with.', ...open.map(({ problem, fix }) => '  note  ' + problem + ' ' + fix));
  } finally { release(); }
}

async function remove(flags) {
  const release = await busy();
  let finished = false;
  try {
    const data = await settle(), folder = join(at.root, panelReceipt(at)?.folder ?? '');
    const entries = await undoRows(at), command = launcherCopy(at)?.ours, runs = await ownServer(at);
    const ours = data.own.panel === 'added';
    const using = () => ours && samePlace(chosenFolder(at), folder);
    say('This removes from this ' + its.pc);
    rows([...ours ? [['Remove', 'the AskerDo panel and connector', at.root]] : [], ['Remove', 'AskerDo\'s own commands and copy of Node, with any package you put there', at.base],
      ...entries.map(({ path, how, added }) => ['Remove', how === 'exact' ? added ? 'this file, which held only AskerDo\'s entries' : 'AskerDo\'s entries. The file gets back exactly what it held before' : 'AskerDo\'s entries. Your later changes in this file stay', path]),
      ...command ? [['Remove', 'the AskerDo command this setup added', launcherFile(at)]] : [],
      ...runs ? [['Stop', 'AskerDo\'s local server, its ' + its.tray + ' and its start at sign-in', signIn(at.home)]] : []]);
    if (data.own.connect) say('', 'AskerDo no longer reads T3 on this ' + its.pc + '.');
    say('', 'It keeps your threads, boards, board answers, AskerDo settings and the Claude plugin.',
      ...ours ? [] : ['The panel was here before this setup, so it stays.' + (data.previous?.adopted ? ' It stays as this setup updated it. For the earlier one, answer n and run ' + inShell('go-back') + ' first.' : '')], '');
    if (await ask('Remove it? y = yes, n = no:', ['y', 'n'], flags) === 'n') return say('Nothing was changed.');
    if (using()) {
      say('', 'First give T3 its own look back: ' + its.restore);
      if (!process.stdin.isTTY || flags.yes) stop('Then run this again. Nothing was changed.');
      say('Waiting for that. Press ' + its.stop + ' to stop without changing anything.');
      while (using()) await wait(1000);
    }
    // The server goes first: it runs helpers of its own. Then only open chats can hold a file.
    await stopServer(at);
    await endBuild(at);
    const busyFiles = () => usersOf(at.base, at.native);
    let users = busyFiles();
    for (let i = 0; users > 0 && i < 5; i++) { await wait(1000); users = busyFiles(); }
    if (users > 0) {
      if (runs) await startServer(at, installedApp(data));
      stop('T3 threads are still using AskerDo. Close T3 Code, then run this again. Nothing was changed.');
    }
    try { await disconnect(data); }
    catch (error) { stop('AskerDo\'s entries could not all be removed, so its files stay for now. ' + error.message, 'Fix that, then run this again.'); }
    store(data);
    if (ours) {
      gone(folder);
      gone(join(at.root, 'previous'));
      rmSync(join(at.root, 'installed.json'), { force: true });
    }
    if (ours && existsSync(at.native)) for (const digest of readdirSync(at.native))
      if (data.own.native.includes(digest) || digest.startsWith('.new-')) gone(join(at.native, digest));
    for (const dir of [at.native, at.root]) { try { rmdirSync(dir); } catch { /* something else is in there */ } }
    finished = true;
    say('', 'AskerDo for T3 is removed.');
  } catch (error) {
    if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) stop('A file is still in use: ' + error.path, 'Close T3 Code, then run this again to finish.');
    throw error;
  } finally { release(); }
  // The wrapper deletes the folder this program runs from.
  if (finished) process.exitCode = 77;
}

const HELP = ['Run the package file to install or update. After that:', '  check                      look at this ' + its.pc + ' and what is installed, change nothing. --json for data',
  '  setup                      add AskerDo to Codex and Antigravity threads in every project', '  go-back                    return to the version before',
  '  update                     look on this ' + its.pc + ' for a newer package that fits T3', '  remove                     take AskerDo out of T3', '  run <command>              an AskerDo command, for example: run list',
  'Add --yes to accept the shown plan without a question, and with it:', '  --connect-chats            let AskerDo read T3 for a thread that picks up a track',
  '  --board-here               make a board on this ' + its.pc, '  --board <address> --code <code>   join that board', '  --own-files-only           leave files of other programs alone'];

async function main(args) {
  const [verb = 'install', ...rest] = args[0]?.startsWith('--') ? ['install', ...args] : args;
  if (verb === 'run') {
    const [node, file] = commandLine(at, join(import.meta.dirname, '../../..'));
    const result = spawnSync(node, [file, ...rest], { stdio: 'inherit' });
    process.exitCode = result.status ?? 1;
    return undefined;
  }
  if (verb === 'apply-chats') return console.log(JSON.stringify(await applyChats(at)));
  if (verb === 'apply-launcher') return console.log(JSON.stringify(applyLauncher(at, JSON.parse(rest[0]).add)));
  const value = flag => rest.includes(flag) ? rest[rest.indexOf(flag) + 1] : undefined;
  const flags = { yes: rest.includes('--yes') || rest.includes('--auto'), own: rest.includes('--own-files-only'), connect: rest.includes('--connect-chats'), json: rest.includes('--json'), auto: rest.includes('--auto'),
    stage: value('--stage'), board: value('--board'), code: value('--code'), device: value('--device'), here: rest.includes('--board-here'), only: verb };
  // With --yes nobody is asked, so a misspelled option would go unnoticed.
  const unknown = rest.find(x => x.startsWith('--') && !['--yes', '--own-files-only', '--connect-chats', '--json', '--auto', '--stage', '--board-here', '--board', '--code', '--device'].includes(x));
  if (unknown) stop('There is no option ' + unknown + '. Nothing was changed.', 'The options are --yes, --connect-chats, --own-files-only, --board-here, --board <address> --code <code> and, for check, --json.');
  if (!['win32', 'darwin'].includes(process.platform)) stop('AskerDo for T3 installs on Windows and on a Mac only.');
  if (verb === 'install' || (verb === 'check' && flags.stage)) return install(flags);
  if (verb === 'check') return check(flags);
  if (verb === 'go-back') return back(flags);
  if (verb === 'update') return update(flags);
  // A press on Update in T3 starts this, not a person at a prompt.
  if (verb === 'newest') return installNewest(at, { settled, unhold });
  if (verb === 'remove') return remove(flags);
  if (verb === 'setup') return setup(flags);
  return say(...HELP);
}

try { await main(process.argv.slice(2)); }
catch (error) {
  console.error(error instanceof Plain ? error.message : 'This did not finish: ' + inWords(error));
  process.exitCode = 1;
} finally { asked(); }
