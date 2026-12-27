// How one question or one saved row stands on the board right now, for a press whose reply never came back.
import type { ProjectClient } from "./project";
import type { SavedRow, ThreadView } from "./thread";

export type Standing = { is: "open" | "asleep" | "dropped"; version: number } | { is: "answered"; version: number; pick: string | null; note: string } | { is: "gone" };
// Names the answer that stands, so whoever pressed another one can see which won.
export const beat = (id: string, pick: string | null | undefined) => "Another answer was saved first" + (pick ? ": " + id.slice(1) + pick : "") + ". It stands, and yours was not saved.";
export function standingIn({ questions, answers, asleep, dropped }: Pick<ThreadView, "questions" | "answers" | "asleep" | "dropped">, id: string): Standing {
  const answered = answers.find(row => row.id === id);
  if (answered) return { is: "answered", version: answered.version, pick: answered.chosen ?? null, note: answered.note ?? "" };
  for (const [is, rows] of [["open", questions], ["asleep", asleep], ["dropped", dropped]] as const) {
    const row = rows.find(one => one.id === id);
    if (row) return { is, version: row.version };
  }
  return { is: "gone" };
}
// Undefined when the board cannot be read.
export const standingOf = async (client: ProjectClient, id: string): Promise<Standing | undefined> => {
  const view = await client.now(id).catch(() => undefined);
  return view && standingIn(view, id);
};
export const savedNow = async (client: ProjectClient, { id, when }: SavedRow): Promise<SavedRow["state"] | undefined> => {
  const view = await client.now().catch(() => undefined);
  return view?.saved?.find(row => row.id === id && row.when === when)?.state;
};
