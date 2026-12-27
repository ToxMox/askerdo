import { agentNote, agentPlan, agentStage, agentTokens, stateNoteNamed } from './mod-core.mjs';
import { stepReports } from './step-reports.mjs';
import { RULES_HEAD, agentsBlockFor } from '../server/rules-block.mjs';

// T3 heads a delegate's brief with its attribution line, then the stock role line.
const ROLE_LINE = /^(?:\[T3 Code: [^\]\n]*\]\r?\n\r?\n)?Act as the (test|implementation|research|review|design) sub-agent for this task\.\r?\n\r?\n/;

const ROW = /^- (.*) \[[^\[\]\n]*\]$/;

// Cache the address for this launch only. A worker can change folders or
// receive a later assignment after the first lookup found no descriptor.
// A new dispatch also wakes the paired helper, when its work file exists.
export async function readDelegateBrief($, thread, launch, dispatched = false) {
  const { cwd, slot, parent } = launch;
  if (!cwd) return;
  const session = await $.session.id();
  if (!session || (slot?.session === session && slot.thread === thread && !await $.fs.exists(slot.file) &&
      !(dispatched && await $.fs.exists(slot.file.replace(/\.dispatch$/, '.work'))))) return;
  const script = $.plugin.root + '/integration/t3/claude-brief.mjs';
  if (!await $.fs.exists(script)) return;
  const result = await $.process.run(['node', script], {
    cwd, timeoutMs: 6000, stdin: JSON.stringify({ thread, session, cwd, parent, ...(dispatched && { dispatched }) }),
  });
  if (result.exitCode !== 0 || !result.stdout) return;
  const { file, text } = JSON.parse(result.stdout);
  if (typeof file === 'string' && /[a-f0-9]{64}\.(brief|dispatch)$/.test(file)) launch.slot = { session, thread, file };
  if (typeof text === 'string') return text;
}

// A rules block's leading rows by text alone: the board and the owner cite sources differently.
function ruleRows(text) {
  const all = String(text).split('\n');
  if (!all[0].startsWith(RULES_HEAD)) return { head: '', rows: [], lines: [], rest: String(text) };
  let n = 1;
  while (n < all.length && ROW.test(all[n])) n++;
  const lines = all.slice(1, n);
  return { head: all[0], lines, rows: lines.map(l => ROW.exec(l)[1]), rest: all.slice(n).join('\n') };
}

// A T3 delegate runs its own Claude main loop. Its assignment confers no
// board or dispatch rights. Keep only the named note and its own job ids.
// `linked` is a chat another PC's chat sent here, whose id does not say so.
export function delegateGuard(thread, linked = false) {
  if (!linked && (typeof thread !== 'string' || !/^thread:delegated-task:[a-zA-Z0-9_.:%-]+$/.test(thread))) return;
  const reports = stepReports();
  let last = 0, step, note = '', asked = false, first, latest, messages = 0, reading = false, prepared = false;
  let given = new Set();
  let jobs = new Set();
  return {
    thread,
    // Moves with each message, which can name another task.
    get messages() { return messages; },
    // Its first message holds its rules already.
    get briefed() { return (first ?? '').includes(RULES_HEAD); },
    brief(text) {
      if (typeof text !== 'string') return;
      if (text !== latest) { latest = text; messages++; }
      if (first === undefined) first = text;
      prepared = text.includes(RULES_HEAD);
      if (!note) note = stateNoteNamed(text);
    },
    // A delegate is a worker: the agents' block of its task and role, never the session's lines.
    // Read without its thread (r.agent unset), its first message tells the role alone.
    rules(r) {
      given = new Set();
      if (!r || !r.inject) return '';
      const role = ROLE_LINE.exec(first ?? '')?.[1];
      const text = r.agent ? r.text : agentsBlockFor(r, role ? [role] : [])?.text || '';
      given = new Set(ruleRows(text).rows);
      return text;
    },
    // The owner's paired brief, read once per call: the host holds it one-use, so a later
    // call may bring a follow-up. Rule rows the worker already holds are not said twice.
    async assignment(read) {
      if (reading || prepared) return '';
      reading = true;
      let text;
      try { text = await read(thread); } finally { reading = false; }
      if (typeof text !== 'string' || !text.trim()) return '';
      const { head, rows, lines, rest } = ruleRows(text);
      if (!head) return text;
      const kept = lines.filter((_, i) => !given.has(rows[i]));
      return [kept.length ? [head, ...kept].join('\n') : '', rest.replace(/^\n+/, '')].filter(Boolean).join('\n\n');
    },
    background(id) {
      if (id) jobs.add(String(id));
    },
    // While reading the queue another Stop can claim the request, or a
    // new turn can start a job with the same id.
    async handback(event, queued) {
      if (asked || event.stop_hook_active || String(event.last_assistant_message ?? '').trim() ||
          !Array.isArray(event.background_tasks)) return '';
      const turn = jobs;
      const pending = event.background_tasks.some(t => t?.status === 'running' && turn.has(t.id));
      if (!pending || await queued() || asked || turn !== jobs) return '';
      asked = true;
      return 'AskerDo: work you started is still running. Give the parent a final report covering what is done, what is still running and why.';
    },
    start() {
      const close = reports.start();
      const mine = step = {};
      return usage => {
        mine.tokens = agentTokens(usage);
        close(true);
      };
    },
    capture() {
      const mine = step;
      if (!mine) return;
      const wait = reports.capture();
      return async policy => {
        if (wait && !await wait()) return;
        if (step !== mine || mine.used || !Number.isSafeInteger(mine.tokens)) return;
        const g = policy();
        if (!g?.on || g.problem) return;
        const { guard } = agentPlan(g);
        const stage = agentStage(mine.tokens, guard, last);
        if (!stage) return;
        mine.used = true;
        last = mine.tokens;
        const text = agentNote(stage, { tokens:last, guard, note:'' });
        return note ? 'Assigned state note: ' + note + '\n' + text : text;
      };
    },
    end() { step = undefined; last = 0; asked = false; jobs = new Set(); },
  };
}
