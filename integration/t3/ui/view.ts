import type { ReviewSelection } from "./reviewSelection";
import type { FinishSetup } from "./finishSetup";
import type { ReplyTrace } from "./replyTrail";
import type { Letting, Over, Release, ThreadView } from "./thread.ts";
import { sys } from "./system.ts";

// This tuple identifies a view. T3's filesystem read permission authorizes access.
export type ViewScope = {
  environmentId: string;
  projectId: string;
  threadId: string;
  cwd: string;
  providerThreadId: string;
};

// The saved selection can change before the first turn on the new provider.
// T3 still points at the previous provider thread during this interval.
export function providerSwitchPending(savedInstance: string,
  thread: { activeProviderThreadId: string | null; providerInstanceId: string },
  leg?: { id: string; providerInstanceId: string }) {
  return !!leg && thread.activeProviderThreadId === leg.id &&
    (leg.providerInstanceId !== thread.providerInstanceId || leg.providerInstanceId !== savedInstance);
}

// What this window knows of the thread's track, in one word that every part of the panel shows.
export type ConnectionKind = "draft" | "unscoped" | "checking" | "missing" | "paired" | "away" | "off" | "update" | "readonly";
type Words = { label: string; title: string; detail: string };
const messages: Record<ConnectionKind, Words> = {
  draft: { label: "New", title: "Before your first message", detail: "The track, its tasks and its questions show here once the thread has started." },
  unscoped: { label: "This thread only", title: "No board for this thread", detail: "Its plan, agents and activity still show here." },
  checking: { label: "Checking", title: "Reading the thread's track", detail: "This takes a moment." },
  missing: { label: "No track", title: "This thread has no track", detail: "Its questions and the project's tracks show here. Take a track under Tracks, or ask the thread to." },
  paired: { label: "Connected", title: "Up to date", detail: "The track and its questions come from your board, and every press saves there." },
  away: { label: "Board away", title: "The board is not answering", detail: "What you see is what it last said. AskerDo keeps asking, and this comes back by itself." },
  off: { label: "AskerDo away", title: "AskerDo on this " + sys.pc + " is not answering", detail: "What you see is what it last said. It starts again by itself. If it stays away, restart T3." },
  update: { label: "Update AskerDo", title: "AskerDo needs its update", detail: "The panel and the AskerDo on this " + sys.pc + " are of different versions. Update AskerDo, then restart T3." },
  readonly: { label: "Read only here", title: "This window cannot save to the board", detail: "" },
};
// The two that name the thread's own computer, which can be of another system than this one.
const readonly = (there: string): Words => ({ ...messages.readonly,
  detail: "What you see is what the thread's " + there + " last wrote. Type an answer in a message instead, such as 106a, or press it in T3's desktop app." });
const elsewhere = (there: string): Words => ({ label: "Another board", title: "This thread's " + there + " is on another board",
  detail: "What you see is what that " + there + " last wrote. Join that board on this " + sys.pc + " to answer here, or type an answer in a message, such as 106a." });
// Why the thread has no track now, as the board has it.
export function overWords({ reason, track: id, name, by, parked }: Over): Words {
  const track = id + (name ? " " + name : ""), again = " Take a track under Tracks, or ask the thread to.";
  switch (reason) {
    case "taken": return { label: "Track taken", title: "Another thread took " + track, detail: (by?.pc ? "It is on " + by.pc + ". " : "") + "This thread no longer has it." + again };
    case "finished": return { label: "Finished", title: track + " is finished", detail: "This thread has no track now." + again };
    case "dropped": return { label: "Dropped", title: track + " was dropped", detail: "This thread has no track now." + again };
    case "handed": return { label: parked ? "Parked" : "Handed off", title: track + (parked ? " was parked" : " was handed off"), detail: "It waits under Tracks for any thread to go on with it." };
    case "released": return { label: "No track", title: "This thread no longer has " + track, detail: "No thread has it now." + again };
  }
}
// The t3Connect setting approves reading T3. A track is picked up, shown and saved to without it.
const unread = "AskerDo may not read this thread in T3 on this " + sys.pc + ", so what only T3 knows can be missing here, such as its agents. To allow it, ask the thread or run askerdo settings set t3Connect on.";
type Read = { from?: "server" | "file" | undefined; trouble?: "off" | "old" | "told" | undefined };
// app: a window that can reach the AskerDo of its own PC. there: what to call the computer that runs the thread.
export function threadConnection(fixed: "draft" | "unscoped" | undefined, view: ThreadView | undefined, read: Read | undefined, app: boolean, there = sys.other) {
  const { trouble, from } = read ?? {}, blocked = view?.reader?.state === "blocked" ? view.reader.says : undefined, notice = trouble ? undefined : view?.notice?.says;
  const kind: ConnectionKind = fixed ?? (trouble === "old" ? "update" : from === "file" && !trouble ? "readonly" : !app ? view ? "readonly" : "checking" : trouble ? "off" :
    !view ? "checking" : view.board !== "ready" ? "away" : view.track ? "paired" : "missing");
  const base = kind === "missing" && view?.over ? overWords(view.over) : kind === "readonly" ? (app ? elsewhere : readonly)(there) :
    blocked && (kind === "paired" || kind === "missing") ? { label: "Needs attention", title: "AskerDo cannot follow this thread yet", detail: blocked + " AskerDo keeps trying. Your presses still save." } : messages[kind];
  // The server says what is in the way and what to do, so its words replace the general ones.
  const words = notice ? { label: base === messages.paired || base === messages.missing ? "Needs attention" : base.label, title: base === messages.paired ? "Something is in the way" : base.title, detail: notice } :
    view?.reader?.state === "off" && kind === "paired" ? { ...base, detail: base.detail + " " + unread } :
    view?.reader?.state === "elsewhere" && kind === "paired" ? { ...base, detail: base.detail + " " + (view.reader.says ?? "") } : base;
  return { kind, ...words, ...(view?.follows && { follows: view.follows }), ...(view?.release && { release: view.release as Release & { update?: () => Promise<unknown> } }), warning: !!notice || !!blocked || kind === "away" || kind === "off" || kind === "update" };
}
export type Connection = ReturnType<typeof threadConnection> & {
  finishedTrack?: { id: string; name: string; handoff?: "waiting" | "parked" | undefined; dismiss(): void } | undefined;
  review?: ReviewSelection | null | undefined;
  finish?: FinishSetup | undefined;
  replies?: readonly ReplyTrace[] | undefined;
  queueChange?: import("./replyTrail").QueueChange | undefined;
  pendingReplies?: import("./replyTrail").PendingReplies | undefined;
  sendNow?: import("./delivery").Delivery["now"];
  providers?: { from: string; to: string } | undefined;
  // Set only while the board answers.
  look?: { scope: string; read: import("./desktop").ReadLook } | undefined;
  // cancel: drops one that waits, or puts away one that failed.
  letting?: (Letting & { name?: string | undefined; cancel?: () => Promise<void> }) | undefined;
};

// The ledger's view of a reported compaction threshold, present only for a
// running worker whose plan differs from the legacy handoff marks.
export type WorkerPlan = { strategy: "handoff" | "compact"; estimate: "none" | "malformed" | "valid";
  compactAt?: number; protection?: "compact" | "guard" };
type PlanRow = Partial<WorkerPlan> & { tokens?: number; status?: string; guard?: string; guardAvailability?: string;
  depth?: { soft: number; hard: number } | undefined };

// Undefined when the row carries no plan, null when the plan is inconsistent.
export function workerPlan(row: PlanRow): WorkerPlan | null | undefined {
  const { strategy, estimate, compactAt, protection, depth } = row;
  if ([strategy, estimate, compactAt, protection].every(value => value === undefined)) return;
  const valid = estimate === "valid";
  const marks = !!depth && Number.isSafeInteger(depth.soft) && depth.soft > 0 &&
    Number.isSafeInteger(depth.hard) && depth.hard > depth.soft;
  if (row.status !== "running" || (strategy !== "handoff" && strategy !== "compact") ||
      (estimate !== "none" && estimate !== "malformed" && estimate !== "valid") ||
      valid !== (Number.isSafeInteger(compactAt) && compactAt! >= 10) || (!valid && compactAt !== undefined) ||
      (depth !== undefined && !marks)) return null;
  const fits = protection === "compact" ? strategy === "compact" && valid && !depth
    : protection === "guard" ? marks && (strategy === "compact" ? !valid : valid && depth!.hard < compactAt!)
    : protection === undefined && !depth;
  return fits ? { strategy, estimate, ...(valid && { compactAt: compactAt! }), ...(protection && { protection }) } : null;
}

// One line on what the threshold means for this worker. It describes the
// ledger plan only: no notice is claimed to have reached the worker.
export function workerPlanNote(row: PlanRow): string | undefined {
  const plan = workerPlan(row);
  if (!plan) return;
  const at = plan.compactAt?.toLocaleString();
  const unread = plan.estimate === "malformed" ? "The reported compaction threshold could not be read"
    : "No compaction threshold is confirmed";
  if (plan.protection === "compact") {
    if (row.guard === "soft" || row.guard === "hard")
      return "The earlier wrap stays open until this agent reports back.";
    if (row.tokens !== undefined && row.tokens >= plan.compactAt!)
      return "Reached the " + at + "-token estimate. Check the agent in T3 for a completed compaction.";
    return "Auto-compact expected near " + at + " tokens. No handback is scheduled.";
  }
  if (plan.protection === "guard") return plan.strategy === "compact"
    ? unread + ", so your soft and hard marks apply instead."
    : "Marks sit below the reported " + at + "-token compaction threshold so this agent can hand back before it compacts.";
  if (row.guardAvailability === "off") return;
  if (plan.strategy === "handoff") return plan.estimate === "malformed" ? unread + ", so no marks are set." : undefined;
  if (!plan.compactAt) return unread + " and no fallback marks are set.";
}

function fields(scope: ViewScope) {
  const { environmentId, projectId, threadId, cwd, providerThreadId } = scope;
  return [environmentId, projectId, threadId, cwd, providerThreadId];
}

export const scopeKey = (scope: ViewScope) => JSON.stringify(fields(scope));

export async function scopeDigest(scope: ViewScope) {
  if (!fields(scope).every((s) => typeof s === "string" && s.trim())) throw new Error("Incomplete scope");
  const data = new TextEncoder().encode(scopeKey(scope));
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("");
}
