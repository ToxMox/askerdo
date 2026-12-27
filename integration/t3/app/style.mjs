import { readFileSync } from 'node:fs';
import { buildStyleNote } from '../contract.mjs';
import { createMcp } from '../mcp.mjs';
import { withReadOnlyApp } from './index.mjs';

function styleNote(preferences) {
  const note = buildStyleNote(preferences);
  if (Buffer.byteLength(note) > 16 * 1024) throw new Error('Style exceeds the T3 note limit');
  return note;
}

// A function reads the preferences on every card. A plain object is one fixed copy.
export function createStyleMcp(preferences, unavailable = 'Preferences unavailable.') {
  const live = typeof preferences === 'function';
  const fixed = live ? undefined : styleNote(preferences);
  const read = async () => live ? styleNote(await preferences()) : fixed;
  const tool = {
    name: 'askerdo_style', title: 'AskerDo reply style',
    description: 'Show a preview of AskerDo reply preferences when the user wants to change or clear the style. Only the user can apply it. Reuse the original card to clear it.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: 'ui://askerdo/style.html', visibility: ['model'] } },
  };
  // No bindings or board client. The base protocol layer supplies the handshake
  // and rejects all writes. The card never asks T3 for any sibling tool.
  return withReadOnlyApp(createMcp(), {
    current: () => true, tool, unavailable, live,
    async read() {
      await read();
      return 'Reply style preview only. No preference changed. Use the controls in the card to apply or clear its note.';
    },
    async render() {
      const note = await read();
      const source = readFileSync(new URL('context.html', import.meta.url), 'utf8');
      if (!source.includes('/* presentation */ null')) throw new Error('Unexpected card template');
      return source.replaceAll('AskerDo queue', tool.title)
        .replace('Waiting for the queue snapshot.', 'Waiting for the style preview.')
        .replace('/* presentation */ null', () => JSON.stringify(note).replaceAll('<', '\\u003c'));
    },
  });
}
