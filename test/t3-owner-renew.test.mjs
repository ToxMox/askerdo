/* The paired owner's run heartbeat over a long request, against a disposable HTTP board:
   the companion's own poll, a renewal the board misses, and a lease that moves on. The
   clock is mocked for the helper and the board alike, so minutes pass without waiting. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { BoardCallError, boardCall, startBoard } from '../lib/board-call.mjs';
import { HEARD_MS } from '../server/paths.mjs';
import { tempDir, dropTempDir } from './helpers/sandbox.mjs';
import { openCompanion } from '../integration/t3/companion.mjs';
import { companionBoard } from '../integration/t3/companion-replies.mjs';
import { sessionFor } from '../integration/t3/identity.mjs';

function desktopSnapshot(directory, driver = 'codex') {
  const selection = { threadId: 'root', environmentId: 'lab' };
  const data = {
    thread: { id: 'root', projectId: 'proj', providerInstanceId: 'one', activeProviderThreadId: 'leg',
      lineage: { rootThreadId: 'root', parentThreadId: null, relationshipToParent: null },
      forkedFrom: null, worktreePath: null, deletedAt: null, archivedAt: null },
    providerThreads: [{ id: 'leg', driver, providerInstanceId: 'one', appThreadId: 'root',
      ownerNodeId: null, providerSessionId: 's', status: 'active',
      nativeThreadRef: { strength: 'strong', driver, nativeId: 'n' } }],
    providerSessions: [{ id: 's', driver, providerInstanceId: 'one', cwd: directory, status: 'running' }],
  };
  return { selection, data };
}

// Register cleanup before the first board write so even a failed setup
// closes its loopback server. Close replacement helpers first.
async function fixture(t) {
  const directory = tempDir('askerdo-t3-');
  const helpers = [];
  let board;
  t.after(async () => {
    try {
      for (const helper of helpers.reverse()) await helper.close();
    } finally {
      try { await board?.close(); }
      finally { board?.db.close(); dropTempDir(directory); }
    }
  });
  board = await startBoard();
  const env = { ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token };
  const direct = (name, input, actor) => boardCall(name, input, { ...actor, env, direct: true });
  async function pair(options) {
    const helper = await openCompanion(options);
    helpers.push(helper);
    return helper;
  }
  return { board, directory, direct, pair };
}

test('a long owner request stays running past the heartbeat, rides out a missed renewal, and never renews a lease taken from it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const tick = (ms) => t.mock.timers.tick(ms);
  const { board, directory, direct, pair } = await fixture(t);
  const { selection, data } = desktopSnapshot(directory);
  const session = sessionFor({ ...selection, board: companionBoard(board.url), projectId: data.thread.projectId, cwd: directory });
  const ws = await direct('createRecord', { kind: 'workstream', name: 'Test', description: 'Local test' });
  const { key: track } = await direct('newTrack', { workstream: ws.id, name: 'Sample', session }, { session });
  const { leaseSeq } = await direct('trackView', { track, leaseSequence: true });

  const events = [];
  const candidate = { runId: 'first', userMessageId: 'start', textDigest: 'a'.repeat(64) };
  const readOwner = async () => ({ ...data, events, candidate });
  readOwner.reset = async () => ({ ...data, latestCall: events.at(-1) });
  const beats = [];
  let dropBeat = false, away = false;
  let retired = null;
  const paired = await pair({ track, directory: join(directory, '.askerdo', 't3'), leaseSeq, selection, read: async () => data,
    boardOrigin: board.url, readOwner, onRetire: (why) => { retired = why ?? 'retired'; },
    async call(verb, input, actor) {
      if (away) throw new BoardCallError('the board is unreachable', { status: 0 });
      if (verb === 'leasedWrite' && input.operation === 'trackHeartbeat') {
        beats.push({ at: Date.now(), leaseSeq: input.leaseSeq, runs: input.payload.runs });
        /* the board goes away while the renewal is in flight */
        if (dropBeat) { dropBeat = false; throw new BoardCallError('the board is unreachable', { status: 0 }); }
      }
      return direct(verb, input, actor);
    } });

  const word = async () => (await direct('trackView', { track })).tasks.find((x) => x.name === 'Print').word.is;
  const heard = () => board.db.prepare('SELECT heard FROM runs WHERE ended IS NULL').all().map((r) => r.heard);
  /* the owner's request files a task and takes it. */
  tick(1000);
  const print = await direct('capture', { track, name: 'Print', description: 'Check the margins' }, { session });
  await direct('taskUpdate', { id: print.id, inHand: true }, { session });
  await paired.refresh();
  assert.equal(await word(), 'running');
  const [run] = board.db.prepare('SELECT id FROM runs WHERE ended IS NULL').all().map((r) => r.id);
  assert.ok(Number.isSafeInteger(run), 'the take opened one session run');

  /* a long tool call: ten minutes of the 10 s poll, sampled each minute; the run never goes unconfirmed */
  const start = Date.now();
  while (Date.now() - start < 10 * 60000) {
    tick(60000);
    await paired.refresh();
    assert.equal(await word(), 'running', 'still running at ' + (Date.now() - start) / 1000 + ' s');
  }
  assert.ok(beats.length >= 9, 'renewed about once a minute: ' + beats.length);
  assert.ok(beats.every((b) => b.leaseSeq === leaseSeq && b.runs.length === 1 && b.runs[0] === run), 'only this lease\'s own run');
  for (let i = 1; i < beats.length; i++) assert.ok(beats[i].at - beats[i - 1].at >= 60000, 'at most once a minute');

  /* the board drops a renewal in flight: the pairing withdraws, the next poll restores it, and the run is renewed
     again inside the three minutes, so the track never shows the owner as gone */
  const before = beats.length;
  dropBeat = true;
  tick(60000);
  await assert.rejects(paired.refresh());
  tick(10000);
  await paired.refresh();
  for (let i = 0; i < 6; i++) { tick(10000); await paired.refresh(); assert.equal(await word(), 'running'); }
  assert.equal(beats.length, before + 2, 'the missed renewal and one more a minute after it');
  assert.ok(Date.now() - Date.parse(heard()[0]) < HEARD_MS);
  assert.equal(retired, null, 'an outage withdraws the pairing but does not end it');

  /* a longer outage: the run goes unconfirmed on the board, and the same run is renewed within two polls of
     the board coming back, never replaced */
  away = true;
  for (let i = 0; i < 24; i++) { tick(10000); await paired.refresh().catch(() => {}); }
  assert.equal(await word(), 'unconfirmed', 'four minutes unheard reads unconfirmed');
  away = false;
  const back = Date.now();
  while (await word() !== 'running' && Date.now() - back < 90000) { tick(10000); await paired.refresh(); }
  assert.equal(await word(), 'running');
  assert.ok(Date.now() - back <= 20000, 'renewed within two polls of the board coming back: ' + (Date.now() - back));
  assert.deepEqual(board.db.prepare('SELECT id FROM runs WHERE ended IS NULL').all().map((x) => x.id), [run], 'the same run');

  /* another session takes the track over: the run ends taken over, this lease is former, and the helper
     neither renews it nor takes the task back */
  const view = await direct('trackView', { track, leaseSequence: true });
  const other = 'other-owner';
  await direct('leasedWrite', { operation: 'takeOverPanelTrack', track, holder: session, since: view.holder.since, leaseSeq: view.leaseSeq,
    payload: { session: other } }, { session: other });
  assert.deepEqual(heard(), [], 'the takeover ended the former owner\'s run');
  const taken = beats.length;
  tick(60000);
  await assert.rejects(paired.refresh());
  assert.equal(beats.length, taken, 'no renewal on a lease taken from it');
  for (let i = 0; i < 200 && retired === null; i++) await new Promise((r) => setImmediate(r));
  assert.ok(retired !== null, 'the former owner\'s pairing ended');
  await assert.rejects(direct('leasedWrite', { operation: 'trackHeartbeat', track, since: view.holder.since, leaseSeq: view.leaseSeq,
    payload: { session, runs: [run] } }, { session }), /lease|holder/i);
  const after = await direct('trackView', { track, leaseSequence: true });
  assert.equal(after.holder.session, other);
  assert.notEqual(await word(), 'running', 'the task is not reclaimed for anyone');

  /* the other owner takes the task, then this session takes the track back: a pairing on the new lease
     renews nothing, and the other owner's run is not revived */
  const task = (await direct('trackView', { track })).tasks.find((x) => x.name === 'Print');
  await direct('taskUpdate', { id: task.id, inHand: true }, { session: other });
  const [theirs] = board.db.prepare('SELECT id FROM runs WHERE ended IS NULL').all().map((x) => x.id);
  const held = await direct('trackView', { track, leaseSequence: true });
  await direct('leasedWrite', { operation: 'takeOverPanelTrack', track, holder: other, since: held.holder.since, leaseSeq: held.leaseSeq,
    payload: { session } }, { session });
  const fresh = await direct('trackView', { track, leaseSequence: true });
  assert.ok(fresh.leaseSeq > leaseSeq && fresh.holder.session === session);
  assert.deepEqual(heard(), [], 'taking the track back ended the other owner\'s run');
  const again = [];
  const second = await pair({ track, directory: join(directory, '.askerdo', 't3'), leaseSeq: fresh.leaseSeq, selection, read: async () => data,
    boardOrigin: board.url, readOwner: async () => ({ ...data, events: [], candidate: { ...candidate, runId: 'second' } }),
    async call(verb, input, actor) {
      if (verb === 'leasedWrite' && input.operation === 'trackHeartbeat') again.push(input.payload.runs);
      return direct(verb, input, actor);
    } });
  for (let i = 0; i < 8; i++) { tick(60000); await second.refresh(); }
  assert.deepEqual(again, [], 'no renewal without a run of its own');
  assert.ok(Number.isSafeInteger(theirs));
  assert.equal(board.db.prepare('SELECT ended FROM runs WHERE id = ?').get(theirs).ended !== null, true, 'the other owner\'s run stays ended');
});
