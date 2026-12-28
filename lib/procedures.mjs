/* Procedures, this PC's half: a repo's docs/procedures/<slug>.md
   holds the steps, the board's PR-n card the living part. This file parses the
   steps file (docs/procedures/README.md is the contract) and reads its staleness
   and the repo's checkouts here; the board makes, follows and retires the cards. */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { isAbsolute, normPath, relativeTo, repoRoots } from './proc-match.mjs';
import { normRemote, sharedName } from './project-id.mjs';
import { folderHere, readMap, unmappedLine } from './project-map.mjs';
import { dataDir, pluginRoot, pluginVersion } from './node-helpers.mjs';
import { UsageError } from '../server/verbs/labels.mjs';
import { cardForFile, cardsAt as boardCardsAt, cardsOfProject, findCardIn } from '../server/verbs/proc-cards.mjs';
import { PROC_DIR, isCardName, parseProcedure, refTarget } from './proc-parse.mjs';

export { PROC_DIR, SLUG_RE, isCardName, parseProcedure, parseYaml, refTarget } from './proc-parse.mjs';

/* commands on PATH, taken as present (README staleness rule 3) */
const INTERPRETERS = ['node', 'python', 'pwsh', 'bash', 'sh', 'deno', 'bun', 'npx', 'tsx'];

/* ---- git and the file system ---------------------------------------------- */

/* status null: git did not answer (missing, timed out, refused to start) */
function gitRun(dir, args) {
  try {
    /* a large repo's file list runs past the 1 MB default */
    const r = spawnSync('git', ['-C', dir, ...args], {
      encoding: 'utf8', timeout: 10000, windowsHide: true, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    });
    return { status: r.error ? null : r.status, out: String(r.stdout || '').trim() };
  } catch {
    return { status: null, out: '' };
  }
}

function git(dir, args, run = gitRun) {
  const r = run(dir, args);
  return r.status === 0 ? r.out : null;
}

/* one scan's git reads, each once per folder and arguments; a scan writes nothing to git */
function scanReads() {
  const seen = new Map();
  return (dir, args) => {
    const k = dir + '\0' + args.join('\0');
    if (!seen.has(k)) seen.set(k, gitRun(dir, args));
    return seen.get(k);
  };
}

/* The same read off the event loop, for the local server. */
function gitAsync(dir, args) {
  return new Promise((ok) => {
    try {
      execFile('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 10000, windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } },
        (err, stdout) => ok(err ? null : String(stdout || '').trim()));
    } catch { ok(null); }
  });
}

const COMMON_DIR = ['rev-parse', '--path-format=absolute', '--git-common-dir'];
const WORKTREES = ['worktree', 'list', '--porcelain'];

/* The main checkout from git's common dir, else the checkout itself. */
function mainOf(here, commonDir) {
  const common = normPath(commonDir || '');
  if (!/\/\.git$/i.test(common)) return here;
  const main = common.slice(0, -'/.git'.length);
  return exists(main) ? main : here;
}

const listedOf = (out, project) => {
  const listed = out ? out.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => normPath(l.slice(9))) : [];
  return listed.length ? listed : [project];
};

const headOf = (dir) => git(dir, ['rev-parse', 'HEAD']);
const readText = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => { try { statSync(p); return true; } catch { return false; } };

/* Shell words with quotes taken off; a word holding `$` or a placeholder is ''. */
function words(line) {
  const out = [];
  for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

const looksLikePath = (w) => !!w && !/[<>$*?]/.test(w) && !w.startsWith('-') && !/^[A-Za-z]:|^\/|^~|^https?:/.test(w)
  && (w.includes('/') || /\.(?:mjs|cjs|js|ts|ps1|sh|py|exe|cmd|bat)$/i.test(w));

/* The script a PowerShell line names past its options: `pwsh -NoProfile -File x.ps1`, or the one a Copy-Item takes.
   A copy of anything but a script is left alone, since an earlier step may make it. */
function namedScript(w) {
  const program = w[0].toLowerCase(), slashed = (x) => String(x ?? '').replaceAll('\\', '/');
  if (/^(?:pwsh|powershell)(?:\.exe)?$/.test(program)) {
    const at = w.findIndex((x) => /^-f(?:ile)?$/i.test(x));
    return at > 0 && !w.slice(1, at).some((x) => /^-c(?:ommand)?$/i.test(x)) ? [slashed(w[at + 1]), w.slice(at + 2)] : [];
  }
  if (program !== 'copy-item') return [];
  let at = 1;
  while (/^-/.test(w[at] ?? '') && !/^-(?:Literal)?Path$/i.test(w[at])) at += /^-(?:Force|Recurse|PassThru|Container|Confirm|WhatIf|Verbose)\b/i.test(w[at]) ? 1 : 2;
  const from = slashed(w[/^-/.test(w[at] ?? '') ? at + 1 : at]);
  return /\.(?:mjs|ts|ps1|sh|py|cmd|bat)$/i.test(from) ? [from, []] : [];
}

/* A command line's segments, split on && || ; | outside quotes and backticks,
   so a quoted regex alternation stays one word. */
function segments(line) {
  const out = [];
  let cur = '';
  let quote = '';
  const s = String(line);
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && quote === '"' && i + 1 < s.length) cur += s[++i];
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      cur += ch;
    } else if (ch === ';' || ch === '|' || (ch === '&' && s[i + 1] === '&')) {
      out.push(cur);
      cur = '';
      if ((ch === '|' || ch === '&') && s[i + 1] === ch) i++;
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/* The repo scripts a command line runs or copies: the first word, or an interpreter's
   script; with the --flags each passes. A bare first word may be on PATH. `cd` is
   the folder an earlier `cd` went to, in this line or, as `from`, in the ones above it. */
function scriptsFrom(line, from) {
  const out = [];
  let cd = from;
  for (const seg of segments(line)) {
    let w = words(seg.trim());
    while (w.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0])) w = w.slice(1);
    if (w[0] === 'env') {
      w = w.slice(1);
      while (w.length && (w[0].startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]))) w = w.slice(w[0] === '-u' ? 2 : 1);
    }
    if (!w.length) continue;
    if (w[0] === 'cd') {
      const to = w.slice(1).find((x) => x !== '--') || '~';
      cd = isAbsolute(to) || !cd ? normPath(to) : cd + '/' + normPath(to);
      continue;
    }
    let script = '';
    let rest = [];
    let bare = false;
    const [path, after] = namedScript(w);
    if (looksLikePath(path)) { script = path; rest = after; }
    else if (looksLikePath(w[0])) { script = w[0]; rest = w.slice(1); bare = !script.includes('/'); }
    else if (INTERPRETERS.includes(w[0].toLowerCase()) && looksLikePath(w[1])) { script = w[1]; rest = w.slice(2); }
    if (!script) continue;
    out.push({
      script: script.replace(/^\.\//, ''), flags: rest.filter((x) => /^--[A-Za-z0-9]/.test(x)).map((x) => x.split('=')[0]),
      ...(bare ? { bare } : {}), ...(cd ? { cd } : {}),
    });
  }
  return { scripts: out, cd };
}
export const commandScripts = (line) => scriptsFrom(line, '').scripts;

/* The roots of the covered repos on this machine, by short name. */
function rootsOf(project, proc) {
  return { self: normPath(project), ...repoRoots(project, proc && proc.repos) };
}

/* The covered repo a `cd` in a command went to, with the path inside it, or null for any other folder. */
function repoAt(roots, cd) {
  if (!cd) return { name: 'self', at: '' };
  if (/[<>$*?~]|(?:^|\/)-/.test(cd)) return null;
  const dir = isAbsolute(cd) ? cd.replace(/^\/([A-Za-z])(?=\/|$)/, '$1:') : normPath(posix.normalize(roots.self + '/' + cd));
  const [hit] = Object.entries(roots).map(([name, root]) => ({ name, root, at: relativeTo(root, dir) })).filter((r) => r.at !== null)
    .sort((a, b) => b.root.length - a.root.length);
  return hit ? { name: hit.name, at: hit.at && hit.at + '/' } : null;
}

/* The commits since base touching each path, from one log of the repo (a log per path made a scan 44 git processes). A merge's combined diff names
   what differs from every parent, as a log of that one path counts it. */
function commitsTouching(dir, base, paths, head = 'HEAD', run = gitRun) {
  const out = git(dir, ['-c', 'core.quotePath=false', 'log', '-c', '--no-renames', '--name-only', '--format=%x01%H', base + '..' + head, '--', ...paths], run);
  const counts = new Map(paths.map((p) => [p, 0]));
  if (out === null) return counts;
  for (const c of out.split('\x01').slice(1)) {
    const names = c.split('\n').slice(1).filter(Boolean);
    for (const p of paths) {
      const key = p.replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
      if (names.some((n) => !key || key === '.' || n === key || n.startsWith(key + '/'))) counts.set(p, counts.get(p) + 1);
    }
  }
  return counts;
}

const keyOf = (p) => String(p).replace(/^(?:\.\/)+/, '').replace(/\/+$/, '').replace(/^\.$/, '');

/* The repo paths the steps name: backticked prose in Steps and Verify, and the words of their commands. */
function stepTokens(proc) {
  return proc.backticks.flatMap((b) => b.token.split(/\s+/).map((t) => ({ section: b.section, t, prose: true })))
    .concat(proc.commands.flatMap((c) => words(c.line).map((t) => ({ section: c.section, t }))));
}
const cleanToken = (t) => {
  const tok = t.replace(/[.,;:)]+$/, '').replace(/^\.\//, '');
  if (!tok || /[<>$*?`{}]/.test(tok) || tok.startsWith('-') || /^https?:/.test(tok)) return '';
  return tok.includes('/') || /\.[A-Za-z0-9]{1,6}$/.test(tok) ? tok : '';
};

/* a folder reference holding at least half its repo's files is broad: nearly every commit touches it,
   so it says nothing about the steps. Keyed `<repo>:<path>`, with the files it holds and the repo's count. */
function broadRefs(roots, refs, head = 'HEAD', run = gitRun) {
  const out = new Map();
  const folder = (r) => !keyOf(r.path) || r.path.endsWith('/') || (() => { try { return statSync(join(roots[r.repo], r.path)).isDirectory(); } catch { return false; } })();
  const dirs = refs.filter((r) => r.kind === 'path' && roots[r.repo] && folder(r));
  for (const name of new Set(dirs.map((r) => r.repo))) {
    const tree = git(roots[name], ['-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', name === 'self' ? head : 'HEAD'], run);
    const files = tree ? tree.split('\n').filter(Boolean) : [];
    for (const r of dirs.filter((x) => x.repo === name)) {
      const k = keyOf(r.path);
      const held = k ? files.filter((f) => f.startsWith(k + '/')).length : files.length;
      if (held && held * 2 >= files.length) out.set(name + ':' + r.path, { held, of: files.length });
    }
  }
  return out;
}

/* The paths inside a broad folder that the steps name, which stand in for it as the watch. */
function namedUnder(proc, ref) {
  const k = keyOf(ref.path);
  const out = new Set();
  for (const { t } of stepTokens(proc)) {
    const tok = cleanToken(t);
    const tt = tok ? refTarget(tok, proc.repos) : null;
    if (!tt || tt.kind !== 'path' || tt.repo !== ref.repo) continue;
    const p = keyOf(tt.path);
    if (p && p !== k && (!k || p.startsWith(k + '/'))) out.add(tt.path);
  }
  return [...out];
}

/* README "How the card judges staleness", rules 1 to 3; age is the card's to show. `head` reads the
   project's own changes up to an earlier commit (a card as it stood before a handover); `run` a scan's reads. */
export function judge(project, proc, verified = {}, { head = 'HEAD', run = gitRun } = {}) {
  const reasons = [];
  const roots = rootsOf(project, proc);
  /* at an earlier commit the card's own repo is read as that commit holds it, never as the tree stands today */
  const then = head !== 'HEAD';
  const has = (name, p) => (then && name === 'self' ? run(roots.self, ['cat-file', '-e', head + ':' + p.replace(/^\.\//, '').replace(/\/+$/, '')]).status === 0 : exists(join(roots[name], p)));
  const textOf = (name, p) => (then && name === 'self' ? git(roots.self, ['show', head + ':' + p.replace(/^\.\//, '')], run) : readText(join(roots[name], p)));
  const base = {};
  for (const [name, dir] of Object.entries(roots)) {
    let b = verified[name] || '';
    /* a base read from the repo's own log is there; only a verified one is checked */
    if (!b && name === 'self') { base[name] = git(dir, ['log', '-1', '--format=%H', head, '--', PROC_DIR + '/' + proc.slug + '.md'], run) || ''; continue; }
    if (b) {
      /* exit 1 is a missing object; anything else is git failing, not a verdict */
      const st = /^[0-9a-f]{40,64}$/.test(b) ? run(dir, ['cat-file', '-e', b]).status : 1;
      if (st === 1) reasons.push('the verified commit ' + b.slice(0, 7) + ' is not in ' + (name === 'self' ? 'the repo' : name));
      else if (st !== 0) reasons.push('not judged: git did not answer in ' + (name === 'self' ? 'the repo' : name));
      if (st !== 0) b = '';
    }
    base[name] = b;
  }
  /* a reference the handover noted "(in git at <sha>)" is history: its file left on purpose */
  const paths = proc.refs.filter((r) => r.kind === 'path' && !r.history);
  const broad = broadRefs(roots, paths, head, run);
  const watch = (r) => (broad.has(r.repo + ':' + r.path) ? namedUnder(proc, r) : [r.path]);
  const touched = {};
  for (const name of Object.keys(roots)) {
    const mine = [...new Set(paths.filter((r) => r.repo === name && has(name, r.path)).flatMap(watch))];
    if (base[name] && mine.length) touched[name] = commitsTouching(roots[name], base[name], mine, name === 'self' ? head : 'HEAD', run);
  }
  const done = new Set();
  const said = new Set();
  for (const r of paths) {
    const at = r.repo === 'self' ? '' : r.repo + ':';
    const shown = at + r.path;
    const once = !done.has(shown);
    done.add(shown);
    if (!has(r.repo, r.path)) { if (once) reasons.push('gone: ' + shown); continue; }
    if (base[r.repo] && once) {
      for (const p of watch(r)) {
        const n = touched[r.repo] ? touched[r.repo].get(p) || 0 : 0;
        if (!n || said.has(at + p)) continue;
        said.add(at + p);
        reasons.push('changed since ' + base[r.repo].slice(0, 7) + ': ' + at + p + ' (' + n + (n === 1 ? ' commit)' : ' commits)'));
      }
    }
    if (r.symbol) {
      const src = textOf(r.repo, r.path);
      if (src !== null && !src.includes(r.symbol)) reasons.push('symbol gone: ' + shown + '::' + r.symbol);
    }
  }
  /* a compiled file keeps no text for a short flag (a compare the compiler folds to an integer),
     so its flags are judged from the text files in References: one holding it now, or one that held it at the base */
  const binary = (t) => t.slice(0, 8000).includes('\0');
  let texts = null;
  const cited = () => texts || (texts = paths.map((r) => ({ r, now: has(r.repo, r.path) ? textOf(r.repo, r.path) : null }))
    .filter((x) => x.now !== null && !binary(x.now)));
  const was = new Map();
  const wasOf = ({ r }) => {
    const k = r.repo + ':' + r.path;
    if (!was.has(k)) was.set(k, base[r.repo] ? git(roots[r.repo], ['show', base[r.repo] + ':' + r.path.replace(/^\.\//, '')], run) : null);
    return was.get(k);
  };
  const compiledFlag = (f, script) => {
    if (cited().some((x) => x.now.includes(f))) return null;
    const left = cited().find((x) => (wasOf(x) || '').includes(f));
    if (left) return 'flag gone: ' + f + ' in ' + script + ' (its source ' + (left.r.repo === 'self' ? '' : left.r.repo + ':') + left.r.path + ' dropped it)';
    return 'not judged: ' + f + ' in ' + script + ', a compiled file, since no text file in References holds it';
  };
  const seen = new Set();
  let shell = {};
  for (const c of proc.commands) {
    const same = c.block !== undefined && c.block === shell.block && c.section === shell.section;
    const ran = scriptsFrom(c.line, same ? shell.cd : '');
    shell = { ...c, cd: ran.cd };
    for (const { cd, ...s } of ran.scripts) {
      const repo = repoAt(roots, cd);
      if (!repo) continue;
      const { name } = repo;
      const path = posix.normalize(repo.at + s.script);
      if (name !== 'self') s.script = name + ':' + path;
      else s.script = path;
      if (!has(name, path)) {
        /* a bare first word that is no repo file is a command on PATH, such as curl.exe */
        if (!s.bare && !seen.has(s.script)) reasons.push('command gone: ' + s.script);
        seen.add(s.script);
        continue;
      }
      const src = textOf(name, path);
      if (src === null) continue;
      for (const f of s.flags) {
        const k = s.script + ' ' + f;
        if (!seen.has(k) && !src.includes(f)) {
          const why = binary(src) ? compiledFlag(f, s.script) : 'flag gone: ' + f + ' in ' + s.script;
          if (why) reasons.push(why);
        }
        seen.add(k);
      }
    }
  }
  return reasons;
}

/* a compiled file's flag no cited source holds is a warning, as --check sorts it, never a card's staleness */
const compiledUnjudged = (x) => /^not judged: .*, a compiled file,/.test(x);
export function boardSplit(reasons) {
  return { stale: reasons.filter((x) => !compiledUnjudged(x)), warnings: reasons.filter(compiledUnjudged) };
}

/* README lint: a repo path in Steps or Verify that exists and is missing from References. */
export function lint(project, proc, run = gitRun) {
  const roots = rootsOf(project, proc);
  const covered = proc.refs.filter((r) => r.kind === 'path').map((r) => ({ repo: r.repo, path: r.path }));
  const has = (repo, p) => covered.some((c) => c.repo === repo
    && (c.path === p || c.path === p + '/' || (c.path.endsWith('/') && p.startsWith(c.path))));
  const found = [];
  const seen = new Set();
  for (const { section, t, prose } of stepTokens(proc)) {
    const tok = cleanToken(t);
    if (!tok) continue;
    const t2 = refTarget(tok, proc.repos);
    if (t2.kind !== 'path' || t2.path.startsWith('../') || !roots[t2.repo] || has(t2.repo, t2.path) || seen.has(tok)) continue;
    if (exists(join(roots[t2.repo], t2.path))) { seen.add(tok); found.push({ tok, section, repo: t2.repo, path: t2.path }); continue; }
    /* a file or folder path the prose sends a session to that is gone (a command's output may not exist yet) */
    const bare = t2.path.replace(/(?::\w+|#.*)$/, '');
    if (!prose || /[:%~]/.test(bare) || !bare.includes('/') || exists(join(roots[t2.repo], bare))) continue;
    seen.add(tok);
    found.push({ tok, section, repo: t2.repo, path: bare, gone: true });
  }
  const ignored = ignoredOf(roots, found.filter((f) => !f.gone), run);
  const deleted = deletedOf(roots, found.filter((f) => f.gone), run);
  const broad = [];
  for (const [k, b] of broadRefs(roots, proc.refs.filter((r) => r.kind === 'path' && !r.history), 'HEAD', run)) {
    const r = proc.refs.find((x) => x.kind === 'path' && x.repo + ':' + x.path === k);
    const named = namedUnder(proc, r);
    broad.push((r.repo === 'self' ? '' : r.repo + ':') + r.path + ' (in References) holds ' + b.held + ' of the repo\'s ' + b.of
      + ' files, too broad to watch: ' + (named.length ? 'only a commit to the paths in it the steps name (' + named.slice(0, 3).join(', ') + ') makes the card stale'
        : 'the steps name no file in it, so only its removal makes the card stale') + '; reference the files the steps use');
  }
  return found.filter((f) => (f.gone ? deleted.has(f.repo + ':' + f.path) : !ignored.has(f.repo + ':' + f.path)))
    .map((f) => f.tok + ' (in ' + f.section + (f.gone ? ') was deleted from the repo' : ') is not in References')).concat(broad);
}

/* Of paths not in the checkout, those the repo once held: a path a step names that a commit deleted
   is gone, while one in another project or one a step creates never was in this repo. */
function deletedOf(roots, found, run) {
  const out = new Set();
  for (const repo of new Set(found.map((f) => f.repo))) {
    const paths = [...new Set(found.filter((f) => f.repo === repo).map((f) => f.path))];
    const names = (git(roots[repo], ['-c', 'core.quotePath=false', 'log', '--full-history', '--diff-filter=D', '--name-only', '--format=', '--', ...paths], run) || '').split('\n').filter(Boolean);
    for (const p of paths) {
      const key = p.replace(/\/+$/, '');
      if (names.some((n) => n === key || n.startsWith(key + '/'))) out.add(repo + ':' + p);
    }
  }
  return out;
}

/* The paths git ignores, one check-ignore per repo: a build's output
   that exists in the checkout need not be listed as a reference. */
function ignoredOf(roots, found, run) {
  const out = new Set();
  for (const repo of new Set(found.map((f) => f.repo))) {
    const paths = [...new Set(found.filter((f) => f.repo === repo).map((f) => f.path))];
    const r = run(roots[repo], ['-c', 'core.quotePath=false', 'check-ignore', '--', ...paths]);
    for (const l of r.out.split('\n')) if (l.trim()) out.add(repo + ':' + l.trim());
  }
  return out;
}

/* ---- the PC half of the board's procedure verbs ------------ */

const sameDir = (a, b) => relativeTo(a, b) === '';
/* A card is this repo's by its remote when both carry one, else by its path. */
const ofRepo = (front, repo) => !!repo && front.projectRepo === repo;

/* A folder's checkouts and remote, read off the event loop and kept a short
   while, so a new worktree or a remote added later is seen. */
const PLACE_MS = 30000;
const places = new Map();
export function placeOf(dir) {
  const k = normPath(dir).toLowerCase();
  const hit = places.get(k);
  if (hit && Date.now() - hit.at < PLACE_MS) return hit.place;
  const place = (async () => {
    const [top, common] = await Promise.all([gitAsync(dir, ['rev-parse', '--show-toplevel']), gitAsync(dir, COMMON_DIR)]);
    const here = normPath(top || dir);
    const project = mainOf(here, common);
    return { project, here, repo: sharedName(project), homes: listedOf(await gitAsync(project, WORKTREES), project) };
  })();
  if (places.size > 200) places.clear();
  places.set(k, { at: Date.now(), place });
  return place;
}

/* the plugin's own cards for every project, read from the CLI's own root and
   judged against no project's git; null when that folder cannot be read, so nothing retires. */
export function everywhereFiles(root = pluginRoot) {
  let names;
  try { names = readdirSync(join(root, PROC_DIR)).filter(isCardName).sort(); } catch { return null; }
  return names.map((n) => ({ name: n, r: parseProcedure(readText(join(root, PROC_DIR, n)) || '', n) }))
    .filter((x) => x.r.ok && x.r.proc.everywhere).map((x) => ({ name: x.name, proc: x.r.proc, stale: [], warnings: [] }));
}

/* The repos beside a card's own are looked for at its main checkout, never beside a worktree. */
const besideMain = (x, main) => ({ ...x, repos: repoRoots(main, x.repos) });

/* a card the board names only by its project, at this PC's folder for it;
   a name this PC has no folder for keeps none. An everywhere card is at the plugin's root. */
export function cardsMapped(cards, map = readMap(dataDir()), root = pluginRoot) {
  return (Array.isArray(cards) ? cards : []).map((c) => {
    if (c && c.everywhere) return { ...c, project: normPath(root), path: normPath(root) + '/' + c.doc };
    if (c && c.project) return besideMain(c, c.project);
    if (!c || !c.projectRepo) return c;
    const dir = folderHere(c.projectRepo, { map });
    return dir ? { ...besideMain(c, dir), project: dir, path: normPath(dir) + '/' + c.doc } : c;
  });
}

/* The board's cards as this folder sees them; `checkout: false` keeps the main checkout's paths. */
export async function cardsHere(cards, dir, { checkout = true } = {}) {
  const g = await placeOf(dir);
  return boardCardsAt(cardsMapped(cards).map((c) => (ofRepo(c, g.repo) ? besideMain(c, g.project) : c)),
    { ...g, here: checkout ? g.here : g.project, hasDoc: (doc) => exists(join(g.here, doc)) });
}

const procNames = (dir) => {
  try { return readdirSync(join(dir, PROC_DIR)).filter(isCardName).sort(); } catch { return []; }
};
const isPlugin = (g) => sameDir(g.project, pluginRoot) || g.repo === sharedName(pluginRoot);
const EVERYWHERE_ONLY = 'everywhere: true is read only from the AskerDo plugin\'s own ' + PROC_DIR + ', so this file has no card';

/* the commits a card is judged from: its last clean run, or a later read that found it current */
const judgedFrom = (card) => ({ ...((card && card.verified) || {}), ...((card && card.readCurrent && card.readCurrent.heads) || {}) });

/* proc scan: this PC reads and judges the files, the board makes, follows and retires the cards.
   `vouch` (a conversion's handover, its last commit, with `since` the commit before its first) records that
   commit as the verified one of each card the handover wrote and of each that read current at `since`; a card it
   edited that read stale there keeps its base from before, so the edit is no run; `unvouch` (the undo) gives back
   what each card held before. */
export async function scanOnBoard(dir, call, actor, { vouch, since, unvouch } = {}) {
  const g = await placeOf(dir);
  const mine = cardsOfProject(await call('procedureCards', {}), g);
  const run = scanReads();
  const commit = (ref) => git(g.project, ['rev-parse', '--verify', '--quiet', String(ref).trim() + '^{commit}'], run);
  const head = vouch ? commit(vouch) : '';
  const from = vouch && since ? commit(since) : '';
  if (vouch && (!head || !from)) throw new UsageError('--vouch takes the last commit of the handover and --since the commit before its first, both in ' + g.project);
  const edited = new Set(head ? (git(g.project, ['-c', 'core.quotePath=false', 'diff', '--name-only', from, head, '--', PROC_DIR], run) || '').split(/\r?\n/).filter(Boolean) : []);
  const back = unvouch ? String(unvouch).trim() : '';
  /* the plugin's own checkouts leave their everywhere files to the plugin root's read below */
  const plugin = isPlugin(g);
  const files = procNames(g.project).map((n) => {
    const r = parseProcedure(readText(join(g.project, PROC_DIR, n)) || '', n);
    if (!r.ok) return { name: n, errors: r.errors };
    if (r.proc.everywhere) return plugin ? null : { name: n, errors: [EVERYWHERE_ONLY] };
    const card = cardForFile(mine, r.proc.slug, n);
    let verified = (card && card.verified) || {};
    const v = card && card.vouched;
    if (back && v && (v.by || v.head) === back && verified.self === v.head) {
      verified = { ...verified };
      if (v.was) verified.self = v.was; else delete verified.self;
    }
    /* a card stale before the handover stays stale; a gone path reads gone whatever the base */
    const path = PROC_DIR + '/' + n;
    let at = '';
    if (head) {
      const was = !edited.has(path) || run(g.project, ['cat-file', '-e', from + ':' + path]).status === 0;
      if (!was || !boardSplit(judge(g.project, r.proc, verified, { head: from, run })).stale.length) at = head;
      else if (edited.has(path) && !verified.self) at = git(g.project, ['log', '-1', '--format=%H', from, '--', path], run) || '';
    }
    if (at) verified = { ...verified, self: at };
    const j = boardSplit(judge(g.project, r.proc, at ? verified : judgedFrom({ ...card, verified }), { run }));
    return { name: n, proc: r.proc, stale: j.stale, warnings: j.warnings.concat(lint(g.project, r.proc, run)), ...(at ? { vouch: { at, by: head } } : {}) };
  }).filter(Boolean);
  const everywhere = everywhereFiles();
  const r = await call('scanProject', {
    project: g.project, repo: g.repo, homes: g.homes, head: headOf(g.project) || '', files, ...(everywhere ? { everywhere, pluginVersion: pluginVersion() } : {}),
    ...(back ? { unvouch: back } : {}),
  }, actor);
  /* cards come from the main checkout, so a scan from a worktree says which files it read */
  return sameDir(g.here, g.project) ? r : { ...r, here: g.here };
}

/* proc scan --check: the files of the checkout given, so a branch's cards are
   proved before the merge; parsed, judged and linted, nothing written. Judged against their own commit,
   or with `cards` (the board's) from each card's last clean run or read. */
export async function checkProcedures(dir, { cards } = {}) {
  const g = await placeOf(dir);
  const mine = cards ? cardsOfProject(cards, g) : [];
  /* staleness against the file's own commit, or git not answering, is news; a missing target is a fault */
  const soft = (x) => /^(changed since|not judged)/.test(x);
  const run = scanReads();
  const files = procNames(g.here).map((n) => {
    const r = parseProcedure(readText(join(g.here, PROC_DIR, n)) || '', n);
    if (!r.ok) return { name: n, errors: r.errors, warnings: [] };
    const proc = besideMain(r.proc, g.project);
    const stale = judge(g.here, proc, judgedFrom(cardForFile(mine, r.proc.slug, n)), { run });
    return {
      name: n,
      errors: (r.proc.everywhere && !isPlugin(g) ? [EVERYWHERE_ONLY] : []).concat(stale.filter((x) => !soft(x))),
      warnings: stale.filter(soft).concat(lint(g.here, proc, run)),
    };
  });
  const counts = {
    files: files.length, clean: files.filter((f) => !f.errors.length && !f.warnings.length).length,
    errors: files.filter((f) => f.errors.length).length, warnings: files.filter((f) => f.warnings.length).length,
  };
  return { checked: g.here, project: g.project, files, counts };
}

/* the plugin's own repo as a shared name, from its manifest */
export function pluginRepo() {
  try { return normRemote(JSON.parse(readText(join(pluginRoot, '.claude-plugin', 'plugin.json')) || '{}').repository); } catch { return ''; }
}

/* proc read: a session read the card against the changes and found it current, at `at` (default HEAD). */
export async function readOnBoard(dir, name, note, call, actor, { at } = {}) {
  const g = await placeOf(dir);
  const find = async () => findCardIn(cardsMapped(await call('procedureCards', {})), name, { project: g.project, repo: g.repo });
  let card = await find();
  if (!card) { await scanOnBoard(dir, call, actor); card = await find(); }
  if (!card) throw new UsageError('no procedure named ' + name + ' in ' + g.project + ': proc scan reads a project\'s ' + PROC_DIR);
  if (card.everywhere) throw new UsageError(card.id + ' is an everywhere card: it follows the plugin, so a read marks nothing');
  if (!sameDir(g.project, card.project) && !ofRepo(card, g.repo)) throw new UsageError(card.id + ' is a procedure of ' + (card.project || card.projectRepo) + ': run this in its project');
  const parsed = parseProcedure(readText(join(g.project, card.doc)) || '', card.slug + '.md');
  if (!parsed.ok) throw new UsageError(card.doc + ' does not parse: ' + parsed.errors[0]);
  const heads = {};
  for (const [k, d] of Object.entries(rootsOf(g.project, parsed.proc))) { const h = headOf(k === 'self' ? g.here : d); if (h) heads[k] = h; }
  if (at) {
    const sha = git(g.here, ['rev-parse', '--verify', '--quiet', String(at).trim() + '^{commit}']);
    if (!sha) throw new UsageError('--at ' + at + ': no such commit in ' + g.here);
    heads.self = sha;
  }
  const { stale } = boardSplit(judge(g.project, parsed.proc, { ...(card.verified || {}), ...heads }));
  return call('recordRead', { name: card.key || card.id, note, project: g.project, repo: g.repo, heads, stale }, actor);
}

/* proc ran: the card from the board (a scan first when it is missing), HEAD and staleness read here. */
export async function ranOnBoard(dir, name, result, note, call, actor, { fixed, oneOff, filed } = {}) {
  const g = await placeOf(dir);
  const find = async () => findCardIn(cardsMapped(await call('procedureCards', {})), name, { project: g.project, repo: g.repo });
  let card = await find();
  if (!card) { await scanOnBoard(dir, call, actor); card = await find(); }
  if (!card) throw new UsageError('no procedure named ' + name + ' in ' + g.project + ': proc scan reads a project\'s ' + PROC_DIR);
  const mine = sameDir(g.project, card.project) || ofRepo(card, g.repo);
  /* a card this PC has no folder for reads no file and no heads here */
  if (!mine && !card.project) throw new UsageError(card.id + ' is a procedure of ' + unmappedLine(card.projectRepo || card.id));
  const base = mine ? g.project : card.project;
  const file = join(base, card.doc);
  const parsed = parseProcedure(readText(file) || '', card.slug + '.md');
  const verified = { ...(card.verified || {}) };
  const heads = {};
  /* an everywhere card is no project's files, so a run moves no commit and judges none */
  if (result === 'clean' && !card.everywhere) {
    for (const [k, d] of Object.entries(rootsOf(base, parsed.ok ? parsed.proc : { repos: card.repos || {} }))) {
      const h = headOf(k === 'self' ? (mine ? g.here : base) : d);
      if (h) { heads[k] = h; verified[k] = h; }
    }
  }
  const stale = !parsed.ok ? [exists(file) ? 'the file does not parse: ' + parsed.errors[0] : 'gone: ' + card.doc]
    : card.everywhere ? [] : boardSplit(judge(base, parsed.proc, result === 'clean' ? verified : judgedFrom(card))).stale;
  /* a PR-n goes as typed, so the board resolves the label's live holder */
  const sent = /^pr-\d+$/i.test(String(name || '').trim()) ? String(name).trim() : card.key || card.id;
  /* an everywhere card is read from the installed copy but fixed in this PC's
     checkout of the plugin's repo; with none here, no folder, and the board names the repo */
  const source = card.everywhere ? pluginRepo() : '';
  const fixAt = card.everywhere ? (source && folderHere(source, { cwd: dir, dir: dataDir() })) || '' : base;
  /* the board cannot read git: a fix names a commit this checkout holds that changed the card's file */
  let sha = fixed;
  if (fixed && fixAt) {
    const at = mine && !card.everywhere ? g.here : fixAt;
    sha = git(at, ['rev-parse', '--verify', '--quiet', String(fixed).trim() + '^{commit}']);
    if (!sha) throw new UsageError('--fixed ' + fixed + ': no such commit in ' + at);
    const changed = (git(at, ['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', sha]) || '').split('\n');
    if (!changed.includes(card.doc)) throw new UsageError('--fixed ' + fixed + ' does not change ' + card.doc + ': name the commit that fixed the steps');
    /* the fix postdates the steps the run followed: never the verified commit or one before it */
    const ok = card.verified && card.verified.self;
    if (ok && gitRun(at, ['merge-base', '--is-ancestor', sha, ok]).status === 0) {
      throw new UsageError('--fixed ' + fixed + ' is no later than the commit this card was last run clean at (' + String(ok).slice(0, 7) + '): name the commit that fixed the steps after this run');
    }
  }
  return call('recordRun', { name: sent, result, note, project: g.project, repo: g.repo, base: fixAt, heads, stale,
    ...(sha ? { fixed: sha } : {}), ...(oneOff ? { oneOff } : {}), ...(filed ? { filed } : {}) }, actor);
}

