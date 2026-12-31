import { ChevronRight, LoaderCircle, RefreshCw } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { Decision, Panel, TextQuestion } from "./desktop";
import { rememberFold } from "./folds";
import { age } from "./format";
import { boardAway } from "./Away";
import { Tooltip } from "./HoverCard";
import { violet } from "./palette";
import { trackRead, usePanel, type Target } from "./panelContext";
import type { ProjectTrack } from "./project";
import { gatesOf, type Desk } from "./questionDesk";
import { SectionHeading } from "./SharedParts";
import { stateColors } from "./stateColors";
import { muted, pressable } from "./styles";
import { sys } from "./system";
import { TrackMap } from "./TrackMap";
import { TrackPickup } from "./TrackPickup";
import { TrackRow } from "./TrackRow";
import { MapPage, ThisTrack } from "./TrackTab";
import { useFollow } from "./useFollow";

const arrived = new WeakSet<Target>();
const mapSections = ["map", "coverage", "ready", "review", "look", "task", "first-open", "task-search"];
const list = "@min-[52rem]/tracks:grid @min-[52rem]/tracks:grid-cols-2 @min-[52rem]/tracks:gap-x-6";

function Rows({ tracks, holding }: { tracks: ProjectTrack[]; holding: string | undefined }) {
  const [all, showAll] = useState(false);
  const wanted = usePanel().target?.record, most = 6;
  const shown = all || tracks.some((row, i) => i >= most && row.id === wanted) ? tracks : tracks.slice(0, most);
  return <><ul className={list}>{shown.map(row => <TrackRow key={row.id} track={row} holding={holding} action={<TrackPickup track={row} />} />)}</ul>
    {shown.length < tracks.length && <button type="button" data-askerdo-more="" onClick={() => showAll(true)} className={pressable + " ms-2 min-h-8 px-2 font-medium " + violet}>Show {tracks.length - most} more</button>}</>;
}

function Section({ title, tip, tracks, total, holding }: { title: string; tip: string; tracks: ProjectTrack[]; total: number; holding: string | undefined }) {
  return <section aria-label={title}>
    <div className="mb-1 px-2"><SectionHeading title={<Tooltip text={tip}><span tabIndex={0} className="rounded focus-visible:outline-2">{title}</span></Tooltip>}
      note={<span className={"text-xs tabular-nums " + muted}>{total > tracks.length ? tracks.length + " of " + total : total}</span>} /></div>
    <Rows tracks={tracks} holding={holding} />
  </section>;
}

// The map answers nothing itself. It shows which questions hold up which tasks and where to answer them.
function mapQuestions(panel: Panel, desk: Desk | undefined) {
  const textQuestions: TextQuestion[] = [], decisions: Decision[] = [], cards = new Map(desk?.cards.map(card => [card.id, card]));
  for (const { id, name, blocking, kind, waiting, ask, because } of gatesOf(panel, desk)) {
    textQuestions.push({ id, name, blocking });
    decisions.push({ id, kind, gates: waiting.map(task => task.id), detail: cards.get(id)?.detail ?? { ask, why: because, steps: [] } });
  }
  return { textQuestions, decisions };
}

const line = "A track is one line of work that threads can hand to each other. ";
const gaps: Record<ReturnType<typeof trackRead>, [string, string]> = {
  none: ["This thread has no track", line + "The ones below are what this project has."],
  far: ["The tracks show on the " + sys.other + " that runs this thread", line + "This window cannot read them now."],
  unconnected: ["AskerDo has no board for this thread", line + "AskerDo Help says how to put this " + sys.pc + " on one."],
  draft: ["This thread has not started", line + "Its first message can pick one up, like: Pick up TR-12."],
  reading: ["Reading this thread's track", "It shows here with the next read."],
  away: [boardAway, "Whether this thread holds a track is not known until the board answers. It comes back by itself."],
};

export function TracksView() {
  const data = usePanel();
  const { board, project, target, go, open } = data;
  const root = useRef<HTMLDivElement>(null);
  const [map, showMap] = useState(false);
  const [inside, aim] = useState<Target>();
  const [busy, refreshing] = useState(false);
  const panel = board?.panel, page = project?.page;
  const holding = panel?.track.name ?? page?.tracks.held?.name;
  const wants = (to: Target | undefined) => !!to && (!!to.record?.startsWith("T-") || mapSections.includes(to.section ?? ""));
  useLayoutEffect(() => {
    if (!target || target.view !== "Tracks" || arrived.has(target) || (!target.record && !target.section)) return;
    arrived.add(target);
    aim(undefined);
    showMap(wants(target) && !!panel?.track.map);
  }, [target]);
  const find = (to: Target, el: HTMLElement) => {
    const { record, section } = to;
    // Without a map, a link into it lands on the track, which says why.
    const region = el.querySelector<HTMLElement>('[data-askerdo-target="map"]') ?? el.querySelector<HTMLElement>('[data-askerdo-target="this"]');
    if (record?.startsWith("T-")) return el.querySelector<HTMLElement>('[data-askerdo-task="' + CSS.escape(record) + '"] button') ?? region;
    if (record) {
      const row = el.querySelector<HTMLElement>('[data-askerdo-track="' + CSS.escape(record) + '"]');
      const fold = row?.closest("details");
      if (fold) fold.open = true;
      return row;
    }
    if (section === "task") return region?.querySelector<HTMLElement>("[data-askerdo-station][aria-expanded=true]") ?? region;
    return el.querySelector<HTMLElement>('[data-askerdo-target="' + CSS.escape(section ?? "") + '"]') ?? region;
  };
  useFollow("Tracks", root, target, find);
  useFollow("Tracks", root, inside, find);
  function openMap(to?: { record?: string; section?: string }) {
    showMap(true);
    aim({ view: "Tracks", ...to ?? { section: "map" } });
  }
  function closeMap() {
    showMap(false);
    aim({ view: "Tracks", section: "this" });
  }
  if (map && panel?.track.map && panel.track.total) return <div ref={root}><MapPage id={panel.track.id} name={panel.track.name} back={closeMap}>
    <TrackMap track={panel.track} {...mapQuestions(panel, data.questions?.desk)} target={inside ?? target} answer={id => go("Questions", { record: id })} /></MapPage></div>;

  async function retry() {
    if (busy || !project) return;
    refreshing(true);
    try { await project.refresh(); } catch { /* The view says when a read failed. */ } finally { refreshing(false); }
  }
  const tracks = page?.tracks;
  const quietLast = (a: ProjectTrack, b: ProjectTrack) => Number(!!a.running?.quietSince) - Number(!!b.running?.quietSince);
  const elsewhere = tracks ? [...tracks.elsewhere].sort(quietLast) : [];
  const partial = page?.unavailable?.includes("tracks");
  const read = age(page?.at), state = trackRead(data), gap = gaps[state];
  const again = <button type="button" onClick={() => void retry()} aria-disabled={busy} className={pressable + " inline-flex min-h-7 shrink-0 items-center gap-1.5 px-2 font-medium " + violet}>
    <RefreshCw aria-hidden="true" className={"size-3.5 " + (busy ? "motion-safe:animate-spin" : "")} />{busy ? "Reading" : "Try again"}</button>;
  return <div ref={root} data-askerdo-view="Tracks" className="@container/tracks min-w-0 space-y-5 text-xs">
    <div data-askerdo-target="this" tabIndex={-1} className="scroll-mt-16 rounded-2xl focus-visible:outline-2 focus-visible:outline-ring">
      {board ? <ThisTrack key={panel!.track.id} board={board} openMap={openMap} /> : page?.tracks.held ?
        <ul className="rounded-2xl border border-border bg-card p-1.5"><TrackRow track={page.tracks.held} holding={holding} action={<TrackPickup track={page.tracks.held} />} /></ul> :
        <section className="rounded-2xl border border-dashed border-border p-4">
          <h3 className="text-sm font-semibold">{gap[0]}</h3>
          <p className={"mt-1 max-w-prose " + muted}>{gap[1]}</p>
          {state === "unconnected" && <button type="button" onClick={() => open("help")} className="mt-3 min-h-8 rounded-md bg-foreground/5 px-3 font-medium hover:bg-foreground/10 focus-visible:outline-2">Open Help</button>}
        </section>}
    </div>
    {project && (project.failed || partial || page?.stale) && <div role="status" data-askerdo-tracks-stale="" className={"flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 " + stateColors.needsYou.badge}>
      <span className="min-w-0 flex-1">{page ? "The board is slow or offline. These are the tracks as of " + (read ? read + " ago." : "a moment ago.") : "The other tracks could not be read."}</span>{again}</div>}
    {project && !page && !project.failed && <div role="status" className="space-y-3 px-2" data-askerdo-loading="">
      <p className={"flex items-center gap-2 " + muted}><LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />Reading this project's tracks</p>
      {[70, 45, 58].map(width => <div key={width} aria-hidden="true" className="space-y-1.5"><div className="h-3 rounded bg-foreground/8" style={{ width: width + "%" }} /><div className="h-2.5 w-4/5 rounded bg-foreground/5" /></div>)}</div>}
    {tracks && <>
      {tracks.ready.length > 0 && <Section title="Ready to pick up" tracks={tracks.ready} total={tracks.totals.ready} holding={holding} tip="No thread has these. The ones that need you come first, then the longest waiting." />}
      {elsewhere.length > 0 && <Section title="Running elsewhere" tracks={elsewhere} total={tracks.totals.elsewhere} holding={holding} tip="Another thread works on these. The quiet ones come last." />}
      {tracks.parked.length > 0 && <details ref={rememberFold("tracks-parked")} data-askerdo-parked="" className="group/parked">
        <summary className={pressable + " flex min-h-9 cursor-pointer list-none items-center gap-2 px-2 [&::-webkit-details-marker]:hidden"}>
          <SectionHeading title="Parked" />
          <span className={"min-w-0 flex-1 truncate group-open/parked:invisible " + muted}>{tracks.parked.map(row => row.name).join(", ")}</span>
          <span className={"shrink-0 text-xs tabular-nums " + muted}>{tracks.totals.parked}</span>
          <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground group-open/parked:rotate-90" /></summary>
        <Rows tracks={tracks.parked} holding={holding} /></details>}
      {!tracks.ready.length && !elsewhere.length && !tracks.parked.length && !partial && <p className={"px-2 " + muted}>No other open tracks in this project.</p>}
    </>}
  </div>;
}
