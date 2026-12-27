// The finish check's Codex: an app-server peer that T3's own adapter runs. It asks the check's model server what each
// turn does, runs shell steps with the environment T3 gives this thread, calls AskerDo's tool server and runs the hooks
// its home registers, as Codex does.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { hook, next, readJson, shell, tool, transcript } from './finish-peer.mjs';

const model = process.env.ASKERDO_FINISH_CODEX;
const send = frame => process.stdout.write(JSON.stringify(frame) + '\n');
const threads = new Map();
const now = () => Math.floor(Date.now() / 1000);

const message = (role, text) => ({ type: 'response_item', payload: { type: 'message', role, content: [{ type: 'input_text', text }] } });
const compacted = row => row.type === 'compacted';
// Codex shows 10,000 bytes of a hook's text unless its entry says more, and cuts the middle.
const cut = (text, limit = 10000) => Buffer.byteLength(text) <= limit ? text : text.slice(0, limit / 2) + '\n[cut]\n' + text.slice(-limit / 2);
async function hooks(thread, name, more) {
  for (const { matcher, hooks: list } of readJson(join(process.env.CODEX_HOME, 'hooks.json')).hooks?.[name] ?? []) for (const one of list) {
    if (matcher && more.source && !new RegExp('^(?:' + matcher + ')$').test(more.source)) continue;
    const reply = await hook(one.command, { session_id: thread.id, transcript_path: thread.saved.file, cwd: thread.cwd, hook_event_name: name, model, permission_mode: 'default', ...more }, thread.cwd);
    const text = reply.hookSpecificOutput?.additionalContext;
    if (text) thread.saved.add(message('developer', cut(text, one.additionalContextLimit)));
  }
}
// The project's instruction file as the thread first read it, then all that is still in view.
const seen = thread => [thread.instructions, ...thread.saved.live().map(row => row.payload?.content?.[0]?.text ?? row.payload?.output ?? '')].join('\n');
async function compact(thread) {
  thread.saved.add({ type: 'compacted', payload: { message: '' } });
  thread.saved.add(message('user', 'What was said so far, in short.'));
  await hooks(thread, 'SessionStart', { source: 'compact' });
}

async function turn(id, params) {
  const thread = threads.get(params.threadId), turnId = randomUUID(), started = now();
  const notify = (method, data) => send({ method, params: { threadId: thread.id, ...data }, emittedAtMs: Date.now() });
  const base = { id: turnId, items: [], itemsView: 'notLoaded', status: 'inProgress', startedAt: started };
  send({ id, result: { turn: base } });
  notify('turn/started', { turn: base });
  const halt = Promise.withResolvers();
  let halted = false;
  thread.halt = () => { halted = true; halt.resolve({ text: 'Stopped', error: true }); };
  const text = params.input.map(part => part.text ?? '').join('\n'), results = [], items = [];
  if (!thread.begun) await hooks(thread, 'SessionStart', { source: thread.saved.old ? 'resume' : 'startup' });
  thread.begun = true;
  thread.saved.add(message('user', text));
  await hooks(thread, 'UserPromptSubmit', { turn_id: turnId, prompt: text });
  const item = (kind, before, after) => {
    const row = { id: randomUUID(), type: kind, ...before };
    notify('item/started', { turnId, item: row, startedAtMs: Date.now() });
    return done => { const last = { ...row, ...after, ...done }; items.push(last); notify('item/completed', { turnId, item: last, completedAtMs: Date.now() }); };
  };
  const used = async (name, input, result) => {
    thread.saved.add({ type: 'response_item', payload: { type: 'function_call_output', output: result.text } });
    await hooks(thread, 'PostToolUse', { turn_id: turnId, tool_name: name, tool_input: input, tool_use_id: randomUUID(), tool_response: result.text });
  };
  for (;;) {
    const step = await next(text, results, seen(thread));
    if (step.compact) { await compact(thread); results.push({ text: 'Compacted' }); continue; }
    if (step.say !== undefined) {
      thread.saved.add(message('assistant', step.say));
      const say = { id: 'msg_' + randomUUID(), type: 'agentMessage', phase: 'final_answer', text: step.say };
      notify('item/started', { turnId, item: { ...say, text: '' }, startedAtMs: Date.now() });
      notify('item/agentMessage/delta', { turnId, itemId: say.id, delta: step.say });
      notify('item/completed', { turnId, item: say, completedAtMs: Date.now() });
      items.push(say);
      break;
    }
    if (step.compact) {
      item('contextCompaction', {}, {})({});
      results.push({ text: 'compacted' });
      continue;
    }
    if (step.tool) {
      const end = item('mcpToolCall', { server: 'askerdo', tool: step.tool, arguments: step.input, status: 'inProgress' }, { status: 'completed' });
      const result = await tool(step.tool, step.input, thread);
      end({ result: { content: [{ type: 'text', text: result.text }] } });
      results.push(result);
      await used('mcp__askerdo__' + step.tool, step.input, result);
      continue;
    }
    const end = item('commandExecution', { command: 'node ' + step.shell.join(' '), cwd: thread.cwd, commandActions: [], processId: null, source: 'agent',
      status: 'inProgress', aggregatedOutput: null, exitCode: null, durationMs: null }, { status: 'completed' });
    const result = await Promise.race([halt.promise, shell(step.shell, { cwd: thread.cwd, env: { ...thread.env, CODEX_THREAD_ID: thread.id } })]);
    end({ aggregatedOutput: result.text, exitCode: result.error ? 1 : 0, durationMs: 1 });
    results.push(result);
    if (halted) break;
    await used('Bash', { command: 'node ' + step.shell.join(' ') }, result);
  }
  notify('turn/completed', { turn: { ...base, items, itemsView: 'summary', status: halted ? 'interrupted' : 'completed', completedAt: now(), durationMs: 1 } });
}

const answers = {
  initialize: () => ({ userAgent: 't3code_desktop/0.177.4', codexHome: process.env.CODEX_HOME, platformFamily: 'windows', platformOs: 'windows' }),
  'config/read': () => ({ config: {}, origins: {} }),
  'account/read': () => ({ account: null, requiresOpenaiAuth: false }),
  'skills/list': () => ({ data: [] }),
  'model/list': () => ({ data: [{ id: model, model, displayName: 'Synthetic Codex', description: 'Local stdio', hidden: false, isDefault: true,
    supportedReasoningEfforts: [], defaultReasoningEffort: 'medium' }], nextCursor: null }),
  'thread/name/set': () => ({}), 'thread/inject_items': () => ({}), 'thread/unsubscribe': () => ({ status: 'unsubscribed' }), 'turn/interrupt': ({ threadId }) => { threads.get(threadId)?.halt?.(); return {}; },
};
answers['thread/start'] = answers['thread/resume'] = params => {
  const id = params.threadId ?? randomUUID(), { cwd } = params, set = 'shell_environment_policy.set.';
  const env = Object.fromEntries(Object.entries(params.config ?? {}).filter(([key]) => key.startsWith(set)).map(([key, value]) => [key.slice(set.length), value]));
  const had = threads.get(id), folder = cwd ?? had?.cwd ?? process.cwd();
  const file = ['AGENTS.override.md', 'AGENTS.md'].map(name => join(folder, name)).find(existsSync);
  threads.set(id, { begun: false, saved: transcript(join(process.env.CODEX_HOME, 'sessions', 'rollout-' + id + '.jsonl'), compacted), instructions: file ? readFileSync(file, 'utf8') : '',
    ...had, id, cwd: folder, env: { ...had?.env, ...env } });
  const thread = { id, sessionId: id, projectId: null, preview: '', ephemeral: false, historyMode: 'paginated',
    environments: [{ environmentId: 'local', cwd, runtimeWorkspaceRoots: [cwd] }], modelProvider: 'openai', model, createdAt: now(), updatedAt: now(), recencyAt: now(),
    status: { type: 'idle' }, cwd, cliVersion: '0.177.4', originator: 't3code_desktop', source: 'vscode', canAcceptDirectInput: true, turns: [] };
  return { thread, model, modelProvider: 'openai', cwd, runtimeWorkspaceRoots: [cwd], instructionSources: [], disabledPluginIds: [], approvalPolicy: 'on-request',
    approvalsReviewer: 'user', sandbox: { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
    multiAgentMode: 'explicitRequestOnly' };
};

createInterface({ input: process.stdin }).on('line', line => {
  if (!line.trim()) return;
  const { id, method, params } = JSON.parse(line);
  if (id === undefined || !method) return;
  if (method === 'turn/start') return void turn(id, params).catch(error => { process.stderr.write(error.stack + '\n'); process.exit(1); });
  if (!answers[method]) return send({ id, error: { code: -32601, message: 'Unsupported synthetic request' } });
  send({ id, result: answers[method](params) });
}).on('close', () => process.exit(0));
