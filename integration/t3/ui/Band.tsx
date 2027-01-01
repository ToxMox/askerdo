import { Tooltip } from "@base-ui/react/tooltip";
import { ArrowRightLeft, CheckCheck, ChevronDown, ChevronRight, ChevronUp, Clock3, CloudOff, Layers, Route } from "lucide-react";
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ProjectIcon, type T3Project } from "./t3Parts";
import { AgentsPart, feedOf } from "./BandAgents";
import { chip, press } from "./bandGround";
import type { ChatCheckpoint } from "./chatCheckpoints";
import { DeskAway } from "./Away";
import { Dial } from "./cardParts";
import { ContextCard, fullness } from "./ContextCards";
import type { Panel } from "./desktop";
import { clock } from "./format";
import type { DraftRequest } from "./HandoffView";
import { HoverCard, Tooltip as Tip } from "./HoverCard";
import { Mark } from "./Mark";
import { amber as warn, completed, sky, violet as vio } from "./palette";
import type { Destination, Tab } from "./paneContext";
import type { Page, PanelData, ProjectData } from "./panelContext";
import { ArrivalsCard, PendingReplyCard, type Ask } from "./QuestionCards";
import { lineOf, type Desk } from "./questionDesk";
import { AnswerNotice, QuestionLine, type AnswerNote, type LineSource } from "./QuestionLine";
import { ElsewhereCard, elsewhereTotal, MarkCard, StateCard, type Elsewhere } from "./SessionCards";
import { stateOf, type Session } from "./sessionState";
import { RecordNumber } from "./RecordLink";
import { StateDot } from "./SharedParts";
import { muted } from "./styles";
import type { TerminalHost } from "./finishSetup";
import type { AnswerRow } from "./thread";
import { stepsOf } from "./onTask";
import { TrackCard } from "./TrackCards";
import type { TimingControls } from "./useTiming";
import type { Connection } from "./view";

export type Dock = Session & {
  // The provider this thread runs on now.
  logo?: import("./panelContext").SessionData["logo"];
  // Which chat this is. What a part of the band keeps on screen ends with it.
  chat?: string | undefined;
  notice?: (title: string) => () => void;
  jumpReply?: import("./replyTrail").ReplyJump | undefined;
  answers?: import("./answered").AnswerRows | undefined;
  replyProviders?: import("./replyTrail").ReplyProviders | undefined;
  // T3's own rename.
  rename?: ((title: string) => Promise<unknown>) | undefined;
  readCheckpoint?: ((detail: import("./checkpointDetail").CheckpointDetail, signal: AbortSignal) => Promise<unknown>) | undefined;
  newDraft?: boolean;
  // The thread as T3 names it, on the PC that runs it, with that PC's system, and the PC this window runs on.
  thread?: { thread: string; environment: string; local?: string | undefined; reach?: boolean; folder?: string | undefined; os?: string | undefined } | undefined;
  // T3's own question box, while it waits for the user.
  box?: { answer: (text: string) => Promise<boolean> } | undefined;
  providers?: Connection["providers"];
  terminal?: TerminalHost | undefined;
  resolving?: boolean;
  transition?: "clear" | "handoff" | undefined;
  editingQueue?: boolean;
  timingControl?: TimingControls | undefined;
  draftRequest?: DraftRequest | undefined;
  checkpoint?: ChatCheckpoint | undefined;
  open: boolean; toggle: () => void; limits?: ReactNode; recheck?: (() => Promise<void>) | undefined;
  earlier?: ((item?: string) => void) | undefined; loading?: boolean;
  visit: (tab: Tab, target?: Destination["target"]) => void; request: Destination | undefined; onAgents?: (() => void) | undefined;
  go: PanelData["go"]; show?: ((page: Page) => void) | undefined;
  // This chat's project as T3 knows it, for its logo.
  t3Project?: T3Project | undefined;
  inspectSession?: (section?: "summary" | "compactions" | "handoff" | "replies") => void; samplePanel?: Panel | undefined;
};
type Options = { panel?: Panel | undefined; desk?: Desk | undefined; arrivals?: readonly AnswerRow[]; project?: ProjectData | undefined };

export function sessionBand(dock?: Dock, { panel: held, desk: known, arrivals = [], project }: Options = {}) {
  if (!dock) return {};
  const sample = !!dock.samplePanel, panel = sample ? dock.samplePanel : held, desk = sample ? undefined : known;
  const questions: readonly Ask[] = sample ? panel?.questions ?? [] : desk?.cards.filter(card => card.mine) ?? [];
  const count = questions.length, blocking = questions.filter(q => q.blocking).length;
  return { answers: sample ? undefined : dock.answers, count, blocking, boardPanel: held, timingControl: dock.timingControl, connection: dock.connection, recheck: dock.recheck,
    draftRequest: dock.draftRequest, checkpoint: sample ? undefined : dock.checkpoint, strip: <Band key={dock.chat} dock={dock} sample={sample} panel={panel}
      questions={questions} blocking={blocking} arrivals={sample ? [] : arrivals} project={sample ? undefined : project} desk={desk} /> };
}

function queueText({ answers, edited = 0, from, to }: import("./replyTrail").QueueChange) {
  const destination = from === to ? "another provider" : to;
  const parts: string[] = [];
  if (answers) parts.push(answers === 1 ? "1 queued answer" : answers + " queued answers");
  if (edited) parts.push(edited === 1 ? "1 edited message" : edited + " edited messages");
  return { contents: parts.join(" and "), destination, label: parts.join(" and ") + " could go to " + destination + "." };
}

function QueueWarning({ change }: { change: import("./replyTrail").QueueChange }) {
  const { held, from, to } = change;
  const { contents, destination } = queueText(change);
  return <details data-askerdo-queue-warning="" className="group/queue my-0.5 min-w-0 basis-full rounded-lg border border-amber-500/35 bg-amber-500/10">
    <summary className={press + " min-h-7 list-none gap-2 px-2 py-1 [&::-webkit-details-marker]:hidden"}>
      <ArrowRightLeft aria-hidden="true" className={"size-3.5 shrink-0 " + warn} />
      <span className="min-w-0 flex-1 break-words text-[0.75rem] leading-4 [overflow-wrap:anywhere]">
        <strong className="font-semibold">{contents}</strong> could go to <bdi className={"font-semibold " + warn}>{destination}</bdi>.
      </span>
      <span className={"shrink-0 text-[0.75rem] font-medium " + sky.ink}>
        <span className="group-open/queue:hidden">Why?</span>
        <span className="hidden group-open/queue:inline">Hide</span>
      </span>
    </summary>
    <div className="mx-2 space-y-1 border-t border-amber-500/20 py-1.5 text-[0.75rem] leading-4 [overflow-wrap:anywhere]">
      <p>{held ? <><span className={"font-medium " + warn}>Stop paused the queue.</span> Sending can release it on the new provider.</>
        : "If your message runs first, the queue follows it. Queuing behind these replies keeps them in place."}</p>
      <p>{from === to || from === "the current provider"
        ? "To stay here, reselect the current provider before sending."
        : <>To keep this queue here, choose <bdi className="font-semibold">{from}</bdi> again before sending.</>}</p>
    </div>
  </details>;
}

// The question the band shows: the ones that hold up work first, then the order they came in.
function lineup(questions: readonly Ask[]) {
  return [...questions].sort((a, b) => Number(b.blocking) - Number(a.blocking));
}
const keyOf = (q: Ask) => JSON.stringify([q.id, q.name, q.ask]);

// A question has a line of its own, and stands beside the track only in T3's wide layout, where its answers fit.
const fit = { question: "order-last flex min-w-0 basis-full items-center @min-[60rem]/strip:order-none @min-[60rem]/strip:flex-1 @min-[60rem]/strip:basis-0",
  name: " @min-[60rem]/strip:hidden", work: " @min-[60rem]/strip:flex-none" };

const nothing = { subscribe: () => () => {}, snapshot: () => undefined };
// The questions the line can show now, and what became of the last answer given on it.
// The one drawn above the message box is not repeated here.
function useLine(questions: readonly Ask[], desk: Desk | undefined) {
  const [note, setNote] = useState<AnswerNote>(), [missed, miss] = useState<AnswerNote>();
  const store = desk?.host.store ?? nothing, keys = useRef(false);
  const { above, folded } = useSyncExternalStore<{ above?: string | undefined; folded?: ReadonlySet<string> } | undefined>(store.subscribe, store.snapshot, store.snapshot) ?? {};
  const rows = lineup(questions).filter(q => !above || q.id !== above),
    // One that is reworded, holds up work or comes back from a snooze is no longer the one folded away.
    asIs = (q: Ask) => keyOf(q) + q.blocking + !!desk?.cards.find(card => card.id === q.id)?.back, away = (q: Ask) => !!folded?.has(asIs(q));
  return { rows, miss, away, folded: rows.length > 0 && rows.every(away),
    fold: desk && ((on: boolean, byKey: boolean) => { keys.current = byKey; desk.host.store.fold(on ? rows.map(asIs) : []); }),
    // The button that takes the place of the one pressed takes the keyboard with it.
    land(button: HTMLButtonElement | null) { if (button && keys.current) { keys.current = false; button.focus({ preventScroll: true }); } },
    note: note ?? (questions.some(q => q.id === missed?.id) ? undefined : missed), setNote(next: AnswerNote | undefined) { setNote(next); miss(undefined); } };
}
function Questions({ line: { rows, note, setNote, miss, away, folded, fold, land }, desk, go, wide }: { line: ReturnType<typeof useLine>; desk: Desk | undefined; go: PanelData["go"]; wide: string }) {
  const [picked, pick] = useState<string>();
  const chosen = rows.findIndex(q => keyOf(q) === picked), at = Math.max(0, chosen < 0 ? rows.findIndex(q => !away(q)) : chosen);
  const q = folded ? undefined : rows[at];
  if (note) return <div className={wide}><AnswerNotice note={note} dismiss={() => setNote(undefined)} /></div>;
  if (!q) return null;
  const card = desk?.cards.find(row => row.id === q.id);
  const source: LineSource = (card && lineOf(desk!.host, card)) || { from: "title", question: { id: q.id, name: q.name, ask: q.ask, blocking: q.blocking }, action: "Answer" };
  const next = rows[(at + 1) % rows.length]!;
  const pager = <>{rows.length > 1 && <Tip text={"Show the next one: " + next.name}>
    <button type="button" aria-label={"Question " + (at + 1) + " of " + rows.length + ". Show the next one"} data-askerdo-next-question=""
      onClick={() => pick(keyOf(next))} className={chip + " gap-0.5 text-[0.75rem] " + muted}>
      {at + 1} of {rows.length}<ChevronRight aria-hidden="true" className="size-3" /></button>
  </Tip>}{fold && <Tip text="Fold this away. It stays open and waits, and a new question brings the line back.">
    <button type="button" aria-label="Fold the question away" data-askerdo-fold="" ref={land} onClick={event => { pick(undefined); fold(true, !event.detail); }} className={chip + " " + muted}>
      <ChevronUp aria-hidden="true" className="size-3.5" /></button></Tip>}</>;
  return <div className={wide + (q.blocking ? " rounded-lg bg-amber-500/10" : "")}>
    <DeskAway away={desk?.away}><QuestionLine slim source={source} discuss={desk?.host.draft} answered={setNote} missed={miss} after={pager}
      open={() => go("Questions", q.id ? { record: q.id } : undefined)} /></DeskAway>
  </div>;
}

// Among many other parts the numbers of the track and the task keep the room.
function Steps({ done, total, unit, dense }: { done: number; total: number; unit: "steps" | "tasks"; dense: boolean }) {
  return <span className={"flex shrink-0 items-center gap-1.5 " + (dense ? "@max-[30rem]/strip:hidden" : "@max-[22rem]/strip:hidden")}>
    <span aria-hidden="true" className="hidden h-1 w-9 overflow-hidden rounded-full bg-foreground/10 @min-[25rem]/strip:flex">
      <span className={"rounded-full " + completed} style={{ width: 100 * done / total + "%" }} /></span>
    <span className={muted}>{done} of {total}<span className="@max-[36rem]/strip:hidden"> {unit}</span></span>
  </span>;
}

// The track and what is being worked on in it, or the thread's own state when it has no track.
// Names give way before numbers. Beside a question only the numbers and the progress stay.
function Work({ dock, panel, sample, beside, dense }: { dock: Dock; panel: Panel | undefined; sample: boolean; beside: typeof fit | undefined; dense: boolean }) {
  const { signal, activity } = dock;
  const track = panel?.track, task = track?.inHand?.[0];
  const steps = track && task && stepsOf(track, task.id);
  const state = stateOf(dock);
  const change = sample ? undefined : dock.connection?.providers;
  // The second words are for a band too narrow for the first.
  const asks = signal?.waiting === "approval" ? ["Needs your approval", "Approve"] : signal?.waiting || activity?.pending?.needsAction ? ["Needs your answer", "Answer"] : undefined;
  const stopped = !sample && signal?.unfinished ? ["Stopped, " + signal.open + (signal.open === 1 ? " step left" : " steps left"), "Stopped"] : undefined;
  const alert = asks ?? (state === "Failed" ? ["Failed", "Failed"] : stopped);
  const alarm = alert && (alert[0] === alert[1] ? alert[0] : <><span className="@max-[30rem]/strip:hidden">{alert[0]}</span><span className="hidden @max-[30rem]/strip:inline">{alert[1]}</span></>);
  const name = (dock.newDraft || signal?.previous ? undefined : dock.step ?? undefined);
  const more = (track?.inHand?.length ?? 0) - 1;
  const small = beside?.name ?? "";
  const shape = press + " h-7 px-1.5 pointer-coarse:h-11 " + "flex-1" + (beside?.work ?? "");
  const wider = "@max-[22rem]/strip:hidden ";
  const gives = small + (alert ? " " + wider : "");
  if (track) return <HoverCard card={<TrackCard panel={panel} />}>
    <button type="button" data-askerdo-work="" className={shape}
      aria-label={"Track " + track.id + " " + track.name + ". " + (task ? "Open task " + task.id + " " + task.name : "Nothing is being worked on. Open the track")}
      onClick={() => task ? dock.go("Now", { record: task.id, section: "task" }) : dock.go("Tracks", { section: track.ready.length ? "ready" : "map" })}>
      <Route aria-hidden="true" className={"size-3.5 shrink-0 " + wider + (task?.unconfirmed ? warn : task ? sky.ink : muted)} />
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className={"flex shrink-0 items-baseline gap-1 " + (task ? (dense ? wider : "@max-[15rem]/strip:hidden ") : "") + muted}><span className="@max-[30rem]/strip:hidden">Track</span><RecordNumber within id={track.id} /></span>
        <bdi className={"min-w-0 truncate " + (task ? muted + " shrink-[3] @max-[44rem]/strip:hidden" : "font-medium") + gives}>{track.name}</bdi>
        {task && <>
          <ChevronRight aria-hidden="true" className={"size-3 shrink-0 self-center " + wider + muted} />
          <RecordNumber within id={task.id} />
          <bdi className={"min-w-0 truncate font-medium" + gives}>{task.name}</bdi>
          {more > 0 && <span className={"shrink-0 text-[0.75rem] " + muted}>+{more}</span>}
        </>}
      </span>
      {!task && !alert && <span className={"hidden shrink-0 @min-[52rem]/strip:inline " + muted + small}>Nothing being worked on</span>}
      {alert ? <span className={"shrink-0 font-medium " + warn}>{alarm}</span> :
        steps ? <Steps {...steps} unit="steps" dense={dense} /> : !task && track.total > 0 && <Steps done={track.done} total={track.total} unit="tasks" dense={dense} />}
    </button>
  </HoverCard>;
  return <HoverCard card={<StateCard data={dock} />}>
    <button type="button" data-askerdo-work="" className={shape} aria-label="Open this thread's activity" onClick={() => dock.go("Now")}>
      {change && !alert ? <><ArrowRightLeft aria-hidden="true" className={"size-3.5 shrink-0 " + vio} />
        <span className="shrink-0 font-medium">Next turn</span>
        <bdi className={"min-w-0 truncate " + muted}>{change.to}</bdi></> : <>
        <StateDot size="small" state={state === "Failed" ? "failed" : alert ? "needsYou" : dock.working || dock.compacting ? "running" : "waiting"} />
        <span className={"shrink-0 " + (alert ? "font-medium " + warn : name ? "hidden @min-[30rem]/strip:inline " + muted : muted)}>{alarm ?? (dock.newDraft ? "New thread" : state)}</span>
        {name && <bdi className={"min-w-0 truncate" + small}>{name}</bdi>}</>}
    </button>
  </HoverCard>;
}

// What waits outside this thread, from the project page.
function elsewhereOf(page: ProjectData["page"]): Elsewhere {
  const { questions = 0, blocking = 0, calls = 0 } = page?.totals ?? {};
  return { questions, blocking, calls, ready: page?.tracks.totals.ready ?? 0 };
}

function Trouble({ link, at, recheck }: { link: Connection; at: number | undefined; recheck: Dock["recheck"] }) {
  const [trying, wait] = useState(false);
  const word = link.label;
  const since = at === undefined ? "" : ", last read " + new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return <Tip text={link.title + ". " + (at === undefined ? "" : "Last read " + clock(at) + ". ") + (recheck ? "Press to check again." : "It is checked again every few seconds.")}>
    <button type="button" data-askerdo-trouble="" aria-label={word + since + (recheck ? ". Check again" : "")} aria-disabled={!recheck || trying}
      onClick={() => {
        if (!recheck || trying) return;
        wait(true);
        void recheck().catch(() => {}).finally(() => wait(false));
      }} className={chip + " text-[0.75rem] " + warn}>
      <CloudOff aria-hidden="true" className="size-3.5" />
      <span className="@max-[24rem]/strip:sr-only">{trying ? "Checking" : word}<span className="@max-[36rem]/strip:hidden">{!trying && since}</span></span>
    </button>
  </Tip>;
}

function Band({ dock, sample, panel, questions, blocking, arrivals, project, desk }: { desk: Desk | undefined;
  dock: Dock; sample: boolean; panel: Panel | undefined; questions: readonly Ask[]; blocking: number;
  arrivals: readonly AnswerRow[]; project: ProjectData | undefined;
}) {
  const link = sample ? undefined : dock.connection;
  const count = questions.length;
  const line = useLine(questions, desk);
  const mode = sample ? "Sample" : undefined;
  const queue = link?.pendingReplies;
  const queueWord = queue && (queue.held === queue.messages ? "paused" : queue.held ? "waiting" : "queued");
  const queued = queue ? queue.answers + queue.edited : 0;
  const counts = sample ? undefined : elsewhereOf(project?.page);
  const others = counts ? elsewhereTotal(counts) : 0;
  const context = dock.timing?.phase === "unknown" && dock.timing.used == null ? null : dock.context;
  const { pct } = fullness(context);
  // Only a reminder the user turned on gets a word here. A chat that compacts by itself never does.
  const { phase, shared } = dock.timing ?? {};
  const cue = sample || dock.compacting ? undefined : phase === "wrap" ? shared === "checkpoint" ? "Refresh saved point" : "Time to hand off" :
    phase === "window" ? shared === "checkpoint" ? "Save progress" : "Hand off soon" : undefined;
  // On a phone the ring alone says it, once something more pressing needs the room.
  const tight = !!queue || !!link?.warning || arrivals.length > 0;
  const asking = count > 0;
  const dense = tight || !!feedOf(dock.roster)?.list?.some(agent => agent.active);
  return <Tooltip.Provider delay={170} closeDelay={100} timeout={400}>
    <div data-askerdo-strip="" className="@container/strip mx-2 min-w-0 border-b border-foreground/10 py-1 text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-x-0.5 gap-y-1">
        <HoverCard card={<MarkCard data={dock} panel={panel} sample={sample} questions={questions}
          icon={dock.t3Project && <ProjectIcon project={dock.t3Project} className="mt-px size-4" />} />}>
          <button type="button" data-askerdo-toggle="" aria-label={(dock.open ? "Close" : "Open") + " AskerDo panel"} aria-expanded={dock.open}
            onClick={dock.toggle} className={chip + (dock.open ? " bg-foreground/5" : "")}>
            <Mark count={count} blocking={blocking} />
            {asking && <span className={"font-semibold " + (blocking ? warn : vio)}>{count}</span>}
            {mode && <span className="shrink-0 rounded bg-[#7521e4] px-1.5 text-[0.75rem] leading-4 font-semibold text-white">{mode}</span>}
          </button>
        </HoverCard>
        {line.folded && !line.note && <Tip text={line.rows.length > 1 ? "Show the questions" : "Show the question: " + line.rows[0]!.name}>
          <button type="button" aria-label="Show the question again" data-askerdo-unfold="" ref={line.land} onClick={event => line.fold?.(false, !event.detail)} className={chip + " " + (blocking ? warn : vio)}>
            <ChevronDown aria-hidden="true" className="size-3.5" /></button></Tip>}
        <Questions line={line} desk={desk} go={dock.go} wide={fit.question} />
        <Work dock={dock} panel={panel} sample={sample} beside={line.rows.length && !line.folded || line.note ? fit : undefined} dense={dense} />
        <span className="ms-auto flex min-w-0 shrink-0 items-center gap-0.5">
          {link?.warning && <Trouble link={link} at={desk?.away?.at} recheck={dock.recheck} />}
          {queue && <HoverCard pin label="Your replies" card={<PendingReplyCard queue={queue} now={link?.sendNow} open={() => dock.go("Questions", { section: "replies" })} />}>
            <button type="button" data-askerdo-pending-replies=""
              aria-label={"Your replies: " + queued + " " + queueWord} className={chip + " " + (queue.held ? "font-medium " + warn : muted)}>
              <Clock3 aria-hidden="true" className="size-3.5" />{queued}<span className="hidden @min-[30rem]/strip:inline">{queueWord}</span></button>
          </HoverCard>}
          {arrivals.length > 0 && <HoverCard card={<ArrivalsCard rows={arrivals} />}>
            <button type="button" data-askerdo-arrivals="" onClick={() => dock.go("Questions", { section: "answered" })} className={chip + " font-medium " + sky.ink}
              aria-label={arrivals.length === 1 ? "New answer to " + arrivals[0]!.name : arrivals.length + " new answers"}>
              <CheckCheck aria-hidden="true" className="size-3.5" />{arrivals.length}<span className="hidden @min-[30rem]/strip:inline">new</span></button>
          </HoverCard>}
          <AgentsPart dock={dock} panel={panel} desk={desk} project={project} sample={sample} />
          {counts && others > 0 && <HoverCard pin label="Also waiting" card={<ElsewhereCard counts={counts} page={project?.page} go={dock.go} />}>
            <button type="button" data-askerdo-elsewhere="" aria-label={others + " more waiting"} className={chip + " " + muted}>
              <span className="relative"><Layers aria-hidden="true" className="size-3.5" />
                {counts.blocking > 0 && <span aria-hidden="true" className="absolute -end-1 -top-1 size-1.5 rounded-full bg-amber-500" />}</span>{others}<span className="hidden @min-[44rem]/strip:inline">elsewhere</span></button>
          </HoverCard>}
          {(context || dock.compacting) && <HoverCard card={<ContextCard data={{ ...dock, context: context ?? null }} plan={dock.timingControl?.plan} limits={dock.limits} />}>
            <button type="button" data-askerdo-context="" data-askerdo-timing-cue={cue && phase} onClick={() => cue && dock.inspectSession ? dock.inspectSession("handoff") : dock.go("Activity", { section: "compactions" })}
              aria-label={dock.compacting ? "Compacting this thread" : cue ?? (pct === null ? "Context use" : "Context " + pct + "% full")}
              className={chip + " " + muted}>
              <span className={dock.compacting ? "motion-safe:animate-pulse" : ""}><Dial value={pct ?? 0} tone={sky.ink} /></span>
              {cue ? <span className="hidden font-medium text-foreground @min-[30rem]/strip:inline">{cue}</span> :
                dock.compacting ? <span className="hidden @min-[25rem]/strip:inline">Compacting</span> : pct !== null && <span className={tight ? "@max-[22rem]/strip:hidden" : ""}>{pct}%</span>}
            </button>
          </HoverCard>}
        </span>
      </div>
      <span aria-live="polite" className="sr-only">{arrivals.length ? "New answers to " + arrivals.map(row => row.name).join(", ") : ""}</span>
      {!sample && <span className="sr-only" role="status" aria-atomic="true">
        {link?.queueChange ? queueText(link.queueChange).label : queue && "Your replies: " + queued + " " + queueWord + "."}
      </span>}
      {link?.queueChange && <QueueWarning change={link.queueChange} />}
    </div>
  </Tooltip.Provider>;
}
