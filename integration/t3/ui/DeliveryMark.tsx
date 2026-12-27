import { Activity, Ban, Check, CheckCheck, Clock3, OctagonAlert, Send } from "lucide-react";
import { useState } from "react";
import type { Delivery } from "./delivery";
import type { ReplyTrace } from "./replyTrail";
import { amber, sky, success } from "./palette";

const receipt = {
  queued: ["Queued", Clock3, sky.ink],
  joining: ["Not read yet", Clock3, sky.ink],
  running: ["Turn started", Activity, sky.ink],
  replied: ["Assistant replied", CheckCheck, success],
  completed: ["Turn ended", Check, "text-muted-foreground"],
  cancelled: ["Cancelled", Ban, amber],
  rolled_back: ["Rolled back", Ban, amber],
  failed: ["Turn failed", OctagonAlert, amber],
  interrupted: ["Interrupted", OctagonAlert, amber],
} as const;

export function DeliveryMark({ status }: Pick<ReplyTrace, "status">) {
  const [label, Icon, tone] = receipt[status];
  return <span data-askerdo-turn-status={status} className={"inline-flex items-center gap-1 text-xs font-medium " + tone}>
    <Icon aria-hidden="true" className="size-3.5 shrink-0" />{label}
  </span>;
}

// The press that sends a waiting message at once.
export function SendNow({ now, id }: { now: NonNullable<Delivery["now"]>; id: string }) {
  const [problem, say] = useState("");
  return <>
    <button type="button" data-askerdo-send-now="" className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 font-medium hover:bg-foreground/5 focus-visible:outline-2"
      onClick={() => void now.send(id).catch(() => false).then(sent => say(sent ? "" : "T3 did not send it. Look at T3's queue."))}>
      <Send aria-hidden="true" className="size-3.5" />{now.stops ? "Stop this turn and send it now" : "Send it now"}</button>
    {problem && <p role="status" className={amber}>{problem}</p>}
  </>;
}

// An answer the thread asked for in chat, while T3 has it and the thread has not read it.
export function UnseenReply({ names, joining, id, now }: { names: readonly string[]; joining: boolean; id: string; now: Delivery["now"] }) {
  const one = names.length === 1;
  return <section role="status" data-askerdo-unseen={joining ? "joining" : "queued"} className="flex items-start gap-2 rounded-xl border border-border bg-card p-3 text-xs">
    <Clock3 aria-hidden="true" className={"mt-0.5 size-4 shrink-0 " + sky.ink} />
    <div className="min-w-0 space-y-1.5">
      <p className="font-medium">{one ? "Your answer to " : "Your answers to "}<bdi className="[overflow-wrap:anywhere]">{names.join(", ")}</bdi></p>
      <p className="text-muted-foreground">The thread has not seen {one ? "it" : "them"} yet. {joining ? "It reads " + (one ? "it" : "them") + " at its next step." :
        (one ? "It waits" : "They wait") + " in T3's queue."}</p>
      {!joining && now && <SendNow now={now} id={id} />}
    </div>
  </section>;
}
