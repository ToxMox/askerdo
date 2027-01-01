# Daily use

This page is what you see and press while you work: the band above the prompt, its status line, the AskerDo pane, the question card, and the `/askerdo` command. It covers the Claude desktop app first, then the terminal in a short section at the end.

If a word here is new (track, shelf, handoff), [Concepts](concepts.md) says what each part is for.

## The band

The band sits above the prompt box. It shows what waits on you in this session and, on its last row, the status line.

![The band: question Q617, blocking, with its kind, its answer chips and its age, over the status line with the project, two agents running, the held track and the task in hand](img/band.png)

From the top, a band can hold:

| Row | What it says | What a press does |
|-|-|-|
| A question | One open question this session asked: the mark (amber when it blocks work, blue when it does not), its id in bold, its name, one chip per option with the recommended one starred, and its age. | A chip turns the row into its strip: the question's id, the chip lit with its option, **Answer now**, **Queue answer**, **Cancel** (**Unqueue** when the question is queued) and **Note**, which adds a note sent with the answer. **Answer now** records the answer; no model turn starts, and the row goes. With **Answer presses** at `once` ([Settings](settings-and-rules.md)), the chip records at once. |
| The count line | With two or more of this session's questions open, one line instead: `3 open`, and `1 blocking` in amber when any block. | Opens the pane on Questions. |
| Updates waiting | Answers and board news this session has not heard yet. One reads as what happened, who sent it and the record with its name, such as `A note from a session on PC-2: T-12 Fix the row`; several read as a count, `3 updates waiting`, and the row's card lists each with its words. The **Start a turn with it** chip (**Start a turn with all 3** for several) ends the row; on a narrow pane it sits on the line under the words. | The chip starts one turn that hands them to this session. Nothing starts a turn by itself; a prompt you type also carries them. |
| Answers queued | `2 answers queued` in amber, with **Send**: answers you queued on a card or the band, kept on this PC and off the board ([Queued answers](#queued-answers)). | **Send** records them all and delivers them together. |
| Board offline | `board offline (drawn from this PC's last copy)` in amber, with the board's reason, on one line cut at the band's width. Its hover card holds every word, the fix and the command. | A press does what the Health chip's does: copies the fix's command, runs it when it runs on this PC, else opens Home. See [Troubleshooting](troubleshooting.md#the-board-is-offline). |

Each row comes and goes on its own, so the band usually holds one or two of them over the status line. The band holds questions and what blocks them only: the calls only you can close wait on [Home](#home), and a problem with AskerDo on this PC is the status line's amber **Health** chip.

An answer you gave on the board, waiting for the session that asked, with the chip that starts a turn carrying it:

![The band with an answer waiting and the chip that starts a turn with it, over the status line](img/band-waiting.png)

Hover a row or a chip for a card that says what it is and what pressing it does. A question's row gives its kind, what waits on it, the whole ask, and what its kind puts first (a choice, why the pick); a chip gives its option, what happens, the catch, and the token a press records:

![The hover card of the Q617 row on the band: Choice, work stops until you answer, the ask, Why my pick, and asked 42m ago](img/hover-question-row.png)

![The hover card of Q617's starred chip: option a with what happens, its catch in amber, and My pick. Press to answer or queue 617a](img/hover-answer-chip.png)

With several questions, the band shows the count line instead of a row per question. With nothing waiting, only the status line is left:

![Two bands: the count line 3 open and 1 blocking over the status line, and a band with only the status line](img/band-count.png)

## The status line

The status line is the band's last row. The left group is about this session's context and your account; the right group is about the work this session holds. As the row narrows, the project's name goes first, whole, then the other words (the task name, then the track name, then the labels), so the pictures stay.

| Part | What it shows | Press |
|-|-|-|
| The mark | The AskerDo mark. Plain when nothing waits outside this session; blue with a count when questions from other tracks wait on you; amber when one of them blocks. Its card opens with the session's project, as the app names it after the folder the session works in, and that folder's full path; in a git worktree the project is the main checkout's, marked worktree, and the path the worktree's own. | Opens the pane on Home. |
| **C** ring | How full this session's context is. Sky blue below the handoff window (30 percent by default), amber from there to the wrap line (40 percent), red past the wrap line or at 450k tokens. Ticks mark the two lines. | None. |
| **5** ring | Your five-hour usage limit: amber from 85 percent, red at 100. Hidden on accounts without a five-hour limit. | Opens your usage page on claude.ai. |
| **W** ring | Your weekly limit, same colours. Blank and grey until the session's first reply reads it. | Opens your usage page on claude.ai. |
| Project | The session's project name, dim, beside the agents' count. The first thing to go when the row is short of room. | None. |
| Agents | The number of agents and background tasks (shells, monitors, workflows) this session has running. Hover for a card naming each kind ("2 agents, 1 shell"), with a row per agent (its job, model, time, tool calls, current tool, and how deep its context is against the guard's 450k limit) and per background task (its description, kind and time). | Opens Home with Agents and Background unfolded. |
| Shield | The agent depth guard: green when on, an outline when off, amber when a guard notice is unread. | Turns the guard on or off for this project, the same as `/askerdo guard`. |
| Track | The track this session holds, with a chain icon when it is a side track. | Opens the track's page on the board. |
| Task | The newest task this session has in hand (its own open run), with `+2` when it holds more. Empty after a resume until the session takes a task, since a resume gives none back. | Opens the task's page on the board. |
| Shelf | How many tracks wait on the shelf for a session; a grey `0` when none. | Opens the pane on Tracks. |
| Health | Only while AskerDo on this PC needs a fix: an amber monitor naming what is wrong (`local server`, `board join`, `tray`). Hover for the problem and its fix. | **Start**, **Restart** or **Run** runs the fix here; **Copy** copies a command to run on another PC; a fix only you can make, such as starting a new session, opens Home, where the problem's row and card are. |

Hover a part of the status line for its card. The C ring's card gives how much of the context is used and where the handoff window, the wrap line and the hard limit sit; the W ring's gives the weekly window and when it resets:

![The C ring's hover card: 11% of this session's context used (110k), the handoff window from 30%, the wrap mark at 40% and the hard limit at 450k](img/hover-context-ring.png)

![The W ring's hover card: 32% of the weekly window used, when it resets, and a press opens the usage page on claude.ai](img/hover-week-ring.png)

The C ring is the depth meter. [Concepts](concepts.md#the-depth-meter) says what the two lines mean, and [Settings and rules](settings-and-rules.md) how to move them.

## The AskerDo pane

The pane opens beside the conversation. Open it from the band (the mark, the count line, the shelf count) or with `/askerdo home`, `/askerdo activity`, `/askerdo questions`, `/askerdo pane` or `/askerdo guide`. Its top is one drawn header on every tab, on the band colour when one is set ([Settings and rules](settings-and-rules.md)) and on the AskerDo mark's gradient otherwise. The banner carries the live mark, at the height of the project's name beside it, with the project's git branch and folder (the app's own title on its Latest channel names only the plugin); under them, from the card's left edge, the track this session holds and its task, then the track's station rail: green stations for the tasks done and hollow ones for the tasks to go, each count on a soft plate in the middle of its stretch (the green plate reads **N reviewed**: the done work with no review owed, a review covering it or no code to read, and the finished reviews), review tasks as pink stations, the done tasks awaiting a review as one dim green bead and the tasks in hand as one sky bead ringed as the current station, each bead with its count, the four adding up to the track and the reviewed plate and the dim green bead to In hand's done count (on a long track a station stands for 2, 5, 10, 20, 50 or 100 tasks, the same on both stretches; when the track's finish waits on a review its last station to go is a small pink padlock, at every width, and with none left to go the padlock ends the rail), and the context and usage rings, the agent guard and a **board** link. Under it a tab row holds the six tabs, **Home**, **Activity**, **Questions**, **Tracks** (the band's track rail, mirrored), **Settings** and **Guide**, each an icon over its name, the open one filled; the Questions badge counts the questions waiting here (amber when one blocks), the Activity badge the agents running and the Tracks badge the tracks on the shelf. As the pane narrows, the rail's words go first, leaving its figures on their plates, then the folder is cut and goes, a worktree's tag goes and the project's name is cut, the rings lose their figures, the rail shortens, a bypass keeps its time left, a warning keeps its icon, the tab row drops its words and, below 300 px, the board link moves into the tab row as a seventh button; where the rail would leave only its done fraction beside the rings, it takes a row of its own over them. The track's and the task's names are cut to the room their row leaves at any width: the task's first, down to a few words, then the track's, then the task keeps only its id. Each of the header's rows stays one line at every width. A press on a tab opens it, the board link opens the board, and a press on the mark, a ring, the guard, the track or the task opens its card under the header, saying what its hover card on the band says, with its act (turn the guard off or on, open the usage page, open the track or task on the board); a second press shuts it. In a terminal the pane keeps its first line with the project's name and a row of text tabs with the board link on the right.

### Home

![The pane on Home: the drawn header across the body's full width on the mark's gradient, with the small mark beside the project's name tidewatch and its folder; under them, from the card's left edge, the held track TR-29 Units and the table, T-577 and its name, then the track's station rail with done stations in green about a plate of 2, a pink review station, 2 to review, 1 in hand and 7 to go, the depth and weekly rings at 11% and 32%, the agent guard and the board link, and under them the six tabs, each an icon over its name, Home filled, Activity's badge at 2 in blue and Questions' at 1 in amber; Agents unfolded with two running agents and a stop button at the right of each; Where we stand on In hand: the line Overview, WS-16 Tidewatch, TR-29 Units and the table, TR-29's tasks as a row of small cells, and under them, drawn in the same picture in smaller print, the count line on one row: 4 of 12 done in bold, then each piece of work left led by a swatch of its cell, 2 to review, 1 in hand, 6 to go, and after a pink ring 1 to go (one review to go), with a fold ring at its end; and this session's card, led by its task's name, with its depth meter at 11% and 28 minutes, and T-577 with the start of its description under it](img/pane-home.png)

- **The calls only you can close** at the top (on a terminal, over the status line at the pane's width; on the desktop the header carries the status row). Home draws no questions, open, blocking or snoozed: the questions live on the Questions tab. A problem with AskerDo on this PC leads them with its fix (**Start**, **Restart**, **Run** or **Copy**). Then a review due on a track (**Open the track**), and an override request (its act, **Withdraw**, **Fix** or **Scrub**, and **Keep**; the same presses sit on its card under the reply that asked). Several override requests fold into one line. A press records your call on the board at once, with no model turn. The board's Needs you page lists the same calls. A held track whose session has gone quiet, a stalled track and a stalled inbox are no calls: they carry their mark on the shelf, on the Tracks tab and in a kickoff.
- **Agents**, while any run. Shut, it is one line: the deepest agent's depth meter, how many run and the longest running time; press the ring to unfold a row per agent with its depth meter, job, model, running time, tool calls, current tool and depth (in a narrow pane that line gives up the depth's limit, then the depth, which the meter shows, to stay within two lines). An agent that another agent started sits indented under it and counts with it. A running workflow shows here too, led by its icon (two linked boxes) with its running time, its agents indented under it with their depth meters, a finished one dimmed while the workflow runs; each of its agents counts as an agent, and the workflow's one Stop stops them all. A finished agent or workflow waits in a done fold below the running ones while another runs, a workflow with its agents under it.
- **Background**, right under Agents, while a background shell or monitor runs. Shut, it is one line counting them by kind; open, a row per task with its description, kind and running time, led by its kind's icon (a terminal for a shell, a pulse line for a monitor). The finished ones fold under their own done section below the running ones: shut, one "2 done" line with their names; press it to unfold a dimmed row each with how it ended (done, stopped or failed). They stay while another task runs and leave with the last one. Press a row to unfold its whole command and its status.
- **Stop**: every running background task, every running agent and every running workflow has a stop button, a square with a stop square in it, in one narrow column at the right edge, so the buttons line up and the names keep the room. The first press arms it for a few seconds: the button fills in and the row's second line reads **press again to stop**; the second press stops it as Claude's own TaskStop does, the row reading **stopping** until it ends. A stop that is refused says why on the row. A workflow's agent has no button of its own; the workflow's one Stop stops its agents. In a terminal the button is the word **Stop**, which reads **Stop?** once armed.
- **Where we stand** has three views, a button each under its heading: **In hand**, **My track's lines** and **Whole workstream**. It opens on In hand, and a press on another view keeps that view for the session. While the session holds a track, the three buttons stay at every view, the Overview and another workstream included, the one in view filled in; a view with no picture here to lead to is a link to its page on the board. Under the buttons, every view carries one crumb line: **Overview**, the workstream, then the track. On In hand and My track's lines it ends at the track the session holds (with no track held, at the workstream), on Whole workstream at the workstream, and on the Overview it is Overview alone. Each part steps to that level; from In hand a part opens the view that shows it. On Whole workstream, a workstream that belongs to several projects lists them in brackets after its name, this session's project bright and the others dim. In a narrow pane the names give way first, the workstream's before the track's, and the ids stay whole. In a terminal, Where we stand is text: the crumb line in words, the track's lines, then In hand's rows.
  - **In hand** is the work in hand, live. Its top line is the held track's tasks as a grid of small squares, one per task in its order and wrapped at the pane's width (done work dim green until a review covers it and bright green once one has, review tasks pink, an open look a small ring, and a pink padlock on the last task to go when the track's finish waits on a review, or just after the last task when none is left to go, as on the Tracks bar). Under the grid, drawn in the same picture in the header's smaller print, its count line is Home's key: it leads with how many of the track's tasks are done, in bold (**12 of 40 done**, the count the Tracks bar gives and the header rail's reviewed plate and dim green bead add up to), then names only the work left, each count led by a swatch of the cell it counts, drawn as the grid draws it a little larger: to review, in hand, to go, looks, and after the pink review cell the reviews to go (in hand counts what the header rail's blue bead counts, so an unconfirmed task, a running review and a look in hand stand there beside the blue cells, and looks counts the looks not yet started), with how many rows wait on you and the padlock again, **finish held**, when the track's finish waits on a review (the task under the padlock still counts as work to go); a kind with none on the track is left out. The reviewed work and the finished reviews are in the done count; the key names their cells. The line wraps to a second row only where the pane is too narrow for it, and its fold ring ends its first row. Press the line to unfold the full key: every mark of the grid in its group (done, open, reviews, the held finish), each with a plain word, then the header's marks: the station rail's reviewed plate and two beads and the C (context), W (weekly) and shield (agent guard) meters. Press it again to fold it; it stays as you left it. Each task appears once. Its row shows the title, the current step, progress and who is working on it. A shared task has an agent count. With one session or agent, the row also shows context and time running. When a task needs your answer, the question appears in amber with an **Answer** button. Expand the task for the full checklist, the latest activity of each, the task summary and its newest commit. The separate **Agents** section includes workers without a task. A step lights as claimed once a commit's subject names it (`T-12 step 2: ...`), until the session ticks it. **Finished since you looked** lists the tasks done since your last look; with nothing in hand, the view says so and names the track's next ready task. Every id opens its board page.
  - **My track's lines** is the picture the board draws, at the pane's width: the held track's stations, running ones lit, ready ones ringed, waiting ones joined by what they wait on, the critical path a straight spine, a run of finished tasks folded into one bead, review stations as diamonds ([Review coverage](concepts.md#review-coverage)), your answers as chips on what they settled, and the session on the track as a train with a car for each agent. A station says its task's word: **running: job for 12 min**, **unconfirmed** with when its run was last heard, **ready to settle: job finished, 2 steps open** once its agent has finished and the task waits for the session holding the track to tick its steps and close it, **ready to continue** when its last run handed on, or **ready to start**. When you have told the session to hold, the track reads **on hold, your word**. Where the map runs one task a row, as it does in a narrow pane, a link that would run long or cross the map draws as a short pipe beside the task's id (a pipe before the id comes from the tasks printed on it, one after leads on to them), and each task wears a folder: its id in a dim tab and a top edge that turns down at its ends. Press a task or its pipe to select it: the rest of the map dims, what it waits on and what it frees light up, and its folder closes in sky round its name and its far links, the tasks a pipe joins to it, under **comes from** and **leads on to**. Press a task listed in the folder to unfold it in place, with its whole name, its state and what it waits on, and press it again to fold it back. A press only selects; a ↗ opens a task on the board: in the pressed folder's tab, after each far link, and after the strip's name. A second press on the selected task clears it, as do a press on the ground and the close mark on the folder's corner. The strip under the picture says where the selected task stands, with presses to answer the question holding it or resume its track. The line over the picture says what changed since your last look, and the stations that changed carry a tag. A track too tall for one picture draws whole as pictures stacked down the pane with no seam, so every task is on the map as you scroll, and the legend under it names the marks.
  - **Whole workstream** zooms out to its tracks, each a pill with its waits on the others counted, and the crumb line's **Overview** steps out to every workstream. Press a pill or a wait to select it, the strip saying where it stands; press a pill again to zoom into its track.
  - On a busy session with a long track, Home can hold more than the app draws in one pane. The picture then shows the part around the session's place, with **Earlier** and **Later** to step through the rest. If that is still too much, the picture gives up its presses, then its key, then the finished agents and tasks fold to a count, then the running rows past the first ones, and the picture goes last. A line on Home says what is not shown and where to see it, and each part comes back as soon as it fits.
- **Inbox N**, under the picture on **Whole workstream**: the workstream's tasks on no track, with how many are due in amber, and amber when the inbox has stalled. Unfold it for each task, its id opening its page, and its wake under it: the day or event that brings it back, amber once due ([Workstreams](concepts.md#workstreams)).
- **Versions** at the foot: this PC's AskerDo version and the board's, under the line **How it all works: the Guide tab**, which opens the Guide tab. When the board runs an older one, a line at the top of Home says so.

The version also shows in the mark's hover card, the tray's right-click menu and tooltip, the board's web pages, and `askerdo --version`.

### Activity

The board's changes in this project, newest first, grouped by day, each id and name opening its record (an open question opens its card on the Questions tab). The filter takes words, a kind (`task`, `question`) or an id, and words in it widen the list to every project. The tab draws as many rows as the pane can hold whole; a line under the last one counts the older rows it leaves out.

### Questions

![The pane on Questions, under the drawn header with Questions filled in its tab row: 1 open question, 1 blocking, and 2 from elsewhere; Q617 pinned as a full card: Choice, work stops until you answer, the ask, its three options one under another with what you get and the catch, the pick starred and framed, Why my pick and the note field; Q618 on this PC and Q619 on TR-31 from the laptop under Also waiting](img/pane-questions.png)

The header counts this session's open questions and its blocking ones, as the band does, then the ones from elsewhere. One is pinned as a full card (below): the one you pressed open, else one from the track this session holds or from this session itself, blocking ones first. **Also waiting** lists the rest grouped by track and PC, with chips naming each; "this PC" and the track this session holds are drawn in sky blue so your own stand out. Each row has its option badges and age: press a badge to answer, or the name to pin its card.

### Tracks

![The pane on Tracks, under the drawn header with Tracks filled in its tab row and its badge counting the one track on the shelf: the bottom line, TR-29's card with 4 of 12 done, its progress bar with a bright green cell for done work that was reviewed, a pink cell for a done review, two dim green cells for done work awaiting review, the task in work, two ready cells and an outlined pink cell for the review still to do, TR-30 Moon phase column ready to pick up, TR-31 Storm warnings running on the laptop, and one track parked](img/pane-tracks.png)

- **The bottom line** says where this session is, which tracks wait on your answer, and the counts: how many tracks to pick up, how many running elsewhere, how many parked.
- **The held track's card**: its workstream, how long it has been held, its progress, what runs now and what is ready next, each row in its task's word ("running: home-nodes for 12 min", "ready to settle: home-nodes finished, 2 steps open", "ready to continue: this session handed on"), its longest chain, the questions and handoff lines it waits on you for, and its last handoff. The progress bar takes In hand's colors: done work bright green once a review covers it and dim green until then (with "N to review" beside the count), running and ready blue, unconfirmed amber, and every review task pink, done or open; a finish waiting for a review shows a pink padlock, and the card's state reads **review due** in pink when one is due. While you have told the session to hold, the state reads **on hold, your word** in amber.
- **Found this arc**, on a track's card when its arc filed work: how many tasks it left unplaced (in amber, with their ids), how many went on other tracks and how many here, and the `askerdo track found TR-n` command that lists them with where each went.
- **Ready to pick up**: tracks no session holds, each with its handoff's focus and age. Press **Resume** to take one here, or **Copy resume command** when this session already holds a track: each track starts in a new session.
- **Running in other sessions**: tracks held elsewhere, with their open questions, the PC and when that session was last seen.
- **Parked**: folded, naming the tracks inside; press the ring to unfold them and their reasons.

Every track, task, question and decision name on the tab opens its board page: a card's head, its workstream, its longest chain, what it waits on, and the names in the bottom line and a folded section.

### Settings

![The pane on Settings, under the drawn header with Settings filled in its tab row: the Settings map link, the search and Changed only, then the Sessions sub-tab with the depth meter on, At the session marks on Plan a handoff, the handoff window at 30%, the wrap line at 40%, the drift line and knowledge pointers on, task placement on ask me, the band colour on none, the session name pattern with this session's name under it and the legend of its fields, the bypass times 15, 60, 240 and 480 minutes, each set built-in, and the ring at the end of each row that unfolds its help](img/pane-settings.png)

The first line names the record this session's settings come from (its track, else its project). **Settings map** beside it opens the board's [map of where each setting comes from](settings-and-rules.md#the-settings-map). Search across every setting, or turn on **Changed only**. The sub-tabs are **Replies**, **Sessions**, **Agents**, **Tests**, **Rules** and **This PC**, each with a count of changed values. Every row has a label, one line on what it does, its control, a chip naming where the value is set, and the ring at the end of its first line, which unfolds the full help: what changes, what each choice does, when it takes effect and its command; press the chip to set it somewhere else. [Settings and rules](settings-and-rules.md) covers every setting and the layers.

### Guide

The Guide tab lists the README and the guide pages of the AskerDo install the session runs, this one among them, in the order the README links them.

![The pane on Guide, under the drawn header with Guide filled in its tab row: the version, then each guide page by its title and first line, the page on Claude Code and T3 with links to its sections](img/pane-guide.png)

- **The top line** names the version the links point at.
- **A row per page**: its title, then its first line. Press the title to open the page on GitHub at the release you run.
- **Section links** under [Use one project in Claude Code and T3](t3.md) go straight to setup, pairing, questions, continuing, handoffs and fixing a mismatch.
- **The AskerDo repository** at the foot opens the repository itself.

## The question card

When a reply asks you something, the card for that question appears right under the reply, and the pane's Questions tab draws the same card when it pins that question. The reply's Needs you footer draws under the last card, so it stays the last thing in the reply, with one line naming the questions on the cards above.

A card takes the shape of its question's kind: a look at finished work, a choice between options, a go-ahead for a run of steps, or any other question. Here is Q620, a choice:

![A choice card: Choice, what waits on the answer (amber, as it is blocking) and how hard it is to undo, the ask, two options one under another, each with what you get and the catch, the pick starred and framed, Why my pick, the note field with ask about an option, drop and snooze, and the question's line with its track, this PC, its age and the link to its board page](../img/readme/question-card.png)

Every card is one framed box, from the top:

- **The status lines**, only when they apply: `Answered 106a` in green once answered, `Queued 106a` in amber while an answer waits in the queue ([Queued answers](#queued-answers)), and on a question that reopens an earlier ruling, the reversal in amber with the ruling's words and the costs you turned down then.
- **The top line**: the kind's icon and word (**Look**, **Choice**, **Go-ahead**, **To do** or **Question**), then what waits on your answer beside a clock, amber when work stops until you answer, then how hard it is to undo beside an arrow back, or beside a lock in amber when a step cannot be taken back. When the session leaves these out, the card says them from the question: `Work stops until you answer` on a blocking one, the tasks it holds back, or `Nothing waits on this`; a look says `Something is off reopens the work`, and a go-ahead with a one-way step `One step cannot be taken back`.
- **The ask**, in bold.
- **The kind's body and its answers**, below.
- **The foot**: the **note** field, **ask about an option**, **drop** and **snooze**, then a dim line: the id and name, who asked when no track places it, the track and the question's age (the Questions tab adds the track's name and the PC, `this PC` for this one), and `↗`, which opens its board page. While an option's strip is open, the note field sits in the strip.

Each kind's body:

- **A look** says **Where:** to look, then **Try these** with a count (`2 of 5`): press a row to tick it off as you go, and the count turns green once all are ticked. Ticks stay on this PC, off the board, and a question reworded since starts them over. Then **I already checked**, in green, then **Not on screen**, dim: what the session checked and what it could not show you. Its two answers are always the same, with no pick: **Looks right**, which closes the look, and **Something is off**, whose note reopens the work.
- **A choice** sets its options as tiles, one under another, each as wide as the card. Each tile has its letter, the option and its token (`620a`), a check before what you get and a warning sign before the catch. The session's pick has a star before its title and is framed in sky blue. **Why my pick:** follows the tiles.
- **A go-ahead** lists **A go runs, in order**: the numbered steps, each with its note, a one-way step marked `cannot be taken back` with a lock in amber. Then **Checked**, in green, then **Not checked**, in amber, and the answers, often go, a partial go and hold, each with what happens and the catch under its title, the pick starred and framed.
- **A to do** asks for something only you can do, such as a sign-in. It says why and **Where:**, then the numbered **Steps** to tick off. Its two answers are always the same, with no pick: **Done**, and what waited on it goes on, and **Something went wrong**, whose note says what, while what waited goes on waiting. When the session sees the result itself it can take the to do back, which says why and is never shown as your answer; **Bring it back** opens it again.
- **A question** of any other kind puts its answers right under the ask, then why it came up, then **Steps** to tick off as a look's are. A question with no answers makes the note field the answer: type it and press **Answer** or Enter.
- **A question from before the kinds** reads as a Question: its answers first, then **Decides:** with the one fact that settles it, its why and **Stakes**. A ring on a tile unfolds why to pick that option, why not, and how hard it is to undo.

Lines the board adds itself, such as what a go answer lets the session do, draw dim under the body. When the Questions tab holds a lot, the pinned card folds its lists' second parts and long words and says that its `↗` link has them whole.

Pressing an option tile opens a strip right under it, the option lit: the note field, **Answer now**, **Queue answer** and **Cancel**. Pressing another option moves the strip there. With the **Answer presses** setting at `once` ([Settings and rules](settings-and-rules.md#this-pc)), a tile press records at once and no strip opens. On the pane's pinned card, each option's letter presses its tile, `n` moves to the note field, and the strip's presses take `1` to `5`.

Once answered, the card's frame and head turn green and read `Answered 106a`: the chosen tile is framed green, the others read dim, and the star stays on the session's pick, so you see whether your answer matched it. Pressing an answered card records nothing and says what stands. A dropped or snoozed card says so in a dim line at its foot. A question the session took back itself (asked twice, asked by mistake, no longer needed) says **Taken back** with the reason there and under the Questions tab's list, and **Bring it back** opens it again as it was. A card reworded after its reply was drawn shows one line under that reply; press it to open the current card in the pane.

| Press | What happens |
|-|-|
| An option tile (the starred one is the recommendation) | Opens the strip under it. |
| A row under **Try these** or **Steps** | Ticks it, or unticks it; nothing goes to the board. |
| **Answer now** | Records that option at once, with the note when you wrote one, and the session that asked hears it. |
| **Queue answer** | Keeps that option and the note on this PC, off the board, until you press **Send**. The card reads `Queued 106a` and marks the option **queued**. |
| **Unqueue** | On a queued card's strip: drops the queued answer. |
| **Cancel** | Closes the strip; nothing is recorded. |
| **Send** | In every open strip while anything is queued, beside `N answers queued`: records and delivers every queued answer ([Queued answers](#queued-answers)). |
| **Answer** | On a question with no answers: records the words in the field as your answer. |
| **ask about an option**, then an option | The press reads "press the letter of the option to ask about, or here to cancel" until you pick one; then sends "Tell me more about 106a before I pick." to the session, which answers in a reply. |
| **drop** | Drops the question; the words in the note field are the reason. |
| **snooze** | Puts it to sleep: the note field takes a day (`2026-11-09`), a record's ending (`task-completes T-12`, `track-ends TR-3` or `question-answered Q106`), which wakes it when that record ends, or other words, a note that wakes nothing by itself: press **Wake** on its row in the Questions tab's **Asleep** fold when that comes. The toast after the press says which it stored. A question still kept on this PC (an `L1` one, below) has no snooze. |

### Queued answers

Queue answers when you want a session to read several of them together instead of acting on each as it lands. A queued answer stays off the board, so nothing hears it yet; it is saved in this PC's AskerDo data folder, so a restart keeps it, and pressing another option on the card and **Queue answer** again changes it.

**Send**, on the band and in every open strip, records each queued answer on the board with its note, as **Answer now** would, then delivers them together: the ones this session asked arrive as one prompt, one turn carrying them all, and an answer to another session's question goes to that session, which reads it at its next turn. One toast says what was sent. A queued answer whose question was answered, dropped or reworded elsewhere since is not recorded: it leaves the queue with a line saying so. One that fails to record (the board not answering, say) stays queued, and the toast names it.

The band's chips share the queue: an answer queued from the band shows queued on its card and in the pane, and one queued on a card shows on the band's chip (an amber badge). A chip pressed on the band turns the question's row into its strip, with the same presses and **Note** for the note:

![The band with Q617's chip a pressed: the row turned into its strip, Q617 with chip a lit and its option, Answer now, Queue answer, Cancel and Note, over the status line](img/band-strip.png)

## Answering

Every answer is a question number and an option letter: `106b` answers question 106 with option b. You can answer from wherever you are:

| Where | How | A model turn? |
|-|-|-|
| The band | Press a chip, then **Answer now** or **Queue answer** (at `once`, the chip records). | No. |
| The card or the pane | Press an option tile, then **Answer now**; or queue several and press **Send**. | No. |
| The command | `/askerdo 106b` or `/askerdo 106b a note for the session`. | No. |
| A message | Type `106b` in your message; the session records it. | Yes, it rides your prompt. |

Several answers go in one line: each token is its own answer, and the words after a token, up to the next one, are its note. `/askerdo 106b 107a` answers both, and so does `106b 107a` typed in a message. A token takes any of the forms the first does (`106b`, `106 b`, `Q106b`, `Q106 b`, `L1a`), and `and`, `&`, `plus`, `then` or a comma between two tokens joins them without becoming a note: `/askerdo 106b keep it small, 107a` gives 106b the note "keep it small".

The board's page for a question (`/askerdo board` links the project's) shows its options with the recommended one marked and, once given, the answer, but takes none: every answer goes through one of the rows above.

![The board's page for Q617: Choice, work stops until you answer, the ask, Why my pick, the three options with what you get and the catch and the pick marked, the task it holds, and its fields](img/board-question.png)

A session that has not started using the board yet keeps its questions under local labels, `L1`, `L2`, and you answer them the same way: `L1a`. Once it uses the board, they are filed there with board numbers.

## The `/askerdo` command

Type `/askerdo` in the prompt; the typeahead lists every subcommand with one line each. Every subcommand works on a board. In text mode, the fallback for a PC with no board, `/askerdo pane` opens the pane, whose Settings and Guide tabs work, `/askerdo guide` opens it on Guide and `/askerdo help` lists the subcommands; the bare `/askerdo` and the other subcommands read or write the board and need one. The [Command alias](settings-and-rules.md) setting adds a second name for it, taking effect in your next session.

| Command | What it does | Example |
|-|-|-|
| `/askerdo` | Lists the open questions for this project, one line each with its answer tokens; `/askerdo questions` shows the full cards. | `/askerdo` |
| `/askerdo <n><letter> [note]` | Answers a question, with an optional note; several tokens in one line are several answers. | `/askerdo 106b keep it under 1 GB`, `/askerdo 106b 107a` |
| `/askerdo home` | Opens the pane on Home. | `/askerdo home` |
| `/askerdo questions` | Opens the pane on Questions. | `/askerdo questions` |
| `/askerdo pane` | Opens the pane on Tracks. | `/askerdo pane` |
| `/askerdo guide` | Opens the pane on Guide. | `/askerdo guide` |
| `/askerdo board` | Gives the link to this project's board page. | `/askerdo board` |
| `/askerdo track` | Shows the track this session holds. | `/askerdo track` |
| `/askerdo track TR-n` | Shows a track without taking it. | `/askerdo track TR-29` |
| `/askerdo track new WS-n <name>` | Starts a track in a workstream. | `/askerdo track new WS-16 More stations` |
| `/askerdo track park [TR-n] "reason"` | Parks a track at once, with no handoff. | `/askerdo track park TR-9 "waits on the tile format"` |
| `/askerdo track finish [TR-n] ["outcome"]` | Closes a track as done. | `/askerdo track finish "cache capped at 500 MB"` |
| `/askerdo track splinter [T-n] <name>` | Starts a side track from this one and moves this session onto it. | `/askerdo track splinter T-44 Slow disk tests` |
| `/askerdo track capture [inbox] <idea>` | Adds a task to the held track, or to the workstream's inbox, where it wakes 14 days out ([Workstreams](concepts.md#workstreams)). | `/askerdo track capture inbox Cache size in settings` |
| `/askerdo track pane` | Opens the pane on Tracks. | `/askerdo track pane` |
| `/askerdo park "reason"` | Asks the session to write a parked handoff of its track. | `/askerdo park "waits on the design review"` |
| `/askerdo handoff` | Asks the session to write its handoff now. | `/askerdo handoff` |
| `/askerdo resume` | Lists the shelf. | `/askerdo resume` |
| `/askerdo resume TR-n [words]` | Takes a track in this session; your words go with the kickoff. | `/askerdo resume TR-29 start with the meters test` |
| `/askerdo resume WS-n` | Takes the one track waiting in that workstream. | `/askerdo resume WS-16` |
| `/askerdo resume TR-n --take-over` | Takes a track another session holds; that session is told. Also `--read-only` (the kickoff without taking it) and `--splinter <name>`. | `/askerdo resume TR-10 --read-only` |
| `/askerdo guard [on \| off]` | Shows or sets the agent depth guard for this project. | `/askerdo guard off` |
| `/askerdo proc <words>` | Finds a procedure by its trigger words. | `/askerdo proc release` |
| `/askerdo proc ran <name> clean` | Records a clean run of a procedure. | `/askerdo proc ran release clean` |
| `/askerdo proc ran <name> deviated "note" --fixed <commit>`, `--one-off "why"` or `--filed T-n` | Records a run that left the steps, how, and what happens next: the steps fixed in a commit, a one-off with the steps standing, or work filed under the found work rule. | `/askerdo proc ran release deviated "skipped the tray rebuild" --one-off "no tray change this release"` |
| `/askerdo proc scan` | Reads the project's procedure files again and updates their cards. | `/askerdo proc scan` |
| `/askerdo proc scan --check` | Checks the procedure files of this checkout, a worktree's branch included, and writes nothing to the board. | `/askerdo proc scan --check` |
| `/askerdo withdraw K-n` | Your Withdraw on the withdraw request for that record (a ruling you never made, or a decision or knowledge record an undone import wrote); `fix K-n` and `scrub K-n` press a fix's or a scrub's. A word that is not the request's own applies nothing. | `/askerdo withdraw K-12` |
| `/askerdo keep K-n` | Your Keep: the record stays as written. | `/askerdo keep K-12` |
| `/askerdo unscrub K-n` | Puts back text a scrub removed, within 7 days. | `/askerdo unscrub K-12` |
| `/askerdo help` | Lists every subcommand with a line each, and names the Guide tab. | `/askerdo help` |

Most `/askerdo` commands answer in the mod and start no model turn. `park` and `handoff` ask the session to write the handoff, and `resume` of a track hands its kickoff to the session as one turn. The [CLI reference](cli.md) has the verbs these commands call.

### If a resume times out

The board may have taken the track even if the reply never arrived. AskerDo checks the current holder without sending the request again. To check again in the same session, use `/askerdo resume TR-n --read-only` with your track number.

If Claude confirms that this session holds the track, it restores the local tracking marker and shows the kickoff and any verification results. If you have only the holder check, ask the session to read the latest handoff and check the working files and commits before continuing. If another session holds the track, check with that session before taking over.

### A resumed session's name

When a session's first act is `/askerdo resume TR-n` (or `/askerdo track new`, or a splinter), the mod names the session after its track, in place of the "Resume TR-n" the app would write from the command: the project first, then the track's id with the leg this session runs, then the track's name, as `shop-site · TR-12.3 Release prep`. The leg is the handoff it resumed from plus one, so the third session on a track runs leg 3. The name is set once, with the kickoff's turn: a resume later in the session, or a session you named yourself before it, keeps its name.

Write your own form under **Session name** on the Settings tab's Sessions sub-tab, or with `askerdo settings set session.name "{track} {track-name} ({project})"`. The field takes words and these tokens, which the legend under it lists: `{project}` (the folder name the pane's top line shows), `{track}`, `{leg}`, `{track-name}`, `{workstream}` and `{workstream-name}`. The line under the field shows this session's name under the pattern as you type it, its leg the one after the held track's newest handoff, or a made-up example in a session that holds no track; a word in braces that is no token is refused, naming the tokens it takes. Empty means the built-in pattern, and like the other settings it can be set for every project, one project, a workstream or a track.

## In the terminal

Claude Code in a terminal shows the same band and status line, drawn in text:

- **Band rows** start with a glyph: `●` a question, `✓` answers waiting, `◆` a board call (on Home's copy), `❓` the count line. Chips are buttons with the letter on sky blue.
- **The status line** sits under the prompt, beside Claude Code's own hint: `◔ C 32%`, `H` and `W` for the usage limits, `🛡 on` for the guard, `⁂` for agents, `▤` for the shelf, `!` and what is wrong while this PC needs a fix, and the word `AskerDo` at the end, which opens the pane.
- Hover cards are one plain line; rings show no empty state and the shelf no grey `0`. Folds use `▸` and `▾`.

Answering and `/askerdo` work the same way. The terminal look is measured less than the desktop's, so expect small differences.

## Related

- [Concepts](concepts.md): what questions, tracks, handoffs and profiles are for.
- [Settings and rules](settings-and-rules.md): every setting and rule line, and where each is set.
- [Getting started](getting-started.md): install, configure, and your first question.
- [CLI reference](cli.md): the commands under the band and the pane.
- [Troubleshooting](troubleshooting.md): the board offline, a track another session holds.
