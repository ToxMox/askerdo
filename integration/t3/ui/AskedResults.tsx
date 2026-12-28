import { Gavel, Lightbulb, NotebookPen, RefreshCw, TriangleAlert, Undo2 } from "lucide-react";
import { useState } from "react";
import { savedKey } from "./asked";
import { DeskAway, WriteButton } from "./Away";
import { HoverCard } from "./HoverCard";
import { amber, touch, violet } from "./palette";
import type { Desk } from "./questionDesk";
import { RecordNumber } from "./RecordLink";
import { savedNow } from "./standing";
import type { SavedRow } from "./thread";
import { chatText, focusRing, muted, pressable, rule } from "./styles";

const quiet = pressable + " inline-flex h-7 shrink-0 items-center gap-1.5 px-2 text-[length:var(--ask-small,0.75rem)] font-medium text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-50";
const kinds = {
  decision: { glyph: Gavel, saved: "Decision saved: ", about: "A decision on your board. Every thread on this work follows it. To reword it, tell this thread." },
  fact: { glyph: Lightbulb, saved: "Fact saved: ", about: "Something about this project that later threads read. To correct it, tell this thread." },
  note: { glyph: NotebookPen, saved: "Note saved: ", about: "A line in the record's journal." },
} as const;

// One thing this thread saved, with the way to take it back. The board says whether it still stands.
export const SavedLine = (props: { desk: Desk; row: SavedRow; plain?: boolean }) => <DeskAway away={props.desk.away}><Saved {...props} /></DeskAway>;
function Saved({ desk, row, plain = false }: { desk: Desk; row: SavedRow; plain?: boolean }) {
  // The line says it at once. The board's next answer says the same.
  const [busy, set] = useState(false), [undone, took] = useState(false);
  const [problem, setProblem] = useState(""), [unsure, doubt] = useState(false);
  const { glyph: Glyph, saved, about } = kinds[row.kind], gone = undone || row.state !== "saved", replaced = !undone && row.state === "replaced";
  async function undo() {
    if (busy || gone || !desk.client) return;
    set(true);
    setProblem("");
    try {
      const reply = await desk.client.withdraw(row.id, row.kind === "note" ? row.when : undefined);
      if (reply.status === "saved") took(true);
      else setProblem(reply.status === "refused" ? reply.why : "It changed first. Check it on the board.");
    } catch { await check(); }
    set(false);
  }
  // The reply was lost, so the board says whether the press reached it.
  async function check() {
    const state = desk.client && await savedNow(desk.client, row);
    doubt(!state);
    if (state && state !== "saved") { took(state === "undone"); setProblem(""); }
    else setProblem(state ? "It did not reach the board, so nothing changed. Try again." : "The board cannot be read now, so nobody knows yet whether it was undone.");
  }
  return <div data-askerdo-saved={row.id} data-askerdo-saved-state={gone ? replaced ? "replaced" : "undone" : "saved"} onClick={event => event.stopPropagation()}
    className={"min-w-0 space-y-1 text-[length:var(--ask-body,0.8125rem)] leading-5 wrap-anywhere text-foreground " + touch + (plain ? " px-1.5 py-1.5" : " rounded-lg border border-border bg-card px-2.5 py-1.5")}>
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
      <Glyph aria-hidden="true" className={"size-3.5 shrink-0 " + (gone ? muted : violet)} />
      <HoverCard card={<div className="space-y-2 p-3.5">
        {row.text ? <p className="max-h-72 overflow-y-auto whitespace-pre-wrap wrap-anywhere"><bdi>{row.text}</bdi></p> :
          <p className="text-[length:var(--ask-body,0.8125rem)] font-semibold"><bdi>{row.title}</bdi></p>}
        {row.words && <div className={rule}><p className={muted}>Your words</p><p className="whitespace-pre-wrap"><bdi>{row.words}</bdi></p></div>}
        <p className={muted}>{replaced ? "A later one replaced it." : gone ? "Taken back. No thread works by it now." : about}</p>
      </div>}>
        <p tabIndex={0} className={"min-w-40 flex-1 rounded " + focusRing}><span className={muted}>{replaced ? "Replaced: " : gone ? "Undone: " : saved}</span>
          {gone ? <s className={muted}><bdi>{row.title}</bdi></s> : <bdi className="font-medium">{row.title}</bdi>}{" "}
          <RecordNumber id={row.id} look={"text-[length:var(--ask-note,0.75rem)] " + muted} /></p>
      </HoverCard>
      {!gone && desk.client && <WriteButton disabled={busy} aria-label={"Undo " + row.title} className={quiet} onClick={() => void undo()}><Undo2 aria-hidden="true" className="size-3.5" />Undo</WriteButton>}
    </div>
    {problem && <p role="alert" className={"flex items-start gap-1.5 text-[length:var(--ask-small,0.75rem)] " + amber}><TriangleAlert aria-hidden="true" className="mt-0.5 size-3 shrink-0" /><span>{problem}{" "}
      {unsure && <button type="button" data-askerdo-check="" className={quiet + " text-foreground"} onClick={() => void check()}><RefreshCw aria-hidden="true" className="size-3.5" />Read again</button>}</span></p>}
  </div>;
}

// What one reply saved, under that reply.
export function AskedHere({ desk, id }: { desk: Desk; id: string }) {
  const here = desk.askedAt?.get(id), rows = desk.asked?.filter(row => here?.includes(savedKey(row))) ?? [];
  return rows.length ? <div className={chatText + "my-3 max-w-3xl space-y-2"}>{rows.map(row => <SavedLine key={savedKey(row)} desk={desk} row={row} />)}</div> : null;
}
