# T3 version notice

The open AskerDo panel in T3's desktop app, on Windows and on a Mac, compares the running T3 with the release its frontend was mounted for. It reads what T3 has already given the window, so this comparison needs no file or request. What to do about it is in [After a T3 update](install.md#after-a-t3-update). The notice of a new AskerDo is another one, above it: [A new AskerDo version](install.md#a-new-askerdo-version). While an update of AskerDo is at work, only that one shows.

|T3 on this computer|Panel|Guide, Local installation|
|-|-|-|
|Same release|Nothing|T3 version: Matches this build|
|A later Nightly on a panel built from 6574 or later|One quiet line that everything keeps working and a newer package brings the new screens. Closing it hides it for that T3 version|Newer Nightly, with both versions, how to update, and a reminder that the AskerDo connector checks compatibility at connection time|
|A later Nightly on a PC that [follows T3](auto-build.md), as each does unless `t3Build` is `off`|Nothing beside the [notice of the build](auto-build.md#what-you-see), or one quiet line that says why the new screens are not here|The same|
|An older release, a different channel or another mismatch|One notice naming both versions|Different|
|Not reported, disconnected or a server of another system than the window's|Nothing|Unconfirmed, with the release this build expects|

The [frontend build](../../integration/t3/ui/hosts.mjs) stays pinned to an exact T3 source revision. A T3 update changes the server underneath it. The panel identifies a later Nightly by comparing the numeric release, then the publication date and build number. This comparison never authorizes access. A newer server can work with the existing panel while interface changes still require a rebuild.

## When the screens cannot connect

T3 never compares a custom frontend with itself. It keeps serving the saved folder after an update. Four things can then go wrong:

|What happened|What the user sees|
|-|-|
|T3 speaks another [protocol number](https://github.com/pingdotgg/t3code/blob/v0.1.18-nightly.20261223.6656/packages/contracts/src/environment.ts) than the panel's screens|AskerDo's own page: why nothing connects, and one button for T3's own screens|
|The panel's folder is gone when T3 starts|T3 opens its own screens and keeps the choice|
|Files disappear while T3 runs|T3's page **Custom frontend unavailable** with **Use bundled frontend**|
|The screens crash|T3's error page, which has the same button|

Only the first has no way out in T3, so [serverCheck.ts](../../integration/t3/ui/serverCheck.ts) covers it. The mount adds one import at the end of T3's `main.tsx`. It runs before any thread opens and asks the local server's public `/.well-known/t3/environment`. AskerDo does not press the button for the user, because T3 then forgets the folder and asks for **Trust and Use** again. A matching package installed while the page is open needs neither: T3 reloads the folder it already trusts.

## Where the versions come from

- **Expected:** [mount.mjs](../../integration/t3/ui/mount.mjs) writes the release whose five host files it matched into the panel.
- **Running:** `environment.serverVersion` in the config T3 captures when the window's session with this PC's own server opens (`environmentSession.initialConfigValueAtom`). Both supported builds have it, and stock T3 uses the same value to find local media. It becomes empty when that session ends, so a restarted T3 reports again.

These stock values were rejected:

|Value|Why it cannot identify the installed T3|
|-|-|
|`APP_VERSION`|Compiled into the frontend, so here it describes the AskerDo build|
|T3's version mismatch banner|Reports only a server older than its client|
|The primary environment's `serverConfig`|Can come from a cache that outlives the session|
|The thread's `serverConfig`|Belongs to the thread's machine, which can be remote|
|The desktop update state|Needs another desktop call and names the executable, while AskerDo connects to the server|

The panel shows nothing in a browser or in a remote machine's thread. A server reporting another system than the window's, such as WSL on Windows, counts as unconfirmed.

## Checks

On 2026-12-23, on Windows, against stock `0.1.18-nightly.20261223.6656` source: the quiet line showed once for each later version, stayed closed through a restart and fitted at 238 pixels. [connect-check.mjs](../../integration/t3/ui/connect-check.mjs) fed a fixture server's protocol numbers to the built check. Another number, or none, brought up the page. The same number, or T3's own frontend, did not.

On 2026-12-21, on Windows, against stock `0.1.18-nightly.20261221.6574` source:

- The overlay mounted on 6574 and on 0.1.16. ChatView compiled and the mounted TypeScript passed on 6574.
- On the 6574 mount, a synthetic later Nightly moved the version details into the Guide without a panel warning. Both numbers fit at 238 pixels. An earlier build still produced the warning at all four widths.
- [version-check.mjs](../../integration/t3/ui/version-check.mjs) fed synthetic descriptors through T3's own session atoms into the panel. It went from unreported to another release, to a closed session, to the expected release and to a Linux server. Each version appeared once, and nothing overflowed at window widths of 238, 438, 900 and 1400 px in light and dark.

Run it on a mounted checkout with its dependencies and Playwright's Chromium:

```powershell
node integration/t3/ui/version-check.mjs $mounted
```

## Limits

- On a Mac the notice has only met sample data: version-check draws the panel once as a Mac.
- Neither notice has been seen in an installed T3 after a real update. Nightly 6600 and 6656 both use protocol 2, so the page has only met a fixture.
- They appear only while the AskerDo frontend loads. On T3's own screens AskerDo cannot report anything, and `askerdo-t3.cmd check` does (`askerdo-t3 check` on a Mac).
- The version is the local server's. T3 ships it with the desktop app, but the notice does not inspect the executable.
