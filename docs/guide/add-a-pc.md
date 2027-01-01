# Add a PC

Put another PC, or a Mac, on a board that already runs, so its sessions share your questions, tracks and settings. "PC" on this page means a Mac too, unless it says otherwise. A PC already on the board mints a one-time join code, and the new PC trades it for its own device token.

With Claude Code on the new PC, follow [Join](#join). With T3 Code and no Claude Code, the [AskerDo package for T3](../t3/install.md) asks for the address and a code while it installs, on Windows and on a Mac. With neither, join from an AskerDo checkout: [Join without Claude Code](#join-without-claude-code). The first PC on a new board uses the board's setup code in place of a join code, on either route ([The first PC](board-setup.md#the-first-pc)).

[Join](#join) is configure's **Join a board I have** answer ([Pick a board](getting-started.md#3-pick-a-board)). No board yet? Configure sets one up on its other two answers, and [Set up a board](board-setup.md) covers each, the first PC included. When a step below fails, see [Troubleshooting](troubleshooting.md).

## Before you start

|On the new PC|Why|
|-|-|
|Claude Code, signed in (not for a checkout join)|The plugin, its hooks, skills and mod load in its sessions.|
|git, and a network path to GitHub|The plugin marketplace is a git clone of the public AskerDo repository, `ToxMox/askerdo`.|
|Node on the plain `PATH` (any recent LTS)|Hooks and the CLI run with `node`; only a PC that hosts a board needs Node 24. On Windows the local server is started by a logon task, which runs the `node.exe` your sessions ran when they registered it, saved by its full path, so a Node that a version manager or a per-user installer adds starts it too. When that `node.exe` is gone (a version removed), the task runs the `node.exe` on the `PATH` a logon sees instead, and the next session start that finds the local server down saves its own.|
|A shell that expands `$HOME`|Terminal on a Mac. On Windows, either PowerShell: the one Windows includes or PowerShell 7. The launcher commands on these pages start with `node "$HOME/..."`. Command Prompt does not expand it, so write `%USERPROFILE%` there in place of `$HOME`.|
|The board's address|`http://<server>:17480`, or whatever the board's admin published. `curl -s http://<server>:17480/health` from the new PC should answer `{"ok":true,...}`.|
|On macOS 15 and later, **node** allowed on the local network|macOS asks the first time AskerDo's local server calls a board on another computer. Press **Allow**. The switch is in **System Settings**, **Privacy & Security**, **Local Network**. Until it is on, AskerDo cannot reach that board, though `curl` can.|

## Join

1. Install the plugin on the new PC (the install lines are in the [README](../../README.md)) and start a new session, so its hooks and skills load.

2. Run `/askerdo:configure` and answer **Join a board I have**. It asks for the board address and a join code.

3. Only now mint the code, on a PC already on the board, since it expires ten minutes after it is made:

   ```sh
   node "$HOME/.claude/askerdo/cli.mjs" join-code
   ```

   **Add a PC** in the [tray or menu bar icon](#the-tray-or-menu-bar-icon) opens a page that mints one too, with a **Copy** button for each route: the line for a PC with Claude Code, and the line for a checkout. When the browser blocks copying, the button selects the line and names the keys to press. Both print the board address and a code like `ABCD-EFGH-JKMN`. A [board on this PC](board-setup.md#a-board-on-this-pc) answers only this PC, so both refuse there and name `askerdo board move`: [move it to a server](board-setup.md#move-to-a-server) first.

4. Give configure the address and the code. Under the hood it runs:

   ```sh
   node <plugin>/bin/askerdo.mjs join http://<server>:17480 ABCD-EFGH-JKMN
   ```

   The join saves the board address, this PC's own token and the hub queue in the PC's AskerDo config (`config.json` in `~/.claude/askerdo/pc/`, where no plugin update or remove reaches it), then copies your reply options from your profile on the board when the board holds them, so the new PC answers in the same shape as the others at once. A board that holds none yet (its first PC joined without `--seed` and set none since) makes the join say `the board holds no options yet`; configure's interview then sets each option on the board, and every PC takes them at its next session start. It prints the name the PC joined as and never the token, and ends with when this PC picks the board up: at once when its local server is running (it rereads the config every second), else at the next session start. For a board on another machine it adds that this PC reads and writes that board through its local server.

5. Configure runs the session-start sync once more, which writes the launcher `~/.claude/askerdo/cli.mjs` and starts the local server now (and, on Windows, the tray). Check the PC reaches the board:

   ```sh
   node "$HOME/.claude/askerdo/cli.mjs" board
   node "$HOME/.claude/askerdo/cli.mjs" list
   ```

6. Map your projects, so a link naming a folder on another PC opens the same project here. Each session start maps the project it opens in; a scan maps the rest now, looking up to three folders down for git checkouts (it skips `node_modules`, hidden folders and links):

   ```sh
   node "$HOME/.claude/askerdo/cli.mjs" projects scan <folder holding your repos>
   node "$HOME/.claude/askerdo/cli.mjs" projects
   ```

## Join without Claude Code

A PC without Claude Code runs the same CLI from a checkout of the AskerDo repository. On a Windows PC or a Mac with T3, [the AskerDo package](../t3/install.md) does this without a checkout. The launcher runs that folder, so keep it in place. You get the CLI and the local server, with no Claude hooks, skills or mod.

The new PC needs Node on its `PATH`, the checkout, and a board address it can reach. Run these in the checkout folder:

1. Preview what setup creates, then create it: the launcher `~/.claude/askerdo/cli.mjs` and this PC's folder `~/.claude/askerdo/pc/`. The preview writes nothing.

   ```sh
   node bin/askerdo.mjs setup
   node bin/askerdo.mjs setup --install
   ```

2. On a PC already on the board, run `node "$HOME/.claude/askerdo/cli.mjs" join-code` or open the tray's **Add a PC**. Copy the line for a PC without Claude and run it here within ten minutes:

   ```sh
   node bin/askerdo.mjs join http://<server>:17480 ABCD-EFGH-JKMN
   ```

   For the first PC on a new board, use the setup code from the board's log instead. Run the join on the PC you are adding, not on the board's host.

   With one PC and no board yet, run `node bin/askerdo.mjs board here` in place of the join. It needs Node 24 or later and keeps [a board on this PC](board-setup.md#a-board-on-this-pc). This PC's local server copies that board each day, and `status` shows the date of the last copy.

3. Start the local server and check the PC:

   ```sh
   node bin/askerdo.mjs board
   node bin/askerdo.mjs status
   node bin/askerdo.mjs list
   ```

   `list` prints `nothing to list` on a board with no open questions.

4. If the join said `the board holds no options yet`, `node bin/askerdo.mjs settings set <option> <value>` puts one there. It also writes AskerDo's output style and `/askerdo` command file under `~/.claude` and starts the local server.

**To move the checkout,** copy it first. On Windows the running local server holds the old folder open. From the new folder, restart the server so it runs from the copy.

```sh
node bin/askerdo.mjs board --restart
```

After the restart succeeds, rename the old folder so the launcher can detect the move. From the new folder, point the launcher at the new checkout.

```sh
node bin/askerdo.mjs setup --install
```

Setup leaves the launcher alone while the old folder is still there. `setup --install` replaces a launcher only when AskerDo wrote it and the copy it names is gone, or was left behind when you removed the Claude Code plugin. If you add Claude Code later, install the plugin and run `/askerdo:configure`; the PC stays on the board. To work from T3, see [Use one project in Claude Code and T3](t3.md).

## When a join is refused

A refused join saves nothing, so fix the cause and run it again.

|Message|Fix|
|-|-|
|`the board at <address> is unreachable (...)`|Check the address, the port and that the board runs: `curl -s http://<server>:17480/health`. The code is not spent. On a Mac where `curl` gets an answer and AskerDo says `EHOSTUNREACH`, turn on **node** under **Local Network** in **System Settings**, **Privacy & Security**.|
|`this join code is unknown, used or expired`|Mint a new one on a PC already on the board.|
|`this setup code is unknown or was replaced`|Read the newest code in the board's log, or print a fresh one ([The first PC](board-setup.md#the-first-pc)). Once a PC is on the board, use a join code.|
|`the device <name> is already on the board`|For a different PC, run the same join with `--device <another name>`. If this is that PC coming back, [keep its name](#put-a-pc-back-on-the-board).|
|`this join code is for the device <name>`|Add `--device <name>` if this is that PC. Otherwise mint a code without `--device`.|
|`too many wrong join codes`|Wait a minute, or mint a fresh code.|

Messages after a join are in [Troubleshooting](troubleshooting.md#the-board-is-offline).

## Put a PC back on the board

A PC that lost its settings, was reinstalled or had its token revoked keeps its place on the board when it joins again under the name it had. The saved settings never held that name, so nothing on the PC fills it in for you. A plain join uses the computer's name, which adds a second device when the PC had joined under another one.

1. Find the name. On a PC already on the board, open the board's **Settings** page and its **This PC** tab, which lists every joined PC, revoked ones included. On the board's server, `token list` shows the same names ([Tokens](board-setup.md#tokens)).

2. On that same PC, mint a code for the name. Names are matched exactly, upper and lower case included. Check it first: the join in step 3 replaces the access of whichever PC has that name. Until then nothing changes.

   ```sh
   node "$HOME/.claude/askerdo/cli.mjs" join-code --device <board name>
   ```

3. On the PC coming back, join with the code and the same name. When `askerdo status` says the settings are damaged, repair `config.json` or move it aside first.

   ```sh
   node "$HOME/.claude/askerdo/cli.mjs" join http://<server>:17480 <code> --device <board name>
   ```

   From a checkout with no launcher, use `node bin/askerdo.mjs join` in its place. On a reinstalled PC with Claude Code, give `/askerdo:configure` the code and the name instead. Configure skips the join while `config.json` holds a token, so after a revoked token use the line above.

The join prints the name it used. If the PC already came back under a second name, follow the same steps with the first name, then [take the second one off the board](#take-a-pc-off-the-board). What was recorded under the second name keeps it.

A PC that kept [its own board](board-setup.md#a-board-on-this-pc) needs no code: `askerdo board here`, or `node bin/askerdo.mjs board here` in a checkout, picks up the board and the name it left.

With no other PC on the board to mint a code, use `token new <board name>` on the board's server and join with `--token` ([Tokens](board-setup.md#tokens)).

## The code's rules

|Rule|Detail|
|-|-|
|Once, for ten minutes|A code works one time and expires ten minutes after it is minted. Minting another on the same PC replaces it.|
|The PC's name|The new PC joins under its host name, cleaned to letters, digits, dots, dashes and underscores. `--device <name>` on the join picks another.|
|No name taken|A code minted without `--device` refuses the name of any PC with a live token, so a join can never cut off a PC that is on the board. A revoked name is free to take. The refusal does not spend the code: join again with another name.|
|Rejoin|A code minted with `join-code --device <name>` is the only kind that takes the name of a PC with a live token. The old token works until the join, which replaces it and needs the same `--device <name>` unless it is the computer's own name ([Put a PC back on the board](#put-a-pc-back-on-the-board)).|
|Wrong codes|After five wrong codes the board refuses joins for a minute. A freshly minted code starts the count again.|

## What the PC runs

**The local server.** Each PC on a board runs one small server of its own (`hooks/board-server.mjs`) on `askerdo.localhost` at a port it picks once and keeps (`17435` unless something else holds it). It holds one event stream to the board and a cache of the working set, serves the CLI, the mod and the tray, writes each session's answer inbox from the stream, and raises alerts. Every write goes straight to the board; when the board cannot be reached, reads come from the cache and say so, and writes fail plainly with nothing queued.

On Windows it is started by a scheduled task named `AskerDo board`, registered for your user at logon, so the server is never a child of a Claude session and outlives it. On a Mac a login item does the same: `~/Library/LaunchAgents/com.toxmox.askerdo.board.plist`. macOS tells you that something was added that can run in the background, and may call it **node** or **Node.js Foundation**. Leave it on. On Linux each session start starts the server detached, so it outlives the session too. On every platform each session start checks it answers and starts or replaces it when the plugin was updated. Its files live in `~/.claude/askerdo/board/`.

On a PC that hosts its board ([A board on this PC](board-setup.md#a-board-on-this-pc)), the local server also runs the board as its child and starts it again when it exits.

### The tray or menu bar icon

On Windows the icon sits in the tray, and its program ships with the plugin and with the T3 package. On a Mac it sits in the menu bar, and only the [T3 package](../t3/install.md) brings its program. Once that package has run there, the icon stays when the Claude Code plugin runs the local server. The local server starts it.

The icon wears one of three faces: nothing waiting, questions waiting, or a question blocking work, drawn for a light or a dark bar. The tooltip counts the blocking questions. A right click, or any click on a Mac, opens a menu built from what the board holds at that moment:

|Menu line|What it does|
|-|-|
|Counts line|`3 blocking, 6 waiting`, or `nothing waiting`.|
|Blocking questions|Up to five, oldest first; each opens its card.|
|Waiting questions|Up to five, newest first; each opens its card.|
|Open board|The board's overview in your browser, signed in.|
|Settings map|The board's page that shows [where each setting comes from](settings-and-rules.md#the-settings-map).|
|Activity|A window listing the board's activity, newest first.|
|Add a PC|A page on the local server that mints a join code.|
|Notification settings|The board's Notifications page: what each place is told, the quiet hours, sounds, and a test for each ([where notifications go](troubleshooting.md#where-notifications-go)).|
|Pause notifications|On every PC and every place, for an hour, until tomorrow morning, or until you resume; the line reads `Paused until 15:40` while a pause holds.|
|Task placement bypass|Lets every session, or one, [place the work it finds](settings-and-rules.md#task-placement) without asking, for a time you pick.|
|Exit|Closes the icon until the local server next starts.|

Alerts draw as cards of AskerDo's own, by the tray corner on Windows and at the top right on a Mac, where they also show during a Focus and follow the Mac's alert volume: a blocking question, a new open question, a question closed or woken, a task done or dropped, a plan or workstream closed, and one summary card when many arrive at once. Each kind can be switched off on the Notifications page, for every PC or for one. On Windows the tray is also the one program that opens the files and folders a record links, and a Start Menu entry named AskerDo opens the board. On a Mac the local server opens them, and **Show in Finder** takes the place of Open With.

<img src="../img/readme/tray-popup.png" width="404" alt="Three AskerDo notifications, each a speech bubble in its own color that leads with the thread it comes from, then its track, project, app and PC: a green one with a check for finished work, a blue one with a question mark for a thread in T3 that asks for permission, with the presses Open in T3 and Board, and a larger amber one with an exclamation mark for a question that stops work, with its number and the presses Answer in T3 and Board">

## What each platform gets

Windows is where AskerDo is built and measured. On macOS the T3 package has been used on one Intel Mac and never on Apple silicon ([what was tried](../t3/mac.md#what-was-tried-on-a-mac)), and `setup`, `join` and `list` have been run from a checkout. Nothing has been run on Linux. A cell marked unmeasured says what the code does, not what was seen.

|Part|Windows|macOS|Linux|
|-|-|-|-|
|Plugin, reply contract, `/askerdo:configure`, the join|Yes|Same Node code, no platform branch (only the join was run)|Same Node code, no platform branch (unmeasured)|
|CLI (`node "$HOME/.claude/askerdo/cli.mjs"`)|Yes, through the local server|Yes, through the local server|Runs each command straight against the board when no local server answers (unmeasured)|
|Local server started for you|Yes: the `AskerDo board` scheduled task, at logon and at each session start|Yes: a login item, at login and at each session start. When macOS refuses it, as with nobody logged in at the screen, the session start starts the server detached|Each session start starts it detached when it does not answer, and replaces it after a plugin update; nothing starts it at login ([below](#between-sessions-on-linux)); unmeasured|
|A board on this PC|Yes: started and kept running by the local server, which the scheduled task starts|Yes: started and kept running by the local server, which the login item starts (unmeasured)|Started and kept running by the local server the session start starts, so it comes up with the first session after a restart (unmeasured)|
|Answers reaching a session at its next prompt|Yes, where the mod runs|Yes, through the local server (unmeasured)|As macOS|
|The mod's band, pane and `/askerdo` commands|Yes|Yes, through the local server (unmeasured)|As macOS|
|Tray or menu bar icon, alerts, Activity window, notification settings|Yes|Once the T3 package has run there. With the plugin or a checkout alone there is none: alerts are logged and dropped (`notify: unavailable on this platform`)|None: alerts are logged and dropped|
|AskerDo in T3: the panel, threads and tools|Yes, with the T3 package|Yes, with the T3 package|None|
|Opening a record's files and folders|Yes, through the tray|Yes, through the local server (unmeasured)|None: `the native opener is wired on Windows and macOS alone`|
|`login`, opening the board in a browser|Yes|Opens with `open` (unmeasured)|Opens with `xdg-open` (unmeasured)|

### Between sessions on Linux

This is read from the code and has not been run. Nothing starts the local server at login, so after a restart it is down until the first session starts it, and with it a board this PC hosts. To bring both up without a session:

```sh
node "$HOME/.claude/askerdo/cli.mjs" board
```

`board` starts the local server detached when it does not answer, the same as a session start, and prints `board started at http://askerdo.localhost:<port>/...`.

## Take a PC off the board

On the board's server (the container is `AskerDo` on an Unraid app):

```sh
docker exec askerdo node /app/server/cli.mjs token revoke <device>
```

The PC's token, browser sign-ins and any live join code it minted stop working at once. `token list` shows every device. There is no `leave` command. The PC keeps its address and dead token, and each call says `the board does not know this token`. To put it back, [rejoin under its name](#put-a-pc-back-on-the-board). To leave it off, remove `boardUrl` and `boardToken` from `~/.claude/askerdo/pc/config.json`, keeping it valid JSON; its other options stay and it can join a board again later.

On the PC itself, Windows keeps the scheduled task until you remove it:

```sh
schtasks /delete /tn "AskerDo board" /f
```

On a Mac it keeps the login item:

```bash
launchctl bootout gui/$(id -u)/com.toxmox.askerdo.board; rm ~/Library/LaunchAgents/com.toxmox.askerdo.board.plist
```

With the T3 package, `remove` takes the task or the login item away with the rest ([Remove it](../t3/install.md#remove-it)).
