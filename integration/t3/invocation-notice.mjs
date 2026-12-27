// A provider hook reads a pending reminder for its own session. The caller
// supplies an atomic take operation. Hook input cannot pick the notice text,
// perform a board write or create a T3 turn.
import { isAbsolute, normalize } from 'node:path';

const STDIN_LIMIT = 1 << 20;

// Bound the input and wait for either provider's command hook.
export async function commandNotice(take, argv, input, out) {
  let reply = {};
  const controller = new AbortController();
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error('late')); }, 5000);
  });
  const read = async () => {
    const chunks = [];
    let size = 0;
    for await (const chunk of input) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > STDIN_LIMIT) throw new Error('input');
      chunks.push(bytes);
    }
    return Buffer.concat(chunks).toString('utf8');
  };
  try {
    const raw = await Promise.race([read(), late]);
    const [dir, provider] = argv;
    reply = await Promise.race([take(dir, { provider, event: JSON.parse(raw), signal: controller.signal }), late]);
  } catch {
    reply = {};
  } finally {
    clearTimeout(timer);
  }
  out.write(JSON.stringify(reply ?? {}));
  if (controller.signal.aborted) input.destroy?.();
}

const id = value => typeof value === 'string' && !!value && value === value.trim() &&
  !/[\x00-\x1f\x7f]/.test(value);
const number = n => Number.isSafeInteger(n) && n >= 0;

export async function invocationNotice({ provider, cwd, nativeId, event, take, signal }) {
  try {
    if (signal?.aborted || !id(nativeId) || !isAbsolute(cwd) ||
        normalize(event.cwd) !== normalize(cwd)) return {};
    let step;
    if (provider === 'antigravity') {
      if (event.hookEventName !== 'PreInvocation' || event.conversationId !== nativeId ||
          (event.rootConversationId && event.rootConversationId !== nativeId) ||
          !number(event.invocationNum) || !number(event.initialNumSteps)) return {};
      step = { invocation: event.invocationNum, initialSteps: event.initialNumSteps };
    } else if (provider === 'codex') {
      if (event.hook_event_name !== 'PostToolUse' || event.session_id !== nativeId ||
          event.agent_id != null || event.parent_session_id != null ||
          !id(event.turn_id) || !id(event.tool_use_id)) return {};
      step = { turn: event.turn_id, tool: event.tool_use_id };
    } else return {};
    const text = await take({ provider, nativeId, ...step });
    if (signal?.aborted || typeof text !== 'string' || !text.trim()) return {};
    return provider === 'antigravity'
      ? { injectSteps: [{ systemMessage: { systemMessage: text } }] }
      : { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } };
  } catch { return {}; }
}
