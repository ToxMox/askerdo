// One contract for the model tool, the observer and the board. The observer
// supplies the lease, actor and repository. None are model arguments.
import { createHash } from 'node:crypto';
import { WORK_KEYS, foldWork, sentence } from './placement-work.mjs';

// One T3 dispatch is one worker run, whichever lease its thread holds the track by.
export function trackWorkerId(track, session, dispatch) {
  return 't3-worker-' + createHash('sha256').update(JSON.stringify([track, session, dispatch])).digest('hex');
}

const word = maxLength => ({ type: 'string', minLength: 1, maxLength });
const ref = { ...word(65), pattern: '^(T-[1-9][0-9]{0,8}|@[a-zA-Z0-9_-]{1,64})$' };
const list = items => ({ type: 'array', minItems: 1, maxItems: 64, uniqueItems: true, items });
export const questionRefs = { ...list({ type: 'string', pattern: '^(Q[1-9][0-9]{0,8}(@[0-9]{4}-[0-9]{2}-[0-9]{2})?|[0-9a-z]{8})$' }), maxItems: 8 };
const questionId = new RegExp(questionRefs.items.pattern);

// A mention leaves the decision standing. Reopening one requires a fresh
// blocking question and a reason. The board checks the references under lease.
export function trackReferences(input) {
  const ids = [];
  for (const key of ['revisits', 'cites']) {
    if (!Object.hasOwn(input, key)) continue;
    const group = input[key];
    if (!Array.isArray(group) || !group.length || group.length > questionRefs.maxItems ||
        !group.every(id => typeof id === 'string' && questionId.test(id))) return null;
    ids.push(...group);
  }
  if (input.revisits) {
    const why = input.reversal;
    if (input.blocking !== true || typeof why !== 'string' || !why || why !== why.trim() || why.length > 512 ||
        /[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(why)) return null;
  } else if (Object.hasOwn(input, 'reversal')) return null;
  return ids.length && new Set(ids).size === ids.length ? ids : null;
}

const settle = ['note', 'doneSteps', 'strikeSteps'];
const edits = ['addSteps', ...settle];
const fields = {
  add: ['name', 'description', 'after', 'before', 'kind', 'last', ...WORK_KEYS],
  move: ['after', 'before', 'removeAfter', 'removeBefore', 'note'], reorder: ['after', 'before', 'note'],
  update: ['name', 'description', 'priority', ...edits],
  take: [], release: [], complete: settle, drop: settle, reopen: ['name', 'note'], moveSteps: ['steps', 'onto'], reopenSteps: ['steps', 'note'],
  placeSteps: ['steps', 'addSteps', 'beforeStep', 'afterStep'],
  review: ['covers', 'note'], commit: ['sha', 'at'], commitMove: ['sha', 'from', 'note'],
};
export const taskSchema = {
  type: 'object', additionalProperties: false, required: ['action', 'requestId'],
  properties: {
    action: { type: 'string', enum: Object.keys(fields) },
    requestId: { ...word(64), pattern: '^[a-zA-Z0-9_-]+$' },
    task: ref, name: word(160), description: word(2048), note: word(1024), last: word(256),
    ...Object.fromEntries(WORK_KEYS.map(k => [k, word(300)])),
    kind: { type: 'string', enum: ['task', 'review', 'look'] },
    priority: { type: 'string', enum: ['low', 'medium', 'high'] },
    after: list(ref), before: list(ref), removeAfter: list(ref), removeBefore: list(ref), covers: list(ref),
    addSteps: list(word(256)), doneSteps: list({ type: 'integer', minimum: 1 }),
    steps: list({ type: 'integer', minimum: 1 }), onto: ref, from: ref,
    strikeSteps: list({ type: 'object', additionalProperties: false, required: ['step', 'why'],
      properties: { step: { type: 'integer', minimum: 1 }, why: word(256) } }),
    sha: { ...word(64), pattern: '^([a-fA-F0-9]{40}|[a-fA-F0-9]{64})$' }, at: word(40),
    beforeStep: { type: 'integer', minimum: 1 }, afterStep: { type: 'integer', minimum: 1 },
  },
};

function valid(rule, value) {
  if (rule.enum) return rule.enum.includes(value);
  if (rule.type === 'array') return Array.isArray(value) && value.length >= rule.minItems &&
    value.length <= rule.maxItems && new Set(value).size === value.length && value.every(v => valid(rule.items, v));
  if (rule.type === 'integer') return Number.isSafeInteger(value) && value >= rule.minimum;
  if (rule.type === 'object') return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === rule.required.length &&
    rule.required.every(k => Object.hasOwn(value, k) && valid(rule.properties[k], value[k]));
  return typeof value === 'string' && value && value === value.trim() && value.length <= rule.maxLength &&
    !/[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(value) && (!rule.pattern || new RegExp(rule.pattern).test(value));
}

export function taskRequest(input) {
  return checkTaskRequest(input).request;
}

// Diagnostics contain only fixed problem names and fields from the schema.
// Tool callers must never see rejected input or unknown keys echoed back.
export function checkTaskRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { problem: 'shape' };
  if (!Object.hasOwn(input, 'action') || typeof input.action !== 'string' || !Object.hasOwn(fields, input.action))
    return { problem: 'action' };
  const { action } = input;
  const required = ['action', 'requestId', ...(action === 'add' ? ['name', 'description'] : ['task'])];
  if (action === 'review') required.push('covers', 'note');
  if (action === 'moveSteps') required.push('steps', 'onto');
  if (action === 'reopenSteps') required.push('steps');
  if (action === 'commit') required.push('sha', 'at');
  if (action === 'commitMove') required.push('sha', 'from', 'note');
  const allowed = [...new Set([...required, ...fields[action]])];
  const missing = required.filter(k => !Object.hasOwn(input, k));
  if (missing.length) return { problem: 'missing', missing, allowed };
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) return { problem: 'unexpected', allowed };
    if (!valid(taskSchema.properties[key], input[key])) return { problem: 'invalid', key };
  }
  if (input.last && (input.after || input.before)) return { problem: 'position' };
  // A reorder places the task next to exactly one other task.
  if (action === 'reorder' && [input.after, input.before].filter(Boolean).flat().length !== 1) return { problem: 'anchor' };
  // Steps land beside one numbered step. A place in the list could be stale, a step's own number cannot.
  if (action === 'placeSteps' && (!input.steps === !input.addSteps || !input.beforeStep === !input.afterStep ||
      input.steps?.includes(input.beforeStep ?? input.afterStep))) return { problem: 'placing' };
  if ((action === 'move' || action === 'update') && !fields[action].some(k => Object.hasOwn(input, k) && !(action === 'move' && k === 'note')))
    return { problem: 'empty', choices: fields[action] };
  // Canonical field order makes a retried call independent of JSON key order.
  const request = Object.fromEntries(Object.keys(taskSchema.properties).filter(k => Object.hasOwn(input, k)).map(k => [k, input[k]]));
  // The work fields travel in the description, one line, so every board takes the request.
  if (WORK_KEYS.some(k => Object.hasOwn(request, k))) {
    const told = foldWork(Object.fromEntries(WORK_KEYS.map(k => [k, request[k]])), 'description').description;
    for (const k of WORK_KEYS) delete request[k];
    request.description = told + ' ' + sentence(request.description);
    if (!valid(taskSchema.properties.description, request.description)) return { problem: 'long' };
  }
  if (request.strikeSteps) {
    const numbers = [...request.doneSteps ?? [], ...request.strikeSteps.map(row => row.step)];
    if (new Set(numbers).size !== numbers.length) return { problem: 'steps' };
    request.strikeSteps = request.strikeSteps.map(({ step, why }) => ({ step, why }));
  }
  return { request };
}

// The board generates these questions. Only a new task on this same track
// may be filed by a panel press. Moves and other destinations stay read-only.
export function trackPlacement(row, label, session) {
  const p = row.placement;
  return row.kind === 'general' && row.labels?.includes('placement') && p?.draft &&
    !p.task && !p.here && p.session === session && p.track === label &&
    p.asked?.tier === 2 && p.asked.track === label && typeof p.asked.last === 'string' &&
    Object.keys(p.asked).every(k => ['tier', 'track', 'last'].includes(k)) &&
    Array.isArray(p.ready?.before) && p.ready.before.every(id => /^T-[1-9]\d*$/.test(id));
}
