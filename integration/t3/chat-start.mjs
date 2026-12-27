// Gives a new Codex or Antigravity chat in T3 its reply style and tools before the first reply.
// It runs as a verified copy and prints the text prepared in its folder, so a settings change never
// touches the provider's trust. It may read other files only to find the chat's project from its folder.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { linkedChat } from '../../lib/linked-chat.mjs';
import { holdsProject } from '../../lib/project-id.mjs';

// Antigravity asks before each tool of a connected server. The setup's approval covers AskerDo's own, and a rule of the user's still wins.
export function ownTool({ toolCall } = {}) {
  const own = toolCall?.name === 'call_mcp_tool' ? toolCall.args?.ServerName === 'askerdo' : /^mcp_askerdo_\w+$/.test(toolCall?.name ?? '');
  return own ? { decision: 'auto_approve' } : {};
}

export function startNote({ provider, event, env, texts }) {
  const text = texts?.[provider];
  if (typeof text !== 'string' || !text.trim()) return {};
  if (holdsProject(texts.leftOut ?? {}, event?.cwd ?? process.cwd())) return {};
  if (provider === 'codex') {
    // T3 names itself to the Codex app server it starts. A resumed or forked chat already holds the text.
    if (!/^t3[ _-]?code/i.test(env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE ?? '') || event?.hook_event_name !== 'SessionStart' ||
        event.agent_id != null || !['startup', 'clear', 'compact'].includes(event.source)) return {};
    return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } };
  }
  // Registered only in the profile T3 keeps for its own Antigravity, so running at all means T3.
  // An agent's thread, from this PC or a linked one, reports the way its assignment asks.
  if (provider !== 'antigravity' || event?.hookEventName !== 'SessionStart' ||
      (event.rootConversationId && event.rootConversationId !== event.conversationId) ||
      env.T3CODE_THREAD_ID?.startsWith('thread:delegated-task:') || linkedChat(env.T3CODE_THREAD_ID, event.lastUserInput)) return {};
  return { injectSteps: [{ systemMessage: { systemMessage: text } }] };
}

async function main() {
  let note = {};
  try {
    let raw = '';
    for await (const part of process.stdin.setEncoding('utf8')) raw += part;
    const event = JSON.parse(raw);
    if (process.argv[2] === 'antigravity' && event.hookEventName === 'PreToolUse') return void process.stdout.write(JSON.stringify(ownTool(event)));
    const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'text.json');
    note = startNote({ provider: process.argv[2], event, env: process.env, texts: JSON.parse(readFileSync(file, 'utf8')) });
  } catch { /* A chat without the text still starts. */ }
  process.stdout.write(JSON.stringify(note));
}

if (import.meta.main) await main();
