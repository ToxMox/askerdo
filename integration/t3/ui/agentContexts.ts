import type { Agent } from "./agents";
import type { AgentContexts } from "./project";
import type { Context } from "./session";

// What AskerDo knows of an agent's context where T3 has no figure. why: what is missing, for the card.
export type Measured = { used?: number | undefined; limit?: number | undefined; compacts?: boolean | undefined; at?: number | undefined; why?: string | undefined };

const positive = (n?: number | null): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
// Claude compacts every agent of one session by one setting, up to the model's own window. These
// models can have a smaller window than the chat's, so the chat's figure says nothing of theirs.
const smaller = /haiku|-4-[0-6](?!\d)/;

export function claudeContext(row: AgentContexts["rows"][number], chatModel: string | undefined, chat: Context | null | undefined): Measured {
  const { used, model, at, compactedAt } = row, same = model === chatModel;
  const auto = positive(chat?.autoCompactThreshold) && (same || !smaller.test(model)) ? chat.autoCompactThreshold : undefined;
  const whole = same && positive(chat?.maxTokens) ? chat.maxTokens : undefined;
  // Where it did compact is the surest sign of where it will again.
  const seen = compactedAt && (!auto || compactedAt < auto) ? compactedAt : undefined;
  const limit = seen ?? auto ?? whole;
  return { used, at, limit, compacts: !!(seen ?? auto), why: limit ? undefined : "the point where it compacts is not known" };
}

// Why no figure shows at all.
export function unmeasured(agent: Agent, contexts: AgentContexts | undefined): Measured | undefined {
  if (agent.kind === "workflow") return { why: "A workflow has none of its own" };
  if (agent.kind === "member") return { why: "Not known for a workflow step" };
  if (agent.kind !== "builtin") return;
  if (agent.logo?.driver !== "claudeAgent") return { why: (agent.logo?.name ?? "Its provider") + " does not report it" };
  return { why: contexts ? "Not known until its first reply" : "Not known. AskerDo reads it once this thread is connected" };
}
