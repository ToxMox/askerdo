// A local read for the owning chat's shell. The thread and checkout locate
// the helper, never a board or a session to impersonate. The separate key
// grants only reads. Task and rule text stay in memory.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join, normalize } from 'node:path';

export function workKey(thread, cwd) {
  if (typeof thread !== 'string' || !/^[a-zA-Z0-9_:-]{1,1024}$/.test(thread) || !isAbsolute(cwd)) return;
  const dir = normalize(cwd).replace(/[\\/]$/, '');
  return createHash('sha256').update(JSON.stringify([thread, process.platform === 'win32' ? dir.toLowerCase() : dir])).digest('hex');
}

export function noticeKey({ provider, nativeId, cwd }) {
  if (!['codex', 'antigravity'].includes(provider) || typeof nativeId !== 'string' || !nativeId) return;
  return workKey(provider + ':' + nativeId, cwd);
}

export function briefTasks(audience, value) {
  if (value === undefined) return [];
  const ids = typeof value === 'string' ? value.split(',') : [];
  if (!audience?.startsWith('worker:') || !ids.length || ids.length > 5 || new Set(ids).size !== ids.length ||
      !ids.every(id => /^T-[1-9][0-9]{0,8}$/.test(id))) throw new Error('Invalid worker tasks');
  return ids;
}

export function readOwnerWork(directory, thread, cwd, audience, tasks) {
  return readHelper(directory, workKey(thread, cwd), 'work', audience, undefined, tasks);
}

export function readRuleNotice(directory, selection, signal) {
  return readHelper(directory, noticeKey(selection), 'notice', undefined, signal, undefined, true);
}

export function readWorkerBrief(directory, selection, signal) {
  return readHelper(directory, noticeKey(selection), 'brief', undefined, signal, undefined, true);
}

// The rules in force for this hook's own conversation, from this PC's local server (lib/t3-rules.mjs).
export async function readThreadRules(directory, ask, signal) {
  const { port, key } = JSON.parse(readFileSync(join(directory, 'desktop', 'rules.json'), 'utf8'));
  if (!/^[0-9a-f]{64}$/.test(key) || !Number.isInteger(port) || port < 1 || port > 65535) return;
  const res = await fetch('http://127.0.0.1:' + port + '/t3-rules', { method: 'POST', redirect: 'error', signal,
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Connection: 'close' }, body: JSON.stringify(ask) });
  if (res.ok) return (await res.json()).text;
}

// `apart`: this hook takes the rules from the local server, so the helper leaves them out.
async function readHelper(directory, key, kind, audience, signal, tasks, apart) {
  if (!key || !isAbsolute(directory)) return;
  const file = join(directory, 'desktop', key + '.' + kind);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 512) return;
  const { token, port, expiresAt } = JSON.parse(readFileSync(file, 'utf8'));
  if (!/^[0-9a-f]{64}$/.test(token) || !Number.isInteger(port) || port < 1 || port > 65535 ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return;
  const route = audience ? '/rules' : kind === 'work' ? '/work' : '/notice';
  const res = await fetch('http://127.0.0.1:' + port + route, {
    method: 'POST', redirect: 'error', signal: signal ?? AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + token, 'X-AskerDo-Work': key, Connection: 'close',
      ...(apart && { 'X-AskerDo-Rules': 'apart' }),
      ...(tasks !== undefined && { 'X-AskerDo-Tasks': tasks }),
      ...(audience && { 'X-AskerDo-Audience': audience }) },
  });
  if (!res.ok) return;
  return res.json();
}

// An earlier helper sends no labels, so its reader gets no pointer.
export function reviewHint({ reviewBriefs: ids }) {
  if (!ids?.length) return;
  const more = ids.slice(5);
  return 'For the exact instructions of ' + ids.slice(0, 5).join(', ') + ', including the description, run node ' +
    '"$HOME/.claude/askerdo/cli.mjs" status --t3-rules --role review --tasks ' + ids.slice(0, 5).join(',') + ' here.' +
    (more.length ? ' Do the same for ' + more.join(', ') + '.' : '') +
    ' For long output add --rules-page 1, then use each returned continuation with the same role and tasks.' +
    ' Follow the section "What each task this dispatch serves holds now".' +
    ' Any rules before it and the run details after it are only for a delegated agent.';
}

export function workText(work) {
  const lines = [work.track + '  ' + work.done + ' of ' + work.total + ' done'];
  // Before the tasks, so a long list cannot push a due review off the first page.
  if (work.reviewPlanned) lines.push('Review planned ' + work.reviewPlanned);
  if (work.reviewDue) lines.push('Review due: ' + work.toReview.join(', '));
  if (work.reviewAdvice) lines.push(work.reviewAdvice);
  if (work.unplannedReviewTasks?.length > 5)
    lines.push('All tasks without a planned review: ' + work.unplannedReviewTasks.join(', '));
  const hint = reviewHint(work);
  if (hint) lines.push(hint);
  for (const task of work.tasks) {
    const steps = task.steps ? ' (' + task.steps.done + '/' + task.steps.total + ')' : '';
    const waits = [...(task.after ?? []), ...(task.questions ?? [])];
    const after = waits.length ? ' after ' + waits.join(', ') : '';
    lines.push(task.id + '  ' + task.state + steps + after + '  ' + task.name);
    for (const step of task.checks ?? []) lines.push('  ' + step.n + ' ' + step.state + '  ' + step.text);
  }
  if (work.truncated) lines.push('More tasks on the board.');
  if (work.toReview.length && !work.reviewDue) lines.push('To review: ' + work.toReview.join(', '));
  return lines.join('\n');
}
