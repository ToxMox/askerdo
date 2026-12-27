/* The one close: every way a task ends goes through here. A done task's open steps are filed
   as one task by the close that has a session (work.mjs), a dropped one's end with it; what follows
   an ending (the review check for a done, the waits on it) runs here once. */
import { ENDED_TASK, TASK_KEYS, TrackRefusal, headOf, itemsOf, logLine, settleChecks, writeFront } from './graph.mjs';
import { afterTask } from './coverage.mjs';
import { wakeLinked } from './questions.mjs';
import { closeHeldRefusal, endTaskRuns, othersRuns } from './runs.mjs';

/* Steps that count as settled by the call itself: a leftover filing a step by `check`
   strikes it once its task exists. A symbol, so no caller can send it over the wire. */
export const SETTLED = Symbol('steps the close settles');

export const openSteps = (db, key, settled = []) => itemsOf(db, key).filter((s) => !s.done && !settled.includes(s.n)).map(({ n, text }) => ({ n, text }));

/* Why a close the board makes by itself leaves a task open. */
export const openStepsWords = (id, open) => id + ' has ' + open.length + ' open step' + (open.length > 1 ? 's' : '') + ': ' + open.map((s) => s.n + '. ' + s.text).join('; ');

/* What follows an ending, for a caller that wrote the ending in its own line (an edit). */
export function afterEnding(db, key, fields, ending, ctx, actor) {
  const open = ending === 'dropped' ? openSteps(db, key) : [];
  if (open.length) settleChecks(db, key, { strike: open.map((s) => ({ step: s.n, why: 'dropped with the task' })) }, actor);
  const covers = ending === 'done' ? afterTask(db, key, { done: true }, actor).covers : null;
  wakeLinked(db, { ...fields, key }, ending, ctx);
  return covers;
}

/* The open runs a board's own close leaves the task open for: any but the closer session's. */
export const runsHolding = (db, key, session) => othersRuns(db, key, session || null);

/* Ends `rec` as `ending` ('done' or 'dropped') in one write and its line: refused while another
   session's run is open (the board's own closes check that and its steps first, and say so).
   `opts`: note, verb, by (the line's actor), extra front changes. */
export function endTask(db, rec, ending, ctx, opts = {}) {
  if (!ENDED_TASK.includes(ending)) throw new TrackRefusal('a task ends done or dropped, not ' + ending);
  const held = runsHolding(db, rec.key, ctx.session);
  if (held.length) throw closeHeldRefusal(db, rec.fields.id, held, ctx);
  const by = opts.by || ctx.by;
  const diff = writeFront(db, rec, { status: ending, closed: ctx.at, ...(opts.changes || {}) }, TASK_KEYS);
  logLine(db, { at: ctx.at, verb: opts.verb || (ending === 'dropped' ? 'drop' : 'edit'), kind: 'task', rec: headOf(rec), changes: diff, by, pc: ctx.pc, note: opts.note });
  endTaskRuns(db, rec.key, ending, { by, session: ctx.session, pc: ctx.pc, now: ctx.date });
  return afterEnding(db, rec.key, rec.fields, ending, { ...ctx, by }, opts.actor || { by, pc: ctx.pc, now: ctx.date });
}
