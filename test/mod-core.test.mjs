/* The mod's pure half: what the typed tools refuse before the
 * CLI is run, how the commands read their arguments, and the text they answer. */
import { slicePicture } from '../server/web/picture-draw.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pluginRoot } from '../lib/node-helpers.mjs';
import { parseAskerdo, askResult, localResult, bandModel, countTip, drawnText, homeBand, answerArgs, parseAnswer, filedWords, placeArgs, taskEditArgs, validateAsk, handoffArgs, SLOTS, askPrompt, questionsHeader, questionsModel, pinnedSplit, slotLine, cardMeta, chipGroups, chipHeader, rowParts, DEPTH_MARKER, MAIN_MARKS, depthReading, guardChip, guardOf, guardText, mainDepthNote, marksCrossed, parseGuard, readingFrom, agentChecks, flagLine, flagNote, footerOf, isHubShell, namesBoardId, replyChecks, receiptsOf, continueLineOf, handedOn, blockSettled, settleWords, reportsIn, dispatchRunBlock, agentTaskShell, isHubTaskWrite, isHubFactWrite, isHubBoardWrite, seamedEnv, forgedFiling, hubAnswers, namesQuestion, userMarked, runEndHow, heldOver, heldWaitOf, laneNote, latestLane, tasksOfDispatch, dispatchMissed, agentsModel, flightsRebuilt, paneMeasure, bgRebuilt, flightsKept, backgroundModel, runningNames, statusModel, taskBlocks, withDecisions, decisionsBlock, decisionNote, pointerNotes, pointerToast } from '../lib/mod-core.mjs';
import { overBudget, overLine, updateProblems, wrapHandoff } from '../lib/handoff-payload.mjs';
import { fitted, unlinked } from '../lib/leave-out.mjs';
import { RULE_TEXT } from '../server/verbs/profile-rules.mjs';

/* one payload per kind, as the ask tool sends it */
const KIND_ASKS = {
  look: { kind: 'look', name: 'the new cards', ask: 'Do the new cards look right?', blocking: false, where: 'this session\'s pane',
    try: [{ do: 'Press a tile', expect: 'it records' }, { do: 'Drag the pane narrow', expect: 'nothing clips' }], checked: ['four widths'], offscreen: ['the phone'] },
  choice: { kind: 'choice', name: 'the rings', ask: 'What should the rings show after a rewind?', blocking: true, pick: 'a', because: 'the limits are the account\'s',
    options: [{ type: 'a', option: 'Last seen', then: 'dimmed figures', catch: 'can trail' }, { type: 'b', option: 'Empty', then: 'no figures' }] },
  go: { kind: 'go', name: 'the release', ask: 'May I run the release?', blocking: true, pick: 'a', gates: ['T-9'],
    runs: [{ step: 'update the box' }, { step: 'push the public copy', oneWay: true }], unchecked: ['the late fixes'],
    options: [{ type: 'a', option: 'Go', then: 'it all runs' }, { type: 'b', option: 'Hold', then: 'nothing runs' }] },
  todo: { kind: 'todo', name: 'the store account', ask: 'Can you sign in to the store?', blocking: true, gates: ['T-9'], where: 'The store page', steps: ['Sign in', 'Accept the terms'], why: 'Only the owner can.' },
  general: { kind: 'general', name: 'a free one', ask: 'What should the row be called?', blocking: false, why: 'The name shows on every row.', steps: ['read the row'] },
};

test("the pure half imports only pure modules (the handoff check, the board's drawing, the left-undone matcher, the command splitter), so the hooks module (no Node) can load it", () => {
  const read = (...p) => readFileSync(join(pluginRoot, ...p), 'utf8');
  const froms = (f) => (f.match(/^\s*import\s.*$/gm) || []).map((l) => l.replace(/^.*from\s*/, ''));
  const src = read('lib', 'mod-core.mjs');
  const check = read('lib', 'handoff-payload.mjs');
  const pure = [['server', 'handoff-text.mjs'], ['server', 'web', 'draw.mjs'], ['server', 'web', 'feed.mjs'], ['lib', 'left-undone.mjs'], ['lib', 'proc-match.mjs'], ['lib', 'sender-words.mjs'], ['server', 'ask-text.mjs'], ['server', 'ask-shape.mjs'], ['server', 'session-name.mjs'], ['server', 'placement-work.mjs']].map((p) => read(...p));
  assert.deepEqual(froms(src), ["'./handoff-payload.mjs';", "'../server/web/draw.mjs';", "'../server/web/graph.mjs';", "'../server/web/picture-model.mjs';", "'../server/web/picture-draw.mjs';", "'../server/web/feed.mjs';", "'../server/ask-text.mjs';", "'../server/ask-shape.mjs';", "'../server/placement-work.mjs';", "'./left-undone.mjs';", "'../server/handoff-text.mjs';", "'./proc-match.mjs';", "'../server/session-name.mjs';", "'./sender-words.mjs';"]);
  /* the handoff check shares the board's text checks; the picture's two modules the board's drawing */
  assert.deepEqual(froms(check), ["'../server/handoff-text.mjs';", "'../server/placement-work.mjs';"]);
  const picture = [read('server', 'web', 'graph.mjs'), read('server', 'web', 'picture-model.mjs'), read('server', 'web', 'picture-draw.mjs')];
  assert.deepEqual(picture.map(froms), [[], ["'./graph.mjs';"], ["'./draw.mjs';"]]);
  /* the left-undone matcher reads the board's routing words from the pure handoff text */
  /* the feed words a task's run with the drawing's leftWords, as picture-draw does */
  pure.forEach((f, i) => assert.deepEqual(froms(f), i === 3 ? ["'../server/handoff-text.mjs';"] : i === 2 ? ["'./draw.mjs';"] : []));
  pure.push(...picture);
  for (const f of [src, check, ...pure]) assert.equal(/\bprocess\.|require\(/.test(f), false);
});

test('ask: a whole payload passes, and a composed pick token is stored as its letter', () => {
  const choice = (over) => ({ ...KIND_ASKS.choice, ...over });
  assert.equal(validateAsk(choice({ pick: '512b' })).payload.pick, 'b');
  assert.equal(validateAsk(choice({ pick: null, because: undefined })).payload.pick, null);
  assert.ok(validateAsk({ ...KIND_ASKS.general, options: undefined, pick: undefined }).payload, 'no options, no pick');
  /* a long ask passes whole, and a kept question's result names its length and the edit */
  const long = 'x'.repeat(401) + '?';
  assert.equal(validateAsk(choice({ ask: long })).payload.ask, long);
  assert.ok(['402', 'edits: "L2"'].every((w) => localResult('L2', choice({ ask: long })).includes(w)) && !localResult('L2', choice()).includes('Note:'));
  /* each kind's payload passes as sent; a long spoken ask passes with a note, which the result carries once */
  for (const p of Object.values(KIND_ASKS)) assert.deepEqual(validateAsk(p).payload, p, p.kind);
  assert.match(validateAsk({ ...KIND_ASKS.todo, options: KIND_ASKS.choice.options }).error, /options/, 'the board supplies a to do\'s answers');
  const wordy = validateAsk({ ...KIND_ASKS.general, ask: 'word '.repeat(30) + '?' });
  assert.equal(wordy.notes.length, 1);
  assert.equal(askResult({ id: 'Q5', name: 'n', warnings: wordy.notes }, { notes: wordy.notes }).split('Note:').length, 2);
});

const handoff = (over = {}) => ({
  focus: 'write the tests next', goal: 'the core and its tests', state:'Done: the core.\nNext: tests.', verifyFirst: [{ path: 'C:/src/repo', branch: 'main' }], ...over,
});

test('a handoff is saved with a missing part filled and a wrong name left out, and its budgets name the patch', () => {
  const rulings = ['no session starts the next leg itself', { id: 'R1', registered: 'Q61' }];
  assert.deepEqual(handoffArgs(handoff({ track: 'TR-3', rulings }), 'C:/here'), { track: 'TR-3', workstream: undefined, payload: handoff({ rulings }), left: [] });
  const bare = handoffArgs({ goal: 'the core and its tests', track: 'T-3' }, 'C:/here');
  assert.deepEqual([bare.track, bare.payload.focus, bare.payload.verifyFirst], [undefined, 'the core and its tests', [{ path: 'C:/here' }]]);
  assert.ok(bare.left.some((x) => x.includes('track')));
  assert.ok(handoffArgs({ track: 'TR-3' }, 'C:/here').error, 'one that says nothing of the work');
  /* the user's ask in chat leads whereWeWere */
  const chat = handoffArgs(handoff({ askedInChat: '"let\'s do a handoff and pick this up tomorrow"' }));
  assert.ok(chat.payload.whereWeWere.includes('let\'s do a handoff') && !('askedInChat' in chat.payload));
  /* a long bullet wraps under itself, twice if need be; a fenced line and one long word pass whole */
  const state = 'Done:\n- ' + 'a clause, '.repeat(90).trim() + '\n```\n' + 'y'.repeat(450) + '\n```\n' + 'z'.repeat(450);
  const wrapped = wrapHandoff(handoff({ state }));
  const lines = wrapped.payload.state.split('\n');
  assert.equal(wrapped.wrapped, 1);
  assert.ok(lines.length >= 8 && lines[1].startsWith('- ') && lines[2].startsWith('  ') && lines[3].startsWith('  '));
  assert.ok(lines.every((l) => l.length <= 400 || /^(y+|z+)$/.test(l)));
  assert.equal(wrapped.payload.state.split(/\s+/).join(' '), state.split(/\s+/).join(' '));
  /* a field over its budget is stored, and the handoff's line names the patch for each */
  const over = overBudget(handoff({ focus: 'f'.repeat(450), state: '\u00e9'.repeat(5200), whereWeWere: 'w'.repeat(5000) }));
  assert.deepEqual(over.map((x) => x.field), ['focus', 'state', 'whereWeWere']);
  /* bytes, not characters: a two-byte letter counts twice */
  assert.ok(over[1].size.startsWith('10400'));
  const fix = overLine(over, 'TR-9');
  assert.ok(['"op": "focus"', '"op": "state"', '"op": "whereWeWere"', 'TR-9'].every((s) => fix.includes(s)), fix);
  assert.equal(overLine(overBudget(handoff()), 'TR-9'), '');
  assert.equal(updateProblems({ ops: [{ op: 'focus', text: 'f'.repeat(300) }, { op: 'whereWeWere', text: 'shorter' }] }).length, 0);
});

/* a wrong or missing detail costs the call only that detail */
test('a call to a board tool is saved without its wrong parts, which are named, and never without what it is for', () => {
  const q = fitted('ask', { ...KIND_ASKS.choice, pick: 'z', junk: 1, gates: 't-12' }, validateAsk);
  assert.deepEqual([q.payload.kind, q.payload.gates, q.payload.pick, q.payload.options.length], ['choice', ['T-12'], undefined, KIND_ASKS.choice.options.length]);
  assert.ok(q.left.some((x) => x.includes('junk')) && q.left.some((x) => x.includes('pick')));
  assert.ok(fitted('ask', { kind: 'general' }, validateAsk).error, 'a question with no words');
  const start = fitted('task_update', { id: 't-13', status: 'in_progress', bogus: 1 }, taskEditArgs);
  assert.deepEqual([start.id, start.args, start.left.length], ['T-13', ['--in-hand'], 2]);
  const open = fitted('task_update', { id: 'T-13', leftovers: [{ name: 'Write the docs' }] }, taskEditArgs);
  assert.deepEqual(open.args, ['--check-add', 'Write the docs'], 'no leftover is lost when the task stays open');
  assert.ok(fitted('place', { task: 'x', name: 'New', description: 'words' }, placeArgs).error, 'a wrong task never becomes new work');
  const answered = (id, pick) => fitted('answer', { id, pick }, answerArgs);
  assert.deepEqual([answered('Q11', '11b').letter, answered('L1', 'L1a').letter, !!answered('Q11', '12b').error], ['b', 'a', true], 'an answer never lands on a question its token does not name');
  /* a record the board does not know leaves the links; a go answer keeps the gates it frees */
  assert.deepEqual(unlinked({ title: 'Tabs', tasks: ['T-1', 'T-999'] }, 'unknown task id: T-999'), { title: 'Tabs', tasks: ['T-1'] });
  /* a label several questions held is asked for again, never left out */
  assert.equal(unlinked({ ask: 'Again?', revisits: ['Q13'] }, 'revisits: Q13 names 2 questions, so send the key'), null);
  assert.equal(unlinked({ title: 'Tabs', tasks: ['T-5'] }, 'T-5 names 3 tasks, so send the key of the one you mean'), null);
  assert.deepEqual(['4k2m8p3a', 'T-5@2026-03-04', 'T5'].map((id) => !taskEditArgs({ id, note: 'n' }).error && !placeArgs({ name: 'n', description: 'd', after: [id] }).error), [true, true, false], 'what a refusal says to send is taken');
  assert.deepEqual(['4k2m8p3a', 'Q13@2026-03-04', 'Q-13'].map((id) => !validateAsk({ kind: 'general', name: 'n', ask: 'Go?', why: 'w', blocking: false, cites: [id] }).error), [true, true, false]);
  assert.equal(unlinked({ ask: 'Go?', options: [{ type: 'a', option: 'Go', go: true }], gates: ['T-999'] }, 'unknown task id: T-999'), null);
});

test('task_update maps to task update flags, the note riding the call, and leaves the rest to the board', () => {
  assert.deepEqual(taskEditArgs({ id: 'T-13', inHand: true, addLabels: ['x'], note: 'started' }),
    { id: 'T-13', args: ['--in-hand', '--add-label', 'x', '--note', 'started'], starts: true });
  /* the board stores three statuses: a start is a take, and each other old word is refused, naming the call that fits */
  assert.deepEqual(taskEditArgs({ id: 'T-13', status: 'in_progress' }).args, ['--in-hand']);
  assert.deepEqual(taskEditArgs({ id: 'T-13', description: 'Now two pages.' }).args, ['--description', 'Now two pages.']);
  for (const s of ['blocked', 'deferred']) assert.match(taskEditArgs({ id: 'T-13', status: s }).error, /open/);
  /* the dispatch opens an agent's run, so the agent tag is gone; runEnded ends the session's own run and leaves the task open */
  assert.match(taskEditArgs({ id: 'T-13', agent: 'api-builder' }).error, /unknown field "agent"/);
  assert.deepEqual([taskEditArgs({ id: 'T-13', runEnded: 'handed_on' }).runEnded, !!taskEditArgs({ id: 'T-13', runEnded: 'finished' }).error], ['handed_on', true]);
  /* a done step takes a word, as the tool's schema offers */
  assert.deepEqual([taskEditArgs({ id: 'T-13', checks: { done: [1, { step: 3, word: 'read in the log' }] } }).args,
    !!taskEditArgs({ id: 'T-13', checks: { done: [{ step: 3 }] } }).error], [['--check-done', '1', '--check-done', '3: read in the log'], true]);
  /* a step's move rides stdin as --move-steps */
  const mv = taskEditArgs({ id: 'T-13', moveSteps: [{ check: 2, onto: 'T-5' }] });
  assert.deepEqual([mv.args, JSON.parse(mv.stdin)], [['--move-steps'], [{ check: 2, onto: 'T-5' }]]);
  /* a move the board asks of the user carries here, its real place on the held track */
  const asked = { check: 2, runBy: 'fork', tier: 3, track: 'TR-2', whyElsewhere: 'the tray owns it', here: { before: ['T-9'] },
    problem: 'the tray icon is cut off on a small screen', change: 'draw it smaller', ifDropped: 'it stays cut off' };
  assert.deepEqual([JSON.parse(taskEditArgs({ id: 'T-13', moveSteps: [asked] }).stdin)[0].here, !!taskEditArgs({ id: 'T-13', moveSteps: [{ ...asked, here: { at: 'T-9' } }] }).error],
    [{ before: ['T-9'] }, true]);
  /* the board's third wake answers asked as the question object */
  assert.match(filedWords([{ id: 'T-4', inbox: true, wake: 'next-session', asked: { id: 'Q-7', key: 'k', name: 'n', ask: 'a?' } }]), /with the user as Q-7\)/);
  /* a take-over rides a take in hand or a close, never alone */
  assert.deepEqual([taskEditArgs({ id: 'T-13', inHand: true, takeOver: true }).args, !!taskEditArgs({ id: 'T-13', takeOver: true }).error,
    taskEditArgs({ id: 'T-13', status: 'done', takeOver: true }).args.includes('--take-over')], [['--in-hand', '--take-over'], true, true]);
  assert.match(taskEditArgs({ id: 'WS-1', status: 'open' }).error, /id is a T-n id/);
  assert.match(taskEditArgs({ id: 'T-1' }).error, /nothing to change/);
  assert.equal(taskEditArgs({ id: 'T-1', note: 'only a note' }).starts, false);
});

test('/askerdo 106b reads the token, the spaced forms and an optional quoted note', () => {
  assert.deepEqual(parseAnswer('106b'), { id: 'Q106', letter: 'b', note: undefined });
  assert.deepEqual(parseAnswer('Q106 b "files are the truth"'), { id: 'Q106', letter: 'b', note: 'files are the truth' });
  assert.deepEqual(parseAnswer('106 a because'), { id: 'Q106', letter: 'a', note: 'because' });
  for (const bad of ['', 'b', '106', '106bc', 'Q106B']) assert.match(parseAnswer(bad).error, /Usage: \/askerdo 106b/, bad);
  /* each token in the line is its own answer; a quoted token stays note text */
  assert.deepEqual(parseAnswer('L1a L2a').more, [{ id: 'L2', letter: 'a', note: undefined }]);
  const two = parseAnswer('155a "like 154a" 156b because');
  assert.deepEqual([two.note, two.more.map((x) => [x.id, x.letter, x.note])], ['like 154a', [['Q156', 'b', 'because']]]);
  /* a later token takes the first's spaced forms, and a connector between tokens is no note */
  for (const line of ['155 a 156 b', 'Q155a and Q156 b', '155a, 156b']) {
    const r = parseAnswer(line);
    assert.deepEqual([r.note, r.more.map((x) => [x.id, x.letter, x.note])], [undefined, [['Q156', 'b', undefined]]], line);
  }
  assert.equal(parseAnswer('155a and 156b and why').more[0].note, 'and why');
});

test('the answer tool reads a board question or a kept label, a letter or a note, or a drop', () => {
  assert.deepEqual(answerArgs({ id: 'L2', pick: 'a' }), { id: 'L2', letter: 'a', note: undefined, drop: false });
  assert.equal(answerArgs({ id: '106', note: 'neither' }).id, 'Q106');
  for (const bad of [{ id: 'T-1', pick: 'a' }, { id: 'Q1' }, { id: 'Q1', pick: 'ab' }, { id: 'Q1', pick: 'a', drop: true }]) assert.ok(answerArgs(bad).error, JSON.stringify(bad));
});

/* ---- the Needs-you band ---- */

test('band: the model carries answer tokens, the pick, the overflow and the counts', () => {
  const qs = Array.from({ length: 8 }, (_, i) => ({ id: 'Q' + (100 + i), name: 'n\n' + i, blocking: i === 0,
    subscribers: ['s'], options: [{ type: 'a', option: 'x' }, { type: '', option: 'panel' }], pick: 'a' }));
  const m = bandModel({ questions: qs, shelfRows: [{ status: 'waiting' }, { status: 'parked' }], sid: 's' });
  assert.equal(m.questions.length, 6);
  assert.equal(m.more, 2);
  assert.equal(m.total, 8);
  assert.deepEqual(m.questions[0].answers, [{ letter: 'a', token: '100a', option: 'x', gets: '', catch: '' }]);
  assert.equal(m.questions[0].name, 'n 0');
  assert.equal(m.questions[0].mine, true);
  assert.equal(m.waiting, 1);
  /* the count line's card names what the count hides */
  assert.match(countTip(m), /^Q100 n 0 \(blocking\); Q101 n 1; .*; and 2 more$/);
  /* the drawn read says when the questions were not read */
  const read = (band) => drawnText({ drawn: { band: { at: 0, parts: ['the needs line'], ...band } }, part: 'band', now: 0 });
  assert.match(read({ model: { questions: [], total: 2, unreadQuestions: true } }), /questions: 2, not read/);
  /* Home's drawn read lists none of the band's questions, since Home draws none */
  const pane = drawnText({ drawn: { pane: { at: 0, m: { tab: 'home', b: { model: m }, hm: homeBand(m) } } }, part: 'pane', now: 0 });
  assert.ok(!/Q100|questions: \d/.test(pane), pane);
  /* a told look carries its kind's two verdicts and what it has to try; a go counts its one-way steps */
  const [look, go] = bandModel({ questions: [{ ...KIND_ASKS.look, id: 'Q1' }, { ...KIND_ASKS.go, id: 'Q2' }] }).questions;
  assert.deepEqual([look.kind, look.answers.map((a) => a.token), look.pick, go.kind], ['look', ['1a', '1b'], null, 'go']);
  assert.ok(/\b2\b/.test(look.fact) && /\b2\b.*\b1\b/.test(go.fact) && look.lead.length === 1, JSON.stringify([look.fact, go.fact]));
});

test('questions pane: cards in the band order, rows with the pick starred, slots filled only, in order', () => {
  assert.deepEqual(SLOTS.map(([f]) => f), ['headline', 'whyPick', 'whyNot', 'undo']);
  const m = questionsModel({ more: 2, questions: [
    { id: 'Q106', name: 'store\nshape', blocking: true, gist: 'One or many?', crux: 'two writers', stakes: 'a migration', pick: 'b',
      boardUrl: 'http://askerdo.localhost:53265/abc/q/Q106',
      options: [{ type: 'a', option: 'one', getsYou: 'simple', costsYou: 'churn' },
        { type: 'b', option: 'many', getsYou: 'isolation', costsYou: '', undo: 'painful', headline: 'Each its own.', whyPick: ' ' },
        { type: '', option: 'a plain panel' }] },
    { id: 'Q107', name: 'small', blocking: false, options: [], track: 'TR-20', trackName: 'Settings in the pane', pc: 'laptop' },
  ] });
  assert.ok(questionsHeader(m).startsWith('4 ') && questionsHeader(m).includes('1 blocking'));
  assert.match(questionsHeader(questionsModel({})), /^No /);
  /* the count is this session's own, as the band's; the rest from elsewhere, said apart */
  const split = questionsModel({ sid: 's1', questions: [{ id: 'Q1', name: 'mine', session: 's1', blocking: true },
    { id: 'Q2', name: 'a blocker near', session: null, blocking: true }, { id: 'Q3', name: 'far', away: true, project: 'tides' }] });
  assert.deepEqual([split.own, split.elsewhere, split.blocking], [1, 2, 1]);
  assert.match(questionsHeader(split), /^1 .*\b2 from elsewhere/);
  /* the asleep ones ride apart, in no count, the waking record its own linked piece */
  const nap = questionsModel({ sid: 's1', local: 'http://127.0.0.1:5/' + 'a'.repeat(32) + '/', questions: [{ id: 'Q1', name: 'mine', session: 's1' }],
    asleep: [{ id: 'Q8', key: 'abcd2345', name: 'later', wake: 'until T-398 is completed', record: 'T-398' }, { id: 'Q9', name: 'far', wake: 'until Nov 20', project: 'tides' }] });
  assert.deepEqual([nap.own, nap.elsewhere, nap.cards.length, nap.asleep.map((q) => q.id), nap.asleep[1].project], [1, 0, 1, ['Q8', 'Q9'], 'tides']);
  assert.ok(nap.asleep[0].pieces.some((p) => p.text === 'T-398' && p.url) && !nap.asleep[1].pieces.some((p) => p.url));
  /* a sleeping row opens its question's page */
  assert.match(String(nap.asleep[0].href), /abcd2345/);
  const [c, d] = m.cards;
  assert.equal(c.name, 'store shape');
  assert.equal(c.crux, 'two writers');
  assert.equal(d.crux, '');
  /* whose track and which PC; a narrow card clips the track's name before its PC */
  assert.deepEqual([d.track, d.trackName, d.pc, c.track, c.pc], ['TR-20', 'Settings in the pane', 'laptop', undefined, undefined]);
  const where = (cols) => cardMeta(d, cols).find((p) => p.where).text;
  assert.ok(where(165).includes('Settings in the pane') && !where(20).includes('Settings') && where(20).includes('laptop'));
  /* one group per track and PC in the cards' order, the viewer's PC "this PC", its track own */
  const near = { track: 'TR-20', trackName: 'Settings in the pane', pc: 'Desk PC ' };
  const g = questionsModel({ here: { pc: 'desk pc', track: 'TR-20' }, questions: [
    { id: 'Q1', name: 'one', ...near }, { id: 'Q2', name: 'two', track: 'TR-21', pc: 'laptop' }, { id: 'Q3', name: 'three', ...near }] });
  const groups = chipGroups(g.cards, g.here);
  assert.deepEqual(groups.map((x) => x.rows.map((c) => c.id)), [['Q1', 'Q3'], ['Q2']]);
  assert.deepEqual([groups[0].chips.pc.text, groups[0].chips.track.own, groups[1].chips.pc.text, groups[1].chips.track.own], ['this PC', true, 'laptop', false]);
  /* under the pinned card the held track's come first, oldest first, then the rest blockers first */
  const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
  const o = questionsModel({ now: Date.now(), here: { track: 'TR-20' }, questions: [
    { id: 'Q9', name: 'pinned', track: 'TR-20' }, { id: 'Q5', name: 'old', track: 'TR-21', created: ago(90), away: true },
    { id: 'Q6', name: 'blocks', track: 'TR-22', blocking: true, created: ago(10), away: true }, { id: 'Q7', name: 'held', track: 'TR-20', created: ago(5) }] });
  assert.deepEqual(pinnedSplit(o.cards, undefined, o.here).rest.map((c) => c.id), ['Q7', 'Q6', 'Q5']);
  const away = questionsModel({ here: { track: 'TR-20' }, questions: [
    { id: 'Q6', name: 'blocks', blocking: true, away: true }, { id: 'Q7', name: 'held' }, { id: 'Q8', name: 'own blocker', blocking: true }] });
  assert.equal(pinnedSplit(away.cards, undefined, away.here).pinned.id, 'Q8', 'the default pin is its own blocker before one from elsewhere');
  /* the held track's own question pins over a blocker from another track the band also carries, its own blocker first */
  const mine = (more) => questionsModel({ here: { track: 'TR-20' }, questions: [
    { id: 'Q3', name: 'their blocker', track: 'TR-2', pc: 'laptop', blocking: true }, { id: 'Q4', name: 'held', track: 'TR-20' }, ...more] });
  assert.deepEqual([mine([]), mine([{ id: 'Q5', name: 'held blocker', track: 'TR-20', blocking: true }])].map((x) => pinnedSplit(x.cards, undefined, x.here).pinned.id), ['Q4', 'Q5']);
  /* chips drop whole as the room shrinks, the track's first; the name gives way before the id and age */
  assert.deepEqual([60, 12, 3].map((r) => chipHeader(groups[0], r).chips.map((c) => c.kind)), [['track', 'pc'], ['pc'], []]);
  /* another project's question groups apart under its project's chip, the last to drop */
  const far = chipGroups(questionsModel({ questions: [{ id: 'Q4', track: 'TR-21', pc: 'laptop', project: 'tides', away: true },
    { id: 'Q5', track: 'TR-21', pc: 'laptop', away: true }] }).cards, g.here);
  assert.deepEqual([far.length, chipHeader(far[0], 9).chips.map((c) => [c.kind, c.text])], [2, [['project', 'tides']]]);
  const row = rowParts({ ...g.cards[0], name: 'a long name that cannot fit', age: '2h' }, 20);
  assert.ok(row.cut && row.id === 'Q1' && row.age === '2h');
  /* a wide desktop row measures its words as the pane's Text draws them, wider than the system font:
     a name the system font fits is cut, at a whole word */
  const words = 'word '.repeat(40).trim();
  const sys = (s, wt) => paneMeasure(s, 14, wt) / 8.453;
  const wide = rowParts({ id: 'Q1', name: words }, 2 + sys('Q1', 600) + 1 + 1 + sys(words, 400) + 1, { surface: 'desktop' });
  assert.ok(wide.cut && /^(word )*word\u2026$/.test(wide.name), wide.name);
  /* each stored line of the why and the stakes is one list item */
  const two = questionsModel({ questions: [{ id: 'Q1', name: 'n', gist: 'One file\nor many?', stakes: '**Cost:** a\n- migration' }] }).cards[0];
  assert.deepEqual([two.gist, two.stakes].map((t) => t.split('\n').filter((l) => /^- \S/.test(l)).length), [2, 2]);
  assert.equal(d.stakes, '');
  assert.equal(c.url, 'http://localhost:53265/abc/q/Q106');
  assert.equal(d.url, '');
  assert.deepEqual(c.options.map((o) => o.token), ['106a', '106b'], 'only lettered options get a row');
  assert.deepEqual(c.options.map((o) => [o.pick, o.gets, o.catch]), [[false, 'simple', 'churn'], [true, 'isolation', '']]);
  assert.deepEqual(c.options[0].slots, []);
  assert.deepEqual(c.options[1].slots.map(slotLine), ['Each its own.', 'Undo: painful']);
  /* a question with no kind reads as a general one, its crux, gist lines, stakes and slots all kept */
  assert.deepEqual([c.kind, c.legacy, c.shape.decides, c.shape.why, c.shape.stakes, c.facts.waits.length > 0], ['general', true, 'two writers', ['One or many?'], ['a migration'], true]);
  assert.equal(askPrompt('503b'), 'Tell me more about 503b before I pick.');
});

test('meter: nothing below 30 percent, the window at 30, the insistence at 40, none before a reading', () => {
  assert.deepEqual(MAIN_MARKS.map((m) => m.percent), [30, 40]);
  assert.equal(depthReading({ window: 200000 }), null);
  assert.equal(depthReading(undefined), null);
  const at = (p) => depthReading({ percent: p, tokens: p * 10000, window: 1000000 });
  assert.deepEqual(marksCrossed(at(29.9), []), []);
  assert.deepEqual(marksCrossed(at(41), [30]).map((m) => m.percent), [40]);
  assert.deepEqual(marksCrossed(at(41), [30, 40]), []);
  const both = marksCrossed(at(45), []);
  const note = mainDepthNote(at(45), both);
  assert.match(note, /^CONTEXT DEPTH \(main session\): 450k tokens/);
  /* the mark's own note names it, once */
  assert.equal(note.split('40 percent wrap line').length, 2);
  assert.match(note, /40 percent wrap line: start nothing new/);
  /* a jump past both still carries the 30 mark's rule and doc pointer */
  assert.match(note, /Also first crossed now: .*30 percent mark: .*handoff-timing\.md/);
  const step = readingFrom({ input_tokens: 10, cache_read_input_tokens: 299990, cache_creation_input_tokens: 0 }, 1000000);
  assert.equal(step.tokens, 300000);
  assert.equal(step.percent, 30);
  assert.equal(readingFrom({ input_tokens: 5 }, undefined), null);
});

test('guard: off unless opted in, the defaults 350k and 450k, the band line either way', () => {
  assert.deepEqual(DEPTH_MARKER, { soft: 350000, hard: 450000, remind: 25000 });
  const MAIN = { on: true, window: 30, wrap: 40 };
  assert.deepEqual(guardOf(null), { on: false, main: MAIN });
  assert.deepEqual(guardOf({ on: false, source: null, guard: null }), { on: false, main: MAIN });
  const g = guardOf({ on: true, source: 'thread', guard: { soft: 'x', hard: 500000 } });
  assert.deepEqual(g, { on: true, source: 'thread', soft: 350000, hard: 500000, remind: 25000, main: MAIN });
  assert.equal(guardChip(undefined), null);
  assert.match(guardChip({ on: false }).tip, /off; press to turn on$/);
  assert.match(guardChip(guardOf({ on: true, source: 'project', guard: {} })).tip, /on, soft 350k hard 450k from this project; press to turn off$/);
  assert.equal(guardText({ on: false }), 'The agent guard is off for this project. Turn it on with /askerdo guard on.');
  assert.ok(guardText(g).startsWith('The agent guard is on for this thread'));
  /* the source is the profile and record the setting came from */
  const via = (level) => guardText(guardOf({ on: true, source: { profile: 'deep-code', record: 'WS-3', level }, guard: {} }));
  assert.ok(via('project').startsWith('The agent guard is on for this project:'));
  assert.ok(via('workstream').startsWith('The agent guard is on through deep-code on WS-3:'));
  assert.ok(via('default').startsWith('The agent guard is on everywhere (your default profile deep-code):'));
  assert.deepEqual(parseGuard(''), { sub: 'show' });
  assert.deepEqual(parseGuard(' ON '), { sub: 'on' });
  assert.ok(parseGuard('later').error.startsWith('Usage: /askerdo guard'));
  assert.deepEqual(parseAskerdo('guard off'), { verb: 'guard', args: 'off' });
});

/* ---- the first telling and the contract checks ---- */

const H = '\u{1F64B}', G = '\u{1F7E2}', OK = '\u2705';
const ON = { emdash: true, forecast: true };

/* a reply with the question told in its emoji-led footer, the bullets right under */
import { hideTold, tellBlock, tellingParts } from '../lib/mod-core.mjs';
test('the desktop hide takes a question told in the footer with its bullets and table, and keeps the footer lead', () => {
  const a = ['\u{1f50e} \u{2600}\u{fe0f} \u{1f64b} **I\'ve filed Q1 (sample name length) on the e2e board for this check.**', '',
    '\u{1f64b} Needs you: **Should the sample record use a short name (1a, my pick) or a long name (1b)?**',
    '- **Test:** this is a sample question for the e2e check.',
    '- **Not blocking:** it\'s only a preference. If you leave it, nothing changes, because the pick isn\'t applied until you accept it.', '',
    '|type|option|what happens|catch|', '|-|-|-|-|', '|1a *|Short name|the record reads at a glance||', '|1b|Long name|the record says more|wraps on the band|', '',
    '\u{2753} **[1 open question](http://127.0.0.1:47960/r/z35ww76b)**: [Q1 (sample name length)](http://127.0.0.1:47960/r/z35ww76b)'].join('\n');
  /* these replies lost the header line, so the registered strings find the block; the gist bullets stay */
  const shown = hideTold(a, [{ id: 'Q1', name: 'sample name length', ask: 'Should the sample record use a short name (a, my pick) or a long name (b)?', options: [{ type: 'a' }, { type: 'b' }] }]);
  assert.ok(!/\b1[ab]\b|Should the sample/.test(shown) && shown.includes('Not blocking'), shown);
  assert.ok(shown.includes('\u{1f64b} Needs you') && shown.includes('filed Q1') && shown.includes('1 open question'), shown);
  /* the kept lead points at the card by the question's id, never a bare label */
  assert.ok(/\bQ1\b/.test(shown.split('\n').find((l) => l.includes('Needs you'))), shown);
  /* a reply with the label as a heading of its own, the question on the next line */
  const c = ['## \u{1f64b} Needs you:', '**L1 (sample color): Should the sample card be blue (L1a, my pick) or green (L1b)?**',
    '- **Test:** a sample question.', '', '|type|option|what happens|catch|', '|-|-|-|-|', '|L1a *|Blue|matches||', '|L1b|Green|stands out||'].join('\n');
  const label = hideTold(c, [{ id: 'L1', name: 'sample color', ask: 'Should the sample card be blue (a, my pick) or green (b)?', options: [{ type: 'a' }, { type: 'b' }] }]);
  assert.ok(!/L1a|Should the sample/.test(label) && /\bL1\b/.test(label), label);
  /* a reply with the crux glued under the ask, then the table */
  const g = ['\u{1f64b} Needs you: **Should the band draw short (2a, my pick) or tall (2b)?**', 'The box sits nearest the prompt.', '',
    '|type|option|what happens|catch|', '|-|-|-|-|', '|2a *|Short|fits||', '|2b|Tall|reads more||', '', 'Then the merge.'].join('\n');
  const glued = hideTold(g, [{ id: 'Q2', name: 'band height', ask: 'Should the band draw short (a, my pick) or tall (b)?', crux: 'The box sits nearest the prompt', options: [{ type: 'a' }, { type: 'b' }] }]);
  assert.ok(!/\b2[ab]\b|Should the band|nearest the prompt/.test(glued) && /Needs you.*\bQ2\b/.test(glued) && glued.includes('Then the merge'), glued);
  /* the pasted block hides from its header line through its table, whatever is inside it */
  const q = { id: 'Q542', name: 'the hide', ask: 'Cut from the header (a, my pick) or parse shapes (b)?', crux: 'Each new shape draws twice.', pick: 'a',
    revisits: ['Q84'], options: [{ type: 'a', option: 'Header' }, { type: 'b', option: 'Shapes' }] };
  const pasted = tellBlock(q).replace('Cut from', '**Q542 (the hide):** Cut from').replace('Each new', 'A line the reply put inside.\nEach new');
  const cut = hideTold('Done.\n\n\u{1f64b} **Needs you:** ' + pasted + '\n\n- **Why:** the reply\'s own gist\n\nThen the merge.', [{ ...q, name: 'the hide, reworded' }]);
  assert.ok(!/542[ab]|Cut from|draws twice|put inside|Reversal/.test(cut) && /Needs you.*\bQ542\b.*card/.test(cut), cut);
  assert.ok(cut.includes('own gist') && cut.includes('Then the merge') && cut.startsWith('Done.'), cut);
  /* the list goes with what is nested under it and its last line, the reply's next words stay; an older reply's table still hides */
  const rq = { id: 'Q9', kind: 'choice', name: 'the rows', ask: 'What should a long row do?', because: 'nothing is lost', pick: 'a', gates: ['T-1'],
    options: [{ type: 'a', option: 'Wrap', then: 'it grows', catch: 'taller' }, { type: 'b', option: 'Cut', then: 'it ends in dots' }] };
  for (const block of [tellBlock(rq), tellBlock(rq).split('\n').slice(1).join('\n'), '\u{2753} Q9 (the rows) \u00b7 Choice\n\n**What should a long row do?**\n\n|type|option|you get|\n|-|-|-|\n|9a *|Wrap|it grows|\n|9b|Cut|it ends in dots|']) {
    const left = hideTold('Done.\n\n\u{1f64b} **Needs you:**\n\n' + block + '\n\nThe merge waits too.', [rq]).split('\n').filter((l) => l.trim());
    assert.ok(left.length === 3 && /Needs you.*\bQ9\b/.test(left[1]) && left[2] === 'The merge waits too.', left.join('\n'));
  }
  /* an older reply's question with no answers to pick from hides whole too */
  const free = { id: 'Q10', kind: 'general', name: 'the name', ask: 'What should it be called?', why: 'It has no name. It needs one.', steps: ['Read the label'], options: [] };
  const old = '\u{2753} Q10 (the name) \u00b7 Question\n\n**What should it be called?**\n\n**Why:** It has no name. It needs one.\n\n**Steps**\n\n1. Read the label';
  assert.equal(hideTold(old + '\n\nThe merge waits too.', [free]).split('\n').filter((l) => l.trim()).length, 2);
  /* a reply with neither the header nor a registered string is left as it was */
  assert.equal(hideTold('Done.\n\nThe band stays short.', [q]), 'Done.\n\nThe band stays short.');
  /* fenced lines above the footer repeat the ask; they stay whole and only the footer's block folds */
  const w = { id: 'Q3', name: 'open the walk', ask: 'Will you open a session at C:/sample/worktrees/walk and send /askerdo resume TR-5 there (a, my pick), or skip it (b)?',
    pick: 'a', options: [{ type: 'a', option: 'Open' }, { type: 'b', option: 'Skip' }] };
  const fence = '`'.repeat(3);
  const reply = ['Ready.', '', 'Open a session at this folder:', fence + 'text', 'C:/sample/worktrees/walk', fence, 'Then send:', fence,
    '/askerdo resume TR-5', fence, '', '\u{1f64b} **Needs you:**', '', tellBlock(w)].join('\n');
  const parts = tellingParts(reply, [w]);
  assert.ok(parts.body.includes('worktrees/walk\n') && parts.body.includes('resume TR-5\n') && !parts.body.includes('card'), parts.body);
  assert.ok(/Q3.*card above/.test(parts.footer) && !/Q3a|Will you open/.test(parts.footer), parts.footer);
  /* the block carries the why for the phone and no empty catch column; the reply's own pointers go, one
     right above the block lending the mod's line its label, and the text drawn over the card says the card is below */
  const pq = { id: 'Q28', name: 'band rows', ask: 'Wrap (a, my pick) or cut (b)?', pick: 'a', gist: 'The rows cut long names today.',
    options: [{ type: 'a', option: 'Wrap', getsYou: 'whole names' }, { type: 'b', option: 'Cut', getsYou: 'dots' }] };
  const pb = tellBlock(pq);
  assert.ok(pb.includes('The rows cut long names') && !/catch/.test(pb), pb);
  const pp = tellingParts(['Filed it; Q28 is on the card above.', '', 'Q28 is on the card above.', '', '\u{1f64b} **Needs you:** Q28 is on the card above.', '', pb].join('\n'), [pq]);
  assert.deepEqual([/above/.test(pp.body), pp.body.split('Q28').length, pp.footer.split('\n').length, /Needs you.*Q28.*card/.test(pp.footer)], [false, 2, 1, true], JSON.stringify(pp));
  /* a look block (its verdicts from its kind, none in the told payload) and a free general block, which has no table, hide whole */
  for (const p of [KIND_ASKS.look, KIND_ASKS.general]) {
    const kq = { ...p, id: 'Q7' };
    const left = hideTold('Done.\n\n\u{1f64b} **Needs you:**\n\n' + tellBlock(kq) + '\n\nThen the merge.', [kq]).split('\n').filter((l) => l.trim());
    assert.ok(left.length === 3 && left[0] === 'Done.' && /Needs you.*\bQ7\b/.test(left[1]) && left[2] === 'Then the merge.', p.kind + ': ' + left.join('\n'));
  }
});

import { closedInbox, commitsIn, hubLauncherAt, inboxLeft, movesTrack } from '../lib/mod-core.mjs';
import { inboxLines } from '../server/handoff-text.mjs';
test('engagement: a board id in a prompt and a hub CLI call; a shell call that commits', () => {
  assert.ok(namesBoardId('look at T-304') && namesBoardId('Q12?') && namesBoardId('TH-3.2') && namesBoardId('pasted T-' + String.fromCharCode(0x2060) + '97'));
  assert.ok(!namesBoardId('a T-shirt and Q-tips'));
  assert.ok(isHubShell('node ~/.claude/askerdo/cli.mjs list') && isHubShell('node bin/askerdo.mjs show T-1'));
  assert.ok(!isHubShell('git status'));
  /* a seam root's own launcher, as a command may type it; any other cli.mjs stays invisible */
  const root = 'C:/My Box/.sandbox/store';
  try {
    hubLauncherAt(root);
    assert.deepEqual(['node "C:/My Box/.sandbox/store/cli.mjs" resume TR-1 --session s', 'node c:\\my box\\.sandbox\\STORE\\cli.mjs list', 'node "/c/My Box/.sandbox/store/cli.mjs" list',
      'node $ASKERDO_ROOT/cli.mjs list', 'node "${ASKERDO_ROOT}/cli.mjs" list', 'node $env:ASKERDO_ROOT/cli.mjs list', 'node %ASKERDO_ROOT%\\cli.mjs list',
      'node C:/other/proj/cli.mjs list', 'node "D:/My Box/.sandbox/store/cli.mjs" list', 'node "C:/x/My Box/.sandbox/store/cli.mjs" list', 'node ~/.claude/askerdo/cli.mjs list'].map(isHubShell),
      [true, true, true, true, true, true, true, false, false, false, true]);
    assert.ok(movesTrack('node "C:/My Box/.sandbox/store/cli.mjs" resume TR-1 --session s'));
    /* the guard reads the root's launcher as it reads the live one */
    assert.equal(forgedFiling('node "C:/My Box/.sandbox/store/cli.mjs" track capture --tier 2 --track TR-1 --name x --session S2', 'S1'), 'session');
    /* the variable in another letter case, a WSL path, and a root under the home folder as ~ or the home variable */
    hubLauncherAt('C:/Users/Pat/sbx/store', ['C:\\Users\\Pat']);
    assert.deepEqual(['node $env:askerdo_root/cli.mjs answer Q1 --pick b --user s', 'node /mnt/c/Users/Pat/sbx/store/cli.mjs list', 'node ~/sbx/store/cli.mjs answer Q1 --user s',
      'node $env:userprofile\\sbx\\store\\cli.mjs list', 'node ~/other/store/cli.mjs list'].map(isHubShell), [true, true, true, true, false]);
    assert.equal(forgedFiling('node ~/sbx/store/cli.mjs answer Q1 --pick b --user s1', 's1'), 'user');
  } finally { hubLauncherAt(undefined); }
  assert.ok(isHubShell('node ~/.claude/askerdo/cli.mjs list') && isHubShell('node bin/askerdo.mjs show T-1') && !isHubShell('node "C:/My Box/.sandbox/store/cli.mjs" list'));
  assert.ok(commitsIn('cd C:/x && git add -- a && git commit -m "T-1: a; b" -- a') && commitsIn('git -C C:/x merge --no-ff fix/lane'));
  assert.ok(commitsIn('git commit -m "docs: say when --dry-run helps"'), 'a flag in the message is not a flag');
  assert.ok(!['git log --grep commit', 'git merge --abort', 'git commit --dry-run', 'git merge-base a b', 'echo git commit', 'git merge --squash fix/lane'].some(commitsIn));
});

test('reply checks: dashes, the names line where the band draws, the footer; a raised hand and codes are never judged (design 4.6)', () => {
  assert.deepEqual(replyChecks({ answer: 'a \u2014 b', checks: ON }).map((s) => s.id), ['dash']);
  assert.deepEqual(replyChecks({ answer: 'a \u2014 b', checks: {} }), []);
  assert.deepEqual(replyChecks({ answer: 'x', all: 'y \u2013 z', checks: ON }).map((s) => s.id), ['dash']);
  const names = OK + ' **Done**\n\n\u2753 **[2 open questions](u)**: [Q1 a](u)';
  assert.deepEqual(replyChecks({ answer: names, checks: ON, band: true }).map((s) => s.id), ['names']);
  assert.deepEqual(replyChecks({ answer: names, checks: ON, band: false }), []);
  assert.deepEqual(replyChecks({ answer: 'There are no open questions.', checks: ON, band: true }).map((s) => s.id), ['names']);
  const stated = OK + ' ' + H + ' **Fixed**\n\n' + H + ' Needs you: the e2e run r06 waits on your look at T-304.';
  assert.deepEqual(replyChecks({ answer: stated, checks: { ...ON, ids: true } }), []);
  const off = OK + ' ' + G + ' **Fixed**\n\n## ' + H + ' Needs you: go?';
  assert.deepEqual(replyChecks({ answer: off, checks: ON }).map((s) => s.id), ['footer']);
  assert.equal(footerOf(off).glyph, H);
  assert.equal(footerOf('no footer here'), null);
  assert.deepEqual(replyChecks({ answer: off, checks: { forecast: false } }), []);
  /* a mid-arc status whose footer names the next step is no early handoff */
  const status = OK + ' ' + G + ' **Fixes landing**\n\nThe imported handoffs read back whole.\n\n' + G + ' Next up: the kickoff cut, then the pane chain.';
  assert.deepEqual(replyChecks({ answer: status, checks: ON, windowTold: false }), []);
  /* a resume command handed over while the session's work runs, the track held or let go from the shell */
  const early = (o) => replyChecks({ answer: '```text\n/askerdo resume TR-3\n```', checks: ON, ...o }).some((s) => s.id === 'resume-early');
  assert.deepEqual([early({ held: 'TR-3', running: '"lane" (agent, 2m)' }), early({ left: ['TR-3'], running: '"lane" (agent)' }), early({ held: 'TR-3' })], [true, true, false]);
  /* a reply past a one-liner opens with the cluster; a one-liner and a short conversational turn need none */
  assert.deepEqual(replyChecks({ answer: '**Fixed**\n\nThe band draws again.\n\n' + G + ' Next up: the merge.', checks: ON }).map((s) => s.id), ['no-cluster']);
  assert.deepEqual(replyChecks({ answer: 'Yes, 0.8.16 shipped it.', checks: ON }), []);
  assert.deepEqual(replyChecks({ answer: 'Good question. The band reads the board each minute.\n\nSo a press shows within that minute.', checks: ON }), []);
  /* each answer delivered before the reply is named somewhere in the turn's text */
  const owed = receiptsOf([{ raw: { kind: 'answer', id: 'Q52', name: 'answer receipts', pick: 'a' } }, { raw: { kind: 'answer', id: 'Q53', name: 'mark', note: 'n' } }]);
  assert.deepEqual(replyChecks({ answer: 'Got 52a (answer receipts) and Q53.', receipts: owed }), []);
  const miss = replyChecks({ answer: 'done', all: ['Got 52a.', 'done'].join(' '), receipts: owed });
  assert.deepEqual(miss.map((s) => s.id), ['receipt']);
  assert.ok(miss[0].say.includes('Q53') && !miss[0].say.includes('52a'));
  /* the cluster opens line 1 and the receipt is the rest of it or the next line; both checks pass, a later receipt flags */
  const body = '\n\n## ' + G + ' Next up: the merge.';
  assert.deepEqual(replyChecks({ answer: OK + ' ' + G + ' Got 52a (answer receipts) and Q53.' + body, checks: ON, receipts: owed }), []);
  assert.deepEqual(replyChecks({ answer: OK + ' ' + G + ' **Fixed**\nGot 52a and Q53.' + body, checks: ON, receipts: owed }), []);
  assert.deepEqual(replyChecks({ answer: OK + ' ' + G + ' **Fixed**\n\nThe band draws.\n\n- 52a and Q53 landed.' + body, checks: ON, receipts: owed }).map((s) => s.id), ['receipt']);
  /* an answer landing mid-turn is read in the text written after it, or the final reply */
  const receiptEarly = 'Reading the slip.\nThen the caller.';
  const lateFinal = 'Done.\nGot 52a (answer receipts).';
  const lateOwed = [{ token: '52a', after: lateFinal }];
  assert.deepEqual(replyChecks({ answer: lateFinal, all: [receiptEarly, lateFinal].join('\n\n'), receipts: lateOwed }), []);
  assert.deepEqual(replyChecks({ answer: 'Done.', all: [receiptEarly, 'Got 52a.', 'Done.'].join('\n\n'), receipts: [{ token: '52a', after: 'Got 52a.' }] }), []);
  const lateMiss = replyChecks({ answer: 'Done.\nAll merged.', all: [receiptEarly, 'Done.\nAll merged.'].join('\n\n'), receipts: [{ token: '52a', after: 'Done.\nAll merged.' }] });
  assert.ok(lateMiss.length === 1 && lateMiss[0].say.includes('52a'));
  /* a close's inbox id still unplaced flags unless the reply names it; the shell's Inbox line gives the ids */
  const shell = closedInbox('node ~/.claude/askerdo/cli.mjs track finish TR-7', ['TR-7 done.', 'Inbox (2): T-5 Docs (WS-1 Main); T-9 Fix (WS-1 Main).', 'Place each: ...'].join('\n'));
  assert.deepEqual(shell, { track: 'TR-7', ids: ['T-5', 'T-9'] });
  assert.deepEqual(replyChecks({ answer: 'T-5 waits on the user.', inbox: shell.ids }).map((s) => s.id + ' ' + s.say.includes('T-9') + s.say.includes('T-5')), ['inbox truefalse']);
  assert.equal(closedInbox('node ~/.claude/askerdo/cli.mjs track show TR-7', 'Inbox (1): T-5 a (WS-1 b).'), null);
  /* a line cut at ten says so, and the turn-end check reads the board's whole list */
  assert.equal(closedInbox('node ~/.claude/askerdo/cli.mjs track finish TR-7', 'Inbox (14): T-5 a (WS-1 b); and 13 more.').more, true);
  /* a due task is placed or woken again by the turn's end, naming it is not enough; one woken since passes */
  const closed = closedInbox('node ~/.claude/askerdo/cli.mjs track finish TR-7', 'Inbox (3): T-5 a (WS-1 b, due); T-6 c (WS-1 b, due); T-9 d (WS-1 b, wakes 2026-12-01).');
  assert.deepEqual(closed.due, ['T-5', 'T-6']);
  /* T-9, not yet due, owes nothing, not even a name */
  const left = inboxLeft(closed, [{ id: 'T-5', due: true }, { id: 'T-6', due: false }, { id: 'T-9', due: false }]);
  assert.deepEqual(left, { name: [], due: ['T-5'] });
  /* the close owes only its own workstream's due tasks; another's is named; one with the user passes */
  const rows = [{ id: 'T-5', due: true, workstream: { id: 'WS-2' } }, { id: 'T-6', due: true, asked: 'Q-9', workstream: { id: 'WS-1' } }, { id: 'T-9', due: false }];
  assert.deepEqual(inboxLeft(closed, rows, 'WS-1'), { name: ['T-5'], due: [] });
  /* a due task passes placed (gone from the inbox) or gated by this turn's ask */
  const own = (id) => ({ id, due: true, workstream: { id: 'WS-1' } });
  assert.deepEqual(inboxLeft(closed, [own('T-6')], 'WS-1'), { name: [], due: ['T-6'] }, 'T-5 placed');
  assert.deepEqual(inboxLeft(closed, [own('T-5'), own('T-6')], 'WS-1', ['T-6']), { name: [], due: ['T-5'] }, 'T-6 asked');
  /* the close's Inbox line owes what the check owes, and the check reads it back so with the board's read failed, text or JSON */
  /* the owed item carries its reason, description line and the board's call on its own line below the list (the line reads (a); b; and), so the parse holds */
  const offer = { call: 'place', tier: 3, track: 'TR-2', flags: '--tier 3 --track TR-2', hint: { track: 'TR-2', name: 'Docs' } };
  const two = [{ id: 'T-4', name: 'a', due: true, workstream: { id: 'WS-1', name: 'b' }, reason: 'waits on (a); b, due)', line: 'The docs lag', offers: [offer, { call: 'ask' }] },
    { id: 'T-7', name: 'c', due: true, workstream: { id: 'WS-2', name: 'd' } }];
  const lines = inboxLines(two, undefined, 'WS-1');
  const mine = lines.filter((l) => l.startsWith('- T-4 '));
  assert.ok(mine.length === 1 && mine[0].includes('waits on (a)') && mine[0].includes('task edit T-4 --tier 3 --track TR-2') && /ask the user/.test(mine[0]), mine.join('\n'));
  assert.ok(!lines.some((l) => l.startsWith('- T-7 ')), 'an away item is only named');
  assert.ok(!lines[0].includes('waits on'), 'the Inbox line keeps its items bare');
  const said = closedInbox('node ~/.claude/askerdo/cli.mjs track finish TR-3', 'TR-3 done.\n' + lines.join('\n'));
  const json = closedInbox('node ~/.claude/askerdo/cli.mjs track finish TR-3 --json', JSON.stringify({ id: 'TR-3', workstream: 'WS-1', inbox: two }));
  for (const c of [said, json]) assert.deepEqual(inboxLeft(c, null), { name: ['T-7'], due: ['T-4'] });
  assert.deepEqual(replyChecks({ answer: 'T-5 and T-9 wait.', inbox: left.name, due: left.due }).map((s) => s.id + ' ' + s.say.includes('T-5')), ['inbox-due true']);
});

test('agent checks: none with no rules in force, the state note and size rule by their profile keys; flag text', () => {
  const on = { rules: { 'dispatch.stateNote': true, 'dispatch.outputRule': true }, inject: false };
  assert.deepEqual(agentChecks({ prompt: 'Fix it.' }), [], 'no board, no rules, no checks');
  assert.deepEqual(agentChecks({ prompt: 'Fix it.', model: 'fable' }, on).map((s) => s.id), ['state', 'size']);
  assert.deepEqual(agentChecks({ prompt: 'Fix it.' }, { ...on, inject: true }).map((s) => s.id), ['state'], 'the injection carries the size rule');
  assert.deepEqual(agentChecks({ prompt: 'Fix it.' }, { ...on, rules: { 'dispatch.stateNote': false } }).map((s) => s.id), ['size']);
  assert.deepEqual(agentChecks({ prompt: 'Keep x-state.md. Final response under 2000 characters.' }, on), []);
  /* a '<lane>-state.md' placeholder names no note */
  assert.deepEqual(agentChecks({ prompt: '- State note: `docs/<your lane>-state.md`. Final response under 2000 characters.' }, on).map((s) => s.id), ['state']);
  assert.deepEqual(agentChecks({ prompt: 'Read your brief: docs/briefs/lane-6.md. Reply in at most 300 words.' }, on), []);
  /* a brief that runs tests carries the run clause of the testing line in force, in its own words */
  const ran = 'Keep x-state.md. Final response under 2000 characters. Run the tests.';
  const policy = (v) => [{ rule: 'tests.policy', text: RULE_TEXT['tests.policy'][v] }];
  const tests = (prompt, v = 'few') => agentChecks({ prompt }, { ...on, rules: { ...on.rules, 'tests.policy': v }, rows: policy(v) });
  assert.deepEqual(tests(ran + ' Run the quickest tests that catch what your change might break, and the full suite only when it reaches past them.'), []);
  /* or both halves in other words */
  assert.deepEqual(tests(ran + ' While working, run only the mod test files you touch; the whole suite only if your edit touches shared code.'), []);
  const bare = tests(ran);
  assert.deepEqual(bare.map((s) => s.id), ['tests']);
  assert.ok(/quickest/.test(bare[0].say) && !/run-tests\.md/.test(bare[0].say), bare[0].say);
  assert.ok(/before each commit/.test(tests(ran, 'thorough')[0].say));
  /* standard, the built-in default, defers to the project, so a brief's own run is the clause */
  assert.deepEqual([tests(ran + ' Run the full suite before each commit.', 'thorough'), tests(ran, 'off'), tests(ran, 'standard')], [[], [], []]);
  /* the injection carries the testing rule, so the reminder rides only a dispatch with it off */
  assert.deepEqual(agentChecks({ prompt: ran }, { ...on, inject: true, rules: { ...on.rules, 'tests.policy': 'few' }, rows: policy('few') }), []);
  /* a lane that edits nothing keeps no state note, by its agent type or its brief's own say */
  assert.deepEqual(['Explore', 'Plan'].map((t) => agentChecks({ prompt: 'Find it.', subagent_type: t }, on).map((s) => s.id)), [['size'], ['size']]);
  assert.deepEqual(agentChecks({ prompt: 'A read-only inventory of the parts. Final response under 2000 characters.' }, on), []);
  assert.deepEqual(agentChecks({ prompt: 'The sandbox is read only to lanes. Final response under 2000 characters.' }, on).map((s) => s.id), ['state']);
  /* a brief line against a rule in force is the agent's to settle, so it dispatches with no slip */
  const rows = [...policy('few'), { rule: 'short-checks', text: 'Short checks. No proof run twice.' }];
  const ok2 = 'Keep x-state.md. Final response under 2000 characters. ';
  assert.deepEqual(['Solid costs three passes.', 'Run the gate twice.'].map((b) => agentChecks({ prompt: ok2 + b }, { ...on, rows })), [[], []]);
  /* a brief that only names a test session runs no tests */
  assert.deepEqual(agentChecks({ prompt: 'Keep x-state.md. Final response under 2000 characters. A walk waits for the desktop test session.' }, on), []);
  const slips = agentChecks({ prompt: 'Keep x-state.md.' }, on);
  assert.equal(flagLine('the dispatch of a', slips), 'AskerDo: the dispatch of a: the brief has no output-size rule. Flagged, not rewritten.');
  assert.ok(flagNote([{ what: 'your last reply', slips: [{ say: 'em or en dashes' }] }]).includes('your last reply: em or en dashes.'));
  const twice = flagNote([1, 2].map(() => ({ what: 'the dispatch of Last lane', slips })));
  assert.equal(twice.split('the dispatch of Last lane').length, 2, 'a repeated dispatch is said once');
  assert.match(twice, /\b2\b/);
  /* the task's latest lane flags when it handed work on to another agent; a finished one, whatever its size, nothing */
  const ok = { prompt: 'Keep x-state.md. Final response under 2000 characters.' };
  const lane = (journal) => agentChecks({ ...ok, description: 'Fix lane 3' }, { ...on, lanes: [{ task: 'T-7', ...latestLane(journal) }] }).map((s) => s.id);
  const past = laneNote(300000, 'Fix lane 3', handedOn('Leg 1 done.\nCONTINUE: docs/fix-state.md'));
  assert.deepEqual(lane(past), ['lane T-7']);
  /* a leg under a new name carries the job on when its brief names the lane's state note, whatever marks sit round it */
  const leg = (prompt) => agentChecks({ prompt, description: 'Leg 2' }, { ...on, lanes: [{ task: 'T-7', ...latestLane(laneNote(300000, 'Fix lane 3', true, 'docs/fix-state.md')) }] }).map((s) => s.id);
  assert.deepEqual([leg('Carry on from **docs/fix-state.md**. Final response under 2000 characters.'), leg('Keep docs/prefix-state.md. Final response under 2000 characters.')], [['lane T-7'], []]);
  assert.deepEqual(lane(laneNote(460000, 'big but done', handedOn('CONTINUE: none'))), []);
  /* a finished lane in other words is finished; a next step is not */
  assert.deepEqual(['CONTINUE: done; nothing left in this lane', 'CONTINUE: lane complete', 'CONTINUE: done with S2; S3 next'].map(handedOn), [false, false, true]);
  assert.deepEqual(lane([past, laneNote(200000, 'Fix lane 4', false)].join('\n\n')), []);
  /* a run's end from the engine's word, and the last CONTINUE line itself */
  assert.deepEqual([runEndHow('failed', true), runEndHow('killed', false), runEndHow('completed', true), runEndHow(undefined, null), runEndHow('held', false)], ['failed', 'handed_on', 'handed_on', 'finished', 'handed_on']);
  assert.match(continueLineOf('a\nCONTINUE: one\nCONTINUE: leg 2, Part C\n'), /^CONTINUE: leg 2/);
  /* a run held on background work alone ends after the bound, unless the agent moved or the list ended it */
  const heldList = [{ id: 'a', status: 'running' }, { id: 'b', status: 'waiting' }, { id: 'c', status: 'running' }, { id: 'd', status: 'completed' }];
  const heldAt = (id, ago, moved = false) => ({ id, at: 100 * 60000 - ago * 60000, moved });
  assert.deepEqual(heldOver([heldAt('a', 31), heldAt('b', 20), heldAt('c', 40, true), heldAt('d', 40)], heldList, 100 * 60000), ['a']);
  /* only a sandbox session's settings shorten the bound */
  assert.deepEqual([heldWaitOf({ ASKERDO_SANDBOX_HOME: 'C:/s/home', ASKERDO_HELD_WAIT_MS: '120000' }), heldWaitOf({ ASKERDO_HELD_WAIT_MS: '120000' }), heldWaitOf(undefined)], [120000, 30 * 60000, 30 * 60000]);
  /* an ended run's task is settled once it closed, waits, another worker runs it, or a note came after the end;
     the settle words name its open step by number in the close, with takeOver only for this process's earlier id */
  const at = '2026-11-14T10:00:00.000Z';
  const blk = { id: 'T-5', name: 'Cut it', status: 'open', word: { is: 'ready', next: 'settle' }, steps: [{ n: 2, text: 'measure' }], notes: [] };
  assert.deepEqual([blockSettled(blk, at, ['s1']), blockSettled({ ...blk, word: { is: 'waiting' } }, at), blockSettled({ ...blk, word: { is: 'running', worker: 'session', session: 's1' } }, at, ['s1']),
    blockSettled({ ...blk, notes: [{ at: '2026-11-14T10:05:00.000Z', body: 'waits on Q3' }] }, at)], [false, true, false, true]);
  const said = settleWords([blk], [{ run: 4, job: 'cutter', how: 'finished', session: 's0', tasks: [{ id: 'T-5' }] }], ['s0']);
  assert.ok(said.includes('2. measure') && said.includes('"done": [2]') && said.includes('"takeOver": true'), said);
  /* a long name is cut at a word with a mark, so a cut inside its own parentheses reads as cut */
  const longName = 'Scratch: ' + 'several plain words '.repeat(4) + '(dropped afterwards, once the test ended and the sandbox board was removed)';
  const long = settleWords([{ ...blk, name: longName }], []);
  const kept = (/\((Scratch.*?)\.\.\.\): its last run/.exec(long) || [])[1] || '';
  assert.ok(kept.length > 50 && longName.startsWith(kept + ' '), long);
  /* a stopped agent's run left no report, so its words send the session to none; the same call stays */
  /* and they name where to read, its state note and branch */
  const stopped = settleWords([blk], [{ run: 5, job: 'cutter', how: 'handed_on', report: null, stateNote: 'docs/x-state.md', branch: 'worktree-agent-a1', tasks: [{ id: 'T-5' }] }]);
  assert.ok(/no report/.test(stopped) && !/against the report/.test(stopped) && stopped.includes('"done": [2]')
    && stopped.includes('docs/x-state.md') && stopped.includes('worktree-agent-a1'), stopped);
  /* a report reaches the session by a hand-back or a notification's own result, never the engine's interim or pointer words */
  const note = (id, result) => '<task-notification>\n<task-id>' + id + '</task-id>\n<status>completed</status>\n<result>' + result + '</result>\n</task-notification>';
  assert.deepEqual(reportsIn(['<agent-message from="walk-i">\nDone.', note('a1', 'This agent has not reported yet: it is waiting on its own background work.'),
    note('a2', 'This agent\'s report was delivered to you as a message from "walk-b".'), note('a3', '1. done.\nCONTINUE: none')].join('\n')), { names: ['walk-i'], ids: ['a3'] });
  /* the dispatch's last run line and run details */
  const det = dispatchRunBlock({ found: [{ task: 'T-5', runs: [{ run: 4, worker: 'agent', job: 'cutter', how: 'handed_on', ended: at, continueLine: 'CONTINUE: leg 2' }] }],
    job: 'cutter 2', place: { repo: '/r', branch: 'b', startCommit: 'abc1234' }, stateNote: 'docs/x-state.md', now: Date.parse(at) + 60000 });
  assert.ok(['Last run on T-5: agent cutter, handed on', 'CONTINUE: leg 2', 'start commit abc1234', 'docs/x-state.md', 'mcp__askerdo__task_update'].every((w) => det.includes(w)), det);
  /* hub task writes are matched; a read is not */
  /* a segment naming a scratch board inline, or asking for --help, writes no live board */
  const cli = 'node ~/.claude/askerdo/cli.mjs ';
  const hub = (s) => isHubTaskWrite(s.includes('cli.mjs') ? s : cli + s);
  assert.deepEqual(['task update T-5 --status done', 'check done T-5 2', 'note T-5 --body x', 'edge add T-5 T-6', 'task block T-5 --json', 'show T-5', 'note K-5 --body x',
    'ASKERDO_ROOT=/s/store ASKERDO_BOARD_URL=file:/s/b.db ' + cli + 'task update T-5 --status done', 'export ASKERDO_BOARD_URL=memory: && ' + cli + 'check done T-5 2',
    'ASKERDO_BOARD_URL=file:$S/b.db ' + cli + 'note T-5 --body x', 'ASKERDO_BOARD_URL=memory: ' + cli + 'show T-5 && ' + cli + 'edge add T-5 T-6', 'task update --help',
    'bash -c "' + cli + 'task update T-5 --status done"', 'export ASKERDO_BOARD_URL=memory: && env -u ASKERDO_BOARD_URL ' + cli + 'check done T-5 2'].map(hub),
    [true, true, true, true, false, false, false, false, false, true, true, false, true, true]);
  /* an environment naming a scratch board or a sandbox store lets the agent's writes through; a live board URL or the live store does not */
  assert.deepEqual([{ ASKERDO_ROOT: '/s/store' }, { ASKERDO_BOARD_URL: 'file:/s/b.db' }, { ASKERDO_ROOT: '/s/store', ASKERDO_BOARD_URL: 'https://board' }, { ASKERDO_ROOT: 'C:/Users/u/.claude/askerdo' }, {}]
    .map((env) => isHubTaskWrite(cli + 'task update T-5 --status done', seamedEnv(env))), [false, false, true, true, true]);
  /* reading the launcher file is no board write, a redirect after its path included; a live track write is one */
  assert.deepEqual(['cat ~/.claude/askerdo/cli.mjs 2>/dev/null | head -30', 'grep -n verb ~/.claude/askerdo/cli.mjs lib/x.mjs', cli + 'track new --workstream WS-1 --name x',
    'git add bin/askerdo.mjs lib/x.mjs', 'git commit -m "$(' + cli + 'note T-1 --body x)"']
    .map((s) => isHubBoardWrite(s)), [false, false, true, false, true]);
  /* an agent's shell keeps to notes, steps, the title and a close; anything more in the command, or another session's name, is none of it */
  const mine = (s) => { const got = agentTaskShell(s.includes('cli.mjs') ? s : cli + s, false, 'S1'); return got && got.map((c) => c.id + (c.closes ? ' closes' : '')).join(', '); };
  assert.deepEqual(['task update T-5 --check-done 2 --note "done; T-6 --let-go | next" --session "$CLAUDE_CODE_SESSION_ID" 2>/dev/null', cli + 'check strike T-5 2 --why x && ' + cli + 'note T-5 --body=x', 'task update T-5 --status=done',
    'task update T-5 --note x --in-hand', 'task update T-5 --note x --session S2', cli + 'note T-5 --body x; ' + cli + 'track drop TR-1', 'task update T-5 --status open', 'env -u CLAUDE_CODE_SESSION_ID ' + cli + 'task update T-5 --status done',
    'task edit T-5 --track TR-2', 'show T-5'].map(mine), ['T-5', 'T-5, T-5', 'T-5 closes', null, null, null, null, null, null, null]);
  /* and its fact and ruling writes; reading them stays open */
  const fact = (s) => isHubFactWrite(s.includes('cli.mjs') ? s : cli + s);
  assert.deepEqual(['knowledge new --title x', 'knowledge amend K-5', 'knowledge edit K-5 --name x', 'knowledge supersede K-5', 'decide --json', 'decisions --json', 'override decide 3 yes', 'show K-5',
    "$env:ASKERDO_BOARD_URL = 'file:C:/s/b.db'; " + cli + 'knowledge new --title x', 'decide --help', cli + 'decide --json && ' + cli + 'decide --help'].map(fact),
    [true, true, true, true, true, false, false, false, false, false, true]);
  /* a live filing carrying the user's mark, another session's id or a cleared session id passes the call off; the session's own and a scratch board's pass */
  const forged = (s) => forgedFiling(s.includes('cli.mjs') ? s : cli + s, 'S1');
  assert.deepEqual(['task create --tier 3 --track TR-2 --user S1 --name x', 'track capture --tier 2 --track TR-1 --name x --session S2',
    'env -u CLAUDE_CODE_SESSION_ID ' + cli + 'task create --tier 2 --name x', "$env:CLAUDE_CODE_SESSION_ID = ''; " + cli + 'track layout TR-2', 'answer Q4 --pick b --user S1',
    'task update T-1 --status done --leftovers --session S2', 'bash -c "' + cli + 'track finish TR-1 --leftovers inbox --user S1"',
    'task create --tier 2 --name x --session S1', 'task create --tier 2 --name x --session "$CLAUDE_CODE_SESSION_ID"', 'task update T-1 --status done --session S2',
    'ASKERDO_BOARD_URL=file:/s/b.db ' + cli + 'task create --user S1 --name x',
    'override decide 3 allow --user S1', 'override unscrub K-4 --user=S1', 'override request --json'].map(forged),
    ['user', 'session', 'env', 'env', 'user', 'session', 'user', '', '', '', '', 'override', 'override', '']);
  /* more of the command after the own filing changes nothing; another's id is found there as before */
  assert.deepEqual(['S1; cat x', 'S1&& ls', '"$CLAUDE_CODE_SESSION_ID"; ls', 'S2; cat x', 'S1; bash -c "' + cli + 'task create --session S2; ls"', 'S1; bash -c "' + cli + 'task create --session S2\nls"'].map((tail) => forged('track layout TR-1 --session ' + tail)),
    ['', '', '', 'session', 'session', 'session']);
  /* a later command's flags are its own; where the text may not split there, they count as the filing's */
  const own = 'task create --tier 2 --name "a; b" --session "$CLAUDE_CODE_SESSION_ID"';
  assert.deepEqual(['; ' + cli + 'show T-1 --session S2', ' && systemctl --user status', '; ' + cli + 'track layout TR-2 --session S2', '; bash -c "' + cli + 'task create --session S2"',
    ' 2>&1 --session S2', ' --why a\\; --session S2', ' --% ; --session S2', ' --why ‘a; b’ --session S2'].map((tail) => forged(own + tail)),
    ['', '', 'session', 'session', 'session', 'session', 'session', 'session']);
  /* a text no shell runs forges nothing; one a shell runs is read over its lines, after a read on the line and beside a scratch filing */
  const told = 'Seen:\n' + cli + 'task create --session S2\nrefused';
  assert.deepEqual(['git commit -m "' + told + '"; bash x.sh', 'note T-1 --body "' + told + '"', 'node -e "' + told + '"', "cat > x.md <<'EOF'\nIt's: bash -c \"" + told + '"\nEOF',
    'export ASKERDO_BOARD_URL=memory:; bash -c "' + told + '"'].map(forged), ['', '', '', '', '']);
  const two = cli + "task create --name 'two\nlines' --session S2";
  assert.deepEqual(['bash -c "' + two + '"', "pwsh -Command @'\n" + two + "\n'@", 'echo "' + told + '" | sh', 'S="' + told + '"; eval "$S"', 'show T-1; bash -c "' + cli + 'task create --session S2"',
    'ASKERDO_BOARD_URL=memory: ' + cli + 'task create --session S2; bash -c "' + cli + 'task create --session S2"'].map(forged), Array(6).fill('session'));
  /* a bare number and q5 are read as the board's answer verb reads them */
  assert.deepEqual(hubAnswers(cli + 'answer Q4 --pick b && ' + cli + 'drop --note "no" Q5 && ASKERDO_BOARD_URL=memory: ' + cli + 'answer Q6 --pick a && ' + cli + 'answer 5 --pick b; ' + cli + 'drop q07'),
    ['Q4', 'Q5', 'Q5', 'Q7']);
  /* the user's message names a placement question by its Q form, a token or its label; another record's number, or a bare number, does not */
  assert.deepEqual(['Q12 b', 'go with 12a', 'L3a', 'T-12 is done', 'Q120', 'run the 12 tests', '12', '12z', '12: do it now', '12:30 works', 'step 12: go'].map((t) => namesQuestion(t, 'Q12', 'L3', ['a', 'b', 'c', 'd'])),
    [true, true, true, false, false, false, false, false, true, false, false]);
  /* an /askerdo line the model starts may not carry the user's mark */
  assert.deepEqual(['12b', 'L1a', 'track capture inbox x', 'track finish', 'track park "r"', 'keep 3', ''].map(userMarked), [true, false, true, true, false, true, false]);
  /* the lane's tasks lead its prompt, else its brief, else the session's own runs of its job; a row, a range or a report's title is data */
  const brief = ['Intro', '# Brief (T-10)', 'As T-11 did.'].join('\n');
  const report = '# Review of T-12 and T-13\n| T-14 | a row |';
  const audit = { description: 'notes audit', prompt: 'Audit lane (T-8): read rows T-20 to T-30.\n\n| T-9 | handed on |\nRead docs/review.md first.' };
  assert.deepEqual(tasksOfDispatch(audit, [report]), ['T-8']);
  assert.deepEqual(tasksOfDispatch({ prompt: 'T-1, T-2, and T-3: compare with T-4.' }), ['T-1', 'T-2', 'T-3']);
  assert.deepEqual(tasksOfDispatch({ description: 'T-7 fix', prompt: 'Lane for T-8.\nSee T-9.' }, [brief]), ['T-7', 'T-8']);
  assert.deepEqual(tasksOfDispatch({ prompt: 'Read your brief: docs/b.md.' }, [brief]), ['T-10'], 'a prompt naming no task points at its brief');
  assert.deepEqual(tasksOfDispatch(audit, [report], ['T-5']), ['T-8'], 'the task the prompt names wins over a run of the same job');
  assert.deepEqual(tasksOfDispatch({ description: 'cutter', prompt: 'Carry on.' }, [], ['T-5']), ['T-5'], 'a prompt naming none takes its job\'s run');
  /* ids in the opening line's second sentence count when its brief's heading names them, after a colon too; a heading the opening line does not name stays data */
  const fixLane = { description: 'Fix lane: agent ends', prompt: 'You are the "agent ends" fix lane of TR-61 (Fixes before the next release). Your tasks are T-206, T-203 and T-202 on the board; read docs/b-brief.md.' };
  const laneBrief = '# Fix wave lane "agent ends": T-206, T-203 and T-202 on the LIVE board\nAs T-9 did.';
  assert.deepEqual(tasksOfDispatch(fixLane, [laneBrief]), ['T-206', 'T-203', 'T-202']);
  assert.deepEqual(tasksOfDispatch({ ...fixLane, prompt: fixLane.prompt.replace('T-203 and T-202', 'T-203') }, [laneBrief]), ['T-206', 'T-203'], 'a brief two lanes share gives each its own');
  assert.deepEqual(tasksOfDispatch({ prompt: 'You are the auditor.\nRead docs/review.md; T-12 asks.' }, [report]), [], 'ids further down never take a heading');
  assert.ok(dispatchMissed({ prompt: 'You are the auditor.\nRead docs/review.md; T-12 asks.' }, []).includes('T-12'));
  assert.deepEqual([dispatchMissed(fixLane, ['T-206']), dispatchMissed({ prompt: 'Look around.' }, [])], ['', '']);
  assert.deepEqual(agentChecks({ ...ok, description: 'Fix lane 3' }, { ...on, lanes: tasksOfDispatch(audit, [report]).map((task) => ({ task, ...latestLane(past) })) }).map((s) => s.id), ['lane T-8']);
  /* the brief gets each served task's block after the rulings, once; a task the board could not read is left out */
  /* a ruling's body and its amends ride the brief and the pointer */
  const k1 = { id: 'K-1', name: 'Whole pane', words: 'move it all', gist: 'Rows go first.', amends: ['Amended 2026-11-10 by s1: steps go on the checklist.'] };
  const ruled = decisionsBlock(['T-7'], [k1]);
  assert.ok(['Rows go first', 'steps go on the checklist'].every((s) => ruled.includes(s) && decisionNote(k1, 'the edit of a.js').includes(s)), ruled);
  /* a confirmed ruling is carried by its title and K-n; its words stay in the record */
  const sure = { ...k1, confirmed: true };
  assert.ok([decisionsBlock(['T-7'], [sure]), decisionNote(sure, 'the edit of a.js')].every((s) => s.includes('K-1') && s.includes('Whole pane') && !s.includes('move it all')));
  /* a long quote keeps whole sentences, never a word cut short */
  const longNote = decisionNote({ ...k1, words: 'Keep the rows. ' + 'x'.repeat(400) + ' tail.' }, 'the edit of a.js');
  assert.ok(longNote.includes('Keep the rows.') && !longNote.includes('tail') && !longNote.includes('...'), longNote);
  /* more than three records a call matches are one block and one counted toast */
  const many = ['K-1', 'K-2', 'K-3', 'K-4'].map((id) => ({ decision: { ...k1, id, name: 'Ruling ' + id }, why: 'the edit of a.js matches a.js' }));
  const block = pointerNotes(many, 'the edit of a.js');
  assert.ok(block.length === 1 && many.every((h) => block[0].includes(h.decision.id)) && !block[0].includes('Rows go first'), block[0]);
  assert.equal(pointerNotes(many.slice(0, 3), 'the edit of a.js').length, 3);
  assert.ok(/4 decisions/.test(pointerToast(many, 'the edit of a.js')) && pointerToast(many, 'the edit of a.js').includes('a.js'));
  const held = taskBlocks(['Task T-7 Fix\nNotes (1):\n- scope: the square confirms too', '']);
  const prompt = withDecisions(withDecisions('Lane for T-7.', ruled), held);
  assert.ok(prompt.indexOf('move it all') < prompt.indexOf('the square confirms too'), prompt);
  assert.equal(withDecisions(prompt, held), prompt);
  assert.equal(taskBlocks(['', null]), '');
});

test('agents: a load rebuilds the flights from the kept copy and the engine list, a helper counted under its dispatch; the background tasks the same way, the chip counting all of it by kind', async () => {
  const now = Date.parse('2026-11-07T01:35:00Z');
  const kept = [{ id: 'r5', job: 'Rehearsal', model: 'opus', calls: 9, tokens: 1000, start: now - 3600000 },
    { id: 'sp', job: 'Skills parts', model: 'opus', calls: 2, start: now - 1400000, end: now - 500000, done: true, parent: 'r5' },
    { id: 'gone', job: 'Ended while unloaded', model: 'opus', calls: 1, start: now - 900000 }];
  const listed = [{ id: 'r5', status: 'running', description: 'Rehearsal', contextWindowSize: 1000000 }, { id: 'qr', status: 'running', description: 'QR lane' }];
  const m = agentsModel(flightsRebuilt(kept, listed), null, now);
  assert.deepEqual([m.running, m.done], [2, 1]);
  /* the list's window of an agent's model rides on its flight */
  assert.deepEqual(flightsRebuilt(kept, listed).map((f) => f.win), [1000000, undefined, undefined, undefined]);
  const at = (id) => m.rows.findIndex((r) => r.id === id);
  assert.deepEqual([at('sp') - at('r5'), m.rows[at('sp')].under, m.rows[at('sp')].ended, m.rows[at('gone')].ended], [1, 1, false, true]);
  /* every running agent has a stop, whoever started it and foreground or not; a fresh one's bar is filled before its first tokens, an ended one's is not */
  const wave = agentsModel([{ id: 'p', job: 'Wave', start: now }, { id: 'k', job: 'Reviewer', start: now, parent: 'p' },
    { id: 'e', job: 'Refused', start: now, end: now, parent: 'p', done: true }, { id: 'fg', job: 'Foreground', start: now }], null, now).rows;
  assert.deepEqual(wave.map((r) => [r.id, r.stop, r.meter.source.split('<rect').length > 2]), [['p', true, true], ['k', true, true], ['e', false, false], ['fg', true, true]]);
  assert.match(m.rows[at('r5')].detail, /\b1h\b/);
  assert.deepEqual(flightsKept(flightsRebuilt(kept, [{ id: 'r5', status: 'completed' }]), []).flights, []);
  /* a Stop's list: a kept shell it still runs stays, a monitor it no longer runs has ended, a workflow only it names joins; its agents are the flights';
     a kept remote workflow it types "cloud session" stays */
  const bg = bgRebuilt([{ id: 'b1', kind: 'shell', job: 'npm test', start: now - 120000 }, { id: 'b2', kind: 'monitor', job: 'watch CI', start: now - 60000 },
    { id: 'w2', kind: 'workflow', job: 'Remote review', start: now - 30000 }],
  [{ id: 'b1', type: 'shell', status: 'running' }, { id: 'w1', type: 'workflow', status: 'running', description: 'Review' }, { id: 'r5', type: 'subagent', status: 'running' },
    { id: 'w2', type: 'cloud session', status: 'running' }], now);
  assert.deepEqual(bg.map((b) => [b.id, !!b.done]), [['b1', false], ['b2', true], ['w2', false], ['w1', false]]);
  assert.deepEqual(flightsKept([], bgRebuilt(bg, [], now)).bg, []);
  /* a foreground call the module wraps outlives a list that leaves it out, joins one naming its command, and
     one kept over a reload ends unlisted with no row; one still under the threshold draws nothing */
  const fgs = bgRebuilt([{ id: 'fg-a', kind: 'shell', fg: true, shown: true, job: 'Full suite', command: 'npm test', start: now - 5000 },
    { id: 'fg-b', kind: 'shell', fg: true, shown: true, reloaded: true, job: 'Lint', start: now - 5000 }], [{ id: 'x9', type: 'shell', status: 'running', command: 'npm test' }], now);
  assert.deepEqual(fgs.map((b) => [b.id, !!b.done]), [['fg-a', false]]);
  /* a command over the engine's limit, listed cut with its marker, joins the call's row too */
  const long = 'node x.mjs <<EOF\n' + 'y'.repeat(1200);
  const cut = bgRebuilt([{ id: 'fg-d', kind: 'shell', fg: true, shown: true, job: 'Payload', command: long.slice(0, 1000), start: now - 5000 }],
    [{ id: 'x8', type: 'shell', status: 'running', command: long.slice(0, 1000) + '... [+' + (long.length - 1000) + ' chars]' }], now);
  assert.deepEqual(cut.map((b) => b.id), ['fg-d']);
  assert.deepEqual(backgroundModel([...fgs, { id: 'fg-c', kind: 'shell', fg: true, job: 'ls', start: now - 100 }], now).rows.map((r) => [r.id, r.stop]), [['fg-a', false]]);
  /* a row takes its call's description; with none (a kept call's or the engine's list, which repeats the command), its
     command's work past the setup; no name or unfolded command shows a secret's value */
  const loopCmd = 'for W in 238 438; do rm -rf out/$W; node scripts/build.mjs --check; done';
  const leakCmd = 'GITHUB_TOKEN=ghp_x1 curl -H "Authorization: Bearer sk-9" https://u:pw7@h/x';
  const namedRows = backgroundModel(bgRebuilt([{ id: 'n1', kind: 'shell', job: 'Render the look rig', command: loopCmd, start: now - 9000 },
    { id: 'n2', kind: 'shell', job: loopCmd, command: loopCmd, start: now - 9000 }],
  [{ id: 'n1', type: 'shell', status: 'running' }, { id: 'n2', type: 'shell', status: 'running' },
    { id: 'n3', type: 'shell', status: 'running', description: leakCmd, command: leakCmd }], now), now).rows;
  const nameOfRow = (id) => namedRows.find((r) => r.id === id);
  assert.deepEqual([nameOfRow('n1').job, /^for\b|\brm\b/.test(nameOfRow('n2').job), nameOfRow('n2').job.includes('build')], ['Render the look rig', false, true]);
  assert.ok(['ghp_x1', 'sk-9', 'pw7'].every((v) => !(nameOfRow('n3').job + nameOfRow('n3').command).includes(v)), nameOfRow('n3').command);
  /* an interpreter's row is named from the script it runs; the stop and hold texts take the rows' mask */
  assert.deepEqual([/\bnode\b/.test(nameOfRow('n2').job), runningNames([{ id: 'wk', kind: 'workflow', job: leakCmd }], null).includes('ghp_x1')], [false, false]);
  const chip = statusModel({ now, agents: flightsRebuilt(kept, listed), background: bg }).segments.find((s) => s.key === 'agents');
  assert.equal(chip.pic.label, '5');
  assert.ok(['2 agents', '1 shell', '2 workflows'].every((k) => chip.tip.includes(k)), chip.tip);
  /* a workflow heads its group under Agents, its stop on its row; its agents (spawned under its call) sit under it with
     none of their own, a finished one kept; Background holds no workflow, and each running agent counts once, the workflow then not */
  const crew = flightsRebuilt([...kept, { id: 'wa', job: 'Read the tables', model: 'opus', calls: 3, tokens: 1000, start: now - 20000, wf: true, call: 'tu-w2' },
    { id: 'wb', job: 'Check the units', model: 'opus', calls: 1, start: now - 20000, end: now - 5000, done: true, wf: true, call: 'tu-w2' }], listed);
  const wbg = bg.map((b) => (b.id === 'w2' ? { ...b, call: 'tu-w2' } : b));
  const rows = agentsModel(crew, null, now, wbg).rows;
  const w = rows.findIndex((r) => r.id === 'w2');
  assert.deepEqual(rows.slice(w, w + 3).map((r) => [r.id, r.under, r.stop, r.done]), [['w2', 0, true, false], ['wa', 1, false, false], ['wb', 1, false, true]]);
  assert.deepEqual([rows.filter((r) => r.id === 'wa').length, backgroundModel(wbg, now).rows.some((r) => r.kind === 'workflow')], [1, false]);
  const wchip = statusModel({ now, agents: crew, background: wbg }).segments.find((s) => s.key === 'agents');
  assert.equal(wchip.pic.label, '5');
  assert.ok(['3 agents', '1 shell', '1 workflow'].every((k) => wchip.tip.includes(k)), wchip.tip);
  /* a day's finished agents: the chip's card keeps every running row and only the newest finished, its line still counting them all */
  const day = [{ id: 'run', job: 'Still at it', model: 'opus', calls: 1, start: now - 1000 },
    ...Array.from({ length: 150 }, (_, i) => ({ id: 'e' + i, job: 'Ended ' + i, model: 'opus', calls: 1, start: now - 9000, end: now - 5000, done: true }))];
  const dchip = statusModel({ now, agents: day }).segments.find((s) => s.key === 'agents');
  const drows = dchip.card.rows.map((r) => r.id);
  assert.ok(drows.includes('run') && drows.includes('e149') && !drows.includes('e0') && drows.length < 20, String(drows.length));
  assert.match(dchip.card.parts.map((x) => x.text).join(''), /150 done/);
  assert.equal(agentsModel(day, null, now).rows.length, 151);
  /* the newest eight by their end, not their start; a dispatch kept whole with its own agent; the line says how many more */
  const late = [{ id: 'run', job: 'Still at it', model: 'opus', calls: 1, start: now - 1000 },
    ...Array.from({ length: 20 }, (_, i) => ({ id: 'e' + i, job: 'Ended ' + i, model: 'opus', calls: 1, start: now - 90000 + i, end: now - 50000 + i, done: true })),
    { id: 'first', job: 'Ended last', model: 'opus', calls: 1, start: now - 99000, end: now - 100, done: true },
    { id: 'kid', parent: 'first', job: 'Its own agent', model: 'opus', calls: 1, start: now - 98000, end: now - 200, done: true }];
  const lchip = statusModel({ now, agents: late }).segments.find((s) => s.key === 'agents');
  const lrows = lchip.card.rows.map((r) => r.id);
  assert.deepEqual([lrows.length, lrows.includes('first') && lrows.includes('kid'), lrows.includes('e19'), lrows.includes('e14'), lrows.includes('e13')], [9, true, true, true, false]);
  assert.match(lchip.card.parts.map((x) => x.text).join(''), /\b14\b/);
});

test("Home draws the redrawn picture's three levels inside the pane's Svg limits, each press zone carrying its action, and a track past the limits whole in stacked pieces", async () => {
  const { panePicture } = await import('../lib/mod-core.mjs');
  const { pictureMockData } = await import('./helpers/picture-mock-data.mjs');
  const P = pictureMockData();
  const local = 'http://localhost:1/' + 'ab'.repeat(16) + '/';
  const draw = (V, columns = 51, data = P) => panePicture(data, V, { local, columns });
  const levels = [{ level: 0, ws: 'WS-12', tr: null, sel: 'ws:WS-7' },{ level: 1, ws: 'WS-12', tr: null, sel: 'pill:TR-12' }, { level: 2, ws: 'WS-12', tr: 'TR-12', sel: 'stn:T-675' }];
  for (const columns of [28, 166]) for (const V of levels) {
    const m = draw(V, columns), p = m.picture, at = columns + ' ' + JSON.stringify(V);
    assert.ok(p && p.pieces.length === 1 && p.pieces[0].source.length <= 131072 && p.width <= 4096 && p.height <= 4096, at);
    assert.ok(p.zones.length && p.zones.every((z) => z.act), 'every zone presses: ' + at);
    assert.ok(m.strip && m.legend.length && m.legend.every((e) => e.source && e.width > 0), at);
  }
  /* a station: a press selects and a second clears it, the strip's ↗ opening its task; the ground clears */
  const zone = (m, k) => m.picture.zones.find((z) => z.k === k).act;
  const first = zone(draw({ ...levels[2], sel: null }), 'stn:T-675');
  assert.deepEqual([first.kind, first.view.sel], ['select', 'stn:T-675']);
  const sel = draw(first.view), again = zone(sel, 'stn:T-675');
  assert.deepEqual([again.kind, again.view.sel, again.href], ['select', null, undefined]);
  assert.equal(sel.picture.clear.view.sel, null);
  assert.ok(sel.strip.board.kind === 'open' && /t-675/i.test(sel.strip.board.href), JSON.stringify(sel.strip.board));
  /* a pill's second press zooms in; the Overview crumb steps out */
  const pill = zone(draw(levels[1]), 'pill:TR-12');
  assert.deepEqual([pill.kind, pill.view.level, pill.view.tr], ['zoom', 2, 'TR-12']);
  assert.deepEqual([sel.crumbs[0].act.kind, sel.crumbs[0].act.view.level], ['zoom', 0]);
  /* a workstream the band did not carry zooms from the Overview, the pane reading it first, and "List them" opens the finished list */
  const other = draw(levels[0]);
  assert.deepEqual([zone(other, 'ws:WS-7'), other.strip.acts[0].act].map((a) => [a.kind, a.read, a.view.level, a.view.ws]), [['zoom', 'WS-7', 1, 'WS-7'], ['zoom', 'WS-7', 1, 'WS-7']]);
  assert.match(draw({ level: 2, ws: 'WS-12', tr: 'TR-3', sel: 'bead:TR-3' }).strip.acts[0].act.href, /#done$/);
  /* a picture past the Svg's limits draws whole as pieces stacked with no gap, each within them, its
     zones in the piece that draws them */
  const stacked = (m, at) => {
    const p = m.picture;
    assert.ok(p.pieces.every((q) => q.height <= 4096 && q.source.length <= 131072), at + ': ' + p.pieces.map((q) => q.height + ' px ' + q.source.length).join(', '));
    assert.ok(p.pieces.every((q, i) => q.top + q.over === (i ? p.pieces[i - 1].top + p.pieces[i - 1].height : 0) && q.over < 8) && p.pieces.at(-1).top + p.pieces.at(-1).height === p.height, at + ': no gap');
    const local = new Set(p.pieces.flatMap((q) => q.zones.map((z) => z.k + '@' + r2(z.y + q.top))));
    assert.ok(p.zones.every((z) => local.has(z.k + '@' + z.y)), at + ': each zone in its piece');
    /* each station's piece draws its id, so no part of the drawing is lost in the cut (a pipe press once lost all but its lines) */
    const drawn = (k) => p.pieces.some((q) => q.zones.some((z) => z.k === k) && q.source.includes('>' + k.slice(4) + '<'));
    assert.deepEqual([...new Set(p.zones.map((z) => z.k))].filter((k) => /^stn:/.test(k) && !drawn(k)), [], at + ': every station drawn');
    /* the frame's Svgs are as tall as the picture, within the 4 px its height rounds up to */
    const tall = p.frame.reduce((n, u) => n + u.height * u.count, 0);
    assert.ok(tall >= p.height && tall < p.height + 4, at + ': frame ' + tall + ' px for ' + p.height);
    return p;
  };
  const r2 = (x) => Math.round(x * 100) / 100;
  /* a track of 150 more stations on its main line draws every one (on the main line, since side work past eight
     stations folds to its count) */
  const big = JSON.parse(JSON.stringify(P));
  const spine = big.ws['WS-12'].tracks.find((t) => t.id === 'TR-12').spine;
  let prev = 'T-283';
  for (let i = 0; i < 150; i++) {
    const id = 'T-' + (9000 + i);
    big.tasks[id] = { id, key: id.toLowerCase(), tr: 'TR-12', ws: 'WS-12', name: 'Step ' + i + ' of a long line', st: 'waits', waits: [prev], cross: [], frees: [] };
    big.tasks[prev].frees.push(id);
    spine.push(id);
    prev = id;
  }
  const long = stacked(draw({ ...levels[2], sel: null }, 28, big), 'a long line');
  assert.ok(long.pieces.length > 2 && Object.keys(big.tasks).filter((id) => big.tasks[id].tr === 'TR-12' && big.tasks[id].st !== 'done').every((id) => long.zones.some((z) => z.k === 'stn:' + id)), long.pieces.length + ' pieces');
  /* its window opens on what is ready, and the later presses, then the earlier ones, pass every station, none cut */
  for (const full of [long, draw({ ...levels[2], sel: null }, 166, big).picture]) {
    const stations = (p) => p.zones.filter((z) => /^stn:/.test(z.k)), all = new Set(stations(full).map((z) => z.k)), whole = (z) => stations(full).some((x) => x.k === z.k && Math.abs(x.h - z.h) < 0.2);
    const walk = (from, side) => { const out = [from]; while (out.at(-1)[side] && out.length < 200) out.push(full.slice(out.at(-1)[side])); return out; };
    const down = walk(full.slice(null), 'later'), up = walk(down.at(-1), 'earlier');
    assert.ok(stations(down[0]).some((z) => big.tasks[z.k.slice(4)].st === 'ready') && !up.at(-1).earlier && !down.at(-1).later);
    assert.deepEqual([...all].filter((k) => !up.some((p) => stations(p).some((z) => z.k === k))), []);
    for (const p of [...down, ...up]) {
      assert.ok(p.height < full.height / 2 && p.pieces[0].source.length < 131072 && stations(p).every(whole), p.height + ' px');
      assert.equal(new Set([...stations(p)].map((z) => z.k)).size + p.above + p.below, all.size);
    }
  }
  /* a line with a press zone in every row never sends a later press back up */
  const rows = Array.from({ length: 40 }, (_, i) => [{ k: 'line', x: 0, y: i * 100 + 10, w: 50, h: 20 }, { k: 'stn:T-' + i, x: 60, y: i * 100 + 40, w: 50, h: 30 }]).flat();
  let at = null, top = -1;
  do { const cut = slicePicture({ h: 4000, w: 200, hits: rows, laid: [], font: '', pre: '' }, 960, at); assert.ok(cut.top > top, 'from ' + top + ' to ' + cut.top); top = cut.top; at = cut.later; } while (at);
  /* the shape (evening) draws whole at 238 and 438 px; a press on the pipe or on
     a row changes no piece above the pressed one and moves no row above it */
  const tasks = {}, add = (n, st, waits) => { tasks['T-' + n] = { id: 'T-' + n, tr: 'TR-13', name: 'Task ' + n + ' builds one part of the map editor, its layers and their tiles', st, waits: waits.map((w) => 'T-' + w), cross: [], frees: [] }; };
  const fan49 = [78, 2262, 2263, 2264, 2265, 2266, 2268, 2269, 2270, 2271, 2273, 2274, 2275, 2276, 2277, 2279, 2299], line13 = [2297, 72, 49, 237, 276, 282, 1999, 314, 2170, 2229, 2230];
  [...fan49, 2297, 2287, 2296, 2301, 2304, 2305, 2311, 2334, 2291, 2298, 2302, 2307, 2317, 2318, 2327].forEach((n) => add(n, 'ready', []));
  [2272, 2278, 2331].forEach((n) => add(n, 'now', []));
  add(72, 'waits', [2297]); add(2294, 'waits', [2310]); add(2310, 'waits', [2334]); add(2320, 'waits', [2311]); add(2322, 'waits', [2311]);
  add(49, 'waits', [...fan49, 2272, 2278, 2331, 2322, 72, 2311]); add(237, 'waits', [2287, 2294, 2296, 49, 2301, 2304, 2305]);
  add(276, 'waits', [2302, 2317, 2307, 2318, 2291, 2320, 2327, 2298, 237]); add(282, 'waits', [276]); add(1999, 'waits', [282]); add(314, 'waits', [1999]); add(2170, 'waits', [314]); add(2229, 'waits', [2170]); add(2230, 'waits', [2229]);
  for (const t of Object.values(tasks)) for (const w of t.waits) tasks[w].frees.push(t.id);
  const sp = line13.map((n) => 'T-' + n), tr13 = { id: 'TR-13', ws: 'WS-12', name: 'Map editor and tiles', state: 'active', words: 'active', open: 47, waiting: 14, ready: 30, running: 3, done: 319, spine: sp, from: null, doneRun: 319, junctions: [] };
  const T13 = { look: null, ov: [], ovLinks: [], ans: {}, tasks, ws: { 'WS-12': { id: 'WS-12', name: 'Editor', crit: { n: 12, from: sp[0], to: sp.at(-1), path: sp }, tracks: [tr13], links: [], out: [], in: [] } } };
  const V13 = { level: 2, ws: 'WS-12', tr: 'TR-13', sel: null };
  const piece = (q) => JSON.stringify([q.top, q.height, q.zones.map((z) => [z.k, z.x, z.y, z.w, z.h])]);
  // a zone no later zone covers at some point, nine across and every 4 px down, as the rig's hit check presses it
  const unreached = (zs) => zs.filter((z, i) => { const later = zs.slice(i + 1); for (let u = 1; u < 10; u++) for (let y = z.y + 2; y < z.y + z.h - 1; y += 4) { const x = z.x + z.w * u / 10; if (!later.some((o) => x > o.x - 1 && x < o.x + o.w + 1 && y > o.y - 1 && y < o.y + o.h + 1)) return false; } return true; }).map((z) => z.k);
  for (const columns of [28, 51]) {
    const plain = stacked(draw(V13, columns, T13), columns + ' plain');
    assert.ok(plain.pieces.length > 1 && Object.keys(tasks).every((id) => plain.zones.some((z) => z.k === 'stn:' + id)), columns + ': every task drawn');
    /* T-2311 waits on nothing, so it sits just above T-2322, the first task it feeds, joined by the line;
       its link on to T-2320, further down, stays a pipe */
    const y = (id) => plain.zones.find((z) => z.k === 'stn:' + id).y, rowsY = Object.keys(tasks).map(y).sort((a, b) => a - b);
    assert.equal(rowsY[rowsY.indexOf(y('T-2322')) - 1], y('T-2311'), columns + ': T-2311 is the row above T-2322');
    assert.ok(plain.zones.some((z) => z.k.startsWith('prt:dive:T-2311>')) && !plain.zones.some((z) => /^prt:.*T-2311.*T-2322|^prt:.*T-2322.*T-2311/.test(z.k)), columns + ': one pipe, on to T-2320');
    /* every row's id in its tab, across the pieces */
    const src = (q) => q.pieces.map((x) => x.source).join('');
    assert.deepEqual(Object.keys(tasks).filter((id) => !src(plain).includes('data-m="tab ' + id + '"')), [], columns + ': every row wears a tab');
    for (const k of ['prt:exit:T-2311>T-2320', 'stn:T-2311', 'stn:T-2317', 'stn:T-276']) {
      const z = plain.zones.find((x) => x.k === k), at = columns + ' ' + k;
      const p = stacked(draw(z.act.view, columns, T13), at), kept = new Set(p.zones.map((x) => x.k + '@' + x.y));
      /* the pressed row's folder closes in sky, a pressed pipe washed sky with no ring; every zone takes a press */
      const pid = k.slice(k.lastIndexOf(k.startsWith('prt:') ? '>' : ':') + 1), sky = (src(p).match(new RegExp('data-m="folder ' + pid + '">[^]*?stroke="([^"]+)"')) || [])[1];
      assert.ok(sky && !src(p).includes('data-m="tab ' + pid + '"') && !new RegExp('<rect[^>]*fill="none" stroke="' + sky + '"').test(src(p)), at + ': a closed folder, no ring');
      if (k.startsWith('prt:')) assert.match(src(p), new RegExp('data-m="pipe exit ' + pid + '[^>]*>[^]*?fill="' + sky + '" opacity='), at + ': the pipe tinted');
      assert.deepEqual(unreached(p.zones), [], at + ': every zone takes a press somewhere');
      const i = plain.pieces.findIndex((q) => z.y >= q.top && z.y < q.top + q.height);
      assert.deepEqual(p.pieces.slice(0, i).map(piece), plain.pieces.slice(0, i).map(piece), at + ': the pieces above');
      /* a press draws the frame from the sources the page loaded already, so the pane is never short while one loads */
      assert.deepEqual(p.frame.map((u) => u.source), plain.frame.map((u) => u.source), at + ': the frame sources');
      assert.ok(plain.zones.filter((x) => x.y <= z.y).every((x) => kept.has(x.k + '@' + x.y)), at + ': nothing at or above the pressed row moves');
    }
  }
});

test('the mark names this PC\'s version in both shapes; the board is behind only when older by number', async () => {
  const { statusModel, versionWords } = await import('../lib/mod-core.mjs');
  const mark = (elsewhere) => statusModel({ reading: { percent: 5 }, elsewhere, version: '0.8.10' }).mark;
  const away = mark({ blocking: 1, waiting: 0, questions: [{ id: 'Q7', name: 'port', blocking: true }] });
  assert.ok(mark({ blocking: 0, waiting: 0, questions: [] }).card.title.includes('0.8.10'));
  assert.ok(away.card.foot.includes('0.8.10'));
  /* 0.8.9 is older than 0.8.10, which a string compare gets wrong */
  assert.match(versionWords('0.8.10', '0.8.9').behind, /0\.8\.9.*0\.8\.10/);
  assert.match(versionWords('0.8.10', '0.8.8').board, /0\.8\.8/);
  for (const board of ['0.8.10', '0.9.0', 'unknown', undefined]) assert.equal(versionWords('0.8.10', board).behind, '', String(board));
  /* a release that left the board's code alone asks for no board update; an older board still needs one */
  assert.equal(versionWords('0.8.10', '0.8.8', '0.8.8').behind, '');
  assert.match(versionWords('0.8.10', '0.8.7', '0.8.8').behind, /0\.8\.7/);
  /* behind only on an older shipped commit; a commit off the record or none at all never nags */
  const { commitWords } = await import('../lib/mod-core.mjs');
  const shipped = [{ commit: '86b0d444' }, { commit: '2c5a27a0' }];
  const states = ['86b0d4441234', '2c5a27a0', 'abcdef12', null].map((c) => commitWords(c, shipped));
  assert.deepEqual(states.map((s) => s.state), ['step', 'behind', 'unrecorded', 'unknown']);
  assert.deepEqual(states.map((s) => !!s.behind), [false, true, false, false]);
  assert.match(states[1].behind, /2c5a27a0.*86b0d444/);
  assert.equal(commitWords('2c5a27a0', []).behind, '', 'no record compares nothing');
});

test('the drift line reads the conversion map: a dead pointer (never from a rule on default, which rides every project), a cite into a retired folder, a long rule line and a retired folder holding files again', async () => {
  const { driftOf } = await import('../lib/mod-core.mjs');
  const files = new Set(['docs/guide.md']);
  const map = { last: { source: 'run:r1', kind: 'run', at: '2026-11-01T10:00:00Z' }, rows: [
    { source: 'handoff/', kind: 'folder', fate: 'delete', sha: 'c1' },
    { source: 'handoff/RESULTS.md', kind: 'file', records: ['K-1'] },
    { source: 'docs/', kind: 'folder', fate: 'keep', why: 'the project\'s own docs' },
    /* a file kept by its own entry inside the retired folder */
    { source: 'handoff/KEEP.md', kind: 'folder', fate: 'keep', why: 'the user keeps it' },
  ] };
  files.add('handoff/KEEP.md');
  const rules = (cited, long) => [
    { rule: 'read-the-guide', text: 'Read `' + cited + '` before a change.', source: 'mine on D:/proj' },
    { rule: 'other-repo', text: 'Run `scripts/other-repo-tool.mjs` there.', source: 'mine on default' },
    { rule: 'wordy', text: 'x'.repeat(long), source: 'mine on default' },
    { rule: 'few-tests', text: 'y'.repeat(500), source: 'built in' },
  ];
  const off = driftOf({ rules: rules('docs/gone.md', 401), exists: (p) => files.has(p), map, listed: { 'handoff/': ['KEEP.md', 'NEW.md'] } });
  assert.deepEqual(off.dead.map((d) => d.path), ['docs/gone.md']);
  assert.deepEqual(off.long.map((l) => l.slug), ['wordy'], 'a built-in line is never flagged');
  assert.deepEqual(off.fresh, [{ folder: 'handoff/', names: ['NEW.md'] }]);
  assert.match(off.text, /handoff\/.*2026-11-01/, 'the nudge names the run it changed since');
  assert.ok(off.doctor);
  const cites = driftOf({ rules: rules('handoff/STATE.md', 10), exists: (p) => files.has(p), map, listed: {} });
  assert.deepEqual(cites.dead.map((d) => [d.path, d.retired]), [['handoff/STATE.md', true]], 'a cite into a retired folder');
  assert.equal(driftOf({ rules: rules('docs/guide.md', 400), exists: (p) => files.has(p), map, listed: { 'handoff/': [] } }), null);
  assert.equal(driftOf({ rules: rules('handoff/KEEP.md', 10), exists: (p) => files.has(p), map, listed: { 'handoff/': ['KEEP.md'] } }), null, 'the kept file is neither retired nor new');
  assert.equal(driftOf({ rules: rules('docs/guide.md', 400), exists: (p) => files.has(p), map: null, listed: {} }), null, 'no map, nothing retired');
});

import { beadPicture } from '../lib/pane-header.mjs';
import { NOW_KEY_ROW, namedSteps, rightNowModel, roadMarkPicture, roadPicture, selfRing, stepClaims, stepWindow } from '../lib/mod-core.mjs';
test('a commit subject naming a step claims it, and the window slides past the claimed step to the next open one', () => {
  const claims = stepClaims('T-12 steps 2 and 4, T-13 step 1-2: the meter');
  assert.deepEqual(claims, { 'T-12': [2, 4], 'T-13': [1, 2] });
  /* a state note's Done line claims for the task it names, every number; a bare one only for a run's one task */
  const note = '## Done\n- abc1234 T-12 steps 2 and 3: a\n- def5678 step 5: b';
  assert.deepEqual([namedSteps([], note, 'T-12', false), namedSteps([], note, 'T-13', true)], [[2, 3], [5]]);
  const steps = [1, 2, 3, 4, 5, 6].map((n) => ({ n, text: 's' + n, done: n === 1 || n === 6, ...(n === 6 ? { struck: 'not needed' } : {}) }));
  const w = stepWindow(steps, claims['T-12']);
  assert.deepEqual(w.segs.map((x) => x.state), ['done', 'claimed', 'current', 'claimed', 'open', 'struck']);
  assert.deepEqual([w.window.map((x) => [x.n, x.tone]), w.doneMore, w.toGoMore], [[[2, 'done'], [3, 'current'], [5, 'next']], 2, 0]);
  /* the default view is never blank; with nothing in work it names the track's next ready task */
  const idle = rightNowModel({ read: { cards: [], road: [{ id: 'T-1', name: 'a', is: 'done' }, { id: 'T-2', name: 'Tidy', is: 'ready' }] } });
  assert.ok(idle.idle.includes('T-2 Tidy') && idle.lines.length === 1, idle.idle);
  /* a track longer than a row with work near its start wraps into rows, one mark per task, nothing folded */
  const long = Array.from({ length: 186 }, (_, i) => ({ id: 'T-' + i, is: i === 3 ? 'ready' : i > 180 ? 'waiting' : 'done', ...(i === 3 ? { look: true } : i === 185 ? { review: true } : {}) }));
  const g = roadPicture(long, 438);
  const marks = (g.source.match(/<rect /g) || []).length + (g.source.match(/<circle [^>]*fill="none"/g) || []).length;
  assert.deepEqual([marks, g.height, 'fold' in g, /186 tasks/.test(g.alt)], [186, Math.ceil(186 / 62) * 7 - 2, false, true]);
  /* as the track bar, done work a review covers green, done work none covers yet dim green, a review task pink done or
     not, one waiting a pink ring as the header rail's station */
  const inks = roadPicture([{ id: 'T-1', is: 'done' }, { id: 'T-2', is: 'done', unreviewed: true }, { id: 'T-3', is: 'done', review: true }, { id: 'T-4', is: 'waiting', review: true }], 438).source;
  assert.deepEqual([...inks.matchAll(/<rect [^>]*class="([^"]+)"/g)].map((m) => m[1]), ['f-green', 'f-greenDim', 'f-pink', 's-pink']);
  /* the count line leads each count with the cells it counts, only the kinds present, a held finish its padlock;
     its key holds a row for every mark and the header's beads and meters, open by its own row key */
  const keyed = rightNowModel({ read: { cards: [], locked: true, road: [{ id: 'T-1', is: 'done' }, { id: 'T-2', is: 'done', unreviewed: true }, { id: 'T-3', is: 'ready' },
    { id: 'T-4', is: 'waiting' }, { id: 'T-5', is: 'running', review: true }, { id: 'T-6', is: 'running' }, { id: 'T-7', is: 'running', look: true }] }, open: [NOW_KEY_ROW] });
  /* the bold done count leads (all done work, reviewed or not), then only the work left, a kind with none absent;
     a running review and a running look count in hand, as the rail's blue bead and the key's bead */
  assert.deepEqual(keyed.facts.map((f) => [f.key, f.marks, f.n]), [['done', undefined, undefined], ['toReview', ['toReview'], 1], ['work', ['work', 'revRun', 'lookSky'], 3],
    ['togo', ['ready'], 2], ['lock', ['lock'], undefined]]);
  /* the grid draws the held finish's padlock on its last task to go (past the running ones), counted still as to go,
     its waiting ring gone from the line with its cell; the alt says the finish is held */
  const heldGrid = roadPicture(keyed.road, 438);
  assert.deepEqual([keyed.road.findIndex((t) => t.lock), (heldGrid.source.match(/class="s-pink"/g) || []).length, /finish held/.test(heldGrid.alt)], [3, 1, true], heldGrid.alt);
  /* with none to go (all done, or the rest running) the padlock sits in the slot after the last task, and the line keeps its swatch */
  for (const rest of ['done', 'running']) {
    const m = rightNowModel({ read: { cards: [], locked: true, road: [{ id: 'T-1', is: 'done' }, { id: 'T-2', is: 'done', unreviewed: true }, { id: 'T-3', is: rest }] } });
    const g = roadPicture(m.road, 438), locks = [...g.source.matchAll(/translate\(([\d.]+) [\d.]+\) scale\(0\.68\)/g)].map((x) => Number(x[1]));
    assert.deepEqual([locks, g.width, m.facts.at(-1).marks, /padlock after its last task/.test(g.alt)], [[23.5], 26, ['lock'], true], rest + ': ' + g.alt);
  }
  assert.deepEqual([keyed.facts[0].bold, /2 of 7/.test(keyed.facts[0].text), /in hand/.test(keyed.facts[2].text), keyed.key.groups.at(-1).rows[2].pic.n], [true, true, true, 3], keyed.facts.map((f) => f.text).join(', '));
  const keyRows = keyed.key.groups.flatMap((g) => g.rows);
  const allMarks = ['reviewed', 'toReview', 'work', 'left', 'ready', 'waiting', 'lookSky', 'lookAmber', 'lookDim', 'revDone', 'revRun', 'revToGo', 'lock'];
  assert.deepEqual([keyed.key.open, allMarks.filter((k) => !keyRows.some((r) => r.marks && r.marks.includes(k))), keyRows.filter((r) => r.pic).map((r) => r.pic.kind)],
    [true, [], ['bead', 'bead', 'bead', 'meter', 'meter', 'meter']]);
  /* the key's plate and dim green bead add up to the line's bold done count */
  const [plateRow, reviewRow] = keyed.key.groups.at(-1).rows;
  assert.deepEqual([plateRow.pic.bead, plateRow.pic.n + reviewRow.pic.n, beadPicture('reviewed', plateRow.pic.n).source.includes('>reviewed<')], ['reviewed', 2, true]);
  /* the key's cell is the grid's own */
  assert.ok(roadPicture([{ id: 'T-5', is: 'running', review: true }], 438).source.includes(roadMarkPicture('revRun').source.replace(/^.*<\/style>|<\/svg>$/g, '')));
  /* the key line is drawn in the grid's picture, a busy track's on one row at 436 px beside its ring and wrapped at 234, the pink
     entries short with the cell saying review, the alt text keeping every count in words; its press zone covers the line */
  const busy = [...Array.from({ length: 199 }, () => ({ is: 'done' })), ...Array.from({ length: 12 }, () => ({ is: 'done', unreviewed: true })),
    ...Array.from({ length: 10 }, (_, i) => ({ is: i < 5 ? 'ready' : 'waiting' })), { is: 'ready', look: true }, ...Array.from({ length: 28 }, () => ({ is: 'done', review: true })),
    { is: 'waiting', review: true }, { is: 'ready', review: true }].map((t, i) => ({ id: 'T-' + i, ...t }));
  const bf = rightNowModel({ read: { cards: [], road: busy } }).facts;
  const cap = (room) => roadPicture(busy, room, { facts: bf, open: false });
  const pink = bf.filter((x) => x.key === 'revOpen');
  assert.deepEqual([pink.map((x) => /review/.test(x.text)), pink.map((x) => /review/.test(x.said)), cap(436).lines, cap(234).lines.length > 1, bf.map((x) => x.key)],
    [[false], [true], [bf.length], true, ['done', 'toReview', 'togo', 'looks', 'revOpen']]);
  /* the headline counts the reviewed and the done reviews the line no longer names, bold; the swatches 7 px against the grid's 5 */
  assert.ok(bf.every((x) => cap(436).alt.includes(x.said)) && /font-weight="600"[^>]*>239 of 252 done</.test(cap(436).source) && cap(436).source.includes('scale(1.4)'), cap(436).alt);
  assert.deepEqual(cap(436).zones.map((z) => [z.k, z.w, z.y + z.h]), [['key', 436, cap(436).height]]);
  /* a row a worker, a gated task's rows waiting on you and counted on the facts line; a task that left done keeps its line a while */
  const now = 5e6;
  const read = { road: [{ id: 'T-1', is: 'done' }, { id: 'T-3', is: 'running' }], cards: [{ id: 'T-3', name: 'c', steps: [], gate: { id: 'Q9', name: 'q' },
    runs: [{ run: 1, worker: 'agent', agentId: 'ag-1', job: 'T-3 lane' }, { run: 2, worker: 'session', session: 's' }] }] };
  const m = rightNowModel({ read, sid: 's', now, finished: [{ id: 'T-1', name: 'a', sha: 'abc1234', at: now - 60000 }, { id: 'T-0', name: 'old', at: now - 3600000 }] });
  assert.deepEqual([m.board.map((r) => [r.name, r.state]), m.facts.some((f) => /1 waits/.test(f.text)), m.finished.map((f) => f.id)],
    [[['lane', 'gate'], ['This session', 'gate']], true, ['T-1']]);
  /* an agent that started twenty of its own shows a chip counting them all, red while one is past its limit; its card lists
     the ones that need you and folds the rest behind one line a press opens; the session's row takes the status line's reading */
  const crew = [{ id: 'ag-1', job: 'sweep', start: now - 60000, tokens: 100000, win: 1000000 }, ...Array.from({ length: 20 }, (_, i) => ({ id: 'k' + i, job: 'k' + i, parent: 'ag-1', start: now,
    tokens: i === 3 ? 900000 : 1000 }))];
  const am = agentsModel(crew, null, now, [], { waits: ['k5'] });
  const at = (o) => rightNowModel({ read, rows: am.rows, sid: 's', now, self: selfRing({ percent: 40 }, null), open: o }).board;
  const [ag, me] = at([]);
  assert.deepEqual([ag.chip, ag.more.first.map((r) => r.id), ag.more.rest.length, !!ag.more.more, !!ag.ring, me.ring.pct, me.chip],
    [{ n: 21, tone: 'red' }, ['k3', 'k5'], 0, true, true, 40, null]);
  /* an agent's percent text is its share of its own window, its bar still against the guard's limit */
  assert.deepEqual([ag.ring.pct, Math.round(ag.agents[0].pct)], [10, 22]);
  assert.equal(at(['T-3 ag-1 more'])[0].more.rest.length, 18);
});
