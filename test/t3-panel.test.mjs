import test from 'node:test';
import assert from 'node:assert/strict';
import { describeDecisions, textQuestion } from '../integration/t3/panel.mjs';
import { createDriftRead, localFiles } from '../integration/t3/drift.mjs';
import { profileAdd, profileDefine, profileRule, resolveSession } from '../server/verbs/profiles.mjs';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dropTempDir, tempDir } from './helpers/sandbox.mjs';
import { runVerb } from '../server/verbs/index.mjs';
import { freshBoard } from './helpers/board-db.mjs';

const view = {
  id: 'TR-1', key: 'aa000001', readySet: [],
  tasks: [{ id: 'T-1', key: 'bb000001', ready: false, waitsOn: ['after Q1'], word: { is: 'waiting', on: ['after Q1'] } }],
};
const look = {
  id: 'Q1', key: 'cc000001', status: 'open', track: view.id, version: 1, blocking: false, name: 'Focus',
  kind: 'look', ask: 'Is focus visible?', shape: { where: 'Map', try: [{ do: 'Press Tab', expect: 'A visible ring' }] },
};

test('complex questions keep private prose, paths, identifiers and unsupported board semantics out of the preview', () => {
  const queue = [look, { key: 'dd000001' }];
  const project = patch => describeDecisions(view, [{ ...look, ...patch }], queue);
  const [safe] = project({ project: 'Private project', refs: ['private'], pc: 'Laptop', evidence: 'Do not render',
    options: [{ type: 'a', option: 'Private button' }], subscribers: ['another session'] });
  assert.match(safe.revisionTag, /^[a-f0-9]{64}$/);
  assert.deepEqual(safe, { id: 'Q1', gates: [], kind: 'look', revisionTag: safe.revisionTag, detail: {
    ask: look.ask, where: 'Map', steps: [{ text: 'Press Tab', note: 'A visible ring' }],
  } });
  assert.deepEqual(textQuestion(look), { id: look.id, name: look.name, blocking: false });
  for (const value of ['C:/private', '/tmp/notes', 'https://example.invalid', 'Bearer secret', 'token=private',
    '\u202eHidden', 'tabs\tand spaces', 'x'.repeat(513), 'f'.repeat(64), view.key, 'taskbb000001',
    'refCC000001', 'other dd000001']) {
    assert.deepEqual(project({ ask: value + '?' }), []);
    assert.deepEqual(project({ shape: { ...look.shape, checked: ['Safe', value] } }), []);
    assert.deepEqual(project({ shape: { ...look.shape, try: [{ do: 'Inspect', expect: value }] } }), []);
  }
  for (const patch of [
    { track: 'TR-2' }, { status: 'snoozed' }, { kind: 'unknown' }, { name: 'Private /tmp/path' },
    { key: view.tasks[0].key }, { reversal: 'Previous decision' }, { reverses: ['Q3'] }, { revisits: ['Q7'] },
    { goOption: 'a' }, { shape: { ...look.shape, board: ['Additional rules'] } }, { shape: { ...look.shape, try: [] } },
    { shape: { ...look.shape, checked: Array(7).fill('Check') } },
    { shape: { ...look.shape, try: [{ do: 'Press Tab', ticket: 'hidden' }] } },
    { shape: { ...look.shape, try: Array(10).fill({ do: 'x'.repeat(240), expect: 'y'.repeat(240) }) } },
    { kind: 'go', shape: { runs: [{ step: 'Save', oneWay: 'false' }] } },
    { kind: 'general', shape: { why: 'Check the layout', steps: ['Good', 'secret=unsafe'] } },
  ]) assert.deepEqual(project(patch), []);
});

test('a decision revision tag binds only local record identities and a positive version', () => {
  const tag = (row = {}, track = {}) =>
    describeDecisions({ ...view, ...track }, [{ ...look, ...row }])[0]?.revisionTag;
  const first = tag();
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(tag({ name: 'Renamed', id: 'Q12', evidence: 'Private note' }, { leaseSeq: 100 }), first);
  for (const changed of [tag({ version: 2 }), tag({ key: 'dd000001' }), tag({}, { key: 'aa000002' })]) {
    assert.match(changed, /^[a-f0-9]{64}$/);
    assert.notEqual(changed, first);
  }
  for (const version of [null, undefined, 0, -1, 1.5, '1', Number.MAX_SAFE_INTEGER + 1])
    assert.equal(tag({ version }), undefined);
  assert.equal(tag({ key: view.key }), undefined);
  assert.equal(tag({ key: 'invalid' }), undefined);
  assert.equal(tag({}, { key: 'invalid' }), undefined);
  assert.equal(tag({ gates: ['T-1'], ask: 'Bearer private?' }), undefined);
  assert.equal(tag({ gates: ['T-1'], kind: 'choice' }), undefined);
});

test('only exact current gates create links and a private preview never weakens an otherwise proven wait', () => {
  const gated = { ...look, gates: ['T-1'] };
  const gateOnly = [{ id: 'Q1', kind: 'look', gates: ['T-1'] }];
  assert.deepEqual(describeDecisions(view, [{ ...gated, ask: 'Bearer private?' }]), gateOnly);
  assert.deepEqual(describeDecisions(view, [{ ...gated, kind: 'choice' }]), [{ ...gateOnly[0], kind: 'choice' }]);
  for (const gates of [['T-1', 'T-1'], ['T-1', 'T-9'], ['T-1 on TR-2'], ['T-01'], [1], Array(1), 'T-1', null])
    assert.deepEqual(describeDecisions(view, [{ ...gated, gates }]), []);
  for (const change of [
    v => v.tasks[0].ready = true, v => v.readySet.push(v.tasks[0]),
    v => v.tasks.push(v.tasks[0]), v => v.tasks[0].word.on = ['after Q10'],
    v => v.tasks[0].waitsOn = ['after Q1', 'after Q1'], v => v.tasks[0].waitsOn = [],
    v => v.tasks[0].word.on.unshift(...Array(8).fill('later')), v => v.tasks[0].key = 'unknown',
  ]) {
    const changed = structuredClone(view);
    change(changed);
    assert.deepEqual(describeDecisions(changed, [gated]), []);
  }
});

test('the drift line reaches the owner as counts only, follows doctor.drift and rereads only what moved', async t => {
  const dir = tempDir('askerdo-t3-');
  t.after(() => dropTempDir(dir));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', ...args], { cwd: dir, windowsHide: true, stdio: 'ignore' });
  git('init', '-b', 'main');
  mkdirSync(join(dir, 'docs'));
  writeFileSync(join(dir, 'docs/old-plan.md'), 'plan');
  git('add', '.');
  git('commit', '-m', 'plan');
  rmSync(join(dir, 'docs/old-plan.md'));
  git('commit', '-am', 'drop');
  // A gone file and a path git never held: only the gone one is drift, as on Claude.
  writeFileSync(join(dir, 'CLAUDE.md'), 'Read docs/old-plan.md first. Phones keep notes in files/inbox.md.');
  const db = freshBoard();
  const actor = { by: 'cli', now: () => new Date(2026, 11, 18, 10, 0, 0) };
  profileDefine(db, { name: 'lab', set: ['tests.policy=standard'] }, actor);
  profileRule(db, { name: 'lab', op: 'add', slug: 'private-plan', text: 'Keep docs/old-plan.md current and...' }, actor);
  profileAdd(db, { record: dir, name: 'lab' }, actor);
  let reads = 0;
  const read = createDriftRead({ fs: { ...localFiles, read: file => { reads++; return localFiles.read(file); } } });
  const eff = () => resolveSession(db, { cwd: dir });
  const counts = await read(dir, eff());
  assert.deepEqual(counts, { missing: 1, long: 1 });
  const seen = reads;
  assert.deepEqual(await read(dir, eff()), counts);
  assert.equal(reads, seen, 'an unchanged project is not read again');
  writeFileSync(join(dir, 'docs/old-plan.md'), 'back');
  assert.deepEqual(await read(dir, eff()), { missing: 0, long: 1 });
  rmSync(join(dir, 'docs/old-plan.md'));
  assert.deepEqual(await read(dir, eff()), counts, 'deleting a repaired file is visible without editing the rule');
  // Edits during a slow lookup must not multiply the number of Git children.
  const held = Promise.withResolvers(), started = Promise.withResolvers();
  let active = 0, peak = 0;
  const slow = createDriftRead({ fs: { ...localFiles, async deleted(_, path) {
    peak = Math.max(peak, ++active);
    started.resolve();
    await held.promise;
    active--;
    return path === 'docs/old-plan.md';
  } } });
  const first = slow(dir, eff());
  await started.promise;
  writeFileSync(join(dir, 'CLAUDE.md'), 'See docs/old-plan.md and docs/other.md.');
  const next = slow(dir, eff());
  held.resolve();
  await first;
  assert.deepEqual(await next, counts);
  assert.equal(peak, 2);
  profileDefine(db, { name: 'quiet', set: ['doctor.drift=off'] }, actor);
  profileAdd(db, { record: dir, name: 'quiet' }, actor);
  assert.equal(await read(dir, eff()), undefined);
});
