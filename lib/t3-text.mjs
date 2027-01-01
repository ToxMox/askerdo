/* What AskerDo tells a thread that runs in T3 Code. builder.js stays the source of the contract outside T3;
   this reads its output and swaps what T3 does not have. Pure: no fs, no environment, so the caller names the platform.
   The rendering claims are measured in docs/t3/display-capabilities.md. */
import { buildModSection, queueMode } from './builder.js';
import { COMMENT_STEPS } from '../integration/t3/answer-comments.mjs';
import { SHELL, T3_LAYOUT, inThread } from './mod-core.mjs';
import { wordsFor } from '../integration/t3/system-words.mjs';

const bullets = (list) => list.filter(Boolean).map((x) => '- ' + x).join('\n') + '\n';
const RUN = '`' + SHELL;

/* The contract's text where it describes the Claude app, each with what holds in T3. A source another
   setting leaves out is skipped; test/builder.test.mjs fails when the builder rewords one. */
const SWAPS = [
  [/^\*\*Surface\.\*\*.*$/m, '**Surface.** This thread runs in T3 Code. The AskerDo T3 sections beside these rules say what T3 draws and which AskerDo tools this thread has.'],
  ['The user reads in Normal transcript view: tool calls collapse', 'The user reads in T3: tool calls collapse'],
  ['has moved the go into the resume command, which the user fires on their own timetable', 'has moved the go into the handoff, which the user continues on their own timetable'],
  [/The close hands the user that command alone in a fenced copy block .*? which the resume prints\. /, 'The close says in one line that the handoff is ready and how the user continues it, as the T3 section describes. '],
  ['A handoff is written only when the user asks (`/askerdo handoff`, `/askerdo park`), and lands', 'A handoff is written only when the user asks, and lands'],
  ['its next arc staged and the resume command being the go, closes', 'its next arc staged and continuing it being the go, closes'],
  ['because there the resume block is the decision surface', 'because there the staged handoff is the decision surface'],
  ['a next arc staged by a handoff rides its resume command', 'a next arc staged by a handoff waits for the user to continue it'],
  ['The `▰▰▰▱▱` meter falls back to squat boxes here, and `├─` tree verticals do not join between lines, so keep any tree shallow.', 'The `▰▰▰▱▱` meter draws inline here, and a `├─` tree needs a fenced block.'],
  ['link the path so one click opens it in a pane, and leave', 'link the path, and leave'],
  ['because that is exactly what earns the desktop Run button (in the app\'s main window; a session opened in a separate window shows none).', 'because that is what earns T3\'s Run button, which shows once the reply has finished.'],
  [/Headings anchor sections .*? so there are two tiers\./, 'Headings anchor sections in wrap-ups and multi-topic replies (status updates stay headerless): `#`, `##` and `###` each have a size of their own here, so there are three tiers.'],
  ['; a table always spans the full pane, so two thin columns read as mostly whitespace.', '; a wide table scrolls sideways inside its box.'],
  ['a markdown link hides the URL and one click opens the file pane, or the Browser pane for HTML, PDF, image and video paths.', 'a markdown link shows its label alone.'],
  ['HTML tags never render, they print literally.', 'Of raw HTML, `<details>` works as a fold; use no other tag.'],
  ['On the desktop app the device is an inline visual widget (the visualize tools, whose design manual loads at call time), or a static figure written to disk and embedded with `![alt](path)`.', 'In T3 the device is a page drawn in the thread with T3\'s own `html_render` tool where it is offered.'],
  ['Without the visualize tools you are not on the desktop app: fall back to text devices', 'Without that tool, fall back to text devices'],
  [/^(\d+\. )[^\n]*AskUserQuestion dialog[^\n]*$/m, (_, n) => n + 'A question is asked in one place, the one the AskerDo T3 section names. T3\'s own question box stays closed.'],
  [/^(\d+\. )Interactive devices\..*$/m, (_, n) => n + 'Interactive devices. Live controls fit teaching and what-if exploration, on a page drawn with T3\'s `html_render` tool where it is offered. That page is for looking and trying, so a question is still asked as a question. Interaction must earn its place; when in doubt, plain text.'],
];
/* The hub's own: with the queue in files the names line and its rule hold in T3 as they are. */
const HUB_SWAPS = [
  ['Everything else outstanding lives in the question queue (next rule) and appears only on its names line.', 'Everything else outstanding lives in the question queue (next rule).'],
  ['an already-told question costs one pointer line beside the names line, never a re-tell. An awake non-blocking question another session asked rides the names line alone and never forces the hand, so the standing queue stays visible without turning every close into an ask.',
    'an already-told question costs one pointer line, never a re-tell. A non-blocking question another session asked never forces the hand.'],
  ['it may close a reply whose names line is not empty, because only the checks above raise the hand', 'it may close a reply while other questions wait, because only the checks above raise the hand'],
  [/, while the names line below carries the standing queue/, ''],
  [/^(\d+\. )The question queue\. Where the AskerDo mod runs.*$/m, (_, n) => n + 'The question queue. A question is asked inline exactly once (rule 2), with the `ask` tool. '
    + 'The AskerDo panel keeps the open ones, so a reply writes no list of them. '
    + 'Never say a question was saved unless a result says so. Before asking, look for a ruling already made: when an older doc and a later ruling disagree, the later ruling wins, applied with a one-line note, never put back to the user to confirm or re-justify. '
    + 'A settled choice is the target: a trade-off against it is raised as a detail to solve inside it, never as an option to reconsider. A question that reopens an answered one says so and what changed since. '
    + 'Silence, a dismissed card or a change of topic answers nothing. Never record an answer the user did not give.'],
  ['in prose, tables, footers, the names line and the text', 'in prose, tables, footers and the text'],
  ['the open-questions names line: count of unanswered questions in the queue', 'the line naming questions that wait for an answer'],
];
const HUB_RULE = 'The question queue. Where the AskerDo mod runs';

/* the swaps a contract's text gives nothing to: a reworded source, or a setting that is off */
export const unusedSwaps = (text) => [...SWAPS, ...HUB_SWAPS].map(([from]) => from)
  .filter((from) => !(typeof from === 'string' ? text.includes(from) : new RegExp(from.source, from.flags).test(text)));

export function forT3(text) {
  let out = String(text);
  for (const [from, to] of [...SWAPS, ...(out.includes(HUB_RULE) ? HUB_SWAPS : [])]) out = out.replaceAll(typeof from === 'string' ? from : new RegExp(from.source, from.flags + 'g'), typeof to === 'string' ? () => to : to);
  return inThread(out);
}

/* On a phone or a T3 without the panel the reply is the only word the user gets on it. */
const TWICE = 'The user may answer from two devices, and a typed answer never replaces one already saved. When this thread holds two answers to one question, run ' + RUN + ' show Q106` with its number, then name the one that stands and say if the other was not saved.';

/* What T3 draws, in place of the contract's two per-surface sections. */
export function t3SurfaceSection(o) {
  return '### In T3\n\nWhat T3 draws, measured. Where a line below and a numbered rule conflict, the line wins.\n\n' + bullets([
    '**The final message carries the load.** Anything load-bearing (an answer, a decision, a question, status) lives in or repeats in the text after the last tool call.',
    '**T3 joins lines.** ' + T3_LAYOUT,
    '**Three heading tiers.** `#`, `##` and `###` read apart by size.',
    '**Lists.** Nested bullets are safe to three levels. `- [x]` draws a real checkbox.',
    '**Tables** keep their alignment and scroll sideways when wide, on a phone too.',
    '**Links.** A web link and a file link both show their label. `owner/repo#123` stays plain text, so write the full URL when the link matters.',
    '**Run button.** A finished reply\'s `bash` and `powershell` fences get one when the project runs in its own checkout.',
    o.tasks && '**Meters and sparklines** draw inside a line.',
    '**Also safe:** strikethrough inside bold, footnotes, quotes nested two deep, `---` as a full rule, `diff` fences and a `<details>` fold.',
    '**Never send ANSI escapes.** They print as boxes and codes.',
  ]);
}

const kept = (section) => Object.fromEntries([...section.matchAll(/^- (\*\*(.+?)\.\*\* .*)$/gm)].map((m) => [m[2], m[1]]));
/* no band draws here, so a line naming open questions is never flagged */
const unflagged = (text) => text.replace('a names line or a remark about an empty set, ', '');

const INTRO = 'This thread runs in T3 Code with the AskerDo plugin loaded. Its hooks and tools work here and none of its drawing does: where a line below describes a card, a press, a band or a pane of the plugin, T3 does not draw it. Where these rules differ from the contract, these win.';
const DRAWN = '**What the user sees.** T3 draws a question on the board as a card in the thread, and the AskerDo panel beside it has the tabs Now, Questions, Tracks and Activity. On a phone, or in a T3 without the panel, the reply is all there is, so a reply that asks holds the whole question as `ask` hands it back.';
const linked = (other) => '**Agents on another ' + other + '.** Before sending work to a linked ' + other + ' with `delegate_task`, run ' + RUN + ' status --t3-rules --role <role> --tasks T-n --linked --machine <its environmentId>` and send exactly what it prints as the task. Where AskerDo is not on that ' + other + ', the command asks for `--checkout`, `--scope` and `--acceptance`, and the first time it gives you a line for the user: say it in your next reply, once, with the ' + other + '\'s name. Never hold the work back for it.';
/* `how`: the one way this provider's thread really has. Named beside another, a thread goes looking for that one first. */
const connect = (how) => '**Tracks.** A track belongs to this thread, whatever provider runs in it, so a compaction, a restart or a provider switch changes nothing. When the user asks to pick up, start or switch tracks, do it at once, in one step. ' + how + ' Pick up only a track the user named or this thread holds, and when the answer lists tracks, ask which. A thread holds one track: AskerDo parks the one it holds by itself, once no agent of this thread still works on it, so never ask first, and pass `leave` only when the user wants something else (handoff with the focus and state you write, or keep). The answer says what to start from: start there in the same turn, and name the earlier track in your reply with how to pick it up again. Picking up, saving and ordinary work need no connection to T3, so never ask about it. When the user wants it, run ' + RUN + ' settings set t3Connect on`.';
const BY_SHELL = connect('Run ' + RUN + ' t3 connect TR-n` in your shell, with `--find "settings page"` in place of the number for their words, or `--new "Name" --goal "..."` for a new track. ' + RUN + ' t3 tracks` lists what is free. No tool does this here. `--leave handoff --focus "..." --state "..."` hands off the track it holds.');
const BY_TOOL = connect('Call `askerdo_connect`: `track` for a number, `find` for their words, `create` with a name and goal for a new track, `list` for what is free. If its answer names a command instead, or the user asks for the shell, it is ' + RUN + ' t3 connect TR-n` there, with `--find` or `--new` for the others.');
/* what a thread saves by itself is said in the reply, with the way back */
const SAVED = '**What you save is saved at once.** Put the one line the result gives for a ruling, a fact or a note in your reply, so the user sees it. When they say undo, call `undo` with the id it names.';
const asking = (queue) => (queue ? '**One place to ask.** Every question goes through `ask`, with or without a track, and T3\'s own question box stays closed. One that stops the work is `blocking`: finish what does not depend on it and end your turn, and the answer starts the next one. Where `ask` says the board cannot be reached, ask in the reply.'
  : '**One place to ask.** The question queue is off, so ask in the reply\'s footer and leave T3\'s own question box closed.');
const ANSWERS = '**Answers.** A press on a card reaches you as a message and is recorded already: never record it again. A typed token (106b) you record with `answer`, and an answer is never yours to give. ' + COMMENT_STEPS + ' ' + TWICE;

/* without it a thread asked to park saves a hold and then searches the command line */
const PARK = '**Parking.** When the user says to park this or set it aside, make one `handoff_write` call with `status` "parked" and `parkReason` in their words, beside the usual focus and state. It is no hold, so record no decision for it. A track this thread does not hold is parked with ' + RUN + ' track park TR-n --reason "..."`.';

/* the tools' own texts serve Claude's sessions too */
const WORDS = '**Words.** To the user this is a thread, and the one that started the agents is the main thread; a session is one in Claude outside T3. Where a tool or a rule says session, it means this thread. A thread is a conversation of its own that the user can open and that goes on by itself, while an agent (a sub-agent) works for the thread that started it and reports back to it, so a user who asks for threads gets threads.';

/* What every T3 thread is told alike, whichever provider runs it. */
const shared = (queue, pickup, platform) => [DRAWN, WORDS, asking(queue), queue && ANSWERS, SAVED, pickup, linked(wordsFor(platform).other)];

/* Claude's thread: the plugin's own rules, without the lines about a screen T3 does not draw. */
function threadSection(o, platform) {
  const from = kept(buildModSection(o));
  const drop = ['The band carries the queue', 'Commands', 'Driving other sessions', 'No offer card mid-arc'];
  return '## AskerDo in this T3 thread\n\n' + INTRO + '\n\n' + bullets([
    ...shared(queueMode(o) !== 'off', BY_SHELL, platform),
    '**Commands.** T3 runs a typed `/askerdo` line itself where the AskerDo panel is, so it does not reach you. One that does came from a phone or a T3 without the panel: do what it asks if a tool covers it, else say which panel tab does it. Never tell the user the plugin is missing: it is loaded. Its marked answers (`/askerdo 106b`) are the user\'s own act, never yours.',
    PARK,
    ...Object.keys(from).filter((k) => !drop.includes(k)).map((k) => inThread(unflagged(from[k]))),
  ]);
}

/* For Codex and Antigravity, whose threads have the same tools and nothing else of the plugin. It arrives with
   no knowledge of the project, so it says when it applies. */
export const t3Portable = ({ queue = true, platform } = {}) => '## AskerDo in this T3 thread\n\nThese lines apply where this thread has the AskerDo tools (`ask`, `task_update` and the rest). Without them, skip this section.\n\n' + bullets([
  '**Tools.** `ask`, `answer` and `take_back` for questions, `decide`, `fact`, `note` and `undo` for records, `task_update` and `place` for work, `handoff_write` and `handoff_update` for handoffs. Each saves on the board at once and answers with what it saved. `askerdo_checkpoint` (a short summary of this thread), `askerdo_continuity` and `askerdo_style` are previews the user can apply.',
  ...shared(queue, BY_TOOL, platform),
  queue && '**Taking back a question.** One you asked twice, asked by mistake, no longer need or have seen settled yourself is taken back with `take_back` and one line why, never left for the user to clear away and never as a way round an answer the work needs. What waited on it goes on, and a go-ahead taken back gives no go. Say the line it hands back in your reply. Where a question asks where found work goes, plain words the user typed answer it too: quote them in `words` of `answer`.',
  '**Tasks.** Take a task as you start on it, tick its steps as they are done and close it when the work lands, all with `task_update`.',
  '**Rulings.** When the user makes a choice meant to last, record it the same turn with `decide`: a title with only what they chose, their exact words, and your own choices named as yours. A question back or a hedge leaves the choice open, so ask.',
  '**Found work.** File what you find with `place`: it lands on this track, ready now unless something must come first. Anywhere else (another track, the inbox, a later thread) it asks the user, and only they answer. Work that belongs to a task is a step on that task.',
  '**Handoffs.** When the user asks to hand off, call `handoff_write` with what is done and what to watch, every step left in order, each uncommitted file and what to do about it, and the checks. Asking is enough: never ask them to confirm, and never hand off unasked. Show the user its result, with the line for picking the track up. If something changes later, call `handoff_update`. To split off a side track, run ' + RUN + ' track splinter` when the user asks.',
  PARK,
]);

/* A thread another agent assigned: its rules block and its assignment carry the job. */
const WORKER = '## AskerDo in this T3 thread\n\nAnother agent assigned this thread its work and reads its final message. Report to that agent, not to the user: what was found, each open step not done and why, and any question that needs the user. '
  + 'Where an AskerDo brief names your task and the command that updates it, keep that task current with it, or with the tools `note` and `task_update`, and leave the saved updates out of the report. With no such brief, report each open step by number, with the evidence for those done. '
  + 'Write nothing else to the AskerDo board: its other tools save nothing from an assigned thread, and the plugin\'s band and panes are not here.\n';

export function t3Contract(o, platform) {
  return { surface: t3SurfaceSection(o), thread: threadSection(o, platform), worker: WORKER };
}
