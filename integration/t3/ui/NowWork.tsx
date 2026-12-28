import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import { watchSize } from "./t3Parts";
import { AgentRow, agentLayout, shownContext } from "./AgentRow";
import { countWords, foldCrews, groupAgents, needsUser, splitAgents, type Agent, type Grouping } from "./agents";
import type { AgentReadings } from "./agentReadings";
import { rememberFold } from "./folds";
import { HoverCard, Tooltip } from "./HoverCard";
import { MainHead } from "./MainHead";
import { TaskCard } from "./NowTasks";
import type { Panel } from "./desktop";
import { onTask } from "./onTask";
import type { SessionData } from "./panelContext";
import type { Gate } from "./questionDesk";
import { RecordNumber } from "./RecordLink";
import { SectionHeading, StateDot } from "./SharedParts";
import { stateColors } from "./stateColors";
import { agentTitle } from "./threadPanel";
import { focusRing, muted } from "./styles";
import { span, tokens, useMinute } from "./useAgentFacts";
import type { AgentLinks } from "./useAgentTasks";
import { WorkerDepth } from "./WorkerCards";

export function useWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // A hidden view measures nothing. Keep the last real width.
    const measure = () => { if (el.clientWidth) setWidth(el.clientWidth); };
    measure();
    return watchSize(el, measure);
  }, [ref]);
  return width;
}

const quiet = "inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 hover:bg-foreground/5 pointer-coarse:min-h-11 " + focusRing;
const groupings: [Grouping, string, string][] = [["task", "Task", "Group by the task they work on"], ["machine", "Machine", "Group by where they run"], ["flat", "List", "One plain list"]];

const share = (agent: Agent, readings: AgentReadings | undefined, links: AgentLinks) => {
  const { used, limit } = shownContext(readings?.get(agent), links.measured(agent)) ?? {};
  return used !== undefined && limit ? Math.min(100, Math.round(used / limit * 100)) : undefined;
};
const highest = (agents: readonly Agent[], readings: AgentReadings | undefined, links: AgentLinks) =>
  Math.max(0, ...agents.filter(a => a.active).map(a => share(a, readings, links) ?? 0));

type Track = Panel["track"];
type Unlisted = AgentLinks["unlisted"][number];

// An agent the board or the ledger has and T3 does not list here.
function UnlistedRow({ worker, task }: { worker: Unlisted; task: string | undefined }) {
  const late = worker.guard === "soft" || worker.guard === "hard";
  return <HoverCard card={<div className="p-3.5"><WorkerDepth worker={worker} /></div>}>
    <div tabIndex={0} className={"flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-foreground/5 " + focusRing}>
      <StateDot state="running" /><bdi className="min-w-0 truncate text-[0.8125rem] font-semibold">{worker.name}</bdi>{task && <RecordNumber id={task} within />}
      <span className={"ms-auto shrink-0 tabular-nums " + (late ? stateColors.needsYou.ink : muted)}>
        {[late ? "should wrap up" : "", worker.tokens != null ? tokens(worker.tokens) + " tokens" : ""].filter(Boolean).join(", ")}</span>
    </div></HoverCard>;
}

// Everything at work, once: a card for each task with its agents on it, then the agents with no task.
// Grouped by machine or as a list, the agents stand apart and the cards keep the tasks alone.
// compact: the same cards in the band's hover card, which leaves the groupings and the finished agents to the panel.
export function WorkSection({ session, track, links, scope, gating, answer, show, compact = false, children }: {
  session: Pick<SessionData, "logo" | "context" | "roster" | "agents" | "onAgents">; compact?: boolean; track: Track | undefined; links: AgentLinks; scope: string | undefined;
  gating: (task: string) => readonly Gate[]; answer: (id: string) => void; show: (task: string) => void;
  // What the section says of a thread with no task in hand.
  children?: ReactNode;
}) {
  const { roster, agents: count, onAgents } = session, list = roster?.list ?? [], { readings, actions } = roster ?? {};
  const area = useRef<HTMLDivElement>(null);
  const width = useWidth(area), layout = compact ? width && width < 320 ? "narrow" : "two" : agentLayout(width), wide = layout === "one", inCard = compact ? layout : wide ? "two" : agentLayout(width - 24);
  const [chosen, choose] = useState<Grouping>("task");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [shown, show20] = useState(10);
  const now = useMinute();
  const { live, finished } = splitAgents(list, now);
  // Two agents need no other order, and the choice is not offered for them.
  const by = compact || live.length < 3 ? "task" : chosen;
  const taskOf = links.task, inHand = track?.inHand ?? [];
  const groups = groupAgents(live, by, taskOf, inHand.map(task => task.id));
  const running = live.filter(a => a.active);
  const longest = Math.min(...running.map(a => a.started ?? Infinity)), deepest = highest(running, readings, links);
  const crewOf = (task: string) => by === "task" ? groups.find(group => group.key === task)?.agents ?? [] : live.filter(a => taskOf(a)?.id === task);
  const waits = (task: string) => gating(task).length > 0 || crewOf(task).some(needsUser);
  // A task only its agent works on may be missing from the tasks in hand.
  const tasks = [...inHand, ...groups.filter(group => by === "task" && group.key && !inHand.some(task => task.id === group.key))
    .map(group => ({ id: group.key, name: group.title ?? group.key, unconfirmed: false }))];
  const cards = [...tasks.filter(task => waits(task.id)), ...tasks.filter(task => !waits(task.id))];
  const carded = new Set(cards.map(task => task.id));
  const waiting = inHand.filter(task => gating(task.id).length).length + live.filter(a => needsUser(a) && !gating(taskOf(a)?.id ?? "").length).length;
  const lost = inHand.filter(task => task.unconfirmed).length;
  function toggle(key: string) {
    const next = new Set(open);
    if (!next.delete(key)) next.add(key);
    setOpen(next);
  }
  const row = (agent: Agent, facts: Partial<ComponentProps<typeof AgentRow>>) => {
    const task = taskOf(agent);
    return <AgentRow key={agent.id()} agent={agent} actions={actions} readings={readings} layout={layout} task={task}
      held={task && gating(task.id)[0]?.name} measured={links.measured(agent)} {...facts} />;
  };
  const lines = (agents: readonly Agent[], key: string, facts: Partial<ComponentProps<typeof AgentRow>>, skip?: Agent) => {
    const base = agents[0]?.depth ?? 0;
    // Each group folds by itself.
    const own = key + "/", mine = new Set([...open].flatMap(line => line.startsWith(own) ? [line.slice(own.length)] : []));
    return foldCrews(agents, mine).filter(line => !line.agent || line.agent !== skip).map(line => {
      if (line.agent) return row(line.agent, { ...facts, depth: Math.max(0, line.agent.depth - base) });
      const shut = !mine.has(line.key), peak = highest(line.rest, readings, links);
      return <div key={"rest" + key + line.key} role="listitem" style={{ paddingInlineStart: 8 + Math.min(line.depth - base, 4) * 14 }}>
        <button type="button" aria-expanded={!shut} data-askerdo-crew="" onClick={() => toggle(own + line.key)} className={quiet + " w-full text-start " + muted}>
          <ChevronRight aria-hidden="true" className={"size-3.5 shrink-0" + (shut ? "" : " -rotate-90")} />
          {shut ? <span>{line.rest.length} more{line.rest.every(a => a.active) ? " running" : ": " + countWords(line.rest)}{peak > 0 && ", fullest " + peak + "%"}</span> : "Show fewer"}</button></div>;
    });
  };
  const main = <MainHead logo={session.logo} context={session.context} agents={live} readings={readings} />;
  const card = (task: typeof tasks[number]) => {
    const crew = crewOf(task.id), extra = links.unlisted.filter(worker => links.taskOf(worker) === task.id);
    const self = track?.work?.find(work => work.id === task.id)?.workers.some(worker => worker.kind === "self");
    // Agents the board names on it and T3 does not list, such as those of a PC this window is not connected to.
    const named = track ? onTask(track, task.id)?.agents ?? [] : [], spare = named.length - crew.length - extra.length;
    const others = spare > 0 ? named.filter(a => !crew.some(b => agentTitle(b.name).title === agentTitle(a.name).title)).slice(0, spare) : [];
    const apart = by !== "task";
    const only = !apart && !self && !extra.length && !others.length && crew.length > 0 && crew.filter(a => a.depth <= crew[0]!.depth).length === 1 ? crew[0] : undefined;
    const rest = [...lines(apart ? [] : crew, task.id, { headed: true, layout: inCard }, only), ...extra.map((worker, i) => <UnlistedRow key={"unlisted" + i} worker={worker} task={undefined} />)];
    return <TaskCard key={task.id} task={task} track={track} scope={scope} gates={gating(task.id)} crew={crew} others={others} main={main} answer={answer} show={() => show(task.id)}
      sole={only && ((top, step) => row(only, { headed: true, layout: inCard, depth: 0, top, step }))}
      rows={rest.length > 0 && <div role="list" aria-label={"Agents on " + task.name}>{rest}</div>} />;
  };
  const total = running.length + links.unlisted.length, others = links.unlisted.filter(worker => !carded.has(links.taskOf(worker) ?? ""));
  const loose = by === "task" ? groups.filter(group => !group.key) : groups;
  const nothing = !total && !live.length;
  return <section data-askerdo-section={compact ? undefined : "agents"} aria-label="Working on" tabIndex={-1} className="space-y-1.5 outline-none">
    <SectionHeading title="Working on" note={<span className="inline-flex flex-wrap items-center justify-end gap-x-2 text-xs tabular-nums">
      {waiting > 0 && <span className={"font-medium " + stateColors.needsYou.ink}>{waiting} {waiting === 1 ? "waits" : "wait"} on you</span>}
      {lost > 0 && <span className={stateColors.needsYou.ink}>{lost} not confirmed</span>}
      {total > 0 && <Tooltip text={[running.length && Number.isFinite(longest) && "Longest has run " + span(Date.now() - longest), deepest && "The fullest has used " + deepest + "% of its context"].filter(Boolean).join(". ") || "Running now"}>
        <span tabIndex={0} className={"rounded " + muted + " " + focusRing}>{total} {total === 1 ? "agent" : "agents"}{deepest > 0 && ", fullest " + deepest + "%"}</span></Tooltip>}
      {onAgents && !compact && list.length > 0 && <Tooltip text="Open T3's own agent list"><button type="button" aria-label="Open T3's own agent list" onClick={onAgents}
        className={"rounded p-1 hover:bg-foreground/10 pointer-coarse:p-3 " + muted + " " + focusRing}><ExternalLink aria-hidden="true" className="size-3" /></button></Tooltip>}
    </span>} />
    <div ref={area} className="space-y-1.5">
      {live.length > 2 && !compact && <div role="group" aria-label="Group agents" className="flex gap-0.5">
        {groupings.map(([key, word, hint]) => <Tooltip key={key} text={hint}><button type="button" aria-pressed={by === key} onClick={() => choose(key)}
          className={"rounded-md px-2 py-0.5 text-xs hover:bg-foreground/5 aria-pressed:bg-foreground/10 aria-pressed:font-medium aria-pressed:text-foreground pointer-coarse:min-h-11 " + muted + " " + focusRing}>{word}</button></Tooltip>)}
      </div>}
      {!inHand.length && children}
      {nothing && !!count && <p className={muted}>{count + (count === 1 ? " agent is" : " agents are") + " running. T3 has not listed " + (count === 1 ? "it" : "them") + " yet."}</p>}
      {cards.length > 0 && <div className={wide ? "grid grid-cols-2 items-start gap-1.5" : "space-y-1.5"}>{cards.map(card)}</div>}
      {loose.map(group => {
        const title = by === "flat" || (by === "task" && !cards.length) ? undefined : group.title;
        return <div key={by + group.key}>
          {title && <h4 className="flex items-baseline gap-2 pt-1 pb-1 text-xs font-semibold"><bdi className="min-w-0 truncate">{title}</bdi>
            <span className={"shrink-0 text-xs font-normal " + muted}>{countWords(group.agents)}</span></h4>}
          <div role="list" aria-label={title ?? "Agents"} className="rounded-lg border border-foreground/10 bg-foreground/[.02]">{lines(group.agents, by + group.key, {})}</div>
        </div>;
      })}
      {others.map((worker, i) => <UnlistedRow key={i} worker={worker} task={links.taskOf(worker)} />)}
      {finished.length > 0 && !compact && <details ref={rememberFold("agents-finished")} data-askerdo-agents-finished="" className="group/done">
        <summary className={quiet + " w-full cursor-pointer list-none [&::-webkit-details-marker]:hidden " + muted}>
          <ChevronDown aria-hidden="true" className="size-3.5 -rotate-90 group-open/done:rotate-0" />{countWords(finished) || finished.length + " finished"}</summary>
        <div role="list" aria-label="Finished agents" className="-mx-2">
          {finished.slice(0, shown).map(agent => row(agent, { readings: undefined, depth: 0, held: undefined }))}
        </div>
        {finished.length > shown && <button type="button" onClick={() => show20(shown + 20)} className={quiet + " " + muted}>Show {Math.min(20, finished.length - shown)} more</button>}
      </details>}
    </div>
  </section>;
}
