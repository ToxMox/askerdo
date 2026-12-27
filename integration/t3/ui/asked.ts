// What the thread saved by itself because the user decided it or it learned it, and the reply each belongs under.
import type { SavedRow } from "./thread.ts";
import { timestamp } from "./replyTrail.ts";

export const savedKey = ({ id, when }: Pick<SavedRow, "id" | "when">) => id + "/" + when;
// Keys of the rows each reply saved, by message id.
export type AskedPlaces = ReadonlyMap<string, readonly string[]>;
type Message = { id?: unknown; role?: unknown; runId?: unknown; createdAt?: unknown };

// A row belongs to the turn that ran when it was saved, and shows under that turn's last reply.
export function askedAt(rows: readonly SavedRow[], messages: readonly unknown[] | undefined): AskedPlaces {
  const places = new Map<string, string[]>(), said = (messages ?? []) as readonly (Message | null)[];
  for (const row of rows) {
    const turn = said.findLast(message => message?.runId && timestamp(message.createdAt) <= row.at)?.runId;
    const reply = turn && said.findLast(message => message?.role === "assistant" && message.runId === turn)?.id;
    if (typeof reply === "string") places.set(reply, [...places.get(reply) ?? [], savedKey(row)]);
  }
  return places;
}
