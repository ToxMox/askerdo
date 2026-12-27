import type { ReplyRun } from "./chatMemory";
import type { Delivery } from "./delivery";

export type Posted = boolean | "skipped" | "joined" | "queued";
type Mode = "auto" | "queue" | "steer" | "restart";
// Sends one message once. T3 keeps the refusal of a steer that came too late under that command's name,
// so the same message waits in the queue under a second one. Only a refusal proves T3 kept nothing.
export async function postMessage(id: string, mode: Mode, send: (command: string, mode: Mode) => Promise<{ ok: boolean; refused?: boolean }>): Promise<Posted> {
  // An answer's message is named by the answer, so whichever window or PC posts it, T3 takes it once.
  const name = /^askerdo:[a-f0-9]{64}:\d+:board:([a-f0-9]{64}):0$/.exec(id)?.[1] ?? id + ":send";
  const first = await send(name, mode);
  if (first.ok) return mode === "steer" ? "joined" : mode === "queue" ? "queued" : true;
  if (!first.refused) return false;
  const next = mode === "steer" ? "queue" : mode;
  return (await send(name + ":wait", next)).ok && (next === "queue" ? "queued" : true);
}

type Row = Record<string, unknown>;
const object = (value: unknown): value is Row => !!value && typeof value === "object" && !Array.isArray(value);
// A message that joined a running turn has no run of its own. It gets one here, with the state of the turn it joined,
// so a reply is found the same way however it reached the thread. One that T3 moved from the queue into the
// turn leaves a cancelled run behind, which says nothing about the message.
export function replyRuns<T extends ReplyRun>(runs: readonly T[], messages: readonly unknown[] = [], rows: readonly unknown[] = []): readonly (T | ReplyRun)[] {
  const joined = new Map<string, ReplyRun>();
  for (const message of messages) {
    if (!object(message) || typeof message.id !== "string" || !message.id.startsWith("askerdo:") || message.role !== "user") continue;
    const run = runs.find(row => row.id === message.runId);
    if (!run || run.userMessageId === message.id) continue;
    const item = rows.find(row => object(row) && object(row.item) && row.item.type === "user_message" && row.item.messageId === message.id) as { item: Row } | undefined;
    joined.set(message.id, { id: run.id, userMessageId: message.id, status: item?.item.status === "pending" ? "joining" : run.status });
  }
  return joined.size ? [...runs.filter(run => !run.userMessageId || !joined.has(run.userMessageId)), ...joined.values()] : runs;
}

const answers = /^askerdo:[a-f0-9]{64}:\d+:(chat|group|board):/;
type Queued = { run: { id: string; userMessageId: string } };
// Where an answer goes in T3's queue: ahead of everything that is no answer itself. Undefined when it is there already.
export function aheadOf<T extends Queued>(queue: readonly T[], message: string): { run: T["run"]; before: T["run"] } | undefined {
  const at = queue.findIndex(row => row.run.userMessageId === message), first = queue.findIndex(row => !answers.test(row.run.userMessageId));
  return at > first && first >= 0 ? { run: queue[at]!.run, before: queue[first]!.run } : undefined;
}

// The delivery as an answer's own button uses it. T3 starts a paused queue again with whatever the user sends.
export const paused = (delivery: Delivery) => !!delivery.releasable && !!delivery.closed;
export const answering = (delivery: Delivery): Delivery => ({ ...delivery, blocked: delivery.releasable ? null : delivery.closed,
  send: (operation, text, prefix, only) => delivery.send(operation, text, prefix, { answer: true, release: paused(delivery), ...only }) });
export const lands = (delivery: Delivery) => paused(delivery) ? "T3's queue is paused. Sending this starts it again." :
  !delivery.working ? "Starts a turn." : delivery.steers ? "Joins the running turn. The thread reads it at its next step." :
  "This thread cannot take a message while it works. Your answer waits in T3's queue until this turn ends.";
