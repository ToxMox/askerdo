import { answerLine } from "../../../server/ask-text.mjs";

// T3 v0.1.16 reserves a million positions per run. Keep both parts of
// the saved position without showing its zero padding. Unlike a count of
// loaded proposals this label survives paging. Only the receipt binds a send.
const stride = 1_000_000;
export function placementChoice(option: string, tasks: string[]) {
  return option + " (placement across tracks allowed for the session working on " +
    tasks.join(" or ") + " until that task closes)";
}

export function localNumber(item: Record<string, unknown>) {
  const n = item.ordinal;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0 || n >= Number.MAX_SAFE_INTEGER) return;
  return n < stride ? "L" + (n + 1) : "L" + Math.floor(n / stride) + "." + (n % stride);
}

export type TranscriptAnswer = {
  id: string; name: string; ask: string; pick: string; choice: string; note: string;
  amended?: boolean;
  // filed: the task a placement question's answer made or moved, its track, and its spot there in words that open with the track.
  board?: { test: boolean; track: string; requestId?: string | undefined; filed?: { task: string; track: string; where?: string | undefined } | undefined } | undefined;
};

// A model-supplied question, choice or name stays quoted data. A note is
// quoted too, so even a pasted answer cannot create another reply in a group.
const quote = (value: string) => JSON.stringify(value).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
function localLabel(id: string) {
  const parts = /^L([1-9]\d{0,9})(?:\.(0|[1-9]\d{0,5}))?$/.exec(id);
  if (!parts) return false;
  const ordinal = parts[2] === undefined ? Number(parts[1]) - 1 : Number(parts[1]) * stride + Number(parts[2]);
  return localNumber({ ordinal }) === id;
}
const question = /^Q[1-9]\d{0,8}$/;
const trackId = /^TR-[1-9]\d{0,8}$/;
const taskId = /^T-[1-9]\d{0,8}$/;
const reference = /^[a-zA-Z0-9_-]{1,80}$/;
const line = (s: string) => typeof s === "string" && !!s.trim() && s.length <= 512 &&
  !/[\u0000-\u001f\u007f-\u009f\u061c\u2028-\u202e\u2066-\u2069]/.test(s);
// Board choice text may be longer than a chat proposal and span lines.
// The encoder quotes it onto a single line, preserving the reviewed wording.
const unsafe = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u202a-\u202e\u2066-\u2069]/;
const boardText = (s: string) => typeof s === "string" && !!s.trim() && s.length <= 4096 && !unsafe.test(s);

// Pasted text brings line breaks and direction marks nobody can see. A break stays a break, and the rest goes,
// so a note is never refused for a character its writer cannot find.
export const cleanNote = (s: string) => s.replace(/\r\n?|[\u000b\u000c\u0085\u2028\u2029]/g, "\n")
  .replace(/[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u061c\u202a-\u202e\u2066-\u2069]/g, "");

// The user's own words to the board: any shape, up to the size the helper takes.
const boardNote = (s: string) => s.length <= 8000 && s.trim() === s && !unsafe.test(s);

export function transcriptText({ id, name, ask, pick, choice, note, board, amended }: TranscriptAnswer): string {
  if (amended && (!board || board.test)) return "";
  if (typeof id !== "string" || typeof pick !== "string" || typeof choice !== "string") return "";
  if (board ? typeof board.test !== "boolean" || !question.test(id) ||
      typeof board.track !== "string" || !(trackId.test(board.track) || (!board.track && !board.test && board.requestId === undefined)) ||
      (board.requestId !== undefined && (typeof board.requestId !== "string" || !reference.test(board.requestId))) ||
      (!pick && (board.test || board.requestId !== undefined)) :
      !localLabel(id)) return "";
  const filed = board?.filed, spot = filed?.where && filed.track && line(filed.where) && filed.where.startsWith(filed.track + " ") ? filed.where : filed?.track;
  if (filed && (board.test || !taskId.test(filed.task) || !(filed.track === "" || trackId.test(filed.track)))) return "";
  const validText = board ? boardText : line;
  if (!line(name) || !validText(ask) || typeof note !== "string" || (board ? !boardNote(note) : note.length > 512) ||
      (pick ? !/^[a-z]$/.test(pick) || !validText(choice) : !!choice || !note.trim())) return "";
  const heading = board ? (board.test ? "Test board" : "Board") + (board.track && " " + board.track) +
    (board.requestId ? " [" + board.requestId + "]" : "") : "AskerDo";
  const label = id + " (" + quote(name) + ")";
  const token = pick && id.replace(/^Q/, "") + pick;
  const said = answerLine(label, token, choice && quote(choice), note && quote(note), amended);
  return said ? heading + " · " + quote(ask) + "\n" + said + (filed ? "\nThe work is on the board as " + filed.task + (spot && " on " + spot) + "." : "") : "";
}

const literal = String.raw`"(?:[^"\\]|\\.)*"`;
const first = new RegExp("^(?:AskerDo|(Test board|Board)(?: (TR-[1-9]\\d{0,8}))?(?: \\[([a-zA-Z0-9_-]{1,80})\\])?) · (" + literal + ")$");
const second = new RegExp("^I answered ([LQ][1-9]\\d{0,9}(?:\\.\\d{1,6})?) \\((" + literal +
  ")\\): (?:(L?\\d{1,10}(?:\\.\\d{1,6})?[a-z]), (" + literal + ")\\.(?: My note: (" + literal + "))?|(" + literal + "))$");

const third = /^The work is on the board as (T-[1-9]\d{0,8})(?: on ((TR-[1-9]\d{0,8})(?: [^\n]+)?))?\.$/;

// Parse only our own complete lines. Reformatting checks the repeated
// number, canonical quoting and the distinction between a note and a pick.
export function readTranscript(text: string): TranscriptAnswer | undefined {
  // Two 4,096-character board fields and a note may each take six bytes per escape.
  if (typeof text !== "string" || !text || text.length > 104 * 1024) return;
  const lines = text.split("\n");
  const filed = lines.length === 3 ? third.exec(lines[2]!) : undefined;
  if (lines.length !== 2 && !filed) return;
  const reply = lines[1] ?? "";
  const amended = reply.startsWith("I changed my answer to ");
  const head = first.exec(lines[0] ?? ""), body = second.exec(reply.replace(/^I changed my answer to /, "I answered "));
  if (!head?.[4] || !body?.[1] || !body[2]) return;
  try {
    const value: TranscriptAnswer = {
      ...(amended && { amended: true }),
      id: body[1], name: JSON.parse(body[2]), ask: JSON.parse(head[4]),
      pick: body[3]?.slice(-1) ?? "", choice: body[4] ? JSON.parse(body[4]) : "",
      note: JSON.parse(body[5] ?? body[6] ?? '""'),
      ...(head[1] && { board: { test: head[1] === "Test board", track: head[2] ?? "", requestId: head[3], ...(filed && { filed: { task: filed[1]!, track: filed[3] ?? "", ...(filed[2] !== filed[3] && { where: filed[2] }) } }) } }),
    };
    if (transcriptText(value) === text) return value;
  } catch { return; }
}

export function answerKey(answer: TranscriptAnswer) {
  return answer.board ? answer.board.requestId : "local:" + answer.id;
}

export function duplicateAnswer(draft: string, text: string) {
  if (!draft || !text) return false;
  return text.split("\n\n").some(value => {
    // A board follow-up appends a prompt on a third line. Check only the
    // two-line answer here. The saved-message parser stays exact.
    const answer = readTranscript(value.split("\n", 2).join("\n"));
    if (!answer) return false;
    return ["I answered ", "I changed my answer to "].some(prefix => {
      const lineStart = prefix + answer.id + " (";
      return draft.startsWith(lineStart) || draft.includes("\n" + lineStart);
    });
  });
}
