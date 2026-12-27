// A PC that makes the window for a new T3 by itself (docs/t3/auto-build.md), on scratch profiles with a real package,
// the real signed T3 programs and the real downloads. T3 is never started; it only changes on disk, as its update does.
//   follow-profile.mjs <package for the earlier T3 .cmd> <earlier T3 .exe> <later T3 .exe> [<archive of the later T3's source, edited> ...]
// Without an archive T3 is followed. With one, T3 changed something AskerDo cannot follow, and the present window stays.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statfsSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { finish, json, profile, step, t3App, windows, work } from './scratch-pc.mjs';

const [installed, earlier, later, ...edited] = process.argv.slice(2).map(file => resolve(file));
const free = () => { const { bavail, bsize } = statfsSync(work); return bavail * bsize / 1e9; };
// The programs of a build: how many, their memory and their priority.
const busy = () => spawnSync(join(windows, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command',
  "$p=@(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like ($env:WORK + '\\*') -and $_.CommandLine -match 'AskerDo-T3.build' }); " +
  "$g=@($p | ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }); " +
  "'{0} {1:n1} {2}' -f $g.Count, (($g | Measure-Object PrivateMemorySize64 -Sum).Sum/1e9), (($g.PriorityClass | Sort-Object -Unique) -join ',')"],
{ env: { ...process.env, WORK: work }, windowsHide: true, encoding: 'utf8' }).stdout.trim();

async function newPc(name) {
  const pc = profile(name, earlier), base = join(pc.local, 'AskerDo-T3');
  await pc.run(installed, '--yes');
  const receipt = () => json(join(pc.local, 'AskerDo-T3-Development/installed.json'));
  const said = () => { try { return json(join(base, 'build.json')); } catch { return null; } };
  return { ...pc, base, receipt, said, first: receipt(), update: async () => {
    // AskerDo may be reading the T3 program at this moment. T3's own installer tries again too.
    for (let left = 30; ; left--) try { copyFileSync(later, join(pc.home, t3App)); return; } catch (error) { if (!left) throw error; await wait(1000); }
  } };
}

async function followed() {
  const pc = await newPc('follow'), { base, run, cmd, said, first } = pc, build = join(base, 'build');
  await wait(25000);
  assert.ok(!existsSync(build) && !said());
  console.log(await run(cmd, 'run settings set t3Build on'));
  await wait(25000);
  assert.ok(!existsSync(build) && !said(), 'a build started while T3 and the window match');
  step('off, or with the window at T3\'s version, nothing starts');
  await pc.update();
  const from = Date.now(), room = free();
  let most = 0, seen = '', rows = new Set();
  while (pc.receipt().selected === first.selected) {
    const now = said();
    if (now && now.state !== 'making') assert.equal(now.state, 'made', JSON.stringify(now));
    assert.ok(Date.now() - from < 2400000, 'no window after 40 minutes');
    most = Math.max(most, room - free());
    if (existsSync(build)) { const [count, memory, priority] = busy().split(' '); rows.add(priority); if (Number(memory) > Number(seen.split(' ')[1] ?? 0)) seen = count + ' ' + memory; }
    await wait(5000);
  }
  const took = Math.round((Date.now() - from) / 1000);
  while (existsSync(join(base, 'busy.json')) || said() || json(join(base, 'state.json')).pending) { assert.ok(Date.now() - from < took * 1000 + 120000, 'it did not come to rest: ' + JSON.stringify(said())); await wait(1000); }
  const { release, folder } = pc.receipt();
  step('T3 changed, and ' + took + ' s later its window is in: ' + first.release + ' to ' + release + ', in the folder T3 trusts');
  assert.equal(folder, first.folder);
  assert.deepEqual((await pc.check()).problems, []);
  assert.deepEqual(readdirSync(join(base, 'packages')), []);
  console.log('most disk ' + most.toFixed(1) + ' GB, kept ' + (room - free()).toFixed(1) + ' GB, most programs and memory in GB: ' + seen + ', priorities: ' + [...rows].join(' '));
  console.log('kept: ' + readdirSync(build).join(', ') + ' / ' + readdirSync(join(build, 'cache')).join(', '));
  console.log(readFileSync(join(build, 'build.log'), 'utf8').split('\n').filter(line => /passed in|FAILED|: \d+ s$/.test(line)).join('\n'));
  await run(cmd, 'run settings set t3Build off');
  for (let i = 0; existsSync(build); i++) { assert.ok(i < 120, 'turned off, and its files stay'); await wait(1000); }
  step('turned off, everything it kept is gone and the window stays: ' + pc.receipt().release);
}

async function kept(archive) {
  const pc = await newPc('kept-' + basename(archive, '.tar.gz').split('-').pop()), { base, run, cmd, said, first } = pc, cache = join(base, 'build/cache');
  const { version } = JSON.parse(spawnSync(join(windows, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-Command', "@{version=(Get-Item -LiteralPath $env:T3).VersionInfo.FileVersion}|ConvertTo-Json"], { env: { ...process.env, T3: later }, encoding: 'utf8' }).stdout);
  const commit = /^t3code-([a-f0-9]{40})/.exec(basename(archive))[1];
  // As if the download was there from a try an hour ago, so the edited source is the one it reads.
  mkdirSync(cache, { recursive: true });
  copyFileSync(archive, join(cache, 't3code-' + commit + '.tar.gz'));
  const { current } = json(join(base, 'state.json'));
  writeFileSync(join(base, 'build.json'), JSON.stringify({ t3: version, id: current.id, state: 'failed', at: 0, tries: 0, again: 0 }));
  await run(cmd, 'run settings set t3Build on');
  await pc.update();
  const from = Date.now();
  while (said()?.state !== 'changed') { assert.ok(['failed', 'making'].includes(said()?.state) && !(said().tries > 0) && Date.now() - from < 2400000, JSON.stringify(said())); await wait(1000); }
  const { problems, notes } = await pc.check(), { windowFollows } = await import('../../../lib/t3-update.mjs');
  assert.deepEqual([pc.receipt().selected, problems], [first.selected, []]);
  assert.ok(notes.some(note => note.problem.includes(version)));
  assert.equal(windowFollows(pc.local).t3, version);
  step('T3 changed code AskerDo relies on: after ' + Math.round((Date.now() - from) / 1000) + ' s the present window stays, ' + first.release);
  console.log('the panel: ' + windowFollows(pc.local).says + '\ncheck: ' + JSON.stringify(notes.find(note => note.problem.includes(version)), null, 1));
  await wait(30000);
  assert.equal(said().state, 'changed', 'it tried again');
  step('and it does not try again');
}

let failed = false;
try { if (!edited.length) await followed(); for (const archive of edited) await kept(archive); }
catch (error) { failed = true; console.error(error); process.exitCode = 1; }
finally { finish(failed); }
