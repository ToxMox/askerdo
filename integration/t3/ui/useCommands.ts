import { useLayoutEffect, useRef } from "react";
import { useWindow } from "./t3Parts";
import type { Dock } from "./Band";
import { firstMessage, readCommand, remaining, type Command, type TypedPick } from "./commands";
import type { Delivery } from "./delivery";
import { finishHeld, type Panel } from "./desktop";
import type { PanelData } from "./panelContext";
import type { Pickup } from "./pickup";
import type { ProjectPage, ProjectTrack } from "./project";
import { lacks, NOTE_MAX, sendAnswers, slotOf, token, type Desk } from "./questionDesk";
import { pageHref, pagePath, settingsPath } from "./settingsMap";

// The message box a command was typed in, as T3 lends it at the moment of sending.
export type CommandDraft = {
  prompt: string;
  // Whether the chat it was typed in is the one on screen.
  here: () => boolean;
  // Attachments and other context beside the words, and pictures still being prepared.
  extra: () => boolean;
  // Replaces the words, only while they are still the ones given.
  put: (from: string, to: string) => boolean;
  say: (type: "info" | "success" | "warning" | "error", title: string, description?: string) => void;
};
export type CommandHost = {
  dock: Pick<Dock, "chat" | "go" | "show" | "open" | "newDraft" | "resolving" | "transition"> | undefined;
  // The desktop app. Anywhere else can only open views and send messages.
  local: boolean;
  composer: () => { answeringPendingUserInput: boolean; shownPendingApprovalIds: readonly unknown[] } | undefined;
  // Whether AskerDo answers for this thread now.
  connected: () => Promise<boolean>;
  // Keeps the project page read while the panel is closed.
  read: (on: boolean) => void;
  desk: Desk | undefined; project: PanelData["project"]; panel: Panel | undefined;
  // Lets the thread's track go. Throws when the board does not answer.
  letGo: (action: "finish", body: { outcome: string }, words: string) => Promise<{ status: string; says?: string | undefined }>;
  pickup: Pickup | undefined; delivery: Delivery | undefined;
};

// Why a command did not run. The draft stays as it was.
class Refusal extends Error {
  title: string;
  constructor(why: string, title = "That did not run") { super(why); this.title = title; }
}
const left = () => new Refusal("You opened another thread before it was done, so it stopped here. Send it again.");
// What a command had to say while its chat was not on screen, told when the user is back in it.
const unsaid = new Map<string, () => void>();
const offline = "AskerDo does not answer for this thread now. Type /askerdo help to see what to do.";
const list = (items: readonly string[]) => items.length < 2 ? items.join("") : items.slice(0, -1).join(", ") + " and " + items.at(-1);

// Runs a typed /askerdo command here, with no model turn. The result says whether it took
// the message. When it did not, the message goes to the chat as it was typed.
export function useCommands(host: CommandHost) {
  const owner = useWindow();
  const latest = useRef(host);
  useLayoutEffect(() => { latest.current = host; });
  // The command on its way, and the chat it was typed in. It never reads or acts on any other.
  const running = useRef<{ chat: string | undefined; draft: CommandDraft }>(undefined);
  const here = () => !running.current || (running.current.draft.here() && latest.current.dock?.chat === running.current.chat);
  const now = () => { if (!here()) throw left(); return latest.current; };
  const chat = host.dock?.chat;
  useLayoutEffect(() => {
    const say = chat && unsaid.get(chat);
    if (say) { unsaid.delete(chat); say(); }
  }, [chat]);

  async function until(test: () => unknown, wait = 10000) {
    for (const end = Date.now() + wait; !test() && Date.now() < end;) await new Promise<void>(done => { owner.setTimeout(done, 100); });
    return !!test();
  }
  // The project page. An open panel keeps it current within seconds. `must` reads the board again,
  // for something the user has seen and the page does not have yet.
  async function readPage(must = false) {
    const { project, dock } = now();
    if (!must && dock?.open && project?.page && !project.failed) return project.page;
    if (!await now().connected()) throw new Refusal(offline);
    now().read(true);
    // Turning it on reads it once, but that page, like one already on its way, can be some seconds old.
    const asked: { done?: true; page?: ProjectPage | undefined } = {};
    await until(() => now().project?.fresh?.()?.then(page => { asked.page = page; }, () => {}).finally(() => { asked.done = true; }));
    const shown = () => { const page = now().project?.page; return page && asked.page && page.at >= asked.page.at ? page : undefined; };
    await until(() => shown() || (asked.done && !asked.page));
    const page = shown();
    if (!page || (must && page.stale)) throw new Refusal("The board did not answer just now. Try again.");
    return page;
  }
  const holds = () => {
    const { panel, project } = now();
    return panel?.track.id ?? project?.page?.tracks.held?.id;
  };

  // One press asks for one signed-in link, which goes straight to the browser.
  async function browse(path: string) {
    const from = () => now().project?.locateBoard;
    if (!from()) await readPage();
    const find = from();
    if (!find) throw new Refusal("This window does not know where the board is. Open it from your browser.");
    const board = await find(pagePath({ path })).catch(() => { now(); throw new Refusal("The board did not answer just now. Try again."); });
    now();
    const href = pageHref(board, { path });
    if (!href) throw new Refusal("The board's address could not be opened from here.");
    owner.open(href, "_blank", "noopener,noreferrer");
  }

  async function answer(picks: readonly TypedPick[], draft: CommandDraft) {
    const slot = (id: string) => { const { desk } = now(); return desk && slotOf(desk, desk.host.store.snapshot(), id); };
    if (!picks.every(({ id }) => slot(id))) await readPage(true);
    await until(() => now().desk, 2000);
    const { desk } = now();
    if (!desk) throw new Refusal(offline);
    const { store } = desk.host;
    const cards = picks.map(({ id, pick, note }) => {
      const at = slot(id);
      if (!at) throw new Refusal(id + " is not open in this project. Type /askerdo questions to see what is.");
      if (at.at === "asleep") throw new Refusal(id + " is asleep. Wake it in Questions first.");
      if (at.at === "saving") throw new Refusal(id + " is being saved now.");
      if (at.at !== "open") throw new Refusal(at.at === "answered" ? id + " already has an answer. Change it on its card." : id + " is not open any more.");
      const { card } = at, letters = card.options.map(option => option.type), written = store.draft(card.receipt).note.trim();
      if (!letters.length) throw new Refusal(id + " takes your own words and has no letters. Write the answer on its card.");
      if (!letters.includes(pick)) throw new Refusal(id + " has " + list(letters) + ", not " + pick + ".");
      if (note.length > NOTE_MAX) throw new Refusal("The note for " + id + " is too long. Shorten it.");
      if (written && written !== note) throw new Refusal("The card of " + id + " already holds a note you wrote. Send or clear it there first.");
      const why = lacks(card, { pick, note });
      if (why) throw new Refusal(why + " Add it after " + token(id, pick) + ".");
      return { card, pick, note };
    });
    for (const { card, pick, note } of cards) store.edit(card, { pick, note });
    // The message to the chat waits on an empty box, so the command leaves it once the answers are saved.
    let cleared = false;
    const clear = () => { cleared ||= draft.put(draft.prompt, ""); };
    const { delivery } = desk.host;
    await sendAnswers({ ...desk.host, delivery: delivery && { ...delivery, send: (...message) => { clear(); return delivery.send(...message); } } }, cards.map(row => row.card));
    const outcomes = cards.map(({ card, pick }, i) => ({ typed: picks[i]!, name: token(card.id, pick), outcome: store.snapshot().outcomes.get(card.id) }));
    const saved = outcomes.filter(row => row.outcome?.state === "saved"), left = outcomes.filter(row => row.outcome?.state !== "saved");
    const details = [...new Set(saved.map(row => row.outcome!.detail.replace(/^Saved\. /, "")))].join(" ");
    if (saved.length) {
      clear();
      draft.say(saved.some(row => row.outcome!.message) ? "warning" : "success", list(saved.map(row => row.name)) + " saved",
        saved.map(({ name, outcome }) => (saved.length > 1 ? name + ": " : "") + outcome!.choice + (outcome!.note ? ", with your note" : "") + ".").join(" ") + " " + details);
    }
    if (!left.length) return;
    // What was saved leaves the message, so sending it again repeats nothing.
    if (cleared) draft.put("", remaining(left.map(row => row.typed)));
    throw new Refusal(left.map(({ name, outcome }) => name + " was not saved. " + (outcome?.detail || "Try again in a moment.")).join(" "),
      saved.length ? "Not every answer was saved" : undefined);
  }

  async function pick(id: string, words: string, draft: CommandDraft) {
    const { tracks } = await readPage(), { pickup, dock } = now();
    if (!pickup || !dock) throw new Refusal("Wait for this thread to be ready.");
    const free = [...tracks.ready, ...tracks.parked];
    let track: ProjectTrack | undefined = free.find(row => row.id === id);
    if (id.startsWith("WS-")) {
      const there = free.filter(row => row.workstream === id && row.pickup), ready = there.filter(row => row.pickup === "free");
      const choice = ready.length ? ready : there;
      if (choice.length > 1) throw new Refusal(id + " has " + list(choice.slice(0, 6).map(row => row.id)) + (choice.length > 6 ? " and more" : "") + ". Name the one you want.");
      if (!choice.length) throw new Refusal("No track of " + id + " is free to pick up.");
      track = choice[0];
    } else if (tracks.held?.id === id) throw new Refusal("This thread already has " + id + ".");
    else if (tracks.elsewhere.some(row => row.id === id)) throw new Refusal(id + " is running in another thread. Type /askerdo track " + id + " to see where.");
    if (!track) throw new Refusal(id + " is not among this project's open tracks.");
    if (!track.pickup) throw new Refusal(track.id + " cannot be picked up from this thread.");
    if (pickup.state && ["busy", "waiting"].includes(pickup.state.phase)) throw new Refusal("This thread is still picking up " + pickup.state.id + ".");
    // The row shows how it goes.
    dock.go("Tracks", { record: track.id });
    const refused = await new Promise<string | undefined>(done => {
      let going = false;
      void pickup.press(track, { words, answered(why) {
        if (why && going && words) { draft.put("", draft.prompt); draft.say("warning", track.id + " was not picked up", why); }
        going = !why;
        done(why);
      }, left() {
        draft.say("info", track.id + " has not started here", "You opened another thread while it was being picked up. Look at it in Tracks and press Start there" +
          (words ? ". Your words go with it." : "."));
      } });
    });
    if (refused) throw new Refusal(refused);
    draft.put(draft.prompt, "");
  }

  async function finish(id: string | undefined, outcome: string, draft: CommandDraft) {
    const { panel } = now();
    if (!panel) throw new Refusal("This thread holds no track to finish.");
    const { track } = panel, open = track.total - track.done;
    if (id && id !== track.id) throw new Refusal("This thread works on " + track.id + ", not " + id + ".");
    if (open > 0) throw new Refusal(track.id + " still has " + open + (open === 1 ? " open task." : " open tasks.") + " Finish or move " + (open === 1 ? "it" : "them") + " first.");
    if (finishHeld(track)) throw new Refusal("Finished work on " + track.id + " still needs a review.");
    if (outcome.length > 512) throw new Refusal("Say how it ended in fewer words.");
    const result = await now().letGo("finish", { outcome }, outcome && "What it reached: " + outcome).catch(() => { throw new Refusal("The board did not confirm it. Check " + track.id + " there for a review or an open question."); });
    if (result.status === "refused" || result.status === "changed") throw new Refusal(result.says ?? "The track changed just now. Look at it and try again.");
    draft.put(draft.prompt, "");
    if (result.status === "asked") draft.say("info", "Asked the thread to finish " + track.id, result.says);
    else draft.say("success", track.id + " finished", "This thread is free for another track.");
  }

  async function ask({ holds: about, text }: Extract<Command, { do: "ask" }>, draft: CommandDraft) {
    let track = "this track";
    if (about && now().local) {
      if (!holds()) await readPage();
      const held = holds();
      if (!held) throw new Refusal("This thread holds no track.");
      if (about !== true && about !== held) throw new Refusal("This thread works on " + held + ", not " + about + ".");
      track = held;
    } else if (typeof about === "string") track = about;
    const { delivery } = now(), words = text(track);
    if (!delivery || delivery.blocked) throw new Refusal(delivery?.blocked ?? "This thread cannot take a message right now.");
    if (!draft.put(draft.prompt, "")) throw new Refusal("The message changed. Send it again.");
    const reply = await delivery.send("command:" + Date.now(), words, words.split("\n", 1)[0]!)
      .catch(() => ({ accepted: false, detail: "T3 did not confirm the message. Check the thread before sending it again." }));
    if (!reply.accepted) throw new Refusal(reply.detail + (draft.put("", draft.prompt) ? "" : " You had typed: " + draft.prompt.trim()));
    draft.say("success", "Sent to this thread", reply.detail);
  }

  async function run(command: Command, draft: CommandDraft) {
    const { dock } = now();
    if (!dock) return;
    if (command.do === "refuse") throw new Refusal(command.why);
    if (draft.extra()) throw new Refusal("A command goes alone. Remove what is attached, or take /askerdo off to send it all as a message.");
    if (command.do === "view" || command.do === "help") {
      if (command.do === "help") dock.show?.("help");
      else dock.go(command.view, command.record ? { record: command.record } : undefined);
      draft.put(draft.prompt, "");
      return;
    }
    if (dock.newDraft) throw new Refusal("This thread has not started. Send its first message, then try again.");
    if (dock.resolving || dock.transition) throw new Refusal("Wait for this thread to be ready.");
    if (now().composer()?.shownPendingApprovalIds.length) throw new Refusal("Finish the T3 request first.");
    if (command.do === "answer") return answer(command.answers, draft);
    if (command.do === "pickup") return pick(command.id, command.words, draft);
    if (command.do === "finish") return finish(command.track, command.outcome, draft);
    if (command.do === "ask") return ask(command, draft);
    await browse(command.do === "board" ? "/" : settingsPath(holds()));
    draft.put(draft.prompt, "");
  }

  return (draft: CommandDraft) => {
    const command = readCommand(draft.prompt), { dock, local, composer } = latest.current;
    // T3's own open question takes whatever is typed.
    if (!command || !dock || composer()?.answeringPendingUserInput) return false;
    const first = dock.newDraft && !running.current ? firstMessage(command) : undefined;
    if (first && draft.put(draft.prompt, first)) return false;
    if (!local && !["view", "help", "refuse", "ask"].includes(command.do)) return false;
    if (running.current) { draft.say("info", "Still working on your last command"); return true; }
    const { chat } = dock, say = draft.say;
    draft = { ...draft, say: (...words) => { if (!chat || draft.here()) say(...words); else unsaid.set(chat, () => say(...words)); } };
    running.current = { chat, draft };
    void run(command, draft).catch(error => {
      if (error instanceof Refusal) draft.say("warning", error.title, error.message);
      else draft.say("error", "That did not run", "AskerDo could not do it. Try again.");
    }).finally(() => {
      running.current = undefined;
      latest.current.read(false);
    });
    return true;
  };
}
