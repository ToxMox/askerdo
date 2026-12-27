/* Importing an old file store: small stores the old writers made (frozen under
   test/fixtures/old-store/), run through the one-command rehearsal into a database
   file, then read back on the board. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './helpers/sandbox.mjs';
import { oldStore } from './helpers/old-store.mjs';

process.removeAllListeners('warning');
const { openDb } = await import('../server/db.mjs');
const { rehearse, roundTrip } = await import('../server/rehearse.mjs');
const { storeFiles } = await import('../server/render.mjs');
const { resolveRecord } = await import('../server/verbs/labels.mjs');
const { trackGraph } = await import('../server/verbs/graph.mjs');
const { runVerb } = await import('../server/verbs/index.mjs');

const PREFIX = 'askerdo-move-';
const store = (name) => oldStore(name, tempDir(PREFIX));

/* The rehearsal writes the file only when every proof passes. */
async function move(t, root, map, extra = {}) {
  const file = join(tempDir(PREFIX), 'board.db');
  const r = await rehearse({ store: root, db: file, map, measure: false, ...extra });
  assert.deepEqual(r.problems, [], 'the rehearsal proves the move');
  const db = openDb(file);
  t.after(() => db.close());
  return { r, db };
}

test('a thread and its plan become one track with the thread\'s number, its handoffs and questions on it and the old labels resolving to it', async (t) => {
  /* TH-1 with P-1 and its T-1, handoffs TH-1.1 and TH-1.2, active at the import: its
     session ends with it */
  const root = store('thread-plan');
  /* the kinds store's Q2, naming P-1 and TH-1 where the old writer placed them */
  const q2 = readFileSync(new URL('./fixtures/old-store/kinds/questions/8k34a9ft-still-open.md', import.meta.url), 'utf8')
    .replace('projectDir: "C:/repos/app"\n', 'projectDir: "C:/repos/app"\nplan: xdmcnnq6\nthread: fh1s2wdp\n');
  /* git keeps no empty folder, so a fresh checkout's copy has none to write into */
  mkdirSync(join(root, 'questions'), { recursive: true });
  writeFileSync(join(root, 'questions', '8k34a9ft-still-open.md'), q2);
  /* the old store's waitingOnUser arrives as waitingOnUser */
  const leg = join(root, 'handoffs', '7rkgw8fz-second-leg.md');
  writeFileSync(leg, readFileSync(leg, 'utf8').replace('waitingOnUser:\n', 'waitingOnUser:\n  - the deploy key\n'));
  const { r, db } = await move(t, root, [{ thread: 'TH-1', plans: ['P-1'] }]);
  const tr = resolveRecord(db, 'TH-1');
  assert.equal(tr.kind, 'track');
  assert.equal(tr.front.id, 'TR-1', "the track keeps the thread's number");
  assert.equal(resolveRecord(db, 'P-1').key, tr.key, 'the plan label resolves to the same track');
  for (const h of ['TH-1.1', 'TH-1.2']) assert.equal(resolveRecord(db, h).track, tr.key, h + ' resolves to a handoff on the track');
  assert.deepEqual(runVerb(db, 'trackHandoffs', { track: tr.key }, {}).handoffs.at(-1).waitingOnUser, ['the deploy key']);
  assert.deepEqual(trackGraph(db, tr.key).tasks.map((x) => x.id), ['T-1'], "the plan's task is on the track");
  const q = resolveRecord(db, 'Q2').front;
  assert.deepEqual([q.track, q.plan, q.thread], [tr.key, undefined, undefined], 'the question names the track in place of its plan and thread');
  /* the folder became the project's shared name (no remote here, so its path) */
  assert.deepEqual([q.projectDir, q.projectRepo], [undefined, 'c:/repos/app'], 'the question carries the shared name, not the folder');
  assert.deepEqual(r.projects.map((f) => [f.dir, f.name]), [['C:/repos/app', 'c:/repos/app']], 'the import names each folder once');
  const s = runVerb(db, 'trackSummary', { track: tr.key }, {});
  assert.deepEqual([s.state, s.noHandoff], ['waiting', false], 'it waits with its last handoff');

  /* a record's old text and the read log ride the export, the proof and the rollback, byte for byte */
  const k = runVerb(db, 'createKnowledge', { type: 'decision', title: 'Tracks replace threads', body: 'one track', global: true }, { session: 's1' });
  runVerb(db, 'amendKnowledge', { id: k.id, body: 'and its plan' }, { session: 's1' });
  runVerb(db, 'read', { ids: [k.id], site: 'brief' }, { session: 's2' });
  assert.ok([...storeFiles(db)].some((f) => f.path === 'history/' + k.key + '.jsonl'), 'the export carries the old text');
  /* a request waiting at the import still waits after it */
  runVerb(db, 'overrideRequest', { kind: 'fix', items: [{ record: k.id, body: 'one track per thread' }], reason: 'an import wrote it', summary: 'Fix K' }, { session: 's1' });
  assert.ok([...storeFiles(db)].some((f) => f.path === 'overrides/pending.jsonl'), 'the export carries the pending request');
  /* automatic upkeep switched on stays on through the export and its import */
  runVerb(db, 'upkeepSwitch', { on: true }, 'cli');
  assert.match([...storeFiles(db)].find((f) => f.path === 'board/settings.json').text, /"upkeep": "on"/);
  /* a commit link and a review's cover ride the export too */
  runVerb(db, 'commitLink', { repo: 'r', sha: 'a'.repeat(40), task: 'T-1', via: 'message', at: '2026-11-01T10:00:00Z', added: 3, files: [{ path: 'a.js', added: 3, removed: 0 }] }, 'cli');
  const rv = runVerb(db, 'createRecord', { name: 'Review the move', description: 'd', track: tr.front.id, labels: ['review'] }, 'cli');
  runVerb(db, 'reviewCovers', { review: rv.id, tasks: ['T-1'] }, 'cli');
  assert.deepEqual(['coverage/commits.jsonl', 'coverage/covers.jsonl'].filter((p) => ![...storeFiles(db)].some((f) => f.path === p)), []);
  assert.deepEqual(roundTrip(db).problems, []);
});
