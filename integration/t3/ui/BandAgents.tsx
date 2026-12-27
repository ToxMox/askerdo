import { Bot, ChevronRight } from "lucide-react";
import type { ComponentProps } from "react";
import { AgentRow, headOf } from "./AgentRow";
import { countWords, needsUser, splitAgents, type Agent } from "./agents";
import type { Dock } from "./Band";
import { chip } from "./bandGround";
import { Fact, Sheet } from "./cardParts";
import { AgentHead } from "./AgentHead";
import type { Panel } from "./desktop";
import { HoverCard } from "./HoverCard";
import { amber } from "./palette";
import type { PanelData, ProjectData } from "./panelContext";
import type { AgentContexts } from "./project";
import type { ChildRequest, Context, Roster } from "./session";
import { muted, pressable } from "./styles";
import { useAgentReading, useSecond } from "./useAgentFacts";
import { useAgentLinks, type AgentLinks } from "./useAgentTasks";

// This chat's agents, what a press can do, and the readings behind their heads.
// It is the same list the Now view draws, carried by the roster.
type Row = ComponentProps<typeof AgentRow>;
export type AgentFeed = Pick<Row, "actions" | "readings"> & { list?: readonly Agent[] | undefined };
export const feedOf = (roster: Roster | undefined): AgentFeed | undefined => roster && "list" in roster ? roster as AgentFeed : undefined;

const inCard = 8;
const plural = (n: number) => n + (n === 1 ? " agent" : " agents");
const waiting = (n: number) => n + (n === 1 ? " needs you" : " need you");

function Head({ agent, readings, links, now }: { agent: Agent; readings: AgentFeed["readings"]; links: AgentLinks; now: number }) {
  return <AgentHead logo={agent.logo} {...headOf(agent, useAgentReading(readings, agent), links.measured(agent), now)} size={24} />;
}

function AgentsCard({ feed, links, live, go }: { feed: AgentFeed; links: AgentLinks; live: readonly Agent[]; go: PanelData["go"] }) {
  // Whoever needs the user comes first, unless that would part a helper from its agent.
  const rows = live.some(agent => agent.depth) ? live : [...live].sort((a, b) => Number(needsUser(b)) - Number(needsUser(a)));
  const asks = live.filter(needsUser).length, more = live.length - inCard;
  return <div data-askerdo-card="Agents" className="p-1.5">
    <div className="flex items-baseline gap-2 px-2 pt-1.5 pb-1">
      <span className="text-[0.8125rem] font-semibold">Agents</span>
      <span className={"min-w-0 flex-1 truncate " + muted}>{countWords(live)}</span>
      {asks > 0 && <span className={"shrink-0 font-medium " + amber}>{waiting(asks)}</span>}
    </div>
    <div role="list" aria-label="Agents">
      {rows.slice(0, inCard).map(agent => <AgentRow key={agent.id()} agent={agent} actions={feed.actions} readings={feed.readings} measured={links.measured(agent)} task={links.task(agent)} />)}
    </div>
    <button type="button" data-askerdo-agents-panel="" onClick={() => go("Now", { section: "agents" })}
      className={"mt-1 flex w-full items-center gap-2 border-t border-foreground/10 px-2 py-1.5 text-start pointer-coarse:min-h-11 " + pressable}>
      <span className="flex-1">{more > 0 ? "Show " + more + " more in the panel" : "Show in the panel"}</span>
      <ChevronRight aria-hidden="true" className={"size-3.5 " + muted} /></button>
  </div>;
}

function Crew({ feed, panel, contexts, chat, go }: { feed: AgentFeed; panel: Panel | undefined; contexts: AgentContexts | undefined; chat: Context | null | undefined; go: PanelData["go"] }) {
  const agents = feed.list ?? [], links = useAgentLinks(agents, panel, contexts, chat);
  const now = useSecond(agents.some(agent => agent.active));
  const { live } = splitAgents(agents, now);
  if (!live.length) return null;
  const asks = live.filter(needsUser), running = live.filter(agent => agent.active && !needsUser(agent));
  const rest = live.filter(agent => !agent.active && !needsUser(agent));
  const order = [...asks, ...running, ...rest];
  return <HoverCard pin label="Agents" card={<AgentsCard feed={feed} links={links} live={live} go={go} />}>
    <button type="button" data-askerdo-agents="" className={chip + " " + (asks.length ? "font-medium " + amber : muted)}
      aria-label={plural(live.length) + (asks.length ? ", " + waiting(asks.length) : "")}>
      {order.slice(0, 3).map((agent, i) => <span key={agent.id()} className={"relative inline-flex" + (i ? " @max-[30rem]/strip:hidden" : "")}>
        <Head agent={agent} readings={feed.readings} links={links} now={now} />
        {/* The light on its antenna, down to the head and not over it. */}
        {needsUser(agent) && <span aria-hidden="true" className="absolute inset-x-0 -top-1 mx-auto size-2 rounded-full bg-amber-500" />}</span>)}
      {live.length > 1 && <span className={asks.length ? "@min-[52rem]/strip:hidden" : ""}>{live.length}</span>}
      {asks.length > 0 && <span className="hidden @min-[52rem]/strip:inline">
        {(live.length > 1 ? asks.length + " of " + plural(live.length) : plural(1)) + (asks.length === 1 ? " needs you" : " need you")}</span>}
    </button>
  </HoverCard>;
}

// T3 or the board counted agents, but this window has no list of them.
function Counted({ n, asks, rows, go }: { n: number; asks: ChildRequest | null | undefined; rows: Roster["recent"]; go: PanelData["go"] }) {
  const need = asks && "An agent needs your " + (asks === "approval" ? "approval" : "answer");
  return <HoverCard card={<Sheet topic="Agents" title={need || plural(n) + " running"} sub={need && n ? plural(n) + " running" : undefined}>
    {rows.length > 0 && <div className="space-y-1">{rows.slice(0, inCard).map((row, i) => <Fact key={i} label={row.provider ?? "Agent"}>{row.title}</Fact>)}</div>}
  </Sheet>}>
    <button type="button" data-askerdo-agents="" onClick={() => go("Now", { section: "agents" })} aria-label={need || plural(n) + " running"}
      className={chip + " " + (asks ? "font-medium " + amber : muted)}><Bot aria-hidden="true" className="size-4" />{n > 0 && n}</button>
  </HoverCard>;
}

export function AgentsPart({ dock, panel, project, sample }: { dock: Dock; panel: Panel | undefined; project: ProjectData | undefined; sample: boolean }) {
  const feed = sample ? undefined : feedOf(dock.roster);
  if (feed) return <Crew feed={feed} panel={panel} contexts={panel?.agents ?? project?.contexts} chat={dock.context} go={dock.go} />;
  const rows = sample ? [] : dock.roster?.recent.filter(row => row.status === "running" || row.request) ?? [];
  const n = sample ? panel?.workers?.filter(worker => worker.status === "running").length ?? 0 : dock.roster?.active ?? dock.agents ?? 0;
  const asks = sample ? null : dock.signal?.childRequest;
  return n || asks ? <Counted n={n} asks={asks} rows={rows} go={dock.go} /> : null;
}
