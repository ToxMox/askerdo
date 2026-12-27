import { ArrowRight, BookMarked, CheckCheck, CircleAlert, ScanSearch, ChevronDown, Copy, FilePenLine } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useWindow } from "./t3Parts";
import { checkpointDraft, type ChatCheckpoint } from "./chatCheckpoints";
import type { DraftRequest } from "./HandoffView";
import { amber, primary, sky, violet } from "./palette";
import { continuityConflicts } from "./session";

const control = "inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 font-medium focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50";
const muted = "text-xs text-muted-foreground";

function VerifySaved({ verify, current }: {
  verify: NonNullable<ChatCheckpoint["verify"]>; current: () => boolean | undefined;
}) {
  const owner = useWindow();
  const { document } = owner;
  const [result, show] = useState<"idle" | "checking" | "matched" | "unknown">("idle");
  const pending = useRef<AbortController | null>(null);
  const label = useId();
  useLayoutEffect(() => {
    function withdraw() {
      const check = pending.current;
      if (!check) return;
      pending.current = null;
      check.abort();
      show("idle");
    }
    owner.addEventListener("blur", withdraw);
    document.addEventListener("visibilitychange", withdraw);
    return () => {
      owner.removeEventListener("blur", withdraw);
      document.removeEventListener("visibilitychange", withdraw);
      pending.current?.abort();
      pending.current = null;
    };
  }, [owner, document]);
  async function check() {
    if (pending.current || !current()) return;
    const request = new AbortController();
    pending.current = request;
    show("checking");
    function finish(matched: boolean) {
      if (pending.current !== request) return;
      pending.current = null;
      show(!current() ? "idle" : matched ? "matched" : "unknown");
    }
    const timer = setTimeout(() => { request.abort(); finish(false); }, 8000);
    try { finish(await verify(request.signal)); }
    catch { finish(false); }
    finally { clearTimeout(timer); }
  }
  const matched = result === "matched";
  const failed = result === "unknown";
  const Icon = matched ? CheckCheck : failed ? CircleAlert : ScanSearch;
  return <div className="space-y-0.5 rounded-lg bg-foreground/5 p-2">
    <button type="button" aria-describedby={label} aria-disabled={result === "checking"}
      className={control + " -ms-1.5 hover:bg-foreground/5 " + (failed ? amber : sky.ink)} onClick={check}>
      <Icon aria-hidden="true" className="size-3.5" />
      {matched ? "Check again" : result === "checking" ? "Checking saved copy..." : "Verify saved checkpoint"}
    </button>
    <p id={label} role="status" className={muted}>
      {matched ? "Saved text and tool reply match. Check the facts separately."
        : failed ? "Could not confirm this copy. Check the original turn before using it."
        : "Reads one saved tool call from T3. Your draft stays unchanged."}
    </p>
  </div>;
}

// The parent keys this by the complete revision and discards the review
// when the user changes view. No copy of the note lives in browser storage.
export function CheckpointPreview({ entry, draft, blocked }: {
  entry: ChatCheckpoint; draft: DraftRequest | undefined; blocked: string | null;
}) {
  const { navigator } = useWindow();
  const { note, laterMessages, compactions, interrupted } = entry;
  const id = useId();
  const [open, show] = useState(false);
  const [status, report] = useState("");
  const [copying, copyPending] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const live = useRef("");
  const text = checkpointDraft(note);
  useLayoutEffect(() => {
    live.current = open && !blocked ? entry.revision : "";
    return () => { live.current = ""; };
  }, [open, entry.revision, blocked]);
  useLayoutEffect(() => {
    if (!open) return;
    preview.current?.focus({ preventScroll: true });
    preview.current?.scrollIntoView({ block: "nearest" });
  }, [open]);

  function current() {
    const target = preview.current;
    return live.current === entry.revision && target?.isConnected && !target.ownerDocument.hidden &&
      target.ownerDocument.hasFocus() && target.getClientRects().length > 0 && target.textContent === text;
  }
  async function copy() {
    if (!current() || copying) return;
    copyPending(true);
    report("");
    try {
      await navigator.clipboard.writeText(text);
      if (current()) report("Copied the displayed checkpoint.");
    } catch {
      if (current()) {
        preview.current?.focus();
        report("Clipboard unavailable. Select and copy the preview.");
      }
    } finally {
      copyPending(false);
    }
  }
  function toggle(value: boolean) {
    report("");
    show(value);
    if (!value) trigger.current?.focus({ preventScroll: true });
  }

  return <section aria-labelledby={id} className="space-y-2.5 rounded-xl border border-[#9034ff]/35 bg-card p-3 leading-relaxed wrap-anywhere"
    onKeyDown={event => {
      if (!open || event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      toggle(false);
    }}>
    <header className="flex flex-wrap items-center justify-between gap-1">
      <h3 id={id} className="flex items-center gap-1.5 font-semibold">
        <BookMarked className={"size-4 " + violet} aria-hidden="true" />Thread checkpoint
      </h3>
      <span className="rounded-md bg-foreground/5 px-1.5 py-0.5 text-xs font-medium tabular-nums">Turn {entry.turn}</span>
    </header>
    <div className="space-y-1">
      <bdi className="block font-medium">{note.intent}</bdi>
      <p className={muted}>Latest model summary in the loaded thread.</p>
    </div>
    {(interrupted || !!laterMessages || !!compactions) && <p className={"text-xs font-medium " + amber}>
      {[interrupted && "Run ended early",
        laterMessages > 0 && (laterMessages + " newer " + (laterMessages === 1 ? "message" : "messages") + " from you"),
        compactions > 0 && (compactions + " later compaction " + (compactions === 1 ? "entry" : "entries"))].filter(Boolean).join(" · ")}
    </p>}
    <div className="flex gap-2 rounded-lg bg-foreground/5 p-2">
      <ArrowRight aria-hidden="true" className={"mt-0.5 size-3.5 shrink-0 " + sky.ink} />
      <div className="min-w-0">
        <div className={muted + " font-medium"}>Suggested next action</div>
        <bdi>{note.next}</bdi>
      </div>
    </div>
    <button ref={trigger} type="button" className={control + " w-full justify-between hover:bg-foreground/5"}
      aria-expanded={open} aria-controls={open ? id + "-preview" : undefined} onClick={() => toggle(!open)}>
      {open ? "Close preview" : "Review checkpoint"}
      <ChevronDown aria-hidden="true" className={"size-4 " + (open ? "rotate-180" : "")} />
    </button>
    {open && <div id={id + "-preview"} className="space-y-2">
      <p className={muted}>Preview only. No message or ownership change.</p>
      <div ref={preview} data-askerdo-checkpoint-draft="" role="region" aria-label="Checkpoint draft preview" tabIndex={0}
        className="max-h-[min(38dvh,20rem)] overflow-y-auto rounded-lg border border-border bg-background p-2.5 whitespace-pre-wrap select-text focus-visible:outline-2 focus-visible:outline-ring">{text}</div>
      {entry.verify && !blocked && <VerifySaved verify={entry.verify} current={current} />}
      <div className="flex flex-wrap items-center gap-1">
        {draft && <button type="button" className={control + " " + primary} disabled={!!blocked}
          onClick={() => { if (current()) report(draft(text, continuityConflicts)); }}>
          <FilePenLine aria-hidden="true" className="size-3.5" />Add checkpoint to draft
        </button>}
        <button type="button" disabled={!!blocked || copying} className={control + " hover:bg-foreground/5"} onClick={copy}>
          <Copy aria-hidden="true" className="size-3.5" />{copying ? "Copying..." : "Copy checkpoint"}
        </button>
      </div>
      <p role="status" className={muted + " empty:hidden"}>{blocked || status}</p>
    </div>}
  </section>;
}
