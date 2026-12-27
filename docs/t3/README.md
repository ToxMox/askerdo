# AskerDo in T3: for maintainers

How the T3 integration is put together and how to change it. To use AskerDo in T3, read the [user guide](../guide/t3.md) and [Install AskerDo in T3](install.md) instead.

## The pages

|Page|For|
|-|-|
|[Decisions](decisions.md)|What the user settled for T3. Read it before you change how something behaves|
|[Packaging](packaging.md)|Making the install file, checking an installed copy, running from a checkout|
|[Nightly compatibility](nightly.md)|The T3 version the panel is built on, and moving to the next one|
|[Staying connected after T3 updates itself](nightly-controller-compatibility.md)|What the AskerDo connector checks before it trusts a newer T3|
|[Testing](testing.md)|Which check to run for a change, the replays, and keeping them off a real board|
|[Panel source](frontend.md)|The mounted files, each view, and the build and layout check|
|[AskerDo on the Mac](mac.md)|What differs from Windows and where its code is, what was tried on a real Mac, and how to try a package on one|
|[Reply display](display-capabilities.md)|What T3 draws, measured. The reply rules for T3 threads rest on it|

How single parts work:

|Page|Part|
|-|-|
|[One thread, one place](one-owner.md)|The whole path from a T3 thread to the board: who a thread is, what it reads and writes, and the same thread on two PCs|
|[How AskerDo reads a T3 thread](self-connect.md)|The AskerDo connector, and how a connection ends|
|[Starting and switching tracks](switch-track.md)|Picking up, what happens to the track a thread holds, and the note it starts from|
|[What a T3 thread saves](chat-asks.md)|The tools every provider has, and the undo of what they saved|
|[Which rules a thread follows](rules.md)|Whose rule lines a thread or an agent gets, when they arrive, and through what|
|[Typed commands](typed-command.md)|`/askerdo` in T3's message box|
|[Version notice](version-notice.md)|What the panel says when T3 and the panel differ|
|[The window follows T3 by itself](auto-build.md)|The build a PC makes after a T3 update, what it downloads and costs, and how to turn it on or off|
|[One builder for all your PCs](builder.md)|A server that makes each new window once, how a PC checks it, and how to set it up|
|[Editing a queued answer](queue-replay.md)|An answer that waits behind a running turn|
|[T3 and Claude Code compared](compared.md)|What AskerDo does in one and not in the other|

## How the parts fit

```text
T3 Code window                      this PC                         board
  panel (custom frontend)  <----->  local server           <----->  board server
  thread: Codex, Claude,   ----->   hooks and tools        ----->
          Antigravity               AskerDo connector, reads T3
```

|Part|Source|What it does|
|-|-|-|
|Panel|[integration/t3/ui](../../integration/t3/ui)|AskerDo's views, mounted into a copy of T3's own web client. T3 loads the result as a custom frontend|
|AskerDo connector|[tray/src/t3](../../tray/src/t3), [native-board.mjs](../../integration/t3/native-board.mjs), [companion.mjs](../../integration/t3/companion.mjs)|Checks T3, takes a 15 minute read grant and renews it, and reads one thread: its session, folder, agents and typed answers|
|Its starter|[lib/t3-connector.mjs](../../lib/t3-connector.mjs)|Runs in the local server. Starts the AskerDo connector for each connected thread, and again after a restart|
|Hooks|[owner-hook.mjs](../../integration/t3/owner-hook.mjs), [chat-start.mjs](../../integration/t3/chat-start.mjs)|Bring rules, answers and notes to Codex and Antigravity threads. Claude has its own plugin|
|Thread tools|[style-server.mjs](../../integration/t3/style-server.mjs), [board-tools.mjs](../../integration/t3/board-tools.mjs)|The tool server of Codex and Antigravity threads: the plugin's own board tools, each call [saved by the local server](chat-asks.md), and `askerdo_connect`, `askerdo_checkpoint`, `askerdo_continuity` and `askerdo_style`|
|Setup|[install](../../integration/t3/install), [pc-setup.mjs](../../integration/t3/pc-setup.mjs)|The package's installer, and the provider entries both it and a checkout write|

The board decides who holds a track. The panel and the thread only ask it, so a lost connection never moves ownership.

## Working rules

- **Never test on the board in daily use.** [Testing](testing.md#keep-checks-off-a-real-board) has the settings a check needs.
- **The panel is built for one T3 version.** Its source is patched in exact places, so an edit to [mount.mjs](../../integration/t3/ui/mount.mjs) has to hold for the version in [nightlies.json](../../integration/t3/ui/nightlies.json).
- **A change reaches users only in a new package.** Editing this checkout changes no installed panel.
- **What a user reads lives in the guide.** Change [the user guide](../guide/t3.md) in the same commit as the button or command it names.
- **When work is finished,** put what still holds in the page it belongs to and delete its notes. Git keeps them.
