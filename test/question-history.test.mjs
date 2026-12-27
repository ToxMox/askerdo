/* the task in the pickup: a placement answer is its asker's alone. A session taking the track by resume, takeover
   or a receipt resume is not handed another session's placement answer, while ordinary answers carry over. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tempDir } from './helpers/sandbox.mjs';

process.removeAllListeners('warning');
process.env.ASKERDO_SANDBOX_HOME = tempDir('askerdo-store-');
const { boardJoin, boardJoinCode, boardRequest, startBoard } = await import('../lib/board-call.mjs');

const folder = (name) => (process.platform === 'win32' ? 'C:' : '') + '/repos/' + name;
const OPTIONS = [
  { type: 'a', option: 'one file', getsYou: 'simple', costsYou: 'contention' },
  { type: 'b', option: 'a server', getsYou: 'one writer', costsYou: 'a box to run' },
];
const on = (b) => (name, input, body = {}, opts = {}) => boardRequest('POST', '/api/v1/verbs/' + name,
  { input, ...body, opts: { strict: false, inherit: false, ...opts } }, { url: b.url, token: b.token });

async function setup(boardOpts = {}) {
  const b = await startBoard({ device: 'desk', ...boardOpts });
  let clock = boardOpts.clock ? Date.parse('2026-11-10T12:00:00.000Z') : null;
  const nowOpts = () => (clock === null ? {} : { now: new Date(clock).toISOString() });
  const at = (ms) => { clock = ms; };
  const post = (name, input, body = {}) => on(b)(name, input, body, nowOpts());
  const { code } = await boardJoinCode('phone', { url: b.url, token: b.token });
  const { token } = await boardJoin(b.url, code, 'phone');
  const phone = (input) => on({ url: b.url, token })('answer', input, { user: 's-u' }, nowOpts());
  const as = (session) => ({ session });
  const ws = await post('createRecord', { kind: 'workstream', name: 'history', description: 'd' });
  const held = await post('newTrack', { workstream: ws.id, name: 'the line', session: 's1' }, as('s1'));
  const task = await post('createRecord', { name: 'build it', description: 'd', track: held.id }, as('s1'));
  const plain = await post('register', { name: 'which port', gist: 'Port?', projectDir: folder('app'), session: 's1', blocking: false, track: held.id,
    ask: 'One (a) or a server (b, my pick)?', pick: 'b', options: OPTIONS }, as('s1'));
  const placed = (await post('capture', { name: 'found', description: 'd', track: held.id, tier: 2, last: 'nothing needs it sooner' }, as('s1'))).asked;
  const talk = (await post('show', placed.id)).options.find((o) => /talk/i.test(o.option)).type;
  return { b, ws, task, post, phone, as, at, held, plain, placed, talk };
}

const ids = (r) => r.answersSince.map((a) => a.id);

test('a takeover and a later correction hand the new holder no placement answer', async () => {
  const { b, post, phone, as, held, plain, placed, talk } = await setup();
  try {
    await post('writeHandoff', { track: held.id, focus: 'Go on.', state: 'The state.', verify: [{ path: folder('app') }], session: 's1' }, as('s1'));
    await post('resumeTrack', { track: held.id, session: 's1' }, as('s1'));
    await post('writeHandoff', { track: held.id, focus: 'Again.', state: 'The state.', verify: [{ path: folder('app') }], session: 's1' }, as('s1'));
    await phone({ id: placed.id, pick: talk, note: 'the private reason' });
    await phone({ id: placed.id, pick: 'a', amend: true, note: 'a later word on where' });
    await phone({ id: plain.id, pick: 'b' });
    await post('resumeTrack', { track: held.id, session: 's2' }, as('s2'));
    const taken = await post('resumeTrack', { track: held.id, session: 's3', move: 'take over' }, as('s3'));
    assert.ok(taken.acquired, JSON.stringify(taken));
    assert.ok(!JSON.stringify(taken).includes('later word on where'), 'nothing of the placement answer');
    assert.ok(!(taken.answersSince || []).some((a) => a.id === placed.id));
  } finally { await b.close(); }
});

test('post-handoff corrections reach every pickup reader once, match T3 receipt inbox, and ignore unrelated edits or moves', async () => {
  const T0 = Date.parse('2026-11-10T12:00:00.000Z');
  const { b, ws, task, post, phone, as, at, held, plain, placed, talk } = await setup({ clock: true });
  try {
    at(T0);
    const untouched = await post('register', { name: 'untouched', gist: 'Keep?', projectDir: folder('app'), session: 's1', blocking: false, track: held.id,
      ask: 'One (a) or a server (b, my pick)?', pick: 'b', options: OPTIONS }, as('s1'));
    const edited = await post('register', { name: 'edited later', gist: 'Move?', projectDir: folder('app'), session: 's1', blocking: false, track: held.id,
      gates: [task.id], ask: 'One (a) or a server (b, my pick)?', pick: 'b', options: OPTIONS }, as('s1'));
    const written = await post('register', { name: 'written note', gist: 'Name it?', projectDir: folder('app'), session: 's1', blocking: false, track: held.id,
      ask: 'Which tag?' }, as('s1'));
    const other = await post('newTrack', { workstream: ws.id, name: 'side line', hold: false });
    const movedIn = await post('register', { name: 'other track', gist: 'Side?', projectDir: folder('app'), session: 's9', blocking: false, track: other.id,
      ask: 'One (a) or a server (b, my pick)?', pick: 'b', options: OPTIONS }, as('s9'));

    /* all answered before the handoff */
    await phone({ id: plain.id, pick: 'a', note: 'before handoff choice' });
    await phone({ id: untouched.id, pick: 'a', note: 'stays before' });
    await phone({ id: edited.id, pick: 'a', note: 'edited only' });
    await phone({ id: written.id, note: 'old written tag' });
    await phone({ id: placed.id, pick: talk, note: 'initial placement word' });

    at(T0 + 10000);
    const view = await post('trackView', { track: held.key, leaseSequence: true });
    const sent = await post('leasedWrite', { operation: 'writeHandoffWithReceipt', track: held.key, leaseSeq: view.leaseSeq, since: view.holder.since,
      releaseId: randomUUID(), expectedQuestions: [], payload: { track: held.key, session: 's1', state: 'S.', focus: 'F.', verify: [{ path: folder('app') }] } }, as('s1'));

    at(T0 + 20000);
    /* multiple subsequent corrections on plain, one free-text correction on written, one placement correction */
    await phone({ id: plain.id, pick: 'b', amend: true, note: 'superseded correction' });
    at(T0 + 25000);
    await phone({ id: plain.id, pick: 'a', amend: true, note: 'final correction' });
    await phone({ id: written.id, amend: true, note: 'updated written tag' });
    await phone({ id: placed.id, pick: 'a', amend: true, note: 'private placement fix' });
    /* unrelated edits, subscriptions, surfaces and an answer moved in from another track */
    await post('subscribe', { id: edited.id, session: 's2' }, as('s2'));
    await post('surface', { id: edited.id, session: 's2' }, as('s2'));
    await post('editQuestion', { id: edited.id, removeGate: [task.id] }, as('s1'));
    await phone({ id: movedIn.id, pick: 'b', note: 'answered on other track' });
    await post('editQuestion', { id: movedIn.id, track: held.id }, as('s9'));

    /* answer write itself stays unchanged: amend updates fields.updated and preserves fields.answered */
    const plainRec = JSON.parse(b.db.prepare('SELECT fields FROM records WHERE key = ?').get(plain.key).fields);
    assert.equal(Date.parse(plainRec.answered), T0);
    assert.equal(Date.parse(plainRec.updated), T0 + 25000);

    /* every pickup reader before acquisition */
    const previewS2 = await post('trackKickoff', { track: held.id, session: 's2' }, as('s2'));
    const previewAnon = await post('trackKickoff', { track: held.id });
    const previewAsker = await post('trackKickoff', { track: held.id, session: 's1' }, as('s1'));
    const readOnly = await post('resumeTrack', { track: held.id, session: 's2', move: 'read only' }, as('s2'));
    for (const text of [previewS2.kickoff, previewAnon.kickoff, readOnly.kickoff]) {
      assert.ok(text.includes('final correction') && text.includes('updated written tag'), text);
      assert.ok(!text.includes('superseded correction') && !text.includes('before handoff choice'), text);
      assert.ok(!text.includes('stays before') && !text.includes('edited only') && !text.includes('answered on other track'), text);
      assert.ok(!text.includes('private placement fix') && !text.includes(placed.id + ' ('), text);
    }
    assert.ok(previewAsker.kickoff.includes('final correction') && previewAsker.kickoff.includes('private placement fix'), previewAsker.kickoff);

    /* receipt resume matches T3's release inbox */
    const resume = { track: held.key, handoffKey: sent.key, expectedVerify: sent.verify, payload: { track: held.key, session: 's2' } };
    const got = await post('leasedWrite', { ...resume, operation: 'resumeTrackWithReceipt' }, as('s2'));
    assert.deepEqual(ids(got), [plain.id, written.id]);
    const plainAns = got.answersSince.find((a) => a.id === plain.id);
    assert.ok(plainAns.answer.includes('final correction') && !plainAns.answer.includes('superseded correction') && !plainAns.answer.includes('Earlier answer'));
    assert.equal(got.answersSince.find((a) => a.id === written.id).answer, 'updated written tag');
    assert.ok(!got.kickoff.includes('private placement fix') && !got.kickoff.includes('edited only') && !got.kickoff.includes('answered on other track'));
    assert.deepEqual(got.gapAnswers.map((x) => x.key).sort(), [plain.key, written.key, placed.key].sort());

    const v2 = await post('trackView', { track: held.key, leaseSequence: true });
    const replay = await post('leasedWrite', { ...resume, operation: 'resumeReceipt', since: v2.holder.since, leaseSeq: got.leaseSeq, answersAfter: 0 }, as('s2'));
    assert.deepEqual(replay.recentAnswers.map((x) => [x.question.id, x.event.verb, x.event.note, x.question.placement === true]), [
      [plain.id, 'amend', 'final correction', false],
      [written.id, 'amend', 'updated written tag', false],
      [placed.id, 'amend', 'private placement fix', true],
    ]);

    /* a second handoff without new edits carries nothing forward to s3 */
    at(T0 + 35000);
    await post('writeHandoff', { track: held.id, focus: 'Next.', state: 'S2.', verify: [{ path: folder('app') }], session: 's2' }, as('s2'));
    const next = await post('resumeTrack', { track: held.id, session: 's3' }, as('s3'));
    assert.deepEqual(ids(next), []);
  } finally { await b.close(); }
});
