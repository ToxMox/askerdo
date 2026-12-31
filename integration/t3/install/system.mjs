// What the setup does or says differently on Windows and on a Mac. Everything else is the same on both.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { agentFile } from '../../../lib/board-agent.mjs';
import { wordsFor } from '../system-words.mjs';
import { powershell } from './powershell.mjs';

export const mac = process.platform === 'darwin';
const own = mac ? {
  system: 'macOS', user: 'this Mac user', stop: 'Control C', tray: 'menu bar icon', getNode: 'install Node from nodejs.org', node: 'Install it from nodejs.org.',
  restore: 'in T3 Code choose View in the menu bar, then Restore Bundled Frontend.',
} : {
  system: 'Windows', user: 'this Windows user', stop: 'Ctrl+C', tray: 'tray icon', getNode: 'winget install OpenJS.NodeJS', node: 'Install it with: winget install OpenJS.NodeJS',
  restore: 'in T3 Code press Alt, then choose View and Restore Bundled Frontend.',
};
// The words every AskerDo text has for a system, with what only the setup says.
export const its = { ...wordsFor(process.platform), ...own };
export const press = letter => its.key + (mac ? ' ' : '+') + letter;

// What went wrong, for a person to read. A full drive says so itself, where the system's own words name a code.
export const inWords = error => ['ENOSPC', 'EDQUOT'].includes(error?.code) || /\bENOSPC\b|not enough space on the disk/i.test(error?.message ?? '') ? 'The drive is full. Make room on it, then try again.' : error.message;

// Where the local server's start at sign-in is kept, for the list of what changes.
export const signIn = (home, onMac = mac) => onMac ? agentFile(home) : 'Windows Task Scheduler, AskerDo board';
export const signInNote = 'macOS shows a notice that something was added that can run in the background. It is AskerDo\'s local server, and macOS may call it node or Node.js Foundation. Leave it on, or the server does not start when you log in.';
// Without this permission macOS answers node with "no route to host" for every address on the network.
export const networkNote = 'If your board is on another computer, macOS asks whether node may find devices on your local network. node is AskerDo\'s local server: choose Allow, or it cannot reach the board. The switch is in System Settings, Privacy & Security, Local Network.';

export const copyText = (text, run = spawnSync, onMac = mac) => run(onMac ? '/usr/bin/pbcopy' : join(process.env.SystemRoot, 'System32', 'clip.exe'), [],
  // Without a language set, pbcopy reads letters beyond ASCII wrong.
  { input: text, windowsHide: true, ...(onMac && { env: { ...process.env, LC_ALL: 'en_US.UTF-8' } }) }).status === 0;

const listed = (run, ...args) => String(run('/bin/ps', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).stdout ?? '').split('\n')
  .map(line => /^\s*(\d+)\s+(.+?)\s*$/.exec(line)).filter(Boolean).map(([, pid, rest]) => [Number(pid), rest]);

// The program a process runs, or ''.
export const programOf = (pid, run = spawnSync, onMac = mac) => onMac ? listed(run, '-ww', '-o', 'pid=,comm=', '-p', String(pid))[0]?.[1] ?? '' :
  powershell('(Get-Process -Id $env:LOOK_AT).Path', { LOOK_AT: String(pid) });

// How many programs from two of AskerDo's own folders run now, this one left out.
export function usersOf(one, two, run = spawnSync, onMac = mac) {
  if (onMac) return listed(run, '-axww', '-o', 'pid=,comm=').filter(([pid, path]) => pid !== process.pid &&
    [one, two].some(folder => path.toLowerCase().startsWith(folder.toLowerCase() + '/'))).length;
  return Number(powershell('@(Get-Process | Where-Object { $_.Id -ne $env:SELF -and $_.Path -and ($_.Path.StartsWith($env:ONE) -or $_.Path.StartsWith($env:TWO)) }).Count',
    { SELF: String(process.pid), ONE: one + '\\', TWO: two + '\\' }));
}

// Ends a process this setup started, with everything that one started. On a Mac they are held first, so none starts another
// meanwhile. A process group would miss the test browser, which has one of its own.
export function endTree(pid, { run = spawnSync, kill = process.kill.bind(process), onMac = mac } = {}) {
  if (!onMac) return void run(join(process.env.SystemRoot, 'System32/taskkill.exe'), ['/T', '/F', '/PID', String(pid)], { windowsHide: true });
  const held = new Set(), send = (one, signal) => { try { kill(one, signal); } catch { /* it ended by itself */ } };
  for (let next = [pid]; next.length;) {
    for (const one of next) { held.add(one); send(one, 'SIGSTOP'); }
    next = listed(run, '-ax', '-o', 'pid=,ppid=').filter(([one, parent]) => held.has(Number(parent)) && !held.has(one)).map(([one]) => one);
  }
  for (const one of held) send(one, 'SIGKILL');
}

// Runs a package file in this window and answers with its exit code.
export function runPackage(file, args, { quiet = false, run = spawnSync, onMac = mac } = {}) {
  const stdio = [quiet ? 'ignore' : 'inherit', 'inherit', 'inherit'];
  const result = onMac ? run('/bin/sh', [file, 'install', ...args], { stdio }) :
    run(join(process.env.SystemRoot, 'System32', 'cmd.exe'), ['/d', '/s', '/c', '""' + file + '" ' + ['install', ...args].join(' ') + '"'],
      { stdio, windowsVerbatimArguments: true, windowsHide: true });
  return result.status ?? 1;
}
