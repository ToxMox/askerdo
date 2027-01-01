// AskerDo's own notices in T3's place for them, in every window and whichever thread it shows: a newer AskerDo and the update
// to it while the panel is closed (ReleaseNotice.tsx), and the window this PC gets for a new T3 (docs/t3/auto-build.md).
// Only one of the two is up at a time.
import { useEffect } from "react";
import { builtFor } from "./built";
import { buildClosed, closeBuild, closeRelease, keep, kept, onPcNews, own, panelOpen, pcNews, shows, usePcNews, watchPc } from "./pcNews";
import { ReleaseBody, releaseTitle } from "./ReleaseNotice";
import { SegmentBar } from "./SharedParts";
import { toast } from "./t3Parts";
import type { Door } from "./thread";

// The parts the build says it is at, in their order.
const parts = [["source", "getting T3's source"], ["packages", "getting what T3 is built with"], ["screens", "building the screens"],
  ["checks", "checking the screens"], ["install", "installing"]] as const;
const SHOWN = "askerdo:t3-build-shown";

const mb = (bytes: number) => Math.round(bytes / 1e6);
function Building() {
  const { step, had = 0, total = 0 } = usePcNews().making ?? {}, at = parts.findIndex(([name]) => name === step);
  const last = <span>Then T3 reloads once. Nothing you typed is lost.</span>;
  if (step === "ready") return <span data-askerdo-build="ready" className="flex flex-col gap-1.5"><span>Taking the finished screens{total > 0 && ", " + mb(had) + " of " + mb(total) + " MB"}.</span>
    {total > 0 && <SegmentBar at={0} of={1} within={had / total} label="Screens" />}{last}</span>;
  if (step === "waiting") return <span data-askerdo-build="waiting" className="flex flex-col gap-1.5"><span>The new screens are not out yet. AskerDo puts them in by itself once they are.</span><span>T3 works as before until then.</span></span>;
  return <span data-askerdo-build={step ?? ""} className="flex flex-col gap-1.5">
    {at >= 0 && <><span>Step {at + 1} of {parts.length}: {parts[at]![1]}.</span><SegmentBar at={at} of={parts.length} label="Screens" /></>}
    {last}
  </span>;
}
function Updating() {
  const { release } = usePcNews();
  return release ? <div data-askerdo-release={release.state} className="flex flex-col gap-1.5 text-xs wrap-anywhere"><ReleaseBody release={release} brief /></div> : null;
}

const looks = { working: "loading", installed: "success", failed: "warning", available: "info", board: "info", owner: "info" } as const;
// The words inside follow the news by themselves, so a notice is put up once for each thing it says.
export function watchNotices(door: Pick<Door, "call">, made = builtFor) {
  let up = "", close = () => {};
  const hide = () => { up = ""; close(); close = () => {}; };
  const draw = () => {
    const news = pcNews(), what = shows(news), { release } = news;
    const now = what === "build" ? "build " + news.making!.t3 : what === "release" && !panelOpen() ? "release " + release!.version + " " + release!.state : "";
    // The end of an update says that all is in place, so the build before it is not told after the reload.
    if (release?.state === "working") keep(own, SHOWN, null);
    if (now === up) return;
    // T3's notice changes in place while it is about the same thing.
    if (up.split(" ")[0] !== now.split(" ")[0]) hide();
    up = now;
    // Also called when this closes it, and then nothing is up any more.
    const closing = (then: () => void) => () => { if (up === now) { up = ""; then(); } };
    if (what === "build" && now) {
      const { t3 } = news.making!;
      keep(own, SHOWN, t3);
      close = toast(null, "loading", "Getting AskerDo ready for the new T3", { id: "askerdo-build", description: <Building />, onClose: closing(() => closeBuild(t3)) });
    } else if (now) close = toast(null, looks[release!.state], releaseTitle(release!), { id: "askerdo-release", description: <Updating />, timeout: 0, onClose: closing(closeRelease) });
  };
  if (kept(own, SHOWN) === made) {
    keep(own, SHOWN, null);
    if (!buildClosed(made)) toast(null, "success", "AskerDo's screens match the new T3", { timeout: 6000 });
  }
  onPcNews(draw);
  watchPc(door, made);
}

let watching = false;
export function useNotices(door: Door | undefined) {
  useEffect(() => {
    if (!door || watching) return;
    watching = true;
    watchNotices(door);
  }, [door]);
}
