// One place that answers every question this chat can see: from the chat, the
// message box and the panel. It keeps what the user typed and what became of
// each press, so a card can move between those places without losing either.
import type { AskedPlaces } from "./asked.ts";
import type { Delivery } from "./delivery";
import type { Choice, Panel } from "./desktop";
import type { AnsweredQuestion, ProjectClient, ProjectDetail, ProjectOption, ProjectQuestion, ProjectSaved, Seen, SetAside, TypedAnswer } from "./project";
import { keepDrafts, readDrafts, type Draft, type Drafts } from "./drafts.ts";
import { beat, standingOf, type Standing } from "./standing.ts";
import { alreadySaid, postText, type AnswerPost, type DroppedRow, type Post, type SavedRow } from "./thread.ts";
import { cleanNote } from "./transcript.ts";

export type Kind = ProjectQuestion["kind"];
export type AskCard = {
  id: string; name: string; title?: string | undefined; kind: Kind; blocking: boolean; ask: string; because: string; pick: string | null;
  options: ProjectOption[]; detail?: ProjectDetail | undefined;
  waiting: { id: string; name?: string }[];
  prior?: { why: string; rulings: { id: string; name: string; quote: string; declined: string[] }[] } | undefined;
  grants?: { pick: string; effects: string[] } | undefined;
  placement?: boolean; files?: { task?: string; name: string; about?: string } | undefined;
  back?: string | undefined; askedAt?: number | undefined;
  track?: string | undefined; trackName?: string | undefined; project?: string | undefined; pc?: string | undefined;
  // Asked by this chat, or on the track it holds.
  mine: boolean;
  // Names this wording. A reworded question is a new card.
  receipt: string;
  // A sample has no board behind it.
  via: { question: ProjectQuestion; client: ProjectClient } | undefined;
};
export type { Draft };
export type Outcome = {
  // here: it was first answered in this window, so it keeps its place in the panel when it is changed.
  here?: boolean;
  id: string; receipt: string; card: AskCard; state: "saving" | "saved" | "problem"; did: "answer" | "change" | "snooze" | "drop";
  pick?: string | null; choice?: string; note?: string; detail: string;
  // The message that tells the thread. waits: T3 has not taken it yet, and it goes by itself once T3 does.
  message?: { operation: string; text: string; posts: readonly Post[]; waits?: boolean; client: ProjectClient } | undefined;
  // The message to put in the draft when the chat was not told.
  draft?: { text: string; prefix: string } | undefined;
  undo?: Seen & { client: ProjectClient; action: "wake" | "reopen" } | undefined;
  // Set while nobody knows whether the board has it: reads the question again and says what stands.
  check?: (() => Promise<void>) | undefined;
};
export const NOTE_MAX = 8000;
// What the message box says once words are in the draft. Anything else is why they are not.
export const drafted = "Added to the draft. Review before sending.";

const empty: Draft = { note: "" };
export type DeskStore = ReturnType<typeof createDeskStore>;
export type DeskState = ReturnType<DeskStore["snapshot"]>;
// chat: keeps its drafts over a reload. A sample has none.
export function createDeskStore(chat = "") {
  const listeners = new Set<() => void>(), sought = new Set<string>();
  let drafts: Map<string, Draft & { id: string }> = chat ? readDrafts(chat) : new Map(), stored: Drafts = drafts, outcomes = new Map<string, Outcome>();
  let held: readonly string[] = [], hidden: ReadonlySet<string> = new Set(), above: string | undefined, folded: ReadonlySet<string> = new Set();
  let current = { drafts, outcomes, held, hidden, above, folded };
  const publish = () => {
    if (chat) { keepDrafts(chat, stored, drafts); stored = drafts; }
    current = { drafts, outcomes, held, hidden, above, folded }; for (const listener of listeners) listener();
  };
  const bounded = <T>(map: Map<string, T>) => { if (map.size > 200) map.delete(map.keys().next().value!); return map; };
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    snapshot: () => current,
    draft: (receipt: string): Draft => drafts.get(receipt) ?? empty,
    edit({ id, receipt }: Pick<AskCard, "id" | "receipt">, next: Partial<Draft>) {
      drafts = bounded(new Map(drafts).set(receipt, { ...drafts.get(receipt) ?? empty, ...next, id }));
      publish();
    },
    // A change of a saved answer starts from that answer. It is kept over a reload only once the user edits it.
    begin({ id, receipt }: Pick<AskCard, "id" | "receipt">, { pick, note }: Draft) {
      drafts = stored = bounded(new Map(drafts).set(receipt, { pick, note, from: note, id }));
      publish();
    },
    forget(receipt: string) { drafts = new Map(drafts); drafts.delete(receipt); publish(); },
    hold(receipt: string, on: boolean) {
      held = on ? [...held.filter(r => r !== receipt), receipt] : held.filter(r => r !== receipt);
      publish();
    },
    hide(receipt: string) { hidden = new Set([...hidden, receipt]); publish(); },
    // The question drawn above the message box now, so the line in the band need not repeat it.
    raise(id: string | undefined) { if (above !== id) { above = id; publish(); } },
    // The questions the user folded away in the band, each as it stood then. Any other one brings the line back.
    fold(keys: readonly string[]) { folded = new Set(keys); publish(); },
    settle(outcome: Outcome) {
      outcomes = bounded(new Map(outcomes).set(outcome.id, { ...outcome, here: outcomes.get(outcome.id)?.here ?? !outcome.receipt.startsWith(outcome.id + "@") }));
      if (outcome.state === "saved") {
        // One put to sleep comes back, and then what was written on it is still wanted.
        if (outcome.did !== "snooze") drafts = new Map([...drafts].filter(([receipt, row]) => row.id !== outcome.id && receipt !== outcome.receipt));
        held = held.filter(r => r !== outcome.receipt);
      }
      publish();
    },
    // A question open in another version than the one pressed is asked anew, so what became of that press leaves with it.
    seen(at: (id: string) => string | undefined) {
      const next = new Map(outcomes);
      for (const [id, row] of outcomes) {
        const now = at(id);
        if (row.state !== "saving" && now?.startsWith("open:") && now !== "open:" + row.receipt) next.delete(id);
      }
      if (next.size === outcomes.size) return;
      outcomes = next;
      publish();
    },
    // A draft whose question no list has any more: the board says whether it is gone for good.
    async tidy(listed: (id: string) => boolean, ask: (id: string) => Promise<Standing | undefined>) {
      for (const id of new Set([...drafts.values()].map(row => row.id))) {
        if (listed(id) || sought.has(id)) continue;
        sought.add(id);
        const stands = await ask(id);
        if (!stands) sought.delete(id);
        else if (stands.is === "gone" || stands.is === "dropped") { drafts = new Map([...drafts].filter(([, row]) => row.id !== id)); publish(); }
      }
    },
    // The user came back to the list, so an answer it has under Answered no longer stands among the open questions.
    leave(listed: ReadonlySet<string>) {
      const rows = [...outcomes.values()].filter(row => row.here && row.card.mine && row.state === "saved" && !row.message?.waits &&
        (row.did === "answer" || row.did === "change") && listed.has(row.id));
      if (!rows.length) return;
      outcomes = new Map(outcomes);
      for (const row of rows) outcomes.set(row.id, { ...row, here: false });
      publish();
    },
    dismiss(id: string) { outcomes = new Map(outcomes); outcomes.delete(id); publish(); },
  };
}
const stores = new Map<string, DeskStore>();
export function deskStore(chat: string) {
  let store = stores.get(chat);
  if (!store) {
    store = createDeskStore(chat);
    if (stores.size >= 30) stores.delete(stores.keys().next().value!);
  } else stores.delete(chat);
  // The one used longest ago goes first, never one on screen.
  stores.set(chat, store);
  return store;
}

export function cardOf(question: ProjectQuestion, client: ProjectClient): AskCard | undefined {
  if (question.readOnly !== undefined) return;
  const { id, name, title, kind, blocking, ask, because, pick, options, detail, prior, grants, placement, files, back, askedAt, from, waiting = [] } = question;
  return { id, name, title, kind, blocking, ask, because, pick, options, detail, prior, grants, files, back, askedAt, waiting,
    ...(placement && { placement }), track: from.track, trackName: from.trackName, project: from.project, pc: from.pc, mine: from.thisChat,
    receipt: question.receipt ?? JSON.stringify([id, name, ask, options]), via: { question, client } };
}
export const answerReceipt = ({ id, version }: { id: string; version: number }) => id + "@" + version;
// An answer already saved, opened again to change it.
export function answeredCard({ id, name, kind, ask, options, version, path }: AnsweredQuestion, client: ProjectClient): AskCard {
  return { id, name, kind, blocking: false, ask, because: "", pick: null, options, waiting: [], mine: true, receipt: answerReceipt({ id, version }),
    via: { client, question: { id, version, name, kind, blocking: false, from: { thisChat: true }, path, ask, because: "", pick: null, options } } };
}
export function sampleCard({ id, name, blocking, ask, because, pick, options }: Choice, track: Panel["track"]): AskCard {
  return { id, name, kind: "choice", blocking, ask, because, pick, options, waiting: [], track: track.id, trackName: track.name, mine: true,
    receipt: "sample/" + id, via: undefined };
}

// Every open question that holds up this chat's work, wherever its words come from. What can be answered here comes first.
export type Gate = Pick<AskCard, "id" | "name" | "kind" | "blocking" | "ask" | "because" | "waiting">;
export function gatesOf(panel: Panel | undefined, desk: Desk | undefined): Gate[] {
  const found = new Map<string, Gate>();
  const add = (gate: Gate) => { if (gate.waiting.length && !found.has(gate.id)) found.set(gate.id, gate); };
  for (const card of desk?.cards ?? []) if (card.mine) add(card);
  // A sample has no desk.
  for (const { waiting = [], look, review, ...question } of panel?.questions ?? []) add({ ...question, waiting, kind: review?.kind ?? (look ? "look" : "choice") });
  return [...found.values()].sort((a, b) => Number(b.blocking) - Number(a.blocking));
}

export const token = (id: string, pick: string) => id.replace(/^Q/, "") + pick;
export const free = (card: AskCard) => !card.options.length;
// The b of these kinds means nothing without the user's words.
export const saysWhat: Partial<Record<AskCard["kind"], string>> = { look: "Say what is off.", todo: "Say what went wrong." };
// Why the answer cannot go yet, in the user's words, or nothing.
export function lacks(card: AskCard, { pick, note }: Draft): string | undefined {
  if (free(card)) return note.trim() ? undefined : "Write your answer first.";
  if (!pick) return "Pick an answer first.";
  if (saysWhat[card.kind] && pick === "b" && !note.trim()) return saysWhat[card.kind];
}
export function talkMessage(card: AskCard, { pick, note }: Draft) {
  const quote = (s: string) => JSON.stringify(s);
  const prefix = "About AskerDo " + card.id + " " + quote(card.ask);
  const option = card.options.find(o => o.type === pick);
  const open = " I have not decided. Keep the question open and do not take action.";
  return { prefix, text: note.trim() ? prefix + (option ? ", option " + option.type + " " + quote(option.option) : "") + ":\n\n" + note.trim() + "\n\n" + open.trim() :
    prefix + (option ? ", please explain option " + option.type + " " + quote(option.option) + " and its tradeoffs." : ", talk it through with me first.") + open };
}

async function digest(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export type DeskHost = {
  store: DeskStore; delivery?: Delivery | undefined; draft?: ((text: string, prefix: string) => string) | undefined;
  refresh: () => Promise<void>;
  // The user's setting: one press on an answer sends it. Every surface asks the host, and one that does not know asks twice.
  once: boolean;
  // The cards are an old read. Nothing goes to the board until a new one.
  readonly away?: boolean | undefined;
  // T3's own question box, while it waits for the user. Its answer is the thread's to record, so the card folds under it.
  readonly box?: { answer: (text: string) => Promise<boolean> } | undefined;
  // Takes a sample's answer. Nothing is saved or sent.
  sample?: ((id: string, pick: string) => void) | undefined;
};
const lost = "The board did not confirm this and cannot be read now, so it may or may not be saved.";
const unsent = "It did not reach the board, so nothing was saved. Send it again.";

// A press whose reply was lost: the board is read again, and what stands there is what the card says.
async function readBack(host: DeskHost, client: ProjectClient, base: Omit<Outcome, "state" | "detail">, said: (stands: Standing) => Partial<Outcome> & Pick<Outcome, "state" | "detail"> | undefined): Promise<void> {
  const { store } = host;
  store.settle({ ...base, state: "saving", detail: "No answer from the board. Reading the question again." });
  const stands = await standingOf(client, base.id);
  if (!stands) return store.settle({ ...base, state: "problem", detail: lost, check: () => readBack(host, client, base, said) });
  const now = said(stands);
  if (now) store.settle({ ...base, ...now });
  else store.dismiss(base.id);
}
const outside = (card: AskCard, to: { pc?: string } | undefined) =>
  (card.trackName ?? card.track ?? "The thread that asked") + " picks it up" + (to?.pc ? " on " + to.pc : "") + ".";
const operationOf = (posts: readonly Post[]) => "board:" + posts[0]!.id;
const prefixOf = ({ question, start }: Post) => question ? "I answered " + question.id + " (" + JSON.stringify(question.name.replace(/\s+/g, " ")) : start.split("\n", 1)[0]!;
// Said while the message waits: what holds it, and that nothing is left to do.
export const waitsFor = (why: string | null | undefined) => "Saved. The thread has not been told yet. " + (why ? why + " " : "") + "It goes by itself as soon as T3 takes it.";

type Told = { post: AnswerPost; settle: (detail: string, extra?: Partial<Outcome>) => void };
async function save(host: DeskHost, card: AskCard, draft: Draft, change: boolean): Promise<Told | undefined> {
  const { store } = host;
  const pick = free(card) ? null : draft.pick ?? null, note = cleanNote(draft.note).trim();
  const choice = card.options.find(o => o.type === pick)?.option ?? "";
  const base = { id: card.id, card, receipt: card.receipt, did: change ? "change" as const : "answer" as const, pick, choice, note };
  store.settle({ ...base, state: "saving", detail: "" });
  if (!card.via) {
    if (pick) host.sample?.(card.id, pick);
    store.settle({ ...base, state: "saved", detail: "A sample. Nothing was saved or sent." });
    return;
  }
  const { client, question } = card.via;
  let result: ProjectSaved;
  try { result = change ? await client.change(question, pick, note) : await client.answer(question, pick, note); }
  catch {
    // The server keeps what the thread has to hear, so a saved one needs no message from here.
    await readBack(host, client, base, stands => {
      if (stands.is === "answered" && stands.pick === pick && stands.note === note) return { state: "saved", detail: card.mine ? "The board has it. The thread is told by itself." : outside(card, undefined) };
      if (stands.is === (change ? "answered" : "open") && stands.version === question.version) return { state: "problem", detail: unsent };
      return { state: "problem", detail: stands.is === "answered" ? beat(question.id, stands.pick) : "It changed before your answer arrived. Nothing was saved. Read it again." };
    });
    return;
  }
  if (result.status !== "saved") {
    store.settle({ ...base, state: "problem", detail: result.status === "refused" ? result.why : "It changed before your answer arrived. Nothing was saved. Read it again." });
    return;
  }
  const { to, already, post } = result, filed = post?.filed;
  const more = filed ? " " + (card.files?.name ?? "The task") + " is now " + filed.task + (filed.track ? " on " + (filed.where || filed.track) : "") + "." :
    result.notFiled ? " The task was not filed: " + result.notFiled : "";
  const settle: Told["settle"] = (detail, extra = {}) => store.settle({ ...base, state: "saved", detail: detail + more, ...extra });
  if (post) { settle("Saved. Telling the thread."); return { post, settle }; }
  settle(already ? "The board already had this answer." : outside(card, to));
}

const busy = new WeakMap<DeskStore, Set<string>>();
// Saves each answer on the board, then sends this thread one message for all of them. A question already on its way is left
// alone, so a second press does nothing. While T3's own question box is open the answer goes in there instead.
export async function sendAnswers(host: DeskHost, cards: readonly AskCard[], change = false) {
  const { store } = host;
  if (host.away) return;
  let active = busy.get(store);
  if (!active) busy.set(store, active = new Set());
  const mine = cards.filter(card => !active.has(card.id) && !lacks(card, store.draft(card.receipt)));
  for (const card of mine) active.add(card.id);
  try {
    const told: Told[] = [];
    // What stands on each card now is what was pressed, whatever is typed while the first ones save.
    const pressed = mine.map(card => [card, store.draft(card.receipt)] as const);
    for (const [card, draft] of pressed) {
      const row = await save(host, card, draft, change);
      if (row) told.push(row);
    }
    const client = mine[0]?.via?.client;
    if (told.length && client) {
      const posts = told.map(row => row.post), { detail, ...extra } = await tell(host, client, posts);
      for (const row of told) row.settle(detail, extra);
    }
  } finally {
    for (const card of mine) active.delete(card.id);
    void host.refresh().catch(() => {});
  }
}

// Posts what the saved answers say and tells the server how that went, so another window does the rest or nothing.
async function tell({ delivery, box }: Pick<DeskHost, "delivery" | "box">, client: ProjectClient, posts: readonly Post[]): Promise<Pick<Outcome, "detail" | "message" | "draft">> {
  const settled = (step: "sent" | "unsent") => Promise.all(posts.map(post => client.told(post.id, step).catch(() => {})));
  const text = posts.map(postText).join("\n\n"), operation = operationOf(posts), prefix = prefixOf(posts[0]!);
  const message = { operation, text, posts, client };
  if (box) {
    // The thread waits inside its turn on T3's box, so the answer is what the box gets and no message goes beside it.
    if (await box.answer(text).catch(() => false)) { await settled("sent"); return { detail: "Saved, and answered in T3's question box." }; }
    await settled("unsent");
    return { detail: waitsFor("T3's question box is open."), message: { ...message, waits: true } };
  }
  if (!delivery) { await settled("unsent"); return { detail: waitsFor("This window cannot reach the thread now."), message: { ...message, waits: true } }; }
  try {
    const reply = await delivery.send(operation, text, prefix, { pressed: true, answer: true });
    if (reply.accepted) { await settled("sent"); return { detail: "Saved. " + reply.detail, message }; }
    // An id without a yes means T3 may have it. The next read looks for it in the thread before anything goes again.
    if (reply.messageId) return { detail: "Saved, but T3 did not confirm the message. AskerDo looks for it in the thread, and sends it again only if it is not there.", message: { ...message, waits: true } };
    await settled("unsent");
    return { detail: waitsFor(reply.detail), message: { ...message, waits: true } };
  } catch { return { detail: waitsFor("T3 did not answer."), message: { ...message, waits: true } }; }
}

// Sends what was saved for this thread and never got to it: the window closed first, or the T3 that runs the thread was off.
// The server hands each one to one window, and T3 takes one message of each name. A hidden window sends it too.
const late = new Set<string>();
export async function tellLate({ store, delivery }: Pick<DeskHost, "store" | "delivery">, client: ProjectClient, posts: readonly Post[], messages: readonly unknown[] | undefined) {
  if (!delivery || delivery.closed || !messages) return;
  const settle = (id: string, question: string | undefined, detail: string) => {
    const outcome = question && store.snapshot().outcomes.get(question);
    if (outcome && outcome.message?.waits) store.settle({ ...outcome, detail: "Saved. " + detail, message: { ...outcome.message, operation: "board:" + id, waits: false } });
  };
  for (const { id, question } of posts) {
    if (late.has(id)) continue;
    late.add(id);
    try {
      const { yours, post, told } = await client.told(id, "start");
      // It read the answer from the board first, so its card must not go on saying that it waits.
      if (told) settle(id, question?.id, "The thread has it.");
      if (!yours || !post) continue;
      const text = postText(post), known = alreadySaid(post, messages);
      const reply = known ? { accepted: true, detail: "The thread has it." } : await delivery.send("board:" + id, text, prefixOf(post), { pressed: true, answer: true });
      await client.told(id, reply.accepted ? "sent" : "unsent");
      if (reply.accepted) settle(id, question?.id, reply.detail);
    } catch { /* The next read offers it again. */ } finally { late.delete(id); }
  }
}

// Where a saved answer is on its way to the thread, read from T3 itself, and the press that sends a waiting one now.
export function deliveryOf(outcome: Outcome, { store, delivery }: Pick<DeskHost, "store" | "delivery">): { detail: string; draft?: true; now?: { label: string; send: () => Promise<string> } } | undefined {
  const { message } = outcome;
  if (!message || !delivery || outcome.state !== "saved") return;
  const { now } = delivery, sent = delivery.fate?.(message.operation);
  switch (sent?.status) {
    case "received": return { detail: "Saved. The thread has it." };
    case "joining": return { detail: "Saved. The thread has not seen it yet. It reads it at its next step." };
    case "queued": return { detail: "Saved. The thread has not seen it yet. It waits in T3's queue.", ...(now && { now: { label: now.stops ? "Stop this turn and send it now" : "Send it now",
      send: async () => await now.send(sent.id).catch(() => false) ? "" : "T3 did not send it. Look at T3's queue." } }) };
    case "cancelled": case "rolled_back": return { detail: "Saved, but the message was cancelled in T3, so the thread was not told.", draft: true };
    case "failed": case "interrupted": return { detail: "Saved. The thread has it, but that turn stopped early." };
  }
  if (message.waits && delivery.releasable) return { detail: outcome.detail, now: { label: "Send it now and start T3's queue", async send() {
    const reply = await delivery.send(message.operation, message.text, prefixOf(message.posts[0]!), { pressed: true, answer: true, release: true });
    if (!reply.accepted) return reply.detail;
    store.settle({ ...outcome, message: { ...message, waits: false }, detail: "Saved. " + reply.detail });
    for (const post of message.posts) await message.client.told(post.id, "sent").catch(() => {});
    return "";
  } } };
}

export async function setAside(host: DeskHost, card: AskCard, how: SetAside, when = "") {
  if (!card.via || host.away) return;
  const { store } = host, { client, question } = card.via;
  const base = { id: card.id, card, receipt: card.receipt, did: how.action };
  const done = (version: number | undefined): Pick<Outcome, "state" | "detail" | "undo"> => ({ state: "saved", detail: how.action === "drop" ? "Dropped. Nobody will ask it again." : "Asleep until " + when + ".",
    ...(version !== undefined && { undo: { id: card.id, version, client, action: how.action === "drop" ? "reopen" as const : "wake" as const } }) });
  store.settle({ ...base, state: "saving", detail: "" });
  try {
    const result = await client.setAside(question, how);
    store.settle({ ...base, ...(result.status === "saved" ? done(result.version) :
      { state: "problem" as const, detail: result.status === "refused" ? result.why : "It changed first. Nothing was done. Read it again." }) });
  } catch {
    await readBack(host, client, base, stands => stands.is === (how.action === "drop" ? "dropped" : "asleep") ? done(stands.version) :
      { state: "problem", detail: stands.is === "open" ? "It did not reach the board, so nothing changed. Try again." : "It changed first. Nothing was done." });
  }
  void host.refresh().catch(() => {});
}
export async function takeBack(host: DeskHost, outcome: Outcome) {
  const { undo } = outcome;
  if (!undo || host.away) return;
  host.store.settle({ ...outcome, state: "saving", undo: undefined });
  try {
    const result = await undo.client.restore(undo);
    if (result.status === "saved") host.store.dismiss(outcome.id);
    else host.store.settle({ ...outcome, undo: undefined, state: "problem", detail: result.status === "refused" ? result.why : "It changed first. Check it on the board." });
  } catch {
    const { state: _, detail: __, ...base } = outcome;
    await readBack(host, undo.client, { ...base, undo: undefined }, stands => stands.is === "asleep" || stands.is === "dropped" ?
      { state: "saved", detail: "It did not reach the board, so nothing changed. Try again.", undo: { ...undo, version: stands.version } } : undefined);
  }
  void host.refresh().catch(() => {});
}
// Sends the user's words about a question. It stays open. A busy composer gets a draft instead.
export async function talk(host: DeskHost, card: AskCard) {
  const { store, delivery, draft } = host;
  const { text, prefix } = talkMessage(card, store.draft(card.receipt));
  if (delivery && !delivery.blocked) {
    try {
      const reply = await delivery.send("board:" + await digest(text + Date.now()), text, prefix);
      if (reply.accepted) {
        store.edit(card, { note: "" });
        return reply.detail + " The question stays open.";
      }
      return reply.detail;
    } catch { return "T3 did not confirm the message. Check the thread before sending it again."; }
  }
  return draft ? draft(text, prefix) : "This thread cannot take a message right now.";
}

// What a question put aside still shows of itself. A board one version behind sends neither.
type Shape = { kind?: Kind | undefined; ask?: string | undefined };
export type Desk = {
  host: DeskHost;
  // T3's own question box is open in this thread.
  boxed?: boolean | undefined;
  // Set while the last read stands in for the board: when it was read, if known.
  away?: { at: number | undefined } | undefined;
  // Every open question this page can answer, this chat's own first.
  cards: readonly AskCard[];
  // told: its message has not reached the thread yet.
  answered: readonly (AnsweredQuestion & { untold?: true })[]; client?: ProjectClient | undefined;
  // wake: empty once it is awake, else why not.
  asleep: readonly ({ id: string; name: string; wakes: string; wake: () => Promise<string> } & Shape)[];
  dropped: readonly (Seen & { name: string; takenBack?: DroppedRow["takenBack"] } & Shape)[];
  typed: readonly TypedAnswer[];
  // What the thread saved by itself, and the reply each belongs under.
  asked?: readonly SavedRow[] | undefined; askedAt?: AskedPlaces | undefined;
  // Tasks a question can sleep until.
  tasks: readonly { id: string; name: string }[];
};

// What one question looks like now, wherever it is drawn. The board's word comes first. A press adds only what the board
// cannot say: that it is on its way, that it failed, or how its message travels.
export type Slot = { at: "open"; card: AskCard; outcome?: Outcome | undefined } | { at: "saving" | "aside"; outcome: Outcome } |
  { at: "answered"; row: Desk["answered"][number]; client: ProjectClient; outcome?: Outcome | undefined; beaten?: string | undefined } | { at: "asleep"; row: Desk["asleep"][number] } |
  { at: "dropped"; row: Desk["dropped"][number]; client: ProjectClient };
export function slotOf(desk: Pick<Desk, "cards" | "answered" | "client" | "asleep" | "dropped">, state: DeskState, id: string): Slot | undefined {
  const card = desk.cards.find(row => row.id === id), outcome = state.outcomes.get(id);
  // The board names a press by its question and version, so a read that has not caught up draws the press.
  if (card && !(outcome?.state === "saved" && outcome.receipt === card.receipt)) return { at: "open", card, outcome: outcome?.receipt === card.receipt ? outcome : undefined };
  const row = desk.answered.find(row => row.id === id);
  if (row && desk.client) {
    const same = !!outcome && (outcome.did === "answer" || outcome.did === "change") && row.pick === (outcome.pick ?? null) && row.note === (outcome.note ?? "");
    return { at: "answered", row, client: desk.client, outcome: (same && outcome.state === "saved") || outcome?.receipt === answerReceipt(row) ? outcome : undefined,
      // A press that failed or was never confirmed is settled by the answer the board has now.
      beaten: !same && outcome?.state === "problem" && outcome.did === "answer" ? beat(id, row.pick) : undefined };
  }
  const sleeping = desk.asleep.find(row => row.id === id);
  if (sleeping) return { at: "asleep", row: sleeping };
  const dropped = desk.dropped.find(row => row.id === id);
  if (dropped && desk.client) return { at: "dropped", row: dropped, client: desk.client };
  return outcome && { at: outcome.did === "snooze" || outcome.did === "drop" ? "aside" : "saving", outcome };
}
// What the desk itself says of a question, for the store to drop what the board has overtaken.
export function standsAt(desk: Pick<Desk, "cards" | "answered">, id: string) {
  const card = desk.cards.find(row => row.id === id);
  if (card) return "open:" + card.receipt;
  const row = desk.answered.find(row => row.id === id);
  return row && answerReceipt(row);
}
// Words typed against an earlier wording of the same question, or before another device answered it.
export const earlierNote = (state: DeskState, card: Pick<AskCard, "id" | "receipt">) =>
  [...state.drafts].find(([receipt, row]) => row.id === card.id && receipt !== card.receipt && row.note.trim() && row.note !== row.from);
// The same for a question that has its answer, unless the answer says just those words.
export function unsaidNote(state: DeskState, { id, version, note }: Pick<AnsweredQuestion, "id" | "version" | "note">) {
  const left = earlierNote(state, { id, receipt: answerReceipt({ id, version }) });
  return left && cleanNote(left[1].note).trim() !== note ? left : undefined;
}

// Where the answer goes, said only when it is not simply this chat right now.
export function where({ mine, via, trackName, track }: AskCard, { delivery, box }: DeskHost) {
  if (!via) return "A sample. Nothing is saved or sent.";
  if (!mine) return "Goes to " + (trackName ?? track ?? "the thread that asked") + ", not this thread.";
  if (box) return "It also answers T3's question box, which waits for the same.";
  if (delivery && !delivery.closed) return !delivery.working ? undefined : delivery.steers ? "The thread reads it at its next step." :
    "This thread cannot take a message while it works. It reads your answer when this turn ends.";
  return "Saves now. The thread gets it by itself as soon as T3 takes it." + (delivery?.closed ? " " + delivery.closed : "");
}

// The same question on one line. A press goes through the same save and the same message.
// The line cannot show a note started on the card, so it never sends one.
export function lineOf(host: DeskHost, card: AskCard) {
  const { store } = host, noted = () => !!store.draft(card.receipt).note.trim();
  type Said = { saved: boolean; detail: string; problem?: boolean; check?: (() => Promise<Said>) | undefined };
  const now = (): Said => {
    const { state, detail = "Nothing was saved. Try again in a moment.", draft, check } = store.snapshot().outcomes.get(card.id) ?? {};
    return { saved: state === "saved", detail, ...(draft && { problem: true }), ...(check && { check: async () => { await check(); return now(); } }) };
  };
  return card.via && { from: "project" as const, once: host.once, says: () => where(card, host) ?? "The board keeps it and the thread is told.",
    question: card.via.question, project: { client: card.via.client, refresh: host.refresh }, noted, async send(pick: string): Promise<Said> {
    if (noted()) return { saved: false, detail: "You started a note for it. Open the question to send or clear it." };
    store.edit(card, { pick });
    await sendAnswers(host, [card]);
    return now();
  } };
}
