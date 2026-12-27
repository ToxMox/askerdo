# T3 reply display capabilities

Measured 2026-12-17 on Windows. The [desktop card](../desktop-capabilities.md#6-test-card) and the [terminal card](../tui-capabilities.md#6-test-card) were each rendered as one reply through stock T3 Code v0.1.16's `ChatMarkdown`. The props were the ones its assistant row passes, and both cards ran at a 390-pixel phone width and a 1280-pixel desktop width. The screenshots and DOM readings were inspected for this record. The section AskerDo sends to T3 threads is written from it ([What each thread receives](#what-each-thread-receives)).

## What was measured

- **Renderer.** Claude and Codex replies both reach the screen through the same assistant row, which hands the text to `ChatMarkdown` with insights, fence previews, the thread's folder, heading offset 3 and the shell runner. Line breaks are kept only for an insight block. So one matrix covers both providers. What each model chooses to write was not measured.
- **Source.** The stock assistant row from the verified v0.1.16 host files, put through the AskerDo overlay, matches the dock's source tree byte for byte. The overlay leaves `ChatMarkdown` alone, so the renderer measured is stock. AskerDo's installed overlay changes the row around it, not the markdown.
- **Harness.** T3's own browser test project (Vitest with Playwright Chromium) ran in a private copy. The column was the timeline's `--chat-content-max-width` of 46rem with 12 pixels of padding, giving 736 pixels of text on the desktop and 390 on the phone. The theme was light. The first two development runs requested favicons for example.com from Google. The recorded run restricted browser name resolution to loopback.

## Capability matrix

|Device|Phone 390 px|Desktop 736 px column|Guidance|
|-|-|-|-|
|`#`, `##`, `###` headings|20, 18 and 16 px, all semibold|same|Two or three tiers read apart. A `###` stands out from 14 px bold body text by size alone.|
|Bold, italic, nested emphasis|bold 700, italic, `**~~x~~ y**` strikes inside bold|same|Safe.|
|Strikethrough|real line-through|same|Safe.|
|Labeled links and bare URLs|blue link with a globe mark|same|Safe. A stock install loads each external link's mark from a public favicon service, which this proof blocked.|
|File links (`CLAUDE.md:134`, `file:///...`)|link text in blue, the target a path|same|Show as links. What a click opens was not exercised.|
|`owner/repo#1`|plain text|same|Not linked. Write a full URL when a link matters.|
|`---`|a real 1 px rule|same|Safe as a separator.|
|`- [x]` task list|real checkboxes, disabled|same|Safe for checked-off items.|
|Nested bullets|disc, circle, square, each indented|same|Safe to three levels.|
|Nested numbered lists|1., a., i., i.|same|Safe. The fourth level repeats roman.|
|Tables|full column width, alignment kept, a sideways scroller, a copy button|same|Safe. Numbers right-align. Wide tables scroll inside their box on a phone.|
|Emoji|color emoji, VS16 included|same|Safe.|
|Blockquotes|two levels nest with bars|same|Safe.|
|`<details>`|a working fold with a chevron|same|Renders. Other raw HTML was not tried.|
|Footnotes|a superscript link and a numbered list at the end|same|Safe.|
|Fenced code|highlighted, language icon, wrap toggle, copy|same|Safe. PowerShell is highlighted.|
|Run button|on `bash` and `powershell` fences, not on `diff`|same|Shown when the reply has finished and the thread has a project in its own checkout.|
|` ```diff `|red and green lines with a plus-minus icon|same|Safe for short changes.|
|Missing image|an "Image unavailable" chip with the alt text|same|Harmless, but points nowhere.|
|Single line breaks|joined into one paragraph|same|Separate lines need a blank line or a list.|
|Block and box glyphs|meter, spark and shade draw. A tree or box outside a fence joins onto one line and misaligns in the proportional font.|same|Meters and sparks are safe inline. Trees need a fence.|
|Raw ANSI escapes|printed as replacement boxes and `[2m` text|same|Dead end. Never send escape bytes.|

## What each thread receives

One section, "In T3" (`t3SurfaceSection` in [`t3-text.mjs`](../../lib/t3-text.mjs)), states what the matrix found: three heading tiers, real checkboxes, tables that scroll, labeled links, the Run button, and full URLs in place of `owner/repo#n`. It holds `T3_LAYOUT` from [`mod-core.mjs`](../../lib/mod-core.mjs), the line for the two places where T3 loses content: trees and box drawings go in a fence, and lines meant to stand alone get a blank line or a list. It has no setting of its own.

A phone and the desktop render alike. The phone only wraps sooner, and its tables scroll sideways.

|Thread|Presentation text|T3 section|
|-|-|-|
|Claude thread or T3 agent, connected or not|The output style, with the lines only the Claude app can meet reworded for T3|In the system prompt, in place of the desktop and terminal sections|
|Codex thread in T3, with the thread start hook (`codex-start`)|The reply style and custom rules, before the first reply, also in a thread an agent started through T3's tools|In the same message|
|Antigravity thread in T3, with the thread start hook|The same, also in a thread an agent started through T3's tools. Seen with Antigravity 1.6.4, Gemini Neon and Carbon at low, in a private T3 (2026-12-24)|In the same message|
|Paired Codex or Antigravity owner|The shared style again in the owner rules|The layout line beside the style ([`ownerRules`](../../integration/t3/owner-rules.mjs)). Absent, like the style, when an older board sends no reply switches|
|Codex or Antigravity agent|[Agents get no reply style](decisions.md#agreed-direction). Antigravity's hook skips one, from this PC or a linked one. A Codex agent looks like any other thread to its start hook, so the text reaches it too, and the [local server](rules.md#how-they-arrive) says with the first message that it is not for an agent. The text's own opening line does not hold an agent off: in `codex exec` 0.180.0 at low (2026-12-24), four of four Codex agents used the style without the server's word (GPT-6.3 Astra three, GPT-6 Luna one), and none of five with it (three and two)|As the style|
|Unpaired thread with the style chip or card|The standalone style, which gives no tree or line break advice|None. The [private reader](../../integration/t3/rpc/reader.mjs) accepts only that exact text, so a change there has to ship with every reader|

Claude outside T3 keeps both original sections, word for word.

## Nightly 6600 check

Measured 2026-12-21 on Windows. Nightly 6600 replaced the markdown parser of v0.1.16, so the two rows that lose content were read again. Its own `wordsHast` and `shouldPreserveAssistantLineBreaks` ran in Node from the unmodified source, with the options its assistant row passes.

|Reply text|Result|
|-|-|
|Tree outside a fence, flat or indented|one paragraph, its line breaks left as plain whitespace|
|The same tree in a fence|a code block with every line kept|
|Two lines with a single break|one paragraph|
|Two lines with a blank line between|two paragraphs|
|Two list items|two items|
|An insight block|line breaks kept|
|A meter inside a line|unchanged|

No stylesheet rule keeps whitespace in an ordinary paragraph, so the browser draws the first and third rows joined. The other matrix rows were not repeated on 6600.

Delivery was read with the [surface lab](../../integration/t3/lab/claude-surface.mjs) on the installed Nightly 6600 and Claude 2.1.354, with a scripted model and a disposable home. In every mode, with and without the AskerDo package registered, the owner, and the agent where there was one, had the T3 line in the system prompt. None had the terminal's tree advice or the desktop section. That run predates the T3 section. The lab now expects it in place of the terminal's, and has not been run since.

## Limits

- **Model behavior.** Delivery was checked. Whether each model follows the line was not.
- **Coverage.** Only Chromium was used, at two widths, in the light theme. iOS Safari, Android Chrome, the dark theme and the stock T3 mobile app were not measured.
- **Harness.** The column wrapper copies the timeline's width, not its full layout.
- **Not exercised:** clicks on file links and Run, streaming, and math, which is off by default.
- **Favicon requests.** The first two runs of this proof did not block hosts yet, and requested link marks for `example.com` from the public favicon service.
