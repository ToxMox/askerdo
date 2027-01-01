/* The CLI's notify verbs on a board that sends: its places, with every key sealed on this PC before it leaves. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { boardKeysFile, keptBoardFile, keyEntry, kindsOf, rememberedIn } from './notify-keys.mjs';
import { keptBoard } from './board-notify.mjs';
import { KEYS_FILE, openKeys } from '../server/notify/keys.mjs';
import { fingerprint } from '../server/notify/seal.mjs';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const older = (e) => !!e && (e.status === 404 || /no verb named/i.test(String(e.message)));
const HELD = { off: 'notifications are switched off', quiet: 'the quiet hours are running' };

/* The board's view, or null where this PC still sends by itself: no board server, or one from before the verbs.
   A board that does not answer is an error once this PC knows it sends. */
export async function boardView({ url, root, call }) {
  if (!/^https?:/i.test(String(url || ''))) return null;
  try { return await call('notifyView', {}); } catch (e) {
    if (older(e) || !keptBoard(keptBoardFile(root), url)) return null;
    throw e;
  }
}

const placeLine = (p, events) => [p.id, p.name, p.kind, p.on ? 'on' : 'off', p.wait ? 'after ' + p.wait + ' min' : 'at once', 'events ' + events.join(', '),
  ...(p.needs.length ? ['NEEDS: ' + p.needs.join(', ')] : []), ...(p.failing ? ['PAUSED: ' + p.failing.reason] : [])].join('  ');

/* What was typed, apart: the place, its keys, its events. `enabled` is the word a PC's own place uses. */
function apart(view, kind, given) {
  const k = kindsOf(view).find((x) => x.kind === kind);
  if (!k) throw new Error('kind must be one of ' + view.kinds.map((x) => x.kind).join(', '));
  const { kind: _, enabled, events, when, ...rest } = given;
  if (when === 'away') throw new Error('a place has no away setting: give it a wait of 2, 5 or 15 minutes, and it is told only what you have not settled by then');
  const secret = new Set(k.fields.filter((f) => f.secret).map((f) => f.key));
  const split = (want) => Object.fromEntries(Object.entries(rest).filter(([key]) => secret.has(key) === want));
  return { place: { ...split(false), ...(enabled === undefined ? {} : { on: enabled }) }, keys: split(true), events };
}

/* One verb: { out, text }, or null for an id that is not the board's. `own` is this PC's list not yet on the board. */
export async function boardNotifyVerb({ verb, id, given, view, url, root, call, accept, own }) {
  const board = String(url).replace(/\/+$/, '');
  const entry = keyEntry({ board, remembered: rememberedIn(boardKeysFile(root)), call: (name, input) => call(name, name === 'notifyPlace' && events ? { ...input, events } : input) });
  let events;
  const sealing = async (fn) => {
    try { return await fn(); } catch (e) {
      if (!e.changed) throw e;
      throw new Error(e.message + ': it was ' + e.changed.was + ' and is ' + e.changed.now + '. If the board was moved or given a new unlocking key, run this again with --accept ' + e.changed.now);
    }
  };
  if (verb === 'notify list') {
    const mine = await own();
    const places = view.places.map((p) => ({ ...p, events: view.ticks[p.id] || [] }));
    const held = view.held === 'paused' ? ('notifications are paused ' + view.pause.label).trim() : HELD[view.held] || '';
    const lines = [...places.map((p) => placeLine(p, p.events)), places.length ? '' : 'the board has no places: notifications reach the popups on your computers alone',
      held ? 'nothing is sent right now: ' + held + ' (notify test still sends)' : '',
      ...mine.map((d) => [d.id, d.name, d.kind, 'on this PC alone'].join('  ')), mine.length ? 'the notifications page on the board moves those there' : ''];
    return { out: { destinations: places, own: mine, held: view.held }, text: lines.filter(Boolean).join('\n') };
  }
  if (verb === 'notify add') {
    const t = apart(view, given.kind, given);
    events = t.events;
    const r = await sealing(() => entry.add({ place: { ...t.place, kind: given.kind }, keys: t.keys, accept }));
    return { out: { id: r.id }, text: 'added ' + r.id };
  }
  const at = view.places.find((p) => p.id === id);
  if (!at) return null;
  if (verb === 'notify set') {
    if (given.kind !== undefined && given.kind !== at.kind) throw new Error('a place keeps its kind');
    const t = apart(view, at.kind, given);
    if (t.events !== undefined && !(Array.isArray(t.events) && t.events.every((e) => view.events.some((x) => x.key === e)))) throw new Error('events must be a list of ' + view.events.map((e) => e.key).join(', '));
    const cleared = Object.keys(t.keys).filter((k) => t.keys[k] === null);
    const typed = Object.fromEntries(Object.entries(t.keys).filter(([, v]) => (isObj(v) ? Object.keys(v).length : v !== null && String(v).trim())));
    if (Object.keys(t.place).length) await call('notifyPlace', { op: 'set', id, place: t.place });
    if (Object.keys(typed).length) await sealing(() => entry.replace({ id, keys: typed, accept }));
    if (cleared.length) await call('notifyKey', { id, keys: Object.fromEntries(cleared.map((k) => [k, null])) });
    if (t.events) await call('notifySet', { ticks: { [id]: Object.fromEntries(view.events.map((e) => [e.key, t.events.includes(e.key)])) } });
    return { out: { id }, text: 'changed ' + id };
  }
  if (verb === 'notify remove') {
    await call('notifyPlace', { op: 'remove', id });
    return { out: { id }, text: 'removed ' + id };
  }
  const r = await call('notifyTest', { id }, { timeoutMs: 60000 });
  if (!r.ok) throw new Error(r.why || 'the test was not sent');
  return { out: { id, ok: true }, text: 'the test was sent to ' + id };
}

/* A moved board's keys, out of the old board's own files and sealed for the new one: { moved, left } places. */
export async function sendKeys({ from, url, root, call }) {
  const dir = join(from.dir, 'private');
  if (!existsSync(join(dir, KEYS_FILE))) return { moved: 0, left: 0 };
  const view = await call('notifyView', {});
  const { publicKey, problem } = view.sealing;
  if (!publicKey) throw new Error('the new board cannot keep a key now' + (problem ? ': ' + problem : ''));
  const board = String(url).replace(/\/+$/, '');
  const known = rememberedIn(boardKeysFile(root));
  const now = fingerprint(publicKey);
  if (known.get(board) && known.get(board) !== now) throw new Error("the new board's own key is not the one this PC knows");
  const sealed = openKeys({ dir, file: existsSync(from.file) ? from.file : '' }).sealedFor(publicKey);
  if (Object.keys(sealed).length) known.set(board, now);
  const out = { moved: 0, left: 0 };
  for (const p of view.places) {
    if (!sealed[p.id]) { if (p.needs.length) out.left += 1; continue; }
    try { await call('notifyKey', { id: p.id, keys: sealed[p.id] }); out.moved += 1; } catch { out.left += 1; }
  }
  return out;
}
