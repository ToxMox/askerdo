import { createContext, useContext, type ReactNode } from "react";
import type { T3Project } from "./t3Parts";
import type { TrackConnection } from "./ConnectionStatus";
import type { Destination, Locate, PaneProps } from "./paneContext";
import type { ProjectClient, ProjectPage } from "./project";
import type { Desk } from "./questionDesk";
import type { Context, PlanSignal, Roster } from "./session";
import type { ActivityProps } from "./SessionActivity";
import type { LookCounts } from "./useSinceLook";
import type { TimingControls } from "./useTiming";

// The one source every view of the panel reads. Workspace provides it, so a
// view takes no props and can be drawn alone from a sample.
export const views = ["Now", "Questions", "Tracks", "Activity"] as const;
export type View = (typeof views)[number];

// What a link asks a view to show. The view scrolls to it and focuses it once.
// record: a board number such as `Q12`, `T-5`, `TR-3` or `K-9`. section is one of
//   Now: task, agents
//   Questions: answered, woken, replies
//   Tracks: map, coverage, ready, review, look, task, first-open, task-search, saved
//   Activity: compactions
export type Target = { view: View; record?: string | undefined; section?: string | undefined };
export type Page = "help" | "handoff" | "search";
export type SessionSection = "summary" | "compactions" | "handoff" | "replies";

// Links written for the panel's earlier tabs. This is the one place that says where each lands now.
export function targetOf({ tab, target }: Destination): Target {
  if (tab === "Workers") return { view: "Now", section: "agents" };
  if (tab === "Questions") return target?.startsWith("question-") ? { view: "Questions", record: target.slice(9) } :
    { view: "Questions", section: target === "recorded" ? "answered" : target };
  if (target === "task") return { view: "Now", section: "task" };
  return target?.startsWith("T-") ? { view: "Tracks", record: target } : { view: "Tracks", section: target };
}
export function sectionTarget(section: SessionSection): Target | "handoff" {
  return section === "handoff" ? section : section === "compactions" ? { view: "Activity", section } :
    section === "replies" ? { view: "Questions", section } : { view: "Now" };
}
// The same link for a component that still reads the earlier form.
export function destinationOf(target: Target | undefined): Destination | undefined {
  const { view, record, section } = target ?? {};
  if (view === "Questions") return { tab: "Questions", target: record ? "question-" + record as `question-Q${number}` :
    section === "answered" ? "recorded" : section === "woken" ? section : undefined };
  if (view === "Tracks") return { tab: "Track", target: record?.startsWith("T-") ? record as `T-${number}` :
    section as Destination["target"] };
  return undefined;
}

export type SessionData = ActivityProps & {
  working: boolean; compacting: boolean; active: boolean;
  // The provider this thread runs on now.
  logo?: { driver: string; name: string } | undefined;
  model: string | null; effort?: string | null | undefined; branch?: string | null | undefined;
  context: Context | null; limits: ReactNode;
  steps?: readonly { id: string; status: string; text: string }[] | undefined;
  signal?: PlanSignal | undefined; roster?: Roster | undefined; agents: number | null;
  timing?: TimingControls | undefined;
  onAgents?: (() => void) | undefined; onChanges?: (() => void) | undefined;
};

export type ProjectData = {
  // The last good read stays while a new one fails. Then `failed` says so.
  page?: ProjectPage | undefined; at?: number | undefined; client: ProjectClient; failed?: string | undefined;
  refresh: () => Promise<void>;
  // Looks at this PC's T3 setup again. Absent in a sample.
  check?: (() => Promise<void>) | undefined;
  // Reads the board now, never a page kept from some seconds ago, and gives that page. Nothing while the page is not being read.
  fresh?: (() => Promise<ProjectPage | undefined> | undefined) | undefined;
  // What Claude's transcripts say of its agents.
  contexts?: import("./project").AgentContexts | undefined;
  // Opens board pages in a chat with no track of its own.
  locateBoard?: Locate | undefined;
};

export type PanelData = {
  sample?: boolean | undefined;
  session: SessionData;
  connection?: TrackConnection | undefined;
  // This chat's own track. Absent in a chat with no track.
  board?: Omit<PaneProps, "sample" | "docked" | "initialTrack" | "request"> | undefined;
  // The whole project. Present in any connected chat, with or without a track.
  project?: ProjectData | undefined;
  // Every question this window can see, and what became of the last presses. blocking: how many hold up work.
  questions?: { blocking?: number; desk?: Desk | undefined } | undefined;
  // Opens the example, while the thread has nothing of its own to show.
  start?: { sample: () => void } | undefined;
  // Task counts that changed since the user last had the panel open.
  since?: LookCounts | undefined;
  transition?: "clear" | "handoff" | undefined;
  // This chat's project as T3 knows it, for ProjectFavicon.
  t3Project?: T3Project | undefined;
  target?: Target | undefined;
  go: (view: View, to?: Omit<Target, "view">) => void;
  // Pages that open over the tabs from the header.
  open: (page: Page) => void;
};

// What a record's number needs to say what it knows and where a press goes.
export type RecordSource = Pick<PanelData, "sample" | "board" | "project" | "questions" | "go">;
// Where a press gets the board's address: this chat's track, else its project. A sample has none.
export const boardLocator = (data: RecordSource | null) => data?.sample ? undefined : data?.board?.locateBoard ?? data?.project?.locateBoard;
export const PanelContext = createContext<PanelData | null>(null);
// The same for the band and the cards in the chat, which stand outside the panel.
export const ChatRecords = createContext<RecordSource | null>(null);
export function useRecords(): RecordSource | null {
  const panel = useContext(PanelContext), chat = useContext(ChatRecords);
  return panel ?? chat;
}
export function usePanel() {
  const data = useContext(PanelContext);
  if (!data) throw new Error("A panel view needs its PanelContext");
  return data;
}
// False while the view is another tab or the window is hidden. Slow or
// repeating work stops then.
export const ViewVisible = createContext(true);

// What is known of this chat's track while none is drawn, so a view never claims what it did not read.
export function trackRead({ connection }: Pick<PanelData, "connection">): "draft" | "reading" | "away" | "none" | "far" | "unconnected" {
  switch (connection?.kind) {
    case "draft": return "draft";
    case "missing": return "none";
    case "readonly": return "far";
    case "away": case "off": case "update": return "away";
    case "unscoped": case undefined: return "unconnected";
    default: return "reading";
  }
}
