// The panel's shapes: the thread's own track as its parts draw it.
import type { WorkerPlan } from "./view.ts";
import type { SharedMeter } from "./timing.ts";
import type { BandColour } from "./bandGround.ts";
import type { AgentContexts, ChatTitle } from "./project.ts";

export type Choice = {
  id: string;
  name: string;
  blocking: boolean;
  ask: string;
  because: string;
  pick: string | null;
  options: Array<{ type: string; option: string; then: string; catch?: string }>;
  waiting?: Task[];
  prior?: { why: string; rulings: Array<{ id: string; name: string; quote: string; declined: string[] }> };
  look?: NonNullable<Decision["detail"]>;
  review?: { kind: "go" | "todo" | "general" } & NonNullable<Decision["detail"]>;
};

export type TextQuestion = Pick<Choice, "id" | "blocking" | "name">;
export type Decision = {
  id: string;
  kind: "choice" | "go" | "look" | "todo" | "general";
  gates: string[];
  // Equality only. A visible preview can be reissued with identical text.
  revisionTag?: string;
  detail?: {
    ask: string;
    waits?: string;
    undo?: string;
    where?: string;
    points?: Array<{ label: string; text: string }>;
    why?: string;
    steps: Array<{ text: string; note?: string; oneWay?: true }>;
    checked?: string[];
    unverified?: string[];
  };
};

type Task = { id: string; name: string };
export type Chain = { total: number; tasks: Task[] };
type Steps = { done: number; total: number };
type Focus = {
  id: string; since: number | null; rank?: number; steps?: Steps; waits: string[];
  intent?: string; priority?: "high" | "medium" | "low"; note?: { text: string; at: number | null };
  frees?: Chain; next?: Chain;
};
type State = "ready" | "waiting" | "running" | "unconfirmed";
export type TaskMap = {
  counts: Record<State | "reviews", number>;
  rows: Array<Task & { state: State; review: boolean; look?: true; otherSession?: true; waits: string[]; moreWaits?: number; steps?: Steps; dependencies?: string[] }>;
  reviewed: number;
  looks?: number;
  uncovered: number;
  renumbered?: number;
  reviewDue?: true;
  reviewPlanned?: string;
  coverage: Task[];
  held: boolean;
};

// Work added since the last handoff, or since the track began without one.
// Only tasks on this track have names. Work filed elsewhere is only counted.
export type FoundWork = { since: number; handoff: boolean; here: number; elsewhere: number; unplaced: number;
  tasks: Array<Task & { state: "open" | "done" | "dropped" }> };

export type Panel = {
  // Names the thread and its track in what this window remembers.
  answerScope?: string;
  lookScope?: string;
  // The thread holds the track.
  answerHere?: boolean;
  answerPresses?: "once" | "confirm";
  styleNote?: string;
  meter?: SharedMeter;
  sharedSettings?: Array<{ key: string; label: string; shown: string;
    level: "built-in" | "default" | "project" | "workstream" | "track" }>;
  // Files this project's instructions name that are gone, and rules too long to be read whole.
  drift?: { missing: number; long: number };
  bandColour?: BandColour;
  agents?: AgentContexts;
  // The task each listed agent was dispatched on, whatever became of its run.
  agentTasks?: AgentTask[];
  // The open board runs of its agents, each with the first task it is on.
  agentRuns?: { job: string; id: string; name: string }[];
  // A suggestion for the chat's title. See titleStep.
  chatTitle?: ChatTitle;
  // The runs of this thread's agents on other PCs that T3 does not follow.
  away?: AwayRun[];
  // The notes left when the track was last handed on, newest first.
  handoffs?: Array<{ id: string; status: string; focus: string; at?: number; path: string }>;
  // A sample's own. A thread's questions come through the desk.
  questions: Choice[];
  track: {
    id: string;
    name: string;
    goal: string;
    done: number;
    total: number;
    ready: Task[];
    inHand?: Array<Task & { unconfirmed: boolean }>;
    finished?: Array<Task & { at: number; commit?: string }>;
    work?: Array<{
      id: string; total: number; start: number; commit?: string; commitAt?: number;
      workers: Array<{ kind: "self" | "agent"; name: string; ran: string; dispatch?: string }>;
      checks: Array<{ n: number; state: "done" | "struck" | "current" | "open"; text: string }>;
    }>;
    facts?: { since: number | null; stalled: boolean; chain?: Chain; previousGoal?: string };
    focus?: Focus;
    map?: TaskMap;
    // Why a track with tasks has no map; an older helper leaves it out.
    mapGap?: "older" | "mismatch";
    // The board's finish hold while the map is missing; absent when it is unknown. With a map, map.held says it.
    held?: boolean;
    found?: FoundWork;
    activity?: Array<{ id: string; at: number; name: string; action: string; count: number;
      // The fields an edit changed, by the board's own names.
      fields?: string[] }>;
  };
  workers: Array<Partial<WorkerPlan> & { name: string; kind: string; status: string; guard: string;
    // Names one agent without its id, so two with the same name stay apart.
    dispatch?: string;
    guardAvailability?: "ready" | "off" | "unavailable" | "unknown";
    tokens?: number; depth?: { soft: number; hard: number } }>;
};

export type ActivityRow = NonNullable<Panel["track"]["activity"]>[number] & { place?: string;
  // This thread made the change itself.
  by?: "chat" };
export type LookCursor = { at: number; seq: number };
export type ReadLook = (since: LookCursor | null) =>
  Promise<LookCursor & { new: number; started: number; done: number } | undefined>;
export type ReadActivity = (scope: "project" | "all") => Promise<ActivityRow[]>;
export type HandoffNote = { state: string; focus: string; parkReason?: string; whereWeWere?: string };
export type AwayRun = { id: string; thread: string; title: string; driver?: string; at: number; ended?: number; tasks: string[];
  status: "running" | "completed" | "failed" | "interrupted" | "unconfirmed"; waits?: "approval" | "card" };
export type AgentTask = { dispatch: string; task: string; name?: string };

// True or false as the board says, with or without a map; undefined when it is unknown.
export function finishHeld({ map, held }: Panel["track"]) {
  return map ? map.held : held;
}
