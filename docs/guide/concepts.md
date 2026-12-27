# Concepts

AskerDo keeps what Claude needs from you, and the work around it, on one board that every session and every PC reads. This page explains each part: what it is, why you would use it, and where you see it.

You can use AskerDo for questions alone. Workstreams, tracks and handoffs are there when work runs longer than one session.

![How the parts connect: a workstream with a track of tasks, a question gating one, handoffs, the session holding the track, the shelf, and what every session reads](img/concepts.png)

## Questions

A question is a decision Claude needs from you, put as one short ask with lettered answers, one marked as its pick. Q617 (live predictions or the bundled sample) asks `When live predictions come in, what should the CLI read by default?`, and its answers are the sample by default (`617a`, the pick), live on every run (`617b`) or live once a day (`617c`). The board numbers it, so it outlives the reply that asked it: you can answer it later, from another PC, or after the session has ended.

- **Blocking or not.** A blocking question stops some work until you answer; it shows in amber. One that is not blocking waits in blue while the session carries on with what it can.
- **Gates.** A question can gate tasks: a gated task is not ready until the question is answered (in the picture, T-579 waits on Q617).
- **Answering.** A token, the number and the letter: `617a`. Press a chip on the band or a tile on the card, type `/askerdo 617a`, or type `617a` in a message. [Daily use](daily-use.md#answering) lists every way.
- **Drop and snooze.** Drop a question that no longer matters, with a reason. Snooze one to a day or until something happens; it comes back then.
- **Local labels.** A session that has not used the board yet keeps its questions as `L1`, `L2`, answered `L1a`, and files them on the board once it does.

On screen: a row on the band, a card under the reply that asked, the Questions tab of the pane, the mark on the status line for questions from elsewhere, and the board page. The board's Needs you page lists every question open in the project, the blocking ones first:

![The board's Needs you page for tidewatch: Q617 blocks on you and holds T-579, and Q618 waits on you](img/board-needs-you.png)

The reference Claude reads for questions is [question-hub.md](../question-hub.md).

## Workstreams

A workstream (`WS-16 Tidewatch`) is a named body of work with outcomes in your own words (`o1 The dock crew reads the next tides in one command`). Tracks, tasks and questions belong to one. It can span several projects.

Each project also has an inbox workstream (`tidewatch: inbox`): a question asked outside any workstream lands there, so nothing is unfiled.

A workstream's own inbox holds its tasks on no track: work no plan reaches yet. Each one names its wake, the event that brings it back: a track ending, a task completing, a question answered, or a date. One filed with no wake comes back 14 days out, and so does your own `/askerdo track capture inbox <idea>`. Once its wake comes the task is due: it leads every kickoff on the project, and a session that closes a track or hands it off places its workstream's due tasks or wakes them again before its turn ends. A task woken twice in one stay in the inbox comes to you instead, as a question on the band: put it on a track, keep it in the inbox with a reason and a new wake, or drop it. Work that starts later goes on a parked track, which opens on its event, once you approve that place. Work only a later session can do (a check after a merge) waits on a track for the next session: it waits while the session that filed it holds the track and reads ready in the first kickoff of another; the inbox takes no such wake.

Work a session finds along the way goes on the track it holds at once: ahead of the tasks that should not finish without it, or, when none waits on it, first among the track's ready work, so it is taken before any other ready task. Placing it last on that track, or anywhere off it (another track, a parked track, another workstream, the inbox, a later session), is your call: the board asks you a question that says what the work is, what each answer does to it and why the session recommends one, and creates nothing until you press do it on this track, put it where asked, let's talk where it fits, or drop it (with no do it on this track when nothing on the session's track waits on the work); a question about work placed last also offers ready now, which files it first among the ready work, waiting on no other task, with the closing review after it. Your press creates the task with no model turn, and a track is not finished while such a question of its work is open. A track's goal describes what the track is doing, restated at each handoff, and is never a reason to put work off it or to call it finished. The handoff, the kickoff and the Tracks tab's **Found this arc** row list what an arc found and where each went, the unplaced first, so you see it at each gate.

Use a workstream when work has a goal bigger than one sitting. Small one-off work never needs one.

On the board, a workstream's page draws each track as a pill, joined by lines for the waits between them, and under the picture what needs you and the inbox:

![The board's page for WS-16 Tidewatch: TR-29, TR-31 and TR-30 as pills with their open, running, ready and done counts, a line marked 1 wait from TR-29 to TR-30, TR-32 parked below them, the legend, and panels for Needs you with Q617, Q618 and Q619, the parked TR-32, and the inbox with 1 due: T-593 due now that T-592 is done, T-594 waking Jan 1, and T-595 waking when TR-32 ends](../img/readme/board-workstream.png)

## Tracks and the ready set

A track (`TR-29 Units and the table`) is one line of work inside a workstream: its tasks, ordered by "depends on" edges, and its handoffs. It is the unit a session works on.

- **One session per track.** A session holds one track at a time, and a track has one holder (its lease). Parallel work inside a track is that session's agents; parallel sessions mean parallel tracks.
- **States.** A track is **active** while a session holds it, **waiting** when no session holds it and it has a handoff to resume from, **new** before anyone has held it, and **parked** when set aside with a reason. **Stalled** marks one with open tasks and no activity for three days.
- **A task's word.** A task is stored open, done or dropped; everything else the board works out from its runs (each go at it by a session or an agent), edges, gates and wakes, so nobody sets it. A task is **running** while a run on it is heard from, **unconfirmed** when its run has gone quiet for three minutes (as a task whose session's process ended reads until that session is reopened or you take it over), **waiting** while an edge, a gate or a wake holds it (it says what: `after T-577`, `after Q617`), and otherwise **ready**: ready to start; ready to continue when its last run handed on, failed or was taken over; ready to settle when its last run finished (its row reads "ready to settle: home-nodes finished, 2 steps open"), for the session holding the track to tick its steps and close it.
- **The ready set.** The ready tasks: what can start now, the open tasks whose dependencies are done and that no open question gates.
- **The critical path.** The longest chain of open tasks through the track; its length is the least work left.
- **Side tracks.** A track can splinter: a side track starts from a task, the parent parks, and the chain shows where you are (`TR-33 under TR-29`).

Use tracks so the next session never has to work out what comes next from prose: the order lives in the edges, and the ready set follows from them.

On screen: the track name on the status line, the held track's card on the Tracks tab and its picture on Home, and the track's page on the board:

![The board's page for TR-29: 8 open, 1 running, 3 ready, 4 waiting, the critical path T-577 to T-580 drawn as a white spine left to right, 4 done folded into a bead at its start, T-577 running with the session's train, T-581 and T-578 ready on lines that join the spine, T-579 above it, T-586 the review still to do as an outlined diamond on its own, the legend, and the line saying review T-585 covered T-575](img/board-track.png)

## Handoffs and kickoffs

A handoff (`TR-29.1`, the track's first) is a checkpoint a session writes before it lets the track go: the one next action (its focus), the state, where the conversation with you stood, what waits on you, and each repo to check (branch, commit, loose files). The steps left go onto the track as tasks, never as a list in the prose.

Writing a handoff releases the lease and ends the session's runs as handed on, so the track goes to the shelf and its tasks read ready to continue. When a session takes it with `/askerdo resume TR-29`, the board prints a kickoff, an index: the track and its chain, the focus, then its tasks by what they need (unconfirmed, to settle, to continue, ready to start, running) with counts and how long each has been ready, the critical path, the rest of the tasks in order, what waits on you, answers since, and the handoff's state. It gives nothing back in hand: the new session takes what it judges. That PC then checks the repos against the handoff and lists anything that moved.

![A new session after /askerdo resume TR-1 (the same track on a fresh demo board, which numbers it TR-1): the repo check, the kickoff with the track, its focus, where it stands and its tasks to settle, to continue and ready to start, and the status row naming the project and the held track](../img/readme/kickoff.png)

Use a handoff to move work between sessions without losing the thread: a new session, a fresh context, another PC.

On screen: the held track's card names its last handoff, and so does the card the track's name on the status line shows on hover:

![The track's hover card: TR-29 held here, its goal, 4 of 6 done, the task ready to start, the longest chain, Q617 blocking, and the last handoff's focus](../img/readme/hover-track.png)

The pane's Tracks tab lists each track ready to pick up with its focus and age; `/askerdo handoff` asks the session to write one now, and `/askerdo park "reason"` a parked one. Asking in plain words ("write your handoff now") works the same as `/askerdo handoff`, before the handoff window too.

## The shelf

The shelf is every track no session holds: waiting ones with their latest handoff, and parked ones with their reasons, oldest first.

On screen: the shelf count on the status line, the Ready to pick up and Parked sections of the Tracks tab, and `/askerdo resume` with nothing after it, which lists it.

## Review coverage

The board keeps which code each task finished with and which reviews read it, so a track shows what no review has looked at yet.

- **Commits link to tasks.** Every commit a session or its agents make is linked to its task: the task ids its subject line leads with first (`T-13: ...`, or `T-13, T-14: ...`; an id cited later in the message links nothing), else the tasks of the committing agent's run, else the task the session has in hand (the newest, marked as a guess, when it holds several). A commit no task owns counts as the project's own work. A handoff, a resume and `askerdo coverage --scan` also link commits made outside a session whose subjects lead with a task id; `askerdo commit move` relinks one by hand.
- **Code tasks.** A task is a code task once a linked commit changed counted source: tracked code and tests, never lockfiles, generated files, Markdown, plain text, anything under `docs/` or fixtures, or binaries. The `review.ignore` setting adds a project's own files.
- **Review tasks.** A task labelled `review` is a review station, whatever its name; a task made or laid out with a review scope gets the label. When it is done it covers every unreviewed code task on its track that finished before its first run started; `askerdo review covers` narrows the list. A list set by hand is all the review read, and work outside the list waits for the next review. One made with `--review-scope project` reads every code task in the project since the last project-wide review, and the commits no task owns. A code task that gains a commit after its review is unreviewed again: the review stays done, and the next review reads the new work.
- **Due.** Once a track's unreviewed code tasks reach the review size (`review.tasks`, 5), a review is due. Where reviews go is the session's judgment; a built-in rule line asks for one after each wave of parallel work, where work touched code another lane also touched, and once per round, after its last fixes and before a device test or release; the fixes for a review's own findings get no further review.
- **Depth.** `review.depth` is `light` by default: the due nudge, and nothing held. At `full`, a track finishes only once a review has read its finished code (`track finish --waive "<reason>"` goes ahead and records why). At `off`, nothing is counted or shown.

On screen: a line in the kickoff and the handoff; on the Tracks tab, the track's progress bar draws finished work dim green until a review covers it and bright green once one has, and every review task pink, done or open, with "N to review" beside the done count, a pink padlock on a finish that waits for a review, and the card's state reads **review due** in pink when one is due; the **In hand** grid on Home and the header's station rail draw the same colors and the padlock; in the picture on Home and on the board, each review station as a diamond, and a pressed track's strip says "Review due" with how many finished code tasks wait for one; a finished review leaves the picture, and the track's board page lists under it what the last one covered. `askerdo coverage TR-n` prints the same as text. The settings are in [Settings and rules](settings-and-rules.md#reviews).

## The depth meter

A session's context fills as it works. The depth meter watches it and has the session hand off at a clean point before quality drops.

- **The handoff window** (30 percent by default): the session starts looking for a point that cuts through nothing, finishes what is in flight, and hands off there.
- **The wrap line** (40 percent): the session starts nothing new and writes its handoff.

The session never picks the point on its own while you are in a conversation or a live look with it; it finishes with you first, or asks where to break. Agents have their own guard: a soft and a hard limit on their context (350k and 450k tokens by default), shown by the shield on the status line.

On screen: the **C** ring on the status line, sky blue, then amber in the window, then red past the wrap. Both lines are settings ([Settings and rules](settings-and-rules.md)). The reference Claude reads is [handoff-timing.md](../handoff-timing.md).

## Profiles and rule lines

A profile is a named set of settings and rule lines. It applies at a layer, and the narrowest layer that sets a value wins:

built-in < default < project < workstream < track < task

A session's settings come from the track it holds, else its project; its rules from the track, else the task of its newest open run, else its project.

- **Settings**: the depth meter's lines, the agent guard's limits, the reply options, the test rules.
- **Rule lines**: one sentence each, with a short slug, sent to the session (`for session`), to its agents (`for agents`), to the agents of one role (`for agents:review`: a subagent type, or a label on the task an agent is dispatched on), or both. They reach every prompt and every agent brief.

Use a profile when one project, workstream or track needs different rules: a stricter test rule on a release track, a later handoff window on a long design session.

On screen: the Settings tab, where each row's chip names the layer that sets it. [Settings and rules](settings-and-rules.md) covers every setting and how to set it at each layer.

## Knowledge and decision records

A knowledge record (`K-n`) is a fact rather than work, kept so the next session does not relearn it:

- **A gotcha**: something that trips you up, and how to avoid it. It may name the files it is about, as globs relative to the repo (`knowledge new --file 'src/db/**'`).
- **A decision**: a ruling you made, recorded the same turn you made it, with a title stating only what you chose, a restatement in its body and your words kept whole. It names what it governs: tasks, tracks, files, commands. Once you confirm the title as worded, tasks, briefs and notes carry that statement and its K-n, and your words stay in the record.

A decision once used is never rewritten in place: it gets a dated amendment, or a new record supersedes it. Another record in use can be rewritten, with the date on it and the old text in its history. A gotcha that stops being true can also be retired with no replacement (`knowledge retire K-n`): it stops being shown to sessions, keeps its history, and `knowledge reinstate` brings it back; a session does either without your press, since nothing is lost. A decision changes only by supersede or your Withdraw. A record you call noise, decision or knowledge alike, is deleted outright on your word (`knowledge delete K-n --words "..."`), leaving one activity line that quotes you and no new record; a session also deletes its own record that no other session has used. Only an override, your press on its request, fixes a bug's text (**Fix**), withdraws a ruling you never made or the records of an import that was undone (**Withdraw**, one press for the import's decisions and knowledge records alike), or scrubs a secret (**Scrub**).

Decisions act where they apply. When a session edits a file or runs a command a decision governs, a toast says "Decision K-12 applies" and the session is handed the ruling; nothing is blocked. A command counts by what it runs, the same way as a procedure's pointer (below). A call that matches several records draws one toast that counts them and names the file or command; past three, the session gets one block of their ids and titles instead of each ruling in full. Each kickoff lists the decisions in force for its track.

Facts act where they apply too. When a session edits a file a knowledge record's globs take, a toast says "Knowledge K-41 is about this file" and the session is pointed at the record by its title, once per record in a session; nothing is blocked. This is how a project's notes for one area of the code reach the session working there.

A glob points at edits unless it says otherwise: a leading marker names the calls that point instead, `(read) docs/index.md` for a file a session should read with the record in mind, `(search) **` for a rule every search in the project must keep, `(edit read) src/db/**` for both. A read matches its file; a search matches when the folder it covers (its path, narrowed by its glob) can hold a file the glob takes, and a `| text` part wants the search's pattern to hold that text. A shell command reads or searches too: `cat`, `head`, `tail`, `sed` and `Get-Content` read their files, `grep`, `rg` and `Select-String` search their paths, and a command whose paths do not parse (a variable, an unknown flag, input from a pipe) points at nothing. Each record still points once per session, whichever call reaches it first, so a session that reads a file a hundred times hears of the record once. It comes again after a compaction, not after a restart. The marker works on decisions and knowledge records alike; procedure cards point on edits and commands only. The `pointers.knowledge` setting turns it off ([Settings and rules](settings-and-rules.md)).

A glob takes the same file in every checkout of the repo: the session's own folder, another worktree, a second clone with the same origin. A shell command that writes a file counts as an edit of it where the command itself names the file: a redirection, a heredoc, `tee`, `sed -i`, `Set-Content`, `cp`, `mv`, or an inline script that writes to a plain path. A path held in a loop or built by a program points at nothing.

In T3, Codex and Antigravity threads are pointed at the same records ([how they reach a thread](../t3/rules.md#records)).

On screen: the toast, the board's record pages, and override requests on a card under the session's reply, with the request's act (**Withdraw**, **Fix** or **Scrub**) and **Keep**.

## Procedures

A procedure is a recurring operation written down once as exact steps: a release, a migration, adding a setting. Each lives in the repo it operates on, as `docs/procedures/<name>.md`, and the board keeps a card for it (`PR-n`) with its runs and the commit it was last verified at.

- **Pointers.** A procedure names its trigger words, commands and files. When a session runs a matching command or edits a matching file, a toast names the procedure and the session is pointed at its steps; nothing is blocked. A pointer fires on the command a session runs, never on a search or read that names it (a `grep docker` or a `cat` of a script), nor on text a command only carries, such as a heredoc's body. A card can also be marked for the live install alone, so a run against a sandbox store draws no pointer ([its frontmatter](../procedures/README.md#frontmatter)).
- **Staleness.** When a file the procedure references changes after its verified commit, the card is marked stale, and the pointer tells the session to check each step against the code.
- **Runs.** On a card whose one command is the whole run (`record: command` in its file, such as the test run), a command its trigger matched is recorded as a clean run when it exits 0; record every other run with `/askerdo proc ran release clean` (the verified commit moves to now). A run that left the steps is recorded with `/askerdo proc ran release deviated "what differed"` and its outcome in the same call: `--fixed <commit>` (the steps file is fixed in that commit), `--one-off "why"` (the steps stand) or `--filed T-n` (the work, filed as an open task, which holds the card's flag until it closes). A run that names no outcome is recorded as not said. The board files no task of its own, and after a one-off at a step that was a one-off last time it suggests changing the step.

Find one with `/askerdo proc <words>`; `/askerdo proc scan` reads the files again. The cards come from the main checkout, so a scan from a worktree says it read main. To prove cards written on a branch before the merge, `/askerdo proc scan --check` parses, judges and lints the files of the checkout it runs in, prints each file with its errors and warnings, writes nothing to the board and exits 1 when a file has errors. Lint skips paths git ignores, such as a build's output. The file shape is in [the procedures README](../procedures/README.md), the reference Claude reads.

## Related

- [Daily use](daily-use.md): the band, the status line, the pane and `/askerdo`.
- [Settings and rules](settings-and-rules.md): every setting and rule line by layer.
- [Onboarding](onboarding.md): converting a project's old workflow onto the board (rules, work in flight, rulings, facts, routines); its old folders leave the tree on your go.
- [CLI reference](cli.md): the verbs behind every part on this page.
- [Architecture](architecture.md): the board, the local server and the mod.
- The references Claude reads: [work-system.md](../work-system.md) for workstreams, tracks and handoffs, and [askerdo-quick.md](../askerdo-quick.md) for the short version.
