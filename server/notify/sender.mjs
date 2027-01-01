/* One message to one place: the request, its time limit, the one retry, a queue a place, the ten minute
   rule and the burst cap. Where the places and what was sent are kept is the caller's `store`. */
import { ADAPTERS, secretKeys } from './kinds.mjs';
import { flat, isObj } from './places.mjs';

const QUEUE_MAX = 20;
export const BURST_CAP = 5;
export const SEND_MS = 10000;
const RETRY_MAX_MS = 30000;
const RETRY_DEFAULT_MS = 5000;
export const DEDUPE_MS = 10 * 60 * 1000;

const TEMPORARY = 'temporary';
const PERMANENT = 'permanent';

/* Every form a key may come back in: whole, encoded, and the parts of an address or a header,
   since a server often repeats the path it was asked for. Longest first. */
function secretForms(d) {
  const out = new Set();
  const add = (v, min = 4) => {
    if (typeof v !== 'string' || v.length < min) return;
    for (const s of [v, encodeURIComponent(v), JSON.stringify(v).slice(1, -1)]) out.add(s);
  };
  const vals = secretKeys(d.kind).flatMap((key) => (isObj(d[key]) ? Object.values(d[key]) : [d[key]]));
  for (const v of [...vals, d.url, d.server]) {
    add(v);
    if (typeof v !== 'string') continue;
    for (const part of v.split(/\s+/)) add(part, 6);
    let u;
    try { u = new URL(v); } catch { continue; }
    add(u.pathname + u.search);
    add(u.pathname);
    for (const part of [...u.pathname.split('/'), ...u.searchParams.values(), u.username, u.password]) add(part, 6);
  }
  return [...out].sort((a, b) => b.length - a.length);
}

function scrub(d, text) {
  let r = String(text || '');
  for (const s of secretForms(d)) r = r.split(s).join('(hidden)');
  return r;
}

/* A reason with every key of the place out, one short line. */
const cleanReason = (d, reason) => flat(scrub(d, reason)).slice(0, 200);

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

/* store: place(id) the place as it stands now with its keys, or null; failing(id) its failure or null;
   fail(id, { reason, at }); passed(id, at, clears); sent(place, msg, handle, item) what a take-back needs.
   deps: fetch, now, log, sleep, timeoutMs, onPause(place, reason), word for the log's lines. */
export function createSender({ store, ...deps }) {
  const doFetch = deps.fetch || ((...a) => globalThis.fetch(...a));
  const now = deps.now || (() => new Date());
  const log = deps.log || (() => {});
  const sleep = deps.sleep || ((ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t.unref) t.unref(); }));
  const timeoutMs = deps.timeoutMs || SEND_MS;
  const onPause = typeof deps.onPause === 'function' ? deps.onPause : () => {};
  const word = deps.word || 'destinations';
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
    /* scrubbed before an adapter cuts it short, or a key cut in half would pass */
    const safe = scrub(d, body);
    if (st >= 200 && st < 300) {
      const refused = adapter.refused ? adapter.refused(st, safe) : '';
      if (refused) return { kind: PERMANENT, reason: cleanReason(d, refused) };
      return { kind: 'ok', status: st, body };
    }
    const said = adapter.reason ? adapter.reason(st, safe) : '';
    return { kind: PERMANENT, reason: cleanReason(d, 'HTTP ' + st + (said ? ': ' + said : '')) };
  }

  /* One message with one retry for a temporary failure: { ok } or { error, permanent }. A permanent one
     pauses the place: it sends nothing more until edited or a Test passes. */
  async function deliver(d, msg, { retry, pauseOnFail, item }) {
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
      store.passed(d.id, stamp(), !pauseOnFail);
      const handle = req.handle === 'answer' ? ADAPTERS[d.kind].handleOf(a.body) : req.handle;
      try { if (handle) store.sent(d, msg, handle, item); } catch (e) { log(word + ': could not record a send: ' + ((e && e.code) || 'error')); }
      return { ok: true };
    }
    if (a.kind === PERMANENT) {
      if (pauseOnFail) {
        store.fail(d.id, { reason: a.reason, at: stamp() });
        log(word + ': ' + label(d) + ' paused: ' + a.reason);
        try { onPause({ id: d.id, name: d.name, kind: d.kind }, a.reason); } catch {}
      } else log(word + ': ' + label(d) + ' test failed: ' + a.reason);
      return { error: a.reason, permanent: true };
    }
    log(word + ': ' + label(d) + ' dropped a message: ' + a.reason);
    return { error: a.reason };
  }

  /* A place sends one at a time, with at most QUEUE_MAX waiting. */
  const queues = new Map();
  function enqueue(d, msg, item) {
    let q = queues.get(d.id);
    if (!q) { q = { busy: false, waiting: [] }; queues.set(d.id, q); }
    return new Promise((resolve) => {
      q.waiting.push({ msg, item, resolve });
      if (q.waiting.length > QUEUE_MAX) {
        let i = q.waiting.findIndex((w) => !w.msg.blocking);
        if (i < 0) i = 0;
        const [gone] = q.waiting.splice(i, 1);
        log(word + ': ' + label(d) + ' dropped a message: too many waiting');
        gone.resolve({ error: 'too many waiting' });
      }
      if (!q.busy) drain(d.id, q);
    });
  }
  async function drain(id, q) {
    q.busy = true;
    while (q.waiting.length) {
      const { msg, item, resolve } = q.waiting.shift();
      let r;
      try {
        /* the place as it stands now: an edit made while the queue drains reaches the next message */
        const cur = store.place(id);
        /* a pause raised by an earlier message holds the rest */
        r = !cur ? { error: 'removed' } : store.failing(id) ? { error: 'paused' } : await deliver(cur, msg, { retry: true, pauseOnFail: true, item });
      } catch { r = { error: 'failed' }; }
      resolve(r);
    }
    q.busy = false;
  }

  const recent = new Map();
  const markOf = (d, it) => (it.mark ? d.id + ' ' + it.event + ' ' + it.mark : '');
  function seenRecently(key) {
    if (!key) return false;
    const t = now().getTime();
    for (const [k, at] of recent) if (t - at >= DEDUPE_MS) recent.delete(k);
    if (recent.has(key)) return true;
    recent.set(key, t);
    return false;
  }

  /* One place's alerts of one moment: items [{ event, mark }], each `mark` the record or wait the ten
     minute rule reads. Calls done(item, result) as each ends; `many` marks one folded into the
     summary. Resolves to one result a send, and never rejects. */
  async function offer(d, items, build, done = () => {}) {
    const mine = items.filter((it) => {
      const again = seenRecently(markOf(d, it));
      if (again) done(it, { again: true });
      return !again;
    });
    const over = mine.length > BURST_CAP ? mine.length - (BURST_CAP - 1) : 0;
    const shown = over ? mine.slice(0, BURST_CAP - 1) : mine;
    const jobs = shown.map((it) => enqueue(d, build(it), it).then((r) => {
      /* one that did not land clears its mark, so the same alert raised again is sent */
      if (!r.ok) recent.delete(markOf(d, it));
      done(it, r);
      return { destination: d.id, ...r };
    }));
    if (over) {
      const t = 'AskerDo: ' + over + ' more changes on the board';
      const msg = { event: 'collapse', kind: 'info', id: '', link: '', priority: 'normal', blocking: false, title: t, body: t, project: '' };
      jobs.push(enqueue(d, msg).then((r) => {
        for (const it of mine.slice(BURST_CAP - 1)) done(it, r.ok ? { many: true } : r);
        return { destination: d.id, ...r };
      }));
    }
    return Promise.all(jobs);
  }

  /* One sample through the real service with no gate: { ok: true } or { error }. */
  const test = (d, msg) => deliver(d, msg, { retry: false, pauseOnFail: false }).then((r) => (r.ok ? { ok: true } : { error: r.error }));

  /* Take one back where the service can: true when it did. `what` names it in the log. */
  async function take(d, entry, what) {
    const req = ADAPTERS[d.kind].take(d, entry);
    if (!req) return false;
    const a = await attempt(d, req);
    if (a.kind !== 'ok') log(word + ': ' + label(d) + ' could not take back ' + what + ': ' + a.reason);
    return a.kind === 'ok';
  }

  return { offer, test, take };
}
