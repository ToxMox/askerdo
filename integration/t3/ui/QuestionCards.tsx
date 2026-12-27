import { ArrowRight, Clock3, Send } from "lucide-react";
import { useState } from "react";
import { useMinute } from "./t3Parts";
import { Fact, Sheet } from "./cardParts";
import type { Choice } from "./desktop";
import { duration } from "./format";
import { amber, primary } from "./palette";
import { focusRing, muted, pressable, rule } from "./styles";
import type { AnswerRow } from "./thread";

export type Ask = Pick<Choice, "name" | "blocking"> & Partial<Pick<Choice, "ask">> & { id?: string | undefined };

export function QuestionAge({ at }: { at: number | undefined }) {
  const now = useMinute();
  if (at == null || at > now + 60000) return null;
  const elapsed = now - at;
  return <span className="inline-flex items-center gap-1 text-[length:var(--ask-note,0.75rem)] tabular-nums text-muted-foreground">
    <Clock3 aria-hidden="true" className="size-3" />{elapsed < 60000 ? "Just asked" : duration(elapsed) + " ago"}
  </span>;
}

const some = (n: number, one: string) => n && (n === 1 ? "1 " + one : n + " " + one + "s");
// Your answers that wait in T3's queue. now: sends the first paused one, and T3 lets the rest follow.
export function PendingReplyCard({ queue, now, open }: { queue: import("./replyTrail").PendingReplies; open?: (() => void) | undefined;
  now?: { stops: boolean; send: (messageId: string) => Promise<boolean> } | undefined }) {
  const [said, say] = useState("");
  const [busy, wait] = useState(false);
  const { answers, edited, messages, held, provider, next } = queue;
  const what = [some(answers, "answer"), some(edited, "message") && some(edited, "message") + " you edited"].filter(Boolean).join(" and "), one = answers + edited === 1;
  async function send() {
    if (busy || !now || !next) return;
    wait(true);
    say(await now.send(next()).catch(() => false) ? "Sent." : "T3 did not send it. Look at T3's queue.");
    wait(false);
  }
  return <Sheet topic="Your replies" title={what + (one ? " waits" : " wait") + (held ? " to be sent" : " in T3's queue")} warn={!!held}>
    <p>{held ? "T3's queue is paused" + (held < messages ? " for " + held + " of " + messages + " messages" : "") + ". " + (one ? "It goes" : "They go") + " with your next message." :
      "The thread has not seen " + (one ? "it" : "them") + " yet. " + (one ? "It goes" : "They go") + " in when the current turn ends."}</p>
    <Fact label="Goes to">{provider}</Fact>
    {(open || (!!held && now && next)) && <div className="flex flex-wrap items-center gap-1.5">
      {!!held && now && next && <button type="button" data-askerdo-send-queue="" disabled={busy} onClick={() => void send()}
        className={"inline-flex h-7 items-center gap-1.5 rounded-md px-3 font-semibold disabled:opacity-60 " + focusRing + " " + primary}><Send aria-hidden="true" className="size-3" />{now.stops ? "Stop this turn and send now" : "Send now"}</button>}
      {open && <button type="button" onClick={open} className={pressable + " inline-flex h-7 items-center gap-1 px-2 font-medium"}>See them in Questions<ArrowRight aria-hidden="true" className="size-3" /></button>}
    </div>}
    {said && <p role="status" className={said === "Sent." ? muted : amber}>{said}</p>}
  </Sheet>;
}

export function ArrivalsCard({ rows }: { rows: readonly AnswerRow[] }) {
  return <Sheet topic="New answers" title={rows.length === 1 ? "An answer came in" : rows.length + " answers came in"} sub="Given outside this thread">
    {rows.slice(0, 4).map(row => <div key={row.id} className={rule}>
      <bdi className="line-clamp-1 font-medium">{row.name}</bdi>
      <p className={"line-clamp-2 " + muted}>{row.amended && "Changed to "}<bdi>{row.option || row.note}</bdi></p>
    </div>)}
    {rows.length > 4 && <p className={muted}>and {rows.length - 4} more</p>}
  </Sheet>;
}

// The open questions by name, the ones that hold up work first.
export function QuestionNames({ items }: { items: readonly Ask[] }) {
  const sorted = [...items].sort((a, b) => Number(b.blocking) - Number(a.blocking));
  return <div className={rule}>
    <p className={muted}>{items.length === 1 ? "1 question for you" : items.length + " questions for you"}</p>
    <ul className="space-y-1">{sorted.slice(0, 5).map((q, i) => <li key={i} className="flex items-baseline gap-2">
      <bdi className="min-w-0 flex-1 truncate font-medium">{q.name}</bdi>
      {q.blocking ? <span className={"shrink-0 text-[0.75rem] " + amber}>Holds up work</span> :
        q.id && <span className={"shrink-0 font-mono text-[0.75rem] " + muted}>{q.id}</span>}
    </li>)}</ul>
    {sorted.length > 5 && <p className={muted}>and {sorted.length - 5} more</p>}
  </div>;
}
