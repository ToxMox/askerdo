import { ArrowRight, Check, ChevronRight, CircleDot, Eye, Hand, LoaderCircle, Pencil, Terminal, Wrench } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { WriteButton } from "./Away";
import type { BackgroundRow, StepRow } from "./agents";
import type { Panel } from "./desktop";
import { age, percent } from "./format";
import { Tooltip } from "./HoverCard";
import { primary } from "./palette";
import type { ProjectData, SessionData } from "./panelContext";
import type { ProjectCall } from "./project";
import { RecordLink, useBoardPage, WithNumbers } from "./RecordLink";
import { PlanNotice } from "./SessionCards";
import { Meter, SectionHeading, StateDot } from "./SharedParts";
import { stateColors } from "./stateColors";
import { focusRing, icon, muted } from "./styles";
import { span, useSecond } from "./useAgentFacts";

export const button = "inline-flex min-h-7 shrink-0 items-center justify-center gap-1.5 rounded-md border border-foreground/15 px-2.5 py-0.5 font-medium hover:bg-foreground/5 " +
  "disabled:opacity-60 aria-disabled:opacity-60 pointer-coarse:min-h-11 " + focusRing;
const strong = "inline-flex min-h-7 shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 py-0.5 font-medium disabled:opacity-60 pointer-coarse:min-h-11 " + primary + " " + focusRing;
const more = "inline-flex items-center gap-1 rounded-md px-1 py-0.5 hover:bg-foreground/5 pointer-coarse:min-h-11 " + muted + " " + focusRing;

export function Section({ title, name, note, children }: { title: string; name: string; note?: ReactNode; children: ReactNode }) {
  return <section data-askerdo-section={name} aria-label={title} tabIndex={-1} className="space-y-1.5 outline-none">
    <SectionHeading title={title} note={note != null ? <span className={"text-xs tabular-nums " + muted}>{note}</span> : undefined} />{children}</section>;
}

const sentence = (text: string) => text.replace(/^[a-z]+(?=[ ,])/, word => word[0]!.toUpperCase() + word.slice(1)) + (/[.!?]$/.test(text) ? "" : ".");

// Something the user alone can close. A choice that cannot be taken back asks once more.
export function CallRow({ call, project, open }: { call: ProjectCall; project: ProjectData; open: ReturnType<typeof useBoardPage>["open"] }) {
  const [sure, ask] = useState<ProjectCall["choices"][number]>();
  const [state, setState] = useState<{ busy?: string; note?: string; problem?: boolean }>({});
  // The second click of a double click never confirms.
  const busy = useRef(false), asked = useRef(0);
  async function choose(choice: ProjectCall["choices"][number], confirmed: boolean) {
    if (busy.current) return;
    if (choice.path) { void open?.({ path: choice.path }); return; }
    if (choice.confirm && !confirmed) { asked.current = Date.now(); ask(choice); setState({}); return; }
    busy.current = true;
    ask(undefined);
    setState({ busy: choice.label });
    try {
      const saved = await project.client.choose(choice, choice.confirm);
      setState(saved.status === "saved" ? { note: choice.label + ": saved." } : { note: "It changed before your press arrived. Nothing was saved.", problem: true });
    } catch { setState({ note: "The board did not confirm it. Check it before you press again.", problem: true }); }
    busy.current = false;
    void project.refresh().catch(() => {});
  }
  const why = call.why?.trim(), since = call.since !== undefined && age(call.since);
  const choices = call.choices.filter(choice => choice.ticket || open);
  return <li data-askerdo-call={call.id} className="space-y-1.5 rounded-lg border border-amber-500/45 bg-amber-500/[.07] px-2.5 py-2"
    onKeyDown={event => { if (event.key === "Escape" && sure) { event.preventDefault(); event.stopPropagation(); ask(undefined); } }}>
    <p className="wrap-anywhere"><bdi className="font-medium">{call.text}</bdi></p>
    {(why || since) && <p className={"wrap-anywhere " + muted}>{why && <bdi>{sentence(why)}</bdi>}{since && <span>{why ? " " : ""}{call.kind === "scrub" ? "Removed " : "Asked "}{since} ago.</span>}</p>}
    {sure ? <div className="flex flex-wrap items-center gap-1.5">
      <span className="min-w-0 flex-1 basis-40">{sure.does ? sentence(sure.does) : "This cannot be undone."}</span>
      <WriteButton autoFocus className={strong} onClick={() => { if (Date.now() - asked.current >= 400) void choose(sure, true); }}>{sure.label}</WriteButton>
      <button type="button" className={button} onClick={() => ask(undefined)}>Cancel</button>
    </div> : <div className="flex flex-wrap gap-1.5">{choices.map(choice => {
      return <WriteButton key={choice.label} tip={choice.does && sentence(choice.does)} disabled={!!state.busy} className={button} onClick={() => void choose(choice, false)}>
        {state.busy === choice.label && <LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />}{choice.label}</WriteButton>;
    })}{call.path && open && <button type="button" className={more} onClick={() => void open({ path: call.path! })}>See the change<ArrowRight aria-hidden="true" className="size-3" /></button>}</div>}
    {state.note && <p role={state.problem ? "alert" : "status"} className={state.problem ? stateColors.failed.ink : stateColors.done.ink}>{state.note}</p>}
  </li>;
}

// An agent or a background wait that goes no further without the user, in its own words. T3 has the box that answers it.
export function WaitingRow({ name, kind, words, open }: { name: string; kind: string; words?: string | undefined; open: (() => void) | undefined }) {
  return <li data-askerdo-waiting-agent="" className={(words ? "items-start" : "items-center") + " flex gap-2 rounded-lg border border-amber-500/45 bg-amber-500/[.07] px-2.5 py-2"}>
    <Hand aria-hidden="true" className={icon + (words ? " mt-0.5 " : " ") + stateColors.needsYou.ink} />
    <p className="min-w-0 flex-1 wrap-anywhere"><bdi className="font-medium">{name}</bdi> <span className={muted}>{kind}</span>
      {words && <bdi className="line-clamp-4 whitespace-pre-wrap">{words}</bdi>}</p>
    {open && <button type="button" className={button} aria-label={"Open " + name} onClick={open}>Open</button>}
  </li>;
}

export function PlanSection({ session }: { session: SessionData }) {
  const [open, setOpen] = useState(false);
  const { steps = [], signal, working } = session;
  if (!steps.length) return null;
  const done = steps.filter(s => s.status === "completed").length;
  const now = steps.find(s => s.status === "running") ?? steps.find(s => s.status === "pending");
  const stopped = signal?.previous || !working;
  return <Section title={signal?.previous ? "Last turn's plan" : "This thread's plan"} name="plan" note={<span className="inline-flex items-center gap-1.5"><span className="w-16"><Meter value={percent(done, steps.length)} tone="done" /></span>{done} of {steps.length}</span>}>
    {signal?.unfinished && <PlanNotice signal={signal} />}
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} data-askerdo-plan="" className={"flex w-full items-start gap-1.5 rounded-md px-1 py-1 text-start hover:bg-foreground/5 pointer-coarse:min-h-11 " + focusRing}>
      <ChevronRight aria-hidden="true" className={icon + " mt-px " + muted + (open ? " rotate-90" : "")} />
      {open ? <span className={muted}>Hide the steps</span> : now ? <span className="line-clamp-2 min-w-0"><span className={muted}>{now.status === "running" ? stopped ? "Last on: " : "Now: " : "Next: "}</span><bdi><WithNumbers within tabIndex={-1} look="text-xs">{now.text}</WithNumbers></bdi></span> :
        <span className={stateColors.done.ink}>Every step is done.</span>}</button>
    {open && <ol className="space-y-1 ps-1">{steps.map(step => <li key={step.id} aria-current={step.status === "running" ? "step" : undefined} className="flex items-start gap-2">
      {step.status === "completed" ? <Check role="img" aria-label="Done" className={icon + " mt-px " + stateColors.done.ink} /> :
        step.status === "running" ? <CircleDot role="img" aria-label={stopped ? "Last on" : "Now"} className={icon + " mt-px " + stateColors.running.ink} /> :
        <span className="grid size-3.5 shrink-0 place-items-center pt-1"><span className="size-1.5 rounded-full border border-foreground/40" /></span>}
      <bdi className={"min-w-0 wrap-anywhere " + (step.status === "running" ? "font-medium" : step.status === "cancelled" ? muted + " line-through" : muted)}><WithNumbers look="text-xs">{step.text}</WithNumbers></bdi></li>)}</ol>}
  </Section>;
}

const kinds = { command: [Terminal, "Command"], monitor: [Eye, "Watcher"], edit: [Pencil, "File change"], tool: [Wrench, "Tool"], other: [CircleDot, "Background work"] } as const;
function Background({ row }: { row: BackgroundRow | StepRow }) {
  const [open, setOpen] = useState(false);
  const now = useSecond();
  const [Glyph, word] = kinds[row.kind];
  const text = !!row.command && row.command !== row.name;
  const line = <>
    <Glyph role="img" aria-label={word} className={icon + " " + (row.needsUser ? stateColors.needsYou.ink : muted)} />
    <bdi className={"min-w-0 flex-1 " + (open ? "wrap-anywhere" : "truncate")}>{row.name}</bdi>
    {row.needsUser ? <span className={"shrink-0 font-medium " + stateColors.needsYou.ink}>Needs you</span> :
      row.awaited && <Tooltip text="This thread goes on when it ends."><span className={"shrink-0 " + muted}>waited on</span></Tooltip>}
    {row.started !== undefined && <span className={"shrink-0 tabular-nums " + muted}>{span(now - row.started)}</span>}
  </>;
  const shape = "flex w-full items-center gap-2 rounded-md px-1 py-1 text-start ";
  return <li>
    {text ? <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={shape + "hover:bg-foreground/5 pointer-coarse:min-h-11 " + focusRing}>{line}</button> :
      <div className={shape}>{line}</div>}
    {open && text && <pre className="mt-0.5 max-h-40 overflow-auto rounded-md bg-foreground/5 px-2 py-1.5 font-mono text-xs whitespace-pre-wrap wrap-anywhere">{row.command}</pre>}
  </li>;
}
// One line for as long as the thread works, so it keeps its place between two steps.
// T3 moves a running command aside for a message, but not while other calls wait behind it.
const long = 30_000;
export function StepSection({ session }: { session: SessionData }) {
  // T3 counts a thread that waits for its user as working.
  const step = session.activity?.step, asks = session.signal?.waiting, now = useSecond();
  if (!session.working && !session.compacting) return null;
  return <Section title="Right now" name="step" note={step?.more ? step.more + " more after it" : undefined}>
    {step && !session.compacting ? <ul><Background key={step.id()} row={step} /></ul> :
      asks && !session.compacting ? <p className={"flex items-center gap-2 px-1 py-1 " + stateColors.needsYou.ink}><Hand aria-hidden="true" className={icon} />{asks === "approval" ? "Waiting for your approval" : "Waiting for your answer"}</p> :
      <p className={"flex items-center gap-2 px-1 py-1 " + muted}><LoaderCircle aria-hidden="true" className={icon + " motion-safe:animate-spin"} />{session.compacting ? "Compacting this thread" : "Thinking or writing"}</p>}
    {!!step?.more && step.started !== undefined && !session.compacting && now - step.started > long && <p className={"px-1 " + muted}>A message you send now is read when these are done.</p>}
  </Section>;
}

export function BackgroundSection({ rows }: { rows: readonly BackgroundRow[] }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  const shown = all ? rows : rows.slice(0, 4);
  return <Section title="In the background" name="background" note={rows.length + " running"}>
    <ul>{shown.map(row => <Background key={row.id()} row={row} />)}</ul>
    {rows.length > 4 && <button type="button" className={more} onClick={() => setAll(!all)}>{all ? "Show fewer" : rows.length - 4 + " more"}</button>}
  </Section>;
}

export function ReadySection({ ready, open, all }: { ready: Panel["track"]["ready"]; open: (id: string) => void; all: () => void }) {
  if (!ready.length) return null;
  return <Section title="Next up" name="ready" note={ready.length + " ready"}>
    <ol className="space-y-0.5">{ready.slice(0, 3).map(task => <li key={task.id} className="flex min-w-0 items-center gap-2 px-1">
      <StateDot state="waiting" size="small" /><RecordLink id={task.id} name={task.name} onOpen={() => open(task.id)} /></li>)}</ol>
    {ready.length > 3 && <button type="button" className={more} onClick={all}>{ready.length - 3} more ready<ArrowRight aria-hidden="true" className="size-3" /></button>}
  </Section>;
}

export function FinishedSection({ rows }: { rows: NonNullable<Panel["track"]["finished"]> }) {
  if (!rows.length) return null;
  return <Section title="Finished since you looked" name="finished">
    <ul className="space-y-0.5">{rows.map(task => <li key={task.id} className="flex min-w-0 items-center gap-2 px-1">
      <Check aria-hidden="true" className={icon + " " + stateColors.done.ink} />
      <span className="flex min-w-0 flex-1"><RecordLink id={task.id} name={task.name} /></span>
      {task.commit && <Tooltip text="Its newest commit"><code tabIndex={0} className={"shrink-0 rounded text-xs " + muted + " " + focusRing}>{task.commit}</code></Tooltip>}
      <span className={"shrink-0 tabular-nums " + muted}>{age(task.at) ?? "now"}</span></li>)}</ul>
  </Section>;
}
