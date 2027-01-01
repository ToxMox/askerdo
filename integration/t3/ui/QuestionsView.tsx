import { ChevronRight, CircleCheck, MessageCircleQuestion, Moon, Undo2 } from "lucide-react";
import { useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ProjectIcon } from "./t3Parts";
import { savedKey } from "./asked";
import { SavedLine } from "./AskedResults";
import { useAway } from "./Away";
import { amber, success, touch } from "./palette";
import { foldScope } from "./paneContext";
import { usePanel, ViewVisible, type PanelData } from "./panelContext";
import { QuestionAge } from "./QuestionCards";
import { HeldBar, QuestionSlot, useDeskState } from "./QuestionCard";
import { createDeskStore, sampleCard, slotOf, unsaidNote, type AskCard, type Desk } from "./questionDesk";
import { ReplyHistory } from "./ReplyHistory";
import { SectionHeading, StateDot } from "./SharedParts";
import { eyebrow, muted, pressable } from "./styles";
import { useFollow } from "./useFollow";

const box = "space-y-1.5 rounded-xl border border-border bg-card p-3";

const many = (n: number, one: string) => n + " " + one + (n === 1 ? "" : "s");

// A question on one line that opens into its card where it stands.
function Row({ desk, id, name, lead, note, sub, open, toggle, mark }: {
  desk: Desk; id: string; name: string; lead: ReactNode; note?: ReactNode; sub?: ReactNode; open: boolean; toggle: () => void; mark?: ReactNode;
}) {
  return <li data-askerdo-question-row={id} className="min-w-0">
    <button type="button" aria-expanded={open} onClick={toggle} className={pressable + " flex w-full min-w-0 items-center gap-2 px-1.5 py-1.5 text-start"}>
      {lead}
      <span className="min-w-0 flex-1"><bdi className="block truncate text-[0.8125rem] font-medium">{name}</bdi>
        {sub && <span className={"flex min-w-0 items-center gap-1 text-[0.75rem] " + muted}>{sub}</span>}</span>
      {note && <span className={"shrink-0 text-[0.75rem] " + muted}>{note}</span>}
      <ChevronRight aria-hidden="true" className={"size-3.5 shrink-0 motion-safe:transition-transform " + muted + (open ? " rotate-90" : "")} />
    </button>
    {open && <div className="pt-1 pb-2"><QuestionSlot desk={desk} id={id} place="panel" mark={mark} bare /></div>}
  </li>;
}
const list = "divide-y divide-border rounded-xl border border-border bg-card px-1.5 py-0.5";

function DeskQuestions({ desk, history, readAnswers }: { desk: Desk; history?: ReactNode; readAnswers?: (() => void) | undefined }) {
  const { target, project, t3Project } = usePanel();
  const visible = useContext(ViewVisible);
  const state = useDeskState(desk);
  const root = useRef<HTMLDivElement>(null);
  const [folds, fold] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [all, showAll] = useState(false), [allBack, showBack] = useState(false);
  const wanted = target?.view === "Questions" ? target.record : undefined;
  const open = (id: string, otherwise = false) => folds.get(id) ?? (otherwise || wanted === id);
  const toggle = (id: string, now: boolean) => () => fold(new Map(folds).set(id, !now));
  // A new link opens its question even if the user had closed it.
  const answers = target?.view === "Questions" && (target.section === "answered" || target.section === "replies");
  useLayoutEffect(() => {
    const id = wanted ?? (answers ? "answered" : undefined);
    if (id) fold(rows => { const next = new Map(rows); next.delete(id); return next; });
  }, [target]);
  const waiting = new Set(desk.cards.map(card => card.id));
  const sleeping = new Set(desk.asleep.map(row => row.id));
  // An answer just given keeps its receipt where the question stood, until the user comes back to this list.
  // One changed from the Answered list stays in that list.
  const settled = [...state.outcomes.values()].filter(row => !waiting.has(row.id) && !(row.did === "snooze" && sleeping.has(row.id)) && row.here);
  const done = new Set(settled.map(row => row.id));
  const lined = (own: boolean) => [...desk.cards, ...settled.map(row => row.card)].filter(card => card.mine === own)
    .sort((a, b) => Number(b.blocking) - Number(a.blocking) || (a.askedAt ?? 0) - (b.askedAt ?? 0));
  const mine = lined(true), others = lined(false), asking = mine.filter(card => !done.has(card.id)).length;
  // One answered on another device while the user was writing here stays in sight with their words.
  const cut = desk.answered.filter(row => !done.has(row.id) && unsaidNote(state, row));
  const answered = desk.answered.filter(row => !done.has(row.id) && !cut.includes(row));
  const saved = desk.asked ?? [], savedOpen = open("saved");
  const asleep = desk.asleep.filter(row => !waiting.has(row.id));
  const back = desk.dropped.filter(row => row.takenBack).sort((a, b) => (b.takenBack!.at ?? 0) - (a.takenBack!.at ?? 0));
  const backShown = allBack || back.findIndex(row => row.id === wanted) > 2 ? back : back.slice(0, 3);
  const shown = all || (wanted && others.some(card => card.id === wanted)) ? others : others.slice(0, 8);
  const favicon = (card: AskCard) => t3Project && (!card.project || card.project === project?.page?.project) ?
    <ProjectIcon project={t3Project} className="size-3.5 shrink-0" /> : undefined;
  const lead = (card: AskCard) => done.has(card.id) ? <CircleCheck aria-label="Answered" className={"size-3 shrink-0 " + success} /> :
    <StateDot state={card.blocking ? "needsYou" : "waiting"} label={card.blocking ? "Holds up work" : "Can wait"} />;
  const answersOpen = open("answered", answers);
  useLayoutEffect(() => { if (visible) desk.host.store.leave(new Set(desk.answered.map(row => row.id))); }, [visible]);
  useLayoutEffect(() => { if (visible && answersOpen) readAnswers?.(); }, [visible, answersOpen, readAnswers]);
  // The rest of the project loads after the panel opens. A link into it waits for that.
  const early = !!project && !project.page && (target?.section === "elsewhere" || (!!wanted && !slotOf(desk, state, wanted)));
  useFollow("Questions", root, early ? undefined : target, ({ record, section }, el) => record ?
    el.querySelector<HTMLElement>('[data-askerdo-board-question="' + CSS.escape(record) + '"] h3, [data-askerdo-board-question="' + CSS.escape(record) + '"]') :
    el.querySelector<HTMLElement>('[data-askerdo-target="' + section + '"]'));
  return <div ref={root} className="space-y-4">
    <HeldBar desk={desk} />
    <section aria-label="This thread" className="space-y-2">
      <SectionHeading title="This thread" note={asking ? <span className={"text-[0.75rem] " + muted}>{many(asking, "open question")}</span> : undefined} />
      {/* The first few are open to answer. A long list folds so the rest stays in reach. */}
      {mine.length > 0 && <>
        {mine.slice(0, 3).map(card => <QuestionSlot key={card.id} desk={desk} id={card.id} place="panel" />)}
        {mine.length > 3 && <ul className={list}>{mine.slice(3).map(card => <Row key={card.id} desk={desk} id={card.id} name={card.name} open={open(card.id)} toggle={toggle(card.id, open(card.id))}
          lead={lead(card)} note={<QuestionAge at={card.askedAt} />} />)}</ul>}
      </>}
      {cut.map(row => <QuestionSlot key={row.id} desk={desk} id={row.id} place="panel" />)}
      {!mine.length && !cut.length && <p className={"flex items-center gap-2 rounded-xl border border-dashed border-border px-3 py-3 " + muted}>
        <CircleCheck aria-hidden="true" className={"size-4 shrink-0 " + success} />Nothing here waits on you.</p>}
    </section>
    {others.length > 0 && <section aria-label="Elsewhere" data-askerdo-target="elsewhere" tabIndex={-1} className="space-y-2 rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-ring">
      <SectionHeading title="Elsewhere" note={<span className={"text-[0.75rem] " + muted}>{many(others.filter(card => !done.has(card.id)).length, "question")}</span>} />
      <ul className={list}>{shown.map(card => <Row key={card.id} desk={desk} id={card.id} name={card.name} open={open(card.id)} toggle={toggle(card.id, open(card.id))} mark={favicon(card)}
        lead={lead(card)} note={<QuestionAge at={card.askedAt} />}
        sub={<>{favicon(card)}<bdi className="truncate">{[card.project ?? project?.page?.project, card.trackName ?? card.track].filter(Boolean).join(" · ") || "No track"}</bdi></>} />)}</ul>
      {shown.length < others.length && <button type="button" className={pressable + " px-2 py-1 font-medium"} onClick={() => showAll(true)}>Show {others.length - shown.length} more</button>}
    </section>}
    {asleep.length > 0 && <section aria-label="Asleep" className="space-y-2">
      <SectionHeading title="Asleep" note={<span className={"text-[0.75rem] " + muted}>{many(asleep.length, "question")}</span>} />
      <ul className={list}>{asleep.map(row => <Row key={row.id} desk={desk} id={row.id} name={row.name} open={open(row.id)} toggle={toggle(row.id, open(row.id))}
        lead={<Moon aria-hidden="true" className={"size-3.5 shrink-0 " + muted} />} sub={<bdi className="truncate">{row.wakes}</bdi>} />)}</ul>
    </section>}
    {back.length > 0 && <section aria-label="Taken back" className="space-y-2">
      <SectionHeading title="Taken back" note={<span className={"text-[0.75rem] " + muted}>{many(back.length, "question")}</span>} />
      <ul className={list}>{backShown.map(row => <Row key={row.id} desk={desk} id={row.id} name={row.name} open={open(row.id)} toggle={toggle(row.id, open(row.id))}
        lead={<Undo2 aria-hidden="true" className={"size-3.5 shrink-0 " + muted} />} note={<QuestionAge at={row.takenBack!.at} />} sub={<bdi className="truncate">{(row.takenBack!.noGo ? "No go given. " : "") + row.takenBack!.reason}</bdi>} />)}</ul>
      {backShown.length < back.length && <button type="button" className={pressable + " px-2 py-1 font-medium"} onClick={() => showBack(true)}>Show {back.length - backShown.length} more</button>}
    </section>}
    {(answered.length > 0 || !!history) && <section aria-label="Answered" className="space-y-2">
      <h3><button type="button" data-askerdo-target="answered" aria-expanded={answersOpen} onClick={toggle("answered", answersOpen)}
        className={pressable + " -mx-1 flex w-[calc(100%+0.5rem)] items-center gap-1.5 px-1 py-1 " + eyebrow}>
        Answered{answered.length > 0 && <span className="font-normal tracking-normal normal-case">{answered.length}</span>}
        <ChevronRight aria-hidden="true" className={"ms-auto size-3.5" + (answersOpen ? " rotate-90" : "")} /></button></h3>
      {answersOpen && answered.length > 0 && <ul className={list}>{answered.map(row => { const option = row.options.find(o => o.type === row.pick); return <Row key={row.id} desk={desk} id={row.id} name={row.name}
        open={open(row.id)} toggle={toggle(row.id, open(row.id))} lead={<CircleCheck aria-hidden="true" className={"size-3.5 shrink-0 " + success} />}
        note={<QuestionAge at={row.at} />} sub={<bdi className="truncate">{option ? row.pick + " · " + option.option : row.note}</bdi>} />; })}</ul>}
      {answersOpen && history}
    </section>}
    {saved.length > 0 && <section aria-label="Saved by this thread" className="space-y-2">
      <h3><button type="button" data-askerdo-target="saved" aria-expanded={savedOpen} onClick={toggle("saved", savedOpen)}
        className={pressable + " -mx-1 flex w-[calc(100%+0.5rem)] items-center gap-1.5 px-1 py-1 " + eyebrow}>
        Saved by this thread<span className="font-normal tracking-normal normal-case">{saved.length}</span>
        <ChevronRight aria-hidden="true" className={"ms-auto size-3.5" + (savedOpen ? " rotate-90" : "")} /></button></h3>
      {savedOpen && <ul className={list}>{saved.map(row => <li key={savedKey(row)}><SavedLine desk={desk} row={row} plain /></li>)}</ul>}
    </section>}
  </div>;
}

// A sample answers inside its own panel.
function useSampleDesk(board: PanelData["board"], sample: boolean): Desk | undefined {
  const [store] = useState(() => createDeskStore());
  return useMemo(() => {
    if (!sample || !board) return;
    const { panel, answer } = board;
    return { host: { store, once: false, refresh: async () => {}, sample: (_, pick) => answer?.(pick) }, tasks: [],
      cards: panel.questions.map(row => sampleCard(row, panel.track)), answered: [], asleep: [], dropped: [], typed: [] };
  }, [board, sample, store]);
}

// Everything the user is asked and what they answered.
export function QuestionsView() {
  const { board, connection, project, questions, sample = false, target, transition } = usePanel();
  const visible = useContext(ViewVisible);
  const trial = useSampleDesk(board, sample), away = useAway();
  const desk = trial ?? questions?.desk;
  const replies = !transition && connection?.replies;
  const request = useMemo(() => target?.section === "replies" ? { section: "replies" as const } : undefined, [target]);
  const history = visible && !!replies && !!replies.length && <ReplyHistory scope={board && foldScope(board.panel, sample)} replies={replies} request={request} />;
  return <div className={"space-y-3 " + touch}>
    {desk && !away && project?.failed && <p role="status" className={"rounded-lg bg-amber-500/10 px-3 py-2 " + amber}>The board did not answer just now. This is what it last said.</p>}
    {desk ? <DeskQuestions desk={desk} history={history} readAnswers={board?.readAnswers} /> :
      connection?.kind === "checking" ? <div role="status" aria-label="Checking for questions" className="space-y-3">
        {[1, 2].map(n => <div key={n} className="space-y-2.5 rounded-xl border border-border bg-card p-3.5 motion-safe:animate-pulse">
          <div className="h-3 w-1/3 rounded bg-foreground/10" /><div className="h-4 w-4/5 rounded bg-foreground/10" />
          <div className="grid grid-cols-2 gap-2"><div className="h-14 rounded-lg bg-foreground/5" /><div className="h-14 rounded-lg bg-foreground/5" /></div></div>)}
      </div> : <section className={box}>
        <h3 className="flex items-center gap-1.5 font-semibold"><MessageCircleQuestion aria-hidden="true" className="size-4" />No open questions in this thread</h3>
        <p className={muted}>{connection?.kind === "unscoped" || connection?.kind === "draft" ? connection.detail :
          "Choices this thread offers appear here."}</p>
      </section>}
    {!desk && history}
  </div>;
}
