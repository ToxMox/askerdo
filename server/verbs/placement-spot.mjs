/* Where found work lands, in the words a placement question and its answer say it in: the track, the open
   tasks right before and after the spot, and the project each track belongs to. */
import { shortLine } from '../ask-shape.mjs';
import { TrackRefusal, bumpVersion, loadRecord, pathBetween, trackGraph } from './graph.mjs';
import { UsageError, resolveRecord } from './labels.mjs';
import { sharesProject } from './questions.mjs';
import { openOn } from './tracks.mjs';

const TASK_CHARS = 48, TRACK_CHARS = 56;
const list = (v) => [].concat(v ?? []).map(String).filter(Boolean);

export const taskWords = (db, id) => {
  const e = resolveRecord(db, String(id), { kinds: ['task'] });
  return e ? e.label + ' (' + shortLine(e.front.name, TASK_CHARS) + ')' : String(id);
};
export const placeName = (db, id, kind = 'track') => {
  const e = resolveRecord(db, String(id), { kinds: [kind] });
  return e ? e.label + ' (' + shortLine(e.front.name, TRACK_CHARS) + ')' : String(id);
};

const wsOf = (db, key) => (key && loadRecord(db, key) || { fields: {} }).fields;
/* The project's name as its own folder is written on a PC (Tidewatch), which its questions carry; else the
   shared name's last part. */
export function projectName(db, wsKey) {
  const f = wsOf(db, wsKey);
  const shared = String(list(f.projectRepos)[0] || list(f.projects)[0] || '').replace(/\\/g, '/');
  const short = shared.split('/').filter(Boolean).pop() || '';
  if (!short) return '';
  const row = db.stmt(`SELECT json_extract(fields, '$.project') AS name, count(*) AS n FROM records WHERE kind = 'question' AND json_extract(fields, '$.projectRepo') = ?
    AND lower(json_extract(fields, '$.project')) = ? AND json_extract(fields, '$.project') <> ? GROUP BY 1 ORDER BY n DESC LIMIT 1`).get(shared, short.toLowerCase(), short);
  return row ? row.name : short;
}
/* { name, home, away }: the project of the work's place, the held track's own, and whether they differ */
export function projectsOf(db, wsKey, heldWs) {
  const home = projectName(db, heldWs);
  if (!wsKey || wsKey === heldWs || sharesProject(wsOf(db, heldWs), wsOf(db, wsKey))) return { name: home, home, away: false };
  const name = projectName(db, wsKey);
  return { name, home, away: Boolean(name) && name !== home };
}

/* The track's open tasks in the order the board draws them, by key. */
const orderOf = (db, trackKey) => trackGraph(db, trackKey).tasks.map((t) => ({ key: t.key, id: t.id, running: ['running', 'unconfirmed'].includes(t.word.is) }));
const edge = (db, task, on) => Boolean(db.stmt('SELECT 1 FROM depends WHERE task = ? AND "on" = ?').get(task, on));
const trackOf = (db, key) => (db.stmt('SELECT track FROM track_items WHERE task = ?').get(key) || {}).track || null;

/* The spot's two neighbors: before, the first open task waiting on the work; after, what the work waits on,
   else the last of what that task already waits for. */
function around(db, trackKey, key) {
  const order = orderOf(db, trackKey);
  const others = order.filter((o) => o.key !== key);
  const target = others.find((o) => edge(db, o.key, key)) || null;
  const own = others.filter((o) => edge(db, key, o.key));
  const ahead = own.length ? own : target ? others.filter((o) => o !== target && pathBetween(db, target.key, o.key) && !pathBetween(db, o.key, key)) : [];
  return { order, target, ahead };
}

/* Puts placed work at its spot in the track's order: behind what comes ahead of it, else right ahead of the
   task that waits on it. Work with neither keeps the end. */
export function seat(db, key) {
  const trackKey = trackOf(db, key);
  if (!trackKey) return;
  const { target, ahead } = around(db, trackKey, key);
  const all = db.stmt('SELECT task FROM track_items WHERE track = ? ORDER BY position').all(trackKey).map((r) => r.task).filter((k) => k !== key);
  const at = ahead.length ? Math.max(...ahead.map((o) => all.indexOf(o.key))) + 1 : target ? all.indexOf(target.key) : -1;
  if (at < 0) return;
  all.splice(at, 0, key);
  const set = db.stmt('UPDATE track_items SET position = ? WHERE track = ? AND task = ?');
  all.forEach((k, i) => set.run(i + 1, trackKey, k));
  bumpVersion(db, trackKey);
}

/* "after T-3 (name), before T-7 (name)" for a task on a track; '' for one on none. `first`: it was put ahead of
   the track's ready work, so what the closing review waits for says nothing of its spot. */
export function spotWords(db, key, first = false) {
  const trackKey = trackOf(db, key);
  if (!trackKey) return '';
  if (first) {
    const next = orderOf(db, trackKey).find((o) => o.key !== key && !o.running);
    return 'first' + (next ? ', before ' + taskWords(db, next.id) : '');
  }
  const { order, target, ahead } = around(db, trackKey, key);
  const at = order.findIndex((o) => o.key === key);
  const free = (o) => !pathBetween(db, o.key, key);
  /* with nothing it waits on, the task drawn right ahead of its spot */
  const near = target && !ahead.length ? openOn(db, trackKey) : order;
  const here = near.findIndex((o) => o.key === key);
  const after = ahead.at(-1) || near.slice(0, here).filter(free).at(-1);
  const before = target || order.slice(at + 1)[0];
  /* what it waits on elsewhere is no neighbor, and still holds it */
  const far = db.stmt(`SELECT r.label FROM depends d JOIN records r ON r.key = d."on" LEFT JOIN track_items ti ON ti.task = d."on"
    WHERE d.task = ? AND coalesce(r.status, '') NOT IN ('done', 'dropped') AND coalesce(ti.track, '') <> ?`).all(key, trackKey).map((r) => taskWords(db, r.label));
  const spot = after && before ? 'after ' + taskWords(db, after.id) + ', before ' + taskWords(db, before.id)
    : after ? 'last, after ' + taskWords(db, after.id) : before ? 'first, before ' + taskWords(db, before.id) : 'the only open task there';
  return spot + (far.length ? ', once ' + far.join(' and ') + (far.length > 1 ? ' are' : ' is') + ' done' : '');
}

/* The one line on where answered work went: its track by name, the project when it is another than the held
   track's, and its neighbors. '' for an inbox. */
export function placedWhere(db, key, heldRef, first) {
  const trackKey = trackOf(db, key);
  if (!trackKey) return '';
  const held = heldRef ? resolveRecord(db, String(heldRef), { kinds: ['track'] }) : null;
  const rec = loadRecord(db, trackKey);
  const p = projectsOf(db, rec.fields.workstream, held ? held.front.workstream : rec.fields.workstream);
  return placeName(db, rec.fields.id) + (p.away ? ' in ' + p.name : '') + (rec.fields.status === 'parked' ? ' (parked)' : '') + ', ' + spotWords(db, key, first);
}

/* What `file()` would do, read and then undone: the spot in words, or '' when it lands on no track or is refused. */
export function rehearse(db, file) {
  db.exec('SAVEPOINT placement_spot');
  try {
    const r = file();
    const e = r && r.id ? resolveRecord(db, r.id, { kinds: ['task'] }) : null;
    return e ? spotWords(db, e.key, r.first) : '';
  } catch (e) {
    if (e instanceof UsageError || e instanceof TrackRefusal) return '';
    throw e;
  } finally {
    db.exec('ROLLBACK TO placement_spot');
    db.exec('RELEASE placement_spot');
  }
}
