import type { Activity, Context, PlanSignal, Roster } from "./session";
import type { Timing } from "./timing";
import type { Connection } from "./view";

// What the band and the panel know about this chat, and the one word for its state.
export type Session = {
  connection?: Connection | undefined;
  project?: string | null; folder?: string | null; worktree?: boolean; branch?: string | null;
  title?: string | null; model?: string | null; effort?: string | null; working?: boolean; compacting?: boolean;
  agents?: number | null; roster?: Roster | undefined;
  step?: string | undefined; steps?: readonly { status: string; text: string }[] | undefined;
  activity?: Activity | undefined; signal?: PlanSignal | undefined;
  context?: Context | null;
  timing?: Timing | undefined;
};

export const modelName = (data: Session) => [data.model, data.effort].filter(Boolean).join(" · ");
export function stateOf(data: Session) {
  if (data.connection?.kind === "draft") return "New thread";
  const { run, pending } = data.activity ?? {};
  if (data.compacting) return "Compacting";
  if (data.signal?.waiting === "approval") return "Approval";
  if (data.signal?.waiting === "input" || pending?.needsAction) return "Needs input";
  if (run?.settling) return "Settling";
  if (data.working) return "Working";
  if (data.signal?.background || pending) return "Background work";
  if (run?.status === "failed") return "Failed";
  if (run?.status === "interrupted" || run?.status === "cancelled") return "Stopped";
  if (run?.status === "queued") return "Queued";
  return "Idle";
}

// A family alert can outlive the matching visible child. Keep the action
// functional even when no name can be attributed to the current request.
export function requestingAgent(data: Session) {
  const kind = data.signal?.childRequest;
  return kind ? data.roster?.recent.find(w => w.request === kind && w.title && w.title !== "Agent") : undefined;
}
