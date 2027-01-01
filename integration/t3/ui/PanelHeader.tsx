import { ALargeSmall, AlarmClock, ArrowUpRight, Bell, Bot, CircleHelp, Copy, Ellipsis, GitBranch, History, Inbox, LayoutDashboard, LoaderCircle, MessageCircleQuestion,
  Milestone, Plug, Route, Search, SlidersHorizontal, X, type LucideIcon } from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger, Popover, PopoverPopup, PopoverTrigger, ProjectIcon, useWindow } from "./t3Parts";
import { bandGround } from "./bandGround";
import { Dial } from "./cardParts";
import { ContextCard, fullness } from "./ContextCards";
import { HealthChip } from "./HealthChip";
import { HoverCard, Tooltip } from "./HoverCard";
import { Mark } from "./Mark";
import { amber, sky } from "./palette";
import { boardLocator, usePanel, type Page, type View } from "./panelContext";
import { Zoomed, ZoomItems } from "./panelZoom";
import { ProgressStrip } from "./ProgressStrip";
import { sys } from "./system";
import { useBoardPage } from "./RecordLink";
import { StateCard } from "./SessionCards";
import type { Session } from "./sessionState";
import { BOARD_COMMAND, NOTIFY_COMMAND, settingsPath, SETTINGS_COMMAND } from "./settingsMap";
import { StateDot } from "./SharedParts";
import type { WorkState } from "./stateColors";
import { muted, pressable, rule } from "./styles";
import { TimingEditor } from "./TimingEditor";
import { TrackSwitcher } from "./TrackSwitcher";

const iconButton = pressable + " size-7 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground aria-expanded:bg-foreground/5 aria-pressed:bg-foreground/10 aria-pressed:text-foreground pointer-coarse:size-10";
const always = " inline-flex";
// Below this the track's name needs the room, so all but Search waits under More.
const wideOnly = " hidden @min-[36rem]/workspace:inline-flex";
const chip = pressable + " inline-flex h-6 shrink-0 items-center gap-1.5 px-1.5 text-xs tabular-nums aria-expanded:bg-foreground/5 pointer-coarse:h-9";
const cardAction = pressable + " flex w-full items-center gap-2 px-2 py-1.5 text-start font-medium pointer-coarse:min-h-11";

function CardAction({ icon: Icon, children, note, onClick }: { icon: LucideIcon; children: ReactNode; note?: ReactNode; onClick: () => void }) {
  return <button type="button" className={cardAction} onClick={onClick}>
    <Icon aria-hidden="true" className={"size-3.5 shrink-0 " + muted} /><span className="min-w-0 flex-1 truncate">{children}</span>
    {note != null && <span className="shrink-0 tabular-nums">{note}</span>}
  </button>;
}

// The project's own icon opens what the whole project holds. AskerDo's mark stands in only where T3 knows no project.
function ProjectMark({ count, blocking, name }: { count: number; blocking: number; name: string }) {
  const { go, project, t3Project } = usePanel();
  const page = project?.page, elsewhere = page?.totals.questions ?? 0, held = page?.totals.blocking ?? 0, calls = page?.totals.calls ?? 0;
  const line = (icon: LucideIcon, label: string, n: number, view: View, warn = false, section?: string) =>
    <CardAction icon={icon} note={<span className={n ? warn ? amber + " font-semibold" : "font-semibold" : muted}>{n}</span>} onClick={() => go(view, section ? { section } : undefined)}>{label}</CardAction>;
  return <HoverCard pin label="The whole project" card={<div className="p-2">
    <p className="px-2 pt-1 pb-1.5 font-semibold"><bdi>{name}</bdi></p>
    {line(MessageCircleQuestion, "Questions in this thread", count, "Questions", blocking > 0)}
    {page ? <>
      {line(MessageCircleQuestion, "Questions elsewhere", elsewhere, "Questions", held > 0, "elsewhere")}
      {line(Inbox, "Decisions only you can make", calls, "Now", calls > 0)}
      {line(Route, "Tracks ready to pick up", page.tracks.totals.ready, "Tracks")}
    </> : <p className={"px-2 py-1.5 " + muted}>{project?.failed ?? "The rest of the project has not been read yet."}</p>}
    {blocking + held > 0 && <p className={"mx-2 mt-1 border-t border-foreground/10 pt-2 " + amber}>{[blocking && blocking + " here", held && held + " elsewhere"].filter(Boolean).join(" and ")} {blocking + held === 1 ? "holds" : "hold"} up work</p>}
  </div>}>
    <button type="button" data-askerdo-project-mark="" aria-label={"Project " + name}
      className={pressable + " relative -top-px flex h-8 shrink-0 items-center px-1 pointer-coarse:h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center"}>
      {t3Project ? <ProjectIcon project={t3Project} className="size-6" /> : <Mark count={count} blocking={blocking} />}
    </button>
  </HoverCard>;
}

function ContextChip() {
  const { session, transition, go } = usePanel();
  const { context, compacting, activity, limits } = session;
  const { pct } = fullness(context);
  return <HoverCard pin label="Context and limits" card={<div>
    <ContextCard data={{ context, model: session.model, effort: session.effort ?? null, activity, compacting,
      timing: transition ? undefined : session.timing?.reading }} plan={session.timing?.plan} />
    <div className="space-y-2 px-3 pb-3">
      <div className={rule}>{limits}</div>
      <CardAction icon={History} note={activity?.compactions ?? 0} onClick={() => go("Activity", { section: "compactions" })}>Compactions</CardAction>
    </div>
  </div>}>
    <button type="button" data-askerdo-context="" aria-label={compacting ? "Compacting now" : pct !== null ? "Context " + pct + "% full" : "Context and limits"}
      className={chip + " " + muted}>
      <span className={compacting ? "motion-safe:animate-pulse" : ""}><Dial value={pct ?? 0} tone={sky.ink} /></span>
      {pct !== null && <span>{pct}%</span>}
    </button>
  </HoverCard>;
}

function StateChip({ status, state, data }: { status: string; state: WorkState; data: Session }) {
  const { session } = usePanel();
  return <HoverCard pin label="This thread" card={<div>
    <StateCard data={data} />
    {(session.onAgents || (session.branch && session.onChanges)) && <div className="px-1.5 pb-2">
      {session.onAgents && <CardAction icon={Bot} onClick={session.onAgents}>Open T3's agents</CardAction>}
      {session.branch && session.onChanges && <CardAction icon={GitBranch} onClick={session.onChanges}>Open the changes on <bdi>{session.branch}</bdi></CardAction>}
    </div>}
  </div>}>
    <button type="button" data-askerdo-state="" aria-label={"This thread. " + status} className={chip + " -ms-1 " + (state === "needsYou" ? amber : muted)}>
      <StateDot state={state} /><span className="@max-[13rem]/workspace:sr-only">{status}</span>
    </button>
  </HoverCard>;
}


// The pages of the board the header opens, each with the command that opens it signed in and what the notice calls it.
const doors = { board: [BOARD_COMMAND, "Your board opens"], settings: [SETTINGS_COMMAND, "Settings open on your board"],
  notifications: [NOTIFY_COMMAND, "Notifications are set on your board"] } as const;
type Door = keyof typeof doors;

// The board and its settings open in the browser. A thread that cannot name its board gets the command that opens the page.
function useBoardDoor() {
  const data = usePanel();
  const { navigator } = useWindow();
  const page = useBoardPage(boardLocator(data));
  const [help, show] = useState<"command" | "copied" | "manual">();
  const [to, aim] = useState<Door>("board");
  const [command, opens] = doors[to];
  async function open(next: Door) {
    aim(next);
    if (!page.open) return show("command");
    show(undefined);
    await page.open({ path: next === "board" ? "/" : next === "settings" ? settingsPath(data.board?.panel.track.id) : "/notifications" });
  }
  async function copy() {
    try { await navigator.clipboard.writeText(command); show("copied"); } catch { show("manual"); }
  }
  const state = help ?? (page.state === "failed" ? "failed" : "ready");
  const text = { ready: "", failed: "The board did not answer. Try again, or run the command in " + sys.shell + ".",
    command: opens + ", in the browser. Run this command in " + sys.shell + " to sign in.",
    copied: "Copied. Run it in " + sys.shell + ".", manual: "Copy this command and run it in " + sys.shell + "." }[state];
  const notice = text && <div role="status" data-askerdo-settings={state} className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-3 py-2">
    <span className="min-w-40 flex-1">{text}</span>
    {state === "manual" && <code tabIndex={0} className="rounded bg-foreground/5 px-1.5 py-1 select-all wrap-anywhere">{command}</code>}
    {state === "failed" && <button type="button" className={pressable + " px-2 py-1 font-medium"} onClick={() => void open(to)}>Try again</button>}
    {state !== "copied" && state !== "manual" && <button type="button" className={pressable + " inline-flex items-center gap-1.5 px-2 py-1 font-medium"} onClick={() => void copy()}>
      <Copy aria-hidden="true" className="size-3" />Copy command</button>}
    <button type="button" aria-label="Dismiss" className={pressable + " p-1"} onClick={() => { show(undefined); page.dismiss(); }}><X aria-hidden="true" className="size-3.5" /></button>
  </div>;
  return { open: (next: Door) => void open(next), opening: page.state === "opening" ? to : undefined, notice };
}

export function PanelHeader({ name, track, project, status, state, data, count, blocking, band, page, turn, badge, showConnection, closeRef, close }: {
  name: string; track: string | undefined; project: string; status: string; state: WorkState; data: Session; count: number; blocking: number;
  band: Parameters<typeof bandGround>[0]; page: Page | undefined; turn: (page: Page | undefined) => void;
  badge: ReactNode; showConnection: (() => void) | undefined; closeRef: RefObject<HTMLButtonElement | null>; close: () => void;
}) {
  const { board, session, transition, sample, go, project: whole } = usePanel();
  const door = useBoardDoor();
  const [timing, showTiming] = useState(false);
  const corner = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const sizes = useRef<HTMLButtonElement>(null);
  // Zooming folds the header or unfolds it, so an open menu hangs on the corner and focus goes to the button left there.
  const shown = () => [sizes, more].map(ref => ref.current).find(el => el?.getClientRects().length) ?? true;
  // The menu returns focus as it closes, which would dismiss the editor it just opened.
  const next = useRef(false);
  // A page opened from the menu takes focus itself, so the menu leaves it there.
  const turned = useRef(false);
  const visit = (page: Page) => { turned.current = true; turn(page); };
  const settle = () => { const left = turned.current; turned.current = false; return left ? false : shown(); };
  // A switch hides the editor and keeps its unsaved marks.
  const kept = sample ? undefined : session.timing;
  const editor = transition ? undefined : kept;
  const reminding = editor && (editor.reading.phase === "window" || editor.reading.phase === "wrap");
  const flip = (next: Page) => turn(page === next ? undefined : next);
  const pages: { page: Page; name: string; hint: string; icon: LucideIcon }[] = [
    { page: "search", name: "Search", hint: "Find a task, question, track or decision. " + sys.key + " K in this panel", icon: Search },
    { page: "handoff", name: "Handoff", hint: "Check work in flight before you change threads", icon: Milestone },
    { page: "help", name: "Help", hint: "Connect a board, set the reply style and read the guide", icon: CircleHelp },
  ];
  const button = (key: Page, show = wideOnly) => {
    const { name: label, hint, icon: Icon } = pages.find(row => row.page === key)!;
    return <Tooltip text={hint}><button type="button" aria-label={label} aria-pressed={page === key} data-askerdo-page={key}
      className={iconButton + show} onClick={() => flip(key)}><Icon aria-hidden="true" className="size-4" /></button></Tooltip>;
  };
  return <>
    <div data-askerdo-header="" data-askerdo-band={band} className={"shrink-0 space-y-1 px-2 pt-2 pb-1 " + bandGround(band)}>
      <div className="flex min-w-0 items-center gap-0.5">
        <ProjectMark count={count} blocking={blocking} name={project} />
        <h2 className="sr-only">AskerDo</h2>
        <TrackSwitcher name={name} id={track} />
        <div ref={corner} className="flex shrink-0 items-center">
          <Tooltip text="Open the board in your browser"><button type="button" data-askerdo-open-board="" aria-label="Open the board" aria-busy={door.opening === "board" || undefined}
            className={iconButton + always} onClick={() => door.open("board")}>
            {door.opening === "board" ? <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <LayoutDashboard aria-hidden="true" className="size-4" />}</button></Tooltip>
          {button("search", always)}
          {!sample && button("handoff")}
          <Popover open={timing && !!editor} onOpenChange={showTiming}>
            {editor && <Tooltip text="When this thread reminds you to hand off or save a checkpoint" disabled={timing}>
              <PopoverTrigger aria-label="Reminder timing" className={iconButton + wideOnly + (reminding ? " " + amber : "")}>
                <AlarmClock aria-hidden="true" className="size-4" /></PopoverTrigger></Tooltip>}
            <PopoverPopup anchor={corner} align="end" padding="none" keepMounted aria-label="Reminder timing"
              finalFocus={() => more.current?.getClientRects().length ? more.current : true} className="w-[min(23rem,calc(100vw-1.5rem))]">
              {kept && <div className="max-h-[min(34rem,70dvh)] overflow-y-auto"><Zoomed>
                <TimingEditor key={kept.scope} controls={kept} context={session.context} compacting={session.compacting} /></Zoomed></div>}
            </PopoverPopup>
          </Popover>
          <Tooltip text="Settings, on your board in the browser"><button type="button" aria-label="Settings" aria-busy={door.opening === "settings" || undefined}
            className={iconButton + wideOnly} onClick={() => door.open("settings")}>
            {door.opening === "settings" ? <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <SlidersHorizontal aria-hidden="true" className="size-4" />}</button></Tooltip>
          <Menu>
            <Tooltip text={"Size of the text in this panel. " + sys.key + " and the wheel do it too"}><MenuTrigger ref={sizes} aria-label="Panel zoom" className={iconButton + wideOnly}>
              <ALargeSmall aria-hidden="true" className="size-4" /></MenuTrigger></Tooltip>
            <MenuPopup anchor={corner} align="end" finalFocus={shown}><ZoomItems /></MenuPopup>
          </Menu>
          {button("help")}
          <Menu onOpenChangeComplete={open => { if (!open && next.current) { next.current = false; showTiming(true); } }}>
            <MenuTrigger ref={more} aria-label="More" className={iconButton + always + " @min-[36rem]/workspace:hidden"}><Ellipsis aria-hidden="true" className="size-4" /></MenuTrigger>
            <MenuPopup anchor={corner} align="end" finalFocus={settle}>
              {!sample && <MenuItem onClick={() => visit("handoff")}><Milestone aria-hidden="true" />Handoff</MenuItem>}
              {editor && <MenuItem onClick={() => { next.current = true; }}><AlarmClock aria-hidden="true" />Reminder timing</MenuItem>}
              {showConnection && <MenuItem onClick={showConnection}><Plug aria-hidden="true" />Connection</MenuItem>}
              {!sample && <MenuSeparator />}
              <ZoomItems />
              <MenuSeparator />
              <MenuItem onClick={() => door.open("settings")}><SlidersHorizontal aria-hidden="true" />Settings<ArrowUpRight aria-hidden="true" className="ms-auto size-3.5" /></MenuItem>
              <MenuItem onClick={() => door.open("notifications")}><Bell aria-hidden="true" />Notifications<ArrowUpRight aria-hidden="true" className="ms-auto size-3.5" /></MenuItem>
              <MenuItem onClick={() => visit("help")}><CircleHelp aria-hidden="true" />Help</MenuItem>
            </MenuPopup>
          </Menu>
          <button ref={closeRef} type="button" aria-label="Close AskerDo workspace" className={iconButton + always} onClick={close}><X aria-hidden="true" className="size-4" /></button>
        </div>
      </div>
      <div className="flex min-w-0 items-center gap-1 ps-1">
        <StateChip status={status} state={state} data={data} />
        {board ? <ProgressStrip panel={board.panel} go={to => go("Tracks", to)} /> : <span className="flex-1" />}
        <ContextChip />
        {badge}
      </div>
      {!sample && <HealthChip project={whole} />}
    </div>
    {door.notice}
  </>;
}
