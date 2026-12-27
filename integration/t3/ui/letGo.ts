import type { LetGoResult } from "./paneContext";
import type { PanelData } from "./panelContext";
import { panelNotes, parkedHere } from "./panelNote";

type Board = NonNullable<PanelData["board"]>;
// Whether this thread can hand its track off or park it from here.
export const mayLetGo = ({ handoffTrack, panel }: Board) => !!(handoffTrack && panel.answerHere && panel.answerScope);

// The one press that lets a track go, for every button that does it. It writes the note from what is known.
export async function letTrackGo(kind: "handoff" | "park", board: Board): Promise<LetGoResult> {
  let result: LetGoResult = { status: "refused" };
  for (const note of panelNotes(board.panel, board.handoffDraft)) {
    result = await board.handoffTrack!({ ...note, ...(kind === "park" && { parkReason: parkedHere }) });
    if (result.status !== "refused") break;
  }
  return result;
}
