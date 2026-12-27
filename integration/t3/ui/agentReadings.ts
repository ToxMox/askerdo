import type { Projection } from "./t3Data";
import type { Agent } from "./agents";

export type AgentSlice = Pick<Projection, "thread" | "nodes" | "providerTurns">;
export type ReadAgent = (place: { environmentId: string; threadId: string }, signal: AbortSignal) => Promise<AgentSlice | null>;
export type AgentReading = {
  // Whatever its provider last reported. Absent when it reports none.
  used?: number; limit?: number; compacts?: boolean; at?: number;
  calls?: number; last?: number; calling?: boolean;
};

const ms = (stamp?: { epochMilliseconds: number } | null) => stamp?.epochMilliseconds;
const positive = (n?: number | null): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;

// Calls are the tool steps T3 recorded since this run began. The context
// figure comes from the newest turn alone, so a compaction resets it.
export function agentReading({ thread, nodes, providerTurns }: AgentSlice, started?: number): AgentReading {
  const calls = nodes.filter(n => n.kind === "tool_call" && n.status !== "rolled_back" && (ms(n.startedAt) ?? 0) >= (started ?? 0) - 1000);
  const last = Math.max(0, ...calls.map(n => ms(n.completedAt) ?? ms(n.startedAt) ?? 0));
  const reading: AgentReading = calls.length ? { calls: calls.length, ...(last && { last }),
    ...(calls.some(n => n.status === "running") && { calling: true }) } : { calls: 0 };
  const turn = providerTurns.filter(t => t.providerThreadId === thread.activeProviderThreadId)
    .reduce<typeof providerTurns[number] | undefined>((head, t) => !head || t.ordinal > head.ordinal ? t : head, undefined);
  const usage = turn?.tokenUsage;
  if (!usage || !positive(usage.usedTokens)) return reading;
  const max = positive(usage.maxTokens) ? usage.maxTokens : undefined;
  const auto = positive(usage.autoCompactThreshold) && (!max || usage.autoCompactThreshold <= max) ? usage.autoCompactThreshold : undefined;
  const when = Date.parse(usage.updatedAt), limit = auto ?? max;
  return { ...reading, used: usage.usedTokens, ...(limit && { limit }), ...(auto && { compacts: true }), ...(Number.isFinite(when) && { at: when }) };
}

export type AgentReadings = ReturnType<typeof agentReadings>;
// Reads only the agents on screen, and slower when there are many. Nothing is
// read while the panel or the window is hidden.
export function agentReadings(wait = (fn: () => void, delay: number) => { const id = setTimeout(fn, delay); return () => clearTimeout(id); }) {
  const kept = new Map<string, AgentReading>();
  const watched = new Map<string, { agent: Agent; listeners: Set<() => void>; busy: boolean; due: number }>();
  const seen = new Map<string, { at: number; active: boolean }>();
  let read: ReadAgent | undefined, cancel: (() => void) | undefined, life = new AbortController();
  const pace = () => watched.size <= 4 ? 5_000 : watched.size <= 10 ? 10_000 : 20_000;
  // A finished agent is read once, for its totals. Rows subscribe again as
  // they draw, which must not start another read.
  const due = (agent: Agent) => {
    const before = seen.get(agent.id());
    return !before || before.active !== agent.active ? 0 : agent.active ? before.at + pace() : Infinity;
  };
  function plan() {
    cancel?.();
    cancel = undefined;
    if (!read || !watched.size) return;
    const next = Math.min(...[...watched.values()].filter(w => !w.busy).map(w => w.due));
    if (Number.isFinite(next)) cancel = wait(tick, Math.max(0, next - Date.now()));
  }
  function tick() {
    const now = Date.now();
    if (typeof document !== "undefined" && document.hidden) { cancel = wait(tick, 2_000); return; }
    // Three at a time.
    let room = 3 - [...watched.values()].filter(w => w.busy).length;
    for (const [id, row] of watched) {
      if (row.busy || row.due > now) continue;
      if (room-- <= 0) { row.due = now + 300; continue; }
      row.busy = true;
      void load(id, row, life.signal);
    }
    plan();
  }
  async function load(id: string, row: { agent: Agent; busy: boolean; due: number }, signal: AbortSignal) {
    const place = row.agent.chat?.();
    let slice: AgentSlice | null = null;
    try { slice = place && read ? await read(place, signal) : null; } catch { /* The last good reading stays, with its age. */ }
    row.busy = false;
    if (signal.aborted) return;
    seen.set(id, { at: Date.now(), active: row.agent.active });
    row.due = due(row.agent);
    if (slice) {
      kept.set(id, agentReading(slice, row.agent.started));
      for (const listener of watched.get(id)?.listeners ?? []) listener();
    }
    plan();
  }
  return {
    connect(reader: ReadAgent | undefined) {
      const first = !read;
      read = reader;
      if (first && reader) plan();
    },
    // A new conversation keeps nothing from the last one.
    clear() {
      life.abort();
      life = new AbortController();
      kept.clear();
      seen.clear();
      for (const row of watched.values()) { row.due = 0; row.busy = false; }
      plan();
    },
    get: (agent: Agent) => kept.get(agent.id()),
    watch(agent: Agent, listener: () => void) {
      if (!agent.chat || agent.kind === "workflow") return () => {};
      const id = agent.id();
      const row = watched.get(id) ?? { agent, listeners: new Set(), busy: false, due: 0 };
      row.agent = agent;
      row.due = due(agent);
      row.listeners.add(listener);
      watched.set(id, row);
      plan();
      return () => {
        row.listeners.delete(listener);
        if (!row.listeners.size && watched.get(id) === row) watched.delete(id);
        plan();
      };
    },
  };
}
