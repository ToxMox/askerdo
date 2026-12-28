# One thread, one place

The whole path from a T3 thread to the board. Where a table says "today", it means the code before this design, to say why. Three rules carry it:

1. **A track belongs to its T3 thread.** Nothing T3 does under the thread changes that.
2. **The local server of the PC the user sits at is the one place.** The panel, the reply cards, the band and every write go through it, and it reads the board all PCs share.
3. **The connection to T3 only adds what T3 knows.** Without it the track stays on screen and everything still saves.

The [finish check](testing.md#the-finish-check) checks it on scratch boards, and exits 1 while a fault is left.

## The whole path

```text
 PC A, hosts the thread                                     PC B, has the same thread open
 +--------------------------------------------+             +-----------------------------+
 | T3 thread  (its id is the owner)           |<-- T3's own |  T3 window with the panel   |
 |   provider session: Claude, Codex, ...     |    link: ---|    |  ^                     |
 |     plugin, tools, shell                   |    messages |    v  |                     |
 |        |                                   |    and rows |  local server B             |
 |        v                                   |             |    |                        |
 |   local server A  <--- panel, cards, band  |             +----|------------------------+
 |        |  ^                                |                  |
 |        |  +--- T3 reader (what T3 shows)   |                  |
 +--------|-----------------------------------+                  |
          v                                                      v
        +----------------------------------------------------------+
        |  the board: tracks, tasks, questions, runs, handoffs      |
        +----------------------------------------------------------+
```

|Part|The one thing it is for|What it must know|
|-|-|-|
|T3 thread|Says who owns the work|Its own id|
|Provider session|Does the work|Nothing about ownership. T3 puts the thread id in its processes|
|Plugin and AskerDo tools|The thread's way to ask and to save|The thread id, to pass on|
|Command line|The same writes from a shell|The thread id, to pass on|
|Local server|Answers for every thread open on this PC: which track, which questions, what the panel shows|The board, and the thread id a caller or panel gives|
|T3 reader, run by the AskerDo connector|Reports what only T3 knows: the current session, folder, whether the thread is busy, its agents, typed answers|The thread id and its access to T3|
|Panel, cards, band|Draw what the local server says and send presses to it|The thread on screen|
|Board|The truth|Every PC's device, and who holds what|
|Agent on this PC|Does one task|Its own thread id. Its run belongs to the owner's track|
|Agent on another PC|The same, through that PC's local server|The same|

### When T3 changes something

|What happens|Local server, board, tools|T3 reader|What the user sees|
|-|-|-|-|
|New provider session, by a message, compaction or `/clear`|Nothing changes|Follows the new session in place|Nothing|
|Provider switch|Nothing changes. The new provider gets the same tools|Follows in place|Nothing|
|New folder or worktree|Nothing changes|Reads the new folder|Checks and branch are for the new folder|
|T3 restarts or updates|Nothing changes|Stops, then starts again|The track stays, marked "last seen" until T3 answers|
|AskerDo updates|The local server restarts and reads the board again|Starts again|The last known track, with the mark, for some seconds|
|The board is away|Reads come from the PC's copy. A write says plainly that nothing was saved|Keeps running|The last known track with the mark|
|Panel closed or on another view|Nothing changes|Nothing changes|Cards still draw in the replies|
|Opened on a second device|See [the same thread on another PC](#the-same-thread-on-another-pc)|Runs only where the thread runs|The same track|

A Claude subagent dies with its session. A T3 agent is a thread of its own. So a run records where its agent lives, and a new session ends only the runs of subagents that lived in the old one. The id of a T3 agent's run is made from the track, the owner and the dispatch, so a renewed lease keeps it.

A thread that another thread started (`t3_thread_launch`, `create_threads`) is no agent. Its tasks are its own session's runs, so there is one run per task whoever looks at it. [lib/t3-started.mjs](../../lib/t3-started.mjs) in the local server of the PC that runs the thread opens them once, at the thread's first message, when the title or the message leads with task ids. The plugin asks it for Claude, the rules hook for Codex and Antigravity. A run of the thread that started it goes over, any other run stands and the thread is told. While the thread works its runs are renewed every minute, and they end as handed on once T3 has it archived, settled or deleted. An agent sent from another PC has the same kind of id. T3's record tells it apart by `delegatedFrom`, and its run stays with its owner.

T3's usual answer covers only a thread's recent turns, and leaves out a finished agent of an older one. For an agent it still follows, the reader then asks T3 by the agent's own id, and after a restart it asks once for the thread's whole list. So the end of a T3 agent always ends its run, also when it came while the reader was away. A list T3 does not hand over is named in the local server's log, and the reader asks again after a minute, then less and less often.

## Who the thread is

**The owner id is `t3-` followed by the T3 thread id, exactly as T3 gives it.** One pure function, `ownerOf(threadId)` in a new `lib/t3-owner.mjs`, makes it everywhere. The board address, environment, folder, project, provider and provider session are not in it, because none of them says who the thread is.

|Place|Where the thread id comes from|
|-|-|
|A shell, any provider|`T3CODE_THREAD_ID`, which T3 sets for every process of the thread|
|The Claude mod and Claude's hooks|the same variable|
|Codex and Antigravity hooks|the same variable, and without it the reader whose thread matches the provider's session id|
|A project tool|the variable in the tool's own process. A provider that does not pass it gets the current advice to use the shell|
|The T3 reader|the T3 thread it reads|
|An agent on another PC|`T3CODE_THREAD_ID` on that PC, by the same rule|
|A delegate (`thread:delegated-task:...`) or an agent on a linked PC|no owner. `ownerOf` answers null for a delegate, and both keep their own names for their own task runs|
|Claude outside T3|unchanged, its own session id|

An owner id must never read as `t3-worker-...`, the name of a T3 agent's run. One exported pattern covers the new form and the old hash and excludes that prefix.

### How a thread proves it is that thread

- **The variable is the proof.** T3 sets it in the thread's own processes. This is the trust Claude's session id has today.
- **A command naming another session is refused.** Today that works only in Claude's shell. A Codex or Antigravity shell can name any session, and this closes that gap.
- **The mod refuses a command that sets or clears the variable**, as it does for `CLAUDE_CODE_SESSION_ID`.
- **The board refuses everyone but the holder.** Its lease check does not change.

### A Claude or Codex started inside the thread's shell

It inherits `T3CODE_THREAD_ID` and is still a session of its own. It uses AskerDo as itself and never holds, answers or ends anything as the thread.

- **Claude.** T3 clears `CLAUDE_CODE_CHILD_SESSION` and names itself in `CLAUDE_CODE_ENTRYPOINT` before it starts its own Claude, so the mark of a nested session, or another entry point, gives the thread id up at session start (`leaveThread` in [the mod](../../hooks/mod/index.ts)). A Claude started without the plugin is not told apart.
- **Codex.** Its own session file says who started it: `exec` or `cli` is a person or a script ([`ownEnv`](../../lib/t3-owner-move.mjs)). Its AskerDo tools cannot tell, so they save nothing and name the shell command. A `codex exec --ephemeral`, which writes no file, is not told apart.
- **Antigravity.** No sign is known yet.

This stops mistakes, not a program running as the user that sets out to lie. Neither does today's design.

## What ends a connection

A connection ends today for these reasons. Only the first four remain.

|Today|After|
|-|-|
|Another thread took the track|**Ends.** The panel names the track and who took it|
|The track was finished, dropped, handed off or parked|**Ends** for the track. The thread keeps its project's page|
|The user disconnects, or turns connecting off|**Ends**|
|Access was withdrawn in T3|**Ends** the T3 reader. The track stays on screen, marked|
|New provider session or provider (`changedChat`, `verify()` in `companion.mjs`)|Followed in place|
|New project or folder (`changedChat`)|Followed in place|
|T3 or the board does not answer|The mark. The reader tries again|
|The same thread holds a newer lease, or an assignment changed|Read again|
|Pickup thread changed, no such leg, provider is changing (`companion.mjs`, `host.mjs`)|Wait and read again|
|A failed pass for any other reason (`companion.mjs`)|Logged, tried again|
|The project page's own ends, on any change (`openProject` in `project-connection.mjs`)|Gone with the separate mode|
|T3 read access ran out while the PC slept (`board-session.mjs`)|A new one is taken|
|An older T3, AskerDo or board (`blocked`, `native-board.mjs`)|The mark, with what to update|
|The thread is archived or deleted|The reader rests. The track stays with the thread until it is handed on|

### What `verify()` guards today, and what guards it after

`verify()` compares every field of what it saw first, so any change reads as a different thread. That guards real things, and each keeps a guard of its own.

|Case|Guard after|
|-|-|
|Another thread's rows are read|The thread id, checked on every read|
|A delegate, fork or side thread acts as the owner|`ownerOf` gives a delegate no owner. A fork has its own thread id|
|T3's rows are ambiguous in the middle of a switch|The reader reports nothing until exactly one leg of this thread is current|
|A press lands on a question that changed|The board compares the version the user saw with the one it holds|
|A press lands after another thread took the track|The board's lease check on every write|
|The finish check reviews a different turn|It keeps its exact pin on one request and turn, and is cancelled for that one only|
|An agent's brief or guard belongs to the earlier session|The reader builds it again for the current one|
|Access to T3 was withdrawn|The grant itself. It stays 15 minutes long, renewed, listed in T3 and pinned to the running T3|

## One place to read and write

**One rule for what belongs to a thread:** the track its owner id holds, every question on that track, and every question the owner id asked. The local server answers it once, as `threadView(owner)`. The panel, the reply cards, the band and the rules given to the provider all read that answer, whether the panel is open, closed or on another view.

Today three reads decide it. A track's questions come from the reader, the project's from a second page that is only read while the panel is open, and the plugin files under Claude's own session. That is why a question lost its track and its card never drew.

**The last known state.** The local server writes one small file per thread: track, progress, questions, agents, context figure and the time. It never expires. The panel shows it at once and refreshes it. If it is older than 30 seconds it gets a quiet "last seen" mark. This replaces the 30 second view files, the three minute "Restarting" window and the ended notes.

### What the panel reads and sends

`lib/t3-thread.mjs` in the local server. The panel reads `~/.askerdo/t3/panel.json` through the T3 of the PC it runs on: `{ v, port, key, until }`. The key is new every minute and the one before it opens for one more, so a key in use never fails at a renewal and a copied one is worth two minutes at most. Every route checks it. The panel then sends `POST http://127.0.0.1:<port>/t3/<route>` with `Authorization: Bearer <key>`, `Content-Type: application/json` and a JSON body. Past `until`, on a 403 and on no answer, the panel reads the file again and sends once more, which the user never sees. The reply is `{ ok, result }`, or `{ ok:false, error }`. A 409 with `data.v` means that the panel and AskerDo are of different versions.

Every body has `v: 1`, `thread` (T3's thread id) and `environment` (the T3 environment the thread runs in). For a thread of another PC a body may add `far`, what only the window can know: `{ reach, t3 }`, where `reach` is false while this T3 has no connection to that PC, and `t3` is `t3.at` in that PC's last known state file, or null when it has none.

|Route|Body adds|Result|
|-|-|-|
|`read`|`cards`: the ids of the questions the thread's replies tell|The thread view below|
|`answer`, `change`|`question`, `version`, `pick` and/or `note`|`status`: `saved`, `already`, `taken` (with `stands`), `changed`, `refused` (with `why`). `posts` is true for the one PC whose press was saved, with `post`|
|`snooze`|`question`, `version`, one of `until`, `wakeOn`, `note`. `next` beside a `note`: it wakes when another thread or session takes the question's track|`saved`, `changed`, `refused`|
|`drop`|`question`, `version`, `note` if any|the same|
|`undo`|`question` and `version` (snoozed or dropped), or `record` (a ruling this thread saved)|the same|
|`finish`|`track`, `version`, `outcome`|`saved`, `changed`, `refused`, or `ask-thread` on another PC|
|`handoff`, `park`|`track`, `version`, `leave`: `focus`, `state`, `whereWeWere`, and `reason` to park|the same|
|`pickup`|`track`, `leave` with `how` when the thread holds a track, and `reopen: true` to open a finished track again|the same, or `choice` with `holds`. `saved` brings `start`, the text to post, except for a track opened again|
|`told`|`id`, `step`: `start`, `sent` or `unsent`|`yours` is true for the one window that may post it, and the claim outlives a restart. False also when the answer was changed elsewhere meanwhile, or the thread has heard it from the board, which drops the message|
|`waiting`|nothing; `thread` may be empty|Every thread this PC has seen with a saved answer T3 does not have: `{ threads: [{ thread, environment, posts }] }`, `posts` the ids to claim with `told`|
|`build`|nothing; `thread` may be empty|The [window this PC makes](auto-build.md#what-you-see) for a new T3: `{ making: { t3, step } }`, or nothing while no build is at work|
|`project`|`fresh`, and `folder` as T3 shows it, kept for a thread no reader has told of yet|Free tracks, other questions (answered with `answer`) and what waits on the user|
|`decide`|`ticket` and `confirmed` from a row of `project`|`saved` or `refresh`|
|`health`|`again`|What is wrong with this PC's T3 setup|

Each press also answers with `view`, the thread as it is after it. `ask-thread` means that only the thread's own PC does this, so the panel posts the request as the user's message.

|Thread view|What it holds|
|-|-|
|`live`, `at.board`, `at.t3`, `now`|Whether the board answered, and when each part was last known. Older than 30 seconds: the "last seen" mark|
|`board`|`ready`, `away` or `none`|
|`host`|`here`, `pc`. `known: false`: that PC is on no board this one knows, so read its state file|
|`notice`|The one thing in the way, or nothing: `is` and `says`, the words to show, which name what the user can do. See [the same thread on another PC](#the-same-thread-on-another-pc)|
|`track`|`id`, `name`, `goal`, `done`, `total`, `ready`, `map`, `facts`, `version`, `since`, `workstream`, `workstreamName`, `path`, or null|
|`over`|Why the last track is no longer the thread's: `reason` (`taken`, `finished`, `dropped`, `handed`, `released`), `track`, `name`, `by`, and `parked` for a track set aside. Goes with the next track|
|`working`|Tasks being worked on: `id`, `name`, `state`, `who` (`by`: `thread`, `agent` or `other`, with `job`, `pc`, `since`, `heard`)|
|`questions`|Every open one on the track or asked by the thread: `id`, `version`, `kind`, `blocking`, `ask`, `options`, `pick`, `detail` and `path`|
|`asleep`|Snoozed ones, with `kind`, `ask` and `wakes`|
|`answers`|Answered ones, newest first: `chosen`, `option`, `note`, `at`, `amended`, `how` (`typed`, `pressed` or `recorded`). Every question the replies tell stays here, on a track or not, and after the track went|
|`dropped`|Dropped ones the replies tell. `takenBack` (`reason`, `at`, `stands`) marks one its own thread took back|
|`typed`|One receipt for each answer typed in a message: `message`, `question`, `pick`, `state`, and `name`, `why` or `stands`|
|`saved`|Rulings, facts and notes the thread saved: `id`, `kind`, `title`, `at`, `state`, and a note longer than its title whole in `text`|
|`agents`, `handoffs`|The thread's agents, ended ones for an hour. The track's last ten handoffs, newest first|
|`t3`|What the reader last said: `folder`, `provider`, `busy`, `agents`, `away` (the runs on other PCs that T3 does not follow, an ended one for an hour), `context`, with its own time|
|`reader`|How this PC's T3 reader stands for the thread: `state` (`paired`, `connecting`, `blocked`, `off`, `ended`, `none`, or `elsewhere` for a thread of another PC) and `says`, the reason in words|
|`post`|Messages T3 does not have yet: saved answers, and the end of an agent's work on another PC that T3 does not bring (`start`, the words, with `key` and `agent`). T3's own word on that work drops the message. Claim one with `told` before posting it, and give T3 its `id` as the command id: T3 takes a repeated send under one id as one message. One a window claimed and never ended is back here after a minute|

A question is in one of `questions`, `asleep`, `answers` and `dropped`, whoever answered it and wherever. `elsewhere: true` marks one the replies tell that another thread now has, so no count includes it. A press on an answered question saves nothing and posts nothing: it returns `taken` with the answer that stands.

The last known state is `~/.askerdo/t3/threads/<SHA-256 of the thread id, in hex>.json`: `{ v, thread, board: { at, part }, t3: { at, ... }, over, post, notices }`, where `part` holds the board's rows above and `notices` names the agent ends already seen. A panel on another PC reads the one of the thread's own PC through T3 for `t3`, and never sends its `post`.

### One set of tools

The plugin's tools (`ask`, `answer`, `decide`, `note`, `fact`, `place`, `task_update`, `handoff_write` and the rest) move to a shared `lib/board-tools.mjs`. Claude gets them from the plugin. Codex and Antigravity get the same ones from a small tool server that hands each call to the local server. Both save at once and answer with the result. T3 gives a Codex tool process the thread id once the entry names it in `env_vars`, which the setup writes. Antigravity hands on its whole environment. Where a provider does not, the tool names the same command for the shell.

Today the `askerdo_*` project tools only check a request. The reader finds the call in T3's rows later and carries it out, so nothing saves while it is away. They go, and so do the two versions of the rules that name them. `askerdo_style`, `askerdo_checkpoint` and `askerdo_continuity` stay, because they save nothing to the board.

A wrong or missing detail costs a call only that detail: the tool fixes it or leaves it out, saves the rest and names what changed. A call that does not say what it is for saves nothing, such as a question with no words. The other time a thread cannot save is when the board itself cannot be reached. Then the tool says that nothing was saved.

## A question is asked once

A Codex thread filed an AskerDo card and also opened T3's own question box with the same question. The rules allow both and never say to use one.

- **Where.** With AskerDo in the thread, every question goes through `ask`, with or without a track. T3's box is for threads without a board. The card survives a restart, reaches every device and stays on the board. The box does none of that.
- **A blocking question** is asked with `blocking`. The thread finishes what does not depend on it and ends its turn. The answer arrives as the next message and starts the next turn. Nothing is held open meanwhile, so a restart loses nothing.
- **The other surface.** T3's box stays closed. The dialog setting still applies in the Claude app.
- **If both exist anyway**, the panel shows the AskerDo card and folds it under T3's box while that is open.
  - **A press on the card** saves on the board and goes into T3's box as its answer, naming the question. No separate message is sent, so the thread hears one answer.
  - **An answer in the box** reaches the thread as usual, and the thread records it on the question with `answer`. The card says "answered in T3's box". If the turn ends without a record, the card opens again.
  - **They are never matched by their wording.** A guess could save an answer the user did not give.

No new refusal is added for this. It is one line in the rules and one in the `ask` tool.

## The same thread on another PC

Both PCs have AskerDo and joined the same board. B's T3 opens a thread that runs on A.

**B asks the board, not A.** B's panel gives its own local server the thread id from T3. The server makes the owner id and asks the board which track, tasks, questions, runs and handoffs belong to it. That needs no project folder on B and no channel between the PCs. Each PC tells the board which T3 it runs, so B can name the PC the thread is on. B never starts a T3 reader for A's thread: its connector refuses, names the PC that runs the thread and starts nothing.

**A press on B** is saved by B's local server. The board accepts the first answer to a question and refuses a second, so two presses save once. The PC whose press was saved then posts the message through its T3 window, as T3 posts any message. The loser shows the answer that stands. If B closes in between, B posts it when it is next open. A turn on A also hears the answer from the board. The board keeps one mark that says which of the two tells it (`answerTold`): A leaves the answer to B's message for a minute, and for good once B says that T3 has it. With no word from B in that minute, or once B gave the message back, A tells it, and B posts nothing when it opens again. On a board without the mark, A tells every answer it reads, as well as the message.

**An answer given outside T3** (a terminal, a Claude session, another thread) waits in the same way for the thread that holds the question's track, or that asked it. Any window with the panel open asks `waiting` every five seconds and posts it to a thread at rest, whichever thread the window shows and hidden or not, which starts the turn. A thread at work reads it from the board at its next step, and the mark above keeps it to one telling. On a board without the mark it stays with the inbox.

|Not on the board|Where B gets it|
|-|-|
|The replies, and whether the thread is busy|T3's own rows, which B's T3 has for the thread it shows|
|Live state of T3 agents|The same rows, with the board's run for the task. Where T3 says an agent is over, the panel shows it as over, whatever the board's run says|
|Claude's own subagents|T3's rows where it lists them, else the board's run and when it was last heard|
|Context figure|A's last known state file, read through T3's file access to A. It has its own time|
|Handoffs|The board has the text. A press that hands off or parks sends the request to the thread, and A does it|
|Branch, commit and uncommitted files|Only A can check them. B shows A's last result and never checks a folder of its own|
|Settings for one PC|B shows its own|

|Case|What happens|
|-|-|
|**The PCs are on different boards**|`notice` is `apart`: it says how to join the two. The panel may show the last known state from A's file, read only. The user answers by typing the letter|
|**B has no AskerDo**|As a phone today: the question and its answers are in the reply, and a typed letter answers it|
|**A's AskerDo is off, its T3 runs**|`reader-away`: a press saves and reaches the thread. A typed letter may not be saved|
|**A is off, the board is elsewhere**|`pc-away`: B shows the track and questions from the board. A press saves. The message waits on B, through a restart, until T3 reaches A|
|**A is off and hosts the board**|`board-away`: B shows its copy, marked. A press says that nothing was saved|
|**B's AskerDo or the board is older**|`update`, when the two cannot talk: it names the PC to update|
|**B is on no board**|`no-board`: it says how to join|
|**The thread itself moves to B**|The same thread id has the same owner. A new id is a new thread and takes the track by handoff|

**How B proves it may answer.** Four things have to be true, and none of them is the thread id:

1. **The board knows B.** The user joined B to the board, which gave it a device key. Every read and write carries it, and the user can revoke it.
2. **The panel is on B.** B's local server listens on B alone. It serves only T3's own window that shows a secret from a file in the user's folder, read through B's own T3. A device paired to B's T3 can read that file and reach B's ports through T3's tunnel, which is as far as T3 lets it act as the user on B. The key it reads ends within two minutes.
3. **It is recorded as the user's press on B.** It never acts as the thread, so it cannot take a task or let go of a track.
4. **T3 let B in.** The message reaches the thread only through the link the user made between the two T3s.

Knowing a thread id opens nothing. Another machine on the network has no board key, cannot reach B's local server and has no T3 link. A device the user joined is trusted as the user, as on the board's web pages today. The board on a home network carries its traffic unencrypted, which the user accepted earlier and this does not change.

`integration/t3/ui/two-machines-routes.mjs` proves B's half against two private T3 servers and no window, and `two-machines-replay.mjs` the whole of it as a person sees it.

## How today's holders move over

`moveOver` in `lib/t3-owner-move.mjs` moves a thread's own earlier names to its owner id. `settle` beside it runs the move once per process: at a thread's first command, at its plugin's first call and before its connection starts. The reader also runs `moveOver` when it claims a track.

1. **Find the earlier names.** They are the bare thread id, the hash name and session id saved for that thread in `t3-chats.json`, the hash the reader can compute, and the provider session id in the same process (`CLAUDE_CODE_SESSION_ID`, `CODEX_THREAD_ID`). No name is guessed from a track's folder or title.
2. **Move its tasks in hand**, with `taskUpdate`, take over and `continues`.
3. **Move its agents' open runs**, by ending each under the old name and opening it under the new one with the same agent, job and tasks.
4. **Move the track last**, with `resumeTrack`, take over and `continues`, which keeps the time it was first held.

The order makes an interrupted move safe: the old name still holds the track, so the next run starts again and skips what has moved. If two earlier names hold two tracks, the track of the name in use moves. The other stays where it is, and the thread is told its number once. Agent runs (`t3-worker-...`) follow the track through the reader's own reopening.

A thread this PC has no record of moves at its first command there. A track whose thread is gone stays as it is and is handed on as today.

## What stays, and why

- **The board's lease.** One holder, checked on every write. It was right in every case the replays ran.
- **The local server and its copy of the board.** It already serves the band and starts with the PC. Everything new sits behind it, not beside it.
- **T3 access.** The native program checks T3's publisher and process, and takes a 15 minute read grant that the user can see and revoke. No Rust change is needed: the reader always starts in the existing `project` mode.
- **One reader per thread.** A failure stops at one thread.
- **The secret and origin checks** on the panel's connection. They move with the server they protect.
- **The finish check, the agents' briefs and guards, and typed answers.** They need T3's rows, so they stay in the reader.
- **Who wrote a message.** T3 hands Claude every message alike, and some of an agent's or T3's own carry no note saying so. T3's record of the message does say who wrote it, so the reader tells the local server which ones the user typed, as digests and never their words, and the plugin asks there (`op: typed` in [t3-tools.mjs](../../lib/t3-tools.mjs)). A message the panel sends for a press is not a typed one. With no reader, no message counts as the user's.
- **A clear ruling saves itself, a hedged one does not.** The hedged one becomes a question.
- **The desk's `QuestionCard` and its place in the reply.** All other cards become this one.

## Mixed versions

|Older part|What happens meanwhile|
|-|-|
|Board server of the same protocol|Works. The thread uses verbs it already has, and a run without a home is treated as today|
|Panel, with a new plugin|It looks for the old name, so it shows "Another session holds" for a moved track. Commands work and nothing is lost|
|Plugin, with a new panel|The panel finds no thread view in the local server and says that AskerDo needs its update|
|The PC that runs the thread|Its threads keep their old names and tracks until it updates. No PC moves another PC's threads. B shows no track for them and says to update AskerDo there (`apart` or `reader-away`). The thread's next command after the update moves its track, and B shows it and can answer|
|The PC that shows the thread|It writes no `panel.json`, so its panel says that AskerDo needs its update. Its own commands show and answer the question|
|A board of an earlier protocol|`update`: B names the board to update, and a press says that nothing was saved|

So each PC gets the plugin and the panel together, the plugin first.

## Risks

- **The local server does more.** Every thread's panel reads from it. It serves from its copy, loads the T3 code only when a T3 thread asks, and only for that thread.
- **The panel and the plugin have to agree.** The routes carry a version, and a panel that meets an older one says so.
- **A tool process without the thread id.** Codex and Antigravity both pass it, checked in a private T3. A tool process without it names the shell command.
- **B's T3 reading a file of its own while it shows A's thread** is read in T3's code but not shown by a run yet. If it fails, B's own project list gives the way in.
- **Local state under the old name**, such as answer cursors and drafts, would start empty. What this PC keeps for a hold (answer cursors, told marks, asks, drafts, sleeping questions) stays under the name and sequence the hold began with, which the board gives as `leaseStart`, so a move leaves it in place. The inbox, queued answers and the plugin's own store move by name. A lost answer cursor could repeat or skip an answer, so that one is tested.
- **Cards of the old tools in earlier replies** become plain tool rows.
