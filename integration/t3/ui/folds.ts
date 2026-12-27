// Remembered native <details> folds: a fixed key and a boolean per fold, nothing else.
// Only a summary press writes, so a programmatic open, a deep link or the mount itself
// never becomes the saved state; blocked storage opens nothing and writes nothing.
// A task's or panel's fold saves only an opaque digest of its pairing and names, never the ids.

export const foldKeys = ["map-done", "tracks-parked", "tracks-workstream", "guide-chat", "guide-status", "guide-boards", "guide-handoff", "guide-pages", "agents-finished", "agents-routine"] as const;
export type FoldKey = typeof foldKeys[number];

export type Store = Pick<Storage, "getItem" | "setItem">;
const storeKey = (key: FoldKey) => "askerdo.fold." + key;
let blocked = false;

export function store(): Store | undefined {
  if (blocked) return undefined;
  try {
    const found = globalThis.localStorage;
    if (found) return found;
  } catch { /* A sandboxed or privacy-restricted page throws on access. */ }
  blocked = true;
  return undefined;
}

export function readFold(key: FoldKey): boolean {
  if (!foldKeys.includes(key)) return false;
  const found = store();
  if (!found) return false;
  try { return found.getItem(storeKey(key)) === "true"; } catch { blocked = true; return false; }
}

function writeFold(key: FoldKey, open: boolean) {
  const found = store();
  if (!found || !foldKeys.includes(key)) return;
  try { found.setItem(storeKey(key), open ? "true" : "false"); } catch { blocked = true; }
}

type Ref = (node: HTMLDetailsElement | null) => void;
const refs = new Map<FoldKey, Ref>();
const wired = new WeakSet<HTMLDetailsElement>();

function wire(read: () => boolean, write: (open: boolean) => void): Ref {
  return node => {
    if (!node || wired.has(node)) return;
    wired.add(node);
    if (read()) node.open = true;
    const summary = node.querySelector(":scope > summary");
    let press: Event | undefined;
    summary?.addEventListener("click", event => { press = event; });
    node.addEventListener("toggle", () => {
      const by = press;
      press = undefined;
      if (by && !by.defaultPrevented && !node.hasAttribute("data-askerdo-fold-paused")) write(node.open);
    });
  };
}

// Stable per key, so React attaches it once per element and never resets the fold on a render.
export function rememberFold(key: FoldKey): Ref {
  let ref = refs.get(key);
  if (!ref) refs.set(key, ref = wire(() => readFold(key), open => writeFold(key, open)));
  return ref;
}

export type TaskFold = "work" | "details";
const taskSlot = "askerdo.fold.tasks";
const taskLimit = 40;
export const digestPattern = /^[a-f0-9]{28}$/;

function mix(text: string, seed: number): string {
  let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, "0") + (a >>> 0).toString(16).padStart(8, "0");
}

// A chat's own name in this device's storage, which never holds its ids.
export const chatMark = (chat: string) => (mix(chat, 5) + mix(chat, 6)).slice(0, 28);

// Only a live pairing's scope keys a task fold: demo, test and unpaired views remember nothing.
function taskDigest(scope: string | undefined, track: string, task: string, kind: TaskFold): string | undefined {
  if (typeof scope !== "string" || !/^[a-f0-9]{64}$/.test(scope) || !track || !task) return undefined;
  const text = JSON.stringify([scope, track, task, kind]);
  return (mix(text, 1) + mix(text, 2)).slice(0, 28);
}

function readOpen(found: Store, slot: string, limit: number): string[] {
  const raw = found.getItem(slot);
  if (!raw || raw.length > limit * 31 + 2) return [];
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === "string" && digestPattern.test(v)).slice(-limit) : [];
  } catch { return []; }
}

function readDigest(digest: string | undefined, slot: string, limit: number): boolean {
  const found = digest && store();
  if (!digest || !found) return false;
  try { return readOpen(found, slot, limit).includes(digest); } catch { blocked = true; return false; }
}

// Shut is the default, so only open folds are kept, newest last and capped.
function writeDigest(digest: string, open: boolean, slot: string, limit: number) {
  const found = store();
  if (!found) return;
  try {
    const list = readOpen(found, slot, limit).filter(v => v !== digest);
    if (open) list.push(digest);
    found.setItem(slot, JSON.stringify(list.slice(-limit)));
  } catch { blocked = true; }
}

export function readTaskFold(scope: string | undefined, track: string, task: string, kind: TaskFold): boolean {
  return readDigest(taskDigest(scope, track, task, kind), taskSlot, taskLimit);
}

// For a fold drawn as a button beside other controls, which a summary cannot hold.
export function writeTaskFold(scope: string | undefined, track: string, task: string, kind: TaskFold, open: boolean) {
  const digest = taskDigest(scope, track, task, kind);
  if (digest) writeDigest(digest, open, taskSlot, taskLimit);
}

const noFold: Ref = () => {};
// Restoring a section can reveal controls. It never restores consent, drafts or a pending action.
export const panelFolds = ["answers", "recorded", "asleep", "shared", "results", "pickup", "style", "connection", "replies"] as const;
export type PanelFold = typeof panelFolds[number];
const panelSlot = "askerdo.fold.panel";
const panelLimit = 40;
const panelRefs = new Map<string, Ref>();

function panelDigest(scope: string | undefined, name: PanelFold): string | undefined {
  if (typeof scope !== "string" || !/^[a-f0-9]{64}$/.test(scope) || !panelFolds.includes(name)) return undefined;
  const text = JSON.stringify([scope, "panel", name]);
  return (mix(text, 3) + mix(text, 4)).slice(0, 28);
}

export function readPanelFold(scope: string | undefined, name: PanelFold): boolean {
  return readDigest(panelDigest(scope, name), panelSlot, panelLimit);
}

// The connection and track toggles are buttons, not native details elements.
export function writePanelFold(scope: string | undefined, name: PanelFold, open: boolean) {
  const digest = panelDigest(scope, name);
  if (digest) writeDigest(digest, open, panelSlot, panelLimit);
}

// The last visible Session visit per board and track: a digest, board time and last move number.
const lookSlot = "askerdo.look";
const lookLimit = 40;
const lookPattern = /^[a-f0-9]{64}$/;
type LookCursor = import("./desktop").LookCursor;
type StoredLook = [string, number, number];

function readCursors(found: Store): StoredLook[] {
  const raw = found.getItem(lookSlot);
  if (!raw || raw.length > lookLimit * 112) return [];
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((v): v is StoredLook => Array.isArray(v) && v.length === 3 && Number.isSafeInteger(v[2]) && v[2] >= 0 &&
      typeof v[0] === "string" && lookPattern.test(v[0]) && Number.isSafeInteger(v[1]) && v[1] > 0).slice(-lookLimit) : [];
  } catch { return []; }
}

export function readLookCursor(scope: string): LookCursor | null {
  const found = lookPattern.test(scope) ? store() : undefined;
  if (!found) return null;
  try {
    const row = readCursors(found).find(([s]) => s === scope);
    return row ? { at: row[1], seq: row[2] } : null;
  } catch { blocked = true; return null; }
}

// Advances only from the cursor this visit read, so another tab's newer visit is never overwritten.
export function advanceLookCursor(scope: string, previous: LookCursor | null, { at, seq }: LookCursor): boolean {
  if (!lookPattern.test(scope) || !Number.isSafeInteger(at) || at <= 0 || !Number.isSafeInteger(seq) || seq < 0) return false;
  const found = store();
  if (!found) return false;
  try {
    const list = readCursors(found);
    const row = list.find(([s]) => s === scope);
    if (row?.[1] !== previous?.at || row?.[2] !== previous?.seq) return false;
    const next = list.filter(([s]) => s !== scope);
    next.push([scope, at, seq]);
    found.setItem(lookSlot, JSON.stringify(next.slice(-lookLimit)));
    return true;
  } catch { blocked = true; return false; }
}

// When the Activity view was last left, by board time, for the same scope the look cursor uses.
const seenSlot = "askerdo.activity";
function readSeens(found: Store): [string, number][] {
  const raw = found.getItem(seenSlot);
  if (!raw || raw.length > lookLimit * 96) return [];
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((v): v is [string, number] => Array.isArray(v) && v.length === 2 &&
      typeof v[0] === "string" && lookPattern.test(v[0]) && Number.isSafeInteger(v[1]) && v[1] > 0).slice(-lookLimit) : [];
  } catch { return []; }
}
export function readActivitySeen(scope: string): number | undefined {
  const found = lookPattern.test(scope) ? store() : undefined;
  if (!found) return undefined;
  try { return readSeens(found).find(([s]) => s === scope)?.[1]; } catch { blocked = true; return undefined; }
}
// Never moves back, so an older window cannot mark read changes as new again.
export function writeActivitySeen(scope: string, at: number) {
  const found = lookPattern.test(scope) && Number.isSafeInteger(at) && at > 0 ? store() : undefined;
  if (!found) return;
  try {
    const list = readSeens(found);
    if ((list.find(([s]) => s === scope)?.[1] ?? 0) >= at) return;
    found.setItem(seenSlot, JSON.stringify([...list.filter(([s]) => s !== scope), [scope, at]].slice(-lookLimit)));
  } catch { blocked = true; }
}

// Pass the answer scope only for a live pairing; key the element on it so a new pairing mounts fresh.
export function rememberPanelFold(scope: string | undefined, name: PanelFold): Ref {
  const digest = panelDigest(scope, name);
  if (!digest) return noFold;
  let ref = panelRefs.get(digest);
  if (!ref) {
    if (panelRefs.size > 200) panelRefs.clear();
    panelRefs.set(digest, ref = wire(() => readDigest(digest, panelSlot, panelLimit), open => writeDigest(digest, open, panelSlot, panelLimit)));
  }
  return ref;
}
