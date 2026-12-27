import { isProposal, type Proposal } from "./proposal.ts";

// Splits a past reply around the one plain choice block it told, verbatim, so
// before + question + after === text. Anything uncertain returns undefined.

const THEN_HEADS = ["consequence", "✅ you get"];
const CATCH_HEADS = ["catch", "⚠️ the catch", "⚠ the catch"];
const NO_PICK = ["There's no recommended option. ", "There’s no recommended option. "];

function cells(line: string | undefined) {
  if (!line || line.length < 2 || !line.startsWith("|") || !line.endsWith("|")) return;
  return line.slice(1, -1).split("|").map(cell => cell.replace(/^[ \t]+|[ \t]+$/g, ""));
}

function count(text: string, part: string) {
  let found = 0;
  for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + 1)) found++;
  return found;
}

// Lines before the block must leave no fence or HTML block open. Fence-like
// lines indented past three spaces are ambiguous here, so they refuse.
function plainContext(lines: string[]) {
  let fence: { char: string; size: number } | undefined;
  for (const line of lines) {
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.size) fence = undefined;
      continue;
    }
    if (/^[ \t]{4,}(?:`{3,}|~{3,})/.test(line) || /^ {0,3}<[a-zA-Z/!?]/.test(line)) return false;
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (open) {
      if (open[1]![0] === "`" && open[2]!.includes("`")) continue;
      fence = { char: open[1]![0]!, size: open[1]!.length };
    }
  }
  return !fence;
}

function detailMatches(line: string, p: Proposal) {
  if (line === p.because) return true;
  const lead = line.endsWith(p.because) ? line.slice(0, line.length - p.because.length) : undefined;
  if (lead === undefined) return false;
  if (lead === (p.blocking ? "Blocking. " : "Optional. ")) return true;
  return p.pick === null && NO_PICK.includes(lead);
}

export function answeredText(text: string, p: Proposal): { before: string; question: string; after: string } | undefined {
  if (typeof text !== "string" || !isProposal(p) || text.includes("\r")) return;
  const fields = [p.ask, p.because, ...p.options.flatMap(o => [o.type, o.option, o.then, o.catch ?? ""])];
  if (fields.some(field => /[|\n]/.test(field)) || p.ask.includes("*") ||
      p.options.some(o => o.option.endsWith("(recommended)"))) return;

  // Claude often bolds the question. Codex can put the exact bare question
  // above the table and leave the explanation in the original tool call.
  // Either way there must be only one occurrence, including mixed formats.
  if (count(text, p.ask) !== 1) return;
  const bold = "**" + p.ask + "**";
  const askLine = text.includes(bold) ? bold : p.ask;
  const start = text.indexOf(askLine);
  if (start !== 0 && !text.slice(0, start).endsWith("\n\n")) return;
  const before = text.slice(0, start);
  if (!plainContext(before.split("\n"))) return;

  const lines = text.slice(start).split("\n");
  if (lines[0] !== askLine || lines[1] !== "") return;
  const tableAt = detailMatches(lines[2] ?? "", p) && lines[3] === "" ? 4 : 2;
  const head = cells(lines[tableAt]);
  if (!head || (head.length !== 3 && head.length !== 4) || head[0] !== "type" || head[1] !== "option" ||
      !THEN_HEADS.includes(head[2]!) || (head.length === 4 && !CATCH_HEADS.includes(head[3]!)) ||
      (head.length === 3 && p.options.some(o => o.catch))) return;
  const rule = cells(lines[tableAt + 1]);
  if (!rule || rule.length !== head.length || rule.some(cell => !/^:?-+:?$/.test(cell))) return;

  for (const [index, o] of p.options.entries()) {
    const row = cells(lines[tableAt + 2 + index]);
    const picked = o.type === p.pick;
    if (!row || row.length !== head.length || row[0] !== o.type ||
        (row[1] !== o.option && !(picked && row[1] === o.option + " (recommended)")) ||
        row[2] !== o.then || (head.length === 4 && row[3] !== (o.catch ?? ""))) return;
  }
  // A following non-blank line would join the table as another row.
  const end = tableAt + 2 + p.options.length;
  if (end < lines.length && lines[end] !== "") return;

  const question = lines.slice(0, end).join("\n");
  const table = lines.slice(tableAt, end).join("\n");
  if (count(text, table) !== 1) return;
  const after = text.slice(start + question.length);
  return { before, question, after };
}
