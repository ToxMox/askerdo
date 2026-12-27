// Optional provider hook. Only the matched root's native session can locate
// the notice through a normal provider event. Never forward event contents.
// Every thread and agent in T3 gets its rules here, from this PC's local server.
import { commentAdvice, commentsIn } from './answer-comments.mjs';
import { commandNotice, invocationNotice } from './invocation-notice.mjs';
import { readRuleNotice, readThreadRules, readWorkerBrief } from './owner-work.mjs';
import { isAbsolute } from 'node:path';

// T3 names itself to the Codex it starts, and each Antigravity its thread. Anywhere else there is nothing to ask.
const inT3 = (provider, env) => provider === 'codex' ? /^t3[ _-]?code/i.test(env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE ?? '') : !!env.T3CODE_THREAD_ID;
const STARTS = { UserPromptSubmit: 'prompt', SessionStart: 'compact' };
async function threadRules(directory, { provider, nativeId, cwd }, event, name, signal, env) {
  if (!inT3(provider, env)) return;
  const limit = AbortSignal.timeout(4000);
  return readThreadRules(directory, { provider, native: nativeId, cwd, event: name, transcript: event.transcript_path ?? event.transcriptPath,
    ...(provider === 'antigravity' && { thread: env.T3CODE_THREAD_ID }), ...(name === 'agent' && { agent: event.agent_id }) }, signal ? AbortSignal.any([signal, limit]) : limit).catch(() => {});
}

export async function takeRules(directory, { provider, event, signal, env = process.env }) {
  const nativeId = provider === 'codex' ? event?.session_id : event?.conversationId;
  const cwd = event?.cwd;
  if (!['codex', 'antigravity'].includes(provider) || typeof nativeId !== 'string' || !nativeId ||
      typeof cwd !== 'string' || !isAbsolute(cwd)) return {};
  const selection = { provider, nativeId, cwd };
  // A sub-agent of Codex's own names its parent's session beside its own id and transcript. It hears of its records alone.
  if (provider === 'codex' && event.hook_event_name === 'PostToolUse' && event.agent_id != null) {
    const text = await threadRules(directory, selection, event, 'agent', signal, env);
    return text ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } } : {};
  }
  // Codex reads these with the message itself, and right after it shortened the conversation.
  const start = provider === 'codex' && STARTS[event.hook_event_name];
  if (start) {
    if (event.agent_id != null || (start === 'compact' && event.source !== 'compact')) return {};
    const text = [await threadRules(directory, selection, event, start, signal, env), start === 'prompt' && commentAdvice(commentsIn(event.prompt))].filter(Boolean).join('\n\n');
    return text ? { hookSpecificOutput: { hookEventName: event.hook_event_name, additionalContext: text } } : {};
  }
  return invocationNotice({ ...selection, event, signal, async take() {
    // A guard and a brief can coexist. A failed brief must not swallow a
    // pending guard reminder or delay the command beyond its own deadline.
    const limit = AbortSignal.timeout(3400);
    const [rules, normal, brief] = await Promise.all([
      threadRules(directory, selection, event, 'step', signal, env),
      readRuleNotice(directory, selection, signal).then(notice => notice?.text).catch(() => {}),
      readWorkerBrief(directory, selection, signal ? AbortSignal.any([signal,limit]) : limit).catch(() => {}),
    ]);
    return [rules,brief?.text,normal].filter(text => typeof text === 'string' && text.trim()).join('\n');
  } });
}

export function main(argv = process.argv.slice(2), input = process.stdin, out = process.stdout) {
  return commandNotice(takeRules, argv, input, out);
}

if (import.meta.main) await main();
