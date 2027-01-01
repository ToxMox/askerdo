// What happens on a PC after T3 updated itself: which package is taken, and when nobody is asked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { launcher, macLauncher, programHead } from '../integration/t3/install/files.mjs';
import { canCompile, installerProgram } from '../integration/t3/install/release.mjs';
import { seal } from '../integration/t3/install/package.mjs';
import { endTree } from '../integration/t3/install/system.mjs';
import { bestPackage, ownPackages } from '../integration/t3/install/updates.mjs';
import { builderLines, follow, nextStep } from '../integration/t3/install/follow.mjs';
import { ASKERDO_PUBLISHER } from '../integration/t3/install/check.mjs';
import { sameMaker, take as takeFile } from '../integration/t3/install/newest.mjs';
import { offered, readyWindow } from '../integration/t3/install/ready.mjs';
import { nextWindow } from '../integration/t3/builder/builder.mjs';
import { outdated, patiently, tells } from '../integration/t3/builder/github.mjs';
import { refused } from '../integration/t3/release/frontend.mjs';
import { step } from '../integration/t3/release/panel-checks.mjs';
import { newKey, publicOf, signed, windowName } from '../integration/t3/builder/window.mjs';
import { CHIPS, chipHere } from '../lib/mac-chips.mjs';
import { buildDue, buildOf, startUpdateWatch, t3Follow, updateWatch, windowFollows } from '../lib/t3-update.mjs';
import { pcDir } from '../lib/node-helpers.mjs';
import { packageHome, packageNode, programFilesOf } from '../lib/places.mjs';
import { newReleases, releaseFile, releaseOf, stepsOf, updatedFile, updateFile } from '../lib/t3-release.mjs';
import { createThreads, PANEL } from '../lib/t3-thread.mjs';
import { tempDir } from './helpers/sandbox.mjs';
import { image } from './helpers/t3-native-image.mjs';

const t3 = build => '0.1.18-nightly.20261223.' + build;
function put(folder, id, build, exe = false) {
  const facts = { version: '1', id, t3: t3(build), made: '2026-12-23', size: 4, sha256: 'a'.repeat(64) };
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, id + (exe ? '.exe' : '.cmd')), Buffer.concat([exe ? programHead(image('program'), facts) : launcher(facts), Buffer.from('data')]));
}

test('after a T3 update the closest package that T3 can run is taken, and only one from AskerDo\'s own folder without asking', async t => {
  const home = tempDir('askerdo-t3-', t), at = { packages: join(home, 'packages') }, from = join(home, 'Downloads');
  const data = { current: { id: 'one', made: '2026-12-22', panel: { release: 'v' + t3(6656) } }, from };
  const pick = async (build, options) => (await bestPackage(at, data, t3(build), options))?.id ?? null;
  assert.equal(await pick(6700), null);
  put(from, 'downloaded', 6690);
  writeFileSync(join(from, 'other.cmd'), 'echo not a package');
  writeFileSync(join(from, 'other.exe'), image('another program'));
  assert.equal(await pick(6700), 'downloaded');
  assert.equal(await pick(6700, { auto: true }), null, 'a file a browser can save there never runs by itself');
  put(at.packages, 'kept', 6680);
  put(at.packages, 'early', 6720, true);
  assert.equal(await pick(6700, { auto: true }), 'kept', 'a package for a later T3 waits');
  assert.equal(await pick(6720, { auto: true }), 'early');
  assert.equal(await pick(6656, { auto: true }), null);
  // An update that failed by itself is not tried again.
  data.skip = ['early'];
  assert.equal(await pick(6720, { auto: true }), 'kept');
  // The way back is the user's choice, so nothing installs itself until the user asks.
  data.hold = true;
  assert.equal(await pick(6720, { auto: true }), null);
  assert.equal(await pick(6720), 'early');

  // A newer AskerDo goes before a later window of an older one, and without asking only where it brings later screens too.
  delete data.hold;
  Object.assign(data.current, { id: '0.12.0-aaaaaaaa-bbbbbb' });
  put(at.packages, '0.11.2-aaaaaaaa-bbbbbb', 6700);
  put(at.packages, '0.12.1-aaaaaaaa-bbbbbb', 6656);
  for (const old of [join(from, 'downloaded.cmd'), join(at.packages, 'kept.cmd'), join(at.packages, 'early.exe')]) rmSync(old);
  assert.deepEqual([await pick(6700), await pick(6700, { auto: true })], ['0.12.1-aaaaaaaa-bbbbbb', null]);
});

test('a press on Update starts one update, takes only the file the release promises, and only from the maker of the AskerDo in use', async t => {
  const home = tempDir('askerdo-t3-', t), id = '0.11.2-aaaaaaaa-bbbbbb', env = { ...process.env, ASKERDO_SANDBOX_HOME: home, ASKERDO_BOARD_URL: '' };
  const local = programFilesOf(home), base = packageHome(local), setup = join(base, 'versions', id, 'integration/t3/install'), runs = join(home, 'runs');
  if (process.platform === 'win32') env.LOCALAPPDATA = local;
  for (const dir of [setup, dirname(packageNode(local))]) mkdirSync(dir, { recursive: true });
  try { linkSync(process.execPath, packageNode(local)); } catch { copyFileSync(process.execPath, packageNode(local)); }
  writeFileSync(join(setup, 'newest.mjs'), '');
  writeFileSync(join(setup, 'setup.mjs'), "import { appendFileSync } from 'node:fs'; appendFileSync(" + JSON.stringify(runs) + ", process.argv[2] + ' ' + process.pid + '\\n'); setTimeout(() => {}, 5000);");
  writeFileSync(join(base, 'state.json'), JSON.stringify({ current: { id, version: '0.11.2' } }));

  const bytes = Buffer.from('a package'), sha256 = createHash('sha256').update(bytes).digest('hex'), from = 'https://github.com/ToxMox/askerdo/releases/download/';
  const name = 'AskerDo-for-T3-0.12.0-aaaaaaaa-bbbbbb.exe', body = '## What is new\n\n- **A list** with [a link](https://example.com)\n\n## Other\n\n- no';
  const answer = { tag_name: 'v0.12.0', body, assets: [{ name, size: bytes.length, digest: 'sha256:' + sha256, browser_download_url: from + 'v0.12.0/' + name }] };
  const found = releaseOf(answer, { platform: 'win32' });
  assert.deepEqual(found.notes, ['A list with a link']);
  assert.equal(releaseOf({ ...answer, tag_name: 't3-windows' }), null);
  assert.equal(releaseOf({ ...answer, assets: [{ ...answer.assets[0], browser_download_url: 'https://example.com/' + name }] }, { platform: 'win32' }).file, undefined);

  writeFileSync(releaseFile(local), JSON.stringify({ ...found, needs: '0.12.0', at: Date.now(), again: Date.now() + 3600000 }));
  const window = async () => { const one = newReleases(home, env, { owned: () => false }); t.after(() => one.stop()); await one.look(); return one; };
  const first = await window(), second = await window(), said = () => { try { return readFileSync(runs, 'utf8'); } catch { return ''; } };
  assert.equal(first.here().state, 'available');
  first.press('0.13.0');
  assert.equal(first.here().state, 'available', 'only the version the user saw');
  first.press('0.12.0');
  for (const one of [first, second]) { assert.equal(one.here().state, 'working'); one.press('0.12.0'); }
  for (let i = 0; !said() && i < 100; i++) await new Promise(done => setTimeout(done, 100));
  await new Promise(done => setTimeout(done, 300));
  const [, pid] = /^newest (\d+)\n$/.exec(said()) ?? assert.fail('started: ' + said());
  // One that ended does not end the try after it.
  writeFileSync(updateFile(local), JSON.stringify({ version: '0.12.0', state: 'failed', says: 'no', at: Date.now() }));
  first.press('0.12.0');
  process.kill(Number(pid));
  await new Promise(done => setTimeout(done, 200));
  assert.equal(second.here().state, 'working');
  // Cut off, it says so and can be tried again.
  writeFileSync(updateFile(local), JSON.stringify({ version: '0.12.0', state: 'working', step: 'install', pid: process.pid, at: Date.now() - 3600000 }));
  const failed = await window(), early = newReleases(home, env, { owned: () => false });
  t.after(() => early.stop());
  assert.deepEqual([failed.here().state, early.here().state], ['failed', 'failed']);
  const config = join(pcDir(env), 'config.json');
  mkdirSync(dirname(config), { recursive: true });
  writeFileSync(config, JSON.stringify({ t3NewVersion: 'off' }));
  assert.deepEqual([failed.here(), early.here()], [undefined, undefined], 'with new versions turned off nothing is said of one');
  rmSync(config);
  writeFileSync(join(base, 'state.json'), JSON.stringify({ current: { id, version: '0.12.0' } }));
  assert.equal((await window()).here(), undefined);
  assert.ok(!existsSync(updateFile(local)), 'installed by hand, nothing of the failed one stays');

  // The window asks what this PC does, whichever thread is open. The setup of the new version says its own parts, and the
  // T3 screens that follow belong to the same update, also for a server that started on the way.
  const askedFor = async () => { const one = await window(), threads = createThreads({ board: () => null, dir: join(home, 'threads'), releases: () => one }); return async () => (await threads.request('build', { v: PANEL })).release; };
  const screens = t3(6720), steps = stepsOf({ plugin: false, screens: true }), own = more => writeFileSync(updatedFile(local), JSON.stringify({ version: '0.12.0', t3: t3(6656), pid: process.pid, at: Date.now(), steps, screens, part: 2, of: 4, ...more }));
  const builds = more => writeFileSync(join(base, 'build.json'), JSON.stringify({ t3: screens, id, at: Date.now(), ...more }));
  assert.deepEqual([steps.length, stepsOf({ plugin: true, screens: false }).includes('screens')], [4, false]);
  writeFileSync(updateFile(local), JSON.stringify({ version: '0.12.0', state: 'working', step: 'install', pid: process.pid, at: Date.now() }));
  own();
  const asked = await askedFor(), at = async () => { const { state, step, part, of } = await asked(); return [state, step, part, of]; };
  assert.deepEqual([await at(), (await asked()).steps], [['working', 'install', 2, 4], steps], 'an update that an earlier version began has its steps too');
  rmSync(updateFile(local));
  writeFileSync(join(base, 'state.json'), JSON.stringify({ current: { id, version: '0.12.0', panel: { release: 'v' + t3(6656) } } }));
  own({ done: Date.now() });
  assert.deepEqual((await at()).slice(0, 2), ['working', 'screens']);
  builds({ state: 'making', step: 'ready', own: false, had: 1, total: 2 });
  assert.deepEqual([await at(), (await asked()).had], [['working', 'screens', 2, 3], 1]);
  // Screens that are not out end the update too, and it says so.
  builds({ state: 'waiting', waits: 1, again: Date.now() + 3600000 });
  assert.deepEqual([(await asked()).state, (await asked()).waits], ['installed', screens]);
  const coming = (await asked()).says;
  own({ done: Date.now() });
  builds({ state: 'waiting', behind: true, waits: 1, again: Date.now() + 3600000 });
  assert.deepEqual([(await asked()).state, (await asked()).says === coming, windowFollows(local).making], ['installed', false, undefined], 'screens that no builder makes are not promised');
  own({ done: Date.now() });
  writeFileSync(join(base, 'state.json'), JSON.stringify({ current: { id, version: '0.12.0', panel: { release: 'v' + screens } } }));
  assert.deepEqual([(await asked()).state, (await asked()).says], ['installed', undefined]);
  own({ done: Date.now() - 2 * 86400000 });
  assert.equal(await asked(), null, 'and not for ever');

  const server = createServer((asked, answer) => answer.end(bytes)), file = join(home, name);
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = 'http://127.0.0.1:' + server.address().port;
  for (const wrong of [{ sha256: 'c'.repeat(64) }, { size: 4 }]) {
    await assert.rejects(takeFile({ url, size: bytes.length, sha256, ...wrong }, file));
    assert.ok(!existsSync(file));
  }
  await takeFile({ url, size: bytes.length, sha256 }, file);
  assert.deepEqual(readFileSync(file), bytes);

  const mac = process.platform === 'darwin', by = (who, valid = true) => ({ valid, who: [who] }), ours = mac ? 'A'.repeat(10) : ASKERDO_PUBLISHER, other = mac ? 'B'.repeat(10) : ASKERDO_PUBLISHER.replace(/\d+$/, '1');
  assert.ok(sameMaker(by(ours), [by(ours), by(ours)]));
  for (const wrong of [by(other), by(ours, false), null]) assert.ok(!sameMaker(wrong, [by(ours), by(ours)]));
  assert.ok(!sameMaker(by(other), [null, null]), 'one that names no maker trusts no other either');
});

test('a window this PC made from the AskerDo before never takes the place of the one the user installed', async t => {
  const local = tempDir('askerdo-t3-', t), base = join(local, 'AskerDo-T3'), at = { local, packages: join(base, 'packages') }, running = t3(6733);
  const data = { current: { id: 'signed', made: '2026-12-22', panel: { release: 'v' + t3(6720) } } };
  put(at.packages, 'made', 6733);
  const was = { state: 'made', t3: running, id: 'before', at: Date.now(), package: join(at.packages, 'made.cmd') };
  mkdirSync(base, { recursive: true });
  const best = options => { writeFileSync(join(base, 'build.json'), JSON.stringify(was)); return bestPackage(at, data, running, options); };
  assert.deepEqual([await best({ auto: true }), await best()], [null, null]);
  assert.equal(nextStep({ on: true, data, running, was, have: ownPackages(at, data).map(one => one.t3) }), 'build');
  was.id = 'signed';
  assert.equal((await best({ auto: true }))?.id, 'made');
});

test('on a Mac a package is found as a script and inside the app that brings it', async t => {
  const packages = join(tempDir('askerdo-t3-', t), 'packages'), inside = join(packages, 'Install AskerDo for T3.app/Contents/Resources');
  const data = { current: { id: 'one', made: '2026-12-22', panel: { release: 'v' + t3(6656) } } };
  const pick = async build => (await bestPackage({ packages, platform: 'darwin' }, data, t3(build), { auto: true }))?.file;
  const chip = chipHere(), other = Object.keys(CHIPS).find(name => name !== chip);
  const save = (folder, id, build, made = chip) => {
    const file = join(folder, id + '.command');
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, Buffer.concat([macLauncher({ version: '1', id, t3: t3(build), made: '2026-12-23', size: 4, sha256: 'a'.repeat(64), chip: made }), Buffer.from('data')]));
    return file;
  };
  const script = save(packages, 'script', 6680), app = save(inside, 'app', 6720);
  put(packages, 'windows', 6700);
  save(packages, 'other', 6700, other);
  assert.equal(await pick(6700), script);
  assert.equal(await pick(6720), app);

  // One that was made whole, and never without a program: nobody would see that the menu bar app is missing.
  const home = tempDir('askerdo-t3-', t), stage = join(home, 's'), native = { board: { digest: 'a'.repeat(64) }, finish: { digest: 'b'.repeat(64) } };
  const make = () => seal(stage, { work: home, out: packages, version: '1', commit: 'c'.repeat(40), panel: { release: 'v' + t3(6740) }, native, say() {}, mac: true });
  for (const file of ['node/node', ...Object.values(native).map(({ digest }) => 'native/' + digest + '/AskerDoT3'), 'app/assets/askerdo-tray']) {
    await assert.rejects(make(), /come without/, file);
    mkdirSync(join(stage, file, '..'), { recursive: true });
    writeFileSync(join(stage, file), image('program', other));
    await assert.rejects(make(), /come without/, 'for the other chip: ' + file);
    writeFileSync(join(stage, file), image('program', chip));
  }
  const { output } = await make(), bytes = readFileSync(output), [, size] = /"\$PACKAGE"\) - (\d+)\)\)/.exec(bytes.toString('latin1', 0, 6000));
  assert.equal(await pick(6740), output);
  assert.ok(bytes.toString('latin1', 0, 6000).includes(createHash('sha256').update(bytes.subarray(-size)).digest('hex')));
});

test('a build that ends on a Mac takes all it started with it, also what starts meanwhile', () => {
  const parents = new Map([[2, 1], [3, 2], [9, 1]]), sent = [];
  const run = () => ({ stdout: [...parents].map(pair => pair.join(' ')).join('\n') });
  // The test browser starts just before its parent is held.
  const kill = (pid, signal) => { sent.push(pid + signal); if (pid === 3 && signal === 'SIGSTOP') parents.set(4, 3); };
  endTree(2, { run, kill, onMac: true });
  assert.deepEqual(sent.filter(one => one.endsWith('SIGKILL')).sort(), ['2SIGKILL', '3SIGKILL', '4SIGKILL']);
});

test('the local server looks once for each T3 change, after files stopped changing, and never from a scratch store', { skip: process.platform !== 'win32' }, t => {
  const local = tempDir('askerdo-t3-', t), exe = join(local, 'Programs/t3code/T3 Code (Nightly).exe');
  let runs = 0;
  const look = updateWatch(local, () => { runs++; });
  const looks = times => { for (let i = 0; i < times; i++) look(); return runs; };
  mkdirSync(join(exe, '..'), { recursive: true });
  writeFileSync(exe, 'one');
  mkdirSync(join(local, 'AskerDo-T3'), { recursive: true });
  writeFileSync(join(local, 'AskerDo-T3/askerdo-t3.cmd'), '');
  assert.equal(looks(3), 0, 'no package, nothing to do');
  put(join(local, 'AskerDo-T3/packages'), 'next', 6700);
  assert.equal(looks(1), 0);
  assert.equal(looks(4), 1);
  appendFileSync(exe, 'two');
  assert.equal(looks(1), 1, 'T3 may still be writing');
  assert.equal(looks(4), 2);
  const busy = join(local, 'AskerDo-T3/busy.json');
  writeFileSync(busy, JSON.stringify({ pid: process.pid }));
  appendFileSync(exe, 'three');
  assert.equal(looks(4), 2, 'another setup is at work');
  rmSync(busy);
  assert.equal(looks(2), 3, 'the look comes once that one is done');
  rmSync(join(local, 'AskerDo-T3/packages'), { recursive: true });
  assert.equal(looks(4), 3);
  writeFileSync(join(local, 'AskerDo-T3/state.json'), JSON.stringify({ unfinished: {} }));
  assert.equal(looks(4), 4, 'an install that was cut off is a reason of its own');
  assert.equal(startUpdateWatch(join(local, 'store'), { LOCALAPPDATA: local, ASKERDO_SANDBOX_HOME: join(local, 'elsewhere') }), null);
  assert.equal(startUpdateWatch(join(local, 'store'), { LOCALAPPDATA: local }), null);
});

test('a package file runs its setup, and a damaged or cut copy runs nothing and leaves nothing', { skip: process.platform !== 'win32' }, t => {
  const home = tempDir('askerdo-t3-', t), local = join(home, 'Local'), stage = join(home, 'stage'), zip = join(home, 'payload.zip');
  const setup = join(stage, 'app/integration/t3/install/setup.mjs');
  for (const dir of [local, join(stage, 'node'), join(setup, '..')]) mkdirSync(dir, { recursive: true });
  copyFileSync(process.execPath, join(stage, 'node/node.exe'));
  writeFileSync(setup, 'console.log("setup ran " + process.argv.includes("--yes"))');
  const env = { SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32'), LOCALAPPDATA: local, USERPROFILE: home, TEMP: home, TMP: home };
  spawnSync(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-Command',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:FROM,$env:TO,[IO.Compression.CompressionLevel]::NoCompression,$false)'],
  { env: { ...env, FROM: stage, TO: zip }, windowsHide: true });
  const payload = readFileSync(zip), facts = { version: '1', id: 'one', t3: 't', made: 'm', size: payload.length, sha256: createHash('sha256').update(payload).digest('hex') };
  const forms = { cmd: launcher(facts) };
  // The released form is compiled, which only a PC that makes packages can do.
  if (canCompile()) forms.exe = programHead(readFileSync(installerProgram('1.0.0', home)), facts);
  for (const [form, head] of Object.entries(forms)) {
    const whole = Buffer.concat([head, payload]), damaged = Buffer.from(whole);
    let file;
    damaged[damaged.length - 5000] ^= 1;
    for (const [bytes, runs] of [[whole, true], [damaged, false], [whole.subarray(0, whole.length >> 1), false]]) {
      // Windows can hold a program for a moment after it ended, so each has its own name.
      writeFileSync(file = join(home, 'a package ' + bytes.length + runs + '.' + form), bytes);
      const result = spawnSync(join(process.env.SystemRoot, 'System32/cmd.exe'), ['/d', '/s', '/c', '""' + file + '" --yes"'],
        { cwd: home, env, encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true, timeout: 60000 });
      assert.equal(result.stdout.includes('setup ran true'), runs, form + result.stdout + result.stderr);
      assert.equal(result.status, runs ? 0 : 1);
      assert.ok(!existsSync(join(local, 'AskerDo-T3')));
    }
    if (form === 'exe') {
      writeFileSync(file = join(home, 'released.exe'), whole);
      const release = spawnSync(process.execPath, [join(import.meta.dirname, '../scripts/check-t3-signed.mjs'), file], { env, encoding: 'utf8', windowsHide: true });
      assert.ok(release.status === 1 && release.stderr.includes('not signed'), release.stderr);
    }
  }
});

test('a PC makes the window for its new T3 only when the user turned that on, and not again once T3 changed too much', { skip: process.platform !== 'win32' }, t => {
  const now = 1e12, data = { current: { id: 'one', panel: { release: 'v' + t3(6720) } } }, was = more => ({ t3: t3(6733), id: 'one', at: now - 1000, ...more });
  const step = more => nextStep({ on: true, data, running: t3(6733), was: null, have: [], ...more }, now);
  assert.equal(step(), 'build');
  assert.equal(step({ on: false }), 'clear');
  assert.equal(step({ running: t3(6720) }), 'rest');
  assert.equal(step({ have: [t3(6733)] }), 'rest', 'a package for it is here already');
  assert.equal(step({ data: { ...data, hold: true } }), 'rest', 'the user went back');
  assert.equal(step({ was: was({ state: 'making' }) }), 'rest', 'one at a time');
  assert.equal(step({ was: was({ state: 'making', at: now - 3600000 }) }), 'build', 'the PC went off');
  assert.equal(step({ was: was({ state: 'failed', again: now + 1 }) }), 'rest');
  assert.equal(step({ was: was({ state: 'failed', again: now }) }), 'build');
  assert.equal(step({ was: was({ state: 'changed' }) }), 'rest');
  assert.equal(step({ was: was({ state: 'changed', id: 'older' }) }), 'build', 'a newer AskerDo can follow');
  assert.equal(step({ was: was({ state: 'changed' }), running: t3(6740) }), 'build');
  assert.equal(step({ was: was({ state: 'waiting', how: 'ready ', again: now + 1 }), how: 'on ' }), 'build', 'another choice is looked at once');

  const local = tempDir('askerdo-t3-', t), base = join(local, 'AskerDo-T3'), exe = join(local, 'Programs/t3code/T3 Code (Nightly).exe');
  mkdirSync(join(exe, '..'), { recursive: true });
  mkdirSync(base);
  writeFileSync(exe, 'one');
  writeFileSync(join(base, 'askerdo-t3.cmd'), '');
  let on = false, runs = 0;
  const look = updateWatch(local, () => { runs++; }, () => on), looks = () => { for (let i = 0; i < 3; i++) look(); return runs; };
  assert.equal(looks(), 0);
  on = true;
  assert.equal(looks(), 1);
  appendFileSync(exe, 'two');
  assert.equal(looks(), 2, 'with no package here');
  on = false;
  assert.equal(looks(), 2);
  on = true;
  assert.equal(looks(), 3, 'turned off and on again');
  writeFileSync(join(base, 'state.json'), JSON.stringify({ current: { id: 'two' } }));
  assert.equal(looks(), 4, 'another AskerDo is installed');
  writeFileSync(join(base, 'build.json'), JSON.stringify({ t3: t3(6733), state: 'failed', tries: 1, at: 1, again: 1 }));
  assert.equal(looks(), 5, 'time for another try');
  assert.equal(windowFollows(local).says, undefined, 'nothing to tell the user yet');
  writeFileSync(join(base, 'build.json'), JSON.stringify({ t3: t3(6733), state: 'changed', at: 1 }));
  assert.equal(windowFollows(local).t3, t3(6733));
});

test('a build ends when another AskerDo is installed meanwhile, and the next look starts from that one', { skip: process.platform !== 'win32' }, async t => {
  const home = tempDir('askerdo-t3-', t), local = join(home, 'Local'), base = join(local, 'AskerDo-T3'), before = process.env.ASKERDO_SANDBOX_HOME;
  const at = { local, base, versions: join(base, 'versions'), packages: join(base, 'packages'), native: join(home, 'native'), node: process.execPath, state: join(base, 'state.json'), app: join(home, 'none.exe') };
  const script = join(at.versions, 'one/integration/t3/install/follow.mjs'), data = { current: { id: 'one', panel: { release: 'v' + t3(6720) } } };
  mkdirSync(join(script, '..'), { recursive: true });
  writeFileSync(script, 'process.send({ step: "packages", output: ' + JSON.stringify(join(at.packages, 'made.cmd')) + ' }); setInterval(() => {}, 1000)');
  put(at.packages, 'made', 6733);
  const made = join(at.packages, 'made.cmd'), aside = join(home, 'made.cmd');
  renameSync(made, aside);
  writeFileSync(at.state, JSON.stringify(data));
  process.env.ASKERDO_SANDBOX_HOME = home;
  t.after(() => { if (before === undefined) delete process.env.ASKERDO_SANDBOX_HOME; else process.env.ASKERDO_SANDBOX_HOME = before; });
  mkdirSync(pcDir(), { recursive: true });
  const set = t3Build => writeFileSync(join(pcDir(), 'config.json'), JSON.stringify({ t3Build, t3Builder: 'http://127.0.0.1:9#' + publicOf(newKey()) }));
  assert.equal(t3Follow().mode, 'ready', 'a PC that never saved a setting has the default');
  writeFileSync(join(pcDir(), 'config.json'), '{');
  assert.equal(t3Follow().mode, 'off', 'what cannot be read turns nothing on');
  // A PC that takes finished windows alone never makes one, says so while there is none, and looks again later.
  set('ready');
  await follow(at, data, t3(6733));
  assert.ok(buildOf(local).state === 'waiting' && buildOf(local).again > Date.now() && !existsSync(join(base, 'build')));
  assert.equal(windowFollows(local).making.step, 'waiting');
  assert.ok(buildOf(local).tries === 0 && buildOf(local).waits === 1, 'looking again is no failed build');
  rmSync(join(base, 'build.json'));
  // One that may make its own gives the finished window time first.
  set('on');
  await follow(at, data, t3(6733));
  assert.equal(buildOf(local).state, 'waiting');
  writeFileSync(join(base, 'build.json'), JSON.stringify({ ...buildOf(local), since: Date.now() - 3600000, again: 0 }));
  const over = follow(at, data, t3(6733));
  assert.equal(buildOf(local).state, 'making');
  // T3's windows show the part the build says it is at.
  for (let i = 0; i < 100 && windowFollows(local).making?.step !== 'packages'; i++) await new Promise(r => setTimeout(r, 100));
  assert.deepEqual(windowFollows(local), { making: { t3: t3(6733), step: 'packages' } });
  writeFileSync(at.state, JSON.stringify({ current: { ...data.current, id: 'two' } }));
  await over;
  const was = buildOf(local);
  assert.ok(buildDue(was) && !existsSync(join(base, 'build/askerdo')));
  assert.equal(nextStep({ on: true, data: JSON.parse(readFileSync(at.state, 'utf8')), running: t3(6733), was, have: [] }), 'build');

  // The other one was that build's own package, which installs itself while the build still tidies up.
  renameSync(aside, made);
  await follow(at, { current: { id: 'two', panel: { release: 'v' + t3(6733) } } }, t3(6733));
  assert.ok(!existsSync(made) && !buildOf(local), 'a package in use leaves no file behind');
});

test('a PC takes only a finished window the builder signed for its own AskerDo and T3, and its copy stays as it was otherwise', async t => {
  const home = tempDir('askerdo-t3-', t), web = join(home, 'web'), root = join(home, 'build'), to = join(root, 's/panel'), list = join(root, 'nightlies.json');
  const commit = 'a'.repeat(40), version = t3(6733), release = 'v' + version, name = windowName(commit, version), pem = newKey();
  mkdirSync(join(home, 'made/assets'), { recursive: true });
  for (const folder of [web, root]) mkdirSync(folder, { recursive: true });
  for (const [file, text] of Object.entries({ 'index.html': '<script type="module" src="/assets/index-1.js"></script>', 'assets/index-1.js': 'one', 'assets/ChatView-1.js': 'AskerDo' }))
    writeFileSync(join(home, 'made', file), text);
  const was = JSON.stringify([{ release: 'v' + t3(6720) }]);
  writeFileSync(list, was);
  const { distribution } = await import('../integration/t3/release/store.mjs');
  assert.equal(spawnSync(process.platform === 'win32' ? join(process.env.SystemRoot, 'System32/tar.exe') : 'tar', ['-czf', join(web, name + '.tgz'), '-C', join(home, 'made'), '.']).status, 0);
  const bytes = readFileSync(join(web, name + '.tgz'));
  const facts = { commit, t3: version, selected: distribution(join(home, 'made'), undefined, undefined, null, release), entry: { release }, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  const server = createServer((asked, answer) => { const file = join(web, asked.url); if (existsSync(file)) answer.end(readFileSync(file)); else answer.writeHead(404).end(); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await builderLines(address + '#' + publicOf(pem)))[0].state, 'note', 'check says when nothing answers there');
  writeFileSync(join(web, 'builder.json'), JSON.stringify({ key: publicOf(pem) }));
  assert.deepEqual(await builderLines(address + '#' + publicOf(pem)), []);
  assert.equal((await builderLines(address + '#' + publicOf(newKey()))).length, 1);
  const take = (key = publicOf(pem)) => readyWindow('http://127.0.0.1:' + server.address().port + '#' + key, { commit, t3: version }, { root, to, list, every: 20 });
  const refused = async (why, ...key) => { await assert.rejects(take(...key), why); assert.ok(!existsSync(to) && readFileSync(list, 'utf8') === was, why); };
  const offer = said => writeFileSync(join(web, name + '.json'), said);

  await refused('nothing there yet');
  offer(signed(facts, pem));
  await refused('another key', publicOf(newKey()));
  offer(signed(facts, pem).replace('selected', 'Selected'));
  await refused('changed after it was signed');
  offer(signed({ ...facts, commit: 'b'.repeat(40) }, pem));
  await refused('for another AskerDo');
  offer(signed({ ...facts, sha256: 'c'.repeat(64) }, pem));
  await refused('other bytes');
  rmSync(join(web, name + '.json'));
  const asked = async said => { writeFileSync(join(web, 'builder.json'), JSON.stringify(said)); return offered(address + '#' + publicOf(pem), { commit, t3: version }); };
  assert.equal(await asked({ serves: ['b'.repeat(40)] }), 'older', 'it makes none for this AskerDo');
  assert.equal(await asked({ serves: [commit], making: { commit, t3: version, since: Date.now() } }), 'making');
  assert.equal(await asked({ serves: [commit], making: { commit, t3: version, since: Date.now() - 2 * 3600000 } }), null, 'that build was cut off');
  const passed = { newest: t3(6746), older: [version], serves: [commit, 'b'.repeat(40)] };
  assert.equal(await asked(passed), null, 'a T3 before the newest still gets one for the newest AskerDo');
  assert.equal(await asked({ ...passed, older: [] }), 'behind');
  assert.equal(await asked({ ...passed, serves: ['b'.repeat(40), commit] }), 'behind');
  assert.equal(await asked({ ...passed, serves: ['b'.repeat(40)] }), 'older', 'it may not know this AskerDo yet');
  // The builder is still at it, so the PC waits for it.
  writeFileSync(join(web, 'builder.json'), JSON.stringify({ making: { commit, t3: version } }));
  setTimeout(() => offer(signed(facts, pem)), 100);
  assert.equal((await take()).selected, facts.selected);
  assert.equal(readFileSync(join(to, 'assets/ChatView-1.js'), 'utf8'), 'AskerDo');
  assert.equal(JSON.parse(readFileSync(list, 'utf8')).at(-1).release, release);
});

test('the builder makes the newest T3 once for each AskerDo it holds, then the ones before it for the newest AskerDo, and tries again only what can still work', async () => {
  const now = 1e9, commit = 'a'.repeat(40), want = { commit, t3: t3(6733) }, older = 'b'.repeat(40);
  const next = ({ failed, ...more } = {}) => nextWindow({ commits: [commit], t3s: [want.t3, t3(6720), t3(6710)], made: [], failed: failed ? [failed] : [], ...more }, now);
  assert.deepEqual(next(), want);
  assert.equal(next({ made: [windowName(commit, want.t3)] }), null);
  assert.equal(next({ failed: { ...want, again: now + 1 } }), null);
  assert.deepEqual(next({ failed: { ...want, again: now - 1 } }), want);
  assert.equal(next({ failed: { ...want, again: now - 1, changed: true } }), null, 'only a newer AskerDo can');
  // A type check that ran out of memory says nothing about T3. One that names a type error comes back each time.
  for (const [said, changed] of [['FATAL ERROR: Reached heap limit', false], ['src/a.ts(1,2): error TS2345: no', true]]) {
    const row = await step('type-check.mjs', process.execPath, ['-e', 'console.error(' + JSON.stringify(said) + '); process.exitCode = 1'], {});
    assert.equal(refused([row]).changed, changed);
  }
  const both = { commits: [commit, older] }, second = { commit: older, t3: want.t3 };
  assert.deepEqual(next(both), want, 'the newest AskerDo first');
  assert.deepEqual(next({ ...both, made: [windowName(commit, want.t3)] }), second, 'a PC may still run the one before');
  assert.deepEqual(next({ ...both, failed: { ...want, changed: true } }), second, 'one that fails holds no other');
  const before = { commit, t3: t3(6720) }, had = [windowName(older, before.t3)], all = [windowName(commit, want.t3), windowName(older, want.t3), ...had];
  assert.deepEqual(next({ ...both, made: had }), want, 'the newest T3 comes before the older ones');
  assert.deepEqual(next({ ...both, made: all }), before, 'an update takes no screens away, and 6710 had none');
  assert.equal(next({ ...both, made: all, failed: { ...before, again: now + 1 } }), null);
  assert.equal(next({ ...both, made: [...all.slice(0, 2), windowName(commit, before.t3)] }), null, 'only for the newest AskerDo');
  const state = { serves: [commit, older], newest: want.t3 };
  assert.equal(tells(state, want), true, 'the newest AskerDo not made is worth a mail');
  assert.equal(tells(state, before), false, 'a T3 before the newest is not');
  assert.equal(tells({ ...state, newest: t3(6746), told: commit }, { ...want, t3: t3(6746) }), false, 'the next T3 fails for the same reason');
  assert.equal(tells(state, second), false, 'an older AskerDo is not');
  const day = 86400000, files = [[6700, 15], [6710, 13], [6733, 20]].flatMap(([one, days]) => ['json', 'tgz'].map(kind => ({ name: windowName(commit, t3(one)) + '.' + kind, created_at: new Date(30 * day - days * day).toISOString() })));
  assert.deepEqual(outdated(files, [want.t3], 30 * day), files.slice(0, 2), 'two weeks, and the one for the T3 of now stays');
});

test('a moment of trouble at GitHub does not end the run, and a real refusal does at once', async () => {
  const answers = (...all) => { let asked = 0; return { run: () => patiently(async () => { const one = all[asked++]; if (one.passing === undefined) return one; throw Object.assign(new Error('GitHub'), one); }, 1), asked: () => asked }; };
  const passes = answers({ passing: true }, { passing: true }, { id: 7 }), refused = answers({ passing: false }, { id: 7 });
  assert.deepEqual(await passes.run(), { id: 7 });
  await assert.rejects(refused.run());
  assert.equal(refused.asked(), 1);
});
