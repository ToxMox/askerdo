import { ArrowRight, Check, ChevronDown, Circle, CircleDot, Minus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { needsUser, type Agent } from "./agents";
import { amberButton } from "./AgentRow";
import type { Panel } from "./desktop";
import { readTaskFold, writeTaskFold } from "./folds";
import { age, clock, percent } from "./format";
import { Tooltip } from "./HoverCard";
import { laterSteps, liveSteps, onTask, onTaskWords, pastSteps, stepsOf, type OnTask } from "./onTask";
import type { Gate } from "./questionDesk";
import { RecordNumber, WithNumbers } from "./RecordLink";
import { Meter } from "./SharedParts";
import { stateColors } from "./stateColors";
import { focusRing, muted } from "./styles";
import { TaskDetails } from "./TrackCards";

type Track = Panel["track"];
type Work = NonNullable<Track["work"]>[number];
const link = "rounded px-1 py-0.5 -mx-1 underline decoration-foreground/30 underline-offset-2 hover:decoration-current pointer-coarse:min-h-11 " + focusRing;

// One small block per step, or a bar once there are too many to tell apart.
function Steps({ work, done, total }: { work: Work; done: number; total: number }) {
  const steps = liveSteps(work);
  if (total > 12 || steps.length !== total) return <span className="block w-16 shrink-0"><Meter value={percent(done, total)} tone="done" /></span>;
  return <span aria-hidden="true" className="flex shrink-0 gap-0.5">{steps.map(({ n, state }) => <span key={n}
    className={"h-1.5 w-2 rounded-[2px] " + (state === "current" ? stateColors.running.dot : state === "open" ? "bg-foreground/15" : stateColors.done.dot)} />)}</span>;
}

function Checklist({ work }: { work: Work }) {
  const [all, setAll] = useState(false);
  const done = work.checks.filter(c => c.state === "done" || c.state === "struck");
  const shown = all ? work.checks : work.checks.filter(c => c.state === "current" || c.state === "open");
  const later = laterSteps(work);
  return <ol className="space-y-1">
    {done.length + work.start > 0 && <li className="flex items-start gap-2">
      <Check aria-hidden="true" className={"mt-px size-3.5 shrink-0 " + stateColors.done.ink} />
      {done.length ? <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={link + " " + muted}>
        {pastSteps(work)}</button> : <span className={muted}>{work.start} earlier steps done</span>}
    </li>}
    {shown.map(({ n, state, text }) => <li key={n} aria-current={state === "current" ? "step" : undefined} className="flex items-start gap-2">
      {state === "current" ? <CircleDot aria-hidden="true" className={"mt-px size-3.5 shrink-0 " + stateColors.running.ink} /> :
        state === "done" ? <Check aria-hidden="true" className={"mt-px size-3.5 shrink-0 " + stateColors.done.ink} /> :
        state === "struck" ? <Minus aria-hidden="true" className={"mt-px size-3.5 shrink-0 " + muted} /> :
        <Circle aria-hidden="true" className={"mt-px size-3.5 shrink-0 opacity-50 " + muted} />}
      <bdi className={"min-w-0 flex-1 wrap-anywhere " + (state === "current" ? "font-medium" : muted) + (state === "struck" ? " line-through" : "")}><WithNumbers look="text-xs">{text}</WithNumbers></bdi>
    </li>)}
    {later > 0 && <li className={"ps-5.5 " + muted}>{later} more after these</li>}
  </ol>;
}

// Who the board has on it and T3 does not list.
function Who({ who, task }: { who: OnTask; task: string }) {
  const only = who.agents.length + Number(who.self) === 1 ? who.agents[0]?.ran : undefined;
  return <p data-askerdo-who="" className="flex items-baseline gap-1.5"><bdi className="min-w-0 truncate">{onTaskWords(who, task)}</bdi>
    {only && <span className={"shrink-0 tabular-nums " + muted}>for {only}</span>}</p>;
}

// A task and everyone on it. Its only agent shares the card's lines. Several get a row each under it.
export function TaskCard({ task, track, scope, gates, crew, others, sole, rows, main, answer, show }: {
  task: { id: string; name: string; unconfirmed?: boolean }; track: Track | undefined; scope: string | undefined; gates: readonly Gate[];
  crew: readonly Agent[]; others: OnTask["agents"];
  // Its only agent's row, drawn around the task's own lines.
  sole: ((top: ReactNode, step: ReactNode) => ReactNode) | undefined; rows: ReactNode;
  // The main thread's mark, where the main thread works on it.
  main: ReactNode; answer: (id: string) => void; show: () => void;
}) {
  const fold = track?.id ?? "";
  const [open, setOpen] = useState(() => readTaskFold(scope, fold, task.id, "work"));
  const work = track?.work?.find(row => row.id === task.id);
  const focus = track?.focus?.id === task.id ? track.focus : undefined;
  // The steps and waits are drawn above.
  const { steps: _, ...rest } = focus ?? {}, about = focus && { ...rest, id: focus.id, since: focus.since, waits: [] };
  const now = work?.checks.find(c => c.state === "current");
  const { done, total } = (track && stepsOf(track, task.id)) ?? { done: 0, total: 0 };
  const gate = gates.find(q => q.blocking) ?? gates[0];
  const self = !!(track && onTask(track, task.id)?.self);
  const selfRan = track?.work?.find(row => row.id === task.id)?.workers.find(w => w.kind === "self")?.ran;
  function toggle() {
    setOpen(!open);
    writeTaskFold(scope, fold, task.id, "work", !open);
  }
  const body = "askerdo-task-" + task.id;
  const head = <button type="button" aria-expanded={open} aria-controls={body} onClick={toggle} data-askerdo-task-toggle=""
    className={"flex w-full min-w-0 flex-wrap items-center gap-x-2 rounded-md text-start pointer-coarse:min-h-11 " + focusRing}>
    <Tooltip text={task.name + ", " + task.id}><span className={"flex min-w-0 flex-[1_1_10rem] items-baseline gap-1.5 text-[0.8125rem] leading-snug font-semibold"}>
      <bdi className={"min-w-0 " + (open ? "wrap-anywhere" : "truncate")}>{task.name}</bdi>{task.name !== task.id && <RecordNumber id={task.id} within />}</span></Tooltip>
    <span className="ms-auto flex shrink-0 items-center gap-1.5">
      {work && total > 0 && <Steps work={work} done={done} total={total} />}
      {total > 0 && <span data-askerdo-task-count="" className={"text-xs tabular-nums whitespace-nowrap " + muted}>{done} of {total}</span>}
      <ChevronDown aria-hidden="true" className={"size-3.5 shrink-0 motion-safe:transition-transform " + muted + (open ? " rotate-180" : "")} />
    </span>
  </button>;
  const asks = gate ? <div className="flex items-start gap-2 py-0.5">
    <bdi className={"line-clamp-3 min-w-0 flex-1 font-medium wrap-anywhere " + stateColors.needsYou.ink}>{gate.ask}</bdi>
    <button type="button" className={amberButton} aria-label={"Answer " + gate.name} onClick={() => answer(gate.id)}>Answer</button>
  </div> : task.unconfirmed ? <p className={stateColors.needsYou.ink}>No recent report. It may have stopped.</p> :
    focus?.waits.length ? <p className={"line-clamp-2 " + stateColors.needsYou.ink}><bdi><WithNumbers within>{"Waits " + focus.waits.join(", ")}</WithNumbers></bdi></p> : null;
  const more = gates.length > 1 && <p className={"pt-0.5 " + muted}>and {gates.length - 1} more {gates.length === 2 ? "question" : "questions"}</p>;
  const step = !open && now ? <><span className={muted}>Step {(work?.start ?? 0) + liveSteps(work!).indexOf(now) + 1}: </span><bdi><WithNumbers within tabIndex={-1} look="text-xs">{now.text}</WithNumbers></bdi></> : undefined;
  const state = step ?? (open ? null : total > 0 && done === total ? <span className={stateColors.done.ink}>Every step is done.</span> :
    !total && !work?.checks.length && !crew.length ? <span className={muted}>No steps listed.</span> : null);
  const alone = self ? selfRan ? "This thread, " + selfRan : "This thread" : undefined;
  const details = open && <div id={body} className="space-y-2.5 pt-1.5">
    {!!work?.checks.length && <Checklist work={work} />}
    {total > 0 && done === total && <p className={stateColors.done.ink}>Every step is done.</p>}
    {!total && !work?.checks.length && <p className={muted}>No steps listed.</p>}
    {work?.commit && <p className={muted}>Newest commit: <code className="text-foreground">{work.commit}</code>
      {age(work.commitAt) && <time dateTime={new Date(work.commitAt!).toISOString()} title={clock(work.commitAt!)}>, {age(work.commitAt)} ago</time>}</p>}
    {about && (about.intent || about.note?.text || about.priority || about.frees) &&
      <div className="border-t border-foreground/10 pt-2"><TaskDetails track={{ ...track!, focus: about }} full /></div>}
    <button type="button" onClick={show} className={link + " inline-flex items-center gap-1"}>Show it on the track<ArrowRight aria-hidden="true" className="size-3" /></button>
  </div>;
  return <article data-askerdo-task={task.id} aria-label={task.name}
    className={"rounded-lg border " + (gate || crew.some(needsUser) ? "border-amber-500/45 bg-amber-500/[.07]" : "border-foreground/10 bg-foreground/[.02]")}>
    {sole ? <>{sole(<>{head}{asks}{more}</>, gate ? undefined : step)}{(rows || details) && <div className="px-2 pb-2">{rows && <div className="border-s border-foreground/15 ps-1">{rows}</div>}{details}</div>}</> :
      <div className="px-2 py-2">
        <div className="flex min-w-0 items-start gap-2.5">{self && main}
          <div className="min-w-0 flex-1">{head}{asks}{more}
            {(state || alone || (crew.length > 0 && !rows)) && <div className="flex min-w-0 items-baseline gap-2"><span className="min-w-0 flex-1 truncate">{state}</span>
              <span className={"shrink-0 tabular-nums " + muted}>{alone ?? (crew.length > 1 ? crew.length + " agents" : crew.length && !rows ? "1 agent" : "")}</span></div>}
            {others.length > 0 && <Who who={{ self: false, agents: others }} task={task.name} />}
          </div></div>
        {rows && <div className="mt-1.5 border-s border-foreground/15 ps-1">{rows}</div>}
        {details}
      </div>}
  </article>;
}
