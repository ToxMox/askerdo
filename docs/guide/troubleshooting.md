# Troubleshooting

What to check when AskerDo stops answering the way it should: the board is offline or will not start, a backup, restore or move went wrong, alerts stopped, a phone gets no sign-in code, a track belongs to another session, or this PC's local server is stuck. Every fix starts from a log; the table at the end says where each one lives.

The commands below use the launcher every PC on a board has, `node "$HOME/.claude/askerdo/cli.mjs"`. Setting up is covered in [Set up a board](board-setup.md) and [Add a PC](add-a-pc.md).

## Start with `askerdo status`

One command checks AskerDo on this PC and prints a line for each part: the store, the saved settings and the board join, the board, this PC's local server, the tray (on a Mac, the menu bar app), whether this session runs a copy a plugin update replaced and, for an AskerDo installed as a git checkout, whether that checkout is behind its remote branch. Every problem comes with the one command or step that fixes it, the most telling one first.

```sh
node "$HOME/.claude/askerdo/cli.mjs" status
```

On a PC that has AskerDo only from its package for T3, the command is the one below. It prints a short list, and `--t3` or `--json` gives every detail. For the panel and your threads, run the same line with `check` in place of `run status`.

```powershell
& "$env:LOCALAPPDATA\AskerDo-T3\askerdo-t3.cmd" run status
```

On a Mac, in Terminal:

```bash
~/.askerdo/AskerDo-T3/askerdo-t3 run status
```

In the desktop app you rarely need to type it: while something is wrong, the status row shows an amber monitor naming the part, its card the first problem with its fix, and a press runs the fix where one command does it; Home lists the problem with its fix ([The status line](daily-use.md#the-status-line)).

When it says nothing is wrong and AskerDo still misbehaves, the sections below go further. `--json` gives the same readout as data.

## The board is offline

**What you see.** The band and the Tracks tab say `Board offline: drawn from this PC's last copy`; a CLI read ends with `the board is offline: this read came from this PC's cache`; a write fails with `the board at http://<server>:17480 is unreachable (ECONNREFUSED)`.

Reads keep working from this PC's cache. Writes are never queued: a refused write did nothing, so run it again once the board is back. One message is different: `it may have run, so it was not sent again; check before trying again` means the write left this PC and no answer came back. Read the record first, then decide.

**What to run.**

1. From the PC, ask the board directly, at the address in `boardUrl` in this PC's `config.json` (`http://127.0.0.1:<port>` for a board on this PC):

   ```sh
   curl -s <board address>/health
   ```

   An answer like `{"ok":true,"protocol":3,"seq":4182,"version":"0.8.16"}` means the board is up and the trouble is between it and this PC: check the address, the network, or a firewall on the server.

2. No answer: look where the board runs. A board on this PC: see [The board on this PC does not start](#the-board-on-this-pc-does-not-start). A Docker board: on its host, look at the container.

   ```sh
   docker ps -a --filter name=askerdo
   docker logs --tail 50 askerdo
   ```

   A stopped container starts with `docker start askerdo`. An error at start (a schema migration, a disk full, a database it cannot open) is in the log; the [restore steps](board-setup.md#restore-a-backup) bring back the last good copy.

3. The board is up and this PC still says offline: the local server keeps retrying its event stream on its own. `node "$HOME/.claude/askerdo/cli.mjs" board` shows it is running; `~/.claude/askerdo/log` has a `local board: offline: <why>` line, and `local board: online` once it reconnects.

**Other refusals from the board.**

|Message|Cause|Fix|
|-|-|-|
|`the board does not know this token (revoked or never issued)`|This PC's token was revoked or replaced (a `token new` for the same device name revokes the old one).|[Put this PC back](add-a-pc.md#put-a-pc-back-on-the-board) under the name it joined with, which writes the new token over the old one. Configure offers a join only to a PC with no token saved, so it skips this one. With no other PC on the board, mint a fresh token with `token new <this PC's board name>` on the box and save it here with `join http://<server>:17480 --token <token>`.|
|`update AskerDo on this PC: the board speaks protocol 3 and this PC 2, so the board refuses it`, or `update the board server: it speaks protocol 2 and this PC 3, ...`|The plugin and the board are on releases with different protocols, so the board refuses every call from this PC. The status row's amber chip and Home show it, and `askerdo status` lists it.|Update the side the message names: on this PC `claude plugin update askerdo@askerdo`, then a new session; the board by its [Upgrade](board-setup.md#upgrade) steps (a board on this PC: `askerdo board --restart`).|
|`board not configured: this PC is on no AskerDo board yet ...`|This PC has no board address saved.|Your first PC: [a board on this PC](board-setup.md#a-board-on-this-pc). A further PC: [Add a PC](add-a-pc.md), with or [without Claude Code](add-a-pc.md#join-without-claude-code). One that was on the board before: [put it back under its name](add-a-pc.md#put-a-pc-back-on-the-board).|
|`this join code is unknown, used or expired`, or another refusal from `join`|The code, the device name or the address does not fit.|[When a join is refused](add-a-pc.md#when-a-join-is-refused). Nothing was saved.|

## The board on this PC

A board on this PC runs as a child of this PC's local server, from the folder `~/.claude/askerdo/board-host/`: its database `askerdo.db`, `backups/`, `host.json` with its port, and `board.log`. How to set one up, back it up, restore it and move it is in [A board on this PC](board-setup.md#a-board-on-this-pc); this section is for when one of those goes wrong.

### `board here` refuses

`askerdo board here` (what configure runs for a board on this PC) checks two things before it writes anything:

|Message|Cause|Fix|
|-|-|-|
|`this PC is already on the board at <address>, so it hosts no second one`|This PC's `config.json` (or `ASKERDO_BOARD_URL`) already names a board.|Nothing to fix: this PC uses that board. To host one here instead, [take this PC off its board](add-a-pc.md#take-a-pc-off-the-board) first.|
|`the board needs Node 24 or later, for node:sqlite, and this PC runs Node <version>: the board cannot run here, and the text queue stays as it is`|The board's database needs `node:sqlite`, which Node 24 brought.|Install Node 24 or later on the plain `PATH` and run it again, or pick a Docker board or join one you have ([Pick a board](getting-started.md#3-pick-a-board)). Declining both leaves [text mode](#node-older-than-24-text-mode).|

Past those two, a run that stops part way keeps what it made, and `board here` run again picks up the same database and port:

|Message|Cause|Fix|
|-|-|-|
|`... this PC's local server, which starts the board, did not come up: <why>; askerdo board here again once it runs`|The board's files are made, but the local server that runs it is not up.|See [A stuck local server](#a-stuck-local-server), then `board here` again.|
|`the board did not answer on http://127.0.0.1:<port> within 15s: its log is <folder>/board.log; ...`|The board started and stopped, or is slow to open its database.|Read `board.log` (below), then `board here` again.|
|`the board database at <file> did not take a token: <why>`|Making this PC's token in the new database failed.|The reason follows; `board here` again once it is fixed.|

### The board on this PC does not start

`node "$HOME/.claude/askerdo/cli.mjs" board` says so: `this PC hosts the board at http://127.0.0.1:<port> (not answering: its log is <folder>/board.log)`. The local server starts the board within a second of its own start, and starts it again whenever it exits: after 1 second, then twice as long each time, up to a minute. So a board that stays down keeps failing, or is held stopped on purpose. Read, in order:

1. **`~/.claude/askerdo/board-host/board.log`**, the board server's own output: a database it cannot open, a disk full, a schema migration that failed. A Node older than 24 running the local server stops it here too, since the board runs on the same Node (on Windows, the `node.exe` the logon task saved).
2. **`~/.claude/askerdo/log`**, the local server's `board host:` lines:

   |Line|Meaning|
   |-|-|
   |`board host: started the board on 127.0.0.1:<port> (pid <n>, database <file>)`|It started.|
   |`board host: the board exited (<code>); starting it again in <n>s`|It keeps failing: `board.log` says why.|
   |`board host: port <port> answers, but not a board this server started; it is left as it is`|Another program, or a board started by hand, holds the port. Stop it; the local server tries again on its own.|
   |`board host: held stopped for a restore` or `for a move to <address>`|A restore is running, or a [move is under way](#a-move-left-half-done).|
   |`board host: the board did not start: <why>`|The process could not be started.|

3. **No local server, no board.** The board stops with its local server, so a stuck local server is the board's trouble too: see [A stuck local server](#a-stuck-local-server).

### Backups

The board is copied into its backups folder once a day, at the first Claude Code session start or by this PC's local server, and the newest 30 copies stay. Each copy logs a line in `~/.claude/askerdo/log`:

```text
board backup: <folder>/askerdo-2026-11-03.db (3604480 bytes; the newest 30 kept in <folder>)
```

A failed copy logs `board backup failed, and it is tried again: <why>` and leaves the day open, so the local server tries again within the hour, and so does the next session start; nothing else is held up. The usual cause is a backups folder that is not there at the moment: a NAS share not mounted, a sync folder signed out. Bring the folder back, or go back to the folder beside the database and take a copy at once:

```sh
node "$HOME/.claude/askerdo/cli.mjs" settings unset boardBackups
node "$HOME/.claude/askerdo/cli.mjs" backup
```

Copies the board makes before a schema change always stay beside the database, in `board-host/backups/`, whatever the setting says. On a PC whose board runs elsewhere, `backup` is refused and names the command to run on the board's host; a [Docker board](board-setup.md#backups-export-and-the-integrity-check) keeps its own copies. The `boardBackups` setting itself is in [Settings and rules](settings-and-rules.md#this-pc).

### Restore

`askerdo restore` with nothing after it lists the copies in both folders, newest first; `askerdo restore <date or file>` puts one back. It holds the board stopped, folds the write-ahead log into the live database so that file alone holds every write, moves it (with any `-wal` and `-shm` left) into `board-host/before-restore/<stamp>/`, copies the copy in, and runs the integrity and foreign key checks:

|It says|What happened|Next|
|-|-|-|
|`restored <copy> as <database>; it passed the integrity check, and the files it replaced are kept in <folder>`|The board runs on the copy. Every PC on it starts over from the copy on its own; changes made after the copy are gone.|To go back, restore the kept file: `askerdo restore <folder>/askerdo.db`.|
|`<copy> failed the integrity check (...), so the board kept its own files`|The copy is damaged. The old files were put back; nothing changed.|Try an older copy.|
|`no copy dated <day> in <folders>`|No copy has that date.|`askerdo restore` lists what there is.|
|`the board on this PC is held stopped for a move to <address>, so it takes no restore now`|A move is under way.|Finish it or cancel it ([below](#a-move-left-half-done)).|
|`the board on <address> did not stop, so nothing was restored`|The running board would not stop.|Its `board.log`, then try again.|

Each answer ends by saying whether the board answers again. A restore that crashes part way never keeps the board down: its hold lapses with its process. The steps are in [Restore](board-setup.md#restore); a Docker board's are in [Restore a backup](board-setup.md#restore-a-backup).

### A move left half done

`askerdo board move <new address>` takes two runs ([Move to a server](board-setup.md#move-to-a-server)). Between them the board on this PC is held stopped on purpose, so nothing is written after the copy, and the hold lasts across restarts. While it holds, sessions on this PC read from the cache, their writes fail, and `~/.claude/askerdo/log` has `board host: held stopped for a move to <address>`.

- **To finish:** restore the copy the first run printed on the new board, start it, and run `board move <new address>` again. Run before the new board answers with this PC's token, it prints the same copy and steps again. `the board at <address> answers with this PC's token but holds an older copy` means the new board runs on something older than that copy: restore it there, then run the move again.
- **To give up:** `node "$HOME/.claude/askerdo/cli.mjs" board move --cancel` drops the move and starts the board here again (`the move to <address> is dropped; the board on this PC answers again at ...`). `no move is under way on this PC` means there is nothing to drop.

Once the second run succeeds, this PC is on the new board, the board here no longer starts (`host.json` becomes `moved.json`), and its folder stays as it was. A later `board here` starts on a fresh database and sets the moved one aside in `board-host/moved/<stamp>/`.

### Node older than 24: text mode

Only a board run with Node needs Node 24: the hooks, skills and CLI on a PC run on any recent LTS, and a PC joined to a Docker board or another PC's board runs on whatever Node it has. When no board can be had, or you decline one, configure leaves the PC in text mode: questions wait in a file per project under `.claude/questions/`, and you answer by typing the token in chat. Text mode has no band answer chips, no tracks or handoffs, no profiles and no rules in force. Run `/askerdo:configure` again after installing Node 24, or once there is a board to join, to put the PC on one.

## Notifications stopped

Alerts on Windows go through the tray's popup, and on a Mac through the T3 package's menu bar app, which this section calls the tray too. They pass four gates in order, and the first that holds drops the alert: notifications switched off, a pause, quiet hours, then that kind of alert switched off.

1. **A pause.** Right click the tray icon: the menu reads `Paused until 15:40` (or `until I resume`) while a pause holds. Choose **Pause notifications**, then **Resume now**. A timed pause lapses on its own.
2. **The settings page.** The tray's **Notification settings** opens it. Without the tray, take the address `board` prints and add `notifications`:

   ```sh
   node "$HOME/.claude/askerdo/cli.mjs" board
   ```

   ```text
   board running at http://askerdo.localhost:17435/<secret>/
   ```

   Open `http://askerdo.localhost:17435/<secret>/notifications`. The page shows the master switch, quiet hours, the pause, and each kind of alert with its switch and sound, then the destinations (below). Its test button sends a card that skips every gate, which tells a gate apart from a broken popup.
3. **No tray icon.** The tray runs only while the local server runs. If you chose **Exit** in its menu, it stays away until the local server next starts (`~/.claude/askerdo/log` says `tray: the tray was exited by the person`): restart the local server (below). A log line `tray: no exe at <path>` means the plugin's `assets/askerdo-tray.exe` is missing, and `askerdo status` says the tray program is missing from this AskerDo copy: update AskerDo (`claude plugin update askerdo@askerdo`) and start a new session. The tray runs from a copy of that exe in `~/.claude/askerdo/board/tray/`, so a plugin remove or reinstall never meets a running exe in the plugin's folder. On a Mac only the T3 package brings the program, so there is no icon until that package has run there.
4. **An alert shows on a Mac but makes no sound.** Alerts there follow the Mac's alert volume. Turn it up in **System Settings**, **Sound**, under **Sound Effects**.

The settings live in `~/.claude/askerdo/board/notify.json`; `pausedUntil` is the pause. On Linux, and on a Mac without the [T3 package](../t3/install.md), there is no tray and every popup alert is dropped with one log line (`notify: unavailable on this platform`); the destinations below still send there.

## Notification destinations

A destination sends the same alerts somewhere off this PC: a phone through Pushover or ntfy, a Slack or Discord channel through its webhook, or any service one HTTP call reaches (a generic webhook, a self-hosted server on your network included). Each PC keeps its own: a destination, its keys and its options live in this PC's `~/.claude/askerdo/board/notify.json` (readable by you alone) and never reach the board, so set each PC up on its own. The local server sends, with or without the tray. It has been measured on Windows only: on macOS and Linux it has no measured run.

Set one up under **Destinations** on the notifications page: **Add** a kind, fill in its form, then press **Test**, which sends one sample message past every gate. Each card picks its events, whether it sends always or only while you are away, and full or discreet words (discreet names the kind of alert and nothing else). A key shows only as set or not set, and leaving a key field empty on an edit keeps the stored one; **Clear** beside an optional one (ntfy's token, a webhook's headers) removes it. A server address that is not a key (ntfy's server) cannot carry a sign-in (`user:password@`), since the page shows it. The same from a terminal, the destination as JSON on stdin so a key never sits in the shell's history:

```sh
askerdo notify list
echo '{"kind":"ntfy","topic":"my-topic"}' | askerdo notify add
askerdo notify test d-4f2a1c
```

`notify set <id>` takes the fields to change the same way (`null` for an optional key clears it), and `notify remove <id>` removes one. A PC with no local server says there is nothing to send from.

The master switch, a pause and the quiet hours hold every destination too, so a Test that arrives proves the destination works and nothing more. While one of them holds, the top of the Destinations section says that nothing is sent to your destinations right now, which of the three holds (a pause with its end, as in "paused until I resume"), and that Test still sends; `notify list` ends with the same line. With none of them holding there is no line.

Away means away from this PC: no keyboard or mouse input for the minutes the page sets (3 unless changed, 1 to 60), or a locked screen. The tray reports it to the local server every 10 seconds. With no fresh report (no tray, an older tray, or a tray that cannot read the idle time while the screen is unlocked) the page says this PC cannot tell, and a destination set to send only while away sends then too, so an alert is never lost to a PC that cannot tell.

A session waiting on you alerts in two cases: its reply ends on the raised hand, or a permission prompt has waited unanswered for a few seconds, an agent's included. The title names the track (else the project) and, for a prompt, the tool it asks to use. Each prompt that waits sends its own alert, and so does each new wait after you last typed in the session; replies inside one wait send once. Where an organization's guard keeps the mod's classic hooks off, a permission prompt raises no alert; a reply that ends waiting on you still does. The same alert is not sent twice to one destination within 10 minutes, unless the first did not get through. Each alert is sent by one PC: an alert a session posts (a handoff, a session waiting on you, a depth mark) by the PC that session runs on, and an alert a board change raises (a question opening, waking or settled, a task or plan ending, a parked track woken by its event) by the PC the change came from. A change made on a PC with no local server (one in text mode) is sent by the PC of the session that asked the question, or for a track by the PC of the session that last held it. A change no PC with a local server can be told to send is not sent, with one line in the log. A woken question, a blocking one too, is the **a snoozed question woke** event. Taking or resuming a parked track yourself sends nothing. When a question is answered, dropped or snoozed, what was sent for it is taken back where the service allows: ntfy clears the notification (a self-hosted ntfy older than 2.16.0 cannot), Discord strikes the message through, and Pushover cancels an emergency's repeats.

|What you see|Why|What to do|
|-|-|-|
|Nothing arrives, and the page shows no failure|A gate holds it: notifications off, a pause or quiet hours (the popup's own switch for a kind does not hold a destination); the event is not ticked on the card; or the card sends only while away and this PC says here|Press **Test**: it skips every gate, so a sample that arrives means a gate held the alert|
|The card reads **Paused by a failure** and `askerdo status` names it|The service refused a send for good (a wrong key, a webhook deleted), so the destination sends nothing more rather than get this PC's address blocked; the popup said so once, and the card shows the service's reason (for a webhook, the start of its answer)|Fix the field and save, or press **Test** once the service takes it: either ends the pause|
|`destinations: ... dropped a message` in the log|The service did not answer within 10 seconds, or answered busy, twice; nothing is queued across a restart|Nothing, unless it keeps happening: then check the service is up|
|`destinations: not sent, no PC that runs a local server is its sender`|The board change came from no known PC, or from a PC in text mode, and the session behind it is not on a PC with a local server either|Nothing: a missed message is preferred to two PCs sending the same one|

A message links the record's page on the board only when this PC's board address is one another device can open (not `localhost`, `127.0.0.1`, `0.0.0.0` or `::1`). On Slack and Discord a long message is cut in its body, so the link always arrives, and Slack shows `<`, `>` and `&` in a name as written, never as a mention or a link. No log line carries a URL, a token, a topic or a user key.

## A phone gets no sign-in code

`askerdo login --qr`, and **Show a sign-in code** under **Sign in a phone** on the Settings tab, draw a code only for an address a phone on the same network opens ([Settings and rules](settings-and-rules.md#this-pc)).

|What you see|Why|What to do|
|-|-|-|
|`the board on this PC answers this PC alone (127.0.0.1), so no phone can reach it: ...`|A board on this PC listens on loopback only.|Put it on a server first, as the message says.|
|`no address a phone can open: this PC reaches the board at <host>, ...`|This PC reaches the board on loopback or by a bare PC name, which phones do not resolve, and the board answers on none of this PC's network addresses. Addresses on virtual adapters (VMs, WSL, Docker, VPNs) are never offered. On a Hyper-V external switch the PC's network address sits on a `vEthernet` adapter, which counts only while it holds the default route and no physical adapter has a private address.|Check the board answers on this PC's network address: `curl -s http://<address>:<port>/health`. On a Hyper-V PC, `route print -4 0.0.0.0` should name that address in the Interface column of the default route with the lowest metric; a VPN that takes the default route hides it, so sign the phone in with the VPN off.|

## A track another session holds

A track is held by one session at a time. Resuming one that another session holds tells you who holds it and since when (`TR-12 is held by a session on <device> (took it today 09:12, last active 11:40)`) and changes nothing until you choose a move:

|Move|Command|What happens|
|-|-|-|
|Take it over|`/askerdo resume TR-12 --take-over`|This session holds the track; the other session is told at its next prompt.|
|Splinter|`/askerdo resume TR-12 --splinter "<name>"`|A new side track starts from it, held by this session; the reply says whether the original was parked behind it.|
|Read only|`/askerdo resume TR-12 --read-only`|The kickoff, to read; nothing is held.|

A holder that has done nothing on the track for 12 hours reads `quiet since <time>` on the shelf, and the shelf's resume for it is the take-over. Take over a live holder only when that session is gone or you mean to move the work: both sessions writing the same track's handoff is what the hold prevents.

## A track will not finish: a review is due

At the full review depth, `track finish` is refused while finished code on the track sits after its last done review, or the track has no review at all; the refusal names the tasks. A commit after a done review counts here too: the review stays done, and the track waits for a later review to read the new work.

|Move|Command|What happens|
|-|-|-|
|Review it|a review task on the track (labelled `review`), then complete it|It covers the unreviewed code tasks before it, and the finish goes ahead.|
|See what waits|`askerdo coverage TR-12`|Each code task with the review that covers it, and why a review is due.|
|A commit on the wrong task|`askerdo commit move <sha> --to T-n --reason "..."`|The commit counts for the task it belongs to.|
|Finish anyway|`askerdo track finish TR-12 --waive "<reason>"`|The track finishes; the reason goes to its journal and the activity log.|

`review.depth` at `light` (the default) never holds a finish; [Settings and rules](settings-and-rules.md#reviews) has the settings.

## A stuck local server

Each PC's local server serves the CLI, the mod and the tray. Start it, or see why it will not start:

```sh
node "$HOME/.claude/askerdo/cli.mjs" board
```

|It says|Meaning|Fix|
|-|-|-|
|`board running at ...`|It answers and runs this plugin version.|Nothing to fix here.|
|`board started at ...` or `board replaced at ...`|It was down, or an older version was running, or one whose code changed under it since it started, and a fresh one started: on Windows through the scheduled task, on a Mac through its login item, on Linux as a detached process. An older version that does not stop when asked is ended by its process id.|Nothing to fix.|
|`port <n> is held by another process`|Another program listens on this PC's AskerDo port (in `~/.claude/askerdo/board/port`).|Stop that program. Or delete `~/.claude/askerdo/board/` so a new port and secret are picked; links minted before then stop working.|
|`a live update holds the board until it finishes`|A plugin update is swapping files.|Wait; the hold lapses on its own.|
|`the scheduled task "AskerDo board" could not be registered` or `could not be run`|`schtasks` refused; its own words follow.|Check the task: `schtasks /query /tn "AskerDo board"`. Run it by hand: `schtasks /run /tn "AskerDo board"`.|
|`the login item ... could not be written` or `could not be started`, then `the local server was started without it`|On a Mac: the server runs, but nothing starts it at the next login. `launchctl`'s own words follow. It is also what you see over SSH with no one logged in at the Mac's screen, or when AskerDo is switched off under System Settings, General, Login Items.|Log in at the screen or switch it on there, then run `board --restart`. `launchctl print gui/$(id -u)/com.toxmox.askerdo.board` shows what launchd holds.|
|`the server did not answer within 10000ms`|The task ran, but no server came up.|The task runs the `node.exe` saved when it was registered, or the one on the `PATH` a logon sees when that file is gone: `schtasks /query /tn "AskerDo board" /xml` shows the saved one after `--node`. While the local server is down, `board` saves the `node.exe` that runs it when that differs, so run `board` again; with none saved and none on that `PATH`, install Node with its installer, which puts it there.|

**It answers but misbehaves** (the band stays stale, answers stop arriving): restart it.

```sh
node "$HOME/.claude/askerdo/cli.mjs" board --restart
```

It says `board restarted at ...`. The restart asks the running server to stop through its own route, which closes the tray and every stream first, lets the calls already running finish, and stops a board this PC hosts with it; a server that does not stop within a few seconds is ended by the process id in `~/.claude/askerdo/board/local.json`, once that process is Node running `board-server.mjs`. Then a fresh one starts on the same port, so links keep working, and it starts the board again within a second. On Windows, ending the scheduled task (`schtasks /end`) stops nothing: the task only launches the server and is over at once. When a file of the plugin copy it runs changes under it (a checkout of the plugin moving to new commits), the local server sends every later CLI call back to run in its caller, so no call answers from the old code; the live store's server then restarts itself through the same steps once the files settle, and `askerdo status` reports one that has not yet. In a session a plugin update replaced, `board --restart` refuses with `this copy was replaced by an update`: start a new session, which runs the installed copy, and run it there.

**The tray is gone.** A tray closed with Exit comes back at the next session start, or at `board`; alerts raised before then are not shown.

**The store folder was deleted.** A local server whose `~/.claude/askerdo` (or its `board/secret`) is gone stops within a second, tray included; the next session start or `board` starts one with a new secret, so links minted before then stop working.

On a Mac a login item (`~/Library/LaunchAgents/com.toxmox.askerdo.board.plist`) takes the scheduled task's place. On Linux `board` and the session start launch the local server as a detached process, which has no measured run.

To remove a Mac's login item:

```sh
launchctl bootout gui/$(id -u)/com.toxmox.askerdo.board; rm ~/Library/LaunchAgents/com.toxmox.askerdo.board.plist
```

## Where the logs are

|Log|Where|What writes it|Read it with|
|-|-|-|-|
|The PC's log|`~/.claude/askerdo/log`|The local server (online, offline, restored, tray and alert lines, `destinations:` lines, and `board host:` lines for a board on this PC), the session-start ensure (`board ensure: ...`), the daily copy (`board backup: ...`), the notifier|Any text viewer; newest at the end|
|The sync log|`sync.log` in this PC's folder `~/.claude/askerdo/pc/` (on a PC not yet moved there, the plugin's data folder `~/.claude/plugins/data/askerdo-askerdo/`, under `CLAUDE_CONFIG_DIR` when that is set, or its sibling holding `config.json`)|The session-start sync: the output style, the launcher, settings, and the line naming the move of this PC's files into `pc/`. A PC whose `config.json` is gone everywhere lost its board join (a marketplace remove deletes the plugin data folder; never remove the marketplace to update): mint a code on a PC on the board with `join-code --device <this PC's name>` and join again|Any text viewer|
|Local call timings|`~/.claude/askerdo/board/timings-local.log`|The local server, per call|`node "$HOME/.claude/askerdo/cli.mjs" timings`, which also shows the board's timings and its last integrity check|
|The tray's state|`~/.claude/askerdo/board/tray.json`|The local server, for each tray it starts|For diagnosis only|
|A board on this PC: its output|`~/.claude/askerdo/board-host/board.log`|The board server the local server runs|Any text viewer; `node "$HOME/.claude/askerdo/cli.mjs" board` names it when the board does not answer|
|A board on this PC: timings and checks|`timings.log` and `checks.log` in `~/.claude/askerdo/board-host/`|The board, per verb; each integrity check, a restore's included|Any text viewer|
|A Docker board: its output|the container's log|The board server|`docker logs askerdo`|
|A Docker board's timings|`/data/timings.log` in the container|The board, per verb|`docker exec askerdo node /app/server/cli.mjs timings`|
|A Docker board's integrity checks|`/data/checks.log` in the container|Each `check` run|`docker exec askerdo node /app/server/cli.mjs check` runs a new one|
