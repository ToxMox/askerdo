import { watchSize } from "./t3Parts";
import { pictures, road } from "./artwork";
import { Check, ChevronDown, ChevronRight, LockKeyhole, Search, Waypoints } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Decision, Panel, TextQuestion } from "./desktop";
import { rememberFold } from "./folds";
import { age } from "./format";
import { Tooltip } from "./HoverCard";
import { pressed, violet } from "./palette";
import type { Target } from "./panelContext";
import { RecordLink, RecordNumber, WithNumbers } from "./RecordLink";
import { StepBar } from "./SharedParts";
import { stateColors, type WorkState } from "./stateColors";
import { PLATE_WORD, railCounts, railLabel, railLayout, type RailStretch } from "./stationRail";
import { linkKey, StationMark, StationRow, type MarkKind, type Row } from "./StationRow";
import { muted, pressable, tiny } from "./styles";
import { TaskPane, type Gate } from "./TaskPane";
import { longestChain, mapLayout, reach, type Station } from "./trackLines";

const symbols = {
  done: road.done, reviewed: road.reviewed, coverage: road.coverage,
  review: road.review.waiting, ...road.task,
};
type Kind = keyof typeof symbols;
type Mark = keyof typeof pictures;
function ink(mark: Mark) {
  return { backgroundImage: "url(" + pictures[mark] + ")", backgroundPosition: "center",
    backgroundRepeat: "no-repeat", backgroundSize: mark === road.lock ? "100% 180%" : "100% 100%" };
}
function mapMarks(track: Panel["track"], cells: Kind[]) {
  const rows = track.map?.rows ?? [];
  const last = track.map?.held ? rows.findLastIndex(r => r.state === "waiting" || r.state === "ready") : -1;
  return { after: track.map?.held && last === -1, marks: cells.map((kind, i) => {
    const row = rows[i - track.done];
    if (!row) return symbols[kind];
    if (i - track.done === last) return road.lock;
    return (row.review ? road.review : row.look ? road.look : road.task)[row.state];
  }) };
}
// The Claude header's rail inks, light then dark.
const railInk = {
  green: "text-[#2f8a2a] dark:text-[#55bf50]", rest: "text-[#52514e] dark:text-[#c3c2b7]",
  station: "bg-[#2f8a2a] dark:bg-[#55bf50]", pink: "bg-[#CE238E] dark:bg-[#FF62C4]",
  hollow: "bg-[#e6e4dd] dark:bg-[#3a3a38] border-[#706f69] dark:border-[#8f8d86]",
  hollowPink: "bg-[#e6e4dd] dark:bg-[#3a3a38] border-[#CE238E] dark:border-[#FF62C4]",
  greenRail: "bg-[rgba(47,138,42,0.42)] dark:bg-[rgba(85,191,80,0.42)]", rail: "bg-[rgba(11,11,11,0.12)] dark:bg-[rgba(255,255,255,0.15)]",
  donePlate: "bg-[rgba(47,138,42,0.13)] dark:bg-[rgba(85,191,80,0.15)] border-[rgba(47,138,42,0.6)] dark:border-[rgba(85,191,80,0.6)]",
  goPlate: "bg-[rgba(11,11,11,0.05)] dark:bg-[rgba(255,255,255,0.07)] border-[rgba(11,11,11,0.34)] dark:border-[rgba(255,255,255,0.34)]",
  review: "bg-[rgba(115,203,109,0.5)] dark:bg-[rgba(85,191,80,0.45)] text-[#0b0b0b] dark:text-[#f0efec]",
  work: "bg-[#0277b8] dark:bg-[#26c3ff] text-white dark:text-[#0b0b0b] outline outline-1 outline-offset-[1.5px] outline-[#0284c7] dark:outline-[#26c3ff]",
};
function Padlock() {
  return <span data-askerdo-rail-lock="" className="relative z-10 inline-block h-[9px] w-[7px] shrink-0 bg-card px-px" style={ink(road.lock)} />;
}
function Stations({ n, pinkFrom, done, lock }: { n: number; pinkFrom: number; done: boolean; lock: boolean }) {
  return <span className="relative z-10 flex flex-1 items-center justify-around">
    {Array.from({ length: n }, (_, j) => lock && j === n - 1 ? <Padlock key={j} /> : <span key={j} data-askerdo-station={done ? "done" : "togo"}
      data-askerdo-review={j >= pinkFrom ? "" : undefined} className={"block shrink-0 rounded-full " + (done
        ? "size-[6.2px] " + (j >= pinkFrom ? railInk.pink : railInk.station)
        : "size-[6.4px] border-[1.1px] " + (j >= pinkFrom ? railInk.hollowPink : railInk.hollow))} />)}
  </span>;
}
function Stretch({ part, words, ends }: { part: RailStretch; words: boolean; ends: boolean }) {
  const done = part.key === "done", rails = <>
    <span className={"absolute inset-x-0 top-[calc(50%-3px)] h-px " + (done ? railInk.greenRail : railInk.rail)} />
    <span className={"absolute inset-x-0 top-[calc(50%+2px)] h-px " + (done ? railInk.greenRail : railInk.rail)} />
  </>;
  const [left, right] = part.sides, first = left + right - part.pinks;
  return <span data-askerdo-rail-part={part.key} className="relative flex h-full shrink-0 items-center" style={{ width: part.width }}>
    {rails}
    {part.key === "review" || part.key === "work" ? <span className="relative z-10 mx-auto rounded-full bg-card">
      <span className={"flex h-[18px] min-w-[20px] items-center justify-center rounded-full px-[5.5px] text-xs font-bold tabular-nums " + railInk[part.key]}>{part.n}</span>
    </span> : <>
      <Stations n={left} pinkFrom={first} done={done} lock={part.lock && ends} />
      {!ends && <span className={"relative z-10 mx-[3px] rounded-full bg-card"}>
        <span className={"flex h-[18px] min-w-[20px] items-center justify-center gap-[3px] rounded-full border px-[6px] text-xs tabular-nums " +
          (done ? railInk.donePlate + " " + railInk.green : railInk.goPlate + " " + railInk.rest)}>
          <b className="font-bold">{part.n}</b>{words && <span className="font-semibold">{PLATE_WORD[part.key as "done" | "togo"]}</span>}
        </span>
      </span>}
      {!ends && <Stations n={right} pinkFrom={first - left} done={done} lock={part.lock} />}
    </>}
  </span>;
}
// Claude's header rail on a row of its own: the four counts add up to the track and sizes follow the card's width.
export function StationRail({ track }: Pick<Panel, "track">) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setRoom(el.clientWidth);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const counts = railCounts(track);
  if (!counts) return null;
  const layout = room ? railLayout(counts, room) : null;
  const ends = layout?.form === "ends";
  return <div ref={box} role="img" aria-label={railLabel(counts)} data-askerdo-rail={layout?.form ?? ""}
    className="flex h-6 min-w-0 items-center overflow-hidden text-xs font-semibold tabular-nums">
    {layout?.form === "fraction" ? <span className={"flex items-center gap-1 " + railInk.rest}>{counts.done + counts.review}/{counts.total}{counts.locked && <Padlock />}</span>
      : layout && <>
        {ends && counts.done > 0 && <span className={"me-[7px] " + railInk.green}>{counts.done}</span>}
        {layout.stretches.map(part => <Stretch key={part.key} part={part} words={layout.form === "words"} ends={ends} />)}
        {ends && counts.togo > 0 && <span className={"ms-[7px] text-[#706f69] dark:text-[#8f8d86]"}>{counts.togo}</span>}
        {counts.end && <span className="ms-1 flex"><Padlock /></span>}
      </>}
  </div>;
}

// Optional counts of what the lists leave out. An older helper omits them.
const extra = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : 0;
export function unlisted({ map, done }: Panel["track"]) {
  if (!map) return 0;
  return Math.min(extra(map.renumbered), done - map.reviewed - map.uncovered);
}

function taskCells(track: Panel["track"]) {
  const { map, total, done } = track;
  const cells: Kind[] = [];
  if (!map || total > 500) return cells;
  // Group completed work by outcome. Never invent a historic task identity.
  const review = map.uncovered + unlisted(track);
  for (let i = 0; i < done; i++)
    cells.push(i < done - map.reviewed - review ? "done" : i < done - review ? "reviewed" : "coverage");
  for (const row of map.rows) cells.push(row.review ? "review" : row.state);
  return cells;
}

export function MiniMap({ track }: Pick<Panel, "track">) {
  const cells = taskCells(track);
  if (!cells.length) return null;
  const { marks, after } = mapMarks(track, cells);
  return <div aria-hidden="true" data-askerdo-map="" className="grid gap-[2px]"
    style={{ gridTemplateColumns: "repeat(auto-fill,minmax(" + (cells.length > 100 ? 5 : 9) + "px,1fr))" }}>
    {marks.map((mark, i) => <span key={i} className="aspect-square" style={ink(mark)} />)}
    {after && <i className="aspect-square" style={ink(road.lock)} />}
  </div>;
}

type Filter = "open" | "running" | "ready" | "waiting" | "review" | "look" | "coverage" | "unconfirmed";
// A way for another card to show a task on the map and give focus back afterwards.
export type FollowTask = (id: string, origin: HTMLButtonElement) => void;
const none: ReadonlySet<string> = new Set();
const rank = { running: 0, unconfirmed: 1, ready: 2, waiting: 3 };
const aimed = new WeakSet<Target>();
const firstRows = 120;
const foldAbove = 30;

// Only links the board gave and this map can check: the row says it waits, and the other end is loaded.
function readLinks(rows: Row[], textQuestions: TextQuestion[], decisions: Decision[], left: number) {
  const byId = new Map(rows.map(row => [row.id, row]));
  const before = new Map<string, string[]>(), after = new Map<string, string[]>(), gates = new Map<string, Gate[]>();
  for (const row of rows) for (const id of row.dependencies ?? []) {
    if (row.state !== "waiting" || id === row.id || !byId.has(id) || !row.waits.includes("after " + id)) continue;
    before.set(row.id, [...before.get(row.id) ?? [], id]);
    after.set(id, [...after.get(id) ?? [], row.id]);
  }
  for (const decision of decisions) {
    const question = textQuestions.find(row => row.id === decision.id);
    if (question) for (const id of decision.gates) if (byId.get(id)?.waits.includes("after " + question.id))
      gates.set(id, [...gates.get(id) ?? [], { question, decision }]);
  }
  const partial = rows.length < left || rows.some(row => extra(row.moreWaits) > 0 ||
    row.waits.some(line => line.startsWith("after ") && byId.has(line.slice(6)) && !before.get(row.id)?.includes(line.slice(6))));
  return { byId, before, after, gates, partial };
}

export function useWidth(box: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    return watchSize(el, read);
  }, [box]);
  return width;
}

function Finished({ track, review, hidden }: { track: Panel["track"]; review: (() => void) | undefined; hidden: number }) {
  const { map, done, finished } = track;
  if (!map || !done) return null;
  const waiting = map.uncovered + hidden;
  return <details ref={rememberFold("map-done")} data-askerdo-done="" className="group/done">
    <summary className={pressable + " flex min-h-11 cursor-pointer list-none items-center gap-3 px-1 text-start [&::-webkit-details-marker]:hidden"}>
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-green-600 text-white dark:bg-green-500 dark:text-black"><Check aria-hidden="true" className="size-3.5" strokeWidth={3} /></span>
      <span className="min-w-0 flex-1"><span className="font-semibold tabular-nums">{done} done</span>
        <span className={"flex flex-wrap gap-x-2 text-xs tabular-nums " + muted}>
          {map.reviewed > 0 && <span>{map.reviewed} of them reviews</span>}
          {waiting > 0 && <span className={stateColors.review.ink}>{waiting} still to review</span>}</span></span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open/done:rotate-90 motion-safe:transition-transform" />
    </summary>
    <div className="ms-3 space-y-3 border-s-[2.5px] border-green-600/40 py-1 ps-6 dark:border-green-500/40">
      {!!finished?.length && <section><h5 className={tiny + " " + muted}>Finished in the last 10 minutes</h5>
        <ul>{finished.map(task => <li key={task.id} className="flex min-w-0 items-baseline gap-2 py-1">
          <RecordLink id={task.id} name={task.name} className="flex-1" />
          {task.commit && <code className={"shrink-0 text-xs " + muted}>{task.commit}</code>}
          <span className={"shrink-0 text-xs tabular-nums " + muted}>{age(task.at) ?? "now"}</span></li>)}</ul></section>}
      {map.coverage.length > 0 && <section><h5 className={tiny + " " + stateColors.review.ink}>Still to review</h5>
        <ul>{map.coverage.slice(0, 5).map(task => <li key={task.id} className="flex min-w-0 items-center gap-2 py-1">
          <StationMark kind="coverage" className="size-3.5" /><bdi className="min-w-0 truncate">{task.name}</bdi>
          <RecordNumber id={task.id} page /></li>)}</ul>
        {review && map.uncovered > 5 && <button type="button" onClick={review} className={pressable + " px-1 py-1 font-medium " + violet}>Show all {map.uncovered}</button>}</section>}
      {hidden > 0 && <p data-askerdo-unlisted="" className={muted}>{hidden} finished {hidden === 1 ? "task" : "tasks"} awaiting review {hidden === 1 ? "is" : "are"} not
        listed, because newer tasks now use {hidden === 1 ? "its number" : "their numbers"}. Find {hidden === 1 ? "it" : "them"} on the board by name.</p>}
      <p className={muted}>The board keeps every finished task: <RecordLink id={track.id} name={track.name} page /></p>
    </div>
  </details>;
}

// Why no task can start now: the answer it waits for by name, the work in hand, or neither.
export function NothingReady({ gates, working, answer }: { gates: readonly { id: string; name: string }[]; working: boolean; answer?: ((id: string) => void) | undefined }) {
  const first = gates[0];
  if (!first) return working ? "Nothing more can start until what is in hand is done." : "Nothing can start right now, and nothing is in progress.";
  const name = <bdi className="font-medium text-foreground">{first.name}</bdi>;
  return <>Nothing more can start until you answer {answer ? <button type="button" className="rounded text-start underline underline-offset-2 focus-visible:outline-2" onClick={() => answer(first.id)}>{name}</button> : name}
    {gates.length > 1 && " and " + (gates.length - 1) + " more"}{working && ", or until what is in hand is done"}.</>;
}

// The whole track on one map: what is done, the lines of work still open and the finish.
export function TrackMap({ track, textQuestions = [], decisions = [], target, answer }: Pick<Panel, "track"> & {
  textQuestions?: TextQuestion[] | undefined; decisions?: Decision[] | undefined;
  target?: Target | undefined; answer?: ((id: string) => void) | undefined;
}) {
  const root = useRef<HTMLDivElement>(null);
  const width = useWidth(root);
  const side = width >= 820;
  const [chosenFilter, select] = useState<Filter>("open");
  const [query, search] = useState("");
  const [picked, pick] = useState<string>();
  // What is left for the list once the details stand beside it.
  const roomy = (side && picked ? width - 440 : width) >= 600;
  const [trail, setTrail] = useState<string[]>([]);
  const [cursor, point] = useState<string>();
  const [near, hover] = useState<string>();
  const [chain, showChain] = useState(false);
  const [limit, more] = useState(firstRows);
  const [unfolded, unfold] = useState<ReadonlySet<string>>(none);
  const land = useRef<string>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const { map, total, done, inHand } = track;
  function reset(filter: Filter) {
    select(filter); search(""); pick(undefined); setTrail([]); showChain(false); unfold(none);
  }
  useLayoutEffect(() => {
    if (!target || target.view !== "Tracks" || aimed.has(target)) return;
    const { record, section } = target;
    if (!record?.startsWith("T-") && !section) return;
    aimed.add(target);
    reset(section === "ready" || section === "review" || section === "look" ? section :
      section === "coverage" ? map?.uncovered ? "coverage" : map?.counts.reviews ? "review" : "open" : "open");
    const id = record ?? (section === "task" ? inHand?.[0]?.id : undefined);
    if (id) { pick(id); point(id); more(Infinity); unfold(new Set([id])); }
  }, [target]);
  // A jump inside the map lands on the row it names, once that row is drawn.
  useLayoutEffect(() => {
    const id = land.current;
    if (!id) return;
    land.current = undefined;
    const row = list.current?.querySelector<HTMLElement>('[data-askerdo-task="' + CSS.escape(id) + '"] button');
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  });
  if (!map || !total) return null;
  const { rows, counts, coverage, uncovered, held } = map;
  const left = total - done, hidden = unlisted(track);
  const { byId, before, after, gates, partial } = readLinks(rows, textQuestions, decisions, left);
  // Each question that holds something up, once.
  const asked = [...new Map([...gates.values()].flat().map(gate => [gate.question.id, gate.question])).values()];
  const prerequisites = (id: string) => before.get(id) ?? [], dependents = (id: string) => after.get(id) ?? [];
  const markOf = (row: Row): MarkKind => row.state === "waiting" && gates.has(row.id) ? "asks" : row.state;
  const layout = mapLayout(rows.map(row => row.id), prerequisites, { most: width >= 600 ? 9 : 4, rank: id => rank[byId.get(id)!.state] });
  const longest = longestChain(layout, prerequisites);

  const groups: { key: Filter; name: string; n: number; hint: string; mark?: ReactNode }[] = [
    { key: "open", name: "Map", n: left, hint: "Every open task, drawn in the order the work can happen." },
    { key: "running", name: "Running", n: counts.running, hint: "Being worked on now, by this thread or another.", mark: <StationMark kind="running" className="size-3" /> },
    { key: "unconfirmed", name: "No report", n: counts.unconfirmed, hint: "Work was started but has not reported for a while. Check on it before starting it again.", mark: <StationMark kind="unconfirmed" className="size-3" /> },
    { key: "ready", name: "Ready", n: counts.ready, hint: "Can start now. Nothing holds these up.", mark: <StationMark kind="ready" className="size-3" /> },
    { key: "waiting", name: "Waiting", n: counts.waiting, hint: "Cannot start until another task or an answer is in.", mark: <StationMark kind="waiting" className="size-3" /> },
    { key: "review", name: "Review tasks", n: counts.reviews, hint: "Open reviews of finished work. Each also counts in its own state.", mark: <StationMark kind="ready" review className="size-3" /> },
    { key: "look", name: "For you to look at", n: map.looks ?? 0, hint: "Tasks that end with something for you to look at. Each also counts in its own state.", mark: <StationMark kind="ready" look className="size-3" /> },
    { key: "coverage", name: "Not reviewed yet", n: uncovered, hint: "Finished work that no review has covered yet. Already counted as done.", mark: <StationMark kind="coverage" className="size-3" /> },
  ];
  const current = groups.find(group => group.key === chosenFilter && group.n) ?? groups[0]!;
  const filter = current.key;
  const needle = query.trim().toLowerCase();
  const matches = (row: { id: string; name: string }) => /^t-\d+$/.test(needle) ? row.id.toLowerCase() === needle :
    needle.split(/\s+/).every(word => (row.id + " " + row.name).toLowerCase().includes(word));
  const drawn = filter === "open" && !needle;
  const pool = filter === "coverage" ? [] : rows.filter(row => filter === "open" || (filter === "review" ? row.review : filter === "look" ? row.look : row.state === filter));
  const found = pool.filter(matches), past = (filter === "coverage" || (filter === "open" && needle) ? coverage : []).filter(matches);
  const alone = layout.alone.map(id => byId.get(id)!).sort((a, b) => rank[a.state] - rank[b.state]);
  const mapped = layout.lines.map(line => ({ ...line, rows: line.stations.map(station => byId.get(station.id)!) }));
  const order = drawn ? [...mapped.flatMap(line => line.rows), ...alone] : found;
  const shown = new Set(order.slice(0, limit).map(row => row.id));

  const row = picked ? byId.get(picked) : undefined;
  // Pointing at a task lights what it waits on and what waits on it, however far away.
  const about = near ?? row?.id;
  const reached = drawn && about && byId.has(about) ? reach(about, prerequisites, dependents) : undefined;
  const lit = new Set<string>();
  if (reached) for (const id of [...reached.before, ...reached.after]) for (const on of prerequisites(id))
    if ((reached.before.has(id) && reached.before.has(on)) || (reached.after.has(id) && reached.after.has(on))) lit.add(linkKey([on, id]));
  if (chain && !reached) longest.forEach((id, i) => { if (i) lit.add(linkKey([longest[i - 1]!, id])); });
  const related = row && !near ? reached && new Set([...reached.before, ...reached.after]) : chain && !reached ? new Set(longest) : undefined;
  const focusRow = [cursor, row?.id].find(id => id && shown.has(id)) ?? order[0]?.id;

  function open(id: string | undefined) {
    pick(id); setTrail([]);
  }
  function jump(id: string, from = row?.id) {
    if (!byId.has(id)) return;
    if (!drawn) { select("open"); search(""); }
    more(Infinity); hover(undefined); pick(id); point(id); unfold(new Set([...unfolded, id]));
    setTrail(from ? [...trail, from] : trail);
    land.current = id;
  }
  function back() {
    const id = trail.at(-1);
    if (!id) return;
    setTrail(trail.slice(0, -1)); pick(id); point(id); hover(undefined);
    land.current = id;
  }
  function stateOf(task: Row): { words: string; tone: WorkState } {
    const asks = gates.get(task.id)?.length, first = byId.get(prerequisites(task.id)[0] ?? "");
    if (task.state === "running") return { words: task.otherSession ? "Running in another thread" : "Running", tone: "running" };
    if (task.state === "unconfirmed") return { words: task.otherSession ? "No recent report, another thread" : "No recent report", tone: "needsYou" };
    if (task.state === "ready") return { words: "Ready to start", tone: "waiting" };
    if (asks) return { words: "Waits for your answer", tone: "needsYou" };
    const rest = task.waits.length - 1 + extra(task.moreWaits);
    const text = first ? "After " + first.name : task.waits[0] ? "Starts " + task.waits[0] : "Waiting";
    return { words: text + (rest > 0 ? " and " + rest + " more" : ""), tone: "waiting" };
  }
  const pane = (task: Row) => <TaskPane row={task} track={track} side={side} partial={partial} markOf={markOf} gates={gates.get(task.id) ?? []}
    state={task.state === "waiting" && !gates.has(task.id) ? { words: "Waiting", tone: "waiting" } : stateOf(task)}
    before={prerequisites(task.id).map(id => byId.get(id)!)} after={dependents(task.id).map(id => byId.get(id)!)}
    trail={byId.get(trail.at(-1) ?? "")} select={jump} back={back} close={() => { land.current = task.id; open(undefined); }} answer={answer} />;

  function stop(task: Row, station?: Station, wide = 1) {
    const { words, tone } = stateOf(task), mark = markOf(task), on = task.id === row?.id, frees = dependents(task.id).length;
    const step = track.work?.find(work => work.id === task.id)?.checks.find(check => check.state === "current")?.text;
    const doing = task.state === "running" && step ? step : <WithNumbers within tabIndex={-1} look="text-xs">{words}</WithNumbers>;
    return <StationRow key={task.id} id={task.id} station={station} width={wide} lit={lit} dim={!!related && !related.has(task.id)}
      data-askerdo-state={mark} mark={<StationMark kind={mark} review={task.review} look={task.look} />}
      details={on && !side ? pane(task) : undefined}>
      <button type="button" data-askerdo-station="" tabIndex={task.id === focusRow ? 0 : -1} aria-expanded={on} aria-keyshortcuts="ArrowUp ArrowDown Home End"
        aria-label={[task.name, task.id, task.review && "review", task.look && "visual check", words, task.steps && task.steps.done + " of " + task.steps.total + " steps", frees && "lets " + frees + " start"].filter(Boolean).join(", ")}
        onClick={() => { point(task.id); open(on ? undefined : task.id); }} onFocus={() => { point(task.id); }}
        onPointerEnter={event => { if (event.pointerType === "mouse") hover(task.id); }}
        className={"flex min-h-11 w-full min-w-0 gap-3 rounded-lg px-2 py-2 text-start hover:bg-foreground/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring " +
          (roomy ? "items-center " : "items-start ") + (on ? "bg-[#8624ff]/10 hover:bg-[#8624ff]/10" : "")}>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-baseline gap-1.5"><bdi className={"min-w-0 font-medium " + (roomy ? "truncate" : "line-clamp-2 wrap-anywhere")}>{task.name}</bdi>
            <RecordNumber within id={task.id} page tabIndex={task.id === focusRow ? 0 : -1} /></span>
          {!roomy && <span className={"flex min-w-0 items-center gap-2 text-xs " + stateColors[tone].ink}>
            <span className="min-w-0 truncate">{doing}</span>
            {task.steps && <span className={"ms-auto shrink-0 tabular-nums " + muted}>{task.steps.done}/{task.steps.total}</span>}</span>}
        </span>
        {roomy && <>
          <span className={"min-w-0 basis-[38%] truncate text-xs " + stateColors[tone].ink}>{doing}</span>
          <span className="flex w-24 shrink-0 items-center gap-2 text-xs tabular-nums text-muted-foreground">
            {task.steps && <><span className="flex-1"><StepBar steps={task.steps} idle={task.state !== "running"} /></span>{task.steps.done}/{task.steps.total}</>}</span>
        </>}
      </button>
    </StationRow>;
  }
  // On a long track, waiting tasks that simply follow each other share one row until it is pressed.
  function runs(stations: Station[]) {
    const plain = (id: string) => { const task = byId.get(id)!; return task.state === "waiting" && !task.review && !task.look && !gates.has(id) &&
      prerequisites(id).length === 1 && dependents(id).length === 1; };
    const groups: Station[][] = [];
    for (const station of stations) {
      const last = groups.at(-1), previous = last?.at(-1);
      if (rows.length > foldAbove && previous && plain(station.id) && plain(previous.id) && prerequisites(station.id)[0] === previous.id &&
        station.at === previous.at) last!.push(station);
      else groups.push([station]);
    }
    return groups.flatMap(group => group.length > 2 && !group.some(({ id }) => unfolded.has(id)) ? [group] : group.map(station => [station]));
  }
  function fold(run: Station[], wide: number) {
    const tasks = run.map(({ id }) => byId.get(id)!), first = tasks[0]!;
    // It comes in the way the first task does and leaves the way the last one does.
    const station = { ...run[0]!, rails: [...run[0]!.rails.filter(rail => rail.part === "in"), ...run.at(-1)!.rails.filter(rail => rail.part !== "in")] };
    return <StationRow key={"fold/" + first.id} id={"fold/" + first.id} station={station} width={wide} lit={lit} dim={!!related && !tasks.some(task => related.has(task.id))}
      mark={<span className="grid size-4 place-items-center rounded-full border-[1.5px] border-muted-foreground/60 bg-background text-[0.5625rem] font-semibold tabular-nums">{tasks.length}</span>}>
      <button type="button" data-askerdo-station="" data-askerdo-folded="" tabIndex={tasks.some(task => task.id === focusRow) ? 0 : -1} aria-expanded={false}
        onClick={() => { unfold(new Set([...unfolded, first.id])); point(first.id); land.current = first.id; }}
        className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-start text-muted-foreground hover:bg-foreground/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
        <span className="shrink-0 font-medium text-foreground">{tasks.length} in a row</span><span className="min-w-0 flex-1 truncate text-xs">{tasks.map(task => task.name).join(", ")}</span>
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" /></button>
    </StationRow>;
  }
  const heading = (line: typeof mapped[number]) => {
    const ends = line.rows.filter(task => !dependents(task.id).length);
    return ends.length === 1 && ends[0] ? <>Toward <bdi className="text-foreground normal-case">{ends[0].name}</bdi></> : <>Linked work</>;
  };
  const cut = order.length - shown.size;
  const label = "mb-1 flex items-baseline justify-between gap-3 text-xs font-medium text-muted-foreground";

  return <div ref={root} data-askerdo-target="map" role="region" aria-label="Task map" tabIndex={-1}
    className="min-w-0 scroll-mt-16 space-y-3 rounded-xl text-xs focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
    onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (!row && !needle && !chain && filter === "open") return;
      event.preventDefault();
      event.stopPropagation();
      if (row && trail.length) back();
      else if (row) { land.current = row.id; open(undefined); }
      else reset("open");
    }}>
    <div className="space-y-2 rounded-xl border border-border bg-card p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 tabular-nums">
        <span className="text-sm font-semibold">{done} of {total} done</span>
        <span className={muted}>{left ? left + " to go" : "Everything is done"}{map.reviewPlanned && " · " + map.reviewPlanned + " planned"}</span>
      </div>
      <StationRail track={track} />
      {held && <p data-askerdo-held="" className={"flex items-start gap-2 rounded-lg bg-amber-500/10 p-2.5 " + stateColors.needsYou.ink}>
        <LockKeyhole aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        <span className="min-w-0"><strong>Finish held.</strong> <span className="text-foreground">Finished work still needs a review.</span>{uncovered > 0 && filter !== "coverage" && <>{" "}
          <button type="button" className="rounded font-medium underline underline-offset-2 focus-visible:outline-2" onClick={() => reset("coverage")}>Show the {uncovered}</button></>}</span></p>}
      {!held && map.reviewDue && <p className={"font-medium " + stateColors.review.ink}>A review is due.</p>}
      {!counts.ready && left > 0 && <p className={muted}><NothingReady gates={asked} working={rows.some(row => (row.state === "running" || row.state === "unconfirmed") && !gates.has(row.id))} answer={answer} /></p>}
    </div>

    <div className="flex flex-wrap items-center gap-1.5">
      <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
        {groups.map(({ key, name, n, hint, mark }) => (n > 0 || key === "open") && <Tooltip key={key} text={hint}>
          <button type="button" aria-pressed={key === filter && !needle} onClick={() => reset(key)}
            className={"inline-flex min-h-7 items-center gap-1.5 rounded-md bg-foreground/5 px-2 font-medium hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-pressed:[&_svg]:text-white aria-pressed:[&_svg]:[--background:#7521e4] " + pressed}>
            {mark}{name}<span className="font-normal tabular-nums opacity-70">{n}</span></button></Tooltip>)}
        {drawn && longest.length > 2 && <Tooltip text="The most tasks that must happen one after another. They set how soon this track can end.">
          <button type="button" aria-pressed={chain} onClick={() => { open(undefined); showChain(!chain); }}
            className={"inline-flex min-h-7 items-center gap-1.5 rounded-md px-2 font-medium hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-ring " + pressed}>
            <Waypoints aria-hidden="true" className="size-3.5" />Longest chain<span className="font-normal tabular-nums opacity-80">{longest.length}</span></button></Tooltip>}
      </div>
      {(rows.length + coverage.length > 6 || needle) && <label className={"flex min-h-8 min-w-40 flex-1 items-center gap-2 rounded-lg border border-border px-2 focus-within:ring-2 focus-within:ring-ring " + (roomy ? "ms-auto max-w-72" : "")}>
        <Search aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <input ref={field} type="search" value={query} data-askerdo-target="task-search" aria-label="Find a task" placeholder="Find a task"
          className="min-w-0 flex-1 bg-transparent outline-none pointer-coarse:text-base"
          onChange={event => { search(event.target.value); pick(undefined); setTrail([]); }}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing || !needle || found.length !== 1) return;
            event.preventDefault();
            event.stopPropagation();
            jump(found[0]!.id, undefined);
          }} />
      </label>}
    </div>
    <p role="status" className={drawn ? "sr-only" : muted}>{drawn ? "Map of " + rows.length + " open tasks" :
      found.length + past.length ? (found.length + past.length) + (needle ? " found" : " " + current.name.toLowerCase()) :
      "No task here matches."}{!drawn && rows.length < left && " Only " + rows.length + " of " + left + " open tasks are loaded."}</p>
    {picked && !row && !coverage.some(task => task.id === picked) && <p data-askerdo-missing="" className="flex flex-wrap items-center gap-1.5 rounded-lg bg-foreground/5 px-2.5 py-2">
      <RecordLink id={picked} page /> is not among the open tasks. It may be finished or on another track.</p>}

    <div ref={list} className={side && row ? "grid grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)] items-start gap-5" : ""} onPointerLeave={() => hover(undefined)}
      onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const from = (event.target as HTMLElement).closest<HTMLElement>("[data-askerdo-station]");
        if (!from) return;
        const stops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-askerdo-station]"));
        const at = stops.indexOf(from), to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: stops.length - 1 }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        const next = stops[Math.max(0, Math.min(to, stops.length - 1))];
        next?.focus({ preventScroll: true });
        next?.scrollIntoView({ block: "nearest" });
      }}>
      <div className="min-w-0 space-y-4" data-askerdo-target={filter === "open" ? "first-open" : filter} tabIndex={-1}>
        {drawn && <Finished track={track} hidden={hidden} review={uncovered ? () => reset("coverage") : undefined} />}
        {drawn ? <>
          {mapped.map((line, i) => line.rows.some(task => shown.has(task.id)) && <section key={line.rows[0]!.id} aria-label={"Line " + (i + 1)}>
            <h5 className={label}><span className="min-w-0 truncate">{heading(line)}</span><span className="shrink-0 tabular-nums">{line.rows.length} tasks</span></h5>
            <ul>{runs(line.stations.filter(station => shown.has(station.id))).map(run => run.length > 1 ? fold(run, line.width) : stop(byId.get(run[0]!.id)!, run[0], line.width))}</ul></section>)}
          {alone.some(task => shown.has(task.id)) && <section aria-label="On their own">
            <h5 className={label}><Tooltip text="No other open task is known to wait on these, and they wait on none."><span tabIndex={0} className="rounded focus-visible:outline-2">On their own</span></Tooltip><span className="tabular-nums">{alone.length} {alone.length === 1 ? "task" : "tasks"}</span></h5>
            <ul className={side && !row && alone.length > 1 ? "grid grid-cols-2 gap-x-6" : ""}>{alone.map(task => shown.has(task.id) && stop(task))}</ul></section>}
        </> : <ul aria-label={current.name}>
          {found.map(task => shown.has(task.id) && stop(task))}
          {past.map(task => <StationRow key={task.id} id={task.id} width={1} lit={none} dim={false} mark={<StationMark kind="coverage" />}>
            <div className="min-h-11 px-2 py-2"><RecordLink id={task.id} name={task.name} page lines={2} />
              <p className={"text-xs " + stateColors.review.ink}>Done, needs a review</p></div></StationRow>)}
        </ul>}
        {cut > 0 && <button type="button" onClick={() => more(Infinity)} className={pressable + " min-h-8 w-full bg-foreground/5 font-medium"}>Show {cut} more</button>}
        {drawn && !cut && <p data-askerdo-finish={held ? "held" : ""} className="flex min-h-8 items-center gap-3 ps-1 font-medium"><span className="grid size-6 place-items-center"><StationMark kind={held ? "held" : "finish"} /></span>
          {held ? <span className={stateColors.needsYou.ink}>Finish, held for a review</span> : <span className={muted}>Finish</span>}</p>}
        {drawn && (partial || layout.undrawn > 0) && <p data-askerdo-partial="" className={"text-xs " + muted}>
          {rows.length < left ? `Only ${rows.length} of ${left} open tasks are loaded, so links may be missing.` : partial ? "Some links could not be checked and are not drawn." : ""}
          {layout.undrawn > 0 && ` ${layout.undrawn} ${layout.undrawn === 1 ? "link is" : "links are"} named in words only.`}</p>}
      </div>
      {side && row && <div className="sticky top-2 max-h-[calc(100dvh/var(--askerdo-zoom,1)-8rem)] overflow-y-auto overscroll-contain [scrollbar-width:thin]">{pane(row)}</div>}
    </div>
  </div>;
}
