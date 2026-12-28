/* Review coverage: the commits each task finished
   with, the reviews that read them, the due signal, and the review station as the gate:
   work after a completed review is the next review's, and a track's finish waits. */
import { readTx, tx } from '../db.mjs';
import { actorOf, addNote, labelOf, stampDay } from '../records.mjs';
import { UsageError, labelNamed, resolveLabel, resolveRecord, theRecord } from './labels.mjs';
import { TrackRefusal, headOf, loadRecord, logLine, needText } from './graph.mjs';
import { isReview } from './found.mjs';
import { chainOver, parseRecordWith, resolveChain } from './profile-rules.mjs';
import { loadProfiles } from './profiles.mjs';
import { lookupFor } from './labels.mjs';
import { sharesProject } from './questions.mjs';
import { aimOf } from './task-block.mjs';

const ms = (s) => { const n = Date.parse(String(s ?? '')); return Number.isFinite(n) ? n : null; };
const VIA = ['message', 'agent', 'in-hand', 'guess', 'manual'];
const SHA = /^[0-9a-f]{7,64}$/;
export const REVIEW_SCOPES = Object.freeze(['track', 'project']);

/* a review task reads its own track (the default) or the whole project. */
export function reviewScopeOf(v, what = 'review scope') {
  const s = String(v ?? '').trim().toLowerCase();
  if (REVIEW_SCOPES.includes(s)) return s;
  throw new UsageError(what + ' is track or project');
}
const scopeOf = (f) => (f && f.reviewScope === 'project' ? 'project' : 'track');

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const count = (v, what) => {
  if (v === undefined || v === null) return 0;
  if (!Number.isInteger(v) || v < 0) throw new UsageError(what + ' is a whole number of lines, 0 or more');
  return v;
};

function taskOf(db, ref) {
  const e = theRecord(db, String(ref).trim(), { kinds: ['task'] });
  if (!e) throw new UsageError('no such task: ' + String(ref).trim());
  return loadRecord(db, e.key);
}

function filesOf(v) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new UsageError('files is a list of { path, added, removed, counted }');
  return v.map((f) => {
    if (!f || typeof f !== 'object' || !text(f.path)) throw new UsageError('each file names its path');
    return { path: f.path.trim(), added: count(f.added, 'a file\'s added'), removed: count(f.removed, 'a file\'s removed'), counted: f.counted !== false };
  });
}

const shortSha = (sha) => sha.slice(0, 7);
/* covers in id order, `T-2` before `T-10` */
const idNo = (id) => { const m = /(\d+)$/.exec(String(id)); return m ? Number(m[1]) : Infinity; };
const byId = (a, b) => idNo(a.id) - idNo(b.id) || String(a.id).localeCompare(String(b.id));
const commitWords = (repo, sha) => shortSha(sha) + ' in ' + repo;

/* The PC's write: one commit linked to one task (or to none). Idempotent on
   (repo, sha, task), since the PC retries; only a new row is logged. */
export function commitLink(db, input = {}, actor) {
  const repo = text(input.repo);
  if (!repo) throw new UsageError('commit link needs the repo');
  const sha = String(input.sha ?? '').trim().toLowerCase();
  if (!SHA.test(sha)) throw new UsageError('commit link needs the sha, hex');
  if (ms(input.at) === null) throw new UsageError('commit link needs at, the commit time (ISO)');
  const owned = text(input.task);
  const via = owned ? String(input.via ?? '') : 'none';
  if (owned && !VIA.includes(via)) throw new UsageError('via is one of ' + VIA.join(', '));
  const files = filesOf(input.files);
  const added = count(input.added, 'added');
  const removed = count(input.removed, 'removed');
  /* a link with no stats (the leased write's) names the owner only: it never zeroes a captured commit */
  const bare = input.files == null && input.added == null && input.removed == null;
  const c = actorOf(actor);
  return tx(db, () => {
    /* an old commit's subject means the task that held the label the day it was made */
    const then = owned && labelNamed(db, owned, { kinds: ['task'] }).doubled ? resolveLabel(db, owned, { at: stampDay(input.at) }).record : null;
    const t = owned ? taskOf(db, then ? then.key : owned) : null;
    const task = t ? t.key : '';
    /* an owned row supersedes the unowned one; an unowned link never shadows an owned commit */
    if (!t && db.stmt("SELECT 1 FROM commits WHERE repo = ? AND sha = ? AND task <> ''").get(repo, sha)) {
      return { repo, sha, task: '', created: false };
    }
    const had = db.stmt('SELECT at, files, added, removed FROM commits WHERE repo = ? AND sha = ? AND task = ?').get(repo, sha, task);
    const kept = bare && (had ?? (t && db.stmt(`SELECT at, files, added, removed FROM commits
      WHERE repo = ? AND sha = ? ORDER BY (task = '') DESC, added + removed DESC, task LIMIT 1`).get(repo, sha)));
    db.stmt(`INSERT INTO commits (repo, sha, task, at, via, session, agent_job, files, added, removed, linked)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (repo, sha, task) DO UPDATE SET at = excluded.at, via = excluded.via, session = excluded.session,
      agent_job = excluded.agent_job, files = excluded.files, added = excluded.added, removed = excluded.removed`)
      .run(repo, sha, task, kept ? kept.at : String(input.at).trim(), via, text(input.session), text(input.agent_job),
        kept ? kept.files : JSON.stringify(files), kept ? kept.added : added, kept ? kept.removed : removed, c.at);
    if (t) db.stmt("DELETE FROM commits WHERE repo = ? AND sha = ? AND task = ''").run(repo, sha);
    if (!had) {
      logLine(db, { at: c.at, verb: 'commit', kind: t ? 'task' : 'commit', rec: t ? headOf(t) : { id: '', name: '' },
        changes: { commit: [null, commitWords(repo, sha)] }, by: c.by, pc: c.pc, note: 'via ' + via });
    }
    return { repo, sha, task: t ? t.fields.id : '', created: !had };
  });
}

/* A commit relinked by hand: from one task (or from no task) to another, with the reason. */
export function commitMove(db, input = {}, actor) {
  const reason = needText(input.reason, 'moving a commit', 'reason');
  const want = String(input.sha ?? '').trim().toLowerCase();
  if (!SHA.test(want)) throw new UsageError('commit move needs the sha, hex, 7 characters or more');
  if (!text(input.to)) throw new UsageError('commit move needs --to, the task it belongs to');
  const c = actorOf(actor);
  return tx(db, () => {
    const repo = text(input.repo);
    const from = text(input.from) ? taskOf(db, input.from) : null;
    let rows = db.stmt('SELECT * FROM commits WHERE substr(sha, 1, ?) = ?' + (repo ? ' AND repo = ?' : '')).all(want.length, want, ...(repo ? [repo] : []));
    if (from) rows = rows.filter((r) => r.task === from.key);
    const shas = new Set(rows.map((r) => r.repo + ' ' + r.sha));
    if (!rows.length) throw new TrackRefusal('no linked commit ' + want + (repo ? ' in ' + repo : '') + (from ? ' on ' + from.fields.id : ''));
    if (shas.size > 1) throw new TrackRefusal(want + ' names more than one commit: give the full sha or --repo');
    if (rows.length > 1) throw new TrackRefusal(want + ' is linked to ' + rows.map((r) => labelOf(db, r.task)).join(' and ') + ': name the one with --from');
    const row = rows[0];
    const to = taskOf(db, input.to);
    if (to.key === row.task) return { repo: row.repo, sha: row.sha, from: to.fields.id, to: to.fields.id, moved: false };
    db.stmt('DELETE FROM commits WHERE repo = ? AND sha = ? AND task = ?').run(row.repo, row.sha, row.task);
    db.stmt(`INSERT INTO commits (repo, sha, task, at, via, session, agent_job, files, added, removed, linked)
      VALUES (?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?) ON CONFLICT (repo, sha, task) DO UPDATE SET via = 'manual'`)
      .run(row.repo, row.sha, to.key, row.at, row.session, row.agent_job, row.files, row.added, row.removed, c.at);
    logLine(db, { at: c.at, verb: 'commit', kind: 'task', rec: headOf(to), changes: { commit: [row.task || null, to.key] }, by: c.by, pc: c.pc,
      note: commitWords(row.repo, row.sha) + ' moved: ' + reason });
    /* the moved commit is new work on its task: it uncovers it for the next review */
    return { repo: row.repo, sha: row.sha, from: row.task ? labelOf(db, row.task) : '', to: to.fields.id, moved: true };
  });
}

/* lib/proc-match.mjs globRe: `*` within a segment, `**` across them, `?` one character */
const slashed = (p) => p.split(String.fromCharCode(92)).join('/');
function globRe(glob) {
  let out = '';
  const g = slashed(String(glob).trim()).replace(/^(\.\/)+/, '');
  for (let i = 0; i < g.length; i++) {
    const ch = g[i];
    if (ch === '*' && g[i + 1] === '*') {
      if (g[i + 2] === '/') { out += '(?:.*/)?'; i += 2; } else { out += '.*'; i += 1; }
    } else if (ch === '*') out += '[^/]*';
    else if (ch === '?') out += '[^/]';
    else out += /[.+^${}()|[\]\\]/.test(ch) ? '\\' + ch : ch;
  }
  return new RegExp('^' + out + '$', 'i');
}

const DEPTHS = ['off', 'light', 'full'];
const listIn = (v) => { if (Array.isArray(v)) return v; try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch { return []; } };

/* review.depth, review.tasks and review.ignore as a task, track or workstream resolves them. */
export function reviewSettings(db, key) {
  const lookup = lookupFor(db);
  let chain;
  try { chain = chainOver(lookup, parseRecordWith(lookup, key)); } catch (e) { if (!(e instanceof UsageError)) throw e; chain = [{ level: 'default', key: 'default', ref: 'default' }]; }
  const v = resolveChain(loadProfiles(db), chain).settings;
  const depth = DEPTHS.includes(v['review.depth'].value) ? v['review.depth'].value : 'light';
  const n = v['review.tasks'].value;
  const ignore = listIn(v['review.ignore'].value).filter((g) => typeof g === 'string' && g.trim()).map(globRe);
  return { depth, tasks: Number.isInteger(n) && n > 0 ? n : 5, ignore };
}

/* A commit's counted lines: the PC's counted files less review.ignore's globs. */
function linesOf(row, ignore) {
  if (!ignore || !ignore.length) return { added: row.added, removed: row.removed };
  const files = listIn(row.files);
  if (!files.length) return { added: row.added, removed: row.removed };
  const kept = files.filter((f) => f && f.counted !== false && !ignore.some((re) => re.test(slashed(String(f.path || '')))));
  return { added: kept.reduce((n, f) => n + (f.added || 0), 0), removed: kept.reduce((n, f) => n + (f.removed || 0), 0) };
}

/* A task's commits in the coverage rule: only one that changed counted lines makes it code. */
const countedCommits = (db, key, ignore) => db.stmt('SELECT sha, at, via, added, removed, files FROM commits WHERE task = ? AND added + removed > 0').all(key)
  .map((r) => ({ ...r, ...linesOf(r, ignore) })).filter((r) => r.added + r.removed > 0);
const newestOf = (rows) => rows.reduce((best, r) => (best && ms(best.at) >= ms(r.at) ? best : r), null);

/* A review that completed once and was reopened since (by a session, or by the board's
   old review reopen): its kept covers still count. */
const STOOD = `(r.status = 'done' OR (r.status <> 'dropped' AND EXISTS (SELECT 1 FROM activity a WHERE a.record = c.review
  AND json_extract(a.line, '$.changes.status[0]') IN ('done', 'completed'))))`;

/* THE COVERAGE RULE: a code task is covered when a completed (or reopened) review's cover
   reaches through_at at or after every one of its counted commits. `ignore` is review.ignore's;
   `skip` names a review whose own covers do not count. */
export function coveredState(db, taskKey, ignore = [], skip = null) {
  const rows = countedCommits(db, taskKey, ignore);
  const added = rows.reduce((n, r) => n + r.added, 0);
  const removed = rows.reduce((n, r) => n + r.removed, 0);
  const guess = rows.filter((r) => r.via === 'guess').length;
  const base = { code: rows.length > 0, covered: false, by: null, commits: rows.length, added, removed, guess };
  if (!rows.length) return base;
  const last = Math.max(...rows.map((r) => ms(r.at) ?? Infinity));
  /* a row from a record that is no longer a review (its label came off) counts for nothing */
  const covers = db.stmt(`SELECT c.review, c.through, c.through_at, r.fields FROM covers c JOIN records r ON r.key = c.review
    WHERE c.task = ? AND ${STOOD}`).all(taskKey).filter((c) => c.review !== skip && ms(c.through_at) !== null && ms(c.through_at) >= last && isReview(JSON.parse(c.fields)));
  if (!covers.length) return base;
  const best = covers.reduce((a, b) => (ms(a.through_at) >= ms(b.through_at) ? a : b));
  return { ...base, covered: true, by: labelOf(db, best.review), through: best.through };
}

/* Activity rows from before migration 015 name a task's done completed, so a reader of the log takes both. */
const doneWord = (s) => s === 'done' || s === 'completed';

/* Each time a task's work began, sorted: its runs' starts, and the flips to in_progress
   a board from before migration 015 logged. */
function startsOf(db, key) {
  const rows = db.stmt(`SELECT r.started AS at FROM run_tasks rt JOIN runs r ON r.id = rt.run WHERE rt.task = ?
    UNION ALL SELECT at FROM activity WHERE record = ? AND json_extract(line, '$.changes.status[1]') = 'in_progress'`).all(key, key);
  return rows.map((r) => ms(r.at)).filter((n) => n !== null).sort((x, y) => x - y);
}

/* When a task's work first began since it last reopened (else since it began), else null. */
function startedAt(db, key) {
  const rows = db.stmt(`SELECT at, json_extract(line, '$.changes.status[0]') AS was, json_extract(line, '$.changes.status[1]') AS now
    FROM activity WHERE record = ? AND json_extract(line, '$.changes.status') IS NOT NULL ORDER BY seq`).all(key);
  let from = null;
  for (const r of rows) if (doneWord(r.was) && !doneWord(r.now)) from = ms(r.at);
  return startsOf(db, key).find((n) => from === null || n >= from) ?? null;
}

/* What a review reads up to: its start (a fix finished after it started stays
   uncovered), else its completion, else now. */
const cutOf = (db, review, c) => startedAt(db, review.key) ?? ms(review.fields.closed) ?? (c ? c.date.getTime() : Date.now());

/* The cut of a review's first completion: its first start before it, else that completion; null if never completed. */
function firstCut(db, key) {
  const done = db.stmt(`SELECT at, json_extract(line, '$.changes.status[1]') AS now FROM activity
    WHERE record = ? AND json_extract(line, '$.changes.status') IS NOT NULL ORDER BY seq`).all(key).find((r) => doneWord(r.now));
  if (!done) return null;
  const at = ms(done.at);
  const go = startsOf(db, key)[0];
  return go !== undefined && at !== null && go <= at ? go : at;
}

/* When a task's work began: its first start ever, else its first commit, else its filing.
   A task sat before a review when it began before the review's first cut: later work is a later wave's. */
function begunAt(db, key) {
  const least = (rows) => rows.map((r) => ms(r.at)).filter((n) => n !== null).reduce((m, n) => (m === null || n < m ? n : m), null);
  const go = startsOf(db, key)[0];
  const rec = db.stmt('SELECT created FROM records WHERE key = ?').get(key);
  return go ?? least(db.stmt('SELECT at FROM commits WHERE task = ?').all(key)) ?? ms(rec && rec.created) ?? -Infinity;
}
const satBefore = (db, task, review) => { const cut = firstCut(db, review); return cut === null || begunAt(db, task) <= cut; };

/* What `key` waits on through depends edges, down the chain, any status (itself included). */
const upstreamOf = (db, key) => new Set(db.stmt(`WITH RECURSIVE c(k) AS (SELECT ? UNION SELECT d."on" FROM c JOIN depends d ON d.task = c.k)
  SELECT k FROM c`).all(key).map((r) => r.k));

/* whether review `r` comes after task `t` ({ key, position }) on `track`. A depends chain
   between them decides; a review waiting on other work of its track is not after t; one waiting
   on none there falls back to track position, which is only filing order. */
function afterOn(db, track) {
  const up = new Map();
  const of = (k) => { if (!up.has(k)) up.set(k, upstreamOf(db, k)); return up.get(k); };
  const on = new Set(db.stmt('SELECT task FROM track_items WHERE track = ?').all(track).map((x) => x.task));
  return (r, t) => {
    if (of(r.key).has(t.key)) return true;
    if (of(t.key).has(r.key)) return false;
    if ([...of(r.key)].some((k) => k !== r.key && on.has(k))) return false;
    return r.position > t.position;
  };
}

/* whether a review's list was given by hand (review covers with tasks), which is all it
   reads. Rows from before the flag read from the log: a covers line its completion did not write. */
function coversGiven(db, key) {
  const f = db.stmt('SELECT count(*) AS n, count(given) AS known, max(given) AS given FROM covers WHERE review = ?').get(key);
  if (!f.n) return false;
  if (f.known) return f.given === 1;
  const lines = db.stmt(`SELECT at, verb, json_extract(line, '$.changes.status[1]') AS now FROM activity WHERE record = ? ORDER BY seq DESC`).all(key);
  const i = lines.findIndex((l) => l.verb === 'covers');
  if (i < 0) return false;
  const prev = lines[i + 1];
  return !(prev && doneWord(prev.now) && Math.abs(ms(prev.at) - ms(lines[i].at)) <= 1000);
}

const completedOnce = (db, key) => !!db.stmt(`SELECT 1 FROM activity WHERE record = ? AND json_extract(line, '$.changes.status[0]') IN ('done', 'completed') LIMIT 1`).get(key);

/* a review ready to start that has not, never completed, with no list: it reads every uncovered
   code task its track holds when it completes (defaultList), so a due review widens it; one that waits
   on open work (a closing review) would hold the new work until then, so a station is laid before it */
export const widens = (db, key) => !completedOnce(db, key) && !startsOf(db, key).length
  && !db.stmt('SELECT 1 FROM covers WHERE review = ? LIMIT 1').get(key)
  && !db.stmt("SELECT 1 FROM depends d JOIN records r ON r.key = d.\"on\" WHERE d.task = ? AND r.status NOT IN ('done', 'dropped') LIMIT 1").get(key);

/* a review started and never completed, with no list: what it reads is fixed at its start (defaultList's cut) */
export const startedOpen = (db, key) => !completedOnce(db, key) && startsOf(db, key).length > 0
  && !db.stmt('SELECT 1 FROM covers WHERE review = ? LIMIT 1').get(key);

/* Whether an open review reads `task` when it completes: a list it holds is what its first
   completion keeps, and a given list is all it reads after a reopen too; one the board
   reopened reads nothing new. */
function willRead(db, review, task) {
  if (boardReopened(db, review)) return false;
  const rows = db.stmt('SELECT task FROM covers WHERE review = ?').all(review).map((r) => r.task);
  if (!rows.length || rows.includes(task)) return true;
  return completedOnce(db, review) && !coversGiven(db, review);
}

/* The newest commit of a task now, any of them: what a cover reads through. */
function throughOf(db, key) {
  const n = newestOf(db.stmt('SELECT sha, at FROM commits WHERE task = ?').all(key));
  return n ? { through: n.sha, through_at: n.at } : { through: null, through_at: null };
}

const wsOf = (db, key) => {
  const r = db.stmt('SELECT workstream FROM records WHERE key = ?').get(key);
  if (r && r.workstream) return r.workstream;
  const t = db.stmt('SELECT r.workstream AS ws FROM track_items ti JOIN records r ON r.key = ti.track WHERE ti.task = ?').get(key);
  return t ? t.ws : null;
};

/* A workstream's project: itself and every workstream sharing a project with it. */
function projectWs(db, wsKey) {
  const own = wsKey ? loadRecord(db, wsKey) : null;
  if (!own) return [];
  return db.stmt("SELECT key, fields FROM records WHERE kind = 'workstream'").all()
    .filter((w) => w.key === wsKey || sharesProject(own.fields, JSON.parse(w.fields))).map((w) => w.key);
}

/* The project's completed project-wide reviews, each with what it read up to. */
function projectReviews(db, wsKeys) {
  return db.stmt(`SELECT key FROM records WHERE kind = 'task' AND status = 'done' AND json_extract(fields, '$.reviewScope') = 'project'
    AND workstream IN (SELECT value FROM json_each(?))`).all(JSON.stringify(wsKeys))
    .map((r) => { const rec = loadRecord(db, r.key); return { key: r.key, cut: cutOf(db, rec) }; });
}

/* The default list. Track scope: every uncovered code task on the review's track
   completed before the review started. Project scope: every uncovered code
   task in the project completed since the last completed project-wide review. */
function defaultList(db, review, c) {
  const cut = cutOf(db, review, c);
  const { ignore } = reviewSettings(db, review.key);
  /* its own covers do not count: a completed review asked again keeps what it read */
  const open = (t) => { const s = coveredState(db, t.key, ignore, review.key); return s.code && !s.covered; };
  /* new since a read: completed after it, or counted work linked after it (a hotfix) */
  const since = (t, prev) => ms(t.closed) > prev || lastLinked(db, t.key, ignore) > prev;
  if (scopeOf(review.fields) === 'project') {
    const ws = projectWs(db, wsOf(db, review.key));
    const prev = projectReviews(db, ws).filter((r) => r.key !== review.key && r.cut < cut).reduce((m, r) => (m === null || r.cut > m ? r.cut : m), null);
    return db.stmt(`SELECT key, json_extract(fields, '$.closed') AS closed, fields FROM records WHERE kind = 'task' AND status = 'done' AND key <> ?
      AND workstream IN (SELECT value FROM json_each(?)) ORDER BY created, key`).all(review.key, JSON.stringify(ws))
      .filter((t) => ms(t.closed) !== null && ms(t.closed) <= cut && (prev === null || since(t, prev)) && !isReview(JSON.parse(t.fields)))
      .filter(open).map((t) => t.key);
  }
  const row = db.stmt('SELECT track FROM track_items WHERE task = ?').get(review.key);
  if (!row) return [];
  /* completing again after a reopen: only the work new since it last completed that sat before it */
  const prev = c && c.again ? readBefore(db, review.key) : null;
  return db.stmt(`SELECT r.key, json_extract(r.fields, '$.closed') AS closed, r.fields FROM track_items ti JOIN records r ON r.key = ti.task
    WHERE ti.track = ? AND r.status = 'done' AND r.key <> ? ORDER BY ti.position`).all(row.track, review.key)
    .filter((t) => ms(t.closed) !== null && ms(t.closed) <= cut && !isReview(JSON.parse(t.fields)))
    .filter((t) => prev === null || (since(t, prev) && satBefore(db, t.key, review.key)))
    .filter(open)
    .map((t) => t.key);
}

/* What a review reads: its covers list, else the default its completion would take now. */
export function reviewReads(db, key) {
  const rows = db.stmt('SELECT task FROM covers WHERE review = ?').all(key).map((r) => r.task);
  if (rows.length) return { listed: true, keys: rows };
  return { listed: false, keys: defaultList(db, loadRecord(db, key), null) };
}

/* When a task's counted work last reached the board: the later of each commit's time and its link. */
function lastLinked(db, key, ignore) {
  return db.stmt('SELECT at, linked, added, removed, files FROM commits WHERE task = ? AND added + removed > 0').all(key)
    .filter((r) => { const n = linesOf(r, ignore); return n.added + n.removed > 0; })
    .reduce((m, r) => Math.max(m, ms(r.at) ?? -Infinity, ms(r.linked) ?? -Infinity), -Infinity);
}

/* When a reopened review last completed before its latest reopen, else null. */
function readBefore(db, key) {
  const r = db.stmt(`SELECT at FROM activity WHERE record = ? AND json_extract(line, '$.changes.status[1]') IN ('done', 'completed')
    AND seq < (SELECT max(seq) FROM activity WHERE record = ? AND json_extract(line, '$.changes.status[0]') IN ('done', 'completed')) ORDER BY seq DESC LIMIT 1`).get(key, key);
  return r ? ms(r.at) : null;
}

function writeCovers(db, review, keys, c, given = false) {
  const before = db.stmt('SELECT task, through FROM covers WHERE review = ? ORDER BY task').all(review.key);
  db.stmt('DELETE FROM covers WHERE review = ?').run(review.key);
  const add = db.stmt('INSERT INTO covers (review, task, at, through, through_at, given) VALUES (?, ?, ?, ?, ?, ?)');
  const out = [];
  for (const k of keys) {
    const t = throughOf(db, k);
    add.run(review.key, k, c.at, t.through, t.through_at, given ? 1 : 0);
    out.push({ id: labelOf(db, k), through: t.through, throughAt: t.through_at });
  }
  const after = db.stmt('SELECT task, through FROM covers WHERE review = ? ORDER BY task').all(review.key);
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    logLine(db, { at: c.at, verb: 'covers', kind: 'task', rec: headOf(review), changes: { covers: [before.map((r) => r.task), after.map((r) => r.task)] }, by: c.by, pc: c.pc });
  }
  return out;
}

/* Sets (or narrows) a review's covers list; with no list, the default as of now; with none, empties it. */
export function reviewCovers(db, input = {}, actor) {
  const c = actorOf(actor);
  const none = input.none === true;
  const list = none ? [] : input.tasks === undefined || input.tasks === null ? null : [].concat(input.tasks);
  if (none && input.tasks !== undefined && input.tasks !== null && [].concat(input.tasks).length) throw new UsageError('review covers takes a list or none, not both');
  if (list && list.some((t) => !text(t))) throw new UsageError('review covers names T-n ids');
  return tx(db, () => {
    const review = taskOf(db, input.review ?? input.id ?? '');
    if (!isReview(review.fields)) throw new UsageError(review.fields.id + ' is not a review task: label it review');
    const keys = list ? [...new Set(list.map((t) => taskOf(db, t).key))] : defaultList(db, review, c);
    if (keys.includes(review.key)) throw new UsageError('a review never covers itself');
    return { review: review.fields.id, covers: writeCovers(db, review, keys, c, !!list), default: !list };
  });
}

/* A review task completing with no covers list takes the default; one a session reopened
   keeps the covers its reopen left and adds the work new since it last completed, or with
   a given list reads that list again and nothing else; one the board's old review reopen
   reopened keeps its covers as they stand, the work since being the next review's. Answers
   the covered ids, or null when it wrote none. */
export function reviewDone(db, key, actor) {
  const review = loadRecord(db, key);
  if (!review || !isReview(review.fields)) return null;
  const kept = db.stmt('SELECT task FROM covers WHERE review = ? ORDER BY task').all(key).map((r) => r.task);
  const again = completedOnce(db, key);
  if (kept.length && !again) return null;
  if (again && boardReopened(db, key)) return kept.length ? kept.map((k) => labelOf(db, k)) : null;
  const c = { ...actorOf(actor), again };
  const given = kept.length > 0 && coversGiven(db, key);
  const keys = given ? kept : [...new Set([...kept, ...defaultList(db, review, c)])];
  return keys.length ? writeCovers(db, review, keys, c, given).map((x) => x.id) : null;
}

/* The actor of the board's own review reopen, since taken out; its rows stay on old boards. */
export const REVIEW_BY = 'board:review';

/* Whether a review's latest move off completed was the board's old reopen. */
function boardReopened(db, key) {
  const r = db.stmt(`SELECT json_extract(line, '$.by') AS by FROM activity WHERE record = ?
    AND json_extract(line, '$.changes.status[0]') IN ('done', 'completed') ORDER BY seq DESC LIMIT 1`).get(key);
  return !!r && r.by === REVIEW_BY;
}

/* a review the board's old reopen left open with nothing new to read: no status
   change or covers list since. Listed for the session to close; the board closes none. */
function leftOpen(db, key) {
  const r = db.stmt(`SELECT json_extract(line, '$.by') AS by, json_extract(line, '$.changes.status[0]') AS was,
    json_extract(line, '$.changes.status[1]') AS now FROM activity WHERE record = ?
    AND (verb = 'covers' OR json_extract(line, '$.changes.status') IS NOT NULL) ORDER BY seq DESC LIMIT 1`).get(key);
  return !!r && r.by === REVIEW_BY && doneWord(r.was) && r.now === 'open';
}

/* THE SHARED CHECK, on every path a task completes (editRecord, upkeep's own
   completion, the band's look press, track finish, the picture): a review completing takes
   its default covers. Work after a completed review stays uncovered for the next. */
export function afterTask(db, key, ev = {}, actor) {
  const t = loadRecord(db, key);
  if (!t) return { covers: null };
  return { covers: ev.done ? reviewDone(db, key, actor) : null };
}

/* what holds a track's finish at full depth: a completed code task on it left
   uncovered after its last completed review (after its place or its start, or with counted
   work linked after its start), or any at all with no review. */
export function finishHeld(db, trackKey, s = reviewSettings(db, trackKey)) {
  if (s.depth !== 'full') return [];
  const rows = db.stmt('SELECT task, position FROM track_items WHERE track = ? ORDER BY position').all(trackKey).map((r) => ({ ...r, rec: loadRecord(db, r.task) })).filter((r) => r.rec);
  let last = null;
  for (const r of rows) {
    if (r.rec.fields.status !== 'done' || !isReview(r.rec.fields)) continue;
    /* one the board reopened read nothing new when it completed again: its first read stands */
    const cut = (boardReopened(db, r.task) ? firstCut(db, r.task) : null) ?? cutOf(db, r.rec);
    if (!last || r.position > last.position) last = { position: r.position, cut };
  }
  return rows.filter((r) => r.rec.fields.status === 'done' && !isReview(r.rec.fields))
    .filter((r) => !last || r.position > last.position || (ms(r.rec.fields.closed) ?? 0) > last.cut || lastLinked(db, r.task, s.ignore) > last.cut)
    .filter((r) => { const st = coveredState(db, r.task, s.ignore); return st.code && !st.covered; })
    .map((r) => ({ id: r.rec.fields.id, name: r.rec.fields.name }));
}

/* A track's finish through the gate: refused naming the work, or a waiver recorded on the
   track's journal; answers the activity note, or null when nothing held it. */
export function finishGate(db, rec, input, c) {
  const held = finishHeld(db, rec.key);
  if (!held.length) return null;
  const ids = held.map((t) => t.id);
  const waive = text(input && input.waive);
  if (!waive) {
    throw new TrackRefusal(rec.fields.id + ' has finished code no review read: ' + held.map((t) => t.id + ' ' + t.name).join('; ')
      + '. Put a review task on it that covers them, or finish with --waive "<reason>"', { uncovered: ids });
  }
  const body = 'Finished with unreviewed code (' + ids.join(', ') + '), waived: ' + waive;
  addNote(db, rec.key, { at: c.at, actor: c.by, body });
  return body;
}

/* A track's review readout: its finished code tasks with their coverage, its
   review tasks with what each covered, due once review.tasks of them wait uncovered, and
   at full whether its finish is held. Null at depth off, which computes and shows nothing. */
export function trackReview(db, trackKey, s = reviewSettings(db, trackKey)) {
  if (s.depth === 'off') return null;
  const finished = [];
  const reviews = [];
  const folded = new Set();
  const named = db.stmt('SELECT label, title FROM records WHERE key = ?');
  const once = db.stmt(`SELECT 1 FROM activity WHERE record = ? AND json_extract(line, '$.changes.status[0]') IN ('done', 'completed') LIMIT 1`);
  for (const { task, position } of db.stmt('SELECT task, position FROM track_items WHERE track = ? ORDER BY position').all(trackKey)) {
    const t = loadRecord(db, task);
    if (!t) continue;
    const f = t.fields;
    const head = { id: f.id, key: task, name: f.name, position, status: f.status, closed: f.status === 'done' ? f.closed || null : null };
    if (isReview(f)) {
      const all = db.stmt('SELECT task, through FROM covers WHERE review = ?').all(task).map((r) => {
        const n = named.get(r.task) || {};
        const st = coveredState(db, r.task, s.ignore);
        return { id: n.label || r.task, key: r.task, name: n.title || '', through: r.through, added: st.added, removed: st.removed, now: st.covered && st.by === f.id };
      }).sort(byId);
      /* a review that stood complete shows and folds only what it still covers; the rest are beads again */
      const stood = f.status === 'done' || (f.status !== 'dropped' && !!once.get(task));
      const covers = (stood ? all.filter((cv) => cv.now) : all).map(({ now, ...cv }) => cv);
      if (stood) for (const cv of covers) folded.add(cv.key);
      reviews.push({ ...head, review: true, reviewScope: scopeOf(f), covers });
      continue;
    }
    if (f.status !== 'done') continue;
    const st = coveredState(db, task, s.ignore);
    if (!st.code) continue;
    finished.push({ ...head, covered: st.covered, by: st.by, commits: st.commits, added: st.added, removed: st.removed, ...(st.guess ? { guess: st.guess } : {}) });
  }
  const open = finished.filter((t) => !t.covered);
  const due = open.length >= s.tasks;
  const since = open.reduce((m, t) => (ms(t.closed) !== null && (m === null || ms(t.closed) > ms(m)) ? t.closed : m), null);
  const held = finishHeld(db, trackKey, s);
  /* the open review after all the waiting work (held at full, else uncovered) that reads it when it completes */
  const waiting = new Set((held.length ? held : open).map((t) => t.id));
  const after = afterOn(db, trackKey);
  const late = finished.filter((t) => waiting.has(t.id));
  const running = reviews.filter((r) => r.status !== 'done' && r.status !== 'dropped');
  /* a running review whose given list holds late work is reading it; a step is planned only for the rest */
  const holds = db.stmt('SELECT 1 FROM covers WHERE review = ? AND task = ?');
  /* a started review with no list reads its default list as of its start, so a station is laid only for the work since */
  const reads = (r) => {
    if (coversGiven(db, r.key) && !boardReopened(db, r.key)) return (t) => !!holds.get(r.key, t.key);
    if (!startedOpen(db, r.key)) return null;
    const keys = new Set(defaultList(db, loadRecord(db, r.key), null));
    return (t) => keys.has(t.key);
  };
  const reading = running.map((r) => ({ r, has: reads(r) })).filter((x) => x.has)
    .map(({ r, has }) => ({ id: r.id, tasks: late.filter(has).map((t) => t.id) })).filter((r) => r.tasks.length);
  const rest = late.filter((t) => !reading.some((r) => r.tasks.includes(t.id)));
  /* a ready unstarted review with no list reads them all, unless the work waits on it */
  const wide = (r, t) => widens(db, r.key) && !upstreamOf(db, t.key).has(r.key);
  const next = rest.length ? running.find((r) => rest.every((t) => wide(r, t) || (after(r, t) && willRead(db, r.key, t.key)))) : null;
  const stale = reviews.filter((r) => r.status === 'open' && leftOpen(db, r.key)).map((r) => ({ id: r.id, name: r.name }));
  return {
    depth: s.depth, due, ...(due ? { why: 'size' } : {}), size: s.tasks, since,
    uncovered: open.map((t) => ({ id: t.id, name: t.name })), lines: open.reduce((n, t) => n + t.added + t.removed, 0),
    /* planned: the review for the rest, else the first reading one when they read it all */
    locked: held.length > 0, held: held.map((t) => t.id), planned: next ? next.id : !rest.length && reading.length ? reading[0].id : null,
    ...(reading.length ? { reading } : {}), ...(stale.length ? { leftOpen: stale } : {}),
    /* a completed review on this track folds what it covered; the rest stay beads */
    finished: finished.filter((t) => !folded.has(t.key)), reviews,
  };
}

/* The readout without its lists, as the kickoff, the handoff and the summary carry it. */
export const reviewHead = (r) => (r ? { depth: r.depth, due: r.due, ...(r.why ? { why: r.why } : {}), size: r.size, since: r.since, uncovered: r.uncovered, lines: r.lines, locked: r.locked, held: r.held, planned: r.planned, ...(r.reading ? { reading: r.reading } : {}), ...(r.leftOpen ? { leftOpen: r.leftOpen } : {}) } : null);

/* The raw facts for a track or a workstream: its code tasks with their coverage, its
   reviews with what each covered, the unowned commits in its repos since it began (each
   covered once a project-wide review read past it), and per track the due signal. */
export function coverage(db, input = {}) {
  const ref = String((typeof input === 'string' ? input : input.scope ?? input.track ?? input.workstream) ?? '').trim();
  return readTx(db, () => {
    const e = ref ? resolveRecord(db, ref, { kinds: ['track', 'workstream'] }) : null;
    if (!e) throw new UsageError('coverage names a TR-n or WS-n');
    const scope = loadRecord(db, e.key);
    const s = reviewSettings(db, scope.key);
    const keys = scope.kind === 'track'
      ? db.stmt('SELECT task FROM track_items WHERE track = ? ORDER BY position').all(scope.key).map((r) => r.task)
      : db.stmt("SELECT key FROM records WHERE kind = 'task' AND workstream = ? ORDER BY created, key").all(scope.key).map((r) => r.key);
    const trackOf = db.stmt('SELECT track FROM track_items WHERE task = ?');
    const ignoreOf = new Map();
    const ignoreAt = (track) => {
      if (!track) return s.ignore;
      if (!ignoreOf.has(track)) ignoreOf.set(track, reviewSettings(db, track).ignore);
      return ignoreOf.get(track);
    };
    const tasks = [];
    const reviews = [];
    for (const k of keys) {
      const t = loadRecord(db, k);
      const tr = trackOf.get(k);
      const head = { id: t.fields.id, key: k, name: t.fields.name, track: tr ? labelOf(db, tr.track) : null, status: t.fields.status, completed: t.fields.status === 'done' ? t.fields.closed || null : null };
      if (isReview(t.fields)) {
        const covers = db.stmt('SELECT task, through, through_at FROM covers WHERE review = ?').all(k)
          .map((r) => ({ id: labelOf(db, r.task), through: r.through, throughAt: r.through_at })).sort(byId);
        reviews.push({ ...head, reviewScope: scopeOf(t.fields), covers, ...(coversGiven(db, k) ? { given: true } : {}),
          ...(t.fields.status === 'open' && leftOpen(db, k) ? { leftOpen: true } : {}) });
        continue;
      }
      const st = coveredState(db, k, ignoreAt(tr && tr.track));
      if (!st.code) continue;
      const aim = aimOf(db, k);
      tasks.push({ ...head, commits: st.commits, added: st.added, removed: st.removed, covered: st.covered, by: st.by, guess: st.guess, intent: aim.intent, decisions: aim.decisions });
    }
    const ws = scope.kind === 'workstream' ? scope : scope.fields.workstream ? loadRecord(db, scope.fields.workstream) : null;
    const repos = new Set((ws && Array.isArray(ws.fields.projectRepos) ? ws.fields.projectRepos : []).map(String));
    for (const k of keys) for (const r of db.stmt('SELECT DISTINCT repo FROM commits WHERE task = ?').all(k)) repos.add(r.repo);
    const since = ms(scope.fields.created);
    const read = ws ? projectReviews(db, projectWs(db, ws.key)).reduce((m, r) => Math.max(m, r.cut), -Infinity) : -Infinity;
    const unowned = [];
    for (const repo of [...repos].sort()) {
      for (const r of db.stmt("SELECT repo, sha, at, session, added, removed, files FROM commits WHERE repo = ? AND task = '' ORDER BY at").all(repo)) {
        const n = linesOf(r, s.ignore);
        if (n.added + n.removed > 0 && (since === null || (ms(r.at) ?? 0) >= since)) {
          unowned.push({ repo: r.repo, sha: r.sha, at: r.at, session: r.session, ...n, covered: (ms(r.at) ?? Infinity) <= read });
        }
      }
    }
    const trackKeys = scope.kind === 'track' ? [scope.key]
      : db.stmt("SELECT key FROM records WHERE kind = 'track' AND workstream = ? AND status IN ('open', 'parked') ORDER BY id").all(scope.key).map((r) => r.key);
    const tracks = trackKeys.map((k) => ({ id: labelOf(db, k), ...(reviewHead(trackReview(db, k)) || { depth: 'off', due: false }) }));
    const dueOn = tracks.filter((t) => t.due);
    return {
      scope: { id: scope.fields.id, key: scope.key, kind: scope.kind }, depth: s.depth,
      due: dueOn.length > 0, ...(dueOn.length ? { why: 'size' } : {}), tracks, tasks, reviews, unowned,
    };
  });
}
