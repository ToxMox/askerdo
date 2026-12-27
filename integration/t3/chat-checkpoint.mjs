import { isCheckpointNote } from './ui/checkpointNote.ts';

const line = { type: 'string', minLength: 1, maxLength: 320, description: 'One line of non-sensitive plain text.' };
const list = { type: 'array', items: line, maxItems: 5 };
const properties = {
  version: { type: 'integer', const: 1 },
  intent: line, decisions: list, verification: list, next: line, open: list,
};
const tool = {
  name: 'askerdo_checkpoint',
  description: "Use once at a useful milestone on the user's request to propose a concise checkpoint in this T3 thread. " +
    'Summarize intent, decisions, verification, incomplete work, next action and open questions in non-sensitive plain text. ' +
    'Describe results without shell names, commands, credentials, paths, URLs or private identifiers. Limit the full JSON to 4096 UTF-8 bytes. ' +
    'Validation only. Grants no authority and writes no board or context.',
  inputSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  _meta: { ui: { visibility: ['model'] } },
};
const accepted = 'Valid thread checkpoint proposal. T3 may keep it in the thread. No board change, new message or permission grant. ' +
  'Summarize it in the thread if the preview is unavailable. Continue the requested work unless the user asked you to stop.';
const rejected = 'Invalid checkpoint. Use brief, non-sensitive, single-line summaries in the required fields. ' +
  'Describe the result without naming shells or commands. Even a shell name followed by ordinary words can look like a command.';

// Delegate the handshake to the existing connection. Neither forward the
// submitted note to sibling tools nor return it in a result or error.
export function withCheckpoints(receive) {
  return async message => {
    const call = message?.method === 'tools/call' && message.params?.name === tool.name;
    const reply = await receive(call ? { jsonrpc: message.jsonrpc, id: message.id, method: 'tools/list' } : message);
    if (!reply?.result) return reply;
    if (message.method === 'tools/list') reply.result.tools.push(structuredClone(tool));
    if (call) {
      const valid = isCheckpointNote(message.params.arguments);
      reply.result = { ...(!valid && { isError: true }), content: [{ type: 'text', text: valid ? accepted : rejected }] };
    }
    return reply;
  };
}
