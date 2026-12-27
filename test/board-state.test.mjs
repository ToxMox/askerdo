/* The tray's readings, in process: a snapshot of the local board's questions
 * in, the dot, the counts and the cards out, every payload synthetic. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { dotState, trayCards } from '../lib/board-state.mjs';

/* A minimal question in the shape the local board's snapshot carries. */
function q(over = {}) {
  return {
    id: 'Q1',
    name: 'store shape',
    status: 'open',
    blocking: true,
    created: '2026-08-20',
    ...over,
  };
}

const snap = (entries, unreadable = []) => ({ entries, unreadable });

/* ---- the live dot ------------------------------------------------------ */

/* The ONE rule every surface wearing the dot derives its face from: the served
   shells call this, the open page transcribes it, and the tray reads its result
   off the ping header. */
test('the dot is blocking, then waiting, then quiet, over every project at once', () => {
  const blocks = q({ id: 'Q1', blocking: true });
  const asks = q({ id: 'Q2', blocking: false });
  assert.equal(dotState(snap([blocks])), 'blocking');
  assert.equal(dotState(snap([asks])), 'waiting');
  /* one blocking question anywhere wins, whatever order the store hands them
     over in and whatever project each of them belongs to */
  assert.equal(dotState(snap([asks, blocks])), 'blocking');
  assert.equal(dotState(snap([blocks, asks])), 'blocking');
  assert.equal(dotState(snap([asks, q({ id: 'Q3', blocking: false })])), 'waiting');
});

test('snoozed, answered, and dropped never light the dot', () => {
  for (const status of ['snoozed', 'answered', 'dropped']) {
    /* blocking: true is deliberate: a closed question keeps the flag it was
       registered with, and the flag alone must never light the corner */
    assert.equal(dotState(snap([q({ status, blocking: true })])), 'quiet', status);
  }
  /* and one open question beside them is still the whole answer */
  assert.equal(dotState(snap([
    q({ id: 'Q1', status: 'answered', blocking: true }),
    q({ id: 'Q2', status: 'snoozed', blocking: true }),
    q({ id: 'Q3', status: 'open', blocking: false }),
  ])), 'waiting');
  /* a status no verb ever writes is not open either */
  assert.equal(dotState(snap([q({ status: 'weird', blocking: true })])), 'quiet');
});

/* ---- the tray menu's two readings -------------------------------- */

/* THE MENU'S QUESTION LINES: the open blocking questions, oldest first, at most
   five, each cut to the wire bound. */
test('trayCards names the oldest blocking questions and no others', () => {
  assert.deepEqual(trayCards(snap([])), []);
  assert.deepEqual(trayCards(snap([q({ id: 'Q1', blocking: false })])), []);
  assert.deepEqual(
    trayCards(snap([q({ id: 'Q1', name: 'the port', blocking: true })])),
    [{ id: 'Q1', name: 'the port' }],
  );
  /* the same exclusions, so a closed question's flag never names a line */
  for (const status of ['snoozed', 'answered', 'dropped', 'weird']) {
    assert.deepEqual(trayCards(snap([q({ status, blocking: true })])), [], status);
  }
  /* the tolerant reads the two counts keep */
  assert.deepEqual(trayCards({}), []);
  assert.deepEqual(trayCards(undefined), []);
  assert.deepEqual(trayCards({ entries: 'nope' }), []);
});
