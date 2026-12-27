# T3 and Claude Code compared

What differs for someone who uses AskerDo in both. Everything else works alike: asking, answering, saving, tasks, reviews, handing off and picking up are the same tools on the same board.

|In Claude Code|In T3|
|-|-|
|The band, the pane and the status line draw what is going on|The panel beside the thread does, and question cards show in the replies|
|`/askerdo` opens the pane's views and runs every command of the plugin|`/askerdo` runs in the panel's window. The [typed commands](typed-command.md) name what they leave to Claude Code or the board's pages|
|A session holds a track under its own session id|A thread holds it, whichever provider or session runs in it|
|`/askerdo resume TR-n --take-over` takes a track another session holds|The same command in the thread's shell. The panel does not take a track over|
|Rules, decisions and notes arrive with the call they belong to|Claude threads get them the same way. Codex and Antigravity get [the rules](rules.md) with a message, decisions and notes after a tool call|
|A Claude subagent shares its session|A T3 agent is a thread of its own, and may run on another PC|
|Works on any system Claude Code runs on|The panel and its setup need Windows or a Mac, and T3 Code Nightly|

No provider's turn is held at its end in T3. The optional [Codex finish check](packaging.md#the-codex-finish-check) looks at one turn the user selects.
