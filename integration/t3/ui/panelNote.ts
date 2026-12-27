import { checkpointHandoff } from "./chatCheckpoints.ts";
import type { HandoffNote, Panel } from "./desktop";
import type { HandoffSource } from "./paneContext";

// The board needs a reason and a next step. These two say nothing, so lib/t3-switch.mjs leaves them out of what a thread is told.
export const parkedHere = "Set aside from the panel, with no reason written.";
const line = (text: string | undefined) => !!text?.trim() && text.length <= 400 && !text.includes("\n");

// The notes a one-press hand off or park offers, best words first: what the thread wrote in its latest turn, then only what
// the board itself says. The last always passes the note's own rules.
export function panelNotes({ track }: Panel, drafting: HandoffSource | undefined): HandoffNote[] {
  const hand = track.inHand ?? [], first = hand[0] ?? track.ready[0];
  const said = (named: boolean) => {
    const of = (task: { id: string; name: string }) => named ? task.id + " " + task.name : task.id;
    return { state: track.done + " of " + track.total + " tasks done." + (hand.length ? " Being worked on: " + hand.slice(0, 5).map(of).join(", ") + "." : ""),
      focus: !first ? "Decide what comes next on " + track.id + "." : (hand[0] ? "Go on with " : "Start ") + of(first) + "." };
  };
  const notes: HandoffNote[] = [];
  const entry = drafting?.checkpoint;
  const written = entry && !entry.interrupted && entry.turn === drafting.turn ? checkpointHandoff(entry.note, true) : undefined;
  if (written && typeof written !== "string" && line(written.state) && line(written.focus))
    notes.push({ state: written.state, focus: written.focus, ...(written.context && { whereWeWere: written.context }) });
  // A task's name can hold what a note may not, so the numbers alone come last.
  const named = said(true);
  return [...notes, ...(line(named.state) && line(named.focus) ? [named] : []), said(false)];
}
