// Whether a saved thread holds composer work that has not been sent. Only the
// paired thread's own entries are read, and only their shape, never their text.

export type HandoffDraftReason = "text" | "attachments" | "context" | "settings" | "queued-edit" | "sending" | "pending";
export type HandoffDraftCheck =
  | { readonly kind: "clean" }
  | { readonly kind: "unsent"; readonly reasons: readonly HandoffDraftReason[] }
  | { readonly kind: "unknown"; readonly why: "loading" | "invalid" };

type ThreadRef = { readonly environmentId: string; readonly threadId: string };
type DraftSession = { readonly environmentId: string; readonly threadId: string };
type DraftState = {
  readonly draftsByThreadKey: Readonly<Record<string, unknown>>;
  readonly draftThreadsByThreadKey: Readonly<Record<string, DraftSession>>;
  readonly backgroundSubmissionThreadKeys?: Readonly<Record<string, unknown>>;
  /** Nightly 6574 empties the draft at send and keeps the message here until its uploads finish. */
  readonly sendingDraftsByThreadKey?: Readonly<Record<string, unknown>>;
  /** Where a local draft went once its thread was saved. An upload begun before that stays under the draft's key. */
  readonly promotedDraftRedirects?: Readonly<Record<string, ThreadRef>>;
};
type DraftStore = {
  getState: () => DraftState;
  readonly subscribe: (listener: (state: DraftState, previous: DraftState) => void) => unknown;
  readonly persist?: {
    readonly hasHydrated: () => boolean;
    readonly getOptions: () => { name?: string | undefined; storage?: { getItem: (name: string) => unknown } | undefined };
  };
};

export type HandoffDraftInput = {
  readonly thread: ThreadRef;
  readonly threadKey: string;
  readonly state: DraftState;
  readonly hydrated: boolean;
  readonly sending?: boolean;
  /** T3 holds input for this draft outside the saved draft. Only that fact arrives here, never the input. */
  readonly pending: (key: string) => boolean;
  /** The drafts last saved on this device. Another window's drafts appear only here. Null when none are saved. */
  readonly saved: Pick<DraftState, "draftsByThreadKey" | "draftThreadsByThreadKey"> | null;
  /** The message under this key left its upload hold so recently that T3 may still put it back. */
  readonly settling: ReadonlyMap<string, number>;
};

const queuedEditPrefix = "queued-edit:";

const filled = (value: unknown) => Array.isArray(value) ? value.length > 0 : value != null;
const fields = {
  attachments: ["images", "files", "persistedAttachments", "nonPersistedImageIds", "attachments"],
  context: ["terminalContexts", "previewAnnotations", "reviewComments", "threadContexts", "environmentContexts", "replyTo"],
  settings: ["activeProvider", "runtimeMode", "interactionMode"],
} as const;

function draftReasons(draft: unknown): HandoffDraftReason[] | null {
  if (typeof draft !== "object" || draft === null) return null;
  const row = draft as Record<string, unknown>;
  const reasons: HandoffDraftReason[] = [];
  if (typeof row.prompt === "string" ? row.prompt.length > 0 : filled(row.prompt)) reasons.push("text");
  if (fields.attachments.some(name => filled(row[name]))) reasons.push("attachments");
  if (fields.context.some(name => filled(row[name]))) reasons.push("context");
  const models = row.modelSelectionByProvider;
  if (fields.settings.some(name => filled(row[name])) ||
      (typeof models === "object" && models !== null && Object.keys(models).length > 0)) reasons.push("settings");
  return reasons;
}

// The thread's own draft, any local draft session that names it or became it, and any
// queued edit draft T3 keyed to it (run ids are encoded, so free of colons).
function ownKeys(input: HandoffDraftInput): Set<string> {
  const { thread, threadKey, state, saved } = input;
  const keys = new Set([threadKey]);
  for (const sessions of [state.draftThreadsByThreadKey, state.promotedDraftRedirects ?? {}, saved?.draftThreadsByThreadKey ?? {}])
    for (const [key, session] of Object.entries(sessions))
      if (session?.environmentId === thread.environmentId && session.threadId === thread.threadId) keys.add(key);
  const prefix = queuedEditPrefix + threadKey + ":";
  // A queued edit can disappear from both stores before T3 restores its text.
  for (const group of [Object.keys(state.draftsByThreadKey), Object.keys(state.sendingDraftsByThreadKey ?? {}),
    Object.keys(saved?.draftsByThreadKey ?? {}), input.settling.keys()])
    for (const key of group) {
      const run = key.startsWith(prefix) ? key.slice(prefix.length) : "";
      if (run && !run.includes(":")) keys.add(key);
    }
  return keys;
}

type Saved = NonNullable<HandoffDraftInput["saved"]>;
const record = (value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value);

// T3 saves every window's drafts to one place but never reads them back while running.
function savedDrafts(store: DraftStore): Saved | null {
  const { name, storage } = store.persist?.getOptions() ?? {};
  if (!name || !storage) throw new Error("Saved drafts unavailable");
  const value = storage.getItem(name) as { state?: Saved } | null;
  if (value === null) return null;
  if (!record(value.state?.draftsByThreadKey) || !record(value.state?.draftThreadsByThreadKey))
    throw new Error("Saved drafts unreadable");
  return value.state!;
}

// Once its uploads end, a message is in no store until T3 accepts it or puts it back.
// Nothing reports which, so count it as unsent for a moment after its hold ends.
const settleWithin = 10_000;
const released = new WeakMap<DraftStore, Map<string, number>>();
function expire(ends: Map<string, number>, now = performance.now()) {
  for (const [key, at] of ends) if (now - at >= settleWithin) ends.delete(key);
}
function watchSends(store: DraftStore): ReadonlyMap<string, number> {
  let ends = released.get(store);
  if (!ends) {
    const seen = ends = new Map<string, number>();
    store.subscribe((state, previous) => {
      if (state.sendingDraftsByThreadKey === previous.sendingDraftsByThreadKey) return;
      const now = performance.now();
      expire(seen, now);
      for (const key of Object.keys(previous.sendingDraftsByThreadKey ?? {}))
        if (!state.sendingDraftsByThreadKey?.[key]) seen.set(key, now);
    });
    released.set(store, ends);
  }
  expire(ends);
  return ends;
}

// Unsent work wins over every unknown. A thread with no entry is clean only
// once the store has loaded its saved drafts.
export function handoffDraftCheck(input: HandoffDraftInput): HandoffDraftCheck {
  if (!input.threadKey || !input.state || typeof input.state.draftsByThreadKey !== "object" ||
      typeof input.state.draftThreadsByThreadKey !== "object") return { kind: "unknown", why: "invalid" };
  const reasons = new Set<HandoffDraftReason>();
  let invalid = false;
  for (const key of ownKeys(input)) {
    if (input.state.sendingDraftsByThreadKey?.[key] || input.settling.has(key)) reasons.add("sending");
    if (input.pending(key)) reasons.add("pending");
    for (const drafts of [input.state.draftsByThreadKey, input.saved?.draftsByThreadKey ?? {}]) {
      if (!Object.hasOwn(drafts, key)) continue;
      const found = draftReasons(drafts[key]);
      if (!found) invalid = true;
      else if (key.startsWith(queuedEditPrefix)) { if (found.length) reasons.add("queued-edit"); }
      else for (const reason of found) reasons.add(reason);
    }
  }
  if (input.sending || input.state.backgroundSubmissionThreadKeys?.[input.threadKey]) reasons.add("sending");
  if (reasons.size) return { kind: "unsent", reasons: [...reasons] };
  if (invalid) return { kind: "unknown", why: "invalid" };
  return input.hydrated ? { kind: "clean" } : { kind: "unknown", why: "loading" };
}

export function checkHandoffDrafts<T extends ThreadRef>(thread: T, deps: {
  readonly drafts: DraftStore;
  readonly sending: (key: string) => boolean;
  readonly pending: (key: string) => boolean;
  readonly threadKey: (thread: T) => string;
}): HandoffDraftCheck {
  try {
    const settling = watchSends(deps.drafts);
    const threadKey = deps.threadKey(thread);
    return handoffDraftCheck({
      // Side chats clear the composer without an upload hold. Only inspect the exact route.
      thread, threadKey, state: deps.drafts.getState(), sending: deps.sending(threadKey),
      hydrated: deps.drafts.persist?.hasHydrated() === true, pending: deps.pending,
      saved: savedDrafts(deps.drafts), settling,
    });
  } catch {
    return { kind: "unknown", why: "invalid" };
  }
}
