import { useEffect, useMemo, useRef, useState } from "react";
import { useWindow } from "./t3Parts";
import type { ProjectClient } from "./project";
import { createDoor, DoorError, newer, sameView, sha, statePath, threadHash, viewOfState, type Door, type ReadText, type ThreadRef, type ThreadView } from "./thread";
import { threadClient } from "./threadPanel";

// from: the local server of this PC, or the state file on the thread's own PC, which is only looked at.
export type ThreadRead = {
  view?: ThreadView | undefined; from?: "server" | "file" | undefined;
  // Why this PC's AskerDo gave no view just now.
  trouble?: DoorError["kind"] | undefined;
  // This PC's AskerDo has answered, or failed to, at least once since the window opened.
  tried?: boolean | undefined;
  hash?: string | undefined; look?: string | undefined; client: ProjectClient; refresh: () => Promise<void>;
};
type Kept = Omit<ThreadRead, "client" | "refresh" | "look">;
// Each thread as it was last read, so opening it again draws it at once.
const kept = new Map<string, Kept>();
const VISIBLE = 2000, HIDDEN = 15000, FILE = 15000;
const doors = new Map<string, Door>();
// One door for a window, whichever thread it shows.
export function doorOf(local: string, read: (path: string, signal?: AbortSignal) => Promise<string | undefined>) {
  const had = doors.get(local) ?? createDoor(read as ReadText);
  doors.set(local, had);
  return had;
}

// local: the PC this window runs on, when it runs T3's desktop app. readText reads a file through the T3 of one PC.
export function useThread(ref: ThreadRef | null, { local, readText, cards, folder, reach }: { local: string | undefined; folder: string | undefined;
  // Whether this T3 has a connection to the one that runs the thread.
  reach: boolean;
  readText: (environment: string, path: string, signal?: AbortSignal) => Promise<string | undefined>;
  // The questions the replies tell, wherever they were asked.
  cards: readonly string[] }): ThreadRead | undefined {
  const owner = useWindow();
  const { document } = owner;
  const { thread = "", environment = "" } = ref ?? {}, key = thread && environment ? JSON.stringify([environment, thread]) : "";
  const [state, setState] = useState<{ key: string } & Kept>();
  const latest = useRef({ readText, folder, cards, reach });
  latest.current = { readText, folder, cards, reach };
  const run = useRef<() => Promise<void>>(async () => {});
  const accept = useRef<(view: ThreadView | undefined) => void>(() => {});
  const door = useMemo(() => {
    if (!local) return;
    return doorOf(local, (path, signal) => latest.current.readText(local, path, signal));
  }, [local]);
  const client = useMemo(() => threadClient(door ?? { call: async () => { throw new DoorError("off"); } }, { thread, environment }, () => latest.current.folder,
    view => accept.current(view)), [door, thread, environment]);
  useEffect(() => {
    if (!key) return;
    const at = { thread, environment }, lifetime = new AbortController(), away = environment !== local;
    let timer: number | undefined, fileAt = -Infinity, far: ThreadView | undefined, looked = false, line: Promise<void> = Promise.resolve();
    const show = (next: Partial<Kept>) => {
      const last = kept.get(key) ?? {}, now = { ...last, ...next };
      if (next.view && last.view && last.from === (next.from ?? last.from) && sameView(last.view, next.view)) { now.view = last.view; last.view.now = next.view.now; last.view.at = next.view.at; }
      if (kept.size > 40 && !kept.has(key)) kept.delete(kept.keys().next().value!);
      kept.set(key, now);
      if (!lifetime.signal.aborted && (["view", "from", "trouble", "hash", "tried"] as const).some(name => now[name] !== last[name])) setState({ key, ...now });
    };
    const took = (view: ThreadView | undefined) => {
      const last = kept.get(key);
      if (!view || (last?.from === "server" && !newer(last.view, view))) return;
      // What only T3 knows of a thread on another PC, and what waits there, is in that PC's own file.
      const t3 = view.t3 ?? far?.t3, letting = away ? far?.letting : view.letting;
      show({ view: { ...view, ...(t3 && { t3 }), ...(letting && { letting }) }, from: "server", trouble: undefined, tried: true });
    };
    accept.current = took;
    // A window with no local server, or one whose board does not know the thread, looks at the file of the thread's PC.
    const file = async () => {
      if (Date.now() - fileAt < FILE) return;
      fileAt = Date.now();
      const text = await latest.current.readText(environment, await statePath(thread), lifetime.signal).catch(() => undefined);
      far = viewOfState(text, thread) ?? far;
      looked = true;
      const last = kept.get(key);
      if (far && (!last?.view || last.from === "file" || (last.view.host.known === false && !last.view.track))) show({ view: far, from: "file" });
    };
    async function once() {
      owner.clearTimeout(timer);
      if (lifetime.signal.aborted) return;
      let read: ThreadView | undefined;
      if (door) {
        // What only this window sees of the other PC, once it has looked.
        const sees = away && (looked || !latest.current.reach) && { far: { reach: latest.current.reach, t3: far?.t3?.at ?? null } };
        try { read = await door.call<ThreadView>("read", at, { cards: latest.current.cards, ...sees }, { signal: lifetime.signal }); }
        catch (error) { if (!lifetime.signal.aborted) show({ trouble: error instanceof DoorError ? error.kind : "off", tried: true }); }
      } else show({ tried: true });
      if (lifetime.signal.aborted) return;
      // On different boards the thread's own file says more than this PC's board does.
      const strange = read && read.host.known === false && !read.track && !read.questions.length;
      if (read && !strange) took(read);
      if (!read || strange || !read.host.here) await file();
      if (strange && far) show({ view: { ...far, host: read!.host }, from: "file", trouble: undefined, tried: true });
      else if (strange) took(read);
      if (!lifetime.signal.aborted) timer = owner.setTimeout(() => void next(), document.hidden ? HIDDEN : VISIBLE);
    }
    // A read asked for after a press must begin after it, never join one already on its way.
    const next = () => line = line.then(once, once);
    run.current = next;
    const shown = () => { if (!document.hidden) void next(); };
    document.addEventListener("visibilitychange", shown);
    void threadHash(at).then(hash => show({ hash }), () => {});
    // Whichever is first: the server's answer replaces the file's.
    if (away || !kept.get(key)?.view) void file();
    void next();
    return () => {
      lifetime.abort();
      run.current = async () => {};
      accept.current = () => {};
      document.removeEventListener("visibilitychange", shown);
      owner.clearTimeout(timer);
    };
  }, [key, thread, environment, local, door, owner, document]);
  // A question told a moment ago is asked for at once.
  const told = cards.join(",");
  useEffect(() => { if (told) void run.current(); }, [told, key]);
  const now = state?.key === key ? state : kept.get(key), id = now?.view?.track?.id;
  const [look, setLook] = useState<{ of: string; hash: string }>();
  useEffect(() => {
    if (!id || !thread) return;
    let live = true;
    void sha(JSON.stringify(["askerdo-look", thread, id])).then(hash => { if (live) setLook({ of: thread + id, hash }); }, () => {});
    return () => { live = false; };
  }, [thread, id]);
  const refresh = useMemo(() => () => run.current(), []);
  return useMemo(() => key ? { view: now?.view, from: now?.from, trouble: now?.trouble, tried: now?.tried, hash: now?.hash, look: look && look.of === thread + id ? look.hash : undefined, client, refresh } : undefined,
    [key, now?.view, now?.from, now?.trouble, now?.tried, now?.hash, look, thread, id, client, refresh]);
}
