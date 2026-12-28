import { useEffect, useState } from "react";
import type { Agent } from "./agents";
import { claudeContext, unmeasured, type Measured } from "./agentContexts";
import type { Panel } from "./desktop";
import type { AgentContexts } from "./project";
import type { Context } from "./session";
import { builtinTask } from "./threadPanel";

const digests = new Map<string, string>();
async function digest(source: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  digests.set(source, Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join(""));
}
const once = <T,>(rows: readonly T[], nameOf: (row: T) => string) => {
  const seen = new Map<string, T | null>();
  for (const row of rows) seen.set(nameOf(row), seen.has(nameOf(row)) ? null : row);
  return seen;
};

export type AgentLinks = {
  task: (agent: Agent) => { id: string; name: string } | undefined;
  // For an agent T3 has no context figure for.
  measured: (agent: Agent) => Measured | undefined;
  // Agents AskerDo knows of and T3 does not list, and the task each is on.
  taskOf: (worker: AgentLinks["unlisted"][number]) => string | undefined;
  unlisted: NonNullable<Panel["workers"]>;
};
// Which task each agent works on. A T3 chat is matched by its dispatch, and keeps
// the task it was sent on after its run ends. A
// built-in agent has none, so its name tells (builtinTask).
// Its reading is matched by its own id first, so two with one name stay apart.
export function useAgentLinks(agents: readonly Agent[], panel: Panel | undefined, contexts?: AgentContexts, chat?: Context | null): AgentLinks {
  const [, redraw] = useState(0);
  const known = panel?.workers?.some(w => w.dispatch);
  const missing = agents.flatMap(a => [panel ? a.dispatch?.() : undefined, known || contexts?.rows.length ? a.ledger?.() : undefined])
    .flatMap(source => source && !digests.has(source) ? [source] : []);
  const key = JSON.stringify(missing);
  useEffect(() => {
    const sources = JSON.parse(key) as string[];
    if (!sources.length) return;
    let current = true;
    void Promise.all(sources.map(digest)).then(() => { if (current) redraw(n => n + 1); }, () => {}); // Without Web Crypto the agents still show.
    return () => { current = false; };
  }, [key]);
  const { track, workers, agentTasks = [], agentRuns = [] } = panel ?? {};
  const sent = agentTasks.flatMap(({ task, name }) => name ? [{ id: task, name }] : []);
  const names = new Map([...sent, ...agentRuns, ...track?.finished ?? [], ...track?.inHand ?? [], ...track?.map?.rows ?? []].map(task => [task.id, task.name]));
  const runs = (track?.work ?? []).flatMap(work => work.workers.filter(w => w.kind === "agent").map(w => ({ ...w, task: work.id })));
  const byDispatch = new Map([...runs.flatMap(run => run.dispatch ? [[run.dispatch, run.task] as const] : []),
    ...agentTasks.map(row => [row.dispatch, row.task] as const)]);
  const live = agents.filter(a => a.active);
  const named = once(live, a => a.name), run = once(runs.filter(r => !r.dispatch), r => r.name), byName = once(workers ?? [], w => w.name);
  const readings = new Map((workers ?? []).flatMap(w => w.dispatch ? [[w.dispatch, w]] : []));
  const exact = (agent: Agent) => agent.ledger ? readings.get(digests.get(agent.ledger()) ?? "") : undefined;
  const own = new Map(contexts?.rows.map(row => [row.agent, row]));
  const listed = new Set(agents.map(exact));
  return {
    task(agent) {
      const id = agent.on ?? (agent.dispatch ? byDispatch.get(digests.get(agent.dispatch()) ?? "") :
        agent.kind === "builtin" ? builtinTask(agent.name, agentRuns) : undefined);
      return id ? { id, name: names.get(id) ?? id } : undefined;
    },
    measured(agent) {
      const guess = named.get(agent.name) === agent ? byName.get(agent.name) : undefined;
      const worker = exact(agent) ?? (agent.ledger && guess?.dispatch ? undefined : guess);
      const row = agent.ledger && own.get(digests.get(agent.ledger()) ?? "");
      if (row) return claudeContext(row, contexts?.chat, chat);
      if (worker?.status !== "running" || worker.tokens == null) return unmeasured(agent, contexts);
      const compacts = worker.protection === "compact" && !!worker.compactAt;
      return { used: worker.tokens, limit: compacts ? worker.compactAt : worker.depth?.hard, compacts };
    },
    taskOf: worker => worker.dispatch ? byDispatch.get(worker.dispatch) : run.get(worker.name)?.task,
    unlisted: (workers ?? []).filter(w => w.status === "running" && !listed.has(w) && !agents.some(a => a.name === w.name)),
  };
}
