# Staying connected after T3 updates itself

The Windows controller, the native part of the [AskerDo connector](self-connect.md), accepts T3 Code Nightly 6574 and any newer Nightly that proves itself on the user's PC ([the decision](decisions.md#agreed-direction)). Mac is outside this page.

## The problem

T3 published 13 nightlies from 2026-12-18 to 2026-12-20, four or five a day. A controller that accepts one exact version string stops working at each of them until a developer edits the pin, rebuilds and installs. The string is also weak evidence: it says what a file claims to be, not who published it.

## Which pins belong where

|Pin|Where|Needed by|After a T3 update|
|-|-|-|-|
|Upstream commit, source tree digest, dependency lock, host file blobs|`ui/hosts.mjs`, `ui/mount.mjs`, `ui/replay-source.mjs`, `release/frontend.mjs`, `release/store.mjs`|Building and mounting the frontend, repeatable labs|Stay exact|
|Executable and archive SHA-256, certificate thumbprint|`lab/claude-surface.mjs`|Lab evidence about one named build|Stay exact|
|Oldest accepted Nightly, publisher identity|`runtime.rs`, `windows.rs`, `mac.rs`|**The installed user path**|Keep working|
|Exact Beta version|`windows.rs`|The installed user path on Beta 0.1.16|Stays exact|
|Exact version string|`review-turn.ps1`|The finish check command the Help tab copies|Can stay exact|
|AskerDo package manifest, receipt and file hashes|`package.rs`|AskerDo's own package|Unaffected|

The board reader ([native-board.mjs](../../integration/t3/native-board.mjs)) and the launch selection name no T3 version. The frontend has its own pins and is outside this note. If its Guide does not load after an update, there is no button to start the controller.

## What upstream data shows

**Signing.** The certificate tables of 15 published Windows installers, 0.1.16 to 6574:

|Property|Across the 15 builds|
|-|-|
|Certificates|8, each valid for three days|
|Issuing Microsoft CA|4 different names|
|Subject|Always `CN=T3 Tools Inc, O=T3 Tools Inc, ...`|
|Publisher identity in the certificate's key usages|Always `1.3.6.1.4.1.311.97.849799012.157006516.202799654.730961711`|
|Trusted timestamp|Always present, inside the certificate's three days|

A thumbprint or issuer cannot follow an update. The publisher identity can. T3's own updater names its publisher as `T3 Tools Inc` in `app-update.yml`.

**Contracts.** Git blobs compared at 12 nightlies from 6303 to 6574, and at `main` `6938ad5c`:

|Contract|Changes|
|-|-|
|Runtime record, session CLI, its scopes and JSON, running-server revoke, `bin.ts`, `contracts/auth.ts`, state paths|None|
|Loopback claim|Absent at 6303 and 6399, present and unchanged from 6451|
|Descriptor (`contracts/environment.ts`)|2, protocol still 2|
|Read scope table (`RpcAuthorization.ts`)|2|
|Desktop backend launch|2, still the desktop executable with `apps/server/dist/bin.mjs`|
|Thread projection (`orchestrationV2.ts`)|7|

What the controller needs before a grant is stable. The projection it reads afterwards is what moves.

## What a build can prove before a grant

The [compatibility check](../../integration/t3/lab/nightly-compat-check.mjs) ran against the installed 6574 with no 6574 version, hash or thumbprint in it. It used an empty throwaway home and never touched the real profile's sessions.

|Check|Result|Time|
|-|-|-:|
|Windows reports the signature valid, with the T3 publisher identity|Pass. Node's own valid signature was refused|1.6 s through PowerShell|
|The signed executable vouches for `server.asar`|Pass. Its `ELECTRONASAR` resource holds the SHA-256 of the archive's index. An altered index and a missing or repeated row were refused|1 ms|
|Every packed server file matches that index|4,684 of 4,684|0.24 s|
|File version equals the archive's package version|Pass|-|
|`auth session` issue, list and revoke on the empty home, no server|One `orchestration:read` bearer, at most 15 minutes, listed once, gone after revoke|3.6 to 5 s|
|A private loopback server's record, descriptor and protocol|Agree. Record version 1, protocol 2|2 s|

- **Mixed installations are caught without a stored hash.** The signed executable names its own archive.
- **T3 does not enforce this itself.** The executable's Electron fuse for archive integrity is off, so the check has to be AskerDo's.
- **Files beside the archive are separate.** 27 native libraries differ from the index because they are signed after packing. The controller requires T3's own embedded signature on each, and all 27 have it. From 6701 on, 11 fonts, wasm files and a 3D model are unpacked too. They carry no signature and match the index byte for byte, so the controller accepts them by it.

**Listener pair.** The running desktop, with network access on, records `host` `0.0.0.0` beside a loopback origin and holds exactly `127.0.0.1` and `0.0.0.0`, both in the recorded process. The rule contains no version and needs no change: with `host` `0.0.0.0`, exactly these two listeners, both in the recorded process, and requests only to the loopback address. Anything else is refused. This was a read of the public descriptor, the runtime record and the port table.

## What the controller checks

In this order, before it asks T3 for anything on the user's profile. This is the Windows side. [A Mac](mac.md#the-connector) checks steps 2 to 4 with one signature. The code is in [windows.rs](../../tray/src/t3/windows.rs), [runtime.rs](../../tray/src/t3/runtime.rs), [desktop.rs](../../tray/src/t3/desktop.rs) and [saved.rs](../../tray/src/t3/saved.rs).

1. **Name.** Exactly one known desktop executable in T3's folder. It is held open so nothing can replace or write it.
2. **Version.** The Nightly shape, no older than 6574, so an old signed build cannot be put back. Beta is accepted only as 0.1.16 and skips steps 3, 4 and 6.
3. **Publisher.** Windows' `WinVerifyTrust` accepts the held executable, and its signer carries the T3 publisher identity.
4. **Server files.** The archive's index matches the hash inside the signed executable, every packed file matches the index, and every file beside it either matches the index too or carries T3's own signature. The archive's package version equals the executable's.
5. **Running server.** Runtime record version 1, protocol 2, the same exact version, a loopback origin, the process path and creation time, and every listener in that one process.
6. **Session commands.** Only on a version other than 6574: issue, list and revoke once on an empty temporary profile with no server. Exactly one `orchestration:read` bearer of at most 15 minutes must be listed as issued and be gone after the revoke. The terminal says "Checking T3 Code X before connecting." No verdict is saved.
7. **Running server again.** Step 5 must give the same answer immediately before the grant.

Thread and identity checks, the read scope, the 15-minute limit, renewal and revocation are the same for every version. No setting or prompt bypasses a failure. A T3 update ends the connection, as a restart does, and the next launch checks the new build from the start.

### When it cannot connect

Every case leaves T3, its threads and the track's assignment alone. Until the last row, no grant exists.

|Situation|What the user is told to do|
|-|-|
|T3's files are missing or in use, or Windows cannot finish the signature check|Reconnect when T3 Code has finished updating|
|A Nightly older than 6574|Update T3 Code|
|Invalid signature, another publisher, or files that do not match|Reinstall T3 Code|
|Unknown version shape, no embedded archive hash, another record version or protocol|Update AskerDo|
|T3's server was not started by the installed app, but by T3's background service or by hand|Stop that server and open the app. The track, questions and saved answers work without it|
|The session commands do not pass|Reconnect, and update AskerDo if it repeats|
|The first thread read is refused after a grant|The connection ends, and the controller revokes the grant and checks it is gone|

## Verification

All on Windows with the installed 6574, 2026-12-21. The installation was only read, and no session was issued on the user's profile.

|Check|Result|
|-|-|
|Controller unit tests|44 pass. New ones cover version order, the archive reader against altered, truncated and unhashed input, the embedded row, an unsigned file and the session answer|
|Installed files, opt-in|Pass in 0.66 s, unoptimized. The executable could not be opened for writing while held. Node's valid signature, one changed byte in a copied T3 library, and T3's other genuine archive were each refused|
|Installed session commands, opt-in|Pass in 2.4 s on an empty profile. A missing command file was refused. No folder was left|
|Compiled controller against a private T3 server|Both parts pass (a lab that is gone since the panel changed), built with the reviewed version lowered by one so that 6574 took the newer-build path. The board controller connected, reconnected and stopped on revocation. An invalid scope and an altered agent stopped before any grant. The finish controller stopped at its prompt without a grant|
|Revocation data|Windows accepted a signed program from each of 12 issuers with no cached revocation list, so a new T3 issuer does not block the user|

Run the opt-in tests from `tray`:

```pwsh
cargo test --offline --locked --features t3-controller --bin askerdo-t3 -- --ignored --nocapture
```

### Task lifecycle in the private controller

The passing `--isolated` board case above also checked pickup through finish. The [finish check](testing.md#the-finish-check) covers these steps on the installed T3 now. That case's scripted owner accepts placement, completes the artwork and the dependent print check, and records explicit review coverage. An early finish must fail. After reconnect on the original lease, Finish releases the track and the AskerDo connector's access. The last takeover check retires the viewer connection and reopens the same thread as owner.

These are assertions in that recorded run, with a private board, T3 server and controller build. A live Nightly model completing this workflow and a takeover on a daily-use track remain untested.

## Limits

- When this ran, no build newer than 6574 existed, so the newer-build path ran on 6574 by lowering the reviewed version. The first real update, 6587, then passed the opt-in checks and the independent check unchanged.
- A changed thread projection shows only after a grant. The reader then refuses and the grant is revoked.
- A process running as the same Windows user can still interfere, for example by adding a file that the signed index does not list beside the archive. The controller does not list that folder.
- A revoked certificate is refused only when Windows already holds that information. The controller makes no network request for it.
- The three-day certificates rely on their timestamp once they expire. Every build has one, but no expired T3 build was available to test with Windows.
- The controller holds T3's executable, archive and native libraries open while connected. In the Windows rehearsal, the server stop released all 29 files before the installer would need them. An installed T3 updated from 6652 to 6656 while a thread was connected, and the thread reconnected with its track.
- If T3 changes its publisher identity or stops embedding the archive hash, AskerDo refuses until it is updated.
- `review-turn.ps1` accepts exact versions only.

## Closing the check

On an unfamiliar Nightly the controller tests session commands on a disposable profile. Closing the terminal interrupts each step, including listing and revoking the trial grant. The controller removes the temporary profile. The real profile still gets its separate cleanup attempt when a connection ends.

Before the fix, closing the terminal after issuing the trial grant left a command running past the Windows close allowance. A stalled command ran for 20 seconds. In the Windows review of the fix, all 20 stops at different stages completed within 0.65 seconds and left no profile. The review used the installed 6574 commands.

## The independent check

The lab script reads the same evidence with separate code, so an error in the controller's reader would show as a disagreement. On Windows with T3 installed:

```pwsh
node integration/t3/lab/nightly-compat-check.mjs
```

It copies no T3 file, starts one private loopback server and removes its temporary folder. The published certificates were read with ranged requests for each installer's header and signature only.
