import { useLayoutEffect, useState } from "react";
import { effectiveTiming, timing, validMeter, validTimingPlan, type SharedMeter, type Timing, type TimingPlan } from "./timing";
import type { Context } from "./session";

export type TimingControls = {
  scope: string;
  plan: TimingPlan | null;
  reading: Timing;
  meter: SharedMeter | undefined;
  source: ReturnType<typeof effectiveTiming>["source"];
  follow: () => boolean;
  save: (next: TimingPlan | null) => boolean;
};

// Only explicit settings are persisted. The key is the existing view digest,
// never a repository path, thread label or native session credential.
export function useTiming(hash: string | undefined, context?: Context | null, compacting?: boolean,
  meter?: SharedMeter, authority?: string, released?: string): TimingControls | undefined {
  const scope = hash && /^[a-f0-9]{64}$/.test(hash) ? "askerdo.timing." + hash : "";
  const [saved, remember] = useState<{ scope: string; raw: string | null | undefined }>();
  // A confirmed release retires only that lease, even if its last panel is still visible.
  const [followed, markFollowed] = useState<{ scope: string; authority: string | undefined }>();
  if (released && released === authority) meter = undefined;
  const paired = !!scope && validMeter(meter);
  useLayoutEffect(() => { if (paired) markFollowed({ scope, authority }); }, [paired, scope, authority]);
  useLayoutEffect(() => {
    if (!scope) return;
    function read() {
      let raw: string | null | undefined;
      try { raw = window.localStorage.getItem(scope); }
      catch { /* A blocked storage area has no active reminder. */ }
      remember({ scope, raw });
    }
    function changed(event: StorageEvent) {
      if (event.key === scope || event.key === null) read();
    }
    read();
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [scope]);
  if (!scope || saved?.scope !== scope) return;
  const waiting = followed?.scope === scope && (!released || followed.authority !== released);
  const { plan, source } = effectiveTiming(saved.raw, meter, paired || waiting);
  const reading = timing(plan, context, compacting);
  if (source === "shared" && meter) reading.shared = meter.strategy;
  if (source === "waiting") reading.waiting = true;
  function persist(raw: string | null) {
    try {
      if (raw === null) window.localStorage.removeItem(scope);
      else window.localStorage.setItem(scope, raw);
      if (window.localStorage.getItem(scope) !== raw) return false;
    } catch { return false; }
    remember({ scope, raw });
    return true;
  }
  return {
    scope, plan, reading, source, meter, follow: () => persist(null),
    save(next) {
      if (next !== null && !validTimingPlan(next)) return false;
      if (!next && !meter) return persist(null);
      return persist(JSON.stringify(next ?? { mode: "off" }));
    },
  };
}
