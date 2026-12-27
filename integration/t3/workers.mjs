import { isAbsolutePath } from '../../lib/handoff-payload.mjs';
import { agentPlan, agentStage, continueLineOf, handedOn } from '../../lib/mod-core.mjs';

const positive = n => Number.isSafeInteger(n) && n > 0;

import { REMINDERS } from './reminder-text.mjs';
export { REMINDERS };

// A trusted host keeps one ledger per root binding, including descendants. A new
// generation starts a separate row. It cannot overwrite an unfinished older run.
function workerKey({ kind, id, generation } = {}) {
  if (!['native', 'delegated'].includes(kind) || typeof id !== 'string' || !id.trim() || !positive(generation))
    return null;
  return JSON.stringify([kind, id, generation]);
}

function guardStep(state, event, policy) {
  const { strategy, estimate, guard, compact } = agentPlan(policy);
  if (strategy) state.strategy = strategy;
  else delete state.strategy;
  state.estimate = estimate;
  if (estimate === 'valid') state.compactAt = policy.autoCompactAt;
  else delete state.compactAt;
  if (guard) state.depth = { soft: guard.soft, hard: guard.hard };
  else delete state.depth;
  if (compact || guard) state.protection = compact ? 'compact' : 'guard';
  else delete state.protection;
  // A compacting worker is never told to wrap, but a wrap committed earlier
  // stays and is restored after each confirmed compaction until it lands.
  const active = guard || (policy.on === true && strategy === 'compact');
  const { tokens, canNotify, compacted } = event;
  // Only a confirmed compaction starts another reminder cycle. The assignment
  // still needs to land, even if the worker lost the original instruction.
  if (compacted === true) {
    state.last = 0;
    state.tokens = null;
    state.restore = !!state.wrap;
  }
  const measured = Number.isSafeInteger(tokens) && tokens >= 0 && tokens >= (state.tokens ?? 0);
  state.measured = measured;
  if (measured) state.tokens = tokens;
  state.guard = policy.on === false ? 'off' : canNotify === false ? 'unavailable'
    : !(guard || compact) || canNotify !== true || !measured ? 'unknown' : 'ready';
  const stage = measured && agentStage(tokens, guard, state.last);
  if (stage && state.wrap !== 'hard') state.wrap = stage;
  if (!active || canNotify !== true || (!stage && !state.restore)) return null;
  state.restore = false;
  if (stage) state.last = tokens;
  return { stage: state.wrap, text: REMINDERS[state.wrap] };
}

// result, assignedNote and verifiedNote are host observations. A worker report
// cannot authorize a path, establish that the note was saved or acknowledge it.
function finish(state, event) {
  const report = typeof event.report === 'string' ? event.report.trim() : '';
  const line = continueLineOf(report);
  if (line && !report.endsWith(line)) return;
  if (event.result === 'done' && !handedOn(report)) {
    state.result = 'done';
    return;
  }
  const note = state.assignedNote;
  if (event.result !== 'continue' || !isAbsolutePath(note) || !/[^/\\]-state\.md$/i.test(note)
      || note !== event.verifiedNote || line !== 'CONTINUE: ' + note) return;
  state.result = 'pending';
  state.pending = { key: workerKey(state), note };
}

// Apply a normalized observation, never launch or interrupt work. Persist the
// returned state before acting. Reconcile a lost receipt by pending.key with
// the host, never by dispatching from a repeated final report.
export function workerStep(previous, event, policy) {
  const key = workerKey(event);
  if (!key) throw new Error('Missing worker identity');
  if (previous && workerKey(previous) !== key) throw new Error('Different worker or generation');
  if (!positive(event.sequence)) throw new Error('Missing worker event sequence');
  const unchanged = { state: previous, notice: null, continuation: null };
  if (event.sequence <= previous?.sequence || ['done', 'transferred'].includes(previous?.result)) return unchanged;
  const { kind, id, generation, sequence } = event;
  const state = { kind, id, generation, assignedNote: event.assignedNote, last: 0, ...previous, sequence };
  if (typeof event.name === 'string' && event.name.trim()) state.name = event.name.slice(0, 128);
  if (state.pending) {
    if (event.fresh === true && event.acknowledged === state.pending.key) {
      state.result = 'transferred';
      delete state.pending;
    }
    return { ...unchanged, state };
  }
  state.status = event.fresh === true && ['running', 'finished'].includes(event.status) ? event.status : 'unknown';
  state.guard = 'unknown';
  if (state.status === 'finished') finish(state, event);
  const notice = state.status === 'running' ? guardStep(state, event, policy ?? {}) : null;
  return { state, notice, continuation: state.pending ?? null };
}
