import { ArrowRight, Check, ChevronDown, Circle, CircleDot, Minus } from "lucide-react";
import { useState } from "react";
import type { Agent } from "./agents";
import type { AgentReadings } from "./agentReadings";
import { amberButton } from "./AgentRow";
import type { Panel } from "./desktop";
import { readTaskFold, writeTaskFold } from "./folds";
import { age, clock, percent } from "./format";
import { Tooltip } from "./HoverCard";
import { laterSteps, liveSteps, onTask, onTaskWords, pastSteps, stepsOf, type OnTask } from "./onTask";
import type { Gate } from "./questionDesk";
import { Meter, RecordId } from "./SharedParts";
import { stateColors } from "./stateColors";
import { focusRing, muted } from "./styles";
import { TaskDetails } from "./TrackCards";
import { span, useAgentReading, useSecond } from "./useAgentFacts";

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

// The newest thing any of its agents did.
function Latest({ agent, readings }: { agent: Agent; readings: AgentReadings | undefined }) {
  const reading = useAgentReading(readings, agent), now = useSecond();
  const last = reading?.calling ? now : reading?.last ?? agent.updated;
  return <p className={"truncate " + muted}>Latest: <bdi className="text-foreground">{agent.doing}</bdi>, {agent.name}
    {last !== undefined && (now - last < 2000 ? ", just now" : ", " + span(now - last) + " ago")}</p>;
}

// Who is on it, once: a press on an agent goes to its row in the Agents section, which says how it is doing.
function Who({ who, task, listed, jump }: { who: OnTask | undefined; task: string; listed: number; jump: () => void }) {
  if (!who && !listed) return null;
  const words = who ? onTaskWords(who, task) : listed + (listed === 1 ? " agent" : " agents");
  const only = who && who.agents.length + Number(who.self) === 1 ? who.agents[0]?.ran : undefined;
  const line = <><bdi className="min-w-0 truncate">{words}</bdi>{only && <span className={"shrink-0 tabular-nums " + muted}>for {only}</span>}</>;
  return listed ? <Tooltip text="Show the agent's row below"><button type="button" data-askerdo-who="" onClick={jump} className={link + " flex max-w-full items-baseline gap-1.5"}>{line}</button></Tooltip> :
    <p data-askerdo-who="" className="flex items-baseline gap-1.5">{line}</p>;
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
      <bdi className={"min-w-0 flex-1 wrap-anywhere " + (state === "current" ? "font-medium" : muted) + (state === "struck" ? " line-through" : "")}>{text}</bdi>
    </li>)}
    {later > 0 && <li className={"ps-5.5 " + muted}>{later} more after these</li>}
  </ol>;
}

export function TaskCard({ task, track, scope, gates, agents, readings, answer, jump, show }: {
  task: NonNullable<Track["inHand"]>[number]; track: Track; scope: string | undefined; gates: readonly Gate[];
  agents: readonly Agent[]; readings: AgentReadings | undefined;
  answer: (id: string) => void; jump: () => void; show: () => void;
}) {
  const [open, setOpen] = useState(() => readTaskFold(scope, track.id, task.id, "work"));
  const work = track.work?.find(row => row.id === task.id);
  const focus = track.focus?.id === task.id ? track.focus : undefined;
  // The steps and waits are drawn above.
  const { steps: _, ...rest } = focus ?? {}, about = focus && { ...rest, id: focus.id, since: focus.since, waits: [] };
  const now = work?.checks.find(c => c.state === "current");
  const { done, total } = stepsOf(track, task.id) ?? { done: 0, total: 0 };
  const running = agents.filter(a => a.active);
  const gate = gates.find(q => q.blocking) ?? gates[0];
  const latest = [...running].sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0))[0];
  function toggle() {
    setOpen(!open);
    writeTaskFold(scope, track.id, task.id, "work", !open);
  }
  const body = "askerdo-task-" + task.id;
  return <article data-askerdo-task={task.id} aria-label={task.name}
    className={"@container/task rounded-lg border " + (gate ? "border-amber-500/45 bg-amber-500/[.07]" : "border-border bg-card")}>
    <div className="flex items-start gap-1.5 px-2.5 pt-2 @max-[21rem]/task:flex-wrap">
      <button type="button" aria-expanded={open} aria-controls={body} onClick={toggle} data-askerdo-task-toggle=""
        className={"flex min-w-0 flex-1 items-start gap-1.5 rounded-md text-start @max-[21rem]/task:basis-full pointer-coarse:min-h-11 " + focusRing}>
        <ChevronDown aria-hidden="true" className={"mt-0.5 size-3.5 shrink-0 motion-safe:transition-transform " + muted + (open ? "" : " -rotate-90")} />
        <Tooltip text={task.name + ", " + task.id}><span className={"min-w-0 text-[0.8125rem] leading-snug font-semibold " + (open ? "wrap-anywhere" : "line-clamp-2")}><bdi>{task.name}</bdi>{" "}<RecordId>{task.id}</RecordId></span></Tooltip>
      </button>
      <span className="mt-px flex shrink-0 items-center gap-1.5 @max-[21rem]/task:ps-5">
        {work && total > 0 && <Steps work={work} done={done} total={total} />}
        {total > 0 && <span className={"tabular-nums whitespace-nowrap " + muted}>{done} of {total}</span>}
      </span>
    </div>
    <div className="px-2.5 pt-1 pb-2 ps-[30px]">
      <Who who={onTask(track, task.id)} task={task.name} listed={running.length} jump={jump} />
      {gate ? <div className="flex items-start gap-2">
        <bdi className="line-clamp-3 min-w-0 flex-1 wrap-anywhere">{gate.ask}</bdi>
        <button type="button" className={amberButton} aria-label={"Answer " + gate.name} onClick={() => answer(gate.id)}>Answer</button>
      </div> : task.unconfirmed ? <p className={stateColors.needsYou.ink}>No recent report. It may have stopped.</p> :
        focus?.waits.length ? <p className={"line-clamp-2 " + stateColors.needsYou.ink}><bdi>Waits {focus.waits.join(", ")}</bdi></p> :
        open ? null : now ? <p className={"truncate " + muted}>Now: <bdi className="text-foreground">{now.text}</bdi></p> :
        total > 0 && done === total ? <p className={stateColors.done.ink}>Every step is done.</p> :
        !total && !work?.checks.length ? <p className={muted}>No steps listed.</p> : null}
      {gates.length > 1 && <p className={"pt-0.5 " + muted}>and {gates.length - 1} more {gates.length === 2 ? "question" : "questions"}</p>}
      {open && <div id={body} className="space-y-2.5 pt-1.5">
        {!!work?.checks.length && <Checklist work={work} />}
        {total > 0 && done === total && <p className={stateColors.done.ink}>Every step is done.</p>}
        {latest && <Latest agent={latest} readings={readings} />}
        {work?.commit && <p className={muted}>Newest commit: <code className="text-foreground">{work.commit}</code>
          {age(work.commitAt) && <time dateTime={new Date(work.commitAt!).toISOString()} title={clock(work.commitAt!)}>, {age(work.commitAt)} ago</time>}</p>}
        {about && (about.intent || about.note?.text || about.priority || about.frees) &&
          <div className="border-t border-foreground/10 pt-2"><TaskDetails track={{ ...track, focus: about }} full /></div>}
        <button type="button" onClick={show} className={link + " inline-flex items-center gap-1"}>Show it on the track<ArrowRight aria-hidden="true" className="size-3" /></button>
      </div>}
    </div>
  </article>;
}
