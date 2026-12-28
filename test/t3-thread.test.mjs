/* One T3 thread read and pressed through two PCs' local servers on one real board (docs/t3/one-owner.md). */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer, request } from 'node:http';
import { join } from 'node:path';
import { boardCall, startBoard } from '../lib/board-call.mjs';
import { createLocalBoard } from '../lib/local-board.mjs';
import { createLater } from '../lib/t3-later.mjs';
import { createPanelKeys, createThreads, handlePanel, PANEL } from '../lib/t3-thread.mjs';
import { ownerOf } from '../lib/t3-owner.mjs';
import { t3Tool } from '../lib/t3-tools.mjs';
import { typedHere } from '../integration/t3/owner-events.mjs';
import { changeWords } from '../integration/t3/ui/activityWords.ts';
import { stepsOf } from '../integration/t3/ui/onTask.ts';
import { builtinTask, endedInT3, threadClient, withoutRuns } from '../integration/t3/ui/threadPanel.ts';
import { postsOf, toldElsewhere } from '../lib/t3-posts.mjs';
import { panelNotes, parkedHere } from '../integration/t3/ui/panelNote.ts';
import { tempDir } from './helpers/sandbox.mjs';

const home = tempDir('askerdo-t3-connect-');
const board = await startBoard();
const env = { ...process.env, ASKERDO_BOARD_URL: board.url, ASKERDO_BOARD_TOKEN: board.token };
const call = (name, input, actor) => boardCall(name, input, { ...actor, env, direct: true });
const ws = await call('createRecord', { kind: 'workstream', name: 'Sample', description: 'A sample' });
const open = [];
function pc(name) {
  const lb = createLocalBoard({ url: board.url, token: board.token, stateDir: join(home, name), inboxDir: join(home, name, 'inbox') });
  lb.start();
  open.push(lb);
  const at = { lb };
  /* what the thread's agents hold back, as board-server.mjs wires it */
  at.jobs = [];
  at.taken = [];
  at.later = createLater({ file: join(home, name, 'later.json'), every: 20, running: async () => at.jobs, carry: { handoff: (t, wish) => at.threads.landed(t, wish.press), track: (t, wish) => at.threads.landed(t, wish.press) } });
  at.threads = createThreads({ later: () => at.later, board: () => at.lb, dir: join(home, name, 'threads'), own: () => ['env-' + name], taken: (thread) => at.taken.push(thread) });
  at.ask = (op, body) => at.threads.request(op, { v: PANEL, environment: 'env-a', ...body });
  return at;
}
after(async () => { await Promise.all(open.map((lb) => lb.stop())); await board.close(); board.db.close(); });

let made = 0;
async function thread() {
  const id = `0000000${++made}-1111-4222-8333-444455556666`, session = ownerOf(id);
  const track = await call('newTrack', { workstream: ws.id, name: 'Track ' + made });
  await call('resumeTrack', { track: track.id, session }, { session });
  const task = await call('createRecord', { kind: 'task', name: 'Paint', description: 'A step.', track: track.id, workstream: ws.id });
  await call('taskUpdate', { id: task.id, inHand: true }, { session });
  const question = (name) => call('register', { name, kind: 'choice', ask: 'Which cover?', because: 'It fits.', pick: 'a', blocking: false, track: track.id, projectDir: '/work/demo', projectRepo: 'demo', session,
    options: [{ type: 'a', option: 'Blue', then: 'blue it is' }, { type: 'b', option: 'Green', then: 'green it is' }] }, { session });
  return { id, session, track: track.id, task: task.id, question };
}
/* the copies follow the board's rows */
async function until(read, good) {
  for (let i = 0; ; i++) { const v = await read(); if (good(v)) return v; if (i > 1000) assert.fail(JSON.stringify(v)); await new Promise((r) => setTimeout(r, 30)); }
}

test('a thread hosted on one PC reads the same on another, and a press on both saves once', async () => {
  const a = pc('a'), b = pc('b'), t = await thread(), q = await t.question('Cover');
  await call('taskUpdate', { id: t.task, priority: 'high', checks: { add: ['Sand', 'Prime', 'Wax', 'Coat'] } }, { session: t.session });
  await call('taskUpdate', { id: t.task, checks: { done: [1], strike: [{ step: 3, why: 'no wax' }] } }, { session: t.session });
  const read = (at) => until(() => at.ask('read', { thread: t.id }), (v) => v.questions.length === 1 && v.working.length === 1);
  const [here, there] = await Promise.all([read(a), read(b)]);
  assert.equal(here.track.id, t.track);
  /* one count of its steps wherever it is drawn: a struck one is listed and counts nowhere */
  const { track: drawn } = here, [listed] = drawn.work, bare = { ...drawn, focus: undefined, map: undefined };
  assert.deepEqual(listed.checks.map((c) => c.state), ['done', 'current', 'struck', 'open']);
  assert.deepEqual([drawn, { ...drawn, focus: undefined }, bare].map((from) => stepsOf(from, t.task)), Array(3).fill({ done: 1, total: 3 }));
  /* the history says what an edit changed */
  assert.ok(here.track.activity.some((row) => /priority/i.test(changeWords(row.action, row.fields).text)), JSON.stringify(here.track.activity));
  assert.ok(here.track.activity.some((row) => row.id === q.id && row.at > 0), 'the track\'s history has the new question');
  assert.deepEqual([here.host.here, there.host.here], [true, false]);
  /* the timing marks in force come with it, whichever PC reads */
  assert.ok(there.settings.meter.window < there.settings.meter.wrap);
  /* how long the task has run is each PC's clock at its own read */
  const still = (part) => JSON.parse(JSON.stringify(part, (key, v) => (key === 'ran' ? undefined : v)));
  for (const part of ['track', 'working', 'questions']) assert.deepEqual(still(there[part]), still(here[part]));
  assert.deepEqual([here.working[0].id, here.working[0].who.by], [t.task, 'thread']);
  const { version } = here.questions[0], press = (at) => at.ask('answer', { thread: t.id, question: q.id, version, pick: 'b' });
  const presses = await Promise.all([press(a), press(b)]);
  assert.deepEqual(presses.map((p) => p.posts).toSorted(), [false, true]);
  const saved = presses.findIndex((p) => p.posts), winner = [a, b][saved];
  assert.equal(presses[saved].view.questions.length, 0);
  assert.equal(presses[saved].view.answers[0].chosen, 'b');
  /* whoever else could tell the thread leaves the answer to its message, unless no window is sending it */
  const post = () => postsOf(join(home, 'ab'[saved], 'threads'), t.session)({ id: q.id, by: 'user:' + t.session, pick: 'b' });
  assert.equal(post(), 'held');
  /* the window closed before T3 took the message: after a minute it is offered again, once */
  assert.deepEqual((await winner.ask('told', { thread: t.id, id: presses[saved].post.id, step: 'unsent' })).yours, false);
  assert.equal(post(), undefined);
  assert.equal((await winner.ask('read', { thread: t.id })).post.length, 1);
  const claims = [await winner.ask('told', { thread: t.id, id: presses[saved].post.id, step: 'start' }), await winner.ask('told', { thread: t.id, id: presses[saved].post.id, step: 'start' })];
  assert.deepEqual(claims.map((c) => c.yours), [true, false]);
  await winner.ask('told', { thread: t.id, id: presses[saved].post.id, step: 'sent' });
  assert.equal(post(), 'sent');
  assert.equal((await winner.ask('read', { thread: t.id })).post.length, 0);
  /* the other PC never lets go of the track itself */
  assert.equal((await b.ask('finish', { thread: t.id, track: t.track, version: here.track.version })).status, 'ask-thread');
});

test('an answer saved while the chat\'s T3 is off waits through a restart and goes out once, and one changed elsewhere never does', async () => {
  const b = pc('j'), t = await thread(), q = await t.question('Cover'), later = await t.question('Paper'), at = { thread: t.id };
  const seen = await until(() => b.ask('read', at), (v) => v.questions.length === 2), version = (id) => seen.questions.find((r) => r.id === id).version;
  const again = () => { b.threads = createThreads({ board: () => b.lb, dir: join(home, 'j', 'threads'), own: () => ['env-j'] }); };
  const told = (id, step) => b.ask('told', { ...at, id, step });
  const { post } = await b.ask('answer', { ...at, question: q.id, version: version(q.id), pick: 'b' });
  /* the window that pressed is still trying: a server that starts again offers it to nobody else */
  again();
  assert.deepEqual([(await b.ask('read', at)).post, (await told(post.id, 'start')).yours], [[], false]);
  await told(post.id, 'unsent');
  again();
  assert.deepEqual((await b.ask('read', at)).post, [post]);
  assert.deepEqual((await Promise.all([told(post.id, 'start'), told(post.id, 'start')])).map((r) => r.yours).toSorted(), [false, true]);
  await told(post.id, 'sent');
  again();
  assert.equal((await told(post.id, 'start')).yours, false);
  const second = (await b.ask('answer', { ...at, question: later.id, version: version(later.id), pick: 'a' })).post;
  await told(second.id, 'unsent');
  await call('answer', { id: later.id, pick: 'b', amend: true }, { user: t.session });
  assert.equal((await told(second.id, 'start')).yours, false);
  assert.deepEqual((await b.ask('read', at)).post, []);
  /* the board saved the press and its reply was lost: the window sends it at once, or at the next read when the board is away that long */
  for (const away of [false, true]) {
    const ink = await t.question('Ink ' + away), lb = b.lb, row = (await until(() => b.ask('read', at), (v) => v.questions.length === 1)).questions[0];
    let gone = false;
    b.lb = { ...lb, now: async (...a) => { if (gone) throw new Error('away'); return lb.now(...a); },
      call: async (name, ...a) => { const r = await lb.call(name, ...a); if (name !== 'answer') return r; gone = away; throw Object.assign(new Error('no reply'), { status: 0 }); } };
    again();
    const pressed = await b.ask('answer', { ...at, question: ink.id, version: row.version, pick: 'b' }).catch(() => null);
    b.lb = lb;
    assert.equal(pressed?.posts, away ? undefined : true);
    const post = pressed?.post ?? (await until(() => b.ask('read', at), (v) => v.post.length === 1)).post[0];
    assert.deepEqual([post.question.id, post.pick], [ink.id, 'b']);
    await told(post.id, 'sent');
  }
});

/* what the connector saw of an agent on another PC, brought by whichever way is first */
test('an agent\'s end on another PC is told by one window, step or plugin, and withdrawn when T3 says it', async () => {
  const b = pc('n'), t = await thread(), at = { thread: t.id }, dir = join(home, 'n', 'threads'), boxed = [];
  let clock = Date.now();
  const again = () => { b.threads = createThreads({ board: () => b.lb, dir, now: () => clock, box: async (owner, line) => { if (line) boxed.push([owner, line]); return b.lb.box(owner, line); } }); };
  const facts = (...keys) => b.threads.heard({ ...at, facts: { provider: 'claudeAgent', busy: false, agents: [], notices: keys.map((key) => ({ key, text: key + ' finished', agent: 'row-' + key })), unsure: ['row-off'] } });
  const waits = async () => (await b.ask('read', at)).post.map((p) => p.start);
  const claim = (key, step, by) => b.threads.heard({ ...at, notice: { key, step, by } });
  again();
  await facts('one', 'two', 'off');
  again();
  await facts('one', 'two');
  assert.deepEqual(await waits(), ['one finished', 'two finished', 'off finished']);
  const [first] = (await b.ask('read', at)).post;
  assert.equal((await b.ask('told', { ...at, id: first.id, step: 'start' })).yours, true);
  assert.deepEqual(await claim('one', 'start'), { yours: false });
  await b.ask('told', { ...at, id: first.id, step: 'sent' });
  assert.deepEqual(await claim('one', 'start'), { yours: false, told: true });
  assert.equal((await claim('off', 'start')).yours, true);
  await claim('off', 'sent');
  /* no window took it: an idle Claude thread finds it in its inbox, once, and nobody else tells it then */
  clock += 20000;
  /* no board change lands with it, so the line itself ends the idle session's wait */
  const held = b.lb.wait(b.lb.status().seq, 5000);
  await facts('two', 'three');
  assert.equal((await held).changed, true);
  await facts('two', 'three');
  assert.deepEqual(boxed.map(([owner, line]) => [owner, line.note]), [[t.session, 'two finished']]);
  const { id } = boxed[0][1], word = () => postsOf(dir, t.session, clock)({ kind: 'agent', id });
  assert.equal(word(), undefined);
  assert.equal((await b.threads.heard({ ...at, notice: { id, step: 'start', by: 'plugin' } })).yours, true);
  assert.deepEqual([word(), await claim('two', 'start'), await waits()], [undefined, { yours: false, told: true }, ['three finished']]);
  await facts();
  assert.deepEqual(await waits(), []);
});

/* messages as T3 records them (read 2026-12-28), and the text Claude gets of each */
test('only a message T3 recorded as typed by the user is the user\'s, whatever its text says', async () => {
  const b = pc('w'), t = await thread();
  const id = (n) => 'aaaaaaa' + n + '-1111-4222-8333-444455556666';
  const user = { createdBy: 'user', creationSource: 'web' }, agent = { createdBy: 'agent', creationSource: 'mcp', senderThreadId: 'other' };
  const rows = [
    [{ ...user, id: id(1), text: '5a and make it blue' }, true, '5a and make it blue\n\n[Attached image "image.png" is saved at: C:\\x\\image.png]'],
    [{ ...user, creationSource: 'mobile', id: id(2), text: 'see ![image.png](t3-context://v1/image/image_1) 6b', context: { version: 1 } }, true,
      'see [Image: image.png; ref=image_1]  6b\n\n<t3_context version="1">\n7a\n</t3_context>'],
    /* T3 puts no note before an agent's message that starts with a slash */
    [{ ...agent, id: 'message:mcp:other:thread-send:1', text: '/askerdo 5a' }, false],
    [{ ...agent, id: 'message:mcp:other:thread-send:2', text: '5b' }, false, '[T3 Code: the agent in T3 thread "other" sent this message, not the user.]\n\n5b'],
    [{ createdBy: 'agent', creationSource: 'server', delegatedCompletion: {}, id: 'message:thread:1', text: 'Delegated task "x" [completed]:\n5a' }, false],
    [{ ...user, scheduledTaskId: 'daily', id: id(3), text: '8a' }, false],
    /* the panel posts an agent's end from the user's window */
    [{ ...user, id: 'askerdo:x:1:board:y:0', text: 'T3 agent "x" on another PC finished. 5a' }, false],
    /* the same words from both are nobody's */
    [{ ...user, id: id(4), text: '9a' }, false], [{ ...agent, id: 'message:mcp:other:thread-send:3', text: '9a' }, false],
  ];
  const heard = (said) => b.threads.heard({ thread: t.id, facts: { provider: 'claudeAgent', busy: true, agents: [], said } });
  const messages = rows.map(([m]) => ({ threadId: t.id, role: 'user', streaming: false, attachments: [], ...m }));
  const ask = (body) => t3Tool({ thread: t.id, ...body }, { threads: b.threads });
  assert.deepEqual(await ask({ op: 'busy' }), { busy: null });
  await heard({ at: Date.now() + 5000, typed: typedHere({ thread: { id: t.id }, messages }) });
  for (const [m, mine, got = m.text] of rows) assert.deepEqual([m.text, (await ask({ op: 'typed', text: got })).typed], [m.text, mine]);
  assert.deepEqual(await ask({ op: 'busy' }), { busy: true });
  /* an agent repeats what the user typed long ago, before a read has seen it */
  const old = { ...messages[0], text: 'yes, do that' }, repeat = { ...messages[2], text: old.text }, here = { thread: { id: t.id } };
  await heard({ at: Date.now() - 1000, typed: typedHere({ ...here, messages: [old] }) });
  const asked = ask({ op: 'typed', text: repeat.text });
  await heard({ at: Date.now() + 5000, typed: typedHere({ ...here, messages: [old, repeat] }) });
  assert.equal((await asked).typed, false);
});

/* the thread reads the answer from the board, and the PC that pressed it sends the user's message */
test('an answer pressed on another PC is told by its message or from the board, never both', async () => {
  const b = pc('m'), t = await thread(), at = { thread: t.id }, now = Date.now();
  const [sent, first] = [await t.question('Cover'), await t.question('Paper')];
  const seen = await until(() => b.ask('read', at), (v) => v.questions.length === 2), version = (id) => seen.questions.find((r) => r.id === id).version;
  const press = async (q) => (await b.ask('answer', { ...at, question: q.id, version: version(q.id), pick: 'b' })).post;
  const told = async (post, step) => (await b.ask('told', { ...at, id: post.id, step })).yours;
  const read = (q, late = 0) => toldElsewhere((name, input) => call(name, input, { session: t.session, now: new Date(now + late) }), t.session, { id: q.id, by: 'user:' + t.session, pick: 'b' });
  /* the window is still sending it, then T3 has it, and a turn that reads the board later leaves it out */
  const posts = [await press(sent), await press(first)];
  assert.equal(await read(sent), 'held');
  await told(posts[0], 'sent');
  assert.equal(await read(sent, 3600000), 'sent');
  /* the window closed first: the thread reads the answer from the board, and the window opened again sends nothing */
  await told(posts[1], 'unsent');
  assert.equal(await read(first), undefined);
  assert.deepEqual(await b.ask('told', { ...at, id: posts[1].id, step: 'start' }), { yours: false, told: true });
  assert.deepEqual((await b.ask('read', at)).post, []);
  /* a line whose telling was cut comes back and is still the thread's to hear */
  assert.equal(await read(first), undefined);
  /* the thread's own agent recorded what the user typed there, so nothing tells it back */
  const typed = await t.question('Binding');
  await call('answer', { id: typed.id, pick: 'a' }, { session: t.session });
  const { event } = (await call('trackView', { track: t.track, recentAnswers: true, leaseSequence: true })).recentAnswers.find((r) => r.question.id === typed.id);
  assert.equal(postsOf(join(home, 'm', 'threads'), t.session)({ id: typed.id, by: event.by, pick: 'a' }), 'sent');
});

/* a terminal and a Claude session save as the user, and an idle thread starts on it from any open window */
test('an answer given outside T3 waits for a window, for the thread that holds the track, and is told once', async () => {
  const a = pc('w'), t = await thread(), at = { thread: t.id };
  const [web, claude, read, own] = [await t.question('Cover'), await t.question('Paper'), await t.question('Ink'), await t.question('Glue')];
  await until(() => a.ask('read', at), (v) => v.questions.length === 4);
  /* the server was away for the first answer, and sees the next one arrive */
  a.threads = createThreads({ board: () => a.lb, dir: join(home, 'w', 'threads'), own: () => ['env-w'] });
  await call('answer', { id: web.id, pick: 'b' }, { user: true });
  const waits = (n) => until(async () => (await a.threads.request('waiting', { v: PANEL })).threads.filter((w) => w.thread === t.id), (v) => (v[0]?.posts.length ?? 0) === n);
  const [first] = await waits(1);
  assert.equal(first.environment, 'env-a');
  const told = (id, step) => a.ask('told', { ...at, id, step });
  const { yours, post } = await told(first.posts[0], 'start');
  assert.deepEqual([yours, post.question.id, post.pick, post.option], [true, web.id, 'b', 'Green']);
  const inbox = (q, by, pick) => toldElsewhere((name, input) => call(name, input, { session: t.session }), t.session, { id: q.id, by, pick });
  assert.equal(await inbox(web, 'user', 'b'), 'held');
  await told(post.id, 'sent');
  assert.equal(await inbox(web, 'user', 'b'), 'sent');
  await call('answer', { id: claude.id, pick: 'a' }, { session: 'some-claude-session' });
  const [second] = await waits(1);
  await told(second.posts[0], 'start');
  await told(second.posts[0], 'sent');
  /* a turn at work read it from the board first, so no window sends it */
  await call('answer', { id: read.id, pick: 'a' }, { user: true });
  const [third] = await waits(1);
  assert.equal(await inbox(read, 'user', 'a'), undefined);
  assert.equal((await told(third.posts[0], 'start')).yours, false);
  /* one typed in the thread is in it already */
  await call('answer', { id: own.id, pick: 'a' }, { user: t.session });
  await until(() => a.ask('read', at), (v) => v.answers.length === 4);
  await waits(0);
});

test('a thread of another PC says what stands in the way, and where it runs once the board is gone', async () => {
  const b = pc('k'), t = await thread(), at = { thread: t.id, environment: 'env-k2' };
  const is = async (far, more) => (await b.ask('read', { ...at, ...more, far })).notice?.is;
  await until(() => b.ask('read', at), (v) => v.track);
  await call('pcMap', { map: { 't3.environment/env-k2': '/home/k2/.t3/userdata/environment-id' } }, { pc: 'pc-k2' });
  /* a PC nobody named is asked for again a minute later */
  b.threads = createThreads({ board: () => b.lb, dir: join(home, 'k', 'threads'), own: () => ['env-k'] });
  const now = Date.now();
  assert.deepEqual([await is({ reach: true, t3: now }), await is({ reach: false, t3: now }), await is({ reach: true, t3: now - 600000 })], [undefined, 'pc-away', 'reader-away']);
  const other = { thread: '00000999-1111-4222-8333-444455556666', environment: 'env-unknown' };
  assert.deepEqual([await is({ reach: true, t3: null }, other), await is({ reach: true, t3: now }, { ...other, environment: 'env-k' })], ['apart', undefined]);
  const seen = await b.ask('read', at);
  assert.equal(seen.reader.state, 'elsewhere');
  /* the board stops, and this server starts again without it */
  b.threads = createThreads({ board: () => ({ status: () => ({ online: false, loaded: false }) }), dir: join(home, 'k', 'threads'), own: () => ['env-k'] });
  const gone = await b.ask('read', at);
  assert.deepEqual([gone.host, gone.notice.is, gone.track.id], [seen.host, 'board-away', t.track]);
  assert.equal((await b.threads.whereIs(t.id)).here, false);
});

test('an answer given outside the panel settles its question on every PC, a late press saves nothing, and the replies keep it', async () => {
  const a = pc('h'), b = pc('i'), t = await thread(), on = await t.question('Cover'), at = { thread: t.id, environment: 'env-h' };
  /* asked by the thread, on no track of its own */
  const off = await call('register', { name: 'Paper', kind: 'choice', ask: 'Which paper?', because: 'It fits.', pick: 'a', blocking: false, projectDir: '/work/demo', projectRepo: 'demo', session: t.session,
    options: [{ type: 'a', option: 'Matte', then: 'matte it is' }, { type: 'b', option: 'Glossy', then: 'glossy it is' }] }, { session: t.session });
  const seen = await until(() => a.ask('read', at), (v) => v.questions.length === 2);
  await call('answer', { id: on.id, pick: 'b', note: 'It shines' }, { user: t.session });
  await call('answer', { id: off.id, pick: 'b', note: 'It shines' }, { session: t.session });
  for (let i = 0; i < 2; i++) await a.threads.heard({ thread: t.id, receipt: { message: 'm-1', token: on.id.slice(1) + 'b', state: ['saved', 'already'][i] } });
  await a.threads.heard({ thread: t.id, receipt: { message: 'm-1', token: off.id.slice(1) + 'b', state: 'already' } });
  const cards = [on.id, off.id];
  for (const read of [() => a.ask('read', at), () => b.ask('read', { ...at, cards })]) {
    /* the two answers can show a moment before the band drops their questions */
    const v = await until(read, (r) => r.answers.length === 2 && !r.questions.length);
    for (const id of cards) { const row = v.answers.find((r) => r.id === id); assert.deepEqual([row.chosen, row.option, row.note], ['b', row.id === on.id ? 'Green' : 'Glossy', 'It shines']); }
  }
  for (const q of seen.questions) {
    const late = await a.ask('answer', { ...at, question: q.id, version: q.version, pick: 'a' });
    assert.deepEqual([late.status, late.posts, late.stands.pick, late.view.post.length], ['taken', false, 'b', 0]);
    assert.match((await call('show', { id: q.id })).answer, /^\d+b/);
    /* the panel tells a repeat of the answer that stands from one that lost */
    const panel = threadClient({ call: (route, ref, body) => a.ask(route, { ...ref, ...body }) }, at, () => undefined, () => {});
    assert.deepEqual([(await panel.answer(q, 'b', 'It shines')).already, (await panel.answer(q, 'a')).status, (await panel.answer(q, 'b')).status], [true, 'refused', 'refused']);
  }
  /* the track goes, and its answers with it, but the thread's replies still tell both */
  const other = await thread();
  await call('takeOver', { track: t.track, session: other.session }, { session: other.session });
  const later = await until(() => a.ask('read', at), (v) => !v.track);
  assert.deepEqual(later.answers.map((r) => r.id).toSorted(), cards.toSorted());
  assert.deepEqual(later.typed.map((r) => [r.question, r.pick, r.state]), [[on.id, 'b', 'saved'], [off.id, 'b', 'saved']]);
  assert.equal(later.answers.find((r) => r.id === on.id).how, 'typed');
  /* an answer changed later is the one that stands */
  await call('answer', { id: off.id, pick: 'a', amend: true }, { session: t.session });
  await until(() => a.ask('read', at), (v) => v.answers.find((r) => r.id === off.id).chosen === 'a');
});

test('the last known track outlives the board and the server, and a lost track says who has it', async () => {
  const a = pc('c'), t = await thread(), q = await t.question('Cover');
  await until(() => a.ask('read', { thread: t.id, environment: 'env-c' }), (v) => v.live && v.questions.length === 1);
  const again = createThreads({ board: () => null, dir: join(home, 'c', 'threads'), own: () => ['env-c'] });
  const last = await again.threadView({ thread: t.id });
  assert.deepEqual([last.live, last.track.id, last.questions[0].id], [false, t.track, q.id]);
  const other = await thread();
  await call('takeOver', { track: t.track, session: other.session }, { session: other.session });
  const lost = await until(() => a.ask('read', { thread: t.id, environment: 'env-c' }), (v) => v.over);
  assert.deepEqual([lost.track, lost.over.reason, lost.over.track], [null, 'taken', t.track]);
});

test('a press on a question that changed, or after another thread took the track, saves nothing', async () => {
  const a = pc('d'), t = await thread(), q = await t.question('Cover'), at = { thread: t.id, environment: 'env-d' };
  const seen = await until(() => a.ask('read', at), (v) => v.questions.length === 1);
  const { version } = seen.questions[0];
  await call('snooze', { id: q.id, until: '2999-01-01' }, { session: t.session });
  assert.equal((await a.ask('answer', { ...at, question: q.id, version, pick: 'a' })).status, 'changed');
  const asleep = await until(() => a.ask('read', at), (v) => v.asleep.length === 1);
  const woken = await a.ask('undo', { ...at, question: q.id, version: asleep.asleep[0].version });
  assert.deepEqual([woken.status, woken.view.questions.length], ['saved', 1]);
  /* one the thread took back keeps its reason, comes back on a press, and takes an answer the user was giving meanwhile */
  const back = (v) => v.dropped.find((d) => d.id === q.id)?.takenBack;
  await call('takeBack', { id: q.id, reason: 'Asked by mistake' }, { session: t.session });
  const gone = await until(() => a.ask('read', at), back);
  assert.deepEqual([gone.questions.length, back(gone).reason], [0, 'Asked by mistake']);
  const again = await a.ask('undo', { ...at, question: q.id, version: gone.dropped[0].version });
  assert.deepEqual([again.status, again.view.questions.length, again.view.dropped.length], ['saved', 1, 0]);
  await call('takeBack', { id: q.id, reason: 'Asked by mistake' }, { session: t.session });
  const won = await a.ask('answer', { ...at, question: q.id, version: again.view.questions[0].version, pick: 'a' });
  assert.deepEqual([won.status, (await call('show', { id: q.id })).status], ['saved', 'answered']);
  const other = await thread();
  await call('takeOver', { track: t.track, session: other.session }, { session: other.session });
  await until(() => a.ask('read', at), (v) => !v.track);
  const late = await a.ask('finish', { ...at, track: t.track, version: seen.track.version, outcome: 'Done' });
  assert.equal(late.status, 'changed');
  assert.equal((await call('trackView', { track: t.track })).holder.session, other.session);
});

test('a track is parked with what the folder holds and picked up again from the panel', async () => {
  const a = pc('e'), t = await thread(), folder = tempDir('askerdo-t3-connect-'), at = { thread: t.id, environment: 'env-e' };
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: folder });
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'start');
  /* no reader has told of the thread yet, so its folder is the one the window shows */
  const { track } = await until(() => a.ask('read', at), (v) => v.track);
  await a.ask('project', { ...at, folder });
  const parked = await a.ask('park', { ...at, track: t.track, version: track.version, leave: { reason: 'Other work first' } });
  assert.equal(parked.status, 'saved', parked.why);
  await until(() => a.ask('read', at), (v) => v.over?.reason === 'handed' && v.over.parked);
  const back = await a.ask('pickup', { ...at, track: t.track, parked: true });
  assert.equal(back.status, 'saved', back.why);
  assert.match(back.start, new RegExp(t.track));
  assert.deepEqual(a.taken, [t.id], 'its reader starts with the track');
  assert.equal((await call('trackView', { track: t.track })).holder.session, t.session);
  /* with an agent at work the press waits for it, names it, and then parks the held track for the new one */
  const other = await call('newTrack', { workstream: ws.id, name: 'Second' });
  a.jobs = ['Paint the lid'];
  const asked = await a.ask('pickup', { ...at, track: other.id });
  assert.deepEqual([asked.status, asked.agents, asked.view.letting.action, asked.view.track.id], ['waiting', ['Paint the lid'], 'pickup', t.track]);
  a.jobs = [];
  const now = await until(() => a.ask('read', at), (v) => v.track?.id === other.id && !v.letting);
  assert.match(now.post[0].start, new RegExp(other.id));
  assert.ok(!(await call('trackView', { track: t.track })).holder);
  /* set aside with one press and no words, it says nothing of why */
  const back2 = await a.ask('read', at);
  const aside = await a.ask('park', { ...at, track: other.id, version: back2.track.version, leave: { ...panelNotes({ track: { ...back2.track, inHand: [], ready: [], done: 0, total: 0 } }).at(-1), reason: parkedHere } });
  assert.equal(aside.status, 'saved', aside.why);
  await until(() => a.ask('read', at), (v) => !v.track);
  const again = await a.ask('pickup', { ...at, track: other.id, parked: true });
  assert.ok(!again.start.includes(parkedHere) && !/^(Next|It was parked because):/m.test(again.start), again.start);
});

test('a finished track is opened again by the thread that finished it, with nothing to tell it', async () => {
  const a = pc('e2'), t = await thread(), at = { thread: t.id, environment: 'env-e2' };
  const { track } = await until(() => a.ask('read', at), (v) => v.track);
  await call('taskUpdate', { id: t.task, status: 'done' }, { session: t.session });
  const over = await a.ask('finish', { ...at, track: t.track, version: track.version, outcome: '' });
  assert.equal(over.status, 'saved', over.why);
  await until(() => a.ask('read', at), (v) => !v.track);
  assert.equal((await a.ask('pickup', { ...at, track: t.track })).status, 'refused', 'an ordinary pickup leaves it finished');
  const back = await a.ask('pickup', { ...at, track: t.track, reopen: true });
  assert.deepEqual([back.status, back.start], ['saved', undefined], back.why);
  const now = await call('trackView', { track: t.track });
  assert.deepEqual([now.state, now.holder.session], ['active', t.session]);
});

test('what a thread saved shows in its view, and a press takes it back from either PC', async () => {
  const a = pc('k'), b = pc('l'), t = await thread(), at = { thread: t.id };
  await call('decide', { title: 'Blue covers', words: 'make them blue', tasks: [t.task], global: true }, { session: t.session });
  const words = 'The lid is dry. ' + 'Every edge took another coat. '.repeat(20).trim();
  await call('noteRecord', { id: t.track, text: words }, { session: t.session });
  /* the board's own line on an answered question's task is no note the thread saved */
  await call('noteRecord', { id: t.task, text: 'Q9 (Lid colour) was answered: 9a, blue' }, { session: t.session });
  const seen = await until(() => a.ask('read', at), (v) => v.saved.length === 2), of = (v, kind) => v.saved.find((r) => r.kind === kind);
  /* a long note ends at a whole word and says there is more, with all of it a hover away */
  const line = of(seen, 'note').title, kept = line.slice(0, -1);
  assert.ok(line.length <= 160 && line.endsWith('\u2026') && words.startsWith(kept) && /^[\s.,]/.test(words.slice(kept.length)), line);
  assert.equal(of(seen, 'note').text, words);
  const ruling = await b.ask('undo', { ...at, record: of(seen, 'decision').id }), note = of(seen, 'note');
  assert.equal(ruling.status, 'saved', ruling.why);
  assert.equal((await a.ask('undo', { ...at, record: note.id, at: note.when })).status, 'saved');
  const left = await until(() => b.ask('read', at), (v) => v.saved.every((r) => r.state === 'undone'));
  assert.equal(left.saved.length, 2);
});

test('only this PC\'s T3 window with the key reaches the panel\'s routes', async () => {
  const a = pc('f'), t = await thread(), saved = [];
  let clock = Date.now();
  const keys = createPanelKeys({ save: (row) => { saved.push(row.key); }, now: () => clock });
  keys.renew();
  const server = createServer((req, res) => handlePanel(a.threads, req, res, { op: req.url.slice(1), keys }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const ask = (headers) => fetch('http://127.0.0.1:' + server.address().port + '/read', { method: 'POST', body: JSON.stringify({ v: PANEL, thread: t.id }),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saved[0], origin: 't3code://app', ...headers } }).then((r) => r.status);
  try {
    assert.deepEqual([await ask({}), await ask({ origin: 'https://example.com' }), await ask({ authorization: 'Bearer ' + 'b'.repeat(64) })], [200, 403, 403]);
    /* T3 takes the origin and the browser's marks off its own window's requests, whose browser still needs the permission */
    const bare = await new Promise((done, fail) => request({ port: server.address().port, path: '/read', method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + saved[0] } }, (res) => { res.resume(); done(res); })
      .on('error', fail).end(JSON.stringify({ v: PANEL, thread: t.id })));
    assert.deepEqual([bare.statusCode, bare.headers['access-control-allow-origin']], [200, 't3code://app']);
    /* renewed while the panel still holds the old one, which opens a while longer and then never */
    clock += 61000;
    assert.deepEqual([await ask({}), saved.length, await ask({ authorization: 'Bearer ' + saved[1] })], [200, 2, 200]);
    clock += 60000;
    assert.deepEqual([await ask({}), await ask({ authorization: 'Bearer ' + saved.at(-1) })], [403, 200]);
  } finally { server.close(); }
});

test('the project page works on a PC without the folder, and another thread\'s question is answered from it', async () => {
  const b = pc('g'), t = await thread(), other = await thread(), q = await other.question('Far');
  /* Activity's project is the page's: none known shows nothing, never every project's changes */
  const away = await call('createRecord', { kind: 'workstream', name: 'Elsewhere', description: 'Another project' });
  await call('editRecord', { id: away.id, projectRepos: ['another'] });
  const theirs = await call('createRecord', { kind: 'task', name: 'Not ours', description: 'A step.', workstream: away.id });
  const changes = async (scope) => (await b.ask('activity', { thread: t.id, scope })).map((r) => r.id);
  await until(() => b.ask('read', { thread: t.id }), (v) => v.track);
  assert.deepEqual(await changes('project'), []);
  await call('editRecord', { id: ws.id, projectRepos: ['demo'] }, { session: t.session });
  await until(() => b.ask('read', { thread: t.id }), (v) => v.repos.includes('demo') && v.track);
  const page = await until(() => b.ask('project', { thread: t.id, fresh: true }), (v) => v?.questions.length);
  const here = await changes('project');
  assert.ok(here.includes(other.task) && !here.includes(theirs.id), here.join());
  assert.ok((await changes('all')).includes(theirs.id));
  const row = page.questions.find((c) => c.id === q.id);
  assert.ok(page.tracks.elsewhere.some((r) => r.id === other.track));
  const said = await b.ask('answer', { thread: t.id, question: q.id, version: row.version, pick: 'a' });
  assert.deepEqual([said.status, said.posts, said.to.track], ['saved', false, other.track]);

  /* a track no thread holds is marked when a review is due on it */
  const idle = await call('newTrack', { workstream: ws.id, name: 'Order page', hold: false });
  await call('settingsSet', { key: 'review.tasks', value: 1, at: 'track', record: idle.id }, { session: t.session });
  const form = await call('createRecord', { kind: 'task', name: 'Form', description: 'A step.', track: idle.id, workstream: ws.id });
  await call('commitLink', { repo: 'r', sha: '1'.repeat(40), task: form.id, via: 'message', at: new Date().toISOString(), added: 40, removed: 0, files: [{ path: 'lib/a.mjs', added: 40, removed: 0, counted: true }] });
  await call('editRecord', { id: form.id, status: 'done' });
  /* and a request whose record moved after it was drawn says so, with nothing saved */
  const k = await call('createKnowledge', { type: 'gotcha', title: 'Box size', body: 'Fifty fit.', global: true }, { session: t.session });
  await call('readRecord', { id: k.id, session: 'reader' });
  await call('overrideRequest', { kind: 'fix', items: [{ record: k.id, body: 'Forty fit.' }], reason: 'a full box was counted', summary: 'Correct the box size', session: t.session }, { session: t.session });
  const drawn = await until(() => b.ask('project', { thread: t.id, fresh: true }), (v) => v.calls.length && v.tracks.ready.some((r) => r.reviewDue));
  assert.deepEqual(drawn.tracks.ready.filter((r) => r.reviewDue).map((r) => r.id), [idle.id]);
  await call('amendKnowledge', { id: k.id, body: 'With thick paper too.' }, { session: t.session });
  const fix = drawn.calls[0].choices.find((c) => c.confirm);
  assert.deepEqual(await b.ask('decide', { thread: t.id, ticket: fix.ticket, confirmed: true }), { status: 'refresh' });
});

/* an agent T3 lists as finished stayed on its task as one with no recent report. */
test('the panel believes T3 when an agent the board stopped hearing from is over', () => {
  const who = { by: 'agent', agent: 't3-worker-1', job: 'Paint the lid' }, row = (id, state, waits = []) => ({ id, name: id, state, review: false, waits });
  const view = { working: [{ id: 'T-1', name: 'Lid', state: 'unconfirmed', who }, { id: 'T-2', name: 'Box', state: 'running', who: { by: 'thread' } }],
    track: { id: 'TR-1', ready: [], focus: { id: 'T-1' }, work: [{ id: 'T-1', workers: [{ kind: 'agent' }] }, { id: 'T-2', workers: [{ kind: 'self' }] }],
      map: { counts: { running: 1, unconfirmed: 1, ready: 0, waiting: 0, reviews: 0 }, rows: [row('T-1', 'unconfirmed'), row('T-2', 'running')] } } };
  const agent = (name, more) => ({ name, active: false, status: 'completed', ...more }), going = { active: true, status: 'running' };
  assert.deepEqual(endedInT3(view, [agent('Paint the lid'), agent('T-2 Glue', going)]), ['T-1']);
  /* one T3 does not list may run on a PC this window cannot ask */
  assert.deepEqual(endedInT3(view, [agent('T-2 Glue')]), []);
  /* at work, out of touch, sent on the task under another name, or listed without one: the mark stays */
  for (const one of [agent('Paint the lid', going), agent('Paint the lid', { status: 'unconfirmed' }), agent('T-1 Again', going), agent('Paint', { ...going, on: 'T-1' }), agent('Agent', going)])
    assert.deepEqual(endedInT3(view, [one]), [], one.name);
  /* a title longer than the board keeps, another agent of the same task, and the thread on it itself */
  const long = 'Paint the lid ' + 'and the box '.repeat(11), task = [{ id: 'T-1' }];
  assert.deepEqual(endedInT3({ working: [{ ...view.working[0], who: { ...who, job: long.slice(0, 120).trim() } }] }, [agent(long, going)]), []);
  assert.deepEqual(endedInT3({ ...view, agents: [{ ...who, agent: 't3-worker-2', job: 'Sand the lid', tasks: task }] }, [agent('Sand the lid', going)]), []);
  assert.deepEqual(endedInT3({ ...view, track: { ...view.track, work: [{ id: 'T-1', workers: [{ kind: 'agent' }, { kind: 'self' }] }] } }, []), []);
  /* the board's work list drops the task a name leads with, so the name itself tells, then the open runs */
  const runs = [{ job: 'Sand the lid', id: 'T-1' }, { job: 'Twins', id: 'T-1' }, { job: 'Twins', id: 'T-2' }];
  assert.deepEqual(['T-7: Glue, step 2', 'Sand the lid', 'Twins', 'Look up T-1'].map((name) => builtinTask(name, runs)), ['T-7', 'T-1', undefined, undefined]);
  /* a built-in agent and the thread's own run are nothing T3's list ends */
  assert.deepEqual(endedInT3({ working: [{ ...view.working[0], who: { ...who, agent: 'a1' } }, { ...view.working[0], who: { by: 'thread' } }] }, []), []);
  const { working, track } = withoutRuns(view, ['T-1']);
  assert.deepEqual([working.map((r) => r.id), track.work.map((r) => r.id), track.focus, track.ready.map((r) => r.id), track.map.rows.map((r) => r.state)],
    [['T-2'], ['T-2'], undefined, ['T-1'], ['ready', 'running']]);
  assert.deepEqual(track.map.counts, { running: 1, unconfirmed: 0, ready: 1, waiting: 0, reviews: 0 });
});
