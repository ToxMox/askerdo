import { createContext, Fragment, use, useMemo, type JSXElementConstructor, type ReactNode } from "react";
import { Check, ChevronRight, CircleCheck, MessageSquareReply, Star, TriangleAlert } from "lucide-react";
import type { AnswerRows } from "./answered";
import { AskedHere } from "./AskedResults";
import { marks } from "./artwork";
import { amber, recommended, sky, success, violet } from "./palette";
import { DeliveryMark } from "./DeliveryMark";
import type { TypedAnswer } from "./project";
import { RecordNumber } from "./RecordLink";
import { QuestionSlot, useDeskState } from "./QuestionCard";
import { slotOf, type Desk } from "./questionDesk";
import { toldBlocks } from "./toldBlock";

type Answer = NonNullable<ReturnType<AnswerRows["get"]>>;
type Part = Extract<Answer, { role: "user" }>["parts"][number];
type Target = { route: string; id: string; run: unknown; source: unknown; text: string; native: boolean };
const Context = createContext<{ route: string; rows: AnswerRows } | null>(null);
const DeskContext = createContext<{ route: string; desk: Desk } | null>(null);

export function TimelineAnswers({ route, rows, desk, children }: {
  route: string; rows: AnswerRows | undefined; desk?: Desk | undefined; children: ReactNode;
}) {
  const value = useMemo(() => rows ? { route, rows } : null, [route, rows]);
  const questions = useMemo(() => desk ? { route, desk } : null, [route, desk]);
  return <Context.Provider value={value}><DeskContext.Provider value={questions}>{children}</DeskContext.Provider></Context.Provider>;
}

// LegendList recycles a row independently of the selected conversation.
// Check both the row's route and its stored source again at render time.
function useEntry(target: Target) {
  const context = use(Context);
  if (!context || target.native || context.route !== target.route) return;
  const value = context.rows.get(target.id);
  if (value && value.source === target.source && value.runId === target.run && value.text === target.text) return value;
}

const summary = "group/toggle flex w-fit max-w-full cursor-pointer list-none items-center gap-1 rounded text-xs font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden ";
const wrap = "min-w-0 max-w-full whitespace-normal [overflow-wrap:anywhere]";
const muted = "text-muted-foreground";
const chosen = "bg-[#7521e4] text-white";

function Arrow() {
  return <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 group-open/item:rotate-90 motion-safe:transition-transform" />;
}

function Decision({ part }: { part: Part }) {
  return <div className="min-w-0 space-y-1">
    {part.choice && <div className="flex min-w-0 items-start gap-2">
      <span className={"mt-px inline-grid size-5 shrink-0 place-items-center rounded-md text-xs font-semibold " + chosen}>{part.pick}</span>
      <bdi className="min-w-0 font-semibold">{part.choice}</bdi>
    </div>}
    {part.note && <p className="whitespace-pre-wrap text-sm leading-5"><bdi>{part.note}</bdi></p>}
  </div>;
}

function Options({ part }: { part: Part }) {
  const proposal = part.question;
  if (!proposal) return null;
  return <div className="mt-2 space-y-2 text-sm leading-5">
    {proposal.because && <p className={muted}><bdi>{proposal.because}</bdi></p>}
    {proposal.review?.where && <p><bdi>{proposal.review.where}</bdi></p>}
    {proposal.review?.steps.map((step, index) => <div key={index}>
      <bdi>{index + 1}. {step.text}</bdi>
      {step.oneWay && <span className={amber}> · Can't be undone</span>}
      {step.note && <p className={muted}><bdi>{step.note}</bdi></p>}
    </div>)}
    {proposal.options.map(option => <div key={option.type} className={"flex items-start gap-2 rounded-lg border p-2.5 " +
        (option.type === part.pick ? "border-[#9630ff] bg-[#8f27ff]/8 dark:bg-[#8f27ff]/15" : option.type === proposal.pick ? recommended : "border-border")}>
      <span className={"inline-grid size-5 shrink-0 place-items-center rounded-md text-xs font-medium " +
        (option.type === part.pick ? chosen : "bg-muted " + muted)}>{option.type}</span>
      <div className="min-w-0">
        <bdi className="font-medium">{option.option}</bdi>
        {option.type === part.pick && <Check aria-label="Your choice" className={"ms-1 inline size-3.5 " + violet} />}
        {option.type === proposal.pick && <span className={"ms-1.5 inline-flex items-center gap-1 text-xs font-medium " + sky.ink}><Star aria-hidden="true" className="size-3 fill-current" />Recommended</span>}
        {option.then && <p className={muted}><bdi>{option.then}</bdi></p>}
        {option.catch && <p className={amber}><bdi>{option.catch}</bdi></p>}
      </div>
    </div>)}
  </div>;
}

type Block = ReturnType<typeof toldBlocks>[number];
// A question told in this reply, as its card. Without the board the reply's own text stays.
function Told({ desk, block, text, render }: { desk: Desk; block: Block; text: string; render: (text: string) => ReactNode }) {
  const known = slotOf(desk, useDeskState(desk), block.id);
  if (!known) return render(text);
  return <div className="my-3 max-w-3xl"><QuestionSlot desk={desk} id={block.id} place="chat" fold={
    <details className="group/item text-sm">
      <summary className={summary + muted}><Arrow />As written in the reply</summary>
      <div className="mt-2 border-s-2 border-border ps-3">{render(text)}</div>
    </details>} /></div>;
}
function Questions({ route, text, blocks, render }: { route: string; text: string; blocks: Block[]; render: (text: string) => ReactNode }) {
  const context = use(DeskContext);
  if (!context || context.route !== route) return render(text);
  const parts: ReactNode[] = [];
  let at = 0;
  const words = (to: number) => { const part = text.slice(at, to); if (part.trim()) parts.push(<Fragment key={at}>{render(part)}</Fragment>); };
  for (const block of blocks) {
    words(block.from);
    parts.push(<Told key={block.id + block.from} desk={context.desk} block={block} text={text.slice(block.from, block.to)} render={render} />);
    at = block.to;
  }
  words(text.length);
  return parts;
}

function Asked({ route, id }: { route: string; id: string }) {
  const context = use(DeskContext);
  return context?.route === route ? <AskedHere desk={context.desk} id={id} /> : null;
}
// A row of T3's timeline, and what it draws its text with. T3 keeps the row's key, height, original text and actions.
type Row = {
  ctx: { routeThreadKey: string; findActive: boolean };
  row: { message: { id: string; runId?: unknown; text: string; streaming?: boolean | undefined }; projectedItem?: { item: { id: unknown } } | undefined };
};
type Drawn<P> = Row & { as: JSXElementConstructor<P> } & NoInfer<P>;
const targetOf = ({ ctx, row }: Row, text: string): Target => ({ route: ctx.routeThreadKey, id: row.message.id, run: row.message.runId,
  source: row.projectedItem?.item.id, text, native: ctx.findActive || !!row.message.streaming });

export function AnsweredQuestion<P extends { text: string }>({ as, ctx, row, ...props }: Drawn<P>) {
  const Text = as as JSXElementConstructor<{ text: string }>, rest = props as unknown as { text: string }, target = targetOf({ ctx, row }, rest.text);
  return <><Reply {...target} render={text => <Text {...rest} text={text} />} />{!target.native && <Asked route={target.route} id={target.id} />}</>;
}
function Reply(props: Target & { render: (text: string) => ReactNode }) {
  const answer = useEntry(props);
  const blocks = useMemo(() => props.native ? [] : toldBlocks(props.text), [props.native, props.text]);
  if (blocks.length) return <Questions route={props.route} text={props.text} blocks={blocks} render={props.render} />;
  if (answer?.role !== "assistant" || !answer.part.question) return props.render(props.text);
  const { before, after, part, status } = answer;
  return <>
    {before.trim() && props.render(before)}
    <article data-askerdo-answered="" aria-label={"Answered question · " + part.name}
      className={"my-3 max-w-2xl space-y-3 rounded-xl border border-border bg-card p-4 text-sm leading-5 text-foreground " + wrap}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <span className={"flex min-w-0 items-center gap-2 text-xs font-semibold " + violet}>
          <img src={marks.quiet} width={18} height={18} alt="" className="shrink-0" />
          <bdi>{part.number && <><RecordNumber id={part.number} look="text-xs" />{" · "}</>}{part.name}</bdi>
        </span>
        {status === "saved" || status === "amended" ?
          <span className={"text-xs " + sky.ink}>{status === "amended" ? "Changed on board" : "Saved on board"}</span> :
          <DeliveryMark status={status} />}
      </div>
      <p className="font-medium"><bdi>{answer.part.question.ask}</bdi></p>
      <div className="space-y-1.5 rounded-lg bg-[#8f27ff]/[0.07] px-3 py-2.5">
        <p className={"text-xs font-medium " + violet}>Your answer</p>
        <Decision part={part} />
      </div>
      <details key={answer.receipt} className="group/item" onClick={event => event.stopPropagation()}>
        <summary className={summary + violet}><Arrow />All {answer.part.question.options.length} options</summary>
        <Options part={part} />
      </details>
    </article>
    {after.trim() && props.render(after)}
  </>;
}

const outcomes: Record<TypedAnswer["state"], (row: TypedAnswer) => string> = {
  saved: () => "saved",
  already: () => "was already your answer",
  taken: ({ stands }) => "not saved. " + (stands ? stands + " was saved first and stands" : "Another answer was saved first and stands"),
  changed: () => "not saved. The question changed before your answer arrived. Read it again",
  unclear: ({ why, token }) => why === "two" ? "not saved, because the message had two answers for it. Send just the one you want" :
    "not saved, because the message " + (why === "mention" ? "had other words" : "asked something") + ". Send just " + token + " to answer",
  missing: () => "not saved. No open question here has that number",
  "missing-option": () => "not saved. That question has no such answer",
  "needs-words": () => "not saved. Say what is wrong, in the same message",
  unconfirmed: () => "not confirmed. Check the question before you send it again",
};
// What the board did with each answer typed in this message.
function Receipts({ route, id }: { route: string; id: string }) {
  const context = use(DeskContext);
  const rows = context?.route === route ? context.desk.typed.filter(row => row.message === id) : [];
  if (!rows.length) return null;
  return <ul data-askerdo-typed="" aria-label="Answers in this message" className="mt-2 space-y-0.5 border-t border-current/10 pt-1.5 text-xs">
    {rows.map((row, i) => {
      const good = row.state === "saved" || row.state === "already", Icon = good ? CircleCheck : TriangleAlert;
      return <li key={i} className="flex min-w-0 items-start gap-1.5"><Icon aria-hidden="true" className={"mt-0.5 size-3.5 shrink-0 " + (good ? success : amber)} />
        <span className="min-w-0"><b className="font-semibold">{row.token}</b> {row.name && <bdi className={muted}>{row.name}: </bdi>}{outcomes[row.state](row)}</span></li>;
    })}
  </ul>;
}

export function ReplyBubble<P extends { text: string }>({ as, ctx, row, ...props }: Drawn<P>) {
  const Text = as as JSXElementConstructor<{ text: string }>, rest = props as unknown as { text: string }, target = targetOf({ ctx, row }, rest.text);
  return <Bubble {...target} native={target.native || rest.text !== row.message.text}><Text {...rest} /></Bubble>;
}
function Bubble(props: Target & { children: ReactNode }) {
  const answer = useEntry(props);
  if (answer?.role !== "user") return <>{props.children}{!props.native && <Receipts route={props.route} id={props.id} />}</>;
  return <div key={props.id} data-askerdo-reply-bubble="" className={"space-y-2 text-sm leading-5 " + wrap}>
    {answer.parts.map((part, index) => <div key={index} className="space-y-1.5 border-t border-current/10 pt-2 first:border-0 first:pt-0">
      <p className={"flex min-w-0 items-center gap-1.5 text-xs font-medium " + violet}>
        <MessageSquareReply aria-hidden="true" className="size-3.5 shrink-0" />
        <bdi>{part.number && <><RecordNumber id={part.number} look="text-xs" />{" · "}</>}{part.name}</bdi>
      </p>
      {part.board && <p className={"text-xs " + muted}>{part.board}</p>}
      {part.ask && <p className="font-medium"><bdi>{part.ask}</bdi></p>}
      {part.amended && <p data-askerdo-reply-changed="" className={"text-xs font-medium " + sky.ink}>Changed answer</p>}
      <Decision part={part} />
    </div>)}
    <details className="group/item">
      <summary className={summary + muted}><Arrow />Reply details</summary>
      <div className="mt-2 space-y-3">
        <DeliveryMark status={answer.status} />
        {answer.parts.map((part, index) => part.question && <div key={index}>
          {answer.parts.length > 1 && <p className="font-medium"><bdi>{part.name}</bdi></p>}
          <Options part={part} />
        </div>)}
        <div className="border-t border-current/10 pt-2">
          <p className={"mb-1 text-xs " + muted}>Original message</p>
          {props.children}
        </div>
      </div>
    </details>
  </div>;
}
