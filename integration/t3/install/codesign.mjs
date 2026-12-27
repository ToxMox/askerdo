// What macOS says about a signature. A program counts as somebody's only when macOS itself checks it against that maker,
// because a name inside a certificate can be anything.
import { spawnSync } from 'node:child_process';

const CODESIGN = '/usr/bin/codesign';
const text = result => result.status === 0 ? String(result.stdout).trim() : '';
export const requirement = (team, id) => '=anchor apple generic and certificate leaf[subject.OU] = "' + team + '"' + (id ? ' and identifier "' + id + '"' : '');

// `who` names the team alone and the team with the program's own name. An app is asked for as a whole, with everything in it.
export function signature(path, run = spawnSync) {
  const ask = (command, ...args) => run(command, args, { encoding: 'utf8', timeout: 180000 });
  const shown = ask(CODESIGN, '--display', '--verbose=2', path), said = String(shown.stderr ?? '') + String(shown.stdout ?? '');
  const line = key => new RegExp('^' + key + '=(.+)$', 'm').exec(said)?.[1];
  const team = /^[A-Z0-9]{10}$/.exec(line('TeamIdentifier') ?? '')?.[0], id = /^[\w.-]+$/.exec(line('Identifier') ?? '')?.[0];
  const valid = shown.status === 0 && !!team && !!id && ask(CODESIGN, '--verify', ...path.endsWith('.app') ? ['--deep'] : [], '--strict', '-R', requirement(team, id), path).status === 0;
  return { valid, who: team ? [team, team + '/' + id] : [], by: line('Authority')?.replace(/^Developer ID Application: /, '').replace(/ \([A-Z0-9]{10}\)$/, '') ?? '' };
}

export const appVersion = (app, run = spawnSync) =>
  text(run('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', app + '/Contents/Info.plist'], { encoding: 'utf8', timeout: 10000 }));
// Only for a program whose signature was checked: it is started to be asked.
export const nodeVersion = (node, run = spawnSync) => text(run(node, ['--version'], { encoding: 'utf8', timeout: 30000 })).replace(/^v/, '');
