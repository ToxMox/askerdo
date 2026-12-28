import { Popover } from "@base-ui/react/popover";
import { Tooltip as Hover } from "@base-ui/react/tooltip";
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { usePopupHome } from "./t3Parts";
import { Zoomed } from "./panelZoom";

// Set on and inside anything with a hover of its own, so what stands there adds no second one.
// close: puts the card around it away, and one that card stands in. passive: the keyboard never enters that card.
export const HoverAround = createContext<{ close?: () => void; passive?: boolean } | null>(null);
const beside = {};
// What a trigger passes on, and what its card gives: a press that leads away closes every card on top of where it leads.
function useAround(own: () => void) {
  const outer = useContext(HoverAround)?.close;
  return { trigger: outer ? { close: outer } : beside, close: () => { own(); outer?.(); } };
}

type Anchor = RefObject<HTMLElement | null>;
const surface = "overflow-y-auto overscroll-contain [scrollbar-width:thin] border border-foreground/15 bg-popover text-xs leading-relaxed text-popover-foreground wrap-anywhere ";
const cardShape = "w-[min(23rem,calc(100vw-1.5rem))] max-h-[min(78dvh,var(--available-height))] rounded-2xl shadow-xl";
const lineShape = "max-w-[min(18rem,85vw)] rounded-lg px-3 py-2 shadow-lg";

// One plain line about a control. The control still needs its own accessible name.
export function Tooltip({ text, children, anchor, disabled }: {
  text: string; children: ReactElement; anchor?: Anchor; disabled?: boolean;
}) {
  return <Floating content={text} rich={false} anchor={anchor} disabled={disabled}>{children}</Floating>;
}

// Details that open on hover or keyboard focus. Content with buttons or links needs
// pin and label: a press then holds the card open so they can be reached. A card that only repeats its trigger's
// own press needs neither: it is a function, given what closes it.
export function HoverCard({ card, children, anchor, pin, label }: { children: ReactElement; anchor?: Anchor } &
  ({ pin: true; label: string; card: ReactNode } | { pin?: false; label?: undefined; card: ReactNode | ((close: () => void) => ReactNode) })) {
  return pin ? <Pinnable card={card} anchor={anchor} label={label}>{children}</Pinnable> :
    <Floating content={card} rich anchor={anchor}>{children}</Floating>;
}

// Page Up and Page Down read a tall card while focus stays on its trigger.
function page(event: KeyboardEvent<HTMLElement>, popup: HTMLElement | null) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      (event.key !== "PageDown" && event.key !== "PageUp")) return;
  if (!popup || popup.scrollHeight <= popup.clientHeight + 1) return;
  event.preventDefault();
  event.stopPropagation();
  popup.scrollTop += (event.key === "PageDown" ? 1 : -1) * Math.max(24, popup.clientHeight - 36);
}

function Floating({ content, rich, children, anchor, disabled = false }: {
  content: ReactNode | ((close: () => void) => ReactNode); rich: boolean; children: ReactElement; anchor: Anchor | undefined; disabled?: boolean | undefined;
}) {
  const id = useId();
  const actions = useRef<Hover.Root.Actions>(null);
  const around = useAround(() => actions.current?.close());
  const [focused, setFocused] = useState<Element | null>(null);
  // Base UI keeps a focus-opened card pinned even when the keyboard user
  // switches back to the mouse. The card can then cover native queue actions.
  // Retain focus, Page Up/Down and pointer access to the scrollable content.
  useLayoutEffect(() => {
    if (!focused) return;
    const trigger = focused;
    const doc = trigger.ownerDocument;
    let closing: ReturnType<typeof setTimeout> | undefined;
    function leave(event: Event) {
      const path = event.composedPath();
      const popup = doc.getElementById(id);
      if (path.includes(trigger) || (popup && path.includes(popup))) {
        clearTimeout(closing);
        closing = undefined;
      } else if (event.type !== "pointermove") {
        actions.current?.close();
      } else if (!closing) {
        // Leave the same grace period as hover for crossing the portal gap.
        closing = setTimeout(() => actions.current?.close(), 130);
      }
    }
    doc.addEventListener("pointermove", leave, true);
    doc.addEventListener("wheel", leave, { capture: true, passive: true });
    return () => {
      clearTimeout(closing);
      doc.removeEventListener("pointermove", leave, true);
      doc.removeEventListener("wheel", leave, true);
    };
  }, [focused, id]);
  return (
    // A line of text lets the pointer through, so it never keeps a button under it from being pressed.
    <Hover.Root actionsRef={actions} disabled={disabled} disableHoverablePopup={!rich} onOpenChange={(open, details) => {
      setFocused(open && details.reason === "trigger-focus" ? details.trigger ?? null : null);
    }}>
      <HoverAround.Provider value={around.trigger}><Hover.Trigger aria-describedby={disabled ? undefined : id} render={children} delay={rich ? 170 : 220} closeDelay={rich ? 130 : 0}
        onKeyDown={event => { if (rich) page(event, event.currentTarget.ownerDocument.getElementById(id)); }} /></HoverAround.Provider>
      <Hover.Portal container={usePopupHome()}>
        <Hover.Positioner anchor={anchor} side="top" sideOffset={6} collisionPadding={8} className="z-[9999]">
          <Hover.Popup id={id} role="tooltip" className={surface + (rich ? cardShape : lineShape)}>
            <HoverAround.Provider value={{ close: around.close, passive: true }}><Zoomed>{typeof content === "function" ? content(around.close) : content}</Zoomed></HoverAround.Provider>
          </Hover.Popup>
        </Hover.Positioner>
      </Hover.Portal>
    </Hover.Root>
  );
}

function Pinnable({ card, children, anchor, label }: {
  card: ReactNode; children: ReactElement; anchor: Anchor | undefined; label: string;
}) {
  const [mode, setMode] = useState<"closed" | "peek" | "pinned">("closed");
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  // Only a keyboard press moves focus into the card. A mouse or finger keeps its place.
  const keyboard = useRef(false);
  const returning = useRef(false);
  useEffect(() => {
    if (mode === "pinned" && keyboard.current) popup.current?.focus({ preventScroll: true });
  }, [mode]);
  function close() {
    setMode("closed");
    returning.current = true;
    trigger.current?.focus({ preventScroll: true });
    returning.current = false;
  }
  const around = useAround(close);
  // The panel closes on an Escape nobody has used, so the card has to use it first.
  function escape(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || mode === "closed") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }
  return (
    <Popover.Root open={mode !== "closed"} onOpenChange={(open, details) => {
      if (details.reason === "trigger-press") {
        keyboard.current = details.event instanceof Object && "detail" in details.event && details.event.detail === 0;
        setMode(mode === "pinned" ? "closed" : "pinned");
      } else if (mode === "pinned" && details.reason === "trigger-hover") details.cancel();
      else setMode(open ? "peek" : "closed");
    }}>
      <HoverAround.Provider value={around.trigger}><Popover.Trigger ref={trigger} render={children} openOnHover delay={170} closeDelay={130}
        onFocus={event => {
          if (!returning.current && mode === "closed" && event.currentTarget.matches(":focus-visible")) setMode("peek");
        }}
        onKeyDown={event => { escape(event); if (mode !== "closed") page(event, popup.current); }} /></HoverAround.Provider>
      <Popover.Portal container={usePopupHome()}>
        <Popover.Positioner anchor={anchor} side="top" sideOffset={6} collisionPadding={8} className="z-[9999]">
          <Popover.Popup ref={popup} aria-label={label} data-askerdo-pinned={mode === "pinned" ? "" : undefined} onKeyDown={escape}
            initialFocus={() => keyboard.current && mode === "pinned" ? popup.current : false} finalFocus={false}
            className={surface + cardShape + " outline-none data-askerdo-pinned:border-foreground/30"}>
            <HoverAround.Provider value={{ close: around.close }}><Zoomed>{card}</Zoomed></HoverAround.Provider>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
