import { useWindow } from "./t3Parts";
import { amber, pressed, primary, sky, violet as accent } from "./palette";
import { Activity as ActivityIcon, ArrowRight, Bot, CircleDot, ClipboardList, Clock3, Copy, FilePenLine,
  ListChecks, LoaderCircle, MessageCircleQuestion, Milestone, RotateCcw, Route, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { CheckpointPreview } from "./CheckpointPreview";
import type { ChatCheckpoint } from "./chatCheckpoints";
import type { DraftReview } from "./handoffBatch";
import { agentRequestLabel, contextReading, continuityConflicts, continuityRequests,
  cutoffFromNow, cutoffHours, handoffReading, handoffReservation, reservationCounts } from "./session";
import { WriteButton } from "./Away";
import { letTrackGo, mayLetGo } from "./letGo";
import type { Destination, LetGoResult, Tab } from "./paneContext";
import { trackRead, usePanel, type PanelData } from "./panelContext";
import { RecordNumber } from "./RecordLink";
import { stateOf, type Session } from "./sessionState";
import { AgentRequest } from "./WorkerCards";
import { fullness } from "./ContextCards";
import type { Panel } from "./desktop";

export type DraftRequest = (text: string, alternatives?: readonly string[]) => string;
type Request = keyof typeof continuityRequests;
const reasons = {
  input: ["T3 waits for you", "Answer T3's request first. The thread cannot go on without it."],
  agent: ["An agent waits for you", "It asks for something under Working on. Answer it before you hand off, even when the run has ended."],
  compacting: ["The thread is summing itself up", "Let it finish, then check that it still knows what was open."],
  working: ["Work is still running", "A hand off waits until the running work is done."],
  questions: ["A question holds up work", "Answer it first, or leave it. An open question stays on the track for the next thread."],
  track: ["Tasks are still in hand", "They stay on the track, and the next thread sees what was being worked on."],
  titles: ["The track could not be read", "Only its questions are known here. Look at the track on the board before you hand off."],
  stopped: ["The last run ended early", "It failed or was stopped. Look at what was finished before another thread goes on."],
  unknown: ["T3 has not said whether the work is done", "Look at the thread and its agents first."],
  unfinished: ["The plan still has open steps", "The last run ended before they were done."],
  quiet: ["Nothing is running", "This is a good moment to stop here or to hand off."],
} as const;
const calm: readonly (keyof typeof reasons)[] = ["quiet", "working", "track", "unfinished"];
const requestNames = { Continue: "Go on", Checkpoint: "Checkpoint", Handoff: "Handoff note" } as const;
const btn = "rounded-lg hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-ring";
const quiet = "text-muted-foreground";
const small = "text-xs font-semibold";
const number = (n: number) => n.toLocaleString();

function Fact({ icon: Icon, label, value, warn, visit }: {
  icon: LucideIcon; label: string; value: string; warn?: boolean; visit?: (() => void) | undefined;
}) {
  const body = <>
    <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    <span className={"shrink-0 " + quiet}>{label}</span>
    <span className={"ms-auto min-w-0 text-end font-medium tabular-nums " + (warn ? amber : "")}>{value}</span>
    {visit && <ArrowRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />}
  </>;
  const row = "flex w-full items-center gap-2 px-2 py-1.5";
  return visit ? <button type="button" className={row + " " + btn} onClick={visit}>{body}</button> :
    <div className={row}>{body}</div>;
}

// The press that hands the track off, the same as on the Tracks tab.
function HandOffNow({ board }: { board: NonNullable<PanelData["board"]> }) {
  const { connection, go } = usePanel(), { track, answerHere } = board.panel;
  const [result, show] = useState<{ status: LetGoResult["status"] | "pending"; says?: string | undefined }>();
  const busy = useRef(false);
  if (!mayLetGo(board)) return answerHere === false ? <p className={quiet}>Another thread has this track, so it cannot be handed off from here.</p> : null;
  const waits = !!connection?.letting && !connection.letting.failed, pending = result?.status === "pending";
  async function press() {
    if (busy.current) return;
    busy.current = true;
    show({ status: "pending" });
    try { show(await letTrackGo("handoff", board)); }
    catch (error) { show({ status: "refused", says: error instanceof Error ? error.message : undefined }); }
    busy.current = false;
  }
  const refused = result?.status === "refused";
  return <div className="space-y-1.5">
    <WriteButton data-askerdo-hand-off="" disabled={waits || pending || result?.status === "saved"} onClick={() => void press()}
      className={"flex min-h-9 w-full items-center justify-center gap-2 rounded-lg px-3 py-2 font-medium focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60 " + primary}>
      {pending ? <LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" /> : <Milestone aria-hidden="true" className="size-3.5" />}
      <span className="min-w-0 truncate">Hand off {track.name}</span></WriteButton>
    <p role={refused ? "alert" : "status"} className={refused ? amber : quiet}>
      {refused ? result.says || "Nothing was saved. Try again in a moment." : waits ? "It waits for the running work. You can call it off at the top of the panel." :
        result?.says || "Lets the track go with a short note, so any thread can go on with it. You can pick it up again."}</p>
    {!waits && !pending && <button type="button" className={btn + " -ms-1.5 min-h-7 px-1.5 py-1 text-start font-medium " + accent} onClick={() => go("Tracks")}>Write the note yourself, or park it, under Tracks</button>}
  </div>;
}

type Visit = (tab: Tab, target?: Destination["target"]) => void;

function boardReading({ track }: Panel) {
  const counts = track.map?.counts, hand = track.inHand;
  return { busy: !!(hand?.length || counts?.running || counts?.unconfirmed),
    task: !hand ? "Not known" : hand[0] ? hand[0].name + (hand.length > 1 ? " and " + (hand.length - 1) + " more" : "") : "None" };
}

function TrackChecks({ panel: { track }, task, visit }: { panel: Panel; task: string; visit: Visit }) {
  const counts = track.map?.counts;
  return <section className="rounded-xl border border-border bg-card p-1">
    <h3 className={"flex min-w-0 items-center gap-1.5 px-2 py-1.5 " + small + " " + quiet}>
      <Route aria-hidden="true" className="size-3.5 shrink-0" /><RecordNumber id={track.id} /> <bdi className="truncate">{track.name}</bdi>
    </h3>
    <Fact icon={ClipboardList} label="In hand" value={task}
      visit={() => visit("Track", track.inHand ? "task" : undefined)} />
    {counts && (counts.unconfirmed > 0 || counts.running > (track.inHand?.length ?? 0)) &&
      <Fact icon={ListChecks} label="On the track" value={counts.running + " running, " + counts.unconfirmed + " without a report"}
        warn visit={() => visit("Track", "map")} />}
  </section>;
}

type ReservationInput = { count: number; cutoff: string };

function checkReservation({ count, cutoff }: ReservationInput, reviewedZone?: string) {
  const preview = handoffReservation(count, cutoff, Date.now(), reviewedZone);
  // A zone change must never extend the reviewed deadline. Require a new
  // choice even when the same wall time would still be in the future.
  return { count, cutoff: reviewedZone && reviewedZone !== preview.zone ? "" : cutoff, preview };
}

// Remount with each exact preview so a late clipboard result cannot describe a different request.
function StandaloneRequest({ request, disabled, current }: {
  request: string; disabled: boolean; current: () => boolean;
}) {
  const preview = useRef<HTMLDivElement>(null);
  const [state, report] = useState<"idle" | "copying" | "copied" | "manual">("idle");
  const { document, navigator } = useWindow();
  async function copy(button: HTMLButtonElement) {
    if (disabled || state === "copying" || document.hidden || !current()) return;
    report("copying");
    try {
      await navigator.clipboard.writeText(request);
      report("copied");
    } catch {
      report("manual");
      const field = preview.current;
      if (field && !document.hidden && document.activeElement === button) {
        field.focus();
        document.getSelection()?.selectAllChildren(field);
      }
    }
  }
  return <div className="space-y-1.5">
    <div className={"flex flex-wrap items-center justify-between gap-1 " + quiet}>
      <span className={small}>Standalone request</span>
      <span>Scroll to read it all</span>
    </div>
    <div ref={preview} data-askerdo-request="" role="region" aria-label="Handoff request preview" tabIndex={0}
      className="max-h-52 overflow-y-auto rounded-lg border border-border bg-background p-2.5 font-sans leading-relaxed whitespace-pre-wrap wrap-anywhere select-text focus-visible:outline-2 focus-visible:outline-ring">{request}</div>
    <p className={"text-xs leading-relaxed " + quiet}>
      For standalone review, start a new turn with only this exact text. Leave out attachments and added context.
    </p>
    <button type="button" disabled={disabled} aria-disabled={disabled || state === "copying"}
      className={btn + " flex w-full items-center justify-center gap-2 border border-border px-3 py-2 font-medium aria-disabled:opacity-50 " + accent}
      onClick={event => void copy(event.currentTarget)}>
      <Copy aria-hidden="true" className="size-3.5" />Copy exact request
    </button>
    <p role="status" className={"text-xs empty:hidden " + quiet}>
      {state === "copying" && "Copying request..."}
      {state === "copied" && "Copied. Your draft is unchanged."}
      {state === "manual" && "Clipboard unavailable. Select and copy the full preview above."}
    </p>
  </div>;
}

function RequestBuilder({ draft, canContinue, blocked }: {
  draft: DraftRequest; canContinue: boolean; blocked: string | null;
}) {
  const id = useId();
  // A status change must never swap the text underneath the user's click.
  const [selected, select] = useState<Request>(canContinue ? "Continue" : "Checkpoint");
  const owner = useWindow();
  const [edit, configure] = useState<ReturnType<typeof checkReservation> | null>(null);
  const [result, report] = useState<string>();
  const outdated = selected === "Continue" && !canContinue;
  const kinds: Request[] = canContinue || outdated ? ["Continue", "Checkpoint", "Handoff"] : ["Checkpoint", "Handoff"];
  const reservation = edit?.preview;
  const request = reservation ? reservation.request : continuityRequests[selected];
  const deadline = reservation?.deadline;

  useEffect(() => {
    if (!edit || deadline == null) return;
    const refresh = () => {
      const fresh = checkReservation(edit, edit.preview.zone);
      configure(current => current === edit ? fresh : current);
    };
    // A distant cutoff may be beyond the maximum delay accepted by setTimeout.
    const timer = owner.setTimeout(refresh, Math.min(2_147_483_647, Math.max(0, deadline - Date.now())));
    owner.addEventListener("focus", refresh);
    return () => {
      owner.clearTimeout(timer);
      owner.removeEventListener("focus", refresh);
    };
  }, [edit, deadline, owner]);

  function update(value: ReservationInput | null, reviewedZone?: string) {
    configure(value && checkReservation(value, reviewedZone));
    report(undefined);
  }
  function current() {
    if (!request || blocked || outdated) return false;
    // A sleeping desktop may miss the timer or wake in a different zone.
    if (edit) {
      const fresh = checkReservation(edit, edit.preview.zone);
      if (fresh.preview.request !== request) {
        configure(fresh);
        report(undefined);
        return false;
      }
    }
    return true;
  }
  function add() {
    if (request && current()) report(draft(request, continuityConflicts));
  }

  return <section className="space-y-2.5 rounded-xl border border-border bg-card p-3">
    <h3 className="flex items-center gap-1.5 font-semibold"><FilePenLine aria-hidden="true" className={"size-4 " + accent} />Ask the thread first</h3>
    <p className={"leading-relaxed " + quiet}>The thread can write down where it stands, or go on with its plan. The words go into your message box, and nothing is sent.</p>
    <div role="group" aria-label="Request type" className="flex flex-wrap gap-1 rounded-lg bg-foreground/5 p-1">
      {kinds.map(kind => <button key={kind} type="button" aria-pressed={selected === kind}
        className={btn + " flex-auto rounded-md px-1.5 py-1 text-xs font-medium " + pressed}
        disabled={kind === "Continue" && !canContinue} onClick={() => {
          if (kind !== selected) { select(kind); update(null); }
        }}>{requestNames[kind]}</button>)}
    </div>
    {selected === "Handoff" && <div className={"min-w-0 space-y-2.5 rounded-lg border p-2.5 " +
      (edit ? "border-violet-500/35 bg-violet-500/5" : "border-border")}>
      <label className="flex cursor-pointer items-start gap-2 font-medium">
        <input type="checkbox" className="size-4 shrink-0 accent-[#7521e4] focus-visible:outline-2 focus-visible:outline-ring"
          checked={!!edit} onChange={e => update(e.target.checked ? { count: 1, cutoff: "" } : null)} />
        Reserve follow-up threads
      </label>
      {edit && reservation ? <>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="font-medium">New threads</span>
          <div role="group" aria-label="New threads" className="flex flex-auto gap-1 rounded-lg bg-foreground/5 p-1">
            {reservationCounts.map(n => <button type="button" key={n} aria-pressed={edit.count === n}
              className={btn + " min-h-7 min-w-7 flex-1 rounded-md font-semibold tabular-nums " + pressed}
              onClick={() => update({ ...edit, count: n }, reservation.zone)}>{n}</button>)}
          </div>
        </div>
        <div aria-live="polite" className="space-y-1 rounded-lg border border-border bg-card px-2 py-1.5">
          <div className={"flex items-center gap-1.5 font-semibold " + sky.ink}>
            <Route aria-hidden="true" className="size-3.5 shrink-0" />Up to {edit.count + 1} threads in all
          </div>
          <div aria-hidden="true" className="flex items-center gap-1 py-1 text-xs font-semibold tabular-nums">
            <span className={"rounded-full px-2.5 py-1 " + sky.badge}>Current</span>
            {reservationCounts.slice(0, edit.count).map(n => <div key={n} className="flex min-w-0 flex-1 items-center gap-1">
              <span className="h-px flex-1 bg-violet-500/40" />
              <ArrowRight className={"-ms-2 size-3 shrink-0 " + accent} />
              <span className={"grid size-6 shrink-0 place-items-center rounded-full border border-violet-500/40 " + accent}>{n + 1}</span>
            </div>)}
          </div>
          <p className={"text-xs leading-relaxed " + quiet}>
            One thread has the track at a time. The last one can work until the time you set. Unused threads stay empty.
          </p>
        </div>
        <div className="min-w-0 space-y-1">
          <label className="block font-medium" htmlFor={id}>Stop at local time</label>
          <div role="group" aria-label="Set cutoff from now" className="flex flex-wrap items-center gap-1 py-0.5 text-xs">
            <span className={"me-1 " + quiet}>From now</span>
            {cutoffHours.map(hours => <button key={hours} type="button"
              aria-label={"Set cutoff " + hours + " hours from now"}
              className={btn + " min-h-7 min-w-9 flex-1 rounded-md border border-violet-500/25 bg-card px-1.5 font-semibold tabular-nums " + accent}
              onClick={() => update({ count: edit.count, cutoff: cutoffFromNow(hours, Date.now()) })}>
              {hours}h
            </button>)}
          </div>
          <input id={id} type="datetime-local" step="60" value={edit.cutoff} aria-required="true"
            aria-describedby={id + "-zone " + id + "-error"} aria-invalid={!!edit.cutoff && !!reservation.error}
            onChange={e => update({ ...edit, cutoff: e.target.value })}
            onKeyDown={e => { if (e.key === "Enter") e.stopPropagation(); }}
            className="block w-full min-w-0 max-w-full rounded-lg border border-border bg-card px-1.5 py-1.5 text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-ring dark:scheme-dark" />
          <div id={id + "-zone"} className={"flex items-start gap-1.5 text-xs " + quiet}>
            <Clock3 aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
            <span>{reservation.zone.replaceAll("_", " ")}, for all threads</span>
            <span className="sr-only" role="status">
              {reservation.deadline ? "Cutoff set to " + edit.cutoff.replace("T", " ") : ""}
            </span>
          </div>
          <p id={id + "-error"} role="status" className={"text-xs empty:hidden " + (edit.cutoff ? amber : quiet)}>
            {reservation.error}
          </p>
        </div>
        <p className={"text-xs leading-relaxed " + quiet}>
          This only writes the request. The thread itself starts the others and keeps to the time.
        </p>
      </> : <p className={"text-xs " + quiet}>Optional. Choose how many handoffs to allow and when to stop.</p>}
    </div>}
    {request && (reservation ? <>
      <StandaloneRequest key={request} request={request} disabled={!!blocked} current={current} />
      <div className="space-y-1 border-t border-border pt-2">
        <h4 className={small + " " + quiet}>Ordinary thread</h4>
        <p className={"text-xs leading-relaxed " + quiet}>
          Add the request after your existing text. Extra text or edits make it ineligible for standalone review.
        </p>
      </div>
    </> : <p data-askerdo-request="" className="border-s-2 border-violet-500/40 ps-2.5 leading-relaxed select-text">{request}</p>)}
    <button type="button" disabled={!!blocked || outdated || !request}
      className={btn + " flex w-full items-center justify-center gap-2 border border-border px-3 py-2 font-medium disabled:opacity-50 " + accent}
      onClick={add}>
      Add to my message <ArrowRight aria-hidden="true" className="size-3.5" />
    </button>
    <p role="status" className={"text-xs " + quiet}>
      {blocked || (outdated ? "The thread has moved on. Choose a new request." :
        !request ? "If an older request is in the thread, edit or remove it before sending." :
        result || (reservation ? "Read it in the message box before you send it. Your own text stays in place." :
          "Read it in the message box, then send it."))}
    </p>
  </section>;
}

function ReservedDrafts({ review }: { review: DraftReview }) {
  const [results, setResults] = useState<ReturnType<DraftReview["check"]>>();
  // The first check starts watching sends, so one begun before the button is pressed is seen too.
  const watch = useRef(review.check);
  useEffect(() => { watch.current(); }, []);
  return <section className="space-y-1 rounded-lg border border-border p-2">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <strong>{review.count === 1 ? "1 reserved thread" : review.count + " reserved threads"}</strong>
      <button type="button" className={btn + " px-2 py-1 " + sky} onClick={() => setResults(review.check())}>
        {results ? "Check again" : "Check drafts"}
      </button>
    </div>
    <div role="status">
      {results === null && <p className={amber}>Check the cutoff and local time zone before continuing.</p>}
      {results?.map((result, i) => <p key={i} className={result.kind === "clean" ? quiet : amber}>
        Thread {i + 2}: {result.kind === "clean" ? "No local draft found" :
          result.kind === "unsent" ? "Unsent changes" : "Draft unavailable"}
      </p>)}
    </div>
    <p className={small + " " + quiet}>Check drafts reads this window and drafts saved by other T3 windows on this device. It leaves every draft in place.</p>
  </section>;
}

export function HandoffView({ data, active, count, blocking, draft, agents, questions, session, compactions, paired, panel, visit, transition, checkpoint, reservedDrafts }: {
  reservedDrafts?: DraftReview | undefined;
  checkpoint?: ChatCheckpoint | undefined;
  transition?: "clear" | "handoff" | undefined;
  data: Session; active: boolean; count: number; blocking: number;
  draft: DraftRequest | undefined; agents: (() => void) | undefined;
  questions: () => void; session: () => void; compactions: () => void;
  paired: boolean; panel: Panel | undefined; visit: Visit;
}) {
  const reading = handoffReading(data, active, blocking);
  const { partial, workers, background } = reading;
  const whole = usePanel(), { board } = whole;
  const tasks = panel && boardReading(panel);
  const reason = !paired || !["unfinished", "quiet", "unknown"].includes(reading.reason) ? reading.reason :
    !panel ? "titles" : tasks?.busy ? "track" : reading.reason;
  const { signal, activity, context } = data;
  const child = agentRequestLabel(signal);
  const { gap, warn } = contextReading(context, data.compacting);
  const { pct } = fullness(context);
  const [heading, detail] = reasons[reason];
  const attention = !calm.includes(reason);
  const pending = activity?.pending;
  const plan = signal && !signal.previous ? data.steps : undefined;
  const next = plan?.find(s => s.status === "running") ?? plan?.find(s => s.status === "pending");
  const planText = !plan?.length ? signal?.previous ? "From an earlier run" : "None" :
    plan.filter(s => s.status === "completed").length + " of " + plan.length + " done";
  const jobs = pending ? [[pending.commands, "command"], [pending.monitors, "monitor"], [pending.other, "task"]]
    .filter(([n]) => !!n).map(([n, name]) => n + " " + name + (n === 1 ? "" : "s")).join(" · ") : null;
  const change = transition === "clear" ? "T3 is about to start this thread over" : transition === "handoff" ? "T3 is about to change the provider" : null;
  const blocked = change ? "Finish or cancel the change in T3 first." : reason === "agent" ?
    "Answer the agent first." : reading.needsInput ? "Answer T3's request first." : null;
  const contextText = data.compacting ? "Summing itself up now" : !context ? "No reading yet" : gap == null ? "The provider has not said when the thread sums itself up" :
    gap <= 0 ? "About to sum itself up" : number(gap) + " tokens until the thread sums itself up";
  return <div className="space-y-3">
    {change && <section role="status" className="space-y-1 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
      <h3 className={"font-semibold " + amber}>{change}</h3>
      <p className="leading-relaxed">What stands below is from before that. Finish or cancel the change in T3 first.</p>
    </section>}
    <section className={"rounded-xl border p-3 " + (attention ?
      "border-amber-500/25 bg-amber-500/5" : "border-violet-500/25 bg-violet-500/5")}>
      <div className={"mb-1.5 flex items-center gap-1.5 " + (attention ? amber : accent)}>
        <Milestone aria-hidden="true" className="size-4 shrink-0" /><h3 className="text-sm font-semibold">{heading}</h3>
      </div>
      {(board || reason !== "working") && <p className={"mb-3 leading-relaxed " + quiet}>{detail}</p>}
      {board ? <HandOffNow key={board.panel.track.id} board={board} /> : trackRead(whole) === "none" &&
        <p>This thread has no track, so there is nothing to hand off. <button type="button" className={btn + " px-1 font-medium " + accent} onClick={() => whole.go("Tracks")}>See the tracks</button></p>}
    </section>
    <section className="rounded-xl border border-border bg-card p-1">
      <Fact icon={ActivityIcon} label="This thread" value={stateOf(data)} visit={session} />
      {child ? <AgentRequest data={data} open={agents} /> :
        <Fact icon={Bot} label="Agents" value={workers ? workers + " active" : active ? "Active" :
          workers === null ? "Not reported" : "None active"} visit={agents} />}
      {(!!background || !!signal?.background && !workers && !active && !child) && <Fact icon={Clock3} label="Background"
        value={jobs || "Work pending"} warn={!!pending?.needsAction} visit={session} />}
      <Fact icon={MessageCircleQuestion} label="Questions" visit={questions} warn={!!blocking}
        value={blocking ? count + " open, " + blocking + (blocking === 1 ? " holds up work" : " hold up work") : count ? count + " open" : "None"} />
      <Fact icon={ListChecks} label="Plan" value={planText} visit={session} warn={!!signal?.unfinished} />
      {next && <div className="mx-1 mb-1 flex items-start gap-2 rounded-lg bg-foreground/5 p-2">
        <CircleDot className={"mt-0.5 size-3 shrink-0 " + accent} />
        <div className="min-w-0">
          <div className={small + " " + quiet}>{next.status === "running" ?
            data.working ? "In progress" : "Last active" : "Next step"}</div>
          <bdi className="mt-0.5 block">{next.text}</bdi>
        </div>
      </div>}
      <button type="button" className={btn + " w-full space-y-1 px-2 py-1.5 text-start"}
        aria-label="How full the thread is, and when it summed itself up" onClick={compactions}>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <RotateCcw className="size-3.5 text-muted-foreground" />
          <span className={quiet}>Context</span>
          <span className={"ms-auto font-medium tabular-nums " + (warn ? amber : "")}>{!data.compacting && pct != null && pct + "% full"}</span>
          <ArrowRight className="size-3 shrink-0 text-muted-foreground" />
        </span>
        <span className={"block ps-5 " + quiet}>{contextText}.{!!activity?.compactions && " Done " + (activity.compactions === 1 ? "once" : activity.compactions + " times") +
          " so far" + (partial ? " in the part that is loaded" : "") + "."}{!!activity?.unconfirmedCompactions && " " + activity.unconfirmedCompactions + " not confirmed."}</span>
      </button>
    </section>
    {panel && tasks && <TrackChecks panel={panel} task={tasks.task} visit={visit} />}
    {reservedDrafts && !change && <ReservedDrafts key={reservedDrafts.key} review={reservedDrafts} />}
    {checkpoint && <CheckpointPreview key={checkpoint.revision} entry={checkpoint} draft={draft} blocked={blocked} />}
    {draft && <RequestBuilder draft={draft} canContinue={reason === "unfinished"} blocked={blocked} />}
  </div>;
}
