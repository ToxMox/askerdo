/* A notification key on its way from this PC to the board: sealed here for the board's public key,
   which this PC remembers from the first key it seals. A changed one is refused until the user says it is right. */
import { createHmac } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { kindOf, secretKeys } from '../server/notify/kinds.mjs';
import { fingerprint, seal } from '../server/notify/seal.mjs';

export class KeyEntryError extends Error {
  constructor(message, data) { super(message); Object.assign(this, data); }
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/* Beside this PC's own notify.json: the boards whose key it knows, and the last settings its board sent. */
export const boardKeysFile = (root) => join(root, 'board', 'notify-board-keys.json');
export const keptBoardFile = (root) => join(root, 'board', 'notify-board.json');

/* The boards this PC sealed a key for, by address: { <address>: <fingerprint> } in one small file. */
export function rememberedIn(file) {
  const all = () => { try { const v = JSON.parse(readFileSync(file, 'utf8')); return isObj(v) ? v : {}; } catch { return {}; } };
  return {
    get: (board) => (typeof all()[board] === 'string' ? all()[board] : ''),
    set(board, print) {
      mkdirSync(dirname(file), { recursive: true });
      const tmp = file + '.tmp-' + process.pid;
      writeFileSync(tmp, JSON.stringify({ ...all(), [board]: print }, null, 2) + '\n');
      renameSync(tmp, file);
    },
  };
}

/* The board's kinds of place with this PC's own word on what is a key: an answer altered on its way could
   call one plain, and it would leave here unsealed. */
export const kindsOf = (view) => view.kinds.map((k) => {
  const own = kindOf(k.kind) ? secretKeys(k.kind) : [];
  return { ...k, fields: k.fields.map((f) => (own.includes(f.key) ? { ...f, secret: true } : f)) };
});

/* { board, remembered, call }: the board's address, rememberedIn(file), and call(verb, input) as this PC. */
export function keyEntry({ board, remembered, call }) {
  /* { <field>: sealed } for what was typed; an empty field is left out */
  function sealAll(view, kind, typed, accept) {
    const k = kindsOf(view).find((x) => x.kind === kind);
    if (!k) throw new KeyEntryError('the board knows no such kind of place');
    const fields = k.fields.filter((f) => f.secret);
    const values = {};
    for (const [key, v] of Object.entries(isObj(typed) ? typed : {})) {
      if (!fields.some((f) => f.key === key)) throw new KeyEntryError('a ' + k.label + ' place has no such key');
      const clean = isObj(v) ? v : String(v ?? '').trim();
      if (isObj(clean) ? Object.keys(clean).length : clean) values[key] = clean;
    }
    const { publicKey, problem } = view.sealing || {};
    if (!publicKey) throw new KeyEntryError('the board cannot keep a key now' + (problem ? ': ' + problem : ''));
    const now = fingerprint(publicKey);
    const was = remembered.get(board);
    if (was && was !== now && accept !== now) throw new KeyEntryError('the board\'s own key is not the one this PC knows', { changed: { was, now } });
    const sealed = Object.fromEntries(Object.entries(values).map(([key, v]) => [key, seal(publicKey, kind, key, v)]));
    if (Object.keys(sealed).length && was !== now) remembered.set(board, now);
    return { fields, sealed };
  }

  return {
    /* what the page draws: no key is ever in the board's view */
    async view() {
      const v = await call('notifyView', {});
      return { kinds: kindsOf(v), places: v.places.map(({ id, kind, name, keys }) => ({ id, kind, name, keys })), problem: (v.sealing && v.sealing.problem) || '' };
    },
    /* A new place with its keys: { id }. */
    async add({ place, keys, accept }) {
      const v = await call('notifyView', {});
      const p = isObj(place) ? place : {};
      const { fields, sealed } = sealAll(v, p.kind, keys, accept);
      const missing = fields.find((f) => f.required && !sealed[f.key]);
      if (missing) throw new KeyEntryError(missing.label + ' is required');
      return { id: (await call('notifyPlace', { op: 'add', place: p, keys: sealed })).id };
    },
    /* New keys for a place the board has: { id }; a field left empty keeps its stored one. */
    async replace({ id, keys, accept }) {
      const v = await call('notifyView', {});
      const at = v.places.find((p) => p.id === id);
      if (!at) throw new KeyEntryError('that place is no longer on the board');
      const { sealed } = sealAll(v, at.kind, keys, accept);
      if (!Object.keys(sealed).length) throw new KeyEntryError('type the new key first');
      await call('notifyKey', { id, keys: sealed });
      return { id };
    },
  };
}

/* What the board's page is handed to open this PC's page for keys: it opens /keys/<key>/ and nothing else.
   The server's secret also opens the command line, and a board on plain http can be altered on its way. */
export const keysPageKey = (secret) => createHmac('sha256', String(secret)).update('askerdo keys page').digest('hex').slice(0, 32);

/* The page's two routes, `api` (the keys) and `api/pc` (the editor commands): { status, body }, or null for
   any other path. A write must come from the page itself, or the board's page could vouch for a changed key. */
export function keysRoutes({ entry, pc, saveEditor }) {
  return async ({ method, path, origin, host, body }) => {
    if (path !== 'api' && path !== 'api/pc') return null;
    if (method !== 'GET' && (method !== 'POST' || !host || origin !== 'http://' + host)) return { status: 403, body: { error: 'only this PC\'s own page can do that' } };
    const b = isObj(body) ? body : {};
    try {
      if (path === 'api/pc') return { status: 200, body: method === 'GET' ? await pc() : await saveEditor(isObj(b.editor) ? b.editor : {}) };
      if (method === 'GET') return { status: 200, body: await entry.view() };
      if (b.op !== 'add' && b.op !== 'replace') return { status: 400, body: { error: 'op must be add or replace' } };
      return { status: 200, body: await entry[b.op](b) };
    } catch (e) {
      return { status: 400, body: { error: e.message, ...(e.changed ? { changed: e.changed } : {}) } };
    }
  };
}
