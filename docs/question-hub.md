# The question hub: the board, the CLI, and questions

The routine calls are in [askerdo-quick.md](askerdo-quick.md), the
quick reference a session reads at its first hub touch (the first
registration, or the first names line composed from the board); read
this file only for what that page does not cover. This file is the
operational spec for queue mode `hub`; the contract carries only the
behavioral rule, and queue mode `text` follows `question-file.md`
instead. The work kinds beside questions are in
[work-system.md](work-system.md).

## Where the board lives

THE BOARD IS AskerDo's OWN SERVER on a host the user picks (this PC, a
Docker host, or a home server such as Unraid), reached over the home
network, one for every machine. It is one Node process in one
container or one local process; on Unraid an app in the Docker tab (Q127
127a: container `AskerDo`, port 17480, built on the server from a
`server/` copy by `bash server/unraid/install.sh <tag>`, which also writes
the app's template). It alone opens its one SQLite file, on a pool path
such as `<appdata>/askerdo` and never through a network or FUSE share.
Backups and the weekly export go to their own folder, `<backups>/askerdo`.
Every
verb runs in one transaction and writes one activity row per change,
numbered in sequence; the board alone issues labels. Nothing in it runs
on a clock: date-snooze wakes and stalls are worked out when read.
Unraid's scheduler runs the upkeep through the running server, so only
the server opens the file:

```bash
docker exec AskerDo node /app/server/cli.mjs backup                   # nightly: a dated copy, 30 kept
docker exec AskerDo node /app/server/cli.mjs export /backups/export   # weekly: every record as markdown
docker exec AskerDo node /app/server/cli.mjs check                    # weekly: the integrity check
docker exec AskerDo node /app/server/cli.mjs token new <device>       # the fallback: a device token, for the first PC
```

One token is live per device: a new one revokes the old and signs that
device's browsers out and kills its live join code (`token list`,
`token revoke <device>`). A PC and a
board on different protocol versions get a plain message naming the side
to update, never strange behavior. A staging board runs beside the real
one as its own app, `AskerDo-staging`, on its own folder and port
(`install.sh --staging`).

EACH PC RUNS A LOCAL SERVER (`hooks/board-server.mjs`). It holds one
event stream to the board, resumed by sequence from its saved cursor, and
a cache of the working set, and it serves the CLI, the mod and the tray
on localhost. From the stream it writes each session's inbox lines (one
per row, by its sequence, so a replay never repeats or drops one) and
raises the alerts. Every write goes to the board at once; when the board
cannot be reached, reads come from the cache and say so, and writes fail
plainly with nothing queued.

Setting a PC up: a PC already on the board mints a join code (`join-code`,
or the tray's Add a PC), which works once, within ten minutes, and the new
PC's `/askerdo:configure` joins with it (`join <board url> <code>` under the
hood): the board trades the code for the new PC's own token, and the join
saves `boardUrl` (`http://<server>:17480`), `boardToken` and `queue: hub`
in the AskerDo config, `<data>/config.json`. A code minted without
`--device` never takes a name already on the board, so a join cannot cut
off a PC that is on it; only a code minted with `join-code --device <name>`
replaces that device's token (a rejoin). `docs/procedures/join-a-pc.md`
walks a fresh Windows PC through it. The first PC, or one with no other PC
to mint a code, gets its token from `token new` on the box above and saves
it with `join <board url> --token <token>`, whose `--seed` puts that PC's
options on a board holding none. `ASKERDO_BOARD_URL` and `ASKERDO_BOARD_TOKEN` override them; besides
`http(s)://`, the URL may be `file:<db>` or `memory:`, which run the verbs
in this process for tests and rigs. A PC with no board URL set reaches no
board.

`~/.claude/askerdo/` on each PC holds no records:

```text
~/.claude/askerdo/
  cli.mjs        the launcher the SessionStart sync keeps current
  board/         the local server: local.json (its localhost route and the copy of AskerDo
                 it runs, so a CLI from another copy runs its own code), cursor.json (its
                 place in the stream), sessions.json, secret and port, notify.json, recent.json,
                 tray.json, timings-local.log
  inbox/         the lines waiting for each session
  log            the fail-open log
```

Every interaction goes through the launcher:

```bash
node ~/.claude/askerdo/cli.mjs <verb> [args] [--json]
```

It makes one call to this PC's local server, which runs the command; with
no local server it runs the command in this process, straight to the
board. Exit 0 success; 1 bad input, a board refusal, or a board that
could not be reached; 2 a failure in the CLI or the local server.
`--json` works on every verb. A message that a write may have run means
read before trying again: a write that left this PC and got no answer is
never sent again on its own.

**A rig** (a sandbox, a test or a rehearsal) sets three seams PER
COMMAND, never exported for a shell that will start Claude Code: the
store root, a scratch home (so the data directory and its config are the
scratch's), and a board of its own:

```bash
ASKERDO_ROOT="$RIG/root" ASKERDO_SANDBOX_HOME="$RIG/home" ASKERDO_BOARD_URL="file:$RIG/board.db" \
  node <checkout>/bin/askerdo.mjs list --json
```

A rig never runs the `board` verb or the SessionStart ensure against its
root: both refuse a root that is not the live one.

THE BOARD'S WEB PAGES read the board, and one writes it: `/` the
overview (each workstream as a card), `/ws/<label>` a workstream's drawn
graph of tracks, `/r/<label>` any record by its label or key (a track's
page carries now, the ready set, the rest in dependency order and its
handoffs; `?at=YYYY-MM-DD` names the holder of a reused label on that
day), `/needs-you` (with `?repo=<shared name>` for one project),
`/activity` (every change as a numbered row, `?ws=WS-n` for one
workstream, `?before=` for older rows), `/rulings` (answered questions,
decisions and knowledge grouped by workstream or project, `?kind=`,
`?ws=`, `?project=`), `/override/<n>` (an override request's full before
and after; its act or Keep is pressed in the app, not here) and
`/search?q=` (a label typed there opens its page). `/settings` is the
one that writes: the same settings and rule lines as the pane's Settings
tab, saved through the settings verbs from the device this browser
signed in through, and only from a form the board itself served.
Nothing is answered there. `askerdo login` opens a single-use link (5
minutes, once) that signs this browser in for 90 days; `login --print`
prints one for the phone, and `--next <page>` names where it lands.

THE LOCAL SERVER'S ROUTE is `http://askerdo.localhost:<port>/<secret>/`,
minted once per PC. It SENDS OLD LINKS ON: its root, `needs-you`,
`q/<id>`, `w/<id>` and `r/<key>` open the board's page for the same
thing, signed in through a one-time link (a click waits 3 s at most for
it, then opens the page itself). It OPENS FILES a record lists
(`f/<id>/<n>`, with `raw` and `open`), FEEDS THE TRAY (the event stream,
the alerts, the activity pages) and serves the notifications page.

THE LOCAL SERVER IS STARTED BY A PER-USER SCHEDULED TASK, never by the
session that noticed it was down: a server started from
inside a Claude session inherits Claude's Windows job, which kept an old
package alive through an update. The task is `AskerDo board`: yours
alone, registered with no admin, run under your interactive token at
least privilege, AT LOGON and ON DEMAND. Its action is the running
release's tray exe with `--serve` and this PC's AskerDo folder, a windowless
launcher that creates the node server and exits. The SessionStart sync
and the `board` verb read the registered action back and register it
again only when it is missing or stale, so each release re-points it.
Nothing stands behind it: a task that cannot be registered or
run is one plain message, and the `board` verb exits 2 on it. When the
server did not come up at logon, `schtasks /query /tn "AskerDo board" /fo
list /v` says why: Status `Ready` while it runs, Last Result `0` for a
server created, `2` for an exe that refused its arguments. `schtasks
/end` does not stop it; the tray's Exit does, or a newer server taking
the port. At a release the `board` verb stops the old instance first,
then registers and runs the new action, a gap of a few seconds at most.
Undoing it is one step, `schtasks /delete /tn "AskerDo board" /f`, which
leaves the board and every link untouched. On a Mac the launchd agent
`com.toxmox.askerdo.board` (`lib/board-agent.mjs`) does the same job; one
launchd refuses is logged, and the server starts detached instead.

Questions and answers never expire: a question stays on the board until
it is answered or dropped, however long a project sleeps, and an
answered one keeps its Answer forever.

## Timestamps

Every stamp the board writes, `created` and the close date `answered`
among them, is a FULL LOCAL TIME in the board's zone (the user's) with its
offset, to the second: `2026-09-04T13:02:45+00:00`. Local, so it reads as
the clock the user was showing; offset-bearing, so it still means the same
instant six months later. Never a `Z`, never fractional seconds.

The first ten characters are the day, and every reader accepts the older
DATE-ONLY form too (`2026-09-04`), which is what questions registered
before this format carry. A date-only stamp is read as that day, sorts at
its local midnight, and no verb ever rewrites it. `show` and `list` hand
back the raw string the record holds, in whichever form it holds it, so
take the first ten characters when you want the day and parse the whole
string when you want the instant.

A snooze's `--until` stays a bare `YYYY-MM-DD` and always will: it is a
day you name rather than a moment that happened, and the auto-wake
compares it as a day.

## IDs are labels

Every record has a hidden key (`k7m2q9xa`: links and references) and a
label in the familiar shape (`Q101`), issued by the board at
registration. Q101 names the same question in every session, on every
machine and on the board while the question is live: open, or closed
under 14 days. After that the label rests 30 days and may then go to a
new record, lowest first. Only the board issues labels, so two machines
never pick one. Never mint an ID yourself.

Any cited ID resolves with `resolve Q101` (the live holder and every
earlier holder by name and days held) or `resolve Q101 --at <day>` (the
record that held it then; a full stamp works too). A day before the id
cutover resolves through the board's map of the labels of that time.
Answer tokens keep their shape: `101b` is the live Q101's option b.

## Registration happens at ask time

A question registers BEFORE its first telling, while the asking session
still has the context, so the hub ID appears in the reply from the start
and everything renders later with no model in the loop. Where the mod
runs, its `ask` tool registers (it fills the session, the project and
the workstream). Elsewhere pipe the payload as JSON on stdin (write it to
a temp file and redirect when shell quoting gets awkward):

```bash
node ~/.claude/askerdo/cli.mjs register --json < payload.json
```

A plain session, one not yet engaged with the board, keeps its questions with itself. A session engages only through
the user's own acts (an `/askerdo` command, a board id typed in a
prompt, acting on a board item) or a kickoff that hands it an id; its
own question never engages it. Until then the `ask` tool registers
nothing: the mod keeps the question under a local label, `L1` counting
from 1 in that session, answered by `L1a`, `L1b` from the band, the
card or `/askerdo L1a`, where the mod records the answer itself with no
CLI call; a token typed in a prompt goes to the session, which records
it with the mod's `answer` tool. The mod refuses a CLI `register`
from such a session and points at `ask`. When the session engages, each
local question is registered with its saved payload (an answered one is
then answered with its pick and note) and its new label is told once
("L1 is now Q108 on the board"). One left unanswered when the session
closes is gone. Every session gets the rules in force on its prompt and
its agents on each dispatch; the mod's section of the contract arrives
only once the session engages.

Payload fields, required first: `kind` (`look`, `choice`, `go` or
`general`: the question's shape, below), `name` (short human hook, eight
words or fewer), `ask` (one short sentence a person would say, ending
in `?` and naming no options or tokens: the answers carry those; twenty
words or fewer), `projectDir` (the working
directory; the CLI turns it into the project's shared name, `projectRepo`,
and the board keeps only the name), `session` (this session's id, read from the scratchpad path
the harness announces), `blocking` (boolean), and the kind's own
required fields (below). Optional: `waits` and `undo` (the top line's
two facts, below), `workstream`
(`WS-n`), `track` (`TR-n`; an old `P-n` or `TH-n` names the track it
became, and a `plan` or `thread` field is refused), `gates` (array of
`T-n`: the tasks this question gates),
`topic` (a grouping label), `pick` (the recommended option, named by
its letter or by its composed token; a pick told in the reply is ALWAYS
registered here, and `"pick": null` says there is none on purpose),
`project` (display name, defaults to the main checkout's basename), `asked`
(0 or 1, default 1; 0 for a registration not yet told),
`options` (the answers, below), `evidence` (array of strings: files or
links the answer rests on, drawn on the board page), `labels` and
`refs` (arrays of strings, set here only: an import's label and row
ref), `mission`, `revisits`, `cites` and `reversal` (below). Capture everything at ask
time: the question card, the reply's block (written in full on
every surface; on the desktop the mod hides it under the card) and the
question's page on the board all render from this one payload, and
nothing rich is ever reconstructed later.

EVERY QUESTION HAS A WORKSTREAM.
A payload with no `track` is filed on the track the session holds,
unless it names a workstream other than that track's. When the payload
names no workstream, `register` inherits it, in order, from the
question's track, the tasks the session has an open run on, the tasks
its agents' open runs serve, and the workstreams the session is
subscribed to. Several workstreams at the
first step that finds any is a refusal (exit 1) naming them: put
`workstream` in the payload. None at all files the question in the
project's inbox workstream (`<project>: inbox`, label `inbox`, minted on
first use). The board stores `pc` beside `session`: the asking PC's
name as the board knows the caller's device, left out when unknown. A
question belongs to the session holding its track (else its asker), so
a session that resumes the track owns it and hears its answer.
Each inheritance is one warning line, as is a payload with
lettered options and no pick; fix a missing pick with `question edit
<id> --pick <letter>`, never by re-registering.

THE SHAPES. A question is asked in the shape of its kind:

| kind | drawn as | the user is asked to | its fields |
|-|-|-|-|
| `look` | 👀 Look | look at finished work and say whether it is right | `where` (one line), `try` (1 to 10 `{do, expect}`: an action, and what the user should see), optional `checked` (up to 6 lines) and `offscreen` (up to 4 lines: what the user cannot see from here, and why). No `options` and no `pick` |
| `choice` | 🔀 Choice | pick one of two to six options | `options` (2 to 6, each with `then`, most with `catch`), `because` (one line: why the pick; required with a lettered pick) |
| `go` | ▶️ Go-ahead | approve a run of steps, part of it, or hold | `runs` (1 to 12 `{step, note, oneWay}` in order; `oneWay: true` on a step that cannot be taken back), optional `checked` (up to 6) and `unchecked` (up to 4), `options` (2 to 4, each with `then`: usually go, a partial go, hold) |
| `todo` | ✋ To do | do something only the user can do (a sign-in, a press, a cable) | `steps` (1 to 10 plain lines, in order), optional `where` (one line) and `why` (at most 3 plain sentences). No `options` and no `pick` |
| `general` | 💬 Question | anything that fits none of the four | `why` (at most 3 plain sentences: why it came up and what decides it), optional `steps` (1 to 10 lines to do before answering), `options` (0 to 6, `then` optional; none means a free answer) |

An answer, an item of `options`, is `{type, option, then, catch, go}`:
`type` one lowercase letter (below), `option` the answer in the user's
voice saying what it does ("Looks right", "Go, but hold the public
push"), `then` what happens after the press, `catch` what it costs or
risks ("one-way" when it cannot be taken back; left out when there is
none), and `go` only on the yes answer of a planned set of moves (A go
question, below). `pick` is the recommended letter, or `null` when there
is none on purpose; a look takes none, since the board gives every look
the same two answers: a, Looks right (nothing more to do), and b, Something
is off (the words say what, and the work goes on with it). A to do's two
are a, Done (what waited goes on), and b, Something went wrong (the words
say what). Neither b is saved without words: `answer` refuses it and says what
is missing. Only Done lets go of the tasks a to do gates: after any other
answer they still wait, until the answer is changed to Done, a to do on the
same task asked after that answer is done, or the gate is removed
(`question edit`). One that was asked beside it asks for something else, so
its Done settles nothing but itself.

The top line's two facts are `waits` (what waits on the answer) and
`undo` (how hard the answer is to undo). Left out, the board derives
them: `waits` reads "Work stops until you answer" when blocking, else
names the gated tasks, else "Nothing waits on this"; `undo` reads "One
step cannot be taken back" for a go with a one-way run and "Something is
off reopens the work" for a look, and is left blank for a choice and a
general.

Structure is refused by the field's name: a kind's required field
missing, a list past its count, an item missing its part, `options` on
a look, `go` on a look's answer. Length is stored as sent with a note in
the result: an ask over 25 words, a `why` over three sentences, a `name`
over 10 words, a line over 200 characters. The free fields of the old
form (`gist`, `crux`, `stakes`, `whileThisWaits`, `context`, an answer's
`getsYou`, `costsYou`, `headline`, `whyPick`, `whyNot` or `undo`) are
refused beside a `kind`, each refusal naming the kind's field to use
instead.

The board stores `kind` and `shape` (the kind's fields, and `board`, the
board's own lines) in the record's front, writes the answers into the
Options table with `then` as "gets you" and `catch` as "costs you", and
writes a plain rendering of the shape where the gist sat, so every older
reader finds the question whole. `show --json` and `list --json` return
`kind` and `shape` beside every option as `{type, option, getsYou,
costsYou}`; an absent field is omitted, never an empty string.

The board's own lines (`shape.board`) are the session's to read, never
to send: the go line of a go question, and the found-this-arc line of a
question gating a release task. `register --json` returns them as
`board`, and the block the reply pastes carries them after the kind's
body.

A payload with no `kind` is the older form, which the board still takes
from an older PC's mod, an import or an older plugin: `gist` (why it
came up), `crux`, `stakes`, `whileThisWaits`, `context`, and options as
`{type, option, getsYou, costsYou}` with the optional `headline`,
`whyPick`, `whyNot` and `undo` slots. It is stored as before, and a
session writes the kind form. The card, the band and the block draw a
question stored with no kind as a general question with its crux, its
gist lines, its stakes and each option's slots, the board page draws it
as before, and no record is rewritten.

RULINGS (the what-happened guard). An answered question is a ruling.

- `revisits` (array of `Q-n`): the rulings this question reopens; each must be answered, else refused.
- `reversal` (text): required with `revisits` and refused without it: what changed since the ruling.
- The board writes `## Reverses` in the same transaction, frozen: each ruling's label and name, its Answer's first paragraph verbatim, and each option it did not choose with its catch; the reversal goes in `## Reversal`.
- A question with `revisits` is stored `blocking: true` (a warning says so when the payload said false).
- A reversal may share a reply with other questions: its `Reversal of` lead and the quoted ruling mark it.
- `cites` (array of `Q-n`): rulings mentioned as context only. A `Q-n` label of an answered question in the ask, the kind's fields or an answer's text that is in neither list is refused; answer tokens are not checked.
- `register --json` returns `revisits`, `reverses` (each ruling as `{id, name, quote, declined}`), and `cites` when set; `list --json` and `show --json` add `reversal`.

THE ANSWER TOKEN. An option's stored `type` is ONE lowercase letter,
a to z, unique within the question. The token a reader sees and types is
the question's own number followed by that letter, one word: Q106's
option `b` is `106b`. The letter is what the record keeps and the number
is composed at every render, so a token always names its question. A
type that is not a single letter is refused at registration by name (the
old reply-ordinal form, `1a`, most of all), a letter used twice is
refused too, and an empty type stays legal for an option that is a plain
panel with nothing to answer. `pick` names one of the payload's own
options in either form and is stored as the letter. Questions registered
before the cut keep their stored types and show them exactly as they
were written.

Example payloads, one per kind (`projectDir` and `session` as in the
first):

```json
{
  "kind": "choice",
  "name": "store shape",
  "ask": "Should the store keep one file, or a file per question?",
  "projectDir": "C:/repos/my-app",
  "session": "<session-id>",
  "blocking": true,
  "workstream": "WS-4",
  "waits": "the store design waits on this",
  "undo": "painful later, a migration",
  "pick": "b",
  "because": "two sessions can edit at once, and separate files never clobber each other",
  "options": [
    {"type": "a", "option": "One file", "then": "the simplest store", "catch": "every edit touches everything"},
    {"type": "b", "option": "A file per question", "then": "isolated edits, the folder as the index", "catch": "more files to manage"}
  ]
}
```

```json
{
  "kind": "look",
  "name": "settings tab look",
  "ask": "Does the new Settings tab look right?",
  "blocking": false,
  "gates": ["T-12"],
  "where": "the AskerDo pane's Settings tab, in this session",
  "try": [
    {"do": "Open Settings.", "expect": "The tab draws with every group folded."},
    {"do": "Unfold Replies.", "expect": "Each setting shows its one-line description."}
  ],
  "checked": ["The tab draws whole at a narrow and a wide pane."],
  "offscreen": ["A setting saved on another PC, since none is."]
}
```

```json
{
  "kind": "go",
  "name": "release 1.4",
  "ask": "Release 1.4 is ready. Go?",
  "blocking": true,
  "pick": "a",
  "runs": [
    {"step": "The release branch merges into main."},
    {"step": "The tag v1.4 is pushed.", "oneWay": true}
  ],
  "checked": ["The full test suite passes on the release commit."],
  "unchecked": ["The installer on the older OS."],
  "options": [
    {"type": "a", "option": "Go, all of it", "then": "both steps run", "catch": "one-way: the tag"},
    {"type": "b", "option": "Go, but hold the tag", "then": "the merge runs; the tag waits for a second go"},
    {"type": "c", "option": "Hold", "then": "nothing runs; you say what should change first"}
  ]
}
```

```json
{
  "kind": "general",
  "name": "log retention",
  "ask": "How long should the debug logs be kept?",
  "blocking": false,
  "pick": "a",
  "why": "The log folder grew past a gigabyte last week. Nothing reads logs older than a day.",
  "options": [
    {"type": "a", "option": "A week", "then": "older logs are removed at start"},
    {"type": "b", "option": "A day", "then": "only today's logs stay"}
  ]
}
```

`register --json` returns `{id, key, name}`, plus `workstream`, `track`,
`gates` and the ruling fields when set, `board` (the board's own lines)
when there are any, `warnings` (the lines above and the length notes)
when there are any, and `boardUrl`, the question's page on the board,
when the board serves pages. Use the returned `id` in the reply and the returned
`boardUrl` for the links; never assemble a board URL by hand. The
returned `id` is also what the tokens compose from: registered as Q106,
the two options above are `106a` and `106b` wherever they are shown,
typed or pasted.

## The verbs

| Verb | Does | Flags |
|-|-|-|
| `register` | issue a label and write the question; the registering session is its first subscriber | payload on stdin |
| `answer <id>` | fill the Answer section, whose head carries the composed token, flip status, tell every subscriber but the caller | `--pick <token>` takes the composed token `106b`, the bare letter `b`, or, for a question registered before the cut, its stored type, and records the stored letter; a composed token whose number names another question is refused. `--note "why"`, `--session <own-id>`. `--user <session-id>` records the user's own chip press in that session: the actor is `user:<id>`, so no subscriber is skipped and that session hears it too. The plugin sends it on the user's press or `/askerdo` token; a session never does, and the mod refuses a session's shell call that carries it. `--amend` CORRECTS an answered question instead of refusing it (Answering, below) |
| `drop <id>` | record the decline, flip status, the same telling | `--note`, `--session`, `--user` |
| `take-back <id>` | the asking session takes back its own unanswered question (Taking back, below) | `--reason "why"` (required, one line), `--stands Q-n` (the duplicate that stays open), `--done` (a to do the session saw done), `--session <own-id>` |
| `snooze <id>` | defer visibility with a wake condition | AT LEAST ONE of `--until YYYY-MM-DD`, `--trigger "text"` (a wake form, `task-completes T-n`, `track-ends TR-n` or `question-answered Q-n`, is stored as the linked wake it spells; other words wake nothing by themselves) and `--wake-on <ref>[:<status>]` (Snoozing, below); any two or three combine and whichever fires first wakes it. `--user` |
| `wake <id>` | snoozed back to open | |
| `question edit <id>` | move a question to another workstream or track, set or fix its recommended pick while it is open or snoozed, and name the tasks it gates. Its status, its name and its prose are NOT here: they have their own verbs | `--workstream WS-n`, `--clear-workstream`, `--track TR-n` (an old `P-n` or `TH-n` names the track it became), `--clear-track`, `--pick <letter>`, `--clear-pick`, `--add-gate T-n`, `--remove-gate T-n` (both repeatable), `--session <own-id>` |
| `surface <id>` | bump `asked`, print the payload, subscribe the calling session | `--session <own-id>` |
| `subscribe <id>` | subscribe a session to a question (work is followed through a track or the task in hand) | `--session <own-id>` |
| `list` | the open set, blockers first then oldest, one head line each and a last line naming what it left out; `--json` is `{questions, openSetUrl, localUrl, recentUrl, shelfUrl, board}` (`board` the blocking and waiting counts), plus `inHand` with `--session` (every task the session has in hand, newest first) | `--open` (default), `--all`, `--snoozed`, `--project <dir>`, `--session <id>`, `--blocking`, `--workstream`, `--track TR-n`, `--names-line` (below) |
| `show <id>` | one record at a read level: the brief form by default, which is NOT the full record (work-system.md, Listing and showing) | `--head`, `--section <name>`, `--journal`, `--journal-tail N`, `--since-resume`, `--full`; `--json` alone is the whole record |
| `resolve <label>` | the record a label names now and every earlier holder | `--at <day>` |
| `activity` | the board's activity log, newest first (below) | `--limit`, `--before`, `--month`, `--id`, `--kind`, `--search`, `--project`, `--places` |
| `search <words>` | the board's search, each hit's head and the lines that matched (below) | `--tab questions\|work\|both`, `--kind`, `--ws WS-n`, `--project <dir>`, `--all-projects`, `--limit <n>` |
| `board` | start this PC's local server through its scheduled task, or adopt the one already answering, and print its URL | |
| `login` | open a single-use login link to the board's web pages | `--print`, `--next <page>` |
| `join-code` | mint a code that lets one new PC onto the board, once, within ten minutes, and print the board address, the code and a line the new PC can run; minting another replaces it, and so does a new token for this PC. A code without `--device` never takes a name already on the board | `--device <name>`: the only name the code takes, and the one way to rejoin (replace) a device already on the board; `--json` |
| `join <board url> <code>` | put this PC on the board with a join code: saves `boardUrl`, this PC's own `boardToken` and `queue: hub` in the AskerDo config, keeping every other option, and prints no token; it runs with no board set | `--device <name>` (default: the host name), `--json` |
| `help [verb]` | every verb on a line, or one verb's flags and stdin; `<verb> --help` is the same | |

## The activity log

Every verb that changes a record writes ONE row per change in the
board's activity table, inside the same transaction as the change, so a
row and its record can never come apart. A row's sequence number is its
place in the event stream, the cursor each PC resumes from, and the page
cursor. The line carries the time, the verb, the record's kind, id, key
and name, the fields that moved as `field: [from, to]`, who made it
(`session:<id>`, `user:<session>` for the user's own chip press, `cli` for a bare CLI
call; lines imported from before the board keep `github` and `board`)
and, where the verb carried one, a short excerpt of its note; the PC
rides in the row beside the line. Nothing is ever edited or deleted.

```bash
node ~/.claude/askerdo/cli.mjs activity                      # the last 50 changes
node ~/.claude/askerdo/cli.mjs activity --month 2026-08      # one month
node ~/.claude/askerdo/cli.mjs activity --search "ordinal"   # every line holding the text
node ~/.claude/askerdo/cli.mjs activity --id T-13 --json     # one record's lines, by its key
node ~/.claude/askerdo/cli.mjs activity --before 412         # the page after
```

`--limit` is 50 by default and 0 for every line. `--before` takes the
sequence a page printed (`next page: --before <n>`, `nextBefore` in
`--json`) or a full stamp. `--id` follows the record's key, so a reused
label's earlier lines stay out. `--project <dir>` keeps the lines of the
workstreams that name the project and of records asked from it;
`--places` adds each line's workstream and project. `--json` is `{lines,
nextBefore}`, each line's `at` its sequence. The tray's console and the
pane's Home read the same rows through the local server.

THE SEARCH is the board's full-text index (FTS5, the `unicode61` word
splitter) over every record's title and body, its journal notes and
answer paragraphs, and every handoff's focus, state and where we were,
kept current by the database itself. A READ: nothing is touched. Every
word of the query must match as a whole word, case aside, somewhere in
the record, and a `"quoted phrase"` matches its words side by side. Hits
come best match first, a record holding every word in one text (its title
and body, or one note) before one holding them across several. Each hit
prints its record's head line and up to three of its lines that hold a
query word, those holding the most first, each cut at 200 characters, and
a last line saying the records themselves were not shown. `--tab
questions`, `work` or `both` (the default), and `--kind` one kind
(question, workstream, track, task, knowledge, procedure or handoff).
`--ws WS-n` keeps a workstream, its records and the knowledge of its
project; `--project <dir>` keeps a project: its workstreams' records and
its own questions, knowledge and procedure cards. Both keep the global
knowledge records, which hold in every project, each marked `global`.
`--kind knowledge` alone searches the current directory's project;
`--all-projects` searches every one. `--limit` is 20 by default, 50 at
most. `--json` is `{text, hits, total}` (plus `project` when one narrowed
it), each hit `{id, key, kind, name, status, lines}`, a global record's
with `scope`. The activity log is not searched here: `activity --search`
reads it.

```bash
node ~/.claude/askerdo/cli.mjs search "activity log"          # both words, anywhere in a record
node ~/.claude/askerdo/cli.mjs search '"activity log"'        # the phrase
node ~/.claude/askerdo/cli.mjs search cache --kind knowledge  # this project's knowledge and the global records
node ~/.claude/askerdo/cli.mjs search board --ws WS-4         # narrowed to one workstream
node ~/.claude/askerdo/cli.mjs search board --tab questions --limit 5 --json
```

## The names line links the board

When at least one question in this session's scope is open, end every
substantive reply with the names line. When none is, write nothing
about questions at all: no zero count, no remark that the queue is
empty. Copy the line rather than composing it: `list --names-line
--project <projectDir> --session <own-id>` prints it exactly, and prints
nothing at all when the session's scope holds no open question. Its shape:

```markdown
❓ **[5 open questions](<Needs you page>)**: [Q101 store shape](<question page>) · [Q104 port pick](<question page>) · [Q107 icon set](<question page>) and [2 more](<Needs you page>)
```

The bolded count opens the board's Needs you page for the project; each
name opens its question's page on the board; "and [N more]" appears only
past three. Scope: only a session
that has engaged the board writes the line at all (the user's own act:
an `/askerdo` command, a board id typed in a prompt, acting on a board
item; or a kickoff that hands it an id; its own question never engages
it), and it names the OPEN questions of the track the session
holds (with no track, the ones it registered; a resumed track's session
takes its questions over) and the ones it surfaced, blockers
first then oldest. The line neither names nor counts any other open
question, a blocker on another track in the same workstream included: a
session learns of a question it does not own only through the AskerDo
mark and its hover, and a session that owns none prints nothing.
`--names-line` with `--session` prints that scoped line, `--blocking`
its blockers alone, and without `--session` it names
the whole project. Where the AskerDo mod runs, its band carries the queue and no
reply writes the line. Snoozed questions stay off the line until woken.

The links come from the CLI, never built by hand: `boardUrl` on
`register`, `show` and each `list --json` row, and `openSetUrl` on `list
--json`. The local server's shape, for recognition only, is
`http://askerdo.localhost:<port>/<secret>/...`; its old links still land
on the board's pages.

## Alerts, the tray and the notifications page

Every alert is a card in the native tray exe's own popup by the tray
corner (`askerdo-tray.exe`, which the server spawns; on a Mac the
menu bar app `askerdo-tray`, its popup at the top right), in every
state: at the desk, presenting, full screen, away or in quiet time. The
local server raises one from the board's rows as they arrive: a question
opened, closed or woken, and a task done or dropped or a workstream
closed by a session (the ending alerts, work-system.md). A question's
card leads with its name; the line under it names what woke it for a
woken question (`woken by <name of the ended record>, done`, or
`woken by its snooze date`), then the project, the
workstream and the task it holds up where they are known (else its id,
state and workstream, `Q85, blocks work, WS-4 widget-panel`), then its
pick, a link that opens its page on the board (`r/<id>`) and one that
opens its files. A blocking question's card stays until dismissed; the
rest leave after a few seconds unless the pointer is over them. The work
endings name the record and the ending; the collapse summary names how
many more changes came and links the board.

`board/notify.json` holds the settings, one row per alert shape
(`blocking`, `open`, `closed`, `woken`, `task-completed`,
`task-dropped`, `plan-closed` (which a workstream's close reads),
`collapse`), each with `show` and a `sound` (one of the twenty-five
Windows names, or `silent`; a Mac plays the person's own alert sound for
any name), all shown with the default sound by default. A file written
by an older build may carry a `duration` on a row; it loads and is
ignored. Beside the rows:
QUIET HOURS (`quietFrom`, `quietTo`, `HH:MM`; empty is off, a window may
cross midnight, equal ends are off), the PAUSE (`pausedUntil`: `''`, a
stamp, or `until-resume`, set only through the `pause` verb on the
notifications route, which takes `hour`, `tomorrow` for 07:00 the next
day, `until-resume`, or `''` to resume, and refuses `pausedUntil` by
name), `enabled` (the whole channel off, no tray process), `tray`
(`false` hides the icon and leaves alerts flowing), and `editor`, the one
editor a file ref opens in (two templates, `file` and `folder`, a scheme
URL or a command line each, with `{path}`, `{line}` and `{col}`; the
server never runs it, it hands the tray exe a program and arguments; on
a Mac the server runs it itself).
Neither switch refuses an open a person asked for. The files an opener
opened are kept in `board/recent.json` (twenty, files only), and
`board/tray.json` records the running tray.

THE TRAY MENU is rebuilt on every right click: a counts line (`3
blocking, 6 waiting`, `nothing waiting`, or `connecting`), the blocking
questions by name (up to five, oldest first) and the newest waiting
ones, each opening its page on the board; the recent files, each asking
the server to open that ref by record and position; `Open board`;
`Activity`; `Add a PC`, a page of the local server (`<secret>/add-pc`)
whose Mint a code mints a join code through the board with this PC's
token and shows it, its expiry, the board address and a line the new PC
can run, with a copy button (loading the page mints nothing, so a reload
never kills a code already typed on the new PC);
`Notification settings`; `Pause notifications` with `For 1 hour`,
`Until 07:00 tomorrow`, `Until I resume` and `Resume now`; and `Exit`.
The tooltip says the blocking count. A tray that is absent or will not
attach is no tray at all: an alert that finds none is logged
and dropped. The tray's Start Menu entry, `AskerDo.lnk`, opens the board;
the exe's own `--unregister` removes it.

THE NOTIFICATIONS PAGE, at `<secret>/notifications` and in the tray
menu, changes every one of those settings: the master switch, the pause
block, the quiet hours, the eight rows (show, sound with a play arrow,
and a Test button that draws the row's card) and the Openers section. A
change is one POST of one value and the control repaints from what came
back. Test and the play arrow write nothing and pass no gate. No restart
is needed: the server re-reads the file every tick. These settings are
the only gates: Windows' notification switches and do-not-disturb do not
hold back the popup.

## Refresh before telling

Before composing the first names line of any turn that touches the
queue, refresh:

```bash
node ~/.claude/askerdo/cli.mjs list --project <projectDir> --session <own-id> --names-line
```

Scoping keys on the project's shared name: its git remote,
else its main checkout's path, normalized (a worktree is its main
checkout's project), so one repo checked out at two paths on two
machines is one project and two repos sharing a basename never merge;
the short project name is display only. Never re-tell a question the
board says is closed. A `list`, a question `show` or a `surface` wakes
the date snoozes whose day has passed. During long autonomous work
without the mod, re-check the same way between work items: an answer
given mid-flight reaches the work at its next checkpoint instead of
waiting for the next prompt.

Telling a question this session did not register (or re-telling one
after a real gap) goes through `surface <id> --session <own-id>` first:
it bumps `asked` and subscribes this session, so a later answer from
anywhere reaches this session too.

## Typing q

On "q", print what `list --project <projectDir> --blocks` prints: each
open question's block, in the shape it was asked in (its heading, the
bold ask, the kind's body, its answers as a list, each opening with the
composed answer token, the question's number and the answer's letter,
`106a`, `106b`, the recommended one marked `(my pick)`, and last what
waits), one after another, and the open-set link (the Needs you page)
at the end. A session never builds these blocks from JSON. Then
ONE trailing line for what is asleep, read from `list --project
<projectDir> --snoozed --json`: each snoozed question and what it waits
on (a date, a trigger, or the record a linked wake names), and nothing at
all when none is asleep. A snooze whose trigger names, in a wake form, a
record that has already ended carries `ended` (`T-75 is already done`):
nothing will wake it, so the line says so and the reader wakes it. No widgets, no panels: reply text only.
Declining stays typed ("drop Q104"); there are no dismiss controls in
reply text.

## Gated tasks

A question that gates a task names it in `gates`. `show` on the
question names its gates, and while the question is open or snoozed a
gated task names it as what it waits on ("after Q93"), which keeps it
out of its track's ready set. Answering or dropping the question appends a journal paragraph to
each gated task saying how it ended. Registering a blocker that gates a
task tells the session whose run is open on the task and the one holding its
track.

## Placement questions

A session that holds a track files found work on that track at once,
ahead of its `before` or, with none, first among the track's ready work
(`work-system.md`, Creating). Last on the track, or anywhere off it, is asked: the filing call itself registers a
question labelled `placement`, written by the board from the filing, on
the filing session and its held track, not blocking, and creates
nothing. It is a general question asking "Should this be done, and
when?" (or "Should T-12 be done, and when?"). Its why says what is wrong
or missing, what will be done, how big it is, where it was found and
what waits for it, then the session's reason as the recommendation. Each
answer says when the work gets done and by whom; its catch says what
that delays and, on drop, what stays broken. The board's page for the
question also shows the task's whole description.
The options, in order, are do it on this track; put it where asked (the
pick, since that is what the session asks for); on a last on the held
track, ready now and first among the ready work; let's talk where it fits; drop it.
Letters run a, b, c over the rows the question has, so a last with a
`here` reads a to e. When nothing on the held track waits on the
work (the filing names no `here`), the first row is left out: a, put it
where asked (the pick); then b, ready now on a last; then let's talk and
drop it. The question's `placement` key carries the
draft (or the task being moved), both places, the closing review a
ready-now press files before (`ready`, read when asked), where it came
from, and after the answer `outcome` (`here`, `asked`, `ready`, `talk`,
`drop` or `stale`) and `created`.

The answer creates the task wherever it is given (the band, a card,
`/askerdo 345b`, the `answer` tool, the CLI), with no model turn: do it
on this track at the held track's place, put it where asked at the
place asked for, ready now on the held track waiting on no other task,
first among its ready work, before the closing review the question named. Talk, drop, a quiet
drop, a note with no press or a snooze creates nothing; after a talk
the session files the settled place with `question` and the user's
settling words, which the board lets through once. A place whose tasks
have all closed (a ready-now press's closing review among them) answers
`stale`, and the session treats it as talk. The
answer's inbox event names the task created, or the outcome. A track
is not finished or dropped while a placement question of its work is
open.

**A go question** asks a planned set of moves across tracks once. It is
an ordinary question with one option marked `go: true` and a non-empty
`gates`; the board stores the mark as the front key `goOption` and adds
a board line (`shape.board`, returned as `board`) saying what answering
it lets the session do. Only
the user answers it, as a placement question. While the answer stands on
that option and the session has an open run on the open task it gates,
the session's filings and moves land at the place named with no question.
An amend to another letter or the task's close
ends it. `work-system.md` (One question for a planned set
of moves) has the tray's bypass and the Task placement setting beside it.

## Taking back

A session takes back a question it asked itself while it is unanswered:
one asked twice, asked by mistake, no longer needed or seen settled. It
is never the user's answer. The question's status is `dropped` with the
front key `takenBack` (`by`, `at`, `reason`, `stands`, what it `was` and
what it `moved`), and its history line reads taken back. A task it
gates, and a track, task or question that waits for its answer, wait on
`--stands`, another open question of the same session (never a go or a
placement question), or with none named go on, each gated task noting
who took the question back and why. A go-ahead, or a question with an
answer marked `go`, taken back gives no go: nothing it listed may run on
it, no move it would have carried is allowed, it reads closed by the
thread, no go given, and a note on each gated task, and on each parked track
and inbox task that waited for its answer, says to ask anew for a step that
needs one. A placement question taken back files
nothing. An answer the user gives at the same moment wins: `answer` on a
question taken back opens it again and records the answer.

The card and the Questions tab say Taken back with the reason, and
**Bring it back** (or `undo Q-n`) opens it as it was: its gates come back
from the question that stood, a task that went on waits on it again, and a
snoozed one sleeps again. A track its end unparked is parked again and a
question it woke sleeps again, each as it waited (front key `freed`). One
someone acted on since is left as it is, and the undo names it in one line. The
same holds for a dropped question reopened and a placement answer undone.

A to do whose result the session has seen itself is closed the same way with
`--done` (`done` in the tool), its reason saying what the session saw. That
settles an earlier to do that went wrong as the user's Done does, and bringing
it back gives the earlier one its hold again (kept in `takenBack.settled`).
Without `--done` a to do taken back settles nothing but itself.

A board that does not know the kind refuses a to do, so the CLI files it as a
general question with the same steps and two answers and says so; there
either answer lets go, which the second one and the pasted block say. A caller that does not say it draws the kind (the
`x-askerdo-kinds` header) reads a to do as that same general question.

## Answering

One write path: every answer, wherever it happens, lands on the board
through the `answer` verb.

- Said in plain words, for a placement question: the session quotes the
  user's words (the `answer` tool's `words`, `--words` on the CLI) with the
  letter they mean, or with none when they name another place. The mod and
  the local server look for the words in what the user typed since the
  question was last worded, in T3 by T3's own record of who wrote each
  message, and refuse words nobody typed. The words stay on the question
  and on the task filed. `undo Q-n` takes the answer off with what it
  filed, or says why not once work on that has begun. A go question takes
  its token or a press alone.
- Typed in a message: record each token at once (`101b 102a` is two
  answers), through the mod's `answer` tool where it runs (the only way
  to answer a local label), else with
  `answer Q101 --pick 101b --note "why" --session <own-id>` (either flag
  alone is fine; `--session` keeps this session out of the telling,
  since it just saw the answer). `--pick` takes the composed token
  (`101b`), the bare letter (`b`) or, for a question registered before
  the cut, its stored type, and records the stored letter whichever was
  typed; a composed token whose number names another question is refused
  in words rather than filed as free text. `drop Q104 --session
  <own-id>` declines the same way. A durable project decision is also
  recorded on the board as a decision record through `decide` (the
  tool, else the CLI verb): a title stating only what the user chose,
  the session's own picks in the body named as its picks, the user's
  words quoted whole and what it governs; Claude's auto memory is never
  its home. The title, with the restatement in its body, is the
  statement the user confirmed (`confirmed`: the board sets it on a
  record that answers a question with its option, and `decide` takes it
  when the user said yes to the title as worded): tasks, briefs and notes
  carry it and the K-n, and the words stay in the record.
- Anywhere else: the user's chip on the band or a card, `/askerdo 101b`,
  another session, another PC. The board records it through the same
  verb, and each PC's local server writes one line into the inbox of
  every subscribed session (the asking one and each that surfaced it),
  worded like `Q101 (store shape) was answered by the user: 101b. Why: ...`,
  with "in another session" for a session's answer; a pick-less answer
  drops the pick segment. Where the mod runs it hands the line to the
  model at the next prompt or, mid-turn, at the next step; without the
  mod nothing delivers it mid-turn, so the re-checks above are the way
  in. Treat it exactly like a typed answer that arrived late. The board's
  web pages take no answers.
- Changing your mind: `answer Q101 --amend --pick 101a --note "why"
  --session <own-id>` records the new answer on a question that is
  already answered, which the verb refuses without the flag. The `##
  Answer` section then carries the CURRENT answer as its head paragraph
  and every answer it replaced beneath it, NEWEST FIRST, one paragraph
  each reading `Earlier answer, given <when it was given> and replaced
  by the answer above on <when it was replaced>: <that answer>`. Both
  dates ride in the sentence and the direction is said in words, so a
  reader of `show` or of the page knows which answer came first without
  reading anything else. The head of the section is always the answer
  that stands, which is where every reader takes the pick from, and
  nothing once recorded is overwritten. `status` stays `answered`, the
  question keeps its `answered` stamp (it ended when it was first
  answered) and bumps `updated`, one activity row (`amend`) carries both
  picks, and subscribed sessions read "Q101 (store shape) had its answer
  corrected in another session: 101a. Why: ...". It refuses an open,
  snoozed or dropped question in words, and an amendment whose pick and
  note are the ones already recorded writes nothing at all. A correction
  raises no alert: an alert fires on a question opening or closing, and
  an amendment moves neither.

A session explicitly told to wait for an answer may Monitor its own
inbox file (`~/.claude/askerdo/inbox/`) or the question (`show Q101
--head`) and resume the moment it lands. Monitoring is never
self-initiated: an idle window is just a window, and nothing watches the
board or wakes on an answer unless it was asked to.

## Snoozing

Snoozing defers VISIBILITY and resolves nothing. A snoozed question
leaves the names line and the open counts; its page on the board shows
it snoozed with what it waits on. A snooze takes AT LEAST ONE of the
three conditions below and any of them combine, whichever fires first.
It comes back four ways: a date snooze (`--until YYYY-MM-DD`, a bare day
and never a clock) wakes on the first `list`, question `show` or
`surface` once the day has passed; a trigger snooze (`--trigger "after
the beta ships"`) is words nothing reads to wake it: it is passively
re-shown (the `q` view's asleep line names its trigger) and wakes via
`wake Q101`, or plain words in any session; a linked snooze
(`--wake-on T-75`) wakes by itself in the transaction that ends the
record it names; and answering a snoozed question directly is always
allowed and closes it like any other. A trigger worded in one of the
three wake forms the park and the inbox take (`task-completes T-n`,
`track-ends TR-n`, `question-answered Q-n`) is stored as the linked
wake it spells, with no words kept: any ending of that record wakes it,
a dropped task as well as a done one, as a parked track's unpark does,
and the snooze is refused by the same rules as `--wake-on` (a record
no board holds, or one already ended). A reworded payload (`question
edit` on stdin, the `ask` tool's `edits`) wakes a snoozed question
first, by the wake verb's own row, and its answer names what the
snooze waited on so it can be put back; a field edit alone leaves it
asleep.
Ignoring, snoozing, and answering stay three different things: ignoring
changes nothing, snoozing defers visibility, only answering resolves. A
deferral said in a message ("next session handles Q101") is recorded
at once as a trigger snooze carrying that wake condition, so the board
matches the ruling rather than the raised hand dropping on memory alone.

THE LINKED WAKE is `--wake-on <ref>` or `--wake-on <ref>:<status>`,
where the ref is the record this question waits on (a task, a track, a
workstream, or another question; an old plan or thread id names the
track it became) and the optional status is one of that kind's endings. It is
stored inside the snooze beside `--until` and `--trigger`. ANY ending of
the linked record wakes the question: a task done or dropped, a
track done or dropped, a workstream closed, a question answered
or dropped. A named status is recorded and reported but never gates the
wake, because a record that was dropped can never reach the status
somebody named. The wake happens in the ENDING VERB'S OWN TRANSACTION:
the ended record, every question it woke, and one activity row for each
of them (`woken by T-75 done`) land together, so a wake and the
ending that caused it can never come apart. Nothing polls, and no reader
wakes a link. The refusals are by name: a ref no record holds, a
question naming itself, a status that is not one of that kind's endings
(`T-75:blocked`), and a ref that has ALREADY ended, since a wake trigger
names an ending that has not happened yet. A record REOPENED later keeps
the link and wakes at its next ending.

When a linked wake fires, the question raises the same woken alert a
hand wake raises, under the same `notify.json` gates and the same burst
cap; and it tells every session subscribed to the question,
the way an answer does, as one line: `Q93 (linked wakes: which endings
wake) woke in another session: T-75 done.` The date auto-wake tells
them the same way: `Q509 (card header) woke on the board: its
snooze date came.`, an alert once and a line at each session's next
prompt, starting no turn. The hand wake stays silent to the inbox.

## When tooling fails

Fail toward the reply, never toward silence:

- The CLI missing, erroring, or refused: keep the question in-reply, in
  full, and say plainly that the board did not take it; register it
  through the CLI once the cause is fixed. A question is never silently
  lost to a tooling failure, and the same holds for answers.
- The board unreachable (the board host down, or the PC off its network):
  a read comes from this PC's cache and says so once (`the board is
  offline: this read came from this PC's cache`), the band shows the
  board offline, and every write fails plainly (exit 1) with nothing
  queued: keep the question in the reply, say so, and register it when
  the board is back. A write that may have run is read before it is
  tried again. A handoff the board could not take comes back whole in
  the tool's result, and the reply carries it in a fenced block.
- The local server down: the launcher runs each command in its own
  process, straight to the board, with no cache to fall back on. Old
  local links and an alert card's links show the browser's error page, no
  alert is raised and no inbox line is written; when the server is back
  its stream resumes from the saved cursor, so no line is lost or told
  twice. Recovery is starting any session or running the `board` verb.
  The tray goes with it: the native tray exits when its server is gone
  (its stream breaks and its ping goes unanswered twice, exit code 6),
  and an alert that finds no tray is logged and dropped. This is the only place server-down behavior is stated.

## Lifecycle

1. **Registered at ask**: full payload to `register`; the hub ID and
   board link appear in the first telling.
2. **Told**: inline, in full, exactly once; the contract's told-once
   discipline is unchanged.
3. **Surfaced**: shown again (q, a repeat telling, another session);
   `surface` bumps `asked` and subscribes the surfacing session.
4. **Closed**: `answer` or `drop` (typed, or a chip or `/askerdo` where
   the mod runs) fills the Answer section, flips status and tells the
   subscribers.
5. **Graduated**: a durable project decision is also recorded durably
   at close time: a decision record on the board through `decide`, never
   Claude's auto memory.

## Every question call, in full

The question calls past the routine ones in
[askerdo-quick.md](askerdo-quick.md), with the routine ones beside them.

- **Engaged or not:** a session engages the board only through the
  user's own acts (an `/askerdo` command, a board id typed in a prompt,
  acting on a board item) or a kickoff that hands it an id; its own
  question never engages it. Until then the `ask` tool keeps a question
  with the session under a local label (`L1`, answered `L1a`) on the
  card and the band, the mod records an answer given there with no CLI
  call, a typed `L1a` goes through the `answer` tool, and
  on engagement files it on the board (answered ones with their answer)
  and tells its new label once. The mod refuses a CLI `register` from a
  session not engaged and points at `ask`. One left unanswered when the
  session closes is gone.
- **Register before the first telling:** the mod's `ask` tool where it
  runs, else the register pipe, `register --json < payload.json`, with
  the same flat fields the tool takes. Required: `kind` (`look`,
  `choice`, `go` or `general`), `name`, `ask`, `projectDir`, `session`,
  `blocking`, and the kind's own fields (THE SHAPES, above): a look's
  `where` and `try`, a choice's `options` with `then` and its `because`,
  a go's `runs` and `options`, a general's `why`. `ask` is one short
  spoken sentence ending in `?` that names no options; the fields carry
  what answering needs (the items, counts and consequences), never a
  pointer to a report. Usual: `options` as `{type, option, then,
  catch}`, `pick` (a letter, or `null` on purpose; none on a look),
  `waits`, `undo`, `gates` (`T-n`). The result's `board` lines go in the
  block after the kind's body.
- **Its lane:** left out, the track is the one you hold and the
  workstream that track's, else that of the tasks you have in hand,
  else your subscriptions'; several are refused naming the tasks (name
  one), none files it in the project's inbox. The board adds `pc`, the
  asking PC's name. A question belongs to the session holding its
  track, so the session that resumes the track owns it.
- **Rulings:** reopening an answered question takes `revisits:
  ["Q512"]` and a `reversal`, and may share a reply with other questions;
  one that only mentions it takes `cites: ["Q498"]`. An answered
  label bare in the free text without either is refused; an old
  queue's question is named by its title, and a label inside a file
  name or path is not read as one.
- **Answered in chat:** the token is the number plus the letter
  (`106b`), each token typed its own answer: the mod's `answer` tool
  (`id`, `pick`, `note`; `drop` for a decline) where it runs, a local
  label only there, else `answer Q106 --pick 106b --note "..." --session
  <own-id>`; a decline `drop Q106 --note "..."`; a deferral ruled aloud `snooze
  Q106 --trigger "next session"` (or `--until YYYY-MM-DD`, `--wake-on
  T-12:done`).
- **Fix one, never re-register:** `question edit Q106 --workstream
  WS-3` (`--track TR-3`, `--pick b`, `--add-gate T-12`). An open one
  whose ask or options must change is reworded in place, keeping its
  number: the `ask` tool with `edits: "Q106"`, or `question edit Q106`
  with the whole reworded payload on stdin, kind and all (the kind may
  change); tell it again in full.
  Telling one you did not register: `surface Q106 --session <own-id>`
  first.
- An answer made anywhere else reaches your inbox the moment the board
  records it. The web pages take no answers.

### The names line

Not where the mod runs (its band carries the queue). Elsewhere, once the
session has engaged the board (above), end the reply with exactly the line
`list --project <dir> --session <own-id> --names-line` prints; when it
prints nothing, write nothing, never "no open questions".
