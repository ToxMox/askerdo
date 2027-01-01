# How AskerDo reads a T3 thread

A thread's track, questions and saves go through this PC's local server and need no connection to T3. The **AskerDo connector** adds what only T3 knows: the thread's current session and folder, whether it is busy, its agents, its context and answers typed in a message. The user approves the reading once per PC, and picking up a track works without it.

## Parts

1. **Request.** `askerdo t3 connect TR-n` in the thread's shell, or the `askerdo_connect` tool. It gives the thread [the track asked for](switch-track.md) and starts reading the thread. Without a track it only starts reading. The thread is named by `T3CODE_THREAD_ID`, never by an argument.
2. **Local server** ([t3-connector.mjs](../../lib/t3-connector.mjs)). It checks the approval, starts one connector program for each thread, keeps it running and remembers the thread. The program runs detached: Node kills an attached child when it dies, before the child can revoke its grant.
3. **Connector program** (`AskerDoT3 --background`, an `.exe` on Windows, [tray/src/t3](../../tray/src/t3)). It checks T3, takes a 15 minute read-only grant, renews it, and revokes it when it ends.
4. **Reader** ([native-board.mjs](../../integration/t3/native-board.mjs)), started by the program. It follows the thread onto a new session, provider, folder or track without ending.

`askerdo t3 disconnect` stops reading the thread and forgets it. `askerdo t3 connections` lists the threads this PC reads and why each reader ended.

## Contract between the local server and the program

- **Start:** `--background`, no console window, stdin and stdout piped. Only the board package accepts it, never the finish check.
- **Environment:** the program refuses any `ASKERDO_` name it does not know, and `NODE_OPTIONS`, so `helperEnv` builds it from a short list.
- **Stop:** the local server closes stdin. The program stops the reader, revokes its grant and exits. A local server that dies closes the pipe too, so nothing outlives it.
- **Update:** an install puts a new program beside the one that runs. The local server sees the install's receipt change within seconds, stops each program and starts the new one.
- **Output:** one line each, at most 1,024 bytes: `paired {"session","native","environmentId","threadId"}` each time it follows the thread, `status <text>` for people, `ended <reason>` last. What a program that works could not do goes into the local server's log. No token, grant or message text ever reaches stdout.

## Rules it keeps

- Off until the user approves it on that PC (the per-PC setting `t3Connect`, default `off`). While off, a thread that names a track still takes it and saves on it, and nothing reads T3. Only a request without a track says how to approve.
- Main threads only. A thread another thread started, and a Claude subagent, are refused.
- One program per thread. It starts no turn and resumes no parked work.
- It remembers the thread, its track and session ids, for up to 200 threads. Never a token, a grant or message text.
- An archived or deleted thread is forgotten. Its track stays with it until it is handed on.

## What it tells the board

For the board's notifications ([thread-waits.mjs](../../integration/t3/thread-waits.mjs)) the reader sends the thread's name, and its changes, and one line for each wait on the user: the question a finished reply ends with, T3's own question, or the permission asked for. A permission names the tool, which for a Claude thread is read from the end of its transcript, and never the command or the path. A wait that ends is taken back. Nothing else of the conversation goes there. A board without the verbs gets none of it.

## How it ends

|Last line|When|What the local server does|
|-|-|-|
|`ended stopped`|It closed stdin. Without that, the program was stopped from outside|Nothing after its own stop, else tries again|
|`ended offline`|T3 or the board is away|Tries again|
|`ended failed`|Anything that can pass|Tries again, with a growing delay of up to a minute|
|`ended blocked`|This PC or the board needs something first: an update of T3, AskerDo or the board, Node.js, a new device token, repaired settings, or T3's own app instead of a T3 server that something else started|Says what is needed and tries again every two minutes. A new request tries at once|
|`ended refused`|It should not come back by itself: the thread is archived, or the user revoked access in T3|Forgets the thread and keeps the reason for `askerdo t3 connections`|

None of these takes the track from the thread. The panel keeps showing it, and every press still saves. Access the user revoked is told from an expired grant by time: a grant missing from T3's own list before its 15 minutes are over was revoked.

## Who the thread is

A T3 thread has one name on the board, its owner id: `t3-` and the thread's id ([`lib/t3-owner.mjs`](../../lib/t3-owner.mjs)). T3 sets `T3CODE_THREAD_ID` in every process of the thread, so the panel, the command line and the Claude plugin all act as that owner. [One thread, one place](one-owner.md#who-the-thread-is) has the reasons.

What a thread held under an earlier name (its Claude or Codex session, or the panel's old hash) moves to the owner id at its first call ([`lib/t3-owner-move.mjs`](../../lib/t3-owner-move.mjs)). A thread another thread started has no owner id and keeps its own name. Naming another session is refused.

## Checks

The [finish check](testing.md#the-finish-check)'s `connector` part runs the compiled program on the installed T3 with a scratch board. The [connector tests](../../test/t3-connector.test.mjs) cover the restarts, refusals and endings on a real board with a stand-in program.
