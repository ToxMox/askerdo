/* The Mac's form of board-task.mjs: a launchd agent of the user's own starts the local
 * server at login and on demand, outside Claude and T3. launchctl and the account's home
 * come in as arguments, so a test asks for a Mac with none in sight. */
import { chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { xmlEscape, xmlUnescape } from './board-task.mjs';
import { pluginRoot } from './node-helpers.mjs';
import { writeAtomic } from './store-io.mjs';

export const AGENT_LABEL = 'com.toxmox.askerdo.board';

export const agentFile = (home) => join(home, 'Library', 'LaunchAgents', AGENT_LABEL + '.plist');

const STEP_MS = 100;
const UNLOAD_MS = 5000;

const isFile = (p) => { try { return statSync(p).isFile(); } catch { return false; } };
const isNode = (p) => /(^|[\\/])node(\.exe)?$/.test(p) && isFile(p);
const BREW = ['/opt/homebrew/bin', '/usr/local/bin'];

/* The Node the agent runs: this process's own, or the first on the PATH when another
 * runtime runs this. Links are resolved, since a version manager's per-shell folder is
 * gone by the next login; Homebrew's own link is kept, since an upgrade deletes the
 * numbered folder behind it. */
export function agentNode({ exe = process.execPath, path = process.env.PATH, real = realpathSync.native } = {}) {
  const dirs = [...String(path || '').split(':').filter((d) => d.startsWith('/')), ...BREW];
  for (const at of [exe, ...dirs.map((d) => d + '/node')]) {
    try {
      const own = real(at);
      if (!isNode(own)) continue;
      const brew = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/bin\/node$/.exec(own);
      const link = brew && brew[1] + '/opt/' + brew[2] + '/bin/node';
      try { if (link && real(link) === own) return link; } catch {}
      return own;
    } catch {}
  }
  return null;
}

export const agentArgs = (root, node, plugin = pluginRoot) => [node, join(plugin, 'hooks', 'board-server.mjs'), '--root', root];

/* launchd gives a job a short PATH, so git and an editor's command from Homebrew would not be found */
const agentPath = (node, home) => [...new Set([dirname(node), join(home, '.local', 'bin'), ...BREW, '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':');

/* Interactive: launchd slows a job that names no type, and this one draws alerts and
 * answers clicks. KeepAlive false: a stop stays a stop. ThrottleInterval: launchd waits
 * 10 s between two starts by itself, longer than a restart waits for its answer. */
export function agentPlist({ args, home }) {
  for (const s of [...args, home]) {
    if (typeof s !== 'string' || !s || /[\x00-\x1f\x7f]/.test(s)) throw new Error('a path the login item cannot hold: ' + JSON.stringify(s));
  }
  const text = (s) => '<string>' + xmlEscape(s) + '</string>';
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    '  ' + text(AGENT_LABEL),
    '  <key>ProgramArguments</key>',
    '  <array>',
    ...args.map((a) => '    ' + text(a)),
    '  </array>',
    '  <key>RunAtLoad</key>',
    '  <true/>',
    '  <key>KeepAlive</key>',
    '  <false/>',
    '  <key>ProcessType</key>',
    '  <string>Interactive</string>',
    '  <key>ThrottleInterval</key>',
    '  <integer>1</integer>',
    '  <key>WorkingDirectory</key>',
    '  <string>/</string>',
    '  <key>EnvironmentVariables</key>',
    '  <dict>',
    '    <key>PATH</key>',
    '    ' + text(agentPath(args[0], home)),
    '  </dict>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

const read = (file) => { try { return readFileSync(file, 'utf8'); } catch { return null; } };

/* The arguments a written agent holds, or null when there is none to read. */
export function parseAgent(text) {
  const list = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(String(text || ''));
  if (!list) return null;
  const args = [...list[1].matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => xmlUnescape(m[1]));
  return args.length > 1 ? args : null;
}

/* Writes the agent when it is missing or names another Node, copy or store: whole or not
 * at all, and never touching the server that runs. { ok, args, changed } or { ok, detail }. */
export function writeAgent(root, { home, node = agentNode() }) {
  const file = agentFile(home);
  const bad = (why) => ({ ok: false, detail: 'the login item ' + file + ' could not be written: ' + why });
  if (!node) return bad('no Node was found to run the server with');
  try {
    const args = agentArgs(root, node);
    const text = agentPlist({ args, home });
    if (read(file) === text) return { ok: true, args, changed: false };
    mkdirSync(dirname(file), { recursive: true });
    writeAtomic(file, text, 0o644);
    /* launchctl refuses a file others can write, and writeAtomic only tries the mode */
    chmodSync(file, 0o644);
    return { ok: true, args, changed: true };
  } catch (e) { return bad((e && e.message) || String(e)); }
}

const domainOf = (uid) => 'gui/' + uid;
const targetOf = (uid) => domainOf(uid) + '/' + AGENT_LABEL;
const loaded = (launchctl, uid) => launchctl(['print', targetOf(uid)]);
const why = (verb, r) => 'launchctl ' + verb + ' exited ' + r.code
  + ((line) => (line ? ' (' + line + ')' : ''))(String(r.stderr || r.stdout || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean));

/* The unload is not said to wait, so it is looked for. */
async function unload(launchctl, uid, ms = UNLOAD_MS) {
  const r = launchctl(['bootout', targetOf(uid)]);
  for (const end = Date.now() + ms; ;) {
    if (loaded(launchctl, uid).code !== 0) return { ok: true };
    if (Date.now() >= end) return { ok: false, detail: why('bootout', r) };
    await new Promise((done) => setTimeout(done, STEP_MS));
  }
}

/* Starts the server through launchd. What is loaded is kept when it is this agent, else
 * loaded again, which starts it. `args` left out runs the agent as it was written.
 * Apple calls print's text no API, so text that names other arguments only costs a reload. */
export async function startAgent({ launchctl, uid, home, args = null, changed = false }) {
  const failed = (detail) => ({ ok: false, detail: 'the login item ' + AGENT_LABEL + ' could not be started: ' + detail });
  const file = agentFile(home);
  if (!isFile(file)) return failed(file + ' is missing');
  const kick = () => launchctl(['kickstart', targetOf(uid)]);
  const screen = launchctl(['print', domainOf(uid)]);
  if (screen.code !== 0) return failed('this account is not logged in at the Mac\'s screen, or launchd did not answer: ' + why('print', screen));
  const now = loaded(launchctl, uid);
  if (now.code === 0) {
    if (!changed && (!args || args.every((a) => String(now.stdout).includes(a))) && kick().code === 0) return { ok: true };
    const gone = await unload(launchctl, uid);
    if (!gone.ok) return failed(gone.detail);
  }
  const r = launchctl(['bootstrap', domainOf(uid), file]);
  if (r.code === 0) return { ok: true };
  /* another session start may have loaded it in between */
  if (loaded(launchctl, uid).code === 0 && kick().code === 0) return { ok: true };
  return failed(why('bootstrap', r));
}

/* Unloads and deletes the agent when the copy it runs is one of `mine`; true when it did. */
export async function dropAgent(mine, { launchctl, uid, home }) {
  const file = agentFile(home);
  const args = parseAgent(read(file));
  if (!args || !mine(dirname(dirname(args[1])))) return false;
  if (loaded(launchctl, uid).code === 0) {
    const gone = await unload(launchctl, uid);
    if (!gone.ok) throw new Error('the login item ' + AGENT_LABEL + ' was not removed: ' + gone.detail);
  }
  rmSync(file, { force: true });
  return true;
}

/* Why the server would not start at the next login, or ''. */
export function agentFault(home) {
  const file = agentFile(home);
  const args = parseAgent(read(file));
  if (!args) return 'there is no login item at ' + file;
  const gone = args.slice(0, 2).find((p) => !isFile(p));
  return gone ? 'its login item runs ' + gone + ', which is gone' : '';
}
