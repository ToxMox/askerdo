// The AskerDo board tools of a Codex or Antigravity chat: the plugin's own set, each call handed to this
// PC's local server, which saves and answers with the result (lib/t3-tools.mjs).
import { readFileSync } from 'node:fs';
import { threadToolsFor } from '../../lib/board-tools.mjs';
import { nameOf } from '../../lib/mod-core.mjs';
import { wordsFor } from './system-words.mjs';

const sys = wordsFor(process.platform);

const SHELL = 'node "$HOME/.claude/askerdo/cli.mjs"';
// The same work from the chat's shell, which knows the chat where its tool process does not.
const SAME = { ask: 'register', answer: 'answer Qn --pick a', take_back: 'take-back Qn --reason "..."', decide: 'decide', note: 'note T-n', fact: 'knowledge new --type gotcha --title "..."', undo: 'undo K-n', task_update: 'task update T-n',
  place: 'task create --tier 2', handoff_write: 'handoff write TR-n', handoff_update: 'handoff update TR-n', override_request: 'override request', review_covers: 'review covers', coverage: 'coverage TR-n',
  task_brief: 'task brief T-n --role <role>' };
const reply = (text, isError) => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });

// `route` is the file where this PC's local server writes its address. Read on every call, because the server moves when it restarts.
export function withBoardTools(receive, { route, thread = process.env.T3CODE_THREAD_ID, apart = !!process.env.CODEX_THREAD_ID, cwd = process.cwd() }) {
  async function post(body, ms) {
    const { url } = JSON.parse(readFileSync(route, 'utf8'));
    if (!/^http:\/\/(?:127\.0\.0\.1|askerdo\.localhost|localhost):\d{1,5}\//.test(url)) throw new Error('not local');
    const res = await fetch(url + '/t3-tool', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(ms),
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return res.json();
  }
  const bundled = threadToolsFor(nameOf());
  // The server's own set is the one its answers fit. This copy stands in while it does not answer.
  async function list() {
    try { return (await post({ op: 'list' }, 4000)).result?.tools ?? bundled; } catch { return bundled; }
  }
  async function call(name, input) {
    if (apart) return reply('Another thread\'s shell started this Codex, so it is a session of its own, and these tools cannot tell which. Nothing was saved. Use the command in this thread\'s shell instead: ' +
      SHELL + ' ' + SAME[name] + ' (--help names what it takes).', true);
    if (!thread) return reply('This provider does not tell its tools which T3 thread they serve, so nothing was saved. Use the command in this thread\'s shell instead: ' +
      SHELL + ' ' + SAME[name] + (name === 'task_brief' ? '' : ' --session "t3-$T3CODE_THREAD_ID"') + ' (--help names what it takes).', true);
    let out;
    try { out = await post({ op: 'call', name, input, thread, cwd }, 90000); }
    catch (error) {
      // Never repeat the address: it carries this PC's secret.
      return reply(error?.name === 'TimeoutError' ? 'The call took too long, so it is not known whether it was saved. Look on the board before calling again: ' + SHELL + ' status.'
        : 'Nothing was saved: AskerDo\'s local server on this ' + sys.pc + ' does not answer. This command in the shell starts it: ' + SHELL + ' board. Then call again.', true);
    }
    if (typeof out?.result?.text !== 'string') return reply('Nothing was saved. ' + (out?.error ?? 'AskerDo\'s local server on this ' + sys.pc + ' gave no answer.'), true);
    return reply(out.result.text, out.result.isError);
  }
  return async message => {
    const name = message?.method === 'tools/call' ? message.params?.name : undefined;
    const own = Object.hasOwn(SAME, name ?? '');
    const response = await receive(own ? { jsonrpc: message.jsonrpc, id: message.id, method: 'tools/list' } : message);
    if (!response?.result) return response;
    if (message.method === 'tools/list') response.result.tools.push(...structuredClone(await list()));
    if (own) response.result = await call(name, message.params.arguments ?? {});
    return response;
  };
}
