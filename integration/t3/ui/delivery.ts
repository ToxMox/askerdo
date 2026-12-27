import { useWindow } from "./t3Parts";
import { duplicateAnswer } from "./transcript.ts";
import { useLayoutEffect, useRef, useState } from "react";
import { groupReply, type ChatAnswer } from "./proposal";
import { cancelled, groupStates, operationState, pendingGroup, releaseGroup, replyAttempts, replyReceipt,
  reserveGroup, runState, unseenReplies, type replyEdits, type ReplyReceipt, type ReplyRun, type ReplyState, type Unseen } from "./chatMemory";
import type { Posted } from "./turnMessage";
export type { ReplyRun } from "./chatMemory";

export type ReplyHost = {
  blocked: string | null;
  working: boolean;
  // A message sent by the user releases T3 messages paused by Stop.
  held?: boolean;
  // T3 can put a message into the turn that runs now.
  steers?: boolean;
  // away: send it to this chat although another one is open now. answer: it joins the running turn whatever the
  // user's setting for sending while a thread works, since the thread asked for it. Everything else follows the setting.
  post: (id: string, text: string, away?: boolean, answer?: boolean) => Promise<Posted>;
  // Puts a waiting answer ahead of the ordinary messages in T3's queue.
  first?: (id: string) => Promise<unknown>;
  // Sends a waiting message at once: into the turn, as the next one, or by stopping the turn where nothing else can.
  now?: { stops: boolean; send: (id: string) => Promise<boolean> } | undefined;
  // This chat's own unsent words, whichever chat is open.
  draft?: () => string;
};
type Context = { prompt: string; answeringPendingUserInput: boolean; shownPendingApprovalIds: readonly unknown[] };
export type Only = { release?: boolean; idle?: boolean; pressed?: boolean; answer?: boolean };
type Result = { accepted: boolean; detail: string; messageId?: string };
export type Delivery = {
  blocked: string | null;
  // The same for an answer, which joins a running turn past a paused queue.
  closed: string | null;
  working: boolean;
  steers: boolean;
  now: { stops: boolean; send: (messageId: string) => Promise<boolean> } | undefined;
  // Only a send that may release the paused queue: blocked by the hold alone.
  releasable: boolean;
  state: (operation: string) => ReplyState | undefined;
  receipt?: (messageId: string, expected?: string) => ReplyReceipt;
  // What became of the last message sent for one operation.
  fate?: (operation: string) => { id: string; status: ReplyReceipt } | undefined;
  // The answers T3 has and the thread has not read yet.
  unseen?: (operations: readonly string[]) => Unseen[];
  retry?: (operation: string, text: string) => "same" | "changed" | "unknown" | undefined;
  // release: may release the paused queue. idle: refuse rather than queue behind work.
  // pressed: the user pressed it in this chat, so it goes there even after they left or hid the window.
  // answer: an answer to a question, new or changed.
  send: (operation: string, text: string, prefix: string, only?: Only) => Promise<Result>;
  together: (answers: readonly ChatAnswer[]) => Promise<Result>;
  group: { anchors: readonly string[]; sending: boolean; release: () => void } | undefined;
};

const changed = "The thread changed. Check it before sending.";
const holding = "T3's queue is paused.";
const uncertain = "T3 did not confirm the reply. Check the thread and its queue before retrying.";
const unavailable = "Could not reserve a reply receipt in this tab. Check the thread and its queue before trying again.";
const fail = (detail: string): Result => ({ accepted: false, detail });

type Target = { hash: string; host: ReplyHost; runs: readonly ReplyRun[]; context: () => Context | undefined };
export function useDelivery(hash: string | undefined, host: ReplyHost | undefined, runs: readonly ReplyRun[] = [],
  context: () => Context | undefined, edits?: ReturnType<typeof replyEdits>): Delivery | undefined {
  const { document } = useWindow();
  const [states, update] = useState(() => new Map<string, ReplyState>());
  const [attempts] = useState(replyAttempts);
  // Answers sent from here that T3 has not shown yet.
  const [answers] = useState(() => new Set<string>());
  const latest = useRef(states);
  const active = useRef<Target | null>(null);
  // Each chat as it was when last open, for a press that is still on its way.
  const [left] = useState(() => new Map<string, Target>());
  // Synchronous ownership covers the interval between two clicks and the
  // next React commit, even across separate single and grouped controls.
  function record(id: string, value?: ReplyState) {
    if (latest.current.get(id) === value) return;
    const next = new Map(latest.current);
    next.delete(id);
    if (value) next.set(id, value);
    for (const [key, state] of next) {
      if (next.size <= 64) break;
      if (state === "sent" || state === "queued") next.delete(key);
    }
    latest.current = next;
    update(next);
  }
  useLayoutEffect(() => {
    active.current = hash && host ? { hash, host, runs, context } : null;
    if (active.current) {
      left.delete(hash!);
      left.set(hash!, active.current);
      if (left.size > 8) left.delete(left.keys().next().value!);
    }
    return () => { active.current = null; };
  }, [hash, host, runs, context, left]);
  useLayoutEffect(() => {
    if (!hash) return;
    for (const run of runs) {
      const id = run.userMessageId;
      if (id && answers.has(id) && run.status !== "preparing") {
        answers.delete(id);
        if (run.status === "queued") void host?.first?.(id).catch(() => {});
      }
      if (id?.startsWith("askerdo:" + hash + ":") && (id.includes(":chat:") || id.includes(":group:")) &&
          attempts.check(id, "") !== "new") attempts.settle(id);
    }
    const receipt = pendingGroup(hash);
    if (!receipt) return;
    const run = runs.find(item => item.userMessageId === receipt.id);
    if (run) {
      releaseGroup(hash, receipt.id);
      record(receipt.id, cancelled(run.status) ? undefined : runState(run.status));
    } else if (!latest.current.has(receipt.id)) record(receipt.id, "uncertain");
  }, [hash, runs, attempts]);
  if (!hash || !host) return undefined;
  const groups = groupStates(hash, runs, states);
  const held = groups.pending;
  function retry(id: string, text: string) {
    const result = attempts.check(id, text);
    if (result !== "new" && result !== "offline") return result;
  }
  const dispatch = async (operation: string, text: string, prefixes: string[], anchors?: string[],
    { release = false, idle = false, pressed = false, answer = false }: Only = {}) => {
    // A board acknowledgement may arrive after switching providers or tabs.
    // Re-read the mounted host and the native prompt at the moment of dispatch.
    const here = active.current?.hash === hash;
    const current = here ? active.current : pressed ? left.get(hash) : undefined;
    if (!current || (document.hidden && !pressed) || !operation || !text || !prefixes.every(Boolean)) return fail(changed);
    if (current.host.blocked) return fail(current.host.blocked);
    const joins = answer && current.host.working && !!current.host.steers;
    if (current.host.held && !release && !joins) return fail(holding);
    if (idle && current.host.working) return fail("This thread started working. Nothing was queued.");
    let composer: Context | undefined;
    // The message box on screen belongs to the open chat.
    try { composer = here ? current.context() : { prompt: current.host.draft?.() ?? "", answeringPendingUserInput: false, shownPendingApprovalIds: [] }; }
    catch { return fail(changed); }
    if (!composer) return fail("The composer is unavailable. Try again when it is ready.");
    if (composer.answeringPendingUserInput || composer.shownPendingApprovalIds.length)
      return fail("Finish the T3 request first.");
    if (here && composer.prompt.trimStart().startsWith("/")) return fail("Finish the slash command first.");
    if (duplicateAnswer(composer.prompt, text) || prefixes.some(prefix => composer.prompt.includes(prefix)))
      return fail("A reply is already in the draft. Edit it there or remove it first.");
    const live = groupStates(hash, current.runs, latest.current);
    if (live.states.has(operation)) return fail("This answer is part of a group reply. Check Questions.");
    const { id, state } = operationState(hash, operation, current.runs);
    const chat = !!anchors || operation.startsWith("chat:");
    const previous = latest.current.get(id);
    if (previous === "sending") return fail("Sending the answer to T3.");
    if (chat && operationState(hash, operation, runs).id !== id)
      return fail("The previous attempt changed. Review your replies again.");
    if (state || previous === "sent" || previous === "queued")
      return chat ? fail("T3 already has a reply. Check the thread and its queue.") :
        { accepted: true, detail: "T3 already has this reply." };
    const again = chat ? retry(id, text) : undefined;
    if (chat && again !== "same" && (again || previous === "uncertain"))
      return fail("Only the original message can be retried. Check the thread and its queue before drafting a correction.");
    if (anchors) {
      const repeating = live.pending?.id === id && again === "same";
      if ((live.pending && !repeating) || anchors.some(anchor => {
        const member = "chat:" + anchor;
        const single = operationState(hash, member, current.runs);
        const grouped = live.states.get(member);
        return (grouped && !(repeating && grouped === "uncertain")) ||
          single.state || latest.current.has(single.id) || retry(single.id, "");
      })) return fail("A selected answer has changed. Review your replies again.");
      if (repeating ? pendingGroup(hash)?.id !== id : !reserveGroup(hash, id)) {
        const receipt = pendingGroup(hash);
        if (receipt && !latest.current.has(receipt.id)) record(receipt.id, "uncertain");
        return fail(unavailable);
      }
    }
    if (chat && !attempts.reserve(id, text)) {
      if (anchors) releaseGroup(hash, id);
      return fail(unavailable);
    }
    record(id, "sending");
    let accepted: Posted = false;
    if (answer) answers.add(id);
    try {
      accepted = await current.host.post(id, text, pressed, answer);
    } catch { /* A dropped response cannot distinguish a lost command from a lost acknowledgement. */ }
    const observed = active.current?.hash === hash && active.current.runs.find(run => run.userMessageId === id);
    // A local veto happens before dispatch. Release only a new reservation.
    // A previous attempt with a lost response still needs its exact retry.
    if (accepted === "skipped" && !observed && previous !== "uncertain" && again === undefined) {
      if (anchors) releaseGroup(hash, id);
      if (chat) attempts.settle(id);
      record(id);
      return fail("Reply was not sent. Check this thread and try again when the composer is ready.");
    }
    if (accepted === true || accepted === "joined" || accepted === "queued" || observed) {
      if (anchors) releaseGroup(hash, id);
      if (chat) attempts.settle(id);
      if (observed && cancelled(observed.status)) {
        record(id);
        return { ...fail("The reply was cancelled. Review it before submitting again."), messageId: id };
      }
      const queued = observed ? runState(observed.status) === "queued" : accepted === "queued";
      record(id, queued ? "queued" : "sent");
      return { accepted: true, messageId: id, detail: queued ? "The thread has not seen it yet. It waits in T3's queue." :
        (observed ? observed.status === "joining" : accepted === "joined") ? "It is in the running turn. The thread reads it at its next step." : "Sent to the thread." };
    }
    record(id, "uncertain");
    return { ...fail(uncertain), messageId: id };
  };
  return {
    working: host.working, steers: !!host.steers, blocked: host.blocked ?? (host.held ? holding : null),
    closed: host.blocked ?? (host.held && !(host.working && host.steers) ? holding : null), now: host.now, releasable: !!host.held && !host.blocked,
    state(operation) {
      // The compiler can keep an empty Map across renders. A cached miss
      // would hide a new queue entry, and a cached hit would outlive cancel.
      if (edits?.detached.has(operation)) return "edited";
      const { id, state } = operationState(hash, operation, runs);
      return state ?? groups.states.get(operation) ?? states.get(id) ??
        (operation.startsWith("chat:") && retry(id, "") ? "uncertain" : undefined);
    },
    receipt: (id, expected) => expected && edits?.differs(id, expected) ? "edited" : replyReceipt(hash, id, runs),
    fate(operation) {
      const prefix = operationState(hash, operation, []).id.slice(0, -1);
      const id = runs.findLast(run => run.userMessageId?.startsWith(prefix))?.userMessageId;
      return id ? { id, status: replyReceipt(hash, id, runs) } : undefined;
    },
    unseen: operations => unseenReplies(hash, operations.filter(operation => !edits?.detached.has(operation)), runs),
    retry: (operation, text) => retry(operationState(hash, operation, runs).id, text),
    send: (operation, text, prefix, only) => dispatch(operation, text, [prefix], undefined, only),
    async together(answers) {
      const message = groupReply(answers);
      if (!message) return fail("Check each selected answer before sending.");
      return dispatch(message.operation, message.text, message.prefixes, message.anchors, { answer: true, release: !!host.held });
    },
    group: held && { anchors: held.anchors, sending: held.sending, release() {
      if (active.current?.hash !== hash || latest.current.get(held.id) !== "uncertain") return;
      // A tab opened on an earlier release may have only the group receipt.
      if (!attempts.hold(held.id)) return;
      releaseGroup(hash, held.id);
      record(held.id);
    } },
  };
}
