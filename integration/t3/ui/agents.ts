import type { T3Shell } from "./t3Data";
import type { AwayRun } from "./desktop.ts";
import { maskSecrets } from "./format.ts";
import type { LinkedCommit } from "./linkedCommits.ts";
import { linkedCommits, nativeOf } from "./linkedCommits.ts";
import { activeAgent, agentRequests, agentTitle, dispatchSource, epoch, linkedTargets, modelLabel, isPrivate, providers,
  shownStatus, type AgentRow, type AgentShell, type Attention, type ChildRequest, type LinkedTarget, type Roster } from "./session.ts";
import type { WorkState } from "./stateColors";

// What a press can do, through T3's own commands. Each answers in plain words when it fails.
export type AgentActions = {
  stop?: ((agent: Agent) => Promise<string | undefined>) | undefined;
  open?: ((agent: Agent) => void) | undefined;
  message?: ((agent: Agent, text: string) => Promise<string | undefined>) | undefined;
};
// Every fact one agent row shows, from T3's own records. A fact T3 does not
// report stays undefined. Raw ids sit behind functions, as in the roster.
export type Agent = {
  id: () => string;
  name: string; depth: number;
  // builtin: started inside the provider. chat: its own T3 chat. member: one step of a workflow.
  kind: "builtin" | "chat" | "workflow" | "member";
  status: string; state: WorkState; active: boolean;
  machine: string; remote: boolean;
  // This app has lost the machine it runs on.
  offline?: boolean | undefined;
  logo?: { driver: string; name: string } | undefined;
  model?: string | undefined; effort?: string | undefined;
  started?: number | undefined; ended?: number | undefined; updated?: number | undefined;
  doing: string;
  // Its last words, for the details card.
  said?: string | undefined; error?: string | undefined;
  request?: ChildRequest | undefined; requestedAt?: number | undefined; nonblocking?: boolean | undefined;
  limited?: boolean | undefined; resumes?: number | undefined;
  pr?: { number: number; url: string } | undefined;
  branch?: string | undefined; checkout?: "own" | "shared" | undefined; mode?: string | undefined;
  background?: number | undefined; phase?: string | undefined; calls?: number | undefined;
  commits?: LinkedCommit[] | undefined;
  dispatch?: (() => string) | undefined;
  // The task a run T3 does not follow was sent on.
  on?: string | undefined;
  // A built-in agent's own id as the provider knows it, which AskerDo's ledger also keeps.
  ledger?: (() => string) | undefined;
  // Where its own chat is. Absent when T3 has none to open or read.
  chat?: (() => { environmentId: string; threadId: string; linked?: LinkedTarget }) | undefined;
  stop?: (() => unknown) | undefined;
  // T3's chat for it takes messages.
  writable?: boolean | undefined;
};

type Shell = AgentShell & Partial<Pick<T3Shell, "branch" | "worktreePath" | "linkedPullRequest" | "branchPullRequest" |
  "usageLimitResetAt" | "lastError" | "lastErrorClass" | "runtimeMode" | "pendingBackgroundTasks" | "latestVisibleMessage" | "createdAt">>;
type Member = { id: string; title: string; model: string | null; effort: string | null; status: string; phaseTitle?: string | null;
  usage?: { toolUses?: number | undefined } | null; lastToolName?: string | null; childThreadId?: string | null;
  startedAt?: string | null; completedAt?: string | null; error?: string | null };
type Row = AgentRow & { key: string; depth: number; stopTarget?: unknown;
  workflowGroup?: { phases: readonly { members: readonly Member[] }[]; unphasedMembers: readonly Member[] } | null };
// The same facts for an agent on another connected machine, read from its own chat there.
export type RemoteShell = { branch?: string | null; worktreePath?: string | null; source?: AgentShell;
  pendingSubagentRequest?: "approval" | "user_input" | null;
  linkedPullRequest?: { number: number; url: string } | null; branchPullRequest?: { number: number; url: string } | null;
  runtimeMode?: string; pendingBackgroundTasks?: readonly { kind: string }[]; latestRun?: { runId: string } | null; archivedAt?: unknown };
type Provider = { instanceId: string; driver?: string | undefined; displayName?: string | undefined };
export type AgentSource = {
  // root: this chat, when it is the one that started the agents. Only then can
  // a row be tied to a request, a task or another machine.
  environmentId: string; here: string; root: string | null;
  shells: readonly Shell[]; requestOf: Attention<AgentShell>["requestOf"];
  providers: ReadonlyMap<string, readonly Provider[]>;
  describe?: ((row: AgentRow) => { model?: string | null | undefined; effort?: string | null | undefined }) | undefined;
  remote?: ((target: LinkedTarget) => RemoteShell | null | undefined) | undefined;
  offline?: ((environmentId: string) => boolean) | undefined;
};

// One plain line from an agent's own words.
export function plainLine(text?: string | null, limit = 180): string | undefined {
  if (typeof text !== "string") return undefined;
  const line = maskSecrets(text.slice(0, 2000).replace(/```[^\n]*\n?/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`#>|]+/g, "").replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069\s]+/g, " ")).trim();
  return !line ? undefined : line.length > limit ? line.slice(0, limit - 1).trimEnd() + "\u2026" : line;
}
const at = (value?: string | null) => { const ms = value ? Date.parse(value) : NaN; return Number.isFinite(ms) ? ms : undefined; };
const web = (pr?: { number: number; url: string } | null) =>
  pr && /^https:\/\//.test(pr.url) ? { number: pr.number, url: pr.url } : undefined;
const modes = new Map([["approval-required", "Asks before commands and edits"], ["auto-accept-edits", "Edits freely, asks before commands"],
  ["auto", "Decides on its own when to ask"], ["full-access", "Full access"]]);
const hour = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

const states: Record<string, WorkState> = { running: "running", pending: "waiting", waiting: "waiting", idle: "waiting", completed: "done", failed: "failed" };
const words: Record<string, string> = { pending: "Starting", waiting: "Waiting", idle: "Idle", completed: "Finished", failed: "Failed",
  cancelled: "Stopped", interrupted: "Stopped before it finished", running: "Working" };
export const statusWord = (status: string) => status === "unconfirmed" ? "Not confirmed" : status === "interrupted" ? "Stopped" : words[status] ?? status;

function doingOf(agent: Omit<Agent, "doing">, progress?: string | null): string {
  if (agent.request && !agent.nonblocking) return agent.request === "approval" ? "Waits for your approval" : "Waits for your answer";
  if (agent.limited) return agent.resumes ? "Limit reached, resumes " + hour(agent.resumes) : "Limit reached";
  if (agent.status === "unconfirmed") return "Lost contact, may still run on " + agent.machine;
  if (agent.status === "failed") return agent.error ?? "Failed";
  if (agent.active && agent.status !== "pending") return plainLine(progress) ?? agent.said ?? (agent.status === "waiting" ? "Waiting" : "Working");
  return (agent.status === "completed" ? plainLine(progress) : undefined) ?? words[agent.status] ?? agent.status;
}

// T3 lists the busiest agent first and moves rows as they work. Keep each
// crew in starting order instead, so a watched row stays where it is.
function ordered(rows: readonly Row[]): Row[] {
  type Node = { row: Row; children: Node[] };
  const roots: Node[] = [], path: Node[] = [];
  for (const row of rows) {
    const node = { row, children: [] };
    path.length = Math.min(path.length, row.depth);
    (path.at(-1)?.children ?? roots).push(node);
    path.push(node);
  }
  const born = ({ childShell, startedAt }: Row) => epoch((childShell as Shell | null)?.createdAt) ?? epoch(startedAt) ?? Infinity;
  const walk = (nodes: Node[]): Row[] => nodes.sort((a, b) => born(a.row) - born(b.row) || (a.row.key < b.row.key ? -1 : 1))
    .flatMap(({ row, children }) => [row, ...walk(children)]);
  return walk(roots);
}

// What T3's own window waits on for an agent elsewhere: its thread, or an agent under it, in whichever run asks now.
function remoteRequest(there: RemoteShell | null | undefined, requestOf: AgentSource["requestOf"]) {
  const own = there && !there.archivedAt && there.source ? requestOf(there.source) : null;
  const request = own ?? (there?.archivedAt ? null : there?.pendingSubagentRequest);
  if (!request) return undefined;
  const card = there!.source?.pendingRuntimeRequest;
  const asked = own && card && card.kind !== "auth_refresh" && (card.kind === "user_input") === (own === "user_input");
  return { request, requestedAt: asked ? epoch(card.createdAt) ?? undefined : undefined,
    nonblocking: asked && card.blocking === false ? true as const : undefined };
}

export function agentList(overview: { rows: readonly Row[]; workflowMemberDescendants?: ReadonlyMap<string, readonly Row[]> },
  source: AgentSource): Agent[] {
  const extra = [...(overview.workflowMemberDescendants?.values() ?? [])].flat();
  const all = [...overview.rows, ...extra];
  const requests = new Map((["user_input", "approval"] as const).flatMap(kind =>
    [...agentRequests(all, { threadId: source.root ?? "", shells: source.shells, requestOf: source.requestOf, kind })]));
  const targets = linkedTargets(all, source.root ?? undefined);
  const local = source.providers.get(source.environmentId) ?? [];
  const result: Agent[] = [];
  const add = (row: Row, base: number) => {
    const { subagent, workflowGroup } = row;
    const shell = row.childShell as Shell | null;
    const status = shownStatus(row, row.status);
    const linked = targets.get(row), remote = subagent?.remoteChild;
    const there = linked && source.remote?.(linked);
    // Another run in the same chat says nothing about this one.
    const theirs = there && !there.archivedAt && there.latestRun?.runId === linked?.runId ? there : undefined;
    const pool = remote ? source.providers.get(String(remote.environmentId)) ?? [] : local;
    const instance = pool.find(p => p.instanceId === (subagent?.providerInstanceId ?? shell?.providerInstanceId));
    const driver = instance?.driver ?? (subagent?.driver === "remote" ? undefined : subagent?.driver);
    const label = typeof remote?.label === "string" && !isPrivate(remote.label) ? remote.label.trim().slice(0, 40) : "";
    const facts = source.describe?.(row);
    const active = activeAgent(status);
    const facing = active || status === "unconfirmed";
    const request = requests.get(row) ?? remoteRequest(there, source.requestOf);
    const own = theirs ?? (shell?.creationSource === "provider" ? null : shell);
    const reset = at(shell?.usageLimitResetAt);
    const limited = status !== "running" && status !== "completed" &&
      (shell?.lastErrorClass === "usage_limit" || (reset !== undefined && reset > Date.now()));
    const checkout = own?.worktreePath ? "own" as const : own ? "shared" as const : undefined;
    const said = shell?.latestVisibleMessage?.role === "assistant" ? plainLine(shell.latestVisibleMessage.text, 400) : undefined;
    const result_ = typeof subagent?.result === "string" ? plainLine(subagent.result, 400) : undefined;
    const waiting = own?.pendingBackgroundTasks?.filter(t => t.kind !== "subagent").length;
    const dispatch = source.root && subagent?.threadId === source.root && subagent.origin === "app_owned" && !workflowGroup &&
      !subagent.workflow ? dispatchSource(subagent) : undefined;
    const native = subagent?.origin === "provider_native" && !workflowGroup ? nativeOf(subagent) : undefined;
    const ledger = typeof native === "string" && native ? JSON.stringify(["native", native]) : undefined;
    const commits = linked && subagent && status === "completed" ? linkedCommits(linked.parentThreadId, subagent) : [];
    const child = !linked && row.childThreadId ? row.childThreadId : undefined;
    const agent: Omit<Agent, "doing"> = {
      id: () => row.key, name: agentTitle(row).replace(/^Subagent:\s*/i, ""), depth: base + row.depth,
      kind: workflowGroup ? "workflow" : subagent?.origin === "provider_native" || shell?.creationSource === "provider" ? "builtin" : "chat",
      status, active, state: request && !request.nonblocking ? "needsYou" : limited ? "failed" : status === "unconfirmed" ? "needsYou" :
        states[status] ?? "waiting",
      machine: remote ? label || "Another machine" : source.here, remote: !!remote,
      offline: (facing && remote && source.offline?.(String(remote.environmentId))) || undefined,
      logo: driver ? { driver, name: instance?.displayName ?? providers.get(driver) ?? driver } : undefined,
      model: facts?.model ?? modelLabel(subagent?.executedModel) ?? modelLabel(subagent?.model) ?? modelLabel(shell?.modelSelection?.model) ?? undefined,
      effort: facts?.effort ?? undefined,
      started: epoch(row.startedAt) ?? undefined, updated: epoch(row.updatedAt) ?? undefined,
      ended: active || status === "unconfirmed" ? undefined : epoch(row.completedAt) ?? undefined,
      said: active ? said : result_ ?? said, error: status === "failed" ? plainLine(shell?.lastError) ?? result_ : undefined,
      request: request?.request, requestedAt: request?.requestedAt, nonblocking: request?.nonblocking,
      limited: limited || undefined, resumes: limited ? reset : undefined,
      pr: web(own?.linkedPullRequest) ?? web(own?.branchPullRequest), branch: own?.branch ?? undefined, checkout,
      mode: modes.get(own?.runtimeMode ?? ""), background: active && waiting ? waiting : undefined,
      commits: commits.length ? commits : undefined, dispatch: dispatch ? () => dispatch : undefined,
      ledger: ledger ? () => ledger : undefined,
      chat: linked ? () => ({ environmentId: linked.environmentId, threadId: linked.threadId, linked: { ...linked } }) :
        child ? () => ({ environmentId: source.environmentId, threadId: child }) : undefined,
      stop: active && row.stopTarget ? () => row.stopTarget :
        active && theirs ? () => ({ kind: "thread", input: { threadId: linked!.threadId } }) : undefined,
      writable: !!theirs || (!!child && !!shell && shell.creationSource !== "provider" && !shell.lineage?.workflowStep),
    };
    const progress = (subagent as { progress?: string } | null)?.progress;
    result.push({ ...agent, doing: doingOf(agent, active ? progress : result_) });
    if (!workflowGroup) return;
    for (const member of [...workflowGroup.phases.flatMap(p => p.members), ...workflowGroup.unphasedMembers]) {
      const live = activeAgent(member.status);
      const line: Omit<Agent, "doing"> = {
        id: () => member.id, name: isPrivate(member.title) ? "Step" : member.title.slice(0, 160), depth: agent.depth + 1, kind: "member",
        status: member.status, active: live, state: states[member.status] ?? "waiting", machine: source.here, remote: false,
        logo: agent.logo, model: modelLabel(member.model) ?? undefined, effort: member.effort ?? undefined,
        started: at(member.startedAt), ended: live ? undefined : at(member.completedAt), phase: member.phaseTitle ?? undefined,
        calls: member.usage?.toolUses, error: member.status === "failed" ? plainLine(member.error) : undefined,
        chat: member.childThreadId ? () => ({ environmentId: source.environmentId, threadId: member.childThreadId! }) : undefined,
      };
      result.push({ ...line, doing: doingOf(line, live && member.lastToolName ? "Using " + member.lastToolName : undefined) });
      const nested = member.childThreadId && overview.workflowMemberDescendants?.get(member.childThreadId);
      if (nested) for (const r of ordered(nested)) add(r, line.depth + 1);
    }
  };
  for (const row of ordered(overview.rows)) add(row, 0);
  return result;
}

// T3's agents with the runs on other PCs it does not follow. One of an agent T3 shows at work is that row already.
export function withAway(roster: Roster | undefined, away: readonly AwayRun[] = []): Roster | undefined {
  if (roster && !roster.list) return roster;
  const listed = roster?.list ?? [], busy = new Set(listed.flatMap(agent => agent.active && agent.chat ? [agent.chat().threadId] : []));
  const rows = away.filter(run => run.status !== "running" || !busy.has(run.thread)).map(({ id, title, driver, at, ended, status, waits, tasks }): Agent => {
    const active = status === "running", request = !active || !waits ? undefined : waits === "approval" ? "approval" as const : "user_input" as const;
    const agent: Omit<Agent, "doing"> = { id: () => id, name: plainLine(title) ?? "An agent", depth: 0, kind: "chat", status, active, state: request || status === "unconfirmed" ? "needsYou" : states[status] ?? "waiting",
      machine: "Another machine", remote: true, logo: driver ? { driver, name: providers.get(driver) ?? driver } : undefined, started: at, ended, request, on: tasks[0] };
    return { ...agent, doing: doingOf(agent) };
  });
  if (!rows.length) return roster;
  return { summary: "", groups: [], recent: [], ...roster, list: [...listed, ...rows],
    total: (roster?.total ?? 0) + rows.length, active: (roster?.active ?? 0) + rows.filter(agent => agent.active).length };
}

export const needsUser = (agent: Agent) => !!agent.request && !agent.nonblocking;
// Trouble stays among the running agents for a while, then joins the finished ones.
const lingering = 10 * 60_000;
export const current = (agent: Agent, now: number) => agent.active || !!agent.request || agent.status === "unconfirmed" ||
  (agent.resumes !== undefined && agent.resumes > now) || (agent.status === "failed" && agent.ended !== undefined && now - agent.ended < lingering);

// A parent stays above any child that is still listed.
export function splitAgents(agents: readonly Agent[], now: number): { live: Agent[]; finished: Agent[] } {
  const keep = new Set<Agent>(), path: Agent[] = [];
  for (const agent of agents) {
    path.length = Math.min(path.length, agent.depth);
    path.push(agent);
    if (current(agent, now)) for (const a of path) keep.add(a);
  }
  // A running workflow keeps its finished steps under it.
  const live: Agent[] = [], finished: Agent[] = [];
  for (const agent of agents) (keep.has(agent) ? live : finished).push(agent);
  return { live, finished: finished.sort((a, b) => (b.ended ?? b.updated ?? 0) - (a.ended ?? a.updated ?? 0)) };
}

export type Grouping = "task" | "machine" | "flat";
export type AgentGroup = { key: string; title?: string | undefined; agents: Agent[] };
// A helper belongs with the agent that started it, whatever its own record says.
export function groupAgents(agents: readonly Agent[], by: Grouping, taskOf: (agent: Agent) => { id: string; name: string } | undefined,
  tasks: readonly string[] = []): AgentGroup[] {
  if (by === "flat") return agents.length ? [{ key: "all", agents: [...agents] }] : [];
  const groups = new Map<string, AgentGroup>();
  const path: { key: string; title: string }[] = [];
  for (const agent of agents) {
    path.length = Math.min(path.length, agent.depth);
    const task = by === "task" ? taskOf(agent) : undefined;
    const place = by === "machine" ? { key: agent.machine, title: agent.machine } :
      task ? { key: task.id, title: task.name } : path.at(-1) ?? { key: "", title: "No task" };
    path.push(place);
    const group = groups.get(place.key) ?? { key: place.key, title: place.title, agents: [] };
    group.agents.push(agent);
    groups.set(place.key, group);
  }
  const rank = (key: string) => key === "" ? Infinity : by === "task" && tasks.includes(key) ? tasks.indexOf(key) : tasks.length;
  return [...groups.values()].sort((a, b) => rank(a.key) - rank(b.key));
}

// Past the limit a crew shows whoever needs the user, then its first agents,
// and one line stands for the rest.
export type Crew = { agent: Agent; rest?: undefined } | { agent?: undefined; rest: Agent[]; key: string; depth: number };
export function foldCrews(agents: readonly Agent[], open: ReadonlySet<string>, limits = { top: 8, crew: 3 }): Crew[] {
  type Node = { agent: Agent; children: Node[]; all: Agent[] };
  const roots: Node[] = [], path: Node[] = [];
  for (const agent of agents) {
    const node: Node = { agent, children: [], all: [agent] };
    while (path.length && path.at(-1)!.agent.depth >= agent.depth) path.pop();
    for (const parent of path) parent.all.push(agent);
    (path.at(-1)?.children ?? roots).push(node);
    path.push(node);
  }
  const walk = (nodes: Node[], limit: number, key: string): Crew[] => {
    const wanted = (node: Node) => node.all.some(needsUser);
    let room = nodes.length > limit + 1 ? Math.max(0, limit - nodes.filter(wanted).length) : Infinity;
    const shown = new Set(nodes.filter(node => wanted(node) || room-- > 0));
    const rest = nodes.filter(node => !shown.has(node));
    const lines = (list: Node[]) => list.flatMap(({ agent, children }): Crew[] => [{ agent }, ...walk(children, limits.crew, agent.id())]);
    return !rest.length ? lines(nodes) : [...lines(nodes.filter(n => shown.has(n) || open.has(key))),
      { rest: rest.flatMap(n => n.all), key, depth: rest[0]!.agent.depth }];
  };
  return walk(roots, limits.top, "");
}

export const countWords = (agents: readonly Agent[]) => {
  const n = (test: (a: Agent) => boolean) => agents.filter(test).length;
  const failed = n(a => a.status === "failed"), done = n(a => !a.active && a.status !== "failed" && a.status !== "unconfirmed");
  return [[n(a => a.active), "running"], [done, "finished"], [failed, "failed"], [n(a => a.status === "unconfirmed"), "not confirmed"]]
    .filter(([count]) => count).map(([count, word]) => count + " " + word).join(", ");
};

// Commands this chat left running, with what T3 says about each.
export type BackgroundRow = {
  id: () => string; kind: "command" | "monitor" | "other"; name: string; command?: string | undefined;
  started?: number | undefined; awaited?: boolean | undefined; needsUser?: boolean | undefined;
};
// What the thread itself is running, and how many calls wait behind it.
export type StepRow = Omit<BackgroundRow, "kind"> & { kind: "command" | "edit" | "tool"; more: number };
type Item = { id?: string; threadId: string; runId?: string | null; type: string; status: string; startedAt?: { epochMilliseconds: number } | null;
  description?: unknown; input?: unknown; fileName?: unknown; toolName?: unknown; title?: unknown };
const stepKinds: Record<string, StepRow["kind"]> = { command_execution: "command", file_change: "edit", dynamic_tool: "tool", mcp_tool_call: "tool" };
const said = (text: unknown) => typeof text === "string" ? plainLine(maskSecrets(text.slice(0, 4000))) : undefined;
export function activeStep(rows: readonly { item: Item }[], thread: string, run?: { runId: string; status: string } | null): StepRow | undefined {
  if (!run || run.status !== "running") return undefined;
  const live = rows.map(row => row.item).filter(item => item.threadId === thread && item.runId === run.runId && item.status === "running" && Object.hasOwn(stepKinds, item.type))
    .map(item => ({ item, at: epoch(item.startedAt ?? null) ?? Infinity })).sort((a, b) => a.at - b.at);
  // Calls made together start in order, so the first is the one the others wait for.
  const first = live[0];
  if (!first) return undefined;
  const { item, at } = first, kind = stepKinds[item.type]!;
  const command = kind === "command" && typeof item.input === "string" ? maskSecrets(item.input.slice(0, 4000)).trim() || undefined : undefined;
  const name = kind === "command" ? said(item.description) ?? said(command) ?? "Command" : kind === "edit" ? said(item.fileName) ?? "File change" :
    said(item.title) ?? said(item.toolName) ?? "Tool";
  return { id: () => item.id ?? name, kind, name, command, started: Number.isFinite(at) ? at : undefined, more: live.length - 1 };
}
type Task = { taskId: string; kind: string; command?: string | undefined; description?: string | undefined; awaited?: boolean | undefined;
  needsUserAction?: boolean | undefined; itemId?: string | undefined };
export function backgroundRows(tasks: readonly Task[], startOf: (itemId: string) => { epochMilliseconds: number } | null | undefined): BackgroundRow[] {
  const rows = new Map<string, BackgroundRow>();
  for (const task of tasks) {
    if (task.kind === "subagent" || !task.taskId) continue;
    const command = task.command ? maskSecrets(task.command.slice(0, 4000)).trim() : undefined;
    const kind = task.kind === "command" || task.kind === "monitor" ? task.kind : "other";
    rows.set(task.taskId, { id: () => task.taskId, kind, name: plainLine(task.description) ?? command?.replace(/\s+/g, " ").slice(0, 180) ??
      (kind === "command" ? "Command" : kind === "monitor" ? "Watcher" : "Background work"), command,
      started: (task.itemId && epoch(startOf(task.itemId) ?? null)) || undefined, awaited: task.awaited, needsUser: task.needsUserAction });
  }
  return [...rows.values()];
}
