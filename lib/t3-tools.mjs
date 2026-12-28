/* The board tools of a Codex or Antigravity thread in T3 (docs/t3/one-owner.md, "One set of tools"): its tool server
   (integration/t3/board-tools.mjs) hands each call to this PC's local server, which runs it here and answers with the
   result. With the T3 connection on or off: a call needs only the thread's id. */
import { isAbsolute } from 'node:path';
import { createBoardTools, t3Pickup, threadToolsFor } from './board-tools.mjs';
import { readBody, send } from './local-route.mjs';
import { agentTaskCall, nameOf, wordedAt } from './mod-core.mjs';
import { isDelegate, ownerOf } from './t3-owner.mjs';

const answer = (text, isError) => ({ text, ...(isError ? { isError: true } : {}) });

/* The command line, run as the thread. */
function cliAs(thread, cwd, run, env = process.env) {
  const asThread = { ...env, T3CODE_THREAD_ID: thread };
  /* the session or chat whose shell started the server is not this thread's */
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'CLAUDE_SESSION_ID', 'CLAUDECODE', 'CODEX_THREAD_ID', 'ANTIGRAVITY_CONVERSATION_ID']) delete asThread[k];
  return async (argv, stdin) => {
    const r = await run({ argv, cwd, env: asThread, stdin: stdin ?? '' });
    const out = String(r.stdout ?? '');
    const res = { ok: r.code === 0, code: r.code, out, err: String(r.stderr ?? '').replace(/^AskerDo: /gm, '').trim() };
    if (res.ok && argv.includes('--json')) {
      /* the board page's address holds this PC's secret, and opens on this PC alone */
      try { res.json = JSON.parse(out); if (res.json) delete res.json.boardUrl; } catch { return { ...res, ok: false, err: 'the CLI answered something that is not JSON' }; }
    }
    return res;
  };
}

/* t3Tool({ op, name, input, thread, cwd }, { run, verb, version, later, threads, typed, started, env }) => { tools }, { jobs }, { typed }, { busy }, { text, tasks?, again? } or { text, isError? }.
   run({ argv, cwd, env, stdin }) is the CLI's command, in process; later keeps what waits for the thread's agents. */
export async function t3Tool(body, { run, verb, version, later, threads, typed, started, env = process.env }) {
  const { op, name, input, thread, cwd, text: words } = body && typeof body === 'object' ? body : {};
  const tools = threadToolsFor(nameOf());
  if (op === 'list') return { tools };
  /* the plugin of a Claude thread writes its own handoff, and learns here what the thread still waits for; null is not known yet */
  if (op === 'working') return { jobs: later && ownerOf(thread) ? await later.known(thread) : [] };
  /* it asks here too whether the user typed a message (T3 hands every sender's over alike), and whether another thread works */
  if (op === 'typed') return { typed: !!threads && !!ownerOf(thread) && typeof words === 'string' && await threads.typed(thread, words) };
  if (op === 'busy') return { busy: threads && ownerOf(thread) ? threads.busy(thread) : null };
  /* a Claude thread that another thread started asks at its first message (lib/t3-started.mjs) */
  if (op === 'started') {
    const { done, ...said } = started ? await started.ask(thread) : { text: '' };
    done?.();
    return said;
  }
  if (op !== 'call' || !tools.some((t) => t.name === name)) throw Object.assign(new Error('no such tool'), { status: 400 });
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) throw Object.assign(new Error('cwd must be an absolute path'), { status: 400 });
  /* an agent reads its brief and keeps the task it was sent on current, under its own thread's name as from its shell */
  const session = ownerOf(thread) ?? (isDelegate(thread) && (name === 'task_brief' || (['note', 'task_update'].includes(name) && agentTaskCall(name, input))) ? thread : null);
  if (!session) return answer('This thread was started by another thread, so on the board it only updates its own task: `note` on it, or `task_update` with note, name and checks. Put what you found, and any question for ' + nameOf() + ', in your final message: the thread that gave you the work saves it.', true);
  const cli = cliAs(thread, cwd, run, env);
  let mine;
  const board = createBoardTools({
    cli, undoLine: true, pickup: t3Pickup,
    /* the user's own words in this thread since the question was asked, on T3's record of who typed them */
    ...(typed && { userSaid: (q, said) => typed(thread, said, wordedAt(q)).catch(() => false) }),
    sid: () => session,
    version: () => version,
    project: () => ({ projectDir: cwd }),
    held: async () => {
      if (mine === undefined) {
        const r = await cli(['track', 'mine', '--session', session, '--json']);
        const j = r.json;
        mine = r.ok && j.held ? { track: j.track, key: j.key || null, name: j.name || '', workstream: j.workstream && j.workstream.id ? j.workstream.id : j.workstream || null } : null;
      }
      return mine;
    },
    verb: async (v, i, who) => {
      try { return { ok: true, result: await verb(v, i, who) }; } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    },
  });
  const given = input && typeof input === 'object' ? input : {};
  const news = later?.told(thread);
  let r;
  if (name === 'handoff_update' && Array.isArray(given.ops) && given.ops.some((o) => o?.op === 'cancel')) {
    r = { result: later?.drop(thread, 'handoff') ? 'The kept handoff is dropped, and nothing was written.' : 'No handoff was waiting, so nothing changed.' };
  } else {
    const jobs = name === 'handoff_write' && later ? await later.known(thread) : [];
    if (!jobs || jobs.length) {
      later.keep(thread, 'handoff', { input: given, cwd }, jobs ?? []);
      r = { result: 'The handoff is kept and not written yet, since ' + (jobs ? 'agents of this thread still work: ' + jobs.slice(0, 5).join(', ') : 'AskerDo is still connecting this thread and cannot tell yet whether agents of it work') + '. AskerDo writes it by itself once none works any more, and the track stays with this thread until then. Say so in your reply. When the user asks later whether it is written, `askerdo_connect` with `list` tells you. '
        + 'Another handoff_write replaces it, and handoff_update with ops [{ "op": "cancel" }] drops it.' };
    } else {
      if (name === 'handoff_write') later?.drop(thread, 'handoff');
      r = await board[name](given);
    }
  }
  const text = [news, r.deny ?? String(r.result)].filter(Boolean).join('\n\n');
  return answer(text, Boolean(r.deny));
}

/* A kept handoff, once the last agent of its thread is done. Nothing to tell means the board did not answer. */
export async function landedHandoff(thread, { input, cwd }, jobs, host) {
  const after = jobs.length ? 'Written once these had landed: ' + jobs.join(', ') + '. Read what each left before going on.' : '';
  const held = input.track ? null : (await cliAs(thread, cwd, host.run)(['track', 'mine', '--session', ownerOf(thread), '--json'])).json;
  const r = await t3Tool({ op: 'call', name: 'handoff_write', input: { ...input, whereWeWere: [input.whereWeWere, after].filter(Boolean).join('\n\n') }, thread, cwd }, { ...host, later: null });
  if (r.isError && /The board did not confirm it/.test(r.text)) {
    /* it may have landed and let the track go, so the next try names the track and the board answers with that handoff */
    if (/may have run/.test(r.text) && held?.track) input.track = held.track;
    return '';
  }
  return (jobs.length ? 'The agents the handoff waited for are done (' + jobs.join(', ') + '). ' : 'This thread is connected, and no agent of it works. ') + (r.isError ? 'The handoff was sent and not written.\n' : jobs.length ? 'Check what each left, and patch the handoff with handoff_update if it changes anything.\n' : '') + r.text;
}

/* POST local/t3-tool, the tool server's one call */
export async function handleT3Tool(host, req, res, timing = () => {}) {
  const t0 = performance.now();
  let label = 't3-tool';
  let status = 200;
  try {
    if (req.method !== 'POST') throw Object.assign(new Error('the tool route takes POST'), { status: 405 });
    const body = await readBody(req);
    if (/^[a-z_]+$/.test(String(body?.name))) label += ' ' + body.name;
    send(res, 200, { ok: true, result: await t3Tool(body, host) });
  } catch (e) {
    status = Number.isInteger(e?.status) && e.status ? e.status : 500;
    if (!res.headersSent) send(res, status, { ok: false, error: String(e?.message ?? e) });
  } finally { timing(label, performance.now() - t0, status); }
}
