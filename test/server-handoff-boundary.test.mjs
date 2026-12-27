/* Work filed in a handoff's own second belongs to exactly one leg: stamps hold whole
   seconds, so the activity log orders the tie. A backdated import keeps time order. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { runVerb } from '../server/verbs/index.mjs';
import { freshBoard } from './helpers/board-db.mjs';

const T = Date.parse('2026-11-02T10:00:00.000Z');

function board(t) {
  const db = freshBoard();
  t.after(() => db.close());
  let now = T;
  const at = ms => { now = ms; };
  const call = (verb, input, session = 'one') => runVerb(db, verb, input, { session, pc: 'pc1', now: new Date(now) });
  const ws = call('createRecord', { kind: 'workstream', name: 'Boundary', description: 'Synthetic' });
  const tr = call('newTrack', { workstream: ws.id, name: 'Line', session: 'one' });
  const file = (name, session = 'one') => call('createRecord', { name, description: 'Synthetic', track: tr.key }, session);
  const handoff = (session = 'one') => call('writeHandoff', { track: tr.key, focus: 'Go on.', state: 'State.', verify: [{ path: '/repo' }], session }, session);
  const growth = () => db.prepare('SELECT fields FROM handoffs WHERE track = ? ORDER BY id').all(tr.key).map(r => JSON.parse(r.fields).growth);
  const added = g => (g.added || '').split(' ').filter(Boolean);
  const label = key => db.prepare('SELECT label FROM records WHERE key = ?').get(key).label;
  const found = () => call('trackFound', { track: tr.key, since: 'handoff' }).tasks.map(r => r.id);
  const leg = session => call('trackView', { track: tr.key, leaseSequence: true, foundThisLeg: true }, session).foundThisLeg.tasks.map(r => r.id).sort();
  return { db, at, call, tr, file, handoff, growth, added, label, found, leg };
}

test('a task filed in a handoff\'s second counts in the leg it was filed in, once', t => {
  const b = board(t);
  // The first leg includes the track's own second.
  const first = b.file('Filed with the track');
  b.at(T + 3000);
  const before = b.file('Filed before the handoff');
  b.handoff();
  b.call('resumeTrack', { track: b.tr.key, session: 'two' }, 'two');
  const after = b.file('Filed after it', 'two');
  assert.deepEqual(b.found(), [after.id]);
  assert.deepEqual(b.leg('two'), [after.id]);
  b.at(T + 3500);
  const later = b.file('Later in the same second', 'two');
  b.at(T + 9000);
  b.handoff('two');
  b.call('resumeTrack', { track: b.tr.key, session: 'three' }, 'three');
  const [one, two] = b.growth();
  assert.deepEqual(b.added(one).map(b.label), [first.id, before.id]);
  assert.deepEqual(b.added(two).map(b.label), [after.id, later.id]);
  assert.equal(one.tasksAdded + two.tasksAdded, 4);
  assert.deepEqual(b.found(), []);
});
