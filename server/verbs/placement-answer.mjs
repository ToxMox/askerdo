/* The answer side of the placement rule:
   the user's press on a placement question creates the task, as the session that filed it,
   inside the answer's own transaction, with no model turn. */
import { KEY_ORDERS, actorOf, addNote, byOf, guardHeadings, logVerb } from '../records.mjs';
import { UsageError, resolveRecord } from './labels.mjs';
import { TrackRefusal, addEdge, addItem, bumpVersion, headOf, itemsOf, loadRecord, logLine, pathBetween, removeEdge, strikeItem, writeFront } from './graph.mjs';
import { editRecord, fileRecord } from './work.mjs';
import { dropTrack, putFirst, putOnTrack, readyBefore } from './tracks.mjs';
import { endTask } from './ending.mjs';
import { startedBy } from './work.mjs';
import { APPROVED, PLACEMENT_LABEL, pressTable } from './placement-seam.mjs';
import { placedWhere, seat } from './placement-spot.mjs';

const ENDED_TASK = ['done', 'dropped'];
const CLOSED_TRACK = ['done', 'dropped', 'folded'];
const DRAFT_KEYS = ['name', 'description', 'intent', 'priority', 'labels'];
const ASKED_KEYS = ['tier', 'track', 'workstream', 'newTrack', 'unparkWhen', 'wake', 'unplaced', 'last', 'whyElsewhere', 'after', 'before', 'onto'];

export const isPlacement = (front) => Boolean(front && front.placement && typeof front.placement === 'object'
  && Array.isArray(front.labels) && front.labels.some((l) => String(l).toLowerCase() === PLACEMENT_LABEL));

const idList = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]).map((s) => String(s).trim()).filter(Boolean);
const given = (v) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length);

function openTask(db, ref) {
  const e = resolveRecord(db, ref, { kinds: ['task'] });
  return e && !ENDED_TASK.includes(e.front.status) ? e.label : null;
}

/* The pressed place with closed tasks left out, or why nothing is left to place it at (the stale place). */
function livePlace(db, place) {
  const out = { ...place };
  if (given(place.track)) {
    const t = resolveRecord(db, String(place.track), { kinds: ['track'] });
    if (!t) return { why: 'track ' + place.track + ' is gone' };
    if (CLOSED_TRACK.includes(t.front.status)) return { why: t.label + ' is ' + t.front.status };
    out.track = t.label;
  }
  for (const k of ['before', 'after']) if (given(place[k])) out[k] = idList(place[k]).map((r) => openTask(db, r)).filter(Boolean);
  if (idList(place.before).length && !out.before.length) return { why: 'no open task is left to wait on it (' + idList(place.before).join(', ') + ' closed)' };
  return { place: out };
}

/* A filing's refusal rolls back only the creation: the answer stands and the outcome is stale. */
function attempt(db, fn) {
  db.exec('SAVEPOINT placement_answer');
  try {
    const out = fn();
    db.exec('RELEASE placement_answer');
    return { out };
  } catch (e) {
    db.exec('ROLLBACK TO placement_answer');
    db.exec('RELEASE placement_answer');
    if (e instanceof UsageError || e instanceof TrackRefusal || (e && e.name === 'UsageError')) return { why: e.message };
    throw e;
  }
}

/* Where the task sits now, by labels: its track, the open tasks waiting on it and the ones it waits on. */
function placeOf(db, key) {
  const label = (k) => (db.stmt('SELECT label FROM records WHERE key = ?').get(k) || {}).label || k;
  const row = db.stmt('SELECT track FROM track_items WHERE task = ?').get(key);
  const before = db.stmt('SELECT task FROM depends WHERE "on" = ?').all(key).map((r) => label(r.task));
  const after = db.stmt('SELECT "on" FROM depends WHERE task = ?').all(key).map((r) => label(r.on));
  return { track: row ? label(row.track) : null, before, after };
}

function create(db, q, p, place, filer) {
  const approved = { [APPROVED]: q.front.id };
  /* a step asked onto another track's task becomes a step of that task */
  if (given(place.onto)) {
    const t = resolveRecord(db, String(place.onto), { kinds: ['task'] });
    if (!t || ENDED_TASK.includes(t.front.status)) throw new UsageError(place.onto + ' is no longer an open task');
    return { id: t.key, undo: { how: 'step', task: t.key, step: addItem(db, { task: t.key, text: (p.draft || {}).name }, filer).n } };
  }
  if (given(p.task)) {
    const was = seatOf(db, resolveRecord(db, String(p.task), { kinds: ['task'] }).key);
    const r = editRecord(db, { id: p.task, ...place, ...approved }, filer);
    return { id: r.id, undo: { how: 'moved', was } };
  }
  const d = p.draft || {};
  const draft = Object.fromEntries(DRAFT_KEYS.filter((k) => given(d[k])).map((k) => [k, d[k]]));
  const r = fileRecord(db, { ...draft, ...place, ...approved }, filer);
  if (given(d.runBy)) editRecord(db, { id: r.id, runBy: d.runBy }, filer);
  return { id: r.id, undo: { how: 'new' } };
}

/* ---- an answer taken back ---- */

const JOINED = 'filed to wait on this work, once placed';
const edgesOf = (db, key) => db.stmt('SELECT task, "on", reason, added FROM depends WHERE task = ?1 OR "on" = ?1').all(key).map((e) => ({ ...e }));
const orderOf = (db, track) => db.stmt('SELECT task FROM track_items WHERE track = ? ORDER BY position').all(track).map((r) => r.task);

/* Where a task sits before a press moves it, for its way back. `placed`, its edges right after the press, tells the
   press's own from those others made since, which stay. */
function seatOf(db, key) {
  const f = loadRecord(db, key).fields;
  const row = db.stmt('SELECT track FROM track_items WHERE task = ?').get(key);
  const list = row ? orderOf(db, row.track) : [];
  return { track: row ? row.track : null, next: list[list.indexOf(key) + 1] || null, edges: edgesOf(db, key),
    ...Object.fromEntries(['workstream', 'wake', 'unplaced'].filter((k) => f[k] !== undefined).map((k) => [k, f[k]])) };
}

function seatBack(db, key, was, c, note) {
  const by = { by: c.by, pc: c.pc, now: c.now };
  const same = (a) => (b) => a.task === b.task && a.on === b.on;
  const placed = was.placed || [];
  for (const e of edgesOf(db, key).filter((x) => placed.some(same(x)) && !was.edges.some(same(x)))) removeEdge(db, { task: e.task, on: e.on, reason: note }, by);
  const now = (db.stmt('SELECT track FROM track_items WHERE task = ?').get(key) || {}).track || null;
  if (was.track) {
    if (now !== was.track) putOnTrack(db, loadRecord(db, key), loadRecord(db, was.track), c, note);
    const list = orderOf(db, was.track).filter((k) => k !== key);
    list.splice(list.includes(was.next) ? list.indexOf(was.next) : list.length, 0, key);
    list.forEach((k, i) => db.stmt('UPDATE track_items SET position = ? WHERE track = ? AND task = ?').run(i + 1, was.track, k));
    bumpVersion(db, was.track);
  } else if (now) {
    db.stmt('DELETE FROM track_items WHERE task = ?').run(key);
    bumpVersion(db, now);
  }
  const rec = loadRecord(db, key);
  const diff = writeFront(db, rec, { workstream: was.workstream, wake: was.wake, unplaced: was.unplaced, updated: c.at }, KEY_ORDERS.task);
  delete diff.wake;
  logLine(db, { at: c.at, verb: 'edit', kind: 'task', rec: headOf(rec), changes: { ...diff, ...(!was.track && now ? { track: [now, null] } : {}) }, by: c.by, pc: c.pc, note });
  for (const e of was.edges.filter((x) => !placed.some(same(x)) && !edgesOf(db, key).some(same(x)))) attempt(db, () => addEdge(db, { task: e.task, on: e.on, reason: e.reason }, by));
}

/* What makes an answer's work too far along to take back, in words; null while nobody has touched it. */
function begunSince(db, q, u, e) {
  const from = Date.parse(q.front.answered);
  if (ENDED_TASK.includes(e.front.status)) return e.label + ' is ' + e.front.status;
  if (u.how === 'step') {
    const s = itemsOf(db, e.key).find((x) => x.n === u.step);
    return !s ? 'its step is gone from ' + e.label : s.done ? 'step ' + s.n + ' of ' + e.label + ' is settled' : null;
  }
  const said = u.how === 'new' ? startedBy(db, e) : null;
  if (said) return e.label + ' has begun: ' + said;
  if (db.stmt('SELECT r.started FROM run_tasks rt JOIN runs r ON r.id = rt.run WHERE rt.task = ?').all(e.key).some((r) => Date.parse(r.started) >= from)
    || itemsOf(db, e.key).some((s) => s.done && Date.parse(s.doneAt) >= from)) return 'work on ' + e.label + ' has begun since';
  const track = (db.stmt('SELECT track FROM track_items WHERE task = ?').get(e.key) || {}).track || null;
  if (u.track !== undefined && track !== u.track) return e.label + ' was moved since';
  return null;
}

/* undoPlaced(db, q, c): what the answer filed, taken back: a new task is dropped, a moved one goes back, a step is
   struck. Refused in words once work on it has begun. Answers with what was taken back, or null when it filed nothing. */
export function undoPlaced(db, q, c) {
  const p = q.front.placement;
  if (!given(p.created)) return null;
  const by = byOf(c.actor);
  const u = p.undo;
  const e = resolveRecord(db, u ? u.task : p.created, { kinds: ['task'] });
  const why = !u || !e ? p.created + ' was filed before an answer could be taken back' : given(p.noteFiled) ? 'its note filed ' + p.noteFiled + ' too' : begunSince(db, q, u, e);
  if (why) throw new UsageError(q.front.id + ' stays answered: ' + why + '. Move or drop ' + (e ? e.label : p.created) + ' itself instead. Nothing was written');
  const note = 'the user took back the answer to ' + q.front.id;
  const ctx = { ...actorOf({ by, pc: c.pc, now: c.now }), at: c.at, now: c.now };
  if (u.how === 'step') strikeItem(db, { task: e.key, item: u.step, why: note }, { by, pc: c.pc, now: c.now });
  else if (u.how === 'moved') seatBack(db, e.key, u.was, ctx, note);
  else {
    for (const x of edgesOf(db, e.key).filter((d) => d.on === e.key && d.reason === JOINED)) removeEdge(db, { task: x.task, on: x.on, reason: note }, { by, pc: c.pc, now: c.now });
    endTask(db, loadRecord(db, e.key), 'dropped', ctx, { changes: { updated: c.at }, note });
  }
  /* the track the filing made goes with it, unless something else sits there now */
  const line = u.newTrack ? loadRecord(db, u.newTrack) : null;
  if (line && ['open', 'parked'].includes(line.fields.status) && orderOf(db, line.key).every((k) => k === e.key)
    && !db.stmt('SELECT 1 FROM leases WHERE track = ?').get(line.key)) dropTrack(db, { track: line.key, reason: note }, { by, pc: c.pc, now: c.now });
  return { id: e.label, how: u.how };
}

/* ready now goes first among its track's ready work: the ready press, a ready-now here, and a place asked on the held
   track at tier 2 with no last or wake (a question asked under the older rule, worded ready now); whether it did */
function readyFirst(db, p, outcome, id) {
  const a = p.asked || {};
  const now = outcome === 'ready' || (outcome === 'here' && Boolean((p.here || {}).ready))
    || (outcome === 'asked' && Number(a.tier) === 2 && given(a.track) && String(a.track) === String(p.track) && !given(a.last) && !given(a.wake) && !given(a.unparkWhen) && !given(a.onto));
  const e = now ? resolveRecord(db, id, { kinds: ['task'] }) : null;
  const row = e ? db.stmt('SELECT track FROM track_items WHERE task = ?').get(e.key) : null;
  if (row) putFirst(db, row.track, [e.key]);
  return Boolean(row);
}

/* The place a press files at, as the question stored it. Ready now waits on nothing, before the review the card
   named, so a closed review is stale; a question stored before that (ready: true) reads the review now. */
function sentOf(db, p, outcome) {
  const ready = () => (p.ready && typeof p.ready === 'object' ? (given(p.ready.before) ? { before: p.ready.before } : {}) : readyBefore(db, p.track, p.task));
  return outcome === 'here' ? { track: p.track, before: (p.here || {}).before, after: (p.here || {}).after }
    : outcome === 'ready' ? { track: p.track, ...ready() }
      : Object.fromEntries(ASKED_KEYS.filter((k) => given((p.asked || {})[k])).map((k) => [k, p.asked[k]]));
}

/* Files the work at a place and puts it at its spot in the track's order: { id, first, undo }. The question's own
   words come from the same call, read and undone (placement-spot.mjs rehearse). */
function fileAt(db, q, p, outcome, place, filer) {
  const { id, undo } = create(db, q, p, place, filer);
  const first = readyFirst(db, p, outcome, id);
  const e = given(place.onto) || first ? null : resolveRecord(db, id, { kinds: ['task'] });
  if (e) seat(db, e.key);
  return { id, first, undo };
}
export function wouldFile(db, p, outcome, filer) {
  const live = livePlace(db, sentOf(db, p, outcome));
  return live.why ? null : fileAt(db, { front: { id: 'the question' } }, p, outcome, live.place, filer);
}

/* The open steps filed while this work was still asked about now wait on it; one it already reaches stays free. */
export function joinWaiters(db, waiters, madeId, by) {
  const made = resolveRecord(db, madeId, { kinds: ['task'] });
  for (const id of waiters || []) {
    const t = resolveRecord(db, id, { kinds: ['task'] });
    if (t && !ENDED_TASK.includes(t.front.status) && t.key !== made.key && !pathBetween(db, made.key, t.key)) addEdge(db, { task: id, on: madeId, reason: JOINED }, { by });
  }
}

/* The filing a placement answer's note names (talkOf's settled talk): at the place that answer settled,
   whatever place the call names, once per note. `file(input)` files or moves it as the caller's verb does. */
const OFF_KEYS = [...ASKED_KEYS, 'unplaced', 'here', 'question', 'words', 'ladder', 'whyMark'];
export function fileAtSettled(db, talk, input, file, actor) {
  const q = loadRecord(db, talk.key);
  const p = q.fields.placement;
  const live = livePlace(db, p.settled);
  if (live.why) throw new TrackRefusal(talk.id + ' settled a place that is gone (' + live.why + '): place the work its note names as any found work');
  const rest = Object.fromEntries(Object.entries(input || {}).filter(([k]) => !OFF_KEYS.includes(k)));
  let id;
  let out;
  if (given(live.place.onto)) {
    const t = resolveRecord(db, String(live.place.onto), { kinds: ['task'] });
    if (!t || ENDED_TASK.includes(t.front.status) || !given(rest.name)) throw new TrackRefusal(talk.id + ' settled a step onto ' + live.place.onto + ', which takes new work by name while that task is open');
    out = { ...addItem(db, { task: t.key, text: rest.name }, actor), id: t.label };
    id = t.label;
  } else {
    out = file({ ...rest, ...live.place, [APPROVED]: q.fields.id });
    id = out.id;
  }
  const e = resolveRecord(db, id, { kinds: ['task'] });
  writeFront(db, q, { placement: { ...p, noteFiled: id } }, KEY_ORDERS.question);
  const c = actorOf(actor);
  addNote(db, e.key, { at: c.at, actor: c.by, body: guardHeadings('Filed at the place ' + talk.id + ' settled, as its answer\'s note asked: "' + p.note + '"') });
  return { ...out, settledBy: talk.id };
}

/* What a session hears for a placement question it tried to settle. */
export function userAnswersIt(id) {
  const n = String(id).replace(/^Q/, '');
  return id + ' asks the user where found work goes, so only the user answers it: by pressing its card or the band, or typing its token ('
    + n + 'a, ' + n + 'b and on) in a message';
}

/* The task is filed as the asking session, so from its own PC: a local server reads a session's
   rows for where it runs, and the presser's device would stop that session's inbox. */
function askerPc(db, session, front) {
  const last = db.stmt('SELECT pc FROM activity WHERE actor = ? AND pc IS NOT NULL ORDER BY seq DESC LIMIT 1').get('session:' + session);
  return (last && last.pc) || front.pc || null;
}

/* placementAnswered(db, q, answer, c): q the loaded question (its front), answer { pick, note, line,
   amend, drop }, c { at, actor, pc, now }. Null for any other question; else it sets the front's
   placement outcome (and created) and returns { outcome, created?, why?, changes } for the answer's row. */
export function placementAnswered(db, q, answer, c) {
  const front = q.front;
  if (!isPlacement(front)) return null;
  const p = front.placement;
  /* only the user's own act answers it, the user mark or a call naming no session */
  if (/^session:/.test(byOf(c.actor))) throw new UsageError(userAnswersIt(front.id) + '; nothing was written');
  if (given(p.created)) {
    throw new UsageError(front.id + ' already created ' + p.created + ', so that task exists and a changed answer cannot take it back: undo the answer first, or move or drop '
      + p.created + ' itself (task edit, or task update --status dropped)'
      + (given(p.note) && !given(p.noteFiled) ? '; the work its note names is filed by the session with question ' + front.id + ', once, at that place' : ''));
  }
  const pick = answer.drop ? null : answer.pick ? String(answer.pick).trim() : null;
  const table = pressTable(p);
  /* a habitual letter the question lacks (d on three rows) is refused, never read as talk */
  if (pick && !table[pick]) throw new UsageError(front.id + ' has no option ' + pick + ': answer one of ' + Object.keys(table).join(', ') + ', or drop it; nothing was written');
  const words = String(answer.words ?? '').replace(/\s+/g, ' ').trim();
  let outcome = answer.drop ? 'drop' : table[pick] || 'talk';
  let made = null;
  let undo = null;
  let why = null;
  let settled = null;
  if (outcome === 'here' || outcome === 'asked' || outcome === 'ready') {
    const sent = sentOf(db, p, outcome);
    settled = sent;
    const live = livePlace(db, sent);
    const seq = db.stmt('SELECT coalesce(max(seq), 0) AS n FROM activity').get().n;
    const filer = { session: p.session, pc: askerPc(db, p.session, front), now: c.now };
    const tried = live.why ? live : attempt(db, () => fileAt(db, q, p, outcome, live.place, filer));
    if (tried.why) {
      why = tried.why;
      outcome = 'stale';
    } else {
      const e = resolveRecord(db, tried.out.id, { kinds: ['task'] });
      joinWaiters(db, p.waiters, e.label, byOf(c.actor));
      const where = placedWhere(db, e.key, p.track, tried.out.first);
      made = { id: e.label, ...placeOf(db, e.key), ...(where ? { where } : {}) };
      const track = (db.stmt('SELECT track FROM track_items WHERE task = ?').get(e.key) || {}).track || null;
      const fresh = track && db.stmt("SELECT 1 FROM activity WHERE record = ? AND verb = 'create' AND seq > ?").get(track, seq);
      const { was } = tried.out.undo;
      undo = { ...tried.out.undo, ...(was ? { was: { ...was, placed: edgesOf(db, e.key) } } : {}), task: e.key, track, ...(fresh ? { newTrack: track } : {}) };
      const text = front.id + ' (' + front.name + ') was answered: ' + (answer.line || pick) + (words ? ' (in the user\'s words: "' + words + '")' : '') + ' ' + e.label
        + ' was ' + (given(p.task) ? 'placed' : 'created') + ' by that press, as the session that found it filed it'
        + (where ? ', on ' + where : '') + '.';
      addNote(db, e.key, { at: c.at, actor: byOf(c.actor), body: guardHeadings(text) });
      logVerb(db, { ts: c.at, verb: 'note', kind: 'task', id: e.label, key: e.key, name: e.front.name, changes: {}, by: byOf(c.actor), pc: c.pc, note: text });
    }
  }
  /* the place pressed and the answer's note stay, so work the note names files there once (fileAtSettled) */
  const noted = made && given(answer.note) && String(answer.note).trim() ? { settled, note: String(answer.note).trim() } : {};
  front.placement = { ...p, outcome, ...(made ? { created: made.id, undo } : {}), ...noted, ...(words ? { words } : {}) };
  return {
    outcome, ...(made ? { created: made } : {}), ...(why ? { why } : {}),
    changes: { outcome: [p.outcome || null, outcome], ...(words ? { words: [null, words] } : {}), ...(made ? { created: [null, made] } : {}), ...(why ? { why: [null, why] } : {}) },
  };
}
