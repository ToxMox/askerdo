import { useEffect, useState } from "react";
import { agentList, type Agent, type AgentActions, type AgentSource } from "./agents";
import { agentReadings } from "./agentReadings";
import type { LinkedTarget, Roster } from "./session";
import { sys } from "./system";
import { connected, effortWords, environmentOf, requestOf, shellOf, threadRef, useMachines, useMay, useOpenThread, useReadThread, useSend, useShells, useStopAgent,
  type SubagentOverview, type T3Shell } from "./t3Data";

const moved = "This thread changed. Nothing was sent.";

// The agents behind the Now view and the band: who they are, what T3 reports
// about each, and T3's own commands to stop, open and write to one.
export function useAgents(roster: Roster | undefined, overview: SubagentOverview | undefined, chat: {
  environmentId: string; threadId: string | null; shells: readonly T3Shell[];
  // Only the chat that started the agents, settled on one conversation.
  root: boolean; primary: boolean; current: () => boolean;
}): Roster | undefined {
  const { environmentId } = chat;
  const { providers, label, offline } = useMachines(environmentId);
  const [readings] = useState(() => agentReadings());
  const read = useReadThread(), start = useSend(), stops = useStopAgent(environmentId), threads = useOpenThread();
  const canOperate = useMay(environmentId, "operate"), canRead = useMay(environmentId, "read");
  const root = chat.root ? chat.threadId : null;
  const places = root && overview ? overview.rows.flatMap(({ subagent }) => subagent?.remoteChild ?
    [[subagent.remoteChild.environmentId, subagent.remoteChild.threadId] as const] : []) : [];
  const elsewhere = useShells(places);
  // A shell counts only when that chat itself says this one started it.
  const theirs = (target: LinkedTarget) => {
    const shell = elsewhere.get(target.threadId);
    return shell?.environmentId === target.environmentId && shell.delegatedFrom?.environmentId === environmentId &&
      shell.delegatedFrom.threadId === target.parentThreadId ? shell : null;
  };
  const conversation = chat.threadId;
  const active = !!roster;
  useEffect(() => {
    readings.connect(!canRead || !active ? undefined : async (place, signal) =>
      connected(place.environmentId) ? read(threadRef(place.environmentId, place.threadId), signal) : null);
    return () => readings.connect(undefined);
  }, [readings, read, canRead, active]);
  useEffect(() => () => readings.clear(), [readings, environmentId, conversation]);
  if (!roster || !overview || !conversation) return roster;

  const here = threadRef(environmentId, conversation);
  const describe: NonNullable<AgentSource["describe"]> = row => {
    const agent = row.subagent as NonNullable<typeof overview.rows[number]["subagent"]> | null;
    const shell = row.childShell as T3Shell | null;
    const selection = agent?.modelSelection ?? (agent?.origin === "provider_native" ? undefined : shell?.modelSelection);
    const slug = agent?.executedModel ?? agent?.model ?? selection?.model;
    const provider = providers.get(environmentOf(agent?.remoteChild?.environmentId ?? environmentId))
      ?.find(p => p.instanceId === (agent?.providerInstanceId ?? shell?.providerInstanceId));
    const model = provider?.models.find(m => m.slug === slug) ?? provider?.models.find(m => m.slug === selection?.model);
    return { model: model?.shortName ?? model?.name, effort: effortWords(selection, model?.capabilities?.optionDescriptors) };
  };
  const list = agentList(overview as unknown as Parameters<typeof agentList>[0], {
    environmentId, here: chat.primary ? "This " + sys.pc : label ?? "This machine", root, shells: chat.shells as unknown as AgentSource["shells"],
    requestOf: requestOf as unknown as AgentSource["requestOf"], providers, describe, remote: theirs, offline,
  });
  // The list a press came from may be older than the chat it acts on.
  const found = (agent: Agent) => chat.current() ? list.find(a => a.id() === agent.id()) : undefined;
  const actions: AgentActions = {
    open(agent) {
      const place = found(agent)?.chat?.();
      if (!place) return;
      const target = threadRef(place.environmentId, place.threadId);
      if (!place.linked) threads.beside(here, target);
      else if (connected(place.environmentId)) threads.go(target);
      else threads.through(here, target, agent.machine, agent.name);
    },
    stop: !canOperate ? undefined : async agent => {
      const latest = found(agent);
      if (!latest) return "This thread changed. Nothing was stopped.";
      const target = latest.stop?.() as NonNullable<typeof overview.rows[number]["stopTarget"]> | undefined;
      if (!target) return undefined; // It has already ended.
      const place = latest.remote ? latest.chat!().environmentId : environmentId;
      if (target.kind === "workflow" && !stops.workflows) return "You cannot stop workflows from here.";
      return await stops.stop(place, target) ? undefined : "T3 could not stop it. Try again, or stop it in its own thread.";
    },
    message: !canOperate ? undefined : async (agent, text) => {
      const latest = found(agent);
      const place = latest?.writable ? latest.chat?.() : undefined;
      if (!place) return moved;
      const target = threadRef(place.environmentId, place.threadId);
      const shell = shellOf(target);
      if (!shell || shell.archivedAt) return moved;
      const id = crypto.randomUUID();
      const { ok } = await start({ ref: target, command: id + ":send", message: id, text, mode: "queue",
        runtimeMode: shell.runtimeMode, interactionMode: shell.interactionMode });
      return ok ? undefined : "T3 did not confirm it. Check its thread before you send it again.";
    },
  };
  return { ...roster, list, actions, readings };
}
