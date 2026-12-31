import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type UIEvent } from "react";
import { isElement, type T3Project } from "./t3Parts";
import { ActivityView } from "./ActivityView";
import { withAway } from "./agents";
import { Away, AwayLine, useAwayState } from "./Away";
import type { ChatCheckpoint } from "./chatCheckpoints";
import { ConnectionBadge, ConnectionDetails, ConnectionNotices, type TrackConnection } from "./ConnectionStatus";
import type { Panel } from "./desktop";
import { readPanelFold, writePanelFold } from "./folds";
import { GuideView } from "./GuideView";
import type { DraftReview } from "./handoffBatch";
import { HandoffView, type DraftRequest } from "./HandoffView";
import type { LocalVersion } from "./localVersion";
import { focusAfterLayout } from "./navigation";
import { NowView } from "./NowView";
import { PickupContext, type Pickup } from "./pickup";
import type { Spot } from "./panelMemory";
import { PanelContext, views, ViewVisible, type PanelData, type View } from "./panelContext";
import { PanelHeader } from "./PanelHeader";
import { PanelSearch } from "./PanelSearch";
import { PanelZoom, usePanelZoom, useZoomWheel, zoomed } from "./panelZoom";
import { QuestionsView } from "./QuestionsView";
import { SampleBar } from "./Sample";
import { agentRequestLabel, type Context, type PlanSignal, type Roster } from "./session";
import type { ActivityProps } from "./SessionActivity";
import { stateOf } from "./sessionState";
import type { StyleAttachment } from "./styleRecord";
import { muted } from "./styles";
import { usePageVisible, useSinceLook } from "./useSinceLook";
import { TracksView } from "./TracksView";
import { usePanelWidth } from "./usePanelWidth";
import type { WorkspaceDock } from "./useDock";
import type { TimingControls } from "./useTiming";
import { ReleaseNotice } from "./ReleaseNotice";
import { VersionNotice } from "./VersionNotice";
import { PageBar, ViewTabs, type TabNote } from "./WorkspaceTabs";

const bodies = { Now: NowView, Questions: QuestionsView, Tracks: TracksView, Activity: ActivityView } as const;
// Positioned, so words kept for screen readers scroll with their view and never lengthen the page.
const scrollArea = "relative min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 wrap-anywhere focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";
const pageTitles = { help: "Help", handoff: "Handoff", search: "Search" } as const;

type Props = ActivityProps & {
  reservedDrafts?: DraftReview | undefined;
  styleNote?: string | undefined;
  styleAttachment?: StyleAttachment | undefined;
  workRequest?: string | undefined;
  version?: LocalVersion | undefined;
  transition?: "clear" | "handoff" | undefined;
  timingControl?: TimingControls | undefined;
  pickup?: Pickup | undefined;
  draftRequest?: DraftRequest | undefined;
  checkpoint?: ChatCheckpoint | undefined;
  connection?: TrackConnection | undefined; recheck?: (() => Promise<void>) | undefined;
  t3Project?: T3Project | undefined;
  logo?: PanelData["session"]["logo"];
  dock: WorkspaceDock; model: string | null; effort?: string | null; branch?: string | null | undefined; title?: string | null | undefined;
  working: boolean; compacting: boolean; context: Context | null; limits: ReactNode;
  board?: PanelData["board"]; boardPanel?: Panel | undefined; project?: PanelData["project"]; questions?: PanelData["questions"];
  count?: number; blocking?: number; track?: string;
  steps?: readonly { id: string; status: string; text: string }[] | undefined;
  signal?: PlanSignal | undefined; roster?: Roster | undefined; agents: number | null; active: boolean; onAgents?: (() => void) | undefined; onChanges?: (() => void) | undefined;
};

export function Workspace({ dock, logo, model, effort, branch, title, working, compacting, context, limits, activity, loadOlder, loading = false, reservedDrafts,
  board: shownBoard, boardPanel, project, questions, checkpoint, track, count = 0, blocking = 0, steps, roster: known, signal, agents, active, onAgents, onChanges,
  connection, recheck, draftRequest, styleNote, styleAttachment, workRequest, version, transition, timingControl, pickup, t3Project }: Props) {
  const roster = withAway(known, boardPanel?.away);
  // An old read is drawn and never acted on.
  const live = shownBoard?.asOf === undefined ? shownBoard : undefined;
  const away = useAwayState((!!shownBoard && !live) || (!live && !!project?.failed), shownBoard?.asOf ?? project?.at);
  const scope = boardPanel?.answerScope;
  const restored = useMemo(() => readPanelFold(scope, "connection"), [scope]);
  const [choice, setChoice] = useState<{ scope: string | undefined; open: boolean }>();
  const details = choice && choice.scope === scope ? choice.open : restored;
  function expand(open: boolean) {
    setChoice({ scope, open });
    writePanelFold(scope, "connection", open);
  }
  const connectionId = useId();
  const toggleAccess = useRef<HTMLButtonElement>(null);
  const rail = useRef<HTMLElement>(null);
  const { style, handle } = usePanelWidth(rail);
  const zoom = usePanelZoom();
  useZoomWheel(rail);
  // A phone keyboard or rotation resizes the panel around the field being typed in.
  // On a desktop the same scroll would pull the list away from the pointer.
  useEffect(() => {
    const view = rail.current?.ownerDocument.defaultView;
    if (!view) return;
    const keep = () => {
      const field = view.document.activeElement;
      if (view.matchMedia("(pointer: coarse)").matches && field?.matches("input, textarea") && rail.current?.contains(field))
        field.scrollIntoView({ block: "nearest" });
    };
    view.addEventListener("resize", keep);
    return () => view.removeEventListener("resize", keep);
  }, []);
  const close = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const ids = useId();
  const example = live ? null : dock.sample;
  const { view, page, target } = dock;
  const showTab = () => rail.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
  const areas = useRef<Partial<Record<Spot, HTMLElement | null>>>({});

  // Only the press that opened the panel brings focus here. A switch or a reload leaves it in the chat.
  const invited = useRef(false);
  useLayoutEffect(() => {
    invited.current = dock.pressed.current;
    dock.pressed.current = false;
    if (invited.current && !target && !page) close.current?.focus({ preventScroll: true });
  }, []);
  const wasSample = useRef(!!example);
  useLayoutEffect(() => {
    if (live && dock.sample) dock.update(null);
    if (wasSample.current && !example && !live) showTab();
    wasSample.current = !!example;
  }, [!!example, !!live, !!dock.sample]);
  // A place further down than what is read so far, sought again as more of the view arrives.
  const sought = useRef<{ top: number; until: number }>(undefined);
  // A link moves the user: to the top of its view, or to the record, which the view itself focuses.
  // The control that was pressed may be hidden now, so focus falls back to the tab.
  const shown = useRef(view);
  useLayoutEffect(() => {
    const moved = shown.current !== view;
    shown.current = view;
    if (!target || page) return;
    sought.current = undefined;
    const area = areas.current[target.view];
    if (!target.record && !target.section) {
      if (area) area.scrollTop = 0;
      if (moved) return focusAfterLayout(rail.current, showTab);
      return;
    }
    const frames = rail.current?.ownerDocument.defaultView;
    if (!frames) return;
    let frame = frames.requestAnimationFrame(() => { frame = frames.requestAnimationFrame(() => {
      if (frames.document.activeElement === frames.document.body) showTab();
    }); });
    return () => frames.cancelAnimationFrame(frame);
  }, [target]);
  // Leaving a page returns to the tab, unless a link inside it asked for a record.
  const lastPage = useRef<{ page: typeof page; target: typeof target }>(undefined);
  useLayoutEffect(() => {
    const from = lastPage.current ?? { page, target };
    if (!lastPage.current && !invited.current) { lastPage.current = from; return undefined; }
    lastPage.current = { page, target };
    if (page && page !== "search") return focusAfterLayout(rail.current, () => back.current?.focus({ preventScroll: true }));
    if (from.page && !page && from.target === target) return focusAfterLayout(rail.current, showTab);
    return undefined;
  }, [page]);
  const spot = page ?? view;
  const seek = () => {
    const area = areas.current[spot], to = sought.current;
    if (!area || !to) return;
    area.scrollTop = to.top;
    if (area.scrollTop >= to.top - 1 || Date.now() > to.until) sought.current = undefined;
  };
  useLayoutEffect(() => {
    sought.current = spot !== "search" && !target?.record && !target?.section
      ? { top: dock.scrolls.current[spot] ?? 0, until: Date.now() + 10000 } : undefined;
    seek();
  }, [spot]);
  useLayoutEffect(seek);
  const settle = () => { sought.current = undefined; };
  const keepScroll = (name: Spot, on: boolean) => ({ onWheel: settle, onPointerDown: settle, onKeyDown: settle,
    ref: (el: HTMLElement | null) => { areas.current[name] = el; },
    onScroll: (event: UIEvent<HTMLElement>) => {
      if (on && !sought.current) dock.scrolls.current[name] = event.currentTarget.scrollTop;
    } });

  const child = !example && agentRequestLabel(signal);
  const status = example ? "Sample" : stateOf({ connection, compacting, working, signal, activity });
  const attention = !example && (status === "Failed" || status === "Needs input" || status === "Approval" || status === "Compacting" ||
    !!child || (signal?.unfinished && !blocking));
  const newDraft = connection?.kind === "draft";
  const rightNow = live && !transition && !newDraft ? boardPanel : undefined;
  const pageVisible = usePageVisible();
  const since = useSinceLook(pageVisible && !example && !page && (view === "Now" || view === "Activity"),
    rightNow ? connection?.look : undefined);

  const data: PanelData = example && dock.samplePanel ? {
    // A sample has no real work to hand off.
    sample: true, target, go: dock.go, open: next => { if (next !== "handoff") dock.show(next); },
    session: { working: false, compacting: false, active: false, model: null, context: null, limits: null, agents: null },
    board: { panel: dock.samplePanel, answer: picked => { dock.update({ ...example, choice: picked, stage: "ready" }); } },
  } : {
    target, go: dock.go, open: dock.show, connection, board: shownBoard, project, transition, t3Project, since,
    session: { working, compacting, active, logo, model, effort, branch, context, limits, steps, signal, roster, agents,
      timing: timingControl, onAgents, onChanges, activity, loadOlder, loading },
    questions: { ...questions, blocking },
    start: shownBoard || connection?.kind === "checking" ? undefined : { sample: () => { dock.update({ stage: "question", started: Date.now() }); dock.go("Tracks"); } },
  };
  const panel = data.board?.panel;
  const waiting = example ? panel?.questions ?? [] : [];
  const asks = example ? waiting.length : count, held = example ? waiting.filter(q => q.blocking).length : blocking;
  const running = example ? panel?.workers?.filter(w => w.status === "running").length ?? 0 : roster?.active ?? agents ?? 0;
  const ready = project?.page?.tracks.totals.ready ?? 0;
  const news = since ? since.new + since.started + since.done : 0;
  const plural = (n: number, one: string, many = one + "s") => n + " " + (n === 1 ? one : many);
  const notes: Partial<Record<View, TabNote>> = {
    Now: { n: running, tone: "running", hint: running ? plural(running, "agent") + " running" : "" },
    Questions: { n: asks, tone: held ? "needsYou" : undefined, hint: asks ? asks + " open" + (held ? ", " + held + " blocking" : "") : "" },
    Tracks: { n: ready, hint: ready ? plural(ready, "track") + " ready to pick up" : "" },
    Activity: { n: news, hint: news ? plural(news, "change") + " since you last looked" : "" },
  };
  const projectName = t3Project?.title ?? project?.page?.project ?? "This project";
  const shownTrack = (example ? panel : boardPanel)?.track ?? project?.page?.tracks.held;
  const name = shownTrack?.name ?? (track && track !== "Questions" ? track : projectName);
  const leave = () => dock.show(undefined);
  const areaKey = example ? "sample" + example.started : "thread";
  return (
    <PanelContext.Provider value={data}>
    <PickupContext.Provider value={example ? null : pickup ?? null}>
    <Away.Provider value={example ? undefined : away}>
    <PanelZoom.Provider value={zoom}>
    {/* Too narrow for both, the panel lies over the chat. A press on what it covers closes it. */}
    <div aria-hidden="true" data-askerdo-backdrop="" onClick={() => dock.toggle()} className="absolute inset-0 z-20 bg-background/60 backdrop-blur-xs @min-[660px]/ado:hidden" />
    <aside ref={rail} id={dock.id} style={style} aria-label="AskerDo" onKeyDown={event => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        event.stopPropagation();
        dock.show("search");
        return;
      }
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // A card or menu drawn outside the panel closes itself.
      if (!event.currentTarget.contains(event.target as Node)) return;
      // So does one that just opened and has no focus yet.
      if (event.currentTarget.querySelector('[aria-haspopup][aria-expanded="true"]')) return;
      if (page !== "search" && isElement(event.target) && event.target.matches("input, textarea")) return;
      event.stopPropagation();
      if (page) leave();
      else if (details && !example) { expand(false); toggleAccess.current?.focus({ preventScroll: true }); }
      else dock.toggle();
    }} className="absolute inset-y-0 end-0 z-30 flex min-h-0 w-full min-w-0 max-w-md flex-col border-s border-border bg-background text-xs text-foreground shadow-xl @min-[660px]/ado:relative @min-[660px]/ado:z-auto @min-[660px]/ado:w-(--resizable-width) @min-[660px]/ado:max-w-none @min-[660px]/ado:shrink-0 @min-[660px]/ado:shadow-none">
      <div role="separator" tabIndex={0} aria-label="Width of the AskerDo panel" aria-orientation="vertical" title="Drag to resize. Double-click for the usual width." {...handle}
        className="group absolute inset-y-0 start-0 z-40 hidden w-2 cursor-col-resize touch-none select-none outline-none @min-[660px]/ado:block">
        <span aria-hidden className="pointer-events-none absolute inset-y-0 start-0 w-0.5 bg-transparent transition-colors group-hover:bg-foreground/25 group-focus-visible:bg-primary group-active:bg-primary" />
      </div>
      <div className="@container/workspace flex min-h-0 flex-1 flex-col" style={zoomed(zoom)}>
      <PanelHeader name={name} track={shownTrack?.id} project={projectName} status={status} state={attention ? "needsYou" : status === "Failed" ? "failed" : working && !example ? "running" : "waiting"}
        data={{ connection, title: title ?? null, model, effort: effort ?? null, branch: branch ?? null, working, compacting, agents, roster, steps, activity, signal, context }}
        count={asks} blocking={held} band={rightNow?.bandColour} page={page} turn={dock.show}
        closeRef={close} close={dock.toggle} showConnection={connection && !example ? () => expand(true) : undefined}
        badge={connection && !example && <ConnectionBadge connection={connection} open={details} controls={connectionId}
          trigger={toggleAccess} toggle={() => expand(!details)} />} />
      {details && connection && !example && <ConnectionDetails id={connectionId} failed={project?.failed} connection={connection} recheck={recheck} />}
      {!example && <ReleaseNotice release={connection?.release} />}
      {!example && <VersionNotice version={version} follows={connection && ["draft", "checking"].includes(connection.kind) ? null : connection?.follows} />}
      {!example && connection && <ConnectionNotices connection={connection} />}
      {!example && <AwayLine why={connection?.warning ? connection.title : "The board is not answering"} />}
      {example && <SampleBar example={example} update={dock.update} go={dock.go} />}
      {page ? <PageBar title={pageTitles[page]} to={view} back={leave} backRef={back} /> :
        <ViewTabs id={ids} view={view} change={dock.select} notes={notes} />}
      {page === "search" && <div className="flex min-h-0 flex-1 flex-col"><PanelSearch /></div>}
      {views.map(name => {
        const Body = bodies[name], on = view === name && !page;
        return <div key={name + areaKey} {...keepScroll(name, on)} role="tabpanel" id={ids + name} aria-label={name} tabIndex={-1} hidden={!on} className={scrollArea}>
          <ViewVisible.Provider value={on && pageVisible}><Body /></ViewVisible.Provider>
        </div>;
      })}
      {!example && <section {...keepScroll("handoff", page === "handoff")} aria-label="Handoff" id={ids + "Handoff"} hidden={page !== "handoff"} className={scrollArea}>
        {newDraft ? <div className="space-y-2 rounded-xl border border-border bg-card p-3">
          <h3 className="font-medium">No work to hand off yet</h3>
          <p className={muted}>After the first turn, open questions, the plan and agent activity are checked here.</p>
        </div> : <HandoffView reservedDrafts={reservedDrafts} transition={transition} data={{ working, compacting, context, roster, signal, activity, agents, steps }}
          active={active} agents={onAgents} count={count} blocking={blocking} draft={draftRequest}
          checkpoint={page === "handoff" ? checkpoint : undefined}
          paired={!!live} panel={boardPanel} visit={dock.visit}
          session={() => dock.go("Now")} questions={() => dock.go("Questions")}
          compactions={() => dock.go("Activity", { section: "compactions" })} />}
      </section>}
      <section {...keepScroll("help", page === "help")} aria-label="Help" id={ids + "Help"} hidden={page !== "help"} className={scrollArea}>
        <GuideView version={version} release={connection?.release} review={page === "help" ? connection?.review : undefined} finish={page === "help" ? connection?.finish : undefined}
          styleNote={boardPanel?.styleNote ?? styleNote} attachment={styleAttachment} workRequest={workRequest} draft={draftRequest} working={working} />
      </section>
      </div>
    </aside>
    </PanelZoom.Provider>
    </Away.Provider>
    </PickupContext.Provider>
    </PanelContext.Provider>
  );
}
