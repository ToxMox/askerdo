# Typed `/askerdo` commands in T3

A thread that shows the AskerDo panel runs `/askerdo ...` in the client, as T3 runs `/fork` and its usage command. [What each command does](../guide/t3.md#typed-commands) is in the guide. This page says how it works.

## How a command runs

1. **Menu.** `ChatComposer` hands T3's own `/` menu the AskerDo rows in place of the provider's `/askerdo`, whose command file would start a turn (`commandMenu` in [commands.ts](../../integration/t3/ui/commands.ts)). The menu holds one row until the user types `/as`. A picked row inserts its text, as T3 does for any provider command.
2. **Send.** `ChatView` gives `ChatComposer` a send function that asks AskerDo first (`askerdoSend` in [mount.mjs](../../integration/t3/ui/mount.mjs)). Anything AskerDo does not take reaches T3's `onSend` with the same arguments. Edits of a queued message, annotations and dictated sends go straight there.
3. **Reading it.** `readCommand` in commands.ts is pure. It returns what to do, or a refusal with its reason. A message that does not start with `/askerdo` and a space, such as `/askerdo:configure`, is not ours.
4. **Doing it.** [useCommands.ts](../../integration/t3/ui/useCommands.ts) runs one command at a time over what the panel already has:
   - An answer goes through `sendAnswers`, as a press on the card does. All answers in the line are checked before the first is saved. An answer to a card that holds a different note you wrote is refused, so no words are lost.
   - A pickup goes through `usePickup`. The Tracks view opens at the row. A track the thread holds is parked first.
   - `handoff`, `park`, `capture`, `splinter` and `new` send one plain sentence, which the thread carries out with its [own tools](chat-asks.md). The user's own words follow as quoted lines.
   - Nothing reads the project page while the panel is closed, so a command that needs it reads it then, for up to 10 seconds.

A command belongs to the thread it was typed in. If another thread opens before it is done, it stops, and that thread's draft keeps the command. The reason shows when the user returns. An answer or a pickup already on its way finishes in its own thread.

## What happens to the message box

It is cleared when the command has run, and only if it still holds the same text. A refusal leaves it alone and shows a T3 notice. When some answers in a line are saved and others are not, the unsaved ones stay. An attachment, other context or a picture still being prepared refuses the command.

T3's own open question comes first: its answer box takes whatever is typed.

## Where it does not run

- **In a browser, or in a thread on another computer.** Views, `help` and the plain requests work. Answers, pickup, `finish`, `board` and `settings` need the desktop app on this computer, so they are sent as messages.
- **On the phone, or in a T3 without the panel.** The text is sent as a message. The AskerDo connector reads an answer from it ([typed-answers.mjs](../../integration/t3/typed-answers.mjs)), and the T3 section of the thread's instructions covers the rest ([t3-text.mjs](../../lib/t3-text.mjs)).

A command never becomes a thread message, so the up arrow does not bring it back. T3 accepts the same for `/fork`.

## Checks

- [pickup-check.mjs](../../integration/t3/ui/pickup-check.mjs) covers typed pickup, its choices and refusals, and the board pages.
- The test "a typed command is read as the user meant it" in [t3-ui.test.mjs](../../test/t3-ui.test.mjs) covers the reading and the requests the thread recognizes.
