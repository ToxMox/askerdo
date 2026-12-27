// Only the parts of T3's TimelineViewport and LegendListRef used by a jump.
type Viewport = {
  scrollNode: HTMLElement;
  navigate(options: { releasesFollow: boolean }): void;
  subscribe(listener: () => void): () => void;
};
type Row = { kind: string; id: string; message?: { id: string; role: string; runId: string | null } };
type List = {
  getScrollableNode(): HTMLElement | null;
  getState(): { data: readonly Row[]; elementAtIndex(index: number): HTMLElement | null | undefined };
  scrollToIndex(options: { index: number; animated: boolean; viewOffset: number }): Promise<void>;
  cancelScroll(): void;
};
type Visit = { key: string | null; list: { readonly current: List | null }; allowed: () => boolean };

function targetIndex(rows: readonly Row[], messageId: string, runId: string) {
  let index = -1;
  for (const [i, row] of rows.entries()) {
    if (row?.kind !== "message") continue;
    const message = row.message;
    if (message?.id !== messageId && !(message?.role === "user" && message.runId === runId)) continue;
    if (index !== -1 || message?.role !== "user" || message.id !== messageId || message.runId !== runId) return -1;
    index = i;
  }
  return index;
}

// A cancelled LegendList scroll also resolves. Check the native row inside the
// recycled cell, not just its index or the list's buffered range.
function visible(list: List, node: HTMLElement, messageId: string, runId: string) {
  const state = list.getState();
  const index = targetIndex(state.data, messageId, runId);
  if (index < 0) return false;
  const row = state.elementAtIndex(index)?.querySelector<HTMLElement>(
    '[data-timeline-row-kind="message"][data-message-role="user"]');
  if (!row || !node.contains(row) || row.dataset.messageId !== messageId ||
      row.dataset.timelineRowId !== state.data[index]?.id) return false;
  const box = row.getBoundingClientRect(), port = node.getBoundingClientRect();
  return Math.max(box.top, port.top) < Math.min(box.bottom, port.bottom) &&
    Math.max(box.left, port.left) < Math.min(box.right, port.right);
}

export function createReplyJump(viewOffset: number) {
  // A viewport can outlive a thread visit, and a visit can replace its list.
  let visit: Visit | undefined;
  let attached: { viewport: Viewport } | undefined;
  let cancel: (() => void) | undefined;

  function bind(key: Visit["key"], list: Visit["list"], allowed: Visit["allowed"]) {
    const next = { key, list, allowed };
    cancel?.();
    visit = next;
    return () => {
      if (visit !== next) return;
      visit = undefined;
      cancel?.();
    };
  }

  function attach<T extends Viewport>(viewport: T, original: (viewport: T) => () => void) {
    const detach = original(viewport);
    const next = { viewport };
    cancel?.();
    attached = next;
    return () => {
      if (attached === next) {
        attached = undefined;
        cancel?.();
      }
      detach();
    };
  }

  async function jump(key: string, messageId: string, runId: string, trigger: HTMLButtonElement) {
    const owner = visit, attachment = attached, list = owner?.list.current;
    if (!owner || owner.key !== key || !attachment || !list || !messageId || !runId) return false;
    const { viewport } = attachment;
    const node = viewport.scrollNode, doc = node.ownerDocument, view = doc.defaultView;
    if (!view) return false;
    const current = () => owner === visit && owner.allowed() && attachment === attached &&
      list === owner.list.current && node.isConnected && list.getScrollableNode() === node &&
      trigger.isConnected && trigger.ownerDocument === doc && !doc.hidden;
    let unsubscribe: (() => void) | undefined;
    let frame: number | undefined;
    let timer: number | undefined;
    let scrolling = false;
    const interrupted = Promise.withResolvers<boolean>();
    const stop = () => {
      if (cancel !== stop) return;
      cancel = undefined;
      interrupted.resolve(false);
      if (!scrolling || list !== owner.list.current || !node.isConnected) return;
      try {
        if (list.getScrollableNode() === node) list.cancelScroll();
      } catch {
        // The list may already be disposed. Always let T3 finish detaching.
      }
    };
    try {
      if (!current() || targetIndex(list.getState().data, messageId, runId) < 0) return false;
      cancel?.();
      viewport.navigate({ releasesFollow: true });
      if (!current()) return false;
      const index = targetIndex(list.getState().data, messageId, runId);
      if (index < 0) return false;
      cancel = stop;
      unsubscribe = viewport.subscribe(stop);
      timer = view.setTimeout(stop, 5000);
      const animated = !view.matchMedia("(prefers-reduced-motion: reduce)").matches;
      scrolling = true;
      const settled = list.scrollToIndex({ index, animated, viewOffset }).then(() => {
        scrolling = false;
        if (cancel !== stop || !current()) return false;
        return new Promise<boolean>(resolve => {
          frame = view.requestAnimationFrame(() => resolve(true));
        });
      });
      // Leave focus with the trigger, or wherever the reader has moved it.
      return await Promise.race([settled, interrupted.promise]) && cancel === stop && current() &&
        visible(list, node, messageId, runId);
    } catch {
      return false;
    } finally {
      if (cancel === stop) cancel = undefined;
      unsubscribe?.();
      if (timer !== undefined) view.clearTimeout(timer);
      if (frame !== undefined) view.cancelAnimationFrame(frame);
    }
  }
  return { attach, bind, jump };
}
