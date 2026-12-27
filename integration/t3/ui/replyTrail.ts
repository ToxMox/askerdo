import { readTranscript } from "./transcript.ts";
import { readReplyId, replyHeaders } from "./proposal.ts";

export type ReplyJump = (messageId: string, runId: string, trigger: HTMLButtonElement) => Promise<boolean>;
export type ReplyRoute = { instance: string; name: string };
export type ReplyProviders = {
  current: ReplyRoute;
  draft?: ReplyRoute | undefined;
  earlier: readonly (ReplyRoute & { providerThreadId: string })[];
};
export type QueueChange = { from: string; to: string; answers: number; held: boolean; edited?: number };
type Origin = ReplyRoute & { hash: string; providerThreadId: string };
type Routes = { current: ReplyRoute; draft?: ReplyRoute | undefined; earlier?: readonly Origin[] | undefined };
// next names the paused message to send first. T3 then lets the rest of the queue go.
export type PendingReplies = { provider: string; answers: number; edited: number; messages: number; held: number; next?: () => string };
type Activity = { replies: ReplyTrace[]; warning?: QueueChange; pending?: PendingReplies };
export type ReplyTrace = {
  ordinal: number;
  kind: "board" | "chat" | "group";
  count: number;
  // joining: put into a running turn, which has not read it yet.
  status: "queued" | "joining" | "running" | "replied" | "completed" | "cancelled" | "rolled_back" | "failed" | "interrupted";
  label?: string;
  edited?: true;
  route?: { from: string; to: string };
  waiting?: { provider: string; held: boolean };
  show?: (trigger: HTMLButtonElement) => Promise<boolean>;
};

type RecordRow = Record<string, unknown>;
type SavedOffer = {
  anchor: string;
  row: RecordRow;
  telling?: { messageId: string; source: string; runId: string; text: string };
};
export type SavedSubmission = {
  messageId: string; source: string; runId: string; text: string; status: ReplyTrace["status"];
  offers: SavedOffer[] | undefined;
};
const object = (value: unknown): value is RecordRow =>
  !!value && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string =>
  typeof value === "string" && !!value && value.trim() === value;
const ordinal = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

// Index before filtering for scope or eligibility. A second owner, even an
// unusable one, makes the reference ambiguous for the entire loaded window.
function unique(records: readonly unknown[], key: (row: RecordRow) => unknown) {
  const index = new Map<unknown, RecordRow | null>();
  for (const row of records) {
    if (!object(row)) continue;
    const value = key(row);
    if (value != null) index.set(value, index.has(value) ? null : row);
  }
  return index;
}

function direct(row: RecordRow, provider: string) {
  return (row.providerThreadId == null || row.providerThreadId === provider) && row.parentNodeId == null &&
    row.senderThreadId == null && row.linkedSender == null && row.scheduledTaskId == null &&
    row.delegatedTaskId == null && row.delegatedCompletion == null && row.idleCompaction == null &&
    row.workflowScript == null && row.notification == null && row.parentItemId == null;
}

function nativeStatus(status: unknown): ReplyTrace["status"] | undefined {
  switch (status) {
    case "queued": case "preparing": return "queued";
    case "starting": case "running": case "waiting": return "running";
    case "completed": case "cancelled": case "rolled_back": case "failed": case "interrupted": return status;
  }
}

// A queued edit can preserve the receipt ID. Only describe the current
// public board coordinates and pick, never quoted content or request IDs.
function boardLabel(text: string) {
  const several = text.split(/\n\n(?=Board )/);
  if (several.length > 1) {
    const answers = several.map(part => readTranscript(part));
    if (answers.every(answer => answer?.board)) return answers.map(answer => answer!.id.slice(1) + answer!.pick).join(", ");
  }
  const answer = readTranscript(text);
  if (answer?.board) return (answer.board.track && answer.board.track + " / ") + answer.id + " · " + answer.pick;
  const direct = /^AskerDo (?:test )?board reply \[(TR-[1-9]\d{0,8} \/ Q[1-9]\d{0,8})\] option ([a-f])(?:\r?\n|$)/.exec(text);
  if (direct) return direct[1] + " · " + direct[2];
  const linked = /^AskerDo reply \[[a-zA-Z0-9_-]{1,80}\] option ([a-f])\r?\n(?:Test board only\. )?(TR-[1-9]\d{0,8} \/ Q[1-9]\d{0,8}) · "/.exec(text);
  if (linked) return linked[2] + " · " + linked[1];
}

// This is a read-only description of native history. A receipt that moved
// across providers cannot authorize a send, a retry or a board action.
function labelOf(route?: ReplyRoute) {
  if (!route || !id(route.instance) || !id(route.name) || route.name.length > 120 ||
      /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(route.name)) return;
  return route.name;
}

export function timestamp(value: unknown) {
  if (typeof value === "string") return Date.parse(value);
  if (value instanceof Date) return value.getTime();
  if (object(value) && typeof value.epochMilliseconds === "number") return value.epochMilliseconds;
  if (object(value) && typeof value.epochMillis === "number") return value.epochMillis;
  return NaN;
}

// A queue edit keeps the original receipt and all its group anchors. Do not
// report the original answer count when the actual message has changed.
function editedReply(message: RecordRow, body: string, expected: number) {
  const created = timestamp(message.createdAt);
  const updated = timestamp(message.updatedAt);
  if (Number.isFinite(created) && Number.isFinite(updated) && updated !== created) return true;
  if (expected < 2) return false;
  const headers = replyHeaders(body, false);
  return headers.length !== expected || new Set(headers.map(h => h.requestId)).size !== expected;
}

// A cheap gate before the full read: any queued run carrying a parseable
// AskerDo receipt. It may say yes where replyActivity later finds nothing.
export function hasQueuedReply(runs: readonly unknown[]): boolean {
  return Array.isArray(runs) && runs.some(run => object(run) && run.status === "queued" && !!readReplyId(run.userMessageId));
}

export function replyTrail(hash: string, thread: string, provider: string, runs: readonly unknown[],
  messages: readonly unknown[], rows: readonly unknown[], jump?: ReplyJump): ReplyTrace[] {
  return replyActivity(hash, thread, provider, runs, messages, rows, jump).replies;
}

export function replyActivity(hash: string, thread: string, provider: string, runs: readonly unknown[],
  messages: readonly unknown[], rows: readonly unknown[], jump?: ReplyJump, routes?: Routes,
  collect?: (submission: SavedSubmission) => void, also?: string): Activity {
  const result: ReplyTrace[] = [];
  const activity: Activity = { replies: result };
  if (!id(thread) || !id(provider) || !id(hash) || !Array.isArray(runs) || !Array.isArray(messages) ||
      !Array.isArray(rows)) return activity;
  const ours = (value: unknown) => typeof value === "string" && value.startsWith("askerdo:");
  if (!runs.some(run => object(run) && ours(run.userMessageId)) &&
      !messages.some(message => object(message) && ours(message.id))) return activity;
  const current = id(routes?.current?.instance) ? labelOf(routes?.current) ?? "the current provider" : undefined;
  const draft = id(routes?.draft?.instance) ? labelOf(routes?.draft) ?? "another provider" : undefined;
  const changed = current && draft && routes?.draft?.instance !== routes?.current.instance;
  const origins = routes?.earlier ?? [];
  const runIds = unique(runs, run => run.id);
  const owners = unique(runs, run => run.userMessageId);
  const turns = unique(runs, run => run.threadId === thread ? run.ordinal : null);
  const roots = unique(runs, run => run.rootNodeId);
  const byMessage = unique(messages, message => message.id);
  const bySource = unique(rows, row => row.sourceItemId);
  const byItem = unique(rows, row => object(row.item) ? row.item.id : null);
  const byReceipt = unique(rows, row => object(row.item) ? row.item.messageId : null);
  // A message sent into a running turn is that turn's second one, and never the one that started it.
  const joined = (message: RecordRow) => {
    const row = byReceipt.get(message.id);
    return !!row && object(row.item) && (row.item.inputIntent === "steer" || row.item.inputIntent === "promoted_queued_to_steer") &&
      runIds.get(message.runId)?.userMessageId !== message.id;
  };
  const inputs = unique(messages, message => message.role === "user" && !joined(message) ? message.runId : null);
  const starts = unique(rows, row => object(row.item) && row.item.type === "user_message" &&
    !joined({ id: row.item.messageId, runId: row.item.runId }) ? row.item.runId : null);
  const answering = (row: RecordRow) => {
    const item = row.item;
    return object(item) && item.type === "assistant_message" && item.delivery == null &&
      (item.phase == null || item.phase === "final_answer") ? item.runId : null;
  };
  const answers = unique(rows, answering);
  // A turn that took a message on its way may reply to each, so its last reply is the one that counts.
  const lastly = new Map(rows.flatMap(row => object(row) && id(answering(row)) ? [[answering(row), row] as const] : []));
  const shared = new Set([...byMessage.values()].flatMap(message => message && ours(message.id) && joined(message) ? [message.runId] : []));

  function localItem(row: RecordRow, message: RecordRow, leg = provider, waits = false) {
    const item = row.item;
    if (row.visibility !== "local" || row.sourceThreadId !== thread || !object(item) ||
        !id(item.id) || row.sourceItemId !== item.id || bySource.get(item.id) !== row ||
        byItem.get(item.id) !== row || byReceipt.get(message.id) !== row || item.messageId !== message.id ||
        item.threadId !== thread || item.providerThreadId !== leg || item.runId !== message.runId ||
        item.nodeId !== message.nodeId || item.parentItemId !== null || !direct(item, leg) ||
        (item.status !== "completed" && !(waits && item.status === "pending"))) return;
    // T3's structural projection removes the text key on assistant rows.
    // The separate provider message must still have the complete body.
    // An explicit text value, including undefined, must agree with it.
    const stripped = item.type === "assistant_message" && !Object.hasOwn(item, "text");
    if (item.textOmitted != null && item.textOmitted !== true) return;
    if (!stripped && item.text !== (item.textOmitted === true ? "" : message.text)) return;
    return item;
  }

  function providerReply(run: RecordRow, row = answers.get(run.id)) {
    if (!row || !object(row.item) || !id(row.item.messageId)) return;
    const message = byMessage.get(row.item.messageId);
    if (!message || message.threadId !== thread || message.runId !== run.id || !id(message.nodeId) ||
        message.role !== "assistant" || message.createdBy !== "agent" || message.creationSource !== "provider" ||
        message.streaming !== false || message.textOmitted != null || typeof message.text !== "string" ||
        !/\S/.test(message.text) || !direct(message, provider) || localItem(row, message)?.streaming !== false) return;
    return { row, item: row.item, text: message.text, messageId: row.item.messageId };
  }

  // A printed header cannot bind a question. Resolve the exact local tool
  // from the original receipt, earlier on the same leg and after any clear.
  const position = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  const barrier = collect ? rows.reduce<number>((latest, row) => object(row) && row.visibility === "local" &&
    row.sourceThreadId === thread && object(row.item) && row.item.threadId === thread &&
    row.item.type === "user_message" && row.item.freshContext === true
      ? Math.max(latest, position(row.position) ? row.position : Infinity) : latest, -1) : -1;
  function offer(anchor: string, before: number, turn: number, running?: RecordRow): SavedOffer | undefined {
    const row = byItem.get(anchor);
    if (!row || row !== bySource.get(anchor) || row.visibility !== "local" || row.sourceThreadId !== thread ||
        !position(row.position) || row.position <= barrier || row.position >= before || !object(row.item)) return;
    const tool = row.item;
    const run = runIds.get(tool.runId);
    if (!run || !id(run.id) || run.threadId !== thread || run.providerThreadId !== provider ||
        !ordinal(run.ordinal) || (run !== running && (run.status !== "completed" || run.ordinal >= turn)) || turns.get(run.ordinal) !== run ||
        !id(run.rootNodeId) || roots.get(run.rootNodeId) !== run || !direct(run, provider) ||
        tool.type !== "dynamic_tool" || tool.status !== "completed" || tool.threadId !== thread ||
        tool.providerThreadId !== provider || !direct(tool, provider) || tool.deferredWork) return;
    const result: SavedOffer = { anchor, row };
    const reply = providerReply(run);
    if (reply && position(reply.row.position) && reply.row.position > row.position &&
        reply.row.position < before && id(reply.item.id) && reply.item.providerTurnId === tool.providerTurnId &&
        !reply.item.deferredWork) {
      result.telling = { messageId: reply.messageId, source: reply.item.id, runId: run.id, text: reply.text };
    }
    return result;
  }

  const sent: (readonly [RecordRow | null | undefined, unknown, boolean])[] = [...runIds.values()].map(run => [run, run?.userMessageId, false] as const);
  for (const message of byMessage.values()) if (message && ours(message.id) && joined(message)) sent.push([runIds.get(message.runId), message.id, true]);
  for (const [run, messageId, late] of sent) {
    if (!run || !id(run.id) || run.threadId !== thread || !id(run.providerThreadId) ||
        !ordinal(run.ordinal) || turns.get(run.ordinal) !== run || !id(run.rootNodeId) ||
        roots.get(run.rootNodeId) !== run || !direct(run, run.providerThreadId) || (!late && owners.get(messageId) !== run)) continue;
    const receipt = readReplyId(messageId);
    let status = nativeStatus(run.status);
    if (!receipt || !status) continue;
    const leg = run.providerThreadId;
    const currentLeg = leg === provider;
    // also: the name this leg gave its messages before a thread kept one name for life.
    const own = receipt.hash === hash || receipt.hash === also;
    const prior = own ? [] : origins.filter(origin => origin.hash === receipt.hash);
    const original = prior.length === 1 ? prior[0] : undefined;
    if (!own && (!original || !id(original.providerThreadId) ||
        original.providerThreadId === provider || !id(original.instance) ||
        origins.filter(leg => leg.providerThreadId === original.providerThreadId).length !== 1)) continue;
    // A waiting run keeps its initial leg until T3 starts it. Only this
    // specific queued follower can still move after a second provider pick.
    if (!currentLeg && (run.status !== "queued" || !original || leg !== original.providerThreadId)) continue;
    const input = byMessage.get(receipt.id);
    if (!input || (!late && inputs.get(run.id) !== input) || input.threadId !== thread || input.runId !== run.id ||
        (late ? !id(input.nodeId) : input.nodeId !== run.rootNodeId) || input.role !== "user" || input.createdBy !== "user" ||
        input.creationSource !== "web" || input.streaming !== false || !direct(input, leg) ||
        input.textOmitted != null || typeof input.text !== "string") continue;
    // Queued inputs can precede their timeline item. T3 can also hide
    // cancelled or rolled-back items. A conflicting row always vetoes.
    const row = byReceipt.get(receipt.id);
    if (late) {
      const item = row && localItem(row, input, leg, true);
      if (!item || item.createdBy !== "user" || item.creationSource !== "web") continue;
      if (item.status === "pending") status = "joining";
    } else if (row === undefined && !starts.has(run.id)) {
      if (status !== "queued" && status !== "cancelled" && status !== "rolled_back") continue;
    } else {
      if (!row || starts.get(run.id) !== row) continue;
      const item = localItem(row, input, leg);
      if (!item || item.createdBy !== "user" || item.creationSource !== "web" ||
          (item.inputIntent !== "turn_start" && item.inputIntent !== "queued_turn")) continue;
    }
    const kind = !receipt.anchors ? "board" : receipt.single ? "chat" : "group";
    const expected = receipt.anchors?.length ?? 1;
    const edited = editedReply(input, input.text, expected);
    const count = edited ? 1 : expected;
    const bound = routes && current && run.providerInstanceId === (currentLeg ? routes.current.instance : original?.instance) &&
      object(run.modelSelection) && run.modelSelection.instanceId === run.providerInstanceId;
    const follows = bound && input.followsThreadSelection === true;
    let switchedFrom: string | undefined;
    if (original) {
      if (!follows || (row && (!object(row.item) || row.item.inputIntent !== "queued_turn"))) continue;
      if (run.status !== "queued") {
        // Earlier history stays out. Only a native queued input executed
        // on this root can attest to a move, including a failed turn.
        if (!row || !currentLeg || original.instance === run.providerInstanceId ||
            !["completed", "running", "failed", "interrupted"].includes(status)) continue;
        switchedFrom = labelOf(original) ?? "the previous provider";
      }
    }
    if (follows && changed && run.status === "queued" && current && draft) {
      const warning = activity.warning ??= { from: current, to: draft, held: false, answers: 0 };
      warning.held ||= run.queueHeld === true;
      if (edited) warning.edited = (warning.edited ?? 0) + 1;
      else warning.answers += count;
    }
    const label = kind === "board" && !original && !edited ? boardLabel(input.text) : undefined;
    const trace: ReplyTrace = { ordinal: run.ordinal, kind, count, ...(edited ? { edited: true } : {}),
      status: status === "completed" && providerReply(run, shared.has(run.id) ? lastly.get(run.id) : undefined) ? "replied" : status, ...(label ? { label } : {}) };
    if (switchedFrom && current) trace.route = { from: switchedFrom, to: current };
    if (follows && run.status === "queued" && current) {
      const held = run.queueHeld === true;
      trace.waiting = { provider: current, held };
      // Totals cover every loaded waiting receipt, not only the eight shown.
      const pending = activity.pending ??= { provider: current, answers: 0, edited: 0, messages: 0, held: 0 };
      pending.messages++;
      if (held) { const { id: first } = receipt; pending.held++; pending.next ??= () => first; }
      if (edited) pending.edited++;
      else pending.answers += count;
    }
    // Only mounted timeline rows receive this optional projection. The
    // Session history and queue tooltip deliberately never receive prose.
    if (collect && row && !original && !edited && id(row.sourceItemId) && position(row.position) &&
        row.position > barrier && object(row.item) && row.item.type === "user_message" && !row.item.deferredWork &&
        status !== "queued" && status !== "cancelled" && status !== "rolled_back" &&
        (input.attachments == null || (Array.isArray(input.attachments) && input.attachments.length === 0))) {
      const before = row.position, turn = run.ordinal;
      const offers = receipt.anchors?.map(anchor => offer(anchor, before, turn, late ? run : undefined));
      if (!offers || offers.every((value): value is SavedOffer => !!value)) {
        collect({ messageId: receipt.id, source: row.sourceItemId, runId: run.id, text: input.text,
          status: trace.status, offers });
      }
    }
    // Never search by message body or expose an ID in the rendered row.
    // Only an attributed, actually loaded user message can be a target.
    if (jump && row && !["queued", "cancelled", "rolled_back"].includes(status)) {
      const { id: runId } = run;
      trace.show = trigger => jump(receipt.id, runId, trigger);
    }
    const at = result.findIndex(other => late ? other.ordinal <= trace.ordinal : other.ordinal < trace.ordinal);
    result.splice(at < 0 ? result.length : at, 0, trace);
    if (result.length > 8) result.pop();
  }
  return activity;
}
