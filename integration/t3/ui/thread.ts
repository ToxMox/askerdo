// The panel's one source: the thread view the local server of this window's PC gives, and the routes every press goes to
// (docs/t3/one-owner.md, "What the panel reads and sends"). No React here, so node can test it.
import type { AgentContexts, ProjectOption, ProjectDetail } from "./project.ts";
import type { AwayRun, Panel } from "./desktop.ts";
import { timestamp } from "./replyTrail.ts";
import { sys } from "./system.ts";
import { transcriptText } from "./transcript.ts";

export const PANEL = 1;
export type ThreadRef = { thread: string; environment: string };
type Who = { by: "thread" | "agent" | "other"; app?: "T3" | "Claude"; pc?: string; job?: string; agent?: string; since?: number; heard?: number };
export type QuestionRow = {
  id: string; version: number; name: string; title?: string; kind: "choice" | "go" | "look" | "todo" | "general"; blocking: boolean; path?: string;
  ask?: string; because?: string; pick?: string | null; options?: ProjectOption[]; detail?: ProjectDetail; readOnly?: true;
  prior?: { why: string; rulings: { id: string; name: string; quote: string; declined: string[] }[] };
  grants?: { pick: string; effects: string[] }; placement?: boolean; files?: { task?: string; name: string; about?: string };
  track?: string; askedAt?: number; pc?: string; back?: string; waiting?: { id: string; name?: string }[];
  // Asked elsewhere, and told in this thread's replies.
  elsewhere?: true;
};
export type AnswerRow = QuestionRow & { chosen: string | null; option?: string; note?: string; at?: number; amended?: true; how?: "typed" | "pressed" | "recorded" };
export type SleepRow = { id: string; version: number; name: string; kind?: QuestionRow["kind"]; ask?: string; wakes?: string; elsewhere?: true };
export type TypedRow = { message: string; question: string; pick: string; name?: string; why?: "question" | "mention" | "two"; stands?: string; at?: number;
  state: "saved" | "already" | "taken" | "changed" | "unclear" | "missing" | "missing-option" | "needs-words" | "unconfirmed" };
// What one saved answer says to the thread. The server keeps it until a window says T3 has it.
export type AnswerPost = { id: string; at: number; question: { id: string; name: string; ask: string }; pick?: string; option?: string; note?: string;
  amended?: true; track?: string; filed?: { task: string; track?: string; where?: string }; start?: undefined };
// What a thread starts from, on a track it took once its agents were done.
export type StartPost = { id: string; at: number; start: string; track: string; question?: undefined };
export type Post = AnswerPost | StartPost;
// What the thread saved by itself. at is the time shown, when the board's own mark of it.
export type SavedRow = { id: string; kind: "decision" | "fact" | "note"; title: string; at: number; when: string; words?: string;
  // A long note whole. Its title is only the start.
  text?: string; state: "saved" | "undone" | "replaced" };
// A handoff, a park or a pickup that waits for these agents. failed: why one that waited could not be done.
export type Letting = { action: "handoff" | "park" | "pickup"; track?: string; agents: string[]; failed?: string };
// takenBack: the thread that asked it closed it itself, and why. stands: the question that takes its place.
export type DroppedRow = { id: string; version: number; name: string; kind?: QuestionRow["kind"]; ask?: string; takenBack?: { reason: string; noGo?: true; at?: number; stands?: { id: string; name?: string } } };
export type Over = { reason: "taken" | "finished" | "dropped" | "handed" | "released"; track: string; name?: string; at?: number; by?: Who; parked?: boolean };
type Track = Omit<Panel["track"], "inHand"> & { version: number; since?: number; workstream?: string; workstreamName?: string; path: string };
// A newer AskerDo than the one installed on this PC, the update to it at work, or its end. `at`: when it ended. `steps`: the ones
// this PC needs, in their order. `part` of `of`: how far the step at work is. `waits`: the T3 whose screens come later.
export type Release = { version: string; state: "available" | "working" | "installed" | "failed" | "board" | "owner"; notes?: string[]; page?: string; step?: string; steps?: string[];
  part?: number; of?: number; had?: number; total?: number; says?: string; at?: number; waits?: string; board?: { at: string; runs: string; needs: string } };
export type ThreadView = {
  v: number; thread: string; owner?: string; live: boolean; now: number; at: { board?: number; t3?: number };
  board: "ready" | "away" | "none"; host: { here?: boolean; pc?: string; known?: boolean };
  // What is in the way, and what the user can do about it.
  notice?: { is: string; says: string }; saved?: SavedRow[];
  letting?: Letting;
  track: Track | null; working: { id: string; name: string; state: "running" | "unconfirmed"; who: Who; elsewhere?: true }[];
  questions: QuestionRow[]; asleep: SleepRow[]; answers: AnswerRow[]; dropped: DroppedRow[]; typed: TypedRow[];
  agents: (Who & { state: string; ended?: number; tasks: { id: string; name: string }[] })[];
  handoffs: { id: string; status: string; focus: string; at?: number; path: string }[];
  repos?: string[]; settings?: Partial<Panel>; over?: Over; t3?: { folder?: string; provider?: string; busy?: boolean; contexts?: AgentContexts; away?: AwayRun[]; dispatched?: { dispatch: string; task: string }[]; at?: number };
  reader?: { state: "paired" | "connecting" | "blocked" | "off" | "ended" | "none" | "elsewhere"; says?: string }; post: Post[];
};
type Saved = { view?: ThreadView; posts?: boolean };
export type AnswerReply = Saved & ({ status: "saved"; post?: AnswerPost; to?: { track?: string; pc?: string }; notFiled?: string } |
  { status: "already" | "taken"; stands: { pick?: string; text?: string } } | { status: "changed"; is: string; version: number } | { status: "refused"; why: string });
export type AsideReply = Saved & ({ status: "saved"; version?: number; record?: string } | { status: "changed"; is: string; version: number } | { status: "refused"; why: string } |
  { status: "ask-thread"; ask: Ask });
export type Ask = { action: string; track?: string; record?: string };
export type TrackReply = Saved & ({ status: "saved"; track: string; start?: string } | { status: "waiting"; track: string; agents: string[] } |
  { status: "changed"; track: string | null; version?: number } | { status: "refused"; why: string } | { status: "ask-thread"; ask: Ask });

// off: this PC's AskerDo does not answer. old: it is of another version. told: it answered, with a reason.
export class DoorError extends Error {
  kind: "off" | "old" | "told";
  constructor(kind: DoorError["kind"], message = "AskerDo on this " + sys.pc + " does not answer.") { super(message); this.kind = kind; }
}
export type ReadText = (path: string, signal?: AbortSignal) => Promise<string | undefined>;
export type Door = ReturnType<typeof createDoor>;
const TIMEOUT = 15000;

// readText reads a file of this window's own PC, through its own T3.
export function createDoor(readText: ReadText, send: typeof fetch = (...args) => fetch(...args)) {
  let door: { port: number; key: string; until: number } | undefined;
  async function find(signal?: AbortSignal) {
    const text = await readText("~/.askerdo/t3/panel.json", signal).catch(() => undefined);
    try {
      const { v, port, key, until } = JSON.parse(text ?? "null") ?? {};
      if (Number.isInteger(port) && port > 0 && port < 65536 && typeof key === "string" && key) {
        if (v !== PANEL) throw new DoorError("old", "AskerDo needs its update");
        return door = { port, key, until: typeof until === "number" ? until : Infinity };
      }
    } catch (error) { if (error instanceof DoorError) throw error; }
    throw new DoorError("off");
  }
  return {
    async call<T>(route: string, { thread, environment }: ThreadRef, body: object = {}, { press = false, signal }: { press?: boolean; signal?: AbortSignal } = {}): Promise<T> {
      const text = JSON.stringify({ v: PANEL, thread, environment, draws: ["todo"], ...body });
      for (let again = false; ; again = true) {
        const { port, key } = (!again && door && Date.now() < door.until && door) || await find(signal);
        let response: Response;
        const timeout = AbortSignal.timeout(TIMEOUT);
        try {
          response = await send(`http://127.0.0.1:${port}/t3/${route}`, { method: "POST", credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer",
            // A browser finishes a small press even when its window closes.
            keepalive: press && text.length < 16000, signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + key }, body: text });
        } catch (error) {
          // The server took another port. A press that ran out of time may have been saved, so it is not sent twice.
          if (!again && error instanceof TypeError) continue;
          throw new DoorError("off");
        }
        if (response.status === 403 && !again) continue;
        const reply = await response.json().catch(() => undefined) as { ok?: boolean; result?: T; error?: string; data?: { v?: number } } | undefined;
        if (reply?.ok) return reply.result as T;
        throw response.status === 409 && reply?.data?.v !== undefined ? new DoorError("old", reply.error) :
          response.status === 403 || response.status === 503 ? new DoorError("off", reply?.error) : new DoorError("told", reply?.error);
      }
    },
  };
}

export async function sha(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
// Names this thread in every message AskerDo posts to it, whichever provider, folder or PC it has by then.
export const threadHash = ({ thread, environment }: ThreadRef) => sha(JSON.stringify(["askerdo-thread", environment, thread]));
export const statePath = async (thread: string) => "~/.askerdo/t3/threads/" + await sha(thread) + ".json";

const list = <T,>(value: T[] | undefined): T[] => Array.isArray(value) ? value : [];
// The last known state from the file on the thread's own PC, for a window whose local server cannot say. It is only looked at:
// nothing in it is pressed and no message in it is sent.
export function viewOfState(text: string | undefined, thread: string): ThreadView | undefined {
  let file: { v?: number; thread?: string; board?: { at: number; part: Partial<ThreadView> }; t3?: ThreadView["t3"]; over?: Over; letting?: Letting } | undefined;
  try { file = JSON.parse(text ?? "null") ?? undefined; } catch { return; }
  if (file?.v !== PANEL || file.thread !== thread || !file.board) return;
  const { at, part } = file.board;
  return { v: PANEL, thread, live: false, now: at, at: { board: at, ...(file.t3?.at && { t3: file.t3.at }) }, board: "away", host: {}, track: part.track ?? null, working: list(part.working),
    questions: list(part.questions), asleep: list(part.asleep), answers: list(part.answers), dropped: list(part.dropped), typed: [], agents: list(part.agents), handoffs: list(part.handoffs),
    ...(part.settings && { settings: part.settings }), ...(part.saved && { saved: list(part.saved) }), ...(file.over && { over: file.over }), ...(file.letting && { letting: file.letting }), ...(file.t3 && { t3: file.t3 }), post: [] };
}

// A read that began earlier can end later. What the clock alone moved is no news.
export const newer = (now: ThreadView | undefined, next: ThreadView) => !now || next.now >= now.now;
const facts = ({ now: _, at: __, ...rest }: ThreadView) => JSON.stringify(rest);
export const sameView = (a: ThreadView, b: ThreadView) => facts(a) === facts(b);

const cut = (text: string, max: number) => text.length > max ? text.slice(0, max - 3).trimEnd() + "..." : text;
// The words a saved answer sends, the same from whichever window posts it.
export function postText(post: Post) {
  if (post.start !== undefined) return post.start;
  const { question: { id, name, ask }, pick = "", option = "", note = "", amended, track = "", filed } = post;
  return transcriptText({ id, name: cut(name.replace(/\s+/g, " "), 500), ask: cut(ask, 4000), pick, choice: pick ? cut(option, 4000) : "", note: note.trim(),
    board: { test: false, track, ...(filed && { filed: { task: filed.task, track: filed.track ?? "", ...(filed.where && { where: filed.where }) } }) }, ...(amended && { amended }) });
}
type Message = { id?: unknown; role?: unknown; text?: unknown; createdAt?: unknown };
// Whether the thread already has this message: one of ours that says it, sent since it was saved.
export function alreadySaid(post: Post, messages: readonly unknown[] | undefined) {
  const { at } = post, line = post.start ?? "\n" + (post.amended ? "I changed my answer to " : "I answered ") + post.question!.id + " (";
  return !!(messages as readonly Message[] | undefined)?.some(row => row?.role === "user" && typeof row.id === "string" && row.id.startsWith("askerdo:") &&
    typeof row.text === "string" && row.text.includes(line) && timestamp(row.createdAt) >= at - 60000);
}
