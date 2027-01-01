/* What happened, read from the activity rows, and the facts an alert shows, read from the records when it is
   sent: a name that changed, or a question answered meanwhile, is seen then. */
import { loadRecord } from '../verbs/graph.mjs';
import { resolveRecord } from '../verbs/labels.mjs';
import { projectName } from '../verbs/placement-spot.mjs';
import { shownByKey } from '../verbs/questions.mjs';
import { talkWord } from '../records.mjs';
import { flat } from './places.mjs';

const QUESTION_EVENTS = ['blocking', 'open', 'woken'];
/* A settled one of these is taken back where the service can. */
export const TAKEN_BACK = [...QUESTION_EVENTS, 'needs-you', 'depth'];

const list = (v) => (Array.isArray(v) ? v : []);
const parsed = (s) => { try { return JSON.parse(s); } catch { return null; } };
const sessionBy = (by) => (/^session:(.+)$/.exec(String(by || '')) || [])[1] || '';
const from = (ch, k) => (Array.isArray((ch || {})[k]) ? ch[k][0] : undefined);
const to = (ch, k) => (Array.isArray((ch || {})[k]) ? ch[k][1] : undefined);

/* One activity row: { settled: key } when it ends what was told, { seed } when it is news. */
export function readRow(row) {
  const l = parsed(row.line);
  if (!l || !l.key) return {};
  const ch = l.changes;
  const seed = (event, more = {}) => ({ event, subject: l.key, session: '', ...more });
  if (l.kind === 'question') {
    const settled = ['answer', 'drop', 'take-back', 'snooze'].includes(l.verb) ? l.key : '';
    if (l.verb === 'create') return { seed: seed('open') };
    /* the user named the day, so that one is told when a quiet time or a pause ends, never dropped for it */
    if (l.verb === 'wake') return { seed: seed('woken', { note: flat(l.note), ...(DATED.test(l.note) ? { dated: true } : {}) }) };
    const closed = l.verb === 'answer' ? from(ch, 'status') !== 'snoozed' : l.verb === 'drop' || l.verb === 'take-back';
    /* the PC of the session it was pressed in has said so there */
    if (closed) return { settled, seed: seed('closed', { how: l.verb === 'answer' ? 'answered' : 'dropped', ...(/^user:./.test(String(l.by)) && row.pc ? { notOn: row.pc } : {}) }) };
    return { settled };
  }
  const by = sessionBy(l.by);
  if (l.kind === 'task' && l.verb === 'edit' && by && ['done', 'dropped'].includes(to(ch, 'status'))) {
    return { seed: seed(to(ch, 'status') === 'done' ? 'task-completed' : 'task-dropped', { session: by }) };
  }
  if (l.kind === 'workstream' && l.verb === 'close' && by) return { seed: seed('plan-closed', { session: by }) };
  if (l.kind === 'handoff' && l.verb === 'create') return { seed: seed('handoff') };
  /* a session's own take of a parked track is the user's act; the board's is news */
  if (l.kind === 'track' && l.verb === 'edit' && from(ch, 'status') === 'parked' && to(ch, 'status') === 'open' && /^board:/.test(String(l.by))) {
    return { seed: seed('track', { note: flat(l.note).replace(/^unparked: /, '') }) };
  }
  return {};
}

export const nameOfThread = (db, session) => (session ? db.stmt('SELECT name, pc FROM thread_names WHERE session = ?').get(session) : null) || null;

/* The PC that runs a session: what told its name, else its lease, else the last row it wrote. */
function pcOfSession(db, session) {
  if (!session) return '';
  return (nameOfThread(db, session) || {}).pc || (db.stmt('SELECT pc FROM leases WHERE session = ?').get(session) || {}).pc
    || (db.stmt('SELECT pc FROM activity WHERE actor = ? AND pc IS NOT NULL ORDER BY seq DESC LIMIT 1').get('session:' + session) || {}).pc || '';
}

/* The session an alert is about, which the board may still wait a moment to hear the name of. */
export function sessionOfSeed(db, seed) {
  if (seed.session) return seed.session;
  const rec = seed.key ? null : loadRecord(db, seed.subject);
  if (rec) return rec.kind === 'question' ? rec.fields.session || '' : '';
  return (db.stmt('SELECT session FROM handoffs WHERE key = ?').get(seed.subject) || {}).session || '';
}

const DATED = /snooze date/;
const CAUSE = /^(?:woken by )?([A-Z]+-?\d+) (.+)$/;
/* "T-12 done" as the record's name and what became of it. */
function causeOf(db, note) {
  const m = CAUSE.exec(note || '');
  const r = m ? resolveRecord(db, m[1]) : null;
  const name = r && r.front ? flat(r.front.name) : '';
  return name ? name + ', ' + m[2] : DATED.test(note || '') ? 'its snooze date' : '';
}

const projectKey = (v) => String(v || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/* Everything an alert may show, as the records have it now; null when its record is gone. */
export function factsOf(db, seed) {
  const f = { event: seed.event, id: '', lead: '', ask: '', thread: '', trackId: '', track: '', trackKey: '', project: '', projects: [], app: '', pc: '', blocking: false, kind: 'info', link: '', woken: '' };
  let track = '';
  let ws = '';
  let named = '';
  const session = sessionOfSeed(db, seed);
  const rec = seed.key ? null : loadRecord(db, seed.subject);
  const r = rec ? rec.fields : {};
  if (QUESTION_EVENTS.includes(seed.event) || seed.event === 'closed') {
    if (!rec) return null;
    f.id = r.id;
    f.ask = flat(r.ask) || flat(r.name);
    track = r.track || (db.stmt(`SELECT ti.track FROM json_each(?) g JOIN track_items ti ON ti.task = g.value LIMIT 1`).get(JSON.stringify(list(r.gates))) || {}).track || '';
    ws = r.workstream || '';
    named = r.projectRepo || r.projectDir || '';
    f.project = flat(r.project);
    if (seed.event === 'closed') {
      f.kind = seed.how === 'answered' ? 'answer' : 'dropped';
      f.lead = seed.how === 'answered' ? 'Answered' : 'Dropped';
    } else {
      f.blocking = r.blocking === true;
      if (seed.event === 'open' && f.blocking) f.event = 'blocking';
      f.kind = f.blocking ? 'blocker' : 'question';
      const back = seed.event === 'woken';
      f.lead = f.blocking ? (back ? 'Back, and stopped until you answer' : 'Stopped until you answer') : back ? 'Back from its snooze' : 'Question';
      if (back) f.woken = causeOf(db, seed.note);
      if (f.blocking) f.holds = flat((loadRecord(db, list(r.gates)[0] || '') || { fields: {} }).fields.name);
      try {
        const q = shownByKey(db, seed.subject);
        const hit = list(q.options).find((o) => String(o.type).toLowerCase() === String(q.pick || '').toLowerCase());
        if (hit) f.pick = flat(hit.option);
      } catch {}
    }
  } else if (seed.event === 'handoff') {
    const h = db.stmt('SELECT label, focus, track FROM handoffs WHERE key = ?').get(seed.subject);
    if (!h) return null;
    Object.assign(f, { id: h.label, ask: flat(h.focus), kind: 'handoff', lead: 'A handoff is ready' });
    track = h.track || '';
  } else if (seed.key) {
    f.key = seed.key;
    f.ask = flat(seed.says);
    f.kind = seed.event;
    f.lead = seed.event === 'depth' ? 'Nearly full' : seed.permission ? 'Waits for your permission' : 'Waits on you';
    track = (seed.track && (resolveRecord(db, seed.track, { kinds: ['track'] }) || {}).key) || (db.stmt('SELECT track FROM leases WHERE session = ?').get(session) || {}).track || '';
    named = seed.project || '';
  } else {
    if (!rec) return null;
    f.id = r.id;
    f.ask = flat(r.name);
    ws = rec.kind === 'workstream' ? rec.key : r.workstream || '';
    if (rec.kind === 'track') track = rec.key;
    else if (rec.kind === 'task') track = (db.stmt('SELECT track FROM track_items WHERE task = ?').get(rec.key) || {}).track || '';
    [f.kind, f.lead] = { 'task-completed': ['done', 'Done'], 'task-dropped': ['dropped', 'Dropped'], 'plan-closed': ['closed', 'Closed'], track: ['track', 'Woke up'] }[seed.event];
    /* its name is the line under this one already */
    if (rec.kind === 'track') { f.woken = causeOf(db, seed.note); f.ask = f.woken; }
  }
  const t = track ? loadRecord(db, track) : null;
  if (t) {
    Object.assign(f, { trackKey: t.key, trackId: t.fields.id, track: flat(t.fields.name) });
    ws = ws || t.fields.workstream || '';
  }
  const w = ws ? loadRecord(db, ws) : null;
  f.project = f.project || (w ? projectName(db, ws) : '') || flat(named.replace(/\\/g, '/').split('/').filter(Boolean).pop());
  f.projects = [...new Set([named, ...(w ? [...list(w.fields.projectRepos), ...list(w.fields.projects)] : [])].map(projectKey).filter(Boolean))];
  f.workstream = w ? flat(w.fields.name) : '';
  f.session = session;
  f.thread = flat((nameOfThread(db, session) || {}).name);
  f.app = seed.app || (session ? (talkWord(session) === 'thread' ? 'T3' : 'Claude') : '');
  f.pc = seed.pc || pcOfSession(db, session) || '';
  f.card = f.id || f.trackId;
  return f;
}

/* Whether the news still holds: an answered question, or a handoff taken up, needs nobody told. */
export function stillTrue(db, seed) {
  if (QUESTION_EVENTS.includes(seed.event)) return (loadRecord(db, seed.subject) || { fields: {} }).fields.status === 'open';
  if (seed.event === 'handoff') return ['waiting', 'parked'].includes((db.stmt('SELECT status FROM handoffs WHERE key = ?').get(seed.subject) || {}).status);
  if (seed.event === 'track') return (loadRecord(db, seed.subject) || { fields: {} }).fields.status === 'open' && !db.stmt('SELECT 1 FROM leases WHERE track = ?').get(seed.subject);
  return true;
}

/* The thread has a question of its own open, which told the user already. */
export const hasOpenQuestion = (db, session) => Boolean(db.stmt("SELECT 1 FROM records WHERE kind = 'question' AND status = 'open' AND json_extract(fields, '$.session') = ? LIMIT 1").get(session));

/* The popup's alert, in the shape a PC's own alert route takes. */
export function popupOf(f) {
  const names = { woken: f.woken, project: f.project, workstream: f.workstream, track: f.track, holds: f.holds, thread: f.thread, trackId: f.trackId, app: f.app, pc: f.pc };
  return {
    kind: f.kind, title: f.ask || f.track || f.lead, where: [f.id, f.lead].filter(Boolean).join(', '),
    whereNames: Object.fromEntries(Object.entries(names).filter(([, v]) => v)), blocking: f.blocking,
    ...(f.card ? { card: f.card, files: true } : {}), ...(f.pick ? { pick: f.pick } : {}), ...(f.key ? { key: f.key } : {}),
    ...(f.session ? { session: f.session } : {}),
  };
}
