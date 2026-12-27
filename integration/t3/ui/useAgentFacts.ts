import { useContext, useSyncExternalStore } from "react";
import type { Agent } from "./agents";
import type { AgentReading, AgentReadings } from "./agentReadings";
import { ViewVisible } from "./panelContext";

// One clock for every running time on screen, stopped when none is shown.
const watchers = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let second = Math.floor(Date.now() / 1000);
function tick() {
  second = Math.floor(Date.now() / 1000);
  for (const watcher of watchers) watcher();
}
function listen(watcher: () => void) {
  watchers.add(watcher);
  if (watchers.size === 1) {
    second = Math.floor(Date.now() / 1000);
    timer = setInterval(tick, 1000);
  }
  return () => {
    watchers.delete(watcher);
    if (!watchers.size) clearInterval(timer);
  };
}
const idle = () => () => {};
export function useSecond(running = true) {
  const visible = useContext(ViewVisible);
  return useSyncExternalStore(running && visible ? listen : idle, () => second) * 1000;
}

// For what changes slowly, such as a failure joining the finished ones.
export function useMinute() {
  const visible = useContext(ViewVisible);
  return useSyncExternalStore(visible ? listen : idle, () => Math.floor(second / 60)) * 60_000;
}

export function useAgentReading(readings: AgentReadings | undefined, agent: Agent): AgentReading | undefined {
  const visible = useContext(ViewVisible);
  return useSyncExternalStore(listener => readings && visible ? readings.watch(agent, listener) : () => {}, () => readings?.get(agent));
}

export function span(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60), h = Math.floor(m / 60);
  return h >= 48 ? Math.floor(h / 24) + "d" : h ? h + "h" + (m % 60 ? " " + m % 60 + "m" : "") : m ? m + "m" : s + "s";
}
export const tokens = (n: number) => n >= 1_000_000 ? (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M" : n >= 1000 ? Math.round(n / 1000) + "k" : String(n);
