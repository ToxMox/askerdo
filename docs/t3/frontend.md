# T3 frontend overlay

AskerDo adds a band to T3's message box, a card in the reply for every question it asks, and a panel beside the thread. All three draw one state, the thread view, which the AskerDo server on the PC the window runs on answers with ([what the panel reads and sends](one-owner.md#what-the-panel-reads-and-sends)).

The [overlay generator](../../integration/t3/ui/mount.mjs) targets the [current Nightly source](nightly.md#target). It normalizes line endings and checks all five [host files](../../integration/t3/ui/hosts.mjs) against the same build before writing.

- ChatView hosts the workspace. ChatComposer hosts the band.
- The assistant and user timeline rows present questions and replies.
- Context presentation gives a reply-style chip a keyboard-accessible header. Ordinary review comments keep the stock header.

Review upstream changes before updating a pin.

## What ties the panel to T3

A new T3 version can break the panel in two places only: the changes AskerDo makes to T3's files, and the T3 code its modules import. `node scripts/run-tests.mjs test/t3-ui.test.mjs` fails when a table below leaves out a change or an import, or when a module outside the adapter imports from T3.

**Changes in T3's files.** They are the list `edits` in [mount.mjs](../../integration/t3/ui/mount.mjs), with all the text of T3's each one relies on. Every file also gets one import above T3's own, which relies on nothing.

|T3 file|Changes|What they are for|What they rely on|
|-|-:|-|-|
| `ChatView.tsx` | 5 |Read the open chat with `useAskerDo`, then draw the panel, the timeline and the message box with it|The early return for a view with no thread, the opening lines of `ThreadFindCanvas`, `ThreadTimeline` and `ChatComposer`, and one closing line. The names of the values `useAskerDo` takes|
| `ChatComposer.tsx` | 3 |The strip above the message box, the provider limits in its bottom row, and the typed commands in the slash menu|The line that opens the box's content, the two lines that open the row's right side, and the two neighboring lines that give the menu its commands|
| `composerContextPresentation.tsx` | 1 |The header of a reply-style chip|The line that opens the heading of a review comment|
| `TimelineAssistantRows.tsx` | 1 |Questions and answers in a reply|The two lines that draw a reply's text, and the names `ctx` and `row`|
| `TimelineUserMessageRow.tsx` | 1 |Answers in a message the user sent|The line that draws a message's text, and the names `ctx` and `row`|
| `main.tsx` | 1 |The notice for a T3 these screens cannot talk to|Nothing: the line goes at the end|

T3 offers no place for any of these: no slot in its chat view, its message box or its timeline, and no way to add a command to its menu.

**T3 code the modules use.** Four adapter files hold every import from T3 and give it AskerDo's own name. When T3 moves or renames something, one of them changes and nothing else does. Where the change is to a value of the chat view itself, [ChatHost.tsx](../../integration/t3/ui/ChatHost.tsx) lists each one with its type.

|Adapter|Holds|T3 modules|
|-|-|-|
|[t3Parts.ts](../../integration/t3/ui/t3Parts.ts)|What AskerDo draws with: buttons, menus, icons, notices, the window a thread stands in, a dragged width|`../ProjectFavicon`, `../ProjectMonogram`, `../T3Wordmark`, `../chat/ProviderInstanceIcon`, `../ui/button`, `../ui/menu`, `../ui/popover`, `../ui/portal-container`, `../ui/toast`, `@t3tools/contracts/environment`, `@t3tools/contracts/providerInstance`, `~/hooks/useLocalStorage`, `~/hooks/useNowMinute`, `~/hooks/useResizableWidth`, `~/lib/observeResize`, `~/lib/ownerWindow`, `~/projectIdentity`, `~/state/entities`|
|[t3Data.ts](../../integration/t3/ui/t3Data.ts)|What it reads and asks T3 to do: threads, permissions, commands, the queue, agents, drafts, limits, and the two parts of the chat it wraps|`../chat/ChatComposer`, `../chat/MessagesTimeline.logic`, `../chat/ThreadDetailsUsage`, `../chat/ThreadDetailsUsage.logic`, `../chat/ThreadTimeline`, `../chat/chatViewSend`, `../chat/pendingDraftWork`, `../chat/pendingKeys`, `../chat/preparingComposerImages`, `../chat/threadFindStore`, `@t3tools/client-runtime/environment`, `@t3tools/client-runtime/state/composer-dispatch`, `@t3tools/client-runtime/state/entities`, `@t3tools/client-runtime/state/provider-instance-display`, `@t3tools/client-runtime/state/runtime`, `@t3tools/client-runtime/state/shell`, `@t3tools/client-runtime/state/subagent-display`, `@t3tools/client-runtime/state/thread-execution`, `@t3tools/client-runtime/state/thread-subagents`, `@t3tools/client-runtime/state/thread-workflows`, `@t3tools/client-runtime/state/threads`, `@t3tools/contracts/auth`, `@t3tools/contracts/baseSchemas`, `@t3tools/contracts/environment`, `@t3tools/contracts/orchestrationV2`, `@t3tools/contracts/server`, `@t3tools/shared/terminalLabels`, `@t3tools/shared/usageLimits`, `@t3tools/shared/usageLimitsCopy`, `~/composerDraftStore`, `~/connection/runtime`, `~/hooks/useSettings`, `~/hooks/useStableCallback`, `~/lib/sideChatPane`, `~/rpc/atomRegistry`, `~/session-logic`, `~/state/entities`, `~/state/environments`, `~/state/orchestration`, `~/state/presentation`, `~/state/projects`, `~/state/session`, `~/state/terminal`, `~/state/threads`, `~/state/use-atom-command`, `~/state/use-orchestration-command`, `~/terminalUiStateStore`, `~/threadRoutes`, `../usage/usagePagePreferences`|
|[t3Context.ts](../../integration/t3/ui/t3Context.ts)|The context a message carries, which is how a reply style travels|`@t3tools/client-runtime/composer-editor/inline-context-references`, `@t3tools/contracts/composerContext`, `@t3tools/shared/composerContextReferences`, `~/lib/composerContextRecords`|
|[t3Start.ts](../../integration/t3/ui/t3Start.ts)|What runs before T3's screens, so it loads none of them|`@t3tools/contracts/environment`, `@t3tools/contracts/ipc`|

A module that a plain Node test loads takes only types from the adapter. React, Base UI, Lucide and the other libraries T3 brings along are imported where they are used.

## Thread pop-outs

The Labs thread pop-out renders the thread from the main React tree into a separate window. A default Base UI tooltip portal can therefore draw over the main thread using coordinates from the other window. The shared [hover card and tooltip](../../integration/t3/ui/HoverCard.tsx) pass T3's `usePortalContainer()`, which the adapter calls `usePopupHome`, to their portal, the same routing used by T3's own tooltip component. With no pop-out container, Base UI uses its normal destination.

A focus change that a link schedules runs in the window that shows the section, and is cancelled when the user has moved to another control there. When the panel closes, focus goes back to the strip's button that opened it, or else to the mark on the message box of the same window. Whether the panel is open is held apart for each window. Preferences are shared.

## Moving between threads

T3 draws one ChatView for every saved thread and swaps the thread under it. A local draft, and the thread it becomes, get a ChatView of their own, so state kept in a component is lost there. The open state and each thread's place therefore live in [panelMemory.ts](../../integration/t3/ui/panelMemory.ts), outside the component. The [finish check](../../integration/t3/lab/finish-check.mjs) switches threads, reloads and restarts the window in T3's production client.

## Reproduction

For installation, use the [package](install.md). The development checkout keeps immutable builds under `integration/t3/.build/releases`. Git ignores it. Building a distribution leaves the desktop preference unchanged.

Check the pinned public source in memory from the AskerDo root using PowerShell 7

```pwsh
node integration/t3/ui/mount.mjs --check-release
```

Run the offline fixtures using PowerShell 7

```pwsh
node scripts/run-tests.mjs test/t3-ui.test.mjs
```

For an offline source check, replace `--check-release` with the path to a clean checkout of the pinned Nightly. An optional second argument names a new overlay directory. Keep it outside both repos and the installed app. The generator writes the five patched host files and T3's entry, the AskerDo modules, the generated artwork and `built.ts`, which holds the version and texts of this build, in T3's source layout. It leaves the input checkout untouched. Copy the generated files only into a disposable checkout.

## Interactive band and side panel

- The **workspace** shares one [client](../../integration/t3/ui/useThread.ts) across the [band](../../integration/t3/ui/Band.tsx), the cards and the [panel](../../integration/t3/ui/Workspace.tsx). [useCourier.ts](../../integration/t3/ui/useCourier.ts) sends the answers that wait for threads the window does not show. The panel stands beside the chat, where its edge [drags it wider or narrower](../../integration/t3/ui/usePanelWidth.ts). Below 660 pixels of room it slides over the chat instead.
- A **local draft** has no thread id yet, so it has no state to read. [Help](../../integration/t3/ui/GuideView.tsx) previews the first message, and its button inserts only the text shown.
- The [**Questions** view](../../integration/t3/ui/QuestionsView.tsx) lists what is open, asleep, answered and dropped, from the same list the cards in the replies draw.
- **Tracks** shows this thread's track, then the other tracks. The [map](../../integration/t3/ui/TrackMap.tsx) tracks named tasks by ID across regrouping. Keyboard activation focuses the matched result. Escape from the result restores the prior filter, query and map focus.
- **Activity** uses T3's agent resolver and [explicit child request signal](../../integration/t3/ui/session.ts). An agent wait alone cannot identify an approval. T3 activity and AskerDo agent readings can overlap, so the Handoff page keeps them separate. Compaction counts cover loaded local events. A saved checkpoint, guard notification or new owner requires independent evidence.

## Interface files

Each surface has its own module, so a change to one leaves the others alone. [`mount.mjs`](../../integration/t3/ui/mount.mjs) ships every `.ts` and `.tsx` file beside it. A new file needs no registration. Two names may not differ only by case, because Windows resolves them to the same file.

|In T3's chat|Holds|
|-|-|
|[ChatHost.tsx](../../integration/t3/ui/ChatHost.tsx)|The one place the open chat is read, and the parts that stand in T3's chat view|
|[chatSlots.tsx](../../integration/t3/ui/chatSlots.tsx)|What T3's message box shows of AskerDo, and the one line it starts with, without loading the panel|
|[LimitRings.tsx](../../integration/t3/ui/LimitRings.tsx), [LimitRing.tsx](../../integration/t3/ui/LimitRing.tsx)|The provider limits in the message box's bottom row, a ring for every account on every linked machine, and one ring with its percent|
|[TimelineAnswers.tsx](../../integration/t3/ui/TimelineAnswers.tsx)|Questions and answers in the timeline's rows|
|[StyleDetails.tsx](../../integration/t3/ui/StyleDetails.tsx)|The header of a reply-style chip|

|Panel shell|Holds|
|-|-|
|[Workspace.tsx](../../integration/t3/ui/Workspace.tsx)|The panel frame, which view or page shows, focus, scrolling, and the data every view reads|
|[panelContext.ts](../../integration/t3/ui/panelContext.ts)|The four views, what a link can ask for, and the one mapping from earlier link targets|
|[PanelHeader.tsx](../../integration/t3/ui/PanelHeader.tsx)|The header: the project's icon with its card, the track, thread state, context, Handoff, Reminder timing, Settings and Help|
|[TrackSwitcher.tsx](../../integration/t3/ui/TrackSwitcher.tsx)|The track name and the list of tracks behind it|
|[ProgressStrip.tsx](../../integration/t3/ui/ProgressStrip.tsx)|One cell for each task in play on the track|
|[WorkspaceTabs.tsx](../../integration/t3/ui/WorkspaceTabs.tsx)|The Now, Questions, Tracks and Activity tabs, and the bar over an open page|
|[PanelSearch.tsx](../../integration/t3/ui/PanelSearch.tsx)|The search page|
|[search.ts](../../integration/t3/ui/search.ts)|What search looks through and how it ranks a match|
|[PickList.tsx](../../integration/t3/ui/PickList.tsx)|The filter field and list that search and the track switcher share|
|[useProject.ts](../../integration/t3/ui/useProject.ts)|The project page, read in any connected thread|
|[useFollow.ts](../../integration/t3/ui/useFollow.ts)|Scrolls to what a link asked for and focuses it, once for each press|
|[ConnectionStatus.tsx](../../integration/t3/ui/ConnectionStatus.tsx)|Board connection badge, its details and the dismissible notices|
|[pcNews.ts](../../integration/t3/ui/pcNews.ts)|What the window's own computer says, on any thread: a newer AskerDo, the update at work, the screens for a new T3, and which of the two notices is up|
|[buildNotice.tsx](../../integration/t3/ui/buildNotice.tsx), [ReleaseNotice.tsx](../../integration/t3/ui/ReleaseNotice.tsx)|Both notices as T3's own while the panel is closed, and the update's display at the top of the panel|
|[useSinceLook.ts](../../integration/t3/ui/useSinceLook.ts)|What changed since the last visit to Now or Activity|
|[useDock.ts](../../integration/t3/ui/useDock.ts)|Whether the panel is open, what it shows and where focus returns|
|[system.ts](../../integration/t3/ui/system.ts)|What this computer's system is called and which keys and commands it has, from [system-words.mjs](../../integration/t3/system-words.mjs)|
|[panelZoom.tsx](../../integration/t3/ui/panelZoom.tsx)|The panel's own zoom, on top of the window's. Cards the panel opens follow it|
|[panelMemory.ts](../../integration/t3/ui/panelMemory.ts)|What the panel remembers. Open or closed belongs to the window. The place in it (tab, open page, scroll) belongs to the thread, for the last 40 threads that are not at the top of **Now**|
|[Mark.tsx](../../integration/t3/ui/Mark.tsx)|The AskerDo mark with its question dot|

|Views and pages|Holds|
|-|-|
|[NowView.tsx](../../integration/t3/ui/NowView.tsx)|Work in hand, agents and the start actions|
|[QuestionsView.tsx](../../integration/t3/ui/QuestionsView.tsx)|Questions, answers and the replies this thread sent|
|[TracksView.tsx](../../integration/t3/ui/TracksView.tsx)|This track, its map and the other tracks|
|[ActivityView.tsx](../../integration/t3/ui/ActivityView.tsx)|The board's history with what is new first, and this thread's activity|
|[HandoffView.tsx](../../integration/t3/ui/HandoffView.tsx)|The Handoff page: the hand off, what is still open, and requests for the thread|
|[GuideView.tsx](../../integration/t3/ui/GuideView.tsx)|The Help page: the guide's topics, setup and reply style|
|[SessionActivity.tsx](../../integration/t3/ui/SessionActivity.tsx)|The filtered activity list|
|[ReplyHistory.tsx](../../integration/t3/ui/ReplyHistory.tsx)|Answers this thread has sent|

|Board parts|Holds|
|-|-|
|[TrackTab.tsx](../../integration/t3/ui/TrackTab.tsx)|This thread's track card and the page that holds the whole map|
|[TrackActions.tsx](../../integration/t3/ui/TrackActions.tsx)|Finishing a track, and why one cannot finish yet|
|[TrackPickup.tsx](../../integration/t3/ui/TrackPickup.tsx)|Picking up a track, and what to do with the one this thread holds|
|[pickup.ts](../../integration/t3/ui/pickup.ts)|One pickup from press to first message, and the thread title that goes with it|
|[TrackRow.tsx](../../integration/t3/ui/TrackRow.tsx)|One track on a line|
|[trackLines.ts](../../integration/t3/ui/trackLines.ts)|Lays a track's open tasks out as the station map|
|[RecordLink.tsx](../../integration/t3/ui/RecordLink.tsx)|A record's name or its number alone, pressed to show it in the panel, or its board page signed in|
|[TrackHandoff.tsx](../../integration/t3/ui/TrackHandoff.tsx)|The park and handoff form|
|[letGo.ts](../../integration/t3/ui/letGo.ts)|The one press that hands a track off or parks it, for the track and the Handoff page|
|[BoardActivity.tsx](../../integration/t3/ui/BoardActivity.tsx)|The board's history: one row for each record and day, and its search|
|[activityWords.ts](../../integration/t3/ui/activityWords.ts)|The words for each kind of change|
|[TrackSettings.tsx](../../integration/t3/ui/TrackSettings.tsx)|This track's settings, where each is set, and the way to change them on the board|
|[paneContext.ts](../../integration/t3/ui/paneContext.ts)|The drawer's tab names, link targets, shared props and the two contexts|

|Hover content|Holds|
|-|-|
|[SessionCards.tsx](../../integration/t3/ui/SessionCards.tsx)|The cards on the mark, a thread with no task, the rest of the project and the panel button, the run summary and plan notice|
|[ContextCards.tsx](../../integration/t3/ui/ContextCards.tsx)|Context use, compactions and every provider limit|
|[TrackCards.tsx](../../integration/t3/ui/TrackCards.tsx)|The task in hand with its track|
|[QuestionCards.tsx](../../integration/t3/ui/QuestionCards.tsx)|Question names, new answers and waiting replies|
|[WorkerCards.tsx](../../integration/t3/ui/WorkerCards.tsx)|How full a board agent is, and an agent request|
|[cardParts.tsx](../../integration/t3/ui/cardParts.tsx)|The frame, fact line, short name and dial these cards are built from|

[Band.tsx](../../integration/t3/ui/Band.tsx) places these cards on the strip, [BandAgents.tsx](../../integration/t3/ui/BandAgents.tsx) draws its agents and [`useAskerDoBand.tsx`](../../integration/t3/ui/useAskerDoBand.tsx) supplies the readings. [`sessionState.ts`](../../integration/t3/ui/sessionState.ts) names the session's state and [`format.ts`](../../integration/t3/ui/format.ts) formats numbers, clocks and ages. A card with something to press uses `pin`. Any other card shows no action.

[QuestionLine.tsx](../../integration/t3/ui/QuestionLine.tsx) answers one question on one line, from this thread or another track. Its header lists its inputs. In the band it is one line high at every width: the answers stand there in words where all of them fit, else as letters, and a press on a letter shows its words with **Send**. A question that needs its full text first opens instead of offering answers. The [band check](../../integration/t3/ui/band-check.mjs) presses all of it in a mounted checkout: `node integration/t3/ui/band-check.mjs $checkout <shots folder>`.

[QuestionCard.tsx](../../integration/t3/ui/QuestionCard.tsx) draws one whole question wherever it can be answered: in the reply that asked, above the message box and in [QuestionsView.tsx](../../integration/t3/ui/QuestionsView.tsx). [questionDesk.ts](../../integration/t3/ui/questionDesk.ts) holds one thread's drafts, queued answers and receipts, saves an answer and then tells the thread once. Every surface reads the same desk, so an answer given in one place shows in all of them. The [question check](../../integration/t3/ui/questions-check.mjs) presses every kind in a mounted checkout: `node integration/t3/ui/questions-check.mjs $checkout <shots folder>`.

### The Now view

[NowView.tsx](../../integration/t3/ui/NowView.tsx) shows what waits on the user, the step the thread itself is on with its own clock, the tasks in hand, this thread's plan, its agents, background commands, updates, ready tasks and what finished. It keeps the last board while the connection is out. The [Now check](../../integration/t3/ui/now-check.mjs) presses every action and draws each state at four widths: `node integration/t3/ui/now-check.mjs $checkout <shots folder>`.

|File|What it holds|
|-|-|
|[NowTasks.tsx](../../integration/t3/ui/NowTasks.tsx)|A task's card: its steps, who is on it, what it waits for, and its checklist and newest commit when open|
|[NowWork.tsx](../../integration/t3/ui/NowWork.tsx)|**Working on**: a card for each task with its agents on it, then the agents with no task, folded crews and finished agents|
|[MainHead.tsx](../../integration/t3/ui/MainHead.tsx)|The main thread's mark: its context as a ring, a crown, and a dot for each agent at work|
|[NowLists.tsx](../../integration/t3/ui/NowLists.tsx)|Calls, plan, background, updates, ready and finished lists|
|[AgentRow.tsx](../../integration/t3/ui/AgentRow.tsx)|One agent on two lines, or one line from 940 px, with its details card, Stop, Open and Message|
|[AgentHead.tsx](../../integration/t3/ui/AgentHead.tsx)|An agent: a robot's head with the provider's logo as its face and its context use as the outline. A dashed outline means no figure is reported.|
|[agents.ts](../../integration/t3/ui/agents.ts)|The agent list from T3's records, its order, groups and folds|
|[useAgents.ts](../../integration/t3/ui/useAgents.ts)|T3's own commands to stop, open and write to an agent|
|[agentReadings.ts](../../integration/t3/ui/agentReadings.ts)|Calls and context use, read from T3 only for the agents on screen and only while the page is visible|
|[useAgentTasks.ts](../../integration/t3/ui/useAgentTasks.ts)|Which task each agent works on, and the context figure of an agent T3 has none for|
|[agentContexts.ts](../../integration/t3/ui/agentContexts.ts)|The scale of a Claude agent's context, and the words for a figure that is missing|

T3 reports no context use for a built-in Claude agent. The AskerDo connector reads it from that agent's own transcript in Claude's project folder ([agent-context.mjs](../../integration/t3/agent-context.mjs)): the newest reply's token count, its model and where it last compacted, and nothing it wrote. It reads only the agents of the paired thread, first the end of the file and then only what was added. The ring shows the count as a share of the point where Claude compacts by itself. Until the first reply, and for a built-in Codex or Antigravity agent, the ring stays dotted and its card says why.

### Shared pieces

Use these before drawing a new row, dot, bar or hover. The [shared piece check](../../integration/t3/ui/shared-check.mjs) exercises them by mouse, keyboard and touch in a mounted checkout: `node integration/t3/ui/shared-check.mjs $checkout <shots folder>`.

|Piece|Props|Use|
|-|-|-|
|[`Tooltip`](../../integration/t3/ui/HoverCard.tsx)|`text`, `children`, `anchor?`, `disabled?`|One plain line about a control. The control keeps its own accessible name.|
|[`HoverCard`](../../integration/t3/ui/HoverCard.tsx)|`card`, `children`, `anchor?`, `pin?` with `label`|Details on hover or keyboard focus. Page Up and Page Down scroll a tall card.|
|[`SectionHeading`](../../integration/t3/ui/SharedParts.tsx)|`title`, `note?`, `level?` (`h3` or `h4`)|A section title with a note at its right.|
|[`StateDot`](../../integration/t3/ui/SharedParts.tsx)|`state`, `size?` (`small` or `normal`), `label?`|Leave the label out where the state is written beside it.|
|[`Meter`](../../integration/t3/ui/SharedParts.tsx)|`value`, `mark?`, `warn?`, `tone?` (`usage`, `done` or `allowance`), `label?`|A bar from 0 to 100. Give it a label only where no words beside it say the number.|
|[`stateColors`](../../integration/t3/ui/stateColors.ts)|`running`, `done`, `needsYou`, `review`, `waiting`, `failed`, each with `dot`, `ink` and `badge`|Blue, green, amber, pink, neutral and red in both themes. Pair a color with a word or icon.|
|[`styles.ts`](../../integration/t3/ui/styles.ts)|`muted`, `eyebrow`, `pressable`, `focusRing`, `lane`, `rule`|Class strings for text, buttons and lines.|

A card with buttons or links needs `pin` and a `label`. A press on its trigger holds it open, so give the trigger no other action. A keyboard press moves focus into the card. Escape closes the card, returns focus and leaves the panel open. Cards without actions keep their trigger's own press. Every card and tooltip opens in the window that holds its trigger and stays inside it.

`stateColors.failed` is the color for a failure everywhere.

## Read path

- **The door.** [thread.ts](../../integration/t3/ui/thread.ts) reads `~/.askerdo/t3/panel.json` through the T3 of the PC the window runs on, and posts to the local server with the key it holds. A thread that runs on another PC is read the same way, through this PC's server.
- **The thread.** T3's own thread id names it, so a new provider, a reload or a restart of T3 changes nothing. The body also lists the questions the replies tell, and those stay in the view when they are answered or the track is gone.
- **The last state** draws at once and is marked "last seen" when it is older than 30 seconds, or when nothing answers. The panel is never empty while anything is known.
- **A read** follows two seconds after the last while the page is visible. A press answers with the view as it is after it.

## Answers

- **Chosen and recommended look apart.** A pressed answer is filled violet. The recommended one has a star and a thin blue edge until then.
- **One desk.** [questionDesk.ts](../../integration/t3/ui/questionDesk.ts) takes every press, from a card, the band or the panel, and keeps the note being written while a card moves between them. [drafts.ts](../../integration/t3/ui/drafts.ts) keeps picks and notes in the browser over a reload of T3 until they are sent, dropped or their question is gone. A question that is answered takes no press unless the user chose Change.
- **The message.** The window whose press was saved claims the answer with `told`, then sends it through [delivery.ts](../../integration/t3/ui/delivery.ts) under the id the server gave, which T3 takes once. It joins the running turn with T3 set to queue or to steer, also while the thread compacts: Claude and Codex read it once that ends. Behind a `/compact` it waits in T3's queue.
- **The thread read it from the board first**, since no window could send it. No message follows, and the card in the reply shows the answer.
- **T3 is off.** The answer is saved and the card says that the message waits. The first window that sees that T3 again sends it.

## Release build and layout check

Use a disposable copy of the pinned upstream source with Node 26.14.0 and pnpm 12.26.0. The type check needs TypeScript and React in a folder of their own, `$scratch` below. The following PowerShell 7 example assumes a clean source directory at `$checkout`, the AskerDo root as the current directory and a fresh destination for the overlay. It changes only the disposable copy. No persistent T3 fork or running service is needed. Use a separate Playwright cache for the headless test.

```pwsh
$ErrorActionPreference = 'Stop'
$scratch = node -p "require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'askerdo-t3-verify-'))"
npm.cmd install --prefix $scratch --cache (Join-Path $scratch 'cache') --ignore-scripts --no-save --no-audit --no-fund --package-lock=false react@19.3.0 react-dom@19.3.0 jsdom@27.1.0 typescript@5.9.3 lucide-react@1.26.0
if ($LASTEXITCODE -ne 0) { throw 'Type check setup failed' }
$webScratch = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('askerdo-web-' + [guid]::NewGuid()))
$overlay = Join-Path $webScratch.FullName 'overlay'
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $webScratch.FullName 'browsers'
node integration/t3/ui/mount.mjs $checkout $overlay
if ($LASTEXITCODE -ne 0) { throw 'Unexpected T3 release' }
# Copy every generated file into the disposable source tree, as the release builder does.
node -e "require('node:fs').cpSync(process.argv[1], process.argv[2], {recursive:true})" $overlay $checkout
if ($LASTEXITCODE -ne 0) { throw 'Overlay copy failed' }
Push-Location -LiteralPath $checkout
try {
  pnpm --filter '@t3tools/web...' --filter 't3...' install --frozen-lockfile --ignore-scripts
  if ($LASTEXITCODE -ne 0) { throw 'Install failed' }
  pnpm --filter '@t3tools/web' run build
  if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
  node apps/web/node_modules/playwright/cli.js install chromium --only-shell
  if ($LASTEXITCODE -ne 0) { throw 'Browser setup failed' }
  node apps/web/scripts/verify-built-boot.ts
  if ($LASTEXITCODE -ne 0) { throw 'Boot failed' }
} finally { Pop-Location }
node --max-old-space-size=5500 integration/t3/ui/type-check.mjs $scratch $checkout
if ($LASTEXITCODE -ne 0) { throw 'Mounted type check failed' }
foreach ($check in 'band', 'questions', 'now', 'tracks', 'pickup', 'shell', 'connect', 'rail', 'drift', 'version', 'shared') {
  node "integration/t3/ui/$check-check.mjs" $checkout
  if ($LASTEXITCODE -ne 0) { throw "The $check check failed" }
}
node integration/t3/ui/saved-smoke.mjs $checkout
if ($LASTEXITCODE -ne 0) { throw 'Saved thread test failed' }
```

The [mounted type check](../../integration/t3/ui/type-check.mjs) compares the complete mounted AskerDo source set, including generated artwork, before checking diagnostics for it and the host files. It also puts ChatView and ChatHost.tsx through React Compiler, because type checking cannot detect every regression there. The pinned ChatView relies on stable route identity to avoid repeatedly scheduling its worktree hook. Keep the [saved thread check](../../integration/t3/ui/saved-smoke.mjs) in the release path: memoization written by hand in the mounted code once made the compiler skip ChatView, and only that check caught the endless redraw.

A second argument to a panel check names a folder for its screenshots.

## Evidence

|Check|What it establishes|
|-|-|
|[Offline tests](../../test/t3-ui.test.mjs)|The rules the panel draws by, without a browser|
|[Panel checks](testing.md#mounted-checks-and-replays)|The built panel in Chromium with sample data, at several widths|
|[Saved thread](../../integration/t3/ui/saved-smoke.mjs)|The exact web bundle opens a saved thread, with the band at two widths and no render error|
|[Two PCs](../../integration/t3/ui/two-machines-replay.mjs)|The same thread open on two PCs: one state, an answer sent once, and a T3 that is off meanwhile|
|[The finish check](testing.md#the-finish-check)|One thread used the way a person does, on the installed T3 and Claude Code|

These use disposable profiles and scripted models. They say nothing about how a real model behaves.

For an authorized desktop trial, save unsent work before selecting the trusted build. The disposable web output is `apps/web/dist`. Verify the expected machine, permission loss, stale data and native approvals. Use **View > Restore Bundled Frontend** to recover and check that the stock composer returns.
