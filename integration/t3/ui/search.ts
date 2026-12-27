import type { ActivityRow, Panel } from "./desktop";
import type { Target, View } from "./panelContext";
import type { ProjectPage } from "./project";
import type { Desk } from "./questionDesk";

export type FoundKind = "Tasks" | "Questions" | "Tracks" | "Decisions" | "Activity";
export type Found = { key: string; kind: FoundKind; name: string; id?: string | undefined; note?: string | undefined; to: Target };
export const kinds: readonly FoundKind[] = ["Tasks", "Questions", "Tracks", "Decisions", "Activity"];

const taskNote = { running: "In hand", unconfirmed: "Unconfirmed", ready: "Ready", waiting: "Waiting" } as const;
const trackNote = { held: "This thread", ready: "Ready to pick up", elsewhere: "Running elsewhere", parked: "Parked" } as const;

// Everything already loaded, one row for each record. The first source to name a record keeps it.
export function searchable(panel: Panel | undefined, page: ProjectPage | undefined, activity: readonly ActivityRow[] = [], desk?: Desk): Found[] {
  const rows = new Map<string, Found>();
  const add = (kind: FoundKind, id: string, name: string, note: string | undefined, view: View, record = id) => {
    if (name && !rows.has(id)) rows.set(id, { key: id, kind, id, name, note, to: { view, record } });
  };
  if (panel) {
    const { track } = panel;
    for (const row of track.map?.rows ?? []) add("Tasks", row.id, row.name, row.review ? "Review" : taskNote[row.state], "Tracks");
    for (const row of [...track.inHand ?? [], ...track.ready]) add("Tasks", row.id, row.name, undefined, "Tracks");
    for (const row of track.finished ?? []) add("Tasks", row.id, row.name, "Done", "Tracks");
    for (const row of panel.questions) add("Questions", row.id, row.name, row.blocking ? "Blocking" : "Open", "Questions");
    add("Tracks", track.id, track.name, trackNote.held, "Tracks");
  }
  for (const row of desk?.cards ?? []) add("Questions", row.id, row.name, row.mine ? row.blocking ? "Blocking" : "Open" : row.trackName ?? "Another thread", "Questions");
  for (const row of desk?.asleep ?? []) add("Questions", row.id, row.name, "Asleep", "Questions");
  for (const row of desk?.answered ?? []) add("Questions", row.id, row.name, "Answered", "Questions");
  if (page) {
    for (const row of page.questions) add("Questions", row.id, row.name, row.from.trackName ?? "Another thread", "Questions");
    const { held, ready, elsewhere, parked } = page.tracks;
    for (const row of [...held ? [held] : [], ...ready, ...elsewhere, ...parked]) {
      add("Tracks", row.id, row.name, trackNote[row.section], "Tracks");
      for (const task of row.running?.tasks ?? []) add("Tasks", task.id, task.name, "On " + row.name, "Tracks", row.id);
    }
  }
  for (const row of activity) add(row.id.startsWith("K-") ? "Decisions" : "Activity", row.id, row.name,
    [row.action, row.place].filter(Boolean).join(" · "), "Activity");
  return [...rows.values()];
}

// Names first: a name that starts with the words, then a word in it, then any part of it,
// then the number, then the note. Every typed word has to be somewhere.
export function find(rows: readonly Found[], query: string, limit = 40): Found[] {
  const text = query.trim().toLowerCase();
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored: { row: Found; score: number; at: number }[] = [];
  rows.forEach((row, at) => {
    const name = row.name.toLowerCase(), id = row.id?.toLowerCase() ?? "", all = [name, id, row.note?.toLowerCase()].join(" ");
    if (!words.every(word => all.includes(word))) return;
    const score = id === text ? 0 : name.startsWith(text) ? 1 : (" " + name).includes(" " + text) ? 2 :
      words.every(word => name.includes(word)) ? 3 : words.every(word => (name + " " + id).includes(word)) ? 4 : 5;
    scored.push({ row, score, at });
  });
  return scored.sort((a, b) => a.score - b.score || a.at - b.at).slice(0, limit).map(entry => entry.row);
}
