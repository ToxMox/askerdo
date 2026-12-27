import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const windows = process.env.SystemRoot ?? 'C:\\Windows';

// Windows PowerShell by its full path: this must work with an empty PATH, and when PowerShell 7
// started us, whose module path breaks it.
export function powershell(script, vars = {}) {
  const result = spawnSync(join(windows, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    // Its own output encoding loses letters outside the PC's language.
    ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);' + script], { encoding: 'utf8', windowsHide: true, timeout: 60000,
      stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, PSModulePath: undefined, ...vars } });
  return result.status === 0 ? result.stdout.trim() : '';
}
