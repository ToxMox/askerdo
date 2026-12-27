import { ArrowRight, Bot } from "lucide-react";
import { Fact, Sheet } from "./cardParts";
import type { Panel } from "./desktop";
import { formatNumber, percent } from "./format";
import { HoverCard } from "./HoverCard";
import { amber } from "./palette";
import { agentRequestLabel } from "./session";
import { requestingAgent, type Session } from "./sessionState";
import { Meter } from "./SharedParts";
import { lane, muted, tiny } from "./styles";
import { workerPlanNote } from "./view";

type Worker = NonNullable<Panel["workers"]>[number];
export function WorkerDepth({ worker: w }: { worker: Worker }) {
  const plan = workerPlanNote(w);
  return <div className="space-y-1.5">
    <div className={lane}><bdi className="min-w-0 flex-1 font-medium">{w.name}</bdi>
      <span className={muted}>{w.status}</span></div>
    {w.depth && w.tokens != null && <Meter value={percent(w.tokens, w.depth.hard)}
      mark={percent(w.depth.soft, w.depth.hard)} warn={w.guard === "soft" || w.guard === "hard"} />}
    {w.protection === "compact" && w.compactAt && w.tokens != null &&
      <Meter value={percent(w.tokens, w.compactAt)} warn={w.tokens >= w.compactAt} />}
    <div className={lane + " text-xs " + muted}>
      <span>{w.kind} · {w.protection === "compact" && w.guard === "ready" ? "Auto-compact" : "Guard " + w.guard}</span>
      {w.tokens != null && <span>{formatNumber(w.tokens)} tokens</span>}
    </div>
    {(w.guard === "soft" || w.guard === "hard") && w.guardAvailability !== "ready" &&
      <p className={"text-xs " + amber}>{w.guardAvailability === "off" ? "Guard notifications are off." :
        "No confirmed notification channel."} Check the agent in T3.</p>}
    {w.depth && <div className={lane + " text-xs " + muted}>
      <span>Soft {formatNumber(w.depth.soft)}</span><span>Hard {formatNumber(w.depth.hard)}</span>
    </div>}
    {plan && <p className={"text-xs " + muted}>{plan}</p>}
  </div>;
}

export function AgentRequest({ data, open }: { data: Session; open: (() => void) | undefined }) {
  const label = agentRequestLabel(data.signal);
  if (!label) return null;
  const requester = requestingAgent(data), roster = data.roster;
  const running = roster?.active ?? data.agents ?? null;
  const count = roster ? running + "/" + roster.total : running ? running + " active" : null;
  const action = open ? "Review in T3 agents" : "Agent controls are unavailable in this view.";
  const body = <>
    <Bot aria-hidden="true" className={"size-4 shrink-0" + (requester ? " self-start mt-0.5" : "")} />
    <span className="min-w-0 flex-1">
      <span className={requester ? tiny : "font-semibold"}>{label}</span>
      {requester && <bdi data-askerdo-agent-title=""
        className="my-0.5 line-clamp-2 wrap-anywhere font-semibold leading-snug text-foreground">{requester.title}</bdi>}
      <span className={"mt-0.5 block text-xs " + (requester ? muted : "text-foreground")}>{action}</span>
    </span>
    {count && <span className="shrink-0 font-medium tabular-nums">{count}</span>}
    {open && <ArrowRight aria-hidden="true" className="size-3.5 shrink-0" />}
  </>;
  const style = "flex w-full min-w-0 items-center gap-1.5 rounded-lg bg-amber-500/10 px-2 py-2 text-start " + amber;
  return <HoverCard card={<Sheet topic="Agents" title={requester?.title ?? label} sub={roster?.summary}>
    {roster && roster.recent.length > 0 && <div className="space-y-1">{roster.recent.map((row, i) =>
      <Fact key={i} label={row.provider ?? row.source ?? "Agent"}>{row.title}, {row.status}</Fact>)}</div>}
    <p className={muted}>A request can stay open after a run ends.</p>
  </Sheet>}>
    {open ? <button type="button" aria-label={label} aria-description={requester?.title}
      className={style + " hover:bg-amber-500/20 focus-visible:outline-2 focus-visible:outline-ring"}
      onClick={open}>{body}</button> : <span tabIndex={0} role="status" className={style}>{body}</span>}
  </HoverCard>;
}
