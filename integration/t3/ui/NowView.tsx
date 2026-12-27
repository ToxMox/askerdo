import { ArrowRight, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { foldScope } from "./paneContext";
import { boardLocator, trackRead, usePanel } from "./panelContext";
import { needsUser } from "./agents";
import { boardAway } from "./Away";
import { AgentsSection } from "./NowAgents";
import { BackgroundSection, button, CallRow, FinishedSection, PlanSection, ReadySection, Section, StepSection, WaitingRow } from "./NowLists";
import { TaskCard } from "./NowTasks";
import { elsewhereOn, onTask } from "./onTask";
import { gatesOf, lineOf } from "./questionDesk";
import { AnswerNotice, QuestionLine, type AnswerNote, type LineSource } from "./QuestionLine";
import { useBoardPage } from "./RecordLink";
import { RecordId } from "./SharedParts";
import { stateColors } from "./stateColors";
import { focusRing, muted } from "./styles";
import { useAgentLinks } from "./useAgentTasks";
import { useFollow } from "./useFollow";

const recent = 10 * 60_000;
const calm = "inline-flex items-center gap-1 rounded-md px-1 py-0.5 hover:bg-foreground/5 pointer-coarse:min-h-11 " + muted + " " + focusRing;

// Why no task shows while no board is drawn.
const unread: Partial<Record<ReturnType<typeof trackRead>, string>> = {
  draft: "Tasks show here once this thread has started.", reading: "Reading which track this thread has…",
  away: boardAway + ", so this thread's track and tasks are not known. They come back with it.",
  far: "This window cannot read the board now, and nothing was kept of this thread's track.",
  none: "This thread has no track, so it has no tasks here.", unconnected: "AskerDo has no board for this thread, so no tasks show.",
};

// What needs the user first, then what is running, then what comes next.
export function NowView() {
  const data = usePanel();
  const { session, project, connection, go, target, sample, start, since, board } = data;
  // Kept from before the board went away. The panel says when it was read.
  const stale = board?.asOf !== undefined;
  const panel = board?.panel, track = panel?.track;
  const root = useRef<HTMLDivElement>(null);
  const [notes, setNotes] = useState<readonly AnswerNote[]>([]);
  const [lit, setLit] = useState<string>();
  useEffect(() => {
    if (!lit) return;
    const timer = setTimeout(() => setLit(undefined), 2500);
    return () => clearTimeout(timer);
  }, [lit]);
  const page = useBoardPage(boardLocator(data));
  const list = session.roster?.list ?? [];
  const links = useAgentLinks(list, panel, panel?.agents ?? project?.contexts, session.context);
  useFollow("Now", root, target, ({ record, section }, el) => record ? el.querySelector<HTMLElement>('[data-askerdo-task="' + CSS.escape(record) + '"] button') :
    section === "task" ? el.querySelector<HTMLElement>("[data-askerdo-task] button") : el.querySelector<HTMLElement>('[data-askerdo-section="' + CSS.escape(section!) + '"]'));

  const desk = data.questions?.desk;
  const sources = sample ? (panel?.questions ?? []).map((question): LineSource => ({ from: "title", question })) :
    (desk?.cards ?? []).flatMap((card): LineSource[] => { const line = card.mine && lineOf(desk!.host, card); return line ? [line] : []; });
  sources.sort((a, b) => Number(b.question.blocking) - Number(a.question.blocking));
  // While a question is open its own line says what failed.
  const told = notes.filter(note => !note.problem || !sources.some(source => source.question.id === note.id));
  const keepNote = (note: AnswerNote) => setNotes(rows => [...rows.filter(row => row.id !== note.id).slice(-2), note]);
  // An agent, or work left in the background, that goes no further without the user. T3 says which.
  const asking = list.filter(needsUser);
  const calls = project?.page?.calls ?? [];
  const open = (id?: string) => go("Questions", id ? { record: id } : undefined);
  const gates = gatesOf(panel, desk), gating = (task: string) => gates.filter(q => q.waiting.some(row => row.id === task));
  const inHand = track?.inHand ?? [];
  const others = track ? elsewhereOn(track) : [];
  const gated = inHand.filter(task => gating(task.id).length).length, lost = inHand.filter(task => task.unconfirmed).length;
  const named = track ? inHand.reduce((n, task) => n + (list.some(a => links.task(a)?.id === task.id) ? 0 : onTask(track, task.id)?.agents.length ?? 0), 0) : 0;
  const background = session.activity?.background ?? [];
  const stuck = background.filter(row => row.needsUser);
  const done = (track?.finished ?? []).filter((row, i) => since ? i < since.done : Date.now() - row.at < recent);
  const read = trackRead(data), checking = !board && connection?.kind === "checking";
  function jump(task: string) {
    setLit(task);
    const el = root.current?.querySelector<HTMLElement>('[data-askerdo-agent-task="' + CSS.escape(task) + '"] button') ??
      root.current?.querySelector<HTMLElement>('[data-askerdo-section="agents"]');
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "center" });
  }
  return <div ref={root} data-askerdo-now="" className="space-y-5 text-xs">
    {(sources.length > 0 || calls.length > 0 || told.length > 0 || asking.length > 0 || stuck.length > 0) && <Section title="Needs you" name="needs">
      {(asking.length > 0 || stuck.length > 0) && <ul className="space-y-1.5">
        {asking.map(agent => <WaitingRow key={agent.id()} name={agent.name} kind={agent.request === "approval" ? "needs your approval" : "has a question for you"} words={agent.doing || agent.said}
          open={session.roster?.actions?.open && agent.chat ? () => session.roster!.actions!.open!(agent) : undefined} />)}
        {stuck.map(row => <WaitingRow key={row.id()} name={row.name} kind="waits for you" words={row.command} open={undefined} />)}
      </ul>}
      <div className="rounded-lg border border-border bg-card px-1.5 empty:hidden">
        {sources.slice(0, 4).map(source => <div key={source.question.id ?? source.question.name} className="flex border-t border-foreground/10 py-0.5 first:border-t-0">
          <QuestionLine source={source} open={() => open(source.question.id)} discuss={stale ? undefined : board?.draftText}
            answered={keepNote} missed={keepNote} /></div>)}
        {sources.length > 4 && <button type="button" className={calm + " my-0.5"} onClick={() => open()}>{sources.length - 4} more {sources.length === 5 ? "question" : "questions"}<ArrowRight aria-hidden="true" className="size-3" /></button>}
      </div>
      {told.map(note => <div key={note.id ?? note.name} className="flex"><AnswerNotice note={note} dismiss={() => setNotes(rows => rows.filter(row => row !== note))} /></div>)}
      {project && calls.length > 0 && <ul className="space-y-1.5">{calls.map(call => <CallRow key={call.id} call={call} project={project} open={page.open} />)}</ul>}
      {page.state === "failed" && <p role="alert" className={stateColors.failed.ink}>The board did not answer. Press again to retry.</p>}
    </Section>}
    <StepSection session={session} />
    {checking && <p role="status" data-askerdo-reading="" className={"flex items-center gap-1.5 " + muted}><LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />Looking for this thread's track…</p>}
    {track && <Section title="In hand" name="task" note={inHand.length > 0 && <>
      {gated > 0 && <span className={"font-medium " + stateColors.needsYou.ink}>{gated} {gated === 1 ? "waits" : "wait"} on you</span>}
      {gated > 0 && inHand.length - gated - lost > 0 && ", "}{inHand.length - gated - lost > 0 && inHand.length - gated - lost + " running"}
      {lost > 0 && <span className={stateColors.needsYou.ink}>{gated < inHand.length - lost || gated > 0 ? ", " : ""}{lost} not confirmed</span>}</>}>
      {!inHand.length && <p className={muted}>{!track.inHand ? "This board does not say which tasks are being worked on." :
        track.total > 0 && track.done >= track.total ? "Every task on " + track.id + " is done." :
        "This thread has " + track.id + ", " + track.name + ". Nothing is being worked on right now."}</p>}
      <div className="space-y-1.5">{inHand.map(task => <TaskCard key={task.id} task={task} track={track} scope={panel ? foldScope(panel, !!sample) : undefined}
        gates={gating(task.id)} agents={list.filter(a => links.task(a)?.id === task.id)} readings={session.roster?.readings}
        answer={open} jump={() => jump(task.id)} show={() => go("Tracks", { record: task.id })} />)}</div>
      {others.length > 0 && <p className={muted}>Another thread is working on {others.slice(0, 2).map((task, i) => <span key={task.id}>{i > 0 && ", "}<bdi>{task.name}</bdi> <RecordId>{task.id}</RecordId></span>)}
        {others.length > 2 && " and " + (others.length - 2) + " more"}</p>}
    </Section>}
    {!board && !checking && <Section title="In hand" name="task">
      <p className={muted}>{unread[read] ?? (project?.page?.tracks.held ? "This thread has " + project.page.tracks.held.id + ", " + project.page.tracks.held.name + ". " : "") + "Its tasks have not been read yet."}</p>
      <div className="flex flex-wrap gap-1.5">
        {read === "none" && !!project?.page?.tracks.totals.ready && <button type="button" className={button} onClick={() => go("Tracks")}>Pick up a track</button>}
        {start?.sample && <button type="button" className={button} onClick={start.sample}>See a sample</button>}
        {read !== "reading" && <button type="button" className={calm} onClick={() => data.open("help")}>How it works</button>}
      </div>
    </Section>}
    <PlanSection session={session} />
    <AgentsSection roster={session.roster} links={links} count={session.agents} named={named} lit={lit} onOpenAll={session.onAgents} tasks={inHand.map(t => t.id)}
      held={task => gating(task)[0]?.name} />
    <BackgroundSection rows={background} />
    {track && <ReadySection ready={track.ready} open={id => go("Tracks", { record: id })} all={() => go("Tracks", { section: "ready" })} />}
    <FinishedSection rows={done} open={id => go("Tracks", { record: id })} />
    {project?.failed && !stale && <p role="status" className={"flex flex-wrap items-center gap-x-2 " + muted}>{project.failed}
      <button type="button" className={calm + " underline underline-offset-2"} onClick={() => void project.refresh()}>Try again</button></p>}
  </div>;
}
