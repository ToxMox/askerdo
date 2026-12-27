import { readFileSync } from 'node:fs';
import { wordsFor } from './system-words.mjs';

const sys = wordsFor(process.platform);

const name = 'askerdo_project';
const tool = {
  name, title: 'AskerDo project',
  description: 'Read which AskerDo project this thread\'s folder belongs to and whether the board knows it. Call it before proposing work for a project. Changes nothing.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  _meta: { ui: { visibility: ['model'] } },
};
const FRESH = 1500;
// A plain askerdo is on no provider's path.
const SHELL = 'node "$HOME/.claude/askerdo/cli.mjs" ';

// `route` is the file where this PC's local server writes its address. Read on
// every call, because the server moves when it restarts.
export function projectReader(route, cwd = process.cwd()) {
  let last;
  async function load() {
    try {
      const { url } = JSON.parse(readFileSync(route, 'utf8'));
      if (!/^http:\/\/(?:127\.0\.0\.1|askerdo\.localhost|localhost):\d{1,5}\//.test(url)) return null;
      const res = await fetch(url + '/t3-project', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000),
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cwd }) });
      const { result } = await res.json();
      return typeof result?.project === 'string' ? result : null;
    } catch { return null; /* Never repeat the address: it carries this PC's secret. */ }
  }
  // A client asks several things at once when it starts.
  return () => {
    if (!last || Date.now() - last.at > FRESH) last = { at: Date.now(), state: load() };
    return last.state;
  };
}

const silent = 'AskerDo\'s local server on this ' + sys.pc + ' does not answer, so the project and the current reply settings are unknown. This command in the shell starts it: ' + SHELL + 'board';
const out = state => 'The user left the project ' + state.name + ' out of AskerDo on this ' + sys.pc + '. Do not use AskerDo here. The user can bring it back with this command in its folder: ' + SHELL + 't3 include';

function describe(state) {
  if (!state) return silent;
  const { name, folder, known, board, stale } = state;
  if (known === true) return 'Project ' + name + ', folder ' + folder + '. It is on the AskerDo board.' + (stale ? ' The board does not answer now. This is its last known state.' : '');
  if (board === 'none') return 'Project ' + name + ', folder ' + folder + '. This ' + sys.pc + ' is on no AskerDo board, so no questions, tracks or decisions are kept for it. When the user wants that, offer a board on this ' + sys.pc + ', which only this ' + sys.pc + ' uses, and run this after they say yes: ' + SHELL +
    'board here. A board that another ' + sys.other + ' is on needs a code from the user: Add a PC in the ' + sys.icon + ' there gives it.';
  if (known !== false) return 'Project ' + name + ', folder ' + folder + '. The AskerDo board does not answer, so whether it knows this project is unknown.';
  return 'Project ' + name + ', folder ' + folder + '. The AskerDo board has nothing for it yet and nothing was written. Offer the user two choices once, when AskerDo would help: ' +
    'put it on the board by creating its first workstream (' + SHELL + 'ws create, with JSON on standard input such as ' + JSON.stringify({ name: 'First piece of work', description: 'What it is for', projects: [folder] }) +
    '), or leave it out (' + SHELL + 't3 leave-out in this folder). Run either only after the user says yes.';
}

export function withProject(receive, read) {
  return async message => {
    const { method, params } = message ?? {};
    const call = method === 'tools/call';
    const own = call && params?.name === name;
    const state = method === 'initialize' || method === 'tools/list' || call ? await read() : undefined;
    // A project left out runs nothing, whatever the call.
    const reply = await receive(own || (call && state?.leftOut) ? { jsonrpc: message.jsonrpc, id: message.id, method: 'tools/list' } : message);
    if (!reply?.result) return reply;
    // The one place an unknown project can offer itself without being asked.
    if (method === 'initialize' && state?.known === false && !state.leftOut) reply.result.instructions = describe(state);
    if (method === 'tools/list') reply.result.tools = state?.leftOut ? [] : [...reply.result.tools, structuredClone(tool)];
    if (own) reply.result = { content: [{ type: 'text', text: state?.leftOut ? out(state) : describe(state) }] };
    else if (call && state?.leftOut) reply.result = { isError: true, content: [{ type: 'text', text: out(state) }] };
    return reply;
  };
}

// The reply settings as they are now. Without them there is no card: an old
// copy would look current.
export async function currentPreferences(read) {
  const state = await read();
  if (!state?.preferences) throw new Error('Preferences unavailable');
  return state.preferences;
}
export { silent as unavailable };
