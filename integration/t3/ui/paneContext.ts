import type { Dock } from "./Band";
import type { ChatCheckpoint } from "./chatCheckpoints";
import type { Delivery } from "./delivery";
import type { HandoffNote, Panel, ReadActivity } from "./desktop";
import type { SettingsBoard } from "./settingsMap";

// The earlier tab names, kept for links in cards and the band. targetOf in panelContext.ts says where each lands.
export type Tab = "Questions" | "Track" | "Workers";
export type Destination = { tab: Tab; target?: "map" | "coverage" | "ready" | "review" | "look" | "task" | "first-open" | "task-search" | "recorded" | "woken" | `question-Q${number}` | `T-${number}` | undefined };
// What became of letting the track go. asked: the thread does it itself, on its own PC. waiting: it is saved once these agents are done.
export type LetGoResult = { status: "saved" | "waiting" | "asked" | "refused"; says?: string | undefined };
export type PaneProps = { sample?: boolean; docked?: boolean; initialTrack?: boolean; request?: Destination | undefined;
  // The user has looked at the answers that came in.
  readAnswers?: (() => void) | undefined;
  readActivity?: ReadActivity | undefined;
  finishTrack?: ((outcome: string) => Promise<LetGoResult>) | undefined;
  handoffTrack?: ((note: HandoffNote) => Promise<LetGoResult>) | undefined;
  handoffDraft?: HandoffSource | undefined;
  // When this was read, set only while the board is away and nothing can be saved.
  asOf?: number | undefined;
  // answer: a sample's own press.
  panel: Panel; answer?: ((pick: string) => void) | undefined; delivery?: Delivery | undefined;
  session?: Dock | undefined; workerSession?: Pick<Dock, "roster" | "agents" | "signal" | "onAgents"> | undefined;
  draftText?: ((text: string, prefix?: string) => string) | undefined;
  locateBoard?: Locate | undefined };

// The board's address for one press, signed in when `page` names where it goes.
export type Locate = (page?: string) => Promise<SettingsBoard>;

// This chat and provider, its checkpoint if any, and its latest turn.
export type HandoffSource = { source: string; checkpoint: ChatCheckpoint | undefined; turn: number };

// Folds remember presses for a thread and its track. A sample passes no scope.
export const foldScope = (panel: Panel, sample: boolean) => sample ? undefined : panel.answerScope;
