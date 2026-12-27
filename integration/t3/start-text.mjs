// Prepares what chat-start.mjs prints: this PC's reply style and the T3 tools, from the saved options.
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { queueMode } from '../../lib/builder.js';
import { DEFAULT_CONFIG } from '../../lib/node-helpers.mjs';
import { readLeftOut } from '../../lib/t3-project.mjs';
import { forT3, t3Portable, t3SurfaceSection } from '../../lib/t3-text.mjs';
import { isMac, wordsFor } from './system-words.mjs';
import { buildStyleNote } from './contract.mjs';
import { programFiles } from '../../lib/places.mjs';
import { nodeOnPath, packageCommand } from './hook-node.mjs';

const lib = join(import.meta.dirname, '../../lib');
const sources = () => {
  const read = (dir, name) => readFileSync(join(dir, name), 'utf8').replaceAll('../../lib/', './');
  return { 'chat-start.mjs': read(import.meta.dirname, 'chat-start.mjs'), 'linked-chat.mjs': read(lib, 'linked-chat.mjs'), 'project-id.mjs': read(lib, 'project-id.mjs'), 'repo-name.mjs': read(lib, 'repo-name.mjs') };
};
const sha = data => createHash('sha256').update(data).digest('hex');
const stat = path => lstatSync(path, { throwIfNoEntry: false });
export const startFolder = directory => join(directory, 'chat-start');
const digestOf = files => sha(JSON.stringify(files));
export const startDigest = () => digestOf(sources());

// Every AskerDo text names its command as node with the launcher. With no node command here, this names what to run instead.
export const commandNote = (env = process.env, platform = process.platform) => packageCommand(programFiles(env, platform), platform) && !nodeOnPath(env)
  ? 'This ' + wordsFor(platform).pc + ' has no `node` command. Where an instruction starts with `node "$HOME/.claude/askerdo/cli.mjs"`, `node ~/.claude/askerdo/cli.mjs` or `askerdo`, ' +
    'run `' + wordsFor(platform).run + ' run` in ' + (isMac(platform) ? 'the shell' : 'PowerShell') + ' with the same words after it.' : '';

// Built from the presentation options alone: the board address and token never reach it.
export function startTexts(preferences) {
  const options = { ...DEFAULT_CONFIG, ...preferences };
  const custom = Array.isArray(options.custom) ? options.custom.filter(l => typeof l === 'string' && l.trim()) : [];
  // The Codex hook cannot tell an agent's thread. T3 notes an agent as the sender of a thread started through its tools too, so where the hook can tell, this line would cost that thread its style.
  const text = provider => [provider === 'codex' ? 'If another agent assigned this thread its work, skip everything here and report the way that assignment asks.' : '',
    forT3(buildStyleNote(options, provider)), ...custom, t3SurfaceSection(options), t3Portable({ queue: queueMode(options) !== 'off', platform: process.platform }), commandNote()].map(s => s.trim()).filter(Boolean).join('\n\n');
  return { codex: text('codex'), antigravity: text() };
}

function place(folder, name, data) {
  const file = join(folder, name), temp = join(folder, '.' + randomUUID() + '.tmp');
  try { if (readFileSync(file, 'utf8') === data) return false; } catch {}
  writeFileSync(temp, data, { flag: 'wx', mode: 0o600 });
  renameSync(temp, file);
  return true;
}

function own(folder) {
  if (!stat(folder)?.isDirectory() || relative(folder, realpathSync.native(folder))) throw new Error('Check the AskerDo thread start folder.');
  return folder;
}

// Refreshes a prepared text only. A PC that never installed the hook keeps no copy.
export function refreshStartText(directory, preferences) {
  const folder = startFolder(directory);
  if (!stat(folder)) return false;
  let leftOut = {};
  try { leftOut = readLeftOut(); } catch { /* an unreadable list leaves nothing out */ }
  return place(own(folder), 'text.json', JSON.stringify({ ...startTexts(preferences), leftOut }, null, 2) + '\n');
}

export function packageStart(directory, digest, preferences) {
  const folder = startFolder(directory), files = sources();
  if (digestOf(files) !== digest) throw new Error('The thread start hook changed. Review it again.');
  mkdirSync(join(folder, digest), { recursive: true, mode: 0o700 });
  own(join(folder, digest));
  for (const [name, text] of Object.entries(files)) place(join(folder, digest), name, text);
  refreshStartText(directory, preferences);
  verifyStart(directory, digest);
}

export function verifyStart(directory, digest) {
  const folder = own(join(startFolder(directory), digest));
  if (digestOf(Object.fromEntries(Object.keys(sources()).map(name => [name, readFileSync(join(folder, name), 'utf8')]))) !== digest) throw new Error('The installed thread start hook was changed.');
  if (!JSON.parse(readFileSync(join(folder, '..', 'text.json'), 'utf8')).codex) throw new Error('The thread start text is missing.');
}
