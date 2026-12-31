# Settings and rules

Settings shape how Claude replies to you, when a session hands off, how agents are guarded and what working rules every session and agent follows. This page says what each setting does, where its value comes from, and the three places to change one: the Settings tab, the board's settings pages and the `settings` verb.

## Where a value comes from

Every setting has a built-in value. What overrides it depends on whether this PC is on a board, which `/askerdo:configure` sets up (a board on this PC, a Docker board, or one you already have: [Pick a board](getting-started.md#3-pick-a-board)).

**On a board**, values live in profiles: named sets of settings and rule lines, held on records. A profile can be held at five layers, widest first:

|Layer|Held on|Reaches|
|-|-|-|
|default|the board itself|every session on every PC|
|project|a project folder|its sessions on any PC (a project with a git remote travels by the remote; one without, only at that folder)|
|workstream|a WS-n|every track in it|
|track|a TR-n|that track alone|
|task|a T-n|that task alone|

For each setting the narrowest layer whose profiles set it wins; nothing set anywhere means the built-in value. A layer can also drop a profile held wider up, so it stops applying from there down.

A few values stay on this PC even on a board: the board link and token, which the join (or `board here`) sets, the queue, which is `hub` on a board PC, and the folder for the daily copies of a board this PC hosts. Your reply options sit on the profile held on default (a board with none gets one named `personal`), so every PC takes them at its next session start; `config.json` keeps a copy for an offline start.

Two built-in profiles, `guard-on` and `guard-off`, switch the agent guard for a project: `/askerdo guard on` puts one on the project you are in.

**In text mode**, the fallback for a PC with no board (where none can run, such as a Node older than 24 with no board elsewhere to join, or when you decline one), the reply options and the question queue live in this PC's `config.json`, and everything else stays at its built-in value, read only. Your own rules go in the `contract.custom` list.

## The settings

`askerdo settings` prints this list live, with each value and where it comes from.

### Replies

|Key|Label|Built in|
|-|-|-|
|`contract.weather`|Weather icon|on|
|`contract.forecast`|Forecast icon|on|
|`contract.tasks`|Progress lists|on|
|`contract.docs`|Capability docs|on|
|`contract.fold`|The fold|on|
|`contract.decision`|Question shapes|on|
|`contract.diff`|Diff blocks|on|
|`contract.emdash`|Dash ban|on|
|`contract.visual`|Diagrams and charts|on|
|`contract.interactive`|Widgets and forms|on|
|`contract.ids`|Numbers carry names|on|
|`contract.dlg`|Pop-up questions: `blockers`, `free` or `ban`|`blockers`|
|`contract.custom`|Your own rules, a list|none|
|`contract.alias`|Command alias for `/askerdo`|none|

On a board these are set at the default layer only.

### Sessions and agents

|Key|Label|Built in|What it does|
|-|-|-|-|
|`main.on`|Depth meter|on|The session watches how full its context is and says when to hand off|
|`main.window`|Handoff window|30 percent|Where the session starts looking for a clean point to hand off|
|`main.wrap`|Wrap line|40 percent|Where it finishes what is in flight, starts nothing new and writes its handoff|
|`agent.on`|Agent guard|off|Agents get a note to hand back when their context runs deep|
|`agent.soft`|Soft limit|350k tokens|Past this, an agent finishes its step and hands back|
|`agent.hard`|Hard floor|450k tokens|Past this, the note turns urgent|
|`agent.remind`|Reminder step|25k tokens|How often the note repeats past the soft limit|
|`dispatch.inject`|Rules ride every brief|on|The rules in force go with every agent you dispatch|
|`dispatch.stateNote`|State notes|on|Each agent keeps a note of what is done and what is next|
|`dispatch.outputRule`|Short reports|on|Each agent's final report stays under 2000 characters|
|`doctor.drift`|Drift line|on|Home shows one line when the project's rules cite missing files or a retired workflow folder gains files|
|`pointers.knowledge`|Knowledge pointers|on|A session editing a file a knowledge record names is pointed at that record|
|`placement.mode`|Task placement|ask me|Whether a session asks you before it files work last on its track or off it, or lets the model choose the place|
|`placement.times`|Bypass times|15, 60, 240, 480 minutes|The times the tray's Task placement bypass offers, up to 8, each from 1 to 10080 minutes|
|`band.colour`|Band colour|none|The ground of the AskerDo pane's drawn header (none keeps the mark's gradient): none, red, orange, yellow, green, aqua, blue, violet or magenta; a single session's is picked in its own Settings tab and kept on that PC|
|`session.name`|Session name|`{project} · {track}.{leg} {track-name}`|The name a session takes in the app's session list when its first act resumes or starts a track: words and the tokens `{project}`, `{track}`, `{leg}`, `{track-name}`, `{workstream}` and `{workstream-name}`; empty means the built-in pattern|

Task placement is set at any layer, the more specific layer winning, and changes only by your press in the Settings tab or on the board's settings page; `settings set` refuses it. Bypass times is read at the default layer. The tray's **Task placement bypass** menu outranks the setting and writes none of its layers: every session or one session for a time from the list, one session until it ends, or every session until you turn it off. A go answer does the same for one planned set of moves: your yes on a question with a `go` option carries every placement under the task it gates until that task closes. Under any of these a move lands at the place named, another session's running task included.

The drift line is read once as each session starts: it names a path that CLAUDE.md, AGENTS.md or a rule line in force cites and that does not exist, a rule line over 400 characters, and, from the project's conversion map on the board, a cite into a folder the conversion retired and files in such a folder again since the last run. A retired cite or a retired folder holding files closes the line with "run the doctor" and a link to the doctor's runs once the doctor has run, else with `/askerdo:doctor`; a missing cite alone ends with `(/askerdo:doctor)`, and a long rule line alone names neither. It shows on Home only, never on the band.

Knowledge pointers follow the file globs a knowledge record carries (`knowledge new --file`, `knowledge edit --add-file`): an edit of a matching file (or a read or a search, for a glob marked `(read)` or `(search)`, [Concepts](concepts.md)) gets a toast and a one-line pointer naming the record and its title, once per record in a session and in each of its agents; nothing is blocked. Off, knowledge records point at nothing; decisions and procedure cards point either way. The value is read from the rules in force, so a change reaches open sessions at their next prompt.

### Tests

|Key|Label|Built in|Takes|
|-|-|-|-|
|`tests.policy`|Testing|`standard`|`few`, `standard`, `thorough`, `off`|
|`tests.pinWording`|Exact wording in tests|off|on, off|

### Reviews

|Key|Label|Built in|Takes|
|-|-|-|-|
|`review.depth`|Review coverage|`light`|`off`, `light`, `full`|
|`review.tasks`|Review size|5|1 to 1000|
|`review.ignore`|Not counted|none|a JSON list of globs|

The board links each commit to the task it belongs to, and a review task (labelled `review`) covers the code tasks it read. `review.depth` says how much the board makes of it: `off` nothing, `light` a nudge once a track's unreviewed code tasks reach `review.tasks`, `full` the nudge and a track finish held until a review covers its finished code (`track finish --waive "<reason>"` goes ahead). A review reads its own track, or with `--review-scope project` every code task in the project since the last project-wide review. `review.ignore` adds a project's own files to those never counted, such as `["dist/version.json", "src/generated/**"]`. The Settings tab shows them under **Tests**.

### This PC

|Key|Label|Built in|
|-|-|-|
|`queue`|Question queue: `hub`, `text` or `off`|`text`|
|`boardUrl`|Board link, set by the join|none|
|`boardToken`|Board token, set by the join and never shown|none|
|`boardBackups`|Board backups folder, for a board this PC hosts|empty: beside the database|
|`boardContainer`|Docker board container, for a Docker board on this PC|empty: none|
|`answerPresses`|Answer presses: `confirm` or `once`|`confirm`|
|`pluginUpdates`|Plugin auto-update: `ask`, `on` or `off`|`ask`|
|`t3Connect`|Connect T3 threads: `off` or `on`|`off`|
|`t3Build`|Follow T3 updates: `off`, `ready` or `on`|`ready`|
|`t3Builder`|T3 window builder: its address and key|empty: the one on GitHub|
|`t3NewVersion`|New AskerDo versions: `off` or `on`|`on`|

`boardBackups` is where a board this PC hosts is copied each day, keeping the newest 30. Empty means `~/.claude/askerdo/board-host/backups/`, beside the database; a folder in OneDrive, Dropbox or on a NAS share keeps the copies off this PC. It takes a full folder path, creates the folder, and refuses one this PC cannot write (`Board backups folder must be a folder this PC can write, and <folder> is not (<why>)`), writing nothing. `settings unset boardBackups` goes back to the folder beside the database. Copies the board makes before a schema change stay beside the database whatever this says, so a board whose folder is offline still starts. A PC whose board runs elsewhere makes no copies: the board's host keeps its own ([Backups, export and the integrity check](board-setup.md#backups-export-and-the-integrity-check)).

`answerPresses` says what pressing an option on a question card or an answer chip on the band does. At `confirm`, the press opens a strip under the option (on the band, under the question's row) with the note field, **Answer now**, **Queue answer** and **Cancel**; a queued answer stays on this PC, off the board, until **Send** records and delivers every queued answer together ([Queued answers](daily-use.md#queued-answers)). At `once`, the press records the answer straight away and the asking session hears it. `askerdo settings set answerPresses once` writes this PC's `config.json`, board or not; the Settings tab's **This PC** sub-tab sets it too.

`pluginUpdates` is this PC's answer to configure's offer of the Claude app's auto-update for AskerDo, and `ask` means configure has not asked yet. `on` and `off` also set the app's own switch, the one `/plugin` shows under Marketplaces: `autoUpdate` on the AskerDo marketplace's entry in `~/.claude/plugins/known_marketplaces.json`, and on its `extraKnownMarketplaces` entry in `~/.claude/settings.json` when that file has one, every other key kept. When the app knows no AskerDo marketplace (a plugin loaded with `--plugin-dir`), the set is refused and saves nothing. `settings unset pluginUpdates` goes back to `ask` and leaves the switch as it is. At each session start a switch the app no longer holds (a marketplace remove and add drops it) is set back to the saved `on`, and an on or off set in `/plugin` becomes the saved answer. `askerdo status` reports the switch on or off, and neither is a problem.

`t3Connect` is your approval, on this PC alone, for AskerDo to read a T3 thread through T3 when you ask the thread to pick up a track, also after a restart ([Give a T3 thread a track](t3.md#give-a-t3-thread-a-track)). While it is `off`, a thread still picks up the track you name and saves on it, and the panel misses what only T3 knows, such as its agents. Setting it back to `off` stops the reading and keeps the list of threads for the next `on`. It applies on Windows and on a Mac, and the list shows it once T3 is on this PC.

`t3Build` says how this PC gets the AskerDo window for a new T3 version. At `ready` it takes the finished one from AskerDo's page on GitHub, checks its signature and installs it, and never builds. `on` is your yes, on this PC alone, for AskerDo to download T3's public source and the packages its build needs when there is still no finished window after 20 minutes, and to make and check the window itself. T3's windows reload once when it is in, and until then the present window stays. `off` ends a running build and deletes what it kept. It needs the [AskerDo package for T3](t3.md), on Windows or on a Mac.

`t3Builder` names a builder on your own server, asked in place of the one on GitHub. It is one line, the address and the key the builder signs with, as the builder prints it when it starts. After T3 updated, this PC takes the finished window from there and refuses one that key did not sign. When the builder is off or has none, the PC looks again later, and one with `t3Build` at `on` makes its own after 20 minutes. It does nothing while `t3Build` is `off`, and `settings unset t3Builder` asks GitHub again.

`t3NewVersion` says whether AskerDo in T3 looks for a newer AskerDo. At `on` it asks AskerDo's page on GitHub twice a day and sends nothing about you or this PC. The panel then says when a newer version is out, and [installs it when you press **Update**](../t3/install.md#a-new-askerdo-version). At `off` it does not ask and says nothing. It is for a PC with the AskerDo package for T3, on Windows or a Mac.

`boardContainer` names a Docker board on this PC; configure sets it to `askerdo` when it starts one. The first session start of each day then runs the board's own backup inside that container, into its backups volume, keeping the newest 30. A day Docker or the container is not running goes without a copy, with a line in the log. It takes a container name; `settings unset boardContainer` stops the copies.

## Rule lines

The rules in force are the working rules every session reads on each prompt and every agent gets with its brief (while `dispatch.inject` is on). They are built from:

1. The lines the test and dispatch settings write, such as the few-tests rule.
2. The built-in lines, each with a short name (a slug) such as `lay-out-first` or `run-it-first`.
3. Rule lines of your own on your profiles.

A rule line is a slug, the rule in plain words (at most 400 characters), and who it is for: the session, its agents, or both. A narrower layer's line with the same slug replaces the wider one, and a drop switches a line off by its slug at that layer and below; dropping the drop brings it back. A line made from one of your rulings (`--from`) changes only with a newer ruling.

To see exactly what a session or agent gets for a record:

```sh
node "$HOME/.claude/askerdo/cli.mjs" profile show-effective TR-12 --rules
```

## When a change takes effect

|Setting|Takes effect|
|-|-|
|Reply options|Your next session, or this one after `/clear`: the save rewrites the output style at once. Your other PCs take it at their next session start.|
|Command alias|Your next session, or this one after `/clear`.|
|Depth and agent guard settings|Within seconds in every open session.|
|Test and dispatch settings, rule lines|From your next prompt in every open session, and in every agent dispatched after it.|
|Task placement|At once: the board reads it on each filing.|
|Band colour|Within seconds on the pane header of every open session it reaches, a session's own at once.|
|Session name|The next session whose first act resumes or starts a track; a session already named keeps its name.|
|Board link and token|When this PC joins a board.|
|Board backups folder|The next copy: `askerdo backup`, or the next day's own.|
|Docker board container|The first session start of the next day.|

## Changing a setting

### The Settings tab

Open the AskerDo pane with `/askerdo pane` and pick Settings. It works on a board and in text mode.

- Six sub-tabs, Replies, Sessions, Agents, Tests, Rules and This PC, each with one line saying what is in force there and how many settings you changed.
- Each setting shows its label, one line on what it does, its control and a scope chip saying where its value comes from: built-in, everywhere, this project, this workstream, this track only, this task only, or this PC.
- A fold under each setting holds what changes, an example, when it takes effect and the CLI command for it.
- On a board, a picker chooses the layer a change is written at, and Remove from this layer takes a value off so the next layer down applies.
- The Rules sub-tab adds a rule line (a name, the rule, and who it is for), removes one, and brings back a built-in line you dropped.
- Changed only filters to the settings you changed.

A refused value says why in the setting's own words and writes nothing.

### The board's settings page

On a board, the same settings are a web page at `/settings` on your board, after `askerdo login` signs your browser in. Chips at the top choose where you are setting: Everywhere (your default profile), a project, a workstream or one of its tracks. Every control is a plain form, so it works with scripts off. A reply option saved there reaches each PC at its next session start, `/clear` included; the other settings take effect as the table above says.

A phone signs in by QR code: on a board, the Settings tab's **This PC** sub-tab has **Sign in a phone**, whose **Show a sign-in code** draws a single-use link to the board's web views for the phone's camera, and `askerdo login --qr` prints the same code in the terminal. The link signs in one phone, once, within five minutes. It goes by an address a phone on the same network opens: the board's own address, or for a board this PC reaches on loopback or by a bare PC name (which phones do not resolve), this PC's network address the board answers on, or the address that name resolves to. With no such address the card says so and draws no code.

### The settings map

The map shows where a setting comes from and what a change would reach. On the board's settings page, choose **Explore the settings map**. Search by name or label, or press any neighbour to bring it to the centre. The back arrow retraces your steps.

- **Where a value comes from.** Each control names its source. **Set here** means this place sets it, and **Reset** makes it follow the wider setting again. **Built-in default** means nothing sets it.
- **A workstream in several projects.** **Preview in project** shows what applies in each one. Changing the preview changes no setting.
- **Raised limits.** When a Handoff window or Soft limit reaches the line above it, the control keeps the number you set and shows the limit in force beside it.

To change something, pick a value or **Reset**. A review shows the result, the places it reaches and how many keep their own value. Nothing is saved until you confirm. When the value belongs to a shared profile, the review says who else it changes, and the button reads **Confirm shared change**. If someone changed the same settings meanwhile, reload the map and look again.

### The settings verb

```sh
node "$HOME/.claude/askerdo/cli.mjs" settings
node "$HOME/.claude/askerdo/cli.mjs" settings set main.window 25
node "$HOME/.claude/askerdo/cli.mjs" settings set contract.forecast off
node "$HOME/.claude/askerdo/cli.mjs" settings set tests.policy thorough TR-12 --at track
node "$HOME/.claude/askerdo/cli.mjs" settings unset main.window
node "$HOME/.claude/askerdo/cli.mjs" settings rule add no-force-push --text "Never force-push." --for agents
node "$HOME/.claude/askerdo/cli.mjs" settings rule add audit-ground --text "Read every account record before you judge one." --for agents:audit
node "$HOME/.claude/askerdo/cli.mjs" settings rule drop lay-out-first
```

- `settings set` writes into the profile that sets the value now, or your default profile when it is built in. `--at` picks a layer instead, with the record after the value: the profile held there that sets it, else the one held there, else a new one named `settings-<record>`.
- `settings unset` takes a value off the layer that sets it now, so the next layer down applies.
- `settings rule add` and `drop` work on your default profile, so they reach every session; `clear` takes a slug off a profile.
- `--for` is `session`, `agents`, `both` (the default) or `agents:<role>`. A role is one word: a subagent type (`explore`, or your own agent definition's name) or a label on the task an agent is dispatched on (`review`, `audit`). A role's line rides only the brief of an agent of that type or on a task with that label, after the lines for every agent; the session's block and `AGENTS.override.md` never carry it. The pane's and the board page's Add a rule line take the role in their Role field, beside For agents.
- `settings set boardBackups <folder>` and `settings unset boardBackups` write this PC's `config.json` alone, on any PC; the folder takes effect once this PC hosts the board. `boardContainer` is written the same way.
- In text mode, a reply option or the queue is written to `config.json`, and the output style is rewritten on the spot.

In text mode there is no `~/.claude/askerdo/cli.mjs`: change a setting in the Settings tab of the AskerDo pane (`/askerdo pane`, then Settings).

### Profiles by hand

The `profile` verbs work on named profiles directly:

```sh
node "$HOME/.claude/askerdo/cli.mjs" profile define quick-merge --set tests.policy=few --set main.window=25
node "$HOME/.claude/askerdo/cli.mjs" profile add WS-16 quick-merge
node "$HOME/.claude/askerdo/cli.mjs" profile rule-add quick-merge small-commits --text "Commit at each green checkpoint."
node "$HOME/.claude/askerdo/cli.mjs" profile rule-drop quick-merge lay-out-first
node "$HOME/.claude/askerdo/cli.mjs" profile rule-rename quick-merge small-commits --to green-commits
node "$HOME/.claude/askerdo/cli.mjs" profile rule-undo quick-merge 812
node "$HOME/.claude/askerdo/cli.mjs" profile show-effective TR-12
node "$HOME/.claude/askerdo/cli.mjs" profile list --rules
node "$HOME/.claude/askerdo/cli.mjs" profile remove WS-16 quick-merge
```

A profile name is lowercase letters, digits and dashes, at most 40. `profile show-effective` prints each setting in force for a record with the profile and record it came from, and which records along the way hold or drop a profile.

`profile rule-add` on a slug the profile already holds replaces that line and prints the words it replaced; `profile rule-undo` puts them back. When two profiles held on one record set the same setting, the one added or changed last wins, and the command says which one it wins over. `profile list --rules` shows each slug with its words. `profile rule-rename` moves a line to a new slug with its words, audience and ruling. A line from a ruling changes only with a newer ruling, except that the session that made a change puts it back with `profile rule-undo <profile> <n>`, the history number the change printed; another session's change stays locked.

## Task placement

A session files work it finds on the track it holds at once, ahead of what needs it or, when nothing waits on it, first among the ready work; last on that track or anywhere off it, it asks you first. Three roads take that question away, each yours to turn on:

- **A go answer.** A planned set of moves across tracks is asked once, as one question. Your yes carries every placement under the task it gates until that task closes.
- **The tray.** The tray's right-click menu has **Task placement bypass**: every session or one session, for a time from your list, one session until it ends, or every session until you turn it off. Any tray switch outranks the setting.
- **The Task placement setting.** On the Settings tab's Sessions sub-tab: `ask me`, the built-in, or `let the model choose`, at any layer, the more specific layer winning. It changes by your press.

Under each road a move lands at the place named, another session's running task included, and agents draft lists of moves that their session applies.

## Related

- [Reply rules](reply-rules.md): every reply rule with an example, and which settings change which rules.
- [Getting started](getting-started.md): the first setup with `/askerdo:configure`.
- [Troubleshooting](troubleshooting.md#backups): a daily copy that failed, and where its log line is.
- [Concepts](concepts.md): workstreams, tracks, tasks and how profiles fit in.
- [CLI reference](cli.md): every `settings` and `profile` verb in full.
