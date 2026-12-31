// A newer AskerDo is out, and Update installs it on this computer (docs/t3/install.md, "A new AskerDo version"). The
// words from the release page are drawn as plain text.
import { useState } from "react";
import { Info, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { amber, primary, sky, touch, violet } from "./palette";
import { Meter } from "./SharedParts";
import { sys } from "./system";
import type { Release } from "./thread";

const SEEN = "askerdo:release-seen";
const seen = () => { try { return localStorage.getItem(SEEN) ?? ""; } catch { return ""; } };
// Closing puts one version away. A failure or a board that has to go first says a thing of its own, so it has its own mark.
const markOf = ({ version, state, at }: Release) => version + (state === "available" ? "" : " " + (at ?? state));
const closedFor = (release: Release, mark: string) => mark === markOf(release) || release.state === "available" && /^[\d.]+( \d+)?$/.test(mark) && mark.split(" ")[0] === release.version;

const steps: Record<string, string> = { start: "Starting.", look: "Looking at what this " + sys.pc + " needs.", download: "Downloading.", check: "Checking who made the file.",
  plugin: "Updating AskerDo's plugin for Claude.", install: "Installing. T3's window reloads, and maybe once more for the newest T3 screens." };
const mb = (bytes: number) => Math.round(bytes / 1e6);
const button = "inline-flex h-7 items-center rounded-md px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60 " + primary;

// `kept`: in Help, where one that was closed is still found.
export function ReleaseNotice({ release, kept = false }: { release: Release & { update?: (() => Promise<unknown>) | undefined } | undefined; kept?: boolean }) {
  const [closed, setClosed] = useState(seen), [sending, setSending] = useState(false), [trouble, setTrouble] = useState("");
  if (!release || !kept && release.state !== "working" && closedFor(release, closed)) return null;
  const { version, state, notes = [], page, board, says, step = "", had = 0, total = 0, update } = release;
  const working = state === "working", failed = state === "failed";
  const close = () => {
    const mark = markOf(release);
    try { localStorage.setItem(SEEN, mark); } catch { /* closed for this window */ }
    setClosed(mark);
  };
  const press = async () => {
    setSending(true);
    setTrouble("");
    try { await update?.(); } catch (error) { setTrouble(error instanceof Error ? error.message : "The press did not arrive. Try again."); } finally { setSending(false); }
  };
  const Icon = working ? LoaderCircle : failed ? TriangleAlert : Info;
  return <div role={failed ? "alert" : "status"} aria-label="New AskerDo version" data-askerdo-release={state}
    className={"flex shrink-0 items-start gap-2 text-xs " + (kept ? "rounded-lg border border-border p-3" : "border-b border-border px-3 py-2") + (failed ? " bg-amber-500/10" : "") + " " + touch}>
    <Icon aria-hidden="true" className={"mt-0.5 size-3.5 shrink-0 " + (failed ? amber : sky.ink) + (working ? " animate-spin motion-reduce:animate-none" : "")} />
    <div className="min-w-0 flex-1 space-y-1.5 wrap-anywhere">
      <p className={"font-medium" + (failed ? " " + amber : "")}>{working ? "Updating to AskerDo " + version : failed ? "AskerDo " + version + " is not installed" : "AskerDo " + version + " is out"}</p>
      {working ? <>
        <p>{steps[step] ?? "Working."}{step === "download" && total > 0 && " " + mb(had) + " of " + mb(total) + " MB."}</p>
        {step === "download" && total > 0 && <Meter value={Math.min(100, had / total * 100)} label="Downloaded" />}
        <p className="text-muted-foreground">Your threads keep running, and you can close T3 meanwhile.</p>
      </> : failed ? <p>{says}</p> : <>
        {notes.length > 0 && <ul className="list-disc space-y-0.5 ps-4">{notes.map((note, i) => <li key={i} title={note}><span className="line-clamp-2">{note}</span></li>)}</ul>}
        {state === "board" && board ? <p className={amber}>Update your board at {board.at} first. It runs AskerDo {board.runs}, and this one needs {board.needs} or later. Then Update shows up here.</p> :
          state === "owner" ? <p>AskerDo runs from a development copy on this {sys.pc}, so its owner updates it.</p> :
          <p>Update installs it on this {sys.pc}. T3&apos;s window reloads, and maybe once more for the newest T3 screens. Your threads keep running.</p>}
      </>}
      {trouble && <p role="alert" className={amber}>{trouble}</p>}
      {!working && <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {(state === "available" || failed) && update && <button type="button" disabled={sending} className={button} onClick={() => void press()}>{failed ? "Try again" : "Update"}</button>}
        {page && <a href={page} target="_blank" rel="noopener noreferrer" className={"rounded underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring " + violet}>All changes</a>}
      </div>}
    </div>
    {!working && !kept && <button type="button" aria-label="Close" onClick={close}
      className="-m-1 inline-flex shrink-0 items-center justify-center rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"><X aria-hidden="true" className="size-3.5" /></button>}
  </div>;
}
