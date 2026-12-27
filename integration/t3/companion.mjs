import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { BoardCallError, protocolProblem } from '../../lib/board-call.mjs';
import { isKey } from '../../lib/record-ids.mjs';
import { checkoutOf, repoOf, sharedName } from '../../lib/project-id.mjs';
import { trackEnd } from './ended-view.mjs';
import { linkedCommitLimit } from './ui/linkedCommits.ts';
import { trackWorkerId } from '../../server/track-action.mjs';
import { agentPolicy, mainPolicy, normProjectDir, valuesOf } from '../../server/verbs/profile-rules.mjs';
import { lockChat, observeDesktop, observeGuidedBoard } from './host.mjs';
import { sessionFor } from './identity.mjs';
import { popupTitle, questionTargetKey } from '../../lib/question-target.mjs';
import { createPrivatePublications } from './private-publications.mjs';
import { createQuestions } from './questions.mjs';
import { boardReviewHeld, describeTrack, display, listedReviews, shortList, textQuestion, workCards } from './panel.mjs';
import { briefTasks, noticeKey, workKey } from './owner-work.mjs';
import { refusalAdvice, ownerRules } from './owner-rules.mjs';
import { rulesBlock } from '../../server/verbs/profile-rules.mjs';
import { depthStatus } from './owner-depth.mjs';
import { unrecordedFollowUp } from './linked-return.mjs';
import { buildStyleNote, pairedQueue, questionAdvice } from './contract.mjs';
import { openDesktop } from './desktop.mjs';
import { depthReminder, ownerSync } from './owner-events.mjs';
import { pairedProject } from './project-connection.mjs';
import { sharedSettings } from './thread-extras.mjs';
import { answerInbox, answerScope, companionBoard, toldByPlugin } from './companion-replies.mjs';
import { workerWaits } from './worker-waits.mjs';
import { NO_ASKERDO, machineOf } from '../../lib/t3-machines.mjs';

function folder(path) {
  if (!isAbsolute(path)) throw new Error('Expected an absolute directory');
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const dir = lstatSync(path);
  if (!dir.isDirectory() || (process.platform !== 'win32' && (dir.mode & 0o077)))
    throw new Error('Expected a private directory');
  return path;
}

function assertAssignment(track, leaseSeq) {
  if (!isKey(track) || !Number.isSafeInteger(leaseSeq) || leaseSeq < 1)
    throw new Error('Select an active track and its lease sequence');
}

function leadWorkers(live, session) {
  // Use the board's leading open run. The checklist preview is capped,
  // and a ready task can still name the worker from its last run.
  const leads = new Map();
  for (const { id, word } of live.tasks) {
    if (!['running', 'unconfirmed'].includes(word?.is)) continue;
    let lead = 'unknown';
    if (word.session && word.session !== session) lead = 'other-session';
    else if (word.worker === 'agent') lead = 'worker';
    else if (word.session === session && word.worker === 'session') lead = 'owner';
    leads.set(id, lead);
  }
  return leads;
}

const workLookup = 'node "$HOME/.claude/askerdo/cli.mjs" status --t3-work --json';
// Told with the track's status. A step needs no task of its own to count.
const remainingSteps = [
  'If the latest request still covers a step, with or without a task, do it and verify the result before finishing.',
  'A ready or open task alone does not widen the request.',
].join(' ');

function taskGroup(name, rows, count = rows.length) {
  const shown = rows.slice(0, 5).map(row => row.id);
  return name + ' ' + count + (shown.length ? ' (' + shown.join(', ') + (shown.length < count ? ', ...' : '') + ')' : '');
}

const namedTask = t => typeof t?.id === 'string' && /^T-[1-9]\d*$/.test(t.id);

// A null plan can coexist with a review reading some tasks or waiting on
// later work. Never infer a missing plan from a clipped map or older peer.
function reviewAdvice({review, tasks}) {
  if (review?.due !== true || review.planned !== null || !Array.isArray(review.uncovered) ||
      !Array.isArray(tasks) || (review.reading !== undefined &&
        (!Array.isArray(review.reading) || !review.reading.every(r => Array.isArray(r?.tasks))))) return;
  const reading = new Set(review.reading?.flatMap(r => r.tasks));
  const rest = listedReviews(tasks, review.uncovered.filter(namedTask)).filter(t => !reading.has(t.id));
  if (!rest.length) return;
  const open = tasks.filter(t => t?.review && namedTask(t));
  const text = taskGroup('No review planned for', rest) + '.' +
    (open.length ? ' Check ' + taskGroup('open reviews', open) + ' first.' : '') +
    ' Only if the request includes this review, check existing work before adding a missing review with `place`.';
  return { text, tasks: rest.map(t => t.id) };
}

// A receipt can cross a request boundary. No status assigns work, spends
// a Stop claim or starts another turn. A late commit can make a review due.
function statusAfterNotice(live, session, gates, returned = []) {
  const statuses = [];
  // Name how each worker came back. A report never completes its task.
  for (const [how, name] of [['finished','returned by an agent'], ['handed_on','handed on by an agent']]) {
    const rows = returned.filter(row => row.how === how);
    if (rows.length) statuses.push(taskGroup(name + ', still open and free for this thread', rows) + '.');
  }
  if (statuses.length) statuses.push('Check the agent\'s report before settling or continuing.');
  const silent = returned.filter(row => row.how === 'silent');
  if (silent.length) statuses.push(taskGroup('agent ended without a report, still open and free for this thread', silent) +
    '. Check the agent thread for running commands and results before settling or continuing.');
  // An answer can be a correction, or another gate can still apply. Report
  // only current availability, never a transition inferred from the answer.
  const ready = live.readySet?.filter(t => gates?.has(t.id));
  if (gates?.size) {
    const leads = leadWorkers(live,session);
    const held = live.tasks.filter(t => namedTask(t) && gates.has(t.id) &&
      leads.get(t.id) === 'owner' && t.waitsOn?.length === 0);
    if (held.length) statuses.push(taskGroup('in this thread and unblocked',held) + '.');
  }
  if (Array.isArray(ready) && ready.length && ready.slice(0,5).every(namedTask)) statuses.push(taskGroup('ready', ready) + '.');
  const advice = reviewAdvice(live);
  if (advice) statuses.push('Review due. ' + advice.text);
  if (statuses.length) return 'Track status only. ' + statuses.join(' ') +
    ' Respect pauses and handoffs. For the track, check ' + workLookup + '. ' + remainingSteps;
}

// Both callers have the complete map. A plan can be past the panel's row limit.
function plannedReview(view, map) {
  const planned = view.review?.planned;
  return planned && map.rows.find(row => row.review && row.id === planned)?.id;
}

// A reset loses context, not ownership. Keep board prose out of the hook.
// Group the full assignment before limiting the labels shown in each group.
function outstandingWork(live, session) {
  const lookup = 'Read current task details with ' + workLookup + '.';
  try {
    const { id, done, total, ready, map } = describeTrack(live,session,Infinity);
    if (map) {
      const leads = leadWorkers(live,session);
      const parts = [id, done + ' of ' + total + ' done'];
      for (const state of ['running','unconfirmed']) {
        const rows = map.rows.filter(t => t.state === state);
        const mine = rows.filter(t => leads.get(t.id) === 'owner');
        const elsewhere = rows.filter(t => ['worker','other-session'].includes(leads.get(t.id)));
        const unknown = rows.filter(t => leads.get(t.id) === 'unknown');
        const word = state === 'running' ? ' in hand' : ' unconfirmed';
        parts.push(taskGroup('this thread' + word,mine));
        if (elsewhere.length) parts.push(taskGroup('assigned elsewhere, ' + state,elsewhere));
        if (unknown.length) parts.push(taskGroup('owner unknown, ' + state,unknown));
      }
      parts.push(taskGroup('ready',ready), 'waiting ' + map.counts.waiting,
        taskGroup(map.reviewDue ? 'review due' : 'to review',map.coverage,map.uncovered));
      const planned = plannedReview(live,map);
      if (planned) parts.push('review planned ' + planned);
      const advice = reviewAdvice(live);
      if (advice) parts.push(advice.text);
      if (map.held) parts.push('finish held');
      return 'AskerDo after compaction. Current track status only. ' + parts.join(' | ') + '. ' + lookup;
    }
  } catch { /* An incomplete map must not suppress rules or the inbox. */ }
  if (boardReviewHeld(live)) return 'AskerDo after compaction. Task list unavailable. Finish held for review. ' +
    'Check the Tracks tab. When the list returns, read current task details with ' + workLookup + '.';
  return 'AskerDo after compaction. Track summary unavailable. ' + lookup;
}

// A track review may cite tasks on other tracks. Its own code tasks are
// the boundary. Never forward record keys, paths, session ids or decisions.
function ownerCoverage(report, view, repo, map, planned) {
  if (!report || report.scope?.kind !== 'track' || report.scope.key !== view.key ||
      report.scope.id !== view.id || !Array.isArray(report.tasks) || !Array.isArray(report.reviews) ||
      !Array.isArray(report.unowned) || typeof report.due !== 'boolean') return;
  const here = row => row.track === view.id && /^T-[1-9]\d*$/.test(row.id);
  const reviews = new Set(report.reviews.filter(here).map(r => r.id));
  const code = report.tasks.filter(t => here(t) && typeof t.covered === 'boolean' &&
    [t.commits,t.added,t.removed].every(n => Number.isSafeInteger(n) && n >= 0));
  const unlinked = repo && report.unowned.filter(c => c.repo === repo &&
    /^[0-9a-f]{7,64}$/.test(c.sha) && typeof c.covered === 'boolean');
  return {
    // The ledger was read before the final track view. Use the latter for
    // current review status, including when a review just finished.
    due: view.review === undefined ? report.due : !!map.reviewDue,
    ...(view.review === null && { reviewOff: true }),
    finishHeld: view.review?.locked === true,
    ...(planned && { planned }),
    code: code.slice(-500).map(t => ({ id:t.id, name:display(t.name).slice(0,256),
      commits:t.commits, added:t.added, removed:t.removed, covered:t.covered,
      ...(t.covered && reviews.has(t.by) && { by:t.by }) })),
    ...(unlinked && { unlinked: unlinked.slice(-100).map(c => ({ sha:c.sha.slice(0,12), covered:c.covered })) }),
    truncated: code.length > 500 || unlinked?.length > 100
  };
}

// Report only fixed causes. Board errors can contain addresses and private text.
export function boardFailure(error) {
  if (!(error instanceof BoardCallError)) return;
  if (error.status === 0) return 'board-offline';
  if (error.status === 401 || error.status === 403) return 'board-access';
  if (error.status === 426) {
    const problem = protocolProblem(error);
    return problem ? 'update-' + problem.side : 'board-version';
  }
}

// `end` tells a supervisor whether pairing again can help, `tell` tells the user why.
const ending = (message, end, tell) => Object.assign(new Error(message), end && { end }, tell && { tell });

// Why a track no chat holds any more ends its connection. The board's own state words stay out.
export function trackOver(id, state) {
  if (state === 'done') return id + ' is finished, so its connection ended.';
  if (state === 'dropped' || state === 'folded') return id + ' was ' + state + ', so its connection ended.';
  if (state === 'waiting' || state === 'parked')
    return id + ' was handed off or parked, so its connection ended. Ask a thread to pick it up when you want it back.';
}

export function desktopDigest({ environmentId, projectId, threadId, cwd, providerThreadId }) {
  return createHash('sha256').update(JSON.stringify([environmentId, projectId, threadId, cwd, providerThreadId])).digest('hex');
}

// Operator pairing is a view of an existing lease. Never grant a provider
// identity, start a session, dispatch a worker, or take a lease from this path.
export async function openCompanion({ directory, selection, read, call, track, leaseSeq, onRetire, preferences,
  onActivity, boardOrigin, readOwner, pickupOwner, createBriefs, createGuard, watchResets, localServer, machineWarning, postsHere, postsElsewhere, boxOf }) {
  const board = companionBoard(boardOrigin);
  assertAssignment(track, leaseSeq);
  const observe = readOwner ? observeGuidedBoard : observeDesktop;
  const seen = await observe(read, selection);
  if (pickupOwner !== undefined && !isDeepStrictEqual(seen, pickupOwner))
    throw ending('Pickup thread changed');
  const { environmentId, threadId, cwd } = seen;
  const digest = desktopDigest(seen);
  const hook = typeof readOwner === 'function' && noticeKey(seen);
  const view = await call('trackView', { track, leaseSequence: true, includeWorkstream: true, ...(hook && { recentAnswers: true }) });
  const session = view?.holder?.session;
  if (view?.key !== track || view.state !== 'active' || view.leaseSeq !== leaseSeq ||
      typeof session !== 'string' || !session.trim()) throw ending('Track assignment changed', 'failed');
  const handle = Object.freeze({ session, board, cwd });
  // A thread's track can move from an earlier name to its owner id. What this PC keeps for the lease stays under the first.
  const { session: kept, leaseSeq: leaseStart } = view.leaseStart ?? { session, leaseSeq };
  // Pairing grants a view of a lease, not a second recipient. The ordinary
  // holder survives a provider switch.
  const answerHere = session === sessionFor({ ...seen, board });
  const automatic = answerHere && typeof readOwner === 'function';
  // Only the live holder's own chat looks past T3's record. A viewer never does.
  if (automatic && watchResets) readOwner = watchResets(readOwner, seen, () => !retired && !offline);
  // A resumed handoff is immutable. Resolve it once per pairing, including after a restart.
  let handoffInbox;
  function optionalHistory(error) {
    // A transient failure must not permanently start the journal after
    // unread answers. Older servers may lack the optional history read.
    if (hook && (boardFailure(error) || (error instanceof BoardCallError && error.status >= 500))) throw error;
  }
  async function openHandoffInbox() {
    if (!hook || !automatic) return;
    const history = await call('trackHandoffs', { track });
    const last = history.handoffs.at(-1);
    if (history.key !== track || !isKey(last?.key) || last.status !== 'resumed') return;
    const h = await call('readHandoff', { id: last.key, taskRefs: true });
    if (h.key !== last.key || h.track !== view.id || h.status !== 'resumed' || h.resumedBy !== session) return;
    const page = async after => {
      const result = await call('leasedWrite', { operation: 'resumeReceipt', track, handoffKey: h.key,
        leaseSeq, since: view.holder.since, expectedVerify: h.verify, payload: { track, session },
        answersAfter: after }, { session });
      if (!result?.acquired || !result.recovered || result.key !== track || result.session !== session ||
          result.handoff?.key !== h.key || result.leaseSeq !== leaseSeq ||
          !Number.isSafeInteger(result.releaseSeq) || result.releaseSeq <= 0 || result.releaseSeq >= leaseSeq ||
          !Array.isArray(result.recentAnswers)) throw new Error('Unavailable handoff inbox');
      return result;
    };
    const receipt = await page(0).catch(optionalHistory);
    if (receipt) handoffInbox = { page, releaseSeq: receipt.releaseSeq };
  }
  await openHandoffInbox().catch(optionalHistory);
  // Fixed event names only. An observer must never affect an answer or cause a retry.
  function report(event) {
    try { onActivity?.(event); } catch { /* Diagnostics are optional. */ }
  }
  const actions = folder(join(folder(directory), 'desktop'));
  // The OS releases the SQLite writer lock even if the companion crashes.
  const db = new DatabaseSync(join(directory, 'companion-' + digest + '.db'));
  const publications = createPrivatePublications();
  let project, desktop, timer, earlyPoll, closing, refreshing, again, journal, briefs, guard, ready = false, retired = false;
  function close() {
    if (!closing) {
      retired = true;
      briefs?.close();
      guard?.close();
      clearInterval(timer);
      clearImmediate(earlyPoll);
      desktop?.revoke(handle);
      // A read may outlive the pairing. Withdraw the key files synchronously,
      // then drain any outstanding work before closing SQLite.
      publications?.close();
      closing = Promise.allSettled([desktop?.close(), refreshing, project?.close()]).then(() => {
        journal?.close();
        db.close();
      });
    }
    return closing;
  }
  function check(owner) {
    if (retired || owner !== handle) throw new Error('Desktop pairing retired');
    return handle;
  }
  function retire(reason, error) {
    if (retired) return;
    void close().then(() => onRetire?.(reason, error), () => onRetire?.(undefined, error));
  }
  function expire(reason, end, tell) {
    const error = ending('Desktop assignment unavailable', end, tell);
    retire(reason, error);
    throw error;
  }
  let offline, interruption = 0;
  function withdraw(cause) {
    if (retired || !ready) return false;
    interruption++;
    briefs?.close();
    guard?.close();
    desktop.revoke(handle);
    if (offline !== cause) report(cause);
    offline = cause;
    return true;
  }
  async function verify(identityRead = read) {
    check(handle);
    const started = interruption;
    let next;
    try {
      // A previously observed root may unload its idle provider. Require
      // the same saved native identity, provider leg and workspace throughout.
      next = await observeGuidedBoard(identityRead, seen);
    } catch (error) {
      if (error?.code === 'T3_OFFLINE' && withdraw('t3-offline')) throw error;
      return expire(undefined, error?.code === 'T3_OFFLINE' ? 'offline' : error?.end, error?.tell);
    }
    // The same thread with a new session, provider or folder: the reader opens again on it.
    if (!isDeepStrictEqual(next, seen)) expire(undefined, 'follow');
    check(handle);
    if (started !== interruption) throw Object.assign(new Error('Interrupted T3 check'), { code: 'T3_OFFLINE' });
  }
  function assertLease(row) {
    if (row?.key !== track || row.id !== view.id) expire(undefined, 'failed');
    // A board moved back to an older server omits the lease read. That is no lease loss.
    if (!Object.hasOwn(row, 'leaseSeq')) {
      if (!retired) report('board-older');
      expire(undefined, 'blocked');
    }
    // Name lease loss only when the board's own row shows it.
    const over = trackEnd({ ...row, id:view.id }, session);
    if (over?.reason === 'taken') expire('lease', 'refused');
    if (over) expire(over.reason === 'released' ? 'lease' : undefined, 'refused', trackOver(view.id, row.state));
    // The same chat took it again, so pairing again reads the new lease.
    if (row.leaseSeq !== leaseSeq || row.state !== 'active') expire(undefined, 'failed');
    return row;
  }
  async function assignmentView(owner, { answersAfter, identityRead } = {}) {
    check(owner);
    const row = assertLease(await call('trackView', { track, leaseSequence: true,
      ...(answersAfter !== undefined && { recentAnswers: true, answersAfter }) }));
    await verify(identityRead);
    return row;
  }
  async function verifyAssignment(owner) {
    await assignmentView(owner);
    return true;
  }
  function dispatchTask(row, id) {
    const matches = row.tasks?.filter(t => t.id === id);
    if (matches?.length !== 1 || !isKey(matches[0].key))
      throw new Error('Expected an open task on this track');
    return matches[0].key;
  }
  let latestView = view;
  let inbox, saving = 0;
  // What the thread's typed answers may read and save, on this lease alone.
  async function scopedCall(verb, input, actor, delivery) {
    check(handle);
    if (verb === 'trackView' && input.track === track && input.leaseSequence === true)
      return latestView = assertLease(await call(verb, input));
    if (verb === 'list' && input.session === session) {
      const rows = await call(verb, input);
      // A holder can subscribe to other tracks. Leave those rows out.
      return rows.filter(q => q.track === view.id);
    }
    if (automatic && verb === 'show' && isKey(input.id)) return call(verb, input);
    if (verb !== 'leasedWrite' || input.track !== track || input.leaseSeq !== leaseSeq ||
        !['answer', 'answerWithNote'].includes(input.operation) || actor?.user !== session)
      throw new Error('Desktop operation denied');
    await verify();
    check(handle);
    saving++;
    try {
      const attempt = inbox ? randomBytes(16).toString('hex') : undefined;
      // A lost reply leaves a send unsent, so the inbox still tells that one once.
      if (attempt && delivery === 'chat') {
        try { inbox.quiet(input.payload.id, attempt); }
        catch { inbox = undefined; report('inbox-unavailable'); }
      }
      const result = await call(verb, { ...input, ...(attempt && { attempt }) }, { user: session });
      if (result.status === 'answered' && !result.already && Number.isSafeInteger(input.payload?.shown)) {
        try { inbox?.saved(input.payload.id, input.payload.shown + 1, delivery === 'notice', attempt); }
        catch { inbox = undefined; report('inbox-unavailable'); }
      }
      return result;
    } finally { saving--; }
  }
  const bindings = { requireCurrent: check };
  // The checkout's remote is read once here, never per read.
  const depthScope = (() => {
    try {
      const dir = normProjectDir(cwd);
      // Without a remote, project reads use the main checkout even from a worktree.
      const repo = repoOf(dir) || undefined;
      return { dir, repo, project: repo ? dir : checkoutOf(dir) || dir };
    } catch { return undefined; }
  })();
  // The meter's limits, for the depth a thread asks about.
  async function readMeter() {
    if (!depthScope) return;
    const { dir, repo } = depthScope;
    try {
      const eff = await call('resolveSession', { cwd: dir, repo, repos: repo ? { [dir]: repo } : {}, track });
      if (eff?.chain?.find(c => c.level === 'project')?.key === dir && eff.chain.find(c => c.level === 'track')?.ref === track)
        return sharedSettings(eff).meter;
    } catch { /* The depth stands without its limits. */ }
  }
  // A host that follows its workers asks for the limits in force on this lease.
  async function workerPolicy() {
    if (!depthScope) throw new Error('Missing agent scope');
    const { dir, repo } = depthScope;
    const eff = await call('resolveSession', { cwd: dir, repo, repos: repo ? { [dir]: repo } : {}, track });
    if (eff?.chain?.find(c => c.level === 'project')?.key !== dir ||
        eff.chain.find(c => c.level === 'track')?.ref !== track) throw new Error('Agent scope changed');
    await assignmentView(handle);
    const { on, soft, hard, remind, strategy = 'handoff' } = agentPolicy(valuesOf(eff));
    return { on, soft, hard, remind, strategy };
  }
  const common = { bindings, board, trackKeys: new Map([[session, track]]), call: scopedCall };
  try {
    lockChat(db);
    // Keep deduplication outside the lifetime of the pairing lock. A process
    // crash after an ambiguous submission must never cause a second question.
    if (automatic) journal = new DatabaseSync(join(directory, 'reviewed.db'));
    const questions = createQuestions(common);
    const box = boxOf?.(session);
    if (automatic && hook) inbox = answerInbox(journal, board, kept, { ...view, leaseSeq: leaseStart }, handoffInbox?.releaseSeq,
      postsHere && (() => postsHere(session)), postsElsewhere && (answer => postsElsewhere(session, answer)), box);
    else if (automatic && seen.provider === 'claudeAgent') toldByPlugin(journal, answerScope(board, kept, view.key, leaseStart));
    // The rest of the project, on its own clock. Its reads never join this pass.
    if (depthScope) project = pairedProject({ call, seen, board, scope: depthScope, journal: automatic ? journal : undefined,
      held: () => ({ ...latestView, workstream: view.workstream }), localServer, box,
      saveHeld: answerHere && (async (key, save, quiet) => {
        saving++;
        try {
          const result = await save();
          const { version } = result.already || result.amended === false ? {} : await call('show', { id: key });
          if (Number.isSafeInteger(version)) {
            try { inbox?.saved(key, version, !quiet); }
            catch { inbox = undefined; report('inbox-unavailable'); }
          }
          report('answered');
          poll();
          return result;
        } finally { saving--; }
      }) });
    const news = automatic ? project?.news : undefined;
    const watchingSince = Date.now();
    // A task can outlast the board's three-minute heartbeat. The normal
    // owner poll vouches for this thread's own open runs while a request runs.
    let nextHeartbeat = 0;
    async function hearOwner(live, candidate, generation) {
      const now = Date.now();
      if (!candidate || now < nextHeartbeat || !Array.isArray(live.ownerHeartbeat) ||
          generation !== interruption || retired || offline) return;
      const active = new Set(live.tasks.filter(row =>
        (row.word?.is === 'unconfirmed' || (now >= watchingSince + 60000 && row.word?.is === 'running')))
        .map(row => row.key));
      const runs = live.ownerHeartbeat.filter(row => active.has(row.task)).map(row => row.run);
      if (!runs.length) return;
      nextHeartbeat = now + 60000;
      try {
        await call('leasedWrite', { operation:'trackHeartbeat', track, since:view.holder.since, leaseSeq,
          payload:{ session, runs } }, { session });
      } catch (error) {
        // A task can finish between observation and renewal. Never
        // substitute another run or retry from this stale snapshot.
        if (boardFailure(error)) throw error;
      }
    }
    const deliveredBriefs = new Set();
    const heardNotices = new Map();
    const workers = new Map();
    // The board never opens a closed run again. A worker T3 still sees at work goes on
    // under the next id of its own short chain, which any later helper derives alike.
    const chains = new Map();
    function workerChain(id) {
      if (!chains.has(id)) {
        const ids = [id];
        while (ids.length < 8) ids.push(createHash('sha256').update(ids.at(-1)).digest('hex'));
        chains.set(id, new Map(ids.map(id => [trackWorkerId(track, session, id), id])));
      }
      return chains.get(id);
    }
    // T3 alone says whether a worker is at work and how it ended. When the board closed its
    // run on a guess, name the id and tasks to go on with. Only a dispatch this lease already
    // ran qualifies, so an older conversation's history starts nothing.
    async function goesOn(row, live, served, histories = new Map()) {
      const chain = workerChain(row.id), agents = [...chain.keys()];
      const tasks = live.tasks?.filter(t => isKey(t.key) && (served ? served.includes(t.key) : row.tasks.includes(t.id))) ?? [];
      const read = await Promise.all(tasks.slice(0, 5).map(async t => {
        if (!histories.has(t.key)) histories.set(t.key, call('taskRuns', { task:t.key }));
        const history = await histories.get(t.key);
        if (history.key !== t.key || history.task !== t.id) throw new Error('Task identity changed');
        return { key:t.key, runs:history.runs };
      }));
      const at = run => run.session === session && run.worker === 'agent' ? agents.indexOf(run.agentId) : -1;
      const last = read.flatMap(t => t.runs).reduce((a, b) => at(b) > (a ? at(a) : -1) ? b : a, undefined);
      if (!last) return;
      if (!last.ended) return { id:chain.get(last.agentId) };
      const next = chain.get(agents[at(last) + 1]);
      if (!next || last.how === 'taken_over') return;
      // A late result settles only the close it corrects. Work sent again since then stands.
      if (row.how !== 'running' && (!row.sure || last.how !== 'handed_on' || row.how === last.how)) return;
      const keys = read.filter(t => t.runs.some(r => r.run === last.run) && (row.how === 'running' ||
        !t.runs.some(r => r.worker === 'agent' && r.run > last.run))).map(t => t.key);
      return keys.length ? { id:next, keys } : undefined;
    }
    let workerReports = { rows:[] };
    // A worker can claim any task in its text. Match its exact dispatch to
    // the board's closed run on this lease, even after a helper restart.
    // Only an explicit work read needs history. Bound it to one batch of
    // task reads and let a failed lookup leave the rest of status usable.
    async function workerReturns(before, snapshot) {
      const open = new Map(before.tasks.map(t => [t.id, t.key]));
      const pending = new Map();
      let incomplete = !!snapshot.failed;
      function historyFor(task) {
        if (!open.has(task)) return;
        if (!pending.has(task)) {
          if (pending.size >= 5) { incomplete = true; return; }
          pending.set(task, new Map());
        }
        return pending.get(task);
      }
      for (const row of snapshot.rows) {
        const agent = trackWorkerId(track, session, row.id);
        const reports = row.reports ?? [];
        if (reports.length > linkedCommitLimit) incomplete = true;
        const claims = reports.slice(0, linkedCommitLimit);
        if (row.nextStep || row.unavailable) for (const task of row.tasks) claims.push({task, nextStep:row.nextStep});
        for (const { task, sha, nextStep } of claims) {
          const byAgent = historyFor(task);
          if (!byAgent) continue;
          if (!byAgent.has(agent)) byAgent.set(agent, { hashes:new Set() });
          const entry = byAgent.get(agent);
          if (sha) entry.hashes.add(sha);
          if (nextStep) entry.nextStep = nextStep;
          if (row.unavailable) entry.unavailable = true;
        }
      }
      // Give the five task lookups to reported claims first. A missing run
      // can only justify a warning, never a report or a historical write.
      const followed = new Map();
      const agentId = id => trackWorkerId(track, session, id);
      // followTasks narrows the gap check to tasks no later request named.
      for (const row of snapshot.rows) if (row.follows) for (const task of row.followTasks ?? row.tasks) {
        if (!historyFor(task)) continue;
        if (!followed.has(task)) followed.set(task, []);
        followed.get(task).push([agentId(row.id), row.follows.map(agentId)]);
      }
      // Runs of one worker read as its latest, under its first id.
      const first = new Map(snapshot.rows.flatMap(row => [row.id, ...row.follows ?? []])
        .flatMap(id => [...workerChain(id).keys()].map(agent => [agent, agentId(id)])));
      const latest = runs => {
        const seen = new Set();
        return runs.flatMap(r => {
          const agent = r.session === session && first.get(r.agentId);
          if (!agent) return [r];
          if (seen.has(agent)) return [];
          seen.add(agent);
          return [{ ...r, agentId:agent }];
        });
      };
      const matches = await Promise.all(Array.from(pending, async ([task, claims]) => {
        const key = open.get(task);
        try {
          const history = await call('taskRuns', { task:key });
          if (history.key !== key || history.task !== task) throw new Error('Task identity changed');
          const runs = latest(history.runs);
          if (followed.get(task)?.some(([id, earlier]) => unrecordedFollowUp(runs, session, id, earlier))) incomplete = true;
          return runs.flatMap(r => {
            if (!r.ended || r.session !== session || r.worker !== 'agent' || !claims.has(r.agentId)) return [];
            const { hashes, nextStep, unavailable } = claims.get(r.agentId);
            if (unavailable) incomplete = true;
            return [{ task, run:r.run, hashes, nextStep }];
          });
        } catch { incomplete = true; return []; }
      }));
      return after => {
        const current = new Map(after.tasks.map(t => [t.id, t.key]));
        const reports = [], next = new Map();
        for (const {task,run,hashes,nextStep} of matches.flat()) {
          if (current.get(task) !== open.get(task)) continue;
          for (const sha of hashes) reports.push({task, run, sha, verified:false});
          // A question belongs to the run, even when it served several tasks.
          if (nextStep) {
            if (!next.has(run)) next.set(run, {run, tasks:[], text:nextStep});
            next.get(run).tasks.push(task);
          }
        }
        return { ...(reports.length && { reportedCommits:reports.slice(0,linkedCommitLimit) }),
          ...(next.size && { workerNextSteps:[...next.values()].slice(0,linkedCommitLimit) }),
          ...((incomplete || Math.max(reports.length,next.size) > linkedCommitLimit) && { reportsIncomplete:true }) };
      };
    }
    // Current board evidence for a returned worker's open tasks. Its run must be
    // the last to end, with nothing waiting, and no one but this session on the task.
    async function returnedTasks(flagged, live) {
      const agents = new Map(flagged.flatMap(([id, worker]) => [...workerChain(id).keys()].map(agent => [agent, worker])));
      const ours = run => run.session === session && ['finished','handed_on'].includes(run.how) && agents.get(run.agentId);
      const found = [];
      for (const t of live.tasks) {
        if (!namedTask(t) || t.look || t.waitsOn?.length !== 0) continue;
        if (t.word?.is === 'ready') {
          const worker = ours(t.word);
          if (worker) found.push({ id:t.id, worker });
          continue;
        }
        // This session can hold the task its worker served. The word then names
        // only the open run, so read that task's own history.
        if (!['running','unconfirmed'].includes(t.word?.is) || t.word.worker !== 'session' || t.word.session !== session ||
            !flagged.some(([, worker]) => worker.served?.includes(t.key))) continue;
        const history = await call('taskRuns', { task:t.key });
        if (history.key !== t.key || history.task !== t.id) throw new Error('Task identity changed');
        const open = history.runs.filter(run => !run.ended);
        if (!open.length || open.some(run => run.worker !== 'session' || run.session !== session)) continue;
        const ended = history.runs.filter(run => run.ended);
        const latest = Math.max(...ended.map(run => Date.parse(run.ended)));
        const run = ended.find(run => Date.parse(run.ended) === latest && ours(run));
        // Taking the task again after the return means this chat already has it.
        if (run && !open.some(own => Date.parse(own.started) > latest)) found.push({ id:t.id, worker:ours(run) });
      }
      return found;
    }
    // Claim in one step. A parallel callback or a later request may have taken
    // the return first, and an unread history keeps it for the next callback.
    function takeReturns(back, returns) {
      const free = returns?.filter(row => row.worker.returned).map(row => ({ id:row.id, how:row.worker.returned })) ?? [];
      if (returns) for (const [, worker] of back) delete worker.returned;
      return free;
    }
    const returnedWorkers = () => [...workers].filter(([, worker]) => worker.returned);
    const refusedWorkers = () => [...workers.values()].filter(worker => worker.refused || worker.oversize);
    function takeConflict(flagged, live) {
      const refused = new Set(), held = new Set(), oversize = [];
      for (const worker of flagged) {
        if (worker.oversize) oversize.push(worker.oversize);
        delete worker.oversize;
        for (const [i,id] of (worker.refused ?? []).entries()) {
          const task = live.tasks?.find(t => t.id === id && t.key === worker.keys[i]);
          if (!task) continue;
          refused.add(id);
          const word = task.word;
          if (['running','unconfirmed'].includes(word?.is) && word.session && word.session !== session) held.add(id);
        }
        delete worker.refused;
      }
      const lines = [];
      if (refused.size) lines.push('AskerDo could not open a board run for ' + [...refused].join(', ') + '.' +
        (held.size ? ' Another session holds ' + [...held].join(', ') + '.' : '') +
        ' Check the T3 agent and its result before continuing. A takeover needs user approval.');
      if (oversize.length) lines.push('AskerDo opened no board run for ' + (oversize.length === 1
        ? 'a T3 dispatch that named ' + oversize[0] + ' tasks'
        : oversize.length + ' T3 dispatches that named ' + oversize.join(', ') + ' tasks') +
        '. A run tracks at most five tasks. Lead each dispatch with five task labels or fewer and split the rest into further dispatches.');
      return lines.join('\n') || undefined;
    }
    const mentions = new Map();
    const waiting = workerWaits(localServer && (async (key, step) => {
      const reply = await localServer({ op:'facts', thread:seen.threadId, notice:{ key, step } }, { timeoutMs:5000 });
      return reply && 'yours' in reply ? reply.yours ? 'yours' : reply.told ? 'told' : undefined : 'yours';
    })), machines = new Set();
    // Work sent to a computer without AskerDo is told once, however its brief was written.
    async function checkMachines(rows) {
      const sent = new Set(rows.flatMap(row => row.how === 'running' && row.machine && !machines.has(row.machine) ? [row.machine] : []));
      const maps = machineWarning && sent.size && await call('pcMap', {}).catch(() => undefined);
      if (!Array.isArray(maps?.maps)) return;
      for (const id of sent) {
        machines.add(id);
        if (!await machineOf(id, async () => maps)) waiting.say('AskerDo: tell the user this once, in your next reply, ' +
          'with the computer\'s name as T3 shows it: ' + NO_ASKERDO, () => machineWarning(id));
      }
    }
    let ruleCycle = 0;
    let workCycle = 0;
    const queueMode = pairedQueue(preferences);
    let lastAdvice;
    // The names of this track's open questions, from the thread's own queue.
    // Subscriptions can include other tracks.
    async function questionReminder(turn, cycle) {
      if (!turn || !['codex','antigravity'].includes(seen.provider)) return;
      const disabled = queueMode === 'off';
      if (disabled && lastAdvice?.stamp === turn.stamp && lastAdvice.cycle === cycle) return;
      let rows = [];
      if (!disabled) {
        try {
          rows = shortList((await call('peekSessionScope',{session})).filter(q => q.own && q.track === view.id))
            .map(q => ({ ...textQuestion(q), blocking: q.blocking === true }));
        } catch { rows = undefined; /* Withhold stale names if the read failed. */ }
        if (!rows?.length && !lastAdvice) return;
      }
      return () => {
        if (cycle !== ruleCycle) return;
        const text = questionAdvice(queueMode, false, rows);
        const previous = lastAdvice;
        if (!text) {
          lastAdvice = undefined;
          if (previous?.stamp === turn.stamp) return 'Disregard the earlier AskerDo names line for this reply.';
          return;
        }
        if (previous?.stamp === turn.stamp && previous.cycle === cycle && previous.text === text) return;
        lastAdvice = {stamp:turn.stamp,cycle,text};
        return text;
      };
    }
    let prior;
    const checked = new Set();
    const depth = automatic && depthReminder(journal, seen, board, track, kept, leaseStart);
    // Bring the ordinary poll forward. A hint during a pass runs one more, since
    // that pass may have read the roster before the new worker joined it.
    function pollSoon() {
      if (earlyPoll || retired || offline) return;
      earlyPoll = setImmediate(() => {
        earlyPoll = undefined;
        if (!retired && !offline) poll();
      });
    }
    // T3's ordinary read leaves out what an agent of an earlier turn came to. Ask for each one still followed by name,
    // and once for them all when a run from before this helper started has no agent in the read.
    let allAt = 0, allWait = 60000;
    const unread = error => { report(error?.code === 'T3_TOO_LARGE' ? 'agents-too-large' : 'agents-unread'); return []; };
    async function earlier(rows, now) {
      if (!readOwner.agents) return [];
      const read = new Set(rows.map(row => row.id)), found = [];
      const lost = [...workers].filter(([id, state]) => !state.ended && !read.has(id) && !(state.askAt > now));
      for (const [, state] of lost) state.askAt = now + 60000;
      if (lost.length) found.push(...await readOwner.agents(lost.map(([id]) => id)).catch(unread));
      const known = new Set([...read, ...workers.keys()].flatMap(id => [...workerChain(id).keys()]));
      // Claude's own agents have runs too, and T3's list names none of them.
      if (allAt <= now && [...prior.keys()].some(agent => agent.startsWith('t3-worker-') && !known.has(agent))) {
        // The list can be megabytes, so one T3 cannot hand over is asked for less and less often.
        allAt = now + allWait;
        allWait = Math.min(allWait * 2, 30 * 60000);
        const all = await readOwner.agents().then(rows => { allAt = Infinity; return rows; }, unread);
        found.push(...all.filter(row => !read.has(row.id) && [...workerChain(row.id).keys()].some(agent => prior.has(agent) && !known.has(agent))));
      }
      return found;
    }
    const sync = automatic && ownerSync({ typed: project?.typed, read: readOwner, seen, handle, leaseSeq, questions, depth,
      compacted() { ruleCycle++; },
      pollSoon,
      async workers(rows) {
        const now = Date.now();
        waiting.observe(rows);
        await checkMachines(rows);
        // A rollback or a follow-up on the same thread makes a waiting notice stale.
        // Refresh the description only while delivery is pending. Never
        // recreate an already claimed notice or rewrite the closed run.
        const back = new Map(rows.filter(row => row.returned).map(row => [row.id, row.returned]));
        for (const [id, state] of workers) if (state.returned) {
          if (back.has(id)) state.returned = back.get(id);
          else delete state.returned;
        }
        // Only resume a previous pairing's exact open assignments. An older
        // conversation's history must never start work on a newly paired track.
        if (!prior) {
          const open = view.now?.length ? (await call('sessionRuns', { session })).runs : [];
          prior = new Map(open.filter(r => r.session === session && r.worker === 'agent')
            .map(r => [r.agentId, r.tasks.map(t => t.key)]));
        }
        rows = [...rows, ...await earlier(rows, now)];
        let live;
        const histories = new Map();
        const heardFrom = (row, state) => call('leasedWrite', { operation: 'trackWorker', track, since: view.holder.since, leaseSeq,
          payload: { session, id: state.id, tasks: state.keys, how: row.how, driver: row.driver, job: row.title } }, { session });
        for (const row of rows) {
          if (row.at > now) continue;
          let state = workers.get(row.id), again;
          if (row.how !== 'running' || row.tasks.length) mentions.delete(row.id);
          if (!state && row.at > watchingSince && row.missed && !row.tasks.length) {
            // Keep these separate from tracked runs. A citation is never a claim.
            const entry = mentions.get(row.id) ?? { review:row.missed };
            entry.renewAt = now + 60000;
            mentions.set(row.id, entry);
            continue;
          }
          if (state?.ended) continue;
          if (row.how === 'running' && state?.renewAt > now) continue;
          const settled = row.how === 'running' || row.sure;
          const known = [...workerChain(row.id)].find(([agent]) => prior.has(agent));
          if (!state) {
            if (row.at <= watchingSince) {
              if (!known) {
                // Its run may have been closed while no helper watched.
                if (checked.has(row.id) || !row.tasks.length || !settled) continue;
                live ??= await assignmentView(handle);
                again = await goesOn(row, live, undefined, histories);
                checked.add(row.id);
                if (!again) continue;
              }
            } else if (!row.tasks.length) continue;
            else if (row.tasks.length > 5) {
              // The board tracks at most five tasks per run. Never pick a subset.
              workers.set(row.id, { ended: true, oversize: row.tasks.length });
              continue;
            }
          }
          live ??= await assignmentView(handle);
          if (!state) {
            let keys;
            try {
              if (row.at > watchingSince) keys = row.tasks.map(id => dispatchTask(live, id));
            } catch {
              workers.set(row.id, { ended: true });
              continue;
            }
            if (again) keys = again.keys;
            const served = keys ?? prior.get(known?.[0]);
            workers.set(row.id, state = { id:again?.id ?? known?.[1] ?? row.id, keys, served, ...(keys && !again && (row.missingNote || row.missingSize) &&
              { review:row.tasks, missingNote:row.missingNote, missingSize:row.missingSize }) });
          }
          check(handle);
          try {
            let saved = await heardFrom(row, state);
            if (saved.ended && settled && !again && (again = await goesOn(row, live, state.served))) {
              Object.assign(state, again);
              saved = await heardFrom(row, state);
            }
            state.ended = saved.ended;
            if (state.ended) delete state.review;
            // The board decides at delivery whether this observation ended the run.
            if (state.ended && row.returned) state.returned = row.returned;
            state.renewAt = now + 60000;
          } catch (error) {
            if (boardFailure(error)) throw error;
            if (error instanceof BoardCallError && [400,409].includes(error.status)) {
              state.ended = true;
              // T3 already dispatched the worker. A refused first assignment
              // needs a parent warning, never the board's private error text.
              // A parent may next use a tool only after the worker returns.
              if (state.keys && !state.renewAt && !again) state.refused = row.tasks;
            }
            report('worker-unconfirmed');
          }
        }
      },
      report });
    async function readRules(owner, audience, checking = false, tasks, direct) {
      if (!depthScope) throw new Error('Missing rules scope');
      // Both kinds of worker use the same task limits and ownership checks.
      const ids = briefTasks(audience?.replace(/^linked:/, 'worker:'), tasks);
      const before = await assignmentView(owner);
      const keys = ids.map(id => dispatchTask(before, id));
      const { dir, repo } = depthScope;
      // Claude already loads its presentation through the user plugin.
      const style = audience === 'session' && ['codex', 'antigravity'].includes(seen.provider);
      const eff = await call('rulesFor', { cwd: dir, repo, repos: repo ? { [dir]: repo } : {}, track, session,
        ...(style && { replyPreferences: true }),
        ...(audience === 'session' && { replyRules: true }) });
      if (eff?.chain?.find(c => c.level === 'project')?.key !== dir ||
          eff.chain.find(c => c.level === 'track')?.ref !== track || eff.record !== view.id)
        throw new Error('Rules scope changed');
      const [blocks, history] = await Promise.all([
        Promise.all(keys.map(id => call('taskBlock', { id, session }))),
        Promise.all(keys.map(task => call('taskRuns', { task }))),
      ]);
      const after = await assignmentView(owner);
      for (const [i, b] of blocks.entries()) {
        if (dispatchTask(after, ids[i]) !== keys[i] || b?.key !== keys[i] || b.id !== ids[i] ||
            b.track?.id !== view.id || !b.text?.trim() || !Array.isArray(b.labels) ||
            history[i]?.key !== keys[i] || history[i].task !== ids[i])
          throw new Error('Task outside the current track');
      }
      // Older boards omit the field. Keep their existing instructions intact.
      const presentation = style && eff.replyPreferences && buildStyleNote({ ...preferences, ...eff.replyPreferences }, seen.provider);
      // An in-hand task can still have a gate. Its task word alone says running.
      const context = audience.startsWith('linked:') ? blocks.map(b => {
        const task = after.tasks.find(t => t.id === b.id);
        return { ...b, waiting: task.word?.is === 'waiting' || !!task.waitsOn?.length };
      }) : blocks;
      const block = ownerRules(eff, view.id, audience, context, history, session, presentation, seen.provider, direct);
      let main;
      if (checking && style) {
        try { main = mainPolicy(valuesOf(eff)); } catch { /* Incomplete settings on an earlier board. */ }
      }
      return checking ? { ...block, checks:{ main,
        state:eff.settings['dispatch.stateNote']?.value === true,
        size:eff.settings['dispatch.inject']?.value === false && eff.settings['dispatch.outputRule']?.value === true,
      } } : block;
    }
    // Keep some of a callback's budget for its own reads.
    async function passEnds(budget = 1200) {
      return !!refreshing && within(refreshing.then(() => true), budget);
    }
    async function within(work, budget) {
      let timeout;
      const limit = new Promise(resolve => { timeout = setTimeout(resolve, budget, false); });
      try { return await Promise.race([work, limit]); }
      finally { clearTimeout(timeout); }
    }
    desktop = await openDesktop({ bindings, directory: actions, publications,
      work: !automatic ? undefined : { key: workKey(threadId, cwd), notice: noticeKey(seen),
        async readDepth(owner) {
          check(owner);
          const snapshot = seen.provider === 'claudeAgent' ? undefined : await (readOwner.reset ?? readOwner)();
          const meter = await readMeter();
          await assignmentView(owner, snapshot && { identityRead: async () => snapshot });
          return depthStatus(seen.provider, snapshot, meter);
        },
        // The Claude plugin already supplies its own rules and dispatch checks.
        // Offer only a refusal or a return that the paired helper observed.
        dispatch: seen.provider !== 'claudeAgent' ? undefined : {
          pending: () => refusedWorkers().length > 0 || returnedWorkers().length > 0 || waiting.pending(),
          async read(owner, digest) {
            if (digest !== createHash('sha256').update(seen.nativeId).digest('hex')) return;
            // This call can follow a new dispatch to the same worker. Read T3
            // again first, or keep the return for a later call.
            const fresh = returnedWorkers().length > 0 && await freshPass();
            check(owner);
            const flagged = refusedWorkers(), back = fresh ? returnedWorkers() : [];
            if (!flagged.length && !back.length && !waiting.pending()) return;
            const live = await assignmentView(owner);
            await waiting.claim();
            const returns = back.length ? await returnedTasks(back, live).catch(() => undefined) : undefined;
            return () => {
              const free = takeReturns(back, returns);
              return [free.length && statusAfterNotice(live,session,undefined,free),
                takeConflict(flagged, live), waiting.take()].filter(Boolean).join('\n') || undefined;
            };
          },
        },
        // The Claude root holds no track as its native session. Answer its own
        // rules read with this pairing's track, on the live lease only.
        claudeRules: seen.provider !== 'claudeAgent' || !depthScope ? undefined : async (owner, digest) => {
          check(owner);
          if (digest !== createHash('sha256').update(seen.nativeId).digest('hex')) return;
          await assignmentView(owner);
          const { dir, repo } = depthScope;
          const eff = await call('rulesFor', { cwd: dir, repo, repos: repo ? { [dir]: repo } : {}, track, session });
          if (eff?.chain?.find(c => c.level === 'project')?.key !== dir ||
              eff.chain.find(c => c.level === 'track')?.ref !== track || eff.record !== view.id)
            throw new Error('Rules scope changed');
          check(owner);
          // What a denied approval asks, as Codex and Antigravity get it. No profile line can repeat it (400 characters).
          return { block: rulesBlock({ ...eff, lines:[...eff.lines ?? [], { slug:'t3-refusal', text:refusalAdvice, for:'session' }] }) };
        },
        // The plugin sends this before T3 records the dispatch call as complete,
        // so a completed-call check would miss it. Match the exact session.
        wake: seen.provider !== 'claudeAgent' ? undefined : (owner, digest) => {
          check(owner);
          if (digest !== createHash('sha256').update(seen.nativeId).digest('hex')) return false;
          pollSoon();
          return true;
        },
        targetKey: questionTargetKey(boardOrigin, session),
        async target(owner, question, forPopup) {
          check(owner);
          const rows = await call('list', { session, track });
          if (!rows.some(q => q.id === question && q.track === view.id && q.status === 'open')) return;
          // Use this lease check's own projection so a rename needs no cache
          // and a provider change cannot attach a label to the wrong chat.
          let title;
          const lookup = (method,input) => read(method,input,undefined,value => { title = popupTitle(value); });
          await assignmentView(owner, { identityRead: forPopup ? lookup : read });
          return { environmentId, threadId, provider:seen.provider === 'claudeAgent' ? 'claude' : seen.provider,
            ...(title && {title}) };
        },
        cycle: () => ruleCycle,
        async checkReset() {
          const depth = await sync.checkReset();
          // A completed T3 call can bring the next poll forward. Give that
          // same verified poll time to finish before this hook reads it. Leave
          // most of the five-second hook budget for reads.
          // A follow-up may already own the worker before its dispatch call
          // finishes. Refresh here, before the notice reader rejoins the new
          // publication. Refreshing in incoming would invalidate every retry.
          if (returnedWorkers().length) pollSoon();
          if (!earlyPoll) return { depth };
          await new Promise(resolve => setImmediate(resolve));
          const ready = !refreshing || await passEnds().catch(() => false);
          return { depth, returnsReady: ready && !offline && !workerReports.failed };
        },
        async incoming(owner, checks, cycle, { depth, returnsReady } = {}) {
          const after = inbox?.pendingAfter();
          if (saving) return;
          const restoring = cycle === ruleCycle && cycle > workCycle;
          const flagged = [...workers.values()].filter(w => w.refused || w.oversize || (w.review && !w.ended && w.renewAt > Date.now()));
          const missed = [...mentions].filter(([, m]) => m.review && m.renewAt > Date.now());
          const back = returnsReady ? returnedWorkers() : [];
          const reminder = sync.depth(depth, checks.main);
          const advice = await questionReminder(depth?.questionTurn, cycle);
          if (!advice && !reminder && !restoring && !flagged.length && !missed.length && !back.length && after === undefined && !waiting.pending() && !news?.pending()) return;
          let live, since = leaseStart;
          if (after !== undefined && after < leaseStart) {
            if (!handoffInbox || after < handoffInbox.releaseSeq) return;
            const page = await handoffInbox.page(after);
            if (page.releaseSeq !== handoffInbox.releaseSeq) return;
            live = { ...await assignmentView(owner), recentAnswers: page.recentAnswers };
            since = page.releaseSeq;
          } else live = await assignmentView(owner, { answersAfter: after });
          const rows = after !== undefined && Array.isArray(live.recentAnswers)
            ? await questions.recorded(owner, live, true, since) : undefined;
          if (rows) await inbox.ask(live, after);
          await waiting.claim();
          // An unread history keeps the notice for the next callback.
          const returns = back.length ? await returnedTasks(back, live).catch(() => undefined) : undefined;
          return () => {
            if (saving) return;
            const answers = rows ? inbox?.take(live, rows, after) : undefined;
            const tasks = new Set(), sizes = new Set(), skipped = new Set();
            const conflict = takeConflict(flagged, live);
            for (const worker of flagged) {
              if (!worker.ended) for (const [i,id] of (worker.review ?? []).entries()) {
                if (!live.tasks?.some(t => t.id === id && t.key === worker.keys[i])) continue;
                if (checks.state && worker.missingNote) tasks.add(id);
                if (checks.size && worker.missingSize) sizes.add(id);
              }
              delete worker.review;
            }
            for (const [key, entry] of missed) {
              if (mentions.get(key) !== entry) continue;
              for (const id of entry.review ?? []) if (live.tasks?.some(t => t.id === id)) skipped.add(id);
              delete entry.review;
            }
            const note = tasks.size ? 'AskerDo dispatch check for ' + [...tasks].join(', ') +
              '. The brief did not name a -state.md file. Check that the agent has somewhere to record progress.' : undefined;
            const size = sizes.size ? 'AskerDo dispatch check for ' + [...sizes].join(', ') +
              '. The brief has no report length limit. Include the output rule in the next brief.' : undefined;
            const missedRun = skipped.size ? 'AskerDo saw a brief mentioning ' + [...skipped].join(', ') +
              ' without opening a board run. For an assignment, put the task labels first in the title or prompt.' : undefined;
            let restored;
            if (restoring && cycle === ruleCycle && cycle > workCycle) {
              restored = outstandingWork(live,session);
              workCycle = cycle;
            }
            // One look per return. A task that is waiting or assigned again has its own later notice.
            const free = takeReturns(back, returns);
            const status = (free.length || (!restored && answers?.gates.size)) &&
              statusAfterNotice(live,session,restored ? undefined : answers?.gates,free);
            const text = [answers?.text,restored,status,note,size,missedRun,conflict,waiting.take(),news?.take(),reminder?.(),advice?.()].filter(Boolean).join('\n');
            if (text) return { heading:answers?.heading, text };
          };
        },
        rules:readRules,
        readBack: () => inbox?.readBack(),
        async read(owner) {
          if (refreshing) await refreshing;
          const snapshot = workerReports;
          await verify();
          const before = assertLease(await call('trackView', { track, leaseSequence: true }));
          const active = await call('rightNow', { session, track });
          const returns = snapshot.rows.length || snapshot.failed ? await workerReturns(before, snapshot) : undefined;
          // Only an explicit owner read needs the review ledger. A board
          // without this read must still return tasks.
          let report;
          try { report = await call('coverage', { track }); } catch { /* Older board. */ }
          // A missing or oversized queue must not hide the task list.
          const waiting = before.tasks?.some(t => t.waitsOn?.some(w => /^after Q[1-9]\d*$/.test(w)));
          const queue = waiting && await questions.readTaskGates(owner, leaseSeq).catch(() => null);
          const after = assertLease(queue?.track ?? await call('trackView', { track, leaseSequence: true }));
          await verify();
          check(owner);
          const { id, done, total, ready, map } = describeTrack(after, session, Infinity);
          if (!map) throw new Error('Incomplete task list');
          const workers = workCards(active, before, after, session);
          const leads = leadWorkers(after,session);
          const tasks = map.rows.map(({ id, name, state, steps, review, look, dependencies }) => {
            const card = workers.find(w => w.id === id);
            const questions = queue?.gates?.get(id);
            // This list goes to the model, so its words are screened.
            return { id, name: display(name), state, steps, review, look, ...(leads.has(id) && { leadWorker: leads.get(id) }),
              ...(dependencies && { after: dependencies }),
              ...(questions && { questions }),
              ...(card && { checks: card.checks.map(check => ({ ...check, text: display(check.text) })) }) };
          });
          const reviewPlanned = plannedReview(after,map);
          const advice = reviewAdvice(after);
          const reviewBriefs = map.rows.filter(row => row.review && (row.state === 'ready' || leads.get(row.id) === 'owner')).map(row => row.id);
          const coverage = ownerCoverage(report, after, depthScope?.repo, map, reviewPlanned);
          // Only this lease's helper holds these. The checks above cover them.
          const answers = inbox?.retained();
          return { track: id, done, total, ...(ready.length && { firstReady: ready[0].id }),
            ...(map.reviewDue && { reviewDue: true }), ...(reviewPlanned && { reviewPlanned }),
            ...(advice && { reviewAdvice: advice.text, unplannedReviewTasks: advice.tasks }),
            ...(reviewBriefs.length && { reviewBriefs }), ...(answers?.length && { answers }),
            ...returns?.(after), tasks, truncated: tasks.length < total - done, ...(coverage && { coverage }),
            ...(map.renumbered && { unlistedReviews: map.renumbered }),
            toReview: map.coverage.map(t => t.id) };
        } },
      verifyBand: verifyAssignment,
    });
    async function refresh() {
      check(handle);
      if (refreshing) { again = true; return refreshing; }
      refreshing = (async () => {
        do {
          again = false;
          const generation = interruption;
          await verify();
          const live = await scopedCall('trackView', { track, leaseSequence: true,
            ...(sync && { ownerHeartbeat:true }), ...(inbox && { recentAnswers: true }) });
          inbox?.observe(live);
          if (sync) {
            try {
              // Publish one complete observation. A concurrent status read may
              // still be checking the previous observation against the lease.
              const {candidate, assignments, reports} = await sync(live).catch(error => {
                workerReports = { ...workerReports, failed:true };
                throw error;
              });
              workerReports = { rows:(reports ?? []).sort((a,b) => b.at - a.at) };
              await hearOwner(live, candidate, generation);
              if (createBriefs && readOwner.child && generation === interruption && !retired && !offline) {
                // A prepared dispatch already holds its brief. Only the guard reads it.
                const rows = assignments?.filter(row => !row.prepared && row.at > watchingSince && row.at <= Date.now() &&
                  row.tasks.length <= 5 && !workers.get(row.id)?.ended) ?? [];
                if (rows.length && (!briefs || briefs.closed)) {
                  briefs = await createBriefs({directory,seen,readChild:readOwner.child,delivered:deliveredBriefs,
                    current:() => generation === interruption && !offline && !retired,
                    async rules(role, tasks, driver) {
                      const block = await readRules(handle, 'worker:' + role, false, tasks.length ? tasks.join(',') : undefined, driver);
                      if (block.enabled) return block.text;
                    }});
                }
                if (briefs && !briefs.closed) await briefs.update(rows);
              }
              if (createGuard && readOwner.guard && generation === interruption && !retired && !offline) {
                if (!guard || guard.closed) guard = createGuard({ directory, seen, reads:readOwner.guard,
                  policy:workerPolicy, heard:heardNotices,
                  current:() => generation === interruption && !offline && !retired });
                // It follows the assigned workers on its own clock. Never hold this pass for it.
                void guard.update(assignments?.filter(row => !workers.get(row.id)?.ended) ?? []);
              }
            }
            catch (error) {
              briefs?.close();
              guard?.close();
              if (error?.code === 'T3_OFFLINE' || offline || retired || boardFailure(error)) throw error;
              report('questions-unavailable');
            }
          }
          check(handle);
          if (generation !== interruption) {
            // A concurrent failed check withdrew the key files during this pass.
            again = true;
            continue;
          }
          desktop.publish(handle);
          ready = true;
          project?.tick();
          if (offline) {
            const restored = offline === 't3-offline' ? 't3-restored' : 'board-restored';
            offline = undefined;
            report(restored);
          }
        } while (again);
      })().catch(error => {
        // Only these background reads can recover. Each pass verifies the
        // same T3 session and lease. A missed reply to a write stays missed.
        if (!retired && ready) {
          // A lost T3 transport on a later read of the pass recovers like the identity check.
          const cause = error?.code === 'T3_OFFLINE' ? !offline && 't3-offline' : boardFailure(error);
          if (cause === 'board-offline' || cause === 't3-offline') {
            withdraw(cause);
          } else if (cause) {
            report(cause);
            retire(undefined, error);
          }
        }
        throw error;
      }).finally(() => { refreshing = null; });
      return refreshing;
    }
    // True once a whole pass that began after this call has read the roster.
    async function freshPass(budget) {
      poll();
      return await passEnds(budget).catch(() => false) && !workerReports.failed;
    }
    function poll() {
      refresh().catch(error => {
        if (!offline || (error?.code !== 'T3_OFFLINE' && boardFailure(error) !== 'board-offline')) retire(undefined, error);
      });
    }
    await refresh();
    timer = setInterval(poll, 10000);
    return Object.freeze({ close, refresh });
  } catch (error) {
    await close();
    throw error;
  }
}
