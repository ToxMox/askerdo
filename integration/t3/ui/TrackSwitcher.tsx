import { ChevronDown } from "lucide-react";
import { useContext, useState, type ReactNode } from "react";
import { Popover, PopoverPopup, PopoverTrigger } from "./t3Parts";
import { Tooltip } from "./HoverCard";
import { usePanel } from "./panelContext";
import { Zoomed } from "./panelZoom";
import { PickList } from "./PickList";
import { PickupContext } from "./pickup";
import type { ProjectTrack } from "./project";
import { RecordNumber } from "./RecordLink";
import { StateDot } from "./SharedParts";
import type { WorkState } from "./stateColors";
import { muted, pressable } from "./styles";

type Row = { key: string; group: string; name: string; note: ReactNode; state: WorkState; free?: ProjectTrack | undefined };
const groups = { held: "This thread", ready: "Ready to pick up", elsewhere: "Running elsewhere", parked: "Parked" } as const;

function Tracks({ name: held, close }: { name: string; close: () => void }) {
  const { board, project, go } = usePanel();
  const pickup = useContext(PickupContext);
  const [query, type] = useState("");
  const page = project?.page;
  const track = board?.panel.track;
  const rows: Row[] = [];
  const add = (key: string, section: keyof typeof groups, name: string, done: number | undefined, total: number | undefined, state: WorkState, free?: ProjectTrack) => {
    if (!rows.some(row => row.key === key)) rows.push({ key, group: groups[section], name, state, free, note: total ? done + "/" + total : "" });
  };
  if (track) add(track.id, "held", held, track.done, track.total, "running");
  const of = (row: ProjectTrack): WorkState => row.questions?.blocking || row.waitsOnYou?.length ? "needsYou" :
    row.section === "elsewhere" && !row.running?.quietSince ? "running" : "waiting";
  if (page) for (const row of [...page.tracks.held ? [page.tracks.held] : [], ...page.tracks.ready, ...page.tracks.elsewhere, ...page.tracks.parked])
    add(row.id, row.section, row.name, row.progress?.done, row.progress?.total, of(row), row.pickup ? row : undefined);
  // A thread with no track takes it, and the row says so. One that has a track goes to the row, since a press there parks its own.
  const takes = (row: Row) => !!row.free && !!pickup && !pickup.holding;
  const text = query.trim().toLowerCase();
  const found = rows.filter(row => (row.name + " " + row.key).toLowerCase().includes(text));
  const hidden = page ? page.tracks.totals.ready + page.tracks.totals.elsewhere + page.tracks.totals.parked -
    page.tracks.ready.length - page.tracks.elsewhere.length - page.tracks.parked.length : 0;
  return <>
    <PickList label="Tracks" opened={close} placeholder="Find a track" query={query} type={type} field={rows.length > 6}
      rows={found.map(row => ({ ...row, number: row.key, lead: <StateDot state={row.state} />, ...(takes(row) && { note: <>{row.note}{row.note && " · "}<span className="font-medium text-foreground">Pick up</span></> }) }))} className="max-h-[min(24rem,60dvh)]"
      pick={row => {
        close();
        if (takes(row)) void pickup!.press(row.free!);
        go("Tracks", { record: row.key });
      }}
      empty={text ? "No track has that name." : project?.failed ?? (project ? "Loading tracks" : "Other tracks appear once this thread is connected.")} />
    {(hidden > 0 || project?.failed) && <p role="status" className={"flex items-center gap-2 border-t border-border px-3 py-1.5 text-xs " + muted}>
      <span className="flex-1">{project?.failed ?? hidden + " more on the board"}</span>
      {project?.failed && <button type="button" className={pressable + " px-1 underline"} onClick={() => void project.refresh()}>Try again</button>}
    </p>}
  </>;
}

// The track this thread has, its number over its name so both keep their room, and the way to every other one.
export function TrackSwitcher({ name, id }: { name: string; id: string | undefined }) {
  const [open, show] = useState(false);
  return <Popover open={open} onOpenChange={show}>
    <Tooltip text={id ? "Track " + id + " " + name : name} disabled={open}><PopoverTrigger aria-label={id ? "Track " + id + " " + name + ". Show all tracks" : "Tracks. " + name} data-askerdo-switcher=""
      className={pressable + " flex min-w-0 flex-1 items-center gap-1 px-1.5 text-start aria-expanded:bg-foreground/5 " + (id ? "py-0.5" : "py-1")}>
      <span className="min-w-0">
        {id && <span className={"flex items-baseline gap-1 text-xs leading-3.5 " + muted}>Track <RecordNumber within id={id} opened={() => show(false)} /></span>}
        <bdi className="line-clamp-1 text-sm leading-5 font-semibold wrap-anywhere @max-[36rem]/workspace:line-clamp-2">{name}</bdi></span>
      <ChevronDown aria-hidden="true" className={"size-3.5 shrink-0 self-end mb-1 transition-transform motion-reduce:transition-none " + muted + (open ? " rotate-180" : "")} />
    </PopoverTrigger></Tooltip>
    <PopoverPopup align="start" padding="none" className="w-[min(22rem,calc(100vw-1.5rem))] text-xs" aria-label="Tracks">
      <Zoomed><Tracks name={name} close={() => show(false)} /></Zoomed>
    </PopoverPopup>
  </Popover>;
}
