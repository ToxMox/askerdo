// Where AskerDo stands in T3's chat screen. useAskerDo reads one chat, and the parts below draw it. mount.mjs only adds
// the call and these elements to T3's file, so what AskerDo needs from that file is the list in Chat.
import { createContext, use, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import { activeStep, backgroundRows } from "./agents";
import { useNotices } from "./buildNotice";
import { builtFor, nativeBoard, nativeFinish, styleNote as defaultStyle, workRequest } from "./built";
import { Commands, Rings, Strip } from "./chatSlots";
import { draftReview } from "./handoffBatch";
import { checkHandoffDrafts } from "./handoffDrafts";
import { Limits, RowLimits } from "./Limits";
import { localVersion } from "./localVersion";
import { ChatRecords } from "./panelContext";
import { createReplyJump } from "./replyJump";
import { hasQueuedReply } from "./replyTrail";
import { activityHistory, agentRoster, planSignal, type ChildRequest, type Context } from "./session";
import { attachStyle, draftStyle } from "./styleDraft";
import { queuedStyles, stashable, styleRequest } from "./styleRecord";
import { computerWith } from "./system";
import { commentRecord, contextReferences } from "./t3Context";
import { addStyleRecord, compactTurn, draftKey, draftOf, draftPending, draftSending, draftStore, findShown, freeTerminal, holdsMore, providerName,
  replyOffset, requestOf, setDraft, showTerminal, T3Composer, T3Timeline, taskList, threadKey, threadRef, useAllProviders, useDraft, useFollowUp, useMay,
  useOpenTerminal, usePrimaryId, useReadItem, useRows, useSendHere, useSessionConfig, useSteady, useStructure, useSubagents, useThreadPresses, useUsagePage,
  type AgentFamily, type AgentShells, type AskedInput, type ChatHistory, type ChatLimits, type ChatList, type Composer, type DraftTarget, type OpenProject, type OpenThread, type Outline, type ReopenedTasks,
  type RunNow, type ServerConfig, type ThreadPlace, type Words } from "./t3Data";
import { toast, useWindow } from "./t3Parts";
import { TimelineAnswers } from "./TimelineAnswers";
import { useAgents } from "./useAgents";
import { doorHere, useAskerDoView } from "./useAskerDoBand";
import { useDock } from "./useDock";
import { useTurnMessages } from "./useTurnMessages";
import { providerSwitchPending, scopeKey } from "./view";
import { Workspace } from "./Workspace";

// The names are the ones T3's chat screen has for these values.
type Chat = {
  routeThreadRef: ThreadPlace; embedded: boolean;
  activeThread: Pick<OpenThread, "id" | "environmentId" | "projectId" | "modelSelection" | "title" | "branch" | "worktreePath"> | null | undefined;
  serverThread: OpenThread | null; serverProjection: Outline | null; activeProject: OpenProject | null;
  serverConfig: Pick<ServerConfig, "usageLimitSources" | "keybindingsConfigPath" | "environment"> | null; providerStatuses: ChatLimits["providers"];
  activeLatestRun: RunNow; latestRunSettled: boolean; activeRuntime: { activeRunId: string | null } | null;
  phase: string; canSteer: boolean; isWorking: boolean; isCompacting: boolean;
  pendingApprovals: readonly unknown[]; pendingUserInputs: readonly AskedInput[]; pendingBackgroundTasks: Parameters<typeof backgroundRows>[0] & NonNullable<Parameters<typeof activityHistory>[5]>;
  hasActiveSubagents: boolean; hasDeferredTurnWork: boolean; subagentsTabStatus: ChildRequest | "running" | null; subagentsSurfaceAvailable: boolean;
  rawChildSubagentShells: AgentShells; childSubagentShells: AgentShells; agentFamily: AgentFamily; reopenedRemoteTasks: ReopenedTasks; messages: Words;
  serverThreadHistory: ChatHistory; threadHistoryControls: { readonly onLoadEarlier?: ((item?: string) => void) | undefined } | undefined; activeContextWindow: Context | null;
  freshSessionPending: boolean; pendingHandoff: unknown; pendingHandoffSelection: { readonly instanceId: string } | null | undefined; pendingHandoffSelectionUsable: boolean;
  multipleModelSelections: unknown;
  queuedRunEdit: { readonly editingRunId: string | null; readonly isEditing: boolean; readonly draftTarget: DraftTarget; readonly canMoveEditToStash: boolean;
    readonly editingAttachments: readonly unknown[] | null };
  composerSendHeld: boolean; hasHeldQueuedRuns: boolean; activeEnvironmentUnavailable: boolean; missingWorkspace: unknown; isPreparingWorktree: boolean;
  isRevertingCheckpoint: boolean; threadDetailLoading: boolean; syncingPrimaryThread: boolean; feedbackUploading: boolean; isSendBusy: boolean;
  backgroundSubmissionPending: boolean; runtimeMode: OpenThread["runtimeMode"];
  terminalUiState: { readonly terminalIds: readonly string[] }; activeServerOrderedTerminalIds: readonly string[];
  activeProviderInstanceId: ChatLimits["providerInstanceId"]; activeUsageModel: ChatLimits["model"];
  providerSubagentModelLabel: string; providerSubagentEffortLabel: string | null;
  isGitRepo: boolean; addDiffSurfaceStable: () => void; addSubagentsSurfaceStable: () => void; scheduleComposerFocusStable: () => void;
  promptRef: { current: string }; composerRef: RefObject<Composer | null>; legendListRef: ChatList;
};
const noSources: ChatLimits["sources"] = [];
// A T3 on Windows, by its settings file. The check of one turn runs in PowerShell with a Windows program, so a Mac's
// own T3 (/Users/<name>/.t3/userdata/keybindings.json) is this computer everywhere but is not offered it.
const checksTurns = /^[a-z]:\\Users\\[^\\]+\\\.t3\\userdata\\keybindings\.json$/i;

// ChatView needs React Compiler to keep its values steady, and a broken rule makes the compiler skip the component. So the
// refs go in under their own names, and none comes back out.
export function useAskerDo({ routeThreadRef, embedded, activeThread, serverThread, serverProjection, activeProject, serverConfig, providerStatuses, activeLatestRun,
  latestRunSettled, activeRuntime, phase, canSteer, isWorking, isCompacting, pendingApprovals, pendingUserInputs, pendingBackgroundTasks, hasActiveSubagents,
  hasDeferredTurnWork, subagentsTabStatus, subagentsSurfaceAvailable, rawChildSubagentShells, childSubagentShells, agentFamily, reopenedRemoteTasks,
  messages, serverThreadHistory, threadHistoryControls, activeContextWindow, freshSessionPending, pendingHandoff, pendingHandoffSelection,
  pendingHandoffSelectionUsable, multipleModelSelections, queuedRunEdit, composerSendHeld, hasHeldQueuedRuns, activeEnvironmentUnavailable, missingWorkspace,
  isPreparingWorktree, isRevertingCheckpoint, threadDetailLoading, syncingPrimaryThread, feedbackUploading, isSendBusy, backgroundSubmissionPending, runtimeMode,
  terminalUiState, activeServerOrderedTerminalIds, activeProviderInstanceId, activeUsageModel, providerSubagentModelLabel, providerSubagentEffortLabel, isGitRepo,
  addDiffSurfaceStable, addSubagentsSurfaceStable, scheduleComposerFocusStable, promptRef, composerRef, legendListRef }: Chat) {
  const owner = useWindow(), page = owner.document;
  const { environmentId } = routeThreadRef, route = threadKey(routeThreadRef);
  const saved = serverThread !== null, primary = usePrimaryId();
  useNotices(doorHere(primary));
  const here = activeThread ? threadRef(activeThread.environmentId, activeThread.id) : null;
  const shown = !!here && threadKey(here) === route;
  const files = useMay(here?.environmentId ?? null, "files"), reads = useMay(here?.environmentId ?? null, "read"), operates = useMay(environmentId, "operate");
  const terminals = useMay(environmentId, "terminal"), seesTerminals = useMay(environmentId, "terminalRead");
  // The chat on screen now, for work that finishes after the user moved on.
  const now = useRef<string | null>(route);
  useLayoutEffect(() => {
    now.current = route;
    return () => { now.current = null; };
  }, [route]);
  const isHere = useSteady((key: string) => now.current === key);
  const attended = () => !page.hidden && page.hasFocus();

  const provider = serverProjection?.providerThreads.find(leg => leg.id === serverProjection.thread.activeProviderThreadId);
  const folder = activeThread?.worktreePath ?? activeProject?.workspaceRoot ?? undefined;
  // One of an agent's requests, which its own tab in T3 already reconciles.
  const childRequest = subagentsTabStatus === "running" ? null : subagentsTabStatus;
  const draft = !saved && !!activeThread && shown;
  const key = !embedded && activeThread && (saved || draft)
    ? JSON.stringify([activeThread.environmentId, activeThread.projectId, activeThread.id, draft ? "draft" : "saved",
        draft ? activeThread.modelSelection.instanceId : provider?.id ?? serverThread?.activeProviderThreadId]) : null;
  // T3's own chat screen does not read every row and node, so AskerDo asks for them itself.
  const detail = key && saved ? routeThreadRef : null;
  const rows = useRows(detail), structure = useStructure(detail);
  const plan = embedded ? null : taskList(serverProjection);
  const turn = useTurnMessages({ thread: saved && activeThread ? threadRef(environmentId, activeThread.id) : null, projection: structure,
    running: phase === "running" || phase === "connecting", canSteer, setting: useFollowUp(environmentId) });
  const dock = useDock(key, embedded ? null : route);

  const switching = !!(serverThread && serverProjection && serverThread.id === serverProjection.thread.id &&
    providerSwitchPending(serverThread.modelSelection.instanceId, serverProjection.thread, provider));
  const outgoing = switching ? providerStatuses.find(p => p.instanceId === provider?.providerInstanceId) : undefined;
  const incoming = switching && serverThread?.modelSelection.instanceId === serverProjection?.thread.providerInstanceId
    ? providerStatuses.find(p => p.instanceId === serverThread?.modelSelection.instanceId) : undefined;
  const transition = freshSessionPending ? "clear" as const : pendingHandoff ? "handoff" as const : undefined;
  const signal = planSignal({ current: activeLatestRun, plan, working: isWorking || isCompacting, settled: latestRunSettled, approvals: pendingApprovals.length,
    inputs: pendingUserInputs.length, childRequest, background: hasActiveSubagents || pendingBackgroundTasks.length > 0 });
  const own = !!activeThread && serverProjection?.thread.id === activeThread.id && serverProjection.thread.projectId === activeThread.projectId;
  const activity = key && saved && activeThread
    ? { ...activityHistory(rows, activeThread.id, serverProjection?.runs, !!(serverThreadHistory.hasMoreHistory || serverThreadHistory.gaps?.length || hasDeferredTurnWork),
        activeLatestRun, pendingBackgroundTasks, own ? serverProjection?.providerTurns : undefined),
        background: backgroundRows(pendingBackgroundTasks, id => rows.find(row => row.item.id === id)?.item.startedAt),
        step: activeStep(rows, activeThread.id, activeLatestRun) } : undefined;

  const subagents = useSubagents(key && saved && activeThread && subagentsSurfaceAvailable
    ? { currentThreadId: activeThread.id, projection: structure, shells: rawChildSubagentShells, reopenedRemoteTaskIds: reopenedRemoteTasks,
        resolve: messages, ...agentFamily } : null, activeThread?.environmentId ?? environmentId);
  // A chat of its own, which no other thread, agent or workflow started.
  const line = own ? serverProjection?.thread : undefined;
  const root = !!line && line.lineage.rootThreadId === line.id && line.lineage.parentThreadId === null && line.lineage.relationshipToParent === null &&
    !line.lineage.sideChat && !line.lineage.workflowStep && line.forkedFrom === null && line.delegatedFrom == null && line.workflowRun == null;
  const providers = useAllProviders();
  const reported = subagents ? agentRoster(subagents.overview, subagents.words, !transition && root && activeThread
    ? { threadId: activeThread.id, shells: childSubagentShells, requestOf, providers, kind: childRequest } : undefined) : undefined;
  const settledHere = shown && here?.environmentId === environmentId && !activeEnvironmentUnavailable && !threadDetailLoading && !syncingPrimaryThread;
  const roster = useAgents(reported, subagents?.overview, { environmentId, threadId: activeThread?.id ?? null, shells: childSubagentShells,
    root: !transition && !dock.samplePanel && root && settledHere, primary: environmentId === primary, current: () => isHere(route) });

  const selection = files && key && serverThread && activeThread && activeProject && folder && provider &&
    serverThread.id === activeThread.id && serverThread.environmentId === activeThread.environmentId &&
    activeProject.environmentId === activeThread.environmentId && activeProject.id === activeThread.projectId && serverThread.activeProviderThreadId === provider.id
    ? { environmentId: activeThread.environmentId, projectId: activeProject.id, threadId: activeThread.id, cwd: folder, providerThreadId: provider.id } : null;
  // The thread itself, whichever provider or folder it has. AskerDo finds everything by it.
  const thread = key && saved && activeThread && shown
    ? { thread: activeThread.id, environment: activeThread.environmentId, local: primary, reach: !activeEnvironmentUnavailable, folder, os: serverConfig?.environment.platform.os } : undefined;
  const presses = useThreadPresses(), readItem = useReadItem(), openTerminal = useOpenTerminal(), send = useSendHere();
  // T3's own question box. It takes a free answer when only one of its questions has to be answered.
  const asked = pendingUserInputs[0];
  const needed = asked && (asked.questions.length === 1 ? asked.questions : asked.questions.filter(question => question.required !== false));

  const named = (id: string | null | undefined) => {
    const status = id && providerStatuses.find(entry => entry.instanceId === id);
    return status ? { instance: status.instanceId as string, name: providerName(status) } : id ? { instance: id, name: "" } : undefined;
  };
  const current = named(provider?.providerInstanceId);
  // A draft handoff is the moment to warn, while the saved provider still owns the queue.
  const drafted = pendingHandoffSelectionUsable ? named(pendingHandoffSelection?.instanceId) : undefined;
  const editing = queuedRunEdit.isEditing;
  const replyProviders = current && selection && serverProjection && shown && provider?.ownerNodeId === null && provider.appThreadId === selection.threadId &&
    serverProjection.thread.activeProviderThreadId === selection.providerThreadId && serverProjection.thread.id === selection.threadId && !freshSessionPending && !switching
    ? { current, draft: multipleModelSelections === null ? drafted : undefined,
        earlier: (!transition && (dock.open || (!editing && hasQueuedReply(serverProjection.runs)))) || (drafted && !editing) ? serverProjection.providerThreads.flatMap(leg => {
          if (leg.appThreadId !== selection.threadId || leg.ownerNodeId !== null || leg.id === selection.providerThreadId) return [];
          const known = named(leg.providerInstanceId);
          return known ? [{ ...known, providerThreadId: leg.id as string }] : [];
        }) : [] } : undefined;

  const [jumps] = useState(() => createReplyJump(replyOffset));
  const replies = selection && shown && dock.open && !dock.samplePanel && !transition && !threadDetailLoading && !syncingPrimaryThread ? scopeKey(selection) : null;
  useLayoutEffect(() => jumps.bind(replies, legendListRef, () => isHere(route) && findShown(owner) !== route), [jumps, replies, legendListRef, isHere, route, owner]);

  // The open chat of this PC, whose provider session this is. Reading a checkpoint and opening a terminal need it.
  const mine = root && !!here && !!provider && environmentId === primary && here.environmentId === environmentId && provider.appThreadId === here.threadId &&
    provider.ownerNodeId === null && serverProjection?.thread.activeProviderThreadId === provider.id && !activeEnvironmentUnavailable;
  const settled = !missingWorkspace && !isPreparingWorktree && !isRevertingCheckpoint && !isCompacting && !pendingApprovals.length && !pendingUserInputs.length;
  const model = providerSubagentModelLabel || activeUsageModel, effort = providerSubagentEffortLabel;
  const openUsage = useUsagePage();
  const limits = { providerInstanceId: activeProviderInstanceId, model: activeUsageModel, providers: providerStatuses, sources: serverConfig?.usageLimitSources ?? noSources };
  const onAgents = subagentsSurfaceAvailable ? addSubagentsSurfaceStable : undefined;
  const target = queuedRunEdit.draftTarget, targetKey = draftKey(target);
  const logo = provider && { driver: provider.driver, name: current?.name || provider.driver };
  const view = useAskerDoView(
    selection, activeThread?.environmentId === primary, () => composerRef.current, scheduleComposerFocusStable, rows,
    key ? { ...dock, chat: route, newDraft: draft, thread, transition, replyProviders, editingQueue: editing,
      notice: title => thread ? toast(here, "info", title, { timeout: 5000 }) : () => {},
      box: asked && thread ? { answer: async text => {
        const question = needed?.length === 1 ? needed[0] : undefined;
        if (!question || question.allowCustomAnswer === false || asked.responseCapability === "not_resumable" || !activeThread || !operates) return false;
        return presses.answer(threadRef(environmentId, activeThread.id), asked.requestId, question.id, text);
      } } : undefined,
      rename: operates && serverThread && shown && activeThread ? async title => {
        if (!await presses.rename(threadRef(environmentId, activeThread.id), title)) throw new Error("T3 did not rename this thread.");
      } : undefined,
      jumpReply: replies ? (messageId, runId, trigger) => jumps.jump(replies, messageId, runId, trigger) : undefined,
      readCheckpoint: reads && replies && selection && mine && settled && !childRequest && !editing && !feedbackUploading && !isSendBusy && !backgroundSubmissionPending
        ? async (wanted, signal) => {
          const still = () => !signal.aborted && isHere(route) && attended() && wanted.threadId === selection.threadId;
          if (!still()) return null;
          const item = await readItem(threadRef(environmentId, wanted.threadId), wanted.itemId, signal);
          return still() ? item : null;
        } : undefined,
      providers: outgoing && incoming ? { from: providerName(outgoing), to: providerName(incoming) } : undefined,
      resolving: saved && (threadDetailLoading || syncingPrimaryThread),
      terminal: terminals && seesTerminals && operates && files && mine && here && !transition && !switching && serverThread && shown && here.threadId === serverThread.id &&
        serverConfig && settled ? {
          configPath: serverConfig.keybindingsConfigPath, nativeBoard, nativeFinish,
          open: async (wanted, signal) => {
            const still = () => isHere(route) && !signal.aborted && attended();
            if (!still()) return false;
            const terminalId = freeTerminal([...terminalUiState.terminalIds, ...activeServerOrderedTerminalIds]);
            const session = await openTerminal(here, { ...wanted, terminalId, cols: 120, rows: 30, stopOnSettle: true }, signal);
            if (!still() || !session || session.threadId !== here.threadId || session.terminalId !== terminalId || session.cwd !== wanted.cwd ||
              session.worktreePath !== null) return false;
            showTerminal(here, terminalId);
            return session.status === "running" && typeof session.pid === "number" && session.pid > 0;
          },
        } : undefined,
      context: activeContextWindow, working: isWorking, compacting: isCompacting, agents: serverThread?.runningSubagentCount ?? null, branch: activeThread?.branch ?? null,
      project: activeProject?.title ?? null, t3Project: activeProject ?? undefined, title: activeThread?.title ?? null, folder: folder ?? null,
      worktree: !!activeThread?.worktreePath, logo, model, effort, steps: plan?.steps, step: plan?.steps.find(step => step.status === "running")?.text,
      activity, roster, signal, onAgents, earlier: threadHistoryControls?.onLoadEarlier, loading: serverThreadHistory.loading, limits: <Limits compact {...limits} /> } : undefined,
    serverProjection?.runs,
    key && shown && activeThread && serverThread && operates ? {
      working: isWorking,
      blocked: pendingApprovals.length || pendingUserInputs.length ? "Finish the T3 request first."
        // T3 puts a message into a turn that sums itself up, or queues it behind a /compact. Only a provider that takes none then has to wait.
        : isCompacting && !canSteer && !compactTurn(serverProjection, activeRuntime?.activeRunId) ? "Wait for compaction to finish."
        : activeEnvironmentUnavailable ? "T3 on this thread's " + computerWith(serverConfig?.environment.platform.os) + " does not answer."
        : missingWorkspace || isPreparingWorktree || isRevertingCheckpoint || threadDetailLoading || feedbackUploading ||
          activeProviderInstanceId === null ? "Wait for this thread to be ready."
        : transition || composerSendHeld || editing || multipleModelSelections !== null ? "Finish the current composer action first." : null,
      // A paused queue blocks every send except an explicit correction, which releases it.
      held: hasHeldQueuedRuns,
      draft: () => draftOf(target)?.prompt ?? "",
      steers: turn.steers, first: turn.first, now: turn.now,
      async post(id, text, away, answer) {
        // T3's own send in progress is the open chat's.
        if (isHere(route) ? draftSending(route) : !away) return "skipped";
        return turn.post(id, !!answer, (command, mode) => send({ ref: threadRef(environmentId, activeThread.id), command, message: id, text, mode, runtimeMode,
          interactionMode: serverThread.interactionMode }));
      },
    } : undefined,
    serverProjection?.messages,
    provider?.driver === "codex" && root && serverConfig && checksTurns.test(serverConfig.keybindingsConfigPath)
      ? { projection: structure, standardStyle: styleRequest(defaultStyle), eligibility: {
          local: environmentId === primary,
          current: !!(key && operates && reads && shown && serverThread && here?.environmentId === environmentId && serverThread.id === here.threadId),
          working: isWorking, activeRunId: activeRuntime?.activeRunId ?? null,
          blocked: !!(transition || switching || hasDeferredTurnWork || activeEnvironmentUnavailable || !settled || threadDetailLoading || syncingPrimaryThread ||
            feedbackUploading || isSendBusy || backgroundSubmissionPending || activeLatestRun?.turnEnded || latestRunSettled || composerSendHeld || hasHeldQueuedRuns ||
            childRequest || editing || hasActiveSubagents || pendingBackgroundTasks.length),
        } } : undefined,
  );

  // The reply style as a chip in the draft.
  const styleNote = view.boardPanel?.styleNote ?? defaultStyle, request = styleRequest(styleNote);
  const styleState = useDraft(target, held => key && dock.open ? draftStyle(held, request) : "empty");
  const styleBlocked = !key || !shown || (!draft && (!operates || !serverThread)) || activeEnvironmentUnavailable || missingWorkspace || isPreparingWorktree ||
      threadDetailLoading || syncingPrimaryThread || isRevertingCheckpoint ? "Wait for this thread to be ready."
    : pendingApprovals.length || pendingUserInputs.length || childRequest ? "Finish the T3 request first."
    : editing ? "Finish editing the queued message first."
    : transition || isCompacting || composerSendHeld || isSendBusy || feedbackUploading || backgroundSubmissionPending || multipleModelSelections !== null
      ? "Finish the current composer action first." : null;
  const addStyle = useSteady((from: string | null, to: string, text: string) => {
    if (from !== key || to !== targetKey || text !== request || !isHere(route) || draftSending(route) || page.hidden)
      return "The draft changed. Check the thread and try again.";
    return styleBlocked ?? attachStyle(composerRef.current, environmentId, text);
  });
  // T3 opens a queued message without the chips of a review comment, which is what a reply style is. It joins the draft here,
  // so it is drawn, saved and removed like any other.
  const edited = queuedRunEdit.editingRunId;
  const editedMessage = edited ? serverProjection?.messages.find(message => message.id === serverProjection.runs.find(run => run.id === edited)?.userMessageId) : undefined;
  const records = editedMessage?.context?.records;
  useLayoutEffect(() => {
    if (!edited || !records) return;
    const held = draftOf(target);
    for (const style of queuedStyles(records, () => contextReferences(held?.prompt ?? "")))
      if (!held?.reviewComments.some(comment => commentRecord(comment).contextId === style.contextId)) addStyleRecord(target, style);
    // The draft is read once, as the edit opens. A chip removed later stays removed.
  }, [edited, targetKey]);
  const movesToStash = queuedRunEdit.canMoveEditToStash || (editing && !queuedRunEdit.editingAttachments?.length &&
    stashable(records ?? [], () => contextReferences(editedMessage?.text ?? "")));

  const local = key && dock.open && environmentId === primary ? environmentId : null, config = useSessionConfig(local);
  const version = local ? localVersion(builtFor, window.location.origin, navigator.platform, config) : undefined;

  // A typed /askerdo command runs here, ahead of T3's own send. The result says whether it took the message.
  const take = useSteady((event: { preventDefault: () => void } | undefined) => {
    if (editing || !view.command?.({
      prompt: promptRef.current,
      here: () => isHere(route),
      extra: () => holdsMore(target, targetKey),
      put: (from, to) => {
        const open = isHere(route);
        if ((open ? promptRef.current : draftOf(target)?.prompt ?? "") !== from) return false;
        setDraft(target, to);
        if (open) {
          promptRef.current = to;
          composerRef.current?.resetCursorState({ prompt: to, cursor: to.length });
        }
        return true;
      },
      say: (type, title, description) => { toast(here, type, title, { description }); },
    })) return false;
    event?.preventDefault();
    return true;
  });

  const reserved = root && selection && !transition && !activeEnvironmentUnavailable && !threadDetailLoading && !serverThreadHistory.loading && structure &&
    structure.thread.activeProviderThreadId === selection.providerThreadId
    ? draftReview(structure, id => checkHandoffDrafts({ environmentId: selection.environmentId, threadId: id },
      { drafts: draftStore(), threadKey, sending: draftSending, pending: draftPending })) : undefined;
  const panel = key && dock.open && activeThread ? (
    <Workspace key={key} dock={dock} transition={transition} reservedDrafts={reserved} styleNote={styleNote} workRequest={workRequest}
      styleAttachment={{ state: styleState, unavailable: styleBlocked, add: text => addStyle(key, targetKey, text) }}
      logo={logo} model={model} effort={effort} t3Project={activeProject ?? undefined} title={activeThread.title} branch={activeThread.branch}
      working={isWorking} compacting={isCompacting} context={activeContextWindow} activity={activity} signal={signal} steps={plan?.steps}
      loadOlder={serverThreadHistory.hasMoreHistory ? threadHistoryControls?.onLoadEarlier : undefined} loading={serverThreadHistory.loading}
      agents={serverThread?.runningSubagentCount ?? null} active={hasActiveSubagents} roster={roster} onAgents={onAgents}
      onChanges={isGitRepo ? addDiffSurfaceStable : undefined} limits={<Limits {...limits} />} version={version} {...view} />
  ) : null;
  return {
    rings: key ? <RowLimits {...limits} environment={environmentId} busy={pendingApprovals.length > 0 || pendingUserInputs.length > 0} open={openUsage} /> : null,
    room: dock.id, panel, strip: view.strip, commands: !!view.command, take, movesToStash,
    route, jumps, rows: view.answers, desk: view.desk, inline: view.inline, records: view.records ?? null,
  };
}

type Host = ReturnType<typeof useAskerDo>;
const Open = createContext<Host | null>(null);

// T3's message box has the color of the cards that scroll behind it. They fade into the page just before it, and a shadow and a
// light edge lift it off them.
const lifted = "[&_[data-slot=composer-shell]]:rounded-2xl [&_[data-slot=composer-shell]]:[--chat-composer-outline:color-mix(in_srgb,var(--foreground)_16%,transparent)]! " +
  "[&_[data-slot=composer-shell]]:shadow-[0_0_0_1px_var(--background),0_0_22px_8px_var(--background),0_0_44px_6px_rgb(0_0_0/18%)] " +
  "dark:[&_[data-slot=composer-shell]]:shadow-[0_0_0_1px_var(--background),0_0_22px_8px_var(--background),0_0_44px_6px_rgb(0_0_0/55%)]";
// The chat and the panel beside it, inside T3's own row.
export function AskerDoRoom({ on, children }: { on: Host; children: ReactNode }) {
  return <div data-askerdo-room={on.room} className={"relative flex min-h-0 min-w-0 flex-1 @container/ado " + lifted}>
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <Open value={on}><ChatRecords value={on.records}><Strip value={on.strip}><Rings value={on.rings}><Commands value={on.commands}>{children}</Commands></Rings></Strip></ChatRecords></Open>
      {on.panel}
    </div>
  </div>;
}

// T3's list of messages, with the questions answered in it and the ones waiting under it.
export function AskerDoTimeline(props: ComponentProps<typeof T3Timeline>) {
  const on = use(Open);
  if (!on) return <T3Timeline {...props} />;
  const { route, rows, desk, inline, jumps } = on, { footer, onViewportAttach } = props;
  return <TimelineAnswers route={route} rows={rows} desk={desk}>
    <T3Timeline {...props} footer={inline ? <>{footer}{inline}</> : footer} onViewportAttach={viewport => jumps.attach(viewport, onViewportAttach ?? (() => () => {}))} />
  </TimelineAnswers>;
}

// T3's message box, where a typed /askerdo command never reaches the thread.
export function AskerDoComposer(props: ComponentProps<typeof T3Composer>) {
  const on = use(Open), { onSend, canMoveEditingQueuedMessageToStash } = props;
  const send = useSteady((...args: Parameters<typeof onSend>) => { if (!on?.take(args[0])) onSend(...args); });
  return <T3Composer {...props} onSend={send} canMoveEditingQueuedMessageToStash={on?.movesToStash ?? canMoveEditingQueuedMessageToStash} />;
}
