import type { ProviderTurn, T3Shell } from "./t3Data";
import { linkedDispatch } from "./linkedDispatch.ts";
import { linkedCommits, type LinkedCommit } from "./linkedCommits.ts";
import type { Agent, AgentActions, BackgroundRow, StepRow } from "./agents";
import { maskSecrets } from "./format.ts";
import type { AgentReadings } from "./agentReadings";

export type Context = {
  usedTokens: number; maxTokens?: number | null; autoCompactThreshold?: number | null; updatedAt?: string;
};

// All three meters use the same estimate. An estimate may be much smaller
// than capacity, and a percentage rounded up for display is not a crossing.
export function contextReading(context?: Context | null, compacting = false) {
  const { usedTokens: used = 0, maxTokens, autoCompactThreshold } = context ?? {};
  const capacity = maxTokens && maxTokens > 0 ? maxTokens : null;
  const target = autoCompactThreshold && autoCompactThreshold > 0 ? autoCompactThreshold : null;
  const pct = capacity === null ? null : Math.min(100, Math.max(0, Math.round(used / capacity * 100)));
  const gap = target === null ? null : target - used;
  const warn = compacting || (target ? used >= target * .9 : capacity ? used >= capacity * .85 : false);
  return { capacity, target, pct, gap, warn };
}

// The host has already reconciled parent and child events, rolled back runs,
// hidden threads and workflows with the same resolver as its agents panel.
// Keep only the display fields. In particular, never use a prompt as a title.
export type ChildRequest = "approval" | "user_input";
export type AgentShell = Partial<Pick<T3Shell,
  "projectId" | "forkedFrom" | "activeRunId" | "activityRunStartedAt" | "workflowRun" | "delegatedFrom" | "handoff" |
  "status" | "latestRunId" | "latestRunStartedAt" | "latestRunCompletedAt" | "latestRunStopRequested">> & {
  id: string; title: string; creationSource: string;
  lineage: { rootThreadId: string; parentThreadId: string | null; relationshipToParent: string | null;
    sideChat?: boolean | undefined; workflowStep?: boolean | undefined };
  archivedAt: unknown; deletedAt: unknown;
  providerInstanceId: string; activeProviderThreadId: string | null;
  activityRunStatus?: string | null | undefined;
  modelSelection?: { model: string; instanceId?: string | undefined } | null | undefined;
  pendingRuntimeRequest?: { id?: string; kind: string; createdAt: Stamp; blocking?: boolean | undefined } | null | undefined;
};
export type AgentRow = {
  active: boolean; status: string; sortTimeMs: number;
  parentThreadId?: string; childThreadId?: string | null;
  subagent: { title?: string | null | undefined; executedModel?: string | undefined; model?: string | null | undefined;
    id?: string; threadId?: string; childThreadId?: string | null; providerThreadId?: string | null; providerInstanceId?: string;
    origin?: string; createdBy?: string; driver?: string; workflow?: unknown;
    status?: string; result?: unknown; resultOmitted?: unknown;
    remoteChild?: { label?: unknown; environmentId?: unknown; threadId?: unknown; runId?: unknown;
      stoppedThere?: unknown } | undefined } | null;
  childShell: Pick<AgentShell, "title" | "modelSelection"> &
    Partial<Pick<AgentShell, "id" | "lineage" | "activeProviderThreadId" | "providerInstanceId" | "pendingRuntimeRequest">> | null;
  workflowGroup?: unknown;
  startedAt?: Stamp; completedAt?: Stamp; updatedAt?: Stamp;
};
export type Attention<S extends AgentShell> = {
  threadId: string; kind: ChildRequest | null; shells: readonly S[]; requestOf: (shell: S) => ChildRequest | null;
  providers?: ReadonlyMap<string, readonly { instanceId: string; driver?: string | undefined }[]>;
};
export type LinkedTarget = {
  parentThreadId: string; nodeId: string; environmentId: string; threadId: string; runId: string;
};
export type Roster = {
  total: number; active: number; summary: string;
  // Every agent for the Now view and the band, with what a press can do and its live figures.
  list?: Agent[]; actions?: AgentActions; readings?: AgentReadings;
  groups: Array<{ status: string; count: number }>;
  // Display only. Context checks stay bound to the same four recent agents.
  additional?: Roster["recent"];
  // "unconfirmed" is ours: T3 ended a linked worker its own machine has not.
  recent: Array<{ title: string; model: string | null; status: string; source: string | null;
    machine?: string; provider?: string;
    request?: ChildRequest; requestedAt?: number; nonblocking?: boolean;
    dispatch?: () => string;
    linked?: () => LinkedTarget;
    // Unverified worker claims. One entry past linkedCommitLimit means more were reported.
    reportedCommits?: LinkedCommit[];
    started: number | null; ended: number | null; updated: number | null }>;
};

// T3 may know the model the provider actually ran after dispatch. Only
// display short model labels or slugs, never opaque metadata or paths.
export function modelLabel(value?: string | null) {
  if (typeof value !== "string" || value.length > 100 || /[\x00-\x1f\x7f]/.test(value)) return null;
  const label = value.trim();
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._+():@/-]*$/u.test(label) ||
      /:\/|\.\.\/|\b(?:Bearer\s|sk-[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{20,}|t3-[0-9a-f]{64})/i.test(label)) return null;
  return label;
}

const secretText = /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|:\/\/|[A-Za-z]:[\\/]|^\/|\b(?:Bearer\s|sk-[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{20,}|[a-f0-9]{32,}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})/i;
// A Mac path in its own letters only: "GET /users/me" is a route.
const macPath = /~\/|\/(?:Users|Volumes)\//;
export const isPrivate = (text: string) => secretText.test(text) || macPath.test(text);

// Stock T3 can use "remote" for the driver. Resolve its instance only
// within the named environment, as in T3's native agent list.
// A label that repeats an id stays out, and an unknown driver is not guessed.
export const providers = new Map([["codex", "Codex"], ["claudeAgent", "Claude"], ["cursor", "Cursor"], ["muse", "Muse"],
  ["pi", "Pi"], ["opencode", "OpenCode"], ["antigravity", "Antigravity"]]);
function remoteFacts(agent: AgentRow["subagent"], byEnvironment: Attention<AgentShell>["providers"]) {
  const remote = agent?.remoteChild;
  if (!remote) return {};
  const label = typeof remote.label === "string" ? remote.label.trim() : "";
  const machine = label && !isPrivate(label) && ![remote.environmentId, remote.threadId, remote.runId, agent.id,
    agent.threadId, agent.childThreadId, agent.providerThreadId, agent.providerInstanceId].includes(label) ? label : null;
  const driver = agent.driver === "remote" && typeof remote.environmentId === "string" && agent.providerInstanceId
    ? byEnvironment?.get(remote.environmentId)?.find(p => p.instanceId === agent.providerInstanceId)?.driver
    : agent.driver;
  const provider = providers.get(driver ?? "");
  // Bound long machine labels while keeping the provider and model visible.
  return { ...(machine && { machine: machine.length > 40 ? machine.slice(0, 39).trimEnd() + "\u2026" : machine }),
    ...(provider && { provider }) };
}

// T3 0.1.16 links a remote worker by three ids and leaves its local child null.
// A row missing any of them cannot be matched to one dispatch.
export function dispatchSource(agent: NonNullable<AgentRow["subagent"]>) {
  const { id, threadId, remoteChild: remote } = agent;
  if (!id) return undefined;
  if (remote == null) return JSON.stringify([threadId, id]);
  return threadId ? linkedDispatch(threadId, agent) : undefined;
}

// A finished worker stays openable. Any other row that claims the same remote
// thread, even an invalid one, leaves the destination ambiguous.
export function linkedTargets(rows: readonly AgentRow[], threadId?: string) {
  const targets = new Map<AgentRow, LinkedTarget>();
  if (!threadId) return targets;
  const claims = new Map<string, { key: string | undefined; rows: AgentRow[] } | null>();
  for (const row of rows) {
    const agent = row.subagent;
    const remote = agent?.remoteChild;
    if (!agent || !remote) continue;
    const key = row.workflowGroup ? undefined : linkedDispatch(threadId, agent);
    const place = JSON.stringify([remote.environmentId, remote.threadId]);
    const claim = claims.get(place);
    if (claim === undefined) claims.set(place, { key, rows: [row] });
    else if (claim && claim.key === key) claim.rows.push(row);
    else claims.set(place, null);
  }
  for (const claim of claims.values()) {
    if (!claim?.key) continue;
    const [parentThreadId, nodeId, environmentId, remoteThreadId, runId] =
      JSON.parse(claim.key) as [string, string, string, string, string];
    for (const row of claim.rows)
      targets.set(row, { parentThreadId, nodeId, environmentId, threadId: remoteThreadId, runId });
  }
  return targets;
}

export function agentTitle({ subagent, childShell, childThreadId, parentThreadId, workflowGroup }: AgentRow) {
  // T3's subagentThreadTitle copies prompt text into an untitled child
  // shell. A standalone display label is safe only without a child link.
  const fallback = workflowGroup ? "Workflow" : "Agent";
  const shellLabel = !childThreadId && !childShell?.lineage && !childShell?.id ? childShell?.title : null;
  const name = subagent?.title?.trim() || shellLabel?.trim();
  if (!name || [childThreadId, parentThreadId, childShell?.id, childShell?.activeProviderThreadId,
      childShell?.providerInstanceId, childShell?.lineage?.rootThreadId, childShell?.pendingRuntimeRequest?.id,
      subagent?.id, subagent?.threadId, subagent?.childThreadId, subagent?.providerThreadId,
      subagent?.remoteChild?.environmentId, subagent?.remoteChild?.threadId, subagent?.remoteChild?.runId].includes(name) ||
      isPrivate(name))
    return fallback;
  return name.slice(0, 160);
}

// Both collections must come from this render. Matching IDs alone could
// attribute a previous provider's request to a newer child in the same row.
export function agentRequests<S extends AgentShell>(rows: readonly AgentRow[], attention?: Attention<S>) {
  const requests = new Map<AgentRow, Pick<Roster["recent"][number], "request" | "requestedAt" | "nonblocking">>();
  if (!attention?.kind || !attention.threadId || !["approval", "user_input"].includes(attention.kind)) return requests;
  const { threadId, shells, requestOf, kind } = attention;
  const children = new Map<string, S | null>();
  for (const shell of shells) children.set(shell.id, children.has(shell.id) ? null : shell);
  const visible = new Map<string, AgentRow | null>();
  for (const row of rows) {
    const id = row.childThreadId;
    if (id) visible.set(id, visible.has(id) ? null : row);
  }
  for (const [id, row] of visible) {
    const shell = children.get(id);
    if (!row || !shell || row.childShell !== shell || id === threadId || row.workflowGroup ||
        shell.archivedAt !== null || shell.deletedAt !== null || shell.creationSource === "provider" ||
        shell.lineage?.rootThreadId !== threadId || shell.lineage.relationshipToParent !== "subagent" ||
        !row.parentThreadId || row.parentThreadId === id || shell.lineage.parentThreadId !== row.parentThreadId ||
        shell.lineage.sideChat || shell.lineage.workflowStep || !shell.providerInstanceId ||
        shell.modelSelection?.instanceId !== shell.providerInstanceId) continue;
    const agent = row.subagent;
    if (agent && (agent.origin !== "app_owned" || agent.remoteChild || agent.childThreadId !== id ||
        agent.threadId !== row.parentThreadId || agent.providerInstanceId !== shell.providerInstanceId ||
        (agent.providerThreadId != null && agent.providerThreadId !== shell.activeProviderThreadId))) continue;
    if (requestOf(shell) !== kind) continue;
    // A background wait can outlive the run and its original request. Do
    // not borrow the date or blocking state of an unrelated card.
    const pending = shell.pendingRuntimeRequest;
    const card = shell.activityRunStatus != null && pending && pending.kind !== "auth_refresh" &&
      (pending.kind === "user_input") === (kind === "user_input");
    const requestedAt = card ? epoch(pending.createdAt) : null;
    requests.set(row, { request: kind, ...(requestedAt != null && { requestedAt }),
      ...(card && pending.blocking === false && { nonblocking: true }) });
  }
  return requests;
}

// T3 can end a linked worker after losing contact while it keeps working.
// Same rule as remoteEndPending, which also holds our owner's run open.
const terminal = (status = "") => ["completed", "failed", "interrupted", "cancelled"].includes(status);
export function shownStatus({ subagent }: AgentRow, status: string) {
  return subagent?.remoteChild != null && subagent.remoteChild.stoppedThere !== true && !activeAgent(status) &&
    (terminal(status) || terminal(subagent.status)) ? "unconfirmed" : status;
}

export function agentRoster<S extends AgentShell>(overview: {
  rows: readonly AgentRow[]; liveCount: number; totalCount: number;
  statuses?: readonly string[];
  workflowMemberDescendants: { values(): Iterable<readonly AgentRow[]> };
}, summary: string, attention?: Attention<S>): Roster | undefined {
  if (!overview.totalCount) return undefined;
  const rows = [...overview.rows, ...Array.from(overview.workflowMemberDescendants.values()).flat()];
  const requests = agentRequests(rows, attention);
  const targets = linkedTargets(rows, attention?.threadId);
  const counts = new Map<string, number>();
  // The native resolver can replace a workflow group's own status with an
  // active member's. Associate it before sorting to agree with the total.
  const entries = rows.map((row, index) => {
    const status = shownStatus(row, overview.statuses?.[index] ?? row.status);
    counts.set(status, (counts.get(status) ?? 0) + 1);
    return { row, status, active: activeAgent(status) };
  });
  entries.sort((a, b) => Number(requests.has(b.row)) - Number(requests.has(a.row)) ||
    Number(b.active) - Number(a.active) || b.row.sortTimeMs - a.row.sortTimeMs);
  const describe = ({ row, status }: typeof entries[number]) => {
    const { subagent, childShell, workflowGroup, startedAt, completedAt, updatedAt } = row;
    // Match ownerWorkers' dispatch digest. Keep its raw IDs out of serialized rosters.
    const dispatch = attention?.threadId && activeAgent(status) && row.active && !workflowGroup &&
      subagent?.threadId === attention.threadId && subagent.origin === "app_owned" &&
      !subagent.workflow ? dispatchSource(subagent) : undefined;
    const linked = targets.get(row);
    const reported = linked && subagent && status === "completed" && row.status === status && !row.active
      ? linkedCommits(linked.parentThreadId, subagent) : [];
    return {
      title: agentTitle(row),
      ...(dispatch && { dispatch: () => dispatch }),
      // A function keeps the raw ids out of the serialized roster.
      ...(linked && { linked: () => ({ ...linked }) }),
      ...(reported.length > 0 && { reportedCommits: reported }),
      model: modelLabel(subagent?.executedModel) ?? modelLabel(subagent?.model) ?? modelLabel(childShell?.modelSelection?.model),
      source: workflowGroup ? "Workflow" : subagent?.remoteChild ? "Remote" :
        subagent?.origin === "provider_native" ? "Native" : subagent?.origin === "app_owned" ? "T3" : null,
      ...(!workflowGroup && remoteFacts(subagent, attention?.providers)),
      started: epoch(startedAt), ended: status === "unconfirmed" ? null : epoch(completedAt), updated: epoch(updatedAt),
      status, ...requests.get(row),
    };
  };
  const groups = Array.from(counts, ([status, count]) => ({ status, count }));
  const additional = entries.slice(4).filter(({ row, status }) =>
    targets.has(row) || requests.has(row) || status === "waiting" || status === "completed" || isIssue(status));
  return {
    total: overview.totalCount, active: overview.liveCount,
    // T3's own summary can count an unconfirmed worker as done. Count the groups instead.
    summary: unconfirmedAgents({ groups }) ? groups.map(g => g.count + " " + g.status).join(", ") : summary,
    groups,
    recent: entries.slice(0, 4).map(entry => describe(entry)),
    ...(additional.length > 0 && { additional: additional.map(entry => describe(entry)) }),
  };
}
export const unconfirmedAgents = (roster?: Pick<Roster, "groups">) =>
  roster?.groups.find(g => g.status === "unconfirmed")?.count ?? 0;
export const activeAgent = (status: string) => ["running", "pending", "waiting"].includes(status);

// Describe the latest native plan without treating stale steps as a promise
// of future work. This is informational. It never sends a prompt or retries.
export type PlanSignal = {
  previous: boolean; open: number; unfinished: boolean; waiting: "approval" | "input" | null;
  childRequest?: ChildRequest | null | undefined;
  background: boolean;
};
export function agentRequestLabel(signal?: PlanSignal) {
  return signal?.childRequest === "approval" ? "Agent needs approval" :
    signal?.childRequest === "user_input" ? "Agent needs input" : null;
}

export function planSignal(input: {
  current: { runId: string; status: string } | null;
  plan: { runId: string | null; status: string; steps: readonly { status: string }[] } | null;
  settled: boolean; working: boolean; background: boolean; approvals: number; inputs: number;
  childRequest?: ChildRequest | null | undefined;
}): PlanSignal {
  const { current, plan, background } = input;
  const previous = !!plan && (!plan.runId || plan.runId !== current?.runId);
  const waiting = input.approvals ? "approval" : input.inputs ? "input" : null;
  // The native Agents tab already reconciles descendants and pending waits.
  // A waiting status alone does not identify a request, and a user-only
  // request can remain even after the corresponding run has ended.
  const childRequest = input.childRequest === "approval" || input.childRequest === "user_input" ? input.childRequest : null;
  const open = plan?.steps.filter(s => s.status === "running" || s.status === "pending").length ?? 0;
  const unfinished = open > 0 && !previous && current?.status === "completed" &&
    plan?.status === "active" && input.settled && !input.working && !background && !waiting && !childRequest;
  return { previous, open, unfinished, waiting, background, ...(childRequest && { childRequest }) };
}
const kinds = new Map([
  ["compaction", "Compaction"], ["handoff", "Provider handoff"], ["subagent", "Agent"],
  ["command_execution", "Command"], ["file_change", "File change"],
  ["dynamic_tool", "Tool"], ["mcp_tool_call", "MCP"],
]);
export type Stamp = { epochMilliseconds: number } | null;
type ActivityRow = { visibility: string; sourceThreadId: string; item: {
  threadId: string; type: string; status: string; runId?: string | null; id?: string;
  driver?: string | null | undefined; providerThreadId?: string | null | undefined; providerTurnId?: string | null | undefined;
  nodeId?: string | null | undefined; parentItemId?: string | null | undefined;
  updatedAt?: Stamp; completedAt?: Stamp; startedAt?: Stamp;
  beforeTokenCount?: number | undefined; afterTokenCount?: number | undefined;
  // What names the row: a command, a file, a tool or an agent.
  description?: unknown; input?: unknown; fileName?: unknown; toolName?: unknown; title?: unknown;
} };
type ActivityTurn = Pick<ProviderTurn,
  "id" | "providerThreadId" | "nodeId" | "runAttemptId" | "nativeTurnRef" | "status" | "completedAt">;
type Work = { commands: number; edits: number; tools: number };
export type Boundary = {
  when: number | null; before: number | null; after: number | null; duration: number | null;
  work?: Work; unconfirmed?: true; conflictingTimes?: true;
};
type NativeRun = {
  runId: string; status: string; startedAt?: string | null; completedAt?: string | null; turnEnded?: boolean;
};
type Pending = { taskId: string; kind: string; awaited?: boolean | undefined; needsUserAction?: boolean | undefined };
export type RunFacts = {
  status: string; started: number | null; ended: number | null; settling: boolean;
  work: Work; compactions: number; unconfirmedCompactions?: number; issues: number;
};
export type PendingFacts = { commands: number; monitors: number; other: number; awaited: number; needsAction: number };
// what: the commands, files or tools behind the entry, newest first, put into words only when drawn.
export type ActivityEntry = { name: string; status: string; n: number; boundary?: Boundary; latestRun?: true; what?: () => string[] };
export type Activity = {
  entries: ActivityEntry[]; compactions: number; latest?: Boundary; partial: boolean; handoffs: number;
  run?: RunFacts; pending?: PendingFacts; unconfirmedCompactions?: number;
  // The same background work row by row, for the Now view alone.
  background?: BackgroundRow[];
  // The call the thread itself is on, for the Now view alone.
  step?: StepRow | undefined;
};
const count = (n?: number) => n != null && Number.isSafeInteger(n) && n >= 0 ? n : null;
export const epoch = (stamp?: Stamp) => stamp && stamp.epochMilliseconds <= 8640000000000000
  ? count(stamp.epochMilliseconds) : null;
const empty = (): Work => ({ commands: 0, edits: 0, tools: 0 });
export const workCount = (w: Work) => w.commands + w.edits + w.tools;
const iso = (value?: string | null) => value ? count(Date.parse(value)) : null;
export const isIssue = (status: string) => status === "failed" || status === "interrupted" || status === "cancelled" ||
  status === "unconfirmed";

// T3 reports agents through two sources. Keep the reconciled agent roster
// separate and never copy command lines, background descriptions or task IDs.
function pendingFacts(tasks: readonly Pending[]): PendingFacts | undefined {
  const other = new Map<string, Pending>();
  for (const task of tasks) {
    if (task.kind !== "subagent" && task.taskId) other.set(task.taskId, task);
  }
  if (!other.size) return undefined;
  const result = { commands: 0, monitors: 0, other: 0, awaited: 0, needsAction: 0 };
  for (const task of other.values()) {
    if (task.kind === "command") result.commands++;
    else if (task.kind === "monitor") result.monitors++;
    else result.other++;
    if (task.awaited) result.awaited++;
    if (task.needsUserAction) result.needsAction++;
  }
  return result;
}


// A readout of visible T3 activity cannot attest to a safe lease transfer.
// Keep even an apparently idle plan subject to review before continuing.
export type HandoffSignals = {
  activity?: Activity | undefined; signal?: PlanSignal | undefined;
  working?: boolean; compacting?: boolean; agents?: number | null;
  roster?: Roster | undefined;
};
export function handoffReading(data: HandoffSignals, active: boolean, blocking: number) {
  const { signal, activity } = data;
  const run = activity?.run;
  const pending = activity?.pending;
  const workers = count(data.roster?.active ?? data.agents ?? undefined);
  const background = pending ? pending.commands + pending.monitors + pending.other : 0;
  const parentRequest = !!(signal?.waiting || pending?.needsAction);
  const needsInput = parentRequest || !!agentRequestLabel(signal);
  const running = !!(data.working || run?.settling || data.compacting || signal?.background || active ||
    workers || background || (run && ["queued", "starting", "preparing", "running", "waiting"].includes(run.status)));
  const uncertain = workers === null || !signal || !run || run.status !== "completed";
  const reason = parentRequest ? "input" : needsInput ? "agent" : data.compacting ? "compacting" : running ? "working" :
    blocking ? "questions" : run && isIssue(run.status) ? "stopped" : uncertain ? "unknown" :
      signal?.unfinished && !signal.previous ? "unfinished" : "quiet";
  return { reason, workers, background, running, needsInput, partial: !!activity?.partial } as const;
}
export const checkpointHeading = "Earlier AskerDo thread checkpoint";
export const continuityRequests = {
  Checkpoint: "Write a short checkpoint in this thread at the next safe point. Capture my goal, recent corrections, decisions, open questions, work in flight, verification and the next action. Use askerdo_checkpoint once if available, otherwise summarize it here. Omit secrets, paths, commands, links and private identifiers. Stay in this thread and continue the authorized work.",
  Handoff: "Find a safe handoff point. Let authorized work in flight finish and verify the results. Write a self-contained handoff in this thread with my goal, recent corrections, decisions, changed files, checks, open questions, blockers and the next concrete action. Omit secrets. Leave any transfer of ownership or new thread for my approval.",
  Continue: "Check the unfinished steps of the latest plan against the actual results. Continue the remaining authorized work through verification. Respect any pause or outstanding permission request. Report a specific blocker if you need my input.",
} as const;

export const reservationCounts = [1, 2, 3] as const;
export const cutoffHours = [2, 4, 8] as const;
function reservationLead(count: number) {
  return "Reserve up to " + count + " new, empty T3 " + (count === 1 ? "thread" : "threads") + " for this request.";
}
const unused = "Leave unused threads empty and intact.";
const cutoffLead = "One shared cutoff applies to every thread.";
const successor = "Only then may you start the next reserved thread to continue this task.";
const lastOwner = "The last thread may keep working until the cutoff.";
// The composer only appends. Recognize both ends of an ordinary request and
// independent parts of a reservation, even after its count or cutoff changes.
export const continuityConflicts = [
  checkpointHeading,
  ...Object.values(continuityRequests).flatMap(text =>
    [text.slice(0, text.indexOf(". ") + 1), text.slice(text.lastIndexOf(". ") + 2)]),
  ...reservationCounts.map(reservationLead), unused, cutoffLead, successor, lastOwner,
] as const;

const minute = 60_000;
function localMinute(ms: number) {
  return new Date(ms - new Date(ms).getTimezoneOffset() * minute).toISOString().slice(0, 16);
}

// Choose one fixed instant at the click. Truncate seconds to match the
// editor and avoid extending the requested allowance by rounding up.
export function cutoffFromNow(hours: typeof cutoffHours[number], now: number) {
  if (!cutoffHours.includes(hours) || !Number.isFinite(now)) return "";
  const end = now + hours * 60 * minute;
  return Number.isFinite(new Date(end).getTime()) ? localMinute(end) : "";
}

// datetime-local carries no zone. Reject skipped and repeated wall times
// instead of letting the Date constructor silently choose a different instant.
export function handoffReservation(count: number, local: string, now: number, reviewedZone?: string) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const fail = (error: string) => ({ zone, error, deadline: null, request: null });
  if (!zone || !Number.isFinite(now)) return fail("Check the local clock and time zone before setting a cutoff.");
  if (reviewedZone && reviewedZone !== zone) return fail("The local time zone changed. Choose the cutoff again.");
  if (!reservationCounts.some(n => n === count)) return fail("Choose 1, 2 or 3 new threads.");
  if (!local) return fail("Choose a future local date and time.");
  if (typeof local !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local))
    return fail("Enter a local date and time to the minute.");
  const date = new Date(local);
  const deadline = date.getTime();
  if (!Number.isFinite(deadline) || localMinute(deadline) !== local)
    return fail("That date or time does not exist here. Choose another.");
  const day = 24 * 60 * minute;
  for (const neighbor of [deadline - day, deadline + day]) {
    const shift = new Date(neighbor).getTimezoneOffset() - date.getTimezoneOffset();
    if (shift && localMinute(deadline + shift * minute) === local)
      return fail("That time occurs twice when the clocks change. Choose a different hour.");
  }
  if (deadline <= now) return fail("That cutoff has passed. Choose a future local date and time.");
  const cutoff = local.replace("T", " ") + " " + zone + " (" + date.toISOString().replace(".000Z", "Z") + ")";
  const request = [
    reservationLead(count) + (count === 1 ? " Create it" : " Create them") +
      " only at the outset in this project, checkout and environment. " +
      "Use one create_threads call without prompts. Inherit the current provider, model and modes. " +
      "Keep the returned order. Use at most " + (count + 1) +
      " threads in all including this one. Never add replacements. " + unused,
    cutoffLead + " Stop by " + cutoff + ". Check before reserving and before each start. Wind down early. " +
      "At cutoff, start nothing new and let work in flight settle safely.",
    "If setup is interrupted, recover the original reservations. Never repeat the batch. " +
      "Continue the authorized work unattended. Only one thread may own the track at a time. " +
      "Before each handoff, let work settle and verify the correct track, " +
      "owner and results. Save and verify a clean checkpoint with my goal, corrections, pending decisions, " +
      "remaining limits and next action. Omit secrets. " +
      successor + " Check for an unsent draft. Use a start operation that rejects a used thread or changed checkout. " +
      "If these checks are unavailable or fail, leave the handoff waiting. Never substitute a normal message. " +
      "Resume the saved AskerDo handoff on the same board. Never guess the board from a track label. " +
      "Confirm the new owner is that thread on the same track before resuming.",
    "Compaction uses no handoffs. " + lastOwner + " If another handoff is needed with no reservation left, " +
      "save the checkpoint and stop. Report a failed transfer without starting a replacement.",
    "Keep working on anything independent of a pending decision. Stop when done, paused, blocked on all remaining work " +
      "or at the shared cutoff. All other approvals still apply.",
  ].join("\n\n");
  return { zone, error: null, deadline, request };
}

// In T3 v0.1.16 CodexAdapterV2 copies the exact turn end onto unfinished
// items. The provider's own item/completed uses milliseconds, while a
// provider turn normally ends on a whole-second boundary. A distinct
// timestamp later in that same second cannot be an automatic closure.
// Keep exact matches and events outside that precision window uncertain.
function matchingTurnEnd(item: ActivityRow["item"], turns: Map<string, ActivityTurn | null>) {
  if (item.driver !== "codex" || !item.runId || item.parentItemId !== null || !item.providerTurnId ||
      !item.providerThreadId || !item.nodeId) return null;
  const turn = turns.get(item.providerTurnId);
  return turn?.status === "completed" && !!turn.runAttemptId && turn.nativeTurnRef?.driver === "codex" &&
    turn.providerThreadId === item.providerThreadId && turn.nodeId === item.nodeId ? epoch(turn.completedAt) : null;
}

// Traverse the host's ordered visible entries once. Count only completed local
// work up to the next completed compaction in the same run. A missing run ID
// cannot be matched. Never copy summaries, titles, prompts, outputs or IDs.
// A tool is named without its input, which can be long and hold anything.
function subjectOf({ type, description, input, fileName, toolName, title }: ActivityRow["item"]) {
  const names = type === "command_execution" ? [description, input] : type === "file_change" ? [fileName] :
    type === "dynamic_tool" ? [toolName, title] : type === "mcp_tool_call" || type === "subagent" ? [title, toolName] : [];
  return names.find((text): text is string => typeof text === "string" && !!text.trim());
}
const subjectLine = (text: string) => {
  const line = maskSecrets(text.slice(0, 2000)).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069\s]+/g, " ").trim();
  return line.length > 160 ? line.slice(0, 159).trimEnd() + "\u2026" : line;
};

export function activityHistory(rows: readonly ActivityRow[], thread: string,
  runs: readonly { id: string; status: string }[] = [], partial = false,
  latest?: NativeRun | null, tasks: readonly Pending[] = [], providerTurns: readonly ActivityTurn[] = []): Activity {
  const hidden = new Set(runs.filter(r => r.status === "rolled_back").map(r => r.id));
  const turns = new Map<string, ActivityTurn | null>();
  for (const turn of providerTurns) turns.set(turn.id, turns.has(turn.id) ? null : turn);
  const work = new Map<string, Work>();
  const seen = new Set<string>();
  const subjects = new Map<ActivityEntry, Set<string>>();
  const result: Activity = { entries: [], compactions: 0, partial, handoffs: 0 };
  const pending = pendingFacts(tasks);
  if (pending) result.pending = pending;
  if (latest?.runId && !hidden.has(latest.runId) && latest.status !== "rolled_back") {
    const started = iso(latest.startedAt);
    const ended = iso(latest.completedAt);
    result.run = {
      status: latest.status, started, ended: ended != null && started != null && ended < started ? null : ended,
      settling: latest.turnEnded === true && latest.status === "running",
      work: empty(), compactions: 0, issues: 0,
    };
  }
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    const item = row.item;
    if (row.visibility !== "local" || row.sourceThreadId !== thread || item.threadId !== thread ||
        (item.runId && hidden.has(item.runId)) || (item.id && seen.has(item.id))) continue;
    if (item.id) seen.add(item.id);
    const name = kinds.get(item.type);
    if (!name) continue;
    const { status, runId } = item;
    const entry: ActivityEntry = { name, status, n: 1 };
    const current = runId === latest?.runId ? result.run : undefined;
    if (current) {
      entry.latestRun = true;
      if (isIssue(status)) current.issues++;
    }
    if (item.type === "compaction" && status === "completed") {
      const started = epoch(item.startedAt);
      const ended = epoch(item.completedAt);
      const turnEnd = matchingTurnEnd(item, turns);
      const lastSecond = ended != null && turnEnd != null && turnEnd % 1000 === 0 &&
        ended > turnEnd && ended - turnEnd < 1000;
      if (ended != null && turnEnd != null && ended >= turnEnd && !lastSecond) {
        // Keep the report in the timeline without claiming a reset or
        // cutting the preceding compaction's visible follow-up work short.
        entry.status = "unconfirmed";
        entry.boundary = { when: ended, unconfirmed: true, duration: null, before: null, after: null };
        if (ended > turnEnd) entry.boundary.conflictingTimes = true;
        result.latest ??= entry.boundary;
        result.unconfirmedCompactions = (result.unconfirmedCompactions ?? 0) + 1;
        if (current) current.unconfirmedCompactions = (current.unconfirmedCompactions ?? 0) + 1;
        result.entries.push(entry);
        continue;
      }
      const boundary: Boundary = { when: ended ?? epoch(item.updatedAt),
        duration: started != null && ended != null && ended >= started ? ended - started : null,
        before: count(item.beforeTokenCount), after: count(item.afterTokenCount) };
      if (runId) {
        boundary.work = work.get(runId) ?? empty();
        work.delete(runId);
      }
      entry.boundary = boundary;
      if (current) current.compactions++;
      result.compactions++;
      result.latest ??= boundary;
    } else if (item.type === "handoff" && status === "completed") {
      result.handoffs++;
    } else if (status === "completed" && runId &&
        ["command_execution", "file_change", "dynamic_tool", "mcp_tool_call"].includes(item.type)) {
      const segment = work.get(runId) ?? empty();
      const kind = item.type === "command_execution" ? "commands" : item.type === "file_change" ? "edits" : "tools";
      segment[kind]++;
      if (current) current.work[kind]++;
      work.set(runId, segment);
    }
    const last = result.entries.at(-1), subject = subjectOf(item), names = last && subjects.get(last);
    // A problem keeps its own line, so each failed command can be told apart.
    if (last && last.name === name && last.status === status && last.latestRun === entry.latestRun &&
        item.type !== "compaction" && item.type !== "handoff" && (!isIssue(status) || !subject || names?.has(subject))) {
      last.n++;
      if (subject && names && names.size < 6) names.add(subject);
      continue;
    }
    if (subject) {
      const own = new Set([subject]);
      subjects.set(entry, own);
      entry.what = () => [...new Set([...own].map(subjectLine))];
    }
    result.entries.push(entry);
  }
  return result;
}
