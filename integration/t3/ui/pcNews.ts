// What the AskerDo of the PC this window runs on says of itself: a newer version, the update to it, and the screens it gets
// for a new T3. One reader for the window, whichever thread is open, a new one or one of another PC too. A window with no
// AskerDo of its own (a browser, a phone) never starts it, so it shows none of this.
import { useEffect, useSyncExternalStore } from "react";
import { DoorError, type Door, type Release } from "./thread.ts";

export type Making = { t3: string; step?: string; had?: number; total?: number };
type Follows = { t3?: string; says?: string };
type Reply = { making?: Making; follows?: Follows | null; release?: Release | null };
// follows: null until it is known, undefined on a PC that does not follow T3. closed: the notice the user put away last.
export type PcNews = { making?: Making | undefined; follows: Follows | null | undefined; release?: Release | undefined; closed: string };

const SEEN = "askerdo:release-seen", AT_WORK = "askerdo:update-at-work", TOLD = "askerdo:t3-screens-told", BUILD = "askerdo:t3-build-closed";
// A server that is replaced on the way answers again within seconds, and one on a slow PC within this.
const QUIET = 120000, SAID = 12;
export const kept = (store: () => Storage, key: string) => { try { return store().getItem(key); } catch { return null; } };
export const keep = (store: () => Storage, key: string, value: string | null) => { try { if (value === null) store().removeItem(key); else store().setItem(key, value); } catch { /* This window only. */ } };
// Closed in one window is closed in all. What a window showed is its own, and outlives its reload.
export const all = () => localStorage, own = () => sessionStorage;

let news: PcNews = { follows: null, closed: "" }, door: Pick<Door, "call"> | undefined, heard = 0, turn = 0, panels = 0, built: string | undefined, closedBuild: string | undefined;
const readers = new Set<() => void>();
const listen = (tell: () => void) => { readers.add(tell); return () => { readers.delete(tell); }; };
function say(next: Partial<PcNews>) {
  const now = { ...news, ...next };
  if (JSON.stringify(now) === JSON.stringify(news)) return;
  news = now;
  for (const tell of readers) tell();
}
export const pcNews = () => news;
export const onPcNews = listen;
export const usePcNews = () => useSyncExternalStore(listen, pcNews);

// Each thing said has its own mark, so closing one never hides the next: a version, a failed try, an update at work, its end.
const markOf = ({ version, state, at }: Release) => version + (state === "available" ? "" : " " + (at ?? state));
export const isClosed = ({ release, closed }: PcNews) => !!release && (closed === markOf(release) ||
  release.state === "available" && /^[\d.]+ \d+$/.test(closed) && closed.split(" ")[0] === release.version);
export function closeRelease() {
  if (!news.release) return;
  const closed = markOf(news.release);
  keep(all, SEEN, closed);
  say({ closed });
}
export const closeBuild = (t3: string) => { keep(all, BUILD, t3); closedBuild = t3; };
export const buildClosed = (t3: string) => closedBuild === t3 || kept(all, BUILD) === t3;
// Which of the two notices is said now. What the user pressed comes first, then a build at work, then what waits for the user.
export function shows(now: PcNews): "release" | "build" | undefined {
  const { release, making } = now, state = isClosed(now) ? undefined : release?.state;
  // Once an update said that the screens come later, the other notice does not say it again.
  const builds = making && making.t3 !== built && !buildClosed(making.t3) && !(making.step === "waiting" && kept(all, TOLD) === making.t3) && "build" || undefined;
  if (release?.state === "working") return state && "release";
  if (state === "installed" || state === "failed") return "release";
  if (builds && making!.step !== "waiting") return builds;
  // A development copy is its owner's, so that is said in the panel alone.
  return state && (state !== "owner" || panelOpen()) ? "release" : builds;
}

function take(release: Release | undefined) {
  if (release?.state === "installed" && release.waits) keep(all, TOLD, release.waits);
  keep(own, AT_WORK, release?.state === "working" ? JSON.stringify({ release, at: Date.now() }) : null);
  say({ release });
}
async function look() {
  const mine = ++turn;
  let reply: Reply | undefined, again = 10000;
  try { reply = await door!.call<Reply>("build", { thread: "", environment: "" }); } catch (error) { if (error instanceof DoorError && error.kind === "old") heard = 0; }
  // A press asked meanwhile, and its own answer is the newer one.
  if (mine !== turn) return;
  if (reply && "release" in reply) {
    heard = Date.now();
    say({ making: reply.making, follows: reply.follows ?? undefined, closed: kept(all, SEEN) ?? news.closed });
    take(reply.release ?? undefined);
  // While an update replaces the server, the last word stands. An AskerDo from before this one says only what it makes.
  } else if (reply) say({ making: reply.making });
  if (!(reply && "release" in reply) && Date.now() - heard > QUIET) { say({ ...(!reply && { making: undefined }) }); take(undefined); }
  if (news.release?.state === "working") again = 1000;
  else if (news.making && news.making.step !== "waiting") again = 2000;
  setTimeout(() => { if (mine === turn) void look(); }, again);
}

export async function pressUpdate(version: string) {
  keep(all, SEEN, null);
  say({ closed: "" });
  const { release } = await door!.call<Reply>("update", { thread: "", environment: "" }, { version }, { press: true });
  heard = Date.now();
  take(release ?? undefined);
  void look();
}

// made: the T3 the screens of this window are for.
export function watchPc(to: Pick<Door, "call">, made: string) {
  door = to;
  built = made;
  // Right after a reload the server may still be starting, so the window goes on with what it showed.
  try {
    const { release, at } = JSON.parse(kept(own, AT_WORK) ?? "null") ?? {};
    if (release && Date.now() - at < QUIET) { heard = at; say({ release }); }
  } catch { /* Read again below. */ }
  say({ closed: kept(all, SEEN) ?? "" });
  void look();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void look(); });
  // That it is installed is said once, for as long as somebody can read it.
  let seen = 0, of = "";
  setInterval(() => {
    const { release } = news, mark = release?.state === "installed" && !isClosed(news) ? markOf(release) : "";
    if (mark !== of) [of, seen] = [mark, 0];
    if (mark && !document.hidden && ++seen >= SAID) closeRelease();
  }, 1000);
}

// While the panel is open it has the notice, so nothing lies over it.
export const panelOpen = () => panels > 0;
export function useInPanel() {
  useEffect(() => {
    const move = (by: number) => { panels += by; for (const tell of readers) tell(); };
    move(1);
    return () => move(-1);
  }, []);
}
