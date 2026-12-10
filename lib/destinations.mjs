/* Notification destinations: kept in this PC's board/notify.json and
 * two state files beside it, never on the board. Secrets never reach a view or
 * a log line. The master gates and the owner rule are the caller's. */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appendLog, writeAtomic } from './store-io.mjs';
import { settingsPath } from './notify.mjs';
import {
  ADAPTERS, DESTINATION_EVENTS, DESTINATION_KINDS, EVENT_KEYS, defaultEvents, kindOf, secretKeys,
} from './destination-kinds.mjs';

export { DESTINATION_EVENTS, DESTINATION_KINDS };

/* Implementation bounds. */
export const MAX_DESTINATIONS = 12;
const URL_MAX = 2048;
const BODY_MAX = 4096;
const HEADERS_MAX = 10;
const NAME_MAX = 40;
const SENT_MAX = 200;
const QUEUE_MAX = 20;
export const BURST_CAP = 5;
export const SEND_MS = 10000;
const RETRY_MAX_MS = 30000;
const RETRY_DEFAULT_MS = 5000;
const DEDUPE_MS = 10 * 60 * 1000;
export const AWAY_DEFAULT_MIN = 3;

export function statePath(root) { return join(root, 'board', 'destinations-state.json'); }
export function sentPath(root) { return join(root, 'board', 'destinations-sent.json'); }

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const flat = (s) => String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim();

function readFile(root) {
  const f = readJson(settingsPath(root));
  return isObj(f) ? f : {};
}

/* ---- the away minutes ---------------------------------------------------- */

export function readAway(root) {
  const a = readFile(root).away;
  const n = isObj(a) ? Number(a.afterMin) : NaN;
  return { afterMin: Number.isInteger(n) && n >= 1 && n <= 60 ? n : AWAY_DEFAULT_MIN };
}

/* '' or the reason a POST api/notify away value is refused. */
export function checkAway(away) {
  if (!isObj(away)) return 'away must be an object';
  const n = away.afterMin;
  return Number.isInteger(n) && n >= 1 && n <= 60 ? '' : 'away.afterMin must be a whole number from 1 to 60';
}

/* ---- validation ----------------------------------------------------------- */

/* `shown`: a field the page and the CLI show, which must carry no sign-in */
function httpUrl(v, shown) {
  if (typeof v !== 'string' || !v || v.length > URL_MAX) return false;
  try {
    const u = new URL(v);
    if (shown && (u.username || u.password)) return false;
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch { return false; }
}

const NO_BREAK = /^[^\r\n]*$/;

function checkField(kind, key, v) {
  switch (kind + '.' + key) {
    case 'pushover.token': case 'pushover.user':
      return /^[A-Za-z0-9]{1,64}$/.test(v) ? '' : key + ' must be letters and digits';
    case 'pushover.device':
      return /^[A-Za-z0-9_,-]{0,100}$/.test(v) ? '' : 'device must be a device name';
    case 'pushover.blockers':
      return ['normal', 'high', 'emergency'].includes(v) ? '' : 'blockers must be normal, high or emergency';
    case 'ntfy.server':
      if (httpUrl(v) && !httpUrl(v, true)) return 'server must not hold a user name or password: use the access token for a protected topic';
      return httpUrl(v) ? '' : 'server must be an http or https URL';
    case 'ntfy.topic':
      return /^[A-Za-z0-9_-]{1,64}$/.test(v) ? '' : 'topic must be 1 to 64 letters, digits, - or _';
    case 'ntfy.token':
      return /^[\x21-\x7e]{0,200}$/.test(v) ? '' : 'token must be printable with no spaces';
    case 'slack.url': case 'discord.url': case 'webhook.url':
      return httpUrl(v) ? '' : 'url must be an http or https URL of at most ' + URL_MAX + ' characters';
    case 'discord.mention':
      return /^\d{0,25}$/.test(v) ? '' : 'mention must be a Discord user id (digits)';
    case 'webhook.contentType':
      return v.length <= 100 && NO_BREAK.test(v) ? '' : 'contentType must be one line';
    case 'webhook.body':
      return v.length <= BODY_MAX ? '' : 'body must be at most ' + BODY_MAX + ' characters';
    default:
      return '';
  }
}

function checkHeaders(h) {
  if (!isObj(h)) return 'headers must be an object of names to values';
  const keys = Object.keys(h);
  if (keys.length > HEADERS_MAX) return 'at most ' + HEADERS_MAX + ' headers';
  for (const k of keys) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/.test(k)) return 'a header name is not valid';
    if (typeof h[k] !== 'string' || h[k].length > 1024 || !/^[\x20-\x7e\t]*$/.test(h[k])) {
      return 'header ' + k + ' must be one line of plain characters';
    }
  }
  return '';
}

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
  out.name = Array.from(flat(name)).slice(0, NAME_MAX).join('') || k.label;
  const enabled = pick('enabled');
  if (enabled !== undefined && typeof enabled !== 'boolean') return { error: 'enabled must be true or false' };
  out.enabled = enabled !== false;
  const events = pick('events');
  if (events !== undefined) {
    if (!Array.isArray(events) || !events.every((e) => EVENT_KEYS.includes(e))) {
      return { error: 'events must be a list of ' + EVENT_KEYS.join(', ') };
    }
    out.events = EVENT_KEYS.filter((e) => events.includes(e));
  } else out.events = defaultEvents();
  const when = pick('when');
  if (when !== undefined && when !== 'always' && when !== 'away') return { error: 'when must be always or away' };
  out.when = when || k.when;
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
    if (f.type === 'headers') {
      if (v === undefined || v === null || v === '') { out[f.key] = {}; continue; }
      const why = checkHeaders(v);
      if (why) return { error: why };
      out[f.key] = { ...v };
      continue;
    }
    if (v === undefined || v === null) v = '';
    if (typeof v !== 'string') return { error: f.key + ' must be a string' };
    v = f.type === 'template' ? v : v.trim();
    if (!v && f.def !== undefined) v = f.def;
    if (!v) {
      if (f.required) return { error: f.label + ' is required' };
      out[f.key] = '';
      continue;
    }
    const why = checkField(kind, f.key, v);
    if (why) return { error: why };
    out[f.key] = v;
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
    if (v.value) out.push(v.value);
  }
  return out.slice(0, MAX_DESTINATIONS);
}

function writeDestinations(root, list) {
  const file = settingsPath(root);
  const next = { ...readFile(root), destinations: list };
  writeAtomic(file, JSON.stringify(next, null, 2) + '\n', 0o600);
}

function mintId(taken, rand) {
  for (;;) {
    const id = 'd-' + rand(3).toString('hex');
    if (!taken.includes(id)) return id;
  }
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

/* The secret-free view a page or the CLI reads; `awayState` is the caller's
 * ('away', 'here' or 'unknown'). */
export function destinationsView(root, awayState) {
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
    away: { state: ['away', 'here', 'unknown'].includes(awayState) ? awayState : 'unknown', ...readAway(root) },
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

/* An http or https board another device can reach: not this PC's loopback. */
export function reachableLink(url) {
  let u;
  try { u = new URL(String(url || '')); } catch { return ''; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
  /* URL writes ::ffff:127.0.0.1 as ::ffff:7f00:1 */
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '::' || h === '0.0.0.0'
    || /^127\./.test(h) || /^::ffff:(127\.|7f[0-9a-f]{2}:|0:0$)/.test(h)) return '';
  return u.toString();
}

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

const TEMPORARY = 'temporary';
const PERMANENT = 'permanent';

/* A reason with every secret of the destination scrubbed out, one short line. */
function cleanReason(d, reason) {
  let r = flat(reason).slice(0, 200);
  for (const key of secretKeys(d.kind)) {
    const vals = isObj(d[key]) ? Object.values(d[key]) : [d[key]];
    for (const v of vals) if (typeof v === 'string' && v.length >= 4) r = r.split(v).join('(hidden)');
  }
  for (const key of ['url', 'server']) if (typeof d[key] === 'string' && d[key]) r = r.split(d[key]).join('(hidden)');
  return r;
}

function retryMs(res, body, adapter) {
  let s = NaN;
  const h = res && res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null;
  if (h) {
    s = Number(h);
    if (!Number.isFinite(s)) {
      const at = Date.parse(h);
      if (Number.isFinite(at)) s = (at - Date.now()) / 1000;
    }
  }
  if (!Number.isFinite(s) && adapter.retryAfter) s = adapter.retryAfter(body);
  if (!Number.isFinite(s) || s < 0) return RETRY_DEFAULT_MS;
  return Math.min(Math.ceil(s * 1000), RETRY_MAX_MS);
}

/* deps: root (required), fetch, now, log, sleep, timeoutMs, onPause(destination
 * { id, name, kind }, reason) for the popup's one info card. */
export function createDestinations(deps = {}) {
  const root = deps.root;
  const doFetch = deps.fetch || ((...a) => globalThis.fetch(...a));
  const now = deps.now || (() => new Date());
  const log = deps.log || ((line) => appendLog(root, line));
  const sleep = deps.sleep || ((ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t.unref) t.unref(); }));
  const timeoutMs = deps.timeoutMs || SEND_MS;
  const onPause = typeof deps.onPause === 'function' ? deps.onPause : () => {};
  const stamp = () => now().toISOString();
  const label = (d) => d.kind + ' ' + d.id + ' (' + d.name + ')';

  /* One request: { kind: 'ok', status, body } | { kind: TEMPORARY|PERMANENT, reason, wait } */
  async function attempt(d, req) {
    const adapter = ADAPTERS[d.kind];
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    if (timer.unref) timer.unref();
    let res;
    let body = '';
    try {
      res = await doFetch(req.url, { method: req.method, headers: req.headers, body: req.body, signal: ac.signal });
      body = await res.text();
    } catch (e) {
      clearTimeout(timer);
      const why = e && e.name === 'AbortError' ? 'timed out' : 'network error';
      return { kind: TEMPORARY, reason: why, wait: RETRY_DEFAULT_MS };
    }
    clearTimeout(timer);
    const st = res.status;
    if (st === 429 || st >= 500) {
      return { kind: TEMPORARY, reason: 'HTTP ' + st, wait: retryMs(res, body, adapter) };
    }
    if (st >= 200 && st < 300) {
      const refused = adapter.refused ? adapter.refused(st, body) : '';
      if (refused) return { kind: PERMANENT, reason: cleanReason(d, refused) };
      return { kind: 'ok', status: st, body };
    }
    const said = adapter.reason ? adapter.reason(st, body) : '';
    return { kind: PERMANENT, reason: cleanReason(d, 'HTTP ' + st + (said ? ': ' + said : '')) };
  }

  /* Pause a destination by its failure: it sends nothing more until edited or a Test passes. */
  function pause(d, reason) {
    setState(root, d.id, (s) => ({ ...s, failing: { reason, at: stamp() } }));
    log('destinations: ' + label(d) + ' paused: ' + reason);
    try { onPause({ id: d.id, name: d.name, kind: d.kind }, reason); } catch {}
  }

  function recordSent(d, msg, req, answer) {
    if (!/^Q\d+$/.test(msg.id) || !req.handle) return;
    const handle = req.handle === 'answer' ? ADAPTERS[d.kind].handleOf(answer.body) : req.handle;
    if (!handle) return;
    writeSent(root, [...readSent(root), { question: msg.id, destination: d.id, handle, title: msg.title, at: stamp() }]);
  }

  /* One message with one retry for a temporary failure: { ok } or { error, permanent }. */
  async function deliver(d, msg, { retry, pauseOnFail }) {
    let req;
    /* a wait's own key is ntfy's sequence, so a later wait on one card never replaces an earlier one */
    const wire = msg.key && d.kind === 'ntfy' ? { ...msg, id: msg.key } : msg;
    try { req = ADAPTERS[d.kind].send(d, wire); } catch { return { error: 'the destination could not be built' }; }
    let a = await attempt(d, req);
    if (a.kind === TEMPORARY && retry) {
      await sleep(a.wait);
      a = await attempt(d, req);
    }
    if (a.kind === 'ok') {
      setState(root, d.id, (s) => ({ ...s, failing: pauseOnFail ? (s.failing || null) : null, lastOk: stamp() }));
      try { recordSent(d, msg, req, a); } catch (e) { log('destinations: could not record a send: ' + ((e && e.code) || 'error')); }
      return { ok: true };
    }
    if (a.kind === PERMANENT) {
      if (pauseOnFail) pause(d, a.reason);
      else log('destinations: ' + label(d) + ' test failed: ' + a.reason);
      return { error: a.reason, permanent: true };
    }
    log('destinations: ' + label(d) + ' dropped a message: ' + a.reason);
    return { error: a.reason };
  }

  /* Per destination: one send at a time, at most QUEUE_MAX waiting. */
  const queues = new Map();
  function enqueue(d, msg) {
    let q = queues.get(d.id);
    if (!q) { q = { busy: false, waiting: [] }; queues.set(d.id, q); }
    return new Promise((resolve) => {
      q.waiting.push({ msg, resolve });
      if (q.waiting.length > QUEUE_MAX) {
        let i = q.waiting.findIndex((w) => !w.msg.blocking);
        if (i < 0) i = 0;
        const [gone] = q.waiting.splice(i, 1);
        log('destinations: ' + label(d) + ' dropped a message: too many waiting');
        gone.resolve({ error: 'too many waiting' });
      }
      if (!q.busy) drain(d, q);
    });
  }
  async function drain(d, q) {
    q.busy = true;
    while (q.waiting.length) {
      const { msg, resolve } = q.waiting.shift();
      /* the destination as it stands now: an edit made while the queue drains reaches the next message */
      const cur = readDestinations(root).find((x) => x.id === d.id);
      if (!cur) { resolve({ error: 'removed' }); continue; }
      /* a pause raised by an earlier message holds the rest */
      if (failingOf(readState(root)[d.id])) { resolve({ error: 'paused' }); continue; }
      let r;
      try { r = await deliver(cur, msg, { retry: true, pauseOnFail: true }); } catch { r = { error: 'failed' }; }
      resolve(r);
    }
    q.busy = false;
  }

  const recent = new Map();
  function seenRecently(d, event, id) {
    if (!id) return false;
    const key = d.id + ' ' + event + ' ' + id;
    const t = now().getTime();
    for (const [k, at] of recent) if (t - at >= DEDUPE_MS) recent.delete(k);
    if (recent.has(key)) return true;
    recent.set(key, t);
    return false;
  }
  /* a send that did not land clears its mark, so the same alert raised again is sent */
  function unsee(d, event, id) {
    if (id) recent.delete(d.id + ' ' + event + ' ' + id);
  }

  function passes(d, event, away, failing) {
    if (!d.enabled || !d.events.includes(event) || failing) return false;
    return d.when === 'always' || away !== 'here';
  }

  /* One tick's alerts: items [{ frame, event, id, key?, link?, project? }], key a wait's own mark; away is
   * 'away', 'here' or 'unknown'. Resolves to one outcome per send; never rejects. */
  async function offerTick(items, opts = {}) {
    try {
      const list = (Array.isArray(items) ? items : []).filter((it) => it && it.frame && EVENT_KEYS.includes(it.event));
      if (!list.length) return [];
      const state = readState(root);
      const jobs = [];
      for (const d of readDestinations(root)) {
        const failing = failingOf(state[d.id]);
        const mark = (it) => String(it.key || it.id || '');
        const mine = list.filter((it) => passes(d, it.event, opts.away, failing)
          && !seenRecently(d, it.event, mark(it)));
        if (!mine.length) continue;
        const over = mine.length > BURST_CAP ? mine.length - (BURST_CAP - 1) : 0;
        const shown = over ? mine.slice(0, BURST_CAP - 1) : mine;
        for (const it of shown) {
          const msg = buildMessage(it.frame, { event: it.event, id: it.id, key: it.key, detail: d.detail, link: it.link, project: it.project });
          jobs.push(enqueue(d, msg).then((r) => {
            if (!r.ok) unsee(d, it.event, mark(it));
            return { destination: d.id, ...r };
          }));
        }
        if (over) {
          const t = 'AskerDo: ' + over + ' more changes on the board';
          const msg = { event: 'collapse', kind: 'info', id: '', link: '', priority: 'normal', blocking: false, title: t, body: t, project: '' };
          jobs.push(enqueue(d, msg).then((r) => ({ destination: d.id, ...r })));
        }
      }
      return await Promise.all(jobs);
    } catch (e) {
      log('destinations: the offer failed: ' + ((e && e.code) || 'error'));
      return [];
    }
  }

  /* One alert: the frame alertFrame built, its event key, the record id and the away state. */
  function offer(frame, opts = {}) {
    return offerTick([{ frame, event: opts.event, id: opts.id, key: opts.key, link: opts.link, project: opts.project }], { away: opts.away });
  }

  /* One sample through the real adapter, no gate: { ok: true } or { error }. A pass clears the pause. */
  async function test(id) {
    const d = readDestinations(root).find((x) => x.id === id);
    if (!d) return { error: 'no destination ' + flat(id) };
    const msg = buildMessage({ kind: 'info', title: 'this destination works', place: 'AskerDo', blocking: false },
      { event: 'test', id: '', detail: d.detail, link: '' });
    const r = await deliver(d, msg, { retry: false, pauseOnFail: false });
    return r.ok ? { ok: true } : { error: r.error };
  }

  /* Take back what was sent for a settled question, where the service can. */
  async function retract(questionId) {
    const q = String(questionId || '');
    try {
      const sent = readSent(root);
      const mine = sent.filter((e) => e.question === q);
      if (!mine.length) return 0;
      writeSent(root, sent.filter((e) => e.question !== q));
      const dests = readDestinations(root);
      let n = 0;
      for (const e of mine) {
        const d = dests.find((x) => x.id === e.destination);
        const req = d && ADAPTERS[d.kind].take(d, e);
        if (!req) continue;
        const a = await attempt(d, req);
        if (a.kind === 'ok') n++;
        else log('destinations: ' + label(d) + ' could not take back ' + q + ': ' + a.reason);
      }
      return n;
    } catch (e) {
      log('destinations: the take-back failed: ' + ((e && e.code) || 'error'));
      return 0;
    }
  }

  return { offer, offerTick, test, retract };
}
