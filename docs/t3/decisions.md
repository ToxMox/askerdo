# Decisions for T3

What the user settled for AskerDo in T3.

## Agreed direction

- **Saved at once.** Project facts and track notes save right away, with Undo. A thread of any provider saves a ruling, a fact or a note the moment it is made, shows it in the reply and takes it back when the user says undo. There are no drafts to review and no setting for it.

- **Asking is enough.** A T3 thread hands off or parks its track when the user asks, with no confirming press. A decision the user clearly makes in a thread is saved by itself, and they see it and can change it. Project facts and notes save by themselves too (see Saved at once). Settings open on the web page from a button in the panel.

- **Reconnecting a thread.** After one approval on each PC, AskerDo connects a thread to its track by itself when asked, and reconnects it after a restart. Each PC remembers which thread goes to which track. Tokens and grants are never stored, and paused work stays paused. See [how AskerDo reads a T3 thread](self-connect.md).

- **Compatible Windows Nightlies.** Allow a newer Nightly without individual developer review when the installed AskerDo connector verifies the T3 publisher, server files, local process, protocol and supported commands. Keep the usual 15-minute read scope and refuse a connection if verification fails. The frontend still contains the T3 interface it was built from.

- **Windows pairing with T3 network access** With network access on, T3 holds two listeners on its port, `0.0.0.0` and `127.0.0.1`. AskerDo supports that. Connect only to the local loopback address. Require the same verified T3 desktop process to own both listeners. Keep the AskerDo connector local and leave T3 settings untouched.

- **T3 agent board access** Separate T3 agent threads keep their existing permissions. Keep direct notes, renames and normal closes of unstarted tasks available where they already work. A normal close cannot end another session's active run. Do not require every update to go through the main thread. The paired owner's authority and the installed project tools stay unchanged. Claude's own agents have the same access to the task they were sent on. This decision grants no new access.

- **The title in Windows question popups** Show the thread's title on this PC beside the provider and board context. Resolve the title locally for an open question in a paired thread. Keep it out of the shared board. Clicking still checks the current destination. This settles the display only.

- **Home and board history** The panel opens on the current work, and search widens across projects by itself. Direct links still open their targets. Board history stays apart from the thread's own activity.

- **Placement permission on a choice** This kind of question can be answered from the owning T3 panel. Explain the task, scope and duration of the exception before the user answers. Require a separate confirmation for the marked option even in one-press mode. Keep the T3 task tool on the held track.

- **One AskerDo across hosts** Preserve the user's workflows, existing sessions and shared board data. Use the best interface and provider capabilities available in each host. Improve shared behavior in one place where possible. Claude's current layout, implementation and limitations do not define the T3 design. Discuss a feature removal or a substantial change to a familiar workflow with the user first.

- **Automatic continuation** An ordinary work request is enough. Continue actionable work within its scope without requiring a special phrase or a Goal. Check the remaining requested steps even when no board task covers them. Leave a pause in force until the user resumes. Preserve narrower instructions, user approvals and genuine stopping conditions.

- **One installation for all projects** Use native user scope for Claude, Codex and Antigravity wherever supported. Share the existing settings hierarchy, assignment checks and inbox. Reuse an existing global Claude plugin instead of registering a second copy. Show exact registrations and provider trust changes for review before applying. Retire only verified AskerDo project entries after checking their replacements. Keep other hooks and settings intact.

- **Windows question popups** Make the body and main action open the connected T3 owner. Keep a separate Board link, and use the board card when the owner or app is unavailable. [question-target.mjs](../../lib/question-target.mjs) looks the destination up again at each press.

- **Shared rules** Follow Claude's rule audiences on the paired track across providers. Apply the session's rules and personal reply preferences to the owner. Give each agent the shared and agent lines plus the matching role lines when brief injection is on. Keep these instructions out of the generic style card and viewer panels. Hook installation and live board access remain separate from the implementation.

- **Tasks in hand** Group active work by task in both panels. Keep the title, progress, current step, agent summary and any question needing an answer useful before expansion. In T3 each task's agents stand on its card, and agents with no task stand under the cards. A task with several agents has one checklist. A disappeared task counts as finished only after the track confirms completion.

- **Track work** Give the main T3 thread the same authority to manage tasks and reviews on its own track as the Claude session. Use the existing board operations. Delegates, other tracks and answering for the user are outside that authority.

- **Questions in the owning thread** The main session may file questions directly on its paired track. Save a user's typed choice automatically with either the usual number and letter or the same token prefixed by Q. The original message already reached the thread. Do not send a second message or grant agents an answer operation.

- **Configured network board** T3 may use the same HTTP board already configured for Claude on this PC. Match its saved address and device credential together. HTTP carries both board traffic and credentials unencrypted. This choice does not approve a connection to a live board, a new board address or a settings change.
- **Owner-only answers** A paired thread can answer a question for another session. Save the choice and note through the board so the holder receives them through its normal inbox. Never start or queue work in the viewing thread. Keep the existing delivery choices when this thread owns the track, including after a provider switch. Pairing alone does not transfer ownership.
- **Feature parity** Start from the actions people rely on in Claude, including the pane, band and inline question cards. Share rules, data and operations between hosts. Use native T3 controls where they improve the experience. Discuss removing a feature or substantially changing its behavior before implementing that decision. A successful demonstration only establishes what was exercised. What still differs is in [T3 and Claude Code compared](compared.md).

- **Settings map** Use a single [interactive board map](../guide/settings-and-rules.md#the-settings-map) for shared settings. Selecting a project, workstream, track or task reveals its neighbors and the values in effect. Keep the original controls available while the shortcuts roll out. Review the affected places before saving, especially when a profile is shared.

- **Agent warnings** The existing Agent guard setting also covers local Codex and Antigravity agents of a T3 thread that holds a track. This includes profiles where the guard is already enabled for Claude. A warning asks the agent to wrap up and hand back. It gives the AskerDo connector no authority to interrupt the agent or dispatch another.

- **One guard profile** Use the same [profile](../guide/settings-and-rules.md) across Claude Code and T3. Separate the main thread's checkpoint reminders from the agent's handback policy. A profile cannot establish that compaction is enabled, that a checkpoint was saved, or that a notice reached an agent.

- **Desktop** Use [T3 custom frontends](https://t3.codes/docs/custom-frontends). Keep changes to upstream UI files small and reproducible. No maintained desktop or server fork.
- **Communication** Preserve the existing first-telling behavior across providers. A working band carries the queue. With a queue but no band, show a short names line when needed. With the queue disabled, retain the answerable footer fallback. See [the generator](../../lib/builder.js) and [band checks](../../lib/mod-core.mjs).
- **Continuity** Keep deliberate handoffs and Shield Guard.
