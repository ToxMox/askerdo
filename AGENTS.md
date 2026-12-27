# AskerDo development in T3

Start with [the T3 maintainer pages](docs/t3/README.md) for integration work. The AskerDo board tracks it.

## Operating the installed Windows T3 client

Use T3's own tools for conversation operations. For actual Windows T3 panel clicks, start with **agent-desktop**. Computer Use repeatedly failed on this client. Read the upstream agent-desktop skill installed under ~/.agents/skills/agent-desktop. Run [the offline preflight](integration/t3/lab/agent-desktop.ps1) with PowerShell 7 in the same process as the tool. It selects a private state folder, verifies the installed executable and prints its path. Follow [the operating checks](docs/t3/testing.md#operate-an-installed-client).

Ask the user before an action that takes focus or uses the mouse or keyboard, unless they have already approved that trial. A background T3 reload that leaves focus and input alone is fine. Record the starting conversation and return there before asking for help or handing back. These instructions grant no access to a live board, model trial, hook or credential.
