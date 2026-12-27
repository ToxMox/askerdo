/* What a shell command writes, read from its text alone: pure, so the mod and the local server
   read one way. A file counts only when its name is plain text; a variable, a pattern or a flag not
   known says nothing, never a guess. */
import { programAt, programName } from './proc-match.mjs';

/* The commands of a shell text: { words, writes, body } with redirections apart from the words and a heredoc's
   text as the body, beside { open } and { close } for a subshell, whose folder ends with it (inner: one that fills a value). A word that a
   shell would expand is kept with its $ or backtick. */
export function shellCommands(text) {
  const s = String(text || '');
  const out = [];
  const waiting = [];
  let cmd = { words: [], writes: [], body: '' };
  let word = null;
  let into = null;
  const end = () => {
    if (word !== null) {
      if (into === 'write') cmd.writes.push(word);
      else if (into === null) cmd.words.push(word);
    }
    word = null;
    into = null;
  };
  const next = () => {
    end();
    if (cmd.words.length || cmd.writes.length) out.push(cmd);
    cmd = { words: [], writes: [], body: '' };
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const here = c === '@' && word === null ? /^@(['"])\r?\n/.exec(s.slice(i, i + 4)) : null;
    if (here) {
      const close = s.indexOf('\n' + here[1] + '@', i + 2);
      word = s.slice(i + here[0].length, close < 0 ? s.length : close);
      i = close < 0 ? s.length : close + 2;
    } else if (c === "'" || c === '"') {
      word ??= '';
      for (i++; i < s.length && s[i] !== c; i++) {
        if (c === '"' && s[i] === '\\' && s[i + 1] === '"') i++;
        word += s[i];
      }
    } else if (c === '\n') {
      next();
      while (waiting.length) {
        const { cmd: owner, mark } = waiting.shift();
        const body = [];
        for (let done = false; !done && i < s.length;) {
          const stop = s.indexOf('\n', i + 1);
          const line = s.slice(i + 1, stop < 0 ? s.length : stop).replace(/\r$/, '');
          i = stop < 0 ? s.length : stop;
          if (line.trim() === mark) done = true; else body.push(line);
        }
        owner.body += body.join('\n');
      }
    } else if (c === '<' && s[i + 1] === '<' && s[i + 2] !== '<') {
      end();
      const m = /^<<-?[ \t]*(['"]?)([^\s'"<>;|&()]+)\1/.exec(s.slice(i, i + 200));
      if (m) { waiting.push({ cmd, mark: m[2] }); i += m[0].length - 1; } else i++;
    } else if (c === '>' || c === '<' || (c === '&' && s[i + 1] === '>')) {
      /* 2> names a stream of its own; 1> and &> are the output */
      const stream = word !== null && /^[\d*]$/.test(word) ? word : '';
      if (stream) word = null;
      end();
      if (c === '&') i++;
      while (s[i + 1] === '>' || s[i + 1] === '<' || s[i + 1] === '|') i++;
      if (s[i + 1] === '&') { i++; while (/[\d-]/.test(s[i + 1] || '')) i++; } else into = c !== '<' && (!stream || stream === '1' || stream === '*') ? 'write' : 'skip';
      while (into && (s[i + 1] === ' ' || s[i + 1] === '\t')) i++;
    } else if (c === '(') { const inner = word !== null && word.endsWith('$'); next(); out.push({ open: true, inner }); } else if (c === ')') { next(); out.push({ close: true }); } else if (';|&'.includes(c)) next();
    else if (/\s/.test(c)) end();
    else if (c === '#' && word === null) { while (i + 1 < s.length && s[i + 1] !== '\n') i++; } else word = (word ?? '') + c;
  }
  next();
  return out.map((x) => (x.words ? { ...x, words: plainWords(x.words) } : x)).filter((x) => !x.words || x.words.length || x.writes.length);
}

/* The words from the command itself on: past if, then and the like, a PowerShell assignment and a pair of braces. */
const LEADS = ['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}'];
function plainWords(words) {
  let i = 0;
  while (LEADS.includes(words[i])) i++;
  if (/^\$[\w:]+$/.test(words[i] || '') && /^[+-]?=$/.test(words[i + 1] || '')) i += 2;
  return words.slice(i);
}

/* The program and its arguments: past assignments, env and the like (programAt) and a timeout. */
export function programWords(words) {
  let rest = words.slice(programAt(words.map((w) => w.toLowerCase())));
  if (/^timeout$/i.test(rest[0] || '')) {
    let i = 1;
    while (i < rest.length && rest[i].startsWith('-')) i += /^-[ks]$/.test(rest[i]) ? 2 : 1;
    rest = programWords(rest.slice(i + 1));
  }
  return rest;
}

const absolute = (p) => /^[A-Za-z]:\//.test(p) || p.startsWith('/');
/* A word as an absolute path in `dir`, or null where the text does not settle it. */
function placed(dir, word) {
  let p = String(word || '').replace(/\\/g, '/');
  if (!p || p === '-' || /^[~%&]/.test(p) || /[$`*?[{\n]/.test(p) || /^\/dev\/|^nul$/i.test(p)) return null;
  /* Git Bash spells C:/x as /c/x */
  if (/^\/[a-z]\//i.test(p) && /^[A-Za-z]:\//.test(dir || '')) p = p[1].toUpperCase() + ':' + p.slice(2);
  if (!absolute(p)) { if (!dir) return null; p = dir + '/' + p; }
  const out = [];
  for (const [i, seg] of p.split('/').entries()) {
    if (seg === '.' || (seg === '' && i)) continue;
    if (seg === '..') { if (out.length < 2) return null; out.pop(); } else out.push(seg);
  }
  return out.join('/');
}

/* sed -i and perl -pi: { files, text } where every flag is known */
function inPlace(args, valued, plain) {
  const files = [];
  let text = null;
  let edits = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    const long = /^--(in-place|expression|file|quiet|silent|regexp-extended|separate|null-data)(?:=(.*))?$/.exec(w);
    if (long) {
      if (long[1] === 'in-place') edits = true;
      else if (long[1] === 'expression' || long[1] === 'file') text = (text ?? '') + (long[2] ?? args[++i] ?? '') + '\n';
    } else if (w.startsWith('-') && w.length > 1) {
      for (let j = 1; j < w.length; j++) {
        /* what follows i in its own word is the backup's ending */
        if (w[j] === 'i') { edits = true; break; }
        if (valued.includes(w[j])) { text = (text ?? '') + (w.slice(j + 1) || (args[++i] ?? '')) + '\n'; break; }
        if (!plain.includes(w[j])) return null;
      }
    } else if (w === '' && edits) continue; /* BSD's -i '' */
    else if (text === null) text = w;
    else files.push(w);
  }
  return edits ? { files, text: text ?? '' } : null;
}

/* Set-Content, Add-Content and Out-File: their path and the text they are given */
function contentWrite(args, piped) {
  let path = null;
  let text = null;
  for (let i = 0; i < args.length; i++) {
    const m = /^-([a-z]+)(?::(.*))?$/i.exec(args[i]);
    const name = m ? m[1].toLowerCase() : '';
    if (['path', 'literalpath', 'filepath', 'lp'].includes(name)) path = m[2] ?? args[++i];
    else if (name === 'value') text = m[2] ?? args[++i];
    else if (['encoding', 'width', 'stream', 'erroraction', 'ea'].includes(name)) { if (m[2] === undefined) i++; } else if (['nonewline', 'force', 'append', 'noclobber', 'passthru', 'asbytestream'].includes(name)) continue;
    else if (m) return null;
    else if (path === null) path = args[i];
    else text ??= args[i];
  }
  return path && !path.includes(',') ? { files: [path], text: text ?? piped } : null;
}

/* The files a Python or Node script writes: a write whose file is a string in the text, or a name set once to one. */
const TEXT = (n) => "[rRuUbB]?(['\"`])((?:(?!\\" + n + ")[^\\\\\n]|\\\\.)*)\\" + n;
const SET_ONCE = new RegExp(String.raw`(?:^|[\n;{]|\b(?:const|let|var)\s)[ \t]*([A-Za-z_]\w*)\s*=\s*(?:(?:pathlib\.)?Path\(\s*)?` + TEXT(2) + String.raw`\)?[ \t]*(?=[\r\n;,]|$)`, 'g');
const FIRST = String.raw`\(\s*(?:` + TEXT(1) + String.raw`|([A-Za-z_]\w*))\s*`;
const WRITERS = [
  new RegExp(String.raw`\b(?:writeFile|appendFile)(?:Sync)?` + FIRST + ',', 'g'),
  new RegExp(String.raw`\bopen` + FIRST + String.raw`,\s*(?:mode\s*=\s*)?["'][^"'\n]*[wax+]`, 'g'),
  new RegExp(String.raw`\bPath` + FIRST + String.raw`\)\.write_(?:text|bytes)\(`, 'g'),
  /()()\b([A-Za-z_]\w*)\.write_(?:text|bytes)\(/g,
];
function scriptWrites(code) {
  const names = new Map();
  for (const m of code.matchAll(SET_ONCE)) names.set(m[1], names.has(m[1]) ? null : m[3]);
  const files = [];
  for (const re of WRITERS) for (const m of code.matchAll(re)) {
    const file = m[2] || (names.get(m[3]) ?? '');
    /* the script's own escapes: a doubled backslash is one */
    if (file && !file.includes('${')) files.push(file.replace(/\\\\/g, '\\'));
  }
  return [...new Set(files)];
}

const SHELLS = ['bash', 'sh', 'zsh', 'dash', 'ksh'];
const MOVES = ['cd', 'set-location', 'sl', 'pushd'];
const POWERSHELL = ['pwsh', 'powershell'];

/* [{ path, text }]: each file the command writes, absolute, with the text it is known to put there. */
export function shellEdits(command, cwd, depth = 0) {
  const edits = [];
  const dirs = [];
  let dir = cwd ? placed(null, String(cwd)) : null;
  let said = '';
  const add = (files, text) => { for (const f of files) { const path = placed(dir, f); if (path) edits.push({ path, text: String(text || '') }); } };
  for (const c of shellCommands(command)) {
    if (c.open) { dirs.push(dir); continue; }
    if (c.close) { if (dirs.length) dir = dirs.pop(); continue; }
    const words = programWords(c.words);
    const name = programName((words[0] || '').toLowerCase());
    let args = words.slice(1);
    if (MOVES.includes(name)) {
      const to = args.filter((w) => !/^-(?:[lpe@]|path|literalpath|lp)$/i.test(w));
      dir = to.length === 1 ? placed(dir, to[0]) : null;
      continue;
    }
    /* what a pipe carries on: a literal, or the heredoc cat was given */
    const own = c.body || (['echo', 'printf', 'write-output'].includes(name) ? args.join(' ') : /\s/.test(words[0] || '') ? words[0] : '');
    if (words[0] !== '[[' && words[0] !== '((') add(c.writes, own || said);
    const code = c.body || args[args.findIndex((w) => /^(?:-c|-e|--eval|-[a-z]*c)$/.test(w)) + 1] || '';
    if (SHELLS.includes(name) || POWERSHELL.includes(name)) {
      const at = args.findIndex((w) => (SHELLS.includes(name) ? /^-[a-z]*c$/ : /^-c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?$/i).test(w));
      const inner = at >= 0 ? (SHELLS.includes(name) ? args[at + 1] : args.slice(at + 1).join(' ')) : c.body;
      if (inner && depth < 3) edits.push(...shellEdits(inner, dir, depth + 1));
    } else if (['python', 'python3', 'py', 'node'].includes(name)) add(scriptWrites(code), code);
    else if (name === 'sed' || name === 'perl') {
      const e = inPlace(args, name === 'sed' ? 'efl' : 'e', name === 'sed' ? 'nErsuz' : 'pnlw0');
      if (e) add(e.files, e.text);
    } else if (name === 'tee') add(args.filter((w) => !w.startsWith('-')), own || said);
    else if (['set-content', 'add-content', 'out-file', 'sc', 'ac'].includes(name)) {
      const e = contentWrite(args, said);
      if (e) add(e.files, e.text);
    } else if (name === 'cp' || name === 'mv' || (name === 'git' && args[0] === 'mv')) {
      if (name === 'git') args = args.slice(1);
      const files = args.filter((w) => !w.startsWith('-'));
      const to = files.pop();
      /* more than one source, or a closing slash, means the target is a folder */
      if (files.length && !args.some((w) => /^(?:-t|--target)/.test(w))) add(files.length > 1 || /[\\/]$/.test(to) ? files.map((f) => to.replace(/[\\/]+$/, '') + '/' + f.split(/[\\/]/).pop()) : [to], '');
    }
    said = own;
  }
  return edits;
}
