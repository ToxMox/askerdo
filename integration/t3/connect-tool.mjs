import { readFileSync } from 'node:fs';
import { wordsFor } from './system-words.mjs';

const sys = wordsFor(process.platform);

// The launcher every PC with AskerDo has. A plain askerdo is on no provider's path.
const SHELL = 'node "$HOME/.claude/askerdo/cli.mjs" ';

const name = 'askerdo_connect';
const tool = {
  name,
  description: 'Pick up, start or switch AskerDo tracks for this thread, on the user\'s request only. "Pick up TR-12": track. "Work on the settings page next": find. "Start a new track for X": create. "What could I pick up": list. ' +
    'With nothing it connects to the track this thread holds, or its project page. Only for a main thread. No delegates. ' +
    'A thread holds one track. AskerDo parks the one it holds by itself, with a short note, and the answer says so: repeat that in your reply. While agents of this thread still work on it, that happens once the last one is done. ' +
    'The first answer after a pickup says what to start from: start there. A track another session holds is never taken. ' +
    'AskerDo reconnects the thread by itself after a restart. The thread is taken from T3, never from an argument. ' +
    'If the answer says connecting is not approved on this ' + sys.pc + ', ask the user. Never approve it yourself.',
  inputSchema: {
    type: 'object', additionalProperties: false,
    properties: {
      track: { type: 'string', pattern: '^TR-[1-9][0-9]{0,8}$', description: 'The track the user named, such as TR-12. Leave it out for the track this thread already holds, or its project page when it holds none.' },
      find: { type: 'string', maxLength: 200, description: 'The track in the user\'s own words, in place of track. When several fit, they are listed and nothing changes. Ask the user which.' },
      list: { type: 'boolean', description: 'true to list what this thread could pick up. Changes nothing. Takes find to narrow it.' },
      create: { type: 'object', additionalProperties: false, required: ['name', 'goal'], description: 'A new track, in place of track.',
        properties: { name: { type: 'string', maxLength: 200, description: 'A few words' }, goal: { type: 'string', maxLength: 2000, description: 'What the track is for, in a sentence or two' },
          workstream: { type: 'string', maxLength: 200, description: 'WS-n or its name. Needed when the project has several.' } } },
      leave: { type: 'object', additionalProperties: false, required: ['how'], description: 'Only to do something else with the track this thread holds than park it with AskerDo\'s own note.',
        properties: { how: { enum: ['handoff', 'park', 'keep'], description: 'handoff: you write focus and state. park: with your own reason. keep: nothing changes, and the user opens a new thread.' },
          focus: { type: 'string', description: 'For handoff: the next step, one line' }, state: { type: 'string', description: 'For handoff: what is done and what to watch' },
          whereWeWere: { type: 'string', description: 'What the next session should know was said' }, reason: { type: 'string', description: 'For park: why it is set aside' } } },
    },
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  _meta: { ui: { visibility: ['model'] } },
};

const answer = (text, isError) => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });

async function connect(input, route, thread, apart) {
  const { track: named, list, find, create, leave } = input ?? {};
  const track = typeof named === 'string' && named.trim() ? named.trim().toUpperCase() : null;
  if (apart) return answer('Another thread\'s shell started this Codex, so it is no T3 thread and nothing changed. To take a track as a session of its own, use the command in its shell: ' + SHELL + 'resume TR-n', true);
  if (!thread) return answer('This provider does not tell its project tools which T3 thread they serve, so nothing changed. Use the command in this thread\'s shell instead: ' + SHELL + 't3 ' +
    (list === true ? 'tracks' : 'connect' + (track ? ' ' + track : '')) + (find || create || leave ? ' (' + SHELL + 't3 connect --help names its flags)' : '') + '.', true);
  let reply;
  try {
    // Read on every call: the local server rewrites its address when it restarts.
    const { url } = JSON.parse(readFileSync(route, 'utf8'));
    if (!/^http:\/\/(?:127\.0\.0\.1|askerdo\.localhost|localhost):\d{1,5}\//.test(url)) throw new Error('not local');
    const res = await fetch(url + '/t3', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(45000),
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ thread, cwd: process.cwd(), find, ...(list === true ? { op: 'tracks' } : { op: 'connect', track, create, leave }) }) });
    reply = await res.json();
  } catch { /* Never repeat the address: it carries this PC's secret. */ }
  if (typeof reply?.result?.text !== 'string') return answer('AskerDo\'s local server on this ' + sys.pc + ' does not answer. This command in the shell starts it: ' + SHELL + 'board', true);
  return answer(reply.result.text, !['paired', 'held', 'connecting', 'choice', 'kept', 'later', 'list'].includes(reply.result.status));
}

// `route` is the file where this PC's local server writes its address.
export function withConnect(receive, { route, thread = process.env.T3CODE_THREAD_ID, apart = !!process.env.CODEX_THREAD_ID }) {
  return async message => {
    const call = message?.method === 'tools/call' && message.params?.name === name;
    const reply = await receive(call ? { jsonrpc: message.jsonrpc, id: message.id, method: 'tools/list' } : message);
    if (!reply?.result) return reply;
    if (message.method === 'tools/list') reply.result.tools.push(structuredClone(tool));
    if (call) reply.result = await connect(message.params.arguments, route, thread, apart);
    return reply;
  };
}
