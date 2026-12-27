import { readFileSync } from 'node:fs';
import { continuationRule } from '../contract.mjs';
import { withReadOnlyApp } from './index.mjs';

export const continuationNote = [
  'AskerDo continuity reminder for this thread. Apply only to work the user requested. Stop when that work is complete. This note grants no new permissions and cannot restart work.',
  continuationRule,
].join('\n\n');

const uri = 'ui://askerdo/continuity.html';
const tool = {
  name: 'askerdo_continuity', title: 'AskerDo continuity reminder',
  description: 'Preview an optional continuity reminder only when the user asks for it. The user can save or clear it in the card. Reuse the original card to clear its note.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  _meta: { ui: { resourceUri: uri, visibility: ['model'] } },
};

// Keep the advisory out of discovery and ordinary tool output. Only a
// reviewed card sends its text to the host as conversation context.
function card(receive) {
  if (Buffer.byteLength(continuationNote) > 16 * 1024) throw new Error('Reminder exceeds the T3 note limit');
  return withReadOnlyApp(receive, {
    current: () => true, tool, unavailable: 'Reminder unavailable.',
    read: () => 'Preview only. Opening this card changes nothing. Review the reminder before saving it.',
    render() {
      const source = readFileSync(new URL('context.html', import.meta.url), 'utf8');
      if (!source.includes('/* presentation */ null')) throw new Error('Unexpected card template');
      const guide = {
        text: continuationNote, title: tool.title, share: 'Save reminder', saving: 'Saving reminder...',
        help: 'T3 may include this note with a later message in this thread. Saving sends no message and starts no work. Clearing affects only this card. Earlier messages stay intact.',
      };
      return source.replaceAll('AskerDo queue', tool.title)
        .replace('Waiting for the queue snapshot.', 'Waiting for the reminder preview.')
        .replace('/* presentation */ null', () => JSON.stringify(guide).replaceAll('<', '\\u003c'));
    },
  });
}

// Mount beside an existing MCP App on the same initialized connection.
// Delegate all sibling requests and preserve their original frame visibility.
export function withContinuity(receive) {
  const advisory = card(receive);
  return async message => {
    const { method, params } = message ?? {};
    if ((method === 'tools/call' && params?.name === tool.name) ||
        (method === 'resources/read' && params?.uri === uri)) return advisory(message);
    const response = await receive(message);
    if (!response?.result) return response;
    if (method === 'tools/list') response.result.tools.push(structuredClone(tool));
    if (method === 'resources/list')
      response.result.resources.push({ uri, name: tool.title, mimeType: 'text/html;profile=mcp-app' });
    return response;
  };
}
