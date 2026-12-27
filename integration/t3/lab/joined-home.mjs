// Runs in an empty home after the shared launcher joins a disposable board.
import assert from 'node:assert/strict';
import { existingBoard } from '../serve.mjs';
import { openCompanion } from '../companion.mjs';
import { companionBoard } from '../companion-replies.mjs';
import { sessionFor } from '../identity.mjs';
import { syntheticObservation } from './desktop.mjs';
import { change, choice } from './sample.mjs';

assert.match(process.argv[2] ?? '', /^http:\/\/127\.0\.0\.1:\d+\/$/);
const { boardOrigin, call } = existingBoard();
assert.equal(boardOrigin, process.argv[2]);
const { threadId, environmentId } = change;
const session = sessionFor({ ...change, board: companionBoard(boardOrigin) });
const ws = await call('createRecord', { kind:'workstream', name:'Sample', description:'Disposable' });
const { key:track } = await call('newTrack', { workstream:ws.id, name:'Sample', session }, { session });
const { holder, leaseSeq } = await call('trackView', { track, leaseSequence:true });
const { requestId, ...fields } = choice;
const { key:id } = await call('leasedWrite', { track, leaseSeq, since:holder.since, operation:'register',
  payload:{ ...fields, kind:'choice', session, projectRepo:'fixture' } }, { session });
const host = await openCompanion({ directory:process.cwd(), boardOrigin, call, track, leaseSeq,
  selection:{ threadId, environmentId }, read:async () => syntheticObservation(change) });
try {
  assert.equal((await call('show', { id })).status, 'open');
} finally {
  await host.close();
}
