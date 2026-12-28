/* The board server's work verbs and label resolution, over an in-memory board. The
   rendered files are read as the old reader split them, their fronts against the key
   order frozen from the old writers. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { freshBoard } from './helpers/board-db.mjs';
import { tempDir } from './helpers/sandbox.mjs';
import { frontText } from '../server/frontmatter.mjs';
import { fileParts, inTodaysOrder } from './helpers/old-store.mjs';

const w = await import('../server/verbs/work.mjs');
const L = await import('../server/verbs/labels.mjs');
const { decide, decisionsFor, decisionTriggers } = await import('../server/verbs/decisions.mjs');
const { savedRecords, undoSaved } = await import('../server/verbs/saved.mjs');
const { recordHistory } = await import('../server/verbs/history.mjs');
const { putRecord } = await import('../server/records.mjs');
const { renderRecord } = await import('../server/render.mjs');
const u = await import('../server/verbs/upkeep.mjs');
const tr = await import('../server/verbs/tracks.mjs');
const { resumeTrack } = await import('../server/verbs/handoffs.mjs');
const qv = await import('../server/verbs/questions.mjs');
const { addEdge, addItem } = await import('../server/verbs/graph.mjs');
const { commitLink } = await import('../server/verbs/coverage.mjs');
const { taskBlock } = await import('../server/verbs/task-block.mjs');
const pf = await import('../server/verbs/profiles.mjs');
const pv = await import('../server/verbs/procedures.mjs');
const pr = await import('../server/verbs/projects.mjs');
const cv = await import('../server/verbs/conversion.mjs');
const { openWordsWarning, laneNote } = await import('../lib/mod-core.mjs');
const { leftAtClose } = await import('../server/handoff-text.mjs');
const { rewriteOffer, droppedTexts, titleLine } = await import('../lib/note-scope.mjs');

/* noon on a day, as a session acting then */
const on = (day, session = 's1') => {
  const [y, m, d] = day.split('-').map(Number);
  return { session, now: new Date(y, m - 1, d, 12, 0, 0) };
};

/* The record's file as the export writes it. */
function fileOf(db, key) {
  const r = db.prepare('SELECT kind, fields, body, layout FROM records WHERE key = ?').get(key);
  const notes = db.prepare('SELECT at, body FROM notes WHERE record = ? ORDER BY position').all(key);
  return renderRecord({ kind: r.kind, fields: JSON.parse(r.fields), body: r.body, layout: r.layout ? JSON.parse(r.layout) : null }, notes);
}

const lines = (db) => db.prepare('SELECT line FROM activity ORDER BY seq').all().map((r) => JSON.parse(r.line));

/* An archived label is reused after its rest and a reopen after archive relabels;
   labels from before the cutover and ids from the old knowledge store resolve through
   their maps. */
test('labels rest and are reused by date, a reopen after archive relabels, and every old id still resolves', () => {
  const db = freshBoard();
  const a = w.createRecord(db, { kind: 'workstream', name: 'A', description: 'd' }, on('2026-01-01'));
  w.createRecord(db, { kind: 'workstream', name: 'B', description: 'd' }, on('2026-01-01'));
  w.closeRecord(db, { id: 'WS-1', outcome: 'done' }, on('2026-01-02'));
  /* closed 01-02: archived 01-16, resting until 02-15 */
  assert.equal(w.createRecord(db, { kind: 'workstream', name: 'C', description: 'd' }, on('2026-02-14')).id, 'WS-3');
  const d = w.createRecord(db, { kind: 'workstream', name: 'D', description: 'd' }, on('2026-02-15'));
  assert.equal(d.id, 'WS-1');
  assert.equal(L.resolveRecord(db, 'WS-1', { day: '2026-02-20' }).key, d.key);
  assert.equal(w.readRecord(db, a.key).name, 'A', 'the key still names the old record');
  w.reopenRecord(db, { id: a.key }, on('2026-03-01'));
  const back = w.readRecord(db, a.key);
  assert.equal(back.id, 'WS-4');
  assert.deepEqual(back.labelHistory, ['WS-1 2026-01-01 2026-01-16', 'WS-4 2026-03-01']);
  const r = L.resolveLabel(db, 'WS-1', { today: '2026-03-01' });
  assert.equal(r.live.key, d.key);
  assert.deepEqual(r.earlier.map((x) => [x.key, x.from, x.to, x.now]), [[a.key, '2026-01-01', '2026-01-16', 'WS-4']]);
  assert.equal(w.noteRecord(db, { id: 'WS-1', text: 'Both are open.' }, on('2026-03-01')).name, 'D', 'the one reopened under a new label left this one');
  assert.equal(L.resolveLabel(db, 'WS-1', { at: '2026-01-10' }).record.key, a.key);
  assert.equal(L.resolveLabel(db, 'WS-1', { at: '2026-02-01' }).record, null);
  assert.equal(L.resolveLabel(db, 'WS-1', { at: '2026-02-20T09:00:00-05:00' }).record.key, d.key);

  /* a label from before the cutover names its old record on a day before it */
  const add = db.prepare('INSERT INTO labels (label, key, kind, "from", "to", origin, position, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  add.run('WS-7', a.key, 'workstream', null, '2026-01-05', 'id-map', 0, JSON.stringify({ old: 'WS-7', key: a.key, name: 'A then' }));
  assert.equal(L.resolveLabel(db, 'WS-7', { at: '2026-01-03' }).record.key, a.key);
  /* an id from the old knowledge store names the knowledge record it became, by its
     label now */
  const k = w.createKnowledge(db, { type: 'gotcha', title: 'The cache misses on resize', global: true }, on('2026-03-02'));
  add.run('tidewatch:G-0001', k.key, null, null, null, 'brain', 0, JSON.stringify({ to: k.key }));
  assert.equal(L.resolveLegacy(db, 'G-0001').entry.label, k.id);
  assert.equal(L.resolveRecord(db, 'k-1').key, k.key, 'a typed label in any case');
});

/* a number can have been used before, and an ended holder never stands in the way of the one in use */
test('a task number two tasks held means the open one, then the one just closed; past that every write is refused with what to send, and a read names the other', () => {
  const db = freshBoard();
  const task = (name, day) => w.createRecord(db, { name, description: 'd' }, on(day));
  const old = task('Fix the export', '2026-01-01');
  w.editRecord(db, { id: 'T-1', status: 'done' }, on('2026-01-02'));
  const next = task('Draw the header', '2026-02-15');
  assert.equal(next.id, 'T-1', 'the number is held twice');
  const other = task('Ship it', '2026-02-15');

  assert.equal(addEdge(db, { task: other.id, on: 'T-1' }, on('2026-02-16')).added, true);
  assert.deepEqual(db.prepare('SELECT "on" FROM depends').all().map((r) => r.on), [next.key]);
  assert.equal(w.taskUpdate(db, { id: 'T-1', checks: { add: ['Ink'] }, note: 'Started.' }, on('2026-02-16')).note.name, 'Draw the header');
  w.taskUpdate(db, { id: 'T-1', checks: { done: [1] }, status: 'done' }, on('2026-02-20'));
  assert.equal(w.noteRecord(db, { id: 'T-1', text: 'A word after the close.' }, on('2026-02-21')).name, 'Draw the header');

  /* both ended long ago */
  const now = on('2026-04-01');
  const both = (e) => [old.key, 'T-1@2026-01-02', 'Fix the export', next.key, 'T-1@2026-02-20', 'Draw the header'].every((x) => e.message.includes(x));
  const writes = {
    note: () => w.noteRecord(db, { id: 'T-1', text: 'Whose?' }, now),
    reopen: () => w.editRecord(db, { id: 'T-1', status: 'open' }, now),
    step: () => addItem(db, { task: 'T-1', text: 'Whose?' }, now),
    edge: () => addEdge(db, { task: other.id, on: 'T-1' }, now),
    gate: () => qv.register(db, { name: 'n', kind: 'general', ask: 'Go?', why: 'w', blocking: false, session: 's1', projectDir: 'C:/repos/my-app', gates: ['T-1'] }, null, now),
    ruling: () => decide(db, { title: 'Ink it black', words: 'black', global: true, tasks: ['T-1'] }, now),
  };
  for (const [what, write] of Object.entries(writes)) assert.throws(write, both, what);
  assert.equal(w.noteRecord(db, { id: 'T-1@2026-01-02', text: 'The first one.' }, now).name, 'Fix the export');
  assert.equal(w.taskUpdate(db, { id: old.key, status: 'open', note: 'Back again.' }, now).note.name, 'Fix the export', 'a reopen gives it a new number, and the note stays with it');
  const link = commitLink(db, { repo: 'app', sha: 'abcdef1', at: '2026-01-02T12:00:00-05:00', task: 'T-1', via: 'message' }, now);
  assert.equal(db.prepare('SELECT task FROM commits').get().task, old.key, 'a commit means the task that held the number the day it was made: ' + link.task);

  const read = w.readRecord(db, 'T-1');
  assert.deepEqual([read.key, read.alsoNamed.map((x) => x.key)], [next.key, [old.key]]);
  assert.equal(w.readRecord(db, next.key).alsoNamed, undefined, 'a key names one');
});

/* a knowledge record carries no workstream, so both workstream filters dropped every one */
test('search and list reach the knowledge of a project by workstream, project and kind, and a search holds every word or the phrase', async () => {
  const { search: find } = await import('../server/verbs/search.mjs');
  const db = freshBoard();
  const ws = w.createRecord(db, { kind: 'workstream', name: 'App', description: 'd', projects: ['C:/repos/app'] }, on('2026-10-25'));
  const k = (title, body, over = { projects: ['C:/repos/app'] }) => w.createKnowledge(db, { type: 'gotcha', title, body, ...over }, on('2026-10-25')).id;
  const row = k('One text', 'a run that takes too long');
  const apart = k('Two texts', 'only long');
  w.noteRecord(db, { id: apart, text: 'and too' }, on('2026-10-25'));
  const one = k('One word', 'long');
  const glob = k('Everywhere', 'long, too', { global: true });
  const other = k('Elsewhere', 'too long', { projects: ['C:/repos/other'] });
  const ruling = decide(db, { title: 'Names the workstream', words: 'x', projects: ['C:/repos/other'], workstreams: [ws.id] }, on('2026-10-25')).id;
  const task = w.createRecord(db, { name: 'Task', description: 'too long', workstream: ws.id, wake: '2099-01-01' }, on('2026-10-25')).id;
  const ids = (input) => { const r = find(db, input); assert.equal(r.total, r.hits.length); return r.hits.map((h) => h.id).sort(); };
  const walked = (input) => find(db, { ...input, count: false }).hits.map((h) => h.id).sort();
  const scoped = { text: 'too long', kind: 'knowledge', projectRepo: 'c:/repos/app' };
  for (const get of [ids, walked]) {
    assert.deepEqual(get(scoped), [row, apart, glob].sort(), 'both words, in one text or two');
    assert.deepEqual(get({ text: 'too long', workstream: ws.id }), [row, apart, glob, task].sort());
    assert.deepEqual(get({ text: '"too long"', kind: 'knowledge' }), [row, other].sort(), 'the phrase alone');
    assert.deepEqual(get({ text: 'too long', projectRepo: 'c:/repos/other' }), [glob, other].sort());
  }
  assert.equal(find(db, scoped).hits.at(-1).id, apart, 'words in one text rank first');
  /* the board's page searches as the CLI does, and says which hit is a journal note's */
  const { searchModel } = await import('../server/web/data.mjs');
  for (const text of ['too long', '"too long"']) assert.deepEqual(searchModel(db, text), find(db, { text, limit: 50 }));
  assert.deepEqual([searchModel(db, 'too and').hits.map((h) => [h.id, h.note]), searchModel(db, ' "" " ').hits, searchModel(db, '').hits], [[[apart, true]], [], []]);
  const listed = (more) => w.listWork(db, { kind: 'knowledge', ...more }).map((e) => e.id);
  assert.deepEqual(listed({ workstream: ws.id }), [row, apart, one, glob, ruling]);
  assert.deepEqual(listed({ projectRepo: 'c:/repos/app' }), [row, apart, one, glob]);
  assert.equal(w.listWork(db, { kind: 'knowledge', body: true })[0].body, 'a run that takes too long');
});

/* Edit flips exactly the named fields plus updated, and an edit that changes no value
   writes nothing. */
test('an edit moves only what it names, a no-op writes nothing, a stale version is refused, and a session holds several tasks in hand', () => {
  const db = freshBoard();
  const t1 = w.createRecord(db, { name: 'One', description: 'd' }, on('2026-10-25'));
  const t2 = w.createRecord(db, { name: 'Two', description: 'd' }, on('2026-10-25'));
  const before = w.readRecord(db, t1.id);
  const r = w.editRecord(db, { id: t1.id, name: 'One again', addLabel: ['hub', 'hub'], inHand: true }, on('2026-10-26'));
  assert.deepEqual(r.changed, ['name', 'labels', 'inHand']);
  const after = w.readRecord(db, t1.id);
  assert.equal(after.name, 'One again');
  assert.deepEqual(after.labels, ['hub']);
  assert.equal(after.inHand, 's1');
  assert.equal(after.created, before.created);
  assert.equal(after.description, before.description);
  assert.notEqual(after.updated, before.updated);

  const seq = lines(db).length;
  const same = w.editRecord(db, { id: t1.id, status: 'open', addLabel: ['hub'] }, on('2026-10-27'));
  assert.deepEqual(same.changed, []);
  assert.equal(lines(db).length, seq, 'a no-op leaves no activity row');
  assert.equal(w.readRecord(db, t1.id).version, after.version, 'and no new version');
  assert.throws(() => w.editRecord(db, { id: t1.id, name: 'x', version: after.version - 1 }, on('2026-10-27')), w.ConflictError);
  assert.throws(() => w.editRecord(db, { id: t1.id, ordinal: 5 }, on('2026-10-27')), /track/, 'a task\'s place is its track');

  /* a second take keeps the first, newest first */
  w.editRecord(db, { id: t2.id, inHand: true }, on('2026-10-27'));
  assert.deepEqual(w.heldTask(db, { session: 's1' }).map((t) => t.id), [t2.id, t1.id]);
  /* a held task names its holder and moves only by a take-over */
  assert.throws(() => w.taskUpdate(db, { id: t2.id, inHand: true }, { ...on('2026-10-28', 's2'), pc: 'pc2' }), (e) => /in hand with a session \(took it yesterday/.test(e.message) && !/\bs1\b/.test(e.message));
  /* the answer says which way the hand moved */
  assert.equal(w.taskUpdate(db, { id: t2.id, inHand: true, takeOver: true }, on('2026-10-28', 's2')).hand, 'taken');
  const over = lines(db).find((l) => l.verb === 'run' && l.changes.how && l.changes.how[1] === 'taken_over');
  assert.deepEqual(over.changes.session, ['s1', null], 'the row the first session hears it from');
  assert.deepEqual(w.heldTask(db, { session: 's1' }).map((t) => t.id), [t1.id]);
  assert.equal(w.taskUpdate(db, { id: t2.id, letGo: true }, on('2026-10-28', 's2')).hand, 'let go');

  /* a task's intent rewrites in place before its work starts; a note alone (the board
     writes some) starts nothing; once started, a note carrying the new text is the amend */
  const t3 = w.createRecord(db, { name: 'Three', description: 'd', intent: 'first plan' }, on('2026-10-25'));
  w.noteRecord(db, { id: t3.id, text: 'found a snag' }, on('2026-10-25'));
  w.editRecord(db, { id: t3.id, intent: 'second plan' }, on('2026-10-25'));
  assert.equal(w.readRecord(db, t3.id).intent, 'second plan');
  w.taskUpdate(db, { id: t3.id, inHand: true }, on('2026-10-26'));
  const amend = w.taskUpdate(db, { id: t3.id, note: 'split by surface: the pane half moves out', intent: 'third plan' }, on('2026-10-26'));
  assert.deepEqual(amend.note.amended, ['intent']);
  assert.equal(w.readRecord(db, t3.id).intent, 'third plan');
  const rows = recordHistory(db, { id: t3.id }).rows;
  assert.deepEqual(rows.map((r) => [r.old, r.new]), [['first plan', 'second plan'], ['second plan', 'third plan']]);
  assert.match(rows[1].why, /split by surface/, 'the note is the why');
  /* a bare note naming a scope change is offered the rewrite, prefilled; an amend is not */
  const bare = w.noteRecord(db, { id: t3.id, text: 'rescoped again' }, on('2026-10-27'));
  assert.ok(rewriteOffer(bare, 'rescoped again').includes('"d"'), 'the current description rides the offer');
  assert.equal(rewriteOffer(amend.note, 'split by surface'), '');
  assert.equal(rewriteOffer(bare, 'used the cache instead of a read; a narrow fix'), '', 'ordinary words offer nothing');
  /* a board older than the amend answers with neither amended nor current: the rewrite was dropped */
  const restated = w.noteRecord(db, { id: t3.id, text: 'restated', intent: 'third plan' }, on('2026-10-27'));
  assert.deepEqual([droppedTexts(amend.note, { intent: 'x' }), droppedTexts(restated, { intent: 'third plan' })], [[], []]);
  assert.deepEqual(droppedTexts({ id: t3.id, note: 'n' }, { intent: 'x' }), ['intent']);

  /* a take hands over the task's block: the rewrite, an open step, the answered gate, a decision
     with its words, the notes since the rewrite, and how many earlier notes it leaves out */
  addItem(db, { task: t3.id, text: 'measure the pane at 238' }, on('2026-10-27'));
  const q = qv.register(db, { name: 'pane colour', gist: 'Which?', projectDir: 'C:/repos/x', session: 's1', blocking: true, ask: 'Clear (a, my pick) or red (b)?',
    pick: 'a', gates: [t3.id], options: [{ type: 'a', option: 'clear' }, { type: 'b', option: 'red' }] }, null, on('2026-10-27'));
  qv.answer(db, { id: q.id, pick: 'b', note: 'only on the blocking chip' }, null, on('2026-10-27'));
  decide(db, { title: 'The pane moves out', words: 'move the pane half out', tasks: [t3.id], global: true }, on('2026-10-27'));
  /* the board's and the mod's own lines are counted, never printed; a typed done claim prints */
  w.noteRecord(db, { id: t3.id, text: laneNote(218000, 'Pane lane', false) }, on('2026-10-27'));
  w.noteRecord(db, { id: t3.id, text: leftAtClose(['T-9 on TR-2']) }, on('2026-10-27'));
  w.noteRecord(db, { id: t3.id, text: 'Done: the pane half moved out, measured at 238' }, on('2026-10-27'));
  const block = w.taskUpdate(db, { id: t3.id, inHand: true }, on('2026-10-28')).block;
  for (const want of ['third plan', 'measure the pane at 238', 'only on the blocking chip', 'move the pane half out', 'rescoped again', 'Done: the pane half moved out', 'show ' + t3.id + ' --journal']) {
    assert.ok(block.includes(want), want + ' in the block:\n' + block);
  }
  assert.ok(!block.includes('found a snag'), 'a note from before the rewrite is counted, not shown');
  assert.ok(!/Lane size|was answered|as it closed/.test(block), 'a board line is counted, not printed:\n' + block);
  assert.match(block, /\b1 earlier note and 3 board lines\b/);
  /* a confirmed ruling is carried by its statement and K-n, its words left in the record */
  const sure = decide(db, { title: 'The pane keeps its width', words: 'yes keep that width please', tasks: [t3.id], global: true, confirmed: true }, on('2026-10-28'));
  const held = taskBlock(db, { id: t3.id }).text;
  assert.ok(held.includes(sure.id + ' The pane keeps its width') && !held.includes('keep that width please') && held.includes('move the pane half out'), held);
  /* an intent rewritten alone prints the title it left; a renamed task keeps its old title in the history */
  assert.ok(titleLine(amend.note).includes('"Three"'));
  const renamed = w.taskUpdate(db, { id: t3.id, note: 'The user turned the pane down', name: 'Three, the pane kept', description: 'keep the pane' }, on('2026-10-28'));
  assert.deepEqual(renamed.note.amended, ['name', 'description']);
  assert.equal(titleLine(renamed.note), '');
  assert.deepEqual(recordHistory(db, { id: t3.id }).rows.filter((r) => r.field === 'name').map((r) => [r.old, r.new, r.why]), [['Three', 'Three, the pane kept', 'The user turned the pane down']]);

  /* a track's goal takes the same amend */
  const ws = w.createRecord(db, { kind: 'workstream', name: 'W', description: 'd' }, on('2026-10-25'));
  const trk = tr.newTrack(db, { name: 'Lane', workstream: ws.id, goal: 'the sweep fixes' }, on('2026-10-25'));
  w.noteRecord(db, { id: trk.id, text: 'now also the read path', goal: 'the sweep fixes and the read path' }, on('2026-10-26'));
  assert.equal(L.resolveRecord(db, trk.id).front.goal, 'the sweep fixes and the read path');
  assert.deepEqual(recordHistory(db, { id: trk.id }).rows.map((r) => [r.field, r.old]), [['goal', 'the sweep fixes']]);
  assert.throws(() => w.noteRecord(db, { id: trk.id, text: 'x', intent: 'y' }, on('2026-10-26')), /takes no intent/);
});

/* A linked wake lands in the ENDING verb's own write, never a second one. */
test('an ending wakes the questions snoozed on it in the same transaction, and gates read through links', () => {
  const db = freshBoard();
  const t = w.createRecord(db, { name: 'Counter', description: 'd' }, on('2026-10-25'));
  const ask = (key, id, fields) => putRecord(db, { key, kind: 'question', slug: 'q', body: '', fields: { id, key, name: id + ' asks', status: 'snoozed', ...fields } });
  ask('qqqqqqq1', 'Q1', { snooze: { wakeOn: t.key, wakeStatus: 'done' }, answered: undefined });
  ask('qqqqqqq2', 'Q2', { status: 'open', blocking: true, gates: [t.key] });
  assert.deepEqual(w.waitsOn(db, t.id).map((q) => [q.id, q.blocking]), [['Q2', true]]);

  w.editRecord(db, { id: t.id, status: 'done' }, { ...on('2026-10-26'), pc: 'pc-1' });
  const q = L.resolveRecord(db, 'Q1').front;
  assert.equal(q.status, 'open');
  assert.equal(q.wokeBy, t.id + ' done');
  assert.equal(q.snooze, undefined);
  assert.deepEqual(Object.keys(q), ['id', 'key', 'name', 'status', 'wokeBy'], 'the echo sits where the snooze was');
  const [edit, wake] = lines(db).slice(-2);
  assert.deepEqual([edit.verb, wake.verb, wake.id], ['edit', 'wake', 'Q1']);
  assert.equal(edit.ts, wake.ts, 'one instant');
  assert.deepEqual([edit.by, 'pc' in edit], ['session:s1', false], "the line keeps today's by");
  assert.deepEqual(db.prepare('SELECT pc FROM activity ORDER BY seq DESC LIMIT 2').all().map((r) => r.pc), ['pc-1', 'pc-1'], 'the PC sits beside the line');
  const done = w.readRecord(db, t.id);
  assert.match(done.closed, /^2026-10-26T/);
  w.editRecord(db, { id: t.id, status: 'open' }, on('2026-10-27'));
  assert.equal(w.readRecord(db, t.id).closed, undefined, 'moving out of an ending clears closed');
});

/* Knowledge supersede mints the replacement or links one, and a superseded record
   stays put. */
test('knowledge supersede mints or links the replacement, a superseded fact stays superseded, and the open list leaves it out', () => {
  const db = freshBoard();
  const fact = { type: 'gotcha', title: 'The cache misses on resize', projects: ['C:/repos/app'] };
  w.createKnowledge(db, { ...fact, legacy: 'tidewatch:G-0001' }, on('2026-10-25'));
  assert.throws(() => w.createKnowledge(db, { ...fact, legacy: 'tidewatch:G-0001' }, on('2026-10-25')), /is already K-1/);
  const r = w.supersedeKnowledge(db, { id: 'K-1', title: 'The corrected cause', body: 'It was the stale key.' }, on('2026-10-25'));
  assert.equal(r.supersededBy, 'K-2');
  assert.equal(w.readRecord(db, 'K-1').status, 'superseded');
  assert.equal(w.readRecord(db, 'K-1').supersededBy, 'K-2');
  assert.deepEqual(w.readRecord(db, 'K-2').projectRepos, ['c:/repos/app'], 'the scope is inherited');
  assert.throws(() => w.supersedeKnowledge(db, { id: 'K-1', by: 'K-2' }, on('2026-10-25')), /already superseded by K-2/);
  assert.throws(() => w.reopenRecord(db, { id: 'K-1' }, on('2026-10-25')), /no reopen verb/);
  w.createKnowledge(db, { ...fact, title: 'third' }, on('2026-10-25'));
  assert.equal(w.supersedeKnowledge(db, { id: 'K-3', by: 'K-2' }, on('2026-10-25')).created, null);
  assert.deepEqual(w.listWork(db, { kind: 'knowledge' }).map((e) => e.id), ['K-2']);
  assert.deepEqual(w.listWork(db, { kind: 'knowledge', all: true }).map((e) => e.id), ['K-1', 'K-2', 'K-3']);
  const text = fileOf(db, L.resolveRecord(db, 'K-2').key);
  const rec = fileParts(text);
  assert.ok(text.startsWith('---\n' + frontText(rec.front) + '---\n') && inTodaysOrder('knowledge', Object.keys(rec.front)), text);
  assert.equal(rec.sections.Body, 'It was the stale key.');

  /* a fact retires with a reason and no replacement, out of the active reads, and comes back */
  const glob = w.createKnowledge(db, { ...fact, title: 'The lib glob', files: ['lib/*.mjs'] }, on('2026-10-25'));
  w.retireKnowledge(db, { id: glob.id, reason: 'the cache was rewritten' }, on('2026-10-25', 's2'));
  assert.deepEqual([w.readRecord(db, glob.id).status, decisionTriggers(db, {}).some((t) => t.id === glob.id)], ['retired', false]);
  assert.throws(() => w.amendKnowledge(db, { id: glob.id, body: 'x' }, on('2026-10-25')), /reinstate/);
  assert.ok(!w.listWork(db, { kind: 'knowledge' }).some((e) => e.id === glob.id), 'the open list leaves it out');
  w.reinstateKnowledge(db, { id: glob.id, reason: 'the old cache is back' }, on('2026-10-26'));
  assert.deepEqual(recordHistory(db, { id: glob.id }).rows.map((x) => [x.old, x.new]), [['active', 'retired'], ['retired', 'active']]);
  assert.ok(decisionTriggers(db, {}).some((t) => t.id === glob.id) && !w.readRecord(db, glob.id).closed, 'active again, it points as before');
  /* back after its archive day, it takes a fresh label */
  w.retireKnowledge(db, { id: glob.id, reason: 'gone again' }, on('2026-10-26'));
  assert.notEqual(w.reinstateKnowledge(db, { id: glob.id, reason: 'back' }, on('2026-11-20')).id, glob.id);

  /* one decide call lands the ruling's links and the supersede together */
  const ws = w.createRecord(db, { kind: 'workstream', name: 'Rulings', description: 'd' }, on('2026-10-25'));
  const task = w.createRecord(db, { name: 'Wire the rows', description: 'd', workstream: ws.id }, on('2026-10-25'));
  const was = w.createKnowledge(db, { type: 'decision', title: 'Cards first', tasks: [task.id], projects: ['C:/repos/app'] }, on('2026-10-25'));
  const d = decide(db, {
    title: 'Rows first', words: 'rows, not cards', tasks: [task.id], workstreams: [ws.id], files: ['lib\\*.mjs'], commands: ['npm test'],
    supersedes: was.id, projects: ['C:/repos/app'],
  }, on('2026-10-26'));
  assert.deepEqual([d.superseded, w.readRecord(db, was.id).supersededBy], [[was.id], d.id]);
  const back = w.readRecord(db, d.id);
  assert.deepEqual([back.tasks, back.workstreams, back.labels, back.files], [[task.id], [ws.id], [ws.id], ['lib/*.mjs']]);
  assert.deepEqual(decisionsFor(db, { task: task.id }).map((x) => x.id), [d.id], 'the superseded one is out of force');
  assert.throws(() => w.retireKnowledge(db, { id: d.id, reason: 'x' }, on('2026-10-26')), /ruling: it changes only by supersede/);
  /* the words' token answers the question the ruling names; without one the result warns it is still open */
  const ask = (name) => qv.register(db, {
    name, gist: 'Which?', projectRepo: 'C:/repos/app', session: 's1', blocking: false, workstream: ws.id,
    ask: 'Rows (a, my pick) or cards (b)?', pick: 'a', options: [{ type: 'a', option: 'rows' }, { type: 'b', option: 'cards' }],
  }, null, on('2026-10-26'));
  const [q1, q2] = [ask('which'), ask('which again')];
  assert.equal(ask('which again').id, q2.id, 'asked again after a lost reply, it is one question while it is open');
  const n1 = q1.id.slice(1);
  const said = decide(db, { title: 'Cards', words: n1 + 'b, cards it is', question: q1.id, global: true }, on('2026-10-26'));
  assert.deepEqual([said.answered, said.warning, qv.show(db, { id: q1.id }).status], [q1.id + 'b', undefined, 'answered']);
  /* a ruling that answers a question is confirmed by the board, and an edit keeps the mark */
  w.editKnowledge(db, { id: said.id, addRef: ['onboard:fact:y'] }, on('2026-10-26'));
  assert.deepEqual([said.confirmed, w.readRecord(db, said.id).confirmed, d.confirmed], [true, true, undefined]);
  const odd = decide(db, { title: 'Rows', words: q2.id.slice(1) + 'z please', question: q2.id, global: true }, on('2026-10-26'));
  assert.ok(!odd.answered && /still open/.test(odd.warning), 'a letter no option has answers nothing');
  const bare = decide(db, { title: 'Rows', words: 'rows', question: q2.id, global: true }, on('2026-10-26'));
  assert.ok(bare.warning.startsWith(q2.id) && /still open/.test(bare.warning) && !bare.answered, bare.warning);
  const again = decide(db, { title: 'Again', words: n1 + 'a', question: q1.id, global: true }, on('2026-10-26'));
  assert.equal(again.warning, undefined, 'an answered question gives no warning');
  /* naming a question confirms nothing by itself: an open one, or a title that is not the option pressed, stays unconfirmed */
  assert.deepEqual([bare.confirmed, again.confirmed], [undefined, undefined]);
  /* words that ask the session back leave the choice open; the decide reply warns, and settled words do not */
  assert.ok(openWordsWarning('option a, a stop button on the right or the left or something. Thoughts/ideas?', d.id).includes(d.id));
  assert.equal(openWordsWarning(n1 + 'b, cards it is', d.id), '');

  /* rewritten in place until another session reads it; then an amend keeps the number and the old text */
  const k = w.createKnowledge(db, { type: 'decision', title: 'Bands first', body: 'bands', global: true, session: 's1' }, on('2026-10-26'));
  assert.deepEqual(w.editKnowledge(db, { id: k.id, body: 'bands, then rows' }, on('2026-10-26')).changed, ['body']);
  w.readRecord(db, { id: k.id, session: 's1' });
  w.editKnowledge(db, { id: k.id, name: 'Bands come first' }, on('2026-10-26'));
  w.readRecord(db, { id: k.id, session: 's2' });
  assert.throws(() => w.editKnowledge(db, { id: k.id, body: 'rows' }, on('2026-10-27')), (e) => /in use \(.*read it/.test(e.message) && !/\bs2\b/.test(e.message));
  /* a ref and a project change no text a reader relied on, so they land on a record in use */
  assert.deepEqual(w.editKnowledge(db, { id: k.id, addRef: ['onboard:fact:x'], addProject: ['C:/Work/App'] }, on('2026-10-27')).changed, ['refs', 'projectRepos']);
  assert.ok(w.readRecord(db, k.id).refs.includes('onboard:fact:x'));
  /* a gotcha's file globs reach the mod's watcher beside the decisions (its files alone), and an edit adds one */
  const g = w.createKnowledge(db, { type: 'gotcha', title: 'Schema edits need a migration', body: 'b', files: ['src\\db\\**'], commands: ['npm run db'], projects: ['C:/repos/app'] }, on('2026-10-27'));
  w.editKnowledge(db, { id: g.id, addFile: ['./migrations/*.sql', '(Search, read) docs\\db.md'] }, on('2026-10-27'));
  const fired = decisionTriggers(db, { project: 'C:/repos/app' }).find((t) => t.id === g.id);
  assert.deepEqual([fired.type, fired.files, fired.commands], ['gotcha', ['src/db/**', 'migrations/*.sql', '(read search) docs/db.md'], []]);
  /* a misspelt occasion would never point, so it is refused */
  assert.throws(() => w.editKnowledge(db, { id: g.id, addFile: ['(raed) docs/db.md'] }, on('2026-10-27')), /edit, read or search/);
  /* the lease names the caller's device, as the amend does, never the hostname its input sent */
  const desk = { ...on('2026-10-27', 's2'), pc: 'DESK' };
  const line = tr.newTrack(db, { name: 'Desk line', workstream: ws.id }, 'cli');
  tr.acquireLease(db, { track: line.id, session: 's2', pc: 'OTHERPC' }, desk);
  w.amendKnowledge(db, { id: k.id, body: 'and cards last' }, desk);
  assert.equal(resumeTrack(db, { track: line.id, session: 's3' }, on('2026-10-27', 's3')).holder.pc, 'DESK');
  const amended = w.readRecord(db, k.id);
  assert.equal(amended.id, k.id, 'the number is kept');
  assert.match(amended.sections.Body, /^bands, then rows\n\nAmended 2026-10-27 .*and cards last$/);
  /* the stored paragraph names the writer's PC by name, never its session id */
  assert.ok(amended.sections.Body.includes('DESK') && !/\bs2\b/.test(amended.sections.Body), amended.sections.Body);
  assert.match(amended.amended, /^2026-10-27T/);
  const rows = recordHistory(db, { id: k.id }).rows;
  assert.deepEqual(rows.filter((r) => r.field === 'body').map((r) => r.old), ['bands', 'bands, then rows'], 'every old text is kept');
  assert.match(lines(db).at(-1).changes.history[1], /^#\d+$/, 'the activity line names the history row, not the text');
  /* an amend that names no session names its writer in words, never the raw actor */
  w.amendKnowledge(db, { id: k.id, body: 'checked from a shell' }, { now: on('2026-10-28').now, pc: 'DESK' });
  const plain = w.readRecord(db, k.id).sections.Body.split('\n\n').at(-1);
  assert.ok(plain.includes('DESK') && !/\bcli\b/.test(plain), plain);
  /* undoing the second amend puts back the first's stamp; undoing both clears it */
  const p = w.createKnowledge(db, { type: 'gotcha', title: 'Pointer', body: 'old plans', projects: ['C:/repos/app'] }, on('2026-10-27'));
  const first = w.amendKnowledge(db, { id: p.id, body: 'plans/a' }, on('2026-10-27')).amended;
  const once = w.readRecord(db, p.id).sections.Body;
  w.amendKnowledge(db, { id: p.id, body: 'plans/b' }, on('2026-10-28'));
  w.editKnowledge(db, { id: p.id, body: once }, on('2026-10-29'));
  assert.equal(w.readRecord(db, p.id).amended, first);
  w.editKnowledge(db, { id: p.id, body: 'old plans' }, on('2026-10-29'));
  assert.equal(w.readRecord(db, p.id).amended, undefined);
});

/* the board keeps itself current while upkeep is on, each change by board:upkeep with its cause. */
const upkeepBoard = () => {
  const db = freshBoard();
  const ws = w.createRecord(db, { kind: 'workstream', name: 'Upkeep', description: 'd', projectRepos: ['github.com/me/app'] }, on('2026-10-25'));
  return { db, ws };
};
const statusOf = (db, id) => L.resolveRecord(db, id).front.status;

/* the user's override of a record in use, decided by Allow or Keep (the user actor) */
const o = await import('../server/verbs/override.mjs');
const { backup, pickCopy, restore } = await import('../server/maint.mjs');
const { openDb } = await import('../server/db.mjs');
const { migrate } = await import('../server/migrate.mjs');
const { search } = await import('../server/verbs/search.mjs');
const pressed = (day) => ({ ...on(day), user: 's1' });
/* the user's act under its new name */
const user = (day) => ({ ...on(day), by: 'user:s1' });
const ask = (db, kind, items, day, session = 's1') => o.overrideRequest(db, { kind, items, reason: 'an import wrote it wrong', summary: 'Fix what the import wrote' }, on(day, session));

test('an override: Allow fixes a used record and keeps the old text; Keep stops the same ask; a note leaves a waiting request, a changed text voids it', () => {
  const db = freshBoard();
  const k = w.createKnowledge(db, { type: 'gotcha', title: 'The board port', body: 'The port is 1748.', global: true, session: 's1' }, on('2026-10-20'));
  assert.deepEqual(ask(db, 'fix', [{ record: k.id, name: 'The board\'s port' }], '2026-10-21').edited, [k.id], 'nothing has used it, so it is rewritten at once');
  w.readRecord(db, { id: k.id, session: 's2' });
  const r = ask(db, 'fix', [{ record: k.id, body: 'The port is 17480.' }], '2026-10-21');
  /* one field fixed carries its words now and as proposed, on the answer and the band row */
  const was = { before: 'The port is 1748.', after: 'The port is 17480.' };
  assert.deepEqual([r.change, u.bandCalls(db, {}, on('2026-10-21')).rows[0].change].map((c) => ({ before: c.before, after: c.after })), [was, was]);
  assert.ok(!/;/.test(r.measured), r.measured);
  const both = ask(db, 'fix', [{ record: k.id, name: 'Port' }], '2026-10-21', 's3');
  assert.deepEqual([both.joined, both.measure.sections], [[r.request], { Body: 1, name: 1 }], 'one press decides both');
  w.noteRecord(db, { id: k.id, text: 'seen on staging' }, on('2026-10-22', 's3'));
  assert.throws(() => o.overrideDecide(db, { request: both.request, decision: 'allow' }, on('2026-10-22')), /the user's own press/);
  o.overrideDecide(db, { request: both.request, decision: 'allow' }, pressed('2026-10-22'));
  const back = w.readRecord(db, k.id);
  assert.equal(back.sections.Body, 'The port is 17480.');
  assert.match(back.corrected, /^2026-10-22T/);
  assert.deepEqual(recordHistory(db, { id: k.id }).rows.filter((x) => x.old === 'The port is 1748.').map((x) => x.new), ['The port is 17480.']);

  const again = ask(db, 'fix', [{ record: k.id, body: 'The port is 9.' }], '2026-10-23');
  o.overrideDecide(db, { request: k.id, decision: 'keep' }, user('2026-10-23'));
  assert.equal(w.readRecord(db, k.id).sections.Body, 'The port is 17480.');
  assert.throws(() => ask(db, 'fix', [{ record: k.id, body: 'The port is 9.' }], '2026-10-24'), /kept it as written/);
  assert.ok(!w.readRecord(db, k.id).journal.includes('The port is 9.'), 'the Keep note carries no proposed text');

  const moved = ask(db, 'fix', [{ record: k.id, body: 'The port is 1.' }], '2026-10-24');
  assert.notEqual(moved.request, again.request);
  w.amendKnowledge(db, { id: k.id, body: 'on the LAN' }, on('2026-10-24', 's2'));
  assert.throws(() => o.overrideDecide(db, { request: moved.request, decision: 'allow' }, pressed('2026-10-25')), /changed since asked/);
  const [row] = u.bandCalls(db, {}, on('2026-10-25')).rows;
  assert.deepEqual([row.kind, row.changed, row.presses.map((p) => p.label)], ['override', true, ['Keep']]);
  assert.match(w.readRecord(db, k.id).sections.Body, /17480.*\n\nAmended/s, 'nothing was applied');

  /* expired unanswered: the band row's Keep is the only press, Allow is refused, the asker hears it */
  o.overrideDecide(db, { request: moved.request, decision: 'keep' }, pressed('2026-10-25'));
  const late = ask(db, 'fix', [{ record: k.id, body: 'The port is 2.' }], '2026-10-25');
  const [stale] = u.bandCalls(db, {}, on('2026-11-30')).rows;
  assert.deepEqual([stale.expired, stale.presses.map((p) => p.label)], [true, ['Keep']]);
  assert.throws(() => o.overrideDecide(db, { request: late.request, decision: 'allow' }, pressed('2026-11-30')), /expired/);
  const drop = lines(db).at(-1).changes;
  assert.deepEqual([drop.dropped[1], drop.asker[1]], ['expired', 's1'], 'the drop names the asker for its inbox');
});

test('a session takes back the ruling, the fact and the note it saved, and nothing another session saved', () => {
  const { db } = upkeepBoard();
  const day = '2026-10-28';
  const old = decide(db, { title: 'Old', words: 'old', global: true }, on(day, 's2'));
  const ruling = decide(db, { title: 'New', words: 'new', global: true, supersedes: old.id }, on(day));
  const fact = w.createKnowledge(db, { type: 'gotcha', global: true, title: 'A trap', body: 'It bites.' }, on(day));
  /* the same save sent again after a lost reply is kept once */
  assert.deepEqual([decide(db, { title: 'New', words: 'new', global: true, supersedes: old.id }, on(day)).id, w.createKnowledge(db, { type: 'gotcha', global: true, title: 'A trap', body: 'It bites.' }, on(day)).id], [ruling.id, fact.id]);
  const task = w.createRecord(db, { name: 'Noted', description: 'd', workstream: w.createRecord(db, { kind: 'workstream', name: 'Notes', description: 'd' }, on(day)).id }, on(day));
  w.noteRecord(db, { id: task.id, text: 'kept by the other chat' }, on(day, 's2'));
  w.noteRecord(db, { id: task.id, text: 'a wrong note' }, on(day));
  assert.deepEqual(savedRecords(db, { session: 's1' }, on(day)).map((r) => r.kind).sort(), ['decision', 'fact', 'note']);
  assert.throws(() => undoSaved(db, { id: old.id }, on(day)), /not saved in this session/);
  assert.deepEqual(undoSaved(db, { id: ruling.id }, on(day)).restored, [old.id]);
  undoSaved(db, { id: fact.id }, on(day));
  undoSaved(db, { id: task.id }, on(day));
  assert.deepEqual([old, ruling, fact].map((k) => statusOf(db, k.id)), ['active', 'withdrawn', 'retired']);
  assert.deepEqual(db.prepare("SELECT body FROM notes WHERE body LIKE '%chat' OR body LIKE 'a wrong%'").all().map((n) => n.body), ['kept by the other chat']);
  assert.deepEqual(savedRecords(db, { session: 's1' }, on(day)).map((r) => [r.kind, r.state, r.title]).sort(), [['decision', 'undone', 'New'], ['fact', 'undone', 'A trap'], ['note', 'undone', 'a wrong note']]);
});

test('a scrub hides the text from the record, search and activity at once; unscrub puts it back inside 7 days; after that it reads as purged', () => {
  const { db, ws } = upkeepBoard();
  const secret = 'tok-hunter2-secret';
  const t = w.createRecord(db, { name: 'Wire the token', description: 'use ' + secret, workstream: ws.id }, on('2026-10-20'));
  w.editRecord(db, { id: t.id, description: 'use the token' }, on('2026-10-20'));
  w.noteRecord(db, { id: t.id, text: 'pasted ' + secret + ' here' }, on('2026-10-20'));
  const holds = () => [JSON.stringify(w.readRecord(db, t.id)).includes(secret), search(db, { text: secret }).total > 0,
    lines(db).some((l) => JSON.stringify(l).includes(secret)), recordHistory(db, { id: t.id }).rows.some((h) => String(h.old).includes(secret))];
  assert.deepEqual(holds(), [true, true, true, true]);
  const scrub = (summary, day) => o.overrideRequest(db, { kind: 'scrub', items: [{ record: t.id, text: secret }], reason: 'a live token', summary }, on(day));
  assert.throws(() => scrub('Remove ' + secret, '2026-10-21'), /never carry the text/);
  const r = scrub('Remove a token from ' + t.id, '2026-10-21');
  assert.ok(!JSON.stringify(o.overrideView(db, { request: r.request })).includes(secret), 'the request page never shows it');
  const done = o.overrideDecide(db, { request: r.request, decision: 'allow' }, pressed('2026-10-21'));
  assert.ok(done.unreached.length, 'it names what it could not reach');
  assert.deepEqual(holds(), [false, false, false, false]);
  const press = u.bandCalls(db, {}, on('2026-10-22')).rows.find((x) => x.kind === 'scrub').presses[0];
  o[press.verb](db, press.input, pressed('2026-10-22'));
  assert.deepEqual(holds().slice(0, 2), [true, true], 'unscrub puts the text and its search back');

  const s = scrub('Remove it again', '2026-10-22');
  o.overrideDecide(db, { request: s.request, decision: 'allow' }, pressed('2026-10-22'));
  /* a night's copy made during the seal never keeps the original */
  const { file } = backup(db, tempDir('askerdo-backup-'), 30, new Date(2026, 9, 23));
  assert.ok(!readFileSync(file).includes('hunter2'), 'the backup holds no trace of the scrubbed text');
  assert.equal(db.prepare('SELECT count(*) AS n FROM seals').get().n, 1, 'the live seal stays for an unscrub');
  /* left as it is, the card goes everywhere and the text can still come back */
  const card = () => u.bandCalls(db, {}, on('2026-10-23')).rows.find((x) => x.kind === 'scrub');
  const away = card().presses.at(-1);
  o[away.verb](db, away.input, pressed('2026-10-23'));
  assert.equal(card(), undefined);
  o.overrideUnscrub(db, { id: t.id }, pressed('2026-10-23'));
  assert.equal(holds()[0], true);
  o.overrideDecide(db, { request: scrub('Remove it once more', '2026-10-23').request, decision: 'allow' }, pressed('2026-10-23'));
  assert.ok(card(), 'a later removal has its own card');
  assert.deepEqual(u.bandCalls(db, {}, on('2026-10-31')).rows.filter((x) => x.kind === 'scrub'), [], 'past its date it leaves the band');
  assert.throws(() => o.overrideUnscrub(db, { id: t.id }, pressed('2026-10-31')), /purged on 2026-10-30/);
  assert.equal(o.purgeSeals(db, new Date(2026, 9, 31)), 1);
});

/* the one restore the PC's board and a server's share */
test('a restore brings a copy in and keeps the live files aside, the main file alone complete; a copy that fails the check leaves the live files in place', () => {
  const dir = tempDir('askerdo-backup-');
  const count = (f) => { const d = openDb(f); try { return d.prepare('SELECT count(*) AS n FROM records').get().n; } finally { d.close(); } };
  const db = openDb(join(dir, 'board.db'));
  migrate(db);
  w.createKnowledge(db, { type: 'gotcha', title: 'Written before the copy', body: 'Kept.', global: true, session: 's1' }, on('2026-11-01'));
  backup(db, join(dir, 'backups'), 30, new Date(2026, 10, 1));
  w.createKnowledge(db, { type: 'gotcha', title: 'Written after the copy', body: 'Gone.', global: true, session: 's1' }, on('2026-11-02'));
  /* a killed board leaves its last writes in the WAL; its files as they stood then */
  const live = join(dir, 'killed', 'askerdo.db');
  mkdirSync(join(dir, 'killed'));
  for (const s of ['', '-wal']) copyFileSync(join(dir, 'board.db') + s, live + s);
  db.close();
  const r = restore(live, pickCopy('2026-11-01', [join(dir, 'backups')]));
  assert.ok(r.ok, JSON.stringify(r.check));
  const before = count(join(dir, 'board.db'));
  assert.equal(count(live), before - 1, 'the record written after the copy is gone');
  /* the guide's way back restores the set-aside main file alone */
  const alone = join(dir, 'alone.db');
  copyFileSync(join(r.aside, 'askerdo.db'), alone);
  assert.equal(count(alone), before, 'the set-aside file holds every write');
  const broken = join(dir, 'broken.db');
  writeFileSync(broken, 'not a database');
  assert.equal(restore(live, broken).ok, false);
  assert.equal(count(live), before - 1, 'a failed check puts the live file back');
});

/* the new folder's first session scans its procedures before the move, so the card it made there is a twin, not a holder. */
test('projects rename moves every record of a project onto its new name in one go; the dry run counts it and writes nothing; a name in use is refused', () => {
  const { projectsRename } = pr;
  const db = freshBoard();
  const OLD = 'github.com/someone/old-name';
  const NEW = 'github.com/someone/new-name';
  const [MAIN, TREE] = ['C:/repos/old-name', 'C:/repos/old-name-lane'];
  const day = on('2026-10-30');
  const ws = w.createRecord(db, { kind: 'workstream', name: 'Build', description: 'd', projectRepos: [OLD] }, day);
  w.createRecord(db, { kind: 'workstream', name: 'Other', description: 'd', projectRepos: ['github.com/someone/other'] }, day);
  const k = w.createKnowledge(db, { type: 'gotcha', title: 'The cache misses on resize', projectRepos: [OLD] }, day);
  const question = qv.register(db, {
    name: 'where', gist: 'Where?', projectRepo: OLD, project: 'old-name', session: 's1', blocking: false, workstream: ws.id,
    ask: 'Here (a, my pick) or there (b)?', pick: 'a', options: [{ type: 'a', option: 'here' }, { type: 'b', option: 'there' }],
  }, null, day);
  const proc = { slug: 'release', title: 'Release', summary: 'Ship it.', triggers: { words: ['release'], commands: [], files: [] }, repos: {}, refs: [] };
  const card = pv.scanProject(db, { project: MAIN, repo: OLD, files: [{ name: 'release.md', proc }] }, day).created[0];
  const twin = pv.scanProject(db, { project: 'C:/repos/new-name', repo: NEW, files: [{ name: 'release.md', proc }] }, day).created[0];
  pf.profileDefine(db, { name: 'dev', set: ['agent.soft=200k'] }, day);
  pf.profileAdd(db, { record: MAIN, name: 'dev', repo: OLD }, day);
  pf.profileAdd(db, { record: TREE, name: 'guard-on', repo: OLD }, day);
  cv.conversionPut(db, { project: OLD, run: 'r1', rows: [{ source: 'docs/rules.md', kind: 'file', hash: 'abc', records: [k.id] }] }, day);

  assert.throws(() => projectsRename(db, { from: OLD, to: 'github.com/someone/other' }, day), /already holds records \(WS-2\)/);
  const rows = db.prepare('SELECT count(*) AS n FROM activity').get().n;
  const dry = projectsRename(db, { from: OLD, to: NEW, folders: [{ from: MAIN, to: 'C:/repos/new-name' }], dryRun: true }, day);
  assert.deepEqual([dry.moved, dry.retired, dry.unmapped], [{ question: 1, workstream: 1, knowledge: 1, procedure: 1, profile: 1, conversion: 1 }, [twin], [TREE]]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM activity').get().n, rows, 'the dry run writes nothing');
  assert.equal(L.resolveRecord(db, question.id).fields.projectRepo, OLD);

  const folders = [{ from: MAIN, to: 'C:/repos/new-name' }, { from: TREE, to: 'C:/repos/new-name-lane' }];
  const done = projectsRename(db, { from: OLD, to: NEW, folders }, day);
  assert.deepEqual([done.moved, done.unmapped], [dry.moved, []]);
  const at = (id) => L.resolveRecord(db, id).fields;
  assert.deepEqual([at(question.id).projectRepo, at(question.id).project, at(ws.id).projectRepos, at(k.id).projectRepos, at(card).projectRepo, at(twin).status],
    [NEW, 'new-name', [NEW], [NEW], NEW, 'retired']);
  assert.deepEqual(at('WS-2').projectRepos, ['github.com/someone/other'], 'another project stays');
  assert.deepEqual([cv.conversionMap(db, { project: OLD }).rows.length, cv.conversionMap(db, { project: NEW }).rows.map((r) => r.source)], [0, ['docs/rules.md']], 'the map moves too');
  const subs = pf.loadProfiles(db).subscriptions;
  assert.deepEqual([subs['repo:' + OLD], subs['repo:' + NEW].dirs], [undefined, ['C:/repos/new-name', 'C:/repos/new-name-lane']]);
  /* the readers find the project by its new name */
  assert.deepEqual(qv.list(db, { projectRepo: NEW }).map((x) => x.id), [question.id]);
  assert.equal(pf.effective(db, { record: 'C:/repos/new-name-lane', repo: NEW }).settings['agent.on'].value, true);
  const row = lines(db).filter((l) => l.kind === 'project');
  assert.deepEqual([row.length, row[0].verb, row[0].changes.project], [1, 'rename', [OLD, NEW]], 'one activity line');
  assert.match(row[0].note, /1 question/);
  assert.deepEqual(projectsRename(db, { from: OLD, to: NEW }, day).activity, null, 'a second run finds nothing to move');
});
