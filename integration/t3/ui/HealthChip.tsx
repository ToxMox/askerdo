import { Check, Copy, LoaderCircle, RefreshCw, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useWindow } from "./t3Parts";
import { HoverCard } from "./HoverCard";
import type { ProjectData } from "./panelContext";
import type { ProjectHealth } from "./project";
import { stateColors } from "./stateColors";
import { focusRing, muted, pressable } from "./styles";
import { sys } from "./system";

const action = pressable + " inline-flex min-h-7 shrink-0 items-center gap-1.5 px-2 font-medium pointer-coarse:min-h-11";

function Fix({ problem, fix, command }: ProjectHealth["problems"][number]) {
  const { navigator } = useWindow();
  const [copied, say] = useState<"copied" | "failed">();
  async function copy() {
    try { await navigator.clipboard.writeText(command!); say("copied"); } catch { say("failed"); }
  }
  return <li className="space-y-1 border-t border-foreground/10 pt-2 first:border-t-0 first:pt-0">
    <p className="font-medium wrap-anywhere">{problem}</p>
    <p className={"wrap-anywhere " + muted}>{fix}</p>
    {command && <div className="flex items-center gap-1 rounded-md bg-foreground/5 ps-2">
      <code tabIndex={0} className={"min-w-0 flex-1 rounded py-1 text-xs select-all wrap-anywhere " + focusRing}>{command}</code>
      <button type="button" data-askerdo-copy-fix="" aria-label={"Copy command: " + command} className={action} onClick={() => void copy()}>
        {copied === "copied" ? <Check aria-hidden="true" className={"size-3.5 " + stateColors.done.ink} /> : <Copy aria-hidden="true" className="size-3.5" />}
        <span role="status">{copied === "copied" ? "Copied" : copied ? "Select it instead" : "Copy"}</span></button>
    </div>}
  </li>;
}

// What the T3 check on this PC found. Draws nothing while all is well.
// Every fix changes the user's own setup, so each is theirs to run: the card gives the command.
export function HealthChip({ project }: { project: ProjectData | undefined }) {
  const [asked, ask] = useState(false);
  const health = project?.page?.health;
  if (!health?.problems.length) return null;
  const { problems } = health, more = problems.length - 1, checking = asked || health.checking;
  async function again() {
    ask(true);
    await project!.check?.().catch(() => {});
    ask(false);
  }
  return <HoverCard pin label={"AskerDo on this " + sys.pc} card={<div className="space-y-2.5 p-3">
    <p className="font-semibold">{problems.length === 1 ? "AskerDo needs one fix on this " + sys.pc : "AskerDo needs " + problems.length + " fixes on this " + sys.pc}</p>
    <ul className="space-y-2">{problems.map(row => <Fix key={row.about + row.problem} {...row} />)}</ul>
    {project!.check && <div className="flex items-center justify-between gap-2 border-t border-foreground/10 pt-1.5">
      <span role="status" className={muted}>{checking ? "Checking. This takes up to a minute." : "Fixed it? Check again to clear this."}</span>
      <button type="button" data-askerdo-check-health="" aria-disabled={checking} className={action + " aria-disabled:opacity-60"} onClick={() => { if (!checking) void again(); }}>
        {checking ? <LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" /> : <RefreshCw aria-hidden="true" className="size-3.5" />}Check again</button></div>}
  </div>}>
    <button type="button" data-askerdo-health={problems.length} aria-label={"AskerDo on this " + sys.pc + ": " + problems[0]!.problem + (more ? " And " + more + " more." : "")}
      className={"flex min-h-6 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-start text-xs font-medium pointer-coarse:min-h-11 " + stateColors.needsYou.badge + " " + focusRing}>
      <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{problems[0]!.problem}</span>
      {more > 0 && <span className="shrink-0 tabular-nums">+{more}</span>}
    </button>
  </HoverCard>;
}
