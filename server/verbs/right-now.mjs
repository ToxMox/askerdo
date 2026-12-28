/* Home's Right now view in one read: the held track's road (a dot per task) and a card per
   task the reading session or its agents hold, each with its whole checklist, open runs, open gate
   and newest linked commit. Reads only. */
import { readTx } from '../db.mjs';
import { clockOf } from '../records.mjs';
import { labelGates, resolveRecord } from './labels.mjs';
import { itemsOf, keyOf, loadRecord, wordsOf } from './graph.mjs';
import { shownSectionsOf } from './work.mjs';
import { isReview } from './found.mjs';
import { workSummary } from '../placement-work.mjs';
import { trackReview } from './coverage.mjs';

const ENDED_QUESTION = ['answered', 'dropped'];
const CARDS_MAX = 12;
const labelsOf = (f) => (Array.isArray(f.labels) ? f.labels.map((l) => String(l).toLowerCase()) : []);

/* the first open question that gates the task, by a link or by a label */
function openGate(db, key) {
  const byLabel = labelGates(db, [key]).map((x) => x.from);
  const q = db.stmt(`SELECT q.label, q.title, json_extract(q.fields, '$.ask') AS ask FROM records q WHERE q.kind = 'question' AND coalesce(q.status, '') NOT IN (${ENDED_QUESTION.map(() => '?').join(', ')})
    AND (EXISTS (SELECT 1 FROM links l WHERE l."from" = q.key AND l.type = 'gates' AND l."to" = ?) OR q.key IN (SELECT value FROM json_each(?)))
    ORDER BY q.id LIMIT 1`).get(...ENDED_QUESTION, key, JSON.stringify(byLabel));
  return q ? { id: q.label, name: q.title, ...(q.ask && { ask: q.ask }) } : null;
}

function cardOf(db, key, word) {
  const rec = loadRecord(db, key);
  const f = rec.fields;
  const secs = shownSectionsOf(rec.body || '');
  const runs = db.stmt(`SELECT r.id, r.worker, r.agent_id, r.job, r.session, r.state_note, r.started, r.heard FROM runs r JOIN run_tasks rt ON rt.run = r.id
    WHERE rt.task = ? AND r.ended IS NULL ORDER BY r.started, r.id`).all(key)
    .map((r) => ({ run: r.id, worker: r.worker, agentId: r.agent_id || null, job: r.job || '', session: r.session || '', stateNote: r.state_note || '', started: r.started, heard: r.heard }));
  const c = db.stmt('SELECT sha, at, agent_job, repo FROM commits WHERE task = ? ORDER BY at DESC LIMIT 1').get(key);
  return {
    id: f.id, key, name: f.name, status: f.status || 'open', is: (word && word.is) || null,
    summary: workSummary({ intent: secs.Intent, description: secs.Description }, f.name),
    description: (secs.Description || '').trim(), steps: itemsOf(db, key), gate: openGate(db, key), runs,
    commit: c ? { sha: c.sha, at: c.at, job: c.agent_job || '', repo: c.repo } : null,
  };
}

/* rightNow(db, { session, track, tasks }): `track` the held one (its road), `tasks` ids the reader
   holds beside the ones its session's open runs serve */
export function rightNow(db, input = {}, actor, opts) {
  const o = input && typeof input === 'object' ? input : {};
  const session = typeof o.session === 'string' ? o.session : '';
  return readTx(db, () => {
    const now = clockOf(actor, opts).getTime();
    let road = [], locked = false;
    const tk = o.track ? keyOf(db, String(o.track), 'track', { read: true }) : null;
    if (tk) {
      const rows = db.stmt(`SELECT ti.task AS key, r.fields FROM track_items ti JOIN records r ON r.key = ti.task WHERE ti.track = ? ORDER BY ti.position`).all(tk)
        .map((r) => ({ key: r.key, f: JSON.parse(r.fields) }));
      const words = wordsOf(db, rows.map((r) => r.key), now);
      /* done work no finished review covers, by the review readout the track bar reads */
      const rv = trackReview(db, tk);
      const open = new Set(rv ? rv.uncovered.map((t) => t.id) : []);
      /* a finish held for a review, the track bar's padlock */
      locked = !!(rv && rv.locked && !rv.planned);
      road = rows.filter((r) => r.f.status !== 'dropped').map((r) => ({ id: r.f.id, key: r.key, name: r.f.name, is: (words.get(r.key) || {}).is || r.f.status || 'open',
        ...(isReview(r.f) ? { review: true } : {}), ...(labelsOf(r.f).includes('look') ? { look: true } : {}), ...(open.has(r.f.id) ? { unreviewed: true } : {}) }));
    }
    const keys = new Set(session ? db.stmt(`SELECT DISTINCT rt.task FROM run_tasks rt JOIN runs r ON r.id = rt.run WHERE r.ended IS NULL AND r.session = ? ORDER BY rt.task`)
      .all(session).map((x) => x.task) : []);
    for (const id of Array.isArray(o.tasks) ? o.tasks : []) {
      const e = resolveRecord(db, String(id), { kinds: ['task'] });
      if (e) keys.add(e.key);
    }
    const list = [...keys].slice(0, CARDS_MAX);
    const words = wordsOf(db, list, now);
    const num = (c) => Number(String(c.id).replace(/\D/g, '')) || 0;
    const cards = list.map((k) => cardOf(db, k, words.get(k))).filter((c) => c.status !== 'done' && c.status !== 'dropped').sort((x, y) => num(x) - num(y));
    return { at: new Date(now).toISOString(), track: o.track || null, road, ...(locked ? { locked } : {}), cards };
  });
}
