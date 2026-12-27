import { ArrowLeft, ArrowUpRight, Check, ChevronRight, GitCommitHorizontal, NotebookPen, SlidersHorizontal, X } from "lucide-react";
import { useContext, type ReactNode } from "react";
import { ReviewSteps } from "./DecisionDetails";
import type { Decision, Panel, TextQuestion } from "./desktop";
import { age } from "./format";
import { laterSteps, pastSteps, stepsOf } from "./onTask";
import { Tooltip } from "./HoverCard";
import { completed, sky, success, violet } from "./palette";
import { boardLocator, PanelContext } from "./panelContext";
import { useBoardPage } from "./RecordLink";
import { stateColors, type WorkState } from "./stateColors";
import { StationMark, type MarkKind, type Row } from "./StationRow";
import { muted, pressable, tiny } from "./styles";

export type Gate = { question: TextQuestion; decision: Decision };
const quiet = pressable + " inline-flex min-h-7 items-center gap-1 px-1.5 text-muted-foreground hover:text-foreground";

function Part({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return <section className="space-y-1">
    <h5 className={"flex items-baseline justify-between gap-2 " + tiny + " " + muted}>{title}{note != null && <span className="font-medium normal-case tracking-normal tabular-nums">{note}</span>}</h5>
    {children}
  </section>;
}

// A task to jump to. Its mark is the one it has on the map.
export function TaskJump({ row, mark, label, press }: { row: { id: string; name: string }; mark: MarkKind; label: string; press: (id: string) => void }) {
  const kind = row as Partial<Row>;
  return <button type="button" data-askerdo-jump={row.id} aria-label={label + " " + row.id + ", " + row.name} onClick={() => press(row.id)}
    className={pressable + " group/jump flex min-h-7 w-full min-w-0 items-center gap-2 px-1.5 py-1 text-start"}>
    <StationMark kind={mark} review={kind.review} look={kind.look} className="size-3.5" />
    <bdi className="min-w-0 flex-1 truncate">{row.name}</bdi>
    <span className="shrink-0 font-mono text-xs text-muted-foreground">{row.id}</span>
    <ChevronRight aria-hidden="true" className="size-3 shrink-0 text-muted-foreground opacity-50 group-hover/jump:opacity-100" />
  </button>;
}

export function StepBar({ steps, label, idle }: { steps: { done: number; total: number }; label?: string; idle?: boolean }) {
  const named = label ? { role: "img", "aria-label": label } : { "aria-hidden": true };
  return <span {...named} className="flex h-1.5 min-w-0 gap-[2px]">
    {steps.total <= 24 ? Array.from({ length: steps.total }, (_, i) =>
      <span key={i} className={"min-w-0 flex-1 rounded-full " + (i < steps.done ? completed : i === steps.done && !idle ? sky.fill : "bg-foreground/15")} />) :
      <span className="flex-1 overflow-hidden rounded-full bg-foreground/15"><span className={"block h-full " + completed} style={{ width: 100 * steps.done / steps.total + "%" }} /></span>}
  </span>;
}

function Steps({ work, steps, running }: { running: boolean; work: NonNullable<Panel["track"]["work"]>[number] | undefined; steps: Row["steps"] }) {
  if (!steps && !work?.checks.length) return null;
  const past = work?.checks.filter(c => c.state === "done" || c.state === "struck") ?? [];
  const next = work?.checks.filter(c => c.state === "current" || c.state === "open") ?? [];
  const later = work ? laterSteps(work) : 0;
  return <Part title="Steps" note={steps && steps.done + " of " + steps.total}>
    {steps && <StepBar steps={steps} idle={!running} label={steps.done + " of " + steps.total + " steps done"} />}
    {work && past.length > 0 && <details className="group/past">
      <summary className={quiet + " list-none [&::-webkit-details-marker]:hidden"}><Check aria-hidden="true" className={"size-3.5 " + success} />
        {pastSteps(work)}<ChevronRight aria-hidden="true" className="size-3 group-open/past:rotate-90" /></summary>
      <ol className={"space-y-1 ps-6 " + muted}>{past.map(c => <li key={c.n} className={"wrap-anywhere " + (c.state === "struck" ? "line-through" : "")}><bdi>{c.text}</bdi></li>)}</ol>
    </details>}
    {next.length > 0 && <ol className="space-y-1">{next.map(c => <li key={c.n} aria-current={c.state === "current" ? "step" : undefined}
      className={"flex gap-2 wrap-anywhere px-1.5 " + (c.state === "current" ? "font-medium " + sky.ink : muted)}>
      <span aria-hidden="true" className={"mt-[5px] size-1.5 shrink-0 rounded-full " + (c.state === "current" ? sky.fill : "bg-foreground/25")} /><bdi>{c.text}</bdi></li>)}</ol>}
    {later > 0 && <p className={"px-1.5 " + muted}>{later} more after these</p>}
  </Part>;
}

// Everything known about the task picked on the map: its steps, what it waits for and what it lets start.
export function TaskPane({ row, track, state, gates, before, after, partial, trail, markOf, select, back, close, answer, side }: {
  row: Row; track: Panel["track"]; state: { words: string; tone: WorkState }; gates: Gate[]; before: Row[]; after: Row[]; partial: boolean;
  trail: Row | undefined; markOf: (row: Row) => MarkKind; side: boolean;
  select: (id: string) => void; back: () => void; close: () => void; answer: ((id: string) => void) | undefined;
}) {
  const data = useContext(PanelContext);
  const page = useBoardPage(boardLocator(data));
  const work = track.work?.find(item => item.id === row.id);
  const focus = track.focus?.id === row.id ? track.focus : undefined;
  const commit = work?.commit;
  // A wait the panel could not match to a loaded task or question stays in the board's words.
  const named = new Set([...before.map(task => task.id), ...gates.map(gate => gate.question.id)]);
  const others = row.waits.filter(line => !named.has(line.replace(/^after /, "")));
  const more = row.moreWaits ?? 0;
  const held = age(focus?.since), noted = age(focus?.note?.at);
  return <section data-askerdo-pane={row.id} aria-label={"About " + row.id + ", " + row.name}
    className={"space-y-3 text-xs leading-relaxed " + (side ? "rounded-xl border border-border bg-card p-3.5" : "me-1 mb-2 rounded-lg bg-foreground/[.045] p-2.5")}>
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1 space-y-1">
        {trail && <button type="button" onClick={back} className={quiet + " -ms-1.5 max-w-full " + violet}>
          <ArrowLeft aria-hidden="true" className="size-3.5 shrink-0" /><span className="truncate">Back to <bdi>{trail.name}</bdi></span></button>}
        {side && <h4 className="text-sm leading-snug font-semibold wrap-anywhere"><bdi>{row.name}</bdi> <span className="font-mono text-xs font-normal text-muted-foreground">{row.id}</span></h4>}
        <p className="flex flex-wrap items-center gap-1.5">
          <span className={"rounded px-1.5 py-0.5 font-medium " + stateColors[state.tone].badge}>{state.words}</span>
          {row.review && <span className={"rounded px-1.5 py-0.5 " + stateColors.review.badge}>Review</span>}
          {row.look && <span className={"rounded px-1.5 py-0.5 " + sky.badge}>Visual check</span>}
          {focus?.priority === "high" && <span className={"rounded px-1.5 py-0.5 " + stateColors.needsYou.badge}>High priority</span>}
          {held && <span className={muted}>In hand for {held}</span>}
        </p>
      </div>
      {side && <Tooltip text="Close"><button type="button" aria-label="Close task" onClick={close} className={quiet + " px-1"}><X className="size-3.5" /></button></Tooltip>}
    </div>
    {focus?.intent && <p className="wrap-anywhere"><bdi>{focus.intent}</bdi></p>}
    {gates.map(({ question, decision }) => <div key={question.id} data-askerdo-gate={question.id} className="space-y-1.5 rounded-lg border border-amber-500/35 bg-amber-500/[.07] p-2.5">
      <p className={"flex items-baseline gap-1.5 font-medium " + stateColors.needsYou.ink}><bdi className="min-w-0 flex-1 wrap-anywhere">{question.name}</bdi>
        <span className="shrink-0 font-mono text-xs font-normal">{question.id}</span></p>
      {decision.detail && <p className="wrap-anywhere"><bdi>{decision.detail.ask}</bdi></p>}
      <div className="flex flex-wrap items-center gap-2">
        {answer && <button type="button" onClick={() => answer(question.id)} aria-label={"Answer " + question.id}
          className="min-h-7 rounded-md bg-amber-500 px-2.5 font-semibold text-[#1c1200] hover:bg-amber-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Answer</button>}
        {decision.detail && (decision.detail.why || decision.detail.steps.length > 0 || decision.detail.where) && <details className="min-w-0 open:basis-full">
          <summary className={quiet + " list-none [&::-webkit-details-marker]:hidden"}>What it covers<ChevronRight aria-hidden="true" className="size-3" /></summary>
          <div className="mt-1 space-y-2"><ReviewSteps kind={decision.kind} detail={decision.detail} checklist={false} /></div>
        </details>}
      </div>
    </div>)}
    <Steps running={row.state === "running"} work={work} steps={stepsOf(track, row.id)} />
    {(before.length > 0 || others.length > 0) && <Part title="Waits for" note={before.length + others.length + more > 1 ? before.length + others.length + more : undefined}>
      {before.map(task => <TaskJump key={task.id} row={task} mark={markOf(task)} label="Go to" press={select} />)}
      {others.map((line, i) => <p key={i} className={"px-1.5 wrap-anywhere " + muted}>Starts <bdi>{line}</bdi></p>)}
      {more > 0 && <p className={"px-1.5 " + muted}>and {more} more on the board</p>}
    </Part>}
    {after.length > 0 ? <Part title="Lets start" note={after.length > 1 ? after.length : undefined}>
      <div className={after.length > 8 ? "max-h-60 overflow-y-auto" : ""}>
        {after.map(task => <TaskJump key={task.id} row={task} mark={markOf(task)} label="Go to" press={select} />)}</div>
      {partial && <p className={"px-1.5 " + muted}>There may be more. Not every link could be checked.</p>}
    </Part> : !partial && <p className={muted}>Nothing else on this track waits for it.</p>}
    {focus?.note?.text && <Part title="Latest note" note={noted && noted + " ago"}>
      <p className="flex gap-2 whitespace-pre-line wrap-anywhere"><NotebookPen aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" /><bdi>{focus.note.text}</bdi></p></Part>}
    {!!work?.workers.length && <Part title="Working on it">
      {work.workers.map((worker, i) => <p key={i} className="flex justify-between gap-2 px-1.5"><bdi className="truncate">{worker.kind === "self" ? "This track's thread" : worker.name || "An agent"}</bdi>
        <span className={"shrink-0 tabular-nums " + muted}>{worker.ran}</span></p>)}</Part>}
    {(commit || page.open) && <div className="flex flex-wrap items-center gap-x-1 border-t border-foreground/10 pt-1.5 text-xs">
      {commit && <Tooltip text="The newest commit linked to this task"><span tabIndex={0} className="me-auto inline-flex items-center gap-1 rounded px-1 font-mono text-muted-foreground focus-visible:outline-2">
        <GitCommitHorizontal aria-hidden="true" className="size-3.5" />{commit}</span></Tooltip>}
      {page.open && <><button type="button" className={quiet} onClick={() => void page.open!({ id: row.id })}>Board page<ArrowUpRight aria-hidden="true" className="size-3" /></button>
        <Tooltip text="The settings that apply to this task, and where each is set"><button type="button" className={quiet} aria-label={"Settings for " + row.id}
          onClick={() => void page.open!({ path: "/settings/map?focus=" + row.id })}><SlidersHorizontal aria-hidden="true" className="size-3.5" />Settings</button></Tooltip></>}
      <span role="status" className={stateColors.needsYou.ink}>{page.state === "opening" ? "Opening" : page.state === "failed" ? "The board did not answer. Press again to retry." : ""}</span>
    </div>}
  </section>;
}
