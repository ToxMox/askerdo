import { Clock, FolderGit2, GitBranch, GitFork, GitPullRequest, Hammer, ListChecks, MessageCircle, SendHorizontal, ShieldCheck, Terminal, Workflow } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { Measured } from "./agentContexts";
import { statusWord, type Agent, type AgentActions } from "./agents";
import type { AgentReading, AgentReadings } from "./agentReadings";
import { CompactName, Row } from "./cardParts";
import { AgentHead } from "./AgentHead";
import { clock, formatNumber } from "./format";
import { HoverCard, Tooltip } from "./HoverCard";
import { RecordNumber } from "./RecordLink";
import { StateDot } from "./SharedParts";
import { stateColors } from "./stateColors";
import { focusRing, muted, tiny } from "./styles";
import { agentTitle } from "./threadPanel";
import { span, tokens, useAgentReading, useSecond } from "./useAgentFacts";

export const quietAfter = 5 * 60_000;
const oldAfter = 2 * 60_000;
const action = "inline-flex items-center justify-center rounded-md px-2 py-0.5 font-medium whitespace-nowrap hover:bg-foreground/10 disabled:opacity-60 " + focusRing;
const boxed = action + " min-h-7 border border-foreground/15 pointer-coarse:min-h-11 pointer-coarse:px-3";
export const amberButton = "inline-flex min-h-6 shrink-0 items-center justify-center rounded-md bg-[#ffb300] px-2.5 py-0.5 text-xs font-semibold text-black hover:bg-[#ffc233] " +
  "disabled:opacity-60 pointer-coarse:min-h-11 " + focusRing;

const modelOf = (agent: Agent) => [agent.model, agent.effort].filter(Boolean).join(" ");
export const kindWords = (agent: Agent) => agent.kind === "chat" ? "T3 thread" : agent.kind === "workflow" ? "Workflow" :
  agent.kind === "member" ? "Workflow step" : "Built-in agent";

// The same head wherever an agent is drawn. An old figure stays, dimmed.
export function headOf(agent: Agent, reading: AgentReading | undefined, measured: Measured | undefined, now: number) {
  const { used, limit, compacts, at } = shownContext(reading, measured) ?? {};
  return { used, limit, compacts, workflow: agent.kind === "workflow", old: agent.active && at !== undefined && now - at >= oldAfter };
}

// Stop asks once more for four seconds, then waits for the agent itself to end.
function useStop(agent: Agent, stop: AgentActions["stop"]) {
  const [state, setState] = useState<"ready" | "sure" | "stopping">("ready");
  const [error, setError] = useState<string>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), armed = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  function later(ms: number, note?: string) {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { setState("ready"); setError(note); }, ms);
  }
  // The second click of a double click never confirms.
  async function press() {
    if (state === "sure" && Date.now() - armed.current < 400) return;
    setError(undefined);
    if (state === "ready") { armed.current = Date.now(); setState("sure"); later(4000); return; }
    if (state !== "sure" || !stop) return;
    setState("stopping");
    later(20_000, "It is still running. You can press Stop again.");
    const failed = await stop(agent);
    if (failed) { clearTimeout(timer.current); setState("ready"); setError(failed); }
  }
  return { state, error, press, can: !!stop && !!agent.stop && agent.active,
    label: state === "sure" ? "Stop it?" : state === "stopping" ? "Stopping…" : "Stop" };
}

function Buttons({ agent, stop, actions, onMessage, style }: {
  agent: Agent; stop: ReturnType<typeof useStop>; actions?: AgentActions | undefined; onMessage: () => void; style: string;
}) {
  const chat = agent.kind === "chat";
  return <>
    {agent.writable && actions?.message && agent.active && <button type="button" className={style} onClick={onMessage}>Message</button>}
    {agent.chat && actions?.open && <Tooltip text={chat ? "Open its thread in T3." : "See everything it did. It takes no messages."}>
      <button type="button" className={style} onClick={() => actions.open!(agent)}>Open</button></Tooltip>}
    {stop.can && <Tooltip text="Stops this agent. What it saved stays.">
      <button type="button" disabled={stop.state === "stopping"} onClick={() => void stop.press()} aria-label={stop.label + " " + agent.name}
        className={style + " min-w-14 " + (stop.state === "sure" ? "bg-red-600/15 text-red-700 dark:text-red-400" : "hover:text-red-700 dark:hover:text-red-400")}>
        {stop.label}</button></Tooltip>}
  </>;
}

// T3's own figure where it has one, else what AskerDo read.
export const shownContext = (reading: AgentReading | undefined, measured: Measured | undefined): Measured | undefined =>
  reading?.used !== undefined ? reading : measured;

function contextWords(reading: AgentReading | undefined, measured: Measured | undefined, agent: Agent, now: number) {
  const { used, limit, compacts, at, why }: Measured = shownContext(reading, measured) ?? {};
  if (used === undefined) return why ?? (agent.kind === "workflow" || agent.kind === "member" ? undefined : "Not reported yet");
  return tokens(used) + (limit ? " of " + tokens(limit) + " tokens" + (compacts ? " before it compacts" : "") : " tokens" + (why ? ", " + why : "")) +
    (at !== undefined && now - at >= oldAfter ? ", " + span(now - at) + " ago" : "");
}

function Details({ agent, reading, measured, task, held, now, footer }: {
  agent: Agent; reading: AgentReading | undefined; measured: Measured | undefined; task: { id: string; name: string } | undefined; held: string | undefined; now: number; footer: ReactNode;
}) {
  const calls = reading?.calls ?? agent.calls, context = contextWords(reading, measured, agent, now);
  const words = agent.said ?? agent.doing;
  return <div data-askerdo-card="agent" className="text-start">
    <div className="flex items-center gap-2.5 border-b border-foreground/10 px-3.5 py-3">
      <AgentHead logo={agent.logo} {...headOf(agent, reading, measured, now)} />
      <div className="min-w-0 flex-1">
        <div className="line-clamp-2 text-[0.8125rem] leading-snug font-semibold"><bdi>{agent.name}</bdi></div>
        <div className={muted}>{[agent.logo?.name, modelOf(agent)].filter(Boolean).join(", ") || kindWords(agent)}</div>
      </div>
      <span className={"shrink-0 rounded-md px-2 py-0.5 font-medium " + stateColors[agent.state].badge}>
        {agent.request && !agent.nonblocking ? "Needs you" : agent.limited ? "Limit reached" : statusWord(agent.status)}</span>
    </div>
    <div className="space-y-2 px-3.5 py-3">
      <p className={"line-clamp-4 " + (agent.error || agent.limited ? stateColors.failed.ink : "")}><bdi>{agent.error ?? (agent.request || agent.limited ? agent.doing : words)}</bdi></p>
      {agent.request && agent.requestedAt !== undefined && <Row glyph={Clock} label="Asked">{span(now - agent.requestedAt)} ago</Row>}
      {task && <Row glyph={ListChecks} label={<>Task <RecordNumber id={task.id} within /></>}>{task.name}</Row>}
      {held && <Row glyph={ListChecks} label="Task waits on you" tone={stateColors.needsYou.ink}>{held}</Row>}
      {agent.phase && <Row glyph={Workflow} label="Phase">{agent.phase}</Row>}
      <Row glyph={agent.kind === "chat" ? MessageCircle : GitFork} label={kindWords(agent)}>{agent.machine}{agent.offline && ", not connected"}</Row>
      {agent.started !== undefined && <Row glyph={Clock} label={agent.active ? "Running for" : "Ran for"}>
        {span((agent.ended ?? now) - agent.started)}{agent.ended ? ", ended " + clock(agent.ended) : ""}</Row>}
      {calls !== undefined && <Row glyph={Hammer} label="Tool calls">{formatNumber(calls)}{reading?.calling ? ", one running now" :
        reading?.last ? ", last " + span(now - reading.last) + " ago" : ""}</Row>}
      {context && <Row glyph={GitFork} label="Context used">{context}</Row>}
      {agent.branch && <Row glyph={GitBranch} label="Branch"><CompactName value={agent.branch} /></Row>}
      {agent.checkout && <Row glyph={FolderGit2} label="Files">{agent.checkout === "own" ? "Its own checkout" : "Same folder as this thread"}</Row>}
      {agent.background !== undefined && <Row glyph={Terminal} label="In the background">{agent.background} {agent.background === 1 ? "command" : "commands"}</Row>}
      {agent.mode && <Row glyph={ShieldCheck} label="Permissions">{agent.mode}</Row>}
      {!!agent.commits?.length && <div className="space-y-1 border-t border-foreground/10 pt-2">
        <div className={tiny + " " + muted}>Commits it reports</div>
        {agent.commits.slice(0, 4).map((commit, i) => <div key={i} className="truncate font-mono text-xs">{commit.sha.slice(0, 10)} for {commit.task}</div>)}
      </div>}
      {agent.pr && <a href={agent.pr.url} target="_blank" rel="noopener noreferrer" className={boxed + " gap-1.5"}>
        <GitPullRequest aria-hidden="true" className="size-3.5" />Open pull request #{agent.pr.number}</a>}
    </div>
    {footer}
  </div>;
}

// gives: a long machine name gives way before the agent's own name does. A short one, such as "This PC", stays whole.
function Tag({ glyph: Glyph, children, label, gives }: { glyph: typeof GitFork; children: ReactNode; label: string; gives?: boolean }) {
  return <span style={gives ? { minWidth: "5.25rem" } : undefined} className={(gives ? "shrink-[8]" : "shrink-0") + " inline-flex h-[18px] max-w-36 items-center gap-1 rounded-[5px] bg-foreground/10 px-1.5 text-xs"}>
    <Glyph role="img" aria-label={label} className="size-[11px] shrink-0" /><span className="truncate">{children}</span></span>;
}

export type AgentLayout = "narrow" | "two" | "one";
// The row's shape for the width its list has.
export const agentLayout = (width: number): AgentLayout => width >= 940 ? "one" : width && width < 360 ? "narrow" : "two";

// One agent: the two-line row, or one aligned line where there is room.
export function AgentRow({ agent, actions, readings, layout = "two", task, held, measured, headed, top, step, depth = agent.depth }: {
  agent: Agent; actions?: AgentActions | undefined; readings?: AgentReadings | undefined; layout?: AgentLayout;
  // Its task, and the question that task waits on.
  task?: { id: string; name: string } | undefined; held?: string | undefined; measured?: Measured | undefined;
  // It stands under its task's own heading, which has the number.
  headed?: boolean;
  // The only agent on its task: the task's own lines stand in for the agent's name, and the step it is at in front of what it does.
  top?: ReactNode; step?: ReactNode;
  // How deep it stands here, when not as deep as in T3's list.
  depth?: number;
}) {
  const reading = useAgentReading(readings, agent);
  const now = useSecond(agent.active || !!agent.request);
  const stop = useStop(agent, actions?.stop);
  const [writing, setWriting] = useState(false);
  const one = layout === "one", narrow = layout === "narrow";
  const indent = Math.min(depth, 4) * 14;
  const used = shownContext(reading, measured)?.used;
  const calls = reading?.calls ?? agent.calls;
  const idle = reading?.last !== undefined && !reading.calling ? now - reading.last : undefined;
  const waits = !!agent.request && !agent.nonblocking;
  const quiet = agent.status === "running" && idle !== undefined && idle >= quietAfter;
  const time = agent.started === undefined ? "" : span((agent.ended ?? now) - agent.started);
  const model = modelOf(agent);
  const callWords = calls === undefined ? "" : calls ? formatNumber(calls) + (calls === 1 ? " tool call" : " tool calls") : agent.active ? "no tool calls yet" : "";
  const last = agent.offline && !waits ? <span className={"whitespace-nowrap " + stateColors.needsYou.ink}>offline</span> :
    !agent.active || waits ? null : reading?.calling || idle !== undefined ?
    <span className={"inline-flex items-center gap-1 whitespace-nowrap " + (quiet ? stateColors.needsYou.ink : "")}>
      <span aria-hidden="true" className={"size-1.5 rounded-full " + (quiet ? stateColors.needsYou.dot : stateColors.running.dot) +
        (reading?.calling ? " motion-safe:animate-pulse" : "")} />
      <span className="sr-only">Last tool call </span>{reading?.calling ? "now" : (quiet ? "quiet " : "") + span(idle!) + (quiet ? "" : " ago")}</span> : null;
  const tone = waits ? stateColors.needsYou.ink : agent.limited || agent.status === "failed" ? stateColors.failed.ink :
    agent.status === "unconfirmed" ? stateColors.needsYou.ink : "text-foreground/85";
  const place = <Tag gives={(agent.machine ?? "").length > 8} glyph={agent.kind === "chat" ? MessageCircle : agent.kind === "builtin" ? GitFork : Workflow} label={kindWords(agent) + " on"}>{agent.machine}</Tag>;
  const { title, tasks } = agentTitle(agent.name);
  const number = [...new Set([...task ? [task.id] : [], ...tasks])].filter(id => !headed || id !== task?.id).map(id => <RecordNumber key={id} id={id} within />);
  const pr = agent.pr && <Tag glyph={GitPullRequest} label="Pull request">#{agent.pr.number}</Tag>;
  const buttons = (style: string) => <Buttons agent={agent} stop={stop} actions={actions} onMessage={() => setWriting(true)} style={style} />;
  const any = stop.can || (agent.chat && actions?.open) || (agent.writable && agent.active && actions?.message);
  const facts = [model, callWords, used !== undefined && tokens(used) + " tokens"].filter(Boolean).join(", ");
  const footer = any ? <div className="flex flex-wrap gap-1.5 border-t border-foreground/10 px-3.5 py-2.5">{buttons(boxed)}</div> : null;
  const card = <Details agent={agent} reading={reading} measured={measured} task={task} held={held} now={now} footer={footer} />;
  return <div role="listitem" data-askerdo-agent={agent.state} style={{ paddingInlineStart: 8 + indent }}
    className={"group/agent relative rounded-lg py-1.5 pe-2 text-xs tabular-nums " + (top ? "" : waits ? "bg-amber-500/10" : "hover:bg-foreground/5 has-focus-visible:bg-foreground/5")}>
    <div className={"flex min-w-0 gap-2.5 " + (narrow || top ? "items-start" : "items-center")}>
      <AgentHead logo={agent.logo} {...headOf(agent, reading, measured, now)} size={one ? 24 : 30} />
      <div className="min-w-0 flex-1">{top}<HoverCard pin label={agent.name + " details"} card={card}>
        <button type="button" aria-label={top ? agent.name + ", " + agent.doing : undefined} className={"block w-full min-w-0 rounded-md text-start " + focusRing}>
          {top ? <>
            <span className="flex min-w-0 items-center gap-1.5">
              <span className={"min-w-0 truncate " + (step ? "" : tone)}>{step ?? <bdi>{agent.doing}</bdi>}</span>
              {!narrow && <>{place}{pr}</>}
              <span className={"ms-auto flex shrink-0 items-center gap-2 ps-1 " + muted}>{!agent.active && <StateDot state={agent.state} size="small" label={statusWord(agent.status)} />}{time}{last}</span>
            </span>
            <span className="mt-px flex min-w-0 flex-wrap items-baseline gap-x-2">
              {step && <span className={"min-w-0 flex-[1_1_9rem] truncate " + (waits || agent.limited || agent.status === "failed" ? tone : muted)}><bdi>{agent.doing}</bdi></span>}
              <span className={"max-w-full truncate " + muted + (narrow ? " basis-full" : "")}>{facts}</span>
              {narrow && <span className="mt-1 flex min-w-0 basis-full gap-1.5">{place}{pr}</span>}
            </span>
          </> : one ? <span className="grid items-center gap-2" style={{ gridTemplateColumns: `calc(10rem - ${indent}px) minmax(5rem,1fr) 8.75rem 6.5rem 5.75rem 4.5rem 3rem` + (waits ? "" : " 4.75rem") }}>
            <span className="flex min-w-0 items-baseline gap-1.5"><bdi className="min-w-0 truncate text-[0.8125rem] font-semibold">{title}</bdi>{number}</span>
            <span className={"truncate " + tone}><bdi>{agent.doing}</bdi></span>
            <span className="flex min-w-0 gap-1 overflow-hidden">{place}{pr}</span>
            <span className={"truncate " + muted}>{model}</span>
            <span className={"text-end whitespace-nowrap " + muted}>{callWords}</span>
            <span className={"text-end whitespace-nowrap " + muted}>{used !== undefined && tokens(used) + " tokens"}</span>
            <span className={"text-end whitespace-nowrap " + muted}>{time}</span>
            {!waits && <span className={"text-end " + muted}>{last}</span>}
          </span> : <>
            <span className="flex min-w-0 items-center gap-1.5">
              <bdi className="min-w-0 truncate text-[0.8125rem] font-semibold">{title}</bdi>{number}
              {!narrow && <>{place}{pr}</>}
              <span className={"ms-auto flex shrink-0 items-center gap-2 ps-1 " + muted}>{!agent.active && <StateDot state={agent.state} size="small" label={statusWord(agent.status)} />}
                {time}{last}</span>
            </span>
            <span className="mt-px flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className={"min-w-0 flex-[1_1_9rem] truncate " + tone}><bdi>{agent.doing}</bdi></span>
              <span className={"max-w-full truncate " + muted + (narrow ? " basis-full" : "")}>{facts}</span>
              {narrow && <span className="mt-1 flex min-w-0 basis-full gap-1.5">{place}{pr}</span>}
            </span>
          </>}
        </button>
      </HoverCard></div>
      {waits && agent.chat && actions?.open && <Tooltip text="Opens its thread, where you can answer.">
        <button type="button" className={amberButton + (one ? " -ms-0.5 w-[4.75rem]" : narrow ? " self-center" : "")} aria-label={"Open " + agent.name} onClick={() => actions.open!(agent)}>Open</button></Tooltip>}
    </div>
    {any && !waits && !writing && <span data-askerdo-agent-actions="" className={"absolute end-1.5 flex gap-0.5 rounded-lg border border-foreground/10 bg-popover p-0.5 text-popover-foreground shadow-sm pointer-coarse:hidden " + (one ? "top-1 " : top ? "bottom-1 " : "top-0 ") +
      (stop.state === "ready" ? "pointer-events-none opacity-0 group-has-focus-visible/agent:pointer-events-auto group-has-focus-visible/agent:opacity-100 group-hover/agent:pointer-events-auto group-hover/agent:opacity-100" : "")}>
      {buttons(action)}</span>}
    {writing && agent.writable && actions?.message && <MessageBox agent={agent} send={actions.message} onClose={() => setWriting(false)} />}
    {stop.error && <p role="alert" className={"ps-10 pt-1 " + stateColors.failed.ink}>{stop.error}</p>}
  </div>;
}

function MessageBox({ agent, send, onClose }: { agent: Agent; send: NonNullable<AgentActions["message"]>; onClose: () => void }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<"ready" | "sending" | "sent">("ready");
  const [error, setError] = useState<string>();
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { field.current?.focus(); }, []);
  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!text.trim() || state !== "ready") return;
    setState("sending");
    setError(undefined);
    const failed = await send(agent, text.trim());
    if (failed) { setState("ready"); setError(failed); } else setState("sent");
  }
  function keys(event: KeyboardEvent) {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
    else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
  }
  if (state === "sent") return <p role="status" className="flex items-center gap-2 ps-10 pt-1.5">
    <span className={stateColors.done.ink}>Sent to {agent.name}.</span>
    <button type="button" className={action} onClick={onClose}>Close</button></p>;
  return <form className="space-y-1.5 ps-10 pt-1.5" onSubmit={event => void submit(event)} onKeyDown={keys}>
    <textarea ref={field} value={text} rows={2} maxLength={20_000} aria-label={"Message " + agent.name} placeholder={"Message " + agent.name}
      onChange={event => setText(event.target.value)}
      className={"block w-full resize-y rounded-md border border-foreground/20 bg-background px-2 py-1.5 pointer-coarse:text-base " + focusRing} />
    <div className="flex items-center gap-1.5">
      <button type="submit" disabled={!text.trim() || state === "sending"} className={boxed + " gap-1.5"}>
        <SendHorizontal aria-hidden="true" className="size-3.5" />{state === "sending" ? "Sending…" : "Send"}</button>
      <button type="button" className={action} onClick={onClose}>Cancel</button>
      {error && <span role="alert" className={stateColors.failed.ink}>{error}</span>}
    </div>
  </form>;
}
