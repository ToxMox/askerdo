# What a T3 thread saves

A thread in T3 asks, records, files work and hands off with the same tools whatever provider runs it. Each call saves at once and answers with what it saved. The user's choices are in [decisions.md](decisions.md).

## The route

1. **Claude** has the tools from the [plugin](../../hooks/mod/index.ts). **Codex and Antigravity** have them from the [tool server](../../integration/t3/board-tools.mjs) the setup registers. The names, the texts and the handling are one file, [board-tools.mjs](../../lib/board-tools.mjs).
2. The tool server hands each call to this PC's local server with the thread's id, which T3 puts in `T3CODE_THREAD_ID`. [t3-tools.mjs](../../lib/t3-tools.mjs) runs it there under the thread's [owner id](one-owner.md#who-the-thread-is) and answers with the result.
3. The T3 connection is not needed. It only adds what T3 knows to the panel.

|When|What the tool says|
|-|-|
|The board cannot be reached|Nothing was saved|
|The local server is not running|Nothing was saved, and `askerdo board` starts it|
|The answer took too long|It is not known whether it was saved, so look before calling again|
|The provider does not pass the thread id|The same command for the thread's shell|
|Another thread on this PC started this one|It only reads its brief and updates its own task, and reports the rest in its final message|

Codex hands a tool process only the variables its entry names, so the setup writes `env_vars = ["T3CODE_THREAD_ID"]`. Antigravity hands on its whole environment.

## Asking

Every question goes through `ask`, with or without a track, and T3's own question box stays closed. The dialog setting still applies in the Claude app. A question to the user about where found work goes, or a go for moves across tracks, is answered only by the user.

## Rulings, facts and notes

- They save at once, with no review. The result gives one line for the reply, so the user sees what was saved.
- A ruling needs the user's own words, quoted whole. The thread's own choices are named as its picks in the body.
- **Undo.** The thread calls `undo` with the id, or `askerdo undo K-n` does it in a shell. A ruling is withdrawn, and one it had replaced comes back in force unless another has replaced that one since. A fact is withdrawn, and a note is taken off its record. Only what this thread saved can be undone, and only while nobody has built on it.

## Agents

An agent works on one task and keeps that task current: it ticks and adds steps, writes notes and may correct the title. It cannot close a task someone is on, ask the user, record a ruling or place work elsewhere. Those go in its final message to the thread that started it.

**Its brief.** An agent sent to a computer with AskerDo reads what its tasks hold and its role's rules from the board there:

|Agent|How it reads its brief|
|-|-|
|Codex, Antigravity|`task_brief` with the task ids and the role. It answers with the whole brief at once, and needs no right to AskerDo's folder, because the local server reads the board. With `record` and one id it reads that record whole|
|Claude, or an older AskerDo there|`askerdo task brief` in its shell. A long brief comes in pages in a Codex or Antigravity shell|

The assignment names the tool first and the command after it. The brief names `task_update` and `note` for keeping the task current, and the command for an agent without them.

**Its records.** The decisions and knowledge records for the files and commands it touches come as in [any other thread](rules.md#records).

**A brief that changed between two pages** still gives the page asked for, from the brief as it is now. The page says that the brief changed and which earlier pages to read again, if any. Time passing on a run is no change. A page past the end is refused. `--rules-page` and `--work-page` do the same.

## Handing off and found work

- `handoff_write` hands off or parks when the user asks, with no confirming press. The [handoff writer](../../lib/tracks-session.mjs) is the one Claude sessions use.
- `place` files work on the held track at once. Anywhere else the board asks the user, and their press creates it or not.

## Checks

- The [finish check](testing.md#the-finish-check) asks and answers questions in private T3 threads on a scratch board.
- [t3-tool-package.test.mjs](../../test/t3-tool-package.test.mjs) covers the packaged tool server.
