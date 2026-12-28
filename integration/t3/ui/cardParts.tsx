import { ArrowRight, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { amber, violet } from "./palette";
import { icon, muted, pressable, tiny } from "./styles";

// The frame and lines every hover card in the band is built from.
const title = "text-[0.8125rem] font-semibold leading-snug";

export function Card({ glyph: Glyph, topic, label, badge, children, action, warn = false }: {
  glyph: LucideIcon; topic: string; label: ReactNode; badge?: ReactNode; children: ReactNode;
  // What a press on the name does too, so the keyboard passes it by.
  action?: { words: string; press: () => void } | undefined; warn?: boolean;
}) {
  const tone = warn ? amber : violet;
  return <div data-askerdo-card={topic}>
    <div className={"flex items-center gap-2.5 px-3.5 py-3 " + (warn ? "bg-amber-500/10" : "bg-[#8122ff]/10")}>
      <span className={"inline-flex size-8 shrink-0 items-center justify-center rounded-[10px] shadow-sm " +
        (warn ? "bg-[#ffb300] text-black" : "bg-[#7521e4] text-white")}><Glyph className="size-[18px]" aria-hidden="true" /></span>
      <div className="min-w-0 flex-1">
        <div className={tiny + " " + tone}>{topic}</div>
        <div className={title + " line-clamp-3"}>{label}</div>
      </div>
      {badge && <span className={"shrink-0 rounded-md bg-background/75 px-2 py-0.5 font-medium tabular-nums " + tone}>{badge}</span>}
    </div>
    <div className="space-y-2.5 px-3.5 py-3">{children}</div>
    {action && <div className="border-t border-foreground/10 p-1.5"><button type="button" tabIndex={-1} data-askerdo-card-action="" onClick={action.press}
      className={pressable + " flex w-full items-center gap-2 px-2 py-1.5 text-start text-xs font-medium"}>
      {action.words}<ArrowRight aria-hidden="true" className={icon + " ms-auto " + muted} /></button></div>}
  </div>;
}

export function Row({ glyph: Glyph, label, children, tone = muted }: {
  glyph: LucideIcon; label: ReactNode; children?: ReactNode; tone?: string;
}) {
  return <div className="flex items-start gap-2 leading-snug">
    <Glyph aria-hidden="true" className={icon + " mt-0.5 " + tone} />
    <span className={muted}>{label}</span>
    <bdi className="min-w-0 flex-1 text-end font-medium line-clamp-3">{children}</bdi>
  </div>;
}

// An unusually long path should not push the plan off a short screen.
// Keep both identifying ends of the name and the full accessible text.
export function CompactName({ value, limit = 46 }: { value: string; limit?: number }) {
  if (value.length <= limit) return <>{value}</>;
  const chars = Array.from(value);
  const start = Math.floor(limit * .4);
  return <><span aria-hidden="true">{chars.slice(0, start).join("")}…{chars.slice(start - limit).join("")}</span>
    <span className="sr-only">{value}</span></>;
}

export function Dial({ value, tone }: { value: number; tone: string }) {
  return <svg viewBox="0 0 20 20" aria-hidden="true" className={"size-[17px] shrink-0 -rotate-90 " + tone}
    fill="none" strokeWidth="2.6" stroke="currentColor">
    <circle cx="10" cy="10" r="7.6" opacity=".18" />
    <circle cx="10" cy="10" r="7.6" pathLength="100" strokeDasharray={value + " 100"}
      strokeLinecap={value > 0 ? "round" : "butt"} />
  </svg>;
}

// A quieter card: a title, a line under it, and sections the caller sets apart with rule.
// It never says what a press does. A card with something to press belongs in a pinned HoverCard.
export function Sheet({ topic, over, title, sub, aside, lead, warn = false, children }: {
  // over: what kind of thing the title names, on a line of its own above it.
  topic: string; over?: ReactNode; title: ReactNode; sub?: ReactNode; aside?: ReactNode; lead?: ReactNode; warn?: boolean; children?: ReactNode;
}) {
  return <div data-askerdo-card={topic} className="space-y-2.5 p-3.5">
    <div className="flex items-start gap-2.5">
      {lead}
      <div className="min-w-0 flex-1">
        {over && <div className={"text-xs " + muted}>{over}</div>}
        <bdi className="line-clamp-3 text-[0.8125rem] font-semibold leading-snug">{title}</bdi>
        {sub && <div className={"text-xs " + muted}>{sub}</div>}
      </div>
      {aside && <span className={"max-w-28 shrink-0 text-end text-xs font-medium leading-5 tabular-nums " + (warn ? amber : muted)}>{aside}</span>}
    </div>
    {children}
  </div>;
}

export function Fact({ label, children, tone = "" }: { label: ReactNode; children: ReactNode; tone?: string }) {
  return <div className="flex items-baseline justify-between gap-4 leading-snug">
    <span className={"shrink-0 " + muted}>{label}</span>
    <bdi className={"line-clamp-2 min-w-0 text-end font-medium tabular-nums " + tone}>{children}</bdi>
  </div>;
}
