// Opening a hidden section can take another React commit. Keep the trigger's
// right to move focus only while the user has not moved to a different control.
// Hiding the trigger itself returns focus to the body.
export function focusAfterLayout(anchor: Element | null, reveal: () => void) {
  const doc = anchor?.ownerDocument;
  const view = doc?.defaultView;
  if (!doc || !view) return;
  const origin = doc.activeElement;
  const frame = view.requestAnimationFrame(() => {
    const current = doc.activeElement;
    if (doc.hidden || (current !== origin && current !== doc.body)) return;
    reveal();
  });
  return () => view.cancelAnimationFrame(frame);
}
