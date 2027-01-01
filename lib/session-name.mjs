/* A Claude session's name as its list shows it: the last title line of its transcript. A T3 thread's name is the
   connector's to tell. Each look reads only what the file gained since the one before. */
import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { transcriptsDir } from './sweep.mjs';

const SESSION = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
const TITLE = '{"type":"custom-title"';
const CHUNK = 1 << 20;
const KEEP = 200;

export function createSessionNames({ dir = transcriptsDir() } = {}) {
  const seen = new Map();

  async function find(session) {
    let folders = [];
    try { folders = await readdir(dir); } catch { return ''; }
    const hits = await Promise.all(folders.map((f) => {
      const file = join(dir, f, session + '.jsonl');
      return stat(file).then((s) => ({ file, at: s.mtimeMs }), () => null);
    }));
    const hit = hits.filter(Boolean).sort((a, b) => b.at - a.at)[0];
    return hit ? hit.file : '';
  }

  async function read(s) {
    const size = (await stat(s.file)).size;
    if (size < s.at) Object.assign(s, { at: 0, name: '' });
    if (size === s.at) return;
    const fh = await open(s.file, 'r');
    try {
      let rest = Buffer.alloc(0);
      let at = s.at;
      while (at < size) {
        const b = Buffer.alloc(Math.min(CHUNK, size - at));
        const { bytesRead } = await fh.read(b, 0, b.length, at);
        if (!bytesRead) break;
        at += bytesRead;
        rest = Buffer.concat([rest, b.subarray(0, bytesRead)]);
        let from = 0;
        for (let end = rest.indexOf(10); end >= 0; end = rest.indexOf(10, from)) {
          if (rest.toString('utf8', from, from + TITLE.length) === TITLE) {
            try { s.name = String(JSON.parse(rest.toString('utf8', from, end)).customTitle || ''); } catch {}
          }
          from = end + 1;
        }
        /* a line still being written is read again next time */
        rest = rest.subarray(from);
        s.at = at - rest.length;
      }
    } finally { await fh.close(); }
  }

  /* '' where no name is known */
  return async function nameOf(session) {
    if (!SESSION.test(String(session || ''))) return '';
    let s = seen.get(session);
    if (!s) {
      const file = await find(session);
      if (!file) return '';
      s = { file, at: 0, name: '', busy: null };
      seen.set(session, s);
      if (seen.size > KEEP) seen.delete(seen.keys().next().value);
    }
    s.busy ||= read(s).catch(() => { seen.delete(session); }).finally(() => { s.busy = null; });
    await s.busy;
    return s.name;
  };
}
