// One thread's reader, started by the AskerDo connector, which holds the real T3 grant and only delegates its socket.
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative } from 'node:path';
import { BoardCallError, boardToken, boardUrl, localT3 } from '../../lib/board-call.mjs';
import { loadConfig, settingsFault } from '../../lib/node-helpers.mjs';
import { wordsFor } from './system-words.mjs';
import { connectThread } from './board-session.mjs';
import { boardFailure } from './companion.mjs';
import { boardAdvice, existingBoard } from './serve.mjs';
import { createGuidedBoardReader, createOwnerReader, createT3ReviewReader, createT3ReminderReader } from './rpc/reader.mjs';
import { watchGeminiResets } from './gemini-resets.mjs';
import { pairedGuard } from './paired-guard.mjs';
import { pairedWorkers } from './paired-workers.mjs';

const sys = wordsFor(process.platform);

const check = ok => { if (!ok) throw new Error('Invalid board connection'); };

const rejoin = 'follow Set up AskerDo on this ' + sys.pc + ' under Help in the AskerDo panel to join again, then reconnect.';

// Reread the settings only to explain a refusal. Never repeat the address,
// the token, the user folder or a parser message.
function savedBoardProblem() {
  if (boardUrl() && boardToken()) return 'The saved board address is not usable. Check the address, then ' + rejoin;
  const { file, fault } = settingsFault();
  const local = relative(homedir(), file);
  const name = local.startsWith('..') || isAbsolute(local) ? 'config.json' : local.replaceAll('\\', '/');
  const damaged = 'The AskerDo settings on this ' + sys.pc + ' are damaged. Repair ' + name +
    ' in your user folder, or move it aside and ' + rejoin;
  if (fault === 'damaged') return damaged;
  if (fault === 'unreadable') return 'Could not read ' + name + ' in your user folder. Check its permissions, then reconnect.';
  if (boardUrl()) return 'This ' + sys.pc + ' has a board address but no device token. To restore access, ' + rejoin;
  return 'This ' + sys.pc + ' has not joined a board. Follow Set up AskerDo on this ' + sys.pc + ' under Help in the AskerDo panel, then reconnect.';
}

export function configuredBoard() {
  try { return existingBoard(); }
  catch { throw Object.assign(new Error('Board not configured'), { advice: savedBoardProblem() }); }
}

// Refused access and protocol differences are reported already. Once a grant was requested, never suggest a retry.
export function stopAdvice(error, issued) {
  if (error.advice) return error.advice;
  if (error.tell) return error.tell;
  const cause = boardFailure(error);
  if (boardAdvice(cause)) return;
  if (!issued && cause === 'board-offline')
    return 'The saved board did not answer. This ' + sys.pc + ' keeps its board settings. Check that the board is running and reachable, then reconnect.';
  if (!issued && error.status >= 500) return 'The board reported a server error. Check the board server, then reconnect.';
  return 'Connection stopped. If no reason was shown, check T3 access, the saved thread and the active board track.';
}

// What a supervisor may do next: retry an outage or a failure, retry calmly what needs an update,
// a repair or a new sign-in first, and never retry a refusal, which makes it forget the chat.
export function connectionEnd(error) {
  if (error?.end) return error.end;
  if (error?.advice) return 'blocked';
  if (error?.code === 'T3_OFFLINE') return 'offline';
  if (!(error instanceof BoardCallError)) return 'failed';
  if (error.status === 0) return 'offline';
  // A sign-in, a board of another version or a request it does not know: each can change, but not by itself.
  return error.status >= 400 && error.status < 500 && ![408, 409, 429].includes(error.status) ? 'blocked' : 'failed';
}

export function nativeReader(label, exchange) {
  let origin;
  // Resolve the socket after issuance, including a renewal mid-read.
  const route = create => input => {
    check(origin);
    return create({ ...input, url: origin });
  };
  return {
    label, endpoint: () => origin, reader: route(createGuidedBoardReader), ownerReader: route(createOwnerReader),
    reviewReader: route(createT3ReviewReader),
    childReader: route(createT3ReminderReader),
    async cli(action, ...args) {
      if (action === 'list') return JSON.stringify(await exchange('list'));
      if (action === 'revoke') {
        check(args.length === 1 && /^[a-zA-Z0-9_:-]{1,1024}$/.test(args[0]));
        return exchange('revoke ' + args[0]);
      }
      check(action === 'issue' && args.includes(label));
      const { port, grant } = await exchange('issue');
      check(Number.isInteger(port) && port > 0 && port < 65536);
      origin = 'http://127.0.0.1:' + port;
      return JSON.stringify(grant);
    },
  };
}

const READING = { createBriefs: pairedWorkers, createGuard: pairedGuard,
  watchResets: (readOwner, seen, live) => watchGeminiResets(readOwner, { seen, live, profile: join(homedir(), '.t3', 'userdata') }) };

// Where Git is, and the folders plain `git` is then looked for in. The connector passes no PATH of the user's.
export function gitPath({ platform = process.platform, env = process.env, node = process.execPath, exists = existsSync } = {}) {
  if (platform === 'darwin') {
    // Never /usr/bin/git: without Apple's tools it opens a window that offers to install them.
    const dir = ['/opt/homebrew/bin', '/usr/local/bin', '/Library/Developer/CommandLineTools/usr/bin', '/Applications/Xcode.app/Contents/Developer/usr/bin']
      .find(dir => exists(dir + '/git'));
    return dir ? dir + ':' + env.PATH : dirname(node);
  }
  // The package's own Node is not beside Git.
  const git = [join(dirname(dirname(node)), 'Git'), join(env.SystemRoot ?? 'C:/Windows', '../Program Files/Git'),
    join(env.LOCALAPPDATA ?? homedir(), 'Programs/Git')].map(dir => join(dir, 'cmd/git.exe')).find(file => exists(file));
  return git ? [dirname(git), env.PATH].filter(Boolean).join(delimiter) : env.PATH;
}

async function main([link, boardScope, track, mode, breadth, label, ...rest]) {
  const match = /^t3-thread:\/\/v2\/([a-zA-Z0-9_:-]{1,1024})\/([a-zA-Z0-9_:-]{1,1024})$/.exec(link);
  // The controller names a scope, a track and a breadth for modes this reader does not have.
  check(['win32', 'darwin'].includes(process.platform) && !process.stdin.isTTY && !process.stdout.isTTY &&
    rest.length === 1 && rest[0] === '--background' && match && boardScope === 'host' &&
    mode === 'project' && track === 'none' && ['track','workstream'].includes(breadth) &&
    /^AskerDo board [a-f0-9]{32}$/.test(label));
  const control = new AbortController();
  const lines = createInterface({ input: process.stdin, terminal: false });
  const responses = lines[Symbol.asyncIterator]();
  const stop = () => control.abort();
  lines.once('close', stop).once('error', stop);
  const send = text => process.stdout.write(text + '\n');
  let issued = false, told;
  const tell = text => { if (text !== told) send('status ' + (told = text)); };
  const reader = nativeReader(label, async request => {
    control.signal.throwIfAborted();
    issued ||= request === 'issue';
    send(request);
    const reply = await responses.next();
    check(!reply.done);
    return JSON.parse(reply.value);
  });
  try {
    // The check of a project's instruction files runs plain git. It gets a trusted one.
    const path = gitPath();
    if (path) process.env.PATH = path;
    await connectThread({ ...reader, ...READING, preferences: loadConfig(),
      board: { ...configuredBoard(), localServer: localT3 }, directory: join(homedir(), '.askerdo/t3'), signal: control.signal,
      selection: { environmentId: match[1], threadId: match[2] }, log: tell,
      onPaired: pairing => { told = undefined; send('paired ' + JSON.stringify(pairing)); } });
  } catch (error) {
    if (!control.signal.aborted) {
      const advice = stopAdvice(error, issued);
      if (advice) tell(advice);
      send('ended ' + connectionEnd(error));
    }
    throw error;
  } finally {
    lines.close();
    process.stdin.destroy();
  }
}

if (import.meta.main) main(process.argv.slice(2)).catch(() => { process.exitCode = 1; });
