/* The placement question: found work the board does not
   file at once is asked of the user in the filing call itself; the item rides the question whole. */
import { KEY_ORDERS } from '../records.mjs';
import { TrackRefusal, loadRecord, writeFront } from './graph.mjs';
import { resolveRecord } from './labels.mjs';
import { BOARD_ASKS, PLACEMENT_LABEL, pressTable } from './placement-seam.mjs';
import { register, sharesProject } from './questions.mjs';
import { shownSectionsOf } from './work.mjs';

const one = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
/* a line as a plain sentence: a capital first, a stop last */
const sentence = (v) => { const s = one(v); return !s ? '' : s[0].toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? '' : '.'); };
const given = (v) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length);

/* what the work is, for the card's lead: the intent, else the description's first sentence
   past where it was found (a lead such as "Field bug from X (TR-n, date)."), whole, never cut */
const FOUND_LEAD = /^(?:found|field bug|filed|reported|seen)\b/i;
const FOUND_AT = /\s*\((?=[^()]*(?:\b(?:TR|WS)-\d+|\d{4}-\d{2}-\d{2}))[^()]*\)/g;
export function workOf(f = {}, name = '') {
  /* a record's sections come capitalized (shownSectionsOf), a draft's fields lower case */
  const intent = one(f.intent ?? f.Intent);
  if (intent) return intent;
  const said = one(f.description ?? f.Description).split(/(?<=[.!?])\s+(?=[A-Z"'(*])/).map((s) => s.replace(FOUND_AT, '').trim())
    .find((s) => /\w/.test(s) && !FOUND_LEAD.test(s));
  return said && said.toLowerCase() !== one(name).toLowerCase() ? said : '';
}

/* The reason the question shows: last's line, else the why-elsewhere line, else an inbox's unplaced. */
export const reasonOf = (asked = {}) => [asked.last, asked.whyElsewhere, asked.unplaced].map((v) => (typeof v === 'string' ? one(v) : '')).find(Boolean) || '';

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

function hereWords(db, held, here) {
  if (here.ready) return readyWords(db, held, []) + (here.after.length ? ', after ' + taskWords(db, here.after) : '');
  const parts = [];
  if (here.before.length) parts.push('before ' + taskWords(db, here.before));
  if (here.after.length) parts.push('after ' + taskWords(db, here.after));
  return 'on ' + held + (parts.length ? ', ' + parts.join(', ') : ', the next thing taken');
}

/* the ready-now press files first among the held track's ready work */
const readyWords = (db, held, before) => 'on ' + held + ', ready now and first among its ready work'
  + (before && before.length ? ', before ' + taskWords(db, [].concat(before)) + ', the closing review' : '');

/* `lastAt`: where a last on the held track lands now ({ after, before }), so the row names what it will wait on;
   `held`: the held track in words, `heldId` its id, `home` its workstream's fields */
function askedWords(db, held, a, lastAt = null, heldId = '', home = {}) {
  if (a.onto) return 'as a step of ' + taskWords(db, [a.onto]);
  const later = /^\s*next-session\s*$/i.test(String(a.wake || '')) ? ', for a later session' : '';
  if (a.unparkWhen) return 'on a new parked track' + (a.newTrack ? ' "' + one(a.newTrack) + '"' : '') + ' that opens at ' + namedIn(db, a.unparkWhen, home);
  if (a.track && a.track !== heldId) return 'on ' + placeWords(db, a.track, 'track', home) + later + (a.before && a.before.length ? ', before ' + taskWords(db, [].concat(a.before)) : '');
  if (a.wake && !later) return 'in the inbox' + (a.workstream ? ' of ' + placeWords(db, a.workstream, 'workstream', home) : '')
    + ', waking ' + namedIn(db, typeof a.wake === 'object' ? a.wake.kind + ' ' + a.wake.on : a.wake, home);
  if (later) return 'on ' + held + later;
  const at = lastAt || {};
  const after = [].concat(at.after || []);
  return 'last on ' + held + (after.length ? ', after ' + taskWords(db, after) : '')
    + (at.before ? ', before ' + taskWords(db, [at.before]) + ', the closing review' : '')
    + (a.before && a.before.length ? ', before ' + taskWords(db, [].concat(a.before)) : '');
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
  /* the head is the work's name whole, and the why leads with what the work is */
  const name = one(item ? item.front.name : p.draft && p.draft.name) || 'Found work';
  const what = workOf(item ? shownSectionsOf(loadRecord(db, item.key).body || '') : p.draft || {}, name);
  /* the session's reason is framed as about the held track, so a "this track" in it has one reading */
  const said = reasonOf(asked);
  const lead = !said ? '' : said === one(asked.last) ? 'Why last on ' + held + ', the track the session holds: '
    : said === one(asked.whyElsewhere) ? 'Why not on ' + held + ', the track the session holds: ' : 'Why it waits: ';
  const reason = said ? lead + said : '';
  const at = here ? hereWords(db, held, here) : 'nothing on ' + held + ' needs it sooner';
  const there = askedWords(db, held, asked, p.lastAt, heldId, home);
  const ready = p.ready ? readyWords(db, held, p.ready.before) : null;
  /* the ready press puts it first among the track's ready work */
  const readySaid = 'ready now, taken next';
  /* a last's Asked words name lastAt.after already */
  const named = new Set([].concat((p.lastAt || {}).after || []).map(String));
  const after = [].concat(asked.after || []).map(String).filter((id) => !named.has(id));
  const waits = after.length ? ', after ' + taskWords(db, after) : '';
  const ROW = {
    here: { option: 'Do it on this track', then: 'it is created ' + at },
    asked: { option: 'Put it where asked', then: 'it is created ' + there + waits + ', as the session asks' },
    ready: { option: readySaid[0].toUpperCase() + readySaid.slice(1), then: 'it is created ' + ready + ', waiting on no other task' },
    talk: { option: "Let's talk where it fits", then: 'nothing is created; the session lays out the places and files the one you settle' },
    drop: { option: 'Drop it', then: 'nothing is created; your word stays in the answer' },
  };
  /* the letters are the answer side's own table, so a press and a typed token mean the same row */
  const letters = Object.entries(pressTable({ here, ready: Boolean(ready) }));
  const rows = letters.map(([type, o]) => ({ type, ...ROW[o] }));
  const L = Object.fromEntries(letters.map(([type, o]) => [o, type]));
  const pick = L.asked;
  /* a general question; the answers name the places, so the ask names none, and its why says what the work is and why the user is asked */
  const ask = 'Where should ' + (item ? item.label : 'this new task') + ' go?';
  const why = [what, reason].filter(Boolean).map(sentence).join(' ');
  const { ws, repo } = repoOf(db, heldRec.front.workstream);
  /* the board words this question, so the length notes are not the session's to act on */
  const { warnings: _notes, ...r } = register(db, {
    kind: 'general', name, ask, why, blocking: false, pick, session: c.session, projectRepo: repo, workstream: ws ? ws.fields.id : undefined,
    track: heldId, labels: [PLACEMENT_LABEL], [BOARD_ASKS]: true,
    options: rows,
  }, { by: c.by, pc: c.pc, ...(c.session ? { session: c.session } : {}), ...(c.date ? { now: c.date } : {}) });
  const stored = {
    session: c.session, track: heldId, ...(item ? { task: item.label } : { draft: draftOf(p.draft) }), here, asked, ...(ready ? { ready: { before: [].concat(p.ready.before || []) } } : {}),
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
