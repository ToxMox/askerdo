import type { ActivityRow } from "./desktop";
import type { WorkState } from "./stateColors";

// A board change in plain words. The board says "task updated, now done"; the panel says "Finished".
// The weight picks the change that speaks for a record when several happened.
export type Change = { text: string; tone: WorkState; weight: number };
const said: Record<string, Change> = {
  done: { text: "Finished", tone: "done", weight: 9 }, completed: { text: "Finished", tone: "done", weight: 9 },
  "taken back": { text: "Taken back", tone: "waiting", weight: 9 },
  dropped: { text: "Dropped", tone: "waiting", weight: 8 }, answered: { text: "Answered", tone: "done", weight: 8 },
  blocked: { text: "Blocked", tone: "needsYou", weight: 8 }, parked: { text: "Parked", tone: "waiting", weight: 7 },
  snoozed: { text: "Put to sleep", tone: "waiting", weight: 7 }, "handed off": { text: "Handed off", tone: "waiting", weight: 7 },
  reopened: { text: "Reopened", tone: "needsYou", weight: 6 }, open: { text: "Open again", tone: "waiting", weight: 5 },
  "taken over": { text: "Moved to another thread", tone: "running", weight: 6 },
  "taken in hand": { text: "Started", tone: "running", weight: 5 }, "in progress": { text: "Started", tone: "running", weight: 5 },
  "let go": { text: "Let go", tone: "waiting", weight: 4 }, created: { text: "Added", tone: "waiting", weight: 4 },
  woke: { text: "Back from sleep", tone: "needsYou", weight: 5 }, amended: { text: "Answer corrected", tone: "done", weight: 7 },
  closed: { text: "Closed", tone: "done", weight: 8 }, noted: { text: "Note added", tone: "waiting", weight: 2 },
  linked: { text: "Linked", tone: "waiting", weight: 1 }, unlinked: { text: "Link removed", tone: "waiting", weight: 1 },
  updated: { text: "Changed", tone: "waiting", weight: 1 }, edited: { text: "Changed", tone: "waiting", weight: 1 },
  "agent started": { text: "Agent started", tone: "running", weight: 4 }, "agent finished": { text: "Agent finished", tone: "done", weight: 5 },
  "agent handed back": { text: "Agent handed back", tone: "waiting", weight: 5 }, "agent failed": { text: "Agent failed", tone: "needsYou", weight: 6 },
  "agent stopped": { text: "Agent stopped", tone: "waiting", weight: 4 }, commit: { text: "Commit added", tone: "waiting", weight: 2 },
};
// The board's names for what an edit touched, as the user knows them. Bookkeeping has no entry.
const fieldWords: Record<string, string> = {
  checklist: "steps", name: "name", description: "description", intent: "reason", goal: "goal", priority: "priority", labels: "labels",
  dependsOn: "order", track: "track", workstream: "workstream", project: "project", tier: "place", wake: "wake-up time", runBy: "who does it",
  ask: "wording", options: "answers", pick: "recommended answer", chosen: "answer", blocking: "urgency", gates: "tasks that wait for it",
  covers: "what it reviews", body: "text", files: "files", commands: "commands", holds: "hold", parkReason: "reason to park",
};
const list = (words: string[]) => words.length < 2 ? words.join("") : words.slice(0, -1).join(", ") + " and " + words.at(-1);
const kindWords: Record<string, Record<string, string>> = {
  question: { created: "Asked" }, decision: { created: "Decided", amended: "Reworded" }, track: { created: "New track" },
};
const kinds = /^(?:task|track|question|decision|knowledge|fact|workstream|ws|project|profile|override|procedure|handoff|note) /;

export function changeWords(action: string, fields?: readonly string[]): Change {
  const kind = action.split(" ", 1)[0]!;
  const rest = action.replace(kinds, ""), [act = "", now] = rest.split(", now ");
  const lead = act.replace(/, closed by the app$/, "");
  const found = (now ? said[now] : undefined) ?? said[lead];
  if (!found) {
    const words = (now ? "Now " + now : act) || action;
    return { text: words[0]!.toUpperCase() + words.slice(1), tone: "waiting", weight: 3 };
  }
  const touched = found === said.updated || found === said.edited ? [...new Set((fields ?? []).flatMap(name => fieldWords[name] ?? []))] : [];
  if (touched.length) {
    const words = list(touched.length > 3 ? [...touched.slice(0, 2), touched.length - 2 + " more"] : touched);
    return { ...found, text: words[0]!.toUpperCase() + words.slice(1) + " changed", weight: 2 };
  }
  const own = now && said[now] ? undefined : kindWords[kind]?.[lead];
  return own ? { ...found, text: own } : found;
}

export type Changed = { id: string; name: string; place?: string | undefined; at: number; change: Change; rows: ActivityRow[] };
// One entry per record, the latest first. Rows arrive newest first.
export function groupChanges(rows: readonly ActivityRow[]): Changed[] {
  const groups = new Map<string, Changed>();
  for (const row of rows) {
    const change = changeWords(row.action, row.fields), group = groups.get(row.id);
    if (!group) { groups.set(row.id, { id: row.id, name: row.name, place: row.place, at: row.at, change, rows: [row] }); continue; }
    group.rows.push(row);
    group.name ||= row.name;
    if (change.weight > group.change.weight) group.change = change;
  }
  return [...groups.values()].sort((a, b) => b.at - a.at);
}

const day = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });
const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
export function dayName(at: number, now = Date.now()) {
  const days = Math.round((midnight(now) - midnight(at)) / 86400000);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : day.format(at);
}
export const timeOfDay = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

// What others changed, for what counts as new. The chat's own changes are marked only in the wider read, so this
// track's list adds just what that read could not hold.
export function byOthers(wider: readonly ActivityRow[] | undefined, track: readonly ActivityRow[]) {
  if (!wider) return [...track];
  const ids = new Set(wider.map(row => row.id)), oldest = wider.at(-1)?.at ?? Infinity;
  return [...wider.filter(row => row.by !== "chat"), ...track.filter(row => row.at < oldest || !ids.has(row.id))].sort((a, b) => b.at - a.at);
}
