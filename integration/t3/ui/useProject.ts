import { useEffect, useRef, useState } from "react";
import { useWindow } from "./t3Parts";
import type { ProjectData } from "./panelContext";
import type { ProjectPage, ReadHow } from "./project";
import type { ThreadRead } from "./useThread";

type Read = { key: string; page?: ProjectPage | undefined; at?: number; failed?: string | undefined };

// The project page, read while the panel is open or a command needs it. A failed read keeps the last good page and says so.
export function useProject(key: string, thread: ThreadRead | undefined, active: boolean): ProjectData | undefined {
  const owner = useWindow();
  const { document } = owner;
  const client = thread?.client;
  const [read, setRead] = useState<Read>();
  const again = useRef<(how?: ReadHow) => Promise<ProjectPage | undefined>>(undefined);
  // The folder and the board both come with the thread's first answer.
  const ready = active && !!key && thread?.from === "server";
  useEffect(() => {
    if (!ready || !client) return;
    let live = true, timer: number | undefined, line: Promise<ProjectPage | undefined> = Promise.resolve(undefined);
    async function once(how?: ReadHow) {
      owner.clearTimeout(timer);
      if (!live || document.hidden) return;
      let wait = 20000, got: ProjectPage | undefined;
      try {
        const page = got = await client!.read(how);
        if (page.health?.checking) wait = 5000;
        if (live) setRead({ key, page, at: Date.now() });
      } catch {
        wait = 5000;
        if (live) setRead(last => ({ ...(last?.key === key ? last : { key }), failed: "The project could not be read just now." }));
      }
      if (live && !document.hidden) timer = owner.setTimeout(() => void run(), wait);
      return got;
    }
    const run = (how?: ReadHow) => line = line.then(() => once(how));
    again.current = run;
    const shown = () => { if (document.hidden) owner.clearTimeout(timer); else void run(); };
    document.addEventListener("visibilitychange", shown);
    void run();
    return () => {
      live = false;
      again.current = undefined;
      document.removeEventListener("visibilitychange", shown);
      owner.clearTimeout(timer);
    };
  }, [ready, key, client, owner, document]);
  // A press that moved the thread's track shows in the list at once.
  const held = thread?.view?.track?.id, was = useRef({ key, held });
  useEffect(() => {
    const moved = was.current.key === key && was.current.held !== held;
    was.current = { key, held };
    if (moved) void again.current?.("fresh");
  }, [key, held]);
  if (!key || !client || !thread?.view) return undefined;
  const { page, at, failed } = read?.key === key ? read : {} as Partial<Read>;
  return { client, locateBoard: thread.from === "server" ? path => client.locateBoard(path) : undefined, page, at, failed, contexts: thread.view.t3?.contexts,
    refresh: async () => { await again.current?.(); }, check: async () => { await again.current?.("check"); }, fresh: () => again.current?.("fresh") };
}
