// What the scripted endpoints answer Claude with, and where a text sits in a request.
export function sseFrames(model, reply, id) {
  const { stop, usage } = reply;
  const events = [
    ['message_start', { type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [],
      stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } } }],
    ...(reply.blocks ?? [reply.block]).flatMap((block, index) => {
      const start = block.type === 'tool_use' ? { ...block, input: {} } : { type: 'text', text: '' };
      const delta = block.type === 'tool_use'
        ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) }
        : { type: 'text_delta', text: block.text };
      return [
        ['content_block_start', { type: 'content_block_start', index, content_block: start }],
        ['content_block_delta', { type: 'content_block_delta', index, delta }],
        ['content_block_stop', { type: 'content_block_stop', index }],
      ];
    }),
    ['message_delta', { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage }],
    ['message_stop', { type: 'message_stop' }],
  ];
  return events.map(([name, data]) => 'event: ' + name + '\ndata: ' + JSON.stringify(data) + '\n\n').join('');
}

export function wholeMessage(model, reply, id) {
  return { id, type: 'message', role: 'assistant', model, content: reply.blocks ?? [reply.block], stop_reason: reply.stop, stop_sequence: null, usage: reply.usage };
}

function strings(value, path, out) {
  if (typeof value === 'string') out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, path + '[' + i + ']', out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) strings(v, path + '.' + k, out);
  return out;
}

const count = (text, needle) => (needle ? text.split(needle).length - 1 : 0);

// Where a needle sits in one request body: total count and the JSON paths holding it.
export function sightings(body, needle) {
  let total = 0;
  const at = [];
  for (const [path, text] of strings(body, '', [])) {
    const n = count(text, needle);
    if (n) { total += n; at.push(path); }
  }
  return { total, at };
}
