// Tells in T3's own toast that this PC makes the window for a new T3 (docs/t3/auto-build.md), how far that is, and that
// T3's windows reload once. A window has one, whichever thread it shows.
import { useEffect } from "react";
import { builtFor } from "./built";
import { sky } from "./palette";
import { toast } from "./t3Parts";
import type { Door } from "./thread";

type Making = { t3: string; step?: string };
// The parts the build says it is at, in their order.
const parts = [["source", "getting T3's source"], ["packages", "getting what T3 is built with"], ["screens", "building the screens"],
  ["checks", "checking the screens"], ["install", "installing"]] as const;
const CLOSED = "askerdo:t3-build-closed", SHOWN = "askerdo:t3-build-shown";
const kept = (store: () => Storage, key: string) => { try { return store().getItem(key); } catch { return null; } };
const keep = (store: () => Storage, key: string, value: string) => { try { store().setItem(key, value); } catch { /* This window only. */ } };
// Closed in one window is closed in all. What a window showed is its own, and outlives its reload.
const all = () => localStorage, own = () => sessionStorage;

function Progress({ step }: { step: string | undefined }) {
  const at = parts.findIndex(([name]) => name === step);
  if (step === "ready") return <span data-askerdo-build="ready" className="flex flex-col gap-1.5"><span>Taking the finished screens.</span><span>Then T3 reloads once. Nothing you typed is lost.</span></span>;
  if (step === "waiting") return <span data-askerdo-build="waiting" className="flex flex-col gap-1.5"><span>The new screens are not out yet. AskerDo puts them in by itself once they are.</span><span>T3 works as before until then.</span></span>;
  return <span data-askerdo-build={step ?? ""} className="flex flex-col gap-1.5">
    {at >= 0 && <>
      <span>Step {at + 1} of {parts.length}: {parts[at]![1]}.</span>
      <span aria-hidden="true" className="flex gap-0.5">{parts.map(([name], i) =>
        <span key={name} className={"h-1 flex-1 rounded-full " + (i <= at ? sky.fill + (i === at ? " opacity-50" : "") : "bg-foreground/15")} />)}</span>
    </>}
    <span>Then T3 reloads once. Nothing you typed is lost.</span>
  </span>;
}

export function watchBuild(door: Pick<Door, "call">, built = builtFor) {
  let shown: string | undefined, closed: string | undefined, last: Making | undefined, heard = 0, close = () => {};
  const hide = () => { shown = undefined; close(); close = () => {}; };
  const draw = (making: Making | undefined) => {
    if (!making || making.t3 === built || making.t3 === closed || kept(all, CLOSED) === making.t3) return hide();
    const { t3, step } = making, now = t3 + " " + step;
    if (shown === now) return;
    shown = now;
    keep(own, SHOWN, t3);
    close = toast(null, "loading", "Getting AskerDo ready for the new T3", { id: "askerdo-build", description: <Progress step={step} />,
      // Also called when this closes it, and then nothing is shown any more.
      onClose: () => { if (shown) keep(all, CLOSED, closed = t3); shown = undefined; } });
  };
  if (kept(own, SHOWN) === built) {
    try { sessionStorage.removeItem(SHOWN); } catch { /* Said again after the next reload. */ }
    if (kept(all, CLOSED) !== built) toast(null, "success", "AskerDo's screens match the new T3", { timeout: 6000 });
  }
  const look = async () => {
    try {
      last = (await door.call<{ making?: Making }>("build", { thread: "", environment: "" })).making;
      heard = Date.now();
    } catch { if (Date.now() - heard > 30000) last = undefined; }
    draw(last);
    setTimeout(() => void look(), last && last.step !== "waiting" ? 2000 : 10000);
  };
  void look();
}

let watching = false;
export function useBuildNotice(door: Door | undefined) {
  useEffect(() => {
    if (!door || watching) return;
    watching = true;
    watchBuild(door);
  }, [door]);
}
