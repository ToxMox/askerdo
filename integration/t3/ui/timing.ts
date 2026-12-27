import type { Context } from "./session";

export type TimingPlan =
  | { mode: "estimate" }
  | { mode: "percent" | "tokens"; window: number; wrap: number };

export type Timing = {
  shared?: "checkpoint" | "handoff";
  // Following a paired track whose marks cannot be read right now: unknown, not off.
  waiting?: true;
  phase: "off" | "unknown" | "before" | "window" | "wrap" | "compacting";
  window: number | null;
  wrap: number | null;
  target: number | null;
  capacity: number | null;
  used: number | null;
  conflict: "window" | "wrap" | null;
};

export type SharedMeter = { on: boolean; window: number; wrap: number; strategy: "checkpoint" | "handoff" };

export function validMeter(value: unknown): value is SharedMeter {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 4) return false;
  const meter = value as SharedMeter;
  return typeof meter.on === "boolean" && (meter.strategy === "handoff" || meter.strategy === "checkpoint") &&
    validTimingPlan({ mode: "percent", window: meter.window, wrap: meter.wrap });
}

// An absent choice follows the paired track. A deliberate off, a damaged entry
// or unreadable storage must never silently turn on a reminder. A followed track
// that drops out is waiting, never off, and its last marks are not reused.
export function effectiveTiming(raw: string | null | undefined, meter?: SharedMeter, followed = false) {
  if (raw === undefined) return { plan: null, source: "unavailable" as const };
  if (raw !== null) {
    const plan = parseTiming(raw);
    if (!plan && raw !== '{"mode":"off"}') return { plan: null, source: "invalid" as const };
    return { plan, source: "local" as const };
  }
  if (!validMeter(meter)) return { plan: null, source: followed ? "waiting" as const : "none" as const };
  const plan: TimingPlan | null = meter.on ? { mode: "percent", window: meter.window, wrap: meter.wrap } : null;
  return { plan, source: "shared" as const };
}

const positive = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;

export function validTimingPlan(input: unknown): input is TimingPlan {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const keys = Reflect.ownKeys(input);
  if (!keys.includes("mode")) return false;
  const plan = input as Record<string, unknown>;
  if (plan.mode === "estimate") return keys.length === 1;
  return (plan.mode === "percent" || plan.mode === "tokens") &&
    keys.length === 3 && keys.includes("window") && keys.includes("wrap") &&
    positive(plan.window) && positive(plan.wrap) && plan.window < plan.wrap &&
    (plan.mode !== "percent" || plan.wrap < 100);
}

export function parseTiming(input: string | null): TimingPlan | null {
  if (typeof input !== "string" || !input) return null;
  try {
    const value: unknown = JSON.parse(input);
    // No valid key or string value contains a colon. Count fields before
    // accepting the decoded object, since JSON.parse collapses duplicate keys.
    if (!validTimingPlan(value) || input.match(/:/g)?.length !== Object.keys(value).length ||
        /:\s*\d+[.eE]/.test(input)) return null;
    return value;
  } catch { return null; }
}

export function parseMark(text: string, mode: "percent" | "tokens"): number | null {
  if (typeof text !== "string" || (mode !== "percent" && mode !== "tokens")) return null;
  const match = /^(\d+)([kK]?)$/.exec(text.trim());
  if (!match || (match[2] && mode !== "tokens")) return null;
  const value = Number(match[1]) * (match[2] ? 1000 : 1);
  return positive(value) && (mode !== "percent" || value < 100) ? value : null;
}

// Compute the first whole token at the mark without multiplying a potentially
// large capacity by a percentage before division.
const atPercent = (capacity: number, percent: number) =>
  Math.floor(capacity / 100) * percent + Math.ceil((capacity % 100) * percent / 100);

// Where the thread is full: it sums itself up there, or it reaches the model's limit.
export function fullPoint({ target, capacity }: Pick<Timing, "target" | "capacity">) {
  const limit = capacity !== null && (target === null || capacity < target);
  return { end: limit ? capacity : target, limit };
}

// A mark as the header counts fullness, or in tokens where that says more than full.
export function markWords(mark: number | null, reading: Pick<Timing, "target" | "capacity">) {
  const { end } = fullPoint(reading);
  if (mark === null) return null;
  const pct = end ? Math.round(mark / end * 100) : null;
  return pct === null || pct > 100 ? mark.toLocaleString() + " tokens" : pct + "% full";
}

// Marks that lie where the thread is already full may never be reached. That is a fact to tell, not an alarm.
export function lateWords({ conflict, ...reading }: Timing) {
  const { end, limit } = fullPoint(reading);
  return conflict && end !== null ? "The thread is full at " + end.toLocaleString() + " tokens" + (limit ? "" : " and sums itself up there") +
    ", so " + (conflict === "window" ? "these reminders" : "the second reminder") + " may never come." : "";
}

// What the reminders come to right now, for the reminder card and the context card.
export function nextStep({ shared, used, window, wrap, phase, waiting }: Timing) {
  const keep = shared === "checkpoint";
  const unit = (n: number) => n.toLocaleString() + (n === 1 ? " token" : " tokens");
  if (waiting) return "The track cannot be read now. The reminders come back with it.";
  if (phase === "off") return "No reminder is set.";
  if (phase === "compacting") return "The thread is summing itself up now.";
  if (used === null) return "It starts with the next reading of how full the thread is.";
  if (window === null || wrap === null) return "It starts once the provider says when the thread is full.";
  if (phase === "before") return unit(window - used) + " to go until the first.";
  if (phase === "window") return keep ? "The first is reached. The thread saves a checkpoint and goes on." : "The first is reached. Look for a good place to stop.";
  return keep ? "The second is reached. The thread refreshes its checkpoint and goes on." : "The second is reached. Finish what is running, then hand off.";
}

// A current reading only. Never carry a provider estimate across a switch,
// infer a missing threshold from capacity or dispatch work at a crossing.
export function timing(plan: TimingPlan | null, context?: Context | null, compacting = false): Timing {
  const used = context && Number.isSafeInteger(context.usedTokens) && context.usedTokens >= 0
    ? context.usedTokens : null;
  const target = positive(context?.autoCompactThreshold) ? context.autoCompactThreshold : null;
  const capacity = positive(context?.maxTokens) ? context.maxTokens : null;
  const result: Timing = { phase: "off", window: null, wrap: null, target, capacity, used, conflict: null };
  if (!validTimingPlan(plan)) return result;
  if (plan.mode === "estimate" && target !== null) {
    // Match the checkpoint prepare and save marks, rounded up.
    result.window = target - Math.floor(target / 4);
    result.wrap = target - Math.floor(target / 8);
  } else if (plan.mode === "percent" && capacity !== null) {
    result.window = atPercent(capacity, plan.window);
    result.wrap = atPercent(capacity, plan.wrap);
  } else if (plan.mode === "tokens") {
    result.window = plan.window;
    result.wrap = plan.wrap;
  }

  const limit = target === null ? capacity : capacity === null ? target : Math.min(target, capacity);
  const { window, wrap } = result;
  if (limit !== null && window !== null && wrap !== null) {
    if (window >= limit) result.conflict = "window";
    else if (wrap >= limit) result.conflict = "wrap";
  }
  if (compacting) result.phase = "compacting";
  else if (used === null || window === null || wrap === null) result.phase = "unknown";
  else if (used >= wrap) result.phase = "wrap";
  else if (used >= window) result.phase = "window";
  else result.phase = "before";
  return result;
}
