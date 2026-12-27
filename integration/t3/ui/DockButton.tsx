import { HoverCard } from "./HoverCard";
import { Mark } from "./Mark";
import { sky } from "./palette";
import { fullness } from "./ContextCards";
import type { Context } from "./session";
import { DockCard } from "./SessionCards";
import { pressable } from "./styles";
import type { WorkspaceDock } from "./useDock";
import type { Connection } from "./view";

export function DockButton({ dock, count = 0, blocking = 0, context, board, connection }: {
  connection?: Connection | undefined;
  dock: WorkspaceDock; count?: number; blocking?: number; context?: Context | null; compacting?: boolean; board?: unknown;
}) {
  const { pct: usage } = fullness(context);
  return (
    <HoverCard card={<DockCard open={dock.open} connection={connection} count={count} blocking={blocking} board={!!board} sample={!!dock.sample && !board}
      summary={usage !== null ? usage + "% full" : undefined} />}>
      <button ref={dock.trigger} type="button" aria-label="AskerDo workspace and activity" aria-expanded={dock.open}
        aria-controls={dock.open ? dock.id : undefined} onClick={dock.toggle}
        className={pressable + " relative me-1 inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 px-1.5 aria-expanded:bg-[#8720ff]/20 [-webkit-app-region:no-drag]"}>
        <Mark count={count} blocking={blocking} />
        {usage !== null && <span className="absolute inset-x-1 bottom-0 h-[2px] overflow-hidden rounded-full bg-foreground/10">
          <span className={"block h-full " + sky.fill} style={{ width: usage + "%" }} />
        </span>}
        {!!count && <span className={"min-w-3.5 rounded-full px-1 text-xs font-bold tabular-nums " +
          (blocking ? "bg-amber-400 text-black" : "bg-[#7521e4] text-white")}>{count}</span>}
      </button>
    </HoverCard>
  );
}
