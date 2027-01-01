/* The question verbs over the board database: today's question
   rules from the old store, each write one synchronous transaction holding
   its activity rows. No files, inbox lines or board URLs: the API and the PC
   side own those. */
import { createHash } from 'node:crypto';
import { tx } from '../db.mjs';
import { WEB } from '../paths.mjs';
import { trackPlacement } from '../track-action.mjs';
import {
  DAY_RE, KEY_ORDERS, addNote, byOf, changesOf, clockOf, dayOf, getMeta, guardHeadings, isFullStamp, isKey, kebab, labelOf, logVerb,
  mintKey, pcOfCall, putNotes, putRecord, setMeta, snoozeFlat, stampDay, stampNow, unguardHeadings,
} from '../records.mjs';
import { longAsk } from '../ask-text.mjs';
import { NO_GO, asksGo, checkShape, endedWord, fixedAnswers, gistOf, goWords, storedShape, wordsNeeded } from '../ask-shape.mjs';
import {
  ENDED, UsageError, alsoNamed, canonLabel, datedLabel, heldOn, holdsSql, isAwaiting, namedLabel, pickLabel, questionNamed, recordDay, refsFor, resolveRecord, shownFront, strList, theQuestion, theRecord,
} from './labels.mjs';
import { noteRead } from './history.mjs';
import { BY as UPKEEP, onEnding, unparkWhenOf } from './upkeep.mjs';
import { setStatus } from './tracks.mjs';
import { spelledWake } from '../web/draw.mjs';
import { isRelease, releaseLine } from './found.mjs';
import { endSessionRuns, openRunSql } from './runs.mjs';
import { isPlacement, placementAnswered, undoPlaced } from './placement-answer.mjs';
import { BOARD_ASKS, PLACEMENT_LABEL } from './placement-seam.mjs';

export { UsageError, byOf, canonLabel, snoozeFlat };

export const ANSWER_PLACEHOLDER = '(filled at close: the choice and its why)';
export const INBOX_LABEL = 'inbox';
const ASK_SHAPE = 'one plain question ending in "?" that names the options inline by letter'
  + ' with the pick marked, like "(a, my pick)" and "(b)"; the hub adds the question number at registration';

/* ---- the clock and the actor ---- */

/* `opts.now` is the questions' clock seam, as in today's store (records.mjs clockOf). */
const clockNow = (opts) => clockOf(null, opts);
const stamp = (opts) => stampNow(clockNow(opts));
const today = (opts) => dayOf(clockNow(opts));

/* A caller that names no actor acts as today's CLI did, off the input's own session or chip. */
const actingAs = (actor, input) => actor || { session: input && input.session, user: input && input.user };

const sessionOfBy = (by) => (typeof by === 'string' && by.startsWith('session:') ? by.slice(8) : null);

function log(db, actor, { at, verb, kind = 'question', front, changes, note, for: quiet }) {
  return logVerb(db, {
    ts: at, verb, kind, id: front.id || '', key: front.key, name: front.name || '',
    changes: changes || {}, by: byOf(actor), pc: actor && actor.pc, note, for: quiet,
  });
}

function snapFront(front) {
  const out = {};
  for (const [k, v] of Object.entries(front || {})) out[k] = Array.isArray(v) ? v.slice() : (v && typeof v === 'object' ? { ...v } : v);
  return out;
}

const listOf = (front, key) => (Array.isArray(front[key]) ? front[key].slice() : []);

/* ---- the front in today's key order (the old store's serializeFront) ---- */

export const KEY_ORDER = KEY_ORDERS.question;
const FRONT_LISTS = ['subscribers', 'evidence', 'gates', 'revisits', 'cites', 'labels', 'refs', 'stuck', 'labelHistory'];
const SNOOZE_KEYS = ['until', 'trigger', 'wakeOn', 'wakeStatus', 'next'];

/* Known keys first, an empty list or value left out as today's writer leaves it
   out, then any key this build does not know, in the order it came. */
function ordered(front) {
  const out = {};
  for (const key of KEY_ORDER) {
    const v = front[key];
    if (v === undefined || v === null || v === '') continue;
    if (FRONT_LISTS.includes(key)) {
      if (Array.isArray(v) && v.length) out[key] = v.slice();
    } else if (key === 'snooze') {
      const m = {};
      for (const s of SNOOZE_KEYS) if (v[s] !== undefined) m[s] = v[s];
      out.snooze = m;
    } else out[key] = v;
  }
  for (const [key, v] of Object.entries(front)) if (!KEY_ORDER.includes(key) && v !== undefined) out[key] = v;
  return out;
}

/* ---- the body (the old store's renderBody and parseQuestionFile) ---- */

const cell = (v) => String(v ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
const oneLineOf = (v) => String(v).replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ').trim();

export const OPTION_SLOTS = Object.freeze([
  ['headline', 'headline'], ['whyPick', 'why pick it'], ['whyNot', 'why not'], ['undo', 'undo'],
]);

/* The text above `## Answer`, which the record stores as its body. */
function renderBody(front, p) {
  const lines = ['[all open questions](index.md)', ''];
  lines.push('# ' + front.id + ' ' + String(front.name).replace(/\s*\r?\n\s*/g, ' '), '');
  lines.push(guardHeadings(p.gist), '');
  if (p.reverses) lines.push('## Reverses', p.reverses, '');
  if (p.reversal) lines.push('## Reversal', guardHeadings(p.reversal), '');
  lines.push('## Options');
  const slots = OPTION_SLOTS.filter(([k]) => p.options.some((o) => o[k]));
  lines.push('| type | option | gets you | costs you |' + slots.map(([, h]) => ' ' + h + ' |').join(''));
  lines.push('|-|-|-|-|' + slots.map(() => '-|').join(''));
  for (const o of p.options) {
    lines.push('| ' + cell(o.type) + ' | ' + cell(o.option) + ' | ' + cell(o.getsYou) + ' | ' + cell(o.costsYou) + ' |'
      + slots.map(([k]) => ' ' + cell(o[k]) + ' |').join(''));
  }
  lines.push('');
  for (const [heading, text] of [['## Stakes', p.stakes], ['## While this waits', p.whileThisWaits], ['## Context', p.context]]) {
    lines.push(heading);
    if (text) lines.push(guardHeadings(text));
    lines.push('');
  }
  return '\n' + lines.join('\n') + '\n';
}

/* The gist and sections of a stored question, its Answer section included. */
export function questionSections(body, answer) {
  const lines = (body + '## Answer\n' + answer).split('\n');
  let i = 0;
  while (i < lines.length && !lines[i].startsWith('# ')) i++;
  i++;
  const gist = [];
  while (i < lines.length && !lines[i].startsWith('## ')) gist.push(lines[i++]);
  const sections = {};
  while (i < lines.length) {
    const heading = lines[i++].slice(3).trim();
    const content = [];
    while (i < lines.length && !lines[i].startsWith('## ')) content.push(lines[i++]);
    sections[heading] = content.join('\n').trim();
  }
  return { gist: gist.join('\n').trim(), sections };
}

export function parseOptions(sectionText) {
  const rows = [];
  let slotAt = [];
  for (const line of String(sectionText || '').split('\n')) {
    if (!line.startsWith('|')) continue;
    const cells = line.replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    if (cells[0] === 'type') {
      slotAt = [];
      cells.forEach((h, i) => {
        const s = i >= 4 && OPTION_SLOTS.find(([, head]) => head === h.toLowerCase());
        if (s) slotAt.push([i, s[0]]);
      });
      continue;
    }
    if (cells.length < 4) continue;
    const row = { type: cells[0], option: cells[1], getsYou: cells[2], costsYou: cells[3] };
    for (const [i, k] of slotAt) if (cells[i]) row[k] = cells[i];
    rows.push(row);
  }
  return rows;
}

/* The ## Reverses text back as [{ id, name, quote, declined }] for the cards. */
export function parseReverses(text) {
  const out = [];
  let cur = null;
  for (const line of String(text || '').split('\n')) {
    const head = /^(Q[1-9]\d*) \((.*)\):$/.exec(line);
    if (head) out.push(cur = { id: head[1], name: head[2], quote: '', declined: [] });
    else if (cur && line.startsWith('>')) cur.quote = (cur.quote + ' ' + line.slice(1).trim()).trim();
    else if (cur && line.startsWith('- ')) cur.declined.push(line.slice(2).trim());
  }
  return out;
}

/* ---- answer tokens (lib/answer-token.mjs) ---- */

const isLetterType = (t) => /^[a-z]$/.test(String(t ?? '').trim());
const fold = (s) => String(s ?? '').trim().toLowerCase();
const numberOf = (id) => { const m = /^[Qq]?(\d+)$/.exec(String(id ?? '').trim()); return m ? m[1] : null; };

function parseComposed(token) {
  const m = /^(\d+)([a-z])$/.exec(fold(token));
  return m ? { number: m[1], letter: m[2] } : null;
}

function answerToken(id, type) {
  const t = String(type ?? '').trim();
  if (!isLetterType(t)) return t;
  const n = numberOf(id);
  return n === null ? t : n + t;
}

function matchesToken(id, type, typed) {
  const t = fold(typed);
  const stored = fold(type);
  if (!t || !stored) return false;
  if (t === stored) return true;
  if (!isLetterType(stored)) return false;
  const parsed = parseComposed(t);
  if (!parsed || parsed.letter !== stored) return false;
  const n = numberOf(id);
  return n === null || n === parsed.number;
}

export function answeredPick(q) {
  const m = /^\s*([A-Za-z0-9][\w-]*)\s*[.:,]/.exec(String(q.answer || ''));
  if (!m) return null;
  const num = String(q.id).replace(/^Q/i, '');
  const tok = m[1].toLowerCase();
  const hit = (q.options || []).find((o) => {
    const t = String(o.type || '').toLowerCase();
    return t && (tok === t || tok === num + t || tok === 'q' + num + t);
  });
  return hit ? String(hit.type).toLowerCase() : null;
}

/* A replaced answer's line. A note ending in a newline leaves one before it. */
const EARLIER = /^\n?Earlier answer, given /;
const REPLACED = /^\n?Earlier answer, given (\S+) and replaced by the answer above on (\S+): /;
const oneSpaced = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

/* An answer section as the answer that stands and the paragraphs kept below it. A person can write the
   words of a replaced answer's line, so `rows` decide: the question's answer and amend rows ({ verb, at,
   note }, oldest first). An amend keeps one paragraph, so they count the history from its end. */
export function splitAnswer({ answer: text, answered, updated }, rows = []) {
  const paras = String(text ?? '').split('\n\n');
  const cut = (i) => ({ stands: paras.slice(0, i).join('\n\n').trim(), kept: paras.slice(i) });
  const own = rows.slice(Math.max(0, rows.findLastIndex((r) => r.verb === 'answer')));
  const last = own.at(-1);
  if (last && last.verb === 'answer') return cut(paras.length);
  const lines = paras.flatMap((p, i) => (i && EARLIER.test(p) ? [i] : []));
  const stamps = (i) => (REPLACED.exec(paras[i]) || []).slice(1);
  if (!last) {
    /* an import with no rows: the first line inside the record's own stamps */
    const at = lines.find((i) => Date.parse(stamps(i)[0]) >= Date.parse(answered) && Date.parse(stamps(i)[1]) <= Date.parse(updated));
    return cut(at ?? paras.length);
  }
  const upTo = (i) => oneSpaced(paras.slice(0, i).join(' '));
  const from = (i) => oneSpaced(paras.slice(i).join(' '));
  const amends = own.filter((r) => r.verb === 'amend');
  const first = paras.length - amends.length;
  /* stamps alone could be the user's quote, so each paragraph must also read as its row's note */
  if (own.length > amends.length && first > 0 && isNote(upTo(first), last)
    && amends.every((r, k) => { const i = paras.length - 1 - k; return stamps(i)[1] === r.at && isNote(oneSpaced(paras[i]).replace(REPLACED, ''), own[k]); })) return cut(first);
  /* A board before this rule could leave a replaced answer in several paragraphs, or, where it opened in a
     line's words, with no line. A whole note says where the answer ends; past a cut one, the line whose
     text is the row before it does, else the first line, so an answer may come short, never with a replaced one. */
  const ends = [...lines, ...(last.note && !noteOf(last).cut ? [paras.length] : [])].filter((i) => isNote(upTo(i), last));
  const prev = own.at(-2);
  const known = noteOf(last).cut ? ends.find((i) => (stamps(i)[1] === last.at && (!prev || opensAs(from(i).replace(REPLACED, ''), prev)))
    || (prev && prev.note && from(i).startsWith(noteOf(prev).head))) : undefined;
  return cut(known ?? ends[0] ?? lines[0] ?? paras.length);
}

/* A row's note as the log keeps it: cut at 200 characters, and without the pick's words an answer opens with. */
function noteOf({ note }) {
  const said = oneSpaced(note);
  const cut = said.length >= 199 && said.endsWith('...');
  return { cut, head: cut ? said.slice(0, -3) : said };
}
const opensAs = (text, row) => { const { head } = noteOf(row); return text.startsWith(head) || text.includes('. Why: ' + head); };
function isNote(text, row) {
  const { cut, head } = noteOf(row);
  return !head || (cut ? opensAs(text, row) : text === head || text.endsWith('. Why: ' + head));
}

/* When a kept paragraph's answer was replaced. */
export const replacedOn = (p) => (REPLACED.exec(String(p ?? '')) || [])[2];

/* ---- labels, keys and references ---- */

export const isQuestionToken = (id) => /^[Qq]\d{1,15}$/.test(String(id).trim());

function idNum(id) {
  const m = /^[Qq]?(\d+)$/.exec(String(id).trim());
  if (!m) throw new UsageError('bad question id: ' + id);
  return Number(m[1]);
}

/* an old plan or thread id names the track it became */
const PREFIX_KIND = { WS: 'workstream', P: 'track', T: 'task', TR: 'track', TH: 'track', K: 'knowledge', PR: 'procedure' };

function parseWorkToken(id) {
  const raw = String(id).trim();
  const m = /^(ws|pr|p|th|tr|t|k)-([1-9]\d{0,14})$/i.exec(raw);
  if (!m) {
    if (isQuestionToken(raw)) throw new UsageError(raw.toUpperCase() + ' is a question id; this verb takes a work record id (WS-n, P-n, T-n, TR-n, TH-n, or K-n)');
    throw new UsageError('bad record id: ' + id + ' (expected WS-n, P-n, T-n, TR-n, TH-n, or K-n)');
  }
  const prefix = m[1].toUpperCase();
  return { kind: PREFIX_KIND[prefix], prefix, id: prefix + '-' + Number(m[2]) };
}

function refTokenOf(value, key, prefix) {
  if (value === undefined) return undefined;
  const prefixes = [].concat(prefix);
  const want = key + ' must be a ' + prefixes[0] + '-n id';
  if (typeof value !== 'string') throw new UsageError(want);
  if (isKey(value.trim())) return value.trim();
  const dated = datedLabel(value);
  let t;
  try { t = parseWorkToken(dated ? dated.label : value); } catch { throw new UsageError(want + ': ' + value); }
  if (!prefixes.includes(t.prefix)) throw new UsageError(want + ': ' + value);
  return dated ? value.trim() : t.id;
}

/* A track, or an old plan or thread id, which resolves to the track it became. */
const TRACK_IDS = ['TR', 'P', 'TH'];

const entryOf = (r) => { const front = JSON.parse(r.fields); return { key: r.key, kind: r.kind, front, label: String(front.id || '') }; };

/* labels.mjs resolveRecord on the questions' day. */
export const resolve = (db, token, kinds, d = dayOf()) => resolveRecord(db, token, { kinds: kinds || undefined, day: d });

/* A scoping reference to the key it stores; one no record holds is refused by name. */
function refFor(db, token, kind, d) {
  const raw = String(token).trim();
  const e = theRecord(db, raw, { kinds: [kind], day: d });
  if (e) return e.key;
  throw new UsageError(isKey(raw) ? 'unknown record key: ' + raw : 'unknown ' + kind + ' id: ' + raw);
}

function filterRef(db, token, d) {
  const e = resolve(db, token, null, d);
  return e ? e.key : token;
}

/* ---- records ---- */

function readRec(db, key) {
  const r = db.stmt('SELECT key, kind, slug, fields, body, layout, track, version FROM records WHERE key = ?').get(key);
  return r ? { ...r, fields: JSON.parse(r.fields), layout: r.layout ? JSON.parse(r.layout) : null } : null;
}

function answerOf(db, key) {
  const notes = db.stmt('SELECT body FROM notes WHERE record = ? ORDER BY position').all(key);
  return notes.length ? notes.map((n) => unguardHeadings(n.body)).join('\n\n') : ANSWER_PLACEHOLDER;
}

function withSections(db, rec) {
  const { gist, sections } = questionSections(rec.body, '');
  /* set whole: a heading line in the user's words is the answer's, never the next section */
  sections.Answer = answerOf(db, rec.key).trim();
  return { ...rec, front: rec.fields, gist, sections };
}

/* `answer`, when given, replaces the Answer section, split as the import splits it. */
function saveQ(db, q, answer) {
  const fields = ordered(q.front || q.fields);
  putRecord(db, { key: q.key, kind: 'question', slug: q.slug, fields, body: q.body, layout: q.layout, track: q.track });
  if (answer !== undefined) {
    /* stored guarded as every note is, since answerOf reads it back unguarded */
    putNotes(db, q.key, String(answer).split('\n\n').map((body, i) => ({ at: i === 0 ? (fields.answered || fields.updated || null) : null, body: guardHeadings(body) })));
  }
}

/* The question a reader named; `pick` settles a doubled label another way (questionNamed). */
function loadQuestion(db, id, d, pick = (t) => resolve(db, t, ['question'], d)) {
  const t = String(id ?? '').trim();
  const label = isKey(t) || datedLabel(t) ? t : 'Q' + idNum(t);
  const e = pick(t);
  if (!e) throw new UsageError('unknown question id: ' + label);
  return withSections(db, readRec(db, e.key));
}
/* The question a write changes: a doubled label means the one still open, else it is refused. */
const writeQuestion = (db, id, d) => loadQuestion(db, id, d, (t) => theQuestion(db, t));

export const answerRows = (db, key) => db.stmt(`SELECT seq, at, verb, json_extract(line, '$.note') AS note FROM activity
  WHERE record = ? AND kind = 'question' AND verb IN ('answer', 'amend') ORDER BY seq`).all(key);

/* The answer that stands in a shown question, none of the ones it replaced. */
export const standingAnswer = (db, q) => splitAnswer(q, answerRows(db, q.key)).stands;

/* A read-compare-write caller hands in the version it saw. */
const movedSince = (rec, version) => version !== undefined && version !== null && Number(version) !== rec.version;

/* a question belongs to the session holding its track's lease, else its
   asker; `memo` (track to holder) keeps a listing to one read per track. */
function ownerOf(db, front, memo) {
  const t = front && front.track;
  if (t) {
    const held = memo && memo.has(t) ? memo.get(t) : (db.stmt('SELECT session FROM leases WHERE track = ?').get(t) || {}).session;
    if (memo) memo.set(t, held);
    if (held) return held;
  }
  return front ? front.session : undefined;
}

/* Subscriptions are derived: an imported record's own list,
   the asking session, the track's holder, then every session that surfaced it. */
function subscribersOf(db, front) {
  const out = [];
  const add = (s) => { if (typeof s === 'string' && s && !out.includes(s)) out.push(s); };
  listOf(front, 'subscribers').forEach(add);
  add(front.session);
  // A placement settles the asker's filing. Taking the track does not subscribe its next holder.
  if (!isPlacement(front)) add(ownerOf(db, front));
  if (isKey(front.key)) {
    for (const r of db.stmt("SELECT actor FROM activity WHERE record = ? AND verb IN ('surface', 'subscribe') ORDER BY seq").all(front.key)) add(sessionOfBy(r.actor));
  }
  return out;
}

/* The subscriber there only as the track's holder now, for an inbox telling a row by its holder then. */
function holderOnly(db, front) {
  const held = !isPlacement(front) && front.track ? ownerOf(db, front) : null;
  if (!held || held === front.session || listOf(front, 'subscribers').includes(held)) return null;
  const own = isKey(front.key) && db.stmt("SELECT 1 FROM activity WHERE record = ? AND verb IN ('surface', 'subscribe') AND actor = ?").get(front.key, 'session:' + held);
  return own ? null : held;
}

function reversalFields(f, sections) {
  return {
    ...(listOf(f, 'revisits').length ? { revisits: listOf(f, 'revisits') } : {}),
    ...(listOf(f, 'cites').length ? { cites: listOf(f, 'cites') } : {}),
    ...(sections['Reverses'] ? { reverses: parseReverses(sections['Reverses']) } : {}),
    ...(sections['Reversal'] ? { reversal: sections['Reversal'] } : {}),
  };
}

/* Each question it cites with its day and key, since a label alone may name another one later. */
const citedOf = (db, front) => listOf(front, 'cites').flatMap((k) => {
  const r = isKey(k) ? readRec(db, k) : null;
  return r ? [{ id: r.fields.id, key: k, name: r.fields.name, day: recordDay('question', r.fields) }] : [];
});

function payloadOf(db, q) {
  const f = shownFront(db, q.front);
  const holderSubscriber = holderOnly(db, q.front);
  return {
    ...f,
    subscribers: subscribersOf(db, q.front),
    ...(holderSubscriber ? { holderSubscriber } : {}),
    ...reversalFields(f, q.sections),
    ...(listOf(q.front, 'cites').length ? { cited: citedOf(db, q.front) } : {}),
    gist: q.gist,
    options: parseOptions(q.sections['Options']),
    stakes: q.sections['Stakes'] ?? '',
    whileThisWaits: q.sections['While this waits'] ?? '',
    context: q.sections['Context'] ?? '',
    answer: q.sections['Answer'] ?? '',
    version: q.version,
  };
}

/* ---- projects (a shared name, the PC's normalised remote) ---- */

const normDir = (d) => String(d || '').replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');

/* The name a filter matches: the remote the PC handed in, else the folder's own path. */
function scopeOf(project, projectRepo) {
  const name = typeof projectRepo === 'string' && projectRepo ? projectRepo : normDir(project);
  return name || null;
}

/* a record written before the map keeps its folder, which names it the same way */
const nameOf = (repo, dir) => (typeof repo === 'string' && repo) || normDir(dir);

export function inProject(scope, dir, repo) {
  return !scope || nameOf(repo, dir) === scope;
}

export function wsInProject(front, scope) {
  return listOf(front, 'projectRepos').includes(scope) || listOf(front, 'projects').some((d) => normDir(d) === scope);
}

/* two workstreams share a project when a shared name or a folder of one is the other's */
export function sharesProject(a, b) {
  return [...listOf(a, 'projectRepos'), ...listOf(a, 'projects').map(normDir)].some((s) => s && wsInProject(b, s));
}

/* the knowledge a project's read holds, its own and every global record (as the
   decision triggers keep them), and a workstream's: its project's and any decision naming it */
export const knowledgeInProject = (f, scope) => f.scope === 'global' || wsInProject(f, scope);
export const knowledgeInWs = (f, ws) => f.scope === 'global' || listOf(f, 'workstreams').includes(ws.key) || sharesProject(ws, f);

/* ---- register ---- */

function gateList(v, key) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new UsageError(key + ' must be an array of T-n ids');
  return [...new Set(v.map((x) => refTokenOf(x, key, 'T')))];
}

function questionList(v, key) {
  if (v === undefined || v === null) return [];
  const bad = (x) => typeof x !== 'string' || !(isQuestionToken(x) || isKey(x.trim()) || datedLabel(x)?.label.startsWith('Q'));
  if (!Array.isArray(v) || v.some(bad)) throw new UsageError(key + ' must be a list of question labels, like ["Q512"], each a label, a key or a label with its day (Q512@2026-03-04)');
  return [...new Set(v.map((x) => canonLabel(x) || x.trim()))];
}


/* `gated`: a rewording's question keeps its own gates, so its go is judged by them */
function validatePayload(raw, strict, gated) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new UsageError('register payload must be a JSON object');
  /* a kind payload is checked by the shape rules; the legacy fields an older board reads are recomputed, any sent ignored */
  const shaped = raw.kind !== undefined;
  const checked = shaped ? checkShape(raw, { ignoreLegacy: true }) : null;
  if (checked && checked.errors.length) throw new UsageError('register payload refused: ' + checked.errors.join('; '));
  const need = (k) => {
    if (typeof raw[k] !== 'string' || !raw[k].trim()) throw new UsageError('register payload needs a non-empty ' + k + ' string');
    return raw[k].trim();
  };
  const optStr = (k) => {
    if (raw[k] === undefined) return undefined;
    if (typeof raw[k] !== 'string') throw new UsageError(k + ' must be a string');
    return raw[k];
  };
  const p = { name: need('name'), gist: shaped ? '' : need('gist'), session: need('session') };
  /* the shared name; a caller that sends only a folder has it named by its path */
  const dir = optStr('projectDir') || '';
  p.projectRepo = (optStr('projectRepo') || '').trim() || normDir(dir);
  if (!p.projectRepo) throw new UsageError("register payload needs a non-empty projectRepo (the project's shared name) or projectDir string");
  if (typeof raw.blocking !== 'boolean') throw new UsageError('register payload needs a blocking boolean');
  p.blocking = raw.blocking;
  p.topic = optStr('topic');
  p.mission = optStr('mission');
  p.pickless = raw.pick === null || !!fixedAnswers(raw.kind);
  p.pick = p.pickless ? undefined : optStr('pick');
  if (raw.created !== undefined) {
    if (typeof raw.created !== 'string' || !(DAY_RE.test(raw.created) || isFullStamp(raw.created))) {
      throw new UsageError('created must be YYYY-MM-DD or a full local timestamp (YYYY-MM-DDTHH:MM:SS+HH:MM)');
    }
    p.created = raw.created;
  }
  p.workstream = refTokenOf(optStr('workstream'), 'workstream', 'WS');
  for (const k of ['plan', 'thread']) {
    if (raw[k] !== undefined) throw new UsageError('register takes no ' + k + ': plans and threads are tracks now, so name it in "track" (TR-n)');
  }
  /* null says no track, so the session's held one is not filled in (an import places its own) */
  p.trackless = raw.track === null;
  p.track = p.trackless ? undefined : refTokenOf(optStr('track'), 'track', TRACK_IDS);
  p.gates = gateList(raw.gates, 'gates');
  p.revisits = questionList(raw.revisits, 'revisits');
  p.cites = questionList(raw.cites, 'cites');
  p.reversal = (optStr('reversal') || '').trim();
  /* nothing said to have changed since, so the ruling is mentioned and stands */
  if (p.revisits.length && !p.reversal) {
    p.mentions = p.revisits;
    p.cites = [...new Set([...p.cites, ...p.revisits])];
    p.revisits = [];
  }
  if (p.reversal && !p.revisits.length) throw new UsageError('a reversal names the ruling it reopens in revisits');
  p.project = optStr('project') || dir.replace(/\\/g, '/').split('/').filter(Boolean).pop() || p.projectRepo.split('/').filter(Boolean).pop();
  p.asked = raw.asked === undefined ? 1 : raw.asked;
  if (p.asked !== 0 && p.asked !== 1) throw new UsageError('asked must be 0 or 1');
  p.stakes = shaped ? '' : optStr('stakes') || '';
  p.whileThisWaits = shaped ? '' : optStr('whileThisWaits') || '';
  p.context = shaped ? '' : optStr('context') || '';
  p.options = shaped ? shapedOptions(raw) : raw.options === undefined ? [] : raw.options;
  if (!Array.isArray(p.options)) throw new UsageError('options must be an array');
  for (const o of p.options) {
    if (!o || typeof o !== 'object') throw new UsageError('each option must be an object');
    for (const k of ['type', 'option']) if (typeof o[k] !== 'string') throw new UsageError('option field ' + k + ' must be a string');
    /* a row without its second or third column goes in with it empty */
    for (const k of ['getsYou', 'costsYou', ...OPTION_SLOTS.map(([s]) => s)]) {
      if (o[k] !== undefined && o[k] !== null && typeof o[k] !== 'string') throw new UsageError('option field ' + k + ' must be a string');
    }
  }
  p.options = p.options.map((o) => {
    const out = { ...o, getsYou: o.getsYou ?? '', costsYou: o.costsYou ?? '' };
    for (const [k] of OPTION_SLOTS) {
      const v = typeof o[k] === 'string' ? oneLineOf(o[k]) : '';
      if (v) out[k] = v; else delete out[k];
    }
    return out;
  });
  if (!shaped && raw.crux !== undefined && raw.crux !== null && typeof raw.crux !== 'string') throw new UsageError('crux must be a string');
  p.crux = (!shaped && typeof raw.crux === 'string' && oneLineOf(raw.crux)) || undefined;
  if (raw.ask !== undefined && raw.ask !== null) {
    const ask = typeof raw.ask === 'string' ? oneLineOf(raw.ask) : '';
    if (!ask.endsWith('?')) throw new UsageError('ask must be ' + ASK_SHAPE);
    p.ask = ask;
  } else if (strict) {
    throw new UsageError('register payload needs an ask: ' + ASK_SHAPE);
  }
  /* a stored type is one lowercase letter, unique within the question */
  const seenType = new Set();
  for (const o of p.options) {
    const t = o.type.trim();
    if (!t) continue;
    if (!isLetterType(t)) {
      throw new UsageError('option type "' + t + '" ' + (parseComposed(t) ? 'is the old reply-ordinal form; an' : 'is not one letter; an')
        + " option type is one letter, a to z, and the answer token 106a is composed from the question's number");
    }
    if (seenType.has(t)) throw new UsageError('option type "' + t + '" appears twice; an option type is unique within the question');
    seenType.add(t);
  }
  /* the go mark leaves the option here and is stored as the front's goOption */
  const goes = p.options.filter((o) => o.go !== undefined && o.go !== false);
  if (goes.some((o) => o.go !== true)) throw new UsageError('go on an option is true, or left out');
  if (goes.length > 1) throw new UsageError('go marks one option, the yes');
  if (goes.length && !goes[0].type.trim()) throw new UsageError('the go option needs its letter');
  if (goes.length && !(gated === undefined ? p.gates.length > 0 : gated)) throw new UsageError('a go option names the task it frees in gates');
  p.goOption = goes.length ? goes[0].type.trim() : undefined;
  p.options = p.options.map(({ go: _go, ...o }) => o);
  if (p.pick) {
    const typed = p.options.filter((o) => o.type.trim());
    if (typed.length) {
      const hit = typed.find((o) => matchesToken(null, o.type.trim(), p.pick));
      if (!hit) throw new UsageError('pick "' + p.pick + '" names no option; the options are ' + typed.map((o) => o.type.trim()).join(', '));
      p.pick = hit.type.trim();
    }
  }
  p.evidence = raw.evidence === undefined ? [] : raw.evidence;
  if (!Array.isArray(p.evidence) || p.evidence.some((e) => typeof e !== 'string')) throw new UsageError('evidence must be an array of strings');
  /* an import's label and row ref, at birth only (question edit changes neither) */
  p.labels = strList(raw.labels, 'labels');
  p.refs = strList(raw.refs, 'refs');
  /* a placement question's press creates a task, so only the board's own filing asks one (askPlacement) */
  const placing = raw.placement !== undefined || p.labels.some((l) => l.trim().toLowerCase() === PLACEMENT_LABEL);
  if (placing && !raw[BOARD_ASKS]) {
    throw new UsageError('a placement question is asked by the board from the filing call itself, never registered: file the work with place (or task create, track capture, task update leftovers) and the board asks the user where it goes');
  }
  if (raw.placement !== undefined && (!raw.placement || typeof raw.placement !== 'object' || Array.isArray(raw.placement))) {
    throw new UsageError('placement must be an object: the filing its answer creates');
  }
  p.placement = raw.placement;
  if (shaped) {
    p.kind = raw.kind;
    p.shape = storedShape(raw);
    p.notes = checked.notes;
    p.gist = shapeGist(p);
  }
  return p;
}

/* a kind's answers into today's table columns: then in gets you, catch in costs you; a look's and a to do's are the board's two */
function shapedOptions(raw) {
  const fixed = fixedAnswers(raw.kind);
  if (fixed) return fixed.map((a) => ({ type: a.type, option: a.option, getsYou: a.then, costsYou: '' }));
  return (Array.isArray(raw.options) ? raw.options : []).map((o) => ({
    type: o.type, option: oneLineOf(o.option), getsYou: typeof o.then === 'string' ? oneLineOf(o.then) : '',
    costsYou: typeof o.catch === 'string' ? oneLineOf(o.catch) : '', ...(o.go === true ? { go: true } : {}),
  }));
}

/* the gist slot an older reader finds; a shape that renders nothing (a choice with no pick) reads as its ask */
const shapeGist = (p) => gistOf(p.shape, p.kind) || p.ask || '';

/* a kind's board lines live in shape.board; a new go line takes the old one's place */
const GO_ONE = /^\*\*Go:\*\* /;
function boardLine(p, line) {
  const board = (p.shape.board || []).filter((l) => !(GO_ONE.test(line) && GO_ONE.test(l)));
  p.shape = { ...p.shape, board: [...board, line] };
  p.gist = shapeGist(p);
}

/* ---- the go answer ---- */

const GO_LINE = /^\*\*Go:\*\* .*(?:\r?\n|$)/gm;
const NO_GO_ON_LOOK = "a look's question cannot carry a go: asking it ends the session's run on the look, so the go would free nothing";
/* the board's own line, so the model cannot leave it out or word it */
const withGoLine = (text, letter, tasks) => [String(text).replace(GO_LINE, '').trimEnd(), goWords(letter, tasks)].join('\n');

export const goAnswersIt = (id) => id + ' carries a go that frees a session from placement questions, so only the user answers it: by pressing its card or the band, or typing its token in a message';

/* the row that made the go stand: the answer, or an amend coming back to it (a note-only amend gives nothing) */
const goGiven = (db, key, letter) => db.stmt(`SELECT max(seq) AS s FROM activity WHERE record = ? AND verb IN ('answer', 'amend')
  AND json_extract(diff, '$.chosen[1]') = ? AND coalesce(json_extract(diff, '$.chosen[0]'), '') <> ?`).get(key, letter, letter).s || 0;
const lastClose = (db, key) => db.stmt(`SELECT max(seq) AS s FROM activity WHERE record = ?
  AND json_extract(diff, '$.status[1]') IN ('done', 'dropped')`).get(key).s || 0;

/* The answered go covering a session's open work: { question, task } by label, or null. An amend
   to another letter or the task's close ends it, and a reopen does not bring a closed task's go back. */
export function goFrees(db, session) {
  const held = db.stmt(`SELECT DISTINCT rt.task AS key, t.label FROM runs r JOIN run_tasks rt ON rt.run = r.id JOIN records t ON t.key = rt.task
    WHERE r.session = ? AND r.worker = 'session' AND r.ended IS NULL AND coalesce(t.status, '') NOT IN ('done', 'dropped')`).all(session);
  if (!held.length) return null;
  const rows = db.stmt(`SELECT key FROM records WHERE kind = 'question' AND status = 'answered' AND json_extract(fields, '$.goOption') IS NOT NULL`).all();
  for (const { key } of rows) {
    const q = withSections(db, readRec(db, key));
    const gated = held.filter((t) => listOf(q.front, 'gates').includes(t.key));
    if (!gated.length) continue;
    const pick = answeredPick({ id: q.front.id, answer: q.sections['Answer'] ?? '', options: parseOptions(q.sections['Options']) });
    if (pick !== q.front.goOption) continue;
    const given = goGiven(db, key, pick);
    const task = gated.find((t) => lastClose(db, t.key) < given);
    if (task) return { question: q.front.id, task: task.label };
  }
  return null;
}

function headlineWarnings(id, p) {
  const norm = (v) => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const out = [];
  p.options.forEach((o, i) => {
    if (!o.headline) return;
    const h = norm(o.headline);
    const which = h === norm(o.getsYou) ? 'what happens' : h === norm(o.costsYou) ? 'catch' : '';
    if (!which) return;
    const name = o.type.trim() ? answerToken(id, o.type.trim()) : 'option ' + (i + 1);
    out.push(id + ' ' + name + ': the headline repeats its ' + which + ' cell; a headline says one plain thing the row does not');
  });
  return out;
}

function pickWarning(id, p) {
  if (p.pick || p.pickless || !p.options.some((o) => o.type.trim())) return null;
  return id + ' has options but no pick: set it with question edit ' + id
    + ' --pick <letter>, or register "pick": null when there is no recommendation';
}

/* "(a" naming an option becomes "(25a" once the number is known. */
function askWithTokens(id, ask, options) {
  if (!ask) return ask;
  const types = new Set(options.map((o) => o.type.trim()).filter(isLetterType));
  return ask.replace(/\(([a-z])(?=[,)])/g, (m, l) => (types.has(l) ? '(' + answerToken(id, l) : m));
}

/* One ruling's ## Reverses text, frozen at registration: its label and name, its
   Answer's first paragraph verbatim, and each option the answer turned down with its catch. */
function reversesBlock(q) {
  const options = parseOptions(q.sections['Options']);
  const answer = String(q.sections['Answer'] || '').trim();
  const chose = answeredPick({ id: q.front.id, answer, options });
  /* the day tells it from another question that held the label */
  const lines = [q.front.id + ' (' + oneLineOf(q.front.name) + ', ' + recordDay('question', q.front) + '):', ''];
  lines.push(...(answer.split(/\n\s*\n/)[0] || '').split('\n').map((l) => '> ' + l), '');
  const declined = options.filter((o) => !chose || o.type.trim().toLowerCase() !== chose);
  if (declined.length) lines.push('Turned down:', '');
  for (const o of declined) {
    const t = o.type.trim();
    const costs = oneLineOf(o.costsYou || '');
    lines.push('- ' + (t ? answerToken(q.front.id, t) + ', ' : '') + oneLineOf(o.option) + (costs ? ': ' + costs : ''));
  }
  return lines.join('\n').trim();
}

/* A label inside a file name or path (an old queue's `.claude/questions/Q1-take.md`) names no board record. */
function inPath(text, at, len) {
  return /[\\/.]/.test(text[at - 1] || '') || /^(-[a-z]|\.[A-Za-z0-9])/.test(text.slice(at + len, at + len + 2));
}

/* The answered questions a strict payload names by label and does not list; a doubled label is told in `doubled`, never linked. */
function unlistedRulings(db, p, d, doubled) {
  const listed = new Set([...p.revisits, ...p.cites]);
  const texts = [p.ask, p.crux, p.gist, p.stakes];
  for (const o of p.options) texts.push(o.option, o.getsYou, o.costsYou, ...OPTION_SLOTS.map(([k]) => o[k]));
  const seen = new Set();
  const out = [];
  for (const t of texts) {
    const text = String(t || '');
    for (const m of text.matchAll(/\bQ\d+\b/g)) {
      if (seen.has(m[0]) || inPath(text, m.index, m[0].length)) continue;
      seen.add(m[0]);
      const named = questionNamed(db, m[0]);
      if (named.doubled) {
        if (![named.entry, ...alsoNamed(db, m[0], named.entry.key)].some((x) => listed.has(x.key))) doubled.push('the text names ' + m[0] + ', which is linked to no question; list the one you mean in cites. ' + named.doubled);
        continue;
      }
      const e = named.entry;
      if (e && e.front.status === 'answered' && !listed.has(e.key)) out.push(e);
    }
  }
  return out;
}

/* Revisits must name rulings (answered questions); both lists store keys. */
function rulingChecks(db, p, strict, d) {
  const entry = (token, key) => {
    const { entry: e, doubled } = questionNamed(db, token, { ruling: true });
    if (doubled) throw new UsageError(key + ': ' + doubled);
    if (!e) throw new UsageError(key + ' names ' + token + ', and no question holds it');
    return e;
  };
  const rulings = p.revisits.map((r) => {
    const q = withSections(db, readRec(db, entry(r, 'revisits').key));
    if (q.front.status !== 'answered') throw new UsageError(q.front.id + ' is ' + q.front.status + ': revisits names an answered question, a ruling');
    return q;
  });
  p.revisits = [...new Set(rulings.map((q) => q.key))];
  p.cites = [...new Set(p.cites.map((c) => entry(c, 'cites').key))];
  /* an answered question the text names is linked as a mention, whether or not it was listed */
  const doubled = [];
  const named = strict ? unlistedRulings(db, p, d, doubled).map((e) => { p.cites.push(e.key); return e.label; }) : [];
  const linked = [...named, ...(p.mentions || []).map((m) => labelOf(db, m))];
  return { rulings, linked: [...(linked.length ? [linked.join(', ') + ' linked as a mention: that ruling stands, and a question that reopens one names it in revisits with a reversal saying what changed'] : []), ...doubled] };
}

/* ---- inherited scope ---- */

const rowsOf = (db, sql, ...args) => db.stmt(sql).all(...args).map(entryOf);

/* A record's workstream and track: a task's track is where it sits. */
function scopeOfRecord(db, ref, d) {
  const e = resolve(db, ref, null, d);
  if (!e) return { workstream: '', track: '' };
  const f = e.front;
  if (e.kind === 'workstream') return { workstream: e.key, track: '' };
  if (e.kind === 'track') return { workstream: f.workstream || '', track: e.key };
  if (e.kind === 'task') {
    const on = db.stmt('SELECT ti.track, r.workstream FROM track_items ti JOIN records r ON r.key = ti.track WHERE ti.task = ?').get(e.key);
    return { workstream: f.workstream || (on && on.workstream) || '', track: on ? on.track : '' };
  }
  return { workstream: '', track: '' };
}

const heldTrack = (db, session) => rowsOf(db, 'SELECT r.key, r.kind, r.fields FROM leases l JOIN records r ON r.key = l.track WHERE l.session = ?', session)[0];

/* The project's open inbox workstream, minted on first use with today's front. */
export function inboxOf(db, p, at, d, actor) {
  const scope = scopeOf('', p.projectRepo);
  for (const e of rowsOf(db, `SELECT key, kind, fields FROM records WHERE kind = 'workstream' AND status = 'open'
    AND EXISTS (SELECT 1 FROM json_each(fields, '$.labels') WHERE value = ?) ORDER BY id`, INBOX_LABEL)) {
    if (wsInProject(e.front, scope)) return { id: e.label, ref: e.key, created: false };
  }
  const key = mintKey(db);
  const id = pickLabel(db, 'workstream', d);
  const name = p.project + ': inbox';
  const fields = {
    id, key, name, status: 'open', outcome: '', projectRepos: [p.projectRepo],
    created: at, updated: at, closed: '', labels: [INBOX_LABEL], refs: [], labelHistory: [id + ' ' + d],
  };
  const description = 'Questions registered in ' + p.project + ' with no workstream land here; move one out with question edit --workstream.';
  putRecord(db, { key, kind: 'workstream', slug: kebab(name, 'workstream'), fields, body: '\n## Description\n\n' + guardHeadings(description) + '\n\n' });
  log(db, actor, { at, verb: 'create', kind: 'workstream', front: fields, changes: changesOf({}, fields) });
  return { id, ref: key, created: true };
}

/* Fills the track and workstream the payload left out: the track the session
   holds (when its workstream fits and the payload's track is not null), then the workstream from the track, its
   tasks in hand, the tasks its agents run (its open agent runs), the subscribed
   workstreams; of several the one it took work in last, none files in the project inbox. */
function inheritScope(db, p, at, d, actor) {
  const notes = [];
  const held = heldTrack(db, p.session);
  if (!p.track && !p.trackless && held && (!p.workstream || p.workstream === held.front.workstream)) {
    p.track = held.key;
    notes.push('track ' + held.label + ' (held by this session)');
  }
  if (p.workstream) return notes;
  const steps = [];
  const track = p.track ? readRec(db, p.track).fields : null;
  if (track && track.workstream) steps.push({ from: 'track ' + track.id, scopes: [{ workstream: track.workstream }] });
  /* several tasks in hand, so the refusal names each */
  const hand = rowsOf(db, `SELECT key, kind, fields FROM records WHERE kind = 'task' AND status NOT IN ('done', 'dropped')
    AND ${openRunSql('key', { session: true, worker: 'session' })} ORDER BY id`, p.session);
  if (hand.length) steps.push({ from: 'in hand ' + hand.map((e) => e.label).join(', '), scopes: hand.map((e) => scopeOfRecord(db, e.key, d)) });
  const working = rowsOf(db, `SELECT key, kind, fields FROM records WHERE kind = 'task' AND status NOT IN ('done', 'dropped')
    AND NOT ${openRunSql('key', { session: true, worker: 'session' })} AND ${openRunSql('key', { session: true, worker: 'agent' })} ORDER BY id`, p.session, p.session);
  if (working.length) steps.push({ from: 'its agents run ' + working.map((e) => e.label).join(', '), scopes: working.map((e) => scopeOfRecord(db, e.key, d)) });
  const subscribed = rowsOf(db, `SELECT key, kind, fields FROM records WHERE kind = 'workstream' AND status = 'open'
    AND EXISTS (SELECT 1 FROM json_each(fields, '$.subscribers') WHERE value = ?) ORDER BY id`, p.session);
  if (subscribed.length) steps.push({ from: 'subscribed to ' + subscribed.map((e) => e.label).join(', '), scopes: subscribed.map((e) => ({ workstream: e.key })) });
  let cands = null;
  const used = [];
  for (const st of steps) {
    const set = new Set(st.scopes.map((x) => x.workstream).filter(Boolean));
    if (!set.size) continue;
    const next = cands ? [...cands].filter((w) => set.has(w)) : [...set];
    if (!next.length) continue;
    cands = new Set(next);
    used.push(st);
    if (cands.size === 1) break;
  }
  if (cands) {
    const last = cands.size < 2 ? null : db.stmt(`SELECT r.workstream AS ws FROM runs u JOIN run_tasks rt ON rt.run = u.id JOIN records r ON r.key = rt.task
      WHERE u.session = ? AND r.workstream IN (SELECT value FROM json_each(?)) ORDER BY u.started DESC, u.id DESC LIMIT 1`).get(p.session, JSON.stringify([...cands]));
    const ws = last ? last.ws : [...cands].pop();
    p.workstream = ws;
    notes.push(labelOf(db, ws) + ' (from ' + used.map((st) => st.from).join(' and ') + ')');
    return notes;
  }
  const inbox = inboxOf(db, p, at, d, actor);
  p.workstream = inbox.ref;
  notes.push(inbox.id + ', the ' + p.project + ' inbox' + (inbox.created ? ' (created now)' : '')
    + ': this session names no workstream; move it with question edit --workstream');
  return notes;
}

/* register(db, payload, actor, { strict, inherit, now }): today's payload and result, less the file and URL. */
export function register(db, payload, actor, opts = {}) {
  const strict = opts.strict === true;
  const p = validatePayload(payload, strict);
  const who = actor || { session: p.session };
  return tx(db, () => {
    const d = today(opts);
    /* asked again after its reply was lost: while it is open, the user sees it once */
    const slot = p.session ? 'question.sent.' + p.session : null, sent = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const [asked, before] = ((slot && getMeta(db, slot)) || '').split(':');
    const again = before === sent ? readRec(db, asked) : null;
    if (again?.fields.status === 'open') return { ...toldQuestion(db, again.fields), already: true };
    if (p.workstream) p.workstream = refFor(db, p.workstream, 'workstream', d);
    if (p.track) p.track = refFor(db, p.track, 'track', d);
    p.gates = [...new Set(p.gates.map((g) => refFor(db, g, 'task', d)))];
    if (p.goOption && p.gates.some(isLook(db))) throw new UsageError(NO_GO_ON_LOOK);
    if (p.goOption && p.kind) boardLine(p, goWords(p.goOption, p.gates.map((g) => labelOf(db, g))));
    else if (p.goOption) p.gist = withGoLine(p.gist, p.goOption, p.gates.map((g) => labelOf(db, g)));
    const at = stamp(opts);
    const { rulings, linked } = rulingChecks(db, p, strict, d);
    const forced = rulings.length > 0 && !p.blocking;
    if (rulings.length) p.blocking = true;
    const inherited = opts.inherit ? inheritScope(db, p, at, d, who) : [];
    /* a question gating a release says what the arc found, on the card the user answers from */
    const rel = p.gates.map((k) => db.stmt("SELECT key, fields FROM records WHERE key = ? AND kind = 'task'").get(k)).filter(Boolean)
      .map((r) => ({ key: r.key, fields: JSON.parse(r.fields) })).find((t) => isRelease(t.fields));
    const relTrack = rel ? (db.stmt('SELECT track FROM track_items WHERE task = ?').get(rel.key) || {}).track || p.track : null;
    if (relTrack && p.kind) boardLine(p, releaseLine(db, rel, relTrack));
    else if (relTrack) p.gist = [p.gist.trimEnd(), releaseLine(db, rel, relTrack)].join('\n');
    const key = mintKey(db);
    const id = pickLabel(db, 'question', d);
    const long = longAsk(id, p.ask);
    /* a kind's ask names no options: the answers carry their tokens */
    if (!p.kind) p.ask = askWithTokens(id, p.ask, p.options);
    /* no subscribers list: the asking session is `session`, the rest derived */
    const front = ordered({
      id, key, name: p.name, ask: p.ask, topic: p.topic, status: 'open', blocking: p.blocking,
      created: p.created || at, asked: p.asked, pick: p.pick, crux: p.crux, kind: p.kind, shape: p.shape, project: p.project,
      projectRepo: p.projectRepo, workstream: p.workstream, track: p.track,
      gates: p.gates, revisits: p.revisits, cites: p.cites, labels: p.labels, refs: refsFor(db, p.refs, d), mission: p.mission, session: p.session,
      pc: pcOfCall(payload, actor), placement: p.placement, goOption: p.goOption,
      evidence: p.evidence, labelHistory: [id + ' ' + d],
    });
    p.reverses = rulings.map(reversesBlock).join('\n\n');
    putRecord(db, { key, kind: 'question', slug: kebab(p.name, 'question'), fields: front, body: renderBody(front, p) });
    log(db, who, { at, verb: 'create', front, changes: changesOf({}, front) });
    if (slot) setMeta(db, slot, key + ':' + sent);
    /* a look ends in its question, so the asking session's run on it ends (a run outranks a gate in the word) */
    const looks = p.gates.filter(isLook(db));
    if (looks.length) endSessionRuns(db, { session: p.session, tasks: looks, note: 'the look asked the user ' + id + ', which gates it' }, { ...(typeof who === 'object' ? who : { by: who }), now: clockNow(opts) });
    const warnings = inherited.map((t) => id + ' filed under ' + t);
    warnings.push(...linked);
    if (forced) warnings.push(id + ' reverses a ruling, so it is stored blocking');
    /* a look that gates no look task ends no run, so the session is told */
    if (p.kind === 'look' && !looks.length) warnings.push(id + ' is a look and gates no task labelled look, so registering it ended no run: a look question gates its look task');
    if (long) warnings.push(long);
    if (p.notes) warnings.push(...p.notes);
    const pw = pickWarning(id, p);
    if (pw) warnings.push(pw);
    warnings.push(...headlineWarnings(id, p));
    return {
      ...toldQuestion(db, front, p),
      ...(warnings.length ? { warnings } : {}),
    };
  });
}

/* What asking tells of the question; `p` is the payload it was just made from. */
function toldQuestion(db, f, p) {
  const shown = shownFront(db, { workstream: f.workstream, track: f.track, gates: listOf(f, 'gates'), revisits: listOf(f, 'revisits'), cites: listOf(f, 'cites') });
  return {
    id: f.id, key: f.key, name: f.name, ask: f.ask,
    ...(f.kind ? boardOf(f.shape) : {}),
    ...(f.workstream ? { workstream: shown.workstream } : {}),
    ...(f.track ? { track: shown.track } : {}),
    ...(shown.gates.length ? { gates: shown.gates } : {}),
    ...(shown.revisits.length ? { revisits: shown.revisits, reverses: parseReverses(p ? p.reverses : questionSections(readRec(db, f.key).body, '').sections['Reverses']) } : p?.mentions ? { revisits: [] } : {}),
    ...(shown.cites.length ? { cites: shown.cites } : {}),
  };
}

/* the board's own lines the mod adds to the first telling's block */
const boardOf = (shape) => (shape && Array.isArray(shape.board) && shape.board.length ? { board: shape.board.slice() } : {});

/* ---- answer, amend, drop ---- */

function answerLine(id, pick, note, options) {
  let head = '';
  if (pick) {
    const hit = (options || []).find((o) => o.type === pick);
    const token = hit ? answerToken(id, hit.type) : pick;
    head = hit && hit.option ? token + ', ' + hit.option : token;
  }
  if (head && note) return head + '. Why: ' + note;
  if (head) return head + '.';
  return note;
}

function resolvePick(qid, pick, options) {
  if (!pick) return pick;
  const hit = (options || []).find((o) => matchesToken(qid, o.type, pick));
  if (hit) return String(hit.type ?? '').trim();
  const composable = (options || []).some((o) => isLetterType(o && o.type));
  const parsed = parseComposed(pick);
  if (composable && parsed && 'Q' + parsed.number !== String(qid)) throw new UsageError(pick + ' names Q' + parsed.number + ', not ' + qid);
  return pick;
}

const answerParas = (text) => String(text ?? '').replace(/\r\n/g, '\n').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
const earlierAnswer = (gaveAt, at, text) => 'Earlier answer, given ' + gaveAt + ' and replaced by the answer above on ' + at + ': ' + text;

function recordedPick(qid, answerText, options) {
  const m = /^\s*([A-Za-z0-9][\w-]*)\s*[.:,]/.exec(String(answerText || ''));
  if (!m) return null;
  const hit = (options || []).find((o) => matchesToken(qid, o.type, m[1]));
  return hit ? String(hit.type ?? '').trim() : null;
}

/* "Something is off" and "Something went wrong" say nothing without the user's words. */
function needsWords(q, chosen, note) {
  const say = note ? '' : wordsNeeded(q.front.kind, chosen);
  if (say) throw new UsageError(answerToken(q.front.id, chosen) + ' needs words with it: ' + say + ' in the note. Nothing was saved');
}

/* a journal paragraph on each task an ended question gates, and on `more`, the tracks and tasks that waited for it. */
function noteGated(db, front, words, at, actor, d, more = []) {
  for (const g of new Set([...listOf(front, 'gates'), ...more])) {
    /* a gate written before keys is a label: the task that held it when the question was made */
    const e = resolve(db, isKey(g) ? g : heldOn(db, g, stampDay(front.created)), ['task', 'track'], d);
    if (!e) continue;
    const rec = readRec(db, e.key);
    if (Object.hasOwn(rec.fields, 'updated')) rec.fields.updated = at;
    else rec.fields = Object.fromEntries(Object.entries(rec.fields).flatMap(([k, v]) => (k === 'created' ? [[k, v], ['updated', at]] : [[k, v]])));
    putRecord(db, rec);
    addNote(db, rec.key, { at, actor: byOf(actor), body: guardHeadings(words) });
    log(db, actor, { at, verb: 'note', kind: rec.kind, front: rec.fields, note: words });
  }
}

/* Only Done lets go of what a to do holds. Any other answer keeps its open tasks waiting (`stuck`), and Done here ends
   that on each of those tasks for a to do that had gone wrong before this one was asked. Answers with the labels still held. */
function settleTodo(db, q, chosen, { at, actor }) {
  if (q.front.kind !== 'todo') return [];
  const gates = listOf(q.front, 'gates');
  if (chosen !== 'a') {
    const { gates: open } = heldBy(db, q);
    if (open.length) q.front.stuck = open; else delete q.front.stuck;
    return open.map((k) => labelOf(db, k));
  }
  delete q.front.stuck;
  letGo(db, gates, q, { at, actor });
  return [];
}
/* `q` asks again for what went wrong in `key`: it was asked after the answer that left tasks waiting, not beside it */
const askedSince = (db, q, key) => Boolean(db.stmt(`SELECT 1 FROM activity WHERE record = ?1 AND verb = 'create' AND seq > (SELECT max(seq) FROM activity
  WHERE record = ?2 AND verb IN ('answer', 'amend') AND json_extract(diff, '$.stuck[0]') IS NULL AND json_extract(diff, '$.stuck[1]') IS NOT NULL)`).get(q.key, key));
/* Answers with what it let go: { a to do that had gone wrong: the tasks it held }. */
function letGo(db, gates, q, { at, actor }) {
  const gone = {};
  if (!gates.length) return gone;
  for (const { key } of db.stmt(`SELECT key FROM records r WHERE kind = 'question' AND key != ? AND EXISTS (SELECT 1 FROM json_each(r.fields, '$.stuck') WHERE value IN (SELECT value FROM json_each(?)))`).all(q.key, JSON.stringify(gates))) {
    if (!askedSince(db, q, key)) continue;
    const old = readRec(db, key), was = snapFront(old.fields), left = listOf(old.fields, 'stuck').filter((g) => !gates.includes(g));
    gone[key] = was.stuck.filter((g) => gates.includes(g));
    if (left.length) old.fields.stuck = left; else delete old.fields.stuck;
    saveQ(db, old);
    log(db, actor, { at, verb: 'edit', front: old.fields, changes: changesOf(was, old.fields), note: q.front.id + ' was done' });
  }
  return gone;
}
/* A to do seen done is open again, so each one it settled holds its tasks again, unless the user changed that answer since. */
function stickAgain(db, q, { at, actor }) {
  const end = db.stmt("SELECT seq FROM activity WHERE record = ? AND verb = 'take-back' ORDER BY seq DESC LIMIT 1").get(q.key);
  for (const [key, gone] of Object.entries(q.front.takenBack.settled || {})) {
    const old = readRec(db, key);
    if (!old || !end || db.stmt("SELECT 1 FROM activity WHERE record = ? AND seq > ? AND verb IN ('answer', 'amend') AND json_extract(diff, '$.chosen[1]') IS NOT NULL").get(key, end.seq)) continue;
    const was = snapFront(old.fields), again = gone.filter((g) => listOf(old.fields, 'gates').includes(g));
    if (!again.length) continue;
    old.fields.stuck = [...new Set([...listOf(old.fields, 'stuck'), ...again])];
    saveQ(db, old);
    log(db, actor, { at, verb: 'edit', front: old.fields, changes: changesOf(was, old.fields), note: q.front.id + ' was brought back' });
  }
}
const stuckWords = (id, held) => (held.length ? ' It still waits, since only Done on ' + id + ' lets it go on, or a new To do that gates it.' : '');
const stuckOf = (held) => (held.length ? { stuck: held } : {});

const WAKE_ENDINGS = { workstream: ENDED.workstream, task: ENDED.task, track: ENDED.track, question: ENDED.question };

function wokenBy(db, key, phrase, actor, at) {
  const rec = readRec(db, key);
  const was = snapFront(rec.fields);
  rec.fields.status = 'open';
  delete rec.fields.snooze;
  rec.fields.wokeBy = phrase;
  saveQ(db, rec);
  log(db, actor, { at, verb: 'wake', front: rec.fields, changes: changesOf(was, rec.fields), note: 'woken by ' + phrase });
  return rec.fields.id;
}

/* A question put off until its track changes hands wakes when a session other than the holder of then takes it. */
export function wakeNext(db, track, session, ctx) {
  for (const r of db.stmt(`SELECT key FROM records WHERE kind = 'question' AND status = 'snoozed'
    AND json_extract(fields, '$.track') = ? AND json_extract(fields, '$.snooze.next') != ?`).all(track.key, session)) wokenBy(db, r.key, track.id + ' taken', { by: ctx.by, pc: ctx.pc }, ctx.at);
}

/* any ending wakes the questions snoozed on it, one level
   deep, in the ending's own transaction, after the ending's own row. Every
   ending calls this one: answer and drop here, the work and track endings.
   `ctx` is the ending's { at, by, pc } (records.mjs actorOf). */
export function wakeLinked(db, ended, ending, ctx) {
  const { at } = ctx;
  const actor = { by: ctx.by, pc: ctx.pc };
  const phrase = ended.id + ' ' + ending;
  const ref = isKey(ended.key) ? ended.key : String(ended.id || '');
  const woke = db.stmt("SELECT key FROM records WHERE kind = 'question' AND status = 'snoozed' AND json_extract(fields, '$.snooze.wakeOn') = ?").all(ref)
    .map((r) => wokenBy(db, r.key, phrase, actor, at));
  /* the same ending unparks the lines and closes the tasks waiting on it */
  onEnding(db, ended, ending, ctx);
  return woke;
}

/* answer(db, { id, pick, note, amend, version, shown }, actor): an answer to a question
   that moved since `version` and now stands answered amends it by today's rules;
   one read before a rewording is refused. `shown`, the version a card showed,
   only refuses that: it never amends, so a stale press finds the answer that stands. */
export function answer(db, input = {}, actor, opts = {}) {
  const { id, pick, note } = input;
  if (!pick && !note) throw new UsageError('answer needs --pick or --note');
  const who = actingAs(actor, input);
  const read = input.version ?? input.shown;
  return tx(db, () => {
    const d = today(opts);
    let doubled = '';
    let q = loadQuestion(db, id, d, (t) => {
      const n = questionNamed(db, t);
      /* one just taken back is still the one its number was typed for */
      const back = n.doubled ? questionNamed(db, t, { day: d, justEnded: true }) : n;
      if (!back.doubled && back.entry && back.entry.front.takenBack) return back.entry;
      doubled = n.doubled;
      return n.entry;
    });
    /* the user's answer wins over its own thread taking the question back a moment before */
    if (q.front.takenBack && q.front.status === 'dropped') {
      reopenQuestion(db, { id: q.key }, who, opts);
      q = loadQuestion(db, q.key, d);
    }
    if (q.front.goOption && /^session:/.test(byOf(who))) throw new UsageError(goAnswersIt(q.front.id) + '; nothing was written');
    const owner = ownerReport(db, q.front);
    if (q.front.status !== 'dropped' && beforeReword(q, read)) {
      throw new UsageError(q.front.id + ' was reworded after version ' + read + ', the one this answer was read from;'
        + ' read it again and answer its current wording');
    }
    const options = parseOptions(q.sections['Options']);
    const amend = input.amend || (movedSince(q, input.version) && q.front.status === 'answered');
    /* an older client's card sends the label with the version it showed, which its newest holder has; typed alone it names no one */
    if (doubled && ((amend && read === undefined) || isAwaiting(q.front))) throw new UsageError(doubled);
    if (amend) {
      if (q.front.status !== 'answered') {
        throw new UsageError(q.front.status === 'dropped'
          ? q.front.id + ' is dropped, not answered; --amend corrects an answered question'
          : q.front.id + ' is not answered yet; answer it without --amend');
      }
      const chosen = resolvePick(q.front.id, pick, options);
      needsWords(q, chosen, note);
      const line = answerLine(q.front.id, chosen, note, options);
      const rows = answerRows(db, q.key);
      const split = splitAnswer({ ...q.front, answer: q.sections['Answer'] }, rows);
      const current = answerParas(split.stands).join(' ');
      const kept = split.kept.map((p) => p.trim()).filter(Boolean);
      if (answerParas(line).join(' ').trim() === current) return { id: q.front.id, key: q.key, name: q.front.name, status: 'answered', amended: false, owner };
      const at = stamp(opts);
      const gaveAt = rows.at(-1)?.at || (kept.length ? q.front.updated || q.front.answered : q.front.answered) || at;
      const was = snapFront(q.front);
      const wasChosen = recordedPick(q.front.id, current, options);
      q.front.updated = at;
      /* words added alone change nothing about what waits */
      const held = chosen ? settleTodo(db, q, chosen, { at, actor: who }) : listOf(q.front, 'stuck').map((k) => labelOf(db, k));
      const placed = placementAnswered(db, q, { pick: chosen, note, line, words: input.words, amend: true }, { at, actor: who, pc: who && who.pc, now: clockNow(opts) });
      saveQ(db, q, (current ? [line, earlierAnswer(gaveAt, at, current), ...kept] : [line, ...kept]).join('\n\n'));
      const changes = { ...changesOf(was, q.front), ...(placed ? placed.changes : {}) };
      if (wasChosen || chosen) changes.chosen = [wasChosen, chosen || null];
      /* a leased correction names the asker it keeps quiet; only the board's own caller sets opts */
      log(db, who, { at, verb: 'amend', front: q.front, changes, note, for: opts.quiet });
      return { id: q.front.id, key: q.key, name: q.front.name, status: 'answered', amended: true, owner, ...stuckOf(held), ...placedOf(placed) };
    }
    /* a pressed answer run again with the pick it stored stands, named; another pick still refuses */
    if (q.front.status === 'answered' && pick) {
      const chosen = resolvePick(q.front.id, pick, options);
      const current = answerParas(standingAnswer(db, { ...q.front, key: q.key, answer: q.sections['Answer'] })).join(' ');
      const same = chosen && recordedPick(q.front.id, current, options) === chosen
        && (!note || answerParas(answerLine(q.front.id, chosen, note, options)).join(' ').trim() === current);
      if (same) return { id: q.front.id, key: q.key, name: q.front.name, status: 'answered', pick: answerToken(q.front.id, chosen), already: true, owner };
    }
    if (!isAwaiting(q.front)) throw new UsageError(q.front.id + ' is already ' + q.front.status + (doubled ? '. ' + doubled : ''));
    const chosen = resolvePick(q.front.id, pick, options);
    needsWords(q, chosen, note);
    const at = stamp(opts);
    const was = snapFront(q.front);
    q.front.status = 'answered';
    q.front.answered = at;
    delete q.front.snooze;
    delete q.front.wokeBy;
    const held = settleTodo(db, q, chosen, { at, actor: who });
    const line = answerLine(q.front.id, chosen, note, options);
    /* only a placement's answer can be undone (undoAnswer) */
    if (isPlacement(q.front)) keepFreed(db, q, heldBy(db, q).on);
    /* a placement question's press creates the task before the answer's row, which says so */
    const placed = placementAnswered(db, q, { pick: chosen, note, line, words: input.words }, { at, actor: who, pc: who && who.pc, now: clockNow(opts) });
    saveQ(db, q, line);
    const changes = { ...changesOf(was, q.front), ...(placed ? placed.changes : {}) };
    if (chosen) changes.chosen = [null, chosen];
    /* a leased panel answer names the asker it keeps quiet, as a correction does */
    log(db, who, { at, verb: 'answer', front: q.front, changes, note, for: opts.quiet });
    wakeLinked(db, q.front, 'answered', { at, by: byOf(who), pc: who && who.pc });
    noteGated(db, q.front, q.front.id + ' (' + q.front.name + ') was answered'
      + (chosen ? ': ' + answerToken(q.front.id, chosen) : '') + (note ? (chosen ? '. ' : ': ') + note : '.') + stuckWords(q.front.id, held), at, who, d);
    return { id: q.front.id, key: q.key, name: q.front.name, status: 'answered', owner, ...stuckOf(held), ...placedOf(placed) };
  });
}

/* what an answer's caller hears of a placement: the task it created, else the outcome */
const placedOf = (placed) => (placed ? { placement: { outcome: placed.outcome, ...(placed.created ? { created: placed.created } : {}), ...(placed.why ? { why: placed.why } : {}) } } : {});

export function drop(db, input = {}, actor, opts = {}) {
  const { id, note } = input;
  const who = actingAs(actor, input);
  return tx(db, () => {
    const d = today(opts);
    const q = writeQuestion(db, id, d);
    if (!isAwaiting(q.front)) throw new UsageError(q.front.id + ' is already ' + endedWord(q.front));
    const at = stamp(opts);
    const was = snapFront(q.front);
    q.front.status = 'dropped';
    q.front.answered = at;
    delete q.front.snooze;
    delete q.front.wokeBy;
    keepFreed(db, q, heldBy(db, q).on);
    const placed = placementAnswered(db, q, { drop: true, note }, { at, actor: who, pc: who && who.pc, now: clockNow(opts) });
    saveQ(db, q, 'Dropped.' + (note ? ' ' + note : ''));
    log(db, who, { at, verb: 'drop', front: q.front, changes: { ...changesOf(was, q.front), ...(placed ? placed.changes : {}) }, note });
    wakeLinked(db, q.front, 'dropped', { at, by: byOf(who), pc: who && who.pc });
    noteGated(db, q.front, q.front.id + ' (' + q.front.name + ') was dropped' + (note ? ': ' + note : '.'), at, who, d);
    return { id: q.front.id, name: q.front.name, status: 'dropped', owner: ownerReport(db, q.front) };
  });
}

/* ---- taken back by the thread that asked it ---- */

/* What only this question's end lets go: `gates` the open tasks no other question holds, and `on` the parked
   tracks, inbox tasks and snoozed questions waiting for it. */
const WAITS_FOR = { track: ['unparkWhen', 'on'], task: ['wake', 'on'], question: ['snooze', 'wakeOn'] };
function heldBy(db, q) {
  const gates = listOf(q.front, 'gates').filter((g) => db.stmt("SELECT 1 FROM records WHERE key = ? AND coalesce(status, '') NOT IN ('done', 'dropped')").get(g));
  const alone = gates.filter((g) => !db.stmt(`SELECT 1 FROM links l JOIN records o ON o.key = l."from" AND o.kind = 'question'
    WHERE l.type = 'gates' AND l."to" = ?1 AND o.key != ?2 AND ${holdsSql('o', '?1')}`).get(g, q.key));
  const on = db.stmt(`SELECT key FROM records WHERE (kind = 'track' AND status = 'parked' AND json_extract(fields, '$.unparkWhen.on') = ?1)
    OR (kind = 'task' AND coalesce(status, '') NOT IN ('done', 'dropped') AND json_extract(fields, '$.wake.on') = ?1)
    OR (kind = 'question' AND status = 'snoozed' AND json_extract(fields, '$.snooze.wakeOn') = ?1)`).all(q.key).map((r) => r.key);
  return { gates, alone, on };
}

/* The records waiting for one question wait for another; answers with those moved. */
function waitFor(db, keys, from, to, { at, actor, note }) {
  return keys.filter((key) => {
    const rec = readRec(db, key);
    const [field, prop] = WAITS_FOR[rec.kind];
    if (!rec.fields[field] || rec.fields[field][prop] !== from) return false;
    rec.fields[field] = { ...rec.fields[field], [prop]: to };
    putRecord(db, rec);
    log(db, actor, { at, verb: 'edit', kind: rec.kind, front: rec.fields, changes: { [field]: [labelOf(db, from), labelOf(db, to)] }, note });
    return true;
  });
}

function setGates(db, q, gates, { at, actor, note }) {
  const was = snapFront(q.front);
  if (gates.length) q.front.gates = gates; else delete q.front.gates;
  q.front.updated = at;
  saveQ(db, q);
  log(db, actor, { at, verb: 'edit', front: q.front, changes: changesOf(was, q.front), note });
}

/* takeBack(db, { id, reason, stands?, done? }, actor): the asking session's own act on its own unanswered question, never the
   user's answer. What waited on it waits on `stands`, another open question of that session, or else waits no longer.
   `done`: a to do the session saw done, which settles one that had gone wrong before, as the user's Done does.
   A go taken back is no go: only an answer grants one (goOf reads answered questions alone), and its tasks are told so. */
export function takeBack(db, input = {}, actor, opts = {}) {
  const who = actingAs(actor, input);
  const session = sessionOfBy(byOf(who));
  const reason = String(input.reason ?? '').replace(/\s+/g, ' ').trim();
  return tx(db, () => {
    const d = today(opts);
    const q = writeQuestion(db, input.id, d);
    const id = q.front.id;
    if (!session || session !== q.front.session) {
      throw new UsageError(id + (session ? ' was asked by another session, and only the one that asked it takes it back' : ' is taken back by the session that asked it; the user drops a question') + '. Nothing was written');
    }
    if (!isAwaiting(q.front)) throw new UsageError(id + ' is already ' + endedWord(q.front) + (q.front.status === 'answered' ? ': the user\'s answer stands' : '') + '. Nothing was written');
    if (!reason) throw new UsageError('taking back ' + id + ' needs one line saying why (--reason): the user reads it. Nothing was written');
    if (reason.length > 300) throw new UsageError('the reason is one line of 300 characters or fewer. Nothing was written');
    const done = input.done === true && q.front.kind === 'todo';
    if (done && String(input.stands ?? '').trim()) throw new UsageError('a to do seen done leaves nothing to wait for, so it names no question that stands. Nothing was written');
    const { gates, on } = heldBy(db, q);
    const noGo = asksGo(q.front);
    let s = String(input.stands ?? '').trim() ? writeQuestion(db, input.stands, d) : null;
    /* with one that stands only that one wakes: the rest wait on it */
    keepFreed(db, q, s ? on.filter((k) => k === s.key) : on);
    const at = stamp(opts);
    const moved = { gates: [], on: [] };
    if (s) {
      if (s.key === q.key) throw new UsageError('stands names ' + id + ' itself: name the question that stays open. Nothing was written');
      if (s.front.session !== session || !isAwaiting(s.front)) {
        throw new UsageError(s.front.id + (s.front.session !== session ? ' was asked by another session' : ' is ' + endedWord(s.front)) + ': stands names an open question of your own. Nothing was written');
      }
      /* one put off until this question ends would sleep for good */
      if (on.includes(s.key)) {
        wokenBy(db, s.key, id + ' taken back', who, at);
        s = loadQuestion(db, s.key, d);
      }
      const mine = listOf(s.front, 'gates');
      moved.gates = gates.filter((g) => !mine.includes(g));
      const why = id + ' was taken back, ' + s.front.id + ' stands';
      /* the user's yes to a go covers the tasks it was told with, and the board words a placement question */
      if (moved.gates.length && (s.front.goOption || isPlacement(s.front))) {
        throw new UsageError(s.front.id + (s.front.goOption ? ' carries a go, which covers only the tasks it was told with' : ' asks where found work goes, and no task waits on that')
          + ', so it cannot take over ' + moved.gates.map((k) => labelOf(db, k)).join(', ') + '. Reword ' + id + ' instead (edits). Nothing was written');
      }
      if (moved.gates.length) setGates(db, s, [...mine, ...moved.gates], { at, actor: who, note: why });
      moved.on = waitFor(db, on.filter((k) => k !== s.key), q.key, s.key, { at, actor: who, note: why });
    }
    const was = { status: q.front.status, ...(q.front.snooze ? { snooze: q.front.snooze } : {}) };
    q.front.status = 'dropped';
    q.front.answered = at;
    delete q.front.snooze;
    delete q.front.wokeBy;
    q.front.takenBack = { by: session, at, reason, ...(s ? { stands: s.key } : {}), was, moved };
    if (done) q.front.takenBack.settled = letGo(db, listOf(q.front, 'gates'), q, { at, actor: who });
    saveQ(db, q, (noGo ? NO_GO[0].toUpperCase() + NO_GO.slice(1) : 'Taken back') + ': ' + reason + (s ? ' (' + s.front.id + ' stands)' : ''));
    log(db, who, { at, verb: 'take-back', front: q.front, changes: { status: [was.status, 'dropped'], takenBack: [null, reason], ...(s ? { stands: [null, s.key] } : {}) }, note: reason });
    const freed = s ? [] : [...heldBy(db, q).alone, ...on].map((k) => labelOf(db, k));
    if (!s) wakeLinked(db, q.front, 'dropped', { at, by: byOf(who), pc: who && who.pc });
    if (!s || noGo) {
      noteGated(db, q.front, id + ' (' + q.front.name + ') was taken back by the thread that asked it' + (noGo ? ', so no go was given: ask anew before any step that needs one' : '') + '. Why: ' + reason, at, who, d, noGo ? on : []);
    }
    return { id, key: q.key, name: q.front.name, status: 'dropped', takenBack: { reason, ...(noGo ? { noGo } : {}), ...(s ? { stands: { id: s.front.id, name: s.front.name } } : {}) },
      ...(freed.length ? { freed } : {}), ...(moved.gates.length || moved.on.length ? { moved: [...moved.gates, ...moved.on].map((k) => labelOf(db, k)) } : {}), owner: ownerReport(db, q.front) };
  });
}

/* What a question's end wakes or unparks, kept on it as each waited, so bringing the question back can undo it. */
function keepFreed(db, q, keys) {
  const freed = {};
  for (const key of keys) {
    const { kind, fields: f } = readRec(db, key);
    if (kind === 'track') freed[key] = { parkReason: f.parkReason, unparkWhen: f.unparkWhen };
    else if (kind === 'question') freed[key] = { snooze: f.snooze };
  }
  if (Object.keys(freed).length) q.front.freed = freed; else delete q.front.freed;
}

/* Whether anyone acted on a freed record since the end: on it, on a track's tasks, or moving work or a handoff on or off it.
   The end's own wake and notes and the board's upkeep are nobody's act. */
const actedSince = (db, rec, q, end) => Boolean(db.stmt(`SELECT 1 FROM activity WHERE seq > ?1 AND verb != 'subscribe' AND actor IS NOT ?2
  AND NOT (at = ?3 AND (instr(coalesce(json_extract(line, '$.note'), ''), 'woken by ' || ?4 || ' ') = 1 OR instr(coalesce(json_extract(line, '$.note'), ''), ?4 || ' (') = 1))
  AND (record = ?5 OR record IN (SELECT task FROM track_items WHERE track = ?5) OR json_extract(diff, '$.track[0]') = ?6 OR json_extract(diff, '$.track[1]') = ?6) LIMIT 1`)
  .get(end.seq, UPKEEP, end.at, q.front.id, rec.key, rec.fields.id));

/* A question open again parks and puts back to sleep what its end freed, except where someone acted since. It runs before the
   undo's other writes, which would read as such an act. Answers with { again, left }, each by label and name. */
function holdAgain(db, q, { at, actor }) {
  const freed = q.front.freed || {};
  delete q.front.freed;
  const end = db.stmt("SELECT seq, at FROM activity WHERE record = ? AND verb IN ('answer', 'drop', 'take-back') ORDER BY seq DESC LIMIT 1").get(q.key);
  const again = [], left = [];
  const note = q.front.id + ' was brought back';
  for (const [key, was] of Object.entries(freed)) {
    const rec = readRec(db, key);
    if (!rec) continue;
    const [field, prop] = WAITS_FOR[rec.kind];
    /* never freed: the board's upkeep was off */
    if ((rec.fields[field] || {})[prop] === q.key) continue;
    if (rec.fields.status !== 'open' || !end || actedSince(db, rec, q, end)) { left.push(namedLabel(db, key)); continue; }
    if (rec.kind === 'track') setStatus(db, rec, 'parked', was, { at, by: byOf(actor), pc: actor && actor.pc }, 'edit', note);
    else {
      const before = snapFront(rec.fields);
      rec.fields.status = 'snoozed';
      rec.fields.snooze = was.snooze;
      delete rec.fields.wokeBy;
      saveQ(db, rec);
      log(db, actor, { at, verb: 'snooze', front: rec.fields, changes: changesOf(before, rec.fields), note });
    }
    again.push(namedLabel(db, key));
  }
  return { ...(again.length ? { again } : {}), ...(left.length ? { left } : {}) };
}
const leftNote = (held) => (held.left ? 'left as it is, since someone acted on it meanwhile: ' + held.left.join(', ') : undefined);

/* A question taken back is as it was: what the standing one took over waits on it again. */
function takeOverBack(db, q, t, ctx) {
  const s = t.stands ? withSections(db, readRec(db, t.stands)) : null;
  if (!s || !isAwaiting(s.front)) return;
  const note = q.front.id + ' was brought back';
  const moved = t.moved || {};
  if ((moved.gates || []).length) setGates(db, s, listOf(s.front, 'gates').filter((g) => !moved.gates.includes(g)), { ...ctx, note });
  waitFor(db, moved.on || [], s.key, q.key, { ...ctx, note });
}

/* The user takes back an answer: the question is open again as it was asked, and what a placement's answer filed goes with it. */
export function undoAnswer(db, key, session, actor, opts = {}) {
  return tx(db, () => {
    const q = loadQuestion(db, key, today(opts));
    const last = db.stmt("SELECT actor FROM activity WHERE record = ? AND verb IN ('answer', 'amend') ORDER BY seq DESC LIMIT 1").get(q.key);
    if (session !== q.front.session && String((last || {}).actor || '').replace(/^[a-z]+:/, '') !== session) throw new UsageError(q.front.id + ' was not asked or answered in this session; the user can correct it on the board');
    if (!isPlacement(q.front)) throw new UsageError(q.front.id + ' is answered: record the corrected answer with the answer tool instead');
    const at = stamp(opts);
    const held = holdAgain(db, q, { at, actor });
    const undone = undoPlaced(db, q, { at, actor, pc: actor && actor.pc, now: clockNow(opts) });
    const was = snapFront(q.front);
    q.front.status = 'open';
    delete q.front.answered;
    delete q.front.updated;
    const { outcome, created, undo, words, settled, note, ...rest } = q.front.placement;
    q.front.placement = rest;
    saveQ(db, q);
    putNotes(db, q.key, []);
    log(db, actor, { at, verb: 'reopen', front: q.front, changes: { status: [was.status, 'open'], undone: [created || outcome || null, null] }, note: ['the user undid the answer', leftNote(held)].filter(Boolean).join('; ') });
    return { id: q.front.id, key: q.key, kind: 'answer', name: q.front.name, state: 'undone', ...(undone ? { undone } : {}), ...held };
  });
}

/* ---- snooze and wake (no timer: a due date wakes when read) ---- */

function wakeStatusFits(kind, statusText) {
  if (!WAKE_ENDINGS[kind]) throw new UsageError('--wake-on takes a question, task, track or workstream, not a ' + kind);
  if (statusText && !WAKE_ENDINGS[kind].includes(statusText)) {
    throw new UsageError('--wake-on names ' + statusText + ', which is not an ending of a ' + kind
      + '; the endings are ' + WAKE_ENDINGS[kind].join(' and '));
  }
}

function parseWakeOn(value) {
  if (typeof value !== 'string' || !value.trim()) throw new UsageError('--wake-on needs a record id');
  const raw = value.trim();
  const cut = raw.indexOf(':');
  const refText = cut < 0 ? raw : raw.slice(0, cut).trim();
  const statusText = cut < 0 ? '' : raw.slice(cut + 1).trim();
  if (cut >= 0 && !statusText) throw new UsageError('--wake-on names no status after the colon: ' + raw);
  if (isKey(refText) || datedLabel(refText)) return { wakeOn: refText, ...(statusText ? { wakeStatus: statusText } : {}) };
  const work = isQuestionToken(refText) ? null : parseWorkToken(refText);
  const kind = work ? work.kind : 'question';
  wakeStatusFits(kind, statusText);
  return { wakeOn: work ? work.id : 'Q' + idNum(refText), ...(statusText ? { wakeStatus: statusText } : {}) };
}

const wakeRecord = (db, link, d) => theRecord(db, link.wakeOn, { day: d });

function endingOf(db, link, d) {
  const e = wakeRecord(db, link, d);
  if (!e) throw new UsageError('--wake-on names ' + link.wakeOn + ', which no record holds');
  wakeStatusFits(e.kind, link.wakeStatus);
  const status = String(e.front.status || '');
  return { ending: WAKE_ENDINGS[e.kind].includes(status) ? status : '', ref: e.key, label: e.label };
}

/* --until, --trigger and --wake-on, read before the store is; null when none is given */
function wakeInput({ until, trigger, wakeOn, asWords }) {
  if (until === undefined && trigger === undefined && wakeOn === undefined) return null;
  if (until !== undefined && !DAY_RE.test(until)) throw new UsageError('--until must be YYYY-MM-DD');
  if (trigger !== undefined && !String(trigger).trim()) throw new UsageError('--trigger needs text');
  if (asWords && trigger === undefined) throw new UsageError('--as-words keeps a --trigger as words; give the --trigger');
  return { until, trigger, asWords: Boolean(asWords), link: wakeOn === undefined ? null : parseWakeOn(wakeOn) };
}

/* words in a wake form (task-completes T-n, track-ends TR-n, question-answered Q-n) are the
   linked wake they spell, read by the park's own parser; like a park, any ending of the record wakes it.
   Words after the record stay as the trigger's note */
function spelledLink(db, trigger) {
  const w = trigger === undefined ? null : spelledWake(trigger);
  if (!w) return null;
  try { return { ...unparkWhenOf(db, w.form + ' ' + w.ref, '--trigger'), rest: w.rest }; } catch (err) { throw new UsageError(err.message); }
}

/* the snooze a question stores, its link checked against the board */
function snoozeOf(db, q, w, d) {
  const spelled = w.asWords ? null : spelledLink(db, w.trigger);
  /* the put-back of a reword names both, the link and the words that spelled it */
  if (spelled && w.link && wakeRecord(db, w.link, d)?.key !== spelled.on) {
    throw new UsageError('--trigger "' + String(w.trigger).trim() + '" spells a wake and --wake-on names another; give one of them');
  }
  const link = w.link ? { ...w.link } : spelled ? { wakeOn: spelled.on } : null;
  if (spelled && !spelled.rest) w = { ...w, trigger: undefined };
  if (link) {
    const end = endingOf(db, link, d);
    if (end.ref === q.key) throw new UsageError((w.link ? '--wake-on' : '--trigger') + ' names ' + q.front.id + ' itself; a question cannot wait on its own ending');
    if (end.ending) throw new UsageError(end.label + ' is already ' + end.ending + '; a wake trigger names an ending that has not happened yet');
    link.wakeOn = end.ref;
  }
  return { ...(w.until !== undefined ? { until: w.until } : {}), ...(w.trigger !== undefined ? { trigger: String(w.trigger).trim() } : {}), ...(link || {}) };
}

/* snooze(db, { id, until, trigger, wakeOn, next }, actor): the conditions combine. `next`, beside its words,
   waits for another session to take the question's track. */
export function snooze(db, input = {}, actor, opts = {}) {
  const w = wakeInput(input);
  if (!w) throw new UsageError('snooze needs at least one of --until, --trigger or --wake-on');
  const who = actor || (input.user ? { user: input.user } : {});
  return tx(db, () => {
    const d = today(opts);
    const q = writeQuestion(db, input.id, d);
    if (!isAwaiting(q.front)) throw new UsageError(q.front.id + ' is ' + q.front.status + '; only open questions snooze');
    const snoozed = snoozeOf(db, q, w, d);
    if (input.next && q.front.track) snoozed.next = db.stmt('SELECT session FROM leases WHERE track = ?').get(q.front.track)?.session ?? '';
    const was = snapFront(q.front);
    q.front.status = 'snoozed';
    q.front.snooze = snoozed;
    delete q.front.wokeBy;
    saveQ(db, q);
    log(db, who, { at: stamp(opts), verb: 'snooze', front: q.front, changes: changesOf(was, q.front) });
    return { id: q.front.id, status: 'snoozed', snooze: shownFront(db, q.front).snooze, owner: ownerReport(db, q.front) };
  });
}

export function wake(db, input = {}, actor, opts = {}) {
  return tx(db, () => {
    const q = writeQuestion(db, input.id, today(opts));
    if (q.front.status !== 'snoozed') throw new UsageError(q.front.id + ' is ' + q.front.status + ', not snoozed');
    wakeOne(db, q, actor, stamp(opts));
    return { id: q.front.id, status: 'open' };
  });
}

/* the wake verb's own write, its row read by the fan-out; returns the snooze it ended, by label */
function wakeOne(db, q, actor, at, note) {
  const ended = shownFront(db, q.front).snooze || {};
  const was = snapFront(q.front);
  q.front.status = 'open';
  delete q.front.snooze;
  delete q.front.wokeBy;
  saveQ(db, q);
  log(db, actor, { at, verb: 'wake', front: q.front, changes: changesOf(was, q.front), ...(note ? { note } : {}) });
  return ended;
}

/* A dropped question back to open, or to snoozed with the wake conditions given (the doctor's undo of a drop) */
export function reopenQuestion(db, input = {}, actor, opts = {}) {
  const w = wakeInput(input);
  return tx(db, () => {
    const d = today(opts);
    const q = writeQuestion(db, input.id, d);
    if (q.front.status !== 'dropped') throw new UsageError(q.front.id + ' is ' + q.front.status + ', not dropped; only a dropped question reopens');
    const back = q.front.takenBack;
    const at = stamp(opts);
    const slept = back && !w && (back.was || {}).snooze;
    const snoozed = w ? snoozeOf(db, q, w, d) : slept && !(slept.wakeOn && endingOf(db, slept, d).ending) ? slept : null;
    const stands = dropStands(db, q);
    const held = holdAgain(db, q, { at, actor });
    if (back) { takeOverBack(db, q, back, { at, actor }); stickAgain(db, q, { at, actor }); }
    const was = snapFront(q.front);
    q.front.status = snoozed ? 'snoozed' : 'open';
    if (snoozed) q.front.snooze = snoozed;
    delete q.front.answered;
    delete q.front.takenBack;
    if (isPlacement(q.front) && q.front.placement.outcome) {
      const { outcome, ...rest } = q.front.placement;
      q.front.placement = rest;
    }
    saveQ(db, q);
    putNotes(db, q.key, []);
    log(db, actor, { at, verb: 'reopen', front: q.front, changes: { ...changesOf(was, q.front), ...(back ? { takenBack: [back.reason, null] } : {}) }, note: leftNote(held) });
    return { id: q.front.id, status: q.front.status, ...held, ...(back ? { broughtBack: true } : {}), ...(snoozed ? { snooze: shownFront(db, q.front).snooze } : {}), ...(stands ? { stands } : {}) };
  });
}

/* What the drop's own transaction did to other records, which a reopen leaves standing: the tasks it gated that got its
   note, and what an end from before `freed` was kept woke and unparked. */
function dropStands(db, q) {
  const drop = db.stmt("SELECT seq, at FROM activity WHERE record = ? AND verb IN ('drop', 'take-back') ORDER BY seq DESC LIMIT 1").get(q.key);
  if (!drop) return null;
  const cause = q.front.id + ' dropped';
  const rows = db.stmt("SELECT record, label, kind, verb, json_extract(line, '$.note') AS note FROM activity WHERE seq > ? AND at = ? ORDER BY seq").all(drop.seq, drop.at)
    .filter((r) => !Object.hasOwn(q.front.freed || {}, r.record));
  const pick = (hit) => [...new Set(rows.filter(hit).map((r) => r.label))];
  const out = {
    woken: pick((r) => r.verb === 'wake' && r.note === 'woken by ' + cause),
    unparked: pick((r) => r.kind === 'track' && r.note === 'unparked: ' + cause),
    noted: pick((r) => r.verb === 'note' && ['task', 'track'].includes(r.kind) && String(r.note).startsWith(q.front.id + ' (') && /\) was (?:dropped|taken back)/.test(r.note)),
  };
  return Object.values(out).some((l) => l.length) ? out : null;
}

/* Every read wakes the date snoozes now due, one row each at one instant, by the
   reader: computed when read, so no timer runs. */
export function wakeDue(db, actor, opts = {}) {
  const d = today(opts);
  const due = () => db.stmt(`SELECT key FROM records WHERE kind = 'question' AND status = 'snoozed'
    AND json_type(fields, '$.snooze.until') = 'text' AND json_extract(fields, '$.snooze.until') <= ? ORDER BY id`).all(d);
  if (!due().length) return [];
  return tx(db, () => {
    const at = stamp(opts);
    const woke = [];
    for (const r of due()) {
      const rec = readRec(db, r.key);
      const was = snapFront(rec.fields);
      rec.fields.status = 'open';
      delete rec.fields.snooze;
      delete rec.fields.wokeBy;
      saveQ(db, rec);
      log(db, actor, { at, verb: 'wake', front: rec.fields, changes: changesOf(was, rec.fields), note: 'its snooze date came' });
      woke.push(rec.fields.id);
    }
    return woke;
  });
}

/* ---- reads ---- */

/* surface(db, { id, session }): asked goes up; the session's subscription is the activity row itself. */
export function surface(db, input = {}, actor, opts = {}) {
  const session = typeof input.session === 'string' ? input.session.trim() : '';
  if (!session) throw new UsageError('surface needs --session');
  wakeDue(db, actor, opts);
  return tx(db, () => {
    const q = writeQuestion(db, input.id, today(opts));
    const was = snapFront(q.front);
    q.front.asked = (typeof q.front.asked === 'number' ? q.front.asked : 0) + 1;
    /* a count, not an edit: the version stays, so a pick the user makes from a card read before it still lands */
    db.stmt('UPDATE records SET fields = ? WHERE key = ?').run(JSON.stringify(ordered(q.front)), q.key);
    log(db, { ...(actor || {}), user: undefined, session }, { at: stamp(opts), verb: 'surface', front: q.front, changes: changesOf(was, q.front) });
    return payloadOf(db, q);
  });
}

/* subscribe(db, { id, session }): the session hears the question's answer; as with
   surface, the activity row is the subscription and the record does not change. */
export function subscribe(db, input = {}, actor, opts = {}) {
  const session = typeof input.session === 'string' ? input.session.trim() : '';
  if (!session) throw new UsageError('subscribe needs --session <own-id>');
  return tx(db, () => {
    const q = writeQuestion(db, input.id, today(opts));
    const out = { id: q.front.id, kind: 'question', name: q.front.name, session };
    if (subscribersOf(db, q.front).includes(session)) return { ...out, added: false };
    log(db, { ...(actor || {}), user: undefined, session }, { at: stamp(opts), verb: 'subscribe', front: q.front, changes: {} });
    return { ...out, added: true };
  });
}

export function show(db, input = {}, actor, opts = {}) {
  wakeDue(db, actor, opts);
  const id = typeof input === 'string' ? input : input.id;
  const q = loadQuestion(db, id, today(opts));
  /* a session's read, logged outside the activity feed */
  const reader = (input && typeof input === 'object' && typeof input.session === 'string' && input.session.trim()) || (actor && actor.session);
  if (reader) noteRead(db, q, reader, 'show', stamp(opts));
  const also = alsoNamed(db, id, q.key);
  return { ...payloadOf(db, q), ...(also.length ? { alsoNamed: also } : {}) };
}

/* show's payload with no wake, for a reader that just woke the set (the working set) */
export const shownByKey = (db, key, opts = {}) => payloadOf(db, loadQuestion(db, key, today(opts)));

/* Blockers first, then oldest; the label breaks a tie (labels are reused). */
const ageOf = (x) => { const ms = Date.parse(x.created); return Number.isFinite(ms) ? ms : 0; };
const blockersThenOldest = (a, b) => (a.blocking ? 0 : 1) - (b.blocking ? 0 : 1) || ageOf(a) - ageOf(b) || idNum(a.id) - idNum(b.id);

/* list(db, { project, projectRepo, workstream, track, session, blocking, snoozed, all }). */
export function list(db, filters = {}, actor, opts = {}) {
  wakeDue(db, actor, opts);
  const d = today(opts);
  const scope = scopeOf(filters.project, filters.projectRepo);
  let wantWs = refTokenOf(filters.workstream, '--workstream', 'WS');
  let wantTrack = refTokenOf(filters.track, '--track', TRACK_IDS);
  if (wantWs !== undefined) wantWs = filterRef(db, wantWs, d);
  if (wantTrack !== undefined) wantTrack = filterRef(db, wantTrack, d);
  const rows = filters.all
    ? db.stmt("SELECT key, kind, slug, fields, body, layout, track, version FROM records WHERE kind = 'question' ORDER BY id").all()
    : db.stmt("SELECT key, kind, slug, fields, body, layout, track, version FROM records WHERE kind = 'question' AND status = ? ORDER BY id")
      .all(filters.snoozed ? 'snoozed' : 'open');
  const out = [];
  for (const r of rows) {
    const raw = JSON.parse(r.fields);
    if (wantWs !== undefined && raw.workstream !== wantWs) continue;
    if (wantTrack !== undefined && raw.track !== wantTrack) continue;
    if (!inProject(scope, raw.projectDir, raw.projectRepo)) continue;
    if (filters.blocking && raw.blocking !== true) continue;
    // A holder sees open placements. Only the asker can wake a sleeping placement.
    if (filters.session && !subscribersOf(db, raw).includes(filters.session) &&
        !(isPlacement(raw) && raw.status === 'open' && ownerOf(db, raw) === filters.session)) continue;
    const e = withSections(db, { ...r, fields: raw });
    const f = shownFront(db, raw);
    out.push({
      id: f.id, key: f.key, name: f.name, project: f.project, projectDir: f.projectDir,
      ...(f.projectRepo ? { projectRepo: f.projectRepo } : {}),
      status: f.status, blocking: f.blocking === true, topic: f.topic,
      created: f.created, asked: f.asked, snooze: f.snooze, gist: e.gist,
      ...(f.wokeBy ? { wokeBy: f.wokeBy } : {}),
      ...(f.ask ? { ask: f.ask } : {}),
      ...(f.crux ? { crux: f.crux } : {}),
      ...(f.kind ? { kind: f.kind, shape: f.shape || {} } : {}),
      /* the pick and an older question's stakes, so a row draws its block as show's record does */
      ...(f.pick ? { pick: f.pick } : {}),
      ...(e.sections['Stakes'] ? { stakes: e.sections['Stakes'] } : {}),
      options: parseOptions(e.sections['Options']),
      ...(f.workstream ? { workstream: f.workstream } : {}),
      ...(f.track ? { track: f.track } : {}),
      ...(f.pc ? { pc: f.pc } : {}),
      ...(listOf(f, 'gates').length ? { gates: listOf(f, 'gates') } : {}),
      ...(f.goOption && { goOption:f.goOption }),
      ...(listOf(f, 'labels').length ? { labels: listOf(f, 'labels') } : {}),
      ...(filters.session && f.placement && trackPlacement(f, f.track, filters.session) && { trackPlacement: true }),
      /* whether the named chat asked it, for a panel that may keep that chat quiet */
      ...(filters.askedBy && f.session === filters.askedBy && { askedByChat: true }),
      ...(listOf(f, 'refs').length ? { refs: listOf(f, 'refs') } : {}),
      ...reversalFields(f, e.sections),
      version: r.version,
      ...(f.reworded ? { reworded: f.reworded } : {}),
    });
  }
  return out.sort(blockersThenOldest);
}

/* A track key as shown: its label and its name, one read per track with `memo`. */
function trackOf(db, key, memo) {
  if (memo && memo.has(key)) return memo.get(key);
  const r = isKey(key) ? db.stmt('SELECT label, title FROM records WHERE key = ?').get(key) : null;
  const out = { track: (r && r.label) || key, ...(r && r.title ? { trackName: r.title } : {}) };
  if (memo) memo.set(key, out);
  return out;
}

/* A row's track (label and name) and asking PC, each only when set (the band, the mark's hover, the Questions tab). */
const whereFrom = (db, f, memo) => ({ ...(f.track ? trackOf(db, f.track, memo) : {}), ...(f.pc ? { pc: f.pc } : {}) });

/* whose an answer reaches, for the presser's toast: the track's lease holder on
   its PC, else the asker on the PC it asked from. */
function ownerReport(db, front) {
  const lease = front.track ? db.stmt('SELECT session, pc FROM leases WHERE track = ?').get(front.track) : null;
  const pc = lease ? lease.pc : front.pc;
  return { session: lease ? lease.session : front.session, ...(front.track ? trackOf(db, front.track) : {}), ...(pc ? { pc } : {}) };
}

/* The open set for an advisory reader: no wake, no write. */
export function peekOpenQuestions(db, { project, projectRepo } = {}) {
  const scope = scopeOf(project, projectRepo);
  const out = [];
  const memo = new Map();
  for (const r of db.stmt("SELECT fields FROM records WHERE kind = 'question' AND status = 'open'").all()) {
    const f = JSON.parse(r.fields);
    if (!inProject(scope, f.projectDir, f.projectRepo)) continue;
    out.push({ id: f.id, name: f.name, blocking: f.blocking === true, projectDir: f.projectDir, session: f.session, ...whereFrom(db, f, memo), created: f.created });
  }
  return out.sort(blockersThenOldest).map(({ created, ...x }) => x);
}

/* a session's own open questions (asked or surfaced), plus the blockers of
   what it engaged: its questions' workstreams and tracks, its subscribed or
   in-hand work, the track it holds. No write. */
export function peekSessionScope(db, { project, projectRepo, session } = {}, opts = {}) {
  if (!session) return [];
  const scope = scopeOf(project, projectRepo);
  const d = today(opts);
  const track = heldTrack(db, session);
  /* a question on the held track is the session's whichever repo asked it; the rest keep to the project */
  const open = db.stmt("SELECT fields FROM records WHERE kind = 'question' AND status = 'open'").all()
    .map((r) => JSON.parse(r.fields)).filter((f) => inProject(scope, f.projectDir, f.projectRepo) || (!!track && f.track === track.key));
  if (!open.length) return [];
  const surfaced = new Set(db.stmt("SELECT DISTINCT record FROM activity WHERE verb IN ('surface', 'subscribe') AND actor = ? AND kind = 'question'")
    .all('session:' + session).map((r) => r.record));
  const holders = new Map();
  const mine = (f) => ownerOf(db, f, holders) === session || listOf(f, 'subscribers').includes(session) || surfaced.has(f.key);
  const near = new Set();
  const take = (sc) => { if (sc.workstream) near.add(sc.workstream); if (sc.track) near.add(sc.track); };
  let engaged = false;
  /* every question it asked, surfaced or (imported) subscribed to, whatever its status */
  const scoped = `SELECT json_extract(fields, '$.workstream') AS workstream, json_extract(fields, '$.track') AS track FROM records WHERE kind = 'question'`;
  for (const r of db.stmt(scoped + " AND (json_extract(fields, '$.session') = ? OR EXISTS (SELECT 1 FROM json_each(fields, '$.subscribers') WHERE value = ?))")
    .all(session, session).concat(db.stmt(scoped + ' AND key IN (SELECT value FROM json_each(?))').all(JSON.stringify([...surfaced])))) {
    engaged = true;
    take(r);
  }
  for (const e of rowsOf(db, `SELECT key, kind, fields FROM records WHERE kind IN ('workstream', 'task')
    AND (EXISTS (SELECT 1 FROM json_each(fields, '$.subscribers') WHERE value = ?)
      OR (kind = 'task' AND ${openRunSql('key', { session: true, worker: 'session' })}))`, session, session)) {
    engaged = true;
    take(scopeOfRecord(db, e.key, d));
  }
  if (track) { engaged = true; take({ workstream: track.front.workstream, track: track.key }); }
  const inScope = (f) => engaged && f.blocking === true && (!near.size
    || (f.workstream && near.has(f.workstream)) || (f.track && near.has(f.track)) || (!f.workstream && !f.track));
  const out = [];
  const memo = new Map();
  for (const f of open) {
    const own = mine(f);
    if (!own && !inScope(f)) continue;
    out.push({ id: f.id, name: f.name, blocking: f.blocking === true, projectDir: f.projectDir, session: f.session, ...whereFrom(db, f, memo), own, created: f.created });
  }
  return out.sort(blockersThenOldest).map(({ created, ...x }) => x);
}

/* the reply's names line for the open set, or '' when nothing is open.
   With a session it names only the questions that session owns, never counting the rest;
   '' when it owns none open. `urls` ({ record(key), open(projectName) }) is the API's. */
export function namesLine(db, input = {}, actor, opts = {}) {
  const { project, projectRepo, session, blocking } = input;
  /* over the wire `urls` is { base }, the board's web address */
  const base = input.urls && typeof input.urls.base === 'string' ? input.urls.base.replace(/\/+$/, '') : '';
  const urls = base ? { record: (k) => base + WEB.record(k), open: (p) => base + WEB.needsYou(p) } : input.urls;
  /* a session's own set holds its held track's questions from other repos, so its list is not cut by project */
  let open = list(db, session ? { blocking } : { project, projectRepo, blocking }, actor, opts);
  if (session) {
    const keep = new Set(peekSessionScope(db, { project, projectRepo, session }, opts).filter((q) => q.own).map((q) => q.id));
    open = open.filter((e) => keep.has(e.id));
  }
  if (!open.length) return '';
  /* the set link names the project by its shared name, as the needs-you page filters */
  const named = new Set(open.map((e) => nameOf(e.projectRepo, e.projectDir)));
  const setUrl = urls && urls.open ? urls.open(named.size === 1 ? [...named][0] : null) : '';
  const link = (text, url) => (url ? '[' + text + '](' + url + ')' : text);
  const n = open.length;
  const label = (e) => (e.id + ' ' + String(e.name || '')).replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim();
  const names = open.slice(0, 3).map((e) => link(label(e), urls && urls.record ? urls.record(e.key) : ''));
  return '\u2753 **' + link(n + ' open question' + (n === 1 ? '' : 's'), setUrl) + '**: '
    + names.join(' \u00b7 ') + (n > 3 ? ' and ' + link((n - 3) + ' more', setUrl) : '');
}

/* ---- the question's own edit ---- */

/* A question edit may move its workstream and plan (its track now);
   the refusals below are the scope: labels and refs come at register only. */
function refuseQuestionFlag(c) {
  if (c.status !== undefined) throw new UsageError('a question changes state through answer, drop, snooze and wake, not --status');
  if (c.name !== undefined) throw new UsageError('a question is renamed by rewording it (a reworded payload on stdin), not --name');
  if (c.priority !== undefined) throw new UsageError('a question carries no priority');
  if (c.ordinal !== undefined) throw new UsageError('a question carries no ordinal');
  for (const [key, add, remove] of [['labels', c.addLabel, c.removeLabel], ['refs', c.addRef, c.removeRef]]) {
    if (add?.length || remove?.length) throw new UsageError("a question's " + key + ' are set when it registers; question edit does not change them');
  }
  if (c.addProject?.length || c.removeProject?.length) throw new UsageError('a question carries no projects');
}

/* What a rewording may change on the front; the body is re-rendered whole. */
const WORDING = ['name', 'ask', 'topic', 'blocking', 'pick', 'crux', 'kind', 'shape', 'revisits', 'cites', 'mission', 'evidence'];
const SECTION_PARTS = [['options', 'Options'], ['stakes', 'Stakes'], ['whileThisWaits', 'While this waits'], ['context', 'Context'], ['reversal', 'Reversal']];
const blankOf = (v) => (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) ? null : v);
const sameJson = (a, b) => JSON.stringify(blankOf(a)) === JSON.stringify(blankOf(b));

/* a press on a card drawn before the rewording names options the question may no longer have. */
const beforeReword = (q, version) => version !== undefined && version !== null && !!q.front.reworded
  && Number(version) < Number(q.front.reworded.version);

/* The payload's scope a rewording does not apply: the question keeps its own. */
function scopeKept(db, p, front, d) {
  const keyOf = (t) => filterRef(db, t, d);
  const gates = listOf(front, 'gates');
  return [
    p.workstream && keyOf(p.workstream) !== (front.workstream || '') ? 'workstream' : '',
    p.track && keyOf(p.track) !== (front.track || '') ? 'track' : '',
    p.gates.length && (p.gates.length !== gates.length || p.gates.some((g) => !gates.includes(keyOf(g)))) ? 'gates' : '',
  ].filter(Boolean);
}

/* a whole ask payload rewords an open question in place, checked as a
   strict registration; the id, key, session, project, gates and track stay. */
function reword(db, q, raw, at, d, warnings) {
  if (!['open', 'snoozed'].includes(q.front.status)) {
    throw new UsageError(q.front.id + ' is ' + q.front.status + '; only an open or snoozed question is reworded, so ask a new one');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new UsageError('the reworded payload must be a JSON object');
  const f = q.front;
  let p;
  try {
    p = validatePayload({ ...raw, session: f.session || raw.session, projectRepo: f.projectRepo || raw.projectRepo, projectDir: f.projectDir || raw.projectDir }, true, listOf(f, 'gates').length > 0);
  } catch (e) {
    throw e instanceof UsageError ? new UsageError(e.message.replace(/^register payload/, 'the reworded payload')) : e;
  }
  if (p.goOption && listOf(f, 'gates').some(isLook(db))) throw new UsageError(NO_GO_ON_LOOK);
  /* the board's own lines a session cannot send stay with a kind; its go line is worded again */
  if (p.kind) {
    const kept = (f.kind && f.shape && Array.isArray(f.shape.board) ? f.shape.board : []).filter((l) => !GO_ONE.test(l));
    if (kept.length) p.shape = { ...p.shape, board: kept };
    p.gist = shapeGist(p);
  }
  if (p.goOption && p.kind) boardLine(p, goWords(p.goOption, listOf(f, 'gates').map((g) => labelOf(db, g))));
  else if (p.goOption) p.gist = withGoLine(p.gist, p.goOption, listOf(f, 'gates').map((g) => labelOf(db, g)));
  const { rulings, linked } = rulingChecks(db, p, true, d);
  warnings.push(...linked);
  if (rulings.length && !p.blocking) warnings.push(f.id + ' reverses a ruling, so it is stored blocking');
  if (rulings.length) p.blocking = true;
  /* a ruling's quote is frozen at registration: the same rulings keep it */
  p.reverses = sameJson(p.revisits, listOf(f, 'revisits')) ? (q.sections['Reverses'] || '') : rulings.map(reversesBlock).join('\n\n');
  const long = longAsk(f.id, p.ask);
  if (long) warnings.push(long);
  if (p.notes) warnings.push(...p.notes);
  if (!p.kind) p.ask = askWithTokens(f.id, p.ask, p.options);
  const next = { ...f, name: p.name, ask: p.ask, blocking: p.blocking, crux: p.crux, revisits: p.revisits, cites: p.cites, evidence: p.evidence };
  if (p.kind) { next.kind = p.kind; next.shape = p.shape; } else { delete next.kind; delete next.shape; }
  if (p.pick) next.pick = p.pick; else delete next.pick;
  if (p.topic !== undefined) next.topic = p.topic;
  if (p.mission !== undefined) next.mission = p.mission;
  if (p.goOption) next.goOption = p.goOption; else delete next.goOption;
  const body = renderBody(next, p);
  const now = questionSections(body, '');
  const parts = WORDING.filter((k) => !sameJson(f[k], next[k]));
  if (q.gist !== now.gist) parts.push('gist');
  for (const [part, heading] of SECTION_PARTS) if ((q.sections[heading] || '') !== (now.sections[heading] || '')) parts.push(part);
  const pw = pickWarning(f.id, p);
  if (pw) warnings.push(pw);
  warnings.push(...headlineWarnings(f.id, p));
  if (!parts.length) return { parts, p };
  /* saveQ moves the version once, so this is the reworded record's own version */
  next.reworded = { at, version: q.version + 1 };
  q.front = next;
  q.body = body;
  return { parts, p };
}

const isLook = (db) => (k) => Boolean(db.stmt("SELECT 1 FROM records WHERE key = ? AND EXISTS (SELECT 1 FROM json_each(fields, '$.labels') WHERE value = 'look')").get(k));

/* editQuestion(db, { id, payload, workstream, track, clearWorkstream, clearTrack, pick, clearPick, addGate, removeGate, version }, actor):
   today's `question edit`, and with `payload` a rewording; a stale version is refused plainly. */
export function editQuestion(db, input = {}, actor, opts = {}) {
  const c = { ...input };
  refuseQuestionFlag(c);
  const rewording = c.payload !== undefined && c.payload !== null;
  if (rewording && (c.pick !== undefined || c.clearPick)) throw new UsageError('the reworded payload carries the pick; leave out --pick and --clear-pick');
  if (c.clearWorkstream && c.workstream !== undefined) throw new UsageError('pick one of --workstream and --clear-workstream');
  if (c.clearTrack && c.track !== undefined) throw new UsageError('pick one of --track and --clear-track');
  c.workstream = refTokenOf(c.workstream, 'workstream', 'WS');
  c.track = refTokenOf(c.track, 'track', TRACK_IDS);
  if (c.pick !== undefined && c.clearPick) throw new UsageError('pick one of --pick and --clear-pick');
  if (c.pick !== undefined && (typeof c.pick !== 'string' || !c.pick.trim())) throw new UsageError('--pick needs an option letter');
  const addGate = gateList(c.addGate, '--add-gate');
  const removeGate = gateList(c.removeGate, '--remove-gate');
  if (!rewording && c.workstream === undefined && c.track === undefined && !c.clearWorkstream && !c.clearTrack
    && c.pick === undefined && !c.clearPick && !addGate.length && !removeGate.length) {
    throw new UsageError('question edit needs at least one field flag, or a reworded payload as JSON on stdin');
  }
  const who = actingAs(actor, input);
  return tx(db, () => {
    const d = today(opts);
    const at = stamp(opts);
    if (c.workstream) c.workstream = refFor(db, c.workstream, 'workstream', d);
    if (c.track) c.track = refFor(db, c.track, 'track', d);
    const addRefs = addGate.map((g) => refFor(db, g, 'task', d));
    const removeRefs = removeGate.map((g) => filterRef(db, g, d));
    let q = writeQuestion(db, c.id, d);
    if (movedSince(q, c.version)) throw new UsageError(q.front.id + ' moved since version ' + c.version + ' (now ' + q.version + '); read it again');
    /* the board words a placement question and its track stops the finish, so no edit changes either */
    if (isPlacement(q.front)) throw new UsageError(q.front.id + ' is a placement question the board asked; it changes only by its answer or drop');
    /* a reword tells the question again, so a sleeper wakes first, by the wake verb's own write */
    const woke = rewording && q.front.status === 'snoozed' ? wakeOne(db, q, who, at) : null;
    if (woke) q = loadQuestion(db, q.key, d);
    const before = snapFront(q.front);
    const warnings = [];
    const worded = rewording ? reword(db, q, c.payload, at, d, warnings) : { parts: [] };
    const changed = [];
    const setScalar = (key, value) => { if (String(q.front[key] ?? '') !== String(value)) { q.front[key] = value; changed.push(key); } };
    const clearScalar = (key) => { if (q.front[key] !== undefined && q.front[key] !== '') { delete q.front[key]; changed.push(key); } };
    if (c.clearWorkstream) clearScalar('workstream'); else if (c.workstream !== undefined) setScalar('workstream', c.workstream);
    if (c.clearTrack) clearScalar('track'); else if (c.track !== undefined) setScalar('track', c.track);
    if (c.pick !== undefined || c.clearPick) {
      if (!['open', 'snoozed'].includes(q.front.status)) throw new UsageError(q.front.id + ' is ' + q.front.status + '; a pick is set on an open or snoozed question');
      let next;
      if (c.pick !== undefined) {
        const typed = parseOptions(q.sections['Options']).filter((o) => String(o.type || '').trim());
        const hit = typed.find((o) => matchesToken(q.front.id, o.type.trim(), c.pick.trim()));
        if (!hit) {
          throw new UsageError('pick "' + c.pick + '" names no option of ' + q.front.id
            + (typed.length ? '; the options are ' + typed.map((o) => o.type.trim()).join(', ') : '; it has no typed options'));
        }
        next = hit.type.trim();
      }
      if ((q.front.pick ?? '') !== (next ?? '')) {
        if (next === undefined) delete q.front.pick; else q.front.pick = next;
        changed.push('pick');
      }
    }
    let gained = [];
    if (addRefs.length || removeRefs.length) {
      const cur = listOf(q.front, 'gates');
      gained = addRefs.filter((g) => !cur.includes(g) && !removeRefs.includes(g));
      const next = cur.concat(addRefs.filter((g) => !cur.includes(g))).filter((g) => !removeRefs.includes(g));
      if (next.length !== cur.length || next.some((g, i) => g !== cur[i])) { q.front.gates = next; changed.push('gates'); }
      if (q.front.stuck) { q.front.stuck = q.front.stuck.filter((g) => next.includes(g)); if (!q.front.stuck.length) delete q.front.stuck; }
      if (q.front.goOption && changed.includes('gates')) {
        /* the user's yes covers the tasks it named: a gate added after it would widen what it frees */
        if (gained.length && !['open', 'snoozed'].includes(q.front.status)) throw new UsageError(q.front.id + ' is ' + q.front.status + ', and its go covers only the tasks it named when the user answered: ask a new question for ' + gained.map((g) => labelOf(db, g)).join(', '));
        if (gained.some(isLook(db))) throw new UsageError(NO_GO_ON_LOOK);
        const left = listOf(q.front, 'gates');
        /* no gate left frees nothing, so the mark and its line go */
        if (!left.length) delete q.front.goOption;
        const words = left.length ? goWords(q.front.goOption, left.map((g) => labelOf(db, g))) : '';
        q.body = words ? q.body.replace(GO_LINE, words + '\n') : q.body.replace(GO_LINE, '');
        if (q.front.shape && Array.isArray(q.front.shape.board)) {
          const board = q.front.shape.board.map((l) => (GO_ONE.test(l) ? words : l)).filter(Boolean);
          const { board: _b, ...rest } = q.front.shape;
          q.front.shape = board.length ? { ...rest, board } : rest;
        }
      }
    }
    if (rewording) {
      const kept = scopeKept(db, worded.p, q.front, d);
      if (kept.length) {
        warnings.push(q.front.id + ' keeps its ' + kept.join(' and ') + ': a rewording changes the wording only;'
          + ' move them with question edit ' + q.front.id + ' --workstream, --track, --add-gate or --remove-gate');
      }
    }
    /* a rewording answers as register does, so the mod's card reads the numbered ask */
    const said = rewording ? { key: q.key, ask: q.front.ask, ...(worded.p.revisits.length ? { reverses: parseReverses(worded.p.reverses) } : {}),
      ...(worded.p.kind ? boardOf(worded.p.shape) : {}) } : {};
    const out = { id: q.front.id, kind: 'question', name: q.front.name, changed, ...(rewording ? { reworded: worded.parts, ...said } : {}), ...(woke ? { woke } : {}) };
    if (warnings.length) out.warnings = warnings;
    if (!changed.length && !worded.parts.length) return { ...out, version: q.version };
    q.front.updated = at;
    saveQ(db, q);
    const note = worded.parts.length ? 'reworded: ' + worded.parts.join(', ') : undefined;
    log(db, who, { at, verb: 'edit', front: q.front, changes: changesOf(before, q.front), note });
    /* a gate added after registration ends the asker's run on a look task as register does */
    const looks = q.front.session && ['open', 'snoozed'].includes(q.front.status) ? gained.filter(isLook(db)) : [];
    if (looks.length) endSessionRuns(db, { session: q.front.session, tasks: looks, note: 'the look asked the user ' + q.front.id + ', which gates it' }, { ...(typeof who === 'object' ? who : { by: who }), now: clockNow(opts) });
    return { ...out, version: q.version + 1 };
  });
}

