/* Which test files need no run: each pass is kept under the content of all the run read (scripts/reads.cjs
 * writes that down), so it holds in every worktree of this PC until one of those things changes. A key holds
 * content and names, never a date or a full path. A file with no such record runs.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { release } from 'node:os';
import { dirname, join, posix, relative, resolve } from 'node:path';

const KEEP = 6;
const KEEP_DAYS = 14;
/* a record longer than this read most of the repo, which every commit changes */
const LONG = 2000;
/* what the runner sets for each run, and what only a shell reads; PATH counts as its set of folders */
const SET = /^(HOME|USERPROFILE|TMP|TEMP|TMPDIR|PATH|PATHEXT|NODE_OPTIONS|GIT_ALLOW_PROTOCOL|PWD|OLDPWD|SHLVL|_|ASKERDO_R(EADS|UN)_.*)$/i;
/* the folders Git Bash puts in front of a PATH, which PowerShell's has not */
const SHELL = /[\\/]git[\\/](.*[\\/])?(bin|cmd|core_perl|vendor_perl)$|^[a-z]:\\users\\[^\\]+\\bin$/;
const RUNNER = ['scripts/run-tests.mjs', 'scripts/whole-suite.mjs', 'scripts/reads.cjs', 'scripts/passed.mjs'];

const sha = (...parts) => { const h = createHash('sha1'); for (const p of parts) h.update(p); return h.digest('hex'); };
/* git's own id of a file's bytes, so a file git says is unchanged needs no reading */
const blob = (bytes) => sha('blob ' + bytes.length + '\0', bytes);
export const recordName = (file) => sha(resolve(file));

/* The repo's content as it is on disk now, or null where git cannot list it. */
export function contentOf(repo, env = process.env) {
  const git = (...args) => { const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 }); return r.status === 0 ? r.stdout : null; };
  const held = git('ls-files', '-s', '-z'), loose = git('ls-files', '-m', '-o', '--exclude-standard', '-z');
  if (held === null || loose === null) return null;
  const ids = new Map();
  for (const row of held.split('\0')) { const m = /^\d+ ([0-9a-f]+) \d\t(.*)$/s.exec(row); if (m) ids.set(m[2], m[1]); }
  const fresh = new Map(), words = new Map();
  const read = (p) => {
    if (fresh.has(p)) return fresh.get(p);
    let id;
    try { id = blob(readFileSync(join(repo, p))); } catch (e) { id = e.code === 'EISDIR' ? 'folder' : 'absent'; }
    fresh.set(p, id);
    return id;
  };
  for (const p of loose.split('\0')) if (p) { ids.delete(p); if (read(p) !== 'absent') ids.set(p, read(p)); }
  const names = [...ids.keys()].sort();
  const under = (dir) => (dir === '.' ? names : names.filter((n) => n.startsWith(dir + '/')));
  const trees = new Map();
  const tree = (dir) => { if (!trees.has(dir)) trees.set(dir, sha(under(dir).map((n) => n + ' ' + ids.get(n) + '\n').join(''))); return trees.get(dir); };
  let urls;
  const remotes = () => (urls ??= sha(git('config', '--get-regexp', '^remote\\..*\\.url$') ?? ''));
  const list = (dir) => { try { return sha(readdirSync(join(repo, dir)).sort().join('\n')); } catch { return 'absent'; } };
  /* Windows reads a name in any case, and each shell writes it in its own */
  const said = Object.entries(env).filter(([k, v]) => !SET.test(k) && v !== undefined).map(([k, v]) => [k.toUpperCase(), v]).sort(([a], [b]) => (a < b ? -1 : 1));
  /* a variable's name as code writes one: in capitals, with a capital inside, or after env; "shell" in a sentence is none */
  const wordsOf = (p) => {
    if (!words.has(p)) {
      let text = '';
      try { text = readFileSync(join(repo, p), 'latin1'); } catch { /* a folder, or gone */ }
      words.set(p, new Set((text.match(/\b(?:[A-Z_][A-Z0-9_]{2,}|[A-Za-z]*[a-z][A-Z][A-Za-z]*)\b|(?<=\benv(?:\.|\?\.|\[['"]))\w+/g) || []).map((w) => w.toUpperCase())));
    }
    return words.get(p);
  };
  const path = Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? '';
  const folders = [...new Set(path.toLowerCase().split(process.platform === 'win32' ? ';' : ':').map((d) => d.replace(/[\\/]+$/, '')))].filter((d) => d && !SHELL.test(d)).sort();
  const base = sha([process.version, process.platform, process.arch, release(), git('version'), ...folders,
    ...RUNNER.map((p) => ids.get(p)), ...names.filter((n) => /(^|\/)(package(-lock)?\.json|[^/]*lock\.yaml)$/.test(n)).map((n) => n + ids.get(n))].join('\n'));
  /* the key of a run that read these: their content, and the environment values whose names they hold */
  const key = (lines, extra = '') => {
    const parts = lines.map((l) => {
      const kind = l[0], p = l.slice(2);
      return l + ' ' + (kind === 'f' ? ids.get(p) ?? read(p) : kind === 'g' ? remotes() : kind === 'd' ? list(p) : tree(kind === 'w' ? '.' : p));
    });
    const code = lines.filter((l) => l[0] === 'f').map((l) => l.slice(2));
    if (lines.some((l) => l[0] === 'w')) code.push(...names.filter((n) => n.endsWith('.ps1')));
    const vars = said.filter(([k]) => code.some((p) => wordsOf(p).has(k)));
    return sha([base, extra, ...parts, ...vars.map(([k, v]) => k + '=' + v)].join('\n'));
  };
  return { key, under, ids };
}

/* The store: one folder per test file, one file per pass, named by its key. */
export function passes(store) {
  const folder = (name) => join(store, sha(name));
  return {
    /* true when this content passed before */
    had(now, name, extra) {
      let kept = [];
      try { kept = readdirSync(folder(name)).filter((n) => /^[0-9a-f]{40}$/.test(n)); } catch { return false; }
      return kept.some((id) => {
        const file = join(folder(name), id);
        try {
          if (now.key(readFileSync(file, 'utf8').split('\n').slice(1), extra) !== id) return false;
          const at = new Date();
          utimesSync(file, at, at);
          return true;
        } catch { return false; }
      });
    },
    keep(now, name, lines, extra) {
      const dir = folder(name), id = now.key(lines, extra), part = join(dir, id + '.' + process.pid);
      mkdirSync(dir, { recursive: true });
      try { writeFileSync(part, [name, ...lines].join('\n')); renameSync(part, join(dir, id)); } catch { rmSync(part, { force: true }); }
    },
    trim() {
      const old = Date.now() - KEEP_DAYS * 24 * 3600 * 1000;
      let dirs = [];
      try { dirs = readdirSync(store); } catch { return; }
      for (const d of dirs) {
        try {
          const kept = readdirSync(join(store, d)).map((n) => ({ file: join(store, d, n), at: statSync(join(store, d, n)).mtimeMs })).sort((a, b) => b.at - a.at);
          for (const [i, k] of kept.entries()) if (i >= KEEP || k.at < old) rmSync(k.file, { force: true });
        } catch { /* another run trims it */ }
      }
    },
  };
}

/* What one test file's run read, or why no key can hold its pass. */
export function readsOf(file) {
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { /* the recorder never ran in it */ }
  const lines = [...new Set(text.split('\n').filter(Boolean))].sort(), unknown = lines.find((l) => l[0] === 'x');
  return { lines, why: !lines.length ? 'it left no record of what it read' : unknown ? 'it read what no content says: ' + unknown.slice(2) : lines.length > LONG ? 'it read ' + lines.length + ' things' : '' };
}

/* What a run read that was touched since it began: its result then belongs to no one content. */
export function touched(repo, now, lines, since) {
  const seen = new Map();
  const at = (p) => {
    if (!seen.has(p)) {
      let t;
      try { const st = statSync(join(repo, p)); t = Math.max(st.mtimeMs, st.ctimeMs); } catch { t = p === '.' ? Infinity : at(posix.dirname(p)); }
      seen.set(p, t);
    }
    return seen.get(p);
  };
  for (const l of [...lines, ...RUNNER.map((p) => 'f ' + p)]) {
    const p = (l[0] === 'g' ? [] : l[0] === 'f' || l[0] === 'd' ? [l.slice(2)] : now.under(l[0] === 'w' ? '.' : l.slice(2))).find((f) => at(f) >= since);
    if (p) return p;
  }
  return '';
}

/* The plugin set reads hooks/mod, the plugin's manifests and all they import, which the text of the imports tells. */
export function pluginReads(repo, now) {
  const found = new Set([...now.under('hooks/mod'), ...now.under('.claude-plugin'), 'hooks/hooks.json']);
  for (const p of found) {
    if (!/\.[cm]?[jt]sx?$/.test(p)) continue;
    let text = '';
    try { text = readFileSync(join(repo, p), 'utf8'); } catch { continue; }
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
      const to = relative(repo, join(repo, dirname(p), m[1])).replace(/\\/g, '/');
      if (now.ids.has(to)) found.add(to);
    }
  }
  return [...found].sort().map((p) => 'f ' + p);
}
