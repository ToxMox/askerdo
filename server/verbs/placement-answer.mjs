/* The answer side of the placement rule:
   the user's press on a placement question creates the task, as the session that filed it,
   inside the answer's own transaction, with no model turn. */
import { KEY_ORDERS, actorOf, addNote, byOf, guardHeadings, logVerb } from '../records.mjs';
import { UsageError, resolveRecord } from './labels.mjs';
import { TrackRefusal, addEdge, addItem, loadRecord, pathBetween, writeFront } from './graph.mjs';
import { editRecord, fileRecord } from './work.mjs';
import { putFirst, readyBefore } from './tracks.mjs';
import { APPROVED, PLACEMENT_LABEL, pressTable } from './placement-seam.mjs';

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
    addItem(db, { task: t.key, text: (p.draft || {}).name }, filer);
    return t.key;
  }
  if (given(p.task)) {
    const r = editRecord(db, { id: p.task, ...place, ...approved }, filer);
    return r.id;
  }
  const d = p.draft || {};
  const draft = Object.fromEntries(DRAFT_KEYS.filter((k) => given(d[k])).map((k) => [k, d[k]]));
  const r = fileRecord(db, { ...draft, ...place, ...approved }, filer);
  if (given(d.runBy)) editRecord(db, { id: r.id, runBy: d.runBy }, filer);
  return r.id;
}

/* ready now goes first among its track's ready work: the ready press, a ready-now here, and a place asked on the held
   track at tier 2 with no last or wake (a question asked under the older rule, worded ready now); the id back */
function readyFirst(db, p, outcome, id) {
  const a = p.asked || {};
  const now = outcome === 'ready' || (outcome === 'here' && Boolean((p.here || {}).ready))
    || (outcome === 'asked' && Number(a.tier) === 2 && given(a.track) && String(a.track) === String(p.track) && !given(a.last) && !given(a.wake) && !given(a.unparkWhen) && !given(a.onto));
  const e = now ? resolveRecord(db, id, { kinds: ['task'] }) : null;
  const row = e ? db.stmt('SELECT track FROM track_items WHERE task = ?').get(e.key) : null;
  if (row) putFirst(db, row.track, [e.key]);
  return id;
}

/* The open steps filed while this work was still asked about now wait on it; one it already reaches stays free. */
export function joinWaiters(db, waiters, madeId, by) {
  const made = resolveRecord(db, madeId, { kinds: ['task'] });
  for (const id of waiters || []) {
    const t = resolveRecord(db, id, { kinds: ['task'] });
    if (t && !ENDED_TASK.includes(t.front.status) && t.key !== made.key && !pathBetween(db, made.key, t.key)) addEdge(db, { task: id, on: madeId, reason: 'filed to wait on this work, once placed' }, { by });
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
    throw new UsageError(front.id + ' already created ' + p.created + ', so that task exists and a changed answer cannot take it back: move or drop '
      + p.created + ' itself (task edit, or task update --status dropped)'
      + (given(p.note) && !given(p.noteFiled) ? '; the work its note names is filed by the session with question ' + front.id + ', once, at that place' : ''));
  }
  const pick = answer.drop ? null : answer.pick ? String(answer.pick).trim() : null;
  const table = pressTable(p);
  /* a habitual letter the question lacks (d on three rows) is refused, never read as talk */
  if (pick && !table[pick]) throw new UsageError(front.id + ' has no option ' + pick + ': answer one of ' + Object.keys(table).join(', ') + ', or drop it; nothing was written');
  let outcome = answer.drop ? 'drop' : table[pick] || 'talk';
  let made = null;
  let why = null;
  let sentOf = null;
  if (outcome === 'here' || outcome === 'asked' || outcome === 'ready') {
    /* ready now waits on nothing, before the review the card named, so a closed review is stale;
       a question stored before that (ready: true) reads the review now */
    const ready = () => (p.ready && typeof p.ready === 'object' ? (given(p.ready.before) ? { before: p.ready.before } : {}) : readyBefore(db, p.track, p.task));
    const sent = outcome === 'here'
      ? { track: p.track, before: (p.here || {}).before, after: (p.here || {}).after }
      : outcome === 'ready' ? { track: p.track, ...ready() }
        : Object.fromEntries(ASKED_KEYS.filter((k) => given((p.asked || {})[k])).map((k) => [k, p.asked[k]]));
    sentOf = sent;
    const live = livePlace(db, sent);
    const filer = { session: p.session, pc: askerPc(db, p.session, front), now: c.now };
    const tried = live.why ? live : attempt(db, () => readyFirst(db, p, outcome, create(db, q, p, live.place, filer)));
    if (tried.why) {
      why = tried.why;
      outcome = 'stale';
    } else {
      const e = resolveRecord(db, tried.out, { kinds: ['task'] });
      joinWaiters(db, p.waiters, e.label, byOf(c.actor));
      made = { id: e.label, ...placeOf(db, e.key) };
      const text = front.id + ' (' + front.name + ') was answered: ' + (answer.line || pick) + ' ' + e.label
        + ' was ' + (given(p.task) ? 'placed' : 'created') + ' by that press, as the session that found it filed it'
        + (made.track ? ', on ' + made.track : '') + (made.after.length ? ' after ' + made.after.join(', ') : '') + (made.before.length ? ' before ' + made.before.join(', ') : '') + '.';
      addNote(db, e.key, { at: c.at, actor: byOf(c.actor), body: guardHeadings(text) });
      logVerb(db, { ts: c.at, verb: 'note', kind: 'task', id: e.label, key: e.key, name: e.front.name, changes: {}, by: byOf(c.actor), pc: c.pc, note: text });
    }
  }
  /* the place pressed and the answer's note stay, so work the note names files there once (fileAtSettled) */
  const noted = made && given(answer.note) && String(answer.note).trim() ? { settled: sentOf, note: String(answer.note).trim() } : {};
  front.placement = { ...p, outcome, ...(made ? { created: made.id } : {}), ...noted };
  return {
    outcome, ...(made ? { created: made } : {}), ...(why ? { why } : {}),
    changes: { outcome: [p.outcome || null, outcome], ...(made ? { created: [null, made] } : {}), ...(why ? { why: [null, why] } : {}) },
  };
}
