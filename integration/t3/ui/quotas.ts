import type { Quota } from "./ContextCards";
import { left, limitsOf, limitsThis, pace, type Account, type ChatLimits } from "./t3Data";

export const windowsOf = (limits: Account["limits"], model: string | null, now: number): Quota[] => limits.windows.map(w => ({
  label: w.label, kind: w.kind, otherModel: !limitsThis(w, model), left: left(w), pace: pace(w, now),
  source: "Selected provider", checked: Date.parse(limits.checkedAt),
  resets: w.resetsAt ? [{ at: Date.parse(w.resetsAt) }] : [], credit: limits.resetCredits,
}));

// Every limit T3 reports for one provider: the account's own windows, a hub's pool, or quotas read from another source.
// merged: the same login as read on any machine, used where that reading is the newer one.
export function quotasOf(input: ChatLimits, now: number, merged?: Account["limits"]): Quota[] {
  const { resolved, quotas, notice } = limitsOf(input, now);
  const items: Quota[] = resolved?.kind === "pool"
    ? resolved.windows.map(w => ({
        label: w.label, kind: w.kind, otherModel: !limitsThis(w, input.model), left: w.remainingPercent, pace: w.paceRemainingPercent, pool: true,
        source: "Pool · " + w.members.length + (w.members.length === 1 ? " account" : " accounts"),
        resets: w.resets.filter(r => r.at > now && (w.members.length === 1 || r.restoresPercent > 0))
          .slice(0, 3).map(r => ({ at: r.at, restores: r.restoresPercent })),
      }))
    : !resolved || notice ? []
    : windowsOf(merged && Date.parse(merged.checkedAt) > Date.parse(resolved.limits.checkedAt) ? merged : resolved.limits, input.model, now);
  for (const { window: w, accountLabel } of quotas) {
    items.push({ label: w.label, kind: w.kind, left: left(w), pace: pace(w, now),
      resets: w.resetsAt ? [{ at: Date.parse(w.resetsAt) }] : [], source: "Quota · " + accountLabel });
  }
  return items;
}
