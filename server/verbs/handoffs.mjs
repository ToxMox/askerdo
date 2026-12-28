/* Handoffs on tracks: a handoff is a
   checkpoint TR-n.m on its track. Writing one supersedes the live one before it
   and lets the session's lease go, so the track reads waiting (or parked);
   resuming takes the lease back and marks it resumed. The board keeps only each
   repo's verify-first summary: the loose-file, worktree and branch lists stay on the PC. */
import { createHash } from 'node:crypto';
import { tx, readTx } from '../db.mjs';
import { actorOf, clockOf, getMeta, isFullStamp, kebab, logVerb, mintKey, pcOfCall, putHandoff, setMeta, stampDay, unguardHeadings } from '../records.mjs';
import { TrackRefusal, addEdge, keyOf, loadRecord, readOf, recordOf, trackGraph } from './graph.mjs';
import { editRecord } from './work.mjs';
import { alsoNamed, labelNamed, resolveLabel, resolveRecord } from './labels.mjs';
import {
  CHAIN_NO, LAID, NEWEST_FIRST, acquireLease, chainOf, holderPlain, isStalled, layOut, noHandoff, openLeaves, parkTrack, projectInbox, quietSince, releaseLease, splinter, stateOf, takeOver, unparkOf, MOVES,
} from './tracks.mjs';
import { CLI, UNTAKEN_MAX, ageText, checkpointOf, goalNote, growthLines, kickoffInput, kickoffText, mentions, untakenTracks, workstreamHead } from './kickoff.mjs';
import { closedAfter, filedAfter, foundWork, handoffSeq, inboxOffers } from './found.mjs';
import { reviewHead, trackReview, widens } from './coverage.mjs';
import { handKeys, letGoHand, noteRecord, restateGoal } from './work.mjs';
import { applyOps, cutLines, opsProblems, reviewStep, staleToolsLine, stateProblems, waitingOf, whereProblems, withoutStep } from '../handoff-text.mjs';
import { layLeftovers } from './leftovers.mjs';
import { workersOf } from './runs.mjs';
import { unparkWhenOf } from './upkeep.mjs';
import { boardVersion } from '../version.mjs';
import { legAfter } from '../session-name.mjs';

/* Today's budgets (lib/handoff-payload.mjs). A focus, state or whereWeWere over its
   budget is stored as sent and the PC's result asks for a patch; the request body bounds them. */
export const FOCUS_MAX = 400;
export const LINE_MAX = 400;
export const STATE_BYTES = 10240;
export const WHERE_BYTES = 4096;
export const GOAL_MAX = 600;
const LIVE = ['waiting', 'parked'];
const CLOSED = ['done', 'dropped', 'folded'];
/* inHand: the session's tasks in hand at the handoff, as keys, newest first */
/* silentInHand: those of them with nothing written on them that leg */
export const HANDOFF_KEYS = Object.freeze(['id', 'key', 'track', 'pc', 'status', 'focus', 'waitingOnUser', 'rulings', 'fromSession', 'inHand', 'silentInHand',
  'depthAtHandoff', 'growth', 'chain', 'parkReason', 'nextPc', 'resumedBy', 'resumed', 'supersededBy', 'created', 'updated', 'goal', 'goalWas']);
/* the summary a repo carries on the board; files and snapshots are refused */
/* remote: the repo's shared name, so a PC that holds it at another path finds it */
const VERIFY_KEYS = ['path', 'remote', 'branch', 'worktree', 'commit', 'ok', 'problems', 'editSnapshot'];

/* blank lines and the end trimmed, never a line's leading space: the PC's heading guard is one */
const NL = String.fromCharCode(10);
export const edgeTrim = (s) => { const ls = String(s).trimEnd().split(NL); while (ls.length && !ls[0].trim()) ls.shift(); return ls.join(NL); };
const text = (v) => typeof v === 'string' && v.trim() !== '';
const oneLine = (v) => text(v) && !/[\r\n]/.test(v) && v.trim().length <= LINE_MAX;

/* "R3: text" or "R3 (registered Q61): text", and back (lib/handoff-payload.mjs). */
export const rulingLine = (r) => r.id + (r.registered ? ' (registered ' + r.registered + ')' : '') + ': ' + r.text;
export function parseRuling(line) {
  const m = /^(R[1-9]\d{0,5})(?: \(registered ([^()]*)\))?: ([\s\S]*)$/.exec(String(line || ''));
  return m ? { id: m[1], text: m[3], ...(m[2] ? { registered: m[2] } : {}) } : null;
}

function ordered(fields) {
  const out = {};
  for (const k of HANDOFF_KEYS) if (fields[k] !== undefined && fields[k] !== null && fields[k] !== '') out[k] = fields[k];
  return out;
}

function checkVerify(list) {
  if (!Array.isArray(list) || !list.length) throw new TrackRefusal('a handoff needs its verify-first summary: one entry per repo with its path');
  return list.map((e, i) => {
    const at = 'verify[' + i + ']';
    if (!e || typeof e !== 'object' || Array.isArray(e)) throw new TrackRefusal(at + ' must be an object');
    for (const k of Object.keys(e)) {
      if (!VERIFY_KEYS.includes(k)) throw new TrackRefusal(at + ' does not take ' + k + ': the board keeps ' + VERIFY_KEYS.join(', ') + ', the loose-file, worktree and branch lists stay on the PC');
    }
    if (!text(e.path)) throw new TrackRefusal(at + '.path is required: the repo directory');
    const out = { path: e.path.trim() };
    for (const k of ['remote', 'branch', 'worktree', 'commit']) if (text(e[k])) out[k] = e[k].trim();
    if (e.editSnapshot !== undefined) {
      if (typeof e.editSnapshot !== 'string' || !/^[a-f0-9]{32}$/.test(e.editSnapshot))
        throw new TrackRefusal(at + '.editSnapshot must identify the local snapshot');
      out.editSnapshot = e.editSnapshot;
    }
    out.ok = e.ok !== false;
    if (Array.isArray(e.problems) && e.problems.length) out.problems = e.problems.map((p) => String(p).replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 10);
    return out;
  });
}

/* the repo half the PC counted; the board counts the tasks itself. */
const REPO_GROWTH = ['repos', 'testsAdded', 'testsRemoved', 'linesAdded', 'linesRemoved', 'noBaseline', 'notCounted'];
function repoHalf(g) {
  if (g === undefined || g === null) return {};
  if (typeof g !== 'object' || Array.isArray(g)) throw new TrackRefusal('handoff write: growth must be an object');
  const out = {};
  for (const [k, v] of Object.entries(g)) {
    if (!REPO_GROWTH.includes(k)) throw new TrackRefusal('handoff write: growth takes ' + REPO_GROWTH.join(', ') + ', not ' + k);
    if (v === undefined || v === null) continue;
    if (!Number.isSafeInteger(v) || v < 0) throw new TrackRefusal('handoff write: growth.' + k + ' is a whole number of at least 0');
    out[k] = v;
  }
  return out;
}

/* The track's tasks created and closed since the previous handoff (else the
   track's start) up to this one, the added ones as keys in created order. The
   first leg takes the track's own second; a later one takes the tasks filed after
   the previous handoff in its second. */
function taskGrowth(db, trackKey, since, until, prev) {
  const t0 = Date.parse(since || '');
  const t1 = Date.parse(until || '');
  const firstLeg = !prev;
  const afterSeq = handoffSeq(db, prev);
  const inside = (s, key, after = filedAfter) => {
    const t = Date.parse(s || '');
    return Number.isFinite(t) && (!Number.isFinite(t0) || t > t0 || (t === t0 && (firstLeg || after(db, key, afterSeq, s))))
      && (!Number.isFinite(t1) || t <= t1);
  };
  const rows = db.stmt(`SELECT r.key, r.id, json_extract(r.fields, '$.created') AS created, json_extract(r.fields, '$.closed') AS closed
    FROM track_items ti JOIN records r ON r.key = ti.task WHERE ti.track = ?`).all(trackKey);
  const added = rows.filter((r) => inside(r.created, r.key)).sort((a, b) => Date.parse(a.created) - Date.parse(b.created) || a.id - b.id);
  /* the tasks the track's sessions filed off this track, so the handoff says where they went */
  const here = new Set(rows.map((r) => r.key));
  const found = foundWork(db, trackKey, { since: since || undefined, until: until || undefined, afterSeq }).tasks.filter((t) => !here.has(t.key)).map((t) => t.key);
  return { tasksAdded: added.length, tasksClosed: rows.filter((r) => inside(r.closed, r.key, closedAfter)).length, added: added.map((r) => r.key).join(' ') || undefined,
    found: found.join(' ') || undefined };
}

/* The payload as the PC's check left it; refusals name the field. */
/* the keys a current caller sends; an older session's renamed key is refused, never dropped */
const WRITE_KEYS = ['track', 'focus', 'state', 'whereWeWere', 'rulings', 'waitingOnUser', 'verify', 'depth', 'session', 'pc', 'status', 'parkReason', 'created', 'growth', 'leftovers', 'taskNotes', 'nextPc', 'goal', 'nextTrack', 'unparkWhen'];

/* the board never learns the caller's version, so a name a release stopped
   sending is what says the caller is older: name, first release without it */
const RETIRED_KEYS = {};

/* The write's plain fields. Only a missing focus or state refuses; any other wrong one is left out and named. */
function checkPayload(raw) {
  const input = { ...raw };
  const e = [];
  const left = [];
  const drop = (k, why) => { delete input[k]; left.push(why); };
  const odd = Object.keys(input).filter((k) => !WRITE_KEYS.includes(k));
  const before = odd.map((k) => RETIRED_KEYS[k]).find(Boolean);
  if (odd.length) left.push(odd.map((k) => 'unknown field "' + k + '"').join('; ') + '; ' + staleToolsLine(boardVersion(), before));
  if (!text(input.focus)) e.push('focus is one line');
  else input.focus = flatWait(input.focus);
  if (!text(input.state)) e.push('state is required');
  if (input.whereWeWere !== undefined && input.whereWeWere !== null && input.whereWeWere !== '' && !text(input.whereWeWere)) drop('whereWeWere', 'whereWeWere is text');
  const dropOf = (w) => (w && typeof w === 'object' && !Array.isArray(w) && Object.keys(w).length === 1 ? w.drop : undefined);
  const given = Array.isArray(input.waitingOnUser) ? input.waitingOnUser : [];
  const waiting = given.filter((w) => oneLine(w) || oneLine(dropOf(w)));
  if (waiting.length < given.length || (input.waitingOnUser !== undefined && !Array.isArray(input.waitingOnUser))) left.push('waitingOnUser is a list of lines of at most ' + LINE_MAX + ', or { drop: a carried line }');
  const status = LIVE.includes(input.status) ? input.status : 'waiting';
  if (input.status !== undefined && input.status !== status) left.push('a new handoff is waiting or parked, so this one is waiting');
  if (status === 'parked' && !text(input.parkReason)) input.parkReason = String(input.focus);
  if (status === 'waiting' && input.parkReason) left.push('parkReason belongs to a parked handoff');
  if (input.unparkWhen && status !== 'parked') drop('unparkWhen', 'unparkWhen belongs to a parked handoff');
  if (input.created !== undefined && !isFullStamp(input.created)) drop('created', 'created is a full local stamp');
  const notes = Array.isArray(input.taskNotes) ? input.taskNotes.filter(taskNoteOk) : [];
  if (input.taskNotes !== undefined && (!Array.isArray(input.taskNotes) || notes.length < input.taskNotes.length)) left.push(TASK_NOTES);
  input.taskNotes = notes;
  if (input.goal !== undefined && input.goal !== null && (!text(input.goal) || input.goal.trim().length > GOAL_MAX)) drop('goal', 'goal is what the track is doing now, text of at most ' + GOAL_MAX + ' characters');
  if (input.nextTrack !== undefined && input.nextTrack !== null && !(text(input.nextTrack) && /^(?:TR-\d+(?:@\d{4}-\d{2}-\d{2})?|[0-9a-hjkmnp-tv-z]{8})$/i.test(input.nextTrack.trim()))) drop('nextTrack', 'nextTrack is the TR-n id of the track the next session should take');
  if (e.length) throw new TrackRefusal('handoff write: ' + e.join('; '));
  return { input, left, status, waiting: waiting.filter((w) => typeof w === 'string').map((w) => w.trim()), drops: waiting.filter((w) => typeof w !== 'string').map((w) => w.drop.trim()) };
}

/* a task in hand gets its note (and a new description or intent) in the handoff's own call */
const TASK_NOTES = 'taskNotes is a list of { id: T-n, note, description?, intent? }';
const NOTE_KEYS = ['id', 'note', 'description', 'intent'];
const taskNoteOk = (t) => !!t && typeof t === 'object' && !Array.isArray(t) && Object.keys(t).every((k) => NOTE_KEYS.includes(k))
  && typeof t.id === 'string' && /^(?:T-\d+(?:@\d{4}-\d{2}-\d{2})?|[0-9a-hjkmnp-tv-z]{8})$/i.test(t.id.trim()) && text(t.note) && ['description', 'intent'].every((k) => t[k] === undefined || text(t[k]));

/* The tasks in hand with nothing written on them since `since` (the session's lease on the
   track, else each task's own time in hand): a note or a rewrite, which comes with a note. */
function silentInHand(db, session, since) {
  const who = workersOf(db, handKeys(db, session));
  return [...who.keys()].filter((key) => {
    const t0 = Date.parse(since || who.get(key).inHandSince || '');
    if (!Number.isFinite(t0)) return false;
    return !db.stmt('SELECT at FROM notes WHERE record = ?').all(key).some((n) => Date.parse(n.at) >= t0);
  });
}

/* The latest handoff's waits carry into the next until the writer drops each, as rulings
   carry until registered; a line given again is not doubled. */
const flatWait = (s) => String(s).replace(/\s+/g, ' ').trim();
/* a carried line is settled once every question it names is answered or dropped, by the kickoff's test */
function settledWait(db, w) {
  const ids = [...new Set([...w.matchAll(/\bQ-?(\d+)\b/gi)].map((m) => 'Q' + Number(m[1])))].filter((id) => mentions(w, id));
  /* a label is reused once its old holder rests, so read the holder it names today */
  return ids.length > 0 && ids.every((id) => ['answered', 'dropped'].includes((resolveRecord(db, id, { kinds: ['question'] }) || { fields: {} }).fields.status));
}
function carryWaits(db, prev, given, drops, left) {
  const was = prev ? waitingOf(prev.fields).map(flatWait) : [];
  const gone = drops.map(flatWait);
  const stray = gone.filter((d) => !was.includes(d));
  if (stray.length) {
    left.push('waitingOnUser: ' + stray.map((d) => '"' + d + '"').join(', ') + (stray.length === 1 ? ' is' : ' are') + ' not a wait the latest handoff carries'
      + (was.length ? '; its waits: ' + was.map((w) => '"' + w + '"').join(', ') : '; it carries none'));
  }
  const still = was.filter((w) => !gone.includes(w));
  const settled = still.filter((w) => settledWait(db, w));
  const kept = still.filter((w) => !settled.includes(w));
  const fresh = given.map(flatWait).filter((w, i, all) => !kept.includes(w) && all.indexOf(w) === i);
  return { waiting: [...kept, ...fresh], carried: kept.filter((w) => !given.map(flatWait).includes(w)), settled };
}

/* the latest handoff's unregistered rulings carry into the next until the
   writer marks each registered; a new one takes the next R number. */
function carryRulings(chain, given, left) {
  const read = (h) => (h.fields.rulings || []).map(parseRuling).filter(Boolean);
  let top = chain.flatMap(read).reduce((n, r) => Math.max(n, Number(r.id.slice(1))), 0);
  const prev = chain.length ? read(chain[chain.length - 1]).filter((r) => !r.registered) : [];
  const list = Array.isArray(given) ? given : [];
  const all = list.map((g) => (typeof g === 'string' ? { text: g.trim() } : g && typeof g === 'object' ? g : null));
  const norm = all.filter((g) => g && (text(g.id) || text(g.text)));
  if (norm.length < all.length) left.push('rulings: a string, or { id, registered }, or { text, registered }');
  const marks = new Map(norm.filter((g) => g.id).map((g) => [g.id.trim(), text(g.registered) ? g.registered.trim() : '']));
  for (const [id, reg] of marks) {
    if (prev.some((r) => r.id === id) && reg) continue;
    left.push('rulings: ' + id + (reg ? ' is not an unregistered ruling of the latest handoff' : ' needs where it was registered'));
    marks.delete(id);
  }
  const out = prev.map((r) => (marks.has(r.id) ? { ...r, registered: marks.get(r.id) } : r));
  for (const g of norm.filter((x) => !x.id)) {
    const t = g.text.trim();
    const same = out.find((r) => r.text === t);
    if (same) { if (text(g.registered) && !same.registered) same.registered = g.registered.trim(); continue; }
    top += 1;
    out.push({ id: 'R' + top, text: t, ...(text(g.registered) ? { registered: g.registered.trim() } : {}) });
  }
  return out;
}

const ROW = 'SELECT key, slug, fields, state, where_we_were, verify, track, pc FROM handoffs';
const rowOf = (r) => (r ? { ...r, fields: JSON.parse(r.fields), verify: JSON.parse(r.verify) } : null);
const chainRows = (db, trackKey) => db.stmt(ROW + ' WHERE track = ? ORDER BY ' + CHAIN_NO + ', id').all(trackKey).map(rowOf);
const liveOf = (db, trackKey) => rowOf(db.stmt(ROW + " WHERE track = ? AND json_extract(fields, '$.status') IN ('waiting', 'parked') ORDER BY " + NEWEST_FIRST + ' LIMIT 1').get(trackKey));
const save = (db, h) => putHandoff(db, { key: h.key, slug: h.slug, fields: h.fields, state: h.state, whereWeWere: h.where_we_were, verify: h.verify });

function line(db, c, verb, h, changes, note) {
  logVerb(db, { ts: c.at, verb, kind: 'handoff', id: h.fields.id, key: h.key, name: h.fields.focus, changes, by: c.by, pc: c.pc, note });
}

/* A handoff as a reader gets it: labels, not keys, and rulings parsed. */
export function handoffPayload(db, h) {
  const f = h.fields;
  const lab = (k) => (k ? (loadRecord(db, k) || { fields: { id: k } }).fields.id : undefined);
  const sup = f.supersededBy ? db.stmt('SELECT label FROM handoffs WHERE key = ?').get(f.supersededBy) : null;
  return {
    ...f, kind: 'handoff', track: lab(f.track) || h.track, ...(sup ? { supersededBy: sup.label } : {}),
    ...(Array.isArray(f.inHand) ? { inHand: f.inHand.map((k) => lab(k) || k) } : {}),
    /* one written on since the handoff is no longer silent */
    ...(Array.isArray(f.silentInHand) ? { silentInHand: f.silentInHand.filter((k) => !db.stmt('SELECT at FROM notes WHERE record = ?').all(k).some((n) => Date.parse(n.at) >= Date.parse(f.created)))
      .map((k) => { const r = loadRecord(db, k); return { id: r ? r.fields.id : k, name: r ? r.fields.name || '' : '' }; }) } : {}),
    ...(f.growth ? { growth: { ...f.growth, since: f.growth.since ? handoffLabel(db, f.growth.since) : undefined } } : {}),
    waitingOnUser: waitingOf(f), rulings: (f.rulings || []).map(parseRuling).filter(Boolean),
    state: h.state, ...(h.where_we_were ? { whereWeWere: unguardHeadings(h.where_we_were) } : {}), verify: h.verify,
  };
}

const handoffLabel = (db, key) => (db.stmt('SELECT label FROM handoffs WHERE key = ?').get(key) || { label: key }).label;

const ending = (c) => (c ? Number((/\.(\d+)$/.exec(String(c.fields.id || '')) || [])[1]) || 0 : 0);

/* the board's no to a handoff leads with this, so the mod's handoff_write tells
   the session to fix what it names and send it again, never to carry it as unwritten. */
export const REFUSED = 'the board refused this handoff and wrote nothing';
const isRefusal = (e) => !!e && (e.name === 'TrackRefusal' || (e.constructor && e.constructor.name === 'UsageError'));

/* the PCs the board knows by name: live device tokens, and the PCs its leases,
   handoffs and project maps name (a board with no tokens knows its PCs that way). */
function pcsKnown(db, caller) {
  const names = new Set();
  const add = (v) => { if (typeof v === 'string' && v.trim()) names.add(v.trim()); };
  for (const r of db.stmt('SELECT DISTINCT device FROM tokens WHERE revoked IS NULL').all()) add(r.device);
  for (const t of ['leases', 'handoffs']) for (const r of db.stmt('SELECT DISTINCT pc FROM ' + t).all()) add(r.pc);
  for (const r of db.stmt("SELECT name FROM meta WHERE name LIKE 'pc.map.%'").all()) add(r.name.slice('pc.map.'.length));
  add(caller);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/* a name as the board spells it, any case; one it does not know is refused with those it does */
function knownPc(db, name, caller) {
  const want = String(name).trim();
  const all = pcsKnown(db, caller);
  const hit = all.find((n) => n.toLowerCase() === want.toLowerCase());
  if (!hit) throw new TrackRefusal('nextPc names ' + want + ', a PC the board does not know; it knows ' + (all.length ? all.join(', ') : 'none yet'));
  return hit;
}

/* an open track other than the one handed off; the same one names nothing */
function nextTrackOf(db, ref, rec) {
  const { entry: e, doubled } = labelNamed(db, ref, { kinds: ['track'] });
  if (doubled) throw new TrackRefusal('nextTrack: ' + doubled);
  if (!e) throw new TrackRefusal('nextTrack names ' + ref.trim().toUpperCase() + ', which is no track');
  if (e.key === rec.key) return null;
  const t = loadRecord(db, e.key);
  if (CLOSED.includes(t.fields.status)) throw new TrackRefusal('nextTrack names ' + t.fields.id + ', which is ' + t.fields.status + '; name an open track, or leave nextTrack out');
  return t;
}

/* the review step the readout would ask for (reviewStep), when one is due and none plans to read the rest;
   an open review ready and not yet started, with no list, is widened to them instead, its name and edges, and no second laid */
function layReview(db, rec, session, actor) {
  const r = trackReview(db, rec.key);
  if (!r || !r.due) return null;
  const read = new Set((r.reading || []).flatMap((x) => x.tasks));
  const rest = r.uncovered.filter((t) => !read.has(t.id));
  if (!rest.length) return null;
  if (r.planned) return widenReview(db, r.planned, rest, actor);
  const step = layOut(db, { track: rec.key, steps: [reviewStep(rest, checkpointOf(db, rec.key))], session, [LAID]: { bypass: true } }, actor).steps[0];
  return { id: step.id, name: step.name };
}

function widenReview(db, id, rest, actor) {
  const rv = resolveRecord(db, id, { kinds: ['task'] });
  if (!rv || !widens(db, rv.key)) return null;
  /* the board's own name is the one reviewStep gave the tasks it waited on; a name written by hand stays */
  const before = db.stmt(`SELECT r.label AS id FROM depends d JOIN track_items ti ON ti.task = d."on" JOIN records r ON r.key = d."on"
    WHERE d.task = ? ORDER BY ti.position`).all(rv.key);
  const was = loadRecord(db, rv.key).fields.name;
  const boards = before.length > 0 && reviewStep(before).name === was;
  const why = 'the review station due here reads it, so the open review widens to it';
  const added = rest.filter((t) => addEdge(db, { task: id, on: t.id, reason: why }, actor).added);
  if (!added.length) return null;
  const name = boards ? reviewStep(rest).name : was;
  if (name !== was) editRecord(db, { id, name }, actor);
  return { id, name, widened: true };
}

/* writeHandoff(db, { track, focus, state, whereWeWere, rulings, waitingOnUser,
   verify, depth, session, pc, status, parkReason, unparkWhen, created, leftovers }, actor). */
export function writeHandoff(db, input = {}, actor) {
  try {
    return writeOn(db, input, actor);
  } catch (e) {
    if (isRefusal(e)) throw new TrackRefusal(REFUSED + ': ' + e.message, e.data);
    throw e;
  }
}

/* One part of a write in a savepoint of its own: refused, it is undone and named, and the handoff still lands. */
function attempt(db, left, what, fn) {
  db.exec('SAVEPOINT handoff_part');
  try {
    const out = fn();
    db.exec('RELEASE handoff_part');
    return out;
  } catch (e) {
    db.exec('ROLLBACK TO handoff_part');
    db.exec('RELEASE handoff_part');
    if (!isRefusal(e)) throw e;
    left.push((what ? what + ': ' : '') + e.message);
    return null;
  }
}

/* The leftovers laid out. A step refused for its place goes on this track with the rest, so no work is lost; refused again, it is left out. */
const PLACED = ['tier', 'last', 'here', 'before', 'track', 'newTrack', 'unparkWhen', 'unplaced', 'wake', 'workstream', 'whyElsewhere'];
function layAll(db, left, home, steps, actor) {
  for (let rest = steps; rest.length;) {
    const why = [];
    const lay = attempt(db, why, '', () => layLeftovers(db, home, rest, actor));
    if (lay) return lay;
    const n = Number((/^leftovers step (\d+)/.exec(why[0]) || [])[1]);
    const step = rest[n - 1];
    const placed = step && PLACED.some((k) => step[k] !== undefined);
    left.push((placed ? 'laid out on ' + home.track.fields.id + ' instead: ' : '') + why[0]);
    if (!step) return null;
    rest = placed ? rest.map((s) => (s === step ? Object.fromEntries(Object.entries(s).filter(([k]) => !PLACED.includes(k))) : s)) : withoutStep(rest, n - 1);
  }
  return null;
}

function writeOn(db, raw, actor) {
  const { input, left, status, waiting: given, drops } = checkPayload(raw || {});
  const verify = checkVerify(input.verify);
  const repoGrowth = repoHalf(input.growth);
  return tx(db, () => {
    const c = actorOf(actor);
    const rec = recordOf(db, input.track, 'track');
    if (CLOSED.includes(rec.fields.status)) throw new TrackRefusal(rec.fields.id + ' is ' + rec.fields.status + '; a closed track takes no handoff');
    const session = (text(input.session) && input.session.trim()) || c.session || '';
    const pc = pcOfCall(input, c) || '';
    const nextPc = input.nextPc === undefined || input.nextPc === null || input.nextPc === '' ? undefined : attempt(db, left, '', () => knownPc(db, input.nextPc, pc)) || undefined;
    /* the track the next session should take, whose resume command the close hands over instead */
    const nextRec = text(input.nextTrack) ? attempt(db, left, '', () => nextTrackOf(db, input.nextTrack, rec)) : null;
    /* the event that opens a parked track again, checked before anything is laid */
    let unparkWhen = attempt(db, left, '', () => unparkWhenOf(db, input.unparkWhen, 'unparkWhen')) || undefined;
    if (unparkWhen?.on === rec.key) {
      left.push('unparkWhen cannot wait for the end of the track being parked');
      unparkWhen = undefined;
    }
    /* the steps left go on the track before the handoff lands; the state carries the thinking */
    const none = !Array.isArray(input.leftovers) || !input.leftovers.length;
    if (none && input.leftovers && !Array.isArray(input.leftovers)) left.push('leftovers is a list of steps');
    const chain = chainRows(db, rec.key);
    const held = db.stmt('SELECT session, pc, since, seen FROM leases WHERE track = ?').get(rec.key);
    /* sent again after its reply was lost: it lands once, and its steps are not laid a second time */
    const last = chain.at(-1), slot = 'handoff.sent.' + rec.key;
    const sent = createHash('sha256').update(JSON.stringify([session, { ...raw, created: undefined, depth: undefined, growth: undefined }])).digest('hex');
    if (session && last && held?.session !== session && (held || LIVE.includes(last.fields.status)) && getMeta(db, slot) === last.key + ':' + sent)
      return { ...toldHandoff(db, rec, last, { c, nextRec, nextPc }), superseded: [], released: true, already: true };
    const m = chain.reduce((top, h) => Math.max(top, ending(h)), 0) + 1;
    const lay = none ? null : layAll(db, left, { track: rec, workstream: rec.fields.workstream, why: 'work for later, laid out by the handoff on ' + rec.fields.id, session, via: 'handoff' }, input.leftovers, actor);
    const laid = lay ? lay.steps : null;
    const rulings = carryRulings(chain, input.rulings, left);
    const d = input.depth && typeof input.depth === 'object' ? input.depth : null;
    const depth = d && (Number.isFinite(d.tokens) || Number.isFinite(d.percent))
      ? { ...(Number.isFinite(d.tokens) ? { tokens: Math.round(d.tokens) } : {}), ...(Number.isFinite(d.percent) ? { percent: Math.round(d.percent) } : {}) } : undefined;
    const key = mintKey(db);
    const focus = input.focus.trim();
    const created = input.created || c.at;
    const prev = chain.length ? chain[chain.length - 1] : null;
    const { waiting, carried, settled } = carryWaits(db, prev, given, drops, left);
    const growth = { since: prev ? prev.key : undefined, ...taskGrowth(db, rec.key, prev ? prev.fields.created : rec.fields.created, created, prev), ...repoGrowth };
    /* the handoff carries the session's tasks in hand, read from the board; each lets go for the resume */
    for (const t of input.taskNotes) attempt(db, left, 'the note on ' + t.id.trim(), () => noteRecord(db, { id: t.id.trim(), text: t.note, description: t.description, intent: t.intent }, actor));
    const mineSince = session ? (db.stmt('SELECT since FROM leases WHERE track = ? AND session = ?').get(rec.key, session) || {}).since : null;
    const silent = session ? silentInHand(db, session, mineSince) : [];
    const hand = session ? letGoHand(db, session, actor, 'handed off at ' + rec.fields.id + '.' + m, key) : [];
    /* the session's runs with a branch, ended by this write or still open, for the PC's remote check */
    const runs = session ? db.stmt(`SELECT id, worker, job, pc, repo, branch, ended, how FROM runs WHERE session = ? AND branch IS NOT NULL AND branch <> ''
      AND (handoff = ? OR ended IS NULL) ORDER BY id`).all(session, key).map((r) => ({ run: r.id, worker: r.worker, job: r.job, pc: r.pc, repo: r.repo, branch: r.branch, ended: r.ended, how: r.how })) : [];
    /* a goal restated at the handoff amends the track's as a note does, the handoff its why */
    const goal = text(input.goal) ? input.goal.trim() : undefined;
    const amended = goal ? restateGoal(db, resolveRecord(db, rec.key), goal, goalNote(rec.fields.id + '.' + m), c) : null;
    /* a track born with no goal keeps its name in that section, which was never a goal to restate */
    const goalWas = rec.fields.goal ? amended : null;
    const h = {
      key, slug: kebab(focus, 'handoff'), state: input.state.trim(), where_we_were: text(input.whereWeWere) ? edgeTrim(input.whereWeWere) : null, verify,
      fields: ordered({
        id: rec.fields.id + '.' + m, key, track: rec.key, pc, status, focus, waitingOnUser: waiting, rulings: rulings.map(rulingLine),
        fromSession: session, inHand: hand.length ? hand : undefined, silentInHand: silent.length ? silent : undefined, depthAtHandoff: depth, growth, chain: chainOf(db, rec.key).text, parkReason: status === 'parked' ? input.parkReason.trim() : undefined,
        nextPc, created, updated: c.at, goal, goalWas: goalWas ?? undefined,
      }),
    };
    save(db, h);
    setMeta(db, slot, key + ':' + sent);
    line(db, c, 'create', h, { status: [null, status], focus: [null, focus], track: [null, rec.key] });
    const superseded = [];
    for (const old of chain) {
      if (!LIVE.includes(old.fields.status)) continue;
      const was = old.fields.status;
      old.fields = ordered({ ...old.fields, status: 'superseded', supersededBy: key, updated: c.at });
      save(db, old);
      line(db, c, 'edit', old, { status: [was, 'superseded'], supersededBy: [null, key] });
      superseded.push(old.fields.id);
    }
    /* the lease goes with the handoff, so the track reads waiting, or parked */
    const mine = held && session && held.session === session;
    let warning;
    let parked;
    if (held && !mine) {
      warning = rec.fields.id + ' is held by ' + holderPlain(db, rec.key, held, { now: c.date.getTime(), pc: c.pc }) + ', not this session; this handoff still landed'
        + (superseded.length ? ' and replaced ' + superseded.join(', ') : '') + '. Tell the user if that session is still working on it.'
        + (unparkWhen ? ' The track is not parked, so unparkWhen is not set.' : '');
    } else if (status === 'parked') parked = parkTrack(db, { track: rec.key, reason: h.fields.parkReason, session, unparkWhen }, actor);
    else if (mine) releaseLease(db, { session, track: rec.key, reason: 'handed off at ' + h.fields.id }, actor);
    /* after the write the session holds no track to file a due review on, so the write lays it */
    const reviewLaid = held && !mine ? null : layReview(db, rec, session, actor);
    return {
      ...toldHandoff(db, rec, h, { c, nextRec, nextPc }), superseded, released: Boolean(mine), ...(left.length ? { leftOut: left } : {}), ...(runs.length ? { runs } : {}), ...(carried.length ? { carriedWaits: carried } : {}), ...(settled.length ? { settledWaits: settled } : {}),
      ...(laid ? { laidOut: laid, steps: laid.map((t) => (t.asked && !t.id ? { step: t.step, asked: t.asked } : { step: t.step, id: t.id })) } : {}), ...(lay && lay.parked.length ? { parkedTracks: lay.parked } : {}),
      ...(reviewLaid ? { reviewLaid } : {}),
      ...(warning ? { warning } : {}), ...(parked?.junction?.track ? { junction: parked.junction } : {}),
      ...(parked?.unparkWhen ? { unparkWhen: parked.unparkWhen, unpark: parked.unpark } : {}),
    };
  });
}

/* What a write's reply tells of a handoff that landed, read after its steps are laid. */
function toldHandoff(db, rec, h, { c, nextRec, nextPc }) {
  const after = loadRecord(db, rec.key), wsKey = after.fields.workstream;
  const shown = handoffPayload(db, h);
  /* the inbox the kickoff listed; each due item owed here carries the board's call, printed once */
  const inbox = inboxOffers(db, projectInbox(db, wsKey, c.day), { held: rec.key, wsKey });
  return {
    ...shown, trackState: stateOf(db, after),
    growthLines: growthLines(db, shown.growth, { held: rec.key, day: c.day, inbox, calledAt: 'under the inbox\'s Place each line' }),
    /* read after the leftovers are laid, so the reply confirms or wires each */
    leaves: openLeaves(db, rec.key),
    /* the review readout, worded by the PC (reviewLine) */
    review: reviewHead(trackReview(db, rec.key)), checkpoint: checkpointOf(db, rec.key),
    workstream: workstreamHead(wsKey ? loadRecord(db, wsKey) : null),
    inbox,
    /* the workstream's tracks with ready work no session holds, for the reply to name */
    untaken: untakenTracks(db, wsKey, rec.key, null, c.date.getTime()),
    resume: '/askerdo resume ' + (nextRec || rec).fields.id,
    ...(nextRec ? { nextTrack: { id: nextRec.fields.id, name: nextRec.fields.name } } : {}),
    next: 'Hand the user this line in a copy block' + (nextPc && !nextRec ? ', to run on ' + nextPc : '') + ': /askerdo resume ' + (nextRec || rec).fields.id,
  };
}

/* a patch's refusals lead with this, as a write's lead with REFUSED */
export const UPDATE_REFUSED = 'the board refused this update and changed nothing';
const MAX = { state: STATE_BYTES, where: WHERE_BYTES, line: LINE_MAX, focus: FOCUS_MAX };
/* the byte budgets ask for a patch rather than refuse one */
const SOFT = { ...MAX, state: Infinity, where: Infinity };
const HANDOFF_ID = /^TR-\d+\.\d+$/i;
const textProblems = (state, where, held) => [...stateProblems(state || '', SOFT, held), ...(text(where) ? whereProblems(where, SOFT) : [])];

/* updateHandoff(db, { id, session, pc, ops }, actor): the track's last handoff patched in
   place while it waits or is parked, keeping its id and depth (lib/handoff-payload.mjs
   updateProblems names the ops); once resumed, refused naming the track's holder. */
export function updateHandoff(db, input = {}, actor) {
  try {
    return updateOn(db, input || {}, actor);
  } catch (e) {
    if (isRefusal(e)) throw new TrackRefusal(UPDATE_REFUSED + ': ' + e.message, e.data);
    throw e;
  }
}

/* after a resume the news goes in a note on the track, told to its holder */
function noLongerLive(db, rec, h, c) {
  const id = rec.fields.id;
  const lease = db.stmt('SELECT session, pc, since, seen FROM leases WHERE track = ?').get(rec.key);
  return new TrackRefusal(h.fields.id + ' was ' + h.fields.status + ', so it is no longer patched'
    + (lease ? '; ' + holderPlain(db, rec.key, lease, { now: c.date.getTime(), pc: c.pc }) + ' holds ' + id + ' now. Put what changed in a note on ' + id + ' (note ' + id + '), which reaches that session at its next prompt'
      : '. Put what changed in a note on ' + id + ' (note ' + id + '); no session holds it now, so the note waits in its journal') + '.',
  { holder: lease ? { session: lease.session, pc: lease.pc || null } : null, note: id });
}

function updateOn(db, input, actor) {
  const shape = opsProblems(input.ops, MAX);
  if (shape.length) throw new TrackRefusal(shape.join('; '));
  /* a repo's summary alone, as on a write; the loose-file, worktree and branch lists stay on the PC */
  const ops = input.ops.map(({ op, ...rest }) => (op === 'verifyFirst' ? { op, ...checkVerify([rest])[0] } : { op, ...rest }));
  return tx(db, () => {
    const c = actorOf(actor);
    const ref = String(input.id ?? '').trim();
    let named = null;
    let applied;
    if (HANDOFF_ID.test(ref)) {
      /* TR-n.m is the handoff of the track a write means by TR-n */
      if (/^TR-/i.test(ref)) keyOf(db, ref.replace(/\.\d+$/, ''), 'track');
      const e = resolveRecord(db, ref, { kinds: ['handoff'] });
      if (!e) throw new TrackRefusal('no handoff ' + ref);
      named = e.key;
    }
    const rec = recordOf(db, named ? db.stmt('SELECT track FROM handoffs WHERE key = ?').get(named).track : ref, 'track');
    const id = rec.fields.id;
    if (CLOSED.includes(rec.fields.status)) throw new TrackRefusal(id + ' is ' + rec.fields.status + '; a closed track takes no handoff');
    const chain = chainRows(db, rec.key);
    const h = chain.length ? chain[chain.length - 1] : null;
    if (!h) throw new TrackRefusal(id + ' has no handoff yet; write one with handoff write ' + id);
    /* only the last handoff is read, so a correction naming an older one goes there */
    if (named && named !== h.key) applied = ref.toUpperCase() + ' is not the last handoff of ' + id + ', so the change went to ' + h.fields.id;
    if (!LIVE.includes(h.fields.status)) throw noLongerLive(db, rec, h, c);
    const pc = pcOfCall(input, c) || '';
    if (h.fields.pc && pc && pc !== h.fields.pc && ops.some((o) => o.op === 'verifyFirst')) {
      throw new TrackRefusal('the loose-file, worktree and branch lists of ' + h.fields.id + ' stay on ' + h.fields.pc + ', so its verifyFirst is refreshed there');
    }
    const p = applyOps({ focus: h.fields.focus, state: h.state, whereWeWere: h.where_we_were, waitingOnUser: waitingOf(h.fields), verify: h.verify }, ops);
    if (p.problems.length) throw new TrackRefusal(p.problems.join('; '));
    /* the write's budgets and prose-order check on the patched text; what was there already stands,
       a stored line by its text, since a patch above it moves its number */
    const was = textProblems(h.state, h.where_we_were);
    const fresh = textProblems(p.state, p.whereWeWere, new Set(cutLines(h.state || '', LINE_MAX).map(([, l]) => l))).filter((x) => !was.includes(x));
    if (fresh.length) throw new TrackRefusal(fresh.join('; '));
    h.state = p.state.trim();
    h.where_we_were = text(p.whereWeWere) ? edgeTrim(p.whereWeWere) : null;
    h.verify = p.verify;
    /* the last nextPc op wins; '' clears it */
    const setPc = ops.filter((o) => o.op === 'nextPc').pop();
    const nextPc = !setPc ? h.fields.nextPc : setPc.pc.trim() ? knownPc(db, setPc.pc, pc) : undefined;
    h.fields = ordered({ ...h.fields, focus: p.focus, nextPc, waitingOnUser: p.waitingOnUser, updated: c.at });
    save(db, h);
    line(db, c, 'edit', h, Object.fromEntries(Object.entries(p.changes).map(([k, v]) => [k, [null, v]])));
    return { ...handoffPayload(db, h), changed: p.changes, trackState: stateOf(db, loadRecord(db, rec.key)), ...(applied ? { applied } : {}) };
  });
}

const MOVE_WORDS = { 'take over': 'take over', 'take-over': 'take over', takeover: 'take over', splinter: 'splinter', 'read only': 'read only', 'read-only': 'read only', readonly: 'read only' };

function moveOf(input) {
  if (input.move === undefined || input.move === null || input.move === '') return null;
  const m = MOVE_WORDS[String(input.move).toLowerCase().replace(/_/g, ' ').trim()];
  if (!m) throw new TrackRefusal('a move is one of ' + MOVES.join(', '));
  return m;
}

const holderText = (id, words) => id + ' is held by ' + words;

function movesNext(id) {
  return 'Tell the user who holds it and offer the three moves: splinter from it (`' + CLI + ' resume ' + id + ' --splinter "<name>" --session <own-id>`),'
    + ' take it over (`--take-over`, the other session hears so at its next prompt), or read only (`--read-only`).';
}

/* resumeTrack(db, { track, session, pc, move, name, goal, reason }, actor): takes
   the lease and marks the live handoff resumed, returning the kickoff. On a
   track another session holds it returns the holder and the three moves, and
   takes over or splinters only when `move` says so. */
export function resumeTrack(db, input = {}, actor) {
  const move = moveOf(input);
  return tx(db, () => {
    const c = actorOf(actor);
    const opts = { now: c.date };
    const rec = recordOf(db, input.track, 'track');
    const id = rec.fields.id;
    const session = (text(input.session) && input.session.trim()) || c.session || '';
    if (session) opts.reader = session;
    const pc = pcOfCall(input, c);
    const lease = db.stmt('SELECT session, pc, since, seen FROM leases WHERE track = ?').get(rec.key);
    const nowMs = c.date.getTime();
    const holder = lease ? { session: lease.session, pc: lease.pc || null, since: lease.since, seen: lease.seen, quietSince: quietSince(db, rec.key, nowMs) } : null;
    const who = holder ? holderPlain(db, rec.key, holder, { now: nowMs, pc }) : '';
    if (move === 'read only') {
      const live = liveOf(db, rec.key);
      const h = live ? handoffPayload(db, live) : null;
      const k = kickoffInput(db, rec.key, h, opts);
      return {
        acquired: false, readOnly: true, track: id, key: rec.key, holder, handoff: h, workstream: k.workstream,
        kickoff: kickoffText(k, { mode: 'read only', holder, who, holds: holder?.session === session }),
      };
    }
    if (!session) throw new TrackRefusal('resume needs the session');
    const heldByOther = holder && holder.session !== session;
    /* a handoff that names the PC its next leg runs on is taken elsewhere only once the user says so */
    const named = !move && !heldByOther ? liveOf(db, rec.key) : null;
    const away = named && named.fields.nextPc && pc && named.fields.nextPc.toLowerCase() !== String(pc).toLowerCase() ? named.fields.nextPc : null;
    if (away && !input.here) {
      return {
        acquired: false, elsewhere: true, track: id, key: rec.key, pc, nextPc: away, handoff: named.fields.id,
        next: 'Not taken: handoff ' + named.fields.id + ' says the next leg of ' + id + ' runs on ' + away + ', and this is ' + pc + '. Resume it there with /askerdo resume ' + id
          + ', or take it here anyway with /askerdo resume ' + id + ' --here.',
      };
    }
    if (move === 'splinter') {
      const s = splinter(db, { from: rec.key, name: input.name, goal: input.goal, session, pc }, actor);
      const k = kickoffInput(db, s.key, null, opts);
      const made = loadRecord(db, s.key);
      return {
        acquired: true, splintered: true, track: s.id, key: s.key, name: made ? made.fields.name || '' : '', leg: 1, parent: id, session, handoff: null, chain: s.chain, parked: s.parked,
        workstream: k.workstream, kickoff: kickoffText(k, { mode: 'resumed' }),
        next: 'Tell the user: ' + s.chain + (s.parked ? '; ' + id + ' is parked behind this, and /askerdo resume ' + id + ' goes back' : '') + '.',
      };
    }
    let from = null;
    let reopened;
    /* the track this session held until now, which waits with no handoff */
    let left;
    if (heldByOther) {
      if (move !== 'take over') {
        return { acquired: false, track: id, key: rec.key, holder, pc, moves: MOVES.slice(), chain: chainOf(db, rec.key).text, next: holderText(id, who) + '. ' + movesNext(id) };
      }
      const took = takeOver(db, { track: rec.key, session, pc, reason: input.reason, ...(text(input.continues) ? { continues: input.continues.trim() } : {}) }, actor);
      /* the same session going on after a /clear is no take from another, so no one is told */
      if (!took.continued) from = took.from;
      left = took.released;
    } else {
      const a = acquireLease(db, { track: rec.key, session, pc }, actor);
      if (!a.acquired) throw new TrackRefusal(holderText(id, holderPlain(db, rec.key, a.holder, { now: nowMs, pc })));
      reopened = a.reopened;
      left = a.released;
    }
    /* the handoff ended its tasks' runs, so they read to continue; nothing comes back in hand */
    const live = liveOf(db, rec.key);
    if (live) {
      const was = live.fields.status;
      live.fields = ordered({ ...live.fields, status: 'resumed', resumedBy: session, resumed: c.at, updated: c.at });
      save(db, live);
      line(db, c, 'edit', live, { status: [was, 'resumed'], resumedBy: [null, session] });
    }
    const h = live ? handoffPayload(db, live) : null;
    const k = kickoffInput(db, rec.key, h, opts);
    const after = loadRecord(db, rec.key);
    const next = [
      reopened && id + ' was ' + reopened + ' and is open again; tell the user so.',
      from && id + ' was taken from ' + holderPlain(db, rec.key, from, { now: nowMs, pc }) + '; that session hears so at its next prompt.',
      left && left + ', held here until now, waits with no handoff. Tell the user, and put where it stands on it with `note` when that is not on the board yet.',
    ].filter(Boolean);
    return {
      /* the track's name and the leg this session runs, for the session's name in the app's list */
      acquired: true, track: id, key: rec.key, name: after.fields.name || '', leg: legAfter(h ? h.id : k.lastHandoff && k.lastHandoff.id),
      session, pc, ...(from ? { takenOverFrom: from } : {}), handoff: h,
      noHandoff: !h, state: stateOf(db, after), chain: k.view.chain, answersSince: k.answers, workstream: k.workstream,
      kickoff: kickoffText(k, { mode: 'resumed', away: away ? { pc, nextPc: away } : null }),
      ...(reopened ? { reopened } : {}), ...(left ? { left } : {}), ...(next.length ? { next: next.join(' ') } : {}),
    };
  });
}

/* A track's kickoff without taking it: what `track show` prints. The asking session
   (input.session, else the actor's) reads its own task as this session's; nothing is marked read. */
export function trackKickoff(db, input = {}, actor, opts) {
  return readTx(db, () => {
    const c = actorOf(actor, opts);
    const viewer = (text(input.session) && input.session.trim()) || c.session || null;
    const rec = readOf(db, input.track, 'track');
    const live = liveOf(db, rec.key);
    const h = live ? handoffPayload(db, live) : null;
    const lease = db.stmt('SELECT session, pc, since, seen FROM leases WHERE track = ?').get(rec.key);
    const k = kickoffInput(db, rec.key, h, { ...opts, now: c.date, ...(viewer ? { viewer } : {}) });
    /* the inbox too, which the mod reads again at the end of a turn that closed this track */
    const also = alsoNamed(db, input.track, rec.key);
    return { track: rec.fields.id, key: rec.key, ...(also.length ? { alsoNamed: also } : {}), handoff: h, holder: lease || null, workstream: k.workstream, inbox: k.inbox, kickoff: kickoffText(k, { mode: 'show', holds: !!lease && lease.session === viewer }) };
  });
}

/* A track's handoffs, oldest first. */
export function trackHandoffs(db, input = {}) {
  return readTx(db, () => {
    const rec = readOf(db, input.track, 'track');
    return {
      track: rec.fields.id, key: rec.key,
      editSnapshots: true,
      handoffs: chainRows(db, rec.key).map((h) => ({
        id: h.fields.id, key: h.key, status: h.fields.status, focus: h.fields.focus, created: h.fields.created, pc: h.fields.pc || null,
        fromSession: h.fields.fromSession || null, ...(h.fields.parkReason ? { parkReason: h.fields.parkReason } : {}),
        resumed: h.fields.resumed || null, waitingOnUser: waitingOf(h.fields),
        verify: h.verify.map((v) => ({ path: v.path, ...(v.remote ? { remote: v.remote } : {}), ok: v.ok !== false, ...(v.commit ? { commit: v.commit } : {}) })),
      })),
    };
  });
}

/* Where show --since-resume cuts a journal: the latest resume of the record's
   track (a track's own, a task's track, any of a workstream's tracks). */
export function resumeCutoff(db, input = {}) {
  return readTx(db, () => {
    const raw = String(input.id ?? '').trim();
    const e = resolveRecord(db, raw);
    if (!e) throw new TrackRefusal('unknown record id: ' + raw);
    const label = e.front.id || raw;
    const keys = e.kind === 'track' ? [e.key]
      : e.kind === 'task' ? db.stmt('SELECT track FROM track_items WHERE task = ?').all(e.key).map((r) => r.track)
        : e.kind === 'workstream' ? db.stmt("SELECT key FROM records WHERE kind = 'track' AND workstream = ?").all(e.key).map((r) => r.key)
          : null;
    if (!keys) throw new TrackRefusal(label + ' has no journal to slice');
    let best = null;
    for (const k of keys) {
      for (const h of db.stmt("SELECT label, json_extract(fields, '$.resumed') AS at FROM handoffs WHERE track = ? AND json_extract(fields, '$.resumed') IS NOT NULL").all(k)) {
        if (!best || Date.parse(h.at) > Date.parse(best.at)) best = h;
      }
    }
    if (!best) throw new TrackRefusal(label + ' has no resumed track behind it; --journal-tail N reads its latest notes');
    return { since: best.at, via: best.label };
  });
}

/* What each task number in a handoff meant when its text was written, since a label is
   reused 44 days after its task closes. Keys and names go only to a caller that asks; a task off the track gets no name. */
function taskRefs(db, h, today) {
  const memo = new Map();
  const heldOn = (said, day) => {
    const id = said + ' ' + day;
    if (!day) return null;
    if (!memo.has(id)) {
      // Between retirement and reuse a note can still refer to the closed task.
      // Never choose a holder that first acquired the number after the note.
      const exact = resolveLabel(db, said, { at: day }).record;
      memo.set(id, exact ?? resolveLabel(db, said, { today }).earlier
        .findLast(row => row.from <= day && row.to && row.to <= day));
    }
    return memo.get(id);
  };
  const last = (said) => { const r = resolveLabel(db, said, { today }); return r.live || r.earlier.at(-1) || null; };
  const ref = (said, key) => {
    const rec = loadRecord(db, key);
    const here = !!db.stmt('SELECT 1 FROM track_items WHERE track = ? AND task = ?').get(h.track, key);
    const holder = last(said);
    return { said, key, here, ...(here ? { name: rec.fields.name || '' } : {}), ...(holder && holder.key !== key ? { reused: true } : {}) };
  };
  const born = stampDay(h.fields.created);
  const edits = db.stmt("SELECT at, line FROM activity WHERE record = ? AND verb = 'edit' ORDER BY seq").all(h.key)
    .map((r) => ({ day: stampDay(r.at), changes: JSON.parse(r.line).changes || {} }));
  const daysOf = (field) => [born, ...edits.filter((e) => Object.hasOwn(e.changes, field)).map((e) => e.day)];
  /* a wait or a ruling carries over, so it dates from the first handoff that says it */
  const chain = chainRows(db, h.track);
  const firstSaid = (lines, l) => stampDay((chain.find((x) => lines(x).includes(l)) || h).fields.created);
  const rulings = (x) => (x.fields.rulings || []).map(parseRuling).filter(Boolean).map((r) => r.text);
  const waits = (x) => waitingOf(x.fields);
  const read = (parts) => {
    const said = new Map();
    for (const [words, days] of parts) for (const id of String(words || '').match(/\bT-[1-9]\d{0,14}\b/g) || []) {
      if (!said.has(id)) said.set(id, new Set());
      for (const day of days) { const r = heldOn(id, day); if (r && r.kind === 'task') said.get(id).add(r.key); }
    }
    return [...said].filter(([, keys]) => keys.size).map(([id, keys]) => (keys.size > 1 ? { said: id, unclear: true } : ref(id, [...keys][0])));
  };
  return {
    hand: (h.fields.inHand || []).map((key) => [key, loadRecord(db, key)]).filter(([, r]) => r).map(([key, r]) => ref(r.fields.id, key)),
    /* a focus is replaced whole, so its last write alone dates it */
    next: read([[h.fields.focus, daysOf('focus').slice(-1)]]),
    text: read([[h.state, daysOf('state')], [h.where_we_were, daysOf('whereWeWere')], [h.fields.parkReason, [born]],
      ...waits(h).map((l) => [l, [firstSaid(waits, l)]]), ...rulings(h).map((l) => [l, [firstSaid(rulings, l)]])]),
  };
}

/* One handoff by TR-n.m (that track's own, or none) or by key. `taskRefs: true` adds
   what its task numbers meant, for a caller that compares keys and shows none. */
export function readHandoff(db, input = {}, actor) {
  const ref = typeof input === 'string' ? input : input.id;
  return readTx(db, () => {
    const e = resolveRecord(db, String(ref ?? '').trim(), { kinds: ['handoff'] });
    if (!e) throw new TrackRefusal('no handoff ' + String(ref ?? '(none given)'));
    const row = rowOf(db.stmt(ROW + ' WHERE key = ?').get(e.key));
    const h = handoffPayload(db, row);
    return { ...h, growthLines: growthLines(db, h.growth), ...(input && input.taskRefs === true ? { taskRefs: taskRefs(db, row, actorOf(actor).day) } : {}) };
  });
}

/* history an import wrote: the handoff was written backdated (its created is not
   its write's stamp) and no lease or status change has moved the track since. */
function historyOf(db, trackKey, h) {
  const w = db.stmt("SELECT seq, at FROM activity WHERE record = ? AND verb = 'create' ORDER BY seq LIMIT 1").get(h.key);
  if (w && w.at === h.fields.created) return false;
  return !db.stmt(`SELECT 1 FROM activity WHERE record = ? AND seq > ? AND (json_extract(line, '$.changes.session') IS NOT NULL
    OR json_extract(line, '$.changes.status') IS NOT NULL) LIMIT 1`).get(trackKey, w ? w.seq : 0);
}

/* Waiting and parked tracks across workstreams, oldest handoff first, stalled
   ones marked, each with its last handoff's focus and age; a held track whose
   lease went quiet is listed too, with take over as its way in. And a track no
   session ever held with ready work, as kickoffs name them (five a workstream), after the rest. */
export function shelf(db, input = {}, opts) {
  return readTx(db, () => {
    const nowMs = clockOf(opts).getTime();
    const untaken = new Map();
    for (const { ws } of db.stmt(`SELECT DISTINCT workstream AS ws FROM records WHERE kind = 'track' AND status = 'open' AND workstream IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM leases WHERE track = records.key)`).all()) {
      untakenTracks(db, ws, null, (rec) => stateOf(db, rec) === 'new', nowMs).map((t) => ({ ...t, rec: recordOf(db, t.id, 'track') }))
        .slice(0, UNTAKEN_MAX).forEach((t) => untaken.set(t.rec.key, t));
    }
    const rows = [];
    for (const r of db.stmt("SELECT key FROM records WHERE kind = 'track' AND status IN ('open', 'parked') ORDER BY id").all()) {
      const rec = loadRecord(db, r.key);
      const state = stateOf(db, rec);
      const quiet = state === 'active' ? quietSince(db, rec.key, nowMs) : null;
      const fresh = untaken.get(rec.key);
      if (state !== 'waiting' && state !== 'parked' && !quiet && !fresh) continue;
      const lease = quiet ? db.stmt('SELECT session, pc FROM leases WHERE track = ?').get(rec.key) : null;
      const last = rowOf(db.stmt(ROW + ' WHERE track = ? ORDER BY ' + NEWEST_FIRST + ' LIMIT 1').get(rec.key));
      const born = last ? Date.parse(last.fields.created) : NaN;
      const ws = rec.fields.workstream ? loadRecord(db, rec.fields.workstream) : null;
      /* the Tracks tab's tile names the workstream and draws the bar */
      const g = fresh || trackGraph(db, rec.key, nowMs);
      rows.push({
        track: rec.fields.id, key: rec.key, name: rec.fields.name, workstream: ws ? ws.fields.id : null,
        workstreamName: ws ? ws.fields.name || '' : '', goal: rec.fields.goal || null, done: g.done, total: g.total, state,
        stalled: isStalled(db, rec, state, nowMs), noHandoff: noHandoff(db, rec.key, state), parkReason: rec.fields.parkReason || null,
        ...unparkOf(db, rec, state), chain: chainOf(db, rec.key).text,
        handoff: last ? last.fields.id : null, handoffStatus: last ? last.fields.status : null, focus: last ? last.fields.focus : null,
        created: last ? last.fields.created : null, ...(last && historyOf(db, rec.key, last) ? { history: true } : {}), ageMs: Number.isFinite(born) ? nowMs - born : null,
        age: Number.isFinite(born) ? ageText(nowMs - born) : '', waitingOnUser: last ? waitingOf(last.fields) : [],
        verify: last ? last.verify : [], resume: '/askerdo resume ' + rec.fields.id + (quiet ? ' --take-over' : ''),
        ...(quiet ? { quietSince: quiet, holder: { session: lease.session, pc: lease.pc || null } } : {}),
        ...(fresh ? { ready: fresh.ready, from: fresh.from } : {}),
      });
    }
    rows.sort((a, b) => (a.created === b.created ? a.track.localeCompare(b.track, 'en', { numeric: true })
      : a.created === null ? 1 : b.created === null ? -1 : Date.parse(a.created) - Date.parse(b.created)));
    return { rows };
  });
}
