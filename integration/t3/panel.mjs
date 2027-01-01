import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { inHandHistory, maskSecrets, rightNowModel } from '../../lib/mod-core.mjs';
import { fixedAnswers, goWords, hasFixedAnswers, pointsOf } from '../../server/ask-shape.mjs';
import { isKey } from '../../lib/record-ids.mjs';
import { placementChoice } from './ui/transcript.ts';

const count = value => Number.isSafeInteger(value) && value >= 0;
const taskId = id => /^T-[1-9]\d*$/.test(id);
const stamp = iso => typeof iso === 'string' && count(Date.parse(iso)) ? Date.parse(iso) : null;
const steps = value => count(value?.done) && count(value?.total) && value.total > 0 && value.done <= value.total
  ? { steps: { done: value.done, total: value.total } } : {};
const fallback = () => { throw new Error('Use the text queue for unsupported questions'); };

// For text that leaves the user's own screen: to a model, a log or T3's own title.
// Reject a sensitive choice instead of obscuring text needed to make a decision.
export function display(value, choice = false) {
  if (typeof value !== 'string' || value.length > 4096 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) ||
      maskSecrets(value) !== value || /:\/\/|\bBearer\s+|\b[A-Z]:[\\/]|\\\\|(?:^|[\s('"=])~?\/\S/i.test(value) ||
      /\b(?:sk-[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{20,}|t3-(?:[0-9a-f]{64}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}))\b/i.test(value)) {
    if (choice) fallback();
    return '[private]';
  }
  if (choice && !value.trim()) fallback();
  return value;
}

// Words past the limit end at a whole one, with a mark that there is more.
export function cutWords(text, max) {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 1), at = /\s/.test(text[max - 1]) ? -1 : head.search(/\s\S*$/);
  // One long word, a path or a link, is cut where the room ends.
  return (at > max / 2 ? head.slice(0, at) : head).toWellFormed().replace(/[\s,;:]+$/, '') + '…';
}
// The user's own screen shows the board's words whole: paths, links and line
// breaks stay. Only secrets, control characters and text direction marks go.
// Text for a model or a log still goes through display.
export function shown(value, max = 65536) {
  if (typeof value !== 'string') return '';
  return cutWords(maskSecrets(value.replace(/\r\n?/g, '\n'))
    .replace(/\b(?:sk-[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{20,}|t3-(?:[0-9a-f]{64}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}))\b/gi, '[hidden]')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, '').trim(), max).toWellFormed();
}
// The same on one line, for a name or a short fact.
export const shownLine = (value, max = 256) => shown(shown(value).replace(/\s+/g, ' '), max);

// The most questions one read shows. Those that hold up work come first.
export const shortList = (rows, limit = 100) => rows.length <= limit ? rows :
  [...rows.filter(row => row?.blocking === true), ...rows.filter(row => row?.blocking !== true)].slice(0, limit);

const readable = value => typeof value === 'string' && !!value.trim() &&
  !/[\u202a-\u202e\u2066-\u2069]/.test(value) && display(value) === value;
const title = row => readable(row.name) && row.name.length <= 160 &&
  !/[\x00-\x1f\x7f\u2028\u2029]/.test(row.name) && !(isKey(row.key) && row.name.includes(row.key));

export const LOOK_BECAUSE = 'Compare what you see with the expected result.';

// Callers verify the question ID and blocking flag against the full queue.
// The name is all it says. No decision text or answer credential belongs here.
export function textQuestion(row) {
  return { id: row.id, name: shownLine(row.name, 160) || row.id, blocking: row.blocking };
}

// Only a plain choice can skip the review steps. Never discard a gate,
// prior ruling or other decision detail to make a question fit the renderer.
export function describeChoice(row) {
  if (row.kind !== 'choice' || row.goOption || row.reversal ||
      ['gates', 'revisits', 'reverses'].some(key =>
        Object.hasOwn(row, key) && (!Array.isArray(row[key]) || row[key].length > 0)) ||
      !title(row) || !readable(row.ask) || !readable(row.shape?.because) ||
      Object.keys(row.shape).some(key => key !== 'because') ||
      !Array.isArray(row.options) || row.options.length < 2 || row.options.length > 6) return null;
  const options = choiceOptions(row);
  if (!options) return null;
  return { id: row.id, name: row.name, blocking: row.blocking,
    ...(typeof row.wokeBy === 'string' && /^(?:T-|TR-|WS-|Q)[1-9]\d{0,14} [a-z]{1,24}$/.test(row.wokeBy) &&
      { wokeBy: row.wokeBy }),
    ask: row.ask, because: row.shape.because, pick: row.pick ?? null, options };
}

export const rulingLine = s => readable(s) && s.length <= 1024 && !/[\x00-\x09\x0b-\x1f\x7f\u2028\u2029]/.test(s) &&
  !/\b(?:token|secret|password|authorization|api[-_]?key)[:=]\s*\S/i.test(s);

// A reversal must carry the whole explanation and the recorded answer and
// declined options for every earlier ruling. Never shorten a private quote.
export function reversalOf(row) {
  const { reversal: why, revisits, reverses: rulings, ...plain } = row;
  if (!row.blocking || row.placement || row.labels?.includes('placement') || !rulingLine(why) ||
      !Array.isArray(revisits) || !revisits.length || revisits.length > 8 || !Array.isArray(rulings) ||
      new Set(revisits).size !== revisits.length || revisits.length !== rulings.length ||
      !rulings.every((r,i) => r && r.id === revisits[i] && /^Q[1-9]\d*$/.test(r.id) && r.id !== row.id &&
        Object.keys(r).length === 4 && title(r) && rulingLine(r.quote) &&
        Array.isArray(r.declined) && r.declined.length <= 6 && r.declined.every(rulingLine))) return;
  const prior = { why, rulings };
  if (JSON.stringify(prior).length <= 4096) return { plain, prior };
}

function gatedChoice(row, placementGo) {
  const { goOption, gates, ...plain } = row;
  if (!goOption) return describeChoice(plain);
  if (!placementGo || typeof goOption !== 'string' || !/^[a-z]$/.test(goOption) ||
      row.placement || row.labels?.includes('placement') || row.reversal ||
      !Array.isArray(gates) || !gates.length || gates.length > 32 || new Set(gates).size !== gates.length ||
      !gates.every(id => typeof id === 'string' && taskId(id)) ||
      !isDeepStrictEqual(row.shape?.board, [goWords(goOption, gates)])) return null;
  const { board, ...shape } = row.shape;
  const choice = describeChoice({ ...plain, shape });
  const option = choice?.options.find(o => o.type === goOption);
  return option && readable(placementChoice(option.option, gates)) ? choice : null;
}

// Validate history separately from the right to correct it. A recorded
// answer never becomes an open approval again.
export function historyOptions(row) {
  const reversed = row.reversal && reversalOf(row);
  if (reversed) {
    const { plain } = reversed;
    return plain.kind === 'choice' ? describeChoice({ ...plain, gates: [] })?.options ?? null : historyOptions(plain);
  }
  if (row.kind === 'choice' && !row.placement && Array.isArray(row.gates) && row.gates.length) {
    const choice = gatedChoice(row, true);
    return choice?.options.map(o => o.type === row.goOption ?
      { ...o, option: placementChoice(o.option, row.gates) } : o) ?? null;
  }
  if (!['look', 'go', 'todo', 'general'].includes(row.kind) || row.reversal ||
      (row.placement && !(row.trackPlacement && row.kind === 'general')) ||
      (row.gates !== undefined && (!Array.isArray(row.gates) || row.gates.length > 32 || !row.gates.every(taskId))) ||
      [row.revisits, row.reverses].some(ids => ids != null && (!Array.isArray(ids) || ids.length)) ||
      !title(row) || !readable(row.ask) || !Array.isArray(row.options) || row.options.length > 6) return null;
  // The board's own two answers. Anything else stored on a look or a to do is not one this panel answers.
  if (fixedAnswers(row.kind) && !hasFixedAnswers(row.kind, row.options)) return null;
  if (row.kind === 'go' && (row.options.length < 2 || row.options.length > 4)) return null;
  return choiceOptions(row);
}

function choiceOptions(row) {
  const types = new Set();
  const options = [];
  for (const source of row.options) {
    if (!source || Object.keys(source).some(key => !['type', 'option', 'getsYou', 'costsYou'].includes(key))) return null;
    const { type, option, getsYou, costsYou } = source;
    if (typeof type !== 'string' || !/^[a-z]$/.test(type) || types.has(type) ||
        !readable(option) || (!readable(getsYou) && !(row.kind === 'general' && getsYou === '')) ||
        (costsYou !== '' && costsYou !== undefined && !readable(costsYou))) return null;
    types.add(type);
    options.push({ type, option, then: getsYou, ...(costsYou ? { catch: costsYou } : {}) });
  }
  if (row.pick != null && !types.has(row.pick)) return null;
  return options;
}

// A sentence that looks like a wait is not a link. Require distinct live
// identities in the loaded part of this track, plus the graph's own wait.
// The map and its controls stop at 500 rows. The owner can page through
// the full read-only list, so check links against the same rows it sees.
const mapLimit = 500;
const inHand = task => ['running', 'unconfirmed'].includes(task.word?.is);
// Keep board order, but a task in hand past the limit takes the last place
// of one nobody has started, so the panel never hides current work.
function loadedRows(tasks, limit) {
  if (tasks.length <= limit) return tasks;
  let spare = Math.max(0, limit - tasks.filter(inHand).length);
  return tasks.filter(task => inHand(task) || spare-- > 0).slice(0, limit);
}
function linkScope(view, heldGates = false, limit = mapLimit) {
  const tasks = Array.isArray(view.tasks) ? view.tasks : [];
  const ids = new Set(), keys = new Set(), ambiguous = new Set();
  for (const { id, key } of tasks) {
    if (ids.has(id)) ambiguous.add(id);
    if (keys.has(key)) ambiguous.add(key);
    ids.add(id);
    keys.add(key);
  }
  const scoped = new Map(loadedRows(tasks, limit).filter(t => typeof t.id === 'string' && taskId(t.id) &&
    isKey(t.key) && t.key !== view.key && !ambiguous.has(t.id) && !ambiguous.has(t.key) &&
    (t.status === undefined || t.status === 'open')).map(t => [t.id, t]));
  const ready = new Set(view.readySet?.map(t => t.id));
  function waits(id, on) {
    const t = scoped.get(id), reason = 'after ' + on;
    const visible = t?.word?.on ?? t?.waitsOn;
    const once = lines => Array.isArray(lines) && lines.includes(reason) && lines.indexOf(reason) === lines.lastIndexOf(reason);
    const held = heldGates && ['running', 'unconfirmed'].includes(t?.word?.is);
    return t?.ready === false && !ready.has(id) && (!t.word || t.word.is === 'waiting' || held) &&
      once(t.waitsOn) && once(visible) && visible.indexOf(reason) < 8;
  }
  return { scoped, waits, keys };
}

function linkDependencies(view, rows) {
  if (!Array.isArray(view.edges) || !view.edges.length) return;
  const { scoped, waits } = linkScope(view, false, rows.length);
  const edges = new Map();
  for (const edge of view.edges) {
    if (!edge || !scoped.has(edge.task) || !scoped.has(edge.on) || edge.task === edge.on) continue;
    const targets = edges.get(edge.task) ?? new Map();
    const reason = 'after ' + edge.on;
    targets.set(reason, !targets.has(reason) && edge.done === false ? edge.on : null);
    edges.set(edge.task, targets);
  }
  for (const row of rows) {
    const targets = edges.get(row.id);
    if (row.state !== 'waiting' || !targets) continue;
    const links = row.waits.map(reason => targets.get(reason)).filter(on => on && waits(row.id, on));
    if (links.length) row.dependencies = links;
  }
}

const fields = (value, allowed) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => allowed.includes(key));
const listOf = (value, max, valid) => Array.isArray(value) && value.length > 0 && value.length <= max &&
  Object.keys(value).length === value.length && value.every(valid);

// Only copy complete, screened display fields. A board directive or prior
// ruling changes what an answer means. Leave it for the full text queue.
function preview(row, hidden) {
  const { kind, shape, ask } = row;
  function line(value) {
    if (!readable(value) || value.length > 512 || /[\x00-\x1f\x7f\u2028\u2029]|[a-f0-9]{64}/i.test(value) ||
        /\b(?:token|secret|password|authorization|api[-_]?key)[:=]\s*\S/i.test(value)) return false;
    for (const [, key] of value.matchAll(/(?=([0-9a-hjkmnp-tv-z]{8}))/gi)) {
      if (hidden.has(key.toLowerCase())) return false;
    }
    return true;
  }
  const optional = value => value === undefined || line(value);
  const lines = (value, max) => value === undefined || listOf(value, max, line);
  if (kind === 'choice' || !line(ask) || !ask.endsWith('?') || row.goOption || row.reversal ||
      ['revisits', 'reverses'].some(key => row[key] !== undefined && (!Array.isArray(row[key]) || row[key].length)) ||
      !shape || !optional(shape.waits) || !optional(shape.undo)) return;
  const common = ['waits', 'undo'];
  const detail = { ask, ...(shape.waits && { waits: shape.waits }), ...(shape.undo && { undo: shape.undo }) };
  if (kind === 'look') {
    if (!fields(shape, [...common, 'where', 'try', 'checked', 'offscreen']) || !line(shape.where) ||
        !listOf(shape.try, 10, step => fields(step, ['do', 'expect']) && line(step.do) && line(step.expect))) return;
    detail.where = shape.where;
    detail.steps = shape.try.map(step => ({ text: step.do, note: step.expect }));
  } else if (kind === 'go') {
    if (!fields(shape, [...common, 'runs', 'checked', 'unchecked']) ||
        !listOf(shape.runs, 12, step => fields(step, ['step', 'note', 'oneWay']) && line(step.step) &&
          optional(step.note) && (step.oneWay === undefined || step.oneWay === true))) return;
    detail.steps = shape.runs.map(step => ({ text: step.step, ...(step.note && { note: step.note }),
      ...(step.oneWay && { oneWay: true }) }));
  } else if (kind === 'todo') {
    if (!fields(shape, [...common, 'where', 'why', 'steps']) || !optional(shape.where) || !optional(shape.why) || !listOf(shape.steps, 10, line)) return;
    if (shape.where) detail.where = shape.where;
    if (shape.why) detail.why = shape.why;
    detail.steps = shape.steps.map(text => ({ text }));
  } else {
    if (!fields(shape, [...common, 'why', 'steps']) || !line(shape.why) || !lines(shape.steps, 10)) return;
    detail.why = shape.why;
    if (pointsOf(shape.why).length) detail.points = pointsOf(shape.why);
    detail.steps = (shape.steps ?? []).map(text => ({ text }));
  }
  const unverified = kind === 'look' ? shape.offscreen : shape.unchecked;
  if (!lines(shape.checked, 6) || !lines(unverified, 4)) return;
  if (shape.checked) detail.checked = [...shape.checked];
  if (unverified) detail.unverified = [...unverified];
  if (JSON.stringify(detail).length <= 4096) return detail;
}

// Compare revisions without exposing record keys, provider identity or
// the version consumed by the board's answer API. Display labels can change.
function revisionTag(view, row) {
  if (!isKey(view.key) || !isKey(row.key) || row.key === view.key ||
      !Number.isSafeInteger(row.version) || row.version < 1) return;
  return createHash('sha256').update(JSON.stringify([
    'AskerDo T3 decision revision v1', view.key, row.key, row.version,
  ])).digest('hex');
}

// readRows already checked each open question against the current lease.
// Never attach a ticket, an option or a private record key to this projection.
export function describeDecisions(view, rows, queue = rows, heldGates = false, limit = mapLimit) {
  if (!rows.length) return [];
  const { waits, keys } = linkScope(view, heldGates, limit);
  const hidden = new Set([view.key, ...queue.map(q => q.key), ...keys]);
  const decisions = [];
  for (const row of rows) {
    const { id, kind, gates = [] } = row;
    if (row.track !== view.id || row.status !== 'open' || keys.has(row.key) ||
        !title(row) || !['choice', 'go', 'look', 'todo', 'general'].includes(kind) ||
        !Array.isArray(gates) || gates.length > 32 || Object.keys(gates).length !== gates.length ||
        new Set(gates).size !== gates.length ||
        !gates.every(task => typeof task === 'string' && waits(task, id))) continue;
    const detail = preview(row, hidden);
    const tag = detail && revisionTag(view, row);
    if (detail || gates.length) decisions.push({ id, kind, gates: [...gates], ...(detail && { detail }),
      ...(tag && { revisionTag: tag }) });
  }
  return decisions;
}

// Only show names from the selected track. A chain may cross a track boundary.
// Never copy the board's dictionary of off-track names or raw run metadata.
function chainOf(view, own) {
  const path = view.critical?.path;
  if (!Array.isArray(path) || path.length !== view.critical.length || !path.every(taskId)) return undefined;
  return { total: path.length, tasks: path.slice(0, 3).map(id =>
    ({ id, name: own.has(id) ? shownLine(own.get(id).name, 96) : '' })) };
}

function describeFocus(view, row, task) {
  const own = new Map(view.tasks.map(t => [t.id, t]));
  const first = new Set();
  const then = new Set();
  const edges = (view.edges ?? []).filter(edge => edge.done === false && own.has(edge.task));
  for (const edge of edges) if (edge.on === task.id) first.add(edge.task);
  for (const edge of edges) if (first.has(edge.on) && !first.has(edge.task) && edge.task !== task.id) then.add(edge.task);
  const named = ids => ({ total: ids.size, tasks: [...ids].slice(0, 3).map(id =>
    ({ id, name: shownLine(own.get(id).name, 96) })) });
  const focus = { id: task.id, since: stamp(row.since), ...steps(task.progress),
    waits: (task.waitsOn ?? []).slice(0, 8).map(line => shownLine(line, 160)),
    ...(Array.isArray(view.edges) ? { frees: named(first), next: named(then) } : {}) };
  if (count(task.rank) && task.rank > 0 && task.rank <= view.total) focus.rank = task.rank;
  return focus;
}

// A finished task number can be reused before the original task is reviewed.
// Neither its replacement nor a duplicate number is a safe review target.
export function listedReviews(open, uncovered) {
  const uses = new Map();
  for (const { id } of [...open, ...uncovered]) uses.set(id, (uses.get(id) ?? 0) + 1);
  return uncovered.filter(task => uses.get(task.id) === 1);
}

// The review lock is independent of the task rows. A planned review lifts
// the notice only while work is open. Finish itself still checks the lock.
export function boardReviewHeld(view) {
  return view?.review?.locked === true && count(view.done) && count(view.total) && view.done <= view.total &&
    !(view.review.planned && view.done < view.total);
}

export function describeTrack(view, session, limit = mapLimit) {
  if (!/^TR-[1-9]\d*$/.test(view.id) || !count(view.done) || !count(view.total) || view.done > view.total ||
      !Array.isArray(view.readySet)) throw new Error('Invalid track view');
  const ready = view.readySet.map(({ id, name }) => {
    if (!/^T-[1-9]\d*$/.test(id)) throw new Error('Invalid ready task');
    return { id, name: shownLine(name) || id };
  });
  const track = { id: view.id, name: shownLine(view.name) || view.id, goal: shown(view.goal, 4096),
    done: view.done, total: view.total, ready };
  // Without a map, say why on a track with tasks: a board too old to send its list, or a list whose
  // counts disagree with the totals in this read. Only the reason and the board's own review lock travel, never the list.
  const { review } = view;
  const held = boardReviewHeld(view);
  // Review turned off is null and holds nothing. A board that says nothing leaves it unknown.
  const known = review === null || typeof review?.locked === 'boolean';
  const gap = reason => view.total > 0 ? { ...track, mapGap: reason, ...(known && { held }) } : track;
  if (!Array.isArray(view.tasks)) return gap('older');
  const readyIds = new Set(ready.map(task => task.id));
  const open = view.tasks;
  const uncovered = view.review?.uncovered ?? [];
  const reviewed = view.reviewsDone ?? 0;
  const ids = new Set();
  const label = task => {
    if (!/^T-[1-9]\d*$/.test(task.id) || ids.has(task.id)) throw new Error('Invalid map task');
    ids.add(task.id);
    return { id: task.id, name: shownLine(task.name) || task.id };
  };
  // An incomplete projection can still show the original counts and ready set.
  if (open.length !== view.total - view.done || !count(reviewed) ||
      !Array.isArray(uncovered) || reviewed + uncovered.length > view.done) return gap('mismatch');
  const state = task => inHand(task) ? task.word.is :
    readyIds.has(task.id) ? 'ready' : 'waiting';
  const counts = { running: 0, unconfirmed: 0, ready: 0, waiting: 0, reviews: 0 };
  for (const task of open) {
    counts[state(task)]++;
    if (task.review === true) counts.reviews++;
  }
  if (counts.ready !== ready.length) return gap('mismatch');
  const reasons = task => task.word?.on ?? task.waitsOn ?? [];
  const rows = loadedRows(open, limit).map(task => ({
    ...label(task), state: state(task), review: task.review === true, ...steps(task.progress),
    // Only the leading open run can identify another session. A ready task
    // can still carry its previous worker, and an agent can work for us.
    ...(session && ['running', 'unconfirmed'].includes(state(task)) &&
      typeof task.word.session === 'string' && task.word.session && task.word.session !== session &&
      { otherSession: true }),
    ...(task.look === true && task.review !== true ? { look: true } : {}),
    waits: reasons(task).slice(0, 8).map(reason => shownLine(reason, 160)),
    ...(reasons(task).length > 8 && { moreWaits: reasons(task).length - 8 }),
  }));
  linkDependencies(view, rows);
  const chain = chainOf(view, new Map(open.map(t => [t.id, t])));
  const facts = { since: stamp(view.holder?.since), stalled: view.stalled === true,
    ...(chain ? { chain } : {}), ...(view.goalRestated?.was ? { previousGoal: shown(view.goalRestated.was, 240) } : {}) };
  const looks = open.filter(task => task.look === true && task.review !== true).length;
  const listed = listedReviews(open, uncovered);
  const renumbered = uncovered.length - listed.length;
  // The panel's count must match its list. An unlimited read keeps the total.
  const toReview = limit === Infinity ? uncovered.length : listed.length;
  const reviewDue = view.review?.due === true && uncovered.length > 0;
  // Search every open task, since the planned review can sit past the row limit.
  const named = reviewDue ? open.filter(task => task.id === view.review.planned) : [];
  const planned = named.length === 1 && taskId(named[0].id) && named[0].review === true && named[0].id;
  return { ...track, facts, map: { counts, rows, reviewed, uncovered: toReview, ...(renumbered && { renumbered }), ...(looks && { looks }),
    ...(reviewDue && { reviewDue }), ...(planned && { reviewPlanned: planned }),
    coverage: listed.slice(0, limit).map(label), held } };
}

// Name only work on this track. Work filed elsewhere is a count. Drop an
// inconsistent set whole, including a task that moved or closed mid-read.
export function describeFound(row, after) {
  const { counts, tasks, since, handoff } = row ?? {};
  if (typeof handoff !== 'boolean' || stamp(since) === null || !Array.isArray(tasks) ||
      !['total', 'here', 'elsewhere', 'unplaced'].every(key => count(counts?.[key])) || !counts.total ||
      counts.here + counts.elsewhere + counts.unplaced !== counts.total ||
      tasks.length !== Math.min(20, counts.here) || new Set(tasks.map(t => t?.id)).size !== tasks.length) return;
  const open = new Set(after.tasks?.map(t => t.id));
  const rows = [];
  for (const { id, name, status } of tasks) {
    const state = ['done', 'dropped'].includes(status) ? status : 'open';
    if (typeof id !== 'string' || !taskId(id) || open.has(id) !== (state === 'open')) return;
    rows.push({ id, name: shownLine(name) || id, state });
  }
  const { here, elsewhere, unplaced } = counts;
  return { since: stamp(since), handoff, here, elsewhere, unplaced, tasks: rows };
}

// rightNow includes tasks on other tracks and runs by other holders on this
// task. Match immutable keys on both reads before using the shared step model.
export function workCards(read, before, after, session, dispatches) {
  if (read?.track !== after.key || !Array.isArray(read.cards)) return [];
  const running = new Set(after.now?.map(t => t.id));
  const matches = (view, row) => view.tasks?.some(task => task.key === row.key && task.id === row.id);
  const cards = read.cards.slice(0, 12).flatMap(row => {
    if (!isKey(row?.key) || !taskId(row.id) || !running.has(row.id) || !matches(before, row) ||
        !matches(after, row) || !Array.isArray(row.runs)) return [];
    const runs = row.runs.filter(r => r.session === session && ['session', 'agent'].includes(r.worker));
    return runs.length ? [{ ...row, runs }] : [];
  });
  const times = new Map(cards.map(row => [row.id, stamp(row.commit?.at)]));
  return rightNowModel({ read: { cards }, sid: session }).cards.map(({ id, workers, meter, commit }) => {
    const checks = meter.segs;
    const start = Math.max(0, Math.min(checks.length - 40, checks.indexOf(meter.current) - 4));
    // A struck step is sent, and counted nowhere.
    return { id, total: meter.total, start: checks.slice(0, start).filter(step => step.state !== 'struck').length,
      workers: workers.slice(0, 12).map(({ kind, name, ran, id }) => {
        const dispatch = kind === 'agent' && dispatches?.get(id);
        return { kind, ran, name: shownLine(name, 96), ...(dispatch && { dispatch }) };
      }),
      checks: checks.slice(start, start + 40).map(({ n, state, text }) => ({ n, state, text: shownLine(text) })),
      ...(/^[a-f0-9]{7}$/i.test(commit?.sha) && { commit: commit.sha, ...(times.get(id) && { commitAt: times.get(id) }) }) };
  });
}

// The names of the fields a change touched, which the panel puts in words. An older board sends none.
export function changedFields(fields) {
  const names = Array.isArray(fields) ? fields.filter(name => /^[a-zA-Z]{1,24}$/.test(name)).slice(0, 12) : [];
  return names.length ? { fields: names } : {};
}

// What a track's cards show beside its map: the steps of the tasks in hand, what just finished and what changed.
// `work` is the board's rightNow read, and `prior` what an earlier call returned as `seen`.
export function describeWork(view, { work, session, prior }) {
  const out = {}, found = describeFound(view.foundThisLeg, view);
  if (found) out.found = found;
  if (Array.isArray(view.recentActivity)) out.activity = view.recentActivity.slice(0, 50).flatMap(row =>
    /^(?:T-|TR-|Q)[1-9]\d*(?:\.\d+)?$/.test(row?.id) && count(row.at) && count(row.count) && row.count > 0 && readable(row.action)
      ? [{ id: row.id, at: row.at, action: shownLine(row.action, 100), count: row.count, ...changedFields(row.fields), name: shownLine(row.name, 160) }] : []);
  const cards = work ? workCards(work, view, view, session) : [];
  if (cards.length) out.work = cards;
  const task = view.tasks?.find(t => ['running', 'unconfirmed'].includes(t.word?.is) && (t.word.session === session || cards.some(c => c.id === t.id)));
  if (task) out.focus = describeFocus(view, { since: task.word.since }, task);
  if (work?.track !== view.key || !Array.isArray(work.road)) return { out, seen: prior };
  const road = work.road.filter(t => isKey(t.key) && taskId(t.id));
  const seen = inHandHistory({ cards: work.cards.filter(c => cards.some(own => own.id === c.id)), road }, prior ?? {});
  const finished = Object.entries(seen.finished).flatMap(([id, f]) => road.some(t => t.id === id && t.key === f.key && t.is === 'done')
    ? [{ id, name: shownLine(f.name) || id, at: f.at, ...(/^[0-9a-f]{7,64}$/i.test(f.sha) && { commit: f.sha.slice(0, 7) }) }] : []);
  if (finished.length) out.finished = finished.sort((a, b) => b.at - a.at).slice(0, 12);
  return { out, seen };
}
