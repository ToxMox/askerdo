import { CloudOff } from "lucide-react";
import { createContext, useContext, useEffect, useState, type ComponentPropsWithRef, type ReactNode } from "react";
import { useWindow } from "./t3Parts";
import { clock } from "./format";
import { Tooltip } from "./HoverCard";
import { stateColors } from "./stateColors";

export const awayWords = "The board is away, so nothing can be saved. This comes back by itself.";
export const boardAway = "The board cannot be read just now";
// Set while the panel shows an old read. `shown` waits a moment, so coming back to the window does not blink.
export type AwayState = { at: number | undefined; shown: boolean };
export const Away = createContext<AwayState | undefined>(undefined);
// Why a press cannot save just now, or undefined.
export const useAway = () => useContext(Away) && awayWords;

export function useAwayState(away: boolean, at: number | undefined): AwayState | undefined {
  const owner = useWindow();
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!away) return;
    const timer = owner.setTimeout(() => setLate(true), 900);
    return () => { owner.clearTimeout(timer); setLate(false); };
  }, [away, owner]);
  return away ? { at, shown: late } : undefined;
}

// A button that saves to the board. While the board is away it stays in place, says why and does nothing.
export function WriteButton({ tip, onClick, disabled, className = "", ...rest }: ComponentPropsWithRef<"button"> & { tip?: string | undefined }) {
  const away = useContext(Away);
  const text = away ? awayWords : tip;
  return <Tooltip text={text ?? ""} disabled={!text}>
    <button type="button" {...rest} disabled={!away && disabled} aria-disabled={away ? true : rest["aria-disabled"]}
      onClick={away ? undefined : onClick} data-askerdo-away={away ? "" : undefined}
      className={className + (away?.shown ? " cursor-not-allowed opacity-50" : "")} /></Tooltip>;
}

// The same for a question card, which also shows outside the panel. The panel's own word wins inside it.
export function DeskAway({ away, children }: { away: { at: number | undefined } | undefined; children: ReactNode }) {
  const around = useContext(Away), own = useAwayState(!!away && !around, away?.at);
  return <Away.Provider value={around ?? own}>{children}</Away.Provider>;
}

const today = (at: number) => new Date(at).toDateString() === new Date().toDateString() ?
  new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : clock(at);

export function AwayLine({ why }: { why: string }) {
  const away = useContext(Away);
  if (!away?.shown) return null;
  return <p role="status" data-askerdo-as-of="" className={"flex items-start gap-2 border-b border-border bg-amber-500/10 px-3 py-2 " + stateColors.needsYou.ink}>
    <CloudOff aria-hidden="true" className="mt-px size-3.5 shrink-0" />
    <span>{why}.{" "}
      {away.at !== undefined && <span className="font-medium">Showing what was read at {today(away.at)}. </span>}It comes back by itself.</span></p>;
}
