import { AlarmClock, Check, ChevronRight, CircleCheck, CornerUpLeft, Eye, Hand, History, Hourglass, Layers, MessageCircleQuestion,
  MessagesSquare, Moon, PencilLine, Play, RefreshCw, Send, ShieldAlert, Split, Star, Trash2, TriangleAlert, Undo2, X, type LucideIcon } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { DeskAway, useAway, WriteButton } from "./Away";
import { wholeFlags } from "./format";
import { Tooltip } from "./HoverCard";
import { amber, primary, recommended, sky, success, touch, violet } from "./palette";
import { QuestionAge } from "./QuestionCards";
import { answeredCard, deliveryOf, earlierNote, free, lacks, NOTE_MAX, saysWhat, sendAnswers, setAside, slotOf, takeBack, talk, token, unsaidNote, waitsFor, where as route,
  type AskCard, type Desk, type Draft, type Outcome } from "./questionDesk";
import type { ProjectClient } from "./project";
import { RecordNumber } from "./RecordLink";
import { standingOf } from "./standing";
import { chatText, muted, pressable } from "./styles";

// chat: in the reply that asked. panel: the Questions view. composer: above the message box.
export type Place = "chat" | "panel" | "composer";
export const useDeskState = ({ host: { store } }: Pick<Desk, "host">) => useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);

const kinds: Record<AskCard["kind"], { name: string; icon: LucideIcon; hint: string }> = {
  choice: { name: "Choice", icon: Split, hint: "Pick one of these answers" },
  go: { name: "Go-ahead", icon: Play, hint: "These steps start only when you say so" },
  look: { name: "Look", icon: Eye, hint: "Finished work for you to try" },
  todo: { name: "To do", icon: Hand, hint: "Something only you can do" },
  general: { name: "Question", icon: MessageCircleQuestion, hint: "Answer in your own words" },
};
const frame = "@container/ask min-w-0 rounded-xl border bg-card text-[length:var(--ask-body,0.8125rem)] leading-5 text-foreground outline-none whitespace-normal wrap-anywhere focus-visible:ring-2 focus-visible:ring-ring ";
const small = "text-[length:var(--ask-small,0.75rem)] leading-[1.45] ";
const line = "flex min-w-0 items-start gap-2 " + small;
const number = "text-[length:var(--ask-note,0.75rem)] font-normal " + muted;
const glyph = "mt-0.5 size-3.5 shrink-0 ";
// The narrowest card drops these, so its buttons keep to two rows.
const lead = "size-3.5 @max-[18.25rem]/ask:hidden";
const quiet = pressable + " inline-flex h-7 items-center gap-1.5 px-2 text-[length:var(--ask-small,0.75rem)] font-medium text-muted-foreground hover:text-foreground disabled:opacity-50 disabled:pointer-events-none aria-expanded:bg-foreground/5 aria-pressed:bg-foreground/10 aria-pressed:text-foreground";
const strong = "inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-md px-3 text-[length:var(--ask-small,0.75rem)] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60 " + primary;

// Text from the board as it was written: its web links open to a press, and a board number never breaks at its hyphen.
export function Words({ children }: { children: string }) {
  return <bdi>{children.split(/(https?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]]|\b(?:T|TR|WS|K)-\d+)/).map((part, i) => i % 2 === 0 ? part : part.startsWith("http") ?
    <a key={i} href={part} target="_blank" rel="noopener noreferrer" className={"underline underline-offset-2 " + violet}>{part}</a> : <span key={i} className="whitespace-nowrap">{part}</span>)}</bdi>;
}

function Line({ icon: Icon, tone = muted, children }: { icon: LucideIcon; tone?: string; children: ReactNode }) {
  return <div className={line}><Icon aria-hidden="true" className={glyph + tone} /><div className="min-w-0 flex-1">{children}</div></div>;
}

// One point of the question behind its bold name, on a line of its own, as the reply's text has it.
function Point({ label, children }: { label: string; children: string }) {
  return <p className="whitespace-pre-wrap wrap-anywhere"><span className="font-semibold">{label}:</span> <Words>{children}</Words></p>;
}

// bare: the row this card opened from shows its name already.
function Header({ id, name, title, kind, place, blocking, children, close, bare }: Pick<AskCard, "id" | "name" | "title" | "kind"> & { place: Place; blocking?: boolean; children?: ReactNode; close?: ReactNode; bare?: boolean | undefined }) {
  const { name: label, icon: Icon, hint } = kinds[kind];
  return <header className="space-y-0.5">
    <div className="flex min-w-0 items-start gap-2 text-[length:var(--ask-small,0.75rem)] leading-5">
      <Tooltip text={label + ". " + hint}><span tabIndex={0} role="img" aria-label={label} className={"grid size-5 shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring " +
        (blocking ? "bg-amber-500/15 " + amber : "bg-[#8122ff]/10 " + violet)}><Icon aria-hidden="true" className="size-3" /></span></Tooltip>
      {bare ? <span className={"flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 " + muted}>{label}{children && <><span aria-hidden="true">·</span>{children}</>}</span> :
        <bdi className="min-w-0 flex-1 font-semibold wrap-anywhere">{title ?? name}</bdi>}
      <Tooltip text={"Its number on your board. Type " + id.slice(1) + " and a letter in any message to answer from there."}>
        <RecordNumber id={id} page={place === "panel"} tabIndex={0} look={number} /></Tooltip>
      {close}
    </div>
    {children && !bare && <div className={"flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[length:var(--ask-note,0.75rem)] " + muted}>{children}</div>}
  </header>;
}

function Steps({ card, ticks, tick }: { card: AskCard; ticks: readonly number[]; tick: (step: number) => void }) {
  const { detail, kind } = card, { steps } = detail!;
  if (kind === "look") return <ul aria-label="Try these" className="divide-y divide-foreground/10 rounded-lg border border-foreground/12">
    {steps.map((step, i) => { const done = ticks.includes(i); return <li key={i}>
      <label className="flex cursor-pointer items-start gap-2.5 px-2.5 py-2 hover:bg-foreground/5 has-focus-visible:outline-2 has-focus-visible:outline-ring">
        <input type="checkbox" checked={done} onChange={() => tick(i)} className="peer sr-only" />
        <span aria-hidden="true" className={"mt-0.5 grid size-4 shrink-0 place-items-center rounded border " + (done ? "border-transparent bg-green-600 text-white" : "border-foreground/30")}>
          {done && <Check className="size-3" />}</span>
        <span className="min-w-0"><span className={done ? muted : "font-medium"}><Words>{step.text}</Words></span>
          {step.note && <span className={"block " + small + muted}><Words>{step.note}</Words></span>}</span>
      </label></li>; })}
  </ul>;
  return <ol aria-label={kind === "go" ? "A go runs, in order" : "Steps"} className="space-y-1.5">
    {steps.map((step, i) => <li key={i} className={"flex items-start gap-2.5 rounded-lg px-2.5 py-1.5 " + (step.oneWay ? "bg-amber-500/10" : "bg-foreground/4")}>
      <span aria-hidden="true" className={"mt-0.5 w-4 shrink-0 text-center font-mono text-[length:var(--ask-note,0.75rem)] leading-4 " + (step.oneWay ? amber : muted)}>{i + 1}</span>
      <span className="min-w-0 flex-1"><span className="flex flex-wrap items-start gap-x-2 gap-y-0.5"><span className="min-w-0 grow font-medium"><Words>{step.text}</Words></span>
        {step.oneWay && <Tooltip text="Once this step runs it cannot be taken back."><span tabIndex={0} className={"shrink-0 rounded-md bg-amber-500/15 px-1.5 text-[length:var(--ask-note,0.75rem)] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring " + amber}>Can't be undone</span></Tooltip>}</span>
        {step.note && <span className={"block " + small + muted}><Words>{step.note}</Words></span>}</span>
    </li>)}
  </ol>;
}

function Evidence({ look, checked = [], unverified = [] }: { look: boolean; checked?: string[] | undefined; unverified?: string[] | undefined }) {
  const list = (rows: string[], title: string, Icon: LucideIcon, tone: string) => rows.length > 0 && <div className="min-w-0 space-y-1">
    <p className="font-semibold">{title}:</p>
    {rows.map((row, i) => <Line key={i} icon={Icon} tone={tone}><Words>{row}</Words></Line>)}
  </div>;
  if (!checked.length && !unverified.length) return null;
  return <div className="grid gap-y-2">
    {list(checked, look ? "I already checked" : "Checked", Check, success)}{list(unverified, look ? "Not on screen" : "Not checked", TriangleAlert, amber)}</div>;
}

// One answer, a row as wide as the card. A press selects it, its letter does the same, and the text says all it does.
function Tile({ card, option, on, change, disabled, press }: { card: AskCard; option: AskCard["options"][number]; on: boolean; change: boolean; disabled: boolean; press: () => void }) {
  const mine = !change && card.pick === option.type;
  return <button type="button" data-askerdo-option={option.type} aria-pressed={on} disabled={disabled} onClick={press}
    aria-label={token(card.id, option.type) + " " + option.option + (mine ? ", my pick" : "")}
    aria-description={[option.then, option.catch].filter(Boolean).join(" ") || undefined}
    onKeyDown={event => { if (event.repeat && event.key === "Enter") event.preventDefault(); }}
    className={"group/tile flex min-w-0 flex-col items-stretch gap-1 rounded-lg border px-2.5 py-2 text-start transition-colors focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-70 " +
      (on ? "border-[#9630ff] bg-[#8f27ff]/8 dark:bg-[#8f27ff]/15" : (mine ? recommended : "border-foreground/12 enabled:hover:border-foreground/25") + " enabled:hover:bg-foreground/4")}>
    <span className="flex min-w-0 items-start gap-2">
      <kbd aria-hidden="true" className={"mt-px grid size-[18px] shrink-0 place-items-center rounded font-mono text-[length:var(--ask-note,0.75rem)] font-semibold " +
        (on ? "bg-[#7521e4] text-white" : "bg-foreground/8 " + muted)}>{option.type}</kbd>
      {/* The badge drops under a name it does not fit beside, so it never squeezes the name. */}
      <span className="flex min-w-0 flex-1 flex-wrap items-start gap-x-2"><span className="min-w-0 grow font-semibold"><Words>{wholeFlags(option.option)}</Words></span>
      {mine && <span className={"mt-0.5 inline-flex shrink-0 items-center gap-1 text-[length:var(--ask-note,0.75rem)] leading-4 font-medium " + sky.ink}>
        <Star aria-hidden="true" className="size-3 fill-current" />My pick</span>}</span>
    </span>
    {/* 26px: under the answer's words, past its letter */}
    {option.then && <span className={small + "ps-[26px] " + muted}><Words>{option.then}</Words></span>}
    {option.catch && <span className={small + "flex items-start gap-1.5 ps-[26px] " + amber}>
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-3 shrink-0" /><span className="min-w-0"><Words>{option.catch}</Words></span></span>}
  </button>;
}

// The user's own words that went nowhere, until they use them or let them go.
function Unsent({ why, words, way, use, drop }: { why: string; words: string; way: string; use: () => void; drop: () => void }) {
  return <div role="status" data-askerdo-reworded="" className="space-y-1.5 rounded-lg bg-amber-500/8 px-3 py-2 text-[length:var(--ask-small,0.75rem)]">
    <p className={"font-medium " + amber}>{why}</p>
    <p className="whitespace-pre-wrap"><bdi>{words}</bdi></p>
    <div className="flex flex-wrap gap-1.5"><button type="button" className={quiet} onClick={use}>{way}</button>
      <button type="button" className={quiet} onClick={drop}>Discard</button></div>
  </div>;
}

const day = (from: number, days: number) => {
  const at = new Date(from);
  at.setDate(at.getDate() + days);
  return [at.getFullYear(), at.getMonth() + 1, at.getDate()].map(n => String(n).padStart(2, "0")).join("-");
};
function Snooze({ desk, card, close }: { desk: Desk; card: AskCard; close: () => void }) {
  const { host, tasks } = desk;
  const first = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => first.current?.focus({ preventScroll: true }), []);
  const choice = "h-7 rounded-md border border-foreground/15 px-2 text-[length:var(--ask-small,0.75rem)] font-medium hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-ring";
  const known = [...card.waiting.flatMap(({ id, name }) => name ? [{ id, name }] : []), ...tasks].filter((row, i, all) => all.findIndex(r => r.id === row.id) === i);
  return <div role="group" aria-label="Ask me again" data-askerdo-snooze="" className="flex flex-wrap items-center gap-1.5"
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } }}>
    <span className={"text-[length:var(--ask-small,0.75rem)] " + muted}>Ask me again</span>
    <button ref={first} type="button" className={choice} onClick={() => void setAside(host, card, { action: "snooze", until: day(Date.now(), 1) }, "tomorrow")}>Tomorrow</button>
    {card.track && <Tooltip text={"When another thread takes " + (card.trackName ?? card.track) + "."}><button type="button" className={choice}
      onClick={() => void setAside(host, card, { action: "snooze", note: "another thread takes this track", next: true }, "another thread takes this track")}>Next thread</button></Tooltip>}
    {known.length > 0 && <select aria-label="When a task finishes" value="" className={choice + " max-w-56 min-w-0 bg-card pointer-coarse:min-h-11"} onChange={event => {
      const task = known.find(row => row.id === event.target.value);
      if (task) void setAside(host, card, { action: "snooze", wakeOn: task.id }, task.name + " finishes");
    }}>
      <option value="" disabled>When a task finishes</option>
      {known.map(task => <option key={task.id} value={task.id}>{task.name}</option>)}
    </select>}
    <button type="button" aria-label="Keep it open" className={quiet} onClick={close}><X aria-hidden="true" className="size-3.5" /></button>
  </div>;
}

export function QuestionCard({ desk, card, place, outcome, change, cancel, close, sent, mark, fold, bare }: {
  desk: Desk; card: AskCard; place: Place; outcome?: Outcome | undefined;
  // Set while a saved answer is being changed.
  change?: boolean; cancel?: (() => void) | undefined;
  close?: ReactNode; sent?: (() => void) | undefined; mark?: ReactNode; fold?: ReactNode; bare?: boolean | undefined;
}) {
  const { host } = desk, { store } = host;
  const state = useDeskState(desk);
  const away = useAway();
  const draft: Draft = state.drafts.get(card.receipt) ?? { note: "" };
  const { note, ticks = [] } = draft;
  const pick = draft.pick ?? card.pick ?? undefined;
  const [menu, setMenu] = useState(false);
  const [hint, setHint] = useState("");
  const [every, showEvery] = useState(false);
  const [said, say] = useState("");
  const root = useRef<HTMLElement>(null), field = useRef<HTMLTextAreaElement>(null), snooze = useRef<HTMLButtonElement>(null);
  // The button is drawn again only once the menu has closed.
  const returning = useRef(false);
  useLayoutEffect(() => {
    if (!menu && returning.current) { returning.current = false; snooze.current?.focus(); }
  }, [menu]);
  const uid = useId();
  const saving = outcome?.state === "saving", held = state.held.includes(card.receipt);
  const missing = lacks(card, { pick, note });
  const chosen = card.options.find(o => o.type === pick);
  const earlier = !change && earlierNote(state, card);
  const group = held ? state.held.flatMap(receipt => desk.cards.find(row => row.receipt === receipt) ?? []) : [];
  const where = route(card, host);
  const { detail, prior, grants, waiting } = card;
  const steps = { look: "Try these", go: "A go runs, in order", todo: "Steps", general: "Steps", choice: "Steps" }[card.kind];
  const points = detail?.points ?? (detail?.why ? [{ label: "Why", text: detail.why }] : []);
  const asked = !!draft.pick && !note.trim();
  const permits = grants && grants.pick === pick;
  // A press alone is enough only where nothing else on the card has to be read first.
  const once = host.once && !away && !change && !held && !note.trim() && !prior && !grants && !detail?.steps.some(step => step.oneWay);

  function blocked(answer: string | undefined) {
    const why = lacks(card, { pick: answer, note });
    setHint(why ?? "");
    if (why) (answer || free(card) ? field.current : root.current?.querySelector<HTMLElement>("[data-askerdo-option]"))?.focus();
    return !!why;
  }
  function send(answer = pick) {
    if (saving || away || blocked(answer)) return;
    store.edit(card, { pick: answer });
    root.current?.focus({ preventScroll: true });
    sent?.();
    void sendAnswers(host, [card], change);
  }
  function press(answer: string) {
    if (saving) return;
    setHint("");
    say("");
    store.edit(card, { pick: answer });
    if (once && !lacks(card, { pick: answer, note })) send(answer);
  }
  function hold() {
    if (blocked(pick)) return;
    store.edit(card, { pick });
    store.hold(card.receipt, true);
  }
  function key(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.repeat) return;
    if ((event.target as HTMLElement).matches("input:not([type=checkbox]), textarea, select")) return;
    if (!card.options.some(o => o.type === event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    press(event.key);
  }
  const words = free(card) ? "Your answer" : pick === "b" && saysWhat[card.kind] ? (card.kind === "look" ? "What is off?" : "What went wrong?") : "Add a note";
  const left = NOTE_MAX - note.length;
  return <article ref={root} tabIndex={-1} data-askerdo-board-question={card.id} data-askerdo-card-place={place} aria-labelledby={uid} aria-busy={saving || undefined} onKeyDown={key}
    className={frame + touch + (card.blocking && !change ? " border-amber-500/40" : " border-border") + (place === "panel" ? "" : " shadow-sm")}>
    <div className={"space-y-3 p-3.5 " + (place === "composer" ? "max-h-[min(30rem,52dvh)] overflow-y-auto overscroll-contain" : "")}>
      <Header {...card} place={place} blocking={card.blocking && !change} close={close} bare={bare}>
        {change ? <span>Changing your answer</span> : card.blocking ? <span className={"font-medium " + amber}>Holds up work</span> : <span>Can wait</span>}
        {!bare && <QuestionAge at={card.askedAt} />}
        {card.back !== undefined && <span>Back{card.back ? ", " : ""}<bdi>{card.back}</bdi></span>}
        {!card.mine && !bare && <span className="inline-flex min-w-0 items-center gap-1"><span className="shrink-0 whitespace-nowrap">Asked by</span>{mark}<bdi className="min-w-0 truncate">{[card.project, card.trackName ?? card.track].filter(Boolean).join(" · ") || "another thread"}</bdi></span>}
      </Header>
      <h3 id={uid} tabIndex={-1} data-askerdo-target={card.back !== undefined ? "woken" : undefined}
        className="text-[length:var(--ask-title,0.9375rem)] leading-snug font-semibold text-balance whitespace-pre-wrap outline-none"><Words>{card.ask}</Words></h3>
      {prior && <section data-askerdo-prior="" aria-label="What you decided before" className="space-y-2 rounded-lg bg-amber-500/8 px-3 py-2.5 text-[length:var(--ask-small,0.75rem)]">
        <Line icon={History} tone={amber}><p className={"font-semibold " + amber}>You decided this before</p>
          <p className="whitespace-pre-wrap"><Words>{prior.why}</Words></p></Line>
        {prior.rulings.map(row => <div key={row.id} className="space-y-1 border-t border-amber-500/20 pt-2">
          <p className="flex gap-2"><bdi className="min-w-0 flex-1 font-medium">{row.name}</bdi><RecordNumber id={row.id} look={number} /></p>
          <blockquote className="border-s-2 border-amber-500/40 ps-2 whitespace-pre-wrap"><Words>{row.quote}</Words></blockquote>
          {row.declined.map((text, i) => <p key={i} className={muted}>Turned down: <Words>{text}</Words></p>)}
        </div>)}
      </section>}
      {points.map(({ label, text }) => <Point key={label} label={label}>{text}</Point>)}
      {!points.length && card.because && (card.kind === "choice" && card.pick ? <Point label="Why my pick">{card.because}</Point> : <p className={"whitespace-pre-wrap " + muted}><Words>{card.because}</Words></p>)}
      {detail?.where && <Point label="Where">{detail.where}</Point>}
      {!!detail?.steps.length && <div className="space-y-1.5"><p className="font-semibold">{steps}:</p><Steps card={card} ticks={ticks} tick={step => store.edit(card, { ticks: ticks.includes(step) ? ticks.filter((n: number) => n !== step) : [...ticks, step] })} /></div>}
      <Evidence look={card.kind === "look"} checked={detail?.checked} unverified={detail?.unverified} />
      {card.options.length > 0 && <div role="group" aria-label="Answers" className="grid gap-1.5">
        {card.options.map(option => <Tile key={option.type} card={card} option={option} on={draft.pick === option.type} change={!!change} disabled={saving} press={() => press(option.type)} />)}
      </div>}
      {(waiting.length > 0 || detail?.waits) && <Line icon={Hourglass}>
        {waiting.length > 0 ? <>{waiting.slice(0, every ? undefined : 3).map((task, i) => <span key={task.id}>{i > 0 && ", "}{task.name && <><bdi className="font-medium">{task.name}</bdi>{" "}</>}
          <RecordNumber id={task.id} look={number} /></span>)}
          {waiting.length > 3 && !every && <button type="button" className="ms-1 rounded font-medium underline decoration-dotted underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring" onClick={() => showEvery(true)}>and {waiting.length - 3} more</button>}
          {waiting.length > 1 ? " wait" : " waits"} for your answer</> : <Words>{"What waits: " + detail!.waits!}</Words>}
      </Line>}
      {detail?.undo && <Line icon={Undo2}><Words>{"To undo it: " + detail.undo}</Words></Line>}
      {grants && <Line icon={ShieldAlert} tone={permits ? amber : muted}>
        <p className={permits ? "font-medium " + amber : muted}>Answer {grants.pick} also lets the thread that asked {grants.effects.length ? "" : "place work across tracks without asking again."}</p>
        {grants.effects.map((text, i) => <p key={i} className={permits ? "" : muted}><Words>{text}</Words></p>)}</Line>}
      {earlier && <Unsent why="The question changed after you wrote this. It was not sent." words={earlier[1].note} way="Use it here" drop={() => store.forget(earlier[0])}
        use={() => { store.edit(card, { note: earlier[1].note }); store.forget(earlier[0]); field.current?.focus(); }} />}
      {card.via && !held && <div>
        <textarea ref={field} rows={free(card) ? 2 : 1} aria-label={words + " for " + card.name} placeholder={words} value={note} maxLength={NOTE_MAX} disabled={saving}
          aria-describedby={hint ? uid + "hint" : undefined} onChange={event => { setHint(""); say(""); store.edit(card, { note: event.target.value }); }}
          onKeyDown={event => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.repeat) { event.preventDefault(); event.stopPropagation(); send(); } }}
          className={"field-sizing-content block max-h-60 w-full resize-none rounded-lg border bg-background px-2.5 py-1.5 text-[length:var(--ask-body,0.8125rem)] leading-5 outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60 " + (hint ? "border-amber-500/70" : "border-foreground/12")} />
        {left < 800 && <p className={"mt-1 text-end text-[length:var(--ask-note,0.75rem)] tabular-nums " + (left < 100 ? amber : muted)}>{left.toLocaleString()} characters left</p>}
      </div>}
      {(hint || (outcome?.state === "problem" && outcome.detail)) && <p id={uid + "hint"} role="alert" className={line + "font-medium " + amber}>
        <TriangleAlert aria-hidden="true" className={glyph} /><span className="min-w-0 flex-1">{hint || outcome?.detail}{!hint && outcome?.check && <span className="-ms-2 block"><ReadAgain outcome={outcome} /></span>}</span></p>}
      {said && <p role="status" className={line + muted}><MessagesSquare aria-hidden="true" className={glyph} />{said}</p>}
      {fold}
    </div>
    <footer className="flex flex-wrap items-center gap-x-1 gap-y-1.5 border-t border-border px-2.5 py-2">
      {menu && !away ? <Snooze desk={desk} card={card} close={() => { returning.current = true; setMenu(false); }} /> : held ? <>
        <span className={"inline-flex min-w-0 items-center gap-1.5 ps-1 text-[length:var(--ask-small,0.75rem)] font-medium " + sky.ink}><Layers aria-hidden="true" className="size-3.5 shrink-0" />
          <span>Queued: {pick ?? "your words"}{group.length > 1 && ", with " + (group.length - 1) + " more"}</span></span>
        <button type="button" className={quiet} onClick={() => store.hold(card.receipt, false)}>Unqueue</button>
        <span className="ms-auto flex"><WriteButton className={strong} disabled={saving} onClick={() => { root.current?.focus({ preventScroll: true }); sent?.(); void sendAnswers(host, group); }}>
          <Send aria-hidden="true" className="size-3" />{group.length > 1 ? "Send " + group.length + " together" : "Send " + (pick ?? "answer")}</WriteButton></span>
      </> : <>
        {card.via && !change && <>
          {card.mine && <Tooltip text={note.trim() ? "Sends your words to the thread. The question stays open." : asked ? "Asks the thread to explain answer " + draft.pick + ". The question stays open." : "Asks the thread to talk it through first. The question stays open."}>
            <button type="button" className={quiet} disabled={saving} onClick={() => void talk(host, card).then(say)}><MessagesSquare aria-hidden="true" className={lead} />Discuss</button></Tooltip>}
          <WriteButton tip="Put it to sleep. It comes back by itself." ref={snooze} aria-expanded={menu && !away} className={quiet} disabled={saving} onClick={() => setMenu(true)}>
            <AlarmClock aria-hidden="true" className={lead} />Snooze</WriteButton>
          <WriteButton tip="Close it with no answer. You can undo this." className={quiet} disabled={saving} onClick={() => { sent?.(); void setAside(host, card, { action: "drop" }); }}>
            <Trash2 aria-hidden="true" className={lead} />Drop question</WriteButton>
        </>}
        {cancel && <button type="button" className={quiet} disabled={saving} onClick={cancel}>Keep the old answer</button>}
        <span className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1 whitespace-nowrap">
          {card.via && !change && <Tooltip text="Keep this answer here and send several in one message."><button type="button" className={quiet} disabled={saving} onClick={hold}>
            <Layers aria-hidden="true" className={lead} />Queue answer</button></Tooltip>}
          <WriteButton tip={missing ?? (chosen ? chosen.option + ". " : "") + (where ?? "Saves it on your board and tells the thread.")}
            data-askerdo-send="" aria-disabled={!!missing || undefined} disabled={saving} className={strong + (missing ? " opacity-60" : "")} onClick={() => send()}>
              <Send aria-hidden="true" className="size-3 shrink-0" />{saving ? "Saving" : change ? "Save the change" : free(card) ? "Send answer" : pick ? "Send " + pick : "Pick an answer"}</WriteButton>
        </span>
      </>}
      {(away || where) && !(menu && !away) && <p data-askerdo-card-away={away ? "" : undefined} className={"basis-full px-1 text-end text-[length:var(--ask-note,0.75rem)] " + (away ? amber : muted)}>{away ? "The board is away. What you pick or write stays here until it is back." : where}</p>}
    </footer>
  </article>;
}

// A question that has its answer, or was put aside: what was said, where it went, and the ways back.
function Settled({ id, name, kind, place, ask, tone = success, icon: Icon, title, choice, note, detail, warn, unsent, actions, close, fold, bare }: {
  id: string; name: string; kind: AskCard["kind"]; place: Place; ask?: string | undefined; tone?: string; icon: LucideIcon; title: string;
  choice?: string | undefined; note?: string | undefined; detail?: string | undefined; warn?: boolean; unsent?: ReactNode; actions?: ReactNode; close?: ReactNode; fold?: ReactNode; bare?: boolean | undefined;
}) {
  return <article tabIndex={-1} data-askerdo-board-question={id} data-askerdo-settled="" aria-label={name + ". " + title} className={frame + touch + " border-border"}>
    <div className="space-y-2 p-3.5">
      <Header id={id} name={name} kind={kind} place={place} close={close} bare={bare} />
      {ask && <p className={"line-clamp-3 whitespace-pre-wrap " + muted}><Words>{ask}</Words></p>}
      <div className="flex min-w-0 items-start gap-2">
        <Icon aria-hidden="true" className={"mt-0.5 size-4 shrink-0 " + tone} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="font-semibold">{title}{choice && <bdi> {choice}</bdi>}</p>
          {note && <p className="whitespace-pre-wrap"><Words>{note}</Words></p>}
          {detail && <p role="status" className={small + (warn ? amber : muted)}>{detail}</p>}
        </div>
      </div>
      {unsent}
      {actions && <div className="flex flex-wrap items-center gap-1 ps-4">{actions}</div>}
      {fold}
    </div>
  </article>;
}

// Nobody knows whether the board has the last press, so the user can have it read again.
function ReadAgain({ outcome }: { outcome: Outcome | undefined }) {
  return outcome?.check && <button type="button" data-askerdo-check="" className={quiet + " text-foreground"} onClick={() => void outcome.check!()}><RefreshCw aria-hidden="true" className="size-3.5" />Read again</button>;
}

// One question in whatever state it is in. Undefined states draw the children, which is the reply's own text.
export function QuestionSlot({ desk, id, place, close, sent, mark, fold, bare, children }: {
  desk: Desk; id: string; place: Place; close?: ReactNode; sent?: (() => void) | undefined; mark?: ReactNode; fold?: ReactNode; bare?: boolean; children?: ReactNode;
}) {
  const state = useDeskState(desk), { host } = desk;
  const slot = slotOf(desk, state, id);
  const [editing, edit] = useState<AskCard>();
  const [status, say] = useState("");
  const box = useRef<HTMLDivElement>(null), inside = useRef(false);
  const own = state.outcomes.get(id);
  const changing = editing && !(own?.state === "saved" && own.receipt === editing.receipt) ? editing : undefined;
  const face = slot && slot.at + (changing ? "/change" : "") + (slot.at === "saving" ? slot.outcome.state : "");
  // A press replaces the card under the user's focus. Keep the keyboard where the question was.
  useLayoutEffect(() => {
    const el = box.current;
    if (inside.current && el && el.ownerDocument.activeElement === el.ownerDocument.body)
      el.querySelector<HTMLElement>("[data-askerdo-board-question]")?.focus({ preventScroll: true });
  }, [face]);
  if (!slot) return children;
  const same = { desk, id, place, close, fold, bare };
  function body() {
    if (changing) return <QuestionCard {...same} card={changing} change cancel={() => { host.store.forget(changing.receipt); edit(undefined); }}
      outcome={own?.receipt === changing.receipt ? own : undefined} mark={mark} />;
    if (slot!.at === "open") {
      const { card, outcome } = slot!, whole = <QuestionCard {...same} key={card.receipt} card={card} outcome={outcome} sent={sent} mark={mark} />;
      // Beside T3's own box the card folds, so one question is not asked twice. Its press still answers both.
      return desk.boxed && card.mine && place !== "panel" ? <Boxed card={card}>{whole}</Boxed> : whole;
    }
    if (slot!.at === "asleep") { const { row } = slot!; return <Settled {...same} name={row.name} kind={row.kind ?? "general"} ask={row.ask} tone={muted} icon={Moon} title="Asleep" detail={status || row.wakes}
      actions={<WriteButton className={quiet} onClick={() => void wake(desk, row).then(say)}><AlarmClock aria-hidden="true" className="size-3.5" />Wake it now</WriteButton>} />; }
    if (slot!.at === "dropped" && slot!.row.takenBack) { const { row, client } = slot!, { reason, stands, noGo } = row.takenBack!; return <Settled {...same} name={row.name} kind={row.kind ?? "general"} ask={row.ask} tone={muted} icon={Undo2} title={noGo ? "Closed by the thread, no go given" : "Taken back"} note={reason}
      detail={status || (stands ? stands.id + (stands.name ? " (" + stands.name + ")" : "") + " stands in its place." : "The thread that asked it closed it, so nothing waits on it now.")}
      actions={<WriteButton className={quiet} onClick={() => void reopenDropped(desk, client, row).then(say)}><CornerUpLeft aria-hidden="true" className="size-3.5" />Bring it back</WriteButton>} />; }
    if (slot!.at === "dropped") { const { row, client } = slot!; return <Settled {...same} name={row.name} kind={row.kind ?? "general"} ask={row.ask} tone={muted} icon={Trash2} title="Dropped" detail={status || "It is closed with no answer."}
      actions={<WriteButton className={quiet} onClick={() => void reopenDropped(desk, client, row).then(say)}><Undo2 aria-hidden="true" className="size-3.5" />Undo</WriteButton>} />; }
    if (slot!.at === "answered") {
      const { row, client, outcome, beaten } = slot!, option = row.options.find(o => o.type === row.pick), way = outcome && deliveryOf(outcome, host);
      // Another device answered while the user was still writing here.
      const left = unsaidNote(state, row);
      const reopen = (words?: string) => {
        const card = answeredCard(row, client);
        // A change begun before a reload goes on where it was.
        if (words !== undefined) host.store.edit(card, { pick: row.pick ?? undefined, note: words });
        else if (!state.drafts.has(card.receipt)) host.store.begin(card, { pick: row.pick ?? undefined, note: row.note });
        edit(card);
      };
      const draft = outcome?.draft ?? (way?.draft && outcome?.message ? { text: outcome.message.text, prefix: outcome.message.text.split("\n", 1)[0]! } : undefined);
      const travels = way?.detail ?? outcome?.detail ?? (row.untold ? waitsFor(undefined) : row.how && given[row.how]);
      return <Settled {...same} name={row.name} kind={row.kind} ask={row.ask} icon={CircleCheck} title={(row.amended ? "Changed to" : "You answered") + (row.pick ? " " + row.pick + "." : "")} choice={option?.option}
        note={row.note} detail={status || beaten || travels}
        unsent={left && <Unsent why="What you wrote here was not saved." words={left[1].note} way="Change the answer with it" drop={() => host.store.forget(left[0])} use={() => { reopen(left[1].note); host.store.forget(left[0]); }} />} warn={!!beaten || !!draft || outcome?.state === "problem"}
        actions={<>
          <ReadAgain outcome={outcome} />
          {way?.now && <button type="button" data-askerdo-send-now="" className={quiet} onClick={() => void way.now!.send().then(say)}><Send aria-hidden="true" className="size-3.5" />{way.now.label}</button>}
          {draft && host.draft && <button type="button" className={quiet} onClick={() => say(host.draft!(draft.text, draft.prefix))}><CornerUpLeft aria-hidden="true" className="size-3.5" />Put it in the message box</button>}
          <Tooltip text="Pick another answer or reword your note."><button type="button" className={quiet} onClick={() => reopen()}><PencilLine aria-hidden="true" className="size-3.5" />Change</button></Tooltip></>} />;
    }
    const { outcome } = slot!, { card, did, undo } = outcome, way = deliveryOf(outcome, host);
    const aside = did === "snooze" || did === "drop", trouble = outcome.state === "problem", saving = outcome.state === "saving";
    return <Settled {...same} name={card.name} kind={card.kind} ask={card.ask}
      icon={trouble ? TriangleAlert : saving ? Hourglass : did === "snooze" ? Moon : did === "drop" ? Trash2 : CircleCheck}
      tone={trouble ? amber : aside || saving ? muted : success} warn={trouble}
      title={saving ? "Saving" : trouble ? "Not confirmed" : did === "snooze" ? "Asleep" : did === "drop" ? "Dropped" : (did === "change" ? "Changed to" : "You answered") + (outcome.pick ? " " + outcome.pick + "." : "")}
      choice={aside || saving ? undefined : outcome.choice} note={aside ? undefined : outcome.note} detail={status || (way?.detail ?? outcome.detail)}
      actions={outcome.check ? <ReadAgain outcome={outcome} /> : undo && outcome.state === "saved" && <WriteButton className={quiet} onClick={() => void takeBack(host, outcome)}><Undo2 aria-hidden="true" className="size-3.5" />{undo.action === "wake" ? "Wake it now" : "Undo"}</WriteButton>} />;
  }
  return <div ref={box} className={place === "panel" ? "min-w-0" : chatText + "min-w-0"} onClick={event => event.stopPropagation()} onFocus={() => { inside.current = true; }}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) inside.current = false; }}><DeskAway away={desk.away}>{body()}</DeskAway></div>;
}

const given = { typed: "You typed it in a message.", pressed: "You pressed it on its card.", recorded: "You gave it outside this card." };
// A lost reply to a press on a question put aside: what the board says now, in one line.
async function afterLost(client: ProjectClient | undefined, id: string) {
  const stands = client && await standingOf(client, id);
  return !stands ? "The board cannot be read now. This card shows what stands as soon as it can." : stands.is === "open" ? "It is open again." : "It did not reach the board, so nothing changed. Try again.";
}
async function reopenDropped({ host }: Desk, client: ProjectClient, row: Desk["dropped"][number]) {
  try {
    const reply = await client.restore(row);
    return reply.status === "saved" ? "Open again." : reply.status === "refused" ? reply.why : "It changed first. Read it again.";
  } catch { return afterLost(client, row.id); }
  finally { void host.refresh().catch(() => {}); }
}

function Boxed({ card, children }: { card: AskCard; children: ReactNode }) {
  return <details data-askerdo-boxed={card.id} className={"group/boxed " + frame + "border-border"}>
    <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl p-3 hover:bg-foreground/4 focus-visible:outline-2 focus-visible:outline-ring text-[length:var(--ask-small,0.75rem)] [&::-webkit-details-marker]:hidden">
      <MessageCircleQuestion aria-hidden="true" className={"size-4 shrink-0 " + violet} />
      <span className="min-w-0 flex-1"><bdi className="font-semibold">{card.name}</bdi> <RecordNumber within id={card.id} look={number} />
        <span className={"block " + muted}>T3's question box is open. Answer there, or on this card.</span></span>
      <span className={"flex shrink-0 items-center gap-1 rounded-md border border-foreground/15 py-1 ps-2.5 pe-1.5 font-medium"}><span className="group-open/boxed:hidden">Open</span><span className="hidden group-open/boxed:inline">Close</span>
        <ChevronRight aria-hidden="true" className="size-3.5 group-open/boxed:rotate-90 motion-safe:transition-transform" /></span></summary>
    {children}</details>;
}

async function wake({ host, client }: Desk, row: Desk["asleep"][number]) {
  try { return await row.wake() || "Awake again."; }
  catch { return afterLost(client, row.id); }
  finally { void host.refresh().catch(() => {}); }
}

// Every answer the user queued, in one place, with the one press that sends them.
export function HeldBar({ desk }: { desk: Desk }) {
  const state = useDeskState(desk);
  const cards = state.held.flatMap(receipt => desk.cards.find(card => card.receipt === receipt) ?? []);
  if (!cards.length) return null;
  return <section aria-label="Queued answers" data-askerdo-held={cards.length} className={"sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-sky-500/40 bg-card px-3 py-2 shadow-sm " + touch}>
    <Layers aria-hidden="true" className={"size-4 shrink-0 " + sky.ink} />
    <div className="min-w-32 flex-1 text-[length:var(--ask-small,0.75rem)]"><p className="font-semibold">{cards.length === 1 ? "1 answer queued" : cards.length + " answers queued"}</p>
      <ul className={muted}>{cards.map(card => <li key={card.receipt} className="flex min-w-0 gap-1.5"><span className="shrink-0 font-mono">{token(card.id, state.drafts.get(card.receipt)?.pick ?? "")}</span>
        <bdi className="min-w-0 truncate">{card.name}</bdi></li>)}</ul></div>
    <DeskAway away={desk.away}><WriteButton className={strong} onClick={() => void sendAnswers(desk.host, cards)}><Send aria-hidden="true" className="size-3" />{cards.length === 1 ? "Send" : "Send together"}</WriteButton></DeskAway>
  </section>;
}

// The question that holds up this chat, above the message box, until it is answered or left in the panel.
export function ComposerQuestion({ desk, skip, otherwise }: { desk: Desk; skip: ReadonlySet<string>; otherwise?: ReactNode }) {
  const state = useDeskState(desk);
  const [last, keep] = useState<string>();
  const card = desk.cards.find(row => row.mine && row.blocking && !skip.has(row.id) && !state.hidden.has(row.receipt) && state.outcomes.get(row.id)?.state !== "saved");
  // What became of the last answer stays until the thread has it, then makes room.
  const kept = last ? state.outcomes.get(last) : undefined;
  // One saved with no message of its own is over once the board lists it and nothing is left to tell.
  const stands = last && desk.answered.find(row => row.id === last), over = kept?.state === "saved" && (kept.message ?
    desk.host.delivery?.fate?.(kept.message.operation)?.status === "received" : !!stands && !stands.untold);
  // Words started here stay in sight when another device answers the question under them.
  const [front, stand] = useState<string>();
  const row = desk.answered.find(row => row.id === front), left = row && !state.hidden.has(row.id) && unsaidNote(state, row) ? row.id : undefined;
  if (!left && card?.id !== front) stand(card?.id);
  const id = kept && !over ? last : left ?? card?.id;
  const { store } = desk.host, waiting = id === last || id === left ? undefined : id;
  useLayoutEffect(() => { store.raise(waiting); return () => store.raise(undefined); }, [store, waiting]);
  if (!id) return otherwise;
  const leave = () => {
    if (id === last) { keep(undefined); return; }
    if (id === left) { store.hide(id); return; }
    if (card) desk.host.store.hide(card.receipt);
  };
  const tip = id === last || id === left ? "Put this away" : "Leave it in the panel. The question stays open.";
  return <section aria-label="Question for you" data-askerdo-board-prompt="" className="chat-content-lane py-2">
    <QuestionSlot key={id} desk={desk} id={id} place="composer" sent={() => keep(id)}
      close={<Tooltip text={tip}><button type="button" aria-label={tip} onClick={leave} className={pressable + " -me-1 grid size-6 shrink-0 place-items-center " + muted}><X aria-hidden="true" className="size-3.5" /></button></Tooltip>} />
  </section>;
}
