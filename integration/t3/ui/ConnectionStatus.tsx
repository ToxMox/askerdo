import { ChevronDown, Hourglass, Link2, RefreshCw, Unlink, X } from "lucide-react";
import { useState, type RefObject } from "react";
import { Tooltip } from "./HoverCard";
import { amber, sky } from "./palette";
import { usePanel } from "./panelContext";
import type { ProjectTrack } from "./project";
import { RecordNumber } from "./RecordLink";
import { muted, pressable } from "./styles";
import { TrackPickup } from "./TrackPickup";
import type { Connection } from "./view";
import { agentsWait } from "./waits";

// The state badge in the panel header. Pressing it opens the details below.
export function ConnectionBadge({ connection, open, controls, trigger, toggle }: {
  connection: Connection; open: boolean; controls: string; trigger: RefObject<HTMLButtonElement | null>; toggle: () => void;
}) {
  const { label, title, kind, warning } = connection;
  // A thread whose track is up to date needs no words. Everything else says what it is.
  const plain = kind === "paired" && !warning;
  return <Tooltip text={title + (open ? ". Hide the details." : ". Show the details.")}>
      <button ref={trigger} type="button" data-askerdo-connection={kind} aria-label={"Board. " + label} aria-expanded={open}
        aria-controls={open ? controls : undefined} onClick={toggle}
        className={pressable + " inline-flex h-6 min-w-0 items-center gap-1 px-1.5 text-xs font-medium pointer-coarse:h-9 " +
          (warning ? "bg-amber-500/10 text-amber-800 dark:text-[#ffb300]" : plain ? sky.ink : "bg-foreground/5 text-muted-foreground")}>
        {warning ? <Unlink className="size-3" /> : kind === "paired" && <Link2 className="size-3" />}
        {!plain && <span className="truncate">{label}</span>}
        {!plain && <ChevronDown aria-hidden="true" className={"size-3 shrink-0 " + (open ? "rotate-180" : "")} />}
      </button>
    </Tooltip>;
}

export function ConnectionDetails({ connection, failed, recheck, id }: {
  connection: Connection; recheck: (() => Promise<void>) | undefined; id: string;
  // Why the project page could not be read last time.
  failed?: string | undefined;
}) {
  const [status, setStatus] = useState<"ready" | "pending" | "checked" | "failed">("ready");
  const pending = status === "pending";
  async function refresh() {
    if (!recheck || pending) return;
    setStatus("pending");
    try { await recheck(); setStatus("checked"); }
    catch { setStatus("failed"); }
  }
  return <div role="region" id={id} aria-label="Board details"
    className="max-h-[18dvh] shrink-0 space-y-1.5 overflow-y-auto overscroll-contain border-b border-border bg-card px-3 py-2.5 wrap-anywhere">
    <div className="font-semibold">{connection.title}</div>
    <p className={muted}>{connection.detail}</p>
    {failed && <p className={amber}>{failed}</p>}
    {recheck && <div className="flex flex-wrap items-center justify-between gap-1.5">
      <span role="status" className={"text-xs " + muted}>
        {pending ? "Checking..." : status === "failed" ? "Check failed" :
          status === "checked" ? "Checked" : "Updates while visible"}
      </span>
      <button type="button" disabled={pending} onClick={refresh}
        className={pressable + " inline-flex items-center gap-1.5 bg-foreground/5 px-2 py-1 font-medium"}>
        <RefreshCw className={"size-3 " + (pending ? "motion-safe:animate-spin" : "")} />Check again
      </button>
    </div>}
  </div>;
}

const doing = { handoff: ["Handing off", "was not handed off"], park: ["Parking", "was not parked"], pickup: ["Picking up", "was not picked up"] } as const;
// Pressed while agents still worked. It happens once they are done, and the user can still call it off.
function Letting({ letting: { action, track, name, agents, failed, cancel } }: { letting: NonNullable<Connection["letting"]> }) {
  const [busy, set] = useState(false), [begins, fails] = doing[action];
  const what = <>{track ? <RecordNumber id={track} /> : "the track"}{name && <> <bdi>{name}</bdi></>}</>;
  return <div role={failed ? "alert" : "status"} data-askerdo-letting={failed ? "failed" : action}
    className="flex items-start justify-between gap-2 border-b border-border px-3 py-2 text-xs">
    <Hourglass aria-hidden="true" className={"mt-0.5 size-3.5 shrink-0 " + (failed ? amber : muted)} />
    <p className="min-w-0 flex-1 wrap-anywhere"><span className="font-medium">{failed ? <>{what} {fails}.</> : <>{begins} {what}.</>}</span>{" "}
      <span className={muted}>{failed ?? agentsWait(agents)}</span></p>
    {cancel && <button type="button" disabled={busy} className={pressable + " shrink-0 px-2 py-1 font-medium"}
      onClick={() => { set(true); void cancel().catch(() => {}).finally(() => set(false)); }}>{failed ? "Dismiss" : "Call it off"}</button>}
  </div>;
}

// One dismissible line for each thing that changed about the track or its board.
export function ConnectionNotices({ connection }: { connection: TrackConnection }) {
  const { letting, finishedTrack: ended } = connection;
  return <>
    {letting && <Letting letting={letting} />}
    {ended && <Ended ended={ended} />}
  </>;
}

// The track the last press let go of, and the same press back: a hand off or a park for as long as nobody else has it, a finish at any time.
function Ended({ ended: { id, name, handoff, dismiss } }: { ended: NonNullable<Connection["finishedTrack"]> }) {
  const { project, questions, go } = usePanel();
  const tracks = project?.page?.tracks;
  const back: ProjectTrack | undefined = handoff ? [...tracks?.ready ?? [], ...tracks?.parked ?? []].find(row => row.id === id) :
    { id, name, path: "/" + id, section: "ready", state: "waiting", pickup: "finished" };
  const open = handoff ? [] : questions?.desk?.cards.filter(card => card.track === id) ?? [];
  return <div role="status" data-askerdo-finished={handoff ?? "finished"} className="flex items-start gap-2 border-b border-border px-3 py-2 text-xs">
    <div className="min-w-0 flex-1 space-y-1.5">
      <p className="wrap-anywhere"><span className="font-medium"><bdi>{name}</bdi> <RecordNumber id={id} /></span>{" "}
        {handoff === "parked" ? "is parked." : handoff === "waiting" ? "is handed off. Any thread can go on with it." : "is finished."}{handoff && !back && " It is under Tracks."}</p>
      {open.length > 0 && <p className={"wrap-anywhere " + amber}>{open.length === 1 ? "One question is still open: " : open.length + " questions are still open: "}
        {open.slice(0, 3).map((card, i) => <span key={card.id}>{i > 0 && ", "}<button type="button" className="rounded underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => go("Questions", { record: card.id })}><bdi>{card.name}</bdi></button></span>)}{open.length > 3 && " and " + (open.length - 3) + " more"}.</p>}
      {back && <TrackPickup track={back} again={handoff ? "Pick it up again" : "Open it again"} />}
    </div>
    <button type="button" className={pressable + " -my-0.5 p-1.5"} aria-label="Dismiss track result" onClick={dismiss}><X className="size-4" /></button>
  </div>;
}

export type TrackConnection = Connection;
