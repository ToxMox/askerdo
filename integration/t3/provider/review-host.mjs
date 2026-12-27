// Dedicated foreground process for one explicit selection. The launcher
// supplies the short-lived T3 credential through stdin after confirmation.
// This entry does not open a board, trust a hook or send a chat message.
import { isUtf8 } from 'node:buffer';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { observeDesktop } from '../host.mjs';
import { reviewDigest, reviewedCommand, reviewRoot, verifyReview } from '../release/review.mjs';
import { createGuidedBoardReader, createT3ReviewReader } from '../rpc/reader.mjs';
import { openReviewChannel } from './review-channel.mjs';
export { configured } from './review.mjs';
import { armRequestReview, configured, openClaims } from './review.mjs';

const invalid = () => new Error('Cannot verify the selected request');
const id = value => typeof value === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_:-]{0,1023}$/.test(value);
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

export function reviewArguments(args) {
  const fields = ['--url', '--thread', '--scope', '--run', '--message', '--request', '--minutes'];
  if (!Array.isArray(args) || !args.every(arg => typeof arg === 'string')) throw invalid();
  const check = args.at(-1) === '--check';
  if (args.length !== fields.length * 2 + Number(check) || fields.some((f, index) => f !== args[index * 2]))
    throw invalid();
  const [, url, , link, , expected, , runId, , userMessageId, , textDigest, , limit] = args;
  const host = /^http:\/\/(?:127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})$/.exec(url);
  const selected = /^t3-thread:\/\/v2\/([a-zA-Z0-9_:-]{1,1024})\/([a-zA-Z0-9_:-]{1,1024})$/.exec(link);
  if (!host || Number(host[1]) > 65535 || !selected || !id(selected[1]) || !id(selected[2]) ||
      !digest(expected) ||
      !id(userMessageId) || !digest(textDigest) || !['15','60','240','480'].includes(limit)) throw invalid();
  const prefix = 'run:thread:' + encodeURIComponent(selected[2]) + ':ordinal:';
  if (runId.startsWith('run:thread:') ? runId.length > 1024 || !runId.startsWith(prefix) ||
      !/^[1-9][0-9]*$/.test(runId.slice(prefix.length)) : !id(runId)) throw invalid();
  return Object.freeze({ url, environmentId: selected[1], threadId: selected[2], expected,
    runId, userMessageId, textDigest, minutes: Number(limit), check });
}

export function readReviewSession(raw, minutes, now = Date.now()) {
  if (typeof raw !== 'string' || raw.length > 16384 || ![15,60,240,480].includes(minutes)) throw invalid();
  let data;
  try { data = JSON.parse(raw); } catch { throw invalid(); }
  const { method, scopes, token, expiresAt } = data ?? {};
  const until = typeof expiresAt === 'string' ? Date.parse(expiresAt) : NaN;
  if (method !== 'bearer-access-token' || !Array.isArray(scopes) || scopes.length !== 1 ||
      scopes[0] !== 'orchestration:read' || typeof token !== 'string' || !/^[!-~]{1,8192}$/.test(token) ||
      !Number.isSafeInteger(now) || !Number.isSafeInteger(until) || new Date(until).toISOString() !== expiresAt ||
      until <= now || until - now > minutes * 60_000) throw invalid();
  return { token, until };
}

export async function openSelectedReview({ selection, session, install, hook, signal, inspect, userFolder }) {
  if (selection.check || !(signal instanceof AbortSignal) || signal.aborted || typeof inspect !== 'function') throw invalid();
  const { url, environmentId, threadId, runId, userMessageId, textDigest, expected, minutes } = selection;
  const { token, until } = readReviewSession(session, minutes);
  const settings = { url, environmentId, token, timeoutMs: 2000 };
  // The reader supplies the chat's own folder. observeDesktop still refuses
  // the detached or stopped sessions that only a guided board may retain.
  const root = await observeDesktop(createGuidedBoardReader({ ...settings, threadId }), { environmentId, threadId });
  if (signal.aborted || Date.now() >= until || root.provider !== 'codex' || !digest(expected) || !digest(textDigest) ||
      !configured(root.cwd, hook, userFolder)) throw invalid();
  const read = createT3ReviewReader({ ...settings, threadId, runId, userMessageId, textDigest });
  const db = openClaims(install.database);
  let grant;
  try {
    grant = await armRequestReview({ db, read, scope: { ...root, runId, userMessageId }, signal, until,
      selection: { expected, textDigest },
      inspect: () => configured(root.cwd, hook, userFolder) ? inspect() : undefined });
    if (signal.aborted) throw invalid();
    const channel = openReviewChannel({ folder: install.folder, key: install.key, grant });
    const done = channel.done.finally(() => db.close());
    return Object.freeze({ close: channel.close, done });
  } catch (error) {
    grant?.cancel();
    db.close();
    throw error;
  }
}

// One NUL terminates the credential. After that, only an open, silent
// pipe authorizes the review. Never hand off between two stdin readers.
export async function foregroundReview(input, open, ready) {
  const controller = new AbortController();
  const { signal } = controller;
  const frame = Promise.withResolvers();
  const bytes = Buffer.alloc(16384);
  let length = 0, complete = false;
  function stop() {
    if (signal.aborted) return;
    controller.abort();
    if (!complete) frame.reject(invalid());
  }
  function receive(chunk) {
    if (signal.aborted) return;
    if (complete || !Buffer.isBuffer(chunk)) return stop();
    const end = chunk.indexOf(0);
    const size = end < 0 ? chunk.length : end;
    if (size > bytes.length - length || (end >= 0 && end !== chunk.length - 1)) return stop();
    chunk.copy(bytes, length, 0, size);
    length += size;
    if (end < 0) return;
    if (!length || !isUtf8(bytes.subarray(0, length))) return stop();
    complete = true;
    frame.resolve();
  }
  const events = ['SIGINT', 'SIGTERM', 'SIGHUP', 'exit'];
  if (process.platform === 'win32') events.push('SIGBREAK');
  for (const event of events) process.once(event, stop);
  try {
    // Keep the error handler through close, even for a pending destroy(error).
    input.on('error', stop).once('end', stop).once('close', () => {
      input.off('error', stop);
      stop();
    });
    if (!input.readable) stop();
    else input.on('data', receive);
    await frame.promise;
    // Let already queued EOF or trailing bytes veto the selection.
    await setImmediate();
    if (signal.aborted || !input.readable) throw invalid();
    const opening = open(bytes.toString('utf8', 0, length), signal);
    bytes.fill(0);
    const handle = await opening;
    if (signal.aborted || !input.readable) handle.close();
    else ready();
    return await handle.done;
  } finally {
    controller.abort();
    bytes.fill(0);
    for (const event of events) process.removeListener(event, stop);
    input.off('data', receive).off('end', stop);
    input.destroy();
    input.unref?.();
  }
}

async function main() {
  const selection = reviewArguments(process.argv.slice(2));
  const install = verifyReview(reviewRoot(), reviewDigest());
  const hook = reviewedCommand(install);
  if (selection.check) return 'ready';
  return foregroundReview(process.stdin, (session, signal) => {
    // This grant is the operator's single active instruction in this
    // foreground console. It cannot speak for work on a separate board.
    // The T3 reader can independently veto queued input or another task.
    return openSelectedReview({ selection, session, install, hook, signal, userFolder:join(homedir(),'.codex'),
      inspect: () => signal.aborted ? { authorized: false } : {
        authorized: true, fresh: true, intent: 'continue', interrupted: false, handoff: false, waitingForUser: false,
      } });
  }, () => process.stdout.write('armed\n'));
}

if (import.meta.main) {
  // Losing the controller can also break the status pipes. Avoid an
  // unhandled EPIPE, including when reporting the final cancellation.
  const disconnected = () => { process.exitCode = 1; process.stdin.destroy(); };
  process.stdout.on('error', disconnected);
  process.stderr.on('error', disconnected);
  try { process.stdout.write(await main() + '\n'); }
  catch {
    process.stderr.write('Cannot verify this finish review. The thread is unchanged.\n');
    process.exitCode = 1;
  }
}
