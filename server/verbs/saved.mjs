/* What one session saved, and its undo: a ruling, a project fact and a journal note save at once, and the
   user takes one back from the reply. The board answers both, so any PC shows the same rows. */
import { readTx, tx } from '../db.mjs';
import { actorOf, labelOf, logRow, talkWord } from '../records.mjs';
import { copiedFrom } from '../handoff-text.mjs';
import { UsageError, theRecord } from './labels.mjs';
import { reopenQuestion, undoAnswer } from './questions.mjs';
import { overrideDecide, overrideRequest } from './override.mjs';
import { retireKnowledge } from './work.mjs';

const KEPT = 20;
const DAY = 86400000;
/* a note as `note` wrote it: the board's own lines and one that also rewrote its record are never taken back alone */
const NOTES = `SELECT n.id, n.at, n.body, n.record FROM activity a JOIN notes n ON n.record = a.record AND n.at = a.at AND n.actor = a.actor
  WHERE a.verb = 'note' AND a.actor = ? AND json_extract(a.line, '$.changes.history') IS NULL`;
/* one taken back: the journal lost its words, the activity line still has them */
const GONE = `SELECT a.at, a.record, json_extract(a.line, '$.note') AS body FROM activity a WHERE a.verb = 'note' AND a.actor = ?
  AND json_extract(a.line, '$.changes.history') IS NULL AND NOT EXISTS (SELECT 1 FROM notes n WHERE n.record = a.record AND n.at = a.at AND n.actor = a.actor)`;
const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/* savedRecords(db, { session, since? }): newest first; what was undone stays and says so */
export function savedRecords(db, input = {}, actor) {
  const session = String(input.session ?? '').trim();
  if (!session) throw new UsageError('savedRecords needs a session');
  const since = input.since === undefined ? actorOf(actor).date.getTime() - 7 * DAY : Date.parse(input.since);
  if (!Number.isFinite(since)) throw new UsageError('since is a date');
  return readTx(db, () => {
    const made = db.stmt(`SELECT r.key, r.fields FROM activity a JOIN records r ON r.key = a.record
      WHERE a.verb = 'create' AND a.kind = 'knowledge' AND a.actor = ? ORDER BY a.seq DESC LIMIT ?`).all('session:' + session, KEPT);
    /* one read for them all: each pass over the board's records costs milliseconds */
    const replaced = db.stmt(`SELECT label, json_extract(fields, '$.supersededBy') AS by FROM records
      WHERE kind = 'knowledge' AND status = 'superseded' AND json_extract(fields, '$.supersededBy') IN (SELECT value FROM json_each(?))`).all(JSON.stringify(made.map((r) => r.key)));
    const records = made.map(({ key, fields }) => {
      const f = JSON.parse(fields);
      const replaces = replaced.filter((r) => r.by === key).map((r) => r.label);
      return { id: f.id, kind: f.type === 'decision' ? 'decision' : 'fact', title: f.name, at: f.created, ...(f.words ? { words: f.words } : {}),
        state: ['withdrawn', 'retired'].includes(f.status) ? 'undone' : f.status === 'superseded' ? 'replaced' : 'saved', ...(replaces.length ? { replaces } : {}) };
    });
    const notes = [[NOTES, 'saved'], [GONE, 'undone']].flatMap(([sql, state]) => db.stmt(sql + ' ORDER BY a.seq DESC LIMIT ?').all('session:' + session, KEPT)
      .map((n) => ({ id: labelOf(db, n.record), kind: 'note', title: one(n.body).slice(0, 160), at: n.at, state })));
    return [...records, ...notes].filter((r) => Date.parse(r.at) >= since).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, KEPT);
  });
}

/* undoSaved(db, { id, at? }, actor): takes back what this session saved, on the user's word or press.
   `at` is a note's time; without it the session's newest note on the record goes. */
export function undoSaved(db, input = {}, actor) {
  const ctx = actorOf(actor);
  const session = ctx.session || (/^user:(.+)$/.exec(ctx.by) || [])[1];
  if (!session) throw new UsageError('undo needs the session that saved it');
  return tx(db, () => {
    const id = String(input.id ?? '').trim();
    const e = theRecord(db, id, { day: ctx.day, justEnded: true });
    if (e && e.kind === 'question') return undoQuestion(db, e, session, actor);
    if (!e || ['profile', 'handoff'].includes(e.kind)) throw new UsageError('nothing to undo under ' + id);
    if (e.kind !== 'knowledge' || input.at !== undefined) return undoNote(db, e, input.at, session, ctx);
    if (!db.stmt("SELECT 1 FROM activity WHERE record = ? AND verb = 'create' AND actor = ?").get(e.key, 'session:' + session)) throw new UsageError(e.label + ' was not saved in this ' + talkWord(session) + '; the user can correct it on the board');
    if (e.front.status !== 'active') throw new UsageError(e.label + ' is ' + e.front.status + ' already');
    const kind = e.front.type === 'decision' ? 'decision' : 'fact';
    const out = { id: e.label, kind, name: e.front.name, state: 'undone' };
    if (kind === 'fact') {
      retireKnowledge(db, { id: e.label, reason: 'the user undid it' }, actor);
      return out;
    }
    const asked = overrideRequest(db, { kind: 'withdraw', session, reason: 'The user took back this ruling.', summary: 'Withdraw ' + e.label + ', which the user took back', items: [{ record: e.label }] }, actor);
    const { restored } = overrideDecide(db, { request: asked.request, decision: 'withdraw' }, { ...(actor && typeof actor === 'object' ? actor : {}), by: 'user:' + session });
    return { ...out, ...(restored && restored.length ? { restored } : {}) };
  });
}

/* A question this session took back is open again; an answer it recorded is taken off. */
function undoQuestion(db, e, session, actor) {
  const by = { ...(actor && typeof actor === 'object' ? actor : {}), session: undefined, by: 'user:' + session };
  if (e.front.status === 'answered') return undoAnswer(db, e.key, session, by);
  /* a decline it recorded from the user's words is undone as an answer is */
  const declined = !e.front.takenBack && e.front.status === 'dropped'
    && (db.stmt("SELECT actor FROM activity WHERE record = ? AND verb = 'drop' ORDER BY seq DESC LIMIT 1").get(e.key) || {}).actor === 'user:' + session;
  if (!declined && (!e.front.takenBack || e.front.session !== session)) throw new UsageError('nothing to undo under ' + e.label + ', which is ' + e.front.status);
  const { again, left } = reopenQuestion(db, { id: e.key }, by);
  return { id: e.label, key: e.key, kind: 'question', name: e.front.name, state: 'undone', broughtBack: true, ...(again ? { again } : {}), ...(left ? { left } : {}) };
}

function undoNote(db, e, at, session, ctx) {
  const by = 'session:' + session;
  const mine = db.stmt(NOTES + ' AND a.record = ? ORDER BY n.id DESC').all(by, e.key).filter((n) => at === undefined || n.at === at);
  if (!mine.length) throw new UsageError('this ' + talkWord(session) + ' has no note to take back on ' + e.label);
  if (at !== undefined && mine.length > 1) throw new UsageError(e.label + ' has two notes of that time; the user can correct them on the board');
  const [note] = mine;
  /* the sentences the note handed to other tasks go with it */
  const copies = db.stmt('SELECT n.id, n.body, n.record FROM notes n WHERE n.actor = ? AND n.at = ? AND n.record != ?').all(by, note.at, e.key).filter((n) => n.body.startsWith(copiedFrom(e.label, '').trimEnd()));
  for (const n of [note, ...copies]) db.stmt('DELETE FROM notes WHERE id = ?').run(n.id);
  logRow(db, ctx, { verb: 'edit', kind: e.kind, front: e.front, changes: { journal: 'a note taken back' }, note: 'the user undid a note' });
  return { id: e.label, kind: 'note', name: one(note.body).slice(0, 160), at: note.at, state: 'undone', ...(copies.length ? { copies: copies.map((n) => labelOf(db, n.record)) } : {}) };
}
