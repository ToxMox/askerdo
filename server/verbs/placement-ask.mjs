/* The placement question: found work the board does not
   file at once is asked of the user in the filing call itself; the item rides the question whole. */
import { KEY_ORDERS, talkWord } from '../records.mjs';
import { REASONS, clause, one, sentence, splitReason, workOf } from '../placement-work.mjs';
import { TrackRefusal, loadRecord, writeFront } from './graph.mjs';
import { resolveRecord } from './labels.mjs';
import { BOARD_ASKS, PLACEMENT_LABEL, pressTable } from './placement-seam.mjs';
import { register, sharesProject } from './questions.mjs';
import { openOn, stateOf, trackMoved } from './tracks.mjs';
import { unparkWords } from './upkeep.mjs';
import { shownSectionsOf } from './work.mjs';

const given = (v) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length);

/* The reason the question shows: last's line, else the why-elsewhere line, else an inbox's unplaced,
   without the work a client put after it. */
const reasonKey = (asked = {}) => REASONS.find((k) => typeof asked[k] === 'string' && one(asked[k]));
export const reasonOf = (asked = {}) => { const k = reasonKey(asked); return k ? splitReason(asked[k]).reason : ''; };

/* What an asked filing lacks, in words, or null: the reason, and new work's description,
   which the user's press creates it with (`draft` null for an existing task). No `here` says nothing on the held track waits. */
export function placementLacks(asked, heldId, draft = null) {
  const miss = [];
  if (!reasonOf(asked)) miss.push('the reason the question shows (last with why nothing on ' + heldId + ' needs it sooner, or whyElsewhere with why ' + heldId + ' does not cover it)');
  if (draft && !one(draft.description)) miss.push("a description, the job the new task holds and what done looks like, which the user's press creates it with (on the CLI --description)");
  return miss.length ? 'This filing is asked of the user, and it lacks ' + miss.join(', and ') : null;
}

const taskWords = (db, ids) => ids.map((id) => {
  const e = resolveRecord(db, id, { kinds: ['task'] });
  return id + (e ? ' (' + one(e.front.name) + ')' : '');
}).join(', ');

/* a workstream's project by its whole shared name: its first repo, else its first folder; '' for none */
function projectOf(db, wsKey) {
  const ws = wsKey ? loadRecord(db, wsKey) : null;
  if (!ws) return '';
  return one([].concat(ws.fields.projectRepos || [])[0] || [].concat(ws.fields.projects || [])[0] || '').replace(/\\/g, '/');
}
/* a shared name as a person reads it, as lib/project-id.mjs shortName */
const shortName = (name) => String(name || '').split('/').filter(Boolean).pop() || '';

/* the fields of a workstream, by key, for sharesProject; {} for none */
const wsFields = (db, wsKey) => (wsKey && loadRecord(db, wsKey) || { fields: {} }).fields;

/* a track or workstream by id and name, with its project when its projects do not
   include the held track's (`home`, the held workstream's fields) */
function placeWords(db, id, kind, home) {
  const e = resolveRecord(db, String(id), { kinds: [kind] });
  if (!e) return String(id);
  const wsKey = kind === 'track' ? e.front.workstream : e.key;
  const project = projectOf(db, wsKey);
  const away = project && !sharesProject(home || {}, wsFields(db, wsKey));
  return e.label + ' (' + [one(e.front.name), away ? 'in the ' + shortName(project) + ' project' : ''].filter(Boolean).join(', ') + ')';
}
/* the bare track and workstream ids in a board line (an unpark event, a wake, the board's own reason), named */
const namedIn = (db, text, home) => one(text).replace(/\b(TR|WS)-\d+\b(?! \()/g, (id) => placeWords(db, id, id.startsWith('TR') ? 'track' : 'workstream', home));

const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
const DAY = 86400000;

/* when a track's work gets done and by whom, from who holds it now */
function pickedUp(db, id, words, nowMs) {
  const rec = resolveRecord(db, String(id), { kinds: ['track'] });
  if (!rec) return 'waits on ' + words;
  const track = loadRecord(db, rec.key);
  const state = stateOf(db, track);
  if (state === 'parked') {
    const opens = unparkWords(db, track.fields.unparkWhen);
    return 'waits: ' + words + ' is parked' + (opens ? ' and opens ' + opens : ' until someone opens it again');
  }
  const open = openOn(db, rec.key).length;
  const days = Math.floor((nowMs - (trackMoved(db, track) ?? (Date.parse(track.fields.updated) || nowMs))) / DAY);
  const quiet = days >= 1 ? ', quiet for ' + plural(days, 'day') : '';
  if (state !== 'active') return 'waits until someone picks up ' + words + (quiet || (state === 'new' ? ', which nobody has started' : ''));
  const holds = talkWord((db.stmt('SELECT session FROM leases WHERE track = ?').get(rec.key) || {}).session);
  return (quiet ? 'waits for the ' + holds + ' that holds ' + words + quiet : 'done by the ' + holds + ' working on ' + words) + (open ? ', beside its ' + plural(open, 'open task') : '');
}

/* the event of an asked wake or parked track in words: "T-5 (name) is done" */
function eventWords(db, v, home) {
  const [kind, on] = typeof v === 'object' ? [v.kind, v.on] : one(v).split(' ');
  const past = { 'track-ends': ' ends', 'task-completes': ' is done', 'question-answered': ' is answered' }[kind];
  if (!past || !on) return namedIn(db, typeof v === 'object' ? kind + ' ' + on : v, home);
  return (kind === 'task-completes' ? taskWords(db, [on]) : kind === 'track-ends' ? placeWords(db, on, 'track', home) : on) + past;
}

/* The place asked for, as what it means for the work: the answer, the same after "I recommend", and what happens.
   `lastAt`: where a last on the held track lands now ({ after, before }), so the row names what it will wait on. */
function askedPlace(db, a, { held, heldId, home, lastAt, nowMs }) {
  const ahead = a.before && a.before.length ? ', and goes ahead of ' + taskWords(db, [].concat(a.before)) : '';
  const nameOf = (id, kind) => { const e = resolveRecord(db, String(id), { kinds: [kind] }); return e ? one(e.front.name) : String(id); };
  if (a.onto) {
    const t = resolveRecord(db, String(a.onto), { kinds: ['task'] });
    const on = t ? db.stmt('SELECT r.label FROM track_items ti JOIN records r ON r.key = ti.track WHERE ti.task = ?').get(t.key) : null;
    return { option: 'Make it part of ' + a.onto, doing: 'making it part of ' + a.onto, then: 'done as a step of ' + taskWords(db, [a.onto]) + (on && on.label !== heldId ? '; ' + pickedUp(db, on.label, placeWords(db, on.label, 'track', home), nowMs) : '') };
  }
  const later = /^\s*next-session\s*$/i.test(String(a.wake || ''));
  if (a.unparkWhen) {
    const event = eventWords(db, a.unparkWhen, home);
    return { option: 'Start it later, on its own track', doing: 'starting it later on its own track',
      then: 'waits until ' + event + ', then someone has to pick up the new track' + (a.newTrack ? ' "' + one(a.newTrack) + '"' : '') };
  }
  if (a.track && a.track !== heldId) {
    const name = nameOf(a.track, 'track');
    return { option: 'Leave it for ' + name, doing: 'leaving it for ' + name, then: pickedUp(db, a.track, placeWords(db, a.track, 'track', home), nowMs) + (later ? ', in a later thread or session' : '') + ahead };
  }
  if (a.wake && !later) {
    const at = 'the inbox' + (a.workstream ? ' of ' + placeWords(db, a.workstream, 'workstream', home) : '');
    const day = typeof a.wake === 'string' && /^\s*\d{4}-\d{2}-\d{2}\s*$/.test(a.wake), today = /^\s*today\s*$/i.test(String(a.wake));
    const when = today ? '' : day ? one(a.wake) : eventWords(db, a.wake, home);
    return today ? { option: 'Leave it in the inbox', doing: 'leaving it in the inbox', then: 'waits in ' + at + ' until someone there picks it up' }
      : { option: 'Set it aside' + (day ? ' until ' + when : ''), doing: 'setting it aside', then: 'nobody works on it until ' + when + ', when it comes back in ' + at + ' to be picked up' };
  }
  if (later) return { option: 'Leave it for later', doing: 'leaving it for later', then: 'done by the next thread or session that takes up ' + held };
  const at = lastAt || {};
  const after = [].concat(at.after || []);
  return { option: 'Do it last', doing: 'doing it last', then: 'done last on ' + held + (after.length ? ', after ' + taskWords(db, after) : '')
    + (at.before ? ', before ' + taskWords(db, [at.before]) + ', the closing review' : '') + ahead };
}

/* where the work was found: the task a close or a move left it from, else the one its session has in hand */
function foundOn(db, from, session, heldKey) {
  if (from && from.task && from.via !== 'place') return resolveRecord(db, String(from.task), { kinds: ['task'] });
  if (!session) return null;
  const row = db.stmt(`SELECT rt.task FROM runs r JOIN run_tasks rt ON rt.run = r.id JOIN track_items ti ON ti.task = rt.task
    WHERE r.session = ? AND r.worker = 'session' AND r.ended IS NULL AND ti.track = ? ORDER BY r.started DESC, r.id DESC LIMIT 1`).get(session, heldKey);
  return row ? resolveRecord(db, row.task, { kinds: ['task'] }) : null;
}

/* The project the question files under, as the third-wake ask finds it. */
function repoOf(db, wsKey) {
  const ws = wsKey ? loadRecord(db, wsKey) : null;
  return { ws, repo: ws ? ([].concat(ws.fields.projectRepos || [])[0] || [].concat(ws.fields.projects || [])[0] || ws.fields.name) : 'askerdo' };
}

/* askPlacement(db, placement, c): `placement` is the question's placement key less outcome and created;
   the held track by id; `lastAt` (not stored) words where a last lands; `ready` ({ before? }, stored as { before })
   offers the ready-now press beside a last, filed at the before stored here. Registers through the third wake's register and returns its result. */
export function askPlacement(db, placement, c) {
  const p = placement || {};
  const heldRec = p.track ? resolveRecord(db, String(p.track), { kinds: ['track'] }) : null;
  if (!heldRec) throw new TrackRefusal('a placement question names the track the filing session holds');
  const heldId = heldRec.label;
  const home = wsFields(db, heldRec.front.workstream);
  const held = placeWords(db, heldId, 'track', home);
  const lacks = placementLacks(p.asked, heldId, p.task ? null : p.draft || {});
  if (lacks) throw new TrackRefusal(lacks + '. Nothing was filed.');
  /* no here, nothing on the held track waits on the work, so no do-it-here press */
  const here = p.here ? { after: [].concat(p.here.after || []), before: [].concat(p.here.before || []), ...(p.here.ready ? { ready: true } : {}) } : null;
  const asked = Object.fromEntries(Object.entries(p.asked || {}).filter(([, v]) => given(v)));
  const item = p.task ? resolveRecord(db, String(p.task), { kinds: ['task'] }) : null;
  /* the head is the work's name whole; the card is built around the work and what each answer does to it */
  const name = one(item ? item.front.name : p.draft && p.draft.name) || 'Found work';
  const reasonIn = reasonKey(asked);
  const sent = splitReason(reasonIn ? asked[reasonIn] : '');
  if (sent.work) asked[reasonIn] = sent.reason;
  const own = workOf(item ? shownSectionsOf(loadRecord(db, item.key).body || '') : p.draft || {}, name);
  const work = sent.work && (sent.work.problem || !own.problem) ? sent.work : own;
  const nowMs = (c.date || new Date()).getTime();
  const place = askedPlace(db, asked, { held, heldId, home, lastAt: p.lastAt, nowMs });
  /* a last's words name lastAt.after already */
  const named = new Set([].concat((p.lastAt || {}).after || []).map(String));
  const once = (ids) => (ids.length ? ', once ' + taskWords(db, ids) + (ids.length === 1 ? ' is' : ' are') + ' done' : '');
  const waits = once([].concat(asked.after || []).map(String).filter((id) => !named.has(id)));
  const needs = here ? here.before : [];
  const others = openOn(db, heldRec.key).filter((t) => !item || t.key !== item.key).length;
  /* the ready press puts it first among the track's ready work */
  const who = talkWord(p.session || c.session);
  const by = 'by the ' + who + (item ? ' that asks' : ' that found it');
  const next = (after) => ({ then: 'done next, ' + by + once(after), ...(others ? { catch: 'the ' + plural(others, 'other open task') + ' there wait' + (others === 1 ? 's' : '') + ' longer' } : {}) });
  const ROW = {
    here: here && (here.ready ? { option: 'Do it next', ...next(here.after) }
      : { option: needs.length ? 'Do it before ' + needs.join(' and ') : 'Do it here', then: 'done ' + by + (needs.length ? ', before ' + taskWords(db, needs) : '') + once(here.after),
        ...(needs.length ? { catch: needs.join(' and ') + (needs.length === 1 ? ' waits' : ' wait') + ' for it' } : {}) }),
    asked: { option: place.option, then: place.then + waits, ...(needs.length ? { catch: needs.join(' and ') + (needs.length === 1 ? ' goes' : ' go') + ' ahead without it' } : {}) },
    ready: { option: 'Do it next', ...next([]) },
    talk: { option: "Let's talk where it fits", then: 'nothing happens to it until you two settle it' },
    drop: { option: 'Drop it', then: item ? item.label + ' stays where it is, and the ' + who + ' hears you do not want it done' : 'nobody does it, and it is forgotten unless it comes up again',
      ...(work.ifDropped ? { catch: clause(work.ifDropped) } : {}) },
  };
  /* the letters are the answer side's own table, so a press and a typed token mean the same row */
  const letters = Object.entries(pressTable({ here, ready: Boolean(p.ready) }));
  const rows = letters.map(([type, o]) => ({ type, ...ROW[o] }));
  const pick = Object.fromEntries(letters.map(([type, o]) => [o, type])).asked;
  /* a general question; the answers name the places, so the ask names none */
  const ask = 'Should ' + (item ? item.label : 'this') + ' be done, and when?';
  const found = item ? null : foundOn(db, p.from, c.session, heldRec.key);
  const wait = needs.length ? taskWords(db, needs) + ' should not finish without it' : 'nothing waits for it';
  const why = [work.problem || work.said, work.change && 'What will be done: ' + work.change, work.size && 'Size: ' + work.size,
    /* the held track is named here, so a "this track" in the reason has one reading */
    (item ? 'The ' + who + ' asking works on ' : 'Found ' + (found ? 'while working on ' + found.label + ' (' + one(found.front.name) + '), on ' : 'by the ' + who + ' working on ')) + held + ', where ' + wait,
    'I recommend ' + place.doing + ': ' + reasonOf(asked)].filter(Boolean).map(sentence).join(' ');
  const { ws, repo } = repoOf(db, heldRec.front.workstream);
  /* the board words this question, so the length notes are not the session's to act on */
  const { warnings: _notes, ...r } = register(db, {
    kind: 'general', name, ask, why, blocking: false, pick, session: c.session, projectRepo: repo, workstream: ws ? ws.fields.id : undefined,
    track: heldId, labels: [PLACEMENT_LABEL], [BOARD_ASKS]: true,
    options: rows,
  }, { by: c.by, pc: c.pc, ...(c.session ? { session: c.session } : {}), ...(c.date ? { now: c.date } : {}) });
  const stored = {
    session: c.session, track: heldId, ...(item ? { task: item.label } : { draft: draftOf(p.draft) }), here, asked, ...(p.ready ? { ready: { before: [].concat(p.ready.before || []) } } : {}),
    from: Object.fromEntries(Object.entries(p.from || { via: 'place' }).filter(([, v]) => given(v))),
  };
  writeFront(db, loadRecord(db, r.key), { placement: stored }, KEY_ORDERS.question);
  return r;
}

/* The item whole, in the draft's own keys. */
export function draftOf(f = {}) {
  const out = {};
  for (const k of ['name', 'description', 'intent', 'runBy', 'priority', 'labels']) if (given(f[k])) out[k] = f[k];
  return out;
}
