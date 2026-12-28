import { useState } from "react";
import { WriteButton } from "./Away";
import { finishHeld, type Panel } from "./desktop";
import { primary } from "./palette";
import type { PaneProps } from "./paneContext";
import { RecordNumber } from "./RecordLink";
import { stateColors } from "./stateColors";
import { focusRing, muted } from "./styles";

const warn = stateColors.needsYou.ink;
const go = `min-h-8 rounded-md px-3 font-semibold disabled:opacity-60 ${primary} ${focusRing}`;
const quiet = `min-h-7 rounded-md bg-foreground/5 px-2.5 font-medium hover:bg-foreground/10 ${focusRing}`;

// Why a track cannot finish yet, and the way to what is left.
export function FinishHeld({ track, show, close }: { track: Panel["track"]; show: (section?: string) => void; close: () => void }) {
  const open = track.total - track.done;
  return <section data-askerdo-finish-held="" aria-label={"Why " + track.id + " cannot finish yet"} className="space-y-3 text-xs">
    <p>{open > 0 ? <><strong>{open} {open === 1 ? "task is" : "tasks are"} still open.</strong> Finish or move {open === 1 ? "it" : "them"} first.</> :
      <><strong>Finished work still needs a review.</strong> The track can close after that.</>}{!track.map && " Open the board to see which."}</p>
    <div className="flex flex-wrap gap-2">{track.map && <button type="button" className={quiet} onClick={() => show(open > 0 ? undefined : "coverage")}>Show {open === 1 ? "it" : "them"} on the map</button>}
      <button type="button" className={quiet} onClick={close}>Close</button></div>
  </section>;
}

export function FinishTrack({ panel, waiting, finish, show, close }: { panel: Panel;
  // Its open and sleeping questions.
  waiting: number; finish: NonNullable<PaneProps["finishTrack"]>;
  // Shows what is left on the map.
  show: (section?: string) => void; close: () => void }) {
  const { track } = panel;
  const [outcome, edit] = useState("");
  const [state, update] = useState<"ready" | "pending" | "done" | { says: string; asked?: true }>("ready");
  const pending = state === "pending" || state === "done";
  const open = track.total - track.done;
  const held = finishHeld(track);
  if (open > 0 || held) return <FinishHeld track={track} show={show} close={close} />;
  return <section data-askerdo-finish-track="" aria-label={"Finish " + track.id} className="space-y-3 text-xs">
      <p>This closes <RecordNumber id={track.id} /> on the board and frees this thread for another track. Work that waits for it may start.</p>
      {held === undefined && track.total > 0 && <p className={warn}>Whether a review is still owed is not known here. The board checks before it closes the track.</p>}
      {waiting > 0 && <p className={warn}>{waiting} open or sleeping {waiting === 1 ? "question stays" : "questions stay"} on the board. One about where this track's work goes must be answered first.</p>}
      <label className="block font-medium">How it ended <span className={"font-normal " + muted}>Optional</span>
        <textarea className={`mt-1 block w-full resize-y rounded-md border border-border bg-transparent px-2 py-1.5 font-normal pointer-coarse:text-base ${focusRing}`}
          maxLength={512} rows={2} value={outcome} disabled={pending} onChange={event => edit(event.target.value)} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <WriteButton disabled={pending} className={go}
          onClick={async () => {
            if (pending) return;
            update("pending");
            try {
              const { status, says = "" } = await finish(outcome.trim());
              update(status === "saved" ? "done" : status === "refused" ? { says } : { says, asked: true });
            } catch (error) { update({ says: error instanceof Error ? error.message : "" }); }
          }}>{state === "done" ? "Finished" : pending ? "Finishing" : "Finish " + track.id}</WriteButton>
        {!pending && <button type="button" className={quiet} onClick={close}>Cancel</button>}
      </div>
      {typeof state === "object" && state.asked && <p role="status" className={muted}>{state.says}</p>}
      {typeof state === "object" && !state.asked && <p role="alert" className={warn}>{state.says || "The board did not confirm it."} Check the track there for remaining work, a review or an open question before trying again.</p>}
  </section>;
}
