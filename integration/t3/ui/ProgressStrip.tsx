import { LockKeyhole } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { finishHeld, type Panel } from "./desktop";
import { Tooltip } from "./HoverCard";
import { completed, sky } from "./palette";
import type { Target } from "./panelContext";
import { stateColors } from "./stateColors";
import { muted } from "./styles";

type Cell = { key: string; tone: string; text: string; size: number; to: Omit<Target, "view"> };
const most = 24;
const words = { running: "Running", unconfirmed: "Not confirmed: its thread or agent stopped reporting", ready: "Ready to start", waiting: "Waits for other work" } as const;
const names = (rows: readonly { name: string }[]) => rows.slice(0, 5).map(row => row.name).join(", ") + (rows.length > 5 ? " and " + (rows.length - 5) + " more" : "");

export function cells({ track, questions }: Pick<Panel, "track" | "questions">): Cell[] {
  const { done, map } = track;
  const finished = (track.finished ?? []).slice(0, 4).reverse();
  const earlier = done - finished.length;
  const out: Cell[] = [];
  if (earlier > 0) out.push({ key: "done", tone: completed, size: Math.min(8, earlier), to: { section: "map" },
    text: earlier + (finished.length ? " done earlier" : " done") });
  for (const row of finished) out.push({ key: row.id, tone: completed, size: 1, to: { record: row.id }, text: row.name + ". Done" });
  if (!map) {
    if (track.total > done) out.push({ key: "left", tone: "bg-foreground/15", size: Math.min(8, track.total - done), to: {}, text: track.total - done + " to go" });
    return out;
  }
  const asks = new Map(questions.flatMap(q => q.waiting?.map(t => [t.id, q.name] as const) ?? []));
  // Past the limit neighbours share a segment, so a long track stays one calm line.
  const per = Math.ceil(map.rows.length / most);
  for (let i = 0; i < map.rows.length; i += per) {
    const group = map.rows.slice(i, i + per), row = group[0]!;
    const lead = group.find(r => r.state === "running") ?? group.find(r => asks.has(r.id)) ?? group.find(r => r.state === "unconfirmed") ?? group.find(r => r.review) ?? row;
    const ask = asks.get(lead.id);
    const tone = lead.state === "running" ? sky.fill : ask || lead.state === "unconfirmed" ? stateColors.needsYou.dot :
      lead.review ? stateColors.review.dot : lead.state === "ready" ? "bg-foreground/45" : "bg-foreground/15";
    out.push({ key: row.id, tone, size: 1, to: { record: lead.id }, text: per > 1 ? group.length + " tasks: " + names(group) + "." +
      (lead.state === "running" ? " Running: " + lead.name : "") :
      row.name + ". " + (ask ? "Waits for your answer: " + ask : words[row.state]) +
        (row.state === "running" && row.steps?.total ? ", " + row.steps.done + " of " + row.steps.total + " steps" : "") + (row.review ? ". This is a review" : "") });
  }
  return out;
}

// The track as one line: a segment for each task, its name on hover and the task on a press.
export function ProgressStrip({ panel, go }: { panel: Panel; go: (to: Omit<Target, "view">) => void }) {
  const { track } = panel;
  const root = useRef<HTMLDivElement>(null);
  const [stop, rest] = useState<string>();
  const list = cells(panel);
  if (!track.total || !list.length) return null;
  const running = list.find(cell => cell.tone === sky.fill);
  const home = list.some(cell => cell.key === stop) ? stop : (running ?? list[0]!).key;
  // One stop in the tab order. The arrows walk the tasks.
  function move(event: KeyboardEvent, at: number) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: list.length - 1 }[event.key];
    if (next === undefined || !list[next]) return;
    event.preventDefault();
    event.stopPropagation();
    root.current?.querySelectorAll<HTMLButtonElement>("[data-askerdo-segment]")[next]?.focus();
  }
  return <div className="flex min-w-0 flex-1 items-center gap-1.5">
    <div ref={root} role="group" aria-label={track.done + " of " + track.total + " tasks done"} className="flex h-6 min-w-0 flex-1 items-center gap-px">
      {list.map((cell, i) => <Tooltip key={cell.key} text={cell.text}>
        <button type="button" data-askerdo-segment={cell.key} aria-label={cell.text} tabIndex={cell.key === home ? 0 : -1}
          onFocus={() => rest(cell.key)} onClick={() => go(cell.to)} onKeyDown={event => move(event, i)}
          style={{ flexGrow: cell.size }} className="group/seg flex h-full min-w-px basis-0 items-center rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-ring">
          <span className={"h-1.5 w-full transition-[height] first:rounded-xs group-hover/seg:h-2.5 group-focus-visible/seg:h-2.5 motion-reduce:transition-none " + cell.tone} />
        </button>
      </Tooltip>)}
    </div>
    {finishHeld(track) && <Tooltip text="The track cannot finish yet: some finished work still needs a review.">
      <button type="button" aria-label="Finish held. Show the work to review" onClick={() => go({ section: "coverage" })}
        className="rounded-sm p-0.5 hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-ring">
        <LockKeyhole aria-hidden="true" className={"size-3 " + stateColors.review.ink} /></button></Tooltip>}
    <span aria-hidden="true" className={"shrink-0 text-xs tabular-nums " + muted}>{track.done}/{track.total}</span>
  </div>;
}
