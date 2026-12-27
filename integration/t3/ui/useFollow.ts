import { useLayoutEffect, type RefObject } from "react";
import { focusAfterLayout } from "./navigation";
import type { Target, View } from "./panelContext";

// Each press is followed once. A view mounted again after the board returns
// must not replay it: that would move the user and mark new answers read unseen.
const followed = new WeakSet<Target>();

// Scroll to what a link asked for and focus it, once the view and its scroll area are on screen.
export function useFollow(view: View, root: RefObject<HTMLElement | null>, target: Target | undefined,
  find: (target: Target, root: HTMLElement) => HTMLElement | null | undefined) {
  useLayoutEffect(() => {
    if (!target || target.view !== view || (!target.record && !target.section) || followed.has(target)) return;
    // Followed once committed, even if the record is gone by the focus step.
    // Strict Mode's synchronous cleanup runs before the commit settles and undoes it.
    followed.add(target);
    let settled = false;
    queueMicrotask(() => { settled = true; });
    const cancel = focusAfterLayout(root.current, () => {
      const el = root.current && find(target, root.current);
      if (!el || !el.getClientRects().length) return;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "start" });
    });
    return () => { cancel?.(); if (!settled) followed.delete(target); };
  }, [target]);
}
