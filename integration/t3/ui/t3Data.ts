// What AskerDo reads from T3 and asks T3 to do, under AskerDo's names. t3Parts.ts holds what it draws with. A module a
// plain Node test loads takes only types from here.
import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { resolveComposerDispatchMode, type ComposerDispatchMode } from "@t3tools/client-runtime/state/composer-dispatch";
import { threadKey as shellKey } from "@t3tools/client-runtime/state/entities";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import { createEnvironmentRpcCommand, executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { threadRuntimeIsActive, type EnvironmentThreadShell, type ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { summarizeSubagentStatuses } from "@t3tools/client-runtime/state/subagent-display";
import { formatSelectedEffort } from "@t3tools/client-runtime/state/thread-execution";
import { deriveThreadSubagentsOverview, type ThreadSubagentsOverview } from "@t3tools/client-runtime/state/thread-subagents";
import { deriveThreadQueueWorkflowState } from "@t3tools/client-runtime/state/thread-workflows";
import { subagentRequest } from "@t3tools/client-runtime/state/threads";
import { AuthFilesystemReadScope, AuthOrchestrationOperateScope, AuthOrchestrationReadScope, AuthTerminalOperateScope, AuthTerminalReadScope } from "@t3tools/contracts/auth";
import { CommandId, EnvironmentId, MessageId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isCompactionCommandMessage, ORCHESTRATION_V2_WS_METHODS, type OrchestrationV2ProviderTurn, type OrchestrationV2ThreadProjection, type OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ServerConfig } from "@t3tools/contracts/server";
import { nextTerminalId } from "@t3tools/shared/terminalLabels";
import { collectLimitAccounts, paceRemainingPercent, remainingPercent, windowLimitsModel, type LimitAccount, type LimitPresentations } from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { useNavigate } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import type { ComponentProps } from "react";
import { composerDraftHasUserContent, composerTargetKey, useComposerDraftStore } from "~/composerDraftStore";
import { connectionAtomRuntime } from "~/connection/runtime";
import { useClientSettings, useEnvironmentSettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { openLinkedThreadRead, openSideThread } from "~/lib/sideChatPane";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { findLatestTaskList, type PendingUserInput } from "~/session-logic";
import { readThreadShell, useHiddenThreadKeys, useQuietThreadProjection, useQuietThreadVisibleTurnItems, type useDescendantSubagentShells, type useProject,
  type useReopenedRemoteTasks, type useThreadHistory, type useThreadOutline } from "~/state/entities";
import { readEnvironment, useConnectedEnvironmentIds, useEnvironmentIdentities, useEnvironmentLabel, useEnvironmentProviders,
  useEnvironmentProvidersIgnoringCheckedAt, usePrimaryEnvironment } from "~/state/environments";
import { orchestrationEnvironment } from "~/state/orchestration";
import { environmentPresentations } from "~/state/presentation";
import { projectEnvironment } from "~/state/projects";
import { environmentSession, useEnvironmentScope } from "~/state/session";
import { terminalEnvironment } from "~/state/terminal";
import { environmentThreadShells, threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { useTerminalUiStateStore } from "~/terminalUiStateStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import type { ChatComposerHandle } from "../chat/ChatComposer";
import { draftSendState } from "../chat/chatViewSend";
import { TIMELINE_MINIMAP_TARGET_OFFSET } from "../chat/MessagesTimeline.logic";
import { pendingDraftWork } from "../chat/pendingDraftWork";
import { hasPendingKeys } from "../chat/pendingKeys";
import { countPreparingComposerImages } from "../chat/preparingComposerImages";
import type { ThreadDetailsUsageInput } from "../chat/ThreadDetailsUsage";
import { resolveThreadDetailsLimits, resolveThreadHttpQuotas } from "../chat/ThreadDetailsUsage.logic";
import { threadFindStoreOf } from "../chat/threadFindStore";
import type { ThreadTimeline } from "../chat/ThreadTimeline";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";
import { recordComment, type StyleRecord } from "./t3Context";

export type { ComposerDispatchMode as SendMode, EnvironmentId, OrchestrationV2ProviderTurn as ProviderTurn,
  OrchestrationV2ThreadProjection as Projection, OrchestrationV2ThreadShell as T3Shell, ScopedThreadRef as ThreadPlace, ServerConfig, ThreadId, ThreadStructure,
  ThreadSubagentsOverview as SubagentOverview };
export type OpenThread = EnvironmentThreadShell;
export type Composer = ChatComposerHandle;
export type Outline = NonNullable<ReturnType<typeof useThreadOutline>>["projection"];
export type OpenProject = NonNullable<ReturnType<typeof useProject>>;
export type ChatHistory = Pick<ReturnType<typeof useThreadHistory>, "hasMoreHistory" | "gaps" | "loading">;
export type RunNow = OpenThread["latestRun"];
export type AgentShells = ReturnType<typeof useDescendantSubagentShells>;
// What T3 knows of agents that are gone. The name and kind of it differ between T3 versions.
export type AgentFamily = Partial<Parameters<typeof deriveThreadSubagentsOverview>[0]>;
export type ReopenedTasks = ReturnType<typeof useReopenedRemoteTasks>;
export type Words = NonNullable<Parameters<typeof deriveThreadSubagentsOverview>[0]["resolve"]>;
export type AskedInput = PendingUserInput;
export type ChatList = ComponentProps<typeof ThreadTimeline>["listRef"];

// Threads and environments.
export const threadRef = (environment: string, thread: string) => scopeThreadRef(EnvironmentId.make(environment), ThreadId.make(thread));
export const threadKey = (ref: { environmentId: string; threadId: string }) => scopedThreadKey(threadRef(ref.environmentId, ref.threadId));
export const environmentOf = (id: string) => EnvironmentId.make(id);
export const connected = (environment: string) => readEnvironment(EnvironmentId.make(environment))?.connection.phase === "connected";
export const shellOf = (ref: ScopedThreadRef) => readThreadShell(ref);
export const atWork = (shell: { runtime: Parameters<typeof threadRuntimeIsActive>[0] }) => threadRuntimeIsActive(shell.runtime);
export const usePrimaryId = () => usePrimaryEnvironment()?.environmentId;
export const useRows = (ref: ScopedThreadRef | null) => useQuietThreadVisibleTurnItems(ref);
export const useStructure = (ref: ScopedThreadRef | null) => useQuietThreadProjection(ref)?.projection ?? null;
export const taskList = (projection: Parameters<typeof findLatestTaskList>[0]) => findLatestTaskList(projection);

const scopes = { files: AuthFilesystemReadScope, read: AuthOrchestrationReadScope, operate: AuthOrchestrationOperateScope,
  terminal: AuthTerminalOperateScope, terminalRead: AuthTerminalReadScope };
// Whether this app's sign-in on that machine allows it.
export const useMay = (environment: string | null, what: keyof typeof scopes) =>
  useEnvironmentScope(environment === null ? null : EnvironmentId.make(environment), scopes[what]);

const noConfig = Atom.make(null);
// The config T3 captured for a live session. The shared config cache can outlive a T3 update.
export const useSessionConfig = (environment: string | null) =>
  useAtomValue(environment === null ? noConfig : environmentSession.initialConfigValueAtom(EnvironmentId.make(environment)));

// T3's commands. AskerDo tells of a failure in its own words.
const quiet = { reportFailure: false, reportDefect: false };
const failure = { reportFailure: false };
type Result = { _tag: "Success" } | { _tag: "Failure" };
const succeeded = (result: Result) => result._tag === "Success";
// Made at the first use, once T3's modules stand.
const once = <T,>(make: () => T) => { let made: T | undefined; return () => made ??= make(); };
const readProjection = once(() => createEnvironmentRpcCommand(connectionAtomRuntime, { label: "askerdo:agent-reading", tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection }));
const readItem = once(() => createEnvironmentRpcCommand(connectionAtomRuntime, { label: "askerdo:checkpoint-detail", tag: ORCHESTRATION_V2_WS_METHODS.getTurnItem }));

export async function readFile(environment: string, path: string, signal: AbortSignal, cwd = "~") {
  const result = await executeAtomQuery(appAtomRegistry, projectEnvironment.readFile({ environmentId: EnvironmentId.make(environment),
    input: { cwd, relativePath: path, allowMissing: true } }), { label: "Read AskerDo", reportFailure: false, refresh: true, signal });
  return result._tag === "Success" ? result.value : undefined;
}
// The nodes and turns of another thread, for what its agent reports.
export function useReadThread() {
  const read = useAtomCommand(readProjection(), quiet);
  return useStableCallback(async (ref: ScopedThreadRef, signal: AbortSignal) => {
    const result = await read({ environmentId: ref.environmentId, input: { threadId: ref.threadId, fields: ["nodes", "providerTurns"] } }, { signal });
    return result._tag === "Success" ? result.value : null;
  });
}
export function useReadItem() {
  const read = useAtomCommand(readItem(), quiet);
  return async (ref: ScopedThreadRef, item: string, signal: AbortSignal) => {
    const result = await read({ environmentId: ref.environmentId, input: { threadId: ref.threadId, itemId: TurnItemId.make(item) } }, { signal });
    return result._tag === "Success" ? result.value.item : null;
  };
}

type InputOf<C extends { run: (...args: never[]) => unknown }> = Extract<Parameters<C["run"]>[1], { input: unknown }>["input"];
type Start = InputOf<typeof threadEnvironment.startTurn>;
export type Send = { ref: ScopedThreadRef; command: string; message: string; text: string; mode: ComposerDispatchMode } &
  Pick<Start, "runtimeMode" | "interactionMode">;
const turnOf = ({ ref, command, message, text, mode, runtimeMode, interactionMode }: Send) => ({ environmentId: ref.environmentId, input: {
  threadId: ref.threadId, commandId: CommandId.make(command),
  message: { messageId: MessageId.make(message), role: "user" as const, text, attachments: [] },
  runtimeMode, interactionMode, dispatchMode: mode, resendAfterSocketLoss: false,
} });
// Only a refusal proves that T3 kept nothing of a message.
const answerOf = (result: Result) => {
  if (succeeded(result)) return { ok: true };
  const error = squashAtomCommandFailure(result as never) as { _tag?: unknown } | undefined;
  return { ok: false, refused: error?._tag === "OrchestrationV2DispatchCommandError" };
};
// Sends to any thread. The open chat's own send first asks T3 for the permission, as T3's message box does.
export function useSend() {
  const start = useAtomCommand(threadEnvironment.startTurn, quiet);
  return async (send: Send) => answerOf(await start(turnOf(send)));
}
export function useSendHere() {
  const start = useOrchestrationCommand(threadEnvironment.startTurn, failure);
  return async (send: Send) => answerOf(await start(turnOf(send)));
}
// Whether a turn is a /compact of its own, behind which T3 queues whatever is sent.
export const compactTurn = (projection: Outline | null, run: string | null | undefined) => {
  const id = run && projection?.runs.find(row => row.id === run)?.userMessageId, message = id && projection?.messages.find(row => row.id === id);
  return !!message && isCompactionCommandMessage(message);
};
export const sendMode = (input: Parameters<typeof resolveComposerDispatchMode>[0]) => resolveComposerDispatchMode(input);

// The queue of one thread, and what T3 can do with it.
export function useQueue(ref: ScopedThreadRef | null, projection: Parameters<typeof deriveThreadQueueWorkflowState>[0] | null | undefined) {
  const resume = useOrchestrationCommand(threadEnvironment.resumeThreadQueue, failure);
  const promote = useOrchestrationCommand(threadEnvironment.promoteQueuedRun, failure);
  const reorder = useOrchestrationCommand(threadEnvironment.reorderQueuedRun, failure);
  const interrupt = useOrchestrationCommand(threadEnvironment.interruptTurn, failure);
  if (!ref || projection?.thread.id !== ref.threadId) return null;
  const { environmentId, threadId } = ref, state = deriveThreadQueueWorkflowState(projection);
  type Run = (typeof state.queuedRuns)[number]["run"];
  const active = state.activeRun;
  return {
    runs: state.queuedRuns, active, sendsNow: state.canSendNow, joinsNow: state.canPromoteToSteer,
    release: async (run: Run) => succeeded(await resume({ environmentId, input: { threadId, runId: run.id } })),
    move: async (run: Run, before: Run) => succeeded(await reorder({ environmentId, input: { threadId, runId: run.id, beforeRunId: before.id } })),
    join: async (run: Run) => !!active && succeeded(await promote({ environmentId, input: { threadId, queuedRunId: run.id, targetRunId: active.id } })),
    stop: async () => !!active && succeeded(await interrupt({ environmentId, input: { threadId, runId: active.id } })),
  };
}

export function useThreadPresses() {
  const answer = useOrchestrationCommand(threadEnvironment.respondToUserInput, failure);
  const update = useOrchestrationCommand(threadEnvironment.updateMetadata, failure);
  return {
    answer: async ({ environmentId, threadId }: ScopedThreadRef, requestId: InputOf<typeof threadEnvironment.respondToUserInput>["requestId"], question: string, text: string) =>
      succeeded(await answer({ environmentId, input: { threadId, requestId, answers: { [question]: text } } })),
    rename: async ({ environmentId, threadId }: ScopedThreadRef, title: string) => succeeded(await update({ environmentId, input: { threadId, title } })),
  };
}

export const freeTerminal = (taken: readonly string[]) => nextTerminalId(taken, crypto.randomUUID());
export const showTerminal = (ref: ScopedThreadRef, id: string) => useTerminalUiStateStore.getState().newTerminal(ref, id);
type OpenInput = InputOf<typeof terminalEnvironment.open>;
export function useOpenTerminal() {
  const open = useAtomCommand(terminalEnvironment.open, quiet);
  return async (ref: ScopedThreadRef, input: Omit<OpenInput, "threadId">, signal: AbortSignal) => {
    const result = await open({ environmentId: ref.environmentId, input: { ...input, threadId: ref.threadId } }, { signal });
    return result._tag === "Success" ? result.value : undefined;
  };
}

// Agents.
export const requestOf = (shell: Parameters<typeof subagentRequest>[0]) => subagentRequest(shell);
export const effortWords = (...args: Parameters<typeof formatSelectedEffort>) => formatSelectedEffort(...args);
export function useSubagents(input: Omit<Parameters<typeof deriveThreadSubagentsOverview>[0], "isThreadHidden"> | null, environment: string) {
  const hidden = useHiddenThreadKeys();
  if (!input) return undefined;
  const environmentId = EnvironmentId.make(environment);
  const overview = deriveThreadSubagentsOverview({ ...input, isThreadHidden: threadId => hidden.has(shellKey({ environmentId, threadId })) });
  return { overview, words: summarizeSubagentStatuses(overview.statuses, input.resolve) };
}
export const useAllProviders = () => useEnvironmentProviders();
export const providerName = (provider: Parameters<typeof resolveProviderInstanceDisplayName>[0]) => resolveProviderInstanceDisplayName(provider);

// The threads of agents on other machines, as far as this app is connected to them.
const shellsAtom = Atom.family((places: string) => Atom.make(get => new Map((JSON.parse(places) as [string, string][]).map(([environment, thread]) =>
  [thread, get(environmentThreadShells.quietThreadShellAtom(threadRef(environment, thread)))]))));
export const useShells = (places: readonly (readonly [string, string])[]) => useAtomValue(shellsAtom(JSON.stringify(places)));
export function useMachines(environment: string) {
  const providers = useEnvironmentProvidersIgnoringCheckedAt(), label = useEnvironmentLabel(EnvironmentId.make(environment));
  const saved = useEnvironmentIdentities(), online = useConnectedEnvironmentIds();
  return { providers, label, offline: (id: string) => saved.some(e => e.environmentId === id) && !online.some(c => c === id) };
}
type StopTarget = NonNullable<ThreadSubagentsOverview["rows"][number]["stopTarget"]>;
export function useStopAgent(environment: string) {
  const interrupt = useAtomCommand(threadEnvironment.interruptTurn, quiet), stop = useAtomCommand(orchestrationEnvironment.stopWorkflow, quiet);
  const workflows = useAtomValue(orchestrationEnvironment.stopWorkflow.permissionAtom(EnvironmentId.make(environment)));
  return { workflows, stop: async (place: string, target: StopTarget) => {
    const environmentId = EnvironmentId.make(place);
    return succeeded(target.kind === "workflow" ? await stop({ environmentId, input: target.input }) : await interrupt({ environmentId, input: target.input }));
  } };
}
// Opens another thread the way T3's own list of agents does: beside this one, or in its place.
export function useOpenThread() {
  const navigate = useNavigate();
  const go = (ref: ScopedThreadRef) => void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  return {
    go,
    beside: (here: ScopedThreadRef, ref: ScopedThreadRef) => openSideThread({ threadRef: ref, panelRef: here, intent: "primary", navigate: go }),
    // One on a machine this app is not connected to, read through the thread that started it.
    through: (here: ScopedThreadRef, ref: ScopedThreadRef, label: string, title: string) => openLinkedThreadRead({ panelRef: here, intent: "primary", navigate,
      target: { viaEnvironmentId: here.environmentId, environmentId: ref.environmentId, threadId: ref.threadId, label, title } }),
  };
}

// Drafts and the message box.
export const draftStore = () => useComposerDraftStore;
type DraftState = ReturnType<typeof useComposerDraftStore.getState>;
export type DraftTarget = Parameters<DraftState["getComposerDraft"]>[0];
export const useDraft = <T,>(target: DraftTarget, read: (draft: ReturnType<DraftState["getComposerDraft"]>) => T) =>
  useComposerDraftStore(store => read(store.getComposerDraft(target)));
export const draftOf = (target: DraftTarget) => useComposerDraftStore.getState().getComposerDraft(target);
export const setDraft = (target: DraftTarget, prompt: string) => useComposerDraftStore.getState().setPrompt(target, prompt);
export const draftKey = (target: Parameters<typeof composerTargetKey>[0]) => composerTargetKey(target);
// Whether the draft holds anything beside its words, uploads on their way included.
export const holdsMore = (target: DraftTarget, key: string) => {
  const draft = draftOf(target);
  return (!!draft && composerDraftHasUserContent({ ...draft, prompt: "" })) || countPreparingComposerImages(key) > 0;
};
export const draftSending = (key: string) => draftSendState(key).sendInFlight.current;
export const draftPending = (key: string) => pendingDraftWork.has(key) || countPreparingComposerImages(key) > 0 || hasPendingKeys(key);

export const addStyleRecord = (target: DraftTarget, record: StyleRecord) =>
  useComposerDraftStore.getState().addReviewComment(target, recordComment(record), { appendReference: false });

// The open chat. Its names on the left are the ones ChatHost.tsx draws or reads.
export { ChatComposer as T3Composer } from "../chat/ChatComposer";
export { ThreadTimeline as T3Timeline } from "../chat/ThreadTimeline";
export { useStableCallback as useSteady };
export const useFollowUp = (environment: string) => useEnvironmentSettings(EnvironmentId.make(environment)).followUpBehavior;
export const replyOffset = TIMELINE_MINIMAP_TARGET_OFFSET;
export const findShown = (view: Window) => threadFindStoreOf(view).getState().threadKey;

// The provider's limits, from the same accounts, hubs and sources as T3's details pane.
export type ChatLimits = Pick<ThreadDetailsUsageInput, "providerInstanceId" | "model" | "sources"> & { providers: Parameters<typeof resolveThreadDetailsLimits>[2] };
export const useShowsUsed = () => useClientSettings(settings => settings.usageLimitsShowUsed);
export function limitsOf({ providerInstanceId, model, providers, sources }: ChatLimits, now: number) {
  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  return { resolved, quotas: resolveThreadHttpQuotas(providerInstanceId, sources), notice: resolved?.kind === "instance" ? limitsNotice(resolved.limits) : null };
}
// The accounts of every machine this app knows, one entry per login, merged by the function behind T3's Usage page.
export const useAccountSources = (): LimitPresentations => useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
export type Account = LimitAccount & { own: boolean; name: string; machines: string[] };
const restOfHere = once(() => EnvironmentId.make("askerdo-rest"));
export function accountsOf(all: LimitPresentations, environment: string, instance: ChatLimits["providerInstanceId"]): Account[] {
  const here = EnvironmentId.make(environment), presentation = all.get(here), config = presentation?.serverConfig;
  // The thread's own entry stands apart, so the login that holds it can be told from this machine's others.
  const split = new Map(presentation && config ? [
    [here, { entry: presentation.entry, serverConfig: { providers: config.providers.filter(p => p.instanceId === instance) } }],
    [restOfHere(), { entry: presentation.entry, serverConfig: { ...config, providers: config.providers.filter(p => p.instanceId !== instance) } }],
  ] as const : []) as Map<EnvironmentId, NonNullable<typeof presentation>>;
  for (const [id, other] of all) if (id !== here) split.set(id, other);
  return collectLimitAccounts(split).map(account => {
    const { namedBy } = account, named = namedBy && split.get(namedBy.environmentId)?.serverConfig?.providers.find(p => p.instanceId === namedBy.instanceId);
    return { ...account, own: account.environments.some(e => e.environmentId === here),
      name: named ? providerName(named) : account.displayName ?? account.sourceLabel ?? String(account.driver),
      machines: [...new Set(account.environments.map(e => e.label))] };
  });
}
// A limit of one model alone says nothing about a thread on another.
export const limitsThis = (window: { id: string; modelIds?: readonly string[] | undefined }, model: string | null) =>
  windowLimitsModel(window, model) && (!window.modelIds || (model !== null && window.modelIds.includes(model)));
// T3's Usage page, on its limits.
export function useUsagePage() {
  const navigate = useNavigate();
  return useStableCallback(() => {
    saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
    void navigate({ to: "/usage" });
  });
}
export const left = (window: Parameters<typeof remainingPercent>[0]) => remainingPercent(window);
export const pace = (window: Parameters<typeof paceRemainingPercent>[0], now: number) => paceRemainingPercent(window, now);
