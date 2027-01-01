# Where finished windows come from

[AskerDo's window for a new T3](auto-build.md) is made once, as T3 comes out, and PCs take it finished, in seconds. AskerDo's repository on GitHub does that for everyone, and a PC looks there unless you name a builder of your own.

## On GitHub

[A workflow](../../.github/workflows/t3-windows.yml) makes a window for each new Nightly. [A timer](#the-timer) on a server starts it when T3 has one. Its own schedule, every 10 minutes, is the backup, because GitHub starts it hours late or not at all. For the newest three AskerDo releases it makes the window with the [same checks](auto-build.md#what-it-proves) a PC makes, signs it and offers it as files of the [T3 windows release](https://github.com/ToxMox/askerdo/releases/tag/t3-windows). They stay there for two weeks.

Each run makes one window, in this order:

1. The newest T3, for each of the three releases, the newest release first.
2. The twelve T3 versions before it, about three days of them, for the newest release alone. It makes only those that have a window of an earlier release, so a PC that updates AskerDo before T3 keeps its screens.

A PC on any other T3 before the newest finds no window for it. The panel then says that the new screens come after T3's next update.

It works in three jobs, because T3's packages run programs of their own during a build:

|Job|What runs in it|The key|May change the repository|
|-|-|-|-|
|look|AskerDo's own steps|No|Yes, to say what is being made|
|make|T3's packages and the build|No|No|
|offer|AskerDo's own steps|Yes|Yes, to put the window there|

The key signs only these windows. It is a secret of the environment `t3-windows`, which only the main branch reaches, and AskerDo carries its public half in [window.mjs](../../integration/t3/builder/window.mjs). A PC refuses a window that key did not sign. With a new key, PCs need a newer AskerDo.

A PC with an older release, or with an AskerDo you changed, finds no window there. The panel then says that the new screens need a newer AskerDo. [A builder of your own](#a-builder-of-your-own) can make them.

A PC sends GitHub nothing but the request for the file.

When a window cannot be made, the run says why. Only the newest AskerDo release on the newest T3 ends it red, which GitHub mails to whoever started it, and only once until such a window is made again. For the other releases and T3 versions, and for the same release on later Nightlies, the run ends green with a warning.

### The timer

[timer.mjs](../../integration/t3/builder/timer.mjs) looks every 2 minutes whether there is a window the workflow would make, by the workflow's own rule, and only then starts it. When that rule changes, run its setup again from the new AskerDo. It builds nothing. It needs a server that is always on and a GitHub key of the repository's owner: a fine-grained token for this one repository with **Actions: Read and write**. Such a key starts and stops jobs and cannot change code or read secrets.

On Unraid, put the key in `/mnt/cache/appdata/askerdo-t3-timer/key`, then as root, from a copy of AskerDo:

```bash
bash integration/t3/builder/timer-unraid.sh <owner>/<repository>
```

It becomes an app on the Docker tab, `AskerDo-T3-timer`. Its log names each job it started, and says when GitHub refuses the key.

## A builder of your own

A server of yours can do the same for your PCs, for example for an AskerDo you changed. A PC that names one asks it and not GitHub.

### What it does

1. Every 5 minutes it looks whether T3 published a new Nightly.
2. It makes the window for that version, for the newest three AskerDo versions it was given, the newest first, with the [same checks](auto-build.md#what-it-proves) a PC makes. Then it makes the three T3 versions before it for the newest AskerDo, [as GitHub does](#on-github) for twelve.
3. It signs the window with its own key and offers it on your home network, port 17490.

After T3 updated, a PC asks the builder first. It takes a window only when all of this fits:

|Checked on the PC|Refused|
|-|-|
|The signature, with the key set on that PC|A window from anyone else, or changed after it was signed|
|The AskerDo commit and the T3 version|A window for another AskerDo or another T3|
|The size, the checksum and every file in it|A damaged download|
|The AskerDo connector it opens|A window that does not fit this PC's AskerDo|

With [`t3Build`](auto-build.md#turn-it-on-or-off) at `ready`, a PC looks again later while the window is missing. At `on` it waits up to 15 minutes for one being made. It makes its own when one is refused, or still missing after 20 minutes. Both hold for GitHub too.

The signature is no Windows code signing. It is how your PCs know that a window came from your builder.

### Set it up on Unraid

Measured with 8 of a server's 16 processor threads: 84 seconds for a first window with every download, and about 9 GB of memory at its height, the files Linux keeps in memory included. It may use 12 GB and 8 threads, and keeps the 16 newest windows.

As root on the server, from a copy of AskerDo:

```bash
bash integration/t3/builder/unraid.sh
```

It becomes an app on the Docker tab, `AskerDo-window-builder`. Its log prints the one line each PC needs. On each PC, with your server's name in it, in PowerShell on Windows:

```powershell
& "$env:LOCALAPPDATA\AskerDo-T3\askerdo-t3.cmd" run settings set t3Builder "http://<server>:17490#<key>"
```

In Terminal on a Mac:

```bash
~/.askerdo/AskerDo-T3/askerdo-t3 run settings set t3Builder "http://<server>:17490#<key>"
```

`askerdo-t3.cmd check`, or `askerdo-t3 check` on a Mac, names the builder in its line about new T3 versions, and says when it does not answer or has another key.

### When you install another AskerDo

The builder makes a window of each new T3 for the newest three AskerDo versions it was given, so a PC that is one behind finds its window too. [Making a package](packaging.md) also makes `source-<commit>.tgz` with the files of that package. Copy it into the builder's `askerdo` folder, and the builder starts on it within half a minute. Until then, PCs on the newer AskerDo find no window there.

### What is where

|In the data folder|What|Who can read it|
|-|-|-|
|`key/private.pem`|The key it signs with, made on the first start|The builder alone|
|`askerdo/`|The AskerDo sources it was given, the newest 3|Everything in the container|
|`work/`|T3's source and packages, and the build|The builds' own account|
|`out/`|The finished windows and `builder.json`, which says what it is at|Every PC on your network|
|`build.log`|The last build|The server|

T3's packages run programs of their own during a build. They run as another account, which cannot read the key or change what was signed. The key never leaves the server. Whoever has it can make windows your PCs accept, so keep the folder out of shares. For a new key, stop the app, delete `key/`, start it, and set the new line on each PC.

A window that could not be made is tried again after 20 minutes, then 40, and up to 6 hours apart. When T3 changed code an AskerDo version relies on, or the type check fails, that one waits for another T3, and the others go on.
