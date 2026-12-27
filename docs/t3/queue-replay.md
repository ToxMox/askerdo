# An answer that waits behind a running turn

An answer pressed while the thread is busy goes to T3 as a message. Where the provider takes one during a turn, it joins the turn. Otherwise it waits in T3's queue, ahead of the user's other queued messages. The card shows where it stands, and offers **Send it now** while it waits.

## What the user can do with a waiting answer

- **Edit it** in T3's own queue. The card follows the edited option and note, and no other card changes the queue editor.
- **Remove it.** The question is open again once T3 has confirmed that it is gone, and a new answer can be sent.
- **Replace it with other text.** The question stays open and the draft can be edited. The earlier press never sends twice.
- **Reload the page.** Each card finds its own answer again, also when the thread has asked a changed version of the question meanwhile.

## When the provider changes

An answer that waits can move to the provider the next message picks. The band says so while the change is only picked and not sent, and never shows the private note. After it is sent, the card names the provider it was queued with and the one it ran on. The band cannot freeze the queue while the user decides: an answer ahead of the new message can still run on the current provider.

## How it reads T3

- T3 can return different rows for two reads of one thread: a queued item can have a saved message before it shows in the turn, and removing it can hide its run. So the panel reads the runs alone and wants a confirmed cancellation for that exact id.
- A receipt needs the original thread, one matching message and T3's own mark that the message follows the picked provider. A matching text is never enough.

## Checks

The [finish check](../../integration/t3/lab/finish-check.mjs) presses an answer in T3's production client while a scripted model works, with T3 set to queue. The [delivery tests](../../test/t3-chat-delivery.test.mjs) cover its steer setting.

The [receipt checks](../../test/t3-reply-trail.test.mjs) cover the matching on its own.
