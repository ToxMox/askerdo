import type { Panel } from "./desktop";

// The Claude pane's station rail (lib/pane-header.mjs railForms) from the panel's counts: reviewed, to review,
// in hand and to go add up to the track, open and done reviews mark pink stations, a held finish a padlock.
export type RailCounts = { total: number; done: number; review: number; work: number; togo: number;
  revDone: number; revOpen: number; locked: boolean; end: boolean };
type Key = "done" | "review" | "work" | "togo";
export type RailStretch = { key: Key; n: number; width: number; plate?: number; sides: [number, number]; pinks: number; lock: boolean };
export type RailLayout = { form: "words" | "bare" | "ends"; width: number; unit: number; stretches: RailStretch[] } | { form: "fraction"; width: number };

const extra = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : 0;

export function railCounts(track: Panel["track"]): RailCounts | null {
  const { map, done, total } = track;
  if (!map || !total) return null;
  const review = Math.min(done, map.uncovered + Math.min(extra(map.renumbered), done - map.reviewed - map.uncovered));
  const work = map.counts.running + map.counts.unconfirmed;
  const togo = Math.max(0, total - done - work);
  // Reviews in hand ride the in-hand bead, as Claude's revNow cells do.
  const reviewsInHand = map.rows.filter(row => row.review && (row.state === "running" || row.state === "unconfirmed")).length;
  const revOpen = Math.min(togo, Math.max(0, map.counts.reviews - reviewsInHand));
  return { total, done: done - review, review, work, togo, revDone: Math.min(map.reviewed, done - review), revOpen,
    locked: map.held, end: map.held && togo === 0 };
}

// Claude's measures in px: bead and plate height, gaps, station pitch, the short-track limit and the fold units.
const BH = 18, G = 3, PITCH = 11, TIGHT = 8, SHORT = 24, MOST = 440, UNITS = [1, 2, 5, 10, 20, 50, 100];
const LOCK = 4 + 7.2 * 0.85;
// The rail's 12 px bold figures and 600 words, from Claude's 10.5 px ones measured in the pane's system font.
const textW = (s: string, bold: boolean) => s.length * (bold ? 7.3 : 6.75);
export const beadW = (n: number) => Math.max(BH + 2, textW(String(n), true) + 11);
export const PLATE_WORD = { done: "done", togo: "to go" } as const;
export const plateW = (n: number, word: string) => Math.max(BH + 2, textW(String(n), true) + (word ? 3 + textW(word, false) : 0) + 12);
const unitOf = (per: number) => per >= TIGHT ? 1 : UNITS.find(u => u > 1 && u * per >= PITCH) ?? 100;

// Widths summing to `room` for counts `c`, each at least its `min`, the rest by share.
function allot(room: number, c: number[], min: number[]) {
  const w = c.map(() => 0), fixed = c.map(() => false);
  for (let pass = 0; pass < c.length; pass++) {
    const free = room - w.reduce((s, x, i) => s + (fixed[i] ? x : 0), 0), share = c.reduce((s, x, i) => s + (fixed[i] ? 0 : x), 0);
    let again = false;
    c.forEach((x, i) => {
      if (fixed[i]) return;
      w[i] = share ? free * x / share : 0;
      if (x && w[i]! < min[i]!) { w[i] = min[i]!; fixed[i] = true; again = true; }
    });
    if (!again) break;
  }
  return w;
}

export function railLayout(t: RailCounts, room: number): RailLayout {
  const runs: { key: Key; n: number; bead: boolean }[] = [
    { key: "done", n: t.done, bead: false }, { key: "review", n: t.review, bead: true },
    { key: "work", n: t.work, bead: true }, { key: "togo", n: t.togo, bead: false },
  ];
  const flatN = t.done + t.togo, end = t.end ? LOCK : 0;
  const beads = runs.reduce((s, r) => s + (r.bead && r.n ? beadW(r.n) + 10 : 0), 0);
  const word = (key: Key, words: boolean) => words && (key === "done" || key === "togo") ? PLATE_WORD[key] : "";
  const short = flatN <= SHORT && beads + end + runs.reduce((s, r) =>
    s + (r.bead || !r.n ? 0 : 2 * Math.ceil(r.n / 2) * TIGHT + plateW(r.n, "") + 2 * G), 0) <= room;
  // A review station stands at the end of its stretch, at least one where any review is.
  const pinksOf = (key: Key, k: number, unit: number) => {
    const n = key === "done" ? t.revDone : key === "togo" ? t.revOpen : 0;
    return Math.min(k, unit <= 1 ? n : n ? Math.max(1, Math.round(n / unit)) : 0);
  };
  const form = (words: boolean): RailLayout | null => {
    const plates = runs.map(r => r.bead || !r.n ? 0 : plateW(r.n, word(r.key, words)));
    const pw = plates.map(p => p ? p + 2 * G : 0), pSum = pw.reduce((s, x) => s + x, 0);
    const mins = runs.map(r => !r.n ? 0 : r.bead ? beadW(r.n) + 10 : 2 * (short ? Math.ceil(r.n / 2) * TIGHT : TIGHT + 1));
    const need = mins.reduce((s, x) => s + x, 0) + pSum + end;
    if (need > room) return null;
    // On a row of its own the rail takes 11 px a task, up to Claude's 440 px plus its plates.
    const len = Math.max(need - end, Math.min(beads + pSum + flatN * PITCH, MOST + pSum, Math.floor(room - end) - 1));
    const ws0 = allot(len - pSum, runs.map(r => r.n), mins);
    const per = ws0.reduce((s, w, i) => s + (runs[i]!.bead ? 0 : w), 0) / Math.max(1, flatN);
    const unit = short ? 1 : unitOf(per), pitch = unitOf(per) * per;
    const stretches = runs.flatMap((r, i): RailStretch[] => {
      if (!r.n) return [];
      const width = ws0[i]! + pw[i]!;
      if (r.bead) return [{ key: r.key, n: r.n, width, sides: [0, 0], pinks: 0, lock: false }];
      const side = (width - plates[i]!) / 2 - G, m = Math.max(1, Math.round(side / pitch)), half = Math.floor(r.n / 2);
      const sides: [number, number] = short ? [half, r.n - half] : [m, m];
      return [{ key: r.key, n: r.n, width, plate: plates[i]!, sides, pinks: pinksOf(r.key, sides[0] + sides[1], unit),
        lock: t.locked && r.key === "togo" }];
    });
    return { form: words ? "words" : "bare", width: len + end, unit, stretches };
  };
  const placed = form(true) ?? form(false);
  if (placed) return placed;
  // The last rail: counts at its ends, each stretch stations alone.
  const lead = t.done ? textW(String(t.done), false) + 7 : 0, tail = t.togo ? textW(String(t.togo), false) + 7 : 0;
  const mins = runs.map(r => !r.n ? 0 : r.bead ? beadW(r.n) + 10 : short ? r.n * TIGHT : PITCH + 2);
  const need = mins.reduce((s, x) => s + x, 0);
  if (lead + need + tail + end > room) return { form: "fraction", width: textW(t.done + t.review + "/" + t.total, false) + (t.locked ? LOCK : 0) };
  const ws = allot(need, runs.map(r => r.n), mins);
  const unit = short ? 1 : unitOf(ws.reduce((s, w, i) => s + (runs[i]!.bead ? 0 : w), 0) / Math.max(1, flatN));
  const stretches = runs.flatMap((r, i): RailStretch[] => {
    if (!r.n) return [];
    if (r.bead) return [{ key: r.key, n: r.n, width: ws[i]!, sides: [0, 0], pinks: 0, lock: false }];
    const k = short ? r.n : Math.max(1, Math.round(r.n / unit));
    return [{ key: r.key, n: r.n, width: ws[i]!, sides: [k, 0], pinks: pinksOf(r.key, k, unit), lock: t.locked && r.key === "togo" }];
  });
  return { form: "ends", width: lead + need + tail + end, unit, stretches };
}

export function railLabel(t: RailCounts) {
  const parts = [t.done + " done", ...(t.review ? [t.review + " to review"] : []), ...(t.work ? [t.work + " in hand"] : []), t.togo + " to go"];
  const reviews = [...(t.revDone ? [t.revDone + " done"] : []), ...(t.revOpen ? [t.revOpen + " to go"] : [])];
  return "Station rail: " + parts.join(", ") + (reviews.length ? ". Review stations: " + reviews.join(", ") : "") +
    (t.locked ? ". Finish held for review" : "") + ".";
}
