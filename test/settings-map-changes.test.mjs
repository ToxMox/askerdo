/* The settings map's model and its changes: each row reads as the settings verb resolves the
   same route, a preview writes nothing, a press lands at the place it names, and its impact
   names every place the change actually moves, including places a shared profile reaches. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshBoard } from './helpers/board-db.mjs';
import { putRecord } from '../server/records.mjs';
import { UsageError } from '../server/verbs/labels.mjs';
import { effective, loadProfiles, profileAdd, profileDefine, settings, sharedProjectRecord } from '../server/verbs/profiles.mjs';
import { valuesOf } from '../server/verbs/profile-rules.mjs';
import { mapGraph } from '../server/web/map-graph.mjs';
import { mapChange, mapModel } from '../server/web/map-settings.mjs';

const AT = '2026-12-01T10:00:00-05:00';
const APP = 'github.com/example/app';
const LIB = 'github.com/example/lib';
const SOLO = 'D:/work/solo';
const DEVICE = 'pc-test';

/* A remote project with a checkout, a remote-only project, a folder project; one workstream in
   two projects; a task that overrides; a task on that track naming another workstream. */
function board() {
  const db = freshBoard();
  const rec = (key, kind, fields) => putRecord(db, { key, kind, slug: 'x', fields: { key, status: 'open', created: AT, updated: AT, ...fields }, body: '' });
  rec('ws000001', 'workstream', { id: 'WS-1', name: 'Shared', projectRepos: [APP, LIB] });
  rec('ws000002', 'workstream', { id: 'WS-2', name: 'Solo', projects: [SOLO] });
  rec('ws000003', 'workstream', { id: 'WS-3', name: 'Library', projectRepos: [LIB] });
  rec('tr000001', 'track', { id: 'TR-1', name: 'Line', workstream: 'ws000001' });
  rec('tt000001', 'task', { id: 'T-1', name: 'Overrides', workstream: 'ws000001' });
  rec('tt000002', 'task', { id: 'T-2', name: 'Elsewhere', workstream: 'ws000002' });
  rec('tt000003', 'task', { id: 'T-3', name: 'Loose', workstream: 'ws000001' });
  db.prepare('INSERT INTO track_items (track, task, position) VALUES (?, ?, ?)').run('tr000001', 'tt000001', 1);
  db.prepare('INSERT INTO track_items (track, task, position) VALUES (?, ?, ?)').run('tr000001', 'tt000002', 2);
  profileDefine(db, { name: 'team', set: ['tests.policy=thorough'] }, 'user');
  profileDefine(db, { name: 'mine', set: ['tests.policy=off'] }, 'user');
  profileDefine(db, { name: 'base', set: ['review.depth=full'] }, 'user');
  profileAdd(db, { record: 'ws000001', name: 'team' }, 'user');
  profileAdd(db, { record: 'ws000002', name: 'team' }, 'user');
  profileAdd(db, { record: 'tt000001', name: 'mine' }, 'user');
  profileAdd(db, { record: 'C:/repos/app', name: 'base', repo: APP }, 'user');
  return db;
}

const snap = (db) => JSON.stringify(['records', 'meta', 'labels', 'activity', 'history', 'track_items']
  .map((t) => db.prepare('SELECT * FROM ' + t).all().map((r) => JSON.stringify(r)).sort()));
const idOf = (db, kind, name) => mapModel(db).nodes.find((n) => n.kind === kind && n.name === name).id;
const row = (model, key) => model.rows.find((r) => r.key === key);

/* Every route to a node the settings verb can name, as [project id, verb rows]: a checkout by
   its folder and remote, as a session there reads it; a remote-only project only where it is
   the record's own first project. */
function verbRoutes(db, id) {
  const model = mapModel(db, { focus: id });
  const graph = new Map(mapGraph(db, loadProfiles(db)).map((n) => [n.id, n]));
  const node = graph.get(id);
  const rows = (r) => r.rows;
  if (node.kind === 'default') return [['', rows(settings(db, {}))]];
  if (node.kind === 'project') return [[id, rows(settings(db, { record: node.record || sharedProjectRecord(node.repo), repo: node.repo }))]];
  if (!model.projects.length) return [['', rows(settings(db, { record: node.record }))]];
  const out = [];
  for (const pid of model.projects) {
    const p = graph.get(pid);
    if (p.record) { out.push([pid, rows(settings(db, { record: node.record, project: p.record, repo: p.repo }))]); continue; }
    const plain = settings(db, { record: node.record });
    if (plain.chain.find((c) => c.level === 'project')?.key === p.repo) out.push([pid, plain.rows]);
  }
  return out;
}

/* Each node's verb value per route, to compare against a change's impact. */
function verbValues(db, key) {
  const out = new Map();
  for (const n of mapModel(db).nodes) {
    out.set(n.id, new Map(verbRoutes(db, n.id).map(([pid, rows]) => [pid, JSON.stringify(rows.find((r) => r.key === key).value)])));
  }
  return out;
}
const moved = (before, after) => [...before.keys()].filter((id) => [...before.get(id)].some(([p, v]) => after.get(id).get(p) !== v)).sort();

function press(db, form, save = false) {
  return mapChange(db, { revision: mapModel(db, { focus: form.focus, project: form.project }).revision, ...form }, DEVICE, save);
}
/* preview, then save the same form with its confirmation */
function apply(db, form) {
  const revision = mapModel(db, { focus: form.focus, project: form.project }).revision;
  const preview = mapChange(db, { ...form, revision }, DEVICE);
  return { preview, saved: mapChange(db, { ...form, revision, confirmation: preview.confirmation }, DEVICE, true) };
}

test('a change lands at the place pressed, and its impact names exactly the places it moves', () => {
  const db = board();
  const app = idOf(db, 'project', 'app');
  const lib = idOf(db, 'project', 'lib');
  const check = (form, key) => {
    const was = verbValues(db, key);
    const { preview, saved } = apply(db, { ...form, key });
    assert.deepEqual(saved, preview);
    const affected = preview.affected.map((x) => x.id).sort();
    /* every place the verb sees move is named */
    const seen = moved(was, verbValues(db, key));
    for (const id of seen) assert.ok(affected.includes(id), id + ' moved but the impact does not name it');
    return { preview, affected, seen };
  };

  /* a task override survives a track change, counted as an exception, not affected */
  let r = check({ focus: 'TR-1', op: 'set', value: 'few' }, 'tests.policy');
  assert.deepEqual(r.affected, ['T-2', 'TR-1']);
  assert.equal(r.preview.exceptions, 1);
  assert.deepEqual(r.seen, ['T-2', 'TR-1']);
  assert.deepEqual(db.prepare("SELECT json_extract(fields,'$.profiles') AS p FROM records WHERE key = 'tr000001'").get().p, '["settings-tr-1"]');
  assert.equal(settings(db, { record: 'tt000001' }).rows.find((x) => x.key === 'tests.policy').value, 'off');

  /* reset at the place that sets it exposes the wider value; elsewhere it is refused */
  assert.throws(() => press(db, { focus: 'T-2', key: 'tests.policy', op: 'unset' }), /inherited/);
  r = check({ focus: 'TR-1', op: 'unset' }, 'tests.policy');
  assert.deepEqual(r.affected, ['T-2', 'TR-1']);
  assert.equal(r.preview.after, 'thorough');
  assert.equal(loadProfiles(db).profiles['settings-tr-1'], undefined);

  /* a remote-only project holds by its remote, with no folder invented */
  r = check({ focus: lib, op: 'set', value: 'off' }, 'review.depth');
  const subs = loadProfiles(db).subscriptions;
  assert.deepEqual(subs['repo:' + LIB].add, ['settings-lib']);
  assert.deepEqual(subs['repo:' + LIB].dirs, []);
  assert.ok(r.affected.includes('WS-3') && r.affected.includes(lib));
  /* WS-1 moves only on its route through lib, and still reads app's value through app */
  assert.equal(row(mapModel(db, { focus: 'WS-1', project: lib }), 'review.depth').value, 'off');
  assert.equal(row(mapModel(db, { focus: 'WS-1', project: app }), 'review.depth').value, 'full');
  assert.equal(r.preview.affected.find((x) => x.id === 'WS-1').outside, false);
  r = check({ focus: lib, op: 'unset' }, 'review.depth');
  assert.equal(loadProfiles(db).subscriptions['repo:' + LIB], undefined);

  /* the checkout's project keeps its folder on the remote's entry */
  r = check({ focus: app, op: 'set', value: 'off' }, 'review.depth');
  assert.deepEqual(loadProfiles(db).subscriptions['repo:' + APP].dirs, ['C:/repos/app']);
  assert.ok(!r.affected.includes('WS-3'));

  /* Everywhere reaches what nothing narrower sets */
  r = check({ focus: 'default', op: 'set', value: 'few' }, 'tests.policy');
  assert.ok(r.affected.includes('WS-3') && !r.affected.includes('WS-1'));
  assert.equal('limits' in r.preview, false);

  /* a lower limit set alone pushes the inherited upper one, whose stored value and source stay */
  for (const [low, upper, value, stored, forced] of [
    ['main.window', 'main.wrap', '55', 40, 56],
    ['agent.soft', 'agent.hard', '500k', 450000, 501000],
  ]) {
    const at = () => row(mapModel(db, { focus: 'TR-1' }), upper);
    const inForce = () => valuesOf(effective(db, { record: 'TR-1' }))[upper];
    assert.equal('adjusted' in at(), false);
    r = check({ focus: 'TR-1', op: 'set', value }, low);
    assert.deepEqual(r.affected, ['T-1', 'T-2', 'TR-1']);
    assert.deepEqual(r.preview.limits, [{ key: upper, before: stored, after: forced, by: low }]);
    assert.deepEqual([at().value, at().source, at().adjusted], [stored, null, { value: forced, by: low }]);
    assert.equal(inForce(), forced);
    r = check({ focus: 'TR-1', op: 'unset' }, low);
    assert.deepEqual(r.preview.limits, [{ key: upper, before: forced, after: stored, by: null }]);
    assert.equal('adjusted' in at(), false);
    assert.equal(inForce(), stored);
  }

  /* an upper limit raised below the one in force still reads as forced; a wrap line at 99 clears every window */
  apply(db, { focus: 'TR-1', key: 'main.window', op: 'set', value: '55' });
  r = check({ focus: 'WS-1', op: 'set', value: '45' }, 'main.wrap');
  assert.equal('limits' in r.preview, false, 'the workstream itself is not adjusted');
  const task = press(db, { focus: 'T-2', key: 'main.wrap', op: 'set', value: '50' });
  assert.deepEqual([task.after, task.limits], [50, [{ key: 'main.wrap', before: 56, after: 56, by: 'main.window' }]]);
  apply(db, { focus: 'default', key: 'main.wrap', op: 'set', value: '99' });
  apply(db, { focus: 'WS-2', key: 'main.window', op: 'set', value: '98' });
  assert.equal('adjusted' in row(mapModel(db, { focus: 'WS-2' }), 'main.wrap'), false);
});

test('a save refuses a preview made stale by a changed assignment, connection or form', () => {
  const db = board();
  const form = { focus: 'TR-1', key: 'tests.policy', op: 'set', value: 'few' };
  const stale = (mutate, change = {}, device = DEVICE) => {
    const revision = mapModel(db, { focus: 'TR-1' }).revision;
    const { confirmation } = mapChange(db, { ...form, revision }, DEVICE);
    mutate();
    const before = snap(db);
    assert.throws(() => mapChange(db, { ...form, revision, confirmation, ...change }, device, true), /changed/);
    assert.equal(snap(db), before);
  };
  /* a profile assigned elsewhere after the preview */
  stale(() => profileAdd(db, { record: 'tt000003', name: 'mine' }, 'user'));
  /* a task moved onto the track after the preview */
  stale(() => db.prepare('INSERT INTO track_items (track, task, position) VALUES (?, ?, ?)').run('tr000001', 'tt000003', 3));
  /* a profile's value edited after the preview */
  stale(() => profileDefine(db, { name: 'team', set: ['tests.policy=few'] }, 'user'));
  /* the confirmation names another value, another route, another PC, or none */
  stale(() => {}, { value: 'off' });
  stale(() => {}, { project: idOf(db, 'project', 'lib') });
  stale(() => {}, {}, 'pc-other');
  stale(() => {}, { confirmation: undefined });
  /* a revision from before the board changed is refused at preview too */
  const old = mapModel(db, { focus: 'TR-1' }).revision;
  profileAdd(db, { record: 'tt000003', name: 'base' }, 'user');
  assert.throws(() => mapChange(db, { ...form, revision: old }, DEVICE), /changed/);
});

test('malformed map reads and presses are refused and write nothing', () => {
  const db = board();
  const lib = idOf(db, 'project', 'lib');
  const revision = mapModel(db).revision;
  const before = snap(db);
  const good = { focus: 'TR-1', key: 'tests.policy', op: 'set', value: 'few', revision };
  for (const [form, device] of [
    [good, ''],
    [{ ...good, focus: '' }],
    [{ ...good, focus: 'TR-99' }],
    [{ ...good, focus: 'TR-1', project: lib + 'x' }],
    [{ ...good, focus: 'WS-3', project: idOf(db, 'project', 'app') }],
    [{ ...good, key: 'nope' }],
    [{ ...good, key: '__proto__' }],
    [{ ...good, key: 'rules.add' }],
    [{ ...good, key: 'contract.dlg', value: 'free' }],
    [{ ...good, key: 'placement.times', value: '["15"]' }],
    [{ ...good, key: 'queue', value: 'hub' }],
    [{ ...good, op: 'delete' }],
    [{ ...good, value: 5 }],
    [{ ...good, value: undefined }],
    [{ ...good, value: 'bogus' }],
    [{ ...good, key: 'main.window', value: '99' }],
    [{ ...good, revision: '' }],
  ]) {
    assert.throws(() => mapChange(db, form, device ?? DEVICE), UsageError, JSON.stringify(form));
    assert.throws(() => mapChange(db, { ...form, confirmation: 'x' }, device ?? DEVICE, true), UsageError, JSON.stringify(form));
  }
  assert.equal(snap(db), before);
  assert.throws(() => mapModel(db, { focus: 'TR-99' }), UsageError);
  assert.throws(() => mapModel(db, { focus: 'WS-3', project: idOf(db, 'project', 'app') }), UsageError);
});
