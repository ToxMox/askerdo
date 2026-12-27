import { handedOn } from '../../lib/mod-core.mjs';
import { display } from './panel.mjs';
import { linkedDispatch, remoteEndPending } from './ui/linkedDispatch.ts';

const NEXT_MAX = 300;
const HIDDEN = /[\p{C}\p{Default_Ignorable_Code_Point}]/gu;
// Beyond display(): other credentials, mail and hosts, home and parent paths, opaque ids.
const PRIVATE = [
  /\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|ASIA|AIza|eyJ)[a-z0-9_-]{4,}|-----BEGIN\b/i,
  /\b(?:\d{1,3}\.){3}\d{1,3}\b/,
  // user@host, but not an "@scope/name" that opens a word.
  /[^\s\p{Ps}\p{Pi}`'"]@\S/u,
  // host:port, but not a clock time or a script's file:line.
  /\p{L}[\p{L}\p{N}_-]*[`*.)]*(?<!\.(?:[cm]?[jt]sx?|json|css|html)):\d{2}/iu,
  // A bare local network name, but not ".env.local" or "settings.local.json".
  /(?<![\p{L}\p{N}_.-])[\p{L}\p{N}_-]+[`*]*(?:\.[\p{L}\p{N}_-]+)*\.(?:local|lan|home\.arpa)(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}])/iu,
  // IPv6, short then full, but not "10:30:15" or "std::vector".
  /(?<![\p{L}\p{N}])(?:[0-9a-f]{1,4}::(?![g-z_])|::[0-9a-f]{1,4}(?![\p{L}\p{N}]))/iu,
  /(?:[0-9a-f]{1,4}:){5}[0-9a-f]/i,
  // A slash after punctuation opens a path. "and/or", "+/-" and "./test" do not.
  /(?:[^\p{L}\p{N}\s.]|[^\s\p{Ps}\p{Pi}`'"]\.)\/[^\s-]/u,
  /(?:pass(?:word|wd|phrase|code)|secret|token|api[ _-]?key)s?["'\u2019\u201d_]*\s+(?:(?:for|to|on)\s+(?:\S+\s+){1,3})?(?:is|are|was)\b/i,
  /\\|\.\.\/|~\w*\/|\$(?:env:)?\w+\/|%\w+%/i,
  /\b(?:[0-9a-f]{32,}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\b/i,
  /\b(?=\w*\d)(?=\w*[a-z])\w{20,}\b/i,
  // "Run t3-workers.test.mjs" is a step, so a bare space needs a solid id after it.
  /\b(?:thread|session|run|turn|node|env|environment|remote|provider|subagent)(?:(?:[-_ ]?id\b\s*[:=#]?\s*|\s*[:=#]\s*|[-_])(?=[\w-]*\d)[\w-]{6,}|\s+(?=[a-z]*\d)[a-z0-9]{8,}\b(?![.-]))/i,
];
// "docs/t3/workers.md:42" names a line in the checkout. These endings are also host
// names ("studio.md:22"), so a bare name, a dotted folder or a port-sized number stays out.
const CHECKOUT_LINE = /(?<![^\s([`'"*])(?:\.\/)?(?:\.?[\w-]+\/)*(?<=\/)[\w-]+\.(?:md|rs|py|sh|ps1|go|cs|toml|ya?ml|txt|sql):\d{1,3}(?:[:-]\d{1,3})?(?![\w/]|[.:@-]\w)/gi;
const plain = text => text.normalize('NFKC').replace(/[\u2044\u2215]/g, '/');
// Compare the visible spelling on both sides. A worker can quote a machine
// label with different emphasis, smart quotes or emoji presentation.
const spelling = value => plain(value).replace(/\s/g, ' ').replace(HIDDEN, '')
  .replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[`*_~]/g, '').replace(/ +/g, ' ').trim().toLowerCase();

function mentions(lower, key) {
  if (!key) return false;
  for (let at = lower.indexOf(key); at >= 0; at = lower.indexOf(key, at + 1))
    if (!/[\p{L}\p{N}]/u.test((lower[at - 1] ?? '') + (lower[at + key.length] ?? ''))) return true;
  return false;
}

function isPrivate(value, ids) {
  const text = plain(value).replace(CHECKOUT_LINE, line => line.replace(/:.*/, ''));
  // display() looks for a path or secret after a space, so markup must not hide one.
  const bare = text.replace(/[`*<>[\]{}|,]/g, ' ').replace(/:(?=~?\/)/g, ': ');
  if ([value, text, bare].some(s => display(s) !== s) || PRIVATE.some(p => p.test(text) || p.test(bare))) return true;
  const lower = plain(value).toLowerCase(), visible = spelling(value);
  return ids.some(id => typeof id === 'string' &&
    (mentions(lower, plain(id).toLowerCase()) || mentions(visible, spelling(id))));
}

// Stock T3 v0.1.16 completes a linked row with this text when the worker left
// no reply. It is T3's own notice, so the result counts as missing.
export const noLinkedReply = row => row.remoteChild != null &&
  row.result === '(The thread in the linked environment ended without a reply.)';

// Skip CommonMark fenced code blocks so quoted examples cannot fake a handoff
// or override a real CONTINUE line outside the fence.
function* reportLines(text) {
  let fence = '';
  for (const line of String(text ?? '').split(/\r\n|[\n\r]/)) {
    const [, mark = '', rest = ''] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    const closes = fence && mark.startsWith(fence) && !rest.trim();
    const opens = !fence && mark && !(mark[0] === '`' && rest.includes('`'));
    if (fence || opens) {
      // A trailing example disqualifies the preceding line as a final instruction.
      if (opens) yield null;
      fence = closes ? '' : fence || mark;
      continue;
    }
    yield line;
  }
}

// The board run needs only "is work left?", so a CONTINUE line in the wrong format still
// counts as open. Its text is never shown, and its "none" never closes an earlier question.
export function reportHandedOn(text) {
  const lines = Array.from(reportLines(text), line => line ?? '');
  const shown = lines.map(line => line.replace(/\t/g, ' ').replace(HIDDEN, '').trim());
  const last = shown.findLastIndex(Boolean);
  // An indented continuation belongs to the final list item. Use the marker
  // only for the outcome. Quoting still requires a single plain final line.
  let start = last;
  while (start > 0 && /^[ \t]/.test(lines[start]) && shown[start - 1]) start--;
  return handedOn(lines.map((line, at) => {
    if (/^\s*CONTINUE:/.test(line)) return line;
    // A list item, heading, other case or whole code span is often an example or prose.
    // It counts only as the last line. A quotation never does.
    const claim = at >= start ? shown[at].replace(/^(?:[-+*]|\d+[.)]|#{1,6})\s+/, '') : shown[at];
    const [, rest] = (at >= start ? /^[*_`]*CONTINUE[*_`]*:(.*)$/i : /^(?![*_]*`[^`]*`[*_]*$)[*_`]*CONTINUE[*_`]*:(.*)$/).exec(claim) ?? [];
    if (rest === undefined) return line;
    const open = 'CONTINUE:' + rest.slice(0, 4096).replace(/[*_`]+$/, '');
    return handedOn(open) ? open : line;
  }).join('\n'));
}

// A follow-up sent while the helper was closed has no board run, so its report cannot be
// tied to one. Say so only when a confirmed run from its own worker thread served this
// task. Both ids are lease-bound agent ids. The runs are this task's board history.
export const unrecordedFollowUp = (runs, session, agent, earlier) => {
  const ours = runs.filter(r => r.session === session && r.worker === 'agent');
  return !ours.some(r => r.agentId === agent) &&
    ours.some(r => r.ended && ['finished', 'handed_on'].includes(r.how) && earlier.includes(r.agentId));
};

// One untrusted claim for the paired owner, who quotes it as data. Never send
// it to the board or the renderer. Withhold a doubtful line instead of masking it.
export function linkedNextStep(threadId, row) {
  if (!row || !linkedDispatch(threadId, row) || remoteEndPending(row) || row.status !== 'completed' ||
      row.resultOmitted || typeof row.result !== 'string') return;
  let last = '', claims = 0;
  for (const line of reportLines(row.result)) {
    if (line === null) {
      last = '';
      continue;
    }
    const shown = line.replace(HIDDEN, '').trim();
    if (shown) last = line;
    if (/^[*_`]*CONTINUE[*_`]*:/i.test(shown)) claims++;
  }
  // display() refuses a longer line anyway. Check the length before its patterns run.
  if (claims !== 1 || last.length > 4096 || /[\v\f\x1c-\x1e\x85\u2028\u2029]/.test(last)) return;
  const found = /^CONTINUE:(.*)$/.exec(last);
  if (!found) return;
  const value = found[1].replace(/\t/g, ' ').replace(HIDDEN, '').replace(/\s+/g, ' ').trim();
  const words = plain(value).replace(/^[^\p{L}\p{N}]+/u, '');
  if (!words || /\bCONTINUE[*_`]*:/i.test(words) || /^<[^>]*>$/.test(value) ||
      /^(?:nothing|no|nil|null|n\/a|not applicable)[^\p{L}\p{N}]*$/iu.test(words) || !handedOn('CONTINUE: ' + words)) return;
  const native = row.nativeTaskRef, remote = row.remoteChild;
  // A provider instance is often just "codex", so its name is no private id. A machine's name is.
  if (isPrivate(value, [threadId, row.id, row.runId, row.parentNodeId, row.providerThreadId, remote.environmentId,
    remote.threadId, remote.runId, remote.label, native && typeof native === 'object' ? native.nativeId : native])) return;
  // Check the whole line first, so the cut never hides why it was withheld.
  const chars = Array.from(value);
  return chars.length > NEXT_MAX ? chars.slice(0, NEXT_MAX - 1).join('').trimEnd() + '\u2026' : value;
}
