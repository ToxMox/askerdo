/* the Claude desktop app's interface font, read only from its Local Storage, a Chromium leveldb: the newest
   record of persisted.interface-font across the write-ahead logs and the tables (Snappy blocks undone here), as
   the app's own values (anthropic, system, dyslexic, atkinson; default is the desktop app's System face). */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const KEY = Buffer.from('\x00\x01persisted.interface-font', 'latin1');
export const APP_FONTS = ['anthropic', 'system', 'dyslexic', 'atkinson'];

/* the leveldb folders the app may keep, the packaged app's redirected copy first */
export function storageDirs(env = process.env) {
  const out = [];
  if (env.LOCALAPPDATA) out.push(join(env.LOCALAPPDATA, 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude', 'Local Storage', 'leveldb'));
  if (env.APPDATA) out.push(join(env.APPDATA, 'Claude', 'Local Storage', 'leveldb'));
  if (env.HOME && process.platform === 'darwin') out.push(join(env.HOME, 'Library', 'Application Support', 'Claude', 'Local Storage', 'leveldb'));
  return out;
}

function varint(b, at) {
  let v = 0, mul = 1, i = at.i;
  for (;;) {
    if (i >= b.length) throw new Error('a varint runs past its block');
    const x = b[i++];
    v += (x & 127) * mul;
    if (x < 128) break;
    mul *= 128;
  }
  at.i = i;
  return v;
}

/* raw Snappy, the block compression leveldb tables use */
export function unsnappy(b) {
  const at = { i: 0 };
  const out = Buffer.alloc(varint(b, at));
  let o = 0, i = at.i;
  while (i < b.length) {
    const tag = b[i++], t = tag & 3;
    if (t === 0) {
      let len = tag >> 2;
      if (len >= 60) { const n = len - 59; len = 0; for (let k = 0; k < n; k++) len += b[i + k] * 256 ** k; i += n; }
      len += 1;
      b.copy(out, o, i, i + len);
      i += len; o += len;
      continue;
    }
    let len, off;
    if (t === 1) { len = ((tag >> 2) & 7) + 4; off = ((tag >> 5) << 8) | b[i++]; }
    else if (t === 2) { len = (tag >> 2) + 1; off = b.readUInt16LE(i); i += 2; }
    else { len = (tag >> 2) + 1; off = b.readUInt32LE(i); i += 4; }
    if (!off || off > o) throw new Error('a Snappy copy reaches before its block');
    for (let k = 0; k < len; k++, o++) out[o] = out[o - off];
  }
  return out;
}

/* each record whose user key ends in KEY: { seq, value or null for a deletion } */
const hit = (key) => key.length >= KEY.length && key.subarray(key.length - KEY.length).equals(KEY);

function blockEntries(block, found) {
  const restarts = block.readUInt32LE(block.length - 4);
  const end = block.length - 4 * (restarts + 1);
  let key = Buffer.alloc(0);
  const at = { i: 0 };
  while (at.i < end) {
    const shared = varint(block, at), own = varint(block, at), vlen = varint(block, at);
    key = Buffer.concat([key.subarray(0, shared), block.subarray(at.i, at.i + own)]);
    at.i += own;
    const value = block.subarray(at.i, at.i + vlen);
    at.i += vlen;
    if (key.length >= 8 && hit(key.subarray(0, key.length - 8))) {
      const tail = key.subarray(key.length - 8);
      found.push({ seq: Number(tail.readBigUInt64LE(0) >> 8n), value: tail[0] === 1 ? Buffer.from(value) : null });
    }
  }
}

function blockAt(file, off, size) {
  const raw = file.subarray(off, off + size);
  const type = file[off + size];
  return type === 1 ? unsnappy(raw) : type === 0 ? raw : (() => { throw new Error('an unknown block compression ' + type); })();
}

export function tableRecords(file, found = []) {
  if (file.length < 48) throw new Error('a table shorter than its footer');
  const foot = file.subarray(file.length - 48);
  const at = { i: 0 };
  varint(foot, at); varint(foot, at);
  const ioff = varint(foot, at), isize = varint(foot, at);
  const index = blockAt(file, ioff, isize);
  const restarts = index.readUInt32LE(index.length - 4);
  const end = index.length - 4 * (restarts + 1);
  let key = Buffer.alloc(0);
  const p = { i: 0 };
  while (p.i < end) {
    const shared = varint(index, p), own = varint(index, p), vlen = varint(index, p);
    key = Buffer.concat([key.subarray(0, shared), index.subarray(p.i, p.i + own)]);
    p.i += own;
    const h = { i: p.i };
    const off = varint(index, h), size = varint(index, h);
    p.i += vlen;
    blockEntries(blockAt(file, off, size), found);
  }
  return found;
}

/* the log's records (32 KiB blocks, a 7 byte head each) joined into write batches */
export function logRecords(file, found = []) {
  const batches = [];
  let part = [];
  for (let block = 0; block < file.length; block += 32768) {
    let i = block;
    const stop = Math.min(block + 32768, file.length);
    while (i + 7 <= stop) {
      const len = file.readUInt16LE(i + 4), type = file[i + 6];
      if (!type && !len) break;
      const data = file.subarray(i + 7, i + 7 + len);
      i += 7 + len;
      if (type === 1) batches.push(data);
      else if (type === 2) part = [data];
      else if (type === 3) part.push(data);
      else if (type === 4) { part.push(data); batches.push(Buffer.concat(part)); part = []; }
    }
  }
  for (const b of batches) {
    if (b.length < 12) continue;
    const seq = Number(b.readBigUInt64LE(0)), count = b.readUInt32LE(8);
    const at = { i: 12 };
    for (let n = 0; n < count && at.i < b.length; n++) {
      const tag = b[at.i++];
      const klen = varint(b, at);
      const key = b.subarray(at.i, at.i + klen);
      at.i += klen;
      let value = null;
      if (tag === 1) { const vlen = varint(b, at); value = Buffer.from(b.subarray(at.i, at.i + vlen)); at.i += vlen; }
      if (hit(key)) found.push({ seq: seq + n, value });
    }
  }
  return found;
}

/* a Local Storage value: a 1 byte marker, then Latin-1 (1) or UTF-16 (0) */
const valueText = (v) => (v[0] === 1 ? v.subarray(1).toString('latin1') : v.subarray(1).toString('utf16le'));

/* The app's font in the folder: one of APP_FONTS, or an Error saying why not */
export function fontIn(dir, read = readFileSync, list = readdirSync) {
  const names = list(dir).filter((n) => /\.(log|ldb)$/.test(n));
  if (!names.length) throw new Error('its Local Storage holds no tables');
  const found = [];
  for (const n of names) {
    let b;
    /* compaction may remove a table between the listing and its read: what is left still answers */
    try { b = read(join(dir, n)); } catch { continue; }
    if (n.endsWith('.log')) logRecords(b, found);
    else tableRecords(b, found);
  }
  const last = found.sort((a, b) => b.seq - a.seq)[0];
  if (!last || !last.value) throw new Error('its Local Storage holds no font setting');
  const v = valueText(last.value);
  if (v === 'default') return 'system';
  if (!APP_FONTS.includes(v)) throw new Error('its font setting is one this build does not know (' + v.slice(0, 24) + ')');
  return v;
}

/* the font from the folder of the app's Local Storage written last: a PC that moved between the packaged app and the plain
   one keeps the other's folder, whose stale font would set every fit and picture press in the wrong cell */
export function readAppFont(env = process.env, io = {}) {
  const has = io.exists || existsSync, list = io.list || readdirSync, stat = io.stat || statSync;
  const written = (d) => {
    try { return Math.max(0, ...list(d).filter((n) => /\.(log|ldb)$/.test(n)).map((n) => stat(join(d, n)).mtimeMs)); } catch { return 0; }
  };
  const dirs = storageDirs(env).filter((d) => has(d));
  if (!dirs.length) throw new Error('the app keeps no Local Storage here');
  const dir = dirs.map((d) => ({ d, at: written(d) })).sort((a, b) => b.at - a.at)[0].d;
  return fontIn(dir, io.read, io.list);
}
