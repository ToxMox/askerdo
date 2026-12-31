// What a typed `/askerdo ...` means in T3. Pure: useCommands.ts acts on it.
import type { View } from "./panelContext";

export type TypedPick = { id: string; pick: string; note: string; typed: string };
export type Command =
  | { do: "view"; view: View; record?: string }
  | { do: "help" } | { do: "board" } | { do: "settings" }
  | { do: "answer"; answers: TypedPick[] }
  | { do: "pickup"; id: string; words: string }
  | { do: "finish"; track?: string | undefined; outcome: string }
  // Words this thread gets as one message, because only it can do the work.
  // holds: the track the words are about, or true for whichever one this thread has.
  | { do: "ask"; holds: string | boolean; text: (track: string) => string }
  | { do: "refuse"; why: string };

type Row = { name: string; description: string };
export const commandRows: readonly Row[] = [
  { name: "askerdo", description: "Open AskerDo, or answer: 106b, a note" },
  { name: "askerdo questions", description: "Open the questions" },
  { name: "askerdo track", description: "Open the tracks, or one track: TR-12" },
  { name: "askerdo track pickup", description: "Pick up a track in this thread: TR-12" },
  { name: "askerdo track finish", description: "Finish this thread's track, with how it ended" },
  { name: "askerdo track capture", description: "Keep an idea for later" },
  { name: "askerdo handoff", description: "Have this thread write its handoff" },
  { name: "askerdo park", description: "Have this thread park its track, with the reason" },
  { name: "askerdo activity", description: "Open what changed in this project" },
  { name: "askerdo board", description: "Open the board in your browser" },
  { name: "askerdo settings", description: "Open the settings page on the board" },
  { name: "askerdo help", description: "Open the help page" },
];
// The provider's own /askerdo starts a turn, so these rows take its place. The longer
// rows wait until the user types toward them, to keep the plain menu short.
export function commandMenu<T extends { name: string }>(commands: readonly T[], query: string | undefined): (T | Row)[] {
  const rows = /^\/*as/i.test(query?.trim() ?? "") ? commandRows : commandRows.slice(0, 1);
  return [...commands.filter(command => command.name.toLowerCase() !== "askerdo"), ...rows];
}

export const exists = "Try 106b to answer, or questions, track, activity, handoff, park, resume, board, settings or help.";
const refuse = (why: string): Command => ({ do: "refuse", why });
const alone = (rest: string, command: Command, verb: string): Command => rest ? refuse("/askerdo " + verb + " takes nothing after it. Remove the extra words.") : command;
const unquote = (text: string) => /^"([^"]*)"$|^“([^”]*)”$/.exec(text)?.slice(1).find(part => part !== undefined)?.trim() ?? text;
// Quoted lines read as the user's own material, so a word in them never cancels the request above them.
const quoted = (text: string) => text.trim().split(/\r?\n/).map(line => "> " + line).join("\n");
const track = (word: string) => /^TR-[1-9]\d{0,8}$/i.test(word) ? word.toUpperCase() : undefined;

const FIRST = /^Q?([1-9]\d{0,8})\s*([a-z])(?=[\s,;.:]|$)/i;
const LATER = /"[^"]*"|“[^”]*”|(?<=[\s,;])Q?([1-9]\d{0,8})\s*([a-z])(?=[\s,;.:]|$)/g;
const JOINED = /^(?:(?:and|&|\+|plus|then)[\s,;]*)*$/i;

// 106b, 106 b or Q106b, then a note, then maybe more answers. Quoted text is always the note.
function answers(text: string): Command {
  const first = FIRST.exec(text);
  if (!first) return refuse("Write the question number and the letter together, like 106b, then your note.");
  const found = [{ id: "Q" + first[1], pick: first[2]!.toLowerCase(), at: 0, from: first[0].length, to: text.length }];
  for (const match of text.slice(first[0].length).matchAll(LATER)) {
    if (!match[1]) continue;
    const at = first[0].length + match.index, last = found.at(-1)!;
    const between = text.slice(last.from, at);
    // "same as 107a" names an answer and gives none. The board keeps what is saved, so ask.
    if (!/[,;.:\n"”]\s*$|(?:^|[\s,;])(?:and|&|\+|plus|then)\s*$/i.test(between) && between.trim()) {
      // "3 a week" is a note.
      if (/\s/.test(match[0])) continue;
      return refuse("Is " + match[0].trim() + " an answer too? Put a comma before it. If it is part of the note, put the note in quotes.");
    }
    last.to = at;
    found.push({ id: "Q" + match[1], pick: match[2]!.toLowerCase(), at, from: at + match[0].length, to: text.length });
  }
  if (new Set(found.map(row => row.id)).size < found.length) return refuse("The same question is in there twice. Keep one answer for it.");
  return { do: "answer", answers: found.map((row, i) => {
    const said = text.slice(row.from, row.to).replace(/^[\s,;:.]+|[\s,;]+$/g, ""), more = i < found.length - 1;
    const joined = (part: string) => part.replace(/[\s,;]+$/, "").replace(more ? /[\s,;]+(?:and|&|\+|plus|then)$/i : /$^/, "");
    const note = joined(said);
    return { id: row.id, pick: row.pick, note: more && JOINED.test(note) ? "" : unquote(note), typed: joined(text.slice(row.at, row.to)) };
  }) };
}

function pickup(rest: string, verb: string): Command {
  const [word = "", ...more] = rest.split(/\s+/), id = track(word) ?? (/^WS-[1-9]\d{0,8}$/i.test(word) ? word.toUpperCase() : undefined);
  if (!word) return { do: "view", view: "Tracks" };
  if (!id) return refuse("Which track? Write it like /askerdo " + verb + " TR-12.");
  if (more.length === 1 && more[0] === "--read-only" && track(word)) return { do: "view", view: "Tracks", record: id };
  if (more.some(part => part.startsWith("--"))) return refuse("T3 takes no " + more.find(part => part.startsWith("--")) + ". Open " + id + " in Tracks to see what you can do with it.");
  return { do: "pickup", id, words: unquote(rest.slice(word.length).trim()) };
}

const park = (rest: string): Command => {
  const [word = ""] = rest.split(/\s+/), id = track(word), reason = unquote((id ? rest.slice(word.length) : rest).trim());
  return { do: "ask", holds: id ?? true, text: held => "Park " + held + "." + (reason ? " My reason:\n" + quoted(reason) : "") };
};

function onTrack(rest: string): Command {
  const [word = ""] = rest.split(/\s+/), after = rest.slice(word.length).trim(), id = track(word);
  if (id) return alone(after, { do: "view", view: "Tracks", record: id }, "track " + id);
  switch (word.toLowerCase()) {
    case "": case "pane": return alone(after, { do: "view", view: "Tracks" }, "track");
    case "pickup": case "resume": return pickup(after, "track pickup");
    case "park": return park(after);
    case "finish": {
      const [named = ""] = after.split(/\s+/), own = track(named);
      return { do: "finish", track: own, outcome: unquote((own ? after.slice(named.length) : after).trim()) };
    }
    case "capture": {
      const idea = unquote(after.replace(/^inbox(?:\s+|$)/i, "").trim());
      return idea ? { do: "ask", holds: false, text: () => "Keep this idea for later:\n" + quoted(idea) } : refuse("Write the idea after it, like /askerdo track capture Try a darker header.");
    }
    case "splinter": return after ? { do: "ask", holds: true, text: held => "Split off a side track from " + held + " for this:\n" + quoted(unquote(after)) } :
      refuse("Write what the side track is for, like /askerdo track splinter Fix the export.");
    case "new": {
      const named = /^(WS-[1-9]\d{0,8})\s+(\S[\s\S]*)$/i.exec(after);
      return named ? { do: "ask", holds: false, text: () => "Start a new track in " + named[1]!.toUpperCase() + " with this name:\n" + quoted(unquote(named[2]!)) } :
        refuse("Write the workstream and a name, like /askerdo track new WS-3 Import page.");
    }
    default: return refuse("There is no track " + word + ". Try a number like TR-12, or pickup, park, finish, splinter, capture or new.");
  }
}

// Undefined when the message is not one of ours, so it goes out as it is.
export function readCommand(prompt: string): Command | undefined {
  const typed = /^\s*\/askerdo(?=\s|$)([\s\S]*)$/i.exec(prompt);
  if (!typed) return;
  const text = typed[1]!.trim(), [word = ""] = text.split(/\s+/), verb = word.toLowerCase(), rest = text.slice(word.length).trim();
  if (/^Q?\d/i.test(word)) return answers(text);
  switch (verb) {
    case "": return { do: "view", view: "Now" };
    case "home": case "now": return alone(rest, { do: "view", view: "Now" }, verb);
    case "questions": return alone(rest, { do: "view", view: "Questions" }, verb);
    case "activity": return alone(rest, { do: "view", view: "Activity" }, verb);
    case "tracks": case "pane": return alone(rest, { do: "view", view: "Tracks" }, verb);
    case "track": return onTrack(rest);
    case "help": case "guide": return alone(rest, { do: "help" }, verb);
    case "board": return alone(rest, { do: "board" }, verb);
    case "settings": return alone(rest, { do: "settings" }, verb);
    case "resume": case "pickup": return pickup(rest, verb);
    case "handoff": return alone(rest, { do: "ask", holds: true, text: held => "Hand off " + held + "." }, verb);
    case "park": return park(rest);
    case "guard": return refuse("The agent guard belongs to Claude Code. In T3, Now shows how full each agent is.");
    case "proc": return refuse("Procedure cards are on the board. Type /askerdo board to open it.");
    case "withdraw": case "fix": case "scrub": case "keep": case "allow": case "unscrub":
      return refuse("Decide on a record from its page on the board. Type /askerdo board to open it.");
    case "thread": return refuse("Work moves between threads as a track. Type /askerdo track to see them.");
  }
  if (/^L\d/i.test(word)) return refuse("L numbers belong to one Claude session. Answer it in that session.");
  return refuse("There is no /askerdo " + (word.length > 30 ? word.slice(0, 30) + "..." : word) + ". " + exists);
}
// A new thread has nothing to run a command in yet, so what only asks the thread for something goes out as its first message.
export function firstMessage(command: Command): string | undefined {
  if (command.do === "ask" && !command.holds) return command.text("");
  if (command.do !== "pickup") return;
  return (command.id.startsWith("WS-") ? "Pick up the track of " + command.id + " that is ready" : "Pick up " + command.id) + " in this thread." + (command.words ? "\n\n" + command.words : "");
}
// The answers that were not saved, as the user typed them, to leave in the message box.
export const remaining = (left: readonly TypedPick[]) => "/askerdo " + left.map(row => row.typed).join(", ");
