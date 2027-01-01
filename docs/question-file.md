# The question queue: files, lifecycle, and rendering

Read this once per session, at the moment a question first registers (a
question that outlived the message that asked it, per the contract's queue
rule). This file is the operational spec for queue mode `text`; the
contract carries only the behavioral rule, and queue mode `hub` follows
`question-hub.md` beside this file instead.

## Where the queue lives

`.claude/questions/<session-id>/` in the project (the working directory),
where `<session-id>` is read from the scratchpad path the harness
announces (the `...\<session-id>\scratchpad` tail). Session-scoped on
purpose: each session owns its directory and parallel sessions never
share one.

Project-local was chosen deliberately over both the Temp
scratchpad and the plugin data dir: links become short repo-relative
paths that work on any drive layout, a live queue survives temp
cleaners, a resumed session finds its queue weeks later, and the queue
follows its project's lifecycle, so deleting or archiving the project
takes the crumbs with it. There is NO automatic sweep beyond that:
finished sessions leave kilobytes of markdown, deletable by hand.

Git treats these as what they are, untracked working state: NEVER stage
or commit anything under `.claude/questions/`, including in "commit
everything" requests. Ignoring is left to each repo's own rules; the
line to add is `.claude/questions/` (in `.gitignore`, or locally in
`.git/info/exclude` to keep it out of the tracked tree). In folders
that are not git repos, none of this arises.

If no scratchpad path is announced (so no session id), skip files
entirely and keep only a count line in footers.

The layout inside is flat, and files NEVER move:

```text
.claude/questions/<session-id>/
  index.md              regenerated jump table of the open set
  Q4-store-shape.md     one file per question; status in the frontmatter
  Q7-bar-cadence.md
```

Never moving is load-bearing: every names-line link ever rendered keeps
resolving for the rest of the session, and clicking an old link to an
answered question shows its recorded Answer, so stale links act as
resolution lookups instead of dead ends. (Measured 2026-08-14: the pane
shows a "couldn't read this file" card for a moved or deleted target,
which is exactly why status is a frontmatter flip, never a move.)

## One file per question

Filename: `Q<n>-<kebab-slug>.md`, where the slug is the question's short
name. IDs are assigned at first telling in reply text, count upward within
the session, and are never reused or renumbered; a file inherits the ID its
question already had. After a compaction, take the highest ID across the
files and what the session remembers and skip forward when unsure: gaps are
harmless, collisions are not.

Every question is asked in the shape of its kind (the contract's
Question shapes rule), and its file holds the same block the reply
told, under the title. The five kinds:

- `look`: the user looks at finished work and says whether it is right.
- `choice`: the user picks one of two to six options.
- `go`: the user approves a run of steps, part of it, or holds it.
- `todo`: the user does something only they can do, and says it is done.
- `general`: anything that fits none of the four.

Template, a choice:

```markdown
---
id: Q4
kind: choice
name: store shape
ask: Should the queue keep one file, or a file per question?
topic: open-questions-store
status: open
blocking: false
waits: the store design
undo: painful later, a migration
created: 2026-08-14
asked: 1
pick: 4b
---

[all open questions](index.md)

# Q4 store shape

### ❓ Q4: Store shape

**Should the queue keep one file, or a file per question?**

**Why my pick:** Two sessions can edit the queue at once, and separate files never clobber each other.

- **4a** One file
  - The simplest store
  - ⚠️ Every edit touches everything
- **4b** A file per question (my pick)
  - Isolated edits, the folder as the index
  - ⚠️ More files to manage

What waits: the store design. To undo it: painful later, a migration.

## Answer
(filled at close: what was chosen, and why)
```

The other kinds keep the same frontmatter with their own `kind`, and
their own body between the ask and the answers. A look (`kind: look`, no
`pick`):

```markdown
### ❓ Q5: Settings tab look

**Does the new Settings tab look right?**

**Where:** The app's Settings tab, in this session.

**Try these:**

1. Open Settings: the tab draws with every group folded.
2. Unfold Replies: each setting shows its one-line description.

**I already checked:** the tab draws whole at a narrow and a wide window.

**Not on screen:** a setting saved on another machine, since none is.

- **5a** Looks right
  - Nothing more to do.
- **5b** Something is off
  - Write what is off, and the work goes on with it.
```

A go (`kind: go`):

```markdown
### ❓ Q6: Release 1.4

**Release 1.4 is ready. Go?**

**A go runs, in order:**

1. The release branch merges into main.
2. The tag v1.4 is pushed. ⚠️ **Cannot be taken back.**

**Checked:** the full test suite passes on the release commit.

**Not checked:** the installer on the older OS.

- **6a** Go, all of it (my pick)
  - Both steps run
  - ⚠️ One-way: the tag
- **6b** Go, but hold the tag
  - The merge runs; the tag waits for a second go
- **6c** Hold
  - Nothing runs; you say what should change first

Work stops until you answer.
```

A general question (`kind: general`):

```markdown
### ❓ Q7: Log retention

**How long should the debug logs be kept?**

**Why:** The log folder grew past a gigabyte last week. Nothing reads logs older than a day today.

- **7a** A week (my pick)
  - Older logs are removed at start
- **7b** A day
  - Only today's logs stay
```

Field notes: `kind` is `look`, `choice`, `go` or `general`; `name` is
the short human hook shown beside the ID everywhere (IDs never appear
bare); `ask` is one short sentence a person would say, ending in a
question mark and naming no options, since the answers carry them;
`status` is `open`, `answered`, or `dropped`, flipped in place at close;
`blocking: true` means work is waiting on the answer; `waits` and `undo`
are the block's last line (what waits on the answer, how hard it is to
undo), left out when they say nothing; `asked` counts tellings and is
bumped each time the question is surfaced again; each answer
opens with its ANSWER TOKEN in bold, the question's number and the
answer's letter (`4a`, `4b`), one token that names its question wherever
it is read or typed, with what it does and its catch (⚠️) nested under it,
each left out when empty; `pick` is the recommended token when there is
one, marked `(my pick)`; a look has none. Every point of the body is a
paragraph of its own behind a bold label. Steps are numbered, never
checkboxes, so the user can name one by its number, and other body lists
use `*`, so they never run into the answers' own list. No tables: a phone
scrolls them sideways.

Rulings: an answered question is a ruling.

- `revisits: [Q512]`: the answered questions this one reopens. Each must be
  answered, else the registration is refused.
- `reversal`: goes with `revisits`: what changed since the ruling, in short
  lines. Without it the ruling stands, and the question is linked in `cites`. The hub writes `## Reverses` itself,
  frozen at registration: the ruling's label and name, its Answer's first
  paragraph verbatim, and each option it did not choose with its catch.
  The reversal's text goes in `## Reversal`.
- A question with `revisits` is stored blocking, its ask leading with
  Reversal of Q-n, and its block carries a bold `**Reversal of Q-n (name, answered on its day)**`
  line under its heading too: every reply writes the full
  copy in its footer, and on the desktop the mod hides it under the card and
  draws the footer under the last card, with one line in it that names the
  question and says it is on the card above. It may share a reply with other
  questions: its reversal line and the card's quoted ruling mark it.
- A label is reused, so several questions may have held it. `revisits` and
  `cites` then refuse it and name each holder with what to send instead: its
  key, or the label with its day (`Q13@2026-03-04`). An answer, an edit, a
  drop or a snooze takes such a label for the one question still open, and is
  refused the same way when none or several are. `show` prints the newest and
  names the others. The label in `gates`, `workstream` or `track` follows the
  rule in `docs/work-system.md` (ids).
- `cites: [Q498]`: answered questions mentioned as context only. On the
  model's path a Q-n label of an answered question in the ask, the kind's
  fields or an answer's text that is in neither list is added here.

## The index

`questions/index.md` is regenerated on every set change (a registration,
an answer, a drop): one table of the OPEN set, blockers first then oldest,
each row carrying the ID and name as a link to the question's file
(relative, same directory), a blocks chip, the kind's word and the ask. Links
inside a pane-rendered markdown file navigate the pane (measured
2026-08-14), so the index is a jump table, not just an overview. Each
question file's first body line links back (`[all open questions](index.md)`),
making pane navigation two-way.

## Lifecycle

1. **Asked**: inline, in full, exactly once. No file yet, so a lone final
   question answered straight away never touches disk.
2. **Registered**: composing any later message while the question is still
   unanswered writes its file (`status: open`) and regenerates the index.
3. **Surfaced**: the question is shown again in reply text as its block,
   because `q` was typed or a repeat telling was warranted; bump
   `asked` each time.
4. **Closed**: fill `## Answer` with the choice and its why (for a drop,
   record that it was dropped), flip `status`, regenerate the index.
   Files are never moved or deleted mid-session.
5. **Graduated**: when the answer settled a durable project decision, also
   record it durably at close time: a decision note under the repo's
   `docs/`, never Claude's auto memory. Wording-level answers just keep
   their Answer section.

## The names line

While open questions exist, every substantive reply ends with the names
line. An empty queue renders nothing, and tier-1 one-liners stay bare as
ever.

The names line is reply text, because only reply-text links open the
file pane (no link form inside a widget can, measured 2026-08-14, while
a reply-text link reaches a file outside the working directory by its
absolute path).
Format, with the count link bold:

```markdown
❓ **[5 open questions](<path>/questions/index.md)**: [Q4 store shape](<path>/questions/Q4-store-shape.md) · [Q7 bar cadence](…) · [Q9 tag glyph](…) and [2 more](<path>/questions/index.md)
```

The bolded count always links the index; the top three names (blockers
first, then oldest) each link their own file; "and [N more]" links the
index again and appears only past three. Paths are repo-relative
(`.claude/questions/<session-id>/Q4-store-shape.md`), never absolute.

## Answering

Answers are typed: the option tokens from the first telling, each the
question's number and the option's letter (`4b`), free words, or
`drop Q4` to decline. Typing `q` prints the open set, each question's
block as its file holds it, in the shape it was asked in: the heading,
the bold ask, the kind's body, the answers as a list and the last line. Nothing else is printed; the file is one sidebar click away via the
names line.

## Modes

- `queue: text` is this file: the session-scoped file queue above, with
  typed answers.
- `queue: hub` replaces the session queue with the AskerDo board
  (AskerDo's own server, shared by every machine) and the labels it
  issues; its operational spec is `question-hub.md`, and this file does
  not apply there. In hub mode a session that has not engaged the board
  keeps its questions with itself under local labels (`L1`, answered
  `L1a`) until the user's own act or a kickoff engages it, then files
  them (`question-hub.md`, Registration happens at ask time).
- `queue: off` uses no files: the classic footer restates the complete
  outstanding set every reply.

## What replaced what

With the queue on, the classic footer machinery is retired: no restating
the complete outstanding set, no waiting tallies, no compression tables
past three items. The names line and the files are the complete set and
the memory. Blocking questions still block their work until answered, and
a default is only ever a proposal, never auto-applied. When a preference
gates output produced in the same turn, the output renders provisionally
and says which way it went while the question stays open, and a later
answer redoes it: a provisional render is not a default applied by
silence, which stays forbidden.
