import { ArrowUpRight, ChevronRight, SlidersHorizontal } from "lucide-react";
import type { Panel } from "./desktop";
import { rememberPanelFold } from "./folds";
import { Tooltip } from "./HoverCard";
import { sky } from "./palette";
import type { Locate } from "./paneContext";
import { useBoardPage } from "./RecordLink";
import { stateColors } from "./stateColors";
import { muted, pressable, tiny } from "./styles";

const groups = { main: "The thread", agent: "Agents", dispatch: "Briefs", pointers: "Pointers" };
const levels = { "built-in": "Built in", default: "Everywhere", project: "Project", workstream: "Workstream", track: "This track" };

// The settings the board gives this track, where each is set, and the page that changes them.
export function SharedSettings({ panel, locate, scope }: { panel: Panel; locate: Locate | undefined; scope: string | undefined }) {
  const page = useBoardPage(locate);
  const rows = panel.sharedSettings;
  if (!rows?.length && !page.open) return null;
  const own = rows?.filter(row => row.level === "track").length ?? 0;
  const link = pressable + " inline-flex min-h-7 items-center gap-1 px-1.5 font-medium";
  return <details ref={rememberPanelFold(scope, "shared")} data-askerdo-shared="" className="group/shared text-xs">
    <summary className={pressable + " flex min-h-9 cursor-pointer list-none items-center gap-2 px-1.5 [&::-webkit-details-marker]:hidden"}>
      <SlidersHorizontal aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="font-medium">Settings for this track</span>
      <span className={"ms-auto text-xs " + muted}>{own ? own + " set here" : rows?.length ? "All shared" : ""}</span>
      <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground group-open/shared:rotate-90" />
    </summary>
    <div className="space-y-3 px-1.5 pt-1 pb-2">
      {(Object.keys(groups) as (keyof typeof groups)[]).map(group => {
        const list = rows?.filter(row => row.key.startsWith(group + ".")) ?? [];
        return list.length > 0 && <section key={group}>
          <h5 className={tiny + " " + muted}>{groups[group]}</h5>
          <dl>{list.map(row => <div key={row.key} data-setting={row.key} className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-foreground/8 py-1.5 last:border-0">
            <dt className="min-w-0 wrap-anywhere">{row.label}</dt>
            <dd className="ms-auto flex min-w-0 flex-wrap items-baseline justify-end gap-x-2 text-end"><span className="font-medium tabular-nums">{row.shown}</span>
              <Tooltip text={row.level === "track" ? "Set for this track only" : row.level === "built-in" ? "AskerDo's own default. Nobody has changed it." : "Comes from: " + levels[row.level] + ". A setting on this track would win."}>
                <span tabIndex={0} className={"rounded text-xs focus-visible:outline-2 " + (row.level === "track" ? sky.ink : muted)}>{levels[row.level]}</span></Tooltip></dd>
          </div>)}</dl>
        </section>;
      })}
      {page.open && <div className="flex flex-wrap items-center gap-1">
        <button type="button" className={link} onClick={() => void page.open!({ path: "/settings/map?focus=" + panel.track.id })}>
          {page.state === "opening" ? "Opening" : "Change them on the board"}<ArrowUpRight aria-hidden="true" className="size-3.5" /></button>
        <span role="status" className={stateColors.needsYou.ink}>{page.state === "failed" && "The board did not answer. Press again to retry."}</span>
      </div>}
    </div>
  </details>;
}
