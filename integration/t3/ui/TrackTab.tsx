import { ArrowLeft, ArrowUpRight, ChevronRight, CircleHelp, Flag, History, LoaderCircle, LockKeyhole, Map as MapIcon, MilestoneIcon, PackagePlus, Pause, PencilLine, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { watchSize } from "./t3Parts";
import { WriteButton } from "./Away";
import { finishHeld, type Panel } from "./desktop";
import { rememberPanelFold } from "./folds";
import { age } from "./format";
import { HoverCard, Tooltip } from "./HoverCard";
import { onTask, onTaskWords, stepsOf } from "./onTask";
import { violet } from "./palette";
import { letTrackGo, mayLetGo } from "./letGo";
import { usePanel, type PanelData } from "./panelContext";
import { foldScope } from "./paneContext";
import { gatesOf } from "./questionDesk";
import { RecordLink, RecordNumber, taskWords, WithNumbers } from "./RecordLink";
import { Meter, StepBar } from "./SharedParts";
import { stateColors } from "./stateColors";
import { StationMark, type MarkKind } from "./StationRow";
import { muted, pressable, tiny } from "./styles";
import { FinishHeld, FinishTrack } from "./TrackActions";
import { handoffDraftKind, HandoffTrack } from "./TrackHandoff";
import { TrackPickup } from "./TrackPickup";
import { NothingReady, StationRail, useWidth } from "./TrackMap";
import { SharedSettings } from "./TrackSettings";

const heading = tiny + " " + muted;
const more = pressable + " min-h-7 px-1.5 font-medium " + violet;
type Board = NonNullable<PanelData["board"]>;
type LetGo = "handoff" | "park" | "finish";
type Pressed = { kind: LetGo; status: "pending" | "saved" | "waiting" | "held" | "asked" | "refused"; says?: string | undefined };
const kinds: [LetGo, string, typeof Pause][] = [["handoff", "Hand off", MilestoneIcon], ["park", "Park", Pause], ["finish", "Finish", Flag]];

// One task on a line that opens it on the map.
function TaskLine({ id, name, mark, review, note, steps, open }: { id: string; name: string; mark: MarkKind; review?: boolean | undefined;
  note?: ReactNode; steps?: { done: number; total: number } | undefined; open: () => void }) {
  return <li><button type="button" onClick={open} data-askerdo-open-task={id} aria-label={"Show " + name + ", " + id + " on the map"}
    className={pressable + " flex min-h-9 w-full min-w-0 items-start gap-2.5 px-1.5 py-1.5 text-start"}>
    <StationMark kind={mark} review={review} className="mt-0.5 size-3.5" />
    <span className="min-w-0 flex-1"><span className="flex min-w-0 items-baseline gap-1.5"><bdi className="line-clamp-2 min-w-0 font-medium wrap-anywhere">{name}</bdi><RecordNumber within id={id} onOpen={open} tabIndex={-1} /></span>
      {note && <span className="block truncate text-xs">{note}</span>}</span>
    {steps && <span className="mt-1 flex w-16 shrink-0 flex-col items-end gap-1 text-xs leading-none tabular-nums text-muted-foreground">{steps.done} of {steps.total}<span className="w-full"><StepBar steps={steps} /></span></span>}
  </button></li>;
}

function Goal({ goal, earlier }: { goal: string; earlier: string | undefined }) {
  const [full, show] = useState(false), [cut, setCut] = useState(false);
  const text = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = text.current;
    if (!el || full) return;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    return watchSize(el, measure);
  }, [goal, full]);
  const long = cut || full;
  return <div className="text-[0.8125rem] leading-relaxed">
    {goal ? <p ref={text} className={"whitespace-pre-line wrap-anywhere " + (full ? "" : "line-clamp-3")}><bdi>{goal}</bdi></p> : <p className={muted}>No goal written yet.</p>}
    {(long || earlier) && <p className="-ms-1.5 flex flex-wrap text-xs">
      {long && <button type="button" aria-expanded={full} className={more} onClick={() => show(!full)}>{full ? "Show less" : "Show all"}</button>}
      {earlier && <HoverCard pin label="The goal before" card={<div className="space-y-1 p-3.5"><p className={heading}>Before</p><p className="whitespace-pre-line"><bdi>{earlier}</bdi></p></div>}>
        <button type="button" className={more}>See the goal before</button></HoverCard>}</p>}
  </div>;
}

// Work this stretch turned up, so nothing found on the way is lost. What is still open comes first.
function FoundWork({ found, track }: { found: NonNullable<Panel["track"]["found"]>; track: Panel["track"] }) {
  const total = found.here + found.elsewhere + found.unplaced;
  if (!total) return null;
  const rows = new Map(track.map?.rows.map(row => [row.id, row]));
  const tasks = [...found.tasks.filter(task => task.state === "open"), ...found.tasks.filter(task => task.state !== "open")];
  const rest = [found.here > tasks.length && found.here - tasks.length + " more here", found.elsewhere && found.elsewhere + " on other tracks", found.unplaced && found.unplaced + " on no track yet"].filter(Boolean);
  return <details data-askerdo-found="" className="group/found text-xs">
    <summary className={pressable + " flex min-h-9 cursor-pointer list-none items-center gap-2 px-1.5 [&::-webkit-details-marker]:hidden"}>
      <PackagePlus aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 font-medium">{found.handoff ? "Added since the last handoff" : "Added since the track began"}</span>
      {found.unplaced > 0 && <span className={"shrink-0 " + stateColors.needsYou.ink}>{found.unplaced} on no track yet</span>}
      <span className={"shrink-0 tabular-nums " + muted}>{total} {total === 1 ? "task" : "tasks"}</span>
      <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground group-open/found:rotate-90" />
    </summary>
    <div className="px-1.5 pb-2">
      <ul>{tasks.map(task => {
        const row = rows.get(task.id), past = task.state !== "open";
        return <li key={task.id} className="flex min-h-7 min-w-0 items-center gap-2">
          <span className="grid w-4 shrink-0 place-items-center">{task.state === "dropped" ? <X role="img" aria-label="Dropped" className="size-3.5 text-muted-foreground" /> :
            <StationMark kind={past ? "done" : row?.state ?? "waiting"} review={row?.review} className="size-3.5" />}</span>
          <RecordLink id={task.id} name={task.name} row className={"flex-1 " + (past ? "font-normal" : "") + (task.state === "dropped" ? " text-muted-foreground [&>bdi]:line-through" : "")} />
          {task.state === "done" && <span className="sr-only">Done</span>}</li>;
      })}</ul>
      {rest.length > 0 && <p className={"ps-6 pt-1 " + muted}>{rest.join(", ")}</p>}
    </div>
  </details>;
}

// What the last thread to hold the track left, and the page that has all of it.
function LastHandoff({ panel }: { panel: Panel }) {
  const last = panel.handoffs?.[0];
  if (!last?.focus) return null;
  return <details ref={rememberPanelFold(panel.answerScope, "pickup")} data-askerdo-pickup="" className="group/pickup text-xs">
    <summary className={pressable + " flex min-h-9 cursor-pointer list-none items-center gap-2 px-1.5 [&::-webkit-details-marker]:hidden"}>
      <History aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 font-medium">What the last thread left</span>
      <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground group-open/pickup:rotate-90" /></summary>
    <div className="space-y-2 ps-7 pe-1.5 pb-2">
      <p className="whitespace-pre-line wrap-anywhere"><bdi>{last.focus}</bdi></p>
      <RecordLink id={last.id} name="The whole note" path={last.path} /></div>
  </details>;
}

const gaps = {
  older: "This board does not send the list of tasks, so there is no map. Update the board to see it.",
  mismatch: "The board's list and counts did not agree just now, so the map is hidden. It comes back with the next read that agrees.",
};

// This thread's track: why it exists, how far it is, what is in hand, and what can be done with it.
export function ThisTrack({ board, openMap }: { board: Board; openMap: (target?: { record?: string; section?: string }) => void }) {
  const { go, open, sample = false, project, questions, connection } = usePanel();
  const { panel } = board;
  const { track } = panel;
  const { map, facts } = track;
  const live = !sample, holder = panel.answerHere;
  const ours = project?.page?.tracks.held?.id === track.id ? project.page.tracks.held : undefined;
  const box = useRef<HTMLElement>(null);
  const width = useWidth(box), wide = width >= 720;
  const canLetGo = live && mayLetGo(board);
  const canFinish = !!(board.finishTrack && live && holder);
  // A half-written note opens again by itself.
  const [doing, act] = useState<LetGo | undefined>(() => canLetGo ? handoffDraftKind(panel.answerScope, track.id) : undefined);
  const bar = useRef<HTMLDivElement>(null), closed = useRef(false);
  const close = () => { closed.current = true; act(undefined); };
  useLayoutEffect(() => { if (!doing && closed.current) { closed.current = false; bar.current?.querySelector<HTMLElement>("[data-askerdo-form]")?.focus(); } }, [doing]);
  const [pressed, setPressed] = useState<Pressed>(), busy = useRef(false);
  const inHand = track.inHand ?? [];
  const mine = new Set(inHand.map(task => task.id));
  const rows = new Map(map?.rows.map(row => [row.id, row]));
  const others = map?.rows.filter(row => (row.state === "running" || row.state === "unconfirmed") && !mine.has(row.id)) ?? [];
  const work = [...inHand.map(task => ({ ...task, other: false })), ...others.map(row => ({ id: row.id, name: row.name, unconfirmed: row.state === "unconfirmed", other: !!row.otherSession }))];
  const gated = gatesOf(panel, questions?.desk);
  const held = finishHeld(track), since = age(facts?.since), left = track.total - track.done;
  const waiting = questions?.desk?.cards.filter(card => card.track === track.id) ?? [];
  const button = "inline-flex min-h-8 items-center gap-1.5 rounded-md bg-foreground/5 px-2.5 font-medium hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-ring aria-expanded:bg-foreground aria-expanded:text-background";
  const drift = holder && panel.drift && (panel.drift.missing > 0 || panel.drift.long > 0) ? panel.drift : undefined;
  // One press acts, with a note made from what is known. A press while one is on its way sends nothing.
  async function letGo(kind: LetGo) {
    if (busy.current) return;
    if (kind === "finish" && (left > 0 || held)) return setPressed(pressed?.status === "held" ? undefined : { kind, status: "held" });
    busy.current = true;
    setPressed({ kind, status: "pending" });
    let status: Pressed["status"] = "saved", says: string | undefined;
    try {
      ({ status, says } = kind === "finish" ? await board.finishTrack!("") : await letTrackGo(kind, board));
    } catch (error) { status = "refused"; says = error instanceof Error ? error.message : undefined; }
    busy.current = false;
    setPressed({ kind, status, says });
  }
  const can = (kind: LetGo) => kind === "finish" ? canFinish : canLetGo;
  // One that waits for agents is told above the panel, where it can be called off.
  const waits = !!connection?.letting && !connection.letting.failed;
  const offered = kinds.filter(([kind]) => can(kind)), sending = waits || pressed?.status === "pending" || pressed?.status === "saved";
  const tips: Record<LetGo, string> = { handoff: "Lets " + track.id + " go with a short note, so another thread can go on with it. You can pick it up again",
    park: "Sets " + track.id + " aside. You can pick it up again",
    finish: left ? left + (left === 1 ? " task is" : " tasks are") + " still open" : held ? "Finished work still needs a review" : "Closes " + track.id + (waiting.length ? ". Still open: " + waiting[0]!.name + (waiting.length > 1 ? " and " + (waiting.length - 1) + " more" : "") : "") + ". You can open it again" };

  return <section ref={box} data-askerdo-track={track.id} tabIndex={-1} aria-label="This thread's track"
    className="scroll-mt-16 rounded-2xl border border-border bg-card p-3.5 text-xs focus-visible:outline-2 focus-visible:outline-ring">
    <div className={wide ? "grid grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)] gap-x-8 gap-y-4" : "space-y-4"}>
      <div className="min-w-0 space-y-4">
        <header className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={heading}>{holder === false ? "Another thread has this track" : "This thread's track"}</span>
            {since && holder !== false && <span className={"text-xs tabular-nums " + muted}>for {since}</span>}
            {board.asOf !== undefined && <span data-askerdo-track-as-of="" className={"tabular-nums " + stateColors.needsYou.ink}>as of {age(board.asOf) ? age(board.asOf) + " ago" : "a moment ago"}</span>}
            {project?.page?.tracks.held?.onHold && <span className={"rounded px-1.5 py-0.5 text-xs font-medium " + stateColors.needsYou.badge}>On hold</span>}
            {facts?.stalled && <Tooltip text="Nothing on it has moved for days."><span tabIndex={0} className={"rounded px-1.5 py-0.5 text-xs font-medium focus-visible:outline-2 " + stateColors.needsYou.badge}>Stalled</span></Tooltip>}
            {ours && <span className="ms-auto empty:hidden"><TrackPickup track={ours} /></span>}
          </div>
          <h3 className="text-base leading-snug font-semibold"><RecordLink id={track.id} name={track.name} page lines={2} className="font-semibold" /></h3>
          <Goal goal={track.goal} earlier={facts?.previousGoal} />
        </header>

        {map && track.total > 0 ? <button type="button" data-askerdo-open-map="" onClick={() => openMap()}
          className="group/map block w-full space-y-2 rounded-xl border border-border bg-background p-3 text-start hover:border-foreground/25 focus-visible:outline-2 focus-visible:outline-ring">
          <span className="flex flex-wrap items-baseline justify-between gap-x-2 whitespace-nowrap tabular-nums"><span className="text-sm font-semibold">{track.done} of {track.total} done</span>
            <span className={"inline-flex items-center gap-1 self-center font-medium " + violet}><MapIcon aria-hidden="true" className="size-3.5" />Open the map<ChevronRight aria-hidden="true" className="size-3.5 group-hover/map:translate-x-0.5 motion-safe:transition-transform" /></span></span>
          <StationRail track={track} />
          <span className={"flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums empty:hidden " + muted}>
            {map.counts.running > 0 && <span className={stateColors.running.ink}>{map.counts.running} running</span>}
            {map.counts.unconfirmed > 0 && <span className={stateColors.needsYou.ink}>{map.counts.unconfirmed} without a report</span>}
            {map.counts.ready > 0 && <span className="text-foreground">{map.counts.ready} ready</span>}
            {map.counts.waiting > 0 && <span>{map.counts.waiting} waiting</span>}
            {map.reviewDue && <span className={stateColors.review.ink}>Review due</span>}
            {held && <span className={"inline-flex items-center gap-1 " + stateColors.needsYou.ink}><LockKeyhole aria-hidden="true" className="size-3" />Finish held for a review</span>}
          </span>
        </button> : <div className="space-y-2" data-askerdo-map-gap={track.mapGap ?? ""}>
          {track.total > 0 ? <><p className="text-sm font-semibold tabular-nums">{track.done} of {track.total} done</p><Meter value={100 * track.done / track.total} tone="done" />
            <p className={muted}>{track.mapGap ? gaps[track.mapGap] : "The list of tasks is not available right now, so there is no map."}</p></> : <p className={muted}>No tasks on this track yet.</p>}
          {held && <p data-askerdo-gap-held="" className={"flex items-center gap-1.5 " + stateColors.needsYou.ink}><LockKeyhole aria-hidden="true" className="size-3.5" />Finish held. Finished work still needs a review.</p>}
        </div>}

        {gated.length > 0 && <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/[.07] py-2 ps-3 pe-2" data-askerdo-waits-on-you="">
          <CircleHelp aria-hidden="true" className={"size-4 shrink-0 " + stateColors.needsYou.ink} />
          <p className="min-w-0 flex-1"><span className={"block text-xs font-medium " + stateColors.needsYou.ink}>{gated.length === 1 ? "Work waits for your answer" : gated.length + " answers hold up work"}</span>
            <bdi className="line-clamp-2 font-medium wrap-anywhere">{gated[0]!.ask}</bdi></p>
          <button type="button" onClick={() => go("Questions", { record: gated[0]!.id })} aria-label={"Answer " + gated[0]!.id}
            className="min-h-8 shrink-0 rounded-md bg-amber-500 px-3 font-semibold text-[#1c1200] hover:bg-amber-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Answer</button></div>}

        {(left > 0 || work.length > 0) && <div className={width >= 1000 || (!wide && width >= 560) ? "grid grid-cols-2 gap-6" : "space-y-3"}>
          <section aria-label="In hand" className="min-w-0"><h4 className={heading + " mb-1 px-1.5"}>In hand</h4>
            {work.length ? <ul>{work.slice(0, 4).map(task => {
              const step = track.work?.find(row => row.id === task.id)?.checks.find(check => check.state === "current")?.text;
              const asks = gated.some(q => q.waiting.some(row => row.id === task.id)), who = onTask(track, task.id);
              const by = who ? onTaskWords(who, task.name) : task.other ? "Another thread" : undefined;
              return <TaskLine key={task.id} id={task.id} name={task.name} review={rows.get(task.id)?.review} steps={stepsOf(track, task.id)}
                mark={asks ? "asks" : task.unconfirmed ? "unconfirmed" : "running"} open={() => openMap({ record: task.id })}
                note={asks ? <span className={stateColors.needsYou.ink}>Waits for your answer</span> : task.unconfirmed ? <span className={stateColors.needsYou.ink}>{taskWords.unconfirmed[0]}</span> :
                  by || step ? <>{by && <bdi className="text-muted-foreground">{by}{step && ". "}</bdi>}{step && <span className={stateColors.running.ink}><WithNumbers within tabIndex={-1} look="text-xs">{step}</WithNumbers></span>}</> : undefined} />;
            })}</ul> : <p className={"px-1.5 " + muted}>{track.inHand ? "Nothing is being worked on right now." : "This board does not say which tasks are being worked on."}</p>}
            {work.length > 4 && <button type="button" className={more} onClick={() => openMap({ section: "map" })}>{work.length - 4} more on the map</button>}
          </section>
          <section aria-label="Next" className="min-w-0"><h4 className={heading + " mb-1 px-1.5"}>Next</h4>
            {track.ready.length ? <ul>{track.ready.slice(0, 3).map(task => <TaskLine key={task.id} id={task.id} name={task.name} review={rows.get(task.id)?.review} mark="ready" open={() => openMap({ record: task.id })} />)}</ul> :
              <p className={"px-1.5 " + muted}>{!left ? "Everything here is done." : <NothingReady gates={gated} working={work.some(task => !gated.some(q => q.waiting.some(row => row.id === task.id)))} />}</p>}
            {track.ready.length > 3 && <button type="button" className={more} onClick={() => openMap({ section: "ready" })}>All {track.ready.length} that can start</button>}
          </section>
        </div>}
      </div>

      <div className={"min-w-0 space-y-2 " + (wide ? "border-s border-foreground/10 ps-6" : "border-t border-foreground/10 pt-3")}>
        <LastHandoff panel={panel} />
        {track.found && <FoundWork found={track.found} track={track} />}
        {!sample && <SharedSettings panel={panel} locate={board.locateBoard} scope={foldScope(panel, sample)} />}
        {drift && <p data-askerdo-drift="" className={"rounded-lg px-2.5 py-2 " + stateColors.needsYou.badge}>
          {[drift.missing > 0 && drift.missing + (drift.missing === 1 ? " file named in this project's instructions is gone" : " files named in this project's instructions are gone"),
            drift.long > 0 && drift.long + (drift.long === 1 ? " rule is" : " rules are") + " too long to be read whole"].filter(Boolean).join(", and ")}. The AskerDo doctor in Claude can fix this.</p>}
      </div>
    </div>

    {(canLetGo || canFinish) && <div className="mt-4 space-y-3 border-t border-foreground/10 pt-3">
      {!doing && <div ref={bar} role="group" aria-label={"Actions for " + track.id + " " + track.name} className="flex flex-wrap gap-1.5">
        {offered.map(([kind, word, Glyph]) => <WriteButton key={kind} tip={tips[kind]} className={button + " disabled:opacity-60"} disabled={sending} onClick={() => void letGo(kind)}>
          {sending && !waits && pressed?.kind === kind ? <LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" /> : <Glyph aria-hidden="true" className="size-3.5" />}{word}</WriteButton>)}
        {offered.length > 0 && <WriteButton tip="Write what the next thread should know, or what brings a parked track back, before it goes" data-askerdo-form="" disabled={sending} className={more + " inline-flex min-h-8 items-center gap-1.5 disabled:opacity-60"}
          onClick={() => { setPressed(undefined); act(offered[0]![0]); }}><PencilLine aria-hidden="true" className="size-3.5" />Add a note first</WriteButton>}
      </div>}
      {pressed?.status === "held" && (left > 0 || held) && <FinishHeld track={track} show={section => openMap(section ? { section } : undefined)} close={() => setPressed(undefined)} />}
      {pressed?.says && !sending && <p role={pressed.status === "refused" ? "alert" : "status"} className={pressed.status === "refused" ? stateColors.needsYou.ink : muted}>{pressed.says}</p>}
      {doing && <div className="max-w-2xl rounded-xl border border-border bg-background p-3" onKeyDown={event => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}>
        {offered.length > 1 && <div role="group" aria-label="What to do with the track" className="mb-3 flex gap-0.5">{offered.map(([kind, word]) =>
          <button key={kind} type="button" aria-pressed={doing === kind} onClick={() => act(kind)}
            className={pressable + " min-h-7 px-2 text-muted-foreground aria-pressed:bg-foreground/10 aria-pressed:font-medium aria-pressed:text-foreground"}>{word}</button>)}</div>}
        {(doing === "handoff" || doing === "park") && canLetGo && <><HandoffTrack key={panel.answerScope} start={doing} close={close} scope={panel.answerScope!} track={track.id} submit={board.handoffTrack!}
          drafting={board.handoffDraft} ask={board.draftText} />
          <button type="button" className={more + " mt-2 -ms-1.5 inline-flex items-center gap-1"} onClick={() => open("handoff")}>Is it safe to hand off now?<ArrowUpRight aria-hidden="true" className="size-3.5" /></button></>}
        {doing === "finish" && canFinish && <FinishTrack key={panel.answerScope} panel={panel} waiting={(questions?.desk?.cards.filter(card => card.mine).length ?? 0) + (questions?.desk?.asleep.length ?? 0)} finish={board.finishTrack!} close={close} show={section => openMap(section ? { section } : undefined)} />}
      </div>}
    </div>}
  </section>;
}

// The page over the Tracks view that holds the whole map.
export function MapPage({ name, id, back, children }: { name: string; id: string; back: () => void; children: ReactNode }) {
  return <div className="space-y-3" onKeyDown={event => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    back();
  }}>
    <div className="flex min-w-0 items-center gap-1.5">
      <Tooltip text="Back to all tracks"><button type="button" data-askerdo-map-back="" aria-label="Back to all tracks" onClick={back} className={pressable + " grid size-8 shrink-0 place-items-center"}><ArrowLeft aria-hidden="true" className="size-4" /></button></Tooltip>
      <h3 className="flex min-w-0 text-sm font-semibold"><RecordLink id={id} name={name} page className="font-semibold" /></h3>
    </div>
    {children}
  </div>;
}
