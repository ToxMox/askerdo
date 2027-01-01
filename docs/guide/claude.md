<!-- guide: public after 0.10.1 -->
# AskerDo in the Claude app and Claude Code

A tour of what AskerDo draws in the Claude desktop app and in Claude Code in a terminal, with pictures. [Daily use](daily-use.md) goes through each part press by press, and [Getting started](getting-started.md) installs it. For T3 Code, see [Use one project in Claude Code and T3](t3.md).

## A mod, not only a plugin

A plugin adds skills, hooks and an output style. A mod changes the app itself, and AskerDo is both: most of what you see of it is drawn into the Claude desktop app's own window:

- **The Needs you band** above the prompt box: each open question with its answer chips, answers waiting and answers queued; the calls only you can close (a review due, an override) wait on Home in the AskerDo pane, and the status row's amber chip names what to fix when AskerDo on this PC needs it.
- **The status row** on the band's last line: the context and usage rings, the session's project, the agents running and their depth, the agent guard, the track and task this session holds, and the shelf.
- **Session names**: a session whose first act resumes a track is named for it in the app's session list, the project first, then the track's id with its leg and the track's name (`shop-site · TR-12.3 Release prep`); the **Session name** setting takes your own pattern of tokens, with a legend and this session's name under the field.
- **Question cards** under the reply that asked, answered with one press, with the reply's Needs you footer drawn under the last card.
- **The AskerDo pane** beside the conversation, with **Home**, **Activity**, **Questions**, **Tracks**, **Settings** and **Guide** tabs under a drawn header: the project, its branch and folder, the held track and task, the band's rings and guard and the board link, on the **Band colour** you set or the AskerDo mark's gradient.
- **In hand** on Home: one row for each task in hand, with its current step, its progress and who works on it. A task that waits on you shows its question in amber with an Answer press. A press unfolds the row into the task's card.
- **The picture** on Home: the held track's stations with what waits on what, its critical path, the session and its agents on it and what changed since your last look. Drawn a task a row, as a narrow pane draws it, each task wears a folder; a press closes it round the tasks it links to far off, each with a ↗ that opens it on the board, and lights what the task waits on and frees. The picture zooms out to the workstream's tracks and to every workstream.
- **Links everywhere**: every track, task, question and decision name the pane and the band's hover cards draw opens its page on the board.
- **The `/askerdo` command**, which answers in the app itself, most of it without starting a model turn.

Claude Code in a terminal gets the same band, status row and `/askerdo` command, drawn in text. The reply shape, the skills and the board also work where the mod does not run ([What you need](getting-started.md#what-you-need) says which releases carry it).

## What it looks like

**Replies you can scan.** Every reply opens with three anchor emoji and a bold bottom line (what happened, how it is going, whether you are needed) and closes with a footer that says what waits on you. The plugin writes this contract from your options and installs it as an output style.

![A reply: the anchor emoji and bold bottom line, a code block, four bulleted findings and a Needs you footer](../img/readme/reply.png)

**Questions on a card.** A question arrives as a card under the reply that asked it, in the shape of its kind: a look at finished work lists where to look and the things to try, which you tick off as you go; a choice lists its options one under another, each with what you get and the catch; a go-ahead lists the steps a go runs, any one-way step flagged; and any other question puts its answers right under the ask. Every card opens with what waits on your answer and how hard it is to undo, and the session's pick is starred. Press an answer, or type its token (`619a`), and the answer reaches the session even mid-task. The band above the prompt keeps every open question in reach with its answer chips.

![A choice card: its kind, what waits on the answer and how hard it is to undo, the ask, two options one under another, each with what you get and the catch, the pick starred and framed, why the pick, the note field, and the question's line with its track](../img/readme/question-card.png)

**One board for every PC.** Questions and work live on the board, not in one session's memory, so a question outlives the session that asked it and any session or PC can answer it. The board's web pages draw the same picture at three zooms: every workstream, one workstream's tracks and one track's tasks, with what waits on what and what needs you; a page's link keeps the view it shows.

![The board's workstream page: each track a pill with its open, running, ready and done counts, a line marked 1 wait from Units and the table to Moon phase column, a parked track below them, the legend, and panels for the three questions that need you, the parked track and the inbox's three tasks on no track, each with its wake: one due now that the task it waited on is done, one waking Jan 1 and one when the parked track ends](../img/readme/board-workstream.png)

The AskerDo mark on the status row shows what waits elsewhere; hover it for the list, under the session's project and folder.

![The mark's hover card: the project and its folder, one question from elsewhere on this PC, and the AskerDo version](../img/readme/hover-mark.png)

**Tracks and handoffs.** Work is laid out as tracks of tasks with what each depends on. A session holds one track, and when its context runs deep it writes a handoff on the board; the next session resumes from it with one command and starts from the kickoff: where it stands, what is ready, what is in flight.

![A new session after /askerdo resume TR-1: the kickoff with the track, its focus, where it stands and its tasks to settle, to continue and ready to start, and the status row naming the project and the held track](../img/readme/kickoff.png)

The track on the status row opens its card: progress, what is ready next, the longest chain, the question holding it and the last handoff.

![The track's hover card: the track's goal, 4 of 6 done, the task ready to start, the longest chain, a blocking question and the last handoff](../img/readme/hover-track.png)

**Reviews on the board.** Each commit is linked to the task it finished, and a review task records the code tasks it read. Once a track's unreviewed code tasks reach the review size (5 by default), the Tracks tab, the kickoff and the handoff say a review is due. The picture on Home and the board draws each review station as a diamond, and a pressed track's strip says "Review due"; the track's board page lists what the last finished review covered. A commit after a done review counts as unreviewed work for the next review, and the done review stays done. At the full review depth, a track finishes only once a review has read its code.

**Alerts.** On Windows, a tray icon shows whether anything is blocking. An alert pops up beside it when a question arrives, so the question reaches you while the app is in the background. The color and the corner say what kind it is: **!** when work is stopped, **?** when something asks, a check when it is finished. On a Mac, [AskerDo for T3](../t3/install.md) puts the same icon in the menu bar. Its alerts follow the Mac's alert volume.

<img src="../img/readme/tray-popup.png" width="404" alt="Three AskerDo notifications, each a speech bubble in its own color that leads with the thread it comes from, then its track, project, app and PC: a green one with a check for finished work, a blue one with a question mark for a thread in T3 that asks for permission, with the presses Open in T3 and Board, and a larger amber one with an exclamation mark for a question that stops work, with its number and the presses Answer in T3 and Board">

**The AskerDo pane.** A pane beside the conversation has one drawn header that carries the project, the held track and its task and the band's figures, and under it a dock of six tabs, Home, Activity, Questions, Tracks, Settings and Guide, each an icon over its name (a narrow pane keeps the icons alone); the Guide tab lists these docs, each opening on GitHub at the version you run. `/askerdo` drives it all.

![The AskerDo pane on Home: its drawn header with the mark, the project tidewatch and its folder, the held track TR-29, the task T-577, the track's station rail (2 reviewed, 2 to review, 1 in hand, 7 to go), the context and weekly rings, the agent guard and the board link, over a dock of six tabs with Home open; then two agents running each with its stop button, and Where we stand on In hand: the line Overview, WS-16 Tidewatch, TR-29 Units and the table, the held track's tasks as a grid of small squares with its count line under them (4 of 12 done in bold, then 2 to review, 1 in hand, 6 to go and 1 review to go) and this session's card, led by the name of its task, with T-577 and the start of its description under it](img/pane-home.png)

Home holds the calls only you can close, the agents this session has running, and where the held track stands (In hand, a row for each task in hand, or the track drawn as lines of its tasks). The Activity tab lists the project's changes, newest first.

## In motion

A question asked on a card, answered with one press: the strip under the starred option, Answer now, the card marked answered and the band row clearing.

![A reply in the Claude desktop app with the choice card for Q617 under it; a press on the starred option opens its note and Answer now, Answer now answers it, the card turns green and reads Answered 617a, and the band row for Q617 clears](../img/readme/hero.gif)

## Before and after

The same request in two sessions: plan a `--units` flag for a small command line tool.

|Claude's built-in Concise output style|AskerDo|
|-|-|
|![The plain session's plan: a paragraph, headings and numbered code changes, with no status line and no footer](../img/readme/plan-concise.png)|![The AskerDo session's plan: the anchor emoji and a bold bottom line, the plan in bullets, the expected output and a Needs you footer naming what a go starts](../img/readme/plan-askerdo.png)|

Configure sets up the board with you, so everything above is there from the first session. Where a board cannot run (a Node older than 24 on a PC that would host it) or you decline one, AskerDo falls back to text mode: the reply contract, with open questions kept as files in each project ([what text mode lacks](getting-started.md#text-mode-when-there-is-no-board)). The [reply rules page](reply-rules.md) explains every rule of the reply shape with an example.

## The six skills

|Skill|What it does|
|-|-|
|`/askerdo:configure`|Set up the contract by interview, or from options pasted from another PC: eleven toggles, your own custom rules (without a board), dialog policy and the mod's command alias; writes each through `askerdo settings set`, installs, and puts this PC on a board: a board on this PC, a guided Docker board, or one you already have (text mode when you decline); offers the Claude app's auto-update for AskerDo once per PC, and on a board the review coverage depth|
|`/askerdo:chat-preferences`|Print the claude.ai personal-preferences text for pasting into chat settings|
|`/askerdo:measure`|Re-run the display-capability test cards and report deltas against the shipped docs|
|`/askerdo:onboard`|Convert one project's old workflow: its live state (session rules, the work in flight, rulings in force, facts, how-tos) onto the board, its history out of the tree by folder; a read-only survey gathers the facts and Claude writes the project's plan from them, then your few calls on the band and a rehearsal on a scratch board, on one go; a manifest undoes the import|
|`/askerdo:doctor`|Check a project already on the board and fix what drifted (rule lines, tasks and tracks, knowledge records, procedure cards, guides and what an earlier run left), reconciling the board's records before anything is created; Claude judges each finding and keeps the fixes it agrees with, rehearsed and applied on one go; the same manifest undoes the fixes|
|`/askerdo:sweep`|Sweep earlier sessions for anything left behind, a track's sessions (offered when a track finishes or drops) or the project's since the last sweep: `askerdo sweep` digests this PC's transcripts and scans the board, one reader agent checks each item against the board and the repo, and each lost or stale one gets the nearest home that comes back on its own|

## claude.ai chat preferences

The chat apps read nothing from disk, so the plugin also generates a companion text for claude.ai Settings, personal preferences. It is deliberately an ethos rather than a rulebook, because in chat the likely failure is over-formatting. `/askerdo:chat-preferences` prints it ready to paste, and the session-start sync nudges you when your saved config has drifted from what was last pasted.
