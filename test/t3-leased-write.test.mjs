import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { boardCall, startBoard } from '../lib/board-call.mjs';
import { choice } from '../integration/t3/lab/sample.mjs';
import { runVerb } from '../server/verbs/index.mjs';
import { freshBoard } from './helpers/board-db.mjs';
import { dropTempDir, tempDir } from './helpers/sandbox.mjs';
import { itemsOf } from '../server/verbs/graph.mjs';
import { openDb } from '../server/db.mjs';
import { migrate } from '../server/migrate.mjs';

test('leased answers require a current open ungated revision while regular board answers keep their normal rules', t => {
  const db = freshBoard();
  t.after(() => db.close());
  const session = 'owner';
  const user = { user: session };
  const call = (verb, input, actor = { session }) => runVerb(db, verb, input, actor);
  const ws = call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const { key: track } = call('newTrack', { workstream: ws.id, name: 'Sample', session });
  const { holder: { since }, leaseSeq } = call('trackView', { track, leaseSequence: true });
  const task = call('capture', { track, name: 'Check the sample' });
  const { requestId, ...fields } = choice;
  const ask = name => call('register', { ...fields, kind: 'choice', name, session, track, projectRepo: 'sample' }).key;
  for (const operation of ['answer', 'answerWithNote']) {
    const id = ask(operation);
    const current = () => call('show', { id });
    const press = (shown, pick = 'b') => call('leasedWrite', { track, since, leaseSeq, operation, payload:
      { id, shown, pick, ...(operation === 'answerWithNote' && { note: 'Use the larger sample.' }) } }, user);
    const original = current().version;
    call('editQuestion', { id, addGate: [task.id] });
    assert.throws(() => press(original), /changed/);
    assert.throws(() => press(current().version), /changed/);
    call('editQuestion', { id, removeGate: [task.id] });
    assert.throws(() => press(original), /changed/);
    call('snooze', { id, trigger: 'the build lands' }, user);
    assert.throws(() => press(current().version), /changed/);
    call('wake', { id }, user);
    assert.equal(current().status, 'open');
    const latest = current().version;
    assert.equal(press(latest).status, 'answered');
    assert.equal(press(latest).already, true);
    assert.throws(() => press(latest, 'a'), /answer/i);
    assert.equal(call('activity', { id }).lines.filter(row => row.verb === 'answer').length, 1);
  }
  const id = ask('Board choice');
  const shown = call('show', { id }).version;
  call('editQuestion', { id, addGate: [task.id] });
  assert.equal(call('answer', { id, pick: 'a', shown }, user).status, 'answered');
});

test('a prepared release can be proven once committed, never from another request or an edited handoff', t => {
  const db = freshBoard();
  t.after(() => db.close());
  const session = 'first';
  const call = (verb, input, s = session, pc = 'pc1') => runVerb(db, verb, input, { session: s, pc });
  const ws = call('createRecord', { kind: 'workstream', name: 'Experiment', description: 'Isolated' });
  const { key: track } = call('newTrack', { workstream: ws.id, name: 'Transfer', session });
  const view = () => call('trackView', { track, leaseSequence: true });
  const { holder: { since }, leaseSeq } = view();
  const releaseId = randomUUID();
  const release = { operation: 'writeHandoffWithReceipt', track, leaseSeq, since, releaseId, expectedQuestions: [],
    payload: { track, session, state: 'Verified.', focus: 'Read the result.', verify: [{ path: 'C:/sample' }],
      nextPc: 'pc1', leftovers: [{ name: 'Later', description: 'Done when read.', tier: 2, runBy: 'orchestrator' }] } };
  assert.throws(() => call('leasedWrite', { ...release, releaseId: 'invalid' }), /release ID/);
  assert.equal(view().holder.session, session);
  assert.deepEqual(call('trackHandoffs', { track }).handoffs, []);
  const sent = call('leasedWrite', release);
  // The reply was lost: sending it again files nothing, and the receipt still proves the first.
  assert.throws(() => call('leasedWrite', release), /lease required/);
  assert.deepEqual(view().tasks.map(t => t.name), ['Later']);
  const lookup = { operation: 'releaseReceipt', track, leaseSeq, releaseId, handoffKey: sent.key, payload: { track, session } };
  const resume = { operation: 'resumeTrackWithReceipt', track, handoffKey: sent.key, releaseId,
    expectedVerify: sent.verify, payload: { track, session: 'second' } };
  const history = () => call('activity', { id: track }).lines;
  const prior = history();
  assert.equal(JSON.stringify(call('trackKickoff', { track })).includes(releaseId), false);
  assert.equal(JSON.stringify(call('activity', { id: sent.key })).includes(releaseId), false);
  assert.throws(() => call('leasedWrite', { ...lookup, releaseId: randomUUID() }), /request changed/);
  assert.throws(() => call('leasedWrite', { ...lookup, leaseSeq: leaseSeq + 1 }), /lease changed/);
  assert.throws(() => call('leasedWrite', { ...lookup, handoffKey: 'hf000001' }), /matching/);
  assert.throws(() => call('leasedWrite', { ...resume, releaseId: randomUUID() }, 'second'), /request changed/);
  assert.throws(() => call('leasedWrite', resume, 'second', 'pc2'), /Cannot resume/);
  const result = call('leasedWrite', lookup);
  assert.deepEqual(result, { released: true, recovered: true, sourceTrack: track, key: sent.key,
    sourceLeaseSeq: leaseSeq, status: 'waiting', fromSession: session, releaseSeq: sent.releaseSeq, releaseId });
  assert.deepEqual(call('leasedWrite', lookup), result);
  assert.deepEqual(history(), prior);
  call('updateHandoff', { id: sent.id, ops: [{ op: 'focus', text: 'Changed.' }] });
  assert.throws(() => call('leasedWrite', lookup), /Unconfirmed handoff release/);
  assert.throws(() => call('leasedWrite', resume, 'second'), /Unconfirmed handoff release/);
  assert.equal(view().holder, null);
  assert.equal(call('trackHandoffs', { track }).handoffs.length, 1);
});

test('the board checks lease and handoff identity atomically, including over HTTP', async t => {
  const board = await startBoard();
  t.after(async () => { await board.close(); board.db.close(); });
  const env = { ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token };
  const call = (name, input, actor) => boardCall(name, input, { ...actor, env, direct: true });
  const session = 'owner';
  const ws = await call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const { key: track } = await call('newTrack', { workstream: ws.id, name: 'Sample', session }, { session });
  const view = () => call('trackView', { track, leaseSequence: true });
  const { holder: { since }, leaseSeq } = await view();
  const { requestId, ...fields } = choice;
  const ask = { track, since, leaseSeq, operation: 'register', payload: {
    ...fields, kind: 'choice', session, project: 'sample', projectRepo: 'sample',
  } };
  const write = (input, actor = { session }) => call('leasedWrite', input, actor);
  const q = await write(ask);
  const row = await call('show', { id: q.key });
  const answer = { track, since, leaseSeq, operation: 'answer', payload: { id: q.key, pick: 'a', shown: row.version } };
  const close = { track, since, leaseSeq, operation: 'writeHandoffWithReceipt', expectedQuestions: [], payload: {
    track, session, state: 'Tested.', focus: 'Resume.', verify: [{ path: 'C:/sample' }],
  } };
  await assert.rejects(write({ ...ask, since: 'previous' }), /lease/);
  await assert.rejects(write({ ...ask, leaseSeq: leaseSeq - 1 }), /lease/);
  await assert.rejects(write({ ...answer, payload: { ...answer.payload, pick: 'f' } }, { user: session }), /choice/);
  await assert.rejects(write({ ...ask, operation: 'takeOver' }), /Unsupported/);

  // Another session takes the lease after the first host has checked it.
  const second = 'replacement';
  await call('takeOver', { track, session: second }, { session: second });
  await assert.rejects(write(ask), /lease/);
  await assert.rejects(write(answer, { user: session }), /lease/);
  await assert.rejects(write(close), /lease/);
  assert.equal((await call('list', {})).length, 1);
  assert.equal((await view()).holder.session, second);
  assert.deepEqual((await call('trackHandoffs', { track })).handoffs, []);
  const newView = await view();
  const fresh = { since: newView.holder.since, leaseSeq: newView.leaseSeq };
  await write({ ...answer, ...fresh }, { user: second });
  assert.equal((await call('show', { id: q.key })).status, 'answered');
  const release = { ...close, ...fresh, payload: { ...close.payload, session: second } };
  await assert.rejects(write({ ...release, expectedQuestions: [{ key: row.key, version: row.version }] },
    { session: second }), /Reconcile/);
  assert.equal((await view()).holder.session, second);
  const remote = await call('newTrack', { workstream: ws.id, name: 'Elsewhere', hold: false });
  await call('editQuestion', { id: q.key, track: remote.id }, { session: second });
  const handoff = await write(release, { session: second });
  assert.equal(handoff.sourceTrack, track);
  assert.equal(handoff.sourceLeaseSeq, fresh.leaseSeq);
  await call('answer', { id: q.key, pick: 'b', amend: true }, { user: 'operator' });
  const resume = { track, operation: 'resumeTrackWithReceipt', handoffKey: handoff.key,
    expectedVerify: handoff.verify, payload: { track, session } };
  await assert.rejects(write({ ...resume, expectedVerify: [{ path: 'C:/other' }] }), /changed/);
  await assert.rejects(write({ ...resume, handoffKey: q.key }), /changed/);
  assert.equal((await view()).holder, null);
  const acquired = await write(resume);
  assert.equal(acquired.acquired, true);
  assert.equal(acquired.leaseSeq, (await view()).leaseSeq);
  assert.ok(acquired.leaseSeq > fresh.leaseSeq);
  assert.equal(acquired.sourceLeaseSeq, fresh.leaseSeq);
  assert.equal(acquired.releaseSeq, handoff.releaseSeq);
  assert.deepEqual(acquired.gapAnswers, []);
  // It was answered on another track. Its new address cannot retroactively
  // entitle this handoff to the answer when the receipt is recovered.
  await call('editQuestion', { id: q.key, track: newView.id }, { session });
  const receipt = { ...resume, operation: 'resumeReceipt', since: (await view()).holder.since,
    leaseSeq: acquired.leaseSeq };
  await assert.rejects(write({ ...receipt, leaseSeq: fresh.leaseSeq }), /lease/);
  await assert.rejects(write({ ...receipt, handoffKey: q.key }), /Unknown track handoff/);
  await assert.rejects(write({ ...receipt, expectedVerify: [] }), /changed/);
  const recovered = await write(receipt);
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.handoff.key, acquired.handoff.key);
  assert.equal(recovered.leaseSeq, acquired.leaseSeq);
  assert.equal(recovered.releaseSeq, acquired.releaseSeq);
  assert.deepEqual(recovered.gapAnswers, []);
  await assert.rejects(write(resume), /unavailable/);
  assert.equal((await view()).holder.session, session);
  await call('releaseLease', { track, session }, { session });
  await call('acquireLease', { track, session }, { session });
  const next = await view();
  await assert.rejects(write({ ...receipt, since: next.holder.since, leaseSeq: next.leaseSeq }), /boundary/);
  const old = await write({ ...close, operation: 'writeHandoff', since: next.holder.since, leaseSeq: next.leaseSeq });
  assert.equal(old.released, true);
  assert.equal(Object.hasOwn(old, 'sourceLeaseSeq'), false);
  const legacy = await write({ ...resume, operation: 'resumeTrack', handoffKey: old.key,
    payload: { track, session: second } }, { session: second });
  assert.equal(legacy.acquired, true);
  assert.equal(Object.hasOwn(legacy, 'gapAnswers'), false);
  assert.equal((await view()).holder.session, second);
});

test('the lease holder corrects a go-ahead, a look or a written answer once, and sets aside only its own placements', t => {
  const db = freshBoard();
  t.after(() => db.close());
  const session = 'owner';
  const user = { user: session };
  const call = (verb, input, actor = { session }) => runVerb(db, verb, input, actor);
  const ws = call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const { key: track } = call('newTrack', { workstream: ws.id, name: 'Sample', session });
  const { holder: { since }, leaseSeq } = call('trackView', { track, leaseSequence: true });
  const held = { track, since, leaseSeq };
  const version = id => call('show', { id }).version;
  const amends = id => call('activity', { id }).lines.filter(row => row.verb === 'amend').length;
  const write = (operation, payload, extra = {}, actor = user) => call('leasedWrite', { ...held, ...extra, operation, payload }, actor);
  const ask = (name, extra) => call('register', { name, blocking: true, session, track, projectRepo: 'sample', ...extra }).key;
  const go = ask('Go', { kind: 'go', ask: 'May I run the steps?', runs: [{ step: 'Build it.' }], checked: ['Tests pass.'], pick: 'a',
    options: [{ type: 'a', option: 'Go', then: 'the steps run' }, { type: 'b', option: 'Hold', then: 'nothing runs' }] });
  const look = ask('Look', { kind: 'look', ask: 'Does the sample look right?', where: 'The sample pane.',
    try: [{ do: 'Open it.', expect: 'It shows.' }] });
  const words = ask('Words', { kind: 'general', ask: 'What should the label say?', why: 'The label is new.' });
  call('answer', { id: go, pick: 'a' }, user);
  call('answer', { id: look, pick: 'a' }, user);
  call('answer', { id: words, note: 'Sample.' }, user);

  const fix = { go: { id: go, pick: 'b', note: 'Wait for the review.' }, look: { id: look, pick: 'b', note: 'The edge is clipped.' },
    general: { id: words, note: 'Sample size.' } };
  for (const [review, change] of Object.entries(fix)) {
    const payload = { ...change, shown: version(change.id) };
    assert.throws(() => write('amendChoice', payload, { review }, { session }), /actor/);
    assert.throws(() => write('amendChoice', payload, { review, leaseSeq: leaseSeq - 1 }), /lease/);
    assert.throws(() => write('amendChoice', { ...payload, shown: payload.shown - 1 }, { review }), /changed/);
    assert.throws(() => write('amendChoice', payload, { review: 'choice' }), /Invalid question correction/);
    assert.equal(write('amendChoice', payload, { review }).amended, true);
    assert.equal(write('amendChoice', payload, { review }).already, true);
    assert.throws(() => write('amendChoice', { ...payload, note: 'Another.' }, { review }), /changed/);
    assert.equal(amends(change.id), 1);
  }
  assert.match(call('show', { id: look }).answer, /Something is off\. Why: The edge is clipped\./);
  for (const [review, payload] of [['look', { id: look, pick: 'b' }], ['general', { id: words, pick: 'a', note: 'Other.' }],
    ['go', { id: go, pick: 'c' }], ['go', { id: words, note: 'Other.' }]])
    assert.throws(() => write('amendChoice', { ...payload, shown: version(payload.id) }, { review }), /Invalid question correction/);

  // A gated go-ahead keeps the answer its waiting tasks were reviewed against.
  const task = call('capture', { track, name: 'Ship the sample' });
  const gated = ask('Gated', { kind: 'go', ask: 'May I ship?', runs: [{ step: 'Ship it.' }], checked: ['Built.'], pick: 'a', gates: [task.id],
    options: [{ type: 'a', option: 'Go', then: 'it ships' }, { type: 'b', option: 'Hold', then: 'nothing ships' }] });
  call('answer', { id: gated, pick: 'a' }, user);
  assert.throws(() => write('amendChoice', { id: gated, pick: 'b', shown: version(gated) }, { review: 'go' }), /Invalid question correction/);

  // An ordinary gated choice is corrected after it released its work, taken or done.
  const choiceOn = (name, gates) => ask(name, { kind: 'choice', ask: 'Which ' + name + '?', because: 'Synthetic.', pick: 'a', gates,
    options: [{ type: 'a', option: 'Blue', then: 'blue' }, { type: 'b', option: 'Red', then: 'red' }] });
  const [paint, print] = ['Paint', 'Print'].map(name => call('capture', { track, name }));
  const cover = choiceOn('Cover', [paint.id, print.id]);
  call('answer', { id: cover, pick: 'a' }, user);
  call('openRun', { tasks: [paint.id, print.id], worker: 'session' });
  call('taskUpdate', { id: print.id, status: 'done', note: 'Printed.' });
  const runs = () => [paint, print].map(t => call('taskRuns', { task: t.id }).runs.map(r => r.how ?? 'open').join());
  const unchanged = { runs: runs(), ready: call('trackView', { track }).readySet.map(r => r.id) };
  const fixed = { id: cover, pick: 'b', shown: version(cover) };
  const released = [paint.id, print.id];
  assert.throws(() => write('amendChoice', fixed, { review: 'choice' }), /Invalid question correction/);
  assert.throws(() => write('amendChoice', fixed, { review: 'choice', released, leaseSeq: leaseSeq - 1 }), /lease/);
  assert.throws(() => write('amendChoice', { ...fixed, shown: fixed.shown - 1 }, { review: 'choice', released }), /changed/);
  assert.throws(() => write('amendChoice', fixed, { review: 'choice', released, waiting: [] }), /Invalid question correction/);
  assert.equal(write('amendChoice', fixed, { review: 'choice', released }).amended, true);
  assert.equal(write('amendChoice', fixed, { review: 'choice', released }).already, true);
  assert.equal(amends(cover), 1);
  assert.deepEqual({ runs: runs(), ready: call('trackView', { track }).readySet.map(r => r.id) }, unchanged);
  // A grant or a reversal keeps its answer.
  const spare = call('capture', { track, name: 'Spare' });
  for (const field of ['goOption', 'reversal']) {
    const q = choiceOn('Kept ' + field, [spare.id]);
    call('answer', { id: q, pick: 'a' }, user);
    db.prepare('UPDATE records SET fields = json_set(fields, ?, ?) WHERE key = ?').run('$.' + field, field === 'goOption' ? 'a' : 'Changed.', q);
    assert.throws(() => write('amendChoice', { id: q, pick: 'b', shown: version(q) }, { review: 'choice', released: [spare.id] }), /Invalid question correction/);
  }
  // A correction keeps only the question's asker quiet, on a board that says it can.
  const offered = call('trackView', { track, questionActions: true });
  assert.deepEqual([offered.panelQuietCorrections, offered.panelParkWake, offered.panelRecords], [true, true, true]);
  assert.equal(call('trackView', { track }).panelParkWake, undefined);
  const chat = call('register', { name: 'Chat', blocking: true, session: 'chat', track, projectRepo: 'sample', kind: 'choice',
    ask: 'Which chat?', because: 'Synthetic.', pick: 'a', gates: [spare.id],
    options: [{ type: 'a', option: 'Blue', then: 'blue' }, { type: 'b', option: 'Red', then: 'red' }] }, { session: 'chat' }).key;
  call('answer', { id: chat, pick: 'a' }, user);
  const shownChat = version(chat);
  const quietFix = quiet => write('amendChoice', { id: chat, pick: 'b', shown: shownChat },
    { review: 'choice', released: [spare.id], ...(quiet === undefined ? {} : { quiet }) });
  for (const other of [session, 'peer', '']) assert.throws(() => quietFix(other), /Invalid question correction/);
  assert.throws(() => write('snooze', { id: chat, shown: version(chat), note: 'later' }, { quiet: 'chat' }), /Invalid question action/);
  assert.equal(quietFix('chat').amended, true);
  assert.equal(quietFix('chat').already, true);
  assert.throws(() => quietFix(), /changed/i);
  assert.throws(() => quietFix('peer'), /Invalid question correction/);
  assert.deepEqual(call('activity', { id: chat }).lines.filter(row => row.verb === 'amend').map(row => row.for), ['chat']);
  const notify = { id: chat, pick: 'a', shown: version(chat) };
  const delivery = { review: 'choice', released: [spare.id] };
  assert.equal(write('amendChoice', notify, delivery).amended, true);
  assert.equal(write('amendChoice', notify, delivery).already, true);
  assert.throws(() => write('amendChoice', notify, { ...delivery, quiet: 'chat' }), /changed/i);
  assert.equal(amends(chat), 2);
  // A first answer keeps the same asker quiet, and its retry proves who the saved row kept quiet.
  assert.equal(offered.panelQuietAnswers, true);
  const asks = (name, extra) => call('register', { name, blocking: true, session: 'chat', track, projectRepo: 'sample', kind: 'choice',
    ask: 'Which ' + name + '?', because: 'Synthetic.', pick: 'a',
    options: [{ type: 'a', option: 'Blue', then: 'blue' }, { type: 'b', option: 'Red', then: 'red' }], ...extra }, { session: 'chat' }).key;
  const marks = id => call('activity', { id }).lines.filter(row => ['answer', 'amend'].includes(row.verb)).map(row => row.for);
  const notes = asks('note'), words2 = asks('words', { kind: 'general', why: 'Synthetic.', pick: undefined, options: undefined, because: undefined });
  for (const [operation, payload, extra] of [['answer', { id: asks('plain'), pick: 'a' }], ['answerWithNote', { id: notes, pick: 'a', note: 'Blue.' }],
    ['answerPanelReview', { id: words2, note: 'Sample.' }, { review: 'general' }]]) {
    const press = quiet => write(operation, { ...payload, shown: 1 }, { ...extra, ...(quiet === undefined ? {} : { quiet }) });
    for (const other of [session, 'peer', '', null]) assert.throws(() => press(other), /Invalid quiet answer/);
    assert.equal(press('chat').status, 'answered');
    assert.equal(press('chat').already, true);
    assert.equal(press().already, true);
    assert.deepEqual(marks(payload.id), ['chat']);
  }
  for (const [operation, payload, extra] of [['answer', { id: asks('told'), pick: 'a' }],
    ['answerPanelReview', { id: asks('told words', { kind: 'general', why: 'Synthetic.', pick: undefined, options: undefined, because: undefined }), note: 'Sample.' }, { review: 'general' }]]) {
    const press = quiet => write(operation, { ...payload, shown: 1 }, { ...extra, ...(quiet && { quiet }) });
    assert.equal(press().status, 'answered');
    assert.throws(() => press('chat'), /changed/i);
    assert.deepEqual(marks(payload.id), [undefined]);
  }
  // Another writer's later answer is news, so a quiet retry never claims it.
  call('answer', { id: notes, amend: true, pick: 'a', note: 'Blue.' }, { user: 'peer' });
  call('answer', { id: notes, amend: true, pick: 'b' }, { user: 'peer' });
  call('answer', { id: notes, amend: true, pick: 'a', note: 'Blue.' }, { user: 'peer' });
  assert.throws(() => write('answerWithNote', { id: notes, pick: 'a', note: 'Blue.', shown: 1 }, { quiet: 'chat' }), /changed/i);
  // A session that only surfaced a question names itself, and the lease does not say which chat it pairs,
  // so the board quiets no surfacer: each one still hears the correction.
  const theirs = call('register', { name: 'Theirs', blocking: true, session: 'agent', track, projectRepo: 'sample', kind: 'choice',
    ask: 'Which agent?', because: 'Synthetic.', pick: 'a', gates: [spare.id],
    options: [{ type: 'a', option: 'Blue', then: 'blue' }, { type: 'b', option: 'Red', then: 'red' }] }, { session: 'agent' }).key;
  for (const s of ['chat', 'stranger']) call('surface', { id: theirs, session: s }, { session: s });
  call('answer', { id: theirs, pick: 'a' }, user);
  const fixTheirs = extra => write('amendChoice', { id: theirs, pick: 'b', shown: version(theirs) },
    { review: 'choice', released: [spare.id], ...extra });
  for (const quiet of ['chat', 'stranger']) assert.throws(() => fixTheirs({ quiet }), /Invalid question correction/);
  assert.equal(fixTheirs({}).amended, true);
  const [amended] = call('activity', { id: theirs }).lines.filter(row => row.verb === 'amend');
  assert.equal(amended.for, undefined);
  assert.ok(['agent', 'chat', 'stranger'].every(s => call('show', { id: theirs }).subscribers.includes(s)));

  // Placement questions this session filed snooze, wake and drop without creating a task.
  const request = (requestId, name) => write('trackTask', { session, request: { action: 'add', requestId, name,
    description: 'Found work.', last: 'Only after the sample ships.' } }, {}, { session });
  const placed = [request('first', 'Archive the sample'), request('second', 'Label the archive')].map(r => {
    assert.match(r.id, /^Q/);
    return call('show', { id: r.id }).key;
  });
  const tasks = () => call('trackView', { track }).tasks.length;
  const before = tasks();
  assert.throws(() => write('snooze', { id: placed[0], shown: version(placed[0]), note: 'the review lands' }, { review: 'look' }), /Invalid track look/);
  assert.equal(write('snooze', { id: placed[0], shown: version(placed[0]), note: 'the review lands' }, { review: 'general' }).status, 'snoozed');
  assert.equal(write('wake', { id: placed[0], shown: version(placed[0]) }).status, 'open');
  assert.equal(write('drop', { id: placed[0], shown: version(placed[0]), note: 'Not needed.' }, { review: 'general' }).status, 'dropped');
  assert.throws(() => write('answerPanelReview', { id: placed[0], shown: version(placed[0]), pick: 'a' }, { review: 'general' }), /changed/);
  assert.equal(tasks(), before);
  // Another session's placement on this track stays with that session.
  db.prepare("UPDATE records SET fields = json_set(fields, '$.placement.session', 'other') WHERE key = ?").run(placed[1]);
  assert.throws(() => write('snooze', { id: placed[1], shown: version(placed[1]), note: 'later' }, { review: 'general' }), /Invalid track review/);
  call('snooze', { id: placed[1], trigger: 'later' }, user);
  assert.throws(() => write('wake', { id: placed[1], shown: version(placed[1]) }), /changed/);
});

test('an owner heartbeat renews only its own open session runs on the held track', t => {
  const db = freshBoard();
  t.after(() => db.close());
  const session = 'owner';
  const call = (verb, input, actor = { session }) => runVerb(db, verb, input, actor);
  const ws = call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const { key: track } = call('newTrack', { workstream: ws.id, name: 'Sample', session });
  const { key: elsewhere } = call('newTrack', { workstream: ws.id, name: 'Other', session: 'other' }, { session: 'other' });
  const view = call('trackView', { track, leaseSequence: true, ownerHeartbeat: true });
  assert.deepEqual(view.ownerHeartbeat, []);
  assert.equal(call('trackView', { track, ownerHeartbeat: true }).ownerHeartbeat, undefined);
  const { holder: { since }, leaseSeq } = view;
  const task = (name, on = track) => call('capture', { track: on, name }, { session: on === track ? session : 'other' }).key;
  const open = (tasks, extra = {}, actor) => call('openRun', { tasks, worker: 'session', ...extra }, actor).run.run;
  const mine = [open([task('First')]), open([task('Second')])];
  const agent = open([task('Delegated')], { worker: 'agent', job: 'Sample delegate', agentId: 'a1' });
  const theirs = open([task('Theirs')], {}, { session: 'other' });
  const offTrack = open([task('Away', elsewhere)]);
  const mixed = open([task('Here'), task('There', elsewhere)]);
  const shared = open([task('One order'), task('Another order')]);
  const ended = open([task('Ended')]);
  call('endRun', { run: ended, how: 'finished' });
  const stale = '2026-01-01T00:00:00.000Z';
  db.stmt('UPDATE runs SET heard = ?').run(stale);
  const beat = (payload, over = {}, actor = { session }) =>
    call('leasedWrite', { track, since, leaseSeq, operation: 'trackHeartbeat', payload: { session, ...payload }, ...over }, actor);
  for (const runs of [undefined, [], [mine[0], mine[0]], [0], [-1], [1.5], ['1'], [agent], [theirs], [offTrack], [mixed],
    [shared], [ended], [99999], [mine[0], agent]])
    assert.throws(() => beat({ runs }), /run IDs|session runs/);
  assert.throws(() => beat({ runs: [mine[0]], extra: true }), /run IDs/);
  assert.throws(() => beat({ runs: [mine[0]] }, { leaseSeq: leaseSeq - 1 }), /lease/);
  assert.throws(() => beat({ runs: [mine[0]] }, {}, { session: 'other' }), /Session mismatch/);
  const heard = () => new Map(db.stmt('SELECT id, heard FROM runs').all().map(r => [r.id, r.heard]));
  assert.ok([...heard().values()].every(h => h === stale), 'a refused heartbeat renews nothing');
  const offered = call('trackView', { track, leaseSequence: true, ownerHeartbeat: true }).ownerHeartbeat;
  assert.deepEqual(new Set(offered.map(r=>r.run)),new Set(mine));
  const result = beat({ runs: mine });
  assert.equal(result.renewed, 2);
  assert.deepEqual(new Set(result.woke), new Set(mine));
  const after = heard();
  for (const id of mine) assert.notEqual(after.get(id), stale);
  for (const id of [agent, theirs, offTrack, mixed, shared, ended]) assert.equal(after.get(id), stale);
});

test('the lease holder decides a pending task override on the held track once, at the revision shown', t => {
  const db = freshBoard();
  t.after(() => db.close());
  const session = 'owner';
  const user = { user: session };
  const call = (verb, input, actor = { session }, opts) => runVerb(db, verb, input, actor, opts);
  const ws = call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const { key: track } = call('newTrack', { workstream: ws.id, name: 'Sample', session });
  const { key: elsewhere } = call('newTrack', { workstream: ws.id, name: 'Other', session: 'other' }, { session: 'other' });
  const secret = 'sample-token-7f3a9c';
  const task = (name, on = track, description = 'Plain words.') => {
    const actor = { session: on === track ? session : 'other' };
    const made = call('capture', { track: on, name, description }, actor);
    call('openRun', { tasks: [made.key], worker: 'session' }, actor);
    return made;
  };
  const [fixed, scrubbed, moved, mixed, away] = [task('Fix me'), task('Scrub me', track, 'Uses ' + secret + ' here.'),
    task('Moved'), task('Mixed'), task('Away', elsewhere)];
  const ask = (kind, items, extra = {}) => call('overrideRequest', { kind, session, reason: 'A bug wrote it.',
    summary: 'Correct the text', items, ...extra }).request;
  const fix = ask('fix', [{ record: fixed.id, description: 'Better words.' }]);
  const scrub = ask('scrub', [{ record: scrubbed.id, text: secret }], { summary: 'Remove it', reason: 'Leaked.' });
  const stale = ask('fix', [{ record: moved.id, description: 'Newer words.' }]);
  ask('fix', [{ record: mixed.id, description: 'Mixed words.' }, { record: away.id, description: 'Away words.' }]);
  const later = { now: new Date(Date.now() + 31 * 86400000).toISOString() };
  // The track view reads its clock from the caller, as the board's clock header sets it.
  const view = (clock, input = { leaseSequence: true, panelOverrides: true }) => call('trackView', { track, ...input }, { session, ...clock });
  assert.equal(view(undefined, { panelOverrides: true }).panelOverrides, undefined);
  // A batch reaching past one track draws on neither.
  assert.deepEqual(call('trackView', { track: elsewhere, leaseSequence: true, panelOverrides: true }).panelOverrides, []);

  call('taskUpdate', { id: moved.key, description: 'Edited since the ask.', note: 'The scope moved.' });
  const shown = () => new Map(view().panelOverrides.map(o => [o.request, o]));
  const rows = shown();
  assert.deepEqual([...rows.keys()], [fix, scrub, stale]);
  for (const o of rows.values()) {
    assert.deepEqual(Object.keys(o).filter(k => k !== 'stale').sort(), ['kind', 'measure', 'reason', 'request', 'revision', 'summary', 'tasks']);
    assert.match(o.revision, /^[0-9a-f]{64}$/);
  }
  assert.deepEqual(rows.get(fix).tasks, [fixed.id]);
  assert.equal(rows.get(stale).stale, 'changed');
  const drawn = JSON.stringify(rows.get(scrub));
  for (const hidden of [secret, 'Remove it', 'Leaked.', session, scrubbed.key]) assert.equal(drawn.includes(hidden), false, hidden);
  assert.equal(view(later).panelOverrides.find(o => o.request === scrub).stale, 'expired');

  const { holder: { since }, leaseSeq } = view();
  const press = (payload, actor = user, over = {}, opts) =>
    call('leasedWrite', { track, since, leaseSeq, operation: 'decidePanelOverride', payload, ...over }, actor, opts);
  const at = (request, decision) => ({ request, revision: rows.get(request).revision, decision });
  assert.throws(() => press(at(fix, 'fix'), { session }), /actor/);
  assert.throws(() => press(at(fix, 'fix'), { user: session, session }), /Invalid override decision/);
  assert.throws(() => press(at(fix, 'fix'), { user: 'someone' }), /lease/);
  assert.throws(() => press(at(fix, 'fix'), user, { leaseSeq: leaseSeq - 1 }), /lease/);
  assert.throws(() => press({ ...at(fix, 'fix'), session }), /Invalid override decision/);
  assert.throws(() => press(at(fix, 'withdraw')), /Invalid override decision/);
  assert.throws(() => press(at(fix, 'scrub')), /Override changed/);
  assert.throws(() => press({ ...at(fix, 'fix'), revision: rows.get(scrub).revision }), /Override changed/);
  assert.throws(() => press(at(stale, 'fix')), /Override changed/);
  assert.throws(() => press(at(scrub, 'scrub'), user, {}, later), /Override changed/);

  call('noteRecord', {id:fixed.id, text:'Still working.'});
  assert.deepEqual(press(at(fix, 'fix')), { request: fix, decision: 'fix' });
  assert.throws(() => press(at(fix, 'fix')), /Override changed/);
  const body = key => db.prepare('SELECT body FROM records WHERE key = ?').get(key).body;
  assert.match(body(fixed.key), /Better words\./);
  assert.deepEqual(press(at(scrub, 'scrub')), { request: scrub, decision: 'scrub' });
  assert.equal(body(scrubbed.key).includes(secret), false);
  // Keep on moved text clears the request without a Keep note, so the session may ask again.
  assert.deepEqual(press(at(stale, 'keep')), { request: stale, decision: 'keep' });
  assert.deepEqual(view().panelOverrides, []);
  const copied = task('Shared text', track, 'Remove sample-value-234 here.');
  const laterScrub = ask('scrub', [{record:copied.id,text:'sample-value-234'}]);
  const displayed = shown().get(laterScrub);
  call('noteRecord',{id:away.id,text:'Copied sample-value-234 here.'},{session:'other'});
  assert.throws(() => press({request:laterScrub,revision:displayed.revision,decision:'scrub'}), /other records/);
  assert.match(body(copied.key),/sample-value-234/);
  assert.match(JSON.stringify(call('readRecord',{id:away.id})),/sample-value-234/);
  assert.ok(shown().has(laterScrub));
  const outside = task('Also shared',track,'sample-value-234');
  const wider = ask('scrub',[{record:outside.id,text:'sample-value-234'}]);
  assert.ok(!shown().has(wider));
  assert.ok(ask('fix', [{ record: moved.id, description: 'Newer words.' }]));
  call('releaseLease', { track, session });
  assert.equal(view().panelOverrides, undefined);
});

test('a leased add lands after and before open tasks on the held track, whole or not at all', t => {
  const db = freshBoard();
  t.after(() => db.close());
  const session = 'owner';
  const call = (verb, input, actor = { session }) => runVerb(db, verb, input, actor);
  const ws = call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const { key: track } = call('newTrack', { workstream: ws.id, name: 'Sample', session });
  const { key: other } = call('newTrack', { workstream: ws.id, name: 'Other', session: 'other' }, { session: 'other' });
  const foreign = call('capture', { track: other, name: 'Elsewhere' }, { session: 'other' }).id;
  const { holder: { since }, leaseSeq } = call('trackView', { track, leaseSequence: true });
  const write = request => call('leasedWrite', { track, since, leaseSeq, operation: 'trackTask', payload: { session, request } });
  const add = (requestId, extra) => write({ action: 'add', requestId, name: 'Job ' + requestId, description: 'Synthetic', ...extra });
  const waits = id => db.prepare(`SELECT o.label FROM depends d JOIN records t ON t.key = d.task JOIN records o ON o.key = d."on"
    WHERE t.label = ? ORDER BY o.label`).all(id).map(r => r.label);
  const count = () => db.prepare("SELECT count(*) AS n FROM records WHERE kind = 'task'").get().n;

  const [first, last, review] = [add('first'), add('last'), add('review', { kind: 'review' })].map(r => r.id);
  const follows = add('follows', { after: [first] }).id;
  assert.deepEqual(waits(follows), [first]);
  assert.ok(waits(review).includes(follows), 'ordinary placement keeps it ahead of the closing review');
  const leads = add('leads', { before: ['@last'] }).id;
  assert.deepEqual([waits(leads), waits(last)], [[], [leads]]);
  const between = { after: ['@follows', leads], before: [last, review] };
  const middle = add('middle', between).id;
  assert.deepEqual(waits(middle), [follows, leads].sort());
  assert.deepEqual(waits(last), [leads, middle].sort());
  assert.ok(waits(review).includes(middle));
  const ready = () => call('trackView', { track }).readySet.map(r => r.id);
  assert.ok(ready().includes(first) && ready().includes(leads) && !ready().includes(middle));

  // A refusal leaves no task, edge or receipt behind, so the ID can be corrected.
  const closed = add('closed').id;
  write({ action: 'complete', requestId: 'close', task: closed });
  const dropped = add('dropped').id;
  write({ action: 'drop', requestId: 'drop', task: dropped, note: 'Not needed' });
  const before = count(), edges = waits(last);
  for (const id of [foreign, closed, dropped, 'T-999', '@missing']) for (const extra of [{ after: [id] }, { before: [id] }, { after: [first], before: [id] }])
    assert.throws(() => add('corrected', extra), /Expected/, JSON.stringify(extra));
  assert.throws(() => add('corrected', { after: [last], before: [first] }), /loop/);
  assert.throws(() => add('corrected', { after: [first], before: [first] }), /loop/);
  assert.throws(() => add('corrected', { after: [first], last: 'It ships after the rest' }), /Invalid task request/);
  assert.deepEqual([count(), waits(last), waits(first)], [before, edges, []]);
  const corrected = add('corrected', { after: [first] }).id;
  assert.deepEqual(waits(corrected), [first]);

  // The receipt answers an exact retry even once a named task has closed.
  write({ action: 'complete', requestId: 'finish', task: leads });
  const settled = count();
  assert.deepEqual(add('middle', between), { id: middle, action: 'add', already: true });
  assert.throws(() => add('middle', { ...between, before: [last] }), /already used/);
  assert.equal(count(), settled);

  // Work for the end of the track is still the user's placement, and its answer orders it by the same labels.
  const asked = add('end', { last: 'It ships after the rest' });
  assert.match(asked.id, /^Q/);
  assert.equal(add('end', { last: 'It ships after the rest' }).already, true);
  assert.equal(count(), settled);
  const { placement, pick } = call('show', { id: asked.id });
  call('answer', { id: asked.id, pick }, { user: session });
  const placed = call('show', { id: asked.id }).placement;
  assert.deepEqual([placed.outcome, placement.asked.track], ['asked', call('trackView', { track }).id]);
  assert.deepEqual(waits(placed.created), [last, corrected].sort());
  assert.ok(waits(review).includes(placed.created));
  assert.deepEqual(waits(add('tail', { after: ['@end'] }).id), [placed.created]);
});

test('a later owner reopens a reused task label only by the exact name no other holder carried', t => {
  const db = freshBoard();
  t.after(() => db.close());
  let clock = Date.now();
  const call = (verb, input, session = 'first') => runVerb(db, verb, input, { session, now: (clock += 2000) });
  const ws = call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const { key: track } = call('newTrack', { workstream: ws.id, name: 'Reuse', session: 'first' });
  const show = key => JSON.parse(db.prepare('SELECT fields FROM records WHERE key = ?').get(key).fields);
  const ago = days => new Date(Date.now() - days * 86400000).toLocaleDateString('en-CA');
  // Close a task 60 days ago so its label rests and the next task on the board takes it.
  function reused(oldName, newName, renamed) {
    const old = call('createRecord', { name: oldName, description: 'Synthetic', track });
    if (renamed) call('taskUpdate', { id: old.key, name: renamed });
    call('taskUpdate', { id: old.key, status: 'dropped', note: 'Deferred' });
    const stamp = days => ago(days) + show(old.key).closed.slice(10);
    db.prepare(`UPDATE records SET fields = json_set(fields, '$.created', ?, '$.closed', ?, '$.updated', ?,
      '$.labelHistory', json_array(?)) WHERE key = ?`).run(stamp(90), stamp(60), stamp(60), old.id + ' ' + ago(90), old.key);
    const now = call('createRecord', { name: newName, description: 'Synthetic', track });
    assert.equal(now.id, old.id);
    call('taskUpdate', { id: now.key, status: 'done' });
    return { old, now };
  }
  const { old, now } = reused('Profile startup', 'Write release notes');
  const twin = reused('Tidy docs', 'Tidy docs');
  const renamed = reused('Draft notes', 'Draft notes', 'Old draft');
  // A new session holds the track: the first session's add references are not its own.
  call('releaseLease', { track, session: 'first' });
  call('acquireLease', { track, session: 'next' }, 'next');
  const lease = () => call('trackView', { track, leaseSequence: true }, 'next');
  const write = (request, l = lease()) => call('leasedWrite', { track, since: l.holder.since, leaseSeq: l.leaseSeq,
    operation: 'trackTask', payload: { session: 'next', request: { action: 'reopen', note: 'Regressed', ...request } } }, 'next');
  const status = () => [show(old.key).status, show(now.key).status];
  assert.throws(() => write({ requestId: 'bare', task: now.id }), /label reused/);
  assert.throws(() => write({ requestId: 'wrong', task: now.id, name: 'Write the notes' }), /name differs/);
  // A stale prompt naming the older task by its label reaches nothing.
  assert.throws(() => write({ requestId: 'stale', task: now.id, name: 'Profile startup' }), /name differs/);
  assert.throws(() => write({ requestId: 'twin', task: twin.now.id, name: 'Tidy docs' }), /label reused/);
  assert.throws(() => write({ requestId: 'renamed', task: renamed.now.id, name: 'Draft notes' }), /label reused/);
  // An unknown earlier holder leaves too little evidence.
  db.prepare(`INSERT INTO labels (label, key, kind, "from", "to", origin, position) VALUES (?, NULL, 'task', '2025-01-01', '2025-02-01', 'history', 0)`).run(now.id);
  assert.throws(() => write({ requestId: 'unknown', task: now.id, name: 'Write release notes' }), /label reused/);
  db.prepare('DELETE FROM labels WHERE label = ? AND key IS NULL').run(now.id);
  assert.deepEqual(status(), ['dropped', 'done']);
  const request = { requestId: 'named', task: now.id, name: 'Write release notes' };
  const first = lease();
  assert.deepEqual([write(request).id, status(), show(now.key).name], [now.id, ['dropped', 'open'], 'Write release notes']);
  // The exact retry is recognised, also under a later lease, and a stale lease is refused.
  call('taskUpdate', { id: now.key, status: 'done' }, 'next');
  assert.equal(write(request).already, true);
  call('releaseLease', { track, session: 'next' }, 'next');
  call('acquireLease', { track, session: 'next' }, 'next');
  assert.throws(() => write(request, first), /lease required/);
  assert.deepEqual([write(request).already, status()], [true, ['dropped', 'done']]);
  assert.throws(() => write({ ...request, note: 'Changed' }), /already used/);
});

test('leased reopen and step moves keep review coverage and readiness as the standalone verbs do, within the held track', t => {
  const db = freshBoard();
  t.after(() => db.close());
  let clock = Date.now();
  const actor = session => ({ session, now: (clock += 2000) });
  const call = (verb, input, who = 'owner') => runVerb(db, verb, input, actor(who));
  const ws = call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const sha = (n, side) => (side + n).padEnd(40, '0').replace(/[^0-9a-f]/g, 'a');
  const label = key => db.prepare('SELECT label FROM records WHERE key = ?').get(key).label;
  const keyOf = id => db.prepare("SELECT key FROM records WHERE kind = 'task' AND label = ?").get(id).key;

  // One scenario, run by a paired owner through leased writes and by a session through the board verbs.
  function side(session, leased) {
    const { key: track } = call('newTrack', { workstream: ws.id, name: 'Track ' + session, session }, session);
    const add = (name, extra = {}) => call('createRecord', { name, description: 'Synthetic', track, ...extra }, session);
    const A = add('Code'), B = add('Dependent'), R = add('Review', { labels: ['review'] });
    call('addEdge', { task: B.id, on: A.id, reason: 'Uses it' }, session);
    for (const on of [A.id, B.id]) call('addEdge', { task: R.id, on, reason: 'Reads it' }, session);
    const roles = { [A.key]: 'A', [B.key]: 'B', [R.key]: 'R' };
    const { holder: { since }, leaseSeq } = call('trackView', { track, leaseSequence: true }, session);
    let n = 0;
    const write = request => call('leasedWrite', { track, since, leaseSeq, operation: 'trackTask',
      payload: { session, request: { requestId: 'r' + ++n, ...request }, repo: 'example/' + session,
        ...(request.action === 'commit' && { stats: { at: request.at, files: [{ path: 'lib/a.js', added: 5, removed: 1 }], added: 5, removed: 1 } }) } }, session);
    const update = input => call('taskUpdate', input, session);
    const ops = leased ? {
      steps: (t, add) => write({ action: 'update', task: t.id, addSteps: add }),
      commit: (t, s) => write({ action: 'commit', task: t.id, sha: s, at: new Date(clock).toISOString() }),
      complete: (t, done) => write({ action: 'complete', task: t.id, ...(done && { doneSteps: done }) }),
      reopen: t => write({ action: 'reopen', task: t.id, note: 'More work found' }),
      move: (t, steps, onto) => write({ action: 'moveSteps', task: t.id, steps, onto: onto.id }),
    } : {
      steps: (t, add) => update({ id: t.key, checks: { add } }),
      commit: (t, s) => call('commitLink', { task: t.key, repo: 'example/' + session, sha: s, at: new Date(clock).toISOString(), session, via: 'message',
        files: [{ path: 'lib/a.js', added: 5, removed: 1 }], added: 5, removed: 1 }, session),
      complete: (t, done) => update({ id: t.key, status: 'done', ...(done && { checks: { done } }) }),
      reopen: t => update({ id: t.key, status: 'open', note: 'More work found' }),
      move: (t, steps, onto) => update({ id: t.key, moveSteps: steps.map(check => ({ check, onto: onto.key })) }),
    };
    // A read of everything the paired panel and status show, by role and commit number.
    const shas = {};
    const name = s => shas[s] ?? s;
    const read = () => {
      const cov = call('coverage', { track }, session), view = call('trackView', { track }, session);
      const role = id => roles[keyOf(id)] ?? id;
      const head = cov.tracks[0];
      return {
        tasks: cov.tasks.map(r => [role(r.id), r.status, r.covered, r.by && role(r.by)]),
        reviews: cov.reviews.map(r => [role(r.id), r.status, r.covers.map(c => [role(c.id), name(c.through)])]),
        uncovered: head.uncovered.map(r => role(r.id)), held: head.held.map(role), planned: head.planned && role(head.planned),
        ready: view.readySet.map(r => role(r.id)).sort(),
        steps: Object.fromEntries(Object.entries(roles).map(([k, r]) => [r, itemsOf(db, k).map(s => s.text + (s.struck ? '-' : s.done ? '+' : ''))])),
      };
    };
    const reads = [];
    const run = (what, fn) => { fn(); reads.push([what, read()]); };
    const commit = (t, k) => { shas[sha(k, session)] = 'c' + k; ops.commit(t, sha(k, session)); };
    run('steps', () => ops.steps(B, ['Wire it', 'Review the wiring']));
    run('first commit', () => { commit(A, 1); ops.complete(A); });
    run('move onto the waiting review', () => ops.move(B, [2], R));
    run('finish the dependent', () => ops.complete(B, [1]));
    run('review', () => ops.complete(R, [1]));
    run('reopen the code task', () => ops.reopen(A));
    run('later commit', () => { commit(A, 2); ops.complete(A); });
    run('reopen the review', () => ops.reopen(R));
    run('review again', () => ops.complete(R));
    run('hotfix on the closed task', () => commit(A, 3));
    run('reopen the dependent', () => ops.reopen(B));
    run('reopen a prerequisite of open work', () => ops.reopen(A));
    return { reads, track, A, B, R, write };
  }
  const leased = side('owner', true), board = side('planner', false);
  for (let i = 0; i < board.reads.length; i++) assert.deepEqual(leased.reads[i], board.reads[i], board.reads[i][0]);
  const at = what => leased.reads.find(r => r[0] === what)[1];
  assert.deepEqual(at('move onto the waiting review').steps.R, ['Review the wiring']);
  assert.ok(!at('move onto the waiting review').ready.includes('R'), 'the move leaves its prerequisites waiting');
  assert.deepEqual(at('review').tasks, [['A', 'done', true, 'R']]);
  // Reopening keeps what the review read; the later commit is the next review's until it reads it.
  assert.deepEqual(at('reopen the code task').reviews, [['R', 'done', [['A', 'c1']]]]);
  assert.ok(at('reopen the code task').ready.includes('A'));
  assert.deepEqual(at('later commit').uncovered, ['A']);
  assert.deepEqual(at('reopen the review').reviews, [['R', 'open', [['A', 'c1']]]]);
  assert.deepEqual(at('review again').reviews, [['R', 'done', [['A', 'c2']]]]);
  assert.deepEqual(at('hotfix on the closed task').uncovered, ['A']);
  assert.deepEqual(at('reopen the dependent').tasks, [['A', 'done', false, null]]);
  assert.ok(at('reopen the dependent').ready.includes('B'));
  assert.deepEqual(at('reopen a prerequisite of open work').ready, ['A']);

  // A review may reach another track, and its work here keeps what it covers there.
  const { key: other } = call('newTrack', { workstream: ws.id, name: 'Elsewhere', session: 'other' }, 'other');
  const foreign = call('createRecord', { name: 'Elsewhere', description: 'Synthetic', track: other }, 'other');
  call('commitLink', { task: foreign.key, repo: 'example/other', sha: sha(1, 'other'), at: new Date(clock).toISOString(), session: 'other',
    via: 'message', files: [{ path: 'lib/b.js', added: 2, removed: 0 }], added: 2, removed: 0 }, 'other');
  call('taskUpdate', { id: foreign.key, status: 'done' }, 'other');
  const { A, R, write } = leased;
  call('reviewCovers', { review: R.key, tasks: [A.key, foreign.key] }, 'owner');
  const foreignRow = () => db.prepare('SELECT through, through_at FROM covers WHERE review = ? AND task = ?').get(R.key, foreign.key);
  write({ action: 'reopen', task: R.id });
  call('commitLink', { task: foreign.key, repo: 'example/other', sha: sha(2, 'other'), at: new Date(clock).toISOString(), session: 'other',
    via: 'message', files: [{ path: 'lib/b.js', added: 2, removed: 0 }], added: 2, removed: 0 }, 'other');
  write({ action: 'review', task: R.id, covers: [A.id], note: 'Read the code task' });
  assert.ok(foreignRow(), 'a covers list keeps the other track\'s task the review already read');
  write({ action: 'complete', task: R.id });
  assert.equal(call('coverage', { track: other }, 'other').tasks[0].covered, true);
  const wide = call('createRecord', { name: 'Review the project', description: 'Synthetic', track: leased.track, reviewScope: 'project' }, 'owner');
  call('taskUpdate', { id: wide.key, status: 'done' }, 'owner');
  write({ action: 'reopen', task: wide.id });
  assert.equal(db.prepare('SELECT status FROM records WHERE key = ?').get(wide.key).status, 'open');
});

test('a leased reorder moves one open task beside another on the held track, as the board verb does, and changes nothing else', t => {
  const db = freshBoard();
  t.after(() => db.close());
  const call = (verb, input, session = 'owner') => runVerb(db, verb, input, { session });
  const ws = call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const label = key => db.prepare('SELECT label FROM records WHERE key = ?').get(key).label;
  const sides = {};
  for (const [session, leased] of [['owner', true], ['planner', false]]) {
    const { key: track } = call('newTrack', { workstream: ws.id, name: 'Track ' + session, session }, session);
    const [A, B, C, D] = ['Alpha', 'Beta', 'Gamma', 'Delta'].map(name => call('createRecord', { name, description: 'Synthetic', track }, session));
    call('addEdge', { task: D.id, on: B.id, reason: 'Uses it' }, session);
    const { holder: { since }, leaseSeq } = call('trackView', { track, leaseSequence: true }, session);
    const write = (request, seq = leaseSeq) => call('leasedWrite', { track, since, leaseSeq: seq, operation: 'trackTask',
      payload: { session, request: { action: 'reorder', note: 'Do it sooner', ...request } } }, session);
    const role = { [A.id]: 'A', [B.id]: 'B', [C.id]: 'C', [D.id]: 'D' };
    const read = () => {
      const view = call('trackView', { track }, session);
      // The task card's rank is the track order; the panel and status draw from this view.
      return { order: [...view.tasks].sort((x, y) => x.rank - y.rank).map(r => role[r.id]), ready: view.readySet.map(r => role[r.id]),
        edges: db.prepare(`SELECT d.task, d."on", d.reason FROM depends d JOIN track_items t ON t.task = d.task AND t.track = ?
          ORDER BY d.task, d."on"`).all(track).map(e => [role[label(e.task)], role[label(e.on)], e.reason]) };
    };
    const before = read();
    if (leased) write({ requestId: 'r1', task: A.id, before: [D.id] });
    else call('reorder', { task: A.id, before: D.id, reason: 'Do it sooner' }, session);
    sides[session] = { before, after: read(), track, A, B, C, D, write };
  }
  // The paired owner and a board session see the same order, readiness and dependencies.
  assert.deepEqual(sides.owner.after, sides.planner.after);
  const { before, after, track, A, B, C, D, write } = sides.owner;
  // New work files first among the ready, so the oldest task sits last until the owner moves it.
  assert.deepEqual([before.order, after.order], [['D', 'C', 'B', 'A'], ['A', 'D', 'C', 'B']]);
  assert.deepEqual([before.ready[0], after.ready[0]], ['C', 'A']);
  assert.deepEqual(after.edges, before.edges);

  // A retry answers once; the same requestId with other content is refused.
  const version = () => call('trackView', { track }).version;
  const settled = version();
  assert.equal(write({ requestId: 'r1', task: A.id, before: [D.id] }).already, true);
  assert.equal(version(), settled);
  assert.throws(() => write({ requestId: 'r1', task: A.id, after: [D.id] }), /already used/);

  // Closed, foreign, self, stale and imported-order cases refuse and leave the order alone.
  call('leasedWrite', { track, since: call('trackView', { track, leaseSequence: true }).holder.since,
    leaseSeq: call('trackView', { track, leaseSequence: true }).leaseSeq, operation: 'trackTask',
    payload: { session: 'owner', request: { action: 'complete', requestId: 'done', task: B.id } } });
  const places = () => db.prepare('SELECT task, position FROM track_items WHERE track = ? ORDER BY task').all(track);
  const kept = places();
  const foreign = sides.planner.A.id;
  const refused = [
    [{ requestId: 'closed', task: B.id, after: [D.id] }, /open task/],
    [{ requestId: 'onto-closed', task: D.id, before: [B.id] }, /open task/],
    [{ requestId: 'foreign', task: D.id, before: [foreign] }, /held track/],
    [{ requestId: 'self', task: D.id, before: [D.id] }, /another task/],
    [{ requestId: 'two', task: D.id, before: [A.id], after: [C.id] }, /Invalid task request/],
  ];
  for (const [request, why] of refused) assert.throws(() => write(request), why, request.requestId);
  assert.throws(() => write({ requestId: 'stale', task: D.id, before: [A.id] }, 0), /lease|holder|stale|Unconfirmed/i);
  db.prepare(`INSERT INTO depends (task, "on", reason, added, actor) VALUES (?, ?, 'from import', '2026-01-01', 'import')`).run(A.key, C.key);
  assert.throws(() => write({ requestId: 'imported', task: A.id, after: [D.id] }), /imported/);
  assert.deepEqual(places(), kept);
});

test('a leased step reopen undoes a tick or a strike on an open held task, as check done --undo does, once', t => {
  const db = freshBoard();
  t.after(() => db.close());
  const call = (verb, input, session = 'owner') => runVerb(db, verb, input, { session });
  const ws = call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const sides = {};
  for (const [session, leased] of [['owner', true], ['planner', false]]) {
    const { key: track } = call('newTrack', { workstream: ws.id, name: 'Track ' + session, session }, session);
    const A = call('createRecord', { name: 'Alpha', description: 'Synthetic', track }, session);
    const B = call('createRecord', { name: 'Beta', description: 'Synthetic', track }, session);
    call('taskUpdate', { id: A.key, checks: { add: ['One', 'Two', 'Three'] } }, session);
    call('taskUpdate', { id: A.key, checks: { done: [1], strike: [{ step: 2, why: 'Not needed' }] } }, session);
    const { holder: { since }, leaseSeq } = call('trackView', { track, leaseSequence: true }, session);
    const write = (request, seq = leaseSeq) => call('leasedWrite', { track, since, leaseSeq: seq, operation: 'trackTask',
      payload: { session, request: { action: 'reopenSteps', note: 'Ticked too soon', ...request } } }, session);
    const read = () => ({ steps: itemsOf(db, A.key).map(s => [s.n, s.done, s.struck ?? null]),
      ready: call('trackView', { track }, session).readySet.map(r => r.name).sort() });
    if (leased) write({ requestId: 'r1', task: A.id, steps: [1, 2] });
    else for (const item of [1, 2]) call('checkItem', { task: A.key, item, done: false }, session);
    sides[session] = { after: read(), track, A, B, write };
  }
  assert.deepEqual(sides.owner.after, sides.planner.after);
  const { after, track, A, B, write } = sides.owner;
  assert.deepEqual(after.steps, [[1, false, null], [2, false, null], [3, false, null]]);

  // A retry answers once; the same requestId with other content is refused.
  const version = () => db.prepare('SELECT version FROM records WHERE key = ?').get(A.key).version;
  const settled = version();
  assert.equal(write({ requestId: 'r1', task: A.id, steps: [1, 2] }).already, true);
  assert.equal(version(), settled);
  assert.throws(() => write({ requestId: 'r1', task: A.id, steps: [1] }), /already used/);

  // Open steps, missing steps, closed or foreign tasks and a stale lease refuse and change nothing.
  call('taskUpdate', { id: B.key, checks: { add: ['Only'] } });
  call('taskUpdate', { id: B.key, checks: { done: [1] } });
  call('taskUpdate', { id: B.key, status: 'done' });
  const kept = () => JSON.stringify(db.prepare('SELECT task, n, state FROM steps ORDER BY task, n').all());
  const before = kept();
  const refused = [
    [{ requestId: 'open', task: A.id, steps: [3] }, /done or struck/],
    [{ requestId: 'missing', task: A.id, steps: [9] }, /done or struck/],
    [{ requestId: 'closed', task: B.id, steps: [1] }, /open task/],
    [{ requestId: 'foreign', task: sides.planner.A.id, steps: [1] }, /held track/],
    [{ requestId: 'no-note', task: A.id, steps: [1], note: undefined }, /Invalid task request/],
  ];
  for (const [request, why] of refused) assert.throws(() => write(request), why, request.requestId);
  assert.throws(() => write({ requestId: 'stale', task: A.id, steps: [1] }, 0), /lease|holder|stale|Unconfirmed/i);
  assert.equal(kept(), before);
  assert.ok(call('trackView', { track }).tasks.some(r => r.id === A.id));
});

test('a leased step placement lands beside the named step whatever the order became, as check move and check add --at do, once', t => {
  const db = freshBoard();
  t.after(() => db.close());
  const call = (verb, input, session = 'owner') => runVerb(db, verb, input, { session });
  const ws = call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const sides = {};
  for (const session of ['owner', 'planner']) {
    const { key: track } = call('newTrack', { workstream: ws.id, name: 'Track ' + session, session }, session);
    const [A, B] = ['Alpha', 'Beta'].map(name => call('createRecord', { name, description: 'Synthetic', track }, session));
    call('taskUpdate', { id: A.key, checks: { add: ['One', 'Two', 'Three', 'Four'] } }, session);
    call('taskUpdate', { id: A.key, checks: { done: [2], strike: [{ step: 3, why: 'Not needed' }] } }, session);
    const { holder: { since }, leaseSeq } = call('trackView', { track, leaseSequence: true }, session);
    const write = (request, seq = leaseSeq) => call('leasedWrite', { track, since, leaseSeq: seq, operation: 'trackTask',
      payload: { session, request: { action: 'placeSteps', ...request } } }, session);
    sides[session] = { track, A, B, write };
  }
  const { A, B, write } = sides.owner, plan = sides.planner.A;
  const steps = key => itemsOf(db, key).map(s => [s.n, s.text, s.done, s.struck ?? null]);
  const order = () => itemsOf(db, A.key).map(s => s.n);
  const same = numbers => { assert.deepEqual(order(), numbers); assert.deepEqual(steps(A.key), steps(plan.key)); };
  const cli = (verb, input) => call(verb, { task: plan.key, ...input }, 'planner');

  write({ requestId: 'up', task: A.id, steps: [4], beforeStep: 1 });
  cli('moveItem', { item: 4, to: 1 });
  same([4, 1, 2, 3]);
  // Moving down counts places without the step itself.
  write({ requestId: 'down', task: A.id, steps: [4], afterStep: 2 });
  cli('moveItem', { item: 4, to: 3 });
  same([1, 2, 4, 3]);
  write({ requestId: 'last', task: A.id, steps: [1], afterStep: 3 });
  cli('moveItem', { item: 1, to: 4 });
  same([2, 4, 3, 1]);
  write({ requestId: 'new', task: A.id, addSteps: ['Five', 'Six'], afterStep: 2 });
  cli('addItem', { text: 'Five', at: 2 });
  cli('addItem', { text: 'Six', at: 3 });
  same([2, 5, 6, 4, 3, 1]);
  // Several land together in the order given, though the order changed since it was read.
  write({ requestId: 'group', task: A.id, steps: [1, 2], beforeStep: 3 });
  assert.deepEqual(order(), [5, 6, 4, 1, 2, 3]);
  write({ requestId: 'front', task: A.id, addSteps: ['Seven'], beforeStep: 5 });
  assert.deepEqual(order(), [7, 5, 6, 4, 1, 2, 3]);

  // A retry answers once, also after a later reorder; other content under its ID is refused.
  const kept = () => JSON.stringify([db.prepare('SELECT * FROM steps ORDER BY task, n').all(),
    db.prepare('SELECT key, version FROM records ORDER BY key').all()]);
  const before = kept();
  assert.equal(write({ requestId: 'new', task: A.id, addSteps: ['Five', 'Six'], afterStep: 2 }).already, true);
  assert.throws(() => write({ requestId: 'new', task: A.id, addSteps: ['Six', 'Five'], afterStep: 2 }), /already used/);
  assert.equal(kept(), before);

  call('taskUpdate', { id: B.key, checks: { add: ['Only', 'Other'] } });
  call('taskUpdate', { id: B.key, status: 'done', checks: { done: [1, 2] } });
  const closed = kept();
  for (const [request, why] of [
    [{ task: A.id, steps: [9], beforeStep: 1 }, /steps on this task/],
    [{ task: A.id, steps: [1, 9], beforeStep: 2 }, /steps on this task/],
    [{ task: A.id, steps: [1], afterStep: 9 }, /steps on this task/],
    [{ task: A.id, addSteps: ['Lost'], afterStep: 9 }, /steps on this task/],
    [{ task: B.id, steps: [2], beforeStep: 1 }, /open task/],
    [{ task: plan.id, steps: [2], beforeStep: 1 }, /held track/],
    [{ task: A.id, steps: [1], beforeStep: 1 }, /Invalid task request/],
    [{ task: A.id, steps: [1], beforeStep: 2, afterStep: 3 }, /Invalid task request/],
    [{ task: A.id, steps: [1] }, /Invalid task request/],
    [{ task: A.id, steps: [1], addSteps: ['Both'], beforeStep: 2 }, /Invalid task request/],
    [{ task: A.id, beforeStep: 2 }, /Invalid task request/],
  ]) assert.throws(() => write({ requestId: 'refused', ...request }), why, JSON.stringify(request));
  assert.throws(() => write({ requestId: 'refused', task: A.id, steps: [1], beforeStep: 2 }, 0), /lease/);
  assert.equal(kept(), closed);
  // A refusal spends no request ID.
  write({ requestId: 'refused', task: A.id, steps: [3], beforeStep: 7 });
  assert.equal(order()[0], 3);
});

test('a parked handoff carries its event and resumes by name after only that event reopened the track, over HTTP', async t => {
  const board = await startBoard();
  t.after(async () => { await board.close(); board.db.close(); });
  const env = { ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token };
  const call = (name, input, actor) => boardCall(name, input, { ...actor, env, direct: true });
  const [owner, next, other] = ['owner', 'successor', 'other'];
  const ws = await call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const { key: gate } = await call('newTrack', { workstream: ws.id, name: 'Gate', session: other }, { session: other });
  const event = await call('createRecord', { track: gate, name: 'Event', description: 'Local test' }, { session: other });
  const { key: ending, id: endingId } = await call('newTrack', { workstream: ws.id, name: 'Ending', session: 'fifth' }, { session: 'fifth' });
  const asked = await call('register', { kind: 'general', session: other, name: 'Which', ask: 'Which one?', why: 'It decides the order.', options: [],
    blocking: false, project: 'Test', projectRepo: 'test' }, { session: other });
  await call('upkeepSwitch', { on: true });
  const view = track => call('trackView', { track, leaseSequence: true });
  const parkLine = async (name, unparkWhen, more, bad = []) => {
    const { key: track, id } = await call('newTrack', { workstream: ws.id, name, session: owner }, { session: owner });
    const { holder: { since }, leaseSeq } = await view(track);
    const send = payload => call('leasedWrite', { track, since, leaseSeq, operation: 'writeHandoffWithReceipt', expectedQuestions: [], whole: true,
      payload: { track, session: owner, state: 'Tested.', focus: 'Resume.', status: 'parked', parkReason: 'Waiting.', verify: [{ path: 'C:/sample' }],
        ...more, ...(unparkWhen && { unparkWhen }), ...payload } }, { session: owner });
    // A refused trigger takes the whole write with it: the steps, the handoff and the release.
    if (bad.length) await assert.rejects(send({ unparkWhen: 'track-ends ' + id }), /unparkWhen/);
    for (const payload of bad) await assert.rejects(send(payload), /unparkWhen/);
    const kept = await view(track);
    assert.deepEqual([kept.holder.session, kept.leaseSeq, kept.state, kept.tasks], [owner, leaseSeq, 'active', []]);
    if (more?.leftovers) {
      // Another writer takes a name after the panel's final read, on the same lease.
      await call('createRecord', { track, name: 'Check cover', description: 'Keep the original job.' }, { session: owner });
      const before = await view(track);
      await assert.rejects(send({ leftovers: [...more.leftovers,
        { ...more.leftovers[0], name: 'CHECK  cover', after: [1] }] }), /leftovers step 2/);
      const after = await view(track);
      assert.deepEqual([after.holder.session, after.leaseSeq, after.state, after.tasks],
        [owner, leaseSeq, 'active', before.tasks]);
    }
    assert.deepEqual((await call('trackHandoffs', { track })).handoffs, []);
    const handoff = await send();
    assert.deepEqual([handoff.unpark, (await view(track)).unpark].map(Boolean), [!!unparkWhen, !!unparkWhen]);
    // The reply was lost: sending it again parks and files nothing more.
    await assert.rejects(send(), /lease required/);
    assert.equal((await view(track)).tasks.length, more?.leftovers ? 2 : 0);
    return { track, handoff };
  };
  const trigger = 'task-completes ' + event.id;
  const woken = await parkLine('Woken', trigger, { nextPc: 'test', leftovers: [{ name: 'Later', description: 'Done when read.', tier: 2, runBy: 'orchestrator' }] },
    [...['task-completes T-99999', 'question-answered ' + event.id, 'tomorrow'].map(unparkWhen => ({ unparkWhen })),
      { status: 'waiting', parkReason: undefined }]);
  const reopened = await parkLine('Reopened by hand');
  const handled = await parkLine('Held after its wake', trigger);
  const answered = await parkLine('Answered', 'question-answered ' + asked.id);
  const ended = await parkLine('Ended', 'track-ends ' + endingId);
  // A session taking and letting go of the parked track reopens it by hand.
  await call('acquireLease', { track: reopened.track, session: other }, { session: other });
  await call('releaseLease', { track: reopened.track, session: other }, { session: other });
  assert.equal((await view(woken.track)).woken, undefined);
  await call('editRecord', { id: event.id, status: 'done' }, { session: other });
  for (const { track } of [answered, ended]) assert.equal((await view(track)).state, 'parked');
  await call('answer', { id: asked.id, note: 'This one.' }, { user: 'someone' });
  await call('finishTrack', { track: ending, session: 'fifth', outcome: 'Done.' }, { session: 'fifth' });
  for (const { track } of [answered, ended]) assert.equal((await view(track)).woken, true);
  // A hold after the wake, taken over and let go, ends the event's claim on the parked handoff.
  assert.equal((await view(handled.track)).woken, true);
  await call('acquireLease', { track: handled.track, session: other }, { session: other });
  await call('takeOver', { track: handled.track, session: 'third' }, { session: 'third' });
  await call('releaseLease', { track: handled.track, session: 'third' }, { session: 'third' });

  const resume = ({ track, handoff }, operation = 'resumeParkedWithReceipt') => ({ track, operation, handoffKey: handoff.key,
    expectedVerify: handoff.verify, payload: { track, session: next } });
  const write = (input, session = next) => call('leasedWrite', input, { session });
  const shown = await view(woken.track);
  assert.equal(shown.state, 'waiting');
  assert.equal(shown.woken, true);
  // A hand reopening is not the event: its parked handoff stays closed to this resume.
  const manual = await view(reopened.track);
  assert.equal(manual.state, 'waiting');
  assert.equal(manual.woken, undefined);
  await assert.rejects(write(resume(reopened)), /changed/);
  const after = await view(handled.track);
  assert.equal(after.state, 'waiting');
  assert.equal(after.woken, undefined);
  await assert.rejects(write(resume(handled)), /changed/);
  // A plain pickup still takes it, so nothing is stranded.
  await call('acquireLease', { track: handled.track, session: 'fourth' }, { session: 'fourth' });
  assert.equal((await view(handled.track)).holder.session, 'fourth');
  // Identity, edit and release checks stand, and the waiting resume still wants a waiting handoff.
  await assert.rejects(write(resume(woken, 'resumeTrackWithReceipt')), /changed/);
  await assert.rejects(write({ ...resume(woken), handoffKey: reopened.handoff.key }), /changed/);
  await assert.rejects(write({ ...resume(woken), expectedVerify: [{ path: 'C:/other' }] }), /changed/);
  await assert.rejects(write({ ...resume(woken), releaseId: randomUUID() }), /changed/);
  await assert.rejects(write({ ...resume(woken), payload: { track: woken.track, session: owner } }, owner), /changed/);
  const acquired = await write(resume(woken));
  assert.equal(acquired.acquired, true);
  assert.equal(acquired.handoff.key, woken.handoff.key);
  const held = await view(woken.track);
  assert.equal(held.holder.session, next);
  assert.equal(held.leaseSeq, acquired.leaseSeq);
  assert.equal(held.woken, undefined);
  await assert.rejects(write(resume(woken)), /unavailable/);
});

test('a reviewed record is saved whole, once, only by the user under the lease and project that showed it, across a board restart', async t => {
  const dir = tempDir('askerdo-store-');
  const file = join(dir, 'board.db');
  let board;
  const start = async () => { const db = openDb(file); migrate(db); board = await startBoard({ db }); };
  // The board's read threads hold its file open until each one has ended.
  const stop = async () => { await board.close(); await board.api.pool.close(); board.db.close(); };
  t.after(async () => { await stop(); dropTempDir(dir); });
  await start();
  const call = (name, input, actor) => boardCall(name, input, { ...actor, direct: true,
    env: { ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token } });
  const session = 'owner';
  const user = { user: session };
  const projectRepo = 'github.com/sample/app';
  const ws = await call('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test', projectRepos: [projectRepo] });
  const { key: track, id: label } = await call('newTrack', { workstream: ws.id, name: 'Sample', session }, { session });
  const { key: elsewhere } = await call('newTrack', { workstream: ws.id, name: 'Other', session: 'other' }, { session: 'other' });
  const away = await call('capture', { track: elsewhere, name: 'Away' }, { session: 'other' });
  const lease = async (key = track) => { const v = await call('trackView', { track: key, leaseSequence: true }); return { since: v.holder.since, leaseSeq: v.leaseSeq }; };
  let held = await lease();
  const place = { project: 'C:/Work/Sample', projectRepo };
  const save = (record, { actor = user, payload, ...over } = {}) => call('leasedWrite',
    { track, ...held, operation: 'savePanelRecord', ...over, payload: { record, ...place, ...payload } }, actor);
  const decision = { requestId: 'use-sqlite', kind: 'decision', title: 'Use SQLite', files: ['src/**/*.js'],
    words: 'Use SQLite.\n\n  - One file\n  - No server\n', body: '## Why\n\n    npm test\n\nIt ships with Node.' };
  const fact = { requestId: 'port', kind: 'fact', title: 'The port is fixed', body: 'It is 4100.\n# Not a heading' };
  const note = { requestId: 'seen', kind: 'note', body: 'The build is left for ' + away.id + '.\n\n## Next\nRun it again.' };
  const count = () => board.db.prepare("SELECT (SELECT count(*) FROM records WHERE kind = 'knowledge') + (SELECT count(*) FROM notes) AS n").get().n;
  const before = count();
  const refused = [
    [{ actor: { session } }, /actor/], [{ actor: { user: session, session } }, /Only the user/],
    [{ actor: { user: session, by: 'model' } }, /Only the user/], [{ actor: { user: 'other' } }, /lease/],
    [{ since: 'previous' }, /lease/], [{ leaseSeq: held.leaseSeq - 1 }, /lease/], [{ track: elsewhere, ...await lease(elsewhere) }, /lease/],
    [{ payload: { track: elsewhere } }, /Invalid record/], [{ payload: { project: 'sample' } }, /Invalid record/],
    [{ payload: { projectRepo: ' ' } }, /Invalid record/],
  ];
  for (const [over, why] of refused) await assert.rejects(save(decision, over), why);
  await assert.rejects(save({ ...decision, supersedes: 'K-1' }), /Invalid record/);
  for (const title of ['Read\u2028twice', 'Read\u202etwice'])
    await assert.rejects(save({ ...decision, title }), /Invalid record/);
  await assert.rejects(save({ ...note, title: 'Renamed' }), /Invalid record/);
  assert.equal(count(), before);

  const saved = [];
  for (const record of [decision, fact, note]) {
    const { id, already } = await save(record);
    assert.equal(already, false);
    saved.push(id);
  }
  assert.equal(saved[2], label);
  assert.equal(count(), before + 3);

  // The reply was lost and the board restarted. Only the exact press is a retry.
  await stop();
  await start();
  for (const [i, record] of [decision, fact, note].entries()) assert.deepEqual(await save(record), { id: saved[i], already: true });
  for (const [record, over] of [[{ ...decision, words: 'Use SQLite.' }], [{ ...note, body: 'Another.' }], [{ ...fact, requestId: 'seen' }],
    [fact, { payload: { projectRepo: 'github.com/sample/fork' } }], [fact, { payload: { project: 'C:/Work/Fork' } }]])
    await assert.rejects(save(record, over), /already used/);
  assert.equal(count(), before + 3);

  // A later session finds each one through the ordinary reads.
  const reader = { session: 'later' };
  const [ruling] = await call('decisionsFor', { track }, reader);
  assert.deepEqual([ruling.id, ruling.name, ruling.words, ruling.confirmed, ruling.tracks, ruling.workstreams, ruling.files],
    [saved[0], decision.title, decision.words, true, [label], [ws.id], decision.files]);
  assert.equal((await call('readRecord', { id: saved[0] }, reader)).sections.Body, decision.body);
  const rows = await call('listWork', { kind: 'knowledge', projectRepo, body: true }, reader);
  assert.deepEqual(rows.map(r => [r.id, r.body, r.workstreams]), [[saved[0], decision.body, [ws.id]], [saved[1], fact.body, [ws.id]]]);
  assert.ok((await call('readRecord', { id: track }, reader)).journal.endsWith(note.body));
  // The user reviewed a note for this track, so its words never reach another task.
  assert.equal((await call('readRecord', { id: away.id }, reader)).journal, '');
  const acts = (await call('activity', { id: saved[0] })).lines;
  assert.deepEqual(acts.map(a => a.by), ['user:' + session]);
  assert.deepEqual((await lease()), held);

  // A later lease of the same chat, on this track or another, cannot repeat an earlier press.
  await call('releaseLease', { track, session }, { session });
  await assert.rejects(save(fact), /lease/);
  await call('acquireLease', { track, session }, { session });
  const old = held;
  held = await lease();
  await assert.rejects(save(fact, old), /lease/);
  await assert.rejects(save(fact), /already used/);
  await call('releaseLease', { track, session }, { session });
  const { key: next } = await call('newTrack', { workstream: ws.id, name: 'Next', session }, { session });
  await assert.rejects(save(fact, { track: next, ...await lease(next) }), /already used/);
  assert.equal(count(), before + 3);
});
