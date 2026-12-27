import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useWindow } from "./t3Parts";
import { chatMark } from "./folds";
import { destinationOf, sectionTarget, targetOf, type Page, type SessionSection, type Target, type View } from "./panelContext";
import { keepPlace, readPlace, show as showIn, shownIn, watchShown, type Place } from "./panelMemory";
import type { Destination, Tab } from "./paneContext";
import { samplePanel, type Example } from "./Sample";

// Where the user is in the chat on screen. The sample, a link's target and search end with the visit.
type Stand = { identity: string | null; chat: string | null; view: View; page: Page | undefined;
  target: Target | undefined; example: Example | null; scrolls: { current: Place["scrolls"] } };

function arrive(identity: string | null, chat: string | null, from?: Stand): Stand {
  const same = from && from.chat === chat;
  const { view, page, scrolls } = same ? { ...from, scrolls: from.scrolls.current } : chat ? readPlace(chat) : { view: "Now" as const, page: undefined, scrolls: {} };
  return { identity, chat, view, page: page === "search" ? undefined : page, target: undefined, example: null, scrolls: { current: scrolls } };
}

// Below this the panel slides over the chat. The container queries in Workspace.tsx have the same width.
const BESIDE = 660;

// Whether this window shows the panel, where the user is in it and where focus returns when it closes.
// identity changes with the provider session. thread names the chat itself, whose place outlasts that.
export function useDock(identity: string | null, thread = identity) {
  const owner = useWindow();
  const chat = useMemo(() => thread === null ? null : chatMark(thread), [thread]);
  const [shown, setShown] = useState(() => shownIn(owner));
  useLayoutEffect(() => {
    const read = () => setShown(shownIn(owner));
    read();
    return watchShown(read);
  }, [owner]);
  // Settled while drawing, so no commit pairs one chat with another's place.
  const [stand, move] = useState(() => arrive(identity, chat));
  let here = stand;
  if (stand.identity !== identity || stand.chat !== chat) move(here = arrive(identity, chat, stand));
  const { view, page, target, example, scrolls } = here;
  const id = useId();
  const [narrow, setNarrow] = useState(false);
  const open = identity !== null && shown.open && (!narrow || shown.at === chat);
  const origin = useRef<HTMLElement | null>(null);
  // Set by a press that opens the panel. A switch or a reload shows it without taking focus.
  const pressed = useRef(false);
  const latest = useRef(chat);
  useLayoutEffect(() => {
    latest.current = chat;
    origin.current = null;
    pressed.current = false;
  }, [chat]);
  // Over the chat, the panel stays only where it was opened. Leaving that chat leaves the rest as it was.
  useLayoutEffect(() => {
    if (chat === null) return;
    // Found by name: a ref handed to ChatView makes React Compiler skip that whole component.
    const room = owner.document.querySelector(`[data-askerdo-room="${id}"]`);
    const measure = () => {
      const covers = !!room && room.getBoundingClientRect().width < BESIDE;
      setNarrow(covers);
      const last = shownIn(owner);
      if (last.open) showIn(owner, { open: true, at: !covers || last.at === chat ? chat : null });
    };
    measure();
    const view = room?.ownerDocument.defaultView;
    if (!room || !view) return;
    const watch = new view.ResizeObserver(measure);
    watch.observe(room);
    return () => watch.disconnect();
  }, [owner, chat, identity, id]);
  useEffect(() => {
    if (chat === null) return;
    const keep = () => keepPlace(chat, { view, page, scrolls: scrolls.current });
    keep();
    window.addEventListener("pagehide", keep);
    return () => { window.removeEventListener("pagehide", keep); keep(); };
  }, [chat, view, page, scrolls]);
  // What a chat left behind finishes late never moves the panel of the chat on screen.
  const put = (next: Partial<Stand>) => move(last => last.chat === chat ? { ...last, ...next } : last);
  function reveal() {
    if (latest.current !== chat || chat === null) return;
    pressed.current ||= !open;
    showIn(owner, { open: true, at: chat });
  }
  function rememberOrigin() {
    // A popped-out thread shares the opener's React tree, but has its own focus.
    const el = owner.document.activeElement?.closest<HTMLButtonElement>("[data-askerdo-strip] button");
    if (el) origin.current = el;
    else if (!open) origin.current = null;
  }
  function aimAt(to: Target) {
    rememberOrigin();
    put({ view: to.view, page: undefined, target: to });
    reveal();
  }
  function show(next: Page | undefined) {
    if (next) {
      rememberOrigin();
      // A page opened by a press starts at its top.
      delete scrolls.current[next];
    }
    put({ page: next });
    if (next) reveal();
  }
  const sample = open ? example : null;
  const panel = useMemo(() => sample ? samplePanel(sample) : undefined, [sample]);
  // The earlier shapes of the same link, for components that still read them.
  const request = useMemo(() => destinationOf(target), [target]);
  const sessionRequest = useMemo<{ section: SessionSection } | undefined>(() =>
    target?.section === "compactions" || target?.section === "replies" ? { section: target.section } : undefined, [target]);
  return { id, pressed, open, sample, samplePanel: panel, view, scrolls,
    update: (next: Example | null) => put({ example: next }),
    page: open ? page : undefined, target: open ? target : undefined,
    request: open ? request : undefined, sessionRequest: open ? sessionRequest : undefined,
    // A tab press moves the user alone, so an earlier link must not fire again.
    select: (next: View) => put({ target: undefined, page: undefined, view: next }),
    go: (next: View, to?: Omit<Target, "view">) => aimAt({ ...to, view: next }),
    show,
    visit: (tab: Tab, to?: Destination["target"]) => aimAt(targetOf({ tab, target: to })),
    inspectSession: (section: SessionSection = "summary") => {
      put({ example: null });
      const to = sectionTarget(section);
      if (to === "handoff") show(to);
      else aimAt(to);
    }, toggle: () => {
      put({ target: undefined, page: undefined, example: null });
      if (!open) {
        rememberOrigin();
        reveal();
        return;
      }
      // Closed in every chat of this window, until a press opens it again.
      showIn(owner, { open: false, at: null });
      const back = !sample && origin.current?.isConnected && origin.current.getClientRects().length ?
        origin.current : owner.document.querySelector<HTMLElement>(`[data-askerdo-room="${id}"] [data-askerdo-toggle]`);
      back?.focus({ preventScroll: true });
      origin.current = null;
    } };
}
export type WorkspaceDock = ReturnType<typeof useDock>;
