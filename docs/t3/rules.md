# Which rules a thread follows

A profile's rule lines reach every thread and agent in T3, the same way for Claude, Codex and Antigravity. [lib/t3-rules.mjs](../../lib/t3-rules.mjs) decides whose they are.

|Who|Whose rules|Which lines|
|-|-|-|
|A thread on a track|The track's, with its workstream's, the project's and the default|The shared ones and those for the session|
|A thread on no track|The project's and the default|The same|
|An agent|Its task's track's. The task is the one its newest message names. With no task named, the track its parent thread holds|The shared ones, those for agents, and those of its role or its task's labels|
|An agent on another PC|Its task's track's|The same. Its brief holds them|

T3's own record says which thread a provider's conversation is and what it was asked. AskerDo only reads it. A thread in a project left out of AskerDo gets none.

## When they arrive

- **With the first message**, before the model answers.
- **A changed rule** comes with the next message, or sooner after a tool call in Codex and Antigravity. Only the lines that changed are said: which one is gone, which one is new. The other lines stand.
- **After a compaction or a rewind** the whole block comes again, since the text a change builds on may be gone.
- **Nothing is said again** when nothing changed: not at a follow-up, a restart of T3 or of the local server, or a line that moved from one profile to another.

## How they arrive

|Provider|Way|What it was told|
|-|-|-|
|Claude|The plugin: in the system prompt at the start, then beside a message|The plugin's own store|
|Codex|The user hooks `codex-prompt`, `codex-compact` and `codex`|`~/.askerdo/t3/rules`, one file a conversation|
|Antigravity|The user hook `antigravity-t3`, before each model call|The same|

The hooks ask this PC's local server (`POST /t3-rules`), whether the thread is connected to a track or not. The address and a key of that run are in `~/.askerdo/t3/desktop/rules.json`. A server that does not answer costs nothing: the hook stays silent and asks again at the next step.

The same answer tells a Codex thread whether the reply style is for it. Codex's start hook gives the style to every thread and cannot tell an agent's, so with the first message, and again after a compaction, an agent hears that the style is not for it, and a thread that an agent wrote to hears that it is the user's own. A thread only the user wrote in hears neither.

Where a project keeps an `AGENTS.md`, Codex also reads the project's lines from the `AGENTS.override.md` beside it. The hook then says only what differs from that file.

## Records

A decision or knowledge record reaches a thread when a call touches a file or command it names ([which calls count](../guide/concepts.md#knowledge-and-decision-records)). It comes once in a thread, and again after a compaction or a rewind. A restart of the provider, T3 or the local server repeats nothing.

- **Claude**: the plugin says it beside the call.
- **Codex and Antigravity**: the hook that asks for the rules also names the thread's transcript. The local server reads the calls finished since the last ask there ([lib/t3-records.mjs](../../lib/t3-records.mjs)), matches them with the plugin's own code and adds the records to its answer. What it told is kept with the rules, in `~/.askerdo/t3/rules`. A thread on a track, an agent and an agent another PC sent here all hear of them this one way.
- **Codex's own sub-agents** hear of the records their own calls touch, the same way. Codex runs the hook for them too and names the sub-agent and its own transcript. What a sub-agent was told is kept apart, so it never counts for its thread or for another sub-agent. The rules are not said to it.

The board is read again only when something on it changed. OpenAI does not promise the shape of a Codex transcript: a row the server does not know says nothing.

## Setup and check

`askerdo t3 setup` registers the hooks. Codex runs a hook only once it trusts it, and the setup gives that trust with the same approval, for a new hook and for a changed one. A PC on an older hook keeps it, working and trusted, until its next setup: the package's own setup for a package, `askerdo t3 setup` for a copy without one. If Codex cannot be asked at that moment, the older hook stays in place and the setup says so. [The finish check](testing.md#the-finish-check) reads what each model received.
