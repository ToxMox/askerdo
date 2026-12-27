import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { watchSize } from "./t3Parts";
import { AgentRow, agentLayout, shownContext } from "./AgentRow";
import { countWords, foldCrews, groupAgents, needsUser, splitAgents, type Agent, type Grouping } from "./agents";
import type { AgentReadings } from "./agentReadings";
import { rememberFold } from "./folds";
import { HoverCard, Tooltip } from "./HoverCard";
import type { Roster } from "./session";
import { RecordId, SectionHeading, StateDot } from "./SharedParts";
import { stateColors } from "./stateColors";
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

export function AgentsSection({ roster, links, count, named, held, lit, onOpenAll, tasks }: {
  roster: Roster | undefined; links: AgentLinks;
  // T3's own count, for when its list is not readable here.
  count: number | null;
  // Agents the board has on this thread's tasks that T3 lists no row for here, such as those of a PC it is not connected to.
  named: number; held: (task: string) => string | undefined;
  // The task whose agents a press asked to see.
  lit: string | undefined; onOpenAll?: (() => void) | undefined; tasks: readonly string[];
}) {
  const list = roster?.list ?? [], { readings, actions } = roster ?? {};
  const area = useRef<HTMLDivElement>(null);
  const layout = agentLayout(useWidth(area));
  const [chosen, choose] = useState<Grouping>();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [shown, show] = useState(10);
  const now = useMinute();
  const { live, finished } = splitAgents(list, now);
  const taskOf = links.task;
  const mixed = new Set(live.map(a => taskOf(a)?.id).filter(Boolean)).size;
  const by = chosen ?? (mixed > 1 || (mixed === 1 && live.some(a => !a.depth && !taskOf(a))) ? "task" : "flat");
  const groups = groupAgents(live, by, taskOf, tasks);
  const running = live.filter(a => a.active);
  const longest = Math.min(...running.map(a => a.started ?? Infinity)), deepest = highest(running, readings, links);
  const waiting = live.filter(needsUser).length;
  function toggle(key: string) {
    const next = new Set(open);
    if (!next.delete(key)) next.add(key);
    setOpen(next);
  }
  const row = (agent: Agent, headed: boolean) => {
    const task = taskOf(agent);
    const marked = lit !== undefined && task?.id === lit;
    return <div key={agent.id()} data-askerdo-agent-task={task?.id} className={marked ? "rounded-lg outline-2 outline-[#008ac7]/60 dark:outline-[#39c9ff]/60" : ""}>
      <AgentRow agent={agent} actions={actions} readings={readings} layout={layout} task={task} headed={headed}
        held={task && held(task.id)} measured={links.measured(agent)} /></div>;
  };
  const total = running.length + links.unlisted.length;
  return <section data-askerdo-section="agents" aria-label="Agents" tabIndex={-1} className="space-y-1.5 outline-none">
    <SectionHeading title="Agents" note={<span className="inline-flex flex-wrap items-center justify-end gap-x-2 text-xs tabular-nums">
      {waiting > 0 && <span className={"font-medium " + stateColors.needsYou.ink}>{waiting} {waiting === 1 ? "needs" : "need"} you</span>}
      {total > 0 && <Tooltip text={[running.length && Number.isFinite(longest) && "Longest has run " + span(Date.now() - longest), deepest && "The fullest has used " + deepest + "% of its context"].filter(Boolean).join(". ") || "Running now"}>
        <span tabIndex={0} className={"rounded " + muted + " " + focusRing}>{total} running{deepest > 0 && ", fullest " + deepest + "%"}</span></Tooltip>}
      {onOpenAll && list.length > 0 && <Tooltip text="Open T3's own agent list"><button type="button" aria-label="Open T3's own agent list" onClick={onOpenAll}
        className={"rounded p-1 hover:bg-foreground/10 pointer-coarse:p-3 " + muted + " " + focusRing}><ExternalLink aria-hidden="true" className="size-3" /></button></Tooltip>}
    </span>} />
    <div ref={area} className="space-y-1">
      {live.length > 2 && <div role="group" aria-label="Group agents" className="flex gap-0.5">
        {groupings.map(([key, word, hint]) => <Tooltip key={key} text={hint}><button type="button" aria-pressed={by === key} onClick={() => choose(key)}
          className={"rounded-md px-2 py-0.5 text-xs hover:bg-foreground/5 aria-pressed:bg-foreground/10 aria-pressed:font-medium aria-pressed:text-foreground pointer-coarse:min-h-11 " + muted + " " + focusRing}>{word}</button></Tooltip>)}
      </div>}
      {!total && !live.length && <p className={muted}>{count ? count + (count === 1 ? " agent is" : " agents are") + " running. T3 has not listed " + (count === 1 ? "it" : "them") + " yet." :
        named ? "T3 lists no agent here. The board names " + named + " on the tasks above." : "No agents are running."}</p>}
      {groups.map(group => {
        const title = by === "flat" ? undefined : group.title;
        return <div key={by + group.key}>
          {title && <h4 className="flex items-baseline gap-2 pt-1.5 pb-0.5 text-xs font-semibold"><bdi className="min-w-0 truncate">{title}</bdi>{by === "task" && group.key && <RecordId>{group.key}</RecordId>}
            <span className={"shrink-0 text-xs font-normal " + muted}>{countWords(group.agents)}</span></h4>}
          <div role="list" aria-label={title ?? "Agents"} className="-mx-2">
            {foldCrews(group.agents, open).map(line => {
              if (line.agent) return row(line.agent, by === "task" && !!title && !!group.key);
              const key = by + group.key + line.key, shut = !open.has(line.key), peak = highest(line.rest, readings, links);
              return <div key={"rest" + key} role="listitem" style={{ paddingInlineStart: 8 + Math.min(line.depth, 4) * 14 }}>
                <button type="button" aria-expanded={!shut} data-askerdo-crew="" onClick={() => toggle(line.key)} className={quiet + " w-full text-start " + muted}>
                  <ChevronRight aria-hidden="true" className={"size-3.5 shrink-0" + (shut ? "" : " -rotate-90")} />
                  {shut ? <span>{line.rest.length} more{line.rest.every(a => a.active) ? " running" : ": " + countWords(line.rest)}{peak > 0 && ", fullest " + peak + "%"}</span> : "Show fewer"}</button></div>;
            })}
          </div>
        </div>;
      })}
      {links.unlisted.map((worker, i) => <HoverCard key={i} card={<div className="p-3.5"><WorkerDepth worker={worker} /></div>}>
        <div tabIndex={0} className={"flex items-center gap-2 rounded-lg px-1.5 py-1.5 hover:bg-foreground/5 " + focusRing}>
          <StateDot state="running" /><bdi className="min-w-0 truncate text-[0.8125rem] font-semibold">{worker.name}</bdi>{links.taskOf(worker) && <RecordId>{links.taskOf(worker)!}</RecordId>}
          <span className={"ms-auto shrink-0 tabular-nums " + (worker.guard === "soft" || worker.guard === "hard" ? stateColors.needsYou.ink : muted)}>
            {[worker.guard === "soft" || worker.guard === "hard" ? "should wrap up" : "", worker.tokens != null ? tokens(worker.tokens) + " tokens" : ""].filter(Boolean).join(", ")}</span>
        </div></HoverCard>)}
      {finished.length > 0 && <details ref={rememberFold("agents-finished")} data-askerdo-agents-finished="" className="group/done">
        <summary className={quiet + " w-full cursor-pointer list-none [&::-webkit-details-marker]:hidden " + muted}>
          <ChevronDown aria-hidden="true" className="size-3.5 -rotate-90 group-open/done:rotate-0" />{countWords(finished) || finished.length + " finished"}</summary>
        <div role="list" aria-label="Finished agents" className="-mx-2">
          {finished.slice(0, shown).map(agent => <AgentRow key={agent.id()} agent={{ ...agent, depth: 0 }} actions={actions} readings={undefined}
            layout={layout} task={taskOf(agent)} measured={links.measured(agent)} />)}
        </div>
        {finished.length > shown && <button type="button" onClick={() => show(shown + 20)} className={quiet + " " + muted}>Show {Math.min(20, finished.length - shown)} more</button>}
      </details>}
    </div>
  </section>;
}
