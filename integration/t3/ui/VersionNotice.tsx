import { useState } from "react";
import { Info, TriangleAlert, X } from "lucide-react";
import { versionState, type LocalVersion } from "./localVersion";
import { usePcNews } from "./pcNews";
import { amber, sky, success } from "./palette";
import { sys } from "./system";

const SEEN = "askerdo:t3-version-seen";
const seen = () => { try { return localStorage.getItem(SEEN); } catch { return null; } };

// Later T3 versions keep working under these screens, so that is said once for each of them. Where this PC makes the
// matching window by itself, it is said only when that could not be done, and an update at work brings its own.
export function VersionNotice({ version }: { version: LocalVersion | undefined }) {
  const { follows, release } = usePcNews();
  const [closed, setClosed] = useState(seen);
  const state = version && versionState(version);
  if (!version || (state !== "different" && (state !== "newer" || release?.state === "working" || closed === version.observed || follows === null || (follows && follows.t3 !== version.observed)))) return null;
  const quiet = state === "newer";
  const close = () => {
    try { localStorage.setItem(SEEN, version.observed ?? ""); } catch { /* closed for this window */ }
    setClosed(version.observed);
  };
  return <div role="note" aria-label="T3 version" data-askerdo-version-notice={state}
    className={"flex shrink-0 items-start gap-2 border-b border-border px-3 py-2 text-xs" + (quiet ? "" : " bg-amber-500/10")}>
    {quiet ? <Info aria-hidden="true" className={"mt-0.5 size-3.5 shrink-0 " + sky.ink} />
      : <TriangleAlert aria-hidden="true" className={"mt-0.5 size-3.5 shrink-0 " + amber} />}
    <p className="min-w-0 flex-1 wrap-anywhere">
      <span className={"font-medium" + (quiet ? "" : " " + amber)}>{quiet ? "T3 was updated to " : "T3 on this " + sys.pc + " is "}{version.observed}.</span>{" "}
      {quiet ? <>Everything keeps working, but you still see the T3 screens from {version.expected}. {follows?.says ?? "A newer AskerDo package brings the new ones. Help tells you how."}</>
        : <>This AskerDo build expects {version.expected}. Threads keep working, but AskerDo may refuse some actions until the two match.</>}
    </p>
    {quiet && <button type="button" aria-label="Close" onClick={close}
      className="-m-1 shrink-0 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground pointer-coarse:p-3"><X aria-hidden="true" className="size-3.5" /></button>}
  </div>;
}

export function VersionCheck({ version }: { version: LocalVersion }) {
  const state = versionState(version);
  return <div data-askerdo-version={state}>
    <dl className="flex flex-wrap justify-between gap-x-2">
      <dt>T3 version</dt>
      <dd className={state === "matches" ? success : state === "newer" ? undefined : amber}>
        {{ matches: "Matches this build", newer: "Newer Nightly", different: "Different", unconfirmed: "Unconfirmed" }[state]}
      </dd>
    </dl>
    {state === "newer" && <>
      <p className="wrap-anywhere">T3 is {version.observed}. This panel keeps the screens from {version.expected} until you update it. The AskerDo connector checks that the two match when it connects.</p>
      <p className="mt-1 wrap-anywhere">To update, run the newer AskerDo package file. If it is on this {sys.pc} already, this finds it: <code>{sys.run + " update"}</code></p>
    </>}
    {state === "unconfirmed" && <p>T3 has not reported its version on this {sys.pc}. This build expects {version.expected}.</p>}
  </div>;
}
