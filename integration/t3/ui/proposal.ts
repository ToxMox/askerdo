import { answerKey, localNumber, readTranscript, transcriptText, type TranscriptAnswer } from "./transcript.ts";

// A projected tool input is untrusted even when T3 attributes it to the root.
// Only the complete, reviewed subset below can reach the desktop add action.
export type ChatReview = {
  kind: "look" | "go" | "general";
  steps: Array<{ text: string; note?: string; oneWay?: boolean }>;
  where?: string;
  checked?: string[];
  unverified?: string[];
  waits?: string;
  undo?: string;
};

// review marks a chat-only kind. A board operation takes only a plain choice.
export type Proposal = {
  requestId: string;
  name: string;
  ask: string;
  blocking: boolean;
  because: string;
  pick: string | null;
  options: Array<{ type: string; option: string; then: string; catch?: string }>;
  review?: ChatReview;
};

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// A quiet T3 projection can omit the server's error output. Reject the
// same private lines locally before considering the input as a question.
const privateField = String.raw`[\w-]*(?:token|key|secret|passw(?:or)?d|credential|authori[sz]ation)[\w-]*`;
const assignment = new RegExp(
  String.raw`(?:^|[\s"'])${privateField}:\s*\S|(?:^|\s)--?${privateField}(?:=|\s+)\S|(?:^|[\s;&|(])(?:\$(?:env:)?)?${privateField}\s*=\s*\S`, "i");

function label(value: unknown): value is string {
  return typeof value === "string" && value.trim() === value && !!value && value.length <= 512 &&
    !/[\x00-\x1f\x7f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]|:\/\/|\\|\bBearer\s+/i.test(value) &&
    !/\b[A-Z]:[\\/]|(?:^|[\s('"=])~?\/\S|\b(?:sk-[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{20,}|t3-[0-9a-f]{64})\b/i.test(value) &&
    !assignment.test(value);
}

export function isProposal(input: unknown): input is Proposal {
  if (!object(input) || Object.keys(input).length !== 7 ||
      !label(input.requestId) || !/^[a-zA-Z0-9_-]{1,80}$/.test(input.requestId) ||
      !label(input.name) || input.name.length > 100 || !label(input.ask) || !input.ask.endsWith("?") || !label(input.because) ||
      typeof input.blocking !== "boolean" || !Object.hasOwn(input, "pick") ||
      !Array.isArray(input.options) || input.options.length < 2 || input.options.length > 6) return false;
  const types = new Set<string>();
  for (const option of input.options) {
    if (!object(option) || !label(option.type) || !/^[a-f]$/.test(option.type) || types.has(option.type) ||
        !label(option.option) || !label(option.then) ||
        Object.keys(option).some(key => !["type", "option", "then", "catch"].includes(key)) ||
        (Object.hasOwn(option, "catch") && !label(option.catch))) return false;
    types.add(option.type);
  }
  return (input.pick === null || (typeof input.pick === "string" && types.has(input.pick))) &&
    new TextEncoder().encode(JSON.stringify(input)).length <= 16384;
}

// Rich kinds take the board's ask-shape spelling and bounds, as chat text only.
const plain = (value: unknown): value is string => label(value) && !/<[a-zA-Z!/?]|\]\(/.test(value);
const lines = (value: unknown, max: number): value is string[] =>
  Array.isArray(value) && value.length <= max && value.every(plain);
const keysIn = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every(key => keys.includes(key));
const COMMON = ["kind", "requestId", "name", "ask", "blocking", "waits", "undo"];
const KIND_KEYS = {
  look: ["where", "try", "checked", "offscreen"],
  go: ["runs", "checked", "unchecked", "options", "pick"],
  general: ["why", "steps", "options", "pick"],
} as const;

// A look's two verdicts reply in chat. Nothing is recommended.
const LOOK_OPTIONS = [
  { type: "a", option: "Looks right", then: "Tells the thread that the work looks right" },
  { type: "b", option: "Something is off", then: "Tells the thread what is off, with your note" },
];

function answers(value: unknown, min: number, max: number) {
  if (!Array.isArray(value) || value.length < min || value.length > max) return null;
  const types = new Set<string>();
  for (const option of value) {
    if (!object(option) || !keysIn(option, ["type", "option", "then", "catch"]) ||
        typeof option.type !== "string" || !/^[a-f]$/.test(option.type) || types.has(option.type) ||
        !plain(option.option) || !plain(option.then) ||
        (Object.hasOwn(option, "catch") && !plain(option.catch))) return null;
    types.add(option.type);
  }
  return types;
}

type Raw = Record<string, unknown>;
const list = (value: unknown, min: number, max: number): value is Raw[] =>
  Array.isArray(value) && value.length >= min && value.length <= max && value.every(object);
const optionalLines = (value: unknown, max: number) => value === undefined || lines(value, max);
const picked = (input: Raw, types: Set<string>) => Object.hasOwn(input, "pick") &&
  (input.pick === null || (typeof input.pick === "string" && types.has(input.pick)));

function rich(input: Raw): Proposal | null {
  const kind = input.kind;
  if (kind !== "look" && kind !== "go" && kind !== "general") return null;
  const { requestId, name, ask, blocking, waits, undo } = input;
  if (!keysIn(input, [...COMMON, ...KIND_KEYS[kind]]) ||
      typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(requestId) ||
      !plain(name) || name.length > 100 || !plain(ask) || !ask.endsWith("?") ||
      typeof blocking !== "boolean" ||
      (waits !== undefined && !plain(waits)) || (undo !== undefined && !plain(undo))) return null;
  const review: ChatReview = { kind, steps: [] };
  let because = "", pick: string | null = null;
  let options: Proposal["options"] = [];
  const keep = (value: unknown, to: "checked" | "unverified") => {
    if (Array.isArray(value) && value.length) review[to] = value.slice();
  };
  if (kind === "look") {
    const { where, checked, offscreen } = input;
    if (!plain(where) || !list(input.try, 1, 10) ||
        !input.try.every(t => keysIn(t, ["do", "expect"]) && plain(t.do) && plain(t.expect)) ||
        !optionalLines(checked, 6) || !optionalLines(offscreen, 4)) return null;
    review.where = where;
    review.steps = input.try.map(t => ({ text: String(t.do), note: String(t.expect) }));
    options = LOOK_OPTIONS.map(o => ({ ...o }));
    keep(checked, "checked");
    keep(offscreen, "unverified");
  } else if (kind === "go") {
    const { runs, checked, unchecked } = input;
    const types = answers(input.options, 2, 4);
    if (!types || !picked(input, types) || !list(runs, 1, 12) ||
        !runs.every(r => keysIn(r, ["step", "note", "oneWay"]) && plain(r.step) &&
          (r.note === undefined || plain(r.note)) && (r.oneWay === undefined || typeof r.oneWay === "boolean")) ||
        !optionalLines(checked, 6) || !optionalLines(unchecked, 4)) return null;
    review.steps = runs.map(r => ({ text: String(r.step),
      ...(r.note !== undefined && { note: String(r.note) }), ...(r.oneWay === true && { oneWay: true }) }));
    keep(checked, "checked");
    keep(unchecked, "unverified");
  } else {
    const { why, steps } = input;
    const types = answers(input.options ?? [], 0, 6);
    if (!types || !plain(why) || !optionalLines(steps, 10) ||
        (types.size ? !picked(input, types) : input.pick !== undefined && input.pick !== null)) return null;
    because = why;
    review.steps = (Array.isArray(steps) ? steps : []).map(text => ({ text: String(text) }));
  }
  if (kind !== "look") {
    options = (Array.isArray(input.options) ? input.options as Proposal["options"] : []).map(o => ({ ...o }));
    pick = typeof input.pick === "string" ? input.pick : null;
  }
  if (waits !== undefined) review.waits = waits;
  if (undo !== undefined) review.undo = undo;
  if (new TextEncoder().encode(JSON.stringify(input)).length > 16384) return null;
  return { requestId, name, ask, blocking, because, pick, options, review };
}

function freeze<T>(value: T): T {
  if (value && typeof value === "object") for (const v of Object.values(value)) freeze(v);
  return Object.freeze(value);
}

// Keep object identity only while the newly validated fields still match.
const normalized = new WeakMap<object, Proposal>();

// A chat-only reading of a raw tool input: a plain choice as sent, or a rich
// kind normalized. Never pass the result to a board operation.
export function chatProposal(input: unknown): Proposal | null {
  if (isProposal(input)) return input;
  if (!object(input)) return null;
  let next: Proposal | null;
  if (input.kind === "choice") {
    const { kind: _kind, ...fields } = input;
    next = isProposal(fields) && new TextEncoder().encode(JSON.stringify(input)).length <= 16384 ?
      { ...fields, options: fields.options.map(o => ({ ...o })) } : null;
  } else next = rich(input);
  if (!next) { normalized.delete(input); return null; }
  const last = normalized.get(input);
  if (last && same(last, next)) return last;
  normalized.set(input, freeze(next));
  return next;
}

function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  if (!object(a)) return Object.is(a, b);
  if (!object(b) || Object.keys(a).length !== Object.keys(b).length) return false;
  return Object.keys(a).every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
}

// Rebuild the raw input a normalized proposal claims and normalize it afresh,
// so a modified copy is refused rather than trusted.
function rawOf(value: Record<string, unknown>) {
  const review = value.review;
  if (!object(review) || !Array.isArray(review.steps) || !review.steps.every(object)) return null;
  const steps = review.steps as Record<string, unknown>[];
  const raw: Record<string, unknown> = { kind: review.kind, requestId: value.requestId, name: value.name,
    ask: value.ask, blocking: value.blocking };
  const copy = (from: string, to: string) => { if (Object.hasOwn(review, from)) raw[to] = review[from]; };
  copy("waits", "waits");
  copy("undo", "undo");
  if (review.kind === "look") {
    copy("where", "where");
    raw.try = steps.map(s => ({ do: s.text, expect: s.note }));
    copy("checked", "checked");
    copy("unverified", "offscreen");
  } else if (review.kind === "go") {
    raw.runs = steps.map(s => ({ step: s.text, ...(Object.hasOwn(s, "note") && { note: s.note }),
      ...(Object.hasOwn(s, "oneWay") && { oneWay: s.oneWay }) }));
    copy("checked", "checked");
    copy("unverified", "unchecked");
    raw.options = value.options;
    raw.pick = value.pick;
  } else if (review.kind === "general") {
    raw.why = value.because;
    if (steps.length) raw.steps = steps.map(s => s.text);
    if (Array.isArray(value.options) && value.options.length) {
      raw.options = value.options;
      raw.pick = value.pick;
    }
  } else return null;
  return raw;
}

// A plain choice, or a normalized rich kind that survives fresh validation.
export function isChatProposal(value: unknown): value is Proposal {
  if (isProposal(value)) return true;
  if (!object(value)) return false;
  const raw = rawOf(value);
  const fresh = raw && rich(raw);
  return !!fresh && same(fresh, value);
}

function fromTool(item: Record<string, unknown>, thread: string, leg: string): Proposal | null {
  if (item.type !== "dynamic_tool" || item.threadId !== thread || item.providerThreadId !== leg ||
      item.parentItemId !== null || item.status !== "completed" || item.toolNonExecutionKind ||
      typeof item.toolName !== "string" || (object(item.output) && item.output.isError === true)) return null;
  // Codex may retain just the content array, without MCP's outer isError.
  const content = Array.isArray(item.output) ? item.output : object(item.output) ? item.output.content : undefined;
  if (Array.isArray(content) && content.some(part => object(part) && typeof part.text === "string" &&
      /^(?:Use a short plain text choice,|A (?:look|go|general question) takes |kind is look, go or general\.)/.test(part.text))) return null;
  return /^(?:askerdo\.|mcp__askerdo__)?askerdo_propose$/.test(item.toolName) ? chatProposal(item.input) : null;
}

// The question one tool row asked, with the item it stands on and its number.
export function offeredQuestion(row: unknown, thread: string, leg: string): { proposal: Proposal; anchor: string; number?: string | undefined } | undefined {
  if (!object(row) || row.visibility !== "local" || row.sourceThreadId !== thread || !object(row.item) || !itemAnchor(row.item.id)) return;
  const proposal = fromTool(row.item, thread, leg);
  return proposal ? { proposal, anchor: row.item.id, number: localNumber(row.item) } : undefined;
}

export function itemAnchor(value: unknown): value is string {
  // T3's IdAllocator encodes native provider segments with encodeURIComponent.
  // Keep the wire ID opaque, including colon escapes in ACP and Codex items.
  return typeof value === "string" && value.length <= 512 &&
    /^(?:[a-zA-Z0-9_.:~!*'()-]|%[0-9A-Fa-f]{2})+$/.test(value);
}

export function replyPrefix(proposal: Proposal) {
  return "AskerDo reply [" + proposal.requestId + "]";
}

type ReplyHeader = { requestId: string; pick: string; hasNote: boolean; detail?: TranscriptAnswer };
export function matchesAnswer(header: ReplyHeader, proposal: Proposal, number?: string) {
  const { requestId, detail, pick, hasNote } = header;
  if (!validReply(proposal, pick, hasNote)) return false;
  if (!detail) return requestId === proposal.requestId;
  if (detail.board ? requestId !== proposal.requestId : detail.id !== number) return false;
  return detail.ask === proposal.ask && detail.name === proposal.name &&
    (!pick || proposal.options.find(o => o.type === pick)?.option === detail.choice);
}

// Single submissions have one header. A note can itself quote another
// question, so never treat later lines in a single answer as new replies.
export function replyHeaders(text: string, single: boolean) {
  const lines = text.split(/\r?\n/);
  const headers: ReplyHeader[] = [];
  for (const [index, line] of lines.entries()) {
    if (index && single) break;
    if (/^(?:AskerDo · |(?:Test board|Board) TR-)/.test(line)) {
      const detail = readTranscript(line + "\n" + (lines[index + 1] ?? ""));
      const key = detail && answerKey(detail);
      if (detail && key) headers.push({ requestId: key, pick: detail.pick, hasNote: !!detail.note.trim(), detail });
      continue;
    }
    const match = /^AskerDo reply \[([a-zA-Z0-9_-]{1,80})\](?: option ([a-f])(?:[.,!?:](?:\s+(.+))?)?)?$/.exec(line.trim());
    const following = lines[index + 1]?.trim();
    const hasNote = !!match?.[3]?.trim() || !!following && !/^AskerDo (?:test board |board )?reply \[/.test(following);
    if (match?.[1] && (match[2] || hasNote))
      headers.push({ requestId: match[1], pick: match[2] ?? "", hasNote });
  }
  return headers;
}

// A manual or edited T3 message has to meet the same answer rules as a press.
export function validReply(proposal: Proposal, pick: string, hasNote: boolean) {
  const kind = proposal.review?.kind;
  if (!pick) return hasNote && kind !== "look" && kind !== "go";
  return proposal.options.some(o => o.type === pick) && (kind !== "look" || pick !== "b" || hasNote);
}

export function chatReply(proposal: Proposal, pick: string, note: string, number?: string) {
  if (!isChatProposal(proposal) || note.length > 512 || !validReply(proposal, pick, !!note.trim())) return "";
  if (number !== undefined) return transcriptText({ id: number, name: proposal.name, ask: proposal.ask,
    pick, choice: proposal.options.find(o => o.type === pick)?.option ?? "", note: note.trim() });
  // Older saved replies and projections with no item ordinal still use the short reference.
  return replyPrefix(proposal) + (pick ? " option " + pick : "") + (note.trim() ? "\n" + note.trim() : "");
}

// The group is one ordinary user turn. Only its opaque T3 item references
// enter the command ID, so the native run can restore every member on reload.
export const groupLimit = 8;
export type ChatAnswer = { proposal: Proposal; anchor: string; number?: string | undefined; pick: string; note: string };
function groupOperation(anchors: readonly string[]) {
  if (anchors.length < 2 || anchors.length > groupLimit || !anchors.every(itemAnchor) ||
      new Set(anchors).size !== anchors.length) return "";
  return "group:" + [...anchors].sort().join(",");
}

export function readReplyId(value: unknown) {
  if (typeof value !== "string" || value.length > 4250 || !value.startsWith("askerdo:")) return;
  const match = /^askerdo:([a-f0-9]{64}):([1-9]\d{0,3}):(.+):(0|[1-9]\d{0,15})$/.exec(value);
  if (!match?.[1] || !match[3] || match[3].length !== Number(match[2]) ||
      !Number.isSafeInteger(Number(match[4]))) return;
  const hash = match[1], operation = match[3];
  if (operation.startsWith("chat:")) {
    const anchor = operation.slice(5);
    if (itemAnchor(anchor)) return { hash, id: value, anchors: [anchor], single: true };
  } else if (operation.startsWith("group:")) {
    const anchors = operation.slice(6).split(",");
    if (groupOperation(anchors) === operation) return { hash, id: value, anchors, single: false };
  } else if (/^board:[a-f0-9]{64}$/.test(operation)) {
    // A linked board receipt identifies the proposal by its reviewed request ID.
    return { hash, id: value, anchors: undefined, single: true };
  }
}

export function readGroupId(value: unknown) {
  const receipt = readReplyId(value);
  if (receipt && !receipt.single && receipt.anchors)
    return { hash: receipt.hash, anchors: receipt.anchors, id: receipt.id };
}

export function groupReply(answers: readonly ChatAnswer[]) {
  const anchors = answers.map(answer => answer.anchor);
  const operation = groupOperation(anchors);
  if (!operation) return;
  const prefixes = new Set<string>();
  const replies: string[] = [];
  const numbers = new Set<string>();
  for (const { proposal, pick, note, number } of answers) {
    if (number && numbers.has(number)) return;
    if (number) numbers.add(number);
    // A go approves its own run of steps, so it is answered on its own.
    if (!object(proposal) || (object(proposal.review) && proposal.review.kind === "go")) return;
    // A quoted reply header in a note would be indistinguishable from an
    // extra answer in chat. Ask for an edit instead of silently changing it.
    if (typeof pick !== "string" || typeof note !== "string" || /^\s*AskerDo (?:test board |board )?reply \[/m.test(note)) return;
    const reply = chatReply(proposal, pick, note, number);
    if (!reply) return;
    prefixes.add(replyPrefix(proposal));
    replies.push(reply);
  }
  if (prefixes.size !== replies.length) return;
  return { operation, anchors, prefixes: [...prefixes], text: replies.join("\n\n") };
}
