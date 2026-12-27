import { ArrowRight, ChevronRight, Clock3, Hand, MessageCircleQuestion, Route } from "lucide-react";
import type { ReactNode } from "react";
import { useMinute } from "./t3Parts";
import { CompactName, Fact, Row, Sheet } from "./cardParts";
import type { Panel } from "./desktop";
import { duration, formatNumber, percent } from "./format";
import { amber, violet } from "./palette";
import type { PanelData } from "./panelContext";
import type { ProjectPage } from "./project";
import { QuestionNames, type Ask } from "./QuestionCards";
import { workCount, type Activity, type PendingFacts, type PlanSignal } from "./session";
import { modelName, stateOf, type Session } from "./sessionState";
import { Meter } from "./SharedParts";
import { lane, muted, pressable, rule, tiny } from "./styles";
import type { Connection } from "./view";

export function BackgroundFacts({ facts }: { facts: PendingFacts }) {
  const items = [[facts.commands, "command"], [facts.monitors, "monitor"], [facts.other, "task"]] as const;
  return <div className="space-y-1">
    <Row label="Background" glyph={Clock3}>
      {items.filter(([n]) => n > 0).map(([n, kind]) => n + " " + kind + (n === 1 ? "" : "s")).join(" · ")}
    </Row>
    {!!facts.needsAction && <p className={amber}>{facts.needsAction} waiting for your input in T3</p>}
    {!!facts.awaited && !facts.needsAction && <p className={muted}>T3 is waiting for {facts.awaited} to finish.</p>}
  </div>;
}

export function RunSummary({ activity }: { activity: Activity }) {
  const now = useMinute();
  const run = activity.run;
  if (!run) return null;
  const live = ["starting", "preparing", "running", "waiting"].includes(run.status);
  const until = run.ended ?? (live ? now : null);
  const ms = until == null || run.started == null ? null : Math.max(0, until - run.started);
  const span = ms == null ? null : live || ms >= 60000 ? duration(ms) : ms < 1000 ? "<1s" : Math.floor(ms / 1000) + "s";
  const stats = [["Commands", run.work.commands], ["Edit events", run.work.edits], ["Tools", run.work.tools]] as const;
  return <div data-askerdo-run="" className="space-y-1.5">
    <div className={lane}>
      <span className="font-medium">{live ? "Current run" : "Latest run"}
        {activity.partial && <span className={muted}> · Partial history</span>}</span>
      <span className={"flex items-center gap-1.5 text-xs " + muted}>
        {span && <><Clock3 className="size-3" />{span}</>}
        {!live && <span className="capitalize">{run.status}</span>}
      </span>
    </div>
    {workCount(run.work) > 0 && <div className="grid grid-cols-3 gap-1 rounded-lg bg-foreground/5 py-2 text-center"
      role="group" aria-label="Completed activity in the latest run">
      {stats.map(([label, n], index) => <div key={label} className={index ? "border-s border-foreground/10" : ""}>
        <div className="text-sm font-semibold tabular-nums leading-tight">{formatNumber(n)}</div>
        <div className={"text-xs " + muted}>{label}</div>
      </div>)}
    </div>}
    {(!!run.compactions || !!run.unconfirmedCompactions || !!run.issues) && <div className={lane + " text-xs"}>
      {!!run.compactions && <span className={violet}>{run.compactions} compaction{run.compactions > 1 && "s"} in this run</span>}
      {!!run.unconfirmedCompactions && <span className={muted}>
        {run.unconfirmedCompactions} unconfirmed compaction{run.unconfirmedCompactions > 1 && "s"}
      </span>}
      {!!run.issues && <span className={muted}>{run.issues} failed or stopped {run.issues === 1 ? "event" : "events"}</span>}
    </div>}
  </div>;
}

export function PlanNotice({ signal }: { signal: PlanSignal }) {
  return <div className={"space-y-0.5 rounded-lg bg-amber-500/10 px-2.5 py-2 " + amber}>
    <div className="font-medium">Run ended · {signal.open} plan {signal.open === 1 ? "step" : "steps"} open</div>
    <p className="text-xs">The latest run finished with unchecked steps. The plan may be out of date.</p>
  </div>;
}

export function ProviderChange({ providers }: { providers: NonNullable<Connection["providers"]> }) {
  return <div className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-background/70 p-2 text-xs leading-relaxed">
    <div className="min-w-0 flex-1">
      <div className={tiny + " " + muted}>Previous</div>
      <bdi className="block wrap-anywhere font-medium">{providers.from}</bdi>
    </div>
    <ArrowRight aria-hidden="true" className={"size-4 shrink-0 " + violet} />
    <div className="min-w-0 flex-1">
      <div className={tiny + " " + violet}>Next turn</div>
      <bdi className="block wrap-anywhere font-semibold">{providers.to}</bdi>
    </div>
  </div>;
}

// What this chat belongs to and what it waits for. Shown from the mark.
export function MarkCard({ data, panel, sample, questions, icon }: { data: Session; panel?: Panel | undefined;
  sample: boolean; questions: readonly Ask[]; icon?: ReactNode }) {
  const { connection: link, folder, branch, worktree } = data;
  const track = panel?.track;
  const quietLink = !link || link.kind === "paired" || link.kind === "missing";
  return <Sheet topic="AskerDo" lead={icon} title={data.project || "This thread"} sub={data.title}
    warn={!sample && !!link?.warning} aside={sample ? "Sample" : undefined}>
    {!sample && !quietLink && <div className={link.warning ? "rounded-lg bg-amber-500/10 px-2.5 py-2" : ""}>
      <p className={"font-medium " + (link.warning ? amber : "")}>{link.title}</p>
      <p>{link.detail}</p>
    </div>}
    {!sample && link?.providers && <ProviderChange providers={link.providers} />}
    {questions.length > 0 && <QuestionNames items={questions} />}
    {track && <div className={rule}>
      <Fact label={"Track " + track.id}>{track.name}</Fact>
      {track.total > 0 && <Fact label="Tasks done">{formatNumber(track.done)} of {formatNumber(track.total)}</Fact>}
      {!!track.ready.length && <Fact label="Ready to start">{track.ready.length}</Fact>}
    </div>}
    {(modelName(data) || branch || folder) && <div className={rule}>
      {modelName(data) && <Fact label="Model">{modelName(data)}</Fact>}
      {branch && <Fact label="Branch"><CompactName value={branch} /></Fact>}
      {folder && <Fact label={worktree ? "Own checkout" : "Folder"}><CompactName value={folder} /></Fact>}
    </div>}
    {sample && <p className={muted}>Everything in the sample stays here. Context and limits are this thread's own.</p>}
  </Sheet>;
}

// A chat with no task on a track: its state, its plan and its latest run.
export function StateCard({ data }: { data: Session }) {
  const plan = data.steps ?? [];
  const done = plan.filter(s => s.status === "completed").length;
  const current = data.step || plan.find(s => s.status === "running")?.text;
  const next = plan.find(s => s.status === "pending")?.text;
  const { run, pending } = data.activity ?? {};
  const draft = data.connection?.kind === "draft";
  return <Sheet topic="This thread" title={data.title || (draft ? "New thread" : "This thread")} sub={modelName(data)}
    aside={draft ? undefined : stateOf(data)} warn={!!data.signal?.unfinished || stateOf(data) === "Failed"}>
    {draft && <p className={muted}>Questions, tasks and agents show up here once you send the first message.</p>}
    {data.connection?.providers && <ProviderChange providers={data.connection.providers} />}
    {data.signal?.unfinished && <PlanNotice signal={data.signal} />}
    {(plan.length > 0 || current) && <div className={rule}>
      {plan.length > 0 && <>
        <Fact label={data.signal?.previous ? "Earlier plan" : "Plan"}>{done} of {plan.length} done</Fact>
        <Meter value={percent(done, plan.length)} tone="done" />
      </>}
      {current && <Fact label={data.signal?.previous || !data.working ? "Last step" : "Now"}>{current}</Fact>}
      {next && <Fact label="Next">{next}</Fact>}
    </div>}
    {run && <div className={rule}><RunSummary activity={data.activity!} /></div>}
    {pending && <div className={rule}><BackgroundFacts facts={pending} /></div>}
  </Sheet>;
}

const elsewhere = "flex w-full min-w-0 items-center gap-2 px-2 py-1.5 text-start pointer-coarse:min-h-11 " + pressable;
export type Elsewhere = { questions: number; blocking: number; ready: number; calls: number };
export const elsewhereTotal = (n: Elsewhere) => n.questions + n.ready + n.calls;

// What else waits, in this chat and across the project. Its rows are real links, so the card is drawn pinned.
export function ElsewhereCard({ counts, page, go }: { counts: Elsewhere; page?: ProjectPage | undefined; go: PanelData["go"] }) {
  const { questions, blocking, ready, calls } = counts;
  const some = (n: number, one: string, many: string) => n + " " + (n === 1 ? one : many);
  const rows = [
    { n: questions, icon: MessageCircleQuestion, text: some(questions, "question from another track", "questions from other tracks"),
      note: page?.questions.slice(0, 2).map(q => q.name).join(", "), late: blocking ? blocking + (blocking === 1 ? " holds up work" : " hold up work") : "",
      open: () => go("Questions", { section: "elsewhere" }) },
    { n: calls, icon: Hand, text: some(calls, "decision only you can make", "decisions only you can make"),
      note: page?.calls.slice(0, 2).map(c => c.text).join(", "), late: "", open: () => go("Now", { section: "needs" }) },
    { n: ready, icon: Route, text: some(ready, "track ready to pick up", "tracks ready to pick up"),
      note: page?.tracks.ready.slice(0, 2).map(t => t.name).join(", "), late: "", open: () => go("Tracks") },
  ].filter(row => row.n > 0);
  return <div data-askerdo-card="Elsewhere" className="p-1.5">
    <p className="px-2 pt-1.5 pb-1 text-[0.8125rem] font-semibold">Also waiting</p>
    {rows.map(({ icon: Glyph, text, note, late, open }) => <button key={text} type="button" onClick={open} className={elsewhere}>
      <Glyph aria-hidden="true" className={"size-3.5 shrink-0 " + (late ? amber : violet)} />
      <span className="min-w-0 flex-1"><span className="block">{text}{late && <span className={amber}>, {late}</span>}</span>
        {note && <bdi className={"block truncate text-xs " + muted}>{note}</bdi>}</span>
      <ChevronRight aria-hidden="true" className={"size-3.5 shrink-0 " + muted} />
    </button>)}
  </div>;
}

export function DockCard({ open, count, blocking, summary, board, sample, connection }: { open: boolean; count: number;
  connection?: Connection | undefined;
  blocking: number; summary?: string | undefined; board?: boolean | undefined; sample?: boolean | undefined }) {
  const quietLink = !connection || connection.kind === "paired" || connection.kind === "missing";
  return <Sheet topic="AskerDo" title={open ? "Hide the AskerDo panel" : "Show the AskerDo panel"}
    warn={!sample && !!connection?.warning} aside={sample ? "Sample" : connection?.warning ? connection.label : undefined}>
    <div className="space-y-1.5">
      <Fact label="Questions" tone={blocking ? amber : ""}>{count ? count + " open" + (blocking ? ", " + blocking + (blocking === 1 ? " holds" : " hold") + " up work" : "") : "None open"}</Fact>
      {summary && <Fact label="Context">{summary}</Fact>}
    </div>
    {!sample && !quietLink && <p className={connection.warning ? amber : ""}>{connection.title}</p>}
    {!sample && quietLink && !board && <p className={muted}>This thread has no track. The panel still shows its plan, agents and activity.</p>}
  </Sheet>;
}
