# Packaging the T3 integration

One file installs or updates AskerDo on a user's PC. This page is for the PC that makes it. What the file does when it runs is in [Install AskerDo in T3](install.md).

## Make the package

You need Windows x64, Node 26, Git, and Rust 1.98.1 for `x86_64-pc-windows-msvc` with the tray's crates already in Cargo's cache. The AskerDo connector compiles offline, so build the tray once first. Commit your changes, then run:

```pwsh
node integration/t3/install/pack.mjs
```

It prints the file, its size and its SHA-256. This makes a `.cmd` for your own PCs. Windows cannot put a signature in one, so give its SHA-256 to whoever installs it: its own checksum finds damage, not who made it.

For a file other people get, [make a release](#make-a-release).

|Option|Default|Use|
|-|-|-|
|`--out <folder>`|`integration/t3/.build/packages`|Where the file goes|
|`--cache <folder>`|`integration/t3/.build/package-cache`|Downloads and the compiled AskerDo connector|
|`--store <folder>`|`integration/t3/.build/releases/own`, or a folder there named for the `--nightly`|Saved panel builds. A panel made from the same sources is used again|
|`--sign <program>`|none|[Make a release](#make-a-release): an `.exe` that this program signs, with the connector signed inside|
|`--mac`|off|[The parts of a Mac's file](#make-a-package-for-a-mac) in place of a Windows package. Not together with `--sign`|
|`--chip <chip>`|none|With `--mac`, which kind of Mac the parts are for: `intel` or `apple-silicon`|
|`--on <chip>`|the one `--chip` names|With `--mac`, which kind of Mac makes the file from them|
|`--nightly <version>`|none|[Move to that T3 version](nightly.md#move-to-the-next-nightly) first, with every panel check. Naming the version it is at already only adds the checks. Do that for every package that goes to a PC with [`t3Build`](auto-build.md) on: that PC does not run them|

The first run downloads the T3 source, Node 26.14.0 and pnpm 12.26.0. It refuses uncommitted changes, so a package always matches one commit. Nothing is installed or sent.

## Make a release

```pwsh
node integration/t3/install/pack.mjs --sign <signing program>
```

One command, two signings. It hands the program the connector's two files first, takes them back signed, puts them in the package and then hands it the finished `AskerDo-for-T3-<version>-<commit>-<contents>.exe`. The file appears in the output folder only once it is signed.

**The signing program** is an `.exe`, or a `.ps1` that PowerShell 7 runs. It gets the files to sign as its arguments, signs them where they are and ends with 0. When it is a window, close it before you start and again after each signing, since the command waits for it to end. AskerDo holds no key and no sign-in, and the signing never happens in the [builder](builder.md), which runs packages by many other people. Sign with the description `AskerDo` and the link `https://github.com/ToxMox/askerdo`.

It stops, and leaves no file, when one of the three is unsigned, was signed by another publisher, does not name that link, or was changed in any other way. The publisher is `ASKERDO_PUBLISHER` in [check.mjs](../../integration/t3/install/check.mjs).

Signed connector programs stay in the cache. While their sources are the same, the next release signs only the installer.

Check a finished file, also after you moved it:

```pwsh
node scripts/check-t3-signed.mjs <file>
```

**The program in the `.exe`** is AskerDo's own, in [program/main.rs](../../integration/t3/install/program/main.rs). It checks the package behind it, unpacks it with Windows' own `tar`, runs the setup and tidies up, as the `.cmd` does and with the same options. It uses no library but Windows' and asks for no administrator. It compiles with the connector's Rust, offline.

**Signed and unsigned together.** A package a PC [makes for itself](auto-build.md) is a `.cmd` and never signed. It takes the connector that is installed, so a signed one stays signed. A signed release replaces an unsigned connector of the same build. While a thread uses that one it stays, since both do the same.

A PC whose AskerDo is from before the `.exe` finds only a `.cmd` in its `packages` folder. Run the first `.exe` there by hand.

## Make a package for a Mac

Windows makes the parts and a Mac makes the file from them, because only a Mac can compile and sign its programs. [Who makes what](mac.md#the-install-file) has the split.

There is one file for each kind of Mac, as T3 has. **About This Mac** in the Apple menu names the chip: Intel, or Apple M1 and later. The chip is in every file's name, and a file on the other kind of Mac says so and changes nothing. One Mac can make both, so you need only one.

1. On the PC, with your changes committed. It needs no Rust. The panel is the one a Windows package from this commit has, so a saved one is used again. Run the line for the file you want. When the Mac that will make it has the other chip, add `--on` with that Mac's chip:

   ```pwsh
   node integration/t3/install/pack.mjs --mac --chip intel
   ```

   ```pwsh
   node integration/t3/install/pack.mjs --mac --chip apple-silicon
   ```

   Each leaves `AskerDo-for-T3-<version>-<commit>-mac-<chip>-parts.tgz` and prints its size and SHA-256. The options are the ones above. The two differ in Node and in the name of the chip, nothing else.

2. Once on the Mac, which needs macOS 13.5 or later and no Node: Apple's command line tools and the pinned Rust. On either chip `rustup` picks the Rust for it.

   ```bash
   xcode-select --install
   ```

   ```bash
   rustup toolchain install 1.98.1 --profile minimal
   ```

   For a file for the other chip, Rust needs that chip's library too, `aarch64-apple-darwin` for Apple silicon or `x86_64-apple-darwin` for Intel:

   ```bash
   rustup target add --toolchain 1.98.1 aarch64-apple-darwin
   ```

3. Copy the file to the Mac. Then, in Terminal in its folder:

   ```bash
   mkdir -p ~/askerdo-mac && tar -xzf AskerDo-for-T3-*-parts.tgz -C ~/askerdo-mac && sh ~/askerdo-mac/make.sh
   ```

It ends with the finished files in `~/askerdo-mac/packages` and their SHA-256. It checks every part first, fetches the Rust libraries by their checksums and compiles with those alone. A second run compiles only what is missing. Unpack another version's parts into an empty folder.

|Option of `make.sh`|Environment|Use|
|-|-|-|
|`--out <folder>`| |Where the files go|
|`--identity <name>`|`ASKERDO_APPLE_IDENTITY`|The Developer ID Application certificate in the keychain that signs|
|`--notary <profile>`|`ASKERDO_NOTARY_PROFILE`|The saved sign-in for Apple's check|

**Without the last two** the file is for your own Mac. It leaves `AskerDo-for-T3-<version>-<commit>-<contents>-mac-<chip>.command`, which `sh <file>` installs, and the same as an app in a `.zip` of that name. macOS blocks a copy of that app that was downloaded until you press [Open Anyway](https://support.apple.com/en-us/102445).

**With both** it is for other people, and only the `.zip` is left. It signs the connector's two programs and the menu bar app, seals them, signs the app around them, sends it to [Apple's check](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow), waits, and puts Apple's ticket on it. It then unpacks the finished file and checks it as another Mac would. Any failure leaves no file and prints Apple's reasons. Naming only one of the two stops at once.

- **The certificate** needs an Apple Developer membership. `security find-identity -v -p codesigning` lists its name.
- **The sign-in** is saved once in the Mac's keychain by you, not by an agent. Apple asks for an app-specific password there:

  ```bash
  xcrun notarytool store-credentials askerdo
  ```

- **The signature needs a connection,** for Apple's time in it, and macOS can ask to use the certificate's key.
- **Check a finished file** on a Mac with `~/askerdo-mac/node/node ~/askerdo-mac/source/scripts/check-t3-signed.mjs <file>`.

No name, team or password is in the repository. Node keeps the signature of its own makers and is never signed again.

## What it keeps between runs

The panel and the connector's two programs build side by side. Each piece is used again only while the bytes it is made from are the same:

- **A finished panel or connector program,** in the store and the cache above.
- **The T3 source with its packages,** in `askerdo-t3-build` in the folder `git config askerdo.scratch` names, else in Temp, about 3 GB. Every build puts T3's own files back and mounts AskerDo's again first, then compiles the whole web client. A copy unused for 2 days goes on the next build, and deleting the folder only costs the next build its downloads.
- **A panel check that passed,** as an empty file in `checks/passed` in the cache. It runs again when a file it reads, the finished styles, the T3 source or Node has changed. One that fails runs once more by itself, because on a busy PC a check can run out of time beside the others.

The saved thread opens in every new build, and only the exact files it opened are saved. To run every check again, delete `checks/passed` and the saved build.

## What goes in

- **The panel,** built from the pinned T3 source with AskerDo's files mounted.
- **The AskerDo connector's two programs,** one that connects threads and one for the optional Codex finish check. The panel names the exact build of each, and the pack stops if they differ.
- **Node,** checked for the OpenJS Foundation signature. The Mac's, one for each chip, is checked by its published checksum here and by its signature on the Mac.
- **AskerDo itself:** the command, the hooks, the tools, the installer, the guide pages, the [install page](install.md) and the question file. No tests, labs or notes. The list is `app` in [pack.mjs](../../integration/t3/install/pack.mjs), so a new file outside those folders has to be added there.

A public package has to be made from the cleaned public copy, since it contains the source.

## Where a PC finds a newer one

The installer and the local server look in the places listed in [updates.mjs](../../integration/t3/install/updates.mjs). They download nothing. The file of a new AskerDo version comes after a press on **Update** in the panel ([newest.mjs](../../integration/t3/install/newest.mjs)), and stays in one of these places only when its install failed. A [finished window](builder.md) is no package until it is on the PC. When none has the version T3 is at, a PC with `t3Build` on [makes the package itself](auto-build.md), with the same code as here ([package.mjs](../../integration/t3/install/package.mjs)).

## Check an installed copy

```pwsh
node bin/askerdo.mjs status --t3
```

It reads local files only: the panel against its receipt, both programs of the AskerDo connector against the panel, the T3 version last recorded, the shared command and the hooks. It cannot see which page an open window loaded or whether a provider trusts a hook. On a user's PC, `askerdo-t3.cmd check` does the same for a package.

## Use a checkout in place of the package

For development. A PC uses one or the other: run `askerdo t3 undo` before moving to the package.

**Threads.** `node bin/askerdo.mjs t3 setup` lists the entries it would add to Codex and Antigravity with an approval value. Repeat it with that value. It needs Node 26 in Program Files. `t3 undo` takes it back.

**The panel.** The release tool builds one into a store and can select it for a watched folder. The options are in [frontend.mjs](../../integration/t3/release/frontend.mjs), and [live.mjs](../../integration/t3/release/live.mjs) puts a build into the watched folder.

### The Codex finish check

An extra Codex hook, `codex-stop`, checks a turn you select for unfinished work before it ends. No other thread is checked, in any provider: a turn ends when it wants to. The package does not include the hook. It needs the default Codex home and PowerShell 7 at the root of the checkout.

1. Prepare the client. This creates local files and a signing key, and changes no Codex setting.

   ```pwsh
   $version = node integration/t3/release/review.mjs digest
   node integration/t3/release/review.mjs prepare $version
   ```

2. Preview the registration, then repeat it with the approval value it prints.

   ```pwsh
   node bin/askerdo.mjs hooks install codex-stop
   ```

3. Trust it, which prints a value of its own.

   ```pwsh
   node bin/askerdo.mjs hooks trust codex-stop
   ```

4. `node bin/askerdo.mjs hooks status` should show `codex-stop` as `current` under `user`. Reopen Codex threads that were running.

After an update that leaves it `outdated` or `unverified`, prepare again, use `update` in place of `install`, and review its trust again.
