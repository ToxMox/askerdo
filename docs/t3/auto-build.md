# The window follows T3 by itself

You update T3, and AskerDo puts the matching window in. Until then the present window keeps working. One setting of the PC, `t3Build`, says how:

|`t3Build`|What the PC does after a T3 update|
|-|-|
|`ready`, unless you change it|Takes the finished window [from GitHub or your own builder](builder.md), and looks again while it is not there yet. It never makes one|
|`on`|The same, and makes the window itself when there is still no finished one after 20 minutes|
|`off`|Nothing. The screens stay until you run a newer AskerDo package|

## What happens

1. T3 updates itself. AskerDo's local server sees the new program within 20 seconds.
2. If no [package](install.md#after-a-t3-update) for that version is on the PC, it asks [the builder](builder.md) for the window that fits the AskerDo installed there. It never reads a checkout, so work in progress cannot get in.
3. A finished window is taken, and the next step falls away. Without one, the PC looks again every 5 minutes, and later up to an hour apart.
4. At `on`, when 20 minutes brought no finished window, it fetches T3's source for exactly that version, applies AskerDo's changes, builds the web client and [proves what a new T3 can break](#what-it-proves).
5. Only a window that passed becomes a package, in the folder where packages install themselves. T3's windows reload once.

It asks nothing. [One notice](#what-you-see) says how far it is. A T3 version you skipped is never built. If T3 updates again meanwhile, the build starts over for the newer one.

## What you see

T3's own Update button and pill show T3's part. Then a notice of T3's kind comes up at the top right of every T3 window on that PC, whichever thread is open and also with AskerDo's panel closed. It says **Getting AskerDo ready for the new T3**, the step, and that T3 reloads once and nothing you typed is lost:

|Step|What the build is doing|
|-|-|
|1 of 5|T3's source and the build tools come in, and the source is unpacked|
|2 of 5|T3's packages|
|3 of 5|The web build, beside the type check|
|4 of 5|The saved thread in the hidden browser, and the rest of the type check|
|5 of 5|The package is made and installs itself|

- **For a finished window** there are no steps to count: it says that it is taking the finished screens, and how many megabytes of them are here. While none is there yet, it says that the new screens are not out yet and come in by themselves. When T3 has a newer version already and [no window is made](builder.md#on-github) for the one you run, no notice comes up, and the panel's line says that the new ones come after T3's next update.
- **The step comes from the build.** `follow.mjs` writes it into `build.json` as each part begins. The local server hands it out on the panel's route `build`, which names no thread, and [pcNews.ts](../../integration/t3/ui/pcNews.ts) asks for it every 2 seconds during a build and every 10 seconds otherwise. [buildNotice.tsx](../../integration/t3/ui/buildNotice.tsx) draws it.
- **Closed, it stays closed** for that T3 version, in every window. After the reload a window that showed it says for 6 seconds that AskerDo's screens match the new T3.
- **When the build stops without a window,** the notice goes away. The [one line](version-notice.md) in the panel says why, when there is something to say.
- **During an update of AskerDo** this notice stays away. The screens for the new T3 are then the last step of [that update's own notice](install.md#a-new-askerdo-version), so only one of the two is up at a time.
- **Another PC's build is not told.** A window on this PC tells only of this PC's build, also while it shows a thread of another PC.

It is not part of T3's update pill, because T3 locks its Update button while anything runs there, and the pill names only T3's own servers.

## What it proves

AskerDo's own behaviour was proven where AskerDo was built, by every panel check. A PC repeats none of those, because only T3 is new there:

|Check|What a new T3 can break|
|-|-|
|Every place AskerDo changes in T3's code|The code there reads differently, or is gone|
|T3's web build, with every AskerDo file in it|A module moved or no longer builds|
|The types|A T3 part, value or setting AskerDo uses has another shape|
|T3's React compiler, on the chat screen|The chat screen redraws without end|
|A saved thread on T3's own server, in a hidden browser|The chat, AskerDo's band or a tab of its panel does not draw, the panel leaves the chat no room, or a color it uses is gone|

All the code AskerDo takes from T3 is named in `ui/t3*.ts` and in the changes to T3's files, and T3's types cover it. The panel checks draw AskerDo's files with stand-in data, so none of them proves a tie to T3 that these five miss.

## What it downloads

A finished window is one file of about 113 MB. The rest is for a PC that makes its own:

|From|What|First build|Later builds|
|-|-|-:|-:|
|codeload.github.com|T3's public source for the version you run|157 MB|157 MB|
|registry.npmjs.org|What T3's own build needs, by the checksums in T3's list|677 MB|What T3 changed. From 6720 to 6733 nothing|
|registry.npmjs.org|The build tools, pnpm and TypeScript|31 MB|Nothing|
|cdn.playwright.dev|A test browser, again when T3 moves to another version of it|124 MB|Nothing|

Nothing is sent, and no sign-in is used. These packages' programs run as in T3's own build. Install scripts are off.

## What it costs a PC

Measured on 2026-12-24 on a PC with 8 processor threads and a fast connection, busy with other work: a first build for 6720 with every download, then one for 6733 on the files it kept.

|Step|First build|Later build|
|-|-:|-:|
|T3's source: download and read it, and the build tools beside it|18 s|20 s|
|Unpack it|4 s|6 s|
|T3's packages|106 s|4 s|
|The web build, 26 s, beside the types, 31 s, and the test browser, 6 s once|31 s|31 s|
|The saved thread in the hidden browser|29 s|31 s|
|The package|8 s|8 s|
|**The package is ready after**|**3.5 minutes**|**2 minutes**|

The saved thread starts as soon as the web build is done, so the steps add up to a little more than the total. AskerDo sees a new T3 within 20 seconds, and a ready package too.

|Cost|First build|Later build|
|-|-:|-:|
|Disk while it runs, and it needs 8 GB free|4.8 GB|1.4 GB more than is kept|
|Memory, while it checks the types|7.6 GB|7.4 GB|

Between builds it keeps about 2.9 GB: T3's packages, the build tools and the test browser.

Its programs run below normal priority, so T3 or a game goes first: a test program that drew 60 frames a second while the second build ran was late for 5 of 2,900 frames. Only the test browser's drawing part raises its own priority. One build runs at a time. After each one, everything the next build does not need is deleted.

## When it cannot

|What happened|What AskerDo does|
|-|-|
|T3 changed code AskerDo relies on, or a type check fails|Stops, keeps the present window and says in one line that the new screens need a newer AskerDo. It tries again only with another AskerDo or T3|
|No connection|Tries again every hour|
|A check fails twice, the second time by itself|Tries again after 1, 2, 4 and up to 24 hours. After the third time the line says so|
|The PC goes off|Starts again when the local server does|
|You went [back](install.md#later) a version|A running build ends, and nothing is built until you ask for a version again|
|You installed another AskerDo meanwhile|The build starts over from that one|

`askerdo-t3.cmd check`, or `askerdo-t3 check` on a Mac, names the place in T3's code. The log is `build/build.log` in the `AskerDo-T3` folder.

## Turn it on or off

In PowerShell on Windows:

```powershell
& "$env:LOCALAPPDATA\AskerDo-T3\askerdo-t3.cmd" run settings set t3Build on
```

In Terminal on a Mac:

```bash
~/.askerdo/AskerDo-T3/askerdo-t3 run settings set t3Build on
```

`ready` goes back to finished windows alone. `off` ends a running build and deletes what it kept. The window in use stays. The setting belongs to one PC.

## Why a PC can build its own

- **It needs nobody.** A PC needs nothing but the AskerDo package: no server, no second PC and no source checkout.
- **It never waits for anyone.** GitHub can be late, and a builder can be off.

A [finished window](builder.md) is quicker, and this build is what a PC at `on` falls back to.
