import { Eye, LockKeyhole } from "lucide-react";
import { useState } from "react";
import type { Decision } from "./desktop";
import { amber, sky, success, violet } from "./palette";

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
  const label = kind === "look" ? "What to try" : kind === "go" ? "What would run" : kind === "todo" ? "What to do" : "Before answering";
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
      {(detail.points ?? (detail.why ? [{ label: "Why", text: detail.why }] : [])).map(({ label, text }) => <p key={label}><strong>{label}</strong> · <bdi>{text}</bdi></p>)}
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
