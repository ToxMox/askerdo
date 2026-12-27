import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { askedAt } from "./asked";
import type { ProjectData } from "./panelContext";
import type { ProjectClient, ProjectQuestion } from "./project";
import { cardOf, deskStore, standsAt, type AskCard, type Desk, type DeskHost } from "./questionDesk";
import { answeredOf, questionOf, typedOf } from "./threadPanel";
import { standingOf } from "./standing.ts";
import { toldBlocks } from "./toldBlock";
import type { ThreadRead } from "./useThread";

// What the chat itself lends the desk: the thread as it was read, where to send, where to draft and how to read again.
export type DeskParts = Pick<DeskHost, "delivery" | "draft" | "refresh" | "box" | "once"> & {
  chat: string;
  read: ThreadRead | undefined;
  // False for an old read, which is drawn and never pressed.
  live: boolean;
  // Tasks of the thread's track that a question can sleep until.
  tasks: readonly { id: string; name: string }[] | undefined;
  // The chat's own messages, to place what a turn saved under its reply.
  messages?: readonly unknown[] | undefined;
};
const none: readonly never[] = [];

const role = (row: unknown, name: string) => (row as { role?: unknown } | null)?.role === name;
const text = (row: unknown) => { const value = (row as { text?: unknown }).text; return typeof value === "string" ? value : ""; };
// Which questions this chat's replies tell, newest last, and which ones its latest reply already shows.
export function useTold(messages: readonly unknown[] | undefined) {
  const last = messages?.findLast(row => role(row, "assistant"));
  const found = useMemo(() => {
    const ids = new Set<string>();
    for (const row of messages ?? none) if (role(row, "assistant")) for (const { id } of toldBlocks(text(row))) { ids.delete(id); ids.add(id); }
    return JSON.stringify([...ids].slice(-100));
  }, [messages]);
  const latest = last ? JSON.stringify(toldBlocks(text(last)).map(block => block.id)) : "[]";
  return useMemo(() => { const ids = JSON.parse(found) as string[]; return { ids, any: ids.length > 0, latest: new Set(JSON.parse(latest) as string[]) }; }, [found, latest]);
}

// Every question this chat can see, each once. The thread view says what stands. The project page only adds the open and
// sleeping ones of other threads.
export function useDesk(parts: DeskParts | undefined, project: ProjectData | undefined): Desk | undefined {
  const { chat = "", read, live = false, delivery, box, once = false, messages, tasks } = parts ?? {};
  const latest = useRef(parts);
  useLayoutEffect(() => { latest.current = parts; });
  const view = read?.view, client = read?.client, page = project?.page, others = project?.client;
  // The delivery object is new on every draw. Only these change what a card says.
  const path = delivery ? delivery.closed + "/" + delivery.working + "/" + delivery.steers : "", boxed = !!box;
  const host = useMemo<DeskHost>(() => ({
    store: deskStore(chat), once,
    get delivery() { return latest.current?.delivery; },
    get draft() { return latest.current?.draft; },
    get box() { return latest.current?.box; },
    get away() { return !latest.current?.live; },
    async refresh() { await latest.current?.refresh(); },
  }), [chat, once]);
  const asked = view?.saved ?? none, places = useMemo(() => askedAt(asked, messages), [asked, messages]);
  const desk = useMemo<Desk | undefined>(() => {
    if (!chat || !view || !client) return;
    const known = new Set([...view.questions, ...view.answers, ...view.asleep, ...view.dropped].map(row => row.id));
    const cards: AskCard[] = [];
    const add = (row: ProjectQuestion, from: ProjectClient) => { const card = cardOf(row, from); if (card) cards.push(card); };
    for (const row of view.questions) add(questionOf(row, view.track), client);
    if (others) for (const row of page?.questions ?? none) if (!known.has(row.id)) { known.add(row.id); add(row, others); }
    // This chat's own first, and what holds up work before what can wait.
    cards.sort((a, b) => Number(b.mine) - Number(a.mine) || Number(b.blocking) - Number(a.blocking));
    const untold = new Set(view.post.flatMap(post => post.question ? [post.question.id] : []));
    const wake = (row: { id: string; version: number }) => async () => {
      const result = await client.restore(row);
      return result.status === "saved" ? "" : result.status === "refused" ? result.why : "It changed first. Read it again.";
    };
    return { host, boxed, cards, client, asked, askedAt: places,
      answered: view.answers.map(row => ({ ...answeredOf(row), ...(untold.has(row.id) && { untold: true as const }) })), dropped: view.dropped,
      asleep: [...view.asleep, ...(page?.asleep ?? none).filter(row => !known.has(row.id))].map(({ id, name, kind, ask, wakes = "It comes back by itself.", version }) =>
        ({ id, name, kind, ask, wakes, wake: wake({ id, version }) })),
      typed: view.typed.map(typedOf), tasks: (tasks ?? none).map(({ id, name }) => ({ id, name })), ...(!live && { away: { at: view.at.board } }) };
  }, [host, chat, view, client, others, page, live, boxed, path, asked, places, tasks]);
  const store = host.store;
  useEffect(() => { if (desk) store.seen(id => standsAt(desk, id)); }, [desk, store]);
  useEffect(() => {
    if (!desk || !live || !client) return;
    const listed = new Set([...desk.cards, ...desk.answered, ...desk.asleep, ...desk.dropped].map(row => row.id));
    void store.tidy(id => listed.has(id), id => standingOf(client, id));
  }, [desk, store, live, client]);
  return desk;
}
