/* Codex reads AGENTS.override.md in place of a folder's AGENTS.md and Claude Code never
   reads it, so where a project keeps an AGENTS.md this git-ignored file carries that text and the
   board's rules for agents. The SessionStart sync keeps it; the conversion's handover calls it too. */
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DETAIL } from '../server/rules-block.mjs';
import { fileLink } from './decision-match.mjs';
import { gitOf } from './project-id.mjs';
import { writeAtomic } from './store-io.mjs';

export const OVERRIDE = 'AGENTS.override.md';
/* what the cap leaves out, which Codex reads only when the override sends it there */
export const REST = 'AGENTS.override.rest.md';
/* the file is AskerDo's to rewrite only while it carries this line */
export const OVERRIDE_MARK = '<!-- AskerDo: written from the board; rewritten whole when it changes -->';
const OTHERS = '### Procedures and decisions';
/* Codex's default project_doc_max_bytes, the cap on all the instruction files it reads together */
export const OVERRIDE_MAX = 32 * 1024;

const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };
const bytes = (s) => Buffer.byteLength(s, 'utf8');
const level = (l) => { const m = /^(#{1,6})\s/.exec(l); return m ? m[1].length : 0; };

/* Codex's byte budget for the project's instruction files: project_doc_max_bytes from the project's .codex/config.toml,
   else Codex home's. Its global AGENTS.md sits outside that budget, and a file past it is cut at the byte. */
export function codexBudget(env = process.env, top = '') {
  const home = env.CODEX_HOME || join(env.HOME || env.USERPROFILE || homedir(), '.codex');
  const setting = (file) => {
    const lines = String(read(file) || '').split(/\r?\n/);
    const end = lines.findIndex((l) => /^\s*\[/.test(l));
    const m = (end < 0 ? lines : lines.slice(0, end)).map((l) => /^\s*project_doc_max_bytes\s*=\s*(\d+)/.exec(l)).find(Boolean);
    return m ? Number(m[1]) : null;
  };
  return (top ? setting(join(top, '.codex', 'config.toml')) : null) ?? setting(join(home, 'config.toml')) ?? OVERRIDE_MAX;
}

/* AGENTS.md's own AskerDo section is the handover's pointer for Claude, so it stays out */
function withoutAskerDo(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const s = lines.findIndex((l) => /^##\s+AskerDo\s*$/.test(l));
  if (s >= 0) {
    let e = s + 1;
    while (e < lines.length && !(level(lines[e]) && level(lines[e]) <= 2)) e++;
    lines.splice(s, e - s);
  }
  return lines.join('\n').replace(/\s+$/, '');
}

/* The file's opening, which AGENTS.md alone decides; only a cut notice ever stands above it. */
const CUT = 'Left out of this file';
const opening = (agents) => {
  const head = withoutAskerDo(agents);
  return (head ? head + '\n\n' : '') + '## Rules in force (AskerDo board)\n\n' + OVERRIDE_MARK + '\n\n';
};
const builtFrom = (text, agents) => [text, text.startsWith(CUT) ? text.slice(text.indexOf('\n\n') + 2) : text]
  .some((x) => x.startsWith(opening(agents)));

/* DETAIL: a rule's pointer at its detail record, which Codex cannot open */
const flat = (s) => String(s || '').replace(/\s*\n\s*/g, ' ').trim();
const ticked = (xs) => xs.map((x) => '`' + x + '`');
const either = (xs) => (xs.length > 1 ? xs.slice(0, -1).join(', ') + ' or ' + xs[xs.length - 1] : xs[0]);
const stop = (s) => s.replace(/([^.!?])$/, '$1.');
/* a decision as Codex can follow it: the files or commands it governs, then the ruling */
export function decisionLine(d) {
  const links = (d.files || []).map(fileLink);
  /* a glob marked (read) or (search) is named under that verb */
  const on = (o) => links.filter((l) => l.on.includes(o) && l.glob).map((l) => l.glob + (l.contains ? ' | ' + l.contains : ''));
  const commands = (d.commands || []).map(String);
  const when = [['editing', on('edit')], ['reading', on('read')], ['searching', on('search')], ['running', commands]]
    .filter(([, xs]) => xs.length).map(([verb, xs]) => verb + ' ' + either(ticked(xs))).join(', or ');
  return (when ? 'When ' + when + ': ' : '') + stop(flat(d.name || d.title));
}

const slashed = (p) => String(p || '').replace(/\\/g, '/');
/* a procedure card as Codex can follow it, as the mod's pointer tells Claude: what sets it off,
   then the file holding its steps (repo-relative when it is this repo's) */
export function cardLine(c, top = '') {
  const path = slashed(c.path || c.doc);
  const base = slashed(top).replace(/\/+$/, '');
  const rel = base && path.toLowerCase().startsWith(base.toLowerCase() + '/') ? path.slice(base.length + 1) : path;
  const files = (c.files || []).map(String);
  const commands = (c.commands || []).map(String);
  /* the title already names the work, so a phrase repeating it goes; four phrases say what else does */
  const named = flat(c.name).toLowerCase().replace(/[.!?]$/, '');
  const words = (c.words || []).map((w) => flat(w)).filter((w) => w && !named.includes(w.toLowerCase())).slice(0, 4).map((w) => '"' + w + '"');
  const when = [commands.length ? 'running ' + either(ticked(commands)) : '', files.length ? 'editing ' + either(ticked(files)) : '',
    words.length ? 'the work is ' + either(words) : ''].filter(Boolean).join(', or ');
  const state = c.badge === 'stale' || c.badge === 'flagged'
    ? ' The card is ' + c.badge + ' (' + flat((c.reasons || [])[0] || '').slice(0, 120) + '), so check each step against the code as you go.' : '';
  return 'Procedure ' + c.id + ', ' + flat(c.name).replace(/[.!?]$/, '') + ': ' + (when ? 'when ' + when + ', ' : '')
    + 'read `' + rel + '` and follow its steps.' + state;
}

const counted = (n, one, many) => n + ' ' + (n === 1 ? one : many);
/* the left-out lines by kind, in words */
function leftWords(kinds) {
  const k = { rule: 0, card: 0, decision: 0 };
  for (const x of kinds) k[x]++;
  return [k.rule && counted(k.rule, 'rule', 'rules'), k.card && counted(k.card, 'procedure', 'procedures'), k.decision && counted(k.decision, 'decision', 'decisions')]
    .filter(Boolean).join(', ');
}

/* AGENTS.md's text, then the rules, the procedure cards and the decisions on the project's files and commands.
   Over Codex's budget the text stays whole and the last lines move to the rest file, which the override names. */
export function overrideText(agents, rows, decisions = [], { cards = [], top = '', max = OVERRIDE_MAX } = {}) {
  const lead = opening(agents)
    + 'AskerDo writes this file from AGENTS.md and the board\'s rules, procedures and decisions for this project\'s agents: '
    + 'change AGENTS.md, the board or the procedure files, never this file.\n\n';
  const items = (rows || []).map((r) => ({ kind: 'rule', line: '- ' + flat(String(r && typeof r === 'object' ? r.text : r).replace(DETAIL, '')) }))
    .concat((cards || []).map((c) => ({ kind: 'card', line: '- ' + cardLine(c, top) })))
    .concat((decisions || []).map((d) => ({ kind: 'decision', line: '- ' + decisionLine(d) })));
  /* told apart from the rules, which a hook may later change one by one (overrideRules) */
  const other = items.find((x) => x.kind !== 'rule');
  if (other) other.line = (other === items[0] ? '' : '\n') + OTHERS + '\n\n' + other.line;
  /* first in the file, so Codex's byte cut keeps it even when AGENTS.md's text alone fills the budget */
  const cut = (n) => (n < items.length
    ? CUT + ' to keep what Codex reads within its size limit: ' + leftWords(items.slice(n).map((x) => x.kind))
      + ', all in `' + REST + '` beside it. Read that file before you edit files or run commands.\n\n' : '');
  const text = (n) => cut(n) + lead + items.slice(0, n).map((x) => x.line + '\n').join('');
  let n = items.length;
  while (n > 0 && bytes(text(n)) > max) n--;
  const rest = n < items.length
    ? '# Rules in force, continued (AskerDo board)\n\n' + OVERRIDE_MARK + '\n\nThe rules, procedures and decisions `' + OVERRIDE
      + '` had no room for under Codex\'s size limit; they bind as the ones there do.\n\n' + items.slice(n).map((x) => x.line + '\n').join('')
    : null;
  return { text: text(n), left: items.length - n, rest, leftBy: leftWords(items.slice(n).map((x) => x.kind)) };
}

/* The rule lines Codex read there as its conversation began, each as a rules block writes it. */
export function overrideRules(dir) {
  const g = dir ? gitOf(String(dir)) : null;
  const text = g && read(join(g.top, OVERRIDE));
  if (!text || !text.includes(OVERRIDE_MARK)) return [];
  return text.slice(text.indexOf(OVERRIDE_MARK)).split(OTHERS)[0].split('\n').filter((l) => l.startsWith('- ')).map((l) => l + ' [' + OVERRIDE + ']');
}

/* Where the file goes, or why none does: outside git, no AGENTS.md, or one AskerDo did not write.
   `get` answers null for a missing file; the check's throws on a refused read. */
function target(dir, get = read) {
  const g = dir ? gitOf(String(dir)) : null;
  if (!g) return { did: 'none', why: 'not in a git checkout' };
  const agents = get(join(g.top, 'AGENTS.md'));
  if (agents === null) return { did: 'none', why: 'no AGENTS.md' };
  const path = join(g.top, OVERRIDE);
  const current = get(path);
  if (current !== null && !current.includes(OVERRIDE_MARK)) return { did: 'left', path, why: 'AskerDo did not write it' };
  return { top: g.top, common: g.common, agents, path, current };
}

/* What a refresh does to each file: the writer acts on it and the check reports it. */
function plan(current, o, restNow) {
  const restOurs = restNow === null || restNow.includes(OVERRIDE_MARK);
  const rest = o.rest !== null ? (!restOurs ? 'theirs' : restNow === o.rest ? 'same' : 'write')
    : restNow !== null && restNow.includes(OVERRIDE_MARK) ? 'remove' : 'none';
  return { override: current === o.text ? 'same' : current === null ? 'create' : 'rewrite', rest };
}

const listed = (now, name) => now.split(/\r?\n/).some((l) => l.trim() === name || l.trim() === '/' + name);

/* The repo's own exclude, never a committed .gitignore; true when a line was added. */
function exclude(common, name) {
  const file = join(common, 'info', 'exclude');
  const now = read(file) || '';
  if (listed(now, name)) return false;
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, (now && !now.endsWith('\n') ? '\n' : '') + '# AskerDo writes this file for Codex\n/' + name + '\n');
  return true;
}

/* rows: the rule rows for agents ({ text } or strings); decisions: { name, files, commands }; cards: the procedure
   cards at this checkout. Answers { did: none | left | same | wrote, path, why, left (lines moved to the rest file),
   rest (its path), excluded, created }; the ignore lands before the file. */
export function writeAgentsOverride(dir, rows, decisions = [], agents = null, { cards = [], env = process.env } = {}) {
  const t = target(dir);
  if (t.did) return t;
  /* agents: the AGENTS.md text to build from in place of the file's (an undo's, before its reverts run) */
  const o = overrideText(agents ?? t.agents, rows, decisions, { cards, top: t.top, max: codexBudget(env, t.top) });
  const excluded = exclude(t.common, OVERRIDE);
  const restPath = join(t.top, REST);
  const p = plan(t.current, o, read(restPath));
  /* a rest file someone else wrote is never overwritten; with nothing left out ours goes */
  if (p.rest === 'write' || p.rest === 'same') {
    exclude(t.common, REST);
    if (p.rest === 'write') writeAtomic(restPath, o.rest);
  } else if (p.rest === 'remove') rmSync(restPath, { force: true });
  const extra = o.left ? { rest: restPath, leftBy: o.leftBy } : {};
  if (p.override === 'same') return { did: 'same', path: t.path, left: o.left, excluded, ...extra };
  writeAtomic(t.path, o.text);
  return { did: 'wrote', path: t.path, left: o.left, excluded, created: t.current === null, ...extra };
}

/* the board's live procedure cards that bind this checkout, at its paths: the project's own, another
   repo's whose steps touch this one, and the plugin's cards for every project. */
async function cardsFor(top, call) {
  const [{ cardsHere }, { coveredRepos, relativeTo }] = await Promise.all([import('./procedures.mjs'), import('./proc-match.mjs')]);
  const all = await call('triggerCards', {});
  const here = await cardsHere(Array.isArray(all) ? all : [], top);
  return here.filter((c) => c && c.status !== 'retired' && c.path
    && (c.everywhere || coveredRepos(c).some((r) => relativeTo(r.root, top) !== null)))
    .sort((a, b) => (a.everywhere ? 1 : 0) - (b.everywhere ? 1 : 0) || Number(String(a.id).slice(3)) - Number(String(b.id).slice(3)));
}

/* The rules as the mod resolves them for the project's agents (its rules script), then the write. */
export async function refreshAgentsOverride(dir, { env = process.env, agents = null } = {}) {
  const t = target(dir);
  if (t.did) return t;
  const { runScript } = await import('./mod-scripts.mjs');
  const r = await runScript({ argv: ['rules', '--cwd', t.top, '--json'], env });
  if (r.code) throw new Error(String(r.stderr).trim() || 'the rules read failed');
  const { boardCall } = await import('./board-call.mjs');
  const { rows, decisions, cards } = await inputs(t.top, JSON.parse(r.stdout), (name, input) => boardCall(name, input, { env }));
  return writeAgentsOverride(t.top, rows, decisions, agents, { cards, env });
}

/* The board's part of the file, chosen as the writer chooses it. */
async function inputs(top, block, call) {
  /* a role's line binds one kind of Claude agent, which Codex never is */
  const rows = (block.rows || []).filter((x) => x.for !== 'session' && !x.role);
  /* the decisions governing the project's files or commands, as the mod's watcher reads them */
  const { sharedName } = await import('./project-id.mjs');
  const decisions = (await call('decisionTriggers', { project: sharedName(top) })).filter((d) => d.type === 'decision');
  return { rows, decisions, cards: await cardsFor(top, call) };
}

class Refused extends Error {}
/* null for a file that is not there, a throw for one that would not open */
const probe = (p) => {
  try { return readFileSync(p, 'utf8'); } catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return null;
    // A directory is no source document. Keep refusing unreadable output paths.
    if (e?.code === 'EISDIR' && basename(p) === 'AGENTS.md') return null;
    throw Object.assign(new Refused('could not read ' + p), { path: p });
  }
};

/* A file board opened so that nothing, not even a write log, lands beside it. */
async function readOnlyFileBoard(url, env) {
  const [{ DatabaseSync }, { runVerb }, { migrations, schemaVersion }, { readHost }, { storeRoot }] = await Promise.all([
    import('node:sqlite'), import('../server/verbs/index.mjs'), import('../server/migrate.mjs'), import('./board-host.mjs'), import('./node-helpers.mjs')]);
  const rest = url.slice('file:'.length);
  const path = rest.startsWith('//') ? fileURLToPath(url) : resolve(rest);
  const real = (p) => { try { return realpathSync.native(p); } catch { return resolve(p); } };
  const no = (why) => { throw Object.assign(new Error(why), { check: true }); };
  /* the writer reaches a hosted board only through its server, so the check does too */
  const roots = [storeRoot(homedir(), {})];
  try { roots.push(storeRoot(undefined, env)); } catch {}
  for (const root of roots) {
    const host = readHost(root);
    if (host && real(host.db) === real(path)) no('the board file is kept by a board server on this PC; check through that server');
  }
  if (!existsSync(path)) no('the board file is not there');
  if (existsSync(path + '-wal') || existsSync(path + '-shm')) no('the board file has an open write log, which a read here would join');
  const u = pathToFileURL(path);
  u.searchParams.set('immutable', '1');
  let db;
  try { db = new DatabaseSync(u, { readOnly: true }); } catch { no('could not open the board file to read'); }
  const cache = new Map();
  db.stmt = (sql) => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; };
  try {
    const top = migrations().at(-1)?.n ?? 0;
    if (schemaVersion(db) !== top) no('the board file needs a schema change, which only a write makes');
  } catch (e) { db.close(); throw e; }
  return { call: (name, input) => JSON.parse(JSON.stringify(runVerb(db, name, input, {}, {}) ?? null)), close: () => db.close() };
}

/* A refresh with nothing written: which files it would create, rewrite or remove, and the
   exclude lines it would add. Board text stays out of the answer, which carries only counts. */
export async function checkAgentsOverride(dir, { env = process.env } = {}) {
  let t;
  try { t = target(dir, probe); } catch (e) { if (e instanceof Refused) return { did: 'unreadable', path: e.path }; throw e; }
  if (t.did) return t;
  const [{ sandboxHome }, { rulesBlock }, { normProjectDir }, { repoOf }, { boardCall, boardUrl }] = await Promise.all([
    import('./node-helpers.mjs'), import('./profiles.mjs'), import('./profiles.mjs'), import('./project-id.mjs'), import('./board-call.mjs')]);
  const seam = sandboxHome(env);
  if (seam && seam.problem) throw new Error(seam.problem);
  const url = boardUrl(env);
  const board = /^file:/i.test(url) ? await readOnlyFileBoard(url, env) : { call: (name, input) => boardCall(name, input, { env }), close() {} };
  let got;
  try {
    /* the rules script's own read, with no session or track */
    const at = normProjectDir(t.top);
    const repo = repoOf(at) || undefined;
    const block = rulesBlock(await board.call('rulesFor', { cwd: at, repo, repos: repo ? { [at]: repo } : {} }));
    got = await inputs(t.top, block, board.call);
  } finally { board.close(); }
  const o = overrideText(t.agents, got.rows, got.decisions, { cards: got.cards, top: t.top, max: codexBudget(env, t.top) });
  const restPath = join(t.top, REST);
  let restNow, excludeNow;
  try { restNow = probe(restPath); excludeNow = probe(join(t.common, 'info', 'exclude')) || ''; }
  catch (e) { if (e instanceof Refused) return { did: 'unreadable', path: e.path }; throw e; }
  const p = plan(t.current, o, restNow);
  const excludes = [OVERRIDE, ...(p.rest === 'write' || p.rest === 'same' ? [REST] : [])].filter((n) => !listed(excludeNow, n));
  const current = p.override === 'same' && (p.rest === 'same' || p.rest === 'none' || p.rest === 'theirs') && !excludes.length;
  return { did: current ? 'current' : 'stale', path: t.path, override: p.override, rest: p.rest, restPath, excludes,
    left: o.left, ...(o.left ? { leftBy: o.leftBy } : {}) };
}

/* status runs in whatever folder it is called from, so a link that could lead out of the checkout, or a pipe,
   is refused before it is opened. A link to a plain file beside it (AGENTS.md to CLAUDE.md) stays readable. */
function refuseLink(top, name) {
  const kind = (p) => { try { return lstatSync(p); } catch (e) { if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return null; throw new Refused('could not read ' + p); } };
  const p = join(top, name);
  let s = kind(p);
  if (s && s.isSymbolicLink()) {
    const to = readlinkSync(p).replace(/^\.[\\/]/, '');
    s = to !== '..' && to !== '.' && !/[\\/:]/.test(to) ? kind(join(top, to)) : undefined;
    if (s === undefined || (s && s.isSymbolicLink())) throw new Refused(p + ' is a link, which this check does not follow');
  }
  if (s && !s.isFile() && !s.isDirectory()) throw new Refused(p + ' is not a plain file');
}

/* What general status can tell of this checkout's override with nothing written, started or requested:
   null where AskerDo keeps none, else { did: current | stale | unchecked, path, why }. A board over HTTP
   leaves only AGENTS.md's text to compare, which can prove the file stale and never current. */
export async function overrideHealth(dir, { env = process.env } = {}) {
  const g = dir ? gitOf(String(dir)) : null;
  if (!g) return null;
  const path = join(g.top, OVERRIDE);
  const unchecked = (why) => ({ did: 'unchecked', path, why });
  try {
    refuseLink(g.top, OVERRIDE);
    if (!String(probe(path) || '').includes(OVERRIDE_MARK)) return null;
    for (const name of ['AGENTS.md', REST, '.codex', join('.codex', 'config.toml')]) refuseLink(g.top, name);
    const t = target(dir, probe);
    if (t.did) return null;
    const { boardUrl } = await import('./board-call.mjs');
    const url = boardUrl(env);
    if (/^https?:/i.test(url)) {
      return builtFrom(t.current, t.agents) ? unchecked("it matches AGENTS.md, but the board's part needs a board read")
        : { did: 'stale', path, why: 'AGENTS.md has changed since it was written' };
    }
    if (!/^file:/i.test(url)) return null;
    /* a board file on a network share is a request too */
    if (/^file:(?:[\\/]{2}(?!localhost[\\/])[^\\/]|[\\/]{4})/i.test(url)) return unchecked('the board file is on a network share');
    const r = await checkAgentsOverride(dir, { env });
    if (r.did === 'unreadable') return unchecked('could not read ' + r.path);
    /* a missing exclude line or a leftover rest file changes nothing Codex is told */
    return r.override !== 'same' || r.rest === 'write' ? { did: 'stale', path, why: 'AGENTS.md or the board has changed since it was written' }
      : { did: 'current', path };
  } catch (e) {
    return unchecked(String((e && e.message) || e).replace(/\s+/g, ' ').slice(0, 200));
  }
}
