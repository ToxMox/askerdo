import { Check, LoaderCircle, Play, Tag, TriangleAlert } from "lucide-react";
import { useContext, useState, type ReactNode } from "react";
import { Button, Popover, PopoverPopup, PopoverTrigger } from "./t3Parts";
import { useAway } from "./Away";
import { Tooltip } from "./HoverCard";
import { Zoomed } from "./panelZoom";
import { PickupContext } from "./pickup";
import type { ProjectTrack } from "./project";
import { stateColors } from "./stateColors";
import { icon, muted } from "./styles";

const spinner = <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />;

function Problem({ children }: { children: ReactNode }) {
  return <p role="alert" className={"flex items-start gap-2 rounded-md px-2 py-1.5 leading-snug wrap-anywhere " + stateColors.needsYou.badge}>
    <TriangleAlert aria-hidden="true" className={icon + " mt-0.5"} /><span>{children}</span></p>;
}

// The one thing to do with a track nobody holds, and how it goes. On the chat's own track it
// shows only a pickup that has not started yet. Draws nothing where it has nothing to offer.
// again: words for a track this thread let go of or finished a moment ago.
export function TrackPickup({ track, again }: { track: ProjectTrack; again?: string }) {
  const pickup = useContext(PickupContext);
  const [open, setOpen] = useState(false);
  const away = useAway();
  if (!pickup) return null;
  const mine = pickup.state?.id === track.id ? pickup.state : undefined;
  const reopens = track.pickup === "finished", failed = reopens ? "Not opened" : "Not picked up";
  if (mine?.phase === "busy") return <Button size="xs" variant="outline" disabled role="status">{spinner}{reopens ? "Opening" : "Picking up"}</Button>;
  if (mine?.phase === "started" && track.section === "held") return <span role="status" className={"inline-flex items-center gap-1 text-xs " + stateColors.done.ink}><Check aria-hidden="true" className={icon} />Started</span>;
  if (track.section === "held" && mine?.phase !== "held") return pickup.title &&
    <Tooltip text={"Name this thread " + pickup.title.text}><Button size="icon-xs" variant="ghost" aria-label={"Name this thread " + pickup.title.text} onClick={pickup.title.apply}><Tag aria-hidden="true" /></Button></Tooltip>;
  if (track.section === "held") return <Tooltip text={mine?.says ?? "Picked up, but this thread has not been told what to start from. This sends it the note."}>
      <Button size="xs" onClick={() => void pickup.start(track)}><Play aria-hidden="true" />Start</Button></Tooltip>;
  if (!track.pickup) return null;
  if (mine?.phase === "asked") return <span role="status" className={"text-xs " + muted}>Asked</span>;
  if (away) return <Tooltip text={away}><Button size="xs" variant="outline" aria-disabled className="opacity-50" aria-label={(again ?? "Pick up") + " " + track.id + " " + track.name}>{again ?? "Pick up"}</Button></Tooltip>;
  if (mine?.phase === "waiting") return <Tooltip text={mine.says!}><span tabIndex={0} role="status" className={"rounded text-xs focus-visible:outline-2 " + muted}>Waits for agents</span></Tooltip>;
  const other = pickup.state?.phase === "busy" && !mine, name = track.id + " " + track.name;
  if (mine?.phase === "refused") return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger render={<Button size="xs" variant="outline" disabled={other} aria-label={failed + " " + name}><TriangleAlert aria-hidden="true" className={stateColors.needsYou.ink} />{failed}</Button>} />
    <PopoverPopup align="end" padding="none" className="w-[min(20rem,calc(100vw-1.5rem))] text-xs" aria-label={(again ?? "Pick up") + " " + track.id}>
      <Zoomed><div className="space-y-2 p-3"><Problem>{mine.says}</Problem>
        <Button size="xs" variant="outline" onClick={() => { setOpen(false); void pickup.press(track); }}>Try again</Button></div></Zoomed>
    </PopoverPopup>
  </Popover>;
  const label = again ?? "Pick up", what = reopens ? "This thread has it again, as it was before Finish." : track.pickup === "parked" ? "This thread resumes it and starts from its note." : "This thread takes it and starts from its note.";
  // A thread has one track at a time, so its own is set aside by the same press.
  return <Tooltip text={what + (pickup.holding ? " " + pickup.holding + " is parked first, with a note of where it stands. You can pick it up again." : "")}>
    <Button size="xs" variant="outline" disabled={other} aria-label={label + " " + name} onClick={() => void pickup.press(track)}>{label}</Button></Tooltip>;
}
