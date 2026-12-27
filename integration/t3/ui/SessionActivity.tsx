import { CircleAlert, CircleCheck, CircleDot, CircleHelp, Layers3 } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { CompactionFacts } from "./ContextCards";
import { Tooltip } from "./HoverCard";
import { pressed, violet } from "./palette";
import { isIssue, type Activity } from "./session";
import { stateColors } from "./stateColors";
import { focusRing, muted, pressable } from "./styles";

export type ActivityProps = {
  activity?: Activity | undefined; loadOlder?: (() => void) | undefined; loading?: boolean | undefined;
};
const words: Record<string, string> = { completed: "Done", running: "Running", failed: "Failed", interrupted: "Stopped", cancelled: "Cancelled", unconfirmed: "Not confirmed" };
const followed = new WeakSet<object>();

// What this chat itself did, as T3 reports it.
export function ActivityLog({ activity, loadOlder, loading, request, visible }: ActivityProps & {
  request: { section?: string | undefined } | undefined; visible: boolean;
}) {
  const [filter, setFilter] = useState("All");
  const [length, more] = useState(8);
  const target = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!visible || request?.section !== "compactions" || followed.has(request)) return;
    followed.add(request);
    setFilter("Compactions");
    more(8);
    target.current?.focus({ preventScroll: true });
    section.current?.scrollIntoView({ block: "start" });
  }, [request, visible]);
  const compacted = activity?.compactions ?? 0, unsure = activity?.unconfirmedCompactions ?? 0;
  const all = activity?.entries ?? [];
  const tests: Record<string, (e: typeof all[number]) => unknown> = { All: () => true, "Latest run": e => e.latestRun,
    Compactions: e => e.name === "Compaction", Problems: e => isIssue(e.status) };
  const names = Object.keys(tests).filter(name => name === "All" || name === "Compactions" || (name === "Latest run" ? activity?.run : all.some(tests[name]!)));
  const chosen = names.includes(filter) ? filter : "All";
  const entries = all.filter(tests[chosen]!);
  const choose = (name: string) => { setFilter(name); more(8); };
  return <section className="scroll-mt-16 space-y-2 text-xs" ref={section} data-askerdo-chat-events="" aria-label="In this thread">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <Tooltip text="What T3 reports about this thread, newest first."><h3 tabIndex={0} className="rounded text-[0.8125rem] font-semibold focus-visible:outline-2">In this thread</h3></Tooltip>
      <div role="group" aria-label="Show events" className="flex flex-wrap gap-1">
        {names.map(name => <button key={name} type="button" aria-pressed={name === chosen} ref={name === "Compactions" ? target : undefined} onClick={() => choose(name)}
          className={"min-h-7 rounded-md px-2 font-medium tabular-nums hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-ring " + pressed}>
          {name}{name === "Compactions" && " " + compacted}{name === "Compactions" && unsure > 0 && <span className="sr-only">, {unsure} not confirmed</span>}</button>)}
      </div>
    </div>
    {!entries.length && <p className={"px-2 " + muted}>{chosen === "Compactions" ? "No compactions in the loaded history." : "Nothing to show yet."}</p>}
    <ol aria-label="Thread events" className={chosen === "Compactions" ? "grid gap-2 @min-[40rem]/activity:grid-cols-2" : "space-y-px"}>
      {entries.slice(0, length).map(({ name, status, n, boundary, what }, i) => {
        if (boundary) return <li key={i} className="rounded-xl border border-border bg-card p-3"><CompactionFacts entry={boundary} /></li>;
        const tone = status === "completed" ? "done" as const : status === "running" ? "running" as const : status === "failed" ? "failed" as const : "needsYou" as const;
        const Icon = name === "Compaction" ? Layers3 : tone === "done" ? CircleCheck : tone === "running" ? CircleDot : tone === "failed" ? CircleAlert : CircleHelp;
        const names = what?.() ?? [], problem = isIssue(status);
        const row = <li key={i} tabIndex={names.length ? 0 : undefined} className={"flex min-w-0 items-baseline gap-2 rounded-lg px-2 py-1.5 hover:bg-foreground/[.04] " + focusRing}>
          <Icon aria-hidden="true" className={"size-3.5 shrink-0 translate-y-0.5 " + stateColors[tone].ink} />
          <span className={"min-w-0 flex-1 " + (problem ? "line-clamp-2 wrap-anywhere" : "truncate")}><span className="font-medium">{name}</span>
            {n > 1 && <span className={"tabular-nums " + muted}> {n} times</span>}
            {names.length > 0 && <bdi className={"ms-2 " + (problem ? "" : muted)}>{names.join(", ")}</bdi>}</span>
          <span className={"shrink-0 " + (tone === "done" ? muted : stateColors[tone].ink)}>{words[status] ?? status}</span>
        </li>;
        return names.length ? <Tooltip key={i} text={names.length > 1 ? "Latest: " + names.join(", ") : names[0]!}>{row}</Tooltip> : row;
      })}
    </ol>
    {entries.length > length ? <button type="button" className={pressable + " min-h-8 px-2 font-medium " + violet} onClick={() => more(length + 20)}>Show {Math.min(20, entries.length - length)} more</button> :
      activity?.partial && <p className={"flex flex-wrap items-center gap-x-2 px-2 " + muted}><span>Older events are not loaded.</span>
        {loadOlder && <button type="button" className={pressable + " -mx-1.5 min-h-8 px-1.5 font-medium " + violet} aria-disabled={loading} onClick={() => { if (!loading) loadOlder(); }}>{loading ? "Loading" : "Load older"}</button>}</p>}
  </section>;
}
