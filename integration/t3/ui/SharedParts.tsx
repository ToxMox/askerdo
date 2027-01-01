import type { ComponentProps, ReactNode } from "react";
import { completed, sky } from "./palette";
import { stateColors, type WorkState } from "./stateColors";
import { eyebrow } from "./styles";

// A thin bar from 0 to 100. The mark is a second value on the same scale, such as the expected pace.
// Give it a label only where no words beside it say the same number.
export function Meter({ value, mark, warn = false, tone = "usage", label }: {
  value: number; mark?: number | null | undefined; warn?: boolean; tone?: "usage" | "done" | "allowance"; label?: string;
}) {
  const spoken = label ? { role: "meter", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(value) } :
    { "aria-hidden": true };
  return <div {...spoken} className="relative h-1.5 rounded-full bg-foreground/10">
    <div className={"h-full rounded-full " + (warn ? "bg-amber-500" : tone === "done" ? completed : tone === "usage" ? sky.fill : "bg-[#953bff]")}
      style={{ width: value + "%" }} />
    {mark != null && <span className="absolute -top-[2px] h-[10px] w-[2px] -translate-x-1/2 rounded-full bg-foreground ring-1 ring-popover"
      style={{ left: mark + "%" }} />}
  </div>;
}

// Work in steps that says how far it is: the steps before are full, and the one at work moves by what is known of it, from 0 to 1.
export function SegmentBar({ at, of, within = 0, label }: { at: number; of: number; within?: number; label: string }) {
  return <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={of} aria-valuenow={at + within} aria-valuetext={"Step " + (at + 1) + " of " + of} className="flex gap-0.5">
    {Array.from({ length: of }, (_, i) => <span key={i} className="relative h-1 flex-1 overflow-hidden rounded-full bg-foreground/15">
      {i === at && <span className={"absolute inset-0 animate-pulse opacity-40 motion-reduce:animate-none " + sky.fill} />}
      {i <= at && <span className={"absolute inset-y-0 start-0 rounded-full transition-[width] duration-700 motion-reduce:transition-none " + sky.fill} style={{ width: (i < at ? 100 : within * 100) + "%" }} />}
    </span>)}
  </span>;
}

// Leave the label out where the state is also written beside the dot.
export function StateDot({ state, size = "normal", label }: { state: WorkState; size?: "small" | "normal"; label?: string }) {
  return <span role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}
    className={(size === "small" ? "size-1.5" : "size-2") + " shrink-0 rounded-full " + stateColors[state].dot} />;
}

// A record's number, quiet beside its name. The name gives way first when space is short, never the number.
// look: another size or ink, where the text around it has its own.
export const quietNumber = "text-xs font-normal text-muted-foreground";
export function RecordId({ children, look = quietNumber, className = "", ...rest }: { children: string; look?: string | undefined } & Omit<ComponentProps<"span">, "children">) {
  return <span {...rest} className={"shrink-0 font-mono whitespace-nowrap " + look + " " + className}>{children}</span>;
}

export function SectionHeading({ title, note, level: Level = "h3" }: { title: ReactNode; note?: ReactNode; level?: "h3" | "h4" }) {
  if (note == null) return <Level className={eyebrow}>{title}</Level>;
  return <div className="flex items-center justify-between gap-2">
    <Level className={eyebrow + " shrink-0"}>{title}</Level>
    <div className="min-w-0 text-end">{note}</div>
  </div>;
}

export function StepBar({ steps, label, idle }: { steps: { done: number; total: number }; label?: string; idle?: boolean }) {
  const named = label ? { role: "img", "aria-label": label } : { "aria-hidden": true };
  return <span {...named} className="flex h-1.5 min-w-0 gap-[2px]">
    {steps.total <= 24 ? Array.from({ length: steps.total }, (_, i) =>
      <span key={i} className={"min-w-0 flex-1 rounded-full " + (i < steps.done ? completed : i === steps.done && !idle ? sky.fill : "bg-foreground/15")} />) :
      <span className="flex-1 overflow-hidden rounded-full bg-foreground/15"><span className={"block h-full " + completed} style={{ width: 100 * steps.done / steps.total + "%" }} /></span>}
  </span>;
}
