/* The placement question: found work the board does not
   file at once is asked of the user in the filing call itself; the item rides the question whole. */
import { KEY_ORDERS, talkWord } from '../records.mjs';
import { REASONS, clause, one, sentence, splitReason, workOf } from '../placement-work.mjs';
import { TrackRefusal, loadRecord, writeFront } from './graph.mjs';
import { resolveRecord } from './labels.mjs';
import { wouldFile } from './placement-answer.mjs';
import { BOARD_ASKS, PLACEMENT_LABEL, pressTable } from './placement-seam.mjs';
import { placeName, projectsOf, rehearse, taskWords } from './placement-spot.mjs';
import { register } from './questions.mjs';
import { unparkWords } from './upkeep.mjs';
import { shownSectionsOf } from './work.mjs';

const given = (v) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length);
const capital = (s) => (s && /^[a-z]/.test(s) ? s[0].toUpperCase() + s.slice(1) : s || '');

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

/* the event of an asked wake or parked track in words: "T-5 (name) is done" */
function eventWords(db, v) {
  const [kind, on] = typeof v === 'object' ? [v.kind, v.on] : one(v).split(' ');
  const past = { 'track-ends': ' ends', 'task-completes': ' is done', 'question-answered': ' is answered' }[kind];
  if (!past || !on) return typeof v === 'object' ? kind + ' ' + on : one(v);
  return (kind === 'task-completes' ? taskWords(db, on) : placeName(db, on, kind === 'track-ends' ? 'track' : 'question')) + past;
}

/* The place asked for: the ask, its yes and, where no task stands beside it, what the yes does. The ask names
   the track the thread holds and the project of each, once when it is the same one; each answer names its own track and project whole. */
function askedPlace(db, a, { heldId, heldWs, what, who }) {
  const held = placeName(db, heldId);
  const wsOf = (id, kind) => { const e = resolveRecord(db, String(id), { kinds: [kind] }); return e && (kind === 'track' ? e.front.workstream : e.key); };
  const both = (place, ws) => {
    const p = projectsOf(db, ws, heldWs), at = (name) => (name ? ' in ' + name : '');
    const same = !p.away && p.name && p.name === p.home;
    return { ...p, text: same ? place + ' instead of ' + held + ', both in ' + p.name : place + at(p.name) + ' instead of ' + held + at(p.home) };
  };
  const home = projectsOf(db, heldWs, heldWs).name, inHome = home ? ' in ' + home : '';
  const yesIn = (p) => (p.name ? ' in ' + p.name : '');
  if (a.onto) {
    const t = resolveRecord(db, String(a.onto), { kinds: ['task'] });
    const on = t ? db.stmt('SELECT r.label, r.workstream FROM track_items ti JOIN records r ON r.key = ti.track WHERE ti.task = ?').get(t.key) : null;
    const step = 'Can ' + what + ' be a step of ' + taskWords(db, a.onto);
    if (!on || on.label === heldId) return { ask: step + ' on ' + held + inHome + '?', yes: 'Yes, make it a step of ' + taskWords(db, a.onto) + inHome };
    const p = both(placeName(db, on.label), on.workstream);
    return { ask: step + ' on ' + p.text + '?', yes: 'Yes, make it a step of ' + taskWords(db, a.onto) + yesIn(p) };
  }
  const later = /^\s*next-session\s*$/i.test(String(a.wake || ''));
  if (a.unparkWhen) {
    const p = projectsOf(db, wsOf(a.workstream, 'workstream') || heldWs, heldWs), event = eventWords(db, a.unparkWhen);
    return { ask: 'Can ' + what + ' wait on a new track' + (p.name ? ' in ' + p.name : '') + ' until ' + event + '?', yes: 'Yes, give it a new track' + yesIn(p),
      then: (a.newTrack ? '"' + one(a.newTrack) + '" opens' : 'The new track opens') + ' when ' + event };
  }
  if (a.track && a.track !== heldId) {
    const p = both(placeName(db, a.track), wsOf(a.track, 'track')), t = resolveRecord(db, String(a.track), { kinds: ['track'] });
    const opens = t && t.front.status === 'parked' ? unparkWords(db, loadRecord(db, t.key).fields.unparkWhen) || 'when someone opens it again' : '';
    return { ask: 'Can ' + what + ' go on ' + p.text + (later ? ', for a later ' + who : '') + '?', yes: 'Yes, put it on ' + placeName(db, a.track) + yesIn(p) + (later ? ' for a later ' + who : ''),
      more: opens ? 'the track is parked and opens ' + opens : '' };
  }
  if (a.wake && !later) {
    const ws = a.workstream ? wsOf(a.workstream, 'workstream') : heldWs, p = projectsOf(db, ws, heldWs);
    const day = typeof a.wake === 'string' && /^\s*(?:\d{4}-\d{2}-\d{2}|today)\s*$/i.test(a.wake), today = day && /today/i.test(a.wake);
    const when = today ? '' : ' until ' + (day ? one(a.wake) : eventWords(db, a.wake));
    const rec = ws ? loadRecord(db, ws) : null;
    return { ask: 'Can ' + what + ' wait in the inbox' + (rec ? ' of ' + placeName(db, rec.fields.id, 'workstream') : '') + (p.name ? ' in ' + p.name : '') + when + '?', yes: 'Yes, leave it in the inbox' + yesIn(p),
      then: today ? 'It waits there until someone picks it up' : 'Nobody works on it until then' };
  }
  if (later) return { ask: 'Can ' + what + ' wait on ' + held + inHome + ' for a later ' + who + '?', yes: 'Yes, leave it on ' + held + inHome + ' for a later ' + who };
  if (given(a.last)) return { ask: 'Can ' + what + ' go last on ' + held + inHome + '?', yes: 'Yes, put it last on ' + held + inHome, last: true };
  return { ask: 'Can ' + what + ' go on ' + held + inHome + '?', yes: 'Yes, put it on ' + held + inHome };
}

const IDEA = /\b(?:idea|feature|enhancement)\b/i, BUG = /\bbug\b/i;
/* the work's own line: a fault, or an idea when its filing calls it one or names nothing wrong */
function workPoint(work, name, labels) {
  const said = work.problem || work.said;
  if (!said) return '';
  const tags = [].concat(labels || []).join(' ');
  const idea = IDEA.test(tags) || (!work.problem && !BUG.test(tags + ' ' + name));
  return (idea ? 'The idea: ' : "What's wrong: ") + sentence(said);
}

/* The project the question files under, as the third-wake ask finds it. */
function repoOf(db, wsKey) {
  const ws = wsKey ? loadRecord(db, wsKey) : null;
  return { ws, repo: ws ? ([].concat(ws.fields.projectRepos || [])[0] || [].concat(ws.fields.projects || [])[0] || ws.fields.name) : 'askerdo' };
}

/* askPlacement(db, placement, c): `placement` is the question's placement key less outcome and created;
   the held track by id; `ready` ({ before? }, stored as { before }) offers the ready-now press beside a last,
   filed at the before stored here. Registers through the third wake's register and returns its result. */
export function askPlacement(db, placement, c) {
  const p = placement || {};
  const heldRec = p.track ? resolveRecord(db, String(p.track), { kinds: ['track'] }) : null;
  if (!heldRec) throw new TrackRefusal('a placement question names the track the filing session holds');
  const heldId = heldRec.label;
  const lacks = placementLacks(p.asked, heldId, p.task ? null : p.draft || {});
  if (lacks) throw new TrackRefusal(lacks + '. Nothing was filed.');
  /* no here, nothing on the held track waits on the work, so no do-it-here press */
  const here = p.here ? { after: [].concat(p.here.after || []), before: [].concat(p.here.before || []), ...(p.here.ready ? { ready: true } : {}) } : null;
  const asked = Object.fromEntries(Object.entries(p.asked || {}).filter(([, v]) => given(v)));
  const item = p.task ? resolveRecord(db, String(p.task), { kinds: ['task'] }) : null;
  /* the record keeps the work's name whole; the told text shortens it */
  const name = one(item ? item.front.name : p.draft && p.draft.name) || 'Found work';
  const reasonIn = reasonKey(asked);
  const sent = splitReason(reasonIn ? asked[reasonIn] : '');
  if (sent.work) asked[reasonIn] = sent.reason;
  const own = workOf(item ? shownSectionsOf(loadRecord(db, item.key).body || '') : p.draft || {}, name);
  const work = sent.work && (sent.work.problem || !own.problem) ? sent.work : own;
  const who = talkWord(p.session || c.session);
  const place = askedPlace(db, asked, { heldId, heldWs: heldRec.front.workstream, what: item ? taskWords(db, item.label) : 'this', who });
  const stored = {
    session: c.session, track: heldId, yesFirst: true, ...(item ? { task: item.label } : { draft: draftOf(p.draft) }), here, asked, ...(p.ready ? { ready: { before: [].concat(p.ready.before || []) } } : {}),
    from: Object.fromEntries(Object.entries(p.from || { via: 'place' }).filter(([, v]) => given(v))),
  };
  /* each spot is read off the filing its press would make now; a place that would be refused says what was sent */
  const sentWords = (at = {}) => [['after', at.after], ['before', at.before]].filter(([, v]) => given(v)).map(([k, v]) => k + ' ' + [].concat(v).map((id) => taskWords(db, id)).join(' and ')).join(', ');
  const spot = (press, at) => capital(rehearse(db, () => wouldFile(db, stored, press, { session: c.session, pc: c.pc, now: c.date })) || sentWords(at));
  const held = placeName(db, heldId), home = projectsOf(db, heldRec.front.workstream, heldRec.front.workstream).name;
  const onHeld = ' on ' + held + (home ? ' in ' + home : ''), first = 'Yes, but do it first' + onHeld;
  const ROW = {
    here: here && { option: !here.ready ? (place.last ? 'No, put it earlier' : 'No, put it') + onHeld : place.last ? first : 'No, do it first' + onHeld, then: spot('here', here) },
    asked: { option: place.yes, then: place.then || [spot('asked', asked), place.more].filter(Boolean).join('; ') },
    ready: p.ready && { option: first, then: spot('ready', p.ready) },
    talk: { option: "Let's talk" },
    drop: item ? { option: 'No, leave it where it is', then: work.ifDropped ? capital(clause(work.ifDropped)) : 'Nothing changes' }
      : { option: work.problem ? "Don't fix it" : "Don't do it", then: work.ifDropped ? capital(clause(work.ifDropped)) : 'Nobody does it' },
  };
  /* the letters are the answer side's own table, so a press and a typed token mean the same row */
  const letters = Object.entries(pressTable(stored));
  const rows = letters.map(([type, o]) => ({ type, ...Object.fromEntries(Object.entries(ROW[o]).filter(([, v]) => v)) }));
  const pick = letters.find(([, o]) => o === 'asked')[0];
  /* a general question; its why holds the labelled points pointsOf reads back */
  const why = [workPoint(work, name, item ? item.front.labels : (p.draft || {}).labels), (place.last ? 'Why last: ' : 'Why there: ') + sentence(reasonOf(asked))].filter(Boolean).join(' ');
  const { ws, repo } = repoOf(db, heldRec.front.workstream);
  /* the board words this question, so the length notes are not the session's to act on */
  const { warnings: _notes, ...r } = register(db, {
    kind: 'general', name, ask: place.ask, why, blocking: false, pick, session: c.session, projectRepo: repo, workstream: ws ? ws.fields.id : undefined,
    track: heldId, labels: [PLACEMENT_LABEL], [BOARD_ASKS]: true,
    options: rows,
  }, { by: c.by, pc: c.pc, ...(c.session ? { session: c.session } : {}), ...(c.date ? { now: c.date } : {}) });
  writeFront(db, loadRecord(db, r.key), { placement: stored }, KEY_ORDERS.question);
  return r;
}

/* The item whole, in the draft's own keys. */
export function draftOf(f = {}) {
  const out = {};
  for (const k of ['name', 'description', 'intent', 'runBy', 'priority', 'labels']) if (given(f[k])) out[k] = f[k];
  return out;
}
