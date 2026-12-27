import { readTranscript } from "./transcript.ts";
import { answeredText } from "./answeredText.ts";
import { chatReply, groupReply, offeredQuestion, type ChatAnswer, type Proposal } from "./proposal.ts";
import type { ReplyTrace, SavedSubmission } from "./replyTrail.ts";

type Part = {
  name: string;
  number?: string | undefined;
  ask?: string;
  pick: string;
  choice: string;
  note: string;
  question?: Proposal;
  board?: string;
  amended?: true;
};

type Entry = {
  source: string;
  runId: string;
  text: string;
};

type Answer = Entry & (
  | { role: "user"; status: ReplyTrace["status"]; parts: readonly Part[] }
  | { role: "assistant"; status: ReplyTrace["status"] | "saved" | "amended"; part: Part; before: string; after: string; receipt: string }
);

export type AnswerRows = ReadonlyMap<string, Answer>;

// A board receipt has no authority to read a board. Its two lines already
// contain the public coordinates and the exact quoted values that were sent.
const coordinate = "(TR-[1-9]\\d{0,8} / Q[1-9]\\d{0,8})";
const direct = new RegExp("^AskerDo (test )?board reply \\[" + coordinate + "\\] option ([a-f])$");
const linked = new RegExp("^(Test board only\\. )?" + coordinate + " · ");
const header = /^AskerDo reply \[([a-zA-Z0-9_-]{1,80})\](?: option ([a-f]))?$/;
const quotes = /^("(?:[^"\\]|\\.)*") · ("(?:[^"\\]|\\.)*")(?: · Note ("(?:[^"\\]|\\.)*"))?$/;
// Several answers saved together travel as one message, each in its own two lines.
function boardParts(text: string): Part[] | undefined {
  const parts = text.split(/\n\n(?=Board )/).map(boardPart);
  return parts.length <= 100 && parts.every(part => !!part) ? parts as Part[] : undefined;
}
function boardPart(text: string): Part | undefined {
  const answer = readTranscript(text);
  if (answer?.board) {
    const { board, id, pick, ask, name, choice, note, amended } = answer;
    return { name, choice, pick, note, ask, board: (board.test ? "Test board" : "Board") + " · " + (board.track ? board.track + " / " : "") + id,
      ...(amended && { amended: true as const }) };
  }
  const lines = text.split("\n");
  if (lines.length !== 2 || !lines[0] || !lines[1]) return;
  const match = direct.exec(lines[0]);
  const prefix = !match && header.exec(lines[0]);
  const label = prefix && linked.exec(lines[1]);
  const pick = match?.[3] ?? (prefix && prefix[2]);
  const place = match?.[2] ?? (label && label[2]);
  if (!pick || !place) return;
  const fields = quotes.exec(lines[1].slice(label ? label[0].length : 0));
  if (!fields) return;
  try {
    const [name, choice, note = ""] = fields.slice(1).map(field => {
      if (field === undefined) return "";
      const value = JSON.parse(field);
      if (typeof value !== "string" || !value.trim() || value.length > 512 || JSON.stringify(value) !== field ||
          /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(value)) throw new Error();
      return value;
    });
    if (!name || !choice) return;
    const test = match?.[1] || (label && label[1]);
    return { name, choice, pick, note, board: (test ? "Test board" : "Board") + " · " + place };
  } catch { return; }
}

function chatParts(submission: SavedSubmission, thread: string, leg: string) {
  const { offers, text } = submission;
  if (!offers?.length) return;
  // The group ID sorts anchors. Use the actual transmitted order, require a
  // unique proposal for each header and reconstruct the entire message.
  const chunks = offers.length === 1 ? [text] : text.split(/\n\n(?=AskerDo (?:reply \[|· ))/);
  if (chunks.length !== offers.length) return;
  const proposals = new Map<string, { anchor: string; proposal: Proposal; number?: string | undefined }>();
  const numbered = new Map<string, string>();
  for (const { row, anchor } of offers) {
    // Use the same accepted tool row as the open question panel. Selecting
    // this one revision prevents a later edit from replacing its wording.
    const offered = offeredQuestion(row, thread, leg);
    if (offered?.anchor !== anchor) return;
    const { proposal, number } = offered;
    if (proposals.has(proposal.requestId)) return;
    if (number) {
      if (numbered.has(number)) return;
      numbered.set(number, proposal.requestId);
    }
    proposals.set(proposal.requestId, { anchor, proposal, number });
  }
  const answers: ChatAnswer[] = [];
  const parts: Part[] = [];
  for (const chunk of chunks) {
    const detail = readTranscript(chunk);
    if (detail?.board) return;
    const [line, ...lines] = chunk.split("\n");
    const match = header.exec(line ?? "");
    const key = detail ? numbered.get(detail.id) : match?.[1];
    if (!key) return;
    const found = proposals.get(key);
    if (!found) return;
    proposals.delete(key);
    const { proposal } = found;
    const pick = detail?.pick ?? match?.[2] ?? "", note = detail?.note ?? lines.join("\n");
    const number = detail?.id;
    if (chatReply(proposal, pick, note, number) !== chunk) return;
    answers.push({ ...found, number, pick, note });
    parts.push({ name: proposal.name, number: found.number, ask: proposal.ask, question: proposal, pick, note,
      choice: proposal.options.find(option => option.type === pick)?.option ?? "" });
  }
  if (answers.length > 1 && groupReply(answers)?.text !== text) return;
  return parts;
}

// Join only the loaded, independently attributed native rows from replyActivity.
// Repeated sends and multiple questions in a single final message never replace
// the provider's words. A readable receipt can still stand on its own.
export function answeredRows(thread: string, leg: string, submissions: readonly SavedSubmission[]): AnswerRows | undefined {
  if (!submissions.length) return;
  const rows = new Map<string, Answer>();
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  for (const { offers } of submissions) for (const { telling } of offers ?? []) {
    if (!telling) continue;
    if (seen.has(telling.messageId)) ambiguous.add(telling.messageId);
    seen.add(telling.messageId);
  }
  for (const submission of submissions) {
    const { messageId, source, runId, text, status, offers } = submission;
    if (!text || text.length > 98304) continue;
    const board = !offers && boardParts(text);
    const parts = board || chatParts(submission, thread, leg);
    if (!parts?.length) continue;
    rows.set(messageId, { role: "user", source, runId, text, status, parts });
    const telling = offers?.length === 1 && offers[0]?.telling;
    const part = parts[0];
    if (!telling || !part?.question || ambiguous.has(telling.messageId) || telling.text.length > 65536) continue;
    const split = answeredText(telling.text, part.question);
    if (split) rows.set(telling.messageId, { ...telling, role: "assistant", part, receipt: messageId,
      before: split.before, after: split.after, status });
  }
  return rows.size ? rows : undefined;
}
