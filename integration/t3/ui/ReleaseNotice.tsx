// A newer AskerDo is out, and Update installs it on this computer (docs/t3/install.md, "A new AskerDo version"). One
// display from the press until all is in place. The words from the release page are drawn as plain text.
import { useState } from "react";
import { CircleCheck, Info, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { amber, primary, sky, success, touch, violet } from "./palette";
import { closeRelease, isClosed, pressUpdate, shows, useInPanel, usePcNews } from "./pcNews";
import { SegmentBar } from "./SharedParts";
import { sys } from "./system";
import type { Release } from "./thread";

// The steps in the words that follow "Step 1 of 4:" and "Next:".
const steps: Record<string, string> = { download: "downloading", check: "checking who made the file", plugin: "updating the plugin for Claude", install: "installing", screens: "getting the newest T3 screens" };
const mb = (bytes: number) => Math.round(bytes / 1e6);
const button = "inline-flex h-7 items-center rounded-md px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60 " + primary;

export const releaseTitle = ({ state, version }: Release) => state === "working" ? "Updating to AskerDo " + version : state === "installed" ? "AskerDo " + version + " is installed" :
  state === "failed" ? "AskerDo " + version + " was not installed" : "AskerDo " + version + " is out";

function Progress({ release: { step = "", steps: names = [], part = 0, of = 0, had = 0, total = 0 } }: { release: Release }) {
  const at = names.indexOf(step), next = names[at + 1], within = total > 0 ? Math.min(1, had / total) : 0;
  const doing = step === "screens" && part > 1 && part === of ? "putting in the newest T3 screens" : steps[step] ?? "working";
  return <>
    <p>{at < 0 ? "Getting ready." : <>Step {at + 1} of {names.length}: {doing}{total > 0 && <span className="tabular-nums">, {mb(had)} of {mb(total)} MB</span>}.</>}</p>
    <SegmentBar at={Math.max(0, at)} of={Math.max(1, names.length)} within={of > 0 ? (part - 1 + within) / of : within} label="Update" />
    <p className="text-muted-foreground">{next ? "Next: " + steps[next] + ". " : at >= 0 ? "This is the last step. " : ""}T3 reloads by itself{step === "screens" ? " once more" : ""}. Your threads keep running, and nothing you typed is lost.</p>
  </>;
}

// brief: in T3's own notice over the chat, which stays small.
export function ReleaseBody({ release, brief = false }: { release: Release; brief?: boolean }) {
  const [sending, setSending] = useState(false), [trouble, setTrouble] = useState("");
  const { version, state, notes = [], page, board, says = "" } = release, failed = state === "failed";
  const press = async () => {
    setSending(true);
    setTrouble("");
    try { await pressUpdate(version); } catch (error) { setTrouble(error instanceof Error ? error.message : "The press did not arrive. Try again."); } finally { setSending(false); }
  };
  return <>
    {state === "working" ? <Progress release={release} /> : state === "installed" ? <p>{says || "Everything is in place."}</p> : failed ? <>
      <p>{says}{!/still works/.test(says) && " The version you have still works."}</p>
      {page && <p className="text-muted-foreground">If it fails again, take the file from the page under All changes and run it.</p>}
    </> : <>
      {notes.length > 0 && <ul className="list-disc space-y-0.5 ps-4">{notes.slice(0, brief ? 2 : undefined).map((note, i) => <li key={i} title={note}><span className="line-clamp-2">{note}</span></li>)}</ul>}
      {state === "board" && board ? <p className={amber}>Update your board at {board.at} first. It runs AskerDo {board.runs}, and this one needs {board.needs} or later. Then Update shows up here.</p> :
        state === "owner" ? <p>AskerDo runs from a development copy on this {sys.pc}, so its owner updates it.</p> :
        <p>Update installs it on this {sys.pc}. T3 reloads by itself, and your threads keep running.</p>}
    </>}
    {trouble && <p role="alert" className={amber}>{trouble}</p>}
    {state !== "working" && (page || failed) && <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      {(state === "available" || failed) && <button type="button" disabled={sending} className={button} onClick={() => void press()}>{failed ? "Try again" : "Update"}</button>}
      {page && <a href={page} target="_blank" rel="noopener noreferrer" className={"rounded underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring " + violet}>All changes</a>}
    </div>}
  </>;
}

function Box({ release, kept }: { release: Release; kept: boolean }) {
  const { state } = release, working = state === "working", failed = state === "failed", done = state === "installed";
  const Icon = working ? LoaderCircle : failed ? TriangleAlert : done ? CircleCheck : Info;
  return <div role={failed ? "alert" : "status"} aria-label={"AskerDo " + release.version} data-askerdo-release={state}
    className={"flex shrink-0 items-start gap-2 text-xs " + (kept ? "rounded-lg border border-border p-3" : "border-b border-border px-3 py-2") + (failed ? " bg-amber-500/10" : "") + " " + touch}>
    <Icon aria-hidden="true" className={"mt-0.5 size-3.5 shrink-0 " + (failed ? amber : done ? success : sky.ink) + (working ? " animate-spin motion-reduce:animate-none" : "")} />
    <div className="min-w-0 flex-1 space-y-1.5 wrap-anywhere">
      <p className={"font-medium" + (failed ? " " + amber : "")}>{releaseTitle(release)}</p>
      <ReleaseBody release={release} />
    </div>
    {!working && !kept && <button type="button" aria-label="Close" onClick={closeRelease}
      className="-m-1 inline-flex shrink-0 items-center justify-center rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"><X aria-hidden="true" className="size-3.5" /></button>}
  </div>;
}

// At the top of the panel. An update at work shows here even after its notice over the chat was closed.
export function ReleaseNotice() {
  const news = usePcNews(), { release } = news;
  useInPanel();
  return release && (release.state === "working" || shows(news) === "release") ? <Box release={release} kept={false} /> : null;
}
// In Help, which keeps one that was closed.
export function KeptRelease() {
  const news = usePcNews(), { release } = news;
  return release && isClosed(news) && !["working", "installed"].includes(release.state) ? <Box release={release} kept /> : null;
}
