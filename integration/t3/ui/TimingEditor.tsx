import { AlarmClock, AlertTriangle, Check, Info } from "lucide-react";
import { useId, useRef, useState } from "react";
import { isElement } from "./t3Parts";
import { amber, pressed, primary, sky, success, violet } from "./palette";
import type { Context } from "./session";
import { sys } from "./system";
import type { TimingControls } from "./useTiming";
import { fullPoint, lateWords, markWords, nextStep, parseMark, timing, validTimingPlan, type Timing, type TimingPlan } from "./timing";

type Mode = TimingPlan["mode"];
type Fields = { window: string; wrap: string };
type Edit = { mode: Mode; percent: Fields; tokens: Fields };
const modes = [["estimate", "Automatic"], ["percent", "% of the limit"], ["tokens", "Tokens"]] as const;
const phase = { off: "Off", unknown: "Waiting", before: "On", window: "First reached", wrap: "Second reached", compacting: "Paused" };
const focus = "focus-visible:outline-2 focus-visible:outline-ring";
const quiet = "text-muted-foreground";
const number = (value: number | null) => value === null ? "Not known" : value.toLocaleString();
const unit = (value: number) => number(value) + (value === 1 ? " token" : " tokens");

function editPlan(plan: TimingPlan | null): Edit {
  const read = (mode: "percent" | "tokens") => plan?.mode === mode ?
    { window: String(plan.window), wrap: String(plan.wrap) } : { window: "", wrap: "" };
  return { mode: plan?.mode ?? "estimate", percent: read("percent"), tokens: read("tokens") };
}

function same(a: TimingPlan | null, b: TimingPlan | null) {
  if (!a || !b) return false;
  if (a.mode === "estimate" || b.mode === "estimate") return a.mode === b.mode;
  return a.mode === b.mode && a.window === b.window && a.wrap === b.wrap;
}

// Both marks in one line, by how full the thread is wherever that is known.
function marks(plan: TimingPlan, reading: Timing) {
  const [first, second] = (["window", "wrap"] as const).map(key => markWords(reading[key], reading) ??
    (plan.mode === "estimate" ? key === "window" ? "75% full" : "88% full" : plan.mode === "percent" ? plan[key] + "% of the model's limit" : unit(plan[key])));
  return "Reminds at " + first + ", and again at " + second + ".";
}

function caution(reading: Timing, mode: Mode) {
  const { target, capacity, wrap, window, conflict } = reading;
  if (mode === "estimate" && target === null) return "The provider has not said when this thread is full. Save it and wait, or count in tokens.";
  if (mode === "percent" && capacity === null) return "The model's limit is not known yet. Save it and wait, or count in tokens.";
  if (window !== null && window === wrap) return "Both come at the same point. Choose numbers further apart.";
  if (conflict) return lateWords(reading) + (mode === "estimate" ? "" : " Choose lower numbers.");
  return target === null ? "The provider has not said when the thread sums itself up, so that may happen before these reminders." : "";
}

// Measured usage and configured marks have separate lanes so moving past a
// mark never obscures it. Keep the true values readable even when two lines
// coincide or one extends beyond an estimated limit.
function Strip({ value }: { value: Timing }) {
  const { used, window, wrap } = value;
  const { end } = fullPoint(value);
  const scale = Math.max(1, used ?? 0, wrap ?? 0, end ?? 0);
  const at = (n: number) => (n / scale * 100) + "%";
  const key = (label: string, count: number | null, color: string) =>
    <div className="min-w-0 space-y-0.5">
      <dt className={"flex items-center gap-1.5 " + quiet}>
        <span aria-hidden="true" className={"size-2 shrink-0 rounded-sm " + color} />{label}
      </dt>
      <dd className="ps-3.5 text-xs font-semibold tabular-nums">{number(count)}</dd>
    </div>;
  return <div role="group" aria-label="The reminders in tokens">
    <dl className="grid grid-cols-2 gap-2">
      {key("Used", used, sky.fill)}
      {key("Full at", end, "bg-foreground")}
    </dl>
    <div aria-hidden="true" className="relative my-2.5 space-y-1">
      <div className="relative h-1.5 rounded-full bg-foreground/10">
        {used !== null && <div className={"h-full rounded-full " + sky.fill} style={{ width: at(used) }} />}
      </div>
      <div className="relative h-1.5 rounded-full bg-foreground/10">
        {window !== null && wrap !== null && <>
          <div className="absolute h-full rounded-s-full bg-[#8624ff]" style={{ left: at(window), width: at(wrap - window) }} />
          <span className="absolute -top-0.5 h-2.5 w-0.5 -translate-x-1/2 rounded-sm bg-[#8624ff]" style={{ left: at(window) }} />
          <div className="absolute end-0 h-full rounded-e-full bg-amber-500/70" style={{ left: at(wrap) }} />
          <span className="absolute -top-0.5 h-2.5 w-0.5 -translate-x-1/2 rounded-sm bg-amber-500" style={{ left: at(wrap) }} />
        </>}
      </div>
      {end !== null && <span className="absolute -inset-y-0.5 w-px bg-foreground" style={{ left: at(end) }} />}
    </div>
    <dl className="grid grid-cols-2 gap-2">
      {key("First reminder", window, "bg-[#8624ff]")}
      {key("Second reminder", wrap, "bg-amber-500")}
    </dl>
  </div>;
}

export function TimingEditor({ controls, context, compacting }: {
  controls: TimingControls;
  context: Context | null | undefined;
  compacting: boolean;
}) {
  const { plan, reading: live, save, source, meter } = controls;
  const shared = source === "shared";
  const waiting = source === "waiting";
  const checkpoint = live.shared === "checkpoint" && !!plan;
  const id = useId();
  const trigger = useRef<HTMLDivElement>(null);
  const [edit, change] = useState<Edit | null>(null);
  const [result, report] = useState<{ forPlan: TimingPlan | null; failed: boolean }>();
  const form = edit ?? editPlan(plan);
  const { mode } = form;
  const start = mode === "estimate" ? null : parseMark(form[mode].window, mode);
  const end = mode === "estimate" ? null : parseMark(form[mode].wrap, mode);
  const input = mode === "estimate" ? { mode } : { mode, window: start, wrap: end };
  const next = validTimingPlan(input) ? input : null;
  const saved = same(plan, next) && !(checkpoint && edit);
  const preview = timing(next, context, compacting);
  const warning = next ? caution(preview, next.mode) : "";
  const missing = mode !== "estimate" && (!form[mode].window.trim() || !form[mode].wrap.trim());
  const coincident = preview.window !== null && preview.window === preview.wrap;
  const error = next ? "" : missing ? "Fill in both." : start && end ? "The second has to come after the first." :
    mode === "percent" ? "Use whole numbers from 1 to 99." : "Use whole numbers such as 300000 or 300k.";
  const feedback = result && (result.forPlan === plan || same(result.forPlan, plan)) ? result : null;
  const dirty = edit !== null && !saved;
  // Amber says that a reminder is due, and nothing else here does.
  const attention = live.phase === "window" || live.phase === "wrap";

  function update(value: Edit | null) {
    change(value);
    report(undefined);
  }
  function commit(value: TimingPlan | null) {
    let ok = false;
    try { ok = save(value); } catch { /* Keep unsaved marks available for retry. */ }
    if (ok) {
      change(null);
      if (!value) trigger.current?.focus();
    }
    report({ forPlan: ok ? value : plan, failed: !ok });
  }

  return <section aria-label="Reminder timing" data-askerdo-timing={live.phase} data-timing-source={source}
    className="min-w-0 rounded-xl border border-border bg-card text-xs wrap-anywhere"
    onKeyDown={event => {
      if (event.key === "Enter" && isElement(event.target) && event.target.matches("input")) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }}>
    <div ref={trigger} tabIndex={-1} className="space-y-1 rounded-xl p-3 pb-2.5 outline-none">
      <span className="flex items-center gap-1.5">
        <AlarmClock aria-hidden="true" className={"size-4 shrink-0 " + violet} />
        <span className="min-w-0 font-semibold">Reminder timing</span>
        <span id={id + "-phase"} className={"ms-auto rounded-md px-1.5 py-0.5 text-xs font-medium " +
          (attention ? "bg-amber-500/10 " + amber : plan ? sky.badge : "bg-foreground/5 " + quiet)}>
          {waiting ? "Waiting" : phase[live.phase]}
        </span>
      </span>
      <span id={id + "-state"} className={"block text-xs leading-relaxed " + quiet}>
        {source === "unavailable" && <span className={"block " + amber}>The reminder cannot be read on this {sys.pc}.</span>}
        {source === "invalid" && <span className={"block " + amber}>The saved reminder is damaged, so it is off. Set it again below.</span>}
        {plan && <span className="block font-medium tabular-nums text-foreground">{marks(plan, live)}</span>}
        <span className="block tabular-nums">{!plan && shared ? "Your shared settings have it off for this track." : nextStep(live)}</span>
        {shared && plan && <span className="block">Set in your shared settings{checkpoint ? ", which have the thread save a checkpoint each time" : ""}.</span>}
        {plan && live.conflict && !dirty && <span className="block">{lateWords(live)}</span>}
      </span>
    </div>
    <div className="space-y-3 border-t border-border p-3">
      {meter && !shared && <div className="space-y-1 rounded-lg bg-foreground/5 p-2.5">
        <p>{meter.on ? "Your shared settings remind at " + meter.window + "% and " + meter.wrap + "% of the model's limit." : "Your shared settings have it off."}</p>
        {source !== "unavailable" && <button type="button" className={"rounded py-1 underline underline-offset-2 " + violet + " " + focus}
          disabled={dirty} onClick={() => {
            if (!controls.follow()) { report({ forPlan: plan, failed: true }); return; }
            update(null);
            trigger.current?.focus({ preventScroll: true });
          }}>Use the shared settings instead</button>}
      </div>}
      <p className={"leading-relaxed " + quiet}>
        {meter ? "Your shared settings also remind the thread itself. What you set here changes only what you see on this " + sys.pc + ", for this thread." :
          "Only you see it, on this " + sys.pc + ": the alarm clock turns amber. It counts for this thread, which is told nothing."}
      </p>
      {checkpoint && !edit && <button type="button" className={"rounded py-1 underline " + violet + " " + focus}
        onClick={() => update(editPlan(plan))}>Set a reminder of my own</button>}
      {(!checkpoint || edit) && <>
      <div role="group" aria-label="Count by" className="flex flex-wrap gap-1 rounded-lg bg-foreground/5 p-1">
        {modes.map(([key, word]) => <button key={key} type="button" aria-pressed={mode === key}
          onClick={() => update({ ...form, mode: key })}
          className={"flex-auto rounded-md px-1.5 py-1.5 text-xs font-medium hover:bg-foreground/5 " + pressed + " " + focus}>
          {word}
        </button>)}
      </div>
      {mode === "estimate" ? <p className="leading-relaxed">Reminds you at <b>75% full</b> and again at <b>88% full</b>, as the header counts it.</p> :
        <div className="space-y-1.5">
          <div className="grid min-w-0 grid-cols-2 gap-2">
            {(["window", "wrap"] as const).map(key => <label key={key} className="min-w-0 space-y-1 font-medium">
              <span className="block">{key === "window" ? "Remind me at" : "And again at"}</span>
              <input type="text" inputMode={mode === "percent" ? "numeric" : "text"} autoComplete="off" spellCheck={false}
                placeholder={mode === "tokens" ? key === "window" ? "300k" : "350k" : key === "window" ? "60" : "75"}
                aria-describedby={id + "-hint " + id + "-error"}
                aria-invalid={!!form[mode][key].trim() && (key === "window" ? start === null : end === null || !!(start && start >= end))}
                className={"w-full min-w-0 rounded-lg border border-foreground/15 bg-background px-2 py-1.5 tabular-nums aria-invalid:border-amber-500 " + focus}
                value={form[mode][key]} onChange={event => update({ ...form, [mode]: { ...form[mode], [key]: event.target.value } })} />
            </label>)}
          </div>
          <p id={id + "-hint"} className={"text-xs " + quiet}>
            {mode === "percent" ? "Percent of all the model can hold" +
              (live.capacity === null ? "." : ", which is " + unit(live.capacity) + ".") : "Tokens. 300k means 300,000."}
          </p>
          <p role="status" id={id + "-error"} className={"text-xs empty:hidden " + (missing ? quiet : amber)}>{error}</p>
        </div>}
      {next && <div data-askerdo-timing-preview={preview.phase} className="space-y-2 rounded-lg border border-foreground/10 bg-background/60 p-2.5 text-xs">
        <p className={"font-semibold " + (saved ? "" : violet)}>{saved ? "In use, in tokens" : "Not saved yet, in tokens"}</p>
        <Strip value={preview} />
        {!saved && <p className="border-t border-foreground/10 pt-2 leading-relaxed">{marks(next, preview)} {nextStep(preview)}</p>}
        {warning && !saved && <p id={id + "-warning"} className="flex items-start gap-1.5 rounded-md bg-foreground/5 p-2 leading-relaxed">
          <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />{warning}
        </p>}
      </div>}
      <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
        <button type="button" disabled={!next || saved || coincident} onClick={() => next && commit(next)}
          aria-describedby={warning && !saved ? id + "-warning" : error ? id + "-error" : undefined}
          className={"rounded-lg px-3 py-2 disabled:opacity-50 " + primary + " " + focus}>Save</button>
        {dirty && <button type="button" onClick={() => { update(null); trigger.current?.focus(); }}
          className={"rounded-md px-1.5 py-2 hover:bg-foreground/5 " + focus}>Undo my changes</button>}
      </div>
      </>}
      {plan && <button type="button" onClick={() => commit(null)}
        className={"rounded-md px-1.5 py-2 underline underline-offset-2 " + focus}>Turn it off</button>}
    </div>
    {feedback && <p role={feedback.failed ? "alert" : "status"}
      className={"flex items-start gap-1.5 px-3 pb-3 text-xs font-medium " + (feedback.failed ? amber : success)}>
      {feedback.failed ? <><AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />Could not save it on this {sys.pc}. Try again.</> :
        <><Check aria-hidden="true" className="size-3.5 shrink-0" />{plan ? "Saved on this " + sys.pc + "." : "Turned off."}</>}
    </p>}
  </section>;
}
