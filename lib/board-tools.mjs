/* The board tools, one set for every provider (docs/t3/one-owner.md, "One set of tools"): what each is called and
   takes (toolsFor), and what a call does (createBoardTools). The plugin registers them in Claude; the local server
   answers them for Codex and Antigravity in T3 (lib/t3-tools.mjs).
   Pure: `io` runs the CLI and gives the hooks a host wants, so the hooks module and node load the same file. */
import {
  DRAWN_PARTS, STOP_FIRST, answerArgs, answerLetters, askResult, capFirst, checksWords, copiedWords, coverageArgs, decideArgs, decidedText, editWords, factArgs,
  filedWords, handoffCheckLine, handoffFilesNote, isNoteRef, nameOf, overrideArgs, overrideEdited, overrideResult, overrideTold, placeArgs, placeRefusal, handoffArgs,
  placedRelay, placedWords, resumeBlock, reviewCoversArgs, rewordResult, stuckLine, takeBackArgs, taskEditArgs, tellBlock, freedWords, threadNameOf, token, tookBackLine, undoneQuestion, validateAsk,
  withColumns,
  inThread,
} from './mod-core.mjs';
import { amendedWords, droppedTexts, droppedWords, rewriteOffer, titleLine } from './note-scope.mjs';
import { inboxLines } from '../server/handoff-text.mjs';
import { legacyOf, todoAsGeneral } from '../server/ask-shape.mjs';
import { updateProblems } from './handoff-payload.mjs';
import { COMMENT_STEPS } from '../integration/t3/answer-comments.mjs';
import { fitted, leftLine, tidied, unlinked } from './leave-out.mjs';

/* an id as typed: a label in capitals, a key as it is */
const isKeyed = (s) => /^[0-9a-hjkmnp-tv-z]{8}$/.test(s);
const refCased = (x) => { const s = String(x).trim(); return isKeyed(s) ? s : s.toUpperCase(); };

/* ---- what each tool is ------------------------------------------------- */

/* a question in the shape of its kind; the answers carry their tokens, so the ask names none */
const lines = (description) => ({ type: 'array', items: { type: 'string' }, description })
const askSchema = (n) => ({
  type: 'object',
  required: ['ask'],
  properties: {
    kind: { type: 'string', enum: ['look', 'choice', 'go', 'todo', 'general'], description: 'look: ' + n + ' looks at finished work and says whether it is right; '
      + 'choice: ' + n + ' picks one of two to six options; go: ' + n + ' approves a run of steps, part of it, or holds; todo: ' + n + ' does something you cannot (signs in, starts a PC); general: anything that fits none of the four' },
    name: { type: 'string', description: 'A short one-line hook for lists and the band, 8 words or fewer' },
    ask: { type: 'string', description: 'The question as a person would say it: one short sentence ending in "?", 20 words or fewer, naming no options and no tokens (the answers carry them)' },
    blocking: { type: 'boolean', description: 'true when work stops until ' + n + ' answers' },
    waits: { type: 'string', description: 'Optional, one line: what waits on the answer, in ' + n + '\'s words; left out, it comes from blocking and gates' },
    undo: { type: 'string', description: 'Optional, one line: how hard the answer is to undo; left out, a look and a go say it themselves' },
    options: {
      type: 'array',
      description: 'The answers, each lettered a to z (unique); ' + n + ' answers with the question number and the letter. choice: 2 to 6; go: 2 to 4 (usually go, a partial go, hold); '
        + 'general: 0 to 6, none making ' + n + '\'s words the answer; a look and a todo take none, since the board supplies their two answers',
      items: {
        type: 'object',
        required: ['type', 'option'],
        properties: {
          type: { type: 'string', description: 'One lowercase letter' },
          option: { type: 'string', description: 'The answer in ' + n + '\'s voice, saying what it does, 6 words or fewer' },
          then: { type: 'string', description: 'What happens after a press, one line, on a choice and a go' },
          catch: { type: 'string', description: 'Optional: what it costs or risks, one line; "one-way" when it cannot be taken back' },
          go: { type: 'boolean', description: 'true on the one yes answer of a planned set of moves across tracks: answering it lets the session holding the gated task in hand file and move work with no further question until that task closes. Needs gates; only ' + n + ' can answer it; never on a look' },
        },
      },
    },
    pick: { type: ['string', 'null'], description: 'The letter you recommend; null when you recommend none on purpose. A look and a todo take none. A question left without its pick, or without another part of its kind, is still asked, and the result names what is missing.' },
    where: { type: 'string', description: 'look: where to look; todo, optional: where to do it; one line' },
    try: {
      type: 'array',
      description: 'look: 1 to 10 things to try, ticked on the card as done',
      items: { type: 'object', required: ['do'], properties: { do: { type: 'string', description: 'One action, a short imperative sentence' }, expect: { type: 'string', description: 'What ' + n + ' should see' } } },
    },
    checked: lines('look or go: what you already checked, up to 6 lines'),
    offscreen: lines('look: what ' + n + ' cannot see from here, and why, up to 4 lines'),
    because: { type: 'string', description: 'choice: why the pick, one line' },
    runs: {
      type: 'array',
      description: 'go: the 1 to 12 steps a go runs, in order',
      items: { type: 'object', required: ['step'], properties: { step: { type: 'string' }, note: { type: 'string', description: 'Optional: a short word on the step' }, oneWay: { type: 'boolean', description: 'true on a step that cannot be taken back' } } },
    },
    unchecked: lines('go: what is not checked or not reviewed, up to 4 lines'),
    why: { type: 'string', description: 'general: why the question came up and what decides it; todo, optional: why it needs ' + n + '; at most three plain sentences' },
    steps: lines('todo: the 1 to 10 things to do, in order; general: up to 10 things to do or check before answering; ticked on the card as done'),
    workstream: { type: 'string', description: 'WS-n; left out, the workstream of the track this session holds, else inherited from the session' },
    track: { type: 'string', description: 'TR-n: the track the question belongs to' },
    gates: { type: 'array', items: { type: 'string' }, description: 'T-n ids of the tasks this question gates' },
    revisits: { type: 'array', items: { type: 'string' }, description: 'The answered questions (rulings) this one reopens, each a Q-n, or its key or Q-n@YYYY-MM-DD where several questions held the label (the refusal names them); needs reversal; stored blocking, and its card and telling lead with the reversal' },
    cites: { type: 'array', items: { type: 'string' }, description: 'The answered questions this one only mentions, named as in revisits' },
    reversal: { type: 'string', description: 'With revisits: what changed since the ruling, short lines; the hub quotes the ruling and the costs ' + n + ' turned down' },
    evidence: { type: 'array', items: { type: 'string' }, description: 'Files or links the answer rests on, drawn on the board page' }, topic: { type: 'string' },
    edits: { type: 'string', description: 'Q-n, or the L-n of a kept question: reword this open, unanswered question in place, keeping its id, instead of asking a new one; send the whole reworded question (its kind may change), then paste the reworded block the result hands back in this reply' },
  },
})

/* a repo's verify-first entry, as handoff_write takes it and handoff_update refreshes it */
const VERIFY_ENTRY = {
  path: { type: 'string', description: 'The repo, absolute' },
  branch: { type: 'string', description: 'Leave out: the write reads it from git; one git disagrees with is not stored, and the result names it' },
  worktree: { type: 'string', description: 'Where the branch is checked out when not at path, absolute; the checks then run there' },
  commit: { type: 'string', description: 'Leave out: read from git, as the branch is' }, expectedDirty: { type: 'array', items: { type: 'string' } },
  ownedByOthers: { type: 'array', items: { type: 'string' } },
  files: {
    type: 'array',
    description: 'Only the untracked files new since the last handoff and kept ones due for review; one left out carries its last disposition here. A delete under a folder the conversion keeps is stored as a keep',
    items: {
      type: 'object', required: ['path', 'disposition'],
      properties: {
        path: { type: 'string', description: 'Relative to the repo' },
        disposition: { type: 'string', enum: ['commit', 'ignore', 'delete', 'keep', 'undecided'] },
        reason: { type: 'string' }, review: { type: 'string', description: 'YYYY-MM-DD; default 7 days on, and a keep given again once due takes a new one' },
        suggest: { type: 'string', enum: ['commit', 'ignore', 'delete'] }, note: { type: 'string' },
      },
    },
  },
  worktrees: {
    type: 'array',
    description: 'A worktree holding work by its path, or a group: merged (the merged and clean worktrees with their branches) or branches (merged branches with no worktree); only new or due ones, the rest carry',
    items: {
      type: 'object', required: ['disposition'],
      properties: {
        path: { type: 'string', description: 'The worktree, absolute or relative to the repo' },
        group: { type: 'string', enum: ['merged', 'branches'] },
        disposition: { type: 'string', enum: ['remove', 'keep', 'undecided'] },
        reason: { type: 'string' }, review: { type: 'string', description: 'YYYY-MM-DD, a kept one; default 7 days on' },
      },
    },
  },
}

/* the places a filing names, as place, a close's leftovers and a handoff's take them: the held track lands unless sent last, any other asks */
const TIER_LINES = 'With no place named it files at once on the track this session holds. With before (the tasks on it that must not finish without it) it goes ahead of them; '
  + 'with no before it is ready now and goes first among the track\'s ready work, so it is taken before any other ready task, its after kept and the closing review still after it. '
  + 'Asking to put it last on that track (last, with why), on another track or a parked one an event opens (track, or unparkWhen with newTrack), '
  + 'in another workstream or project (workstream, with a track there or a wake for its inbox), '
  + 'or for a later session (wake next-session) creates nothing: it asks the user, with the reason and with here naming the real place on the held track it would otherwise take (left out when nothing there waits on it), and their press creates it or not. The question is about the work, so such a filing carries problem, change and ifDropped.'
/* what the user judges asked work by */
const WORK_FIELDS = {
  problem: { type: 'string', description: 'With a place that asks the user, unless the description already says it: what is wrong or missing, who notices it and what they see, one plain sentence with no code names. '
    + 'The user decides from the question alone, which leads with this. Example: "The pairing page shows no code, so nobody can add a second phone"' },
  change: { type: 'string', description: 'With problem: what will be done about it, one line ("show the code on that page")' },
  ifDropped: { type: 'string', description: 'With problem: what stays broken if nobody does it, one line, shown beside the drop answer ("only the first phone can ever be paired")' },
  size: { type: 'string', description: 'With problem, where known: how big a change it is ("one file", "about a day")' },
}
const PLACE_ANSWER = {
  tier: { type: 'integer', enum: [2, 3, 4], description: 'Left out, the place decides it: 2 the held track, 3 another track or a parked one, 4 another workstream' },
  track: { type: 'string', description: 'TR-n: another track in this workstream, or a track in the workstream named' },
  workstream: { type: 'string', description: 'WS-n: the other workstream' },
  unparkWhen: { type: 'string', description: 'The event that opens a new parked track, "track-ends TR-n", "task-completes T-n" or "question-answered Q-n"' },
  newTrack: { type: 'string', description: 'With unparkWhen: the parked track\'s name (left out, the work\'s name)' },
  wake: { type: 'string', description: 'next-session: it waits on its track for a session other than this one. '
    + 'In an inbox: the event or date YYYY-MM-DD that brings it back (one already come is due now; left out, the board picks one)' },
  unplaced: { type: 'string', description: 'For an inbox: why no track takes it, or why that date, one line' },
  whyElsewhere: { type: 'string', description: 'For work off the held track: why that place is best for this work (who is already in that code, what it needs first), one line; the placement question gives it as the reason for your pick' },
  last: { type: 'string', description: 'Asks to put it last on the held track (before its closing review), with why this work can wait, one line, which the placement question gives as the reason for your pick; it also offers ready now, with only the closing review waiting on it; here still names the real place, when one waits' },
  ...WORK_FIELDS,
  here: { type: 'object', description: 'With a place that asks (last, off the track, a wake): the real place on the held track the work would otherwise take, '
    + 'after what it needs and before the tasks that must not finish without it; the question offers it beside the place asked for. With no before (or one naming only the closing review) it is ready now, '
    + 'and its press files the work first among the track\'s ready work. Left out, the question has no do-it-on-this-track press',
    properties: { after: { type: 'array', items: { type: 'string' } }, before: { type: 'array', items: { type: 'string' } } } },
}

/* a leftover step, as handoff_write takes it; task_update's close adds check */
const LEFTOVER_STEP = {
  runBy: { type: 'string', description: 'Who runs the step, which the kickoff prints: orchestrator (the session itself, for what needs its judgment), '
    + 'fork (the session\'s own fork on the session model, for work that needs its context, the briefs included early in the session), '
    + 'or agent:<model> (mechanical work such as data-file edits and filing records, and the briefs for a large read or past the handoff window, since a fork inherits the session\'s depth)' },
  name: { type: 'string', description: 'The step, one line' },
  task: { type: 'string', description: 'T-n: an existing task, moved onto the track' },
  after: { type: 'array', description: 'What it waits on: T-n ids, or the number of an earlier step here (1 first)', items: { anyOf: [{ type: 'string' }, { type: 'integer' }] } },
  before: { type: 'array', description: 'What waits on it: T-n ids alone (a later step here names this one in its own after). A step with none files ready now, first among the track\'s ready work; last asks the user', items: { type: 'string' } },
  description: { type: 'string', description: 'For a new step: what whoever does it needs to start, why it was left, what it touches, what done looks like; '
    + 'a ruling is named by its K-n and statement, never quoted from a message. A step filed by its check number takes that step\'s text, one naming a task needs none, and one sent without any carries the closing task\'s own words' },
  priority: { type: 'string', enum: ['high', 'medium', 'low'] },
  ...PLACE_ANSWER,
  newTrack: { type: 'string', description: 'With unparkWhen: the name of the parked track the event opens (steps naming the same name share it)' },
  unparkWhen: { type: 'string', description: 'The event that opens a new parked track, "track-ends TR-n", "task-completes T-n" (or a leftover\'s number here) or "question-answered Q-n"' },
}

const KEPT_LOCAL = 'In a session that has not used AskerDo, the question stays with the session under a local label (L1, answered L1a) and is filed on the board only if the session uses AskerDo. ';
const ASK_ONCE = 'In a T3 thread every question goes through this tool, and T3\'s own question box stays closed.';
/* the tools' words name the configured user, n. Outside T3 the line about a T3 thread is left out */
export const toolsFor = (n, { t3 = true } = {}) => [
  {
    name: 'ask',
    description: 'Register a question for ' + n + ' on the AskerDo board, at ask time, before telling it in the reply. '
      + 'The session and project are filled in; the workstream, left out, is that of the track this session holds. '
      + 'Answers with the question id, its answer tokens (106a, 106b) and the block to paste in the reply\'s footer, on the line after its label, exactly, once: '
      + 'its heading, then its reversal line, the ask, the kind\'s body, the answers as a list and last what waits. '
      + 'Each question is one kind: a look (where, things to try each with what to expect, what you already checked, what is not on screen; the board supplies its two verdicts and no pick), '
      + 'a choice (two to six options, each with then and catch, and because for the pick), a go (the steps a go runs in runs, a one-way one flagged, what is checked and what is not, '
      + 'and answers such as go, a partial go and hold), a todo for anything that needs ' + n + '\'s own hands (where, the steps; the board supplies done and something went wrong, and take_back closes one you saw done yourself), or a general question for anything else (why in at most three plain sentences, optional steps, zero to six answers). '
      + 'The ask is one short spoken sentence naming no options, since each answer carries its token; model asks: '
      + '{"kind":"choice","name":"the meters after a rewind","ask":"After a rewind, what should the 5-hour and weekly rings show?","blocking":false,'
      + '"options":[{"type":"a","option":"The last figures, dimmed","then":"the rings are never empty and go bright at the first fresh reading","catch":"a dimmed figure can trail the real one by minutes"},'
      + '{"type":"b","option":"Nothing, as now","then":"only fresh figures ever show","catch":"empty rings after every rewind"}],'
      + '"pick":"a","because":"the limits are the account\'s, so the last figures stay true until the next reading"} and '
      + '{"kind":"look","name":"the new question cards","ask":"Do the new question cards look right?","blocking":false,"where":"this session\'s AskerDo pane",'
      + '"try":[{"do":"Open the Questions tab.","expect":"each card leads with its kind"},{"do":"Tick a step on the card.","expect":"it stays ticked after a redraw"},'
      + '{"do":"Drag the pane narrow.","expect":"nothing is cut off"}],"gates":["T-12"]}. '
      + 'A question that reopens an answered one names it in revisits with a reversal, its ask leading with Reversal of Q-n, and may share a reply with other questions; one that only mentions an answered question lists it in cites. '
      + 'A question whose answer a task needs gates it (gates). '
      + 'A planned set of moves across tracks is asked once: take the task in hand first, then one ask with its yes answer marked go and that task in gates; its answer, which only ' + n + ' can give, carries every placement by the session holding that task until the task closes. '
      + 'A look at finished work is one look question listing what needs ' + n + '\'s eye, never one per item, '
      + 'gating its look task (labelled look); registering it ends this session\'s run on that task. '
      + 'A subagent never calls it: its question goes to the session that dispatched it. '
      + KEPT_LOCAL + (t3 ? ASK_ONCE : ''),
    inputSchema: askSchema(n),
  },
  {
    name: 'override_request',
    description: 'Ask ' + n + ' to override a record already in use, the one way to change it beyond an amend: fix (text a bug or an import wrote), '
      + 'withdraw (a ruling ' + n + ' never made, or a knowledge record an undone import wrote) or scrub (a secret or personal detail); never for wording, scope or a change of mind (amend or supersede those). '
      + 'Any other knowledge record that stops being true ends by knowledge retire K-n --reason, with no press; a record ' + n + ' asks to delete goes by knowledge delete K-n --words, with no press. '
      + 'A record nothing has used yet is rewritten at once, and the result says so in place of a block: tell ' + n + ', and ask nothing. '
      + 'The session decides whether its change qualifies; a subagent never calls it and reports to its session instead. '
      + 'One record with its corrected fields, or a batch as items. '
      + 'Answers with the block to put in the reply as written, which ' + n + ' answers on the card under it with the request\'s act (Withdraw, Fix or Scrub) or Keep; a fix or withdraw of a ruling is a reversal, its block and card leading with it.',
    inputSchema: {
      type: 'object', required: ['kind', 'reason'],
      properties: {
        kind: { type: 'string', enum: ['fix', 'withdraw', 'scrub'] },
        record: { type: 'string', description: 'T-n or K-n: the one record; or items for a batch' },
        summary: { type: 'string', description: 'What ' + n + ' decides, at most 200 characters; never the text a scrub removes' },
        reason: { type: 'string', description: 'Why it qualifies: the bug that wrote the text, the ruling never made, the import undone, or the secret' },
        name: { type: 'string', description: 'fix: the corrected name' },
        description: { type: 'string', description: "fix: a task's corrected Description" },
        intent: { type: 'string', description: "fix: a task's corrected Intent" },
        close: { type: 'string', description: "fix: a task's close, as task edit --close takes it" },
        body: { type: 'string', description: "fix: a knowledge record's corrected Body" },
        words: { type: 'string', description: "fix: a decision's corrected quoted words" },
        text: { type: 'string', description: 'scrub: the exact text to remove' },
        items: {
          type: 'array', description: 'A batch: each record with its own fields as above',
          items: { type: 'object', required: ['record'], properties: {
            record: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' }, intent: { type: 'string' },
            close: { type: 'string' }, body: { type: 'string' }, words: { type: 'string' }, text: { type: 'string' } } },
        },
      },
    },
  },
  {
    name: 'note',
    description: 'Append a stamped paragraph to the journal of a workstream, task, track or knowledge record; never a question, whose notes hold its answer '
      + '(a remark about one goes on the decision that answers it or the task it gates). '
      + 'When a task\'s work has changed, give the new title, description and intent with it (a track\'s new goal, when its aim changed): the text is replaced, '
      + 'the note is the why, and the old text stays in the record\'s history. A note on a task saying why it waits settles its ended run. '
      + 'A ruling it rests on is named by its K-n and statement; ' + n + '\'s words stay in that record. '
      + 'An agent notes the task it was sent on and no other, and changes no text there but the title. '
      + 'The answer says when another session gets the note: a running one at its next step, an idle one with its next message. Where it is or may be idle and ' + n + ' should send the note in sooner, raise your hand and name that session and the note in your reply.',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: {
        id: { type: 'string', description: 'WS-n, T-n, TR-n or K-n' }, body: { type: 'string' },
        name: { type: 'string', description: 'A task: its new title, when the work changed what it is' },
        description: { type: 'string', description: 'A task: its new description, what the work is now' },
        intent: { type: 'string', description: 'A task: its new intent' },
        goal: { type: 'string', description: 'A track: its new goal' },
      },
    },
  },
  {
    name: 'answer',
    description: 'Record an answer ' + n + ' typed in a message, at once: id is the question (a board Q-n, or a label this session keeps, L1), '
      + 'pick the option letter, note ' + n + '\'s other words (a note alone is the answer). Each token typed is its own call: "L1a L2b" is two answers. '
      + 'A question asking where found work goes also takes plain words: when a message ' + n + ' typed since it was asked says where the work goes, quote those words in words, with the letter they mean, or with no letter when they name another place. '
      + 'With several such questions open, id is the one the message is about; ask when it does not say. A message that only asks back or hedges is no answer. A question carrying a go still needs its token or a press. '
      + 'A decline is drop, with ' + n + '\'s reason as the note. An answer ' + n + ' gave on the band, a card or /askerdo is recorded already; never record it again.',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: {
        id: { type: 'string', description: 'Q-n, or L-n for a question this session keeps; a key or Q-n@YYYY-MM-DD where a refusal says several questions held the label' },
        pick: { type: 'string', description: 'The option letter (b for 106b)' },
        note: { type: 'string', description: n + '\'s other words, or the answer itself when no letter fits' },
        words: { type: 'string', description: 'A question asking where found work goes, answered in plain words: ' + n + '\'s own words, quoted exactly from the message' },
        drop: { type: 'boolean', description: 'true: ' + n + ' declined it; no pick' },
      },
    },
  },
  {
    name: 'take_back',
    description: 'Take back a question this session asked, while it is unanswered: one asked twice, asked by mistake, one that no longer matters, or one you saw settled yourself (a todo done). It is your own act and never ' + n + '\'s answer, and ' + n + ' can bring it back. '
      + 'Give one line why, which ' + n + ' reads, and for a duplicate the question that stands. What waited on it goes on, or waits on the one that stands. Taking back a go-ahead gives no go: nothing it listed may run on it, so ask anew for a step that needs one. '
      + 'Answers with the one line to say in the reply. Never to skip an answer you need, and never another session\'s question. A subagent never calls it.',
    inputSchema: {
      type: 'object', required: ['id', 'reason'],
      properties: {
        id: { type: 'string', description: 'Q-n, or L-n for a question this session keeps' },
        reason: { type: 'string', description: 'Why, in one line (asked twice), or what you saw (the signed file arrived)' },
        stands: { type: 'string', description: 'A duplicate: your open question that stands, which takes over what waits on this one' },
        done: { type: 'boolean', description: 'true: a todo you saw done. It then also settles an earlier one on the same task that went wrong' },
      },
    },
  },
  {
    name: 'decide',
    description: 'Record a ruling ' + n + ' made, in the same turn: a choice meant to hold beyond the moment (how something is done, what something is). '
      + 'An instruction for this turn, this day or one step is carried out, not recorded; one tied to a task goes as a note on that task, so it ends with the task. '
      + 'Give a title stating only what ' + n + ' chose, ' + n + '\'s words quoted whole, '
      + 'never cut, and what it governs (tasks, files, commands); the session\'s own picks go in the body, each named as the session\'s pick. '
      + 'Words ending in a question back or a hedge (thoughts?, perhaps) leave the choice open: record only what they settle, or ask; '
      + 'the result warns when they do. Left out, the track and workstream are the ones this session holds and the project is this one. '
      + 'One that replaces an earlier decision names it in supersedes. Sessions holding its tasks or track are told, an edit or command '
      + 'it governs gets a pointer to it, and the next leg\'s kickoff lists it. '
      + 'Only when ' + n + ' asks for a track itself to be held or paused: a decision labelled hold naming the track with ' + n + '\'s words; a decision superseding it lifts it, and a later take of the track needs a new one. '
      + 'The title, with the restatement in the body, is the statement tasks, briefs and notes carry with its K-n once ' + n + ' confirmed it (confirmed); ' + n + '\'s words stay in this record, and until it is confirmed a brief quotes them. '
      + 'A subagent never calls it: a ruling it was told of goes in its report.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'The ruling, one line that reads on its own later (Print the poster on matte paper, never Matte): only what ' + n + ' chose, never a pick of the session\'s' },
        words: { type: 'string', description: n + '\'s words, quoted whole, never cut' },
        body: { type: 'string', description: 'Optional: what it settles and why; the session\'s own picks, each named as the session\'s pick' },
        tasks: { type: 'array', items: { type: 'string' }, description: 'T-n ids of the tasks it governs' },
        tracks: { type: 'array', items: { type: 'string' }, description: 'TR-n ids; with tracks and workstreams left out, the track this session holds' },
        workstreams: { type: 'array', items: { type: 'string' }, description: 'WS-n ids' },
        files: { type: 'array', items: { type: 'string' }, description: 'Globs relative to the repo (lib/builder.js, docs/**/*.md) whose edits it governs; a leading (read), (search) or (edit read) names the calls that point instead: (read) docs/index.md for a file to read, (search) ** for every search. Left out, it governs no file: name each file it governs; [] for none' },
        commands: { type: 'array', items: { type: 'string' }, description: 'Command fragments it governs (npm publish, or a script\'s name). With files also left out, the commands this turn ran, which the result says how to trim; [] for none' },
        question: { type: 'string', description: 'Q-n (a key or Q-n@YYYY-MM-DD where several questions held the label): the question it answers; the words carrying its answer token (167a) record the answer too, else the result says it is still open' },
        supersedes: { type: 'array', items: { type: 'string' }, description: 'K-n ids of the decisions it replaces' },
        labels: { type: 'array', items: { type: 'string' }, description: 'hold, with tracks naming the track: records ' + n + '\'s hold on it' },
        global: { type: 'boolean', description: 'true: it holds in every project. Only when ' + n + ' says so: "from now on" and "always" mean this project' },
        confirmed: { type: 'boolean', description: 'true: ' + n + ' said yes to the title as worded (the restatement put to them); one whose title is the option ' + n + ' pressed on the question it names is marked by the board itself' },
      },
    },
  },
  {
    name: 'fact',
    description: 'Record a fact about this project or its tools that a later session needs, in one call: how something behaves, a trap and its way round, '
      + 'a measured number, what a research read found. Never a ruling ' + n + ' made (decide) and never work still to do (place, or a step with task_update checks.add); '
      + 'a note holds neither. The project is this one and the workstream the one of the track this session holds, when that track is in this project; it is a knowledge record (K-n), '
      + 'shown to the sessions whose calls touch its files. A subagent never calls it: a fact it finds goes in its report.',
    inputSchema: {
      type: 'object', required: ['body'],
      properties: {
        title: { type: 'string', description: 'The fact, one line' },
        body: { type: 'string', description: 'The fact in full: what holds, where it was seen or measured, and what it means for the next session' },
        files: { type: 'array', items: { type: 'string' }, description: 'Globs relative to the repo (lib/builder.js, docs/**/*.md) whose edits it bears on' },
        refs: { type: 'array', items: { type: 'string' }, description: 'Ids or links it rests on (T-n, K-n, a commit, a doc path)' },
        labels: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'undo',
    description: 'Take back what this session saved, when ' + n + ' says so: a ruling or a project fact by its K-n (a ruling it replaced is back in force), a note by the record it was put on, or a question by its Q-n: one it took back is open again, and an answer saved from ' + n + '\'s words is taken off with what it filed, unless work on that has begun. '
      + 'Only what this session saved; the result says what went. Never on your own judgment.',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: {
        id: { type: 'string', description: 'K-n of the ruling or fact, the WS-n, T-n, TR-n or K-n the note is on, or the Q-n of the question' },
        at: { type: 'string', description: 'A note\'s time as its result gave it; left out, this session\'s newest note on the record' },
      },
    },
  },
  {
    name: 'task_update',
    description: 'Change a task on the board: its stored status (open, done or dropped), priority, name, labels or inbox wake, take it in hand for this session or let it go, '
      + 'and optionally add a journal note in the same call. A task\'s word (running, ready, waiting) is computed from its runs, steps and edges, never set. '
      + 'Taking a task in hand (inHand) opens this session\'s run on it; one that is not ready yet starts all the same, and the result says what it waits on. '
      + 'Starting early, reopening, moving or dropping needs no reason; give one where it helps the next reader. '
      + 'A dispatch naming the task opens its agent\'s run, and no call here tags it; onto a task another session\'s run holds, take it over first (inHand with takeOver, on ' + n + '\'s word), then dispatch. '
      + 'runEnded ends this session\'s own agent run on it that went silent, leaving the task open. '
      + 'Closing a task carries its leftovers, so nothing found while doing it is left in the closing note. '
      + 'Work that belongs to the task is a step on it (checks.add); a step someone else will do moves with moveSteps. Settle each step with the close, as done, struck with a word why or a leftover naming it by check: '
      + 'one still open when the task is done is filed as a task of its own, ready now, and a dropped task ends its steps with it. '
      + 'An agent updates the task it was sent on with note, name and checks alone, and closes only a task nobody is on; the rest is its session\'s.',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: {
        id: { type: 'string', description: 'T-n' },
        status: { type: 'string', enum: ['open', 'dropped', 'done'] },
        reason: { type: 'string', description: 'Optional: why it starts before it is ready, or why it is dropped' },
        priority: { type: 'string', enum: ['high', 'medium', 'low'] },
        name: { type: 'string' },
        addLabels: { type: 'array', items: { type: 'string' } },
        removeLabels: { type: 'array', items: { type: 'string' } },
        inHand: { type: 'boolean', description: 'true: this session takes it in hand and starts it (a session may hold several); false: let it go' },
        takeOver: { type: 'boolean', description: 'with inHand true, or status done or dropped: take it from the session whose run holds it, which is told; only after ' + n + ' says so, or from this session\'s own earlier id after a rewind. '
          + 'A dispatch onto a task another session\'s run holds is refused until this take-over' },
        note: { type: 'string', description: 'A journal paragraph to add' },
        description: { type: 'string', description: 'The task\'s new description when its work changed; the old text stays in its history, and a note in the same call says why' },
        intent: { type: 'string', description: 'The task\'s new intent, likewise' },
        wake: { type: 'string', description: 'An inbox task\'s new wake, journalled on it: "track-ends TR-n", "task-completes T-n", "question-answered Q-n" or a date YYYY-MM-DD still to come; '
          + 'today in a workstream with no open track. A third wake in one inbox stay asks ' + n + ' instead. next-session sets the wait on the track the task is on' },
        checks: {
          type: 'object',
          description: 'Its checklist, shown as done of total: add new steps, done or strike steps by their number (a step keeps the number it was given)',
          properties: {
            add: { type: 'array', items: { type: 'string' }, description: 'Steps to add, one line each' },
            done: {
              type: 'array', description: 'Step numbers now done, or { step, word } for a word on one',
              items: { anyOf: [{ type: 'integer' }, { type: 'object', required: ['step', 'word'], properties: { step: { type: 'integer' }, word: { type: 'string' } } }] },
            },
            strike: {
              type: 'array', description: 'Steps that will not be done, each with a word why; a struck step stays settled, never open',
              items: { type: 'object', required: ['step', 'why'], properties: { step: { type: 'integer' }, why: { type: 'string' } } },
            },
          },
        },
        leftovers: {
          type: 'array',
          description: 'With status done or dropped: the steps this close leaves. A name is enough: '
            + 'the step files with the close on the held track (with no after, after the closing task; with no before, first among the ready work); '
            + 'a step asked last, off the track or for a later session becomes ' + n + '\'s placement question, its block in the result and its card under the reply that pastes it, created only on their press, while the close lands. '
            + 'A part of a place that names nothing real is left out, and the result says so',
          items: {
            type: 'object',
            properties: {
              ...LEFTOVER_STEP,
              check: { type: 'integer', description: 'An open checklist step\'s number, in place of a name: the step files as a task with its text and is struck as left on this task' },
            },
          },
        },
        moveSteps: {
          type: 'array',
          description: 'Open steps someone else will do, each moved by its number to one place and struck with where it went: '
            + 'onto an open task (onto), to a question already asked (question), or filed as a new task with the place fields, as a leftover is: '
            + 'with no place named it lands on the held track (with no before, first among the ready work), and last, anywhere else, or onto a task on another track asks ' + n + ' first. '
            + 'A step moved to a question does not gate this task by itself: when the task needs its answer, the question gates the task (ask with gates naming it). '
            + 'A refused move writes nothing; a close with leftovers goes in its own call',
          items: {
            type: 'object', required: ['check'],
            properties: {
              check: { type: 'integer', description: 'The open step\'s number' },
              onto: { type: 'string', description: 'T-n: the open task it will be done with' },
              question: { type: 'string', description: 'Q-n: the open question it waits on' },
              ...LEFTOVER_STEP,
            },
          },
        },
        runEnded: { type: 'string', enum: ['handed_on', 'failed'], description: 'Ends this session\'s own open agent run on the task (one whose agent went silent) as handed on or failed; the task stays open, ready to continue' },
      },
    },
  },
  {
    name: 'place',
    description: 'File found work, or place a task that has no home (an inbox task, a due one, an end). '
      + TIER_LINES + ' '
      + 'An asked filing answers with the question\'s id and the block to paste, as ask does, and its card draws under the reply that pastes the block; '
      + 'after a talk (option c) the place settled is filed with question and ' + n + '\'s words, and work named in the note of a placement answer the same way, with the note\'s words: it lands once at the place that answer settled. A session that holds no track files into its workstream\'s inbox. '
      + 'Work that belongs to a task is a step on that task, in hand or not (task_update checks.add, or moveSteps onto it); an open task that covers it takes a note; '
      + 'what only ' + n + ' can decide or do is a question (ask). '
      + 'A subagent never calls it: found work goes in its report.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'T-n: a task with no home to place (an inbox task, a due one, an end); or name and description for new work' },
        name: { type: 'string', description: 'New work: one line' },
        description: { type: 'string', description: 'New work: what whoever does it needs to start, why it was found, what done looks like; a ruling is named by its K-n and statement, never quoted from a message' },
        intent: { type: 'string', description: 'New work: why it matters' },
        priority: { type: 'string', enum: ['high', 'medium', 'low'] },
        labels: { type: 'array', items: { type: 'string' } },
        runBy: { type: 'string', description: 'New work: who runs it, orchestrator, fork or agent:<model>' },
        ...PLACE_ANSWER,
        after: { type: 'array', items: { type: 'string' }, description: 'T-n ids on that track it waits on' },
        before: { type: 'array', items: { type: 'string' }, description: 'T-n ids on that track that must not finish without it; left out, the work is ready now and first among the held track\'s ready work' },
        question: { type: 'string', description: 'Q-n: the placement question a talk settled, or one whose answer\'s note names this work; with words, the one filing it lets through: at the place sent after a talk, at the place the answer settled for its note' },
        words: { type: 'string', description: 'With question: ' + n + '\'s words that settled the place' },
      },
    },
  },
  {
    name: 'handoff_write',
    description: 'Write the next handoff of the track this session holds (or the track named; with none held, name a workstream and a track named from the focus is started there). '
      + STOP_FIRST + ' Then: focus one line of at most 400 characters, '
      + 'state at most 10 KB (a line over 400 characters is wrapped onto an indented continuation line), whereWeWere at most 4 KB in your own words (where you and ' + n + ' stood); '
      + 'a field over its budget is stored as sent and the result names the handoff_update patch that shortens it, never a second write; '
      + 'any other detail that is wrong is left out and named in the result, and the rest is saved; '
      + 'rulings: only those ' + n + ' made that decide could not record, '
      + 'and verifyFirst with one entry per repo, '
      + 'its files list naming only untracked files new since the last handoff and kept ones whose review date has passed, each commit, ignore, delete (asked with the count of files it removes, which git has no copy of; one under a folder the conversion keeps is stored as a keep), keep (with a reason) or undecided, '
      + 'and its worktrees list likewise for each worktree holding work and the groups merged and branches (remove, keep with a reason, or undecided); '
      + 'a path left out carries its last disposition and reason on this PC, a keep its review date (7 days on when none is given), and the write finds every untracked file, worktree and merged branch itself. '
      + 'The write removes each merged, clean agent worktree (its branch tip in the checkout\'s branch, nothing uncommitted, never a locked one) with its branch, and each merged agent branch, after the board write, and its result lists them with any it had no time for, which the next write removes; '
      + 'what is left (a worktree holding unmerged work, a loose file with no disposition, a proposal, a keep past its review day) you ask ' + n + ' about in this reply through the ask tool, after the write; the resume asks nothing. '
      + 'The depth at handoff and the depth-guard marker are filled in; the track\'s tasks carry where it stands, so the state never retells the list, '
      + 'and the steps left go in leftovers, never as a Next list in the state. '
      + 'The track\'s lease goes with the handoff, and the write ends this session\'s runs as handed on, so their tasks read ready to continue for the next leg. '
      + 'The result names each run whose branch is not on the remote: push it, or say in the handoff why it waits. It ends with the one resume block to close the reply with: the written track\'s own, or, when nextTrack names the track the next session should take instead, that track\'s. '
      + 'While an agent or workflow this session started still runs, the handoff is kept, and AskerDo writes it by itself once the last has landed; a note then carries the resume block. '
      + 'If a later turn changes state after it (a board or repo write, a ruling, an ask, an agent or a stopped process), keep it current with handoff_update (load it first with ToolSearch, query `select:mcp__askerdo__handoff_update`) before that turn ends; never write it again for that. '
      + 'Write one when ' + n + ' asks for it, in a message or through /askerdo handoff or park.',
    inputSchema: {
      type: 'object', required: ['focus', 'state'],
      properties: {
        track: { type: 'string', description: 'TR-n; left out, the track this session holds' },
        workstream: { type: 'string', description: 'WS-n: with no track held or named, a track named from the focus is started here' },
        askedInChat: { type: 'string', description: 'When ' + n + ' asked for this handoff in a message: ' + n + "'s words, quoted, one line; it leads whereWeWere" },
        focus: { type: 'string' },
        goal: { type: 'string', description: 'What the track is doing now, in a sentence or two, every time: said again as it stands, or restated when the work changed, which the board keeps with the old text in its history and the next kickoff names' },
        state: { type: 'string' },
        whereWeWere: { type: 'string', description: 'In your own words: ' + n + '\'s last exchange in their words, what was mid-thought, what was tried and dropped and what not to repeat, preferences learned this sitting' },
        rulings: {
          type: 'array',
          description: 'Rulings ' + n + ' made that decide could not record (record the rest with decide first), one line each; the kickoff carries them (R1, R2) until one comes back as { id, registered } with the Q id or decisions row that registered it',
          items: {
            anyOf: [
              { type: 'string' },
              { type: 'object', required: ['registered'],
                properties: { id: { type: 'string', description: 'Rn: a carried ruling' }, text: { type: 'string', description: 'a new ruling registered at once' }, registered: { type: 'string' } } },
            ],
          },
        },
        verifyFirst: { type: 'array', items: { type: 'object', required: ['path'], properties: VERIFY_ENTRY } },
        waitingOnUser: {
          type: 'array',
          description: 'What waits on ' + n + ', one line each. The latest handoff\'s waits carry into this one on their own: give only new ones, and { drop: the line as written } for each one settled',
          items: { anyOf: [{ type: 'string' }, { type: 'object', required: ['drop'], properties: { drop: { type: 'string', description: 'A carried wait, as written, now settled' } } }] },
        },
        taskNotes: {
          type: 'array',
          description: 'A note for each task this session\'s open runs hold that this leg wrote nothing on: what was done and learned, with a new description or intent when its work changed (the note is the why); written before the write ends those runs. A task left silent is named in the result and the next kickoff',
          items: { type: 'object', required: ['id', 'note'], properties: {
            id: { type: 'string', description: 'T-n' }, note: { type: 'string' },
            description: { type: 'string', description: 'Its new description, what the work is now' }, intent: { type: 'string', description: 'Its new intent' } } },
        },
        leftovers: {
          type: 'array',
          description: 'The steps left, in order: each becomes a task on the track (a name matching an open task there is that task), waits on its after, and is waited on by its before, '
            + 'so the next session takes the next step from the ready set. The state carries the thinking and never orders work. '
            + 'With no place named a step lands on the track, ahead of its before, or with none first among the ready work; '
            + 'one asked last, off the track or for a later session becomes ' + n + '\'s placement question on the track, its block in the result and its card under the reply that pastes it, created only on their press, while the handoff lands. '
            + 'A leftover you cannot place at all (is it work) goes to ' + n + ' through ask',
          items: { type: 'object', properties: LEFTOVER_STEP },
        },
        status: { type: 'string', enum: ['waiting', 'parked'] },
        parkReason: { type: 'string' },
        nextTrack: { type: 'string', description: 'TR-n: when the next session should take another track than this one (this track\'s next step waits on ' + n + ' or on that track), the track it takes; the close hands over that track\'s resume command in place of this one\'s, never both' },
        nextPc: { type: 'string', description: 'When the next leg can only run on one PC: that PC\'s device name as askerdo status prints it (the board refuses a name it does not know); the resume block\'s label names it, and a resume on another PC takes the track only on the user\'s --here' },
      },
    },
  },
  {
    name: 'handoff_update',
    description: 'Patch the handoff this session wrote, in place, while it waits or is parked: it keeps its id (TR-n.m) and its depth. '
      + 'When a turn changes state after its handoff, patch it before that turn ends with what the next leg needs; a turn that only answered or read needs no patch. '
      + 'ops, applied in order: focus replaces the focus (one line of at most 400 characters); state replaces the section under its "## " heading, or appends it when new (the steps left stay tasks on the track, never a Next list); '
      + 'whereWeWere adds one line (line), or replaces it whole (text); waitingOnUser adds or drops one line of what waits on ' + n + '; verifyFirst snapshots one repo again as the write does, its untracked files, worktrees and merged branches. '
      + 'The write\'s prose order applies to the patched text; a field still over its budget is stored and the result names it. '
      + 'Once the track is resumed the update is refused, naming the session holding it: put what changed in a note on the track (note, id TR-n), which reaches that session at its next prompt.',
    inputSchema: {
      type: 'object', required: ['ops'],
      properties: {
        track: { type: 'string', description: 'TR-n or TR-n.m; left out, the track this session holds, else the one it last wrote a handoff for' },
        ops: {
          type: 'array',
          items: {
            anyOf: [
              { type: 'object', required: ['op'], properties: { op: { type: 'string', enum: ['cancel'], description: 'Alone: drops a handoff AskerDo still keeps for running work' } } },
              { type: 'object', required: ['op', 'text'], properties: {
                op: { type: 'string', enum: ['focus'] }, text: { type: 'string', description: 'The focus, one line of at most 400 characters, replacing it' } } },
              { type: 'object', required: ['op', 'heading', 'text'], properties: {
                op: { type: 'string', enum: ['state'] }, heading: { type: 'string', description: 'The section\'s heading, one line starting "## "' },
                text: { type: 'string', description: 'The section\'s body under its heading, with no "## " line in it' } } },
              { type: 'object', required: ['op', 'line'], properties: {
                op: { type: 'string', enum: ['whereWeWere'] }, line: { type: 'string', description: 'One line in your own words, added to whereWeWere' } } },
              { type: 'object', required: ['op', 'text'], properties: {
                op: { type: 'string', enum: ['whereWeWere'] }, text: { type: 'string', description: 'The whole of whereWeWere, shorter, replacing it' } } },
              { type: 'object', required: ['op'], properties: {
                op: { type: 'string', enum: ['waitingOnUser'] }, add: { type: 'string', description: 'One line to add' },
                drop: { type: 'string', description: 'A line already there, as written, to drop' } } },
              { type: 'object', required: ['op', 'path'], properties: { op: { type: 'string', enum: ['verifyFirst'] }, ...VERIFY_ENTRY } },
              { type: 'object', required: ['op', 'pc'], properties: {
                op: { type: 'string', enum: ['nextPc'] }, pc: { type: 'string', description: 'The device name of the PC the next leg runs on, or "" to clear it' } } },
            ],
          },
        },
      },
    },
  },
  {
    name: 'review_covers',
    description: 'Set what a review task read: its covers list, the code tasks it covers, each through its newest commit now. '
      + 'Left out, tasks is the default: every uncovered code task on its track finished before the review started (a project-wide review: the project\'s since the last one). '
      + 'A review that completes with no list takes the default on its own; give the list when the review read less, or other work; none: true clears the list, so the review covers nothing. '
      + 'A given list is kept: the review reopens only for a newer commit on a task in it, and work outside it waits for the next review.',
    inputSchema: {
      type: 'object', required: ['review'],
      properties: {
        review: { type: 'string', description: 'T-n: the review task' },
        tasks: { type: 'array', items: { type: 'string' }, description: 'T-n ids of the code tasks it read' },
        none: { type: 'boolean', description: 'true: clear the list (not with tasks)' },
      },
    },
  },
  {
    name: 'coverage',
    description: 'Read the review coverage of a track or a workstream: its code tasks with the review that covers each, its reviews, '
      + 'the commits no task owns, and whether a review is due. Reads only, unless scan links the commits here whose subjects lead with a task id first.',
    inputSchema: {
      type: 'object', required: ['scope'],
      properties: {
        scope: { type: 'string', description: 'TR-n or WS-n' },
        scan: { type: 'boolean', description: 'true: first link the commits in the repos its handoffs name' },
      },
    },
  },
  {
    name: 'depth',
    description: 'Read this session\'s context depth as the band\'s C ring shows it: the whole percent, the tokens and the window, '
      + 'and ' + n + '\'s two session marks, which were told this session and whether a profile set them. Reads only. '
      + 'The mod sends the selected checkpoint or handoff reminders at those marks.',
    inputSchema: { type: 'object', properties: { why: { type: 'string', description: 'A few words saying what the number is for' } } },
  },
  {
    name: 'drawn',
    description: 'Read what the AskerDo pane, band and status row last drew for this session, as text: each part\'s rows and folds, the columns it was drawn for and when. '
      + 'Use it to check your own surfaces before asking the user to look at them. Reads only; nothing is drawn for the call.',
    inputSchema: { type: 'object', properties: {
      part: { type: 'string', enum: [...DRAWN_PARTS], description: 'One part only (a long Tracks tab stays out of a band read); left out, all three' } } },
  },
]

/* Called a few times a leg, so they load through ToolSearch instead of riding every request;
   a tool missing from this list rides every request */
export const DEFERRED_TOOLS = ['take_back', 'handoff_write', 'handoff_update', 'override_request', 'review_covers', 'coverage', 'drawn', 'undo']
/* A client without deferred tools carries every definition in each request, so a step's place says `place` for its words */
const stepWords = (schema) => {
  const items = ['leftovers', 'moveSteps'].map((k) => schema.properties[k]?.items).filter(Boolean);
  if (!items.length) return schema;
  const brief = (props) => Object.fromEntries(Object.entries(props).map(([k, v]) => [k, PLACE_ANSWER[k] ? { ...(k === 'here' ? { type: v.type, properties: v.properties } : { type: v.type, ...(v.enum ? { enum: v.enum } : {}) }), description: 'As in place' } : v]));
  return { ...schema, properties: Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, items.includes(v.items) ? { ...v, items: { ...v.items, properties: brief(v.items.properties) } } : v])) };
};
/* every description in a schema, however deep, in T3's words */
const threadWords = (v) => (Array.isArray(v) ? v.map(threadWords) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'description' && typeof x === 'string' ? inThread(x) : threadWords(x)])) : v);
/* An agent's brief for a provider whose sandbox may keep its shell from AskerDo's folder */
const TASK_BRIEF = {
  name: 'task_brief',
  description: 'Read the whole brief of the tasks you were sent on: what each holds now, the rules for your role and how to keep it current. With record alone it reads that one record whole, where the brief cut a note or only names a decision. It changes nothing.',
  inputSchema: { type: 'object', properties: {
    tasks: { type: 'array', items: { type: 'string' }, description: 'T-n ids, up to five' },
    role: { type: 'string', description: 'The role your assignment names, such as implementation' },
    record: { type: 'string', description: 'T-n, K-n or Q-n, in place of tasks and role' } } },
};
const READS = ['coverage', 'task_brief'];
/* Codex and Antigravity get the same set, without the two that read this plugin's own surfaces, and with the brief */
export const threadToolsFor = (n) => [...toolsFor(n).filter((t) => !['depth', 'drawn'].includes(t.name)), TASK_BRIEF].map((t) => ({ ...t, inputSchema: threadWords(stepWords(t.inputSchema)),
  description: inThread(t.description.replace(KEPT_LOCAL, '')), annotations: { readOnlyHint: READS.includes(t.name), destructiveHint: false, idempotentHint: false, openWorldHint: false } }));

/* ---- what a call does --------------------------------------------------- */

const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
export const failed = (what, r) => what + ' failed' + (r.err ? ': ' + r.err : ' (exit ' + r.code + ')');
/* a kind's payload carries the fields a board one release behind reads; a current board recomputes them */
export const withLegacy = (p) => (p && p.kind ? { ...p, ...legacyOf(p) } : p);
/* a ruling sent by its key or its day is told by its label, which the block and the card carry */
/* the question as the board took it: one from before the to do holds a general question, whose answers say other words */
const asTaken = (p, j) => (j.sentAs === 'general' && p.kind === 'todo' ? todoAsGeneral(p) : p);
const labelled = (p, j) => (Array.isArray(j.reverses) && j.reverses.length ? { ...p, revisits: j.reverses.map((r) => r.id) } : p);
/* the board's own lines the register result returns (the go line, a release's found-this-arc line) */
const boardLines = (j) => {
  const b = j && j.board;
  const list = (Array.isArray(b) ? b : typeof b === 'string' ? b.split('\n') : []).map((l) => String(l || '').trim()).filter(Boolean);
  return list.length ? { board: list } : {};
};
/* a rewrite the board dropped exits non-zero with the result on stdout: the note itself landed */
function noteLanded(r) {
  if (!/did not amend/.test(r.err)) return null;
  try { return JSON.parse(r.out); } catch { return null; }
}
export const isPlacement = (q) => !!q && ((Array.isArray(q.labels) && q.labels.includes('placement')) || !!q.placement);
/* a go question frees a session's placement, so like a placement question only the user answers it */
const isGo = (q) => !!q && typeof q.goOption === 'string' && !!q.goOption;
export const usersAlone = (q) => isPlacement(q) || isGo(q);
export const GO_ASKS = 'whether this session may file and move work across tracks';
export const asksWhat = (q) => (isGo(q) ? GO_ASKS : 'where found work goes');
export const notNamed = (id, n, what) => 'answer refused: ' + id + ' asks ' + nameOf() + ' ' + what + ', and no message of theirs since it was asked names it. '
  + 'Have them press its card or the band, or type its token (' + n + 'a, ' + n + 'b and on) in a message; then record what they typed.';
const SAY_WORDS = ' When their message says where the work goes in plain words instead, quote those words in words.';
/* the same for a thread whose messages the tools cannot read: there a typed token saves by itself, or not at all */
const usersOwn = (id, what, stands) => 'answer refused: ' + id + ' asks ' + nameOf() + ' ' + what + ', so only their own answer counts' + (stands ? ', and ' + stands + ' is saved' : '') + '. '
  + (stands ? 'They change it on its card in the AskerDo panel.' : 'If they typed its token just now, AskerDo saves it by itself while this thread is connected: call this once more in a moment. If it is still refused, have them press its card in the AskerDo panel.');
/* the parts of a place that named nothing real, which the filing went on without */
const leftParts = (s) => { const left = s.left || (s.ladder && s.ladder.left); return left ? ', left out ' + left.join(', ') : ''; };
/* the leftovers the board laid out, each with what it waits on; one on a new parked track names it */
function laidOutNote(all, track, parked) {
  /* one asked of the user is laid nowhere yet; its question follows */
  const steps = (Array.isArray(all) ? all : []).filter((s) => s.id);
  if (!steps.length) return '';
  const later = (Array.isArray(parked) ? parked : []).map((p) => p.id + ' ' + p.name + ' parked' + (p.unpark ? ', opens ' + p.unpark : ''));
  return 'Laid out on ' + track + ': ' + steps.map((s) => s.id + ' ' + s.name + (s.created ? '' : ' (already there)')
    + (s.tier !== undefined ? ', tier ' + s.tier : '') + (s.track ? ', on ' + s.track : '') + (s.runBy ? ', run by ' + s.runBy : '')
    + (s.edges && s.edges.length ? ', after ' + s.edges.map((e) => e.on).join(', ') : '')
    + (s.before && s.before.length ? ', before ' + s.before.map((e) => e.task).join(', ') : '') + leftParts(s)).join('; ') + '.'
    + (later.length ? ' New track' + (later.length > 1 ? 's' : '') + ': ' + later.join('; ') + '.' : '');
}
/* the placement question a filing's result carries ({ asked }), on stdout either way */
function askedOf(r) {
  let j = r.json;
  if (!j) { try { j = JSON.parse(r.out); } catch { /* no JSON, no question */ } }
  /* a third wake through task edit answers under placed, waits set when its question is already out */
  const a = j && (j.asked || (j.placed && j.placed.asked));
  if (!a || typeof a !== 'object' || !a.id) return null;
  return j.asked ? a : { ...a, wake: j.placed.waits ? 'waits' : 'asked' };
}

/* how a handoff written in a T3 thread goes on, in Claude Code or in another T3 thread */
export const t3Pickup = (track, pc) => '```text\n/askerdo resume ' + track + '\n```\n' + 'That is for Claude Code. In a T3 thread of any provider' + (pc ? ' on ' + pc : '') + ', "pick up ' + track + '" does the same.';

/* createBoardTools(io): { ask, answer, ... }, each (input, { useId, agentId }) => { result } or { deny }.
   io.cli(argv, stdin) => { ok, code, json, out, err }; io.sid(); io.held() => { track, key, name, workstream } or null;
   io.project() => { projectDir }; io.verb(name, input, session) => { ok, result, error }; io.version().
   The rest are hooks a host may leave out; what each is told stands at its call. */
const NOTE_TEXTS = ['name', 'description', 'intent', 'goal'];
const noteCheck = (p) => {
  const given = (k) => typeof p[k] === 'string' && p[k].trim() !== '';
  const problems = [...Object.keys(p).filter((k) => !['id', 'body', ...NOTE_TEXTS].includes(k)).map((k) => 'unknown field "' + k + '"'),
    ...(!isNoteRef(p.id) ? ['id is WS-n, T-n, TR-n or K-n; a remark about a question goes on the decision that answers it or the task it gates'] : []),
    ...(given('body') ? [] : ['body is required']), ...NOTE_TEXTS.filter((k) => p[k] !== undefined && !given(k)).map((k) => k + ' is text')];
  return problems.length ? { error: problems.join('; '), problems } : { texts: NOTE_TEXTS.flatMap((k) => (p[k] === undefined ? [] : ['--' + k, p[k]])) };
};
export function createBoardTools(io) {
  const hook = async (name, ...args) => (io[name] ? io[name](...args) : undefined);

  /* what was saved and how it is taken back, said once in the reply */
  const savedLine = (id, words, at) => (io.undoLine ? '\nSaved at once. Say it in your reply in one line, ending with its undo: "' + words + ' Undo: say undo ' + id + '." '
    + 'When ' + nameOf() + ' says so, call undo with id ' + id + (at ? ' and at ' + at : '') + '.' : '');

  /* The call as it can be saved, and what the board said to it: a link the board refuses is left out and named. */
  async function saved(tool, input, check, send) {
    const v = fitted(tool, input, check);
    if (v.error) return { v, deny: tool + ' refused: ' + v.error };
    const r = await send(v);
    const took = (x) => x.ok || noteLanded(x) || askedOf(x);
    const next = took(r) || placeRefusal(r.out) ? null : unlinked(v.input, r.err);
    if (!next) return { v, r };
    const again = await saved(tool, next, check, send);
    if (again.deny || !took(again.r)) return { v, r };
    again.v.left.unshift(...v.left, flat(r.err).slice(0, 300).replace(/[.\s]+$/, ''));
    return again;
  }

  async function ask(input, cx = {}) {
    /* the tool asks in a kind's shape only; its length notes ride the result */
    const first = fitted('ask', input, validateAsk);
    if (first.error) return { deny: 'ask refused: ' + first.error };
    first.notes = [...first.left, ...(first.notes || [])];
    const kept = await hook('keepQuestion', first, cx);
    if (kept) return kept;
    if (first.payload.edits) return reword(first, cx);
    let payload;
    const { v, r } = await saved('ask', input, validateAsk, async (x) => {
      payload = await askPayload(x.payload);
      return io.cli(['register', '--json'], JSON.stringify(withLegacy(payload)));
    });
    if (!r.ok) return { deny: failed('ask', r) };
    const j = r.json || {};
    const board = boardLines(j);
    payload = labelled(asTaken(payload, j), j);
    await hook('asked', { payload, json: j, board }, cx);
    await hook('changed');
    /* a look's two verdicts are its kind's, so the tokens come from the shape */
    const letters = answerLetters(payload);
    return { result: askResult(j, { letters, pick: payload.pick, notes: [...v.left, ...(v.notes || [])], block: tellBlock({ ...payload, ...board, id: j.id, name: j.name || payload.name, reverses: j.reverses }, letters) }) };
  }

  /* The payload as register takes it, filed under the held track's workstream */
  async function askPayload(raw) {
    const payload = { ...raw, session: await io.sid(), ...(await io.project()) };
    /* a question kept before the fill still files; a kind's columns come from withLegacy */
    if (!payload.kind && Array.isArray(payload.options)) payload.options = withColumns(payload.options);
    const held = payload.workstream ? null : await io.held();
    if (held && held.workstream && (!payload.track || payload.track === held.track)) payload.workstream = held.workstream;
    return payload;
  }

  /* `edits` rewords an open question in place through the CLI, keeping its id */
  async function reword(v, cx) {
    const { edits, ...rest } = v.payload;
    await hook('engaged');
    /* the question keeps its own workstream, track and gates, so none is filled in here */
    let payload = { ...rest, session: await io.sid(), ...(await io.project()) };
    const r = await io.cli(['question', 'edit', edits, '--json'], JSON.stringify(withLegacy(payload)));
    if (!r.ok) return { deny: failed('ask (rewording ' + edits + ')', r) };
    const j = r.json || {};
    const board = boardLines(j);
    payload = labelled(asTaken(payload, j), j);
    await hook('reworded', { payload, json: j, board }, cx);
    await hook('changed');
    const letters = answerLetters(payload);
    return { result: rewordResult(j, { letters, pick: payload.pick, notes: v.notes, block: tellBlock({ ...payload, ...board, id: j.id, name: j.name || payload.name, reverses: j.reverses }, letters) }) };
  }

  /* an override request, one round trip like ask */
  async function override_request(input, cx = {}) {
    const v = fitted('override_request', input, overrideArgs);
    if (v.error) return { deny: 'override_request refused: ' + v.error };
    await hook('engaged');
    const r = await io.cli(['override', 'request', '--session', await io.sid(), '--json'], JSON.stringify(v.payload));
    if (!r.ok) return { deny: failed('override_request', r) };
    const edited = overrideEdited(r.json);
    if (r.json && !r.json.request && edited) {
      await hook('changed');
      return { result: edited + leftLine(v.left) };
    }
    const page = r.json && r.json.page ? String(r.json.page).replace(/^\/+/, '') : '';
    const root = page ? await hook('pages') : '';
    const o = overrideTold(r.json, root ? root + page : '');
    await hook('override', o, cx);
    await hook('changed');
    return { result: overrideResult(o) + (edited ? '\n\n' + edited : '') + leftLine(v.left) };
  }

  /* `copied` and `shown` ride back for a host that reads the note's own words again */
  async function note(given) {
    const sid = await io.sid();
    const { v, r, deny } = await saved('note', given, noteCheck, (x) => io.cli(['note', x.input.id, ...x.texts, '--session', sid, '--json'], x.input.body));
    if (deny) return { deny };
    const { input, left, texts } = v;
    const j = r.ok ? r.json || {} : noteLanded(r);
    if (!j) return { deny: failed('note', r) };
    const offer = rewriteOffer(j, input.body, true);
    const dropped = droppedTexts(j, input);
    const copied = copiedWords(j);
    const title = titleLine(j, true);
    const { waits, shown } = (await hook('noteHolder', input.id)) || {};
    return { result: 'Noted on ' + input.id + amendedWords(j) + '.' + (copied ? ' ' + copied : '') + (waits ? '\n' + waits : '') + (title ? '\n' + title : '') + (offer ? '\n' + offer : '')
      + (dropped.length ? '\n' + droppedWords(input.id, dropped, true) : '')
      /* a note that also rewrote the record is not taken back whole, so it offers no undo */
      + leftLine(left) + (texts.length ? '' : savedLine(input.id, 'Noted on ' + input.id + ': <the note in a few words>.', j.at)),
    copied: Array.isArray(j.copied) ? j.copied : null, ...(shown ? { shown } : {}) };
  }

  async function answer(input) {
    const a = fitted('answer', input, answerArgs);
    if (a.error) return { deny: 'answer refused: ' + a.error };
    const own = await hook('answerKept', a);
    if (own && own.done) return own.done;
    const id = own ? own.id : a.id;
    const shown = own ? own.shown : a.id;
    await hook('engaged');
    /* a placement question takes the answer only when the user's own message since it was asked names it */
    const q = await io.cli(['show', id, '--json']).catch(() => null);
    const alone = !!(q && q.ok && usersAlone(q.json));
    /* only the user can have answered it, so their typed token, once saved, needs no second record */
    const pickOf = (j) => /^Q?(\d+[a-z])(?=[,.]|$)/.exec(String(j.answer || ''))?.[1];
    const stands = alone && q.json.status === 'answered' ? pickOf(q.json) : '';
    const same = (j) => !!j && !a.drop && j.status === 'answered' && (a.letter ? pickOf(j) === token(String(j.id || shown), a.letter) : !!a.note && String(j.answer || '').trim() === a.note.trim());
    const saved = (j) => ({ result: nameOf() + ' answered ' + (j.id || shown) + ' already' + (j.answered ? ', at ' + String(j.answered).slice(0, 16).replace('T', ' ') : '') + ': ' + String(j.answer).trim() + '\nIt is saved, so nothing more was recorded.' + leftLine(a.left) });
    if (alone && same(q.json)) return saved(q.json);
    const placing = alone && isPlacement(q.json);
    /* the board trusts the user mark, so the words are looked for here, in what the user really typed */
    const said = placing && !isGo(q.json) && !!a.words && !!(await hook('userSaid', q.json, a.words));
    if (placing && !isGo(q.json) && a.words && !said) {
      const now = await io.cli(['show', id, '--json']).catch(() => null);
      if (now && now.ok && same(now.json)) return saved(now.json);
      return { deny: 'answer refused: no message ' + nameOf() + ' typed since ' + (q.json.id || shown) + ' was asked holds those words. Quote them exactly from the message, or have ' + nameOf() + ' press its card. Nothing was saved.' };
    }
    if (alone && !said && !io.userNamed) return { deny: usersOwn(String(q.json.id || shown), asksWhat(q.json), stands) + (placing && io.userSaid && !stands ? SAY_WORDS : '') };
    if (alone && !said && !(await hook('userNamed', q.json, a.id))) {
      /* T3's reader saves a typed token by itself, maybe while this looked for the message */
      const now = await io.cli(['show', id, '--json']).catch(() => null);
      if (now && now.ok && same(now.json)) return saved(now.json);
      return { deny: notNamed(String(q.json.id || shown), String(q.json.id || shown).replace(/^Q/, ''), asksWhat(q.json)) + (placing && !isGo(q.json) ? SAY_WORDS : '') };
    }
    const argv = a.drop ? ['drop', id] : ['answer', id, ...(a.letter ? ['--pick', a.letter] : [])];
    /* on any other question the user's words are its note, as they always were */
    const note = a.note ?? (said ? undefined : a.words);
    if (note) argv.push('--note', note);
    if (said && !a.drop) argv.push('--words', a.words);
    /* the board takes a placement answer only with the user's mark, sent once their message named it */
    const send = async () => io.cli([...argv, alone ? '--user' : '--session', await io.sid(), '--json']);
    const r = await (io.queued ? io.queued(send) : send());
    if (!r.ok) return { deny: failed((a.drop ? 'Dropping ' : 'Answering ') + shown, r) };
    const label = (r.json && r.json.id) || shown;
    if (alone) await hook('answeredAlone', { id: label, kind: a.drop ? 'drop' : 'answer' });
    await hook('changed');
    const name = r.json && r.json.name ? ' (' + r.json.name + ')' : '';
    /* the inbox line the user mark sends here is not told again, so the result carries what the answer did */
    const placed = alone && isPlacement(q.json) ? placedSaid(label, (r.json && r.json.name) || q.json.name, a.drop ? { outcome: 'drop' } : (r.json && r.json.placement) || {}, q.json.placement) : '';
    const undone = said ? '\nSay it in your reply in one line, ending with its undo: "Saved your words as the answer to ' + label + name + (a.letter ? ', ' + token(label, a.letter) : '') + '. Undo: say undo ' + label + '." When ' + nameOf() + ' says so, call undo with id ' + label + '.' : '';
    if (a.drop) return { result: 'Dropped ' + label + name + (note ? ': ' + note : '') + '.' + placed + undone + leftLine(a.left) };
    if (r.json && r.json.already) return { result: label + name + ' was answered before this call, with ' + (r.json.pick || token(label, a.letter)) + '. That answer stands and this call saved nothing.' + leftLine(a.left) };
    return { result: 'Answered ' + label + name + ': ' + (a.letter ? token(label, a.letter) + '.' + (note ? ' Note: ' + note : '') : note) + stuckLine(r.json) + placed + undone + (note && !said ? '\n' + COMMENT_STEPS : '') + leftLine(a.left) };
  }

  /* a question asked under an earlier id of this session is still its own */
  async function askerOf(id) {
    const sid = await io.sid();
    const q = await io.cli(['show', id, '--json']).catch(() => null);
    const by = q && q.ok && q.json ? String(q.json.session || '') : '';
    return by && ((await hook('ids')) || []).map(String).includes(by) ? by : sid;
  }

  /* the thread's own act on its own question, never an answer */
  async function take_back(input) {
    const a = takeBackArgs(tidied(input));
    if (a.error) return { deny: 'take_back refused: ' + a.error };
    const kept = await hook('keptBack', a);
    if (kept && kept.deny) return { deny: 'take_back refused: ' + kept.deny };
    let j = kept && kept.json;
    if (!j) {
      const { id, stands } = { ...a, ...(kept || {}) };
      const r = await io.cli(['take-back', id, '--reason', a.reason, ...(stands ? ['--stands', stands] : []), ...(a.done ? ['--done'] : []), '--session', await askerOf(id), '--json']);
      if (!r.ok) return { deny: failed('take_back', r) };
      j = r.json || {};
    }
    await hook('tookBack', j);
    await hook('changed');
    return { result: 'Say this line in your reply, and leave the question\'s block out of it:\n' + tookBackLine(j)
      + (j.moved ? '\n' + j.moved.join(', ') + ' now ' + (j.moved.length > 1 ? 'wait' : 'waits') + ' on ' + j.takenBack.stands.id + '.' : '')
      + (freedWords(j) ? '\n' + freedWords(j) : '')
      + (j.takenBack && j.takenBack.noGo ? '\nNo go was given: run nothing it listed, and ask anew for a step that needs one.' : '')
      + '\n' + nameOf() + ' brings it back with a press on its card, or by saying undo ' + j.id + ', which you do with undo.' };
  }
  /* what a placement answer did, in placedRelay's words */
  function placedSaid(id, name, got, p) {
    const how = p && p.task ? 'moved' : got.outcome === 'asked' && p && p.asked && p.asked.onto ? 'step' : undefined;
    const said = placedRelay({ raw: { id, name, outcome: got.outcome, created: got.created, how } });
    return said ? ' ' + said : '';
  }

  /* one call records a ruling with its links */
  async function decide(input) {
    let t = [];
    const { v: d, r, deny } = await saved('decide', input, decideArgs, async ({ payload }) => {
      /* files and commands both left out take the commands this turn ran, never its edited files */
      t = payload.files === undefined && payload.commands === undefined ? (await hook('turnCommands')) || [] : [];
      return io.cli(['decide', '--session', await io.sid(), '--json'], JSON.stringify(t.length ? { ...payload, commands: t } : payload));
    });
    if (deny) return { deny };
    if (!r.ok) return { deny: failed('decide', r) };
    const j = r.json || {};
    await hook('decided', j);
    return { result: decidedText({ ...j, proposed: t.length > 0 }) + leftLine(d.left) + (j.id ? savedLine(j.id, 'Saved your decision as ' + j.id + '.') : '') };
  }

  /* a fact in one call, through knowledge new; the board fills the workstream from the track this session holds */
  async function fact(input) {
    const f = fitted('fact', input, factArgs);
    if (f.error) return { deny: 'fact refused: ' + f.error };
    const r = await io.cli([...f.args, '--session', await io.sid(), '--json'], f.body);
    if (!r.ok) return { deny: failed('fact', r) };
    await hook('learned', f.args.includes('--file'));
    const j = r.json || {};
    const title = flat(j.name || 'the fact').slice(0, 200);
    return { result: (j.id || 'The fact') + ' recorded: ' + title + '.' + (j.boardUrl ? ' ' + j.boardUrl : '') + leftLine(f.left) + (j.id ? savedLine(j.id, 'Saved for this project: ' + title + '.') : '') };
  }

  /* what this chat saved, taken back on the user's word */
  async function undo(input) {
    const id = input && typeof input.id === 'string' ? refCased(input.id) : '';
    const asked = /^[QL]-?\d+$/.test(id) ? id.replace('-', '') : '';
    const kept = asked ? await hook('keptBroughtBack', asked) : undefined;
    if (kept && kept.done) return kept.done;
    /* a label several records held is told apart by a key or its day, as the refusal says */
    const question = asked || isKeyed(id) || /^Q\d+@/.test(id);
    if (!question && !isNoteRef(id.split('@')[0])) return { deny: 'undo refused: id is the K-n of a ruling or fact, the record a note was put on (WS-n, T-n, TR-n, K-n), or the Q-n of a question you took back or whose answer you saved from ' + nameOf() + '\'s words' };
    const ref = (kept && kept.id) || asked || id;
    const at = typeof input.at === 'string' ? input.at.trim() : '';
    const r = await io.cli(['undo', ref, ...(at ? ['--at', at] : []), '--session', question ? await askerOf(ref) : await io.sid(), '--json']);
    if (!r.ok) return { deny: failed('undo', r) };
    const j = r.json || {};
    if (['question', 'answer'].includes(j.kind)) {
      await hook('broughtBack', j);
      await hook('changed');
      return { result: undoneQuestion(j) };
    }
    await hook('learned', true);
    await hook('changed');
    return { result: j.kind === 'note' ? 'Undone: the note on ' + j.id + ' is gone.'
      : 'Undone: ' + j.id + ' (' + flat(j.name) + ') is withdrawn.' + (j.restored && j.restored.length ? ' Back in force: ' + j.restored.join(', ') + '.' : '') };
  }

  /* The session ends its own open agent run on a task, one whose agent went silent, as that run's session (this id or
     an earlier one of this process); another session's run moves only by a take-over */
  async function endOwnRun(id, how, sid) {
    const r = await io.verb('taskRuns', { task: id }, sid);
    if (!r.ok) return { deny: 'task_update refused: the board did not read ' + id + '\'s runs (' + flat(r.error || 'no answer').slice(0, 200) + '). Nothing was ended.' };
    const open = (r.result && Array.isArray(r.result.runs) ? r.result.runs : []).filter((x) => x && !x.ended && x.worker === 'agent');
    const ids = new Set([sid, ...((await hook('ids')) || [])]);
    const mine = open.find((x) => ids.has(String(x.session)));
    if (!mine) {
      const other = open[0];
      return { deny: 'task_update refused: ' + id + (other ? ' has no open agent run of this session; run ' + other.run + ' (agent ' + flat(other.job || 'with no job name').slice(0, 80)
        + ') is another session\'s and moves only by a take-over on ' + nameOf() + '\'s word' : ' has no open agent run to end') + '. Nothing was ended.' };
    }
    const e = await io.verb('endRun', { run: mine.run, how }, mine.session);
    if (!e.ok) return { deny: 'task_update refused: ' + flat(e.error || 'the board did not end run ' + mine.run).slice(0, 300) + '. Nothing was ended.' };
    await hook('runEnded', mine, e.result);
    await hook('changed');
    return { said: 'ended run ' + mine.run + ' (agent ' + flat(mine.job || '').slice(0, 80) + ') ' + how.replace('_', ' ') };
  }

  async function task_update(input, cx = {}) {
    /* the board takes a move and a close's leftovers one call at a time, the move first */
    if (input && Array.isArray(input.moveSteps) && input.moveSteps.length && Array.isArray(input.leftovers) && input.leftovers.length) {
      const { moveSteps, ...rest } = input;
      const a = await task_update({ id: input.id, moveSteps }, cx);
      if (a.deny) return a;
      const b = await task_update(rest, cx);
      return b.deny ? { deny: a.result + '\n' + b.deny } : { ...b, result: a.result + '\n' + b.result };
    }
    const sid = await io.sid();
    let own = null;
    /* one board call */
    const { v: t, r, deny } = await saved('task_update', input, taskEditArgs, async (x) => {
      own ||= x.runEnded ? await endOwnRun(x.id, x.runEnded, sid) : null;
      if (own && (own.deny || !x.args.length)) return { ok: true };
      return io.cli(['task', 'update', x.id, ...x.args, '--session', sid, '--json'], x.stdin);
    });
    if (deny) return { deny };
    if (own && own.deny) return own;
    if (own && !t.args.length) return { result: own.said + leftLine(t.left) };
    const j = r.ok ? r.json || {} : noteLanded(r);
    if (!j) {
      /* a leftover the ladder refused carries the call that fits, worded in the tool's fields */
      const said = placeRefusal(r.out, 'task_update', true);
      if (said && cx.agentId === undefined) await hook('refused', 'the leftovers of ' + t.id + "'s close", said.call, said.free);
      return { deny: said ? said.deny + ' Nothing was filed or closed.' : failed('task_update', r) };
    }
    /* an asked move has no destination yet: its card and block follow under Step n */
    const moved = Array.isArray(j.moves) && j.moves.length ? 'moved ' + j.moves.map((m) => m.asked ? 'step ' + m.check + ' asked as ' + (m.asked.id || 'a question') : 'step ' + m.check + ' to ' + m.to + (m.step ? ' step ' + m.step : '')
      + (m.track ? ' on ' + m.track : '') + (m.inbox ? ' in the inbox' : '')).join(', ') : '';
    /* a third wake stores none and asks the user, as task edit's does under the place tool */
    const woke = j.edit && j.edit.placed && j.edit.placed.asked && j.edit.placed.asked.id ? j.edit.placed : null;
    const third = woke && cx.agentId === undefined ? await placementTold({ ...woke.asked, wake: woke.waits ? 'waits' : 'asked' }, cx.useId, t.id) : '';
    const said = [own ? own.said : '', moved, third,
      j.edit && !woke ? editWords({ ...j.edit, hand: j.edit.hand || j.hand }, ' unchanged') + (j.edit.placed && j.edit.placed.wake ? ', wakes ' + j.edit.placed.wake : '') + (j.leftovers ? '; ' + filedWords(j.leftovers) : '') : '',
      j.note ? 'noted on ' + t.id + amendedWords(j.note) : ''].filter(Boolean);
    /* the checklist after its checks, and where a note's "left for T-n" sentences were copied */
    const tail = [checksWords(j), j.note ? copiedWords(j.note) : '', j.note ? titleLine(j.note, true) : ''].filter(Boolean);
    const offer = j.note ? rewriteOffer(j.note, t.input.note, true) : '';
    const dropped = j.note ? droppedTexts(j.note, t.input) : [];
    await hook('taskMoved');
    await hook('changed');
    /* a take or a start brings the task's block, rulings with their words in it */
    const block = typeof j.block === 'string' ? j.block : '';
    const asked = cx.agentId === undefined ? await stepsAsked(j.steps, cx.useId) : '';
    /* only a note's sentences are copied: a close with no note copied nothing */
    return { result: ((said.join('; ') || (j.checks ? '' : t.id + ' unchanged')) + leftLine(t.left) + (tail.length ? '\n' + tail.join('\n') : '') + (block ? '\n' + block : '') + (offer ? '\n' + offer : '')
      + (dropped.length ? '\n' + droppedWords(t.id, dropped, true) : '') + (asked ? '\n' + asked : '')).trimStart(), copied: j.note ? (Array.isArray(j.note.copied) ? j.note.copied : null) : [] };
  }

  /* a filing the board asked about answers with its question's block; register returns no options, so the
     question is read for them. The go path rides a session's first asked filing */
  const pathTold = io.pathTold || new Set();
  async function placementTold(given, useId, work = 'it') {
    const { wake, path, ...asked } = given;
    const sid = await io.sid();
    const way = typeof path === 'string' && path && !pathTold.has(sid) ? path.trim() + ' ' : '';
    if (way) pathTold.add(sid);
    let q = asked;
    if (!Array.isArray(q.options)) {
      const s = await io.cli(['show', q.key || q.id, '--json']).catch(() => null);
      if (s && s.ok && s.json && Array.isArray(s.json.options)) q = { ...s.json, ...asked };
    }
    await hook('placementAsked', { ...q, id: asked.id, key: asked.key, name: asked.name || q.name, ask: asked.ask || q.ask }, useId);
    await hook('changed');
    const letters = answerLetters(q);
    return (wake ? work + ' was woken twice in this inbox stay, so the board stored no third wake: ' + nameOf() + ' is asked where it goes, and it waits on their press. '
      : 'Nothing was created: ' + nameOf() + ' is asked where it goes, and their press creates it or not. ')
      + way + askResult(q, { letters, pick: q.pick, block: tellBlock(q, letters) });
  }
  /* each asked step of a close, a move or a handoff keeps its own card, `<tool_use_id>#<step>` */
  async function stepsAsked(steps, useId) {
    const out = [];
    for (const s of Array.isArray(steps) ? steps : []) {
      if (!s || !s.asked || !s.asked.id) continue;
      out.push('Step ' + s.step + ': ' + await placementTold(s.asked, useId ? useId + '#' + s.step : undefined));
    }
    if (out.length) await hook('landed');
    return out.join('\n\n');
  }

  /* found work filed through task create or task edit; the result says where the board put it */
  async function place(input, cx = {}) {
    const sid = await io.sid();
    const { v: p, r, deny } = await saved('place', input, placeArgs, (x) => io.cli([...x.argv, '--session', sid, '--json'], x.stdin));
    if (deny) {
      await hook('refused', input && typeof (input.task || input.name) === 'string' ? String(input.task || input.name).trim() : 'the work', 'place with what the refusal names');
      return { deny };
    }
    const asked = askedOf(r);
    if (asked) {
      await hook('landed', p.work);
      /* its question already went to the user: told once, so no second card */
      if (asked.wake === 'waits') return { result: p.work + ' already waits on the answer to ' + asked.id + ', which went to ' + nameOf() + ': no new wake until it comes.' };
      return { result: await placementTold(asked, cx.useId, p.work) + leftLine(p.left) + (r.err ? '\nNote: ' + r.err : '') };
    }
    if (!r.ok) {
      const said = placeRefusal(r.out);
      await hook('refused', p.work, said ? said.call : 'place with what the refusal names', Boolean(said && said.free));
      return { deny: said ? said.deny : failed('place', r) };
    }
    const j = r.json || {};
    /* a create takes no runBy, so it rides an edit of the new task */
    let run = '';
    if (p.runBy && j.id) {
      const b = await io.cli(['task', 'edit', j.id, '--run-by', p.runBy, '--session', sid, '--json']);
      if (!b.ok) run = '\nIts runBy was not set: ' + failed('task edit --run-by', b);
    }
    await hook('landed', p.work);
    await hook('changed');
    return { result: placedWords(j) + run + leftLine(p.left) };
  }

  /* a session records what a review read, and reads the coverage, without the CLI */
  const reviewed = (name, args) => async (input) => {
    const sid = await io.sid();
    const { v: a, r, deny } = await saved(name, input, args, (x) => io.cli([...x.args, '--session', sid]));
    if (deny) return { deny };
    return r.ok ? { result: r.out.trim() + leftLine(a.left) } : { deny: failed(name, r) };
  };

  async function handoff_write(input, cx = {}) {
    const v = handoffArgs(tidied(input), (await io.project()).projectDir);
    if (v.error) return { deny: 'handoff_write refused: ' + v.error };
    const sid = await io.sid();
    const mine = await io.held();
    const held = mine ? mine.track : null;
    let track = v.track || held;
    const payload = { ...v.payload };
    /* what the host holds back or adds: the depth, a write that waits, a line for the result */
    const before = (await hook('beforeHandoff', { payload, asked: v.asked }, cx)) || {};
    if (before.stop) return before.stop;
    const unwritten = async (r, what, sent, said = '') => (await hook('unwritten', failed(what, r), sent, said, cx))
      || { deny: failed(what, r) + (said ? '\n' + said : '') + '\nThe board did not confirm it, so keep the text of this handoff in your reply and call handoff_write again once the board answers.' };
    /* a session holding no track starts one from the focus, in the workstream named */
    let started = '';
    let key = track === held && mine ? mine.key || null : null;
    let name = track === held && mine ? mine.name || '' : '';
    const ws = track === held && mine ? mine.workstream : v.workstream;
    if (!track) {
      if (!v.workstream) return { deny: 'handoff_write refused: this session holds no track; name the track (track: TR-n) or the workstream to start one in (workstream: WS-n)' };
      name = threadNameOf(payload.focus);
      const n = await io.cli(['track', 'new', '--workstream', v.workstream, '--name', name, '--goal', payload.goal || payload.focus, '--session', sid, '--json']);
      if (!n.ok) return unwritten(n, 'Starting a track for the handoff', { workstream: v.workstream, ...v.payload }, (await hook('lostStart', n)) || '');
      track = n.json.id;
      key = n.json.key || null;
      await hook('took', track, key);
      started = 'Started ' + track + ' ' + name + ' in ' + v.workstream + '. ';
    }
    const was = await hook('letting', track);
    const began = Date.now();
    let r = await io.cli(['handoff', 'write', track, '--session', sid, '--json'], JSON.stringify(payload));
    /* a call the route lost may have landed, so the board is asked before anything is dropped or written again */
    let readBack = false;
    if (!r.ok) {
      const lost = await hook('lostWrite', { run: r, track, began, payload, started: !!started });
      if (lost && lost.json) { r = { ...r, ok: true, json: lost.json }; readBack = true; }
      else if (lost) return unwritten(r, 'handoff_write', { track, ...v.payload }, lost.said);
    }
    if (!r.ok) {
      await hook('kept', track);
      /* the board answered no (server/verbs/handoffs.mjs REFUSED), so nothing was written and
         nothing needs carrying; a track started for it stays held, so the next send lands on it */
      if (/the board refused this handoff and wrote nothing/.test(r.err)) {
        if (started) await hook('changed');
        /* a leftover the ladder refused carries the call that fits, worded as that step's own fields */
        const said = placeRefusal(r.out, 'handoff_write', true);
        return { deny: (said ? said.deny.replace(/^handoff_write refused: /, 'handoff_write: ') : 'handoff_write: ' + r.err.replace(/[.\s]+$/, '') + '.') + '\nFix what it names (a leftover: that step) and call handoff_write again; '
          + 'nothing needs carrying in your reply.' + (started ? '\n' + started + 'It stays with this session, so the next handoff_write lands on ' + track + '.' : '') };
      }
      if (!started) return unwritten(r, 'handoff_write', { track, ...v.payload });
      /* the track started for it carries nothing, so it is let go */
      await hook('letting', track);
      const d = await io.cli(['track', 'drop', track, '--reason', 'its first handoff did not write', '--session', sid, '--json']);
      if (!d.ok) {
        await hook('kept', track);
        return unwritten(r, 'handoff_write', { track, ...v.payload }, (await hook('lostDrop', d, track))
          || track + ', started for it, is still held: dropping it failed too (' + (d.err || 'exit ' + d.code) + ').');
      }
      await hook('dropped', track);
      return unwritten(r, 'handoff_write', { workstream: v.workstream, ...v.payload }, track + ', started for it, was dropped, so this session holds no track.');
    }
    const j = r.json;
    await hook('wrote', { json: j, track, key, name, workstream: ws, payload, was, readBack }, cx);
    /* the close hands over the track named as next, else this one, or an untaken track in its place */
    const nextTrack = j.nextTrack && j.nextTrack.id ? String(j.nextTrack.id) : '';
    const instead = nextTrack ? [] : (Array.isArray(j.untaken) ? j.untaken : []).map((t) => String((t && t.id) || '')).filter(Boolean);
    const laid = laidOutNote(j.laidOut, track, j.parkedTracks);
    const files = handoffFilesNote(j, true);
    /* a handoff folder's missing step or budget; never a refusal */
    const folders = handoffCheckLine(j.handoffChecks);
    if (folders) await hook('log', folders);
    /* a leftover asked of the user is a placement question, its card under the reply that pastes its block; the handoff landed */
    const asked = cx.agentId === undefined ? await stepsAsked(j.steps, cx.useId) : '';
    return { result: started + (readBack ? 'The board holds ' : 'Wrote ') + j.id + ' (' + j.status + ') on ' + track
      + (j.superseded && j.superseded.length ? ', superseding ' + j.superseded.join(', ') : '') + '.'
      + (j.released ? ' This session let ' + track + ' go with it.' : '')
      + leftLine(v.left) + (j.leftLine ? '\n' + j.leftLine : '')
      + (j.wrappedLine ? '\n' + j.wrappedLine : '')
      + (j.overLine ? '\n' + j.overLine : '')
      + (readBack ? '\nThe write\'s reply was lost, so this was read back from the board: its copy matches every part this call sent. The board keeps no request id, so it cannot show whether this call or another from this session with the same content wrote it. The write\'s own lines (removals, leftovers, inbox) are not here; `askerdo track show ' + j.id + '` prints the handoff.' + (j.keepStep ? ' ' + j.keepStep : '') : '')
      + (laid ? '\n' + laid : '')
      + ['leavesLine', 'reviewLine', 'waitsLine', 'silentLine', 'unpushedLine'].map((k) => (j[k] ? '\n' + j[k] : '')).join('')
      + (Array.isArray(j.verify) ? j.verify : []).filter((x) => x && x.ok === false).map((x) => '\nverify first: ' + x.path + ' FAILS: ' + (x.problems || []).join('; ')).join('')
      + (j.gitLine ? '\nWARNING: ' + j.gitLine : '')
      + (j.keptLine ? '\n' + j.keptLine : '')
      + inboxLines(Array.isArray(j.inbox) ? j.inbox : [], undefined, j.workstream).map((l) => '\n' + l).join('')
      + (j.untakenLine ? '\n' + j.untakenLine : '')
      + (j.warning ? '\nWARNING: ' + j.warning : '')
      + (files ? '\n' + files : '')
      + (folders ? '\n' + folders : '')
      + (before.note || '')
      + (asked ? '\n' + asked : '')
      + '\n\n' + (nextTrack ? 'The next session takes ' + nextTrack + ' (nextTrack), so its command is the one to hand over. ' : '')
      + 'Close your reply with this block exactly as written, just above the footer: never inline and never the kickoff text, which the resume prints.'
      + (instead.length ? ' When the next leg belongs on one of the untaken tracks above instead (' + instead.join(', ') + '), that track\'s block takes its place, worded the same; never both.' : '')
      + '\n\n' + (io.pickup ? io.pickup(nextTrack || track, nextTrack ? undefined : j.nextPc || payload.nextPc) : nextTrack ? resumeBlock(nextTrack) : resumeBlock(track, j.nextPc || payload.nextPc)) };
  }

  /* the live handoff patched in place, keeping its id; the ops are checked before any board call */
  async function handoff_update(input) {
    const { track: said, ...sent } = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    if (sent.ops && !Array.isArray(sent.ops)) sent.ops = [sent.ops];
    const { input: patch, left, error } = fitted('handoff_update', sent, (p) => {
      const problems = [...Object.keys(p).filter((k) => k !== 'ops').map((k) => 'unknown field "' + k + '"'), ...updateProblems(p)];
      return problems.length ? { error: problems.join('; '), problems } : {};
    });
    if (error) return { deny: 'handoff_update refused: ' + error };
    const named = typeof said === 'string' && /^TR-\d+(\.\d+)?$/i.test(said.trim()) ? said : '';
    if (said !== undefined && !named) left.push('track is TR-n or TR-n.m');
    const sid = await io.sid();
    const wrote = await hook('liveHandoff');
    const held = named ? null : await io.held();
    const track = (named && named.trim()) || (held && held.track) || wrote || '';
    if (!track) return { deny: 'handoff_update refused: this session holds no track and wrote no handoff; name the track (track: TR-n)' };
    const r = await io.cli(['handoff', 'update', track, '--session', sid, '--json'], JSON.stringify({ ops: patch.ops }));
    if (!r.ok) {
      if (!/the board refused this update and changed nothing/.test(r.err)) return { deny: failed('handoff_update', r) };
      /* resumed or closed since: the board names the holder and the note that reaches it */
      if (/no longer patched|a closed track/.test(r.err)) await hook('handoffGone', track);
      return { deny: 'handoff_update: ' + r.err.replace(/[.\s]+$/, '') + '.' };
    }
    const j = r.json || {};
    await hook('changed');
    const ch = j.changed && typeof j.changed === 'object' ? j.changed : {};
    const fails = (Array.isArray(j.verify) ? j.verify : []).filter((x) => x && x.ok === false && String(ch.verifyFirst || '').includes(x.path));
    const files = handoffFilesNote(j);
    return { result: 'Updated ' + j.id + ' (' + j.status + ') on ' + j.track + ' in place, keeping its id: ' + (Object.entries(ch).map(([k, x]) => k + ': ' + x).join('; ') || 'nothing changed') + '.' + leftLine(left)
      + fails.map((x) => '\nverify first: ' + x.path + ' FAILS: ' + (x.problems || []).join('; ')).join('')
      + (j.gitLine ? '\nWARNING: ' + j.gitLine : '') + (j.keptLine ? '\n' + j.keptLine : '') + (j.overLine ? '\n' + j.overLine : '') + (files ? '\n' + files : '') };
  }

  async function task_brief(input) {
    const { tasks, role, record } = input && typeof input === 'object' ? input : {};
    if (record !== undefined) {
      const one = refCased(record);
      if (!/^(?:[TKQ]-\d+(?:@\d{4}-\d{2}-\d{2})?|[0-9a-hjkmnp-tv-z]{8})$/.test(one)) return { deny: 'task_brief refused: record is one T-n, K-n or Q-n id' };
      const seen = await io.cli(['show', one, '--journal']);
      return seen.ok ? { result: seen.out } : { deny: failed('task_brief', seen) };
    }
    const ids = [tasks ?? []].flat().map(refCased);
    if (!ids.length || !ids.every((x) => /^(?:T-\d+(?:@\d{4}-\d{2}-\d{2})?|[0-9a-hjkmnp-tv-z]{8})$/.test(x))) return { deny: 'task_brief refused: tasks is a list of T-n ids' };
    if (typeof role !== 'string' || !/^\w/.test(role.trim())) return { deny: 'task_brief refused: role is the role your assignment names, such as implementation' };
    const r = await io.cli(['task', 'brief', ...ids, '--role', role.trim(), '--json']);
    return r.ok ? { result: r.json.text } : { deny: failed('task_brief', r) };
  }

  return { ask, reword, task_brief, override_request, note, answer, take_back, decide, fact, undo, task_update, place, handoff_write, handoff_update, placementTold,
    review_covers: reviewed('review_covers', reviewCoversArgs), coverage: reviewed('coverage', coverageArgs) };
}
