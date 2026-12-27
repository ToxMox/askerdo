import { boardCall, boardToken, boardUrl } from '../../lib/board-call.mjs';
import { openCompanion } from './companion.mjs';
import { trustedBoardUrl } from './companion-replies.mjs';
import { wordsFor } from './system-words.mjs';

const sys = wordsFor(process.platform);

export function boardAdvice(event) {
  if (event === 'board-access') return 'The board refused access. If the device token was revoked, rejoin under the name this ' + sys.pc + ' had, listed under This PC on the board Settings page. Another name adds a second device. ' +
    'On a joined ' + sys.other + ', run node "$HOME/.claude/askerdo/cli.mjs" join-code --device <board name>. Here, in an AskerDo checkout, run node bin/askerdo.mjs join <board address> <code> --device <board name>, then reconnect the thread.';
  if (event === 'board-version') return 'The board and client use different protocols. Check both versions before pairing again.';
  if (event === 'update-pc') return 'The board uses a newer protocol. Update AskerDo on this ' + sys.pc + ' before pairing again.';
  if (event === 'update-board') return 'AskerDo uses a newer protocol. Update the board server before pairing again.';
  // The release number does not tell these boards apart, so say that too.
  if (event === 'board-older') return 'The board is reachable, but its AskerDo server is too old to pair with T3. ' +
    'Update the board server from the same AskerDo copy as the AskerDo connector, then reconnect. Both can show the same version number.';
}

// T3 issues this JSON directly into the launcher's private pipe. Keep only
// the credential and its exact deadline. The RPC reader separately verifies
// the authenticated session and environment before accepting provider data.
export function readTestSession(raw) {
  const { method, scopes, token, expiresAt } = JSON.parse(raw);
  const deadline = typeof expiresAt === 'string' ? Date.parse(expiresAt) : NaN;
  const remaining = deadline - Date.now();
  if (method !== 'bearer-access-token' || !Array.isArray(scopes) || scopes.length !== 1 ||
      scopes[0] !== 'orchestration:read' || typeof token !== 'string' || !/^[!-~]{1,8192}$/.test(token) ||
      !Number.isFinite(deadline) || new Date(deadline).toISOString() !== expiresAt ||
      remaining <= 0 || remaining > 15 * 60000) throw new Error('Invalid test session');
  return { token, deadline };
}

export function existingBoard() {
  const token = boardToken();
  if (!token) throw new Error('Board authentication required');
  const url = trustedBoardUrl(boardUrl(), token);
  const env = { ASKERDO_BOARD_URL: url.href, ASKERDO_BOARD_TOKEN: token };
  return { boardOrigin: url.origin + url.pathname,
    call: (verb, input, actor) => boardCall(verb, input, { ...actor, direct: true, env }) };
}

const withdrawn = () => new Error('Pairing withdrawn');

// A withdrawn pairing must not wait on a T3 read.
function cancellable(read, signal) {
  return (name, input, _cancellation, onPopupTitle) => new Promise((resolve, reject) => {
    if (signal.aborted) return reject(withdrawn());
    const abort = () => reject(withdrawn());
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve().then(() => read(name, input, signal, onPopupTitle)).then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

// Pair, report Ready, then hold until stopped or retired.
export async function hold({ target, selection, read, directory,
  signal, open = openCompanion, log = console.log, onPaired }) {
  signal?.throwIfAborted();
  const stop = Promise.withResolvers();
  const finish = () => stop.resolve('manual');
  signal?.addEventListener('abort', finish, { once: true });
  const seen = new Set();
  // An outage line promises another check, so an end after it must say so.
  let outage = false;
  const onActivity = event => {
    if (event === 'worker-unconfirmed' && !seen.has(event)) {
      seen.add(event);
      log('Could not confirm a delegate run. Check the task on the board.');
    }
    if (event === 'answer-recorded') log('Saved your typed answer without sending another message.');
    if (event === 'answer-unmatched') log('No matching unchanged choice. Check Questions before answering.');
    if (event === 'answer-unconfirmed' || event === 'question-unconfirmed')
      log('Could not confirm the board change. Check Questions before retrying.');
    if (event === 'questions-unavailable' && !seen.has(event)) {
      seen.add(event);
      log('Typed answers cannot be saved just now. Answer in the AskerDo panel.');
    }
    if (event === 'agents-unread') log('T3 did not say how an earlier agent of this thread ended, so it can still show as at work. AskerDo asks again.');
    if (event === 'agents-too-large')
      log('This thread sent more agents than AskerDo reads at once, so one that ended while AskerDo was away can still show as at work. End its run on the board.');
    if (event === 't3-offline') log('T3 is unreachable. AskerDo keeps checking the same thread.');
    if (event === 't3-restored') log('T3 reconnected. The same thread and track are still paired.');
    if (event === 'board-offline') log('Board unreachable. AskerDo keeps checking the same pairing.');
    if (event === 'board-restored') log('Board reconnected. The same thread and track are still paired.');
    if (event === 't3-offline' || event === 'board-offline') outage = true;
    if (event === 't3-restored' || event === 'board-restored') outage = false;
    const advice = boardAdvice(event);
    if (advice) { outage = false; log(advice); }
  };
  let host, reason, error, retired = false;
  try {
    host = await open({ ...target, selection, read: signal ? cancellable(read, signal) : read,
      directory, onActivity, onRetire(cause, failure) {
        // A withdrawal already decided the outcome; its cleanup is not a failure.
        if (signal?.aborted) return;
        if (cause === 'lease')
          log('This thread no longer holds the track on the board, so the pairing ended. Check the current holder before reconnecting.');
        else if (failure?.tell) log(failure.tell);
        else if (outage) log('Pairing ended. AskerDo stopped checking this thread and track.');
        retired = true;
        error = failure;
        stop.resolve('retired');
      } });
    if (signal?.aborted) throw withdrawn();
    log('Ready. Paired with the selected AskerDo lease.');
    onPaired?.();
    reason = await stop.promise;
  } finally {
    signal?.removeEventListener('abort', finish);
    await host?.close();
  }
  return { reason, retired, ...(error && { error }) };
}
