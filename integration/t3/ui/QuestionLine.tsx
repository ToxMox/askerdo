// One question on one line, for the band and the Now view.
//
// source    Where the question comes from and what answers it.
//           project: a question the board takes an answer to from here, saved through the thread client.
//           title:   a question this line cannot answer. It shows the name and opens the rest.
// open      Shows the full question. Every line has it, as its name and as More.
// discuss   Puts words in this chat's draft and says how that went. Without it, no Discuss.
// answered  Called once an answer is saved. The question then leaves its list, so the parent
//           keeps the outcome and can draw it with AnswerNotice. A failure stays on the line.
// missed    Called with a failure too, for the parent to draw once the question has left its list: another
//           device answered it first, and the line goes with it.
// after     Drawn after the line's own buttons, such as the way to the next question.
// slim      One line high at any width, for the band. Where the answers do not fit in words they are letters, and a press
//           on one shows its words with Send.
//
// The line owns no draft. A question that needs its full text first, or that already has a
// note of the user's, opens in place of offering answers: see readFirst.
import { Check, CornerDownRight, Eye, GitFork, Hand, LoaderCircle, MessageCircleQuestion, MessagesSquare, Play, Send, Star, TriangleAlert, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useAway } from "./Away";
import { wholeFlags } from "./format";
import { HoverCard, Tooltip } from "./HoverCard";
import { amber, primary, recommended, sky, success, violet } from "./palette";
import type { ProjectData } from "./panelContext";
import type { ProjectDetail, ProjectOption, ProjectQuestion } from "./project";
import { drafted, saysWhat } from "./questionDesk";
import { RecordNumber, WithNumbers } from "./RecordLink";
import { focusRing, muted, rule } from "./styles";
import { watchSize } from "./t3Parts";

export type LineSource =
  // send saves it and tells this chat, for a question of this chat's own.
  | { from: "project"; question: ProjectQuestion; project: Pick<ProjectData, "client" | "refresh">;
      // The user's setting: one press sends the answer. False when it is not known.
      once: boolean;
      // Where the answer goes, in the words of its card.
      says?: (() => string) | undefined;
      send?: ((pick: string) => Promise<Outcome>) | undefined;
      // Whether its card holds a note the user started.
      noted?: (() => boolean) | undefined }
  | { from: "title"; question: { id?: string | undefined; name: string; ask?: string | undefined; blocking: boolean }; action?: string };
export type AnswerNote = { id?: string | undefined; name: string; choice: string; detail: string; problem?: boolean;
  // Its card in the reply says it too, so the line makes room for the next question.
  missed?: boolean };
type Props = {
  source: LineSource; open: () => void;
  discuss?: ((text: string, prefix: string) => string) | undefined;
  answered?: ((note: AnswerNote) => void) | undefined; missed?: ((note: AnswerNote) => void) | undefined; after?: ReactNode; slim?: boolean;
};

type Kind = ProjectQuestion["kind"];
type Facts = {
  id: string | undefined; name: string; kind: Kind; blocking: boolean; ask: string; because: string;
  options: ProjectOption[]; pick: string | null; detail?: Partial<ProjectDetail> | undefined; back?: string | undefined;
  track?: string | undefined; waiting: { id: string; name?: string }[]; reopens: boolean; grants: boolean; unread: boolean;
};
const kinds = { choice: { icon: GitFork, word: "Choice" }, go: { icon: Play, word: "Go-ahead" },
  look: { icon: Eye, word: "Something to look at" }, todo: { icon: Hand, word: "To do" }, general: { icon: MessageCircleQuestion, word: "Question" } };

function factsOf(source: LineSource): Facts {
  if (source.from === "title") {
    const { id, name, ask = "", blocking } = source.question;
    return { id, name, ask, blocking, kind: "general", because: "", options: [], pick: null, waiting: [], reopens: false, grants: false, unread: true };
  }
  const q = source.question;
  const base = { id: q.id, name: q.name, blocking: q.blocking, waiting: q.waiting ?? [] };
  const { readOnly, from, kind } = source.question;
  // This thread's own track is named beside the line already.
  const track = from.thisChat ? undefined : from.trackName ?? from.track;
  if (readOnly) return { ...base, kind, track, ask: "", because: "", options: [], pick: null, reopens: false, grants: false, unread: true };
  const { ask, because, options, pick, detail, prior, grants } = source.question;
  return { ...base, kind, track, ask, because, options, pick, detail, reopens: !!prior, grants: !!grants, unread: false };
}

// Why this question has to be read whole before an answer, or undefined when a press is safe.
export function readFirst(source: LineSource): string | undefined {
  const { ask, because, detail, options, reopens, grants, unread } = factsOf(source);
  const steps = detail?.steps ?? [];
  if (unread) return "Opens the question.";
  if (reopens) return "It reopens a decision you already made.";
  if (grants) return "One answer also gives a permission.";
  if (steps.some(step => step.oneWay)) return "One of its steps can't be undone.";
  if (!options.length) return "It needs an answer in your own words.";
  if (ask.length > 180 || /\n/.test(ask.trim()) || because.length > 400 || (detail?.why?.length ?? 0) > 400 || steps.length > 4)
    return "There is more to read before you answer.";
  const started = "You started a note for it.";
  if (source.from === "project" && source.noted?.()) return started;
}

// Something is off and Something went wrong need the user's words, so that press opens the question too.
const needsWords = (facts: Facts, option: ProjectOption) => option.type === "b" && saysWhat[facts.kind];
const letter = (id: string | undefined, type: string) => (id?.replace(/^Q/, "") ?? "") + type;

// check: the board did not say whether it has the answer. Reads it again and says what stands.
type Outcome = { saved: boolean; detail: string; problem?: boolean; check?: (() => Promise<Outcome>) | undefined };
function effect(source: LineSource) {
  if (source.from === "project") return source.says ? source.says() : source.question.from.thisChat ? "Saves your answer on the board." :
    "Saves your answer. The thread that asked picks it up.";
  return "";
}

async function submit(source: LineSource, option: ProjectOption): Promise<Outcome> {
  if (source.from === "title") return { saved: false, detail: "Open the question to answer it." };
  const { project, question, send } = source;
  if (send) return send(option.type);
  try {
    const result = await project.client.answer(question, option.type);
    void project.refresh().catch(() => {});
    if (result.status === "refresh") return { saved: false, detail: "It changed before your answer arrived. Nothing was saved." };
    if (result.status === "refused") return { saved: false, detail: result.why };
    if (result.to?.thisChat) return { saved: true, detail: "Saved on the board. The thread has not been told." };
    return { saved: true, detail: (question.from.trackName ?? "The thread that asked") + " picks it up" +
      (result.to?.pc ? " on " + result.to.pc : "") + "." };
  } catch {
    void project.refresh().catch(() => {});
    return { saved: false, detail: "The board did not confirm this, so it may or may not be saved. Open the question to see what stands." };
  }
}

function talk({ id, ask, name }: Facts) {
  const prefix = "About AskerDo " + (id ? id + " " : "") + JSON.stringify(ask || name);
  return { prefix, text: prefix + ", talk it through with me first. I have not decided. Keep the question open and do not take action.\n\n" };
}

const small = "inline-flex h-7 min-w-7 shrink-0 items-center justify-center gap-1.5 rounded-md px-1.5 pointer-coarse:h-11 pointer-coarse:min-w-11 " + focusRing;
const quiet = small + " text-muted-foreground hover:bg-foreground/10 hover:text-foreground";
// A press on one of these can send it, so it shows its words. Outside the band the answers stand beside the question where
// the whole of both fits, and under it everywhere else.
const reply = "inline-flex min-h-7 min-w-7 max-w-full items-center gap-1.5 rounded-md bg-foreground/5 px-1.5 py-0.5 text-start hover:bg-foreground/10 aria-disabled:cursor-default aria-disabled:opacity-50 pointer-coarse:min-h-11 pointer-coarse:min-w-11 " + focusRing;
const key = "inline-grid size-[18px] shrink-0 place-items-center rounded bg-foreground/10 text-[0.75rem] font-semibold";

// How the answers fit on a slim line: in words, as letters, or behind one button.
type Fit = "words" | "letters" | "button";
function useFit(slim: boolean, count: number) {
  const line = useRef<HTMLDivElement>(null), sizer = useRef<HTMLSpanElement>(null), tail = useRef<HTMLSpanElement>(null);
  const [fit, set] = useState<Fit>("letters");
  function read() {
    if (!line.current || !sizer.current || !tail.current) return;
    const room = line.current.clientWidth - tail.current.offsetWidth, small = line.current.ownerDocument.defaultView?.matchMedia("(pointer: coarse)").matches ? 48 : 32;
    // The question keeps enough of the line to be known by.
    set(sizer.current.offsetWidth + 220 <= room ? "words" : count * small + 76 <= room ? "letters" : "button");
  }
  const latest = useRef(read);
  useLayoutEffect(() => { latest.current = read; if (slim) read(); });
  useLayoutEffect(() => slim && line.current ? watchSize(line.current, () => latest.current()) : undefined, [slim]);
  return { fit: slim ? fit : "words", line, sizer, tail };
}

// answers: lists them, where the line has no room for their words.
function Details({ facts, reason, answers }: { facts: Facts; reason: string | undefined; answers: boolean }) {
  const { icon: Icon, word } = kinds[facts.kind];
  const { id, name, ask, because, detail, waiting, track, blocking, back } = facts;
  const steps = detail?.steps ?? [];
  const why = detail?.why ?? (detail ? "" : because);
  return <div data-askerdo-card="Question" className="space-y-2 p-3.5">
    <div className={"flex items-center gap-1.5 text-[0.75rem] " + muted}>
      <Icon aria-hidden="true" className={"size-3.5 " + (blocking ? amber : violet)} />
      {!facts.unread && <span>{word}</span>}{blocking && <span className={"font-medium " + amber}>Work waits on it</span>}
      {id && <RecordNumber id={id} className="ms-auto" />}
    </div>
    <div>
      <bdi className="block text-[0.8125rem] font-semibold leading-snug">{name}</bdi>
      {ask && ask !== name && <bdi className="mt-0.5 line-clamp-6 whitespace-pre-line">{ask}</bdi>}
    </div>
    {detail?.points ? detail.points.map(({ label, text }) => <p key={label} className="line-clamp-4"><span className="font-semibold">{label}:</span> <bdi className={muted}>{text}</bdi></p>) :
      why && <bdi className={"line-clamp-4 " + muted}>{why}</bdi>}
    {detail?.where && <p><span className={muted}>Where{" "}</span><bdi>{detail.where}</bdi></p>}
    {steps.length > 0 && <div className={rule}>
      <p className={muted}>{facts.kind === "go" ? "What would run" : facts.kind === "look" ? "What to try" : facts.kind === "todo" ? "What to do" : "Before you answer"}</p>
      <ol className="list-decimal space-y-0.5 ps-4">{steps.slice(0, 5).map((step, i) => <li key={i}><bdi><WithNumbers look="">{step.text}</WithNumbers></bdi>
        {step.oneWay && <span className={"ms-1 font-medium " + amber}>can't be undone</span>}</li>)}</ol>
      {steps.length > 5 && <p className={muted}>and {steps.length - 5} more</p>}
    </div>}
    {answers && !reason && <ul className={rule}>{facts.options.map(({ type, option }) => <li key={type} className="flex items-start gap-2">
      <span className={key}>{type}</span><bdi className="min-w-0 flex-1">{option}</bdi>
      {facts.pick === type && <Star aria-label="My pick" className={"mt-0.5 size-3.5 shrink-0 fill-current " + sky.ink} />}</li>)}</ul>}
    {(waiting.length > 0 || track || back) && <div className={rule}>
      {back && <p>{back}</p>}
      {track && <p><span className={muted}>Asked by{" "}</span><bdi>{track}</bdi></p>}
      {waiting.length > 0 && <p><span className={muted}>Waiting for it{" "}</span>
        <bdi>{waiting.slice(0, 3).map(task => task.name ?? task.id).join(", ")}{waiting.length > 3 && " and " + (waiting.length - 3) + " more"}</bdi></p>}
    </div>}
    {reason && !facts.unread && <p className={"flex items-start gap-1.5 " + amber}>
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />{reason}</p>}
  </div>;
}

function OptionCard({ option, facts, note, sends }: { option: ProjectOption; facts: Facts; note: string; sends: boolean }) {
  return <div data-askerdo-card="Answer" className="space-y-1.5 p-3.5">
    {sends && <p className={"flex items-center gap-1.5 font-medium " + violet}><Send aria-hidden="true" className="size-3 shrink-0" />Sends this answer now</p>}
    <div className="flex items-start gap-2">
      <span className={key}>{option.type}</span>
      <bdi className="min-w-0 flex-1 text-[0.8125rem] font-semibold leading-snug">{option.option}</bdi>
      {facts.id && <span className={"font-mono text-[0.75rem] " + muted}>{letter(facts.id, option.type)}</span>}
    </div>
    {facts.pick === option.type && <p className={"flex items-center gap-1.5 font-medium " + sky.ink}>
      <Star aria-hidden="true" className="size-3.5 fill-current" />My pick</p>}
    {option.then && <bdi className="block">{option.then}</bdi>}
    {option.catch && <p className={amber}>The catch: <bdi>{option.catch}</bdi></p>}
    {note && <p className={"border-t border-foreground/10 pt-1.5 text-[0.75rem] " + muted}>{note}</p>}
  </div>;
}

function Line({ source, open, discuss, answered, missed, after, slim = false }: Props) {
  const [armed, arm] = useState<string>();
  const [pressed, press] = useState<string>();
  const [done, finish] = useState(false);
  const [notice, say] = useState<{ text: string; problem: boolean; again?: (() => void) | undefined }>();
  const active = useRef(false), left = useRef<string>(undefined);
  const facts = factsOf(source);
  const { id, name, ask, options, pick, blocking, track, back } = facts;
  const { icon: Icon, word } = kinds[facts.kind];
  const reason = readFirst(source);
  const away = useAway();
  const blocked = away;
  const busy = !!pressed;
  const twice = source.from === "project" && !source.once;
  const chosen = options.find(option => option.type === armed);
  const sent = options.find(option => option.type === pressed);
  const { fit, line, sizer, tail } = useFit(slim, options.length);
  const words = fit === "words", spare = slim ? " @max-[30rem]/line:hidden" : "";
  // On a slim line good news stands in for the answers and goes by itself.
  const told = slim && notice?.text === drafted ? notice.text : undefined;
  useEffect(() => {
    if (!told) return;
    const timer = setTimeout(() => say(undefined), 6000);
    return () => clearTimeout(timer);
  }, [told]);

  // Turned back with the keyboard, it stands on the answer it came from.
  useLayoutEffect(() => {
    if (armed || !left.current) return;
    line.current?.querySelector<HTMLElement>('[data-askerdo-line-answer="' + left.current + '"]')?.focus({ preventScroll: true });
    left.current = undefined;
  }, [armed, line]);

  async function send(option: ProjectOption) {
    if (active.current) return;
    active.current = true;
    press(option.type);
    arm(undefined);
    say(undefined);
    settle(option, await submit(source, option));
  }
  function settle(option: ProjectOption, outcome: Outcome) {
    const { check } = outcome;
    active.current = false;
    if (outcome.saved) {
      finish(true);
      answered?.({ id, name, choice: option.option, detail: outcome.detail, ...(outcome.problem && { problem: true }) });
    } else {
      press(undefined);
      say({ text: outcome.detail, problem: true, again: check && (() => {
        if (active.current) return;
        active.current = true;
        press(option.type);
        say(undefined);
        void check().then(next => settle(option, next));
      }) });
      if (!check) missed?.({ id, name, choice: option.option, detail: outcome.detail, problem: true, missed: true });
    }
  }
  // The second click of a double click must never answer: the line has changed under the pointer.
  function choose(event: MouseEvent<HTMLButtonElement>, option: ProjectOption) {
    if (event.detail > 1 || busy || blocked) return;
    if (needsWords(facts, option)) return open();
    // A finger gets no hover, so its first tap shows the answer in full.
    const touch = (event.nativeEvent as PointerEvent).pointerType === "touch";
    if (twice || touch || !words) { say(undefined); arm(option.type); }
    else void send(option);
  }
  let controls: ReactNode;
  if (pressed) controls = <span role="status" className={"flex min-w-0 items-center gap-1.5 px-1.5 " + (done ? success : muted)}>
    {done ? <Check aria-hidden="true" className="size-3.5 shrink-0" /> : <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 motion-safe:animate-spin" />}
    <bdi className="max-w-40 truncate">{sent?.option}</bdi><span className="sr-only">{done ? "Saved" : "Saving"}</span>
  </span>;
  else if (told) controls = <span role="status" className={"min-w-0 truncate px-1.5 " + muted}>{told}</span>;
  else if (reason || fit === "button") controls = <button type="button" onClick={open} data-askerdo-line-open=""
    className={small + " px-2.5 font-medium " + (blocking ? "bg-amber-500/15 hover:bg-amber-500/25 " + amber : "bg-foreground/5 hover:bg-foreground/10")}>
    {source.from === "title" ? source.action ?? "Open" : reason && (facts.unread || options.length) ? slim ? <span>Read<span className="@max-[26rem]/line:hidden"> and answer</span></span> : "Read and answer" : "Answer"}</button>;
  else controls = <div role="group" aria-label={"Answers to " + name} className={"flex items-center gap-1 " + (slim ? "shrink-0" : "min-w-0 flex-1 flex-wrap")}>
    {options.map(option => {
      const star = pick === option.type;
      const says = needsWords(facts, option) ? "Opens the question. " + saysWhat[facts.kind] : blocked ?? effect(source);
      return <HoverCard key={option.type} card={<OptionCard option={option} facts={facts} note={says} sends={words && !twice && !blocked && !needsWords(facts, option)} />}>
        <button type="button" data-askerdo-line-answer={option.type} aria-disabled={busy || !!blocked}
          aria-label={(twice || !words || needsWords(facts, option) ? "" : "Send ") + option.type + ", " + option.option + (star ? ", recommended" : "")}
          onKeyDown={event => { if (event.repeat && event.key === "Enter") event.preventDefault(); }}
          onClick={event => choose(event, option)}
          className={reply + (star ? " ring-1 ring-inset " + recommended : "") + (words ? slim ? " whitespace-nowrap" : "" : " justify-center font-semibold")}>
          {words ? <><span className={key}>{option.type}</span>
            <bdi className="min-w-0 line-clamp-2">{wholeFlags(option.option)}</bdi></> : option.type}
          {star && <Star aria-hidden="true" className={"size-3 shrink-0 fill-current " + sky.ink} />}
        </button>
      </HoverCard>;
    })}
  </div>;

  const confirm = chosen && <span className="ms-auto flex shrink-0 items-center gap-1">
    <button type="button" ref={focusOnce} data-askerdo-line-send="" aria-disabled={busy || !!blocked}
      onKeyDown={event => { if (event.repeat && event.key === "Enter") event.preventDefault(); }}
      onClick={event => { if (event.detail <= 1 && !busy && !blocked) void send(chosen); }}
      className={small + " px-2.5 font-medium aria-disabled:opacity-50 " + primary}>Send</button>
    <button type="button" onClick={event => { if (!event.detail) left.current = armed; arm(undefined); }} className={quiet + " px-2"}>Cancel</button>
  </span>;
  return <div ref={line} data-askerdo-line={id ?? ""} data-askerdo-line-fit={slim ? fit : undefined} className="@container/line relative min-w-0 flex-1 text-xs"
    onKeyDown={event => {
      if (event.key !== "Escape" || !armed) return;
      event.preventDefault();
      event.stopPropagation();
      left.current = armed;
      arm(undefined);
    }}>
    {/* The answers in words, out of sight, to know how much room they need. */}
    {slim && <span aria-hidden="true" className="pointer-events-none invisible absolute size-0 overflow-hidden"><span ref={sizer} className="inline-flex gap-1 whitespace-nowrap">
      {options.map(({ type, option }) => <span key={type} className={reply + " shrink-0"}><span className={key} /><span>{wholeFlags(option)}</span>{pick === type && <span className="size-3" />}</span>)}</span></span>}
    {chosen && slim ? <div className="flex min-w-0 items-center gap-1.5">
      <span className={key + " " + violet}>{chosen.type}</span>
      <span className="min-w-0 flex-1 truncate pointer-coarse:line-clamp-3 pointer-coarse:whitespace-normal"><bdi className="font-medium">{chosen.option}</bdi>
        {chosen.catch && <bdi className={"ms-1.5 " + amber}>{chosen.catch}</bdi>}
        {chosen.then && <bdi className={"ms-1.5 " + muted}>{chosen.then}</bdi>}</span>
      <span className="sr-only">{blocked ?? effect(source)}</span>
      {confirm}
    </div> : chosen ? <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <span className={key + " " + violet}>{chosen.type}</span>
      <span className="min-w-0 flex-1 basis-40 py-1 leading-snug wrap-anywhere"><bdi className="font-medium">{chosen.option}</bdi>
        {chosen.then && <bdi className={"ms-1.5 " + muted}>{chosen.then}</bdi>}
        {chosen.catch && <span className={"ms-1.5 " + amber}><bdi>{chosen.catch}</bdi></span>}
        {/* Not a tooltip: an open one would take the Escape that cancels. */}
        <span className={"block text-[0.75rem] " + muted}>{blocked ?? effect(source)}</span></span>
      {confirm}
    </div> : <div className={"flex min-w-0 items-center gap-x-1 " + (slim ? "" : "flex-wrap gap-y-0.5 pt-0.5 pb-1")}>
      <HoverCard card={<Details facts={facts} reason={reason} answers={!words} />}>
        <button type="button" onClick={open} data-askerdo-questions="" aria-label={(blocking ? "Work waits on this question. " : "") + "Open " + name}
          className={"flex min-h-7 min-w-0 items-center gap-1.5 rounded-md px-1 text-start hover:bg-foreground/5 pointer-coarse:min-h-11 " + (slim ? "flex-1 " : "max-w-full grow-[999] py-1 " + (reason || pressed ? "basis-44 " : "")) + focusRing}>
          <Icon aria-hidden="true" className={"size-3.5 shrink-0 " + (blocking ? amber : violet)} />
          <span className={"min-w-0 " + (slim ? "truncate" : "line-clamp-3")}><bdi className="font-medium">{name}</bdi>
            {ask && ask !== name && <bdi className={"ms-1.5 " + muted}>{ask}</bdi>}</span>
          {back && <span data-askerdo-woken="" className={"shrink-0 rounded px-1 text-[0.75rem] font-medium " + sky.badge}>Back</span>}
          {track && <bdi className={"hidden max-w-32 shrink-0 truncate text-[0.75rem] @min-[38rem]/line:inline " + muted}>{track}</bdi>}
          <span className="sr-only">{word}</span>
        </button>
      </HoverCard>
      <span className={"flex min-w-0 items-center justify-end gap-0.5 " + (slim ? told ? "shrink" : "shrink-0" : "max-w-full grow ps-1")}>
        {controls}
        {/* A narrow line has no room for two more ways to open the question. */}
        <span ref={tail} className="flex shrink-0 items-center gap-0.5">
          {!pressed && !told && discuss && source.from !== "title" && <Tooltip text="Talk it over first. This adds a message to your draft, and the question stays open.">
            <button type="button" aria-label={"Discuss " + name} data-askerdo-line-discuss="" className={quiet + spare}
              onClick={() => { const { text, prefix } = talk(facts); say({ text: discuss(text, prefix), problem: false }); }}>
              <MessagesSquare aria-hidden="true" className="size-3.5" /></button>
          </Tooltip>}
          {!pressed && !reason && <Tooltip text="Open the whole question, where you can add a note.">
            <button type="button" aria-label={"More about " + name} data-askerdo-line-more="" className={quiet + spare} onClick={open}>
              <CornerDownRight aria-hidden="true" className="size-3.5" /></button>
          </Tooltip>}
          {!pressed && after}
        </span>
      </span>
    </div>}
    {notice && !told && <p role={notice.problem ? "alert" : "status"} className={"flex items-start gap-1.5 px-1 pb-1 text-[0.75rem] leading-4 " + (notice.problem ? amber : muted)}>
      {notice.problem && <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />}
      <span className="min-w-0 flex-1 wrap-anywhere">{notice.text}
        {notice.again && <button type="button" data-askerdo-line-check="" onClick={notice.again} className={"ms-1.5 rounded font-medium underline underline-offset-2 " + focusRing}>Read again</button>}</span>
      <button type="button" aria-label="Hide this message" onClick={() => say(undefined)} className={"rounded p-0.5 hover:bg-foreground/10 " + focusRing}>
        <X aria-hidden="true" className="size-3" /></button>
    </p>}
  </div>;
}
const focusOnce = (button: HTMLButtonElement | null) => button?.focus({ preventScroll: true });

// A refresh keeps the line as it is. New wording starts it over, so a press never lands on changed text.
function wording(source: LineSource) {
  const { ask, options, name, id, detail } = factsOf(source);
  return JSON.stringify([source.from, id, name, ask, options, detail]);
}
export function QuestionLine(props: Props) {
  return <Line key={wording(props.source)} {...props} />;
}

// What became of the last answer. It goes away on its own unless something went wrong.
export function AnswerNotice({ note, dismiss }: { note: AnswerNote; dismiss: () => void }) {
  const last = useRef(dismiss);
  useEffect(() => { last.current = dismiss; }, [dismiss]);
  useEffect(() => {
    if (note.problem && !note.missed) return;
    const timer = setTimeout(() => last.current(), note.missed ? 15000 : 6000);
    return () => clearTimeout(timer);
  }, [note]);
  return <div role={note.problem ? "alert" : "status"} data-askerdo-line-notice="" className="flex min-w-0 flex-1 items-center gap-1.5 px-1 text-xs">
    {note.problem ? <TriangleAlert aria-hidden="true" className={"size-3.5 shrink-0 " + amber} /> :
      <Check aria-hidden="true" className={"size-3.5 shrink-0 " + success} />}
    <span className={"min-w-0 flex-1 py-1.5 " + (note.problem ? "wrap-anywhere" : "truncate")}><bdi className="font-medium">{note.choice}</bdi>
      <span className={"ms-1.5 " + (note.problem ? amber : muted)}>{note.detail}</span></span>
    <Tooltip text="Hide"><button type="button" aria-label="Hide this message" onClick={dismiss} className={quiet}>
      <X aria-hidden="true" className="size-3.5" /></button></Tooltip>
  </div>;
}
