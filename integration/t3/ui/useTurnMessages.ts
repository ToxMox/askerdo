import type { ReplyHost } from "./delivery";
import { sendMode, useQueue, type SendMode, type ThreadPlace } from "./t3Data";
import { aheadOf, postMessage, type Posted } from "./turnMessage.ts";

type Turn = {
  thread: ThreadPlace | null; projection: Parameters<typeof useQueue>[1];
  running: boolean; canSteer: boolean;
  // The user's setting for a message sent while the thread works.
  setting: "queue" | "steer";
};
// How the panel's messages reach the thread: by the choice T3's own message box makes, except that an answer
// always joins the turn that runs. A press that finds the turn full or paused waits in T3's queue.
export function useTurnMessages({ thread, projection, running, canSteer, setting }: Turn) {
  const queue = useQueue(thread, projection);
  const first = async (id: string) => {
    const move = queue && aheadOf(queue.runs, id);
    if (move) await queue.move(move.run, move.before);
  };
  const now: ReplyHost["now"] = !queue ? undefined : {
    stops: !queue.sendsNow && !queue.joinsNow,
    async send(id) {
      const run = queue.runs.find(row => row.run.userMessageId === id)?.run;
      if (!run) return false;
      if (queue.sendsNow) return queue.release(run);
      if (!queue.active) return false;
      if (queue.joinsNow) return queue.join(run);
      await first(id);
      return queue.stop();
    },
  };
  return {
    steers: canSteer, first, now,
    post: (id: string, answer: boolean, start: (command: string, mode: SendMode) => Promise<{ ok: boolean; refused?: boolean }>): Promise<Posted> =>
      postMessage(id, sendMode({ running, alternateModifier: false, activeTurnDefault: answer ? "steer" : setting, canSteer }), start),
  };
}
