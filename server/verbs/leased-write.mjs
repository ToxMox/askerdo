import { tx } from '../db.mjs';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { acquireLease, finishTrack, leaseSequence, recentAnswers, reorder, takeOver, trackSummary, trackView, wokenByEvent } from './tracks.mjs';
import { dayOf, getMeta, isKey, setMeta } from '../records.mjs';
import { isArchived, loadEntry, resolveRecord, theQuestion, theRecord, UsageError } from './labels.mjs';
import { createKnowledge, fileRecord, noteRecord, projectName, taskUpdate } from './work.mjs';
import { decide } from './decisions.mjs';
import { recordProposal } from '../record-proposal.mjs';
import { addEdge, addItem, checkItem, itemsOf, moveItem, removeEdge } from './graph.mjs';
import { openRun, ownerTaskRuns, renewRuns, endRun } from './runs.mjs';
import { commitLink, commitMove, reviewCovers } from './coverage.mjs';
import { taskRequest, trackPlacement, trackReferences, trackWorkerId } from '../track-action.mjs';
import { answer, drop, register, shownByKey, snooze, wake } from './questions.mjs';
import { REFUSED, readHandoff, resumeTrack, trackKickoff, writeHandoff } from './handoffs.mjs';
import { legAfter } from '../session-name.mjs';
import { hasFixedAnswers } from '../ask-shape.mjs';
import { panelOverrideDecide } from './override.mjs';

const validNote = note => typeof note === 'string' && note && note === note.trim() && note.length <= 512 &&
  !/[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(note);

const LOOK_SHAPE = ['where', 'try', 'checked', 'offscreen', 'waits', 'undo'];

function changeOpen(db, operation, id, note, actor, opts) {
  if (operation === 'drop') return drop(db, { id, note }, actor, opts);
  const when = /^\d{4}-\d{2}-\d{2}$/.test(note) ? { until: note } : { trigger: note };
  return snooze(db, { id, ...when }, actor, opts);
}

// Only the question's own asker can be kept quiet; every other session hears it.
const quietAsker = (q, quiet) => typeof quiet === 'string' && !!quiet && quiet === q.session && !!q.subscribers?.includes(quiet);

// A first answer the panel promised to keep from the asking chat. A retry
// confirms that only when the saved answer kept the same chat quiet.
function quietOpts(db, q, quiet, opts) {
  if (quiet === undefined) return opts;
  if (!quietAsker(q, quiet)) throw new UsageError('Invalid quiet answer');
  if (q.status === 'answered') {
    const saved = db.stmt(`SELECT json_extract(line, '$.for') AS quiet FROM activity WHERE record = ? AND verb IN ('answer','amend')
      ORDER BY seq DESC LIMIT 1`).get(q.key);
    if (saved?.quiet !== quiet) throw new UsageError('Question changed. Refresh before continuing.');
  }
  return { ...opts, quiet };
}

// Every action checks the displayed decision and its dependencies. Only
// answers support a retry after the open revision has been consumed.
function applyReviewed(db, track, payload, input, held, actor, opts) {
  const { id, pick, shown, note } = payload;
  const changing = input.operation === 'drop' || input.operation === 'snooze';
  const look = changing ? input.review === 'look' : input.operation !== 'answerPanelReview';
  const kind = look ? 'look' : input.review;
  const gated = Object.hasOwn(input, 'waiting');
  const reversing = Object.hasOwn(input, 'prior');
  const invalid = 'Invalid track ' + (look ? 'look' : 'review');
  if (Object.keys(payload).some(name => !['id', 'pick', 'shown', 'note'].includes(name)) || !isKey(id) ||
      !Number.isSafeInteger(shown) || shown < 1 || (!look && !['go', 'general', 'choice'].includes(kind)) ||
      (Object.hasOwn(payload, 'note') && !validNote(note))) throw new UsageError(invalid);
  const q = shownByKey(db, id, opts);
  const label = db.stmt('SELECT label FROM records WHERE key = ?').get(track)?.label;
  const shape = q.shape ?? {};
  const placing = !!q.placement || q.labels?.includes('placement');
  const permission = q.goOption !== undefined && q.goOption !== null;
  if (!label || q.track !== label || q.kind !== kind ||
      (permission ? input.operation !== 'answerPanelReview' || kind !== 'choice' || !gated || reversing ||
        input.placementGo !== q.goOption || !/^[a-f]$/.test(q.goOption) ||
        !Array.isArray(q.options) || !q.options.some(o => o.type === q.goOption) : Object.hasOwn(input,'placementGo')) ||
      (gated && placing) ||
      (gated ? !Array.isArray(q.gates) || !q.gates.length || q.gates.length > 32 :
        q.gates !== undefined && (!Array.isArray(q.gates) || q.gates.length)) ||
      (placing && !trackPlacement(q, label, held.session)) ||
      (kind === 'choice' && !gated && !reversing) ||
      (reversing ? placing || !q.blocking || !q.reversal ||
        !Array.isArray(q.revisits) || !q.revisits.length || !Array.isArray(q.reverses) ||
        !isDeepStrictEqual(q.revisits, q.reverses.map(r => r.id)) ||
        !isDeepStrictEqual(input.prior, { why: q.reversal, rulings: q.reverses }) :
        ['revisits', 'reverses', 'reversal'].some(name => Object.hasOwn(q, name))) ||
      typeof shape !== 'object' || Array.isArray(shape) || !Array.isArray(q.options)) throw new UsageError(invalid);
  const free = kind === 'general' && !q.options.length;
  if (look) {
    if (q.pick != null || (!changing && pick !== 'a' && pick !== 'b') || (pick === 'b' && note === undefined) ||
        Object.keys(shape).some(name => !LOOK_SHAPE.includes(name)) ||
        !hasFixedAnswers('look', q.options)) throw new UsageError(invalid);
  } else if (!changing && (free ? pick !== undefined || !note :
      typeof pick !== 'string' || !/^[a-f]$/.test(pick) || !q.options.some(o => o.type === pick))) {
    throw new UsageError(invalid);
  }
  const proof = () => {
    const seq = db.stmt('SELECT seq FROM activity WHERE record = ? ORDER BY seq DESC LIMIT 1').get(q.key)?.seq;
    const binding = [track, held.since, input.leaseSeq, q.key, shown, pick, note ?? null, seq];
    if (gated) binding.push(input.waiting);
    if (permission) binding.push(q.goOption);
    if (reversing) binding.push([q.reversal, q.reverses]);
    return createHash('sha256').update(JSON.stringify(binding)).digest('hex');
  };
  const name = 't3.' + kind + '.' + q.key;
  const press = { id, shown, ...(!free && { pick }), ...(note !== undefined && { note }) };
  if (!changing && q.status === 'answered' && shown < q.version) {
    if (getMeta(db, name) !== proof()) throw new UsageError('Track ' + kind + ' already has another answer. Refresh before answering.');
    const audience = quietOpts(db, q, input.quiet, opts);
    if (free) return { key: id, id: q.id, status: 'answered', already: true };
    return answer(db, press, actor, audience);
  }
  if (q.status !== 'open' || shown !== q.version)
    throw new UsageError('Track ' + kind + (q.reworded?.version > shown ? ' was reworded.' : ' changed.') + ' Refresh before answering.');
  // An answer that lets this chat move work binds the tasks the user saw. Any other lands on the waiting tasks as they are now.
  if (permission) {
    const keys = JSON.parse(db.stmt('SELECT fields FROM records WHERE key = ?').get(id).fields).gates;
    const { tasks } = trackView(db, { track }, opts);
    const waiting = q.gates.map((label, index) => {
      const task = tasks.find(t => t.key === keys?.[index]);
      if (!task || task.id !== label || task.ready !== false || !task.waitsOn?.includes('after ' + q.id))
        throw new UsageError('Refresh the waiting tasks');
      return [task.key, task.id, task.name];
    });
    if (!isDeepStrictEqual(waiting, input.waiting)) throw new UsageError('Refresh the waiting tasks');
  }
  if (changing) return changeOpen(db, input.operation, id, note, actor, opts);
  const result = answer(db, press, actor, quietOpts(db, q, input.quiet, opts));
  if (placing) {
    const placed = result.placement;
    if (!['asked', 'ready', 'talk', 'drop'].includes(placed?.outcome) ||
        (['asked', 'ready'].includes(placed.outcome) && placed.created?.track !== label))
      throw new UsageError('The placement changed. Refresh the track.');
    if (placed.created) {
      const task = resolveRecord(db, placed.created.id, { kinds: ['task'] });
      if (!task || !db.stmt('SELECT 1 FROM track_items WHERE task = ? AND track = ?').get(task.key, track))
        throw new UsageError('The placed task is outside this track');
      setMeta(db, 't3.placed.' + q.key, task.key);
    }
  }
  setMeta(db, name, proof());
  return result;
}

// An amend changes the version it was pressed on, so a retry of a lost
// reply is proven by a digest bound to the lease and the row it wrote.
function amendOnce(db, track, held, input, q, press, actor, opts) {
  const { quiet } = input;
  if (quiet !== undefined && !quietAsker(q, quiet))
    throw new UsageError('Invalid question correction');
  const name = 't3.amend.' + q.key;
  const latest = () => db.stmt("SELECT seq, json_extract(line, '$.for') AS quiet FROM activity WHERE record = ? ORDER BY seq DESC LIMIT 1").get(q.key);
  const proof = seq => createHash('sha256').update(JSON.stringify([track, held.since, input.leaseSeq, q.key,
    press.shown, press.pick ?? null, press.note ?? null, seq])).digest('hex');
  // A notice and a quiet save are different presses. Check the saved audience
  // on the same latest row as the proof, including receipts from older boards.
  if (q.status === 'answered' && press.shown < q.version) {
    const saved = latest();
    if (saved && saved.quiet === (quiet ?? null) && getMeta(db, name) === proof(saved.seq))
      return { id: q.id, key: q.key, status: 'answered', amended: true, already: true };
  }
  if (q.status !== 'answered' || q.version !== press.shown)
    throw new UsageError('Question changed. Refresh before continuing.');
  const result = answer(db, { ...press, amend: true }, actor, quiet === undefined ? opts : { ...opts, quiet });
  if (result.amended) setMeta(db, name, proof(latest().seq));
  return result;
}

// Corrects a go-ahead, a look or a general question the user answered on this
// track, and an ordinary gated choice through amendReleased. Reversal, placement
// and session go answers stay out: their first answer reviewed work that may have moved.
function amendReviewed(db, track, payload, input, held, actor, opts) {
  const { id, pick, shown, note } = payload;
  const kind = input.review;
  const invalid = 'Invalid question correction';
  if (kind === 'choice' && Object.hasOwn(input, 'released')) return amendReleased(db, track, payload, input, held, actor, opts);
  if (!['go', 'general', 'look'].includes(kind) || ['waiting', 'prior'].some(name => Object.hasOwn(input, name)))
    throw new UsageError(invalid);
  const q = shownByKey(db, id, opts);
  const label = db.stmt('SELECT label FROM records WHERE key = ?').get(track)?.label;
  const shape = q.shape ?? {};
  if (!label || q.track !== label || q.kind !== kind || q.goOption || q.placement || q.labels?.includes('placement') ||
      (q.gates !== undefined && (!Array.isArray(q.gates) || q.gates.length)) ||
      ['revisits', 'reverses', 'reversal'].some(name => Object.hasOwn(q, name)) ||
      typeof shape !== 'object' || Array.isArray(shape) || !Array.isArray(q.options)) throw new UsageError(invalid);
  const free = kind === 'general' && !q.options.length;
  if (kind === 'look' ? q.pick != null || (pick !== 'a' && pick !== 'b') || (pick === 'b' && note === undefined) ||
        Object.keys(shape).some(name => !LOOK_SHAPE.includes(name)) || !hasFixedAnswers('look', q.options) :
      free ? pick !== undefined || !note :
        typeof pick !== 'string' || !/^[a-f]$/.test(pick) || !q.options.some(o => o.type === pick))
    throw new UsageError(invalid);
  return amendOnce(db, track, held, input, q, { id, shown, ...(!free && { pick }), ...(note !== undefined && { note }) },
    actor, opts);
}

// Corrects an ordinary gated choice after its answer released the work. Nothing reopens a gate or touches a task.
function amendReleased(db, track, payload, input, held, actor, opts) {
  const { id, pick, shown, note } = payload;
  const invalid = 'Invalid question correction';
  if (['waiting', 'prior', 'placementGo'].some(name => Object.hasOwn(input, name))) throw new UsageError(invalid);
  const q = shownByKey(db, id, opts);
  const label = db.stmt('SELECT label FROM records WHERE key = ?').get(track)?.label;
  const shape = q.shape ?? {};
  if (!label || q.track !== label || q.kind !== 'choice' || q.goOption || q.placement || q.labels?.includes('placement') ||
      ['revisits', 'reverses', 'reversal'].some(name => Object.hasOwn(q, name)) ||
      !Array.isArray(q.gates) || !q.gates.length || q.gates.length > 32 || new Set(q.gates).size !== q.gates.length ||
      typeof shape !== 'object' || Array.isArray(shape) || Object.keys(shape).some(name => name !== 'because') ||
      !Array.isArray(q.options) || typeof pick !== 'string' || !/^[a-f]$/.test(pick) || !q.options.some(o => o.type === pick))
    throw new UsageError(invalid);
  return amendOnce(db, track, held, input, q, { id, shown, pick, ...(note !== undefined && { note }) }, actor, opts);
}

// Only a prepared reservation supplies a release ID. One digest per track
// links that request to this exact write without copying board content or
// exposing the reservation in the standalone handoff, activity or kickoff.
function releaseProof(db, track, h, releaseId, save = false) {
  if (typeof releaseId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(releaseId))
    throw new UsageError('Expected a release ID');
  const [release, source] = db.stmt(`SELECT seq, json_extract(diff, '$.session') AS change
    FROM activity WHERE record = ? AND json_extract(diff, '$.session') IS NOT NULL
    ORDER BY seq DESC LIMIT 2`).all(track);
  const latest = db.stmt('SELECT seq, verb FROM activity WHERE record = ? ORDER BY seq DESC LIMIT 1').get(h.key);
  if (!source || !h.fromSession || h.status !== 'waiting' || latest?.verb !== 'create' ||
      JSON.parse(source.change)?.[1] !== h.fromSession ||
      !isDeepStrictEqual(JSON.parse(release.change), [h.fromSession, null]) ||
      !(source.seq < latest.seq && latest.seq < release.seq))
    throw new UsageError('Unconfirmed handoff release');
  const name = 't3.release.' + track;
  const binding = [track, h.fromSession, source.seq, release.seq, h.key, releaseId];
  const digest = createHash('sha256').update(JSON.stringify(binding)).digest('hex');
  if (save) setMeta(db, name, digest);
  else if (getMeta(db, name) !== digest) throw new UsageError('Release request changed');
  return { sourceTrack: track, sourceLeaseSeq: source.seq, releaseSeq: release.seq, releaseId };
}

// Use the board's monotonic cursor. A handoff and several answers can all
// have the same timestamp, and the standalone kickoff includes other tracks.
function gapAnswers(db, track, release, lease) {
  return db.stmt(`SELECT q.key, q.version, max(a.seq) AS seq
    FROM activity a JOIN records q ON q.key = a.record
    WHERE a.seq > ? AND a.seq < ? AND a.verb IN ('answer','amend')
      AND a.kind = 'question' AND q.kind = 'question' AND q.status = 'answered'
      AND coalesce(json_extract(q.fields, '$.track'), q.track) = ?
      AND NOT EXISTS (SELECT 1 FROM activity later WHERE later.record = a.record AND later.seq > a.seq
        AND (json_extract(later.diff, '$.track') IS NOT NULL OR later.verb IN ('answer','amend')))
    GROUP BY q.key ORDER BY max(a.seq)`).all(release, lease, track);
}

// The host may lose the original response after commit. Prove the original
// transition from immutable activity, including a later acquisition by the
// same session. A fresh track read by itself cannot establish this.
function acquisition(db, track, handoff, session) {
  const [current, release, source] = db.stmt(`SELECT seq, json_extract(diff, '$.session') AS change
    FROM activity WHERE record = ? AND json_extract(diff, '$.session') IS NOT NULL
    ORDER BY seq DESC LIMIT 3`).all(track);
  const created = db.stmt("SELECT seq FROM activity WHERE record = ? AND verb = 'create'").get(handoff.key);
  const resumed = db.stmt(`SELECT seq FROM activity WHERE record = ? AND verb = 'edit'
    AND json_extract(diff, '$.status[1]') = 'resumed' AND json_extract(diff, '$.resumedBy[1]') = ?`)
    .get(handoff.key, session);
  if (!source || !created || !resumed || handoff.status !== 'resumed' || handoff.resumedBy !== session ||
      handoff.fromSession === session || JSON.parse(source.change)?.[1] !== handoff.fromSession ||
      !isDeepStrictEqual(JSON.parse(release.change), [handoff.fromSession, null]) ||
      !isDeepStrictEqual(JSON.parse(current.change), [null, session]) ||
      !(source.seq < created.seq && created.seq < release.seq && current.seq < resumed.seq))
    throw new UsageError('Unconfirmed handoff boundary');
  return { leaseSeq: current.seq, releaseSeq: release.seq, sourceLeaseSeq: source.seq,
    gapAnswers: gapAnswers(db, track, release.seq, current.seq) };
}

// Called inside the same transaction as the lease check. Record only a
// digest and result identity. An ambiguous retry cannot duplicate a step,
// take a second task or mark another review complete.
function changeTask(db, track, payload, actor) {
  const request = taskRequest(payload.request);
  if (!request) throw new UsageError('Invalid task request');
  const { action, requestId } = request;
  const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
  const slot = id => 't3.task.' + hash([track, actor.session, id]);
  const digest = hash(request);
  // Keep the retry marker separate from the request digest. Older helpers
  // and saved receipts still deduplicate without asserting who wrote first.
  const attempt = payload.attempt;
  if (attempt !== undefined && (typeof attempt !== 'string' || !/^[0-9a-f]{32}$/.test(attempt)))
    throw new UsageError('Invalid task attempt');
  const previous = JSON.parse(getMeta(db, slot(requestId)));
  if (previous) {
    if (previous.digest !== digest) throw new UsageError('Task request ID already used');
    return { id: previous.id, action, already: true, ...(attempt && { sameAttempt: previous.attempt === attempt }) };
  }
  function named(ref) {
    const saved = ref.startsWith('@') ? JSON.parse(getMeta(db, slot(ref.slice(1)))) : null;
    let target = saved?.action === 'add' ? saved.key : ref;
    if (saved?.question) {
      target = getMeta(db, 't3.placed.' + saved.key);
      // Other clients complete the same placement without the panel receipt.
      // The board stores a label. Only follow it if its history is unique.
      if (!target) {
        const placement = resolveRecord(db, saved.key, { kinds: ['question'] })?.front.placement;
        if (placement?.session === actor.session && /^T-[1-9]\d*$/.test(placement.created)) {
          const matches = db.stmt("SELECT DISTINCT key FROM labels WHERE label = ? AND origin = 'history' LIMIT 2").all(placement.created);
          if (matches.length === 1) target = matches[0].key;
        }
      }
      if (!isKey(target)) throw new UsageError('Use the board task label after placement');
    }
    const task = theRecord(db, target, { kinds: ['task'] });
    if (!task) throw new UsageError('Expected a task');
    return task;
  }
  const member = ref => {
    const task = named(ref);
    if (!db.stmt('SELECT 1 FROM track_items WHERE track = ? AND task = ?').get(track, task.key))
      throw new UsageError('Expected a task on the held track');
    return task;
  };
  // A covers list replaces them all, so the tasks of other tracks the review already reads stay on it.
  const elsewhere = review => db.stmt(`SELECT c.task FROM covers c WHERE c.review = ? AND NOT EXISTS
    (SELECT 1 FROM track_items t WHERE t.track = ? AND t.task = c.task)`).all(review, track).map(row => row.task);
  const open = task => {
    if (['done','dropped'].includes(task.front.status)) throw new UsageError('Expected an open task');
    return task;
  };
  // The filing ladder takes task labels, never record keys.
  const labels = refs => refs.map(ref => open(member(ref)).front.id);
  let id, key;
  if (action === 'add') {
    const { name, description, kind, before, after, last } = request;
    const label = db.stmt('SELECT label FROM records WHERE key = ?').get(track).label;
    const added = fileRecord(db, { name, description, track: label, tier: 2, ...(last && { last }),
      ...(kind && kind !== 'task' && { labels: [kind] }),
      ...(before && { before: labels(before) }), ...(after && { after: labels(after) }) }, actor);
    if (added.asked) {
      const q = shownByKey(db, added.asked.key);
      if (q.track !== label || !trackPlacement(q, label, actor.session)) throw new UsageError('Unexpected placement');
      setMeta(db, slot(requestId), { digest, action, id: q.id, key: q.key, question: true, attempt });
      return { id: q.id, action, already: false };
    }
    if (!added.key) throw new UsageError('Task placement needs review');
    ({ id, key } = added);
    if (member(id).key !== key) throw new UsageError('Unexpected task placement');
  } else {
    const item = member(request.task);
    id = item.front.id;
    key = item.key;
    const { name, description, priority, note, addSteps, doneSteps, strikeSteps, covers, sha, at } = request;
    if (action === 'move') {
      // Resolve both ends before changing the graph. Aliases can name the
      // same dependency, even when the request strings are distinct.
      const target = open(item).key;
      const seen = new Set();
      const changes = [];
      for (const field of ['removeAfter','removeBefore','after','before']) {
        const remove = field.startsWith('remove');
        const after = field === 'after' || field === 'removeAfter';
        for (const ref of request[field] ?? []) {
          const other = open(member(ref)).key;
          if (target === other || seen.has(other + ':' + after)) throw new UsageError('Repeated or circular dependency');
          seen.add(other + ':' + after);
          changes.push({ apply: remove ? removeEdge : addEdge,
            task: after ? target : other, on: after ? other : target });
        }
      }
      for (const { apply, task, on } of changes) apply(db, { task, on, reason: note }, actor);
    } else if (action === 'reorder') {
      // Only the order changes. Imported order edges would follow the task, so refuse those.
      open(item);
      const near = open(member((request.before ?? request.after)[0]));
      if (near.key === key) throw new UsageError('Expected another task');
      if (db.stmt(`SELECT 1 FROM depends WHERE reason = 'from import' AND (task = ?1 OR "on" = ?1) LIMIT 1`).get(key))
        throw new UsageError('Reorder would change imported dependencies');
      reorder(db, { task: key, [request.before ? 'before' : 'after']: near.key, reason: note }, actor);
    } else if (action === 'reopen') {
      if (!['done', 'dropped'].includes(item.front.status)) throw new UsageError('Expected a completed or dropped task');
      // The name only confirms the target; reopen never renames.
      if (name !== undefined && name !== item.front.name) throw new UsageError('Task name differs');
      // A reused label reopens only its one live holder, confirmed by a name no
      // other holder carried in its recorded history, so a stale prompt cannot reach it.
      if (!request.task.startsWith('@')) {
        const others = db.stmt(`SELECT key FROM records WHERE label = ?1
          UNION SELECT key FROM labels WHERE label = ?1 AND key IS NOT NULL`).all(request.task).filter(row => row.key !== key);
        const today = dayOf(new Date());
        if (others.length && (name === undefined || item.label !== request.task || isArchived(item.kind, item.front, today) ||
            db.stmt('SELECT 1 FROM labels WHERE label = ? AND key IS NULL').get(request.task) ||
            others.some(row => {
              const other = loadEntry(db, row.key);
              const names = db.stmt("SELECT json_extract(line, '$.name') AS name FROM activity WHERE record = ?").all(row.key);
              return !other || !names.length || other.front.name === name || names.some(n => n.name === name) ||
                (other.label === request.task && !isArchived(other.kind, other.front, today));
            }))) throw new UsageError('Task label reused');
      }
      id = taskUpdate(db, { id: key, status: 'open', note }, actor).edit.id;
    } else if (action === 'reopenSteps') {
      // The board's check done --undo, on an open task only, for settled steps only.
      open(item);
      const steps = itemsOf(db, key);
      if (!request.steps.every(n => steps.some(s => s.n === n && (s.done || s.struck)))) throw new UsageError('Expected done or struck steps');
      for (const n of request.steps) checkItem(db, { task: key, item: n, done: false }, actor);
      if (note) taskUpdate(db, { id: key, note }, actor);
    } else if (action === 'placeSteps') {
      // The board's check move and check add --at. Each place is read here, beside a step
      // number that is never reused, so an order that changed since cannot misplace one.
      open(item);
      let beside = request.beforeStep ?? request.afterStep, offset = request.beforeStep ? 1 : 2;
      const numbers = itemsOf(db, key).map(s => s.n);
      if (![beside, ...request.steps ?? []].every(n => numbers.includes(n))) throw new UsageError('Expected steps on this task');
      for (const entry of request.steps ?? request.addSteps) {
        const place = itemsOf(db, key).filter(s => !request.steps || s.n !== entry).findIndex(s => s.n === beside) + offset;
        beside = request.steps ? entry : addItem(db, { task: key, text: entry, at: place }, actor).n;
        if (request.steps) moveItem(db, { task: key, item: entry, to: place }, actor);
        offset = 2; // The rest follow in the order given.
      }
    } else if (action === 'moveSteps') {
      // Only onto another open task here, so the board never files or asks.
      // No two open tasks share a label, so an open target is unambiguous.
      open(item);
      const onto = open(member(request.onto));
      if (onto.key === key) throw new UsageError('Expected another task');
      taskUpdate(db, { id: key, moveSteps: request.steps.map(check => ({ check, onto: onto.key })) }, actor);
    } else if (action === 'commit') {
      if (!validNote(payload.repo)) throw new UsageError('Expected the paired repository');
      const stats = payload.stats;
      commitLink(db, { task: key, repo: payload.repo, sha, at: stats?.at ?? at, session: actor.session, via: 'message',
        files:stats?.files, added:stats?.added, removed:stats?.removed }, actor);
    } else if (action === 'commitMove') {
      // One commit, already linked here, from one held task to another in the paired repository.
      if (!validNote(payload.repo)) throw new UsageError('Expected the paired repository');
      const from = member(request.from);
      if (from.key === key) throw new UsageError('Expected another task');
      // A review on another track would lose or gain this commit's coverage.
      if (db.stmt(`SELECT 1 FROM covers c WHERE c.task IN (?, ?) AND NOT EXISTS
          (SELECT 1 FROM track_items t WHERE t.track = ? AND t.task = c.review)`).get(from.key, key, track))
        throw new UsageError('Review covers reach beyond the held track');
      commitMove(db, { sha, repo: payload.repo, from: from.key, to: key, reason: note }, actor);
    } else {
      if (['done', 'dropped'].includes(item.front.status)) throw new UsageError('Expected an open task');
      if (action === 'review') reviewCovers(db, { review: key, tasks: [...new Set([...elsewhere(key), ...covers.map(ref => named(ref).key)])] }, actor);
      taskUpdate(db, { id: key, name, description, priority, note,
        ...(action === 'take' && { inHand: true }), ...(action === 'release' && { letGo: true }),
        ...(action === 'complete' && { status: 'done' }),
        ...(action === 'drop' && { status: 'dropped' }),
        ...((addSteps || doneSteps || strikeSteps) && { checks: {
          ...(strikeSteps && { strike: strikeSteps }),
          ...(addSteps && { add: addSteps }), ...(doneSteps && { done: doneSteps }),
        } }) }, actor);
    }
  }
  setMeta(db, slot(requestId), { digest, action, id, key, attempt });
  return { id, action, already: false };
}

// A dispatch is one agent run, including when it both starts and finishes
// between reads. The run itself is the receipt for a lost response. Do not
// reopen a run ended by a task close, a takeover or a later observation.
function trackWorker(db, track, payload, actor) {
  const { id, tasks, how } = payload;
  if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id) ||
      !['running','finished','handed_on','failed'].includes(how))
    throw new UsageError('Invalid worker observation');
  const agentId = trackWorkerId(track, actor.session, id);
  let run = db.stmt('SELECT id, ended FROM runs WHERE agent_id = ? AND session = ?').get(agentId, actor.session);
  if (run?.ended) return { ended: true };
  if (!run) {
    if (!Array.isArray(tasks) || !tasks.length || tasks.length > 5 || new Set(tasks).size !== tasks.length ||
        !tasks.every(isKey)) throw new UsageError('Expected assigned tasks');
    const member = db.stmt('SELECT 1 FROM track_items WHERE track = ? AND task = ?');
    if (tasks.some(key => !member.get(track, key))) throw new UsageError('Expected tasks on the held track');
    const provider = new Map([['claudeAgent','Claude'], ['codex','Codex'], ['antigravity','Antigravity']]).get(payload.driver);
    // An agent is named by its job, the title it was sent with; a reader without one names its provider.
    const title = typeof payload.job === 'string' ? payload.job.replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim().slice(0, 120) : '';
    const opened = openRun(db, { tasks, worker: 'agent', agentId, lives: 't3', job: title || (provider || 'T3') + ' delegate' }, actor);
    if (!opened.opened) throw new UsageError('Worker assignment changed');
    run = { id: opened.run.run };
  } else {
    if (db.stmt(`SELECT 1 FROM run_tasks r WHERE r.run = ? AND NOT EXISTS
        (SELECT 1 FROM track_items t WHERE t.task = r.task AND t.track = ?)`).get(run.id, track))
      throw new UsageError('Worker task moved');
    if (how === 'running') renewRuns(db, { runs: [run.id] }, actor);
  }
  if (how !== 'running') endRun(db, { run: run.id, how }, actor);
  return { ended: how !== 'running' };
}

// The session renews only its own open session runs on the held track. An
// empty list would renew every run of the session, so it is refused.
function trackHeartbeat(db, track, payload, actor) {
  const { runs } = payload;
  if (Object.keys(payload).some(k => k !== 'session' && k !== 'runs') || !Array.isArray(runs) || !runs.length ||
      new Set(runs).size !== runs.length || !runs.every(id => Number.isSafeInteger(id) && id > 0))
    throw new UsageError('Expected distinct run IDs');
  const eligible = new Set(ownerTaskRuns(db, track, actor.session).map(r => r.run));
  if (!runs.every(id => eligible.has(id))) throw new UsageError('Expected open session runs on the held track');
  const { at, woke } = renewRuns(db, { runs }, actor);
  return { renewed: runs.length, at, woke };
}

// Saves the one draft the user pressed. A request ID is spent once per chat and
// bound to its lease, project and exact draft, so only the same press can retry.
function savePanelRecord(db, track, held, leaseSeq, payload, actor) {
  const record = recordProposal(payload.record);
  const { project, projectRepo } = payload;
  const plain = v => typeof v === 'string' && !!v && v === v.trim() && v.length <= 1024 && !/[\x00-\x1f\x7f]/.test(v);
  if (!record || Object.keys(payload).some(k => !['record', 'project', 'projectRepo'].includes(k)) ||
      !plain(project) || !/^(?:[a-z]:)?[\\/]/i.test(project) || (projectRepo !== undefined && !plain(projectRepo)))
    throw new UsageError('Invalid record proposal');
  const session = actor.user;
  const home = projectName(projectRepo ?? project);
  const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
  const slot = 't3.record.' + hash([session, record.requestId]);
  const digest = hash([track, held.since, leaseSeq, projectName(project), home, record]);
  const saved = JSON.parse(getMeta(db, slot));
  if (saved) {
    if (saved.digest !== digest) throw new UsageError('Record request ID already used');
    return { id: saved.id, already: true };
  }
  // The press is the user's. The session only lets the ordinary verbs find the held track.
  const by = { ...actor, session };
  const { kind, title, words, body, files } = record;
  const entry = { title, body, files, projectRepos: [home], session };
  const { id } = kind === 'note' ? noteRecord(db, { id: track, text: body }, by, { reviewed: true })
    : kind === 'decision' ? decide(db, { ...entry, words, confirmed: true }, by, { reviewed: true })
      : createKnowledge(db, { ...entry, type: 'gotcha' }, by);
  setMeta(db, slot, { digest, id });
  return { id, already: false };
}

// A helper names its own answer so it can recognize the row after a lost
// reply. The mark holds for that row alone and proves nothing to a retry.
export function leasedWrite(db, input, actor, opts) {
  const attempt = input?.attempt;
  if (attempt === undefined) return writeLeased(db, input, actor, opts);
  if (typeof attempt !== 'string' || !/^[0-9a-f]{32}$/.test(attempt)) throw new UsageError('Invalid answer attempt');
  return tx(db, () => {
    const result = writeLeased(db, input, actor, opts);
    if (result?.status === 'answered' && !result.already && result.amended !== false) {
      const { seq } = db.stmt(`SELECT seq FROM activity WHERE record = ? AND verb IN ('answer','amend')
        ORDER BY seq DESC LIMIT 1`).get(result.key);
      setMeta(db, 't3.attempt.' + result.key, seq + ':' + attempt);
    }
    return result;
  });
}

// The trusted caller establishes the actor. Nested board verbs join this
// same write transaction and share its concurrency precondition.
function writeLeased(db, input, actor, opts) {
  const { operation, track, payload, handoffKey } = input ?? {};
  const answering = operation === 'answer' || operation === 'answerWithNote';
  const managing = ['drop', 'snooze', 'wake', 'amendChoice'].includes(operation);
  const reviewing = ['answerPanelLook', 'answerPanelReview'].includes(operation);
  const overriding = operation === 'decidePanelOverride';
  const recording = operation === 'savePanelRecord';
  const session = answering || managing || reviewing || overriding || recording || operation === 'approveChoice' ? actor?.user : actor?.session;
  if (!isKey(track) || typeof session !== 'string' || !session.trim() || session !== session.trim() ||
      !payload || typeof payload !== 'object' || Array.isArray(payload))
    throw new UsageError('Expected a track key, actor and payload');
  if (!answering && !managing && !reviewing && !overriding && !recording && payload.session !== session) throw new UsageError('Session mismatch');
  // The user's own press alone: a session or a named author never decides an override.
  if (overriding && (Object.hasOwn(actor, 'session') || Object.hasOwn(actor, 'by') ||
      Object.keys(payload).length !== 3 || !Number.isSafeInteger(payload.request) || payload.request < 1 ||
      typeof payload.revision !== 'string' || !/^[0-9a-f]{64}$/.test(payload.revision) ||
      !['fix', 'scrub', 'keep'].includes(payload.decision))) throw new UsageError('Invalid override decision');
  // A model's own call or a named author never saves a reviewed record.
  if (recording && (Object.hasOwn(actor, 'session') || Object.hasOwn(actor, 'by')))
    throw new UsageError('Only the user saves a reviewed record');
  return tx(db, () => {
    const held = db.stmt('SELECT session, since FROM leases WHERE track = ?').get(track);
    if (operation === 'takeOverPanelTrack') {
      // Only replace the assignment shown at confirmation. The ordinary
      // takeover verb can release a second track, which this press never names.
      if (!held || held.session !== input.holder || held.session === session || held.since !== input.since ||
          !Number.isSafeInteger(input.leaseSeq) || leaseSequence(db, track) !== input.leaseSeq ||
          Object.keys(payload).length !== 1 || trackSummary(db, { track }).state !== 'active' ||
          db.stmt('SELECT 1 FROM leases WHERE session = ?').get(session))
        throw new UsageError('Expected the displayed holder and a free destination session');
      const moved = takeOver(db, { track, session, reason: 'Confirmed in the T3 track panel' }, actor);
      const next = leaseSequence(db, track);
      if (moved.from?.session !== held.session || moved.released || !(next > input.leaseSeq))
        throw new UsageError('Takeover failed');
      return { id: moved.track, leaseSeq: next };
    }
    if (operation === 'startTrack') {
      if (held || payload.track !== track || trackSummary(db, { track }).state !== 'new' ||
          db.stmt('SELECT 1 FROM leases WHERE session = ?').get(session))
        throw new UsageError('Expected an unclaimed new track and a free session');
      return acquireLease(db, { track, session }, actor);
    }
    if (operation === 'releaseReceipt') {
      if (held || payload.track !== track || !isKey(handoffKey)) throw new UsageError('Track unavailable');
      const { handoff } = trackKickoff(db, { track }, actor, opts);
      if (handoff?.key !== handoffKey || handoff.fromSession !== session)
        throw new UsageError('No matching released handoff');
      const proof = releaseProof(db, track, handoff, input.releaseId);
      if (proof.sourceLeaseSeq !== input.leaseSeq) throw new UsageError('Source lease changed');
      return { ...proof, released: true, recovered: true, status: 'waiting', fromSession: session, key: handoffKey };
    }
    const parked = operation === 'resumeParkedWithReceipt';
    if (operation === 'resumeTrack' || operation === 'resumeTrackWithReceipt' || parked) {
      if (held || payload.track !== track || !isKey(handoffKey)) throw new UsageError('Track unavailable');
      if (db.stmt('SELECT 1 FROM leases WHERE session = ?').get(session))
        throw new UsageError('Existing successor lease');
      const { handoff } = trackKickoff(db, { track }, actor, opts);
      if (handoff?.key !== handoffKey || handoff.status !== (parked ? 'parked' : 'waiting') || handoff.fromSession === session ||
          // A parked handoff resumes on a parked track, or on one only its event reopened.
          (parked && (input.releaseId !== undefined || (trackSummary(db, { track }).state !== 'parked' && !wokenByEvent(db, track)))) ||
          // A clean-only helper can echo the summary without checking the edits.
          // One checked folder is enough: the others' edits are told as what differs.
          (handoff.verify?.some(v => v.editSnapshot) && !handoff.verify.some(v => v.editSnapshot === input.checkedEdits)) ||
          !Array.isArray(input.expectedVerify) || !isDeepStrictEqual(handoff.verify, input.expectedVerify))
        throw new UsageError('Handoff changed');
      if (operation === 'resumeTrackWithReceipt' && input.releaseId !== undefined)
        releaseProof(db, track, handoff, input.releaseId);
      // Never forward takeover, splinter, PC overrides or other resume modes.
      const result = resumeTrack(db, { track, session }, actor);
      if (!result.acquired || result.handoff?.key !== handoffKey) throw new UsageError('Cannot resume handoff');
      if (operation === 'resumeTrack') return result;
      return { ...result, ...acquisition(db, track, result.handoff, session) };
    }
    if (held?.session !== session || held.since !== input.since || !Number.isSafeInteger(input.leaseSeq) ||
        leaseSequence(db, track) !== input.leaseSeq) throw new UsageError('Current track lease required');
    if (operation === 'trackTask') return changeTask(db, track, payload, actor);
    if (operation === 'trackWorker') return trackWorker(db, track, payload, actor);
    if (operation === 'trackHeartbeat') return trackHeartbeat(db, track, payload, actor);
    if (recording) return savePanelRecord(db, track, held, input.leaseSeq, payload, actor);
    if (overriding) return panelOverrideDecide(db, track, payload, actor, opts);
    if (operation === 'finishPanelTrack') {
      // Closing releases the lease. Never forward a waiver, a different
      // destination or instructions to drop or move outstanding work.
      if (Object.keys(payload).some(k => k !== 'session' && k !== 'outcome') ||
          typeof payload.outcome !== 'string' || payload.outcome.length > 512)
        throw new UsageError('Invalid track outcome');
      const result = finishTrack(db, { track, session, outcome: payload.outcome.trim() }, actor);
      return { id: result.id, state: result.state };
    }
    if (managing) {
      const { id, shown, note } = payload;
      const waking = operation === 'wake';
      const correcting = operation === 'amendChoice';
      if (!isKey(id) || !Number.isSafeInteger(shown) || shown < 1 ||
          Object.keys(payload).some(k => !['id', 'shown', 'note'].includes(k) && !(correcting && k === 'pick')) ||
          (Object.hasOwn(payload, 'note') && (waking || !validNote(note))) ||
          (operation === 'snooze' && !note)) throw new UsageError('Invalid question action');
      if (!correcting && Object.hasOwn(input, 'quiet')) throw new UsageError('Invalid question action');
      if (!db.stmt("SELECT 1 FROM records WHERE key = ? AND json_extract(fields, '$.track') = ?").get(id, track))
        throw new UsageError('Question changed. Refresh before continuing.');
      if (correcting && input.review !== undefined) return amendReviewed(db, track, payload, input, held, actor, opts);
      if (!waking && !correcting && input.review)
        return applyReviewed(db, track, payload, input, held, actor, opts);
      const q = shownByKey(db, id, opts);
      if ((!correcting && (q.version !== shown || q.status !== (waking ? 'snoozed' : 'open'))) ||
          (!waking && (q.kind !== 'choice' || q.goOption || q.reversal || q.placement || q.labels?.includes('placement') ||
            q.gates?.length || q.revisits?.length || q.reverses?.length)))
        throw new UsageError('Question changed. Refresh before continuing.');
      if (waking) {
        // A sleeping placement wakes only for the session that found its work.
        const label = db.stmt('SELECT label FROM records WHERE key = ?').get(track)?.label;
        if ((q.placement || q.labels?.includes('placement')) && !trackPlacement(q, label, held.session))
          throw new UsageError('Question changed. Refresh before continuing.');
        return wake(db, { id }, actor, opts);
      }
      if (correcting) {
        const { pick } = payload;
        if (typeof pick !== 'string' || !/^[a-f]$/.test(pick) || !q.options.some(o => o.type === pick))
          throw new UsageError('Expected a displayed option');
        return amendOnce(db, track, held, input, q, { id, shown, pick, ...(note !== undefined && { note }) }, actor, opts);
      }
      return changeOpen(db, operation, id, note, actor, opts);
    }
    if (operation === 'resumeReceipt') {
      // Read only. No acquisition, handoff edits, takeovers or messages.
      if (payload.track !== track || !isKey(handoffKey) ||
          !db.stmt('SELECT 1 FROM handoffs WHERE key = ? AND track = ?').get(handoffKey, track))
        throw new UsageError('Unknown track handoff');
      const handoff = readHandoff(db, { id: handoffKey });
      if (!Array.isArray(input.expectedVerify) || !isDeepStrictEqual(handoff.verify, input.expectedVerify))
        throw new UsageError('Handoff changed');
      const receipt = acquisition(db, track, handoff, session);
      // Only this verified transition extends the inbox back to release.
      // Ordinary track history still starts at acquisition.
      if (Number.isSafeInteger(input.answersAfter) && input.answersAfter >= 0)
        receipt.recentAnswers = recentAnswers(db, track, opts, session, input.answersAfter, receipt.releaseSeq);
      return { acquired: true, recovered: true, key: track, track: handoff.track, session, handoff,
        leg: legAfter(handoff.id), ...receipt };
    }
    if ((operation === 'writeHandoff' || operation === 'writeHandoffWithReceipt') && payload.track === track) {
      const label = db.stmt('SELECT label FROM records WHERE key = ?').get(track)?.label;
      if (!Array.isArray(input.expectedQuestions)) throw new UsageError('Expected checkpoint questions');
      for (const ref of input.expectedQuestions) {
        if (!isKey(ref?.key)) throw new UsageError('Invalid checkpoint question');
        const q = shownByKey(db, ref.key, opts);
        if (q.status !== 'open' || q.version !== ref.version || q.track !== label)
          throw new UsageError('Reconcile checkpoint questions');
      }
      const result = writeHandoff(db, payload, actor);
      if (!result.released) throw new UsageError('Lease was not released');
      if (operation === 'writeHandoff') return result;
      // The panel's form shows the user which field is wrong, so it takes the handoff whole or not at all.
      if (input.whole && result.leftOut) throw new UsageError(REFUSED + ': ' + result.leftOut.join('; '));
      // A paired form promises new tasks. The layout can reuse an open name
      // even after the helper checked it. Roll back the entire release here.
      for (const step of result.laidOut ?? []) {
        const inputStep = payload.leftovers[step.step - 1];
        if (inputStep.tier === 2 && inputStep.task === undefined && step.created === false)
          throw new UsageError(REFUSED + ': leftovers step ' + step.step + ' names an open task');
      }
      if (input.releaseId !== undefined) {
        const proof = releaseProof(db, track, result, input.releaseId, true);
        if (proof.sourceLeaseSeq !== input.leaseSeq) throw new UsageError('Source lease changed');
        return { ...result, ...proof };
      }
      const releaseSeq = leaseSequence(db, track);
      if (!Number.isSafeInteger(releaseSeq) || releaseSeq <= input.leaseSeq)
        throw new UsageError('Unconfirmed handoff release');
      return { ...result, sourceTrack: track, sourceLeaseSeq: input.leaseSeq, releaseSeq };
    }
    if (reviewing) return applyReviewed(db, track, payload, input, held, actor, opts ?? {});
    const filing = ['register', 'registerGated', 'registerReferenced'].includes(operation);
    if (filing && (operation === 'registerReferenced' || payload.revisits || payload.cites || payload.reversal)) {
      const refs = trackReferences(payload);
      if (operation !== 'registerReferenced' || !refs) throw new UsageError('Invalid earlier decisions');
      for (const id of refs) {
        const prior = theQuestion(db, id, { ruling: true });
        if (!prior || prior.front.track !== track || prior.front.status !== 'answered' || (/^Q\d+$/.test(id) && prior.front.id !== id))
          throw new UsageError('Earlier decisions must be answered on the held track');
      }
    }
    if (filing && (operation === 'registerGated' || payload.gates?.length)) {
      const { gates } = payload;
      if (!Array.isArray(gates) || !gates.length || gates.length > 32 || new Set(gates).size !== gates.length)
        throw new UsageError('Expected waiting tasks');
      for (const id of gates) {
        if (typeof id !== 'string' || !/^T-[1-9]\d{0,8}$/.test(id)) throw new UsageError('Invalid task');
        const task = theRecord(db, id, { kinds: ['task'] });
        if (!task || ['done','dropped'].includes(task.front.status) ||
            !db.stmt('SELECT 1 FROM track_items WHERE track = ? AND task = ?').get(track, task.key))
          throw new UsageError('Waiting tasks must be open on the held track');
      }
    }
    if (filing) {
      return register(db, { ...payload, track }, actor, { ...opts, strict: true, inherit: true });
    }
    if (operation === 'approveChoice') {
      const fields = ['kind', 'session', 'name', 'ask', 'blocking', 'because', 'pick', 'options', 'projectRepo', 'project'];
      if (payload.kind !== 'choice' || Object.keys(payload).some(name => !fields.includes(name)))
        throw new UsageError('Expected an ungated choice');
      return register(db, { ...payload, track }, { ...actor, user: session }, { ...opts, strict: true, inherit: true });
    }
    if (answering && isKey(payload.id)) {
      const { id, pick, shown } = payload;
      const q = shownByKey(db, id, opts);
      const label = db.stmt('SELECT label FROM records WHERE key = ?').get(track)?.label;
      if (!label || q.track !== label || q.kind !== 'choice' || !Number.isSafeInteger(shown) || shown < 1 ||
          !q.options.some(option => option.type === pick)) throw new UsageError('Invalid track choice');
      // The ordinary answer verb only checks rewording for a shown version.
      // A panel also needs the exact open revision and no task gates at
      // commit. An answered row can still confirm a matching retry below.
      if (q.goOption || q.reversal || q.revisits?.length || q.reverses?.length ||
          (q.gates !== undefined && (!Array.isArray(q.gates) || q.gates.length)) ||
          (q.status === 'answered' ? shown > q.version : q.status !== 'open' || shown !== q.version))
        throw new UsageError(q.reworded?.version > shown ? 'Track choice was reworded. Refresh before answering.'
          : 'Track choice changed. Refresh before answering.');
      // Older servers reject this operation instead of silently dropping a user's note.
      if (operation === 'answerWithNote') {
        const { note } = payload;
        if (!validNote(note)) throw new UsageError('Invalid answer note');
        return answer(db, { id, pick, shown, note }, actor, quietOpts(db, q, input.quiet, opts));
      }
      if (Object.hasOwn(payload, 'note')) throw new UsageError('Use answerWithNote for notes');
      return answer(db, { id, pick, shown }, actor, quietOpts(db, q, input.quiet, opts));
    }
    throw new UsageError('Unsupported leased write');
  });
}
