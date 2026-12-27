import { digestPattern, store } from "./folds.ts";
import type { Page, View } from "./panelContext";

// Where the user is in one chat's panel. Search belongs to the moment, so it is never kept.
export type Spot = View | Page;
export type Place = { view: View; page?: Page | undefined; scrolls: Partial<Record<Spot, number>> };
// Whether one window shows the panel, and the chat it last stood in.
export type Shown = { open: boolean; at: string | null };

const views: readonly unknown[] = ["Now", "Questions", "Tracks", "Activity"] satisfies View[];
const pages: readonly unknown[] = ["help", "handoff"] satisfies Page[];
const placeSlot = "askerdo.panel.places";
const shownSlot = "askerdo.panel.window";
const limit = 40;
type Row = [chat: string, view: View, page: Page | null, scrolls: Place["scrolls"]];

const isRow = (row: unknown): row is Row => Array.isArray(row) && row.length === 4 && typeof row[0] === "string" && digestPattern.test(row[0]) &&
  views.includes(row[1]) && (row[2] === null || pages.includes(row[2])) && !!row[3] && typeof row[3] === "object" &&
  Object.entries(row[3]).every(([spot, top]) => (views.includes(spot) || pages.includes(spot)) && Number.isSafeInteger(top) && (top as number) > 0);

function readRows(): Row[] {
  try {
    const raw = store()?.getItem(placeSlot);
    const list: unknown = raw && raw.length <= limit * 220 ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter(isRow).slice(-limit) : [];
  } catch { return []; }
}

// This window's own places come first. Storage serves a reload, a restart and the other windows.
const kept = new Map<string, Row>();

export function readPlace(chat: string): Place {
  const [, view, page, scrolls] = kept.get(chat) ?? readRows().find(row => row[0] === chat) ?? [chat, "Now", null, {}] as Row;
  return { view, page: page ?? undefined, scrolls: { ...scrolls } };
}

// Newest last and capped, so the chat left longest ago is dropped. A chat still where every chat starts needs no row.
export function keepPlace(chat: string, { view, page, scrolls }: Place) {
  const tops = Object.fromEntries(Object.entries(scrolls).map(([spot, top]) => [spot, Math.round(top)]).filter(([, top]) => top)) as Place["scrolls"];
  const row: Row = [chat, view, page && pages.includes(page) ? page : null, tops];
  kept.delete(chat);
  kept.set(chat, row);
  if (kept.size > limit) kept.delete(kept.keys().next().value!);
  const rows = readRows(), others = rows.filter(([id]) => id !== chat);
  const plain = view === "Now" && !row[2] && !Object.keys(tops).length;
  if (plain && others.length === rows.length) return;
  try { store()?.setItem(placeSlot, JSON.stringify([...others, ...plain ? [] : [row]].slice(-limit))); } catch { /* Kept for this window only. */ }
}

// Tab storage outlives a reload of this window. Device storage outlives T3, with the last window's choice.
const stores = [() => globalThis.sessionStorage, () => globalThis.localStorage];
function readShown(): Shown {
  for (const from of stores) {
    try {
      const { open, at } = JSON.parse(from().getItem(shownSlot) ?? "null") ?? {};
      if (typeof open === "boolean") return { open, at: typeof at === "string" && digestPattern.test(at) ? at : null };
    } catch { /* Blocked or damaged storage remembers nothing. */ }
  }
  return { open: false, at: null };
}

// A popped-out thread is drawn by the main window's page, so each window has its own entry here.
// Only the main window's is saved: a pop-out ends with its window.
const windows = new WeakMap<Window, Shown>();
const watchers = new Set<() => void>();
export function shownIn(owner: Window): Shown {
  let shown = windows.get(owner);
  if (!shown) windows.set(owner, shown = owner === window ? readShown() : { open: false, at: null });
  return shown;
}
export function show(owner: Window, next: Shown) {
  const last = shownIn(owner);
  if (last.open === next.open && last.at === next.at) return;
  windows.set(owner, next);
  if (owner === window) for (const to of stores) {
    try { to().setItem(shownSlot, JSON.stringify(next)); } catch { /* Kept for this window only. */ }
  }
  for (const tell of watchers) tell();
}
export function watchShown(tell: () => void) {
  watchers.add(tell);
  return () => { watchers.delete(tell); };
}
