import { useLayoutEffect, useRef, useState } from "react";
import { Info } from "lucide-react";
import { useWindow } from "./t3Parts";
import { WriteButton } from "./Away";
import { Tooltip } from "./HoverCard";
import { checkpointHandoff } from "./chatCheckpoints";
import { primary } from "./palette";
import type { HandoffSource, PaneProps } from "./paneContext";
import { RecordNumber } from "./RecordLink";
import { focusRing } from "./styles";
import { sys } from "./system";

type HandoffDraft = { state: string; focus: string; context: string; park: boolean; reason: string; unsaved: Unsaved };
// What the last save attempt proved. An unconfirmed one stays that way until a proven save.
type Unsaved = "" | "refused" | "uncertain";
// Typed words outlive a remount in memory only, kept for the thread and its track.
const handoffDrafts = new Map<string, HandoffDraft>();
// A draft request asked from this form: only a checkpoint from a later turn of the same chat
// and provider can fill it, and only on a press.
const handoffRequests = new Map<string, { source: string; turn: number }>();
const draftAsk = (track: string) => "Draft a handoff note for " + track + " with the askerdo_checkpoint tool: the goal, decisions, " +
  "checks, open items and the next step, in short sentences without links, paths or code. Do not hand off, park or release the track. " +
  "I will review the note in the handoff form.";

// The whole note as typed, before the trimming a save does.
function draftNote(track: string, note: HandoffDraft) {
  const rows: [string, string][] = [["Progress", note.state], ["Next step", note.focus], ["Context", note.context], ...(note.park ? [["Reason to park", note.reason]] as [string, string][] : [])];
  const typed = rows.filter(([, text]) => text);
  return typed.length ? ["Draft " + (note.park ? "park" : "handoff") + " note for " + track + ". " + (note.unsaved === "uncertain"
    ? "A save was not confirmed. Check who holds " + track + " and its note on the board first." : "Not saved to the board."),
    ...typed.map(([label, text]) => label + ":\n" + text)].join("\n\n") : "";
}

// Copies only on a press. A result describes only the exact text it was pressed for.
function CopyDraft({ text, track, uncertain }: { text: string; track: string; uncertain: boolean }) {
  const { navigator } = useWindow();
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [result, report] = useState<{ text: string; state: "copying" | "copied" | "manual" }>();
  const state = result?.text === text ? result.state : undefined;
  useLayoutEffect(() => {
    if (state !== "manual" || !field.current || field.current.ownerDocument.activeElement !== button.current) return;
    field.current.focus();
    field.current.select();
  }, [state]);
  async function copy() {
    if (state === "copying") return;
    const attempt = { text, state: "copying" as const };
    const finish = (state: "copied" | "manual") => report(now => now === attempt ? { text, state } : now);
    report(attempt);
    try { await navigator.clipboard.writeText(text); finish("copied"); } catch { finish("manual"); }
  }
  return <div data-askerdo-handoff-copy="" className="min-w-0 space-y-1">
    <p>{uncertain ? "A save was not confirmed. Check who holds " + track + " on the board before you use this draft."
      : "This note is not saved to the board."} Reloading the page clears it.</p>
    <button ref={button} type="button" aria-disabled={state === "copying"} className={"min-h-7 rounded-md bg-foreground/5 px-2.5 font-medium hover:bg-foreground/10 " + focusRing}
      onClick={() => void copy()}>Copy draft</button>
    {state === "manual" && <textarea ref={field} readOnly rows={6} aria-label="Draft text to copy" value={text}
      className={"block w-full min-w-0 rounded border border-border bg-transparent p-1.5 " + focusRing} />}
    <p role="status" className="empty:hidden">{state === "copied" ? "Draft text copied."
      : state === "manual" ? "Clipboard unavailable. Select and copy the text above." : ""}</p>
  </div>;
}

type HandoffFormStatus = "editing" | "pending" | "saved" | { says: string };

// Which form a half-written note belongs to, if there is one.
export function handoffDraftKind(scope: string | undefined, track: string) {
  const draft = handoffDrafts.get(JSON.stringify([scope, track]));
  return draft && (draft.park ? "park" as const : "handoff" as const);
}

// One form lets the track go for another thread, or sets it aside with a reason.
export function HandoffTrack({ scope, track, submit, drafting, ask, start = "handoff", close }: { start?: "handoff" | "park"; close?: () => void; scope: string; track: string; submit: NonNullable<PaneProps["handoffTrack"]>;
  drafting?: HandoffSource | undefined; ask?: ((text: string) => string) | undefined }) {
  const slot = JSON.stringify([scope, track]);
  const [kept] = useState(() => handoffDrafts.get(slot));
  const [asked, remember] = useState(() => handoffRequests.get(slot));
  const [notice, say] = useState("");
  const [state, progress] = useState(kept?.state ?? "");
  const [focusLine, next] = useState(kept?.focus ?? "");
  const [context, setContext] = useState(kept?.context ?? "");
  const lines = context.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const whereWeWere = lines.join("\n");
  const tooLong = lines.length > 20 || lines.some(line => line.length > 400) || new TextEncoder().encode(whereWeWere).length > 4096;
  const park = start === "park";
  const [reason, why] = useState(kept?.reason ?? "");
  const [status, show] = useState<HandoffFormStatus>("editing");
  const pending = status === "pending" || status === "saved";
  const [unsaved, mark] = useState<Unsaved>(kept?.unsaved ?? "");
  useLayoutEffect(() => {
    if (status === "saved" || !(state || focusLine || context || park || reason)) handoffDrafts.delete(slot);
    else {
      handoffDrafts.delete(slot);
      handoffDrafts.set(slot, { state, focus: focusLine, context, park, reason, unsaved });
      for (const old of handoffDrafts.keys()) if (handoffDrafts.size > 8) handoffDrafts.delete(old);
    }
    if (status === "saved") handoffRequests.delete(slot);
  }, [slot, status, state, focusLine, context, park, reason, unsaved]);
  // The checkpoint only fills the three note fields. Keep a separate reason to park.
  const noteEmpty = !(state || focusLine || context);
  const entry = drafting?.checkpoint;
  const drafted = asked && entry && drafting?.source === asked.source && !entry.interrupted && entry.turn > asked.turn ? entry : undefined;
  function request() {
    if (!ask || !drafting) return;
    const result = ask(draftAsk(track));
    if (result.startsWith("Added to the draft")) {
      const value = { source: drafting.source, turn: drafting.turn };
      handoffRequests.delete(slot);
      handoffRequests.set(slot, value);
      for (const old of handoffRequests.keys()) if (handoffRequests.size > 8) handoffRequests.delete(old);
      remember(value);
    }
    say(result);
  }
  function fillNote() {
    if (!drafted || !noteEmpty || pending) return;
    const fill = checkpointHandoff(drafted.note, true);
    if (typeof fill === "string") return say(fill);
    progress(fill.state);
    next(fill.focus);
    setContext(fill.context);
    say("Filled from the checkpoint in turn " + drafted.turn + ". Review and edit it before you save it.");
  }
  const ready = state.trim() && focusLine.trim() && (!park || reason.trim()) && !tooLong;
  const field = "mt-1 block w-full min-w-0 rounded-md border border-border bg-transparent px-2 py-1.5 font-normal pointer-coarse:text-base " + focusRing;
  const words = !pending && unsaved ? draftNote(track, { state, focus: focusLine, context, park, reason, unsaved }) : "";
  const copyDraft = words && <CopyDraft text={words} track={track} uncertain={unsaved === "uncertain"} />;
  const label = "block font-medium", hint = "mb-1 block font-normal text-muted-foreground", chip = "min-h-7 rounded-md bg-foreground/5 px-2.5 font-medium hover:bg-foreground/10 " + focusRing;
  return <section data-askerdo-handoff-track="" aria-label={"Hand off or park " + track} className="text-xs">
    <fieldset disabled={pending} className="min-w-0 space-y-3">
      {(ask && drafting || drafted) && <div data-askerdo-handoff-draft="" className="min-w-0 space-y-1.5 rounded-lg bg-foreground/5 p-2.5">
        {drafted ? noteEmpty
          ? <button type="button" className={chip} onClick={fillNote}>Use checkpoint from turn {drafted.turn} as draft</button>
          : <p>Your note is editable. The checkpoint from turn {drafted.turn} can only fill a blank note.</p>
          : <p>The thread can draft this note for you to review. The request goes into the message box and is not sent.</p>}
        {ask && drafting && !drafted && <button type="button" className={chip}
          onClick={request}>{asked ? "Ask again for a draft" : "Ask the thread for a draft"}</button>}
        {asked && !drafted && <p className="text-muted-foreground">Send the request when ready. The note appears here after the thread drafts it.</p>}
        <p role="status" className="wrap-anywhere">{notice}</p>
      </div>}
      <label className={label}>Where it stands<span className={hint}>Short, plain sentences. No links, paths or code.</span><input className={field} maxLength={400} value={state}
        onChange={event => progress(event.target.value)} /></label>
      <label className={label}>Next step<input className={field} maxLength={400} value={focusLine}
        onChange={event => next(event.target.value)} /></label>
      <label className={label}>Anything else to know <span className="font-normal text-muted-foreground">Optional</span>
          <textarea className={field} rows={3} value={context} onChange={event => setContext(event.target.value)} /></label>
      {tooLong && <p role="alert">Use up to 20 lines of 400 characters each, within 4 KB total.</p>}
      {park && <label className={label}>Why park it<input className={field} maxLength={400} value={reason}
        onChange={event => why(event.target.value)} /></label>}
      <p className="flex items-start gap-1.5 text-muted-foreground"><span className="min-w-0">This lets go of <RecordNumber id={track} /> and saves this folder's branch and commit with the note. Open work stays on the track. No thread starts.</span>
        <Tooltip text={"No files move. To pick " + track + " up, open this folder at this branch and commit. Another " + sys.other + " can use its own folder when both have the same Git remote."}>
          <button type="button" aria-label="What the next thread needs" className={"shrink-0 rounded p-0.5 hover:text-foreground " + focusRing}><Info aria-hidden="true" className="size-3.5" /></button></Tooltip></p>
      <div className="flex flex-wrap items-center gap-2">
      <WriteButton disabled={!ready || pending} className={`min-h-8 rounded-md px-3 font-semibold disabled:opacity-50 ${primary} ${focusRing}`}
        onClick={async () => {
          if (!ready || pending) return;
          show("pending");
          // Kept as unconfirmed from the press on, in case the form is gone before the answer.
          mark("uncertain");
          try {
            const { status, says = "" } = await submit({ state: state.trim(), focus: focusLine.trim(), ...(park && { parkReason: reason.trim() }), ...(whereWeWere && { whereWeWere }) });
            const saved = status !== "refused";
            // The release may unmount this form before its effects run.
            if (saved) {
              handoffDrafts.delete(slot);
              handoffRequests.delete(slot);
            } else if (unsaved !== "uncertain") mark("refused");
            show(saved ? "saved" : { says });
            if (saved) close?.();
          } catch { show({ says: "The board did not confirm it. Check the track and its note before you try again." }); }
        }}>{pending ? "Saving" : (park ? "Park " : "Hand off ") + track}</WriteButton>
        {close && <button type="button" className={chip} onClick={close}>{state || focusLine || context ? "Close and keep the draft" : "Cancel"}</button>}
      </div>
      {typeof status === "object" && <p role="alert">{status.says || "Nothing was saved. Try again in a moment."}</p>}
      {copyDraft}
    </fieldset>
  </section>;
}
