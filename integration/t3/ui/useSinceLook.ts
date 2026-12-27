import { useEffect, useRef, useState } from "react";
import { useWindow } from "./t3Parts";
import { advanceLookCursor, readLookCursor } from "./folds";
import type { Connection } from "./view";

export type LookCounts = { new: number; started: number; done: number };
const tally = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

export function usePageVisible() {
  const { document } = useWindow();
  const [visible, update] = useState(() => !document.hidden);
  useEffect(() => {
    const change = () => update(!document.hidden);
    document.addEventListener("visibilitychange", change);
    change();
    return () => document.removeEventListener("visibilitychange", change);
  }, [document]);
  return visible;
}

// One read when a visit to Now or Activity starts. A visit ends when both are
// hidden, the page goes to the background or the board and track change.
export function useSinceLook(open: boolean, look: Connection["look"]) {
  const { document } = useWindow();
  const [shown, show] = useState<{ token: number; counts: LookCounts }>();
  const latest = useRef(look);
  latest.current = look;
  const visit = useRef<{ token: number; scope: string } | null>(null);
  const serial = useRef(0);
  const scope = look?.scope;
  useEffect(() => () => { visit.current = null; }, []);
  useEffect(() => {
    if (!open) { visit.current = null; show(undefined); return; }
    if (!scope || visit.current?.scope === scope) return;
    const token = ++serial.current;
    visit.current = { token, scope };
    show(undefined);
    const read = latest.current?.scope === scope ? latest.current.read : undefined;
    if (!read) return;
    const previous = readLookCursor(scope);
    const current = () => visit.current?.token === token && latest.current?.scope === scope && !document.hidden;
    read(previous).then(result => {
      if (!current() || !result || !Number.isSafeInteger(result.at) || result.at <= 0 ||
          !tally(result.new) || !tally(result.started) || !tally(result.done)) return;
      if (!advanceLookCursor(scope, previous, result) || previous === null) return;
      if (result.new || result.started || result.done)
        show({ token, counts: { new: result.new, started: result.started, done: result.done } });
    }, () => {});
  }, [open, scope, document]);
  return open && scope && visit.current?.scope === scope && shown && visit.current?.token === shown.token ? shown.counts : undefined;
}
