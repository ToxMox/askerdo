import { ArrowRight, BookOpen, CheckCircle2, ChevronDown, Copy, FilePenLine, Gauge, Layers3, MessageCircleQuestion,
  ExternalLink, Milestone, Route, ShieldCheck, SquareTerminal, type LucideIcon } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { useWindow } from "./t3Parts";
import type { DraftRequest } from "./HandoffView";
import type { CheckedFinish, FinishSetup } from "./finishSetup";
import { reviewMinutes, type ReviewMinutes, type ReviewSelection } from "./reviewSelection";
import { isAskerDoStyleText, styleRequest, type StyleAttachment } from "./styleRecord";
import { amber, primary, sky, success, violet } from "./palette";
import { ReleaseNotice } from "./ReleaseNotice";
import { VersionCheck } from "./VersionNotice";
import type { Connection } from "./view";
import type { LocalVersion } from "./localVersion";
import { guide } from "./guidePages.mjs";
import { rememberFold, type FoldKey } from "./folds";
import { sys, onMac } from "./system";

const focus = "focus-visible:outline-2 focus-visible:outline-ring";
const muted = "text-muted-foreground";

// Only topics of fixed text take a fold key; ones holding commands or requests stay shut.
function Topic({ title, icon: Icon, tone, children, ...shut }: {
  title: string; icon: LucideIcon; tone: string; children: ReactNode;
} & ({ fold: FoldKey; detailsRef?: never } | { fold?: never; detailsRef?: Ref<HTMLDetailsElement> | undefined })) {
  return <details ref={shut.fold ? rememberFold(shut.fold) : shut.detailsRef} className="group">
    <summary className={"flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2.5 font-medium hover:bg-foreground/5 [&::-webkit-details-marker]:hidden " + focus}>
      <Icon aria-hidden="true" className={"size-4 shrink-0 " + tone} />
      {title}
      <ChevronDown aria-hidden="true" className="ms-auto size-3.5 shrink-0 text-muted-foreground group-open:rotate-180" />
    </summary>
    <div className="space-y-2 px-3 pb-3 leading-relaxed text-muted-foreground [&_strong]:font-medium [&_strong]:text-foreground">
      {children}
    </div>
  </details>;
}

// Mounting bakes the index from the plugin's own guide pages. Only links into the
// public repository at this release's tag are drawn as links; a page with none is read locally.
const guideRoot = guide.repo + "/blob/v" + guide.version + "/";
function guideLink(href: string) {
  try {
    const url = new URL(href);
    return url.protocol === "https:" && url.href === href && href.startsWith(guideRoot) ? href : undefined;
  } catch { return undefined; }
}

function GuidePages() {
  const outside = "(opens on GitHub)";
  return <Topic title="AskerDo guide pages" fold="guide-pages" icon={BookOpen} tone={violet}>
    <p>Links open the AskerDo {guide.version} guide on GitHub.</p>
    <ul className="space-y-2" aria-label="AskerDo guide pages">
      {guide.pages.map(entry => {
        const href = guideLink(entry.href);
        return <li key={entry.page} className="min-w-0">
          {href ? <a href={href} target="_blank" rel="noopener noreferrer"
            className={"inline-flex items-start gap-1 rounded font-medium text-foreground underline-offset-2 hover:underline " + focus}>
            {entry.title}<ExternalLink aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
            <span className="sr-only"> {outside}</span>
          </a> : <span className="font-medium text-foreground">{entry.title}</span>}
          {entry.summary && <p className="text-xs">{entry.summary}</p>}
          {!href && <p className="text-xs">Read <strong>{entry.page}</strong> in
            your AskerDo checkout. Setup, board, status and handoff steps are also in Help's topics.</p>}
        </li>;
      })}
    </ul>
  </Topic>;
}

function WorkPreference({ request, draft }: { request: string; draft: DraftRequest | undefined }) {
  const id = useId();
  const [result, report] = useState("");
  return <Topic title="Keep a thread working to the end" icon={Route} tone={sky.ink}>
    <p>This adds a request to your message. It cannot wake a thread that has given its last reply.
      In Codex, ask for a Goal to keep one aim over several turns.</p>
    <pre role="region" aria-label="Work preference preview" tabIndex={0}
      className={"max-h-44 overflow-y-auto rounded-lg border border-border bg-background p-2.5 font-sans whitespace-pre-wrap text-foreground wrap-anywhere select-text " + focus}>
      {request}
    </pre>
    <button type="button" disabled={!draft} aria-describedby={id}
      className={"inline-flex items-center gap-2 rounded-lg px-3 py-2 font-medium disabled:opacity-50 " + primary + " " + focus}
      onClick={() => { if (draft) report(draft(request)); }}>
      Add to my message <ArrowRight aria-hidden="true" className="size-3.5" />
    </button>
    <p role="status" id={id} className="text-xs">
      {!draft ? "The message box cannot take it now. Copy the text above instead." : result || "Send it together with your task."}
    </p>
  </Topic>;
}

function useFinishReview(inspect: (signal: AbortSignal) => Promise<CheckedFinish | undefined>) {
  const owner = useWindow();
  const { document } = owner;
  const [state, update] = useState<"idle" | "checking" | "ready" | "unavailable" | "starting" | "changed" | "opened" | "unknown">("idle");
  const live = useRef<AbortController | null>(null);
  const root = useRef<HTMLElement>(null);
  const [review, display] = useState<CheckedFinish>();
  const id = useId();
  useLayoutEffect(() => () => live.current?.abort(), []);
  useLayoutEffect(() => {
    if (state !== "ready") return;
    const topic = root.current?.closest("details");
    const invalidate = () => { display(undefined); update("idle"); };
    const hidden = () => { if (document.hidden || !topic?.open) invalidate(); };
    topic?.addEventListener("toggle", hidden);
    document.addEventListener("visibilitychange", hidden);
    owner.addEventListener("blur", invalidate);
    return () => {
      topic?.removeEventListener("toggle", hidden);
      document.removeEventListener("visibilitychange", hidden);
      owner.removeEventListener("blur", invalidate);
    };
  }, [state, document, owner]);
  const busy = state === "checking" || state === "starting";
  const sent = state === "opened" || state === "unknown";
  async function run(button: HTMLButtonElement) {
    if (live.current || busy || sent || !button.isConnected || !document.hasFocus() || document.hidden ||
        !button.closest("details")?.open) return;
    const controller = new AbortController();
    live.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    const cancel = () => controller.abort();
    const topic = button.closest("details");
    const closed = () => { if (!topic?.open) cancel(); };
    const hidden = () => { if (document.hidden) cancel(); };
    topic?.addEventListener("toggle", closed);
    document.addEventListener("visibilitychange", hidden);
    owner.addEventListener("blur", cancel);
    try {
      if (!review || state !== "ready") {
        update("checking");
        const checked = await inspect(signal);
        if (!button.isConnected) return;
        display(signal.aborted ? undefined : checked);
        update(checked && !signal.aborted ? "ready" : "unavailable");
      } else {
        update("starting");
        const result = await review.start(signal);
        if (!button.isConnected) return;
        display(undefined);
        update(result);
      }
    } catch {
      if (button.isConnected) {
        display(undefined);
        update(review ? "unknown" : "unavailable");
      }
    } finally {
      owner.removeEventListener("blur", cancel);
      topic?.removeEventListener("toggle", closed);
      document.removeEventListener("visibilitychange", hidden);
      live.current = null;
    }
  }
  return { state, root, review, id, busy, sent, run };
}

// The same two steps serve a new PC and one joining later from the board topic.
function JoinSteps() {
  return <>
    <li>On a {sys.other} already connected to the shared board, run <code>node "$HOME/.claude/askerdo/cli.mjs" join-code</code>.
      The code works once and expires in ten minutes. For the first {sys.other} on a new board, use the setup code in the board's log.</li>
    <li>On this {sys.pc}, run <code>node bin/askerdo.mjs join</code> followed by the board address and the code.</li>
  </>;
}

// Shown before the first command, since a plain join gives a returning PC a second name.
function ReturningPc() {
  return <p className={amber}>If this {sys.pc} was on the board before, keep the name it had. Find it under <strong>This PC</strong> on
    the board's Settings page and add <code>--device</code> followed by that exact name to both join commands.
    Another name adds a second device, or replaces the access of the {sys.other} that has it.</p>;
}

// Setup covers the start hooks. The finish check has a client of its own to prepare and trust, and runs on Windows alone.
function CodexHooks() {
  return <Topic title="Set up Codex hooks" icon={ShieldCheck} tone={sky.ink}>
    <p>The package file, or <code>askerdo t3 setup</code> from a checkout, brings rules, answers and your reply style to every
      Codex thread. No thread needs the hook below to work with AskerDo: <strong>codex-stop</strong> serves only the check of one turn
      that you select yourself. It needs a checkout and Node 26 in Program Files.</p>
    <p>Use a local PowerShell 7 window at the root of the trusted checkout. The hook needs the default Codex home. Each <code>install</code> and <code>trust</code> command prints a preview with
      an <strong>approval</strong> value. Review it, then repeat the command with that value at the end.</p>
    <ol className="list-decimal space-y-2 pl-5">
      <li>Prepare the finish client. Run <code>node integration/t3/release/review.mjs digest</code>, then
        <code> node integration/t3/release/review.mjs prepare</code> followed by the version it printed.
        This creates local files and a signing key. It changes no Codex setting.</li>
      <li>Register the finish hook with <code>node bin/askerdo.mjs hooks install codex-stop</code>.</li>
      <li>Trust it separately with <code>node bin/askerdo.mjs hooks trust codex-stop</code>. Codex ignores a hook it does not trust.</li>
      <li>Check registration with <code>node bin/askerdo.mjs hooks status</code>. To check trust, repeat a trust command
        without a value and look for <strong>trusted</strong>. Reopen any Codex thread that was already running.</li>
    </ol>
    <p>If an AskerDo update leaves the finish hook outdated or unverified, prepare the client again, use <code>update</code> in
      place of <code>install</code>, then review its trust again.</p>
  </Topic>;
}

// Always listed, since a new PC opens on an unsaved chat that has no board topics yet.
function FirstSetup() {
  return <Topic title={"Set up AskerDo on this " + sys.pc} icon={CheckCircle2} tone={success}>
    <p>Run the AskerDo for T3 package file. It needs no Node. It asks whether you want a
      board, then sets up every project and the local server with one answer. To check it later, run this in {sys.shell}: <code>{sys.run + " check"}</code></p>
    <p><strong>No board yet?</strong> The board keeps your questions, tracks and decisions. The package offers one on this {sys.pc}. To make it later, run <code>{sys.run + " run board here"}</code></p>
    <p><strong>A board on another {sys.other}?</strong> There, choose <strong>Add a PC</strong> in the {sys.icon}. Here,
      run <code>{sys.run + " run join"}</code> followed by the board address and the code.</p>
    <p>The steps below are for a checkout.</p>
    <p>Claude Code is not required. Use a local {onMac ? sys.shell : "PowerShell 7"} window at the root of a trusted AskerDo checkout.
      Keep that folder in place, since the launcher runs from it.</p>
    <ReturningPc />
    <ol className="list-decimal space-y-2 pl-5">
      <li>{onMac ? "Install Node 26. macOS does not include it." : "Install PowerShell 7 and Node 26 in Program Files. Windows includes neither."}</li>
      <li>Run <code>node bin/askerdo.mjs status</code>. It changes nothing and gives a fix for each missing or damaged part.</li>
      <li>Preview the launcher and {sys.pc} folder with <code>node bin/askerdo.mjs setup</code>. Add <code>--install</code> to
        create what is missing or replace a launcher whose checkout is gone. Existing settings stay in place.</li>
      <JoinSteps />
      <li>Run <code>node bin/askerdo.mjs t3 setup</code>, review the list, then repeat it with the approval value. It covers
        Codex and Antigravity in every project.</li>
      <li>Run the status command again. Every thread open in T3 on this {sys.pc} then shows its board by itself, whichever {sys.other} runs the thread.</li>
    </ol>
    <p>For a board that several {sys.other}s share, see <strong>Set up a board</strong> in the guide pages below. Keep codes out of messages.</p>
  </Topic>;
}

function FinishConsole({ setup, minutes }: { setup: FinishSetup; minutes: ReviewMinutes }) {
  const { state, root, review, id, busy, sent, run } = useFinishReview(signal => setup.review(minutes, signal));
  return <section ref={root} data-askerdo-finish={state}
    className="space-y-2 rounded-lg border border-border bg-card p-2.5">
    <h4 className={"flex items-center gap-1.5 font-semibold " + sky.ink}>
      <SquareTerminal aria-hidden="true" className="size-4" />Finish review in T3
    </h4>
    {review && <div className="space-y-1.5">
      <p>Match request <code className="select-all font-mono">{review.request}</code> and the {minutes}-minute limit
        in the new terminal. It checks the installed finish client before asking for access.</p>
      <p>Confirm only if work may continue. Keep the terminal open. <strong>Ctrl+C</strong> cancels the check.
        Read access lasts until expiry or revocation.</p>
    </div>}
    {!sent && <button type="button" aria-describedby={id} aria-disabled={busy}
      onKeyDown={event => { if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault(); }}
      onClick={event => { if (event.isTrusted && event.detail <= 1) void run(event.currentTarget); }}
      className={"inline-flex min-h-8 items-center gap-1.5 rounded-lg px-3 py-2 font-medium aria-disabled:opacity-60 " + primary + " " + focus}>
      <ShieldCheck aria-hidden="true" className="size-4" />
      {state === "ready" ? "Open finish terminal" : state === "starting" ? "Opening terminal..." :
        state === "checking" ? "Checking installation..." : "Check the finish client"}
    </button>}
    <p role="status" id={id} className={"text-xs " + (["unknown","unavailable","changed"].includes(state) ? amber : muted)}>
      {state === "idle" && "Check the local installation receipt. This step starts nothing."}
      {state === "ready" && "Opens a new terminal. Only confirmation there requests access."}
      {state === "unavailable" && "The finish client could not be verified. You can preview the manual command below."}
      {state === "changed" && "The request or installation changed. No terminal was opened."}
      {state === "opened" && "Terminal opened. Check its prompt and status. Opening alone grants no access."}
      {state === "unknown" && "Could not confirm startup. Check existing terminals before trying again. No automatic retry."}
    </p>
  </section>;
}

function RequestCheck({ selection, finish }: { selection: ReviewSelection; finish?: FinishSetup | undefined }) {
  const [minutes, change] = useState<ReviewMinutes>(15);
  const [command, display] = useState("");
  const [state, update] = useState<"idle" | "checking" | "copying" | "copied" | "manual" | "error">("idle");
  const { navigator } = useWindow();
  const output = useRef<HTMLPreElement>(null);
  const proof = useRef("");
  const id = useId();
  const version = selection.key + "/" + minutes;
  useLayoutEffect(() => {
    proof.current = version;
    return () => { proof.current = ""; };
  }, [version]);
  async function review(button: HTMLButtonElement) {
    const document = button.ownerDocument;
    if (state === "checking" || state === "copying" || !document.hasFocus()) return;
    const valid = () => proof.current === version && document.hasFocus() && !document.hidden &&
      button.isConnected && button.closest("details")?.open;
    if (!command) {
      update("checking");
      try {
        const result = await selection.command(minutes);
        if (valid()) display(result);
        if (proof.current === version) update("idle");
      } catch { if (proof.current === version) update("error"); }
      return;
    }
    if (!valid()) return;
    update("copying");
    try {
      await navigator.clipboard.writeText(command);
      if (proof.current === version) update("copied");
    } catch {
      if (proof.current !== version) return;
      update("manual");
      if (valid() && output.current && button === document.activeElement) {
        output.current.focus();
        document.getSelection()?.selectAllChildren(output.current);
      }
    }
  }
  const busy = state === "checking" || state === "copying";
  return <section className="max-w-xl space-y-3 rounded-xl border border-border bg-background/60 p-3" data-askerdo-review="">
    <div className="min-w-0 space-y-1">
      <h4 className={"text-xs font-medium " + sky.ink}>Current request</h4>
      <p className="text-foreground wrap-anywhere"><bdi>{selection.preview}</bdi></p>
      {selection.styleAttached && <p className={sky.ink}>Includes the standard AskerDo reply style.</p>}
    </div>
    <fieldset>
      <legend className="mb-1 font-medium text-foreground">Maximum read access</legend>
      <div className="flex gap-1 rounded-lg bg-foreground/5 p-1">
        {reviewMinutes.map(value => <button type="button" key={value} aria-pressed={minutes === value}
          disabled={busy} onClick={() => { change(value); display(""); update("idle"); }}
          className={"min-w-0 flex-1 rounded-md px-1 py-1.5 text-xs font-medium tabular-nums " + focus + " " +
            (minutes === value ? primary : "hover:bg-foreground/10")}>
          {value === 15 ? "15 min" : value / 60 + " hr"}
        </button>)}
      </div>
    </fieldset>
    <p>If you confirm, T3 grants read access across this environment. The check reads just this turn and its pending work.
      No board access and no message.</p>
    {finish && <FinishConsole key={finish.key + "/" + minutes} setup={finish} minutes={minutes} />}
    {command && <>
      <p>Run in PowerShell 7 from a trusted AskerDo checkout built for your exact T3 version. Confirm there and keep it open.
        <strong> Ctrl+C</strong> cancels the check. Read access lasts until expiry or revocation.</p>
      <pre tabIndex={0} role="region" aria-label="Finish check command" ref={output}
        className={"max-h-36 overflow-y-auto rounded-lg border border-border bg-background p-2 text-xs whitespace-pre-wrap text-foreground wrap-anywhere select-all " + focus}>{command}</pre>
    </>}
    <button type="button" aria-describedby={id} aria-disabled={busy}
      onClick={event => { if (event.isTrusted && event.detail <= 1) void review(event.currentTarget); }}
      className={"inline-flex items-center gap-2 rounded-lg px-3 py-2 font-medium aria-disabled:opacity-50 " +
        (finish ? "border border-border hover:bg-foreground/5" : primary) + " " + focus}>
      {command && <Copy aria-hidden="true" className="size-3.5" />}
      {state === "checking" ? "Preparing..." : command ? "Copy finish check command" : "Preview finish check command"}
    </button>
    <p id={id} role="status" className={"text-xs " + (state === "error" ? amber : muted)}>
      {state === "copied" ? "Copied. The check is still off until you run it and confirm in PowerShell." :
        state === "manual" ? "Clipboard unavailable. Select the command and press Ctrl+C." :
        state === "error" ? "This request could not be verified. Nothing started." :
        "Previewing or copying changes nothing in this thread."}
    </p>
  </section>;
}

// One press puts the style in the draft: as a chip where the draft takes one, else as text.
function ReplyStyle({ request, attachment, draft }: { request: string | null | undefined; attachment: StyleAttachment | undefined; draft: DraftRequest | undefined }) {
  const hint = useId();
  const [result, report] = useState<{ request: string; message: string }>();
  const chip = !!attachment && isAskerDoStyleText(request), state = attachment?.state, blocked = attachment?.unavailable;
  const attached = state === "attached", taken = attached || state === "stale" || state === "other" || state === "plain";
  return <Topic title="Reply style" icon={FilePenLine} tone={violet}>
    <p>AskerDo already gives your reply style to every new thread. Add it here when a thread has lost it.</p>
    {request ? <>
      <pre role="region" aria-label="Reply style preview" tabIndex={0} data-askerdo-style-preview=""
        className={"max-h-40 overflow-y-auto rounded-lg border border-border bg-background p-2.5 font-sans leading-relaxed whitespace-pre-wrap text-foreground wrap-anywhere select-text " + focus}>{request}</pre>
      <button type="button" data-askerdo-add-style="" disabled={taken || !!blocked || (!chip && !draft)} aria-describedby={hint}
        className={"inline-flex items-center gap-1.5 rounded-lg px-3 py-2 font-medium " + (attached ? "bg-foreground/5 " + sky.ink : primary + " disabled:opacity-50") + " " + focus}
        onClick={() => {
          const message = chip ? attachment.add(request) : draft?.(request);
          report(message ? { request, message } : undefined);
        }}>
        {attached ? <><CheckCircle2 aria-hidden="true" className="size-3.5" />In your message</> : <>Add to my message<ArrowRight aria-hidden="true" className="size-3.5" /></>}
      </button>
      <p id={hint} role="status" className={state === "stale" ? amber : ""}>
        {attached ? "Send your message to use it. " + sys.erase + " takes the chip out again." :
          state === "stale" ? "Your message holds another version of it. Take that chip out with " + sys.erase + ", then add this one." :
          state === "other" ? "Your message already holds another reply style. Take it out before you add this one." :
          state === "plain" ? "It is in your message. Read it, then send it." :
          blocked || (!draft && !chip ? "The message box cannot take it now. Copy the text above instead." :
          result?.request === request ? result.message : "Nothing is sent by itself. Your saved style does not change.")}
      </p>
    </> : <p>The text of your reply style is not known here.</p>}
  </Topic>;
}

export function GuideView({ styleNote, attachment, workRequest, version, release, review, finish, draft, working }: {
  version?: LocalVersion | undefined; release?: Connection["release"];
  styleNote: string | undefined; workRequest?: string | undefined;
  attachment?: StyleAttachment | undefined;
  review?: ReviewSelection | null | undefined;
  finish?: FinishSetup | undefined;
  draft: DraftRequest | undefined; working: boolean;
}) {
  const request = styleRequest(styleNote);
  return <div className="min-w-0 space-y-4 wrap-anywhere text-xs text-foreground">
    <section className="space-y-2">
      <h3 className="px-1 text-sm font-semibold">Using AskerDo</h3>
      <div className="divide-y divide-border rounded-xl border border-border bg-card">
        <Topic title="Give a thread its track" fold="guide-boards" icon={Layers3} tone={success}>
          <p>Open <strong>Tracks</strong> and press <strong>Pick up</strong> at the track you want, or ask the thread for it by number. The track, its tasks and
            its questions then show here on every {sys.other} you open the thread on.</p>
          <p>A thread keeps its track through a restart, a change of provider or folder, and a move to another {sys.other}. It lets go only when you hand
            the track off, park it, finish it, or another thread takes it.</p>
          <p>None of this needs your approval to read T3. The setting <strong>t3Connect</strong> gives that approval on one {sys.other}, and adds what only T3
            knows, such as a thread's agents, to the panel on your other {sys.other}s.</p>
          <p>Try <strong>See a sample</strong> in Now to look around first. Nothing is sent or saved.</p>
        </Topic>
        <Topic title="Answer a question" fold="guide-chat" icon={MessageCircleQuestion} tone={violet}>
          <p>Press an answer on the question's card, in the reply that asked or in Questions. It is saved on your board and {working ? "joins the running turn." :
            "goes to the thread as a message."} Typing the letters in a message, such as <strong>106a</strong>, does the same.</p>
          <p>The card stays where it was asked and says what was chosen. <strong>Change</strong> is the only press that replaces an answer.</p>
          <p>When the {sys.other} that runs the thread is off, the answer is saved at once and the thread hears it when that {sys.other} is back.</p>
          <p>An answer given in a terminal or in Claude reaches the thread too, and starts its turn while any T3 window with this
            panel is open.</p>
        </Topic>
        <Topic title="Read the status indicators" fold="guide-status" icon={Gauge} tone={sky.ink}>
          <p>Hover over an indicator above the draft or press <strong>Tab</strong> to focus it. Scroll a long tooltip with <strong>Page Up</strong> or <strong>Page Down</strong>{onMac && ", which are Fn and an arrow key on a MacBook"}. Press <strong>Escape</strong> to close it.</p>
          <p>Select the context ring for compaction history. In the panel, use <strong>Left</strong> and <strong>Right</strong> on a tab to switch views.</p>
        </Topic>
        <Topic title="Before a handoff" fold="guide-handoff" icon={Milestone} tone={amber}>
          <p>A handoff lets the track go with a note, and any thread can pick it up under <strong>Tracks</strong>. Press <strong>Hand off</strong> on the
            Handoff page or on the track. The page also shows what is still running or waiting.</p>
          <p>Press it while work still runs and it waits for that. The panel says so, and you can call it off until then.</p>
          <p>You do not need one when the thread gets full. It sums itself up, goes on by itself and keeps its track.</p>
          <p><strong>Reminder timing</strong>, the alarm clock in the header, reminds you to stop at a good point before that.</p>
        </Topic>
        <FirstSetup />
        {!onMac && <CodexHooks />}
        {release && <ReleaseNotice release={release} kept />}
        {version && <Topic title="Local installation" icon={SquareTerminal} tone={sky.ink}><VersionCheck version={version} /></Topic>}
        {workRequest && <WorkPreference key={workRequest} request={workRequest} draft={draft} />}
        {review !== undefined && <Topic title="Check one turn before it ends" icon={ShieldCheck} tone={sky.ink}>
          <p>A thread ends its turn when it is done, and AskerDo never holds it back. What is still open stays on the track, and
            the thread is reminded of a finished agent's task at its next message.</p>
          <p>For one Codex turn you can ask for more: select the request below and keep its terminal open. Before that turn ends, Codex
            checks once for unfinished work and can go on. It cannot restart a finished turn or open another thread.</p>
          <p><strong>Requires setup.</strong> Follow <strong>Set up Codex hooks</strong> above to prepare the finish client, then register
            and trust <strong>codex-stop</strong>. T3 cannot confirm hook trust here.</p>
          {review ? <RequestCheck key={review.key} selection={review} finish={finish} /> :
            <p>No eligible request. Use one active Codex request with no pending decisions, queued messages or agents.
              It can include the standard Reply style chip at the start or end, with no other attachments.</p>}
        </Topic>}
      </div>
    </section>

    <section className="divide-y divide-border rounded-xl border border-border bg-card" data-askerdo-guide-pages="">
      <GuidePages />
      <ReplyStyle request={request} attachment={attachment} draft={draft} />
    </section>
  </div>;
}
