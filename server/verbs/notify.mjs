/* The notification verbs: the page's and the PCs' way to the board's own notifications (server/notify/).
   None writes a record, so none makes an activity row; a refusal never repeats what it was given. */
import { randomBytes } from 'node:crypto';
import { tx } from '../db.mjs';
import { actorOf } from '../records.mjs';
import { engineOf } from '../notify/engine.mjs';
import { hasOpenQuestion } from '../notify/events.mjs';
import { KeysError } from '../notify/keys.mjs';
import { kindOf } from '../notify/kinds.mjs';
import { PLACES_MAX, checkEvents, checkPlace, cleanField, flat, isObj, mintId } from '../notify/places.mjs';
import { SealError } from '../notify/seal.mjs';
import { applySet, load, reportPc, update, viewOf } from '../notify/settings.mjs';
import { UsageError } from './labels.mjs';

const NAME_MAX = 200;
const SAYS_MAX = 500;

const view = (db, e, more = {}) => ({ ...viewOf(db, { keys: e.keys, connected: e.pcs(), now: e.now() }), ...more });
const given = (o) => (isObj(o) ? o : {});
const must = (v, what) => { const s = flat(typeof v === 'string' ? v : ''); if (!s) throw new UsageError(what); return s; };
const cut = (s, max) => Array.from(flat(s)).slice(0, max).join('');

/* A key that cannot be opened or a file that cannot be written is the caller's to hear, in words that hold no key. */
function plainly(fn) {
  try { return fn(); } catch (e) {
    if (e instanceof SealError || e instanceof KeysError) throw new UsageError(e.message);
    throw e;
  }
}

export function notifyView(db, input, actor, opts) {
  const e = engineOf(db);
  const { here } = given(input);
  if (here !== undefined) {
    const { pc } = actorOf(actor, opts);
    if (!pc) throw new UsageError('here is a PC\'s own report, and this call names no PC');
    if (reportPc(db, pc, here)) e.changed();
  }
  return view(db, e);
}

export function notifySet(db, input) {
  const e = engineOf(db);
  applySet(db, given(input), e.now());
  e.changed();
  return view(db, e);
}

/* The sealed keys opened and checked, each as the sender needs it; null deletes one. */
function opened(e, kind, sealed) {
  const fields = kindOf(kind).fields.filter((f) => f.secret);
  const out = {};
  for (const [key, v] of Object.entries(given(sealed))) {
    const f = fields.find((x) => x.key === key);
    if (!f) throw new UsageError('a ' + kind + ' place has no such key: it takes ' + fields.map((x) => x.key).join(', '));
    if (v === null) { out[key] = null; continue; }
    const c = cleanField(kind, f, e.keys.unseal(kind, key, v));
    if (c.error) throw new UsageError(c.error);
    out[key] = c.value === '' || (isObj(c.value) && !Object.keys(c.value).length) ? null : c.value;
  }
  return out;
}

/* A PC's move of a place the board has: the same kind, the same keys, and the same target beside them. */
function sameAs(s, e, place, values) {
  const k = kindOf(place.kind);
  const target = { ntfy: ['server'], pushover: ['device'] }[place.kind] || [];
  return s.places.find((p) => p.kind === place.kind && target.every((t) => p[t] === place[t])
    && k.fields.filter((f) => f.secret && f.required).every((f) => values[f.key] && e.keys.same(p.id, f.key, values[f.key])));
}

export function notifyPlace(db, input, actor, opts) {
  const i = given(input);
  const e = engineOf(db);
  if (i.op === 'add') {
    const c = checkPlace(i.place);
    if (c.error) throw new UsageError(c.error);
    const ticked = i.events === undefined ? { value: c.value.events } : checkEvents(i.events);
    if (ticked.error) throw new UsageError(ticked.error);
    const values = plainly(() => opened(e, c.value.kind, i.keys));
    const s = load(db);
    const had = i.moved === true ? sameAs(s, e, c.value, values) : null;
    if (had) return view(db, e, { id: had.id, already: true });
    if (s.places.length >= PLACES_MAX) throw new UsageError('a board has at most ' + PLACES_MAX + ' places');
    const id = mintId(s.places.map((p) => p.id), randomBytes);
    plainly(() => e.keys.put(id, c.value.kind, Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)), actorOf(actor, opts).at));
    try { update(db, (n) => { n.places.push({ ...c.value, id, events: ticked.value, failing: null, lastOk: '' }); }); } catch (err) { e.keys.remove(id); throw err; }
    if (!s.places.length) e.firstPlace();
    e.changed();
    return view(db, e, { id });
  }
  const at = load(db).places.find((p) => p.id === i.id);
  if (i.op !== 'set' && i.op !== 'remove') throw new UsageError('op must be add, set or remove');
  if (!at) throw new UsageError('there is no such place on this board');
  if (i.op === 'set') {
    const c = checkPlace(i.place, at);
    if (c.error) throw new UsageError(c.error);
    update(db, (n) => { n.places = n.places.map((p) => (p.id === at.id ? { ...p, ...c.value, failing: null } : p)); });
  } else {
    update(db, (n) => { n.places = n.places.filter((p) => p.id !== at.id); });
    plainly(() => e.keys.remove(at.id));
  }
  e.changed();
  return view(db, e, { id: at.id });
}

export function notifyKey(db, input, actor, opts) {
  const i = given(input);
  const e = engineOf(db);
  const at = load(db).places.find((p) => p.id === i.id);
  if (!at) throw new UsageError('there is no such place on this board');
  const values = plainly(() => opened(e, at.kind, i.keys));
  if (!Object.keys(values).length) throw new UsageError('keys must name a key to save, or null to delete it');
  plainly(() => e.keys.put(at.id, at.kind, values, actorOf(actor, opts).at));
  update(db, (n) => { n.places.find((p) => p.id === at.id).failing = null; });
  e.changed();
  return view(db, e, { id: at.id });
}

/* The one verb that waits, for its send: a promise. */
export async function notifyTest(db, input) {
  const i = given(input);
  const e = engineOf(db);
  return i.id === 'popup' ? e.testPopup(i.pc) : e.test(i.id);
}

export function raiseAlert(db, input, actor, opts) {
  const i = given(input);
  if (i.event !== 'needs-you' && i.event !== 'depth') throw new UsageError('event must be needs-you or depth: the board raises every other one itself');
  const a = actorOf(actor, opts);
  const session = must(i.session || a.session, 'session names the thread that waits');
  const key = must(i.key, 'key names this one wait');
  const permission = i.permission === true;
  if (i.event === 'needs-you' && !permission && hasOpenQuestion(db, session)) return { raised: false, why: 'asked' };
  engineOf(db).raise({
    event: i.event, subject: 'wait:' + key, key, session, says: cut(i.says || '', SAYS_MAX), permission,
    ...(i.app === 'T3' || i.app === 'Claude' ? { app: i.app } : {}), ...(i.track ? { track: flat(i.track) } : {}), ...(i.project ? { project: flat(i.project) } : {}), ...(a.pc ? { pc: a.pc } : {}),
  });
  if (i.thread) setName(db, session, i.thread, a);
  return { raised: true };
}

export function settleAlert(db, input, actor, opts) {
  const i = given(input);
  const key = flat(i.key);
  const session = flat(i.session) || (key ? '' : actorOf(actor, opts).session || '');
  if (!key && !session) throw new UsageError('name the wait with key, or the thread with session');
  return { settled: engineOf(db).settle({ session, key }) };
}

function setName(db, session, name, a) {
  const n = cut(name, NAME_MAX);
  const had = db.stmt('SELECT name, pc FROM thread_names WHERE session = ?').get(session);
  if (!n || (had && had.name === n && (had.pc || null) === (a.pc || null))) return false;
  tx(db, () => db.stmt('INSERT INTO thread_names (session, name, pc, at) VALUES (?, ?, ?, ?) ON CONFLICT (session) DO UPDATE SET name = excluded.name, pc = excluded.pc, at = excluded.at')
    .run(session, n, a.pc || null, a.at));
  return !had || had.name !== n;
}

export function threadName(db, input, actor, opts) {
  const i = given(input);
  const a = actorOf(actor, opts);
  const session = must(i.session || a.session, 'session names the thread');
  const changed = setName(db, session, must(i.name, 'name is the thread\'s name'), a);
  if (changed) engineOf(db).named();
  return { changed };
}
