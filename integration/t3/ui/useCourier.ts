import { useEffect, useRef } from "react";
import { atWork, connected, shellOf, threadRef, useSend } from "./t3Data";
import { useWindow } from "./t3Parts";
import { postText, threadHash, type Door, type Post, type ThreadRef } from "./thread.ts";
import { postMessage } from "./turnMessage.ts";

const EVERY = 5000;
let last = -Infinity;
// Words no message can carry. The thread still hears those from the board.
const mute = new Set<string>();

// Sends the answers that wait for threads this window does not show, one given in a terminal included. A thread at work
// hears its own from the board at its next step, so only one at rest gets a message, which starts its turn.
export function useCourier(door: Door | undefined, shown: string | undefined) {
  const owner = useWindow();
  const start = useSend();
  const run = useRef<() => Promise<void>>(async () => {});
  const send = async (door: Door, ref: ThreadRef, id: string) => {
    const target = threadRef(ref.environment, ref.thread);
    const shell = connected(ref.environment) ? shellOf(target) : null;
    if (!shell || shell.archivedAt || atWork(shell) || shell.hasPendingApprovals || shell.hasPendingUserInput) return;
    const told = (step: "start" | "sent" | "unsent") => door.call<{ yours: boolean; post?: Post }>("told", ref, { id, step }, { press: true });
    const { yours, post } = await told("start");
    if (!yours || !post) return;
    const text = postText(post);
    if (!text) { mute.add(id); await told("unsent"); return; }
    const operation = "board:" + id, message = "askerdo:" + await threadHash(ref) + ":" + operation.length + ":" + operation + ":0";
    const sent = await postMessage(message, "auto", (command, mode) => start({ ref: target, command, message, text, mode,
      runtimeMode: shell.runtimeMode, interactionMode: shell.interactionMode })).catch(() => false as const);
    await told(sent ? "sent" : "unsent");
  };
  run.current = async () => {
    // Every open thread view asks, and one of them at a time goes.
    if (!door || Date.now() - last < EVERY - 500) return;
    last = Date.now();
    try {
      const { threads } = await door.call<{ threads: (ThreadRef & { posts: string[] })[] }>("waiting", { thread: "", environment: "" });
      for (const { posts, ...ref } of threads) if (ref.thread !== shown) {
        // The first starts the turn, and the rest reach it from the board or once it is over.
        const id = posts.find(id => !mute.has(id));
        if (id) await send(door, ref, id);
      }
    } catch { /* The next look finds them again. */ }
  };
  useEffect(() => {
    if (!door) return;
    void run.current();
    const timer = owner.setInterval(() => void run.current(), EVERY);
    return () => owner.clearInterval(timer);
  }, [door, owner]);
}
