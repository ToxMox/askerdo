import { Activity, CircleDot, Gavel, MessageCircleQuestion, Route } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ActivityRow } from "./desktop";
import { usePanel } from "./panelContext";
import { PickList } from "./PickList";
import { RecordNumber } from "./RecordLink";
import { find, kinds, searchable, type FoundKind } from "./search";
import { muted, pressable } from "./styles";

const icons: Record<FoundKind, typeof Route> = { Tasks: CircleDot, Questions: MessageCircleQuestion, Tracks: Route, Decisions: Gavel, Activity };

// Finds any record already loaded, and reads the board's history once the user starts typing.
export function PanelSearch() {
  const { board, project, questions, go, sample } = usePanel();
  const [query, type] = useState("");
  const [wider, setWider] = useState<ActivityRow[] | "loading" | "failed">();
  const read = sample ? undefined : board ? board.readActivity : project?.client.activity;
  const typed = !!query.trim();
  const latest = useRef(read);
  latest.current = read;
  const [attempt, retry] = useState(0);
  // Only the scope goes to the helper. The words stay on this device.
  useEffect(() => {
    if (!typed || !latest.current) return;
    let live = true;
    setWider(value => Array.isArray(value) ? value : "loading");
    void (async () => latest.current?.("all"))().then(rows => { if (live && rows) setWider(rows); }, () => { if (live) setWider("failed"); });
    return () => { live = false; };
  }, [typed, attempt]);
  const history = [...board?.panel.track.activity ?? [], ...Array.isArray(wider) ? wider : []];
  const found = find(searchable(board?.panel, project?.page, history, questions?.desk), query);
  // The best match decides which group leads.
  const order = [...new Set(found.map(row => row.kind))];
  const rows = order.flatMap(kind => found.filter(row => row.kind === kind)).map(row => {
    const Icon = icons[row.kind];
    return { ...row, group: row.kind, note: <span className="flex min-w-0 items-baseline"><span className="min-w-0 truncate">{row.note}</span>
        {row.id && <>{row.note && <span className="shrink-0 whitespace-pre"> · </span>}<RecordNumber within id={row.id} tabIndex={-1} /></>}</span>,
      lead: <Icon aria-hidden="true" className={"size-3.5 shrink-0 " + muted} /> };
  });
  return <div className="flex min-h-0 flex-1 flex-col">
    <PickList label="Search AskerDo" placeholder="Find anything by name" query={query} type={type} rows={rows}
      pick={({ to: { view, ...rest } }) => go(view, rest)} className="flex-1"
      empty={!typed ? <span className="flex flex-wrap gap-1.5">{kinds.map(kind => {
        const Icon = icons[kind];
        return <span key={kind} className="inline-flex items-center gap-1.5 pe-2"><Icon aria-hidden="true" className="size-3.5" />{kind}</span>;
      })}</span> : wider === "loading" ? "Searching" : "Nothing matches “" + query.trim() + "”."} />
    <p role="status" className={"flex shrink-0 items-center gap-2 border-t border-border px-3 py-1.5 text-xs " + muted}>
      {wider === "failed" ? <>The board's history could not be read.
        <button type="button" className={pressable + " px-1 underline"} onClick={() => retry(n => n + 1)}>Try again</button></> :
        typed ? (wider === "loading" ? "Reading the board's history" : rows.length + (rows.length === 1 ? " result" : " results")) :
          "Arrow keys move, Enter opens"}
    </p>
  </div>;
}
