import { useLayoutEffect, useState, type KeyboardEvent, type RefObject } from "react";
import { useDragWidth, watchSize } from "./t3Parts";

// The narrowest panel its views are drawn for, and the room the chat keeps for its message box.
const LEAST = 300, CHAT = 360;
const usual = (room: number) => Math.round(Math.min(464, Math.max(336, room * 0.36)));

// The panel's width beside the chat: T3's own drag and memory for a side panel, under AskerDo's key.
export function usePanelWidth(panel: RefObject<HTMLElement | null>) {
  const [room, setRoom] = useState(1280);
  const defaultWidth = usual(room), maxWidth = Math.max(LEAST, room - CHAT);
  const { width, setWidth, forget, handlers, style } = useDragWidth({ storageKey: "askerdo.panel.width", defaultWidth, minWidth: LEAST, maxWidth, edge: "left" });
  useLayoutEffect(() => {
    const shared = panel.current?.parentElement;
    return shared ? watchSize(shared, entries => {
      const entry = entries.at(-1);
      if (entry) setRoom(Math.floor(entry.contentRect.width));
    }) : undefined;
  }, [panel]);
  return {
    style,
    handle: {
      ...handlers,
      "aria-valuenow": width, "aria-valuemin": LEAST, "aria-valuemax": maxWidth,
      onDoubleClick: forget,
      onKeyDown: (event: KeyboardEvent) => {
        const step = { ArrowLeft: 16, ArrowRight: -16 }[event.key];
        if (!step) return;
        event.preventDefault();
        setWidth(width + step);
      },
    },
  };
}
