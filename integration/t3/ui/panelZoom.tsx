import { AArrowDown, AArrowUp, ALargeSmall } from "lucide-react";
import { createContext, useContext, useLayoutEffect, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from "react";
import { MenuItem } from "./t3Parts";
import { store } from "./folds";
import { onMac } from "./system";

// The panel's own zoom. The window's zoom applies on top, so the two multiply.
const steps = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const slot = "askerdo.panel.zoom";
const watchers = new Set<() => void>();
const saved = () => {
  try { const zoom = Number(store()?.getItem(slot)); return steps.includes(zoom) ? zoom : 1; } catch { return 1; }
};
let zoom = saved();
const put = (next: number) => { zoom = next; for (const tell of watchers) tell(); };
globalThis.addEventListener?.("storage", event => { if (event.key === slot) put(saved()); });

function setZoom(next: number) {
  try { store()?.setItem(slot, String(next)); } catch { /* Kept for this window only. */ }
  put(next);
}
const stepZoom = (by: 1 | -1) => setZoom(steps[Math.min(steps.length - 1, Math.max(0, steps.indexOf(zoom) + by))]!);

export const usePanelZoom = () => useSyncExternalStore(tell => { watchers.add(tell); return () => { watchers.delete(tell); }; }, () => zoom);

// Cards and lists the panel opens are drawn outside it, so they take its zoom from here. The band's stay as they are.
export const PanelZoom = createContext(1);
export const zoomed = (by: number) => ({ zoom: by, "--askerdo-zoom": by }) as CSSProperties;
export const Zoomed = ({ children }: { children: ReactNode }) => <div style={zoomed(useContext(PanelZoom))}>{children}</div>;

// Ctrl and the wheel over the panel, and Command on a Mac, where a pinch comes as Ctrl. React listens passively, so the page's own answer is stopped here.
export function useZoomWheel(panel: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = panel.current;
    let turned = 0;
    const turn = (event: WheelEvent) => {
      if (!event.ctrlKey && !(onMac && event.metaKey)) return;
      event.preventDefault();
      turned += event.deltaY;
      if (Math.abs(turned) < 40) return;
      stepZoom(turned < 0 ? 1 : -1);
      turned = 0;
    };
    el?.addEventListener("wheel", turn, { passive: false });
    return () => el?.removeEventListener("wheel", turn);
  }, [panel]);
}

export function ZoomItems() {
  const now = usePanelZoom();
  return <>
    <MenuItem closeOnClick={false} disabled={now === steps.at(-1)} onClick={() => stepZoom(1)}><AArrowUp aria-hidden="true" />Larger</MenuItem>
    <MenuItem closeOnClick={false} disabled={now === steps[0]} onClick={() => stepZoom(-1)}><AArrowDown aria-hidden="true" />Smaller</MenuItem>
    <MenuItem closeOnClick={false} disabled={now === 1} onClick={() => setZoom(1)}><ALargeSmall aria-hidden="true" />Usual size
      <span className="ms-auto ps-3 tabular-nums">{Math.round(now * 100)}%</span></MenuItem>
  </>;
}
