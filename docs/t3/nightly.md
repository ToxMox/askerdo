# T3 Code Nightlies

The panel is built for T3 Code Nightly `0.1.18-nightly.20261224.6733`, which [nightlies.json](../../integration/t3/ui/nightlies.json) names. A newer Nightly opens it too while T3 keeps the same [protocol number](version-notice.md#when-the-screens-cannot-connect). The [AskerDo connector](nightly-controller-compatibility.md) accepts any Nightly from 6574 on that proves it is T3's own.

## Target

AskerDo follows the Nightly in use. There is no parallel stable release. Panels installed earlier stay on disk, so open windows keep working.

## Move to the next Nightly

Commit your changes, then name the version:

```pwsh
node integration/t3/install/pack.mjs --nightly 0.1.18-nightly.20261224.6733
```

1. It finds the commit of that release tag and downloads the source by commit. The archive has to carry that commit id.
2. It applies each of AskerDo's changes to the five host files. A change names the T3 code it relies on, and that code has to be there exactly as often as expected. Other edits in the file do not matter.
3. It writes the version to [nightlies.json](../../integration/t3/ui/nightlies.json) and the launcher that names it.
4. It type checks, builds, runs every panel check and the saved thread, then makes the [package](packaging.md#make-the-package).

If T3 changed code that AskerDo relies on, nothing is written. The message names each place by file and line, what AskerDo does there and the code it expected. Read that code upstream, then adapt the change in [mount.mjs](../../integration/t3/ui/mount.mjs). A wording can be added beside the old one, so earlier versions still mount. If the build or type check fails on an import, adapt [the adapter](frontend.md#what-ties-the-panel-to-t3). It also stops when T3 moves a file or asks for another Node major or pnpm. If a check fails, the two files go back to how they were. Fix AskerDo, commit, and run the same line again. Commit the two files after it passes.

### Have the next package waiting

While T3 on the PC is still the target, keep it as the target and make both packages from one commit:

1. `node integration/t3/install/pack.mjs` makes the package for the target.
2. The same line with `--nightly <the newer version>` makes the one for the version T3 updates to.
3. `git checkout -- integration/t3/ui/nightlies.json integration/t3/lab/review-turn.ps1` puts the target back. Commit those two files instead once T3 has updated.

Install the first and put the second in `%LOCALAPPDATA%\AskerDo-T3\packages`. It waits there and [installs itself](install.md#after-a-t3-update) once T3 is at its version.

## What the target asks for

- **Build tools.** Node 26.14.0 and pnpm 12.26.0. T3 itself asks for Node 26.15.1, and the frozen install and build pass with the pinned one.
- **Protocol.** T3's protocol number is 2.
- **Build 6701 or later.** T3's contracts have no single entry since then, so each import names its part. The [adapter](frontend.md#what-ties-the-panel-to-t3) holds them all, and an earlier build does not mount.
- **The rows of a thread.** T3's chat view keeps only an outline of a thread and leaves out its steps, so the panel reads the rows and the structure itself, through two of T3's own hooks.
- **Files beside T3's archive.** 6701 keeps fonts and wasm files unpacked and unsigned. The connector accepts one when it matches the [index T3's signed program vouches for](nightly-controller-compatibility.md#what-the-controller-checks).
- **An older panel on a newer T3.** [older-panel.mjs](../../integration/t3/lab/older-panel.mjs) opens a saved thread with the panel of the Nightly before, sends a message and reloads. The [finish check](testing.md#the-finish-check) covers the rest: run it after T3 updated and before `finish-panel.mjs` builds again, and it uses the earlier panel. The 6720 panel passed both on 6733.
