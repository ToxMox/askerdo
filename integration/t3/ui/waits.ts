// What a handoff, a park or a pickup waits for, in the same words everywhere.
export function agentsWait(agents: readonly string[]) {
  if (!agents.length) return "It waits until this turn ends, then happens by itself.";
  const names = agents.length < 4 ? agents.join(", ").replace(/, ([^,]*)$/, " and $1") : agents.slice(0, 3).join(", ") + " and " + (agents.length - 3) + " more";
  return "It waits for " + (agents.length === 1 ? "an agent" : agents.length + " agents") + ": " + names + ". Then it happens by itself.";
}
