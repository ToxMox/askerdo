<div align="center">

<picture>
<source media="(prefers-color-scheme: light)" srcset="docs/img/readme/mark-light.svg">
<img src="docs/img/readme/mark-dark.svg" width="112" height="112" alt="The AskerDo mark: a speech bubble with a check in it and a small ring at its corner">
</picture>

# AskerDo

**Questions, tracks and agents for T3 Code and Claude Code, on one board all your computers share.**

[Install](#install) · [In T3 Code](#in-t3-code) · [In the Claude app](#in-the-claude-app-and-claude-code) · [Docs](#docs) · [Releases](https://github.com/ToxMox/askerdo/releases)

<img src="docs/img/readme/t3-window.png" alt="T3 Code with AskerDo: a thread's reply with a question card, the message box with the track, its agents as robots' heads and the usage rings, and the panel with six agents on three machines">

*AskerDo in T3 Code: a question on a card, the track and its agents in the panel, and every provider's limits in the message box.*

</div>

- **Questions come as cards.** You see what waits on your answer, what each option gets you and its catch. One press answers, from any of your computers.
- **Work is laid out as tracks.** A track is a list of tasks with what each one waits for. It outlives the conversation: hand it off, and the next one starts where it stood.
- **Agents stay in sight.** You see what each one is doing, on which task and machine, how full its context is, and which one needs you.
- **Replies read at a glance.** Each opens with its bottom line and ends with what waits on you.

> **I built this for myself.** AskerDo is shaped around my own workflow and how I like to work, down to the wording and the rules. It is very opinionated, and you may look at it and think it is not great. That is fine. I share it in case someone else finds it useful, whole or in parts.

## In T3 Code

[T3 Code](https://t3.codes) is an open-source app for coding agents, and a joy to work in: Claude, Codex, Antigravity and more in one fast window, on the desktop, in a browser and on a phone, with threads that run on any of your computers. It also lets you bring your own frontend, and that openness is what makes AskerDo's panel possible. Thanks to [the people who make it](https://github.com/pingdotgg/t3code). AskerDo is a separate project and not made by them.

AskerDo adds a panel beside the thread, a strip on the message box and question cards in the thread, for Claude, Codex and Antigravity alike.

![The message box: the strip with the track TR-29, the task T-577 at 2 of 4 steps, three of the six agents as robots' heads, one with an amber light because it needs you, and 11% context; a question with its three answers, the first starred; and in the bottom row the rings for Claude here with 62 of the 5 hour limit and 54 of the week left, Claude on Laptop with 29, Codex with 71 and Antigravity with 82](docs/guide/img/t3-message-box.png)

<table>
<tr>
<td valign="top"><b>Questions:</b> everything that waits for you, from every thread of the project.</td>
<td valign="top"><b>Tracks:</b> what this thread works on, and what is ready to pick up.</td>
<td valign="top"><b>The map:</b> each task and what it waits for.</td>
</tr>
<tr>
<td valign="top" width="33%"><img src="docs/guide/img/t3-questions.png" alt="The panel on Questions: a choice that holds up work, asked 6 minutes ago, with the task that waits on it, three answers each with what you get and the catch, the first marked My pick, a note field, Discuss, Snooze, Drop question, Queue answer and Send a; and under Elsewhere a question from the track Storm warnings"></td>
<td valign="top" width="33%"><img src="docs/guide/img/t3-tracks.png" alt="The panel on Tracks: this thread's track Units and the table with 4 of 12 done, the question that work waits for, three tasks in hand, and Hand off, Park and Finish; then Moon phase column under Ready to pick up with its Pick up button, Storm warnings running on Laptop with one question, and one parked track"></td>
<td valign="top" width="33%"><img src="docs/guide/img/t3-map.png" alt="The track's map: 4 of 12 done, filters for running, waiting and review tasks, a search field, and eight linked tasks joined by lines, three running, one waiting for your answer, three waiting for other tasks and the review at the end"></td>
</tr>
</table>

- **Agents on every machine.** Each agent is a small robot with its provider's logo as the face. The outline fills with its context, and an amber light means it needs you.
- **Limits for every account.** Rings in the message box show how much of each provider's limit is used or left, on all your linked machines.
- **Just say it.** "Pick up TR-12" or "start a new track for the import page". The track stays with its thread through a restart, a compaction or another provider.
- **Keeps up with T3.** After a T3 update, AskerDo gets the matching window by itself, made and signed on this repository. [A setting](docs/t3/auto-build.md) turns that off.

It works in T3 Code Nightly on Windows and on a Mac. [Use one project in Claude Code and T3](docs/guide/t3.md) shows how to work with it.

## In the Claude app and Claude Code

In the Claude desktop app, AskerDo is a mod as well as a plugin: it draws a pane beside the conversation and a band above the prompt. Claude Code in a terminal gets the band in text.

<table>
<tr>
<td valign="top"><b>The pane:</b> where your track stands, the task in hand and the agents running.</td>
<td valign="top"><b>Replies and cards:</b> answer with one press. The band keeps open questions and the session's status in reach.</td>
</tr>
<tr>
<td valign="top" width="40%"><img src="docs/guide/img/pane-home.png" alt="The AskerDo pane on Home: its drawn header with the mark, the project tidewatch and its folder, the held track TR-29, the task T-577, the track's station rail (2 reviewed, 2 to review, 1 in hand, 7 to go), the context and weekly rings, the agent guard and the board link, over a dock of six tabs with Home open; then two agents running each with its stop button, and Where we stand on In hand: the line Overview, WS-16 Tidewatch, TR-29 Units and the table, the held track's tasks as a grid of small squares with its count line under them (4 of 12 done in bold, then 2 to review, 1 in hand, 6 to go and 1 review to go) and this session's card, led by the name of its task, with T-577 and the start of its description under it"></td>
<td valign="top"><img src="docs/img/readme/reply-card.png" alt="A reply in the AskerDo style in the Claude desktop app: three anchor emoji and a bold bottom line, under it the choice card for Q617 with its three options one under another, the pick starred and framed, why the pick and the note, ask, drop and snooze presses, then the Needs you footer, and the band below with Q617 and its answer chips over the status line"></td>
</tr>
</table>

[The tour](docs/guide/claude.md) has more pictures, a question answered in motion, and the six skills.

## One board for all of it

Questions, tracks and decisions live on a board, not in one conversation. Ask in T3 and answer in the Claude app, or start on one computer and go on at another. The board runs on your one PC, or on a server that all of them share.

![The board's workstream page: each track a pill with its open, running, ready and done counts, a line marked 1 wait from Units and the table to Moon phase column, a parked track below them, the legend, and panels for the three questions that need you, the parked track and the inbox's three tasks on no track, each with its wake: one due now that the task it waited on is done, one waking Jan 1 and one when the parked track ends](docs/img/readme/board-workstream.png)

- **Handoffs.** When a conversation gets long, hand its track off. A note says where it stands, and the next conversation picks it up with one command.
- **Reviews.** The board links each commit to its task, and says when a track is due for a review.
- **Alerts.** An icon in the Windows tray or the Mac's menu bar tells you when a question arrives or work has stopped.

## Install

|You use|Install|
|-|-|
|T3 Code|[AskerDo for T3](#t3-code), one file to download|
|The Claude desktop app or Claude Code|[The plugin](#the-plugin)|
|Both, or Claude threads in T3|Both. They share one board|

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

### The plugin

In a terminal:

```sh
claude plugin marketplace add ToxMox/askerdo
claude plugin install askerdo@askerdo
```

Then, in any Claude Code session:

```text
/askerdo:configure
```

It asks for your options and sets up the board: on this PC, in Docker, or one you already have. The new reply shape shows in your next session. It needs Node.js on the `PATH`, version 24 or later for a board on this PC.

[Getting started](docs/guide/getting-started.md) walks it through, with [updating](docs/guide/getting-started.md#updating) and [uninstalling](docs/guide/getting-started.md#uninstall).

## Docs

|Page|For|
|-|-|
|[Getting started](docs/guide/getting-started.md)|Install the plugin, pick a board, your first question|
|[Install AskerDo in T3](docs/t3/install.md)|Set up, update and remove AskerDo in T3 Code|
|[Use one project in Claude Code and T3](docs/guide/t3.md)|The panel, and moving a track between the apps|
|[The Claude app tour](docs/guide/claude.md)|What AskerDo draws there, in pictures|
|[Daily use](docs/guide/daily-use.md)|The band, the pane and every `/askerdo` command|
|[Concepts](docs/guide/concepts.md)|Questions, tracks, handoffs, reviews, decisions and the rest|
|[Set up a board](docs/guide/board-setup.md)|On this PC or in Docker, with backups|
|[Add a PC](docs/guide/add-a-pc.md)|Join another computer with a code|
|[Settings and rules](docs/guide/settings-and-rules.md)|Every setting, and rules of your own|
|[Reply rules](docs/guide/reply-rules.md)|Every rule of the reply shape, with an example|
|[Onboard a project](docs/guide/onboarding.md)|Bring a project's old notes and rules onto the board|
|[Doctor a project](docs/guide/doctor.md)|Check a project on the board and fix what drifted|
|[What AskerDo writes](docs/guide/files.md)|Every file it touches on your computer|
|[CLI reference](docs/guide/cli.md)|Every `askerdo` verb|
|[Troubleshooting](docs/guide/troubleshooting.md)|When something does not work|
|[Architecture](docs/guide/architecture.md)|The parts, and working on the code|

## License

MIT
