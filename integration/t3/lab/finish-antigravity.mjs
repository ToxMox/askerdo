// The finish check's Antigravity: an ACP peer that T3's own adapter runs in place of agy. It asks the check's model server
// what each turn does and runs the hooks of the profile T3 keeps for it. Its tool server and its hooks get this
// process's environment, as agy gives its own.
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { hook, next, readJson, shell, tool, transcript } from './finish-peer.mjs';

const model = process.env.ASKERDO_FINISH_ANTIGRAVITY, folders = new Map();
const configOptions = ['model', 'mode'].map(category => {
  const value = category === 'model' ? model : 'default';
  return { id: category, name: category, category, type: 'select', currentValue: value, options: [{ value, name: value }] };
});
const send = frame => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n');
const update = (sessionId, item) => send({ method: 'session/update', params: { sessionId, update: item } });

const profile = join(homedir(), '.t3/userdata/providers/antigravity', createHash('sha256').update('antigravity').digest('hex'));
const checkpoint = row => row.type === 'CHECKPOINT';
const talks = new Map(), begun = new Set();
let invocation = 0;
function talk(id) {
  if (!talks.has(id)) talks.set(id, transcript(join(profile, 'antigravity-acp/brain', id, '.system_generated/logs/transcript.jsonl'), checkpoint));
  return talks.get(id);
}
async function hooks(id, name, more) {
  const saved = talk(id), cwd = folders.get(id), file = readJson(join(profile, 'config/hooks.json'));
  for (const group of Object.values(file)) for (const entry of group[name] ?? []) {
    if (entry.matcher && !new RegExp('^(?:' + entry.matcher + ')$').test(more.toolCall?.name)) continue;
    for (const one of entry.hooks ?? [entry]) {
      const reply = await hook(one.command, { hookEventName: name, conversationId: id, rootConversationId: id, cwd, transcriptPath: saved.file, ...more }, cwd);
      for (const step of reply.injectSteps ?? []) saved.add({ source: 'SYSTEM', type: 'SYSTEM_MESSAGE', status: 'DONE', content: step.systemMessage.systemMessage });
    }
  }
}

async function prompt(id, { sessionId, prompt: parts }) {
  const text = parts.map(part => part.text ?? '').join('\n'), results = [], at = { cwd: folders.get(sessionId), env: {} }, saved = talk(sessionId);
  if (!begun.has(sessionId) && !saved.old) await hooks(sessionId, 'SessionStart', {});
  begun.add(sessionId);
  saved.add({ source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: text });
  for (;;) {
    await hooks(sessionId, 'PreInvocation', { invocationNum: invocation++, initialNumSteps: saved.rows.length });
    const step = await next(text, results, saved.live().map(row => row.content).join('\n'));
    if (step.compact) {
      saved.add({ source: 'SYSTEM', type: 'CHECKPOINT', status: 'DONE', created_at: new Date().toISOString(), content: '' });
      saved.add({ source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'What was said so far, in short.' });
      results.push({ text: 'Compacted' });
      continue;
    }
    if (step.say !== undefined) { saved.add({ source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: step.say }); update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: step.say } }); break; }
    const call = { toolCallId: 'tool-' + randomUUID(), ...(step.tool ? { kind: 'other', title: 'Run mcp_askerdo_' + step.tool, rawInput: step.input }
      : { kind: 'execute', title: 'node ' + step.shell.join(' '), rawInput: { command: 'node ' + step.shell.join(' ') } }) };
    update(sessionId, { sessionUpdate: 'tool_call', status: 'pending', ...call });
    const result = step.tool ? await tool(step.tool, step.input, at) : await shell(step.shell, at);
    update(sessionId, { sessionUpdate: 'tool_call_update', status: result.error ? 'failed' : 'completed', ...call, rawOutput: { content: [{ type: 'text', text: result.text }] } });
    results.push(result);
    saved.add({ source: 'MODEL', type: 'TOOL_RESPONSE', status: 'DONE', content: result.text });
    if (step.shell) await hooks(sessionId, 'PostToolUse', { stepIdx: saved.rows.length, toolCall: { id: call.toolCallId, name: 'run_command', args: { CommandLine: call.title, Cwd: at.cwd } } });
  }
  update(sessionId, { sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' });
  send({ id, result: { stopReason: 'end_turn' } });
}

createInterface({ input: process.stdin }).on('line', line => {
  if (!line.trim()) return;
  const { id, method, params } = JSON.parse(line);
  if (id == null) return;
  // agy answers protocol 2 in the v1 shape, so T3 speaks ACP v1 to it.
  if (method === 'initialize') send({ id, result: { protocolVersion: 2, agentInfo: { name: 'finish-check', version: process.env.T3_ACP_AGENT_VERSION }, agentCapabilities: { loadSession: true }, authMethods: [],
    _meta: { modelState: { currentModelId: model, availableModels: [{ modelId: model, name: model }] } } } });
  else if (method === 'authenticate' || method === 'auth/login') send({ id, result: {} });
  else if (method === 'session/new' || method === 'session/load') {
    const sessionId = params.sessionId ?? randomUUID();
    folders.set(sessionId, params.cwd);
    send({ id, result: { sessionId, configOptions } });
  } else if (method === 'session/set_config_option') send({ id, result: { configOptions } });
  else if (method === 'session/prompt') void prompt(id, params).catch(error => { process.stderr.write(error.stack + '\n'); process.exit(1); });
  else send({ id, error: { code: -32601, message: 'Unsupported synthetic request' } });
}).on('close', () => process.exit(0));
