import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { readFile, type EnvironmentId } from "./t3Data";
import { useWindow } from "./t3Parts";
import { answeredRows, type AnswerRows } from "./answered";
import { sessionBand, type Dock } from "./Band";
import { chatCheckpoint, type ChatCheckpoint } from "./chatCheckpoints";
import { replyEdits } from "./chatMemory";
import { matchesCheckpointDetail } from "./checkpointDetail";
import { useDelivery, type ReplyHost, type ReplyRun } from "./delivery";
import type { LetGoResult } from "./paneContext";
import type { HandoffNote, Panel } from "./desktop";
import type { DraftRequest } from "./HandoffView";
import type { PanelData, RecordSource } from "./panelContext";
import { usePickup, type Pickup } from "./pickup";
import { computerWith } from "./system";
import { ComposerQuestion } from "./QuestionCard";
import { deskStore, tellLate, type Desk } from "./questionDesk";
import { hasQueuedReply, replyActivity, type ReplyProviders, type ReplyRoute, type SavedSubmission } from "./replyTrail";
import { reviewSelection, type ReviewEligibility } from "./reviewSelection";
import { finishSetup, type Read } from "./finishSetup";
import type { ThreadView } from "./thread";
import { endedInT3, panelOf, receiptOf, withoutRuns } from "./threadPanel";
import { duplicateAnswer } from "./transcript.ts";
import { replyRuns } from "./turnMessage";
import { useCommands } from "./useCommands";
import { useCourier } from "./useCourier";
import { useDesk, useTold } from "./useDesk";
import { useProject } from "./useProject";
import { doorOf, useThread } from "./useThread";
import { useTiming, type TimingControls } from "./useTiming";
import { withAway } from "./agents";
import { scopeDigest, scopeKey, threadConnection, type Connection, type ViewScope } from "./view";

type Scope = ViewScope & { environmentId: EnvironmentId };
type Composer = {
  getSendContext(): { prompt: string; answeringPendingUserInput: boolean; shownPendingApprovalIds: readonly unknown[] };
  insertTextAtEnd(text: string, options: { ensureLeadingBoundary: boolean }): boolean;
};
type View = { desk?: Desk | undefined; timingControl?: TimingControls | undefined; boardPanel?: Panel | undefined; strip?: ReactNode; board?: PanelData["board"]; project?: PanelData["project"];
  questions?: PanelData["questions"]; inline?: ReactNode; checkpoint?: ChatCheckpoint | undefined; answers?: AnswerRows | undefined; pickup?: Pickup | undefined;
  // What a number in the band or on a card in the chat opens the panel with.
  records?: RecordSource | undefined;
  // Runs a typed /askerdo command. Absent in a chat with no panel.
  command?: ReturnType<typeof useCommands> | undefined;
  draftRequest?: DraftRequest | undefined; count?: number; blocking?: number; track?: string; connection?: Connection | undefined; recheck?: (() => Promise<void>) | undefined };

// Only T3's desktop app reaches the local server of the PC it runs on.
const desktopApp = () => ["t3code://app", "t3code-dev://app"].includes(window.location.origin);
async function readText(environment: string, path: string, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(10000);
  const file = await readFile(environment, path, signal ? AbortSignal.any([signal, deadline]) : deadline);
  if (!file) throw new Error("Read unavailable");
  const { exists, truncated, contents } = file;
  return exists !== false && truncated === false ? contents : undefined;
}

// The way to the AskerDo of the PC this window runs on.
export const doorHere = (pc: string | null | undefined) => pc && desktopApp() ? doorOf(pc, (path, signal) => readText(pc, path, signal)) : undefined;

// The band keeps the lasting mark. This tells only what changed while the thread was on screen.
function useBoardNotices(scope: string, notify: Dock["notice"], changes: ReadonlyMap<string, string>) {
  const { document } = useWindow();
  const previous = useRef<Set<string> | null>(null);
  const visible = useRef<{ ids: string[]; close: () => void } | undefined>(undefined);
  useLayoutEffect(() => () => {
    visible.current?.close();
    visible.current = undefined;
    previous.current = null;
  }, [scope]);
  useLayoutEffect(() => {
    if (!scope || !notify || document.hidden) return;
    const seen = previous.current;
    previous.current = new Set(changes.keys());
    if (!seen) return;
    const arrived = [...changes].filter(([id]) => !seen.has(id));
    if (visible.current && (arrived.length || visible.current.ids.some(id => !changes.has(id)))) {
      visible.current.close();
      visible.current = undefined;
    }
    if (!arrived.length) return;
    visible.current = { ids: arrived.map(([id]) => id), close: notify("AskerDo · " + (arrived.length === 1 ? arrived[0]![1] : arrived.length + " question updates")) };
  }, [scope, notify, changes, document]);
}

// Answers pressed on another PC or on the board, until the user has looked at them. One given here is no news.
function useArrivals(slot: string, answers: ThreadView["answers"] | undefined, store: ReturnType<typeof deskStore>) {
  const [seen, setSeen] = useState<{ slot: string; ids: ReadonlySet<string> }>();
  useLayoutEffect(() => {
    if (!slot || !answers || seen?.slot === slot) return;
    let ids: string[] | undefined;
    try {
      const raw = sessionStorage.getItem(slot), values: unknown = raw && raw.length < 8192 ? JSON.parse(raw) : undefined;
      if (Array.isArray(values)) ids = values.filter(value => typeof value === "string");
    } catch { /* Kept in memory. */ }
    setSeen({ slot, ids: new Set(ids ?? answers.map(receiptOf)) });
  }, [slot, answers, seen]);
  const outcomes = store.snapshot().outcomes;
  const pressed = (answers ?? []).filter(row => row.how === "pressed" && !outcomes.has(row.id));
  const rows = seen?.slot === slot ? pressed.filter(row => !seen.ids.has(receiptOf(row))) : [];
  return { pressed, rows, acknowledge() {
    const ids = (answers ?? []).map(receiptOf);
    setSeen({ slot, ids: new Set(ids) });
    try { sessionStorage.setItem(slot, JSON.stringify(ids)); } catch { /* Memory only. */ }
  } };
}

const none: readonly never[] = [];
const changed = "The track changed just now. Look at it and try again.";
const resultOf = (status: LetGoResult["status"] | "changed", says: string | undefined, there: string): LetGoResult => status === "saved" || status === "waiting" ? { status } :
  status === "asked" ? { status, says: "Asked the thread to do it on its own " + there + ". " + (says ?? "") } : { status: "refused", says: says ?? changed };
const askWords = { finish: "Finish ", handoff: "Hand off ", park: "Park " };

// Everything the panel, the band and the cards draw for one thread. The thread view is the only source. T3's own rows add
// what only T3 knows: whether the thread works, its queue and its checkpoints.
export function useAskerDoView(selection: Scope | null, primary: boolean, getComposer: (() => Composer | null) | undefined, focusComposer: (() => void) | undefined,
  rows: readonly unknown[] = none, host?: Dock, runs?: readonly ReplyRun[], transport?: ReplyHost, messages?: readonly unknown[],
  reviewInput?: { projection: Parameters<typeof reviewSelection>[1]; eligibility: ReviewEligibility; standardStyle?: string }): View {
  const owner = useWindow();
  const { document } = owner;
  const told = useTold(messages);
  const app = desktopApp(), local = app && primary, sample = !!host?.samplePanel;
  const spot = host && !host.newDraft ? host.thread : undefined;
  const ref = useMemo(() => spot ? { thread: spot.thread, environment: spot.environment } : null, [spot?.thread, spot?.environment]);
  const chat = ref ? JSON.stringify([ref.environment, ref.thread]) : "";
  const read = useThread(ref, { local: app ? spot?.local : undefined, folder: spot?.folder, reach: spot?.reach !== false, readText, cards: told.ids });
  const pc = sample ? undefined : host?.thread?.local;
  useCourier(useMemo(() => doorHere(pc), [pc]), spot?.thread);
  const given = sample ? undefined : read?.view;
  // T3's list counts once it is loaded and settled on this thread.
  const listed = given && spot?.reach !== false && !host?.loading && !host?.transition && !host?.resolving && host?.roster?.list ? withAway(host.roster, given.t3?.away)?.list : undefined;
  const over = given && listed ? endedInT3(given, listed).join() : "";
  const view = useMemo(() => given && over ? withoutRuns(given, over.split(",")) : given, [given, over]), hash = read?.hash, client = read?.client;
  const connection = threadConnection(host?.newDraft ? "draft" : !ref && !host?.resolving ? "unscoped" : undefined, view, read, !!(app && spot?.local), computerWith(spot?.os));
  // An old read is drawn, and nothing goes to the board from it.
  const live = read?.from === "server" && view?.board === "ready" && !read.trouble;
  // A window that just opened draws the last known state, and a press on it goes to the server, which checks the version.
  const opening = !!client && !!view && !read?.tried;
  const panel = useMemo(() => view && panelOf(view, read?.look ?? chat, read?.look ?? ""), [view, read?.look, chat]);
  // A typed command needs the project page while the panel is closed.
  const [reading, setReading] = useState(false);
  const project = useProject(chat, read, !!host && !sample && !host.newDraft && (host.open || reading || (told.any && !!view && !view.track)));

  const { threadId, providerThreadId, environmentId, projectId, cwd } = selection ?? {};
  const legs = selection ? scopeKey(selection) : "";
  // Messages sent before a thread kept one name all its life carry the name of the leg that sent them.
  const [leg, setLeg] = useState<{ key: string; hash: string }>();
  useEffect(() => {
    if (!environmentId || !projectId || !threadId || !cwd || !providerThreadId) return;
    let on = true;
    void scopeDigest({ environmentId, projectId, threadId, cwd, providerThreadId }).then(hash => { if (on) setLeg({ key: legs, hash }); }, () => {});
    return () => { on = false; };
  }, [legs, environmentId, projectId, threadId, cwd, providerThreadId]);

  const review = reviewInput && host?.open && local && !sample && !host.newDraft && !host.transition && !host.resolving && !host.compacting && !host.editingQueue
    ? reviewSelection(selection, reviewInput.projection, reviewInput.eligibility, reviewInput.standardStyle) ?? null : undefined;
  const terminal = review ? host?.terminal : undefined;
  const finishKey = review && terminal
    ? JSON.stringify([legs, review.key, terminal.configPath, terminal.nativeBoard, terminal.nativeFinish]) : "";
  const currentFinish = useRef("");
  useLayoutEffect(() => {
    currentFinish.current = finishKey;
    return () => { currentFinish.current = ""; };
  }, [finishKey]);
  const readInstallation: Read = async (relativePath, signal) => {
    if (!selection) throw new Error("Installation check unavailable");
    const file = await readFile(selection.environmentId, relativePath, signal, selection.cwd);
    if (!file) throw new Error("Installation check unavailable");
    return file;
  };
  const finish = review && terminal && finishKey ? finishSetup(review, terminal, readInstallation,
    () => currentFinish.current === finishKey && !document.hidden && document.hasFocus()) : undefined;

  // The replies AskerDo sent for the user, from T3's own rows.
  const providers = host?.replyProviders;
  const calm = !!providers && !host?.transition && !host?.editingQueue && !host?.loading;
  const following = calm && !!runs && hasQueuedReply(runs);
  const switchingDraft = !!providers?.draft && providers.current.instance !== providers.draft.instance && !host?.editingQueue && host?.transition !== "clear";
  const showHistory = !!host?.open && !host.transition;
  const replyScope = host && (showHistory || switchingDraft || calm) && !sample && !host.resolving && !host.newDraft ? hash : undefined;
  const jumpReply = showHistory && !host.editingQueue && !host.loading ? host.jumpReply : undefined;
  const earlier = providers?.earlier, previous = replyScope && earlier?.length && earlier.length <= 32 ? JSON.stringify(earlier) : "";
  const [sources, setSources] = useState<{ key: string; previous: string; rows: (ReplyRoute & { hash: string; providerThreadId: string })[] }>();
  useEffect(() => {
    if (!previous || !environmentId || !projectId || !threadId || !cwd) return;
    const legs: ReplyProviders["earlier"] = JSON.parse(previous);
    let on = true;
    void Promise.all(legs.map(async ({ instance, name, providerThreadId }) => ({
      instance, name, providerThreadId, hash: await scopeDigest({ environmentId, projectId, threadId, cwd, providerThreadId }),
    }))).then(rows => { if (on) setSources({ key: chat, previous, rows }); }, () => {});
    return () => { on = false; };
  }, [chat, previous, environmentId, projectId, threadId, cwd]);
  const prior = previous && sources?.key === chat && sources.previous === previous ? sources.rows : undefined;
  const legHash = leg?.key === legs ? leg.hash : undefined;
  const activity = useMemo(() => {
    if (!replyScope || !threadId || !providerThreadId || !runs || !messages) return;
    const submitted: SavedSubmission[] = [];
    const activity = replyActivity(replyScope, threadId, providerThreadId, runs, messages, rows, jumpReply,
      providers && { current: providers.current, draft: switchingDraft ? providers.draft : undefined, earlier: prior },
      calm ? entry => submitted.push(entry) : undefined, legHash);
    return { ...activity, answers: answeredRows(threadId, providerThreadId, submitted) };
  }, [replyScope, threadId, providerThreadId, runs, messages, rows, jumpReply, providers, prior, switchingDraft, calm, legHash]);

  const sent = useMemo(() => runs && replyRuns(runs, messages, rows), [runs, messages, rows]);
  const edits = replyEdits(hash, spot?.thread, sent, messages, undefined, undefined);
  const delivery = useDelivery(sample ? undefined : hash, transport, sent, () => getComposer?.()?.getSendContext(), edits);
  const refresh = async () => { await Promise.all([read?.refresh(), project?.refresh()]); };

  function insertDraft(text: string, prefix?: string | readonly string[]) {
    if (host?.editingQueue) return "Finish editing the queued message first.";
    if (prefix && host?.transition) return "Finish or cancel the change in T3 first.";
    const composer = getComposer?.();
    if (!composer || !text) return "The message box is not ready. Try again.";
    const { prompt: draft, answeringPendingUserInput, shownPendingApprovalIds } = composer.getSendContext();
    if (answeringPendingUserInput || shownPendingApprovalIds.length) return "Finish the T3 request first.";
    if (draft.trimStart().startsWith("/")) return "Finish the slash command first.";
    if (draft.includes(text)) return "Already in the draft.";
    if (duplicateAnswer(draft, text) || (typeof prefix === "string" && draft.includes(prefix))) return "A reply is already in the draft. Edit it there or remove it first.";
    if (Array.isArray(prefix) && prefix.some(request => draft.includes(request)))
      return "Another request is in the draft. Edit it there or remove it first.";
    // We already supply a paragraph boundary. T3's optional word separator
    // would leave a trailing space on the user's original line.
    if (!composer.insertTextAtEnd((draft.trim() ? "\n\n" : "") + text, { ensureLeadingBoundary: false }))
      return "The composer is busy. Try again.";
    focusComposer?.();
    return "Added to the draft. Review before sending.";
  }

  const box = host?.box;
  const desk = useDesk(ref && !sample ? { chat, read, live: live || opening, delivery, box, once: panel?.answerPresses === "once", tasks: panel?.track.map?.rows, draft: getComposer ? insertDraft : undefined, refresh, messages } : undefined, project);
  const store = deskStore(chat);
  // An answer whose window closed before the thread was told goes out on a later read, from whichever window has the thread open.
  const posts = live ? view?.post : undefined, free = !!delivery && !delivery.closed && !box;
  const late = useRef<() => void>(() => {});
  useLayoutEffect(() => { late.current = () => { if (posts?.length && client) void tellLate({ store, delivery }, client, posts, messages); }; });
  const waits = !!posts?.length && free;
  useEffect(() => {
    if (!waits) return;
    late.current();
    const timer = owner.setInterval(() => late.current(), 5000);
    return () => owner.clearInterval(timer);
  }, [waits, chat, owner]);

  const news = useArrivals(hash && view ? "askerdo.seen." + hash : "", view?.answers, store);
  const changes = new Map(news.pressed.map(row => [receiptOf(row), row.name + (row.amended ? ": answer changed" : ": answered")] as const));
  for (const row of view?.questions ?? []) if (row.back !== undefined && !row.elsewhere) changes.set("back/" + receiptOf(row), row.name + " is back");
  useBoardNotices(live && !host?.transition && !host?.resolving ? chat : "", host?.notice, changes);

  const nameOf = (id: string) => (view?.track?.id === id ? view.track : [...project?.page?.tracks.ready ?? [], ...project?.page?.tracks.parked ?? []].find(row => row.id === id))?.name;
  // What a press here did to the track, said until it is dismissed or the thread has a track again.
  const [ended, setEnded] = useState<{ chat: string; id: string; name: string; handoff?: "waiting" | "parked" }>();
  const finished = ended?.chat === chat && !view?.track ? ended : undefined;
  // Once it was told and the thread has a track again, it is over, so a later hand off never brings the old line back.
  const shownEnd = useRef(false);
  useEffect(() => {
    if (finished || !ended) shownEnd.current = !!finished;
    else if (shownEnd.current && ended.chat === chat && view?.track) { shownEnd.current = false; setEnded(undefined); }
  }, [finished, ended, chat, view?.track]);
  const readLook = live && read?.look && client ? { scope: read.look, read: async (since: import("./desktop").LookCursor | null) => document.hidden ? undefined : client.look(since) } : undefined;
  // Where nothing joins a running turn, a waiting answer goes ahead of the change, to the provider that asked.
  const switching = activity?.warning, first = !!switching && !switching.held && !!delivery?.working && !delivery.steers;
  const warning = first ? switching.edited ? { ...switching, answers: 0 } : undefined : switching;
  const letting = view?.letting, going = letting?.track ?? (letting && letting.action !== "pickup" ? view?.track?.id : undefined);
  const release = connection.release;
  const link: Connection = { ...connection, look: readLook, ...(release && client && { release: { ...release, update: () => client.update(release.version) } }), ...(letting && { letting: { ...letting, ...(going && { track: going, name: nameOf(going) }),
      ...(live && client && going && view?.host.here && { cancel: async () => { await client.onTrack(letting.action, { track: going, cancel: true }); } }) } }), providers: host?.providers?.from !== host?.providers?.to ? host?.providers : undefined,
    finishedTrack: finished && { id: finished.id, name: finished.name, handoff: finished.handoff, dismiss: () => setEnded(undefined) },
    review, finish, replies: showHistory ? activity?.replies : undefined, queueChange: warning, pendingReplies: following && !warning ? activity?.pending : undefined, sendNow: delivery?.now };
  const timingControl = useTiming(host && !host.newDraft ? hash : undefined, host?.context, host?.compacting, sample ? undefined : panel?.meter, read?.look);

  const readCheckpoint = host?.open && !host.newDraft && !host.transition && !host.resolving && !sample && !host.editingQueue && !host.compacting && !host.loading && hash;
  const readDetail = host?.readCheckpoint;
  const checkpoint = useMemo(() => {
    if (!readCheckpoint || !threadId || !providerThreadId || !runs) return;
    const entry = chatCheckpoint(rows, runs, threadId, providerThreadId);
    if (!entry) return;
    const detail = entry.detail;
    const revision = JSON.stringify([readCheckpoint, entry.revision, detail?.revision, !!readDetail]);
    if (!detail || !readDetail) return { ...entry, revision };
    return { ...entry, revision, async verify(signal: AbortSignal) {
      if (signal.aborted) return false;
      const item = await readDetail(detail, signal);
      return !signal.aborted && matchesCheckpointDetail(detail, item);
    } };
  }, [readCheckpoint, readDetail, threadId, providerThreadId, rows, runs]);
  // The handoff form may fill only from this chat's own checkpoint on this provider.
  const handoffSource = readCheckpoint && threadId && providerThreadId ? JSON.stringify([threadId, providerThreadId]) : undefined;
  const latestTurn = useMemo(() => (runs ?? []).reduce<number>((top, run) => {
    const { threadId: thread, ordinal } = (run ?? {}) as { threadId?: unknown; ordinal?: unknown };
    return thread === threadId && typeof ordinal === "number" && Number.isSafeInteger(ordinal) ? Math.max(top, ordinal) : top;
  }, 0), [runs, threadId]);

  const pickup = usePickup({ chat, client: live ? client : undefined, held: view?.track ?? undefined, letting, refresh, delivery, title: host?.rename && host.title ? { current: host.title, offered: panel?.chatTitle, rename: host.rename } : undefined });
  const command = useCommands({ dock: host, local: app, composer: () => getComposer?.()?.getSendContext(), read: setReading,
    connected: async () => live, desk, project, panel, letGo, pickup: project && pickup, delivery });

  // Lets the track go. Work that only the PC running the thread can do is asked of the thread itself.
  async function letGo(action: "finish" | "handoff" | "park", body: object, words: string): Promise<{ status: "saved" | "waiting" | "asked" | "changed" | "refused"; says?: string | undefined }> {
    if (!live || !client || !view?.track) throw new Error("The board is away.");
    const { track } = view, reply = await client.onTrack(action, { track: track.id, version: track.version, ...body });
    if (reply.status === "saved") setEnded({ chat, id: track.id, name: track.name, ...(action !== "finish" && { handoff: action === "park" ? "parked" : "waiting" }) });
    if (reply.status !== "ask-thread") return { status: reply.status, says: reply.status === "refused" ? reply.why : undefined };
    if (!delivery) return { status: "refused", says: "The " + computerWith(spot?.os) + " that runs this thread does the rest, and this window cannot reach it now." };
    const result = await delivery.send(action + ":" + Date.now(), (askWords[action] + track.id + " " + track.name + ". " + words).trim(), askWords[action] + track.id, { pressed: true, answer: true });
    return { status: result.accepted ? "asked" : "refused", says: result.detail };
  }
  async function handoffTrack({ focus, state, whereWeWere, parkReason }: HandoffNote): Promise<LetGoResult> {
    const { status, says } = await letGo(parkReason ? "park" : "handoff", { leave: { focus, state, ...(whereWeWere && { whereWeWere }), ...(parkReason && { reason: parkReason }) } },
      "What is left: " + focus + " Where it stands: " + state + (parkReason ? " Why it is parked: " + parkReason : ""));
    return resultOf(status, says, computerWith(spot?.os));
  }
  async function finishTrack(outcome: string): Promise<LetGoResult> {
    const { status, says } = await letGo("finish", { outcome }, outcome && "What it reached: " + outcome);
    return resultOf(status, says, computerWith(spot?.os));
  }

  const dock = host && { ...host, roster: withAway(host.roster, panel?.away), answers: activity?.answers, connection: link, timingControl, checkpoint, timing: host.transition ? undefined : timingControl?.reading,
    draftRequest: getComposer ? insertDraft : undefined, recheck: ref ? async () => { await refresh(); } : undefined };
  const board: PanelData["board"] = panel && {
    panel, asOf: live || opening ? undefined : view!.at.board ?? view!.now, session: dock, workerSession: dock, draftText: getComposer ? insertDraft : undefined, delivery,
    ...(live && { finishTrack, handoffTrack }),
    handoffDraft: handoffSource ? { source: handoffSource, checkpoint, turn: latestTurn } : undefined,
    readAnswers: news.rows.length ? news.acknowledge : undefined,
    readActivity: live && client ? client.activity : undefined, locateBoard: live && client ? client.locateBoard : undefined };
  const records: RecordSource | undefined = host && (sample ? { sample, go: host.go, board: { panel: host.samplePanel! } } : { go: host.go, board, project, questions: desk && { desk } });
  return { ...sessionBand(dock, { panel, desk, project, arrivals: news.rows }), command, records, ...(panel && { board, track: panel.track.name }),
    ...(project && { project, pickup: host?.transition ? undefined : pickup }), ...(desk && { desk, questions: { desk },
      inline: !host?.open && <ComposerQuestion key={chat} desk={desk} skip={told.latest} /> }) };
}
