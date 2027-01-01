/* This PC's own notification places, for a PC on no board or on one that does not
 * send (lib/board-notify.mjs): kept in board/notify.json and two state files
 * beside it. Secrets never reach a view or a log line. The master gates and the
 * owner rule are the caller's. */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appendLog, writeAtomic } from './store-io.mjs';
import { settingsPath } from './notify.mjs';
import { DESTINATION_EVENTS, DESTINATION_KINDS, EVENT_KEYS, defaultEvents, kindOf, secretKeys } from '../server/notify/kinds.mjs';
import { PLACES_MAX, checkEvents, cleanField, cleanName, flat, isObj, mintId } from '../server/notify/places.mjs';
import { reachableLink } from '../server/notify/message.mjs';
import { BURST_CAP, SEND_MS, createSender } from '../server/notify/sender.mjs';

export { BURST_CAP, DESTINATION_EVENTS, DESTINATION_KINDS, SEND_MS, reachableLink };

export const MAX_DESTINATIONS = PLACES_MAX;
const SENT_MAX = 200;

export function statePath(root) { return join(root, 'board', 'destinations-state.json'); }
export function sentPath(root) { return join(root, 'board', 'destinations-sent.json'); }

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

function readFile(root) {
  const f = readJson(settingsPath(root));
  return isObj(f) ? f : {};
}

/* ---- validation ----------------------------------------------------------- */

/* The whole destination checked and cleaned; `prior` is the stored one a set
 * replaces, whose secrets stand where the input leaves them out or empty. */
export function validateDestination(input, prior) {
  if (!isObj(input)) return { error: 'the destination must be an object' };
  const kind = prior ? prior.kind : input.kind;
  if (prior && input.kind !== undefined && input.kind !== prior.kind) return { error: 'a destination keeps its kind' };
  const k = kindOf(kind);
  if (!k) return { error: 'kind must be one of ' + DESTINATION_KINDS.map((x) => x.kind).join(', ') };
  const pick = (key) => (Object.prototype.hasOwnProperty.call(input, key) ? input[key] : prior ? prior[key] : undefined);
  const out = { id: prior ? prior.id : '', kind };
  const name = pick('name');
  if (name !== undefined && typeof name !== 'string') return { error: 'name must be a string' };
  out.name = cleanName(name, k);
  const enabled = pick('enabled');
  if (enabled !== undefined && typeof enabled !== 'boolean') return { error: 'enabled must be true or false' };
  out.enabled = enabled !== false;
  const events = pick('events');
  const ticked = events === undefined ? { value: defaultEvents() } : checkEvents(events);
  if (ticked.error) return ticked;
  out.events = ticked.value;
  /* a list from before 2027 can hold 'away', which the move tells the board; it sends always */
  if (pick('when') === 'away') out.when = 'away';
  const detail = pick('detail');
  if (detail !== undefined && detail !== 'full' && detail !== 'discreet') return { error: 'detail must be full or discreet' };
  out.detail = detail || 'full';
  for (const f of k.fields) {
    let v = Object.prototype.hasOwnProperty.call(input, f.key) ? input[f.key] : undefined;
    /* an explicit null clears an optional secret; empty keeps the stored one */
    if (f.secret && v === null && prior) {
      if (f.required) return { error: f.label + ' is required and cannot be cleared' };
      out[f.key] = f.type === 'headers' ? {} : '';
      continue;
    }
    const empty = v === undefined || v === null || v === '' || (f.type === 'headers' && isObj(v) && !Object.keys(v).length);
    if (f.secret && empty && prior) v = prior[f.key];
    else if (!f.secret && v === undefined && prior) v = prior[f.key];
    const c = cleanField(kind, f, v);
    if (c.error) return c;
    out[f.key] = c.value;
  }
  return { value: out };
}

/* ---- storage -------------------------------------------------------------- */

/* The stored list, each entry re-checked whole: one a hand edit broke is left
 * out rather than sent half-formed. */
export function readDestinations(root) {
  const list = readFile(root).destinations;
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const d of list) {
    if (!isObj(d) || typeof d.id !== 'string' || !/^d-[0-9a-f]{6}$/.test(d.id)) continue;
    const v = validateDestination({ ...d, kind: undefined }, { ...d, kind: d.kind, id: d.id });
    if (!v.value) continue;
    /* { id, version }: its copy on the board, and the board's version then */
    if (isObj(d.movedTo) && typeof d.movedTo.id === 'string') v.value.movedTo = { id: d.movedTo.id, version: Number(d.movedTo.version) || 0 };
    out.push(v.value);
  }
  return out.slice(0, MAX_DESTINATIONS);
}

function writeDestinations(root, list) {
  const file = settingsPath(root);
  const next = { ...readFile(root), destinations: list };
  writeAtomic(file, JSON.stringify(next, null, 2) + '\n', 0o600);
}

/* One moved to the board stays here until something reached it from there; null is this PC's own again. */
export function markMoved(root, id, to) {
  const list = readDestinations(root);
  const d = list.find((x) => x.id === id);
  if (!d) return;
  if (to) d.movedTo = to; else delete d.movedTo;
  writeDestinations(root, list);
}

/* { op: 'add', destination } | { op: 'set', id, destination } | { op: 'remove', id }.
 * Answers { ok: true, destination? } or { error }. An edit clears a failure pause. */
export function changeDestinations(root, change, deps = {}) {
  const c = isObj(change) ? change : {};
  const list = readDestinations(root);
  const rand = deps.randomBytes || randomBytes;
  if (c.op === 'add') {
    if (list.length >= MAX_DESTINATIONS) return { error: 'at most ' + MAX_DESTINATIONS + ' destinations' };
    if (!isObj(c.destination)) return { error: 'destination must be an object' };
    const v = validateDestination(c.destination, null);
    if (v.error) return v;
    v.value.id = mintId(list.map((d) => d.id), rand);
    writeDestinations(root, [...list, v.value]);
    return { ok: true, destination: v.value.id };
  }
  const at = list.findIndex((d) => d.id === c.id);
  if (c.op === 'set') {
    if (at < 0) return { error: 'no destination ' + flat(c.id) };
    const v = validateDestination(isObj(c.destination) ? c.destination : {}, list[at]);
    if (v.error) return v;
    list[at] = v.value;
    writeDestinations(root, list);
    setState(root, c.id, (s) => ({ ...s, failing: null }));
    return { ok: true, destination: c.id };
  }
  if (c.op === 'remove') {
    if (at < 0) return { error: 'no destination ' + flat(c.id) };
    list.splice(at, 1);
    writeDestinations(root, list);
    setState(root, c.id, () => null);
    return { ok: true };
  }
  return { error: 'op must be add, set or remove' };
}

/* ---- the state files -------------------------------------------------------- */

function readState(root) {
  const s = readJson(statePath(root));
  return isObj(s) ? s : {};
}

function setState(root, id, fn) {
  const all = readState(root);
  const next = fn(isObj(all[id]) ? all[id] : {});
  if (next) all[id] = next; else delete all[id];
  writeAtomic(statePath(root), JSON.stringify(all, null, 2) + '\n', 0o600);
}

function failingOf(state) {
  const f = state && state.failing;
  return isObj(f) && typeof f.reason === 'string' ? { reason: f.reason, at: String(f.at || '') } : null;
}

function readSent(root) {
  const s = readJson(sentPath(root));
  return Array.isArray(s) ? s.filter(isObj) : [];
}

function writeSent(root, list) {
  writeAtomic(sentPath(root), JSON.stringify(list.slice(-SENT_MAX), null, 2) + '\n', 0o600);
}

/* Paused destinations for the status line: [{ id, name, kind, reason, at }]. */
export function pausedDestinations(root) {
  const state = readState(root);
  const out = [];
  for (const d of readDestinations(root)) {
    const f = failingOf(state[d.id]);
    if (f) out.push({ id: d.id, name: d.name, kind: d.kind, reason: f.reason, at: f.at });
  }
  return out;
}

/* ---- the view ----------------------------------------------------------------- */

/* The secret-free view a page or the CLI reads. */
export function destinationsView(root) {
  const state = readState(root);
  const destinations = readDestinations(root).map((d) => {
    const v = { ...d };
    for (const key of secretKeys(d.kind)) {
      const val = d[key];
      v[key] = { set: isObj(val) ? Object.keys(val).length > 0 : !!val };
    }
    v.failing = failingOf(state[d.id]);
    return v;
  });
  return {
    destinations,
    destinationKinds: DESTINATION_KINDS.map((k) => ({ ...k, fields: k.fields.map((f) => ({ ...f })) })),
    destinationEvents: DESTINATION_EVENTS.map((e) => ({ ...e })),
  };
}

/* ---- the message ---------------------------------------------------------------- */

const EVENT_WORDS = {
  blocking: 'Blocking question', open: 'Question', woken: 'Question woke', closed: 'Question settled',
  'task-completed': 'Completed', 'task-dropped': 'Dropped', 'plan-closed': 'Closed',
  handoff: 'Handoff', track: 'Track woke', 'needs-you': 'Waiting on you', depth: 'Depth mark', test: 'Test',
};

const DISCREET = {
  blocking: 'a blocking question is waiting', open: 'a question is waiting', woken: 'a question woke',
  closed: 'a question was settled', 'task-completed': 'a task was completed', 'task-dropped': 'a task was dropped',
  'plan-closed': 'a plan closed', handoff: 'a track waits to be resumed',
  track: 'a parked track woke', 'needs-you': 'a session is waiting on you',
  depth: 'a session reached its depth mark', test: 'a test message',
};

const QUESTION_EVENTS = ['blocking', 'open', 'woken'];

/* One model for every kind, from the alert's frame (alertFrame in lib/notify.mjs). */
export function buildMessage(frame, opts = {}) {
  const f = frame || {};
  const event = String(opts.event || '');
  const discreet = opts.detail === 'discreet';
  const link = opts.link !== undefined ? reachableLink(opts.link) : reachableLink(f.card);
  const blocking = f.blocking === true;
  const base = {
    event, kind: String(f.kind || ''), id: String(opts.id || f.question || ''),
    ...(opts.key ? { key: String(opts.key) } : {}),
    link, priority: blocking ? 'high' : 'normal', blocking,
  };
  if (discreet) {
    const what = 'AskerDo: ' + (DISCREET[event] || 'something changed');
    return { ...base, title: what, body: what, project: '' };
  }
  const words = EVENT_WORDS[event] || 'AskerDo';
  const title = f.title ? words + ': ' + flat(f.title) : words;
  const lines = [];
  if (f.place) lines.push(flat(f.place));
  if (QUESTION_EVENTS.includes(event) && f.pick) lines.push('My pick: ' + flat(f.pick));
  return { ...base, title, body: lines.join('\n'), project: flat(opts.project) };
}

/* ---- the sender -------------------------------------------------------------- */

/* deps: root (required), fetch, now, log, sleep, timeoutMs, onPause(destination
 * { id, name, kind }, reason) for the popup's one info card. */
export function createDestinations(deps = {}) {
  const root = deps.root;
  const log = deps.log || ((line) => appendLog(root, line));
  const find = (id) => readDestinations(root).find((x) => x.id === id) || null;
  const sender = createSender({
    ...deps, log,
    store: {
      place: find,
      failing: (id) => failingOf(readState(root)[id]),
      fail: (id, failing) => setState(root, id, (s) => ({ ...s, failing })),
      passed: (id, at, clears) => setState(root, id, (s) => ({ ...s, failing: clears ? null : (s.failing || null), lastOk: at })),
      sent: (d, msg, handle) => {
        if (!/^Q\d+$/.test(msg.id)) return;
        writeSent(root, [...readSent(root), { question: msg.id, destination: d.id, handle, title: msg.title, at: (deps.now || (() => new Date()))().toISOString() }]);
      },
    },
  });

  const passes = (d, event, failing) => d.enabled && d.events.includes(event) && !failing;

  /* One tick's alerts: items [{ frame, event, id, key?, link?, project? }], key a wait's own mark. Resolves to one outcome per send; never rejects. */
  async function offerTick(items) {
    try {
      const list = (Array.isArray(items) ? items : []).filter((it) => it && it.frame && EVENT_KEYS.includes(it.event))
        .map((it) => ({ ...it, mark: String(it.key || it.id || '') }));
      if (!list.length) return [];
      const state = readState(root);
      const jobs = readDestinations(root).map((d) => {
        const failing = failingOf(state[d.id]);
        return sender.offer(d, list.filter((it) => passes(d, it.event, failing)),
          (it) => buildMessage(it.frame, { event: it.event, id: it.id, key: it.key, detail: d.detail, link: it.link, project: it.project }));
      });
      return (await Promise.all(jobs)).flat();
    } catch (e) {
      log('destinations: the offer failed: ' + ((e && e.code) || 'error'));
      return [];
    }
  }

  /* One alert: the frame alertFrame built, its event key and the record id. */
  function offer(frame, opts = {}) {
    return offerTick([{ frame, event: opts.event, id: opts.id, key: opts.key, link: opts.link, project: opts.project }]);
  }

  /* One sample through the real adapter, no gate: { ok: true } or { error }. A pass clears the pause. */
  async function test(id) {
    const d = find(id);
    if (!d) return { error: 'no destination ' + flat(id) };
    return sender.test(d, buildMessage({ kind: 'info', title: 'this destination works', place: 'AskerDo', blocking: false },
      { event: 'test', id: '', detail: d.detail, link: '' }));
  }

  /* Take back what was sent for a settled question, where the service can. */
  async function retract(questionId) {
    const q = String(questionId || '');
    try {
      const sent = readSent(root);
      const mine = sent.filter((e) => e.question === q);
      if (!mine.length) return 0;
      writeSent(root, sent.filter((e) => e.question !== q));
      let n = 0;
      for (const e of mine) {
        const d = find(e.destination);
        if (d && await sender.take(d, e, q)) n++;
      }
      return n;
    } catch (e) {
      log('destinations: the take-back failed: ' + ((e && e.code) || 'error'));
      return 0;
    }
  }

  return { offer, offerTick, test, retract };
}
