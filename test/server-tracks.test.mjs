/* Tracks and the task graph on the board server: one test per
   behaviour a mistake would break for the user. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { freshBoard } from './helpers/board-db.mjs';
import { foldWork } from '../server/placement-work.mjs';
import { placedRelay } from '../lib/mod-core.mjs';
import { pressTable } from '../server/verbs/placement-seam.mjs';

const { putRecord } = await import('../server/records.mjs');
const g = await import('../server/verbs/graph.mjs');
const t = await import('../server/verbs/tracks.mjs');
const w = await import('../server/verbs/work.mjs');
const { importStore } = await import('../server/import.mjs');
const { exportStore, storeFiles } = await import('../server/render.mjs');
const { tempDir } = await import('./helpers/sandbox.mjs');
const u = await import('../server/verbs/upkeep.mjs');
const q = await import('../server/verbs/questions.mjs');
const { graphOf, viewLook } = await import('../server/web/graph.mjs');
const { runVerb } = await import('../server/verbs/index.mjs');
const k = await import('../server/verbs/kickoff.mjs');
const { endRun, openRun, taskRuns } = await import('../server/verbs/runs.mjs');
const { decide } = await import('../server/verbs/decisions.mjs');
const { APPROVED } = await import('../server/verbs/placement-seam.mjs');

function board() {
  const db = freshBoard();
  putRecord(db, { key: 'ws000001', kind: 'workstream', fields: { id: 'WS-1', key: 'ws000001', name: 'Board', status: 'open', labelHistory: ['WS-1 2026-10-25'] }, body: '' });
  return db;
}
const letterOf = (q, press) => Object.entries(pressTable(q.placement)).find(([, o]) => o === press)[0];
const rowOf = (q, press) => q.options.find((o) => pressTable(q.placement)[o.type] === press);
const task = (db, track, name) => t.capture(db, { track, name }, 'cli');
const complete = (db, key) => db.prepare("UPDATE records SET fields = json_set(fields, '$.status', 'done') WHERE key = ?").run(key);
const lastLine = (db, key) => JSON.parse(db.prepare('SELECT line FROM activity WHERE record = ? ORDER BY seq DESC LIMIT 1').get(key).line);
/* every inbox filing names its wake */
const LATER = '2099-01-01';
/* The review tests close work at fixed hours on 2026-11-04: their other writes land the next
   day, not at the wall clock, so no label is freed and reused under them. */
const CLI_DAY = { by: 'cli', now: new Date(2026, 10, 5, 12) };

test('splinter parks the parent with its junction, moves the lease, and finishing hands the junction back', () => {
  const db = board();
  const parent = t.newTrack(db, { name: 'Main line', workstream: 'WS-1', session: 's1' }, { session: 's1' });
  const at = task(db, parent.id, 'Where the idea came');
  w.taskUpdate(db, { id: at.id, inHand: true }, { session: 's1' });
  const side = t.splinter(db, { from: parent.id, name: 'The new idea' }, { session: 's1' });

  assert.equal(side.at, at.id, 'the task it left from defaults to the one running');
  const p = t.trackSummary(db, { track: parent.id });
  assert.equal(p.state, 'parked');
  assert.ok(p.parkReason.includes(side.id) && p.parkReason.includes(at.id), 'the reason names the side track and the task');
  assert.equal(t.trackSummary(db, { track: side.id }).state, 'active', 'the lease moved with the session');
  const chain = t.chainOf(db, side.key);
  assert.deepEqual(chain.tracks, [side.id, parent.id]);
  assert.equal(chain.parked, 1);

  const done = t.finishTrack(db, { track: side.id }, { session: 's1' });
  assert.equal(done.junction.track.id, parent.id);
  assert.equal(done.junction.task.id, at.id);
  assert.ok(!done.junction.closed, 'a parked parent is a way back');
  assert.ok(done.sweep.includes(side.id), "a finish offers a sweep of the track's sessions");

  /* a branch keeps the parent open with its lease, and the side's first task waits on the junction */
  const main = t.newTrack(db, { name: 'Second line', workstream: 'WS-1', session: 's2' }, { session: 's2' });
  const junction = task(db, main.id, 'Where the area splits');
  const [first, next] = ['Area first', 'Area next'].map((n) => task(db, main.id, n));
  g.addEdge(db, { task: next.id, on: first.id, reason: 'in order' }, 'cli');
  /* carrying tasks off the held track is the user's own command; a session's call is refused naming the place call */
  assert.throws(() => t.splinter(db, { from: main.id, name: 'An area', tasks: [first.id] }, { session: 's2' }), (e) => e.data.tasks[0] === first.id && /task edit/.test(e.message));
  const area = t.splinter(db, { from: main.id, name: 'An area', at: junction.id, tasks: [first.id, next.id], park: false }, { session: 's2', user: 's2' });
  assert.deepEqual([t.trackSummary(db, { track: main.id }).state, t.trackSummary(db, { track: area.id }).state], ['active', 'new']);
  assert.deepEqual(area.tied, [first.id], 'only the first station waits on the junction');
  assert.equal(g.readiness(db, first.key).ready, false);
  complete(db, junction.key);
  assert.equal(g.readiness(db, first.key).ready, true);

  /* a closed parent takes no resume; a close lists the inbox it leaves */
  const loose = t.capture(db, { workstream: 'WS-1', name: 'Unplaced idea', wake: LATER }, 'cli');
  t.finishTrack(db, { track: main.id }, { session: 's2' });
  assert.throws(() => t.finishTrack(db, { track: area.id, leftovers: 'inbox', wake: LATER }, { session: 's2' }), /leftovers inbox/);
  const closed = t.finishTrack(db, { track: area.id, leftovers: 'inbox', wake: LATER }, { session: 's2', user: 's2' });
  assert.equal(closed.junction.track.id, main.id);
  assert.ok(closed.junction.closed);
  assert.deepEqual(closed.junction.open.map((x) => x.id), [parent.id], 'the open tracks stand in for the resume');
  assert.deepEqual(closed.inbox.map((x) => x.id).sort(), [loose.id, first.id, next.id].sort());
});

test('a second session is refused a held track and told who holds it; a take over tells the first', () => {
  const db = board();
  /* an import's track: its label and row ref from birth, and no lease taken */
  const tr = t.newTrack(db, { name: 'Held line', workstream: 'WS-1', labels: ['import:demo'], refs: ['onboard:track:a'] }, 'cli');
  const loose = t.capture(db, { workstream: 'WS-1', name: 'Unplaced idea', wake: LATER }, 'cli');
  const ls = t.listTracks(db, { workstream: 'WS-1' });
  const listed = ls.tracks[0];
  assert.deepEqual([listed.labels, listed.refs, listed.state], [['import:demo'], ['onboard:track:a'], 'new']);
  /* the list names each inbox task with its wake, not only the count */
  assert.deepEqual([ls.inbox, ls.inboxList.map((x) => [x.id, x.name, x.wake.date, x.due])], [1, [[loose.id, 'Unplaced idea', LATER, false]]]);
  assert.equal(t.acquireLease(db, { track: tr.id }, { session: 's1', pc: 'pc1', now: '2026-01-01T00:00:00Z' }).acquired, true);
  const second = t.acquireLease(db, { track: tr.id }, { session: 's2' });
  assert.equal(second.acquired, false);
  assert.equal(second.holder.session, 's1');
  assert.equal(second.holder.pc, 'pc1');
  assert.deepEqual([...second.moves].sort(), ['read only', 'splinter', 'take over']);

  /* the view says the user's hold made since the take, and one made before a later take no longer holds */
  decide(db, { title: 'Hold the line', words: 'hold it', labels: ['hold'], tracks: [tr.id], global: true }, { session: 's1', now: '2026-01-02T00:00:00Z' });
  assert.ok(t.trackView(db, { track: tr.id }).hold, 'a hold since the take sets the field');
  /* a /clear's take continues the holder's own earlier id: the same session goes on, so the hold still counts */
  t.takeOver(db, { track: tr.id, continues: 's1' }, { session: 's1b', now: '2026-01-02T12:00:00Z' });
  assert.deepEqual([t.trackView(db, { track: tr.id }).holder.session, Boolean(t.trackView(db, { track: tr.id }).hold)], ['s1b', true]);
  /* naming an id that is not the holder's changes nothing */
  t.takeOver(db, { track: tr.id, continues: 's1' }, { session: 's2', now: '2026-01-03T00:00:00Z' });
  assert.deepEqual(lastLine(db, tr.key).changes.session, ['s1b', 's2'], 'the row the first session hears it from');
  assert.equal(t.trackView(db, { track: tr.id }).hold, undefined, 'a hold made before the take does not');
});

test('a dependency loop is refused at write and nothing is written', () => {
  const db = board();
  const tr = t.newTrack(db, { name: 'Loop line', workstream: 'WS-1' }, 'cli');
  const [a, b, c] = ['A', 'B', 'C'].map((n) => task(db, tr.id, n));
  g.addEdge(db, { task: b.id, on: a.id, reason: 'b needs a' }, 'cli');
  g.addEdge(db, { task: c.id, on: b.id, reason: 'c needs b' }, 'cli');
  assert.throws(() => g.addEdge(db, { task: a.id, on: c.id, reason: 'wrong' }, 'cli'),
    (e) => e instanceof g.TrackRefusal && e.data.loop.includes(b.id));
  assert.equal(db.prepare('SELECT count(*) AS n FROM depends').get().n, 2);

  /* a layout's after numbers are edges, a name already open on the track is that task, and a loop writes nothing */
  const laid = t.layOut(db, { track: tr.id, steps: [{ name: 'D' }, { name: '  c ', after: [1] }, { name: 'E', after: [2, a.id] }] }, 'cli');
  assert.deepEqual(laid.steps.map((s) => [s.created, s.edges.map((e) => e.on)]), [[true, []], [false, [laid.steps[0].id]], [true, [c.id, a.id]]]);
  assert.equal(laid.steps[1].id, c.id, 'no second task named C');
  const count = (q) => db.prepare(q).get().n;
  const before = [count('SELECT count(*) AS n FROM depends'), count("SELECT count(*) AS n FROM records WHERE kind = 'task'")];
  /* the refusal names the step by its number and name, not by the id the rollback frees */
  assert.throws(() => t.layOut(db, { track: tr.id, steps: [{ name: 'F', after: [c.id] }, { name: 'A', after: [1] }] }, 'cli'),
    (e) => e instanceof g.TrackRefusal && e.data.loop.includes(b.id) && /^step 2\b/.test(e.message) && e.message.includes('"A"'));
  assert.deepEqual([count('SELECT count(*) AS n FROM depends'), count("SELECT count(*) AS n FROM records WHERE kind = 'task'")], before, 'F was not written either');

  /* a step's before makes each task named wait on it; a before that closes a loop refuses as after does */
  const lead = t.layOut(db, { track: tr.id, steps: [{ name: 'G', before: [b.id] }] }, 'cli').steps[0];
  assert.ok(g.readiness(db, b.key).waitsOn.some((x) => x.includes(lead.id)));
  assert.throws(() => t.layOut(db, { track: tr.id, steps: [{ name: 'H', after: [c.id], before: [a.id] }] }, 'cli'),
    (e) => e instanceof g.TrackRefusal && e.data.loop.includes(b.id));
});

test('the ready set leaves out a task an open question gates, and a task that is not ready starts and says what it waited for', () => {
  const db = board();
  const tr = t.newTrack(db, { name: 'Ready line', workstream: 'WS-1' }, 'cli');
  const [a, b, c] = ['A', 'B', 'C'].map((n) => task(db, tr.id, n));
  g.addEdge(db, { task: b.id, on: a.id, reason: 'b needs a' }, 'cli');
  const q = { key: 'q0000093', kind: 'question', fields: { id: 'Q93', key: 'q0000093', name: 'Which way', status: 'open', gates: [c.key] }, body: '' };
  putRecord(db, q);

  const view = g.trackGraph(db, tr.key);
  assert.deepEqual(view.ready.map((x) => x.id), [a.id]);
  assert.ok(view.tasks.find((x) => x.id === c.id).waitsOn.some((w) => w.includes('Q93')));
  assert.ok(view.tasks.find((x) => x.id === b.id).waitsOn.some((w) => w.includes(a.id)));
  const s = t.trackSummary(db, { track: tr.id });
  assert.deepEqual([s.running, s.ready, s.toGo], [0, 1, 2]);

  putRecord(db, { ...q, fields: { ...q.fields, status: 'answered' } });
  assert.deepEqual(g.trackGraph(db, tr.key).ready.map((x) => x.id), [a.id, c.id]);
  t.reorder(db, { task: c.id, before: a.id, reason: 'the user wants it first' }, 'cli');
  assert.deepEqual(g.trackGraph(db, tr.key).ready.map((x) => x.id), [c.id, a.id], 'a reorder moves it in the track order');

  /* in progress is a run, so the word needs a session to start one */
  assert.throws(() => w.editRecord(db, { id: b.id, status: 'in_progress' }, 'cli'), w.UsageError);
  assert.throws(() => w.taskUpdate(db, { id: b.id, inHand: true, reason: 'loose', priority: 'urgent' }, { session: 's1' }), /priority/);
  assert.equal(g.readiness(db, b.key).status, 'open', 'a refused update writes none of its parts, the start included');
  /* each wait by its short name */
  assert.ok(w.taskUpdate(db, { id: b.id, status: 'in_progress', reason: 'pairing on it' }, { session: 's1' }).waited.includes(a.id + ' A'));
  assert.match(lastLine(db, b.key).note, /pairing on it/);
  assert.deepEqual([w.readRecord(db, b.id).word.is, w.readRecord(db, b.id).status, g.loadRecord(db, b.key).fields.status], ['running', 'open', 'open'],
    'a take reads running and stores no status');
  /* a dispatch onto another session's run is refused naming the run; a take-over ends that run */
  const dispatch = (input, session) => openRun(db, { worker: 'agent', ...input }, { session });
  assert.throws(() => dispatch({ tasks: [b.id], agentId: 'a-1', job: 'implementer' }, 's2'),
    (e) => /another session's open run \d+/.test(e.message) && e.data.runs[0].session === 's1');
  dispatch({ tasks: [b.id], agentId: 'a-1', job: 'implementer', takeOver: true }, 's2');
  assert.deepEqual(taskRuns(db, { task: b.id }).runs.map((r) => [r.worker, r.session, r.how]), [['agent', 's2', null], ['session', 's1', 'taken_over']]);
  w.taskUpdate(db, { id: b.id, inHand: true, takeOver: true }, { session: 's1' });
  dispatch({ tasks: [b.id], agentId: 'a-2', job: 'implementer' }, 's1');
  assert.deepEqual(g.trackGraph(db, tr.key).now.map((x) => [x.id, x.agent]), [[b.id, 'implementer']]);
  /* an open run not heard inside the window reads unconfirmed, by the clock alone */
  const tv = (opts) => t.trackView(db, { track: tr.id }, opts);
  const late = { now: new Date(Date.now() + 4 * 60000) };
  assert.deepEqual([tv().running, tv(late).running, tv(late).unconfirmed, tv(late).now.map((x) => x.word.is)], [1, 0, 1, ['unconfirmed']]);
  assert.equal(graphOf([tv(late)], Date.now(), viewLook()).D.tasks[b.id].kind, 'left', 'the picture draws it as unconfirmed');
  w.editRecord(db, { id: b.id, priority: 'high' }, 'cli');
  const keys = Object.keys(JSON.parse(db.prepare('SELECT fields FROM records WHERE key = ?').get(b.key).fields));
  assert.ok(!keys.some((x) => ['inHand', 'inHandSince', 'agent', 'agentEnd'].includes(x)), 'who is on it is its runs, never a field');
  /* the dispatching session ends its agent's run; another session cannot; a stopped agent leaves it ready to continue */
  g.removeEdge(db, { task: b.id, on: a.id, reason: 'the edge was loose' }, 'cli');
  w.editRecord(db, { id: b.id, letGo: true }, { session: 's1' });
  assert.throws(() => endRun(db, { agentId: 'a-2', how: 'handed_on' }, { session: 's2' }), /no run of this session/);
  endRun(db, { agentId: 'a-2', how: 'handed_on' }, { session: 's1' });
  const stopped = tv();
  assert.deepEqual([stopped.now.length, stopped.tasks.find((x) => x.id === b.id).word.next, stopped.tasks.find((x) => x.id === b.id).agent], [0, 'continue', 'implementer'],
    'a task whose agent stopped is not in now: it is ready to continue');
  dispatch({ agentId: 'a-2' }, 's1');
  assert.deepEqual(g.trackGraph(db, tr.key).now.map((x) => [x.word.is, x.agent]), [['running', 'implementer']], 'the agent resumed runs again');
  /* an agent done with a step open leaves ready work for the track's session */
  g.addItem(db, { task: b.id, text: 'wire the pane' }, 'cli');
  endRun(db, { agentId: 'a-2', how: 'finished' }, { session: 's1' });
  /* an isolated agent's worktree, known only from its result, reaches its ended run */
  const placed = endRun(db, { agentId: 'a-2', place: { repo: '/wt/a-2', branch: 'worktree-a-2' } }, { session: 's1' }).run;
  assert.deepEqual([placed.repo, placed.branch, placed.how], ['/wt/a-2', 'worktree-a-2', 'finished']);
  const left = tv();
  assert.deepEqual([left.readySet.some((x) => x.id === b.id), /finished/.test(left.text), graphOf([left], Date.now(), viewLook()).D.tasks[b.id].kind],
    [true, false, 'ready'], left.text);
  assert.ok(!left.now.some((x) => x.id === b.id), 'sent as ready alone, so an older plugin never reads it as landing');
  /* taken in hand again, the agent's mark goes: the open run is the session's, its step open */
  w.editRecord(db, { id: b.id, inHand: true }, { session: 's1' });
  const own = g.trackGraph(db, tr.key).now.find((x) => x.id === b.id);
  assert.deepEqual([own.agent, own.session, own.word.is], [undefined, 's1', 'running']);
  dispatch({ tasks: [b.id], agentId: 'a-3', job: 'implementer-2' }, 's1');
  assert.equal(g.trackGraph(db, tr.key).now[0].agent, 'implementer-2', 'its agent before its session on a tie');
  /* the Overview's agents running leaves out a task the session itself holds */
  w.editRecord(db, { id: c.id, inHand: true }, { session: 's1' });
  const counts = graphOf([tv()], Date.now(), viewLook()).D.tracks[tv().id];
  assert.deepEqual([counts.running, counts.agents], [2, 1]);
});

/* The weekly export is the rollback: a track's tasks, edges, checklists and
   junction come back from its file, and the files come back byte for byte. */
test('a track file carries its tasks, edges, checklists and junction through an export and an import', (tt) => {
  const db = board();
  const tr = t.newTrack(db, { name: 'Main line', workstream: 'WS-1', session: 's1' }, { session: 's1' });
  const a = task(db, tr.id, 'First');
  const b = task(db, tr.id, 'Second');
  const loose = t.capture(db, { workstream: 'WS-1', name: 'In the inbox', wake: LATER }, 'cli');
  g.addEdge(db, { task: b.id, on: a.id, reason: 'b needs a' }, 'cli');
  g.addEdge(db, { task: loose.id, on: b.id, reason: 'after the line' }, 'cli');
  for (const s of ['one', 'two']) g.addItem(db, { task: a.id, text: s }, 'cli');
  g.addItem(db, { task: loose.id, text: 'inbox step' }, 'cli');
  /* a step keeps its number through an add in front and a move, and a tick by number hits that step */
  g.addItem(db, { task: a.id, text: 'zero', at: 1 }, 'cli');
  g.moveItem(db, { task: a.id, item: 2, to: 1 }, 'cli');
  g.checkItem(db, { task: a.id, item: 1 }, 'cli');
  g.settleChecks(db, a.id, { done: [{ step: 2, word: 'measured' }], strike: [{ step: 3, why: 'not needed' }] }, 'cli');
  assert.deepEqual(g.itemsOf(db, a.key).map((s) => [s.n, s.text, s.done, s.word || s.struck || null]),
    [[2, 'two', true, 'measured'], [3, 'zero', true, 'not needed'], [1, 'one', true, null]]);
  /* a checklist write moves the task's updated time, and an edit that changed nothing else names the checklist */
  const later = { by: 'cli', now: new Date(Date.now() + 86400e3) };
  const same = runVerb(db, 'taskUpdate', { id: b.id, priority: 'high', checks: { add: ['three'] } }, 'cli');
  const again = runVerb(db, 'taskUpdate', { id: b.id, priority: 'high', checks: { add: ['four'] } }, later);
  assert.deepEqual([same.edit.changed.length > 0, again.edit.changed, again.edit.checklist, Math.abs(Date.parse(runVerb(db, 'readRecord', b.id, null).updated) - later.now.getTime()) < 1000],
    [true, [], 'added 1', true]);
  const side = t.splinter(db, { from: tr.id, name: 'Side idea', at: a.id }, { session: 's1' });
  /* a run on two tasks, one in the inbox, is exported once and keeps its number */
  const run = runVerb(db, 'openRun', { tasks: [b.id, loose.id], job: 'lane-a', agentId: 'eng-1' }, { session: 's1' }).run.run;
  runVerb(db, 'endRun', { run, how: 'handed_on', continueLine: 'CONTINUE: the next step' }, { session: 's1' });

  const dir = join(tempDir('askerdo-store-', tt), 'export');
  exportStore(db, dir);
  const back = freshBoard();
  importStore(back, dir);
  const rows = (d) => ['SELECT track, task, position FROM track_items ORDER BY task', 'SELECT task, "on", reason, added, actor FROM depends ORDER BY task, "on"',
    'SELECT task, n, position, text, state, word, at FROM steps ORDER BY task, n', 'SELECT task, top FROM step_tops ORDER BY task', 'SELECT "from", "to", type, added FROM links ORDER BY "from", "to", type', 'SELECT * FROM runs ORDER BY id', 'SELECT run, task FROM run_tasks ORDER BY run, task']
    .map((q) => d.prepare(q).all().map((r) => ({ ...r })));
  assert.deepEqual(rows(back), rows(db));
  assert.equal(t.trackSummary(back, { track: side.id }).chain, t.trackSummary(db, { track: side.id }).chain);
  const files = (d) => [...storeFiles(d)].sort((x, y) => (x.path < y.path ? -1 : 1));
  assert.deepEqual(files(back), files(db));
});

/* a park condition is data the ending writes act on. */
test('a parked line unparks when the line or the question its condition names ends, and stays parked with upkeep off', () => {
  const db = board();
  const line = (name) => t.newTrack(db, { name, workstream: 'WS-1' }, 'cli');
  u.upkeepSwitch(db, { on: true }, 'cli');
  const [api, docks, asked] = ['API lane', 'Docks', 'Waits on an answer'].map(line);
  t.parkTrack(db, { track: docks.id, reason: 'after the API lane', unparkWhen: 'track-ends ' + api.id }, 'cli');
  const ask = q.register(db, { name: 'which shape', gist: 'One or two?', projectDir: 'C:/repo', session: 's1', blocking: false, ask: 'One (a) or two (b)?',
    options: [{ type: 'a', option: 'one' }, { type: 'b', option: 'two' }] }, null);
  t.parkTrack(db, { track: asked.id, reason: 'waits on the answer', unparkWhen: { kind: 'question-answered', on: ask.key } }, 'cli');
  assert.throws(() => t.parkTrack(db, { track: asked.id, reason: 'x', unparkWhen: 'task-completes ' + api.id }, 'cli'), /task/, 'the condition names a record of its kind');
  /* the rows the board hands out say what opens a parked line again, by name */
  const rows = t.listTracks(db, { workstream: 'WS-1' }).tracks;
  const unpark = (id) => rows.find((r) => r.id === id).unpark;
  assert.ok(unpark(asked.id).includes(ask.id + ' which shape') && t.trackView(db, { track: docks.id }).unpark.includes('API lane'), unpark(asked.id));
  assert.equal(unpark(api.id), undefined, 'absent on a line that is not parked');

  t.finishTrack(db, { track: api.id }, 'cli');
  const back = t.trackSummary(db, { track: docks.id });
  assert.deepEqual([back.state === 'parked', back.parkReason], [false, null]);
  const why = lastLine(db, docks.key);
  assert.equal(why.by, 'board:upkeep');
  assert.ok(why.note.includes('API lane') && why.changes.unparkWhen[0].includes(api.id), 'the cause names the line that ended, and the old condition is logged');
  q.answer(db, { id: ask.id, pick: 'a' }, { session: 's1' });
  assert.notEqual(t.trackSummary(db, { track: asked.id }).state, 'parked');

  u.upkeepSwitch(db, { on: false }, 'cli');
  const [m2, l3] = ['Second lane', 'Third'].map(line);
  t.parkTrack(db, { track: l3.id, reason: 'after the second lane', unparkWhen: 'track-ends ' + m2.id }, 'cli');
  t.finishTrack(db, { track: m2.id }, 'cli');
  assert.equal(t.trackSummary(db, { track: l3.id }).state, 'parked');
});

/* a filing names its tier and the board places it; a tier that does not fit, or a marked
   session filing with none, writes nothing and carries the call that fits */
test('a filing lands where its tier says, before the closing review, and a tier that does not fit writes nothing and offers the one that does', () => {
  const db = board();
  putRecord(db, { key: 'ws000002', kind: 'workstream', fields: { id: 'WS-2', key: 'ws000002', name: 'Elsewhere', status: 'open', projectRepos: ['git.example.test/someone/farside'], labelHistory: ['WS-2 2026-10-25'] }, body: '' });
  const S = { session: 's1' };
  const line = t.newTrack(db, { workstream: 'WS-1', name: 'Held line', session: 's1' }, S);
  const other = t.newTrack(db, { workstream: 'WS-1', name: 'Other line' }, 'cli');
  const away = t.newTrack(db, { workstream: 'WS-2', name: 'Away line' }, 'cli');
  const review = runVerb(db, 'createRecord', { name: 'Check the line', description: 'd', track: line.id, labels: ['review'] }, 'cli');
  const file = (p) => runVerb(db, 'createRecord', { name: 'Found ' + p.tier, description: 'd', ...p }, S);
  /* what an answered placement question files: the place the user pressed, as the session that asked */
  const land = (p) => file({ ...p, [APPROVED]: 'Q-1' });
  const last = 'nothing on the line needs it sooner';
  /* with nothing else open on the held track, last is free */
  const two = file({ tier: 2, last });
  assert.deepEqual([two.tier, two.ladder.track, two.ladder.before, two.ladder.last], [2, line.id, review.id, last], 'last: the held track, before its closing review');
  assert.equal(runVerb(db, 'readRecord', two.id, null).filedLast, last, 'the line is kept on the task');
  assert.ok(g.readiness(db, review.key).waitsOn.some((x) => x.includes(two.id)));
  /* a step after a later review station, filed last, still goes before the closing review */
  const station = runVerb(db, 'createRecord', { name: 'Check the wave', description: 'd', track: line.id, labels: ['review'] }, 'cli');
  const behind = land({ tier: 2, after: [station.id], last });
  assert.equal(behind.ladder.before, review.id);
  /* a wave's review filed last holds up the closing review like any step */
  const wave = land({ tier: 2, after: [two.id, behind.id], labels: ['review'], last });
  assert.deepEqual([wave.ladder.before, wave.ladder.closing], [review.id, review.id]);
  assert.ok(g.readiness(db, review.key).waitsOn.some((x) => x.includes(wave.id)));
  /* last goes behind the chain's end; a started review mid-track with work after it is no closing review to sit
     before. The asked row names the end it will wait on, and the press files it there with nothing waiting on it */
  {
    const db = board();
    const S5 = { session: 's5' };
    const mid = t.newTrack(db, { workstream: 'WS-1', name: 'Mid line', session: 's5' }, S5);
    const mk = (name, p = {}) => runVerb(db, 'createRecord', { name, description: 'd', track: mid.id, ...p }, 'cli');
    const station = mk('Review the wave', { labels: ['review'] });
    const fix = mk('Fix the findings', { after: [station.id] });
    const live = mk('The live run', { after: [fix.id] });
    const look = mk('The look', { after: [live.id] });
    w.taskUpdate(db, { id: station.id, inHand: true }, S5);
    const asked = runVerb(db, 'createRecord', { name: 'Tidy later', description: 'd', tier: 2, last, here: { before: [fix.id] } }, S5).asked;
    assert.ok(q.show(db, asked.id, null).options.find((o) => o.type === 'a').getsYou.includes(look.id), 'the row names the end it waits on');
    /* the card's head is the work's name whole, the ask names only the rows, and the why says what the work is, past where it was found */
    const long = 'Tidy the band rows so a long name wraps whole instead of ending in dots on a narrow pane, and the hover card shows it';
    const card = q.show(db, runVerb(db, 'createRecord', { name: long, tier: 2, last, here: { before: [fix.id] },
      description: 'Field bug from Sample (TR-9, 2026-12-01). The band cuts long names to dots. Fix: wrap them.' }, S5).asked.id, null);
    assert.deepEqual([card.name, card.ask.includes('Tidy the band'), card.gist.includes('Sample'), card.gist.includes('cuts long names')], [long, false, false, true], JSON.stringify(card));
    const made = q.answer(db, { id: asked.id, pick: 'a' }, { user: 's5' }).placement.created;
    assert.deepEqual([made.after, made.before], [[look.id], []]);
  }
  /* a step whose after chain reaches the held track's last open work is its end, filed at once on every path;
     one after work something else on the track already follows still names its before */
  {
    const db = board();
    const S9 = { session: 's9' };
    const end = t.newTrack(db, { workstream: 'WS-1', name: 'End line', session: 's9' }, S9);
    const fix = runVerb(db, 'createRecord', { name: 'The fix', description: 'd', track: end.id }, 'cli');
    const laid = runVerb(db, 'layOut', { track: end.id, steps: [{ name: 'Review', description: 'd', after: [fix.id] }, { name: 'Release', description: 'd', after: [1] }], session: 's9' }, S9).steps;
    assert.ok(laid.every((s) => s.id && !s.asked), JSON.stringify(laid));
    const placed = runVerb(db, 'createRecord', { name: 'Announce', description: 'd', tier: 2, after: [laid[1].id] }, S9);
    assert.ok(placed.id && !placed.asked && placed.track === end.id, JSON.stringify(placed));
    const left = runVerb(db, 'taskUpdate', { id: fix.id, status: 'done', leftovers: [{ name: 'Tag it', description: 'd', runBy: 'fork', tier: 2, after: [placed.id] }] }, S9).steps[0];
    assert.ok(left.id && !left.asked, JSON.stringify(left));
  }
  /* a review a look waits on is mid-track, a real place on every filing path; the track's own closing review is
     last still, and an approved last goes before it though it was filed before the mid-track one */
  {
    const db = board();
    const S6 = { session: 's6' };
    const two = t.newTrack(db, { workstream: 'WS-1', name: 'Two reviews', session: 's6' }, S6);
    const mk = (name, p = {}) => runVerb(db, 'createRecord', { name, description: 'd', track: two.id, ...p }, 'cli');
    const finished = mk('Finished first');
    w.taskUpdate(db, { id: finished.id, status: 'done' }, 'cli');
    const closing = mk('Closing review', { labels: ['review'] });
    const mid = mk('Wave review', { labels: ['review'] });
    mk('The look', { after: [mid.id] });
    const inHand = mk('Work in hand', { before: [closing.id] });
    const steps = [{ name: 'Another reader', description: 'd', runBy: 'fork', before: [mid.id] }];
    for (const [via, made] of Object.entries({
      create: runVerb(db, 'createRecord', { name: 'Found', description: 'd', tier: 2, before: [mid.id] }, S6),
      layout: runVerb(db, 'layOut', { track: two.id, steps, session: 's6' }, S6).steps[0],
      close: runVerb(db, 'taskUpdate', { id: inHand.id, status: 'done', leftovers: [{ ...steps[0], name: 'Left by the close', tier: 2 }] }, S6).steps[0],
    })) assert.ok(made.id && !made.asked && g.readiness(db, mid.key).waitsOn.some((x) => x.includes(made.id)), via + ' ' + JSON.stringify(made));
    /* a last's card offers ready now beside it; that press waits on no other task, and the closing review waits on it */
    const lastQ = q.show(db, runVerb(db, 'createRecord', { name: 'Tidy soon', description: 'd', tier: 2, last }, S6).asked.id, null);
    const readyRow = rowOf(lastQ, 'ready');
    assert.ok(readyRow && lastQ.placement.ready && lastQ.pick !== readyRow.type, JSON.stringify(lastQ.options));
    const ready = q.answer(db, { id: lastQ.id, pick: readyRow.type }, { user: 's6' }).placement;
    assert.deepEqual([ready.outcome, ready.created.after, ready.created.before], ['ready', [], [closing.id]]);
    assert.ok(g.readiness(db, closing.key).waitsOn.some((x) => x.includes(ready.created.id)));
    /* the ready press puts it first among the track's ready work, the finished work still ahead of it in the track's order */
    assert.equal(t.trackView(db, { track: two.id }).readySet[0].id, ready.created.id);
    const order = db.prepare('SELECT r.label FROM track_items ti JOIN records r ON r.key = ti.task WHERE ti.track = ? ORDER BY ti.position').all(t.trackView(db, { track: two.id }).key).map((r) => r.label);
    assert.deepEqual(order.slice(0, 2), [finished.id, ready.created.id], order.join(' '));
    assert.equal(runVerb(db, 'createRecord', { name: 'Tidy', description: 'd', tier: 2, last, [APPROVED]: 'Q-1' }, S6).ladder.before, closing.id);
    /* the ready press files before the review its card named; that review closed, the press is stale and creates nothing */
    const lateQ = q.show(db, runVerb(db, 'createRecord', { name: 'Tidy late', description: 'd', tier: 2, last }, S6).asked.id, null);
    w.taskUpdate(db, { id: closing.id, status: 'dropped', reason: 'not needed' }, 'cli');
    const late = q.answer(db, { id: lateQ.id, pick: rowOf(lateQ, 'ready').type }, { user: 's6' }).placement;
    assert.deepEqual([late.outcome, late.created], ['stale', undefined]);
  }
  /* a last whose reason is still the template is refused on every filing path, writing nothing */
  const count = () => db.prepare("SELECT count(*) AS n FROM records WHERE kind = 'task'").get().n;
  const edges = () => db.prepare('SELECT count(*) AS n FROM depends').get().n;
  const blank = (f) => {
    const had = [count(), edges()];
    assert.throws(f, (e) => e.data.offers.some((o) => o.tier === 2 && o.before) && e.data.offers.some((o) => o.tier === 2 && o.last), 'refused');
    assert.deepEqual([count(), edges()], had, 'a refusal writes nothing');
  };
  const homeless = runVerb(db, 'createRecord', { name: 'Waiting work', description: 'd', workstream: 'WS-1', unplaced: 'no plan yet', wake: '2099-01-01' }, 'cli');
  const open = runVerb(db, 'createRecord', { name: 'Work in hand', description: 'd', track: line.id, before: [review.id] }, 'cli');
  const mark = {};
  const paths = {
    create: (p) => file({ tier: 2, ...p }),
    edit: (p) => runVerb(db, 'editRecord', { id: homeless.id, tier: 2, ...mark, ...p }, S),
    capture: (p) => runVerb(db, 'capture', { name: 'Captured', description: 'd', tier: 2, ...mark, ...p }, S),
    layout: (p) => runVerb(db, 'layOut', { track: line.id, steps: [{ name: 'Laid out', description: 'd', ...p }], session: 's1' }, S).steps[0],
    close: (p) => runVerb(db, 'taskUpdate', { id: open.id, status: 'done', ...mark, leftovers: [{ name: 'Left over', description: 'd', runBy: 'fork', tier: 2, ...p }] }, S).steps[0],
  };
  for (const [via, go] of Object.entries(paths)) {
    /* the offer's own template sent as written is no line */
    blank(() => go({ last: '<why nothing on ' + line.id + ' needs it sooner>' }));
    /* last with other work open is asked of the user, with here, and every path creates nothing */
    /* with no here nothing on the held track waits, so the question offers the place asked, ready now, talk and drop, no do-it-here press */
    const bare = q.show(db, go({ last }).asked.id, null);
    assert.deepEqual([bare.options.map((o) => o.type).join(''), bare.pick, bare.placement.here, bare.options.some((o) => /this track/i.test(o.option))], ['abcd', 'a', null, false], via);
    /* asked as a general question, its why the work and the reason, each row but the talk with what happens */
    assert.ok(bare.kind === 'general' && bare.shape.why && bare.options.every((o) => o.getsYou || rowOf(bare, 'talk') === o), via + ' ' + JSON.stringify(bare.shape));
    if (via === 'create') assert.throws(() => q.answer(db, { id: bare.id, pick: 'e' }, { user: 's1' }), (e) => /no option e/.test(e.message), 'a letter the question lacks is refused, never read as talk');
    if (via === 'create') assert.equal(q.answer(db, { id: bare.id, pick: 'a' }, { user: 's1' }).placement.created.track, line.id, 'its a creates it where asked');
    if (via === 'create') {
      const first = () => t.trackView(db, { track: line.id }).readySet[0].id;
      /* a here naming no waiting task is ready now: its press files first, and the last's own ready row goes, being the same place */
      const nowQ = q.show(db, go({ last, here: {} }).asked.id, null);
      assert.deepEqual([nowQ.options.map((o) => o.type).join(''), rowOf(nowQ, 'here') === nowQ.options[1], nowQ.placement.ready], ['abcd', true, undefined], JSON.stringify(nowQ.options));
      assert.equal(q.answer(db, { id: nowQ.id, pick: 'b' }, { user: 's1' }).placement.created.id, first());
      /* a question asked before the ruling for a before naming only the closing review (worded ready now) files first when pressed */
      const oldQ = q.show(db, go({ last }).asked.id, null);
      db.prepare("UPDATE records SET fields = json_set(json_remove(fields, '$.placement.asked.last', '$.placement.ready'), '$.placement.asked.before', json_array(?)) WHERE label = ?").run(review.id, oldQ.id);
      assert.equal(q.answer(db, { id: oldQ.id, pick: 'a' }, { user: 's1' }).placement.created.id, first());
    }
    const had = count();
    const r = go({ last, here: { before: [two.id] } });
    assert.ok(r.asked && r.asked.id && (via === 'edit' || !r.id), via + ' ' + JSON.stringify(r));
    assert.equal(count(), had, via + ' creates nothing');
    assert.equal(q.show(db, r.asked.id, null).placement.here.before[0], two.id);
    /* with no before and no last it files at once, no question, first among the track's ready work */
    const now = go({});
    assert.ok(now.id && !now.asked && t.trackView(db, { track: line.id }).readySet[0].id === now.id, via + ' ' + JSON.stringify(now));
  }
  /* new work asked of the user carries the description its press creates it with, else nothing is asked */
  const questions = () => db.prepare("SELECT count(*) AS n FROM records WHERE kind = 'question'").get().n;
  const asks = questions();
  assert.throws(() => paths.capture({ description: ' ', last, here: { before: [two.id] } }), (e) => /description/.test(e.message));
  assert.equal(questions(), asks, 'no question is created');
  /* the user's question shows why the held track does not cover the work, so a filing past it with no reason asks nothing */
  assert.throws(() => file({ track: other.id }), (e) => /whyElsewhere/.test(e.message));
  const why = 'the held line ships the pane; this is the tray';
  /* off the held track is asked, nothing created; the press files it where asked */
  const tasksNow = db.prepare("SELECT count(*) AS n FROM records WHERE kind = 'task'").get().n;
  const offAsk = file({ tier: 3, track: other.id, whyElsewhere: why, here: { before: [two.id] } }).asked;
  assert.equal(db.prepare("SELECT count(*) AS n FROM records WHERE kind = 'task'").get().n, tasksNow);
  /* asked for another project's track, the ask names it by id, name and project, and the held track */
  const awayQ = q.show(db, file({ tier: 4, track: away.id, whyElsewhere: 'this track ships the pane', here: { before: [two.id] } }).asked.id, null);
  assert.ok([away.id, 'Away line', 'farside', line.id, 'Held line'].every((s) => awayQ.ask.includes(s)) && !awayQ.ask.includes('example.test') && ['Away line', 'farside'].every((s) => rowOf(awayQ, 'asked').option.includes(s)) && rowOf(awayQ, 'here').option.includes('Held line'), JSON.stringify(awayQ));
  /* the card says what the work is, what each answer does to it and what stays broken */
  const told = foldWork({ problem: 'The pane shows no code', change: 'show it', ifDropped: 'no second phone pairs', tier: 3, track: other.id, whyElsewhere: why, here: { before: [two.id] } });
  const workQ = q.show(db, file(told).asked.id, null), answerOf = (press) => JSON.stringify(rowOf(workQ, press));
  assert.ok(['The pane shows no code', why.slice(1)].every((s) => workQ.shape.why.includes(s)) && !workQ.shape.why.includes('no second phone'), workQ.shape.why);
  assert.ok(answerOf('here').includes(two.id) && answerOf('asked').includes(other.id) && /no second phone pairs/i.test(answerOf('drop')), JSON.stringify(workQ.options));
  /* work filed onto another track goes before its next release, its answer names the tasks on both sides, and the
     press lands it at that spot in the track's order; the relay's line names the same */
  {
    const [ahead, release] = [['Fix the scroll', {}], ['Next Sample release with the fixes', {}]].map(([name, p]) => runVerb(db, 'createRecord', { name, description: 'd', track: other.id, ...p }, 'cli'));
    g.addEdge(db, { task: release.id, on: ahead.id, reason: 'in order' }, 'cli');
    const loose = runVerb(db, 'createRecord', { name: 'Loose work', description: 'd', track: other.id }, 'cli');
    const spotQ = q.show(db, file(told).asked.id, null), said = rowOf(spotQ, 'asked').getsYou;
    assert.ok(said.indexOf(ahead.id) > 0 && said.indexOf(release.id) > said.indexOf(ahead.id) && !said.includes(loose.id), said);
    const made = q.answer(db, { id: spotQ.id, pick: rowOf(spotQ, 'asked').type }, { user: 's1' }).placement.created;
    const order = t.openOn(db, other.key).map((o) => o.id);
    assert.deepEqual([made.before, order.indexOf(made.id)], [[release.id], order.indexOf(ahead.id) + 1], order.join(' '));
    assert.ok([other.id, ahead.id, release.id].every((id) => placedRelay({ raw: { id: spotQ.id, created: made } }).includes(id)), JSON.stringify(made));
    for (const x of [ahead, release, loose, made]) w.taskUpdate(db, { id: x.id, status: 'dropped' }, 'cli');
  }
  /* only the user's own act settles it: a session's answer, drop or ruling writes nothing */
  assert.throws(() => q.answer(db, { id: offAsk.id, pick: 'b' }, S), (e) => e.message.includes('only the user answers it'));
  assert.throws(() => q.drop(db, { id: offAsk.id }, S), (e) => e.message.includes('only the user answers it'));
  const ruled = decide(db, { title: 'Put it where asked', words: offAsk.id + 'b', question: offAsk.id, global: true }, S);
  assert.ok(!ruled.answered && ruled.warning.includes(offAsk.id), JSON.stringify(ruled));
  assert.equal(q.show(db, offAsk.id, null).status, 'open');
  /* the no creates it at here, on the held track, as the session that asked */
  const atHere = q.answer(db, { id: offAsk.id, pick: letterOf(q.show(db, offAsk.id, null), 'here') }, { user: 's1' }).placement.created;
  assert.deepEqual([atHere.track, atHere.before], [line.id, [two.id]]);
  /* the user's own command is never asked */
  assert.equal(runVerb(db, 'createRecord', { name: 'User put', description: 'd', tier: 3, track: other.id }, { session: 's1', user: 's1' }).track, other.id);
  const three = land({ tier: 3, track: other.id, whyElsewhere: why });
  assert.deepEqual([three.track, three.ladder.told, three.ladder.whyElsewhere], [other.id, other.id, why]);
  assert.ok(db.prepare('SELECT body FROM notes WHERE record = ?').all(other.key).some((n) => n.body.includes(three.id)), 'the note tells the track');
  /* the talk filing passes for the session that asked (or the track's holder) alone; another session is refused */
  const talked = file({ tier: 3, track: other.id, whyElsewhere: why, here: { before: [two.id] } }).asked.id;
  q.answer(db, { id: talked, pick: letterOf(q.show(db, talked, null), 'talk') }, { user: 's1' });
  const talk = { name: 'Settled', description: 'd', tier: 3, track: other.id, question: talked, words: 'put it on the other line' };
  assert.throws(() => runVerb(db, 'createRecord', talk, { session: 's7' }), (e) => e.message.includes(talked));
  /* an old answered question that held the same number is not the one just talked through */
  const older = q.register(db, { name: 'older', kind: 'general', ask: 'Go?', why: 'w', blocking: false, session: 's1', projectDir: 'C:/repos/my-app' }, null, { now: new Date('2026-01-01T12:00:00') });
  q.answer(db, { id: older.key, note: 'yes' }, { user: 's1' }, { now: new Date('2026-01-02T12:00:00') });
  const was = JSON.parse(db.prepare('SELECT fields FROM records WHERE key = ?').get(older.key).fields);
  db.prepare('UPDATE records SET fields = ? WHERE key = ?').run(JSON.stringify({ ...was, id: talked, labelHistory: [talked + ' 2026-01-01'] }), older.key);
  assert.equal(runVerb(db, 'createRecord', talk, S).track, other.id);
  /* work a press's note names files once at the place that press settled, whatever place the filing names */
  const noted = file({ tier: 3, track: other.id, whyElsewhere: why, here: { before: [two.id] } }).asked.id;
  q.answer(db, { id: noted, pick: letterOf(q.show(db, noted, null), 'asked'), note: 'also file one for the scroll stutter there' }, { user: 's1' });
  const second = { name: 'Scroll stutter', description: 'd', tier: 2, track: line.id, before: [two.id], question: noted, words: 'the scroll stutter' };
  assert.equal(runVerb(db, 'createRecord', second, S).track, other.id);
  assert.throws(() => runVerb(db, 'createRecord', second, S), (e) => /move or drop those tasks/.test(e.message));
  assert.throws(() => runVerb(db, 'createRecord', { ...talk, question: offAsk.id }, S), (e) => /carries a note/.test(e.message));
  /* an implementation choice inside the ruling: a session that parked its track is still policed against it, so park, file, resume is no way round */
  t.parkTrack(db, { track: line.id, reason: 'a break' }, S);
  assert.ok(file({ tier: 3, track: other.id, whyElsewhere: why, here: { before: [two.id] } }).asked, 'asked after a park');
  runVerb(db, 'acquireLease', { track: line.id, session: 's1' }, S);
  /* nor is a fresh track taken and finished: the newest track it held that is still open polices it */
  const own = t.newTrack(db, { name: 'Own', workstream: 'WS-1', session: 's1' }, S);
  t.finishTrack(db, { track: own.id }, S);
  assert.ok(file({ tier: 3, track: other.id, whyElsewhere: why, here: { before: [two.id] } }).asked, 'asked after a fresh track finished');
  /* a track its handoff handed on polices it no longer: it files trackless, and no question attaches to that track */
  runVerb(db, 'acquireLease', { track: line.id, session: 's1' }, S);
  runVerb(db, 'writeHandoff', { track: line.id, focus: 'Go on.', state: 'The state.', verify: [{ path: 'C:/repo' }], session: 's1' }, S);
  const free = file({ tier: 3, track: other.id, whyElsewhere: why });
  assert.deepEqual([free.asked, free.track], [undefined, other.id]);
  runVerb(db, 'acquireLease', { track: line.id, session: 's1' }, S);
  const later = land({ tier: 3, unparkWhen: 'track-ends ' + line.id, whyElsewhere: 'not the line goal; it reads the shipped pane' });
  assert.equal(t.trackSummary(db, { track: later.track }).state, 'parked', 'a parked track the end of the held one opens');
  const four = land({ tier: 4, workstream: 'WS-2', wake: 'track-ends ' + away.id, whyElsewhere: 'another workstream board' });
  /* the line shows on the task's record and where the next kickoff lists filed work */
  assert.equal(runVerb(db, 'readRecord', three.id, null).whyElsewhere, why);
  const went = k.growthLines(db, { added: [three.key, later.key, four.key].join(' ') }, { held: line.key });
  /* the line is quoted, so its own semicolon never reads as the list's separator */
  assert.ok(went.find((l) => l.startsWith('Where they went')).includes('"' + why + '"') && went.find((l) => l.startsWith('Unplaced')).includes('"another workstream board"'), went.join(' | '));
  assert.ok(t.projectInbox(db, 'ws000002').some((x) => x.id === four.id));
  assert.equal(JSON.parse(db.prepare('SELECT fields FROM records WHERE key = ?').get(four.key).fields).tier, 4, 'the tier is stored');
  const tasks = () => db.prepare("SELECT count(*) AS n FROM records WHERE kind = 'task'").get().n;
  const had = tasks();
  /* the place decides the tier, so a tier that names another is no matter */
  assert.deepEqual([file({ tier: 3, track: line.id }).track, file({ track: line.id }).tier], [line.id, 2]);
  /* a marked session's wake alone on an inbox task wakes it again, no filing; the third still asks */
  const inboxed = land({ tier: 2, unplaced: 'waits on the vendor reply', wake: '2099-01-01' });
  const woke = runVerb(db, 'editRecord', { id: inboxed.id, wake: '2099-02-01' }, S);
  assert.deepEqual([woke.placed.wake, woke.tier], ['2099-02-01', undefined]);
  assert.ok(runVerb(db, 'editRecord', { id: inboxed.id, wake: '2099-03-01' }, S).placed.asked.id, 'the third wake asks; asked is the question as register returns it');
  /* any open question gating a due inbox task marks it asked, so it owes nothing more */
  const owed = w.createRecord(db, { name: 'Filed long ago', description: 'd', workstream: 'WS-1' }, { by: 'cli', now: new Date(Date.now() - 20 * 86400e3) });
  const gating = q.register(db, { name: 'where', gist: 'Where?', projectDir: 'C:/repo', session: 's1', blocking: false, ask: 'Here (a) or there (b)?', gates: [owed.id],
    options: [{ type: 'a', option: 'here' }, { type: 'b', option: 'there' }] }, null);
  const row = t.projectInbox(db, 'ws000001').find((x) => x.id === owed.id);
  assert.deepEqual([row.due, row.asked], [true, gating.id]);
  /* a step for the next session waits on the held track through the filer's renewals, ready once another session takes it */
  const nextOne = land({ tier: 2, wake: 'next-session', last });
  const word = () => runVerb(db, 'readRecord', nextOne.id, null).word;
  assert.deepEqual([nextOne.track, word().is, word().on], [line.id, 'waiting', ['until the next session']]);
  t.renewLease(db, { session: 's1' }, S);
  assert.equal(word().is, 'waiting');
  assert.ok(file({ tier: 2, wake: 'next-session', last }).asked, 'a step for a later session is asked');
  const away3 = land({ tier: 3, track: other.id, wake: 'next-session', whyElsewhere: why });
  const word3 = () => runVerb(db, 'readRecord', away3.id, null).word.is;
  assert.deepEqual([away3.track, word3()], [other.id, 'waiting']);
  /* next-session reaches another workstream's track, whichever tier is named */
  const away4 = land({ tier: 3, track: away.id, wake: 'next-session', whyElsewhere: why });
  const word4 = () => runVerb(db, 'readRecord', away4.id, null).word.is;
  assert.deepEqual([away4.track, word4()], [away.id, 'waiting']);
  runVerb(db, 'releaseLease', { session: 's1' }, S);
  runVerb(db, 'acquireLease', { track: line.id, session: 's1' }, S);
  assert.equal(word().is, 'waiting', 'the filer taking it again is not the next session');
  /* a /clear's take continuing the filer's id (and one continuing that) is the same session going on */
  runVerb(db, 'takeOver', { track: line.id, session: 's1b', continues: 's1' }, { session: 's1b' });
  runVerb(db, 'takeOver', { track: line.id, session: 's1c', continues: 's1b' }, { session: 's1c' });
  assert.equal(word().is, 'waiting', 'a continuing take is not the next session');
  runVerb(db, 'takeOver', { track: line.id, session: 's2', continues: 's1' }, { session: 's2' });
  assert.equal(word().is, 'ready');
  /* the tier 3 one waits on its own track the same way: the filer's take leaves it waiting, another's makes it ready */
  runVerb(db, 'acquireLease', { track: other.id, session: 's1' }, S);
  assert.equal(word3(), 'waiting');
  runVerb(db, 'releaseLease', { session: 's1' }, S);
  runVerb(db, 'acquireLease', { track: other.id, session: 's3' }, { session: 's3' });
  assert.equal(word3(), 'ready');
  assert.equal(word4(), 'waiting');
  runVerb(db, 'acquireLease', { track: away.id, session: 's4' }, { session: 's4' });
  assert.equal(word4(), 'ready');
});

test('closing a task files its leftovers at a real place and asks the rest of the user, landing in one call; the answer files each; a refused step closes nothing', () => {
  const db = board();
  const S = { session: 's1' };
  const line = t.newTrack(db, { workstream: 'WS-1', name: 'Line', session: 's1' }, S);
  const other = t.newTrack(db, { workstream: 'WS-1', name: 'Other' }, 'cli');
  const [work, next] = ['The work', 'Next work'].map((n) => task(db, line.id, n));
  const here = { before: [next.id] };
  const steps = [{ name: 'A bug it found', description: 'The pane lock races the redraw; done when it holds.', runBy: 'orchestrator', tier: 2, before: [next.id] },
    { name: 'Docs for later', description: 'd', runBy: 'agent:opus', tier: 3, newTrack: 'Docs', unparkWhen: 'task-completes 1', whyElsewhere: 'the docs are their own line; they follow the fix', here }];
  const tasks = () => db.prepare("SELECT count(*) AS n FROM records WHERE kind = 'task'").get().n;
  const questions = () => db.prepare("SELECT count(*) AS n FROM records WHERE kind = 'question'").get().n;
  const had = tasks();
  assert.equal(questions(), 0, 'a refused close asks nothing');
  /* a step past the held track with no reason for the user's question is refused, the close with it */
  const tray = { name: 'Tray bit', description: 'd', runBy: 'fork', tier: 3, track: other.id };
  assert.throws(() => runVerb(db, 'taskUpdate', { id: work.id, status: 'done', leftovers: [tray] }, S), (e) => /step 1/.test(e.message) && /whyElsewhere/.test(e.message));
  assert.equal(questions(), 0, 'a refused close asks nothing');
  assert.deepEqual([runVerb(db, 'readRecord', work.id, null).status, tasks()], ['open', had]);
  /* a check, a strike or a leftover naming the step settles it */
  for (const s of ['measure at 238', 'drop the old path', 'write the guide page']) g.addItem(db, { task: work.id, text: s }, 'cli');
  const close = runVerb(db, 'taskUpdate', { id: work.id, status: 'done', note: 'the pane lock races the redraw',
    checks: { done: [1], strike: [{ step: 2, why: 'superseded' }] }, leftovers: [...steps, { check: 3, runBy: 'agent:opus', tier: 2, before: [next.id] }, { ...tray, whyElsewhere: 'the tray, not this line', here }] }, S);
  /* the steps at a real place are filed, each other one is its own question, and the close lands */
  const [bug, docs, guide, tray2] = close.leftovers;
  assert.deepEqual(close.steps.map((x) => [x.step, Boolean(x.id), Boolean(x.asked)]), [[1, true, false], [2, false, true], [3, true, false], [4, false, true]]);
  assert.deepEqual([tasks(), questions()], [had + 2, 2]);
  assert.ok(JSON.stringify(runVerb(db, 'readRecord', work.id, null).journal).includes(docs.asked.id), 'the close note names the question');
  /* the answer a files each where it was asked, as the session that left it */
  const user = { user: 's1' };
  const docsMade = q.answer(db, { id: docs.asked.id, pick: 'a' }, user).placement.created;
  const trayed = q.answer(db, { id: tray2.asked.id, pick: 'a' }, user).placement.created;
  assert.equal(runVerb(db, 'readRecord', trayed.id, null).whyElsewhere, 'the tray, not this line');
  assert.equal(runVerb(db, 'readRecord', guide.id, null).name, 'write the guide page');
  const struck = runVerb(db, 'taskBlock', { id: work.id }, null);
  assert.deepEqual([struck.steps, struck.struck.map((s) => s.n)], [[], [2, 3]]);
  assert.ok(struck.text.includes(guide.id), 'the block prints the strike with its why');
  const waits = (a, b) => db.prepare('SELECT count(*) AS n FROM depends d JOIN records x ON x.key = d.task JOIN records y ON y.key = d."on" WHERE x.label = ? AND y.label = ?').get(a, b).n;
  assert.equal(waits(bug.id, work.id), 1, 'a step with no after follows the closing task');
  /* a note handing work to an open task by name lands there; a closed one gets no copy, and the reply says so */
  const handed = runVerb(db, 'noteRecord', { id: next.id, text: 'Pane half moved. The 438 measure is left for ' + bug.id + '. The guide check rides ' + work.id + '.' }, S);
  assert.deepEqual([handed.copied, handed.notCopied.map((n) => n.id)], [[bug.id], [work.id]]);
  assert.match(JSON.stringify(runVerb(db, 'readRecord', bug.id, null).journal), new RegExp(next.id + '[^"]*438 measure'));
  assert.equal(runVerb(db, 'readRecord', work.id, null).status, 'done');
  /* a step filed by its number says where it came from */
  assert.match(runVerb(db, 'readRecord', guide.id, null).description, new RegExp('^Step 3 of ' + work.id + ': write the guide page'));
  assert.deepEqual([bug.track, g.readiness(db, next.key).ready], [line.id, false], 'the step goes on the track, before the step it names');
  const docsTrack = t.trackSummary(db, { track: docsMade.track });
  assert.deepEqual([docsTrack.state, JSON.stringify(docsTrack).includes(bug.id)], ['parked', true], 'the step named by number opens it by id');
  assert.equal(t.trackSummary(db, { track: line.id }).state, 'active', 'the session keeps the track it holds');
  /* a drop of a track with its tasks takes their open steps with it */
  g.addItem(db, { task: trayed.id, text: 'wire it' }, 'cli');
  t.dropTrack(db, { track: other.id, reason: 'scrapped', leftovers: 'drop' }, 'cli');
  assert.ok(g.itemsOf(db, db.prepare('SELECT key FROM records WHERE label = ?').get(trayed.id).key)[0].struck);
  /* a close files the steps it left open as one task on the same track, ready now, after the closed one */
  const loose = task(db, line.id, 'Loose ends');
  for (const s of ['measure it', 'write it up']) g.addItem(db, { task: loose.id, text: s }, 'cli');
  const [rest] = runVerb(db, 'taskUpdate', { id: loose.id, status: 'done', checks: { done: [1] } }, S).leftovers;
  assert.deepEqual([rest.track, runVerb(db, 'readRecord', rest.id, null).name, t.trackView(db, { track: line.id }).readySet[0].id], [line.id, 'write it up', rest.id]);
  /* a step waiting on an open task of the held track that nothing there follows is asked with no here, and the close lands */
  const later = task(db, line.id, 'Later work');
  g.addItem(db, { task: later.id, text: 'review the records once in use' }, 'cli');
  const left = runVerb(db, 'taskUpdate', { id: later.id, status: 'done', leftovers: [{ check: 1, runBy: 'fork', tier: 3, unparkWhen: 'task-completes ' + next.id,
    whyElsewhere: 'it reads the records in use; they exist only once ' + next.id + ' ships' }] }, S);
  const parkedQ = q.show(db, left.leftovers[0].asked.id, null);
  assert.deepEqual([runVerb(db, 'readRecord', later.id, null).status, parkedQ.placement.here, parkedQ.options.length], ['done', null, 3]);
});

test('a review covers the code finished before it started; a fix finished after it, or a commit after its cover, reads uncovered', () => {
  const db = board();
  const at = (h) => ({ session: 's1', now: new Date(2026, 10, 4, h) });
  const line = t.newTrack(db, { workstream: 'WS-1', name: 'Coverage' }, CLI_DAY);
  /* a station is known by its label, which a review scope sets; a "Review ..." name alone is a code task */
  const [one, fix] = ['The schema', 'Review fix for the schema'].map((name) => runVerb(db, 'createRecord', { name, description: 'd', track: line.id }, CLI_DAY));
  const review = runVerb(db, 'createRecord', { name: 'Check the schema', description: 'd', track: line.id, reviewScope: 'track' }, CLI_DAY);
  assert.deepEqual(runVerb(db, 'readRecord', review.id, null).labels, ['review']);
  const link = (task, sha, h, n = 10) => runVerb(db, 'commitLink', { repo: 'r', sha: sha.repeat(40), task, via: 'message', at: at(h).now.toISOString(), added: n, removed: 0 }, at(h));
  link(one.id, 'a', 9);
  /* the PC retries a link: the row stays one and the log moves once */
  const lines = () => db.prepare("SELECT count(*) AS n FROM activity WHERE verb = 'commit'").get().n;
  assert.equal(link(one.id, 'a', 9).created, false);
  assert.equal(lines(), 1);
  /* a bare link (the leased write's) keeps the captured stats and time; a capture with stats, zeros included, refreshes them */
  const row = (sha, owned = true) => db.prepare(`SELECT at, files, added, removed FROM commits WHERE sha = ? AND task ${owned ? '<>' : '='} ''`).get(sha.repeat(40));
  const bareLink = (task, sha, h) => runVerb(db, 'commitLink', { repo: 'r', sha: sha.repeat(40), ...(task && { task }), via: 'message', at: at(h).now.toISOString() }, at(h));
  bareLink(one.id, 'a', 11);
  assert.deepEqual({ ...row('a') }, { at: at(9).now.toISOString(), files: '[]', added: 10, removed: 0 });
  runVerb(db, 'commitLink', { repo: 'r', sha: 'a'.repeat(40), task: one.id, via: 'message', at: at(9).now.toISOString(), added: 0, removed: 0 }, at(9));
  assert.equal(row('a').added, 0);
  link(one.id, 'a', 9);
  /* an owned bare link inherits from the unowned capture it replaces */
  runVerb(db, 'commitLink', { repo: 'r', sha: 'e'.repeat(40), at: at(8).now.toISOString(), added: 7, removed: 2, files: [{ path: 'x.js', added: 7, removed: 2 }] }, at(8));
  bareLink(one.id, 'e', 11);
  assert.deepEqual([row('e').at, row('e').added, row('e').removed, JSON.parse(row('e').files)[0].path], [at(8).now.toISOString(), 7, 2, 'x.js']);
  assert.equal(row('e', false), undefined, 'the unowned row is gone');
  assert.throws(() => link('T-404', 'b', 9), (e) => e.message.startsWith('no such task'));
  runVerb(db, 'editRecord', { id: one.id, status: 'done' }, at(10));
  /* a review reads what each task it covers was for: coverage and the review's block carry intent and decisions */
  runVerb(db, 'decide', { title: 'Keys stay text', words: 'never integers for keys', tasks: [one.id], global: true }, at(10));
  const aim = runVerb(db, 'coverage', { scope: line.id }, null).tasks.find((x) => x.id === one.id);
  assert.deepEqual([aim.intent, aim.decisions.map((d) => d.words)], [null, ['never integers for keys']]);
  const reads = runVerb(db, 'taskBlock', { id: review.id }, null).text;
  assert.ok(reads.includes(one.id) && reads.includes('never integers for keys') && !reads.includes(fix.id), reads);
  runVerb(db, 'editRecord', { id: review.id, inHand: true, reason: 'reads the schema' }, at(11));
  link(fix.id, 'c', 12);
  runVerb(db, 'editRecord', { id: fix.id, status: 'done' }, at(12));
  const done = runVerb(db, 'editRecord', { id: review.id, status: 'done' }, at(13));
  assert.deepEqual(done.covers, [one.id], 'the default covers only what finished before the review started');
  const covered = () => Object.fromEntries(runVerb(db, 'coverage', { scope: line.id }, null).tasks.map((x) => [x.id, x.covered]));
  /* review covers with no list on the closed review keeps what it read, never empties it */
  assert.deepEqual(runVerb(db, 'reviewCovers', { review: review.id }, at(13)).covers.map((x) => x.id), [one.id]);
  assert.deepEqual(covered(), { [one.id]: true, [fix.id]: false });
  link(one.id, 'd', 14);
  assert.equal(covered()[one.id], false, 'a commit after the cover uncovers it');
  /* at light nothing reopens: the map draws it as a bead again and the diamond no longer counts it */
  const v = t.trackView(db, { track: line.id });
  assert.ok(v.finished.some((f) => f.id === one.id && !f.review));
  assert.deepEqual(v.finished.find((f) => f.id === review.id).covers, []);
});

/* the placement bypass: one held track, work on it, and another track to file onto */
function bypassLine(session = 's1') {
  const db = board();
  const S = { session };
  const line = t.newTrack(db, { workstream: 'WS-1', name: 'Held line', session }, S);
  const first = task(db, line.id, 'First on the line');
  w.taskUpdate(db, { id: first.id, inHand: true }, S);
  const other = t.newTrack(db, { workstream: 'WS-1', name: 'Other line' }, 'cli');
  const file = (name) => runVerb(db, 'createRecord', { name, description: 'd', tier: 3, track: other.id, whyElsewhere: 'it is the other line' }, S);
  return { db, S, line, first, other, file };
}

test('a go answer frees the session working its gated task until that task closes', () => {
  const { db, S, first, file } = bypassLine();
  const asked = q.register(db, { kind: 'general', name: 'the moves', why: 'A planned set of moves.', projectDir: 'C:/r', session: 's1', blocking: true, ask: 'Shall I make the moves?', pick: 'a', gates: [first.id],
    options: [{ type: 'a', option: 'yes', go: true }, { type: 'b', option: 'no' }] }, S, { strict: false, inherit: false });
  /* the board's go line is its own, in shape.board and the register result */
  assert.deepEqual([asked.board.length, q.show(db, asked.id, null).shape.board], [1, asked.board]);
  assert.ok(file('Before the answer').asked);
  assert.throws(() => q.answer(db, { id: asked.id, pick: 'a' }, S), /only the user/);
  q.answer(db, { id: asked.id, pick: 'a' }, { user: 's1' });
  assert.equal(file('Under the go').asked, undefined);
  w.taskUpdate(db, { id: first.id, status: 'done' }, S);
  assert.ok(file('After the close').asked, 'the close ends it with nothing to clear');
  w.taskUpdate(db, { id: first.id, status: 'open' }, S);
  w.taskUpdate(db, { id: first.id, inHand: true, reason: 'back on it' }, S);
  assert.ok(file('After the reopen').asked, 'a reopen does not bring the spent go back');
});

test('a go-ahead its thread took back carries no permission, and what waited for it is told so', () => {
  const { db, S, first, other, file } = bypassLine();
  const { id } = q.register(db, { kind: 'go', name: 'the moves', projectDir: 'C:/r', session: 's1', blocking: true, ask: 'Shall I make the moves?', pick: 'a', gates: [first.id], runs: [{ step: 'Move the work' }],
    options: [{ type: 'a', option: 'Go', then: 'it moves', go: true }, { type: 'b', option: 'Hold', then: 'nothing moves' }] }, S, { strict: false, inherit: false });
  t.parkTrack(db, { track: other.id, reason: 'publishes on the go', unparkWhen: 'question-answered ' + id }, S);
  const due = w.createRecord(db, { name: 'the announcement', description: 'd', workstream: 'WS-1', wake: 'question-answered ' + id, unplaced: 'no track takes it' }, S);
  const back = q.takeBack(db, { id, reason: 'the plan changed' }, S);
  assert.deepEqual([back.freed.includes(first.id), back.takenBack.noGo, q.show(db, id, null).takenBack.noGo], [true, true, true]);
  for (const one of [first.id, other.id, due.id]) assert.match(String(w.readRecord(db, one).journal), /no go was given/, one);
  assert.ok(file('After the take-back').asked, 'a move is still asked');
  w.reopenRecord(db, { id }, { by: 'user:s1' });
  assert.ok(file('While it waits again').asked);
});

test("another session's running task is asked with no switch, and moves under one", () => {
  const { db, S, line, other } = bypassLine();
  const theirs = task(db, line.id, 'Running elsewhere');
  w.taskUpdate(db, { id: theirs.id, inHand: true, takeOver: true, reason: 'their work' }, { session: 's2' });
  const on = (tr) => Boolean(db.prepare('SELECT 1 FROM track_items WHERE track = ? AND task = ?').get(tr.key, theirs.key));
  const move = () => runVerb(db, 'editRecord', { id: theirs.id, tier: 3, track: other.id, whyElsewhere: 'it is the other line' }, S);
  assert.ok(move().asked, 'with no switch it is asked');
  assert.ok(on(line), 'and it stays on its track');
  runVerb(db, 'bypassPress', { act: 'on', scope: 'every', until: 'off' }, { user: 'tray' });
  assert.equal(move().asked, undefined);
  assert.ok(on(other), 'under a switch it lands at the place named');
});
