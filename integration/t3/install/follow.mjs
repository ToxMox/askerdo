// The window for the T3 running on this PC, made here from the AskerDo installed here (docs/t3/auto-build.md).
// `follow` watches over the build in the installed setup. The build itself runs from a copy of AskerDo, since it
// changes the T3 version that copy targets. The package it leaves installs itself as any other does.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, openSync, closeSync, readFileSync, readdirSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { nodeName, t3Stamp } from '../../../lib/places.mjs';
import { writeAtomic } from '../../../lib/store-io.mjs';
import { buildDue, buildOf, t3Follow } from '../../../lib/t3-update.mjs';
import { WINDOWS } from '../builder/window.mjs';
import { newerNightly } from '../ui/localVersion.ts';
import { endTree, its, mac } from './system.mjs';
import { offered } from './ready.mjs';
import { ownPackages } from './updates.mjs';

const HOUR = 3600000, MINUTE = 60000, GRACE = 20 * MINUTE, ROOM = 8e9, READY_ROOM = 2e9, BEAT = 2000;
// How the programs that download say it: pnpm in Windows' words, the browser's in Node's.
const LOST = /^(?:T3's packages|The test browser): FAILED[^]*?(?:client error|dns error|os error 1\d{4}\b|\b(?:ENOTFOUND|EAI_AGAIN|ECONN\w+|ETIMEDOUT|ENETUNREACH)\b)|^The tools for the build could not be downloaded/m;
const self = 'integration/t3/install/follow.mjs';
const gone = path => rmSync(path, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 });
// 'ready' takes a finished window and never makes one here. The user's own builder comes before the one on GitHub.
const mode = () => t3Follow().mode, follows = () => mode() !== 'off', own = () => t3Follow().own, builder = () => own() || WINDOWS;

// clear: turned off. rest: nothing to make now. build: this PC's T3 has no window yet.
export function nextStep({ on, how, data, running, was, have }, now = Date.now()) {
  if (!on) return 'clear';
  const has = data.current?.panel?.release.slice(1), due = buildDue(was, now);
  // The panel from before the package has no AskerDo here to build from.
  if (!has || !data.current.id || data.hold || !newerNightly(has, running) || have.includes(running)) return 'rest';
  // A build at work sees a newer T3 by itself.
  if (was?.state === 'making' && !due) return 'rest';
  return was?.t3 === running && was.id === data.current.id && was.how === how && !due ? 'rest' : 'build';
}

// What the next build uses again: T3's packages, the tools and the test browser. `source` keeps T3's archive too, for
// another try.
function tidy(root, source = false) {
  const only = (folder, keep) => { for (const name of existsSync(folder) ? readdirSync(folder) : []) if (!keep(name)) gone(join(folder, name)); };
  only(root, name => ['cache', 'packages', 'browsers', 't3', 'build.log'].includes(name));
  only(join(root, 'cache'), name => /^(pnpm|typescript)-[\d.]+$/.test(name) || source && name.endsWith('.tar.gz'));
  only(join(root, 't3'), name => name === 'last');
}

const places = at => ({ file: join(at.base, 'build.json'), root: join(at.base, 'build') });
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

// Ends a build at work and takes away all it kept. Its folder has paths that cmd's own rd cannot delete.
export async function endBuild(at) {
  const was = buildOf(at.local), { file, root } = places(at);
  rmSync(file, { force: true });
  if (was?.state === 'making' && !buildDue(was)) for (let i = 0; i < 60 && alive(was.pid); i++) await wait(500);
  gone(root);
}

// For `check`: whether the window follows T3 here, and what stopped the last build.
export function followLines(at, running, data) {
  if (!follows() || data.hold) return [];
  const was = buildOf(at.local), log = join(places(at).root, 'build.log');
  const from = own() ? own().split('#')[0] : 'GitHub';
  if (!was || was.t3 !== running || was.state === 'again') return [{ state: 'ok', text: mode() === 'on' ? 'AskerDo makes the window for a new T3 version by itself, and takes it ready made from ' + from + ' when it is there' : 'AskerDo takes the window for a new T3 version from ' + from + ' by itself' }];
  if (was.state === 'waiting' && was.older) return [{ state: 'note', text: 'There is no window for T3 ' + was.t3 + ' at ' + from + ' for this AskerDo, so the one from ' + data.current.panel.release.slice(1) + ' stays.', next: 'Install the newest AskerDo.' }];
  if (was.state === 'waiting' && was.behind) return [{ state: 'ok', text: 'There is no window for T3 ' + was.t3 + ' at ' + from + ', because a newer T3 is out. The one from ' + data.current.panel.release.slice(1) + ' stays until T3 updates' }];
  if (was.state === 'waiting') return [{ state: 'ok', text: 'The window for T3 ' + was.t3 + ' is not at ' + from + ' yet. AskerDo looks again by itself, and the one from ' + data.current.panel.release.slice(1) + ' stays until then' }];
  if (was.state === 'making') return [{ state: 'ok', text: 'AskerDo is making the window for T3 ' + was.t3 + ' now' }];
  if (was.state === 'made') return [];
  const why = was.state === 'offline' ? 'There was no connection.' : was.text;
  return [{ state: 'note', text: 'AskerDo has not made the window for T3 ' + was.t3 + ', so the one from ' + data.current.panel.release.slice(1) + ' stays. ' + why,
    next: was.state === 'changed' ? 'A newer AskerDo brings it. Nothing else to do.' : 'It tries again by itself. The log is ' + log }];
}

// For `check`: a builder that is off or has another key costs this PC minutes at each T3 update, and nothing else says so.
export async function builderLines(from = follows() ? own() : '') {
  const [address, key] = from.split('#');
  if (!address) return [];
  const until = mode() === 'on' ? ' Until then this ' + its.pc + ' makes its own windows.' : ' Until then the screens stay as they are.';
  try {
    const said = await fetch(address.replace(/\/+$/, '') + '/builder.json', { signal: AbortSignal.timeout(5000) }).then(one => one.json());
    return said.key && said.key !== key ? [{ state: 'note', text: 'The builder at ' + address + ' has another key than the one set on this ' + its.pc + '.' + until, next: 'Set t3Builder to the line in the builder\'s log.' }] : [];
  } catch { return [{ state: 'note', text: 'The builder at ' + address + ' does not answer.' + until, next: 'Start it on your server.' }]; }
}

export async function follow(at, data, running) {
  const { file, root } = places(at), was = buildOf(at.local), { mode: wanted, how } = t3Follow();
  const step = nextStep({ on: wanted !== 'off', how, data, running, was, have: ownPackages(at, data).map(one => one.t3) });
  if (step === 'rest') {
    // In use now, so the file that brought it has done its work.
    if (was && was.state !== 'making' && data.current?.panel.release.slice(1) === running) { if (was.package) rmSync(was.package, { force: true }); rmSync(file, { force: true }); }
    return;
  }
  if (step === 'clear') return endBuild(at);
  const { id, version, commit, made } = data.current, same = was?.t3 === running && was.id === id && was.how === how, tries = same ? was.tries ?? 0 : 0, waits = same ? was.waits ?? 0 : 0, since = same ? was.since ?? Date.now() : Date.now();
  // Windows refuses it while another program reads the file. How a build ended is worth a few seconds of trying.
  const note = (more, left = 20) => {
    try { writeAtomic(file, JSON.stringify({ t3: running, id, pid: process.pid, at: Date.now(), how, tries, waits, since, ...more })); }
    catch (error) { if (!left) throw error; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250); note(more, left - 1); }
  };
  // A state that cannot be read at this moment is still this build's. `endBuild` takes the file away.
  const mine = () => { const now = buildOf(at.local); return now ? now.pid === process.pid : existsSync(file); }, stamp = () => { try { return statSync(t3Stamp(at.app)).mtimeMs; } catch { return 0; } }, t3 = stamp();
  // The user went back or installed another AskerDo. What comes from the one before must not replace it.
  const moved = () => { try { const now = JSON.parse(readFileSync(at.state, 'utf8')); return !!now.hold || now.current?.id !== id; } catch { return false; } };
  // A failure waits longer each time. One that a newer AskerDo has to end is not tried again.
  const failed = text => note({ state: 'failed', text, tries: tries + 1, again: Date.now() + Math.min(24, 2 ** tries) * HOUR });
  if (was?.package && (was.t3 === data.current.panel.release.slice(1) || was.id !== id)) rmSync(was.package, { force: true });
  // The build names the part it is at, for the notice in T3.
  let ended = '', child, got, own, doing = same && was.state === 'waiting' && !was.older && !was.behind ? 'waiting' : 'look', output;
  note({ state: 'making', step: doing });
  const stop = () => endTree(child.pid), makes = wanted === 'on', from = builder();
  const copy = join(root, 'askerdo'), log = join(root, 'build.log');
  try {
    const has = await offered(from, { commit, t3: running });
    if (!mine()) return;
    // A finished window is mostly minutes away, and making one here is heavy, so this PC makes its own only after a while.
    if (has !== 'here' && (!makes || has === null && Date.now() - since < GRACE)) return note(has === 'changed' ? { state: 'changed', text: 'T3 changed code this AskerDo relies on.' }
      // Looking again is no failure, so it has a count of its own.
      : { state: 'waiting', older: has === 'older', behind: has === 'behind', waits: has === 'making' ? waits : waits + 1, again: Date.now() + (has === 'making' ? 1 : Math.min(60, 5 * 2 ** Math.max(0, waits - 3))) * MINUTE });
    note({ state: 'making', step: doing = has === 'here' || has === 'making' ? 'ready' : 'source' });
    tidy(root, was?.t3 === running);
    mkdirSync(root, { recursive: true });
    const room = need => { const free = statfsSync(root); return free.bavail * free.bsize >= need; }, ready = has === 'here' || has === 'making';
    if (!room(ready ? READY_ROOM : ROOM)) return failed('The drive has less than ' + (ready ? 2 : 8) + ' GB free.');
    cpSync(join(at.versions, id), copy, { recursive: true });
    // The version in use came before AskerDo could do this.
    if (!existsSync(join(copy, self))) return rmSync(file, { force: true });
    writeFileSync(join(root, 'work.json'), JSON.stringify({ t3: running, version, commit, made, native: at.native, node: at.node, packages: at.packages, builder: from }));
    const out = openSync(log, 'w');
    try {
      for (const part of [...(ready ? ['ready'] : []), ...(makes ? ['source', 'window'] : [])]) {
        if (part === 'source' && !room(ROOM)) return failed('The drive has less than 8 GB free.');
        own = part !== 'ready';
        got = undefined;
        child = spawn(at.node, [join(copy, self), part, root], { cwd: root, windowsHide: true, stdio: ['ignore', out, out, 'ipc'],
          // T3's packages reach Windows' limit of 260 letters, so nothing is put between. What stays behind goes with `tidy`.
          env: { ...process.env, TEMP: root, TMP: root, ...(mac && { TMPDIR: root }) } });
        child.on('message', said => { doing = said.step; output = said.output ?? output; got = said.total && { had: said.had, total: said.total }; });
        const over = new Promise(done => { child.on('error', () => done(1)); child.on('close', done); });
        let code;
        while ((code = await Promise.race([over, wait(BEAT, 'on')])) === 'on') {
          ended = !mine() ? 'other' : !follows() ? 'off' : stamp() !== t3 || moved() ? 'newer' : '';
          if (ended) { stop(); await over; return; }
          // The next sign of life is 2 seconds away, so one that Windows refuses does not matter.
          try { note({ state: 'making', step: doing, own, ...got }, 0); } catch { /* the next one */ }
        }
        // A ready made window is the whole work. Without one, this PC makes its own.
        if (part === 'ready') { if (code === 0) break; if (!makes) return failed('The finished window could not be used.'); doing = 'source'; gone(join(root, 's')); continue; }
        if (code === 0) continue;
        const said = readFileSync(log, 'utf8'), result = (() => { try { return JSON.parse(readFileSync(join(root, 'result.json'), 'utf8')); } catch { return {}; } })();
        // The types of T3 that AskerDo uses are no longer what it was written for. A check that ran out of memory names no type.
        const types = /^type-check\.mjs: FAILED[^\n]*\n([^\n]*error TS\d[^\n]*)/m.exec(said)?.[1];
        if (result.changed || types) return note({ state: 'changed', text: (types ? 'The type check fails:\n' + types : result.text).slice(0, 2000) });
        // Without a connection every hour is as good as the next, so it counts for nothing.
        if (result.offline || LOST.test(said)) return note({ state: 'offline', again: Date.now() + HOUR });
        const names = /Failed: (.+?)\. Their output/m.exec(said)?.[1];
        return failed((names ? 'These did not pass: ' + names + '.' : result.text ?? 'The build ended with ' + code + '.').slice(0, 2000));
      }
    } finally {
      if (child?.pid && child.exitCode === null && child.signalCode === null) stop();
      closeSync(out);
    }
    ({ output } = JSON.parse(readFileSync(join(root, 'result.json'), 'utf8')));
    note({ state: 'made', package: output });
  } catch (error) { if (mine()) failed(error.message); }
  finally {
    if (ended === 'off') { rmSync(file, { force: true }); gone(root); }
    else if (ended !== 'other') tidy(root, ['failed', 'offline'].includes(buildOf(at.local)?.state));
    // Due at once, so the local server looks again, also when it looked while this was still ending. A package that
    // installed itself before this ended is named, or its file would stay for good.
    if (ended === 'newer' && mine()) note({ state: 'again', again: 0, package: output });
  }
}

// At most one word a second.
const often = (tell, last = 0) => (...said) => { if (Date.now() - last >= 1000) { last = Date.now(); tell(...said); } };

// One part of the build, in a process of its own, because the list of T3 versions is read as a process starts.
async function part(name, root) {
  // T3 or a game goes first. Everything started from here takes this priority too.
  setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
  const { t3, version, commit, made, native: helpers, node, packages, builder: from } = JSON.parse(readFileSync(join(root, 'work.json'), 'utf8'));
  const cache = join(root, 'cache'), store = join(root, 'packages'), say = text => console.log(text), at = (step, more) => process.send?.({ step, ...more });
  const { NODE, PNPM, pnpmTool, seal, signedNode, typeTools } = await import('./package.mjs'), { timed } = await import('../release/panel-checks.mjs');
  const { adopt, sourceArchive } = await import('./nightly.mjs');
  if (name === 'source') {
    mkdirSync(cache, { recursive: true });
    // All end before this does, so none is left at work. Why T3's source does not fit is told first.
    const ends = await Promise.allSettled([timed('Downloading and reading T3\'s source', () => adopt(t3, { cache, node: { version: NODE, pnpm: PNPM }, say })),
      timed('The build tools', async () => typeTools(node, await pnpmTool(cache), cache, store))]);
    for (const { reason } of ends) if (reason) throw reason;
    return;
  }
  const copy = join(root, 'askerdo'), stage = join(root, 's'), list = join(copy, 'integration/t3/ui/nightlies.json');
  let front, pnpm;
  await signedNode(node);
  if (name === 'ready') {
    at('ready');
    const { readyWindow } = await import('./ready.mjs');
    front = await timed('The ready made window', () => readyWindow(from, { commit, t3 }, { root, to: join(stage, 'panel'), list, say, had: often((had, total) => at('ready', { had, total })) }));
    cpSync(copy, join(stage, 'app'), { recursive: true });
  } else {
    const { fit } = await import('../release/frontend.mjs'), { commit: source } = JSON.parse(readFileSync(list, 'utf8')).at(-1);
    cpSync(copy, join(stage, 'app'), { recursive: true });
    pnpm = await pnpmTool(cache);
    front = await fit(await sourceArchive(source, cache), { root, pnpm, deps: await typeTools(node, pnpm, cache, store), to: join(stage, 'panel'), at });
  }
  at('install');
  const { checkInstalledNative } = await import('../release/native.mjs'), { nativePins } = await import('../release/support-release.mjs'), native = {};
  for (const [kind, digest] of Object.entries(nativePins(front.path))) {
    native[kind] = { digest, sha256: checkInstalledNative(helpers, kind, digest) };
    cpSync(join(helpers, digest), join(stage, 'native', digest), { recursive: true });
  }
  mkdirSync(join(stage, 'node'));
  copyFileSync(node, join(stage, 'node', nodeName()));
  const { output } = await timed('The package', () => seal(stage, { work: root, out: packages, version, commit, made, panel: front, native, say, pack: 'NoCompression' }));
  process.send?.({ step: 'install', output });
  if (!pnpm) return { output };
  // It installs itself meanwhile. T3's kept packages still use theirs, so only what T3 dropped goes.
  await timed('Tidying', () => spawnSync(node, [pnpm, 'store', 'prune', '--store-dir', store], { cwd: cache, windowsHide: true, stdio: 'inherit' }));
  return { output };
}

if (import.meta.main) {
  const [name, root] = process.argv.slice(2), result = join(root, 'result.json');
  try { writeFileSync(result, JSON.stringify(await part(name, root) ?? {})); }
  catch (error) {
    console.error(error.message);
    const offline = error.cause && /^(ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|ENET|EHOST|UND_ERR)/.test(error.cause.code ?? '');
    writeFileSync(result, JSON.stringify({ text: error.place ?? error.message, changed: error.changed, offline }));
    process.exitCode = 1;
  }
}
