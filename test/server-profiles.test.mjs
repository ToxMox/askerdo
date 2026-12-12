/* Profiles and the rules in force on the board server: narrowest
 * wins with a track between the workstream and the task, a work record holding its own in
 * today's key order, the clash refusal, remove and drop, and the guard shortcut
 * on a project held by its remote. Stands in for the matching cases of
 * test/profiles.test.mjs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshBoard } from './helpers/board-db.mjs';
import { putRecord, stampNow } from '../server/records.mjs';
import { profileKey } from '../server/import.mjs';
import { frontText } from '../server/frontmatter.mjs';
import { resolveRecord as recordByLabel } from '../server/verbs/labels.mjs';
import { rulesBlock } from '../server/verbs/profile-rules.mjs';
import { agentsBlockFor } from '../server/rules-block.mjs';
import * as pf from '../server/verbs/profiles.mjs';
import { inTodaysOrder } from './helpers/old-store.mjs';
import { settingsWrite } from '../server/web/settings.mjs';

const APP = 'C:/repos/app';
const actor = { by: 'cli', now: () => new Date(2026, 9, 20, 10, 0, 0) };
const K = { ws: 'ws000001', t: 'tt000001', t2: 'tt000002', tr: 'tr000001' };
const AT = '2026-10-20T10:00:00-04:00';

/* WS-1 (project APP) > TR-1 > T-1; TR-1 was the plan P-1 before tracks, so P-1 still names it */
function tree() {
  const db = freshBoard();
  const rec = (key, kind, fields) => putRecord(db, { key, kind, slug: 'x', fields: { key, ...fields }, body: '' });
  rec(K.ws, 'workstream', { id: 'WS-1', name: 'ws', status: 'open', projects: [APP], created: AT, updated: AT });
  rec(K.t, 'task', { id: 'T-1', name: 'task', workstream: K.ws, status: 'in_progress', created: AT, updated: AT, subscribers: ['sess-9'] });
  rec(K.t2, 'task', { id: 'T-2', name: 'next', workstream: K.ws, status: 'open', created: AT, updated: AT });
  db.prepare("INSERT INTO runs (id, worker, session, started, heard) VALUES (1, 'session', 'sess-9', ?, ?)").run(AT, AT);
  db.prepare('INSERT INTO run_tasks (run, task) VALUES (1, ?)').run(K.t2);
  rec(K.tr, 'track', { id: 'TR-1', name: 'tr', workstream: K.ws, status: 'open', created: AT, updated: AT,
    labelHistory: ['P-1 2026-10-01 2026-10-20', 'TR-1 2026-10-20'] });
  db.prepare('INSERT INTO track_items (track, task, position) VALUES (?, ?, 1)').run(K.tr, K.t);
  return db;
}

const val = (eff, k) => eff.settings[k].value;
const from = (eff, k) => (eff.settings[k].profile ? eff.settings[k].profile + ' on ' + eff.settings[k].record : 'built-in');
const eff = (db, record, more) => pf.effective(db, { record, ...more });

test('resolution: built-in < default < project < workstream < track < task, the narrowest that sets it wins', () => {
  const db = tree();
  assert.deepEqual(eff(db, 'T-1').chain.map((c) => c.key), ['default', APP, 'WS-1', 'TR-1', 'T-1']);
  assert.deepEqual([val(eff(db, 'T-1'), 'agent.on'), from(eff(db, 'T-1'), 'agent.soft')], [false, 'built-in'], 'D20: off by default');
  const steps = [['default', 'agent.soft=100k'], [APP, 'agent.soft=110k'], ['WS-1', 'agent.soft=120k'],
    ['TR-1', 'agent.soft=130k'], ['T-1', 'agent.soft=140k']];
  for (const [i, [record, set]] of steps.entries()) {
    pf.profileDefine(db, { name: 'p' + i, set: [set] }, actor);
    pf.profileAdd(db, { record, name: 'p' + i }, actor);
    assert.equal(from(eff(db, 'T-1'), 'agent.soft'), 'p' + i + ' on ' + record, record);
  }
  assert.deepEqual(eff(db, 'TR-1').chain.map((c) => c.level), ['default', 'project', 'workstream', 'track']);
  assert.deepEqual(eff(db, 'T-1').chain.map((c) => c.level), ['default', 'project', 'workstream', 'track', 'task'],
    'a task resolved alone, as a dispatched agent resolves, has its track between the workstream and the task');
  assert.equal(val(eff(db, 'TR-1'), 'agent.soft'), 130000, 'each record sees its own chain, never a narrower one');
  assert.deepEqual(eff(db, 'WS-1', { project: 'C:/other' }).chain.map((c) => c.key), ['default', 'C:/other', 'WS-1']);
  assert.equal(from(eff(db, K.ws), 'agent.soft'), 'p2 on WS-1', 'a key is a record word too');

  /* the record holds its own, in today's key order, so the export keeps its bytes */
  const ws = recordByLabel(db, 'WS-1');
  /* the actor's local wall clock with this runner's own offset, so any zone passes */
  assert.deepEqual([ws.fields.profiles, ws.fields.updated], [['p2'], stampNow(actor.now())]);
  assert.match(ws.fields.updated, /^2026-10-20T10:00:00[+-]\d\d:\d\d$/);
  assert.ok(inTodaysOrder('workstream', Object.keys(ws.fields)), frontText(ws.fields));

  /* rules resolve the same way and their lines add up by slug, each saying where it came from */
  pf.profileDefine(db, { name: 'lean', set: ['tests.policy=standard'] }, actor);
  pf.profileRule(db, { name: 'lean', op: 'add', slug: 'unity-tests', text: 'Unity tests run in the editor only.' }, actor);
  pf.profileAdd(db, { record: 'WS-1', name: 'lean' }, actor);
  pf.profileDefine(db, { name: 'none', set: ['tests.policy=off'] }, actor);
  pf.profileRule(db, { name: 'none', op: 'drop', slug: 'lay-out-first' }, actor);
  pf.profileAdd(db, { record: 'T-1', name: 'none' }, actor);
  const rows = rulesBlock(eff(db, 'T-1')).rows;
  const source = (rule) => (rows.find((r) => r.rule === rule) || {}).source;
  assert.deepEqual([source('tests.policy'), source('unity-tests'), source('lay-out-first')], ['none on T-1', 'lean on WS-1', undefined]);
  /* the policy alone writes the testing lines; off writes no line on how to write tests, and the retired full-run key is refused by name */
  assert.deepEqual([source('tests.pinWording'), rulesBlock(eff(db, 'WS-1')).rows.some((r) => r.rule === 'tests.pinWording')], [undefined, true]);
  assert.throws(() => pf.profileDefine(db, { name: 'none', set: ['tests.fullRun=never'] }, actor), /retired.*tests\.policy/);
  /* a profile line under a built-in's slug takes its place, so no rule rides a session twice */
  pf.profileRule(db, { name: 'lean', op: 'add', slug: 'naming', text: 'Name things plainly.' }, actor);
  const named = rulesBlock(eff(db, 'T-1')).rows;
  assert.deepEqual([named.length, named.filter((r) => r.rule === 'naming').map((r) => r.source)], [rows.length, ['lean on WS-1']]);
  assert.equal(rulesBlock(eff(db, 'WS-1')).values['tests.policy'], 'standard');
  const size = rows.find((r) => r.rule === 'agent.soft');
  assert.ok(size && size.source !== 'built in' && size.text.includes(rulesBlock(eff(db, 'T-1')).values['agent.soft'] / 1000 + 'k'), 'Q100 100a: the lane size is the guard soft limit in force');
  /* a line for the session alone rides the session's block, never the one its agents get */
  pf.profileRule(db, { name: 'lean', op: 'add', slug: 'wave-note', text: 'Write the wave note at each wave boundary.', for: 'session' }, actor);
  const split = rulesBlock(eff(db, 'T-1'));
  assert.deepEqual([split.session.text.includes('wave note'), split.agents.text.includes('wave note'), split.text.includes('wave note'), split.agents.text.includes('Unity tests')],
    [true, false, false, true]);
  /* every agent's block, never the session's, tells it the rules win over its brief unless the brief cites the user's ruling */
  const rulesWin = /brief asks for something these rules forbid, follow the rules[^\n]*user's own ruling/;
  assert.deepEqual([rulesWin.test(split.agents.text), rulesWin.test(split.session.text)], [true, false]);
  /* a line for one role's agents rides neither plain block, only a dispatch playing that role */
  pf.profileRule(db, { name: 'lean', op: 'add', slug: 'audit-ground', text: 'Read every account record first.', for: 'agents:Audit' }, actor);
  assert.throws(() => pf.profileRule(db, { name: 'lean', op: 'add', slug: 'x', text: 'X.', for: 'session:audit' }, actor), /agents:<role>/);
  /* the board page's role field on its default audience (both) adds the line for that role's agents */
  settingsWrite(db, 'rule', { name: 'lean', op: 'add', slug: 'review-ground', text: 'Read the diff whole.', for: 'both', role: 'review' }, 'pc-1');
  const roled = rulesBlock(eff(db, 'T-1'));
  const has = (blk) => blk.text.includes('Read every account record');
  assert.deepEqual([has(roled.session), has(roled.agents), has(agentsBlockFor(roled, ['audit'])), has(agentsBlockFor(roled, ['review'])), agentsBlockFor(roled, ['review']).text.includes('Read the diff whole'), agentsBlockFor(roled, ['audit']).text.includes('Unity tests')],
    [false, false, true, false, true, true]);
  /* a line from a ruling changes only alongside a newer ruling, and its old words are kept */
  const ruling = (key, id, created) => putRecord(db, { key, kind: 'knowledge', slug: 'x', body: '', fields: { id, key, name: id, type: 'decision', status: 'active', created } });
  ruling('kk000001', 'K-1', AT);
  ruling('kk000002', 'K-2', '2026-10-20T11:00:00-04:00');
  pf.profileRule(db, { name: 'lean', op: 'add', slug: 'unity-tests', text: 'Unity tests run in the editor only.', from: 'K-2' }, actor);
  assert.throws(() => pf.profileRule(db, { name: 'lean', op: 'add', slug: 'unity-tests', text: 'Unity tests run anywhere.' }, actor), /came from K-2/);
  assert.throws(() => pf.profileRule(db, { name: 'lean', op: 'clear', slug: 'unity-tests', ruling: 'K-1' }, actor), /K-1 is not newer/);
  ruling('kk000003', 'K-3', '2026-10-20T12:00:00-04:00');
  const changed = pf.profileRule(db, { name: 'lean', op: 'add', slug: 'unity-tests', text: 'Unity tests run anywhere.', ruling: 'K-3' }, actor);
  assert.deepEqual({ ...db.prepare('SELECT old, new FROM history WHERE id = ?').get(changed.history) },
    { old: 'Unity tests run in the editor only.', new: 'Unity tests run anywhere.' });
  /* a replace sharing no words with the line is a likely wrong slug; its own session undoes it past the lock, another cannot */
  ruling('kk000004', 'K-4', '2026-10-20T13:00:00-04:00');
  const sa = { session: 'sess-a', now: actor.now };
  const wrong = { name: 'lean', op: 'add', slug: 'unity-tests', text: 'Confirm speaker output on real hardware.', ruling: 'K-4' };
  assert.throws(() => pf.profileRule(db, wrong, sa), /Unity tests run anywhere.*--replace/);
  const over = pf.profileRule(db, { ...wrong, replace: true }, sa);
  assert.equal(over.replaced, 'Unity tests run anywhere.');
  assert.throws(() => pf.profileRule(db, { name: 'lean', op: 'undo', history: over.history }, { session: 'sess-b', now: actor.now }), /another session/);
  pf.profileRule(db, { name: 'lean', op: 'undo', history: '#' + over.history }, sa);
  const line = (slug) => (pf.profileList(db).profiles.find((p) => p.profile === 'lean').settings['rules.add'] || []).find((l) => l.slug === slug);
  assert.deepEqual([line('unity-tests').text, line('unity-tests').from], ['Unity tests run anywhere.', 'kk000003'], 'the undo puts the line back with its ruling');
  const moved = pf.profileRule(db, { name: 'lean', op: 'rename', slug: 'unity-tests', to: 'unity-anywhere' }, sa);
  assert.deepEqual([line('unity-tests'), line('unity-anywhere').from], [undefined, 'kk000003'], 'a rename keeps the ruling');
  pf.profileRule(db, { name: 'lean', op: 'undo', history: moved.history[1] }, sa);
  assert.ok(line('unity-tests') && !line('unity-anywhere'), 'undoing a rename renames it back');

  /* a session's rules come from its track, else its task in hand over its in_progress claim */
  assert.equal(pf.rulesFor(db, { cwd: APP, session: 'sess-9' }).record, 'T-2');
  assert.equal(pf.rulesFor(db, { cwd: APP, track: 'TR-1', session: 'sess-9' }).settings['tests.policy'].value, 'standard', 'a session reads its track');
  assert.equal(rulesBlock(eff(db, 'T-1')).values['tests.policy'], 'off', 'an agent on T-1 reads its task');
  assert.equal(pf.resolveSession(db, { cwd: APP, track: 'TR-9' }).settings['agent.soft'].record, APP, 'an unknown track holds nothing');
  const verbs = db.prepare("SELECT verb FROM activity WHERE kind = 'profile'").all().map((r) => r.verb);
  assert.equal(verbs.filter((v) => v === 'profile-add').length, 7, 'every change is an activity row');
});

test('add refuses two profiles setting one value on one record; remove drops an inherited one below and refuses one never there', () => {
  const db = tree();
  pf.profileDefine(db, { name: 'deep-code', set: ['agent.soft=400k', 'agent.hard=500k'] }, actor);
  pf.profileDefine(db, { name: 'docs-depth', set: ['agent.soft=300k'] }, actor);
  pf.profileDefine(db, { name: 'orch', set: ['main.window=25'] }, actor);
  for (const [set, why] of [[['main.window=40', 'main.wrap=30'], /below main.wrap/], [['agent.soft=5'], /1k to 2000k/], [[], /would set nothing/]]) {
    assert.throws(() => pf.profileDefine(db, { name: 'x', set }, actor), why);
  }
  assert.throws(() => pf.profileDefine(db, { name: 'guard-on', set: ['agent.on=on'] }, actor), /built in/);
  assert.equal(pf.profileAdd(db, { record: 'WS-1', name: 'deep-code' }, actor).added, true);
  assert.equal(pf.profileAdd(db, { record: 'WS-1', name: 'deep-code' }, actor).added, false, 'twice is a no-op');
  assert.throws(() => pf.profileAdd(db, { record: 'WS-1', name: 'docs-depth' }, actor), /agent\.soft \(deep-code and docs-depth\)/);
  pf.profileAdd(db, { record: 'WS-1', name: 'orch' }, actor);
  assert.throws(() => pf.profileDefine(db, { name: 'orch', set: ['agent.hard=600k'] }, actor), /WS-1 holds orch/);
  assert.throws(() => pf.profileAdd(db, { record: 'T-9', name: 'orch' }, actor), /T-9/);
  assert.throws(() => pf.profileAdd(db, { record: 'K-1', name: 'orch' }, actor), /knowledge record/);
  assert.equal(pf.profileList(db).profiles.find((p) => p.profile === 'deep-code').records.join(), 'WS-1');

  assert.equal(pf.profileRemove(db, { record: 'P-1', name: 'deep-code' }, actor).how, 'dropped');
  assert.equal(from(eff(db, 'T-1'), 'agent.soft'), 'built-in', 'a drop at the old plan id lands on its track and reaches its task');
  assert.equal(from(eff(db, 'WS-1'), 'agent.soft'), 'deep-code on WS-1', 'the workstream keeps it');
  assert.equal(pf.profileRemove(db, { record: 'P-1', name: 'deep-code' }, actor).how, 'already dropped');
  pf.profileAdd(db, { record: 'P-1', name: 'deep-code' }, actor);
  assert.equal(from(eff(db, 'T-1'), 'agent.soft'), 'deep-code on TR-1', 'adding it back clears the drop');
  assert.equal(pf.profileRemove(db, { record: 'P-1', name: 'deep-code' }, actor).how, 'removed');
  assert.equal(pf.profileRemove(db, { record: 'WS-1', name: 'deep-code' }, actor).how, 'removed');
  assert.throws(() => pf.profileRemove(db, { record: 'T-1', name: 'deep-code' }, actor), /neither holds nor inherits/);
  assert.equal(recordByLabel(db, 'P-1').fields.profileDrops, undefined, 'an empty holding leaves no line');

  /* delete: refused while a record holds it, naming the record; built-in refused; then gone from the list */
  pf.profileAdd(db, { record: 'T-1', name: 'orch' }, actor);
  assert.throws(() => pf.profileDelete(db, { name: 'orch' }, actor), (e) => /refused/.test(e.message) && /WS-1/.test(e.message) && /T-1/.test(e.message));
  assert.throws(() => pf.profileDelete(db, { name: 'guard-on' }, actor), /built in/);
  pf.profileRemove(db, { record: 'WS-1', name: 'orch' }, actor);
  pf.profileRemove(db, { record: 'T-1', name: 'orch' }, actor);
  assert.equal(pf.profileDelete(db, { name: 'orch' }, actor).deleted, true);
  assert.equal(pf.profileList(db).profiles.some((p) => p.profile === 'orch'), false);
  assert.throws(() => pf.profileDelete(db, { name: 'orch' }, actor), /no profile named/);
});

test('the guard shortcut holds a project by its remote, so every checkout of it and every machine sees it', () => {
  const db = tree();
  const REPO = 'github.com/example/app';
  let r = pf.profileGuard(db, { project: 'C:\\repos\\app\\', repo: REPO, want: 'on' }, actor);
  assert.deepEqual([r.steps, val(r.effective, 'agent.on')], [['added guard-on'], true]);
  assert.deepEqual(pf.loadProfiles(db).subscriptions['repo:' + REPO], { add: ['guard-on'], drop: [], dirs: [APP] });
  assert.equal(from(eff(db, 'C:/repos/app-b', { repo: REPO }), 'agent.on'), 'guard-on on C:/repos/app-b', 'another checkout of the remote');
  assert.equal(val(eff(db, 'TR-1'), 'agent.on'), true, 'a record whose workstream names the dir finds the remote by it');
  r = pf.profileGuard(db, { project: 'c:/repos/app', want: 'off' }, actor);
  assert.deepEqual([r.steps, val(r.effective, 'agent.on')], [['removed guard-on'], false]);
  pf.profileAdd(db, { record: 'default', name: 'guard-on' }, actor);
  r = pf.profileGuard(db, { project: APP, repo: REPO, want: 'off' }, actor);
  assert.deepEqual([r.steps, from(r.effective, 'agent.on')], [['added guard-off'], 'guard-off on ' + APP]);
  r = pf.profileGuard(db, { project: APP, repo: REPO, want: 'on' }, actor);
  assert.deepEqual([r.steps, from(r.effective, 'agent.on')], [['removed guard-off'], 'guard-on on default']);
  assert.throws(() => pf.profileGuard(db, { project: APP, want: 'maybe' }, actor), /on or off/);
});

test('the settings rows name the layer and profile behind each value, and a write lands where the value comes from', () => {
  const db = tree();
  pf.settingsSet(db, { key: 'main.window', value: 20 }, actor);
  pf.settingsSet(db, { key: 'agent.soft', value: '300k', at: 'workstream', record: 'WS-1' }, actor);
  pf.settingsSet(db, { key: 'main.window', value: 25, at: 'track', record: 'TR-1' }, actor);
  const row = (record, key) => {
    const r = pf.settings(db, { record }).rows.find((x) => x.key === key);
    return [r.value, r.layer, r.record, r.profile];
  };
  assert.deepEqual(row('TR-1', 'main.window'), [25, 'track', 'TR-1', 'settings-tr-1']);
  assert.deepEqual(row('TR-1', 'agent.soft'), [300000, 'workstream', 'WS-1', 'settings-ws-1']);
  assert.deepEqual(row('WS-1', 'main.window'), [20, 'default', 'default', 'personal'], 'a built-in value goes to the default profile');
  const again = pf.settingsSet(db, { key: 'main.window', value: 22, record: 'TR-1' }, actor);
  assert.deepEqual([again.profile, again.reaches.map((h) => h.record)], ['settings-tr-1', ['TR-1']], 'no --at: the profile that sets it now');
  assert.throws(() => pf.settingsSet(db, { key: 'contract.weather', value: false, at: 'track', record: 'TR-1' }, actor), /default only/);
  const line = pf.settings(db, { record: 'TR-1' }).rows.find((x) => x.key === 'rules.add' && x.slug === 'naming');
  assert.deepEqual([line.layer, line.editable], ['built-in', false], 'rule lines come as rows of their own');
  /* a row carries its own copy and sub-tab, its example at the value in force, and the records overriding it */
  const w = pf.settings(db, { record: 'WS-1' }).rows.find((x) => x.key === 'main.window');
  assert.equal(w.tab, 'sessions');
  assert.ok(w.label && w.line && w.changes && w.takes, 'the copy rides the row');
  assert.match(w.example.text, /\b20%/, 'the example is filled at the value in force');
  assert.deepEqual([w.changed, w.overridden], [true, [{ level: 'track', count: 1 }]], 'TR-1 sets it away from 20');
});

test('unset takes a value off its layer and the next layer down applies, dropping an emptied settings-record profile; a contract key goes back to built-in', () => {
  const db = tree();
  pf.settingsSet(db, { key: 'main.window', value: 20, at: 'default' }, actor);
  pf.settingsSet(db, { key: 'main.window', value: 25, at: 'track', record: 'TR-1' }, actor);
  pf.settingsSet(db, { key: 'contract.weather', value: false }, actor);
  const row = (key) => pf.settings(db, { record: 'TR-1' }).rows.find((x) => x.key === key);
  const u = pf.settingsUnset(db, { key: 'main.window', record: 'TR-1' }, actor);
  assert.deepEqual([u.profile, u.now.value, u.now.layer], ['settings-tr-1', 20, 'default'], 'no --at: off the layer that sets it now');
  assert.deepEqual([row('main.window').value, row('main.window').layer], [20, 'default']);
  /* the settings-tr-1 profile settings set made is empty now, so it is off TR-1 and gone; one the user made stays */
  const names = () => pf.profileList(db).profiles.map((x) => x.profile);
  assert.deepEqual([u.dropped, names().includes('settings-tr-1'), eff(db, 'TR-1').held.some((x) => x.profiles.includes('settings-tr-1'))], [true, false, false]);
  pf.profileDefine(db, { name: 'mine', set: ['agent.soft=300k'] }, actor);
  pf.profileAdd(db, { record: 'WS-1', name: 'mine' }, actor);
  pf.settingsUnset(db, { key: 'agent.soft', at: 'workstream', record: 'WS-1' }, actor);
  assert.ok(names().includes('mine'));
  /* a retired key an older board stored comes off by unset */
  putRecord(db, { key: profileKey('mine'), kind: 'profile', fields: { name: 'mine', profile: { ...pf.loadProfiles(db).profiles.mine, settings: { 'tests.fullRun': 'never' } } }, body: '' });
  pf.settingsUnset(db, { key: 'tests.fullRun', record: 'T-1' }, actor);
  assert.equal(pf.loadProfiles(db).profiles.mine.settings['tests.fullRun'], undefined);
  pf.settingsUnset(db, { key: 'main.window', at: 'default' }, actor);
  assert.deepEqual([row('main.window').value, row('main.window').layer], [30, 'built-in']);
  assert.throws(() => pf.settingsUnset(db, { key: 'main.window', at: 'track', record: 'TR-1' }, actor), /nothing to remove/i);
  pf.settingsUnset(db, { key: 'contract.weather' }, actor);
  assert.deepEqual([row('contract.weather').value, row('contract.weather').changed], [true, false]);
});

test('on a board with no profile on default, a rule line added and a built-in line dropped from the settings surfaces reach the rules in force; a clear may leave the profile empty', () => {
  const db = tree();
  const home = pf.settings(db, {}).home;
  const added = pf.settingsRule(db, { op: 'add', slug: 'plain-names', text: 'Name things plainly.' }, actor);
  pf.settingsRule(db, { op: 'drop', slug: 'naming' }, actor);
  const rules = () => rulesBlock(eff(db, 'TR-1')).rows.map((x) => x.rule);
  assert.deepEqual([added.profile, added.added, rules().includes('plain-names'), rules().includes('naming')], [home, true, true, false]);
  /* the settings read lists the dropped line, so the pane and the board page offer Bring back */
  assert.deepEqual(pf.settings(db, { record: 'TR-1' }).drops, ['naming']);
  pf.settingsRule(db, { op: 'clear', slug: 'plain-names' }, actor);
  pf.settingsRule(db, { op: 'clear', slug: 'naming' }, actor);
  assert.deepEqual(pf.settings(db, {}).drops, []);
  assert.ok(rules().includes('naming'), 'the last line cleared leaves the profile empty, and the built-in line is back');
});

test('an invalid setting is refused and nothing is written', () => {
  const db = tree();
  pf.settingsSet(db, { key: 'main.wrap', value: 30, at: 'default' }, actor);
  const before = JSON.stringify(pf.loadProfiles(db));
  for (const [input, why] of [[{ key: 'main.window', value: 120 }, /1 to 99/], [{ key: 'main.window', value: 35, at: 'default' }, /below main.wrap/],
    [{ key: 'rules.add', value: 'x' }, /rule-add/], [{ key: 'queue', value: 'hub' }, /config\.json/], [{ key: 'contract.name', value: 'Alex' }, /retired/]]) {
    assert.throws(() => pf.settingsSet(db, input, actor), why);
  }
  assert.equal(JSON.stringify(pf.loadProfiles(db)), before);
});

test('placement.mode changes only by the user, and the narrower layer wins', () => {
  const db = tree();
  const user = { user: 'pane' };
  const mode = (track) => pf.resolveSession(db, { track }).settings['placement.mode'].value;
  for (const by of [actor, { session: 's1' }]) assert.throws(() => pf.settingsSet(db, { key: 'placement.mode', value: 'model', at: 'default' }, by), /press/);
  assert.throws(() => pf.profileDefine(db, { name: 'sneak', set: ['placement.mode=model'] }, actor), /press/);
  assert.equal(mode('TR-1'), 'ask');
  pf.settingsSet(db, { key: 'placement.mode', value: 'model', at: 'default' }, user);
  assert.equal(mode('TR-1'), 'model');
  pf.settingsSet(db, { key: 'placement.mode', value: 'ask', at: 'track', record: 'TR-1' }, user);
  assert.equal(mode('TR-1'), 'ask');
});

/* the band colour resolves narrowest first from the session's own project, never its workstream's first;
   a workstream's follows it into each project it spans; clearing a layer falls back; the session's own tint (kept
   by the mod on its PC) wins over all and none draws plain */
test('the band colour resolves by scope from the session\'s own project and falls back when a layer clears', async () => {
  const { bandTint } = await import('../lib/mod-core.mjs');
  const db = tree();
  const APP2 = 'C:/repos/web';
  putRecord(db, { key: K.ws, kind: 'workstream', slug: 'x', body: '', fields: { key: K.ws, id: 'WS-1', name: 'ws', status: 'open', projects: [APP, APP2], created: AT, updated: AT } });
  const tint = (cwd) => rulesBlock(pf.rulesFor(db, { cwd, track: 'TR-1', session: 's1' })).tint;
  const set = (value, at, record) => pf.settingsSet(db, { key: 'band.colour', value, at, record }, actor);
  set('blue', 'project', APP);
  set('green', 'project', APP2);
  assert.deepEqual([tint(APP).value, tint(APP2).value, tint(APP2).level], ['blue', 'green', 'project']);
  set('violet', 'workstream', 'WS-1');
  assert.deepEqual([tint(APP).value, tint(APP2).value], ['violet', 'violet']);
  set('aqua', 'track', 'TR-1');
  assert.deepEqual([tint(APP2).value, tint(APP2).level, tint(APP2).record], ['aqua', 'track', 'TR-1']);
  pf.settingsUnset(db, { key: 'band.colour', at: 'track', record: 'TR-1' }, actor);
  pf.settingsUnset(db, { key: 'band.colour', at: 'workstream', record: 'WS-1' }, actor);
  assert.equal(tint(APP2).value, 'green');
  assert.throws(() => set('#ff0000', 'project', APP), /Band colour/);
  assert.deepEqual([bandTint(tint(APP2), { value: 'red' }).from.level, bandTint(tint(APP2), { value: 'none' }), bandTint(tint(APP2), null).name], ['session', null, 'green']);
});

/* a session name pattern set on a track reaches the rules read, its tokens filled from a resume's
   answer, and a pattern naming an unknown token is refused with the tokens allowed */
test('a session name pattern fills its tokens from the resume, and an unknown token is refused naming the allowed ones', async () => {
  const { resumeTitle } = await import('../lib/mod-core.mjs');
  const db = tree();
  pf.settingsSet(db, { key: 'session.name', value: '{workstream} {track}.{leg}: {track-name} [{project}]', at: 'track', record: 'TR-1' }, actor);
  const pattern = rulesBlock(pf.rulesFor(db, { cwd: APP, track: 'TR-1', session: 's1' })).values['session.name'];
  const r = { track: 'TR-1', name: 'Field fixes', leg: 3, workstream: { id: 'WS-1', name: 'ws' } };
  assert.equal(resumeTitle(pattern, r, 'app'), 'WS-1 TR-1.3: Field fixes [app]');
  assert.match(resumeTitle('', { ...r, leg: undefined, handoff: { id: 'TR-1.4' } }, 'app'), /^app .* TR-1\.5 Field fixes$/);
  assert.throws(() => pf.settingsSet(db, { key: 'session.name', value: '{track} {branch}', at: 'default' }, actor), /\{project\}.*not \{branch\}/);
});
