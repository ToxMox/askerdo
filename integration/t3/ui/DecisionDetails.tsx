import { Eye, LockKeyhole } from "lucide-react";
import { useState } from "react";
import type { Decision, TaskMap, TextQuestion } from "./desktop";
import { amber, sky, success, violet } from "./palette";
import { RecordNumber } from "./RecordLink";

const kinds = { choice: "Choice", go: "Go-ahead", look: "Visual check", general: "Question" };
const focus = "cursor-pointer rounded font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

type ReviewContent = Omit<NonNullable<Decision["detail"]>, "ask" | "steps"> & {
  steps: Array<{ text: string; note?: string; oneWay?: boolean }>;
};

// The checklist is local to one revision. Only a separate answer control
// can send a message or change the state of a question.
export function ReviewSteps({ kind, detail, checklist }: {
  kind: Decision["kind"]; detail: ReviewContent; checklist: boolean;
}) {
  const [ticks, setTicks] = useState<number[]>([]);
  const { steps, checked, unverified } = detail;
  const irreversible = steps.filter(step => step.oneWay).length;
  const label = kind === "look" ? "What to try" : kind === "go" ? "What would run" : "Before answering";
  const sequence = (
    <ol className="mt-1.5 space-y-2">
      {steps.map((step, index) => {
        const words = (
          <span className="min-w-0 grow wrap-anywhere">
            {step.oneWay && <span className={"me-1.5 inline-flex items-center gap-1 font-semibold " + amber}>
              <LockKeyhole className="size-3 shrink-0" aria-hidden="true" />One-way
            </span>}
            <bdi>{step.text}</bdi>
            {step.note && <span className="mt-0.5 block text-muted-foreground">
              {kind === "look" && <span className={"font-medium " + sky.ink}>Expect{" "}</span>}
              <bdi>{step.note}</bdi>
            </span>}
          </span>
        );
        const ticked = ticks.includes(index);
        return checklist ? (
          <li key={index}>
            <label className={"flex cursor-pointer items-start gap-2 rounded-md p-2 hover:bg-foreground/10 " +
              (ticked ? "bg-green-500/10" : "bg-foreground/5")}>
              <input type="checkbox" checked={ticked}
                className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[#7521e4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                onChange={() => setTicks(previous => previous.includes(index)
                  ? previous.filter(i => i !== index) : [...previous, index])} />
              {words}
            </label>
          </li>
        ) : (
          <li key={index} className={"grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 rounded-md px-2 py-1.5 " +
            (step.oneWay ? "bg-amber-500/10" : "bg-foreground/[.035]")}>
            <span aria-hidden="true" className={"rounded px-1.5 font-mono tabular-nums " +
              (step.oneWay ? "bg-amber-500/15 " + amber : sky.badge)}>{index + 1}</span>
            {words}
          </li>
        );
      })}
    </ol>
  );
  return (
    <>
      {detail.why && <p><strong>Why it matters</strong> · <bdi>{detail.why}</bdi></p>}
      {detail.where && <div className={"flex items-start gap-2 rounded-lg px-2.5 py-2 " + sky.badge}>
        <Eye className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 wrap-anywhere"><strong className="block text-xs">Where to look</strong>
          <bdi className="text-foreground">{detail.where}</bdi>
        </div>
      </div>}
      {detail.waits && <p><strong>What waits</strong> · <bdi>{detail.waits}</bdi></p>}
      {detail.undo && <p><strong>Undo</strong> · <bdi>{detail.undo}</bdi></p>}
      {irreversible > 0 && <p className={"flex items-center gap-1.5 rounded-md bg-amber-500/10 p-2 font-medium " + amber}>
        <LockKeyhole aria-hidden="true" className="size-3.5 shrink-0" />
        {irreversible} {irreversible === 1 ? "step is" : "steps are"} marked one-way. Check before answering.
      </p>}
      {checklist ? (
        <fieldset className="min-w-0">
          <legend className="font-medium">{label}</legend>
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span role="status" aria-atomic="true" className={"tabular-nums " + (ticks.length === steps.length ? success : "text-muted-foreground")}>
              {ticks.length} of {steps.length} checked
            </span>
            <button type="button" disabled={!ticks.length} className={focus + " " + violet + " px-1.5 py-1 disabled:cursor-default disabled:text-muted-foreground"}
              onClick={() => setTicks([])}>Clear checks</button>
          </div>
          {steps.length > 1 && <div aria-hidden="true" className="mt-1 flex gap-1">
            {steps.map((_, i) => <span key={i} className={"h-1 flex-1 rounded-full " +
              (ticks.includes(i) ? "bg-green-500" : "bg-foreground/10")} />)}
          </div>}
          {sequence}
          <p className="mt-1.5 text-muted-foreground">Checks stay in this view. They never submit an answer or approval.</p>
        </fieldset>
      ) : steps.length > 3 && kind !== "go" ? (
        <details>
          <summary tabIndex={0} className={focus + " " + violet}>{label} · {steps.length} steps</summary>
          {sequence}
        </details>
      ) : steps.length > 0 && <div><h4 className="font-medium">{label}</h4>{sequence}</div>}
      {unverified && <div className="border-s-2 border-amber-500/70 ps-2">
        <h4 className={"font-medium " + amber}>{kind === "look" ? "Outside this view" : "Still unchecked"}</h4>
        <ul className="list-disc ps-4">{unverified.map((item, i) => <li key={i}><bdi>{item}</bdi></li>)}</ul>
      </div>}
      {checked && <details>
        <summary tabIndex={0} className={focus + " text-muted-foreground"}>Already checked · {checked.length}</summary>
        <ul className="mt-1 list-disc ps-4">{checked.map((item, i) => <li key={i}><bdi>{item}</bdi></li>)}</ul>
      </details>}
    </>
  );
}

type DraftReview = (text: string, prefix?: string) => string;

// Keep explanation requests separate from option presses, including when
// the user has configured a single press to save an answer immediately.
export function OptionRequest({ number, ask, options, draft, disabled }: {
  number: string | undefined; ask: string; options: readonly { type: string; option: string }[];
  draft: (text: string, prefix: string) => string; disabled: boolean;
}) {
  const [status, setStatus] = useState("");
  if (!options.length) return null;
  const quote = (s: string) => JSON.stringify(s).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const prefix = "About AskerDo " + (number ? number + " " : "") + quote(ask);
  return <details data-askerdo-option-request="" className="min-w-0 text-xs">
    <summary className={focus + " py-1.5 text-muted-foreground"}>Ask about an option</summary>
    <p className="mb-1 text-muted-foreground">Choose an option to draft a question. Your answer stays open.</p>
    {options.map(option => <button type="button" key={option.type} disabled={disabled}
      className={focus + " block w-full px-2 py-1.5 text-start hover:bg-foreground/5 disabled:opacity-50 [overflow-wrap:anywhere]"}
      onClick={event => {
        if (event.currentTarget.ownerDocument.hidden) return;
        const text = prefix + ", please explain option " + option.type + " " + quote(option.option) +
          " and its tradeoffs. I have not decided. Keep the question open and do not take action.";
        setStatus(draft(text, prefix));
      }}>Explain {option.type} · <bdi>{option.option}</bdi></button>)}
    {status && <p role="status" className="mt-1">{status}</p>}
  </details>;
}

function ReviewRequest({ id, draft }: { id: string; draft: DraftReview }) {
  const [message, setMessage] = useState("");
  function request(button: HTMLButtonElement) {
    if (button.ownerDocument.hidden) return;
    const prefix = "Please review AskerDo question " + id + ".";
    setMessage(draft(prefix + " Explain what to check before I decide. Do not answer it or approve any action.", prefix));
  }
  return (
    <>
      <button type="button" className={focus + " " + violet + " mt-1 rounded-md border border-border px-2 py-1.5 hover:bg-foreground/5"}
        onClick={event => request(event.currentTarget)}>Draft review request</button>
      {message && <p role="status" className="mt-1">{message}</p>}
    </>
  );
}

// The Track view omits the review scope. Neither view receives an answer callback.
export function DecisionDetails({ question, decision, rows, reviewScope, draftReview }: {
  question: TextQuestion; decision: Decision | undefined; rows: TaskMap["rows"] | undefined;
  reviewScope?: string | undefined; draftReview?: DraftReview | undefined;
}) {
  const current = decision?.id === question.id ? decision : undefined;
  const canReview = !!reviewScope && /^Q[1-9]\d*$/.test(question.id) && (!decision || !!current);
  const checklist = canReview && current?.kind === "look" && !!current.detail?.steps.length
    && /^[a-f0-9]{64}$/.test(current.revisionTag ?? "");
  // A question can be reissued verbatim. Keep state only for this exact preview and revision.
  const revision = JSON.stringify([reviewScope, question.id, question.name, question.blocking,
    current?.revisionTag, current?.kind, current?.detail, current?.gates]);
  const gates = current?.gates.flatMap(id => {
    const task = rows?.find(row => row.id === id && row.state === "waiting" && row.waits.includes("after " + question.id));
    return task ? [task] : [];
  }) ?? [];
  const affected = <ul className="mt-1 space-y-1">
    {gates.map(task => <li key={task.id} className="flex items-baseline gap-2">
      <RecordNumber id={task.id} look={"text-xs " + violet} /><bdi>{task.name}</bdi>
    </li>)}
  </ul>;
  return (
    <article data-askerdo-decision={question.id}
      className="my-2 space-y-2 rounded-xl border border-border bg-card p-3 text-xs leading-relaxed wrap-anywhere">
      <div className="flex flex-wrap items-center gap-1.5">
        <RecordNumber id={question.id} />
        {current && <span className={"rounded px-1.5 font-medium " + sky.badge}>{kinds[current.kind]}</span>}
        <span className={question.blocking ? amber : "text-muted-foreground"}>{question.blocking ? "Blocking" : "Optional"}</span>
        <span className="ms-auto text-muted-foreground">{checklist ? "Local only" : "Read only"}</span>
      </div>
      <h3 className="text-sm font-semibold"><bdi>{question.name}</bdi></h3>
      {current?.detail && <>
        <p className="text-sm font-medium"><bdi>{current.detail.ask}</bdi></p>
        <ReviewSteps key={revision} kind={current.kind} detail={current.detail} checklist={checklist} />
      </>}
      {gates.length > 3 ? <details>
        <summary tabIndex={0} className={focus + " " + violet}>{gates.length} tasks waiting for this answer</summary>
        {affected}
      </details> : gates.length > 0 && <div className="rounded-lg bg-foreground/5 p-2">
        <h4 className="font-medium">Waiting for this answer</h4>
        {affected}
      </div>}
      <div className="border-t border-border pt-2 text-muted-foreground">
        <p>{!reviewScope && current?.kind === "choice" && gates.length
          ? <>Open Questions to review <RecordNumber id={question.id} /> and the tasks that depend on it.</>
          : <>Ask in the thread to review <RecordNumber id={question.id} /> before deciding.{!current?.detail && " The full details are in the AskerDo text queue."}</>}</p>
        {canReview && draftReview && <ReviewRequest key={revision} id={question.id} draft={draftReview} />}
      </div>
    </article>
  );
}
