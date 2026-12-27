import { ChevronRight, CornerUpRight, Database, MessageSquareReply, MessageSquareText, RefreshCw } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { DeliveryMark } from "./DeliveryMark";
import { rememberPanelFold } from "./folds";
import { Tooltip } from "./HoverCard";
import { amber, sky, violet } from "./palette";
import type { ReplyTrace } from "./replyTrail";
import { muted, pressable } from "./styles";
import type { WorkspaceDock } from "./useDock";

function AnswerTurn({ entry }: { entry: ReplyTrace }) {
  const [state, update] = useState<"idle" | "moving" | "missing">("idle");
  const live = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const label = "Turn " + entry.ordinal;
  const { show } = entry;
  if (!show) return <span className={"text-xs tabular-nums " + muted}>{label}</span>;
  async function reveal(trigger: HTMLButtonElement) {
    if (pending.current || !show || !trigger.isConnected) return;
    pending.current = true;
    update("moving");
    try {
      const found = await show(trigger);
      if (live.current === trigger) update(found ? "idle" : "missing");
    } catch {
      if (live.current === trigger) update("missing");
    } finally { pending.current = false; }
  }
  return <>
    <Tooltip text="Show the answer you sent in this turn. Your draft stays here.">
      <button type="button" ref={live} aria-label={"Show reply in the thread, turn " + entry.ordinal}
        aria-disabled={state === "moving"} className={pressable + " -ms-1 inline-flex min-h-6 items-center gap-1 px-1 text-xs font-medium tabular-nums " + sky.ink}
        onClick={event => { if (event.isTrusted) void reveal(event.currentTarget); }}>
        <span>{label}</span>{state === "moving" ? <RefreshCw aria-hidden="true" className="size-3 motion-safe:animate-spin" /> :
          <CornerUpRight aria-hidden="true" className="size-3" />}
      </button>
    </Tooltip>
    <span role="status" className={"block text-xs " + amber}>
      {state === "missing" && "Couldn’t show that turn. Check the loaded thread history."}
    </span>
  </>;
}

export function ReplyHistory({ replies, request, scope }: {
  replies: readonly ReplyTrace[]; request: WorkspaceDock["sessionRequest"]; scope: string | undefined;
}) {
  const root = useRef<HTMLDetailsElement>(null);
  const remember = rememberPanelFold(scope, "replies");
  const attach = useCallback((node: HTMLDetailsElement | null) => { root.current = node; remember(node); }, [remember]);
  useLayoutEffect(() => {
    const section = root.current;
    if (request?.section !== "replies" || !section) return;
    section.open = true;
    section.querySelector("summary")?.focus({ preventScroll: true });
    section.scrollIntoView({ block: "nearest" });
  }, [request]);
  const latest = replies[0];
  if (!latest) return null;
  return <details ref={attach} data-askerdo-replies="" data-askerdo-fold-paused={scope ? undefined : ""} className="group/replies rounded-xl border border-border bg-card text-xs">
    <summary className={"flex min-h-10 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 rounded-xl p-3 [&::-webkit-details-marker]:hidden " + pressable}>
      <MessageSquareReply aria-hidden="true" className={"size-4 shrink-0 " + violet} />
      <span className="me-auto font-medium">AskerDo replies</span>
      <span className="sr-only">Latest</span>
      <DeliveryMark status={latest.status} />
      <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 group-open/replies:rotate-90 motion-safe:transition-transform" />
    </summary>
    <ol className="mx-3 divide-y divide-border border-t border-border" aria-label="AskerDo reply history">
      {replies.map((entry, at) => {
        const board = entry.kind === "board";
        const Icon = board ? Database : MessageSquareText;
        const label = entry.edited ? "Edited message" : board ? "Board answer" : entry.kind === "group" ? entry.count + " answers in the thread" : "Answer in the thread";
        return <li key={entry.ordinal + "/" + (replies.length - at)} data-askerdo-reply-kind={entry.kind} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2">
          <span className="me-auto flex min-w-0 items-center gap-2">
            <Icon className={"size-3.5 shrink-0 " + muted} aria-hidden="true" />
            <span className="min-w-0">
              <span className="block font-medium">{label}{entry.label && <> · <bdi>{entry.label}</bdi></>}</span>
              <AnswerTurn entry={entry} />
              {entry.waiting && <span data-askerdo-queue-owner="" className={"block text-xs [overflow-wrap:anywhere] " + muted}>
                {entry.waiting.held ? "Paused with " : "Queued with "}<bdi>{entry.waiting.provider}</bdi>
                {". Uses the thread’s provider when the turn starts."}
              </span>}
              {entry.route && <span data-askerdo-reply-route="" className={"block text-xs [overflow-wrap:anywhere] " + muted}>
                Queued with <bdi>{entry.route.from}</bdi>
                {" · "}{entry.status === "running" ? "Running on" : "Ran on"} <bdi className={sky.ink}>
                  {entry.route.from === entry.route.to ? "another provider with the same name" : entry.route.to}
                </bdi>
              </span>}
            </span>
          </span>
          <DeliveryMark status={entry.status} />
        </li>;
      })}
    </ol>
    <p className={"px-3 pb-3 text-xs " + muted}>
      Up to eight replies from this provider session, including answers queued before a switch. Board-only saves stay in Questions.
      {" "}An assistant reply shows a response on that turn. Check the thread for what it addressed.
    </p>
  </details>;
}
