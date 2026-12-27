// The installed T3 and Claude builds the private runs accept, the plugin staged from a commit, and the end of a run's own processes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer as createNet } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { listen } from './claude-lab-plugin.mjs';

// Each build by its hash.
export const pins = {
  app: '2b49dc63861c162674c35af4c6dba8b998eb749b467efca8e37d83f00f0903be',
  archive: '061ad6b147332a20af923c9a2a8f7ec97868912e6eba9c861cf58819fd82af07',
  claude: ['04bb534359956e47bd24441143fa86687b55054b6fc4ed7951ae7428589a655a', '1884bd6f1669c573bb158d6ccb9561fbd0f041f24eb67fa0897cca8c02c8c3fa',
    '75202132ee12f652d018d711092243bbfce75c36b450b3d705ade897f6196f5a', '4302cbd6697cfa9e0d91c268092968c0b1b0b4e4a3865000d87e0d8c8381a7e7'],
};
// Each supported official T3 build with the Claude builds measured beside it.
// A pair runs only whole: the app, its server archive, its reported server
// version and one of its own Claude executables with that executable's version.
export const builds = Object.freeze([
  Object.freeze({ exe:'T3 Code (Beta).exe', app:pins.app, archive:pins.archive, server:'0.1.16',
    claude:Object.freeze(pins.claude.map((hash, i) => Object.freeze({ hash, version:['2.1.346', '2.1.348', '2.1.351', '2.1.352'][i] }))) }),
  Object.freeze({ exe:'T3 Code (Nightly).exe', app:'8897fb9f714aaf62f9e7ece84ff6f25f1b06f22ececfa483453846624f448302',
    archive:'257f260b51dc7999b06331fbbe9fd836d44abccb6b2f5410728a9a66a939b391', server:'0.1.18-nightly.20261222.6600',
    claude:Object.freeze([Object.freeze({ hash:'93abcc68fac0d2ae8fd38ad83a4e87318b899e441faf9ab1403632f380bd874f', version:'2.1.354' })]) }),
  Object.freeze({ exe:'T3 Code (Nightly).exe', app:'6fd457f66c4f6824468491eb953659797cc1dc542861a7aaa580705b965f7a53',
    archive:'00f804eccaef84c266d64567791fce5e6ad905f53619c6c1be71fa76c786a9f1', server:'0.1.18-nightly.20261223.6656',
    claude:Object.freeze([Object.freeze({ hash:'93abcc68fac0d2ae8fd38ad83a4e87318b899e441faf9ab1403632f380bd874f', version:'2.1.354' }),
      Object.freeze({ hash:'c00fd28083c4f6156959eab0e4fa419bd8d4a66604368fdec09aad74e8c653e0', version:'2.1.355' })]) }),
  Object.freeze({ exe:'T3 Code (Nightly).exe', app:'a8df8102e1564af816a888fb086c43adf7e26056eb74450ccacd1b91f9851fa6',
    archive:'f3f49a611bd87f826ffee3fbe2b688faaf255bc01fe1deca66412c23664a8746', server:'0.1.18-nightly.20261223.6683',
    claude:Object.freeze([Object.freeze({ hash:'3be5ad1bd64cb4da4e88828513d7a91d4e0c554571b70251a68fca162154ce18', version:'2.1.357' })]) }),
  Object.freeze({ exe:'T3 Code (Nightly).exe', app:'6643f39e9d3bb27c17a17f8f54cb7329cfd986316027f5d02c8fcf331f5bd977',
    archive:'5d272f7d5dfdfc19cf83229de18d4ea558eb99d77c6547f2ad50e652d1fa19d5', server:'0.1.18-nightly.20261223.6701',
    claude:Object.freeze([Object.freeze({ hash:'3be5ad1bd64cb4da4e88828513d7a91d4e0c554571b70251a68fca162154ce18', version:'2.1.357' })]) }),
]);

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}

// The one installed official build and its Claude, both pinned as a pair. Two
// installed builds, an unknown hash or a Claude from another pair is refused.
export async function pinnedPair(installation, claudeExe, versionOf, known = builds) {
  const present = known.filter(b => existsSync(join(installation, b.exe)));
  assert.equal(new Set(present.map(b => b.exe)).size, 1, 'Expected exactly one supported T3 build installed');
  const app = realpathSync.native(join(installation, present[0].exe));
  const found = await sha256(app), build = present.find(b => b.app === found) ?? present[0];
  const archive = realpathSync.native(join(installation, 'resources/server.asar'));
  assert.ok(lstatSync(app).isFile() && lstatSync(archive).isFile());
  assert.equal(found, build.app, 'Unexpected build of ' + build.exe);
  assert.equal(await sha256(archive), build.archive, 'Unexpected server archive for ' + build.exe);
  const claude = realpathSync.native(claudeExe);
  assert.ok(lstatSync(claude).isFile());
  const hash = await sha256(claude);
  const match = build.claude.find(c => c.hash === hash);
  assert.ok(match, 'Claude executable not pinned with ' + build.exe);
  const claudeVersion = versionOf(claude);
  assert.equal(claudeVersion, match.version, 'Claude version does not match its pin');
  return { app, archive, claude, claudeVersion, server:build.server, t3:build.exe };
}

const repo = resolve(import.meta.dirname, '../../..');
// An installed plugin is the whole repository. Leave out only what no session
// runs, so a folder the mod starts to use is staged without a change here.
export const shipped = ['.', ...['docs/t3', 'docs/ws-*', 'test', 'tray'].map(p => ':(exclude)' + p)];
// The plugin as committed, so a working-tree edit cannot reach the run.
// ref names an earlier commit, for a control on the plugin before a change.
export function stagePlugin(home, ref = 'HEAD') {
  const root = join(home, 'plugin'), tar = join(home, 'plugin.tar');
  const head = execFileSync('git', ['rev-parse', '--verify', ref + '^{commit}'], { cwd:repo, encoding:'utf8' }).trim();
  execFileSync('git', ['archive', '--format=tar', '-o', tar, head, '--', ...shipped], { cwd:repo });
  mkdirSync(root);
  execFileSync(join(process.env.SystemRoot, 'System32/tar.exe'), ['-xf', tar, '-C', root]);
  rmSync(tar);
  return { root, head };
}

export async function vacantPort() {
  const socket = createNet();
  const port = await listen(socket);
  await new Promise(ok => socket.close(ok));
  return String(port);
}

// One snapshot of every process: pid, parent, start time, executable and
// whether its command line names the lab home.
export function processTable(home) {
  assert.ok(!/['"]/.test(home));
  return JSON.parse(powershell("ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID } | ForEach-Object { [pscustomobject]@{ pid=[int]$_.ProcessId; " +
    "parent=[int]$_.ParentProcessId; at=([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(); exe=$_.ExecutablePath; " +
    "home=[bool]($_.CommandLine -and $_.CommandLine.Contains('" + home + "')) } })"));
}

// PowerShell writes profile caches, so it gets a throwaway profile of its own.
function powershell(query) {
  const shell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const own = mkdtempSync(join(tmpdir(), 'askerdo-surface-ps-'));
  try {
    const env = { SystemRoot:process.env.SystemRoot, USERPROFILE:own, HOME:own, APPDATA:join(own, 'R'), LOCALAPPDATA:join(own, 'L'),
      TEMP:own, TMP:own, PSModuleAnalysisCachePath:join(own, 'ps') };
    return execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', query],
      { encoding:'utf8', env, windowsHide:true, timeout:180000, maxBuffer:16000000 });
  } finally { rmSync(own, { recursive:true, force:true, maxRetries:5 }); }
}

// Ends the process only if it still has that start time, read in the same call.
export const endIfSame = one => endEachSame([one]) === 1;
// Starting PowerShell takes longer than ending a program, so one ends them all and says how many.
function endEachSame(rows) {
  for (const { pid, at } of rows) assert.ok(Number.isSafeInteger(pid) && Number.isSafeInteger(at));
  return powershell(rows.map(({ pid, at }) => "$p = Get-CimInstance Win32_Process -Filter 'ProcessId=" + pid + "'; " +
    "if ($p -and ([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds() -eq " + at + ") { Stop-Process -Id " + pid + " -Force -ErrorAction SilentlyContinue; 'ended' }").join('; '))
    .split('ended').length - 1;
}

// The lab's own processes: a root it holds a handle or log line for, naming its
// home, and every descendant. Each started after the lab and runs a known
// executable. A descendant needs its recorded parent, same pid and start time,
// in this snapshot and started no earlier, so a reused pid adopts nothing.
export function ownProcesses(table, { roots, since, exes, own = new Map() }) {
  const known = new Set(exes.map(e => resolve(e).toLowerCase()));
  const fits = p => p.at >= since && typeof p.exe === 'string' && known.has(resolve(p.exe).toLowerCase());
  for (const p of table) if (roots.includes(p.pid) && p.home && fits(p) && !own.has(p.pid)) own.set(p.pid, p);
  const now = new Map(table.map(p => [p.pid, p.at]));
  const parentOk = p => own.has(p.parent) && now.get(p.parent) === own.get(p.parent).at && own.get(p.parent).at <= p.at;
  for (let grew = true; grew;) {
    grew = false;
    for (const p of table) if (!own.has(p.pid) && fits(p) && parentOk(p)) { own.set(p.pid, p); grew = true; }
  }
  return { own, unknown:table.filter(p => p.home && !own.has(p.pid) && p.pid !== process.pid) };
}

// End only the lab's own processes, each checked again by pid and start time
// just before it is ended. Unknown processes naming the home are left alone.
export async function endLabProcesses({ home, since, exes, roots }) {
  const report = { ended:0, left:0, unknown:0 };
  const own = new Map();
  for (let i = 0; i < 4; i++) {
    const table = processTable(home);
    // Roots are named once, by the first snapshot; later ones add descendants.
    const { unknown } = ownProcesses(table, { roots:i ? [] : roots, since, exes, own });
    report.unknown = unknown.length;
    const alive = table.filter(p => own.get(p.pid)?.at === p.at);
    report.left = alive.length;
    if (!alive.length) break;
    report.ended += endEachSame(alive);
    await pause(500);
  }
  return report;
}

