import type { ReactNode } from "react";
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

// Leave the label out where the state is also written beside the dot.
export function StateDot({ state, size = "normal", label }: { state: WorkState; size?: "small" | "normal"; label?: string }) {
  return <span role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}
    className={(size === "small" ? "size-1.5" : "size-2") + " shrink-0 rounded-full " + stateColors[state].dot} />;
}

// A record's number, quiet beside its name. The name gives way first when space is short, never the number.
export function RecordId({ children }: { children: string }) {
  return <span className="shrink-0 font-mono text-xs font-normal whitespace-nowrap text-muted-foreground">{children}</span>;
}

export function SectionHeading({ title, note, level: Level = "h3" }: { title: ReactNode; note?: ReactNode; level?: "h3" | "h4" }) {
  if (note == null) return <Level className={eyebrow}>{title}</Level>;
  return <div className="flex items-center justify-between gap-2">
    <Level className={eyebrow}>{title}</Level>
    <div className="min-w-0 text-end">{note}</div>
  </div>;
}
