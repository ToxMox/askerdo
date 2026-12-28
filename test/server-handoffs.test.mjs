/* Handoffs, resume and the kickoff on tracks, through boardCall
   on memory:, one behaviour per test. memory: is one database per process, so
   each test makes its own workstream and its own session names. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { tempDir } from './helpers/sandbox.mjs';

process.removeAllListeners('warning');
process.env.ASKERDO_SANDBOX_HOME = tempDir('askerdo-handoffs-');
process.env.ASKERDO_BOARD_URL = 'memory:';
const { boardCall } = await import('../lib/board-call.mjs');
const pc = await import('../lib/tracks-session.mjs');
const { ageText } = await import('../server/verbs/kickoff.mjs');
const { proseOrder } = await import('../lib/handoff-payload.mjs');
const { wakeIn } = await import('../server/handoff-text.mjs');
const { learnProjects } = await import('../lib/project-map.mjs');
const { resumeBlock } = await import('../lib/mod-core.mjs');

let n = 0;
async function line(session, goal) {
  n += 1;
  const ws = await boardCall('createRecord', { kind: 'workstream', name: 'Handoffs ' + n, description: 'One line of work.' });
  return { ...(await boardCall('newTrack', { name: 'Line ' + n, workstream: ws.id, session, goal }, { session, pc: 'pc1' })), ws: ws.id };
}
const handoff = (track, session, over = {}) => boardCall('writeHandoff',
  { track, focus: 'Go on.', state: 'The state of ' + track + '.', verify: [{ path: 'C:/repo' }], session, ...over }, { session, pc: 'pc1' });
const resume = (track, session, over = {}) => boardCall('resumeTrack', { track, session, ...over }, { session, pc: 'pc1' });
const shelfRow = async (track) => (await boardCall('shelf', {})).rows.find((r) => r.track === track);

test('a handoff lets the lease go and the track waits; parked, its handoff parks too; resume takes it back with the kickoff, its tasks to continue', async () => {
  const tr = await line('a1', 'Ship the line.');
  const wsName = 'Handoffs ' + n;
  await assert.rejects(boardCall('parkTrack', { track: tr.id, reason: 'not mine' }, { session: 'a9' }), /held by a session on pc1/, 'a live lease parks only by its holder');
  for (const name of ['first', 'second']) await boardCall('capture', { track: tr.id, name });
  const first = (await boardCall('trackView', { track: tr.id })).tasks[0];
  await boardCall('taskUpdate', { id: first.id, status: 'done' });
  const tasks = [];
  for (const name of ['wire', 'test', 'ship']) tasks.push((await boardCall('createRecord', { kind: 'task', name, description: 'd', track: tr.id })).id);
  /* a ruling made before the leg began stays out of the kickoff, one made since is listed; the held track fills the links */
  const ruling = (title, opts = {}) => boardCall('decide', { title, tasks: [tasks[0]], projects: ['C:/repo'] }, { session: 'a1', ...opts });
  const before = await ruling('Cards first', { now: new Date(Date.now() - 3600e3) });
  const since = await ruling('Rows first');
  assert.deepEqual(since.tracks, [tr.id]);
  /* an older ruling amended this leg is listed and marked */
  const older = await boardCall('decide', { title: 'Tabs last', body: 'Tabs wait for the pane. More later.', tasks: [tasks[0]], projects: ['C:/repo'] }, { session: 'a1', now: new Date(Date.now() - 3600e3) });
  await boardCall('amendKnowledge', { id: older.id, body: 'Steps go on the checklist.' }, { session: 'a1' });
  const took = [];
  for (const id of tasks) took.push(await boardCall('taskUpdate', { id, inHand: true }, { session: 'a1' }));
  /* taking a task in hand hands over its rulings */
  assert.deepEqual(took[0].decisions.map((d) => d.id), [since.id, older.id, before.id]);
  await boardCall('noteRecord', { id: tr.id, text: 'Said before the handoff.' }, { session: 'a1', now: new Date(Date.now() - 3600e3) });
  /* one read gives every open track with its newest handoff's verify-first entries; a parked one is left out */
  const openRow = async () => (await boardCall('listTracks', { open: true })).tracks.find((x) => x.id === tr.id);
  assert.deepEqual([(await openRow()).state, (await openRow()).handoff], ['active', null]);
  /* the runs end in the write's own transaction, so a refused write leaves them open */
  await assert.rejects(handoff(tr.id, 'a1', { state: '' }), /state/);
  assert.equal((await boardCall('heldTask', { session: 'a1' })).length, tasks.length);
  /* the waiting lines go by waitingOnUser in, stored and out */
  /* a goal said again as it stands changes nothing */
  const h = await handoff(tr.id, 'a1', { waitingOnUser: ['the deploy key'], goal: 'Ship the line.' });
  assert.deepEqual([h.goalWas, (await boardCall('trackSummary', { track: tr.id })).goalRestated], [undefined, null]);
  /* a track born with no goal gets its first one set, never restated from its name */
  const bare = await line('a0');
  /* a handoff naming the track the next session takes hands over that track's command */
  const set = await handoff(bare.id, 'a0', { goal: 'Ship the bare line.', nextTrack: tr.id });
  assert.deepEqual([set.resume, set.nextTrack && set.nextTrack.id], ['/askerdo resume ' + tr.id, tr.id]);
  assert.deepEqual([set.goalWas, (await boardCall('trackSummary', { track: bare.id })).goalRestated, (await boardCall('trackSummary', { track: bare.id })).goal], [undefined, null, 'Ship the bare line.']);
  const waitingRow = await openRow();
  assert.deepEqual([waitingRow.state, waitingRow.handoff, waitingRow.workstream, waitingRow.verify.map((v) => v.path)], ['waiting', h.id, tr.ws, ['C:/repo']]);
  assert.equal(h.released, true);
  /* the handoff carries every task in hand; another session takes one meanwhile */
  assert.deepEqual([...h.inHand].sort(), [...tasks].sort());
  assert.deepEqual(h.silentInHand.map((t) => t.id).sort(), [...tasks].sort(), 'none was written on, so each is named');
  assert.deepEqual(await boardCall('heldTask', { session: 'a1' }), []);
  await boardCall('taskUpdate', { id: tasks[2], inHand: true }, { session: 'a3' });
  assert.equal((await boardCall('trackSummary', { track: tr.id })).state, 'waiting');

  await boardCall('parkTrack', { track: tr.id, reason: 'waits on the API lane' });
  const parked = await boardCall('readHandoff', { id: h.id });
  assert.deepEqual([parked.status, parked.parkReason], ['parked', 'waits on the API lane'], 'the handoff parks with its track');
  assert.equal(await openRow(), undefined, 'a parked track is not where work runs');
  /* a parked track's tasks read ready by the table alone, so its index says it is parked */
  const shownParked = (await boardCall('trackKickoff', { track: tr.id })).kickoff.split('\n');
  assert.ok(shownParked.findIndex((l) => l.startsWith('Parked:')) < shownParked.findIndex((l) => l.startsWith('To continue')), shownParked.join('\n'));
  assert.ok(shownParked.some((l) => l.startsWith('Parked:')), shownParked.join('\n'));
  const row = await shelfRow(tr.id);
  assert.deepEqual([row.state, row.handoffStatus], ['parked', 'parked'], 'the shelf reads the same');
  /* the Tracks tab's tile names the workstream, says the goal and draws the bar */
  assert.deepEqual([row.workstreamName, row.goal, row.done, row.total], [wsName, 'Ship the line.', 1, 5]);

  /* talk after the handoff patches it in place, keeping its id; a section named again is replaced */
  const patch = (id, ops) => boardCall('updateHandoff', { id, ops }, { session: 'a1', pc: 'pc1' });
  await patch(tr.id, [{ op: 'state', heading: '## Tests', text: 'All pass.' }]);
  const up = await patch(h.id, [{ op: 'state', heading: '## Tests', text: 'One fails.' }, { op: 'waitingOnUser', add: 'a second key' }]);
  assert.deepEqual([up.waitingOnUser, Object.keys(up.changed)], [['the deploy key', 'a second key'], ['state', 'waitingOnUser']]);
  assert.deepEqual([up.id, up.status, up.state.split('## Tests').length], [h.id, 'parked', 2]);
  assert.ok(up.state.startsWith('The state of ' + tr.id) && up.state.includes('One fails.') && !up.state.includes('All pass.'), up.state);
  /* a long line the wrap passes whole (fenced) stands, and a patch above it that moves it goes through;
     a long prose line a patch adds is still refused */
  const wide = 'word '.repeat(96).trimEnd() + '.';
  await patch(h.id, [{ op: 'state', heading: '## Log', text: '```\n' + wide + '\n```' }]);
  const below = await patch(h.id, [{ op: 'state', heading: '## Tests', text: 'One fails.\nThen two pass.\nThen all pass.' }]);
  assert.ok(below.state.includes(wide) && below.state.includes('Then all pass.'), below.state);
  await assert.rejects(patch(h.id, [{ op: 'state', heading: '## Notes', text: wide }]), (e) => /400/.test(e.message));

  /* the kickoff waits on the track's own questions and a trackless one on its workstream, never another track's */
  const other = await boardCall('newTrack', { name: 'Side line', workstream: tr.ws, session: 'a8' }, { session: 'a8', pc: 'pc1' });
  const ask = (name, scope) => boardCall('register', { name, gist: 'g', blocking: false, ask: 'One (a, my pick) or two (b)?', pick: 'a',
    options: ['a', 'b'].map((type) => ({ type, option: type, getsYou: 'x', costsYou: '' })), workstream: tr.ws, session: 'a9', projectDir: 'C:/repo', ...scope });
  /* an answered question's label rests and is reused, so a wait on the open holder is not settled by the old one */
  const ago = new Date(Date.now() - 60 * 86400e3);
  const gone = await boardCall('register', { name: 'old colour', gist: 'g', blocking: false, ask: 'Red (a, my pick) or blue (b)?', pick: 'a',
    options: ['a', 'b'].map((type) => ({ type, option: type, getsYou: 'x', costsYou: '' })), workstream: tr.ws, session: 'a9', projectDir: 'C:/repo' }, { now: ago });
  await boardCall('answer', { id: gone.id, pick: 'a' }, { now: ago });
  const reused = await ask('colour', { track: tr.id });
  assert.equal(reused.id, gone.id, 'the rested label was reused');
  const asked = [await ask('ours', { track: tr.id }), await ask('theirs', { track: other.id }), await ask('unplaced', {})];
  const both = 'the format, ' + asked[0].id + ' and ' + asked[2].id;
  const colour = 'the colour, ' + reused.id;
  await patch(h.id, [{ op: 'waitingOnUser', add: 'which port, ' + asked[0].id }, { op: 'waitingOnUser', add: both }, { op: 'waitingOnUser', add: colour }]);
  await boardCall('noteRecord', { id: tr.id, text: 'Said while it waited.' }, { session: 'a7', now: new Date(Date.now() + 1000) });
  const r = await resume(tr.id, 'a2');
  /* the kickoff says what the track is for and what was said on it since its handoff */
  assert.deepEqual(['Ship the line', 'Said while it waited', 'Said before the handoff'].map((s) => r.kickoff.includes(s)), [true, true, false], r.kickoff);
  assert.deepEqual([r.acquired, r.state], [true, 'active']);
  const waiting = r.kickoff.split('\n').find((l) => l.startsWith('Waiting on the user: ')) || '';
  assert.deepEqual(asked.map((q) => waiting.includes(' ' + q.id + ' ')), [true, false, true], waiting);
  assert.equal((await boardCall('readHandoff', { id: h.id })).status, 'resumed');
  assert.ok(r.kickoff.includes('The state of ' + tr.id + '.'), 'the kickoff carries the handoff');
  assert.match(r.kickoff, /\.claude\/projects\/[^\n]+\/a1\.jsonl/, 'a standalone handoff retains its original transcript hint');
  /* nothing comes back in hand; the handed on tasks read to continue, the one taken meanwhile runs under its session */
  assert.deepEqual(await boardCall('heldTask', { session: 'a2' }), []);
  const words = await Promise.all(tasks.map(async (id) => (await boardCall('readRecord', { id })).word));
  assert.deepEqual(words.map((w) => w.next || w.is), ['continue', 'continue', 'running']);
  const setOf = (id) => (r.kickoff.split('\n').find((l) => /^[A-Z][a-z ]+ \(\d+[,)]/.test(l) && new RegExp('\\b' + id + '\\b').test(l)) || '').split(' (')[0];
  assert.deepEqual(tasks.map(setOf), ['To continue', 'To continue', 'Running'], r.kickoff);
  /* the leg's list, not a task block above it, which holds every decision on its task */
  const leg = r.kickoff.slice(r.kickoff.indexOf('Decisions made or amended since'));
  const has = (id) => new RegExp('^- ' + id + ' ', 'm').test(leg);
  assert.deepEqual([has(since.id), has(before.id), has(older.id)], [true, false, true], r.kickoff);
  assert.match(leg.split('\n').find((l) => l.startsWith('- ' + older.id + ' ')), /amended/);
  /* the head says when the leg began and a ruling its local time, its clock alone on that day */
  const head = r.kickoff.split('\n').find((l) => l.startsWith('Decisions made or amended since'));
  const made = leg.split('\n').find((l) => l.startsWith('- ' + since.id + ' '));
  assert.ok(/\d:\d\d/.test(head) && /\(\d{1,2}:\d\d\)$/.test(made), head + ' / ' + made);
  await assert.rejects(patch(tr.id, [{ op: 'whereWeWere', line: 'One more thing.' }]),
    (e) => /a session on (this PC|pc1)/.test(e.message) && e.message.includes('note ' + tr.id), 'after the resume the update names the holder and the note');
  /* the waits stay on the held track's show, and carry into the next handoff until one drops them */
  const shown = (await boardCall('trackKickoff', { track: tr.id })).kickoff.split('\n').find((l) => l.startsWith('Waiting on the user: '));
  assert.ok(shown.includes('the deploy key') && shown.includes('a second key'), shown);
  /* the write takes a task's note in the same call and names the task in hand left silent; the next kickoff names it too */
  /* a carried wait whose question was answered since is settled, not carried on; one naming an open question too stays */
  await boardCall('answer', { id: asked[0].id, pick: 'a' });
  for (const id of tasks.slice(0, 2)) await boardCall('taskUpdate', { id, inHand: true }, { session: 'a2' });
  const next = await handoff(tr.id, 'a2', { waitingOnUser: [{ drop: 'a second key' }, 'a third'], taskNotes: [{ id: tasks[0], note: 'Wired it.' }], goal: 'Ship the line and its docs.' });
  /* a goal restated at the handoff amends the track's, the old text in its history with the handoff as its why */
  const was = (await boardCall('recordHistory', { id: tr.id })).rows.filter((x) => x.field === 'goal');
  assert.ok(was.length === 1 && was[0].old === 'Ship the line.' && was[0].why.includes(next.id), JSON.stringify(was));
  assert.deepEqual((await boardCall('trackSummary', { track: tr.id })).goalRestated, { handoff: next.id, at: next.created, was: 'Ship the line.' });
  assert.deepEqual([next.waitingOnUser, next.carriedWaits, next.settledWaits], [['the deploy key', both, colour, 'a third'], ['the deploy key', both, colour], ['which port, ' + asked[0].id]]);
  assert.deepEqual(next.silentInHand.map((t) => t.id), [tasks[1]]);
  assert.ok(JSON.stringify(await boardCall('readRecord', { id: tasks[0] })).includes('Wired it.'));
  const back = (await resume(tr.id, 'a4')).kickoff.split('\n');
  const told = back.find((l) => l.includes(tasks[1]) && /nothing written/.test(l));
  assert.ok(told && !told.includes(tasks[0]), told);
  /* one line says the goal was restated and what it was; the handoff's own note is not listed again */
  const goals = back.filter((l) => l.includes('its docs'));
  assert.ok(goals.length === 1 && goals[0].includes(next.id) && goals[0].includes('Ship the line.') && !back.some((l) => /^- .*restated/.test(l)), back.join('\n'));
});

test('resuming a track another session holds returns the holder and the three moves, and moves only when asked', async () => {
  const tr = await line('b1');
  const r = await resume(tr.id, 'b2');
  assert.equal(r.acquired, false);
  assert.equal(r.holder.session, 'b1');
  assert.deepEqual([...r.moves].sort(), ['read only', 'splinter', 'take over']);
  assert.equal((await boardCall('trackView', { track: tr.id })).holder.session, 'b1', 'asking changed nothing');

  const over = await resume(tr.id, 'b2', { move: 'take over' });
  assert.equal(over.takenOverFrom.session, 'b1');
});

test('the kickoff lists the ready set and the critical path from the tables, never from the handoff prose', async () => {
  const tr = await line('d1');
  /* the test's own layout, not a session's found work */
  const task = (name) => boardCall('capture', { track: tr.id, name });
  const a = await task('Parse the input');
  const b = await task('Check the parse');
  const c = await task('Write the docs');
  const d = await task('Ship it');
  await boardCall('addEdge', { task: b.id, on: a.id, reason: 'checks the parse' });
  await boardCall('addEdge', { task: d.id, on: b.id, reason: 'ships what was checked' });
  const h = await handoff(tr.id, 'd1', { state: 'Next is ' + a.id + ', then T-9999 Rewrite the parser.' });
  /* the stray task nothing waits on is named, the longest chain's end is not */
  assert.deepEqual(h.leaves.map((x) => x.id), [c.id]);
  /* a finishes after the handoff: the tables move on, the prose does not */
  await boardCall('editRecord', { id: a.id, status: 'done' });
  /* one task of each set the index leads with, each with a run behind it */
  const ago = (min) => ({ now: new Date(Date.now() - min * 60e3) });
  const [lost, left, handed] = [await task('Taken elsewhere'), await task('Finished by an agent'), await task('Handed on')];
  await boardCall('taskUpdate', { id: lost.id, inHand: true }, { session: 'd9', pc: 'pc2', ...ago(4) });
  await boardCall('addItem', { task: left.id, text: 'the secret step text' });
  await boardCall('openRun', { tasks: [left.id], worker: 'agent', agentId: 'ag-d', job: 'lane-d' }, { session: 'd1', ...ago(300) });
  await boardCall('endRun', { agentId: 'ag-d', how: 'finished' }, { session: 'd1', ...ago(180) });
  await boardCall('taskUpdate', { id: handed.id, inHand: true }, { session: 'd1', ...ago(200) });
  await boardCall('taskUpdate', { id: handed.id, letGo: true }, { session: 'd1', ...ago(120) });

  const k = (await resume(tr.id, 'd2')).kickoff;
  const at = (id) => k.split('\n').findIndex((l) => /^[A-Z][a-z ]+ \(\d+[,)]/.test(l) && new RegExp('\\b' + id + '\\b').test(l));
  const order = [lost, left, handed, b].map((t) => at(t.id));
  assert.ok(order.every((i, j) => i >= 0 && (j === 0 || i > order[j - 1])), k);
  assert.ok(['Unconfirmed', 'To settle', 'To continue', 'Ready to start'].every((s, j) => k.split('\n')[order[j]].startsWith(s)), k);
  for (const t of [left, handed]) {
    const since = Date.parse((await boardCall('readRecord', { id: t.id })).word.since);
    assert.ok(k.split('\n')[at(t.id)].includes('ready ' + ageText(Date.now() - since)), k);
  }
  assert.ok(!k.includes('the secret step text'), 'the index carries counts, never a step text');
  const head = k.slice(0, k.indexOf('Next is '));
  const lineOf = (word) => head.split('\n').find((l) => new RegExp('^' + word, 'i').test(l)) || '';
  const has = (l, id) => new RegExp('\\b' + id + '\\b').test(l);
  const ready = lineOf('ready');
  assert.ok(has(ready, b.id) && has(ready, c.id) && !has(ready, a.id), ready);
  const critical = lineOf('longest chain');
  assert.ok(has(critical, b.id) && has(critical, d.id) && !has(critical, c.id), critical);
  assert.ok(!head.includes('T-9999'), 'nothing above the handoff text comes from its prose');

  /* the holder's kickoff lists the inbox of a sibling workstream in the project, never another project's */
  const ws = (name, repo) => boardCall('createRecord', { kind: 'workstream', name, description: 'One line of work.', projectRepos: [repo] });
  const [home, sibling, other] = [await ws('Kickoff home', 'example.com/kick'), await ws('Kickoff sibling', 'example.com/kick'), await ws('Kickoff other', 'example.com/other')];
  const held = await boardCall('newTrack', { name: 'Inbox line', workstream: home.id, session: 'd3' }, { session: 'd3', pc: 'pc1' });
  const filed = await boardCall('capture', { workstream: sibling.id, name: 'Filed in the sibling', wake: wakeIn() });
  const away = await boardCall('capture', { workstream: other.id, name: 'Filed in another project', wake: wakeIn() });
  /* a due task of any workstream on the project leads the kickoff, ahead of the inbox list, naming its workstream */
  const then = new Date(Date.now() - 20 * 86400e3);
  const stale = await boardCall('capture', { workstream: sibling.id, name: 'Filed long ago', wake: wakeIn(1, then) }, { now: then });
  /* a due task in the held track's workstream is offered as a step on it first */
  const homeDue = await boardCall('capture', { workstream: home.id, name: 'Owed at home', wake: wakeIn(1, then) }, { now: then });
  const own = (await resume(held.id, 'd3')).kickoff;
  const homeCall = own.split('\n').find((l) => l.startsWith('- ' + homeDue.id + ' ')) || '';
  assert.ok(/task edit \S+ --tier 2 --session /.test(homeCall.split(', or ')[0]), homeCall);
  assert.ok(has(own, filed.id) && !has(own, away.id), own);
  const rows = own.split('\n');
  const dueAt = rows.findIndex((l) => l.startsWith('Due for a home') && has(l, stale.id) && has(l, sibling.id) && !has(l, filed.id));
  assert.ok(dueAt >= 0 && dueAt < rows.findIndex((l) => l.startsWith('Inbox (')), own);
  /* the inbox's place line owes this track's workstream its due tasks, and only names another's; the lead agrees */
  const place = rows.find((l) => l.startsWith('Place each:')) || '';
  assert.ok(place.includes(stale.id + ' (' + sibling.id + ')'), place);
  assert.ok(rows[dueAt].includes(stale.id + ' (' + sibling.id + ')') && !rows[dueAt].includes('<T-n> --track'), rows[dueAt]);
  /* the handoff write returns the same set */
  const wrote = await handoff(held.id, 'd3');
  assert.deepEqual(wrote.inbox.map((x) => x.id + ' ' + x.due).sort(), [stale.id + ' true', filed.id + ' false', homeDue.id + ' true'].sort());
});

test('a handoff lays its leftovers out on the track with their edges, each naming who runs it; a Next list in the state is named', async () => {
  const tr = await line('g1');
  /* with nothing else open on the held track, the steps go on it free */
  const over = { leftovers: [{ name: 'Review the wave', description: 'Done when Review the wave is done.', runBy: 'agent:opus', tier: 2 }, { name: 'Fix what it finds', description: 'Done when its findings are fixed.', after: [1], runBy: 'fork', tier: 2 }] };
  const h = await handoff(tr.id, 'g1', over);
  /* sent again after a lost reply it lands once, its steps too; one that says more is a new handoff */
  const again = await handoff(tr.id, 'g1', over);
  assert.deepEqual([again.id, again.resume, (await boardCall('trackView', { track: tr.id })).tasks.length], [h.id, h.resume, 2]);
  const [review, fixes] = h.laidOut;
  assert.deepEqual([review.edges, fixes.edges.map((e) => e.on)], [[], [review.id]]);
  const kickoff = (await resume(tr.id, 'g2')).kickoff.split('\n');
  const ready = kickoff.find((l) => /^ready/i.test(l));
  const has = (id) => new RegExp('\\b' + id + '\\b').test(ready);
  assert.ok(has(review.id) && !has(fixes.id), ready);
  /* the kickoff says who runs each step, in the ready set and the rest of the order */
  assert.match(ready, /opus/i);
  assert.match(kickoff.find((l) => l.startsWith('- ' + fixes.id + ' ')) || '', /fork/);

  const state = 'The lanes landed.\n\nNext steps:\n1. Review the wave\n2. Fix what it finds';
  const listed = pc.validateHandoffPayload({ focus: 'Go on.', state, verifyFirst: [{ path: 'C:/repo' }] });
  assert.ok(listed.state === state && listed.leftOut[0].includes('Fix what it finds'), 'the state is saved as sent and the list named');
  /* a lead-in line before the list is still an order; a step's sub-bullets are not steps */
  assert.equal(proseOrder('## Next\n\nIn this order:\n1. Review the wave\n2. Fix what it finds', 'state').length, 1);
  assert.deepEqual(proseOrder('## Next\n1. Review the wave\n   - check the band\n   - check the CLI', 'state'), []);

  /* a leftover lacking details lands: no tier, nobody named to run it, and an after naming no real task, which is left out and named */
  const ship = { name: 'Ship it', description: 'Done when Ship it is done.', runBy: 'orchestrator', tier: 2, before: [fixes.id] };
  const bare = await handoff(tr.id, 'g2', { leftovers: [ship, { name: 'Tell the user', after: [1, 'T-99999'] }] });
  assert.ok(bare.laidOut.every((s) => s.id) && JSON.stringify(bare).includes('T-99999'), JSON.stringify(bare.laidOut));
  for (const s of bare.laidOut) await boardCall('taskUpdate', { id: s.id, status: 'dropped' }, { actor: 'cli' });
  await resume(tr.id, 'g2');

  /* a leftover for a new parked track is asked of the user and the handoff lands; the answer a makes the track,
     parked until the step it named by number, now named by id */
  const later = await handoff(tr.id, 'g2', { leftovers: [{ name: 'Cut the release', description: 'Done when Cut the release is done.', runBy: 'orchestrator', tier: 2, before: [fixes.id] },
    { name: 'Port the docs', description: 'Done when Port the docs is done.', runBy: 'agent:opus', tier: 3, newTrack: 'Docs port', unparkWhen: 'task-completes 1',
      whyElsewhere: 'the docs port is its own line; it starts once the release is cut', here: { before: [fixes.id] } }] });
  const [release] = later.laidOut;
  const asked = later.steps[1].asked;
  assert.deepEqual([later.steps[0].id, later.steps[1].step, typeof asked.id, later.parkedTracks], [release.id, 2, 'string', undefined]);
  assert.ok(!(await boardCall('trackView', { track: tr.id })).tasks.some((t) => t.name === 'Port the docs'), 'nothing is created while the user decides');
  const placed = (await boardCall('answer', { id: asked.id, pick: 'a' }, { user: 'g2' })).placement;
  assert.ok(placed.created, JSON.stringify(placed));
  const docs = await boardCall('trackSummary', { track: placed.created.track });
  assert.deepEqual([placed.outcome, docs.name, docs.state], ['asked', 'Docs port', 'parked']);
  assert.ok(JSON.stringify(docs).includes(release.id), JSON.stringify(docs));

  /* a last whose reason is the template's line still lands, on the track as ready work, and is named */
  await resume(tr.id, 'g4');
  const tiered = (p) => ({ focus: 'Go on.', state: 'Shipping.', session: 'g4', verifyFirst: [{ path: 'C:/repo' }], leftovers: [{ name: 'Tag the release', description: 'Done when Tag the release is done.', problem: 'The release has no tag, so nobody can install it by version', change: 'tag it', ifDropped: 'installs stay on the last tag', runBy: 'orchestrator', tier: 2, ...p }] });
  const kept = await pc.writeTrackHandoff(tr.id, tiered({ name: 'Sign the tag', last: '<why nothing on ' + tr.id + ' needs it sooner>' }), { pc: 'pc1' });
  assert.ok(kept.steps[0].id && /Sign the tag/.test(kept.leftLine), kept.leftLine);
  await resume(tr.id, 'g4');
  /* last, with other work open, is asked of the user with the real place it would otherwise take; nothing is laid out */
  const tagged = await pc.writeTrackHandoff(tr.id, tiered({ last: 'the release tag is the last thing the line does', after: [fixes.id], here: { before: [fixes.id] } }), { pc: 'pc1' });
  assert.ok(tagged.steps[0].asked.id && !tagged.steps[0].id, JSON.stringify(tagged.steps));
  /* a last that names after says it once */
  const tagQ = await boardCall('show', { id: tagged.steps[0].asked.id });
  const askedLine = tagQ.options.find((o) => o.type === tagQ.pick).getsYou;
  /* a leftover's work fields reach its question */
  assert.ok(tagQ.shape.why.includes('nobody can install it by version') && tagQ.options.some((o) => /installs stay on the last tag/i.test(o.getsYou)), JSON.stringify(tagQ));
  assert.equal(askedLine.split(fixes.id).length, 2, askedLine);
  assert.ok(!(await boardCall('trackView', { track: tr.id })).tasks.some((t) => t.name === 'Tag the release'));
  /* pressed once the handoff let the track go, a last still goes behind every open task */
  await boardCall('createRecord', { kind: 'task', name: 'Thank the testers', description: 'Done when thanked.', track: tr.id }, { actor: 'cli' });
  const { id: tagId } = (await boardCall('answer', { id: tagQ.id, pick: tagQ.pick }, { user: 'g4' })).placement.created;
  assert.equal((await boardCall('trackView', { track: tr.id })).tasks.filter((t) => !['done', 'dropped'].includes(t.status)).at(-1).id, tagId);
  assert.ok((await boardCall('readRecord', { id: tagId })).filedLast);

  /* a track with no handoff yet prints its newest notes and points at the rest */
  const fresh = await line('g3');
  for (let i = 1; i <= 12; i++) await boardCall('noteRecord', { id: fresh.id, text: 'Note number ' + i + '.' }, { session: 'g3' });
  const k = (await resume(fresh.id, 'g3')).kickoff;
  assert.deepEqual(['Note number 2.', 'Note number 3.', 'Note number 12.', fresh.id + ' --journal'].map((s) => k.includes(s)), [false, true, true, true], k);
});

test('a handoff written on one PC resumes on another: each repo verified at its checkout there, the handoff folder found there, a repo it lacks named as not here; one naming its next leg\'s PC is taken elsewhere only with --here; an untaken track with ready work is named at both', async () => {
  const root = tempDir('askerdo-handoffs-').replace(/\\/g, '/');
  const run = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  const repoAt = (dir, url) => {
    mkdirSync(dir, { recursive: true });
    run(dir, 'init', '-q', '-b', 'main');
    for (const [k, v] of [['user.email', 't@example.com'], ['user.name', 't'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false'], ['remote.origin.url', url]]) run(dir, 'config', k, v);
  };
  const one = root + '/one/proj';
  repoAt(one, 'https://github.com/example/two-pc.git');
  mkdirSync(one + '/docs/handoff', { recursive: true });
  for (const f of ['rules.md', 'map.md']) writeFileSync(one + '/docs/handoff/' + f, '# ' + f + '\n');
  run(one, 'add', '.');
  run(one, 'commit', '-q', '-m', 'one');
  const only = root + '/one/only';
  repoAt(only, 'https://github.com/example/only-one.git');
  writeFileSync(only + '/a.txt', 'a\n');
  run(only, 'add', '.');
  run(only, 'commit', '-q', '-m', 'one');
  const two = root + '/two/deep/proj-dev';
  execFileSync('git', ['clone', '-q', one, two]);
  run(two, 'config', 'remote.origin.url', 'git@github.com:example/two-pc.git');
  const [d1, d2] = [root + '/data1', root + '/data2'];
  learnProjects(d1, [one, only]);
  learnProjects(d2, [two]);

  const ws = await boardCall('createRecord', { kind: 'workstream', name: 'Two PCs', description: 'd', projectRepos: ['github.com/example/two-pc'], handoff: one + '/docs/handoff' });
  const tr = await boardCall('newTrack', { name: 'Two PCs', workstream: ws.id, session: 'p1' }, { session: 'p1', pc: 'pc1' });
  await boardCall('capture', { track: tr.id, name: 'Go on' }, { session: 'p1' });
  await pc.writeTrackHandoff(tr.id, { focus: 'Go on.', state: 'Work.', session: 'p1', verifyFirst: [{ path: one }, { path: only }] }, { dir: d1, pc: 'pc1', cwd: one });
  /* one PC's folders are gone from this machine, as they are from another PC */
  renameSync(root + '/one', root + '/away');
  const r = await pc.resumeTrackSession(tr.id, { session: 'p2' }, { dir: d2, pc: 'pc2', cwd: root });
  const [proj, lone] = r.verify.repos;
  assert.deepEqual([proj.here, proj.ok, lone.absent, r.verify.ok], [two, true, true, true], JSON.stringify(r.verify));
  assert.equal(r.workstream.handoffDir, two + '/docs/handoff');
  assert.ok(!r.handoffChecks, JSON.stringify(r.handoffChecks));
  /* a track of the workstream with ready work and no session is named at the handoff and the kickoff */
  const side = await boardCall('newTrack', { name: 'Side line', workstream: ws.id }, { pc: 'pc1' });
  await boardCall('capture', { track: side.id, name: 'Start it' });

  /* a handoff names the PC its next leg runs on; a resume elsewhere takes nothing until the user says --here */
  /* details that name nothing real are left out and named, and the handoff lands with the rest */
  const rough = await pc.writeTrackHandoff(tr.id, { focus: 'Next.', state: 'S.', session: 'p2', nextPc: 'pc9', nextTrack: 'TR-99999', rulings: [{ id: 'R99', registered: 'Q1' }], waitingOnUser: [{ drop: 'never carried' }, 'say yes'],
    leftovers: [{ name: 'Keep me', hue: 'red' }], verifyFirst: [{ path: two }] }, { dir: d2, pc: 'pc2' });
  for (const word of ['pc9', 'TR-99999', 'R99', 'never carried', 'hue']) assert.ok(rough.leftLine.includes(word), word + ' in ' + rough.leftLine);
  assert.deepEqual([rough.nextPc, rough.waitingOnUser, rough.laidOut.length], [undefined, ['say yes'], 1]);
  const named = await pc.writeTrackHandoff(tr.id, { focus: 'Next.', state: 'S.', session: 'p2', nextPc: 'PC1', verifyFirst: [{ path: two }] }, { dir: d2, pc: 'pc2' });
  assert.ok(named.nextPc === 'pc1' && resumeBlock(tr.id, named.nextPc).includes('on pc1'), named.nextPc);
  assert.ok((named.untakenLine || '').includes(side.id) && !named.untakenLine.includes(tr.id + ' '), named.untakenLine);
  /* the shelf lists it too, after the waiting track, with its ready count */
  const rows = (await boardCall('shelf', {})).rows.filter((x) => x.workstream === ws.id);
  assert.deepEqual(rows.map((x) => [x.track, x.state, x.ready]), [[tr.id, 'waiting', undefined], [side.id, 'new', 1]], JSON.stringify(rows));
  const no = await pc.resumeTrackSession(tr.id, { session: 'p4' }, { dir: d2, pc: 'pc2' });
  assert.ok(!no.acquired && no.elsewhere && /--here/.test(no.next), JSON.stringify(no));
  assert.equal((await boardCall('trackSummary', { track: tr.id })).state, 'waiting', 'the lease stays where it was');
  const yes = await pc.resumeTrackSession(tr.id, { session: 'p4', here: true }, { dir: d2, pc: 'pc2' });
  assert.ok(yes.acquired && yes.kickoff.split('\n')[1].includes('pc1'), yes.kickoff.split('\n').slice(0, 2).join('\n'));
  assert.ok(yes.kickoff.split('\n').some((l) => l.startsWith('Untaken') && l.includes(side.id)), yes.kickoff);
});

test('a resume whose reply was lost is never sent again: the holder read shows who holds the track, and the advised read-only look names the holder', async () => {
  const { runCommand } = await import('../lib/cli-commands.mjs');
  const lost = () => Object.assign(new Error('the board dropped the call after it was sent (no reply in 10 s): it may have run, so it was not sent again'), { status: 0, mayHaveRun: true });
  /* the real verbs, with the reply of resumeTrack lost after it ran (land) or before */
  const losing = (land) => {
    const calls = [];
    return { calls, call: async (name, input, o) => {
      calls.push(name);
      if (name === 'resumeTrack') {
        if (land) await boardCall(name, input, o);
        throw lost();
      }
      assert.equal(o.direct, true);
      return boardCall(name, input, o);
    } };
  };
  const cli = (session, ...argv) => runCommand({ argv, cwd: tempDir('askerdo-handoffs-'), env: { ...process.env, CLAUDE_CODE_SESSION_ID: session } });

  /* the board took it late: the first read shows this session holding it */
  const late = await line('m1');
  await handoff(late.id, 'm1');
  const a = losing(true);
  await assert.rejects(pc.resumeTrackSession(late.id, { session: 'm2' }, { pc: 'pc1', call: a.call, lostChecks: [0, 0] }),
    (e) => e.data.mayHaveRun && e.data.holder.session === 'm2' && e.message.includes('track show ' + late.id), 'landed, with the kickoff read named');
  assert.deepEqual(a.calls, ['resumeTrack', 'trackView'], 'never sent again');
  const mine = await cli('m2', 'resume', late.id, '--read-only');
  assert.ok(mine.code === 0 && /read only, held by this session/.test(mine.stdout), mine.stdout + mine.stderr);
  const show = await cli('m2', 'track', 'show', late.id);
  assert.equal(show.code, 0, show.stderr);
  for (const result of [mine, show]) assert.ok(!result.stdout.includes('/askerdo resume ' + late.id), 'no instruction to repeat a resume on the held track');

  /* another session kept it: both reads show it, and nothing claims the take */
  const kept = await line('m3');
  const b = losing(false);
  await assert.rejects(pc.resumeTrackSession(kept.id, { session: 'm4', move: 'take over' }, { pc: 'pc2', call: b.call, lostChecks: [0, 0] }),
    (e) => e.data.mayHaveRun && e.data.holder.session === 'm3' && e.message.includes('--read-only') && /on pc1/.test(e.message), 'the holder named, the read-only look advised');
  assert.deepEqual(b.calls, ['resumeTrack', 'trackView', 'trackView'], 'read twice, never sent again');
  const theirs = await cli('m4', 'resume', kept.id, '--read-only');
  assert.ok(theirs.code === 0 && /read only, held by a session on pc1/.test(theirs.stdout), theirs.stdout + theirs.stderr);
  assert.equal((await boardCall('trackKickoff', { track: kept.id })).holder.session, 'm3');
});
