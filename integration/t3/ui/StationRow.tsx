import type { ReactNode } from "react";
import type { TaskMap } from "./desktop";
import type { Station } from "./trackLines";

export type Row = TaskMap["rows"][number];
export type MarkKind = Row["state"] | "asks" | "done" | "coverage" | "finish" | "held";

const inks: Record<MarkKind, string> = {
  running: "text-[#008ac7] dark:text-[#39c9ff]", unconfirmed: "text-amber-600 dark:text-[#ffb300]", asks: "text-amber-500 dark:text-[#ffb300]",
  ready: "text-foreground", waiting: "text-muted-foreground/80", done: "text-green-600 dark:text-green-500",
  coverage: "text-[#CE238E] dark:text-[#FF62C4]", finish: "text-muted-foreground/80", held: "text-amber-500 dark:text-[#ffb300]",
};

// One mark per task. Its shape says what kind of task it is (round, a diamond for a review, an eye for a
// visual check) and its color and fill say how it stands. The words beside it say the same.
export function StationMark({ kind, review, look, className = "size-4" }: { kind: MarkKind; review?: boolean | undefined; look?: boolean | undefined; className?: string }) {
  const solid = kind === "running" || kind === "asks" || kind === "done";
  const pink = review && kind !== "asks" && kind !== "unconfirmed" && kind !== "done";
  const line = kind === "waiting" ? 1.5 : 2.2;
  const shape = { fill: solid ? "currentColor" : "var(--background)", stroke: "currentColor", strokeWidth: line,
    ...(kind === "unconfirmed" && { strokeDasharray: "2.6 2" }) };
  return <svg viewBox="0 0 16 16" aria-hidden="true" data-askerdo-mark={kind}
    className={className + " shrink-0 overflow-visible " + (pink ? inks.coverage : inks[kind]) + (pink && kind === "waiting" ? " opacity-70" : "")}>
    {kind === "running" && <circle cx="8" cy="8" r="7.6" fill="currentColor" className="opacity-25 motion-safe:animate-pulse" />}
    {kind === "held" ? <>
      <path d="M5.4 7V5.2a2.6 2.6 0 0 1 5.2 0V7" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <rect x="3.6" y="7" width="8.8" height="6.6" rx="1.4" fill="currentColor" />
    </> : kind === "finish" ? <>
      <path d="M4 14V2.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /><path d="M4 3h8.4l-2 2.6 2 2.6H4z" fill="currentColor" />
    </> : review ? <rect x="3.6" y="3.6" width="8.8" height="8.8" rx="1.2" transform="rotate(45 8 8)" {...shape} /> :
      <circle cx="8" cy="8" r="5.2" {...shape} />}
    {look && kind !== "asks" && <circle cx="8" cy="8" r="1.9" fill={solid ? "var(--background)" : "currentColor"} />}
    {kind === "done" && <path d="M5.6 8.2l1.7 1.7 3.2-3.6" fill="none" stroke="var(--background)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />}
    {kind === "asks" && <text x="8" y="11" textAnchor="middle" fontSize="8.5" fontWeight="800" fill="#1c1200">?</text>}
    {kind === "coverage" && <circle cx="8" cy="8" r="2" fill="currentColor" />}
  </svg>;
}

const edge = 12, center = 19, head = 44;
// Many rails stand closer, so the names keep their room. A mark still fits between two of them.
const railX = (at: number, width: number) => edge + at * (width > 2 ? 10 : 14);
export const gutterWidth = (width: number) => railX(width - 1, width) + 14;
const linkKey = ([from, to]: readonly [string, string]) => from + ">" + to;

// One row's share of the rails. A rail joins its station from above and leaves it below.
// All of it is one drawing in solid inks: a second element, or a see-through ink where two rails meet, shows as a bump.
function Rails({ station, lit, width }: { station: Station; lit: ReadonlySet<string>; width: number }) {
  const x = railX(station.at, width);
  const strokes = station.rails.map(({ at, part, links }) => ({ at, part, a: railX(at, width), on: links.some(link => lit.has(linkKey(link))) }))
    .sort((a, b) => Number(a.on) - Number(b.on));
  return <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 start-0" style={{ width: gutterWidth(width) }}>
    {/* One pixel into the next row, so no gap opens between rows at a zoom. */}
    <svg width={gutterWidth(width)} className="absolute start-0 top-0 overflow-visible" style={{ height: "calc(100% + 1px)" }}>
      {strokes.map(({ at, part, a, on }) => <g key={at + part} data-askerdo-rail-link={on ? "lit" : ""} fill="none" stroke="currentColor" strokeWidth={on ? 3 : 2}
        {...on ? { className: "text-[#7521e4] dark:text-[#bc82ff]" } : { style: { color: "color-mix(in srgb, var(--foreground) 24%, var(--background))" } }}>
        {part === "through" ? <line shapeRendering="crispEdges" x1={a} x2={a} y1="0" y2="100%" /> : part === "down" ? <line shapeRendering="crispEdges" x1={x} x2={x} y1={center} y2="100%" /> :
          part === "in" ? a === x ? <line shapeRendering="crispEdges" x1={x} x2={x} y1="0" y2={center} /> : <path d={`M${a} 0C${a} ${center - 5} ${x} 3 ${x} ${center}`} /> :
          <><path d={`M${x} ${center}C${x} ${head - 6} ${a} ${center + 6} ${a} ${head}`} /><line shapeRendering="crispEdges" x1={a} x2={a} y1={head - 1} y2="100%" /></>}
      </g>)}
    </svg>
  </span>;
}

// A stop on the map: its rails, its mark and whatever the row says. The rails run on beside opened details.
export function StationRow({ id, station, width, mark, lit, dim, children, details, ...item }: {
  id: string; station?: Station | undefined; width: number; mark: ReactNode; lit: ReadonlySet<string>; dim: boolean;
  children: ReactNode; details?: ReactNode;
} & Record<`data-${string}`, string | undefined>) {
  // The rails keep their strength on a faded row, so a lit path never breaks.
  const fade = dim ? " opacity-55 group-focus-within/stop:opacity-100 group-hover/stop:opacity-100" : "";
  return <li data-askerdo-task={id} {...item} className="group/stop relative flow-root scroll-my-14" style={{ minHeight: head }}>
    {station && <Rails station={station} lit={lit} width={width} />}
    <span className={"pointer-events-none absolute" + fade} style={{ left: railX(station?.at ?? 0, width) - 8, top: center - 8 }}>{mark}</span>
    <div className={fade} style={{ paddingInlineStart: gutterWidth(width) }}>{children}{details}</div>
  </li>;
}
export { linkKey };
