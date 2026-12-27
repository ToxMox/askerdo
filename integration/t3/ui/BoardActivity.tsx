import { ChevronRight, CircleCheck, LoaderCircle, RefreshCw, Search } from "lucide-react";
import { useRef, useState } from "react";
import { letterOf, ProjectIcon, ProjectLetter, useProjectList } from "./t3Parts";
import { changeWords, dayName, groupChanges, timeOfDay, type Changed } from "./activityWords";
import type { ActivityRow, ReadActivity } from "./desktop";
import { age, clock } from "./format";
import { Tooltip } from "./HoverCard";
import { pressed, violet } from "./palette";
import { RecordLink } from "./RecordLink";
import { stateColors } from "./stateColors";
import { muted, pressable } from "./styles";

export type ActivityScope = "track" | "project" | "all";
const names = { track: "This track", project: "This project", all: "All projects" };

export const rowKey = (row: ActivityRow) => [row.id, row.at, row.action].join("/");
// Newer and older rows from two reads, without the repeats.
export function joinRows(wider: readonly ActivityRow[], original: readonly ActivityRow[]) {
  const included = new Set(wider.map(rowKey));
  return [...wider, ...original.filter(row => !included.has(rowKey(row)))].sort((a, b) => b.at - a.at);
}

// Where a change happened, with T3's own icon for a project it knows and a letter tile for one it does not.
export function Place({ name }: { name: string }) {
  const projects = useProjectList();
  if (/^WS-\d+$/.test(name)) return <RecordLink id={name} className="text-xs font-normal text-muted-foreground" />;
  const known = projects.find(project => project.title === name || project.workspaceRoot.split(/[\\/]/).filter(Boolean).pop() === name);
  const { monogram, color } = letterOf(name);
  return <span className={"inline-flex min-w-0 items-center gap-1 text-xs " + muted}>
    {known ? <ProjectIcon project={known} className="size-3.5" /> : <ProjectLetter text={monogram} color={color} className="size-3.5" />}
    <bdi className="truncate">{name}</bdi></span>;
}

// What became of one record in one stretch of time. The change that says most stands for the rest, which open under it.
function ChangedRow({ entry, isNew, place }: { entry: Changed; isNew: boolean; place: boolean }) {
  const [open, show] = useState(false);
  const { change, rows } = entry, rest = rows.reduce((n, row) => n + row.count, 0) - 1, when = age(entry.at);
  const lines = <ol className="mt-1 space-y-0.5 border-s border-foreground/15 ps-3">{rows.map((row, i) => <li key={i} className="flex gap-3">
    <time dateTime={new Date(row.at).toISOString()} className={"w-16 shrink-0 tabular-nums " + muted}>{timeOfDay.format(row.at)}</time>
    <span>{changeWords(row.action, row.fields).text}{row.count > 1 && ", " + row.count + " times"}</span></li>)}</ol>;
  return <li data-askerdo-changed={entry.id} data-askerdo-new={isNew ? "" : undefined} className="rounded-lg px-2 py-1.5 hover:bg-foreground/[.04]">
    <div className="flex min-w-0 items-start gap-2.5">
      <span aria-hidden="true" className={"mt-1.5 size-2 shrink-0 rounded-full " + stateColors[change.tone].dot} />
      <div className="min-w-0 flex-1">
        <RecordLink id={entry.id} name={entry.name} lines={2} className="text-[0.8125rem]" />
        <p className="flex flex-wrap items-center gap-x-2">
          <span className={change.weight > 2 ? stateColors[change.tone].ink : muted}>{change.text}</span>
          {rest > 0 && <button type="button" aria-expanded={open} onClick={() => show(!open)} aria-label={(open ? "Hide" : "Show") + " every change to " + (entry.name || entry.id)}
            className={pressable + " inline-flex min-h-6 items-center gap-0.5 px-1 " + muted}>and {rest} more<ChevronRight aria-hidden="true" className={"size-3 " + (open ? "rotate-90" : "")} /></button>}
          {place && entry.place && <Place name={entry.place} />}</p>
        {open && lines}
      </div>
      <Tooltip text={clock(entry.at)}><time dateTime={new Date(entry.at).toISOString()} tabIndex={0} className={"mt-0.5 shrink-0 rounded tabular-nums focus-visible:outline-2 " + muted}>
        {!isNew ? timeOfDay.format(entry.at) : when ? when + " ago" : "now"}</time></Tooltip>
    </div></li>;
}

const tallies = [["Finished", "finished", "done"], ["Started", "started", "running"], ["Added", "added", "waiting"], ["Blocked", "blocked", "needsYou"]] as const;

// The board's own history, with what others changed since the last visit first: search it, narrow it, widen it to every project.
export function BoardActivity({ rows, read, project, news, loading: reading, failed, refreshProject }: {
  // Undefined for a thread with no track, which starts at its project.
  rows: readonly ActivityRow[] | undefined; read: ReadActivity | undefined;
  // Already read for this visit, so the project scope opens at once.
  project?: readonly ActivityRow[] | undefined;
  // The rows by others since the last visit, by rowKey. Undefined on a first visit, when nothing counts as new.
  news?: ReadonlySet<string> | undefined; loading?: boolean | undefined; failed?: boolean | undefined; refreshProject?: (() => Promise<unknown>) | undefined;
}) {
  const [query, setQuery] = useState(""), [scope, setScope] = useState<ActivityScope>(read ? "project" : "track"), [length, more] = useState(12);
  const [all, setAll] = useState<readonly ActivityRow[]>();
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const request = useRef(0);
  // Where the user was before a search widened to every project.
  const [origin, setOrigin] = useState<Exclude<ActivityScope, "all">>();
  async function load(next: ActivityScope) {
    const ticket = ++request.current;
    setState("idle");
    if (next === "track" || !read) return;
    setState("loading");
    try {
      if (next === "project" && refreshProject) await refreshProject();
      else if (next === "all") {
        const result = await read("all");
        if (request.current === ticket) setAll(result);
      }
      if (request.current === ticket) setState("idle");
    } catch { if (request.current === ticket) setState("failed"); }
  }
  function choose(next: ActivityScope) {
    setOrigin(undefined);
    setScope(next);
    more(12);
    void load(next === "project" && project ? "track" : next);
  }
  function type(value: string) {
    setQuery(value);
    more(12);
    // Only the scope goes to the helper. The words stay on this device.
    if (read && value.trim() && !query.trim() && scope !== "all") {
      setOrigin(scope);
      setScope("all");
      void load("all");
    } else if (!value.trim() && origin) choose(origin);
  }
  // What is known of the track shows while the project is still being read.
  const near = (scope === "track" || origin === "track") && rows || joinRows(project ?? [], rows ?? []);
  const items = scope !== "all" ? near : origin ? joinRows(all ?? [], near) : all ?? [];
  const shows = state === "idle" && scope === "project" && !project ? failed ? "failed" : "loading" : state;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = items.filter(row => {
    const line = [row.id, row.action, changeWords(row.action, row.fields).text, row.name, row.place].join(" ").toLowerCase();
    return words.every(word => line.includes(word));
  });
  const narrow = !words.length && scope !== "all";
  const fresh = narrow && news ? matches.filter(row => news.has(rowKey(row))) : [];
  const days = new Map<string, ActivityRow[]>();
  for (const row of fresh.length ? matches.filter(row => !news!.has(rowKey(row))) : matches) days.set(dayName(row.at), [...days.get(dayName(row.at)) ?? [], row]);
  const changed = groupChanges(fresh), places = new Set(items.map(row => row.place).filter(Boolean)).size > 1;
  const stretches = [...changed.length ? [{ title: "By others since you looked", isNew: true, groups: changed }] : [],
    ...[...days].map(([title, of]) => ({ title, isNew: false, groups: groupChanges(of) }))];
  const total = stretches.reduce((n, part) => n + part.groups.length, 0);
  let room = length;
  const parts = stretches.flatMap(part => { const groups = part.groups.slice(0, room); room -= groups.length; return groups.length ? [{ ...part, groups }] : []; });
  const full = items.length >= (scope === "track" ? 50 : 300);
  return <section data-askerdo-board-activity="" aria-label="Board history" className="space-y-2">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <h3 className="text-[0.8125rem] font-semibold">Board history</h3>
      {read && <div role="group" aria-label="Whose changes" className="flex flex-wrap gap-1">{(["track", "project", "all"] as const).filter(value => rows || value !== "track").map(value =>
        <button key={value} type="button" aria-pressed={scope === value} onClick={() => choose(value)}
          className={"min-h-7 rounded-md px-2 font-medium hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-ring " + pressed}>{names[value]}</button>)}
        {scope !== "track" && <Tooltip text="Read it again"><button type="button" aria-label="Read it again" onClick={() => void load(scope)} className={pressable + " grid size-7 place-items-center"}>
          <RefreshCw aria-hidden="true" className={"size-3.5 " + (state === "loading" ? "motion-safe:animate-spin" : "")} /></button></Tooltip>}</div>}
      <label className="flex min-h-8 min-w-44 flex-1 items-center gap-2 rounded-lg border border-border px-2 focus-within:ring-2 focus-within:ring-ring"><Search aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <input type="search" aria-label="Find a change" placeholder={read ? "Find a change in any project" : "Find a change"} className="min-w-0 flex-1 bg-transparent outline-none pointer-coarse:text-base"
          value={query} onChange={event => type(event.target.value)}
          onKeyDown={event => { if (event.key === "Escape" && query) { event.preventDefault(); event.stopPropagation(); type(""); } }} /></label>
    </div>
    <p role="status" className={"flex items-center gap-1.5 empty:hidden " + (shows === "failed" ? stateColors.needsYou.ink : muted)}>
      {shows === "loading" ? <><LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />Reading {names[scope].toLowerCase()}</> :
        shows === "failed" ? "The board did not answer." + (items.length ? " These are from " + names[origin ?? "track"].toLowerCase() + " only." : "") :
        !matches.length ? (words.length ? "No change matches." : "Nothing has changed yet.") : words.length ? matches.length + (matches.length === 1 ? " change" : " changes") : null}
      {shows === "failed" && <button type="button" onClick={() => void load(scope)} className={pressable + " min-h-7 px-1.5 font-medium " + violet}>Try again</button>}
    </p>
    {narrow && news && !fresh.length && !reading && matches.length > 0 && <p className={"flex items-center gap-2 px-2 " + muted}>
      <CircleCheck aria-hidden="true" className="size-3.5 shrink-0" />Nothing new from others since you looked.</p>}
    {parts.map(part => <section key={part.title} aria-label={part.title}>
      <h4 className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 pt-1 pb-1 font-medium"><span className={part.isNew ? "" : muted}>{part.title}</span>
        {part.isNew && tallies.map(([text, word, tone]) => ({ word, tone, n: changed.filter(entry => entry.change.text === text).length })).filter(row => row.n).map(({ n, word, tone }) =>
          <span key={word} className={"rounded px-1.5 py-0.5 tabular-nums " + stateColors[tone].badge}>{n} {word}</span>)}</h4>
      <ul className="space-y-px">{part.groups.map(entry => <ChangedRow key={entry.id} entry={entry} isNew={part.isNew} place={scope !== "track" && places} />)}</ul>
    </section>)}
    {total > length ? <button type="button" onClick={() => more(length + 40)} className={pressable + " min-h-8 px-2 font-medium " + violet}>Show {Math.min(40, total - length)} more</button> :
      full && !words.length && <p className={"px-2 " + muted}>Older changes are on the board.</p>}
  </section>;
}
