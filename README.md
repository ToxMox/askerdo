# AskerDo

**A Claude mod and plugin that gives every reply a shape you take in at a glance, and puts every question and every piece of work on one board all your computers share.**

<table>
<tr>
<td valign="top" width="40%"><img src="docs/guide/img/pane-home.png" alt="The AskerDo pane on Home: its drawn header with the mark, the project tidewatch and its folder, the held track TR-29, the task T-577, the track's station rail (2 reviewed, 2 to review, 1 in hand, 7 to go), the context and weekly rings, the agent guard and the board link, over a dock of six tabs with Home open; then two agents running each with its stop button, and Where we stand on In hand: the line Overview, WS-16 Tidewatch, TR-29 Units and the table, the held track's tasks as a grid of small squares with its count line under them (4 of 12 done in bold, then 2 to review, 1 in hand, 6 to go and 1 review to go) and this session's card, led by the name of its task, with T-577 and the start of its description under it"></td>
<td valign="top"><img src="docs/img/readme/reply-card.png" alt="A reply in the AskerDo style in the Claude desktop app: three anchor emoji and a bold bottom line, under it the choice card for Q617 with its three options side by side, the pick starred and framed, why the pick and the note, ask, drop and snooze presses, then the Needs you footer, and the band below with Q617 and its answer chips over the status line"></td>
</tr>
<tr>
<td valign="top"><b>The AskerDo pane:</b> where your track stands and the task this session has in hand, with the agents running.</td>
<td valign="top"><b>Replies and question cards:</b> every reply opens with its bottom line and ends with what waits on you; a question comes as a card you answer with one press. <b>The band</b> above the prompt keeps open questions and the session's status in reach.</td>
</tr>
</table>

> **I built this for myself.** AskerDo is shaped around my own workflow and how I like to work, down to the wording and the rules. It is very opinionated, and you may look at it and think it is not great. That is fine. I share it in case someone else finds it useful, whole or in parts.

AskerDo runs inside the Claude desktop app and Claude Code, and [on Windows and on a Mac](#in-t3-code) in [T3 Code](https://t3.codes). Its board runs on your one PC, or on a server that every PC you use shares.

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

Claude Code in a terminal gets the same band, status row and `/askerdo` command, drawn in text. The reply shape, the skills and the board also work where the mod does not run ([Install](#install) says which releases carry it).

## What it looks like

**Replies you can scan.** Every reply opens with three anchor emoji and a bold bottom line (what happened, how it is going, whether you are needed) and closes with a footer that says what waits on you. The plugin writes this contract from your options and installs it as an output style.

![A reply: the anchor emoji and bold bottom line, a code block, four bulleted findings and a Needs you footer](docs/img/readme/reply.png)

**Questions on a card.** A question arrives as a card under the reply that asked it, in the shape of its kind: a look at finished work lists where to look and the things to try, which you tick off as you go; a choice sets its options side by side, each with what you get and the catch; a go-ahead lists the steps a go runs, any one-way step flagged; and any other question puts its answers right under the ask. Every card opens with what waits on your answer and how hard it is to undo, and the session's pick is starred. Press an answer, or type its token (`619a`), and the answer reaches the session even mid-task. The band above the prompt keeps every open question in reach with its answer chips.

![A choice card: its kind, what waits on the answer and how hard it is to undo, the ask, two options side by side each with what you get and the catch, the pick starred and framed, why the pick, the note field, and the question's line with its track](docs/img/readme/question-card.png)

**One board for every PC.** Questions and work live on the board, not in one session's memory, so a question outlives the session that asked it and any session or PC can answer it. The board's web pages draw the same picture at three zooms: every workstream, one workstream's tracks and one track's tasks, with what waits on what and what needs you; a page's link keeps the view it shows.

![The board's workstream page: each track a pill with its open, running, ready and done counts, a line marked 1 wait from Units and the table to Moon phase column, a parked track below them, the legend, and panels for the three questions that need you, the parked track and the inbox's three tasks on no track, each with its wake: one due now that the task it waited on is done, one waking Jan 1 and one when the parked track ends](docs/img/readme/board-workstream.png)

The AskerDo mark on the status row shows what waits elsewhere; hover it for the list, under the session's project and folder.

![The mark's hover card: the project and its folder, one question from elsewhere on this PC, and the AskerDo version](docs/img/readme/hover-mark.png)

**Tracks and handoffs.** Work is laid out as tracks of tasks with what each depends on. A session holds one track, and when its context runs deep it writes a handoff on the board; the next session resumes from it with one command and starts from the kickoff: where it stands, what is ready, what is in flight.

![A new session after /askerdo resume TR-1: the kickoff with the track, its focus, where it stands and its tasks to settle, to continue and ready to start, and the status row naming the project and the held track](docs/img/readme/kickoff.png)

The track on the status row opens its card: progress, what is ready next, the longest chain, the question holding it and the last handoff.

![The track's hover card: the track's goal, 4 of 6 done, the task ready to start, the longest chain, a blocking question and the last handoff](docs/img/readme/hover-track.png)

**Reviews on the board.** Each commit is linked to the task it finished, and a review task records the code tasks it read. Once a track's unreviewed code tasks reach the review size (5 by default), the Tracks tab, the kickoff and the handoff say a review is due. The picture on Home and the board draws each review station as a diamond, and a pressed track's strip says "Review due"; the track's board page lists what the last finished review covered. A commit after a done review counts as unreviewed work for the next review, and the done review stays done. At the full review depth, a track finishes only once a review has read its code.

**Alerts.** On Windows, a tray icon shows whether anything is blocking. An alert pops up beside it when a question arrives, so the question reaches you while the app is in the background. The color and the corner say what kind it is: **!** when work is stopped, **?** when something asks, a check when it is finished. On a Mac, [AskerDo for T3](#t3-code) puts the same icon in the menu bar. Its alerts follow the Mac's alert volume.

<img src="docs/img/readme/tray-popup.png" width="404" alt="Three AskerDo alerts, each a speech bubble in its own color: a green one with a check for finished work, a blue one with a question mark for a thread that waits for permission, and a larger amber one with an exclamation mark for a question that stops work, with the suggested answer and the presses Answer in T3, Board and 2 files">

**The AskerDo pane.** A pane beside the conversation has one drawn header that carries the project, the held track and its task and the band's figures, and under it a dock of six tabs, Home, Activity, Questions, Tracks, Settings and Guide, each an icon over its name (a narrow pane keeps the icons alone); the Guide tab lists these docs, each opening on GitHub at the version you run. `/askerdo` drives it all.

![The AskerDo pane on Home: its drawn header with the mark, the project tidewatch and its folder, the held track TR-29, the task T-577, the track's station rail (2 reviewed, 2 to review, 1 in hand, 7 to go), the context and weekly rings, the agent guard and the board link, over a dock of six tabs with Home open; then two agents running each with its stop button, and Where we stand on In hand: the line Overview, WS-16 Tidewatch, TR-29 Units and the table, the held track's tasks as a grid of small squares with its count line under them (4 of 12 done in bold, then 2 to review, 1 in hand, 6 to go and 1 review to go) and this session's card, led by the name of its task, with T-577 and the start of its description under it](docs/guide/img/pane-home.png)

Home holds the calls only you can close, the agents this session has running, and where the held track stands (In hand, a row for each task in hand, or the track drawn as lines of its tasks). The Activity tab lists the project's changes, newest first.

## In motion

A question asked on a card, answered with one press: the strip under the starred option, Answer now, the card marked answered and the band row clearing.

![A reply in the Claude desktop app with the choice card for Q617 under it; a press on the starred option opens its note and Answer now, Answer now answers it, the card turns green and reads Answered 617a, and the band row for Q617 clears](docs/img/readme/hero.gif)

## Before and after

The same request in two sessions: plan a `--units` flag for a small command line tool.

|Claude's built-in Concise output style|AskerDo|
|-|-|
|![The plain session's plan: a paragraph, headings and numbered code changes, with no status line and no footer](docs/img/readme/plan-concise.png)|![The AskerDo session's plan: the anchor emoji and a bold bottom line, the plan in bullets, the expected output and a Needs you footer naming what a go starts](docs/img/readme/plan-askerdo.png)|

Configure sets up the board with you, so everything above is there from the first session. Where a board cannot run (a Node older than 24 on a PC that would host it) or you decline one, AskerDo falls back to text mode: the reply contract, with open questions kept as files in each project ([what text mode lacks](docs/guide/getting-started.md#text-mode-when-there-is-no-board)). The [reply rules page](docs/guide/reply-rules.md) explains every rule of the reply shape with an example.

## Install

AskerDo comes in two parts. Install the one for the app you use:

|You use|Install|
|-|-|
|The Claude desktop app or Claude Code|[The plugin](#the-plugin)|
|T3 Code Nightly, on Windows or a Mac|[AskerDo for T3](#t3-code), one file to download|
|Both|Both. They share one board. Claude threads in T3 use the plugin too|

### The plugin

Two routes, both through the same install and the same configure skill:

|You use AskerDo on|Configure's board answer|What you get|
|-|-|-|
|One PC|**A board on this PC** (the default)|The board runs beside Claude Code on this PC, answers only this PC and copies itself daily. It moves onto a server later with one command.|
|Several PCs, or you want the board always on|**A Docker board**, on this PC or another machine|Configure walks the Docker setup: on this PC it builds and starts the container itself; for another machine it writes a folder you copy there and start with one command. Every PC joins it with a code.|

The marketplace add clones the public GitHub repository `ToxMox/askerdo`. From a terminal:

```sh
claude plugin marketplace add ToxMox/askerdo
claude plugin install askerdo@askerdo
```

Then, in any Claude Code session:

```text
/askerdo:configure
```

A later release reaches a PC with `claude plugin update askerdo@askerdo` and a new session, or on its own once the Claude app's auto-update for AskerDo is on, which configure offers ([Updating](docs/guide/getting-started.md#updating)). Never remove the marketplace to update: a remove uninstalls the plugin with it.

Configure asks for your options, installs the output style, then asks which board this PC uses: a board on this PC, a Docker board, or one you already have, and offers once to turn on the Claude app's auto-update for AskerDo and, on a board, to pick how closely the board tracks reviews. It runs every step itself, with no file to edit by hand. The style loads at session start, so the new shape shows in your next session. [Getting started](docs/guide/getting-started.md) walks it through.

Requires Node.js on the plain `PATH` (any recent LTS: the hooks, skills and CLI run with `node`; a board on this PC needs Node 24 there, while a Docker board brings its own) and Claude Code 2.0.37 or newer, the release that added the `keep-coding-instructions` field this plugin's output style sets. On 2.1.91 and newer the style is picked by the `outputStyle` setting, which configure writes for you. The band above the prompt, the AskerDo pane and the `/askerdo` command come from the plugin's mod, measured on Claude Code 2.1.299 and later; an older release was not measured, so expect only the output style, the skills and the hooks there.

### T3 Code

1. Install T3 Code Nightly from [t3.codes](https://t3.codes) and open it once.
2. Download the file for your computer from the [releases page](https://github.com/ToxMox/askerdo/releases). Its name starts with `AskerDo-for-T3-<version>`:

   |Your computer|The name ends in|
   |-|-|
   |Windows x64|`.exe`|
   |Mac with an Intel chip|`-mac-intel.zip`|
   |Mac with Apple silicon (M1 or later)|`-mac-apple-silicon.zip`. **Never tried on such a Mac yet**|

   A Mac needs macOS 13.5 or later. **About This Mac** in the Apple menu names its chip.
3. Run it. On a Mac, open the `.zip`, then **Install AskerDo for T3**. It offers to make a board, lists every file it would change and waits for your answer.
4. Turn on the panel in T3 once, as the setup tells you, and start a new thread.

[Install AskerDo in T3](docs/t3/install.md) has each step in full. The Windows file is signed. The Mac files are signed with a Developer ID and checked by Apple. AskerDo for T3 brings its own Node. It was tried on Windows 11 and on one Intel Mac.

## Read next

|Page|For|
|-|-|
|[Getting started](docs/guide/getting-started.md)|Install, configure, pick a board, your first question|
|[Daily use](docs/guide/daily-use.md)|The band, the status line, the pane and every `/askerdo` command|
|[Concepts](docs/guide/concepts.md)|Questions, workstreams, tracks, handoffs, review coverage, profiles, knowledge, decisions, procedures|
|[Set up a board](docs/guide/board-setup.md)|A board on this PC, with backups and restore, or a board in Docker; moving between them|
|[Add a PC](docs/guide/add-a-pc.md)|Join another PC with a code; what each platform gets|
|[Use one project in Claude Code and T3](docs/guide/t3.md)|Set up both apps, give a T3 thread a track and move it between them|
|[Install AskerDo in T3](docs/t3/install.md)|Which file to download, and how to set up, update and remove AskerDo in T3 Code, on Windows and on a Mac|
|[Onboard a project](docs/guide/onboarding.md)|Convert a project's old workflow onto the board (rules, work in flight, rulings, facts, routines); its old folders leave the tree on your go|
|[Doctor a project](docs/guide/doctor.md)|Check a project already on the board and fix what drifted|
|[Settings and rules](docs/guide/settings-and-rules.md)|Reply settings, profiles and rule lines|
|[CLI reference](docs/guide/cli.md)|Every `askerdo` verb|
|[Troubleshooting](docs/guide/troubleshooting.md)|`askerdo status`, the board offline, notifications and their destinations, a stuck track, the logs|
|[Architecture](docs/guide/architecture.md)|The parts and how a question travels|

The [docs index](docs/README.md) also lists the reference Claude reads and the build history.

## In T3 Code

[T3 Code](https://t3.codes) is an open-source app for coding agents, and a joy to work in: Claude, Codex, Antigravity and more in one fast window, on the desktop, in a browser and on a phone, with threads that run on any of your computers. It also lets you bring your own frontend, and that openness is what makes AskerDo's panel possible. Thanks to [the people who make it](https://github.com/pingdotgg/t3code). AskerDo is a separate project and not made by them.

![T3 Code with AskerDo: a thread's reply with a question card, the message box with the track, its agents as robots' heads and the usage rings, and the panel with six agents on three machines](docs/img/readme/t3-window.png)

In T3 Code Nightly, on Windows and on a Mac, AskerDo adds a panel beside the thread and puts question cards in it, for Claude, Codex and Antigravity threads alike. It uses the same board, so a question asked in T3 can be answered in Claude Code, and a track moves between the two.

- **The panel** opens with the AskerDo mark on the message box: what the thread works on, its open questions, the project's tracks and what changed.
- **Questions** come as cards you answer with one press, or by typing the token.
- **Tracks** start with a sentence, such as "Pick up TR-12", and stay with the thread through a restart, a compaction or another provider.
- **Without T3** nothing of this runs or shows.

One file sets it up, updates it, goes back a version and removes it. Download it from the [releases page](https://github.com/ToxMox/askerdo/releases): [which file to take](#t3-code).

**When T3 updates itself,** the panel keeps working with the T3 screens it was made for. AskerDo then takes the matching window, made and signed on this repository, as soon as it is there, and T3 reloads once. The [`t3Build` setting](docs/t3/auto-build.md) turns that off, or lets your computer make the window itself when there is none yet.

[Use one project in Claude Code and T3](docs/guide/t3.md) shows how to work with it.

## Changing a setting

On the signed-in web board, choose **Settings** then **Explore the settings map**. Search for a project, workstream, track or task to see where each setting comes from. Review who else a shared change affects before saving. See [The settings map](docs/guide/settings-and-rules.md#the-settings-map).

Every option lives in the Settings tab of the AskerDo pane (`/askerdo pane`, then Settings): each setting with what it does, an example, where its value comes from, and a chip to choose where a board user sets it. On a PC on a board, in a terminal, `node "$HOME/.claude/askerdo/cli.mjs" settings` lists the same rows and `settings set <key> <value>` changes one (`settings unset <key>` puts it back): `contract.<option>` for a contract option, `on` or `off` for a toggle, a JSON list for `contract.custom`. In text mode there is no launcher, so use the Settings tab (where `queue` switches between `text` and `off`), and a write lands in `config.json`; for a board user a contract option lands on their profile on the board first, and a refused or unreachable board writes nothing. Each write regenerates the output style on the spot; it never touches `settings.json`, which stays the configure skill's job. A refused value says why in the setting's own words and writes nothing.

## Task placement

A session files work it finds on the track it holds at once, ahead of what needs it or, when nothing waits on it, first among the ready work; last on that track or anywhere off it, it asks you first. Three roads take that question away, each yours to turn on:

- **A go answer.** A planned set of moves across tracks is asked once, as one question. Your yes carries every placement under the task it gates until that task closes.
- **The tray.** The tray's right-click menu has **Task placement bypass**: every session or one session, for a time from your list, one session until it ends, or every session until you turn it off. Any tray switch outranks the setting.
- **The Task placement setting.** On the Settings tab's Sessions sub-tab: `ask me`, the built-in, or `let the model choose`, at any layer, the more specific layer winning. It changes by your press.

Under each road a move lands at the place named, another session's running task included, and agents draft lists of moves that their session applies.

## The six skills

|Skill|What it does|
|-|-|
|`/askerdo:configure`|Set up the contract by interview, or from options pasted from another PC: eleven toggles, your own custom rules (without a board), dialog policy and the mod's command alias; writes each through `askerdo settings set`, installs, and puts this PC on a board: a board on this PC, a guided Docker board, or one you already have (text mode when you decline); offers the Claude app's auto-update for AskerDo once per PC, and on a board the review coverage depth|
|`/askerdo:chat-preferences`|Print the claude.ai personal-preferences text for pasting into chat settings|
|`/askerdo:measure`|Re-run the display-capability test cards and report deltas against the shipped docs|
|`/askerdo:onboard`|Convert one project's old workflow: its live state (session rules, the work in flight, rulings in force, facts, how-tos) onto the board, its history out of the tree by folder; a read-only survey gathers the facts and Claude writes the project's plan from them, then your few calls on the band and a rehearsal on a scratch board, on one go; a manifest undoes the import|
|`/askerdo:doctor`|Check a project already on the board and fix what drifted (rule lines, tasks and tracks, knowledge records, procedure cards, guides and what an earlier run left), reconciling the board's records before anything is created; Claude judges each finding and keeps the fixes it agrees with, rehearsed and applied on one go; the same manifest undoes the fixes|
|`/askerdo:sweep`|Sweep earlier sessions for anything left behind, a track's sessions (offered when a track finishes or drops) or the project's since the last sweep: `askerdo sweep` digests this PC's transcripts and scans the board, one reader agent checks each item against the board and the repo, and each lost or stale one gets the nearest home that comes back on its own|

## What it writes, and where

|Path|Content|
|-|-|
|`~/.claude/output-styles/askerdo.md`|the contract, as a generated output style ending with its desktop and terminal sections (where the mod runs it adds the session's one to the prompt); rewritten whole on every change|
|`~/.claude/settings.json`|one key, `"outputStyle": "AskerDo"`; every other setting is preserved. A session start that finds the style's earlier lowercase name `"askerdo"` there rewrites it to `"AskerDo"`, after the same backup copy. On a yes to the auto-update offer, also `autoUpdate` on the `askerdo` entry under `extraKnownMarketplaces` when that entry is there|
|`~/.claude/plugins/known_marketplaces.json`|on a yes to the auto-update offer, `"autoUpdate": true` on the `askerdo` entry, the switch `/plugin` shows under Marketplaces; every other key is preserved|
|`~/.claude/settings.json.bak` (then `.bak1`, ...)|copy taken before that key is written, which normally happens once|
|`<data>/config.json`|your saved options, custom rules included|
|`.claude/questions/<session-id>/` (in each project)|the session's question queue in text queue mode: one markdown file per registered question plus its index. Untracked working state the model never stages; add `.claude/questions/` to your repo's ignore rules if the git-status noise bothers you|
|`AGENTS.override.md` (in a project that keeps an `AGENTS.md`)|on a board PC, for Codex, which reads it in place of `AGENTS.md` while Claude Code never reads it: `AGENTS.md`'s text, then the rules in force on the board for the project's agents each procedure card that binds the project (what sets it off and the file holding its steps), and each decision governing the project's files or commands ("When editing `src/gen/**`: ..."), within the project instruction budget Codex reads (`project_doc_max_bytes`, 32 KiB unless the project's or the user's Codex config sets it). What does not fit goes to `AGENTS.override.rest.md` beside it, which the override names with a count of what it holds. When a Claude session starts in a Git repo with an `AGENTS.md` at its top, AskerDo refreshes changed instructions unless T3 says another agent started the thread. The repo's `.git/info/exclude` keeps both files out of Git. Use `askerdo codex refresh` to refresh them explicitly. AskerDo never creates an `AGENTS.md`, and an `AGENTS.override.md` it did not write is left alone|
|`~/.claude/askerdo/`|a board PC's folder, outside every repo: the CLI launcher, the local server's state, the answer inboxes and the log ([what each holds](docs/guide/architecture.md#files-on-disk))|
|`~/.claude/askerdo/board/notify.json`|this PC's notification settings and its notification destinations, keys included, readable by you alone and never sent to the board; `destinations-state.json` and `destinations-sent.json` beside it hold each destination's last failure and the sends a settled question takes back ([notification destinations](docs/guide/troubleshooting.md#notification-destinations))|
|`~/.claude/askerdo/board-host/`|on a PC that hosts its board: the board's database, its daily copies (unless the `boardBackups` setting names another folder), `host.json` and `board.log` ([a board on this PC](docs/guide/board-setup.md#a-board-on-this-pc))|
|`~/.askerdo/t3/`|only on a PC with T3 Code: the address and key T3's panel and hooks reach this PC's local server by, renewed while it runs, and what the panel last showed of each thread. The T3 package changes more, after you agree to its list ([what it changes](docs/t3/install.md#what-it-changes))|
|`<data>/handoffs/`, `<data>/kept/`|the loose-file, worktree and branch lists of each handoff written on this PC and the dispositions kept per repo; they stay on this PC, and the board holds only each repo's pass-or-fail summary|
|`<data>/queued-answers.json`|answers you queued on a question card until **Send**, by session; they stay on this PC|
|`<data>/onboard/<project>/`|the onboard and doctor work folder: `facts.json`, the doctor's `checkup.json`, `proposal.json`, `plan.json`, the rehearsal report and `manifest.json`, which the undo reads; it stays on this PC|
|`<data>/sweeps/`|each sweep's folder (the session digests, the filtered candidates, the board scan and the reader's brief), the newest five kept, and `last.json`, the time of this PC's last sweep of each project; read from the app's transcripts, which the sweep never writes|
|`<data>/claude-chat-preferences.md`|the claude.ai text as last exported|
|`<data>/sync.log`|one line per state change, warning, or error; a run that changes nothing logs nothing|
|`<data>/commit-links.log`|a line for each time a handoff, a resume or `coverage --scan` could not link the commits whose subjects lead with a task id|
|`<data>/last-sync`|zero-byte stamp, touched by every flagless sync run, that collapses the harness's duplicate hook spawns to one set of messages|

`<data>` is this PC's folder, `~/.claude/askerdo/pc/`. It sits outside the plugin's own data directory and outside the versioned plugin cache, like the rest of `~/.claude/askerdo/`, so a plugin update, an uninstall or a marketplace remove never deletes your options, the launcher path or the inboxes; the records live on the board server. Where this PC's files are still in the plugin data directory (`~/.claude/plugins/data/askerdo-askerdo/` or a sibling holding `config.json`), they are read there until the next session start copies them into `pc/`, which leaves the old folder as it was.

## claude.ai chat preferences

The chat apps read nothing from disk, so the plugin also generates a companion text for claude.ai Settings, personal preferences. It is deliberately an ethos rather than a rulebook, because in chat the likely failure is over-formatting. `/askerdo:chat-preferences` prints it ready to paste, and the session-start sync nudges you when your saved config has drifted from what was last pasted.

## Uninstall

`claude plugin uninstall askerdo@askerdo`, then delete `~/.claude/output-styles/askerdo.md` and remove the `"outputStyle"` line from `~/.claude/settings.json`; the plugin never edits your settings on the way out, and Claude Code falls back to its default style once that line is gone. An uninstall never touches `~/.claude/askerdo/`: your saved options and board join in `pc/` stay for a later reinstall, and a board on this PC under `board-host/` stays too. Your questions are yours, so delete that directory by hand if you want no trace.

AskerDo for T3 has a removal of its own: [Remove it](docs/t3/install.md#remove-it).

## Development

```sh
node scripts/run-tests.mjs       # the tests: golden fixtures, sandboxed sync, the contract save and the rest
node scripts/build.mjs           # write docs/guide/reply-rules.md, the generated part of docs/guide/cli.md and server/version.json
node scripts/build.mjs --check   # verify those are current
node hooks/board-server.mjs      # run this PC's local server, print its URL
node server/cli.mjs serve --db F # run a board server on a database file (the container runs this)
node scripts/build-viewer.mjs    # dev-side: rebuild the vendored viewer assets under assets/ from pinned versions
node scripts/build-tray.mjs      # dev-side: rebuild assets/askerdo-tray.exe from tray/ and its licence notices
claude plugin validate .         # manifest sanity
```

The golden fixture bodies were produced by the original configurator page's generator, so the tests prove the extraction stayed byte-faithful; they pin the whole output-style file, frontmatter included. The rules page is written from the builder's own output, so page and plugin can never drift. There is no CI: the release procedure runs the tests, the build check, manifest validation and the plugin tests locally. The `assets/` directory is committed prebuilt so the runtime stays zero-dependency ([what it holds](docs/guide/architecture.md#working-on-the-code)).

## License

MIT
