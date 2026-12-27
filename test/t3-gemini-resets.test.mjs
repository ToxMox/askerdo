import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, linkSync, mkdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { transcriptResets, watchGeminiResets } from '../integration/t3/gemini-resets.mjs';
import { observeGuidedBoard } from '../integration/t3/host.mjs';
import { reminderObservation } from '../integration/t3/reminder-reading.mjs';
import { tempDir } from './helpers/sandbox.mjs';

const start = 1_800_000_000_000;
const row = (step_index, source, type, at, content = '') =>
  JSON.stringify({ step_index, source, type, status:'DONE', created_at:new Date(Math.floor(at / 1000) * 1000).toISOString(), content }) + '\n';
const asks = (step, at, text = 'Read the notes') => row(step, 'USER_EXPLICIT', 'USER_INPUT', at, '<USER_REQUEST>\n' + text + '\n</USER_REQUEST>');
const answers = (step, at) => row(step, 'MODEL', 'PLANNER_RESPONSE', at);
const resets = (step, at) => row(step, 'SYSTEM', 'CHECKPOINT', at, '# Resuming from a compaction');

test('only a new automatic reset counts, through partial, rewritten, oversized and unsafe files', t => {
  const folder = realpathSync.native(tempDir('askerdo-t3-', t)), file = join(folder, 'transcript.jsonl');
  let clock = start + 400;
  const now = () => clock, tick = () => clock += 1000;
  const old = asks(1, start - 9000) + answers(2, start - 8000) + resets(3, start) + answers(4, start);
  let step = 4;
  writeFileSync(file, old);
  const look = transcriptResets(file, now);
  assert.equal(look(), undefined, 'a reset from before the pairing');

  // agy can be part way through its last line.
  const first = resets(++step, tick());
  appendFileSync(file, first.slice(0, 40));
  assert.equal(look(), undefined);
  appendFileSync(file, first.slice(40));
  assert.equal(look().at, clock);
  const seen = look();
  assert.equal(look(), seen, 'one row, one reset');

  // T3 records its own item for exactly /compact. A hook row can sit between.
  appendFileSync(file, asks(++step, tick(), '/compact') + row(++step, 'SYSTEM_SDK', 'SYSTEM_MESSAGE', clock) + resets(++step, clock));
  assert.equal(look(), seen);
  appendFileSync(file, answers(++step, tick()) + asks(++step, clock, '/compact keep the plan') + resets(++step, clock));
  assert.equal(look().at, clock);
  // Text that quotes a row is not a row.
  let latest = look();
  appendFileSync(file, asks(++step, tick(), resets(99, clock)) + answers(++step, clock));
  assert.equal(look(), latest);

  // Compaction may replace the file or rewrite it in place, even to a longer one.
  let kept = old;
  for (const [i, rewrite] of [text => { writeFileSync(file + '.new', text); renameSync(file + '.new', file); }, text => writeFileSync(file, text)].entries()) {
    kept += answers(++step, tick()) + resets(++step, clock) + answers(++step, clock);
    rewrite(kept + ' '.repeat(5000 * (i + 1)) + '\n');
    assert.equal(look().at, clock);
    latest = look();
  }
  tick();
  writeFileSync(file, kept);
  assert.equal(look(), latest, 'counted rows after a rewrite');
  // Rows from before the pairing are old even when the first look found none.
  const late = join(folder, 'late.jsonl');
  writeFileSync(late, '');
  const empty = transcriptResets(late, now);
  empty();
  appendFileSync(late, kept);
  assert.equal(empty(), undefined);

  // A line longer than one read is passed over and the next one still counts.
  tick();
  appendFileSync(file, asks(++step, clock, 'x'.repeat(2_500_000)) + answers(++step, clock) + resets(++step, clock));
  for (let i = 0; i < 4; i++) look();
  assert.equal(look().at, clock);
  latest = look();

  // A missing, linked or redirected file leaves the last answer alone.
  const next = answers(++step, tick()) + resets(++step, clock);
  linkSync(file, join(folder, 'second'));
  appendFileSync(file, next);
  assert.equal(look(), latest, 'a second name for the file');
  rmSync(join(folder, 'second'));
  assert.equal(look().at, clock);
  latest = look();
  rmSync(file);
  assert.equal(look(), latest);
  const real = join(folder, 'real'), redirected = join(folder, 'redirected');
  mkdirSync(real);
  writeFileSync(join(real, 'transcript.jsonl'), old);
  symlinkSync(real, redirected, 'junction');
  const through = transcriptResets(join(redirected, 'transcript.jsonl'), now);
  through();
  appendFileSync(join(real, 'transcript.jsonl'), answers(5, tick()) + resets(6, clock));
  assert.equal(through(), undefined);
});

test('a paired Gemini chat and its assigned local workers gain only the resets T3 did not record', async t => {
  const profile = realpathSync.native(tempDir('askerdo-t3-', t)), cwd = process.cwd();
  let clock = start;
  const now = () => clock, iso = n => new Date(n).toISOString(), active = { status:'running', completedAt:null };
  const names = { parent:randomUUID(), child:randomUUID(), other:randomUUID() };
  const file = (id, instance = 'gemini') => join(profile, 'providers/antigravity', createHash('sha256').update(instance).digest('hex'),
    'antigravity-acp/brain', names[id], '.system_generated/logs/transcript.jsonl');
  const append = (id, ...rows) => appendFileSync(file(id), rows.join(''));
  for (const id of Object.keys(names)) { mkdirSync(dirname(file(id)), { recursive:true }); append(id, answers(1, clock)); }
  const chat = (id, driver, lineage) => ({
    thread:{ id, projectId:'project', activeProviderThreadId:'leg', providerInstanceId:'gemini', worktreePath:null,
      lineage:{ rootThreadId:'parent', parentThreadId:null, relationshipToParent:null, ...lineage }, forkedFrom:null, archivedAt:null, deletedAt:null },
    providerThreads:[{ id:'leg', appThreadId:id, ownerNodeId:null, driver, providerInstanceId:'gemini', providerSessionId:'session',
      status:'active', nativeThreadRef:{ strength:'strong', driver, nativeId:names[id] } }],
    providerSessions:[{ id:'session', cwd, driver, providerInstanceId:'gemini', status:'running' }], compactedAt:0 });
  const worker = (id, tokens, driver = 'antigravity') => {
    const p = chat(id, driver, { parentThreadId:'parent', relationshipToParent:'subagent' });
    Object.assign(p.thread, { creationSource:'mcp', createdBy:'agent' });
    Object.assign(p.providerThreads[0], { contextUsage:{ usedTokens:tokens }, updatedAt:iso(clock - 1) });
    return Object.assign(p, { runs:[{ ...active, id:'run', threadId:id, ordinal:1, providerThreadId:'leg', activeAttemptId:'attempt' }],
      attempts:[{ ...active, id:'attempt', runId:'run', providerThreadId:'leg', nativeThreadId:names[id] }],
      providerTurns:[{ ...active, id:'turn', providerThreadId:'leg', runAttemptId:'attempt', startedAt:iso(start - 5000) }] });
  };
  const pair = async (driver = 'antigravity') => {
    const state = { owner:{}, worker:id => worker(id, 9000), live:true };
    const readOwner = Object.assign(async () => ({ ...chat('parent', driver), assignments:[assigned], ...state.owner }), {
      reset:async () => ({ ...chat('parent', driver), ...state.owner }), review:'kept',
      guard:{ worker:async id => state.worker(id) } });
    const seen = await observeGuidedBoard(async () => chat('parent', driver), { environmentId:'lab', threadId:'parent' });
    const read = watchGeminiResets(readOwner, { seen, profile, live:() => state.live, now });
    assert.equal(read.review, 'kept');
    return Object.assign(state, { read, own:async () => (await read()).compactedAt, work:(id = 'child', row = assigned) => read.guard.worker(id, row) });
  };
  const assigned = { id:'dispatch', threadId:'child', nodeId:'node', driver:'antigravity' };
  let step = 1;
  const reset = id => append(id, answers(++step, clock += 10_000), resets(++step, clock));

  const paired = await pair();
  assert.equal(await paired.own(), 0);
  paired.owner = { depth:{ usedTokens:50_000, maxTokens:100_000, updatedAt:clock } };
  assert.ok((await paired.read.reset()).depth);
  // The full poll can see a later pre-reset count than the last hook.
  paired.owner = { geminiCount:90_000 };
  reset('parent');
  assert.equal(await paired.own(), clock);
  paired.owner = { depth:{ usedTokens:90_000, maxTokens:100_000, updatedAt:clock } };
  // The count from before the reset is no measurement, even with a new time.
  let snapshot = await paired.read.reset();
  const first = clock;
  assert.deepEqual([snapshot.compactedAt, snapshot.depth], [first, undefined]);
  paired.owner.depth.updatedAt = clock += 1000;
  assert.equal((await paired.read.reset()).depth, undefined);
  paired.owner.depth = { usedTokens:9000, maxTokens:100_000, updatedAt:clock };
  assert.equal((await paired.read.reset()).depth.usedTokens, 9000);
  // T3 can report the same reset late, or first. A later one of its own counts.
  paired.owner = { compactedAt:first + 1500 };
  assert.equal(await paired.own(), first);
  // A /compact sent straight after the automatic reset is another one.
  append('parent', asks(++step, clock, '/compact'), resets(++step, clock));
  paired.owner = { compactedAt:first + 2500 };
  assert.equal(await paired.own(), first + 2500);
  paired.owner = { compactedAt:clock += 60_000 };
  assert.equal(await paired.own(), clock);
  append('parent', answers(++step, clock), resets(++step, clock));
  const native = clock;
  clock += 2000;
  assert.equal(await paired.own(), native);

  // A worker rereads only its own file, and its next real count starts a cycle.
  const reading = projection => reminderObservation({ projection, threadId:'child', projectId:'project', parentThreadId:'parent', cwd, now:clock });
  assert.equal((await paired.work()).compactedAt, 0);
  reset('child');
  assert.equal(await paired.own(), native, 'a worker reset is not the owner\'s');
  assert.equal(reading(await paired.work()).waiting, true);
  clock += 1000;
  assert.equal(reading(await paired.work()).waiting, true, 'the old count again');
  paired.worker = id => worker(id, 3000);
  const fresh = reading(await paired.work());
  assert.deepEqual([fresh.tokens, fresh.compactedAt], [3000, clock - 1000]);
  reset('child');
  const next = { ...assigned, id:'second', nodeId:'next' };
  assert.equal((await paired.work('child', next)).compactedAt, 0, 'ignore activity between assignments');
  reset('child');
  assert.equal((await paired.work('child', next)).compactedAt, clock);

  // Nothing else opens a transcript. Each case has a reset waiting in a file it must not read.
  const quiet = async (name, change, read = p => p.work()) => {
    const p = await pair(name === 'another provider' ? 'codex' : undefined);
    await p.own(); await p.work();
    change(p);
    for (let i = 0; i < 2; i++) {
      for (const id of Object.keys(names)) reset(id);
      assert.equal((await read(p)).compactedAt, 0, name);
    }
  };
  const altered = change => p => { p.worker = id => { const w = worker(id, 9000); change(w); return w; }; };
  await quiet('another provider', () => {});
  await quiet('another provider', () => {}, p => p.read());
  await quiet('a lost track', p => { p.live = false; }, p => p.read());
  await quiet('a lost track', p => { p.live = false; });
  await quiet('a changed chat', p => { p.owner = { providerSessions:[] }; }, p => p.read());
  await quiet('another parent', altered(w => { w.thread.lineage.parentThreadId = 'someone'; }));
  await quiet('a finished worker', altered(w => { w.runs[0].status = 'completed'; }));
  await quiet('a chat nobody assigned', altered(w => { w.thread.creationSource = 'web'; }));
  await quiet('a path in place of an id', altered(w => { w.providerThreads[0].nativeThreadRef.nativeId = w.attempts[0].nativeThreadId = 'x/../' + names.child; }));
});
