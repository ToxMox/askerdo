// The T3 and the Claude Code this PC has today, for the finish check. It names what it found instead of
// pinning a build, so the check still runs after an update. Both programs must carry a valid signature.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const EXES = ['T3 Code (Nightly).exe', 'T3 Code (Beta).exe'];

async function signed(files) {
  const system = process.env.SystemRoot;
  const { stdout } = await run(join(system, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command',
    "($env:ASKERDO_SIGNED_FILES -split '\\|') | ForEach-Object { [string](Get-AuthenticodeSignature -LiteralPath $_).Status }"],
  { windowsHide: true, timeout: 90000, env: { SystemRoot: system, ASKERDO_SIGNED_FILES: files.join('|') } });
  return stdout.trim().split(/\r?\n/).every(status => status === 'Valid');
}

// A part of the finish check is given the pair its first process looked up.
export async function installedPair() {
  if (process.env.ASKERDO_FINISH_PAIR) return JSON.parse(process.env.ASKERDO_FINISH_PAIR);
  assert.equal(process.platform, 'win32');
  const installation = join(process.env.LOCALAPPDATA, 'Programs/t3code');
  const found = EXES.flatMap(name => { try { return [realpathSync.native(join(installation, name))]; } catch { return []; } });
  assert.equal(found.length, 1, 'Expected one installed T3 Code');
  const [app] = found, archive = realpathSync.native(join(installation, 'resources/server.asar'));
  const claude = realpathSync.native(process.env.ASKERDO_CLAUDE_FIXTURE_EXE || join(process.env.USERPROFILE, '.local/bin/claude.exe'));
  assert.ok(await signed([app, claude]), 'T3 Code or Claude Code has no valid signature');
  const home = mkdtempSync(join(tmpdir(), 'askerdo-finish-pair-'));
  try {
    const env = { SystemRoot: process.env.SystemRoot, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home, T3CODE_HOME: home };
    const options = { windowsHide: true, timeout: 60000, cwd: home };
    const [server, claudeVersion] = await Promise.all([
      run(app, [join(archive, 'apps/server/dist/bin.mjs'), '--version'], { ...options, env: { ...env, ELECTRON_RUN_AS_NODE: '1' } }).then(r => /\d+\.\d+\.\d+\S*/.exec(r.stdout)[0]),
      run(claude, ['--version'], { ...options, env }).then(r => r.stdout.trim().split(/\s/)[0])]);
    return { app, archive, claude, server, claudeVersion };
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 6 }); }
}
