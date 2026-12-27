import { createContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useWindow } from "./t3Parts";
import type { Delivery } from "./delivery";
import { agentsWait } from "./waits.ts";
import { sys } from "./system.ts";
import type { Letting } from "./thread";
import { titleStep, type ChatTitle, type PickupReply, type ProjectClient, type ProjectTrack } from "./project";

// What the panel around the button lends it. The shell fills this once per chat.
export type PickupHost = {
  // Changes with the chat, so one chat never shows or finishes another's pickup.
  chat: string;
  client?: ProjectClient | undefined;
  // The track the thread has now.
  held?: { id: string; name: string } | undefined;
  // What waits for this thread's agents to finish.
  letting?: Letting | undefined;
  refresh?: (() => Promise<void>) | undefined;
  delivery?: Pick<Delivery, "send" | "blocked" | "working"> | undefined;
  // The chat's title now, the one AskerDo would give it, and T3's own rename.
  title?: { current: string; offered?: ChatTitle | undefined; rename: (text: string) => Promise<unknown> } | undefined;
};
export type PickupState = {
  chat: string; id: string; name: string;
  // busy: a request is on its way. waiting: it comes once this thread's agents are done.
  // held: picked up, but the first message has not gone out.
  phase: "busy" | "waiting" | "refused" | "held" | "started" | "asked";
  says?: string | undefined;
  // The first message that has not gone out yet.
  words?: string | undefined;
};
// answered: called as soon as it is known whether the pickup goes on, and again if it fails after that.
// The reason comes with it when the pickup does not go on.
// left: the user opened another chat first, so nothing was sent and Start waits at the track.
export type TypedPickup = { words: string; answered: (refused?: string) => void; left: () => void };
export type Pickup = {
  // The thread's own track, which is parked when another one comes.
  holding: string | undefined;
  state: PickupState | undefined;
  // A title for this chat that only a press applies.
  title: { text: string; apply: () => void } | undefined;
  press: (track: ProjectTrack, typed?: TypedPickup) => Promise<void>;
  start: (track: Pick<ProjectTrack, "id" | "name">) => Promise<void>;
  clear: () => void;
};

const named = (t: Pick<ProjectTrack, "id" | "name">) => t.id + " " + t.name;
const unknown = "AskerDo did not hear back. Look at the track before trying again.";
const STEP = 500, SHOWN = 60000;

// The last title AskerDo set for each chat. Any other title is the user's or T3's own.
const slot = (chat: string) => "askerdo.title." + chat;
const applied = (chat: string) => { try { return localStorage.getItem(slot(chat)) ?? undefined; } catch { return undefined; } };
async function retitle(chat: string, text: string, rename: (text: string) => Promise<unknown>) {
  await rename(text);
  try { localStorage.setItem(slot(chat), text); } catch { /* The next title is offered again. */ }
}

export function usePickup(host: PickupHost): Pickup {
  const owner = useWindow();
  const latest = useRef(host);
  useLayoutEffect(() => { latest.current = host; });
  const busy = useRef(false);
  // One for each chat, so a pickup the user walked away from is still there when they return.
  const [states, setStates] = useState<ReadonlyMap<string, PickupState>>(() => new Map());
  const state = states.get(host.chat);
  const set = (chat: string, change: (last: PickupState | undefined) => PickupState | undefined) => setStates(last => {
    const next = change(last.get(chat));
    if (next === last.get(chat)) return last;
    const states = new Map(last);
    if (next) states.set(chat, next); else states.delete(chat);
    return states;
  });
  // The board's word on a pickup that waits outlives this window. Until the next read, the press's own reply stands in.
  const { letting } = host, waits = letting?.action === "pickup" && letting.track && !letting.failed ? letting : undefined;
  const coming: PickupState | undefined = waits && { chat: host.chat, id: waits.track!, name: "", phase: "waiting", says: agentsWait(waits.agents) };
  const [seen, see] = useState<PickupState>();
  const fresh = state?.phase === "waiting" && state !== seen;
  useEffect(() => { if (waits && state?.phase === "waiting") see(state); }, [!!waits, state]);
  const pause = () => new Promise<void>(done => { owner.setTimeout(done, STEP); });
  const same = (chat: string) => latest.current.chat === chat;
  // A note about something that went well leaves by itself.
  const fade = (chat: string, id: string) => owner.setTimeout(() =>
    set(chat, last => last?.id === id && (last.phase === "asked" || last.phase === "started") ? undefined : last), SHOWN);
  const { chat: here, title } = host;
  const offered = title?.offered?.text, current = title?.current;
  useEffect(() => {
    const { title: now } = latest.current;
    if (now && titleStep(now.offered, now.current, applied(here)) === "follow") void retitle(here, now.offered!.text!, now.rename).catch(() => {});
  }, [here, offered, current]);

  // One request at a time, whichever row it came from.
  async function alone(track: Pick<ProjectTrack, "id" | "name">, phase: PickupState["phase"], work: (show: (next: Partial<PickupState>) => void, chat: string) => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    const { chat } = latest.current;
    const show = (next: Partial<PickupState>) => set(chat, () => ({ chat, id: track.id, name: track.name, phase, ...next }));
    show({});
    try { await work(show, chat); } catch { show({ phase: "refused", says: unknown }); } finally {
      busy.current = false;
      fade(chat, track.id);
      if (same(chat)) void latest.current.refresh?.().catch(() => {});
    }
  }

  // Sends the first message. One that does not go keeps its Start button at the track.
  async function begin(chat: string, show: (next: Partial<PickupState>) => void, message: string, typed?: TypedPickup) {
    if (!message) return show({ phase: "started" });
    // The message box can take a moment after the press.
    for (const end = Date.now() + 5000; Date.now() < end && same(chat) && (!latest.current.delivery || latest.current.delivery.blocked); await pause());
    if (!same(chat)) {
      show({ phase: "held", words: message, says: "You opened another thread before this one started. This sends it the note." });
      typed?.left();
      return;
    }
    const { delivery } = latest.current;
    if (!delivery) return show({ phase: "held", words: message });
    const result = await delivery.send("pickup:" + Date.now(), message, message.split("\n", 1)[0]!, { idle: true });
    show(result.accepted ? { phase: "started" } : { phase: "held", says: result.detail, words: message });
  }

  async function send(client: ProjectClient, track: ProjectTrack): Promise<PickupReply> {
    const reply = await client.pickUp(track);
    if (reply.status !== "refresh") return reply;
    // The row was read a while ago. Its place on a new page says whether it is still free.
    const { tracks } = await client.read();
    const now = [...tracks.ready, ...tracks.parked].find(row => row.id === track.id);
    return now ? client.pickUp(now) : { status: "refused", says: track.id + " is no longer free to pick up." };
  }

  const take = (track: ProjectTrack, typed?: TypedPickup) => alone(track, "busy", async (show, chat) => {
    const { client } = latest.current;
    const refuse = (says?: string) => { typed?.answered(says); show({ phase: "refused", says }); };
    if (!client) return refuse("AskerDo does not answer for this thread now.");
    const reply = await send(client, track);
    if (reply.status === "waiting") {
      typed?.answered();
      return show({ phase: "waiting", says: agentsWait(reply.agents) });
    }
    if (reply.status === "ask-thread") {
      const { delivery } = latest.current;
      if (!delivery) return refuse("The " + sys.other + " that runs this thread does this, and this window cannot reach it now.");
      const text = (track.pickup === "parked" ? "Resume the parked track " : track.pickup === "finished" ? "Open the finished track again: " : "Pick up ") + named(track) + ".";
      const result = await delivery.send("pickup:" + Date.now(), [text, typed?.words].filter(Boolean).join("\n\n"), text, { pressed: true });
      if (!result.accepted) return refuse(result.detail);
      typed?.answered();
      return show({ phase: "asked" });
    }
    if (reply.status !== "saved") return refuse(reply.status === "refresh" ? "The track changed just now. Try again." : reply.says);
    typed?.answered();
    // Opened again right after Finish: the thread already knows the track, so there is nothing to tell it.
    if (track.pickup === "finished") return set(chat, () => undefined);
    show({ phase: "busy" });
    void latest.current.refresh?.().catch(() => {});
    return begin(chat, show, [reply.start, typed?.words].filter(Boolean).join("\n\n"), typed);
  });

  async function press(track: ProjectTrack, typed?: TypedPickup) {
    let told = false;
    await take(track, typed && { ...typed, answered(refused) { told = true; typed.answered(refused); } });
    if (!told) typed?.answered(unknown);
  }

  return {
    holding: host.held?.id, state: coming ?? (state?.phase === "waiting" && !fresh ? undefined : state),
    title: title && offered && offered !== current ? { text: offered, apply: () => void retitle(here, offered, title.rename).catch(() => {}) } : undefined,
    press,
    start: track => alone(track, "busy", (show, chat) => begin(chat, show, state?.id === track.id ? state.words ?? "" : "")),
    clear: () => { if (!busy.current) set(here, () => undefined); },
  };
}

export const PickupContext = createContext<Pickup | null>(null);
