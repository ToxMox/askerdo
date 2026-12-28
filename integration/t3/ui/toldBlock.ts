// Where a reply tells a question, so its card can take the place of the block.
// Only lines in the shape the board's own telling has are read. Prose that
// names a question stays prose, and so does anything inside a code fence.
export type ToldBlock = { id: string; from: number; to: number };

const HEAD = /^\s{0,3}(?:#{1,6}\s+)?(?:\*\*)?\s*❓\s*(?:\*\*)?\s*(Q[1-9]\d{0,8})\b/u;
const CELL = /^\s*\|\s*(?:\*\*|`)?Q?([1-9]\d{0,8})\s?[a-z]\b/;
// The answers as a list, each with its token first, and the plain line after them (server/ask-shape.mjs LAST_LINE).
const ITEM = /^\s{0,3}[-*+]\s+(?:\*\*|`)?Q?([1-9]\d{0,8})[a-z]\b/;
const LAST = /^(?:Work stops until you answer|What waits: |To undo it: |It cannot be taken back|T-\d+\b.* waits? for your answer)/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const plain = (line: string) => line.replace(/[*_`#>|]/g, "").trim();

export function toldBlocks(text: string): ToldBlock[] {
  if (!text.includes("❓") || text.length > 200_000) return [];
  const lines = text.split("\n"), found: ToldBlock[] = [];
  const starts: number[] = [];
  let at = 0;
  for (const line of lines) { starts.push(at); at += line.length + 1; }
  const end = (line: number) => Math.min(text.length, starts[line]! + lines[line]!.length);
  let fence = "";
  for (let i = 0; i < lines.length; i++) {
    const mark = FENCE.exec(lines[i]!)?.[1];
    if (mark) { fence = fence ? (mark[0] === fence[0] && mark.length >= fence.length ? "" : fence) : mark; continue; }
    const id = !fence && HEAD.exec(lines[i]!)?.[1];
    if (!id) continue;
    let table = -1, list = false, stop = i + 1;
    for (; stop < lines.length && stop - i < 80; stop++) {
      const line = lines[stop]!;
      if (HEAD.test(line) || FENCE.test(line) || /^\s*(?:---+|#{1,6}\s)/.test(line)) break;
      if (CELL.exec(line)?.[1] === id.slice(1)) table = stop;
      else if (ITEM.exec(line)?.[1] === id.slice(1)) { table = stop; list = true; }
      else if (list && !line.trim()) continue;
      else if (list && /^\s{2,}\S/.test(line)) table = stop;
      else if (list && LAST.test(line)) { table = stop; break; }
      else if (table >= 0 && !line.trim().startsWith("|")) break;
    }
    let last = table;
    // With no answers, the block is its bold lines and lists, and the ask right under the header.
    if (last < 0) {
      last = i;
      let first = true;
      for (let n = i + 1; n < stop; n++) {
        const line = lines[n]!;
        if (!line.trim()) continue;
        const own = first || /^\s*(?:\*\*|✅|⚠️|[-*]\s|\d+[.)]\s)/u.test(line) || LAST.test(line) || (n === last + 1 && !!plain(line));
        if (!own) break;
        first = false;
        last = n;
      }
    }
    found.push({ id, from: starts[i]!, to: end(last) });
    i = last;
  }
  return found;
}
