import type { Panel } from "./desktop";

type Track = Panel["track"];
export type OnTask = { self: boolean; agents: { name: string; ran: string }[] };

// Who the board says is on a task: the main thread, its agents, or both. Undefined when the board did not say.
export function onTask(track: Track, task: string): OnTask | undefined {
  const workers = track.work?.find(row => row.id === task)?.workers;
  return workers?.length ? { self: workers.some(w => w.kind === "self"),
    agents: workers.filter(w => w.kind === "agent").map(w => ({ name: w.name || "An agent", ran: w.ran })) } : undefined;
}

// An agent named after its task is only counted, since the task's name stands right above.
export function onTaskWords({ self, agents }: OnTask, task?: string) {
  const shown = agents.slice(0, 2).map(a => a.name).join(", ") + (agents.length > 2 ? " and " + (agents.length - 2) + " more" : "");
  const same = !!task && agents.length === 1 && agents[0]!.name.replace(/^T-\d+ /, "") === task;
  const crew = same ? "one agent" : agents.length ? (agents.length === 1 ? "agent " : "agents ") + shown : "";
  return !self ? crew.replace(/^[ao]/, first => first.toUpperCase()) : crew ? "Main thread, with " + crew : "Main thread";
}

type Work = NonNullable<Track["work"]>[number];
// The steps of a list that count, and how many of the task's are done. A struck step is neither done nor counted.
export const liveSteps = (work: Work) => work.checks.filter(c => c.state !== "struck");
const doneOf = (work: Work) => work.start + work.checks.filter(c => c.state === "done").length;
// The steps after the last one listed.
export const laterSteps = (work: Work) => work.total - work.start - liveSteps(work).length;
// What a list folds away: "3 steps done, 1 crossed out".
export function pastSteps(work: Work) {
  const done = doneOf(work), struck = work.checks.length - liveSteps(work).length;
  const steps = (n: number) => n + (n === 1 ? " step" : " steps");
  return !done && struck ? steps(struck) + " crossed out" : steps(done) + " done" + (struck ? ", " + struck + " crossed out" : "");
}

// How far a task is, from whichever part of the read says so. Every view takes its count here.
export function stepsOf(track: Track, task: string): { done: number; total: number } | undefined {
  const work = track.work?.find(row => row.id === task);
  const steps = (track.focus?.id === task ? track.focus.steps : undefined) ?? track.map?.rows.find(row => row.id === task)?.steps ??
    (work && { done: doneOf(work), total: work.total });
  return steps?.total ? steps : undefined;
}

// Tasks of this track another thread works on, which this one does not count as its own.
export const elsewhereOn = (track: Track) => {
  const mine = new Set(track.inHand?.map(task => task.id));
  return track.map?.rows.filter(row => row.state === "running" && row.otherSession && !mine.has(row.id)) ?? [];
};
