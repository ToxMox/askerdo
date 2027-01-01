// A thread's reader owns one short read grant, renewed while it runs and never taken again once the user withdraws it.
// No saved T3 credential.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { boardAdvice, readTestSession, hold } from './serve.mjs';
import { observeGuidedBoard } from './host.mjs';
import { openCompanion } from './companion.mjs';
import { sessionFor } from './identity.mjs';
import { threadBox } from '../../lib/local-inbox.mjs';
import { moveOver, oldOwnerOf } from '../../lib/t3-owner-move.mjs';
import { agentContext, toolCalled } from './agent-context.mjs';
import { threadTeller } from './thread-waits.mjs';
import { sharedName } from '../../lib/project-id.mjs';
import { companionBoard } from './companion-replies.mjs';
import { openProject } from './project-connection.mjs';
import { createGuidedBoardReader, createOwnerReader, createT3ReviewReader, createT3ReminderReader, linkedAgents } from './rpc/reader.mjs';
import { linkedSends } from './linked-sends.mjs';
import { dataDir, storeRoot } from '../../lib/node-helpers.mjs';
import { postsOf, stateName, threadsDir, toldElsewhere } from '../../lib/t3-posts.mjs';
import { ownerOf } from '../../lib/t3-owner.mjs';
import { firstWarning } from '../../lib/t3-machines.mjs';

const scope = 'orchestration:read';
const check = ok => { if (!ok) throw new Error('Board connection unavailable'); };
// Pairing again cannot help, so a supervisor must not retry it. `tell` was shown as the reason.
const final = (message, tell) => Object.assign(new Error(message), { end: 'refused' }, tell && { tell });
const singleRead = row => row.method === 'bearer-access-token' && Array.isArray(row.scopes) &&
  row.scopes.length === 1 && row.scopes[0] === scope;

// The desktop CLI is the only issuer. The unique label also lets us clean
// up a grant if the CLI exited after issuing but before returning its JSON.
export async function withBoardReader({ cli, endpoint, selection, signal, directory, reader = createGuidedBoardReader,
  ownerReader = createOwnerReader, reviewReader = createT3ReviewReader, childReader = createT3ReminderReader,
  label = 'AskerDo board ' + randomUUID() }, use) {
  const list = async () => {
    const rows = JSON.parse(await cli('list', '--json'));
    check(Array.isArray(rows));
    return rows.filter(row => row.client?.label === label && row.method === 'bearer-access-token' &&
      typeof row.sessionId === 'string' && /^[a-zA-Z0-9_:-]{1,1024}$/.test(row.sessionId));
  };
  let current, withdrawn, stopped = false, issued = false;
  const active = () => {
    if (withdrawn) throw withdrawn;
    check(!stopped && !signal.aborted);
  };
  // T3 answers a revoked grant and an expired one alike. One gone from its list before its own
  // deadline was revoked by the user, so pairing again by itself would undo that.
  async function unlessRevoked(error) {
    if (!current || signal.aborted || error?.code === 'T3_OFFLINE' || Date.now() >= current.deadline) return error;
    const rows = await list().catch(() => undefined);
    if (!rows || rows.some(row => row.sessionId === current.id) || Date.now() >= current.deadline) return error;
    return withdrawn = Object.assign(final('T3 read access revoked',
      'AskerDo access to this thread was revoked in T3, so the connection ended. Ask this thread to connect again when you want it back.'), { withdrawn: true });
  }
  async function rotate() {
    active();
    // It ran out while the PC slept.
    if (current && Date.now() >= current.deadline) current = undefined;
    const before = [];
    // One whose issue never answered, or that ran out, is left over.
    for (const row of await list()) row.sessionId === current?.id ? before.push(row) : await cli('revoke', row.sessionId);
    check(!current || (before.length === 1 && singleRead(before[0])));
    active();
    issued = true;
    const raw = await cli('issue', '--ttl', '15m', '--scope', scope, '--label', label, '--json');
    const next = readTestSession(raw);
    const id = JSON.parse(raw).sessionId;
    const after = await list();
    // A revocation racing issuance cancels both grants. Never keep the new
    // one if the old session disappeared while its replacement was starting.
    active();
    check(after.length === before.length + 1 && after.every(singleRead) &&
      after.some(row => row.sessionId === id && Date.parse(row.expiresAt) === next.deadline));
    if (current) {
      check(id !== current.id && after.some(row => row.sessionId === current.id));
      await cli('revoke', current.id);
      const left = await list();
      check(left.length === 1 && left[0].sessionId === id);
    }
    active();
    current = { ...next, id };
  }
  // Do not revoke a grant under a simultaneous panel check. Board writes
  // and T3 dispatches are never part of this queue.
  // The latest owner read's assignments. A guard reads only these children.
  let pending = Promise.resolve(), assigned = [];
  const far = linkedAgents(linkedSends(directory && join(directory, 'linked', stateName(selection.threadId))));
  function enqueue(method, input, cancellation, events, onText) {
    const result = pending.then(async () => {
      active();
      check(events || (method === 'orchestration.getThreadProjection' && input?.threadId === selection.threadId &&
        Object.keys(input).length === 2 && input.fields?.length === 2 &&
        input.fields[0] === 'providerThreads' && input.fields[1] === 'providerSessions'));
      const url = await endpoint();
      active();
      const project = () => {
        const access = { ...selection, url, token: current.token };
        if (events?.review) {
          const { runId, userMessageId, textDigest, mobile } = events.review;
          const stop = AbortSignal.any([signal, cancellation]);
          stop.throwIfAborted();
          return reviewReader({ ...access, runId, userMessageId, textDigest, pairedMobile:mobile, timeoutMs:2000 })(method,input,stop);
        }
        const explained = read => read.catch(async error => {
          throw cancellation?.aborted ? error : await unlessRevoked(error);
        });
        if (!events) return explained(reader(access)(method, input, cancellation ?? signal, onText));
        if (events?.worker) {
          const stop = AbortSignal.any([signal, cancellation]);
          stop.throwIfAborted();
          check(assigned.some(row => row.threadId === events.worker &&
            (row.driver === 'codex' || row.driver === 'antigravity') && isDeepStrictEqual(row, events.assignment)));
          return childReader({ ...access, threadId:events.worker, timeoutMs:2000 })(stop);
        }
        const owner = ownerReader({ ...access, far });
        if (events?.child) return owner(signal).then(parent => {
          assigned = parent.assignments ?? [];
          // Only re-read a child that is still the parent's exact, live
          // assignment. No thread identifier ever comes from a hook.
          const row = parent.assignments?.find(row => !row.prepared && row.threadId === events.child);
          if (row && isDeepStrictEqual(row, events.assignment))
            return childReader({ ...access, threadId:row.threadId, timeoutMs:2000 })(signal);
        });
        if (events === 'reset' && owner.reset) return owner.reset(signal);
        if (events.agents) return explained(owner.agents?.(events.agents.ids, signal) ?? Promise.resolve([]));
        return explained(owner(signal, onText)).then(parent => { assigned = parent.assignments ?? []; return parent; });
      };
      if (!current || current.deadline - Date.now() <= 2 * 60000) {
        // Verify that the old grant still works on this endpoint before renewing.
        if (current && Date.now() < current.deadline) await project();
        try { await rotate(); } catch (error) {
          const why = await unlessRevoked(error);
          throw why.withdrawn || why.code === 'T3_OFFLINE' ? why : new Error('T3 read access ended', { cause: error });
        }
      }
      active();
      const value = await project();
      active();
      return value;
    });
    pending = result.catch(() => {});
    return result;
  }
  try {
    const owner = (_, onText) => enqueue(null, null, signal, true, onText);
    owner.reset = () => enqueue(null, null, signal, 'reset');
    owner.agents = ids => enqueue(null, null, signal, { agents: { ids } });
    owner.review = review => (method, input, cancellation) => enqueue(method, input, cancellation, { review });
    owner.child = (child, assignment) => enqueue(null,null,signal,{child,assignment});
    owner.guard = { worker: (id, assignment, cancellation) => enqueue(null, null, cancellation, { worker:id, assignment }) };
    return await use((method, input, cancellation, onText) =>
      enqueue(method, input, cancellation, false, onText), owner);
  } finally {
    stopped = true;
    await pending;
    far.close();
    if (issued) {
      // The native controller ends without the worker's reason when asked to revoke a grant T3 no longer lists.
      const rows = await list().catch(() => undefined);
      const ids = new Set(rows ? rows.map(row => row.sessionId) : current ? [current.id] : []);
      for (const id of ids) await cli('revoke', id).catch(() => {});
      try { check(!(await list()).length); }
      catch { throw new Error('T3 could not confirm disconnection', { cause: 'cleanup' }); }
    }
  }
}

// Only a track this thread already holds, under its own name or one it had before. Nothing else moves.
async function claim({ board, view, selection, signal, read, log, owner }) {
  const scope = { ...owner, board: companionBoard(board.boardOrigin) };
  const session = sessionFor(scope), names = [owner.nativeId, oldOwnerOf(scope), owner.threadId];
  if (view.holder.session === session) return view.leaseSeq;
  if (names.includes(view.holder.session)) {
    // A provider switched meanwhile is no refusal: the next try reads the new one.
    check(isDeepStrictEqual(owner, await observeGuidedBoard(read, selection)));
    signal.throwIfAborted();
    let cut;
    await moveOver((verb, input, as) => board.call(verb, input, { session:as }), session, names).catch(error => { cut = error; });
    // The board alone says who holds it: the track moves last, so a lost reply is no failure.
    const after = await board.call('trackView', { track: view.key, leaseSequence: true });
    if (after.key === view.key && after.holder?.session === session && Number.isSafeInteger(after.leaseSeq)) return after.leaseSeq;
    if (cut) throw cut;
  }
  const tell = 'Another session holds ' + view.id + '. Nothing was changed.';
  log(tell);
  throw final('Different holder', tell);
}

// What a supervisor remembers of a paired chat. Never a credential.
const pairingOf = (owner, board, selection) => ({
  session: sessionFor({ ...owner, board: companionBoard(board.boardOrigin) }),
  native: owner.provider === 'claudeAgent' ? owner.nativeId : null,
  environmentId: selection.environmentId, threadId: selection.threadId,
});

const FOLLOW = { first: 250, most: 60000, offline: 5000, calm: 2 * 60000, look: 2000 };

// One T3 thread's reader (docs/t3/one-owner.md): the track the thread holds, or its project's page without one. It
// follows a new session, provider, folder or track under the same grant. It ends when `signal` stops it or the user
// withdraws T3 access, and at nothing else.
export function connectThread(options) {
  options.signal.throwIfAborted();
  return withBoardReader(options, (read, readOwner) => followThread({ ...options, read, readOwner }));
}

export async function followThread({ board, selection, signal, read, readOwner, directory, preferences,
  log = console.log, onPaired,
  createBriefs, createGuard, watchResets, times, opened = () => {} }) {
  // A delegate owns nothing, so it has nothing to follow.
  if (!ownerOf(selection.threadId)) throw final('Not a main T3 thread', 'This is a delegate, and only a main thread has a track.');
  const T = { ...FOLLOW, ...times };
  const local = board.localServer && ((facts) => board.localServer({ op: 'facts', thread: selection.threadId, ...(facts && { facts }) }, { timeoutMs: 5000 }));
  const heldBy = async session => (await board.call('renewLease', { session }, { session })).track ?? null;
  let owner, telling, depth, reads;
  // What Claude's own transcripts say of its agents. A new session has its own.
  const contexts = async () => {
    const session = owner.provider === 'claudeAgent' ? owner.nativeId : undefined;
    if (session !== reads?.session) reads = { session, read: session && agentContext({ session }) };
    return reads.read?.();
  };
  // Every read of the thread also tells this PC's server what only T3 knows.
  const tell = row => {
    if (!local || telling || typeof row.idle !== 'boolean') return;
    const agents = (row.workers ?? []).filter(w => w.how === 'running').map(({ id, title, driver, at, tasks }) => ({ id, title, driver, at, tasks }));
    // The runs on other PCs that T3 does not follow, an ended one for an hour.
    const away = (row.workers ?? []).flatMap(({ shown, id, title, driver, at, tasks, waits }) => shown && !(Date.now() - shown.ended >= 3_600_000) ? [{ id, title, driver, at, tasks, ...shown, ...(['approval', 'card'].includes(waits) && { waits }) }] : []);
    // An agent whose PC did not answer now keeps the message that waits about it.
    const notices = (row.workers ?? []).flatMap(w => w.notice ? [{ ...w.notice, agent: w.id }] : []);
    const unsure = (row.workers ?? []).filter(w => w.waits === 'unread').map(w => w.id);
    const dispatched = (row.dispatched ?? []).map(({ dispatch, task }) => ({ dispatch, task }));
    telling = contexts().catch(() => undefined).then(read => local({ folder: owner.cwd, provider: owner.provider, busy: !row.idle, agents, ...(away.length && { away }), notices, unsure, ...(row.said && { said: row.said }), ...(dispatched.length && { dispatched }), ...(read && { contexts: read }), ...(depth && { context: depth }) })).catch(() => {}).finally(() => { telling = undefined; });
  };
  // The board's notifications: what the thread waits for, and its name. Never waited for.
  let held, place;
  const teller = threadTeller({ call: (...args) => board.call(...args), session: ownerOf(selection.threadId),
    toolName: async id => owner.provider === 'claudeAgent' ? toolCalled({ session: owner.nativeId, call: id }) : undefined });
  const project = () => { if (place?.cwd !== owner.cwd) place = { cwd: owner.cwd, name: sharedName(owner.cwd) }; return place.name; };
  const heard = Object.assign(async cancel => {
    let news;
    const row = await readOwner(cancel, found => { news = found; });
    tell(row);
    if (news) void teller.heard(news, { track: held, project: project() });
    return row;
  }, readOwner,
    readOwner.reset && { reset: async (...args) => { const row = await readOwner.reset(...args); depth = row?.depth; return row; } });

  async function track(session, id, paired) {
    const view = await board.call('trackView', { track: id, leaseSequence: true });
    // A board that can pair always answers the lease read.
    if (!Object.hasOwn(view, 'leaseSeq')) throw Object.assign(new Error('Board cannot pair'), { advice: boardAdvice('board-older') });
    const leaseSeq = view.holder?.session === session ? view.leaseSeq : await claim({ board, view, selection, signal, read, log, owner });
    return hold({ target: { ...board, track: view.key, leaseSeq, preferences, readOwner: heard, createBriefs, createGuard, watchResets,
      pickupOwner: owner },
    selection, read, directory, signal, log, onPaired: paired,
    open: async target => { const host = await openCompanion({ ...target, machineWarning: id => firstWarning(dataDir(), id),
      boxOf: id => threadBox(storeRoot(), id), postsHere: id => postsOf(threadsDir(storeRoot()), id), postsElsewhere: (id, answer) => toldElsewhere((name, input) => board.call(name, input, { session: id }), id, answer) }); opened(host); return host; } });
  }

  async function page(session, paired) {
    const over = Promise.withResolvers(), stop = () => over.resolve({});
    const open = await openProject({ directory, selection, read, readOwner: heard, call: board.call, boardOrigin: board.boardOrigin,
      localServer: board.localServer, onRetire: error => over.resolve({ error }) });
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    // A pickup is saved by this PC's server or by the thread itself, so the page only has to notice it.
    const look = setInterval(() => (local ? local().then(r => r.track) : heldBy(session)).then(id => { if (id) stop(); }, () => {}), T.look);
    paired();
    opened(open);
    try { return await over.promise; } finally {
      clearInterval(look);
      signal.removeEventListener('abort', stop);
      await open.close();
    }
  }

  let wait = T.first;
  while (!signal.aborted) {
    let error;
    try {
      // T3's rows can name no leg, or two, in the middle of a switch. Nothing is said until one is current.
      owner = await observeGuidedBoard(read, selection);
      depth = undefined;
      const session = sessionFor({ ...owner, board: companionBoard(board.boardOrigin) });
      const id = await heldBy(session) ?? (owner.provider === 'claudeAgent' ? await heldBy(owner.nativeId) : null);
      held = id;
      const paired = () => { wait = T.first; onPaired?.(pairingOf(owner, board, selection)); };
      ({ error } = await (id ? track(session, id, paired) : page(session, paired)));
    } catch (cause) { error = cause; }
    if (signal.aborted) break;
    if (error?.withdrawn || error?.end === 'refused') await teller.over();
    if (error?.withdrawn) throw error;
    const follows = !error || error.end === 'follow', offline = error?.code === 'T3_OFFLINE' || error?.status === 0;
    if (!follows) log(error.tell ?? error.advice ?? (offline ? 'T3 or the board does not answer. AskerDo keeps trying.' : 'AskerDo could not read this thread just now. It tries again.'));
    await pause(follows ? T.first : error.advice || error.end === 'blocked' ? T.calm : wait, undefined, { signal }).catch(() => {});
    if (!follows) wait = Math.min(wait * 2, offline ? T.offline : T.most);
  }
  return {};
}
