# Install AskerDo in T3

One file sets up AskerDo for every project in T3, on Windows and on a Mac: the panel, Codex and Antigravity threads, the AskerDo command, the local server and its own copy of Node. You download it and run it. It needs T3 Code Nightly and nothing else. Once it is installed, [Use one project in Claude Code and T3](../guide/t3.md) shows how to work with it.

The steps are the same on both. Where a file, a key or a command differs, this page gives each. "PC" means a Mac too.

## Before you start

- Install T3 Code Nightly from [t3.codes](https://t3.codes) and open it once. Codex and Antigravity need no thread first: the setup finds the ones on this PC.
- Download the file for your computer from the [releases page](https://github.com/ToxMox/askerdo/releases). Its name starts with `AskerDo-for-T3-<version>`:

  |Computer|The name ends in|Tried on|
  |-|-|-|
  |Windows x64|`.exe`|Windows 11|
  |Mac with an Intel chip|`-mac-intel.zip`|One Intel Mac with macOS 15|
  |Mac with Apple silicon|`-mac-apple-silicon.zip`|**No Mac yet.** Nobody has run this file on Apple silicon|

  A Mac needs macOS 13.5 or later. **About This Mac** in the Apple menu names its chip: Intel, or Apple M1 and later. The other chip's file does not install: nothing is changed.
- Have 1.5 GB free. The setup needs it while it works.
- See who made the file. On Windows, right-click the `.exe`, choose **Properties**, then **Digital Signatures**. The Mac files are signed with a Developer ID and checked by Apple.
- The **board** is where AskerDo keeps your questions, tracks and decisions, and the panel is empty without one. If this is your first PC, you have none yet, and the setup offers to make one on this PC. If another PC of yours is on a board, get a code there first: choose **Add a PC** in its AskerDo icon, in the tray on Windows or the menu bar on a Mac, or run `askerdo join-code`. The code lasts ten minutes.
- For Claude threads, also install the [AskerDo plugin](../guide/getting-started.md) in Claude Code. The file you downloaded never changes it. The plugin needs Node on `PATH`.

## Install

1. Run the file.

   **On Windows,** double-click the `.exe`. A window opens with the setup.

   **On a Mac,** open the `.zip` and double-click **Install AskerDo for T3**. Terminal opens with the setup.

   The setup names who signed the file. `askerdo-t3 check` does so later for the AskerDo connector.

2. Say whether you want a board. A PC that is on one is not asked.

   |Answer|What happens|
   |-|-|
   |**b**|The setup makes a board on this PC, for this PC alone. It can [move to a server](../guide/board-setup.md#move-to-a-server) when you add a second PC|
   |**j**|It asks for what **Add a PC** or `join-code` gave you, whole or only the address and code|
   |**n**|No board now. Step 5 makes one later|

3. Read the list of every file it would add or change, then answer once:

   |Answer|What happens|
   |-|-|
   |**y**|The whole list|
   |**c**|The whole list, and your approval for AskerDo to read T3 for a thread that picks up a track, so the panel shows its agents and context. This stays off otherwise|
   |**o**|Only AskerDo's own folders and the board you chose. Codex and Antigravity threads go without AskerDo until you run `setup`. Offered only when the list holds more than that, and not once those threads have AskerDo: their entries move with each version|
   |**n**|Nothing|

   **On a Mac, macOS then shows up to two messages of its own:**

   |What macOS says|What to do|
   |-|-|
   |Something was added that can run in the background. It is AskerDo's local server, and macOS may call it **node** or **Node.js Foundation**|Leave it on. Without it the server does not start when you log in|
   |It asks whether **node** may find devices on your local network. This comes on macOS 15 and later, when your board is on another computer|Press **Allow**. Until then the board does not answer. The switch is in **System Settings**, **Privacy & Security**, **Local Network**|

4. Turn on the panel. T3 lets only its user do this, once. In T3, press **Ctrl+K**, type `custom frontend`, choose **Configure**, press **Ctrl+V**, then choose **Trust and Use**. On a Mac the keys are **Command K** and **Command V**. T3 reloads once.

   The setup has put the panel's folder on your clipboard, and prints it too. On a Mac that folder is hidden: if you choose **Browse**, press **Command Shift G** there and enter it.
5. Only if you answered **n** to the board, or the setup says the board was not made: make one on this PC when you want it.

   In PowerShell on Windows:

   ```powershell
   & "$env:LOCALAPPDATA\AskerDo-T3\askerdo-t3.cmd" run board here
   ```

   In Terminal on a Mac:

   ```bash
   ~/.askerdo/AskerDo-T3/askerdo-t3 run board here
   ```

6. Start a new thread in a project. Threads already open keep what they started with. The AskerDo mark on the message box opens the panel. To begin, tell the thread what you want to work on, for example "Start a new track for the import page". [Give a T3 thread a track](../guide/t3.md#give-a-t3-thread-a-track) and [Answer questions](../guide/t3.md#answer-questions) go on from there.

AskerDo's icon is then in the Windows tray or the Mac's menu bar, with your alerts, the board and the Activity window. [Its menu](../guide/add-a-pc.md#the-tray-or-menu-bar-icon) is the same on both.

The answer also covers Codex's trust for AskerDo's hooks. T3 does not write thread titles with Antigravity while it has hooks or tools, and uses Codex or Claude for them instead. With Antigravity alone, threads get no written titles. The list says so before you answer.

Antigravity asks before every tool of a connected server. Your answer is also the yes to AskerDo's own tools, so Antigravity threads in T3 use those without asking. Other tools still ask, a rule of your own in Antigravity still wins, and Antigravity outside T3 asks as before.

The list also names an AskerDo copy on this PC that is older than the package. Update that copy first: it runs the local server, and without it the panel and the AskerDo tools of Codex and Antigravity get no answer. [The order](../guide/t3.md#update-go-back-and-remove) is the board, that copy, then this file.

## Later

The setup leaves one command, and prints its lines ready to copy. Its folder is not on `PATH`, so call it by its full path. To look for problems, for example, in PowerShell on Windows:

```powershell
& "$env:LOCALAPPDATA\AskerDo-T3\askerdo-t3.cmd" check
```

In Terminal on a Mac:

```bash
~/.askerdo/AskerDo-T3/askerdo-t3 check
```

This page writes `askerdo-t3` for either one:

|To|Run|
|-|-|
|Update|**Update** in the notice that [a new version](#a-new-askerdo-version) is out|
|Update by hand, or repair|The newer file from the [releases page](https://github.com/ToxMox/askerdo/releases), or the same one again, also while the local server runs. `askerdo-t3 update` finds one that is on this PC already|
|Look for problems|`askerdo-t3 check`, or `check --json` for `{ problem, fix }` data|
|Add a provider you installed later, or what **o** left out|`askerdo-t3 setup`|
|Go back to the AskerDo version before, or forward again|`askerdo-t3 go-back`|
|Remove|`askerdo-t3 remove`|
|Run an AskerDo command|`askerdo-t3 run list`|

### A new AskerDo version

Twice a day AskerDo asks its [releases page](https://github.com/ToxMox/askerdo/releases) on GitHub for the newest version. It sends nothing about you or this PC. When there is a newer one, a notice says so in every T3 window on this PC, whichever thread is open: a new one, one on another PC, or one in a project AskerDo does not know. It is at the top of the panel, or at the top right of the window while the panel is closed. It has the first points of what changed and a link to all of them, and it always speaks of the PC the window runs on. Nothing on the PC changes until you press **Update**. T3 in a browser or on a phone shows no such notice.

|Button|What it does|
|-|-|
|**Update**|Installs that version on the PC whose T3 shows the notice. Your other PCs each say it themselves and wait for a press there|
|**Close**|Puts the notice away until the next version. **Help** in the panel keeps it, with its button|

After the press the same notice shows the whole update: the step and how many there are, the megabytes of a download, and what comes next. It counts only the steps this PC needs, and it goes on where it was after T3 reloads, or when you close T3 and open it again. Closed, it says nothing more until the update ends, and the panel still shows it. A second press, or one in another T3 window, joins the update at work.

1. It downloads the file for this computer, about 160 MB, and needs 2.5 GB free while it works.
2. It compares the size and the checksum with the releases page, and has Windows or macOS confirm that the file comes from the maker of the AskerDo you have. A file that fails is deleted.
3. Where this PC has AskerDo's plugin for Claude Code, it updates that first, with `claude plugin update askerdo@askerdo`.
4. It installs, within the list of files you approved at the first setup. T3's window reloads, and your threads keep running. If your T3 is newer than the screens in that file, AskerDo then takes the [finished window](builder.md) for it as the last step, and T3's window reloads a second time.

At the end the notice says once that the version is installed, and goes away by itself. When the newest T3 screens are not out yet, it says that too, and they come in later by themselves. When none are made for your T3 version, because a newer T3 is out, it says that they come after T3's next update.

When a step fails, the notice says what happened and offers **Try again**. The version you have keeps working. An install that was cut off, by a restart for one, is put back or finished by itself within a minute of AskerDo's local server running. Some things need you first:

|The notice says|What to do|
|-|-|
|Update your board first|Your board runs on another machine or in Docker, and this version needs a newer one. [Upgrade it](../guide/board-setup.md#upgrade), and **Update** shows up|
|AskerDo's plugin for Claude has to be updated first, or could not be|Run `claude plugin update askerdo@askerdo` in a terminal, start Claude once, then press **Try again**. Where Claude's app is all you have, start a Code session in it once instead|
|This Mac's AskerDo is a build without a maker's name|Choose **All changes**, take the file for your Mac and install it once. After that **Update** works|
|Another AskerDo setup is running|Let it finish, then press **Try again**|
|The package changes files you have not approved yet|Run the file it names yourself. It shows its list and asks|
|It needs a later T3 Code|Let T3 update itself, then press **Try again**|
|AskerDo runs from a development copy|Nothing. Whoever keeps that copy updates it|

To stop the look and its notices, the one about an update that failed included, run `askerdo-t3 run settings set t3NewVersion off`, or change **New AskerDo versions** in AskerDo's settings.

### After a T3 update

T3 keeps using the AskerDo panel after it updates itself, so its screens stay at the version the panel was made for.

|What T3's update means|What happens|
|-|-|
|The panel was made for this version|Nothing|
|The panel was made for an earlier version|Everything keeps working. The panel says once that newer T3 screens are available|
|A package for the new version is in AskerDo's `packages` folder|It installs itself within a minute, and T3 windows reload once. No question and no new **Trust and Use**|
|A [finished window](builder.md) for the new version is on GitHub, or at your own builder|AskerDo takes it and installs it, and T3 windows reload once. It looks again by itself while there is none. No question, no new **Trust and Use**|
|There is still none after 20 minutes, and you turned [`t3Build`](auto-build.md) `on`|AskerDo makes the window on this PC and installs it, in 3 to 5 minutes|
|T3 can no longer talk to the panel's screens|A page says so, with one button, **Use T3's own screens**. Your threads are safe. Run a newer AskerDo package when you have one, then choose **Trust and Use** again|

|System|The `packages` folder|What to put there|
|-|-|-|
|Windows|`%LOCALAPPDATA%\AskerDo-T3\packages`|The `.exe` or `.cmd`|
|Mac|`~/.askerdo/AskerDo-T3/packages`|The `.command`, or the app from the `.zip`. A `.zip` is not looked into|

You can put a package in that folder before T3 updates. It waits until T3 is at its version. The first answer to the setup allows this, and it changes only files on the list you approved. If a package needs another file, or its install fails, it waits for you to run `askerdo-t3 update`. After `go-back` no package installs itself until you run `update` or a package file.

A package in the folder you last ran one from, such as Downloads, is only offered by `update` and `check`. A browser can save a file there without asking you.

AskerDo downloads a newer AskerDo only when you press **Update**. After a T3 update it downloads only the window that fits the AskerDo you have, from its [page on GitHub](https://github.com/ToxMox/askerdo/releases/tag/t3-windows), and takes it only with the right signature. `askerdo-t3 run settings set t3Build off` stops that.

If this PC also has the AskerDo plugin or a checkout, that copy runs the local server that watches for the update. Keep it up to date too.

An update or `go-back` moves the panel, the provider entries, the command and the local server together.

### Remove it

First choose **View**, **Restore Bundled Frontend** in T3, then close T3 and run `askerdo-t3 remove`. On Windows, **Alt** shows T3's menu. On a Mac it is in the menu bar. Files that nothing else changed get their earlier bytes back. In others only AskerDo's part goes, Codex's trust in its hooks included. The checked copies in `~/.askerdo/t3` stay, and nothing uses them. Packages you put in the `packages` folder go with it. Your board membership, settings and Claude plugin stay. A board on this PC stops when no other AskerDo copy is here to run it. What it holds stays in `~/.claude/askerdo/board-host`, and the board is back once you install AskerDo again.

### Without questions

`--yes` accepts the list and makes no board. Add `--board-here` for a board on this PC, or `--board <address> --code <code>` to join one, with `--device <name>` for a PC that was on that board before. `--connect-chats` and `--own-files-only` are the answers **c** and **o**. `update` and `go-back` ask for one **y**, and take `--yes` too.

## What it changes

|On Windows|On a Mac|What|
|-|-|-|
|`%LOCALAPPDATA%\AskerDo-T3`|`~/.askerdo/AskerDo-T3`|AskerDo's own commands, the copy of Node, the record of this setup, what the look for a new version found, and how far an update is|
|`%LOCALAPPDATA%\AskerDo-T3-Development`|`~/.askerdo/AskerDo-T3-Development`|The panel T3 loads, and the AskerDo connector|
|`~/.askerdo/t3`|The same|The hooks and tools threads use, and the first bytes of each file it edited|
|Codex `config.toml` and `hooks.json`, Antigravity `mcp_config.json` and `hooks.json`|The same|AskerDo's entries, only for a provider in use here|
|`~/.claude/askerdo`|The same|The command, only when there is none that works. Board and settings when you choose them|
|Task Scheduler and Start Menu|`~/Library/LaunchAgents/com.toxmox.askerdo.board.plist`|The local server at sign-in and its icon, only when no other AskerDo copy runs one|

An entry named `askerdo` that AskerDo did not write stays, and the setup names it. A PC set up earlier with `askerdo t3 setup` keeps those entries: run `askerdo t3 undo` there first to move to the package.

The file checks its own contents before and after unpacking, and T3 must be a Nightly that Windows or macOS confirms. If the window closes or the power fails, the next run puts the earlier version back first. The checksum finds damage. Who made the file is in its signature, or, for one without, in the SHA-256 you were given.

## A file somebody made

Anyone can [make a package](packaging.md) from AskerDo's source for their own computers. It installs the same way, with these differences:

- **It has no signature.** Compare its SHA-256 with the one its maker gives you: `Get-FileHash` in PowerShell, `shasum -a 256` in Terminal.
- **On Windows** it is a `.cmd`. Windows may warn about it. Where Smart App Control is on, it blocks the unsigned AskerDo connector inside: threads still ask and save, but the panel misses their agents and context.
- **On a Mac** it is a `.command`, which `sh <file>` runs in Terminal, or an app in a `.zip`. macOS blocks that app when it was downloaded. To allow it, open **System Settings**, **Privacy & Security**, and press **Open Anyway**.

## Limits

- Windows x64, or a Mac with macOS 13.5 or later, and T3 Code Nightly only.
- **On Windows:**
  - It was tried on Windows 11.
  - Windows can warn about a signed file that few people have downloaded yet.
  - A PC with AskerDo from before the `.exe` does not find one in its `packages` folder. Run it by hand once.
- **On a Mac:**
  - It was tried on one Intel Mac with macOS 15. Nobody has run it on Apple silicon yet. [What was tried](mac.md#what-was-tried-on-a-mac) has the list.
  - Alerts follow the Mac's alert volume. With that at zero they make no sound.
- The build before the one in use stays on disk, for going back and for windows still open. Older ones are removed at the next update.

## When something goes wrong

Run `askerdo-t3 check`. It changes nothing, marks what stops AskerDo with STOP and names the fix.

|What you see|What to do|
|-|-|
|The setup says this is T3 Code Beta, or T3 is not found|Install T3 Code Nightly, open it once and run the file again|
|T3 is older than the package|Let T3 update itself, then run the file again|
|macOS does not open the install app|See which chip the Mac has, and take the file for it. For [a file somebody made](#a-file-somebody-made), press **Open Anyway** in **System Settings**, **Privacy & Security**|
|The file says it is for a Mac with the other chip|Use the file with your chip in its name. Nothing was changed|
|T3 has no AskerDo mark on the message box|Repeat step 4 of [Install](#install). T3 loads the panel only after **Trust and Use**|
|The panel says **No board for this thread**, or an AskerDo command says `board not configured`|This PC is on no board. Do step 5 of [Install](#install), or join the board of another PC|
|On a Mac, a board on another computer does not answer|If the board is running, open **System Settings**, **Privacy & Security**, **Local Network**, and turn on **node**|
|A Codex or Antigravity thread does not know AskerDo|Start a new thread. If you answered **o** or added the provider later, run `askerdo-t3 setup`|
|On a Mac, the first AskerDo command of an Antigravity thread fails|Let the thread run it again outside its sandbox. Antigravity's sandbox cannot see `~/.claude`|
|The setup names an AskerDo copy that is older than this version|Update that copy, then start Claude Code once|
|A notice says a new version was not installed|Read why there and press **Try again**. `update.log` in the first folder under [What it changes](#what-it-changes) has the details|
|The setup stopped halfway|Run the file again. It puts the earlier version back first|

For questions and tracks, see [When the two disagree](../guide/t3.md#when-the-two-disagree).
