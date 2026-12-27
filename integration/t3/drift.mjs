// The Claude pane's drift line (scripts/drift.mjs) for a paired T3 owner, from the rules read the panel already
// makes. Only counts leave this module: no path, file name, rule name or rule text reaches the renderer.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { driftOf } from '../../lib/mod-core.mjs';
import { deletedLogArgs } from '../../lib/node-helpers.mjs';
import { rulesBlock } from '../../server/verbs/profile-rules.mjs';

const DOCS = ['CLAUDE.md', 'AGENTS.md'];
// A poll waits this long for a changed project's check, then keeps the last answer until it lands.
const WAIT_MS = 1200;

export const localFiles = {
  read: file => { try { return readFileSync(file, 'utf8'); } catch { return null; } },
  exists: file => existsSync(file),
  stamp: file => { try { const s = statSync(file); return s.size + ':' + s.mtimeMs; } catch { return '-'; } },
  // A path git never held is no gone file. Git not answering keeps the finding, as on Claude.
  deleted: (root, path) => new Promise(done => execFile('git', deletedLogArgs(path), { cwd: root, windowsHide: true, timeout: 3000 },
    (error, out) => done(Boolean(error) || Boolean(String(out).trim())))),
};

// The panel's counts for one finding, or undefined when nothing is off or doctor.drift is off.
export function driftCounts(result) {
  if (!result) return undefined;
  const missing = new Set(result.dead.map(d => d.path.replace(/\/+$/, ''))).size;
  const long = result.long.length;
  return missing || long ? { missing: Math.min(missing, 999), long: Math.min(long, 999) } : undefined;
}

export function createDriftRead({ fs = localFiles, wait = WAIT_MS } = {}) {
  let last, watch = [], pending;
  let tail = Promise.resolve();
  function scan(dir, rules) {
    const docs = DOCS.map(file => ({ file, text: fs.read(join(dir, file)) })).filter(d => d.text != null);
    const seen = new Map();
    // Watch every path the shared check used, including ones that exist today.
    const safe = path => !path.split(/[\\/]/).includes('..');
    const exists = path => {
      if (!safe(path)) return true;
      if (!seen.has(path)) seen.set(path, fs.exists(join(dir, path)));
      return seen.get(path);
    };
    const result = driftOf({ rules, docs, exists, map: null });
    watch = [...seen.keys()];
    return result;
  }
  async function confirmed(dir, result, snapshot) {
    if (!result?.dead.length) return driftCounts(result);
    const paths = [...new Set(result.dead.map(d => d.path.replace(/\/+$/, '')))].slice(0, 40);
    const gone = new Set();
    // Limit concurrent Git processes when one document cites many missing paths.
    for (let i = 0; i < paths.length; i += 2) {
      if (pending !== snapshot) return;
      await Promise.all(paths.slice(i, i + 2).map(async p => { if (await fs.deleted(dir, p)) gone.add(p); }));
    }
    return driftCounts({ ...result, dead: result.dead.filter(d => gone.has(d.path.replace(/\/+$/, ''))) });
  }
  // eff: the owner's resolveSession result for this exact project and track, already checked by the caller.
  return async function read(dir, eff) {
    if (typeof dir !== 'string' || !dir || !eff?.settings) return undefined;
    if (eff.settings['doctor.drift']?.value === false) { last = pending = undefined; watch = []; return undefined; }
    const rules = rulesBlock(eff).rows.map(({ rule, text, source }) => ({ rule, text, source }));
    // Only a few stats per poll; the files and git are read again only when something they depend on moved.
    const keyOf = () => createHash('sha256').update(JSON.stringify([dir, rules,
      [...DOCS, ...watch].map(f => f + ':' + fs.stamp(join(dir, f.replace(/\/+$/, ''))))])).digest('hex');
    const key = keyOf();
    if (last?.key === key) { pending = undefined; return last.counts; }
    if (pending?.key !== key) {
      const result = scan(dir, rules);
      // Remember the stamps before Git runs, so a repair during the lookup invalidates the snapshot.
      const snapshot = { key: keyOf() };
      pending = snapshot;
      // Let the current pair of Git calls finish, skipping any superseded scans.
      snapshot.read = tail.then(() => confirmed(dir, result, snapshot)).then(counts => {
        if (pending !== snapshot) return;
        last = { key: snapshot.key, counts };
        return counts;
      }).finally(() => { if (pending === snapshot) pending = undefined; });
      tail = snapshot.read.catch(() => {});
    }
    let timer;
    const late = new Promise(done => { timer = setTimeout(done, wait, last?.counts); });
    try { return await Promise.race([pending.read, late]); }
    finally { clearTimeout(timer); }
  };
}
