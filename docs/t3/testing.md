# Testing the T3 integration

Run the smallest check that can catch what you changed.

|You changed|Run|
|-|-|
|A module under `integration/t3` or `lib`|Its own test: `node scripts/run-tests.mjs test/t3-<part>.test.mjs`|
|How the panel is mounted|`node integration/t3/ui/mount.mjs --check-release`, then `test/t3-ui.test.mjs`|
|A view or a card|That view's check in a mounted build, below|
|What a thread sends or receives|[The finish check](#the-finish-check)|
|The installer|[install-profile.mjs](../../integration/t3/lab/install-profile.mjs), on scratch profiles|
|How a new AskerDo version is found or installed|[new-version-profile.mjs](../../integration/t3/lab/new-version-profile.mjs), on a scratch profile with a server in GitHub's place|
|Several files, or you are not sure|[Only what a change can break](#only-what-a-change-can-break)|
|The T3 version|[pack.mjs with `--nightly`](nightly.md#move-to-the-next-nightly), which runs every panel check|
|The guide or these pages|`node scripts/run-tests.mjs test/guide-t3.test.mjs`|

## Only what a change can break

- **The panel's checks.** `frontend.mjs verify` ([release build](frontend.md#release-build-and-layout-check)) builds the panel and runs every panel check, four at a time. A check that passed is not run again until a file it reads changes: its script, the panel files behind the view it draws, AskerDo's changes to T3's own files, the finished stylesheet or the T3 source. A failed check always runs again.
- **The finish check** runs once before an update, not after each change.

## Mounted checks and replays

Both live in [integration/t3/ui](../../integration/t3/ui) and take a disposable copy of the pinned T3 source with the panel built into it. [Release build and layout check](frontend.md#release-build-and-layout-check) makes that copy.

- **`*-check.mjs`** draws one part of the panel in headless Chromium with sample data: `now-check`, `questions-check`, `tracks-check`, `pickup-check`, `band-check`, `shell-check` and the rest.
- **`two-machines-replay.mjs`** opens one thread on two PCs, with T3's production client, private T3 servers and scripted providers. `ASKERDO_OTHER_T3` gives the second PC another T3. `ASKERDO_MAC=A` or `B` makes one of them a Mac to both windows: its T3 names macOS and its folders read as `/Users/ann`. Its programs still run on Windows, so this proves the panel and not AskerDo's own server on a Mac. `saved-smoke.mjs` opens a saved thread in the exact build being released.

A replay proves the join between the panel, T3 and the provider's adapter. It says nothing about how a real model behaves.

Give a mounted build a drive with room, and run one replay that opens many sockets at a time.

## The finish check

[finish-check.mjs](../../integration/t3/lab/finish-check.mjs) uses AskerDo in T3 the way a person does, in one story on one private PC, and fails wherever AskerDo loses its place or a thread or an agent reads the wrong [rules](rules.md). AskerDo is not called ready until every line passes. It runs the installed T3 and Claude Code with a scripted model, Codex, Antigravity and board.

- **Build its panel first** with [finish-panel.mjs](../../integration/t3/lab/finish-panel.mjs), again after a change under `integration/t3/ui`. It builds the panel from the last commit, and builds nothing when the panel's files are the same.
- **`TEMP`** has to be a folder outside the user profile, with no `CLAUDE.md` or Git repository above it.
- **An event is in it only when nothing cheaper proves that way through AskerDo.** Before adding one, look for the test or panel check that already does.

|Event|The way it takes|
|-|-|
|AskerDo installed and started for the first time|Setup, hooks, the connector|
|A new thread of each provider picks up a track, a rule changes, it hands off|How each provider is told its rules, and Claude's command beside the others' tools|
|An agent of each provider on one task each|How an agent gets its task's rules|
|A question answered just after the window opens|The panel's last known state, the card in the reply, one message to the thread|
|A press while the thread works|The answer joins the running turn|
|A new Claude session, and a compaction with each provider|A conversation that starts over is told its rules again, and Claude goes on under another id or the same one|
|A press while the thread compacts|The answer is the user's own message, read once when the compaction ends|
|The connector stopped and started|The panel without its server|
|The thread moved to another folder|The project found again|
|T3 closed and opened|The panel and the connector without T3|
|From Claude to Codex, a typed answer, another thread and back|The other provider's tools, the user's own message as an answer, the page read anew|

## Labs

[linked-wait-check.mjs](../../integration/t3/lab/linked-wait-check.mjs) and [linked-finish-check.mjs](../../integration/t3/lab/linked-finish-check.mjs) use two private T3 servers as two PCs. The first proves that a thread hears once when its agent on the other PC waits on the user. The second proves that it hears once when work there ends that T3 does not follow, also after the connector or T3 started again.

[real-words.mjs](../../integration/t3/lab/real-words.mjs) says plain words (pick up, ask me, hand off, park) to a real Claude, Codex or Antigravity thread in a private T3 and prints every call, reply and silent wait. It uses the user's plan, so it needs their approval. Codex uses a folder signed in for the test. Claude uses the sign-in kept in `%LOCALAPPDATA%\AskerDo-Claude-Trial`, which the run names in `CLAUDE_SECURESTORAGE_CONFIG_DIR` beside a profile of its own. The user signs in there, never a script, and nothing copies their own sign-in. Antigravity uses the sign-in on the PC, with a settings folder of the run.

[integration/t3/lab](../../integration/t3/lab) holds longer rehearsals of one situation, such as a restart, an outage, two PCs or an install over an older copy. The head of each file says what it needs. The ones that start a real model or touch an installed T3 ask for it by name, and need the user's approval for that run.

## Keep checks off a real board

- `scripts/run-tests.mjs` does this for every test. Never call `node --test` by itself.
- For any other script that runs code from this checkout, set `ASKERDO_ROOT` to a scratch store and `ASKERDO_SANDBOX_HOME` to a scratch data folder first. A scratch `HOME` alone is not enough: the board's scheduled task belongs to the Windows account, and a lab once pointed it at a temporary store that way.
- Keep the scratch store outside `<HOME>/.claude/askerdo`, or it passes for the live one. Point `ASKERDO_SCHTASKS` at a path that does not exist, so a stray call to the scheduler fails. Set `ASKERDO_NO_BOARD=1` where the plugin's session start hook can run and the check needs no local server.
- Take every port from the system. Never run `board`, `board here`, `board move --cancel` or `restore` with only a scratch `HOME`.
- Use sample data. A trial with a live thread uses a throwaway board and a grant that is revoked at the end, also when the trial fails.

## Operate an installed client

Use T3's own tools to start a thread, send a message, read and archive. For a real press in the panel use agent-desktop, after its [preflight](../../integration/t3/lab/agent-desktop.ps1) in the same PowerShell 7 process.

- **Look before each input.** Check the T3 process, window, thread and the one control in a fresh accessibility snapshot. Stop at a missing or doubtful target.
- **Read back after each input.** A click without focus can report success and change nothing: find the control with `--include-bounds --force-electron-a11y --compact`, then use a foreground `mouse-click`. Typed text sometimes arrives cut short, so read the whole draft before sending.
- **A press nobody can confirm** needs a look at the state before any further input.
- **Afterwards** return to the thread that was open.
