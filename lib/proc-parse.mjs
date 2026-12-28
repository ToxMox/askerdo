/* The procedure file parser (docs/procedures/README.md is the contract): pure,
   so the mod checks a card it sees written the way the scan reads it. */
import { normPath } from './proc-match.mjs';

export const PROC_DIR = 'docs/procedures';
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const HEADINGS = ['Trigger', 'Preconditions', 'Steps', 'Verify', 'References'];
const FRONT_KEYS = ['name', 'title', 'summary', 'triggers', 'repos', 'everywhere', 'live', 'record'];
const RUN_FENCES = ['sh', 'powershell'];
/* a file in PROC_DIR that is a card: the README is the contract and a leading _ keeps a draft out */
export const isCardName = (n) => n.endsWith('.md') && n !== 'README.md' && !n.startsWith('_');
const RECORD_TARGET = /^(?:Q\d+|(?:WS|PR|P|T|TH|K)-\d+(?:\.\d+)?)$/;
const REPO_NAME = /^[a-z0-9][a-z0-9-]*$/;
/* `../` once or more, then plain folder names */
const BESIDE = /^(?:\.\.\/)+(?:(?!\.{1,2}(?:\/|$))[^/]+(?:\/|$))+$/;

/* ---- the frontmatter: the YAML subset the contract uses ----------------- */

function yamlScalar(raw, where) {
  const s = raw.trim();
  if (s.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(s)) throw new Error(where + ': unterminated single-quoted value');
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.startsWith('"')) {
    try { return JSON.parse(s); } catch { throw new Error(where + ': bad double-quoted value'); }
  }
  if (s.startsWith('[')) {
    if (!s.endsWith(']')) throw new Error(where + ': unterminated list');
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    const items = [];
    let cur = '';
    let q = '';
    for (const c of inner) {
      if (q) { cur += c; if (c === q) q = ''; continue; }
      if (c === "'" || c === '"') { q = c; cur += c; continue; }
      if (c === ',') { items.push(cur); cur = ''; continue; }
      cur += c;
    }
    items.push(cur);
    return items.map((x) => yamlScalar(x, where));
  }
  if (s.startsWith('{')) {
    if (s === '{}') return {};
    throw new Error(where + ': write a map as indented lines, not {...}');
  }
  if (/^[`*&!|>%@]/.test(s)) throw new Error(where + ': quote a value that starts with ' + s[0]);
  const plain = s.replace(/\s+#.*$/, '');
  if (/:\s/.test(plain)) throw new Error(where + ': quote a value that contains ": "');
  return plain;
}

export function parseYaml(text) {
  const lines = String(text).split('\n').map((raw, i) => ({ raw: raw.replace(/\r$/, ''), n: i + 1 }))
    .filter((l) => l.raw.trim() && !/^\s*#/.test(l.raw));
  for (const l of lines) if (/^\s*\t/.test(l.raw)) throw new Error('line ' + l.n + ': a tab in the indentation');
  let i = 0;
  const ind = (l) => /^ */.exec(l.raw)[0].length;
  const isItem = (l, at) => ind(l) === at && /^-(?:\s|$)/.test(l.raw.slice(at));
  function node(at) {
    return isItem(lines[i], at) ? list(at) : map(at);
  }
  function map(at) {
    const out = {};
    while (i < lines.length && ind(lines[i]) >= at) {
      const l = lines[i];
      if (ind(l) > at) throw new Error('line ' + l.n + ': unexpected indentation');
      if (isItem(l, at)) throw new Error('line ' + l.n + ': a list item where a key belongs');
      const m = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/.exec(l.raw.slice(at));
      if (!m) throw new Error('line ' + l.n + ': expected "key: value"');
      if (Object.hasOwn(out, m[1])) throw new Error('line ' + l.n + ': ' + m[1] + ' appears twice');
      i++;
      if (m[2] !== undefined && m[2].trim() !== '') out[m[1]] = yamlScalar(m[2], 'line ' + l.n);
      else if (i < lines.length && (ind(lines[i]) > at || isItem(lines[i], at))) out[m[1]] = node(ind(lines[i]));
      else out[m[1]] = null;
    }
    return out;
  }
  function list(at) {
    const out = [];
    while (i < lines.length && isItem(lines[i], at)) {
      const l = lines[i];
      const rest = l.raw.slice(at + 1).replace(/^\s+/, '');
      if (/^[A-Za-z_][\w-]*:(?:\s|$)/.test(rest)) {
        lines[i] = { raw: ' '.repeat(at + 2) + rest, n: l.n };
        out.push(map(at + 2));
      } else {
        i++;
        out.push(rest ? yamlScalar(rest, 'line ' + l.n) : null);
      }
    }
    return out;
  }
  if (!lines.length) return {};
  if (ind(lines[0]) !== 0) throw new Error('line ' + lines[0].n + ': the frontmatter starts indented');
  const out = map(0);
  if (i < lines.length) throw new Error('line ' + lines[i].n + ': unexpected indentation');
  return out;
}

/* ---- the file ----------------------------------------------------------- */

const strList = (v, key, errors) => {
  if (v === null || v === undefined) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !x.trim())) {
    errors.push(key + ' must be a list of non-empty text');
    return [];
  }
  return v.map((x) => x.trim());
};

/* `target` of a References bullet: a URL, a store record, or a repo path with
   an optional `::symbol`, maybe in another covered repo (`<repo>:<path>`). */
export function refTarget(target, repos = {}) {
  const t = String(target).trim();
  if (/^https?:\/\//i.test(t)) return { kind: 'url', target: t };
  if (RECORD_TARGET.test(t)) return { kind: 'record', target: t };
  const cut = t.indexOf('::');
  let path = cut < 0 ? t : t.slice(0, cut);
  const symbol = cut < 0 ? '' : t.slice(cut + 2);
  let repo = 'self';
  const m = /^([a-z0-9][a-z0-9-]*):(?!\/)(.+)$/.exec(path);
  if (m && !/^[a-z]$/i.test(m[1])) {
    if (!Object.hasOwn(repos, m[1])) return { kind: 'error', target: t, error: 'names repo ' + m[1] + ', which repos does not list' };
    repo = m[1];
    path = m[2];
  }
  if (/^[A-Za-z]:[\\/]/.test(path) || path.startsWith('/')) return { kind: 'error', target: t, error: 'is absolute; references are repo-relative' };
  if (!path) return { kind: 'error', target: t, error: 'names no path' };
  return { kind: 'path', target: t, repo, path, symbol };
}

/* The body, split by H2 into items: text lines, fences with their tag, H3s. */
function bodySections(body, errors) {
  const lines = body.split('\n');
  const h1 = [];
  const sections = [];
  let cur = null;
  let fence = null;
  lines.forEach((raw, idx) => {
    const line = raw.replace(/\r$/, '');
    const fm = /^(`{3,}|~{3,})\s*([A-Za-z0-9_-]*)/.exec(line);
    if (fence) {
      if (fm && line.trim().startsWith(fence.mark) && !fm[2]) { fence = null; return; }
      fence.lines.push(line);
      return;
    }
    if (fm) {
      fence = { type: 'fence', mark: fm[1], tag: fm[2].toLowerCase(), lines: [] };
      if (cur) cur.items.push(fence);
      return;
    }
    if (/^# /.test(line)) { h1.push({ text: line.slice(2).trim(), before: sections.length }); return; }
    if (/^## /.test(line)) { cur = { name: line.slice(3).trim(), items: [], line: idx + 1 }; sections.push(cur); return; }
    if (/^#### /.test(line)) { if (cur) cur.items.push({ type: 'text', line }); return; }
    if (/^### /.test(line)) { if (cur) cur.items.push({ type: 'h3', text: line.slice(4).trim() }); else errors.push('an H3 before any H2'); return; }
    if (cur) cur.items.push({ type: 'text', line });
    else if (line.trim() && !h1.length) errors.push('text before the title');
  });
  if (fence) errors.push('an unterminated code fence');
  return { h1, sections };
}

const textLines = (sec) => sec.items.filter((x) => x.type === 'text').map((x) => x.line);

/* Bullets of a section: `- ` lines with their indented continuations. */
function bullets(sec, what, errors) {
  const out = [];
  for (const it of sec.items) {
    if (it.type !== 'text') { errors.push(what + ' holds only bullets'); continue; }
    if (!it.line.trim()) continue;
    if (/^- /.test(it.line)) out.push(it.line.slice(2).trim());
    else if (/^\s+\S/.test(it.line) && out.length) out[out.length - 1] += ' ' + it.line.trim();
    else errors.push(what + ' holds only bullets: ' + it.line.trim().slice(0, 60));
  }
  return out;
}

/* One file against the contract. `fileName` is `<slug>.md`. Errors are MUSTs
   (no card); the lint for paths missing from References is a warning. */
export function parseProcedure(text, fileName) {
  const errors = [];
  const src = String(text).replace(/\r\n/g, '\n');
  const slug = String(fileName || '').replace(/\.md$/, '');
  if (!src.startsWith('---\n')) return { ok: false, errors: ['no frontmatter: the file starts with ---'] };
  const end = src.indexOf('\n---\n', 3);
  if (end < 0) return { ok: false, errors: ['the frontmatter is not closed with ---'] };
  let fm;
  try { fm = parseYaml(src.slice(4, end + 1)); } catch (e) { return { ok: false, errors: ['frontmatter ' + e.message] }; }
  for (const k of Object.keys(fm)) if (!FRONT_KEYS.includes(k)) errors.push('unknown frontmatter key: ' + k);
  if (!SLUG_RE.test(slug)) errors.push('the file name ' + fileName + ' is not a procedure name');
  if (fm.name !== slug) errors.push('name must equal the file name (' + slug + ')');
  const title = typeof fm.title === 'string' ? fm.title.trim() : '';
  if (!title) errors.push('title is required');
  const summary = typeof fm.summary === 'string' ? fm.summary.trim() : '';
  if (!summary) errors.push('summary is required');
  else if (summary.length > 200) errors.push('summary is over 200 characters');
  /* a card for every project; its steps run wherever the session is, so it names no other repo */
  const ew = fm.everywhere === undefined || fm.everywhere === null ? 'false' : String(fm.everywhere);
  if (!['true', 'false'].includes(ew)) errors.push('everywhere is true or false');
  const everywhere = ew === 'true';
  /* a card for the live install, which a sandboxed command never draws */
  const lv = fm.live === undefined || fm.live === null ? 'false' : String(fm.live);
  if (!['true', 'false'].includes(lv)) errors.push('live is true or false');
  const live = lv === 'true';
  /* the mod records a clean run only for a card whose one command is the whole run */
  const rec = fm.record === undefined || fm.record === null ? 'session' : String(fm.record);
  if (!['command', 'session'].includes(rec)) errors.push('record is command or session');
  const repos = {};
  if (everywhere && fm.repos && typeof fm.repos === 'object' && Object.keys(fm.repos).length) errors.push('an everywhere card takes no repos');
  if (fm.repos !== undefined && fm.repos !== null) {
    if (typeof fm.repos !== 'object' || Array.isArray(fm.repos)) errors.push('repos is a map of <short name>: <root>');
    else {
      for (const [k, v] of Object.entries(fm.repos)) {
        if (!REPO_NAME.test(k) || k === 'self') errors.push('repos: ' + k + ' is not a short repo name');
        else if (typeof v !== 'string' || !(/^[A-Za-z]:\//.test(v) || v.startsWith('/') || BESIDE.test(v)) || v.includes('\\')) {
          errors.push('repos: ' + k + ' needs its place beside this repo (../its-folder) or an absolute root, with forward slashes');
        } else repos[k] = normPath(v);
      }
    }
  }
  const trig = fm.triggers;
  const triggers = { words: [], commands: [], files: [] };
  if (!trig || typeof trig !== 'object' || Array.isArray(trig)) errors.push('triggers is required: a map of words, commands, files');
  else {
    for (const k of Object.keys(trig)) if (!['words', 'commands', 'files'].includes(k)) errors.push('unknown trigger list: ' + k);
    triggers.words = strList(trig.words, 'triggers.words', errors).map((w) => w.toLowerCase());
    triggers.commands = strList(trig.commands, 'triggers.commands', errors);
    const files = trig.files === null || trig.files === undefined ? [] : trig.files;
    if (!Array.isArray(files)) errors.push('triggers.files must be a list');
    else {
      for (const f of files) {
        let glob;
        let contains = '';
        if (typeof f === 'string') glob = f.trim();
        else if (f && typeof f === 'object' && !Array.isArray(f)) {
          for (const k of Object.keys(f)) if (!['glob', 'contains'].includes(k)) errors.push('triggers.files takes glob and contains, not ' + k);
          glob = typeof f.glob === 'string' ? f.glob.trim() : '';
          if (f.contains !== undefined && (typeof f.contains !== 'string' || !f.contains)) errors.push('triggers.files contains must be text');
          else contains = f.contains || '';
        }
        if (!glob) { errors.push('a triggers.files entry needs a glob'); continue; }
        const t = refTarget(glob, repos);
        if (t.kind === 'error') { errors.push('triggers.files ' + glob + ' ' + t.error); continue; }
        if (glob.includes(' | ')) { errors.push('triggers.files ' + glob + ' holds " | "'); continue; }
        triggers.files.push({ repo: t.kind === 'path' ? t.repo : 'self', glob: t.kind === 'path' ? t.path : glob, contains });
      }
    }
    if (!triggers.words.length && !triggers.commands.length && !triggers.files.length) errors.push('triggers needs at least one non-empty list');
  }

  const { h1, sections } = bodySections(src.slice(end + 5), errors);
  if (h1.length !== 1) errors.push('the body needs exactly one H1, found ' + h1.length);
  else {
    if (title && h1[0].text !== title) errors.push('the H1 must equal the title');
    if (h1[0].before > 0) errors.push('the H1 comes before the first H2');
  }
  const names = sections.map((s) => s.name);
  if (names.join('|') !== HEADINGS.join('|')) errors.push('the H2 headings must be ' + HEADINGS.map((h) => '## ' + h).join(', ') + ', in order, once each');
  const sec = Object.fromEntries(sections.map((s) => [s.name, s]));
  const commands = [];
  const backticks = [];
  const refs = [];
  if (sec.Trigger) {
    if (!textLines(sec.Trigger).some((l) => l.trim())) errors.push('## Trigger is empty');
    if (sec.Trigger.items.some((x) => x.type === 'h3')) errors.push('an H3 outside ## Steps');
  }
  if (sec.Preconditions) {
    const list = bullets(sec.Preconditions, '## Preconditions', errors);
    if (!list.length) errors.push('## Preconditions needs at least one bullet (- None.)');
    for (const b of list) {
      const m = / check: `([^`]+)`/.exec(b);
      if (m) commands.push({ section: 'Preconditions', line: m[1].trim() });
    }
  }
  if (sec.Steps) {
    let n = 0;
    let seenText = false;
    for (const it of sec.Steps.items) {
      if (it.type === 'h3') {
        const m = /^(\d+)\.\s+\S/.exec(it.text);
        if (!m) errors.push('a step heading is "### <n>. <title>": ' + it.text.slice(0, 60));
        else if (Number(m[1]) !== n + 1) errors.push('steps are numbered from 1 with no gaps (found ' + m[1] + ' after ' + n + ')');
        n = m ? Number(m[1]) : n + 1;
      } else if (!n && (it.type === 'fence' || it.line.trim())) seenText = true;
    }
    if (seenText) errors.push('## Steps holds only H3 steps');
    if (!n) errors.push('## Steps needs at least one step');
  }
  if (sec.Verify) {
    if (sec.Verify.items.some((x) => x.type === 'h3')) errors.push('an H3 outside ## Steps');
    if (!sec.Verify.items.some((x) => x.type === 'fence' && RUN_FENCES.includes(x.tag))) errors.push('## Verify needs an sh or powershell fence');
    if (!textLines(sec.Verify).some((l) => /^- expect: \S/.test(l))) errors.push('## Verify needs a "- expect: " bullet');
  }
  for (const name of ['Steps', 'Verify']) {
    if (!sec[name]) continue;
    for (const [block, it] of sec[name].items.entries()) {
      if (it.type === 'fence' && RUN_FENCES.includes(it.tag)) {
        for (const l of it.lines) if (l.trim() && !l.trim().startsWith('#')) commands.push({ section: name, line: l.trim(), block });
      } else if (it.type === 'text') {
        for (const m of it.line.matchAll(/`([^`]+)`/g)) backticks.push({ section: name, token: m[1] });
      }
    }
  }
  if (sec.References) {
    if (sec.References.items.some((x) => x.type === 'h3')) errors.push('an H3 outside ## Steps');
    for (const b of bullets(sec.References, '## References', errors)) {
      const m = /^`([^`]+)`: \S/.exec(b);
      if (!m) { errors.push('a References bullet starts with one backticked target, then ": ": ' + b.slice(0, 60)); continue; }
      const t = refTarget(m[1], repos);
      const was = t.kind === 'path' ? /\(in git at ([0-9a-f]{7,64})\)/.exec(b) : null;
      if (t.kind === 'error') errors.push('reference ' + m[1] + ' ' + t.error);
      else refs.push(was ? { ...t, history: was[1] } : t);
    }
    if (!refs.length && !errors.some((e) => e.startsWith('a References'))) errors.push('## References needs at least one bullet');
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, errors: [], proc: { slug, title, summary, triggers, repos, commands, backticks, refs, ...(everywhere ? { everywhere } : {}), ...(live ? { live } : {}), ...(rec === 'command' ? { record: rec } : {}) } };
}

/* the card file name a path ends in (`<slug>.md` under a procedures folder), else '' */
export function cardFileOf(path) {
  const m = /(?:^|\/)docs\/procedures\/([^/]+)$/.exec(String(path || '').replace(/\\/g, '/'));
  return m && isCardName(m[1]) ? m[1] : '';
}

/* a card file a call just wrote, read as the scan reads it, so a broken one is told in the
   same turn; '' when the path is no card or the file parses. */
export function cardFault(path, text) {
  const name = cardFileOf(path);
  if (!name || typeof text !== 'string') return '';
  const r = parseProcedure(text, name);
  if (r.ok) return '';
  const more = r.errors.length > 3 ? ' (and ' + (r.errors.length - 3) + ' more)' : '';
  return 'AskerDo procedure check: ' + PROC_DIR + '/' + name + ' breaks the parse contract in ' + PROC_DIR
    + '/README.md, so the board cannot read it: ' + r.errors.slice(0, 3).join('; ') + more + '. Fix the file before you end this turn.';
}
