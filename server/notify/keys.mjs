/* The places' keys: one file beside the database, each value sealed on its own, and the unlocking key that
   opens them, kept elsewhere wherever there is an elsewhere. Nothing here logs, and no error holds a value. */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureNotifyKey } from '../notify-key.mjs';
import { fingerprint, pairFrom, seal, unseal } from './seal.mjs';

export const KEYS_FILE = 'notify-keys.json';
export const MADE_FILE = 'notify-unlock-key';

export class KeysError extends Error {}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/* 32 bytes in base64, or null. */
function unlockOf(text) {
  const s = String(text ?? '').trim();
  const b = /^[A-Za-z0-9+/_-]{43}=?$/.test(s) ? Buffer.from(s, 'base64') : null;
  return b && b.length === 32 ? b : null;
}

/* What the unlocking key makes: one key at rest, one for comparing, the pair the PCs seal for. */
function ringOf(unlock) {
  const part = (what) => Buffer.from(hkdfSync('sha256', unlock, Buffer.alloc(0), 'askerdo notify ' + what, 32));
  return { id: createHash('sha256').update(part('name')).digest('hex').slice(0, 12), rest: part('at rest'), mark: part('compare'), pair: pairFrom(part('pair')) };
}

const aad = (id, field) => Buffer.from(id + '.' + field, 'utf8');

function lock(ring, id, field, value, at) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', ring.rest, iv);
  c.setAAD(aad(id, field));
  const text = JSON.stringify(value);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return { key: ring.id, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64'), at,
    mark: createHmac('sha256', ring.mark).update(field + '\n' + text).digest('base64') };
}

function unlockValue(ring, id, field, e) {
  if (!isObj(e) || e.key !== ring.id) return undefined;
  try {
    const d = createDecipheriv('aes-256-gcm', ring.rest, Buffer.from(e.iv, 'base64'), { authTagLength: 16 });
    d.setAAD(aad(id, field));
    d.setAuthTag(Buffer.from(e.tag, 'base64'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(e.data, 'base64')), d.final()]).toString('utf8'));
  } catch { return undefined; }
}

/* openKeys({ dir, file, setting }): `dir` is the board's private folder, null to keep everything in memory;
   `file` and `setting` are ASKERDO_NOTIFY_KEY_FILE and ASKERDO_NOTIFY_KEY. */
export function openKeys({ dir = null, file = '', setting = '' } = {}) {
  const path = dir ? join(dir, KEYS_FILE) : null;
  const made = dir ? join(dir, MADE_FILE) : null;
  let problem = '';
  let where = dir ? 'made' : 'memory';
  let ring = null;
  let broken = false;

  const named = String(file || '').trim();
  if (named) {
    let text = null;
    try { text = readFileSync(named, 'utf8'); } catch (e) { problem = 'ASKERDO_NOTIFY_KEY_FILE names a file the board cannot read (' + ((e && e.code) || 'error') + ')'; }
    const u = text === null ? null : unlockOf(text);
    if (u) { ring = ringOf(u); where = 'file'; } else if (text !== null) problem = 'the file ASKERDO_NOTIFY_KEY_FILE names does not hold 32 bytes in base64';
  }
  if (!ring && String(setting || '').trim()) {
    const u = unlockOf(setting);
    if (u) { ring = ringOf(u); where = 'setting'; } else problem = problem || 'ASKERDO_NOTIFY_KEY is not 32 bytes in base64';
  }

  let places = {};
  if (path && existsSync(path)) {
    try {
      const f = JSON.parse(readFileSync(path, 'utf8'));
      if (!isObj(f) || !isObj(f.places)) throw new Error('shape');
      places = f.places;
    } catch { broken = true; problem = problem || 'the file the keys are in cannot be read, so each key must be entered again'; }
  }

  /* whole or not at all; a file that did not read is set aside first, never written over */
  function write(next) {
    if (path) {
      const tmp = path + '.tmp-' + process.pid;
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        if (broken) copyFileSync(path, path + '.unread');
        writeFileSync(tmp, JSON.stringify({ v: 1, places: next }, null, 2) + '\n', { mode: 0o600 });
        renameSync(tmp, path);
      } catch (e) {
        rmSync(tmp, { force: true });
        throw new KeysError('the file the keys are in could not be written (' + ((e && e.code) || 'error') + ')');
      }
      broken = false;
    }
    places = next;
  }

  const madeRing = () => {
    let u = null;
    try { u = unlockOf(readFileSync(made, 'utf8')); } catch {}
    return u ? ringOf(u) : null;
  };

  /* A setting came after keys were saved under the board's own file: they are sealed again and that file goes,
     unless one of its keys did not make it across. */
  if (ring && made && existsSync(made)) {
    const old = madeRing();
    const next = structuredClone(places);
    let left = 0;
    let moved = 0;
    for (const [id, p] of Object.entries(next)) {
      for (const [field, e] of Object.entries((isObj(p) && isObj(p.keys) && p.keys) || {})) {
        if (!old || !isObj(e) || e.key !== old.id) continue;
        const v = unlockValue(old, id, field, e);
        if (v === undefined) { left += 1; continue; }
        p.keys[field] = lock(ring, id, field, v, e.at);
        moved += 1;
      }
    }
    try {
      if (moved) write(next);
      if (!left && !broken) rmSync(made, { force: true });
    } catch (e) { problem = problem || e.message; }
  }

  /* The board makes its own only once it is needed, so a setting added before any key leaves nothing behind. */
  function opened() {
    if (ring) return ring;
    if (!made) return (ring = ringOf(randomBytes(32)));
    ring = madeRing();
    if (ring) return ring;
    try {
      /* one that is there and is no key is set aside: what it sealed is lost either way */
      if (existsSync(made) && readFileSync(made, 'utf8').trim()) renameSync(made, made + '.unread');
      ensureNotifyKey(made);
      ring = madeRing();
    } catch (e) { throw new KeysError('the board could not make its unlocking key (' + ((e && e.code) || 'error') + ')'); }
    if (!ring) throw new KeysError('the board could not read the unlocking key it made');
    return ring;
  }

  const keysOf = (id) => (Object.hasOwn(places, id) && isObj(places[id]) && isObj(places[id].keys) ? places[id].keys : {});
  const openOne = (id, field) => (keysOf(id)[field] ? unlockValue(opened(), id, field, keysOf(id)[field]) : undefined);

  return {
    get where() { return where; },
    get problem() { return problem; },
    /* the weaker place: a copy of the whole data folder holds both files */
    get weak() { return where === 'made'; },
    get publicKey() { return opened().pair.publicKey; },
    get fingerprint() { return fingerprint(opened().pair.publicKey); },
    unseal: (kind, field, sealed) => unseal(opened().pair, kind, field, sealed),

    /* `values` is field to value, null to delete one. */
    put(id, kind, values, at) {
      const r = opened();
      const keys = { ...keysOf(id) };
      for (const [field, v] of Object.entries(values)) {
        if (v === null) delete keys[field]; else keys[field] = lock(r, id, field, v, at);
      }
      write({ ...places, [id]: { kind, keys } });
    },
    remove(id) {
      if (!Object.hasOwn(places, id)) return;
      const next = { ...places };
      delete next[id];
      write(next);
    },
    /* What a view says of one: set, the day, and whether it must be entered again. */
    state(id, field) {
      const e = keysOf(id)[field];
      if (!e) return { set: false, at: '', again: false };
      return { set: true, at: String(e.at || '').slice(0, 10), again: openOne(id, field) === undefined };
    },
    open: openOne,
    /* The same key, told by its keyed hash. */
    same(id, field, value) {
      const e = keysOf(id)[field];
      return !!e && e.key === opened().id && e.mark === createHmac('sha256', ring.mark).update(field + '\n' + JSON.stringify(value)).digest('base64');
    },
    /* Every key that opens, sealed for another board: a move's own, on the machine that holds the files. */
    sealedFor(publicKey) {
      const out = {};
      for (const [id, p] of Object.entries(places)) {
        for (const field of Object.keys(keysOf(id))) {
          const v = openOne(id, field);
          if (v !== undefined) (out[id] ||= {})[field] = seal(publicKey, p.kind, field, v);
        }
      }
      return out;
    },
  };
}
