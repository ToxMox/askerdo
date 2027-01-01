import { AsyncLocalStorage } from 'node:async_hooks';
import { subscribe } from 'node:diagnostics_channel';
import { get } from 'node:http';
import { isAbsolute, relative } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { linkedDispatch, remoteEndPending } from '../ui/linkedDispatch.ts';
import { importedUserHistory, reviewRequestText } from '../ui/requestText.ts';
import { linkedKey, linkedWaits, waitOf } from '../worker-waits.mjs';

// Pin the exact default Guide wording outside the renderer. A client cannot
// substitute a custom instruction, even with a matching request digest.
// test/t3-request-text.test.mjs compares this pin to the generated request.
const guidePin = '6c00202a26589e043f96595a6a30ac491fb7a168d090020b84494a064045f9db';
const digest = text => createHash('sha256').update(text).digest('hex');
function reviewBody(input) {
  const body = input.context?.records?.[0]?.text;
  const expected = typeof body === 'string' && body.length <= 16000 && digest(body) === guidePin ? body : undefined;
  return reviewRequestText(input, expected)?.bindingText;
}

// An ordinary request can carry files. Bind each file's id and kind beside the
// text, never its name, size or saved text. The Guide cannot produce this
// binding, so a separate review still refuses a request with files.
const fileId = id => typeof id === 'string' && /^[a-z0-9_-]{1,128}$/i.test(id);
function filedBody({ text, textOmitted, context, attachments }) {
  const files = new Map(attachments.map(file => [file?.id, file?.type]));
  if (typeof text !== 'string' || files.size !== attachments.length || files.size > 100 ||
      ![...files].every(([id, kind]) => fileId(id) && ['image', 'file'].includes(kind))) return;
  const chips = new Map();
  if (context != null) {
    // A guest's name or any other kind of context keeps the request out.
    if (context.version !== 1 || !Array.isArray(context.records) ||
        Object.keys(context).some(key => key !== 'version' && key !== 'records')) return;
    for (const row of context.records) {
      if (!fileId(row?.contextId) || chips.has(row.contextId) || !files.has(row.attachmentId) ||
          files.get(row.attachmentId) !== row.kind) return;
      chips.set(row.contextId, row);
    }
  }
  const words = text.replace(/!?\[[^[\]\\\r\n]*\]\(t3-context:\/\/v1\/(image|file)\/([a-z0-9_-]+)\)/gi,
    (chip, kind, id) => chips.get(id)?.kind === kind ? ' ' : chip);
  if (!reviewRequestText({ text: words, textOmitted, attachments: [] })) return;
  return 'askerdo:owner-request:files:v1\n' + JSON.stringify([text, [...files],
    [...chips].map(([id, row]) => [id, row.attachmentId])]);
}
const requestBody = input => input.attachments?.length ? filedBody(input) : reviewBody(input);

// Stock T3 v0.1.16, Effect JSON RPC over a single-use WebSocket. No query
// credentials, redirects, server discovery, fallback snapshots or ambient auth.
const method = 'orchestration.getThreadProjection';
const fields = ['providerThreads', 'providerSessions'];
const reminderFields = [...fields, 'runs', 'attempts', 'providerTurns', 'nodes', 'turnItems'];
const delegateFields = [...fields, 'subagents'];
const ownerFields = [...fields, 'runs', 'messages', 'turnItems', 'nodes', 'subagents', 'providerTurns', 'runtimeRequests', 'contextTransfers'];
const agentFields = ['subagents'];
const resetFields = [...fields, 'runs', 'nodes', 'turnItems', 'providerTurns'];
const turnFields = [...fields, 'runs', 'attempts', 'nodes', 'providerTurns', 'runtimeRequests'];
const reviewFields = [...turnFields, 'messages', 'subagents'];
const valid = s => typeof s === 'string' && s.length > 0 && s.length <= 1024 &&
  s.trim() === s && !/[\x00-\x1f\x7f]/.test(s);
const fail = () => new Error('T3 metadata unavailable');
// Preserve only a lost transport, never a server message, URL or credential.
// An HTTP refusal, malformed reply or unexpected identity is terminal.
const tooLarge = () => Object.assign(fail(), { code: 'T3_TOO_LARGE' });
const disconnected = () => Object.assign(fail(), { code: 'T3_OFFLINE' });
const lost = ['ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'EPIPE', 'ETIMEDOUT',
  // This PC had no local port or buffer for a new connection.
  'EADDRINUSE', 'EADDRNOTAVAIL', 'ENOBUFS'];
const transport = error => lost.includes(error?.code) ? disconnected() : fail();
// A WebSocket hides why it could not connect. Node reports it here, in the context that opened the socket.
// Only the first attempt counts: Node connects again after a 401, which stays a refusal.
const opening = new AsyncLocalStorage();
const attempted = outcome => { const own = opening.getStore(); if (own) own.first ??= outcome; };
subscribe('undici:client:connected', () => attempted('connected'));
subscribe('undici:client:connectError', ({ error }) => attempted(error?.code ?? 'unknown'));

function getJson(url, signal, token) {
  return new Promise((resolve, reject) => {
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    const request = get(url, { signal, headers, agent: false }, response => {
      const chunks = [];
      let size = 0;
      // T3 answers this way until it serves. It is not a refusal, so the same pairing can wait.
      const waiting = response.statusCode === 503;
      if (response.statusCode !== 200 && !waiting) {
        response.destroy();
        return reject(fail());
      }
      response.on('error', error => reject(transport(error)));
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 65536) {
          response.destroy();
          reject(fail());
        } else chunks.push(chunk);
      });
      response.once('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!waiting) resolve(body);
          else reject(body?.status === 'starting' && (body.migration === null ||
            [body.migration?.current, body.migration?.total].every(n => Number.isSafeInteger(n) && n > 0)) ? disconnected() : fail());
        } catch { reject(fail()); }
      });
    });
    request.once('error', error => reject(transport(error)));
  });
}

const address = '/.well-known/t3/environment';

function project(base, token, signal, threadId, fields) {
  // Without this T3 returns every delegate result the chat ever received, and a long chat passes the cap.
  const trimmed = fields.includes('messages') && { acceptPrunedOffWindowMessages: true };
  return ask(base, token, signal, method, { threadId, fields, ...trimmed });
}

// What each running agent waits on, in the summary T3's own thread list draws. An older T3, or one too busy
// to answer in time, leaves it unread.
async function childWaits(base, token, signal, threadId, value, far, here) {
  const working = (Array.isArray(value.subagents) ? value.subagents : []).filter(row => row?.origin === 'app_owned' &&
    ['running', 'waiting'].includes(row.status));
  const { sends } = far;
  sends?.collect(value, here);
  // One stream serves both, so what a send adds comes last.
  const linked = far.read([...working.flatMap(({ remoteChild: at }) => valid(at?.environmentId) && valid(at.threadId) ? [at] : []), ...(sends?.open() ?? [])]
    .map(({ environmentId, threadId, pick }) => ({ key:linkedKey({ environmentId, threadId }), base, token, environmentId, threadId, pick })));
  if (sends) linked.sent = sends.rows(linked.picked);
  const running = working.filter(row => !row.remoteChild && valid(row.childThreadId) && row.childThreadId !== threadId);
  if (!running.length) return linked;
  const family = await ask(base, token, AbortSignal.any([signal, AbortSignal.timeout(2000)]),
    'orchestration.getThreadFamily', { threadId, compactShell: true }).catch(() => undefined);
  const threads = Array.isArray(family?.threads) && new Map(family.threads.map(t => [t?.id, t]));
  for (const { childThreadId: id } of running) linked.set(id, threads && threads.has(id) ? waitOf(threads.get(id)) : 'unread');
  return linked;
}

// T3's relay of a linked thread, on the read grant alone: this T3 holds the link. The answer closes the stream.
function streamLinked({ base, token, environmentId, threadId }, item, over) {
  const id = randomUUID();
  const socket = new WebSocket(base.replace(/^http:/, 'ws:') + '/ws?orchestrationProtocol=2', { headers: { authorization: 'Bearer ' + token } });
  // The controller's relay ends a socket that is silent for 10 seconds either way. T3 answers each Ping.
  const alive = setInterval(() => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ _tag: 'Ping' })); }, 4000);
  alive.unref();
  const ended = () => { clearInterval(alive); over(); };
  const stop = () => { ended(); socket.close(); };
  socket.addEventListener('close', ended);
  socket.addEventListener('error', ended);
  socket.addEventListener('open', () => socket.send(JSON.stringify({ _tag: 'Request', id, tag: 'peerLinks.subscribeThread', headers: [],
    payload: { environmentId, threadId, acceptCompactTurnItems: true, acceptDedupedBodies: true, acceptTextDeltas: true, acceptCompactItemBodies: true } })));
  socket.addEventListener('message', ({ data }) => {
    if (typeof data !== 'string' || Buffer.byteLength(data) > 32 * 1024 * 1024) return stop();
    try {
      const frame = JSON.parse(data);
      if (frame.requestId !== id) return;
      if (frame._tag !== 'Chunk') return stop();
      for (const one of frame.values) item(one);
      socket.send(JSON.stringify({ _tag: 'Ack', requestId: id }));
    } catch { stop(); }
  });
  return () => { clearInterval(alive); socket.close(); };
}

function ask(base, token, signal, tag, payload, most = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const id = randomUUID();
    const attempt = {};
    const socket = opening.run(attempt, () => new WebSocket(base.replace(/^http:/, 'ws:') + '/ws?orchestrationProtocol=2',
      { headers: { authorization: 'Bearer ' + token } }));
    let ended = false;
    function finish(value, error) {
      if (ended) return;
      ended = true;
      signal.removeEventListener('abort', stop);
      socket.close();
      if (value) resolve(value);
      else reject(error ?? fail());
    }
    const stop = () => finish();
    signal.addEventListener('abort', stop, { once: true });
    // Node reports a dead T3, a refused upgrade and a broken frame alike, and a T3 that stops says 1001.
    // Ask its address once, without the token: only a T3 that is gone or starting counts as offline.
    socket.addEventListener('close', async ({ code }) => {
      // A first attempt that never connected is no answer from T3, whatever its address says now.
      if (lost.includes(attempt.first)) return finish(undefined, disconnected());
      if (!ended && (code === 1006 || code === 1001))
        await getJson(base + address, signal).catch(error => finish(undefined, error));
      finish();
    });
    socket.addEventListener('open', () => {
      if (ended) return;
      socket.send(JSON.stringify({ _tag: 'Request', id, tag, payload, headers: [] }));
    });
    socket.addEventListener('message', ({ data }) => {
      if (typeof data !== 'string') return stop();
      if (Buffer.byteLength(data) > most) return finish(undefined, tooLarge());
      try {
        const frame = JSON.parse(data);
        if (frame._tag !== 'Exit' || frame.requestId !== id || frame.exit?._tag !== 'Success') return stop();
        finish(frame.exit.value);
      } catch { stop(); }
    });
  });
}

const pick = (object, keys) => Object.fromEntries(keys.map(key => {
  const field = object[key];
  if (field !== null && typeof field !== 'string') throw fail();
  return [key, field];
}));

// Project only the identity fields consumed by ../host.mjs. In particular no
// title, provider error, native metadata or launch options enter the identity.
function identitySlice(value, id, allowed) {
  const { thread, providerThreads, providerSessions } = value;
  if (thread?.id !== id || !Array.isArray(providerThreads) || !Array.isArray(providerSessions) ||
      !Array.isArray(value.messages) || !Array.isArray(value.turnItems) ||
      Object.entries(value).some(([name, rows]) => !allowed.includes(name) && Array.isArray(rows) && rows.length))
    throw fail();
  return {
    thread: {
      ...pick(thread, ['id', 'projectId', 'activeProviderThreadId', 'providerInstanceId', 'worktreePath',
        'archivedAt', 'deletedAt']),
      lineage: {
        ...pick(thread.lineage, ['rootThreadId', 'parentThreadId', 'relationshipToParent']),
        sideChat: Boolean(thread.lineage.sideChat), workflowStep: Boolean(thread.lineage.workflowStep),
      },
      forkedFrom: thread.forkedFrom === null ? null : true,
      delegatedFrom: thread.delegatedFrom == null ? null : true,
      workflowRun: thread.workflowRun == null ? null : true,
    },
    providerThreads: providerThreads.map(leg => ({
      ...pick(leg, ['id', 'driver', 'providerInstanceId', 'providerSessionId', 'appThreadId', 'ownerNodeId', 'status']),
      nativeThreadRef: leg.nativeThreadRef && pick(leg.nativeThreadRef, ['strength', 'driver', 'nativeId']),
    })),
    providerSessions: providerSessions.map(session =>
      pick(session, ['id', 'cwd', 'driver', 'providerInstanceId', 'status'])),
  };
}

// T3 can detach an idle conversation from the shared Codex process without
// changing its saved leg, and marks it not loaded to start a queued message.
// Only the selected guided board may corroborate the workspace from the root
// run. Never load checkpoints, files or messages.
function detachedLeg(identity) {
  const { thread, providerThreads, providerSessions } = identity;
  const active = providerThreads.filter(leg => leg.id === thread.activeProviderThreadId);
  const leg = active[0];
  if (active.length !== 1 || !valid(leg.id) || leg.driver !== 'codex' || !['idle', 'not_loaded'].includes(leg.status) ||
      leg.ownerNodeId !== null || leg.appThreadId !== thread.id || leg.providerInstanceId !== thread.providerInstanceId ||
      leg.nativeThreadRef?.strength !== 'strong' || leg.nativeThreadRef.driver !== 'codex' ||
      !valid(leg.nativeThreadRef.nativeId) || !valid(leg.providerSessionId) ||
      providerSessions.some(session => session.id === leg.providerSessionId)) return;
  return leg;
}

// T3 keeps one root scope per conversation and moves it to each new message.
// Withdrawing a queued message hides its run and that scope from a read with
// messages, while the original run goes on. The record read still holds both.
// Return the scope to that run only on proof that the newer one never started
// and nothing else is pending. A missing or different fact changes nothing.
function withdrawnScope(value, saved, selected) {
  const { thread } = value;
  const leg = thread.activeProviderThreadId;
  if (!['id', 'projectId', 'activeProviderThreadId', 'providerInstanceId', 'worktreePath']
    .every(key => thread[key] !== undefined && saved?.thread?.[key] === thread[key]) ||
      !Array.isArray(value.runs) || !Array.isArray(saved.runs) || !Array.isArray(saved.checkpointScopes) ||
      thread.rollbackRequestId != null || saved.thread.rollbackRequestId != null) return;
  const roots = saved.checkpointScopes.filter(row => row.kind === 'root_run');
  const [scope] = roots;
  const find = (rows, id) => one(rows, row => row.id === id);
  const gone = find(saved.runs, scope?.runId);
  const ours = row => row?.threadId === thread.id && row.providerThreadId === leg &&
    row.providerInstanceId === thread.providerInstanceId && valid(row.rootNodeId) && Number.isSafeInteger(row.ordinal);
  if (roots.length !== 1 || !ours(gone) || gone.status !== 'cancelled' || gone.startedAt !== null ||
      gone.completedAt == null || gone.restartContinuationOfRunId !== undefined || scope.nodeId !== gone.rootNodeId ||
      value.runs.some(row => row.id === gone.id)) return;
  const started = saved.runs.filter(row => row.startedAt != null);
  const latest = started.reduce((a, b) => a && a.ordinal > b.ordinal ? a : b, undefined);
  const run = find(value.runs, latest?.id);
  if (!ours(latest) || !ours(run) || run.rootNodeId !== latest.rootNodeId || run.status !== latest.status ||
      !(gone.ordinal > latest.ordinal) || (selected.review ? latest.id !== selected.runId || latest.status !== 'running'
        : !['running', 'completed'].includes(latest.status)) ||
      saved.runs.some(row => row !== latest && !['completed', 'interrupted', 'cancelled', 'failed'].includes(row.status))) return;
  return { ...scope, runId: run.id, nodeId: run.rootNodeId };
}

// A shared Codex app-server reports the folder of its first chat. Read
// the selected chat's root scopes in the same projection as its identity.
// Drop repository paths, labels and all checkpoint details before returning.
function codexWorkspace(value, identity, selected) {
  const { thread, providerThreads } = identity;
  const legs = providerThreads.filter(leg => leg.id === thread.activeProviderThreadId);
  if (legs.length !== 1 || legs[0].driver !== 'codex') {
    if (selected.review) throw fail();
    return identity;
  }
  const leg = legs[0];
  const roots = value.checkpointScopes?.filter(row => row.kind === 'root_run');
  // A delegate may still be starting. Keep polling without binding a
  // reminder to the process folder if the run or scope has not arrived.
  const workerRun = selected.reminder && one(value.runs, running);
  if (selected.reminder && (!workerRun || !roots?.some(root =>
    root.runId === workerRun.id && root.nodeId === workerRun.rootNodeId)))
    return { ...identity, codexWorkspace: null };
  const cwd = thread.worktreePath ?? roots?.[0]?.cwd;
  if (!roots?.length || !valid(cwd) || !isAbsolute(cwd) ||
      new Set(roots.map(root => root.id)).size !== roots.length ||
      new Set(roots.map(root => root.runId)).size !== roots.length ||
      !roots.every(root => root.threadId === thread.id && root.providerThreadId === leg.id &&
        valid(root.id) && valid(root.runId) && valid(root.nodeId) && root.parentScopeId === null &&
        root.ordinalWithinParent === 0 && root.advancesAppRunCount === true &&
        valid(root.cwd) && isAbsolute(root.cwd) && !relative(cwd, root.cwd))) throw fail();
  const workspace = { threadId: thread.id, providerThreadId: leg.id, cwd };
  if (selected.review) {
    const run = value.runs.find(row => row.id === selected.runId);
    if (!roots.some(root => root.runId === selected.runId && root.nodeId === run?.rootNodeId)) throw fail();
  }
  if (selected.guidedBoard && detachedLeg(identity)) return { ...identity, idleWorkspace: workspace };
  return { ...identity, codexWorkspace: workspace };
}

// A host can opt into following one specific T3 run. Reduce potentially
// sensitive details to the identities and veto flags used by verifyTurn.
// Do not retain message text, request details, errors, job names or goals.
function turnSlice(value, identity, runId, review = false) {
  if (!turnFields.every(name => Array.isArray(value[name]))) throw fail();
  const matches = value.runs.filter(row => row?.id === runId);
  if (matches.length !== 1) throw fail();
  const [run] = matches;
  const flags = (row, names) => Object.fromEntries(names.map(key => [key, row[key] != null]));
  const status = row => ({ ...pick(row, ['status']), completedAt: row.completedAt === null ? null : true });
  const ref = native => native == null ? null : pick(native, ['strength', 'driver', 'nativeId']);
  return {
    ...identity,
    thread: { ...identity.thread, ...flags(value.thread, ['handoff', 'snoozedUntil', 'settledAt']) },
    providerThreads: identity.providerThreads.map((leg, i) => {
      const row = value.providerThreads[i];
      const tasks = row.pendingBackgroundTasks;
      return { ...leg, ...flags(row, ['forkedFrom', 'goal']),
        pendingBackgroundTasks: Array.isArray(tasks) ? (tasks.length ? [true] : []) : null };
    }),
    runs: value.runs.map(row => row !== run ? pick(row, ['status']) : {
      ...pick(row, ['id', 'threadId', 'providerThreadId', 'providerInstanceId', 'userMessageId',
        'activeAttemptId', 'rootNodeId']), ...status(row), ...flags(row, ['delegatedTaskId']),
    }),
    attempts: value.attempts.map(row => row.id !== run.activeAttemptId && row.runId !== runId ? {} : {
      ...pick(row, ['id', 'runId', 'rootNodeId', 'providerThreadId', 'providerInstanceId',
        'reason', 'providerTurnId']), ...status(row),
      // Stock T3 creates the attempt before Codex supplies this identity.
      // Keep it unbound until the independent host comparison can succeed.
      nativeThreadId: row.nativeThreadId === undefined ? null : pick(row, ['nativeThreadId']).nativeThreadId,
    }),
    nodes: value.nodes.map(row => row.id !== run.rootNodeId && !(review && row.kind === 'tool_call' &&
      row.status === 'running') ? pick(row, ['kind', 'status']) : {
      ...pick(row, ['id', 'kind', 'threadId', 'runId', 'parentNodeId', 'rootNodeId', 'providerThreadId',
        'providerTurnId']), ...status(row),
      ...(row.kind === 'tool_call' && {
        countsForRun: typeof row.countsForRun === 'boolean' ? row.countsForRun : null,
        ...(row.countsForRun === false && { nativeItemRef: ref(row.nativeItemRef) }),
      }),
    }),
    providerTurns: value.providerTurns.map(row => ({
      ...pick(row, ['id', 'runAttemptId', 'nodeId', 'providerThreadId']), ...status(row),
      nativeThreadRef: ref(row.nativeThreadRef), nativeTurnRef: ref(row.nativeTurnRef),
      promptDropped: row.promptDropped != null && row.promptDropped !== false,
    })),
    runtimeRequests: value.runtimeRequests.map(row => pick(row, ['status'])),
  };
}

// T3 delivers an asynchronous result with role "user" on the spawning
// turn. Keep the original web request only when the server envelope, its
// generation and every child agree. A linked row has no local child thread
// and counts only once T3 confirmed its remote end. Never use the result as intent.
function handbacks(value, run, selected, selecting) {
  const cohort = run.delegatedCompletion;
  if (cohort == null) return;
  if (!selected.review || cohort.disposition !== 'open' || cohort.reopenedAfterStop != null ||
      !Number.isSafeInteger(cohort.nextGeneration) || cohort.nextGeneration < 2 ||
      !Array.isArray(value.subagents) || (cohort.delivery !== null && !selecting)) throw fail();
  if (cohort.delivery !== null && (cohort.delivery?.generation !== cohort.nextGeneration - 1 ||
      !valid(cohort.delivery.messageId) || !Array.isArray(cohort.delivery.taskIds) || !cohort.delivery.taskIds.length)) throw fail();
  const children = new Map(), used = new Set(), generations = new Set(), notices = new Set();
  const ids = new Set();
  const returned = child => child?.runId === run.id && child.threadId === selected.threadId &&
    child.origin === 'app_owned' && child.createdBy === 'agent' && child.status === 'completed' &&
    !child.workflow && (child.remoteChild != null
      ? !remoteEndPending(child) && linkedDispatch(selected.threadId, child)
      : valid(child.childThreadId) && child.childThreadId !== selected.threadId);
  for (const child of value.subagents) {
    if (children.has(child.id)) throw fail();
    children.set(child.id, child);
  }
  for (const row of value.messages) {
    if (row.runId !== run.id || row.delegatedCompletion == null) continue;
    const { parentRunId, generation, taskIds } = row.delegatedCompletion;
    if (!valid(row.id) || ids.has(row.id) || row.id === run.userMessageId || row.threadId !== selected.threadId ||
        row.nodeId !== run.rootNodeId || row.role !== 'user' || row.createdBy !== 'agent' ||
        row.creationSource !== 'server' || row.streaming !== false || row.senderThreadId != null ||
        row.linkedSender != null || row.scheduledTaskId != null || row.idleCompaction != null ||
        row.notification != null || row.workflowScript != null || !Array.isArray(row.attachments) ||
        row.attachments.length || parentRunId !== run.id || !Number.isSafeInteger(generation) ||
        generation < 1 || generation >= cohort.nextGeneration || generations.has(generation) ||
        !Array.isArray(taskIds) || !taskIds.length) throw fail();
    if (generation === cohort.delivery?.generation && (cohort.delivery.messageId !== row.id ||
        taskIds.length !== cohort.delivery.taskIds.length || taskIds.some((id, i) => id !== cohort.delivery.taskIds[i]))) throw fail();
    ids.add(row.id);
    generations.add(generation);
    for (const id of taskIds) {
      const child = children.get(id);
      const receipt = child?.completionDelivery;
      if (!valid(id) || used.has(id) || !returned(child) ||
          (receipt?.observedByRunId != null && receipt.observedByRunId !== run.id) ||
          !(['delivered', 'acknowledged'].includes(receipt?.state) ||
            (cohort.delivery?.messageId === row.id && receipt?.state === 'claimed'))) throw fail();
      used.add(id);
    }
    notices.add(row);
  }
  // The parent can read a result itself before T3 sends the notice, which then
  // never comes. Allow one missing notice per finished child this run read,
  // and only when no other result of this run is unaccounted for.
  const missing = cohort.nextGeneration - 1 - generations.size;
  if (cohort.delivery === null && missing) {
    const rest = value.subagents.filter(child => child.runId === run.id && child.origin === 'app_owned' &&
      !used.has(child.id) && ![undefined, 'pending'].includes(child.completionDelivery?.state));
    if (rest.length < missing || !rest.every(child => valid(child.id) && returned(child) &&
        child.completionDelivery.state === 'acknowledged' &&
        child.completionDelivery.observedByRunId === run.id)) throw fail();
  }
  return notices;
}

// T3's own provider switch, recorded on this run alone: one consumed transfer the user
// caused and one handoff item, both naming this run's handoff, leg and instance. The
// summary rides the handoff, never a message, so the request stays the user's own.
// Proven on stock only between Antigravity legs, onto a native session this thread never used:
// a returned leg resumes its old session, whose late Stop cannot be told from the new request's.
function freshAntigravityLeg(value, run) {
  const legs = Array.isArray(value.providerThreads) ? value.providerThreads : [];
  const mine = legs.filter(l => l?.id === run.providerThreadId);
  const native = mine[0]?.nativeThreadRef?.nativeId;
  return mine.length === 1 && legs.every(l => l?.driver === 'antigravity' && l.nativeThreadRef?.strength === 'strong' &&
      l.nativeThreadRef.driver === 'antigravity' && valid(l.nativeThreadRef.nativeId) && (l === mine[0] || l.nativeThreadRef.nativeId !== native)) &&
    value.runs.every(r => r === run || r.providerThreadId !== run.providerThreadId);
}

function providerSwitch(value, run) {
  const transfers = Array.isArray(value.contextTransfers) ? value.contextTransfers.filter(t => t?.targetRunId === run.id) : [];
  const items = value.turnItems.filter(i => i.runId === run.id && i.type === 'handoff');
  const [transfer] = transfers, [item] = items;
  return valid(run.contextHandoffId) && transfers.length === 1 && items.length === 1 && freshAntigravityLeg(value, run) &&
    transfer.type === 'provider_handoff' && transfer.status === 'consumed' && transfer.createdBy === 'user' &&
    transfer.sourceThreadId === value.thread.id && transfer.targetThreadId === value.thread.id &&
    transfer.targetProviderInstanceId === run.providerInstanceId && valid(transfer.sourceProviderInstanceId) &&
    transfer.sourceProviderInstanceId !== run.providerInstanceId && transfer.resolution?.contextHandoffId === run.contextHandoffId &&
    item.threadId === value.thread.id && item.contextHandoffId === run.contextHandoffId &&
    item.toProviderThreadId === run.providerThreadId && item.toProviderInstanceId === run.providerInstanceId;
}

// A steer can keep the run, attempt and native turn unchanged. Check the
// original input again inside the private reader. Export neither message
// text nor the digest. A missing or ambiguous input must never count.
function requestedWork(value, selected, selecting = false) {
  const { threadId, runId, userMessageId, textDigest } = selected;
  const runs = value.runs.filter(r => r.id === runId);
  const [run] = runs;
  if (runs.length !== 1 || run.userMessageId !== userMessageId ||
      run.restartContinuationOfRunId != null || run.manualContinuationOfRunId != null ||
      run.usageLimitContinuationOfRunId != null || run.steerWhenReadyRunId != null ||
      run.outputSchema != null ||
      value.thread.modelSelection?.instanceId !== run.providerInstanceId ||
      run.modelSelection?.instanceId !== run.providerInstanceId) throw fail();
  const results = handbacks(value, run, selected, selecting);
  const inputs = value.messages.filter(m => m.id === userMessageId ||
    (m.runId === runId && m.role !== 'assistant' && !results?.has(m)));
  const [input] = inputs;
  if (inputs.length !== 1 || input.id !== userMessageId || input.runId !== runId ||
      input.threadId !== threadId || input.role !== 'user' || input.createdBy !== 'user' ||
      !['web', 'mobile'].includes(input.creationSource) || input.streaming !== false ||
      input.senderThreadId != null || input.scheduledTaskId != null || input.idleCompaction != null ||
      input.linkedSender != null || input.notification != null || input.workflowScript != null ||
      input.delegatedCompletion != null || typeof input.text !== 'string' || !input.text.trim() ||
      !Array.isArray(input.attachments) || (input.attachments.length && !selected.review)) throw fail();
  const payload = selected.review ? requestBody(input) : input.text;
  if (!payload || digest(payload) !== textDigest) throw fail();
  if (selected.review && (input.creationSource !== (selected.mobile ? 'mobile' : 'web') ||
      input.nodeId !== run.rootNodeId || run.explicitQueue === true || value.thread.rollbackRequestId != null ||
      value.thread.settledOverride === 'settled' ||
      run.sourcePlanRef != null || (run.contextHandoffId != null &&
        (selected.mobile || input.attachments.length || !(selecting && providerSwitch(value, run)))) || run.queueHeld === true ||
      run.queuePosition != null || value.runs.some(row => row !== run && row.userMessageId === userMessageId)))
    throw fail();
  // An incoming send can lack a run. Only the owner poll can retain the
  // original request in this state. A direct review or Stop must refuse it.
  const knownRuns = selected.review ? new Set(value.runs.map(row => row.id)) : undefined;
  let pending = false;
  for (const m of value.messages) {
    if (m.role !== 'user') continue;
    if (m.runId != null) {
      if (knownRuns && !knownRuns.has(m.runId)) throw fail();
      continue;
    }
    // Finished imported history predates any request, reviewed or pinned for Stop.
    if (importedUserHistory(value.thread, m, input)) continue;
    if (!selecting || !selected.review || m.runId !== null || m.nodeId !== null ||
        !valid(m.id) || m.threadId !== threadId || m.createdBy !== 'user' ||
        !['web','mobile'].includes(m.creationSource) || m.senderThreadId != null ||
        m.linkedSender != null || m.scheduledTaskId != null || m.delegatedCompletion != null ||
        m.workflowScript != null || m.notification != null || m.idleCompaction != null ||
        !(Date.parse(m.createdAt) > Date.parse(input.createdAt))) throw fail();
    pending = true;
  }
  return pending ? null : userMessageId;
}

// Surface advice uses only the active root input's provenance, never its
// wording. A queued message, delegate or scheduled turn cannot choose it.
function questionTurn({thread,runs,turnItems}) {
  if (thread.rollbackRequestId != null || !Array.isArray(runs) || !Array.isArray(turnItems)) return;
  const active = runs.filter(r => r.status === 'running');
  const [run] = active;
  if (active.length !== 1 || run.threadId !== thread.id || !valid(run.id) || !valid(run.userMessageId) ||
      !valid(run.rootNodeId) || run.providerThreadId !== thread.activeProviderThreadId ||
      run.providerInstanceId !== thread.providerInstanceId ||
      (thread.activeRunId !== undefined && thread.activeRunId !== run.id)) return;
  const items = turnItems.filter(i => i.type === 'user_message' && i.runId === run.id &&
    i.threadId === thread.id && i.nodeId === run.rootNodeId && i.parentItemId === null);
  const [input] = items;
  if (items.length !== 1 || input.messageId !== run.userMessageId || input.status !== 'completed' ||
      input.createdBy !== 'user' || !['web','mobile'].includes(input.creationSource) ||
      input.senderThreadId != null || input.scheduledTaskId != null || input.freshContext ||
      (input.providerThreadId != null && input.providerThreadId !== run.providerThreadId)) return;
  return {stamp:digest(JSON.stringify([run.id,input.messageId])),source:input.creationSource};
}

// The owner already sees the messages for typed answers. Pin only an
// ordinary root request with actual tool work. Do not export its text.
function finishCandidate(value) {
  try {
    // Stock projections can omit activeRunId. A different id contradicts
    // the sole running request. An explicit null withholds Stop below.
    const { id: threadId, activeRunId, activeProviderThreadId: leg } = value.thread;
    const running = value.runs.filter(row => row.status === 'running');
    if (running.length !== 1) return;
    const [run] = running;
    const runId = run.id;
    if (!valid(runId) || run.threadId !== threadId || (activeRunId != null && activeRunId !== runId) ||
        run.providerThreadId !== leg ||
        !value.providerThreads.some(row => row.id === leg && ['codex','claudeAgent','antigravity'].includes(row.driver)) ||
        !value.nodes.some(n => n.threadId === threadId && n.runId === runId && n.kind === 'tool_call' &&
          n.providerThreadId === leg && n.parentNodeId === run.rootNodeId && n.rootNodeId === run.rootNodeId)) return;
    const userMessageId = run.userMessageId;
    const input = value.messages.find(m => m.id === userMessageId);
    const textDigest = digest(requestBody(input));
    // A manual review binds only the web request selected in the desktop Guide.
    const candidate = { runId, userMessageId, textDigest, ...(input.creationSource === 'mobile' && { mobile:true }) };
    const verified = requestedWork(value, { threadId, ...candidate, review:true }, true);
    // Keep the verified request through a gap in the shell's active id,
    // including the first poll after reconnect. Never arm on this read.
    if (activeRunId === null || verified === null) return { deferredCandidate: candidate };
    if (run.delegatedCompletion?.delivery) return { deferredCandidate: candidate };
    // A worker or approval temporarily defers Stop. Preserve the original
    // request identity for bookkeeping without allowing a reminder.
    if (value.providerThreads.some(row => row.id === leg && row.driver !== 'codex')) {
      try {
        if (!Array.isArray(value.runtimeRequests) || value.runtimeRequests.some(r => r.status === 'pending') ||
            value.providerThreads.some(row => row.pendingBackgroundTasks?.length || row.goal != null) ||
            value.runs.some(row => row !== run && ['queued','running','waiting'].includes(row.status)) ||
            workerStates(value,threadId).some(row => !['completed','cancelled','failed','interrupted'].includes(row.status)))
          return { deferredCandidate: candidate };
      } catch { return { deferredCandidate: candidate }; }
    }
    return { candidate };
  } catch { return undefined; }
}

// A completed parent can still have a running workflow agent or an
// undelivered result. Neither prompts nor workflow names leave the reader.
function reviewWorkers(value, selected) {
  if (!Array.isArray(value.subagents)) throw fail();
  if (value.nodes.some(row => row.status === 'running' && row.runId !== selected.runId) ||
      value.attempts.some(row => row.runId !== selected.runId &&
        !['completed', 'interrupted', 'failed', 'cancelled', 'superseded'].includes(row.status))) throw fail();
  return workerStates(value,selected.threadId);
}

function workerStates(value,threadId) {
  return value.subagents.map(row => {
    if (row.threadId !== threadId || remoteEndPending(row) ||
        (row.completionDelivery !== undefined &&
          !['acknowledged', 'delivered', 'disposed'].includes(row.completionDelivery?.state)) ||
        (row.workflow !== undefined && (!Array.isArray(row.workflow?.agents) ||
          !row.workflow.agents.every(agent => ['completed', 'failed'].includes(agent?.state))))) throw fail();
    return pick(row, ['status']);
  });
}

export function createGuidedBoardReader({ threadId, ...options } = {}) {
  if (!valid(threadId)) throw new Error('Expected a specific T3 test conversation');
  return scopedReader(options, { threadId, guidedBoard: true });
}

// Separate from the panel's identity reader. The selected worker is fixed
// before the first read and a hook cannot request a conversation by id.
export function createT3ReminderReader({ threadId, ...options } = {}) {
  if (!valid(threadId)) throw new Error('Expected a specific T3 worker');
  const read = scopedReader(options, { threadId, reminder: true });
  return signal => read(method, { threadId, fields: reminderFields }, signal);
}

// Only the attached host can opt into the roster. A task's prompt, title,
// progress and result never leave this reader.
export function createT3DelegateReader({ threadId, ...options } = {}) {
  if (!valid(threadId)) throw new Error('Expected a specific T3 parent');
  const read = scopedReader(options, { threadId, delegates: true });
  return signal => read(method, { threadId, fields: delegateFields }, signal);
}

// The open streams of this thread's agents on other PCs, and of its `sends` there (linked-sends.mjs). A session makes a
// new reader at each poll and keeps these.
// `ids` is T3's own id of each agent seen here.
export const linkedAgents = sends => Object.assign(linkedWaits(streamLinked), { sends, ids: new Map() });

export function createOwnerReader({ threadId, far = linkedAgents(), ...options } = {}) {
  if (!valid(threadId)) throw new Error('Expected a selected conversation');
  const read = scopedReader({ ...options, far }, { threadId, owner: true, guidedBoard: true });
  const reset = scopedReader(options, { threadId, reset: true, guidedBoard: true });
  const owner = (signal, onWaits) => read(method, { threadId, fields: ownerFields }, signal, onWaits);
  owner.reset = signal => reset(method, { threadId, fields: resetFields }, signal);
  // The agents named here, or every agent the thread ever sent, whatever turn sent them.
  const agents = scopedReader({ ...options, far }, { threadId, agents: true });
  owner.agents = async (wanted, signal) => {
    if (!wanted) return agents(method, { threadId, fields: agentFields }, signal);
    const rows = [];
    for (const id of wanted) if (far.ids.has(id))
      rows.push(...await agents(method, { threadId, fields: agentFields, subagentId: far.ids.get(id) }, signal));
    return rows;
  };
  return owner;
}

function delegateSlice(value, identity) {
  if (!Array.isArray(value.subagents)) throw fail();
  const children = new Map();
  for (const row of value.subagents) {
    const id = row?.childThreadId;
    if (!valid(id) || id === identity.thread.id) continue;
    children.set(id, !children.has(id) && row.threadId === identity.thread.id &&
      row.origin === 'app_owned' && row.createdBy === 'agent' && !row.remoteChild && !row.workflow &&
      ['codex', 'antigravity'].includes(row.driver) && row.completedAt === null &&
      ['running', 'waiting'].includes(row.status));
  }
  return { ...identity, delegates: [...children.keys()].filter(id => children.get(id)) };
}

// The owner's own context use, read like reminder-reading.mjs: Codex reports
// on its running turn, Antigravity on its provider thread. Only the exact main
// run of this conversation counts; anything else yields no depth.
const depthLifetime = 120_000;
const running = row => row?.status === 'running' && row.completedAt == null;
const stamp = s => typeof s === 'string' ? Date.parse(s) : s?.epochMilliseconds;
const tokens = n => Number.isSafeInteger(n) && n >= 0;
const one = (rows, test) => {
  const found = Array.isArray(rows) ? rows.filter(test) : [];
  return found.length === 1 ? found[0] : undefined;
};
function ownerDepth(value, compactedAt, now) {
  try {
    const { thread, providerThreads, providerSessions, runs, nodes, providerTurns } = value;
    const lineage = thread.lineage ?? {};
    if (!valid(thread.id) || lineage.parentThreadId != null || lineage.relationshipToParent != null ||
        lineage.sideChat || lineage.workflowStep || thread.delegatedFrom != null || thread.workflowRun != null ||
        thread.handoff != null || thread.rollbackRequestId != null || thread.archivedAt != null ||
        thread.deletedAt != null) return;
    const leg = one(providerThreads, row => row?.id === thread.activeProviderThreadId);
    const driver = leg?.driver;
    const nativeId = leg?.nativeThreadRef?.nativeId;
    if (!['codex', 'antigravity'].includes(driver) || !valid(leg.id) || leg.appThreadId !== thread.id ||
        leg.ownerNodeId != null || leg.status !== 'active' || leg.providerInstanceId !== thread.providerInstanceId ||
        leg.nativeThreadRef.strength !== 'strong' || leg.nativeThreadRef.driver !== driver || !valid(nativeId)) return;
    const session = one(providerSessions, row => row?.id === leg.providerSessionId);
    if (!session || session.driver !== driver || session.providerInstanceId !== leg.providerInstanceId ||
        !['ready', 'running', 'waiting'].includes(session.status)) return;
    const run = one(runs, running);
    if (!run || !valid(run.id) || run.threadId !== thread.id || run.providerThreadId !== leg.id ||
        run.providerInstanceId !== thread.providerInstanceId || run.delegatedTaskId != null ||
        (thread.activeRunId !== undefined && thread.activeRunId !== run.id) ||
        !valid(run.rootNodeId) || !valid(run.activeAttemptId)) return;
    const root = one(nodes, row => row?.id === run.rootNodeId);
    if (!root || root.runId !== run.id || root.threadId !== thread.id || root.parentNodeId != null ||
        !running(root)) return;
    const turn = one(providerTurns, row => row?.providerThreadId === leg.id && running(row));
    const start = stamp(turn?.startedAt);
    if (!turn || turn.runAttemptId !== run.activeAttemptId || turn.nodeId !== run.rootNodeId ||
        turn.promptDropped || (turn.nativeThreadRef?.nativeId != null && turn.nativeThreadRef.nativeId !== nativeId) ||
        !(start > 0) || start > now) return;
    const usage = driver === 'codex' ? turn.tokenUsage : leg.contextUsage;
    const updatedAt = stamp(driver === 'codex' ? usage?.updatedAt : leg.updatedAt);
    const { usedTokens, maxTokens } = usage ?? {};
    // A reading from before the turn, the latest compaction or the cutoff is stale.
    // ACP stamps the leg with the turn's own start when it carries the last
    // turn's count into a new turn, so that stamp is no measurement.
    if (!tokens(usedTokens) || !tokens(maxTokens) || maxTokens === 0 || usedTokens > maxTokens ||
        !Number.isSafeInteger(updatedAt) || updatedAt < start || (driver === 'antigravity' && updatedAt === start) || updatedAt > now ||
        now - updatedAt >= depthLifetime || updatedAt <= compactedAt) return;
    // The ACP adapter can republish the pre-compaction count with a fresh
    // leg timestamp. A different count is evidence of a new measurement.
    if (driver === 'antigravity' && compactedAt > 0 && value.turnItems.some(item =>
      item?.type === 'compaction' && item.providerThreadId === leg.id && item.status === 'completed' &&
      stamp(item.completedAt) === compactedAt && item.beforeTokenCount === usedTokens)) return;
    return { usedTokens, maxTokens, updatedAt };
  } catch { return; }
}

// The latest compaction of the leg and the count the ACP adapter may
// republish after it. Turn items never leave this reader.
function compactionOf(value, compactedAt) {
  const leg = value.thread.activeProviderThreadId;
  const counts = compactedAt > 0 ? value.turnItems.filter(item => item?.type === 'compaction' &&
    item.status === 'completed' && item.providerThreadId === leg && stamp(item.completedAt) === compactedAt &&
    Number.isSafeInteger(item.beforeTokenCount)).map(item => item.beforeTokenCount) : [];
  return { compactedAt, ...(counts.length && { compactedCounts: [...new Set(counts)] }) };
}

function reminderSlice(value, identity, compactedAt) {
  const usage = u => {
    if (!u) return null;
    const number = n => Number.isSafeInteger(n) ? n : undefined;
    return { usedTokens: number(u.usedTokens), maxTokens: number(u.maxTokens),
      autoCompactThreshold: number(u.autoCompactThreshold), updatedAt: valid(u.updatedAt) ? u.updatedAt : null };
  };
  const status = row => ({ ...pick(row, ['id', 'status']), completedAt: row.completedAt === null ? null : true });
  return {
    ...identity,
    ...compactionOf(value, compactedAt),
    thread: { ...identity.thread, ...pick(value.thread, ['creationSource', 'createdBy']),
      handoff: value.thread.handoff != null },
    providerThreads: identity.providerThreads.map((leg, index) => {
      const row = value.providerThreads[index];
      return { ...leg, contextUsage: usage(row.contextUsage), ...pick(row, ['updatedAt']) };
    }),
    runs: value.runs.map(row => ({ ...status(row), ordinal: row.ordinal === 1 ? 1 : null,
      ...(valid(row.delegatedTaskId) && { delegatedTaskId:row.delegatedTaskId }),
      ...pick(row, ['threadId', 'providerThreadId', 'activeAttemptId']) })),
    attempts: value.attempts.map(row => ({ ...status(row),
      nativeThreadId: row.nativeThreadId === undefined ? null : pick(row, ['nativeThreadId']).nativeThreadId,
      ...pick(row, ['runId', 'providerThreadId', 'providerTurnId']) })),
    providerTurns: value.providerTurns.map(row => ({ ...status(row), promptDropped: !!row.promptDropped,
      ...pick(row, ['providerThreadId', 'runAttemptId', 'startedAt']), tokenUsage: usage(row.tokenUsage),
      nativeThreadRef: row.nativeThreadRef ? pick(row.nativeThreadRef, ['nativeId']) : null })),
  };
}

// The trusted host pins one exact, user-selected request before the first read.
export function createT3ReviewReader({ threadId, runId, userMessageId, textDigest, pairedMobile, ...options } = {}) {
  if (![threadId, runId, userMessageId].every(valid) || typeof textDigest !== 'string' ||
      !/^[a-f0-9]{64}$/.test(textDigest)) throw new Error('Expected a pinned T3 request');
  return scopedReader(options, { threadId, runId, userMessageId, textDigest, review: true, mobile: pairedMobile === true });
}

function scopedReader({ url, token, environmentId, timeoutMs = 8000, far } = {}, selected) {
  const loopback = typeof url === 'string' && /^(?:http|ws):\/\/(?:127\.0\.0\.1|\[::1\]):([1-9]\d{0,4})\/?$/.exec(url);
  if (!loopback || Number(loopback[1]) > 65535 || !valid(environmentId) ||
      typeof token !== 'string' || !/^[!-~]{1,8192}$/.test(token) ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000)
    throw new Error('Expected a loopback T3 origin, environment ID, scoped session and deadline');
  const base = new URL(url.replace(/^ws:/, 'http:')).origin;
  return async function read(name, input, cancellation, onText) {
    const threadId = input?.threadId;
    const requested = input?.fields;
    const allowed = selected?.agents ? agentFields : selected?.reset ? resetFields : selected?.owner ? ownerFields : selected?.delegates ? delegateFields : selected?.reminder ? reminderFields : selected?.review ? reviewFields : fields;
    if (name !== method || !valid(threadId) || (selected && threadId !== selected.threadId) ||
        !Array.isArray(requested) || requested.length !== allowed.length || !allowed.every((key, i) => requested[i] === key) ||
        Object.keys(input).length !== (selected?.agents && valid(input.subagentId) ? 3 : 2) || !Object.hasOwn(input, 'threadId') || !Object.hasOwn(input, 'fields'))
      throw new Error(selected ? 'Only the selected T3 run is allowed' : 'Only the T3 provider identity slice is allowed');
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const signal = cancellation !== undefined
        ? AbortSignal.any([timeout, cancellation]) : timeout;
      signal.throwIfAborted();
      const descriptor = await getJson(base + address, signal);
      if (descriptor?.environmentId !== environmentId || descriptor.orchestrationProtocolVersion !== 2) throw fail();
      const session = await getJson(base + '/api/auth/session', signal, token);
      if (session?.authenticated !== true || session.sessionMethod !== 'bearer-access-token' ||
          !Array.isArray(session.permissions) || session.permissions.length !== 1 ||
          session.permissions[0] !== 'orchestration:read') throw fail();
      if (selected?.agents) {
        // Every report ever returned comes with the whole list. The controller's relay (transport.rs) passes as much.
        const value = await ask(base, token, signal, method, input, 32 * 1024 * 1024);
        if (value?.thread?.id !== threadId || !Array.isArray(value.subagents)) throw fail();
        const { dispatchIds, ownerWorkers } = await import('../owner-events.mjs');
        for (const [id, agent] of dispatchIds(value)) far.ids.set(id, agent);
        return ownerWorkers({ thread: value.thread, runs: [], nodes: [], subagents: value.subagents });
      }
      const workspace = selected?.guidedBoard || selected?.review || selected?.delegates || selected?.reminder;
      const projection = workspace ? [...allowed, 'checkpointScopes'] : allowed;
      const began = Date.now();
      const value = await project(base, token, signal, threadId, projection);
      signal.throwIfAborted();
      if ((selected?.owner || selected?.reset || selected?.review) && value.checkpointScopes?.length === 0 &&
          value.providerThreads?.some(leg => leg.id === value.thread?.activeProviderThreadId && leg.driver === 'codex')) {
        const saved = await project(base, token, signal, threadId, [...fields, 'runs', 'checkpointScopes']);
        signal.throwIfAborted();
        const scope = withdrawnScope(value, saved, selected);
        if (scope) value.checkpointScopes = [scope];
      }
      const identity = identitySlice(value, threadId, projection);
      const observed = workspace ? codexWorkspace(value, identity, selected) : identity;
      // A poll may be the first read to see an automatic reset. Remember
      // the active leg's count only for rejecting repeats, never as depth.
      if (selected?.owner || selected?.reset) {
        const leg = one(value.providerThreads, row => row?.id === value.thread.activeProviderThreadId);
        const count = leg?.contextUsage?.usedTokens;
        if (leg?.driver === 'antigravity' && tokens(count)) observed.geminiCount = count;
      }
      if (selected?.delegates) return delegateSlice(value, observed);
      if (selected?.reminder) {
        const { lastOwnerCompaction } = await import('../owner-events.mjs');
        return reminderSlice(value, observed, lastOwnerCompaction(value));
      }

      if (selected?.reset) {
        const { lastOwnerCompaction, latestOwnerCall } = await import('../owner-events.mjs');
        // The callback already checks these tool items for compaction. A
        // completed board call or dispatch can advance the independent poll.
        // Do not send tool arguments or messages through the reset reader.
        const latestCall = latestOwnerCall(value);
        const turn = questionTurn(value);
        const compactedAt = lastOwnerCompaction(value);
        const depth = ownerDepth(value, compactedAt, Date.now());
        return { ...observed, compactedAt, ...(depth && { depth }),
          ...(turn && {questionTurn:turn}), ...(latestCall && { latestCall }) };
      }
      if (selected?.owner) {
        const { ownerEvents, dispatchIds, ownerWorkers, sentWorkers, dispatchedTasks, lastOwnerCompaction, panelReplies, typedHere } = await import('../owner-events.mjs');
        const replies = panelReplies(value);
        const settled = row => ['completed','interrupted','cancelled','failed'].includes(row.status);
        const idle = !value.thread.activeRunId && !value.thread.rollbackRequestId &&
          Array.isArray(value.runs) && value.runs.every(settled) &&
          Array.isArray(value.subagents) && value.subagents.every(row => settled(row) && !remoteEndPending(row)) &&
          value.providerThreads.every(leg => !leg.pendingBackgroundTasks?.length);
        const selection = finishCandidate(value);
        for (const [id, agent] of dispatchIds(value)) far.ids.set(id, agent);
        const assignments = [];
        const waits = await childWaits(base, token, signal, threadId, value, far, environmentId);
        const workers = [...ownerWorkers(value, assignments, waits), ...sentWorkers(threadId, waits.sent ?? [], waits)];
        // The thread's name and what it asks the user are for the board's notifications alone, so neither is in the row.
        if (onText) onText((await import('../thread-waits.mjs')).waitsOf(value, workers));
        return { ...observed, idle, events: ownerEvents(value), said: { at: began, typed: typedHere(value) },
          workers,
          dispatched: dispatchedTasks(value),
          ...(assignments.length && { assignments }), ...(replies.length && { replies }),
          ...selection, compactedAt: lastOwnerCompaction(value) };
      }
      if (allowed === fields) {
        // Only the paired popup lookup may read the title alongside identity.
        // Keep the label out of saved projections and all owner events.
        if (selected?.guidedBoard && onText) onText(value.thread.title);
        return observed;
      }
      const turn = turnSlice(value, observed, selected.runId, true);
      turn.workMessageId = requestedWork(value, selected);
      turn.subagents = reviewWorkers(value, selected);
      turn.reviewEnvironmentId = environmentId;
      return turn;
    } catch (error) {
      if (!cancellation?.aborted && (timeout.aborted || error?.code === 'T3_OFFLINE')) throw disconnected();
      throw error?.code === 'T3_TOO_LARGE' ? error : fail();
    }
  };
}
