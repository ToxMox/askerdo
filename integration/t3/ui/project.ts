// The rest of the project: other tracks, other sessions' questions and the calls only the user can close.
// It also works in a thread that holds no track. Its client is threadClient in threadPanel.ts.
import type { ActivityRow, LookCursor } from "./desktop.ts";
import type { SettingsBoard } from "./settingsMap.ts";
import type { AnswerPost, Post, ThreadView, TrackReply } from "./thread.ts";

export type ChatTitle = { track: string; leg: number; name: string; text?: string };

// What Claude's own transcripts on this PC say of the context each of its agents holds.
// agent: its ledger digest. model and chat: the models of the agent and of this chat.
export type AgentContexts = { chat?: string; rows: { agent: string; used: number; model: string; at?: number; compactedAt?: number }[] };

export type ProjectOption = { type: string; option: string; then: string; catch?: string };
export type ProjectDetail = {
  ask: string; waits?: string; undo?: string; where?: string; why?: string;
  // The why in its labelled parts, when the board worded it.
  points?: Array<{ label: string; text: string }>;
  steps: Array<{ text: string; note?: string; oneWay?: true }>;
  checked?: string[]; unverified?: string[];
};
export type ProjectQuestion = {
  // title: the name as a card heads it, when that is shorter.
  id: string; version: number; name: string; title?: string; kind: "choice" | "go" | "look" | "general"; blocking: boolean;
  askedAt?: number;
  from: { track?: string; trackName?: string; pc?: string; project?: string; thisChat: boolean };
  // Tasks that wait on the answer.
  waiting?: Array<{ id: string; name?: string }>;
  path: string;
  // Why it woke, as "T-12 closed".
  back?: string;
} & ({
  readOnly?: undefined;
  // Names this wording of the question, so one answer sends one message.
  receipt?: string;
  ask: string; because: string; pick: string | null; options: ProjectOption[];
  detail?: ProjectDetail;
  // Set when the question reopens an earlier ruling.
  prior?: { why: string; rulings: Array<{ id: string; name: string; quote: string; declined: string[] }> };
  // The letter that also lets the asking session act, and what it may do.
  grants?: { pick: string; effects: string[] };
  placement?: true;
  // The task a placement answer files, by its own name.
  files?: { task?: string; name: string; about?: string; created?: string };
} | { readOnly: true });

// An answer already saved, and how it was given: typed in a message, pressed on a card or page, or recorded by the thread.
export type AnsweredQuestion = {
  id: string; name: string; kind: ProjectQuestion["kind"]; ask: string; options: ProjectOption[]; path: string;
  pick: string | null; note: string; version: number; amended?: true; at?: number; how?: "typed" | "pressed" | "recorded";
};
export type SleepingQuestion = { id: string; version: number; name: string; wakes: string; kind?: ProjectQuestion["kind"]; ask?: string };
// What became of a token the user typed in a message.
export type TypedAnswer = { message: string; token: string; name?: string; why?: "question" | "mention" | "two";
  // The answer that stands, when another device's was saved first.
  stands?: string;
  state: "saved" | "already" | "taken" | "changed" | "unclear" | "missing" | "missing-option" | "needs-words" | "unconfirmed" };
export type ProjectCall = {
  id: string; kind: "override" | "scrub";
  text: string; record?: string; why?: string; since?: number; until?: number;
  change?: string; measure?: string; records?: string[]; stale?: "expired" | "changed"; path?: string;
  // A choice opens a board page (path) or is saved with its ticket.
  // confirm: ask the user a second time before sending.
  choices: Array<{ label: string; does?: string; path?: string; ticket?: string; confirm?: true }>;
};

export type ProjectTrack = {
  id: string; name: string; workstream?: string; workstreamName?: string; path: string;
  section: "held" | "ready" | "elsewhere" | "parked"; state: "active" | "waiting" | "new" | "parked";
  // "parked" uses the Resume parked path, "free" the ordinary pickup, "finished" opens it again.
  pickup?: "free" | "parked" | "finished";
  progress?: { done: number; total: number };
  goal?: string; stalled?: true; woken?: true; ready?: number; reviewDue?: boolean; onHold?: true;
  // wakes is null when nothing reopens the track on its own.
  parked?: { reason: string; wakes: string | null };
  handoff?: { id: string; focus: string; at?: number };
  waitsOnYou?: string[];
  questions?: { open: number; blocking: number };
  running?: { app: "T3" | "Claude"; ref: string; pc?: string; seenAt?: number; quietSince?: number;
    tasks: Array<{ id: string; name: string; state: "running" | "unconfirmed" }> };
};

export type ProjectNews = {
  id: string; kind: string; text: string; detail?: string; at?: number;
  from: { who: "session" | "you" | "board"; pc?: string; thisPc?: boolean };
  record?: string; path?: string;
  // unknown: Claude's own plugin delivers it and has not shown whether it did.
  status: "waiting" | "told" | "unknown";
};

export type ProjectPage = {
  at: number; stale?: true; project: string;
  // The track this chat holds or views. Absent in a chat with no track.
  track?: string;
  questions: ProjectQuestion[];
  asleep?: SleepingQuestion[];
  calls: ProjectCall[];
  tracks: { held?: ProjectTrack; ready: ProjectTrack[]; elsewhere: ProjectTrack[]; parked: ProjectTrack[];
    totals: { ready: number; elsewhere: number; parked: number } };
  totals: { questions: number; blocking: number; calls: number };
  // What is wrong with AskerDo for T3 on this PC. Absent when nothing is, or before the first check ends.
  health?: ProjectHealth;
  // Parts that could not be read this time. An earlier copy may be shown.
  unavailable?: Array<"questions" | "tracks" | "calls">;
  // A press can ask the helper for the board's address.
  boardPages?: true;
};

// command is what the fix tells the user to run, where it names one.
export type ProjectHealth = { checking: boolean; problems: { about: string; problem: string; fix: string; command?: string }[] };

// refresh: the question changed first and nothing was saved. Read it again.
export type ProjectSaved = { status: "refresh" } |
  // The board would not do it, in its own words. Nothing changed.
  { status: "refused"; why: string } |
  { status: "saved"; id?: string; already?: boolean; version?: number;
    // What this window has to say to the thread now. Absent when the answer belongs to another one.
    post?: AnswerPost;
    to?: { track?: string; pc?: string; thisChat: boolean };
    // Why a placement answer created no task.
    notFiled?: string };
export type SetAside = { action: "snooze"; until: string } | { action: "snooze"; wakeOn: string } | 
  // next: it wakes when another thread takes the question's track. The note says so in words.
  { action: "snooze"; note: string; next?: true } |
  { action: "drop"; note?: string | undefined };
export type Seen = { id: string; version: number };

export type PickupReply = { status: "refresh" } | { status: "refused"; says: string } | Extract<TrackReply, { status: "saved" | "waiting" | "ask-thread" }>;

// check: look at this PC's T3 setup again. fresh: read the board now.
export type ReadHow = "check" | "fresh";
export type ProjectClient = {
  read(how?: ReadHow): Promise<ProjectPage>;
  answer(question: Seen, pick: string | null, note?: string): Promise<ProjectSaved>;
  change(question: Seen, pick: string | null, note?: string): Promise<ProjectSaved>;
  setAside(question: Seen, how: SetAside): Promise<ProjectSaved>;
  // Wakes a sleeping question, or opens a dropped one again.
  restore(question: Seen): Promise<ProjectSaved>;
  // Reads the thread again, with this question whichever thread asked it. Throws while the board is away.
  now(question?: string): Promise<ThreadView>;
  // Takes back what the thread saved. at names one note of a record.
  withdraw(record: string, at?: string): Promise<ProjectSaved>;
  choose(choice: ProjectCall["choices"][number], confirmed?: true): Promise<ProjectSaved>;
  // One window posts each message: start claims it, sent ends it and unsent gives it back. told: the thread has it already.
  told(id: string, step: "start" | "sent" | "unsent"): Promise<{ yours: boolean; post?: Post; told?: boolean }>;
  locateBoard(page?: string): Promise<SettingsBoard>;
  onTrack(action: "finish" | "handoff" | "park" | "pickup", body: object): Promise<TrackReply>;
  // Only on the user's press. A track this thread has is parked first.
  pickUp(track: ProjectTrack): Promise<PickupReply>;
  activity(scope: "project" | "all"): Promise<ActivityRow[]>;
  // Installs this newer AskerDo on this PC. A second press finds the first one at work.
  update(version: string): Promise<unknown>;
  look(since: LookCursor | null): Promise<(LookCursor & { new: number; started: number; done: number }) | undefined>;
};

// Offer a title, or keep one AskerDo set in step. Any other title is the
// user's or T3's own, and only a press may replace it.
export function titleStep(offered: ChatTitle | undefined, current: string, applied: string | undefined) {
  if (!offered?.text || offered.text === current) return "none" as const;
  return applied !== undefined && applied === current ? "follow" as const : "offer" as const;
}
