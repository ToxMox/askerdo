import { ArrowLeft } from "lucide-react";
import type { KeyboardEvent, Ref } from "react";
import { Tooltip } from "./HoverCard";
import { sky } from "./palette";
import { views, type View } from "./panelContext";
import { muted, pressable } from "./styles";

export type TabNote = { n: number; hint: string; tone?: "running" | "needsYou" | undefined };

// The panel's one row of tabs. Arrows, Home and End move along it.
export function ViewTabs({ id, view, change, notes = {} }: {
  id: string; view: View; change: (view: View) => void; notes?: Partial<Record<View, TabNote>>;
}) {
  function move(event: KeyboardEvent<HTMLButtonElement>, at: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = views[{ ArrowLeft: (at + views.length - 1) % views.length, ArrowRight: (at + 1) % views.length,
      Home: 0, End: views.length - 1 }[event.key] ?? -1];
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    change(next);
    event.currentTarget.ownerDocument.getElementById(id + next + "-tab")?.focus({ preventScroll: true });
  }
  return <div role="tablist" aria-label="AskerDo views" className="flex shrink-0 border-b border-border px-2">
    {views.map((name, at) => {
      const note = notes[name], on = view === name;
      return <Tooltip key={name} text={note?.hint ?? ""} disabled={!note?.hint}>
        <button type="button" id={id + name + "-tab"} role="tab" aria-selected={on} aria-controls={id + name} tabIndex={on ? 0 : -1}
          aria-label={name} aria-description={note?.n ? note.hint : undefined} onClick={() => change(name)} onKeyDown={event => move(event, at)}
          className={"relative inline-flex h-9 min-w-0 flex-auto items-center justify-center gap-1.5 rounded-t-md px-1.5 text-xs font-medium hover:bg-foreground/5 " +
            "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:h-11 " +
            (on ? "text-foreground after:absolute after:inset-x-1.5 after:-bottom-px after:h-0.5 after:rounded-full after:bg-[#7521e4] dark:after:bg-[#bc82ff]" : muted)}>
          <span className="truncate">{name}</span>
          {!!note?.n && <span aria-hidden="true" className={"min-w-4 shrink-0 rounded-full px-1 text-center text-xs leading-4 font-semibold tabular-nums " +
            // Where all four do not fit, what waits for the user keeps its number.
            (name === "Questions" ? "" : "@max-[18rem]/workspace:hidden ") +
            (note.tone === "needsYou" ? "bg-[#ffb300] text-black" : note.tone === "running" ? sky.badge : "bg-foreground/8")}>{note.n}</span>}
        </button>
      </Tooltip>;
    })}
  </div>;
}

// A page over the tabs, with the way back to where the user was.
export function PageBar({ title, back, to, backRef }: { title: string; back: () => void; to: View; backRef: Ref<HTMLButtonElement> }) {
  return <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2 pointer-coarse:h-11">
    <button ref={backRef} type="button" aria-label={"Back to " + to} onClick={back} className={pressable + " inline-flex items-center gap-1.5 px-2 py-1 " + muted}>
      <ArrowLeft aria-hidden="true" className="size-3.5" />{to}</button>
    <h3 className="min-w-0 flex-1 truncate text-center font-semibold">{title}</h3>
    <span aria-hidden="true" className="invisible px-2">{to}</span>
  </div>;
}
