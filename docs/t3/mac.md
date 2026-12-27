# AskerDo on the Mac

What AskerDo in T3 is on a Mac, where its code differs from Windows, and what has been tried on a real one. This page is for maintainers. To install it, read [Install AskerDo in T3](install.md).

Everything below is built. It needs macOS 13.5 or later, on a Mac with an Intel chip or Apple silicon. [Each has its own file](#the-two-chips).

## What was tried on a Mac

On 2026-12-26, on an Intel Mac with macOS 15.8 and T3 Code Nightly 6787:

|Part|Tried|
|-|-|
|Setup|An installation, three updates over it, `check`, going back and forward again, and the app you double-click|
|Panel|In T3, with a connected Claude thread, an Antigravity thread that connected, and a Codex thread with AskerDo's tools|
|Connector|Ended by force: nothing was left running, and it was connected again within 40 seconds|
|Menu bar app|Its menu, three alerts, one over a full screen window, and the Activity window, moved and resized by hand|
|Restart|After a restart the local server ran at login and the menu bar app four seconds later|
|T3 update|The window came ready made from a [builder](builder.md) in 3 seconds|
|Removal|In a throwaway home only|

**Not tried:**

- **Open Anyway**, for a copy of the app that a browser downloaded. A copy that did not come through a browser opened at once
- Apple silicon

What neither list names has no result yet, such as a window the Mac [builds itself](auto-build.md) and a thread after sleep. [Try a package on a Mac](#try-a-package-on-a-mac) has the steps for all of it.

**What it showed:**

- **Alert volume.** The popup rings the Mac's own alert sound, so it follows the alert volume and the output chosen for sound effects in the Sound settings. With that volume at zero a card is silent, and the notification settings page says so.
- **Local network permission.** macOS asks whether **node** may find devices on the local network. Until someone allows it, a board on another computer does not answer.
- **Antigravity's sandbox.** Antigravity runs commands in a sandbox that cannot see `~/.claude`. Its first AskerDo command failed there, and the second, outside the sandbox, worked.

## The shape in one view

```text
                      one source, two systems
  panel, board, hooks, tools    the same files
  connector (Rust)              the same crate, one small file per system
  tray app (Rust)               the same state, words, layout and drawing list
                                  Windows: Direct2D   Mac: Core Graphics
  installer and login start     the same steps, a few system calls apart
```

## The parts

### Where files go

One function answers "where does this PC keep AskerDo's program files": `%LOCALAPPDATA%` on Windows, `~/.askerdo` on a Mac. The folders under it keep their names. `~/Library/Application Support` is the usual Mac place, but its space would break hook commands, which start with an unquoted path to Node.

It is in `lib/places.mjs`. These files ask it:

- `integration/t3`: `codex-program.mjs`, `global-hooks.mjs`, `hook-node.mjs`, `pc-setup.mjs`, `start-text.mjs`
- `integration/t3/install`: `check.mjs`, `follow.mjs`, `setup.mjs`. The scripts in `files.mjs` name the folder themselves, because they run before Node is there
- `integration/t3/release`: `health.mjs`, `live.mjs`, `selected-helper.mjs`. `review.mjs` does not, because the finish check is for Windows only
- `lib`: `cli-commands.mjs`, `t3-connector.mjs`, `t3-update.mjs`

`~/.askerdo` is hidden in the folder chooser. The setup copies the path, as it does on Windows, and T3 takes it in its own field. For T3's **Browse** button the setup names Command Shift G.

### The panel

- `ui/ChatHost.tsx` and `ui/localVersion.ts`: a Mac's own T3 is this computer. Its settings file is `/Users/<name>/.t3/userdata/keybindings.json`. The check of one turn, which starts a Windows program from PowerShell, is not offered there.
- `ui/finishSetup.ts`: answers nothing for a path that is not Windows.
- `integration/t3/system-words.mjs`: the one place for what differs in a text: PC or Mac, the command, Ctrl or Command, the terminal, the tray or menu bar. The panel reads it through `ui/system.ts` for the system the window runs on. The local server and a thread's first words read it for the computer they run on. A thread's computer is named by the system its own T3 reports.
- Everything the panel, the band, the cards and a thread's first words show takes its words from there. Labels the board itself writes, such as **This PC** and **Add a PC**, are the same on every computer.

### Hooks and tools

- `hook-node.mjs`: the package's own Node at `~/.askerdo/AskerDo-T3/node/node`, and paths without a drive letter. Hooks on a Mac always run on that copy, because Homebrew's Node moves with each update.
- `codex-program.mjs`: the Mac package names, Homebrew's folder, and the folders only the user's own shell knows, as T3 looks for them.
- Codex runs a hook through the user's shell. zsh refuses a bare `*`, so the hook commands quote it.
- `global-hooks.mjs`, `project-hooks.mjs`, `pc-setup.mjs`: allow the Mac, print `sh` commands, compare paths without case.
- The tools, the rules and the provider entries themselves are the same.

### The local server

- `lib/board-agent.mjs`, beside `board-task.mjs`, writes `~/Library/LaunchAgents/com.toxmox.askerdo.board.plist`, and starts, stops and removes it with `launchctl`. `board-ensure.mjs` picks one of the two by system.
- The agent starts at login and is not kept alive by force, as the Windows task. Apple [recommends on-demand jobs](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html) and names that folder for a user's own agents.
- It runs outside Claude and T3, so neither one's restart ends it.
- macOS [tells the user](https://support.apple.com/guide/deployment/depdca572563/web) when something adds a background item. The setup says so beforehand. macOS may call it node or Node.js Foundation, after the program that runs.
- macOS 15 and later ask whether **node** may find devices on the local network, the first time AskerDo's local server calls a board on another computer. Until someone allows it, node gets "no route to host" for every address there while `curl` works. The setup, `check` and the CLI's error say where the switch is.
- With network access on, T3's server on a Mac has one listener, for every address. On Windows it also holds the loopback address.
- `lib/tray.mjs` runs `assets/askerdo-tray` from a copy in the store, as on Windows. Only the package carries that program, since it is not committed. While the Claude Code plugin's copy runs the local server, a Mac has no menu bar app.
- `lib/open-in.mjs` opens files with `/usr/bin/open`: open, show in Finder (`-R`), Terminal (`-a Terminal`). macOS has no command for its "Open With" list, so that entry is left out and "Show in Finder" leads to it.

## The connector

**Why it is a compiled program,** and not a Node script around macOS's own `codesign`, `ps` and `lsof`:

1. **One pin.** The panel carries a hash of the connector's *sources*. With one crate, Mac and Windows have the same hash, so one panel build and one builder window fit both. A Node script would be a second connector with a second hash.
2. **One set of rules.** Of about 3,350 lines without tests, grants, renewal, the proxy, the selection and the messages hardly touch Windows. A script would be a second copy of them.
3. **The token.** The connector keeps T3's token away from its Node worker. The official Mac Node is signed with `get-task-allow`, which lets another program of the user attach to it. A compiled connector with Apple's [Hardened Runtime](https://developer.apple.com/documentation/security/hardened-runtime) is closed to that.

The menu bar app needs a Rust build and a signature on the Mac anyway.

**The code:** every Windows call is in [windows.rs](../../tray/src/t3/windows.rs), and [mac.rs](../../tray/src/t3/mac.rs) answers the same questions. The rest of the crate asks and does not know which system answers. [native.mjs](../../integration/t3/release/native.mjs) hashes both files, so one hash names one connector on both systems, and it builds and checks the program of the system it runs on. It reads a Mac program as strictly as a Windows one. [native-board.mjs](../../integration/t3/native-board.mjs) looks for Git where Homebrew and Apple's tools put it, never at `/usr/bin/git`, which can open a window that offers to install Apple's tools.

### What the Windows design guards, and the Mac

|Guard|On Windows|On a Mac|Holds|
|-|-|-|-|
|T3 is really T3|Publisher of the signature|macOS's Security framework with a [requirement](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements): Apple's root, a Developer ID, team `ARK85ZXQ4Z` (T3 Tools, Inc.), `com.t3tools.t3code`|Yes|
|T3's server files are unchanged|Hash of the archive and of each file|The same call. The app's signature covers its resources, and the code inside the app is checked whole too|Yes|
|Node is really Node|OpenJS signature|A Developer ID, team `HX7739G8FX` (Node.js Foundation), `node`. Always, since the user can replace any Node on a Mac|Yes|
|The process on the port is T3|Program path, start time and owner of the port|The same three from macOS's process calls, and the signature of the running process|Yes, for this user's processes|
|The worker never sees the token|Proxy that swaps a marker|The same code|Yes|
|Nothing outlives the connector|A job Windows closes|A process group for each child, ended with the connector. If the connector is killed by force, the reader ends when its pipe closes, as it did when tried, and the read grant lapses within 15 minutes|Mostly|
|Files cannot change between check and use|Files are held locked|macOS has no such lock. Before each grant the connector compares each file's identity, size and times, checks both signatures and the version again, and compares once more. It compares again before the grant leaves it|**No**|

Three points are weaker than on Windows:

- **No lock.** A change is seen at the next grant and not prevented. Apple says of its own check that it is only safe while nobody changes the files. Changing T3's app in that gap takes a program already running as the user, and macOS puts changing another app behind its own [App Management permission](https://support.apple.com/guide/mac-help/mchl211c911f/mac). AskerDo treats that as help, not as a guard.
- **No job.** Only the connector's own end stops its children at once.
- **Other users' sockets are not listed.** A connection counts only when its server end belongs to the T3 process that was checked, so another user's program on that port is refused, but not named.

macOS also lists a connection under its server only once the server has accepted it, so the connector waits for that, at most 5 seconds. Its process calls are ones Apple [calls private and subject to change](https://github.com/apple-oss-distributions/xnu/blob/main/libsyscall/wrappers/libproc/libproc.h). An answer of another size is refused, never guessed at.

**Where things are:** T3 in `/Applications` or the user's own Applications folder, and not in both. Node at `~/.askerdo/AskerDo-T3/node/node`. The connector at `~/.askerdo/AskerDo-T3-Development/native/<hash>/AskerDoT3`.

**Not supported:** a T3 server that runs as T3's own background service, or that another computer started over SSH. It is a different program from the desktop app. The connector says that T3's server was not started by the installed app, that the track, questions and saved answers still work, and what connects the thread. It says the same on Windows.

**Keychain:** the connector stores nothing, so it needs no keychain access. T3 keeps its own server secrets in files. Apple ties [keychain items to access lists or groups](https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains), so AskerDo stays out of it.

## The menu bar app

### What is shared

|File in `tray/src`|Shared|Windows only|
|-|-|-|
|`net.rs`, `http.rs`, `sse.rs`, `url.rs`, `open.rs`|All of it: the stream, state, away report, links|Nothing|
|`main.rs`, `tray.rs`|All of it: arguments, threads, exit codes, the menu's lines, tooltip, which icon, what a click does|Nothing|
|`scene.rs`|All of it: the drawing list, shapes, text styles, line breaking|Nothing|
|`alert.rs`, `popup.rs`|All of it: reading an alert, queue, timing, words, layout, hit test, colors, drawing list|Nothing|
|`console.rs`, `console_view.rs`|All of it: the feed, lines, filter, layout, colors, drawing list|Nothing|
|`opener.rs`, `away.rs`, `journal.rs`|Reading an open, the report, the log|Nothing|
|`windows/`|Nothing|All: the icon and its art, the drawn menu, the painter, both windows, running an open, idle time, lock state, the clock, registry, shortcut, `--serve`. A Mac needs none of the last three|

`main.rs` names the system's folder `sys`: `windows/mod.rs` or `mac/mod.rs`, which answer the same names. The painter implements `scene::Measure` and draws each `scene::Op`; nothing else is asked of it.

### How both systems draw

One layout and one drawing list, with a thin painter for each system. Both windows are text, rounded shapes and thick lines, and text is most of what the user sees, so each system draws its own. `tray/README.md` says how.

- **The drawing list** (`tray/src/scene.rs`): rounded rectangle, a shape of lines and curves filled or stroked, gradient, text in a named style, clip. The shapes are AskerDo's own.
- **The painters:** `windows/paint.rs` with Direct2D and DirectWrite, `mac/paint.rs` with Core Graphics and Core Text. Each also measures text for the layout.
- **Left to the system:** the menu, the filter box, scrolling feel.
- **Screen readers** read neither window today, on either system. The menu and the filter box are native and do read.

### What the Mac side adds

All in `tray/src/mac/`:

- **App and icon:** a status item, no Dock icon ([LSUIElement](https://developer.apple.com/documentation/bundleresources/information-property-list/lsuielement)). Apple asks for [black and clear menu bar icons](https://developer.apple.com/design/human-interface-guidelines/the-menu-bar), which the system recolors. The check follows that, and the state is a colored dot beside it.
- **Popup:** a panel that [does not take the focus](https://developer.apple.com/documentation/appkit/nswindow/stylemask-swift.struct/nonactivatingpanel), at the top right under the menu bar, also over a full screen app.
- **Activity window:** a real window with its title bar hidden under AskerDo's own outline, and the native search field.
- **Notification settings:** the same web page as on Windows.
- **Away report:** idle time from [Core Graphics](https://developer.apple.com/documentation/coregraphics/cgeventsource/secondssincelasteventtype(_:eventtype:)). Apple documents no plain way to read the lock state, so a locked Mac counts as away once it is idle.

The local server starts it and owns it through its input pipe, as on Windows.

`tray/README.md`, "On a Mac", says how each part works and has the commands to build it and look at it alone.

**What the app bundle needs:**

|`Info.plist` key|Value|
|-|-|
|`CFBundleIdentifier`|`com.toxmox.askerdo`, kept for good|
|`CFBundleName`, `CFBundleExecutable`|`AskerDo`, `askerdo-tray`|
|`CFBundlePackageType`|`APPL`|
|`CFBundleShortVersionString`, `CFBundleVersion`|The package's version|
|`LSMinimumSystemVersion`|`13.0`, with `MACOSX_DEPLOYMENT_TARGET=13.0` in the build|
|`LSUIElement`|`true`|
|`NSHighResolutionCapable`|`true`|
|`NSPrincipalClass`|`NSApplication`|

[release-mac.mjs](../../integration/t3/install/release-mac.mjs) writes them, with an icon from `assets/icons`. Apple allows only digits and periods in the two versions.

Hardened Runtime on, and no entitlement: the app asks for no permission, records nothing and talks only to this Mac. `lib/tray.mjs` runs the bare program from `assets/askerdo-tray`, so that file is signed by itself as well, with `codesign --options runtime --identifier com.toxmox.askerdo`. On a Mac `scripts/build-tray.mjs` builds it there. It is not committed.

## The two chips

T3 has a download for each chip, and so has AskerDo. What differs is one table, [mac-chips.mjs](../../lib/mac-chips.mjs):

|What|Intel|Apple silicon|
|-|-|-|
|In the files' names|`intel`|`apple-silicon`|
|Node 26.14.0 in the package|`darwin-x64`|`darwin-arm64`|
|Rust that compiles there|`x86_64-apple-darwin`|`aarch64-apple-darwin`|
|Oldest macOS for [that Node](https://github.com/nodejs/node/blob/v26.14.0/BUILDING.md#platform-list)|13.5|13.5|
|Oldest macOS for [that Rust](https://doc.rust-lang.org/1.98.1/rustc/platform-support/apple-darwin.html)|10.12|11.0|

- **Node sets the limit,** 13.5 on both. AskerDo's own three programs are built for macOS 13.0.
- **Intel is the second tier** for Node's makers, until early 2028, and for Rust's. Both publish these versions for it.
- **One Mac makes both files.** Apple's tools and Rust build for either chip. The parts then carry a second Node, of the Mac that packs, and it is left out of the file. What was built for the other chip cannot be started there, only checked.
- **The wrong file is refused** by the install script before it changes anything, and the wrong parts by `make.sh`. They ask the hardware, because an Intel program on Apple silicon is told "Intel". macOS itself does not open the install app for Apple silicon on an Intel Mac.
- **A package is checked for its chip** when it is made: Node, the connector's two programs and the menu bar app. An installed connector counts only when it is for the chip it runs on.
- **The sources are the same,** and so is the connector's hash. One panel and one builder window fit both chips and Windows.
- **Signatures are the same.** An Intel Mac would run a program without one. AskerDo signs and checks there all the same.

## The install file

Apple's own engineer says that a downloaded script [cannot be notarized](https://developer.apple.com/forums/thread/127709), and that double-clicking one [is blocked even inside notarized content](https://developer.apple.com/forums/thread/127403). Those posts are some years old. So the file is an app:

- **`AskerDo-for-T3-<version>-<commit>-<contents>-mac-<chip>.zip`** holds `Install AskerDo for T3.app`. Safari unpacks it by itself.
- The app is the menu bar program with the package in its resources, so no second program is written. The package is one script, `<name>.command`, in `Contents/Resources`. Opened with no arguments, the app writes a new start file that runs `/bin/sh` on that script and opens the start file in Terminal, where the setup asks what it asks on Windows ([install.rs](../../tray/src/mac/install.rs)).
- For other people it is signed, [notarized and stapled](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow). A zip cannot hold the ticket, so the app inside it does.
- **Without a signature** macOS blocks a downloaded copy until the user presses [Open Anyway](https://support.apple.com/en-us/102445) in System Settings. That is fine for the user's own Mac and not for anyone else.

**The script** (`macLauncher` in `install/files.mjs`) is text with a `.tar.gz` behind it. It checks the Mac's chip, then the size and the SHA-256 of that part, unpacks it for the user alone into `~/.askerdo/AskerDo-T3/work`, checks Node's signature, starts the setup and clears away what it unpacked. Without the app it also runs by itself: `sh <file>.command`.

**The rest of the setup** is the Windows one. `install/system.mjs` holds what the two systems do differently (the clipboard, which programs run, ending a build) and `install/codesign.mjs` asks macOS about signatures. The installed command is `~/.askerdo/AskerDo-T3/askerdo-t3`.

**Who makes what.** Windows makes everything that is the same bytes on both systems, and the Mac only what needs a Mac:

|On Windows, `pack.mjs --mac --chip <chip>`|On the Mac, `sh make.sh`|
|-|-|
|The panel, built from T3's source and checked|The connector's two programs, compiled|
|AskerDo's own files, the same list as in a Windows package|The menu bar app, compiled|
|The official Node for that chip, by its published checksum|Node's signature, checked by macOS|
|The sources and scripts the Mac compiles and packs with|The `.tar.gz` behind the script, and the app around it|
| |With a Developer ID: the signatures, Apple's check and its ticket|

The Mac needs no Node, no Git and no checkout. [Packaging](packaging.md#make-a-package-for-a-mac) has the commands. A package that lacks Node, one of the connector's programs or the menu bar app, or holds one for another system or chip, is refused.

**The window** is one for both systems. The panel names the connector by a hash of its sources, and those are the same files on a Mac. The builder signs the AskerDo commit, the T3 version and the window's own checksum, and names no system. A PC and a Mac check the same things and then look for the connector with that hash among their own. So a Mac takes a [builder's](builder.md) window when its package was made from the same commit. Without one it [builds its own](auto-build.md) and seals it with the same code.

Signed programs are always replaced by a new file and never written in place, because Apple warns that [the kernel remembers the old signature](https://developer.apple.com/documentation/security/updating-mac-software).

## What differs from Windows

- Alerts are at the top right. As AskerDo's own cards they also show while a Focus is on. Pausing them in AskerDo's menu works as on Windows.
- "Open With" becomes "Show in Finder".
- macOS shows a notice when the login item is added. From macOS 15 on it asks for the local network permission when the board is on another computer.
- Choosing the panel's folder with **Browse** takes Command Shift G, because the folder is hidden.
- The terminal finish check is not offered.
- The file lock guard does not hold, and two more hold less, as said above.

## Check the Mac code without a Mac

The Mac side of `tray/` type checks on Windows, for both chips. Only linking needs a Mac. Once per PC: `rustup target add x86_64-apple-darwin aarch64-apple-darwin --toolchain 1.98.1`. Then in `tray/`, for each of the two: `cargo check --target <target>`, with `--features t3-controller --bin askerdo-t3` for the connector.

## Try a package on a Mac

For an agent on the Mac, one step after the other, with a new package, another chip or another macOS. Write down what each prints. The commands are the same on either chip. Where the answers differ, both are given.

**Before you start**

- The user has said yes to using this Mac. The T3 there is in use: installing the panel reloads its windows once, and removing needs the user's hand. So the user is there from step 9 on.
- You need one file from the Windows PC, `AskerDo-for-T3-<version>-<commit>-mac-<chip>-parts.tgz` for this Mac's chip, `intel` or `apple-silicon` ([packaging](packaging.md#make-a-package-for-a-mac)). A copy over the network keeps it free of the mark macOS puts on downloads, which `tar` passes on. Work in `~/askerdo-mac` and nowhere else.
- Steps 1 to 4 only read. **Stop and report** when one shows something else than it should.
- Never answer a keychain question and never type a password. That is the user's.

### Look first

1. **Which T3 server runs there.**

   ```bash
   cat ~/.t3/userdata/server-runtime.json
   ps -axo pid,ppid,lstart,command | grep -i "t3" | grep -v grep
   launchctl print gui/$(id -u)/com.t3tools.t3code.service
   ```

   You should see a server whose process is a child of `T3 Code (Nightly)`, and `Could not find service` from the last line. If the service is there and holds the port, stop: the connector does not support that case, and threads there would show in the panel but not connect. Leave any token in the first file out of your report.

2. **The Mac itself:** chip, macOS version, build tools, signing identities.

   ```bash
   sysctl -n machdep.cpu.brand_string; uname -m; sw_vers; xcode-select -p; security find-identity -v -p codesigning; ls ~/.rustup/toolchains ~/.cargo/config.toml
   ```

   You should see an Intel name and `x86_64`, or an Apple name and `arm64`, then macOS 13.5 or later and a folder for the build tools. No identity is fine. A `~/.cargo/config.toml` is not: the connector refuses to compile below one, so ask the user.

3. **The signature check of T3 and how long it takes,** on the app, then on the process id from step 1 in place of the path.

   ```bash
   time codesign --verify --deep --strict -R '=anchor apple generic and certificate leaf[subject.OU] = "ARK85ZXQ4Z"' "/Applications/T3 Code (Nightly).app"; echo $?
   ```

   You should see `0`. The connector does this once at its start and before each grant, so report the time. Without `--deep`, the code inside the app is only looked at quickly.

4. **T3's session commands answer** with no keychain question.

   ```bash
   APP="/Applications/T3 Code (Nightly).app/Contents"
   ELECTRON_RUN_AS_NODE=1 "$APP/MacOS/T3 Code (Nightly)" "$APP/Resources/app.asar/apps/server/dist/bin.mjs" auth session list --json | head -c 300
   ```

   You should see JSON.

### Build

5. **The tools,** when step 2 found none. The first opens a window for the user. Rust's own installer is at [rustup.rs](https://rustup.rs).

   ```bash
   xcode-select --install
   ```

   ```bash
   rustup toolchain install 1.98.1 --profile minimal
   ```

6. **The parts and the tests of the two programs.**

   ```bash
   shasum -a 256 AskerDo-for-T3-*-parts.tgz
   mkdir -p ~/askerdo-mac && tar -xzf AskerDo-for-T3-*-parts.tgz -C ~/askerdo-mac
   RUST=$(echo ~/.rustup/toolchains/1.98.1-*-apple-darwin/bin); export CARGO="$RUST/cargo" RUSTC="$RUST/rustc"
   cd ~/askerdo-mac/source/tray && "$CARGO" test --locked --bin askerdo-tray && "$CARGO" test --locked --features t3-controller --bin askerdo-t3
   ```

   You should see the checksum the PC printed, and every test pass. A fault here is in `tray/src/mac` or `tray/src/t3/mac.rs`.

7. **The package.**

   ```bash
   sh ~/askerdo-mac/make.sh
   ls -l ~/askerdo-mac/packages
   ```

   You should see `Made ...`, "for your own Mac", one `.command` and one `.zip`, both with the chip in their name.

8. **What it made,** with no installation. The menu bar app started like this should print its usage and end with 2.

   ```bash
   cd ~/askerdo-mac
   for f in source/assets/askerdo-tray native/*/*/*/AskerDoT3 node/node; do echo "$f"; file -b "$f"; codesign -dvv "$f" 2>&1 | grep -E "^(Identifier|CodeDirectory|Authority|TeamIdentifier|Signature)"; done
   source/assets/askerdo-tray --version; echo $?
   sh packages/AskerDo-for-T3-*.command check
   ```

   You should see `x86_64` on Intel or `arm64` on Apple silicon for all four files, `runtime` in the flags of AskerDo's three, `com.toxmox.askerdo` and `com.toxmox.askerdo.t3`, and `HX7739G8FX` for Node. The last command shows what an installation would do, and changes nothing.

### Install and check

9. **Install,** in a Terminal window the user can see. It asks about a board, shows its list and waits for one answer. Ask the user which board. macOS shows a notice about a background item: note the name in it. With a board on another computer it also asks whether **node** may find devices on the local network: the user presses **Allow**.

   ```bash
   sh ~/askerdo-mac/packages/AskerDo-for-T3-*.command
   ```

   Then the user does what it prints: Command K in T3, `custom frontend`, **Configure**, Command V, **Trust and Use**. You should see T3 reload with the AskerDo mark at the top.

10. **Check.**

    ```bash
    ~/.askerdo/AskerDo-T3/askerdo-t3 check
    ~/.askerdo/AskerDo-T3/askerdo-t3 run status
    codesign --verify --strict -R '=anchor apple generic and certificate leaf[subject.OU] = "HX7739G8FX"' ~/.askerdo/AskerDo-T3/node/node; echo $?
    launchctl print gui/$(id -u)/com.toxmox.askerdo.board | head -20
    ```

    You should see no `STOP`, nothing to fix, `0` and the login item. `ps -axww -o pid=,comm= | grep askerdo-tray` shows the menu bar app.

11. **A connected thread.** Start a thread in T3 and give it a track. It should read, and its grant should be gone from T3's list (step 4) after a disconnect. The connector's own test reads the installed T3 with an empty profile. A new shell needs the `RUST=` line of step 6 again.

    ```bash
    cd ~/askerdo-mac/source/tray && "$CARGO" test --locked --features t3-controller --bin askerdo-t3 -- --ignored --nocapture installed
    ```

    Then end the connector by force. The last command should list nothing.

    ```bash
    pkill -9 -f 'AskerDoT3 --background'; sleep 3; ps -axo pid,pgid,command | grep native-board | grep -v grep
    ```

12. **What needs eyes,** with the user: the item on a light and a dark menu bar, a test alert over a full screen app and on a second screen without taking the focus, the activity window, a new Codex and a new Antigravity thread with AskerDo's hooks and tools, and a thread that reconnects after sleep. After a restart of the Mac the server and the item are back, and T3 still has the panel.

13. **The install app.** `open` starts it as made here. The second pair gives it the mark of a download first, as Safari would: macOS should block it until the user presses **Open Anyway**.

    ```bash
    cd "$(mktemp -d)" && ditto -x -k ~/askerdo-mac/packages/AskerDo-for-T3-*-mac-*.zip . && open "Install AskerDo for T3.app"
    ```

    ```bash
    xattr -w com.apple.quarantine "0081;$(printf %x $(date +%s));Safari;" "Install AskerDo for T3.app" && open "Install AskerDo for T3.app"
    ```

    You should see Terminal open with the setup, which says that this version is already installed.

### Follow T3, go back and remove

14. **A window for a new T3.** Turn it on. With T3 newer than the panel it starts within 20 seconds.

    ```bash
    ~/.askerdo/AskerDo-T3/askerdo-t3 run settings set t3Build on
    ```

    `tail -f ~/.askerdo/AskerDo-T3/build/build.log` shows the build, and T3 reloads once at its end. With the user's builder set (`run settings set t3Builder "<the line from its log>"`), the log says **The ready made window**, and no build follows. That holds only for the commit the builder has. To test the stop, turn `t3Build` off during a build: `ps -axo pid,command | grep AskerDo-T3/build` then lists nothing but itself.

15. **Go back.** After one installation it says that there is no earlier version. For a real one, install a second package, made in an empty folder from the parts of another commit.

    ```bash
    ~/.askerdo/AskerDo-T3/askerdo-t3 go-back
    ~/.askerdo/AskerDo-T3/askerdo-t3 check
    ```

    You should see the earlier version in use. The same command switches back.

16. **Remove,** with the user there: it asks for **View** and then **Restore Bundled Frontend** in T3 first.

    ```bash
    ~/.askerdo/AskerDo-T3/askerdo-t3 remove
    ls -la ~/.askerdo ~/Library/LaunchAgents/com.toxmox.askerdo.board.plist
    ps -axww -o pid=,comm= | grep -i askerdo
    ```

    You should see "AskerDo for T3 is removed", T3 with its own look, no login item and no program of AskerDo's. The board and the settings stay.

17. **Leave the Mac as it was.** `rm -rf ~/askerdo-mac` takes the parts and the packages. Rust and Apple's tools stay unless the user wants them gone.

## What is still open

**Apple silicon.** Nobody has run AskerDo there. The steps above are the way to try it.

**Apple signing.** The files on the [releases page](https://github.com/ToxMox/askerdo/releases) are signed with a Developer ID and checked by Apple. That takes an Apple Developer membership, and only its [account holder](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/) can make the certificate. [Packaging](packaging.md#make-a-package-for-a-mac) has the two options that sign. A file made without them is for the Macs of whoever made it.
