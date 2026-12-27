// What the user picked and wrote on cards they have not sent yet, kept in this browser over a reload of T3.
// Every window writes only the drafts it changed, so two open windows never wipe each other's.
import { store } from "./folds.ts";

// from: the note a change of a saved answer began with, which is not the user's own unsaved writing.
export type Draft = { pick?: string | undefined; note: string; ticks?: readonly number[]; from?: string };
export type Drafts = ReadonlyMap<string, Draft & { id: string }>;
type Row = Draft & { chat: string; receipt: string; id: string; at: number };
const slot = "askerdo.drafts", most = 100, oldest = 60 * 86400000;

const isRow = (row: unknown): row is Row => {
  const { chat, receipt, id, at, note, pick, ticks } = (row ?? {}) as Partial<Row>;
  return [chat, receipt, id, note].every(text => typeof text === "string") && Number(at) > Date.now() - oldest &&
    (pick === undefined || typeof pick === "string") && (ticks === undefined || (Array.isArray(ticks) && ticks.every(Number.isSafeInteger)));
};
function read(): Row[] {
  try {
    const rows: unknown = JSON.parse(store()?.getItem(slot) ?? "[]");
    return Array.isArray(rows) ? rows.filter(isRow) : [];
  } catch { return []; }
}
export const readDrafts = (chat: string) => new Map(read().filter(row => row.chat === chat).map(({ receipt, id, note, pick, ticks }) =>
  [receipt, { id, note, ...(pick !== undefined && { pick }), ...(ticks && { ticks }) }] as const));
export function keepDrafts(chat: string, before: Drafts, now: Drafts) {
  const changed = new Set([...before.keys(), ...now.keys()].filter(receipt => before.get(receipt) !== now.get(receipt)));
  if (!changed.size) return;
  const rows = read().filter(row => row.chat !== chat || !changed.has(row.receipt));
  for (const receipt of changed) {
    const draft = now.get(receipt);
    if (draft && (draft.pick || draft.note.trim() || draft.ticks?.length)) rows.push({ ...draft, chat, receipt, at: Date.now() });
  }
  try { store()?.setItem(slot, JSON.stringify(rows.slice(-most))); } catch { /* Kept for this window only. */ }
}
