/* Which records a tool call touches, wherever it works: decisionHits asked of the call itself, of each
   file a shell command writes, and of every other checkout of the repo those files lie in. Pure, so the mod and
   the local server match one way. */
import { READ_TOOLS, SEARCH_TOOLS, callSubject as subjectOf, decisionHits, shellLooks, turnCommands as ranCommands } from './decision-match.mjs';
import { COMMAND_TOOLS, FILE_TOOLS, programName } from './proc-match.mjs';
import { programWords, shellCommands, shellEdits } from './shell-edits.mjs';

const slashed = (p) => String(p || '').trim().replace(/\\/g, '/').replace(/(.)\/+$/, '$1');
const absolute = (p) => /^[A-Za-z]:\//.test(p) || p.startsWith('/');
const same = (a, b) => slashed(a).toLowerCase() === slashed(b).toLowerCase();

/* The files the call names, absolute. */
function pathsOf({ tool, input, cwd }) {
  const p = slashed(input.file_path || input.notebook_path || input.path);
  if (![...FILE_TOOLS, ...READ_TOOLS, ...SEARCH_TOOLS].includes(tool) || !p) return [];
  return [absolute(p) || !cwd ? p : slashed(cwd) + '/' + p];
}

/* [{ decision, why }]. checkoutOf(path)
   answers the top of the checkout a file lies in when that is this project's repo, else ''; it may be a promise. */
export async function recordHits(rows, call, checkoutOf) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return [];
  const { tool, cwd, shellCwd } = call;
  const input = call.input && typeof call.input === 'object' ? call.input : {};
  const hits = new Map(), byId = new Map(list.map((d) => [d && d.id, d]));
  const add = (found) => { for (const h of found) if (!hits.has(h.decision.id)) hits.set(h.decision.id, { decision: byId.get(h.decision.id), why: h.why }); };
  add(decisionHits(list, { ...call, input }));
  const calls = [{ ...call, input }];
  let paths = pathsOf({ tool, input, cwd });
  if (COMMAND_TOOLS.includes(tool)) {
    const edits = shellEdits(input.command, shellCwd || cwd);
    for (const e of edits) calls.push({ tool: 'Edit', cwd, input: { file_path: e.path, new_string: e.text } });
    paths = [...edits, ...shellLooks(input.command, shellCwd || cwd)].map((x) => x.path);
  }
  for (const c of calls.slice(1)) add(decisionHits(list, c));
  const homes = [...new Set(list.map((d) => d && d.project).filter(Boolean))];
  const tops = new Set();
  for (const p of paths) {
    const top = await checkoutOf(p);
    if (top && !homes.some((h) => same(h, top))) tops.add(slashed(top));
  }
  for (const top of tops) {
    const there = list.map((d) => ({ ...d, project: top }));
    for (const c of calls) add(decisionHits(there, c));
  }
  return [...hits.values()];
}

/* The commands of a text as they name themselves: no redirection, assignment, wrapper or shell word in front. */
const SHELL_WORDS = ['for', 'case', 'esac', 'fi', 'done', 'in', 'function', 'export', 'set', 'unset', 'local', 'return', 'exit', 'true', 'false',
  ':', '[', '[[', 'test', 'sleep', 'wait', 'cd', 'set-location', 'sl', 'pushd', 'popd', 'param', 'try', 'catch', 'finally', 'foreach'];
function named(command) {
  const inner = [], out = [];
  for (const c of shellCommands(command)) {
    if (c.open) { inner.push(c.inner || inner.at(-1) === true); continue; }
    if (c.close) { inner.pop(); continue; }
    const [first = '', ...rest] = programWords(c.words);
    const program = /\s/.test(first) ? programName(first) : first;
    /* what only fills a value ($(git rev-parse HEAD)) is no command of its own */
    if (!inner.at(-1) && program.length > 1 && /[a-z]/i.test(program) && !/[^\w.~/\\:@-]/.test(program) && !SHELL_WORDS.includes(program.toLowerCase())) out.push([program, ...rest]);
  }
  return out;
}

/* callSubject, with a command named by its program (git push), never by what stands before it. */
export function callSubject(tool, input, cwd) {
  if (!COMMAND_TOOLS.includes(tool)) return subjectOf(tool, input, cwd);
  const command = named(input && input.command).map((w) => w.map(quote).join(' '))[0];
  return command ? subjectOf(tool, { command }, cwd) : 'this command';
}

/* A word as it can be read back; one that is no plain word ends the fragment there anyway. */
const quote = (w) => (/^[^\s'"`$;|&()<>#]+$/.test(w) ? w : '"a b"');

/* a test run is every session's own upkeep, and an inline script or a file moved about is one turn's own */
const TESTS = ['pytest', 'jest', 'vitest', 'mocha'];
const FILE_WORK = ['sed', 'perl', 'cp', 'mv', 'tee', 'mkdir', 'touch', 'set-content', 'add-content', 'out-file', 'new-item', 'copy-item', 'move-item',
  'jq', 'awk', 'sort', 'uniq', 'cut', 'tr', 'xargs', 'date', 'pwd', 'which'];
const GIT_LOOKS = ['rev-parse', 'rev-list', 'ls-files', 'ls-remote', 'merge-base', 'cat-file', 'describe', 'reflog'];
function passing(words) {
  const [first, ...rest] = words.map((w) => w.toLowerCase());
  const name = programName(first);
  if (TESTS.includes(name) || FILE_WORK.includes(name)) return true;
  if (name === 'git') return GIT_LOOKS.includes(rest.find((w, i) => !w.startsWith('-') && rest[i - 1] !== '-c'));
  if (['node', 'python', 'python3', 'py', 'bash', 'sh', 'pwsh', 'powershell'].includes(name)) {
    return !rest.length || rest.some((w) => w === '--test' || /(?:^|[\\/])run-tests\.\w+$/.test(w) || w === 'pytest') || /^(?:-|-[a-z]*[cep]|--eval|--print|--input-type=\w+|-command)$/.test(rest[0]);
  }
  if (['npm', 'pnpm', 'yarn', 'bun', 'npx', 'cargo', 'go', 'flutter', 'dart', 'dotnet'].includes(name)) return /^(?:t|test(?::.*)?|vitest|jest|mocha)$/.test(rest[0] === 'run' ? rest[1] || '' : rest[0] || '');
  return false;
}

/* turnCommands over the commands as they name themselves, so no shell leftover is ever kept as a ruling's command. */
export const turnCommands = (calls) => ranCommands((Array.isArray(calls) ? calls : []).map((c) => (c && COMMAND_TOOLS.includes(c.tool)
  ? { tool: c.tool, input: { command: hub(c) ? c.input.command : named(c.input && c.input.command).filter((w) => !passing(w)).map((w) => w.map(quote).join(' ')).join('\n') } } : c)));
/* a call of AskerDo's own command stays whole, for ranCommands to leave out */
const hub = (c) => /askerdo[\\/]cli\.mjs|bin[\\/]askerdo\.mjs/.test(String((c.input && c.input.command) || ''));
