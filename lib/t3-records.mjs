/* The records a Codex or Antigravity thread's own calls touch. Its hooks already ask this PC's local server at
   every step and name their transcript, so the server reads the finished calls there and matches them as the mod does
   for Claude: nothing new is installed or trusted on any PC. A sub-agent of Codex's own has a transcript to itself. OpenAI calls that file's format no stable interface, so a
   row not known says nothing. */
import { closeSync, existsSync, fstatSync, openSync, readSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { matchCall } from './proc-match.mjs';
import { callSubject, recordHits } from './record-hits.mjs';
import { checkoutFinder } from './same-repo.mjs';

/* the most one look reads: a thread that ran on unheard for longer starts from here */
const MOST = 16 << 20;
const KEPT = 1000;
const kept = (told) => told.slice(-KEPT);
const parsed = (text) => { try { return JSON.parse(text); } catch { return null; } };
/* Codex names a command's folder as a file: address and a changed file as a path */
const plain = (path) => { try { return fileURLToPath(path); } catch { return String(path).replace(/^\\\\\?\\/, ''); } };

/* What each finished command and file change of a Codex row was. */
function codexCalls(row, cwd) {
  if (!/"type":"item_completed"/.test(row.slice(0, 400)) || !/"type":"(?:CommandExecution|FileChange)"/.test(row.slice(0, 800))) return [];
  const item = parsed(row)?.payload?.item;
  if (item?.type === 'CommandExecution' && Array.isArray(item.command) && item.status !== 'declined') {
    /* the shell line Codex builds: the shell, its flags, then the script */
    const command = /^-(?:l?c|command)$/i.test(item.command.at(-2) ?? '') ? item.command.at(-1) : item.command.map((w) => (/\s/.test(w) ? '"' + w + '"' : w)).join(' ');
    return [{ tool: 'Bash', cwd, shellCwd: item.cwd ? plain(item.cwd) : cwd, input: { command: String(command ?? '') } }];
  }
  if (item?.type !== 'FileChange' || item.status === 'declined') return [];
  return Object.entries(item.changes ?? {}).flatMap(([path, change]) => {
    const text = typeof change?.unified_diff === 'string' ? change.unified_diff.split('\n').filter((l) => l.startsWith('+')).map((l) => l.slice(1)).join('\n') : String(change?.content ?? '');
    return [path, change?.move_path].filter(Boolean).map((file) => ({ tool: 'Edit', cwd, input: { file_path: plain(file), new_string: text } }));
  });
}

/* transcript.jsonl writes each argument as JSON in a string and cuts long ones; the full one beside it has them as they were. */
const value = (v) => { if (typeof v !== 'string' || !/^["[{]/.test(v)) return v; const p = parsed(v); return p === null ? v : p; };
function antigravityCalls(row, cwd) {
  if (!row.includes('"tool_calls"')) return [];
  return (parsed(row)?.tool_calls ?? []).flatMap(({ name, args } = {}) => {
    const a = Object.fromEntries(Object.entries(args ?? {}).map(([k, v]) => [k, value(v)]));
    if (name === 'run_command' && typeof a.CommandLine === 'string') return [{ tool: 'Bash', cwd, shellCwd: a.Cwd || cwd, input: { command: a.CommandLine } }];
    if (typeof a.Path !== 'string') return [];
    const file_path = a.Path.replace(/^\/(?=[A-Za-z]:[\\/])/, '');
    if (name === 'read_file') return [{ tool: 'Read', cwd, input: { file_path } }];
    if (name === 'write_file') return [{ tool: 'Write', cwd, input: { file_path, content: String(a.Content ?? '') } }];
    if (name !== 'edit_file') return [];
    const edits = Array.isArray(a.Edits) ? a.Edits : [];
    return [{ tool: 'Edit', cwd, input: { file_path, new_string: [a.Replacement, ...edits.map((e) => e?.Replacement)].filter(Boolean).join('\n') } }];
  });
}
const CALLS = { codex: codexCalls, antigravity: antigravityCalls };

/* The rows after byte `from`: { rows, end }, whole lines only. No `from` reads none and answers where the file ends now. */
function rowsAfter(file, from) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const { size } = fstatSync(fd);
    if (!Number.isSafeInteger(from) || from > size) return { rows: [], end: size };
    const start = Math.max(from, size - MOST), bytes = Buffer.alloc(size - start);
    let at = 0;
    for (let n; at < bytes.length && (n = readSync(fd, bytes, at, bytes.length - at, start + at)) > 0;) at += n;
    const last = bytes.lastIndexOf(10, at - 1);
    if (last < 0) return { rows: [], end: from };
    const rows = bytes.toString('utf8', 0, last).split('\n');
    return { rows: start > from ? rows.slice(1) : rows, end: start + last + 1 };
  } catch { return { rows: [], end: from }; } finally { if (fd !== undefined) closeSync(fd); }
}
const fullOf = (file) => { const full = file.replace(/transcript\.jsonl$/, 'transcript_full.jsonl'); return existsSync(full) ? full : file; };

/* call(verb, input) asks the board; stamp() moves when anything on it does, so an unchanged board is asked once a folder;
   lost tells a transcript row that took the earlier words from the model. */
export function createThreadRecords({ call, stamp = () => undefined, lost }) {
  const indexes = new Map();
  async function indexOf(cwd, knowledge) {
    const key = cwd + '|' + knowledge, mark = stamp(), had = indexes.get(key);
    /* a board that is away leaves the last read standing */
    if (had && (mark === undefined || had.mark === mark)) return had.index;
    const { ownerPointers } = await import('../integration/t3/owner-pointers.mjs');
    const index = await ownerPointers(call, cwd, knowledge);
    if (!index || index.unavailable) {
      if (had) return had.index;
      throw new Error('the records could not be read');
    }
    indexes.delete(key);
    indexes.set(key, { mark, index });
    if (indexes.size > 50) indexes.delete(indexes.keys().next().value);
    return index;
  }

  /* { text, state }: what the calls since `was` touch that this thread was not told, and what to keep for the next look.
     fresh: the earlier words are gone from the model. */
  return async function look({ provider, cwd, transcript, was, fresh, knowledge = true }) {
    let told = fresh ? [] : Array.isArray(was?.told) ? was.told : [];
    if (typeof transcript !== 'string') return { text: '', state: { ...was, told } };
    const file = provider === 'antigravity' ? fullOf(transcript) : transcript;
    let { rows, end } = rowsAfter(file, was?.file === file ? was.read : undefined);
    const state = () => ({ file, read: end, told: kept(told) });
    if (fresh) rows = rows.slice(rows.findLastIndex((r) => lost[provider].test(r.slice(0, 400))) + 1 || rows.length);
    const calls = rows.flatMap((r) => CALLS[provider](r, cwd));
    if (!calls.length) return { text: '', state: state() };
    const index = await indexOf(cwd, knowledge);
    const { patterns } = index;
    if (!patterns.length) return { text: '', state: state() };
    const records = patterns.map((p) => ({ ...p, project: index.root ?? cwd }));
    const decisions = records.filter((p) => !p.procedure), cards = records.filter((p) => p.procedure), checkoutOf = checkoutFinder(cwd);
    const whys = new Map();
    let subject = '';
    for (const c of calls) {
      const hits = [...await recordHits(decisions, c, checkoutOf), ...matchCall(cards, c).map((h) => ({ decision: h.card, why: h.why }))];
      for (const h of hits) {
        const name = index.recordOf(h.decision.id);
        if (told.includes(name)) continue;
        told = [...told, name];
        const said = callSubject(c.tool, c.input, cwd);
        subject = !subject || subject === said ? said : 'these calls';
        whys.set(h.decision.id, h.why);
      }
    }
    return { text: whys.size ? index.notes(whys, subject) : '', state: state() };
  };
}
