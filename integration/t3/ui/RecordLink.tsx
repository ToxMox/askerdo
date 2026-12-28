import { ArrowUpRight, ClipboardList, Layers3, LoaderCircle, MessageCircleQuestion, Route, Scale, TriangleAlert, type LucideIcon } from "lucide-react";
import { useContext, useRef, useState, type ComponentProps, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { useWindow } from "./t3Parts";
import { Card } from "./cardParts";
import type { TaskMap } from "./desktop";
import { age } from "./format";
import { HoverAround, HoverCard } from "./HoverCard";
import type { Locate } from "./paneContext";
import { boardLocator, useRecords, type RecordSource, type View } from "./panelContext";
import type { ProjectTrack } from "./project";
import { pageHref, pagePath } from "./settingsMap";
import { quietNumber, RecordId, StateDot, StepBar } from "./SharedParts";
import { stateColors, type WorkState } from "./stateColors";
import { muted, pressable } from "./styles";

export const taskWords: Record<TaskMap["rows"][number]["state"], [string, WorkState]> = {
  running: ["Running", "running"], unconfirmed: ["No recent report", "needsYou"],
  ready: ["Ready to start", "waiting"], waiting: ["Waiting", "waiting"],
};

export type KnownRecord = {
  topic: string; glyph: LucideIcon; name?: string | undefined; state?: string | undefined; tone?: WorkState | undefined;
  // One line each. Only what the panel has already read.
  facts: string[];
  steps?: { done: number; total: number } | undefined; now?: string | undefined;
  // The view that can show the record. Without one, its board page opens.
  view?: View | undefined; path?: string | undefined;
};

const kinds: [RegExp, string, LucideIcon][] = [
  [/^T-/, "Task", ClipboardList], [/^TR-/, "Track", Route], [/^WS-/, "Workstream", Layers3],
  [/^K-/, "Decision or fact", Scale], [/^Q/, "Question", MessageCircleQuestion],
];

export function trackWords(t: ProjectTrack): [string, WorkState] {
  if (t.section === "held") return ["This thread's track", "running"];
  if (t.section === "parked") return ["Parked", "waiting"];
  if (t.section === "elsewhere") return t.running?.quietSince ? ["Gone quiet", "needsYou"] : ["Running elsewhere", "running"];
  return [t.state === "new" ? "Not started" : t.woken ? "Its wait is over" : t.stalled ? "Stalled" : "Ready to pick up", t.stalled ? "needsYou" : "waiting"];
}

// What the loaded data says about a record. It never asks the board.
export function knownRecord(data: RecordSource | null, id: string): KnownRecord {
  const [, topic = "Record", glyph = ClipboardList] = kinds.find(([test]) => test.test(id)) ?? [];
  const found: KnownRecord = { topic, glyph, facts: [] };
  const panel = data?.board?.panel, page = data?.project?.page, map = panel?.track.map;
  const tracks = page ? [...page.tracks.held ? [page.tracks.held] : [], ...page.tracks.ready, ...page.tracks.elsewhere, ...page.tracks.parked] : [];
  if (id.startsWith("T-")) {
    const row = map?.rows.find(task => task.id === id);
    if (row) {
      const [state, tone] = taskWords[row.state];
      const step = panel?.track.work?.find(work => work.id === id)?.checks.find(check => check.state === "current");
      // One started early says how it goes, not what it would have waited for.
      const first = row.state === "waiting" ? row.waits[0] : undefined, on = first?.replace(/^after /, "") ?? "", more = row.waits.length - 1;
      const what = map!.rows.find(task => task.id === on)?.name ?? data?.questions?.desk?.cards.find(q => q.id === on)?.name;
      return { ...found, name: row.name, state, tone, view: "Tracks", topic: row.review ? "Review" : row.look ? "Visual check" : topic, steps: row.steps, now: step?.text,
        facts: first ? [(what ? "After " + what + " (" + on + ")" : "Starts " + first) + (more > 0 ? " and " + more + " more" : "")] : [] };
    }
    const past = map?.coverage.find(task => task.id === id);
    if (past) return { ...found, name: past.name, state: "Done, needs a review", tone: "review", view: "Tracks" };
    const ended = panel?.track.finished?.find(task => task.id === id);
    if (ended) return { ...found, name: ended.name, state: "Done", tone: "done",
      facts: ["Finished " + (age(ended.at) ?? "just now") + " ago", ...ended.commit ? ["Commit " + ended.commit] : []] };
    for (const track of tracks) {
      const task = track.running?.tasks.find(row => row.id === id);
      if (task) return { ...found, name: task.name, facts: ["On " + track.name],
        state: task.state === "running" ? "Running elsewhere" : "No recent report", tone: task.state === "running" ? "running" : "needsYou" };
    }
    return { ...found, name: page?.questions.flatMap(q => q.waiting ?? []).find(task => task.id === id)?.name };
  }
  if (id.startsWith("TR-")) {
    const track = tracks.find(row => row.id === id);
    if (track) {
      const [state, tone] = trackWords(track);
      return { ...found, name: track.name, state, tone, path: track.path, view: "Tracks", facts: [
        ...track.progress ? [track.progress.done + " of " + track.progress.total + " tasks done"] : [],
        ...track.goal ? [track.goal] : [] ] };
    }
    if (panel?.track.id === id) return { ...found, name: panel.track.name, state: "This thread's track", tone: "running", view: "Tracks",
      facts: [panel.track.done + " of " + panel.track.total + " tasks done", ...panel.track.goal ? [panel.track.goal] : []] };
    return found;
  }
  if (id.startsWith("Q")) {
    const desk = data?.questions?.desk, open = desk?.cards.find(q => q.id === id) ?? panel?.questions.find(q => q.id === id);
    if (open) return { ...found, name: open.name, state: open.blocking ? "Work waits for your answer" : "Open", tone: "needsYou", view: "Questions", facts: [open.ask] };
    const other = page?.questions.find(q => q.id === id);
    if (other) return { ...found, name: other.name, state: other.blocking ? "Work waits for your answer" : "Open", tone: "needsYou",
      view: "Questions", path: other.path, facts: other.readOnly ? [] : [other.ask] };
    const sleeping = desk?.asleep.find(q => q.id === id);
    if (sleeping) return { ...found, name: sleeping.name, state: "Asleep", tone: "waiting", view: "Questions", facts: [sleeping.wakes] };
    const ruled = desk?.answered.find(q => q.id === id);
    return ruled ? { ...found, name: ruled.name, state: "Answered", tone: "done", view: "Questions", facts: [ruled.options.find(row => row.type === ruled.pick)?.option ?? ruled.note].filter(Boolean) } : found;
  }
  if (id.startsWith("WS-")) return { ...found, name: tracks.find(row => row.workstream === id)?.workstreamName };
  return found;
}

// Opens a page on the user's own board, signed in. The address is asked for on the press,
// goes straight to the browser and never enters the document.
export function useBoardPage(locate: Locate | undefined) {
  const owner = useWindow();
  const [state, report] = useState<"idle" | "opening" | "failed">("idle");
  const busy = useRef(false);
  // Answers whether the page went to the browser.
  async function open(to: Parameters<typeof pageHref>[1]) {
    if (!locate || busy.current) return false;
    busy.current = true;
    report("opening");
    try {
      const href = pageHref(await locate(pagePath(to)), to);
      if (!href) throw new Error("No page");
      owner.open(href, "_blank", "noopener,noreferrer");
      report("idle");
      return true;
    } catch { report("failed"); return false; } finally { busy.current = false; }
  }
  return { state, open: locate ? open : undefined, dismiss: () => report("idle") };
}

export function RecordCard({ id, known, action, children }: { id: string; known: KnownRecord; action?: { words: string; press: () => void } | undefined; children?: ReactNode }) {
  return <Card glyph={known.glyph} topic={known.topic} badge={id} label={<bdi>{known.name ?? id}</bdi>} action={action}>
    {known.state && <p className={"flex items-center gap-1.5 font-medium " + stateColors[known.tone ?? "waiting"].ink}>
      <StateDot state={known.tone ?? "waiting"} />{known.state}
      {known.steps && <span className={"ms-auto font-normal tabular-nums " + muted}>{known.steps.done} of {known.steps.total} steps</span>}</p>}
    {known.steps && <StepBar steps={known.steps} idle={known.tone !== "running"} />}
    {known.now && <p className="line-clamp-4"><span className={muted}>Now:{" "}</span><bdi>{known.now}</bdi></p>}
    {known.facts.map((fact, i) => <p key={i} className="line-clamp-4"><bdi>{fact}</bdi></p>)}
    {children}
    {!known.state && !known.facts.length && !children && <p className={muted}>The panel has not read more about this one.</p>}
  </Card>;
}

// Where a press on a record goes: the view that shows it when it is loaded here, else its page on the board.
type Way = { path?: string | undefined;
  // A press that stays inside the current view.
  onOpen?: (() => void) | undefined;
  // Always its board page, for a place that already shows what the panel has.
  page?: boolean | undefined };
function useRecordPress(id: string, { path, onOpen, page: outside }: Way) {
  const data = useRecords(), known = knownRecord(data, id), page = useBoardPage(boardLocator(data));
  const inside = outside ? undefined : onOpen ?? (data && known.view ? () => data.go(known.view!, { record: id }) : undefined);
  const press = inside ?? (page.open && (() => void page.open!({ id, path: path ?? known.path })));
  const says = !inside ? "Open its page on the board" : id.startsWith("T-") ? "Show it on the map" : id.startsWith("Q") ? "Open the question" : "Show it under Tracks";
  return { known, state: page.state, inside: !!inside, press, says };
}
const noAnswer = "The board did not answer. Press again to retry.";

// A record's number alone, pressed the way RecordLink is. A span, since a button may hold no other button, and it keeps
// its press from whatever is around it. within: it stands in a button, a fold or a list row, which has no room for a hover card.
export function RecordNumber({ id, path, onOpen, page, within = false, opened, look = quietNumber, className = "", onClick, onKeyDown, ...rest }: Way & {
  id: string; within?: boolean;
  // Runs once a press showed it in the panel, to close the list it stood in.
  opened?: (() => void) | undefined; look?: string | undefined;
} & Omit<ComponentProps<"span">, "id" | "children" | "role">) {
  const around = useContext(HoverAround);
  const { known, state, inside, press, says } = useRecordPress(id, { path, onOpen, page });
  if (!press) return <RecordId {...rest} look={look} className={className} onClick={onClick} onKeyDown={onKeyDown}>{id}</RecordId>;
  const failed = state === "failed";
  function go() {
    // A board page can fail, and the number says so, so the card around it stays.
    if (inside) { around?.close?.(); opened?.(); }
    press!();
  }
  const number = <span tabIndex={around?.passive ? -1 : 0} {...rest} role="button" data-askerdo-number={id} aria-busy={state === "opening" || undefined}
    aria-label={id + ", " + says[0]!.toLowerCase() + says.slice(1) + (failed ? ". " + noAnswer : "")} title={failed ? noAnswer : undefined}
    onClick={(event: MouseEvent<HTMLSpanElement>) => { onClick?.(event); event.preventDefault(); event.stopPropagation(); go(); }}
    onKeyDown={(event: KeyboardEvent<HTMLSpanElement>) => {
      onKeyDown?.(event);
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) go();
    }}
    className={"shrink-0 cursor-pointer rounded font-mono whitespace-nowrap underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring " + look + " " + className +
      (state === "opening" ? " motion-safe:animate-pulse" : "")}>{id}{failed && <TriangleAlert aria-hidden="true" className={"ms-0.5 inline size-3 " + stateColors.needsYou.ink} />}</span>;
  if (within || around) return number;
  return <HoverCard card={close => <RecordCard id={id} known={known} action={{ words: says, press: () => { close(); go(); } }}>
    {failed && <p className={stateColors.needsYou.ink}>{noAnswer}</p>}</RecordCard>}>{number}</HoverCard>;
}

// AskerDo's own words with each number in them as a press, such as what a task waits for.
export function WithNumbers({ children, ...rest }: { children: string } & Omit<ComponentProps<typeof RecordNumber>, "id" | "children">) {
  return <>{children.split(/\b((?:TR|T|WS|K)-[1-9]\d*|Q[1-9]\d*)\b/).map((part, i) => i % 2 ? <RecordNumber key={i} id={part} {...rest} /> : part)}</>;
}

// A record's name with its number quiet beside it. The hover says what it is and how it stands,
// and a press shows it in the panel when it is loaded here, else on its board page.
export function RecordLink({ id, name, path, className = "", about, onOpen, page, lines = 1, row = false }: Way & {
  id: string; name?: string | undefined; className?: string; lines?: 1 | 2;
  // More for the hover than the panel knows by itself.
  about?: { known?: Partial<KnownRecord>; body?: ReactNode } | undefined;
  // A line of a list, where the numbers stand in one column at the end.
  row?: boolean;
}) {
  const { known, state, inside, press, says } = useRecordPress(id, { path, onOpen, page });
  const shown = name || known.name;
  const words = <>
    <bdi className={(row ? "min-w-0 flex-1 " : "min-w-0 ") + (lines === 1 ? "truncate" : "line-clamp-2 wrap-anywhere")}>{shown ?? id}</bdi>
    {shown && <RecordId>{id}</RecordId>}
    {state === "opening" && <LoaderCircle aria-hidden="true" className="size-3 shrink-0 self-center motion-safe:animate-spin" />}
    {state !== "opening" && !inside && !row && press && <ArrowUpRight aria-hidden="true"
      className="size-3 shrink-0 self-center text-muted-foreground opacity-0 group-hover/record:opacity-100 group-focus-visible/record:opacity-100" />}
  </>;
  const shape = "group/record inline-flex min-w-0 max-w-full items-baseline gap-1.5 rounded-md text-start font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring " + className;
  const trigger: ReactElement = press ? <button type="button" data-askerdo-record={id} onClick={press}
    className={shape + " " + pressable + " decoration-foreground/30 underline-offset-2 hover:underline"}>{words}</button> :
    <span tabIndex={0} data-askerdo-record={id} className={shape}>{words}</span>;
  return <>
    <HoverCard card={close => <RecordCard id={id} known={{ ...known, ...about?.known, name: shown }}
      action={press && { words: says, press: () => { close(); press(); } }}>{about?.body}</RecordCard>}>{trigger}</HoverCard>
    {state === "failed" && <span role="status" className={"text-xs " + stateColors.needsYou.ink}>{noAnswer}</span>}
  </>;
}
